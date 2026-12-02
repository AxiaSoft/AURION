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
 * Nothing is switchable here yet. Arming a live account from a
 * control that has not been through the confirm-and-log path the web
 * desk uses would be the single most expensive shortcut in this port.
 */
public sealed class StrategiesPage : SnapshotPage
{
    private readonly TextBlock _active = new();
    private readonly TextBlock _auto = new();
    private readonly TextBlock _gate = new();
    private readonly TextBlock _minConf = new();
    private readonly StackPanel _list = new();

    public StrategiesPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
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
            },
        }));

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

        var armed = Auth.Truthy(strategy?["auto_trade"]);
        _auto.Text = Kit.Say(armed ? "exec.auto_on" : "exec.auto_off");
        _auto.Foreground = Kit.Colour(armed ? "Ok" : "Muted");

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

    private static string Pct(double? value) =>
        value is null ? PageKit.Dash : value.Value.ToString("0.0") + "%";
}
