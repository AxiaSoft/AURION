using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Aurion.Desk.App;

/*
 * The pieces every page is made of.
 *
 * Eight views that each invent their own heading, their own table and
 * their own idea of what a missing number looks like will drift apart
 * within a week, and the drift is invisible in a diff. So the shapes
 * live here once: a heading, a label/value line, a table row, and the
 * two formatters.
 *
 * The formatters matter more than they look. A price that was never
 * sent and a price of nought are opposite facts, and the web desk
 * prints an em dash for the first for exactly that reason; a page
 * that quietly prints 0.00 instead is telling a trader the spread is
 * free, or the loss is nothing.
 */
public sealed class PageKit
{
    private readonly Shell _shell;
    private readonly string _lang;

    public PageKit(Shell shell, string lang)
    {
        _shell = shell;
        _lang = lang;
    }

    /// <summary>The desk's word for a thing, in the user's language.</summary>
    public string Say(string dotted) => I18n.T(_lang, dotted);

    /// <summary>The window's frame, for the things that need its brushes.</summary>
    public Shell Shell => _shell;

    /// <summary>The language the desk is being read in right now.</summary>
    public string Lang => _lang;

    /// <summary>Is that language written in a Latin script.</summary>
    public bool Latin => !_lang.StartsWith("fa", StringComparison.Ordinal)
        && !_lang.StartsWith("ar", StringComparison.Ordinal);

    /// <summary>
    /// The desk's word for a thing with its blanks filled in.
    ///
    /// The language packs carry sentences like "{n} open of {cap}"
    /// because the word order differs per language; a page that
    /// builds the same sentence by concatenation produces English
    /// grammar in Persian words.
    /// </summary>
    public string Fill(string dotted, params (string Name, string Value)[] vars) =>
        I18n.T(_lang, dotted,
            Array.ConvertAll(vars, v => new KeyValuePair<string, string>(v.Name, v.Value)));

    /// <summary>
    /// Whether the packs actually define a key.
    ///
    /// I18n.T answers a missing key with the key itself, which is
    /// the right thing for a label - a dotted name on screen is a
    /// visible bug - but the wrong thing where the desk has to
    /// choose between its own wording and the engine's. The
    /// blocker list is exactly that: translated where a translation
    /// exists, and the engine's own English where it does not,
    /// because a wrong explanation is worse than a foreign one.
    /// </summary>
    public bool Known(string dotted) => I18n.T(_lang, dotted) != dotted;

    public SolidColorBrush Colour(string token) => _shell.Text(token);

    /// <summary>A card's heading: small, spaced, quiet.</summary>
    public TextBlock Heading(string key) => new()
    {
        Text = Say(key),
        FontSize = 13,
        CharacterSpacing = 40,
        Foreground = Colour("Muted"),
    };

    /// <summary>Body text, for a sentence the desk already owns.</summary>
    public TextBlock Note(string key) => new()
    {
        Text = Say(key),
        TextWrapping = TextWrapping.Wrap,
        Foreground = Colour("Muted"),
    };

    /// <summary>A figure with its label above it, as the desk's metrics read.</summary>
    public StackPanel Metric(string key, TextBlock value)
    {
        value.FontSize = 20;
        value.Foreground = Colour("Ink");
        value.FontFamily = Mono;
        return new StackPanel
        {
            Spacing = 4,
            Children =
            {
                new TextBlock { Text = Say(key), FontSize = 11, Foreground = Colour("Faint") },
                value,
            },
        };
    }

    /// <summary>A label on the left, a value on the right.</summary>
    public Grid Line(string key, TextBlock value)
    {
        value.Foreground = Colour("Ink");
        value.FontFamily = Mono;
        value.HorizontalAlignment = HorizontalAlignment.Right;

        var row = new Grid { Padding = new Thickness(0, 5, 0, 5) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var label = new TextBlock { Text = Say(key), FontSize = 12, Foreground = Colour("Muted") };
        Grid.SetColumn(label, 0);
        Grid.SetColumn(value, 1);
        row.Children.Add(label);
        row.Children.Add(value);
        return row;
    }

    /// <summary>
    /// The same line, but with a control on the right instead of a
    /// figure - a picker, a switch, a box.
    ///
    /// Shares the label's shape with the reading version on
    /// purpose: a settings page where the editable rows are laid
    /// out differently from the read-only ones looks like two
    /// pages that were merged.
    /// </summary>
    public Grid Line(string key, FrameworkElement value)
    {
        value.HorizontalAlignment = HorizontalAlignment.Right;

        var row = new Grid { Padding = new Thickness(0, 5, 0, 5) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var label = new TextBlock
        {
            Text = Say(key),
            FontSize = 12,
            Foreground = Colour("Muted"),
            VerticalAlignment = VerticalAlignment.Center,
        };
        Grid.SetColumn(label, 0);
        Grid.SetColumn(value, 1);
        row.Children.Add(label);
        row.Children.Add(value);
        return row;
    }

    /// <summary>A table row of equal columns.</summary>
    public Grid Row(IReadOnlyList<string> cells, string token)
    {
        var row = new Grid { Padding = new Thickness(0, 6, 0, 6) };
        for (var i = 0; i < cells.Count; i++)
        {
            row.ColumnDefinitions.Add(new ColumnDefinition
            {
                /* The first column carries a symbol or a ticket and
                   needs the room; the rest are numbers of a known
                   width. */
                Width = new GridLength(i == 0 ? 2 : 1, GridUnitType.Star),
            });

            var cell = new TextBlock
            {
                Text = cells[i],
                FontSize = 12,
                Foreground = Colour(token),
                FontFamily = Mono,
                TextTrimming = TextTrimming.CharacterEllipsis,
            };
            Grid.SetColumn(cell, i);
            row.Children.Add(cell);
        }

        return row;
    }

    /// <summary>A header row, from i18n keys.</summary>
    public Grid Head(params string[] keys) =>
        Row(keys.Select(Say).ToArray(), "Faint");

    /// <summary>
    /// Prices line up or they cannot be compared down a column, and a
    /// proportional font puts a 1 and a 7 in different places. The
    /// web desk's tables are .mono for the same reason.
    /// </summary>
    public static FontFamily Mono { get; } = Typeface.Mono;

    /* ---- reading what the desk sent ------------------------------------ */

    public static double? Number(JsonNode? node)
    {
        if (node is null) return null;
        try { return node.GetValue<double>(); }
        catch { }

        /* The engine sends some figures as strings - a decimal that
           came off MetaTrader as text stays text all the way here -
           and refusing to parse them would blank a real number. */
        return double.TryParse(Auth.JsText(node), out var parsed) ? parsed : null;
    }

    /// <summary>A number, or the dash. Never a stand-in zero.</summary>
    public static string Show(double? value, int digits = 2) =>
        value is null ? Dash : value.Value.ToString("N" + digits);

    /// <summary>Text, or the dash.</summary>
    public static string Text(JsonNode? node)
    {
        var text = Auth.JsText(node);
        return text.Length > 0 ? text : Dash;
    }

    public const string Dash = "\u2014";

    /// <summary>
    /// One field of a node that may not be an object at all.
    ///
    /// The engine answers some routes with an object under "data"
    /// and others with a bare list, and asking a list for a named
    /// field is not a missing value in System.Text.Json - it throws.
    /// A desk reading a log should show an empty log, not stop.
    /// </summary>
    public static JsonNode? Field(JsonNode? node, string name) =>
        node is JsonObject row && row.TryGetPropertyValue(name, out var found) ? found : null;

    /// <summary>The rows of an array the engine may not have sent at all.</summary>
    public static JsonArray Rows(JsonNode? node) => node as JsonArray ?? new JsonArray();
}
