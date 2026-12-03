using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

namespace Aurion.Window;

internal static class Program
{
    // One desk, one window. A second double-click on the shortcut should raise
    // the window that is already open instead of starting a second stack.
    private const string MutexName = @"Local\AxiaSoft.AURION.Window";

    // Without an explicit AppUserModelID Windows groups the window under the
    // generic host process and a pinned taskbar item can lose the AURION icon.
    private const string AppUserModelId = "AxiaSoft.AURION.Desk";

    /// <summary>
    /// How long a relaunch waits for the instance it is replacing.
    ///
    /// Generous: the copy that asked for this is shutting a trading desk
    /// down - persisting settings, waiting for the engine to let go of
    /// MetaTrader, freeing port 8080 - and that is measured in seconds,
    /// not milliseconds.
    /// </summary>
    private const int RelaunchWaitMs = 60000;

    [STAThread]
    private static void Main(string[] args)
    {
        // `AURION.exe --setup` runs the first-run check on its own and then
        // exits. It is what support asks for when a trader says the desk
        // will not start: it answers "what is this machine missing" in ten
        // seconds without booting the engine, and it is the same screen the
        // app shows itself on a bare machine.
        var setupOnly = args.Any(a =>
            string.Equals(a, "--setup", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(a, "/setup", StringComparison.OrdinalIgnoreCase));

        try { SetCurrentProcessExplicitAppUserModelID(AppUserModelId); }
        catch { /* older Windows: the window icon is still correct */ }

        // AURION restarting itself at the end of an update.
        //
        // The copy that asked for this is still exiting when we get
        // here, so it still holds the single-instance mutex. Without
        // this flag we would do exactly what a second double-click
        // should do - raise the window that already exists and stand
        // down - and the trader would be left with no desk at all,
        // which is the reported "after an update it only shuts down and
        // never comes back". See AppWindow.RelaunchAurion.
        var relaunching = args.Any(a =>
            string.Equals(a, "--relaunch", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(a, "/relaunch", StringComparison.OrdinalIgnoreCase));

        using var single = new Mutex(initiallyOwned: true, MutexName, out bool isFirst);
        if (!isFirst && relaunching && !setupOnly)
        {
            isFirst = WaitForTheOtherInstance(single);
        }
        if (!isFirst && !setupOnly)
        {
            RaiseExistingWindow();
            return;
        }

        // A desk must not greet a trader with a .NET crash dialog and a wall of
        // loaded assemblies. Anything unhandled is logged next to the app and
        // shown as one readable sentence; the window survives where it can.
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => ReportFault(e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, e) => ReportFault(e.ExceptionObject as Exception);

        ApplicationConfiguration.Initialize();
        Application.Run(new AppWindow(setupOnly));
    }

    /// <summary>
    /// Wait for the instance we are replacing to let go, and say whether it did.
    ///
    /// Bounded, because the alternative to giving up is a process that
    /// never shows a window and never exits. If the wait runs out the
    /// caller falls back to the ordinary second-instance behaviour,
    /// which at least raises whatever is still on screen.
    ///
    /// An abandoned mutex is the NORMAL outcome here, not an error: the
    /// previous owner holds it until its process ends and never
    /// releases it explicitly, so .NET hands it over by throwing. That
    /// exception IS the handover, and treating it as a failure would
    /// turn the common case into the one that does not work.
    /// </summary>
    private static bool WaitForTheOtherInstance(Mutex single)
    {
        try
        {
            return single.WaitOne(RelaunchWaitMs);
        }
        catch (AbandonedMutexException)
        {
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static void ReportFault(Exception? ex)
    {
        if (ex is null) return;
        try
        {
            var log = Path.Combine(AppContext.BaseDirectory, "data", "logs", "window.log");
            Directory.CreateDirectory(Path.GetDirectoryName(log)!);
            File.AppendAllText(log, $"{DateTime.Now:u}  {ex}{Environment.NewLine}{Environment.NewLine}");
        }
        catch
        {
            // Logging must never be the thing that takes the app down.
        }

        try
        {
            MessageBox.Show(
                "AURION hit an unexpected error:\n\n" + ex.Message +
                "\n\nThe desk usually keeps running. Details were written to" +
                "\ndata\\logs\\window.log",
                "AURION", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        catch
        {
            // Nothing left to do but let it go.
        }
    }

    private static void RaiseExistingWindow()
    {
        try
        {
            var me = Process.GetCurrentProcess();
            foreach (var p in Process.GetProcessesByName(me.ProcessName))
            {
                if (p.Id == me.Id || p.MainWindowHandle == IntPtr.Zero) continue;
                if (IsIconic(p.MainWindowHandle)) ShowWindow(p.MainWindowHandle, SW_RESTORE);
                SetForegroundWindow(p.MainWindowHandle);
                return;
            }
        }
        catch
        {
            // Raising the other window is a courtesy; never fail because of it.
        }
    }

    private const int SW_RESTORE = 9;

    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    private static extern void SetCurrentProcessExplicitAppUserModelID(string appId);
}
