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

    private string _ticket = "";

    public LoginPage(Shell shell, PageKit kit, DeskClient desk, Session session)
    {
        _shell = shell;
        _kit = kit;
        _desk = desk;
        _session = session;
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
        _enter.Click += async (_, _) => await Submit();

        /* Enter submits. A sign-in form that only answers the mouse is
           a sign-in form every keyboard user has to be told about. */
        _pass.KeyDown += async (_, e) =>
        {
            if (e.Key == Windows.System.VirtualKey.Enter) await Submit();
        };

        var form = new StackPanel
        {
            Spacing = 12,
            MaxWidth = 380,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Children =
            {
                _kit.Heading("auth.title"),
                _kit.Note("auth.subtitle"),
                _user,
                _pass,
                _code,
                _enter,
                _error,
            },
        };

        return new Grid { Children = { _shell.Card(form) } };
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
