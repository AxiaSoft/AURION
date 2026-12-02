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

    /// <summary>The product's own theme, the one a new desk opens in.</summary>
    public const string DefaultSkin = "glass";

    /// <summary>
    /// One theme, as the web desk describes it: a palette (in its own
    /// pair of dictionaries), six material numbers, the accent it
    /// nominates, and the picture it is read against.
    /// </summary>
    public readonly record struct Skin(
        string Id,
        double Surface,
        double Border,
        double Blur,
        double Radius,
        double Shadow,
        double Motion,
        string Accent,
        string BgDark,
        string BgLight)
    {
        /// <summary>The wallpaper for one mode, relative to the install root.</summary>
        public string Wallpaper(string theme) =>
            theme.Equals(Light, StringComparison.OrdinalIgnoreCase) ? BgLight : BgDark;
    }

    private static Dictionary<string, Skin>? _skins;

    /// <summary>
    /// Every theme the desk offers, in the order the web gallery
    /// lists them.
    ///
    /// Read from the generated Skins.xaml rather than declared here:
    /// a theme is a thing a designer adds to the stylesheet, and the
    /// window having its own copy of the list is how the two stop
    /// agreeing.
    /// </summary>
    public static IReadOnlyList<Skin> Skins => Table().Values.ToList();

    /// <summary>One theme by id, or the product's own when the name is unknown.</summary>
    public static Skin SkinOf(string id)
    {
        var table = Table();
        if (table.TryGetValue(id, out var found)) return found;
        return table.TryGetValue(DefaultSkin, out var fallback) ? fallback : default;
    }

    private static Dictionary<string, Skin> Table()
    {
        if (_skins is not null) return _skins;

        var file = Path.Combine(Dir, "Skins.xaml");
        var numbers = Doubles(file);
        var words = Strings(file);
        var order = words.TryGetValue("SkinList", out var list) ? list : "";

        var found = new Dictionary<string, Skin>(StringComparer.Ordinal);
        foreach (var id in order.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            var name = char.ToUpperInvariant(id[0]) + id[1..];
            double Knob(string knob) => numbers.TryGetValue(name + knob, out var v) ? v : 0;
            string Word(string key) => words.TryGetValue(name + key, out var v) ? v : "";

            found[id] = new Skin(
                id,
                Knob("Surface"),
                Knob("Border"),
                Knob("Blur"),
                Knob("Radius"),
                Knob("Shadow"),
                Knob("Motion"),
                Word("Accent"),
                Word("BgDark"),
                Word("BgLight"));
        }

        return _skins = found;
    }

    /// <summary>
    /// The dictionary a theme name resolves to.
    ///
    /// A theme name is "skin-mode" - "ocean-light" - and the two
    /// bare words are the product's own palette, which is what every
    /// caller written before the gallery existed passes.
    /// </summary>
    private static string FileFor(string theme)
    {
        var name = theme ?? "";
        var cut = name.LastIndexOf('-');
        var skin = cut > 0 ? name[..cut] : "";
        var mode = cut > 0 ? name[(cut + 1)..] : name;
        var light = mode.Equals(Light, StringComparison.OrdinalIgnoreCase);

        if (skin.Length == 0 || skin.Equals(DefaultSkin, StringComparison.OrdinalIgnoreCase))
        {
            return light ? "Tokens.Light.xaml" : "Tokens.Dark.xaml";
        }

        var title = char.ToUpperInvariant(skin[0]) + skin[1..].ToLowerInvariant();
        var wanted = Path.Combine(Dir, $"Tokens.{title}.{(light ? "Light" : "Dark")}.xaml");
        /* A theme named in a preferences file that this build does
           not ship is not a crash: it is the product's own palette,
           which is what the browser falls back to as well. */
        return File.Exists(wanted)
            ? Path.GetFileName(wanted)
            : light ? "Tokens.Light.xaml" : "Tokens.Dark.xaml";
    }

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
        _skins = null;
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

        var file = FileFor(theme);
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
        return Doubles(Path.Combine(Dir, FileFor(theme))).TryGetValue(key, out var v) ? v : fallback;
    }

    /* ---- reading the dictionaries -------------------------------------- */

    /// <summary>The sys:String entries of one dictionary, by key.</summary>
    private static Dictionary<string, string> Strings(string file)
    {
        var found = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var el in Elements(file, "String"))
        {
            var key = KeyOf(el);
            if (key is null) continue;
            found[key] = (el.Value ?? "").Trim();
        }
        return found;
    }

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
