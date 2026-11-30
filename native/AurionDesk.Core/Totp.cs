using System.Security.Cryptography;
using System.Text;

namespace Aurion.Desk;

/// <summary>
/// The port of backend/src/totp.js.
///
/// This module was taken first on purpose. It has no dependencies, so it can
/// move on its own - but more to the point it <em>stores data</em>: a wrapped
/// TOTP secret sitting in a customer's database right now was written by the
/// JavaScript, and if this cannot read it back the migration has locked people
/// out of their own desk. Everything else in stage 1 has the same shape of
/// risk, so the pattern is proved here where the surface is small:
/// native/AurionDesk.Parity feeds both implementations the same inputs and the
/// CI job fails on the first disagreement.
///
/// Where the JavaScript is quirky, the quirk is kept rather than tidied. A
/// port that improves on the original is a port that behaves differently, and
/// "differently" is the one thing a replacement is not allowed to be.
/// </summary>
public static class Totp
{
    private const string Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    /// <summary>RFC 4648 base32, no padding - matches b32encode.</summary>
    public static string Base32Encode(ReadOnlySpan<byte> input)
    {
        var bits = 0;
        var value = 0;
        var sb = new StringBuilder();
        foreach (var b in input)
        {
            value = (value << 8) | b;
            bits += 8;
            while (bits >= 5)
            {
                sb.Append(Alphabet[(value >> (bits - 5)) & 31]);
                bits -= 5;
            }
        }
        if (bits > 0) sb.Append(Alphabet[(value << (5 - bits)) & 31]);
        return sb.ToString();
    }

    /// <summary>
    /// Matches b32decode, including its strictness: whitespace and trailing
    /// '=' are dropped, anything else outside A-Z2-7 throws rather than being
    /// silently skipped. A lenient decoder here would accept a mistyped secret
    /// and then quietly never match a code.
    /// </summary>
    public static byte[] Base32Decode(string? text)
    {
        var upper = (text ?? string.Empty).ToUpperInvariant();
        var sb = new StringBuilder(upper.Length);
        foreach (var ch in upper)
        {
            /* JavaScript's \s, near enough: the characters a human can paste
               out of an authenticator app without meaning to. */
            if (ch is ' ' or '\t' or '\n' or '\r' or '\f' or '\v' or '\u00a0') continue;
            sb.Append(ch);
        }
        var input = sb.ToString().TrimEnd('=');
        if (input.Length == 0) throw new FormatException("empty base32");

        foreach (var ch in input)
        {
            var okLetter = ch is >= 'A' and <= 'Z';
            var okDigit = ch is >= '2' and <= '7';
            if (!okLetter && !okDigit) throw new FormatException("invalid base32 character");
        }

        var bits = 0;
        var value = 0;
        var outBytes = new List<byte>(input.Length * 5 / 8 + 1);
        foreach (var ch in input)
        {
            value = (value << 5) | Alphabet.IndexOf(ch);
            bits += 5;
            if (bits >= 8)
            {
                outBytes.Add((byte)((value >> (bits - 8)) & 255));
                bits -= 8;
            }
        }
        /* Leftover bits are discarded, exactly as the JavaScript discards
           them - a base32 string whose length is not a multiple of 8 carries
           padding bits that are not data. */
        return outBytes.ToArray();
    }

    /// <summary>HMAC-SHA1 one-time password for a counter (RFC 4226).</summary>
    public static string Hotp(byte[] secret, long counter)
    {
        var buf = new byte[8];
        /* The JavaScript writes two big-endian 32-bit halves; the same eight
           bytes, written the way the RFC asks for them. */
        for (var i = 7; i >= 0; i--)
        {
            buf[i] = (byte)(counter & 0xff);
            counter >>= 8;
        }

        var mac = HMACSHA1.HashData(secret, buf);
        var off = mac[^1] & 0xf;
        var code = ((mac[off] & 0x7f) << 24
                    | mac[off + 1] << 16
                    | mac[off + 2] << 8
                    | mac[off + 3]) % 1000000;
        return code.ToString("D6");
    }

    /// <summary>The code for a given moment. <paramref name="atMs"/> is Unix milliseconds.</summary>
    public static string TotpAt(byte[] secret, int step, long atMs)
        => Hotp(secret, (long)Math.Floor(atMs / 1000.0 / step));

    public static string GenerateSecret() => Base32Encode(RandomNumberGenerator.GetBytes(20));

    /// <summary>
    /// Accepts a code within <paramref name="window"/> steps either side of
    /// now, which is what lets a phone whose clock is a few seconds out still
    /// work. The comparison is fixed-time: a code is a secret for thirty
    /// seconds, and an early-exit compare leaks how much of it was right.
    /// </summary>
    public static bool Verify(string? secretB32, string? code, int window = 1, long? nowMs = null)
    {
        byte[] secret;
        try { secret = Base32Decode(secretB32); }
        catch { return false; }
        if (secret.Length == 0) return false;

        var want = (code ?? string.Empty).Where(c => !char.IsWhiteSpace(c)).ToArray();
        if (want.Length != 6 || !want.All(char.IsAsciiDigit)) return false;
        var wantStr = new string(want);

        var ms = nowMs ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var t = (long)Math.Floor(ms / 1000.0 / 30.0);
        var hit = false;
        for (var w = -window; w <= window; w++)
        {
            var candidate = TotpAt(secret, 30, (t + w) * 30000);
            /* No break on success: leaving the loop early tells an observer
               which step matched, and the loop is six string comparisons. */
            hit |= CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(candidate), Encoding.UTF8.GetBytes(wantStr));
        }
        return hit;
    }

    /// <summary>The otpauth:// URI an authenticator app scans.</summary>
    public static string OtpAuth(string secretB32, string account, string issuer = "AURION")
    {
        var label = Uri.EscapeDataString(issuer + ":" + account);
        /* Hand-built, in this order, because the JavaScript builds it with
           URLSearchParams and the query string has to come out character for
           character the same - an authenticator does not care, but a parity
           check that compares strings does. */
        var query = string.Join("&", new[]
        {
            "secret=" + FormEncode(secretB32),
            "issuer=" + FormEncode(issuer),
            "algorithm=SHA1",
            "digits=6",
            "period=30",
        });
        return $"otpauth://totp/{label}?{query}";
    }

    /// <summary>
    /// application/x-www-form-urlencoded, which is what URLSearchParams
    /// produces - notably a space becomes '+', not "%20".
    /// </summary>
    private static string FormEncode(string value)
    {
        var sb = new StringBuilder();
        foreach (var b in Encoding.UTF8.GetBytes(value))
        {
            var c = (char)b;
            if (c is (>= 'A' and <= 'Z') or (>= 'a' and <= 'z') or (>= '0' and <= '9')
                || c is '*' or '-' or '.' or '_') sb.Append(c);
            else if (c == ' ') sb.Append('+');
            else sb.Append('%').Append(((int)b).ToString("X2"));
        }
        return sb.ToString();
    }

    /* ------------------------------------------------------------------ *
     * At-rest wrapping.
     *
     * The salt, the iteration count, the cipher and the "iv.tag.cipher" hex
     * layout are all fixed by what is already written in customers' files.
     * None of them can be modernised here, however much 100k PBKDF2 rounds
     * looks like a number worth raising: the first thing this code has to do
     * is read what the JavaScript wrote. Changing any of it is a separate,
     * deliberate migration with a re-wrap on load, not a tidy-up.
     * ------------------------------------------------------------------ */

    private static readonly byte[] Salt = "aurion-totp-v1-fixed-salt-2024"u8.ToArray();

    public static byte[] DeriveKey(string? material)
        => Rfc2898DeriveBytes.Pbkdf2(
            Encoding.UTF8.GetBytes(string.IsNullOrEmpty(material) ? "aurion" : material),
            Salt, 100_000, HashAlgorithmName.SHA256, 32);

    public static string WrapSecret(string plain, string? material)
    {
        var key = DeriveKey(material);
        var iv = RandomNumberGenerator.GetBytes(12);
        var plainBytes = Encoding.UTF8.GetBytes(plain);
        var cipher = new byte[plainBytes.Length];
        var tag = new byte[16];
        using var aes = new AesGcm(key, 16);
        aes.Encrypt(iv, plainBytes, cipher, tag);
        return Convert.ToHexString(iv).ToLowerInvariant()
               + "." + Convert.ToHexString(tag).ToLowerInvariant()
               + "." + Convert.ToHexString(cipher).ToLowerInvariant();
    }

    /// <summary>
    /// Returns the plaintext; "" when the blob is well-formed but will not
    /// open, and the input unchanged when it is not three parts at all -
    /// which is how an unwrapped secret written before wrapping existed still
    /// works. Both behaviours are the JavaScript's and both are load-bearing.
    /// </summary>
    public static string UnwrapSecret(string? blob, string? material)
    {
        var text = blob ?? string.Empty;
        var parts = text.Split('.');
        if (parts.Length != 3) return text;
        try
        {
            var key = DeriveKey(material);
            var iv = Convert.FromHexString(parts[0]);
            var tag = Convert.FromHexString(parts[1]);
            var cipher = Convert.FromHexString(parts[2]);
            if (iv.Length != 12 || tag.Length != 16) return string.Empty;
            var plain = new byte[cipher.Length];
            using var aes = new AesGcm(key, 16);
            aes.Decrypt(iv, cipher, tag, plain);
            return Encoding.UTF8.GetString(plain);
        }
        catch
        {
            return string.Empty;
        }
    }
}
