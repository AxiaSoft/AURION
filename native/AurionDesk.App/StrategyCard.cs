using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * One live strategy, as a card.
 *
 * The Command Centre listed its strategies as three columns of text -
 * a name, a symbol and a word - which is not what the web desk shows
 * and not enough to decide anything with. strategyLiveCards() in
 * app.js draws a card per strategy: what it is, whether it is on,
 * what it is doing right now, six figures of record, and the sentence
 * explaining why it is not trading at this moment. That last line is
 * the one a trader actually reads, and the window did not have it at
 * all.
 *
 * The switch is deliberately not here. On the web the card carries
 * one, and it belongs on the Strategies page too; arming a robot from
 * two screens that each hold their own idea of its state is how the
 * two come to disagree. The Command card reports; the Strategies page
 * decides.
 */
public static class StrategyCard
{
    /// <summary>Build the card for one strategy row.</summary>
    public static FrameworkElement Build(Shell shell, PageKit kit, JsonNode? item)
    {
        var name = Text(item?["name"] ?? item?["id"]);
        var on = Auth.Truthy(item?["enabled"]);
        var custom = Text(item?["kind"] ?? "builtin") != "builtin";

        var body = new StackPanel { Spacing = 10 };

        /* The head: what it is, and one line saying what it is for. */
        body.Children.Add(new TextBlock
        {
            Text = name.Length > 0 ? name : PageKit.Dash,
            FontSize = 15,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = shell.Text("Ink"),
            TextWrapping = TextWrapping.Wrap,
        });

        var about = Text(item?["about"] ?? item?["description"]);
        body.Children.Add(new TextBlock
        {
            Text = about.Length > 0 ? about : kit.Say("strategies.custom_about"),
            FontSize = 12,
            LineHeight = 20,
            TextWrapping = TextWrapping.Wrap,
            Foreground = shell.Text("Faint"),
        });

        /* What it is doing right now: on or off, the act, and whether
           the engine has heard from it on this bar. */
        var live = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Children =
            {
                Pill(shell, kit.Say(on ? "strategies.enable" : "strategies.disable"),
                    on ? "Ok" : "Muted"),
                new TextBlock
                {
                    Text = Nonempty(Text(item?["act"] ?? item?["signal"] ?? item?["state"])),
                    FontFamily = PageKit.Mono,
                    FontSize = 13,
                    Foreground = shell.Text("Ink"),
                    VerticalAlignment = VerticalAlignment.Center,
                },
                Dot(shell, Auth.Truthy(item?["live"])),
                Pill(shell, kit.Say(custom ? "strategies.custom" : "strategies.builtin_tag"), "Faint"),
            },
        };
        body.Children.Add(live);

        /* Two rows of three figures, in the order the web card has
           them: the headline record first, the detail under it. */
        body.Children.Add(Stats(shell, kit, new[]
        {
            ("strategies.winrate", Percent(item?["win_rate"]), (string?)null),
            ("strategies.net", Signed(item?["net"]), Tone(item?["net"])),
            ("strategies.trades", Whole(item?["trades"]), null),
        }));
        body.Children.Add(Stats(shell, kit, new[]
        {
            ("strategies.record",
                Whole(item?["wins"]) + " / " + Whole(item?["losses"]), (string?)null),
            ("strategies.pf", Decimal(item?["profit_factor"]), null),
            ("strategies.avg", Signed(item?["avg"]), Tone(item?["avg"])),
        }));

        /* Why it is not trading. The web prints the engine's own
           reason and falls back to "waiting for the next closed
           bar", which is the honest answer most of the time. */
        var why = Text(item?["why"] ?? item?["reason"]);
        body.Children.Add(new TextBlock
        {
            Text = why.Length > 0 ? why : kit.Say("strategies.waiting"),
            FontSize = 12,
            LineHeight = 20,
            TextWrapping = TextWrapping.Wrap,
            Foreground = shell.Text("Muted"),
        });

        var card = shell.Card(body);
        /* A strategy that is switched off is still shown, quieter:
           .st-card.is-off. Hiding it would leave a trader wondering
           where it went. */
        card.Opacity = on ? 1 : 0.6;
        return card;
    }

    private static Grid Stats(Shell shell, PageKit kit,
        (string Key, string Value, string? Token)[] cells)
    {
        var row = new Grid { ColumnSpacing = 12 };
        for (var i = 0; i < cells.Length; i++)
        {
            row.ColumnDefinitions.Add(new ColumnDefinition
            {
                Width = new GridLength(1, GridUnitType.Star),
            });

            var value = new TextBlock
            {
                Text = cells[i].Value,
                FontFamily = PageKit.Mono,
                FontSize = 14,
                Foreground = shell.Text(cells[i].Token ?? "Ink"),
                TextWrapping = TextWrapping.Wrap,
            };
            var cell = new StackPanel
            {
                Spacing = 2,
                Children =
                {
                    new TextBlock
                    {
                        Text = kit.Say(cells[i].Key),
                        FontSize = 11,
                        Foreground = shell.Text("Faint"),
                        TextWrapping = TextWrapping.Wrap,
                    },
                    value,
                },
            };
            Grid.SetColumn(cell, i);
            row.Children.Add(cell);
        }

        return row;
    }

    private static Border Pill(Shell shell, string label, string token) => new()
    {
        Height = 22,
        CornerRadius = new CornerRadius(11),
        BorderThickness = new Thickness(1),
        BorderBrush = shell.Text("Line"),
        Padding = new Thickness(8, 0, 8, 0),
        VerticalAlignment = VerticalAlignment.Center,
        Child = new TextBlock
        {
            Text = label,
            FontSize = 11,
            Foreground = shell.Text(token),
            VerticalAlignment = VerticalAlignment.Center,
        },
    };

    /// <summary>The little light that says the engine heard from it.</summary>
    private static Border Dot(Shell shell, bool live) => new()
    {
        Width = 8,
        Height = 8,
        CornerRadius = new CornerRadius(4),
        Background = shell.Text(live ? "Ok" : "Faint"),
        VerticalAlignment = VerticalAlignment.Center,
    };

    private static string Text(JsonNode? node) => Auth.JsText(node);

    private static string Nonempty(string text) => text.Length > 0 ? text : PageKit.Dash;

    private static string Percent(JsonNode? node)
    {
        var value = PageKit.Number(node);
        return value is null ? PageKit.Dash : PageKit.Show(value, 1) + "%";
    }

    private static string Signed(JsonNode? node)
    {
        var value = PageKit.Number(node);
        return value is null ? PageKit.Dash : value.Value.ToString("+0.00;-0.00;0.00");
    }

    private static string Whole(JsonNode? node)
    {
        var value = PageKit.Number(node);
        return value is null ? "0" : PageKit.Show(value, 0);
    }

    private static string Decimal(JsonNode? node)
    {
        var value = PageKit.Number(node);
        return value is null ? PageKit.Dash : PageKit.Show(value, 2);
    }

    private static string? Tone(JsonNode? node)
    {
        var value = PageKit.Number(node);
        return value is null ? null : value >= 0 ? "Ok" : "Bad";
    }
}
