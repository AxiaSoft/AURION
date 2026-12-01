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

        var root = new Grid
        {
            Padding = new Thickness(24),
            RowSpacing = 16,
        };
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var heading = new TextBlock
        {
            Text = "AURION",
            FontSize = 22,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = Brush(theme, "Ink"),
        };
        Grid.SetRow(heading, 0);
        root.Children.Add(heading);

        /* One panel, wearing the standard panel recipe - the same
           eighteen pixel blur at 140% saturation the desk's own
           .panel surfaces wear. */
        var panel = new Border
        {
            CornerRadius = new CornerRadius(Theme.Metric(theme, "R", 14)),
            BorderThickness = new Thickness(1),
            BorderBrush = Brush(theme, "Line"),
            Padding = new Thickness(18),
            Child = new TextBlock
            {
                Text = Status(),
                Foreground = Brush(theme, "Muted"),
                TextWrapping = TextWrapping.Wrap,
            },
        };
        Grid.SetRow(panel, 1);
        root.Children.Add(panel);

        /* Attached once the panel has a size: a sprite visual sized
           zero stays invisible however good the brush is. */
        panel.Loaded += (_, _) => GlassLayer.Attach(panel, "Glass18Sat140", theme);

        root.Background = Brush(theme, "Bg2");
        _window.Content = root;
        _window.Activate();
    }

    private string Status()
    {
        var (host, port) = Desk.Address();
        return _desk is null
            ? "The desk did not start. Nothing is being served, and the log in "
              + "data/logs/desk.log says why."
            : $"The desk is serving on {host}:{port}, in this process - "
              + "no second program to start, and no port to lose a race for.";
    }

    private static SolidColorBrush Brush(string theme, string token) =>
        new(Glass.ToColor(Theme.Colour(theme, token)));
}
