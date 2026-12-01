using System.Globalization;
using System.Xml.Linq;

namespace Aurion.Desk;

/*
 * The product's appearance, read by the native side.
 *
 * Stage 4 of docs/NATIVE-MIGRATION.md: the interface is ported too, and
 * the liquid glass has to survive the move. The way it survives is that
 * nobody retypes it. apps/web/css/*.css stays the single source of
 * truth; scripts/gen-native-theme.mjs compiles it into
 * installer/window/Theme/*.xaml; and this reads those files at runtime.
 *
 * So the chain is CSS -> XAML -> here, with a test at the first hop
 * (tests/native-theme.test.js recomputes the conversions independently)
 * and a parity check at the second (the harness compares what the
 * generator computed with what this loads). A shade or a blur radius
 * cannot drift at either hop without something going red.
 *
 * This deliberately does NOT reference WinUI, Win2D or any composition
 * type. It is the numbers - a colour, a blur radius, a saturation
 * factor - and nothing else, which is what lets it live in the
 * portable core and be checked on a Linux runner. Turning a recipe
 * into an actual brush is the window's job.
 */
public static class Theme
{
    /// <summary>One blurred surface recipe: what the CSS backdrop-filter asked for.</summary>
    public readonly record struct GlassRecipe(string Key, double Blur, double? Saturation);

    /// <summary>The two dictionaries, by the names the generator gives them.</summary>
    public const string Dark = "dark";
    public const string Light = "light";

    /// <summary>Where the generated dictionaries live.</summary>
    public static string Dir =>
        Environment.GetEnvironmentVariable("AURION_THEME_DIR") is { Length: > 0 } d
            ? Path.GetFullPath(d)
            : Path.Combine(Paths.Root, "installer", "window", "Theme");

    private static Dictionary<string, GlassRecipe>? _glass;
    private static readonly Dictionary<string, Dictionary<string, uint>> _colours = new();

    /// <summary>Drop everything that was read, so a test can point this somewhere else.</summary>
    public static void Reset()
    {
        _glass = null;
        _colours.Clear();
    }

    /* ---- the glass ---------------------------------------------------- */

    /// <summary>
    /// Every blurred surface recipe in the product, by key.
    ///
    /// The keys are the generator's: Glass18Sat140 is an eighteen pixel
    /// blur at 140% saturation, Glass12 is twelve pixels with no
    /// saturate() at all. Saturation is null rather than 1.0 when the
    /// CSS has none, because "no saturation stage in the chain" and "a
    /// saturation stage that happens to be a no-op" are different
    /// amounts of work on every frame.
    /// </summary>
    public static IReadOnlyDictionary<string, GlassRecipe> Glass => _glass ??= ReadGlass();

    /// <summary>The base every tier is a ratio of. 18px, unless the sheet moves.</summary>
    public static double BaseBlur =>
        Doubles(Path.Combine(Dir, "Glass.xaml")).TryGetValue("GlassBaseBlur", out var v) ? v : 18;

    private static Dictionary<string, GlassRecipe> ReadGlass()
    {
        var numbers = Doubles(Path.Combine(Dir, "Glass.xaml"));
        var found = new Dictionary<string, GlassRecipe>(StringComparer.Ordinal);
        foreach (var (key, blur) in numbers)
        {
            if (!key.EndsWith("Blur", StringComparison.Ordinal)) continue;
            var name = key[..^"Blur".Length];
            if (name is "GlassBase") continue;
            double? sat = numbers.TryGetValue(name + "Saturation", out var s) ? s : null;
            found[name] = new GlassRecipe(name, blur, sat);
        }
        return found;
    }

    /// <summary>
    /// The nearest recipe to a blur radius, for a surface whose number
    /// has not been given a name yet. Nearest rather than exact: a
    /// caller asking for 17 wants the 18px tier, not an exception, and
    /// inventing a nineteenth recipe at runtime is exactly the drift
    /// this whole arrangement exists to prevent.
    /// </summary>
    public static GlassRecipe NearestGlass(double blur, bool saturated = false)
    {
        GlassRecipe best = default;
        var bestGap = double.MaxValue;
        foreach (var r in Glass.Values)
        {
            if (saturated != r.Saturation.HasValue) continue;
            var gap = Math.Abs(r.Blur - blur);
            if (gap < bestGap) { bestGap = gap; best = r; }
        }
        if (bestGap is double.MaxValue)
            throw new InvalidOperationException("no glass recipes were loaded from " + Dir);
        return best;
    }

    /* ---- the colours --------------------------------------------------- */

    /// <summary>
    /// A theme token as 0xAARRGGBB. "dark" and "light" are the two
    /// dictionaries; an unknown key is an exception rather than a
    /// default, because a window that silently paints a missing token
    /// black looks like a design decision.
    /// </summary>
    public static uint Colour(string theme, string key)
    {
        var table = Colours(theme);
        if (!table.TryGetValue(key, out var argb))
            throw new KeyNotFoundException($"no {theme} theme colour called {key}");
        return argb;
    }

    /// <summary>Every colour of one theme, by key, as 0xAARRGGBB.</summary>
    public static IReadOnlyDictionary<string, uint> Colours(string theme)
    {
        if (_colours.TryGetValue(theme, out var have)) return have;

        var file = theme.Equals("light", StringComparison.OrdinalIgnoreCase)
            ? "Tokens.Light.xaml"
            : "Tokens.Dark.xaml";
        var table = new Dictionary<string, uint>(StringComparer.Ordinal);
        foreach (var el in Elements(Path.Combine(Dir, file), "Color"))
        {
            var key = KeyOf(el);
            if (key is null || !key.EndsWith("Color", StringComparison.Ordinal)) continue;
            var text = (el.Value ?? "").Trim().TrimStart('#');
            if (text.Length != 8) continue;
            if (!uint.TryParse(text, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var argb))
                continue;
            table[key[..^"Color".Length]] = argb;
        }
        _colours[theme] = table;
        return table;
    }

    /// <summary>
    /// A metric - a radius, a control height, the nav width - in
    /// device-independent pixels.
    ///
    /// Unlike a colour this takes a fallback, because a missing length
    /// has a sane answer and a missing colour does not: a panel with
    /// slightly the wrong corner radius is a panel, a panel painted
    /// transparent black is a hole.
    /// </summary>
    public static double Metric(string theme, string key, double fallback)
    {
        var file = theme.Equals(Light, StringComparison.OrdinalIgnoreCase)
            ? "Tokens.Light.xaml"
            : "Tokens.Dark.xaml";
        return Doubles(Path.Combine(Dir, file)).TryGetValue(key, out var v) ? v : fallback;
    }

    /* ---- reading the dictionaries -------------------------------------- */

    private static Dictionary<string, double> Doubles(string file)
    {
        var found = new Dictionary<string, double>(StringComparer.Ordinal);
        foreach (var el in Elements(file, "Double"))
        {
            var key = KeyOf(el);
            if (key is null) continue;
            if (double.TryParse((el.Value ?? "").Trim(), NumberStyles.Float,
                CultureInfo.InvariantCulture, out var n))
            {
                found[key] = n;
            }
        }
        return found;
    }

    private static IEnumerable<XElement> Elements(string file, string localName)
    {
        if (!File.Exists(file)) return Array.Empty<XElement>();
        XDocument doc;
        try { doc = XDocument.Load(file); }
        catch { return Array.Empty<XElement>(); }
        return doc.Descendants().Where(e => e.Name.LocalName == localName);
    }

    private static string? KeyOf(XElement el) =>
        el.Attributes().FirstOrDefault(a => a.Name.LocalName == "Key")?.Value;
}
