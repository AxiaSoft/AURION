using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Execution - the book.
 *
 * Open positions and working orders, as the engine reports them,
 * and the three controls that change them: a market ticket, a close
 * per position, and flatten-all.
 *
 * Everything that sends goes through the desk's own /api/order and
 * /api/flatten - the same routes the browser posts to, so the prop
 * gate, the kill switch and the engine's own refusals apply to this
 * window exactly as they apply to that one. A native shortcut
 * straight to the engine would be a second way to trade with none of
 * those.
 *
 * Nothing is sent twice. The ticket refuses while a send is in
 * flight, and the irreversible controls ask first - the web desk
 * confirms flatten and a trader who has learned that will not expect
 * this window to be quieter about it.
 *
 * Floating P/L is coloured, and nothing else on this page is. A
 * profit and a loss are the two facts a trader reads from across the
 * room, and colouring the rest would bury them in decoration.
 */
public sealed class ExecutionPage : SnapshotPage
{
    private readonly StackPanel _positions = new();
    private readonly StackPanel _orders = new();

    private readonly ComboBox _symbol = new();
    private readonly TextBox _volume = new();
    private readonly Button _buy = new();
    private readonly Button _sell = new();
    private readonly Button _flatten = new();

    /* The rest of the web ticket: a stop, a target, and the choice
       between a market order and one that rests at a price. A
       window that can only send naked market orders is a window a
       trader cannot actually work from - the stop is the part of
       the ticket that decides what the trade can cost. */
    private readonly TextBox _stop = new();
    private readonly TextBox _target = new();
    private readonly ComboBox _kind = new();
    private readonly TextBox _price = new();
    private readonly TextBlock _message = new();

    /* The robot's own arming switch, the state of the terminal
       behind it, and what the strategy last decided. The web page
       leads with these: a ticket is the wrong thing to read first
       when MetaTrader is not connected, because then nothing on
       the page can trade at all. */
    private readonly TextBlock _offline = new();
    private readonly Button _arm = new();
    private readonly TextBlock _auto = new();
    private readonly TextBlock _signal = new();
    private readonly TextBlock _strategy = new();
    private readonly TextBlock _reach = new();

    private readonly DeskClient _client;
    private bool _sending;
    private bool _armed;

    public ExecutionPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
        _client = desk;
    }

    public override string TitleKey => "nav.execution";

    /* Two seconds. This is the page that answers "what am I actually
       in right now", and that answer going stale is the expensive
       kind of wrong. */
    protected override TimeSpan Every => TimeSpan.FromSeconds(2);

    protected override void Compose(StackPanel body)
    {
        _offline.Text = Kit.Say("errors.no_mt5");
        _offline.Foreground = Kit.Colour("Bad");
        _offline.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        /* Shown only when it is true. A standing warning that the
           terminal might be off is a warning nobody reads. */
        _offline.Visibility = Microsoft.UI.Xaml.Visibility.Collapsed;
        body.Children.Add(_offline);

        body.Children.Add(Shell.Card(Robot()));
        body.Children.Add(Shell.Card(Ticket()));
        body.Children.Add(Shell.Card(Section("command.positions", _positions,
            Kit.Head("exec.ticket", "markets.symbol", "exec.type", "exec.volume", "command.profit"))));
        body.Children.Add(Shell.Card(Section("exec.orders", _orders,
            Kit.Head("exec.ticket", "markets.symbol", "exec.type", "exec.volume", "exec.price_open"))));

        /* Last on the page, alone, and fenced. Closing every live
           position at market cannot be undone, and it used to sit
           in the middle of the ticket, one slip from the controls
           a trader uses all day. */
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("exec.danger"),
                Kit.Note("exec.danger_why"),
                _flatten,
            },
        }));
    }

    /// <summary>
    /// Whether the robot is allowed to send orders by itself, and
    /// what it last decided.
    ///
    /// The switch posts to the desk's own /api/auto - the same
    /// route the browser uses - so the engine's refusals and its
    /// access log cover this window too. Arming asks first: it is
    /// the press that turns a passive desk into one that trades
    /// on its own.
    /// </summary>
    private StackPanel Robot()
    {
        _arm.Content = Kit.Say("exec.auto");
        _arm.Click += (_, _) => Program.Safely(Arm);

        _auto.Foreground = Kit.Colour("Muted");
        _signal.Foreground = Kit.Colour("Ink");
        _strategy.Foreground = Kit.Colour("Ink");

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("exec.auto"),
                _auto,
                Kit.Note("exec.auto_hint"),
                _arm,
                Kit.Line("exec.last_signal", _signal),
                Kit.Line("strategies.active", _strategy),
            },
        };
    }

    private async Task Arm()
    {
        var arming = !_armed;
        if (arming && !await Ask.Confirm(_arm, Kit, "exec.confirm_arm")) return;

        _arm.IsEnabled = false;
        try
        {
            var answer = await _client.Post("api/auto", new JsonObject { ["enabled"] = arming });
            if (answer is not null && Auth.Truthy(answer["ok"])) Armed(arming);
        }
        finally
        {
            /* Left pressable whatever happened: a refusal is a
               thing the trader fixes and tries again. */
            _arm.IsEnabled = true;
        }
    }

    private void Armed(bool on)
    {
        _armed = on;
        _auto.Text = Kit.Say(on ? "exec.auto_on" : "exec.auto_off");
        _auto.Foreground = Kit.Colour(on ? "Ok" : "Muted");
        _arm.Content = Kit.Say(on ? "strategies.disable" : "strategies.enable");
    }

    /* ---- the ticket ---------------------------------------------------- */

    private StackPanel Ticket()
    {
        _symbol.PlaceholderText = Kit.Say("markets.symbol");
        _symbol.MinWidth = 160;

        /* A text box, not a stepper. The lot step differs per broker
           and per symbol, and a stepper that moves in a size the
           broker will refuse is a control that invents rejections. */
        _volume.PlaceholderText = Kit.Say("exec.volume");
        _volume.MinWidth = 100;

        _buy.Content = Kit.Say("exec.buy");
        _sell.Content = Kit.Say("exec.sell");
        _flatten.Content = Kit.Say("exec.close_all");
        _buy.Click += (_, _) => Program.Safely(() => Send("buy"));
        _sell.Click += (_, _) => Program.Safely(() => Send("sell"));
        _flatten.Click += (s, _) => Program.Safely(() => Flatten((Button)s));

        _message.Foreground = Kit.Colour("Muted");
        _message.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;

        _stop.PlaceholderText = Kit.Say("exec.sl");
        _target.PlaceholderText = Kit.Say("exec.tp");
        _price.PlaceholderText = Kit.Say("exec.price_open");
        foreach (var box in new[] { _stop, _target, _price }) box.MinWidth = 110;

        /* Market first, because most tickets are. The four resting
           kinds are named as MetaTrader names them - a trader who
           has typed "buy limit" into a terminal should not have to
           work out which of two synonyms this desk chose. */
        _kind.Items.Add(new ComboBoxItem { Content = Kit.Say("exec.manual"), Tag = "" });
        _kind.Items.Add(new ComboBoxItem { Content = Kit.Say("exec.buy_limit"), Tag = "buy_limit" });
        _kind.Items.Add(new ComboBoxItem { Content = Kit.Say("exec.sell_limit"), Tag = "sell_limit" });
        _kind.Items.Add(new ComboBoxItem { Content = Kit.Say("exec.buy_stop"), Tag = "buy_stop" });
        _kind.Items.Add(new ComboBoxItem { Content = Kit.Say("exec.sell_stop"), Tag = "sell_stop" });
        _kind.SelectedIndex = 0;
        _kind.MinWidth = 140;

        var row = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Children = { _symbol, _volume, _buy, _sell },
        };

        var rest = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Children = { _kind, _price, _stop, _target },
        };

        _reach.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _reach.Foreground = Kit.Colour("Muted");
        _reach.FontSize = 12;

        return new StackPanel
        {
            Spacing = 10,
            Children =
            {
                Kit.Heading("exec.manual"),
                Kit.Note("exec.manual_why"),
                Kit.Note("exec.manual_hint"),
                row,
                rest,
                _reach,
                _message,
            },
        };
    }

    /// <summary>
    /// A price from a box, or nothing. Invariant, for the same
    /// reason the volume is: a desk in a comma-decimal locale must
    /// not read 1,2345 as twelve thousand.
    /// </summary>
    private static double? Price(string text)
    {
        var raw = text.Trim();
        if (raw.Length == 0) return null;
        return double.TryParse(raw, System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture, out var value) && value > 0
            ? value
            : null;
    }

    private async Task Send(string side)
    {
        if (_sending) return;

        var symbol = _symbol.SelectedItem as string ?? "";
        if (symbol.Length == 0)
        {
            Tell("exec.need_symbol", "Gold");
            return;
        }

        /* Parsed with the invariant culture, deliberately. A desk
           running in a locale that writes 0,10 must not send a tenth
           of a lot as ten. */
        if (!double.TryParse(_volume.Text.Trim(),
                System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture,
                out var volume) || !(volume > 0))
        {
            Tell("exec.need_volume", "Gold");
            return;
        }

        /* A resting order with nowhere to rest is refused here,
           where the trader is still looking at the field, rather
           than after a round trip to a terminal that will reject
           it anyway. */
        var kind = (_kind.SelectedItem as ComboBoxItem)?.Tag as string ?? "";
        var price = Price(_price.Text);
        if (kind.Length > 0 && price is null)
        {
            Tell("exec.need_price", "Gold");
            return;
        }

        var ticket = kind.Length > 0
            ? new JsonObject
            {
                ["action"] = "pending",
                ["order_type"] = kind,
                ["side"] = side,
                ["source"] = "desk",
                ["symbol"] = symbol,
                ["volume"] = volume,
                ["price"] = price,
            }
            : new JsonObject
            {
                ["action"] = side,
                ["side"] = side,
                ["source"] = "desk",
                ["symbol"] = symbol,
                ["volume"] = volume,
            };

        /* Only when given. An empty stop box means "no stop", and
           sending a zero would be read by MetaTrader as a stop at
           price nought - which is the same thing with a worse way
           of finding out. */
        var stop = Price(_stop.Text);
        if (stop is not null) ticket["sl"] = stop;
        var target = Price(_target.Text);
        if (target is not null) ticket["tp"] = target;

        if (!await Ask.Confirm(_message, Kit, "exec.confirm_send")) return;

        _sending = true;
        Arm(false);
        Tell("exec.sending", "Muted");
        try
        {
            var answer = await _client.Post("api/order", ticket);

            /* No answer is not a refusal. The order may well have
               reached MetaTrader and the reply been lost on the way
               back, so the window says the request failed - not that
               the trade did not happen - and the book below will say
               which within two seconds. */
            Tell(answer is null ? "errors.generic"
                : Auth.Truthy(answer["ok"]) ? "logs.order_sent" : "logs.order_fail",
                answer is not null && Auth.Truthy(answer["ok"]) ? "Ok" : "Bad");
        }
        finally
        {
            _sending = false;
            Arm(true);
        }
    }

    private async Task Flatten(Button button)
    {
        if (!await Ask.Confirm(button, Kit, "exec.confirm_flat")) return;

        button.IsEnabled = false;
        try
        {
            var answer = await _client.Post("api/flatten", new JsonObject
            {
                ["reason"] = "desk",
            });
            Tell(answer is not null && Auth.Truthy(answer["ok"])
                ? "exec.close_all" : "errors.generic",
                answer is not null && Auth.Truthy(answer["ok"]) ? "Ok" : "Bad");
        }
        finally
        {
            /* Re-enabled even on success. The positions may not all
               have closed - a refused leg leaves the rest open - and
               a disabled button would be the window deciding the job
               is done on the engine's behalf. */
            button.IsEnabled = true;
        }
    }

    private void Arm(bool on)
    {
        _buy.IsEnabled = on;
        _sell.IsEnabled = on;
    }

    private void Tell(string key, string token)
    {
        _message.Text = Kit.Say(key);
        _message.Foreground = Kit.Colour(token);
    }

    private StackPanel Section(string title, Panel rows, Grid head) => new()
    {
        Spacing = 8,
        Children = { Kit.Heading(title), head, rows },
    };

    protected override void Paint(JsonNode? data)
    {
        /* The instruments the engine is actually receiving ticks for,
           which is the only set an order can route to. A free-text
           symbol field is a way to send a trade to a chart nobody
           has attached. */
        var symbols = (data?["ticks"] as JsonObject)?.Select(t => t.Key).ToList() ?? new List<string>();
        if (!symbols.SequenceEqual(_symbol.Items.OfType<string>()))
        {
            var chosen = _symbol.SelectedItem as string;
            _symbol.Items.Clear();
            foreach (var symbol in symbols) _symbol.Items.Add(symbol);
            /* Keep the trader's choice across the redraw if it is
               still live; silently moving the selection under a
               ticket is how the wrong instrument gets bought. */
            if (chosen is not null && symbols.Contains(chosen)) _symbol.SelectedItem = chosen;
            else if (symbols.Count == 1) _symbol.SelectedIndex = 0;
        }

        /* Nothing here can trade with the terminal down, so that is
           said at the top rather than guessed at from an empty
           ticket. */
        var live = Auth.Truthy(data?["mt5"]?["connected"] ?? data?["mt5_connected"] ?? data?["connected"]);
        _offline.Visibility = live
            ? Microsoft.UI.Xaml.Visibility.Collapsed
            : Microsoft.UI.Xaml.Visibility.Visible;

        var strategy = data?["strategy"];
        Armed(Auth.Truthy(strategy?["auto_trade"]));

        var signal = data?["last_signal"];
        var side = PageKit.Text(signal?["action"] ?? signal?["direction"]);
        var on = PageKit.Text(signal?["symbol"]);
        _signal.Text = side.Length > 0 ? (side + " " + on).Trim() : PageKit.Dash;

        var named = PageKit.Text(strategy?["name"] ?? strategy?["active"]);
        _strategy.Text = named.Length > 0 ? named : Kit.Say("strategies.none");

        /* Which of the two hints applies is a fact about the
           terminal, not about the form: with no chart attached
           there is no instrument to route an order to, and the
           buttons say so by being unpressable. */
        var reachable = symbols.Count > 0;
        _reach.Text = Kit.Say(reachable ? "exec.pick_symbol" : "exec.no_ea_symbol");
        _buy.IsEnabled = reachable;
        _sell.IsEnabled = reachable;

        Fill(_positions, PageKit.Rows(data?["positions"]).Select(Position));
        Fill(_orders, PageKit.Rows(data?["orders"]).Select(Order));

        if (_positions.Children.Count == 0)
        {
            _positions.Children.Add(Kit.Note("status.no_positions"));
        }

        if (_orders.Children.Count == 0)
        {
            _orders.Children.Add(Kit.Note("status.no_orders"));
        }
    }

    private Microsoft.UI.Xaml.UIElement Position(JsonNode? row)
    {
        var ticket = Auth.JsText(row?["ticket"]);
        var profit = PageKit.Number(row?["profit"]);
        var grid = Kit.Row(new[]
        {
            PageKit.Text(row?["ticket"]),
            PageKit.Text(row?["symbol"]),
            PageKit.Text(row?["type"]),
            PageKit.Show(PageKit.Number(row?["volume"])),
            PageKit.Show(profit),
        }, "Ink");

        if (profit is not null && grid.Children.Count == 5 && grid.Children[4] is TextBlock pl)
        {
            /* Nought is neither. A trade exactly flat is not a win to
               be painted green, and the desk's own tables leave it
               in the ink colour. */
            pl.Foreground = Kit.Colour(profit > 0 ? "Ok" : profit < 0 ? "Bad" : "Ink");
        }

        if (ticket.Length == 0) return grid;

        var close = new Button
        {
            Content = Kit.Say("exec.close"),
            HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Right,
        };
        close.Click += (s, _) => Program.Safely(() => Close((Button)s, ticket));

        var line = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            Children = { grid, close },
        };
        /* The row keeps the width; only the button is extra. */
        grid.Width = double.NaN;
        return line;
    }

    private async Task Close(Button button, string ticket)
    {
        if (!await Ask.Confirm(button, Kit, "exec.confirm_close")) return;

        button.IsEnabled = false;
        try
        {
            var answer = await _client.Post("api/order", new JsonObject
            {
                ["action"] = "close",
                ["ticket"] = ticket,
            });
            Tell(answer is not null && Auth.Truthy(answer["ok"])
                ? "logs.order_sent" : "logs.order_fail",
                answer is not null && Auth.Truthy(answer["ok"]) ? "Ok" : "Bad");
        }
        finally
        {
            /* Usually this button is already gone, repainted away
               with the position. Re-enabling matters for when it is
               not: a refused close has to leave a control the trader
               can press again. */
            button.IsEnabled = true;
        }
    }

    private Grid Order(JsonNode? row) => Kit.Row(new[]
    {
        PageKit.Text(row?["ticket"]),
        PageKit.Text(row?["symbol"]),
        PageKit.Text(row?["type"]),
        PageKit.Show(PageKit.Number(row?["volume"])),
        PageKit.Show(PageKit.Number(row?["price_open"] ?? row?["price"]), 5),
    }, "Ink");
}
