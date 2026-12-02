using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
/* Size is Windows.Foundation's, not System.Drawing's: it is the
   measure/arrange currency of every XAML panel. */
using Windows.Foundation;

namespace Aurion.Desk.App;

/*
 * The desk's pages, laid out in columns the way the browser lays
 * them out.
 *
 * Every view in this window was a single column of cards, however
 * wide the window was. On a trading monitor that is a metre of
 * white space down each side and a page four screens tall - which
 * is not a smaller version of the web desk, it is a different and
 * worse one. The browser puts its cards in a two or three column
 * grid (.grid.g-2) and reflows to one on a narrow window, and a
 * trader moving between the two should not have to relearn where
 * anything is.
 *
 * So: one panel, used by every page, that decides how many columns
 * fit and fills the shortest one. Shortest rather than
 * round-robin, because the cards on these pages are wildly
 * different heights - a chart beside a four-line summary - and
 * dealing them out in turn leaves one column twice the length of
 * the other.
 *
 * The order of the children is still the order the page wrote
 * them, reading down the first column and then the next, so
 * nothing moves relative to anything else when the window is
 * resized.
 */
public sealed class CardFlow : Panel
{
    /// <summary>The gap between cards, horizontally and vertically.</summary>
    public double Gutter { get; set; } = 12;

    /// <summary>
    /// How wide a column has to be before a second one is worth
    /// having. Below this the cards would be narrower than the
    /// tables inside them, which is how a two-column layout turns
    /// into two columns of sideways scrollbars.
    /// </summary>
    public double MinColumn { get; set; } = 420;

    /// <summary>Never more than this, however wide the monitor is.</summary>
    public int MaxColumns { get; set; } = 3;

    private int _columns = 1;
    private double _columnWidth;

    private int Columns(double width)
    {
        if (double.IsInfinity(width) || double.IsNaN(width) || width <= 0) return 1;
        var fit = (int)Math.Floor((width + Gutter) / (MinColumn + Gutter));
        return Math.Clamp(fit, 1, MaxColumns);
    }

    protected override Size MeasureOverride(Size available)
    {
        _columns = Columns(available.Width);
        var usable = double.IsInfinity(available.Width) ? MinColumn * _columns : available.Width;
        _columnWidth = (usable - Gutter * (_columns - 1)) / _columns;
        if (_columnWidth <= 0) _columnWidth = usable;

        var heights = new double[_columns];
        foreach (var child in Children)
        {
            child.Measure(new Size(_columnWidth, double.PositiveInfinity));
            var into = Shortest(heights);
            heights[into] += child.DesiredSize.Height + Gutter;
        }

        var tallest = 0d;
        foreach (var h in heights) tallest = Math.Max(tallest, h);
        /* The last card in a column does not need a gap under it. */
        return new Size(usable, Math.Max(0, tallest - Gutter));
    }

    protected override Size ArrangeOverride(Size final)
    {
        var heights = new double[_columns];
        foreach (var child in Children)
        {
            var into = Shortest(heights);
            var x = into * (_columnWidth + Gutter);
            var height = child.DesiredSize.Height;
            child.Arrange(new Rect(x, heights[into], _columnWidth, height));
            heights[into] += height + Gutter;
        }

        return final;
    }

    private static int Shortest(IReadOnlyList<double> heights)
    {
        var best = 0;
        for (var i = 1; i < heights.Count; i++)
        {
            /* A strict comparison, so equal columns fill left to
               right and the reading order stays the written one. */
            if (heights[i] < heights[best]) best = i;
        }

        return best;
    }
}
