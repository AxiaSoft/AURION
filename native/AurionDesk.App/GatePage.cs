using System.Text.Json.Nodes;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * The way in.
 *
 * Not a sign-in. This product has never asked a trader for a username
 * and a password on the first screen, and the native window must not
 * invent the habit: the web desk shows a licence gate, and the licence
 * is the credential. Three ways through it, and they are the three the
 * browser client has:
 *
 *   - a premium licence already on the machine, in which case nobody
 *     is asked anything at all and the desk simply opens;
 *   - a product key, activated here and then entered;
 *   - no key, and the trader goes on in free mode, which is a
 *     deliberate choice rather than a failure to have paid.
 *
 * The session itself comes from POST /api/auth/license-session, which
 * is where the owner account is created if there is not one. That is
 * the desk's business and not the window's: the window never decides
 * who the owner is, and never mints a session of its own, even though
 * it is the process holding the signing key.
 *
 * The licence is read through the engine, which takes a few seconds to
 * import numpy on a cold start. So "no answer yet" is said as waiting
 * rather than as a fault, and the gate keeps asking - a trader who
 * started the desk and the engine together should not have to press
 * anything because the engine was four seconds behind.
 */
public sealed class GatePage : IPage
{
    private readonly PageKit _kit;
    private readonly Shell _shell;
    private readonly DeskClient _desk;
    private readonly Session _session;

    private readonly TextBlock _heading;
    private readonly TextBlock _subtitle;
    private readonly TextBlock _state = new();
    private readonly TextBlock _error = new();
    private readonly TextBox _key = new();
    private readonly Button _enter = new();
    private readonly Button _free = new();

    private DispatcherQueueTimer? _timer;

    /* How many times the licence has been asked for without an
       answer. Four, at a second each, is long enough to tell a slow
       start from an engine that is not coming. */
    private int _tries;

    private JsonNode? _licence;

    public GatePage(Shell shell, PageKit kit, DeskClient desk, Session session)
    {
        _shell = shell;
        _kit = kit;
        _desk = desk;
        _session = session;
        _heading = kit.Heading("keygate.title");
        _subtitle = kit.Note("keygate.sub");
    }

    public string TitleKey => "keygate.title";

    public UIElement Build()
    {
        _key.PlaceholderText = _kit.Say("keygate.key");

        _state.Foreground = _kit.Colour("Muted");
        _state.TextWrapping = TextWrapping.Wrap;
        _state.Text = _kit.Say("keygate.engine_wait");

        _error.Foreground = _kit.Colour("Bad");
        _error.TextWrapping = TextWrapping.Wrap;
        _error.Visibility = Visibility.Collapsed;

        _enter.Content = _kit.Say("keygate.activate");
        _enter.Click += (_, _) => Program.Safely(Activate);
        _key.KeyDown += (_, e) =>
        {
            if (e.Key == Windows.System.VirtualKey.Enter) Program.Safely(Activate);
        };

        /* A button, not a link in small print. Free mode is a
           supported way to use this product, and a trader who has no
           key should not have to work out that the way past this
           screen is to ignore the field in the middle of it. */
        _free.Content = _kit.Say("keygate.free");
        _free.Click += (_, _) => Program.Safely(() => Enter("freemium"));

        var form = new StackPanel
        {
            Spacing = 12,
            MaxWidth = 420,
            HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Center,
            VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
            Children = { _heading, _subtitle, _state, _key, _enter, _free, _error },
        };

        var page = new Grid { Children = { _shell.Card(form) } };
        page.Loaded += (_, _) => Program.Guarded(() => Start(page.DispatcherQueue));
        page.Unloaded += (_, _) => Program.Guarded(Stop);
        return page;
    }

    /* ---- reading the licence ------------------------------------------- */

    private void Start(DispatcherQueue queue)
    {
        if (_timer is not null) return;
        _timer = queue.CreateTimer();
        _timer.Interval = TimeSpan.FromSeconds(1);
        _timer.Tick += (_, _) => Program.Safely(Read);
        _timer.Start();
        Program.Safely(Read);
    }

    private void Stop()
    {
        _timer?.Stop();
        _timer = null;
    }

    /// <summary>
    /// Ask what licence this machine holds, and act on the answer.
    ///
    /// A premium licence goes straight in. That is the whole point of
    /// having paid: the trader is not asked to confirm it every
    /// morning, and the gate is a screen they should see once.
    /// </summary>
    private async Task Read()
    {
        var answer = await _desk.Get("api/license");
        var data = Auth.Truthy(answer?["ok"]) ? answer?["data"] : null;
        if (data is null)
        {
            _tries++;
            Paint();
            return;
        }

        _tries = 0;
        _licence = data;
        if (Auth.Truthy(data["premium"]))
        {
            Stop();
            await Enter("auto");
            return;
        }
        Paint();
    }

    private void Paint()
    {
        /* Four seconds of silence is no longer a slow start. Say so,
           and say what the desk actually got back - "waiting" that
           never resolves is the one message a person cannot act on. */
        var stalled = _licence is null && _tries >= 4;
        _state.Text = _licence is null
            ? _kit.Say(stalled ? "keygate.engine_down" : "keygate.engine_wait")
            : _kit.Say(Auth.Truthy(_licence["premium"])
                ? "keygate.state_prem" : "keygate.state_free");

        /* The key field is only useful once the engine can answer -
           activation goes through it. Free mode does too, so both
           wait together rather than one of them failing in private. */
        _key.IsEnabled = _licence is not null;
        _enter.IsEnabled = _licence is not null;
        _free.IsEnabled = _licence is not null;
    }

    /* ---- the two ways through ------------------------------------------ */

    private async Task Activate()
    {
        var key = _key.Text.Trim();
        if (key.Length == 0)
        {
            Fail("lic.need_key");
            return;
        }

        _enter.IsEnabled = false;
        try
        {
            var answer = await _desk.Post("api/license/activate", new JsonObject { ["key"] = key });
            if (answer is null)
            {
                Fail("lic.err_engine");
                return;
            }
            if (!Auth.Truthy(answer["ok"]))
            {
                Fail(Reason(Auth.JsText(answer["error"])));
                return;
            }
            await Enter("auto");
        }
        finally
        {
            _enter.IsEnabled = true;
        }
    }

    /// <summary>
    /// Turn the licence into a session. "auto" is a licence that
    /// speaks for itself; "freemium" is the trader saying they have no
    /// key and want in anyway, which the route requires to be said out
    /// loud rather than inferred from a failure.
    /// </summary>
    private async Task Enter(string mode)
    {
        var answer = await _desk.Post("api/auth/license-session", new JsonObject { ["mode"] = mode });
        if (answer is null)
        {
            Fail("lic.err_engine");
            return;
        }
        if (!Auth.Truthy(answer["ok"]))
        {
            var detail = Auth.JsText(answer["detail"]);
            if (detail.Length > 0) Program.Note("the gate explained: " + detail);
            Fail(Reason(Auth.JsText(answer["error"])));
            return;
        }

        var data = answer["data"];
        var token = Auth.JsText(data?["token"]);
        if (token.Length == 0)
        {
            /* An "ok" with no token is not a session, and believing it
               would leave the window inside a desk where every request
               comes back 401. */
            Fail("errors.generic");
            return;
        }

        Stop();
        _key.Text = "";
        _session.Open(token, data?["user"]);
    }

    /// <summary>
    /// The route's word for what went wrong, in the desk's own
    /// sentence. These are the cases a person can do something about -
    /// a key already used, a key bound to another machine, no internet
    /// - and collapsing them into one "invalid" is what makes a
    /// licence screen unanswerable.
    /// </summary>
    /// <summary>
    /// What a refusal from the licence routes means, in words. Shared
    /// with the Upgrade page: one route answers both, so one mapping
    /// answers for both.
    /// </summary>
    internal static string Reason(string error)
    {
        /* Whatever the route said, in the log, before it is turned
           into a sentence. "Request failed" on screen with nothing
           behind it is the one failure mode that cannot be
           diagnosed from a trader's description of it. */
        Program.Note($"the licence route refused: '{error}'");
        return Mapped(error);
    }

    private static string Mapped(string error) => error switch
    {
        "invalid_key" => "lic.err_invalid",
        "key_used" => "lic.err_used",
        "unknown_key" => "lic.err_unknown",
        "machine_mismatch" => "lic.err_machine",
        "key_revoked" => "lic.err_revoked",
        "key_replaced" => "lic.err_replaced",
        "internet_required" => "lic.err_net",
        "engine_offline" => "lic.err_engine",
        "too_many_requests" => "lic.err_rate",
        "key_required" => "lic.err_required",
        _ => "errors.generic",
    };

    private void Fail(string key)
    {
        _error.Text = _kit.Say(key);
        _error.Visibility = Visibility.Visible;
    }
}
