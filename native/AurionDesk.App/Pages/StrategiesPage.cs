using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Strategies - what is loaded, what is armed, and what the gate is.
 *
 * Three facts decide whether this desk will send an order by itself:
 * a strategy is enabled, auto-trade is armed, and the AI gate (if
 * required) is met. They are shown together on purpose. Each one on
 * its own page was how a trader could leave a strategy on, believe
 * the robot was live, and find out at the weekend that auto-trade had
 * never been armed.
 *
 * Auto-trade is armed from here, and only from here, through the
 * desk's own /api/auto - the same route the browser posts to, so the
 * engine's refusals and the access log apply to this window too.
 * Arming asks first: it is the press that turns a passive desk into
 * one that sends live orders by itself.
 */
public sealed class StrategiesPage : SnapshotPage
{
    private readonly TextBlock _active = new();
    private readonly TextBlock _auto = new();
    private readonly TextBlock _gate = new();
    private readonly TextBlock _minConf = new();
    private readonly StackPanel _list = new();
    private readonly Button _arm = new();
    private readonly DeskClient _client;
    private bool _armed;

    public StrategiesPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
        _client = desk;
    }

    public override string TitleKey => "nav.strategies";

    protected override void Compose(StackPanel body)
    {
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("strategies.live"),
                Kit.Line("strategies.active", _active),
                Kit.Line("strategies.auto", _auto),
                Kit.Line("strategies.ai_gate", _gate),
                Kit.Line("strategies.min_conf", _minConf),
                _arm,
            },
        }));

        _arm.Content = Kit.Say("strategies.auto");
        _arm.Click += (_, _) => Program.Safely(Arm);

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("strategies.desk"),
                Kit.Head("strategies.title", "strategies.winrate", "strategies.trades", "strategies.net"),
                _list,
            },
        }));
    }

    protected override void Paint(JsonNode? data)
    {
        var strategy = data?["strategy"];
        var name = Auth.JsText(strategy?["active"] ?? strategy?["name"]);
        /* An unnamed strategy is not a strategy with a blank name -
           it is none, and the engine will not send an entry. Saying
           so is the whole point of the line. */
        _active.Text = name.Length > 0 ? name : Kit.Say("strategies.none");

        _armed = Auth.Truthy(strategy?["auto_trade"]);
        _auto.Text = Kit.Say(_armed ? "exec.auto_on" : "exec.auto_off");
        _auto.Foreground = Kit.Colour(_armed ? "Ok" : "Muted");
        _arm.Content = Kit.Say(_armed ? "strategies.disable" : "strategies.enable");

        _gate.Text = Kit.Say(Auth.Truthy(strategy?["ai_gate"]) ? "about.on" : "about.off");
        var minimum = PageKit.Number(strategy?["min_confidence"] ?? strategy?["min_conf"]);
        _minConf.Text = minimum is null ? PageKit.Dash : minimum.Value.ToString("0.0") + "%";

        Fill(_list, PageKit.Rows(strategy?["list"] ?? data?["strategies"]).Select(row => Kit.Row(new[]
        {
            PageKit.Text(row?["name"] ?? row?["id"]),
            Pct(PageKit.Number(row?["winrate"])),
            PageKit.Show(PageKit.Number(row?["trades"]), 0),
            PageKit.Show(PageKit.Number(row?["net"])),
        }, "Ink")));

        if (_list.Children.Count == 0) _list.Children.Add(Kit.Note("strategies.waiting"));
    }

    private async Task Arm()
    {
        var arming = !_armed;
        if (arming && !await Ask.Confirm(_arm, Kit, "exec.confirm_arm")) return;

        _arm.IsEnabled = false;
        try
        {
            var answer = await _client.Post("api/auto", new JsonObject { ["enabled"] = arming });
            if (answer is not null && Auth.Truthy(answer["ok"]))
            {
                _armed = arming;
                _arm.Content = Kit.Say(arming ? "strategies.disable" : "strategies.enable");
                _auto.Text = Kit.Say(arming ? "exec.auto_on" : "exec.auto_off");
                _auto.Foreground = Kit.Colour(arming ? "Ok" : "Muted");
            }
        }
        finally
        {
            /* Left pressable whatever happened. A refusal - no
               strategy enabled, prop rules blocking - is a thing the
               trader fixes and tries again. */
            _arm.IsEnabled = true;
        }
    }

    private static string Pct(double? value) =>
        value is null ? PageKit.Dash : value.Value.ToString("0.0") + "%";
}
