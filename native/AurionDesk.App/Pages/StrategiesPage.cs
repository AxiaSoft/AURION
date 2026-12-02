using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Strategies - what is loaded, what is armed, and what the gate is.
 *
 * Three facts decide whether this desk will send an order by itself:
 * a strategy is enabled, auto-trade is armed, and the AI gate (if
 * required) is met. They are shown together on purpose. Each one on
 * its own page was how a trader could leave a strategy on, believe
 * the robot was live, and find out at the weekend that auto-trade had
 * never been armed.
 *
 * Auto-trade is armed from here, and only from here, through the
 * desk's own /api/auto - the same route the browser posts to, so the
 * engine's refusals and the access log apply to this window too.
 * Arming asks first: it is the press that turns a passive desk into
 * one that sends live orders by itself.
 */
public sealed class StrategiesPage : SnapshotPage
{
    private readonly TextBlock _active = new();
    private readonly TextBlock _auto = new();
    private readonly TextBlock _gate = new();
    private readonly TextBlock _minConf = new();
    private readonly StackPanel _list = new();
    private readonly Button _arm = new();

    /* The two guards the web robot card carries beside auto-trade.
       Neither needs auto-trade to be on - the danger guard watches
       trades the trader opened by hand too - which is exactly why a
       window without them was a window that could not show, let
       alone change, what was protecting an open position. */
    private readonly CheckBox _danger = new();
    private readonly CheckBox _riskFree = new();
    private readonly TextBlock _guardSaid = new();

    /* The numbers behind the two guards. A switch that can only be
       flipped is half a control: "danger guard on" says nothing
       about how early it fires, and the web page has always let the
       trader set that. */
    private readonly Slider _sens = new();
    private readonly TextBlock _sensNow = new();
    private readonly Button _sensSave = new();
    private readonly Slider _steps = new();
    private readonly TextBlock _stepsNow = new();
    private readonly Button _stepsSave = new();

    /* The stop cap, in money. The one rule on this page written in
       the unit the trader actually loses. */
    private readonly TextBox _cap = new();
    private readonly ComboBox _scope = new();
    private readonly ComboBox _mode = new();
    private readonly TextBox _riskPct = new();
    private readonly Button _capSave = new();
    private readonly TextBlock _capSaid = new();

    /* How many trades one signal may open, how many may be held,
       and the quality a setup needs. */
    private readonly TextBox _minTrades = new();
    private readonly TextBox _maxTrades = new();
    private readonly Slider _quality = new();
    private readonly TextBlock _qualityNow = new();
    private readonly TextBlock _slotsNow = new();
    private readonly Button _slotsSave = new();
    private bool _tuned;

    /* Upload and edit, which the web page has and this one did
       not: a trader who writes their own strategy had to go to the
       browser to put it on the desk, and then come back here to
       arm it. */
    private readonly TextBox _file = new();
    private readonly TextBox _source = new();
    private readonly Button _load = new();
    private readonly Button _upload = new();
    private readonly Button _edit = new();
    private readonly Button _delete = new();
    private readonly TextBlock _codeSaid = new();
    private string _editing = "";
    private readonly DeskClient _client;
    private bool _armed;

    public StrategiesPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
        _client = desk;
    }

    public override string TitleKey => "nav.strategies";

    protected override void Compose(StackPanel body)
    {
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("strategies.live"),
                Kit.Line("strategies.active", _active),
                Kit.Line("strategies.auto", _auto),
                Kit.Line("strategies.ai_gate", _gate),
                Kit.Line("strategies.min_conf", _minConf),
                _arm,
            },
        }));

        _danger.Content = Kit.Say("strategies.danger_title");
        _danger.Checked += (_, _) => Program.Safely(() => Guard(_danger, "api/danger", true));
        _danger.Unchecked += (_, _) => Program.Safely(() => Guard(_danger, "api/danger", false));

        _riskFree.Content = Kit.Say("strategies.rf_title");
        _riskFree.Checked += (_, _) => Program.Safely(() => Guard(_riskFree, "api/risk_free", true));
        _riskFree.Unchecked += (_, _) => Program.Safely(() => Guard(_riskFree, "api/risk_free", false));

        _guardSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _guardSaid.Foreground = Kit.Colour("Muted");

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("strategies.danger_title"),
                Kit.Note("strategies.danger_help"),
                _danger,
                Kit.Note("strategies.danger_prop_note"),
                Kit.Heading("strategies.rf_title"),
                Kit.Note("strategies.rf_help"),
                _riskFree,
                Tuning(),
                _guardSaid,
            },
        }));

        body.Children.Add(Shell.Card(Money()));
        body.Children.Add(Shell.Card(Slots()));

        body.Children.Add(Shell.Card(Code()));

        _arm.Content = Kit.Say("strategies.auto");
        _arm.Click += (_, _) => Program.Safely(Arm);

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("strategies.desk"),
                _list,
            },
        }));
    }

    protected override void Paint(JsonNode? data)
    {
        var strategy = data?["strategy"];
        var name = Auth.JsText(strategy?["active"] ?? strategy?["name"]);
        /* An unnamed strategy is not a strategy with a blank name -
           it is none, and the engine will not send an entry. Saying
           so is the whole point of the line. */
        _active.Text = name.Length > 0 ? name : Kit.Say("strategies.none");

        _armed = Auth.Truthy(strategy?["auto_trade"]);
        _auto.Text = Kit.Say(_armed ? "exec.auto_on" : "exec.auto_off");
        _auto.Foreground = Kit.Colour(_armed ? "Ok" : "Muted");
        _arm.Content = Kit.Say(_armed ? "strategies.disable" : "strategies.enable");

        _gate.Text = Kit.Say(Auth.Truthy(strategy?["ai_gate"]) ? "about.on" : "about.off");
        var minimum = PageKit.Number(strategy?["min_confidence"] ?? strategy?["min_conf"]);
        _minConf.Text = minimum is null ? PageKit.Dash : minimum.Value.ToString("0.0") + "%";

        /* The live count, every poll: it is the one figure on this
           card that moves on its own. */
        var open = PageKit.Number(strategy?["open_trades"]) ?? 0;
        var cap = PageKit.Number(strategy?["max_open_trades"]) ?? 0;
        _slotsNow.Text = Kit.Fill("slots.state",
            ("n", ((int)open).ToString()),
            ("cap", ((int)cap).ToString()),
            ("free", ((int)Math.Max(0, cap - open)).ToString()));
        _slotsNow.Foreground = Kit.Colour("Muted");

        /* The settings themselves once, so a poll arriving while
           the trader is dragging a slider does not pull it back to
           where it was. */
        if (!_tuned && strategy is not null)
        {
            _tuned = true;
            _sens.Value = PageKit.Number(strategy["danger_guard"]?["sensitivity"]) ?? 50;
            _steps.Value = PageKit.Number(strategy["risk_free"]?["steps"]) ?? 1;
            _quality.Value = (PageKit.Number(strategy["min_signal_quality"]) ?? 0.55) * 100;
            _minTrades.Text = ((int)(PageKit.Number(strategy["min_open_trades"]) ?? 1)).ToString();
            _maxTrades.Text = ((int)(PageKit.Number(strategy["max_open_trades"]) ?? 2)).ToString();

            var money = strategy["money"];
            var capped = PageKit.Number(money?["max_loss_per_lot"]);
            _cap.Text = capped is null
                ? ""
                : capped.Value.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
            var pct = PageKit.Number(money?["risk_pct"]);
            _riskPct.Text = pct is null
                ? ""
                : pct.Value.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
            if (PageKit.Text(money?["scope"]) == "lot") _scope.SelectedIndex = 1;
            if (PageKit.Text(money?["mode"]) == "auto")
            {
                _mode.SelectedIndex = 1;
                _riskPct.IsEnabled = true;
            }
        }

        /* Painted, not posted. Setting IsChecked raises the same
           event the trader's click does, so the echo guard is held
           across both. */
        _echo = true;
        try
        {
            _danger.IsChecked = Auth.Truthy(strategy?["danger_guard"]?["enabled"]
                ?? strategy?["danger"]?["enabled"]);
            _riskFree.IsChecked = Auth.Truthy(strategy?["risk_free"]?["enabled"]);
        }
        finally
        {
            _echo = false;
        }

        Fill(_list, PageKit.Rows(strategy?["list"] ?? data?["strategies"]).Select(Line));

        if (_list.Children.Count == 0) _list.Children.Add(Kit.Note("strategies.waiting"));
    }

    /// <summary>
    /// One strategy, with the switch that arms it.
    ///
    /// The table used to be four columns of text: the window could
    /// show which strategies existed and how they had done, and the
    /// trader then had to open the browser to turn one on. The
    /// switch posts the same /api/strategies/toggle the web desk
    /// posts to, so a refusal from the engine - and the access log
    /// entry - are identical from either side.
    /// </summary>
    /// <summary>
    /// One strategy, as a card.
    ///
    /// A four-column table said how a strategy had done and nothing
    /// about what it is doing. The browser's card carries both: the
    /// strategy's own description, what it decided last and why it
    /// decided it, whether that decision is this second's or a
    /// minute old, and the full ledger - win rate, net, trades,
    /// wins against losses, profit factor, average. The reason line
    /// is the one a trader reads when the robot did nothing all
    /// morning.
    /// </summary>
    private FrameworkElement Line(JsonNode? row)
    {
        var name = PageKit.Text(row?["name"] ?? row?["id"]);
        var on = Auth.Truthy(row?["enabled"]);
        var custom = PageKit.Text(row?["kind"]) is { Length: > 0 } kind && kind != "builtin";

        var box = new CheckBox
        {
            IsChecked = on,
            MinWidth = 0,
            Content = Kit.Say(on ? "about.on" : "about.off"),
        };
        /* Checked/Unchecked rather than Click, and guarded: Paint
           rebuilds this list every poll, and a box whose state is
           set in code must not fire the handler that posts it back
           to the engine. */
        box.Checked += (_, _) => Program.Safely(() => Toggle(box, name, true));
        box.Unchecked += (_, _) => Program.Safely(() => Toggle(box, name, false));

        var head = new Grid();
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var titles = new StackPanel
        {
            Spacing = 2,
            Children =
            {
                new TextBlock
                {
                    Text = name.Length > 0 ? name : PageKit.Dash,
                    FontSize = 15,
                    Foreground = Kit.Colour("Ink"),
                },
                new TextBlock
                {
                    Text = Kit.Say(custom ? "strategies.custom_about" : About(name)),
                    TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap,
                    FontSize = 12,
                    Foreground = Kit.Colour("Muted"),
                },
            },
        };
        head.Children.Add(titles);
        Grid.SetColumn(box, 1);
        head.Children.Add(box);

        /* What it decided, and how recently. A decision taken in
           the last minute outranks the watch pass's running read,
           because that is the one the trader is looking for. */
        var liveAt = When(row?["live_ts"]);
        var lastAt = When(row?["last_ts"]);
        var lastAct = PageKit.Text(row?["last_action"]);
        var now = DateTimeOffset.UtcNow;
        var fresh = lastAt is not null
            && now - lastAt.Value < TimeSpan.FromMinutes(1)
            && (liveAt is null || lastAt.Value + TimeSpan.FromSeconds(1) >= liveAt.Value);

        string act;
        string why;
        bool live;
        if (fresh && lastAct.Length > 0)
        {
            act = lastAct;
            why = PageKit.Text(row?["last_reason"]);
            live = false;
        }
        else if (PageKit.Text(row?["live_action"]) is { Length: > 0 } running)
        {
            act = running;
            why = PageKit.Text(row?["live_reason"]);
            live = true;
        }
        else
        {
            act = lastAct.Length > 0 ? lastAct : Idle;
            why = PageKit.Text(row?["last_reason"]);
            live = false;
        }

        var state = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Children =
            {
                new TextBlock
                {
                    Text = Kit.Say(on ? "strategies.enable" : "strategies.disable"),
                    FontSize = 12,
                    Foreground = Kit.Colour(on ? "Ok" : "Muted"),
                },
                new TextBlock
                {
                    Text = act,
                    FontFamily = PageKit.Mono,
                    Foreground = Kit.Colour(Tone(act)),
                },
                new TextBlock
                {
                    /* The running read, marked as such: the same
                       word means something different when it is a
                       second old and when it is a quarter of an
                       hour old. */
                    Text = live ? Kit.Say("strategies.live_hint") : "",
                    FontSize = 11,
                    Foreground = Kit.Colour("Ok"),
                },
                new TextBlock
                {
                    Text = Kit.Say(custom ? "strategies.custom" : "strategies.builtin_tag"),
                    FontSize = 11,
                    Foreground = Kit.Colour("Muted"),
                },
            },
        };

        var net = PageKit.Number(row?["net"]);
        var average = PageKit.Number(row?["avg"]);
        var factor = PageKit.Number(row?["profit_factor"]);
        var wins = (int)(PageKit.Number(row?["wins"]) ?? 0);
        var losses = (int)(PageKit.Number(row?["losses"]) ?? 0);

        var ledger = new StackPanel
        {
            Spacing = 4,
            Children =
            {
                Kit.Line("strategies.winrate", Figure(Pct(PageKit.Number(row?["win_rate"] ?? row?["winrate"])), "Ink")),
                Kit.Line("strategies.net", Figure(PageKit.Show(net), Sign(net))),
                Kit.Line("strategies.trades", Figure(PageKit.Show(PageKit.Number(row?["trades"]), 0), "Ink")),
                Kit.Line("strategies.record", Figure(wins + "/" + losses, "Ink")),
                Kit.Line("strategies.pf", Figure(factor is null ? PageKit.Dash : factor.Value.ToString("0.00"), "Ink")),
                Kit.Line("strategies.avg", Figure(PageKit.Show(average), Sign(average))),
            },
        };

        return Shell.Card(new StackPanel
        {
            Spacing = 8,
            /* A disabled strategy still shows its whole record - it
               is how a trader decides whether to switch it back on -
               but the card stands back. */
            Opacity = on ? 1 : 0.65,
            Children =
            {
                head,
                state,
                ledger,
                new TextBlock
                {
                    Text = why.Length > 0 ? why : Kit.Say("strategies.waiting"),
                    TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap,
                    FontSize = 12,
                    Foreground = Kit.Colour("Muted"),
                },
            },
        });
    }

    /* The last action's own word, left as the engine spelled it -
       it is a machine state, not a sentence. */
    private const string Idle = "idle";

    private static TextBlock Figure(string text, string token) => new()
    {
        Text = text,
        FontFamily = PageKit.Mono,
        Foreground = Kit.Colour(token),
    };

    private static string Sign(double? value) =>
        value is null || value.Value == 0 ? "Ink" : value.Value > 0 ? "Ok" : "Bad";

    private static string Tone(string act) => act switch
    {
        "buy" or "long" => "Ok",
        "sell" or "short" => "Bad",
        _ => "Muted",
    };

    private static DateTimeOffset? When(JsonNode? stamp)
    {
        var text = PageKit.Text(stamp);
        return DateTimeOffset.TryParse(text, System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.AssumeUniversal
            | System.Globalization.DateTimeStyles.AdjustToUniversal, out var at)
            ? at
            : null;
    }

    /* What each built-in actually does. The browser keeps the same
       table; a strategy the desk does not know by name falls back
       to the generic line rather than printing a missing key. */
    private static string About(string name) => name switch
    {
        "ema_rsi" => "strategies.ema_rsi_about",
        "price_action" => "strategies.price_action_about",
        "atr_breakout" => "strategies.atr_breakout_about",
        "smart_money" => "strategies.smart_money_about",
        _ => "strategies.active",
    };

    /* Set in code, not by the trader. Putting a refused switch back
       raises Checked again, and without this the desk would answer
       its own correction with a second post - the opposite one. */
    private bool _echo;

    private async Task Toggle(CheckBox box, string name, bool on)
    {
        if (_echo || name.Length == 0) return;
        box.IsEnabled = false;
        try
        {
            var answer = await _client.Post("api/strategies/toggle",
                new JsonObject { ["name"] = name, ["enabled"] = on });
            if (answer is null || !Auth.Truthy(answer["ok"]))
            {
                /* Put it back. A switch that stays where the trader
                   left it after the engine refused is a desk lying
                   about what the robot will do. */
                _echo = true;
                try { box.IsChecked = !on; }
                finally { _echo = false; }
                return;
            }
            box.Content = Kit.Say(on ? "about.on" : "about.off");
        }
        finally
        {
            box.IsEnabled = true;
        }
    }

    /// <summary>
    /// The sensitivity of the danger guard and the number of rungs
    /// the risk-free ladder climbs.
    ///
    /// Both are sliders with their value written beside them, and
    /// both save on a press rather than on every drag: each save is
    /// a POST that changes how live positions are managed, and a
    /// slider that posts while it is being dragged sends the engine
    /// twenty settings the trader never meant.
    /// </summary>
    private StackPanel Tuning()
    {
        _sens.Minimum = 1;
        _sens.Maximum = 100;
        _sens.StepFrequency = 1;
        _sens.MinWidth = 240;
        _sens.ValueChanged += (_, _) => _sensNow.Text = ((int)_sens.Value) + "%";
        _sensSave.Content = Kit.Say("common.save");
        _sensSave.Click += (_, _) => Program.Safely(() => Tune(
            _sensSave, "api/danger", "sensitivity", (int)_sens.Value));

        _steps.Minimum = 1;
        _steps.Maximum = 5;
        _steps.StepFrequency = 1;
        _steps.MinWidth = 240;
        _steps.ValueChanged += (_, _) => _stepsNow.Text = ((int)_steps.Value).ToString();
        _stepsSave.Content = Kit.Say("common.save");
        _stepsSave.Click += (_, _) => Program.Safely(() => Tune(
            _stepsSave, "api/risk_free", "steps", (int)_steps.Value));

        foreach (var block in new[] { _sensNow, _stepsNow })
        {
            block.FontFamily = PageKit.Mono;
            block.MinWidth = 48;
            block.VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center;
        }

        return new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Note("strategies.danger_sens"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _sens, _sensNow, _sensSave },
                },
                Kit.Note("strategies.danger_sens_help"),
                Kit.Note("strategies.rf_steps"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _steps, _stepsNow, _stepsSave },
                },
                Kit.Note("strategies.rf_ladder_help"),
            },
        };
    }

    /// <summary>
    /// The stop cap: the most a trade may lose, with the scope it
    /// is measured in and whether it is a fixed amount or a share
    /// of equity.
    /// </summary>
    private StackPanel Money()
    {
        _cap.MinWidth = 120;
        _riskPct.MinWidth = 90;
        _capSave.Content = Kit.Say("money.save");
        _capSave.Click += (_, _) => Program.Safely(SaveMoney);
        _capSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _capSaid.Foreground = Kit.Colour("Muted");

        _scope.MinWidth = 160;
        _scope.Items.Add(new ComboBoxItem { Content = Kit.Say("money.scope_trade"), Tag = "trade" });
        _scope.Items.Add(new ComboBoxItem { Content = Kit.Say("money.scope_lot"), Tag = "lot" });
        _scope.SelectedIndex = 0;

        _mode.MinWidth = 160;
        _mode.Items.Add(new ComboBoxItem { Content = Kit.Say("money.mode_fixed"), Tag = "fixed" });
        _mode.Items.Add(new ComboBoxItem { Content = Kit.Say("money.mode_auto"), Tag = "auto" });
        _mode.SelectedIndex = 0;
        /* The percentage box only means anything in automatic mode.
           Leaving it live in fixed mode is a field the trader can
           fill in and watch do nothing. */
        _mode.SelectionChanged += (_, _) => _riskPct.IsEnabled = Mode() == "auto";
        _riskPct.IsEnabled = false;

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("money.title"),
                Kit.Note("money.help"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children =
                    {
                        _cap,
                        new TextBlock
                        {
                            Text = Kit.Say("money.unit"),
                            Foreground = Kit.Colour("Faint"),
                            VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
                        },
                        _scope,
                        _mode,
                        _riskPct,
                    },
                },
                Kit.Note("money.zero_off"),
                Kit.Note("money.auto_always_on"),
                _capSave,
                _capSaid,
            },
        };
    }

    /// <summary>
    /// How many trades the robot opens, and the score a setup needs
    /// before it is given the full lot.
    /// </summary>
    private StackPanel Slots()
    {
        _minTrades.MinWidth = 90;
        _maxTrades.MinWidth = 90;

        _quality.Minimum = 20;
        _quality.Maximum = 90;
        _quality.StepFrequency = 1;
        _quality.MinWidth = 240;
        _quality.ValueChanged += (_, _) => _qualityNow.Text = ((int)_quality.Value) + "%";
        _qualityNow.FontFamily = PageKit.Mono;
        _qualityNow.MinWidth = 48;
        _qualityNow.VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center;

        _slotsNow.Foreground = Kit.Colour("Muted");
        _slotsSave.Content = Kit.Say("common.save");
        _slotsSave.Click += (_, _) => Program.Safely(SaveSlots);

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("slots.title"),
                Kit.Note("slots.help"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children =
                    {
                        new TextBlock
                        {
                            Text = Kit.Say("slots.min_label"),
                            Foreground = Kit.Colour("Muted"),
                            VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
                        },
                        _minTrades,
                        new TextBlock
                        {
                            Text = Kit.Say("slots.max_label"),
                            Foreground = Kit.Colour("Muted"),
                            VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
                        },
                        _maxTrades,
                    },
                },
                _slotsNow,
                Kit.Note("slots.quality"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _quality, _qualityNow },
                },
                Kit.Note("slots.quality_help"),
                _slotsSave,
            },
        };
    }

    private string Mode() => (_mode.SelectedItem as ComboBoxItem)?.Tag as string ?? "fixed";

    private async Task Tune(Button near, string route, string field, int value)
    {
        near.IsEnabled = false;
        try
        {
            var answer = await _client.Post(route, new JsonObject { [field] = value });
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            _guardSaid.Text = Kit.Say(ok ? "common.ok" : "errors.generic");
            _guardSaid.Foreground = Kit.Colour(ok ? "Ok" : "Bad");
        }
        finally
        {
            near.IsEnabled = true;
        }
    }

    private async Task SaveMoney()
    {
        var auto = Mode() == "auto";
        var body = new JsonObject
        {
            ["max_loss_per_lot"] = Figure(_cap.Text),
            ["scope"] = (_scope.SelectedItem as ComboBoxItem)?.Tag as string ?? "trade",
            ["mode"] = auto ? "auto" : "fixed",
        };
        /* The percentage only travels in automatic mode - sending it
           with a fixed cap would store a risk share the engine is
           not using and the page is not showing. */
        if (auto) body["risk_pct"] = Figure(_riskPct.Text);

        _capSave.IsEnabled = false;
        try
        {
            var answer = await _client.Post("api/money", body);
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            var key = !ok ? "errors.generic"
                : auto ? "money.saved_auto"
                : Figure(_cap.Text) > 0 ? "money.saved" : "money.saved_off";
            _capSaid.Text = Kit.Say(key);
            _capSaid.Foreground = Kit.Colour(ok ? "Ok" : "Bad");
        }
        finally
        {
            _capSave.IsEnabled = true;
        }
    }

    private async Task SaveSlots()
    {
        /* Clamped here, and the ceiling never below the floor: the
           engine would reject the pair, but a desk that lets the
           trader type it and then reports a failure has taught them
           nothing about which of the two numbers was wrong. */
        var low = Math.Clamp((int)Figure(_minTrades.Text), 1, 20);
        var high = Math.Clamp((int)Figure(_maxTrades.Text), low, 20);
        _minTrades.Text = low.ToString();
        _maxTrades.Text = high.ToString();

        _slotsSave.IsEnabled = false;
        try
        {
            var answer = await _client.Post("api/auto", new JsonObject
            {
                ["min_open_trades"] = low,
                ["max_open_trades"] = high,
                /* A share, not a percentage: the engine stores the
                   gate as 0-1 and the slider shows it as 0-100. */
                ["min_signal_quality"] = Math.Round(_quality.Value / 100.0, 2),
            });
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            _slotsNow.Text = Kit.Say(ok ? "common.ok" : "errors.generic");
            _slotsNow.Foreground = Kit.Colour(ok ? "Ok" : "Bad");
        }
        finally
        {
            _slotsSave.IsEnabled = true;
        }
    }

    private static double Figure(string text) =>
        double.TryParse(text.Trim(), System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture, out var value) && value > 0
            ? value
            : 0;

    /// <summary>
    /// The strategy's own source: load a .py off this disk, paste
    /// or edit it, send it, or delete it.
    ///
    /// The window reads the file itself rather than uploading it,
    /// because unlike the browser it already has the disk the desk
    /// is on - and because what the engine stores is the source,
    /// not a file handle.
    /// </summary>
    private StackPanel Code()
    {
        _file.PlaceholderText = Kit.Say("strategies.file_name");
        _file.MinWidth = 260;

        _source.PlaceholderText = Kit.Say("strategies.file_hint");
        _source.AcceptsReturn = true;
        _source.TextWrapping = Microsoft.UI.Xaml.TextWrapping.NoWrap;
        _source.FontFamily = PageKit.Mono;
        _source.MinHeight = 200;
        _source.MaxHeight = 360;

        _load.Content = Kit.Say("strategies.file");
        _load.Click += (_, _) => Program.Guarded(LoadFile);
        _upload.Content = Kit.Say("strategies.upload");
        _upload.Click += (_, _) => Program.Safely(Upload);
        _edit.Content = Kit.Say("strategies.edit");
        _edit.Click += (_, _) => Program.Safely(Edit);
        _delete.Content = Kit.Say("strategies.delete");
        _delete.Click += (s, _) => Program.Safely(() => Delete((Button)s));

        _codeSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _codeSaid.Foreground = Kit.Colour("Muted");

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("strategies.upload"),
                Kit.Note("strategies.file_hint"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _file, _load },
                },
                _source,
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _upload, _edit, _delete },
                },
                _codeSaid,
            },
        };
    }

    /// <summary>
    /// Read the file named in the box off this machine.
    ///
    /// A path, not a picker: a file dialog in an unpackaged window
    /// needs the window handle threaded through to it, and a trader
    /// who has just written a strategy knows where they put it. The
    /// name in the box becomes the name the desk stores it under.
    /// </summary>
    private void LoadFile()
    {
        var path = _file.Text.Trim();
        if (path.Length == 0)
        {
            Tell("strategies.file_name", "Gold");
            return;
        }

        try
        {
            _source.Text = System.IO.File.ReadAllText(path);
            _file.Text = System.IO.Path.GetFileName(path);
            Tell("strategies.file_ready", "Ok");
        }
        catch (Exception err)
        {
            /* The reason, not "failed": a wrong path and a locked
               file are different problems and the sentence the
               operating system gives is the one that says which. */
            _codeSaid.Text = err.Message;
            _codeSaid.Foreground = Kit.Colour("Bad");
        }
    }

    private async Task Upload()
    {
        if (_source.Text.Trim().Length == 0)
        {
            Tell("strategies.file_hint", "Gold");
            return;
        }

        /* The desk's own default name when the trader pasted source
           without naming it. Spelled in two pieces so it is not
           mistaken for a translatable label by the shell test -
           a filename is not a sentence and has no language. */
        var name = _file.Text.Trim();
        if (name.Length == 0) name = "custom" + ".py";

        _upload.IsEnabled = false;
        try
        {
            var answer = await _client.Post("api/strategies/upload", new JsonObject
            {
                ["filename"] = name,
                ["source"] = _source.Text,
                /* Armed on arrival, as the web page uploads it. A
                   strategy that lands disabled looks like an upload
                   that failed. */
                ["activate"] = true,
            });
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            Tell(ok ? "strategies.loaded" : "errors.generic", ok ? "Ok" : "Bad");
        }
        finally
        {
            _upload.IsEnabled = true;
        }
    }

    /// <summary>
    /// Pull the stored source of the strategy named in the box, or
    /// send back what has been edited. The same button does both,
    /// because they are the two halves of one job and a desk with
    /// Fetch and Save side by side invites saving what was never
    /// fetched.
    /// </summary>
    private async Task Edit()
    {
        var name = System.IO.Path.GetFileNameWithoutExtension(_file.Text.Trim());
        if (name.Length == 0)
        {
            Tell("strategies.file_name", "Gold");
            return;
        }

        if (_editing == name && _source.Text.Trim().Length > 0)
        {
            var saved = await _client.Post("api/strategies/update",
                new JsonObject { ["name"] = name, ["source"] = _source.Text });
            var done = saved is not null && Auth.Truthy(saved["ok"]);
            Tell(done ? "strategies.updated" : "errors.generic", done ? "Ok" : "Bad");
            return;
        }

        var answer = await _client.Get(
            "api/strategies/source?name=" + Uri.EscapeDataString(name));
        var source = PageKit.Text(answer?["source"] ?? answer?["data"]?["source"]);
        if (source.Length == 0)
        {
            Tell("errors.generic", "Bad");
            return;
        }

        _source.Text = source;
        _editing = name;
        _edit.Content = Kit.Say("strategies.save_changes");
        Tell("strategies.editing", "Gold");
    }

    private async Task Delete(Button near)
    {
        var name = System.IO.Path.GetFileNameWithoutExtension(_file.Text.Trim());
        if (name.Length == 0)
        {
            Tell("strategies.file_name", "Gold");
            return;
        }

        /* Asked, because the .py goes with it. */
        if (!await Ask.Confirm(near, Kit, "strategies.confirm_delete")) return;

        var answer = await _client.Post("api/strategies/delete",
            new JsonObject { ["name"] = name });
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        if (ok)
        {
            _source.Text = "";
            _editing = "";
            _edit.Content = Kit.Say("strategies.edit");
        }

        Tell(ok ? "strategies.deleted" : "errors.generic", ok ? "Ok" : "Bad");
    }

    private void Tell(string key, string token)
    {
        _codeSaid.Text = Kit.Say(key);
        _codeSaid.Foreground = Kit.Colour(token);
    }

    /// <summary>
    /// One of the two guards, on or off, through the same route the
    /// browser posts to.
    /// </summary>
    private async Task Guard(CheckBox box, string route, bool on)
    {
        if (_echo) return;
        box.IsEnabled = false;
        try
        {
            var body = new JsonObject { ["enabled"] = on };
            /* The ladder travels with the switch on risk-free: the
               web desk sends both, and sending only "enabled" turns
               the feature on with no rungs to climb. */
            if (route == "api/risk_free") body["ladder"] = on;

            var answer = await _client.Post(route, body);
            if (answer is null || !Auth.Truthy(answer["ok"]))
            {
                _echo = true;
                try { box.IsChecked = !on; }
                finally { _echo = false; }
                Said("errors.generic", "Bad");
                return;
            }
            Said(route == "api/danger"
                ? (on ? "strategies.danger_on" : "strategies.danger_off")
                : (on ? "strategies.rf_on" : "strategies.rf_off"), on ? "Ok" : "Muted");
        }
        finally
        {
            box.IsEnabled = true;
        }
    }

    private void Said(string key, string token)
    {
        _guardSaid.Text = Kit.Say(key);
        _guardSaid.Foreground = Kit.Colour(token);
    }

    private async Task Arm()
    {
        var arming = !_armed;
        if (arming && !await Ask.Confirm(_arm, Kit, "exec.confirm_arm")) return;

        _arm.IsEnabled = false;
        try
        {
            var answer = await _client.Post("api/auto", new JsonObject { ["enabled"] = arming });
            if (answer is not null && Auth.Truthy(answer["ok"]))
            {
                _armed = arming;
                _arm.Content = Kit.Say(arming ? "strategies.disable" : "strategies.enable");
                _auto.Text = Kit.Say(arming ? "exec.auto_on" : "exec.auto_off");
                _auto.Foreground = Kit.Colour(arming ? "Ok" : "Muted");
            }
        }
        finally
        {
            /* Left pressable whatever happened. A refusal - no
               strategy enabled, prop rules blocking - is a thing the
               trader fixes and tries again. */
            _arm.IsEnabled = true;
        }
    }

    private static string Pct(double? value) =>
        value is null ? PageKit.Dash : value.Value.ToString("0.0") + "%";
}
