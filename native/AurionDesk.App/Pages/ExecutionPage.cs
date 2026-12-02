using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Execution - the book.
 *
 * Open positions and working orders, as the engine reports them. No
 * buttons yet: a Buy that half-works is worse than a Buy that is not
 * there, and the order ticket needs the symbol picker, the lot
 * stepper and the kill-switch state before it can be trusted with a
 * live account. Reading first, writing after.
 *
 * Floating P/L is coloured, and nothing else on this page is. A
 * profit and a loss are the two facts a trader reads from across the
 * room, and colouring the rest would bury them in decoration.
 */
public sealed class ExecutionPage : SnapshotPage
{
    private readonly StackPanel _positions = new();
    private readonly StackPanel _orders = new();

    public ExecutionPage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
    }

    public override string TitleKey => "nav.execution";

    /* Two seconds. This is the page that answers "what am I actually
       in right now", and that answer going stale is the expensive
       kind of wrong. */
    protected override TimeSpan Every => TimeSpan.FromSeconds(2);

    protected override void Compose(StackPanel body)
    {
        body.Children.Add(Shell.Card(Section("command.positions", _positions,
            Kit.Head("exec.ticket", "markets.symbol", "exec.type", "exec.volume", "command.profit"))));
        body.Children.Add(Shell.Card(Section("exec.title", _orders,
            Kit.Head("exec.ticket", "markets.symbol", "exec.type", "exec.volume", "exec.price_open"))));
    }

    private StackPanel Section(string title, Panel rows, Grid head) => new()
    {
        Spacing = 8,
        Children = { Kit.Heading(title), head, rows },
    };

    protected override void Paint(JsonNode? data)
    {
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

    private Grid Position(JsonNode? row)
    {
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

        return grid;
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
