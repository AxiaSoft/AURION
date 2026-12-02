using System.Net.WebSockets;
using System.Net.Sockets;
using System.Net.Http;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Aurion.Desk;

/// <summary>
/// backend/src/index.js: the desk itself.
///
/// The routing table, the security headers, the CORS rule, the two
/// throttles, the role matrix, the end-of-support gate and the engine
/// passthrough. Express is not ported - an HttpListener takes its place -
/// but the chain it ran is, in the order it ran it:
///
///   security headers -> cors -> the raw bridge route -> json body ->
///   language -> the public routes -> the guarded router (session, then
///   the write-method role matrix, then the support gate) -> the json
///   404 for an unclaimed /api path -> the static files -> the app ->
///   the error handler.
///
/// Everything that reaches outside the process is a seam, for the same
/// reason AURION_DESK_EMBED exists on the JavaScript side.
/// </summary>
public static class Desk
{
    /* ---- the seams ----------------------------------------------- */

    public static Func<DateTime> Now = () => DateTime.UtcNow;

    /// <summary>The one call that stops the product.</summary>
    public static Action<string, bool>? Shutdown;

    /// <summary>host.js, which relaunches or restarts the product.</summary>
    public static Action<bool>? HostRestart;

    private static long NowMs() => (long)(Now() - DateTime.UnixEpoch).TotalMilliseconds;

    private static string NowIso() => Now().ToString("yyyy-MM-ddTHH:mm:ss.fffZ",
        System.Globalization.CultureInfo.InvariantCulture);

    /* ---- the two throttles, which keep their counts in this process -- */

    private static readonly Dictionary<string, List<long>> RateHits = new(StringComparer.Ordinal);
    private static readonly Dictionary<string, (int Count, long Reset)> GateHits = new(StringComparer.Ordinal);

    /* Once per process, best effort: a locked screen does not stop the
       engine, so the first blocked request also disarms auto-trading. */
    private static bool _tradingHaltedForSupport;

    private static readonly Dictionary<string, JsonObject> PendingSignup = new(StringComparer.Ordinal);

    public static void Reset()
    {
        RateHits.Clear();
        GateHits.Clear();
        PendingSignup.Clear();
        _tradingHaltedForSupport = false;
        Shutdown = null;
        HostRestart = null;
        CloseServer = null;
        _shuttingDown = null;
        LogLine = line => Console.WriteLine(line);
        PidAlive = DefaultPidAlive;
        try { _supportDeadlineTimer?.Dispose(); } catch { }
        try { _supportFirstTick?.Dispose(); } catch { }
        try { _supportEveryTick?.Dispose(); } catch { }
        _supportDeadlineTimer = null;
        _supportFirstTick = null;
        _supportEveryTick = null;
        Now = () => DateTime.UtcNow;
    }

    /* ---- what a request looks like once it is off the socket ------- */

    public sealed class Req
    {
        public string Method = "GET";
        /* The path with its query string, as Express's originalUrl. */
        public string OriginalUrl = "/";
        /* The path alone, which is what every route test uses. */
        public string Path = "/";
        public string Query = "";
        public Dictionary<string, string> Headers = new(StringComparer.OrdinalIgnoreCase);
        public byte[] Raw = Array.Empty<byte>();
        public JsonNode? Body;
        public string RemoteIp = "127.0.0.1";
        public string Lang = "en";
        /* set by the guarded router */
        public JsonNode? User;
        public JsonNode? Auth;
        public JsonObject Locals = new();
    }

    public sealed class Res
    {
        public int Status = 200;
        public readonly Dictionary<string, string> Headers = new(StringComparer.OrdinalIgnoreCase);
        public byte[] Body = Array.Empty<byte>();
        public bool Sent;

        public Res Json(int status, JsonNode? value)
        {
            Status = status;
            Headers["Content-Type"] = "application/json; charset=utf-8";
            Body = new UTF8Encoding(false).GetBytes(value is null ? "null" : value.ToJsonString(Compact));
            Sent = true;
            return this;
        }

        public Res Json(JsonNode? value) => Json(200, value);

        public Res Text(int status, string contentType, string text)
        {
            Status = status;
            Headers["Content-Type"] = contentType;
            Body = new UTF8Encoding(false).GetBytes(text);
            Sent = true;
            return this;
        }
    }

    private static readonly JsonSerializerOptions Compact = new()
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private static JsonObject Err(string error) => new() { ["ok"] = false, ["error"] = error };
    private static JsonObject Okd(JsonNode? data) => new() { ["ok"] = true, ["data"] = data };

    /* ---- deployment overrides -------------------------------------- */

    private static List<string> EnvList(string name) =>
        (Environment.GetEnvironmentVariable(name) ?? "")
            .Split(',').Select(s => s.Trim()).Where(s => s.Length > 0).ToList();

    private static readonly Regex AllowedOrigin = new(
        @"^(http://(127\.0\.0\.1|localhost)(:\d+)?|app://aurion|https://(127\.0\.0\.1|localhost)(:\d+)?)$",
        RegexOptions.Compiled);

    /* ---- the chain --------------------------------------------------- */

    public static async Task<Res> Handle(Req req)
    {
        var res = new Res();
        try
        {
            SecurityHeaders(req, res);
            if (Cors(req, res)) return res;

            /* The bridge, before the json body parser: MetaTrader's
               WebRequest often sends no Content-Type at all. */
            if (req.Path is "/v1/ea/ingest" or "/api/ea/ingest" && req.Method == "POST")
                return await EaIngest(req, res);
            if (req.Path == "/v1/ea/ingest" && req.Method == "GET")
            {
                return res.Json(new JsonObject
                {
                    ["ok"] = true,
                    ["service"] = "ea-ingest-desk",
                    ["hint"] = "AurionBridge POSTs JSON here",
                });
            }

            ParseJsonBody(req);
            req.Lang = I18n.Detect(QueryValue(req, "lang"), null,
                req.Headers.TryGetValue("Accept-Language", out var al) ? al : null);

            var answered = await Public(req, res);
            if (answered) return res;

            if (req.Path.StartsWith("/api", StringComparison.Ordinal))
            {
                answered = await Guarded(req, res);
                if (answered) return res;
                /* An /api path nobody claimed, answered in json rather
                   than as Express's html page: the desk's fetch wrapper
                   can only report html as "bad_response". */
                var build = "";
                try { build = BuildId.DiskBuildId(); } catch { }
                var tail = req.Path.Length > 4 ? req.Path.Substring(4) : "/";
                return res.Json(404, new JsonObject
                {
                    ["ok"] = false,
                    ["code"] = "unknown_endpoint",
                    ["error"] = $"unknown endpoint {req.Method} /api{tail}",
                    ["endpoint"] = $"{req.Method} /api{tail}",
                    ["build"] = build,
                });
            }

            return Static(req, res);
        }
        catch (Exception err)
        {
            /* The last word on a request that went wrong. The message is
               included because this server is run by the person who would
               be reading the log, on their own machine. */
            if (res.Sent) return res;
            return res.Json(500, new JsonObject
            {
                ["ok"] = false,
                ["code"] = "server_error",
                ["error"] = err.Message.Length > 0 ? err.Message : "server error",
            });
        }
    }

    private static void SecurityHeaders(Req req, Res res)
    {
        var frameAncestors = EnvList("AURION_FRAME_ANCESTORS");
        res.Headers["X-Content-Type-Options"] = "nosniff";
        if (frameAncestors.Count == 0) res.Headers["X-Frame-Options"] = "DENY";
        res.Headers["X-XSS-Protection"] = "0";
        res.Headers["Referrer-Policy"] = "no-referrer";
        res.Headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
        if (req.Path.StartsWith("/api/", StringComparison.Ordinal)
            || req.Path.StartsWith("/v1/", StringComparison.Ordinal))
        {
            res.Headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'";
        }
        else if (frameAncestors.Count > 0)
        {
            var sources = frameAncestors.Contains("*") ? "*" : string.Join(" ", frameAncestors);
            res.Headers["Content-Security-Policy"] = "frame-ancestors " + sources;
        }
        if (Environment.GetEnvironmentVariable("NODE_ENV") == "production")
            res.Headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
    }

    /// <summary>Returns true when the preflight has been answered.</summary>
    private static bool Cors(Req req, Res res)
    {
        var extra = EnvList("AURION_ALLOWED_ORIGINS");
        var wildcard = extra.Contains("*");
        req.Headers.TryGetValue("Origin", out var origin);
        var allowed = string.IsNullOrEmpty(origin)
            || AllowedOrigin.IsMatch(origin)
            || wildcard
            || extra.Contains(origin);
        /* The cors package writes nothing at all for an origin it has
           refused - not the allow header, and not Vary either. A page on
           the internet gets a perfectly ordinary answer that its own
           browser then refuses to hand it. */
        if (allowed)
        {
            res.Headers["Vary"] = "Origin";
            res.Headers["Access-Control-Allow-Credentials"] = "true";
            if (!string.IsNullOrEmpty(origin))
                res.Headers["Access-Control-Allow-Origin"] = origin;
        }

        if (req.Method != "OPTIONS") return false;
        res.Headers["Access-Control-Allow-Methods"] = "GET,POST,PUT,DELETE,OPTIONS";
        res.Headers["Access-Control-Allow-Headers"] = "Content-Type,Authorization";
        res.Headers["Access-Control-Max-Age"] = "86400";
        res.Status = 204;
        res.Sent = true;
        return true;
    }

    private static void ParseJsonBody(Req req)
    {
        req.Body = null;
        if (req.Raw.Length == 0) return;
        if (!req.Headers.TryGetValue("Content-Type", out var ct)) return;
        if (!ct.Contains("application/json", StringComparison.OrdinalIgnoreCase)) return;
        /* A malformed body throws here and lands in the error handler,
           which answers 500 - see the harness, where that is recorded as
           reproduced rather than repaired. */
        req.Body = JsonNode.Parse(new UTF8Encoding(false).GetString(req.Raw));
    }

    private static string? QueryValue(Req req, string key)
    {
        if (req.Query.Length == 0) return null;
        foreach (var pair in req.Query.TrimStart('?').Split('&'))
        {
            var eq = pair.IndexOf('=');
            var name = eq < 0 ? pair : pair.Substring(0, eq);
            if (Uri.UnescapeDataString(name) != key) continue;
            return eq < 0 ? "" : Uri.UnescapeDataString(pair.Substring(eq + 1).Replace("+", " "));
        }
        return null;
    }

    private static JsonObject BodyObj(Req req) => req.Body as JsonObject ?? new JsonObject();

    /* ---- the bridge --------------------------------------------------- */

    /// <summary>
    /// The expert advisor speaks json badly: a byte order mark in front,
    /// a status word around it, a trailing newline. The object is found
    /// between the first brace and the last, because the alternative is a
    /// bridge that silently never connects.
    /// </summary>
    public static JsonNode? ParseLoose(string raw)
    {
        var text = raw.Replace("\u0000", "").TrimStart('\ufeff').Trim();
        if (text.Length == 0) return new JsonObject();
        try { return JsonNode.Parse(text); } catch { }
        var startObj = text.IndexOf('{');
        var startArr = text.IndexOf('[');
        int start;
        if (startObj >= 0 && startArr >= 0) start = Math.Min(startObj, startArr);
        else start = Math.Max(startObj, startArr);
        if (start < 0) throw new FormatException("invalid json");
        try { return JsonNode.Parse(text.Substring(start)); } catch { }
        var end = Math.Max(text.LastIndexOf('}'), text.LastIndexOf(']'));
        if (end > start) return JsonNode.Parse(text.Substring(start, end - start + 1));
        throw new FormatException("invalid json");
    }

    private static async Task<Res> EaIngest(Req req, Res res)
    {
        JsonNode? payload;
        try { payload = ParseLoose(new UTF8Encoding(false).GetString(req.Raw)); }
        catch
        {
            /* 200 with ok:false on purpose: the caller is an expert
               advisor in MetaTrader, and a non-200 is a WebRequest error
               it cannot read. */
            return res.Json(200, new JsonObject
            {
                ["ok"] = false,
                ["error"] = "invalid json",
                ["has_cmd"] = false,
            });
        }
        var data = await Engine.Proxy(Where(), "POST", "/v1/ea/ingest", payload);
        var status = IsOffline(data) ? 503 : 200;
        return res.Json(status, data);
    }

    /* ---- the engine ----------------------------------------------------- */

    private static Engine.Endpoint Where() => Engine.Base(Config.Load());

    private static bool IsOffline(JsonNode? data) =>
        data is JsonObject o && Auth.JsText(o["error"]) == "engine_offline";

    private static bool IsBusy(JsonNode? data) =>
        data is JsonObject o && Auth.JsText(o["error"]) == "engine_busy";

    /// <summary>
    /// 503 means gone. A request that merely outran its timeout while the
    /// engine kept answering health checks is 504, and the desk reads the
    /// difference rather than painting the engine dead.
    /// </summary>
    private static async Task<Res> Passthrough(Req req, Res res, string method, string enginePath)
    {
        var payload = method == "GET" ? null : req.Body;
        var url = enginePath;
        if (method == "GET" && req.Query.Length > 0) url = enginePath + req.Query;
        var data = await Engine.Proxy(Where(), method, url, payload);
        var status = IsOffline(data) ? 503 : IsBusy(data) ? 504 : 200;
        return res.Json(status, data);
    }

    private static void FireAndForget(string method, string path, JsonNode? body)
    {
        try { _ = Engine.Proxy(Where(), method, path, body); } catch { }
    }

    /* ---- the throttles ---------------------------------------------------- */

    private static string ClientIp(Req req)
    {
        if (req.Headers.TryGetValue("x-forwarded-for", out var xf) && xf.Length > 0)
            return xf.Split(',')[0].Trim();
        if (req.Headers.TryGetValue("x-real-ip", out var xr) && xr.Length > 0)
            return xr.Split(',')[0].Trim();
        return req.RemoteIp.Length > 0 ? req.RemoteIp : "local";
    }

    private static bool RateLimited(Req req, string bucket, int limit, long windowMs)
    {
        var key = bucket + ":" + ClientIp(req);
        var now = NowMs();
        RateHits.TryGetValue(key, out var hits);
        var keep = (hits ?? new List<long>()).Where(t => now - t < windowMs).ToList();
        keep.Add(now);
        RateHits[key] = keep;
        return keep.Count > limit;
    }

    private static bool GateThrottle(Req req, int limit, long windowMs)
    {
        var ip = req.Headers.TryGetValue("x-forwarded-for", out var xf) && xf.Length > 0
            ? xf.Split(',')[0].Trim()
            : req.RemoteIp;
        var key = ip + ":" + req.Path;
        var now = NowMs();
        if (!GateHits.TryGetValue(key, out var b) || b.Reset < now) b = (0, now + windowMs);
        b = (b.Count + 1, b.Reset);
        GateHits[key] = b;
        return b.Count <= limit;
    }

    /* body.x != null in JavaScript is false for both null and
       undefined, and true for an empty string. */
    private static bool Present(JsonObject body, string key) =>
        body.ContainsKey(key) && body[key] is not null
        && body[key]!.GetValueKind() != JsonValueKind.Null;

    private static readonly Regex PostgresUrl =
        new(@"\Apostgres(ql)?://", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static JsonNode IdentNode(Identity.Ident ident) => new JsonObject
    {
        ["type"] = ident.Type,
        ["value"] = ident.Value,
    };

    /* String.prototype.slice(0, n) on a string shorter than n is the
       string, not an exception. */
    private static string JsSlice(string s, int n) => s.Length <= n ? s : s.Substring(0, n);

    private static Res FinishAuth(Res res, Req req, JsonNode? user, Identity.Ident? ident)
    {
        if (ident is not null)
            FireAndForget("POST", "/v1/license/bind", new JsonObject { ["identity"] = ident.Value });
        var token = Auth.Sign(user, ReqNode(req));
        return res.Json(Okd(new JsonObject
        {
            ["token"] = token,
            ["user"] = Auth.PublicUser(user),
        }));
    }

    /* auth.js reads the ip and the user agent off the request object it
       is handed; this is that object. */
    private static JsonNode ReqNode(Req req)
    {
        var headers = new JsonObject();
        foreach (var kv in req.Headers) headers[kv.Key.ToLowerInvariant()] = kv.Value;
        return new JsonObject
        {
            ["headers"] = headers,
            ["socket"] = new JsonObject { ["remoteAddress"] = req.RemoteIp },
        };
    }

    /* ---- the public routes -------------------------------------------- */

    private static async Task<bool> Public(Req req, Res res)
    {
        var p = req.Path;
        var m = req.Method;

        /* Is the DESK up? Nothing else: no awaits, no dependencies. */
        if (p == "/api/alive" && m == "GET")
        {
            res.Json(new JsonObject
            {
                ["ok"] = true,
                ["product"] = "AURION",
                ["role"] = "desk",
                ["pid"] = Environment.ProcessId,
            });
            return true;
        }

        if (p == "/api/health" && m == "GET")
        {
            var at = Where();
            /* engine.buildState(): the health check is asked for at
               "/health", not "/v1/health", and it waits only the health
               timeout rather than the full engine patience. Silence is
               not a mismatch - a failure leaves the data empty. */
            JsonNode? healthData = new JsonObject();
            var online = false;
            try
            {
                var hr = await Engine.Request(at, "GET", "/health", null, Engine.HealthTimeoutMs);
                healthData = hr.Data as JsonObject ?? new JsonObject();
                online = healthData is JsonObject ho && Auth.Truthy(ho["ok"]);
            }
            catch { healthData = new JsonObject(); online = false; }
            var build = Engine.DeriveBuildState(healthData, online);
            res.Json(new JsonObject
            {
                ["ok"] = true,
                ["product"] = "AURION",
                ["backend"] = "online",
                ["engine"] = Auth.JsText(build["liveness"]).Length > 0
                    ? build["liveness"]!.DeepClone()
                    : (JsonNode)(online ? "online" : "offline"),
                ["build"] = build.DeepClone(),
                /* Which engine was asked. A desk reporting "offline"
                   while an engine is plainly running is nearly always
                   two different engines - one on the port the config
                   names, one on the port something else chose - and
                   without this line that takes an afternoon to find. */
                ["engine_at"] = at.Host + ":" + at.Port,
                ["engine_home"] = EngineSupervisor.Home() ?? "",
                ["supervisor"] = EngineSupervisor.State(),
            });
            return true;
        }

        if (p == "/api/shutdown" && m == "POST")
        {
            /* From this machine only. The desk listens on 0.0.0.0 so a
               trader can reach it from a phone, which makes "stop the
               whole product" the one endpoint that must not be reachable
               from there. */
            var from = req.RemoteIp.StartsWith("::ffff:", StringComparison.Ordinal)
                ? req.RemoteIp.Substring(7) : req.RemoteIp;
            if (from != "127.0.0.1" && from != "::1" && from != "localhost")
            {
                res.Json(403, Err("local_only"));
                return true;
            }
            var body = BodyObj(req);
            var reason = body["reason"] is null ? "requested" : Auth.JsText(body["reason"]);
            if (reason.Length == 0) reason = "requested";
            var hard = Auth.Truthy(body["hard"]);
            res.Json(new JsonObject
            {
                ["ok"] = true,
                ["product"] = "AURION",
                ["stopping"] = true,
                ["reason"] = reason,
            });
            /* Answered first, stopped afterwards: a caller that is told
               nothing cannot tell a shutdown from a hang. */
            if (Shutdown is not null) Shutdown.Invoke(reason, hard);
            else _ = Task.Run(async () => { await Task.Delay(10); await ShutdownAurion(reason, hard); });
            return true;
        }

        if (p == "/api/meta" && m == "GET")
        {
            /* A desk being opened is a person asking for AURION to work. */
            try
            {
                if (Auth.Truthy(EngineSupervisor.State()["gave_up"]))
                    EngineSupervisor.Resume("a desk page opening");
            }
            catch { }
            var buildDate = "";
            var buildSeq = "01";
            BuildStamp.Stamp? stamped = null;
            try { stamped = BuildStamp.Current(); } catch { stamped = null; }
            if (stamped is not null)
            {
                buildDate = stamped.Date;
                buildSeq = stamped.Seq;
            }
            else
            {
                try
                {
                    var stat = System.IO.File.GetLastWriteTimeUtc(
                        Path.Combine(Paths.Root, "config", "aurion.json"));
                    buildDate = stat.ToString("yyyy-MM-dd",
                        System.Globalization.CultureInfo.InvariantCulture);
                }
                catch
                {
                    buildDate = Now().ToString("yyyy-MM-dd",
                        System.Globalization.CultureInfo.InvariantCulture);
                }
                try { buildSeq = BuildSeq.SeqFor(buildDate, BuildId.DiskBuildId()); } catch { }
            }
            var cfg = Config.Load();
            res.Json(Okd(new JsonObject
            {
                ["first_run"] = Auth.FirstRun(),
                ["needs_owner"] = Auth.NeedsOwner(),
                ["owner"] = Owner.PublicState(),
                ["database"] = Db.Info(),
                ["languages"] = new JsonArray("en", "fa", "ar"),
                ["version"] = Auth.JsText(cfg["version"]).Length > 0
                    ? cfg["version"]!.DeepClone() : (JsonNode)"1.0.0",
                ["build_date"] = buildDate,
                ["build_seq"] = buildSeq,
                ["engine"] = await Engine.Healthy(Where()),
            }));
            return true;
        }

        if (p.StartsWith("/api/i18n/", StringComparison.Ordinal) && m == "GET")
        {
            res.Json(Okd(I18n.Pack(p.Substring("/api/i18n/".Length))));
            return true;
        }

        if (p == "/api/auth/exists" && m == "POST")
        {
            if (RateLimited(req, "exists", 40, 60 * 60 * 1000))
            {
                res.Json(429, Err("rate"));
                return true;
            }
            var body = BodyObj(req);
            var raw = body["identity"] ?? body["username"];
            var ident = Identity.NormalizeLogin(Auth.JsText(raw));
            if (ident is null)
            {
                res.Json(400, Err("username"));
                return true;
            }
            var taken = Auth.Truthy(Auth.FindByIdentity(
                new JsonObject { ["type"] = ident.Type, ["value"] = ident.Value }));
            res.Json(Okd(new JsonObject { ["exists"] = taken, ["type"] = ident.Type }));
            return true;
        }

        /* ---- signing up, in two acts ------------------------------- *
         *
         * A name and a password are not a customer: the address has to
         * be one that can receive a code, and the code has to come
         * back. Act one proves the channel and parks the account in
         * memory; act two creates it. Nothing is written to the
         * database in between - an abandoned signup leaves no row. */
        if (p == "/api/auth/register/start" && m == "POST")
        {
            if (RateLimited(req, "register", 10, 60 * 60 * 1000))
            {
                res.Json(429, Err("rate"));
                return true;
            }
            var body = BodyObj(req);
            var password = Auth.JsText(body["password"]);
            var uname = Identity.NormalizeUsername(Auth.JsText(body["username"]));
            if (uname is null) { res.Json(400, Err("username")); return true; }
            if (password.Length < 8) { res.Json(400, Err("weak_password")); return true; }
            if (Auth.Truthy(Auth.FindByUsername(uname.Value)))
            {
                res.Json(409, Err("already_registered"));
                return true;
            }
            var g = Auth.Truthy(body["gmail"]) ? Identity.NormalizeIdentity(Auth.JsText(body["gmail"])) : null;
            var ph = Auth.Truthy(body["phone"]) ? Identity.NormalizeIdentity(Auth.JsText(body["phone"])) : null;
            if (Auth.Truthy(body["gmail"]) && (g is null || g.Type != "gmail"))
            {
                res.Json(400, Err("identity"));
                return true;
            }
            if (Auth.Truthy(body["phone"]) && (ph is null || ph.Type != "phone"))
            {
                res.Json(400, Err("identity"));
                return true;
            }
            if (g is null && ph is null) { res.Json(400, Err("need_channel")); return true; }
            if (g is not null && Auth.Truthy(Auth.FindByIdentity(IdentNode(g))))
            {
                res.Json(409, Err("already_registered"));
                return true;
            }
            if (ph is not null && Auth.Truthy(Auth.FindByIdentity(IdentNode(ph))))
            {
                res.Json(409, Err("already_registered"));
                return true;
            }
            var lockedGmail = Owner.LockedOwnerGmail();
            if (lockedGmail.Length > 0 && Auth.NeedsOwner() && g is not null
                && g.Value != lockedGmail && Auth.FirstRun())
            {
                res.Json(403, Err("owner_mismatch"));
                return true;
            }
            var channels = new JsonArray();
            if (g is not null)
            {
                var ex = await Identity.ProveExists(g);
                if (!Auth.Truthy(ex["ok"]))
                {
                    res.Json(400, Err(Auth.Truthy(ex["error"]) ? Auth.JsText(ex["error"]) : "identity"));
                    return true;
                }
                var sent = Otp.Issue(g.Value, "signup");
                channels.Add(new JsonObject
                {
                    ["type"] = "gmail",
                    ["to"] = Identity.MaskGmail(g.Value),
                    ["hint"] = Auth.Truthy(sent["dev_hint"]) ? Auth.JsText(sent["dev_hint"]) : "",
                });
            }
            if (ph is not null)
            {
                var ex = await Identity.ProveExists(ph);
                if (!Auth.Truthy(ex["ok"]))
                {
                    res.Json(400, Err(Auth.Truthy(ex["error"]) ? Auth.JsText(ex["error"]) : "identity"));
                    return true;
                }
                var sent = Otp.Issue(ph.Value, "signup");
                channels.Add(new JsonObject
                {
                    ["type"] = "phone",
                    ["to"] = Identity.MaskPhone(ph.Value),
                    ["hint"] = Auth.Truthy(sent["dev_hint"]) ? Auth.JsText(sent["dev_hint"]) : "",
                });
            }
            var ticketId = Auth.NewId();
            PendingSignup[ticketId] = new JsonObject
            {
                ["username"] = uname.Value,
                ["password"] = password,
                ["language"] = Auth.Truthy(body["language"]) ? Auth.JsText(body["language"]) : req.Lang,
                ["display_name"] = JsSlice(Auth.JsText(body["display_name"]), 80),
                ["gmail"] = g is null ? "" : g.Value,
                ["phone"] = ph is null ? "" : ph.Value,
                ["exp"] = NowMs() + 10 * 60 * 1000,
            };
            res.Json(Okd(new JsonObject
            {
                ["ticket"] = ticketId,
                ["need_otp"] = true,
                ["channels"] = channels,
            }));
            return true;
        }

        if (p == "/api/auth/register/confirm" && m == "POST")
        {
            if (RateLimited(req, "register_ok", 20, 60 * 60 * 1000))
            {
                res.Json(429, Err("rate"));
                return true;
            }
            var body = BodyObj(req);
            var ticketKey = Auth.JsText(body["ticket"]);
            PendingSignup.TryGetValue(ticketKey, out var row);
            if (row is null || Auth.ToNumber(row["exp"]) < NowMs())
            {
                res.Json(401, Err("otp"));
                return true;
            }
            var rowGmail = Auth.JsText(row["gmail"]);
            var rowPhone = Auth.JsText(row["phone"]);
            if (rowGmail.Length > 0 && !Otp.Verify(rowGmail, Auth.JsText(body["gmail_code"]), "signup"))
            {
                res.Json(401, Err("otp"));
                return true;
            }
            if (rowPhone.Length > 0 && !Otp.Verify(rowPhone, Auth.JsText(body["phone_code"]), "signup"))
            {
                res.Json(401, Err("otp"));
                return true;
            }
            PendingSignup.Remove(ticketKey);
            var rowName = Auth.JsText(row["username"]);
            if (Auth.Truthy(Auth.FindByUsername(rowName)))
            {
                res.Json(409, Err("already_registered"));
                return true;
            }
            var claimingOwner = rowGmail.Length > 0
                && Owner.ShouldClaimOwner(new Identity.Ident("gmail", rowGmail));
            try
            {
                var created = Auth.CreateUser(new JsonObject
                {
                    ["username"] = rowName,
                    ["password"] = Auth.JsText(row["password"]),
                    ["language"] = Auth.JsText(row["language"]),
                    ["role"] = claimingOwner ? "owner" : "trader",
                    ["identity_type"] = "username",
                    ["is_owner"] = claimingOwner,
                    ["gmail"] = rowGmail,
                    ["phone"] = rowPhone,
                    ["gmail_verified"] = rowGmail.Length > 0 ? 1 : 0,
                    ["phone_verified"] = rowPhone.Length > 0 ? 1 : 0,
                    ["display_name"] = Auth.JsText(row["display_name"]),
                    ["req"] = ReqNode(req),
                });
                var full = Auth.FindById(created?["id"]);
                Auth.LogAccess(full, claimingOwner ? "owner_register" : "register",
                    rowName, ReqNode(req));
                var boundTo = rowGmail.Length > 0
                    ? new Identity.Ident("gmail", rowGmail)
                    : (rowPhone.Length > 0 ? new Identity.Ident("phone", rowPhone) : null);
                FinishAuth(res, req, full, boundTo);
            }
            catch (Auth.AuthError err)
            {
                var taken = err.Message == "username taken";
                var code = taken ? 409 : err.Status;
                res.Json(code, Err(taken ? "already_registered"
                    : (err.Message.Length > 0 ? err.Message : "identity")));
            }
            return true;
        }

        /* The name the first version shipped with. A body carrying a
           ticket is act two; anything else is act one. */
        if (p == "/api/auth/register" && m == "POST")
        {
            var body = BodyObj(req);
            req.Path = Auth.Truthy(body["ticket"])
                ? "/api/auth/register/confirm"
                : "/api/auth/register/start";
            req.OriginalUrl = req.Path + req.Query;
            return await Public(req, res);
        }

        if (p == "/api/auth/setup" && m == "POST")
        {
            var body = BodyObj(req);
            var username = body["username"];
            var password = body["password"];
            if (!Auth.Truthy(username) || !Auth.Truthy(password))
            {
                res.Json(400, Err("need_fields"));
                return true;
            }
            var ident = Identity.NormalizeIdentity(Auth.JsText(username));
            if (ident is null)
            {
                res.Json(400, Err("identity"));
                return true;
            }
            if (Auth.JsText(password).Length < 8)
            {
                res.Json(400, Err("weak_password"));
                return true;
            }
            var claiming = Owner.ShouldClaimOwner(ident);
            if (!claiming && Auth.NeedsOwner() && ident.Type != "gmail")
            {
                res.Json(400, Err("owner_gmail"));
                return true;
            }
            var locked = Owner.LockedOwnerGmail();
            if (Auth.NeedsOwner() && ident.Type == "gmail" && locked.Length > 0 && ident.Value != locked)
            {
                res.Json(403, Err("owner_mismatch"));
                return true;
            }
            if (!Auth.FirstRun() && !Auth.NeedsOwner() && !claiming)
            {
                res.Json(409, Err("already_initialized"));
                return true;
            }
            if (claiming && ident.Type != "gmail")
            {
                res.Json(400, Err("owner_gmail"));
                return true;
            }
            try
            {
                var language = Auth.Truthy(body["language"]) ? Auth.JsText(body["language"]) : req.Lang;
                var user = Auth.CreateUser(new JsonObject
                {
                    ["username"] = ident.Value,
                    ["password"] = Auth.JsText(password),
                    ["language"] = language,
                    ["role"] = claiming ? "owner" : "admin",
                    ["identity_type"] = ident.Type,
                    ["is_owner"] = claiming,
                    ["req"] = ReqNode(req),
                });
                var token = Auth.Sign(user, ReqNode(req));
                FireAndForget("POST", "/v1/license/bind", new JsonObject { ["identity"] = ident.Value });
                /* the whole row, not publicUser - as the JavaScript does */
                res.Json(Okd(new JsonObject { ["token"] = token, ["user"] = user?.DeepClone() }));
            }
            catch (Auth.AuthError err)
            {
                var code = err.Message == "username taken" ? 409 : err.Status;
                res.Json(code, Err(err.Message.Length > 0 ? err.Message : "identity"));
            }
            return true;
        }

        if (p == "/api/auth/login" && m == "POST")
        {
            var body = BodyObj(req);
            var lookup = Auth.JsText(body["username"]).Trim();
            var user = Auth.Authenticate(lookup, Auth.JsText(body["password"]));
            if (!Auth.Truthy(user))
            {
                Auth.LogAccess(null, "login_fail", lookup, ReqNode(req));
                res.Json(401, Err("invalid"));
                return true;
            }
            if (Auth.ToNumber(user?["totp_enabled"]) == 1)
            {
                var ticket = Auth.IssueTotpTicket(user);
                Auth.LogAccess(user, "login_totp_pending", null, ReqNode(req));
                res.Json(Okd(new JsonObject { ["need_totp"] = true, ["ticket"] = ticket }));
                return true;
            }
            var ident = Identity.NormalizeLogin(lookup);
            Auth.LogAccess(user, "login", null, ReqNode(req));
            FinishAuth(res, req, user, ident is not null && ident.Type != "username" ? ident : null);
            return true;
        }

        if (p == "/api/auth/login/totp" && m == "POST")
        {
            var body = BodyObj(req);
            var ticket = Auth.JsText(body["ticket"]);
            var user = Auth.PeekTotpTicket(ticket);
            if (!Auth.Truthy(user) || !Auth.TotpCheck(user, Auth.JsText(body["code"])))
            {
                res.Json(401, Err("otp"));
                return true;
            }
            Auth.ConsumeTotpTicket(ticket);
            var ident = Identity.NormalizeIdentity(Auth.JsText(user?["username"]));
            Auth.LogAccess(user, "login", "totp", ReqNode(req));
            FinishAuth(res, req, user, ident);
            return true;
        }

        if (p == "/api/auth/otp/request" && m == "POST")
        {
            var body = BodyObj(req);
            var ident = Identity.NormalizeIdentity(Auth.JsText(body["identity"] ?? body["username"]));
            if (ident is null) { res.Json(400, Err("identity")); return true; }
            var sent = Otp.Issue(ident.Value);
            res.Json(Okd(new JsonObject
            {
                ["channel"] = sent["channel"]?.DeepClone(),
                ["hint"] = sent["dev_hint"]?.DeepClone(),
            }));
            return true;
        }

        if (p == "/api/auth/otp/verify" && m == "POST")
        {
            var body = BodyObj(req);
            var ident = Identity.NormalizeIdentity(Auth.JsText(body["identity"] ?? body["username"]));
            if (ident is null) { res.Json(400, Err("identity")); return true; }
            if (!Otp.Verify(ident.Value, Auth.JsText(body["code"])))
            {
                res.Json(401, Err("otp"));
                return true;
            }
            res.Json(new JsonObject { ["ok"] = true });
            return true;
        }

        if (p == "/api/license" && m == "GET")
        {
            var data = await Engine.Proxy(Where(), "GET", "/v1/license");
            res.Json(IsOffline(data) ? 503 : 200, data);
            return true;
        }

        if (p == "/api/license/activate" && m == "POST")
        {
            if (!GateThrottle(req, 12, 10 * 60 * 1000))
            {
                res.Json(429, Err("too_many_requests"));
                return true;
            }
            var data = await Engine.Proxy(Where(), "POST", "/v1/license/activate", req.Body ?? new JsonObject());
            res.Json(IsOffline(data) ? 503 : 200, data);
            return true;
        }

        /* The way in when there is no account yet: the licence itself
           is the credential. Premium keys pass; everyone else has to
           have clicked "I don't have a key" first, which is what the
           freemium mode means. */
        if (p == "/api/auth/license-session" && m == "POST")
        {
            if (!GateThrottle(req, 40, 60 * 60 * 1000))
            {
                res.Json(429, Err("too_many_requests"));
                return true;
            }
            var lic = await Engine.Proxy(Where(), "GET", "/v1/license");
            if (lic is null || IsOffline(lic))
            {
                /* Carrying the reason. "Engine is not reachable yet"
                   is what the trader sees, and when the engine IS
                   answering health checks that sentence is not only
                   unhelpful, it is wrong: what failed was this one
                   call, and only its own detail says why. */
                var detail = Auth.JsText(lic?["detail"]);
                EngineSupervisor.LogLine("license gate: /v1/license refused: "
                    + (detail.Length > 0 ? detail : "no answer") + " at " + Where().Host + ":" + Where().Port);
                res.Json(503, new JsonObject
                {
                    ["ok"] = false,
                    ["error"] = "engine_offline",
                    ["detail"] = detail,
                });
                return true;
            }
            var licData = (lic as JsonObject)?["data"] as JsonObject ?? new JsonObject();
            var body = BodyObj(req);
            var mode = Auth.Truthy(body["mode"]) ? Auth.JsText(body["mode"]) : "auto";
            if (!Auth.Truthy(licData["premium"]) && mode != "freemium")
            {
                res.Json(402, new JsonObject
                {
                    ["ok"] = false,
                    ["error"] = "key_required",
                    ["license"] = licData.DeepClone(),
                });
                return true;
            }
            /* Whoever the owner is. See Auth.Owner: a desk that
               already has one - under any name - signs that one in
               rather than trying to create a second and failing. */
            var holder = Auth.Owner() ?? Auth.FindByUsername("owner");
            var why = "";
            if (!Auth.Truthy(holder))
            {
                /* No owner to sign in, so make one. The name must be
                   free: a disabled or non-owner row already called
                   "owner" is exactly the state that made this throw
                   "username taken", leave the gate with nobody to
                   sign, and answer owner_unavailable. */
                var taken = Auth.Truthy(Auth.FindByUsername("owner"));
                var name = taken
                    ? "owner-" + Convert.ToHexString(Auth.RandomBytes(4)).ToLowerInvariant()
                    : "owner";
                try
                {
                    holder = Auth.CreateUser(new JsonObject
                    {
                        ["username"] = name,
                        ["password"] = Convert.ToHexString(Auth.RandomBytes(18)).ToLowerInvariant(),
                        ["language"] = req.Lang.Length > 0 ? req.Lang : "en",
                        ["role"] = "owner",
                        ["is_owner"] = true,
                        ["req"] = ReqNode(req),
                    });
                    if (!Auth.Truthy(holder))
                    {
                        /* CreateUser can also come back empty-handed
                           without throwing: it returns the row it
                           just wrote, read back through the cache.
                           An insert that does not survive the reload
                           lands here, and it used to land silently. */
                        why = "created '" + name + "' but it did not come back; users="
                            + Auth.AllUsers().Count;
                    }
                }
                catch (Exception err)
                {
                    why = "create '" + name + "' failed: " + err.Message;
                }
                if (why.Length > 0)
                {
                    why += "; db=" + Db.CurrentSnapshot().Driver;
                    var dbErr = Db.CurrentSnapshot().Error;
                    if (!string.IsNullOrEmpty(dbErr)) why += "; db_error=" + dbErr;
                    EngineSupervisor.LogLine("license gate: " + why);
                    holder = Auth.Owner() ?? Auth.FindByUsername("owner");
                }
            }
            if (!Auth.Truthy(holder))
            {
                /* The reason travels with the refusal. This route is
                   loopback-only and reaches a trader who is locked
                   out of their own desk with no other way to ask
                   what went wrong. */
                res.Json(500, new JsonObject
                {
                    ["ok"] = false,
                    ["error"] = "owner_unavailable",
                    ["detail"] = why.Length > 0 ? why : "no owner, and no attempt was made",
                });
                return true;
            }
            var sessionToken = Auth.Sign(holder, ReqNode(req));
            Auth.LogAccess(holder, "license_gate",
                Auth.Truthy(licData["premium"]) ? "premium" : "freemium", ReqNode(req));
            res.Json(new JsonObject
            {
                ["ok"] = true,
                ["data"] = new JsonObject
                {
                    ["token"] = sessionToken,
                    ["user"] = holder?.DeepClone(),
                },
                ["license"] = licData.DeepClone(),
            });
            return true;
        }

        /* The two routes that are behind a session but not behind the
           guarded router's role matrix. */
        if (p == "/api/auth/logout" && m == "POST")
        {
            var gate = Auth.MiddlewareDecision(ReqNode(req));
            if (Auth.ToNumber(gate["status"]) != 0)
            {
                res.Json((int)Auth.ToNumber(gate["status"]), Err(Auth.JsText(gate["error"])));
                return true;
            }
            Auth.RevokeSession(gate["auth"]?["jti"]);
            Auth.LogAccess(gate["user"], "logout", null, ReqNode(req));
            res.Json(new JsonObject { ["ok"] = true });
            return true;
        }

        if (p == "/api/auth/me" && m == "GET")
        {
            var gate = Auth.MiddlewareDecision(ReqNode(req));
            if (Auth.ToNumber(gate["status"]) != 0)
            {
                res.Json((int)Auth.ToNumber(gate["status"]), Err(Auth.JsText(gate["error"])));
                return true;
            }
            res.Json(Okd(gate["user"]?.DeepClone()));
            return true;
        }

        if (p == "/api/auth/language" && m == "POST")
        {
            var gate = Auth.MiddlewareDecision(ReqNode(req));
            if (Auth.ToNumber(gate["status"]) != 0)
            {
                res.Json((int)Auth.ToNumber(gate["status"]), Err(Auth.JsText(gate["error"])));
                return true;
            }
            var language = Auth.JsText(BodyObj(req)["language"]);
            if (language is not ("en" or "fa" or "ar"))
            {
                res.Json(400, Err("language"));
                return true;
            }
            var updated = Auth.UpdateLanguage(gate["user"]?["id"], language);
            var token = Auth.Sign(updated?.DeepClone(), null);
            res.Json(Okd(new JsonObject { ["user"] = updated?.DeepClone(), ["token"] = token }));
            return true;
        }

        if (p.StartsWith("/api/exports/", StringComparison.Ordinal) && m == "GET")
        {
            var gate = Auth.MiddlewareDecision(ReqNode(req));
            if (Auth.ToNumber(gate["status"]) != 0)
            {
                res.Json((int)Auth.ToNumber(gate["status"]), Err(Auth.JsText(gate["error"])));
                return true;
            }
            var raw = Uri.UnescapeDataString(p.Substring("/api/exports/".Length));
            var name = Path.GetFileName(raw.Replace('\\', '/'));
            if (!Regex.IsMatch(name, @"^[A-Za-z0-9._-]+\.xlsx$", RegexOptions.IgnoreCase))
            {
                res.Json(400, Err("bad_filename"));
                return true;
            }
            var dir = Path.Combine(Paths.Data, "exports");
            var dest = Path.Combine(dir, name);
            if (!dest.StartsWith(dir + Path.DirectorySeparatorChar, StringComparison.Ordinal)
                || !System.IO.File.Exists(dest))
            {
                res.Json(404, Err("missing"));
                return true;
            }
            res.Status = 200;
            res.Headers["Cache-Control"] = "no-store";
            res.Headers["Content-Type"] =
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            res.Headers["Content-Disposition"] = "attachment; filename=\"" + name + "\"";
            res.Body = System.IO.File.ReadAllBytes(dest);
            res.Sent = true;
            return true;
        }

        return false;
    }

    /* ---- the guarded router ------------------------------------------- */

    private static readonly (string Method, string Path, string Engine)[] Passthroughs =
    {
        ("GET", "/license", "/v1/license"),
        ("POST", "/license/activate", "/v1/license/activate"),
        ("GET", "/updates", "/v1/updates"),
        ("GET", "/status", "/v1/status"),
        ("GET", "/account", "/v1/account"),
        ("GET", "/positions", "/v1/positions"),
        ("GET", "/orders", "/v1/orders"),
        ("GET", "/ticks", "/v1/ticks"),
        ("GET", "/candles", "/v1/candles"),
        ("GET", "/agents", "/v1/agents"),
        ("GET", "/chart/signals", "/v1/chart/signals"),
        ("POST", "/chart/signals", "/v1/chart/signals"),
        ("GET", "/terminals", "/v1/terminals"),
        ("POST", "/terminals/restart", "/v1/terminals/restart"),
        ("GET", "/ai", "/v1/ai"),
        ("POST", "/ai/train", "/v1/ai/train"),
        ("POST", "/market", "/v1/market"),
        ("POST", "/mt5/disconnect", "/v1/mt5/disconnect"),
        ("POST", "/order", "/v1/order"),
        ("POST", "/flatten", "/v1/flatten"),
        ("POST", "/kill", "/v1/kill"),
        ("POST", "/safe", "/v1/safe"),
        ("GET", "/strategies", "/v1/strategies"),
        ("POST", "/strategies/apply", "/v1/strategies/apply"),
        ("POST", "/strategies/toggle", "/v1/strategies/toggle"),
        ("POST", "/auto", "/v1/auto"),
        ("POST", "/danger", "/v1/danger"),
        ("POST", "/risk_free", "/v1/risk_free"),
        ("POST", "/money", "/v1/money"),
        ("POST", "/timezone", "/v1/timezone"),
        ("POST", "/strategies/upload", "/v1/strategies/upload"),
        ("GET", "/strategies/source", "/v1/strategies/source"),
        ("POST", "/strategies/update", "/v1/strategies/update"),
        ("POST", "/strategies/delete", "/v1/strategies/delete"),
        ("GET", "/strategies/template", "/v1/strategies/template"),
        ("GET", "/experts", "/v1/experts"),
        ("GET", "/experts/source", "/v1/experts/source"),
        ("GET", "/prop", "/v1/prop"),
        ("POST", "/prop", "/v1/prop"),
        ("POST", "/prop/unlock", "/v1/prop/unlock"),
        ("POST", "/prop/lock", "/v1/prop/lock"),
        ("POST", "/prop/enable", "/v1/prop/enable"),
        ("GET", "/history", "/v1/history"),
        ("GET", "/equity", "/v1/equity"),
        ("GET", "/logs", "/v1/logs"),
        ("POST", "/history/reset", "/v1/history/reset"),
        ("POST", "/backtest", "/v1/backtest"),
        ("POST", "/backtest/cancel", "/v1/backtest/cancel"),
        ("GET", "/backtest", "/v1/backtest"),
        ("GET", "/analysis", "/v1/analysis"),
        ("GET", "/config", "/v1/config"),
        ("POST", "/config", "/v1/config"),
        ("GET", "/telegram", "/v1/telegram"),
        ("POST", "/telegram", "/v1/telegram"),
        ("POST", "/telegram/pair", "/v1/telegram/pair"),
        ("POST", "/telegram/test", "/v1/telegram/test"),
        ("POST", "/telegram/unlink", "/v1/telegram/unlink"),
        ("GET", "/market/session", "/v1/market/session"),
        ("GET", "/news", "/v1/news"),
        ("GET", "/symbols", "/v1/symbols"),
        ("GET", "/robot", "/v1/robot"),
        ("POST", "/persist", "/v1/persist"),
    };

    private static void HaltTradingForSupport()
    {
        if (_tradingHaltedForSupport) return;
        _tradingHaltedForSupport = true;
        FireAndForget("POST", "/v1/auto", new JsonObject { ["enabled"] = false });
    }

    /// <summary>Returns false when nothing under /api claimed the path.</summary>
    private static async Task<bool> Guarded(Req req, Res res)
    {
        var sub = req.Path.Length > 4 ? req.Path.Substring(4) : "/";
        if (sub.Length == 0) sub = "/";
        var m = req.Method;

        /* the session */
        var gate = Auth.MiddlewareDecision(ReqNode(req));
        if (Auth.ToNumber(gate["status"]) != 0)
        {
            res.Json((int)Auth.ToNumber(gate["status"]), Err(Auth.JsText(gate["error"])));
            return true;
        }
        req.User = gate["user"]?.DeepClone();
        req.Auth = gate["auth"]?.DeepClone();
        var user = req.User;
        var role = Auth.JsText(user?["role"]);
        var isOwner = Auth.Truthy(user?["is_owner"]);

        /* the write-method role matrix */
        if (m is not ("GET" or "HEAD" or "OPTIONS"))
        {
            var open = sub == "/auth/language"
                || sub == "/users" || sub.StartsWith("/users/", StringComparison.Ordinal)
                || sub == "/access"
                || sub.StartsWith("/profile", StringComparison.Ordinal)
                || sub.StartsWith("/billing", StringComparison.Ordinal)
                || sub.StartsWith("/notify", StringComparison.Ordinal)
                || sub.StartsWith("/owner", StringComparison.Ordinal)
                || sub.StartsWith("/database", StringComparison.Ordinal)
                || sub == "/settings/machine";
            if (!open)
            {
                var roles = sub is "/host/factory-reset" or "/host/restart" or "/config"
                    ? new[] { "owner", "admin" }
                    : new[] { "owner", "admin", "trader" };
                var decision = Auth.RoleDecision(user, roles);
                if (Auth.ToNumber(decision["status"]) != 0)
                {
                    res.Json((int)Auth.ToNumber(decision["status"]), Err(Auth.JsText(decision["error"])));
                    return true;
                }
            }
        }

        /* end of support */
        var support = SupportWindow.Status();
        req.Locals["support"] = support.DeepClone();
        if (Auth.Truthy(support["expired"]) && !SupportWindow.IsAllowedWhileExpired(m, sub))
        {
            HaltTradingForSupport();
            res.Json(451, new JsonObject
            {
                ["ok"] = false,
                ["error"] = "support_expired",
                ["support"] = support.DeepClone(),
            });
            return true;
        }

        /* ---- the owner's routes ------------------------------------ */

        bool OwnerOnly()
        {
            var d = Auth.RoleDecision(user, new[] { "owner" });
            if (Auth.ToNumber(d["status"]) == 0) return false;
            res.Json((int)Auth.ToNumber(d["status"]), Err(Auth.JsText(d["error"])));
            return true;
        }

        if (sub == "/users" && m == "GET")
        {
            if (OwnerOnly()) return true;
            res.Json(Okd(Auth.ListUsers()));
            return true;
        }
        if (sub == "/access" && m == "GET")
        {
            if (OwnerOnly()) return true;
            /* Number(req.query.limit) || 80 */
            var limit = Auth.ToNumber(JsonValue.Create(QueryValue(req, "limit")));
            res.Json(Okd(Auth.ListAccess(JsonValue.Create(
                double.IsFinite(limit) && limit != 0 ? limit : 80))));
            return true;
        }
        if (sub == "/users" && m == "POST")
        {
            if (OwnerOnly()) return true;
            var body = BodyObj(req);
            if (!Auth.Truthy(body["username"]) || !Auth.Truthy(body["password"]))
            {
                res.Json(400, Err("need_fields"));
                return true;
            }
            var ident = Identity.NormalizeIdentity(Auth.JsText(body["username"]));
            if (ident is null) { res.Json(400, Err("identity")); return true; }
            if (Auth.JsText(body["password"]).Length < 8)
            {
                res.Json(400, Err("weak_password"));
                return true;
            }
            var wantRole = Auth.Truthy(body["role"]) && Auth.JsText(body["role"]) != "owner"
                ? Auth.JsText(body["role"]) : "trader";
            try
            {
                var made = Auth.CreateUser(new JsonObject
                {
                    ["username"] = ident.Value,
                    ["password"] = Auth.JsText(body["password"]),
                    ["language"] = Auth.Truthy(body["language"]) ? Auth.JsText(body["language"])
                        : (Auth.JsText(user?["language"]).Length > 0 ? Auth.JsText(user?["language"]) : "en"),
                    ["role"] = wantRole,
                    ["identity_type"] = ident.Type,
                    ["is_owner"] = false,
                    ["req"] = ReqNode(req),
                });
                res.Json(Okd(made?.DeepClone()));
            }
            catch (Auth.AuthError err)
            {
                res.Json(err.Status, Err(err.Message.Length > 0 ? err.Message : "identity"));
            }
            return true;
        }

        /* ---- the profile ------------------------------------------- */

        if (sub == "/profile" && m == "GET")
        {
            res.Json(Okd(Auth.PublicUser(Auth.FindById(user?["id"]))));
            return true;
        }
        if (sub == "/profile" && m == "POST")
        {
            res.Json(Okd(Auth.UpdateProfile(user?["id"], BodyObj(req))));
            return true;
        }
        if (sub == "/profile/password" && m == "POST")
        {
            var body = BodyObj(req);
            var outp = Auth.SetPassword(user?["id"], body["current"], body["next"]);
            res.Json(Auth.Truthy(outp["ok"]) ? 200 : 400, outp);
            return true;
        }
        if (sub == "/profile/settings" && m == "GET")
        {
            res.Json(Okd(Auth.GetSettings(user?["id"])));
            return true;
        }
        if (sub == "/profile/totp/start" && m == "POST")
        {
            res.Json(Auth.TotpStart(user?["id"]));
            return true;
        }
        if (sub == "/profile/totp/confirm" && m == "POST")
        {
            var outp = Auth.TotpConfirm(user?["id"], Auth.JsText(BodyObj(req)["code"]));
            res.Json(Auth.Truthy(outp["ok"]) ? 200 : 400, outp);
            return true;
        }
        if (sub == "/profile/totp/disable" && m == "POST")
        {
            var outp = Auth.TotpDisable(user?["id"], Auth.JsText(BodyObj(req)["code"]));
            res.Json(Auth.Truthy(outp["ok"]) ? 200 : 400, outp);
            return true;
        }

        if (sub == "/profile/settings" && m == "POST")
        {
            var body = BodyObj(req);
            var saved = Auth.SaveSettings(user?["id"], body);
            var canMachine = isOwner || role == "admin";
            var machineSaved = true;
            if (canMachine && (Present(body, "mt5_path") || Present(body, "mt5_login")
                || Present(body, "mt5_server")))
            {
                try
                {
                    var live = Config.Load();
                    var mt5 = live["mt5"] as JsonObject ?? new JsonObject();
                    live["mt5"] = mt5;
                    if (Present(body, "mt5_path")) mt5["terminal_path"] = Auth.JsText(body["mt5_path"]);
                    if (Present(body, "mt5_login"))
                    {
                        var n = Auth.ToNumber(body["mt5_login"]);
                        mt5["login"] = double.IsFinite(n) ? (long)n : 0;
                    }
                    if (Present(body, "mt5_server")) mt5["server"] = Auth.JsText(body["mt5_server"]);
                    Config.Save(live);
                    FireAndForget("POST", "/v1/config", new JsonObject
                    {
                        ["mt5"] = new JsonObject
                        {
                            ["terminal_path"] = mt5["terminal_path"]?.DeepClone(),
                            ["login"] = mt5["login"]?.DeepClone(),
                            ["server"] = mt5["server"]?.DeepClone(),
                        },
                    });
                }
                catch { machineSaved = false; /* the account row is the source of truth */ }
            }
            res.Json(new JsonObject
            {
                ["ok"] = true,
                ["data"] = saved.DeepClone(),
                ["machine"] = canMachine,
                ["machine_saved"] = machineSaved,
            });
            return true;
        }

        /* An address the account did not sign up with. Proved before it
           is attached, so an unreachable channel is never stored. */
        if (sub == "/profile/channel" && m == "POST")
        {
            var ident = Identity.NormalizeIdentity(Auth.JsText(BodyObj(req)["identity"]));
            if (ident is null) { res.Json(400, Err("identity")); return true; }
            var exists = await Identity.ProveExists(ident);
            if (!Auth.Truthy(exists["ok"]))
            {
                res.Json(400, Err(Auth.Truthy(exists["error"]) ? Auth.JsText(exists["error"]) : "identity"));
                return true;
            }
            res.Json(Okd(Auth.AttachChannel(user?["id"], IdentNode(ident))));
            return true;
        }
        if (sub == "/profile/verify/request" && m == "POST")
        {
            var channel = Auth.JsText(BodyObj(req)["channel"]);
            var full = Auth.FindById(user?["id"]);
            var target = Auth.JsText(channel == "phone" ? full?["phone"] : full?["gmail"]);
            if (target.Length == 0) { res.Json(400, Err("identity")); return true; }
            var exists = await Identity.ProveExists(Identity.NormalizeIdentity(target));
            if (!Auth.Truthy(exists["ok"]))
            {
                res.Json(400, Err(Auth.Truthy(exists["error"]) ? Auth.JsText(exists["error"]) : "identity"));
                return true;
            }
            var outp = Otp.Issue(target, "verify");
            res.Json(Okd(new JsonObject
            {
                ["channel"] = outp["channel"]?.DeepClone(),
                ["hint"] = outp["dev_hint"]?.DeepClone(),
            }));
            return true;
        }
        if (sub == "/profile/verify/confirm" && m == "POST")
        {
            var body = BodyObj(req);
            var channel = Auth.JsText(body["channel"]);
            var full = Auth.FindById(user?["id"]);
            var target = Auth.JsText(channel == "phone" ? full?["phone"] : full?["gmail"]);
            if (target.Length == 0 || !Otp.Verify(target, Auth.JsText(body["code"]), "verify"))
            {
                res.Json(401, Err("otp"));
                return true;
            }
            res.Json(Okd(Auth.MarkVerified(user?["id"], channel == "phone" ? "phone" : "gmail")));
            return true;
        }

        /* ---- the owner's people ------------------------------------- */

        if (sub.StartsWith("/users/", StringComparison.Ordinal) && m == "POST")
        {
            var rest = sub.Substring("/users/".Length);
            var cut = rest.LastIndexOf('/');
            if (cut > 0)
            {
                var targetId = rest.Substring(0, cut);
                var action = rest.Substring(cut + 1);
                if (action is "role" or "disable" or "enable")
                {
                    if (OwnerOnly()) return true;
                    if (action == "disable" && targetId == Auth.JsText(user?["id"]))
                    {
                        res.Json(400, Err("self"));
                        return true;
                    }
                    try
                    {
                        var changed = action == "role"
                            ? Auth.SetRole(targetId, Auth.JsText(BodyObj(req)["role"]), user, ReqNode(req))
                            : Auth.SetDisabled(targetId, action == "disable", user, ReqNode(req));
                        if (!Auth.Truthy(changed)) { res.Json(404, Err("missing")); return true; }
                        res.Json(Okd(changed));
                    }
                    catch (Auth.AuthError err)
                    {
                        res.Json(err.Status, Err(err.Message));
                    }
                    return true;
                }
            }
        }

        /* ---- paying ------------------------------------------------- */

        if (sub == "/billing/checkout" && m == "POST")
        {
            var full = Auth.FindById(user?["id"]);
            var pub = Auth.PublicUser(full) as JsonObject ?? new JsonObject();
            if (!Auth.Truthy(pub["gmail_verified"]) && !Auth.Truthy(pub["phone_verified"]))
            {
                res.Json(400, Err("verify_first"));
                return true;
            }
            var outp = Billing.Checkout(pub, Auth.JsText(BodyObj(req)["plan"]));
            res.Json(Auth.Truthy(outp["ok"]) ? 200 : 400, outp);
            return true;
        }

        /* ---- where the data lives ----------------------------------- */

        if (sub == "/database" && m == "POST")
        {
            if (!isOwner && role != "admin") { res.Json(403, Err("forbidden")); return true; }
            var url = Auth.JsText(BodyObj(req)["url"]).Trim();
            if (url.Length > 0 && !PostgresUrl.IsMatch(url))
            {
                res.Json(400, Err("db_url"));
                return true;
            }
            var live = Config.Load();
            var database = live["database"] as JsonObject ?? new JsonObject();
            database["driver"] = url.Length > 0 ? "postgres" : "sqlite";
            database["url"] = url;
            live["database"] = database;
            Config.Save(live);
            Auth.LogAccess(user, "database_url", url.Length > 0 ? "postgres" : "sqlite", ReqNode(req));
            var info = Db.Info();
            info["saved"] = true;
            info["restart"] = true;
            res.Json(Okd(info));
            return true;
        }

        /* ---- MetaTrader, which is saved whether or not it connects --- */

        if (sub == "/mt5/connect" && m == "POST")
        {
            var body = BodyObj(req);
            try
            {
                Auth.SaveSettings(user?["id"], new JsonObject
                {
                    ["mt5_path"] = body["terminal_path"]?.DeepClone(),
                    ["mt5_login"] = body["login"]?.DeepClone(),
                    ["mt5_server"] = body["server"]?.DeepClone(),
                });
            }
            catch { /* keep going */ }
            try
            {
                var live = Config.Load();
                var mt5 = live["mt5"] as JsonObject ?? new JsonObject();
                live["mt5"] = mt5;
                if (Present(body, "terminal_path")) mt5["terminal_path"] = Auth.JsText(body["terminal_path"]);
                if (Present(body, "login"))
                {
                    var n = Auth.ToNumber(body["login"]);
                    mt5["login"] = double.IsFinite(n) ? (long)n : 0;
                }
                if (Present(body, "server")) mt5["server"] = Auth.JsText(body["server"]);
                if (Auth.Truthy(body["password"])) mt5["password"] = Auth.JsText(body["password"]);
                Config.Save(live);
            }
            catch { /* the account row is already stored */ }
            var data = await Engine.Proxy(Where(), "POST", "/v1/mt5/connect", body);
            if (IsOffline(data))
            {
                res.Json(new JsonObject
                {
                    ["ok"] = true,
                    ["saved"] = true,
                    ["engine"] = "offline",
                    ["error"] = "engine_offline",
                });
                return true;
            }
            if (data is JsonObject dobj)
            {
                var merged = dobj.DeepClone()!.AsObject();
                merged["saved"] = true;
                res.Json(merged);
            }
            else
            {
                res.Json(new JsonObject { ["ok"] = true, ["saved"] = true });
            }
            return true;
        }

        /* ---- the workbook ------------------------------------------- */

        if (sub == "/export/excel" && m == "POST")
        {
            var body = BodyObj(req);
            var lang = Auth.Truthy(body["lang"]) ? Auth.JsText(body["lang"])
                : (Auth.Truthy(user?["language"]) ? Auth.JsText(user?["language"]) : req.Lang);
            var at = Where();
            /* Four questions at once, as Promise.all does: an export that
               asked them in turn took four times as long for no reason. */
            var historyTask = Engine.Proxy(at, "GET", "/v1/history?limit=2000");
            var equityTask = Engine.Proxy(at, "GET", "/v1/equity?limit=4000");
            var accountTask = Engine.Proxy(at, "GET", "/v1/account");
            var snapshotTask = Engine.Proxy(at, "GET", "/v1/snapshot");
            await Task.WhenAll(historyTask, equityTask, accountTask, snapshotTask);
            var trades = (await historyTask) is JsonObject h ? h["data"] as JsonArray : null;
            var equity = (await equityTask) is JsonObject e ? e["data"] as JsonArray : null;
            var account = (await accountTask) is JsonObject a ? a["data"] as JsonObject : null;
            var snap = (await snapshotTask) is JsonObject sn ? sn["data"] as JsonObject : null;
            var metrics = snap?["prop"] as JsonObject;
            try
            {
                var file = Excel.ExportHistory(lang, trades ?? new JsonArray(), equity ?? new JsonArray(),
                    account ?? new JsonObject(), metrics ?? new JsonObject());
                res.Json(Okd(new JsonObject
                {
                    ["filename"] = file.Filename,
                    ["url"] = "/api/exports/" + file.Filename,
                }));
            }
            catch (Exception err)
            {
                res.Json(500, Err(err.Message));
            }
            return true;
        }

        /* ---- ownership, the database, notifications ----------------- */

        if (sub == "/owner" && m == "GET")
        {
            res.Json(Okd(Owner.PublicState()));
            return true;
        }
        if (sub == "/owner/lock" && m == "POST")
        {
            var allowed = isOwner || (Auth.NeedsOwner() && (role == "admin" || role == "owner"));
            if (!allowed) { res.Json(403, Err("forbidden")); return true; }
            try
            {
                var gmail = Owner.LockOwnerGmail(Auth.JsText(BodyObj(req)["gmail"]));
                Auth.LogAccess(user, "owner_locked", gmail, ReqNode(req));
                res.Json(Okd(Owner.PublicState()));
            }
            catch (OwnerGmailException err)
            {
                res.Json(err.Status, Err(err.Message));
            }
            return true;
        }
        if (sub == "/database" && m == "GET")
        {
            if (!isOwner && role != "admin") { res.Json(403, Err("forbidden")); return true; }
            res.Json(Okd(Db.Info()));
            return true;
        }
        if (sub == "/notify" && m == "GET")
        {
            var rows = new JsonArray();
            foreach (var r in Notify.List(Auth.JsText(user?["id"]))) rows.Add(Notify.PublicRow(r));
            res.Json(Okd(rows));
            return true;
        }
        if (sub.StartsWith("/notify/", StringComparison.Ordinal)
            && sub.EndsWith("/dismiss", StringComparison.Ordinal) && m == "POST")
        {
            var id = sub.Substring("/notify/".Length);
            id = id.Substring(0, id.Length - "/dismiss".Length);
            res.Json(Notify.Dismiss(Auth.JsText(user?["id"]), id));
            return true;
        }
        if (sub == "/billing/plans" && m == "GET")
        {
            var lang = Auth.JsText(user?["language"]).Length > 0 ? Auth.JsText(user?["language"]) : req.Lang;
            res.Json(Okd(new JsonObject
            {
                ["plans"] = Billing.Catalog(lang),
                ["configured"] = Billing.Configured(),
                ["support"] = Billing.Support(),
            }));
            return true;
        }
        if (sub == "/billing/history" && m == "GET")
        {
            res.Json(Okd(Billing.History(user?["id"])));
            return true;
        }

        /* ---- the snapshot, which carries the countdown -------------- */

        if (sub == "/snapshot" && m == "GET")
        {
            var data = await Engine.Proxy(Where(), "GET", "/v1/snapshot");
            if (data is JsonObject so && so["data"] is JsonObject inner
                && inner["license"] is JsonObject lic)
            {
                Billing.WarnExpiry(user as JsonObject, lic);
            }
            if (data is JsonObject obj) obj["support"] = req.Locals["support"]?.DeepClone();
            res.Json(IsOffline(data) ? 503 : 200, data);
            return true;
        }

        if (sub == "/host-logs" && m == "GET")
        {
            string Tail(string file)
            {
                try
                {
                    if (!System.IO.File.Exists(file)) return "";
                    var bytes = System.IO.File.ReadAllBytes(file);
                    var start = Math.Max(0, bytes.Length - 160000);
                    return new UTF8Encoding(false).GetString(bytes, start, bytes.Length - start);
                }
                catch { return ""; }
            }
            var dir = Path.Combine(Paths.Data, "logs");
            res.Json(Okd(new JsonObject
            {
                ["engine"] = Tail(Path.Combine(dir, "engine.log")),
                ["desk"] = Tail(Path.Combine(dir, "desk.log")),
            }));
            return true;
        }

        if (sub == "/admin/mint-key" && m == "POST")
        {
            if (role != "owner") { res.Json(403, Err("owner_only")); return true; }
            var body = BodyObj(req);
            var plan = Auth.JsText(body["plan"]).ToLowerInvariant();
            var noteRaw = Auth.Truthy(body["note"]) ? Auth.JsText(body["note"])
                : (Auth.Truthy(body["identity"]) ? Auth.JsText(body["identity"])
                : (Auth.JsText(user?["username"]).Length > 0 ? Auth.JsText(user?["username"]) : "owner"));
            var note = noteRaw.Length > 120 ? noteRaw.Substring(0, 120) : noteRaw;
            if (plan is not ("m1" or "m3" or "m6" or "y1" or "developer"))
            {
                res.Json(400, new JsonObject
                {
                    ["ok"] = false,
                    ["error"] = "plan",
                    ["need"] = new JsonArray("m1", "m3", "m6", "y1", "developer"),
                });
                return true;
            }
            var data = await Engine.Proxy(Where(), "POST", "/v1/license/issue",
                new JsonObject { ["plan"] = plan, ["note"] = note });
            if (data is null) { res.Json(503, Err("engine_offline")); return true; }
            if (!Auth.Truthy((data as JsonObject)?["ok"])) { res.Json(400, data); return true; }
            Auth.LogAccess(user, "mint_key", plan + ":" + note, ReqNode(req));
            res.Json(data);
            return true;
        }

        /* ---- the host and the engine process ------------------------ */

        if (sub == "/host/restart" && m == "POST")
        {
            var full = Auth.Truthy(BodyObj(req)["full"]);
            res.Json(new JsonObject { ["ok"] = true, ["restarting"] = true, ["full"] = full });
            HostRestart?.Invoke(full);
            return true;
        }
        if (sub == "/system/engine/replace" && m == "POST")
        {
            if (role != "owner") { res.Json(403, Err("owner_only")); return true; }
            JsonObject result;
            try { result = EngineSupervisor.ReplaceEngine(new JsonObject { ["budgetMs"] = 45000 }); }
            catch (Exception err)
            {
                result = new JsonObject { ["ok"] = false, ["error"] = err.Message };
            }
            res.Json(Auth.Truthy(result["ok"]) ? 200 : 400, result);
            return true;
        }
        if (sub == "/host/factory-reset" && m == "POST")
        {
            var phrase = Auth.JsText(BodyObj(req)["confirm"]).Trim().ToUpperInvariant();
            if (phrase != "FACTORY")
            {
                res.Json(400, Err("type FACTORY to confirm"));
                return true;
            }
            JsonNode? engineResult;
            try { engineResult = await Engine.Proxy(Where(), "POST", "/v1/factory-reset", new JsonObject()); }
            catch (Exception err) { engineResult = new JsonObject { ["ok"] = false, ["error"] = err.Message }; }
            Host.RestoreFactoryConfig();
            Host.WipeDeskState();
            res.Json(new JsonObject
            {
                ["ok"] = true,
                ["factory"] = true,
                ["engine"] = engineResult?.DeepClone(),
                ["restarting"] = true,
            });
            HostRestart?.Invoke(false);
            return true;
        }

        /* ---- the update panel ---------------------------------------- */

        bool NotAdmin()
        {
            if (role == "owner" || role == "admin") return false;
            res.Json(403, Err("forbidden"));
            return true;
        }

        if (sub == "/system/update/settings" && m == "GET")
        {
            if (NotAdmin()) return true;
            res.Json(Okd(Updater.GetSettings()));
            return true;
        }
        if (sub == "/system/update/settings" && m == "POST")
        {
            if (NotAdmin()) return true;
            var body = BodyObj(req);
            var patch = new JsonObject();
            var touched = false;
            if (body.ContainsKey("auto_check_enabled"))
            {
                patch["auto_check_enabled"] = Auth.Truthy(body["auto_check_enabled"]);
                touched = true;
            }
            var saved = Updater.SaveSettings(patch);
            if (touched) { Updater.StopAutoChecker(); Updater.StartAutoChecker(); }
            res.Json(new JsonObject
            {
                ["ok"] = true,
                ["data"] = saved,
                ["note"] = "update_server_url is source-defined and cannot be changed from dashboard",
            });
            return true;
        }
        if (sub == "/system/update/state" && m == "GET")
        {
            if (NotAdmin()) return true;
            res.Json(new JsonObject
            {
                ["ok"] = true,
                ["data"] = Updater.GetUpdateState(),
                ["settings"] = Updater.GetSettings(),
            });
            return true;
        }
        if (sub == "/system/update/check" && m == "POST")
        {
            if (NotAdmin()) return true;
            var result = Updater.CheckForUpdates();
            res.Json(Auth.Truthy(result["ok"]) ? 200 : 400, result);
            return true;
        }
        if (sub == "/system/update/progress" && m == "GET")
        {
            if (NotAdmin()) return true;
            res.Json(Okd(Updater.GetApplyProgress()));
            return true;
        }
        if (sub == "/system/update/manifest" && m == "GET")
        {
            if (NotAdmin()) return true;
            res.Json(Okd(Updater.CollectLocalManifest()));
            return true;
        }
        if (sub == "/system/update/apply" && m == "POST")
        {
            if (role != "owner") { res.Json(403, Err("owner_only")); return true; }
            var body = BodyObj(req);
            if (!Auth.Truthy(body["update_id"]))
            {
                res.Json(400, Err("need_update_id"));
                return true;
            }
            var restart = !(body["restart"] is not null
                && body["restart"]!.GetValueKind() == JsonValueKind.False);
            var result = Updater.ApplyUpdate(Auth.JsText(body["update_id"]), "",
                new JsonObject { ["restart"] = restart });
            res.Json(Auth.Truthy(result["ok"]) ? 200 : 400, result);
            return true;
        }
        if (sub == "/system/update/cancel" && m == "POST")
        {
            if (role != "owner") { res.Json(403, Err("owner_only")); return true; }
            var result = Updater.CancelApply();
            res.Json(Auth.Truthy(result["ok"]) ? 200 : 409, result);
            return true;
        }
        if (sub == "/system/update/repair" && m == "POST")
        {
            if (role != "owner") { res.Json(403, Err("owner_only")); return true; }
            var body = BodyObj(req);
            var restart = !(body["restart"] is not null
                && body["restart"]!.GetValueKind() == JsonValueKind.False);
            var result = Updater.RepairInstall(new JsonObject { ["restart"] = restart });
            res.Json(Auth.Truthy(result["ok"]) ? 200 : 400, result);
            return true;
        }
        /* Open to every role on purpose: the lock falls on the trader as
           much as on the owner. */
        if (sub == "/system/support" && m == "GET")
        {
            res.Json(Okd(SupportWindow.Status()));
            return true;
        }

        /* ---- what is left is forwarded --------------------------------- */

        foreach (var route in Passthroughs)
        {
            if (route.Method != m || route.Path != sub) continue;
            await Passthrough(req, res, m, route.Engine);
            return true;
        }

        return false;
    }

    /* ---- the static files, and the app --------------------------------- */

    private static readonly Dictionary<string, string> Types = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=UTF-8",
        [".css"] = "text/css; charset=UTF-8",
        [".js"] = "text/javascript; charset=UTF-8",
        [".json"] = "application/json; charset=UTF-8",
        [".svg"] = "image/svg+xml",
        [".png"] = "image/png",
        [".ico"] = "image/x-icon",
        [".woff2"] = "font/woff2",
    };

    private static Res Static(Req req, Res res)
    {
        var p = req.Path;
        if (p.StartsWith("/lang/", StringComparison.Ordinal))
        {
            var langFile = Path.Combine(Paths.Lang, SafeTail(p.Substring("/lang/".Length)));
            if (System.IO.File.Exists(langFile)) return SendFile(res, langFile, true);
            return res.Text(404, "text/html; charset=utf-8", "Not Found");
        }

        var rel = SafeTail(p.TrimStart('/'));
        if (rel.Length > 0)
        {
            var file = Path.Combine(Paths.Web, rel);
            if (System.IO.File.Exists(file)) return SendFile(res, file, true);
            /* express.static's extensions: ["html"] */
            var asHtml = file + ".html";
            if (System.IO.File.Exists(asHtml)) return SendFile(res, asHtml, true);
        }

        if (p.StartsWith("/api", StringComparison.Ordinal) || p.StartsWith("/ws", StringComparison.Ordinal))
            return res.Text(404, "text/html; charset=utf-8", "Not Found");

        /* Anything else is the app, which does its own routing. */
        var index = Path.Combine(Paths.Web, "index.html");
        if (System.IO.File.Exists(index)) return SendFile(res, index, false);
        return res.Text(404, "text/html; charset=utf-8", "Not Found");
    }

    private static string SafeTail(string raw)
    {
        var decoded = Uri.UnescapeDataString(raw).Replace('\\', '/');
        var parts = new List<string>();
        foreach (var seg in decoded.Split('/'))
        {
            if (seg.Length == 0 || seg == ".") continue;
            if (seg == "..") { if (parts.Count > 0) parts.RemoveAt(parts.Count - 1); continue; }
            parts.Add(seg);
        }
        return string.Join(Path.DirectorySeparatorChar, parts);
    }

    private static Res SendFile(Res res, string file, bool viaStatic)
    {
        var ext = Path.GetExtension(file);
        res.Status = 200;
        res.Headers["Accept-Ranges"] = "bytes";
        res.Headers["Content-Type"] = Types.TryGetValue(ext, out var t) ? t : "application/octet-stream";
        /* express.static's setHeaders runs for a file it serves itself;
           res.sendFile for the app shell does not go through it. */
        res.Headers["Cache-Control"] = viaStatic && Regex.IsMatch(ext, @"^\.(html|css|js)$", RegexOptions.IgnoreCase)
            ? "no-cache, must-revalidate"
            : "public, max-age=0";
        res.Body = System.IO.File.ReadAllBytes(file);
        res.Sent = true;
        return res;
    }

    /* ---- stopping the whole product --------------------------------- */

    /// <summary>
    /// True while the desk is a library inside another process - the
    /// parity harness. It gates the one effect a library must not have:
    /// ending the host process.
    /// </summary>
    public static bool Embedded;

    private static Task<JsonObject>? _shuttingDown;

    /// <summary>What the log line of a shutdown is written with.</summary>
    public static Action<string> LogLine = line => Console.WriteLine(line);

    /// <summary>Closing the listening socket, which Listen() fills in.</summary>
    public static Action? CloseServer;

    /// <summary>
    /// The desk's own terminate: the relaunch promise first, then
    /// nothing that could restart what is being stopped, then the
    /// engine, and the desk itself last so the caller could be told.
    /// Idempotent - the second caller gets the first one's answer.
    /// </summary>
    public static Task<JsonObject> ShutdownAurion(string? reason = null, bool hard = false)
    {
        if (_shuttingDown is not null) return _shuttingDown;
        var why = string.IsNullOrEmpty(reason) ? "requested" : reason!;
        _shuttingDown = Run();
        return _shuttingDown;

        async Task<JsonObject> Run()
        {
            var steps = new JsonArray();
            /* First of all: keep the promise to come back. The script
               that reopens AURION is on a short timer in this process,
               and this routine ends in an exit, which never runs it. */
            try
            {
                if (Host.FlushPendingRestart()) steps.Add("relaunch script started");
            }
            catch { /* never block a shutdown over this */ }
            try { EngineSupervisor.Stop(); steps.Add("supervisor stopped"); } catch { }
            try
            {
                var halt = await Task.Run(() => EngineSupervisor.StopEngine(new JsonObject
                {
                    /* A kill is not allowed to be slow. A requested
                       shutdown is, because that is the one that saves
                       the settings. */
                    ["budgetMs"] = hard ? 6000 : 25000,
                    ["persist"] = !hard,
                }));
                if (halt["steps"] is JsonArray hs)
                    foreach (var one in hs) steps.Add(one?.DeepClone());
                steps.Add(Auth.Truthy(halt["stopped"]) ? "engine stopped"
                    : (Auth.Truthy(halt["gone"]) ? "no engine to stop" : "engine would not stop"));
            }
            catch (Exception err)
            {
                steps.Add("stopping the engine failed: "
                    + (err.Message.Length > 0 ? err.Message : "unknown"));
            }
            var said = new List<string>();
            foreach (var one in steps) said.Add(Auth.JsText(one));
            LogLine(new JsonObject
            {
                ["ts"] = NowIso(),
                ["msg"] = $"AURION shutting down ({why}): {string.Join("; ", said)}",
            }.ToJsonString(Compact));
            /* The desk last, so the caller could be told what happened. */
            try { CloseServer?.Invoke(); } catch { }
            if (!Embedded)
            {
                var delay = hard ? 150 : 400;
                _ = Task.Run(async () => { await Task.Delay(delay); Environment.Exit(0); });
            }
            return new JsonObject { ["ok"] = true, ["reason"] = why, ["steps"] = steps };
        }
    }

    /* ---- the window that started us --------------------------------- */

    /// <summary>
    /// Is that process there? Asked with signal 0 in the JavaScript,
    /// where "you may not touch it" (EPERM) means it is very much
    /// alive. The same distinction here: a process that exists but
    /// cannot be opened is alive, not gone.
    /// </summary>
    public static Func<int, bool> PidAlive = DefaultPidAlive;

    private static bool DefaultPidAlive(int pid)
    {
        if (pid <= 0) return false;
        try
        {
            using var proc = System.Diagnostics.Process.GetProcessById(pid);
            return !proc.HasExited;
        }
        catch (ArgumentException) { return false; /* no such process */ }
        catch (System.ComponentModel.Win32Exception) { return true; /* EPERM: alive */ }
        catch (InvalidOperationException) { return false; }
    }

    /// <summary>
    /// Stop everything when whoever started us is killed. A pid that was
    /// already dead at boot is a stale variable inherited from a window
    /// that had gone, not a window that vanished - a relaunch after an
    /// update used to shut the new desk down within two seconds because
    /// of exactly that.
    /// </summary>
    public static System.Threading.Timer? WatchOwner(string? pid, int everyMs = 0)
    {
        var owner = (int)Auth.ToNumber(JsonValue.Create(pid));
        var parsed = Auth.ToNumber(JsonValue.Create(pid));
        if (!double.IsFinite(parsed) || parsed <= 0) return null;
        if (!PidAlive(owner))
        {
            LogLine(new JsonObject
            {
                ["ts"] = NowIso(),
                ["msg"] = $"AURION_OWNER_PID={owner} was not running when the desk started - "
                    + "ignoring it (a stale value inherited from a window that has already gone)",
            }.ToJsonString(Compact));
            return null;
        }
        var every = Math.Max(500, everyMs);
        System.Threading.Timer? timer = null;
        timer = new System.Threading.Timer(_ =>
        {
            if (PidAlive(owner)) return;
            timer?.Dispose();
            LogLine(new JsonObject
            {
                ["ts"] = NowIso(),
                ["msg"] = $"the AURION window (pid {owner}) is gone - "
                    + "shutting the desk and the engine down with it",
            }.ToJsonString(Compact));
            _ = ShutdownAurion("owner_gone", true);
        }, null, every, every);
        return timer;
    }

    /* ---- what an automatic install has to wait for ------------------- */

    /// <summary>
    /// Whether an update may install itself right now.
    ///
    /// Only consulted for an AUTOMATIC install - an owner pressing the
    /// button has decided for themselves and is not second-guessed.
    /// An engine that cannot be reached is a refusal, not a green
    /// light: "I could not tell" must never be read as "nothing is
    /// open". Declining costs nothing, because there is another check
    /// along in half an hour.
    /// </summary>
    public static async Task<JsonObject> AutoInstallGuard()
    {
        JsonNode? data;
        try { data = await Engine.Proxy(Where(), "GET", "/v1/positions"); }
        catch { return Refuse("engine_unreachable"); }
        if (data is null || (data is JsonObject e && e["error"] is not null
            && Auth.Truthy(e["error"])))
            return Refuse("engine_unreachable");

        var rows = data as JsonArray
            ?? (data as JsonObject)?["positions"] as JsonArray
            ?? (data as JsonObject)?["data"] as JsonArray;
        if (rows is null) return Refuse("positions_unknown");
        if (rows.Count > 0) return Refuse("positions_open");
        return new JsonObject { ["ok"] = true };

        static JsonObject Refuse(string why) =>
            new() { ["ok"] = false, ["why"] = why };
    }

    /* ---- the support clock ------------------------------------------- */

    /// <summary>Four checks a day - how the desk LEARNS, not how the deadline is kept.</summary>
    public const long SupportWatchMs = 6L * 60 * 60 * 1000;

    private static Timer? _supportDeadlineTimer;
    private static Timer? _supportFirstTick;
    private static Timer? _supportEveryTick;

    /// <summary>
    /// When the one shot should fire, or -1 for not at all.
    ///
    /// Separated from the timer so the rule can be read and compared:
    /// no known time left, a deadline already past, or one further out
    /// than this process can see to the end of, are all "not this
    /// timer's business". Everything else fires a second after the
    /// moment, because a timer that fires exactly on it can run while
    /// the clock still reads one millisecond short of expired.
    /// </summary>
    public static double SupportDeadlineDelay(JsonNode? st)
    {
        var left = Auth.ToNumber((st as JsonObject)?["ms_left"]);
        if (double.IsNaN(left) || double.IsInfinity(left) || left <= 0) return -1;
        if (left > SupportWatchMs) return -1;
        return left + 1000;
    }

    /// <summary>
    /// The deadline itself, to the minute. The six-hourly tick is not
    /// how it is kept: a grace period that ends at 14:05 and is
    /// enforced at 18:00 is a five day policy plus however long the
    /// next tick takes, and a trader watching their own countdown
    /// reach zero while the desk keeps trading is being shown
    /// something untrue.
    /// </summary>
    public static void ArmSupportDeadline(JsonNode? st)
    {
        try { _supportDeadlineTimer?.Dispose(); } catch { }
        _supportDeadlineTimer = null;
        var delay = SupportDeadlineDelay(st);
        if (delay < 0) return;
        _supportDeadlineTimer = new Timer(_ =>
        {
            _supportDeadlineTimer = null;
            try
            {
                if (Auth.Truthy(SupportWindow.Status()["expired"])) HaltTradingForSupport();
            }
            catch { /* never let the policy crash the desk */ }
        }, null, (long)delay, System.Threading.Timeout.Infinite);
    }

    /// <summary>One round: learn, then enforce what was learnt.</summary>
    public static void SupportWatchTick()
    {
        try { Updater.CheckForUpdates(); } catch { /* offline is not a lockout */ }
        try
        {
            var st = SupportWindow.Status();
            if (Auth.Truthy(st["expired"])) HaltTradingForSupport();
            else ArmSupportDeadline(st);
        }
        catch { /* never let the policy crash the desk */ }
    }

    /// <summary>
    /// Before any network call, from what is already on disk.
    ///
    /// A build that has been sitting on a shelf comes back up knowing
    /// perfectly well that it is out of support - the last check wrote
    /// it down - and it must not spend the first forty-five seconds of
    /// that boot with auto-trading armed. The stored answer is also the
    /// only one a machine that is offline has, and a grace period does
    /// not pause because GitHub is unreachable.
    /// </summary>
    public static void SupportBoot()
    {
        try
        {
            var startup = SupportWindow.Status();
            if (Auth.Truthy(startup["expired"])) HaltTradingForSupport();
            else ArmSupportDeadline(startup);
        }
        catch { /* never let the policy stop the desk starting */ }
    }

    /// <summary>The independent tick: the first at 45s, then every six hours.</summary>
    public static void StartSupportWatch()
    {
        SupportBoot();
        _supportFirstTick = new Timer(_ => SupportWatchTick(), null,
            45_000, System.Threading.Timeout.Infinite);
        _supportEveryTick = new Timer(_ => SupportWatchTick(), null,
            SupportWatchMs, SupportWatchMs);
    }

    /* ---- somebody already has the port ------------------------------ */

    /// <summary>
    /// What the thing on the port said about itself. An AURION desk
    /// means this process is not needed; anything else is a real
    /// conflict a person has to resolve.
    /// </summary>
    public static JsonObject? WhoHasPort(JsonNode? answered) =>
        answered is JsonObject o
        && Auth.JsText(o["product"]) == "AURION"
        && Auth.JsText(o["role"]) == "desk"
            ? o.DeepClone().AsObject()
            : null;

    /// <summary>
    /// What to do about it, once the holder has answered.
    ///
    /// Nine times in ten the other program is AURION - a desk from a
    /// previous start that is still perfectly alive - and the right
    /// thing to do about a desk that is already running is nothing at
    /// all: say so plainly and exit 0, and the window attaches to the
    /// one that is already there. Anything else is a real conflict a
    /// person has to resolve, so name the port and exit non-zero.
    /// </summary>
    public static JsonObject BusyPortVerdict(JsonNode? answered, string host, int port)
    {
        var mine = WhoHasPort(answered);
        if (mine is not null)
        {
            var pid = Auth.Truthy(mine["pid"]) ? Auth.JsText(mine["pid"]) : "?";
            return new JsonObject
            {
                ["exit"] = 0,
                ["stream"] = "out",
                ["msg"] = $"an AURION desk is already running on {host}:{port} (pid {pid}) - "
                    + "this one is not needed, leaving it to serve",
            };
        }
        return new JsonObject
        {
            ["exit"] = 1,
            ["stream"] = "err",
            ["msg"] = $"port {port} is held by something that is not an AURION desk. "
                + "AURION cannot start while another program has it - close that program, "
                + "or set AURION_PORT to a free port.",
        };
    }

    /// <summary>
    /// Bind, or stand down. An address already in use is not a stack
    /// trace here: it is a question about who has it.
    /// </summary>
    public static HttpListener? ListenOrYield(string host, int port)
    {
        try { return Listen(port, host); }
        catch (HttpListenerException) { /* fall through: ask who it is */ }
        catch (SocketException) { }

        /* "0.0.0.0" is spelled "+" to HttpListener, and Windows refuses
           that prefix to a process that is not elevated unless an
           urlacl has been reserved for it. The Node desk had no such
           rule, so a config that worked for years would otherwise stop
           the native window dead - on a machine where nothing holds the
           port at all. Loopback needs no permission, and a desk only
           its own window talks to loses nothing by being there. */
        if (host is "0.0.0.0" or "::" or "*")
        {
            try
            {
                var local = Listen(port, "127.0.0.1");
                LogLine(new JsonObject
                {
                    ["ts"] = NowIso(),
                    ["msg"] = $"{host}:{port} was refused by Windows (no urlacl, not elevated) - "
                        + "serving on 127.0.0.1 instead",
                }.ToJsonString(Compact));
                return local;
            }
            catch (HttpListenerException) { }
            catch (SocketException) { }
        }

        var verdict = BusyPortVerdict(AskWhoHasPort(port), host, port);
        var line = new JsonObject { ["ts"] = NowIso(), ["msg"] = verdict["msg"]!.DeepClone() }
            .ToJsonString(Compact);
        if (Auth.JsText(verdict["stream"]) == "err") Console.Error.WriteLine(line);
        else LogLine(line);
        /* A host that has said what it does about standing down gets to
           do it: the native window attaches to the desk that is already
           there rather than vanishing, which is the one thing a user
           cannot tell apart from the program being broken. */
        if (StandDown is not null) { StandDown(verdict); return null; }
        if (!Embedded) Environment.Exit((int)Auth.ToNumber(verdict["exit"]));
        return null;
    }

    /// <summary>
    /// What to do instead of exiting when the port is already taken.
    /// Null - the command line - means exit with the verdict's code.
    /// </summary>
    public static Action<JsonObject>? StandDown;

    /// <summary>Two seconds for the holder to say what it is. Silence is "not AURION".</summary>
    private static JsonNode? AskWhoHasPort(int port)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
            var body = http.GetStringAsync($"http://127.0.0.1:{port}/api/alive")
                .GetAwaiter().GetResult();
            return JsonNode.Parse(body);
        }
        catch { return null; }
    }

    /* ---- what never reaches the log file ---------------------------- */

    private static readonly Regex CodeSix = new(@"code=[0-9]{6}",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex PasswordField = new("\"password\"\\s*:\\s*\"[^\"]+\"",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex PasswordPair = new(@"password[=:]\s*\S+",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex BearerToken = new(@"Bearer\s+[A-Za-z0-9\-_.]+",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>
    /// One argument on its way through the console. It is still whatever
    /// the caller passed at this point - often an object - so it is
    /// turned into its json and the six-digit codes taken out of that.
    /// </summary>
    public static string RedactArg(JsonNode? a)
    {
        if (a is not null && a.GetValueKind() == JsonValueKind.String)
        {
            var s = a.GetValue<string>();
            s = CodeSix.Replace(s, "code=***");
            s = PasswordField.Replace(s, "\"password\":\"***\"");
            return s;
        }
        try
        {
            var j = a is null ? "null" : a.ToJsonString(Compact);
            return CodeSix.Replace(j, "code=***");
        }
        catch { return a?.ToString() ?? ""; }
    }

    /// <summary>One line on its way to the file. Text by now.</summary>
    public static string RedactLine(string? line)
    {
        var outp = line ?? "";
        outp = CodeSix.Replace(outp, "code=***");
        outp = PasswordPair.Replace(outp, "password=***");
        outp = BearerToken.Replace(outp, "Bearer ***");
        return outp.EndsWith("\n", StringComparison.Ordinal) ? outp : outp + "\n";
    }

    /// <summary>
    /// Everything the desk says, also written to data/logs/desk.log -
    /// the file a trader is asked for when something has gone wrong, so
    /// it must never be the place a password or a one-time code ends up.
    /// </summary>
    public static void StartLogTee()
    {
        try
        {
            var logsDir = Path.Combine(Paths.Data, "logs");
            Directory.CreateDirectory(logsDir);
            Chmod(logsDir, "700");
            var deskLog = Path.Combine(logsDir, "desk.log");
            var previous = LogLine;
            LogLine = line =>
            {
                previous(line);
                try
                {
                    File.AppendAllText(deskLog, RedactLine(line));
                    Chmod(deskLog, "600");
                }
                catch { /* a log that cannot be written is not a failure */ }
            };
        }
        catch { /* keep going without the file tee */ }
    }

    private static void Chmod(string path, string mode)
    {
        if (OperatingSystem.IsWindows()) return;
        try
        {
            File.SetUnixFileMode(path, mode == "700"
                ? UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute
                : UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
        catch { }
    }

    /* ---- the live socket -------------------------------------------- */

    /// <summary>
    /// The token a socket arrives with. The header only, never the
    /// query string: a url is written to every log on the way.
    /// </summary>
    public static string TokenFromRequest(string? authorization)
    {
        var header = authorization ?? "";
        if (!header.StartsWith("Bearer ", StringComparison.Ordinal)) return "";
        var t = header.Substring(7).Trim('\uFEFF').Trim();
        if (t.Length >= 20 && !Regex.IsMatch(t, @"\s")) return t;
        return "";
    }

    /// <summary>How long a socket may stay silent before it is closed.</summary>
    public const int WsAuthGraceMs = 5000;
    private const int WsRetries = 4;
    private const int WsRetryMs = 600;

    /// <summary>
    /// /ws: a session, then a proxy of the engine's own stream.
    ///
    /// The engine light in the header is fed from here, which is why a
    /// dropped upstream is not reported as a dead engine: every hiccup
    /// used to say "offline" to the browser and close its socket, and
    /// the trader watched that cycle instead of their chart. It is
    /// reconnected a few times first, and only a refusal that outlasts
    /// those says offline.
    /// </summary>
    private static async Task ServeWebSocket(HttpListenerContext ctx)
    {
        HttpListenerWebSocketContext wsCtx;
        try { wsCtx = await ctx.AcceptWebSocketAsync(null); }
        catch { try { ctx.Response.Abort(); } catch { } return; }
        var socket = wsCtx.WebSocket;

        JsonNode? user = null;
        var authenticated = false;
        try
        {
            var token = TokenFromRequest(ctx.Request.Headers["Authorization"]);
            if (token.Length > 0)
            {
                var full = Auth.TokenValid(Auth.Verify(token));
                if (Auth.Truthy(full)) { user = Auth.PublicUser(full); authenticated = true; }
            }
        }
        catch { /* an unreadable token is simply not one */ }

        async Task Send(JsonObject payload)
        {
            if (socket.State != WebSocketState.Open) return;
            try
            {
                var bytes = Encoding.UTF8.GetBytes(payload.ToJsonString(Compact));
                await socket.SendAsync(bytes, WebSocketMessageType.Text, true, CancellationToken.None);
            }
            catch { /* a socket that has gone is not an error here */ }
        }

        async Task CloseUnauth()
        {
            await Send(new JsonObject { ["type"] = "error", ["error"] = "auth_required" });
            try
            {
                /* CloseOutput, not Close: a read may still be outstanding
                   on the other half of this socket, and Close waits for
                   the peer's answer behind it. */
                await socket.CloseOutputAsync((WebSocketCloseStatus)4401, "auth_required",
                    CancellationToken.None);
            }
            catch { }
        }

        var buffer = new byte[64 * 1024];

        async Task<string?> ReadOne(CancellationToken token)
        {
            var sb = new StringBuilder();
            while (true)
            {
                WebSocketReceiveResult got;
                try { got = await socket.ReceiveAsync(buffer, token); }
                catch { return null; }
                if (got.MessageType == WebSocketMessageType.Close) return null;
                sb.Append(Encoding.UTF8.GetString(buffer, 0, got.Count));
                if (got.EndOfMessage) return sb.ToString();
            }
        }

        if (!authenticated)
        {
            /* The token may be the first message instead. Five seconds,
               and then the socket is closed with 4401.
             *
             * The wait is a race against a timer rather than a
             * cancelled read: cancelling a ReceiveAsync aborts the
             * whole socket in .NET, and an aborted socket cannot be
             * told why it is being closed. */
            var reading = ReadOne(CancellationToken.None);
            var first = await Task.WhenAny(reading, Task.Delay(WsAuthGraceMs)) == reading
                ? reading.Result
                : null;
            if (first is not null)
            {
                try
                {
                    var msg = JsonNode.Parse(first) as JsonObject;
                    if (msg is not null && Auth.JsText(msg["type"]) == "auth"
                        && Auth.Truthy(msg["token"]))
                    {
                        var full = Auth.TokenValid(Auth.Verify(Auth.JsText(msg["token"])));
                        if (Auth.Truthy(full)) { user = Auth.PublicUser(full); authenticated = true; }
                    }
                }
                catch { }
            }
            if (!authenticated)
            {
                await CloseUnauth();
                return;
            }
        }

        await Send(new JsonObject { ["type"] = "ready", ["user"] = user?.DeepClone() });

        /* ---- the engine's stream, proxied ---------------------------- */

        var at = Where();
        var gone = false;
        var tries = 0;
        ClientWebSocket? upstream = null;

        async Task Tell(string state) =>
            await Send(new JsonObject
            {
                ["type"] = "engine",
                ["data"] = new JsonObject { ["state"] = state },
            });

        /* Everything the browser says goes up, except a second attempt
           to log in: the socket is already authenticated and the engine
           has no use for it. */
        var fromBrowser = Task.Run(async () =>
        {
            while (!gone && socket.State == WebSocketState.Open)
            {
                var text = await ReadOne(CancellationToken.None);
                if (text is null) { gone = true; break; }
                try
                {
                    if (JsonNode.Parse(text) is JsonObject m && Auth.JsText(m["type"]) == "auth")
                        continue;
                }
                catch { }
                if (upstream is { State: WebSocketState.Open })
                {
                    try
                    {
                        await upstream.SendAsync(Encoding.UTF8.GetBytes(text),
                            WebSocketMessageType.Text, true, CancellationToken.None);
                    }
                    catch { }
                }
            }
        });

        while (!gone && socket.State == WebSocketState.Open)
        {
            upstream = new ClientWebSocket();
            var opened = false;
            try
            {
                await upstream.ConnectAsync(
                    new Uri($"ws://{at.Host}:{at.Port}/v1/stream"), CancellationToken.None);
                opened = true;
            }
            catch { /* the engine is not listening, or not yet */ }

            if (opened)
            {
                tries = 0;
                await Tell("online");
                var up = new byte[64 * 1024];
                while (!gone && upstream.State == WebSocketState.Open)
                {
                    WebSocketReceiveResult got;
                    try { got = await upstream.ReceiveAsync(up, CancellationToken.None); }
                    catch { break; }
                    if (got.MessageType == WebSocketMessageType.Close) break;
                    if (socket.State != WebSocketState.Open) { gone = true; break; }
                    try
                    {
                        await socket.SendAsync(new ArraySegment<byte>(up, 0, got.Count),
                            WebSocketMessageType.Text, got.EndOfMessage, CancellationToken.None);
                    }
                    catch { gone = true; break; }
                }
            }
            try { upstream.Dispose(); } catch { }
            if (gone || socket.State != WebSocketState.Open) break;
            if (tries >= WsRetries)
            {
                await Tell("offline");
                try
                {
                    await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "",
                        CancellationToken.None);
                }
                catch { }
                break;
            }
            tries += 1;
            await Task.Delay(WsRetryMs);
        }
        gone = true;
        await Task.WhenAny(fromBrowser, Task.Delay(50));
    }

    /* ---- boot --------------------------------------------------------- */

    /// <summary>Where the desk serves, environment first, then the config.</summary>
    public static (string Host, int Port) Address()
    {
        var cfg = Config.Load();
        var host = Environment.GetEnvironmentVariable("AURION_HOST");
        if (string.IsNullOrEmpty(host))
            host = Auth.JsText((cfg as JsonObject)?["backend"]?["host"]);
        if (string.IsNullOrEmpty(host)) host = "0.0.0.0";

        var port = (int)Auth.ToNumber(Environment.GetEnvironmentVariable("AURION_PORT"));
        if (port <= 0) port = (int)Auth.ToNumber((cfg as JsonObject)?["backend"]?["port"]);
        if (port <= 0) port = 8080;
        return (host, port);
    }

    /// <summary>
    /// Everything that happens between the process starting and the
    /// desk serving, in the order the JavaScript does it.
    ///
    /// The order is the point. The log tee comes first so that what
    /// follows is on the record; the support clock is read off disk
    /// before any network call, so a desk that already knows it is out
    /// of support never spends its first forty-five seconds with
    /// auto-trading armed; and the port is the last thing asked for,
    /// because standing down for a desk that is already there is a
    /// normal outcome rather than a failure.
    /// </summary>
    public static HttpListener? Boot()
    {
        StartLogTee();
        Updater.SetAutoInstallGuard(() => AutoInstallGuard().GetAwaiter().GetResult());
        try { Updater.StartAutoChecker(); } catch { }
        StartSupportWatch();
        try { EngineSupervisor.Start(); }
        catch { /* never let it stop the desk starting */ }
        try { WatchOwner(Environment.GetEnvironmentVariable("AURION_OWNER_PID")); }
        catch { }

        var (host, port) = Address();
        var listener = ListenOrYield(host, port);
        if (listener is not null)
        {
            LogLine(new JsonObject
            {
                ["ts"] = NowIso(),
                ["msg"] = $"AURION desk on {host}:{port}",
            }.ToJsonString(Compact));
        }
        return listener;
    }

    /* ---- the listener ------------------------------------------------- */

    /// <summary>Serve on a loopback port and answer until stopped.</summary>
    public static HttpListener Listen(int port, string host = "127.0.0.1")
    {
        var listener = new HttpListener();
        /* 0.0.0.0 is "every address this machine has", which HttpListener
           spells with a plus. Anything else is taken literally. */
        var at = host is "0.0.0.0" or "::" or "*" ? "+" : host;
        listener.Prefixes.Add($"http://{at}:{port}/");
        listener.Start();
        CloseServer = () => { try { listener.Stop(); } catch { } };
        _ = Task.Run(async () =>
        {
            while (listener.IsListening)
            {
                HttpListenerContext ctx;
                try { ctx = await listener.GetContextAsync(); }
                catch { return; }
                _ = Task.Run(async () =>
                {
                    try
                    {
                        if (ctx.Request.IsWebSocketRequest
                            && (ctx.Request.Url?.AbsolutePath ?? "") == "/ws")
                        {
                            await ServeWebSocket(ctx);
                            return;
                        }
                        await Serve(ctx);
                    }
                    catch (Exception e)
                    {
                        /* Not a silent abort: a listener that swallows its
                           own failure answers 200 with nothing in it, which
                           reads as a route that is simply wrong. */
                        try
                        {
                            var note = Encoding.UTF8.GetBytes(new JsonObject
                            {
                                ["ok"] = false,
                                ["code"] = "listener_error",
                                ["error"] = e.GetType().Name + ": " + e.Message,
                            }.ToJsonString());
                            ctx.Response.StatusCode = 599;
                            ctx.Response.ContentType = "application/json; charset=utf-8";
                            ctx.Response.ContentLength64 = note.Length;
                            ctx.Response.OutputStream.Write(note);
                            ctx.Response.Close();
                        }
                        catch { try { ctx.Response.Abort(); } catch { } }
                    }
                });
            }
        });
        return listener;
    }

    private static async Task Serve(HttpListenerContext ctx)
    {
        var raw = Array.Empty<byte>();
        using (var ms = new MemoryStream())
        {
            await ctx.Request.InputStream.CopyToAsync(ms);
            raw = ms.ToArray();
        }
        var req = new Req
        {
            Method = ctx.Request.HttpMethod,
            Path = ctx.Request.Url?.AbsolutePath ?? "/",
            Query = ctx.Request.Url?.Query ?? "",
            OriginalUrl = (ctx.Request.Url?.AbsolutePath ?? "/") + (ctx.Request.Url?.Query ?? ""),
            Raw = raw,
            RemoteIp = ctx.Request.RemoteEndPoint?.Address.ToString() ?? "127.0.0.1",
        };
        foreach (var key in ctx.Request.Headers.AllKeys)
        {
            if (key is null) continue;
            req.Headers[key] = ctx.Request.Headers[key] ?? "";
        }
        var res = await Handle(req);
        if (res.Status < 100 || res.Status > 999)
        {
            throw new InvalidOperationException(
                $"status {res.Status} for {req.Method} {req.Path} (sent={res.Sent})");
        }
        ctx.Response.StatusCode = res.Status;
        foreach (var kv in res.Headers)
        {
            if (string.Equals(kv.Key, "Content-Type", StringComparison.OrdinalIgnoreCase))
                ctx.Response.ContentType = kv.Value;
            else ctx.Response.Headers[kv.Key] = kv.Value;
        }
        ctx.Response.ContentLength64 = res.Body.Length;
        if (res.Body.Length > 0) await ctx.Response.OutputStream.WriteAsync(res.Body);
        ctx.Response.Close();
    }
}
