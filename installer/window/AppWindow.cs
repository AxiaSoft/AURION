using System.Globalization;
using System.Diagnostics;
using System.Drawing;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Aurion.Window;

/// <summary>
/// The AURION desk in a real Windows window.
///
/// Responsibilities, deliberately kept to the minimum:
///   1. make sure the desk is running - by calling the application's own
///      start-aurion.cmd, never by re-implementing what it does;
///   2. show it;
///   3. explain clearly when something goes wrong.
/// </summary>
internal sealed class AppWindow : Form
{
    /// <summary>
    /// Where the desk is - asked, not assumed.
    ///
    /// 8080 is only the desk's first choice. Reported from the field:
    /// Adobe Connect holds 8080 from the moment the machine is logged
    /// in, so every start said the port could not be freed and advised
    /// restarting Windows - advice that could never work, because the
    /// other program takes the port again on every boot. The desk now
    /// steps up to the next free port and writes the number it got
    /// into data\desk-port.txt. This reads that file, so the window
    /// follows it wherever it went, and falls back to 8080 when the
    /// file is not there yet (a desk that is still starting, or an
    /// older build).
    /// </summary>
    private const int DefaultDeskPort = 8080;

    private int DeskPort()
    {
        try
        {
            var f = Path.Combine(_installDir, "data", "desk-port.txt");
            if (File.Exists(f)
                && int.TryParse(File.ReadAllText(f).Trim(), out var p)
                && p > 0 && p < 65536)
            {
                return p;
            }
        }
        catch { /* an unreadable file is just the default */ }
        return DefaultDeskPort;
    }

    private string DeskUrl => "http://127.0.0.1:" + DeskPort().ToString(CultureInfo.InvariantCulture);
    private string HealthUrl => DeskUrl + "/api/health";

    /// <summary>
    /// "Is the desk up?" and nothing else.
    ///
    /// /api/health asks the ENGINE for its build fingerprint and waits
    /// up to five seconds for it, while the client below gives up after
    /// two. So every moment the engine was slow - a backtest, candles
    /// being written, a MetaTrader call waiting on a terminal that is
    /// going away - this window decided the desk was not running and
    /// started a second one. That one could not take port 8080, the
    /// launcher exited 1, and the trader was shown "port 8080 is held
    /// by another program". It was held by AURION.
    ///
    /// /api/alive answers from the desk itself with no awaits at all.
    /// </summary>
    private string AliveUrl => DeskUrl + "/api/alive";

    // Opening size. Deliberately a window, never maximised: traders keep the
    // desk next to MetaTrader. After the first run the size the user chose is
    // restored instead (see LoadPlacement / SavePlacement).
    private const int DefaultWidth = 1270;
    private const int DefaultHeight = 720;

    private static readonly TimeSpan StartupBudget = TimeSpan.FromMinutes(3);

    private readonly WebView2 _view = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly SplashPanel _splash;

    private readonly string _installDir = AppContext.BaseDirectory.TrimEnd('\\');

    /// <summary>
    /// The channel for desktop notifications.
    ///
    /// A NotifyIcon balloon rather than a WinRT toast on purpose: WinRT
    /// notifications need a registered AppUserModelID backed by a shortcut and
    /// a packaged identity, which a per-user MSI that installs into
    /// %LocalAppData% cannot guarantee. A balloon works everywhere, needs no
    /// registration, and can be clicked - which is all this has to do.
    /// </summary>
    private readonly NotifyIcon _tray = new() { Visible = false, Text = "AURION" };

    /// <summary>Set by the last toast, so a click knows which chart to open.</summary>
    private string _pendingSymbol = "";
    private string _pendingTimeframe = "";
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(2) };

    /// <summary>When true the window only runs the first-run check, then closes.</summary>
    private readonly bool _setupOnly;

    public AppWindow(bool setupOnly = false)
    {
        _setupOnly = setupOnly;

        // Scale with the display.
        //
        // app.manifest declares PerMonitorV2, but every control here is
        // positioned in raw pixels against fonts in points, and nothing told
        // WinForms to scale the layout. On a laptop running at 125% or 150%
        // - which is the default on most machines sold in the last decade -
        // the panels were laid out for 96 DPI and drawn on a display that is
        // not: cramped, clipped and overlapping. It did not look like a
        // window that had failed to scale, it looked like one that had not
        // finished loading, which is exactly how it was reported.
        AutoScaleMode = AutoScaleMode.Dpi;

        Text = setupOnly ? "AURION setup" : "AURION";
        BackColor = Color.FromArgb(0x06, 0x07, 0x0B);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(DefaultWidth, DefaultHeight);
        MinimumSize = new Size(900, 600);
        WindowState = FormWindowState.Normal;
        Icon = LoadIcon();

        _splash = new SplashPanel(SplashMark()) { Status = "Starting AURION…" };
        // The browser control is deliberately NOT added yet. On a machine
        // with no WebView2 runtime, giving it a window handle can throw -
        // and that would take the whole window down before the screen that
        // exists to explain the problem has had a chance to appear. It is
        // added in ShowDeskAsync, once the runtime is known to be there.
        Controls.Add(_splash);

        LoadPlacement();
        Shown += async (_, _) => await BootAsync();
        FormClosing += OnFormClosing;

        _tray.Icon = Icon ?? SystemIcons.Application;
        _tray.BalloonTipClicked += (_, _) => OpenSignalFromToast();
        _tray.Click += (_, _) => { if (!Visible || WindowState == FormWindowState.Minimized) RaiseWindow(); };

        // The desk needs to know whether it can be seen: a toast for a signal
        // the trader is already looking at is noise, and the Page Visibility
        // API does not fire for a minimised window - only for a hidden tab.
        Resize += (_, _) => ReportVisibility();
        // Use the event's definite transition rather than asking the form a
        // fraction of a message later: during Deactivate WinForms can still
        // report its old focused child while the WebView compositor has
        // already switched to its inactive state.
        Activated += (_, _) => ReportVisibility(activeOverride: true);
        Deactivate += (_, _) => ReportVisibility(activeOverride: false);
    }

    // ------------------------------------------------------------- shutdown

    /// <summary>Windows is asking every program whether it may end the session.</summary>
    private const int WM_QUERYENDSESSION = 0x0011;

    /// <summary>Windows has decided. No questions may be asked from here on.</summary>
    private const int WM_ENDSESSION = 0x0016;

    /// <summary>True once AURION has really been stopped, so Close() may proceed.</summary>
    private bool _stopped;

    /// <summary>True while a shutdown is already running, so two cannot overlap.</summary>
    private bool _stopping;

    /// <summary>Set by WM_QUERYENDSESSION: this close is Windows, not the user.</summary>
    private bool _sessionEnding;

    /// <summary>
    /// Set when the desk's own power button asked for this.
    ///
    /// The trader has already been asked, inside AURION, in their own
    /// language, and has already answered. The host's MessageBox would
    /// be the same question a second time in a different voice - and
    /// worse, it would appear behind a desk that has already put its
    /// shutdown screen up, which reads as the product having hung.
    /// </summary>
    private bool _askedByDesk;

    /// <summary>
    /// Closing the window closes AURION - all of it.
    ///
    /// Reported as a product fault rather than a preference: the window
    /// went away and the desk and the engine stayed, so the application
    /// the trader believed they had quit was still running, still holding
    /// its MetaTrader connection and still holding port 8080. The next
    /// start then met "port 8080 is held by another program", which was
    /// AURION all along.
    ///
    /// Two different requests, deliberately answered differently:
    ///
    ///   * a TERMINATE - the user pressing the X, Alt+F4, "End task"'s
    ///     first polite attempt - is a request, so it is answered with a
    ///     question. Shutting a trading desk down is not undoable and the
    ///     X is next to the minimise button;
    ///   * a KILL - the session ending, a shutdown, a reboot - is not a
    ///     request and there is nobody left to ask. It is obeyed at once,
    ///     with a budget measured in seconds, because Windows will not
    ///     wait long before ending us anyway.
    ///
    /// The third case, TerminateProcess, cannot run code here at all. The
    /// desk covers it: it watches this window's pid and stops itself and
    /// the engine when it disappears. See AURION_OWNER_PID.
    /// </summary>
    private async void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        SavePlacement();

        // The setup pass owns nothing: it ran a prerequisite check and is
        // closing itself, which must not take a running desk with it.
        if (_setupOnly || _stopped)
        {
            _tray.Visible = false;
            return;
        }

        // Whatever happens below, this window is closing, so the desk is
        // not to be revived behind it. Stopped before the branch rather
        // than inside it: every path from here ends with AURION down.
        try { _deskWatch?.Stop(); } catch { /* nothing to stop */ }

        var forced = _sessionEnding
            || e.CloseReason == CloseReason.WindowsShutDown
            || e.CloseReason == CloseReason.TaskManagerClosing;

        if (forced)
        {
            // No question, no await: this thread is being allowed to finish
            // and nothing else. The desk is told anyway - it costs a single
            // non-blocking post, and on "End task" the window can stay on
            // screen for a moment while Windows works through it.
            _tray.Visible = false;
            // The face, here too. This path never touched the splash, so
            // an "End task" or a Windows shutdown that revealed it - the
            // page going away, the view being torn down - showed the
            // start-up screen, bar full, while the product was being
            // ended. Same reported symptom as the ordinary quit, on the
            // one path that was not covered.
            ShowShutdownFace();
            TellDeskWeAreStopping(_sessionEnding ? "session" : "endtask");
            StopAurionNow(hard: true);
            _stopped = true;
            return;
        }

        if (_stopping) { e.Cancel = true; return; }

        e.Cancel = true;

        // The desk asked the question itself and is already showing the
        // shutdown screen; asking a second time in a different dialog is
        // the same request twice.
        if (!_askedByDesk)
        {
            // Ask inside AURION, not in a Windows box.
            //
            // Requested in those words, and the reason is visible the
            // moment the two are put side by side. A MessageBox is grey
            // Win32 chrome in the system font and the system language,
            // with "Yes"/"No" that no part of AURION says, laid out
            // left-to-right over a desk that may be entirely Persian.
            // The desk already owns this exact question - the power
            // button in its menu asks it - so the X now routes to that
            // one instead of carrying a second, uglier copy.
            if (AskTheDeskToConfirmShutdown()) return;

            // ...and if the desk cannot be asked, the Win32 box is still
            // the right answer. It is the fallback, not the default: a
            // page that has crashed, a WebView that never came up or a
            // desk too busy to answer must never leave a window that
            // cannot be closed. See AskTheDeskToConfirmShutdown.
            if (AskToShutDown() != DialogResult.Yes) return;
        }

        _stopping = true;
        _tray.Visible = false;
        var deskTold = TellDeskWeAreStopping(_askedByDesk ? "desk" : "window");
        ShowStoppingScreen(deskTold);
        try
        {
            await ShutdownAurionAsync(hard: false);
        }
        finally
        {
            _stopping = false;
            _stopped = true;
        }
        // Started here, not earlier: the desk, the engine and the port
        // are down by this line, and a second AURION that raced the
        // first would meet port 8080 held by the instance it is
        // replacing. Before Close() only so that a failure to start can
        // still be written to the log by a live window.
        if (_relaunchAfterStop) RelaunchAurion();
        Close();
    }

    /// <summary>True once the desk has confirmed its stopping screen is painted.</summary>
    private bool _deskStoppingShown;

    /// <summary>
    /// True once the desk has told us it is going away on purpose.
    ///
    /// Distinct from _stopping, which only becomes true once the window
    /// has actually begun to close. Between the desk posting its
    /// shutdown and that happening, the desk's port can already be gone
    /// - an update restarts the engine in the same breath - and
    /// everything that watches for the desk disappearing has to know the
    /// difference between that and a crash.
    /// </summary>
    private bool _deskSaidStopping;

    /// <summary>
    /// True when this shutdown is the middle of an update, so AURION has
    /// to start itself again once everything is down.
    /// </summary>
    private bool _relaunchAfterStop;

    /// <summary>True while the desk has been asked to put its own quit modal up.</summary>
    private bool _deskAsking;

    /// <summary>Set when the desk confirms its modal is on screen.</summary>
    private bool _deskAskAcked;

    /// <summary>
    /// How long to wait for the desk to say "my modal is up".
    ///
    /// This is NOT how long the trader has to answer - they may take as
    /// long as they like. It is only how long the host waits to learn
    /// whether the desk is alive enough to ask at all, so a page that
    /// has crashed falls back to the Win32 box within a moment rather
    /// than leaving a window that will not close.
    /// </summary>
    private const int DeskAskAckMs = 1200;

    /// <summary>
    /// How long to wait for the desk to confirm its stopping screen is
    /// painted before covering it with the host's own. Short, because
    /// the alternative to waiting is a window with nothing in it, and
    /// the desk has only to append one element and set two strings.
    /// </summary>
    private const int DeskStoppingAckMs = 700;

    /// <summary>
    /// Hand the question to the desk, and say whether it took it.
    ///
    /// Returns true when the desk has the question - in which case this
    /// close is abandoned and nothing more happens here. The trader
    /// answers inside AURION; "yes" comes back as the ordinary
    /// {"type":"shutdown"} message, which sets _askedByDesk and closes
    /// the window through the one path in OnFormClosing, and "no" comes
    /// back as nothing at all, which is exactly right - the window was
    /// already told not to close.
    ///
    /// Returns false when the desk is not in a state to be asked, and
    /// the caller falls back to the host's own dialog.
    /// </summary>
    private bool AskTheDeskToConfirmShutdown()
    {
        var core = _view?.CoreWebView2;
        if (core == null) return false;

        _deskAsking = true;
        _deskAskAcked = false;
        try
        {
            core.PostWebMessageAsString("{\"type\":\"ask-shutdown\"}");
        }
        catch
        {
            _deskAsking = false;
            return false;
        }

        // Pumped rather than awaited: OnFormClosing is already running
        // on the UI thread and the acknowledgement arrives on it, so a
        // blocking wait here would deadlock against the very message it
        // is waiting for.
        var until = Environment.TickCount + DeskAskAckMs;
        while (!_deskAskAcked && Environment.TickCount < until)
        {
            Application.DoEvents();
            System.Threading.Thread.Sleep(15);
        }

        _deskAsking = false;
        return _deskAskAcked;
    }

    /// <summary>The question, asked once, in the trader's own words.</summary>
    private DialogResult AskToShutDown()
    {
        return MessageBox.Show(
            this,
            "Shut AURION down?\n\n"
            + "The desk and the engine both stop. Open positions are left exactly as "
            + "they are at your broker, but AURION will not be watching them, and "
            + "automated trading stops until you start it again.",
            "AURION",
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Question,
            MessageBoxDefaultButton.Button2);
    }

    /// <summary>
    /// Explain the wait - with the desk's own screen wherever possible.
    ///
    /// This used to hide the WebView and put the native splash back up
    /// over it, dressed as a shutdown. Reported, and fairly: the thing
    /// that appeared on the X was "a loading bar that runs backwards",
    /// which is not a bad description of an indeterminate sweep on a
    /// start-up panel, and it is the wrong thing to show twice. A
    /// loading screen belongs to one moment in this product - the
    /// first one, before there is a desk to look at. After that the
    /// desk is the product, and the desk already has a shutdown screen
    /// of its own: AURION's glass, AURION's mark, in the trader's own
    /// language, and it says it is stopping rather than implying it is
    /// starting.
    ///
    /// So the WebView now stays exactly where it is and keeps
    /// painting, and the host covers it only when it cannot: no
    /// WebView2, a page that never loaded, a view that was already
    /// hidden behind the splash because start-up had not finished.
    /// That is the fallback, and it must stay, because a window with
    /// nothing in it during a stop is worse than a borrowed screen.
    /// </summary>
    /// <param name="deskIsShowingItsOwn">
    /// True when the shutdown message reached a live, visible page, so
    /// the desk is painting its own screen and must not be covered.
    /// </param>
    /// <summary>
    /// Put the splash into its shutdown face and say what is happening.
    ///
    /// The splash lives behind the WebView for the whole session and it
    /// holds whatever it was last told - which, after a normal start, is
    /// "Loading the desk..." with the bar full. ANY path that can reveal
    /// it while the product is stopping has to set this first, or the
    /// trader is shown a start-up screen during a shutdown. That was
    /// reported once, fixed on the ordinary quit path only, and reported
    /// again - because two other paths reveal the same panel and neither
    /// of them went anywhere near this code. One method now, called by
    /// all of them.
    /// </summary>
    private void ShowShutdownFace()
    {
        try
        {
            _splash.ShuttingDown = true;
            // A restart is not a shutdown and must not say it is: the
            // trader did not ask to be left without a desk, they asked
            // for an update, and the next thing they will see is AURION
            // opening again.
            _splash.Status = _relaunchAfterStop
                ? "AURION is restarting\u2026"
                : "AURION is shutting down\u2026";
            // Indeterminate on purpose: nothing here can know how long
            // the engine will take to let go of MetaTrader, and a bar
            // that filled would be inventing the number.
            _splash.Progress = -1f;
        }
        catch { /* a cosmetic step must never block the shutdown */ }
    }

    private void ShowStoppingScreen(bool deskIsShowingItsOwn)
    {
        try
        {
            // Whichever screen ends up on top, the splash is now a
            // SHUTDOWN splash.
            //
            // This was set in the fallback branch only, so when the desk
            // was painting its own screen the splash kept the face, the
            // status line and the progress value it was left with at the
            // end of start-up - "Loading the desk...", bar full. It sits
            // behind the WebView for the whole session, and anything
            // that reveals it during a stop (the page going away, the
            // view being hidden, a crash as the desk closes its own
            // server) therefore showed a LOADING screen while the
            // product was shutting down. Which is what was reported.
            //
            // Setting it unconditionally costs nothing and means there
            // is no state in which the wrong face can appear.
            ShowShutdownFace();

            if (deskIsShowingItsOwn)
            {
                // Nothing to draw. Keep the splash down so it cannot
                // flash over the desk's screen for a frame, and let the
                // page paint what it has already been told.
                _splash.Visible = false;
                _view.BringToFront();
                Refresh();
                return;
            }

            _view.Visible = false;
            _splash.Visible = true;
            _splash.BringToFront();
            Refresh();
        }
        catch { /* a cosmetic step must never block the shutdown */ }
    }

    /// <summary>
    /// Stop the desk and the engine, and wait until they really have stopped.
    ///
    /// The desk does the work - it is the only process that knows how to
    /// persist the engine's settings, wait for its port to go quiet and
    /// fall back to stop-engine.ps1. This asks it to, then verifies, and
    /// only reaches for stop-aurion.cmd when the desk could not be reached
    /// or would not go.
    /// </summary>
    private async Task ShutdownAurionAsync(bool hard)
    {
        var budget = TimeSpan.FromSeconds(hard ? 8 : 35);
        var deadline = DateTime.UtcNow + budget;

        try
        {
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(hard ? 3 : 10) };
            var body = new StringContent(
                "{\"reason\":\"window\",\"hard\":" + (hard ? "true" : "false") + "}",
                System.Text.Encoding.UTF8,
                "application/json");
            using var reply = await client.PostAsync(DeskUrl + "/api/shutdown", body);
        }
        catch
        {
            // A desk that cannot be asked is a desk that may already be
            // gone, or one that is wedged. Both are settled below.
        }

        while (DateTime.UtcNow < deadline)
        {
            if (!await DeskIsAnsweringAsync()) return;
            await Task.Delay(400);
        }

        RunStopScript(TimeSpan.FromSeconds(hard ? 6 : 20));
    }

    /// <summary>The blocking form, for the one caller that cannot await.</summary>
    private void StopAurionNow(bool hard)
    {
        try
        {
            // Off the UI thread on purpose: awaiting into a message pump
            // that is being torn down is how a shutdown turns into a hang.
            Task.Run(() => ShutdownAurionAsync(hard))
                .Wait(TimeSpan.FromSeconds(hard ? 9 : 36));
        }
        catch { /* the session is ending; there is nothing left to report to */ }
    }

    /// <summary>
    /// The product's own stop script, as a last resort.
    ///
    /// Only reached when the desk could not be asked or would not go. It
    /// is the same script a person would run by hand, so there is nothing
    /// here that the application does not already do to itself.
    /// </summary>
    private void RunStopScript(TimeSpan budget)
    {
        try
        {
            var script = Path.Combine(_installDir, "stop-aurion.cmd");
            if (!File.Exists(script)) return;
            var psi = new ProcessStartInfo
            {
                FileName = script,
                WorkingDirectory = _installDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
            };
            using var run = Process.Start(psi);
            run?.WaitForExit((int)budget.TotalMilliseconds);
        }
        catch { /* nothing above this is allowed to fail the close */ }
    }

    /// <summary>
    /// The session ending is not a question, so it is not asked as one.
    ///
    /// WM_QUERYENDSESSION is Windows asking whether it may log out or shut
    /// down. Answering it with a modal is how an application becomes the
    /// one that blocks a reboot, so it is answered yes and remembered;
    /// WM_ENDSESSION is then the point of no return and AURION is stopped
    /// on the spot, inside the few seconds Windows allows.
    /// </summary>
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_QUERYENDSESSION)
        {
            _sessionEnding = true;
            base.WndProc(ref m);
            m.Result = (IntPtr)1;
            return;
        }

        if (m.Msg == WM_ENDSESSION)
        {
            // wParam zero means the session is NOT ending after all - some
            // other program refused - so nothing should be stopped.
            if (m.WParam != IntPtr.Zero && !_setupOnly && !_stopped)
            {
                _stopped = true;
                _tray.Visible = false;
                StopAurionNow(hard: true);
            }
            else if (m.WParam == IntPtr.Zero)
            {
                _sessionEnding = false;
            }
            base.WndProc(ref m);
            return;
        }

        base.WndProc(ref m);
    }

    // ----------------------------------------------------------------- boot

    private async Task BootAsync()
    {
        // Nothing is worth starting until the machine can run it. On a
        // prepared desk this costs a few hundred milliseconds and nobody
        // ever sees it; on a bare one it is the difference between an
        // explanation and three minutes of a bar that was never going to
        // finish.
        var ready = await EnsurePrerequisitesAsync();
        if (_setupOnly) { Close(); return; }
        if (!ready) return;

        if (await DeskIsAnsweringAsync())
        {
            _splash.Status = "Connecting to the desk…";
            _splash.Progress = 0.85f;
        }
        else
        {
            _splash.Status = "Starting the engine…";

            // Everything written to the logs from here on belongs to this
            // run. Without these marks the failure box quotes whatever
            // happened to be at the end of a file that has been appended to
            // since September, which is worse than saying nothing.
            MarkLogs();

            var launcher = StartDesk();
            if (launcher is null) return;

            var clock = Stopwatch.StartNew();
            while (clock.Elapsed < StartupBudget)
            {
                await Task.Delay(500);

                // A launcher that exits non-zero has usually worked out what
                // is wrong and written it down, and waiting out the rest of
                // three minutes only delays the news.
                //
                // Usually, not always. start-aurion.cmd gives the desk 45
                // seconds and then exits 1 itself - and on a first run, the
                // engine's first import of numpy and scikit-learn alone can
                // take longer than that. Treating that exit as fatal turned
                // a slow start into a failure, which is a worse bug than the
                // one the fail-fast was added to fix. So an early exit is
                // believed and a late one is not: by thirty seconds nothing
                // has been imported yet, and an exit that soon means a
                // missing prerequisite or a broken tree.
                if (launcher.HasExited && launcher.ExitCode != 0
                    && clock.Elapsed < TimeSpan.FromSeconds(30))
                {
                    await Task.Delay(1500);              // let the logs flush
                    if (await DeskIsAnsweringAsync()) break;
                    ShowStartupFailure(Diagnosis(launcher.ExitCode));
                    return;
                }

                // Honest progress: the elapsed share of the budget, capped well
                // short of full, because reaching 100% before the desk answers
                // would be a lie. The bar completes when the desk really does.
                var share = (float)(clock.Elapsed.TotalSeconds / StartupBudget.TotalSeconds);
                _splash.Progress = Math.Min(0.8f, 0.05f + share * 2.2f);
                _splash.Status = clock.Elapsed.TotalSeconds < 12
                    ? "Starting the engine…"
                    : $"Waiting for the desk…  {clock.Elapsed.Seconds + clock.Elapsed.Minutes * 60}s";

                if (await DeskIsAnsweringAsync()) break;
            }

            if (!await DeskIsAnsweringAsync())
            {
                var code = launcher.HasExited ? launcher.ExitCode : (int?)null;
                ShowStartupFailure(Diagnosis(code));
                return;
            }
        }

        _splash.Status = "Loading the desk…";
        _splash.Progress = 0.92f;
        await ShowDeskAsync();
        StartDeskWatch();
    }

    /// <summary>How often the window checks that the desk is still there.</summary>
    private static readonly TimeSpan DeskWatchEvery = TimeSpan.FromSeconds(10);

    /// <summary>
    /// Consecutive silent checks before the desk is treated as gone.
    ///
    /// Six, at ten seconds apart, is a full minute. Deliberately patient:
    /// the cost of waiting another half minute is a stale screen, and the
    /// cost of being hasty is launching a second desk over a healthy one.
    /// </summary>
    private const int DeskWatchMisses = 6;

    private System.Windows.Forms.Timer? _deskWatch;
    private int _deskMisses;
    private bool _deskReviving;

    /// <summary>
    /// Keep the desk alive for as long as this window is open.
    ///
    /// The missing half of the product's recovery story. The desk watches
    /// the engine, and the desk watches this window (AURION_OWNER_PID), but
    /// nothing watched the desk. So when the desk went - killed with the
    /// engine's ports during a restart, or stopped by a restart script that
    /// then refused to start anything - the window stayed open in front of a
    /// WebView pointed at a server that no longer existed. Refreshing could
    /// not help: there was nothing to refresh. That is the reported "I
    /// restart it and then nothing works at all", and nothing short of
    /// closing and reopening the product could get out of it.
    ///
    /// Now the window does what an owner should: notices, says so, starts
    /// the desk again, and reloads itself when it answers.
    /// </summary>
    private void StartDeskWatch()
    {
        if (_deskWatch is not null || _setupOnly) return;
        _deskWatch = new System.Windows.Forms.Timer { Interval = (int)DeskWatchEvery.TotalMilliseconds };
        _deskWatch.Tick += async (_, _) => await DeskWatchTickAsync();
        _deskWatch.Start();
    }

    private async Task DeskWatchTickAsync()
    {
        // A shutdown is a desk that is SUPPOSED to stop answering.
        // Reviving it here would fight the trader's own instruction.
        if (_stopping || _stopped || _sessionEnding || _deskReviving) return;

        if (await DeskIsAnsweringAsync())
        {
            _deskMisses = 0;
            return;
        }

        _deskMisses++;
        if (_deskMisses < DeskWatchMisses) return;

        _deskReviving = true;
        try
        {
            TellDeskWeAreStopping("reviving");   // harmless if nothing is listening
            var launcher = StartDesk();
            if (launcher is null) return;

            var clock = Stopwatch.StartNew();
            while (clock.Elapsed < StartupBudget)
            {
                await Task.Delay(1000);
                if (await DeskIsAnsweringAsync())
                {
                    _deskMisses = 0;
                    // The page in front of the trader is the dead one. It has
                    // to be fetched again, not merely re-rendered.
                    try { _view.CoreWebView2?.Navigate(DeskUrl); } catch { /* the reload can be manual */ }
                    return;
                }
            }
        }
        catch
        {
            // Never let the watchdog take the window down: a failed revival
            // leaves exactly what was there before, and it tries again.
        }
        finally
        {
            _deskReviving = false;
        }
    }

    /// <summary>
    /// Make this machine able to run AURION, on the loading screen, now.
    ///
    /// This is the whole first-run experience and it is deliberately not a
    /// wizard. A trader who has just run an installer and ticked "launch
    /// AURION" has already said what they want; asking them a second time,
    /// in a window that may not even have focus, is how a bare machine ended
    /// up installing nothing and timing out three minutes later.
    ///
    /// So: look, install, look again - all of it narrated on the splash,
    /// exactly the way start-aurion.cmd does it from a console. The setup
    /// panel still exists, but it is now the *failure* surface. It appears
    /// only when something could not be installed and there is a decision
    /// worth putting in front of somebody.
    /// </summary>
    /// <returns>false when the window is closing and boot should stop.</returns>
    private async Task<bool> EnsurePrerequisitesAsync()
    {
        // A desk that is already answering has, by definition, everything it
        // needs - skip the question entirely on a warm start. Unless the
        // trader asked for the check on purpose, in which case show it.
        if (!_setupOnly && await DeskIsAnsweringAsync()) return true;

        _splash.Visible = true;
        _splash.BringToFront();
        _splash.Status = "Checking what this machine has\u2026";
        _splash.Progress = 0.04f;

        // Checking whether numpy and scikit-learn import is the slowest
        // thing that happens before the desk appears, and on a first run it
        // is slow for a reason nobody can see: Python is compiling several
        // thousand files to bytecode. Left silent it reads as a hang on the
        // one launch where the machine is doing the most work.
        var checking = new Progress<string>(text => _splash.Status = text + "\u2026");

        var items = Prerequisites.Build();
        try
        {
            await Prerequisites.InspectAsync(items, _installDir, checking);
        }
        catch (Exception ex)
        {
            // Detection itself failing is not a reason to stop: the launcher
            // runs the same checks again and can still get there.
            Note("the prerequisite check could not complete: " + ex);
        }

        var missing = items.Where(r => r.State is ReqState.Missing or ReqState.Failed).ToList();

        if (missing.Count == 0)
        {
            if (!_setupOnly) return true;
            _splash.Status = "Everything AURION needs is already installed.";
            _splash.Progress = 1f;
            await Task.Delay(1800);
            return true;
        }

        // ------------------------------------------------------------------
        // Install, right here, without being asked
        // ------------------------------------------------------------------
        Note("missing on this machine: " + string.Join(", ", missing.Select(r => r.Id)));
        _splash.Status = "Installing " + Readable(missing) + "\u2026";
        _splash.Progress = 0.08f;

        // Not disposed on purpose: the install runs on continuations that can
        // outlive this scope, and a cancelled token source is cheap.
        var cancel = new CancellationTokenSource();
        FormClosing += (_, _) => cancel.Cancel();

        // Progress is derived from how many requirements the machine actually
        // has now, never from a guess about how long a download will take.
        var say = new Progress<string>(text =>
        {
            _splash.Status = text;
            var settled = items.Count(r => r.State is ReqState.Present or ReqState.Installed);
            _splash.Progress = 0.08f + 0.62f * settled / Math.Max(1, items.Count);
        });

        var trouble = "";
        try
        {
            await Prerequisites.InstallAsync(missing, _installDir, say, cancel.Token);

            // Ask the machine again rather than trusting the installers: what
            // matters is whether the thing is now detectable, not whether a
            // setup program said it succeeded.
            _splash.Status = "Checking again\u2026";
            await Prerequisites.InspectAsync(items, _installDir, checking);
        }
        catch (OperationCanceledException)
        {
            return false;
        }
        catch (Exception ex)
        {
            trouble = ex.Message;
            Note("setup stopped: " + ex);
        }

        if (items.All(r => r.State is ReqState.Present or ReqState.Installed))
        {
            _splash.Status = "Ready. Starting the desk\u2026";
            _splash.Progress = 0.75f;
            await Task.Delay(600);
            return true;
        }

        // ------------------------------------------------------------------
        // Only now is there anything worth interrupting somebody for
        // ------------------------------------------------------------------
        return await ShowSetupPanelAsync(items, cancel, trouble);
    }

    /// <summary>"Python 3.12, Node.js 20 and 2 more things".</summary>
    private static string Readable(List<Requirement> missing)
    {
        var names = missing.Select(r => r.Title).ToList();
        if (names.Count == 1) return names[0];
        if (names.Count == 2) return names[0] + " and " + names[1];
        return string.Join(", ", names.Take(names.Count - 1)) + " and " + names[^1];
    }

    /// <summary>
    /// The screen for when automatic setup did not get there.
    ///
    /// It says what is still missing and why, and offers to try again. This
    /// is no longer part of a normal first run - reaching it means something
    /// needs a human.
    /// </summary>
    private async Task<bool> ShowSetupPanelAsync(
        List<Requirement> items, CancellationTokenSource cancel, string trouble)
    {
        var setup = new SetupPanel(items);
        var done = new TaskCompletionSource<bool>();

        setup.SkipRequested += (_, _) => done.TrySetResult(true);
        setup.CancelRequested += (_, _) => cancel.Cancel();

        /* Everything setup knows is in data\logs - window.log for the
           sequence, setup.log for pip's own account of why the engine's
           libraries would not install. Opening the folder is one click
           here and a trip through AppData otherwise, and it is the
           difference between a support conversation that starts with
           evidence and one that starts with "it says it failed". */
        setup.LogsRequested += (_, _) =>
        {
            try
            {
                var logs = Path.Combine(_installDir, "data", "logs");
                Directory.CreateDirectory(logs);
                Process.Start(new ProcessStartInfo(logs) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                setup.Say("The log folder could not be opened: " + ex.Message);
            }
        };
        setup.InstallRequested += async (_, _) =>
        {
            // A retry needs a token that has not already been cancelled.
            var retry = new CancellationTokenSource();
            setup.Working(true);
            var say = new Progress<string>(setup.Say);
            try
            {
                var still = items.Where(r => r.State is ReqState.Missing or ReqState.Failed).ToList();
                await Prerequisites.InstallAsync(still, _installDir, say, retry.Token);

                setup.Say("Checking again\u2026");
                await Prerequisites.InspectAsync(items, _installDir, say);
                setup.Render();

                if (items.All(r => r.State is ReqState.Present or ReqState.Installed))
                {
                    setup.Say("Ready. Starting the desk\u2026");
                    await Task.Delay(700);
                    done.TrySetResult(true);
                    return;
                }
                setup.Say("Some of it did not install. The reason is on the row above, "
                    + "and the whole story is in the setup log.");
            }
            catch (OperationCanceledException)
            {
                setup.Say("Stopped.");
            }
            catch (Exception ex)
            {
                setup.Say("Setup stopped: " + ex.Message);
            }
            finally
            {
                setup.Working(false);
                setup.Render();
            }
        };

        _splash.Visible = false;
        Controls.Add(setup);
        setup.BringToFront();
        setup.Render();
        setup.Say(trouble.Length > 0
            ? "Automatic setup stopped: " + trouble
            : "Some of this could not be installed automatically.");

        FormClosing += (_, _) => done.TrySetResult(false);
        var proceed = await done.Task;

        Controls.Remove(setup);
        setup.Dispose();
        if (!proceed) return false;

        _splash.Visible = true;
        _splash.BringToFront();
        _splash.Status = "Starting AURION\u2026";
        return true;
    }

    /// <summary>
    /// Start AURION again, after this copy of it has finished stopping.
    ///
    /// Only ever reached from an update. Everything else that closes the
    /// window means it.
    ///
    /// The new process is told it is a relaunch, and that matters: the
    /// application holds a single-instance mutex, and this one is still
    /// held for the few milliseconds between here and the process
    /// actually exiting. Without the flag the second instance would find
    /// the mutex taken, do what a second double-click should do - raise
    /// the window that already exists - and exit, leaving the trader
    /// with nothing. See Program.Main: --relaunch waits for the mutex
    /// instead of standing down.
    ///
    /// UseShellExecute, so the new process is not a child of this one
    /// and does not inherit its handles or die with it.
    /// </summary>
    private void RelaunchAurion()
    {
        try
        {
            var exe = Environment.ProcessPath;
            if (string.IsNullOrWhiteSpace(exe) || !File.Exists(exe))
            {
                exe = Path.Combine(_installDir, "AURION.exe");
            }
            if (!File.Exists(exe))
            {
                Note("relaunch skipped: cannot find the executable to start");
                return;
            }
            Process.Start(new ProcessStartInfo
            {
                FileName = exe,
                Arguments = "--relaunch",
                WorkingDirectory = _installDir,
                UseShellExecute = true,
            });
            Note("relaunch started after update");
        }
        catch (Exception ex)
        {
            // A failed relaunch must never become a window that will not
            // close: the update is already installed and the trader can
            // open AURION themselves. It is logged so support can see it.
            Note("relaunch failed: " + ex.Message);
        }
    }

    /// <summary>One line into data\logs\window.log, and never fail writing it.</summary>
    private void Note(string text)
    {
        try
        {
            var log = Path.Combine(_installDir, "data", "logs", "window.log");
            Directory.CreateDirectory(Path.GetDirectoryName(log)!);
            File.AppendAllText(log, $"{DateTime.Now:u}  {text}{Environment.NewLine}");
        }
        catch
        {
            // Logging must never be the reason a first run stops.
        }
    }

    /// <summary>
    /// Runs the application's own launcher, hidden, and lets it do its job.
    /// </summary>
    /// <returns>The launcher process, or null when it could not be started.</returns>
    private Process? StartDesk()
    {
        var starter = Path.Combine(_installDir, "start-aurion.cmd");
        if (!File.Exists(starter))
        {
            MessageBox.Show(this,
                $"AURION is not installed correctly:\n\n{starter} is missing.\n\n" +
                "Use Settings > Apps > AURION > Modify > Repair to restore it.",
                "AURION", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
            return null;
        }

        var psi = new ProcessStartInfo
        {
            FileName = starter,
            WorkingDirectory = _installDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
        };

        // The desk lives in this window, so tell start-aurion.cmd not to open a
        // browser tab as well. The variable is honoured by the application's own
        // script; when it is absent the script behaves exactly as it always did.
        psi.Environment["AURION_NO_BROWSER"] = "1";

        // Who owns this AURION.
        //
        // The desk watches this pid (see watchOwner in backend/src/index.js).
        // "End task", taskkill /F and a crash all end this window without
        // running a line of its code, and until now that left the desk and
        // the engine running behind a window that no longer existed - the
        // product was still trading, still holding port 8080, and nothing
        // in it had noticed. A pid is all the desk needs to tell that its
        // window has gone and to shut itself and the engine down with it.
        psi.Environment["AURION_OWNER_PID"] =
            Environment.ProcessId.ToString(System.Globalization.CultureInfo.InvariantCulture);

        // A child inherits this process's environment, and this process's
        // environment was captured before setup installed anything. Rebuild
        // PATH from the registry so the launcher sees the Python that was
        // installed four seconds ago, and add AURION's own Node to it.
        psi.Environment["PATH"] = CurrentPath();

        try
        {
            return Process.Start(psi);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, $"AURION could not be started:\n\n{ex.Message}",
                "AURION", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
            return null;
        }
    }

    /// <summary>PATH as the registry has it now, plus AURION's private Node.</summary>
    private string CurrentPath()
    {
        var parts = new List<string>();
        foreach (var scope in new[] { EnvironmentVariableTarget.Machine, EnvironmentVariableTarget.User })
        {
            try
            {
                var value = Environment.GetEnvironmentVariable("PATH", scope);
                if (!string.IsNullOrWhiteSpace(value)) parts.Add(value);
            }
            catch
            {
                // An unreadable scope falls back to what this process already has.
            }
        }
        // Appended, never substituted. The registry copy is read to pick up
        // a runtime installed seconds ago, not to decide what the launcher
        // is allowed to find - and handing a child a PATH with this
        // process's own entries removed is the same mistake :REFRESHPATH
        // made in start-aurion.cmd, where it left the machine unable to
        // locate powershell.exe.
        parts.Insert(0, Environment.GetEnvironmentVariable("PATH") ?? "");

        // Both of AURION's own runtimes, so the launcher finds them even
        // when nothing on this machine has ever heard of them.
        parts.Add(Path.Combine(_installDir, "runtime", "node"));
        parts.Add(Path.Combine(_installDir, "runtime", "python"));
        parts.Add(Path.Combine(_installDir, "runtime", "python", "Scripts"));

        return string.Join(';', parts.Where(p => p.Length > 0).Distinct());
    }

    /// <summary>How long each log was when this run started.</summary>
    private readonly Dictionary<string, long> _logMarks = new();

    private string LogPath(string name) => Path.Combine(_installDir, "data", "logs", name);

    /// <summary>
    /// Remember where each log ends, so a failure can quote this run only.
    ///
    /// engine.log and desk.log are appended to, never truncated. Quoting
    /// their last few lines meant quoting a successful start from three
    /// weeks ago and presenting it as the reason today's run failed.
    /// </summary>
    private void MarkLogs()
    {
        foreach (var name in new[] { "engine.log", "desk.log", "setup.log", "python-install.log" })
        {
            try
            {
                var path = LogPath(name);
                _logMarks[name] = File.Exists(path) ? new FileInfo(path).Length : 0L;
            }
            catch
            {
                _logMarks[name] = 0L;
            }
        }
    }

    /// <summary>Whatever this run appended to one log, trimmed to fit a dialog.</summary>
    private string NewIn(string name, int maxLines)
    {
        try
        {
            var path = LogPath(name);
            if (!File.Exists(path)) return "";

            var from = _logMarks.TryGetValue(name, out var mark) ? mark : 0L;
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            if (stream.Length <= from) return "";
            stream.Position = from;

            using var reader = new StreamReader(stream);
            var lines = reader.ReadToEnd()
                .Split('\n')
                .Select(l => l.TrimEnd('\r'))
                .Where(l => l.Trim().Length > 0)
                .ToList();
            return lines.Count == 0 ? "" : string.Join(Environment.NewLine, lines.TakeLast(maxLines));
        }
        catch
        {
            return "";
        }
    }

    /// <summary>
    /// Everything known about why the desk is not answering.
    ///
    /// Written for somebody who cannot be asked to open a log: what this run
    /// actually printed, which interpreters were used, and - the single most
    /// common cause that no log will ever mention - what else is holding
    /// port 8080.
    /// </summary>
    private string Diagnosis(int? launcherExitCode)
    {
        var parts = new List<string>();

        var engine = NewIn("engine.log", 6);
        var desk = NewIn("desk.log", 6);
        var setup = NewIn("setup.log", 8);

        if (engine.Length > 0) parts.Add("The engine said:" + Environment.NewLine + engine);
        if (desk.Length > 0) parts.Add("The desk said:" + Environment.NewLine + desk);

        if (engine.Length == 0 && desk.Length == 0)
        {
            parts.Add("Neither the engine nor the desk wrote anything this time, "
                      + "so they did not get as far as starting.");

            // Which makes setup.log the only account of what did happen.
            // Leaving it out was how a failure got reported as four facts
            // and no reason.
            if (setup.Length > 0)
            {
                parts.Add("Setup said:" + Environment.NewLine + setup);
            }

            // python.org's bundle only speaks when asked to, and only here.
            var pythonInstall = NewIn("python-install.log", 4);
            if (pythonInstall.Length > 0)
            {
                parts.Add("The Python installer said:" + Environment.NewLine + pythonInstall);
            }
            else
            {
                parts.Add("The launcher wrote nothing either, so it stopped before "
                          + "it could choose an interpreter.");
            }
        }

        var runtimes = Runtimes();
        if (runtimes.Length > 0) parts.Add(runtimes);

        var holder = WhoHasDeskPort();
        if (holder.Length > 0) parts.Add(holder);

        if (launcherExitCode is int code && code != 0)
        {
            parts.Add($"The launcher stopped with code {code}.");
        }

        var all = string.Join(Environment.NewLine + Environment.NewLine, parts);
        Note("startup failed. " + all.Replace(Environment.NewLine, " | "));
        return all;
    }

    /// <summary>The interpreters setup recorded, so a wrong one is visible.</summary>
    private string Runtimes()
    {
        try
        {
            var file = Path.Combine(_installDir, "data", "runtime.env");
            if (!File.Exists(file)) return "";
            var lines = File.ReadAllLines(file).Where(l => l.Contains('=')).ToList();
            // Labelled as what it is. This is the file from the last
            // successful setup, not necessarily what this run chose - and
            // reading it as the latter wasted a round trip.
            return lines.Count == 0
                ? ""
                : "Recorded by the last setup (not necessarily what ran now):"
                  + Environment.NewLine + string.Join(Environment.NewLine, lines);
        }
        catch
        {
            return "";
        }
    }

    /// <summary>
    /// Name whatever else is listening on the desk's port.
    ///
    /// No log can report this, because the process that would have written
    /// the log is the one that could not bind. It is also the most common
    /// cause after a missing prerequisite, and the only one the trader can
    /// act on without help.
    /// </summary>
    private string WhoHasDeskPort()
    {
        try
        {
            var deskPort = DeskPort();
            var mine = System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties()
                .GetActiveTcpListeners()
                .Any(e => e.Port == deskPort);
            if (!mine) return $"Nothing is listening on port {deskPort}.";

            /* Something has it. Ask WHAT, rather than assuming.
               "If it were ours the health check would have answered"
               was the assumption, and it was wrong in the one case
               that matters: an AURION desk whose engine is busy
               answers /api/health slowly, this window gave up after
               two seconds, and the trader was told another program
               had the port. The other program was AURION. */
            if (AliveSaysAurion()) 
            {
                return $"An AURION desk is already running on port {deskPort}. "
                     + "This window could not reach it in time, which usually means "
                     + "the machine is busy rather than anything being wrong - "
                     + "closing AURION completely and starting it again will clear it.";
            }

            /* Not fatal any more: the desk steps up to the next free
               port and records it in data\desk-port.txt. Said as a fact
               rather than as a problem, because a trader who sees this
               alongside a working desk should not go hunting. */
            return $"Port {deskPort} is held by another program, so AURION's desk "
                 + "moves to the next free port on its own.";
        }
        catch
        {
            return "";
        }
    }

    /// <summary>Does whatever holds the port say it is an AURION desk?</summary>
    private bool AliveSaysAurion()
    {
        try
        {
            using var slow = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
            var body = slow.GetStringAsync(AliveUrl).GetAwaiter().GetResult();
            return body.Contains("\"AURION\"") && body.Contains("desk");
        }
        catch
        {
            return false;
        }
    }

    private async Task<bool> DeskIsAnsweringAsync()
    {
        // The cheap probe first - see AliveUrl.
        try
        {
            using var r = await _http.GetAsync(AliveUrl, HttpCompletionOption.ResponseHeadersRead);
            if (r.IsSuccessStatusCode) return true;
        }
        catch
        {
            // Fall through: a desk from before /api/alive existed is
            // still a desk, and an update leaves exactly that window
            // open for one start.
        }

        try
        {
            using var r = await _http.GetAsync(HealthUrl, HttpCompletionOption.ResponseHeadersRead);
            return r.IsSuccessStatusCode;
        }
        catch
        {
            return false;
        }
    }

    private void ShowStartupFailure(string reason = "")
    {
        var logs = Path.Combine(_installDir, "data", "logs");
        _splash.Status = "AURION did not finish starting.";
        _splash.Progress = 0f;

        var said = reason.Trim().Length > 0
            ? "AURION could not start the desk.\n\nFrom this attempt:\n\n" + reason.Trim() + "\n\n"
            : "AURION did not finish starting within three minutes, and nothing "
              + "was written explaining why.\n\n";

        MessageBox.Show(this,
            said +
            "The full logs are here:\n" +
            $"    {Path.Combine(logs, "engine.log")}\n" +
            $"    {Path.Combine(logs, "desk.log")}\n" +
            $"    {Path.Combine(logs, "window.log")}\n\n" +
            "Starting AURION again will check the machine and repair anything missing.",
            "AURION", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    // ------------------------------------------------------------- web view

    /// <summary>Tell the desk whether its window is visible and active right now.</summary>
    private void ReportVisibility(bool? activeOverride = null)
    {
        var hidden = WindowState == FormWindowState.Minimized || !Visible;
        // WebView2 can keep showing a stale or differently-composited
        // backdrop-filter surface after the WinForms host loses activation.
        // Report the host state explicitly: document.visibilityState only says
        // whether a browser tab is hidden, not whether this desktop window is
        // the active Windows window. The desk uses `active:false` to hold one
        // coherent, denser glass material until activation returns.
        var active = !hidden && (activeOverride ?? (Focused || ContainsFocus || Form.ActiveForm == this));
        try
        {
            _view.CoreWebView2?.PostWebMessageAsString(
                "{\"type\":\"visibility\",\"hidden\":" + (hidden ? "true" : "false")
                + ",\"active\":" + (active ? "true" : "false") + "}");
        }
        catch
        {
            // The view may not be ready yet; the next resize will report again.
        }
    }

    /// <summary>
    /// Tell the desk it is being shut down, so it can say so itself.
    ///
    /// Reported as: pressing the X left the desk on screen, looking
    /// live, for the whole of the stop. The native splash that went up
    /// over it is the host's own screen and it is the fallback here -
    /// but the thing the trader is looking at is the desk, and the desk
    /// is what should explain itself, in the desk's own language and
    /// the trader's own words.
    ///
    /// Posted before anything is stopped, and never waited on: a page
    /// that is wedged, or a WebView2 that never finished starting, must
    /// not be able to delay a shutdown by one millisecond.
    ///
    /// Returns true when the message really went to a live page, which
    /// is what ShowStoppingScreen uses to decide whether it needs to
    /// cover the desk with the host's own screen at all.
    /// </summary>
    private bool TellDeskWeAreStopping(string reason)
    {
        try
        {
            var core = _view.CoreWebView2;
            if (core == null) return false;
            _deskStoppingShown = false;
            core.PostWebMessageAsString(
                "{\"type\":\"shutdown\",\"reason\":\"" + Escape(reason ?? "window") + "\"}");
            if (!_view.Visible) return false;

            // Wait for the desk to say the curtain is up, rather than
            // assuming it from the view being visible.
            //
            // The message is posted asynchronously and this returned
            // immediately, so a page that had not yet run a line of its
            // handler still counted as "showing its own screen" - and
            // for that gap nothing anywhere said AURION was stopping.
            //
            // Pumped rather than blocked: this runs on the UI thread
            // during OnFormClosing and the acknowledgement arrives on
            // it, so stopping the thread here would deadlock against
            // the very message it needs. Exactly as
            // AskTheDeskToConfirmShutdown already does, and bounded by
            // the same reasoning - a wedged page must cost a fraction
            // of a second, never the shutdown.
            var until = Environment.TickCount + DeskStoppingAckMs;
            while (!_deskStoppingShown && Environment.TickCount < until)
            {
                Application.DoEvents();
                System.Threading.Thread.Sleep(15);
            }
            return _deskStoppingShown;
        }
        catch
        {
            // No view, or no page. ShowStoppingScreen covers it.
            return false;
        }
    }

    private void RaiseWindow()
    {
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        BringToFront();
    }

    private void OpenSignalFromToast()
    {
        RaiseWindow();
        if (_pendingSymbol.Length == 0) return;
        try
        {
            var payload = "{\"type\":\"open-signal\",\"symbol\":\"" + Escape(_pendingSymbol) +
                          "\",\"timeframe\":\"" + Escape(_pendingTimeframe) + "\"}";
            _view.CoreWebView2?.PostWebMessageAsString(payload);
        }
        catch
        {
            // Raising the window is the important half; navigation is a bonus.
        }
    }

    private static string Escape(string value) =>
        value.Replace("\\", "\\\\").Replace("\"", "\\\"");

    /// <summary>A signal arrived while the window was not visible.</summary>
    private void ShowSignalToast(string title, string body, string symbol, string timeframe,
                                 ToolTipIcon icon = ToolTipIcon.Info)
    {
        _pendingSymbol = symbol ?? "";
        _pendingTimeframe = timeframe ?? "";
        try
        {
            _tray.Visible = true;
            _tray.BalloonTipTitle = string.IsNullOrWhiteSpace(title) ? "AURION" : title;
            _tray.BalloonTipText = body ?? "";
            _tray.BalloonTipIcon = icon;
            _tray.ShowBalloonTip(8000);
        }
        catch
        {
            // A missing notification area is not a reason to fail a signal.
        }
    }

    private async Task ShowDeskAsync()
    {
        // Kept out of the user's own browser profile: their tabs, sign-ins and
        // extensions are never touched, and this window keeps its own state.
        var profile = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "AxiaSoft", "AURION", "Window");
        Directory.CreateDirectory(profile);

        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            if (!Controls.Contains(_view))
            {
                Controls.Add(_view);
                _view.SendToBack();
            }
            await _view.EnsureCoreWebView2Async(env);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            OfferBrowserFallback(
                "The Microsoft Edge WebView2 runtime is missing.\n\n" +
                "It is part of Windows 11 and of every up-to-date Windows 10, so this " +
                "is unusual. AURION will open in your browser instead.\n\n" +
                "To get the window back, install the WebView2 runtime from Microsoft.");
            return;
        }
        catch (Exception ex)
        {
            OfferBrowserFallback($"The AURION window could not be created:\n\n{ex.Message}\n\n" +
                                 "AURION will open in your browser instead.");
            return;
        }

        var core = _view.CoreWebView2;
        core.Settings.AreDefaultContextMenusEnabled = true;
        // Left ON deliberately. This is a local desk, not a kiosk: when a page
        // fails to build, F12 is the only way anyone can say WHY, and a blank
        // window with no console is the worst thing to hand a user.
        core.Settings.AreDevToolsEnabled = true;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsSwipeNavigationEnabled = false;

        // The desk is a local application, not a place to browse from: anything
        // pointing somewhere else opens in the user's real browser.
        core.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            OpenExternally(e.Uri);
        };
        core.NavigationStarting += (_, e) =>
        {
            if (!IsDesk(e.Uri))
            {
                e.Cancel = true;
                OpenExternally(e.Uri);
            }
        };
        core.WebMessageReceived += (_, e) =>
        {
            string raw;
            try { raw = e.TryGetWebMessageAsString(); }
            catch { return; }
            if (string.IsNullOrWhiteSpace(raw)) return;
            // The desk's power button. It is the X reached from the other
            // side and it must mean exactly the same thing, or there would
            // be two kinds of quit and no way to tell which one you used.
            //
            // The desk asks the question and puts its own screen up, so
            // this skips the host's dialog and goes straight to Close(),
            // which runs the one shutdown path in OnFormClosing. Doing the
            // work here instead would be a second teardown to keep in step
            // with the first.
            // "My quit modal is on screen." The X handed the question
            // over; this is the desk saying it has it, which is what
            // lets the host stand down instead of showing its own box.
            // Checked BEFORE the shutdown test: the string "shutdown"
            // is a substring of "ask-shutdown-shown", so the other way
            // round this acknowledgement would quit the application.
            if (raw.Contains("\"ask-shutdown-shown\""))
            {
                _deskAskAcked = true;
                return;
            }

            // "My stopping screen is up." Same reason as the line above,
            // and the same ordering trap: "shutdown" is a substring of
            // "shutdown-shown", so testing for the quit first would turn
            // this acknowledgement into a second teardown.
            if (raw.Contains("\"shutdown-shown\""))
            {
                _deskStoppingShown = true;
                return;
            }

            if (raw.Contains("\"shutdown\""))
            {
                _askedByDesk = true;
                // The desk going quiet from here on is intended, so the
                // navigation watchdog must not treat it as a crash and
                // throw a start-up splash over the screen the desk is
                // already painting. See RetryNavigationAsync.
                _deskSaidStopping = true;
                // Why it is stopping, which until now was read off the
                // wire and thrown away.
                //
                // Reported: "after an update it only shuts down, the desk
                // never comes back, and I want it to open itself again".
                // The desk's own comment says the product closes and
                // opens itself - it posts {"type":"shutdown",
                // "reason":"update"} to say so - but every shutdown
                // arrived here as the same thing as the power button, so
                // an update ended with the application simply gone.
                if (string.Equals(Field(raw, "reason"), "update", StringComparison.OrdinalIgnoreCase))
                {
                    _relaunchAfterStop = true;
                }
                BeginInvoke(new Action(Close));
                return;
            }

            var isSignal = raw.Contains("\"signal\"");
            var isTrade = raw.Contains("\"trade\"");
            // News was posted by the desk and silently dropped here. The
            // calendar reminder has sent {"type":"news", ...} since it was
            // built, this test only knew the other two, and the reminder's
            // Windows notification therefore never existed - not broken in
            // some subtle way, simply never delivered. Reported as "the
            // reminder did not work", and this half of it was the host.
            var isNews = raw.Contains("\"news\"");
            if (!isSignal && !isTrade && !isNews) return;

            // Deliberately a hand-rolled read of a few known fields rather
            // than a JSON dependency: the host has three messages to parse
            // and their shape is defined in app.js and calendar.js.
            //
            // A trade is the one thing worth interrupting someone for, so a
            // losing exit is raised as a warning rather than a notice - the
            // icon is the only part of a balloon tip read at a glance.
            var icon = Field(raw, "level") == "warning" ? ToolTipIcon.Warning : ToolTipIcon.Info;
            // A news reminder carries no symbol, and must not inherit the
            // last signal's: clicking the balloon opens whatever symbol was
            // stashed, so a release about the yen would have opened whatever
            // chart the previous alert happened to name.
            ShowSignalToast(Field(raw, "title"), Field(raw, "body"),
                            isNews ? "" : Field(raw, "symbol"),
                            isNews ? "" : Field(raw, "timeframe"), icon);
        };

        core.DocumentTitleChanged += (_, _) =>
        {
            // The desk's own <title> is "AURION", so appending the product name
            // produced "AURION — AURION" in the title bar and the taskbar
            // tooltip. Only a page that says something else gets a suffix.
            var t = (core.DocumentTitle ?? "").Trim();
            Text = t.Length == 0 || t.Contains("127.0.0.1") || t.Equals("AURION", StringComparison.OrdinalIgnoreCase)
                ? "AURION"
                : $"{t} — AURION";
        };

        // Hold the splash until the desk has actually painted, so the window
        // never shows an empty white frame between the two.
        core.NavigationCompleted += async (_, e) =>
        {
            if (!e.IsSuccess)
            {
                // The desk was not there to answer.
                //
                // This is the blank page that was reported after every
                // update: "when the update finishes an empty html page
                // comes up and I have to press F5". It is WebView2's own
                // error page, shown because the desk's port went away
                // underneath this window while the product was being
                // relaunched - and nothing ever navigated back to it, so
                // the only way out was a manual refresh.
                //
                // A failed navigation is not an ending. The splash goes
                // back up and the page is fetched again the moment the
                // desk answers.
                await RetryNavigationAsync();
                return;
            }
            _splash.Progress = 1f;
            _view.Visible = true;
            _splash.Visible = false;
            ReportVisibility();
        };
        _view.Source = new Uri(DeskUrl);
    }

    /// <summary>True while a failed navigation is being waited out.</summary>
    private bool _renavigating;

    /// <summary>
    /// Wait for the desk to come back, then load the page again.
    ///
    /// Pressing F5 is not something a product should ask of anybody,
    /// and it is not even available to a trader who does not know the
    /// key. The window owns this: it knows the page failed, it already
    /// knows how to ask whether the desk is answering, and it can
    /// navigate itself.
    ///
    /// Polled rather than timed, because a relaunch is not uniform -
    /// the desk has to go down, the files have to be replaced, and the
    /// new one has to open its port. The budget is the same one the
    /// first start gets.
    /// </summary>
    private async Task RetryNavigationAsync()
    {
        if (_renavigating || _stopping || _stopped || _sessionEnding) return;
        // The desk going away because it SAID it was going away is not a
        // navigation failure, and this is where the reported "the loading
        // screen comes up instead of the shutdown screen" came from: an
        // update posts its shutdown, calls /api/host/restart, and the
        // port disappears a moment before the window begins to close -
        // so _stopping was still false, WebView2 raised its error page,
        // and this put the splash up over the desk's own update curtain
        // wearing the face and the words it was left with at the end of
        // start-up.
        if (_deskSaidStopping || _relaunchAfterStop) return;
        _renavigating = true;
        try
        {
            // Back behind the splash. An error page left visible while
            // this runs is the same blank window with a spinner nobody
            // can see.
            _view.Visible = false;
            _splash.Visible = true;
            // ...and it has to say what it is really doing. The panel
            // keeps its last status, so without this line a reconnect
            // reads "Loading the desk..." - a sentence about a start-up
            // that finished minutes ago.
            _splash.ShuttingDown = false;
            _splash.Status = "Reconnecting to the desk\u2026";
            _splash.Progress = -1f;

            var clock = Stopwatch.StartNew();
            while (clock.Elapsed < StartupBudget)
            {
                if (_stopping || _stopped || _sessionEnding) return;
                await Task.Delay(1500);
                if (!await DeskIsAnsweringAsync()) continue;
                try { _view.CoreWebView2?.Navigate(DeskUrl); }
                catch { /* the next tick tries again */ }
                return;
            }
            // Out of patience. Show the page as it is, error and all,
            // rather than a splash that will never finish: whatever
            // WebView2 says about the failure is more use than nothing.
            _view.Visible = true;
            _splash.Visible = false;
            ReportVisibility();
        }
        finally
        {
            _renavigating = false;
        }
    }

    // What counts as "still the desk" and may therefore stay in the window.
    //
    // This used to be `u.IsLoopback || scheme is data/blob/about`, and
    // Uri.IsLoopback does not mean what it reads like. In the .NET runtime
    // (Uri.cs, CreateHostStringHelper) a file: URI with a drive letter is
    // BasicHostType + DosPath, which sets host = string.Empty, and the next
    // branch is "A empty host would count for a loopback" -> loopback = true.
    // So file:///C:/Windows/System32/calc.exe was IsLoopback, was IsDesk,
    // and NavigationStarting therefore did NOT cancel it: the whole file:
    // scheme was inside the containment boundary.
    //
    // OpenExternally below already refuses anything that is not http, https
    // or mailto. That is the disposal; this is the containment test, and it
    // had no allowlist of its own - the same half-a-boundary shape as the
    // bug its own comment describes. A page-level injection is still needed
    // to reach it, so this is depth rather than an open hole, but it is the
    // line that decides what such an injection is worth.
    //
    // Loopback is now required AND the scheme named, so an empty host
    // cannot stand in for 127.0.0.1. Remote UNC (file://host/share) was
    // never loopback and already fell through to OpenExternally, which
    // refuses it.
    private static bool IsDesk(string uri) =>
        Uri.TryCreate(uri, UriKind.Absolute, out var u) &&
        ((u.IsLoopback && u.Scheme is "http" or "https")
         || u.Scheme is "data" or "blob" or "about");

    private static void OpenExternally(string uri)
    {
        // IsDesk is a containment test; this is the disposal, and it used
        // to have no allowlist at all. UseShellExecute is ShellExecute, so
        // "open it outside" meant file:///C:/.../x.exe, \\host\share\x.exe
        // and every registered protocol handler were LAUNCHED rather than
        // browsed to. Nothing in the desk currently renders an
        // attacker-controlled href, so this closed no open hole - but it
        // decides what a page-level injection would be worth, and the
        // difference is "defaced panel" versus "arbitrary program".
        //
        // Only the three schemes a desk link can legitimately be.
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var parsed)) return;
        if (parsed.Scheme is not ("http" or "https" or "mailto")) return;
        try
        {
            Process.Start(new ProcessStartInfo(parsed.AbsoluteUri) { UseShellExecute = true });
        }
        catch
        {
            // A link we cannot hand over is not worth crashing the desk for.
        }
    }

    private void OfferBrowserFallback(string message)
    {
        MessageBox.Show(this, message, "AURION", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        OpenExternally(DeskUrl);
        Close();
    }

    // ------------------------------------------------------------ placement

    private string PlacementFile => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "AxiaSoft", "AURION", "window.txt");

    private void LoadPlacement()
    {
        try
        {
            if (!File.Exists(PlacementFile)) return;
            var parts = File.ReadAllText(PlacementFile).Split(',');
            if (parts.Length != 5) return;

            var bounds = new Rectangle(
                int.Parse(parts[0]), int.Parse(parts[1]),
                int.Parse(parts[2]), int.Parse(parts[3]));

            // Only restore a position that is still on a connected monitor:
            // an unplugged second screen must not hide the window off-desktop.
            if (!Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(bounds))) return;

            StartPosition = FormStartPosition.Manual;
            Bounds = bounds;
            if (parts[4] == "max") WindowState = FormWindowState.Maximized;
        }
        catch
        {
            // A corrupt placement file just means "use the default size".
        }
    }

    private void SavePlacement()
    {
        try
        {
            var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            var state = WindowState == FormWindowState.Maximized ? "max" : "normal";
            Directory.CreateDirectory(Path.GetDirectoryName(PlacementFile)!);
            File.WriteAllText(PlacementFile, $"{b.X},{b.Y},{b.Width},{b.Height},{state}");
        }
        catch
        {
            // Remembering the size is a nicety, never a reason to block closing.
        }
    }

    /// <summary>
    /// The window icon, which is also what Windows shows on the taskbar button
    /// and in Alt+Tab. Form.Icon does NOT inherit the executable's icon, so
    /// leaving it unset gives the stock WinForms placeholder.
    /// </summary>
    /// <summary>The logo for the splash, taken from the same embedded icon as
    /// the window icon so there is only ever one source of the mark.</summary>
    private static Image? SplashMark()
    {
        try
        {
            var icon = LoadIcon();
            if (icon is null) return null;
            using var sized = new Icon(icon, new Size(128, 128));
            return sized.ToBitmap();
        }
        catch
        {
            return null;
        }
    }

    /// <summary>Pull one string field out of the desk's small JSON message.</summary>
    private static string Field(string json, string name)
    {
        var key = "\"" + name + "\":\"";
        var at = json.IndexOf(key, StringComparison.Ordinal);
        if (at < 0) return "";
        at += key.Length;
        var sb = new System.Text.StringBuilder();
        for (var i = at; i < json.Length; i++)
        {
            var c = json[i];
            if (c == '\\' && i + 1 < json.Length) { sb.Append(json[++i]); continue; }
            if (c == '"') break;
            sb.Append(c);
        }
        return sb.ToString();
    }

    private static Icon? LoadIcon()
    {
        // The .ico carries 256/128/64/48/32/24/16 frames, so Windows can pick
        // the right one for the taskbar, the title bar and the task switcher.
        try
        {
            using var stream = typeof(AppWindow).Assembly.GetManifestResourceStream("AURION.ico");
            if (stream is not null) return new Icon(stream);
        }
        catch
        {
            // fall through to the executable's own icon
        }

        try
        {
            var exe = Environment.ProcessPath;
            if (exe is not null) return Icon.ExtractAssociatedIcon(exe);
        }
        catch
        {
            // Last resort: WinForms default. Never fail to open over an icon.
        }

        return null;
    }
}
