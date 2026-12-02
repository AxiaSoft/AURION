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
        }
        catch (Exception e)
        {
            Program.Note($"the control styles would not load: 0x{e.HResult:X8} {e}");
        }

        var theme = Theme.Dark;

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
        if (Environment.GetEnvironmentVariable("AURION_NO_BACKDROP") is null or "")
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
        var shell = new Shell(theme, lang);
        var kit = new PageKit(shell, lang);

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
            var only = Framed(shell, theme);
            var stack = new StackPanel
            {
                Spacing = 12,
                MaxWidth = 380,
                HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Center,
                VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
                Children = { new TextBlock { Text = "AURION", Foreground = Brush(theme, "Ink") } },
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
            _window.Content = Framed(shell, theme);
            _window.Activate();
            Program.Note(Program.Up);
            return;
        }

        var command = new CommandPage(shell, lang, desk, session);
        /* Command drives the light in the bar: there is one poll, and
           everything that shows the engine's state reads the same
           answer from it. Two pollers would eventually disagree, and
           the one on screen would be whichever answered last. */
        command.EngineStateChanged += shell.SetEngineState;
        command.ReadSupport();

        /* The pages exist from the start, and the Shell builds each
           one's element the first time it is shown. Keeping the page
           objects rather than making them per visit is what lets
           Command own the engine light the bar reads: a page thrown
           away on navigation would take the bar's only source of
           truth with it. Their timers still stop on Unloaded, so a
           page nobody is looking at costs nothing. */
        var pages = new Dictionary<string, IPage>
        {
            ["command"] = command,
            ["markets"] = new MarketsPage(shell, lang, desk),
            ["intelligence"] = new IntelligencePage(shell, kit, desk, session),
            ["strategies"] = new StrategiesPage(shell, kit, desk, session),
            ["risk"] = new RiskPage(shell, kit, desk, session),
            ["execution"] = new ExecutionPage(shell, kit, desk, session),
            ["charts"] = new ChartsPage(shell, kit, desk, session),
            ["terminal"] = new TerminalPage(shell, kit, desk, session),
            ["history"] = new HistoryPage(shell, kit, desk, session),
            ["settings"] = new SettingsPage(shell, kit, desk, session, lang, theme),
        };

        shell.Navigated += key => Program.Guarded(() =>
        {
            if (pages.TryGetValue(key, out var page)) shell.Show(page);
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
        if (stage == "login")
        {
            var only = Framed(shell, theme);
            shell.SetRail(Array.Empty<string>());
            shell.Show(login);
            _window.Content = only;
            _window.Activate();
            Program.Note(Program.Up);
            return;
        }
        session.Changed += () => Program.Guarded(() =>
        {
            shell.SetRail(session.SignedIn ? pages.Keys : Array.Empty<string>());
            shell.Show(session.SignedIn ? command : login);
        });

        Program.Note("the pages are built");
        var root = shell.Build(new Grid());
        shell.SetRail(Array.Empty<string>());
        shell.Show(login);

        /* Under the acrylic, not instead of it: the backdrop is what
           the glass has to frost, and a fully opaque root would leave
           every recipe in this window blurring a flat colour. */
        root.Background = Brush(theme, "Bg");
        _window.Content = root;
        _window.Activate();
        Program.Note(Program.Up);
    }

    /// <summary>The frame, painted and ready to be given content.</summary>
    private static Grid Framed(Shell shell, string theme)
    {
        var root = shell.Build(new Grid());
        shell.SetRail(Array.Empty<string>());
        root.Background = Brush(theme, "Bg");
        return root;
    }

    /// <summary>
    /// Which language the window speaks. The desk's own detection,
    /// given what Windows reports - the same rule the browser path
    /// runs, so a trader does not get one language in the window and
    /// another in the desk.
    /// </summary>
    private static string Language() =>
        I18n.Detect(null, null, System.Globalization.CultureInfo.CurrentUICulture.Name);

    private static SolidColorBrush Brush(string theme, string token) =>
        new(Glass.ToColor(Theme.Colour(theme, token)));
}
