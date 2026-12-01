using Aurion.Desk.Ui;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Aurion.Desk.App;

/*
 * The frame the desk lives in: a nav rail, a top bar, and the stage
 * between them.
 *
 * This is the same three-part layout the web desk has - .nav, .top and
 * .stage - and it is built from the same numbers. The rail is --nav
 * wide, the bar is --top tall, and each surface wears the blur its CSS
 * counterpart wears:
 *
 *     .nav    blur(calc(var(--blur) * 20 / 18))                -> Glass20
 *     .top    blur(calc(var(--blur) * 18 / 18))                -> Glass18
 *     .card   blur(calc(var(--blur) * 18 / 18)) saturate(130%) -> Glass18Sat130
 *
 * Those three names are not decoration. tests/native-shell.test.js
 * reads this file, and fails if a recipe or a token it asks for is not
 * in the generated dictionaries - so a surface cannot acquire a blur
 * or a colour the stylesheet never agreed to.
 *
 * The nav labels come from lang/*.json through I18n, the same packs
 * the web desk uses. There is no English string literal here for the
 * same reason there is no colour literal: the product is used in three
 * languages and the window is not the place that decides what they say.
 */
public sealed class Shell
{
    private readonly string _theme;
    private readonly string _lang;

    /// <summary>The nav, in the order the web desk lists it.</summary>
    private static readonly string[] NavKeys =
    {
        "command", "markets", "intelligence", "strategies", "risk",
        "execution", "charts", "terminal", "history", "settings",
    };

    public Shell(string theme, string lang)
    {
        _theme = theme;
        _lang = lang;
    }

    /// <summary>Build the frame, with <paramref name="stage"/> in the middle.</summary>
    public Grid Build(UIElement stage)
    {
        var root = new Grid();
        root.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new GridLength(Theme.Metric(_theme, "Nav", 248)),
        });
        root.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new GridLength(1, GridUnitType.Star),
        });
        root.RowDefinitions.Add(new RowDefinition
        {
            Height = new GridLength(Theme.Metric(_theme, "Top", 64)),
        });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var rail = Nav();
        Grid.SetColumn(rail, 0);
        Grid.SetRow(rail, 0);
        Grid.SetRowSpan(rail, 2);
        root.Children.Add(rail);

        var bar = TopBar();
        Grid.SetColumn(bar, 1);
        Grid.SetRow(bar, 0);
        root.Children.Add(bar);

        var stageHost = new Border
        {
            Padding = new Thickness(16),
            Child = stage,
        };
        Grid.SetColumn(stageHost, 1);
        Grid.SetRow(stageHost, 1);
        root.Children.Add(stageHost);

        return root;
    }

    /* ---- the rail ------------------------------------------------------ */

    private Border Nav()
    {
        var items = new StackPanel { Spacing = 4, Padding = new Thickness(10, 16, 10, 16) };
        items.Children.Add(Brand());
        foreach (var key in NavKeys) items.Children.Add(NavButton(key));

        var rail = new Border
        {
            BorderThickness = new Thickness(0, 0, 1, 0),
            BorderBrush = Colour("Line"),
            Child = new ScrollViewer
            {
                Content = items,
                /* Vertical only. The web rail says the same thing, and
                   for the same reason: a button with a horizontal
                   margin used to push the rail's content past its own
                   width and hand it a sideways scrollbar. */
                HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            },
        };
        Frost(rail, "Glass20");
        return rail;
    }

    private StackPanel Brand() => new()
    {
        Padding = new Thickness(4, 2, 4, 16),
        Spacing = 3,
        Children =
        {
            new TextBlock
            {
                Text = "AURION",
                FontSize = 15,
                FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                CharacterSpacing = 140,
                Foreground = Colour("Ink"),
            },
            new TextBlock
            {
                Text = Say("brand.tagline"),
                FontSize = 11,
                Foreground = Colour("Faint"),
                TextTrimming = TextTrimming.CharacterEllipsis,
            },
        },
    };

    private Button NavButton(string key) => new()
    {
        Content = new TextBlock { Text = Say("nav." + key) },
        HorizontalAlignment = HorizontalAlignment.Stretch,
        HorizontalContentAlignment = HorizontalAlignment.Left,
        MinHeight = 44,
        Padding = new Thickness(10, 8, 10, 8),
        CornerRadius = new CornerRadius(14),
        Background = new SolidColorBrush(Microsoft.UI.Colors.Transparent),
        BorderThickness = new Thickness(0),
        Foreground = Colour("Muted"),
    };

    /* ---- the bar ------------------------------------------------------- */

    private Border TopBar()
    {
        var row = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            Padding = new Thickness(18, 10, 18, 10),
            VerticalAlignment = VerticalAlignment.Center,
        };
        row.Children.Add(new TextBlock
        {
            Text = Say("nav.command"),
            FontSize = 17,
            Foreground = Colour("Ink"),
            VerticalAlignment = VerticalAlignment.Center,
        });
        row.Children.Add(Chip("Engine", "Bad", _engineChip));
        row.Children.Add(Chip("MT5", "Bad", new TextBlock()));
        row.Children.Add(Chip("EA", "Muted", new TextBlock()));

        var bar = new Border
        {
            BorderThickness = new Thickness(0, 0, 0, 1),
            BorderBrush = Colour("Line"),
            Child = row,
        };
        Frost(bar, "Glass18");
        return bar;
    }

    /// <summary>
    /// A status chip. Down until something says otherwise - the web
    /// desk starts every one of these at "down" too, because a chip
    /// that starts green is a lie for however long it takes the first
    /// answer to arrive.
    /// </summary>
    private readonly TextBlock _engineChip = new();

    /// <summary>
    /// The engine light, from the desk's own three states.
    ///
    /// Busy gets its own colour rather than being rounded to either
    /// end: an engine saving candles is neither dead nor idle, and the
    /// trader watching this chip is entitled to the difference.
    /// </summary>
    public void SetEngineState(string state)
    {
        _engineChip.Foreground = Colour(state switch
        {
            "online" => "Ok",
            "busy" => "Gold",
            _ => "Bad",
        });
    }

    /// <summary>A theme colour, for a view that needs one of its own.</summary>
    public SolidColorBrush Text(string token) => Colour(token);

    private Border Chip(string label, string token, TextBlock text) => new()
    {
        CornerRadius = new CornerRadius(999),
        Padding = new Thickness(10, 4, 10, 4),
        BorderThickness = new Thickness(1),
        BorderBrush = Colour("Line"),
        VerticalAlignment = VerticalAlignment.Center,
        Child = Label(text, label, token),
    };

    private TextBlock Label(TextBlock text, string label, string token)
    {
        text.Text = label;
        text.FontSize = 11;
        text.Foreground = Colour(token);
        return text;
    }

    /* ---- the one card the stage starts with ---------------------------- */

    /// <summary>A card, wearing the recipe .card wears.</summary>
    public Border Card(UIElement content)
    {
        var card = new Border
        {
            CornerRadius = new CornerRadius(Theme.Metric(_theme, "R", 18)),
            BorderThickness = new Thickness(1),
            BorderBrush = Colour("Line"),
            Padding = new Thickness(16, 16, 16, 14),
            Child = content,
        };
        Frost(card, "Glass18Sat130");
        return card;
    }

    /* ---- helpers -------------------------------------------------------- */

    /// <summary>
    /// Glass goes on once the element has a size: a sprite visual
    /// sized zero is invisible however good the brush behind it is.
    /// </summary>
    private void Frost(FrameworkElement element, string recipe) =>
        element.Loaded += (_, _) => GlassLayer.Attach(element, recipe, _theme);

    private SolidColorBrush Colour(string token) =>
        new(Glass.ToColor(Theme.Colour(_theme, token)));

    private string Say(string dotted) => I18n.T(_lang, dotted);
}
