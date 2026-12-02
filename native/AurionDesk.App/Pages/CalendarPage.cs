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

    private string Impact(string level) => Kit.Say(level.ToLowerInvariant() switch
    {
        "high" or "3" => "calendar.impact_high",
        "medium" or "2" => "calendar.impact_medium",
        "holiday" => "calendar.impact_holiday",
        _ => "calendar.impact_low",
    });
}
