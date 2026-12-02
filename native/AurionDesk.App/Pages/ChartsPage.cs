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

    /* The timeframe strip, as on the web chart. The terminal's own
       timeframe is what the EA is attached at; the trader reading
       the chart wants to change it without going back to
       MetaTrader. */
    private readonly StackPanel _frames = new();
    private static readonly string[] Frames = { "M1", "M5", "M15", "M30", "H1", "H4", "D1" };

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
            Children = { Kit.Heading("charts.live_tape"), _tapeLabel, Frameset(), _tape.Element },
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

    /// <summary>The timeframe buttons, one of them marked.</summary>
    private StackPanel Frameset()
    {
        _frames.Orientation = Orientation.Horizontal;
        _frames.Spacing = 6;
        foreach (var frame in Frames)
        {
            var button = new Button { Content = frame, Tag = frame, MinWidth = 44 };
            button.Click += (s, _) => Program.Guarded(() =>
            {
                _timeframe = (string)((Button)s).Tag;
                /* Asked for explicitly, so it must not be undone by
                   the next poll reading the EA's own timeframe. */
                _frameWanted = true;
                MarkFrames();
                Program.Safely(Tape);
            });
            _frames.Children.Add(button);
        }

        return _frames;
    }

    private bool _frameWanted;

    private void MarkFrames()
    {
        foreach (var child in _frames.Children)
        {
            if (child is not Button button) continue;
            var on = (string)button.Tag == _timeframe;
            button.BorderBrush = Kit.Colour(on ? "Accent" : "Line");
            button.BorderThickness = new Microsoft.UI.Xaml.Thickness(on ? 2 : 1);
        }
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
        if (!_frameWanted) _timeframe = timeframe.Length > 0 ? timeframe : "M5";
        MarkFrames();

        /* The open book, laid over the bars: every position in this
           instrument puts its entry, its stop and its target on the
           chart. They come from the same snapshot the book is drawn
           from, so the chart and the table cannot disagree. */
        var levels = new List<(double, string)>();
        foreach (var row in PageKit.Rows(data?["positions"] ?? data?["mt5"]?["positions"]))
        {
            if (Auth.JsText(row?["symbol"]) != symbol) continue;
            Level(levels, row?["price_open"] ?? row?["open_price"], "Gold");
            Level(levels, row?["sl"], "Bad");
            Level(levels, row?["tp"], "Ok");
        }

        _tape.Mark(levels);
        _ = Tape();
    }

    private static void Level(List<(double, string)> into, JsonNode? price, string token)
    {
        var value = PageKit.Number(price);
        /* Nought is not a level. MetaTrader reports "no stop" as a
           zero and drawing it would put a line along the bottom of
           every chart. */
        if (value is null || value.Value <= 0) return;
        into.Add((value.Value, token));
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

    /// <summary>
    /// One attached chart, as a card.
    ///
    /// The web page draws a card per EA rather than a table row,
    /// and the difference is not decoration: the card carries the
    /// expert's own name and the terminal's chart id, which are
    /// what a trader running four bridges across two terminals
    /// uses to tell them apart. A row of four columns had nowhere
    /// to put either.
    ///
    /// The whole card is the control, as on the browser: pressing
    /// it puts that chart on the tape below.
    /// </summary>
    private Button Agent(JsonNode? agent)
    {
        var live = Auth.Truthy(agent?["online"]) || Auth.JsText(agent?["state"]) == "online";
        var tester = Auth.Truthy(agent?["tester"]) || Auth.Truthy(agent?["backtest"]);
        var symbol = PageKit.Text(agent?["symbol"]);
        var frame = PageKit.Text(agent?["timeframe"] ?? agent?["tf"]);

        var head = new TextBlock
        {
            Text = (symbol.Length > 0 ? symbol : PageKit.Dash)
                + (frame.Length > 0 ? " \u00b7 " + frame : ""),
            FontFamily = PageKit.Mono,
            FontSize = 15,
            Foreground = Kit.Colour("Ink"),
        };

        var pill = new TextBlock
        {
            /* Live or replayed. A tester chart carries the same
               symbol and the same timeframe as a live one, and
               reading a backtest's bars as the market is the one
               mistake this page can cause. */
            Text = Kit.Say(tester ? "tape.backtest" : "tape.live"),
            FontSize = 11,
            Foreground = Kit.Colour(tester ? "Gold" : "Ok"),
            VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
        };

        var expert = PageKit.Text(agent?["ea_name"]);
        var card = new StackPanel
        {
            Spacing = 4,
            Children =
            {
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { head, pill },
                },
                new TextBlock
                {
                    Text = expert.Length > 0 ? expert : Bridge,
                    FontSize = 12,
                    Foreground = Kit.Colour("Muted"),
                },
                Kit.Line("charts.chart", new TextBlock
                {
                    Text = PageKit.Text(agent?["chart_id"]) is { Length: > 0 } id ? id : PageKit.Dash,
                    FontFamily = PageKit.Mono,
                    Foreground = Kit.Colour("Ink"),
                }),
                Kit.Line("charts.signal", new TextBlock
                {
                    Text = PageKit.Text(agent?["last_signal"]?["direction"]
                        ?? agent?["last_signal"]?["action"] ?? agent?["last_signal"]) is { Length: > 0 } sig
                        ? sig
                        : PageKit.Dash,
                    Foreground = Kit.Colour("Ink"),
                }),
                Kit.Line("charts.state", new TextBlock
                {
                    Text = Kit.Say(live ? "charts.st_online" : "charts.st_offline"),
                    Foreground = Kit.Colour(live ? "Ok" : "Bad"),
                }),
            },
        };

        var press = new Button
        {
            Content = card,
            HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Stretch,
            HorizontalContentAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Stretch,
            Padding = new Microsoft.UI.Xaml.Thickness(10),
        };
        press.Click += (_, _) => Program.Guarded(() =>
        {
            if (symbol.Length == 0) return;
            /* The card's own timeframe too, not just its symbol:
               pressing a chart means "show me THAT chart", and
               keeping the previous timeframe would show a
               different one with the right name. */
            _wanted = symbol;
            _symbol = symbol;
            if (frame.Length > 0)
            {
                _timeframe = frame;
                _frameWanted = true;
                MarkFrames();
            }

            _tapeLabel.Text = frame.Length > 0 ? symbol + " \u00b7 " + frame : symbol;
            Program.Safely(Tape);
        });

        return press;
    }

    /* The expert's default name, for an agent that did not send
       one. A product name, not a label - it is spelled the same in
       every language because it is what the .mq5 file is called. */
    private const string Bridge = "AurionBridge";
}
