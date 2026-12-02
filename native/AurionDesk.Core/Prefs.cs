using System.Text.Json;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/*
 * What this desk remembers about itself.
 *
 * The browser keeps these in localStorage: the language, the theme,
 * which sound each event plays, how loud, and whether Windows is
 * told as well. They are deliberately NOT engine settings - they
 * belong to the person sitting in front of this machine, not to the
 * account, and two traders sharing one licence should not be able to
 * mute each other.
 *
 * So the native desk keeps them the same way, in a small JSON file
 * beside the data directory rather than in the engine's config. The
 * file is written whole on every change, which is safe because it is
 * a few hundred bytes and because a half-written preferences file is
 * the kind of thing that would stop the window opening.
 *
 * Every read is total: a missing file, a corrupt file and a file
 * written by an older build all produce the defaults rather than an
 * exception. A preference is never worth a crash.
 */
public static class Prefs
{
    /// <summary>The sounds that ship in the source tree, by name.</summary>
    public static readonly string[] Sounds =
    {
        "none", "chime", "ding", "rise", "fall", "alert", "soft",
    };

    private static readonly object Lock = new();
    private static JsonObject? _cache;

    public static string File => Path.Combine(Paths.Data, "desk.prefs.json");

    private static JsonObject Load()
    {
        lock (Lock)
        {
            if (_cache is not null) return _cache;
            try
            {
                var text = System.IO.File.Exists(File)
                    ? System.IO.File.ReadAllText(File)
                    : "{}";
                _cache = JsonNode.Parse(text) as JsonObject ?? new JsonObject();
            }
            catch
            {
                /* Unreadable is the same as absent. The alternative is
                   a window that will not open because of a file that
                   only decides what a notification sounds like. */
                _cache = new JsonObject();
            }

            return _cache;
        }
    }

    private static void Save()
    {
        lock (Lock)
        {
            try
            {
                Directory.CreateDirectory(Paths.Data);
                System.IO.File.WriteAllText(File,
                    (_cache ?? new JsonObject()).ToJsonString(
                        new JsonSerializerOptions { WriteIndented = true }));
            }
            catch (Exception e)
            {
                Desk.LogLine("the desk could not write its preferences: " + e.Message);
            }
        }
    }

    public static string Text(string key, string fallback)
    {
        var value = Load()[key];
        if (value is null) return fallback;
        try
        {
            var raw = value.GetValue<string>();
            return raw.Length > 0 ? raw : fallback;
        }
        catch
        {
            return fallback;
        }
    }

    public static double Figure(string key, double fallback)
    {
        var value = Load()[key];
        if (value is null) return fallback;
        try { return value.GetValue<double>(); }
        catch { return fallback; }
    }

    public static bool Flag(string key, bool fallback)
    {
        var value = Load()[key];
        if (value is null) return fallback;
        try { return value.GetValue<bool>(); }
        catch { return fallback; }
    }

    public static void Set(string key, string value)
    {
        Load()[key] = value;
        Save();
    }

    public static void Set(string key, double value)
    {
        Load()[key] = value;
        Save();
    }

    public static void Set(string key, bool value)
    {
        Load()[key] = value;
        Save();
    }

    /// <summary>
    /// The sound a given event plays, validated against the names
    /// that actually exist.
    ///
    /// A build that renamed a sound would otherwise leave the desk
    /// silent on the one event the trader most wanted to hear, with
    /// nothing on screen to say why.
    /// </summary>
    public static string Sound(string slot, string fallback)
    {
        var name = Text("snd_" + slot, fallback);
        return Array.IndexOf(Sounds, name) >= 0 ? name : fallback;
    }

    /// <summary>For tests, and for a settings page that rewrites the file.</summary>
    public static void Forget()
    {
        lock (Lock) { _cache = null; }
    }
}
