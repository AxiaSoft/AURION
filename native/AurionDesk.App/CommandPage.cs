using System.Text.Json.Nodes;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Aurion.Desk.App;

/*
 * Command - the first page of the desk, natively.
 *
 * Three cards, each answering a question a trader actually asks on
 * opening the window: is the engine there, is this build the one that
 * is running, and how long is this desk supported for.
 *
 * It polls /api/health every five seconds. Not a socket, deliberately,
 * and not faster: the engine light is the thing most likely to be
 * wrong in an interesting way, and the web desk learned this the hard
 * way - an engine that is merely busy (a backtest, a few thousand
 * candles being written) used to make the light flash on and off
 * against a process that had not gone anywhere. The desk reports
 * "busy" as its own state for exactly that reason, and this shows it
 * rather than rounding it down to offline.
 */
public sealed class CommandPage : IPage
{
    private readonly Shell _shell;
    private readonly string _lang;
    private readonly DeskClient _desk;


    /* The masthead, the risk pair and the connect banner, which
       the web Command Centre leads with and this page did not
       have. */
    private readonly TextBlock _accountType = new();
    private readonly TextBlock _accountId = new();
    private readonly TextBlock _profitPct = new();
    private readonly StackPanel _wizard = new();
    private readonly StackPanel _risk = new();
    private readonly TextBlock _dailyPl = new();
    private readonly TextBlock _drawdown = new();
    private readonly TextBlock _dailyLimit = new();
    private readonly TextBlock _ddLimit = new();

    /* The account, as the web desk's Command view leads with it:
       equity and floating P/L given the room, the reference figures
       under them, the open book below that. Retiring the separate
       Risk and Execution views into this page is what the browser
       client did, and the window follows rather than keeping two
       rail items nothing else in the product has. */
    private readonly TextBlock _equity = new();
    private readonly TextBlock _profit = new();
    private readonly TextBlock _balance = new();
    private readonly TextBlock _margin = new();
    private readonly TextBlock _free = new();
    private readonly TextBlock _leverage = new();
    private readonly TextBlock _login = new();
    private readonly TextBlock _server = new();
    private readonly StackPanel _positions = new();
    private readonly StackPanel _strategies = new();

    private readonly LiveSocket _live = new();
    private DispatcherQueueTimer? _timer;
    private DispatcherQueue? _queue;

    public CommandPage(Shell shell, string lang, DeskClient desk, Session session)
    {
        _shell = shell;
        _lang = lang;
        _desk = desk;

        /* The stream carries the session the window is signed in
           with, read at connect time rather than captured once: the
           socket outlives a sign-in and would otherwise spend the
           session reconnecting with the empty token it was built
           with. */
        _live.Token = () => session.SignedIn ? session.Token : null;
    }

    public string TitleKey => "nav.command";

    /// <summary>Called when the state the top bar shows has changed.</summary>
    public event Action<string>? EngineStateChanged;

    /// <summary>
    /// The snapshot this page just read, for the header.
    ///
    /// One poll, as designed: the bar's bridge light, tape, equity and
    /// kill state come from the same answer the page is painting
    /// itself from, so the two can never disagree about a market the
    /// trader is looking at in both places at once.
    /// </summary>
    public event Action<JsonNode?>? Snapshotted;

    public UIElement Build()
    {
        var kit = new PageKit(_shell, _lang);

        var cards = new StackPanel { Spacing = 14 };
        cards.Children.Add(_shell.Card(Wizard(kit)));
        cards.Children.Add(_shell.Card(Money(kit)));
        cards.Children.Add(_shell.Card(Risk(kit)));
        cards.Children.Add(_shell.Card(Reference(kit)));
        cards.Children.Add(_shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                kit.Heading("command.positions"),
                kit.Head("exec.ticket", "markets.symbol", "exec.type", "exec.volume", "command.profit"),
                _positions,
            },
        }));
        cards.Children.Add(_shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { kit.Heading("strategies.live"), _strategies },
        }));
        /* The engine state, the build and the support window used
           to have a card each at the bottom of this page. None of
           the three is on the web Command Centre: the engine is the
           light in the top bar, the build lives in Settings →
           Update, and the support window is a fact on the About
           page. Three cards of chrome under the one screen a trader
           watches their money on was the native desk's own
           invention, so they are gone. */

        var page = new ScrollViewer
        {
            Content = cards,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
        };

        /* Start listening only once the page is on screen, and stop
           when it leaves: a timer or a socket that outlives its view
           is a view that gets updated after it is gone. */
        /* Started on Loaded as well as by the window, because either
           can come first - but never stopped on Unloaded. This poll
           is not just this page's: it is what the engine light in
           the top bar is painted from, and a light that only tells
           the truth while you happen to be standing on the Command
           page is worse than no light. Everything else in the window
           still stops when it leaves the screen. */
        page.Loaded += (_, _) => Program.Guarded(() => Start(page.DispatcherQueue));
        return page;
    }

    /// <summary>
    /// The banner that says the desk has no live terminal, and the
    /// four steps that fix it.
    ///
    /// Hidden the moment an EA is attached and back when the last
    /// one goes, exactly as the web banner behaves: it is the first
    /// thing a new install needs and the last thing a working desk
    /// should carry.
    /// </summary>
    private StackPanel Wizard(PageKit kit)
    {
        _wizard.Spacing = 8;
        _wizard.Children.Add(kit.Heading("command.ready"));
        _wizard.Children.Add(new TextBlock
        {
            Text = Say("command.hero"),
            FontSize = 18,
            Foreground = _shell.Text("Ink"),
            TextWrapping = TextWrapping.Wrap,
        });
        _wizard.Children.Add(kit.Note("command.connect_hint"));
        _wizard.Children.Add(kit.Heading("wizard.title"));
        _wizard.Children.Add(Step(kit, 1, "wizard.step1"));
        _wizard.Children.Add(Step(kit, 2, "wizard.step2"));
        _wizard.Children.Add(Step(kit, 3, "wizard.step3"));
        _wizard.Children.Add(Step(kit, 4, "wizard.step4"));
        _wizard.Children.Add(kit.Note("status.ea_file_hint"));
        return _wizard;
    }

    private StackPanel Step(PageKit kit, int number, string key) => new()
    {
        Orientation = Orientation.Horizontal,
        Spacing = 10,
        Children =
        {
            new TextBlock
            {
                Text = number.ToString(),
                FontFamily = PageKit.Mono,
                FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                Foreground = _shell.Text("Accent"),
                MinWidth = 18,
            },
            kit.Note(key),
        },
    };

    /// <summary>
    /// The two figures that can end an account, each against the
    /// limit it is measured on.
    ///
    /// Only drawn while the prop guard is on. With it off the
    /// engine stops computing them, and two bars at nought would be
    /// reporting a measurement nobody took.
    /// </summary>
    private StackPanel Risk(PageKit kit)
    {
        _risk.Spacing = 6;
        _risk.Children.Add(kit.Heading("risk.sec_limits"));
        _risk.Children.Add(kit.Line("command.daily_pl", _dailyPl));
        _risk.Children.Add(_dailyLimit);
        _risk.Children.Add(kit.Line("command.drawdown", _drawdown));
        _risk.Children.Add(_ddLimit);

        foreach (var note in new[] { _dailyLimit, _ddLimit })
        {
            note.FontSize = 11;
            note.Foreground = _shell.Text("Faint");
            note.HorizontalAlignment = HorizontalAlignment.Right;
        }

        return _risk;
    }

    /// <summary>
    /// The two figures a trader opens the desk for. They are bigger
    /// than everything else on the page on purpose: equity and the
    /// day's floating P/L are read from across the room, and the
    /// leverage is looked up once a month.
    /// </summary>
    private StackPanel Money(PageKit kit)
    {
        _equity.FontSize = 30;
        _equity.FontFamily = PageKit.Mono;
        _equity.Foreground = _shell.Text("Ink");
        _profit.FontSize = 20;
        _profit.FontFamily = PageKit.Mono;

        var figures = new Grid();
        figures.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new GridLength(1, GridUnitType.Star),
        });
        figures.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new GridLength(1, GridUnitType.Star),
        });

        var left = kit.Metric("command.equity", _equity);
        var right = kit.Metric("command.profit", _profit);
        Grid.SetColumn(left, 0);
        Grid.SetColumn(right, 1);
        figures.Children.Add(left);
        figures.Children.Add(right);

        /* Who the account is, above the money. The web masthead
           carries the type on one line and the broker, server,
           margin mode and leverage on the next - read together,
           because "is this the funded account or the demo" is the
           question behind every figure under it. */
        _accountType.FontSize = 13;
        _accountType.CharacterSpacing = 40;
        _accountType.Foreground = _shell.Text("Muted");
        _accountId.FontSize = 12;
        _accountId.Foreground = _shell.Text("Faint");
        _accountId.TextWrapping = TextWrapping.Wrap;

        /* The share of the balance, beside the amount and never
           under it: "+139.61" alone does not say whether that is a
           good day or a rounding error. */
        _profitPct.FontFamily = PageKit.Mono;
        _profitPct.FontSize = 12;

        return new StackPanel
        {
            Spacing = 10,
            Children = { _accountType, _accountId, figures, _profitPct },
        };
    }

    private StackPanel Reference(PageKit kit) => new()
    {
        Spacing = 6,
        Children =
        {
            kit.Heading("command.title_account"),
            kit.Line("command.balance", _balance),
            kit.Line("command.margin", _margin),
            kit.Line("command.free_margin", _free),
            kit.Line("command.leverage", _leverage),
        },
    };

    /* ---- the poll ------------------------------------------------------ */

    private void Start(DispatcherQueue queue)
    {
        if (_timer is not null) return;
        _queue = queue;

        /* Two sources, and they are not redundant.
         *
         * The socket is a proxy of the engine's own stream, so it
         * reports a death the moment the connection drops - seconds
         * ahead of any poll. But it only runs once there is a
         * session, and it says nothing about the build or the
         * support window. The poll answers those, and covers the
         * window before sign-in. Whichever speaks last wins, which
         * is right: both are reporting the same engine, and the
         * fresher answer is the true one. */
        /* Trades, spoken. The web desk makes a sound and raises a
           Windows notification when money moves and stays silent
           for everything else; a native window that said nothing
           was the one place a filled order could pass unnoticed. */
        _live.Message += frame => Post(() => Announce(frame));

        _live.EngineState += state => Post(() => ShowEngine(state));
        _live.Start();

        _timer = queue.CreateTimer();
        _timer.Interval = TimeSpan.FromSeconds(5);
        _timer.Tick += (_, _) => Program.Safely(Refresh);
        _timer.Start();
        _ = Refresh();
    }

    private void Stop()
    {
        _timer?.Stop();
        _timer = null;
        _live.Stop();
    }

    /// <summary>
    /// Socket frames arrive on a thread-pool thread; XAML may only be
    /// touched on the one that made it.
    /// </summary>
    private void Post(Action work) => _queue?.TryEnqueue(() => work());

    /// <summary>
    /// A trade opened or closed: say so out loud, and in Windows.
    ///
    /// Only trades. Status frames - reconnects, saved settings,
    /// refusals - stay silent on purpose: a sound that fires for
    /// everything is a sound the trader learns to ignore, and the
    /// one it needs to carry is the fill.
    /// </summary>
    private void Announce(JsonNode? frame)
    {
        if (Auth.JsText(frame?["type"]) != "trade") return;

        var trade = frame?["data"] ?? frame;
        var kind = Auth.JsText(trade?["kind"]);
        if (kind.Length == 0) return;

        var result = Auth.JsText(trade?["result"]);
        /* A scratch is still an exit worth seeing, but it is not
           news - it gets the quiet sound, as on the web desk. */
        var slot = kind == "entry" ? "entry"
            : result == "flat" ? "notice"
            : result == "loss" ? "loss"
            : "profit";
        Chime.Event(slot);

        if (!Prefs.Flag("windows", true)) return;

        var symbol = Auth.JsText(trade?["symbol"]);
        var side = Auth.JsText(trade?["side"]).ToUpperInvariant();
        var title = I18n.T(_lang, kind == "entry" ? "notify.entry"
            : result == "loss" ? "notify.exit_loss"
            : result == "flat" ? "notify.exit_flat"
            : "notify.exit_profit");
        var body = (side + " " + symbol).Trim();
        Chime.Toast(title, body.Length > 0 ? body : title);
    }

    /// <summary>
    /// The engine, in the desk's own three states. Busy counts as up,
    /// the same as it does in the web desk: an engine that answered
    /// seconds ago and is quiet right now - saving candles, running a
    /// backtest, waiting on a MetaTrader call - has not gone
    /// anywhere, and painting it dead is what made the light flash
    /// while the terminal reconnected. The distinction survives in
    /// the colour of the chip, not in the sentence.
    /// </summary>
    private void ShowEngine(string state)
    {
        EngineStateChanged?.Invoke(state.Length == 0 ? "offline" : state);
    }

    /// <summary>
    /// Begin watching the desk now, before this page has ever been
    /// shown. The window calls this so the bar's engine light is
    /// live on the licence gate too - the first screen a trader
    /// sees, and the one where "is the engine up" is the question
    /// they actually have.
    /// </summary>
    public void Watch(DispatcherQueue queue) => Start(queue);

    /// <summary>
    /// Read it all again, for the header's refresh. The same work
    /// the timer does, so there is still only one poll and still only
    /// one answer on screen.
    /// </summary>
    public Task ReadNow() => Refresh();

    /// <summary>The engine's notifications, for the header's bell.</summary>
    public event Action<System.Text.Json.Nodes.JsonArray>? Noted;

    private async Task Refresh()
    {
        var health = await _desk.Health();
        if (health is null)
        {
            /* The desk itself is not answering, which is a different
               fault from the engine being down - but there is no
               honest way to report the engine when the thing that
               would know is silent, so it reads as down and the
               window says nothing it cannot support. */
            ShowEngine("offline");
            return;
        }

        ShowEngine(Text(health["engine"]));

        /* Behind the session gate, so before the gate is passed this
           answers auth_required and the header stays as it is. That
           is the truth: there is no account yet to have an equity. */
        var snapshot = (await _desk.Snapshot())?["data"];
        Snapshotted?.Invoke(snapshot);

        /* The bell's notes ride on the same poll. A second timer for
           them would mean two clocks disagreeing about how old the
           header is. */
        var notes = (await _desk.Get("api/notify"))?["data"] as System.Text.Json.Nodes.JsonArray;
        if (notes is not null) Noted?.Invoke(notes);
        ShowAccount(snapshot);

    }

    /// <summary>
    /// The account, the book and the live strategies, from the one
    /// snapshot the header is already reading. Nothing here is
    /// computed: a win rate or an exposure worked out in this window
    /// would eventually disagree with the engine's own, and the
    /// trader would have no way of telling which to believe.
    /// </summary>
    private void ShowAccount(JsonNode? snap)
    {
        var kit = new PageKit(_shell, _lang);
        var mt5 = snap?["mt5"];
        var account = mt5?["account"];
        var currency = Text(account?["currency"]);

        _equity.Text = Figure(account?["equity"], currency);
        var profit = PageKit.Number(account?["profit"]);
        _profit.Text = Figure(account?["profit"], currency);
        /* The only colour on the page, and only on this one figure.
           Green and red everywhere means nothing anywhere. */
        _profit.Foreground = _shell.Text(profit is null ? "Muted" : (profit >= 0 ? "Ok" : "Bad"));

        _balance.Text = Figure(account?["balance"], currency);
        _margin.Text = Figure(account?["margin"], currency);
        _free.Text = Figure(account?["margin_free"] ?? account?["free_margin"], currency);
        var leverage = PageKit.Number(account?["leverage"]);
        _leverage.Text = leverage is null ? PageKit.Dash : "1:" + PageKit.Show(leverage, 0);
        _login.Text = Nonempty(Text(account?["login"]));
        _server.Text = Nonempty(Text(account?["server"]));

        /* The identity band. Only the parts the broker actually
           sent: a trailing separator with nothing after it reads as
           a field that failed to load. */
        var label = Text(account?["account_label"] ?? account?["account_type"]);
        _accountType.Text = label.Length > 0 ? label : Say("command.title_account");

        var bits = new List<string>();
        foreach (var part in new[]
                 {
                     Text(account?["company"]),
                     Text(account?["server"]),
                     Text(account?["margin_mode"]),
                     leverage is null ? "" : "1:" + PageKit.Show(leverage, 0),
                 })
        {
            if (part.Length > 0) bits.Add(part);
        }

        _accountId.Text = string.Join(" \u00b7 ", bits);

        var balance = PageKit.Number(account?["balance"]) ?? 0;
        var share = balance > 0 && profit is not null ? profit.Value / balance * 100 : (double?)null;
        _profitPct.Text = share is null ? PageKit.Dash : share.Value.ToString("+0.00;-0.00;0.00") + "%";
        _profitPct.Foreground = _shell.Text(share is null ? "Muted" : share >= 0 ? "Ok" : "Bad");

        /* The banner goes when a bridge chart is attached, and
           comes back when the last one is removed. */
        var agents = PageKit.Rows(mt5?["agents"]);
        _wizard.Visibility = agents.Count > 0 ? Visibility.Collapsed : Visibility.Visible;

        var prop = snap?["prop"];
        var propOn = prop is not null && !Truthy(prop["disabled"])
            && Text(prop["enabled"]) != "false";
        _risk.Visibility = propOn ? Visibility.Visible : Visibility.Collapsed;

        if (propOn)
        {
            var profile = prop?["profile"];
            Meter(_dailyPl, _dailyLimit,
                PageKit.Number(prop?["daily_pl_pct"]),
                PageKit.Number(profile?["max_daily_loss_pct"]));
            Meter(_drawdown, _ddLimit,
                PageKit.Number(prop?["drawdown_pct"]),
                PageKit.Number(profile?["max_drawdown_pct"]));
        }

        var positions = PageKit.Rows(snap?["positions"] ?? mt5?["positions"]);
        _positions.Children.Clear();
        foreach (var row in positions.Take(50))
        {
            _positions.Children.Add(kit.Row(new[]
            {
                Text(row?["ticket"]),
                Text(row?["symbol"]),
                Text(row?["type"]),
                PageKit.Show(PageKit.Number(row?["volume"])),
                PageKit.Show(PageKit.Number(row?["profit"])),
            }, "Ink"));
        }
        if (_positions.Children.Count == 0) _positions.Children.Add(kit.Note("status.no_positions"));

        var strategies = PageKit.Rows(snap?["strategy"]?["live"] ?? snap?["strategies"]);
        _strategies.Children.Clear();
        foreach (var row in strategies.Take(20))
        {
            _strategies.Children.Add(kit.Row(new[]
            {
                Text(row?["name"] ?? row?["id"]),
                Text(row?["symbol"]),
                Text(row?["signal"] ?? row?["state"]),
            }, "Ink"));
        }
        if (_strategies.Children.Count == 0) _strategies.Children.Add(kit.Note("strategies.none"));
    }

    /// <summary>
    /// One risk figure against the limit it is measured on.
    ///
    /// The limit is spelled out rather than drawn as a bar: a bar
    /// in a text row would be the one chart on the page with no
    /// axis, and "3.10% of 5.00% allowed" is the sentence a trader
    /// reads out loud anyway.
    /// </summary>
    private void Meter(TextBlock figure, TextBlock note, double? used, double? limit)
    {
        figure.Text = used is null
            ? PageKit.Dash
            : used.Value.ToString("+0.00;-0.00;0.00") + "%";

        if (limit is null or <= 0)
        {
            note.Text = Say("risk.no_limit");
            figure.Foreground = _shell.Text("Ink");
            return;
        }

        note.Text = I18n.T(_lang, "risk.of_limit", new[]
        {
            new KeyValuePair<string, string>("n",
                limit.Value.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture) + "%"),
        });

        /* Red once the allowance is spent, amber from three
           quarters of it. The trader needs the warning before the
           account is closed, not at the moment it is. */
        var spent = used is null ? 0 : Math.Abs(used.Value) / limit.Value;
        figure.Foreground = _shell.Text(spent >= 1 ? "Bad" : spent >= 0.75 ? "Gold" : "Ink");
    }

    private static string Figure(JsonNode? node, string currency)
    {
        var value = PageKit.Number(node);
        if (value is null) return PageKit.Dash;
        return (PageKit.Show(value) + " " + currency).Trim();
    }

    private static string Nonempty(string text) => text.Length > 0 ? text : PageKit.Dash;

    private static string Text(JsonNode? node) => Auth.JsText(node);

    private static bool Truthy(JsonNode? node) => Auth.Truthy(node);

    private string Say(string dotted) => I18n.T(_lang, dotted);
}
