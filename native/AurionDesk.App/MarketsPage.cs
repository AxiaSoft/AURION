using System.Text.Json.Nodes;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Aurion.Desk.App;

/*
 * Markets - the watchlist, natively.
 *
 * The web page is a chart, a watchlist and the whole position book.
 * This is the watchlist: bid, ask and spread for every instrument the
 * engine is actually receiving ticks for. The chart is a milestone of
 * its own and is not faked here with a flat rectangle in the meantime
 * - a trader shown an empty chart frame will read it as "no data",
 * which is a different claim from "not built yet".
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
                Children = { _shell.Card(body), _shell.Card(book) },
            },
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
        };
        page.Loaded += (_, _) => Program.Guarded(() => Start(page.DispatcherQueue));
        page.Unloaded += (_, _) => Stop();
        return page;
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
        press.Click += (_, _) => Program.Guarded(() => Picked?.Invoke(symbol));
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
