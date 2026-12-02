using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Aurion.Desk;

/* backend/src/auth.js
 *
 * Accounts, sessions, tokens and the per-user settings row. Everything
 * here decides whether somebody gets in, so every branch is compared
 * against the JavaScript rather than reasoned about.
 *
 * NOT ported, on purpose:
 *   - middleware() and optionalMiddleware() as Express handlers. What
 *     they DECIDE is ported (MiddlewareDecision, RoleDecision); the
 *     res.status().json() plumbing belongs to the HTTP layer.
 *   - the random bytes behind the secret and the uuids: seams, so the
 *     two sides can be driven to the same values.
 */
public static class Auth
{
    public static readonly string[] Roles = { "owner", "admin", "trader", "viewer" };
    public static readonly string[] WriteRoles = { "owner", "admin", "trader" };
    public static readonly string[] AdminRoles = { "owner", "admin" };

    /* ---- seams ---------------------------------------------------- */

    public static Func<DateTime> Now = () => DateTime.UtcNow;
    public static Func<string> NewId = () => Guid.NewGuid().ToString();
    public static Func<int, byte[]> RandomBytes = RandomNumberGenerator.GetBytes;

    private static readonly Dictionary<string, (string UserId, long Exp)> PendingTotp = new();

    public static void Reset()
    {
        Now = () => DateTime.UtcNow;
        NewId = () => Guid.NewGuid().ToString();
        RandomBytes = RandomNumberGenerator.GetBytes;
        PendingTotp.Clear();
    }

    private static long NowMs() =>
        (long)(Now().ToUniversalTime() - DateTime.UnixEpoch).TotalMilliseconds;

    public static string NowIso() => Iso(Now());

    private static string Iso(DateTime t) =>
        t.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);

    /* ---- the lone-surrogate guard --------------------------------- */

    private static readonly Regex LoneSurrogate = new(
        @"[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]",
        RegexOptions.Compiled);

    /* bcryptjs allocates until the process dies on an unpaired
       surrogate; see the long note in auth.js. U+FFFD is what encoding
       the string to UTF-8 would produce anyway, so the two sides
       agree and no password that was ever hashable changes. */
    /* String(null) is the four letters "null" and String(undefined)
       is the nine letters "undefined" - neither is an empty string,
       and both are passwords somebody can end up hashing. System.Text
       .Json hands back a C# null for BOTH a JSON null and an absent
       key, so the two have to be told apart by the caller. */
    public static string BcryptSafe(object? text) => BcryptSafe(text, true);

    public static string BcryptSafe(object? text, bool present)
    {
        string raw;
        if (!present) raw = "undefined";
        else if (text is null) raw = "null";
        else if (text is JsonNode n && n.GetValueKind() == JsonValueKind.Null) raw = "null";
        else raw = JsText(text);
        return LoneSurrogate.Replace(raw, "\uFFFD");
    }

    /* ---- the signing secret --------------------------------------- */

    public static string Secret()
    {
        Directory.CreateDirectory(Paths.Data);
        TryChmod(Paths.Data, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);

        var fromEnv = Environment.GetEnvironmentVariable("AURION_JWT_SECRET");
        if (!string.IsNullOrEmpty(fromEnv)) return fromEnv;

        if (File.Exists(Paths.SecretFile))
        {
            TryChmod(Paths.SecretFile, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            return JsTrim(File.ReadAllText(Paths.SecretFile, new UTF8Encoding(false)));
        }

        var value = Convert.ToHexString(RandomBytes(48)).ToLowerInvariant();
        try
        {
            File.WriteAllText(Paths.SecretFile, value, new UTF8Encoding(false));
            TryChmod(Paths.SecretFile, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
        catch
        {
            File.WriteAllText(Paths.SecretFile, value, new UTF8Encoding(false));
        }
        return value;
    }

    /* ---- request shape -------------------------------------------- */

    public static string ClientIp(JsonNode? req)
    {
        if (!Truthy(req)) return "";
        var headers = req?["headers"];
        JsonNode? xf = null;
        if (headers is JsonObject h)
        {
            xf = Truthy(h.TryGetPropertyValue("x-forwarded-for", out var a) ? a : null)
                ? a
                : (h.TryGetPropertyValue("x-real-ip", out var b) ? b : null);
        }
        if (Truthy(xf)) return JsText(xf).Split(',')[0].Trim();
        var sock = req?["socket"];
        var remote = sock is JsonObject so ? so["remoteAddress"] : null;
        return Truthy(remote) ? JsText(remote) : "";
    }

    public static string ClientUa(JsonNode? req)
    {
        var ua = req?["headers"]?["user-agent"];
        return Truthy(ua) ? JsText(ua) : "";
    }

    /* ---- users ----------------------------------------------------- */

    public static JsonNode? PublicUser(JsonNode? user)
    {
        if (!Truthy(user)) return null;
        return new JsonObject
        {
            ["id"] = Clone(user!["id"]),
            ["username"] = Clone(user["username"]),
            ["identity_type"] = Truthy(user["identity_type"]) ? Clone(user["identity_type"]) : "",
            ["display_name"] = Truthy(user["display_name"]) ? Clone(user["display_name"]) : "",
            ["gmail"] = Truthy(user["gmail"]) ? Clone(user["gmail"]) : "",
            ["phone"] = Truthy(user["phone"]) ? Clone(user["phone"]) : "",
            ["gmail_verified"] = BoolNum(user["gmail_verified"]),
            ["phone_verified"] = BoolNum(user["phone_verified"]),
            ["totp_enabled"] = BoolNum(user["totp_enabled"]),
            ["timezone"] = Truthy(user["timezone"]) ? Clone(user["timezone"]) : "Asia/Tehran",
            ["language"] = Truthy(user["language"]) ? Clone(user["language"]) : "en",
            ["role"] = Truthy(user["role"]) ? Clone(user["role"]) : "trader",
            ["is_owner"] = BoolNum(user["is_owner"]),
            ["disabled"] = BoolNum(user["disabled"]),
            ["created"] = Clone(user["created"]),
            ["last_login"] = Truthy(user["last_login"]) ? Clone(user["last_login"]) : null,
        };
    }

    public static JsonArray AllUsers()
    {
        var users = Db.CurrentSnapshot().Users;
        return users as JsonArray ?? new JsonArray();
    }

    public static JsonNode? FindById(JsonNode? id)
    {
        var want = id;
        foreach (var u in AllUsers())
        {
            if (StrictEquals(u?["id"], want)) return u;
        }
        return null;
    }

    public static JsonNode? FindByUsername(object? username)
    {
        var key = JsText(Truthy(AsNode(username)) ? AsNode(username) : null).ToLowerInvariant();
        foreach (var u in AllUsers())
        {
            if (JsText(u?["username"]).ToLowerInvariant() == key) return u;
        }
        return null;
    }

    public static JsonNode? FindByIdentity(JsonNode? raw)
    {
        /* `raw && typeof raw === "object"` - an array counts as an
           object in JavaScript, so it takes this branch too. */
        var ident = Truthy(raw) && (raw is JsonObject || raw is JsonArray)
            ? raw
            : new JsonObject { ["value"] = Clone(raw) };

        /* indexing an ARRAY by a string name throws in .NET where
           JavaScript simply hands back undefined, and an array really
           does reach here: typeof [] is "object" */
        var valueNode = ident is JsonObject io ? io["value"] : null;
        var value = JsTrim(Truthy(valueNode) ? JsText(valueNode) : "");
        if (value.Length == 0) return null;
        var low = value.ToLowerInvariant();

        foreach (var u in AllUsers())
        {
            if (JsText(Truthy(u?["username"]) ? u!["username"] : null).ToLowerInvariant() == low) return u;
            if (JsText(Truthy(u?["gmail"]) ? u!["gmail"] : null).ToLowerInvariant() == low) return u;
            var phone = JsText(Truthy(u?["phone"]) ? u!["phone"] : null);
            if (phone.Length > 0 && (phone == value || phone == low)) return u;
        }
        return null;
    }

    public static bool HasOwner() =>
        AllUsers().Any(u => ToNumber(u?["is_owner"]) == 1 && !(ToNumber(u?["disabled"]) == 1));

    /// <summary>
    /// The owner account, whatever it happens to be called.
    ///
    /// The licence gate needs an account to sign a session for, and
    /// it used to insist on one literally named "owner". A desk
    /// whose owner was created some other way - by the old sign-up,
    /// with a Gmail address as the username - therefore had an
    /// owner, could not create a second one, and could not find the
    /// first: the gate answered owner_unavailable and the trader
    /// read "Request failed" with no way in at all.
    /// </summary>
    /* Public shape, because the caller hands this straight back to
       the window as the signed-in user - and the raw row carries the
       password hash. */
    public static JsonNode? Owner() =>
        PublicUser(AllUsers().FirstOrDefault(u =>
            ToNumber(u?["is_owner"]) == 1 && !(ToNumber(u?["disabled"]) == 1)));

    public static bool FirstRun() => AllUsers().Count == 0;

    public static bool NeedsOwner() => !HasOwner();

    public static string BootId()
    {
        var v = Db.Setting("boot_id", "");
        return v is null ? "" : JsText(v);
    }

    public static void LogAccess(JsonNode? user, object? action, object? detail, JsonNode? req)
    {
        try
        {
            var uid = Truthy(user?["id"]) ? Clone(user!["id"]) : null;
            var uname = Truthy(user?["username"]) ? Clone(user!["username"]) : (JsonNode)"";
            var det = Truthy(AsNode(detail)) ? Slice(JsText(AsNode(detail)), 400) : "";
            Db.Exec(
                "INSERT INTO access_log(ts, user_id, username, action, detail, ip) VALUES (?, ?, ?, ?, ?, ?)",
                new JsonArray
                {
                    NowIso(), uid, uname, JsText(Truthy(AsNode(action)) ? AsNode(action) : null), det, ClientIp(req),
                });
        }
        catch
        {
            /* never block login on log failure */
        }
    }

    public static string RotateBoot()
    {
        var id = Convert.ToHexString(RandomBytes(16)).ToLowerInvariant();
        Db.SetSetting("boot_id", id);
        try
        {
            Db.Exec("UPDATE sessions SET revoked = 1, revoked_at = ? WHERE revoked = 0",
                new JsonArray { NowIso() });
        }
        catch
        {
            /* first boot may have an empty table */
        }
        LogAccess(null, "boot", "session epoch rotated", null);
        return id;
    }

    public sealed class AuthError : Exception
    {
        public int Status { get; }
        public AuthError(string message, int status) : base(message) { Status = status; }
    }

    public static JsonNode? CreateUser(JsonObject opts)
    {
        var username = opts["username"];
        var password = opts["password"];
        var language = opts.ContainsKey("language") && opts["language"] is not null ? opts["language"] : "en";
        var role = opts.ContainsKey("role") && opts["role"] is not null ? JsText(opts["role"]) : "trader";
        var identityType = opts.ContainsKey("identity_type") && opts["identity_type"] is not null
            ? opts["identity_type"] : "";
        var isOwner = Truthy(opts["is_owner"]);
        var req = opts["req"];

        var name = JsTrim(Truthy(username) ? JsText(username) : "");
        if (name.Length == 0) throw new AuthError("identity", 400);
        if (Truthy(FindByUsername(name))) throw new AuthError("username taken", 409);
        if (!Roles.Contains(role)) throw new AuthError("role", 400);
        if (isOwner && HasOwner()) throw new AuthError("owner_exists", 409);
        if (isOwner) role = "owner";

        var gmail = opts["gmail"];
        var phone = opts["phone"];
        var itype = JsText(identityType);
        var mail = JsText(Truthy(gmail) ? gmail : (itype == "gmail" ? name : "")).ToLowerInvariant();
        var mob = JsText(Truthy(phone) ? phone : (itype == "phone" ? name : ""));

        var id = NewId();
        var hash = Bcrypt.HashSync(BcryptSafe(password, opts.ContainsKey("password")), 12);
        var created = NowIso();
        var lang = Truthy(language) ? JsText(language) : "en";

        Db.Exec(
            "INSERT INTO users\n" +
            "      (id, username, identity_type, password_hash, language, role, is_owner, disabled, created, updated, last_login,\n" +
            "       display_name, gmail, phone, gmail_verified, phone_verified, totp_secret, totp_enabled, timezone)\n" +
            "     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, ?, ?, ?, ?, ?, '', 0, 'Asia/Tehran')",
            new JsonArray
            {
                id, name, Truthy(identityType) ? JsText(identityType) : "", hash, lang, role,
                isOwner ? 1 : 0, created, created,
                Slice(JsText(Truthy(opts["display_name"]) ? opts["display_name"] : null), 80),
                mail, mob,
                Truthy(opts["gmail_verified"]) ? 1 : 0,
                Truthy(opts["phone_verified"]) ? 1 : 0,
            });

        try
        {
            Db.PutUserSettings(id, new JsonObject { ["language"] = lang.Length > 0 ? lang : "en" });
        }
        catch
        {
            /* the settings row is created on first save if this fails */
        }

        var logged = new JsonObject { ["id"] = id, ["username"] = name };
        LogAccess(logged, isOwner ? "owner_created" : "user_created", role, req);
        return PublicUser(FindById(id));
    }

    public static JsonNode? Authenticate(object? login, object? password)
    {
        var ident = Identity.NormalizeLogin(login is null ? null : JsTextOrNull(AsNode(login)));
        JsonNode? user = ident is not null ? FindByIdentity(IdentNode(ident)) : null;
        if (ident is null)
        {
            user = FindByUsername(JsTrim(JsText(Truthy(AsNode(login)) ? AsNode(login) : null)));
        }
        if (!Truthy(user))
        {
            user = FindByUsername(JsTrim(JsText(Truthy(AsNode(login)) ? AsNode(login) : null)));
        }
        if (!Truthy(user) || ToNumber(user?["disabled"]) == 1) return null;
        if (!Truthy(user?["password_hash"])) return null;
        if (!Bcrypt.CompareSync(BcryptSafe(Truthy(AsNode(password)) ? AsNode(password) : ""),
                                JsText(user!["password_hash"]))) return null;
        return user;
    }

    public static double SessionHours()
    {
        var cfg = Config.Load();
        var v = cfg?["backend"]?["jwt_expires_hours"];
        return ToNumber(Truthy(v) ? v : (JsonNode)12);
    }

    public static string Sign(JsonNode? user, JsonNode? req)
    {
        var hours = SessionHours();
        var jti = NewId();
        var issued = NowIso();
        var expDate = Iso(DateTime.UnixEpoch.AddMilliseconds(NowMs() + hours * 3600 * 1000));
        var bid = BootId();

        Db.Exec(
            "INSERT INTO sessions(id, user_id, boot_id, issued, expires, revoked, revoked_at, ip, user_agent)\n" +
            "     VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)",
            new JsonArray { jti, Clone(user?["id"]), bid, issued, expDate, ClientIp(req), ClientUa(req) });

        Db.Exec("UPDATE users SET last_login = ?, updated = ? WHERE id = ?",
            new JsonArray { issued, issued, Clone(user?["id"]) });

        var payload = new JsonObject
        {
            ["sub"] = Clone(user?["id"]),
            ["username"] = Clone(user?["username"]),
            ["language"] = Clone(user?["language"]),
            ["role"] = Clone(user?["role"]),
            ["owner"] = BoolNum(user?["is_owner"]),
            ["jti"] = jti,
            ["boot"] = bid,
            ["iat"] = (long)Math.Floor(NowMs() / 1000d),
        };
        return Jwt.Sign(payload, Secret(), hours);
    }

    public static JsonObject Verify(string? token) => Jwt.Verify(token, Secret(), NowMs());

    public static JsonNode? SessionOf(JsonNode? jti)
    {
        if (!Truthy(jti)) return null;
        var sessions = Db.CurrentSnapshot().Sessions as JsonArray ?? new JsonArray();
        foreach (var s in sessions)
        {
            if (StrictEquals(s?["id"], jti)) return s;
        }
        return null;
    }

    public static JsonNode? TokenValid(JsonNode? payload)
    {
        if (!Truthy(payload) || !Truthy(payload?["sub"]) || !Truthy(payload?["jti"])) return null;
        /* strict !==, so a boot id of 5 does not match "5" */
        if (!StrictEquals(payload!["boot"], BootId())) return null;
        var sess = SessionOf(payload["jti"]);
        if (!Truthy(sess) || ToNumber(sess?["revoked"]) == 1) return null;
        if (Truthy(sess?["expires"]))
        {
            /* Date.parse of a string it cannot read is NaN, and
               NaN < now is false, so an unreadable expiry does NOT
               expire the session. Ported as a null check. */
            var parsed = SupportWindow.ParseWhen(JsText(sess!["expires"]));
            if (parsed is not null && parsed.Value < NowMs()) return null;
        }
        var user = FindById(payload["sub"]);
        if (!Truthy(user) || ToNumber(user?["disabled"]) == 1) return null;
        return user;
    }

    public static void RevokeSession(JsonNode? jti)
    {
        if (!Truthy(jti)) return;
        Db.Exec("UPDATE sessions SET revoked = 1, revoked_at = ? WHERE id = ? AND revoked = 0",
            new JsonArray { NowIso(), Clone(jti) });
    }

    public static void RevokeUserSessions(JsonNode? userId) =>
        Db.Exec("UPDATE sessions SET revoked = 1, revoked_at = ? WHERE user_id = ? AND revoked = 0",
            new JsonArray { NowIso(), Clone(userId) });

    public static JsonNode? UpdateLanguage(JsonNode? userId, JsonNode? language)
    {
        var user = FindById(userId);
        if (!Truthy(user)) return null;
        Db.Exec("UPDATE users SET language = ?, updated = ? WHERE id = ?",
            new JsonArray { Clone(language), NowIso(), Clone(userId) });
        return PublicUser(FindById(userId));
    }

    public static JsonNode? SetDisabled(JsonNode? userId, bool disabled, JsonNode? actor, JsonNode? req)
    {
        var user = FindById(userId);
        if (!Truthy(user)) return null;
        if (ToNumber(user?["is_owner"]) == 1) throw new AuthError("owner_protected", 403);
        Db.Exec("UPDATE users SET disabled = ?, updated = ? WHERE id = ?",
            new JsonArray { disabled ? 1 : 0, NowIso(), Clone(userId) });
        if (disabled) RevokeUserSessions(userId);
        LogAccess(actor, disabled ? "user_disabled" : "user_enabled", Clone(user?["username"]), req);
        return PublicUser(FindById(userId));
    }

    public static JsonNode? SetRole(JsonNode? userId, string? role, JsonNode? actor, JsonNode? req)
    {
        if (role is null || !Roles.Contains(role) || role == "owner") throw new AuthError("role", 400);
        var user = FindById(userId);
        if (!Truthy(user)) return null;
        if (ToNumber(user?["is_owner"]) == 1) throw new AuthError("owner_protected", 403);
        Db.Exec("UPDATE users SET role = ?, updated = ? WHERE id = ?",
            new JsonArray { role, NowIso(), Clone(userId) });
        LogAccess(actor, "role_changed", $"{JsText(user?["username"])} -> {role}", req);
        return PublicUser(FindById(userId));
    }

    public static JsonArray ListUsers()
    {
        var outp = new JsonArray();
        foreach (var u in AllUsers()) outp.Add(PublicUser(u));
        return outp;
    }

    public static JsonArray ListAccess(JsonNode? limit = null)
    {
        var log = Db.CurrentSnapshot().AccessLog as JsonArray ?? new JsonArray();
        var n = ToNumber(limit);
        /* Number(limit) || 80 - a NaN, a zero and an absent limit all
           become 80, and only then is 300 the ceiling. */
        if (double.IsNaN(n) || n == 0) n = 80;
        var take = Math.Min(300d, n);

        /* and then the result is handed to Array.slice, which reads a
           NEGATIVE end as an offset from the end of the array rather
           than as "nothing". Nobody meant that, but it is what the
           desk does, so it is what the port does. */
        var end = take < 0 ? Math.Max(0, log.Count + (int)Math.Truncate(take))
                           : (int)Math.Min(log.Count, Math.Truncate(take));
        var outp = new JsonArray();
        for (var i = 0; i < end; i++) outp.Add(Clone(log[i]));
        return outp;
    }

    private static readonly Regex AnySpace = new(@"\s", RegexOptions.Compiled);

    public static string ExtractToken(JsonNode? req)
    {
        var header = req?["headers"]?["authorization"];
        var h = Truthy(header) ? JsText(header) : "";
        if (h.StartsWith("Bearer ", StringComparison.Ordinal))
        {
            var t = JsTrim(h.Substring(7));
            /* strict: non-empty, no whitespace anywhere, at least 20 long */
            if (t.Length > 0 && !AnySpace.IsMatch(t) && t.Length >= 20) return t;
        }
        return "";
    }

    public static JsonObject LocalOperator() => new()
    {
        ["id"] = "local",
        ["username"] = "local",
        ["identity_type"] = "local",
        ["display_name"] = "AURION",
        ["gmail"] = "",
        ["phone"] = "",
        ["gmail_verified"] = true,
        ["phone_verified"] = true,
        ["totp_enabled"] = true,
        ["timezone"] = "Asia/Tehran",
        ["language"] = "en",
        ["role"] = "owner",
        ["is_owner"] = true,
        ["disabled"] = false,
        ["created"] = null,
        ["last_login"] = null,
    };

    /* What middleware() decides, without the Express plumbing: the
       status and the error body, plus the user it would attach. */
    public static JsonObject MiddlewareDecision(JsonNode? req)
    {
        var token = ExtractToken(req);
        if (token.Length == 0)
            return new JsonObject { ["status"] = 401, ["error"] = "auth_required" };
        try
        {
            var payload = Verify(token);
            var user = TokenValid(payload);
            if (Truthy(user))
            {
                return new JsonObject
                {
                    ["status"] = 0,
                    ["user"] = PublicUser(user),
                    ["auth"] = payload.DeepClone(),
                };
            }
            return new JsonObject { ["status"] = 401, ["error"] = "session_expired" };
        }
        catch (Exception err)
        {
            var msg = err.Message ?? "";
            if (msg.Contains("expired", StringComparison.Ordinal))
                return new JsonObject { ["status"] = 401, ["error"] = "token_expired" };
            return new JsonObject { ["status"] = 401, ["error"] = "invalid_token" };
        }
    }

    public static JsonObject OptionalDecision(JsonNode? req)
    {
        var token = ExtractToken(req);
        if (token.Length > 0)
        {
            try
            {
                var payload = Verify(token);
                var user = TokenValid(payload);
                if (Truthy(user))
                {
                    return new JsonObject
                    {
                        ["user"] = PublicUser(user),
                        ["auth"] = payload.DeepClone(),
                    };
                }
            }
            catch { }
        }
        return new JsonObject();
    }

    /* requireRole(...roles): no roles at all means the admin set. The
       owner flag short-circuits every list. */
    public static JsonObject RoleDecision(JsonNode? user, string[] roles)
    {
        var allowed = roles.Length > 0 ? roles : AdminRoles;
        if (!Truthy(user)) return new JsonObject { ["status"] = 401, ["error"] = "auth" };
        if (Truthy(user?["is_owner"])) return new JsonObject { ["status"] = 0 };
        var role = user?["role"];
        if (role is not null && role.GetValueKind() == JsonValueKind.String
            && allowed.Contains(role.GetValue<string>())) return new JsonObject { ["status"] = 0 };
        return new JsonObject { ["status"] = 403, ["error"] = "forbidden" };
    }

    /* ---- the two-factor ticket ------------------------------------ */

    public static string IssueTotpTicket(JsonNode? user)
    {
        var ticket = NewId();
        PendingTotp[ticket] = (JsText(user?["id"]), NowMs() + 5 * 60 * 1000);
        return ticket;
    }

    public static JsonNode? PeekTotpTicket(string? ticket)
    {
        if (ticket is null || !PendingTotp.TryGetValue(ticket, out var row)) return null;
        if (row.Exp < NowMs())
        {
            PendingTotp.Remove(ticket);
            return null;
        }
        return FindById(row.UserId);
    }

    public static JsonNode? ConsumeTotpTicket(string? ticket)
    {
        var user = PeekTotpTicket(ticket);
        if (Truthy(user) && ticket is not null) PendingTotp.Remove(ticket);
        return user;
    }

    /* ---- profile, channels, password ------------------------------ */

    public static JsonNode? UpdateProfile(JsonNode? userId, JsonObject patch)
    {
        var user = FindById(userId);
        if (!Truthy(user)) return null;
        var display = NotNullish(patch, "display_name")
            ? Slice(JsText(patch["display_name"]), 80)
            : (Truthy(user?["display_name"]) ? JsText(user!["display_name"]) : "");
        var tz = Truthy(patch["timezone"])
            ? Slice(JsText(patch["timezone"]), 64)
            : (Truthy(user?["timezone"]) ? JsText(user!["timezone"]) : "Asia/Tehran");
        Db.Exec("UPDATE users SET display_name = ?, timezone = ?, updated = ? WHERE id = ?",
            new JsonArray { display, tz, NowIso(), Clone(userId) });
        return PublicUser(FindById(userId));
    }

    public static JsonNode? AttachChannel(JsonNode? userId, JsonNode? ident)
    {
        var user = FindById(userId);
        if (!Truthy(user)) return null;
        var type = ident?["type"];
        if (StrictEquals(type, "gmail"))
        {
            Db.Exec("UPDATE users SET gmail = ?, gmail_verified = 0, updated = ? WHERE id = ?",
                new JsonArray { Clone(ident?["value"]), NowIso(), Clone(userId) });
        }
        else if (StrictEquals(type, "phone"))
        {
            Db.Exec("UPDATE users SET phone = ?, phone_verified = 0, updated = ? WHERE id = ?",
                new JsonArray { Clone(ident?["value"]), NowIso(), Clone(userId) });
        }
        return PublicUser(FindById(userId));
    }

    public static JsonNode? MarkVerified(JsonNode? userId, JsonNode? type)
    {
        if (StrictEquals(type, "gmail"))
            Db.Exec("UPDATE users SET gmail_verified = 1, updated = ? WHERE id = ?",
                new JsonArray { NowIso(), Clone(userId) });
        if (StrictEquals(type, "phone"))
            Db.Exec("UPDATE users SET phone_verified = 1, updated = ? WHERE id = ?",
                new JsonArray { NowIso(), Clone(userId) });
        return PublicUser(FindById(userId));
    }

    public static JsonObject SetPassword(JsonNode? userId, JsonNode? current, JsonNode? next)
    {
        var user = FindById(userId);
        if (!Truthy(user)) return new JsonObject { ["ok"] = false, ["error"] = "missing" };
        /* the current password is checked BEFORE the new one is judged,
           so a wrong current password with a weak new one reports
           "invalid" and never tells the caller the new one was weak */
        if (!Bcrypt.CompareSync(BcryptSafe(Truthy(current) ? current : ""),
                                JsTextOrNull(user?["password_hash"])))
            return new JsonObject { ["ok"] = false, ["error"] = "invalid" };
        if (JsText(Truthy(next) ? next : "").Length < 8)
            return new JsonObject { ["ok"] = false, ["error"] = "weak_password" };
        Db.Exec("UPDATE users SET password_hash = ?, updated = ? WHERE id = ?",
            new JsonArray { Bcrypt.HashSync(BcryptSafe(NodeOrNull(next)), 12), NowIso(), Clone(userId) });
        return new JsonObject { ["ok"] = true, ["user"] = PublicUser(FindById(userId)) };
    }

    /* ---- TOTP ------------------------------------------------------ */

    public static JsonObject TotpStart(JsonNode? userId)
    {
        var user = FindById(userId);
        if (!Truthy(user)) return new JsonObject { ["ok"] = false, ["error"] = "missing" };
        var raw = Totp.GenerateSecret();
        var wrapped = Totp.WrapSecret(raw, Secret());
        Db.Exec("UPDATE users SET totp_secret = ?, totp_enabled = 0, updated = ? WHERE id = ?",
            new JsonArray { wrapped, NowIso(), Clone(userId) });
        return new JsonObject
        {
            ["ok"] = true,
            ["secret"] = raw,
            ["otpauth"] = Totp.OtpAuth(raw, Truthy(user?["username"]) ? JsText(user!["username"]) : "aurion"),
        };
    }

    /* totp.verify() in the JavaScript reads the real clock and has no
       seam, so the C# reads the real clock here too. Driving one side
       from a fake clock and the other from the wall would make every
       code disagree for a reason that has nothing to do with the port. */
    public static JsonObject TotpConfirm(JsonNode? userId, string? code)
    {
        var user = FindById(userId);
        if (!Truthy(user) || !Truthy(user?["totp_secret"]))
            return new JsonObject { ["ok"] = false, ["error"] = "totp" };
        var plain = Totp.UnwrapSecret(JsText(user!["totp_secret"]), Secret());
        if (!Totp.Verify(plain, code))
            return new JsonObject { ["ok"] = false, ["error"] = "totp" };
        Db.Exec("UPDATE users SET totp_enabled = 1, updated = ? WHERE id = ?",
            new JsonArray { NowIso(), Clone(userId) });
        return new JsonObject { ["ok"] = true, ["user"] = PublicUser(FindById(userId)) };
    }

    public static JsonObject TotpDisable(JsonNode? userId, string? code)
    {
        var user = FindById(userId);
        if (!Truthy(user)) return new JsonObject { ["ok"] = false, ["error"] = "missing" };
        if (ToNumber(user?["totp_enabled"]) == 1)
        {
            var plain = Totp.UnwrapSecret(JsTextOrNull(user?["totp_secret"]), Secret());
            if (!Totp.Verify(plain, code))
                return new JsonObject { ["ok"] = false, ["error"] = "totp" };
        }
        Db.Exec("UPDATE users SET totp_secret = '', totp_enabled = 0, updated = ? WHERE id = ?",
            new JsonArray { NowIso(), Clone(userId) });
        return new JsonObject { ["ok"] = true, ["user"] = PublicUser(FindById(userId)) };
    }

    public static bool TotpCheck(JsonNode? user, string? code)
    {
        if (!Truthy(user) || !Truthy(user?["totp_secret"])) return false;
        return Totp.Verify(Totp.UnwrapSecret(JsText(user!["totp_secret"]), Secret()), code);
    }

    /* ---- the settings row ------------------------------------------ */

    public static JsonObject PublicSettings(JsonNode? row)
    {
        var raw = Truthy(row) ? row! : new JsonObject();
        JsonNode? prefs = new JsonObject();
        try
        {
            var p = raw["prefs"];
            if (p is not null && p.GetValueKind() == JsonValueKind.String)
            {
                var text = p.GetValue<string>();
                prefs = JsonNode.Parse(text.Length > 0 ? text : "{}");
            }
            else
            {
                prefs = Truthy(p) ? Clone(p) : new JsonObject();
            }
        }
        catch
        {
            prefs = new JsonObject();
        }

        var prefsOk = prefs is not null
            && (prefs is JsonObject || prefs is JsonArray)
            && Truthy(prefs);

        return new JsonObject
        {
            ["language"] = Truthy(raw["language"]) ? Clone(raw["language"]) : "en",
            ["timezone"] = Truthy(raw["timezone"]) ? Clone(raw["timezone"]) : "Asia/Tehran",
            ["last_view"] = Truthy(raw["last_view"]) ? Clone(raw["last_view"]) : "command",
            ["symbol"] = Truthy(raw["symbol"]) ? Clone(raw["symbol"]) : "",
            ["timeframe"] = Truthy(raw["timeframe"]) ? Clone(raw["timeframe"]) : "M15",
            ["mt5_path"] = Truthy(raw["mt5_path"]) ? Clone(raw["mt5_path"]) : "",
            ["mt5_login"] = Truthy(raw["mt5_login"]) ? Clone(raw["mt5_login"]) : "",
            ["mt5_server"] = Truthy(raw["mt5_server"]) ? Clone(raw["mt5_server"]) : "",
            ["prefs"] = prefsOk ? Clone(prefs) : new JsonObject(),
            ["updated"] = Truthy(raw["updated"]) ? Clone(raw["updated"]) : "",
        };
    }

    public static JsonObject GetSettings(JsonNode? userId) =>
        PublicSettings(Db.GetUserSettings(JsTextOrNull(userId)));

    private static readonly string[] SettingLanguages = { "en", "fa", "ar" };

    public static JsonObject SaveSettings(JsonNode? userId, JsonObject patch)
    {
        var cur = GetSettings(userId);
        var next = new JsonObject
        {
            ["language"] = NotNullish(patch, "language") ? JsText(patch["language"]) : Clone(cur["language"]),
            ["timezone"] = NotNullish(patch, "timezone") ? JsText(patch["timezone"]) : Clone(cur["timezone"]),
            ["last_view"] = NotNullish(patch, "last_view") ? JsText(patch["last_view"]) : Clone(cur["last_view"]),
            ["symbol"] = NotNullish(patch, "symbol") ? JsText(patch["symbol"]) : Clone(cur["symbol"]),
            ["timeframe"] = NotNullish(patch, "timeframe") ? JsText(patch["timeframe"]) : Clone(cur["timeframe"]),
            ["mt5_path"] = NotNullish(patch, "mt5_path") ? JsText(patch["mt5_path"]) : Clone(cur["mt5_path"]),
            ["mt5_login"] = NotNullish(patch, "mt5_login") ? JsText(patch["mt5_login"]) : Clone(cur["mt5_login"]),
            ["mt5_server"] = NotNullish(patch, "mt5_server") ? JsText(patch["mt5_server"]) : Clone(cur["mt5_server"]),
            ["prefs"] = NotNullish(patch, "prefs") ? Clone(patch["prefs"]) : Clone(cur["prefs"]),
        };

        /* the users row only follows the settings row for the three
           languages the desk actually ships */
        if (Truthy(patch["language"]) && SettingLanguages.Contains(JsText(patch["language"])))
        {
            Db.Exec("UPDATE users SET language = ?, updated = ? WHERE id = ?",
                new JsonArray { Clone(patch["language"]), NowIso(), Clone(userId) });
        }
        return PublicSettings(Db.PutUserSettings(JsTextOrNull(userId), next));
    }

    public static void Boot()
    {
        Db.Init();
        RotateBoot();
    }

    /* ---- small shared helpers -------------------------------------- */

    private static bool NotNullish(JsonObject o, string key) =>
        o.TryGetPropertyValue(key, out var v) && v is not null && v.GetValueKind() != JsonValueKind.Null;

    private static JsonNode? IdentNode(Identity.Ident ident) => new JsonObject
    {
        ["type"] = ident.Type,
        ["value"] = ident.Value,
    };

    private static JsonNode? AsNode(object? o) => o switch
    {
        null => null,
        JsonNode n => n,
        string s => JsonValue.Create(s),
        bool b => JsonValue.Create(b),
        int i => JsonValue.Create(i),
        double d => JsonValue.Create(d),
        _ => JsonValue.Create(o.ToString()),
    };

    private static JsonNode? NodeOrNull(JsonNode? n) => n;

    /* Best effort, as in the JavaScript: a file we cannot chmod is
       still the file, and refusing to sign would lock everyone out. */
    private static void TryChmod(string pathName, UnixFileMode mode)
    {
        try { if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(pathName, mode); }
        catch { }
    }

    private static string Slice(string s, int n) => s.Length <= n ? s : s.Substring(0, n);

    public static JsonNode? Clone(JsonNode? n) => n?.DeepClone();

    private static JsonNode BoolNum(JsonNode? n) => ToNumber(n) != 0 && !double.IsNaN(ToNumber(n));

    private static bool StrictEquals(JsonNode? a, JsonNode? b)
    {
        if (a is null || b is null) return a is null && b is null;
        var ka = a.GetValueKind();
        var kb = b.GetValueKind();
        if (ka != kb) return false;
        return ka switch
        {
            JsonValueKind.String => a.GetValue<string>() == b.GetValue<string>(),
            JsonValueKind.Number => ToNumber(a) == ToNumber(b),
            JsonValueKind.True or JsonValueKind.False or JsonValueKind.Null => true,
            _ => ReferenceEquals(a, b),
        };
    }

    private static bool StrictEquals(JsonNode? a, string b) =>
        a is not null && a.GetValueKind() == JsonValueKind.String && a.GetValue<string>() == b;

    private static string JsTrim(string s) => s.Trim(JsWhitespace);

    private static readonly char[] JsWhitespace =
        " \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff".ToCharArray();

    private static string? JsTextOrNull(JsonNode? n) => n is null ? null : JsText(n);

    public static string JsText(object? o)
    {
        if (o is null) return "";
        if (o is string s) return s;
        if (o is not JsonNode n) return o.ToString() ?? "";
        try
        {
            return n.GetValueKind() switch
            {
                JsonValueKind.String => n.GetValue<string>(),
                JsonValueKind.Null => "",
                JsonValueKind.True => "true",
                JsonValueKind.False => "false",
                JsonValueKind.Number => JsJson.NumberToString(ToNumber(n)),
                JsonValueKind.Object => "[object Object]",
                JsonValueKind.Array => string.Join(",",
                    ((JsonArray)n).Select(e => e is null ? "" : JsText(e))),
                _ => n.ToJsonString(),
            };
        }
        catch
        {
            return "";
        }
    }

    public static double ToNumber(JsonNode? n)
    {
        if (n is null) return 0;
        try
        {
            switch (n.GetValueKind())
            {
                case JsonValueKind.Number:
                    if (n.AsValue().TryGetValue<long>(out var l)) return l;
                    if (n.AsValue().TryGetValue<double>(out var d)) return d;
                    /* A JsonValue built in memory from an int is backed by
                       an int, and TryGetValue asks for an exact type: a
                       plain 401 read back as NaN, and the status line of a
                       refused request became a number no socket can send.
                       The text of the value is the one representation every
                       backing type agrees on. */
                    if (double.TryParse(n.ToJsonString(), NumberStyles.Float,
                            CultureInfo.InvariantCulture, out var dj)) return dj;
                    return double.NaN;
                case JsonValueKind.True: return 1;
                case JsonValueKind.False: return 0;
                case JsonValueKind.Null: return 0;
                case JsonValueKind.String:
                    var t = n.GetValue<string>().Trim(JsWhitespace);
                    if (t.Length == 0) return 0;
                    return double.TryParse(t, NumberStyles.Float, CultureInfo.InvariantCulture, out var ds)
                        ? ds : double.NaN;
                default: return double.NaN;
            }
        }
        catch { return double.NaN; }
    }

    public static bool Truthy(JsonNode? n)
    {
        if (n is null) return false;
        try
        {
            return n.GetValueKind() switch
            {
                JsonValueKind.Null => false,
                JsonValueKind.False => false,
                JsonValueKind.True => true,
                JsonValueKind.String => n.GetValue<string>().Length > 0,
                JsonValueKind.Number => ToNumber(n) != 0 && !double.IsNaN(ToNumber(n)),
                _ => true,
            };
        }
        catch { return true; }
    }
}
