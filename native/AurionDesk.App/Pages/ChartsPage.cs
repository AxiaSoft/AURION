using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Charts - the attached bridges, and the tape of the first one.
 *
 * It lists the charts that currently have AurionBridge attached -
 * instrument, timeframe, whether the desk is still hearing from it -
 * and draws the candles of the first live one underneath.
 *
 * Candles are fetched separately from the snapshot, and on their own
 * clock: a few hundred bars is a far bigger answer than a snapshot
 * and asking for them every two seconds would cost the engine more
 * than the page is worth. They change on a closed bar, not on a tick.
 *
 * Only attached charts are listed. A card for a chart whose EA was
 * detached an hour ago is a promise the desk cannot keep: no ticks
 * are coming from it and no order placed against it would route.
 */
public sealed class ChartsPage : SnapshotPage
{
    private readonly StackPanel _rows = new();
    private readonly CandleView _tape;
    private readonly TextBlock _tapeLabel = new();
    private readonly DeskClient _client;

    /* Which series is on screen, so a late answer for an instrument
       the trader has already moved away from is dropped rather than
       drawn over the one they are looking at. */
    /* The filter over the attached charts. A trader with one EA
       never touches it; a trader running twenty across four
       terminals cannot read the list without it, which is exactly
       the case the web desk added its search for. */
    private readonly TextBox _search = new();
    private JsonArray _agents = new();

    private string _symbol = "";
    private string _timeframe = "";
    private bool _fetching;

    public ChartsPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
        _client = desk;
        _tape = new CandleView(kit);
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
                _search,
                Kit.Head("charts.chart", "charts.tf", "charts.state", "charts.signal"),
                _rows,
                Kit.Note("charts.empty_hint"),
            },
        }));

        _tapeLabel.Foreground = Kit.Colour("Muted");
        _tapeLabel.FontFamily = PageKit.Mono;
        _tapeLabel.FontSize = 12;

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Heading("charts.live_tape"), _tapeLabel, _tape.Element },
        }));
    }

    /* A symbol asked for from somewhere else - the watchlist, where
       pressing a row should put that instrument on the chart. It
       sticks: without it the next poll would drag the view back to
       whichever chart the terminal happens to list first, which is
       the desk arguing with the trader about what they are looking
       at. */
    private string _wanted = "";

    /// <summary>Show this instrument, and keep showing it.</summary>
    public void Pick(string symbol)
    {
        _wanted = symbol;
        _symbol = symbol;
        _tapeLabel.Text = symbol;
        Program.Safely(Tape);
    }

    protected override void Paint(JsonNode? data)
    {
        if (_search.PlaceholderText.Length == 0)
        {
            _search.PlaceholderText = Kit.Say("charts.search");
            _search.TextChanged += (_, _) => Program.Guarded(ShowAgents);
        }

        _agents = PageKit.Rows(data?["mt5"]?["agents"] ?? data?["agents"]);
        var agents = _agents;
        ShowAgents();

        /* The asked-for instrument wins over the terminal's first
           chart, and falls back to it only when the trader has not
           asked for anything. */
        var first = _wanted.Length > 0
            ? agents.FirstOrDefault(a => Auth.JsText(a?["symbol"]) == _wanted) ?? agents.FirstOrDefault()
            : agents.FirstOrDefault();
        var symbol = _wanted.Length > 0 ? _wanted : Auth.JsText(first?["symbol"]);
        var timeframe = Auth.JsText(first?["timeframe"] ?? first?["tf"]);
        if (symbol.Length == 0)
        {
            _tapeLabel.Text = Kit.Say("exec.no_ea_symbol");
            _tape.Show(Array.Empty<Candle>());
            _symbol = "";
            return;
        }

        _tapeLabel.Text = timeframe.Length > 0 ? symbol + " \u00b7 " + timeframe : symbol;
        _symbol = symbol;
        _timeframe = timeframe.Length > 0 ? timeframe : "M5";
        _ = Tape();
    }

    /// <summary>
    /// The attached charts, filtered by what was typed. The list is
    /// redrawn from the last answer rather than re-asked: filtering
    /// is a question about what is already on screen, and making it
    /// a round trip would leave the box feeling broken between
    /// polls.
    /// </summary>
    private void ShowAgents()
    {
        var needle = _search.Text.Trim();
        var shown = _agents.Where(agent => needle.Length == 0
            || Auth.JsText(agent?["symbol"]).Contains(needle, StringComparison.OrdinalIgnoreCase));

        Fill(_rows, shown.Select(Agent));
        if (_rows.Children.Count == 0)
        {
            _rows.Children.Add(Kit.Note(
                _agents.Count == 0 ? "status.no_eas" : "markets.no_sym_match"));
        }
    }

    private async Task Tape()
    {
        /* One request in flight at a time. The poll is faster than a
           few hundred bars come back, and two overlapping answers
           would race to paint the same canvas. */
        if (_fetching) return;
        _fetching = true;
        try
        {
            var symbol = _symbol;
            var timeframe = _timeframe;
            var answer = await _client.Candles(symbol, timeframe, 180);
            /* Arrived after the trader moved on: drop it. Drawing it
               would label one instrument's candles with another's
               name, which is the worst thing a chart can do. */
            if (symbol != _symbol || timeframe != _timeframe) return;
            _tape.Show(ChartGeometry.Read(answer?["data"] ?? answer));
        }
        finally
        {
            _fetching = false;
        }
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
