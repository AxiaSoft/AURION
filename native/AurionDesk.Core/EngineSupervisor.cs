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

    public static bool StartEngine()
    {
        if (Starter is not null) return Starter();

        var py = FindPython();
        var port = PortText(EnginePort());
        try
        {
            /* The spawn itself is the one thing this port does not do;
               see the note at the top. Reaching here without a starter
               means production, and production supplies one. */
            throw new InvalidOperationException("no starter");
        }
        catch (Exception err)
        {
            LogLine($"could not start the engine with {py.Cmd}: {err.Message}");
            return false;
        }
    }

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
        return true;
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
