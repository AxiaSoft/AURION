using System.Text;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/// <summary>
/// The language packs, and the lookup that falls back to English.
///
/// The cache here is the interesting part, and it is interesting
/// because of a bug the JavaScript already carries a note about: a desk
/// that had just been updated showed an English label in the middle of
/// a Persian page. The pack on disk had the string; the cache was
/// holding the copy read when the server started, before the update
/// replaced the file. Every new string an update shipped stayed
/// invisible until somebody restarted the server, and nothing said so.
///
/// So "once" means "once per version of the file", not "once per
/// process": the file's own mtime and size decide, which means a file
/// replaced by an update, by the recovery script, or by hand all
/// invalidate alike.
/// </summary>
public static class I18n
{
    private static readonly string[] Supported = { "en", "fa", "ar" };

    private sealed class Held
    {
        public string At = "";
        public JsonNode? Pack;
    }

    private static readonly Dictionary<string, Held> Cache = new(StringComparer.Ordinal);

    /// <summary>Forget everything. For tests; the desk never calls it.</summary>
    public static void Reset() => Cache.Clear();

    private static string Stamp(string file)
    {
        try
        {
            var info = new FileInfo(file);
            if (!info.Exists) return "";
            /* Whatever this string is, it only has to CHANGE when the
               file does - it is never compared across processes, never
               stored, and never shown. The JavaScript spells it
               `${mtimeMs}:${size}`; matching that text exactly would
               mean matching Node's millisecond rounding, which is not
               what the behaviour depends on. The harness checks the
               behaviour - replace the file, get the new strings - and
               not the stamp. */
            return info.LastWriteTimeUtc.Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture)
                   + ":" + info.Length.ToString(System.Globalization.CultureInfo.InvariantCulture);
        }
        catch
        {
            return "";
        }
    }

    /// <summary>The pack for a language, or English for anything unrecognised.</summary>
    public static JsonNode? Pack(string? lang)
    {
        var code = lang is not null && Array.IndexOf(Supported, lang) >= 0 ? lang : "en";
        var file = Path.Combine(Paths.Lang, code + ".json");
        var at = Stamp(file);

        if (Cache.TryGetValue(code, out var held) && held.At == at) return held.Pack;

        try
        {
            var text = File.ReadAllText(file, new UTF8Encoding(false));
            Cache[code] = new Held { At = at, Pack = System.Text.Json.Nodes.JsonNode.Parse(text) };
        }
        catch
        {
            /* A pack that cannot be read right now - mid-copy, say -
               must not take the desk down with it. The copy already
               held is older than the disk, but it is a pack; nothing is
               not. */
            if (held is not null) return held.Pack;
            throw;
        }
        return Cache[code].Pack;
    }

    /// <summary>
    /// Look up a dotted key, substituting <c>{name}</c> placeholders.
    /// A key the chosen language does not have is looked up again in
    /// English from the top; a key English does not have either comes
    /// back as the key itself, which is ugly on screen and therefore
    /// gets reported.
    /// </summary>
    public static string T(string? lang, string dotted, IEnumerable<KeyValuePair<string, string>>? vars = null)
    {
        var parts = dotted.Split('.');

        /* A JSON null and an absent key are the SAME THING to
           System.Text.Json - both come back as a null JsonNode - and
           they are not the same thing to JavaScript. A pack holding
           {"nul": null} resolves: "nul" in node is true, the walk
           finishes, and String(null) is "null". An absent key does not
           resolve and falls back to English. Collapsing the two printed
           "undefined" where the JavaScript printed "null". CI, step 19.

           So the walk reports whether it ARRIVED, separately from what
           it arrived at. */
        if (!Walk(Pack(lang), parts, out var node))
        {
            /* Not "carry on in English from here" - start again from the
               top of the English pack with the WHOLE key. A
               half-resolved path from one pack cannot be completed in
               another. */
            if (!Walk(Pack("en"), parts, out node)) return dotted;
        }

        var text = JsString(node);
        if (vars is not null)
        {
            foreach (var kv in vars) text = JsReplaceAll(text, "{" + kv.Key + "}", kv.Value);
        }
        return text;
    }

    /// <summary>
    /// replaceAll, as JavaScript means it - INCLUDING the dollar
    /// escapes in the replacement.
    ///
    /// This is the trap. String.prototype.replaceAll with a plain
    /// STRING pattern still interprets $ sequences in the replacement:
    ///
    ///     "Hello {name}".replaceAll("{name}", "$&")  -> "Hello {name}"
    ///     "Hello {name}".replaceAll("{name}", "$'")  -> "Hello "
    ///     "Hello {name}".replaceAll("{name}", "$$")  -> "Hello $"
    ///
    /// .NET's string.Replace is literal, so a label rendered with a
    /// value containing "$&amp;" or "$'" came out differently on the two
    /// sides. CI, step 255. These values are not hypothetical - they
    /// are whatever ends up in a substitution, which includes names and
    /// symbols that came from a user.
    ///
    /// $n and $&lt;name&gt; are left alone, because a string pattern has no
    /// capture groups and JavaScript leaves them alone too.
    /// </summary>
    private static string JsReplaceAll(string text, string find, string replacement)
    {
        if (find.Length == 0) return text;
        var sb = new StringBuilder();
        var at = 0;
        while (true)
        {
            var hit = text.IndexOf(find, at, StringComparison.Ordinal);
            if (hit < 0) { sb.Append(text, at, text.Length - at); break; }
            sb.Append(text, at, hit - at);
            AppendExpanded(sb, replacement, text, hit, find.Length);
            at = hit + find.Length;
        }
        return sb.ToString();
    }

    private static void AppendExpanded(StringBuilder sb, string replacement, string whole, int at, int len)
    {
        for (var i = 0; i < replacement.Length; i++)
        {
            if (replacement[i] != '$' || i + 1 >= replacement.Length) { sb.Append(replacement[i]); continue; }
            var next = replacement[i + 1];
            switch (next)
            {
                case '$': sb.Append('$'); i++; break;
                case '&': sb.Append(whole, at, len); i++; break;
                case '`': sb.Append(whole, 0, at); i++; break;
                case '\'': sb.Append(whole, at + len, whole.Length - at - len); i++; break;
                default: sb.Append('$'); break;   // $1, $<x>: left as written
            }
        }
    }

    /// <summary>
    /// Walk a dotted path. Returns whether every step was a key that
    /// EXISTS, which is not the same question as whether the value is
    /// null.
    /// </summary>
    private static bool Walk(JsonNode? from, string[] parts, out JsonNode? node)
    {
        node = from;
        foreach (var part in parts)
        {
            if (node is not JsonObject obj || !obj.ContainsKey(part))
            {
                node = null;
                return false;
            }
            node = obj[part];
        }
        return true;
    }

    /// <summary>
    /// String(x), as JavaScript means it. A key that resolves to an
    /// object gives "[object Object]" on screen rather than throwing,
    /// and a missing one gives "undefined" - both are what the
    /// JavaScript puts there, and both are visible enough to be
    /// reported by whoever sees them.
    /// </summary>
    private static string JsString(JsonNode? node)
    {
        /* Reached only for a key that exists. String(null) is "null";
           "undefined" is what an ABSENT key gives, and an absent key
           never gets here - Walk returns false for it. */
        if (node is null) return "null";
        if (node is JsonObject) return "[object Object]";
        if (node is JsonArray arr) return string.Join(",", arr.Select(JsString2));

        var v = (JsonValue)node;
        /* Numbers go through the JavaScript spelling - String(1e21) is
           "1e+21", not "1E+21" and not "1000000000000000000000". The
           same routine that keeps config.js able to save a Persian
           user's settings. */
        if (v.TryGetValue<bool>(out var b)) return b ? "true" : "false";
        if (v.TryGetValue<string>(out var str)) return str;
        if (v.TryGetValue<double>(out var d)) return JsJson.NumberToString(d);
        return v.ToJsonString();
    }

    private static string JsString2(JsonNode? node) =>
        node is null ? "" : JsString(node);   // Array.join renders null as empty

    /// <summary>
    /// Which language to answer in: an explicit query parameter wins,
    /// then the signed-in user's own setting, then the browser's
    /// Accept-Language, then English.
    /// </summary>
    public static string Detect(string? queryLang, string? userLanguage, string? acceptLanguage)
    {
        if (queryLang is not null && Array.IndexOf(Supported, queryLang) >= 0) return queryLang;
        if (userLanguage is not null && Array.IndexOf(Supported, userLanguage) >= 0) return userLanguage;

        var al = (acceptLanguage ?? "").ToLowerInvariant();
        /* startsWith OR contains("fa-"), which is deliberately loose:
           "en-GB,fa-IR;q=0.9" is a Persian speaker who has their
           browser in English, and they get Persian. Note the order -
           Persian is tested before Arabic, so a header naming both
           answers Persian. */
        if (al.StartsWith("fa", StringComparison.Ordinal) || al.Contains("fa-", StringComparison.Ordinal)) return "fa";
        if (al.StartsWith("ar", StringComparison.Ordinal) || al.Contains("ar-", StringComparison.Ordinal)) return "ar";
        return "en";
    }
}
