using Microsoft.Windows.AppNotifications;
using Microsoft.Windows.AppNotifications.Builder;
using Windows.Media.Core;
using Windows.Media.Playback;

namespace Aurion.Desk.App;

/*
 * The desk's sounds.
 *
 * Six files in apps/web/assets/sounds, which is the point: the same
 * recording plays in the browser and in this window, so "the ding"
 * means one thing to a trader however they are looking at the desk.
 * Nothing here generates a tone.
 *
 * A sound is never worth an exception. A machine without an audio
 * device, a missing file, a codec the system will not decode - all
 * of them end as a line in the log and a silent desk, because the
 * alternative is a trade notification that takes the window down.
 *
 * One player is kept alive rather than one per sound: a MediaPlayer
 * that is garbage collected mid-playback stops mid-playback, which
 * is how a chime becomes a click.
 */
public static class Chime
{
    private static MediaPlayer? _player;
    private static bool _registered;
    private static readonly object Lock = new();

    /// <summary>
    /// Play a named sound at a share of full volume.
    ///
    /// "none" and a volume of zero are both silence, and both are
    /// ordinary states rather than failures - the trader chose them.
    /// </summary>
    public static void Play(string name, double volume)
    {
        if (name is null or "" or "none") return;
        if (volume <= 0) return;

        var path = Path.Combine(Paths.Web, "assets", "sounds", name + ".ogg");
        if (!File.Exists(path))
        {
            Desk.LogLine($"the sound \"{name}\" is not in this build at {path}");
            return;
        }

        try
        {
            lock (Lock)
            {
                _player ??= new MediaPlayer();
                _player.Volume = Math.Clamp(volume, 0, 1);
                _player.Source = MediaSource.CreateFromUri(new Uri(path));
                _player.Play();
            }
        }
        catch (Exception e)
        {
            /* Logged once per failure, not swallowed: a desk that is
               silently silent is one the trader will trust to make a
               noise it is never going to make. */
            Desk.LogLine($"the sound \"{name}\" would not play: {e.Message}");
        }
    }

    /// <summary>
    /// A Windows notification, for a trade the trader may not be
    /// looking at the desk for.
    ///
    /// Registered lazily on the first one: an unpackaged process
    /// has to tell Windows it exists before it is allowed to raise
    /// a notification, and doing that at start-up would make a
    /// feature the trader may have switched off into a thing the
    /// window has to succeed at before it can open.
    ///
    /// Silent on refusal. A desk that cannot raise a toast has
    /// still played the sound and still has the bell.
    /// </summary>
    public static void Toast(string title, string body)
    {
        try
        {
            lock (Lock)
            {
                if (!_registered)
                {
                    AppNotificationManager.Default.Register();
                    _registered = true;
                }
            }

            var note = new AppNotificationBuilder()
                .AddText(title)
                .AddText(body)
                .BuildNotification();
            AppNotificationManager.Default.Show(note);
        }
        catch (Exception e)
        {
            Desk.LogLine("Windows would not take a notification from this desk: " + e.Message);
        }
    }

    /// <summary>
    /// The sound a trade event should make, from the trader's own
    /// preferences and at their own volume.
    /// </summary>
    public static void Event(string slot)
    {
        var fallback = slot switch
        {
            "entry" => "chime",
            "profit" => "rise",
            "loss" => "fall",
            _ => "soft",
        };
        Play(Prefs.Sound(slot, fallback), Prefs.Figure("volume", 0.6));
    }
}
