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
                Kit.Head("strategies.title", "strategies.winrate", "strategies.trades", "strategies.net", "about.state"),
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

        Fill(_list, PageKit.Rows(strategy?["list"] ?? data?["strategies"]).Select(Line));

        if (_list.Children.Count == 0) _list.Children.Add(Kit.Note("strategies.waiting"));
    }

    /// <summary>
    /// One strategy, with the switch that arms it.
    ///
    /// The table used to be four columns of text: the window could
    /// show which strategies existed and how they had done, and the
    /// trader then had to open the browser to turn one on. The
    /// switch posts the same /api/strategies/toggle the web desk
    /// posts to, so a refusal from the engine - and the access log
    /// entry - are identical from either side.
    /// </summary>
    private Grid Line(JsonNode? row)
    {
        var name = PageKit.Text(row?["name"] ?? row?["id"]);
        var on = Auth.Truthy(row?["enabled"]);

        var line = Kit.Row(new[]
        {
            name,
            Pct(PageKit.Number(row?["winrate"])),
            PageKit.Show(PageKit.Number(row?["trades"]), 0),
            PageKit.Show(PageKit.Number(row?["net"])),
            "",
        }, "Ink");

        var box = new CheckBox
        {
            IsChecked = on,
            MinWidth = 0,
            Content = Kit.Say(on ? "about.on" : "about.off"),
        };
        /* Checked/Unchecked rather than Click, and guarded: Paint
           rebuilds this table every poll, and a box whose state is
           set in code must not fire the handler that posts it back
           to the engine. */
        box.Checked += (_, _) => Program.Safely(() => Toggle(box, name, true));
        box.Unchecked += (_, _) => Program.Safely(() => Toggle(box, name, false));
        Grid.SetColumn(box, 4);
        line.Children.Add(box);
        return line;
    }

    /* Set in code, not by the trader. Putting a refused switch back
       raises Checked again, and without this the desk would answer
       its own correction with a second post - the opposite one. */
    private bool _echo;

    private async Task Toggle(CheckBox box, string name, bool on)
    {
        if (_echo || name.Length == 0) return;
        box.IsEnabled = false;
        try
        {
            var answer = await _client.Post("api/strategies/toggle",
                new JsonObject { ["name"] = name, ["enabled"] = on });
            if (answer is null || !Auth.Truthy(answer["ok"]))
            {
                /* Put it back. A switch that stays where the trader
                   left it after the engine refused is a desk lying
                   about what the robot will do. */
                _echo = true;
                try { box.IsChecked = !on; }
                finally { _echo = false; }
                return;
            }
            box.Content = Kit.Say(on ? "about.on" : "about.off");
        }
        finally
        {
            box.IsEnabled = true;
        }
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
