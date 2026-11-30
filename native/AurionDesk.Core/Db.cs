using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/// <summary>
/// The database gateway - or rather, the half of it that can be ported
/// today.
///
/// WHAT THIS IS AND IS NOT
/// -----------------------
/// Every read in the desk - users, sessions, per-user settings - spawns
/// a Python interpreter to run engine-side access_db.py. Replacing that
/// with a direct SQLite connection is Stage 2 and a REPLACEMENT, not a
/// port: a different thing that has to be shown to produce the same
/// answers.
///
/// What is ported here is everything around the spawn, which is where
/// the faults live and which is what has to keep speaking the same
/// language to access_db.py while the two implementations coexist:
///
///   * which interpreters are tried, in which order, and that the
///     answer is remembered;
///   * exactly what goes on the command line and what goes on stdin,
///     because sql and parameters are deliberately NOT argv - they
///     would otherwise be readable in the process list by any user on
///     the machine;
///   * which environment the child gets, and the database URL rule;
///   * every error string, because they are what an operator sees;
///   * the fall back to sqlite when a configured database refuses, and
///     that it says so rather than pretending.
///
/// The parity harness does not mock the spawn. Both implementations
/// launch the same stand-in interpreter, which reports back what it was
/// actually given, and the two accounts are compared. A mocked
/// transport would have proved only that both sides can call a
/// function.
/// </summary>
public static class Db
{
    public sealed class Launcher
    {
        public string Cmd = "";
        public string[] Prefix = Array.Empty<string>();
    }

    public sealed class Snapshot
    {
        public JsonArray Users = new();
        public JsonArray Sessions = new();
        public JsonObject Settings = new();
        public JsonArray AccessLog = new();
        public string Driver = "sqlite";
        public string Error = "";
    }

    private static Snapshot _cache = new();
    private static Launcher? _launcher;

    /// <summary>Forget the cached interpreter and the cached dump. Tests only.</summary>
    public static void Reset()
    {
        _launcher = null;
        _cache = new Snapshot();
    }

    /// <summary>
    /// Which interpreter to use.
    ///
    /// The ordering is not arbitrary and the comment in the JavaScript
    /// explains why: the old code hardcoded `py -3.12` on Windows, so a
    /// machine with only 3.11 or 3.10 - both supported - killed the
    /// backend at boot. Probed once and remembered, because this runs
    /// on every database access.
    /// </summary>
    public static Launcher PythonLauncher()
    {
        if (_launcher is not null) return _launcher;

        var explicitPy = Environment.GetEnvironmentVariable("AURION_PY");
        if (!string.IsNullOrEmpty(explicitPy))
        {
            _launcher = new Launcher { Cmd = explicitPy };
            return _launcher;
        }

        var candidates = OperatingSystem.IsWindows()
            ? new[]
            {
                new Launcher { Cmd = "py", Prefix = new[] { "-3.12" } },
                new Launcher { Cmd = "py", Prefix = new[] { "-3.11" } },
                new Launcher { Cmd = "py", Prefix = new[] { "-3.10" } },
                new Launcher { Cmd = "python" },
                new Launcher { Cmd = "python3" },
            }
            : new[]
            {
                new Launcher { Cmd = "python3" },
                new Launcher { Cmd = "python" },
            };

        foreach (var cand in candidates)
        {
            try
            {
                var probe = Spawn(cand, cand.Prefix.Concat(new[] { "--version" }).ToArray(), null, null, 8000);
                if (probe.Exit == 0) { _launcher = cand; return _launcher; }
            }
            catch
            {
                /* Keep looking. A candidate that is not installed is not
                   an error, it is the normal case for four of the five. */
            }
        }

        /* Last resort: let run() surface the real spawn error rather
           than inventing one here. */
        _launcher = candidates[^1];
        return _launcher;
    }

    /// <summary>The interpreter as a human-readable label, for the diagnostics panel.</summary>
    public static string PythonLabel()
    {
        try
        {
            var l = PythonLauncher();
            return string.Join(" ", new[] { l.Cmd }.Concat(l.Prefix));
        }
        catch
        {
            return "";
        }
    }

    /// <summary>
    /// The configured database URL, or "" for anything unreadable. The
    /// one-megabyte cap is the same one config.js uses: a config that
    /// large is a corrupt or hostile file, and parsing it is the
    /// expensive mistake.
    /// </summary>
    public static string DatabaseUrlFromConfig()
    {
        try
        {
            var raw = File.ReadAllText(Paths.Config, new UTF8Encoding(false));
            if (raw.Length > 1024 * 1024) return "";
            var cfg = JsonNode.Parse(raw);
            var url = (cfg as JsonObject)?["database"] is JsonObject dbo ? dbo["url"] : null;
            return JsTrim(url?.ToString() ?? "");
        }
        catch
        {
            return "";
        }
    }

    private sealed class SpawnResult
    {
        public string Stdout = "";
        public string Stderr = "";
        public int Exit;
    }

    private static SpawnResult Spawn(Launcher launch, string[] args, string? input,
                                     IDictionary<string, string?>? env, int timeoutMs)
    {
        var psi = new ProcessStartInfo
        {
            FileName = launch.Cmd,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,   // windowsHide
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        if (env is not null)
        {
            psi.Environment.Clear();
            foreach (var kv in env) if (kv.Value is not null) psi.Environment[kv.Key] = kv.Value;
        }

        using var proc = Process.Start(psi) ?? throw new IOException("could not start " + launch.Cmd);

        /* Read both pipes before waiting. A child that fills the stderr
           buffer while we block on stdout deadlocks, and the symptom is
           a desk that hangs at boot rather than one that reports an
           error. */
        var stdout = proc.StandardOutput.ReadToEndAsync();
        var stderr = proc.StandardError.ReadToEndAsync();

        if (input is not null) proc.StandardInput.Write(input);
        proc.StandardInput.Close();

        if (!proc.WaitForExit(timeoutMs))
        {
            try { proc.Kill(entireProcessTree: true); } catch { /* already gone */ }
            return new SpawnResult { Stdout = "", Stderr = "timeout", Exit = -1 };
        }

        return new SpawnResult
        {
            Stdout = stdout.GetAwaiter().GetResult(),
            Stderr = stderr.GetAwaiter().GetResult(),
            Exit = proc.ExitCode,
        };
    }

    /// <summary>
    /// One call to access_db.py.
    ///
    /// SQL and parameters go on STDIN, never on the command line.
    /// Anything in argv is readable in the process list by any user on
    /// the machine, and the parameters here include password hashes and
    /// session tokens. The shape of that payload is part of the
    /// contract with access_db.py, so the harness compares it byte for
    /// byte.
    /// </summary>
    public static JsonObject Run(string cmd, params string[] extra)
    {
        Directory.CreateDirectory(Paths.Data);
        TryChmod700(Paths.Data);

        var launch = PythonLauncher();

        string? stdinPayload = null;
        string[] args;
        if ((cmd == "exec" || cmd == "query") && extra.Length >= 2)
        {
            /* JSON.parse(extra[1] || "[]") - and it is allowed to throw,
               which is how a caller passing malformed parameters finds
               out before anything is spawned. */
            var parsed = JsonNode.Parse(string.IsNullOrEmpty(extra[1]) ? "[]" : extra[1]);
            var payload = new JsonObject
            {
                ["sql"] = extra[0],
                ["params"] = parsed?.DeepClone(),
            };
            stdinPayload = JsJson.Stringify(payload, 0);
            args = launch.Prefix.Concat(new[] { Paths.AccessPy, Paths.AccessDb, cmd }).ToArray();
        }
        else
        {
            args = launch.Prefix.Concat(new[] { Paths.AccessPy, Paths.AccessDb, cmd }).Concat(extra).ToArray();
        }

        var env = new Dictionary<string, string?>(StringComparer.Ordinal);
        foreach (System.Collections.DictionaryEntry kv in Environment.GetEnvironmentVariables())
            env[(string)kv.Key] = kv.Value as string;

        if (string.IsNullOrEmpty(GetOrNull(env, "AURION_DATABASE_URL")) &&
            string.IsNullOrEmpty(GetOrNull(env, "DATABASE_URL")))
        {
            var url = DatabaseUrlFromConfig();
            if (url.Length > 0) env["AURION_DATABASE_URL"] = url;
        }

        SpawnResult r;
        try
        {
            r = Spawn(launch, args, stdinPayload, env, 20000);
        }
        catch (Exception e)
        {
            throw new DbException("access_db spawn: " + e.Message);
        }

        var text = JsTrim(r.Stdout);
        if (text.Length == 0)
        {
            var err = JsTrim(r.Stderr);
            if (err.Length == 0) err = "exit " + r.Exit;
            /* The sql is deliberately NOT in this message. An operator
               pasting an error into a ticket must not paste a session
               token with it. */
            throw new DbException("access_db empty: " + Slice(err, 200));
        }

        JsonNode? parsedOut;
        try
        {
            parsedOut = JsonNode.Parse(text);
        }
        catch
        {
            throw new DbException("access_db parse: " + Slice(text, 240));
        }

        var outObj = parsedOut as JsonObject;
        if (parsedOut is null || IsFalse(outObj?["ok"]))
        {
            var msg = outObj?["error"];
            throw new DbException(Truthy(msg) ? msg!.ToString() : "access_db failed");
        }

        if (Truthy(outObj?["driver"])) _cache.Driver = outObj!["driver"]!.ToString();
        return outObj ?? new JsonObject();
    }

    /// <summary>Re-read everything the desk keeps in memory.</summary>
    public static Snapshot Reload()
    {
        var dump = Run("dump");
        _cache.Users = dump["users"]?.DeepClone() as JsonArray ?? new JsonArray();
        _cache.Sessions = dump["sessions"]?.DeepClone() as JsonArray ?? new JsonArray();
        _cache.Settings = dump["settings"]?.DeepClone() as JsonObject ?? new JsonObject();
        _cache.AccessLog = dump["access_log"]?.DeepClone() as JsonArray ?? new JsonArray();
        if (Truthy(dump["driver"])) _cache.Driver = dump["driver"]!.ToString();
        _cache.Error = "";
        return _cache;
    }

    /// <summary>
    /// Open the database, falling back to sqlite if a configured one
    /// refuses - or rather, tries to.
    ///
    /// Note that when the URL comes from the CONFIG the fall back
    /// cannot fire: Run() re-injects the configured URL into the
    /// child's environment on every call, so the retry is handed the
    /// same dead database and refuses again. Clearing the two
    /// environment variables only helps when the URL was in the
    /// environment to begin with. That is what the desk does today and
    /// what tests/parity/db.parity.mjs holds both sides to.
    ///
    /// The fall back is the point: a desk whose Postgres URL is wrong
    /// must still start, because the alternative is a trader who cannot
    /// see their own open positions. It records WHY in cache.error, so
    /// the diagnostics panel can say "running on sqlite, and here is
    /// what went wrong" rather than quietly looking healthy.
    /// </summary>
    public static Snapshot Init()
    {
        try
        {
            Run("init");
            return Reload();
        }
        catch (Exception err)
        {
            _cache.Error = err.Message;

            var hadUrl = !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("AURION_DATABASE_URL"))
                      || !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("DATABASE_URL"))
                      || DatabaseUrlFromConfig().Length > 0;
            if (!hadUrl) throw;

            Environment.SetEnvironmentVariable("AURION_DATABASE_URL", null);
            Environment.SetEnvironmentVariable("DATABASE_URL", null);
            Run("init");
            Reload();
            /* MEASURED, not reasoned about. The JavaScript appends to
               cache.error AFTER Reload() has already set it to "", so
               the reason is lost and the operator is told only that
               something failed. Writing err.Message here would be an
               improvement, and an improvement is a divergence: the
               desk and its port have to say the same thing. The repair
               belongs in its own commit, against the desk. */
            _cache.Error = _cache.Error + " (fell back to sqlite)";
            _cache.Driver = "sqlite";
            return _cache;
        }
    }

    public static JsonObject Exec(string sql, JsonArray? parameters = null)
    {
        var outp = Run("exec", sql, JsJson.Stringify(parameters ?? new JsonArray(), 0));
        Reload();
        return outp;
    }

    public static JsonArray Query(string sql, JsonArray? parameters = null) =>
        Run("query", sql, JsJson.Stringify(parameters ?? new JsonArray(), 0))["rows"]
            ?.DeepClone() as JsonArray ?? new JsonArray();

    /// <summary>
    /// A setting, or the fallback. Only undefined and null fall back -
    /// an empty string, a zero and a false are values somebody chose.
    /// </summary>
    public static JsonNode? Setting(string key, JsonNode? fallback = null)
    {
        if (!_cache.Settings.ContainsKey(key)) return fallback;
        var v = _cache.Settings[key];
        return v is null ? fallback : v.DeepClone();
    }

    public static void SetSetting(string key, string value) =>
        Exec("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)",
             new JsonArray(key, value));

    public static Snapshot CurrentSnapshot() => _cache;

    /// <summary>What the diagnostics panel shows. Never throws.</summary>
    public static JsonObject Info()
    {
        try
        {
            var outp = Run("info");
            return new JsonObject
            {
                ["ok"] = true,
                ["driver"] = Truthy(outp["driver"]) ? outp["driver"]!.ToString()
                           : _cache.Driver.Length > 0 ? _cache.Driver : "sqlite",
                ["wanted"] = Truthy(outp["wanted"]) ? outp["wanted"]!.ToString() : "",
                ["url_set"] = Truthy(outp["url_set"]),
                ["python"] = PythonLabel(),
                ["error"] = _cache.Error.Length > 0 ? _cache.Error : "",
            };
        }
        catch (Exception err)
        {
            return new JsonObject
            {
                ["ok"] = false,
                ["driver"] = _cache.Driver.Length > 0 ? _cache.Driver : "sqlite",
                ["url_set"] = DatabaseUrlFromConfig().Length > 0
                           || !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("AURION_DATABASE_URL"))
                           || !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("DATABASE_URL")),
                ["python"] = PythonLabel(),
                ["error"] = err.Message,
            };
        }
    }

    public static JsonNode? GetUserSettings(string? userId) =>
        Run("get_settings", userId ?? "")["row"]?.DeepClone();

    public static JsonNode? PutUserSettings(string? userId, JsonNode? payload) =>
        Run("put_settings", userId ?? "", JsJson.Stringify(payload ?? new JsonObject(), 0))["row"]?.DeepClone();

    /* ------------------------------------------------------------------ */

    private static string? GetOrNull(IDictionary<string, string?> d, string k) =>
        d.TryGetValue(k, out var v) ? v : null;

    private static void TryChmod700(string dir)
    {
        try
        {
            if (!OperatingSystem.IsWindows())
                File.SetUnixFileMode(dir, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
        catch
        {
            /* Best effort, as in the JavaScript. A directory we cannot
               chmod is not a reason to refuse to start. */
        }
    }

    private static string Slice(string s, int n) => s.Length <= n ? s : s.Substring(0, n);

    private static bool Truthy(JsonNode? n)
    {
        if (n is null) return false;
        if (n is JsonValue v)
        {
            if (v.TryGetValue<bool>(out var b)) return b;
            if (v.TryGetValue<string>(out var s)) return s.Length > 0;
            if (v.TryGetValue<double>(out var d)) return d != 0 && !double.IsNaN(d);
        }
        return true;
    }

    /// <summary>out.ok === false - strictly false, not merely falsy.</summary>
    private static bool IsFalse(JsonNode? n) =>
        n is JsonValue v && v.TryGetValue<bool>(out var b) && !b;

    private static string JsTrim(string s) => s.Trim(
        ' ', '\t', '\n', '\r', '\v', '\f', '\u00a0', '\u1680', '\u2000', '\u2001', '\u2002',
        '\u2003', '\u2004', '\u2005', '\u2006', '\u2007', '\u2008', '\u2009', '\u200a',
        '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff');
}

/// <summary>What access_db.py could not do, in words an operator can read.</summary>
public sealed class DbException : Exception
{
    public DbException(string message) : base(message) { }
}
