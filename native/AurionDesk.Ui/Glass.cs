using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Effects;
using Microsoft.UI.Composition;
using Windows.Graphics.Effects;
using Windows.UI;

namespace Aurion.Desk.Ui;

/*
 * A recipe, turned into something Windows can paint.
 *
 * The desk's glass is a CSS backdrop-filter: blur what is behind this
 * surface, push its saturation up a little so colour survives the blur,
 * and lay a translucent tint over the result. Windows has all three,
 * but not as one property - they are a composition effect graph, built
 * once per recipe and reused.
 *
 * The graph, in the order the pixels travel:
 *
 *     backdrop  ->  gaussian blur  ->  saturation  ->  over a tint
 *
 * which is the same order the browser applies them in, and the order
 * matters: saturating after the blur is not the same picture as
 * saturating before it, and tinting before the blur would smear the
 * tint instead of laying it on top.
 *
 * Every number in here comes from Theme, which read it out of the
 * dictionary the stylesheet compiled. Nothing in this file invents an
 * appearance - if a blur radius looks wrong, the answer is in the CSS.
 */
public static class Glass
{
    /// <summary>The parameter the backdrop is bound to inside the graph.</summary>
    private const string Backdrop = "backdrop";

    /// <summary>
    /// Where to say that the glass could not be made. The host fills
    /// this in; the library has no opinion about where a log lives.
    /// </summary>
    public static Action<string>? Note;

    /// <summary>
    /// True once an effect graph has failed to build on this machine.
    ///
    /// Composing the graph needs Win2D's effect descriptions and a
    /// device that will take them. Where that is not true - an old
    /// driver, a remote session, a stripped deployment - every
    /// surface in the product would otherwise throw as it is painted.
    /// One flat surface is a worse desk; no desk at all is not a desk.
    /// </summary>
    public static bool Unavailable { get; private set; }

    /// <summary>
    /// A brush for one named recipe - "Glass18Sat140" and friends.
    ///
    /// The tint is a theme token, not an argument with a default: the
    /// whole point of the arrangement is that a surface cannot quietly
    /// acquire a colour of its own.
    /// </summary>
    public static CompositionBrush ForRecipe(
        Compositor compositor, string recipeKey, string theme = "dark", string tintToken = "Glass")
    {
        if (!Theme.Glass.TryGetValue(recipeKey, out var recipe))
        {
            throw new KeyNotFoundException(
                $"no glass recipe called {recipeKey} - the stylesheet does not ask for one");
        }
        return Build(compositor, recipe, Tint(theme, tintToken));
    }

    /// <summary>
    /// The closest recipe to a blur radius. For a surface being ported
    /// whose CSS has not been traced back yet: it lands on a real tier
    /// instead of inventing a nineteenth one.
    /// </summary>
    public static CompositionBrush ForBlur(
        Compositor compositor, double blur, bool saturated,
        string theme = "dark", string tintToken = "Glass") =>
        Build(compositor, Theme.NearestGlass(blur, saturated), Tint(theme, tintToken));

    /// <summary>A theme token as a composition colour.</summary>
    public static Color Tint(string theme, string token) => ToColor(Theme.Colour(theme, token));

    /// <summary>0xAARRGGBB - the form the generated dictionaries are written in.</summary>
    public static Color ToColor(uint argb) => Color.FromArgb(
        (byte)((argb >> 24) & 0xFF),
        (byte)((argb >> 16) & 0xFF),
        (byte)((argb >> 8) & 0xFF),
        (byte)(argb & 0xFF));

    /// <summary>
    /// The chain itself.
    ///
    /// The saturation stage is absent, not neutral, when the CSS has no
    /// saturate(): a no-op stage still costs a full-surface pass every
    /// frame, and these surfaces sit over a moving chart.
    /// </summary>
    public static CompositionBrush Build(Compositor compositor, Theme.GlassRecipe recipe, Color tint)
    {
        IGraphicsEffectSource chain = new GaussianBlurEffect
        {
            Name = "blur",
            BlurAmount = (float)recipe.Blur,
            /* Hard, not soft: a soft border samples transparent black
               from beyond the surface and leaves a pale halo around
               every panel edge. */
            BorderMode = EffectBorderMode.Hard,
            Optimization = EffectOptimization.Speed,
            Source = new CompositionEffectSourceParameter(Backdrop),
        };

        if (recipe.Saturation is double saturation)
        {
            chain = new SaturationEffect
            {
                Name = "saturation",
                Saturation = (float)saturation,
                Source = chain,
            };
        }

        var composite = new CompositeEffect
        {
            Mode = CanvasComposite.SourceOver,
            Sources = { chain, new ColorSourceEffect { Name = "tint", Color = tint } },
        };

        if (Unavailable) return compositor.CreateColorBrush(Opaque(tint));

        try
        {
            using var factory = compositor.CreateEffectFactory(composite);
            var brush = factory.CreateBrush();
            brush.SetSourceParameter(Backdrop, compositor.CreateBackdropBrush());
            return brush;
        }
        catch (Exception e)
        {
            /* Said once, and then the product is plain for the rest of
               the session rather than throwing at every panel. */
            Unavailable = true;
            Note?.Invoke($"the glass cannot be composed on this machine, so the surfaces are "
                + $"plain: 0x{e.HResult:X8} {e.GetType().Name}: {e.Message}");
            return compositor.CreateColorBrush(Opaque(tint));
        }
    }

    /// <summary>
    /// What to paint instead when the glass is switched off.
    ///
    /// The stylesheets do not set the blur to zero for the fast
    /// performance mode and for reduced-transparency - they remove the
    /// backdrop-filter outright and leave an opaque surface, because a
    /// translucent panel with nothing frosting what is behind it is
    /// unreadable rather than merely plain. The native side honours
    /// that by not composing the chain at all.
    /// </summary>
    public static CompositionBrush Flat(Compositor compositor, string theme = "dark",
        string token = "S1") =>
        compositor.CreateColorBrush(Opaque(Tint(theme, token)));

    private static Color Opaque(Color c) => Color.FromArgb(255, c.R, c.G, c.B);
}
