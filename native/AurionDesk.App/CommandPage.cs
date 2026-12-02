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
    private readonly Grid _strategyGrid = new() { ColumnSpacing = 14, RowSpacing = 14 };

    /* The masthead's units and the chip the share of the balance is
       drawn in: the web puts the currency one step down from the
       amount and the percentage in a pill beside it, not on a line
       of its own. */
    private readonly TextBlock _equityUnit = new();
    private readonly TextBlock _profitUnit = new();
    private readonly Border _pctChip = new();

    /* The two gauges, and the pair they sit in. */
    private Gauge? _daily;
    private Gauge? _down;
    private Grid? _pair;
    private Border? _riskCard;

    /* The hero: the three lights and the way to the settings page. */
    private readonly StackPanel _heroChips = new();
    private readonly TextBlock _engineChip = new();
    private readonly TextBlock _mt5Chip = new();
    private readonly TextBlock _eaChip = new();
    private readonly TextBlock _ingest = new();
    private readonly Button _verify = new();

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

        /* The order the web Command Centre is written in: the
           connect hero, the masthead, risk beside reference, the
           open book at full width, then the live strategies. */
        cards.Children.Add(Hero(kit));
        cards.Children.Add(_shell.Card(Masthead(kit)));

        _riskCard = _shell.Card(RiskPanel(kit));
        var refCard = _shell.Card(ReferencePanel(kit));
        _pair = new Grid { ColumnSpacing = 14, RowSpacing = 14 };
        _pair.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1.35, GridUnitType.Star) });
        _pair.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        _pair.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        _pair.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        Grid.SetColumn(_riskCard, 0);
        Grid.SetColumn(refCard, 1);
        _pair.Children.Add(_riskCard);
        _pair.Children.Add(refCard);
        cards.Children.Add(_pair);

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
        /* The live strategies, as cards in two columns - .grid.g-2
           in the browser, which is the one place on this page the
           stylesheet does ask for a grid. */
        _strategies.Spacing = 14;
        cards.Children.Add(_shell.Card(new StackPanel
        {
            Spacing = 12,
            Children = { Section(kit, "strategies.live"), _strategyGrid },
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

        /* The stylesheet's breakpoints for this page, read off
           app.css: the risk pair becomes one column under 1001,
           the two gauges inside it stack under 761, and the hero
           stacks with the rest at 900. */
        page.SizeChanged += (_, e) => Program.Guarded(() => Fit(e.NewSize.Width));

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

    /// <summary>Lay the page out for the width it has got.</summary>
    private void Fit(double width)
    {
        if (width > 0) _width = width;
        width = _width > 0 ? _width : 1280;

        if (_pair is not null && _riskCard is not null)
        {
            /* One column under 1001, and the risk card is only in
               the grid at all while the prop guard is on - with it
               off the account panel must not stretch to fill half
               a two-column row on its own (.ccx-pair.is-solo). */
            var solo = _riskCard.Visibility == Visibility.Collapsed;
            var side = width >= 1001 && !solo;

            _pair.ColumnDefinitions[1].Width = side
                ? new GridLength(1, GridUnitType.Star)
                : new GridLength(0);

            foreach (var child in _pair.Children)
            {
                if (child is not FrameworkElement card) continue;
                var second = !ReferenceEquals(card, _riskCard);
                Grid.SetColumn(card, side && second ? 1 : 0);
                Grid.SetRow(card, !side && second && !solo ? 1 : 0);
            }
        }

        _daily?.Side(width >= 761);
        _down?.Side(width >= 761);
        _hero?.Side(width >= 900);
    }

    private Spread? _hero;

    /// <summary>The width the page was last laid out for.</summary>
    private double _width;

    /// <summary>
    /// The connect banner: what the desk is waiting for, and the
    /// four steps that fix it.
    ///
    /// Hidden the moment an EA is attached and back when the last
    /// one goes, exactly as the web banner behaves: it is the first
    /// thing a new install needs and the last thing a working desk
    /// should carry.
    /// </summary>
    private FrameworkElement Hero(PageKit kit)
    {
        var copy = new StackPanel { Spacing = 0, Padding = new Thickness(4, 8, 4, 8) };
        copy.Children.Add(new TextBlock
        {
            Text = Say("command.ready"),
            FontSize = 12,
            CharacterSpacing = kit.Latin ? 140 : 0,
            Foreground = _shell.Text("Gold"),
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, 0, 0, 10),
        });
        copy.Children.Add(new TextBlock
        {
            Text = Say("command.hero"),
            FontSize = 32,
            LineHeight = 40,
            Foreground = _shell.Text("Ink"),
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, 0, 0, 12),
        });
        copy.Children.Add(new TextBlock
        {
            Text = Say("command.connect_hint"),
            FontSize = 15,
            MaxWidth = 560,
            HorizontalAlignment = HorizontalAlignment.Left,
            Foreground = _shell.Text("Muted"),
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, 0, 0, 10),
        });
        copy.Children.Add(kit.Note("status.ea_waiting"));

        _ingest.Text = Say("status.ea_file_hint");
        _ingest.FontSize = 12;
        _ingest.TextWrapping = TextWrapping.Wrap;
        _ingest.Foreground = _shell.Text("Faint");
        _ingest.Margin = new Thickness(0, 4, 0, 14);
        copy.Children.Add(_ingest);

        _heroChips.Orientation = Orientation.Horizontal;
        _heroChips.Spacing = 8;
        _heroChips.Children.Add(Pill(_engineChip, Say("status.engine_down")));
        _heroChips.Children.Add(Pill(_mt5Chip, Say("status.mt5_down")));
        _heroChips.Children.Add(Pill(_eaChip, Say("status.ea_attached")));
        copy.Children.Add(_heroChips);

        var steps = new StackPanel { Spacing = 10 };
        steps.Children.Add(kit.Heading("wizard.title"));
        /* Spelled out, not built from a counter: the keys have to
           be findable by reading the file, which is how the desk
           keeps the window and the language packs in step. */
        var written = new[] { "wizard.step1", "wizard.step2", "wizard.step3", "wizard.step4" };
        for (var n = 0; n < written.Length; n++) steps.Children.Add(Step(kit, n + 1, written[n]));

        _verify.Content = Say("wizard.verify");
        _verify.HorizontalAlignment = HorizontalAlignment.Stretch;
        _verify.HorizontalContentAlignment = HorizontalAlignment.Center;
        _verify.Padding = new Thickness(14, 10, 14, 10);
        _verify.CornerRadius = new CornerRadius(14);
        _verify.BorderThickness = new Thickness(1);
        _verify.BorderBrush = _shell.Text("Accent");
        _verify.Background = _shell.Text("Accent");
        _verify.Foreground = _shell.Text("OnAccent");
        _verify.Margin = new Thickness(0, 6, 0, 0);
        _verify.Click += (_, _) => Program.Guarded(() => SettingsAsked?.Invoke());
        steps.Children.Add(_verify);

        _hero = new Spread(copy, _shell.Card(steps), 1.15, 0.85, 18);
        _wizard.Spacing = 0;
        _wizard.Children.Add(_hero.Root);
        return _wizard;
    }

    /// <summary>The trader pressed "verify", which is the way to Settings.</summary>
    public event Action? SettingsAsked;

    /// <summary>One of the hero's status lights.</summary>
    private Border Pill(TextBlock text, string label)
    {
        text.Text = label;
        text.FontSize = 11;
        text.Foreground = _shell.Text("Muted");
        text.VerticalAlignment = VerticalAlignment.Center;
        return new Border
        {
            Height = 26,
            CornerRadius = new CornerRadius(13),
            BorderThickness = new Thickness(1),
            BorderBrush = _shell.Text("Line"),
            Padding = new Thickness(10, 0, 10, 0),
            Child = text,
        };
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
    private StackPanel RiskPanel(PageKit kit)
    {
        _daily = new Gauge(_shell, Say("command.daily_pl"), signed: true);
        _down = new Gauge(_shell, Say("command.drawdown"), signed: false);

        _risk.Spacing = 14;
        _risk.Children.Add(Section(kit, "risk.sec_limits"));
        _risk.Children.Add(new Spread(_daily.Root, _down.Root, 1, 1, 22).Root);
        return _risk;
    }

    /// <summary>A panel's heading, as .ccx-risk h3 is set.</summary>
    private TextBlock Section(PageKit kit, string key) => new()
    {
        Text = Say(key),
        FontSize = 13,
        FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
        CharacterSpacing = kit.Latin ? 60 : 0,
        Foreground = _shell.Text("Muted"),
        TextWrapping = TextWrapping.Wrap,
    };

    /// <summary>
    /// The masthead: who the account is, what it is worth, and what
    /// it is doing today - one band of three zones on one baseline,
    /// which is how .ccx-head is written.
    /// </summary>
    private Grid Masthead(PageKit kit)
    {
        var band = new Grid { ColumnSpacing = 30, RowSpacing = 14 };
        foreach (var share in new[] { 1.1, 1.0, 1.0 })
        {
            band.ColumnDefinitions.Add(new ColumnDefinition
            {
                Width = new GridLength(share, GridUnitType.Star),
            });
        }

        /* Who you are trading as. */
        _accountType.FontSize = 17;
        _accountType.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        _accountType.TextWrapping = TextWrapping.Wrap;
        _accountType.Foreground = _shell.Text("Ink");
        _accountId.FontSize = 12;
        _accountId.LineHeight = 19;
        _accountId.Foreground = _shell.Text("Faint");
        _accountId.TextWrapping = TextWrapping.Wrap;
        /* The broker, the server and the margin mode come from the
           terminal in its own language and are never translated, so
           each line takes its direction from its own first letter
           rather than from the page it is sitting on. */
        _accountId.FlowDirection = FlowDirection.LeftToRight;
        _accountId.Margin = new Thickness(0, 5, 0, 0);

        var who = new StackPanel
        {
            VerticalAlignment = VerticalAlignment.Bottom,
            Children = { _accountType, _accountId },
        };

        /* Equity: the figure everything else on the page is a
           fraction of, with the accent rule under it. */
        _equity.FontSize = 40;
        _equity.LineHeight = 42;
        _equity.FontFamily = PageKit.Mono;
        _equity.Foreground = _shell.Text("Ink");
        var money = Zone(kit, "command.equity", _equity, _equityUnit, null);
        money.Children.Add(new Border
        {
            Height = 2,
            Width = 52,
            CornerRadius = new CornerRadius(2),
            Background = _shell.Text("Accent"),
            HorizontalAlignment = HorizontalAlignment.Left,
            Margin = new Thickness(0, 10, 0, 0),
        });

        /* Floating P/L, with the share of the balance in a chip
           beside the amount - never on a line of its own, which
           pushed this zone a row taller than the two next to it. */
        _profit.FontSize = 26;
        _profit.LineHeight = 30;
        _profit.FontFamily = PageKit.Mono;
        _profitPct.FontFamily = PageKit.Mono;
        _profitPct.FontSize = 12;
        _profitPct.VerticalAlignment = VerticalAlignment.Center;
        _pctChip.CornerRadius = new CornerRadius(999);
        _pctChip.BorderThickness = new Thickness(1);
        _pctChip.BorderBrush = _shell.Text("Line");
        _pctChip.Padding = new Thickness(8, 1, 8, 1);
        _pctChip.VerticalAlignment = VerticalAlignment.Center;
        _pctChip.Child = _profitPct;
        var pl = Zone(kit, "command.profit", _profit, _profitUnit, _pctChip);

        Grid.SetColumn(who, 0);
        Grid.SetColumn(money, 1);
        Grid.SetColumn(pl, 2);
        band.Children.Add(who);
        band.Children.Add(money);
        band.Children.Add(pl);
        return band;
    }

    /// <summary>One zone of the masthead: a label, an amount, a unit.</summary>
    private StackPanel Zone(PageKit kit, string key, TextBlock amount, TextBlock unit, UIElement? extra)
    {
        unit.FontSize = 13;
        unit.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        unit.Foreground = _shell.Text("Muted");
        unit.VerticalAlignment = VerticalAlignment.Bottom;
        unit.Margin = new Thickness(0, 0, 0, 3);

        var line = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Margin = new Thickness(0, 6, 0, 0),
        };
        line.Children.Add(amount);
        line.Children.Add(unit);
        if (extra is not null) line.Children.Add(extra);

        return new StackPanel
        {
            VerticalAlignment = VerticalAlignment.Bottom,
            Children =
            {
                new TextBlock
                {
                    Text = Say(key),
                    FontSize = 11,
                    CharacterSpacing = kit.Latin ? 70 : 0,
                    Foreground = _shell.Text("Muted"),
                },
                line,
            },
        };
    }

    /// <summary>
    /// The reference figures: balance, margin, free margin and
    /// leverage, each as a label over its value.
    ///
    /// Not label-on-one-edge-value-on-the-other, which is what this
    /// page used to draw and what the stylesheet gave up for the
    /// same reason: on a wide card the pair that has to be read
    /// together ends up furthest apart exactly where there is most
    /// room.
    /// </summary>
    private StackPanel ReferencePanel(PageKit kit)
    {
        var rows = new Grid { ColumnSpacing = 22, RowSpacing = 14 };
        rows.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        rows.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        rows.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        rows.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var cells = new[]
        {
            Stat(kit, "command.balance", _balance),
            Stat(kit, "command.margin", _margin),
            Stat(kit, "command.free_margin", _free),
            Stat(kit, "command.leverage", _leverage),
        };
        for (var i = 0; i < cells.Length; i++)
        {
            Grid.SetColumn(cells[i], i % 2);
            Grid.SetRow(cells[i], i / 2);
            rows.Children.Add(cells[i]);
        }

        return new StackPanel
        {
            Spacing = 14,
            Children = { Section(kit, "command.title_account"), rows },
        };
    }

    private StackPanel Stat(PageKit kit, string key, TextBlock value)
    {
        value.FontFamily = PageKit.Mono;
        value.FontSize = 14;
        value.Foreground = _shell.Text("Ink");
        value.TextWrapping = TextWrapping.Wrap;
        return new StackPanel
        {
            Spacing = 3,
            Children =
            {
                new TextBlock
                {
                    Text = Say(key),
                    FontSize = 12,
                    Foreground = _shell.Text("Muted"),
                    TextWrapping = TextWrapping.Wrap,
                },
                value,
            },
        };
    }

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

        /* The amount and its unit, separately: the currency is not
           the measurement and does not get the measurement's size. */
        _equity.Text = Amount(account?["equity"]);
        _equityUnit.Text = currency;
        var profit = PageKit.Number(account?["profit"]);
        _profit.Text = profit is null ? PageKit.Dash : profit.Value.ToString("+0.00;-0.00;0.00");
        _profitUnit.Text = currency;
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

        /* The three lights the hero carries, which say the same
           three things the top bar's chips do - but in words, for
           somebody who has just installed the product and does not
           yet know what the pills at the top mean. */
        var engineUp = snap is not null;
        Light(_engineChip, engineUp, "status.engine_live", "status.engine_down");
        Light(_mt5Chip, Truthy(mt5?["connected"]) || Truthy(mt5?["live"]),
            "status.mt5_live", "status.mt5_down");
        _eaChip.Text = I18n.T(_lang, "status.ea_attached", new[]
        {
            new KeyValuePair<string, string>("n", agents.Count.ToString()),
        });
        _eaChip.Foreground = _shell.Text(agents.Count > 0 ? "Ok" : "Muted");

        var prop = snap?["prop"];
        var propOn = prop is not null && !Truthy(prop["disabled"])
            && Text(prop["enabled"]) != "false";
        /* The whole card goes, not just its contents: an empty
           bordered panel beside the account strip is the layout
           saying something was supposed to be here. */
        if (_riskCard is not null)
        {
            _riskCard.Visibility = propOn ? Visibility.Visible : Visibility.Collapsed;
        }

        if (propOn)
        {
            var profile = prop?["profile"];
            Meter(_daily,
                PageKit.Number(prop?["daily_pl_pct"]),
                PageKit.Number(profile?["max_daily_loss_pct"]));
            Meter(_down,
                PageKit.Number(prop?["drawdown_pct"]),
                PageKit.Number(profile?["max_drawdown_pct"]));
        }

        /* The pair's shape depends on whether the risk card is in
           it, which is only known now. */
        Fit(_width);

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
        _strategyGrid.Children.Clear();
        _strategyGrid.RowDefinitions.Clear();
        _strategyGrid.ColumnDefinitions.Clear();

        if (strategies.Count == 0)
        {
            _strategyGrid.ColumnDefinitions.Add(new ColumnDefinition
            {
                Width = new GridLength(1, GridUnitType.Star),
            });
            _strategyGrid.Children.Add(kit.Note("strategies.none"));
        }
        else
        {
            /* Two columns, or one when there is not room for two.
               Written out here rather than through Spread because
               the count is not two - it is however many strategies
               the engine is running. */
            var columns = _width > 0 && _width < 900 ? 1 : 2;
            for (var c = 0; c < columns; c++)
            {
                _strategyGrid.ColumnDefinitions.Add(new ColumnDefinition
                {
                    Width = new GridLength(1, GridUnitType.Star),
                });
            }

            var taken = strategies.Take(20).ToList();
            var rows = (taken.Count + columns - 1) / columns;
            for (var r = 0; r < rows; r++)
            {
                _strategyGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            }

            for (var i = 0; i < taken.Count; i++)
            {
                var card = StrategyCard.Build(_shell, kit, taken[i]);
                Grid.SetColumn(card, i % columns);
                Grid.SetRow(card, i / columns);
                _strategyGrid.Children.Add(card);
            }
        }
    }

    /// <summary>One risk figure against the limit it is measured on.</summary>
    private void Meter(Gauge? gauge, double? used, double? limit)
    {
        gauge?.Show(used, limit,
            I18n.T(_lang, "risk.of_limit", new[]
            {
                new KeyValuePair<string, string>("n", limit is null
                    ? PageKit.Dash
                    : limit.Value.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture) + "%"),
            }),
            Say("risk.no_limit"));
    }

    /// <summary>One of the hero's lights, on or off.</summary>
    private void Light(TextBlock chip, bool on, string up, string down)
    {
        chip.Text = Say(on ? up : down);
        chip.Foreground = _shell.Text(on ? "Ok" : "Bad");
    }

    /// <summary>A figure with no unit attached: the unit has its own place.</summary>
    private static string Amount(JsonNode? node)
    {
        var value = PageKit.Number(node);
        return value is null ? PageKit.Dash : PageKit.Show(value);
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
