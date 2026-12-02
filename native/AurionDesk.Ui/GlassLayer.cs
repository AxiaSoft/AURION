using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Hosting;

namespace Aurion.Desk.Ui;

/*
 * Putting the glass behind an element.
 *
 * Glass.cs builds the brush; this is the plumbing that gets it onto the
 * screen behind a piece of interface. XAML has no property for "paint
 * this element's background with a composition brush", so the brush
 * goes on a sprite visual attached beneath the element, and the sprite
 * is kept the same size as the element for as long as it lives.
 *
 * That last part is the whole reason this is a class and not three
 * lines at the call site. A sprite visual does not resize itself: get
 * it wrong and the glass is the size the panel was when the window
 * opened, which looks right until somebody drags the window edge - the
 * kind of bug that reaches a user because it is invisible in a
 * screenshot.
 */
public sealed class GlassLayer : IDisposable
{
    private readonly FrameworkElement _element;
    private readonly SpriteVisual _sprite;
    private bool _gone;

    private GlassLayer(FrameworkElement element, SpriteVisual sprite)
    {
        _element = element;
        _sprite = sprite;
        element.SizeChanged += OnSizeChanged;
        element.Unloaded += OnUnloaded;
    }

    /// <summary>
    /// Frost what is behind <paramref name="element"/> with a named
    /// recipe - "Glass18Sat140" and friends, exactly as the stylesheet
    /// compiled them.
    /// </summary>
    public static GlassLayer Attach(FrameworkElement element, string recipeKey,
        string theme = "dark", string tintToken = "Glass")
    {
        ArgumentNullException.ThrowIfNull(element);

        /* Everything from here on is the composition stack, which is
           the part of the window a machine is entitled to refuse. The
           brush builder already falls back to a flat surface; this
           covers the plumbing around it - getting the element's
           visual, making the sprite, attaching it - because a sprite
           that cannot be created is still only a surface. */
        var visual = ElementCompositionPreview.GetElementVisual(element);
        var compositor = visual.Compositor;

        var sprite = compositor.CreateSpriteVisual();
        sprite.Brush = Glass.ForRecipe(compositor, recipeKey, theme, tintToken);
        sprite.Size = new System.Numerics.Vector2(
            (float)element.ActualWidth, (float)element.ActualHeight);

        ElementCompositionPreview.SetElementChildVisual(element, sprite);
        return new GlassLayer(element, sprite);
    }

    /// <summary>The same, for a surface whose recipe has not been named yet.</summary>
    public static GlassLayer AttachBlur(FrameworkElement element, double blur,
        bool saturated, string theme = "dark", string tintToken = "Glass") =>
        Attach(element, Theme.NearestGlass(blur, saturated).Key, theme, tintToken);

    private void OnSizeChanged(object sender, SizeChangedEventArgs e) =>
        _sprite.Size = new System.Numerics.Vector2(
            (float)e.NewSize.Width, (float)e.NewSize.Height);

    private void OnUnloaded(object sender, RoutedEventArgs e) => Dispose();

    /// <summary>
    /// Take the glass back off. Called when the element leaves the tree:
    /// a blur that nobody can see is still a blur the GPU is being
    /// asked for on every frame.
    /// </summary>
    public void Dispose()
    {
        if (_gone) return;
        _gone = true;
        _element.SizeChanged -= OnSizeChanged;
        _element.Unloaded -= OnUnloaded;
        ElementCompositionPreview.SetElementChildVisual(_element, null);
        _sprite.Brush?.Dispose();
        _sprite.Dispose();
    }
}
