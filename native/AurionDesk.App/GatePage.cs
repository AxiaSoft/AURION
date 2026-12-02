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

    private readonly TextBlock _state = new();
    private readonly TextBlock _error = new();
    private readonly TextBox _key = new();
    private readonly Button _enter = new();
    private readonly Button _free = new();
    private readonly Button _buy = new();
    private readonly Button _retry = new();
    private readonly TextBlock _detail = new();
    private readonly List<(string Code, Button Button)> _langs = new();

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
    }

    public string TitleKey => "keygate.title";

    /// <summary>
    /// The trader picked a language from the gate's own pills.
    ///
    /// The web gate carries them because the first screen is the one
    /// a person reaches before they have found settings, and a desk
    /// that opens in a language you do not read has no way out of
    /// itself. Handled by the window, which rebuilds in the new
    /// language - see AurionApp.Compose.
    /// </summary>
    public event Action<string>? LanguageWanted;

    public UIElement Build()
    {
        /* The gate, as apps/web/index.html writes it: a brand column
           and a card, side by side, in a shell 980 wide. The card
           carries the language pills, a badge, the title and lede,
           the key field, and then - in this order - activate, buy,
           free, the limits note, the state line, the detail and the
           retry. Nothing here is invented and nothing is left out. */
        var card = GateCard();
        var brand = BrandColumn();

        var shell = new Grid
        {
            ColumnSpacing = 28,
            RowSpacing = 16,
            MaxWidth = 980,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };
        shell.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1.1, GridUnitType.Star) });
        shell.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(0.9, GridUnitType.Star) });
        shell.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        shell.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        shell.Children.Add(brand);
        shell.Children.Add(card);

        var page = new Grid { Padding = new Thickness(24), Children = { shell } };

        /* The stylesheet's one breakpoint for this screen. Wide: the
           brand on the left, the card on the right. Under 900 the
           two become one column, the CARD GOES FIRST - order:-1 in
           the sheet, because the thing you came to do should not be
           below a page of selling - and the three points are
           hidden. */
        var wide = true;
        void Fit(double width)
        {
            var now = width <= 0 || width >= 900;
            if (now == wide && width > 0) return;
            wide = now;

            shell.MaxWidth = wide ? 980 : 440;
            shell.ColumnDefinitions[1].Width = wide
                ? new GridLength(0.9, GridUnitType.Star)
                : new GridLength(0);

            Grid.SetColumn(brand, 0);
            Grid.SetRow(brand, wide ? 0 : 1);
            Grid.SetRowSpan(brand, wide ? 2 : 1);
            Grid.SetColumn(card, wide ? 1 : 0);
            Grid.SetRow(card, 0);

            _points.Visibility = wide ? Visibility.Visible : Visibility.Collapsed;
            card.Padding = wide
                ? new Thickness(32, 36, 32, 28)
                : new Thickness(18, 24, 18, 20);
        }

        Fit(0);
        page.SizeChanged += (_, e) => Program.Guarded(() => Fit(e.NewSize.Width));

        page.Loaded += (_, _) => Program.Guarded(() => Start(page.DispatcherQueue));
        page.Unloaded += (_, _) => Program.Guarded(Stop);
        return page;
    }

    /* ---- the brand column ---------------------------------------------- */

    private readonly StackPanel _points = new() { Spacing = 10, Margin = new Thickness(0, 22, 0, 0) };

    private StackPanel BrandColumn()
    {
        var column = new StackPanel { Padding = new Thickness(8, 28, 8, 28) };

        /* The mark, standing on its own. No plate behind it: the
           stylesheet took that away on purpose, because a frame
           drawn around something that already has a silhouette is
           the shape you read first. */
        if (Picture("icons/mark.png", "assets/mark.png") is { } mark)
        {
            mark.Width = 164;
            mark.Height = 164;
            mark.HorizontalAlignment = HorizontalAlignment.Left;
            mark.Margin = new Thickness(0, 0, 0, 20);
            column.Children.Add(mark);
        }

        column.Children.Add(new TextBlock
        {
            Text = _kit.Say("auth.kicker"),
            FontSize = 12,
            /* Spaced and upper-cased only in a Latin script: the
               stylesheet turns both off for RTL, where letter
               spacing breaks the joins between letters. */
            CharacterSpacing = _latin ? 140 : 0,
            Foreground = _kit.Colour("Gold"),
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, 0, 0, 10),
        });

        column.Children.Add(new TextBlock
        {
            Text = _kit.Say("brand.name"),
            FontSize = 48,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            CharacterSpacing = _latin ? 160 : 40,
            Foreground = _kit.Colour("Ink"),
            Margin = new Thickness(0, 0, 0, 10),
        });

        column.Children.Add(new TextBlock
        {
            Text = _kit.Say("brand.tagline"),
            FontSize = 14,
            Foreground = _kit.Colour("Muted"),
            TextWrapping = TextWrapping.Wrap,
            LineHeight = 24,
        });

        column.Children.Add(Licensed());

        foreach (var key in new[] { "auth.point1", "auth.point2", "auth.point3" })
        {
            _points.Children.Add(new Border
            {
                BorderThickness = new Thickness(1),
                BorderBrush = _kit.Colour("Line"),
                CornerRadius = new CornerRadius(14),
                Padding = new Thickness(14, 10, 14, 10),
                Child = new TextBlock
                {
                    Text = _kit.Say(key),
                    FontSize = 14,
                    LineHeight = 22,
                    TextWrapping = TextWrapping.Wrap,
                    Foreground = _kit.Colour("Ink"),
                },
            });
        }
        column.Children.Add(_points);

        return column;
    }

    /// <summary>The "Licensed by Axiasoft" slot under the tagline.</summary>
    private Border Licensed()
    {
        var row = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            VerticalAlignment = VerticalAlignment.Center,
        };

        if (Picture("assets/axiasoft-logo.png") is { } logo)
        {
            logo.Width = 36;
            logo.Height = 36;
            row.Children.Add(logo);
        }

        row.Children.Add(new TextBlock
        {
            Text = _kit.Say("auth.licensed_by"),
            FontSize = 12,
            CharacterSpacing = _latin ? 40 : 0,
            Foreground = _kit.Colour("Gold"),
            TextWrapping = TextWrapping.Wrap,
            VerticalAlignment = VerticalAlignment.Center,
        });

        return new Border
        {
            BorderThickness = new Thickness(1),
            BorderBrush = _kit.Colour("Line"),
            CornerRadius = new CornerRadius(14),
            Padding = new Thickness(12, 10, 12, 10),
            Margin = new Thickness(0, 16, 0, 0),
            MaxWidth = 280,
            HorizontalAlignment = HorizontalAlignment.Left,
            Child = row,
        };
    }

    /* ---- the card ------------------------------------------------------- */

    private Border GateCard()
    {
        var body = new StackPanel { Spacing = 0 };

        body.Children.Add(LanguagePills());
        body.Children.Add(Badge());

        body.Children.Add(Centred(new TextBlock
        {
            Text = _kit.Say("keygate.title"),
            FontSize = 24,
            Foreground = _kit.Colour("Ink"),
            Margin = new Thickness(0, 8, 0, 6),
        }));

        body.Children.Add(Centred(new TextBlock
        {
            Text = _kit.Say("keygate.sub"),
            FontSize = 14,
            LineHeight = 24,
            TextWrapping = TextWrapping.Wrap,
            Foreground = _kit.Colour("Muted"),
            Margin = new Thickness(0, 0, 0, 22),
        }));

        /* A caption above the field, as .field has - not a
           placeholder standing in for one. A placeholder disappears
           the moment anybody types, and then the only thing naming
           the field is gone. */
        body.Children.Add(new TextBlock
        {
            Text = _kit.Say("keygate.key"),
            FontSize = 12,
            Foreground = _kit.Colour("Muted"),
            Margin = new Thickness(0, 0, 0, 8),
        });

        _key.PlaceholderText = KeyShape;
        _key.FontFamily = PageKit.Mono;
        _key.TextAlignment = TextAlignment.Center;
        _key.CharacterSpacing = 20;
        /* A product key is Latin whatever the desk is reading in. */
        _key.FlowDirection = FlowDirection.LeftToRight;
        _key.MaxWidth = double.PositiveInfinity;
        _key.HorizontalAlignment = HorizontalAlignment.Stretch;
        _key.Margin = new Thickness(0, 0, 0, 14);
        _key.KeyDown += (_, e) =>
        {
            if (e.Key == Windows.System.VirtualKey.Enter) Program.Safely(Activate);
        };
        body.Children.Add(_key);

        _error.Foreground = _kit.Colour("Bad");
        _error.TextWrapping = TextWrapping.Wrap;
        _error.TextAlignment = TextAlignment.Center;
        _error.Visibility = Visibility.Collapsed;
        body.Children.Add(_error);

        _enter.Content = _kit.Say("keygate.activate");
        _enter.Click += (_, _) => Program.Safely(Activate);
        body.Children.Add(Block(_enter, accent: true));

        /* Only when the licence names a shop. The web button is
           hidden until store_url comes back, because a button that
           opens nothing is worse than no button. */
        _buy.Content = _kit.Say("keygate.buy");
        _buy.Visibility = Visibility.Collapsed;
        _buy.Click += (_, _) => Program.Guarded(Buy);
        body.Children.Add(Block(_buy));

        _free.Content = _kit.Say("keygate.free");
        _free.Click += (_, _) => Program.Safely(() => Enter("freemium"));
        body.Children.Add(Block(_free));

        body.Children.Add(Centred(new TextBlock
        {
            Text = _kit.Say("keygate.limits"),
            FontSize = 12,
            TextWrapping = TextWrapping.Wrap,
            Foreground = _kit.Colour("Faint"),
            Margin = new Thickness(0, 12, 0, 0),
        }));

        _state.FontSize = 12;
        _state.FontFamily = PageKit.Mono;
        _state.TextAlignment = TextAlignment.Center;
        _state.TextWrapping = TextWrapping.Wrap;
        _state.Foreground = _kit.Colour("Muted");
        _state.Text = _kit.Say("keygate.engine_wait");
        _state.Margin = new Thickness(0, 8, 0, 0);
        body.Children.Add(_state);

        _detail.FontSize = 12;
        _detail.FontFamily = PageKit.Mono;
        _detail.TextAlignment = TextAlignment.Center;
        _detail.TextWrapping = TextWrapping.Wrap;
        _detail.Foreground = _kit.Colour("Faint");
        _detail.Visibility = Visibility.Collapsed;
        _detail.Margin = new Thickness(0, 6, 0, 0);
        body.Children.Add(_detail);

        _retry.Content = _kit.Say("keygate.retry");
        _retry.Visibility = Visibility.Collapsed;
        _retry.Click += (_, _) => Program.Safely(Again);
        body.Children.Add(Block(_retry));

        var card = _shell.Card(body);
        /* The auth card is deeper than a stage card: 36 over 32,
           and a 28px corner. */
        card.Padding = new Thickness(32, 36, 32, 28);
        card.CornerRadius = new CornerRadius(28);
        return card;
    }

    /// <summary>EN, فارسی, العربية - the three the desk speaks.</summary>
    private StackPanel LanguagePills()
    {
        var row = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 0, 0, 18),
        };

        foreach (var (code, label) in new[] { ("en", "EN"), ("fa", "فارسی"), ("ar", "العربية") })
        {
            var on = string.Equals(code, _kit.Lang, StringComparison.OrdinalIgnoreCase);
            var pill = new Button
            {
                Content = label,
                FontSize = 12,
                Padding = new Thickness(12, 6, 12, 6),
                CornerRadius = new CornerRadius(999),
                BorderThickness = new Thickness(1),
                BorderBrush = on ? _kit.Colour("Gold") : _kit.Colour("Line"),
                Background = on ? _kit.Colour("Gold") : _kit.Colour("Glass2"),
                Foreground = _kit.Colour(on ? "OnAccent" : "Muted"),
            };
            var picked = code;
            pill.Click += (_, _) => Program.Guarded(() => LanguageWanted?.Invoke(picked));
            _langs.Add((code, pill));
            row.Children.Add(pill);
        }

        return row;
    }

    /// <summary>The key badge over the title.</summary>
    private Border Badge() => new()
    {
        Width = 56,
        Height = 56,
        CornerRadius = new CornerRadius(16),
        BorderThickness = new Thickness(1),
        BorderBrush = _kit.Colour("Accent"),
        HorizontalAlignment = HorizontalAlignment.Center,
        Margin = new Thickness(0, 0, 0, 14),
        Child = new FontIcon
        {
            Glyph = "\uE192",
            FontSize = 26,
            Foreground = _kit.Colour("Cyan"),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        },
    };

    /// <summary>A full-width button, the way .btn.block reads.</summary>
    private Button Block(Button button, bool accent = false)
    {
        button.HorizontalAlignment = HorizontalAlignment.Stretch;
        button.HorizontalContentAlignment = HorizontalAlignment.Center;
        button.Padding = new Thickness(14, 10, 14, 10);
        button.CornerRadius = new CornerRadius(14);
        button.Margin = new Thickness(0, 8, 0, 0);
        button.BorderThickness = new Thickness(1);
        button.BorderBrush = accent ? _kit.Colour("Accent") : _kit.Colour("Line");
        button.Background = accent ? _kit.Colour("Accent") : _kit.Colour("Glass2");
        button.Foreground = _kit.Colour(accent ? "OnAccent" : "Ink");
        return button;
    }

    private static TextBlock Centred(TextBlock text)
    {
        text.TextAlignment = TextAlignment.Center;
        text.HorizontalAlignment = HorizontalAlignment.Center;
        return text;
    }

    /// <summary>A shipped picture, or nothing at all.</summary>
    private static Image? Picture(params string[] names)
    {
        foreach (var name in names)
        {
            if (Shell.Asset(name) is not { } file) continue;
            try
            {
                return new Image
                {
                    Source = new Microsoft.UI.Xaml.Media.Imaging.BitmapImage(new Uri(file)),
                    Stretch = Microsoft.UI.Xaml.Media.Stretch.Uniform,
                };
            }
            catch (Exception e)
            {
                Program.Note("the gate's " + name + " would not load: " + e.Message);
            }
        }

        return null;
    }

    /// <summary>What a product key looks like, as the web placeholder spells it.</summary>
    private const string KeyShape = "AXIA-M1-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX";

    /// <summary>Is the desk being read in a Latin script right now.</summary>
    private bool _latin => _kit.Latin;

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
            /* Kept so the detail line has something true to say.
               "The engine is not responding" with nothing behind it
               is the one failure a trader cannot describe over the
               telephone. */
            _why = answer is null ? "engine_offline" : Auth.JsText(answer["error"]);
            _tries++;
            Paint();
            return;
        }

        _why = "";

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

        /* What the desk actually got back, and the way to ask again.
           Both appear only once waiting has plainly failed, exactly
           as paintGate does in the browser. */
        _detail.Visibility = stalled ? Visibility.Visible : Visibility.Collapsed;
        _detail.Text = stalled
            ? _kit.Say("keygate.engine_hint") + " \u00b7 " + (_why.Length > 0 ? _why : "engine_offline")
            : "";
        _retry.Visibility = stalled ? Visibility.Visible : Visibility.Collapsed;

        /* The shop, only when the licence names one. */
        _store = Auth.JsText(_licence?["store_url"]);
        _buy.Visibility = _store.Length > 0 ? Visibility.Visible : Visibility.Collapsed;

        /* The key field is only useful once the engine can answer -
           activation goes through it. Free mode does too, so both
           wait together rather than one of them failing in private. */
        _key.IsEnabled = _licence is not null;
        _enter.IsEnabled = _licence is not null;
        _free.IsEnabled = _licence is not null;
    }

    /// <summary>Where a key is bought, when the licence route says.</summary>
    private string _store = "";

    /// <summary>The last thing the licence read failed with.</summary>
    private string _why = "";

    private void Buy()
    {
        if (_store.Length == 0) return;
        try
        {
            System.Diagnostics.Process.Start(
                new System.Diagnostics.ProcessStartInfo(_store) { UseShellExecute = true });
        }
        catch (Exception e)
        {
            Program.Note("the shop would not open: " + e.Message);
        }
    }

    /// <summary>
    /// Ask again, properly.
    ///
    /// This screen appears for a licence that could not be READ, and
    /// by far the commonest reason is an engine that is not running -
    /// so the request that matters is the one that lets the desk
    /// start it again. /api/meta is where that lives, and the web
    /// retry calls the same thing for the same reason.
    /// </summary>
    private async Task Again()
    {
        _retry.IsEnabled = false;
        try
        {
            _tries = 0;
            Paint();
            await _desk.Get("api/meta");
            await Read();
            if (_licence is null) _tries = 4;
            Paint();
        }
        finally
        {
            _retry.IsEnabled = true;
        }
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
