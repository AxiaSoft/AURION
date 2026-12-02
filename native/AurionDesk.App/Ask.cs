using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * "Are you sure?" - once, in one place.
 *
 * Every irreversible control on this desk goes through here: closing
 * the book, arming the kill switch, sending a market order. The web
 * desk confirms all three and the native one has to confirm the same
 * three, or a trader who has learned that flatten asks first will
 * find out on a live account that this window does not.
 *
 * What the web draws (askConfirm in app.js) is a titled card over a
 * dimmed, blurred page: a heading, the question under it, then cancel
 * and the answer, in that order, with the answer in red when the
 * thing cannot be taken back. The window was drawing a bare sentence
 * with two system buttons and no title, no colour and no sense of
 * which of the two was the dangerous one.
 *
 * Two details that are easy to miss and both matter:
 *
 *   - a ContentDialog is NOT a child of the page. It is parented by
 *     the XamlRoot, so it does not inherit the desk's FlowDirection:
 *     a Persian desk was getting a left-to-right dialog with its
 *     buttons on the wrong side. It has to be told.
 *   - the same goes for the theme. The dialog is drawn by the system
 *     template, so without the window's own resources it comes up in
 *     whatever Windows is wearing rather than in the desk's theme.
 */
public static class Ask
{
    /// <summary>
    /// Ask before doing something that cannot be undone.
    /// </summary>
    /// <param name="near">Any element in the window - for its XamlRoot.</param>
    /// <param name="kit">The page's words.</param>
    /// <param name="questionKey">The question, as a language-pack key.</param>
    /// <param name="titleKey">
    /// The heading. The default is the same one askConfirm falls back
    /// to in the browser when a caller gives no title, so the two
    /// desks say the same thing in the same case.
    /// </param>
    /// <param name="danger">
    /// Whether the answer is the destructive one. Red, as .btn.danger
    /// is - the colour is the last thing between a tired trader and a
    /// flattened book.
    /// </param>
    public static async Task<bool> Confirm(FrameworkElement near, PageKit kit, string questionKey,
        string titleKey = "common.ok", bool danger = true)
    {
        var shell = kit.Shell;

        var body = new StackPanel { Spacing = 10, MinWidth = 320, MaxWidth = 420 };
        body.Children.Add(new TextBlock
        {
            Text = kit.Say(questionKey),
            TextWrapping = TextWrapping.Wrap,
            FontSize = 14,
            LineHeight = 23,
            Foreground = shell.Text("Muted"),
        });

        var dialog = new ContentDialog
        {
            /* Without this the dialog has no window to open in and
               throws - a WinUI 3 dialog is parented by XamlRoot, not
               by the element it was created from. */
            XamlRoot = near.XamlRoot,
            Title = kit.Say(titleKey),
            Content = body,
            PrimaryButtonText = kit.Say("common.ok"),
            CloseButtonText = kit.Say("common.cancel"),
            /* The web focuses the answer, so this does too. The
               dialog is already the second deliberate act - the
               first was pressing the control that raised it. */
            DefaultButton = ContentDialogButton.Primary,
            FlowDirection = Typeface.Reading(kit.Lang),
            Background = shell.Text("Bg2"),
            BorderBrush = shell.Text("Line"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(20),
        };

        if (danger)
        {
            /* Not a Style looked up by key: the window has no App.xaml
               to put one in, and a Style built here is one the dialog
               carries with it. */
            var red = new Style(typeof(Button));
            red.Setters.Add(new Setter(Control.BackgroundProperty, shell.Text("Bad")));
            red.Setters.Add(new Setter(Control.ForegroundProperty, shell.Text("Ink")));
            red.Setters.Add(new Setter(Control.BorderBrushProperty, shell.Text("Bad")));
            dialog.PrimaryButtonStyle = red;
        }

        return await dialog.ShowAsync() == ContentDialogResult.Primary;
    }
}
