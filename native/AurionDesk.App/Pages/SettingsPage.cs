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

    /* The MT5 ticket, the update panel and the places they report
       into. The web settings page carries both and the window
       carried neither: a desk that can see the terminal but not
       attach to it leaves the trader to do it from somewhere else. */
    private readonly TextBox _login = new();
    private readonly PasswordBox _password = new();
    private readonly TextBox _mt5Server = new();
    private readonly TextBox _path = new();
    private readonly Button _connect = new();
    private readonly Button _disconnect = new();
    private readonly TextBlock _linkSaid = new();

    /* Telegram: the status bot, which the web settings page carries
       and this window did not. It cannot trade - it reports, and it
       takes the three switches the dashboard exposes. */
    private readonly TextBox _token = new();
    private readonly CheckBox _botOn = new();
    private readonly CheckBox _onOpen = new();
    private readonly CheckBox _onClose = new();
    private readonly Button _saveBot = new();
    private readonly Button _pair = new();
    private readonly Button _testBot = new();
    private readonly TextBlock _botSaid = new();
    private readonly TextBlock _botState = new();

    /* The prop desk's own card. The web settings page opens on it
       and the window had nothing: a trader running under a funded
       account's rules could not see, from the native desk, whether
       those rules were armed, how close today had come to the daily
       loss, or why trading had locked. */
    private readonly TextBlock _propState = new();
    private readonly TextBlock _propProfile = new();
    private readonly TextBlock _propDaily = new();
    private readonly TextBlock _propDown = new();
    private readonly TextBlock _propWhy = new();
    private readonly TextBlock _propSaid = new();
    private readonly Button _propOn = new();
    private readonly Button _propUnlock = new();

    /* The prop profile itself, editable, as on the web page: a
       preset to start from and every limit behind it. A desk that
       could show the rules but not change them sent the trader to
       the browser for the one thing this card exists for. */
    private readonly ComboBox _preset = new();
    private readonly Dictionary<string, TextBox> _limits = new(StringComparer.Ordinal);
    private readonly Dictionary<string, CheckBox> _flags = new(StringComparer.Ordinal);
    private readonly TextBox _hoursFrom = new();
    private readonly TextBox _hoursTo = new();
    private readonly TextBox _symbols = new();
    private readonly Button _applyPreset = new();
    private readonly Button _saveProp = new();
    private bool _propRead;

    /* The host section: the desk's own time zone, the restart, and
       the factory reset. The web settings page ends on these three
       and the window ended on the update card - a trader who needed
       to restart the stack or change the zone the desk reports
       trades in had to leave the native desk to do it. */
    /* Personal: the name this desk calls the trader, and the
       account facts beside it. The web settings page has carried
       them since there were accounts at all. */
    private readonly TextBox _name = new();
    private readonly Button _saveName = new();
    private readonly TextBlock _who = new();
    private readonly TextBlock _member = new();
    private readonly TextBlock _nameSaid = new();
    private bool _nameRead;

    private readonly ComboBox _zone = new();
    private readonly TextBlock _zoneNow = new();
    private readonly Button _restart = new();
    private readonly TextBox _factoryWord = new();
    private readonly Button _factory = new();
    private readonly TextBlock _hostSaid = new();
    private bool _zoneRead;

    private readonly TextBlock _build = new();
    private readonly TextBlock _lastCheck = new();
    private readonly TextBlock _updateSaid = new();
    private readonly Button _check = new();

    /* The section rail, as on the web page.
     *
     * Eight sections in one scroll was how this page grew: the
     * broker link at the top, the factory reset nine cards below
     * it, and no way to get from one to the other except the wheel.
     * The web desk answers that with a rail down the left and one
     * section on screen at a time, and the trader who knows where
     * "Telegram" is on the browser should find it in the same place
     * here. */
    /* Appearance and sound, both written to the desk's own
       preferences rather than to the engine: they describe this
       machine, not the account. */
    private readonly ComboBox _langPick = new();
    private readonly ComboBox _themePick = new();
    private readonly TextBlock _lookSaid = new();
    private readonly Slider _volume = new();
    private readonly TextBlock _volumeNow = new();
    private readonly CheckBox _windows = new();
    private readonly ComboBox _perf = new();
    private readonly CheckBox _intro = new();

    /// <summary>Raised when a theme or language is picked here rather than from the header.</summary>
    public event Action<string>? ThemeWanted;

    public event Action<string>? LanguageWanted;

    private readonly StackPanel _sectionRail = new();
    private readonly Grid _sections = new();
    private readonly Dictionary<string, Button> _tabs = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Microsoft.UI.Xaml.FrameworkElement> _panels = new(StringComparer.Ordinal);
    private string _tab = "robot";

    protected override void Compose(StackPanel body)
    {
        var split = new Grid();
        split.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new Microsoft.UI.Xaml.GridLength(216),
        });
        split.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new Microsoft.UI.Xaml.GridLength(1, Microsoft.UI.Xaml.GridUnitType.Star),
        });

        _sectionRail.Spacing = 2;
        _sectionRail.Margin = new Microsoft.UI.Xaml.Thickness(0, 0, 12, 0);
        Grid.SetColumn(_sectionRail, 0);
        split.Children.Add(_sectionRail);
        Grid.SetColumn(_sections, 1);
        split.Children.Add(_sections);

        /* In the web page's order, each with the glyph the web rail
           gives it. The MetaTrader section is not translated - it is
           a product name, and a translated one would be a different
           product. */
        Group("rail.trading");
        Section("robot", Kit.Say("settings.sec_robot"), "\uE945", Risk(), "rail.robot_hint");
        Section("mt5", "MetaTrader 5", "\uE756", Link(), "rail.prop_hint");
        Section("terminal", Kit.Say("settings.connect"), "\uE70F", Terminal(), "rail.mt5_hint");
        Group("rail.personalize");
        Section("personal", Kit.Say("settings.personal"), "\uE77B", Personal(), "rail.personal_hint");
        Section("look", Kit.Say("settings.theme"), "\uE790", Look(), "rail.personal_hint");
        Section("sound", Kit.Say("notify.title"), "\uE767", Sound(), "rail.notify_hint");
        Section("telegram", Kit.Say("telegram.title"), "\uE8BD", Telegram(), "rail.telegram_hint");
        Group("rail.system");
        Section("update", Kit.Say("upd.title"), "\uE895", Updates(), "rail.update_hint");
        Section("system", Kit.Say("host.system"), "\uE713", Host(), "rail.system_hint");

        Open(_tab);
        body.Children.Add(split);
    }

    /// <summary>One section: a rail button, and the card it shows.</summary>
    /// <summary>
    /// A heading over a run of rail entries.
    ///
    /// The web rail groups its nine sections into trading,
    /// personalising and system, which is the difference between a
    /// list a reader scans and one they search. Not a button, and
    /// not reachable by tab: it names the entries under it.
    /// </summary>
    private void Group(string key)
    {
        _sectionRail.Children.Add(new TextBlock
        {
            Text = Kit.Say(key),
            FontSize = 11,
            Foreground = Kit.Colour("Muted"),
            Margin = new Microsoft.UI.Xaml.Thickness(10, 10, 0, 2),
        });
    }

    private void Section(string id, string label, string glyph, StackPanel content, string hintKey)
    {
        var button = new Button
        {
            Content = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                Spacing = 10,
                Children =
                {
                    new FontIcon { Glyph = glyph, FontSize = 14, FontFamily = Aurion.Desk.App.Shell.Symbols },
                    new StackPanel
                    {
                        VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
                        Children =
                        {
                            new TextBlock
                            {
                                Text = label,
                                TextTrimming = Microsoft.UI.Xaml.TextTrimming.CharacterEllipsis,
                            },
                            /* One line on what is inside, as the web
                               rail carries: a section called "System"
                               could hold anything. */
                            new TextBlock
                            {
                                Text = Kit.Say(hintKey),
                                FontSize = 11,
                                Foreground = Kit.Colour("Muted"),
                                TextTrimming = Microsoft.UI.Xaml.TextTrimming.CharacterEllipsis,
                            },
                        },
                    },
                },
            },
            HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Stretch,
            HorizontalContentAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Left,
            MinHeight = 40,
            Padding = new Microsoft.UI.Xaml.Thickness(10, 6, 10, 6),
            CornerRadius = new Microsoft.UI.Xaml.CornerRadius(12),
            BorderThickness = new Microsoft.UI.Xaml.Thickness(0),
        };
        button.Click += (_, _) => Program.Guarded(() => Open(id));

        var card = Shell.Card(content);
        card.Visibility = Microsoft.UI.Xaml.Visibility.Collapsed;

        _tabs[id] = button;
        _panels[id] = card;
        _sectionRail.Children.Add(button);
        _sections.Children.Add(card);
    }

    /// <summary>
    /// Show one section. Every panel is built once and hidden, not
    /// built on demand: the boxes hold what the trader typed, and a
    /// section rebuilt on each visit is a section that forgets a
    /// half-finished token every time they check something else.
    /// </summary>
    private void Open(string id)
    {
        _tab = id;
        foreach (var (key, button) in _tabs)
        {
            var on = key == id;
            /* Transparent, not a theme token: there is no "clear"
               colour in the palette and inventing one here would be
               a colour nobody can re-theme. */
            button.Background = on
                ? Kit.Colour("Glass2")
                : new Microsoft.UI.Xaml.Media.SolidColorBrush(Microsoft.UI.Colors.Transparent);
            button.Foreground = Kit.Colour(on ? "Ink" : "Muted");
            button.FontWeight = on
                ? Microsoft.UI.Text.FontWeights.SemiBold
                : Microsoft.UI.Text.FontWeights.Normal;
        }

        foreach (var (key, panel) in _panels)
        {
            panel.Visibility = key == id
                ? Microsoft.UI.Xaml.Visibility.Visible
                : Microsoft.UI.Xaml.Visibility.Collapsed;
        }
    }

    /// <summary>The broker link, read-only: what is attached right now.</summary>
    private StackPanel Link() => new()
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
    };

    /// <summary>Language, theme, and the glass.</summary>
    private StackPanel Look()
    {
        /* Changed here, not only from the header. The header's two
           buttons cycle; a trader who wants Persian and a light
           desk should be able to say so once, in the place the
           browser says it. Both write through the same Prefs file
           the window reads at startup, so the choice survives a
           restart - which the header toggles alone never did. */
        _langPick.MinWidth = 180;
        foreach (var (code, label) in new[] { ("en", "English"), ("fa", "فارسی"), ("ar", "العربية") })
        {
            _langPick.Items.Add(new ComboBoxItem { Content = label, Tag = code });
            if (code == _lang) _langPick.SelectedIndex = _langPick.Items.Count - 1;
        }

        _langPick.SelectionChanged += (_, _) =>
        {
            var code = (_langPick.SelectedItem as ComboBoxItem)?.Tag as string ?? "en";
            if (code == _lang) return;
            Prefs.Set("lang", code);
            /* Applied now, not at the next start. Every label on
               the desk is resolved when a page is composed, so the
               only honest way to change the language is to compose
               the window again - which is what the header's own
               button has always done. */
            LanguageWanted?.Invoke(code);
        };

        _themePick.MinWidth = 180;
        _themePick.Items.Add(new ComboBoxItem { Content = Kit.Say("settings.theme_dark"), Tag = Theme.Dark });
        _themePick.Items.Add(new ComboBoxItem { Content = Kit.Say("settings.theme_light"), Tag = Theme.Light });
        /* And the third choice the web desk offers: follow
           Windows. It is stored as its own value rather than
           resolved here, or a desk set to follow would stop
           following the moment the machine changed. */
        _themePick.Items.Add(new ComboBoxItem { Content = Kit.Say("settings.theme_auto"), Tag = AurionApp.Auto });
        var kept = Prefs.Text("theme", Theme.Dark);
        _themePick.SelectedIndex = kept == AurionApp.Auto ? 2 : kept == Theme.Light ? 1 : 0;
        _themePick.SelectionChanged += (_, _) =>
        {
            var pick = (_themePick.SelectedItem as ComboBoxItem)?.Tag as string ?? Theme.Dark;
            if (pick == _theme) return;
            Prefs.Set("theme", pick);
            /* The window is rebuilt from the top for a theme, the
               same way the header's button does it - every brush on
               every page is resolved once, at compose time. */
            ThemeWanted?.Invoke(pick);
        };

        _perf.MinWidth = 180;
        foreach (var (tier, key) in new[]
                 {
                     ("auto", "settings.perf_auto"),
                     ("rich", "settings.perf_rich"),
                     ("fast", "settings.perf_fast"),
                 })
        {
            _perf.Items.Add(new ComboBoxItem { Content = Kit.Say(key), Tag = tier });
            if (tier == Prefs.Text("perf", "auto")) _perf.SelectedIndex = _perf.Items.Count - 1;
        }

        _perf.SelectionChanged += (_, _) =>
        {
            var tier = (_perf.SelectedItem as ComboBoxItem)?.Tag as string ?? "auto";
            Prefs.Set("perf", tier);
            /* What it means right now, not only what was chosen:
               "Automatic" tells the trader nothing about whether
               this machine is actually getting the blur. */
            Said(_lookSaid, tier == "fast" ? "settings.perf_now_fast" : "settings.perf_now_rich", "Muted");
        };

        _intro.Content = Kit.Say("settings.intro_video");
        _intro.IsChecked = Prefs.Flag("intro_video", true);
        _intro.Checked += (_, _) =>
        {
            Prefs.Set("intro_video", true);
            Said(_lookSaid, "settings.intro_video_on", "Muted");
        };
        _intro.Unchecked += (_, _) =>
        {
            Prefs.Set("intro_video", false);
            Said(_lookSaid, "settings.intro_video_off", "Muted");
        };

        _lookSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _lookSaid.Foreground = Kit.Colour("Muted");

        return new StackPanel
        {
            Spacing = 6,
            Children =
            {
                Kit.Heading("themes.title"),
                Kit.Note("themes.hint"),
                Gallery(),
                Kit.Note("themes.recommended"),
                Kit.Heading("settings.theme"),
                Kit.Line("settings.language", _langPick),
                Kit.Line("settings.theme", _themePick),
                Kit.Note("settings.language_hint"),
                _lookSaid,
            /* The glass is on, and on this window it is not a
               preference: the whole surface is composed against the
               system backdrop. The line is here so the page does not
               silently omit a setting the web desk has. */
                Kit.Heading("settings.accent"),
                Kit.Note("settings.accent_hint"),
                Swatches(),
                Kit.Heading("settings.perf"),
                Kit.Note("settings.perf_hint"),
                _perf,
                Kit.Line("settings.intro_video", _intro),
                Kit.Note("settings.intro_video_hint"),
                Kit.Line("settings.liquid_glass", Value(Kit.Say("about.on"))),
                Kit.Note("settings.liquid_glass_hint"),
            },
        };
    }

    /// <summary>
    /// The twenty accents, as swatches rather than a list of names.
    ///
    /// "orchid" and "magenta" are not colours a trader can picture
    /// from the word, which is why the browser shows the colour
    /// itself; a drop-down of names here would be the one place the
    /// two desks disagree about what choosing a colour looks like.
    /// </summary>
    /// <summary>
    /// The theme gallery: the eleven materials the web desk offers.
    ///
    /// A theme here is what it is on the browser - a palette, six
    /// material numbers and the photograph the desk is read
    /// against - so choosing one rebuilds the window the same way
    /// light and dark do. The name and the sentence under it are
    /// the stylesheet's own, not invented for this window.
    /// </summary>
    private StackPanel Gallery()
    {
        var chosen = Prefs.Text("skin", Theme.DefaultSkin);
        var list = new StackPanel { Spacing = 6 };

        foreach (var skin in Theme.Skins)
        {
            var card = new StackPanel
            {
                Spacing = 2,
                Children =
                {
                    new TextBlock
                    {
                        Text = Kit.Say("themes." + skin.Id + "_name"),
                        FontSize = 14,
                        Foreground = Kit.Colour("Ink"),
                    },
                    new TextBlock
                    {
                        Text = Kit.Say("themes." + skin.Id + "_desc"),
                        FontSize = 12,
                        TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap,
                        Foreground = Kit.Colour("Muted"),
                    },
                },
            };

            var button = new Button
            {
                Content = card,
                Tag = skin.Id,
                HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Stretch,
                HorizontalContentAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Left,
                Padding = new Microsoft.UI.Xaml.Thickness(10),
                BorderBrush = Kit.Colour(skin.Id == chosen ? "Accent" : "Line"),
                BorderThickness = new Microsoft.UI.Xaml.Thickness(skin.Id == chosen ? 2 : 1),
            };

            button.Click += (_, _) => Program.Guarded(() =>
            {
                Prefs.Set("skin", skin.Id);
                /* The accent follows the theme, as it does on the
                   browser: each theme was designed around one, and
                   a trader who has not chosen their own gets the
                   one it was drawn with. */
                if (Prefs.Text("accent", "").Length == 0 && skin.Accent.Length > 0)
                {
                    Prefs.Set("accent", skin.Accent);
                }

                /* Rebuilt from the top, the same as light and dark:
                   every brush in the window is resolved once, when
                   the page is composed. */
                ThemeWanted?.Invoke(Prefs.Text("theme", Theme.Dark));
            });

            list.Children.Add(button);
        }

        return list;
    }

    private StackPanel Swatches()
    {
        var rows = new StackPanel { Spacing = 6 };
        StackPanel? line = null;

        for (var i = 0; i < Accents.All.Length; i++)
        {
            if (i % 10 == 0)
            {
                line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
                rows.Children.Add(line);
            }

            var (name, argb) = Accents.All[i];
            var chip = new Button
            {
                Width = 26,
                Height = 26,
                Padding = new Microsoft.UI.Xaml.Thickness(0),
                CornerRadius = new Microsoft.UI.Xaml.CornerRadius(13),
                Background = new Microsoft.UI.Xaml.Media.SolidColorBrush(
                    Windows.UI.Color.FromArgb(
                        (byte)(argb >> 24), (byte)(argb >> 16), (byte)(argb >> 8), (byte)argb)),
            };

            /* The name in the tooltip, because the swatch cannot
               say it and a trader describing a problem needs a word
               for the colour they picked. */
            ToolTipService.SetToolTip(chip, name);

            chip.Click += (_, _) =>
            {
                Prefs.Set("accent", name);
                /* Every brush is resolved at compose time, so the
                   only honest way to repaint in a new accent is to
                   build the window again - the same path the theme
                   picker takes. */
                ThemeWanted?.Invoke(_theme);
            };

            line!.Children.Add(chip);
        }

        return rows;
    }

    /// <summary>
    /// Sound and notifications: how loud, what each event plays,
    /// and whether Windows is told as well.
    ///
    /// These belong to the person at this machine, not to the
    /// account, so they are kept in the desk's own preferences file
    /// exactly as the browser keeps them in localStorage. Two
    /// traders sharing a licence must not be able to mute each
    /// other.
    /// </summary>
    private StackPanel Sound()
    {
        _volume.Minimum = 0;
        _volume.Maximum = 100;
        _volume.StepFrequency = 1;
        _volume.MinWidth = 240;
        _volume.Value = Prefs.Figure("volume", 0.6) * 100;
        _volume.ValueChanged += (_, _) =>
        {
            var share = Math.Round(_volume.Value / 100.0, 2);
            _volumeNow.Text = share <= 0 ? Kit.Say("notify.muted") : ((int)_volume.Value) + "%";
            Prefs.Set("volume", share);
        };
        _volumeNow.Text = _volume.Value <= 0 ? Kit.Say("notify.muted") : ((int)_volume.Value) + "%";
        _volumeNow.FontFamily = PageKit.Mono;
        _volumeNow.MinWidth = 64;
        _volumeNow.VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center;

        _windows.Content = Kit.Say("notify.windows");
        _windows.IsChecked = Prefs.Flag("windows", true);
        _windows.Checked += (_, _) => Prefs.Set("windows", true);
        _windows.Unchecked += (_, _) => Prefs.Set("windows", false);

        var events = new StackPanel { Spacing = 6 };
        events.Children.Add(Kit.Heading("notify.events_title"));
        events.Children.Add(Kit.Note("notify.events_hint"));
        events.Children.Add(Slot("entry", "notify.entry", "chime"));
        events.Children.Add(Slot("profit", "notify.exit_profit", "rise"));
        events.Children.Add(Slot("loss", "notify.exit_loss", "fall"));
        events.Children.Add(Slot("notice", "notify.notice", "soft"));
        events.Children.Add(Kit.Note("notify.custom_note"));

        return new StackPanel
        {
            Spacing = 10,
            Children =
            {
                Kit.Heading("notify.title"),
                Kit.Note("settings.why_notify"),
                Kit.Note("notify.lead"),
                Kit.Heading("notify.master_title"),
                Kit.Note("notify.master_hint"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _volume, _volumeNow },
                },
                events,
                Kit.Heading("notify.delivery_title"),
                _windows,
                Kit.Note("notify.windows_hint"),
                Kit.Note("notify.status_note"),
            },
        };
    }

    /// <summary>
    /// One event, its sound, and a button that plays it.
    ///
    /// The preview is the point: a list of names - chime, rise,
    /// fall - tells a trader nothing about which one they will
    /// recognise across a room while looking at a chart.
    /// </summary>
    private StackPanel Slot(string slot, string labelKey, string fallback)
    {
        var pick = new ComboBox { MinWidth = 160 };
        var names = new (string Name, string Key)[]
        {
            ("none", "notify.snd_none"),
            ("chime", "notify.snd_chime"),
            ("ding", "notify.snd_ding"),
            ("rise", "notify.snd_rise"),
            ("fall", "notify.snd_fall"),
            ("alert", "notify.snd_alert"),
            ("soft", "notify.snd_soft"),
        };

        var chosen = Prefs.Sound(slot, fallback);
        foreach (var (name, key) in names)
        {
            pick.Items.Add(new ComboBoxItem { Content = Kit.Say(key), Tag = name });
            if (name == chosen) pick.SelectedIndex = pick.Items.Count - 1;
        }

        pick.SelectionChanged += (_, _) =>
            Prefs.Set("snd_" + slot, (pick.SelectedItem as ComboBoxItem)?.Tag as string ?? "none");

        var play = new Button { Content = Kit.Say("notify.preview") };
        play.Click += (_, _) => Program.Guarded(() =>
            Chime.Play((pick.SelectedItem as ComboBoxItem)?.Tag as string ?? "none",
                _volume.Value / 100.0));

        return new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Children =
            {
                new TextBlock
                {
                    Text = Kit.Say(labelKey),
                    MinWidth = 200,
                    Foreground = Kit.Colour("Muted"),
                    VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
                },
                pick,
                play,
            },
        };
    }

    /// <summary>
    /// Prop rules: armed or not, how much of today's allowance and
    /// of the drawdown is spent, and the way back if it has locked.
    /// </summary>
    private StackPanel Risk()
    {
        _propOn.Click += (_, _) => Program.Safely(TogglePropOn);
        _propUnlock.Content = Kit.Say("risk.unlock");
        _propUnlock.Click += (s, _) => Program.Safely(() => Unlock((Button)s));
        _propWhy.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _propWhy.Foreground = Kit.Colour("Gold");
        _propSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _propSaid.Foreground = Kit.Colour("Muted");

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("risk.title"),
                Kit.Note("settings.why_robot"),
                Kit.Note("settings.why_prop"),
                Kit.Line("about.state", _propState),
                Kit.Line("risk.profile", _propProfile),
                Kit.Line("risk.daily_loss", _propDaily),
                Kit.Line("risk.max_dd", _propDown),
                _propWhy,
                Rules(),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _propOn, _propUnlock },
                },
                _propSaid,
            },
        };
    }

    /// <summary>
    /// The profile behind the meters: the preset, every limit, the
    /// trading window and the switches.
    ///
    /// One Save for the lot. These are not independent settings -
    /// a daily loss limit and a risk-per-trade that contradict each
    /// other are a profile, not two mistakes - and the engine takes
    /// them as one profile too.
    /// </summary>
    private StackPanel Rules()
    {
        /* Each written out, not built from a prefix: a key composed
           at runtime is a key no tool can check, and the shell test
           says so. */
        var presets = new (string Id, string Key)[]
        {
            ("conservative", "risk.preset_conservative"),
            ("ftmo_challenge", "risk.preset_ftmo_challenge"),
            ("fundingpips", "risk.preset_fundingpips"),
            ("the5ers", "risk.preset_the5ers"),
            ("custom", "risk.preset_custom"),
        };
        foreach (var (id, key) in presets)
        {
            _preset.Items.Add(new ComboBoxItem { Content = Kit.Say(key), Tag = id });
        }

        _preset.MinWidth = 220;
        _applyPreset.Content = Kit.Say("risk.preset");
        _applyPreset.Click += (_, _) => Program.Safely(ApplyPreset);

        _hoursFrom.PlaceholderText = Kit.Say("risk.hours_start");
        _hoursTo.PlaceholderText = Kit.Say("risk.hours_end");
        _symbols.PlaceholderText = Kit.Say("risk.symbols_pick");
        _symbols.MinWidth = 280;
        foreach (var box in new[] { _hoursFrom, _hoursTo }) box.MinWidth = 90;

        _saveProp.Content = Kit.Say("risk.save");
        _saveProp.Click += (_, _) => Program.Safely(SaveProp);

        var limits = new StackPanel { Spacing = 6 };
        limits.Children.Add(Kit.Heading("risk.sec_limits"));
        limits.Children.Add(Limit("max_daily_loss_pct", "risk.daily_loss", "risk.u_pct_balance"));
        limits.Children.Add(Limit("max_drawdown_pct", "risk.max_dd", "risk.u_pct_balance"));
        limits.Children.Add(Limit("max_daily_profit_pct", "risk.daily_profit", "risk.u_pct_balance"));
        limits.Children.Add(Limit("profit_target_pct", "risk.profit_target", "risk.u_pct_balance"));
        limits.Children.Add(Limit("max_lot", "risk.max_lot", "risk.u_lots"));
        limits.Children.Add(Limit("max_lot_per_symbol", "risk.max_lot_symbol", "risk.u_lots"));
        limits.Children.Add(Limit("max_open_trades", "risk.max_trades", "risk.u_trades"));
        limits.Children.Add(Limit("max_positions_per_symbol", "risk.per_symbol", "risk.u_positions"));
        limits.Children.Add(Limit("max_trades_per_day", "risk.max_day_trades", "risk.u_per_day"));
        limits.Children.Add(Limit("max_risk_per_trade_pct", "risk.risk_pct", "risk.u_pct_equity"));

        var timing = new StackPanel { Spacing = 6 };
        timing.Children.Add(Kit.Heading("risk.sec_time"));
        timing.Children.Add(Limit("min_hold_minutes", "risk.min_hold", "risk.u_minutes"));
        timing.Children.Add(Limit("max_hold_hours", "risk.max_hold", "risk.u_hours"));
        timing.Children.Add(Limit("min_minutes_between_trades", "risk.gap", "risk.u_minutes"));
        timing.Children.Add(Limit("max_consecutive_losses", "risk.consec", "risk.u_trades"));
        timing.Children.Add(Limit("friday_close_utc_hour", "risk.friday", "risk.u_utc_hour"));
        timing.Children.Add(Limit("news_blackout_before", "risk.news_before", "risk.u_minutes"));
        timing.Children.Add(Limit("news_blackout_after", "risk.news_after", "risk.u_minutes"));
        timing.Children.Add(new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Children = { _hoursFrom, _hoursTo },
        });

        var filters = new StackPanel { Spacing = 6 };
        filters.Children.Add(Kit.Heading("risk.sec_filters"));
        filters.Children.Add(_symbols);
        filters.Children.Add(Kit.Note("risk.symbols_all_allowed"));
        filters.Children.Add(Flag("news_filter", "risk.news"));
        filters.Children.Add(Flag("allow_weekend", "risk.weekend"));
        filters.Children.Add(Flag("allow_hold_over_weekend", "risk.hold_weekend"));
        filters.Children.Add(Flag("hedging_allowed", "risk.hedge"));
        filters.Children.Add(Flag("throttle_entries", "risk.throttle"));

        return new StackPanel
        {
            Spacing = 10,
            Children =
            {
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _preset, _applyPreset },
                },
                Kit.Note("risk.preset_locked"),
                limits,
                timing,
                filters,
                _saveProp,
            },
        };
    }

    /// <summary>One numbered limit, with the unit it is counted in.</summary>
    /// <remarks>
    /// A grid, not a horizontal stack. In a stack the label took a
    /// fixed two hundred pixels and the box was measured against
    /// infinity, so a long label and a long number between them
    /// pushed the row out through the side of its card. Here the
    /// label takes what is left after the number and the unit, and
    /// wraps instead of pushing - which is what .field does in the
    /// browser.
    /// </remarks>
    private Grid Limit(string field, string labelKey, string unitKey)
    {
        var box = new TextBox { MinWidth = 90, MaxWidth = 140 };
        _limits[field] = box;

        var row = new Grid { ColumnSpacing = 8 };
        row.ColumnDefinitions.Add(new ColumnDefinition
        {
            Width = new Microsoft.UI.Xaml.GridLength(1, Microsoft.UI.Xaml.GridUnitType.Star),
        });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = Microsoft.UI.Xaml.GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = Microsoft.UI.Xaml.GridLength.Auto });

        var label = new TextBlock
        {
            Text = Kit.Say(labelKey),
            TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap,
            Foreground = Kit.Colour("Muted"),
            VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
        };
        var unit = new TextBlock
        {
            Text = Kit.Say(unitKey),
            Foreground = Kit.Colour("Faint"),
            FontSize = 11,
            VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center,
        };

        Grid.SetColumn(label, 0);
        Grid.SetColumn(box, 1);
        Grid.SetColumn(unit, 2);
        row.Children.Add(label);
        row.Children.Add(box);
        row.Children.Add(unit);
        return row;
    }

    private CheckBox Flag(string field, string labelKey)
    {
        var box = new CheckBox { Content = Kit.Say(labelKey) };
        _flags[field] = box;
        return box;
    }

    private async Task ApplyPreset()
    {
        var id = (_preset.SelectedItem as ComboBoxItem)?.Tag as string ?? "";
        if (id.Length == 0) return;

        _applyPreset.IsEnabled = false;
        try
        {
            var answer = await Desk.Post("api/prop",
                new JsonObject { ["profile"] = new JsonObject { ["id"] = id } });
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            /* Read the preset's own numbers back into the boxes:
               applying a preset and leaving the previous profile's
               figures on screen is the page showing rules that are
               no longer in force. */
            if (ok) _propRead = false;
            Said(_propSaid, ok ? "risk.preset_applied" : "errors.generic", ok ? "Ok" : "Bad");
        }
        finally
        {
            _applyPreset.IsEnabled = true;
        }
    }

    private async Task SaveProp()
    {
        var profile = new JsonObject { ["id"] = "custom" };
        foreach (var (field, box) in _limits) profile[field] = Figure(box.Text);
        foreach (var (field, box) in _flags) profile[field] = box.IsChecked == true;

        profile["trading_hours"] = new JsonObject
        {
            ["start"] = Clock(_hoursFrom.Text, "00:15"),
            ["end"] = Clock(_hoursTo.Text, "23:45"),
            /* Monday to Friday, as the web payload sends. The
               weekend is governed by its own switch above, not by
               silently dropping two days out of the week. */
            ["weekdays"] = new JsonArray(0, 1, 2, 3, 4),
        };
        profile["allowed_symbols"] = _symbols.Text.Trim();

        _saveProp.IsEnabled = false;
        try
        {
            var answer = await Desk.Post("api/prop", new JsonObject { ["profile"] = profile });
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            Said(_propSaid, ok ? "risk.save" : "errors.generic", ok ? "Ok" : "Bad");
        }
        finally
        {
            _saveProp.IsEnabled = true;
        }
    }

    /// <summary>
    /// A number from a box. Invariant, and never null: the engine
    /// reads a missing limit as "no limit", which is the one wrong
    /// answer a blank box must not produce.
    /// </summary>
    private static double Figure(string text) =>
        double.TryParse(text.Trim(), System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture, out var value) && value > 0
            ? value
            : 0;

    private static string Clock(string text, string fallback)
    {
        var raw = text.Trim();
        return raw.Length >= 4 && raw.Contains(':') ? raw : fallback;
    }

    /* What the button would do, which is the opposite of what is on
       now - and it is read from the painted state rather than kept
       in a field of its own, because two places remembering whether
       prop is armed is one place too many. */
    private bool _propArmed = true;

    private async Task TogglePropOn()
    {
        _propOn.IsEnabled = false;
        try
        {
            var answer = await Desk.Post("api/prop/enable",
                new JsonObject { ["enabled"] = !_propArmed });
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            Said(_propSaid, ok ? "risk.save" : "errors.generic", ok ? "Ok" : "Bad");
        }
        finally
        {
            _propOn.IsEnabled = true;
        }
    }

    private async Task Unlock(Button near)
    {
        /* Confirmed, because this is the guard that stopped the
           account breaching its rules: clearing it is a decision,
           not a click. */
        if (!await Ask.Confirm(near, Kit, "risk.unlock")) return;
        var answer = await Desk.Post("api/prop/unlock", new JsonObject());
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        Said(_propSaid, ok ? "risk.save" : "errors.generic", ok ? "Ok" : "Bad");
    }

    /// <summary>
    /// "4.10% of 5%" - the figure against the limit it is spending,
    /// because a percentage on its own says nothing about how close
    /// the account is to being cut off.
    /// </summary>
    private string Against(JsonNode? used, JsonNode? limit)
    {
        var now = Math.Abs(Auth.ToNumber(used));
        var cap = Math.Abs(Auth.ToNumber(limit));
        var pct = now.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture) + "%";
        if (cap <= 0) return pct + " " + Kit.Say("risk.no_limit");
        return pct + " " + Kit.Say("risk.of_limit") + " "
            + cap.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture) + "%";
    }

    private StackPanel Terminal()
    {
        _login.PlaceholderText = Kit.Say("settings.mt5_login");
        _password.PlaceholderText = Kit.Say("settings.mt5_password");
        _mt5Server.PlaceholderText = Kit.Say("settings.mt5_server");
        _path.PlaceholderText = Kit.Say("settings.mt5_path");
        foreach (var box in new Control[] { _login, _password, _mt5Server, _path })
        {
            box.MinWidth = 200;
        }

        _connect.Content = Kit.Say("settings.connect");
        _connect.Click += (_, _) => Program.Safely(Connect);
        _disconnect.Content = Kit.Say("settings.disconnect");
        _disconnect.Click += (s, _) => Program.Safely(() => Disconnect((Button)s));

        _linkSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _linkSaid.Foreground = Kit.Colour("Muted");

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("settings.why_mt5"),
                /* The password is never stored by this window and
                   never read back from the desk - it goes straight to
                   the route that signs the terminal in. The web desk
                   says the same thing in the same place. */
                Kit.Note("settings.mt5_password_hint"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _login, _password, _mt5Server },
                },
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _path, _connect, _disconnect },
                },
                Kit.Note("settings.password_note"),
                _linkSaid,
            },
        };
    }

    private async Task Connect()
    {
        var login = _login.Text.Trim();
        if (login.Length == 0)
        {
            Said(_linkSaid, "settings.mt5_login", "Gold");
            return;
        }

        _connect.IsEnabled = false;
        try
        {
            var body = new JsonObject
            {
                ["login"] = login,
                ["password"] = _password.Password,
                ["server"] = _mt5Server.Text.Trim(),
            };
            var path = _path.Text.Trim();
            if (path.Length > 0) body["path"] = path;

            var answer = await Desk.Post("api/mt5/connect", body);
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            /* Cleared whatever happened. A password left in a box on
               a desk that stays open all day is a password on a
               screen all day. */
            _password.Password = "";
            Said(_linkSaid, ok ? "status.mt5_live" : "errors.generic", ok ? "Ok" : "Bad");
        }
        finally
        {
            _connect.IsEnabled = true;
        }
    }

    private async Task Disconnect(Button near)
    {
        if (!await Ask.Confirm(near, Kit, "settings.disconnect")) return;
        var answer = await Desk.Post("api/mt5/disconnect", new JsonObject());
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        Said(_linkSaid, ok ? "status.mt5_down" : "errors.generic", ok ? "Muted" : "Bad");
    }

    private StackPanel Telegram()
    {
        _token.PlaceholderText = Kit.Say("telegram.token_ph");
        _token.MinWidth = 280;
        _botOn.Content = Kit.Say("telegram.enable");
        _onOpen.Content = Kit.Say("telegram.notify_open");
        _onClose.Content = Kit.Say("telegram.notify_close");

        _saveBot.Content = Kit.Say("telegram.save");
        _saveBot.Click += (_, _) => Program.Safely(SaveBot);
        _pair.Content = Kit.Say("telegram.pair_go");
        _pair.Click += (_, _) => Program.Safely(Pair);
        _testBot.Content = Kit.Say("telegram.test");
        _testBot.Click += (_, _) => Program.Safely(TestBot);

        _botSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _botSaid.Foreground = Kit.Colour("Muted");

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("telegram.title"),
                Kit.Note("settings.why_telegram"),
                Kit.Note("telegram.hint"),
                Kit.Line("about.state", _botState),
                _token,
                _botOn,
                _onOpen,
                _onClose,
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _saveBot, _pair, _testBot },
                },
                Kit.Note("telegram.pair_hint"),
                _botSaid,
            },
        };
    }

    private async Task SaveBot()
    {
        var token = _token.Text.Trim();
        if (token.Length == 0 && _botOn.IsChecked == true)
        {
            Said(_botSaid, "telegram.need_token", "Gold");
            return;
        }

        var body = new JsonObject
        {
            ["enabled"] = _botOn.IsChecked == true,
            ["notify_open"] = _onOpen.IsChecked == true,
            ["notify_close"] = _onClose.IsChecked == true,
        };
        /* An empty box does not erase a token that is already set.
           The desk returns the token masked, so sending back what
           was displayed would overwrite a working bot with a row of
           asterisks. */
        if (token.Length > 0 && !token.Contains('\u2022')) body["token"] = token;

        var answer = await Desk.Post("api/telegram", body);
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        Said(_botSaid, ok ? "telegram.saved" : "errors.generic", ok ? "Ok" : "Bad");
    }

    private async Task Pair()
    {
        var answer = await Desk.Post("api/telegram/pair", new JsonObject());
        var code = PageKit.Text(answer?["data"]?["code"]);
        if (code.Length == 0)
        {
            Said(_botSaid, "errors.generic", "Bad");
            return;
        }
        /* The code itself, not a sentence about it: it is six digits
           the trader has to type into a chat within minutes. */
        _botSaid.Text = code;
        _botSaid.Foreground = Kit.Colour("Gold");
    }

    private async Task TestBot()
    {
        var answer = await Desk.Post("api/telegram/test", new JsonObject());
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        Said(_botSaid, ok ? "telegram.saved" : "telegram.need_chat", ok ? "Ok" : "Gold");
    }

    /// <summary>
    /// The host: which clock the desk keeps, and the two buttons
    /// that restart or erase it.
    /// </summary>
    /* Named Host, not System: a member called System would hide the
       namespace of the same name for the whole class, and this file
       qualifies System.Globalization a few lines further down. */
    /// <summary>
    /// Who this desk belongs to, and the one thing about it the
    /// trader can change from here.
    /// </summary>
    private StackPanel Personal()
    {
        _name.PlaceholderText = Kit.Say("profile.name");
        _name.MinWidth = 240;
        _saveName.Content = Kit.Say("settings.save");
        _saveName.Click += (_, _) => Program.Safely(SaveName);
        _nameSaid.Foreground = Kit.Colour("Muted");
        _nameSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("settings.personal"),
                Kit.Note("settings.why_personal"),
                Kit.Line("profile.identity", _who),
                Kit.Line("profile.member", _member),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _name, _saveName },
                },
                _nameSaid,
            },
        };
    }

    private async Task SaveName()
    {
        _saveName.IsEnabled = false;
        try
        {
            var answer = await Desk.Post("api/profile",
                new JsonObject { ["display_name"] = _name.Text.Trim() });
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            Said(_nameSaid, ok ? "telegram.saved" : "errors.generic", ok ? "Ok" : "Bad");
        }
        finally
        {
            _saveName.IsEnabled = true;
        }
    }

    private StackPanel Host()
    {
        _zone.MinWidth = 240;
        _zone.SelectionChanged += (_, _) => Program.Safely(SaveZone);
        _zoneNow.Foreground = Kit.Colour("Muted");

        _restart.Content = Kit.Say("host.restart");
        _restart.Click += (s, _) => Program.Safely(() => Restart((Button)s));

        _factoryWord.PlaceholderText = Kit.Say("host.factory_type");
        _factoryWord.MinWidth = 220;
        _factory.Content = Kit.Say("host.factory_go");
        _factory.Click += (s, _) => Program.Safely(() => Factory((Button)s));

        _hostSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _hostSaid.Foreground = Kit.Colour("Muted");

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("host.system"),
                Kit.Note("settings.why_system"),
                Kit.Line("host.timezone", _zoneNow),
                _zone,
                Kit.Note("sys.tz_help"),
                Kit.Note("host.restart_hint"),
                _restart,
                Kit.Heading("host.factory"),
                Kit.Note("host.factory_hint"),
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 8,
                    Children = { _factoryWord, _factory },
                },
                _hostSaid,
            },
        };
    }

    private async Task SaveZone()
    {
        /* Filling the list counts as a selection change. Without
           this the first paint would post the zone back to the desk
           as though the trader had chosen it. */
        if (!_zoneRead || _zone.SelectedItem is not ComboBoxItem picked) return;
        var id = picked.Tag as string ?? "";
        if (id.Length == 0) return;

        var answer = await Desk.Post("api/timezone", new JsonObject { ["timezone"] = id });
        var ok = answer is not null && Auth.Truthy(answer["ok"]);
        Said(_hostSaid, ok ? "sys.tz_set" : "errors.generic", ok ? "Ok" : "Bad");
    }

    private async Task Restart(Button near)
    {
        if (!await Ask.Confirm(near, Kit, "host.restart_confirm")) return;
        Said(_hostSaid, "host.restarting", "Gold");
        await Desk.Post("api/host/restart", new JsonObject { ["full"] = true });
    }

    private async Task Factory(Button near)
    {
        /* Two gates, both of them the web desk's: the word typed in
           capitals, and then the dialog. This erases the access
           database, the history and the models, and a single
           mis-click must not be able to reach it. */
        if (_factoryWord.Text.Trim() != "FACTORY")
        {
            Said(_hostSaid, "host.factory_type", "Gold");
            return;
        }
        if (!await Ask.Confirm(near, Kit, "host.factory_confirm")) return;

        Said(_hostSaid, "host.factory_going", "Bad");
        _factoryWord.Text = "";
        await Desk.Post("api/host/factory-reset", new JsonObject { ["confirm"] = "FACTORY" });
    }

    private readonly CheckBox _autoUpdate = new();
    private readonly Button _repair = new();
    private readonly TextBlock _buildNo = new();

    private StackPanel Updates()
    {
        _check.Content = Kit.Say("upd.check");
        _check.Click += (_, _) => Program.Safely(Check);
        _updateSaid.TextWrapping = Microsoft.UI.Xaml.TextWrapping.Wrap;
        _updateSaid.Foreground = Kit.Colour("Muted");

        _autoUpdate.Content = Kit.Say("upd.auto");
        _autoUpdate.Checked += (_, _) => Program.Safely(() => AutoUpdate(true));
        _autoUpdate.Unchecked += (_, _) => Program.Safely(() => AutoUpdate(false));

        _repair.Content = Kit.Say("upd.repair_btn");
        _repair.Click += (s, _) => Program.Safely(() => Repair((Button)s));

        /* Read once, when the panel is built. Whether automatic
           checking is on is a setting, not a reading, and polling
           it would fight the switch under the trader's finger. */
        Program.Safely(ReadUpdateSettings);

        return new StackPanel
        {
            Spacing = 8,
            Children =
            {
                Kit.Heading("upd.title"),
                Kit.Note("settings.why_update"),
                Kit.Heading("upd.settings"),
                _autoUpdate,
                Kit.Note("upd.auto_hint"),
                Kit.Note("upd.auto_how"),
                Kit.Heading("upd.status"),
                Kit.Line("upd.current_build", _build),
                Kit.Line("upd.build_no", _buildNo),
                Kit.Line("upd.last_check", _lastCheck),
                _check,
                _updateSaid,
                /* A repair rewrites every shipped file rather than
                   the few an update differs by. It is the answer to
                   "it updated and now something is missing", and it
                   is long, so it says so before it starts. */
                _repair,
                Kit.Note("upd.repair_hint"),
            },
        };
    }

    private async Task ReadUpdateSettings()
    {
        var answer = await Desk.Get("api/system/update/settings");
        var data = answer?["data"] ?? answer;
        if (data is null) return;

        _echoUpdate = true;
        try { _autoUpdate.IsChecked = Auth.Truthy(data["auto_check_enabled"]); }
        finally { _echoUpdate = false; }
    }

    /* Set in code, so the switch does not post the state the desk
       just read back to the engine. */
    private bool _echoUpdate;

    private async Task AutoUpdate(bool on)
    {
        if (_echoUpdate) return;

        _autoUpdate.IsEnabled = false;
        try
        {
            var answer = await Desk.Post("api/system/update/settings",
                new JsonObject { ["auto_check_enabled"] = on });
            if (answer is not null && Auth.Truthy(answer["ok"])) return;

            /* Put it back: a switch that stays where it was left
               after a refusal is the desk lying about what it will
               do overnight. */
            _echoUpdate = true;
            try { _autoUpdate.IsChecked = !on; }
            finally { _echoUpdate = false; }
        }
        finally
        {
            _autoUpdate.IsEnabled = true;
        }
    }

    private async Task Repair(Button button)
    {
        if (!await Ask.Confirm(button, Kit, "upd.repair_confirm")) return;

        button.IsEnabled = false;
        _updateSaid.Text = Kit.Say("upd.checking");
        try
        {
            var answer = await Desk.Post("api/system/update/repair", new JsonObject());
            var ok = answer is not null && Auth.Truthy(answer["ok"]);
            _updateSaid.Text = Kit.Say(ok ? "upd.repair_hint" : "errors.generic");
            _updateSaid.Foreground = Kit.Colour(ok ? "Ok" : "Bad");
        }
        finally
        {
            button.IsEnabled = true;
        }
    }

    private async Task Check()
    {
        _check.IsEnabled = false;
        _updateSaid.Text = Kit.Say("upd.checking");
        try
        {
            var answer = await Desk.Post("api/system/update/check", new JsonObject());
            var data = answer?["data"] ?? answer;
            var latest = PageKit.Text(data?["latest"] ?? data?["version"]);
            /* No version in the answer is not "you are up to date" -
               it is "nothing answered", and saying otherwise is a
               claim the desk has not earned. */
            _updateSaid.Text = latest.Length > 0 ? latest : Kit.Say("upd.check_none");
        }
        finally
        {
            _check.IsEnabled = true;
        }
    }

    private void PaintRisk(JsonNode? prop)
    {
        /* enabled is absent on a desk that has never been configured,
           and absent means armed - the same reading the web desk
           takes. Defaulting the guard to off would be the dangerous
           way round. */
        var off = prop is not null && prop["enabled"] is not null && !Auth.Truthy(prop["enabled"]);
        var locked = Auth.Truthy(prop?["locked"]);
        _propArmed = !off;

        _propState.Text = Kit.Say(off ? "risk.prop_off" : locked ? "status.safe_mode" : "status.prop_ok");
        _propState.Foreground = Kit.Colour(off ? "Muted" : locked ? "Bad" : "Ok");

        var profile = prop?["profile"];
        var named = PageKit.Text(prop?["active_profile"] ?? profile?["name"]);
        _propProfile.Text = named.Length > 0 ? named : Kit.Say("risk.preset_custom");

        _propDaily.Text = Against(prop?["daily_pl_pct"], profile?["max_daily_loss_pct"]);
        _propDown.Text = Against(prop?["drawdown_pct"], profile?["max_drawdown_pct"]);

        /* The reason is shown only when there is one. An empty line
           reserved for a lock that has not happened reads as a fault
           the trader cannot find. */
        var why = PageKit.Text(prop?["lock_reason"]);
        _propWhy.Text = why;
        _propWhy.Visibility = why.Length > 0
            ? Microsoft.UI.Xaml.Visibility.Visible
            : Microsoft.UI.Xaml.Visibility.Collapsed;

        _propOn.Content = Kit.Say(off ? "risk.prop_on" : "risk.prop_off");
        _propUnlock.IsEnabled = locked;

        /* The boxes, once - and again after a preset is applied,
           which is the only time the desk's figures change without
           the trader typing them. */
        if (_propRead || profile is null) return;
        _propRead = true;

        foreach (var (field, box) in _limits)
        {
            var value = PageKit.Number(profile[field]);
            box.Text = value is null
                ? ""
                : value.Value.ToString("0.####", System.Globalization.CultureInfo.InvariantCulture);
        }

        foreach (var (field, box) in _flags) box.IsChecked = Auth.Truthy(profile[field]);

        var hours = profile["trading_hours"];
        _hoursFrom.Text = PageKit.Text(hours?["start"]);
        _hoursTo.Text = PageKit.Text(hours?["end"]);
        _symbols.Text = PageKit.Text(profile["allowed_symbols"]);

        var id = PageKit.Text(profile["id"]);
        foreach (var item in _preset.Items)
        {
            if (item is ComboBoxItem box && (box.Tag as string) == id) _preset.SelectedItem = box;
        }
    }

    private void PaintPersonal(JsonNode? who)
    {
        var username = PageKit.Text(who?["username"]);
        var display = PageKit.Text(who?["display_name"]);
        _who.Text = username.Length > 0 ? username : PageKit.Dash;
        _member.Text = PageKit.Text(who?["created"]);

        /* Filled once, like every other box on this page: a poll
           that rewrites a field mid-sentence is a page that cannot
           be typed into. */
        if (_nameRead) return;

        if (who is null)
        {
            /* The snapshot does not always carry the account, and an
               empty name box on a desk that knows the name is the
               page inviting the trader to retype it. Asked for
               directly, once. */
            _nameRead = true;
            Program.Safely(async () =>
            {
                var me = (await Desk.Get("api/profile"))?["data"];
                if (me is null) { _nameRead = false; return; }
                _who.Text = PageKit.Text(me["username"]);
                _member.Text = PageKit.Text(me["created"]);
                _name.Text = PageKit.Text(me["display_name"]);
            });
            return;
        }

        _nameRead = true;
        _name.Text = display;
    }

    private void PaintHost(JsonNode? system)
    {
        var current = PageKit.Text(system?["timezone"]);
        if (current.Length == 0) current = "UTC";
        var label = PageKit.Text(system?["label"]);
        _zoneNow.Text = label.Length > 0 ? label : current;

        /* Filled once. The list is the desk's and does not change
           under the trader, and rebuilding it every poll would close
           the dropdown in their face. */
        if (_zoneRead) return;

        var choices = PageKit.Rows(system?["choices"]);
        if (choices.Count == 0) return;

        foreach (var zone in choices)
        {
            var id = PageKit.Text(zone?["id"]);
            if (id.Length == 0) continue;

            var city = PageKit.Text(zone?["city"]);
            var offset = PageKit.Text(zone?["offset"]);
            var name = id switch
            {
                "broker" => Kit.Say("sys.tz_broker"),
                "local" => Kit.Say("sys.tz_local"),
                _ => city.Length > 0 ? city : id,
            };
            if (offset.Length > 0) name += " (" + offset + ")";

            var item = new ComboBoxItem { Content = name, Tag = id };
            _zone.Items.Add(item);
            if (id == current) _zone.SelectedItem = item;
        }

        /* Set last, so the selection above is not read as a choice. */
        _zoneRead = true;
    }

    private void Said(TextBlock where, string key, string token)
    {
        where.Text = Kit.Say(key);
        where.Foreground = Kit.Colour(token);
    }

    private bool _botRead;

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

        _disconnect.IsEnabled = connected;

        var bot = data?["telegram"];
        var botOn = Auth.Truthy(bot?["enabled"]);
        _botState.Text = Kit.Say(Auth.Truthy(bot?["running"]) ? "telegram.running" : "telegram.stopped");
        _botState.Foreground = Kit.Colour(Auth.Truthy(bot?["running"]) ? "Ok" : "Muted");
        /* Painted once from the desk, then left alone: a poll that
           keeps rewriting the boxes would undo whatever the trader
           is in the middle of typing. */
        if (!_botRead)
        {
            _botRead = true;
            _botOn.IsChecked = botOn;
            _onOpen.IsChecked = Auth.Truthy(bot?["notify_open"]);
            _onClose.IsChecked = Auth.Truthy(bot?["notify_close"]);
            _token.Text = PageKit.Text(bot?["token"]);
        }

        PaintRisk(data?["prop"]);
        PaintHost(data?["strategy"]?["system"]);
        PaintPersonal(data?["user"] ?? data?["account"]?["user"]);

        var build = data?["build"];
        _build.Text = PageKit.Text(build?["version"]);
        /* The build id beside the version. Two installations can
           carry the same version number and differ, and this is
           the line support asks for. */
        var stamp = PageKit.Text(build?["build"] ?? build?["id"] ?? build?["commit"]);
        _buildNo.Text = stamp.Length > 0 ? stamp : PageKit.Dash;
        var checkedAt = PageKit.Text(build?["checked_at"] ?? data?["updates"]?["checked_at"]);
        _lastCheck.Text = checkedAt.Length > 0 ? checkedAt : Kit.Say("upd.never_checked");
    }
}
