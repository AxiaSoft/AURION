using Windows.UI;

namespace Aurion.Desk.App;

/*
 * The twenty accents the web desk offers, and the one this machine
 * is set to.
 *
 * A free colour picker was offered on the browser first and removed:
 * most hand-picked values either fight the dark surfaces or go muddy
 * in the light theme. A fixed set can be tuned once and trusted, and
 * the same twenty names have to exist here or a trader who set
 * "orchid" in the browser would find a different desk in the window.
 *
 * Only the base stop is kept. The web skin builds gradients from
 * three stops; this window paints flat accents on glass, where a
 * gradient under a backdrop blur reads as a smear rather than as a
 * colour.
 */
public static class Accents
{
    /// <summary>The base colour of each accent, in the web desk's order.</summary>
    public static readonly (string Name, uint Argb)[] All =
    {
        ("aurora", 0xFF3EE0C4),
        ("teal", 0xFF2EC4B6),
        ("emerald", 0xFF34D399),
        ("lime", 0xFFA3E635),
        ("citrus", 0xFFFACC15),
        ("amber", 0xFFE8C07A),
        ("sunset", 0xFFFB923C),
        ("coral", 0xFFFF8A65),
        ("rose", 0xFFFF7D9C),
        ("crimson", 0xFFF43F5E),
        ("magenta", 0xFFE879F9),
        ("orchid", 0xFFC084FC),
        ("violet", 0xFF8B7BFF),
        ("indigo", 0xFF818CF8),
        ("azure", 0xFF4CC9F0),
        ("sky", 0xFF38BDF8),
        ("ice", 0xFFA5F3FC),
        ("steel", 0xFF94A3B8),
        ("sand", 0xFFD6C7A1),
        ("graphite", 0xFFCBD5E1),
    };

    /// <summary>
    /// The accent this desk is set to, or null for the theme's own.
    ///
    /// Null rather than a default colour on purpose: a desk that has
    /// never been given an accent must look exactly like the theme
    /// its designer compiled, not like the first entry in a list.
    /// </summary>
    public static Color? Chosen()
    {
        var name = Prefs.Text("accent", "");
        if (name.Length == 0) return null;

        foreach (var (candidate, argb) in All)
        {
            if (candidate != name) continue;
            return Color.FromArgb(
                (byte)(argb >> 24), (byte)(argb >> 16), (byte)(argb >> 8), (byte)argb);
        }

        /* A name from a newer build, or a hand-edited file. The
           theme's accent is the right answer, not a crash and not a
           colour the trader did not choose. */
        return null;
    }
}
