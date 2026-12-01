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
            Desk.LogLine($"the desk could not start: {e.GetType().Name}: {e.Message}");
            return null;
        }
    }

    [DllImport("Microsoft.ui.xaml.dll")]
    private static extern void XamlCheckProcessRequirements();
}
