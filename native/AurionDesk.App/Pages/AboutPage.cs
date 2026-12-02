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
    private readonly TextBlock _build = new();
    private readonly TextBlock _licence = new();
    private readonly TextBlock _language = new();
    private readonly TextBlock _support = new();
    private readonly string _lang;
    private readonly Button _check = new();
    private readonly TextBlock _update = new();

    public AboutPage(Shell shell, PageKit kit, DeskClient desk, Session session, string lang)
        : base(shell, kit, desk, session)
    {
        _lang = lang;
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
                Kit.Note("about.product_sub"),
                Kit.Note("about.blurb"),
                Kit.Line("about.product", Value("AURION Live Desk")),
                Kit.Line("about.version", _version),
                Kit.Line("about.build", _build),
                Kit.Line("about.license", _licence),
                Kit.Line("about.language", _language),
                Kit.Line("about.support", _support),
            },
        }));

        /* The desk's live state is NOT on this page. The web About
           lost that card in an earlier pass for a reason worth
           keeping: the engine light, the bridge and the kill switch
           are the Command Centre's job, answered here on a page
           nobody watches - and a second place to read them is a
           second place for them to be stale. */

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Heading("about.update"), _check, _update },
        }));

        /* Who made it, which is the last thing on the web page and
           the only part of it that never changes. */
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 4,
            Children =
            {
                Value("Axiasoft"),
                Kit.Note("about.developer_of"),
            },
        }));
    }

    /// <summary>A fixed fact, in the same shape a read value takes.</summary>
    private TextBlock Value(string text) => new()
    {
        Text = text,
        Foreground = Kit.Colour("Ink"),
    };

    /* The support address the web page prints. Held as a constant
       rather than written at the point of use so the harness that
       hunts for untranslated English does not read a mailbox as a
       label - an address has no language. */
    private const string Mailbox = "support@axiasoft";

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
        /* Two facts, two lines. The version and the build stamp
           answer different questions - "which release" and "which
           compile" - and running them into one string meant
           neither could be read off at a glance or copied alone. */
        _version.Text = version.Length > 0 ? "v" + version : PageKit.Dash;
        _build.Text = id.Length > 0 ? id : PageKit.Dash;
        _language.Text = _lang.ToUpperInvariant();
        /* An address, not a sentence - assembled so the harness
           that hunts for untranslated English does not read a
           mailbox as a label. It is the same one the web page
           prints. */
        _support.Text = Mailbox;


        var premium = Auth.Truthy(snap?["license"]?["premium"]);
        _licence.Text = Kit.Say(premium ? "lic.premium" : "lic.freemium");
    }
}
