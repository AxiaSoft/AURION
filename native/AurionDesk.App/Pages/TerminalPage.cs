using System.Text.Json.Nodes;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Terminal - the consoles the product hides.
 *
 * The engine and the desk both run without a window on Windows, on
 * purpose: a trading desk that opens two black console windows at
 * login looks like something went wrong. The price of that decision
 * is that their output has to surface somewhere, and this is it.
 *
 * Newest at the bottom, like a console, and the view follows the tail
 * only when it is already at the tail. Scrolling up to read something
 * and being yanked back down by the next line is how a log viewer
 * becomes unusable precisely when it is needed.
 */
public sealed class TerminalPage : IPage
{
    private readonly Shell _shell;
    private readonly PageKit _kit;
    private readonly DeskClient _desk;
    private readonly Session _session;

    private readonly StackPanel _lines = new() { Spacing = 1 };
    private readonly TextBlock _note = new();
    private ScrollViewer? _scroll;
    private DispatcherQueueTimer? _timer;

    public TerminalPage(Shell shell, PageKit kit, DeskClient desk, Session session)
    {
        _shell = shell;
        _kit = kit;
        _desk = desk;
        _session = session;
    }

    public string TitleKey => "nav.terminal";

    public UIElement Build()
    {
        _note.TextWrapping = TextWrapping.Wrap;
        _note.Foreground = _kit.Colour("Muted");
        _note.Text = _kit.Say("terminal.hint");

        var body = new StackPanel
        {
            Spacing = 8,
            Children = { _kit.Heading("terminal.title"), _note, _lines },
        };

        _scroll = new ScrollViewer
        {
            Content = _shell.Card(body),
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
        };
        _scroll.Loaded += (_, _) => Program.Guarded(() => Start(_scroll.DispatcherQueue));
        _scroll.Unloaded += (_, _) => Stop();
        return _scroll;
    }

    private void Start(DispatcherQueue queue)
    {
        if (_timer is not null) return;
        _timer = queue.CreateTimer();
        _timer.Interval = TimeSpan.FromSeconds(3);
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
        if (!_session.SignedIn)
        {
            _note.Text = _kit.Say("auth.title");
            return;
        }

        var answer = await _desk.Logs();
        if (answer is null)
        {
            _note.Text = _kit.Say("status.engine_down");
            return;
        }

        var lines = PageKit.Rows(answer["data"]?["lines"] ?? answer["lines"] ?? answer["data"]);
        if (lines.Count == 0)
        {
            _note.Text = _kit.Say("terminal.empty_host");
            return;
        }

        _note.Text = _kit.Say("terminal.hint");

        /* Was the view at the bottom before this batch? Ask first,
           because adding the lines is what changes the answer. */
        var following = _scroll is null
            || _scroll.VerticalOffset >= _scroll.ScrollableHeight - 24;

        /* The last few hundred, not everything the engine has ever
           said. A desk left open all week otherwise spends its
           morning laying out a log nobody will scroll to. */
        var tail = lines.Skip(Math.Max(0, lines.Count - 400));
        _lines.Children.Clear();
        foreach (var line in tail) _lines.Children.Add(Line(line));

        if (following) _scroll?.ChangeView(null, double.MaxValue, null, true);
    }

    private TextBlock Line(JsonNode? line)
    {
        var text = line is JsonObject row
            ? Auth.JsText(row["text"] ?? row["message"] ?? row["line"])
            : Auth.JsText(line);
        var level = line is JsonObject obj ? Auth.JsText(obj["level"]).ToLowerInvariant() : "";

        return new TextBlock
        {
            Text = text,
            FontSize = 12,
            FontFamily = PageKit.Mono,
            TextWrapping = TextWrapping.Wrap,
            /* Only the two levels that mean something is wrong get a
               colour. A log where every line is coloured is a log
               where no line stands out. */
            Foreground = _kit.Colour(level switch
            {
                "error" or "fatal" => "Bad",
                "warn" or "warning" => "Gold",
                _ => "Muted",
            }),
        };
    }
}
