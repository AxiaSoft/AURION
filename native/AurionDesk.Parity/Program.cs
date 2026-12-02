using System.Net.WebSockets;
using System.Net.Http;
using System.Net;
using System.IO.Compression;
using System.Text.Json;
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

/* --- keeping the engine alive ------------------------------------------ */

if (job["supScript"] is JsonArray supScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    EngineSupervisor.Reset();

    var supNow = 1_000_000L;
    var supHealthy = false;
    var supHealthyFor = -1;
    var supHeld = false;
    var supWindows = false;
    var supStarts = new JsonArray();
    var supLogs = new JsonArray();
    var supCalls = new JsonArray();
    var supStartOk = true;
    var supRequestAnswers = new Queue<JsonNode?>();
    var supStopStatus = 1;
    var supStopSaid = "";
    var supExe = new Queue<JsonNode?>();

    EngineSupervisor.Now = () => DateTime.UnixEpoch.AddMilliseconds(supNow);
    EngineSupervisor.Healthy = () =>
    {
        if (supHealthyFor < 0) return supHealthy;
        if (supHealthyFor == 0) return false;
        supHealthyFor -= 1;
        return true;
    };
    EngineSupervisor.PortHeld = () => supHeld;
    EngineSupervisor.IsWindows = () => supWindows;
    EngineSupervisor.LogSink = t => supLogs.Add(t);
    EngineSupervisor.Sleep = ms => { supNow += ms; };
    EngineSupervisor.Starter = () =>
    {
        supStarts.Add(supNow);
        return supStartOk;
    };
    EngineSupervisor.Request = (method, pathName, body, timeout) =>
    {
        supCalls.Add(new JsonObject
        {
            ["method"] = method, ["path"] = pathName, ["timeout"] = timeout,
        });
        var next = supRequestAnswers.Count > 0 ? supRequestAnswers.Dequeue() : null;
        if (next is JsonObject t && t["throw"] is not null)
            throw new InvalidOperationException(t["throw"]!.GetValue<string>());
        return next?.DeepClone();
    };
    EngineSupervisor.StopScript = () => (supStopStatus, supStopSaid);
    EngineSupervisor.RealExecutable = _ =>
    {
        var next = supExe.Count > 0 ? supExe.Dequeue() : null;
        return next is null || next.GetValueKind() == JsonValueKind.Null ? null : next.GetValue<string>();
    };

    var supAnswers = new JsonArray();
    foreach (var step in supScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "writeConfigSup":
                    Directory.CreateDirectory(Paths.ConfigDir);
                    File.WriteAllText(Paths.Config, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    supAnswers.Add("written");
                    break;

                case "writeFileSup":
                {
                    var full = Path.Combine(Paths.Root, o["path"]!.GetValue<string>());
                    Directory.CreateDirectory(Path.GetDirectoryName(full)!);
                    File.WriteAllText(full, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    supAnswers.Add("written");
                    break;
                }

                case "setEnvSup":
                {
                    var val = o["value"];
                    Environment.SetEnvironmentVariable(o["name"]!.GetValue<string>(),
                        val is null || val.GetValueKind() == JsonValueKind.Null ? null : val.GetValue<string>());
                    supAnswers.Add("set");
                    break;
                }

                case "world":
                    if (o.ContainsKey("now")) supNow = o["now"]!.GetValue<long>();
                    if (o.ContainsKey("healthy")) { supHealthy = Auth.Truthy(o["healthy"]); supHealthyFor = -1; }
                    if (o.ContainsKey("healthyFor")) supHealthyFor = (int)Auth.ToNumber(o["healthyFor"]);
                    if (o.ContainsKey("held")) supHeld = Auth.Truthy(o["held"]);
                    if (o.ContainsKey("windows")) supWindows = Auth.Truthy(o["windows"]);
                    if (o.ContainsKey("startOk")) supStartOk = Auth.Truthy(o["startOk"]);
                    if (o.ContainsKey("stopStatus")) supStopStatus = (int)Auth.ToNumber(o["stopStatus"]);
                    if (o.ContainsKey("stopSaid")) supStopSaid = o["stopSaid"]!.GetValue<string>();
                    if (o.ContainsKey("requests"))
                    {
                        supRequestAnswers.Clear();
                        foreach (var r in o["requests"]!.AsArray()) supRequestAnswers.Enqueue(r?.DeepClone());
                    }
                    if (o.ContainsKey("exe"))
                    {
                        supExe.Clear();
                        foreach (var e in o["exe"]!.AsArray()) supExe.Enqueue(e?.DeepClone());
                    }
                    supAnswers.Add("world");
                    break;

                case "advance": supNow += o["ms"]!.GetValue<long>(); supAnswers.Add(supNow); break;

                case "tick": EngineSupervisor.Tick(); supAnswers.Add("ticked"); break;
                case "state": supAnswers.Add(EngineSupervisor.State()); break;
                case "resume": supAnswers.Add(EngineSupervisor.Resume(o["why"])); break;
                case "startWatch": supAnswers.Add(EngineSupervisor.Start()); break;
                case "stopWatch": EngineSupervisor.Stop(); supAnswers.Add("stopped"); break;
                case "enginePort":
                {
                    var p2 = EngineSupervisor.EnginePort();
                    /* JSON has no NaN; JavaScript writes null for it */
                    supAnswers.Add(double.IsNaN(p2) ? null : JsonValue.Create(p2));
                    break;
                }

                case "findPython":
                {
                    var py = EngineSupervisor.FindPython();
                    supAnswers.Add(new JsonObject
                    {
                        ["cmd"] = Rel(py.Cmd),
                        ["args"] = new JsonArray(py.Args.Select(a => (JsonNode)a!).ToArray()),
                        ["from"] = py.From,
                    });
                    break;
                }

                case "stopEngine": supAnswers.Add(EngineSupervisor.StopEngine(o["opts"]?.AsObject())); break;
                case "replaceEngine": supAnswers.Add(EngineSupervisor.ReplaceEngine(o["opts"]?.AsObject())); break;

                case "drain":
                    supAnswers.Add(new JsonObject
                    {
                        ["logs"] = supLogs.DeepClone(),
                        ["starts"] = supStarts.DeepClone(),
                        ["calls"] = supCalls.DeepClone(),
                    });
                    supLogs = new JsonArray();
                    supStarts = new JsonArray();
                    supCalls = new JsonArray();
                    EngineSupervisor.LogSink = t => supLogs.Add(t);
                    EngineSupervisor.Starter = () => { supStarts.Add(supNow); return supStartOk; };
                    EngineSupervisor.Request = (method, pathName, body, timeout) =>
                    {
                        supCalls.Add(new JsonObject
                        {
                            ["method"] = method, ["path"] = pathName, ["timeout"] = timeout,
                        });
                        var next = supRequestAnswers.Count > 0 ? supRequestAnswers.Dequeue() : null;
                        if (next is JsonObject t2 && t2["throw"] is not null)
                            throw new InvalidOperationException(t2["throw"]!.GetValue<string>());
                        return next?.DeepClone();
                    };
                    break;

                case "deskLog":
                {
                    var f = Path.Combine(Paths.Data, "logs", "desk.log");
                    supAnswers.Add(File.Exists(f)
                        ? new JsonArray(File.ReadAllLines(f, new UTF8Encoding(false))
                            .Where(l => l.Length > 0).Select(l => (JsonNode)l!).ToArray())
                        : new JsonArray());
                    break;
                }

                default: supAnswers.Add("unknown-op"); break;
            }
        }
        catch (Exception e)
        {
            supAnswers.Add("error:" + e.Message);
        }
    }
    result["supScript"] = supAnswers;
    EngineSupervisor.Reset();

    /* A path under the tree each side was given, so the two answers do
       not differ by which temporary directory this run happened to
       get. */
    string Rel(string p)
    {
        /* Separators are normalised on BOTH sides before comparing:
           the runtime.env in this test holds forward slashes and
           Paths.Root on Windows holds backslashes, and that is a
           difference in the test's own plumbing, not in the port. */
        var norm = p.Replace('\\', '/');
        var root = Paths.Root.Replace('\\', '/');
        if (norm.StartsWith(root, StringComparison.OrdinalIgnoreCase))
            return "<root>" + norm.Substring(root.Length);
        /* Windows hands back the long form of a path whose short 8.3
           form was written into the file, so the prefix can differ
           while naming the same directory. Fall back to the last
           segment of the root, which is the name this harness chose. */
        var leaf = "/" + root.TrimEnd('/').Split('/').Last() + "/";
        var cut = norm.IndexOf(leaf, StringComparison.OrdinalIgnoreCase);
        return cut >= 0 ? "<root>" + norm.Substring(cut + leaf.Length - 1) : norm;
    }
}

/* --- accounts, sessions and tokens ------------------------------------- */

if (job["authScript"] is JsonArray authScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    Db.Reset();
    Auth.Reset();

    var auNow = 1_770_000_000_000L;
    var auUuids = new Queue<string>();
    var auRandom = new Queue<string>();

    Auth.Now = () => DateTime.UnixEpoch.AddMilliseconds(auNow);
    Auth.NewId = () => auUuids.Count > 0 ? auUuids.Dequeue() : "00000000-0000-4000-8000-000000000000";
    Auth.RandomBytes = n =>
    {
        if (auRandom.Count > 0) return Convert.FromHexString(auRandom.Dequeue());
        var filled = new byte[n];
        for (var i = 0; i < n; i++) filled[i] = (byte)(i & 0xff);
        return filled;
    };

    JsonNode? AuUser(JsonNode? o) => o is null ? null
        : (o.GetValueKind() == JsonValueKind.String ? Auth.FindById(o) : o);

    var auAnswers = new JsonArray();
    foreach (var step in authScript)
    {
        var o = step!.AsObject();
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "writeConfigAuth":
                    Directory.CreateDirectory(Paths.ConfigDir);
                    File.WriteAllText(Paths.Config, o["text"]!.GetValue<string>(), new UTF8Encoding(false));
                    auAnswers.Add("written");
                    break;

                case "seed":
                    auNow = o["now"]!.GetValue<long>();
                    auUuids.Clear();
                    foreach (var u in o["uuids"]?.AsArray() ?? new JsonArray())
                        auUuids.Enqueue(u!.GetValue<string>());
                    auRandom.Clear();
                    foreach (var r in o["random"]?.AsArray() ?? new JsonArray())
                        auRandom.Enqueue(r!.GetValue<string>());
                    auAnswers.Add("seeded");
                    break;

                case "tick":
                    auNow += o["ms"]!.GetValue<long>();
                    auAnswers.Add(auNow);
                    break;

                case "boot": Auth.Boot(); auAnswers.Add("booted"); break;
                case "bootId": auAnswers.Add(Auth.BootId()); break;
                case "rotateBoot": auAnswers.Add(Auth.RotateBoot()); break;
                case "secret": auAnswers.Add(Auth.Secret()); break;
                case "nowIso": auAnswers.Add(Auth.NowIso()); break;
                case "sessionHours": auAnswers.Add(Auth.SessionHours()); break;
                case "bcryptSafe": auAnswers.Add(Auth.BcryptSafe(o["text"])); break;
                case "bcryptSafeCodes":
                {
                    var chars = (o["codes"]?.AsArray() ?? new JsonArray())
                        .Select(c2 => (char)c2!.GetValue<int>()).ToArray();
                    var safe = Auth.BcryptSafe(new string(chars));
                    var auCodes = new JsonArray();
                    foreach (var ch in safe) auCodes.Add((int)ch);
                    auAnswers.Add(auCodes);
                    break;
                }
                case "clientIp": auAnswers.Add(Auth.ClientIp(o["req"])); break;
                case "clientUa": auAnswers.Add(Auth.ClientUa(o["req"])); break;
                case "extractToken": auAnswers.Add(Auth.ExtractToken(o["req"])); break;
                case "localOperator": auAnswers.Add(Auth.LocalOperator()); break;
                case "publicUser": auAnswers.Add(Auth.PublicUser(o["user"])); break;
                case "publicSettings": auAnswers.Add(Auth.PublicSettings(o["row"])); break;

                case "createUser": auAnswers.Add(Auth.CreateUser(o["opts"]!.AsObject())); break;

                case "authenticate":
                {
                    var u = Auth.Authenticate(o["login"], o["password"]);
                    /* never answer with the stored hash; the id is
                       enough to say who got in */
                    auAnswers.Add(u is null ? null : Auth.PublicUser(u));
                    break;
                }

                case "findByUsername": auAnswers.Add(Auth.PublicUser(Auth.FindByUsername(o["name"]))); break;
                case "findById": auAnswers.Add(Auth.PublicUser(Auth.FindById(o["id"]))); break;
                case "findByIdentity": auAnswers.Add(Auth.PublicUser(Auth.FindByIdentity(o["raw"]))); break;
                case "hasOwner": auAnswers.Add(Auth.HasOwner()); break;
                case "firstRun": auAnswers.Add(Auth.FirstRun()); break;
                case "needsOwner": auAnswers.Add(Auth.NeedsOwner()); break;
                case "listUsers": auAnswers.Add(Auth.ListUsers()); break;
                case "listAccess": auAnswers.Add(Auth.ListAccess(o["limit"])); break;

                case "sign": auAnswers.Add(Auth.Sign(AuUser(o["user"]), o["req"])); break;
                case "verify": auAnswers.Add(Auth.Verify(o["token"]?.GetValue<string>())); break;
                case "tokenValid": auAnswers.Add(Auth.PublicUser(Auth.TokenValid(o["payload"]))); break;
                case "middleware": auAnswers.Add(Auth.MiddlewareDecision(o["req"])); break;
                case "optional": auAnswers.Add(Auth.OptionalDecision(o["req"])); break;

                case "requireRole":
                {
                    var roles = (o["roles"]?.AsArray() ?? new JsonArray())
                        .Select(r => r!.GetValue<string>()).ToArray();
                    auAnswers.Add(Auth.RoleDecision(o["user"], roles));
                    break;
                }

                case "revokeSession": Auth.RevokeSession(o["jti"]); auAnswers.Add("revoked"); break;
                case "revokeUserSessions": Auth.RevokeUserSessions(o["id"]); auAnswers.Add("revoked"); break;
                case "updateLanguage": auAnswers.Add(Auth.UpdateLanguage(o["id"], o["language"])); break;
                case "setDisabled":
                    auAnswers.Add(Auth.SetDisabled(o["id"], Auth.Truthy(o["disabled"]), o["actor"], o["req"]));
                    break;
                case "setRole":
                    auAnswers.Add(Auth.SetRole(o["id"], o["role"]?.GetValue<string>(), o["actor"], o["req"]));
                    break;
                case "updateProfile": auAnswers.Add(Auth.UpdateProfile(o["id"], o["patch"]!.AsObject())); break;
                case "attachChannel": auAnswers.Add(Auth.AttachChannel(o["id"], o["ident"])); break;
                case "markVerified": auAnswers.Add(Auth.MarkVerified(o["id"], o["type"])); break;
                case "setPassword": auAnswers.Add(Auth.SetPassword(o["id"], o["current"], o["next"])); break;

                case "totpStart":
                {
                    var r = Auth.TotpStart(o["id"]);
                    /* the secret is random on both sides; what is
                       compared is that one was issued, how long it is
                       and the otpauth shape around it */
                    if (r["secret"] is not null)
                    {
                        var sec = r["secret"]!.GetValue<string>();
                        r["secret"] = $"<{sec.Length} base32 chars>";
                        if (r["otpauth"] is not null)
                            r["otpauth"] = r["otpauth"]!.GetValue<string>().Replace(sec, "<secret>");
                    }
                    auAnswers.Add(r);
                    break;
                }
                case "totpConfirm": auAnswers.Add(Auth.TotpConfirm(o["id"], o["code"]?.GetValue<string>())); break;
                case "totpDisable": auAnswers.Add(Auth.TotpDisable(o["id"], o["code"]?.GetValue<string>())); break;
                case "totpCheck": auAnswers.Add(Auth.TotpCheck(AuUser(o["user"]), o["code"]?.GetValue<string>())); break;
                case "totpRoundTripDisable":
                {
                    var user = Auth.FindById(o["id"]);
                    var plain = Totp.UnwrapSecret(user?["totp_secret"]?.GetValue<string>(), Auth.Secret());
                    var realNow = (long)(DateTime.UtcNow - DateTime.UnixEpoch).TotalMilliseconds;
                    var code = Totp.TotpAt(Totp.Base32Decode(plain), 30, realNow);
                    var off = Auth.TotpDisable(o["id"], code);
                    auAnswers.Add(new JsonObject
                    {
                        ["ok"] = off["ok"]?.DeepClone(),
                        ["disabled"] = off["user"] is null ? null
                            : Auth.ToNumber(off["user"]!["totp_enabled"]) == 0,
                    });
                    break;
                }

                case "totpRoundTrip":
                {
                    /* each side asks its OWN store for its own secret,
                       makes its own code and confirms it - no secret
                       and no code crosses the wire */
                    var user = Auth.FindById(o["id"]);
                    var plain = Totp.UnwrapSecret(user?["totp_secret"]?.GetValue<string>(), Auth.Secret());
                    var realNow = (long)(DateTime.UtcNow - DateTime.UnixEpoch).TotalMilliseconds;
                    var code = Totp.TotpAt(Totp.Base32Decode(plain), 30, realNow);
                    var confirmed = Auth.TotpConfirm(o["id"], code);
                    auAnswers.Add(new JsonObject
                    {
                        ["digits"] = code.Length,
                        ["confirmed"] = confirmed["ok"]?.DeepClone(),
                        ["enabled"] = confirmed["user"]?["totp_enabled"]?.DeepClone(),
                    });
                    break;
                }

                case "issueTicket": auAnswers.Add(Auth.IssueTotpTicket(AuUser(o["user"]))); break;
                case "peekTicket": auAnswers.Add(Auth.PublicUser(Auth.PeekTotpTicket(o["ticket"]?.GetValue<string>()))); break;
                case "consumeTicket": auAnswers.Add(Auth.PublicUser(Auth.ConsumeTotpTicket(o["ticket"]?.GetValue<string>()))); break;

                case "getSettings": auAnswers.Add(Auth.GetSettings(o["id"])); break;
                case "saveSettings": auAnswers.Add(Auth.SaveSettings(o["id"], o["patch"]!.AsObject())); break;

                case "logAccess":
                    Auth.LogAccess(o["user"], o["action"], o["detail"], o["req"]);
                    auAnswers.Add("logged");
                    break;

                case "ownSecretLength": auAnswers.Add(Auth.Secret().Length); break;

                case "verifyOwnToken":
                {
                    /* a token this side signed, verified by this side:
                       neither the secret nor the signature travels */
                    var tok = Auth.Sign(AuUser(o["user"]), null);
                    JsonNode? payload;
                    try { payload = Auth.Verify(tok); }
                    catch (Exception e) { auAnswers.Add("error:" + e.Message); break; }
                    var user2 = Auth.TokenValid(payload);
                    auAnswers.Add(new JsonObject
                    {
                        ["parts"] = tok.Split('.').Length,
                        ["accepted"] = Auth.Truthy(user2),
                        ["sub"] = payload?["sub"]?.DeepClone(),
                        ["role"] = payload?["role"]?.DeepClone(),
                        ["owner"] = payload?["owner"]?.DeepClone(),
                        ["exp_minus_iat"] = Auth.ToNumber(payload?["exp"]) - Auth.ToNumber(payload?["iat"]),
                    });
                    break;
                }

                case "dbShape":
                {
                    var snap = Db.Reload();
                    JsonArray Strip(JsonNode? rows, string[] drop)
                    {
                        var outp = new JsonArray();
                        foreach (var r in rows as JsonArray ?? new JsonArray())
                        {
                            var c = r?.DeepClone()?.AsObject() ?? new JsonObject();
                            foreach (var d in drop) if (c.ContainsKey(d)) c[d] = c[d] is null ? null : "<redacted>";
                            outp.Add(c);
                        }
                        return outp;
                    }
                    auAnswers.Add(new JsonObject
                    {
                        ["users"] = Strip(snap.Users, new[] { "password_hash", "totp_secret" }),
                        ["sessions"] = snap.Sessions?.DeepClone(),
                        ["access_log"] = snap.AccessLog?.DeepClone(),
                    });
                    break;
                }

                case "ownHashVerifies":
                {
                    /* the hash itself is salted and differs; what has
                       to agree is that each side's own store accepts
                       the password it was given and refuses another */
                    var user = Auth.FindById(o["id"]);
                    var hash = user?["password_hash"]?.GetValue<string>();
                    auAnswers.Add(new JsonObject
                    {
                        ["right"] = Bcrypt.CompareSync(Auth.BcryptSafe(o["password"]), hash),
                        ["wrong"] = Bcrypt.CompareSync("definitely-not-" + Auth.JsText(o["password"]), hash),
                        ["cost"] = Bcrypt.GetRounds(hash),
                        ["length"] = hash?.Length ?? -1,
                    });
                    break;
                }

                default: auAnswers.Add("unknown-op"); break;
            }
        }
        catch (Auth.AuthError e)
        {
            auAnswers.Add($"error:{e.Status}:{e.Message}");
        }
        catch (Exception e)
        {
            auAnswers.Add("error:" + e.Message);
        }
    }
    result["authScript"] = auAnswers;
    Auth.Reset();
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

/* --- github-update: the whole module, driven through the transport seam -- */

if (job["ghScript"] is JsonArray ghScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    GithubUpdate.Reset();

    var ghNow = 1_700_000_000_000L;
    var ghReplies = new Queue<JsonObject>();
    var ghSent = new JsonArray();
    var ghBytes = new JsonArray();

    GithubUpdate.Now = () => DateTime.UnixEpoch.AddMilliseconds(ghNow);
    GithubUpdate.Transport = (host, pathName, headers, timeout) =>
    {
        ghSent.Add(new JsonObject
        {
            ["host"] = host,
            ["path"] = pathName,
            ["timeout"] = timeout,
            ["auth"] = headers.ContainsKey("Authorization") ? "bearer" : "",
            ["ifNoneMatch"] = headers.TryGetValue("If-None-Match", out var ghInm) ? ghInm : "",
            ["accept"] = headers.TryGetValue("Accept", out var ghAcc) ? ghAcc : "",
            ["agent"] = headers.TryGetValue("User-Agent", out var ghUa) ? ghUa : "",
            ["apiVersion"] = headers.TryGetValue("X-GitHub-Api-Version", out var ghAv) ? ghAv : "",
        });

        var next = ghReplies.Count > 0 ? ghReplies.Dequeue() : new JsonObject { ["fault"] = "ENOREPLY" };
        if (next.ContainsKey("fault"))
        {
            throw new GithubUpdate.TransportFault(next["fault"] is null ? "" : next["fault"]!.GetValue<string>());
        }
        /* a request that times out is destroyed, exactly as the
           JavaScript destroys it - the caller never sees the word */
        if (next["timeout"] is not null && next["timeout"]!.GetValue<bool>())
        {
            throw new GithubUpdate.TransportFault("");
        }

        var ghHeaders = new Dictionary<string, string>();
        foreach (var kv in next["headers"] as JsonObject ?? new JsonObject())
        {
            ghHeaders[kv.Key] = kv.Value is null ? "" : kv.Value.GetValue<string>();
        }
        var ghBody = Convert.FromBase64String(next["b64"] is null ? "" : next["b64"]!.GetValue<string>());
        var ghSpan = next["chunk"] is null ? 0 : (int)next["chunk"]!.GetValue<double>();
        if (ghSpan <= 0) ghSpan = Math.Max(1, ghBody.Length);
        var ghChunks = new List<byte[]>();
        for (var i = 0; i < ghBody.Length; i += ghSpan)
        {
            var take = Math.Min(ghSpan, ghBody.Length - i);
            var piece = new byte[take];
            Array.Copy(ghBody, i, piece, 0, take);
            ghChunks.Add(piece);
        }
        return new GithubUpdate.Reply((int)next["status"]!.GetValue<double>(), ghHeaders, ghChunks);
    };

    JsonNode? GhErr(Exception e)
    {
        var row = new JsonObject { ["error"] = e.Message };
        if (e is GithubUpdate.GithubError ge)
        {
            if (ge.ResetAt is not null) row["resetAt"] = ge.ResetAt;
            if (ge.RetryAfterSeconds is not null) row["retryAfterSeconds"] = ge.RetryAfterSeconds;
        }
        return row;
    }

    string GhSha1(byte[] b) => Convert.ToHexString(System.Security.Cryptography.SHA1.HashData(b)).ToLowerInvariant();

    JsonArray GhZipShape(Dictionary<string, byte[]> map)
    {
        var rows = map.Keys.OrderBy(k => k, StringComparer.Ordinal).Select(k => (JsonNode)new JsonObject
        {
            ["name"] = k,
            ["len"] = map[k].Length,
            ["sha1"] = GhSha1(map[k]),
        }).ToArray();
        return new JsonArray(rows);
    }

    var ghAnswers = new JsonArray();
    foreach (var step in ghScript)
    {
        var o = step!.AsObject();
        try
        {
            JsonNode? v;
            switch (o["op"]!.GetValue<string>())
            {
                case "writeRootGh":
                {
                    var full = Path.Combine(Paths.Root, o["path"]!.GetValue<string>());
                    Directory.CreateDirectory(Path.GetDirectoryName(full)!);
                    File.WriteAllBytes(full, Convert.FromBase64String(o["b64"]!.GetValue<string>()));
                    v = "written";
                    break;
                }

                case "setEnvGh":
                    Environment.SetEnvironmentVariable(o["name"]!.GetValue<string>(),
                        o["value"] is null || o["value"]!.GetValueKind() == JsonValueKind.Null
                            ? null : o["value"]!.GetValue<string>());
                    v = "set";
                    break;

                case "clockGh": ghNow = (long)o["ms"]!.GetValue<double>(); v = ghNow; break;

                case "netGh":
                    ghReplies.Clear();
                    foreach (var r in o["replies"] as JsonArray ?? new JsonArray())
                        ghReplies.Enqueue((JsonObject)r!.DeepClone());
                    v = "armed";
                    break;

                case "dropCacheGh":
                    /* a restarted backend: the on-disk cache is all it has */
                    GithubUpdate.DropCacheMemory();
                    v = "dropped";
                    break;

                case "isShippableGh": v = GithubUpdate.IsShippable(o["path"]?.GetValue<string>()); break;
                case "isProtectedGh": v = GithubUpdate.IsProtected(o["path"]?.GetValue<string>()); break;

                case "getSourceGh":
                {
                    var s = GithubUpdate.GetSource(o["cfg"]);
                    v = new JsonObject
                    {
                        ["owner"] = s.Owner,
                        ["repo"] = s.Repo,
                        ["branch"] = s.Branch,
                        ["token"] = s.Token,
                        ["ignored_branch"] = s.IgnoredBranch,
                    };
                    break;
                }

                case "describeGh": v = GithubUpdate.Describe(GithubUpdate.GetSource(o["cfg"])); break;

                case "blobShaGh":
                    v = GithubUpdate.BlobSha(Convert.FromBase64String(o["b64"]!.GetValue<string>()));
                    break;

                case "localBlobShaGh": v = GithubUpdate.LocalBlobSha(o["path"]!.GetValue<string>()); break;
                case "localVersionGh": v = GithubUpdate.LocalFactoryVersion(); break;
                case "rateStateGh": v = GithubUpdate.RateState(); break;
                case "rateExhaustedGh": v = GithubUpdate.RateExhausted(); break;
                case "rateErrorGh": v = GhErr(GithubUpdate.RateLimitError()); break;

                case "firstParentChainGh": v = GithubUpdate.FirstParentChain(o["list"]); break;

                case "landingForGh":
                    v = GithubUpdate.LandingFor(o["list"],
                        (JsonArray)(o["chain"] ?? new JsonArray()).DeepClone(),
                        o["sha"] is null ? "" : GithubUpdate.JsTextOf(o["sha"]));
                    break;

                case "requestGh":
                    try
                    {
                        v = GithubUpdate.Request(GithubUpdate.GetSource(o["cfg"]),
                            o["path"]!.GetValue<string>(),
                            o["timeout"] is null ? 20000 : (int)o["timeout"]!.GetValue<double>());
                    }
                    catch (Exception e) { v = GhErr(e); }
                    break;

                case "downloadGh":
                    try
                    {
                        var buf = GithubUpdate.Download(GithubUpdate.GetSource(o["cfg"]),
                            o["url"]!.GetValue<string>(), 120000, 0, n => ghBytes.Add(n));
                        v = new JsonObject { ["len"] = buf.Length, ["sha1"] = GhSha1(buf) };
                    }
                    catch (Exception e) { v = GhErr(e); }
                    break;

                case "readZipGh":
                    try { v = GhZipShape(GithubUpdate.ReadZip(Convert.FromBase64String(o["b64"]!.GetValue<string>()))); }
                    catch (Exception e) { v = GhErr(e); }
                    break;

                case "fetchSnapshotGh":
                    try { v = GhZipShape(GithubUpdate.FetchSnapshot(o["cfg"], o["ref"]?.GetValue<string>())); }
                    catch (Exception e) { v = GhErr(e); }
                    break;

                case "fetchFileGh":
                    try
                    {
                        var got = GithubUpdate.FetchFile(o["cfg"], o["file"]);
                        v = new JsonObject
                        {
                            ["filePath"] = got.FilePath,
                            ["hash"] = got.Hash,
                            ["len"] = got.Buffer.Length,
                            ["sha1"] = GhSha1(got.Buffer),
                        };
                    }
                    catch (Exception e) { v = GhErr(e); }
                    break;

                case "remoteVersionGh":
                    try { v = GithubUpdate.RemoteVersion(o["cfg"], o["entry"]); }
                    catch (Exception e) { v = GhErr(e); }
                    break;

                case "dailySeqGh":
                    try
                    {
                        v = GithubUpdate.DailySeq(GithubUpdate.GetSource(o["cfg"]),
                            o["when"] is null ? "" : GithubUpdate.JsTextOf(o["when"]),
                            o["sha"] is null ? "" : GithubUpdate.JsTextOf(o["sha"]));
                    }
                    catch (Exception e) { v = GhErr(e); }
                    break;

                case "resolveTargetGh":
                    try { v = GithubUpdate.ResolveTarget(GithubUpdate.GetSource(o["cfg"])); }
                    catch (Exception e) { v = GhErr(e); }
                    break;

                case "checkGh":
                    try { v = GithubUpdate.Check(o["cfg"], o["opts"] as JsonObject); }
                    catch (Exception e) { v = GhErr(e); }
                    break;

                case "drainGh":
                    v = new JsonObject
                    {
                        ["sent"] = ghSent.DeepClone(),
                        ["bytes"] = ghBytes.DeepClone(),
                        ["left"] = ghReplies.Count,
                    };
                    ghSent = new JsonArray();
                    ghBytes = new JsonArray();
                    break;

                case "cacheGh":
                {
                    var f = Path.Combine(Paths.Data, "github-cache.json");
                    if (!File.Exists(f)) { v = null; break; }
                    var parsed = JsonNode.Parse(File.ReadAllText(f, new UTF8Encoding(false)));
                    var cPaths = parsed?["paths"] as JsonObject ?? new JsonObject();
                    var keys = cPaths.Select(kv => kv.Key).OrderBy(k => k, StringComparer.Ordinal).ToList();
                    v = new JsonObject
                    {
                        ["keys"] = new JsonArray(keys.Select(k => (JsonNode)k!).ToArray()),
                        ["rate"] = (parsed?["rate"] ?? new JsonObject()).DeepClone(),
                        ["etags"] = new JsonArray(keys
                            .Select(k => (JsonNode)GithubUpdate.JsTextOf(cPaths[k]?["etag"])!).ToArray()),
                        ["at"] = new JsonArray(keys
                            .Select(k => (JsonNode)(cPaths[k]?["at"]?.GetValue<double>() ?? 0)).ToArray()),
                        ["bodyLens"] = new JsonArray(keys
                            .Select(k => (JsonNode)GithubUpdate.JsTextOf(cPaths[k]?["body"]).Length).ToArray()),
                    };
                    break;
                }

                default: v = "unknown-op"; break;
            }
            ghAnswers.Add(v is null ? null : v.DeepClone());
        }
        catch (Exception e)
        {
            ghAnswers.Add("error:" + e.Message);
        }
    }
    result["ghScript"] = ghAnswers;
    GithubUpdate.Reset();
}


/* --- updater: the whole module, with the clock, the platform, the old
       server's sockets, the PowerShell and the timer as the only seams - */

if (job["updScript"] is JsonArray updScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    GithubUpdate.Reset();
    Updater.Reset();
    BuildStamp.Reset();
    /* the engine source, which is what the fingerprint is taken over */
    BuildId.SourceDir = Path.Combine(Paths.Root, "engine", "aurion");
    BuildId.Invalidate();

    var upNow = 1_700_000_000_000L;
    var upWindows = false;
    var upGhReplies = new Queue<JsonObject>();
    var upSrvReplies = new Queue<JsonObject>();
    var upSent = new JsonArray();
    var upSrvSent = new JsonArray();
    var upRelaunches = 0;
    var upEa = new JsonArray();
    var upTimers = new JsonArray();
    var upGhCalls = 0;
    var upCancelAfter = -1;

    List<byte[]> UpChunks(JsonObject reply)
    {
        var body = Convert.FromBase64String(reply["b64"] is null ? "" : reply["b64"]!.GetValue<string>());
        var span = reply["chunk"] is null ? 0 : (int)reply["chunk"]!.GetValue<double>();
        if (span <= 0) span = Math.Max(1, body.Length);
        var chunks = new List<byte[]>();
        for (var i = 0; i < body.Length; i += span)
        {
            var take = Math.Min(span, body.Length - i);
            var piece = new byte[take];
            Array.Copy(body, i, piece, 0, take);
            chunks.Add(piece);
        }
        return chunks;
    }

    Dictionary<string, string> UpHeaders(JsonObject reply)
    {
        var headers = new Dictionary<string, string>();
        foreach (var kv in reply["headers"] as JsonObject ?? new JsonObject())
            headers[kv.Key] = kv.Value is null ? "" : kv.Value.GetValue<string>();
        return headers;
    }

    GithubUpdate.Now = () => DateTime.UnixEpoch.AddMilliseconds(upNow);
    GithubUpdate.Transport = (host, pathName, headers, timeout) =>
    {
        upSent.Add(new JsonObject
        {
            ["host"] = host,
            /* fixed for this transport: it only ever issues GETs over tls */
            ["port"] = 443,
            ["path"] = pathName,
            ["method"] = "GET",
            ["timeout"] = timeout,
            ["auth"] = headers.ContainsKey("Authorization") ? "bearer" : "",
            ["ifNoneMatch"] = headers.TryGetValue("If-None-Match", out var upInm) ? upInm : "",
            ["accept"] = headers.TryGetValue("Accept", out var upAcc) ? upAcc : "",
            ["agent"] = headers.TryGetValue("User-Agent", out var upUa) ? upUa : "",
            ["contentType"] = "",
            ["contentLength"] = "",
        });
        var next = upGhReplies.Count > 0 ? upGhReplies.Dequeue() : new JsonObject { ["fault"] = "ENOREPLY" };
        /* a cancel pressed while the install is running - it comes from
           outside the module, which is where a user is */
        upGhCalls += 1;
        if (upCancelAfter >= 0 && upGhCalls >= upCancelAfter)
        {
            upCancelAfter = -1;
            try { Updater.CancelApply(); } catch { /* nothing running */ }
        }
        if (next.ContainsKey("fault"))
            throw new GithubUpdate.TransportFault(next["fault"] is null ? "" : next["fault"]!.GetValue<string>());
        if (next["timeout"] is not null && next["timeout"]!.GetValue<bool>())
            throw new GithubUpdate.TransportFault("");
        return new GithubUpdate.Reply((int)next["status"]!.GetValue<double>(), UpHeaders(next), UpChunks(next));
    };

    Updater.Now = () => DateTime.UnixEpoch.AddMilliseconds(upNow);
    Updater.IsWindows = () => upWindows;
    Updater.CopyEaScript = () => upEa.Add("copy-ea.ps1");
    Updater.ScheduleTimer = ms => upTimers.Add(ms);
    Func<Updater.ServerRequest, GithubUpdate.Reply> upSocket = req =>
    {
        upSrvSent.Add(new JsonObject
        {
            ["host"] = req.Host,
            ["port"] = req.Port,
            ["path"] = req.Path,
            ["method"] = req.Method,
            ["timeout"] = req.TimeoutMs,
            ["auth"] = "",
            ["ifNoneMatch"] = "",
            ["accept"] = req.Headers.TryGetValue("Accept", out var upSa) ? upSa : "",
            ["agent"] = req.Headers.TryGetValue("User-Agent", out var upSu) ? upSu : "",
            ["contentType"] = req.Headers.TryGetValue("Content-Type", out var upCt) ? upCt : "",
            ["contentLength"] = req.Headers.TryGetValue("Content-Length", out var upCl) ? upCl : "",
            ["body"] = req.Body,
        });
        var next = upSrvReplies.Count > 0 ? upSrvReplies.Dequeue() : new JsonObject { ["fault"] = "ENOREPLY" };
        if (next.ContainsKey("fault"))
        {
            var code = next["fault"] is null ? "" : next["fault"]!.GetValue<string>();
            /* node hands this error straight to the caller, code and all */
            throw new InvalidOperationException(code.Length > 0 ? code : "network_error");
        }
        if (next["timeout"] is not null && next["timeout"]!.GetValue<bool>())
            throw new InvalidOperationException("timeout");
        return new GithubUpdate.Reply((int)next["status"]!.GetValue<double>(), UpHeaders(next), UpChunks(next));
    };
    Updater.ServerSocket = upSocket;
    Updater.Relaunch = () => upRelaunches += 1;

    /* Paths and times are the two things two different trees on two
       different runs cannot agree on, so they are stated in terms both
       sides can. */
    JsonNode? UpScrub(JsonNode? v)
    {
        switch (v)
        {
            case null: return null;
            case JsonArray arr:
            {
                var outArr = new JsonArray();
                foreach (var e in arr) outArr.Add(UpScrub(e?.DeepClone()));
                return outArr;
            }
            case JsonObject obj:
            {
                var outObj = new JsonObject();
                foreach (var kv in obj) outObj[kv.Key] = UpScrub(kv.Value?.DeepClone());
                return outObj;
            }
        }
        if (v.GetValueKind() != JsonValueKind.String) return v.DeepClone();
        var s = v.GetValue<string>().Replace("\\", "/");
        var root = Paths.Root.Replace("\\", "/");
        /* the root turns up inside file contents too, not only at the start -
           and in a JSON file its separators are escaped, so it arrives
           doubled once the backslashes have been turned round */
        s = s.Replace(root.Replace("/", "//"), "<root>").Replace(root, "<root>");
        s = System.Text.RegularExpressions.Regex.Replace(s,
            "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z", "<iso>");
        s = System.Text.RegularExpressions.Regex.Replace(s,
            "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9-]+Z", "<iso>");
        s = System.Text.RegularExpressions.Regex.Replace(s, "_[0-9]{13}(?![0-9])", "_<ms>");
        s = System.Text.RegularExpressions.Regex.Replace(s, "\\.tmp\\.[0-9]{13}", ".tmp.<ms>");
        return s;
    }

    string UpRel(string p)
    {
        var norm = p.Replace("\\", "/");
        var root = Paths.Root.Replace("\\", "/");
        if (norm.StartsWith(root, StringComparison.OrdinalIgnoreCase)) return "<root>" + norm.Substring(root.Length);
        var leaf = "/" + root.TrimEnd('/').Split('/').Last() + "/";
        var cut = norm.IndexOf(leaf, StringComparison.OrdinalIgnoreCase);
        return cut >= 0 ? "<root>" + norm.Substring(cut + leaf.Length - 1) : norm;
    }

    JsonArray UpList(string dir)
    {
        var rows = new List<string>();
        void Walk(string d)
        {
            string[] entries;
            try { entries = Directory.GetFileSystemEntries(d); }
            catch { return; }
            foreach (var e in entries)
            {
                if (Directory.Exists(e)) Walk(e);
                else rows.Add(Path.GetRelativePath(dir, e).Replace("\\", "/"));
            }
        }
        Walk(dir);
        rows.Sort(StringComparer.Ordinal);
        return new JsonArray(rows.Select(r => (JsonNode)r!).ToArray());
    }

    var upAnswers = new JsonArray();
    foreach (var step in updScript)
    {
        var o = step!.AsObject();
        try
        {
            JsonNode? v;
            switch (o["op"]!.GetValue<string>())
            {
                case "writeRootUpd":
                {
                    var full = Path.Combine(Paths.Root, o["path"]!.GetValue<string>());
                    Directory.CreateDirectory(Path.GetDirectoryName(full)!);
                    File.WriteAllBytes(full, Convert.FromBase64String(o["b64"]!.GetValue<string>()));
                    v = "written";
                    break;
                }

                case "rmRootUpd":
                {
                    var full = Path.Combine(Paths.Root, o["path"]!.GetValue<string>());
                    if (Directory.Exists(full)) Directory.Delete(full, true);
                    else if (File.Exists(full)) File.Delete(full);
                    v = "removed";
                    break;
                }

                case "setEnvUpd":
                    Environment.SetEnvironmentVariable(o["name"]!.GetValue<string>(),
                        o["value"] is null || o["value"]!.GetValueKind() == JsonValueKind.Null
                            ? null : o["value"]!.GetValue<string>());
                    v = "set";
                    break;

                case "clockUpd": upNow = (long)o["ms"]!.GetValue<double>(); v = upNow; break;
                case "platformUpd": upWindows = o["windows"]!.GetValue<bool>(); v = upWindows; break;

                case "netUpd":
                    upGhReplies.Clear();
                    foreach (var r in o["replies"] as JsonArray ?? new JsonArray())
                        upGhReplies.Enqueue((JsonObject)r!.DeepClone());
                    upGhCalls = 0;
                    upCancelAfter = o["cancelAfter"] is null ? -1 : (int)o["cancelAfter"]!.GetValue<double>();
                    v = "armed";
                    break;

                case "srvUpd":
                    upSrvReplies.Clear();
                    foreach (var r in o["replies"] as JsonArray ?? new JsonArray())
                        upSrvReplies.Enqueue((JsonObject)r!.DeepClone());
                    v = "armed";
                    break;

                case "dropGhCache": GithubUpdate.DropCacheMemory(); v = "dropped"; break;

                case "resetUpd":
                {
                    /* a fresh process: the one-per-process token purge
                       has not happened yet */
                    Updater.Reset();
                    Updater.Now = () => DateTime.UnixEpoch.AddMilliseconds(upNow);
                    Updater.IsWindows = () => upWindows;
                    Updater.CopyEaScript = () => upEa.Add("copy-ea.ps1");
                    Updater.ScheduleTimer = ms => upTimers.Add(ms);
                    Updater.ServerSocket = upSocket;
                    Updater.Relaunch = () => upRelaunches += 1;
                    v = "reset";
                    break;
                }

                case "sourceKind": v = Updater.GetSourceKind(); break;
                case "sourceUrl": v = Updater.GetSourceUrl(); break;
                case "settings": v = Updater.GetSettings(); break;
                case "saveSettings": v = Updater.SaveSettings(o["patch"]); break;
                case "purgeToken": v = Updater.PurgeStoredToken(); break;

                case "manifest":
                {
                    var m = Updater.CollectLocalManifest();
                    var paths = (m["files"] as JsonArray ?? new JsonArray())
                        .Select(f => f!["path"]!.GetValue<string>())
                        .OrderBy(x => x, StringComparer.Ordinal).ToList();
                    v = new JsonObject
                    {
                        ["version"] = m["version"]?.DeepClone(),
                        ["files"] = new JsonArray(paths.Select(x => (JsonNode)x!).ToArray()),
                        ["count"] = paths.Count,
                    };
                    break;
                }

                case "manifestCount":
                    v = (Updater.CollectLocalManifest()["files"] as JsonArray ?? new JsonArray()).Count;
                    break;

                case "fileHash":
                    v = Updater.ComputeFileHash(Path.Combine(Paths.Root, o["path"]!.GetValue<string>()));
                    break;

                case "checkUpd": v = Updater.CheckForUpdates(); break;
                case "stateUpd": v = Updater.GetUpdateState(); break;
                case "progressUpd": v = Updater.GetApplyProgress(); break;
                case "cancelUpd": v = Updater.CancelApply(); break;

                case "applyUpd":
                    v = Updater.ApplyUpdate(o["id"]!.GetValue<string>(),
                        o["serverUrl"] is null ? "" : o["serverUrl"]!.GetValue<string>(),
                        o["opts"] as JsonObject);
                    break;

                case "repairUpd": v = Updater.RepairInstall(o["opts"] as JsonObject); break;

                case "purgeBytecodeUpd":
                {
                    var root = o["root"] is null ? null : Path.Combine(Paths.Root, o["root"]!.GetValue<string>());
                    var rows = Updater.PurgeBytecode(root).Select(UpRel).OrderBy(x => x, StringComparer.Ordinal);
                    v = new JsonArray(rows.Select(r => (JsonNode)r!).ToArray());
                    break;
                }

                case "purgeCachesUpd":
                {
                    var root = o["root"] is null ? null : Path.Combine(Paths.Root, o["root"]!.GetValue<string>());
                    var rows = Updater.PurgeCaches(root).Select(UpRel).OrderBy(x => x, StringComparer.Ordinal);
                    v = new JsonArray(rows.Select(r => (JsonNode)r!).ToArray());
                    break;
                }

                case "webviewProfile": v = Updater.WebviewProfileDir().Length > 0 ? "<profile>" : ""; break;

                case "nextDelay":
                    v = Updater.NextCheckDelayMs(
                        o["last"] is null || o["last"]!.GetValueKind() == JsonValueKind.Null
                            ? double.NaN : o["last"]!.GetValue<double>(),
                        o["now"]!.GetValue<double>());
                    break;

                /* ---- the theme, read back out of the generated XAML ---- */
                case "glassUpd":
                {
                    var recipes = new JsonArray();
                    foreach (var r in Theme.Glass.Values
                        .OrderBy(r => r.Blur)
                        .ThenBy(r => r.Saturation ?? 0))
                    {
                        recipes.Add(new JsonObject
                        {
                            ["key"] = r.Key,
                            ["blur"] = r.Blur,
                            ["sat"] = r.Saturation is null ? null : JsonValue.Create(r.Saturation.Value),
                        });
                    }
                    v = new JsonObject { ["base"] = Theme.BaseBlur, ["recipes"] = recipes };
                    break;
                }

                case "coloursUpd":
                {
                    var table = new JsonObject();
                    foreach (var (key, argb) in Theme.Colours(Auth.JsText(o["theme"]))
                        .OrderBy(e => e.Key, StringComparer.Ordinal))
                    {
                        table[key] = "#" + argb.ToString("X8");
                    }
                    v = table;
                    break;
                }

                case "guardUpd":
                {
                    var verdict = o["verdict"];
                    if (verdict is null || (verdict.GetValueKind() == JsonValueKind.String
                        && verdict.GetValue<string>() == "none"))
                    {
                        Updater.SetAutoInstallGuard(null);
                    }
                    else if (verdict.GetValueKind() == JsonValueKind.String
                             && verdict.GetValue<string>() == "throws")
                    {
                        Updater.SetAutoInstallGuard(() => throw new InvalidOperationException("guard blew up"));
                    }
                    else
                    {
                        var frozen = verdict.DeepClone();
                        Updater.SetAutoInstallGuard(() => frozen.DeepClone());
                    }
                    v = "guard";
                    break;
                }

                case "maybeAuto": v = Updater.MaybeAutoInstall(o["res"]); break;
                case "startAuto": Updater.StartAutoChecker(); v = Updater.AutoCheckerArmed; break;
                case "stopAuto": Updater.StopAutoChecker(); v = Updater.AutoCheckerArmed; break;

                case "takeFromSnapshotUpd":
                {
                    var snap = new Dictionary<string, byte[]>();
                    foreach (var e in o["entries"] as JsonArray ?? new JsonArray())
                    {
                        snap[e!["name"]!.GetValue<string>()] =
                            Convert.FromBase64String(e["b64"]!.GetValue<string>());
                    }
                    var got = Updater.TakeFromSnapshot(snap, o["file"]);
                    v = got is null ? null : new JsonObject
                    {
                        ["filePath"] = got.FilePath,
                        ["hash"] = got.Hash,
                        ["len"] = got.Buffer.Length,
                    };
                    break;
                }

                case "restoreUpd":
                {
                    var list = (o["applied"] as JsonArray ?? new JsonArray())
                        .Select(a => a!.GetValue<string>()).ToList();
                    var rows = Updater.RestoreFromBackup(
                        Path.Combine(Paths.Root, o["backupDir"]!.GetValue<string>()), list);
                    rows.Sort(StringComparer.Ordinal);
                    v = new JsonArray(rows.Select(r => (JsonNode)r!).ToArray());
                    break;
                }

                case "readFileUpd":
                {
                    var full = Path.Combine(Paths.Root, o["path"]!.GetValue<string>());
                    v = File.Exists(full) ? File.ReadAllText(full, new UTF8Encoding(false)) : null;
                    break;
                }

                case "sha256Upd":
                {
                    var full = Path.Combine(Paths.Root, o["path"]!.GetValue<string>());
                    v = File.Exists(full)
                        ? Convert.ToHexString(
                            System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(full)))
                            .ToLowerInvariant()
                        : null;
                    break;
                }

                case "lsUpd": v = UpList(Path.Combine(Paths.Root, o["path"]!.GetValue<string>())); break;

                case "stampUpd":
                {
                    var st = BuildStamp.Read();
                    v = st is null ? null : new JsonObject
                    {
                        ["date"] = st.Date,
                        ["seq"] = st.Seq,
                        ["version"] = st.Version,
                        ["fingerprint"] = st.Fingerprint,
                        ["at"] = st.At,
                    };
                    break;
                }

                case "drainUpd":
                    v = new JsonObject
                    {
                        ["sent"] = upSent.DeepClone(),
                        ["srvSent"] = upSrvSent.DeepClone(),
                        ["relaunches"] = upRelaunches,
                        ["eaCopies"] = upEa.DeepClone(),
                        ["timers"] = upTimers.DeepClone(),
                    };
                    upSent = new JsonArray();
                    upSrvSent = new JsonArray();
                    upRelaunches = 0;
                    upEa = new JsonArray();
                    upTimers = new JsonArray();
                    break;

                default: v = "unknown-op"; break;
            }
            upAnswers.Add(UpScrub(v is null ? null : v.DeepClone()));
        }
        catch (Exception e)
        {
            upAnswers.Add("error:" + e.Message);
        }
    }
    result["updScript"] = upAnswers;
    GithubUpdate.Reset();
    Updater.Reset();
}


/* --- the desk: the real routing table, on a real socket ------------- */

if (job["deskScript"] is JsonArray deskScript)
{
    Paths.Root = job["root"]?.GetValue<string>() ?? ".";
    Desk.Reset();
    Auth.Reset();
    Db.Reset();
    I18n.Reset();
    Notify.Reset();
    Billing.Reset();
    EngineSupervisor.Reset();
    Updater.Reset();
    GithubUpdate.Reset();
    Identity.ResetMx();
    Otp.Reset();
    BuildId.SourceDir = Path.Combine(Paths.Root, "engine", "aurion");

    var dkCalls = new JsonArray();
    var dkScriptReplies = new JsonObject();

    /* The engine, as far as the desk can tell: a real HTTP server
       answering from a script, so Engine.cs runs for real. */
    var dkEngine = new HttpListener();
    var dkEnginePort = 0;
    for (var tryPort = 21000; tryPort < 21400; tryPort++)
    {
        try
        {
            dkEngine.Prefixes.Clear();
            dkEngine.Prefixes.Add($"http://127.0.0.1:{tryPort}/");
            dkEngine.Start();
            dkEnginePort = tryPort;
            break;
        }
        catch { /* taken */ }
    }
    _ = Task.Run(async () =>
    {
        while (dkEngine.IsListening)
        {
            HttpListenerContext ectx;
            try { ectx = await dkEngine.GetContextAsync(); }
            catch { return; }
            _ = Task.Run(async () =>
            {
                try
                {
                    var ebody = "";
                    using (var r = new StreamReader(ectx.Request.InputStream))
                        ebody = await r.ReadToEndAsync();
                    var eurl = (ectx.Request.Url?.AbsolutePath ?? "/") + (ectx.Request.Url?.Query ?? "");
                    var ebare = ectx.Request.Url?.AbsolutePath ?? "/";
                    lock (dkCalls)
                    {
                        dkCalls.Add(new JsonObject
                        {
                            ["method"] = ectx.Request.HttpMethod,
                            ["url"] = eurl,
                            ["body"] = ebody.Length > 600 ? ebody.Substring(0, 600) + "..." : ebody,
                            ["auth"] = ectx.Request.Headers["Authorization"] is null ? "" : "bearer",
                        });
                    }
                    JsonObject? ehit = null;
                    lock (dkScriptReplies)
                    {
                        ehit = (dkScriptReplies[ectx.Request.HttpMethod + " " + eurl]
                            ?? dkScriptReplies[ectx.Request.HttpMethod + " " + ebare]
                            ?? dkScriptReplies[ebare]) as JsonObject;
                    }
                    /* a request that outruns the desk's patience */
                    if (ehit is not null && Auth.Truthy(ehit["hang"])) return;
                    var epayload = ehit?["body"]?.DeepClone()
                        ?? new JsonObject { ["ok"] = true, ["data"] = new JsonObject() };
                    var ecode = ehit?["status"] is null ? 200 : (int)ehit["status"]!.GetValue<double>();
                    var etext = epayload.ToJsonString();
                    var ebytes = System.Text.Encoding.UTF8.GetBytes(etext);
                    ectx.Response.StatusCode = ecode;
                    ectx.Response.ContentType = "application/json";
                    ectx.Response.ContentLength64 = ebytes.Length;
                    await ectx.Response.OutputStream.WriteAsync(ebytes);
                    ectx.Response.Close();
                }
                catch { try { ectx.Response.Abort(); } catch { } }
            });
        }
    });

    /* The desk reads the engine's port out of the config. */
    var dkCfgFile = Path.Combine(Paths.ConfigDir, "aurion.json");
    var dkLive = JsonNode.Parse(File.ReadAllText(dkCfgFile))!.AsObject();
    dkLive["engine"] = new JsonObject { ["host"] = "127.0.0.1", ["port"] = dkEnginePort };
    File.WriteAllText(dkCfgFile, dkLive.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));

    Auth.Boot();
    var dkRelaunches = 0;
    Desk.HostRestart = _ => dkRelaunches += 1;
    Desk.Embedded = true;
    /* The desk's own log lines must not share stdout with the answer. */
    Desk.LogLine = line => Console.Error.WriteLine(line);

    var dkPort = 0;
    HttpListener? dkListener = null;
    for (var tryPort = 21400; tryPort < 21800; tryPort++)
    {
        try { dkListener = Desk.Listen(tryPort); dkPort = tryPort; break; }
        catch { /* taken */ }
    }

    var dkToken = "";
    var dkTicket = "";
    using var dkClient = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };

    JsonNode? DkScrub(JsonNode? v, string? key)
    {
        if (key == "pid") return "<pid>";
        switch (v)
        {
            case null: return null;
            case JsonArray arr:
            {
                var o = new JsonArray();
                foreach (var e in arr) o.Add(DkScrub(e?.DeepClone(), null));
                return o;
            }
            case JsonObject obj:
            {
                var o = new JsonObject();
                foreach (var k in obj.Select(kv => kv.Key).OrderBy(k => k, StringComparer.Ordinal))
                    o[k] = DkScrub(obj[k]?.DeepClone(), k);
                return o;
            }
        }
        if (v.GetValueKind() != JsonValueKind.String) return v.DeepClone();
        var s = v.GetValue<string>();
        s = System.Text.RegularExpressions.Regex.Replace(s,
            @"\Aey[A-Za-z0-9_\-]*\.[A-Za-z0-9_\-]*\.[A-Za-z0-9_\-]*\z", "<jwt>");
        s = System.Text.RegularExpressions.Regex.Replace(s,
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", "<uuid>");
        s = System.Text.RegularExpressions.Regex.Replace(s,
            "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z", "<iso>");
        s = System.Text.RegularExpressions.Regex.Replace(s,
            "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9-]+Z", "<iso>");
        var dkRoot = Paths.Root.Replace("\\", "/");
        s = s.Replace("\\", "/").Replace(dkRoot, "<root>");
        return s;
    }

    /* The headers Node adds for every reply say nothing about this
       port, and are left out of the comparison. */
    var dkIgnored = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "date", "connection", "keep-alive", "transfer-encoding", "content-length",
        "etag", "last-modified", "server",
    };

    var dkAnswers = new JsonArray();
    foreach (var step in deskScript)
    {
        var o = step!.AsObject();
        JsonNode? v;
        try
        {
            switch (o["op"]!.GetValue<string>())
            {
                case "engineUpd":
                {
                    lock (dkScriptReplies)
                    {
                        foreach (var k in dkScriptReplies.Select(kv => kv.Key).ToList())
                            dkScriptReplies.Remove(k);
                        if (o["replies"] is JsonObject reps)
                            foreach (var kv in reps) dkScriptReplies[kv.Key] = kv.Value?.DeepClone();
                    }
                    v = "armed";
                    break;
                }

                case "drainEngine":
                {
                    lock (dkCalls)
                    {
                        /* The licence bind is sent and forgotten, so which
                           drain it lands in is scheduling, not behaviour. */
                        var kept = new JsonArray();
                        foreach (var c in dkCalls)
                        {
                            var curl = c?["url"]?.GetValue<string>() ?? "";
                            if (curl.StartsWith("/v1/license/bind", StringComparison.Ordinal)) continue;
                            kept.Add(c!.DeepClone());
                        }
                        /* Four questions asked at once arrive in whatever
                           order the sockets settle. */
                        if (Auth.Truthy(o["sorted"]))
                        {
                            var ordered = kept
                                .OrderBy(c => (c?["method"]?.GetValue<string>() ?? "")
                                    + (c?["url"]?.GetValue<string>() ?? ""), StringComparer.Ordinal)
                                .Select(c => c!.DeepClone())
                                .ToList();
                            var sortedArr = new JsonArray();
                            foreach (var c in ordered) sortedArr.Add(c);
                            kept = sortedArr;
                        }
                        v = kept;
                        for (var i = dkCalls.Count - 1; i >= 0; i--) dkCalls.RemoveAt(i);
                    }
                    break;
                }

                case "resetDesk":
                    Desk.Reset();
                    Desk.Embedded = true;
                    Desk.LogLine = line => Console.Error.WriteLine(line);
                    Desk.HostRestart = _ => dkRelaunches += 1;
                    v = "reset";
                    break;

                case "makeOwner":
                {
                    var uname = o["username"]!.GetValue<string>();
                    var found = Auth.FindByUsername(uname);
                    if (!Auth.Truthy(found))
                    {
                        found = Auth.CreateUser(new JsonObject
                        {
                            ["username"] = uname,
                            ["password"] = o["password"]!.GetValue<string>(),
                            ["language"] = "en",
                            ["role"] = o["role"]!.GetValue<string>(),
                            ["is_owner"] = o["role"]!.GetValue<string>() == "owner",
                        });
                    }
                    v = new JsonObject
                    {
                        ["role"] = found?["role"]?.DeepClone(),
                        ["is_owner"] = Auth.Truthy(found?["is_owner"]),
                    };
                    break;
                }

                case "tokenFor":
                {
                    var found = Auth.FindByUsername(o["username"]!.GetValue<string>());
                    dkToken = Auth.Truthy(found) ? Auth.Sign(found, null) : "";
                    v = dkToken.Length > 0 ? "<token>" : "";
                    break;
                }

                case "clearToken": dkToken = ""; v = "cleared"; break;

                case "mxUpd":
                {
                    var mxOk = Auth.Truthy(o["ok"]);
                    Identity.ResolveMx = _ => mxOk
                        ? Task.FromResult(true)
                        : throw new InvalidOperationException("no mx");
                    v = "mx " + (mxOk ? "yes" : "no");
                    break;
                }

                case "otpUpd":
                {
                    var code = (int)Auth.ToNumber(o["code"]);
                    Otp.NextCode = () => code;
                    v = "code armed";
                    break;
                }

                case "supportBootUpd": v = "booted"; break;

                case "supUpd":
                    EngineSupervisor.Healthy = () => false;
                    EngineSupervisor.PortHeld = () => false;
                    EngineSupervisor.StopScript = () => (1, "");
                    EngineSupervisor.RealExecutable = _ => null;
                    EngineSupervisor.Sleep = _ => { };
                    v = "supervisor stubbed";
                    break;

                case "redactUpd":
                {
                    var value = o["value"];
                    var asText = value is not null && value.GetValueKind() == JsonValueKind.String
                        ? value.GetValue<string>()
                        : (value?.ToJsonString() ?? "null");
                    v = new JsonObject
                    {
                        ["arg"] = Desk.RedactArg(value),
                        ["line"] = Desk.RedactLine(asText),
                    };
                    break;
                }

                /* ---- the live socket ------------------------------ */
                case "wsUpd":
                {
                    var seen = new JsonArray();
                    JsonNode? closedCode = null;
                    using var sock = new ClientWebSocket();
                    var usesAuth = !(o["auth"] is not null
                        && o["auth"]!.GetValueKind() == JsonValueKind.False);
                    if (usesAuth && dkToken.Length > 0)
                        sock.Options.SetRequestHeader("Authorization", "Bearer " + dkToken);
                    var budget = (int)Auth.ToNumber(o["ms"]);
                    if (budget <= 0) budget = 1500;
                    using var life = new CancellationTokenSource(budget);
                    try
                    {
                        await sock.ConnectAsync(
                            new Uri($"ws://127.0.0.1:{dkPort}/ws"), life.Token);
                        if (o["send"] is not null)
                        {
                            await sock.SendAsync(
                                Encoding.UTF8.GetBytes(o["send"]!.ToJsonString()),
                                WebSocketMessageType.Text, true, life.Token);
                        }
                        var buf = new byte[64 * 1024];
                        while (!life.IsCancellationRequested
                            && sock.State == WebSocketState.Open)
                        {
                            var got = await sock.ReceiveAsync(buf, life.Token);
                            if (got.MessageType == WebSocketMessageType.Close)
                            {
                                closedCode = (int?)sock.CloseStatus ?? 0;
                                break;
                            }
                            var text = Encoding.UTF8.GetString(buf, 0, got.Count);
                            JsonNode? frame;
                            try { frame = JsonNode.Parse(text); }
                            catch { frame = new JsonObject { ["_text"] = text }; }
                            /* the user row is the login's business */
                            if (frame is JsonObject fo && Auth.JsText(fo["type"]) == "ready")
                            {
                                frame = new JsonObject
                                {
                                    ["type"] = "ready",
                                    ["user"] = Auth.Truthy(fo["user"]),
                                };
                            }
                            seen.Add(frame);
                        }
                    }
                    catch (OperationCanceledException) { /* the budget ran out */ }
                    catch { /* a refused socket closes too */ }
                    if (closedCode is null && sock.CloseStatus is not null)
                        closedCode = (int)sock.CloseStatus;
                    v = new JsonObject { ["frames"] = seen, ["closed"] = closedCode };
                    break;
                }

                /* ---- the theme, read back out of the generated XAML ---- */
                case "glassUpd":
                {
                    var recipes = new JsonArray();
                    foreach (var r in Theme.Glass.Values
                        .OrderBy(r => r.Blur)
                        .ThenBy(r => r.Saturation ?? 0))
                    {
                        recipes.Add(new JsonObject
                        {
                            ["key"] = r.Key,
                            ["blur"] = r.Blur,
                            ["sat"] = r.Saturation is null ? null : JsonValue.Create(r.Saturation.Value),
                        });
                    }
                    v = new JsonObject { ["base"] = Theme.BaseBlur, ["recipes"] = recipes };
                    break;
                }

                /* ---- where a candle lands on the canvas ---- */
                case "chartUpd":
                {
                    var plot = ChartGeometry.Lay(
                        ChartGeometry.Read(o["candles"]),
                        o["width"]!.GetValue<double>(),
                        o["height"]!.GetValue<double>(),
                        o["pad"]!.GetValue<double>());

                    var bars = new JsonArray();
                    foreach (var bar in plot.Bars)
                    {
                        bars.Add(new JsonObject
                        {
                            ["x"] = Round(bar.X),
                            ["w"] = Round(bar.Width),
                            ["bodyTop"] = Round(bar.BodyTop),
                            ["bodyH"] = Round(bar.BodyHeight),
                            ["wickTop"] = Round(bar.WickTop),
                            ["wickH"] = Round(bar.WickHeight),
                            ["up"] = bar.Up,
                        });
                    }

                    var ticks = new JsonArray();
                    foreach (var tick in plot.Ticks) ticks.Add(Round(tick));

                    v = new JsonObject
                    {
                        ["low"] = Round(plot.Low),
                        ["high"] = Round(plot.High),
                        ["bars"] = bars,
                        ["ticks"] = ticks,
                    };
                    break;
                }

                case "coloursUpd":
                {
                    var table = new JsonObject();
                    foreach (var (key, argb) in Theme.Colours(Auth.JsText(o["theme"]))
                        .OrderBy(e => e.Key, StringComparer.Ordinal))
                    {
                        table[key] = "#" + argb.ToString("X8");
                    }
                    v = table;
                    break;
                }

                case "guardUpd":
                    v = await Desk.AutoInstallGuard();
                    break;

                case "supportDelayUpd":
                    v = new JsonObject
                    {
                        ["delay"] = Desk.SupportDeadlineDelay(o["status"]),
                    };
                    break;

                case "busyPortUpd":
                    v = Desk.BusyPortVerdict(o["answered"], "127.0.0.1", 8080);
                    break;

                case "waitUpd":
                    await Task.Delay((int)Auth.ToNumber(o["ms"]));
                    v = "waited";
                    break;

                case "shutdownUpd":
                {
                    try
                    {
                        v = await Desk.ShutdownAurion(
                            o["reason"] is null ? null : o["reason"]!.GetValue<string>(),
                            Auth.Truthy(o["hard"]));
                    }
                    catch (Exception e) { v = "error:" + e.Message; }
                    break;
                }

                case "watchOwnerUpd":
                {
                    var pidText = o["pid"]!.GetValue<string>();
                    var pid = pidText == "<self>"
                        ? Environment.ProcessId
                        : (int)Auth.ToNumber(JsonValue.Create(pidText));
                    var said = new JsonArray();
                    var previous = Desk.LogLine;
                    Desk.LogLine = line => said.Add(line.Replace(pid.ToString(), "<pid>"));
                    System.Threading.Timer? watch = null;
                    try { watch = Desk.WatchOwner(pid.ToString(), 60000); }
                    finally { Desk.LogLine = previous; }
                    watch?.Dispose();
                    v = new JsonObject { ["watching"] = watch is not null, ["said"] = said };
                    break;
                }

                case "fileUpd":
                {
                    var full = Path.Combine(Paths.Root, o["path"]!.GetValue<string>());
                    Directory.CreateDirectory(Path.GetDirectoryName(full)!);
                    File.WriteAllBytes(full, Convert.FromBase64String(o["b64"]!.GetValue<string>()));
                    v = "written";
                    break;
                }

                case "rmUpd":
                {
                    var full = Path.Combine(Paths.Root, o["path"]!.GetValue<string>());
                    if (Directory.Exists(full)) Directory.Delete(full, true);
                    else if (File.Exists(full)) File.Delete(full);
                    v = "removed";
                    break;
                }

                case "req":
                {
                    var method = o["method"] is null ? "GET" : o["method"]!.GetValue<string>();
                    var url = $"http://127.0.0.1:{dkPort}" + o["path"]!.GetValue<string>();
                    var msg = new HttpRequestMessage(new HttpMethod(method), url);
                    /* A ticket is a fresh uuid every run, so a step that
                       has to present one takes the one the previous
                       answer handed out. */
                    if (Auth.Truthy(o["useTicket"]) && o["body"] is JsonObject tb)
                        tb["ticket"] = dkTicket;
                    var sendsBody = o["body"] is not null
                        && o["body"]!.GetValueKind() != JsonValueKind.Null;
                    if (sendsBody)
                    {
                        var payload = o["body"]!.GetValueKind() == JsonValueKind.String
                            ? o["body"]!.GetValue<string>()
                            : o["body"]!.ToJsonString();
                        msg.Content = new StringContent(payload, new UTF8Encoding(false));
                        msg.Content.Headers.Remove("Content-Type");
                    }
                    var wantsJson = sendsBody
                        && !(o["headers"] is JsonObject hh0 && hh0.ContainsKey("Content-Type"));
                    var isRaw = o["raw"] is not null && Auth.Truthy(o["raw"]);
                    if (wantsJson && !isRaw)
                        msg.Content!.Headers.TryAddWithoutValidation("Content-Type", "application/json");
                    if (o["headers"] is JsonObject hh)
                    {
                        foreach (var kv in hh)
                        {
                            var hv = Auth.JsText(kv.Value);
                            if (string.Equals(kv.Key, "Content-Type", StringComparison.OrdinalIgnoreCase))
                            {
                                msg.Content?.Headers.TryAddWithoutValidation("Content-Type", hv);
                                continue;
                            }
                            msg.Headers.TryAddWithoutValidation(kv.Key, hv);
                        }
                    }
                    var usesAuth = !(o["auth"] is not null
                        && o["auth"]!.GetValueKind() == JsonValueKind.False);
                    var hasOwnAuth = o["headers"] is JsonObject hh2 && hh2.ContainsKey("Authorization");
                    if (usesAuth && dkToken.Length > 0 && !hasOwnAuth)
                        msg.Headers.TryAddWithoutValidation("Authorization", "Bearer " + dkToken);

                    HttpResponseMessage reply;
                    try { reply = await dkClient.SendAsync(msg); }
                    catch (Exception e)
                    {
                        dkAnswers.Add(DkScrub(new JsonObject
                        {
                            ["status"] = 0,
                            ["headers"] = new JsonObject(),
                            ["body"] = "error:" + (e.InnerException?.Message ?? e.Message),
                        }, null));
                        continue;
                    }
                    var text = await reply.Content.ReadAsStringAsync();
                    var got = new JsonObject();
                    var seen = new SortedDictionary<string, string>(StringComparer.Ordinal);
                    /* NonValidated, because the typed accessors re-serialise
                       what they parse: Cache-Control came back as
                       "must-revalidate, no-cache" when the desk had sent
                       "no-cache, must-revalidate". */
                    foreach (var h in reply.Headers.NonValidated)
                        if (!dkIgnored.Contains(h.Key))
                            seen[h.Key.ToLowerInvariant()] = string.Join(", ", h.Value);
                    foreach (var h in reply.Content.Headers.NonValidated)
                        if (!dkIgnored.Contains(h.Key))
                            seen[h.Key.ToLowerInvariant()] = string.Join(", ", h.Value);
                    foreach (var kv in seen) got[kv.Key] = kv.Value;
                    JsonNode? parsed;
                    try { parsed = JsonNode.Parse(text); }
                    catch
                    {
                        parsed = new JsonObject
                        {
                            ["_text"] = text.Length > 400 ? text.Substring(0, 400) + "..." : text,
                        };
                    }
                    if (parsed is null)
                        parsed = new JsonObject { ["_text"] = text };
                    if (o["pick"] is not null)
                    {
                        JsonNode? node = parsed;
                        foreach (var seg in o["pick"]!.GetValue<string>().Split('.'))
                            node = node is JsonObject po ? po[seg] : null;
                        parsed = new JsonObject
                        {
                            ["_picked"] = node?.DeepClone(),
                            ["_keys"] = (parsed as JsonObject)?["data"] is JsonObject dd ? dd.Count : 0,
                        };
                    }
                    if (parsed is JsonObject tj && tj["data"] is JsonObject td
                        && td["ticket"] is not null
                        && td["ticket"]!.GetValueKind() == JsonValueKind.String)
                    {
                        dkTicket = td["ticket"]!.GetValue<string>();
                    }
                    if (o["keepToken"] is not null && Auth.Truthy(o["keepToken"])
                        && parsed is JsonObject pj && pj["data"] is JsonObject pd
                        && pd["token"] is not null && pd["token"]!.GetValueKind() == JsonValueKind.String)
                    {
                        dkToken = pd["token"]!.GetValue<string>();
                    }
                    v = new JsonObject
                    {
                        ["status"] = (int)reply.StatusCode,
                        ["headers"] = got,
                        ["body"] = parsed,
                    };
                    break;
                }

                default: v = "unknown-op"; break;
            }
            dkAnswers.Add(DkScrub(v?.DeepClone(), null));
        }
        catch (Exception e)
        {
            dkAnswers.Add("error:" + e.Message);
        }
    }

    _ = dkRelaunches;
    result["deskScript"] = dkAnswers;
    try { dkListener?.Stop(); } catch { }
    try { dkEngine.Stop(); } catch { }
    Desk.Reset();
}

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

/* Six decimals. The two sides compute the same arithmetic in two
   languages, and IEEE doubles will not always agree on the last bit
   of a division - which is a fact about floating point, not a
   difference between the implementations. Six places is far finer
   than a pixel and coarse enough not to fail on one. */
static double Round(double value) => Math.Round(value, 6);
