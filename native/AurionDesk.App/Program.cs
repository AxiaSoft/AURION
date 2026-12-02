using System.Runtime.InteropServices;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;

namespace Aurion.Desk.App;

/*
 * Where the native desk starts.
 *
 * Two things happen here and the order is the interesting part: the
 * desk is booted, and then the window is shown. Not the other way
 * round, and not in parallel - Desk.Boot() is the point at which this
 * process either takes the port or discovers that another AURION desk
 * already has it and stands down, and a window that has already
 * appeared cannot stand down gracefully. The user of a second launch
 * should see the window they already had, not a second one that
 * flashes up and dies.
 *
 * This is also the entry point the XAML generator would normally
 * write. There is no XAML here (see the csproj), so it is written by
 * hand.
 */
public static class Program
{
    [STAThread]
    public static void Main()
    {
        /* A WinExe has nowhere to print. Every step of the start is
           therefore written next to the executable, so that "nothing
           happened" can be read as a file rather than guessed at. The
           cost is a few lines on disk; the alternative cost a whole
           evening. */
        Trace("start");
        AppDomain.CurrentDomain.UnhandledException += (_, e) =>
            Died("on thread " + Environment.CurrentManagedThreadId, e.ExceptionObject as Exception);
        try
        {
            Run();
        }
        catch (Exception e)
        {
            Died("while starting", e);
        }
        Trace("main returned");
    }

    private static void Run()
    {
        /* Required before anything touches XAML, and it is what turns a
           missing Windows App Runtime into a message the user can act
           on rather than a silent failure to start. */
        Anchor();
        XamlCheckProcessRequirements();
        Trace("the Windows App Runtime is there");

        WinRT.ComWrappersSupport.InitializeComWrappers();

        /* Standing down is not vanishing. If an AURION desk already
           holds the port this window attaches to it - the views speak
           to the desk over loopback anyway - and if something else
           holds it, the person is told which port and by what, in a
           box they cannot miss, rather than watching the program exit
           silently with nothing on screen. */
        Desk.StandDown = verdict =>
        {
            var msg = Auth.JsText(verdict["msg"]);
            if ((int)Auth.ToNumber(verdict["exit"]) == 0) return;
            Say("AURION cannot start", msg);
            Environment.Exit(1);
        };

        /* The glass says so here rather than throwing at every panel;
           see Glass.Unavailable. */
        Aurion.Desk.Ui.Glass.Note = Note;

        var desk = Boot();
        Trace(desk is null ? "the desk did not take the port" : "the desk is serving");

        /* The parameter is named, not discarded: `_` as a lambda
           parameter is a real variable, and assigning the app to it
           was the first thing this file got wrong. */
        Application.Start(startup =>
        {
            _ = startup;
            var queue = DispatcherQueue.GetForCurrentThread();
            var context = new DispatcherQueueSynchronizationContext(queue);
            System.Threading.SynchronizationContext.SetSynchronizationContext(context);
            Trace("building the window");
            var app = new AurionApp(desk);
            /* WinUI swallows what OnLaunched throws: the dispatcher
               simply stops and the process leaves with code 0, which
               is exactly the shape of "nothing happened". */
            app.UnhandledException += (_, e) =>
            {
                e.Handled = true;
                Died("in the window", e.Exception);
            };
        });
        Trace("the window loop ended");
    }

    /// <summary>
    /// Point the desk at the installation, not at the folder the
    /// executable happens to sit in.
    ///
    /// Paths.Root defaults to AppContext.BaseDirectory, which for a
    /// published build is publish\ - a directory with no config\,
    /// no lang\, no data\ and, fatally, no backend\src\access_db.py.
    /// The desk then ran with default settings, wrote its logs
    /// somewhere nobody was looking, and could not touch its own
    /// database: every account route failed with "access_db empty:
    /// can't open file ...\publish\backend\src\access_db.py", which
    /// reached the trader as "Request failed" on the licence gate.
    ///
    /// EngineSupervisor.Home() already knows how to find the
    /// installation - it looks for engine\main.py, walking up and
    /// honouring AURION_ROOT - and it is the same answer the engine
    /// is started from, so the window and the engine cannot disagree
    /// about which installation this is. When nothing is found the
    /// default stands: a developer running from bin\ is not broken.
    /// </summary>
    private static void Anchor()
    {
        try
        {
            var home = Aurion.Desk.EngineSupervisor.Home();
            if (!string.IsNullOrEmpty(home) && home != Paths.Root)
            {
                Paths.Root = home!;
                Trace("the installation is at " + home);
            }
        }
        catch (Exception e)
        {
            Trace("could not locate the installation: " + e.Message);
        }
    }

    /// <summary>
    /// Start the desk, and say plainly if it could not start.
    ///
    /// A desk that stood down because another one holds the port has
    /// already exited inside Boot(); anything else that goes wrong is
    /// reported rather than swallowed, because the window on its own -
    /// an empty frame that never loads - is the single least
    /// informative thing this program could show.
    /// </summary>
    private static object? Boot()
    {
        try
        {
            return Desk.Boot();
        }
        catch (Exception e)
        {
            var said = $"the desk could not start: {e.GetType().Name}: {e.Message}";
            Desk.LogLine(said);
            Say("AURION cannot start", said);
            Environment.Exit(1);
            return null;
        }
    }

    /// <summary>
    /// Run work that was started by an event, and let nothing out.
    ///
    /// An `async void` handler - which is what an async lambda on a
    /// Click or a Tick becomes - has nowhere to put an exception. It
    /// goes to the thread it resumed on, and if that is not the UI
    /// thread the window's own handler never sees it: the domain
    /// handler does, and the domain handler cannot stop the process
    /// ending. One poll that throws should not close a desk somebody
    /// is trading on, so every handler goes through here.
    /// </summary>
    public static async void Safely(Func<Task> work)
    {
        try { await work(); }
        catch (Exception e) { Note($"a handler failed: 0x{e.HResult:X8} {e}"); }
    }

    /// <summary>
    /// The same, for work that is not asynchronous. XAML raises Loaded
    /// and Click itself, so what escapes a handler escapes into the
    /// framework.
    /// </summary>
    public static void Guarded(Action work)
    {
        try { work(); }
        catch (Exception e) { Note($"a handler failed: 0x{e.HResult:X8} {e}"); }
    }

    /// <summary>The same record, for the window to write its own steps into.</summary>
    public static void Note(string step)
    {
        if (step == Up) _up = true;
        Trace(step);
    }

    /// <summary>The step after which a fault is no longer fatal.</summary>
    public const string Up = "the window is up";

    private static bool _up;

    /// <summary>Write one line of the start sequence next to the exe.</summary>
    private static void Trace(string step)
    {
        try
        {
            var where = Path.Combine(AppContext.BaseDirectory, "aurion-start.log");
            File.AppendAllText(where,
                $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {step}{Environment.NewLine}");
        }
        catch { /* a trace that cannot be written must not be the fault */ }
    }

    /// <summary>
    /// The end of a start that did not work: on the record, and on the
    /// screen, with the type and the stack - because the one thing a
    /// person cannot act on is a program that simply is not there.
    /// </summary>
    private static void Died(string when, Exception? e)
    {
        /* Everything about it, not a summary: ToString() carries the
           inner exceptions and the HResult, and a COMException without
           its HResult is a sentence that says "error". */
        var said = e is null
            ? $"AURION stopped {when}, and said nothing about why."
            : $"AURION stopped {when}.{Environment.NewLine}{Environment.NewLine}"
                + $"HRESULT 0x{e.HResult:X8}{Environment.NewLine}{e}";
        Trace(said.Replace(Environment.NewLine, " | "));

        /* Once the window is on screen it stays on screen. A poll that
           throws, a frame that arrives late, a socket that dies - none
           of those is a reason to take away a desk somebody is looking
           at, and the record has the fault either way. Before the
           window exists there is nothing to keep, so it is said out
           loud and the process ends. */
        if (_up) return;
        Say("AURION cannot start", said);
        Environment.Exit(1);
    }

    /// <summary>
    /// Say it on the screen. Before Application.Start there is no
    /// window to put a message in, and this is a WinExe - so console
    /// output goes nowhere a person will ever look.
    /// </summary>
    private static void Say(string title, string text)
    {
        try { MessageBoxW(IntPtr.Zero, text, title, 0x00000010 /* MB_ICONERROR */); }
        catch { /* a machine that cannot show a box is past helping */ }
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int MessageBoxW(IntPtr owner, string text, string caption, uint type);

    [DllImport("Microsoft.ui.xaml.dll")]
    private static extern void XamlCheckProcessRequirements();
}
