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
        /* Required before anything touches XAML, and it is what turns a
           missing Windows App Runtime into a message the user can act
           on rather than a silent failure to start. */
        XamlCheckProcessRequirements();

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

        var desk = Boot();

        /* The parameter is named, not discarded: `_` as a lambda
           parameter is a real variable, and assigning the app to it
           was the first thing this file got wrong. */
        Application.Start(startup =>
        {
            _ = startup;
            var queue = DispatcherQueue.GetForCurrentThread();
            var context = new DispatcherQueueSynchronizationContext(queue);
            System.Threading.SynchronizationContext.SetSynchronizationContext(context);
            _ = new AurionApp(desk);
        });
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
