using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * How wide a field is allowed to get.
 *
 * A XAML TextBox in a horizontal StackPanel is given infinite width
 * to measure in, so it grows with whatever is typed into it: paste a
 * long broker path or a licence key and the field walks straight out
 * through the side of its card. The browser never has this problem
 * because every .field input in the stylesheet is width:100% of a
 * block that is already bounded.
 *
 * There is no "bound to the parent" in a horizontal stack, so the
 * window states the bound: a ceiling that no field may exceed, and
 * stretch so a field in a bounded parent still fills it. Both are
 * implicit styles, keyed by type, so a page that adds a field
 * tomorrow gets the rule without having to know about it.
 */
public static class Fields
{
    /// <summary>The widest a single field may be drawn.</summary>
    private const double Ceiling = 360;

    public static void Apply(ResourceDictionary into)
    {
        Bound<TextBox>(into);
        Bound<PasswordBox>(into);
        Bound<ComboBox>(into);
        Bound<AutoSuggestBox>(into);
    }

    private static void Bound<T>(ResourceDictionary into) where T : Control
    {
        var style = new Style(typeof(T));
        style.Setters.Add(new Setter(FrameworkElement.MaxWidthProperty, Ceiling));
        style.Setters.Add(new Setter(
            FrameworkElement.HorizontalAlignmentProperty, HorizontalAlignment.Stretch));
        into[typeof(T)] = style;
    }
}
