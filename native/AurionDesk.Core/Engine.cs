using System.Text;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/*
 * The port of backend/src/engine.js.
 *
 * The important thing in this file is not the HTTP. It is the rule that
 * decides whether the engine is alive, and that rule exists because of
 * a reported fault: "the engine light keeps going off and on". The
 * engine is one Python process with one event loop - saving candles,
 * answering a snapshot and running a backtest all happen on it - so a
 * busy engine answers late, and "did it answer THIS time" declared it
 * dead every time it was working hard.
 *
 * Two numbers and one piece of memory carry the fix, and all three are
 * preserved exactly:
 *
 *   HEALTH_TIMEOUT_MS      5000  - a dead engine refuses the connection
 *                                  instantly and never waits for this,
 *                                  so the timeout only ever matters for
 *                                  an engine that IS there, answering
 *                                  slowly;
 *   ENGINE_BUSY_GRACE_MS  15000  - matched to the supervisor, which
 *                                  restarts after three missed checks
 *                                  five seconds apart. Anything shorter
 *                                  would have the light declaring a
 *                                  death the watchdog does not act on,
 *                                  which is what made it flicker;
 *   lastHealthyAt                - an engine that answered a moment ago
 *                                  and is quiet now is BUSY, not dead.
 *
 * `busy` is not a softer `offline`. It is the honest description of a
 * process that was answering seconds ago.
 */
public static class Engine
{
    public const int HealthTimeoutMs = 5000;
    public const int EngineBusyGraceMs = 15000;

    private static long _lastHealthyAt;

    /// <summary>Overridable so a test can hold time still.</summary>
    public static Func<long> Now { get; set; } =
        () => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    /// <summary>Remember that the engine answered, and when.</summary>
    public static bool NoteHealthy(bool ok)
    {
        if (ok) _lastHealthyAt = Now();
        return ok;
    }

    /// <summary>online / busy / offline, from this answer and the last good one.</summary>
    public static string Liveness(bool okNow)
    {
        if (okNow) return "online";
        if (_lastHealthyAt != 0 && Now() - _lastHealthyAt < EngineBusyGraceMs) return "busy";
        return "offline";
    }

    /// <summary>For the tests: forget what has been seen.</summary>
    public static void ForgetHealth() => _lastHealthyAt = 0;

    public sealed record Endpoint(string Host, string Port);

    /// <summary>
    /// Where the engine is. Note the port stays a STRING when it comes
    /// from the environment, exactly as `process.env.X || cfg...` leaves
    /// it in JavaScript - the value is interpolated into a URL either
    /// way, and a port that silently became a number here would differ
    /// from the original for "018765" or " 18765".
    /// </summary>
    public static Endpoint Base(JsonObject cfg)
    {
        var envHost = Environment.GetEnvironmentVariable("AURION_ENGINE_HOST");
        var envPort = Environment.GetEnvironmentVariable("AURION_ENGINE_PORT");
        var engine = cfg["engine"] as JsonObject;

        var host = !string.IsNullOrEmpty(envHost) ? envHost
            : Truthy(engine?["host"]) ? Str(engine!["host"]) : "127.0.0.1";
        var port = !string.IsNullOrEmpty(envPort) ? envPort
            : Truthy(engine?["port"]) ? Str(engine!["port"]) : "18765";
        return new Endpoint(host, port);
    }

    public sealed record Response(int Status, JsonNode Data);

    /// <summary>One request to the engine. Throws "engine timeout" on a timeout.</summary>
    public static async Task<Response> Request(Endpoint at, string method, string path,
                                               JsonNode? body = null, int timeoutMs = 25000)
    {
        using var http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        using var cts = new CancellationTokenSource(timeoutMs);
        var req = new HttpRequestMessage(new HttpMethod(method), $"http://{at.Host}:{at.Port}{path}");
        if (body is not null)
        {
            req.Content = new StringContent(JsJson.Stringify(body, 0), Encoding.UTF8);
            req.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
        }
        else
        {
            req.Headers.TryAddWithoutValidation("content-type", "application/json");
        }

        HttpResponseMessage res;
        try
        {
            res = await http.SendAsync(req, cts.Token);
        }
        catch (OperationCanceledException) when (cts.IsCancellationRequested)
        {
            throw new TimeoutException("engine timeout");
        }

        var raw = await res.Content.ReadAsStringAsync(CancellationToken.None);
        JsonNode data;
        try
        {
            /* An empty body is {}, and a body that is not JSON is
               reported as the error rather than thrown away. */
            data = raw.Length == 0 ? new JsonObject() : JsonNode.Parse(raw)!;
        }
        catch
        {
            data = new JsonObject { ["ok"] = false, ["error"] = raw };
        }
        var status = (int)res.StatusCode;
        res.Dispose();
        return new Response(status, data);
    }

    /// <summary>
    /// Ask the engine, and translate a failure honestly.
    ///
    /// "Offline" is a diagnosis, not a symptom, and it was being handed
    /// out for a request that simply took longer than the desk was
    /// willing to wait - a backtest did it every time, finishing
    /// perfectly in an engine that answered health checks throughout.
    /// Ask before saying it.
    /// </summary>
    public static async Task<JsonNode> Proxy(Endpoint at, string method, string path,
                                            JsonNode? body = null, int timeoutMs = 25000)
    {
        try
        {
            var result = await Request(at, method, path, body, timeoutMs);
            return result.Data;
        }
        catch (Exception err)
        {
            if (err is TimeoutException && err.Message == "engine timeout")
            {
                var alive = await Healthy(at);
                if (alive)
                    return new JsonObject
                    {
                        ["ok"] = false,
                        ["error"] = "engine_busy",
                        ["detail"] = $"{method} {path} took too long",
                    };
            }
            return new JsonObject
            {
                ["ok"] = false,
                ["error"] = "engine_offline",
                ["detail"] = err.Message,
            };
        }
    }

    public static async Task<bool> Healthy(Endpoint at)
    {
        try
        {
            var result = await Request(at, "GET", "/health", null, HealthTimeoutMs);
            return NoteHealthy(result.Data is JsonObject o && Truthy(o["ok"]));
        }
        catch
        {
            return NoteHealthy(false);
        }
    }

    /// <summary>Which code the engine is running, against which is on disk.</summary>
    public static JsonObject DeriveBuildState(JsonNode? healthData, bool online)
    {
        var data = healthData as JsonObject ?? new JsonObject();
        /* String(x || "") - a falsy field is the empty string, not
           "0" or "false". The desk treats "" as "said nothing", and
           "said nothing" is never a mismatch. */
        string StrOr(string key) => Truthy(data[key]) ? Str(data[key]) : string.Empty;
        var running = StrOr("build_id");
        var engineDir = StrOr("source_dir");
        var pidRaw = Num(data["pid"]) ?? 0;
        var pid = double.IsNaN(pidRaw) ? 0 : (long)pidRaw;
        var startedAt = StrOr("started_at");

        NoteHealthy(online);
        var cmp = BuildId.Compare(running);

        /* Is the engine even looking at the same tree? A permanent
           mismatch has two different causes and the desk used to show
           one message for both: an old process of THIS installation
           (restart it), or a current process of a DIFFERENT installation
           on the same machine (restarting this one will never change the
           number). The paths are the only thing that separates them.
           Compared case-insensitively and without a trailing separator,
           because Windows hands back either. */
        static string Norm(string p) => p.TrimEnd('\\', '/').ToLowerInvariant();
        var differentTree = engineDir.Length > 0 && Norm(engineDir) != Norm(BuildId.SourceDir);

        return new JsonObject
        {
            ["online"] = online,
            ["liveness"] = Liveness(online),
            ["running"] = cmp.Running,
            ["disk"] = cmp.Disk,
            ["engine_dir"] = engineDir,
            ["disk_dir"] = BuildId.SourceDir,
            ["different_tree"] = online && differentTree,
            ["pid"] = pid,
            ["started_at"] = startedAt,
            ["restart_required"] = online && cmp.Stale,
            ["unknown"] = online && !cmp.Known,
        };
    }

    private static bool Truthy(JsonNode? n)
    {
        if (n is null) return false;
        if (n is not JsonValue v) return true;
        if (v.TryGetValue<bool>(out var b)) return b;
        if (v.TryGetValue<string>(out var s)) return s.Length > 0;
        if (v.TryGetValue<double>(out var d)) return d != 0 && !double.IsNaN(d);
        return true;
    }

    private static double? Num(JsonNode? n)
    {
        if (n is JsonValue v)
        {
            if (v.TryGetValue<double>(out var d)) return d;
            if (v.TryGetValue<string>(out var s)
                && double.TryParse(s, System.Globalization.NumberStyles.Float,
                                   System.Globalization.CultureInfo.InvariantCulture, out var p)) return p;
        }
        return null;
    }

    private static string Str(JsonNode? n)
    {
        if (n is null) return string.Empty;
        if (n is JsonValue v)
        {
            if (v.TryGetValue<string>(out var s)) return s;
            if (v.TryGetValue<bool>(out var b)) return b ? "true" : "false";
            if (v.TryGetValue<double>(out var d)) return JsJson.NumberToString(d);
        }
        return n.ToJsonString();
    }
}
