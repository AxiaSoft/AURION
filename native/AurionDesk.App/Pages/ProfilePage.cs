using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Profile - who this account is, how it is protected, and what it
 * is paying for.
 *
 * The web desk has carried this since there were accounts and the
 * window had nothing: a trader could not change their password,
 * could not turn on a second factor, and could not see which plan
 * was running or when it ran out - from the desk they actually
 * trade on.
 *
 * Three concerns, three cards, and deliberately three separate save
 * buttons. Preferences are harmless, a password is not, and paying
 * is a third thing again; one Save across all three is how a
 * half-typed display name ends up submitted with a password change.
 *
 * Nothing here is read back into a box after it is sent. The desk
 * returns a password hash to nobody and a TOTP secret exactly once,
 * so a form that re-read itself from the server would either show
 * nothing or show the wrong thing.
 */
public sealed class ProfilePage : SnapshotPage
{
    private readonly TextBlock _name = new();
    private readonly TextBlock _handle = new();

    /* The initials block the web desk draws in place of a photo,
       and the button that copies the handle - the one piece of
       this page a trader is asked to quote at support. */
    private readonly TextBlock _initials = new();
    private readonly Button _copy = new();
    private string _username = "";
    private readonly TextBlock _role = new();
    private readonly TextBlock _since = new();
    private readonly TextBlock _lastSeen = new();
    private readonly TextBlock _gmail = new();
    private readonly TextBlock _phone = new();

    private readonly TextBox _display = new();
    private readonly ComboBox _zone = new();
    private readonly Button _savePrefs = new();
    private readonly TextBlock _prefsSaid = new();
    private bool _prefsRead;

    private readonly PasswordBox _current = new();
    private readonly PasswordBox _next = new();
    private readonly PasswordBox _again = new();
    private readonly Button _changePass = new();
    private readonly TextBlock _passSaid = new();

    private readonly TextBlock _totpState = new();
    private readonly Button _totpStart = new();
    private readonly TextBlock _totpSecret = new();
    private readonly TextBox _totpCode = new();
    private readonly Button _totpConfirm = new();
    private readonly Button _totpOff = new();
    private readonly TextBlock _totpSaid = new();

    private readonly TextBlock _planName = new();
    private readonly TextBlock _planLeft = new();
    private readonly TextBlock _planEnds = new();
    private readonly StackPanel _plans = new();
    private readonly Button _pay = new();
    private readonly TextBlock _paySaid = new();
    private readonly StackPanel _receipts = new();
    private string _picked = "";
    private bool _plansRead;

    /* The zones the web preferences offer, in that order. A full
       tz database in a dropdown is a list nobody scrolls; these are
       the six a desk in this market is actually set to. */
    private static readonly string[] Zones =
    {
        "Asia/Tehran", "UTC", "Europe/Berlin", "Europe/London",
        "Asia/Dubai", "America/New_York",
    };

    /// <summary>Raised when the language is picked from this page.</summary>
    public event Action<string>? LanguageWanted;

    public ProfilePage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
    }

    public override string TitleKey => "profile.title";

    /* An account does not change every five seconds. */
    protected override TimeSpan Every => TimeSpan.FromSeconds(20);

    protected override void Compose(StackPanel body)
    {
        body.Children.Add(Shell.Card(Identity()));
        body.Children.Add(Shell.Card(Preferences()));
        body.Children.Add(Shell.Card(Security()));
        body.Children.Add(Shell.Card(Plan()));
        body.Children.Add(Shell.Card(Receipts()));
    }

    private StackPanel Identity()
    {
        _name.FontSize = 20;
        _name.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        _name.Foreground = Kit.Colour("Ink");
        _handle.Foreground = Kit.Colour("Muted");

        _initials.FontSize = 22;
        _initials.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        _initials.Foreground = Kit.Colour("Ink");
        _initials.VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center;

        _copy.Content = Kit.Say("profile.copy");
        _copy.Click += (_, _) => Program.Guarded(Copy);

        var crest = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 12,
            Children =
            {
                _initials,
                new StackPanel { Spacing = 2, Children = { _name, _handle } },
            },
        };

        return new StackPanel
        {
            Spacing = 6,
            Children =
            {
                crest,
                _copy,
                Kit.Line("profile.identity", _role),
                Kit.Line("profile.member", _since),
                Kit.Line("profile.last_seen", _lastSeen),
                Kit.Line("profile.gmail", _gmail),
                Kit.Line("profile.phone", _phone),
            },
        };
    }

    private StackPanel Preferences()
    {
        _display.PlaceholderText = Kit.Say("profile.name_ph");
        _display.MinWidth = 240;

        foreach (var zone in Zones) _zone.Items.Add(new ComboBoxItem { Content = zone, Tag = zone });
        _zone.MinWidth = 200;

        _savePrefs.Content = Kit.Say("profile.save_profile");
        _savePrefs.Click += (_, _) => Program.Safely(SavePrefs);
        _prefsSaid.Foreground = Kit.Colour("Muted");
        _prefsSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("profile.prefs"),
                Kit.Note("profile.why_prefs"),
                /* Labelled, both of them. A bare box with a hint
                   inside it stops saying what it is the moment
                   anything is typed into it. */
                Kit.Line("profile.name", _display),
                Kit.Line("profile.tz", _zone),
                Kit.Line("profile.lang", Pills()),
                _savePrefs,
                _prefsSaid,
            },
        };
    }

    /// <summary>
    /// The three languages the desk speaks, as the web page shows
    /// them: each pill written in its own script, because a reader
    /// looking for Persian is looking for the Persian word.
    ///
    /// Picking one recomposes the window. Every label is resolved
    /// when a page is built, so re-reading the pack without
    /// rebuilding would leave half the desk in the old language.
    /// </summary>
    private StackPanel Pills()
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        foreach (var (code, label) in new[] { ("en", "EN"), ("fa", Farsi), ("ar", Arabic) })
        {
            var pill = new Button { Content = label, Tag = code };
            pill.Click += (_, _) => Program.Guarded(() =>
            {
                Prefs.Set("lang", code);
                LanguageWanted?.Invoke(code);
            });
            row.Children.Add(pill);
        }

        return row;
    }

    /* Each language's own name for itself. Not sentences - they
       are never translated, which is the point of them. */
    private const string Farsi = "\u0641\u0627\u0631\u0633\u06cc";
    private const string Arabic = "\u0627\u0644\u0639\u0631\u0628\u064a\u0629";

    private async Task SavePrefs()
    {
        _savePrefs.IsEnabled = false;
        try
        {
            var zone = (_zone.SelectedItem as ComboBoxItem)?.Tag as string ?? "";
            var body = new JsonObject { ["display_name"] = _display.Text.Trim() };
            /* Only when one is chosen. Sending an empty zone would
               move the desk's clock to whatever the server defaults
               to, which is not what "I renamed myself" means. */
            if (zone.Length > 0) body["timezone"] = zone;

            var answer = await Desk.Post("api/profile", body);
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            Say(_prefsSaid, ok ? "profile.pw_ok" : "errors.generic", ok ? "Ok" : "Bad");
        }
        finally
        {
            _savePrefs.IsEnabled = true;
        }
    }

    private StackPanel Security()
    {
        _current.PlaceholderText = Kit.Say("profile.current");
        _next.PlaceholderText = Kit.Say("profile.next");
        _again.PlaceholderText = Kit.Say("auth.pass2");
        foreach (var box in new PasswordBox[] { _current, _next, _again }) box.MinWidth = 200;

        _changePass.Content = Kit.Say("profile.password");
        _changePass.Click += (_, _) => Program.Safely(ChangePassword);
        _passSaid.Foreground = Kit.Colour("Muted");
        _passSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;

        _totpStart.Content = Kit.Say("profile.totp_start");
        _totpStart.Click += (_, _) => Program.Safely(TotpStart);
        /* The pack's own six-zero hint, not a literal: the desk
           writes Persian and Arabic digits elsewhere and a Latin
           000000 beside them is half-translated. */
        _totpCode.PlaceholderText = Kit.Say("profile.code");
        _totpCode.MaxLength = 6;
        _totpCode.MinWidth = 120;
        _totpConfirm.Content = Kit.Say("profile.totp_confirm");
        _totpConfirm.Click += (_, _) => Program.Safely(TotpConfirm);
        _totpOff.Content = Kit.Say("profile.totp_disable");
        _totpOff.Click += (s, _) => Program.Safely(() => TotpOff((Button)s));

        /* The secret is shown once, as text that can be read and
           typed into an authenticator. It is deliberately not a
           QR: this window has no camera pointed at it, and the
           string is the thing that actually has to be copied. */
        _totpSecret.FontFamily = PageKit.Mono;
        _totpSecret.IsTextSelectionEnabled = true;
        _totpSecret.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _totpSecret.Visibility = Microsoft.UI.Xaml.Visibility.Collapsed;
        _totpSaid.Foreground = Kit.Colour("Muted");
        _totpSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("profile.security"),
                Kit.Note("profile.why_security"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _current, _next, _again },
                },
                _changePass,
                _passSaid,
                Kit.Heading("profile.totp"),
                Kit.Note("profile.totp_warn"),
                _totpState,
                _totpSecret,
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _totpStart, _totpCode, _totpConfirm, _totpOff },
                },
                _totpSaid,
            },
        };
    }

    private async Task ChangePassword()
    {
        if (_next.Password.Length == 0)
        {
            Say(_passSaid, "profile.next", "Gold");
            return;
        }

        /* Checked here as well as on the desk. A mistyped repeat is
           the one failure the window can catch without a round trip,
           and catching it means the trader is not told "wrong
           password" for a password they typed correctly once. */
        if (_next.Password != _again.Password)
        {
            Say(_passSaid, "auth.pass2", "Bad");
            return;
        }

        _changePass.IsEnabled = false;
        try
        {
            var answer = await Desk.Post("api/profile/password", new JsonObject
            {
                ["current"] = _current.Password,
                ["next"] = _next.Password,
            });
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            /* Cleared whatever happened: three password boxes left
               full on a desk that stays open all day are three
               passwords on a screen all day. */
            _current.Password = "";
            _next.Password = "";
            _again.Password = "";
            Say(_passSaid, ok ? "profile.pw_ok" : "errors.generic", ok ? "Ok" : "Bad");
        }
        finally
        {
            _changePass.IsEnabled = true;
        }
    }

    private async Task TotpStart()
    {
        var answer = await Desk.Post("api/profile/totp/start", new JsonObject());
        var secret = PageKit.Text(answer?["data"]?["secret"] ?? answer?["secret"]);
        if (secret.Length == 0)
        {
            Say(_totpSaid, "errors.generic", "Bad");
            return;
        }

        _totpSecret.Text = secret;
        _totpSecret.Visibility = Microsoft.UI.Xaml.Visibility.Visible;
        Say(_totpSaid, "profile.totp_secret", "Gold");
    }

    private async Task TotpConfirm()
    {
        var answer = await Desk.Post("api/profile/totp/confirm",
            new JsonObject { ["code"] = _totpCode.Text.Trim() });
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        _totpCode.Text = "";
        if (ok)
        {
            /* Off the screen the moment it is in use. A secret left
               on a desk is a second factor that is not one. */
            _totpSecret.Text = "";
            _totpSecret.Visibility = Microsoft.UI.Xaml.Visibility.Collapsed;
        }

        Say(_totpSaid, ok ? "profile.totp_on" : "errors.generic", ok ? "Ok" : "Bad");
    }

    private async Task TotpOff(Button near)
    {
        if (!await Ask.Confirm(near, Kit, "profile.totp_disable")) return;
        var answer = await Desk.Post("api/profile/totp/disable",
            new JsonObject { ["code"] = _totpCode.Text.Trim() });
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        _totpCode.Text = "";
        Say(_totpSaid, ok ? "profile.totp_off" : "errors.generic", ok ? "Ok" : "Bad");
    }

    private StackPanel Plan()
    {
        _planName.FontSize = 18;
        _planName.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        _planName.Foreground = Kit.Colour("Ink");
        _planLeft.Foreground = Kit.Colour("Muted");
        _planEnds.Foreground = Kit.Colour("Muted");

        _plans.Spacing = 6;
        _pay.Content = Kit.Say("profile.pay");
        _pay.Click += (_, _) => Program.Safely(Checkout);
        _paySaid.Foreground = Kit.Colour("Muted");
        _paySaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("profile.current_plan"),
                Kit.Note("profile.why_plan"),
                _planName,
                _planLeft,
                _planEnds,
                Kit.Heading("profile.choose"),
                _plans,
                _pay,
                _paySaid,
            },
        };
    }

    /// <summary>
    /// Put the handle on the clipboard.
    ///
    /// The button says so afterwards rather than silently
    /// succeeding: a copy that leaves no trace is one a trader
    /// presses three times.
    /// </summary>
    private void Copy()
    {
        if (_username.Length == 0) return;

        var parcel = new Windows.ApplicationModel.DataTransfer.DataPackage();
        parcel.SetText("@" + _username);
        Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(parcel);
        _copy.Content = Kit.Say("profile.copied");
    }

    private StackPanel Receipts()
    {
        _receipts.Spacing = 4;
        return new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Heading("profile.history"), _receipts },
        };
    }

    private async Task Checkout()
    {
        if (_picked.Length == 0)
        {
            Say(_paySaid, "profile.choose", "Gold");
            return;
        }

        _pay.IsEnabled = false;
        try
        {
            var answer = await Desk.Post("api/billing/checkout",
                new JsonObject { ["plan"] = _picked });
            if (answer is null || !Auth.Truthy(answer["ok"]))
            {
                /* The desk refuses checkout until a contact channel
                   is proven, and saying so is more use than "failed":
                   it is the one refusal the trader can act on. */
                var why = Auth.JsText(answer?["error"]);
                Say(_paySaid, why == "verify_first" ? "profile.verify_first" : "errors.generic", "Bad");
                return;
            }

            /* The gateway is a browser journey. The window opens it
               in the system browser rather than pretending a payment
               page belongs inside a trading desk. */
            var url = PageKit.Text(answer["data"]?["url"] ?? answer["url"]);
            if (url.Length > 0)
            {
                /* ShellExecute rather than the WinRT launcher: this
                   process is unpackaged, and the shell is the part
                   of Windows that is certain to be there. */
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
                {
                    FileName = url,
                    UseShellExecute = true,
                });
                Say(_paySaid, "profile.pay", "Ok");
                return;
            }

            Say(_paySaid, "profile.gateway_off", "Gold");
        }
        finally
        {
            _pay.IsEnabled = true;
        }
    }

    protected override void Paint(JsonNode? data)
    {
        var who = data?["user"];
        var licence = data?["license"];

        var display = PageKit.Text(who?["display_name"]);
        var handle = PageKit.Text(who?["username"]);
        _name.Text = display.Length > 0 ? display : handle;
        _handle.Text = handle.Length > 0 ? "@" + handle : "";
        _username = handle;

        /* Two letters off whatever the account is called, Latin or
           Persian - a desk read in Tehran must not draw an empty
           square because the name is not spelled in ASCII. */
        var called = PageKit.Text(who["display_name"]);
        if (called.Length == 0) called = handle;
        var letters = new string(called.Where(char.IsLetterOrDigit).Take(2).ToArray());
        _initials.Text = letters.Length > 0 ? letters.ToUpperInvariant() : "A";
        _copy.IsEnabled = handle.Length > 0;
        _role.Text = PageKit.Text(who?["role"]);
        _since.Text = Ten(PageKit.Text(who?["created"]));
        _lastSeen.Text = Ten(PageKit.Text(who?["last_login"]));

        /* States whether it is there AND whether it is proven, in
           words. A different colour is not an answer to "is this
           verified" for anyone who cannot see the colour. */
        _gmail.Text = Contact(who?["gmail"], who?["gmail_verified"], "profile.no_mail");
        _phone.Text = Contact(who?["phone"], who?["phone_verified"], "profile.no_phone");

        var totpOn = Auth.Truthy(who?["totp_enabled"]);
        _totpState.Text = Kit.Say(totpOn ? "profile.totp_on" : "profile.totp_off");
        _totpState.Foreground = Kit.Colour(totpOn ? "Ok" : "Muted");
        _totpStart.IsEnabled = !totpOn;
        _totpConfirm.IsEnabled = !totpOn;
        _totpOff.IsEnabled = totpOn;

        if (!_prefsRead && who is not null)
        {
            _prefsRead = true;
            _display.Text = display;
            var zone = PageKit.Text(who["timezone"]);
            foreach (var item in _zone.Items)
            {
                if (item is ComboBoxItem box && (box.Tag as string) == zone) _zone.SelectedItem = box;
            }
        }

        var label = PageKit.Text(licence?["plan_label"] ?? licence?["plan"]);
        _planName.Text = label.Length > 0 ? label : Kit.Say("profile.trial");
        var days = PageKit.Number(licence?["days_left"]);
        _planLeft.Text = days is null
            ? Kit.Say("profile.trial")
            : Kit.Say("profile.remaining").Replace("{n}", PageKit.Show(days, 0));
        _planEnds.Text = PageKit.Text(licence?["expires"]);

        Program.Safely(Catalogue);
    }

    /// <summary>
    /// The plans and the receipts, asked for once.
    ///
    /// Neither is in the snapshot - they are the desk's own, not the
    /// engine's - and neither changes while the page is open, so
    /// re-reading them on every poll would be two requests a poll
    /// for an answer that never moves.
    /// </summary>
    private async Task Catalogue()
    {
        if (_plansRead) return;
        _plansRead = true;

        var catalogue = (await Desk.Get("api/billing/plans"))?["data"];
        var rows = PageKit.Rows(catalogue?["plans"]);
        _plans.Children.Clear();
        foreach (var plan in rows)
        {
            var id = PageKit.Text(plan?["id"]);
            if (id.Length == 0) continue;

            var amount = PageKit.Number(plan?["amount"]);
            var days = PageKit.Number(plan?["days"]);

            /* Priced in toman, as the web desk prices it: the
               config is in rial and no Iranian trader reads a
               price in rial. The monthly figure underneath is what
               makes a six-month plan comparable to a one-month
               one, which is the whole reason the longer plans
               exist. */
            var monthly = amount is not null && days is not null && days.Value > 0
                ? PageKit.Show((amount.Value / 10) / (days.Value / 30), 0)
                : PageKit.Dash;

            var face = new StackPanel
            {
                Spacing = 4,
                Children =
                {
                    new TextBlock
                    {
                        /* One plan is marked as the one most
                           people take. It is the same plan the
                           browser marks. */
                        Text = id == Popular ? Kit.Say("profile.popular") : "",
                        FontSize = 11,
                        Foreground = Kit.Colour("Gold"),
                    },
                    new TextBlock
                    {
                        Text = PageKit.Text(plan?["label"]),
                        FontSize = 15,
                        Foreground = Kit.Colour("Ink"),
                    },
                    new TextBlock
                    {
                        Text = (amount is null ? PageKit.Dash : PageKit.Show(amount.Value / 10, 0))
                            + "  ·  " + monthly + " " + Kit.Say("profile.per_month"),
                        FontFamily = PageKit.Mono,
                        Foreground = Kit.Colour("Ink"),
                    },
                    Feature("profile.feature_live"),
                    new TextBlock
                    {
                        Text = Kit.Say("profile.feature_days")
                            .Replace("{n}", days is null ? PageKit.Dash : PageKit.Show(days.Value, 0)),
                        FontSize = 12,
                        Foreground = Kit.Colour("Muted"),
                    },
                    Feature("profile.feature_renew"),
                },
            };

            var button = new Button
            {
                Content = face,
                HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Stretch,
                HorizontalContentAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Stretch,
                Padding = new Microsoft.UI.Xaml.Thickness(10),
                Tag = id,
            };
            button.Click += (s, _) => Program.Guarded(() => Pick((Button)s));
            _plans.Children.Add(button);
        }

        if (_plans.Children.Count == 0) _plans.Children.Add(Kit.Note("profile.gateway_off"));

        var history = (await Desk.Get("api/billing/history"))?["data"];
        _receipts.Children.Clear();
        foreach (var row in PageKit.Rows(history))
        {
            var amount = PageKit.Number(row?["amount"]);
            _receipts.Children.Add(Kit.Row(new[]
            {
                PageKit.Text(row?["plan"]),
                PageKit.Text(row?["status"]),
                amount is null ? PageKit.Dash : PageKit.Show(amount.Value / 10, 0),
            }, "Ink"));
        }

        if (_receipts.Children.Count == 0) _receipts.Children.Add(Kit.Note("profile.pay_none"));
    }

    /* The plan the desk puts forward, named as the browser names
       it rather than worked out from the prices. */
    private const string Popular = "m6";

    private TextBlock Feature(string key) => new()
    {
        Text = Kit.Say(key),
        FontSize = 12,
        Foreground = Kit.Colour("Muted"),
    };

    /// <summary>Mark one plan, unmark the rest.</summary>
    private void Pick(Button chosen)
    {
        _picked = chosen.Tag as string ?? "";
        foreach (var child in _plans.Children)
        {
            if (child is not Button button) continue;
            var on = ReferenceEquals(button, chosen);
            button.BorderBrush = Kit.Colour(on ? "Accent" : "Line");
            button.BorderThickness = new Microsoft.UI.Xaml.Thickness(on ? 2 : 1);
        }
    }

    private string Contact(JsonNode? value, JsonNode? verified, string none)
    {
        var text = PageKit.Text(value);
        if (text.Length == 0) return Kit.Say(none);
        return text + "  ·  " + Kit.Say(Auth.Truthy(verified) ? "profile.verified" : "profile.unverified");
    }

    /// <summary>A date, without the time nobody reads.</summary>
    private static string Ten(string stamp) =>
        stamp.Length >= 10 ? stamp[..10] : (stamp.Length > 0 ? stamp : PageKit.Dash);

    private void Say(TextBlock where, string key, string token)
    {
        where.Text = Kit.Say(key);
        where.Foreground = Kit.Colour(token);
    }
}
