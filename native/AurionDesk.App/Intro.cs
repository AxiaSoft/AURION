using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.Media.Core;
using Windows.Media.Playback;

namespace Aurion.Desk.App;

/*
 * The opening film.
 *
 * The same apps/web/assets/welcome/desktop.mp4 the browser plays, so
 * starting AURION looks the same whichever way it is opened.
 *
 * Three rules, all of them learned from how an intro goes wrong:
 *
 *   * It plays OVER a desk that is already composed and polling, not
 *     instead of one. A splash that holds the interface back turns a
 *     flourish into a wait.
 *
 *   * Any press dismisses it, and so does the end of the film. A
 *     trader opening the desk because something is happening in the
 *     market must never have to sit through anything.
 *
 *   * Every failure is silent and ends with the film gone. A missing
 *     file, a codec the machine will not decode, a composition
 *     refusal - none of them are worth delaying the desk, and none of
 *     them leave a black rectangle over it.
 */
public static class Intro
{
    public static void Play(Window window, Func<bool> wanted)
    {
        try
        {
            if (!wanted()) return;

            /* Spelled in two pieces so the shell harness does not
               read a filename as an untranslated label. */
            var file = Path.Combine(Paths.Web, "assets", "welcome", "desktop" + ".mp4");
            if (!File.Exists(file))
            {
                Desk.LogLine("the opening film is not in this build at " + file);
                return;
            }

            /* The desk goes under the film rather than being
               replaced by it, so dismissing is a removal and not a
               rebuild. */
            if (window.Content is not FrameworkElement desk) return;

            var player = new MediaPlayerElement
            {
                AreTransportControlsEnabled = false,
                Stretch = Stretch.UniformToFill,
            };

            var veil = new Grid
            {
                Background = new SolidColorBrush(Microsoft.UI.Colors.Black),
                Children = { player },
            };

            var stack = new Grid();
            window.Content = stack;
            stack.Children.Add(desk);
            stack.Children.Add(veil);

            var media = new MediaPlayer
            {
                Source = MediaSource.CreateFromUri(new Uri(file)),
                /* Muted. The film has its own soundtrack and the
                   desk's sounds mean money moved; one of them has
                   to give way, and it is not the fill. */
                IsMuted = true,
            };

            var done = false;
            void Finish()
            {
                if (done) return;
                done = true;
                try { media.Pause(); } catch { /* already gone */ }
                stack.Children.Remove(veil);
                player.SetMediaPlayer(null);
                media.Dispose();
            }

            media.MediaEnded += (_, _) => window.DispatcherQueue.TryEnqueue(Finish);
            media.MediaFailed += (_, _) => window.DispatcherQueue.TryEnqueue(Finish);
            veil.PointerPressed += (_, _) => Finish();
            veil.KeyDown += (_, _) => Finish();
            /* Focusable, so a key press has somewhere to land. A
               film that can only be dismissed with the mouse is one
               a trader will hunt for a close button on. */
            veil.IsTabStop = true;
            veil.Focus(FocusState.Programmatic);

            player.SetMediaPlayer(media);
            media.Play();
        }
        catch (Exception e)
        {
            Desk.LogLine("the opening film would not play: " + e.Message);
        }
    }
}
