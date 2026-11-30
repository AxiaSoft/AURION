using System.Text.RegularExpressions;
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
    /// <summary>
    /// Date.parse, restricted to the ISO 8601 forms the specification
    /// actually defines.
    ///
    /// THE PART THAT IS EASY TO GET WRONG, AND WAS
    /// -------------------------------------------
    /// ECMAScript gives date-only and date-time forms DIFFERENT default
    /// zones, and it is not a detail:
    ///
    ///     "2026-10-01"           -> midnight UTC
    ///     "2026-10-01T12:00:00"  -> noon LOCAL TIME
    ///     "2026-10-01T12:00:00Z" -> noon UTC
    ///
    /// The first version of this assumed UTC for everything. Every CI
    /// run passed, because CI runs in UTC. It failed the moment the
    /// harness was run on a machine in Tehran: the port put the support
    /// deadline 3 hours 30 minutes away from where the JavaScript put
    /// it, which for an update published near midnight is a different
    /// day, and the day is what decides whether a desk is locked.
    ///
    /// That is why the parity harnesses now run under a non-UTC TZ in
    /// CI as well. A test that only passes on the maintainer's timezone
    /// is not a test.
    ///
    /// Anything outside these forms is refused rather than guessed at -
    /// see the note on the harness. V8 falls back to a legacy parser
    /// that reads "9" as September 2001; reproducing it would be a lot
    /// of code serving inputs the updater never writes, and refusing is
    /// the safe direction, because an unparseable date gives
    /// no_release_date and leaves the desk working.
    /// </summary>
    public static long? ParseWhen(string? value)
    {
        var s = value ?? string.Empty;
        if (s.Length == 0) return null;

        var m = IsoShape.Match(s);
        if (!m.Success) return null;

        /* Expanded years are signed and six digits: -000001 is 2 BC, and
           +010000 is not the same as 10000. */
        var yearText = m.Groups["y"].Value;
        if (!int.TryParse(yearText, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var year))
            return null;
        if (yearText.StartsWith("-") && year == 0) return null;  // -000000 is not a year

        var month = m.Groups["mo"].Success ? int.Parse(m.Groups["mo"].Value, CultureInfo.InvariantCulture) : 1;
        var day = m.Groups["d"].Success ? int.Parse(m.Groups["d"].Value, CultureInfo.InvariantCulture) : 1;
        var hour = m.Groups["h"].Success ? int.Parse(m.Groups["h"].Value, CultureInfo.InvariantCulture) : 0;
        var minute = m.Groups["mi"].Success ? int.Parse(m.Groups["mi"].Value, CultureInfo.InvariantCulture) : 0;
        var second = m.Groups["s"].Success ? int.Parse(m.Groups["s"].Value, CultureInfo.InvariantCulture) : 0;

        /* Milliseconds are truncated, not rounded, and only the first
           three digits are read. ".123456" is 123ms, not 123.456. */
        var ms = 0;
        if (m.Groups["f"].Success)
        {
            var frac = (m.Groups["f"].Value + "000").Substring(0, 3);
            ms = int.Parse(frac, CultureInfo.InvariantCulture);
        }

        if (month < 1 || month > 12) return null;
        if (day < 1 || day > DaysInMonth(year, month)) return null;
        if (minute > 59 || second > 59) return null;
        /* 24:00 is legal and means midnight of the next day; 24:00:01 is
           not. */
        if (hour > 24) return null;
        if (hour == 24 && (minute != 0 || second != 0 || ms != 0)) return null;

        long utcMs;
        try
        {
            var baseUtc = new DateTime(year, month, day, 0, 0, 0, DateTimeKind.Utc);
            var timeOfDay = hour * 3600000L + minute * 60000L + second * 1000L + ms;

            if (m.Groups["off"].Success)
            {
                var off = m.Groups["off"].Value;
                long offsetMs = 0;
                if (off != "Z" && off != "z")
                {
                    var sign = off[0] == '-' ? -1 : 1;
                    var oh = int.Parse(off.Substring(1, 2), CultureInfo.InvariantCulture);
                    var om = int.Parse(off.Substring(off.Length - 2), CultureInfo.InvariantCulture);
                    if (oh > 23 || om > 59) return null;
                    offsetMs = sign * (oh * 3600000L + om * 60000L);
                }
                utcMs = ToUnixMs(baseUtc) + timeOfDay - offsetMs;
            }
            else if (m.Groups["h"].Success)
            {
                /* A date-TIME with no offset is LOCAL. This is the line
                   the Tehran run was about. */
                var localTicks = baseUtc.Ticks + timeOfDay * TimeSpan.TicksPerMillisecond;
                var local = new DateTime(localTicks, DateTimeKind.Unspecified);
                var offset = TimeZoneInfo.Local.GetUtcOffset(local);
                utcMs = ToUnixMs(DateTime.SpecifyKind(local, DateTimeKind.Utc)) - (long)offset.TotalMilliseconds;
            }
            else
            {
                /* A date-ONLY form is UTC. Different default, same
                   specification, and the reason this needs spelling out
                   rather than handing to a general-purpose parser. */
                utcMs = ToUnixMs(baseUtc) + timeOfDay;
            }
        }
        catch (ArgumentOutOfRangeException)
        {
            return null;
        }

        /* The range of a JavaScript Date: 100 million days either side
           of the epoch. Outside it, Date.parse is NaN. */
        if (utcMs < -8640000000000000L || utcMs > 8640000000000000L) return null;
        return utcMs;
    }

    private static readonly Regex IsoShape = new(
        @"\A(?<y>[0-9]{4}|[+-][0-9]{6})" +
        @"(?:-(?<mo>[0-9]{2})(?:-(?<d>[0-9]{2}))?)?" +
        @"(?:[T](?<h>[0-9]{2}):(?<mi>[0-9]{2})(?::(?<s>[0-9]{2})(?:\.(?<f>[0-9]+))?)?" +
        @"(?<off>[Zz]|[+-][0-9]{2}:?[0-9]{2})?)?\z",
        RegexOptions.CultureInvariant);

    private static int DaysInMonth(int year, int month)
    {
        /* Not DateTime.DaysInMonth: it throws outside years 1-9999, and
           the expanded-year forms go well past both ends. */
        int[] lengths = { 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 };
        if (month != 2) return lengths[month - 1];
        var leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
        return leap ? 29 : 28;
    }

    private static long ToUnixMs(DateTime utc) =>
        (utc.Ticks - DateTime.UnixEpoch.Ticks) / TimeSpan.TicksPerMillisecond;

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
