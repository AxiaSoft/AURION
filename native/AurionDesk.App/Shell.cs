using Aurion.Desk.Ui;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;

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
        "command", "markets", "intelligence", "calendar", "strategies",
        "charts", "terminal", "backtest", "history", "upgrade",
        "settings", "about",
    };

    /// <summary>The theme's own material numbers and its wallpaper.</summary>
    private readonly Theme.Skin _skin;

    public Shell(string theme, string lang)
    {
        _theme = theme;
        _lang = lang;
        /* "ocean-dark" names a theme and a mode; the material
           numbers and the picture belong to the theme half. */
        var cut = theme.LastIndexOf('-');
        _skin = Theme.SkinOf(cut > 0 ? theme[..cut] : Theme.DefaultSkin);
    }

    /// <summary>
    /// The photograph the desk is read against.
    ///
    /// A theme in this product is a palette AND a backdrop, and the
    /// window shipped with only the palette - which is most of why
    /// it read as a grey imitation of the browser rather than as
    /// the same desk. It sits under everything, at full strength:
    /// the panels carry their own fill, so legibility rests on them
    /// rather than on spoiling the picture, exactly as the
    /// stylesheet says.
    /// </summary>
    private FrameworkElement? Wallpaper()
    {
        var name = _skin.Wallpaper(Mode);
        if (name.Length == 0) return null;

        var file = Beside(name);
        if (file is null)
        {
            /* Said out loud. A missing picture is the difference
               between the product and a grey window, and the first
               build shipped it silently. */
            Desk.LogLine("the theme's backdrop is not beside the window: " + name);
            return null;
        }

        /* Said out loud on the way in as well. "No picture" and
           "a picture nobody can see because a panel is over it"
           look identical from the outside, and the log is the only
           place the difference is cheap to find. */
        Desk.LogLine("the theme's backdrop: " + file);

        try
        {
            return new Border
            {
                Background = new ImageBrush
                {
                    ImageSource = new BitmapImage(new Uri(file)),
                    /* Cover, as the sheet asks: a desk window is any
                       shape at all and a stretched photograph is
                       worse than none. */
                    Stretch = Stretch.UniformToFill,
                },
                IsHitTestVisible = false,
            };
        }
        catch (Exception e)
        {
            /* A picture that will not decode is not a reason for a
               trading desk to fail to open. */
            Desk.LogLine("the theme's backdrop would not load: " + e.Message);
            return null;
        }
    }

    /// <summary>
    /// A shipped file, wherever this build keeps it.
    ///
    /// Three places, because the window runs from two different
    /// roots and the artwork lives in a third. A published desk has
    /// assets beside the executable; a desk run from the repository
    /// has them under apps/web, which is where the browser reads
    /// them from; and Paths.Root is whichever of those the engine
    /// decided it was. Looking in all three is how the same build
    /// shows a backdrop in both.
    /// </summary>
    public static string? Asset(string name) => Beside(name);

    private static string? Beside(string name)
    {
        var relative = name.Replace('/', System.IO.Path.DirectorySeparatorChar);
        foreach (var root in new[]
                 {
                     Paths.Root,
                     AppContext.BaseDirectory,
                     System.IO.Path.Combine(Paths.Root, "apps", "web"),
                     System.IO.Path.Combine(AppContext.BaseDirectory, "apps", "web"),
                 })
        {
            if (root is not { Length: > 0 }) continue;
            var full = System.IO.Path.Combine(root, relative);
            if (System.IO.File.Exists(full)) return full;
        }

        return null;
    }

    private Border? _rail;
    private ColumnDefinition? _railColumn;
    private bool _drawer;
    private bool _open;

    /// <summary>
    /// Fit the frame to the window.
    ///
    /// Three sizes, the same three the stylesheet has. A wide desk
    /// gets the full rail with its labels. A laptop gets the icons
    /// only, which keeps every destination one press away while
    /// giving the page back two hundred pixels. Anything narrower
    /// gets a drawer behind a menu button, because at that width a
    /// rail and a readable table cannot both exist.
    /// </summary>
    private void Reflow(double width)
    {
        if (width > 0) _width = width;
        if (_railColumn is null || _rail is null) return;
        /* A gate has no rail to reflow. */
        if (_bare) return;

        /* Zero means "whatever it already is": the first call runs
           before the window has been measured, and guessing narrow
           would flash a drawer open on every start. */
        var wide = width <= 0 || width >= 1180;
        var drawer = width > 0 && width < 900;

        _drawer = drawer;
        _menu.Visibility = drawer ? Visibility.Visible : Visibility.Collapsed;

        foreach (var (_, button) in _navButtons) Labelled(button, wide);
        Labelled(_plan, wide);

        if (drawer)
        {
            /* Closed by default, and closing again whenever the
               window is resized: a drawer left open across a resize
               is a panel sitting over a page nobody asked it to
               cover. */
            _open = false;
            _railColumn.Width = new GridLength(0);
            _rail.Visibility = Visibility.Collapsed;
            return;
        }

        _rail.Visibility = Visibility.Visible;
        _railColumn.Width = new GridLength(wide ? Theme.Metric(_theme, "Nav", 248) : 72);
    }

    /// <summary>
    /// Strip the desk chrome, for the screens that are not the desk.
    ///
    /// The licence gate in the browser is its own section: #auth is
    /// shown and #desk is hidden outright, so there is no rail, no
    /// page title and no status chips behind it. The window was
    /// drawing the gate inside the frame with a dead rail beside it
    /// and an empty header over it, which is not the same screen.
    ///
    /// The title strip itself stays, emptied: it is the window's
    /// drag handle and the system's caption buttons are drawn into
    /// it, and a window with nowhere to grab is not a tidier gate,
    /// it is a broken one.
    /// </summary>
    public void Bare(bool on)
    {
        _bare = on;

        if (_railColumn is not null) _railColumn.Width = new GridLength(on ? 0 : 248);
        if (_rail is not null) _rail.Visibility = on ? Visibility.Collapsed : Visibility.Visible;

        var chrome = on ? Visibility.Collapsed : Visibility.Visible;
        _title.Visibility = chrome;
        foreach (var chip in _chips) chip.Visibility = chrome;
        _equity.Visibility = chrome;
        _actions.Visibility = chrome;
        _menu.Visibility = Visibility.Collapsed;

        if (!on) Reflow(_width);
    }

    private bool _bare;
    private double _width;

    /// <summary>Open or close the rail when it is a drawer.</summary>
    private void Drawer()
    {
        if (!_drawer || _rail is null || _railColumn is null) return;

        _open = !_open;
        _rail.Visibility = _open ? Visibility.Visible : Visibility.Collapsed;
        _railColumn.Width = new GridLength(_open ? Theme.Metric(_theme, "Nav", 248) : 0);
        foreach (var (_, button) in _navButtons) Labelled(button, true);
        Labelled(_plan, true);
    }

    /// <summary>Show or hide a rail entry's words, keeping its glyph.</summary>
    private static void Labelled(Button button, bool words)
    {
        if (button.Content is not StackPanel row) return;
        foreach (var child in row.Children)
        {
            if (child is TextBlock label)
            {
                label.Visibility = words ? Visibility.Visible : Visibility.Collapsed;
            }
        }

        button.HorizontalContentAlignment = words
            ? HorizontalAlignment.Left
            : HorizontalAlignment.Center;
    }

    /// <summary>Which half of the theme name is the mode.</summary>
    private string Mode =>
        _theme.EndsWith(Theme.Light, StringComparison.OrdinalIgnoreCase) ? Theme.Light : Theme.Dark;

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

        if (Wallpaper() is { } picture)
        {
            Grid.SetColumn(picture, 0);
            Grid.SetRow(picture, 0);
            Grid.SetColumnSpan(picture, 2);
            Grid.SetRowSpan(picture, 2);
            /* First child, so everything else is drawn over it. */
            root.Children.Add(picture);
        }

        _rail = Nav();
        var rail = _rail;
        _railColumn = root.ColumnDefinitions[0];
        /* Over the stage, not beside it, once the window is narrow
           enough for the rail to be a drawer: a drawer that pushes
           the page sideways is a layout change, and the page under
           it would reflow every time the menu was opened. */
        Grid.SetColumn(rail, 0);
        Grid.SetRow(rail, 0);
        Grid.SetRowSpan(rail, 2);
        root.Children.Add(rail);

        var bar = TopBar();
        Grid.SetColumn(bar, 1);
        Grid.SetRow(bar, 0);
        root.Children.Add(bar);

        var stageHost = _stage;
        stageHost.Padding = new Thickness(18, 14, 18, 18);
        stageHost.Child = stage;
        Grid.SetColumn(stageHost, 1);
        Grid.SetRow(stageHost, 1);
        root.Children.Add(stageHost);

        /* The rail is the last child in the narrow case, so it is
           drawn over the page rather than under it. Adding it again
           is not an option - an element has one parent - so it is
           moved to the end of the collection when the drawer opens
           and back when it closes. */
        root.SizeChanged += (_, e) => Program.Guarded(() => Reflow(e.NewSize.Width));
        Reflow(0);

        return root;
    }

    /* ---- the rail ------------------------------------------------------ */

    private Border Nav()
    {
        var items = new StackPanel { Spacing = 4, Padding = new Thickness(10, 16, 10, 16) };
        items.Children.Add(Brand());
        foreach (var key in NavKeys) items.Children.Add(NavButton(key));
        items.Children.Add(Foot());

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

    /// <summary>
    /// The mark the web rail is headed with.
    ///
    /// The picture, not a letter drawn in a circle: it is the
    /// product's own logo, it is already shipped, and a wordmark
    /// typed into the window would be a second version of the
    /// brand to keep in step.
    /// </summary>
    private FrameworkElement? Mark()
    {
        var file = Beside("assets/mark.png") ?? Beside("icons/mark.png");
        if (file is null) return null;

        try
        {
            return new Image
            {
                Source = new BitmapImage(new Uri(file)),
                Width = 28,
                Height = 28,
                VerticalAlignment = VerticalAlignment.Center,
            };
        }
        catch (Exception e)
        {
            Desk.LogLine("the brand mark would not load: " + e.Message);
            return null;
        }
    }

    private Panel Brand()
    {
        var words = BrandWords();
        if (Mark() is not { } mark) return words;

        /* The mark beside the name, as the rail head has it. */
        var row = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            Padding = new Thickness(4, 2, 4, 16),
            Children = { mark },
        };
        words.Padding = new Thickness(0);
        row.Children.Add(words);
        return row;
    }

    /// <summary>
    /// The foot of the rail: the way out, the plan, and who made it.
    ///
    /// All three are in the web rail's foot and none of them were
    /// here. The plan chip is the only route to the upgrade page a
    /// trader finds without being told, and a desk with no visible
    /// version is a desk nobody can report a fault against.
    /// </summary>
    private StackPanel Foot()
    {
        _plan.Content = Say("lic.freemium");
        _plan.HorizontalAlignment = HorizontalAlignment.Stretch;
        _plan.HorizontalContentAlignment = HorizontalAlignment.Left;
        _plan.Click += (_, _) => Navigated?.Invoke("upgrade");

        var quit = new Button
        {
            Content = Say("quit.menu"),
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Left,
            Background = Transparent,
            BorderThickness = new Thickness(0),
            Foreground = Colour("Muted"),
        };
        quit.Click += (_, _) => QuitAsked?.Invoke();

        _version.FontSize = 11;
        _version.Foreground = Colour("Faint");
        _version.FontFamily = PageKit.Mono;

        return new StackPanel
        {
            Spacing = 6,
            Margin = new Thickness(0, 18, 0, 0),
            Children =
            {
                quit,
                _plan,
                new TextBlock
                {
                    /* The maker's line. Held as a constant because
                       it is a name and a mark, not a sentence: it
                       is spelled the same in all three languages. */
                    Text = Copyright + DateTime.Now.Year + Maker,
                    FontSize = 11,
                    Foreground = Colour("Faint"),
                },
                _version,
            },
        };
    }

    private const string Copyright = "\u00a9 ";
    private const string Maker = " Axiasoft";

    private readonly Button _plan = new();
    private readonly TextBlock _version = new();

    /// <summary>Raised when the rail's way out is pressed.</summary>
    public event Action? QuitAsked;

    /// <summary>The plan chip and the version line, from the snapshot.</summary>
    public void SetPlan(string label, bool premium)
    {
        _plan.Content = label;
        _plan.Foreground = Colour(premium ? "Gold" : "Muted");
    }

    public void SetVersion(string version) =>
        _version.Text = version.Length > 0 ? "v" + version : "";

    private StackPanel BrandWords() => new()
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

    /// <summary>
    /// Which rail item is the page on the stage.
    ///
    /// The web rail marks it with a tinted panel and an accent bar
    /// down the inside edge. Without that, ten identical rows give a
    /// trader no way of knowing where in the desk they are - and the
    /// page title alone is three feet away at the other end of the
    /// bar.
    /// </summary>
    private void Mark(string here)
    {
        foreach (var (key, button) in _navButtons)
        {
            var on = key == here;
            button.Background = on ? Colour("Glass2") : Transparent;
            button.Foreground = Colour(on ? "Ink" : "Muted");
            button.BorderBrush = on ? Colour("Accent") : Transparent;
            /* The bar is the border's inside edge, so it follows the
               writing direction without a second rule for Persian. */
            button.BorderThickness = new Thickness(2, 0, 0, 0);
            button.FontWeight = on
                ? Microsoft.UI.Text.FontWeights.SemiBold
                : Microsoft.UI.Text.FontWeights.Normal;
        }
    }

    /* The rail's glyphs, one per item, in the same reading as the
       web rail's SVGs: a grid for the command centre, a pulse for
       markets, a spark for the AI, and so on. Segoe Fluent carries
       all twelve, so the window does not ship an icon font of its
       own - and the rail stops being twelve identical lines of text
       that have to be read word by word to be told apart. */
    private static readonly Dictionary<string, string> NavGlyphs = new(StringComparer.Ordinal)
    {
        ["command"] = "\uE80A",
        ["markets"] = "\uE9D9",
        ["intelligence"] = "\uE945",
        ["calendar"] = "\uE787",
        ["strategies"] = "\uE943",
        ["charts"] = "\uE81E",
        ["terminal"] = "\uE756",
        ["backtest"] = "\uE9F5",
        ["history"] = "\uE82D",
        ["upgrade"] = "\uE192",
        ["settings"] = "\uE713",
        ["about"] = "\uE946",
    };

    private Button NavChrome(string key) => new()
    {
        Content = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            Children =
            {
                new FontIcon
                {
                    Glyph = NavGlyphs.TryGetValue(key, out var glyph) ? glyph : "\uE700",
                    FontSize = 15,
                    FontFamily = Symbols,
                    /* No Foreground of its own: it inherits the
                       button's, so it dims and lights with the label
                       instead of staying bright on an item that is
                       not the page you are on. */
                },
                new TextBlock
                {
                    Text = Say("nav." + key),
                    TextTrimming = TextTrimming.CharacterEllipsis,
                    VerticalAlignment = VerticalAlignment.Center,
                },
            },
        },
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
        Mark(page.TitleKey.StartsWith("nav.", StringComparison.Ordinal)
            ? page.TitleKey[4..]
            : "");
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
        var row = new Grid { Padding = new Thickness(18, 6, 14, 6) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        /* Everything on the left is the window's drag handle. The
           title bar is extended into the glass, so unless one element
           is named as the drag region the framework claims the whole
           strip and the buttons in it stop being clickable. */
        _drag.Orientation = Orientation.Horizontal;
        _drag.Spacing = 10;
        _drag.VerticalAlignment = VerticalAlignment.Center;

        _title.Text = Say("nav.command");
        _title.FontSize = 17;
        _title.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        _title.Foreground = Colour("Ink");
        _title.VerticalAlignment = VerticalAlignment.Center;
        _title.Margin = new Thickness(0, 0, 6, 0);

        /* The menu button, for the width at which the rail becomes
           a drawer. Hidden at every other width rather than left
           in place: a control that does nothing is worse than one
           that is not there. */
        _menu.Width = 32;
        _menu.Height = 32;
        _menu.Padding = new Thickness(0);
        _menu.CornerRadius = new CornerRadius(10);
        _menu.Background = Transparent;
        _menu.BorderBrush = Colour("Line");
        _menu.BorderThickness = new Thickness(1);
        _menu.Content = new FontIcon
        {
            Glyph = "\uE700",
            FontSize = 14,
            FontFamily = Symbols,
            Foreground = Colour("Muted"),
        };
        _menu.Visibility = Visibility.Collapsed;
        _menu.Click += (_, _) => Program.Guarded(Drawer);
        ToolTipService.SetToolTip(_menu, Say("nav.command"));
        _drag.Children.Add(_menu);

        _drag.Children.Add(_title);

        /* The same three lights and the same equity readout the web
           header carries, in the same order. A trader who glances at
           the top of one and the top of the other must not have to
           re-learn where the engine light is.

           The chips carry the desk's own sentences, not the English
           words Engine, MT5 and EA: three untranslated labels beside
           a translated desk read as a different product. */
        foreach (var chip in new[]
                 {
                     Chip(Say("status.engine_down"), "Bad", _engineChip),
                     Chip(Say("status.mt5_down"), "Bad", _bridgeChip),
                     Chip(Say("tape.idle"), "Muted", _tapeChip),
                 })
        {
            /* Held, so the gate can take the whole pill away rather
               than empty it and leave three blank lozenges. */
            _chips.Add(chip);
            _drag.Children.Add(chip);
        }

        _equity.FontFamily = PageKit.Mono;
        _equity.FontSize = 13;
        _equity.Foreground = Colour("Ink");
        _equity.VerticalAlignment = VerticalAlignment.Center;
        _drag.Children.Add(_equity);
        Grid.SetColumn(_drag, 0);
        row.Children.Add(_drag);

        /* The actions, in the web header's order: the round icons
           first, then the worded ones, and the two that cost money
           last - at the end of the row, where the hand goes last. */
        _actions.Orientation = Orientation.Horizontal;
        _actions.Spacing = 6;
        _actions.VerticalAlignment = VerticalAlignment.Center;
        /* The account, where the web header puts its avatar. It is
           not a logout - this desk has none - it is the way to the
           profile: the plan, the password, the second factor. */
        /* No account button. The web header has a status drawer, a
           bell, refresh, theme, language, close-all and kill - and
           no avatar; the account chip the browser does have is in
           the rail's foot and it goes to Upgrade, which is where
           this window's chip already goes. */
        _actions.Children.Add(Bell());
        _actions.Children.Add(Round("\uE72C", "common.refresh", () => Refresh?.Invoke()));
        _actions.Children.Add(Round("\uE793", "settings.theme", () => ThemeAsked?.Invoke()));
        _actions.Children.Add(Action("", () => LanguageAsked?.Invoke(), _language));
        _actions.Children.Add(Action("exec.close_all", () => FlattenAsked?.Invoke(_flatten), _flatten));
        /* Kill is .btn.tiny.danger on the web desk - filled rose with
           white text, not another outline. The one control that stops
           every robot on the account should not look like the one
           that changes the language. */
        var kill = Action("exec.kill", () => KillAsked?.Invoke(_kill), _kill, "Ink");
        kill.Background = Colour("Bad");
        kill.BorderBrush = Colour("Bad");
        _actions.Children.Add(kill);
        Grid.SetColumn(_actions, 1);
        row.Children.Add(_actions);

        var bar = new Border
        {
            BorderThickness = new Thickness(0, 0, 0, 1),
            BorderBrush = Colour("Line"),
            Child = row,
        };
        Frost(bar, "Glass18");
        return bar;
    }

    /// <summary>
    /// The strip the window may be dragged by. See TopBar: with the
    /// content extended into the title bar, naming this keeps the
    /// buttons beside it clickable.
    /// </summary>
    public FrameworkElement DragRegion => _drag;

    /// <summary>
    /// Keep this much room at the right end of the bar, for the
    /// minimise, maximise and close buttons the system draws over the
    /// window's own content. Without it the desk's last two controls
    /// sit underneath them and cannot be pressed.
    /// </summary>
    public void ReserveCaption(double width) =>
        _actions.Margin = new Thickness(0, 0, width, 0);

    /// <summary>A round icon button, the web header's .icon-btn.</summary>
    /* The notification bell.
     *
     * The web header has carried one since the engine learned to
     * raise notes - a licence about to expire, a prop rule tripped,
     * an update waiting - and the native window had nowhere for any
     * of them to land. They were raised, nobody saw them, and the
     * desk looked calm while it was trying to say something.
     *
     * A flyout rather than a page: a note is read and dismissed
     * where it is, and sending the trader to a notifications screen
     * to clear a two-line message is how they stop clearing them.
     */
    private readonly Button _bell = new();
    private readonly TextBlock _bellCount = new();
    private readonly StackPanel _notes = new();

    /// <summary>Hand the bell this list, newest first, from /api/notify.</summary>
    public void SetNotes(System.Text.Json.Nodes.JsonArray notes, Action<string> dismiss)
    {
        _notes.Children.Clear();
        var live = 0;
        foreach (var note in notes)
        {
            if (Auth.Truthy(note?["dismissed"])) continue;
            live++;
            _notes.Children.Add(Note(note, dismiss));
        }

        if (live == 0)
        {
            _notes.Children.Add(new TextBlock
            {
                Text = Say("notify.empty"),
                Foreground = Colour("Muted"),
                FontSize = 12,
            });
        }

        /* The count, not a dot: "three things want you" and "one
           thing wants you" are different amounts of interruption. */
        _bellCount.Text = live > 0 ? live.ToString() : "";
        _bellCount.Visibility = live > 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private FrameworkElement Note(System.Text.Json.Nodes.JsonNode? note, Action<string> dismiss)
    {
        var id = Auth.JsText(note?["id"]);
        var card = new StackPanel { Spacing = 2, Margin = new Thickness(0, 0, 0, 10) };
        card.Children.Add(new TextBlock
        {
            Text = Auth.JsText(note?["title"]),
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = Colour("Ink"),
            TextWrapping = TextWrapping.Wrap,
        });
        card.Children.Add(new TextBlock
        {
            Text = Auth.JsText(note?["body"]),
            Foreground = Colour("Muted"),
            FontSize = 12,
            TextWrapping = TextWrapping.Wrap,
        });

        var clear = Action("notify.dismiss", () => { }, null);
        clear.Click += (_, _) => Program.Guarded(() =>
        {
            /* Gone from the list before the request goes out. The
               engine round trip is not the trader's problem, and a
               note that springs back while it is being dismissed is
               the desk arguing with them. */
            card.Visibility = Visibility.Collapsed;
            dismiss(id);
        });
        clear.HorizontalAlignment = HorizontalAlignment.Left;
        card.Children.Add(clear);
        return card;
    }

    private Button Bell()
    {
        _bell.Width = 32;
        _bell.Height = 32;
        _bell.Padding = new Thickness(0);
        _bell.CornerRadius = new CornerRadius(10);
        _bell.Background = Transparent;
        _bell.BorderBrush = Colour("Line");
        _bell.BorderThickness = new Thickness(1);

        _bellCount.FontSize = 10;
        _bellCount.FontWeight = Microsoft.UI.Text.FontWeights.Bold;
        _bellCount.Foreground = Colour("Bad");
        _bellCount.HorizontalAlignment = HorizontalAlignment.Right;
        _bellCount.VerticalAlignment = VerticalAlignment.Top;
        _bellCount.Margin = new Thickness(0, 1, 2, 0);
        _bellCount.Visibility = Visibility.Collapsed;

        _bell.Content = new Grid
        {
            Children =
            {
                new FontIcon
                {
                    Glyph = "\uEA8F",
                    FontSize = 14,
                    FontFamily = Symbols,
                    Foreground = Colour("Muted"),
                },
                _bellCount,
            },
        };

        _notes.Spacing = 0;
        _bell.Flyout = new Flyout
        {
            Content = new ScrollViewer
            {
                MaxHeight = 360,
                Content = new StackPanel
                {
                    Width = 300,
                    Spacing = 8,
                    Children =
                    {
                        new TextBlock
                        {
                            Text = Say("notify.title"),
                            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                            Foreground = Colour("Ink"),
                        },
                        _notes,
                    },
                },
            },
        };

        ToolTipService.SetToolTip(_bell, Say("notify.bell"));
        return _bell;
    }

    private Button Round(string glyph, string tip, Action press)
    {
        /* The web desk's .icon-btn: a 42px square with a 12px
           corner, not a circle. A radius larger than half the box
           does not make a rounder square, it makes a lens with two
           points on it - which is what a 999 here drew. */
        var button = new Button
        {
            /* The same 32 as the worded buttons beside them. On the
               web these are 42px because the header there is 64 tall
               and they sit alone; here they are in a row with Close
               all and Kill, and a row of buttons at two heights
               reads as a mistake before it reads as a hierarchy. */
            Width = 32,
            Height = 32,
            Padding = new Thickness(0),
            CornerRadius = new CornerRadius(10),
            Background = Transparent,
            BorderBrush = Colour("Line"),
            BorderThickness = new Thickness(1),
            Content = new FontIcon
            {
                Glyph = glyph,
                FontSize = 14,
                FontFamily = Symbols,
                Foreground = Colour("Muted"),
            },
        };
        ToolTipService.SetToolTip(button, Say(tip));
        button.Click += (_, _) => Program.Guarded(press);
        return button;
    }

    /* Segoe Fluent Icons is the Windows 11 set and Segoe MDL2 the
       Windows 10 one; naming both lets the fallback happen in the
       font stack rather than in our code. */
    /* Public because the pages draw icons too - the settings rail
       among them - and a second copy of this stack in another file
       is how two parts of one window end up on two different icon
       sets. */
    public static readonly FontFamily Symbols =
        new("Segoe Fluent Icons, Segoe MDL2 Assets");

    /// <summary>One header button, worded by the desk and nothing else.</summary>
    private Button Action(string key, Action press, Button? use = null, string token = "Muted")
    {
        var button = use ?? new Button();
        /* An empty key means the caller writes the label itself -
           the language button says the language, not a sentence. */
        if (key.Length > 0) button.Content = Say(key);
        button.FontSize = 12;
        /* .btn.tiny, to the pixel: 32 tall, 12 of side padding, a
           10px corner. */
        button.MinHeight = 32;
        button.Height = 32;
        button.Padding = new Thickness(12, 0, 12, 0);
        button.CornerRadius = new CornerRadius(10);
        button.FontWeight = Microsoft.UI.Text.FontWeights.Medium;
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
    private readonly StackPanel _drag = new();
    private readonly List<Border> _chips = new();
    private readonly StackPanel _actions = new();
    private readonly Button _flatten = new();
    private readonly Button _menu = new();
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

    /* A chip is a pill, and a pill's radius is half its height - 13
       on a 26px chip. 999 does not round it further: past half the
       height the corners start eating each other and the box becomes
       a lens with a point at each end. */
    private Border Chip(string label, string token, TextBlock text) => new()
    {
        Height = 26,
        CornerRadius = new CornerRadius(13),
        Padding = new Thickness(12, 0, 12, 0),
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
        /* Centred in the pill, both ways. A TextBlock in a Border
           sits at the top of it by default, which on a 26px chip
           leaves the word riding high against the rim instead of
           sitting in the middle of it. */
        text.VerticalAlignment = VerticalAlignment.Center;
        text.HorizontalAlignment = HorizontalAlignment.Center;
        text.TextAlignment = TextAlignment.Center;
        return text;
    }

    /* ---- the one card the stage starts with ---------------------------- */

    /// <summary>A card, wearing the recipe .card wears.</summary>
    public Border Card(UIElement content)
    {
        var card = new Border
        {
            /* The theme's own corner, not one number for all of
               them: Monochrome is square, Velvet is very round, and
               a window that drew both at eighteen pixels would be
               showing neither theme. */
            CornerRadius = new CornerRadius(_skin.Radius > 0
                ? _skin.Radius
                : Theme.Metric(_theme, "R", 18)),
            BorderThickness = new Thickness(1),
            BorderBrush = Colour("Line"),
            /* Roomier than it was. The web card is 18 of padding on
               a 22px corner, and the window's 16 against the same
               corner read as cramped. */
            Padding = new Thickness(18, 16, 18, 16),
            /* The card's own body, which the window did not have.
               .card is a vertical gradient AND a backdrop-filter,
               not just a backdrop-filter: the blur alone is a
               window onto the wallpaper, and what makes it read as
               a pane of glass rather than as a hole is the wash of
               surface colour laid over it. Frosting with nothing on
               top is most of "the glass is not complete". */
            Background = Wash(),
            Child = content,
        };
        Frost(card, "Glass18Sat130");
        Lip(card);
        return card;
    }

    /// <summary>
    /// The surface wash every panel carries: lighter at the top,
    /// thinner at the bottom, exactly as .card is written.
    /// </summary>
    private LinearGradientBrush Wash() => new()
    {
        StartPoint = new Windows.Foundation.Point(0, 0),
        EndPoint = new Windows.Foundation.Point(0, 1),
        GradientStops =
        {
            new GradientStop { Offset = 0, Color = Shade("Glass", 0.62) },
            new GradientStop { Offset = 1, Color = Shade("Glass2", 0.50) },
        },
    };

    /// <summary>
    /// The hairline across a card's top edge (.card::before): a thread
    /// of accent fading out at both ends. It is the one thing that
    /// makes a flat rectangle read as a lit pane, and it costs a
    /// single pixel of height.
    /// </summary>
    private void Lip(Border card)
    {
        if (card.Child is not FrameworkElement inner) return;

        var thread = new Border
        {
            Height = 1,
            VerticalAlignment = VerticalAlignment.Top,
            Background = new LinearGradientBrush
            {
                StartPoint = new Windows.Foundation.Point(0, 0),
                EndPoint = new Windows.Foundation.Point(1, 0),
                GradientStops =
                {
                    new GradientStop { Offset = 0, Color = Clear("Accent") },
                    new GradientStop { Offset = 0.35, Color = Shade("Accent", 0.45) },
                    new GradientStop { Offset = 0.7, Color = Shade("Accent3", 0.35) },
                    new GradientStop { Offset = 1, Color = Clear("Accent3") },
                },
            },
            IsHitTestVisible = false,
        };

        /* Inside the padding, over the content's own layer. The card's
           child is already a Grid by the time Frost has been through
           it, so the thread is one more child of that Grid rather
           than a second wrapper. */
        if (inner is Grid layers)
        {
            Grid.SetRowSpan(thread, Math.Max(1, layers.RowDefinitions.Count));
            Grid.SetColumnSpan(thread, Math.Max(1, layers.ColumnDefinitions.Count));
            thread.Margin = new Thickness(
                -card.Padding.Left, -card.Padding.Top, -card.Padding.Right, 0);
            layers.Children.Add(thread);
        }
    }

    /// <summary>A theme colour at a chosen strength.</summary>
    private Windows.UI.Color Shade(string token, double alpha)
    {
        var colour = Colour(token).Color;
        return Windows.UI.Color.FromArgb((byte)Math.Clamp(alpha * 255, 0, 255),
            colour.R, colour.G, colour.B);
    }

    /// <summary>The same colour, invisible - for the end of a fade.</summary>
    private Windows.UI.Color Clear(string token)
    {
        var colour = Colour(token).Color;
        return Windows.UI.Color.FromArgb(0, colour.R, colour.G, colour.B);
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
            try
            {
                /* The element's own corner, handed to the glass:
                   the sprite is a rectangle and has to be told
                   where the card stops. */
                GlassLayer.Attach(backing, recipe, _theme, "Glass",
                    element.CornerRadius.TopLeft);
            }
            catch (Exception e)
            {
                Program.Note($"the {recipe} surface stayed plain: "
                    + $"0x{e.HResult:X8} {e.GetType().Name}: {e.Message}");
            }
        };
    }

    private SolidColorBrush Colour(string token) =>
        new(token == "Accent" && Accents.Chosen() is { } picked
            ? picked
            : Glass.ToColor(Theme.Colour(_theme, token)));

    /// <summary>One label in the window's language.</summary>
    public string Say(string dotted) => I18n.T(_lang, dotted);
}
