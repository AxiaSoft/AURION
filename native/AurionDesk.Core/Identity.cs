using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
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

    /* ---- does this address exist at all ------------------------------ */

    /// <summary>
    /// The one thing in this file that leaves the machine: asking whether
    /// a domain accepts mail. A seam, as in the JavaScript, so a check of
    /// these rules never waits on a nameserver.
    /// </summary>
    public static Func<string, Task<bool>> ResolveMx = DefaultResolveMx;

    public static void ResetMx() => ResolveMx = DefaultResolveMx;

    /// <summary>
    /// identity.proveExists: {ok, type, value, need_otp} or {ok:false, error}.
    /// </summary>
    public static async Task<JsonObject> ProveExists(Ident? ident)
    {
        if (ident is null)
            return new JsonObject { ["ok"] = false, ["error"] = "identity" };
        if (ident.Type == "phone")
        {
            if (!IrPrefix.IsMatch(ident.Value))
                return new JsonObject { ["ok"] = false, ["error"] = "phone_prefix" };
            return new JsonObject
            {
                ["ok"] = true, ["type"] = "phone", ["value"] = ident.Value, ["need_otp"] = true,
            };
        }
        if (ident.Type != "gmail")
            return new JsonObject { ["ok"] = false, ["error"] = "identity" };

        var parts = ident.Value.Split('@');
        var domain = parts.Length > 1 && parts[1].Length > 0 ? parts[1] : "gmail.com";
        bool hasMx;
        try { hasMx = await ResolveMx(domain); }
        catch { hasMx = false; }
        if (!hasMx) return new JsonObject { ["ok"] = false, ["error"] = "mx" };

        var local = parts.Length > 0 ? parts[0] : string.Empty;
        if (local.Length < 6 || local.Length > 30)
            return new JsonObject { ["ok"] = false, ["error"] = "identity" };
        return new JsonObject
        {
            ["ok"] = true, ["type"] = "gmail", ["value"] = ident.Value, ["need_otp"] = true,
        };
    }

    /* A mail exchanger lookup, which the base class library does not
       offer: a DNS query of type MX, by hand, over UDP, to whichever
       resolver this machine is configured to use. Any answer with at
       least one MX record counts; anything else - a refusal, a timeout,
       a resolver that cannot be reached - is "no", which is exactly how
       dns.resolveMx's rejection is read on the other side. */
    private static async Task<bool> DefaultResolveMx(string domain)
    {
        foreach (var server in Resolvers())
        {
            try
            {
                if (await QueryMx(server, domain)) return true;
            }
            catch { /* try the next resolver */ }
        }
        return false;
    }

    private static List<IPAddress> Resolvers()
    {
        var found = new List<IPAddress>();
        try
        {
            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up) continue;
                foreach (var a in nic.GetIPProperties().DnsAddresses)
                {
                    if (a.AddressFamily == AddressFamily.InterNetwork && !found.Contains(a))
                        found.Add(a);
                }
            }
        }
        catch { /* fall through to the public resolvers */ }
        /* Linux containers often report no DNS addresses through the
           interface properties at all; resolv.conf is where they are. */
        try
        {
            if (File.Exists("/etc/resolv.conf"))
            {
                foreach (var line in File.ReadAllLines("/etc/resolv.conf"))
                {
                    var t = line.Trim();
                    if (!t.StartsWith("nameserver", StringComparison.Ordinal)) continue;
                    var bits = t.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
                    if (bits.Length > 1 && IPAddress.TryParse(bits[1], out var ip)
                        && ip.AddressFamily == AddressFamily.InterNetwork && !found.Contains(ip))
                    {
                        found.Add(ip);
                    }
                }
            }
        }
        catch { }
        return found;
    }

    private static async Task<bool> QueryMx(IPAddress server, string domain)
    {
        var query = new List<byte>();
        var id = (ushort)Random.Shared.Next(1, ushort.MaxValue);
        query.Add((byte)(id >> 8));
        query.Add((byte)(id & 0xFF));
        query.AddRange(new byte[] { 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00 });
        foreach (var label in domain.Split('.'))
        {
            var bytes = Encoding.ASCII.GetBytes(label);
            if (bytes.Length == 0 || bytes.Length > 63) continue;
            query.Add((byte)bytes.Length);
            query.AddRange(bytes);
        }
        query.Add(0);
        query.AddRange(new byte[] { 0x00, 0x0F, 0x00, 0x01 }); /* MX, IN */

        using var udp = new UdpClient();
        udp.Client.ReceiveTimeout = 4000;
        await udp.SendAsync(query.ToArray(), query.Count, new IPEndPoint(server, 53));
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        var reply = await udp.ReceiveAsync(cts.Token);
        var buf = reply.Buffer;
        if (buf.Length < 12) return false;
        if (buf[0] != query[0] || buf[1] != query[1]) return false;
        if ((buf[3] & 0x0F) != 0) return false; /* an error, including NXDOMAIN */
        var answers = (buf[6] << 8) | buf[7];
        return answers > 0;
    }
}
