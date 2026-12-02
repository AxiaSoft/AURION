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

    private readonly TextBlock _engine = new();
    private readonly TextBlock _build = new();
    private readonly TextBlock _support = new();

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
        var cards = new StackPanel { Spacing = 14 };
        cards.Children.Add(_shell.Card(Section("about.state", _engine)));
        cards.Children.Add(_shell.Card(Section("upd.current_build", _build)));
        cards.Children.Add(_shell.Card(Section("about.support", _support)));

        var page = new ScrollViewer
        {
            Content = cards,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
        };

        /* Start listening only once the page is on screen, and stop
           when it leaves: a timer or a socket that outlives its view
           is a view that gets updated after it is gone. */
        page.Loaded += (_, _) => Program.Guarded(() => Start(page.DispatcherQueue));
        page.Unloaded += (_, _) => Stop();
        return page;
    }

    private StackPanel Section(string titleKey, TextBlock value)
    {
        value.TextWrapping = TextWrapping.Wrap;
        value.Foreground = _shell.Text("Ink");
        value.Text = Say("about.checking");

        return new StackPanel
        {
            Spacing = 10,
            Children =
            {
                new TextBlock
                {
                    Text = Say(titleKey),
                    FontSize = 13,
                    CharacterSpacing = 40,
                    Foreground = _shell.Text("Muted"),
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
        var up = state is "online" or "busy";
        _engine.Text = Say(up ? "status.engine_live" : "status.engine_down");
        EngineStateChanged?.Invoke(state.Length == 0 ? "offline" : state);
    }

    /// <summary>
    /// Read it all again, for the header's refresh. The same work
    /// the timer does, so there is still only one poll and still only
    /// one answer on screen.
    /// </summary>
    public Task ReadNow() => Refresh();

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
        Snapshotted?.Invoke((await _desk.Snapshot())?["data"]);

        var build = health["build"];
        var version = Text(build?["version"]);
        _build.Text = Truthy(build?["restart_required"])
            ? Say("upd.restart_hint")
            : (version.Length > 0 ? version : Say("about.checking"));
    }

    /// <summary>
    /// The support window, read off disk rather than asked for over
    /// the API: it is the one thing on this page that must be true
    /// even when nothing is answering.
    /// </summary>
    public void ReadSupport()
    {
        try
        {
            var status = SupportWindow.Status();
            _support.Text = Truthy(status["expired"])
                ? Say("sup.eos_title")
                : Say("license.st_active");
        }
        catch
        {
            _support.Text = Say("about.checking");
        }
    }

    private static string Text(JsonNode? node) => Auth.JsText(node);

    private static bool Truthy(JsonNode? node) => Auth.Truthy(node);

    private string Say(string dotted) => I18n.T(_lang, dotted);
}
