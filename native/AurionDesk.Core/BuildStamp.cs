using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Aurion.Desk;

/*
 * The port of backend/src/build-stamp.js.
 *
 * The field report this file exists because of is worth repeating: the
 * same build reported three different numbers depending on how the
 * machine got there. The fix was to stop counting locally and to record
 * the number the release itself carries - and to tie the record to the
 * engine-source fingerprint that was on disk when it was made, so a
 * stamp describing software that is no longer here is ignored rather
 * than shown. A wrong number is worse than a modest one.
 *
 * Every "return null" below is that principle: no record, a record that
 * predates the files, or a fingerprint that cannot be read at all, are
 * all "I do not know", and none of them may be dressed up as a number.
 */
public static class BuildStamp
{
    public static string File_ => Path.Combine(Paths.Data, "build-stamp.json");

    /* [0-9], not \d: .NET's \d would accept a date written in Persian
       digits that the JavaScript rejects. */
    private static readonly Regex Day = new(@"\A[0-9]{4}-[0-9]{2}-[0-9]{2}\z", RegexOptions.CultureInvariant);

    public static string Pad2(object? n) => BuildSeq.Pad2(n);

    public static bool IsDay(string? s) => Day.IsMatch(s ?? string.Empty);

    public sealed record Stamp(string Date, string Seq, string Version, string Fingerprint, string At);

    /// <summary>What was last recorded, or null. Never throws.</summary>
    public static Stamp? Read()
    {
        try
        {
            if (JsonNode.Parse(System.IO.File.ReadAllText(File_)) is not JsonObject raw) return null;
            var date = Str(raw["date"]);
            if (!IsDay(date)) return null;
            return new Stamp(date, Pad2(Num(raw["seq"])), Str(raw["version"]),
                             Str(raw["fingerprint"]), Str(raw["at"]));
        }
        catch
        {
            return null;
        }
    }

    private static string Str(JsonNode? n)
    {
        /* String(raw.x || "") - a missing or falsy field is "". */
        if (n is null) return string.Empty;
        if (n is JsonValue v)
        {
            if (v.TryGetValue<string>(out var s)) return s;
            if (v.TryGetValue<bool>(out var b)) return b ? "true" : string.Empty;
            if (v.TryGetValue<double>(out var d)) return d == 0 ? string.Empty
                : (d == Math.Truncate(d) ? ((long)d).ToString(System.Globalization.CultureInfo.InvariantCulture)
                                         : d.ToString("R", System.Globalization.CultureInfo.InvariantCulture));
        }
        return n.ToJsonString();
    }

    private static object? Num(JsonNode? n)
    {
        if (n is JsonValue v)
        {
            if (v.TryGetValue<double>(out var d)) return d;
            if (v.TryGetValue<string>(out var s)) return s;
        }
        return null;
    }

    /// <summary>Remember which build is on this disk.</summary>
    public static Stamp? Record(string? date, object? seq, string? version)
    {
        var d = date ?? string.Empty;
        if (d.Length > 10) d = d[..10];
        if (!IsDay(d)) return null;

        var fingerprint = string.Empty;
        try
        {
            /* The files may have been rewritten a moment ago by the very
               install that is recording this. */
            BuildId.Invalidate();
            fingerprint = BuildId.DiskBuildId();
        }
        catch { fingerprint = string.Empty; }

        var outv = new Stamp(d, Pad2(seq), version ?? string.Empty, fingerprint,
                             DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ",
                                 System.Globalization.CultureInfo.InvariantCulture));
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(File_)!);
            var o = new JsonObject
            {
                ["date"] = outv.Date,
                ["seq"] = outv.Seq,
                ["version"] = outv.Version,
                ["fingerprint"] = outv.Fingerprint,
                ["at"] = outv.At,
            };
            System.IO.File.WriteAllText(File_, o.ToJsonString());
        }
        catch
        {
            /* An unwritable data directory is somebody else's emergency. */
        }
        return outv;
    }

    /// <summary>The recorded stamp, but only if it still describes what is on disk.</summary>
    public static Stamp? Current()
    {
        var saved = Read();
        if (saved is null || saved.Fingerprint.Length == 0) return null;
        var disk = string.Empty;
        try { disk = BuildId.DiskBuildId(); } catch { disk = string.Empty; }
        if (disk.Length == 0 || disk != saved.Fingerprint) return null;
        return saved;
    }

    public static void Reset()
    {
        try { System.IO.File.Delete(File_); } catch { /* nothing to forget */ }
    }
}
