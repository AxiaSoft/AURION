using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/*
 * The port of backend/src/otp.js.
 *
 * One-time codes: issued, hashed with bcrypt at cost 12, kept in
 * data/otp.json, rate limited to five an hour per identity, and
 * verified exactly once. The file is the whole store - there is no
 * database here - so the port has to write byte-identical JSON, with
 * the same two-space indent, or the two desks cannot be swapped on a
 * machine that already has codes outstanding.
 *
 * Three things in here are easy to get wrong and are deliberately
 * spelled out:
 *
 *   1. The six-digit test is /^\d{6}$/ in JavaScript, where \d means
 *      exactly the ASCII digits. In .NET \d matches every decimal digit
 *      in Unicode, so "۱۲۳۴۵۶" in Persian numerals would pass a naive
 *      port and then fail bcrypt - the user is told their correct code
 *      is wrong. This is the fourth module in this migration where that
 *      distinction mattered. It is spelled [0-9], anchored \A...\z,
 *      because in JavaScript $ also matches before a trailing newline.
 *
 *   2. The code is never written to the log. logLine gets the first
 *      three characters of the identity and nothing else. The redaction
 *      in Mailer is a second line of defence, not the first.
 *
 *   3. crypto.randomInt(100000, 999999) has an EXCLUSIVE upper bound,
 *      so 999999 is never issued. That is a quirk of the original, not
 *      of the port; RandomInt below has the same bound so that the two
 *      implementations draw from the same set of codes.
 */
public static class Otp
{
    public const int BcryptCost = 12;
    public const long CodeTtlMs = 10 * 60 * 1000;
    public const int MaxOtpPerHour = 5;
    private const long HourMs = 3600L * 1000L;

    public static string File_ => Path.Combine(Paths.Data, "otp.json");

    /* Injectable only so the parity harness can hold the two sides to
       the same clock and the same code; the desk never sets them. */
    public static Func<long> Now = () => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    public static Func<int> NextCode = RandomSixDigits;

    public static void Reset()
    {
        Now = () => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        NextCode = RandomSixDigits;
    }

    /// <summary>crypto.randomInt(100000, 999999) - upper bound exclusive.</summary>
    public static int RandomSixDigits() => RandomNumberGenerator.GetInt32(100000, 999999);

    /* ------------------------------------------------------------ store */

    public static JsonObject ReadDb()
    {
        var empty = new JsonObject { ["items"] = new JsonObject(), ["attempts"] = new JsonObject() };
        if (!System.IO.File.Exists(File_)) return empty;
        try
        {
            var raw = System.IO.File.ReadAllText(File_, new UTF8Encoding(false));
            /* The same one-megabyte cap config.js uses. A store that
               large is corrupt or hostile, and parsing it is the
               expensive mistake. Note that JavaScript measures
               raw.length in UTF-16 units, not bytes. */
            if (raw.Length > 1024 * 1024) return empty;
            if (JsonNode.Parse(raw) is not JsonObject j) return empty;
            if (j["items"] is not JsonObject) j["items"] = new JsonObject();
            if (j["attempts"] is not JsonObject) j["attempts"] = new JsonObject();
            return j;
        }
        catch
        {
            return empty;
        }
    }

    public static void WriteDb(JsonObject db)
    {
        Directory.CreateDirectory(Paths.Data);
        TryChmod(Paths.Data, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        var text = JsJson.Stringify(db, 2);
        var tmp = File_ + ".tmp";
        try
        {
            System.IO.File.WriteAllText(tmp, text, new UTF8Encoding(false));
            TryChmod(tmp, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            /* File.Move with overwrite, because rename() over an
               existing file succeeds on POSIX and File.Move without the
               flag throws. The atomic replace is the point: a desk
               killed mid-write must not lose every outstanding code. */
            System.IO.File.Move(tmp, File_, true);
            TryChmod(File_, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
        catch
        {
            System.IO.File.WriteAllText(File_, text, new UTF8Encoding(false));
        }
    }

    /* ------------------------------------------------------- rate limit */

    public static bool CanIssue(string identity)
    {
        var db = ReadDb();
        var now = Now();
        var arr = Recent(db["attempts"] as JsonObject, identity, now);
        return arr.Count < MaxOtpPerHour;
    }

    private static List<long> Recent(JsonObject? attempts, string key, long now)
    {
        var kept = new List<long>();
        if (attempts?[key] is JsonArray a)
        {
            foreach (var t in a)
            {
                var ms = AsMs(t);
                if (now - ms < HourMs) kept.Add(ms);
            }
        }
        return kept;
    }

    /* Number(x) on whatever ended up in the file. A hand-edited store
       with a string timestamp must behave the way JavaScript behaves,
       and an unparseable one becomes NaN, for which every comparison is
       false - so the entry is dropped rather than kept forever. */
    private static long AsMs(JsonNode? n)
    {
        if (n is null) return 0;
        try
        {
            if (n.GetValueKind() == JsonValueKind.Number) return (long)n.GetValue<double>();
            if (n.GetValueKind() == JsonValueKind.String)
                return double.TryParse(n.GetValue<string>(),
                    System.Globalization.NumberStyles.Float,
                    System.Globalization.CultureInfo.InvariantCulture, out var d)
                    ? (long)d : long.MinValue / 4;
        }
        catch { }
        return long.MinValue / 4;
    }

    public static void RecordAttempt(string identity)
    {
        var db = ReadDb();
        var now = Now();
        var attempts = (JsonObject)db["attempts"]!;
        if (attempts[identity] is not JsonArray) attempts[identity] = new JsonArray();
        ((JsonArray)attempts[identity]!).Add(now);

        foreach (var key in attempts.Select(kv => kv.Key).ToList())
        {
            var kept = new JsonArray();
            foreach (var ms in Recent(attempts, key, now)) kept.Add(ms);
            if (kept.Count == 0) attempts.Remove(key);
            else attempts[key] = kept;
        }

        var items = (JsonObject)db["items"]!;
        foreach (var key in items.Select(kv => kv.Key).ToList())
        {
            var exp = AsMs((items[key] as JsonObject)?["exp"]);
            if (now > exp) items.Remove(key);
        }

        WriteDb(db);
    }

    /* ------------------------------------------------------------ issue */

    public static JsonObject Issue(string? identity, string purpose = "verify")
    {
        var idStr = JsString(identity).Trim();
        if (idStr.Length == 0) return new JsonObject { ["ok"] = false, ["error"] = "identity" };
        if (!CanIssue(idStr))
            return new JsonObject { ["ok"] = false, ["error"] = "rate", ["channel"] = "blocked" };

        var code = NextCode().ToString(System.Globalization.CultureInfo.InvariantCulture);
        var db = ReadDb();
        var items = (JsonObject)db["items"]!;
        var key = purpose + ":" + idStr;
        var now = Now();
        items[key] = new JsonObject
        {
            ["hash"] = Bcrypt.HashSync(code, BcryptCost),
            ["exp"] = now + CodeTtlMs,
            ["purpose"] = purpose,
            ["created"] = now,
        };

        /* Keep the latest hundred. Object.keys order in JavaScript is
           insertion order for non-integer keys, and the sort is a
           stable sort on `created`, so ties keep that order - which is
           why the keys are collected before sorting rather than
           re-read. */
        var keys = items.Select(kv => kv.Key).ToList();
        if (keys.Count > 100)
        {
            var sorted = keys
                .Select((k, i) => (k, i, created: AsMs((items[k] as JsonObject)?["created"])))
                .OrderBy(x => x.created).ThenBy(x => x.i)
                .Select(x => x.k).ToList();
            for (var i = 0; i < sorted.Count - 100; i++) items.Remove(sorted[i]);
        }

        WriteDb(db);
        RecordAttempt(idStr);

        var cfg = Config.Load();
        var otpCfg = (cfg["license"] as JsonObject)?["otp"] as JsonObject;
        var channel = "log";
        if (Str(otpCfg, "smtp_host").Length > 0 && Str(otpCfg, "smtp_user").Length > 0 && idStr.Contains('@'))
            channel = "smtp";
        if (idStr.StartsWith("09", StringComparison.Ordinal) && Str(otpCfg, "sms_url").Length > 0)
            channel = "sms";

        /* NEVER the code. Three characters of the identity is enough to
           tell two support tickets apart and not enough to be a leak. */
        Mailer.LogLine($"[otp] {purpose} identity={Mailer.Slice3(idStr)}*** channel={channel}");

        return new JsonObject
        {
            ["ok"] = true,
            ["channel"] = channel,
            ["purpose"] = purpose,
            ["dev_hint"] = channel == "log"
                ? "check SMTP/SMS config - code sent via secure channel only"
                : "queued",
        };
    }

    /* The delivery itself is the SMTP conversation, which is not ported
       - see docs/NATIVE-MIGRATION.md. What IS ported is the decision of
       which channel to use and what the message says, so that when the
       transport lands it has nothing left to decide. */
    public static string MessageFor(string idStr, string code) =>
        idStr.Contains('@')
            ? $"Your AURION code is {code}. It expires in 10 minutes. Do not share."
            : idStr.StartsWith("09", StringComparison.Ordinal)
                ? $"AURION code: {code} (10 min)"
                : "";

    /* ----------------------------------------------------------- verify */

    public static bool Verify(string? identity, string? code, string purpose = "verify")
    {
        var idStr = JsString(identity).Trim();
        var codeStr = JsString(code).Trim();
        if (idStr.Length == 0 || codeStr.Length == 0) return false;
        if (!SixAsciiDigits(codeStr)) return false;

        var db = ReadDb();
        var items = (JsonObject)db["items"]!;
        var key = purpose + ":" + idStr;
        /* The bare identity is the fallback, because codes issued by an
           older desk were keyed that way and a user mid-login during an
           update must not be stranded. */
        var row = (items[key] ?? items[idStr]) as JsonObject;
        if (row is null) return false;

        if (Now() > AsMs(row["exp"]))
        {
            items.Remove(key);
            items.Remove(idStr);
            WriteDb(db);
            return false;
        }

        var ok = Bcrypt.CompareSync(codeStr, row["hash"]?.ToString());
        if (ok)
        {
            items.Remove(key);
            items.Remove(idStr);
            WriteDb(db);
        }
        return ok;
    }

    /// <summary>/^[0-9]{6}$/ - ASCII only, and anchored at the real end.</summary>
    public static bool SixAsciiDigits(string s)
    {
        if (s.Length != 6) return false;
        foreach (var c in s) if (c < '0' || c > '9') return false;
        return true;
    }

    private static string JsString(string? s) => s ?? "";

    /* Best effort, as in the JavaScript: a store we cannot chmod is
       still a store, and refusing to issue a code over it would lock a
       user out of their own desk. */
    private static void TryChmod(string pathName, UnixFileMode mode)
    {
        try { if (!OperatingSystem.IsWindows()) System.IO.File.SetUnixFileMode(pathName, mode); }
        catch { }
    }

    private static string Str(JsonObject? o, string key)
    {
        var v = o?[key];
        if (v is null) return "";
        try { return v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : v.ToJsonString(); }
        catch { return ""; }
    }
}
