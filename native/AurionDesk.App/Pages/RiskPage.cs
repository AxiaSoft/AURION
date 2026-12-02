using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Prop risk - where the account stands against the rules it is being
 * judged by.
 *
 * Read-only for now, and that is the right order: these numbers are
 * what a prop firm closes an account over, and an editor that writes
 * a limit the engine then disagrees about is worse than no editor.
 *
 * The two figures that can end a funded account - daily loss and
 * drawdown - are shown as they stand against their limit, not on
 * their own. "Down 1.8%" means nothing without the 5% it is counting
 * towards, and the web desk draws a bar against the limit for the
 * same reason.
 */
public sealed class RiskPage : SnapshotPage
{
    private readonly TextBlock _daily = new();
    private readonly TextBlock _drawdown = new();
    private readonly TextBlock _dailyLimit = new();
    private readonly TextBlock _ddLimit = new();
    private readonly TextBlock _maxLot = new();
    private readonly TextBlock _maxTrades = new();
    private readonly TextBlock _state = new();

    public RiskPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
    }

    public override string TitleKey => "nav.risk";

    protected override void Compose(StackPanel body)
    {
        var standing = new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("risk.title"),
                Kit.Line("command.daily_pl", _daily),
                Kit.Line("command.drawdown", _drawdown),
                Kit.Line("status.prop_ok", _state),
            },
        };

        var limits = new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("risk.sec_limits"),
                Kit.Line("risk.daily_loss", _dailyLimit),
                Kit.Line("risk.max_dd", _ddLimit),
                Kit.Line("risk.max_lot", _maxLot),
                Kit.Line("risk.max_trades", _maxTrades),
            },
        };

        body.Children.Add(Shell.Card(standing));
        body.Children.Add(Shell.Card(limits));
    }

    protected override void Paint(JsonNode? data)
    {
        var prop = data?["prop"];

        /* Percentages, signed as the engine gives them. A daily P/L
           shown without its sign is the one number on this page that
           could be read as its own opposite. */
        _daily.Text = Percent(PageKit.Number(prop?["daily_pl_pct"]));
        _drawdown.Text = Percent(PageKit.Number(prop?["drawdown_pct"]));
        _dailyLimit.Text = Percent(PageKit.Number(prop?["daily_loss_limit_pct"] ?? prop?["max_daily_loss"]));
        _ddLimit.Text = Percent(PageKit.Number(prop?["max_drawdown_pct"] ?? prop?["max_dd"]));
        _maxLot.Text = PageKit.Show(PageKit.Number(prop?["max_lot"]));
        _maxTrades.Text = PageKit.Show(PageKit.Number(prop?["max_trades"]), 0);

        /* Blocked beats clear. If the engine says execution is
           refused, that is the sentence - a page that says "rules
           clear" next to a blocked robot has told the trader the one
           thing they will act on wrongly. */
        var blocked = Auth.Truthy(prop?["blocked"]) || Auth.Truthy(data?["kill_switch"]);
        _state.Text = Kit.Say(blocked ? "status.prop_block" : "status.prop_ok");
        _state.Foreground = Kit.Colour(blocked ? "Bad" : "Ok");
    }

    private static string Percent(double? value) =>
        value is null ? PageKit.Dash : value.Value.ToString("+0.00;-0.00;0.00") + "%";
}
