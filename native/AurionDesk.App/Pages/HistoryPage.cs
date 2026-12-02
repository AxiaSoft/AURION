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

    /* The eight ways the web ledger draws the same trades, and the
       four figures the web summary carries that this page did not:
       best, worst, the largest drawdown and what the broker took.
       A net of +400 that was a +900 trade and a -500 trade is a
       different account from one that ground out forty small
       wins, and only these say which. */
    private readonly StackPanel _modes = new();
    private readonly TextBlock _best = new();
    private readonly TextBlock _worst = new();
    private readonly TextBlock _maxDd = new();
    private readonly TextBlock _fees = new();
    private string _mode = "equity";

    private static readonly (string Id, string Key)[] Modes =
    {
        ("equity", "pnl.m_equity"),
        ("trades", "pnl.m_trades"),
        ("daily", "pnl.m_daily"),
        ("drawdown", "pnl.m_drawdown"),
        ("donut", "pnl.m_donut"),
        ("hist", "pnl.m_hist"),
        ("symbol", "pnl.m_symbol"),
        ("strategy", "pnl.m_strategy"),
    };

    /* The closed ledger as the panel last read it, so pressing a
       mode redraws from the trades rather than waiting twelve
       seconds for the next poll. */
    private IReadOnlyList<JsonNode?> _closed = Array.Empty<JsonNode?>();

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

        var extra = new Grid();
        for (var i = 0; i < 4; i++)
        {
            extra.ColumnDefinitions.Add(new ColumnDefinition
            {
                Width = new Microsoft.UI.Xaml.GridLength(1, Microsoft.UI.Xaml.GridUnitType.Star),
            });
        }

        Add(extra, Kit.Metric("pnl.best", _best), 0);
        Add(extra, Kit.Metric("pnl.worst", _worst), 1);
        Add(extra, Kit.Metric("pnl.maxdd", _maxDd), 2);
        Add(extra, Kit.Metric("pnl.fees", _fees), 3);

        _export.Content = Kit.Say("history.export");
        _export.Click += (_, _) => Program.Safely(Export);

        _reset.Content = Kit.Say("history.reset");
        /* Irreversible, so it asks - the same dialog, the same
           wording as the browser desk. */
        _reset.Click += (s, _) => Program.Safely(() => Reset((Button)s));

        _message.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _message.Foreground = Kit.Colour("Muted");

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 10,
            Children = { summary, extra },
        }));

        _curveEmpty.Text = Kit.Say("pnl.empty");
        _curveEmpty.Foreground = Kit.Colour("Muted");
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("pnl.title"),
                Kit.Note("pnl.hint"),
                Modeset(),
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

    /// <summary>The eight mode buttons, one of them marked.</summary>
    private StackPanel Modeset()
    {
        _modes.Orientation = Orientation.Horizontal;
        _modes.Spacing = 6;
        foreach (var (id, key) in Modes)
        {
            var button = new Button { Content = Kit.Say(key), Tag = id };
            button.Click += (s, _) => Program.Guarded(() =>
            {
                _mode = (string)((Button)s).Tag;
                MarkModes();
                /* Drawn from the ledger already in hand. Waiting
                   for the next poll would make pressing a mode
                   feel like the panel had not noticed. */
                DrawMode();
            });
            _modes.Children.Add(button);
        }

        MarkModes();
        return _modes;
    }

    private void MarkModes()
    {
        foreach (var child in _modes.Children)
        {
            if (child is not Button button) continue;
            var on = (string)button.Tag == _mode;
            button.BorderBrush = Kit.Colour(on ? "Accent" : "Faint");
            button.BorderThickness = new Microsoft.UI.Xaml.Thickness(on ? 2 : 1);
        }
    }

    /// <summary>
    /// The chosen mode, drawn from the closed trades.
    ///
    /// Every series is computed here from the same rows the table
    /// below shows, for the reason the running total already was:
    /// two sources for one figure is how a chart and a table start
    /// disagreeing with nobody able to say which is right.
    /// </summary>
    private void DrawMode()
    {
        var nets = new List<double>();
        foreach (var row in _closed)
        {
            nets.Add(PageKit.Number(row?["net"] ?? row?["profit"]) ?? 0);
        }

        switch (_mode)
        {
            case "trades":
                _curve.Bars(nets);
                break;

            case "daily":
                _curve.Bars(Grouped(row => PageKit.Text(row?["closed_at"] ?? row?["ts"]) is { Length: >= 10 } ts
                    ? ts[..10]
                    : ""));
                break;

            case "drawdown":
            {
                /* How far below the high-water mark the account
                   has been, trade by trade. Always negative or
                   nought, which is what makes it readable: the
                   depth is the whole message. */
                var running = 0.0;
                var peak = 0.0;
                var depth = new List<double>();
                foreach (var net in nets)
                {
                    running += net;
                    peak = Math.Max(peak, running);
                    depth.Add(running - peak);
                }

                _curve.Show(depth);
                break;
            }

            case "donut":
            {
                var won = 0;
                var lost = 0;
                foreach (var net in nets)
                {
                    if (net > 0) won++;
                    else if (net < 0) lost++;
                }

                _curve.Split(won, lost);
                break;
            }

            case "hist":
            {
                /* The spread of outcomes in ten buckets between
                   the worst and the best trade. A trader whose
                   wins are all tiny and whose losses are all huge
                   has a shape here that no total shows. */
                var buckets = new List<double>();
                if (nets.Count > 0)
                {
                    var low = nets.Min();
                    var high = nets.Max();
                    var span = high - low;
                    for (var i = 0; i < 10; i++) buckets.Add(0);
                    foreach (var net in nets)
                    {
                        var slot = span <= 0 ? 0 : (int)Math.Min(9, (net - low) / span * 10);
                        buckets[slot] += 1;
                    }
                }

                _curve.Bars(buckets);
                break;
            }

            case "symbol":
                _curve.Bars(Grouped(row => PageKit.Text(row?["symbol"])));
                break;

            case "strategy":
                _curve.Bars(Grouped(row => PageKit.Text(row?["strategy"])));
                break;

            default:
            {
                var running = 0.0;
                var curve = new List<double>();
                foreach (var net in nets)
                {
                    running += net;
                    curve.Add(running);
                }

                _curve.Show(curve);
                break;
            }
        }

        _curveEmpty.Visibility = _closed.Count == 0
            ? Microsoft.UI.Xaml.Visibility.Visible
            : Microsoft.UI.Xaml.Visibility.Collapsed;
    }

    /// <summary>
    /// The net of each group, biggest first - by day, by symbol or
    /// by strategy.
    /// </summary>
    private List<double> Grouped(Func<JsonNode?, string> keyOf)
    {
        var totals = new Dictionary<string, double>(StringComparer.Ordinal);
        var order = new List<string>();
        foreach (var row in _closed)
        {
            var key = keyOf(row);
            if (key.Length == 0) key = PageKit.Dash;
            if (!totals.ContainsKey(key)) order.Add(key);
            totals[key] = totals.GetValueOrDefault(key)
                + (PageKit.Number(row?["net"] ?? row?["profit"]) ?? 0);
        }

        order.Sort((a, b) => totals[b].CompareTo(totals[a]));
        return order.Select(key => totals[key]).ToList();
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
        _closed = PageKit.Rows(history?["trades"] ?? history).ToList();
        DrawMode();

        /* The four figures the net alone cannot carry, computed
           from the same rows for the same reason the curve is. */
        var worst = 0.0;
        var best = 0.0;
        var fees = 0.0;
        var deepest = 0.0;
        var total = 0.0;
        var high = 0.0;
        foreach (var row in _closed)
        {
            var net = PageKit.Number(row?["net"] ?? row?["profit"]) ?? 0;
            best = Math.Max(best, net);
            worst = Math.Min(worst, net);
            fees += (PageKit.Number(row?["swap"]) ?? 0) + (PageKit.Number(row?["commission"]) ?? 0);
            total += net;
            high = Math.Max(high, total);
            deepest = Math.Min(deepest, total - high);
        }

        _best.Text = PageKit.Show(best);
        _best.Foreground = Kit.Colour("Ok");
        _worst.Text = PageKit.Show(worst);
        _worst.Foreground = Kit.Colour("Bad");
        _maxDd.Text = PageKit.Show(deepest);
        _maxDd.Foreground = Kit.Colour("Bad");
        _fees.Text = PageKit.Show(fees);
        _fees.Foreground = Kit.Colour(fees >= 0 ? "Muted" : "Bad");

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
