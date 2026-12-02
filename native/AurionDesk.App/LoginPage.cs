using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Sign in.
 *
 * The desk's own route, POST /api/auth/login, with the credentials in
 * the body - the same one the browser client posts to. The window
 * could reach into Auth directly, being the process that holds the
 * signing key, and it deliberately does not: the route is where the
 * failure count, the access log and the TOTP branch live, and a
 * second way in would be a second way in with none of those.
 *
 * Two answers are not a session. A wrong password is 401, and an
 * account with TOTP enabled answers ok with need_totp and a ticket
 * rather than a token - that second one is a real sign-in in
 * progress, so the page swaps to the code field instead of calling
 * it a failure.
 *
 * And on a machine where nobody has an account yet, this page is not
 * a sign-in at all: it creates the first one, through
 * /api/auth/setup. A desk whose first screen asks for a password
 * that cannot exist is a desk nobody can open - which is exactly
 * what the native window was until this existed. Which of the two
 * modes it is in comes from /api/meta, from the desk, not from a
 * guess here: the rules about who may be the owner (a Gmail
 * identity, and a locked one if the machine was claimed) live on
 * that route, and a window that decided for itself would be a second
 * opinion about the one account that matters.
 */
public sealed class LoginPage : IPage
{
    private readonly PageKit _kit;
    private readonly Shell _shell;
    private readonly DeskClient _desk;
    private readonly Session _session;

    private readonly TextBox _user = new();
    private readonly PasswordBox _pass = new();
    private readonly TextBox _code = new();
    private readonly TextBlock _error = new();
    private readonly Button _enter = new();

    private readonly TextBlock _heading;
    private readonly TextBlock _subtitle;

    private string _ticket = "";

    /* True when the desk says nobody has an account on this machine
       yet. The window asks once, when the page opens. */
    private bool _firstRun;

    public LoginPage(Shell shell, PageKit kit, DeskClient desk, Session session)
    {
        _shell = shell;
        _kit = kit;
        _desk = desk;
        _session = session;
        _heading = kit.Heading("auth.title");
        _subtitle = kit.Note("auth.subtitle");
    }

    public string TitleKey => "auth.title";

    public UIElement Build()
    {
        _user.PlaceholderText = _kit.Say("auth.user");
        _pass.PlaceholderText = _kit.Say("auth.pass");
        _code.PlaceholderText = _kit.Say("auth.totp");
        _code.Visibility = Visibility.Collapsed;

        _error.Foreground = _kit.Colour("Bad");
        _error.TextWrapping = TextWrapping.Wrap;
        _error.Visibility = Visibility.Collapsed;

        _enter.Content = _kit.Say("auth.enter");
        _enter.Click += (_, _) => Program.Safely(Submit);

        /* Enter submits. A sign-in form that only answers the mouse is
           a sign-in form every keyboard user has to be told about. */
        _pass.KeyDown += (_, e) =>
        {
            if (e.Key == Windows.System.VirtualKey.Enter) Program.Safely(Submit);
        };

        var form = new StackPanel
        {
            Spacing = 12,
            MaxWidth = 380,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Children =
            {
                _heading,
                _subtitle,
                _user,
                _pass,
                _code,
                _enter,
                _error,
            },
        };

        var page = new Grid { Children = { _shell.Card(form) } };
        page.Loaded += (_, _) => Program.Safely(ReadMode);
        return page;
    }

    /// <summary>
    /// Sign in, or create the first account? The desk knows; this
    /// asks it. A failure to answer leaves the page as a sign-in -
    /// the safe way round, since offering to create an owner on a
    /// machine that already has one only produces a refusal from the
    /// route anyway.
    /// </summary>
    private async Task ReadMode()
    {
        var meta = await _desk.Get("api/meta");
        var data = meta?["data"];
        _firstRun = Auth.Truthy(data?["first_run"]) || Auth.Truthy(data?["needs_owner"]);
        if (!_firstRun) return;

        _heading.Text = _kit.Say("auth.first_run");
        /* The identity rules differ from a username's, so the hint
           has to as well: the owner account is a Gmail address, and
           an admin may also be an Iranian mobile number. */
        _subtitle.Text = _kit.Say("auth.identity");
        _user.PlaceholderText = _kit.Say("auth.identity_hint");
        _enter.Content = _kit.Say(Auth.Truthy(data?["needs_owner"])
            ? "auth.create_owner" : "auth.create");
    }

    private async Task Submit()
    {
        _error.Visibility = Visibility.Collapsed;
        /* Disabled while in flight. Two presses used to mean two
           sign-ins, two access-log lines and a race over which token
           the window ends up holding. */
        _enter.IsEnabled = false;
        try
        {
            if (_ticket.Length > 0) await Code();
            else if (_firstRun) await Create();
            else await Credentials();
        }
        finally
        {
            _enter.IsEnabled = true;
        }
    }

    private async Task Credentials()
    {
        var user = _user.Text.Trim();
        if (user.Length == 0 || _pass.Password.Length == 0)
        {
            Fail("auth.need_fields");
            return;
        }

        var answer = await _desk.Post("api/auth/login", new JsonObject
        {
            ["username"] = user,
            ["password"] = _pass.Password,
        });

        if (answer is null)
        {
            Fail("status.engine_down");
            return;
        }

        if (!Auth.Truthy(answer["ok"]))
        {
            Fail("auth.invalid");
            return;
        }

        var data = answer["data"];
        if (Auth.Truthy(data?["need_totp"]))
        {
            /* Not a failure and not a session: the account has a
               second factor and the desk is waiting for it. */
            _ticket = Auth.JsText(data?["ticket"]);
            _code.Visibility = Visibility.Visible;
            _pass.Visibility = Visibility.Collapsed;
            Fail("auth.totp_need");
            _error.Foreground = _kit.Colour("Muted");
            return;
        }

        Accept(data);
    }

    /// <summary>
    /// The first account on this machine. The desk decides whether it
    /// is the owner or an administrator - that depends on whether the
    /// machine has been claimed, which this window has no business
    /// working out for itself.
    /// </summary>
    private async Task Create()
    {
        var identity = _user.Text.Trim();
        if (identity.Length == 0 || _pass.Password.Length == 0)
        {
            Fail("auth.need_fields");
            return;
        }

        /* Checked here as well as on the route. Eight characters is
           the desk's rule either way; refusing it in front of the
           person typing beats a round trip that comes back with the
           same sentence. */
        if (_pass.Password.Length < 8)
        {
            Fail("auth.weak_password");
            return;
        }

        var answer = await _desk.Post("api/auth/setup", new JsonObject
        {
            ["username"] = identity,
            ["password"] = _pass.Password,
        });

        if (answer is null)
        {
            Fail("status.engine_down");
            return;
        }

        if (!Auth.Truthy(answer["ok"]))
        {
            /* The route's own word for what is wrong, mapped to the
               desk's own sentence for it. A generic "invalid" here
               would hide the two cases a person can act on: the
               owner has to be a Gmail address, and the password is
               too short. */
            Fail(Auth.JsText(answer["error"]) switch
            {
                "need_fields" => "auth.need_fields",
                "weak_password" => "auth.weak_password",
                "owner_gmail" or "owner_mismatch" => "auth.owner_gmail",
                _ => "auth.identity",
            });
            return;
        }

        Accept(answer["data"]);
    }

    private async Task Code()
    {
        var answer = await _desk.Post("api/auth/login/totp", new JsonObject
        {
            ["ticket"] = _ticket,
            ["code"] = _code.Text.Trim(),
        });

        if (answer is null)
        {
            Fail("status.engine_down");
            return;
        }

        if (!Auth.Truthy(answer["ok"]))
        {
            Fail("auth.otp");
            return;
        }

        Accept(answer["data"]);
    }

    private void Accept(JsonNode? data)
    {
        var token = Auth.JsText(data?["token"]);
        if (token.Length == 0)
        {
            /* An "ok" with nothing in it is not a session, and
               treating it as one would leave the window believing it
               is signed in while every request comes back 401. */
            Fail("auth.invalid");
            return;
        }

        /* Nothing is kept here: the fields are cleared the moment the
           session exists, so a password is not sitting in a visual
           tree for the rest of the day. */
        _pass.Password = "";
        _code.Text = "";
        _ticket = "";
        _session.Open(token, data?["user"]);
    }

    private void Fail(string key)
    {
        _error.Text = _kit.Say(key);
        _error.Foreground = _kit.Colour("Bad");
        _error.Visibility = Visibility.Visible;
    }
}
