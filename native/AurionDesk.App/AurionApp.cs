using System.Text.Json.Nodes;
using Aurion.Desk.Ui;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Markup;
using Microsoft.UI.Xaml.XamlTypeInfo;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Aurion.Desk.App;

/*
 * The window.
 *
 * Deliberately small for now: a frame with the product's own backdrop
 * and one glass panel on it, built from the generated theme. It is the
 * first thing in the native port that a person can look at, and its
 * job is to prove the whole chain end to end - stylesheet, generator,
 * dictionary, loader, composition - on a real screen, before any view
 * is ported onto it.
 *
 * Everything visible here reads its appearance from Theme. There is no
 * colour literal in this file on purpose: the moment one appears, the
 * native window has started drifting away from the desk, and nothing
 * in CI can see that happen.
 */
public sealed class AurionApp : Application, IXamlMetadataProvider
{
    /* Who the XAML parser asks what a type is.
     *
     * In an app with markup in it this interface arrives on the
     * Application class from the generated App.g.cs, and nobody ever
     * sees it. There is no generated code here, so the parser had
     * nobody to ask - and a theme dictionary is a document full of
     * types. The resource data was in the index all along; what could
     * not be resolved was what a SolidColorBrush is.
     *
     * That is the whole of "Cannot find a resource with the given key:
     * AcrylicBackgroundFillColorDefaultBrush": not a missing resource,
     * a dictionary that could not be parsed. The framework ships the
     * provider for its own types, and this hands every question
     * straight to it.
     */
    private readonly XamlControlsXamlMetaDataProvider _types = new();

    public IXamlType GetXamlType(Type type) => _types.GetXamlType(type);

    public IXamlType GetXamlType(string fullName) => _types.GetXamlType(fullName);

    public XmlnsDefinition[] GetXmlnsDefinitions() => _types.GetXmlnsDefinitions();

    /* Kept, not used for display: Boot()'s answer is how this window
       knows the desk is its own rather than one it stood down for. */
    private readonly object? _desk;
    private Window? _window;

    public AurionApp(object? desk)
    {
        _desk = desk;
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        Program.Note("the window is being built");

        /* The control styles.
         *
         * In every other WinUI app this arrives as XamlControlsResources
         * inside App.xaml and nobody ever thinks about it. There is no
         * App.xaml here - no .xaml at all, because the markup compiler
         * only runs inside a Visual Studio installation and CI is the
         * only compiler this migration has - so nothing was loading the
         * default styles, and a templated control had no template. That
         * is why a TextBlock on a glass card drew perfectly and the
         * first TextBox closed the window.
         *
         * Here rather than in the constructor: the constructor runs
         * before the framework is ready to be given a dictionary, and
         * asking there took the process down earlier than before.
         */
        try
        {
            Resources.MergedDictionaries.Add(new XamlControlsResources());
            Program.Note("the control styles are loaded");
            /* And the product's own typefaces over the top of them.
               After the control styles, never before: these are
               implicit styles keyed by type, and the dictionary
               added last is the one that wins. */
            Typeface.Apply(Resources, Prefs.Text("lang", "en"));
            Program.Note("the product's typefaces are loaded");
        }
        catch (Exception e)
        {
            Program.Note($"the control styles would not load: 0x{e.HResult:X8} {e}");
        }

        /* The theme the trader last chose, for the same reason the
           language is remembered. Dark is only the default for a
           desk that has never been told otherwise. */
        var theme = Resolve(Prefs.Text("theme", Theme.Dark));

        _window = new Window { Title = "AURION" };

        /* Acrylic, not mica. Mica samples the desktop wallpaper once
           and is deliberately flat; acrylic samples what is actually
           behind the window, which is what makes a panel over a moving
           chart read as glass rather than as a painted rectangle.

           It is also the first thing in the window that asks the
           machine for something it may not have - a composition
           device that will do it - so a refusal is recorded and the
           window carries on with a plain background. */
        /* AURION_NO_BACKDROP skips it. The backdrop is applied by the
           composition engine on the first frame, not when it is
           assigned, so a machine that refuses it does so from inside
           the renderer where no try/catch of ours can stand - and the
           only way to tell that apart from the rest of the window is
           to be able to leave it out for one run. */
        /* The trader's own rendering tier, which is what "Rendering:
           Performance" has to actually do. Blur is the expensive
           part of glass - on a machine where it is costing frames,
           dropping the backdrop removes the lag without moving a
           single control, which is exactly what the setting
           promises. "auto" and "rich" both keep it. */
        var thrifty = Prefs.Text("perf", "auto") == "fast";
        if (thrifty) Program.Note("the backdrop was left out: this desk is set to performance rendering");

        if (!thrifty && Environment.GetEnvironmentVariable("AURION_NO_BACKDROP") is null or "")
        {
            try { _window.SystemBackdrop = new DesktopAcrylicBackdrop(); }
            catch (Exception e)
            {
                Program.Note($"this machine will not give the window an acrylic backdrop: {e.Message}");
            }
        }
        else Program.Note("the backdrop was left out, by AURION_NO_BACKDROP");

        /* The title bar is part of the glass, not a strip of chrome
           sitting above it. */
        _window.ExtendsContentIntoTitleBar = true;

        if (_desk is null)
        {
            Desk.LogLine("the window is opening without a desk behind it - "
                + "every view will report what it cannot reach");
        }

        /* How much of the interface to put in the window. The bare
           window survived where the desk did not, so the fault is in
           what the desk draws, and this is how the rest of the bisect
           is run: "bare" is one line of text, "shell" is the frame
           with nothing in it, "login" is the frame and the sign-in,
           and anything else is the product.

           AURION_BARE_WINDOW is kept as the name of the first rung,
           because it is the one already in somebody's shell. */
        var stage = Environment.GetEnvironmentVariable("AURION_WINDOW_STAGE") ?? "";
        if (Environment.GetEnvironmentVariable("AURION_BARE_WINDOW") is not (null or ""))
            stage = "bare";
        if (stage.Length > 0) Program.Note($"stage: {stage}");

        if (stage == "bare")
        {
            _window.Content = new TextBlock
            {
                Text = "AURION",
                HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Center,
                VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
            };
            _window.Activate();
            Program.Note(Program.Up);
            return;
        }

        var lang = Language();
        var painted = Painted(theme);
        var shell = new Shell(painted, lang);
        var kit = new PageKit(shell, lang);

        /* The language can change without the window restarting, and
           Persian is not set in the Latin face. */
        Typeface.Apply(Resources, lang);

        /* And the ceiling on every field, for the same reason the
           fonts are set here: a rule stated once beats twelve pages
           each remembering it. See Fields. */
        Fields.Apply(Resources);

        /* One session and one client for the whole window.
           Every view reading the desk through the same HttpClient is
           how they end up agreeing with each other: one connection
           pool, one timeout, one token, one answer per poll. */
        var session = new Session();
        var desk = new DeskClient(session);

        /* Three rungs between the empty frame and the sign-in, because
           the sign-in is where the first templated controls appear and
           an unpackaged app is exactly where a default style can fail
           to be found: "card" is a plain text block on a glass card,
           "text" adds a TextBox, "password" adds a PasswordBox. */
        if (stage is "card" or "text" or "password")
        {
            var only = Framed(shell, Painted(theme), lang);
            var stack = new StackPanel
            {
                Spacing = 12,
                MaxWidth = 380,
                HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Center,
                VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
                Children = { new TextBlock { Text = "AURION", Foreground = Brush(Painted(theme), "Ink") } },
            };
            if (stage is "text" or "password") stack.Children.Add(new TextBox());
            if (stage == "password") stack.Children.Add(new PasswordBox());
            only.Children.Add(shell.Card(stack));
            _window.Content = only;
            _window.Activate();
            Program.Note(Program.Up);
            return;
        }

        if (stage == "shell")
        {
            _window.Content = Framed(shell, Painted(theme), lang);
            _window.Activate();
            Program.Note(Program.Up);
            return;
        }

        Compose(lang, theme, session, desk);
        _window.Activate();
        Program.Note(Program.Up);

        /* The opening film, over the desk that is already built.
           Over rather than before: the window is composed, live and
           polling behind it, so the film costs the trader nothing -
           dismissing it reveals a desk that is already current
           rather than starting a load. */
        Intro.Play(_window, () => Prefs.Flag("intro_video", true));
    }

    /// <summary>
    /// Build the whole interface for one language and one theme, and
    /// put it in the window.
    ///
    /// Called again when either changes. Rebuilding rather than
    /// re-labelling is deliberate: every page holds the TextBlocks it
    /// wrote its own words into, and a language switch that walked
    /// the tree looking for them would miss exactly the ones nobody
    /// remembered to register. The browser client reloads for the
    /// same reason. The session survives, because it is held outside
    /// this - signing a trader out to change a colour would be
    /// absurd.
    /// </summary>
    private void Compose(string lang, string theme, Session session, DeskClient desk)
    {
        var painted = Painted(theme);
        var shell = new Shell(painted, lang);
        var kit = new PageKit(shell, lang);

        /* The language can change without the window restarting, and
           Persian is not set in the Latin face. */
        Typeface.Apply(Resources, lang);

        /* And the ceiling on every field, for the same reason the
           fonts are set here: a rule stated once beats twelve pages
           each remembering it. See Fields. */
        Fields.Apply(Resources);

        var command = new CommandPage(shell, lang, desk, session);
        /* Command drives the light in the bar: there is one poll, and
           everything that shows the engine's state reads the same
           answer from it. Two pollers would eventually disagree, and
           the one on screen would be whichever answered last. */
        command.EngineStateChanged += shell.SetEngineState;


        /* The header reads the same answer the Command page does.
           See CommandPage.Snapshotted: a second poller for the bar
           would eventually disagree with the page, and the one on
           screen would be whichever answered last. */
        command.Snapshotted += snap => Program.Guarded(() => PaintHeader(shell, snap));
        /* The bell. Dismissing posts and then re-reads, so a note
           the engine refuses to drop comes back on the next poll
           rather than silently vanishing from one window while the
           browser still shows it. */
        command.Noted += notes => Program.Guarded(() => shell.SetNotes(notes, id =>
            Program.Safely(async () =>
            {
                await desk.Post("api/notify/" + Uri.EscapeDataString(id) + "/dismiss", new JsonObject());
                await command.ReadNow();
            })));

        /* The pages exist from the start, and the Shell builds each
           one's element the first time it is shown. Keeping the page
           objects rather than making them per visit is what lets
           Command own the engine light the bar reads: a page thrown
           away on navigation would take the bar's only source of
           truth with it. Their timers still stop on Unloaded, so a
           page nobody is looking at costs nothing. */
        var markets = new MarketsPage(shell, lang, desk);
        var charts = new ChartsPage(shell, kit, desk, session);
        /* Built before the dictionary because the window has to
           listen to it: the appearance pickers on this page rebuild
           the whole window, and an object inside a collection
           initialiser cannot be subscribed to. */
        var settings = new SettingsPage(shell, kit, desk, session, lang, theme);

        /* The Command hero's "verify" button, which the web wires
           to show("settings") and nothing else. */
        command.SettingsAsked += () => Program.Guarded(() =>
        {
            _where = "settings";
            shell.Show(settings);
        });

        var pages = new Dictionary<string, IPage>
        {
            ["command"] = command,
            ["markets"] = markets,
            ["intelligence"] = new IntelligencePage(shell, kit, desk, session),
            /* Risk and Execution are not in this list because they
               are not in the web desk's rail either - it retires both
               views into Command, and a window with two extra items
               is as wrong as a window with two missing ones. The
               pages themselves stay in the tree: what they draw
               belongs on Command, and that is where it is going. */
            ["calendar"] = new CalendarPage(shell, kit, desk, session),
            ["strategies"] = new StrategiesPage(shell, kit, desk, session),
            ["charts"] = charts,
            ["terminal"] = new TerminalPage(shell, kit, desk, session),
            ["backtest"] = new BacktestPage(shell, kit, desk, session),
            ["history"] = new HistoryPage(shell, kit, desk, session),
            ["upgrade"] = new UpgradePage(shell, kit, desk, session),
            ["settings"] = settings,
            ["about"] = new AboutPage(shell, kit, desk, session, lang),
            /* No profile page. The web desk has not got one: NAV in
               app.js lists these twelve views and no more, and the
               account button in the rail's foot goes to Upgrade.
               A thirteenth view invented for the window is a second
               product to keep in step. */
        };

        /* What the header's own controls do. They are the web
           desk's: refresh, theme, language, close all, kill, sign
           out - and the two that cannot be taken back ask first,
           through the same dialog every other dangerous control on
           this desk uses. */
        /* Read everything again, now. One poll owns the desk's state,
           so the honest way to refresh is to make that poll happen
           rather than to have the bar fetch a second opinion. */
        shell.Refresh += () => Program.Safely(command.ReadNow);

        /* Dark and light are the two the generator compiles, so the
           button is a switch rather than a menu of one. */
        shell.ThemeAsked += () => Program.Guarded(() =>
        {
            var next = theme == Theme.Light ? Theme.Dark : Theme.Light;
            /* Kept, so the header's switch and the settings page's
               picker leave the desk in the same state after a
               restart. One of them remembering and the other not is
               worse than neither. */
            Prefs.Set("theme", next);
            Compose(lang, next, session, desk);
        });

        /* The same two changes, made from the settings page. */
        settings.ThemeWanted += picked => Program.Guarded(() =>
            /* Resolved on the way in: "follow Windows" is a stored
               choice, not a palette the window can paint. */
            Compose(lang, Resolve(picked), session, desk));
        settings.LanguageWanted += picked => Program.Guarded(() =>
            Compose(picked, theme, session, desk));

        /* The three the desk speaks, in the order the web desk's own
           pills are in. */
        shell.LanguageAsked += () => Program.Guarded(() =>
        {
            var next = Next(lang);
            Prefs.Set("lang", next);
            Compose(next, theme, session, desk);
        });

        /* The way out, from the rail's foot. */
        shell.QuitAsked += () => Program.Guarded(() => _window?.Close());

        shell.FlattenAsked += button => Program.Safely(async () =>
        {
            if (!await Ask.Confirm(button, kit, "exec.confirm_flat")) return;
            await desk.Post("api/flatten", new JsonObject { ["reason"] = "desk" });
        });

        shell.KillAsked += button => Program.Safely(async () =>
        {
            var arming = !_killed;
            /* Only arming asks. Disarming is the trader deciding to
               trade again; arming stops a live robot mid-position. */
            if (arming && !await Ask.Confirm(button, kit, "exec.confirm_kill")) return;
            var answer = await desk.Post("api/kill", new JsonObject { ["armed"] = arming });
            if (answer is not null && Auth.Truthy(answer["ok"]))
            {
                _killed = arming;
                shell.SetKilled(arming);
            }
        });

        shell.SetLanguageLabel(lang);

        /* Pressing an instrument in the watchlist puts it on the
           chart and goes there, which is what the press means - the
           web desk does the same and a row that only highlights
           itself is a row that did nothing. */
        /* The two pages agree on the instrument, without either of
           them taking the trader somewhere they did not ask to go.
           Markets draws the pick on its own chart and stays put, as
           the web watchlist does; Charts is simply already showing
           the same symbol when it is next opened. */
        markets.Picked += symbol => Program.Guarded(() => charts.Pick(symbol));

        shell.Navigated += key => Program.Guarded(() =>
        {
            if (!pages.TryGetValue(key, out var page)) return;
            _where = key;
            shell.Show(page);
        });

        /* The rail is dead until somebody is signed in.
           Not hidden - the shape of the product is not a secret, and
           a rail that appears all at once after sign-in is a rail
           that has to be re-learned at the worst moment. Disabled
           says the same thing without a sentence to translate. */
        /* The licence gate, not a sign-in. See GatePage: this product
           asks for a key or for the trader's decision to go on free,
           and never for a username and a password on the first
           screen. LoginPage still exists for the day an account
           screen is wanted somewhere inside the desk. */
        var login = new GatePage(shell, kit, desk, session);
        /* The gate's own language pills, which the web gate carries
           because the first screen is the one a trader reaches
           before they have found settings. */
        login.LanguageWanted += picked => Program.Guarded(() =>
        {
            Prefs.Set("lang", picked);
            Compose(picked, theme, session, desk);
        });

        /* The previous interface's handler goes before this one's is
           added. A rebuild that only ever subscribes leaves the old
           shell listening to the same session, and signing in after
           two theme switches would paint three desks, two of them in
           no window at all. */
        if (_onSession is not null) session.Changed -= _onSession;
        _onSession = () => Program.Guarded(() =>
        {
            shell.SetRail(session.SignedIn ? pages.Keys : Array.Empty<string>());
            Land(shell, pages, session, login);
        });
        session.Changed += _onSession;

        Program.Note("the pages are built");
        var root = shell.Build(new Grid());
        shell.SetRail(session.SignedIn ? pages.Keys : Array.Empty<string>());
        Land(shell, pages, session, login);

        /* Under the acrylic, not instead of it: the backdrop is what
           the glass has to frost, and a fully opaque root would leave
           every recipe in this window blurring a flat colour. */
        /* Under the wallpaper and under the acrylic, not instead of
           either: the picture is drawn over this and the panels are
           drawn over the picture. */
        root.Background = Brush(painted, "Bg");
        /* Set on the root, so it is inherited by everything: a desk
           read right to left is read right to left all the way
           down, and a page that has to remember is a page that will
           not. See Typeface.Reading. */
        root.FlowDirection = Typeface.Reading(lang);
        _window!.Content = root;

        /* The desk's heartbeat starts with the window, not with the
           Command page being opened. See CommandPage.Watch. */
        command.Watch(_window.DispatcherQueue);

        /* The system draws minimise, maximise and close over the top
           right of our own content, because the content is extended
           into the title bar. Two things follow, and both have to be
           done or the bar is broken in a different way each time:
           name the left strip as the drag handle, so the buttons in
           the bar stay clickable, and keep the caption's width free
           at the right end, so the desk's own last two controls are
           not underneath the close box. */
        _window.SetTitleBar(shell.DragRegion);
        root.Loaded += (_, _) => Program.Guarded(() => Caption(shell, root));
        root.SizeChanged += (_, _) => Program.Guarded(() => Caption(shell, root));
    }

    /// <summary>
    /// How much room the window buttons need, in the units the
    /// interface is laid out in. The inset the system reports is in
    /// physical pixels; a 150% display would otherwise get two thirds
    /// of the gap it needs.
    /// </summary>
    private void Caption(Shell shell, FrameworkElement root)
    {
        var window = _window;
        if (window is null) return;
        var scale = root.XamlRoot?.RasterizationScale ?? 1.0;
        if (scale <= 0) scale = 1.0;
        shell.ReserveCaption(window.AppWindow.TitleBar.RightInset / scale);
    }

    /* The kill switch, as the header last saw it. Held here because
       the header button has to say the way out of the state it is
       in, and the snapshot is what tells it. */
    private bool _killed;

    /* What the interface currently in the window is listening to the
       session with, so a rebuild can take it off again. */
    private Action? _onSession;

    /// <summary>
    /// Which page the trader is on, across a rebuild.
    ///
    /// Changing the theme, the accent or the language rebuilds the
    /// whole interface - see Compose - and the rebuild used to land
    /// on Command every time. So a trader who picked a colour on the
    /// settings page was thrown out of settings by the act of
    /// picking it, which read as the desk refusing the change. The
    /// browser re-skins in place and stays where it is; the window
    /// cannot re-skin in place, but it can come back to the same
    /// page, which is the part the trader can see.
    /// </summary>
    private string _where = "command";

    /// <summary>Show the page the trader was on, or the gate.</summary>
    private void Land(Shell shell, IReadOnlyDictionary<string, IPage> pages,
        Session session, IPage gate)
    {
        /* The gate is not a page of the desk, it is instead of the
           desk - so the frame comes off while it is up. */
        shell.Bare(!session.SignedIn);

        if (!session.SignedIn)
        {
            shell.Show(gate);
            return;
        }

        shell.Show(pages.TryGetValue(_where, out var page) ? page : pages["command"]);
    }

    /// <summary>
    /// The bar, from one snapshot.
    ///
    /// Equity is shown only while the bridge is live, exactly as the
    /// web header does it: a number left on screen from a terminal
    /// that has since disconnected is worse than no number, because
    /// it is a figure a trader might size a position against.
    /// </summary>
    private void PaintHeader(Shell shell, JsonNode? snap)
    {
        if (snap is null) return;

        var mt5 = snap["mt5"];
        var live = Auth.Truthy(mt5?["connected"]) || Auth.Truthy(mt5?["live"]);
        shell.SetBridge(live);

        var account = mt5?["account"];
        var equity = PageKit.Number(account?["equity"]);
        var currency = PageKit.Text(account?["currency"]);
        shell.SetEquity(live && equity is not null
            ? (PageKit.Show(equity) + " " + currency).Trim()
            : "");

        var running = Auth.Truthy(snap["backtest"]?["running"]);
        var agents = PageKit.Rows(mt5?["agents"]);
        shell.SetTape(running ? "backtest" : (agents.Count > 0 ? "live" : "idle"));

        _killed = Auth.Truthy(snap["kill_switch"]);
        shell.SetKilled(_killed);

        /* The plan chip in the rail's foot, named the way the
           browser names it: a paid desk says how many months it
           holds, a free one says it is free. */
        var licence = snap["license"];
        var premium = Auth.Truthy(licence?["premium"]);
        var months = (int)(PageKit.Number(licence?["months"]) ?? 0);
        var label = premium && months > 0
            ? shell.Say("lic.plan_months").Replace("{n}", months.ToString())
            : shell.Say(premium ? "lic.premium" : "lic.freemium");
        shell.SetPlan(label, premium);
        shell.SetVersion(PageKit.Text(snap["version"] ?? snap["build"]?["version"]));
    }

    /// <summary>The frame, painted and ready to be given content.</summary>
    private static Grid Framed(Shell shell, string theme, string lang = "en")
    {
        var root = shell.Build(new Grid());
        shell.SetRail(Array.Empty<string>());
        /* Nothing behind these screens is the desk either. */
        shell.Bare(true);
        root.Background = Brush(theme, "Bg");
        root.FlowDirection = Typeface.Reading(lang);
        return root;
    }

    /// <summary>The next of the three the desk speaks.</summary>
    /// <summary>
    /// The theme to paint in, which is not always the theme that
    /// was chosen: "auto" means whatever Windows is wearing.
    ///
    /// Read from the system background colour rather than from a
    /// registry key - the colour is what the shell actually hands
    /// an unpackaged app, and it is right on the editions where
    /// the key is not.
    /// </summary>
    /// <summary>
    /// The theme name the window actually paints with: the chosen
    /// theme and the chosen mode, as "ocean-dark".
    ///
    /// The mode is a switch in the header and the theme is a
    /// gallery in settings, exactly as on the browser, and the
    /// palette is the pair of them.
    /// </summary>
    private static string Painted(string mode) =>
        Prefs.Text("skin", Theme.DefaultSkin) + "-" + mode;

    private static string Resolve(string wanted)
    {
        if (wanted == Theme.Light) return Theme.Light;
        if (wanted != Auto) return Theme.Dark;

        try
        {
            var colour = new Windows.UI.ViewManagement.UISettings()
                .GetColorValue(Windows.UI.ViewManagement.UIColorType.Background);
            /* A light background means a light desk. The three
               channels are weighted the way the eye weights them,
               so a mid grey does not flip on a rounding error. */
            var brightness = (colour.R * 299 + colour.G * 587 + colour.B * 114) / 1000;
            return brightness > 127 ? Theme.Light : Theme.Dark;
        }
        catch (Exception e)
        {
            /* A desk that cannot ask Windows still opens, in the
               theme it has always defaulted to. */
            Desk.LogLine("Windows would not say which theme it is wearing: " + e.Message);
            return Theme.Dark;
        }
    }

    /* The stored value meaning "follow Windows". Not a theme the
       window can paint - it is resolved into one. */
    public const string Auto = "auto";

    private static string Next(string lang) => lang switch
    {
        "en" => "fa",
        "fa" => "ar",
        _ => "en",
    };

    /// <summary>
    /// Which language the window speaks. The desk's own detection,
    /// given what Windows reports - the same rule the browser path
    /// runs, so a trader does not get one language in the window and
    /// another in the desk.
    /// </summary>
    /// <summary>
    /// The language the window opens in.
    ///
    /// The trader's own choice first - a desk that asks Windows
    /// every start would put an English-speaking machine back into
    /// English every morning however many times its owner picked
    /// Persian. The system culture is only the opening guess for a
    /// desk that has never been told.
    /// </summary>
    private static string Language()
    {
        var kept = Prefs.Text("lang", "");
        if (kept.Length > 0) return I18n.Detect(null, null, kept);
        return I18n.Detect(null, null, System.Globalization.CultureInfo.CurrentUICulture.Name);
    }

    private static SolidColorBrush Brush(string theme, string token) =>
        new(Glass.ToColor(Theme.Colour(theme, token)));
}
