using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Shapes;

namespace Aurion.Desk.App;

/*
 * Candles.
 *
 * The arithmetic is not here. Where every bar lands is
 * ChartGeometry's job, in the portable core, where the Linux runner
 * can check it candle by candle against a JavaScript mirror - a
 * chart is the one view where being quietly wrong is invisible, since
 * a bar drawn two pixels short still looks like a chart. This file
 * only turns those numbers into rectangles.
 *
 * Rectangles, not Win2D. The whole window is already composed against
 * a system backdrop with real blur behind it, and dropping a swap
 * chain into the middle of that is how a panel stops being glass and
 * starts being a hole. A few hundred rectangles is nothing to the
 * compositor, and they inherit the surface they sit on.
 *
 * Re-laid on every size change rather than scaled: a stretched
 * candle chart is a chart with lying proportions.
 */
public sealed class CandleView
{
    private readonly PageKit _kit;
    private readonly Canvas _canvas = new();
    private readonly Grid _host;
    private IReadOnlyList<Candle> _candles = Array.Empty<Candle>();

    /// <summary>Breathing room above and below, in pixels.</summary>
    private const double Pad = 10;

    public CandleView(PageKit kit)
    {
        _kit = kit;
        _host = new Grid { MinHeight = 260, Children = { _canvas } };
        _host.SizeChanged += (_, _) => Draw();
    }

    public UIElement Element => _host;

    /// <summary>Show these bars. Oldest first, as the engine sends them.</summary>
    public void Show(IReadOnlyList<Candle> candles)
    {
        _candles = candles;
        Draw();
    }

    private void Draw()
    {
        _canvas.Children.Clear();

        var width = _host.ActualWidth;
        var height = _host.ActualHeight;
        if (width <= 0 || height <= 0 || _candles.Count == 0) return;

        var plot = ChartGeometry.Lay(_candles, width, height, Pad);
        foreach (var bar in plot.Bars)
        {
            /* The wick first, so the body is drawn over it rather
               than leaving a hairline sticking through a hollow
               candle. */
            _canvas.Children.Add(Shape(
                bar.X + (bar.Width / 2) - 0.5, bar.WickTop, 1, bar.WickHeight, bar.Up));
            _canvas.Children.Add(Shape(bar.X, bar.BodyTop, bar.Width, bar.BodyHeight, bar.Up));
        }
    }

    private Rectangle Shape(double x, double y, double width, double height, bool up)
    {
        var rect = new Rectangle
        {
            Width = Math.Max(1, width),
            Height = Math.Max(1, height),
            /* The desk's own up and down colours, which are the ones
               the trader has already learned from the web chart. */
            Fill = _kit.Colour(up ? "Ok" : "Bad"),
        };
        Canvas.SetLeft(rect, x);
        Canvas.SetTop(rect, y);
        return rect;
    }
}
