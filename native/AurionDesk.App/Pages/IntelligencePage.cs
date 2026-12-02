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
            Children = { Kit.Heading("ai.activity"), _activity },
        }));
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
    }
}
