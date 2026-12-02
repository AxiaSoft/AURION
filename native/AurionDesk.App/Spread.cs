using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Two things side by side, until there is not room for two.
 *
 * The stylesheet says this a dozen times over - .hero, .ccx-pair, the
 * pair of gauges inside .ccx-risk, .grid.g-2 - and it says it in one
 * line each because CSS grid reflows on its own. XAML's Grid does
 * not: a two-column Grid in a narrow window is two narrow columns,
 * not one column of two rows. So the reflow is written once, here,
 * and every pair on the desk is built out of it rather than out of a
 * fresh pair of ColumnDefinitions and a fresh SizeChanged handler
 * that someone will forget to add.
 *
 * Side() is what the page calls when it knows its width. The pair
 * does not listen for its own size on purpose: a page has ONE
 * breakpoint set, read off app.css, and twelve panels each deciding
 * independently is how a layout ends up disagreeing with itself.
 */
public sealed class Spread
{
    private readonly Grid _root = new();
    private readonly FrameworkElement _second;
    private readonly double _share;

    /// <param name="first">The leading panel.</param>
    /// <param name="second">The one that drops underneath when narrow.</param>
    /// <param name="lead">The leading column's fraction.</param>
    /// <param name="share">The trailing column's fraction.</param>
    /// <param name="gap">The gutter between them, both ways.</param>
    public Spread(FrameworkElement first, FrameworkElement second,
        double lead, double share, double gap)
    {
        _second = second;
        _share = share;

        _root.ColumnSpacing = gap;
        _root.RowSpacing = gap;
        _root.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new GridLength(lead, GridUnitType.Star),
        });
        _root.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new GridLength(share, GridUnitType.Star),
        });
        _root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        _root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        Grid.SetColumn(first, 0);
        Grid.SetRow(first, 0);
        _root.Children.Add(first);
        _root.Children.Add(second);
        Side(true);
    }

    /// <summary>The element to put on the page.</summary>
    public Grid Root => _root;

    /// <summary>Beside, or underneath.</summary>
    public void Side(bool beside)
    {
        /* The trailing column is collapsed rather than removed: a
           Grid that loses a ColumnDefinition loses every attached
           Grid.Column with it, and the panels would have to be
           re-indexed on every resize. */
        _root.ColumnDefinitions[1].Width = beside
            ? new GridLength(_share, GridUnitType.Star)
            : new GridLength(0);
        Grid.SetColumn(_second, beside ? 1 : 0);
        Grid.SetRow(_second, beside ? 0 : 1);
    }
}
