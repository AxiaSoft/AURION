using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * History - the closed ledger, and what it adds up to.
 *
 * AURION's own ledger, not MetaTrader's. The desk has never imported
 * the terminal's history and this page does not pretend otherwise:
 * every row here is a trade this desk saw open and saw close, which
 * is why the figures can be checked against the engine's own
 * reasoning and the terminal's cannot.
 *
 * The summary is the engine's arithmetic, not this page's. Computing
 * a win rate here from the rows on screen would quietly produce a
 * different number from the one the rest of the product reports, and
 * the first time they disagreed nobody would know which to believe.
 */
public sealed class HistoryPage : SnapshotPage
{
    private readonly TextBlock _net = new();
    private readonly TextBlock _winrate = new();
    private readonly TextBlock _factor = new();
    private readonly TextBlock _trades = new();
    private readonly StackPanel _rows = new();

    public HistoryPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
    }

    public override string TitleKey => "nav.history";

    /* A closed trade is not a tick. Twelve seconds is the cadence the
       web desk polls its ledger at, and matching it keeps two open
       windows from disagreeing by a trade. */
    protected override TimeSpan Every => TimeSpan.FromSeconds(12);

    protected override void Compose(StackPanel body)
    {
        var summary = new Grid();
        for (var i = 0; i < 4; i++)
        {
            summary.ColumnDefinitions.Add(new ColumnDefinition
            {
                Width = new Microsoft.UI.Xaml.GridLength(1, Microsoft.UI.Xaml.GridUnitType.Star),
            });
        }

        Add(summary, Kit.Metric("history.net", _net), 0);
        Add(summary, Kit.Metric("history.winrate", _winrate), 1);
        Add(summary, Kit.Metric("history.pf", _factor), 2);
        Add(summary, Kit.Metric("history.trades", _trades), 3);

        body.Children.Add(Shell.Card(summary));
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("history.live_ledger"),
                Kit.Head("markets.symbol", "exec.type", "exec.volume", "exec.net", "exec.ts"),
                _rows,
            },
        }));
    }

    private static void Add(Grid grid, Microsoft.UI.Xaml.UIElement cell, int column)
    {
        Grid.SetColumn((Microsoft.UI.Xaml.FrameworkElement)cell, column);
        grid.Children.Add(cell);
    }

    protected override void Paint(JsonNode? data)
    {
        var history = data?["history"];
        var stats = history?["stats"] ?? data?["stats"];

        _net.Text = PageKit.Show(PageKit.Number(stats?["net"]));
        var rate = PageKit.Number(stats?["winrate"]);
        _winrate.Text = rate is null ? PageKit.Dash : rate.Value.ToString("0.0") + "%";
        _factor.Text = PageKit.Show(PageKit.Number(stats?["profit_factor"] ?? stats?["pf"]));
        _trades.Text = PageKit.Show(PageKit.Number(stats?["trades"]), 0);

        /* Newest first: a ledger read top-down should start with what
           just happened, not with the first trade of the month. */
        var rows = PageKit.Rows(history?["trades"] ?? history).Reverse().Take(50);
        Fill(_rows, rows.Select(row => Kit.Row(new[]
        {
            PageKit.Text(row?["symbol"]),
            PageKit.Text(row?["type"]),
            PageKit.Show(PageKit.Number(row?["volume"])),
            PageKit.Show(PageKit.Number(row?["net"] ?? row?["profit"])),
            PageKit.Text(row?["closed_at"] ?? row?["ts"]),
        }, "Ink")));

        if (_rows.Children.Count == 0) _rows.Children.Add(Kit.Note("status.no_history"));
    }
}
