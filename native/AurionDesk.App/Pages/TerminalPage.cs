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

    /* The four consoles the web desk tabs between, and the tools
       over them: a filter, a clear, and the restart. Live and robot
       come from the desk's own ring buffer; engine and desk are the
       hidden processes' own stdout, which only exists when the desk
       was started by the launcher that captures it. */
    private readonly StackPanel _tabs = new()
    {
        Orientation = Orientation.Horizontal,
        Spacing = 6,
    };
    private readonly Dictionary<string, Button> _tabButtons = new();
    private readonly TextBox _filter = new();
    private readonly Button _clear = new();
    private readonly Button _restart = new();
    private string _tab = "live";
    private int _cleared;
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

        foreach (var key in new[] { "terminal.live", "terminal.robot", "terminal.engine", "terminal.desk" })
        {
            _tabs.Children.Add(Tab(key));
        }
        Mark();

        _filter.PlaceholderText = _kit.Say("terminal.placeholder");
        _filter.MinWidth = 220;
        _filter.TextChanged += (_, _) => Program.Safely(Refresh);

        _clear.Content = _kit.Say("terminal.clear");
        /* Clears the view, not the log. The engine's record of what
           it did is not the desk's to throw away - this only moves
           the line this page starts reading from. */
        _clear.Click += (_, _) => Program.Guarded(() =>
        {
            _cleared = _seen;
            _lines.Children.Clear();
        });

        _restart.Content = _kit.Say("terminal.restart");
        _restart.Click += (s, _) => Program.Safely(() => Restart((Button)s));

        var tools = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Children = { _filter, _clear, _restart },
        };

        var body = new StackPanel
        {
            Spacing = 8,
            Children = { _kit.Heading("terminal.title"), _tabs, _note, tools, _lines },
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

    private Button Tab(string key)
    {
        var name = key["terminal.".Length..];
        var button = new Button
        {
            Content = _kit.Say(key),
            FontSize = 12,
            Padding = new Microsoft.UI.Xaml.Thickness(12, 0, 12, 0),
            Height = 30,
            /* A 30px tab, so a 15px radius: the web desk's .tabs
               buttons are pills, and half the height is as round as
               a box gets before the corners start meeting. */
            CornerRadius = new Microsoft.UI.Xaml.CornerRadius(15),
        };
        button.Click += (_, _) => Program.Safely(() =>
        {
            _tab = name;
            _cleared = 0;
            Mark();
            return Refresh();
        });
        _tabButtons[name] = button;
        return button;
    }

    /// <summary>Which console is being read, said in the tab row.</summary>
    private void Mark()
    {
        foreach (var (name, button) in _tabButtons)
        {
            var on = name == _tab;
            button.Background = _kit.Colour(on ? "Gold" : "Field");
            button.Foreground = _kit.Colour(on ? "OnAccent" : "Muted");
        }
        _note.Text = _kit.Say(_tab == "robot" ? "terminal.robot_hint" : "terminal.hint");
    }

    private async Task Restart(Button near)
    {
        if (!await Ask.Confirm(near, _kit, "terminal.restart_confirm")) return;
        _restart.IsEnabled = false;
        try
        {
            var answer = await _desk.Post("api/terminals/restart", new JsonObject());
            _note.Text = _kit.Say(answer is not null && Auth.Truthy(answer["ok"])
                ? "terminal.restart_ok"
                : "errors.generic");
        }
        finally
        {
            _restart.IsEnabled = true;
        }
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

        /* Engine and desk are the hidden processes' captured stdout
           and arrive as one block of text; live and robot are the
           desk's structured ring. Two shapes, one view. */
        var answer = _tab is "engine" or "desk"
            ? await _desk.Get("api/host-logs")
            : await _desk.Logs();
        if (answer is null)
        {
            _note.Text = _kit.Say("status.engine_down");
            return;
        }

        if (_tab is "engine" or "desk")
        {
            ShowHostLog(Auth.JsText(PageKit.Field(answer["data"], _tab)));
            return;
        }

        var lines = PageKit.Rows(
            PageKit.Field(answer["data"], "lines")
            ?? PageKit.Field(answer, "lines")
            ?? answer["data"]);
        _seen = lines.Count;

        /* The robot channel is the engine's own reasoning - every
           closed-bar evaluation, gate and fill - and the web desk
           keeps it apart from the general log for a reason: mixed
           together, the one you came to read is the one you cannot
           find. */
        if (_tab == "robot")
        {
            lines = Only(lines, "robot");
        }

        var needle = _filter.Text.Trim();
        if (needle.Length > 0) lines = Matching(lines, needle);

        if (_cleared > 0) lines = After(lines, _cleared);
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

    private int _seen;

    private void ShowHostLog(string text)
    {
        _lines.Children.Clear();
        if (text.Trim().Length == 0)
        {
            _note.Text = _kit.Say("terminal.empty_host");
            return;
        }

        foreach (var line in text.Split('\n')) _lines.Children.Add(Line(JsonValue.Create(line.TrimEnd())));
        _scroll?.ChangeView(null, double.MaxValue, null, true);
    }

    private static JsonArray Only(JsonArray lines, string channel)
    {
        var kept = new JsonArray();
        foreach (var line in lines)
        {
            if (line is JsonObject row && Auth.JsText(row["channel"]) == channel)
            {
                kept.Add(row.DeepClone());
            }
        }
        return kept;
    }

    private static JsonArray Matching(JsonArray lines, string needle)
    {
        var kept = new JsonArray();
        foreach (var line in lines)
        {
            if (line is not null
                && line.ToJsonString().Contains(needle, StringComparison.OrdinalIgnoreCase))
            {
                kept.Add(line.DeepClone());
            }
        }
        return kept;
    }

    private static JsonArray After(JsonArray lines, int skip)
    {
        var kept = new JsonArray();
        for (var i = skip; i < lines.Count; i++)
        {
            if (lines[i] is { } line) kept.Add(line.DeepClone());
        }
        return kept;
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
