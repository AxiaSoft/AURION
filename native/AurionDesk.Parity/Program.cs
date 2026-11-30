using System.Text.Json.Nodes;
using Aurion.Desk;

/*
 * Reads one JSON job from stdin, answers on stdout. No cleverness and no
 * opinions: the Node side builds the questions and judges the answers, so
 * this cannot accidentally mark its own homework.
 */

var input = await Console.In.ReadToEndAsync();
var job = JsonNode.Parse(string.IsNullOrWhiteSpace(input) ? "{}" : input)!.AsObject();
var result = new JsonObject();

/* --- base32, both directions ------------------------------------------- */

var b32Encode = new JsonArray();
foreach (var item in job["b32encode"]?.AsArray() ?? new JsonArray())
{
    var hex = item!.GetValue<string>();
    b32Encode.Add(Totp.Base32Encode(Convert.FromHexString(hex)));
}
result["b32encode"] = b32Encode;

var b32Decode = new JsonArray();
foreach (var item in job["b32decode"]?.AsArray() ?? new JsonArray())
{
    var text = item!.GetValue<string>();
    try
    {
        b32Decode.Add(Convert.ToHexString(Totp.Base32Decode(text)).ToLowerInvariant());
    }
    catch (Exception e)
    {
        /* The JavaScript throws here too, and a port that quietly accepted a
           malformed secret instead would be the more dangerous one. The
           harness compares "did it throw", not the message. */
        b32Decode.Add("throw:" + e.GetType().Name);
    }
}
result["b32decode"] = b32Decode;

/* --- hotp, against counters the Node side also computes ----------------- */

var hotp = new JsonArray();
foreach (var item in job["hotp"]?.AsArray() ?? new JsonArray())
{
    var o = item!.AsObject();
    var secret = Convert.FromHexString(o["secretHex"]!.GetValue<string>());
    hotp.Add(Totp.Hotp(secret, o["counter"]!.GetValue<long>()));
}
result["hotp"] = hotp;

/* --- the otpauth URI, character for character --------------------------- */

var uris = new JsonArray();
foreach (var item in job["otpauth"]?.AsArray() ?? new JsonArray())
{
    var o = item!.AsObject();
    uris.Add(Totp.OtpAuth(
        o["secret"]!.GetValue<string>(),
        o["account"]!.GetValue<string>(),
        o["issuer"]?.GetValue<string>() ?? "AURION"));
}
result["otpauth"] = uris;

/* --- the one that actually matters: reading what Node wrote -------------
 *
 * These blobs were produced by backend/src/totp.js in this same run. If the
 * C# cannot open them, every customer with two-factor enabled is locked out
 * the moment the native build ships. Nothing else in this file is as
 * important as this list coming back correct.
 */

var unwrapped = new JsonArray();
foreach (var item in job["unwrap"]?.AsArray() ?? new JsonArray())
{
    var o = item!.AsObject();
    unwrapped.Add(Totp.UnwrapSecret(o["blob"]!.GetValue<string>(), o["material"]?.GetValue<string>()));
}
result["unwrap"] = unwrapped;

/* --- and the reverse: blobs for Node to open ---------------------------- */

var wrapped = new JsonArray();
foreach (var item in job["wrap"]?.AsArray() ?? new JsonArray())
{
    var o = item!.AsObject();
    wrapped.Add(Totp.WrapSecret(o["plain"]!.GetValue<string>(), o["material"]?.GetValue<string>()));
}
result["wrap"] = wrapped;

/* --- a live code, for Node's verify() to accept ------------------------- */

var codes = new JsonArray();
foreach (var item in job["code"]?.AsArray() ?? new JsonArray())
{
    var o = item!.AsObject();
    var secret = Totp.Base32Decode(o["secret"]!.GetValue<string>());
    codes.Add(Totp.TotpAt(secret, 30, o["atMs"]!.GetValue<long>()));
}
result["code"] = codes;

/* --- verify(), including the cases that must be refused ----------------- */

var verdicts = new JsonArray();
foreach (var item in job["verify"]?.AsArray() ?? new JsonArray())
{
    var o = item!.AsObject();
    verdicts.Add(Totp.Verify(
        o["secret"]?.GetValue<string>(),
        o["code"]?.GetValue<string>(),
        o["window"]?.GetValue<int>() ?? 1,
        o["atMs"]?.GetValue<long>()));
}
result["verify"] = verdicts;

/* --- identity: normalisation, masking ---------------------------------- */

var idents = new JsonArray();
foreach (var item in job["identity"]?.AsArray() ?? new JsonArray())
{
    var raw = item?.GetValue<string>();
    idents.Add(Describe(Identity.NormalizeIdentity(raw)));
}
result["identity"] = idents;

var usernames = new JsonArray();
foreach (var item in job["username"]?.AsArray() ?? new JsonArray())
{
    usernames.Add(Describe(Identity.NormalizeUsername(item?.GetValue<string>())));
}
result["username"] = usernames;

var logins = new JsonArray();
foreach (var item in job["login"]?.AsArray() ?? new JsonArray())
{
    logins.Add(Describe(Identity.NormalizeLogin(item?.GetValue<string>())));
}
result["login"] = logins;

var identErrors = new JsonArray();
foreach (var item in job["identityError"]?.AsArray() ?? new JsonArray())
{
    identErrors.Add(Identity.IdentityError(item?.GetValue<string>()));
}
result["identityError"] = identErrors;

var masked = new JsonArray();
foreach (var item in job["mask"]?.AsArray() ?? new JsonArray())
{
    var o = item!.AsObject();
    var v = o["value"]?.GetValue<string>();
    masked.Add(o["kind"]?.GetValue<string>() == "phone"
        ? Identity.MaskPhone(v)
        : Identity.MaskGmail(v));
}
result["mask"] = masked;

/* --- build id: the engine-source fingerprint --------------------------- */

var sourceLists = new JsonArray();
foreach (var item in job["sources"]?.AsArray() ?? new JsonArray())
{
    var one = new JsonArray();
    foreach (var rel in BuildId.Sources(item!.GetValue<string>())) one.Add(rel);
    sourceLists.Add(one);
}
result["sources"] = sourceLists;

var fingerprints = new JsonArray();
foreach (var item in job["buildId"]?.AsArray() ?? new JsonArray())
{
    fingerprints.Add(BuildId.DiskBuildId(item!.GetValue<string>()));
}
result["buildId"] = fingerprints;

/* An identity is a type and a value, or nothing at all; null and the
   string "null" must not be allowed to look alike to the judge. */
static JsonNode? Describe(Identity.Ident? i) =>
    i is null ? null : new JsonObject { ["type"] = i.Type, ["value"] = i.Value };

/* No options object here. Handing JsonNode.ToJsonString a bare
   JsonSerializerOptions makes it demand a TypeInfoResolver the moment a
   node holds a value it boxed itself - the bools from Verify() - and it
   throws at the last line after all the work is done. The default
   overload is both correct and what was wanted: compact JSON. */
Console.Out.Write(result.ToJsonString());
