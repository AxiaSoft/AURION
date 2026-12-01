using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace AurionDesk.Core;

/* The slice of `jsonwebtoken` 9.0.2 that auth.js actually uses: HS256
 * sign with an `expiresIn` in hours, and verify.
 *
 * Only the parts the desk depends on are here, but the parts that ARE
 * here have to match exactly, because auth.js reads the error MESSAGE
 * to decide between "token_expired" and "invalid_token". A port that
 * threw its own wording would silently turn every expired session into
 * an invalid one, and the desk would stop telling users to log in
 * again and start telling them their token was forged.
 */
public static class Jwt
{
    public sealed class JwtError : Exception
    {
        public JwtError(string message) : base(message) { }
    }

    public static string Base64UrlEncode(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public static byte[] Base64UrlDecode(string text)
    {
        var s = text.Replace('-', '+').Replace('_', '/');
        switch (s.Length % 4)
        {
            case 2: s += "=="; break;
            case 3: s += "="; break;
            case 1: throw new FormatException("bad base64url");
        }
        return Convert.FromBase64String(s);
    }

    private static readonly UTF8Encoding Utf8 = new(false);

    private static byte[] HmacSha256(string key, string data) =>
        new HMACSHA256(Utf8.GetBytes(key)).ComputeHash(Utf8.GetBytes(data));

    /* jsonwebtoken stringifies the header as {"alg":…,"typ":"JWT"} and
       then copies the payload and APPENDS iat, then exp - so the key
       order of the signed JSON is the caller's keys, then iat, then
       exp. Change the order and the token still verifies but is not
       byte-identical to the Node desk's, which the parity harness
       would catch and a user never would. */
    public static string Sign(JsonObject payload, string secret, double hours, long? nowMs = null)
    {
        var now = nowMs ?? (long)(DateTime.UtcNow - DateTime.UnixEpoch).TotalMilliseconds;
        var iat = (long)Math.Floor(now / 1000d);

        var body = new JsonObject();
        foreach (var kv in payload) body[kv.Key] = kv.Value?.DeepClone();
        /* a caller-supplied iat wins and keeps its place in the key
           order, exactly as jsonwebtoken does; exp is derived from it */
        if (body.TryGetPropertyValue("iat", out var given) && given is not null
            && given.GetValueKind() == JsonValueKind.Number)
        {
            iat = given.GetValue<long>();
        }
        else
        {
            body["iat"] = iat;
        }
        body["exp"] = iat + (long)(hours * 3600);

        var header = "{\"alg\":\"HS256\",\"typ\":\"JWT\"}";
        var h = Base64UrlEncode(Utf8.GetBytes(header));
        var p = Base64UrlEncode(Utf8.GetBytes(JsJson.Stringify(body, 0)));
        var signing = h + "." + p;
        return signing + "." + Base64UrlEncode(HmacSha256(secret, signing));
    }

    public static JsonObject Verify(string? token, string secret, long nowMs)
    {
        if (string.IsNullOrEmpty(token)) throw new JwtError("jwt must be provided");

        var parts = token!.Split('.');
        if (parts.Length != 3) throw new JwtError("jwt malformed");

        JsonNode? header;
        JsonNode? payload;
        try
        {
            header = JsonNode.Parse(Utf8.GetString(Base64UrlDecode(parts[0])));
        }
        catch
        {
            throw new JwtError("invalid token");
        }
        if (header is not JsonObject ho) throw new JwtError("invalid token");

        /* a secret key is allowed every HS* algorithm, so only a header
           that is not an HS one at all is refused here - an HS512
           header over an HS256 signature falls through and fails on
           the signature, exactly as the library does */
        var alg = ho["alg"];
        var algText = alg is not null && alg.GetValueKind() == JsonValueKind.String ? alg.GetValue<string>() : "";
        if (algText != "HS256" && algText != "HS384" && algText != "HS512")
            throw new JwtError("invalid algorithm");

        if (parts[2].Length == 0) throw new JwtError("jwt signature is required");

        var expected = Base64UrlEncode(HmacSha256(secret, parts[0] + "." + parts[1]));
        if (algText != "HS256" || !FixedTimeEquals(expected, parts[2]))
            throw new JwtError("invalid signature");

        /* the payload is parsed AFTER the signature is checked, and a
           payload that is not JSON throws the parser's own error, not
           a JsonWebTokenError */
        try
        {
            payload = JsonNode.Parse(Utf8.GetString(Base64UrlDecode(parts[1])));
        }
        catch (Exception e)
        {
            throw new InvalidOperationException(e.Message);
        }
        if (payload is not JsonObject po) throw new JwtError("invalid token");

        var clock = (long)Math.Floor(nowMs / 1000d);

        var nbf = po["nbf"];
        if (nbf is not null && nbf.GetValueKind() == JsonValueKind.Number && clock < nbf.GetValue<long>())
            throw new JwtError("jwt not active");

        /* >= , not > : a token whose exp is this very second is already
           expired */
        var exp = po["exp"];
        if (exp is not null && exp.GetValueKind() == JsonValueKind.Number && clock >= exp.GetValue<long>())
            throw new JwtError("jwt expired");

        return po;
    }

    public static JsonObject? Decode(string? token)
    {
        if (string.IsNullOrEmpty(token)) return null;
        var parts = token!.Split('.');
        if (parts.Length != 3) return null;
        try
        {
            return JsonNode.Parse(Utf8.GetString(Base64UrlDecode(parts[1]))) as JsonObject;
        }
        catch
        {
            return null;
        }
    }

    private static bool FixedTimeEquals(string a, string b)
    {
        if (a.Length != b.Length) return false;
        var diff = 0;
        for (var i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
        return diff == 0;
    }
}
