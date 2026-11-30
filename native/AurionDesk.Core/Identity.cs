using System.Text.RegularExpressions;

namespace Aurion.Desk;

/*
 * The port of backend/src/identity.js.
 *
 * This file decides who is allowed to exist. Every rule in it is a rule
 * somebody is already registered under, so "slightly different" is not a
 * cosmetic defect here: a stricter port locks existing users out of their
 * own accounts, and a looser one admits identities the rest of the system
 * was never written to handle. The accompanying parity harness therefore
 * asks both sides about several hundred strings rather than a handful.
 *
 * One deliberate non-port: proveExists() does a DNS MX lookup, which is
 * I/O against the live internet and cannot be compared offline. It moves
 * with the code that calls it, in the stage that ports the HTTP layer.
 *
 * A trap worth naming, because it is invisible and would have shipped:
 * in JavaScript `$` matches only at the very end of the string, but in
 * .NET `$` also matches just BEFORE a final newline. Every anchor below
 * is therefore \A ... \z, not ^ ... $. Without that, "admin\n" would have
 * been a valid username here and not in the JavaScript - the parity
 * harness asks about exactly that string.
 */
public static class Identity
{
    public sealed record Ident(string Type, string Value);


/* \d in JavaScript is ASCII 0-9 and nothing else. In .NET it matches
   every Unicode decimal digit, so "۰۹۱۲..." in Persian digits would be a
   valid Iranian mobile number here and not in the JavaScript. Every
   class below is therefore spelled out as [0-9]. (\s differs too: JS
   includes U+FEFF, .NET does not.) */
    private const RegexOptions Opts = RegexOptions.CultureInvariant;

    private static readonly Regex IrPhone =
        new(@"\A(?:0098|\+98|98)?9[0-9]{9}\z", Opts);

    private static readonly Regex Gmail =
        new(@"\A[a-z0-9](?:[a-z0-9._%+\-]{4,28}[a-z0-9])@(?:gmail|googlemail)\.com\z",
            Opts | RegexOptions.IgnoreCase);

    public static readonly Regex IrPrefix =
        new(@"\A09(0[1-5]|1[0-9]|2[0-3]|3[0-9]|9[0-9])[0-9]{7}\z", Opts);

    public static readonly Regex Username =
        new(@"\A[a-z][a-z0-9_]{2,23}\z", Opts | RegexOptions.IgnoreCase);

    private static readonly Regex Phone98 = new(@"\A98[0-9]{10}\z", Opts);
    private static readonly Regex PhoneLocal = new(@"\A09[0-9]{9}\z", Opts);
    private static readonly Regex PhoneIntl = new(@"\A\+989[0-9]{9}\z", Opts);
    private static readonly Regex SpaceOrDash = new(@"[\s\uFEFF\-]", Opts);
    private static readonly Regex NonDigit = new(@"[^0-9]", Opts);

    private static readonly HashSet<string> Reserved = new(StringComparer.Ordinal)
    {
        "admin", "owner", "aurion", "root", "system", "support", "operator",
        "null", "undefined", "login", "register", "profile", "settings",
    };

    /* JavaScript's String.prototype.trim strips the Unicode whitespace set
       plus the line terminators; .NET's Trim() strips char.IsWhiteSpace.
       They agree on everything except U+FEFF, which JS trims and .NET does
       not, so it is removed by hand. */
    private static string JsTrim(string? s) => (s ?? string.Empty).Trim('\uFEFF').Trim();

    public static Ident? NormalizeUsername(string? raw)
    {
        var s = JsTrim(raw).ToLowerInvariant();
        if (s.Length == 0 || !Username.IsMatch(s) || Reserved.Contains(s)) return null;
        return new Ident("username", s);
    }

    public static Ident? NormalizeIdentity(string? raw)
    {
        var s = JsTrim(raw);
        if (s.Length == 0) return null;

        var compact = SpaceOrDash.Replace(s, string.Empty);
        var phone = compact;
        if (phone.StartsWith("0098", StringComparison.Ordinal)) phone = "+98" + phone[4..];
        if (Phone98.IsMatch(phone)) phone = "+" + phone;

        if (PhoneLocal.IsMatch(phone))
            return IrPrefix.IsMatch(phone) ? new Ident("phone", phone) : null;

        if (PhoneIntl.IsMatch(phone))
        {
            var local = "0" + phone[3..];
            return IrPrefix.IsMatch(local) ? new Ident("phone", local) : null;
        }

        var unplussed = compact.StartsWith("+", StringComparison.Ordinal) ? compact[1..] : compact;
        if (IrPhone.IsMatch(unplussed))
        {
            var digits = NonDigit.Replace(compact, string.Empty);
            var local = digits.StartsWith("98", StringComparison.Ordinal) ? "0" + digits[2..] : digits;
            return IrPrefix.IsMatch(local) ? new Ident("phone", local) : null;
        }

        var email = s.ToLowerInvariant();
        if (email.Contains("..", StringComparison.Ordinal)
            || email.StartsWith(".", StringComparison.Ordinal)
            || email.Contains("@.", StringComparison.Ordinal)) return null;

        if (Gmail.IsMatch(email))
            return new Ident("gmail", ReplaceFirst(email, "@googlemail.com", "@gmail.com"));

        return null;
    }

    /* String.prototype.replace with a string pattern replaces the FIRST
       occurrence only; string.Replace in .NET replaces every one. */
    private static string ReplaceFirst(string s, string find, string with)
    {
        var at = s.IndexOf(find, StringComparison.Ordinal);
        return at < 0 ? s : s[..at] + with + s[(at + find.Length)..];
    }

    public static Ident? NormalizeLogin(string? raw) =>
        NormalizeIdentity(raw) ?? NormalizeUsername(raw);

    public static string? IdentityError(string? raw) =>
        NormalizeLogin(raw) is null ? "identity" : null;

    public static string MaskGmail(string? value)
    {
        var s = value ?? string.Empty;
        var at = s.IndexOf('@');
        if (at < 1) return string.Empty;
        return s[..Math.Min(2, at)] + "***@" + s[(at + 1)..];
    }

    public static string MaskPhone(string? value)
    {
        var s = value ?? string.Empty;
        if (s.Length < 7) return s;
        return s[..4] + "***" + s[^2..];
    }
}
