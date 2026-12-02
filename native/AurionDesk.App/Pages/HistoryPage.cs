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

    /* The two controls the web ledger carries over its table: the
       workbook, and the reset. */
    private readonly Button _export = new();
    private readonly Button _reset = new();
    private readonly TextBlock _message = new();

    /* The running total, as a line. See CurveView: the web ledger
       opens on this and the window opened on a table. */
    private readonly CurveView _curve;
    private readonly TextBlock _curveEmpty = new();

    public HistoryPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
        _curve = new CurveView(kit);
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

        _export.Content = Kit.Say("history.export");
        _export.Click += (_, _) => Program.Safely(Export);

        _reset.Content = Kit.Say("history.reset");
        /* Irreversible, so it asks - the same dialog, the same
           wording as the browser desk. */
        _reset.Click += (s, _) => Program.Safely(() => Reset((Button)s));

        _message.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _message.Foreground = Kit.Colour("Muted");

        body.Children.Add(Shell.Card(summary));

        _curveEmpty.Text = Kit.Say("pnl.empty");
        _curveEmpty.Foreground = Kit.Colour("Muted");
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("pnl.title"),
                Kit.Note("pnl.hint"),
                _curve.Element,
                _curveEmpty,
            },
        }));
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _export, _reset },
                },
                _message,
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

    /// <summary>
    /// The workbook the engine writes, named back to the trader.
    ///
    /// The desk writes the file and answers with its name; the
    /// window says where it went rather than downloading it again -
    /// this process and the engine share a disk, which the browser
    /// could not assume and this window can.
    /// </summary>
    private async Task Export()
    {
        _export.IsEnabled = false;
        try
        {
            var answer = await Desk.Post("api/export/excel", new JsonObject());
            var name = PageKit.Text(answer?["data"]?["filename"]);
            _message.Text = name.Length > 0
                ? Kit.Say("history.export_done").Replace("{name}", name)
                : Kit.Say("errors.generic");
            _message.Foreground = Kit.Colour(name.Length > 0 ? "Ok" : "Bad");
        }
        finally
        {
            _export.IsEnabled = true;
        }
    }

    private async Task Reset(Button near)
    {
        if (!await Ask.Confirm(near, Kit, "history.reset_confirm")) return;
        var answer = await Desk.Post("api/history/reset", new JsonObject { ["days"] = 0 });
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        _message.Text = Kit.Say(ok ? "logs.archived" : "errors.generic");
        _message.Foreground = Kit.Colour(ok ? "Ok" : "Bad");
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

        /* The curve is the same ledger in the order it happened -
           oldest first, each point the total after that trade. It is
           summed here rather than asked for because it has to agree
           with the table underneath it to the last decimal, and two
           sources for one number is how they stop agreeing. */
        var ledger = PageKit.Rows(history?["trades"] ?? history);
        var running = 0.0;
        var curve = new List<double>();
        foreach (var row in ledger)
        {
            var net = PageKit.Number(row?["net"] ?? row?["profit"]);
            if (net is null) continue;
            running += net.Value;
            curve.Add(running);
        }

        _curve.Show(curve);
        _curveEmpty.Visibility = curve.Count == 0
            ? Microsoft.UI.Xaml.Visibility.Visible
            : Microsoft.UI.Xaml.Visibility.Collapsed;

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
