using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Upgrade - what this machine's licence does and does not open.
 *
 * The same page the web desk shows, and deliberately the same tone:
 * the free desk is a working desk, and this page says so first. What
 * a key buys is listed as a list of features with their state beside
 * them, not as a wall of persuasion - a trader deciding whether to
 * pay is better served by an accurate inventory than by an argument.
 *
 * The key field here is the same route the first-run gate posts to.
 * A machine that was activated at the gate never sees this page ask
 * again; a machine that chose free can come back and change its mind
 * without restarting the desk.
 */
public sealed class UpgradePage : SnapshotPage
{
    private readonly TextBlock _plan = new();
    private readonly TextBlock _days = new();
    private readonly TextBlock _activated = new();
    private readonly TextBlock _expires = new();

    /* Where a key is bought. The web page carries the shop button
       beside the box the key goes into, which is the order the
       trader needs them in: a desk that asks for a key without
       saying where one comes from is a locked door with no
       handle. */
    private readonly Button _store = new();
    private readonly TextBlock _storeNote = new();
    private string _storeUrl = "";
    private readonly StackPanel _features = new() { Spacing = 6 };
    private readonly TextBlock _note = new();

    private readonly TextBox _key = new();
    private readonly Button _activate = new();
    private readonly TextBlock _message = new();

    public UpgradePage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
    }

    public override string TitleKey => "nav.upgrade";

    protected override TimeSpan Every => TimeSpan.FromSeconds(10);

    /* The licence, not the account. /api/license is what the gate
       reads and what the engine enforces against; reading the
       snapshot's copy of it would put this page one poll behind the
       thing it is about. */
    protected override Task<JsonNode?> Fetch() => Desk.Get("api/license");

    /* What a key opens, in the web desk's order. */
    private static readonly (string Flag, string Key)[] Features =
    {
        ("prop", "upgrade.f_prop"),
        ("scalping", "upgrade.f_scalp"),
        ("strategy_upload", "upgrade.f_upload"),
        ("telegram", "upgrade.f_telegram"),
        ("news", "upgrade.f_news"),
        ("chart_signals", "upgrade.f_chart_signals"),
        ("volume_mode", "upgrade.f_volume"),
        ("themes", "upgrade.f_themes"),
    };

    protected override void Compose(StackPanel body)
    {
        _note.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _note.Foreground = Kit.Colour("Muted");

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("upgrade.now"),
                Kit.Line("lic.plan", _plan),
                Kit.Line("lic.activated", _activated),
                Kit.Line("lic.expires", _expires),
                Kit.Line("upgrade.days", _days),
                _note,
            },
        }));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Heading("upgrade.features"), _features },
        }));

        _store.Content = Kit.Say("keygate.buy");
        _store.IsEnabled = false;
        _store.Click += (_, _) => Program.Guarded(Buy);
        _storeNote.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _storeNote.Foreground = Kit.Colour("Bad");

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("upgrade.buy"),
                Kit.Note("upgrade.store_hint"),
                _store,
                _storeNote,
            },
        }));

        _key.PlaceholderText = Kit.Say("keygate.key");
        _activate.Content = Kit.Say("keygate.activate");
        _activate.Click += (_, _) => Program.Safely(Activate);
        _message.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _message.Foreground = Kit.Colour("Muted");

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("upgrade.have_key"),
                Kit.Note("upgrade.enter_hint"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _key, _activate },
                },
                _message,
            },
        }));

        _key.MinWidth = 260;
    }

    /// <summary>
    /// Open the shop in the trader's own browser.
    ///
    /// The system browser rather than a window of our own: this is
    /// a payment page, and a card number typed into a frame drawn
    /// by a trading desk is the one thing nobody should be asked
    /// to do. The address bar belongs to the browser.
    /// </summary>
    private void Buy()
    {
        if (_storeUrl.Length == 0) return;
        try
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
            {
                FileName = _storeUrl,
                UseShellExecute = true,
            });
        }
        catch (Exception e)
        {
            _storeNote.Text = e.Message;
        }
    }

    private async Task Activate()
    {
        var key = _key.Text.Trim();
        if (key.Length == 0)
        {
            Tell("lic.need_key", "Gold");
            return;
        }

        _activate.IsEnabled = false;
        try
        {
            var answer = await Desk.Post("api/license/activate", new JsonObject { ["key"] = key });
            if (answer is not null && Auth.Truthy(answer["ok"]))
            {
                _key.Text = "";
                Tell("lic.activated", "Ok");
                return;
            }

            /* The same mapping the gate uses, because the same route
               answers both and a trader must not be told two
               different things about one refusal. */
            Tell(GatePage.Reason(PageKit.Text(answer?["code"] ?? answer?["error"])), "Bad");
        }
        finally
        {
            _activate.IsEnabled = true;
        }
    }

    private static string Nonempty(string text) => text.Length > 0 ? text : PageKit.Dash;

    private void Tell(string key, string token)
    {
        _message.Text = Kit.Say(key);
        _message.Foreground = Kit.Colour(token);
    }

    protected override void Paint(JsonNode? data)
    {
        var lic = data?["data"] ?? data;
        var premium = Auth.Truthy(lic?["premium"]);

        _plan.Text = Kit.Say(premium ? "lic.premium" : "lic.freemium");

        var days = PageKit.Number(lic?["days_left"] ?? lic?["days"]);
        _days.Text = premium && days is not null ? PageKit.Show(days, 0) : PageKit.Dash;

        _note.Text = Kit.Say(premium ? "upgrade.prem_note" : "upgrade.free_note");

        /* The dates as the engine sent them. A licence page that
           reformats a date is a licence page that can disagree
           with the key's own paperwork. */
        _activated.Text = Nonempty(PageKit.Text(lic?["activated"]));
        _expires.Text = Nonempty(PageKit.Text(lic?["expires"]));

        _storeUrl = PageKit.Text(lic?["store_url"]);
        _store.IsEnabled = _storeUrl.Length > 0;
        /* The reason it is dead, not a dead button: an unset shop
           address is this build's configuration, not the trader's
           mistake, and saying so is how it gets fixed. */
        _storeNote.Text = _storeUrl.Length > 0 ? "" : Kit.Say("upgrade.store_unset");

        /* Each feature against the licence's own list, not against
           one premium flag. Plans differ in what they open, and a
           page that reads them all off a single boolean would tell
           a trader on a smaller plan that they have something they
           do not. */
        var open = lic?["features"];
        Fill(_features, Features.Select(entry =>
        {
            var on = premium && (open is null || Auth.Truthy(open[entry.Flag]));
            return Kit.Line(entry.Key, new TextBlock
            {
                Text = Kit.Say(on ? "upgrade.unlocked" : "upgrade.locked"),
                Foreground = Kit.Colour(on ? "Ok" : "Muted"),
            });
        }));
    }
}
