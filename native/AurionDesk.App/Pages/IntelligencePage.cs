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

    public IntelligencePage(Shell shell, PageKit kit, DeskClient desk, Session session)
        : base(shell, kit, desk, session)
    {
    }

    public override string TitleKey => "nav.intelligence";

    protected override void Compose(StackPanel body)
    {
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("ai.title"),
                Kit.Line("ai.regime", _regime),
                Kit.Line("ai.direction", _direction),
                Kit.Line("ai.confidence", _confidence),
                Kit.Line("ai.pattern", _pattern),
                Kit.Line("ai.samples", _samples),
            },
        }));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 8,
            Children = { Kit.Heading("ai.features"), _features },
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

    protected override void Paint(JsonNode? data)
    {
        var ai = data?["ai"];
        _regime.Text = PageKit.Text(ai?["regime"]);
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
