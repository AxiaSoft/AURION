using Aurion.Desk.Ui;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Aurion.Desk.App;

/*
 * The window.
 *
 * Deliberately small for now: a frame with the product's own backdrop
 * and one glass panel on it, built from the generated theme. It is the
 * first thing in the native port that a person can look at, and its
 * job is to prove the whole chain end to end - stylesheet, generator,
 * dictionary, loader, composition - on a real screen, before any view
 * is ported onto it.
 *
 * Everything visible here reads its appearance from Theme. There is no
 * colour literal in this file on purpose: the moment one appears, the
 * native window has started drifting away from the desk, and nothing
 * in CI can see that happen.
 */
public sealed class AurionApp : Application
{
    /* Kept, not used for display: Boot()'s answer is how this window
       knows the desk is its own rather than one it stood down for. */
    private readonly object? _desk;
    private Window? _window;

    public AurionApp(object? desk)
    {
        _desk = desk;
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        var theme = Theme.Dark;

        _window = new Window
        {
            Title = "AURION",
            /* Acrylic, not mica. Mica samples the desktop wallpaper
               once and is deliberately flat; acrylic samples what is
               actually behind the window, which is what makes a panel
               over a moving chart read as glass rather than as a
               painted rectangle. */
            SystemBackdrop = new DesktopAcrylicBackdrop(),
        };

        /* The title bar is part of the glass, not a strip of chrome
           sitting above it. */
        _window.ExtendsContentIntoTitleBar = true;

        if (_desk is null)
        {
            Desk.LogLine("the window is opening without a desk behind it - "
                + "every view will report what it cannot reach");
        }

        var lang = Language();
        var shell = new Shell(theme, lang);

        /* The page drives the light in the bar: there is one poll, and
           everything that shows the engine's state reads the same
           answer from it. Two pollers would eventually disagree, and
           the one on screen would be whichever answered last. */
        var page = new CommandPage(shell, lang);
        page.EngineStateChanged += shell.SetEngineState;
        page.ReadSupport();

        var root = shell.Build(page.Build());

        /* Under the acrylic, not instead of it: the backdrop is what
           the glass has to frost, and a fully opaque root would leave
           every recipe in this window blurring a flat colour. */
        root.Background = Brush(theme, "Bg");
        _window.Content = root;
        _window.Activate();
    }

    /// <summary>
    /// Which language the window speaks. The desk's own detection,
    /// given what Windows reports - the same rule the browser path
    /// runs, so a trader does not get one language in the window and
    /// another in the desk.
    /// </summary>
    private static string Language() =>
        I18n.Detect(null, null, System.Globalization.CultureInfo.CurrentUICulture.Name);

    private static SolidColorBrush Brush(string theme, string token) =>
        new(Glass.ToColor(Theme.Colour(theme, token)));
}
