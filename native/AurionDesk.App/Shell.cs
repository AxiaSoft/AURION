using Aurion.Desk.Ui;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Aurion.Desk.App;

/*
 * The frame the desk lives in: a nav rail, a top bar, and the stage
 * between them.
 *
 * This is the same three-part layout the web desk has - .nav, .top and
 * .stage - and it is built from the same numbers. The rail is --nav
 * wide, the bar is --top tall, and each surface wears the blur its CSS
 * counterpart wears:
 *
 *     .nav    blur(calc(var(--blur) * 20 / 18))                -> Glass20
 *     .top    blur(calc(var(--blur) * 18 / 18))                -> Glass18
 *     .card   blur(calc(var(--blur) * 18 / 18)) saturate(130%) -> Glass18Sat130
 *
 * Those three names are not decoration. tests/native-shell.test.js
 * reads this file, and fails if a recipe or a token it asks for is not
 * in the generated dictionaries - so a surface cannot acquire a blur
 * or a colour the stylesheet never agreed to.
 *
 * The nav labels come from lang/*.json through I18n, the same packs
 * the web desk uses. There is no English string literal here for the
 * same reason there is no colour literal: the product is used in three
 * languages and the window is not the place that decides what they say.
 */
public sealed class Shell
{
    private readonly Dictionary<IPage, UIElement> _views = new();
    private readonly Border _stage = new();
    private readonly TextBlock _title = new();
    private readonly string _theme;
    private readonly string _lang;

    /// <summary>The nav, in the order the web desk lists it.</summary>
    private static readonly string[] NavKeys =
    {
        "command", "markets", "intelligence", "strategies", "risk",
        "execution", "charts", "terminal", "history", "settings",
    };

    public Shell(string theme, string lang)
    {
        _theme = theme;
        _lang = lang;
    }

    /// <summary>Build the frame, with <paramref name="stage"/> in the middle.</summary>
    public Grid Build(UIElement stage)
    {
        var root = new Grid();
        root.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new GridLength(Theme.Metric(_theme, "Nav", 248)),
        });
        root.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new GridLength(1, GridUnitType.Star),
        });
        root.RowDefinitions.Add(new RowDefinition
        {
            Height = new GridLength(Theme.Metric(_theme, "Top", 64)),
        });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var rail = Nav();
        Grid.SetColumn(rail, 0);
        Grid.SetRow(rail, 0);
        Grid.SetRowSpan(rail, 2);
        root.Children.Add(rail);

        var bar = TopBar();
        Grid.SetColumn(bar, 1);
        Grid.SetRow(bar, 0);
        root.Children.Add(bar);

        var stageHost = _stage;
        stageHost.Padding = new Thickness(16);
        stageHost.Child = stage;
        Grid.SetColumn(stageHost, 1);
        Grid.SetRow(stageHost, 1);
        root.Children.Add(stageHost);

        return root;
    }

    /* ---- the rail ------------------------------------------------------ */

    private Border Nav()
    {
        var items = new StackPanel { Spacing = 4, Padding = new Thickness(10, 16, 10, 16) };
        items.Children.Add(Brand());
        foreach (var key in NavKeys) items.Children.Add(NavButton(key));

        var rail = new Border
        {
            BorderThickness = new Thickness(0, 0, 1, 0),
            BorderBrush = Colour("Line"),
            Child = new ScrollViewer
            {
                Content = items,
                /* Vertical only. The web rail says the same thing, and
                   for the same reason: a button with a horizontal
                   margin used to push the rail's content past its own
                   width and hand it a sideways scrollbar. */
                HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            },
        };
        Frost(rail, "Glass20");
        return rail;
    }

    private StackPanel Brand() => new()
    {
        Padding = new Thickness(4, 2, 4, 16),
        Spacing = 3,
        Children =
        {
            new TextBlock
            {
                Text = "AURION",
                FontSize = 15,
                FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                CharacterSpacing = 140,
                Foreground = Colour("Ink"),
            },
            new TextBlock
            {
                Text = Say("brand.tagline"),
                FontSize = 11,
                Foreground = Colour("Faint"),
                TextTrimming = TextTrimming.CharacterEllipsis,
            },
        },
    };

    /// <summary>The rail was used. The window decides what that means.</summary>
    public event Action<string>? Navigated;

    /// <summary>
    /// Which nav keys have a page behind them yet.
    ///
    /// The rail lists the whole desk from the first build, because the
    /// shape of the product is not a secret and a rail that grows an
    /// item a week is a rail nobody can learn. The ones not ported
    /// yet are disabled rather than wired to a "coming soon" panel:
    /// a greyed item says "not here" without a sentence, and a
    /// sentence is exactly what would have to be invented, in three
    /// languages, for a state the finished product never has.
    /// </summary>
    private readonly Dictionary<string, Button> _navButtons = new();

    /// <summary>
    /// Which rail items lead anywhere right now. Called again
    /// whenever that changes - signing in is the obvious case.
    /// </summary>
    public void SetRail(IEnumerable<string> ready)
    {
        var live = new HashSet<string>(ready);
        foreach (var (key, button) in _navButtons) button.IsEnabled = live.Contains(key);
    }

    private Button NavButton(string key)
    {
        var button = NavChrome(key);
        button.Click += (_, _) => Navigated?.Invoke(key);
        _navButtons[key] = button;
        return button;
    }

    private Button NavChrome(string key) => new()
    {
        Content = new TextBlock { Text = Say("nav." + key) },
        HorizontalAlignment = HorizontalAlignment.Stretch,
        HorizontalContentAlignment = HorizontalAlignment.Left,
        MinHeight = 44,
        Padding = new Thickness(10, 8, 10, 8),
        CornerRadius = new CornerRadius(14),
        Background = new SolidColorBrush(Microsoft.UI.Colors.Transparent),
        BorderThickness = new Thickness(0),
        Foreground = Colour("Muted"),
    };

    /// <summary>
    /// Put a page on the stage, and say so in the bar.
    ///
    /// One place does both. When the title was set by whoever happened
    /// to swap the content, a page could be shown under the previous
    /// page's name - and the trader has no way of telling which of
    /// the two is lying to them.
    /// </summary>
    public void Show(IPage page)
    {
        _title.Text = Say(page.TitleKey);
        /* Build once per page, then keep it.
           Build() is not idempotent - it hands out the same TextBlocks
           the page holds references to, and a XAML element may have
           exactly one parent, so a second call on a page the trader
           has already visited throws rather than redrawing. Keeping
           the element is also what keeps a scroll position and a
           chosen row across navigation. */
        if (!_views.TryGetValue(page, out var view))
        {
            view = page.Build();
            _views[page] = view;
        }

        _stage.Child = view;
    }

    /* ---- the bar ------------------------------------------------------- */

    private Border TopBar()
    {
        var row = new Grid { Padding = new Thickness(18, 8, 14, 8) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        _title.Text = Say("nav.command");
        _title.FontSize = 17;
        _title.Foreground = Colour("Ink");
        _title.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(_title, 0);
        row.Children.Add(_title);

        /* The same three lights and the same equity readout the web
           header carries, in the same order. A trader who glances at
           the top of one and the top of the other must not have to
           re-learn where the engine light is. */
        var middle = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            Margin = new Thickness(14, 0, 14, 0),
            VerticalAlignment = VerticalAlignment.Center,
        };
        /* The chips carry the desk's own sentences, not the English
           words Engine, MT5 and EA. The web header reads "Engine
           online" and "MT5 disconnected" in the trader's language,
           and three untranslated labels beside a translated desk is
           the kind of difference that reads as a different product. */
        middle.Children.Add(Chip(Say("status.engine_down"), "Bad", _engineChip));
        middle.Children.Add(Chip(Say("status.mt5_down"), "Bad", _bridgeChip));
        middle.Children.Add(Chip(Say("tape.idle"), "Muted", _tapeChip));

        _equity.FontFamily = PageKit.Mono;
        _equity.FontSize = 13;
        _equity.Foreground = Colour("Ink");
        _equity.VerticalAlignment = VerticalAlignment.Center;
        middle.Children.Add(_equity);
        Grid.SetColumn(middle, 1);
        row.Children.Add(middle);

        /* The actions, right to left as the web desk has them: the
           two dangerous ones at the end, where the hand goes last. */
        var actions = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 6,
            VerticalAlignment = VerticalAlignment.Center,
        };
        actions.Children.Add(Action("common.refresh", () => Refresh?.Invoke()));
        actions.Children.Add(Action("settings.theme", () => ThemeAsked?.Invoke()));
        actions.Children.Add(_language);
        _language.Click += (_, _) => LanguageAsked?.Invoke();
        actions.Children.Add(Action("exec.close_all", () => FlattenAsked?.Invoke(_flatten), _flatten));
        actions.Children.Add(Action("exec.kill", () => KillAsked?.Invoke(_kill), _kill, "Bad"));
        actions.Children.Add(Action("common.logout", () => SignOut?.Invoke()));
        Grid.SetColumn(actions, 2);
        row.Children.Add(actions);

        var bar = new Border
        {
            BorderThickness = new Thickness(0, 0, 0, 1),
            BorderBrush = Colour("Line"),
            Child = row,
        };
        Frost(bar, "Glass18");
        return bar;
    }

    /// <summary>One header button, worded by the desk and nothing else.</summary>
    private Button Action(string key, Action press, Button? use = null, string token = "Muted")
    {
        var button = use ?? new Button();
        button.Content = Say(key);
        button.FontSize = 12;
        button.Padding = new Thickness(10, 4, 10, 4);
        button.Background = Transparent;
        button.Foreground = Colour(token);
        button.BorderBrush = Colour("Line");
        button.BorderThickness = new Thickness(1);
        button.Click += (_, _) => Program.Guarded(press);
        return button;
    }

    private static readonly SolidColorBrush Transparent =
        new(Microsoft.UI.Colors.Transparent);

    /* The header's own controls, kept so the window can wire them and
       the bar can repaint them without rebuilding itself. */
    private readonly TextBlock _bridgeChip = new();
    private readonly TextBlock _tapeChip = new();
    private readonly TextBlock _equity = new();
    private readonly Button _language = new();
    private readonly Button _flatten = new();
    private readonly Button _kill = new();

    /// <summary>The refresh arrow: read everything again, now.</summary>
    public event Action? Refresh;

    /// <summary>Dark or light, from the header rather than four pages in.</summary>
    public event Action? ThemeAsked;

    /// <summary>The next of the three languages.</summary>
    public event Action? LanguageAsked;

    /// <summary>Close every position. The window confirms it first.</summary>
    public event Action<Button>? FlattenAsked;

    /// <summary>Arm or disarm the kill switch, also confirmed.</summary>
    public event Action<Button>? KillAsked;

    /// <summary>End the session and go back to the gate.</summary>
    public event Action? SignOut;

    /// <summary>What the language button says it will switch to.</summary>
    public void SetLanguageLabel(string code) => _language.Content = code.ToUpperInvariant();

    /// <summary>
    /// The bridge and the tape, from the snapshot the desk already
    /// polls. Two lights that never change are worse than no lights:
    /// they are a claim the window is not making good on.
    /// </summary>
    public void SetBridge(bool up)
    {
        _bridgeChip.Text = Say(up ? "status.mt5_live" : "status.mt5_down");
        _bridgeChip.Foreground = Colour(up ? "Ok" : "Bad");
    }

    /// <summary>
    /// What tape the desk is on: the live EA, a backtest, or nothing.
    /// Three states and not two - a backtest running while the chart
    /// shows its results is the one case where a trader must not read
    /// the screen as the live market.
    /// </summary>
    public void SetTape(string mode)
    {
        var key = mode switch
        {
            "live" => "tape.live",
            "backtest" or "tester" => "tape.backtest",
            _ => "tape.idle",
        };
        _tapeChip.Text = Say(key);
        _tapeChip.Foreground = Colour(mode switch
        {
            "live" => "Ok",
            "backtest" or "tester" => "Gold",
            _ => "Muted",
        });
    }

    /// <summary>Equity, already formatted by whoever read the account.</summary>
    public void SetEquity(string text) => _equity.Text = text;

    /// <summary>The kill switch is armed, so the header says the way out.</summary>
    public void SetKilled(bool armed) => _kill.Content = Say(armed ? "exec.unkill" : "exec.kill");

    /// <summary>
    /// A status chip. Down until something says otherwise - the web
    /// desk starts every one of these at "down" too, because a chip
    /// that starts green is a lie for however long it takes the first
    /// answer to arrive.
    /// </summary>
    private readonly TextBlock _engineChip = new();

    /// <summary>
    /// The engine light, from the desk's own three states.
    ///
    /// Busy gets its own colour rather than being rounded to either
    /// end: an engine saving candles is neither dead nor idle, and the
    /// trader watching this chip is entitled to the difference.
    /// </summary>
    public void SetEngineState(string state)
    {
        var up = state is "online" or "busy";
        _engineChip.Text = Say(up ? "status.engine_live" : "status.engine_down");
        _engineChip.Foreground = Colour(state switch
        {
            "online" => "Ok",
            "busy" => "Gold",
            _ => "Bad",
        });
    }

    /// <summary>A theme colour, for a view that needs one of its own.</summary>
    public SolidColorBrush Text(string token) => Colour(token);

    private Border Chip(string label, string token, TextBlock text) => new()
    {
        CornerRadius = new CornerRadius(999),
        Padding = new Thickness(10, 4, 10, 4),
        BorderThickness = new Thickness(1),
        BorderBrush = Colour("Line"),
        VerticalAlignment = VerticalAlignment.Center,
        Child = Label(text, label, token),
    };

    private TextBlock Label(TextBlock text, string label, string token)
    {
        text.Text = label;
        text.FontSize = 11;
        text.Foreground = Colour(token);
        return text;
    }

    /* ---- the one card the stage starts with ---------------------------- */

    /// <summary>A card, wearing the recipe .card wears.</summary>
    public Border Card(UIElement content)
    {
        var card = new Border
        {
            CornerRadius = new CornerRadius(Theme.Metric(_theme, "R", 18)),
            BorderThickness = new Thickness(1),
            BorderBrush = Colour("Line"),
            Padding = new Thickness(16, 16, 16, 14),
            Child = content,
        };
        Frost(card, "Glass18Sat130");
        return card;
    }

    /* ---- helpers -------------------------------------------------------- */

    /// <summary>
    /// Glass goes on once the element has a size: a sprite visual
    /// sized zero is invisible however good the brush behind it is.
    /// </summary>
    private void Frost(Border element, string recipe)
    {
        /* The glass goes behind the content, not over it.
         *
         * A composition child visual is drawn above its own element's
         * content, so frosting the card directly put an opaque-ish
         * sheet of glass on top of everything the card contained: the
         * window worked, responded to the mouse, and showed nothing.
         *
         * So the card's content is moved into a two-layer grid - an
         * empty element to carry the glass, and the content after it,
         * which makes the content a later sibling and therefore on
         * top. The frosted element has no content of its own, so
         * nothing of it can be hidden by its own brush.
         */
        var backing = new Grid();
        var layers = new Grid();
        layers.Children.Add(backing);

        /* Detached before it is re-parented. An element has one
           parent, and handing a still-attached child to another
           collection is not a move - it is the same element claimed
           twice, which the framework answers with an HRESULT about
           installed components and no mention of parents at all. */
        var content = element.Child;
        element.Child = null;
        if (content is not null) layers.Children.Add(content);

        element.Child = layers;

        backing.Loaded += (_, _) =>
        {
            /* Loaded is raised by XAML itself, so what is thrown here
               goes straight out of the framework and takes the window
               with it. A surface that cannot be frosted is a plainer
               surface, not a reason to close a desk. */
            try { GlassLayer.Attach(backing, recipe, _theme); }
            catch (Exception e)
            {
                Program.Note($"the {recipe} surface stayed plain: "
                    + $"0x{e.HResult:X8} {e.GetType().Name}: {e.Message}");
            }
        };
    }

    private SolidColorBrush Colour(string token) =>
        new(Glass.ToColor(Theme.Colour(_theme, token)));

    private string Say(string dotted) => I18n.T(_lang, dotted);
}
