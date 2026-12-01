using System.Text;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/// <summary>
/// Who owns this installation.
///
/// The owner's address is pinned in two places on purpose: in the
/// config, where it can be read and written like anything else, and in
/// <c>config/owner.gmail</c>, a one-line file that survives a config
/// being replaced or reset. The config wins when both are present; the
/// file is the fallback that makes "reset the settings" not the same as
/// "become the owner".
///
/// Only part of this module is ported. <c>shouldClaimOwner</c> and
/// <c>publicState</c> both reach into auth.js for the user list, which
/// is still JavaScript, so they are left there - see
/// docs/NATIVE-MIGRATION.md.
/// </summary>
public static class Owner
{
    /// <summary>The one-line file that outlives a config reset.</summary>
    public static string File_ => Path.Combine(Paths.Root, "config", "owner.gmail");

    /// <summary>
    /// The first line of the pinned file, or "" for anything unreadable.
    /// Never throws: a missing or locked file means "not pinned", which
    /// is a state the caller already handles.
    /// </summary>
    public static string ReadFileGmail()
    {
        try
        {
            if (!System.IO.File.Exists(File_)) return "";
            var text = System.IO.File.ReadAllText(File_, new UTF8Encoding(false));
            /* split(/\r?\n/)[0] - the FIRST line, and a file with no
               newline at all is one line. Not ReadLines().First(),
               which throws on an empty file where JavaScript gives "". */
            var cut = text.IndexOf('\n');
            var first = cut < 0 ? text : text.Substring(0, cut);
            if (first.EndsWith("\r", StringComparison.Ordinal)) first = first.Substring(0, first.Length - 1);
            return JsTrim(first);
        }
        catch
        {
            return "";
        }
    }

    /// <summary>
    /// The address if it is a Gmail address, "" otherwise. Anything
    /// else - a phone number, a username, a different mail provider -
    /// is not an owner identity and is rejected rather than coerced.
    /// </summary>
    public static string NormalizeGmail(string? raw)
    {
        var ident = Identity.NormalizeIdentity(raw);
        if (ident is null || ident.Type != "gmail") return "";
        return ident.Value;
    }

    /// <summary>The pinned owner address: config first, then the file.</summary>
    public static string LockedOwnerGmail()
    {
        var cfg = Config.Load();
        var fromCfg = NormalizeGmail((cfg["owner"] as JsonObject)?["gmail"]?.ToString() ?? "");
        if (fromCfg.Length > 0) return fromCfg;
        return NormalizeGmail(ReadFileGmail());
    }

    /// <summary>
    /// Enough of the address to recognise, not enough to use: two
    /// characters of the local part, then stars, then the whole domain.
    /// </summary>
    public static string MaskGmail(string? gmail)
    {
        var value = gmail ?? "";
        var at = value.IndexOf('@');
        /* at &lt; 1 and not at &lt; 0: an address beginning with "@" has no
           local part to show, and masking nothing would print "***@..."
           as though something had been hidden. */
        if (at < 1) return "";
        var local = value.Substring(0, at);
        var vis = local.Substring(0, Math.Min(2, local.Length));
        return vis + "***@" + value.Substring(at + 1);
    }

    /// <summary>
    /// Pin the owner. Throws <see cref="OwnerGmailException"/> - status
    /// 400 - for anything that is not a Gmail address, because this is
    /// reached from a request handler and the caller turns it into a
    /// response.
    /// </summary>
    public static string LockOwnerGmail(string? raw)
    {
        var gmail = NormalizeGmail(raw);
        if (gmail.Length == 0) throw new OwnerGmailException();

        var cfg = Config.Load();
        var owner = cfg["owner"] as JsonObject;
        var next = new JsonObject();
        if (owner is not null)
        {
            /* { ...(cfg.owner || {}), gmail, locked: true } - the spread
               keeps whatever else was in there, and the two named
               fields are written last and therefore win. */
            foreach (var kv in owner) next[kv.Key] = kv.Value?.DeepClone();
        }
        next["gmail"] = gmail;
        next["locked"] = true;
        cfg["owner"] = next;
        Config.Save(cfg);

        /* MSI installs ship config/ read-only. Clearing the bit before
           overwriting is Windows-only in the JavaScript and stays
           Windows-only here: on Linux the chmod would be a no-op at
           best and a permissions change nobody asked for at worst. */
        try
        {
            if (OperatingSystem.IsWindows() && System.IO.File.Exists(File_))
                System.IO.File.SetAttributes(File_, System.IO.File.GetAttributes(File_) & ~FileAttributes.ReadOnly);
        }
        catch
        {
            /* Best effort, exactly as in the JavaScript - if the write
               below fails, that is the error worth reporting. */
        }

        Directory.CreateDirectory(Path.GetDirectoryName(File_)!);
        System.IO.File.WriteAllText(File_, gmail + "\n", new UTF8Encoding(false));
        return gmail;
    }

    /// <summary>
    /// Whether this identity, registering now, becomes the owner of the
    /// installation. Only a Gmail address, only while there is no owner,
    /// and only the locked one when a Gmail has been locked.
    /// </summary>
    public static bool ShouldClaimOwner(Identity.Ident? ident)
    {
        if (ident is null || ident.Type != "gmail") return false;
        if (!Auth.NeedsOwner()) return false;
        var locked = LockedOwnerGmail();
        if (locked.Length > 0) return ident.Value == locked;
        return true;
    }

    /// <summary>What the login screen is told about ownership. No address
    /// in full: a masked hint is enough to recognise your own.</summary>
    public static JsonObject PublicState()
    {
        var locked = LockedOwnerGmail();
        JsonNode? owner = null;
        foreach (var u in Auth.ListUsers())
        {
            if (u is not null && Auth.Truthy(u["is_owner"])) { owner = u; break; }
        }
        return new JsonObject
        {
            ["needs_owner"] = Auth.NeedsOwner(),
            ["locked"] = locked.Length > 0,
            ["hint"] = locked.Length > 0 ? MaskGmail(locked) : "",
            ["username"] = owner is null ? "" : Auth.JsText(owner["username"]),
        };
    }

    /// <summary>JavaScript's trim(), which also strips U+FEFF.</summary>
    private static string JsTrim(string s) => s.Trim(
        ' ', '\t', '\n', '\r', '\v', '\f', '\u00a0', '\u1680', '\u2000', '\u2001', '\u2002',
        '\u2003', '\u2004', '\u2005', '\u2006', '\u2007', '\u2008', '\u2009', '\u200a',
        '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff');
}

/// <summary>Not a Gmail address. Carries status 400, as the JavaScript does.</summary>
public sealed class OwnerGmailException : Exception
{
    public OwnerGmailException() : base("owner_gmail") { }
    public int Status => 400;
}
