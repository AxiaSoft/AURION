using System.Text.Json.Nodes;

namespace Aurion.Desk;

/*
 * The port of backend/src/config.js.
 *
 * This file owns the user's live settings - MT5 credentials, licence OTP
 * configuration, risk caps - and the rules around it are mostly about
 * not losing them. Each one is preserved deliberately:
 *
 *   * the MSI does not ship config/aurion.json, so a missing file means
 *     a fresh install and is created from the factory defaults; an
 *     upgrade must never overwrite a live config;
 *   * runtime-state.json is an OVERLAY and is not allowed to introduce
 *     secrets - database url, licence otp and mt5 password are stripped
 *     out of it before it is merged, because it is written by the
 *     running desk and read at boot;
 *   * __proto__, constructor and prototype are dropped from anything
 *     merged in. In JavaScript that is prototype-pollution defence. In
 *     C# it is not dangerous in the same way, but the keys are still
 *     dropped, because the two sides have to produce the same file;
 *   * save() reads the file back and compares it to what it meant to
 *     write, so a save that did not reach the disk throws instead of
 *     reporting success and losing the settings at the next restart.
 *
 * That last rule is why JsJson exists: the comparison is on the exact
 * bytes, so the serialiser has to be JavaScript's, to the character.
 */
public static class Config
{
    public static string File_ => Paths.Config;

    private static string? _factory;

    /*
     * Which file the factory defaults come from is decided ONCE, the
     * first time it is needed, and then kept - because config.js decides
     * it once at module load:
     *
     *     const FACTORY = FACTORY_CANDIDATES.find(fs.existsSync) || ...
     *
     * Resolving it per call looks tidier and is a different program: if
     * the file beside the live config is removed while the desk is
     * running, the Node desk goes on using the path it chose and a
     * per-call version would silently switch to the copy in the source
     * tree. The parity run caught exactly this, as a 123-step script
     * disagreeing on step 3.
     */
    public static string Factory => _factory ??= ResolveFactory();

    private static string ResolveFactory()
    {
        var candidates = new[]
        {
            Path.Combine(Path.GetDirectoryName(File_) ?? ".", "aurion.factory.json"),
            Path.Combine(Paths.Root, "config", "aurion.factory.json"),
        };
        foreach (var c in candidates) if (System.IO.File.Exists(c)) return c;
        return candidates[0];
    }

    private static readonly string[] UnsafeKeys = { "__proto__", "constructor", "prototype" };

    private static bool IsSafeKey(string k) => Array.IndexOf(UnsafeKeys, k) < 0;

    /// <summary>First-run bootstrap: create the config from the factory defaults.</summary>
    public static void EnsureConfig()
    {
        if (System.IO.File.Exists(File_)) return;
        try { Directory.CreateDirectory(Path.GetDirectoryName(File_)!); } catch { /* best effort */ }

        JsonObject json;
        try
        {
            json = JsonNode.Parse(System.IO.File.ReadAllText(Factory)) as JsonObject
                   ?? throw new InvalidOperationException("factory not an object");
        }
        catch
        {
            json = new JsonObject
            {
                ["runtime"] = new JsonObject(),
                ["prop"] = new JsonObject(),
                ["execution"] = new JsonObject(),
                ["mt5"] = new JsonObject(),
                ["ai"] = new JsonObject(),
            };
        }

        var tmp = File_ + ".tmp";
        System.IO.File.WriteAllText(tmp, JsJson.Stringify(json) + "\n");
        if (System.IO.File.Exists(File_)) System.IO.File.Delete(File_);
        System.IO.File.Move(tmp, File_);
    }

    /// <summary>Merge `patch` into `base`, in place, the way the JavaScript does.</summary>
    public static JsonObject DeepUpdate(JsonObject baseObj, JsonNode? patch)
    {
        /* Object.entries() does not care that an array is an array: it
           yields "0", "1", "2". So an overlay file containing [1,2,3]
           merges three numbered keys into the config in the JavaScript,
           and a port that skipped arrays would quietly not. Found by CI
           at step 40 of the script. */
        List<KeyValuePair<string, JsonNode?>> entries;
        if (patch is JsonObject po) entries = po.ToList();
        else if (patch is JsonArray pa)
            entries = pa.Select((e, i) => new KeyValuePair<string, JsonNode?>(
                i.ToString(System.Globalization.CultureInfo.InvariantCulture), e)).ToList();
        else return baseObj;

        foreach (var kv in entries)
        {
            var k = kv.Key;
            if (!IsSafeKey(k)) continue;
            var v = kv.Value;
            if (v is JsonObject vo && baseObj[k] is JsonObject bo)
            {
                DeepUpdate(bo, vo);
            }
            else
            {
                /* Both branches of the JavaScript's if/else do the same
                   assignment - the comment there says "only allow known
                   keys" and the code does not. Preserved as written: the
                   behaviour is what the saved files were produced by, and
                   changing it here would be a silent policy change
                   smuggled in under a migration. */
                baseObj[k] = v?.DeepClone();
            }
        }
        return baseObj;
    }

    /// <summary>Drop the dangerous keys from an overlay, at every depth.</summary>
    public static JsonNode? SanitizeOverlay(JsonNode? obj)
    {
        if (obj is JsonArray arr)
        {
            var outa = new JsonArray();
            foreach (var e in arr) outa.Add(SanitizeOverlay(e));
            return outa;
        }
        if (obj is JsonObject o)
        {
            var outo = new JsonObject();
            foreach (var kv in o)
            {
                if (!IsSafeKey(kv.Key)) continue;
                outo[kv.Key] = kv.Value is JsonObject or JsonArray
                    ? SanitizeOverlay(kv.Value)
                    : kv.Value?.DeepClone();
            }
            return outo;
        }
        return obj?.DeepClone();
    }

    /// <summary>The config, with runtime-state overlaid on top of it.</summary>
    public static JsonObject Load()
    {
        EnsureConfig();
        var data = JsonNode.Parse(System.IO.File.ReadAllText(File_))!.AsObject();

        var statePath = Path.Combine(Paths.Data, "runtime-state.json");
        var bakPath = Path.Combine(Paths.Data, "runtime-state.bak.json");
        foreach (var p in new[] { statePath, bakPath })
        {
            if (!System.IO.File.Exists(p)) continue;
            try
            {
                var raw = System.IO.File.ReadAllText(p);
                /* basic size limit to prevent DoS - measured in UTF-16
                   units, as the JavaScript's raw.length is. */
                if (raw.Length > 64 * 1024) continue;
                /* `overlay && typeof overlay === "object"` - true for an
                   array as well as an object, and false for null because
                   of the preceding &&. */
                var parsed = JsonNode.Parse(raw);
                if (parsed is not (JsonObject or JsonArray)) continue;

                var clean = SanitizeOverlay(parsed);
                if (clean is null) continue;

                /* The overlay is written by the running desk; it may never
                   introduce credentials. On an array these are no-ops, as
                   deleting a named property of an array is in JavaScript. */
                if (clean is JsonObject co)
                {
                    co.Remove("database");
                    if (co["license"] is JsonObject lic) lic.Remove("otp");
                    if (co["mt5"] is JsonObject mt5) mt5.Remove("password");
                }

                DeepUpdate(data, clean);
                break;
            }
            catch
            {
                /* keep aurion.json */
            }
        }
        return data;
    }

    /// <summary>The subset of the config that is mirrored into runtime-state.</summary>
    public static JsonObject SlimState(JsonObject data)
    {
        /* `data.x || {}` keeps whatever is there unless it is falsy, so a
           section that is an array stays an array. Only null, false, 0 and
           "" are replaced. */
        JsonNode SubNode(string name) => Truthy(data[name]) ? data[name]! : new JsonObject();
        JsonObject Sub(string name) => SubNode(name) as JsonObject ?? new JsonObject();
        JsonNode? Pick(JsonObject o, string k) => o[k]?.DeepClone();

        var prop = Sub("prop");
        var mt5 = Sub("mt5");
        var execution = Sub("execution");
        var ai = Sub("ai");

        /* JSON.stringify omits a key whose value is undefined. A key that
           is absent from the config must therefore be absent here too,
           not present and null - the file is compared byte for byte. */
        var outo = new JsonObject { ["runtime"] = SubNode("runtime").DeepClone() };

        void Section(string name, params string[] keys)
        {
            var src = name switch
            {
                "prop" => prop, "execution" => execution, "mt5" => mt5, _ => ai,
            };
            var section = new JsonObject();
            foreach (var k in keys) if (src.ContainsKey(k)) section[k] = Pick(src, k);
            outo[name] = section;
        }

        Section("prop", "enabled", "active_profile", "profile");
        Section("execution", "kill_switch_default", "flatten_on_disconnect");
        Section("mt5", "terminal_path", "login", "server", "portable");
        Section("ai", "enabled", "min_bars_to_train", "retrain_every_bars",
                      "online_learning", "confidence_threshold");
        if (data.ContainsKey("default_language")) outo["default_language"] = data["default_language"]?.DeepClone();
        return outo;
    }

    /* Some installers ship config files read-only, which makes the rename
       over an existing file fail; clearing the bit first is the fix. */
    private static void ClearReadonly(string filePath)
    {
        try
        {
            if (OperatingSystem.IsWindows() && System.IO.File.Exists(filePath))
            {
                var attrs = System.IO.File.GetAttributes(filePath);
                if (attrs.HasFlag(FileAttributes.ReadOnly))
                    System.IO.File.SetAttributes(filePath, attrs & ~FileAttributes.ReadOnly);
            }
        }
        catch { /* best effort */ }
    }

    /// <summary>Either the bytes fully reach the disk, or this throws.</summary>
    public static void WriteSecureFile(string filePath, string content)
    {
        var tmp = filePath + ".tmp";
        try { System.IO.File.Delete(tmp); } catch { /* a stale temp must never win */ }
        ClearReadonly(filePath);
        try
        {
            System.IO.File.WriteAllText(tmp, content);
            ClearReadonly(filePath);
            if (System.IO.File.Exists(filePath)) System.IO.File.Delete(filePath);
            System.IO.File.Move(tmp, filePath);
        }
        catch
        {
            try { System.IO.File.Delete(tmp); } catch { /* ignore */ }
            ClearReadonly(filePath);
            System.IO.File.WriteAllText(filePath, content);
        }
    }

    public static JsonObject Save(JsonObject data)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(File_)!);
        var text = JsJson.Stringify(data) + "\n";

        var tmp = File_ + ".tmp";
        try { System.IO.File.Delete(tmp); } catch { /* ignore */ }
        WriteSecureFile(tmp, text);
        ClearReadonly(File_);
        try
        {
            if (System.IO.File.Exists(File_)) System.IO.File.Delete(File_);
            System.IO.File.Move(tmp, File_);
        }
        catch
        {
            ClearReadonly(File_);
            System.IO.File.WriteAllText(File_, text);
        }

        /* verify-after-write: a save that did not reach the disk must
           throw here rather than report success and lose the settings. */
        if (System.IO.File.ReadAllText(File_) != text)
            throw new InvalidOperationException("config save verification failed");

        try
        {
            var statePath = Path.Combine(Paths.Data, "runtime-state.json");
            var bakPath = Path.Combine(Paths.Data, "runtime-state.bak.json");
            if (System.IO.File.Exists(statePath))
            {
                try { System.IO.File.Copy(statePath, bakPath, true); } catch { /* best effort */ }
            }
            var slimTmp = statePath + ".tmp";
            Directory.CreateDirectory(Paths.Data);
            WriteSecureFile(slimTmp, JsJson.Stringify(SlimState(data)) + "\n");
            if (System.IO.File.Exists(statePath)) System.IO.File.Delete(statePath);
            System.IO.File.Move(slimTmp, statePath);
        }
        catch { /* overlay is best-effort */ }

        try
        {
            /* A backup without secrets: never write mt5.password or the
               otp configuration into it. */
            var safeCopy = data.DeepClone().AsObject();
            if (safeCopy["mt5"] is JsonObject m) m.Remove("password");
            if (safeCopy["license"] is JsonObject l && l["otp"] is JsonObject otp)
            {
                l["otp"] = new JsonObject
                {
                    ["configured"] = otp["smtp_host"] is JsonNode h && Truthy(h),
                };
            }
            if (safeCopy["billing"] is JsonObject bl && bl["zarinpal"] is JsonObject z)
            {
                var sandbox = new JsonObject();
                if (z.ContainsKey("sandbox")) sandbox["sandbox"] = z["sandbox"]?.DeepClone();
                bl["zarinpal"] = sandbox;
            }
            var backupPath = Path.Combine(Paths.Data, "settings-backup.json");
            var backupTmp = backupPath + ".tmp";
            Directory.CreateDirectory(Paths.Data);
            WriteSecureFile(backupTmp, JsJson.Stringify(safeCopy) + "\n");
            if (System.IO.File.Exists(backupPath)) System.IO.File.Delete(backupPath);
            System.IO.File.Move(backupTmp, backupPath);
        }
        catch { /* backup is best-effort */ }

        return data;
    }

    /// <summary>Boolean(x) in JavaScript.</summary>
    private static bool Truthy(JsonNode? n)
    {
        if (n is not JsonValue v) return n is not null;
        if (v.TryGetValue<string>(out var s)) return s.Length > 0;
        if (v.TryGetValue<bool>(out var b)) return b;
        if (v.TryGetValue<double>(out var d)) return d != 0 && !double.IsNaN(d);
        return true;
    }

    public static void EnsureDirs()
    {
        Directory.CreateDirectory(Paths.Data);
        foreach (var sub in new[] { "exports", "uploads", "archive", "logs", "license", "cache" })
            Directory.CreateDirectory(Path.Combine(Paths.Data, sub));
    }
}
