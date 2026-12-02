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
    private static readonly string[] Features =
    {
        "upgrade.f_prop",
        "upgrade.f_scalp",
        "upgrade.f_upload",
        "upgrade.f_telegram",
        "upgrade.f_news",
        "upgrade.f_chart_signals",
        "upgrade.f_volume",
        "upgrade.f_themes",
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
                Kit.Line("upgrade.days", _days),
                _note,
            },
        }));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Heading("upgrade.features"), _features },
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

        /* Every feature says the same word on a licensed machine, and
           that is the point of the list: it is an inventory of what
           the key did, not a sales grid that keeps nagging. */
        Fill(_features, Features.Select(key => Kit.Line(
            key,
            new TextBlock
            {
                Text = Kit.Say(premium ? "upgrade.unlocked" : "upgrade.locked"),
                Foreground = Kit.Colour(premium ? "Ok" : "Muted"),
            })));
    }
}
