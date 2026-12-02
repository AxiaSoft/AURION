using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * One risk figure against the limit it is a fraction of.
 *
 * The page used to print "3.10%" with "of 5.00% allowed" underneath
 * in small grey type, and argued in a comment that a bar would be the
 * one chart on the page with no axis. That argument was wrong about
 * what the bar is for. It is not a chart, it is a fuel gauge: the
 * question a trader asks of a drawdown figure is not "what is it" but
 * "how much room is left", and a number cannot answer that at a
 * glance while a filled bar can. The web desk draws it (.ccx-risk-bar)
 * and so does this.
 *
 * It turns amber at three quarters and red at the limit - before it is
 * too late to do anything about it, not at the moment it is.
 */
public sealed class Gauge
{
    private readonly Shell _shell;
    private readonly TextBlock _value = new();
    private readonly TextBlock _foot = new();
    private readonly Grid _track = new();
    private readonly Border _fill = new();
    private readonly ColumnDefinition _used = new();
    private readonly ColumnDefinition _left = new();
    private readonly bool _signed;

    public Gauge(Shell shell, string name, bool signed)
    {
        _shell = shell;
        _signed = signed;

        _value.FontSize = 24;
        _value.FontFamily = PageKit.Mono;
        _value.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        _value.Foreground = shell.Text("Ink");
        _value.Text = PageKit.Dash;

        _foot.FontSize = 11;
        _foot.TextWrapping = TextWrapping.Wrap;
        _foot.Foreground = shell.Text("Faint");
        _foot.Margin = new Thickness(0, 5, 0, 0);

        /* The fill is a column of the track, not a width in pixels:
           the bar has to be right at every window size, and a width
           set once from a measurement taken at build time is right
           at exactly one of them. */
        _used.Width = new GridLength(0, GridUnitType.Star);
        _left.Width = new GridLength(1, GridUnitType.Star);
        _track.ColumnDefinitions.Add(_used);
        _track.ColumnDefinitions.Add(_left);
        _track.Height = 10;
        _track.CornerRadius = new CornerRadius(999);
        _track.Background = shell.Text("Glass2");
        _track.Margin = new Thickness(0, 10, 0, 0);

        _fill.CornerRadius = new CornerRadius(999);
        _fill.Background = shell.Text("Accent");
        Grid.SetColumn(_fill, 0);
        _track.Children.Add(_fill);

        Root = new StackPanel
        {
            Spacing = 0,
            Children =
            {
                new TextBlock
                {
                    Text = name,
                    FontSize = 12,
                    Foreground = shell.Text("Muted"),
                    TextWrapping = TextWrapping.Wrap,
                    Margin = new Thickness(0, 0, 0, 2),
                },
                _value,
                _track,
                _foot,
            },
        };
    }

    /// <summary>The element to put on the page.</summary>
    public StackPanel Root { get; }

    /// <summary>Beside its twin, or underneath it.</summary>
    public void Side(bool beside) => Root.MaxWidth = beside ? 420 : double.PositiveInfinity;

    /// <summary>
    /// Show a reading against its allowance. A limit of nothing is
    /// not a limit of zero: with no limit set there is no fraction
    /// to draw, so the figure stands alone rather than against an
    /// invented denominator.
    /// </summary>
    public void Show(double? used, double? limit, string ofLimit, string noLimit)
    {
        _value.Text = used is null
            ? PageKit.Dash
            : used.Value.ToString(_signed ? "+0.00;-0.00;0.00" : "0.00") + "%";

        if (limit is null or <= 0)
        {
            _foot.Text = noLimit;
            _value.Foreground = _shell.Text("Ink");
            Fraction(0, "Accent");
            return;
        }

        _foot.Text = ofLimit;

        var spent = used is null ? 0 : Math.Abs(used.Value) / limit.Value;
        var token = spent >= 1 ? "Bad" : spent >= 0.75 ? "Gold" : "Accent";
        _value.Foreground = _shell.Text(spent >= 1 ? "Bad" : spent >= 0.75 ? "Gold" : "Ink");
        Fraction(Math.Min(1, spent), token);
    }

    private void Fraction(double part, string token)
    {
        _used.Width = new GridLength(part, GridUnitType.Star);
        _left.Width = new GridLength(1 - part, GridUnitType.Star);
        /* Nothing to draw is nothing drawn: a hairline of accent at
           the start of an empty track reads as a reading of almost
           zero rather than as no reading at all. */
        _fill.Visibility = part > 0 ? Visibility.Visible : Visibility.Collapsed;
        _fill.Background = _shell.Text(token);
    }
}
