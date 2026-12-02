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

    /* How the same numbers are drawn. The P/L panel has eight
       modes and they are not eight charts: a running total is a
       line, a per-trade or per-symbol breakdown is a column of
       bars, and a win/loss split is one proportion. Three shapes
       cover all eight, and one shape per mode would have been
       eight places for the zero line to drift apart. */
    private string _shape = "line";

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
        _shape = "line";
        Draw();
    }

    /// <summary>
    /// The same values as bars, for a series where each entry is
    /// its own figure rather than a step in a total - one trade,
    /// one day, one symbol.
    ///
    /// Joining those with a line would draw a slope between two
    /// unrelated trades and invite the trader to read a trend into
    /// the order the ledger happened to arrive in.
    /// </summary>
    public void Bars(IReadOnlyList<double> points)
    {
        _points = points;
        _shape = "bars";
        Draw();
    }

    /// <summary>
    /// A split of a whole - wins against losses - as one bar read
    /// left to right.
    /// </summary>
    public void Split(double first, double second)
    {
        _points = new[] { first, second };
        _shape = "split";
        Draw();
    }

    private void Draw()
    {
        _canvas.Children.Clear();

        var width = _host.ActualWidth;
        var height = _host.ActualHeight;
        if (width <= 0 || height <= 0 || _points.Count == 0) return;

        if (_shape == "split")
        {
            DrawSplit(width, height);
            return;
        }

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

        if (_shape == "bars")
        {
            /* A gap of a fifth of the slot, so neighbouring bars
               are told apart without the bars themselves becoming
               hairlines on a long ledger. */
            var slot = width / _points.Count;
            for (var i = 0; i < _points.Count; i++)
            {
                var value = _points[i];
                var top = Y(Math.Max(value, 0));
                var bottom = Y(Math.Min(value, 0));
                _canvas.Children.Add(new Microsoft.UI.Xaml.Shapes.Rectangle
                {
                    Width = Math.Max(1, slot * 0.8),
                    /* Never nothing: a trade that netted zero is a
                       trade that happened, and a bar of no height
                       is indistinguishable from a gap in the
                       series. */
                    Height = Math.Max(1, bottom - top),
                    Fill = _kit.Colour(value >= 0 ? "Ok" : "Bad"),
                    Margin = new Microsoft.UI.Xaml.Thickness(
                        (slot * i) + (slot * 0.1), top, 0, 0),
                });
            }

            return;
        }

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

    /// <summary>
    /// Two counts as one bar. Drawn by share rather than by count,
    /// because the question is "what proportion of my trades won",
    /// and a legend underneath would be a second thing to read.
    /// </summary>
    private void DrawSplit(double width, double height)
    {
        var first = Math.Max(0, _points[0]);
        var second = Math.Max(0, _points[1]);
        var total = first + second;
        if (total <= 0) return;

        var bar = Math.Min(48, height - (Pad * 2));
        var won = width * (first / total);

        _canvas.Children.Add(new Microsoft.UI.Xaml.Shapes.Rectangle
        {
            Width = Math.Max(0, won),
            Height = bar,
            Fill = _kit.Colour("Ok"),
            Margin = new Microsoft.UI.Xaml.Thickness(0, Pad, 0, 0),
        });
        _canvas.Children.Add(new Microsoft.UI.Xaml.Shapes.Rectangle
        {
            Width = Math.Max(0, width - won),
            Height = bar,
            Fill = _kit.Colour("Bad"),
            Margin = new Microsoft.UI.Xaml.Thickness(won, Pad, 0, 0),
        });
    }
}
