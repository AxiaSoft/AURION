using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;

namespace Aurion.Desk.App;

/*
 * A running total, drawn.
 *
 * The web ledger opens on a P/L chart and the window opened on a
 * table of numbers. A column of signed figures is not the same
 * information: whether the last three weeks have been a climb, a
 * flat line or a slide is the question the page is opened with, and
 * it is the one thing a table cannot answer at a glance.
 *
 * Rectangles and a polyline, for the same reason CandleView uses
 * them: this surface is composed against the system backdrop and a
 * swap chain dropped into it stops being glass and becomes a hole.
 *
 * It draws nothing when there is nothing. An empty chart with an
 * axis and no line reads as "zero", which is a claim; no chart at
 * all reads as "no trades yet", which is the truth.
 */
public sealed class CurveView
{
    private readonly PageKit _kit;
    private readonly Canvas _canvas = new();
    private readonly Grid _host;
    private IReadOnlyList<double> _points = Array.Empty<double>();

    private const double Pad = 10;

    public CurveView(PageKit kit)
    {
        _kit = kit;
        _host = new Grid { MinHeight = 160, Children = { _canvas } };
        _host.SizeChanged += (_, _) => Draw();
    }

    public UIElement Element => _host;

    /// <summary>The running total after each closed trade, oldest first.</summary>
    public void Show(IReadOnlyList<double> points)
    {
        _points = points;
        Draw();
    }

    private void Draw()
    {
        _canvas.Children.Clear();

        var width = _host.ActualWidth;
        var height = _host.ActualHeight;
        if (width <= 0 || height <= 0 || _points.Count == 0) return;

        var low = _points.Min();
        var high = _points.Max();
        /* Zero is always on the scale. A curve that never went
           negative, drawn from its own minimum, looks like it started
           at break-even and climbed - the same shape a losing run
           would have. */
        low = Math.Min(low, 0);
        high = Math.Max(high, 0);
        if (high - low < 1e-9) high = low + 1;

        var span = height - (Pad * 2);
        double Y(double value) => Pad + (span * (1 - ((value - low) / (high - low))));
        double X(int i) => _points.Count == 1
            ? width / 2
            : width * ((double)i / (_points.Count - 1));

        /* The break-even line, so a point above or below it can be
           read without arithmetic. */
        var zero = new Line
        {
            X1 = 0,
            X2 = width,
            Y1 = Y(0),
            Y2 = Y(0),
            StrokeThickness = 1,
            Stroke = _kit.Colour("Faint"),
        };
        _canvas.Children.Add(zero);

        var shape = new Polyline
        {
            StrokeThickness = 2,
            /* Green or red by where it ENDED, not by its last step:
               the colour answers "am I up", which is the question the
               total is for. */
            Stroke = _kit.Colour(_points[^1] >= 0 ? "Ok" : "Bad"),
            StrokeLineJoin = PenLineJoin.Round,
        };
        for (var i = 0; i < _points.Count; i++)
        {
            shape.Points.Add(new Windows.Foundation.Point(X(i), Y(_points[i])));
        }

        _canvas.Children.Add(shape);
    }
}
