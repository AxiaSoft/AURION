using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Intelligence - what the model currently thinks, and how sure it is.
 *
 * The verdict leads and the raw material follows, which is the order
 * the web page settled on after its first version gave eighteen
 * feature numbers the same visual weight as the conclusion.
 *
 * Confidence is printed as the engine computed it and is not rounded
 * up anywhere on the way. It is the number a robot entry is gated on,
 * so a display that flattered it by half a point would be describing
 * a different gate from the one that actually fires.
 */
public sealed class IntelligencePage : SnapshotPage
{
    private readonly TextBlock _regime = new();
    private readonly TextBlock _direction = new();
    private readonly TextBlock _confidence = new();
    private readonly TextBlock _pattern = new();
    private readonly TextBlock _samples = new();
    private readonly StackPanel _activity = new() { Spacing = 2 };
    private readonly StackPanel _features = new() { Spacing = 2 };
    private readonly Button _train = new();
    private readonly TextBlock _message = new();

    /* The live-analysis card, which is the one card on the web page
       a trader actually reads when the robot is not trading: the
       verdict, the confidence against the gate it has to clear,
       what is in the way, when it will look again, and the
       engine's console for this symbol. */
    private readonly TextBlock _verdict = new();
    private readonly TextBlock _watching = new();
    private readonly TextBlock _withStrategy = new();
    private readonly TextBlock _confNow = new();
    private readonly TextBlock _confNeed = new();
    private readonly StackPanel _blockers = new() { Spacing = 2 };
    private readonly TextBlock _refusals = new();
    private readonly TextBlock _when = new();
    private readonly StackPanel _resting = new() { Spacing = 2 };
    private readonly TextBlock _nextLook = new();
    private readonly StackPanel _console = new() { Spacing = 2 };

    /* The three reads the web page gives a card each, with the
       engine's reason under each one. A regime with no reason is
       a label; with the reason it is a reading the trader can
       disagree with. */
    private readonly TextBlock _regimeWhy = new();
    private readonly TextBlock _patternWhy = new();
    private readonly TextBlock _need = new();
    private readonly TextBlock _why = new();

    /* Which chart is being read. The web page puts a slider at the
       top with an arrow each side, because a desk with four EAs
       attached has four different AI reads and a page that shows
       one without saying which is ambiguous in a direction a
       trader can act on. */
    private readonly Button _prev = new();
    private readonly Button _next = new();
    private readonly TextBlock _which = new();
    private int _slide;
    private int _charts;

    public IntelligencePage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
    }

    public override string TitleKey => "nav.intelligence";

    protected override void Compose(StackPanel body)
    {
        _prev.Content = Kit.Say("ai.prev_chart");
        _prev.Click += (_, _) => Program.Guarded(() => Slide(-1));
        _next.Content = Kit.Say("ai.next_chart");
        _next.Click += (_, _) => Program.Guarded(() => Slide(1));
        _which.FontFamily = PageKit.Mono;
        _which.VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center;
        _which.Foreground = Kit.Colour("Ink");

        body.Children.Add(Shell.Card(new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Children = { _prev, _which, _next },
        }));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("ai.an.title"),
                _verdict,
                Kit.Note("ai.an.sub"),
                Kit.Line("ai.an.watching", _watching),
                Kit.Line("ai.an.with_strategy", _withStrategy),
                Kit.Line("ai.an.ai_conf", _confNow),
                Kit.Line("ai.an.needs", _confNeed),
                Kit.Heading("ai.an.why"),
                _blockers,
                _refusals,
                Kit.Heading("ai.an.when"),
                _when,
                _resting,
                Kit.Line("ai.an.next_eval", _nextLook),
                Kit.Heading("ai.an.console"),
                _console,
            },
        }));

        _verdict.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _verdict.FontSize = 15;
        _refusals.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _refusals.Foreground = Kit.Colour("Muted");
        _refusals.FontSize = 12;
        _when.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _when.Foreground = Kit.Colour("Muted");

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("ai.title"),
                Kit.Line("ai.regime", _regime),
                _regimeWhy,
                Kit.Line("ai.direction", _direction),
                Kit.Line("ai.confidence", _confidence),
                Kit.Line("ai.pattern", _pattern),
                _patternWhy,
                Kit.Line("ai.samples", _samples),
                _need,
                Kit.Note("chart.regime_hint"),
            },
        }));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Heading("ai.features"), _features, _why },
        }));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Heading("ai.activity"), _activity },
        }));

        _train.Content = Kit.Say("ai.retrain");
        _train.Click += (_, _) => Program.Safely(Train);
        _message.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _message.Foreground = Kit.Colour("Muted");

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Note("ai.auto_learn"), _train, _message },
        }));
    }

    /// <summary>
    /// Retrain now, rather than waiting for the model's own
    /// schedule. It learns on its own - this is for the trader who
    /// has just added a week of history and does not want to wait
    /// for the next cycle to see it used.
    /// </summary>
    /// <summary>
    /// The live analysis: whether a trade is on the table, and if
    /// not, what is standing in front of it.
    /// </summary>
    private void Verdict(JsonNode? analysis)
    {
        var blockers = PageKit.Rows(analysis?["blockers"]);
        var ready = blockers.Count == 0;
        _verdict.Text = Kit.Say(ready ? "ai.an.verdict_ready" : "ai.an.verdict_blocked");
        _verdict.Foreground = Kit.Colour(ready ? "Ok" : "Gold");

        if (analysis is null)
        {
            _verdict.Text = Kit.Say("ai.an.waiting");
            _verdict.Foreground = Kit.Colour("Muted");
        }

        var symbol = PageKit.Text(analysis?["symbol"]);
        var frame = PageKit.Text(analysis?["timeframe"]);
        _watching.Text = (symbol + " " + frame).Trim() is { Length: > 0 } seen
            ? seen
            : PageKit.Dash;

        var strategy = PageKit.Text(analysis?["strategy"]);
        _withStrategy.Text = strategy.Length > 0 ? strategy : PageKit.Dash;
        _withStrategy.Foreground = Kit.Colour(
            Auth.Truthy(analysis?["strategy_enabled"]) ? "Ok" : "Muted");

        /* The gate, not just the reading. "62%" means nothing until
           it sits next to the number it has to beat, and the colour
           is the comparison - the web page draws a mark on the bar
           for exactly this reason. */
        var gate = Auth.Truthy(analysis?["ai_gate"]);
        var now = PageKit.Number(analysis?["confidence"]) ?? 0;
        var need = PageKit.Number(analysis?["needs"] ?? analysis?["min_confidence"]) ?? 0;
        _confNow.Text = gate ? now.ToString("0") + "%" : Kit.Say("ai.an.ai_gate_off");
        _confNow.Foreground = Kit.Colour(!gate ? "Muted" : now >= need ? "Ok" : "Bad");
        _confNeed.Text = gate ? need.ToString("0") + "%" : PageKit.Dash;

        _blockers.Children.Clear();
        foreach (var blocker in blockers)
        {
            var code = PageKit.Text(blocker?["code"]);
            var own = PageKit.Text(blocker?["text"]).Trim();
            /* no_setup carries the STRATEGY's own refusal, which
               nobody but its author can translate; the engine's
               generic sentence is ours. Anything else with a
               translation is translated, and anything without is
               printed exactly as it arrived. */
            var generic = own.Length == 0
                || string.Equals(own, "no setup on this bar", StringComparison.OrdinalIgnoreCase);
            var known = code.Length > 0 && Kit.Known("blocker." + code);
            var text = known && (code != "no_setup" || generic)
                ? Kit.Say("blocker." + code)
                : own.Length > 0 ? own : code;
            if (text.Length == 0) continue;

            var fixKey = "blocker." + code + "_fix";
            var fix = known && Kit.Known(fixKey) ? Kit.Say(fixKey) : PageKit.Text(blocker?["fix"]);

            _blockers.Children.Add(new TextBlock
            {
                Text = fix.Length > 0 ? text + " — " + fix : text,
                TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap,
                Foreground = Kit.Colour("Ink"),
                FontSize = 12,
            });
        }

        if (_blockers.Children.Count == 0 && analysis is not null)
        {
            _blockers.Children.Add(Kit.Note("ai.an.no_blockers"));
        }

        var refusals = new List<string>();
        foreach (var row in PageKit.Rows(analysis?["refusals"]))
        {
            var reason = PageKit.Text(row?["reason"]);
            var count = PageKit.Number(row?["count"]) ?? 0;
            if (reason.Length > 0) refusals.Add(reason + " \u00d7" + (int)count);
        }

        _refusals.Text = refusals.Count > 0
            ? Kit.Say("ai.an.refusals") + ": " + string.Join(" \u00b7 ", refusals)
            : "";

        _when.Text = PageKit.Text(analysis?["when"]);

        _resting.Children.Clear();
        foreach (var order in PageKit.Rows(analysis?["resting"]))
        {
            var type = PageKit.Text(order?["type"]).Replace('_', ' ').ToUpperInvariant();
            var volume = PageKit.Show(PageKit.Number(order?["volume"]), 2);
            var at = PageKit.Show(PageKit.Number(order?["price"]));
            var sl = PageKit.Show(PageKit.Number(order?["sl"]));
            var tp = PageKit.Show(PageKit.Number(order?["tp"]));
            _resting.Children.Add(new TextBlock
            {
                Text = $"{type} {volume} @ {at} — SL {sl} / TP {tp}",
                FontFamily = PageKit.Mono,
                FontSize = 12,
                Foreground = Kit.Colour("Muted"),
            });
        }

        _nextLook.Text = PageKit.Text(analysis?["next_eval"]?["text"]) is { Length: > 0 } next
            ? next
            : PageKit.Dash;

        /* Newest first and capped, as the feed on the page is: the
           console is for the last few minutes, not an archive. */
        _console.Children.Clear();
        var lines = PageKit.Rows(analysis?["console"]);
        for (var i = lines.Count - 1; i >= 0 && _console.Children.Count < 40; i--)
        {
            var row = lines[i];
            var stamp = PageKit.Text(row?["ts"]);
            var clock = stamp.Length >= 19 ? stamp.Substring(11, 8) : "";
            var level = PageKit.Text(row?["level"]);
            _console.Children.Add(new TextBlock
            {
                Text = (clock + " " + PageKit.Text(row?["code"]) + " "
                    + PageKit.Text(row?["message"])).Trim(),
                FontFamily = PageKit.Mono,
                FontSize = 12,
                TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap,
                Foreground = Kit.Colour(level switch
                {
                    "error" => "Bad",
                    "warn" or "warning" => "Gold",
                    _ => "Muted",
                }),
            });
        }

        if (_console.Children.Count == 0) _console.Children.Add(Kit.Note("ai.an.console_empty"));
    }

    /// <summary>
    /// Step to the chart on either side, wrapping around.
    ///
    /// Wrapping rather than stopping at the ends: with two charts
    /// attached, a button that goes dead at the edge makes the
    /// trader press the other one to get back, which is one press
    /// more than the thing is worth.
    /// </summary>
    private void Slide(int step)
    {
        if (_charts <= 0) return;
        _slide = ((_slide + step) % _charts + _charts) % _charts;
        Repaint();
    }

    private async Task Train()
    {
        _train.IsEnabled = false;
        _message.Text = Kit.Say("about.checking");
        try
        {
            var answer = await Desk.Post("api/ai/train", new JsonObject());
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            _message.Text = Kit.Say(ok ? "ai.activity" : "errors.generic");
            _message.Foreground = Kit.Colour(ok ? "Ok" : "Bad");
        }
        finally
        {
            _train.IsEnabled = true;
        }
    }

    /* The last snapshot, so stepping between charts redraws from
       what is already in hand rather than waiting for the next
       poll - a slider that lags a second behind the arrow does not
       feel like a slider. */
    private JsonNode? _last;

    protected override void Paint(JsonNode? data)
    {
        _last = data;
        Repaint();
    }

    private void Repaint()
    {
        var data = _last;

        /* One read per attached chart, and the arrows choose which.
           The per-chart list first; a desk sending a single read
           still paints, as the one and only slide. */
        var reads = PageKit.Rows(data?["ai_charts"] ?? data?["ai"]?["charts"]);
        _charts = Math.Max(1, reads.Count);
        if (_slide >= _charts) _slide = 0;

        var ai = reads.Count > 0 ? reads[_slide] : data?["ai"];

        var symbol = PageKit.Text(ai?["symbol"]);
        var frame = PageKit.Text(ai?["timeframe"]);
        _which.Text = (symbol + " " + frame).Trim() is { Length: > 0 } named
            ? named
            : Kit.Say("ai.no_chart_data");
        /* Nothing to step between with one chart attached. */
        _prev.IsEnabled = _charts > 1;
        _next.IsEnabled = _charts > 1;

        foreach (var note in new[] { _regimeWhy, _patternWhy, _why })
        {
            note.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
            note.Foreground = Kit.Colour("Muted");
            note.FontSize = 12;
        }

        _need.Foreground = Kit.Colour("Faint");
        _need.FontSize = 11;

        var regime = ai?["regime"];
        /* The engine sends the regime either as a word or as an
           object with its reason attached. Both are read, because
           a build that changed the shape must not blank the one
           line on the page that explains the rest of it. */
        _regime.Text = PageKit.Text(regime is JsonObject ? regime["label"] ?? regime["state"] : regime);
        _regimeWhy.Text = PageKit.Text(regime is JsonObject ? regime["reason"] : null);
        _patternWhy.Text = PageKit.Text(ai?["pattern_why"] ?? ai?["pattern_reason"]) is { Length: > 0 } why
            ? why
            : Kit.Say("status.ai_idle");

        /* How many bars it still wants. "412 bars" means nothing
           without the number the model is waiting for. */
        var need = PageKit.Number(ai?["samples_needed"] ?? ai?["need_samples"]);
        _need.Text = need is null ? "" : "/ " + PageKit.Show(need, 0);

        _why.Text = PageKit.Text(ai?["why"] ?? ai?["reason"]);
        _direction.Text = PageKit.Text(ai?["direction"]);

        var confidence = PageKit.Number(ai?["confidence"]);
        _confidence.Text = confidence is null ? PageKit.Dash : confidence.Value.ToString("0.0") + "%";
        _pattern.Text = PageKit.Text(ai?["pattern"]);
        _samples.Text = PageKit.Show(PageKit.Number(ai?["samples"]), 0);

        /* Newest first, and only the last handful. The engine's feed
           is unbounded and a view that renders all of it will, on a
           desk left open overnight, spend its morning laying out
           four thousand lines nobody scrolls to. */
        var lines = PageKit.Rows(ai?["activity"]).Reverse().Take(16).ToList();
        Fill(_activity, lines.Select(line => new TextBlock
        {
            Text = PageKit.Text(line is JsonObject row ? row["text"] ?? row["message"] : line),
            FontSize = 12,
            FontFamily = PageKit.Mono,
            Foreground = Kit.Colour("Muted"),
            TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap,
        }));

        if (_activity.Children.Count == 0) _activity.Children.Add(Kit.Note("ai.idle_reason"));

        Verdict(data?["analysis"]);

        /* The features the verdict was computed from, printed as the
           engine named them. Renaming them here would make the page
           disagree with the model's own logs, which is where anyone
           investigating a bad entry ends up. */
        _features.Children.Clear();
        if (ai?["features"] is JsonObject features)
        {
            foreach (var (name, value) in features)
            {
                _features.Children.Add(new TextBlock
                {
                    Text = name + "  " + PageKit.Show(PageKit.Number(value), 4),
                    FontSize = 12,
                    FontFamily = PageKit.Mono,
                    Foreground = Kit.Colour("Muted"),
                });
            }
        }
        if (_features.Children.Count == 0) _features.Children.Add(Kit.Note("status.ai_idle"));
    }
}
