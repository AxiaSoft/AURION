using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * About - which AURION this is, and what it is attached to right now.
 *
 * Every line here is a fact a support conversation starts with: the
 * build, whether the engine is up, whether the bridge is attached,
 * what the kill switch is doing. A trader asked "what version are you
 * on" should be able to answer it from one screen rather than from a
 * log file.
 *
 * Nothing on this page is editable and nothing on it is a summary -
 * no scores, no health verdicts. It reports, and the pages that can
 * change a thing are the pages that change it.
 */
public sealed class AboutPage : SnapshotPage
{
    private readonly TextBlock _version = new();
    private readonly TextBlock _engine = new();
    private readonly TextBlock _bridge = new();
    private readonly TextBlock _charts = new();
    private readonly TextBlock _auto = new();
    private readonly TextBlock _kill = new();
    private readonly TextBlock _licence = new();
    private readonly Button _check = new();
    private readonly TextBlock _update = new();

    public AboutPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
    }

    public override string TitleKey => "nav.about";

    /* Nothing here moves quickly. Ten seconds is enough for a page
       whose fastest-changing fact is whether the engine is up. */
    protected override TimeSpan Every => TimeSpan.FromSeconds(10);

    /* Two answers, deliberately. The engine's liveness and the build
       live on /api/health - which needs no session, so this page is
       honest about the engine even before the gate is passed - and
       everything else here is account state from the snapshot. The
       page read only the snapshot before, which has no engine field
       at all: it printed "Offline" against a running engine. */
    protected override async Task<JsonNode?> Fetch()
    {
        var health = await Desk.Health();
        var snap = await Desk.Snapshot();
        return new JsonObject
        {
            ["health"] = health?.DeepClone(),
            ["snap"] = snap?["data"]?.DeepClone(),
            ["ok"] = true,
        };
    }

    protected override void Compose(StackPanel body)
    {
        _check.Content = Kit.Say("about.check");
        _check.Click += (_, _) => Program.Safely(Check);
        _update.Foreground = Kit.Colour("Muted");
        _update.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("about.product"),
                Kit.Note("about.blurb"),
                Kit.Line("about.version", _version),
                Kit.Line("about.license", _licence),
            },
        }));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("about.glance"),
                Kit.Line("about.engine", _engine),
                Kit.Line("status.mt5_live", _bridge),
                Kit.Line("about.ea_charts", _charts),
                Kit.Line("about.autotrade", _auto),
                Kit.Line("about.kill", _kill),
            },
        }));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Heading("about.update"), _check, _update },
        }));
    }

    private async Task Check()
    {
        _check.IsEnabled = false;
        _update.Text = Kit.Say("about.checking");
        try
        {
            var answer = await Desk.Get("api/updates/check");
            var data = answer?["data"] ?? answer;
            var latest = PageKit.Text(data?["latest"] ?? data?["version"]);
            /* No version in the answer means the check reached
               nothing. Saying "up to date" on that would be a claim
               the desk has not earned. */
            _update.Text = latest.Length > 0 ? latest : Kit.Say("status.engine_down");
        }
        finally
        {
            _check.IsEnabled = true;
        }
    }

    protected override void Paint(JsonNode? data)
    {
        var health = data?["health"];
        var snap = data?["snap"];
        var build = health?["build"];
        var version = PageKit.Text(build?["version"]);
        var id = PageKit.Text(build?["id"] ?? build?["build"]);
        _version.Text = version.Length > 0 && id.Length > 0
            ? version + " \u00b7 " + Kit.Say("about.build") + " " + id
            : (version.Length > 0 ? version : PageKit.Dash);

        var engineUp = PageKit.Text(health?["engine"]) is "online" or "busy";
        _engine.Text = Kit.Say(engineUp ? "about.online" : "about.offline");

        var mt5 = snap?["mt5"];
        var live = Auth.Truthy(mt5?["connected"]) || Auth.Truthy(mt5?["live"]);
        _bridge.Text = Kit.Say(live ? "about.connected" : "about.disconnected");
        _charts.Text = PageKit.Rows(mt5?["agents"]).Count.ToString();

        _auto.Text = Kit.Say(Auth.Truthy(snap?["strategy"]?["auto_trade"]) ? "about.on" : "about.off");
        _kill.Text = Kit.Say(Auth.Truthy(snap?["kill_switch"]) ? "about.armed" : "about.off");

        var premium = Auth.Truthy(snap?["license"]?["premium"]);
        _licence.Text = Kit.Say(premium ? "lic.premium" : "lic.freemium");
    }
}
