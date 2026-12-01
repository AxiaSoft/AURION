using Microsoft.UI.Xaml;

namespace Aurion.Desk.App;

/*
 * One view of the desk.
 *
 * The contract is deliberately thin: a key for the title and a way to
 * produce the element. Pages do not know about the rail, the bar, or
 * each other - the Shell owns all three - and nothing here hands a
 * page a chance to decide what the window looks like around it.
 *
 * Lifetime is the element's, not the page's: every view starts its
 * timers and sockets on Loaded and stops them on Unloaded, so a page
 * the trader has navigated away from is not still polling. That rule
 * lives in the pages rather than in this interface because WinUI
 * already provides the two events, and a second lifecycle of our own
 * invention would only be a thing to forget to call.
 */
public interface IPage
{
    /// <summary>The i18n key for what the top bar should say.</summary>
    string TitleKey { get; }

    /// <summary>Build the view. Called once, when the page is opened.</summary>
    UIElement Build();
}
