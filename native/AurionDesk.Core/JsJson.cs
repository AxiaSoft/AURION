using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/*
 * JSON.stringify(value, null, 2), exactly.
 *
 * This exists because config.js writes the user's live settings with
 * JSON.stringify and then READS THE FILE BACK AND COMPARES IT to what it
 * meant to write:
 *
 *     if (fs.readFileSync(CONFIG, "utf8") !== text)
 *       throw new Error("config save verification failed");
 *
 * so a port whose output differs by one character does not merely write
 * an ugly file - it throws on every save, and the user cannot change a
 * setting. And a difference is easy to produce, because System.Text.Json
 * does not agree with JavaScript about any of the three things that
 * matter here:
 *
 *   * escaping - it escapes non-ASCII, '+', '<' and more by default, so
 *     every Persian string in the config would be rewritten as \uXXXX;
 *   * numbers - JavaScript prints the shortest round-trip form with its
 *     own exponent rules (1e21 -> "1e+21", 1e-7 -> "1e-7"), and .NET's
 *     "R" gives "1E+21" and "1E-07";
 *   * key order - preserved here, as JavaScript preserves insertion
 *     order for non-integer keys.
 *
 * Written out by hand so each of those is a decision on the page rather
 * than a default someone has to go and look up.
 */
public static class JsJson
{
    /// <summary>JSON.stringify(node, null, indent).</summary>
    public static string Stringify(JsonNode? node, int indent = 2)
    {
        var sb = new StringBuilder();
        Write(sb, node, indent, 0);
        return sb.ToString();
    }

    private static void Write(StringBuilder sb, JsonNode? node, int indent, int depth)
    {
        switch (node)
        {
            case null:
                sb.Append("null");
                return;

            /* An indent of 0 is not "indent by nothing" - JSON.stringify
               with no space argument produces COMPACT json: no newlines
               and no space after the colon. The engine is sent bodies
               that way, and a pretty-printed one came back from /echo
               looking different on the wire. CI, step 600. */
            case JsonObject o:
            {
                if (o.Count == 0) { sb.Append("{}"); return; }
                var pretty = indent > 0;
                var pad = pretty ? new string(' ', indent * (depth + 1)) : "";
                sb.Append(pretty ? "{\n" : "{");
                var first = true;
                foreach (var kv in o)
                {
                    if (!first) sb.Append(pretty ? ",\n" : ",");
                    first = false;
                    sb.Append(pad);
                    WriteString(sb, kv.Key);
                    sb.Append(pretty ? ": " : ":");
                    Write(sb, kv.Value, indent, depth + 1);
                }
                if (pretty) sb.Append('\n').Append(new string(' ', indent * depth));
                sb.Append('}');
                return;
            }

            case JsonArray a:
            {
                if (a.Count == 0) { sb.Append("[]"); return; }
                var pretty = indent > 0;
                var pad = pretty ? new string(' ', indent * (depth + 1)) : "";
                sb.Append(pretty ? "[\n" : "[");
                for (var i = 0; i < a.Count; i++)
                {
                    if (i > 0) sb.Append(pretty ? ",\n" : ",");
                    sb.Append(pad);
                    Write(sb, a[i], indent, depth + 1);
                }
                if (pretty) sb.Append('\n').Append(new string(' ', indent * depth));
                sb.Append(']');
                return;
            }

            case JsonValue v:
            {
                if (v.TryGetValue<string>(out var s)) { WriteString(sb, s); return; }
                if (v.TryGetValue<bool>(out var b)) { sb.Append(b ? "true" : "false"); return; }
                /* The element is kept as parsed, so the ORIGINAL token text
                   is available - and must not be used. JavaScript reparses
                   the number and reprints it, so "1.0" in the file on disk
                   comes back out as "1". Copying the token through would
                   preserve it and fail the verify-after-write compare the
                   first time a user's config contained one. */
                if (v.TryGetValue<double>(out var d)) { sb.Append(NumberToString(d)); return; }
                sb.Append(v.ToJsonString());
                return;
            }

            default:
                sb.Append(node.ToJsonString());
                return;
        }
    }

    /// <summary>String(number), by JavaScript's rules.</summary>
    public static string NumberToString(double d)
    {
        /* JSON.stringify writes these as null; String() would say "NaN". */
        if (double.IsNaN(d) || double.IsInfinity(d)) return "null";
        if (d == 0) return 1 / d < 0 ? "0" : "0";   // -0 stringifies as "0"

        var abs = Math.Abs(d);
        /* Below 1e21 and at or above 1e-6, JavaScript uses positional
           notation; outside that range, exponential. */
        if (abs >= 1e-6 && abs < 1e21)
        {
            var text = d.ToString("R", CultureInfo.InvariantCulture);
            if (text.Contains('E', StringComparison.OrdinalIgnoreCase))
            {
                /* .NET chose exponential inside the range where JavaScript
                   would not have. Expand it by moving the point, NOT by
                   reformatting: a fixed-point format caps the significant
                   digits and 123456789012345680000 came back as
                   123456789012346000000 - CI caught it at step 112. The
                   digits of the shortest round-trip form are the right
                   digits; only their position needs changing. */
                text = Expand(text);
            }
            return text;
        }

        /* Exponential: JavaScript writes the mantissa, then "e", then a
           mandatory sign, then the exponent with NO leading zeros. */
        var r = d.ToString("E16", CultureInfo.InvariantCulture);
        var parts = r.Split('E');
        var mantissa = parts[0].TrimEnd('0').TrimEnd('.');
        /* Recover the shortest mantissa that still round-trips. */
        for (var digits = 1; digits <= 17; digits++)
        {
            var candidate = d.ToString("E" + (digits - 1), CultureInfo.InvariantCulture);
            if (double.TryParse(candidate, NumberStyles.Float, CultureInfo.InvariantCulture, out var back) && back == d)
            {
                parts = candidate.Split('E');
                mantissa = parts[0].TrimEnd('0').TrimEnd('.');
                break;
            }
        }
        var exp = int.Parse(parts[1], CultureInfo.InvariantCulture);
        return mantissa + "e" + (exp < 0 ? "-" : "+") + Math.Abs(exp).ToString(CultureInfo.InvariantCulture);
    }

    /// <summary>Turn "1.2345E+20" into "123450000000000000000", digits intact.</summary>
    private static string Expand(string sci)
    {
        var e = sci.IndexOfAny(new[] { 'E', 'e' });
        var mantissa = sci[..e];
        var exp = int.Parse(sci[(e + 1)..], CultureInfo.InvariantCulture);

        var negative = mantissa.StartsWith('-');
        if (negative) mantissa = mantissa[1..];

        var point = mantissa.IndexOf('.');
        var digits = point < 0 ? mantissa : mantissa.Remove(point, 1);
        var pointAt = (point < 0 ? mantissa.Length : point) + exp;

        string outv;
        if (pointAt <= 0) outv = "0." + new string('0', -pointAt) + digits;
        else if (pointAt >= digits.Length) outv = digits + new string('0', pointAt - digits.Length);
        else outv = digits[..pointAt] + "." + digits[pointAt..];

        if (outv.Contains('.')) outv = outv.TrimEnd('0').TrimEnd('.');
        return (negative ? "-" : "") + outv;
    }

    /// <summary>A JSON string literal, escaped the way JavaScript escapes it.</summary>
    public static void WriteString(StringBuilder sb, string s)
    {
        sb.Append('"');
        for (var i = 0; i < s.Length; i++)
        {
            var c = s[i];
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20)
                    {
                        sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    }
                    else if (char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1]))
                    {
                        /* A well-formed pair is written through as the
                           character it is. */
                        sb.Append(c).Append(s[i + 1]);
                        i++;
                    }
                    else if (char.IsSurrogate(c))
                    {
                        /* A lone surrogate cannot be encoded as UTF-8, and
                           since ES2019 JSON.stringify escapes it rather
                           than emitting a replacement character. */
                        sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    }
                    else
                    {
                        /* Everything else goes out as itself - no \uXXXX for
                           Persian, which is what .NET would do by default. */
                        sb.Append(c);
                    }
                    break;
            }
        }
        sb.Append('"');
    }
}
