using System.Text.Json.Nodes;

namespace Aurion.Desk;

/*
 * The port of backend/src/build-seq.js: which build of today is this?
 *
 * The ledger it keeps is on the user's disk already, written by the Node
 * desk, and this has to keep reading and writing the same file in the
 * same shape - an upgrade that could not read yesterday's ledger would
 * renumber a build the user has already read back to support.
 *
 * Two behaviours that look like bugs and are not, both preserved:
 *
 *   * an unknown fingerprint writes NOTHING and answers with the count
 *     so far - a number that grew on every page refresh would be worse
 *     than no number;
 *   * every failure is swallowed. An unwritable data directory answers
 *     01, which is what a fresh installation should say anyway. A stamp
 *     is not worth failing a request over.
 */
public static class BuildSeq
{
    public static string Ledger => Path.Combine(Paths.Data, "build-seq.json");

    /// <summary>Two digits, because a stamp with a variable tail is not a format.</summary>
    public static string Pad2(object? n)
    {
        /* Number(x) || 1 in JavaScript: anything that is not a usable
           number - null, "", "abc", NaN, and 0 itself - becomes 1. */
        double d;
        switch (n)
        {
            case null: d = 0; break;
            case int i: d = i; break;
            case long l: d = l; break;
            case double x: d = x; break;
            case string s when double.TryParse(s.Trim(), System.Globalization.NumberStyles.Float,
                                               System.Globalization.CultureInfo.InvariantCulture, out var p): d = p; break;
            default: d = 0; break;
        }
        if (double.IsNaN(d) || d == 0) d = 1;
        /* Math.max(1, Math.min(99, n)) then String(): JavaScript prints
           an integral double without a decimal point, and padStart(2,"0")
           only ever has two digits to pad here. */
        var v = Math.Max(1, Math.Min(99, d));
        /* Not a cast to int. The JavaScript stringifies the number as it
           is and pads to two characters, so a seq of 5.5 comes out "5.5"
           and not "06". Rounding it here would be an improvement that
           changes a stamp already printed on somebody's screen. */
        var text = v == Math.Truncate(v) && Math.Abs(v) < 1e21
            ? ((long)v).ToString(System.Globalization.CultureInfo.InvariantCulture)
            : v.ToString("R", System.Globalization.CultureInfo.InvariantCulture);
        return text.Length >= 2 ? text : text.PadLeft(2, '0');
    }

    public sealed record State(string Date, List<string> Builds);

    public static State Read()
    {
        try
        {
            var raw = JsonNode.Parse(File.ReadAllText(Ledger));
            var o = raw as JsonObject;
            var date = o?["date"] is { } dn ? JsString(dn) : string.Empty;
            var builds = new List<string>();
            if (o?["builds"] is JsonArray arr)
                foreach (var e in arr) builds.Add(e is null ? "null" : JsString(e));
            return new State(date, builds);
        }
        catch
        {
            return new State(string.Empty, new List<string>());
        }
    }

    /* String(x) in JavaScript, for the few node kinds a hand-edited
       ledger can actually contain. */
    private static string JsString(JsonNode n) =>
        n is JsonValue v && v.TryGetValue<string>(out var s) ? s : n.ToJsonString();

    private static void Write(string date, List<string> builds)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(Ledger)!);
            var o = new JsonObject { ["date"] = date, ["builds"] = new JsonArray(builds.Select(b => (JsonNode)JsonValue.Create(b)!).ToArray()) };
            /* No options object - see the comment at the end of the parity
               runner; a bare JsonSerializerOptions throws at write time. */
            File.WriteAllText(Ledger, o.ToJsonString());
        }
        catch
        {
            /* See the note at the top: never worth failing a request. */
        }
    }

    /// <summary>The 1-based position of this fingerprint among today's builds.</summary>
    public static string SeqFor(string? date, string? fingerprint)
    {
        var day = (date ?? string.Empty);
        if (day.Length > 10) day = day[..10];
        var id = (fingerprint ?? string.Empty).Trim();
        if (day.Length == 0) return "01";

        var state = Read();
        var fresh = state.Date != day;
        var builds = fresh ? new List<string>() : state.Builds;

        if (id.Length == 0) return Pad2(builds.Count == 0 ? 1 : builds.Count);

        var at = builds.IndexOf(id);
        if (at < 0)
        {
            builds.Add(id);
            at = builds.Count - 1;
            Write(day, builds);
        }
        else if (fresh)
        {
            Write(day, builds);
        }
        return Pad2(at + 1);
    }

    /// <summary>Forget everything - for tests, and for a repair that resets state.</summary>
    public static void Reset()
    {
        try { File.Delete(Ledger); } catch { /* nothing to forget */ }
    }
}
