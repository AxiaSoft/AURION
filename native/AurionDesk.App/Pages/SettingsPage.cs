using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Settings - what this desk is currently configured as.
 *
 * Read-only, and deliberately so at this stage. Every control on the
 * web settings page writes something that outlives the window: the
 * broker link, the interface language, the terminal path. A native
 * control that writes one of those through a path the web desk does
 * not share is how two halves of one product start disagreeing about
 * the same account.
 *
 * The broker link is the part worth having now, because it is the
 * answer to the question this page is usually opened for: is the
 * terminal connected, to which account, and may it trade. The last
 * of those is its own line - a connected terminal on an investor
 * password looks identical to a trading one until an order is
 * refused.
 */
public sealed class SettingsPage : SnapshotPage
{
    private readonly string _lang;
    private readonly string _theme;

    private readonly TextBlock _route = new();
    private readonly TextBlock _account = new();
    private readonly TextBlock _server = new();
    private readonly TextBlock _company = new();
    private readonly TextBlock _leverage = new();
    private readonly TextBlock _trading = new();

    public SettingsPage(Shell shell, PageKit kit, DeskClient desk, Session session,
        string lang, string theme)
        : base(shell, kit, desk, session)
    {
        _lang = lang;
        _theme = theme;
    }

    public override string TitleKey => "nav.settings";

    protected override TimeSpan Every => TimeSpan.FromSeconds(10);

    /* The MT5 ticket, the update panel and the places they report
       into. The web settings page carries both and the window
       carried neither: a desk that can see the terminal but not
       attach to it leaves the trader to do it from somewhere else. */
    private readonly TextBox _login = new();
    private readonly PasswordBox _password = new();
    private readonly TextBox _mt5Server = new();
    private readonly TextBox _path = new();
    private readonly Button _connect = new();
    private readonly Button _disconnect = new();
    private readonly TextBlock _linkSaid = new();

    /* Telegram: the status bot, which the web settings page carries
       and this window did not. It cannot trade - it reports, and it
       takes the three switches the dashboard exposes. */
    private readonly TextBox _token = new();
    private readonly CheckBox _botOn = new();
    private readonly CheckBox _onOpen = new();
    private readonly CheckBox _onClose = new();
    private readonly Button _saveBot = new();
    private readonly Button _pair = new();
    private readonly Button _testBot = new();
    private readonly TextBlock _botSaid = new();
    private readonly TextBlock _botState = new();

    private readonly TextBlock _build = new();
    private readonly TextBlock _lastCheck = new();
    private readonly TextBlock _updateSaid = new();
    private readonly Button _check = new();

    protected override void Compose(StackPanel body)
    {
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("settings.link_title"),
                Kit.Line("settings.link_route", _route),
                Kit.Line("settings.link_account", _account),
                Kit.Line("settings.link_server", _server),
                Kit.Line("settings.link_company", _company),
                Kit.Line("settings.link_leverage", _leverage),
                Kit.Line("settings.link_trading", _trading),
            },
        }));

        body.Children.Add(Shell.Card(Terminal()));
        body.Children.Add(Shell.Card(Telegram()));
        body.Children.Add(Shell.Card(Updates()));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("settings.personal"),
                Kit.Line("settings.language", Value(_lang)),
                Kit.Line("settings.theme", Value(Kit.Say(
                    _theme == Theme.Light ? "settings.theme_light" : "settings.theme_dark"))),
                /* The glass is on, and on this window it is not a
                   preference: the whole surface is composed against
                   the system backdrop. The line is here so the page
                   does not silently omit a setting the web desk has. */
                Kit.Line("settings.liquid_glass", Value(Kit.Say("about.on"))),
                Kit.Note("settings.liquid_glass_hint"),
            },
        }));
    }

    private StackPanel Terminal()
    {
        _login.PlaceholderText = Kit.Say("settings.mt5_login");
        _password.PlaceholderText = Kit.Say("settings.mt5_password");
        _mt5Server.PlaceholderText = Kit.Say("settings.mt5_server");
        _path.PlaceholderText = Kit.Say("settings.mt5_path");
        foreach (var box in new Control[] { _login, _password, _mt5Server, _path })
        {
            box.MinWidth = 200;
        }

        _connect.Content = Kit.Say("settings.connect");
        _connect.Click += (_, _) => Program.Safely(Connect);
        _disconnect.Content = Kit.Say("settings.disconnect");
        _disconnect.Click += (s, _) => Program.Safely(() => Disconnect((Button)s));

        _linkSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _linkSaid.Foreground = Kit.Colour("Muted");

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("settings.why_mt5"),
                /* The password is never stored by this window and
                   never read back from the desk - it goes straight to
                   the route that signs the terminal in. The web desk
                   says the same thing in the same place. */
                Kit.Note("settings.mt5_password_hint"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _login, _password, _mt5Server },
                },
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _path, _connect, _disconnect },
                },
                Kit.Note("settings.password_note"),
                _linkSaid,
            },
        };
    }

    private async Task Connect()
    {
        var login = _login.Text.Trim();
        if (login.Length == 0)
        {
            Said(_linkSaid, "settings.mt5_login", "Gold");
            return;
        }

        _connect.IsEnabled = false;
        try
        {
            var body = new JsonObject
            {
                ["login"] = login,
                ["password"] = _password.Password,
                ["server"] = _mt5Server.Text.Trim(),
            };
            var path = _path.Text.Trim();
            if (path.Length > 0) body["path"] = path;

            var answer = await Desk.Post("api/mt5/connect", body);
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            /* Cleared whatever happened. A password left in a box on
               a desk that stays open all day is a password on a
               screen all day. */
            _password.Password = "";
            Said(_linkSaid, ok ? "status.mt5_live" : "errors.generic", ok ? "Ok" : "Bad");
        }
        finally
        {
            _connect.IsEnabled = true;
        }
    }

    private async Task Disconnect(Button near)
    {
        if (!await Ask.Confirm(near, Kit, "settings.disconnect")) return;
        var answer = await Desk.Post("api/mt5/disconnect", new JsonObject());
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        Said(_linkSaid, ok ? "status.mt5_down" : "errors.generic", ok ? "Muted" : "Bad");
    }

    private StackPanel Telegram()
    {
        _token.PlaceholderText = Kit.Say("telegram.token_ph");
        _token.MinWidth = 280;
        _botOn.Content = Kit.Say("telegram.enable");
        _onOpen.Content = Kit.Say("telegram.notify_open");
        _onClose.Content = Kit.Say("telegram.notify_close");

        _saveBot.Content = Kit.Say("telegram.save");
        _saveBot.Click += (_, _) => Program.Safely(SaveBot);
        _pair.Content = Kit.Say("telegram.pair_go");
        _pair.Click += (_, _) => Program.Safely(Pair);
        _testBot.Content = Kit.Say("telegram.test");
        _testBot.Click += (_, _) => Program.Safely(TestBot);

        _botSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _botSaid.Foreground = Kit.Colour("Muted");

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("telegram.title"),
                Kit.Note("telegram.hint"),
                Kit.Line("about.state", _botState),
                _token,
                _botOn,
                _onOpen,
                _onClose,
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _saveBot, _pair, _testBot },
                },
                Kit.Note("telegram.pair_hint"),
                _botSaid,
            },
        };
    }

    private async Task SaveBot()
    {
        var token = _token.Text.Trim();
        if (token.Length == 0 && _botOn.IsChecked == true)
        {
            Said(_botSaid, "telegram.need_token", "Gold");
            return;
        }

        var body = new JsonObject
        {
            ["enabled"] = _botOn.IsChecked == true,
            ["notify_open"] = _onOpen.IsChecked == true,
            ["notify_close"] = _onClose.IsChecked == true,
        };
        /* An empty box does not erase a token that is already set.
           The desk returns the token masked, so sending back what
           was displayed would overwrite a working bot with a row of
           asterisks. */
        if (token.Length > 0 && !token.Contains('\u2022')) body["token"] = token;

        var answer = await Desk.Post("api/telegram", body);
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        Said(_botSaid, ok ? "telegram.saved" : "errors.generic", ok ? "Ok" : "Bad");
    }

    private async Task Pair()
    {
        var answer = await Desk.Post("api/telegram/pair", new JsonObject());
        var code = PageKit.Text(answer?["data"]?["code"]);
        if (code.Length == 0)
        {
            Said(_botSaid, "errors.generic", "Bad");
            return;
        }
        /* The code itself, not a sentence about it: it is six digits
           the trader has to type into a chat within minutes. */
        _botSaid.Text = code;
        _botSaid.Foreground = Kit.Colour("Gold");
    }

    private async Task TestBot()
    {
        var answer = await Desk.Post("api/telegram/test", new JsonObject());
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        Said(_botSaid, ok ? "telegram.saved" : "telegram.need_chat", ok ? "Ok" : "Gold");
    }

    private StackPanel Updates()
    {
        _check.Content = Kit.Say("upd.check");
        _check.Click += (_, _) => Program.Safely(Check);
        _updateSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _updateSaid.Foreground = Kit.Colour("Muted");

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("upd.title"),
                Kit.Line("upd.current_build", _build),
                Kit.Line("upd.last_check", _lastCheck),
                _check,
                _updateSaid,
            },
        };
    }

    private async Task Check()
    {
        _check.IsEnabled = false;
        _updateSaid.Text = Kit.Say("upd.checking");
        try
        {
            var answer = await Desk.Post("api/system/update/check", new JsonObject());
            var data = answer?["data"] ?? answer;
            var latest = PageKit.Text(data?["latest"] ?? data?["version"]);
            /* No version in the answer is not "you are up to date" -
               it is "nothing answered", and saying otherwise is a
               claim the desk has not earned. */
            _updateSaid.Text = latest.Length > 0 ? latest : Kit.Say("upd.check_none");
        }
        finally
        {
            _check.IsEnabled = true;
        }
    }

    private void Said(TextBlock where, string key, string token)
    {
        where.Text = Kit.Say(key);
        where.Foreground = Kit.Colour(token);
    }

    private bool _botRead;

    private static TextBlock Value(string text) => new() { Text = text };

    protected override void Paint(JsonNode? data)
    {
        var link = data?["mt5"]?["link"];
        var account = data?["mt5"]?["account"];

        var route = Auth.JsText(link?["route"]);
        _route.Text = Kit.Say(route switch
        {
            "direct" => "settings.link_direct",
            "expert" or "bridge" => "settings.link_expert",
            _ => "settings.link_none",
        });

        _account.Text = PageKit.Text(link?["login"] ?? account?["login"]);
        _server.Text = PageKit.Text(link?["server"] ?? account?["server"]);
        _company.Text = PageKit.Text(link?["company"] ?? account?["company"]);
        _leverage.Text = PageKit.Text(link?["leverage"] ?? account?["leverage"]);

        /* Three states, not two. "Cannot trade" and "not connected"
           are different problems with different fixes, and a desk
           that collapses them sends the trader to the wrong one. */
        var connected = route.Length > 0 && route != "none";
        var allowed = Auth.Truthy(link?["trade_allowed"] ?? account?["trade_allowed"]);
        _trading.Text = Kit.Say(!connected
            ? "settings.link_offline"
            : allowed ? "settings.link_can_trade" : "settings.link_read_only");
        _trading.Foreground = Kit.Colour(connected && allowed ? "Ok" : "Gold");

        _disconnect.IsEnabled = connected;

        var bot = data?["telegram"];
        var botOn = Auth.Truthy(bot?["enabled"]);
        _botState.Text = Kit.Say(Auth.Truthy(bot?["running"]) ? "telegram.running" : "telegram.stopped");
        _botState.Foreground = Kit.Colour(Auth.Truthy(bot?["running"]) ? "Ok" : "Muted");
        /* Painted once from the desk, then left alone: a poll that
           keeps rewriting the boxes would undo whatever the trader
           is in the middle of typing. */
        if (!_botRead)
        {
            _botRead = true;
            _botOn.IsChecked = botOn;
            _onOpen.IsChecked = Auth.Truthy(bot?["notify_open"]);
            _onClose.IsChecked = Auth.Truthy(bot?["notify_close"]);
            _token.Text = PageKit.Text(bot?["token"]);
        }

        var build = data?["build"];
        _build.Text = PageKit.Text(build?["version"]);
        var checkedAt = PageKit.Text(build?["checked_at"] ?? data?["updates"]?["checked_at"]);
        _lastCheck.Text = checkedAt.Length > 0 ? checkedAt : Kit.Say("upd.never_checked");
    }
}
