using System.Text.Json.Nodes;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Aurion.Desk.App;

/*
 * Markets - the watchlist, natively.
 *
 * The web page is a chart, a watchlist and the whole position book,
 * and so is this one. The chart leads, with the instrument and the
 * timeframe above it; the watchlist is beside it; the whole book is
 * under both.
 *
 * The book is the WHOLE book, not the symbol on screen. Filtering it
 * to the instrument being charted was tried on the browser and
 * reverted: switching to EURUSD made three open gold trades vanish
 * from the page a trader was watching their exposure on.
 *
 * Only instruments with a tick are listed, which is the same rule the
 * web desk's liveSymbols() uses. A symbol the terminal has stopped
 * sending is not a symbol at nought - and a row that keeps its last
 * price while the feed is gone is the most expensive kind of wrong
 * thing to put on a trading screen.
 */
public sealed class MarketsPage : IPage
{
    private readonly Shell _shell;
    private readonly string _lang;
    private readonly DeskClient _desk;

    private readonly StackPanel _rows = new() { Spacing = 2 };
    private readonly TextBlock _note = new();

    /* The chart the web Markets page leads with, and the two
       controls above it. A watchlist with no chart beside it is a
       price list; the reason this page exists is to look at one
       instrument while watching the rest. */
    private readonly CandleView _tape;
    private readonly ComboBox _symbolPick = new();
    private readonly StackPanel _frames = new();
    private readonly TextBlock _tick = new();
    private static readonly string[] Frames = { "M1", "M5", "M15", "M30", "H1", "H4", "D1" };
    private string _symbol = "";
    private string _timeframe = "M15";
    private bool _fetching;

    /* The web watchlist carries the open book under the prices, and
       for a reason worth keeping: a spread is only interesting
       against what you are holding in that symbol. */
    private readonly StackPanel _positions = new() { Spacing = 2 };
    private readonly TextBlock _empty = new();

    private DispatcherQueueTimer? _timer;

    /* Which way the bid moved since the last poll, per symbol. It is
       measured, not decorative: a symbol that has not moved gets no
       arrow at all rather than a flat one, which would read as "it
       ticked and stayed". */
    private readonly Dictionary<string, double> _lastBid = new(StringComparer.Ordinal);

    /// <summary>A row was pressed. The window puts it on the chart.</summary>
    public event Action<string>? Picked;

    public MarketsPage(Shell shell, string lang, DeskClient desk)
    {
        _shell = shell;
        _lang = lang;
        _desk = desk;
        _tape = new CandleView(new PageKit(shell, lang));
    }

    public string TitleKey => "nav.markets";

    public UIElement Build()
    {
        _note.Foreground = _shell.Text("Muted");
        _note.TextWrapping = TextWrapping.Wrap;
        _note.Text = Say("markets.loading_tf");

        var body = new StackPanel { Spacing = 10 };
        body.Children.Add(new TextBlock
        {
            Text = Say("markets.title"),
            FontSize = 13,
            CharacterSpacing = 40,
            Foreground = _shell.Text("Muted"),
        });
        body.Children.Add(Head());
        body.Children.Add(_rows);
        body.Children.Add(_note);

        _empty.Foreground = _shell.Text("Muted");
        _empty.Text = Say("status.no_positions");

        var book = new StackPanel { Spacing = 10 };
        book.Children.Add(new TextBlock
        {
            Text = Say("command.positions"),
            FontSize = 13,
            CharacterSpacing = 40,
            Foreground = _shell.Text("Muted"),
        });
        book.Children.Add(_positions);
        book.Children.Add(_empty);

        var page = new ScrollViewer
        {
            Content = new StackPanel
            {
                Spacing = 14,
                Children = { _shell.Card(Chart()), _shell.Card(body), _shell.Card(book) },
            },
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
        };
        page.Loaded += (_, _) => Program.Guarded(() => Start(page.DispatcherQueue));
        page.Unloaded += (_, _) => Stop();
        return page;
    }

    /* ---- the chart ------------------------------------------------------ */

    /// <summary>
    /// The instrument on screen, its timeframe, the live tick, and
    /// the candles.
    ///
    /// The symbol list is filled from the feed rather than typed:
    /// an instrument the terminal is not sending is one no chart
    /// can be drawn for and no order can be routed to, so offering
    /// it would be offering a dead end.
    /// </summary>
    private StackPanel Chart()
    {
        _symbolPick.MinWidth = 160;
        _symbolPick.SelectionChanged += (_, _) => Program.Guarded(() =>
        {
            var picked = _symbolPick.SelectedItem as string ?? "";
            if (picked.Length == 0 || picked == _symbol) return;
            _symbol = picked;
            Program.Safely(Tape);
        });

        _frames.Orientation = Orientation.Horizontal;
        _frames.Spacing = 6;
        foreach (var frame in Frames)
        {
            var button = new Button { Content = frame, Tag = frame, MinWidth = 44 };
            button.Click += (s, _) => Program.Guarded(() =>
            {
                _timeframe = (string)((Button)s).Tag;
                MarkFrames();
                Program.Safely(Tape);
            });
            _frames.Children.Add(button);
        }

        MarkFrames();

        _tick.FontFamily = new FontFamily("Consolas");
        _tick.FontSize = 12;
        _tick.Foreground = _shell.Text("Muted");
        _tick.VerticalAlignment = VerticalAlignment.Center;

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _symbolPick, _frames, _tick },
                },
                _tape.Element,
            },
        };
    }

    private void MarkFrames()
    {
        foreach (var child in _frames.Children)
        {
            if (child is not Button button) continue;
            var on = (string)button.Tag == _timeframe;
            button.BorderBrush = _shell.Text(on ? "Accent" : "Faint");
            button.BorderThickness = new Thickness(on ? 2 : 1);
        }
    }

    private async Task Tape()
    {
        /* One request in flight. The watchlist polls every two
           seconds and a few hundred bars take longer than that to
           come back; two answers racing would paint one
           instrument's candles under another's name. */
        if (_fetching || _symbol.Length == 0) return;
        _fetching = true;
        try
        {
            var symbol = _symbol;
            var timeframe = _timeframe;
            var answer = await _desk.Candles(symbol, timeframe, 180);
            if (symbol != _symbol || timeframe != _timeframe) return;
            _tape.Show(ChartGeometry.Read(answer?["data"] ?? answer));
        }
        finally
        {
            _fetching = false;
        }
    }

    /* ---- the table ----------------------------------------------------- */

    private Grid Head()
    {
        var head = Row();
        head.Children.Add(Cell(Say("markets.symbol"), 0, "Faint"));
        head.Children.Add(Cell(Say("markets.bid"), 1, "Faint"));
        head.Children.Add(Cell(Say("markets.ask"), 2, "Faint"));
        head.Children.Add(Cell(Say("markets.spread"), 3, "Faint"));
        return head;
    }

    private static Grid Row()
    {
        var row = new Grid { Padding = new Thickness(0, 6, 0, 6) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(2, GridUnitType.Star) });
        for (var i = 0; i < 3; i++)
        {
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        }

        return row;
    }

    private TextBlock Cell(string text, int column, string token)
    {
        var cell = new TextBlock
        {
            Text = text,
            FontSize = 12,
            Foreground = _shell.Text(token),
            /* Prices line up or they cannot be compared down a column,
               and a proportional font puts a 1 and a 7 in different
               places. The web watchlist is .mono for the same reason. */
            FontFamily = new FontFamily("Consolas"),
        };
        Grid.SetColumn(cell, column);
        return cell;
    }

    /* ---- the poll ------------------------------------------------------ */

    private void Start(DispatcherQueue queue)
    {
        if (_timer is not null) return;
        _timer = queue.CreateTimer();
        /* Two seconds. Prices are the one thing on the desk where a
           stale number is worse than a missing one, and this costs a
           loopback request against a snapshot the desk already has. */
        _timer.Interval = TimeSpan.FromSeconds(2);
        _timer.Tick += (_, _) => Program.Safely(Refresh);
        _timer.Start();
        _ = Refresh();
    }

    private void Stop()
    {
        _timer?.Stop();
        _timer = null;
    }

    private async Task Refresh()
    {
        var snap = await _desk.Snapshot();
        var ticks = snap?["data"]?["ticks"] as JsonObject;

        _rows.Children.Clear();
        if (ticks is null || ticks.Count == 0)
        {
            /* Three different silences, and the desk already
               distinguishes them: no answer at all, an answer that
               carries no feed, and an answer whose feed is empty
               because no bridge chart is attached. The last is the
               one a trader can do something about, so it is the one
               named. */
            _note.Text = snap is null ? Say("status.engine_down") : Say("markets.empty");
            _note.Visibility = Visibility.Visible;
            return;
        }

        _note.Visibility = Visibility.Collapsed;

        /* The picker follows the feed. Rebuilt only when the set of
           instruments actually changes - replacing the items on
           every poll would close the list in the trader's face
           every two seconds. */
        var feed = new List<string>();
        foreach (var (symbol, _) in ticks) feed.Add(symbol);
        if (feed.Count != _symbolPick.Items.Count)
        {
            var keep = _symbol;
            _symbolPick.Items.Clear();
            foreach (var symbol in feed) _symbolPick.Items.Add(symbol);
            /* The instrument the trader was on, if it is still
               coming through; otherwise the first one, so the chart
               is never blank while the feed is alive. */
            var want = feed.Contains(keep) ? keep : feed.Count > 0 ? feed[0] : "";
            if (want.Length > 0)
            {
                _symbol = want;
                _symbolPick.SelectedItem = want;
                Program.Safely(Tape);
            }
        }

        /* The instrument on the chart, with its two prices, beside
           the timeframe buttons - the web page's own tick legend. */
        var shown = ticks[_symbol];
        _tick.Text = shown is null
            ? ""
            : $"{_symbol}  {Show(Number(shown["bid"]))} / {Show(Number(shown["ask"]))}";

        foreach (var (symbol, tick) in ticks)
        {
            _rows.Children.Add(Tick(symbol, tick));
        }

        ShowBook(snap?["data"]);
    }

    private void ShowBook(JsonNode? data)
    {
        var positions = PageKit.Rows(data?["positions"] ?? data?["mt5"]?["positions"]);
        _positions.Children.Clear();
        foreach (var row in positions)
        {
            var line = Row();
            line.Children.Add(Cell(Auth.JsText(row?["symbol"]), 0, "Ink"));
            line.Children.Add(Cell(Auth.JsText(row?["type"]), 1, "Muted"));
            line.Children.Add(Cell(Show(Number(row?["volume"])), 2, "Ink"));
            line.Children.Add(Cell(Show(Number(row?["profit"])), 3, "Ink"));
            _positions.Children.Add(line);
        }

        _empty.Visibility = _positions.Children.Count == 0
            ? Visibility.Visible
            : Visibility.Collapsed;
    }

    private UIElement Tick(string symbol, JsonNode? tick)
    {
        var bid = Number(tick?["bid"]);
        var ask = Number(tick?["ask"]);

        /* The arrow, from the previous poll's bid for this symbol. */
        var arrow = "";
        if (bid is not null)
        {
            if (_lastBid.TryGetValue(symbol, out var before))
            {
                if (bid.Value > before) arrow = " \u25b2";
                else if (bid.Value < before) arrow = " \u25bc";
            }

            _lastBid[symbol] = bid.Value;
        }

        var row = Row();
        row.Children.Add(Cell(symbol + arrow, 0, "Ink"));
        row.Children.Add(Cell(Show(bid), 1, "Ink"));
        row.Children.Add(Cell(Show(ask), 2, "Ink"));
        /* The spread is computed here rather than trusted from the
           feed: the engine does not always send one, and a blank
           where a cost should be reads as "free". */
        row.Children.Add(Cell(
            bid is null || ask is null ? Show(null) : Show(ask - bid), 3, "Muted"));

        /* The whole row is the button, as on the web watchlist:
           pressing an instrument is how you put it on the chart, and
           a separate little "open" control beside each one would be
           twelve more things to aim at. */
        var press = new Button
        {
            Content = row,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            Background = new SolidColorBrush(Microsoft.UI.Colors.Transparent),
            BorderThickness = new Thickness(0),
            Padding = new Thickness(6, 0, 6, 0),
        };
        press.Click += (_, _) => Program.Guarded(() =>
        {
            /* The chart on THIS page, as on the web watchlist.
               Pressing an instrument here used to jump to the
               Charts view, which is a different page with a
               different job - the web desk changes the chart the
               trader is already looking at and stays put. */
            _symbol = symbol;
            _symbolPick.SelectedItem = symbol;
            Program.Safely(Tape);
            Picked?.Invoke(symbol);
        });
        return press;
    }

    private static double? Number(JsonNode? node)
    {
        try { return node?.GetValue<double>(); }
        catch { return null; }
    }

    /// <summary>
    /// A price, or the dash the web desk prints. Never a zero: a
    /// number that was never sent and a number that is nought are
    /// opposite facts and must not share a glyph.
    /// </summary>
    private static string Show(double? value) =>
        value is null ? "\u2014" : value.Value.ToString("0.#####");

    private string Say(string dotted) => I18n.T(_lang, dotted);
}
