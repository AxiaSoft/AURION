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
 * The dialog is deliberately plain: the question, Yes, Cancel, and
 * Cancel is the default. A dialog whose dangerous answer is focused
 * turns a stray Enter into an order.
 */
public static class Ask
{
    public static async Task<bool> Confirm(FrameworkElement near, PageKit kit, string questionKey)
    {
        var dialog = new ContentDialog
        {
            /* Without this the dialog has no window to open in and
               throws - a WinUI 3 dialog is parented by XamlRoot, not
               by the element it was created from. */
            XamlRoot = near.XamlRoot,
            Content = new TextBlock
            {
                Text = kit.Say(questionKey),
                TextWrapping = TextWrapping.Wrap,
            },
            PrimaryButtonText = kit.Say("common.yes"),
            CloseButtonText = kit.Say("common.cancel"),
            DefaultButton = ContentDialogButton.Close,
        };

        return await dialog.ShowAsync() == ContentDialogResult.Primary;
    }
}
