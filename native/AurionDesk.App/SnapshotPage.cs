using System.Text.Json.Nodes;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * A page that draws what the desk's snapshot says.
 *
 * Nearly every view of this desk is the same machine: poll
 * /api/snapshot, read one branch of it, redraw. Writing that machine
 * eight times would mean eight slightly different ideas about what to
 * do when the desk does not answer - and the interesting cases
 * (unreachable, not signed in, signed in but the engine is dark) are
 * exactly the ones each copy would get subtly wrong.
 *
 * So: one poll here, one place that decides what silence means, and
 * subclasses that only say how to paint an answer.
 *
 * All views share the one snapshot rather than each asking for its
 * own slice. Slices fetched separately arrive at different moments,
 * and a page that prices a position against a tick from four seconds
 * ago is not showing the account as it is.
 */
public abstract class SnapshotPage : IPage
{
    protected readonly PageKit Kit;
    protected readonly Shell Shell;
    private readonly DeskClient _desk;
    private readonly Session _session;

    private readonly StackPanel _body = new() { Spacing = 10 };
    private readonly TextBlock _note = new();
    private DispatcherQueueTimer? _timer;

    protected SnapshotPage(Shell shell, PageKit kit, DeskClient desk, Session session)
    {
        Shell = shell;
        Kit = kit;
        _desk = desk;
        _session = session;
    }

    public abstract string TitleKey { get; }

    /// <summary>The desk, for the pages that also write to it.</summary>
    protected DeskClient Desk => _desk;

    /// <summary>
    /// What this page polls. The snapshot by default, because nearly
    /// every view is a branch of it; a page whose subject the
    /// snapshot does not carry - a backtest run, say - names its own
    /// route here and gets the same timer, the same three silences
    /// and the same painting contract.
    /// </summary>
    protected virtual Task<JsonNode?> Fetch() => _desk.Snapshot();

    /// <summary>How often this view wants a fresh answer.</summary>
    protected virtual TimeSpan Every => TimeSpan.FromSeconds(5);

    /// <summary>Lay the view out once. Called before the first poll.</summary>
    protected abstract void Compose(StackPanel body);

    /// <summary>Paint an answer. <paramref name="data"/> is snapshot.data.</summary>
    protected abstract void Paint(JsonNode? data);

    public UIElement Build()
    {
        _note.TextWrapping = TextWrapping.Wrap;
        _note.Foreground = Kit.Colour("Muted");

        Compose(_body);
        _body.Children.Add(_note);

        /* The page is written as one column and then laid out in as
           many as the window can hold. Writing it this way keeps
           every page's Compose simple and keeps the reading order
           the author's; re-parenting the children is what turns it
           into the browser's grid.

           Detached before being re-parented: an element has one
           parent, and handing a still-attached child to a second
           collection is an HRESULT, not a move. */
        var cards = new CardFlow();
        var written = _body.Children.ToList();
        _body.Children.Clear();
        foreach (var card in written) cards.Children.Add(card);

        var page = new ScrollViewer
        {
            Content = cards,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
        };
        page.Loaded += (_, _) => Program.Guarded(() => Start(page.DispatcherQueue));
        page.Unloaded += (_, _) => Stop();
        return page;
    }

    private void Start(DispatcherQueue queue)
    {
        if (_timer is not null) return;
        _timer = queue.CreateTimer();
        _timer.Interval = Every;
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
        /* Three silences, and they are not the same fault. Signing in
           fixes one of them, attaching the bridge fixes another, and
           nothing the trader can do fixes the third - so the page has
           to say which one it is rather than going blank. */
        if (!_session.SignedIn)
        {
            Say("auth.title");
            Paint(null);
            return;
        }

        var snap = await Fetch();
        if (snap is null)
        {
            Say("status.engine_down");
            Paint(null);
            return;
        }

        if (!Auth.Truthy(snap["ok"]))
        {
            Say("markets.empty");
            Paint(null);
            return;
        }

        _note.Visibility = Visibility.Collapsed;
        Paint(snap["data"]);
    }

    private void Say(string key)
    {
        _note.Text = Kit.Say(key);
        _note.Visibility = Visibility.Visible;
    }

    /// <summary>
    /// Replace a list's rows. Clearing and rebuilding rather than
    /// patching is deliberate at this size: a table of a dozen rows
    /// costs nothing to rebuild, and reconciling rows in place is how
    /// a stale row from the last answer survives into this one.
    /// </summary>
    protected static void Fill(Panel panel, IEnumerable<UIElement> rows)
    {
        panel.Children.Clear();
        foreach (var row in rows) panel.Children.Add(row);
    }
}
