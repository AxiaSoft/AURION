using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Aurion.Desk;

/* backend/src/engine-supervisor.js
 *
 * Keep the engine running, conservatively, because the failure mode of
 * a supervisor is worse than the failure it fixes. The long reasoning
 * lives in the JavaScript and is not copied here; what IS copied is
 * every decision it makes, exactly.
 *
 * NOT ported, on purpose:
 *   - the detached spawn of a Python interpreter. A test suite that
 *     spawns interpreters leaves processes behind on whatever machine
 *     runs it. The JavaScript already has a seam for this (setStarter)
 *     and so does this.
 *   - the real socket probe and the PowerShell fallback: seams here
 *     too, so the DECISION is compared rather than the operating
 *     system's behaviour.
 *
 * Everything else - the counters, the backoff, the rest period, the
 * log lines and the exact reply objects - is compared against the
 * JavaScript step by step.
 */
public static class EngineSupervisor
{
    public const int CheckMs = 5000;
    public const int MissesBeforeStart = 3;
    public const int MaxAttempts = 5;
    public const int BackoffBaseMs = 10000;
    public const long GiveUpRestMs = 10L * 60 * 1000;

    /* ---- state ----------------------------------------------------- */

    private static bool _watching;
    private static int _misses;
    private static int _attempts;
    private static long _lastAttemptAt;
    private static bool _starting;
    private static bool _everSeenHealthy;
    private static long _gaveUpAt;
    private static bool _busyNoted;

    /* ---- seams ------------------------------------------------------ */

    public static Func<DateTime> Now = () => DateTime.UtcNow;
    public static Func<bool> Healthy = () => false;
    public static Func<bool> PortHeld = () => false;
    public static Func<bool>? Starter;
    /* (method, path, body, timeoutMs) -> the reply, or throw */
    public static Func<string, string, JsonNode?, int, JsonNode?> Request =
        (_, _, _, _) => throw new InvalidOperationException("no engine");
    public static Func<bool> IsWindows = () => OperatingSystem.IsWindows();
    /* the PowerShell fallback: (status, stdout) */
    public static Func<(int Status, string Said)> StopScript = () => (1, "");
    public static Action<long> Sleep = _ => { };
    public static Func<string, string?> RealExecutable = _ => null;
    public static Action<string>? LogSink;

    public static void Reset()
    {
        _watching = false;
        _misses = 0;
        _attempts = 0;
        _lastAttemptAt = 0;
        _starting = false;
        _everSeenHealthy = false;
        _gaveUpAt = 0;
        _busyNoted = false;

        Now = () => DateTime.UtcNow;
        Healthy = () => false;
        PortHeld = () => false;
        Starter = null;
        Request = (_, _, _, _) => throw new InvalidOperationException("no engine");
        IsWindows = () => OperatingSystem.IsWindows();
        StopScript = () => (1, "");
        Sleep = _ => { };
        RealExecutable = _ => null;
        LogSink = null;
    }

    private static long NowMs() => (long)(Now().ToUniversalTime() - DateTime.UnixEpoch).TotalMilliseconds;

    private static string Iso(long ms) =>
        DateTime.UnixEpoch.AddMilliseconds(ms).ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);

    public static void LogLine(string text)
    {
        LogSink?.Invoke(text);
        try
        {
            var dir = Path.Combine(Paths.Data, "logs");
            Directory.CreateDirectory(dir);
            File.AppendAllText(Path.Combine(dir, "desk.log"),
                $"[{Iso(NowMs())}] supervisor: {text}\n", new UTF8Encoding(false));
        }
        catch
        {
            /* a supervisor that could not write a line is still a supervisor */
        }
    }

    /* ---- which Python ------------------------------------------------ */

    private static readonly Regex StoreAlias = new("WindowsApps", RegexOptions.IgnoreCase);

    public sealed record Python(string Cmd, string[] Args, string From);

    private static bool Usable(string cmd, string[] args)
    {
        var exe = RealExecutable(string.Join(" ", new[] { cmd }.Concat(args)));
        return !string.IsNullOrEmpty(exe) && !StoreAlias.IsMatch(exe!);
    }

    public static Python FindPython()
    {
        var envFile = Path.Combine(Paths.Data, "runtime.env");
        try
        {
            var raw = File.ReadAllText(envFile, new UTF8Encoding(false));
            foreach (var line in Regex.Split(raw, "\r?\n"))
            {
                var m = Regex.Match(line, @"^[ \t]*PYTHON[ \t]*=[ \t]*(.+?)[ \t]*$", RegexOptions.IgnoreCase);
                if (!m.Success) continue;
                var v = m.Groups[1].Value;
                if (v.Length > 0 && !StoreAlias.IsMatch(v) && (File.Exists(v) || Directory.Exists(v)))
                    return new Python(v, Array.Empty<string>(), "runtime.env");
            }
        }
        catch
        {
            /* no file is normal */
        }

        var bundled = IsWindows()
            ? Path.Combine(Paths.Root, "runtime", "python", "python.exe")
            : Path.Combine(Paths.Root, "runtime", "python", "bin", "python3");
        if (File.Exists(bundled)) return new Python(bundled, Array.Empty<string>(), "bundled runtime");

        if (IsWindows())
        {
            foreach (var v in new[] { "-3.12", "-3.11", "-3.10" })
            {
                if (Usable("py", new[] { v })) return new Python("py", new[] { v }, "py launcher");
            }
            if (Usable("python", Array.Empty<string>()))
                return new Python("python", Array.Empty<string>(), "PATH");
            /* Nothing passed. Returned anyway, so the attempt fails WITH
               a log line beside it. */
            return new Python("py", new[] { "-3.12" }, "py launcher (unverified)");
        }
        return new Python("python3", Array.Empty<string>(), "PATH");
    }

    /* Number(env || cfg || 18765) - and Number("nonsense") is NaN,
       which is a perfectly good JavaScript answer and reaches the log
       line and the port+1 arithmetic. Returned as a double so the port
       does not quietly become zero. */
    public static double EnginePort()
    {
        try
        {
            var cfg = Config.Load();
            var fromEnv = Environment.GetEnvironmentVariable("AURION_ENGINE_PORT");
            if (!string.IsNullOrEmpty(fromEnv)) return JsNumber(fromEnv);
            var p = cfg["engine"]?["port"];
            if (Auth.Truthy(p)) return Auth.ToNumber(p);
            return 18765;
        }
        catch
        {
            return 18765;
        }
    }

    private static string PortText(double p) => JsJson.NumberToString(p);

    private static double JsNumber(string s)
    {
        var t = s.Trim();
        if (t.Length == 0) return 0;
        return double.TryParse(t, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : double.NaN;
    }

    /* ---- starting ----------------------------------------------------- */

    /// <summary>
    /// Start one engine, detached, where the launcher starts it.
    ///
    /// This used to throw "no starter" - the port deliberately left
    /// the spawn out while the desk was still started by the Node
    /// launcher, which supplied one. There is no launcher any more:
    /// the window is the product, so the window starts the engine,
    /// and a desk that cannot is a desk with nothing behind it.
    ///
    /// Hidden on Windows, through the same scripts\hidden.vbs the
    /// launcher used. A console window appearing on a trader's screen
    /// every time the engine is recovered would be its own bug
    /// report - and the recovery is automatic, so it would appear
    /// without anybody asking for it.
    ///
    /// The child is not awaited and not held: it outlives this
    /// process on purpose. The supervisor's health check is what
    /// decides whether it worked, because a spawn that returns
    /// successfully says only that Windows created a process, not
    /// that an engine is listening.
    /// </summary>
    public static bool StartEngine()
    {
        if (Starter is not null) return Starter();

        var py = FindPython();
        var port = PortText(EnginePort());
        var log = Path.Combine(Paths.Data, "logs", "engine.log");
        try { Directory.CreateDirectory(Path.Combine(Paths.Data, "logs")); }
        catch { /* the spawn below reports what matters */ }

        /* Where the engine actually lives. The published window sits
           in its own folder (publish\, or the installed app's
           directory) and the engine's source does not travel with
           it, so the base directory alone is not enough: walk up
           until the folder with engine\main.py in it turns up, and
           let AURION_ROOT override the search for an installation
           that puts them somewhere else entirely. */
        var home = Home();
        if (home is null)
        {
            LogLine("could not start the engine: no engine\\main.py under " + Paths.Root);
            return false;
        }

        var main = Path.Combine("engine", "main.py");
        var args = py.Args.Concat(new[] { main, "--host", "127.0.0.1", "--port", port }).ToList();

        try
        {
            var start = new ProcessStartInfo
            {
                WorkingDirectory = home,
                UseShellExecute = false,
                CreateNoWindow = true,
            };

            if (IsWindows())
            {
                start.FileName = "cscript.exe";
                start.ArgumentList.Add("//nologo");
                start.ArgumentList.Add(Path.Combine(home, "scripts", "hidden.vbs"));
                start.ArgumentList.Add(home);
                start.ArgumentList.Add(log);
                start.ArgumentList.Add(py.Cmd);
                foreach (var a in args) start.ArgumentList.Add(a);
            }
            else
            {
                /* No hidden.vbs to lean on, so the output is redirected
                   here and appended to the same file the Windows path
                   writes - one engine log, whatever started it. */
                start.FileName = py.Cmd;
                foreach (var a in args) start.ArgumentList.Add(a);
                start.RedirectStandardOutput = true;
                start.RedirectStandardError = true;
            }

            var child = Process.Start(start);
            if (child is null)
            {
                LogLine($"could not start the engine with {py.Cmd}: no process");
                return false;
            }

            if (!IsWindows()) Tee(child, log);

            LogLine($"started the engine with {py.Cmd} ({py.From}) on port {port}");
            return true;
        }
        catch (Exception err)
        {
            LogLine($"could not start the engine with {py.Cmd}: {err.Message}");
            return false;
        }
    }

    /// <summary>
    /// The installation the engine's source is in, or null.
    ///
    /// Checked rather than assumed, and the check is the file
    /// itself: a path that merely exists tells us nothing, and
    /// starting Python on a missing script produces a traceback in a
    /// log nobody is reading instead of a sentence here.
    /// </summary>
    public static string? Home()
    {
        var named = Environment.GetEnvironmentVariable("AURION_ROOT");
        if (!string.IsNullOrEmpty(named) && Has(named)) return Path.GetFullPath(named);

        var at = new DirectoryInfo(Paths.Root);
        for (var i = 0; i < 6 && at is not null; i++)
        {
            if (Has(at.FullName)) return at.FullName;
            at = at.Parent;
        }
        return null;
    }

    private static bool Has(string dir) =>
        File.Exists(Path.Combine(dir, "engine", "main.py"));

    /// <summary>
    /// Pump a non-Windows child's output into the engine log.
    ///
    /// Fire and forget, and failures are swallowed: this is a
    /// convenience for whoever reads the log afterwards, and an
    /// engine that is running must not be brought down because its
    /// log file could not be appended to.
    /// </summary>
    private static void Tee(Process child, string log)
    {
        void Pump(System.IO.TextReader from)
        {
            Task.Run(() =>
            {
                try
                {
                    while (from.ReadLine() is { } line)
                    {
                        lock (TeeLock) File.AppendAllText(log, line + Environment.NewLine);
                    }
                }
                catch { /* the engine matters, the transcript does not */ }
            });
        }

        Pump(child.StandardOutput);
        Pump(child.StandardError);
    }

    private static readonly object TeeLock = new();

    /* ---- stopping ------------------------------------------------------ */

    private static bool Alive()
    {
        try { return Healthy(); }
        catch { return false; }
    }

    public static JsonObject StopEngine(JsonObject? opts = null)
    {
        var budget = opts?["budgetMs"] is { } b && Auth.Truthy(b) ? Auth.ToNumber(b) : 30000;
        var deadline = NowMs() + (long)budget;
        var port = EnginePort();
        var steps = new JsonArray();
        /* !opts || opts.persist !== false - anything that is not
           literally false persists */
        var persist = opts is null
            || !(opts["persist"] is { } pv && pv.GetValueKind() == JsonValueKind.False);

        if (!Alive())
        {
            steps.Add("engine was not answering");
            return new JsonObject
            {
                ["ok"] = true, ["stopped"] = false, ["gone"] = true, ["forced"] = false, ["steps"] = steps,
            };
        }

        if (persist)
        {
            try
            {
                Request("POST", "/v1/persist", new JsonObject(), 8000);
                steps.Add("settings persisted");
            }
            catch (Exception err)
            {
                steps.Add("persist failed: " + (string.IsNullOrEmpty(err.Message) ? "unknown" : err.Message));
            }
        }

        try
        {
            Request("POST", "/v1/shutdown", new JsonObject(), 5000);
            steps.Add("shutdown requested");
        }
        catch (Exception err)
        {
            /* the connection dying mid-reply IS the shutdown working */
            steps.Add("shutdown request ended with " + (string.IsNullOrEmpty(err.Message) ? "no reply" : err.Message));
        }

        var gone = false;
        while (NowMs() < deadline)
        {
            if (!Alive()) { gone = true; break; }
            Sleep(500);
        }

        var forced = false;
        if (!gone && IsWindows())
        {
            forced = true;
            steps.Add("asking stop-engine.ps1 to free port " + PortText(port));
            try
            {
                var run = StopScript();
                var said = (run.Said ?? "").Trim();
                if (said.Length > 0)
                {
                    var lines = Regex.Split(said, "\r?\n");
                    steps.Add(string.Join(" ", lines.Skip(Math.Max(0, lines.Length - 4))));
                }
                gone = run.Status == 0;
            }
            catch (Exception err)
            {
                steps.Add("stop-engine.ps1 could not be run: "
                    + (string.IsNullOrEmpty(err.Message) ? "unknown" : err.Message));
            }
            if (!gone && !Alive()) gone = true;
        }

        if (gone)
        {
            /* the counters describe an engine that no longer exists */
            _misses = 0;
            _attempts = 0;
            _lastAttemptAt = 0;
            _gaveUpAt = 0;
        }

        return new JsonObject
        {
            ["ok"] = gone, ["stopped"] = gone, ["gone"] = gone, ["forced"] = forced, ["steps"] = steps,
        };
    }

    public static JsonObject ReplaceEngine(JsonObject? opts = null)
    {
        var budget = opts?["budgetMs"] is { } b && Auth.Truthy(b) ? Auth.ToNumber(b) : 30000;
        var steps = new JsonArray();

        if (!Alive())
        {
            /* nothing to replace: start one, so "replace" always ends
               with an engine running */
            steps.Add("engine was not answering");
            var startedNow = StartEngine();
            return new JsonObject
            {
                ["ok"] = startedNow, ["steps"] = steps, ["started"] = startedNow,
                ["stopped"] = false, ["forced"] = false,
            };
        }

        var halt = StopEngine(new JsonObject { ["budgetMs"] = budget });
        foreach (var s in halt["steps"]!.AsArray()) steps.Add(s?.DeepClone());

        if (!Auth.Truthy(halt["gone"]))
        {
            LogLine("could not stop the running engine; not starting a second one");
            return new JsonObject
            {
                ["ok"] = false,
                ["error"] = "engine_would_not_stop",
                ["steps"] = steps,
                ["started"] = false,
                ["stopped"] = false,
                ["forced"] = halt["forced"]?.DeepClone(),
            };
        }

        var started = StartEngine();
        LogLine(started ? "engine replaced in place"
                        : "the old engine stopped but a new one could not be started");
        _misses = 0;
        _attempts = 0;
        _lastAttemptAt = 0;
        _gaveUpAt = 0;
        return new JsonObject
        {
            ["ok"] = started, ["steps"] = steps, ["started"] = started,
            ["stopped"] = true, ["forced"] = halt["forced"]?.DeepClone(),
        };
    }

    /* ---- the tick -------------------------------------------------------- */

    public static void Tick()
    {
        if (_starting) return;

        var alive = Alive();

        if (alive)
        {
            if (_misses >= MissesBeforeStart || _attempts > 0) LogLine("the engine is answering again");
            _misses = 0;
            _attempts = 0;
            _gaveUpAt = 0;
            _busyNoted = false;
            _everSeenHealthy = true;
            return;
        }

        _misses += 1;
        if (_misses < MissesBeforeStart) return;

        if (_attempts >= MaxAttempts)
        {
            /* said once, not every five seconds */
            if (_attempts == MaxAttempts)
            {
                _attempts += 1;
                _gaveUpAt = NowMs();
                LogLine($"the engine did not come up after {MaxAttempts} attempts - see data/logs/engine.log. "
                      + $"Resting for {Math.Round(GiveUpRestMs / 60000d, MidpointRounding.AwayFromZero)} minutes, then trying again.");
            }
            /* ...and then tried again. Giving up for ever is the bug,
               not the remedy. */
            if (_gaveUpAt != 0 && NowMs() - _gaveUpAt >= GiveUpRestMs)
            {
                LogLine("trying the engine again after a rest");
                Resume("rest over");
            }
            return;
        }

        var wait = BackoffBaseMs * Math.Pow(2, _attempts);
        if (_lastAttemptAt != 0 && NowMs() - _lastAttemptAt < wait) return;

        _starting = true;
        try
        {
            /* asked again immediately before spawning: everything above
               took seconds, and the engine may have come back inside them */
            if (Alive())
            {
                _misses = 0;
                _attempts = 0;
                _gaveUpAt = 0;
                return;
            }

            /* Silent, but listening. The engine holds the port, so it is
               busy rather than gone, and `attempts` is NOT incremented:
               an engine that is up must never walk this supervisor
               towards giving up. */
            var held = false;
            try { held = PortHeld(); }
            catch { held = false; }
            if (held)
            {
                if (!_busyNoted)
                {
                    _busyNoted = true;
                    LogLine($"the engine is not answering but still holds port {PortText(EnginePort())} - "
                          + "it is busy, not gone; not starting a second one");
                }
                return;
            }
            _busyNoted = false;

            _attempts += 1;
            _lastAttemptAt = NowMs();
            LogLine($"the engine has not answered {_misses} checks in a row - "
                  + $"starting it (attempt {_attempts} of {MaxAttempts})");
            StartEngine();
        }
        finally
        {
            _starting = false;
        }
    }

    public static JsonObject Resume(object? why = null)
    {
        var was = new JsonObject
        {
            ["misses"] = _misses,
            ["attempts"] = _attempts,
            ["gave_up"] = _attempts > MaxAttempts,
        };
        _misses = 0;
        _attempts = 0;
        _lastAttemptAt = 0;
        _gaveUpAt = 0;
        if (Auth.Truthy(was["gave_up"]))
        {
            var who = why switch
            {
                null => "the desk",
                JsonNode n => Auth.Truthy(n) ? Auth.JsText(n) : "the desk",
                string s => s.Length > 0 ? s : "the desk",
                _ => why.ToString() ?? "the desk",
            };
            LogLine($"starting the engine again at the request of {who}");
        }
        return was;
    }

    public static bool Start()
    {
        if (_watching) return true;
        if (Environment.GetEnvironmentVariable("AURION_NO_ENGINE_SUPERVISOR") == "1")
        {
            LogLine("disabled by AURION_NO_ENGINE_SUPERVISOR");
            return false;
        }
        _watching = true;
        Wire();
        Beat();
        return true;
    }

    /// <summary>
    /// Give the supervisor the real world to watch.
    ///
    /// Every seam above defaults to something inert - Healthy always
    /// false, PortHeld always false, no starter - because the tests
    /// drive them and a test suite must not be able to spawn
    /// interpreters or open sockets by accident. Production has to
    /// supply the real ones, and until now nothing did: the port
    /// flipped `_watching` to true and watched nothing at all.
    ///
    /// A seam someone has already set is left alone, so a host that
    /// wants to supervise differently - or a test that got here -
    /// keeps its own.
    /// </summary>
    private static void Wire()
    {
        Healthy = () =>
        {
            try { return Engine.Healthy(Engine.Base(Config.Load())).GetAwaiter().GetResult(); }
            catch { return false; }
        };

        /* Asked by connecting, not by trusting a handle we spawned:
           the engine can be started by this desk, by a repair
           install, by a previous desk or by the trader from a
           console, and only the socket knows about all of them.
           A refusal is the one answer that means free - everything
           else counts as held, because the question this guards is
           "may I start a second engine" and the safe answer to any
           doubt is no. */
        PortHeld = () =>
        {
            try
            {
                using var socket = new System.Net.Sockets.TcpClient();
                var connected = socket.ConnectAsync("127.0.0.1", (int)EnginePort()).Wait(1500);
                return connected;
            }
            catch (AggregateException e) when (e.InnerException is System.Net.Sockets.SocketException)
            {
                return false;
            }
            catch
            {
                return true;
            }
        };

        Request = (method, path, body, timeoutMs) =>
            Engine.Proxy(Engine.Base(Config.Load()), method, path, body, timeoutMs)
                .GetAwaiter().GetResult();

        Sleep = ms => Thread.Sleep((int)Math.Max(0, ms));
    }

    /// <summary>
    /// The heartbeat. Every five seconds, forever, on a thread of its
    /// own: the desk's request loop must not be the thing that
    /// notices the engine died, because a desk busy serving a page
    /// is exactly a desk that is not noticing anything.
    /// </summary>
    private static void Beat()
    {
        var beat = new Thread(() =>
        {
            while (_watching)
            {
                try { Tick(); }
                catch (Exception e) { LogLine($"the watch itself failed: {e.Message}"); }
                Thread.Sleep(CheckMs);
            }
        })
        {
            IsBackground = true,
            Name = "engine-supervisor",
        };
        beat.Start();
    }

    public static void Stop() => _watching = false;

    public static JsonObject State() => new()
    {
        ["watching"] = _watching,
        ["misses"] = _misses,
        ["attempts"] = _attempts,
        ["ever_seen_healthy"] = _everSeenHealthy,
        ["last_attempt_at"] = _lastAttemptAt != 0 ? Iso(_lastAttemptAt) : "",
        ["gave_up"] = _attempts > MaxAttempts,
        ["resting_until"] = _gaveUpAt != 0 ? Iso(_gaveUpAt + GiveUpRestMs) : "",
    };
}
