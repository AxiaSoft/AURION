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

    /* The month grid the web calendar opens on. A list of the next
       eighty releases answers "what is coming"; it cannot answer
       "how heavy is next week", which is the question a trader
       plans a week off around. The grid is the same events laid on
       the days they fall on.

       Three calendars at once, like the web page: the Gregorian
       day, with the Persian and Hijri days under it. The desk is
       read in Tehran as often as in London and a calendar that
       silently picks one of the two is wrong for the other. */
    private readonly Grid _month = new();
    private readonly TextBlock _monthName = new();
    private readonly StackPanel _dayPanel = new();
    private readonly Button _back = new();
    private readonly Button _forward = new();
    private readonly Button _today = new();

    /* Any instant inside the month on screen, and the day opened
       under it. Both in UTC: the engine stamps its events in UTC
       and a grid that bucketed them by local midnight would move a
       release across a day boundary twice a year. */
    private DateTime _anchor = DateTime.UtcNow;
    private string _picked = "";

    private readonly Dictionary<string, List<JsonNode?>> _byDay = new(StringComparer.Ordinal);

    /* The reminder, as the web desk has it: a switch, how early,
       and how important a release has to be. It only speaks - it
       never touches a position, which is the whole promise of the
       feature and the reason it can be left on. */
    private readonly CheckBox _remind = new();
    private readonly ComboBox _lead = new();
    private readonly ComboBox _level = new();

    /* What has already been announced, so a release is not called
       twice while the window stays open over it. Keyed by the
       event rather than by its place in the list, because the list
       is rebuilt every poll. */
    private readonly HashSet<string> _said = new(StringComparer.Ordinal);

    private static readonly int[] Leads = { 5, 15, 30, 60 };
    private static readonly string[] Levels = { "high", "medium", "all" };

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

        _monthName.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        _monthName.Foreground = Kit.Colour("Ink");
        _monthName.VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center;

        _back.Content = Kit.Say("calendar.prev");
        _back.Click += (_, _) => Program.Guarded(() => Move(-1));
        _forward.Content = Kit.Say("calendar.next");
        _forward.Click += (_, _) => Program.Guarded(() => Move(1));
        _today.Content = Kit.Say("calendar.today");
        _today.Click += (_, _) => Program.Guarded(() =>
        {
            _anchor = DateTime.UtcNow;
            _picked = Key(DateTime.UtcNow);
            DrawMonth();
        });

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 10,
            Children =
            {
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _back, _today, _forward, _monthName },
                },
                _month,
                _dayPanel,
            },
        }));

        body.Children.Add(Shell.Card(Reminder()));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("calendar.legend"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 14,
                    Children =
                    {
                        Chip("calendar.impact_high", "Bad"),
                        Chip("calendar.impact_medium", "Gold"),
                        Chip("calendar.impact_low", "Muted"),
                        Chip("calendar.impact_holiday", "Muted"),
                    },
                },
            },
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

        /* Bucketed once per poll, then the grid is drawn from the
           buckets. Scanning every event per cell would be forty-two
           passes over the same list for one month. */
        _byDay.Clear();
        foreach (var row in events)
        {
            var when = When(row);
            if (when is null) continue;
            var key = Key(when.Value);
            if (!_byDay.TryGetValue(key, out var bucket))
            {
                bucket = new List<JsonNode?>();
                _byDay[key] = bucket;
            }
            bucket.Add(row);
        }

        Remind(events);
        DrawMonth();
    }

    private void Move(int months)
    {
        _anchor = _anchor.AddMonths(months);
        DrawMonth();
    }

    private static string Key(DateTime at) => at.ToString("yyyy-MM-dd");

    /// <summary>
    /// When an event happens, as an instant. The feed has been seen
    /// to use three different field names and both epoch seconds and
    /// ISO text, and a row whose time cannot be read is left off the
    /// grid rather than parked on today.
    /// </summary>
    private static DateTime? When(JsonNode? row)
    {
        var raw = row?["when"] ?? row?["time"] ?? row?["ts"] ?? row?["date"];
        if (raw is null) return null;

        var text = Auth.JsText(raw);
        if (text.Length == 0) return null;

        if (DateTime.TryParse(text, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AdjustToUniversal
                | System.Globalization.DateTimeStyles.AssumeUniversal, out var parsed))
        {
            return parsed;
        }

        if (double.TryParse(text, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var epoch) && epoch > 0)
        {
            /* Seconds or milliseconds, told apart by magnitude: an
               epoch in seconds does not reach the year 2286. */
            return epoch > 1e11
                ? DateTime.UnixEpoch.AddMilliseconds(epoch)
                : DateTime.UnixEpoch.AddSeconds(epoch);
        }

        return null;
    }

    private void DrawMonth()
    {
        _month.Children.Clear();
        _month.ColumnDefinitions.Clear();
        _month.RowDefinitions.Clear();
        for (var i = 0; i < 7; i++)
        {
            _month.ColumnDefinitions.Add(new ColumnDefinition
            {
                Width = new Microsoft.UI.Xaml.GridLength(1, Microsoft.UI.Xaml.GridUnitType.Star),
            });
        }

        var first = new DateTime(_anchor.Year, _anchor.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        _monthName.Text = first.ToString("MMMM yyyy", System.Globalization.CultureInfo.InvariantCulture)
            + "  ·  " + Other(first);

        /* Monday first, which is the week the trading world keeps:
           the weekend sits together at the end instead of being
           split across two edges of the grid. */
        var lead = ((int)first.DayOfWeek + 6) % 7;
        var cells = lead + DateTime.DaysInMonth(first.Year, first.Month);
        var weeks = (int)Math.Ceiling(cells / 7.0);

        var names = new[]
        {
            "calendar.weekday_monday", "calendar.weekday_tuesday", "calendar.weekday_wednesday",
            "calendar.weekday_thursday", "calendar.weekday_friday", "calendar.weekday_saturday",
            "calendar.weekday_sunday",
        };
        _month.RowDefinitions.Add(new RowDefinition { Height = Microsoft.UI.Xaml.GridLength.Auto });
        for (var i = 0; i < 7; i++)
        {
            var head = new TextBlock
            {
                Text = Kit.Say(names[i]),
                FontSize = 11,
                Foreground = Kit.Colour("Faint"),
                Margin = new Microsoft.UI.Xaml.Thickness(4, 0, 0, 4),
            };
            Grid.SetColumn(head, i);
            Grid.SetRow(head, 0);
            _month.Children.Add(head);
        }

        for (var w = 0; w < weeks; w++)
        {
            _month.RowDefinitions.Add(new RowDefinition { Height = Microsoft.UI.Xaml.GridLength.Auto });
        }

        for (var index = lead; index < cells; index++)
        {
            var day = first.AddDays(index - lead);
            var cell = Cell(day);
            Grid.SetColumn(cell, index % 7);
            Grid.SetRow(cell, (index / 7) + 1);
            _month.Children.Add(cell);
        }

        ShowDay(_picked.Length > 0 ? _picked : Key(DateTime.UtcNow));
    }

    /// <summary>The same day in the two companion calendars.</summary>
    private string Other(DateTime day)
    {
        try
        {
            var persian = new System.Globalization.PersianCalendar();
            var hijri = new System.Globalization.UmAlQuraCalendar();
            var local = DateTime.SpecifyKind(day, DateTimeKind.Unspecified);
            return $"{persian.GetYear(local)}/{persian.GetMonth(local)}/{persian.GetDayOfMonth(local)}"
                + $"  ·  {hijri.GetYear(local)}/{hijri.GetMonth(local)}/{hijri.GetDayOfMonth(local)}";
        }
        catch
        {
            /* A date outside a calendar's supported range is not a
               reason to lose the grid. */
            return "";
        }
    }

    private Microsoft.UI.Xaml.FrameworkElement Cell(DateTime day)
    {
        var key = Key(day);
        var has = _byDay.TryGetValue(key, out var events) ? events : new List<JsonNode?>();
        var today = key == Key(DateTime.UtcNow);

        var stack = new StackPanel { Spacing = 2 };
        stack.Children.Add(new TextBlock
        {
            Text = day.Day.ToString(System.Globalization.CultureInfo.InvariantCulture),
            FontWeight = today
                ? Microsoft.UI.Text.FontWeights.Bold
                : Microsoft.UI.Text.FontWeights.Normal,
            Foreground = Kit.Colour(today ? "Ink" : "Muted"),
        });

        var dots = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 3 };
        foreach (var row in has.Take(4))
        {
            dots.Children.Add(new Microsoft.UI.Xaml.Shapes.Ellipse
            {
                Width = 6,
                Height = 6,
                Fill = Kit.Colour(Weight(PageKit.Text(row?["impact"]))),
            });
        }

        stack.Children.Add(dots);

        var button = new Button
        {
            Content = stack,
            MinHeight = 56,
            Padding = new Microsoft.UI.Xaml.Thickness(6),
            HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Stretch,
            HorizontalContentAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Left,
            VerticalContentAlignment = Microsoft.UI.Xaml.VerticalAlignment.Top,
            Background = Kit.Colour(key == _picked ? "Line" : "Glass"),
            BorderBrush = Kit.Colour(today ? "Gold" : "Line"),
            BorderThickness = new Microsoft.UI.Xaml.Thickness(1),
            CornerRadius = new Microsoft.UI.Xaml.CornerRadius(8),
            Margin = new Microsoft.UI.Xaml.Thickness(2),
        };
        button.Click += (_, _) => Program.Guarded(() =>
        {
            _picked = key;
            DrawMonth();
        });

        ToolTipService.SetToolTip(button, Other(day));
        return button;
    }

    /// <summary>The day under the grid: what is actually on it.</summary>
    private void ShowDay(string key)
    {
        _dayPanel.Children.Clear();
        _dayPanel.Spacing = 4;

        var title = new TextBlock
        {
            Text = key,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = Kit.Colour("Ink"),
        };
        _dayPanel.Children.Add(title);

        if (!_byDay.TryGetValue(key, out var events) || events.Count == 0)
        {
            _dayPanel.Children.Add(Kit.Note("calendar.no_events"));
            return;
        }

        foreach (var row in events)
        {
            var when = When(row);
            _dayPanel.Children.Add(Kit.Row(new[]
            {
                when is null ? PageKit.Dash : when.Value.ToString("HH:mm"),
                PageKit.Text(row?["currency"] ?? row?["symbol"]),
                Impact(PageKit.Text(row?["impact"])),
                Title(row),
            }, "Ink"));
        }
    }

    /// <summary>The colour an impact is drawn in, and only impact is.</summary>
    private static string Weight(string level) => level.ToLowerInvariant() switch
    {
        "high" or "3" => "Bad",
        "medium" or "2" => "Gold",
        "holiday" => "Muted",
        _ => "Ok",
    };

    /// <summary>An event with no title is still an event, and says so.</summary>
    private string Title(JsonNode? row)
    {
        var title = PageKit.Text(row?["title"] ?? row?["event"] ?? row?["name"]);
        return title.Length > 0 ? title : Kit.Say("calendar.untitled");
    }

    private TextBlock Chip(string key, string token) => new()
    {
        Text = Kit.Say(key),
        FontSize = 12,
        Foreground = Kit.Colour(token),
    };

    /// <summary>
    /// The reminder panel: on, how early, and for what.
    ///
    /// Kept to those three controls on purpose. It raises the
    /// desk's ordinary notification a set number of minutes before
    /// a release and does nothing else - it cannot close a trade,
    /// widen a stop or stand a robot down, so leaving it armed
    /// costs a trader nothing.
    ///
    /// The settings live in the same preferences file the rest of
    /// the window uses, so they survive a restart the way the
    /// browser's do.
    /// </summary>
    private StackPanel Reminder()
    {
        _remind.Content = Kit.Say("calendar.remind_title");
        _remind.IsChecked = Prefs.Flag("cal_remind", true);

        foreach (var minutes in Leads)
        {
            _lead.Items.Add(new ComboBoxItem
            {
                Content = Kit.Say("calendar.remind_lead_opt")
                    .Replace("{mins}", Kit.Say("calendar.remind_mins").Replace("{n}", minutes.ToString())),
                Tag = minutes,
            });
        }

        _lead.SelectedIndex = Math.Max(0, Array.IndexOf(Leads, (int)Prefs.Figure("cal_remind_lead", 15)));
        _lead.SelectionChanged += (_, _) => Program.Guarded(() =>
            Prefs.Set("cal_remind_lead", Lead().ToString()));

        foreach (var level in Levels)
        {
            _level.Items.Add(new ComboBoxItem
            {
                Content = Kit.Say(level switch
                {
                    "high" => "calendar.remind_high",
                    "medium" => "calendar.remind_medium",
                    _ => "calendar.remind_all",
                }),
                Tag = level,
            });
        }

        _level.SelectedIndex = Math.Max(0, Array.IndexOf(Levels, Prefs.Text("cal_remind_level", "high")));
        _level.SelectionChanged += (_, _) => Program.Guarded(() =>
            Prefs.Set("cal_remind_level", Level()));

        _remind.Checked += (_, _) => Program.Guarded(() => Armed(true));
        _remind.Unchecked += (_, _) => Program.Guarded(() => Armed(false));
        Armed(_remind.IsChecked == true, save: false);

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                _remind,
                Kit.Note("calendar.remind_sub"),
                Kit.Line("calendar.remind_lead", _lead),
                Kit.Line("calendar.remind_level", _level),
            },
        };
    }

    private void Armed(bool on, bool save = true)
    {
        if (save) Prefs.Set("cal_remind", on ? "1" : "0");
        /* The two choices mean nothing with the reminder off, so
           they say so rather than sitting there live. */
        _lead.IsEnabled = on;
        _level.IsEnabled = on;
    }

    private int Lead() =>
        _lead.SelectedItem is ComboBoxItem { Tag: int minutes } ? minutes : 15;

    private string Level() =>
        _level.SelectedItem is ComboBoxItem { Tag: string level } ? level : "high";

    /// <summary>
    /// Announce whatever falls inside the window, once each.
    ///
    /// Run off the poll rather than off a timer of its own: the
    /// calendar is re-read every thirty seconds anyway, and a
    /// second clock would be a second thing to get wrong. A
    /// release is announced when it is due within the chosen lead
    /// and has not gone by.
    /// </summary>
    private void Remind(IReadOnlyList<JsonNode?> events)
    {
        if (_remind.IsChecked != true) return;

        var now = DateTime.UtcNow;
        var window = TimeSpan.FromMinutes(Lead());
        var wanted = Level();

        foreach (var row in events)
        {
            var when = When(row);
            if (when is null) continue;

            var ahead = when.Value - now;
            if (ahead < TimeSpan.Zero || ahead > window) continue;

            var impact = PageKit.Text(row?["impact"]).ToLowerInvariant();
            /* A holiday is a closed market, not a release, and it
               is never announced however wide the bar is set. */
            if (impact == "holiday") continue;
            if (wanted == "high" && impact is not ("high" or "3")) continue;
            if (wanted == "medium" && impact is not ("high" or "3" or "medium" or "2")) continue;

            var id = when.Value.ToString("O") + "|" + PageKit.Text(row?["currency"] ?? row?["symbol"])
                + "|" + Title(row);
            if (!_said.Add(id)) continue;

            var minutes = Math.Max(1, (int)Math.Round(ahead.TotalMinutes));
            Chime.Toast(Kit.Say("calendar.remind_title"), Kit.Say("calendar.remind_toast")
                .Replace("{what}", Title(row))
                .Replace("{mins}", Kit.Say("calendar.remind_mins").Replace("{n}", minutes.ToString()))
                .Replace("{time}", when.Value.ToLocalTime().ToString("HH:mm")));
        }

        /* The ledger is only there to stop a second announcement
           of the same release; once it is past, forgetting it
           keeps the set from growing for as long as the window is
           open. */
        if (_said.Count > 500) _said.Clear();
    }

    private string Impact(string level) => Kit.Say(level.ToLowerInvariant() switch
    {
        "high" or "3" => "calendar.impact_high",
        "medium" or "2" => "calendar.impact_medium",
        "holiday" => "calendar.impact_holiday",
        _ => "calendar.impact_low",
    });
}
