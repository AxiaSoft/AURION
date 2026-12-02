using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Backtest - a strategy replayed over bars that have already
 * happened.
 *
 * The one page on this desk whose numbers are not the account. Every
 * other view answers "what is true now"; this one answers "what would
 * have been true", and the distinction is the whole value of it. So
 * the run's window and its source are printed beside the result
 * rather than left implicit: a profit figure with no window attached
 * is a claim nobody can check.
 *
 * It polls /api/backtest rather than the snapshot, because a replay
 * is not part of the account's state and the engine reports its
 * progress on its own route. The timer is the base class's, so a run
 * that finishes while the trader is on another page is still finished
 * when they come back - the page is not holding the run, the engine
 * is.
 *
 * The run button sends and then stops asking. Posting again while the
 * engine is mid-replay is how two runs end up fighting over the same
 * tester, and the engine's refusal would arrive too late to be useful.
 */
public sealed class BacktestPage : SnapshotPage
{
    private readonly ComboBox _symbol = new();
    private readonly ComboBox _timeframe = new();
    private readonly ComboBox _span = new();

    /* What to replay. The web form has always had this and the
       window had not: without it the desk replayed whatever
       strategy happened to be active, which is the one thing a
       backtest is for choosing. "Robot only" is not a strategy -
       it is a replay mode the engine resolves from the kind - so
       it is listed separately, as it is on the browser. */
    private readonly ComboBox _strategy = new();
    private readonly Button _run = new();
    private readonly Button _cancel = new();
    private readonly TextBlock _message = new();

    private readonly TextBlock _state = new();
    private readonly TextBlock _net = new();
    private readonly TextBlock _trades = new();

    /* The run's equity curve. The engine has sent equity_curve with
       every backtest since backtests existed and both desks threw
       it away for a while; a net figure says a strategy made money,
       and only the curve says whether it made it steadily or made
       it once and gave half of it back. */
    private readonly CurveView _curve;
    private readonly TextBlock _curveEmpty = new();
    private readonly TextBlock _dd = new();
    private readonly TextBlock _final = new();
    private readonly TextBlock _window = new();
    private readonly StackPanel _rows = new();

    private bool _sending;

    public BacktestPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
        _curve = new CurveView(kit);
    }

    public override string TitleKey => "nav.backtest";

    /* Four seconds. A replay reports a bar count, not a price: often
       enough that the progress visibly moves, rarely enough that the
       engine spends its time replaying rather than answering. */
    protected override TimeSpan Every => TimeSpan.FromSeconds(4);

    protected override Task<JsonNode?> Fetch() => Desk.Get("api/backtest");

    protected override void Compose(StackPanel body)
    {
        body.Children.Add(Shell.Card(Form()));
        body.Children.Add(Shell.Card(Result()));

        _curveEmpty.Text = Kit.Say("bt.empty");
        _curveEmpty.Foreground = Kit.Colour("Muted");
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children = { Kit.Heading("pnl.title"), _curve.Element, _curveEmpty },
        }));
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("bt.trades_title"),
                Kit.Head("bt.t_when", "bt.t_side", "bt.t_entry", "bt.t_exit", "bt.t_pnl"),
                _rows,
            },
        }));
    }

    /* ---- what to replay ------------------------------------------------ */

    private StackPanel Form()
    {
        _symbol.PlaceholderText = Kit.Say("markets.symbol");
        _symbol.MinWidth = 150;
        _symbol.IsEditable = true;

        /* The timeframes the engine replays, written the way
           MetaTrader writes them - a trader typing M15 somewhere else
           on this desk must not have to learn a second spelling. */
        foreach (var tf in new[] { "M1", "M5", "M15", "M30", "H1", "H4", "D1" })
        {
            _timeframe.Items.Add(tf);
        }
        _timeframe.SelectedIndex = 2;
        _timeframe.MinWidth = 90;

        foreach (var key in Spans) _span.Items.Add(Kit.Say(key.Label));
        _span.SelectedIndex = 2;
        _span.MinWidth = 150;

        _strategy.MinWidth = 180;
        _strategy.IsEditable = true;
        _strategy.PlaceholderText = Kit.Say("strategies.active");

        _run.Content = Kit.Say("history.backtest_run");
        _cancel.Content = Kit.Say("bt.cancel");
        _cancel.IsEnabled = false;
        _run.Click += (_, _) => Program.Safely(Run);
        _cancel.Click += (_, _) => Program.Safely(Cancel);

        _message.Foreground = Kit.Colour("Muted");
        _message.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;

        return new StackPanel
        {
            Spacing = 10,
            Children =
            {
                Kit.Heading("history.backtest"),
                Kit.Note("history.backtest_hint"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _symbol, _timeframe, _strategy },
                },
                Kit.Note("bt.robot_hint"),
                Kit.Heading("bt.period"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _span, _run, _cancel },
                },
                _message,
            },
        };
    }

    /* The spans the web desk offers, each one a number of days back
       from today. "All history" sends nothing and lets the engine
       replay everything it holds. */
    private static readonly (string Label, int Days)[] Spans =
    {
        ("bt.span_today", 1),
        ("bt.span_week", 7),
        ("bt.span_month", 30),
        ("bt.span_q", 90),
        ("bt.span_all", 0),
    };

    private StackPanel Result()
    {
        _state.Foreground = Kit.Colour("Muted");
        _window.Foreground = Kit.Colour("Faint");
        _window.FontFamily = PageKit.Mono;
        _window.FontSize = 12;

        var figures = new Grid();
        for (var i = 0; i < 4; i++)
        {
            figures.ColumnDefinitions.Add(new ColumnDefinition
            {
                Width = new Microsoft.UI.Xaml.GridLength(1, Microsoft.UI.Xaml.GridUnitType.Star),
            });
        }
        Place(figures, Kit.Metric("history.net", _net), 0);
        Place(figures, Kit.Metric("history.trades", _trades), 1);
        Place(figures, Kit.Metric("bt.dd", _dd), 2);
        Place(figures, Kit.Metric("bt.final", _final), 3);

        return new StackPanel
        {
            Spacing = 10,
            Children =
            {
                Kit.Heading("bt.results"),
                Kit.Note("bt.results_hint"),
                _state,
                figures,
                _window,
            },
        };
    }

    private static void Place(Grid grid, Microsoft.UI.Xaml.UIElement cell, int column)
    {
        Grid.SetColumn((Microsoft.UI.Xaml.FrameworkElement)cell, column);
        grid.Children.Add(cell);
    }

    /* ---- running it ----------------------------------------------------- */

    private async Task Run()
    {
        if (_sending) return;

        /* Editable, so what the trader typed counts even when they
           typed something the engine has not listed yet. */
        var symbol = (_symbol.SelectedItem as string ?? _symbol.Text).Trim();
        if (symbol.Length == 0)
        {
            Tell("exec.need_symbol", "Gold");
            return;
        }

        /* The engine wants the strategy as a kind and a name. The
           robot is replayed as a mode rather than as a strategy -
           it is not in the book and has no .py behind it. */
        var strategy = (_strategy.SelectedItem as string ?? _strategy.Text).Trim();
        var robot = strategy.Length == 0
            || string.Equals(strategy, Kit.Say("bt.robot_only"), StringComparison.Ordinal);

        var body = new JsonObject
        {
            ["symbol"] = symbol,
            ["timeframe"] = _timeframe.SelectedItem as string ?? "M15",
            ["strategy"] = new JsonObject
            {
                ["kind"] = robot ? "robot" : "builtin",
                ["name"] = robot ? "robot" : strategy,
            },
        };

        var days = Spans[Math.Clamp(_span.SelectedIndex, 0, Spans.Length - 1)].Days;
        if (days > 0) body["days"] = days;

        _sending = true;
        _run.IsEnabled = false;
        try
        {
            var answer = await Desk.Post("api/backtest", body);
            /* The engine answers "still downloading" for a window it
               does not hold yet. That is not a failure and not a
               success: the download continues behind the answer, and
               the next poll will find the run. */
            Tell(answer is null
                ? "status.engine_down"
                : Auth.Truthy(answer["ok"]) ? "bt.live_running" : "errors.generic",
                Auth.Truthy(answer?["ok"]) ? "Muted" : "Bad");
        }
        finally
        {
            _sending = false;
            _run.IsEnabled = true;
        }
    }

    private async Task Cancel()
    {
        _cancel.IsEnabled = false;
        await Desk.Post("api/backtest/cancel", new JsonObject());
    }

    private void Tell(string key, string token)
    {
        _message.Text = Kit.Say(key);
        _message.Foreground = Kit.Colour(token);
    }

    /* ---- what came back -------------------------------------------------- */

    protected override void Paint(JsonNode? data)
    {
        var run = data?["backtest"] ?? data;
        var running = Auth.Truthy(run?["running"]);

        _cancel.IsEnabled = running;
        _run.IsEnabled = !running && !_sending;
        /* The button says what it is doing, as the web one does -
           a run that takes minutes with an idle-looking button is
           a run the trader will start twice. */
        _run.Content = Kit.Say(running ? "history.backtest_running" : "history.backtest_run");

        /* The strategies the desk actually holds, plus the robot.
           Filled once: replacing the items on every poll would
           shut the list while it was open. */
        if (_strategy.Items.Count == 0)
        {
            foreach (var row in PageKit.Rows(data?["strategies"] ?? data?["strategy"]?["list"]))
            {
                var name = PageKit.Text(row?["name"] ?? row);
                if (name.Length > 0) _strategy.Items.Add(name);
            }

            _strategy.Items.Add(Kit.Say("bt.robot_only"));
        }

        var stats = run?["stats"] ?? run?["summary"];
        _net.Text = PageKit.Show(PageKit.Number(stats?["net"] ?? stats?["profit"]));
        _trades.Text = PageKit.Show(PageKit.Number(stats?["trades"]), 0);
        _dd.Text = PageKit.Show(PageKit.Number(stats?["max_drawdown"] ?? stats?["dd"]));
        _final.Text = PageKit.Show(PageKit.Number(stats?["final_equity"] ?? stats?["equity"]));

        if (running)
        {
            /* A bar count, not a percentage with no denominator. The
               engine reports progress as a fraction; where it does
               not, the page says the run is going and leaves the
               arithmetic alone. */
            var progress = PageKit.Number(run?["progress"]);
            _state.Text = progress is null
                ? Kit.Say("bt.live_running")
                : Kit.Say("bt.live_running") + " \u00b7 " + (progress.Value * 100).ToString("0") + "%";
        }
        else
        {
            _state.Text = Kit.Say(PageKit.Rows(run?["trades"]).Count > 0 ? "bt.done_window" : "bt.empty");
        }

        /* The engine's own curve when it sends one; otherwise the
           running total of the trades in the table, which is the
           same series computed from the same rows. Never both, and
           never a blank chart where a flat line would imply the
           strategy broke even. */
        var curve = new List<double>();
        foreach (var point in PageKit.Rows(run?["equity_curve"]))
        {
            var value = PageKit.Number(point);
            if (value is not null) curve.Add(value.Value);
        }

        if (curve.Count == 0)
        {
            var running2 = 0.0;
            foreach (var row in PageKit.Rows(run?["trades"]))
            {
                var net = PageKit.Number(row?["pnl"] ?? row?["net"] ?? row?["profit"]);
                if (net is null) continue;
                running2 += net.Value;
                curve.Add(running2);
            }
        }

        _curve.Show(curve);
        _curveEmpty.Visibility = curve.Count == 0
            ? Microsoft.UI.Xaml.Visibility.Visible
            : Microsoft.UI.Xaml.Visibility.Collapsed;

        var from = PageKit.Text(run?["from"] ?? run?["start"]);
        var to = PageKit.Text(run?["to"] ?? run?["end"]);
        var symbol = PageKit.Text(run?["symbol"]);
        var timeframe = PageKit.Text(run?["timeframe"]);
        _window.Text = from.Length > 0 && to.Length > 0
            ? $"{symbol} {timeframe} \u00b7 {from} \u2192 {to}".Trim()
            : "";

        var trades = PageKit.Rows(run?["trades"]).Reverse().Take(100);
        Fill(_rows, trades.Select(row => Kit.Row(new[]
        {
            PageKit.Text(row?["opened_at"] ?? row?["when"] ?? row?["ts"]),
            PageKit.Text(row?["side"] ?? row?["type"]),
            PageKit.Show(PageKit.Number(row?["entry"] ?? row?["price_open"])),
            PageKit.Show(PageKit.Number(row?["exit"] ?? row?["price_close"])),
            PageKit.Show(PageKit.Number(row?["pnl"] ?? row?["net"] ?? row?["profit"])),
        }, "Ink")));

        if (_rows.Children.Count == 0) _rows.Children.Add(Kit.Note("bt.no_trades"));
    }
}
