using System.IO.Compression;
using System.Text;
using System.Text.Json.Nodes;
using Aurion.Desk;

/*
 * Reads one JSON job from stdin, answers on stdout. No cleverness and no
 * opinions: the Node side builds the questions and judges the answers, so
 * this cannot accidentally mark its own homework.
 *
 * The two lines below are not boilerplate, and they were added because a
 * run on a Windows machine failed where every Linux run had passed.
 *
 * Console.In and Console.Out on Windows decode with the console's active
 * code page - 437 or 1256 on a typical machine, never UTF-8 - so the
 * Persian text in the questions arrived here as mojibake and went back
 * out mangled. The report read:
 *
 *   js  otpauth://totp/AURION%3A%D8%A2%D8%B1%DB%8C%D9%86?...
 *   cs  otpauth://totp/AURION%3A%E2%95%AA%C3%B3%E2%95%AA...
 *
 * and, worse, the wrapped-secret checks failed with it: a passphrase
 * that loses its bytes on the way in derives a different key, so the C#
 * could not open what the JavaScript had wrapped. That is exactly the
 * symptom a real user with a Persian passphrase would have had - the
 * harness found it on the user's own machine, which is the whole reason
 * for shipping the harness rather than only running it in CI.
 *
 * The streams are opened explicitly rather than by setting
 * Console.InputEncoding, which throws when there is no console attached.
 */

var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = false };

var input = await stdin.ReadToEndAsync();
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

/* --- build-seq and build-stamp: a transcript, not a question ----------- *
 *
 * These two keep files on the user's disk, so one answer in isolation
 * proves nothing: what matters is that a SEQUENCE of calls leaves the
 * same ledger behind. The Node side sends an ordered transcript and both
 * sides replay it into their own data directory; the judge then compares
 * every answer and the resulting file, byte for byte.
 */

if (job["transcript"] is JsonArray script)
{
    Environment.SetEnvironmentVariable("AURION_DATA_DIR", job["dataDir"]?.GetValue<string>());
    BuildId.SourceDir = job["engineDir"]?.GetValue<string>() ?? string.Empty;

    var answers = new JsonArray();
    foreach (var step in script)
    {
        var o = step!.AsObject();
        switch (o["op"]?.GetValue<string>())
        {
            case "seqFor":
                answers.Add(BuildSeq.SeqFor(o["date"]?.GetValue<string>(),
                                            o["fingerprint"]?.GetValue<string>()));
                break;
            case "seqReset": BuildSeq.Reset(); answers.Add("reset"); break;
            case "pad2":
                answers.Add(BuildSeq.Pad2(o["n"] is JsonValue pv
                    ? (pv.TryGetValue<string>(out var ps) ? ps
                       : pv.TryGetValue<double>(out var pd) ? pd : null)
                    : null));
                break;
            case "stampRecord":
                answers.Add(StampNode(BuildStamp.Record(
                    o["date"]?.GetValue<string>(),
                    o["seq"] is JsonValue sv
                        ? (sv.TryGetValue<string>(out var ss) ? ss
                           : sv.TryGetValue<double>(out var sd) ? sd : null)
                        : null,
                    o["version"]?.GetValue<string>())));
                break;
            case "stampRead": answers.Add(StampNode(BuildStamp.Read())); break;
            case "stampCurrent": answers.Add(StampNode(BuildStamp.Current())); break;
            case "stampReset": BuildStamp.Reset(); answers.Add("reset"); break;
            case "ledger": answers.Add(SlurpOrNull(BuildSeq.Ledger)); break;
            case "stampFile": answers.Add(SlurpOrNull(BuildStamp.File_)); break;
            case "writeLedger":
                Directory.CreateDirectory(Path.GetDirectoryName(BuildSeq.Ledger)!);
                File.WriteAllText(BuildSeq.Ledger, o["text"]!.GetValue<string>());
                answers.Add("written");
                break;
            case "writeStamp":
                Directory.CreateDirectory(Path.GetDirectoryName(BuildStamp.File_)!);
                File.WriteAllText(BuildStamp.File_, o["text"]!.GetValue<string>());
                answers.Add("written");
                break;
            default: answers.Add("unknown-op"); break;
        }
    }
    result["transcript"] = answers;
}

/* --- config: a transcript too, because it owns the user's settings ---- */

if (job["configScript"] is JsonArray cscript)
{
    Environment.SetEnvironmentVariable("AURION_DATA_DIR", job["dataDir"]?.GetValue<string>());
    Environment.SetEnvironmentVariable("AURION_CONFIG_DIR", job["configDir"]?.GetValue<string>());
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";

    var answers = new JsonArray();
    foreach (var step in cscript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]?.GetValue<string>())
            {
                case "ensure": Config.EnsureConfig(); answers.Add("ensured"); break;
                case "load": answers.Add(Config.Load()); break;
                case "save": answers.Add(Config.Save(o["data"]!.AsObject().DeepClone().AsObject())); break;
                case "slim": answers.Add(Config.SlimState(o["data"]!.AsObject())); break;
                case "stringify": answers.Add(JsJson.Stringify(o["data"]) + "\n"); break;
                case "stringifyCompact": answers.Add(JsJson.Stringify(o["data"], 0)); break;
                case "number": answers.Add(JsJson.NumberToString(o["n"]!.GetValue<double>())); break;
                case "deepUpdate":
                {
                    var b = o["base"]!.AsObject().DeepClone().AsObject();
                    answers.Add(Config.DeepUpdate(b, o["patch"]));
                    break;
                }
                case "sanitize": answers.Add(Config.SanitizeOverlay(o["data"])); break;
                case "ensureDirs":
                {
                    Config.EnsureDirs();
                    var listed = new JsonArray();
                    foreach (var d in Directory.GetDirectories(Paths.Data).OrderBy(x => x, StringComparer.Ordinal))
                        listed.Add(Path.GetFileName(d));
                    answers.Add(listed);
                    break;
                }
                case "readFile": answers.Add(SlurpOrNull(Path.Combine(job["dataDir"]!.GetValue<string>(), o["name"]!.GetValue<string>()))); break;
                case "readConfig": answers.Add(SlurpOrNull(Config.File_)); break;
                case "writeFile":
                {
                    var target = o["where"]?.GetValue<string>() == "config"
                        ? Path.Combine(job["configDir"]!.GetValue<string>(), o["name"]!.GetValue<string>())
                        : Path.Combine(job["dataDir"]!.GetValue<string>(), o["name"]!.GetValue<string>());
                    Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                    File.WriteAllText(target, o["text"]!.GetValue<string>());
                    answers.Add("written");
                    break;
                }
                case "deleteConfig": try { File.Delete(Config.File_); } catch { } answers.Add("deleted"); break;
                default: answers.Add("unknown-op"); break;
            }
        }
        catch
        {
            /* A throw is an answer. The JavaScript throws in some of these
               places on purpose - the verify-after-write - and a port that
               swallowed it would look better and be worse. */
            answers.Add("throw");
        }
    }
    result["configScript"] = answers;
}

/* --- mailer and host -------------------------------------------------- */

if (job["hostScript"] is JsonArray hscript)
{
    Environment.SetEnvironmentVariable("AURION_DATA_DIR", job["dataDir"]?.GetValue<string>());
    Environment.SetEnvironmentVariable("AURION_CONFIG_DIR", job["configDir"]?.GetValue<string>());
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    Host.ResetPending();

    var answers = new JsonArray();
    foreach (var step in hscript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]?.GetValue<string>())
            {
                case "redact":
                {
                    /* Observed through the file, because that is how the
                       JavaScript has to be observed - mailer.js does not
                       export its redaction. Calling Redact() directly
                       here answered with the trailing newline still on
                       it and failed a step that was testing the harness,
                       not the port. */
                    try { File.Delete(Mailer.LogFile); } catch { }
                    Mailer.LogLine(o["line"]?.GetValue<string>());
                    var written = SlurpOrNull(Mailer.LogFile)?.GetValue<string>() ?? "";
                    answers.Add(written.EndsWith("\n") ? written[..^1] : written);
                    break;
                }
                case "slice3": answers.Add(Mailer.Slice3(o["s"]!.GetValue<string>()) + "***"); break;
                case "logLine": Mailer.LogLine(o["line"]?.GetValue<string>()); answers.Add("logged"); break;
                case "readLog": answers.Add(SlurpOrNull(Mailer.LogFile)); break;
                case "body":
                    answers.Add(Mailer.MessageBody(o["from"]!.GetValue<string>(), o["to"]!.GetValue<string>(),
                                                   o["subject"]!.GetValue<string>(), o["text"]!.GetValue<string>()));
                    break;
                case "auth": answers.Add(Mailer.AuthLine(o["value"]?.GetValue<string>())); break;
                case "channels":
                {
                    var list = new JsonArray();
                    foreach (var c in Mailer.DeliverChannels(
                        o["gmail"]!.GetValue<string>(), o["phone"]!.GetValue<string>(),
                        o["smtpHost"]?.GetValue<string>(), o["smtpUser"]?.GetValue<string>(),
                        o["smsUrl"]?.GetValue<string>(), o["subject"]!.GetValue<string>())) list.Add(c);
                    answers.Add(list);
                    break;
                }

                case "wipe": Host.WipeDeskState(); answers.Add("wiped"); break;
                case "restore": answers.Add(Host.RestoreFactoryConfig()); break;
                case "survivors": answers.Add(Survivors(job["root"]!.GetValue<string>())); break;
                case "rmdir":
                    try { Directory.Delete(Path.Combine(job["root"]!.GetValue<string>(), o["dir"]!.GetValue<string>().Replace('/', Path.DirectorySeparatorChar)), true); } catch { }
                    answers.Add("removed");
                    break;

                case "schedule": Host.ScheduleRestart(o["kind"]?.GetValue<string>()); answers.Add(Promise()); break;
                case "relaunch": Host.ScheduleRelaunch(); answers.Add(Promise()); break;
                case "flush": answers.Add(new JsonObject { ["ran"] = Host.FlushPendingRestart(), ["script"] = Host.LastScript, ["pending"] = Host.Pending }); break;
                case "runNow": answers.Add(new JsonObject { ["ran"] = Host.RunScriptNow(o["kind"]?.GetValue<string>()), ["script"] = Host.LastScript, ["pending"] = Host.Pending }); break;
                case "resetPending": Host.ResetPending(); answers.Add("reset"); break;

                default: answers.Add("unknown-op"); break;
            }
        }
        catch
        {
            answers.Add("throw");
        }
    }
    result["hostScript"] = answers;

    JsonNode Promise() => new JsonObject { ["pending"] = Host.Pending, ["full"] = Host.PendingIsFull };
}

/* Everything still standing under the installation, relative and
   sorted - directories included, because wipeDeskState leaves some
   empty and removes others entirely. */
static JsonNode Survivors(string root)
{
    var list = new List<string>();
    void Walk(string abs, string rel)
    {
        foreach (var e in Directory.GetFileSystemEntries(abs).OrderBy(x => x, StringComparer.Ordinal))
        {
            var name = Path.GetFileName(e);
            var child = rel.Length == 0 ? name : rel + "/" + name;
            if (Directory.Exists(e)) { list.Add(child + "/"); Walk(e, child); }
            else list.Add(child);
        }
    }
    try { Walk(root, string.Empty); } catch { /* gone entirely */ }
    list.Sort(StringComparer.Ordinal);
    var arr = new JsonArray();
    foreach (var x in list) arr.Add(x);
    return arr;
}

/* --- the history workbook ---------------------------------------------- */

if (job["xlScript"] is JsonArray xlScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    Excel.Reset();
    Excel.Now = () => new DateTime(2026, 10, 5, 12, 0, 0, 0, DateTimeKind.Utc);

    var answers = new JsonArray();
    foreach (var step in xlScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "xmlEscape": answers.Add(Excel.Xml(o["s"]?.DeepClone())); break;
                case "colName": answers.Add(Excel.ColName(o["n"]!.GetValue<double>())); break;
                case "cellXml":
                    answers.Add(Excel.CellXml(o["ref"]!.GetValue<string>(),
                                              o["v"]?.DeepClone(), o["s"]?.DeepClone()));
                    break;
                case "sheetXml":
                {
                    var opts = new Excel.SheetOpts();
                    if (o["opts"] is JsonObject so)
                    {
                        if (so["widths"] is JsonArray wa)
                            opts.Widths = wa.Select(x => x!.GetValue<double>()).ToArray();
                        if (so["freeze"] is not null) opts.Freeze = so["freeze"]!.GetValue<double>();
                        if (so["titleRow"] is not null) opts.TitleRow = so["titleRow"]!.GetValue<bool>();
                        if (so.ContainsKey("defaultStyle")) opts.DefaultStyle = so["defaultStyle"]?.DeepClone();
                    }
                    answers.Add(Excel.SheetXml((JsonArray)o["rows"]!.DeepClone(), opts));
                    break;
                }
                case "contentTypes": answers.Add(Excel.ContentTypes(o["n"]!.GetValue<int>())); break;
                case "workbookXml":
                    answers.Add(Excel.WorkbookXml(((JsonArray)o["names"]!).Select(x => x?.DeepClone()).ToList()));
                    break;
                case "workbookRels": answers.Add(Excel.WorkbookRels(o["n"]!.GetValue<int>())); break;
                case "styles": answers.Add(Excel.Styles); break;
                case "rootRels": answers.Add(Excel.RootRels); break;
                case "crc32":
                    answers.Add(Excel.Crc32(new UTF8Encoding(false).GetBytes(o["s"]!.GetValue<string>())));
                    break;
                case "isFinished": answers.Add(Excel.IsFinishedTrade(o["trade"]?.DeepClone())); break;
                case "num": answers.Add(Excel.Num(o["v"]?.DeepClone())); break;
                case "sideStyle": answers.Add(Excel.SideStyle(o["v"]?.DeepClone())); break;
                case "profitStyle": answers.Add(Excel.ProfitStyle(o["v"]?.DeepClone())); break;
                case "zipShape":
                {
                    /* Everything about the container except the
                       compressed bytes, which differ between zlib and
                       DeflateStream and which nothing observable
                       depends on. */
                    var entries = ((JsonArray)o["files"]!).Select(f =>
                        new Excel.ZipEntry(f!["name"]!.GetValue<string>(),
                            new UTF8Encoding(false).GetBytes(f["data"]!.GetValue<string>()))).ToList();
                    answers.Add(ZipShape(Excel.ZipStore(entries), entries.Count));
                    break;
                }
                case "exportHistory":
                {
                    var built = Excel.ExportHistory(
                        o["lang"]!.GetValue<string>(),
                        o["trades"]?.DeepClone() as JsonArray,
                        o["equity"]?.DeepClone() as JsonArray,
                        o["account"]?.DeepClone() as JsonObject,
                        o["metrics"]?.DeepClone() as JsonObject);

                    var parts = new JsonObject();
                    /* Read the file back out of the archive that was
                       actually written, rather than reporting what
                       went in: that is what proves the container is
                       one a reader can open. */
                    using (var zip = ZipFile.OpenRead(built.Path))
                        foreach (var e in zip.Entries)
                        {
                            using var sr = new StreamReader(e.Open(), new UTF8Encoding(false));
                            parts[e.FullName] = sr.ReadToEnd();
                        }

                    answers.Add(new JsonObject
                    {
                        ["filename"] = built.Filename,
                        ["locale"] = built.Locale,
                        ["parts"] = parts,
                        ["order"] = new JsonArray(built.Files
                            .Select(f => (JsonNode)JsonValue.Create(f.Name)!).ToArray()),
                        ["shape"] = ZipShape(File.ReadAllBytes(built.Path), built.Files.Count),
                    });
                    break;
                }
                case "writePack":
                {
                    var dir = Path.Combine(Paths.Root, "lang");
                    Directory.CreateDirectory(dir);
                    File.WriteAllText(Path.Combine(dir, o["lang"]!.GetValue<string>() + ".json"),
                        o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                }
                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception e)
        {
            answers.Add("error:" + e.Message);
        }
    }
    result["xlScript"] = answers;
    Excel.Reset();
}

/* --- payments ---------------------------------------------------------- */

if (job["billScript"] is JsonArray billScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    Db.Reset();
    Notify.Reset();
    Billing.Reset();

    var gatewayCalls = new JsonArray();
    var engineCalls = new JsonArray();
    var delivered = new JsonArray();
    var gatewayAnswers = new Queue<JsonNode?>();
    var engineAnswers = new Queue<JsonNode?>();

    Billing.NowIso = () => "2026-10-05T12:00:00.000Z";
    Billing.NewId = () => "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    Notify.NowIso = () => "2026-10-05T12:00:00.000Z";
    Notify.NewId = () => "11111111-2222-4333-8444-555555555555";

    Billing.HttpsJson = (url, body) =>
    {
        gatewayCalls.Add(new JsonObject { ["url"] = url, ["body"] = body?.DeepClone() });
        var next = gatewayAnswers.Count > 0 ? gatewayAnswers.Dequeue() : null;
        /* A scripted answer of {"throw": "..."} stands for the
           transport failing, which is a different path from the
           gateway answering badly. */
        if (next is JsonObject t && t["throw"] is not null)
            throw new InvalidOperationException(t["throw"]!.GetValue<string>());
        return next?.DeepClone();
    };
    Billing.EngineProxy = (method, path, body) =>
    {
        engineCalls.Add(new JsonObject
        {
            ["method"] = method, ["path"] = path, ["body"] = body?.DeepClone(),
        });
        var next = engineAnswers.Count > 0 ? engineAnswers.Dequeue() : null;
        if (next is JsonObject t && t["throw"] is not null)
            throw new InvalidOperationException(t["throw"]!.GetValue<string>());
        return next?.DeepClone();
    };
    Billing.Deliver = msg => delivered.Add(msg.DeepClone());

    var answers = new JsonArray();
    foreach (var step in billScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "writeConfigBill":
                    Directory.CreateDirectory(Paths.ConfigDir);
                    File.WriteAllText(Paths.Config, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                case "gatewaySays":
                    gatewayAnswers.Clear();
                    foreach (var a in (JsonArray)o["list"]!) gatewayAnswers.Enqueue(a?.DeepClone());
                    answers.Add("scripted");
                    break;
                case "engineSays":
                    engineAnswers.Clear();
                    foreach (var a in (JsonArray)o["list"]!) engineAnswers.Enqueue(a?.DeepClone());
                    answers.Add("scripted");
                    break;
                case "takeCalls":
                {
                    var snap = new JsonObject
                    {
                        ["gateway"] = gatewayCalls.DeepClone(),
                        ["engine"] = engineCalls.DeepClone(),
                        ["delivered"] = delivered.DeepClone(),
                    };
                    /* C# closures capture the VARIABLE, not the
                       value, so rebinding these three is enough - the
                       hooks installed above will append to the new
                       arrays. */
                    gatewayCalls = new JsonArray();
                    engineCalls = new JsonArray();
                    delivered = new JsonArray();
                    answers.Add(snap);
                    break;
                }
                case "catalog": answers.Add(Billing.Catalog(o["lang"]?.GetValue<string>() ?? "en").DeepClone()); break;
                case "planOf": answers.Add(Billing.PlanOf(o["id"]?.GetValue<string>())?.DeepClone()); break;
                case "configured": answers.Add(Billing.Configured()); break;
                case "support": answers.Add(Billing.Support()); break;
                case "publicBase": answers.Add(Billing.PublicBase()); break;
                case "publicPay": answers.Add(Billing.PublicPay(o["row"]?.DeepClone()).DeepClone()); break;
                case "checkout":
                    answers.Add(Billing.Checkout((JsonObject)o["user"]!.DeepClone(),
                                                 o["plan"]?.GetValue<string>()).DeepClone());
                    break;
                case "handleCallback":
                    answers.Add(Billing.HandleCallback((JsonObject)o["query"]!.DeepClone()).DeepClone());
                    break;
                case "history": answers.Add(Billing.History(o["userId"]?.DeepClone()).DeepClone()); break;
                case "findById": answers.Add(Billing.FindById(o["id"]?.DeepClone())?.DeepClone()); break;
                case "warnExpiry":
                    Billing.WarnExpiry(o["user"]?.DeepClone() as JsonObject,
                                       o["license"]?.DeepClone() as JsonObject);
                    answers.Add("warned");
                    break;
                case "okHtml":
                    answers.Add(Billing.OkHtml(o["plan"]!.GetValue<string>(),
                                               o["prefix"]?.GetValue<string>(),
                                               o["key"]?.GetValue<string>()));
                    break;
                case "failHtml": answers.Add(Billing.FailHtml(o["why"]!.GetValue<string>())); break;
                case "setModeBill":
                    Environment.SetEnvironmentVariable("AURION_FAKE_DB_MODE", o["mode"]!.GetValue<string>());
                    answers.Add("mode");
                    break;
                case "clearWireBill":
                {
                    var w = Path.Combine(Paths.Data, "wire.log");
                    if (File.Exists(w)) File.Delete(w);
                    answers.Add("cleared");
                    break;
                }
                case "readWireBill":
                {
                    var w = Path.Combine(Paths.Data, "wire.log");
                    answers.Add(File.Exists(w)
                        ? File.ReadAllText(w, new UTF8Encoding(false)).Trim()
                        : "<nothing>");
                    break;
                }
                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception e)
        {
            answers.Add("error:" + e.Message);
        }
    }
    result["billScript"] = answers;
    Billing.Reset();
    Notify.Reset();
}

/* --- one-time codes, and notifications --------------------------------- */

if (job["otpScript"] is JsonArray otpScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    Otp.Reset();
    Notify.Reset();
    Db.Reset();

    /* Both sides are driven through the same clock and the same code.
       A one-time code is random and a timestamp moves, and neither is
       the thing under test: what is under test is what gets stored,
       what gets logged, and what gets accepted. */
    long fakeNow = 0;
    var codeQueue = new Queue<int>();
    Otp.Now = () => fakeNow;
    Otp.NextCode = () => codeQueue.Count > 0 ? codeQueue.Dequeue() : 100000;

    var answers = new JsonArray();
    foreach (var step in otpScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "now": fakeNow = o["ms"]!.GetValue<long>(); answers.Add("now"); break;
                case "codes":
                    codeQueue.Clear();
                    foreach (var c in (JsonArray)o["list"]!) codeQueue.Enqueue(c!.GetValue<int>());
                    answers.Add("codes");
                    break;
                case "writeStore":
                    Directory.CreateDirectory(Paths.Data);
                    File.WriteAllText(Otp.File_, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                case "deleteStore":
                    if (File.Exists(Otp.File_)) File.Delete(Otp.File_);
                    answers.Add("deleted");
                    break;
                case "readStoreRaw":
                    answers.Add(File.Exists(Otp.File_)
                        ? File.ReadAllText(Otp.File_, new UTF8Encoding(false))
                        : "<no file>");
                    break;
                case "readDb": answers.Add(Otp.ReadDbNode().DeepClone()); break;
                case "checkStored":
                {
                    /* Each side verifies its OWN hash: a random salt
                       means the bytes can never match, but the answer
                       must. */
                    var row = (Otp.ReadDb()["items"] as JsonObject)?[o["key"]!.GetValue<string>()] as JsonObject;
                    answers.Add(row is null
                        ? "no such row"
                        : (JsonNode)JsonValue.Create(
                            Bcrypt.CompareSync(o["code"]!.GetValue<string>(), row["hash"]?.ToString()))!);
                    break;
                }
                case "hashShape":
                {
                    var row = (Otp.ReadDb()["items"] as JsonObject)?[o["key"]!.GetValue<string>()] as JsonObject;
                    var h = row?["hash"]?.ToString();
                    answers.Add(h is null ? "no such row" : h[..7] + ":" + h.Length);
                    break;
                }
                case "clearWire":
                {
                    var w = Path.Combine(Paths.Data, "wire.log");
                    if (File.Exists(w)) File.Delete(w);
                    answers.Add("cleared");
                    break;
                }
                case "readWire":
                {
                    var w = Path.Combine(Paths.Data, "wire.log");
                    answers.Add(File.Exists(w)
                        ? File.ReadAllText(w, new UTF8Encoding(false)).Trim()
                        : "<nothing>");
                    break;
                }
                case "canIssue": answers.Add(Otp.CanIssue(o["id"]!.GetValue<string>())); break;
                case "recordAttempt":
                    Otp.RecordAttempt(o["id"]!.GetValue<string>());
                    answers.Add("recorded");
                    break;
                case "issue":
                    answers.Add(Otp.Issue(o["id"]?.GetValue<string>(),
                                          o["purpose"]?.GetValue<string>() ?? "verify").DeepClone());
                    break;
                case "verify":
                    answers.Add(Otp.Verify(o["id"]?.GetValue<string>(), o["code"]?.GetValue<string>(),
                                           o["purpose"]?.GetValue<string>() ?? "verify"));
                    break;
                case "sixDigits": answers.Add(Otp.SixAsciiDigits(o["s"]!.GetValue<string>())); break;
                case "messageFor":
                    answers.Add(Otp.MessageFor(o["id"]!.GetValue<string>(), o["code"]!.GetValue<string>()));
                    break;
                case "readLog":
                {
                    var f = Mailer.LogFile;
                    answers.Add(File.Exists(f) ? File.ReadAllText(f, new UTF8Encoding(false)) : "<no log>");
                    break;
                }

                /* notifications */
                case "notifyAt":
                    {
                        var iso = o["iso"]!.GetValue<string>();
                        var id = o["id"]!.GetValue<string>();
                        Notify.NowIso = () => iso;
                        Notify.NewId = () => id;
                        answers.Add("set");
                        break;
                    }
                case "list":
                    answers.Add(Notify.List(o["userId"]?.GetValue<string>(),
                                            o["all"]?.GetValue<bool>() ?? false).DeepClone());
                    break;
                case "push":
                    answers.Add(Notify.Push(o["userId"]?.GetValue<string>(), o["kind"]?.GetValue<string>(),
                                            o["title"]?.GetValue<string>(), o["body"]?.GetValue<string>(),
                                            o["payload"]?.DeepClone()).DeepClone());
                    break;
                case "dismiss":
                    answers.Add(Notify.Dismiss(o["userId"]?.GetValue<string>(),
                                               o["id"]?.GetValue<string>()).DeepClone());
                    break;
                case "publicRow": answers.Add(Notify.PublicRow(o["row"]?.DeepClone()).DeepClone()); break;

                case "setMode":
                    Environment.SetEnvironmentVariable("AURION_FAKE_DB_MODE", o["mode"]!.GetValue<string>());
                    answers.Add("mode");
                    break;
                case "setEnvOtp":
                    Environment.SetEnvironmentVariable(o["name"]!.GetValue<string>(),
                        o["value"] is null ? null : o["value"]!.GetValue<string>());
                    answers.Add("env");
                    break;
                case "writeConfigOtp":
                    Directory.CreateDirectory(Paths.ConfigDir);
                    File.WriteAllText(Paths.Config, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception e)
        {
            answers.Add("error:" + e.Message);
        }
    }
    result["otpScript"] = answers;
    Otp.Reset();
    Notify.Reset();
}

/* --- the database gateway ---------------------------------------------- */

if (job["dbScript"] is JsonArray dbScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    Db.Reset();
    var answers = new JsonArray();
    foreach (var step in dbScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "launcher":
                {
                    var l = Db.PythonLauncher();
                    answers.Add(new JsonObject
                    {
                        ["cmd"] = l.Cmd,
                        ["prefix"] = new JsonArray(l.Prefix.Select(x => (JsonNode)JsonValue.Create(x)!).ToArray()),
                    });
                    break;
                }
                case "label": answers.Add(Db.PythonLabel()); break;
                case "dbReset": Db.Reset(); answers.Add("reset"); break;
                /* Each side writes its OWN config file, in its own
                   tree. Handing the C# a parsed value instead would
                   test neither side's reading of the file. */
                case "writeConfig":
                    Directory.CreateDirectory(Paths.ConfigDir);
                    File.WriteAllText(Paths.Config, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                case "writeConfigHuge":
                    Directory.CreateDirectory(Paths.ConfigDir);
                    File.WriteAllText(Paths.Config,
                        "{\"database\":{\"url\":\"postgres://x/y\"},\"pad\":\"" +
                        new string('x', 1024 * 1024 + 16) + "\"}", new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                case "setMode":
                    Environment.SetEnvironmentVariable("AURION_FAKE_DB_MODE", o["mode"]!.GetValue<string>());
                    answers.Add("mode");
                    break;
                case "urlFromConfig": answers.Add(Db.DatabaseUrlFromConfig()); break;
                case "run":
                {
                    var extra = (o["extra"] as JsonArray ?? new JsonArray())
                        .Select(x => x!.GetValue<string>()).ToArray();
                    answers.Add(Db.Run(o["cmd"]!.GetValue<string>(), extra).DeepClone());
                    break;
                }
                case "query":
                    answers.Add(Db.Query(o["sql"]!.GetValue<string>(),
                                         o["params"]?.DeepClone() as JsonArray).DeepClone());
                    break;
                case "exec":
                    answers.Add(Db.Exec(o["sql"]!.GetValue<string>(),
                                        o["params"]?.DeepClone() as JsonArray).DeepClone());
                    break;
                case "reload":
                {
                    var c = Db.Reload();
                    answers.Add(SnapshotNode(c));
                    break;
                }
                case "init":
                {
                    var c = Db.Init();
                    answers.Add(SnapshotNode(c));
                    break;
                }
                case "snapshot": answers.Add(SnapshotNode(Db.CurrentSnapshot())); break;
                case "setting":
                    answers.Add(Db.Setting(o["key"]!.GetValue<string>(), o["fallback"]?.DeepClone())?.DeepClone());
                    break;
                case "setSetting":
                    Db.SetSetting(o["key"]!.GetValue<string>(), o["value"]!.GetValue<string>());
                    answers.Add("set");
                    break;
                case "info": answers.Add(Db.Info().DeepClone()); break;
                case "getUserSettings": answers.Add(Db.GetUserSettings(o["userId"]?.GetValue<string>())?.DeepClone()); break;
                case "putUserSettings":
                    answers.Add(Db.PutUserSettings(o["userId"]?.GetValue<string>(), o["payload"]?.DeepClone())?.DeepClone());
                    break;
                case "setEnv":
                    Environment.SetEnvironmentVariable(o["name"]!.GetValue<string>(),
                        o["value"] is null ? null : o["value"]!.GetValue<string>());
                    answers.Add("env");
                    break;
                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception e)
        {
            /* The message is the answer. These strings are what an
               operator reads in the diagnostics panel, so they are
               compared like any other output. */
            answers.Add("error:" + e.Message);
        }
    }
    result["dbScript"] = answers;
}

/* --- the language packs and the owner pin ------------------------------ */

if (job["i18nScript"] is JsonArray i18nScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    I18n.Reset();
    var answers = new JsonArray();
    foreach (var step in i18nScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "pack":
                {
                    var pack = I18n.Pack(o["lang"]?.GetValue<string>());
                    answers.Add(pack?.DeepClone());
                    break;
                }
                case "t":
                {
                    List<KeyValuePair<string, string>>? vars = null;
                    if (o["vars"] is JsonObject vo)
                    {
                        vars = new List<KeyValuePair<string, string>>();
                        /* Insertion order, which is the order the
                           JavaScript's Object.entries gives back - and
                           it matters, because one substitution can
                           introduce the placeholder of another. */
                        foreach (var kv in vo) vars.Add(new(kv.Key, kv.Value?.ToString() ?? "undefined"));
                    }
                    answers.Add(I18n.T(o["lang"]?.GetValue<string>(), o["key"]!.GetValue<string>(), vars));
                    break;
                }
                case "detect":
                    answers.Add(I18n.Detect(o["query"]?.GetValue<string>(),
                                            o["user"]?.GetValue<string>(),
                                            o["accept"]?.GetValue<string>()));
                    break;
                case "i18nReset": I18n.Reset(); answers.Add("reset"); break;
                case "writePack":
                {
                    var file = Path.Combine(Paths.Lang, o["lang"]!.GetValue<string>() + ".json");
                    Directory.CreateDirectory(Paths.Lang);
                    File.WriteAllText(file, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                }
                case "deletePack":
                {
                    var file = Path.Combine(Paths.Lang, o["lang"]!.GetValue<string>() + ".json");
                    if (File.Exists(file)) File.Delete(file);
                    answers.Add("deleted");
                    break;
                }

                case "ownerFile": answers.Add(Owner.File_.Replace('\\', '/')); break;
                case "readFileGmail": answers.Add(Owner.ReadFileGmail()); break;
                case "normalizeGmail": answers.Add(Owner.NormalizeGmail(o["raw"]?.GetValue<string>())); break;
                case "maskGmail": answers.Add(Owner.MaskGmail(o["raw"]?.GetValue<string>())); break;
                case "lockedOwnerGmail": answers.Add(Owner.LockedOwnerGmail()); break;
                case "lockOwnerGmail":
                {
                    try { answers.Add(Owner.LockOwnerGmail(o["raw"]?.GetValue<string>())); }
                    catch (OwnerGmailException e) { answers.Add("error:" + e.Message + ":" + e.Status); }
                    break;
                }
                case "writeOwnerFile":
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(Owner.File_)!);
                    File.WriteAllText(Owner.File_, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                }
                case "deleteOwnerFile":
                    if (File.Exists(Owner.File_)) File.Delete(Owner.File_);
                    answers.Add("deleted");
                    break;
                case "saveOwnerConfig":
                {
                    var cfg = Config.Load();
                    var ow = cfg["owner"] as JsonObject;
                    var next = new JsonObject();
                    if (ow is not null) foreach (var kv in ow) next[kv.Key] = kv.Value?.DeepClone();
                    next["gmail"] = o["gmail"]!.GetValue<string>();
                    cfg["owner"] = next;
                    Config.Save(cfg);
                    answers.Add("saved");
                    break;
                }
                case "ownerConfig": answers.Add(Config.Load()["owner"]?.DeepClone()); break;
                case "slurpOwnerFile":
                    answers.Add(File.Exists(Owner.File_)
                        ? File.ReadAllText(Owner.File_, new UTF8Encoding(false))
                        : null);
                    break;

                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception)
        {
            answers.Add("throw");
        }
    }
    result["i18nScript"] = answers;
}

/* --- bcrypt ------------------------------------------------------------ */

if (job["bcryptScript"] is JsonArray bcryptScript)
{
    var answers = new JsonArray();
    foreach (var step in bcryptScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "hash":
                    answers.Add(Bcrypt.HashSync(o["password"]!.GetValue<string>(),
                                                o["salt"]!.GetValue<string>()));
                    break;
                case "verify":
                    answers.Add(Bcrypt.CompareSync(o["password"]?.GetValue<string>(),
                                                   o["hash"]?.GetValue<string>()));
                    break;
                case "rounds":
                {
                    var r = Bcrypt.GetRounds(o["hash"]?.GetValue<string>());
                    answers.Add(r is null ? null : JsonValue.Create(r.Value));
                    break;
                }
                case "gensalt":
                    /* Random, so the harness judges its shape and its
                       uniqueness, never its value. */
                    answers.Add(Bcrypt.GenSalt(o["rounds"]!.GetValue<int>()));
                    break;
                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception)
        {
            /* The JavaScript throws on these too. "throw" is an answer
               like any other and is compared as one. */
            answers.Add("throw");
        }
    }
    result["bcryptScript"] = answers;
}

/* --- support window and engine ---------------------------------------- */

if (job["engineScript"] is JsonArray escript)
{
    Environment.SetEnvironmentVariable("AURION_DATA_DIR", job["dataDir"]?.GetValue<string>());
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    BuildId.SourceDir = job["engineDir"]?.GetValue<string>() ?? string.Empty;
    Engine.ForgetHealth();

    /* Time is held still, so "busy" and "offline" are decided by the
       script rather than by how long the C# took to start. */
    long clock = job["startClock"]?.GetValue<long>() ?? 0;
    Engine.Now = () => clock;

    var at = new Engine.Endpoint("127.0.0.1",
        (job["enginePort"]?.GetValue<int>() ?? 0).ToString(System.Globalization.CultureInfo.InvariantCulture));

    var answers = new JsonArray();
    foreach (var step in escript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]?.GetValue<string>())
            {
                case "evaluate":
                    answers.Add(SupportWindow.Evaluate(o["state"], o["now"]?.GetValue<long>()));
                    break;
                case "allowed":
                    answers.Add(SupportWindow.IsAllowedWhileExpired(
                        o["method"]?.GetValue<string>(), o["path"]?.GetValue<string>()));
                    break;
                case "normalise":
                    answers.Add(SupportWindow.NormalisePath(o["path"]?.GetValue<string>()));
                    break;
                case "parseWhen":
                {
                    var v = SupportWindow.ParseWhen(o["value"]?.GetValue<string>());
                    answers.Add(v is null ? null : JsonValue.Create(v.Value));
                    break;
                }

                case "tick": clock = o["to"]!.GetValue<long>(); answers.Add(clock); break;
                case "note": answers.Add(Engine.NoteHealthy(o["ok"]!.GetValue<bool>())); break;
                case "liveness": answers.Add(Engine.Liveness(o["ok"]!.GetValue<bool>())); break;
                case "forget": Engine.ForgetHealth(); answers.Add("forgotten"); break;
                case "derive":
                    answers.Add(Engine.DeriveBuildState(o["data"], o["online"]!.GetValue<bool>()));
                    break;
                case "base":
                {
                    Environment.SetEnvironmentVariable("AURION_ENGINE_HOST", o["envHost"]?.GetValue<string>());
                    Environment.SetEnvironmentVariable("AURION_ENGINE_PORT", o["envPort"]?.GetValue<string>());
                    var b = Engine.Base(o["cfg"]!.AsObject());
                    answers.Add(new JsonObject { ["host"] = b.Host, ["port"] = b.Port });
                    break;
                }

                case "proxy":
                {
                    var answer = await Engine.Proxy(at, o["method"]!.GetValue<string>(),
                                                    o["path"]!.GetValue<string>(), o["body"],
                                                    o["timeout"]?.GetValue<int>() ?? 25000);
                    answers.Add(answer);
                    break;
                }
                case "healthy": answers.Add(await Engine.Healthy(at)); break;
                case "requestStatus":
                {
                    var r = await Engine.Request(at, o["method"]!.GetValue<string>(),
                                                 o["path"]!.GetValue<string>(), o["body"],
                                                 o["timeout"]?.GetValue<int>() ?? 25000);
                    answers.Add(new JsonObject { ["status"] = r.Status, ["data"] = r.Data });
                    break;
                }
                case "constants":
                    answers.Add(new JsonObject
                    {
                        ["health"] = Engine.HealthTimeoutMs,
                        ["grace"] = Engine.EngineBusyGraceMs,
                        ["days"] = SupportWindow.SupportGraceDays,
                        ["graceMs"] = SupportWindow.GraceMs,
                        ["dayMs"] = SupportWindow.DayMs,
                    });
                    break;

                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception ex)
        {
            answers.Add("throw:" + ex.GetType().Name);
        }
    }
    result["engineScript"] = answers;
}

static JsonNode? SlurpOrNull(string path)
{
    try { return JsonValue.Create(File.ReadAllText(path)); } catch { return null; }
}

/* `at` is a wall clock and can never match across two processes; the
   judge checks its shape separately and compares the rest exactly. */
static JsonNode? StampNode(BuildStamp.Stamp? s) => s is null ? null : new JsonObject
{
    ["date"] = s.Date,
    ["seq"] = s.Seq,
    ["version"] = s.Version,
    ["fingerprint"] = s.Fingerprint,
    ["at"] = s.At,
};

/* An identity is a type and a value, or nothing at all; null and the
   string "null" must not be allowed to look alike to the judge. */
static JsonNode? Describe(Identity.Ident? i) =>
    i is null ? null : new JsonObject { ["type"] = i.Type, ["value"] = i.Value };

/* No options object here. Handing JsonNode.ToJsonString a bare
   JsonSerializerOptions makes it demand a TypeInfoResolver the moment a
   node holds a value it boxed itself - the bools from Verify() - and it
   throws at the last line after all the work is done. The default
   overload is both correct and what was wanted: compact JSON. */
stdout.Write(result.ToJsonString());
stdout.Flush();

static JsonNode SnapshotNode(Db.Snapshot c) => new JsonObject
{
    ["users"] = c.Users.DeepClone(),
    ["sessions"] = c.Sessions.DeepClone(),
    ["settings"] = c.Settings.DeepClone(),
    ["access_log"] = c.AccessLog.DeepClone(),
    ["driver"] = c.Driver,
    ["error"] = c.Error,
};

static JsonNode ZipShape(byte[] zip, int count)
{
    /* The local headers and the central directory, field by field,
       with the compressed length and the compressed bytes left out -
       they are the only part two valid writers may legitimately
       disagree about. */
    uint R32(int at) => (uint)(zip[at] | (zip[at + 1] << 8) | (zip[at + 2] << 16) | (zip[at + 3] << 24));
    int R16(int at) => zip[at] | (zip[at + 1] << 8);

    var locals = new JsonArray();
    var at = 0;
    for (var i = 0; i < count; i++)
    {
        var nameLen = R16(at + 26);
        var compLen = R32(at + 18);
        locals.Add(new JsonObject
        {
            ["signature"] = R32(at).ToString("X8"),
            ["version"] = R16(at + 4),
            ["flags"] = R16(at + 6),
            ["method"] = R16(at + 8),
            ["modTime"] = R16(at + 10),
            ["modDate"] = R16(at + 12),
            ["crc"] = R32(at + 14).ToString("X8"),
            ["uncompressed"] = R32(at + 22),
            ["nameLength"] = nameLen,
            ["extraLength"] = R16(at + 28),
            ["name"] = Encoding.UTF8.GetString(zip, at + 30, nameLen),
        });
        at += 30 + nameLen + (int)compLen;
    }

    var centralStart = at;
    var central = new JsonArray();
    for (var i = 0; i < count; i++)
    {
        var nameLen = R16(at + 28);
        central.Add(new JsonObject
        {
            ["signature"] = R32(at).ToString("X8"),
            ["versionMadeBy"] = R16(at + 4),
            ["versionNeeded"] = R16(at + 6),
            ["flags"] = R16(at + 8),
            ["method"] = R16(at + 10),
            ["crc"] = R32(at + 16).ToString("X8"),
            ["uncompressed"] = R32(at + 24),
            ["nameLength"] = nameLen,
            ["commentLength"] = R16(at + 32),
            ["diskStart"] = R16(at + 34),
            ["internalAttrs"] = R16(at + 36),
            ["externalAttrs"] = R32(at + 38),
            ["name"] = Encoding.UTF8.GetString(zip, at + 46, nameLen),
        });
        at += 46 + nameLen;
    }

    var end = at;
    return new JsonObject
    {
        ["locals"] = locals,
        ["central"] = central,
        ["endSignature"] = R32(end).ToString("X8"),
        ["entriesOnDisk"] = R16(end + 8),
        ["entriesTotal"] = R16(end + 10),
        ["centralSize"] = R32(end + 12) == (uint)(end - centralStart),
        ["centralOffsetIsEndOfBody"] = R32(end + 16) == (uint)centralStart,
        ["commentLength"] = R16(end + 20),
        ["trailingBytes"] = zip.Length - (end + 22),
    };
}

/* --- payments ---------------------------------------------------------- */

if (job["billScript"] is JsonArray billScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    Db.Reset();
    Notify.Reset();
    Billing.Reset();

    var gatewayCalls = new JsonArray();
    var engineCalls = new JsonArray();
    var delivered = new JsonArray();
    var gatewayAnswers = new Queue<JsonNode?>();
    var engineAnswers = new Queue<JsonNode?>();

    Billing.NowIso = () => "2026-10-05T12:00:00.000Z";
    Billing.NewId = () => "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    Notify.NowIso = () => "2026-10-05T12:00:00.000Z";
    Notify.NewId = () => "11111111-2222-4333-8444-555555555555";

    Billing.HttpsJson = (url, body) =>
    {
        gatewayCalls.Add(new JsonObject { ["url"] = url, ["body"] = body?.DeepClone() });
        var next = gatewayAnswers.Count > 0 ? gatewayAnswers.Dequeue() : null;
        /* A scripted answer of {"throw": "..."} stands for the
           transport failing, which is a different path from the
           gateway answering badly. */
        if (next is JsonObject t && t["throw"] is not null)
            throw new InvalidOperationException(t["throw"]!.GetValue<string>());
        return next?.DeepClone();
    };
    Billing.EngineProxy = (method, path, body) =>
    {
        engineCalls.Add(new JsonObject
        {
            ["method"] = method, ["path"] = path, ["body"] = body?.DeepClone(),
        });
        var next = engineAnswers.Count > 0 ? engineAnswers.Dequeue() : null;
        if (next is JsonObject t && t["throw"] is not null)
            throw new InvalidOperationException(t["throw"]!.GetValue<string>());
        return next?.DeepClone();
    };
    Billing.Deliver = msg => delivered.Add(msg.DeepClone());

    var answers = new JsonArray();
    foreach (var step in billScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "writeConfigBill":
                    Directory.CreateDirectory(Paths.ConfigDir);
                    File.WriteAllText(Paths.Config, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                case "gatewaySays":
                    gatewayAnswers.Clear();
                    foreach (var a in (JsonArray)o["list"]!) gatewayAnswers.Enqueue(a?.DeepClone());
                    answers.Add("scripted");
                    break;
                case "engineSays":
                    engineAnswers.Clear();
                    foreach (var a in (JsonArray)o["list"]!) engineAnswers.Enqueue(a?.DeepClone());
                    answers.Add("scripted");
                    break;
                case "takeCalls":
                {
                    var snap = new JsonObject
                    {
                        ["gateway"] = gatewayCalls.DeepClone(),
                        ["engine"] = engineCalls.DeepClone(),
                        ["delivered"] = delivered.DeepClone(),
                    };
                    /* C# closures capture the VARIABLE, not the
                       value, so rebinding these three is enough - the
                       hooks installed above will append to the new
                       arrays. */
                    gatewayCalls = new JsonArray();
                    engineCalls = new JsonArray();
                    delivered = new JsonArray();
                    answers.Add(snap);
                    break;
                }
                case "catalog": answers.Add(Billing.Catalog(o["lang"]?.GetValue<string>() ?? "en").DeepClone()); break;
                case "planOf": answers.Add(Billing.PlanOf(o["id"]?.GetValue<string>())?.DeepClone()); break;
                case "configured": answers.Add(Billing.Configured()); break;
                case "support": answers.Add(Billing.Support()); break;
                case "publicBase": answers.Add(Billing.PublicBase()); break;
                case "publicPay": answers.Add(Billing.PublicPay(o["row"]?.DeepClone()).DeepClone()); break;
                case "checkout":
                    answers.Add(Billing.Checkout((JsonObject)o["user"]!.DeepClone(),
                                                 o["plan"]?.GetValue<string>()).DeepClone());
                    break;
                case "handleCallback":
                    answers.Add(Billing.HandleCallback((JsonObject)o["query"]!.DeepClone()).DeepClone());
                    break;
                case "history": answers.Add(Billing.History(o["userId"]?.DeepClone()).DeepClone()); break;
                case "findById": answers.Add(Billing.FindById(o["id"]?.DeepClone())?.DeepClone()); break;
                case "warnExpiry":
                    Billing.WarnExpiry(o["user"]?.DeepClone() as JsonObject,
                                       o["license"]?.DeepClone() as JsonObject);
                    answers.Add("warned");
                    break;
                case "okHtml":
                    answers.Add(Billing.OkHtml(o["plan"]!.GetValue<string>(),
                                               o["prefix"]?.GetValue<string>(),
                                               o["key"]?.GetValue<string>()));
                    break;
                case "failHtml": answers.Add(Billing.FailHtml(o["why"]!.GetValue<string>())); break;
                case "setModeBill":
                    Environment.SetEnvironmentVariable("AURION_FAKE_DB_MODE", o["mode"]!.GetValue<string>());
                    answers.Add("mode");
                    break;
                case "clearWireBill":
                {
                    var w = Path.Combine(Paths.Data, "wire.log");
                    if (File.Exists(w)) File.Delete(w);
                    answers.Add("cleared");
                    break;
                }
                case "readWireBill":
                {
                    var w = Path.Combine(Paths.Data, "wire.log");
                    answers.Add(File.Exists(w)
                        ? File.ReadAllText(w, new UTF8Encoding(false)).Trim()
                        : "<nothing>");
                    break;
                }
                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception e)
        {
            answers.Add("error:" + e.Message);
        }
    }
    result["billScript"] = answers;
    Billing.Reset();
    Notify.Reset();
}

/* --- one-time codes, and notifications --------------------------------- */

if (job["otpScript"] is JsonArray otpScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    Otp.Reset();
    Notify.Reset();
    Db.Reset();

    /* Both sides are driven through the same clock and the same code.
       A one-time code is random and a timestamp moves, and neither is
       the thing under test: what is under test is what gets stored,
       what gets logged, and what gets accepted. */
    long fakeNow = 0;
    var codeQueue = new Queue<int>();
    Otp.Now = () => fakeNow;
    Otp.NextCode = () => codeQueue.Count > 0 ? codeQueue.Dequeue() : 100000;

    var answers = new JsonArray();
    foreach (var step in otpScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "now": fakeNow = o["ms"]!.GetValue<long>(); answers.Add("now"); break;
                case "codes":
                    codeQueue.Clear();
                    foreach (var c in (JsonArray)o["list"]!) codeQueue.Enqueue(c!.GetValue<int>());
                    answers.Add("codes");
                    break;
                case "writeStore":
                    Directory.CreateDirectory(Paths.Data);
                    File.WriteAllText(Otp.File_, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                case "deleteStore":
                    if (File.Exists(Otp.File_)) File.Delete(Otp.File_);
                    answers.Add("deleted");
                    break;
                case "readStoreRaw":
                    answers.Add(File.Exists(Otp.File_)
                        ? File.ReadAllText(Otp.File_, new UTF8Encoding(false))
                        : "<no file>");
                    break;
                case "readDb": answers.Add(Otp.ReadDbNode().DeepClone()); break;
                case "checkStored":
                {
                    /* Each side verifies its OWN hash: a random salt
                       means the bytes can never match, but the answer
                       must. */
                    var row = (Otp.ReadDb()["items"] as JsonObject)?[o["key"]!.GetValue<string>()] as JsonObject;
                    answers.Add(row is null
                        ? "no such row"
                        : (JsonNode)JsonValue.Create(
                            Bcrypt.CompareSync(o["code"]!.GetValue<string>(), row["hash"]?.ToString()))!);
                    break;
                }
                case "hashShape":
                {
                    var row = (Otp.ReadDb()["items"] as JsonObject)?[o["key"]!.GetValue<string>()] as JsonObject;
                    var h = row?["hash"]?.ToString();
                    answers.Add(h is null ? "no such row" : h[..7] + ":" + h.Length);
                    break;
                }
                case "clearWire":
                {
                    var w = Path.Combine(Paths.Data, "wire.log");
                    if (File.Exists(w)) File.Delete(w);
                    answers.Add("cleared");
                    break;
                }
                case "readWire":
                {
                    var w = Path.Combine(Paths.Data, "wire.log");
                    answers.Add(File.Exists(w)
                        ? File.ReadAllText(w, new UTF8Encoding(false)).Trim()
                        : "<nothing>");
                    break;
                }
                case "canIssue": answers.Add(Otp.CanIssue(o["id"]!.GetValue<string>())); break;
                case "recordAttempt":
                    Otp.RecordAttempt(o["id"]!.GetValue<string>());
                    answers.Add("recorded");
                    break;
                case "issue":
                    answers.Add(Otp.Issue(o["id"]?.GetValue<string>(),
                                          o["purpose"]?.GetValue<string>() ?? "verify").DeepClone());
                    break;
                case "verify":
                    answers.Add(Otp.Verify(o["id"]?.GetValue<string>(), o["code"]?.GetValue<string>(),
                                           o["purpose"]?.GetValue<string>() ?? "verify"));
                    break;
                case "sixDigits": answers.Add(Otp.SixAsciiDigits(o["s"]!.GetValue<string>())); break;
                case "messageFor":
                    answers.Add(Otp.MessageFor(o["id"]!.GetValue<string>(), o["code"]!.GetValue<string>()));
                    break;
                case "readLog":
                {
                    var f = Mailer.LogFile;
                    answers.Add(File.Exists(f) ? File.ReadAllText(f, new UTF8Encoding(false)) : "<no log>");
                    break;
                }

                /* notifications */
                case "notifyAt":
                    {
                        var iso = o["iso"]!.GetValue<string>();
                        var id = o["id"]!.GetValue<string>();
                        Notify.NowIso = () => iso;
                        Notify.NewId = () => id;
                        answers.Add("set");
                        break;
                    }
                case "list":
                    answers.Add(Notify.List(o["userId"]?.GetValue<string>(),
                                            o["all"]?.GetValue<bool>() ?? false).DeepClone());
                    break;
                case "push":
                    answers.Add(Notify.Push(o["userId"]?.GetValue<string>(), o["kind"]?.GetValue<string>(),
                                            o["title"]?.GetValue<string>(), o["body"]?.GetValue<string>(),
                                            o["payload"]?.DeepClone()).DeepClone());
                    break;
                case "dismiss":
                    answers.Add(Notify.Dismiss(o["userId"]?.GetValue<string>(),
                                               o["id"]?.GetValue<string>()).DeepClone());
                    break;
                case "publicRow": answers.Add(Notify.PublicRow(o["row"]?.DeepClone()).DeepClone()); break;

                case "setMode":
                    Environment.SetEnvironmentVariable("AURION_FAKE_DB_MODE", o["mode"]!.GetValue<string>());
                    answers.Add("mode");
                    break;
                case "setEnvOtp":
                    Environment.SetEnvironmentVariable(o["name"]!.GetValue<string>(),
                        o["value"] is null ? null : o["value"]!.GetValue<string>());
                    answers.Add("env");
                    break;
                case "writeConfigOtp":
                    Directory.CreateDirectory(Paths.ConfigDir);
                    File.WriteAllText(Paths.Config, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception e)
        {
            answers.Add("error:" + e.Message);
        }
    }
    result["otpScript"] = answers;
    Otp.Reset();
    Notify.Reset();
}

/* --- the database gateway ---------------------------------------------- */

if (job["dbScript"] is JsonArray dbScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    Db.Reset();
    var answers = new JsonArray();
    foreach (var step in dbScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "launcher":
                {
                    var l = Db.PythonLauncher();
                    answers.Add(new JsonObject
                    {
                        ["cmd"] = l.Cmd,
                        ["prefix"] = new JsonArray(l.Prefix.Select(x => (JsonNode)JsonValue.Create(x)!).ToArray()),
                    });
                    break;
                }
                case "label": answers.Add(Db.PythonLabel()); break;
                case "dbReset": Db.Reset(); answers.Add("reset"); break;
                /* Each side writes its OWN config file, in its own
                   tree. Handing the C# a parsed value instead would
                   test neither side's reading of the file. */
                case "writeConfig":
                    Directory.CreateDirectory(Paths.ConfigDir);
                    File.WriteAllText(Paths.Config, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                case "writeConfigHuge":
                    Directory.CreateDirectory(Paths.ConfigDir);
                    File.WriteAllText(Paths.Config,
                        "{\"database\":{\"url\":\"postgres://x/y\"},\"pad\":\"" +
                        new string('x', 1024 * 1024 + 16) + "\"}", new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                case "setMode":
                    Environment.SetEnvironmentVariable("AURION_FAKE_DB_MODE", o["mode"]!.GetValue<string>());
                    answers.Add("mode");
                    break;
                case "urlFromConfig": answers.Add(Db.DatabaseUrlFromConfig()); break;
                case "run":
                {
                    var extra = (o["extra"] as JsonArray ?? new JsonArray())
                        .Select(x => x!.GetValue<string>()).ToArray();
                    answers.Add(Db.Run(o["cmd"]!.GetValue<string>(), extra).DeepClone());
                    break;
                }
                case "query":
                    answers.Add(Db.Query(o["sql"]!.GetValue<string>(),
                                         o["params"]?.DeepClone() as JsonArray).DeepClone());
                    break;
                case "exec":
                    answers.Add(Db.Exec(o["sql"]!.GetValue<string>(),
                                        o["params"]?.DeepClone() as JsonArray).DeepClone());
                    break;
                case "reload":
                {
                    var c = Db.Reload();
                    answers.Add(SnapshotNode(c));
                    break;
                }
                case "init":
                {
                    var c = Db.Init();
                    answers.Add(SnapshotNode(c));
                    break;
                }
                case "snapshot": answers.Add(SnapshotNode(Db.CurrentSnapshot())); break;
                case "setting":
                    answers.Add(Db.Setting(o["key"]!.GetValue<string>(), o["fallback"]?.DeepClone())?.DeepClone());
                    break;
                case "setSetting":
                    Db.SetSetting(o["key"]!.GetValue<string>(), o["value"]!.GetValue<string>());
                    answers.Add("set");
                    break;
                case "info": answers.Add(Db.Info().DeepClone()); break;
                case "getUserSettings": answers.Add(Db.GetUserSettings(o["userId"]?.GetValue<string>())?.DeepClone()); break;
                case "putUserSettings":
                    answers.Add(Db.PutUserSettings(o["userId"]?.GetValue<string>(), o["payload"]?.DeepClone())?.DeepClone());
                    break;
                case "setEnv":
                    Environment.SetEnvironmentVariable(o["name"]!.GetValue<string>(),
                        o["value"] is null ? null : o["value"]!.GetValue<string>());
                    answers.Add("env");
                    break;
                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception e)
        {
            /* The message is the answer. These strings are what an
               operator reads in the diagnostics panel, so they are
               compared like any other output. */
            answers.Add("error:" + e.Message);
        }
    }
    result["dbScript"] = answers;
}

/* --- the language packs and the owner pin ------------------------------ */

if (job["i18nScript"] is JsonArray i18nScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    I18n.Reset();
    var answers = new JsonArray();
    foreach (var step in i18nScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "pack":
                {
                    var pack = I18n.Pack(o["lang"]?.GetValue<string>());
                    answers.Add(pack?.DeepClone());
                    break;
                }
                case "t":
                {
                    List<KeyValuePair<string, string>>? vars = null;
                    if (o["vars"] is JsonObject vo)
                    {
                        vars = new List<KeyValuePair<string, string>>();
                        /* Insertion order, which is the order the
                           JavaScript's Object.entries gives back - and
                           it matters, because one substitution can
                           introduce the placeholder of another. */
                        foreach (var kv in vo) vars.Add(new(kv.Key, kv.Value?.ToString() ?? "undefined"));
                    }
                    answers.Add(I18n.T(o["lang"]?.GetValue<string>(), o["key"]!.GetValue<string>(), vars));
                    break;
                }
                case "detect":
                    answers.Add(I18n.Detect(o["query"]?.GetValue<string>(),
                                            o["user"]?.GetValue<string>(),
                                            o["accept"]?.GetValue<string>()));
                    break;
                case "i18nReset": I18n.Reset(); answers.Add("reset"); break;
                case "writePack":
                {
                    var file = Path.Combine(Paths.Lang, o["lang"]!.GetValue<string>() + ".json");
                    Directory.CreateDirectory(Paths.Lang);
                    File.WriteAllText(file, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                }
                case "deletePack":
                {
                    var file = Path.Combine(Paths.Lang, o["lang"]!.GetValue<string>() + ".json");
                    if (File.Exists(file)) File.Delete(file);
                    answers.Add("deleted");
                    break;
                }

                case "ownerFile": answers.Add(Owner.File_.Replace('\\', '/')); break;
                case "readFileGmail": answers.Add(Owner.ReadFileGmail()); break;
                case "normalizeGmail": answers.Add(Owner.NormalizeGmail(o["raw"]?.GetValue<string>())); break;
                case "maskGmail": answers.Add(Owner.MaskGmail(o["raw"]?.GetValue<string>())); break;
                case "lockedOwnerGmail": answers.Add(Owner.LockedOwnerGmail()); break;
                case "lockOwnerGmail":
                {
                    try { answers.Add(Owner.LockOwnerGmail(o["raw"]?.GetValue<string>())); }
                    catch (OwnerGmailException e) { answers.Add("error:" + e.Message + ":" + e.Status); }
                    break;
                }
                case "writeOwnerFile":
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(Owner.File_)!);
                    File.WriteAllText(Owner.File_, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    answers.Add("written");
                    break;
                }
                case "deleteOwnerFile":
                    if (File.Exists(Owner.File_)) File.Delete(Owner.File_);
                    answers.Add("deleted");
                    break;
                case "saveOwnerConfig":
                {
                    var cfg = Config.Load();
                    var ow = cfg["owner"] as JsonObject;
                    var next = new JsonObject();
                    if (ow is not null) foreach (var kv in ow) next[kv.Key] = kv.Value?.DeepClone();
                    next["gmail"] = o["gmail"]!.GetValue<string>();
                    cfg["owner"] = next;
                    Config.Save(cfg);
                    answers.Add("saved");
                    break;
                }
                case "ownerConfig": answers.Add(Config.Load()["owner"]?.DeepClone()); break;
                case "slurpOwnerFile":
                    answers.Add(File.Exists(Owner.File_)
                        ? File.ReadAllText(Owner.File_, new UTF8Encoding(false))
                        : null);
                    break;

                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception)
        {
            answers.Add("throw");
        }
    }
    result["i18nScript"] = answers;
}

/* --- bcrypt ------------------------------------------------------------ */

if (job["bcryptScript"] is JsonArray bcryptScript)
{
    var answers = new JsonArray();
    foreach (var step in bcryptScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "hash":
                    answers.Add(Bcrypt.HashSync(o["password"]!.GetValue<string>(),
                                                o["salt"]!.GetValue<string>()));
                    break;
                case "verify":
                    answers.Add(Bcrypt.CompareSync(o["password"]?.GetValue<string>(),
                                                   o["hash"]?.GetValue<string>()));
                    break;
                case "rounds":
                {
                    var r = Bcrypt.GetRounds(o["hash"]?.GetValue<string>());
                    answers.Add(r is null ? null : JsonValue.Create(r.Value));
                    break;
                }
                case "gensalt":
                    /* Random, so the harness judges its shape and its
                       uniqueness, never its value. */
                    answers.Add(Bcrypt.GenSalt(o["rounds"]!.GetValue<int>()));
                    break;
                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception)
        {
            /* The JavaScript throws on these too. "throw" is an answer
               like any other and is compared as one. */
            answers.Add("throw");
        }
    }
    result["bcryptScript"] = answers;
}

/* --- support window and engine ---------------------------------------- */

if (job["engineScript"] is JsonArray escript)
{
    Environment.SetEnvironmentVariable("AURION_DATA_DIR", job["dataDir"]?.GetValue<string>());
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    BuildId.SourceDir = job["engineDir"]?.GetValue<string>() ?? string.Empty;
    Engine.ForgetHealth();

    /* Time is held still, so "busy" and "offline" are decided by the
       script rather than by how long the C# took to start. */
    long clock = job["startClock"]?.GetValue<long>() ?? 0;
    Engine.Now = () => clock;

    var at = new Engine.Endpoint("127.0.0.1",
        (job["enginePort"]?.GetValue<int>() ?? 0).ToString(System.Globalization.CultureInfo.InvariantCulture));

    var answers = new JsonArray();
    foreach (var step in escript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]?.GetValue<string>())
            {
                case "evaluate":
                    answers.Add(SupportWindow.Evaluate(o["state"], o["now"]?.GetValue<long>()));
                    break;
                case "allowed":
                    answers.Add(SupportWindow.IsAllowedWhileExpired(
                        o["method"]?.GetValue<string>(), o["path"]?.GetValue<string>()));
                    break;
                case "normalise":
                    answers.Add(SupportWindow.NormalisePath(o["path"]?.GetValue<string>()));
                    break;
                case "parseWhen":
                {
                    var v = SupportWindow.ParseWhen(o["value"]?.GetValue<string>());
                    answers.Add(v is null ? null : JsonValue.Create(v.Value));
                    break;
                }

                case "tick": clock = o["to"]!.GetValue<long>(); answers.Add(clock); break;
                case "note": answers.Add(Engine.NoteHealthy(o["ok"]!.GetValue<bool>())); break;
                case "liveness": answers.Add(Engine.Liveness(o["ok"]!.GetValue<bool>())); break;
                case "forget": Engine.ForgetHealth(); answers.Add("forgotten"); break;
                case "derive":
                    answers.Add(Engine.DeriveBuildState(o["data"], o["online"]!.GetValue<bool>()));
                    break;
                case "base":
                {
                    Environment.SetEnvironmentVariable("AURION_ENGINE_HOST", o["envHost"]?.GetValue<string>());
                    Environment.SetEnvironmentVariable("AURION_ENGINE_PORT", o["envPort"]?.GetValue<string>());
                    var b = Engine.Base(o["cfg"]!.AsObject());
                    answers.Add(new JsonObject { ["host"] = b.Host, ["port"] = b.Port });
                    break;
                }

                case "proxy":
                {
                    var answer = await Engine.Proxy(at, o["method"]!.GetValue<string>(),
                                                    o["path"]!.GetValue<string>(), o["body"],
                                                    o["timeout"]?.GetValue<int>() ?? 25000);
                    answers.Add(answer);
                    break;
                }
                case "healthy": answers.Add(await Engine.Healthy(at)); break;
                case "requestStatus":
                {
                    var r = await Engine.Request(at, o["method"]!.GetValue<string>(),
                                                 o["path"]!.GetValue<string>(), o["body"],
                                                 o["timeout"]?.GetValue<int>() ?? 25000);
                    answers.Add(new JsonObject { ["status"] = r.Status, ["data"] = r.Data });
                    break;
                }
                case "constants":
                    answers.Add(new JsonObject
                    {
                        ["health"] = Engine.HealthTimeoutMs,
                        ["grace"] = Engine.EngineBusyGraceMs,
                        ["days"] = SupportWindow.SupportGraceDays,
                        ["graceMs"] = SupportWindow.GraceMs,
                        ["dayMs"] = SupportWindow.DayMs,
                    });
                    break;

                default: answers.Add("unknown-op"); break;
            }
        }
        catch (Exception ex)
        {
            answers.Add("throw:" + ex.GetType().Name);
        }
    }
    result["engineScript"] = answers;
}

static JsonNode? SlurpOrNull(string path)
{
    try { return JsonValue.Create(File.ReadAllText(path)); } catch { return null; }
}

/* `at` is a wall clock and can never match across two processes; the
   judge checks its shape separately and compares the rest exactly. */
static JsonNode? StampNode(BuildStamp.Stamp? s) => s is null ? null : new JsonObject
{
    ["date"] = s.Date,
    ["seq"] = s.Seq,
    ["version"] = s.Version,
    ["fingerprint"] = s.Fingerprint,
    ["at"] = s.At,
};

/* An identity is a type and a value, or nothing at all; null and the
   string "null" must not be allowed to look alike to the judge. */
static JsonNode? Describe(Identity.Ident? i) =>
    i is null ? null : new JsonObject { ["type"] = i.Type, ["value"] = i.Value };

/* No options object here. Handing JsonNode.ToJsonString a bare
   JsonSerializerOptions makes it demand a TypeInfoResolver the moment a
   node holds a value it boxed itself - the bools from Verify() - and it
   throws at the last line after all the work is done. The default
   overload is both correct and what was wanted: compact JSON. */
stdout.Write(result.ToJsonString());
stdout.Flush();

static JsonNode SnapshotNode(Db.Snapshot c) => new JsonObject
{
    ["users"] = c.Users.DeepClone(),
    ["sessions"] = c.Sessions.DeepClone(),
    ["settings"] = c.Settings.DeepClone(),
    ["access_log"] = c.AccessLog.DeepClone(),
    ["driver"] = c.Driver,
    ["error"] = c.Error,
};
