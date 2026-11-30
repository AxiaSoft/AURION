using System.Globalization;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/*
 * The port of backend/src/support-window.js.
 *
 * This file can lock a trader out of their own desk, so the direction
 * of every mistake matters. It is written to fail OPEN - no update
 * known, no publish date, an unreadable state file, a check that never
 * succeeded because the machine was offline: all of those leave the
 * desk working. A lockout is only ever the result of a positive, dated
 * fact. A port that failed closed anywhere would lock people out over
 * a JSON file that would not parse.
 *
 * Three properties are carried over exactly:
 *
 *   1. the clock starts when the update was PUBLISHED, not when this
 *      machine noticed - a desk switched off for a week does not earn
 *      a fresh five days for having missed the news;
 *   2. only a new VERSION starts it (version_changed or published),
 *      never an ordinary update, because main is the release branch
 *      and every merge ships - if a merge could start the clock then
 *      every merge would schedule every desk in the field to stop;
 *   3. the lock is never total: the update routes stay open, and so do
 *      /flatten and /kill, because a maintenance policy must not shut
 *      a trader out of their own open positions.
 */
public static class SupportWindow
{
    public const int SupportGraceDays = 5;
    public const long DayMs = 24L * 60 * 60 * 1000;
    public const long GraceMs = SupportGraceDays * DayMs;

    public static string StateFile => Path.Combine(Paths.Data, "update-state.json");

    public static JsonNode? ReadState()
    {
        try
        {
            if (!File.Exists(StateFile)) return null;
            var raw = File.ReadAllText(StateFile);
            if (raw.Length == 0 || raw.Length > 5 * 1024 * 1024) return null;
            return JsonNode.Parse(raw);
        }
        catch
        {
            return null;
        }
    }

    /// <summary>Date.parse, for the formats the updater actually writes.</summary>
    public static long? ParseWhen(string? value)
    {
        var s = value ?? string.Empty;
        if (s.Length == 0) return null;
        /* A DELIBERATE, MEASURED DIVERGENCE.
         *
         * Date.parse accepts ISO 8601 and then falls back to V8's own
         * legacy parser, which is not a specification and not sane:
         *
         *     Date.parse("0")   -> 2000-01-01
         *     Date.parse("9")   -> 2001-09-01     (a month, now)
         *     Date.parse("-1")  -> 2001-01-01
         *     Date.parse("50")  -> 1950-01-01
         *
         * Reproducing that would be a large amount of code in service
         * of inputs the updater never writes - it writes ISO - and
         * every line of it would be a new place to be subtly wrong.
         *
         * So this accepts ISO and refuses the rest, and the difference
         * is made SAFE rather than hidden: an unparseable date gives
         * no_release_date, which leaves the desk working. The parity
         * harness checks that direction explicitly on every input where
         * the two disagree - the C# may answer null where JavaScript
         * answers a date, and may never answer a DIFFERENT date. A
         * lockout policy is allowed to under-enforce; it is not allowed
         * to invent a deadline.
         */
        if (DateTimeOffset.TryParse(s, CultureInfo.InvariantCulture,
                DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var dto))
            return dto.ToUnixTimeMilliseconds();
        return null;
    }

    private static string Iso(long ms) =>
        DateTimeOffset.FromUnixTimeMilliseconds(ms).UtcDateTime
            .ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);

    /// <summary>The support status implied by one update-state object.</summary>
    public static JsonObject Evaluate(JsonNode? state, long? nowMs)
    {
        var now = nowMs ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var outp = new JsonObject
        {
            ["grace_days"] = SupportGraceDays,
            ["update_available"] = false,
            ["latest_version"] = "",
            ["published_at"] = "",
            ["deadline"] = "",
            ["ms_left"] = null,
            ["days_left"] = null,
            ["hours_left"] = null,
            ["expired"] = false,
            ["supported"] = true,
            ["reason"] = "current",
        };

        /* `state && state.update_available && state.latest` - truthiness
           all the way down, so a state whose update_available is 0 or ""
           is as good as absent. */
        var so = state as JsonObject;
        var latest = so is not null && Truthy(so["update_available"]) && Truthy(so["latest"])
            ? so["latest"]
            : null;
        if (latest is null) return outp;

        /* `latest` is whatever was in the file, and JavaScript will
           happily read a property off a string or an array and get
           undefined. Casting it to an object here and giving up turned
           an update-state whose `latest` is "a string" into "current"
           instead of "no_new_version" - CI, step 244. Reading a
           property of a non-object yields nothing, as it does there. */
        JsonNode? Field(string name) => (latest as JsonObject)?[name];

        /* Strictly === true. An old state file that cannot make either
           statement leaves the desk working; failing open on silence is
           the whole design, and this is where the silence is read. */
        var newVersion = IsTrue(Field("version_changed")) || IsTrue(Field("published"));
        if (!newVersion)
        {
            outp["update_available"] = false;
            outp["reason"] = "no_new_version";
            return outp;
        }

        outp["update_available"] = true;
        outp["latest_version"] = Truthy(Field("version")) ? Str(Field("version")) : "";

        var published = ParseWhen(Str(Field("published_at"))) ?? ParseWhen(Str(Field("build_date")));
        if (published is null)
        {
            /* An update with no date cannot be timed, and guessing one
               would mean inventing the deadline. */
            outp["reason"] = "no_release_date";
            return outp;
        }

        var deadline = published.Value + GraceMs;
        var msLeft = deadline - now;
        outp["published_at"] = Iso(published.Value);
        outp["deadline"] = Iso(deadline);
        outp["ms_left"] = msLeft;
        outp["days_left"] = Math.Max(0, (long)Math.Ceiling((double)msLeft / DayMs));
        outp["hours_left"] = Math.Max(0, (long)Math.Ceiling((double)msLeft / (60 * 60 * 1000)));
        outp["expired"] = msLeft <= 0;
        outp["supported"] = msLeft > 0;
        outp["reason"] = msLeft <= 0 ? "expired" : "grace";
        return outp;
    }

    public static JsonObject Status(long? nowMs = null) => Evaluate(ReadState(), nowMs);

    /* ---- what still works once support has ended ---- */

    private static readonly string[] AllowPrefixes = { "/auth/", "/system/update/", "/system/support" };

    private static readonly HashSet<string> AllowPaths = new(StringComparer.Ordinal)
    {
        "/auth", "/system/update", "/profile", "/license", "/host-logs", "/host/restart",
        /* Money first: a trader whose desk has just locked must still be
           able to flatten the book and arm the kill switch. */
        "/flatten", "/kill",
    };

    public static string NormalisePath(string? p)
    {
        var outp = p ?? string.Empty;
        var q = outp.IndexOf('?');
        if (q >= 0) outp = outp[..q];
        if (outp.Length > 1 && outp.EndsWith('/')) outp = outp[..^1];
        return outp;
    }

    public static bool IsAllowedWhileExpired(string? method, string? reqPath)
    {
        var p = NormalisePath(reqPath);
        if ((method ?? string.Empty).ToUpperInvariant() == "OPTIONS") return true;
        if (AllowPaths.Contains(p)) return true;
        foreach (var prefix in AllowPrefixes)
        {
            var trimmed = prefix.EndsWith('/') ? prefix[..^1] : prefix;
            if (p == trimmed || p.StartsWith(prefix, StringComparison.Ordinal)) return true;
        }
        return false;
    }

    private static bool IsTrue(JsonNode? n) =>
        n is JsonValue v && v.TryGetValue<bool>(out var b) && b;

    private static bool Truthy(JsonNode? n)
    {
        if (n is null) return false;
        if (n is not JsonValue v) return true;
        if (v.TryGetValue<bool>(out var b)) return b;
        if (v.TryGetValue<string>(out var s)) return s.Length > 0;
        if (v.TryGetValue<double>(out var d)) return d != 0 && !double.IsNaN(d);
        return true;
    }

    private static string Str(JsonNode? n)
    {
        if (n is null) return string.Empty;
        if (n is JsonValue v)
        {
            if (v.TryGetValue<string>(out var s)) return s;
            if (v.TryGetValue<bool>(out var b)) return b ? "true" : "false";
            if (v.TryGetValue<double>(out var d))
                return d == 0 ? "" : JsJson.NumberToString(d);
        }
        return n.ToJsonString();
    }
}
