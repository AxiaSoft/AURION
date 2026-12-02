using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Charts - the EA agents, not the candles.
 *
 * This page lists the charts that currently have AurionBridge
 * attached: which instrument, which timeframe, and whether the desk
 * is still hearing from it. That is the question this page answers in
 * the web desk too - the drawing surface is a separate thing, and a
 * native candle renderer is its own milestone with its own tests.
 *
 * Only attached charts are listed. A card for a chart whose EA was
 * detached an hour ago is a promise the desk cannot keep: no ticks
 * are coming from it and no order placed against it would route.
 */
public sealed class ChartsPage : SnapshotPage
{
    private readonly StackPanel _rows = new();

    public ChartsPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
    }

    public override string TitleKey => "nav.charts";

    protected override void Compose(StackPanel body)
    {
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("charts.title"),
                Kit.Head("charts.chart", "charts.tf", "charts.state", "charts.signal"),
                _rows,
                Kit.Note("charts.empty_hint"),
            },
        }));
    }

    protected override void Paint(JsonNode? data)
    {
        var agents = PageKit.Rows(data?["mt5"]?["agents"] ?? data?["agents"]);
        Fill(_rows, agents.Select(Agent));
        if (_rows.Children.Count == 0) _rows.Children.Add(Kit.Note("status.no_eas"));
    }

    private Grid Agent(JsonNode? agent)
    {
        var live = Auth.Truthy(agent?["online"]) || Auth.JsText(agent?["state"]) == "online";
        var row = Kit.Row(new[]
        {
            PageKit.Text(agent?["symbol"]),
            PageKit.Text(agent?["timeframe"] ?? agent?["tf"]),
            Kit.Say(live ? "charts.st_online" : "charts.st_offline"),
            PageKit.Text(agent?["last_signal"]),
        }, "Ink");

        if (row.Children.Count > 2 && row.Children[2] is TextBlock state)
        {
            state.Foreground = Kit.Colour(live ? "Ok" : "Bad");
        }

        return row;
    }
}
