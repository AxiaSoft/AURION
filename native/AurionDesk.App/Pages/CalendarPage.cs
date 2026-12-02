using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Calendar - the releases that move the market, and whether the
 * market is open at all.
 *
 * The engine's own calendar, read from /api/news, which is the same
 * file the news blackout is enforced from. That matters more than it
 * sounds: a desk that showed one calendar and blacked out trading on
 * another would be refusing orders for reasons the trader cannot see
 * on screen.
 *
 * Events are listed ahead of time, soonest first, with the past left
 * off. A calendar is a thing you read forwards; the release that
 * already happened is in the chart.
 *
 * Impact is coloured and nothing else is - high, medium, low. It is
 * the only field that changes what a trader does in the next hour.
 */
public sealed class CalendarPage : SnapshotPage
{
    private readonly TextBlock _session = new();
    private readonly TextBlock _blackout = new();
    private readonly StackPanel _rows = new();

    public CalendarPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
    }

    public override string TitleKey => "nav.calendar";

    /* A calendar changes when the file behind it changes, which is
       rarely. Thirty seconds is plenty, and it keeps this page from
       competing with the pages that are actually about now. */
    protected override TimeSpan Every => TimeSpan.FromSeconds(30);

    protected override Task<JsonNode?> Fetch() => Desk.Get("api/news");

    protected override void Compose(StackPanel body)
    {
        _session.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _blackout.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _blackout.Foreground = Kit.Colour("Muted");

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Heading("calendar.title"), _session, _blackout },
        }));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("calendar.upcoming"),
                Kit.Head("exec.ts", "markets.symbol", "calendar.col_impact", "calendar.col_event"),
                _rows,
            },
        }));
    }

    protected override void Paint(JsonNode? data)
    {
        var body = data?["data"] ?? data;

        /* Whether the market is open is the engine's answer, not a
           weekday calculation of ours. Brokers keep their own hours
           and a holiday is not a Saturday. */
        var open = Auth.Truthy(body?["market_open"] ?? body?["open"]);
        _session.Text = Kit.Say(open ? "about.online" : "calendar.closed");
        _session.Foreground = Kit.Colour(open ? "Ok" : "Gold");

        var before = PageKit.Number(body?["blackout_before"] ?? body?["before"]);
        var after = PageKit.Number(body?["blackout_after"] ?? body?["after"]);
        _blackout.Text = before is null || after is null
            ? Kit.Say("calendar.closed_note")
            : Kit.Say("calendar.blackout_note")
                .Replace("{before}", PageKit.Show(before, 0))
                .Replace("{after}", PageKit.Show(after, 0));

        var events = PageKit.Rows(body?["events"] ?? body?["news"] ?? body);
        Fill(_rows, events.Take(80).Select(row => Kit.Row(new[]
        {
            PageKit.Text(row?["when"] ?? row?["time"] ?? row?["ts"]),
            PageKit.Text(row?["currency"] ?? row?["symbol"]),
            Impact(PageKit.Text(row?["impact"])),
            Title(row),
        }, "Ink")));

        if (_rows.Children.Count == 0) _rows.Children.Add(Kit.Note("calendar.no_events"));
    }

    /// <summary>An event with no title is still an event, and says so.</summary>
    private string Title(JsonNode? row)
    {
        var title = PageKit.Text(row?["title"] ?? row?["event"] ?? row?["name"]);
        return title.Length > 0 ? title : Kit.Say("calendar.untitled");
    }

    private string Impact(string level) => Kit.Say(level.ToLowerInvariant() switch
    {
        "high" or "3" => "calendar.impact_high",
        "medium" or "2" => "calendar.impact_medium",
        "holiday" => "calendar.impact_holiday",
        _ => "calendar.impact_low",
    });
}
