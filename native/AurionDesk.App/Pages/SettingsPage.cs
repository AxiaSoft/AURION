using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace Aurion.Desk.App;

/*
 * Settings - what this desk is currently configured as.
 *
 * Read-only, and deliberately so at this stage. Every control on the
 * web settings page writes something that outlives the window: the
 * broker link, the interface language, the terminal path. A native
 * control that writes one of those through a path the web desk does
 * not share is how two halves of one product start disagreeing about
 * the same account.
 *
 * The broker link is the part worth having now, because it is the
 * answer to the question this page is usually opened for: is the
 * terminal connected, to which account, and may it trade. The last
 * of those is its own line - a connected terminal on an investor
 * password looks identical to a trading one until an order is
 * refused.
 */
public sealed class SettingsPage : SnapshotPage
{
    private readonly string _lang;
    private readonly string _theme;

    private readonly TextBlock _route = new();
    private readonly TextBlock _account = new();
    private readonly TextBlock _server = new();
    private readonly TextBlock _company = new();
    private readonly TextBlock _leverage = new();
    private readonly TextBlock _trading = new();

    public SettingsPage(Shell shell, PageKit kit, DeskClient desk, Session session,
        string lang, string theme)
        : base(shell, kit, desk, session)
    {
        _lang = lang;
        _theme = theme;
    }

    public override string TitleKey => "nav.settings";

    protected override TimeSpan Every => TimeSpan.FromSeconds(10);

    protected override void Compose(StackPanel body)
    {
        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("settings.link_title"),
                Kit.Line("settings.link_route", _route),
                Kit.Line("settings.link_account", _account),
                Kit.Line("settings.link_server", _server),
                Kit.Line("settings.link_company", _company),
                Kit.Line("settings.link_leverage", _leverage),
                Kit.Line("settings.link_trading", _trading),
            },
        }));

        body.Children.Add(Shell.Card(new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("settings.personal"),
                Kit.Line("settings.language", Value(_lang)),
                Kit.Line("settings.theme", Value(Kit.Say(
                    _theme == Theme.Light ? "settings.theme_light" : "settings.theme_dark"))),
                /* The glass is on, and on this window it is not a
                   preference: the whole surface is composed against
                   the system backdrop. The line is here so the page
                   does not silently omit a setting the web desk has. */
                Kit.Line("settings.liquid_glass", Value(Kit.Say("about.on"))),
                Kit.Note("settings.liquid_glass_hint"),
            },
        }));
    }

    private static TextBlock Value(string text) => new() { Text = text };

    protected override void Paint(JsonNode? data)
    {
        var link = data?["mt5"]?["link"];
        var account = data?["mt5"]?["account"];

        var route = Auth.JsText(link?["route"]);
        _route.Text = Kit.Say(route switch
        {
            "direct" => "settings.link_direct",
            "expert" or "bridge" => "settings.link_expert",
            _ => "settings.link_none",
        });

        _account.Text = PageKit.Text(link?["login"] ?? account?["login"]);
        _server.Text = PageKit.Text(link?["server"] ?? account?["server"]);
        _company.Text = PageKit.Text(link?["company"] ?? account?["company"]);
        _leverage.Text = PageKit.Text(link?["leverage"] ?? account?["leverage"]);

        /* Three states, not two. "Cannot trade" and "not connected"
           are different problems with different fixes, and a desk
           that collapses them sends the trader to the wrong one. */
        var connected = route.Length > 0 && route != "none";
        var allowed = Auth.Truthy(link?["trade_allowed"] ?? account?["trade_allowed"]);
        _trading.Text = Kit.Say(!connected
            ? "settings.link_offline"
            : allowed ? "settings.link_can_trade" : "settings.link_read_only");
        _trading.Foreground = Kit.Colour(connected && allowed ? "Ok" : "Gold");
    }
}
