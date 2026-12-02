using System.Text.Json.Nodes;

namespace Aurion.Desk;

/// <summary>One candle, placed on the canvas.</summary>
public readonly record struct Candle(
    double X,
    double Width,
    double Open,
    double High,
    double Low,
    double Close,
    bool Up);

/// <summary>Where a candle's rectangles go, in pixels from the top left.</summary>
public readonly record struct Bar(
    double X,
    double Width,
    double BodyTop,
    double BodyHeight,
    double WickTop,
    double WickHeight,
    bool Up);

/// <summary>The whole plot: the bars, and the price axis they hang from.</summary>
public readonly record struct Plot(
    IReadOnlyList<Bar> Bars,
    double Low,
    double High,
    IReadOnlyList<double> Ticks);

/*
 * Where the candles go.
 *
 * Pure arithmetic, deliberately: this lives in the portable core with
 * no reference to WinUI, Win2D or a canvas of any kind, so it can be
 * run and checked on the Linux CI runner against a JavaScript mirror
 * the same way every other seam in this port is. A chart is the one
 * view where being quietly wrong is invisible - a candle drawn two
 * pixels short still looks like a chart - so the numbers are checked
 * rather than eyeballed.
 *
 * Two rules worth stating because they are easy to get wrong and hard
 * to see afterwards:
 *
 *   - the scale comes from the highs and lows actually in view, not
 *     from the closes. A wick that leaves the canvas is a wick the
 *     trader cannot see they were stopped out by.
 *
 *   - a flat window (every price identical, which happens on a
 *     thin instrument out of hours) has no range to divide by. It
 *     gets a nominal one and sits in the middle, instead of
 *     dividing by zero and painting the whole canvas in one bar.
 */
public static class ChartGeometry
{
    /// <summary>How many price labels the axis carries.</summary>
    public const int TickCount = 5;

    /// <summary>
    /// Lay <paramref name="candles"/> out in a box of
    /// <paramref name="width"/> x <paramref name="height"/> pixels.
    /// </summary>
    public static Plot Lay(IReadOnlyList<Candle> candles, double width, double height, double pad)
    {
        var bars = new List<Bar>();
        var inner = Math.Max(1.0, height - (pad * 2));
        if (candles.Count == 0 || width <= 0 || height <= 0)
        {
            return new Plot(bars, 0, 0, Array.Empty<double>());
        }

        var low = double.MaxValue;
        var high = double.MinValue;
        foreach (var candle in candles)
        {
            low = Math.Min(low, candle.Low);
            high = Math.Max(high, candle.High);
        }

        if (!(high > low))
        {
            /* Flat. Give it a range of its own size so the single
               price lands in the middle of the canvas rather than on
               its edge - and never zero, which is what a brand new
               symbol with no ticks yet would otherwise produce. */
            var nominal = Math.Abs(high) > 0 ? Math.Abs(high) * 0.001 : 1.0;
            low = high - nominal;
            high += nominal;
        }

        var span = high - low;
        /* Slots, not widths: the gap between candles comes out of the
           slot so the last candle ends exactly at the right edge
           rather than a gap short of it. */
        var slot = width / candles.Count;
        var body = Math.Max(1.0, slot * 0.7);

        foreach (var candle in candles)
        {
            var index = bars.Count;
            var x = (index * slot) + ((slot - body) / 2);
            var top = Y(Math.Max(candle.Open, candle.Close), low, span, pad, inner);
            var bottom = Y(Math.Min(candle.Open, candle.Close), low, span, pad, inner);

            bars.Add(new Bar(
                x,
                body,
                top,
                /* A doji closes where it opened and would be a
                   rectangle of no height - invisible. One pixel is
                   the line the web chart draws for it. */
                Math.Max(1.0, bottom - top),
                Y(candle.High, low, span, pad, inner),
                Math.Max(1.0, Y(candle.Low, low, span, pad, inner)
                    - Y(candle.High, low, span, pad, inner)),
                candle.Close >= candle.Open));
        }

        var ticks = new List<double>();
        for (var i = 0; i < TickCount; i++)
        {
            /* Top down, so the list reads in the order the labels are
               painted. */
            ticks.Add(high - (span * i / (TickCount - 1)));
        }

        return new Plot(bars, low, high, ticks);
    }

    /// <summary>A price, as a distance from the top of the canvas.</summary>
    public static double Y(double price, double low, double span, double pad, double inner) =>
        pad + (inner * (1 - ((price - low) / span)));

    /// <summary>
    /// Candles as the engine sends them. Rows missing a price are
    /// dropped rather than zero-filled: a candle at nought drags the
    /// whole scale to the floor and flattens every real bar on the
    /// chart into one line.
    /// </summary>
    public static List<Candle> Read(JsonNode? rows)
    {
        var out_ = new List<Candle>();
        if (rows is not JsonArray array) return out_;

        foreach (var row in array)
        {
            var open = Num(row?["open"] ?? row?["o"]);
            var high = Num(row?["high"] ?? row?["h"]);
            var low = Num(row?["low"] ?? row?["l"]);
            var close = Num(row?["close"] ?? row?["c"]);
            if (open is null || high is null || low is null || close is null) continue;

            out_.Add(new Candle(0, 0, open.Value, high.Value, low.Value, close.Value,
                close.Value >= open.Value));
        }

        return out_;
    }

    private static double? Num(JsonNode? node)
    {
        if (node is null) return null;
        try { return node.GetValue<double>(); }
        catch { }

        return double.TryParse(Auth.JsText(node), out var parsed) ? parsed : null;
    }
}
