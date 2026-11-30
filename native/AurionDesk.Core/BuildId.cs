using System.Security.Cryptography;
using System.Text;

namespace Aurion.Desk;

/*
 * The port of backend/src/build-id.js.
 *
 * This one fingerprints the engine's source so the desk can tell whether
 * the running Python process is the code that is on the disk. The rule is
 * not an internal convention: engine/aurion/build_id.py computes the same
 * number on the other side of the wire, and the only thing the comparison
 * can say is "equal" or "different". A port that hashes the same files in
 * a different order, or joins them with a different separator, produces a
 * number that is never equal to anything - and the desk would tell every
 * user, forever, that an update is waiting for a restart.
 *
 * So the recipe is copied byte for byte rather than tidied:
 *
 *   for each .py under engine/aurion, by sorted relative POSIX path:
 *       utf8(relative path) . 0x00 . ascii(hex(sha256(contents))) . "\n"
 *   take sha256 of that, hex, first 16 characters
 *
 * Note the inner digest is folded in as its 64 ASCII hex characters, not
 * as its 32 raw bytes. That is what the JavaScript does, and the obvious
 * "improvement" would silently change every fingerprint in the field.
 *
 * "" means "could not be read" and is never a mismatch: not knowing and
 * disagreeing lead to opposite actions, and only one of them is allowed
 * to interrupt a trader.
 */
public static class BuildId
{
    private static readonly HashSet<string> SkipDirs = new(StringComparer.Ordinal)
    {
        "__pycache__", ".pytest_cache", ".mypy_cache", "models",
    };

    private const int CacheMs = 15000;
    private static readonly object Gate = new();
    private static long _cachedAt;
    private static string _cachedValue = string.Empty;

    public static string SourceDir { get; set; } = string.Empty;

    /// <summary>Forget the cached reading - after an install has written files.</summary>
    public static void Invalidate()
    {
        lock (Gate) { _cachedAt = 0; _cachedValue = string.Empty; }
    }

    /// <summary>Every shipped .py under <paramref name="dir"/>, relative and sorted.</summary>
    public static List<string> Sources(string dir)
    {
        var outp = new List<string>();
        Walk(dir, string.Empty, outp);
        /* JavaScript's default Array.prototype.sort compares UTF-16 code
           units. StringComparer.Ordinal is the same comparison; the culture
           -aware default would not be, and would reorder anything with an
           underscore or a dot in it. */
        outp.Sort(StringComparer.Ordinal);
        return outp;
    }

    private static void Walk(string abs, string rel, List<string> outp)
    {
        FileSystemInfo[] entries;
        try { entries = new DirectoryInfo(abs).GetFileSystemInfos(); }
        catch { return; }

        foreach (var e in entries)
        {
            /* readdirSync's Dirent reports a symlink as neither a file nor
               a directory, so the JavaScript walks past it. */
            if (e.LinkTarget is not null) continue;
            var child = rel.Length == 0 ? e.Name : rel + "/" + e.Name;
            if (e is DirectoryInfo)
            {
                if (SkipDirs.Contains(e.Name)) continue;
                Walk(e.FullName, child, outp);
            }
            else if (e is FileInfo && e.Name.EndsWith(".py", StringComparison.Ordinal))
            {
                outp.Add(child);
            }
        }
    }

    /// <summary>The fingerprint of the engine source on disk right now.</summary>
    public static string DiskBuildId(string? root = null)
    {
        var useCache = string.IsNullOrEmpty(root);
        var basePath = useCache ? SourceDir : root!;
        if (string.IsNullOrEmpty(basePath)) return string.Empty;

        if (useCache)
        {
            lock (Gate)
            {
                if (_cachedValue.Length > 0
                    && Environment.TickCount64 - _cachedAt < CacheMs) return _cachedValue;
            }
        }

        try
        {
            var files = Sources(basePath);
            if (files.Count == 0) return string.Empty;

            using var h = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            foreach (var rel in files)
            {
                byte[] blob;
                try { blob = File.ReadAllBytes(Path.Combine(basePath, rel.Replace('/', Path.DirectorySeparatorChar))); }
                catch { continue; }

                h.AppendData(Encoding.UTF8.GetBytes(rel));
                h.AppendData(new byte[] { 0 });
                var inner = Convert.ToHexString(SHA256.HashData(blob)).ToLowerInvariant();
                h.AppendData(Encoding.ASCII.GetBytes(inner));
                h.AppendData(Encoding.UTF8.GetBytes("\n"));
            }

            var outv = Convert.ToHexString(h.GetHashAndReset()).ToLowerInvariant()[..16];
            if (useCache)
            {
                lock (Gate) { _cachedAt = Environment.TickCount64; _cachedValue = outv; }
            }
            return outv;
        }
        catch
        {
            return string.Empty;
        }
    }

    public sealed record Comparison(string Disk, string Running, bool Known, bool Stale);

    /// <summary>Compare what the engine reported with what is on disk.</summary>
    public static Comparison Compare(string? reported)
    {
        var disk = DiskBuildId();
        var running = reported ?? string.Empty;
        var known = disk.Length > 0 && running.Length > 0;
        return new Comparison(disk, running, known, known && disk != running);
    }
}
