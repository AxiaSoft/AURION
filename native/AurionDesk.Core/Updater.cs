using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Aurion.Desk;

/* backend/src/updater.js
 *
 * What the desk does with what GithubUpdate found: the settings file,
 * the stored state, the local manifest, the apply loop with its
 * backups and its cooperative cancel, the cache purge, the relaunch,
 * and the fixed cadence of the automatic check.
 *
 * The seams are the same three kinds the earlier ports used, and no
 * others: the clock, the processes this must not really start (the
 * relaunch and the PowerShell that copies the experts), and the
 * sockets of the OLD private update server. The GitHub channel is not
 * mocked at all - it runs the real GithubUpdate against its own
 * transport seam, so the apply loop here is driven by the same bytes
 * and the same errors a real install would see.
 */
public static class Updater
{
    public static string UpdateSettingsFile => Path.Combine(Paths.Data, "update-settings.json");
    public static string UpdateStateFile => Path.Combine(Paths.Data, "update-state.json");
    public static string ManifestFile => Path.Combine(Paths.Data, "local-manifest.json");
    public static string LastUpdateFile => Path.Combine(Paths.Data, "last-update.json");

    /* ---- seams -------------------------------------------------------- */

    /* What goes out to the old private update server. The socket is
       the seam; everything the module decides about the request - the
       method, the headers, the content length - travels through it and
       is compared. */
    public sealed record ServerRequest(string Method, string Host, int Port, string Path,
        Dictionary<string, string> Headers, string? Body, int TimeoutMs, bool Https);

    public static Func<DateTime> Now = () => DateTime.UtcNow;
    public static Func<bool> IsWindows = () => OperatingSystem.IsWindows();
    public static Func<ServerRequest, GithubUpdate.Reply> ServerSocket =
        _ => throw new InvalidOperationException("network_error");
    /* scripts/copy-ea.ps1, which only exists to be run on Windows */
    public static Action? CopyEaScript;
    /* the relaunch, which a test must not really perform */
    public static Action Relaunch = Host.ScheduleRelaunch;
    /* what startAutoChecker would hand to setTimeout */
    public static Action<double>? ScheduleTimer;

    public static void Reset()
    {
        Now = () => DateTime.UtcNow;
        IsWindows = () => OperatingSystem.IsWindows();
        ServerSocket = _ => throw new InvalidOperationException("network_error");
        CopyEaScript = null;
        Relaunch = Host.ScheduleRelaunch;
        ScheduleTimer = null;
        _tokenPurged = false;
        _cancelRequested = false;
        _autoInstallGuard = null;
        _applyProgress = FreshProgress();
    }

    private static long NowMs() => (long)(Now().ToUniversalTime() - DateTime.UnixEpoch).TotalMilliseconds;

    private static string NowIso() =>
        Now().ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);

    /* ---- files, written the way the rest of the data directory is ------ */

    public static void EnsureDirSecure(string dir)
    {
        Directory.CreateDirectory(dir);
        TryChmod(dir, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
    }

    private static void TryChmod(string p, UnixFileMode mode)
    {
        try
        {
            if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(p, mode);
        }
        catch { }
    }

    public static JsonNode? ReadJsonSecure(string file, JsonNode? fallback)
    {
        try
        {
            if (!File.Exists(file)) return fallback?.DeepClone();
            var raw = File.ReadAllText(file, new UTF8Encoding(false));
            if (raw.Length > 5 * 1024 * 1024) return fallback?.DeepClone();
            return JsonNode.Parse(raw);
        }
        catch
        {
            return fallback?.DeepClone();
        }
    }

    public static void WriteSecure(string file, JsonNode? data)
    {
        EnsureDirSecure(Path.GetDirectoryName(file)!);
        var tmp = file + ".tmp";
        var json = JsJson.Stringify(data, 2);
        File.WriteAllText(tmp, json, new UTF8Encoding(false));
        TryChmod(tmp, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        if (File.Exists(file)) File.Delete(file);
        File.Move(tmp, file);
        TryChmod(file, UnixFileMode.UserRead | UnixFileMode.UserWrite);
    }

    /* ---- which channel ------------------------------------------------- */

    public static string GetSourceKind()
    {
        try
        {
            var cfg = Config.Load();
            var kind = JsTrim(JsText(cfg["update_server"]?["source"] is { } s && Truthy(s) ? s : null))
                .ToLowerInvariant();
            if (kind == "server" || kind == "update_server") return "server";
            if (kind == "github") return "github";
            /* no explicit choice: GitHub, which needs nothing configured */
            return "github";
        }
        catch
        {
            return "github";
        }
    }

    public static JsonObject LiveConfig()
    {
        JsonObject cfg;
        try { cfg = Config.Load(); }
        catch { cfg = new JsonObject(); }
        PurgeStoredToken();
        return cfg;
    }

    private static bool _tokenPurged;

    /* A token an older build let somebody type into the desk. The field
       is gone, so nothing can clear it any more, and a secret in a file
       the product cannot manage is worse than one that is merely
       unnecessary. */
    public static bool PurgeStoredToken()
    {
        if (_tokenPurged) return false;
        _tokenPurged = true;
        try
        {
            var stored = ReadJsonSecure(UpdateSettingsFile, new JsonObject()) as JsonObject ?? new JsonObject();
            if (!stored.ContainsKey("github_token")) return false;
            stored.Remove("github_token");
            WriteSecure(UpdateSettingsFile, stored);
            return true;
        }
        catch
        {
            return false;
        }
    }

    public static string GetSourceUrl()
    {
        try
        {
            var cfgPath = Path.Combine(Paths.Root, "config", "aurion.json");
            if (File.Exists(cfgPath))
            {
                var parsed = JsonNode.Parse(File.ReadAllText(cfgPath, new UTF8Encoding(false)));
                var url = Truthy(parsed?["update_server"]?["url"])
                    ? JsTrim(JsText(parsed!["update_server"]!["url"])) : "";
                if (url.Length > 0) return url;
            }
        }
        catch { }
        try
        {
            var live = Config.Load();
            if (Truthy(live["update_server"]?["url"]))
                return JsTrim(JsText(live["update_server"]!["url"]));
        }
        catch { }
        return "";
    }

    /* ---- the settings the panel reads ----------------------------------- */

    public static JsonObject GetSettings()
    {
        var merged = new JsonObject
        {
            ["update_server_url"] = "",
            ["auto_check_enabled"] = false,
            ["last_check"] = null,
            ["last_check_result"] = null,
        };
        var stored = ReadJsonSecure(UpdateSettingsFile, new JsonObject()) as JsonObject ?? new JsonObject();
        foreach (var kv in stored) merged[kv.Key] = kv.Value?.DeepClone();
        /* belt and braces: a secret must not travel back out on a
           settings read on its way to being deleted */
        merged.Remove("github_token");

        var kind = GetSourceKind();
        merged["source_kind"] = kind;
        if (kind == "github")
        {
            var src = GithubUpdate.GetSource(LiveConfig());
            merged["update_server_url"] = GithubUpdate.Describe(src);
            merged["source_url"] = GithubUpdate.Describe(src);
            merged["source_defined"] = true;
            merged["github"] = new JsonObject
            {
                ["owner"] = src.Owner,
                ["repo"] = src.Repo,
                ["branch"] = src.Branch,
                ["branch_locked"] = true,
                /* carried so the panel can say a config's branch is
                   being ignored rather than leaving someone to wonder
                   why their edit did nothing */
                ["ignored_branch"] = src.IgnoredBranch,
                ["authenticated"] = src.Token.Length > 0,
            };
            return merged;
        }

        var sourceUrl = GetSourceUrl();
        if (sourceUrl.Length > 0)
        {
            merged["update_server_url"] = sourceUrl;
            merged["source_url"] = sourceUrl;
            merged["source_defined"] = true;
        }
        else
        {
            merged["source_defined"] = false;
            merged["source_url"] = "";
        }
        return merged;
    }

    public static JsonObject SaveSettings(JsonNode? patch)
    {
        var safePatch = (patch as JsonObject)?.DeepClone() as JsonObject ?? new JsonObject();
        /* the URL is source-defined and is not editable from the dashboard */
        safePatch.Remove("update_server_url");
        safePatch.Remove("source_url");

        var current = GetSettings();
        var next = current.DeepClone().AsObject();
        foreach (var kv in safePatch) next[kv.Key] = kv.Value?.DeepClone();
        /* a token cannot arrive here, and is dropped rather than ignored
           so a caller that passes one cannot write a secret to this file */
        safePatch.Remove("github_token");
        next.Remove("github_token");

        var src = GetSourceUrl();
        if (src.Length > 0)
        {
            next["update_server_url"] = src;
            next["source_url"] = src;
            next["source_defined"] = true;
        }

        WriteSecure(UpdateSettingsFile, new JsonObject
        {
            ["auto_check_enabled"] = next["auto_check_enabled"]?.DeepClone(),
            /* auto_check_interval_hours is deliberately not written back:
               a file from an older build may carry one, and it is dropped
               on the next save because nothing reads it */
            ["last_check"] = next["last_check"]?.DeepClone(),
            ["last_check_result"] = next["last_check_result"]?.DeepClone(),
            ["_note"] = "update_server_url is source-defined in config/aurion.json",
        });
        return GetSettings();
    }

    /* ---- the local manifest ---------------------------------------------- */

    public static string? ComputeFileHash(string filePath)
    {
        try
        {
            if (!File.Exists(filePath) && !Directory.Exists(filePath)) return null;
            if (Directory.Exists(filePath)) return null;
            var info = new FileInfo(filePath);
            if (info.Length > 50L * 1024 * 1024) return null;
            return Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(filePath))).ToLowerInvariant();
        }
        catch
        {
            return null;
        }
    }

    public static JsonObject CollectLocalManifest()
    {
        var files = new JsonArray();
        var includeDirs = new[]
        {
            Path.Combine(Paths.Root, "backend", "src"),
            Path.Combine(Paths.Root, "engine", "aurion"),
            Path.Combine(Paths.Root, "apps", "web", "js"),
            /* the MetaTrader experts travel with the update too */
            Path.Combine(Paths.Root, "engine", "ea"),
        };
        const int maxFiles = 500;
        var count = 0;

        void Walk(string dir)
        {
            if (count >= maxFiles) return;
            string[] entries;
            try { entries = Directory.GetFileSystemEntries(dir); }
            catch { return; }
            foreach (var full in entries)
            {
                if (count >= maxFiles) break;
                var name = Path.GetFileName(full);
                if (name.StartsWith(".", StringComparison.Ordinal) || name == "node_modules"
                    || name == "__pycache__") continue;
                var rel = Path.GetRelativePath(Paths.Root, full).Replace("\\", "/");
                if (Directory.Exists(full))
                {
                    Walk(full);
                }
                else if (File.Exists(full))
                {
                    if (full.EndsWith(".log", StringComparison.Ordinal)
                        || full.EndsWith(".pyc", StringComparison.Ordinal)) continue;
                    var hash = ComputeFileHash(full);
                    if (hash is not null)
                    {
                        files.Add(new JsonObject { ["path"] = rel, ["hash"] = hash });
                        count++;
                    }
                }
            }
        }

        foreach (var d in includeDirs)
        {
            if (Directory.Exists(d)) Walk(d);
        }

        string version;
        try
        {
            var cfg = Config.Load();
            version = Truthy(cfg["version"]) ? JsText(cfg["version"]) : "1.0.0";
        }
        catch
        {
            version = "1.0.0";
        }
        WriteSecure(ManifestFile, new JsonObject
        {
            ["version"] = version,
            ["files"] = files.DeepClone(),
            ["generated_at"] = NowIso(),
        });
        return new JsonObject { ["version"] = version, ["files"] = files };
    }

    /* ---- pressing "check for updates" ------------------------------------- */

    public static JsonObject CheckGithub()
    {
        try
        {
            var res = GithubUpdate.Check(LiveConfig());
            /* Four different things, kept apart: an offer
               (update_available), the builder's statement
               (version_changed), whether there are notes to show
               (unpublished), and the target itself. */
            var behind = Truthy(res["behind"]) || Truthy(res["update_available"]);
            var state = new JsonObject
            {
                ["last_check"] = NowIso(),
                ["update_available"] = Truthy(res["update_available"]),
                ["version_changed"] = Truthy(res["version_changed"]),
                ["local_version"] = Truthy(res["local_version"]) ? res["local_version"]!.DeepClone() : "",
                ["latest"] = behind ? res["update"]?.DeepClone() : null,
                ["unpublished"] = behind && !Truthy(res["published"]),
                ["source"] = res["source"]?.DeepClone(),
                ["channel"] = res["channel"]?.DeepClone(),
            };
            WriteSecure(UpdateStateFile, state);
            SaveSettings(new JsonObject
            {
                ["last_check"] = state["last_check"]?.DeepClone(),
                ["last_check_result"] = state.DeepClone(),
            });
            /* Nothing to install means this machine IS the target, which
               is also the only moment a fresh install from the MSI can
               learn which build it is. */
            if (!behind && Truthy(res["update"]))
            {
                try
                {
                    BuildStamp.Record(
                        JsText(res["update"]!["build_date"]),
                        JsText(res["update"]!["build_seq"]),
                        JsText(res["update"]!["version"]));
                }
                catch { /* a check must not fail over a stamp */ }
            }
            var ok = new JsonObject { ["ok"] = true };
            foreach (var kv in state) ok[kv.Key] = kv.Value?.DeepClone();
            return ok;
        }
        catch (Exception e)
        {
            var err = e.Message.Length > 0 ? e.Message : "network_error";
            var outp = new JsonObject { ["ok"] = false, ["error"] = err };
            /* A rate limit is temporary, and the one fact that makes it
               actionable is when it stops being true - carried out
               alongside the last answer that did work. */
            if (err == "github_rate_limited")
            {
                var rate = GithubUpdate.RateState();
                if (e is GithubUpdate.GithubError ge)
                {
                    if (ge.ResetAt is not null) outp["reset_at"] = ge.ResetAt;
                    if (ge.RetryAfterSeconds is { } r && !double.IsNaN(r) && !double.IsInfinity(r))
                        outp["retry_after_seconds"] = r;
                }
                var lim = ToNumber(rate["limit"]);
                outp["rate_limit"] = double.IsNaN(lim) || lim == 0 ? 0 : lim;
                outp["rate_authenticated"] = Truthy(rate["authenticated"]);
                var prev = GetUpdateState();
                if (Truthy(prev) && Truthy(prev["last_check"])) outp["last_known"] = prev.DeepClone();
            }
            return outp;
        }
    }

    public static JsonObject CheckForUpdates()
    {
        if (GetSourceKind() == "github") return CheckGithub();
        var settings = GetSettings();
        if (!Truthy(settings["update_server_url"]))
            return new JsonObject { ["ok"] = false, ["error"] = "update_server_not_configured" };

        var manifest = CollectLocalManifest();
        var url = Regex.Replace(JsText(settings["update_server_url"]), "/+\\z", "") + "/api/updates/check";
        try
        {
            var data = HttpsJson(url, new JsonObject
            {
                ["current_version"] = manifest["version"]?.DeepClone(),
                ["files"] = manifest["files"]?.DeepClone(),
            }, 20000);
            if (!Truthy(data) || !Truthy(data?["ok"]))
            {
                return new JsonObject
                {
                    ["ok"] = false,
                    ["error"] = Truthy(data?["error"]) ? data!["error"]!.DeepClone() : "server_error",
                };
            }
            var state = new JsonObject
            {
                ["last_check"] = NowIso(),
                ["update_available"] = Truthy(data!["update_available"]),
                ["latest"] = Truthy(data["update"]) ? data["update"]!.DeepClone() : null,
            };
            WriteSecure(UpdateStateFile, state);
            SaveSettings(new JsonObject
            {
                ["last_check"] = state["last_check"]?.DeepClone(),
                ["last_check_result"] = state.DeepClone(),
            });
            var ok = new JsonObject { ["ok"] = true };
            foreach (var kv in state) ok[kv.Key] = kv.Value?.DeepClone();
            return ok;
        }
        catch (Exception e)
        {
            return new JsonObject
            {
                ["ok"] = false,
                ["error"] = e.Message.Length > 0 ? e.Message : "network_error",
            };
        }
    }

    public sealed record Downloaded(byte[] Buffer, string FilePath, string Hash);

    /* One JSON round trip to the update server. The size ceiling, the
       parse and the error names are decisions and are here; only the
       socket is the seam. */
    public static JsonNode? HttpsJson(string url, JsonNode? body, int timeoutMs = 15000)
    {
        var u = new Uri(url, UriKind.Absolute);
        var isHttps = u.Scheme == "https";
        var payload = body is null ? null : JsJson.Stringify(body, 0);
        var headers = new Dictionary<string, string>
        {
            ["Content-Type"] = "application/json",
            ["Accept"] = "application/json",
            ["User-Agent"] = "AURION-Updater/1.0",
        };
        if (payload is not null)
            headers["Content-Length"] = Encoding.UTF8.GetByteCount(payload).ToString(CultureInfo.InvariantCulture);

        var res = ServerSocket(new ServerRequest(
            body is null ? "GET" : "POST",
            u.Host,
            u.IsDefaultPort ? (isHttps ? 443 : 80) : u.Port,
            u.AbsolutePath + (u.Query.Length > 0 ? u.Query : ""),
            headers, payload, timeoutMs, isHttps));

        var bytes = new List<byte>();
        foreach (var chunk in res.Chunks)
        {
            if (bytes.Count + chunk.Length > 5 * 1024 * 1024)
            {
                /* destroyed with its own error, which this transport -
                   unlike github-update's - passes straight to the
                   caller, so the word survives */
                throw new InvalidOperationException("response_too_large");
            }
            bytes.AddRange(chunk);
        }
        try { return JsonNode.Parse(new UTF8Encoding(false).GetString(bytes.ToArray())); }
        catch { throw new InvalidOperationException("invalid_json"); }
    }

    public static Downloaded DownloadUpdateFile(string updateId, string fileId, string serverUrl)
    {
        var url = Regex.Replace(JsText(serverUrl), "/+\\z", "")
            + $"/api/updates/file/{Billing.EncodeUriComponent(updateId)}/{Billing.EncodeUriComponent(fileId)}";
        var u = new Uri(url, UriKind.Absolute);
        var isHttps = u.Scheme == "https";
        var res = ServerSocket(new ServerRequest(
            "GET", u.Host, u.IsDefaultPort ? (isHttps ? 443 : 80) : u.Port, u.AbsolutePath,
            new Dictionary<string, string>
            {
                ["User-Agent"] = "AURION-Updater/1.0",
                ["Accept"] = "application/octet-stream",
            },
            null, 30000, isHttps));

        if (res.Status != 200) throw new InvalidOperationException("http_" + res.Status);
        var body = new List<byte>();
        foreach (var chunk in res.Chunks)
        {
            if (body.Count + chunk.Length > 50 * 1024 * 1024)
                throw new InvalidOperationException("file_too_large");
            body.AddRange(chunk);
        }
        var buf = body.ToArray();
        var hash = Convert.ToHexString(SHA256.HashData(buf)).ToLowerInvariant();
        res.Headers.TryGetValue("x-file-path", out var filePath);
        res.Headers.TryGetValue("x-file-hash", out var fileHash);
        if (!string.IsNullOrEmpty(fileHash) && hash != fileHash)
            throw new InvalidOperationException("hash_mismatch");
        return new Downloaded(buf, filePath ?? "", hash);
    }

    /* ---- where the running install has got to ------------------------------ */

    private static JsonObject FreshProgress() => new()
    {
        ["active"] = false,
        ["phase"] = "idle",
        ["done"] = 0,
        ["total"] = 0,
        ["file"] = "",
        ["bytes"] = 0,
        ["change_bytes"] = 0,
        ["started"] = 0,
    };

    private static JsonObject _applyProgress = FreshProgress();

    private static void SetProgress(JsonObject patch)
    {
        var next = _applyProgress.DeepClone().AsObject();
        foreach (var kv in patch) next[kv.Key] = kv.Value?.DeepClone();
        _applyProgress = next;
    }

    public static JsonObject GetApplyProgress() => _applyProgress.DeepClone().AsObject();

    /* The cancel is cooperative and it UNDOES: the write loop checks
       this between files, and what was already written is put back from
       the backup the same loop has been taking all along. */
    private static bool _cancelRequested;

    public static JsonObject CancelApply()
    {
        if (!Truthy(_applyProgress["active"]))
            return new JsonObject { ["ok"] = false, ["error"] = "nothing_running" };
        _cancelRequested = true;
        SetProgress(new JsonObject { ["phase"] = "cancelling" });
        return new JsonObject
        {
            ["ok"] = true,
            ["cancelling"] = true,
            ["done"] = _applyProgress["done"]?.DeepClone(),
            ["total"] = _applyProgress["total"]?.DeepClone(),
        };
    }

    private static bool TakeCancel()
    {
        if (!_cancelRequested) return false;
        _cancelRequested = false;
        return true;
    }

    public static List<string> RestoreFromBackup(string backupDir, IEnumerable<string> applied)
    {
        var restored = new List<string>();
        foreach (var rel in applied)
        {
            var target = Path.Combine(Paths.Root, rel);
            var backup = Path.Combine(backupDir, rel);
            try
            {
                if (File.Exists(backup))
                {
                    EnsureDirSecure(Path.GetDirectoryName(target)!);
                    File.Copy(backup, target, true);
                    restored.Add(rel);
                }
                else
                {
                    /* a file this run CREATED has no backup, and is
                       deleted rather than left behind */
                    if (File.Exists(target)) File.Delete(target);
                    restored.Add(rel);
                }
            }
            catch { /* best effort: what cannot be put back is reported by count */ }
        }
        return restored;
    }

    private static readonly Regex Sha40Lower = new(@"\A[0-9a-f]{40}\z", RegexOptions.Compiled);

    /* The archive is a transport, not an authority. */
    public static Downloaded? TakeFromSnapshot(Dictionary<string, byte[]> snapshot, JsonNode? f)
    {
        var rel = JsText(f?["filePath"]).Replace("\\", "/");
        var want = JsText(Truthy(f?["hash"]) ? f!["hash"] : (Truthy(f?["id"]) ? f!["id"] : null)).ToLowerInvariant();
        if (!snapshot.TryGetValue(rel, out var buffer) || !Sha40Lower.IsMatch(want)) return null;
        if (GithubUpdate.BlobSha(buffer) != want) return null;
        return new Downloaded(buffer, rel, want);
    }

    /* ---- the repair install ------------------------------------------------- */

    public static JsonObject RepairInstall(JsonObject? opts = null)
    {
        if (GetSourceKind() != "github")
            return new JsonObject { ["ok"] = false, ["error"] = "repair_needs_github" };

        JsonObject target;
        try
        {
            target = GithubUpdate.Check(LiveConfig(), new JsonObject { ["all"] = true });
        }
        catch (Exception e)
        {
            return new JsonObject
            {
                ["ok"] = false,
                ["error"] = e.Message.Length > 0 ? e.Message : "network_error",
            };
        }

        if (!Truthy(target["ok"]) || target["update"] is not JsonObject upd
            || upd["files"] is not JsonArray list || list.Count == 0)
        {
            return new JsonObject { ["ok"] = false, ["error"] = "repair_no_files" };
        }

        /* The apply reads its file list from the state file, which is
           also what the desk reads to answer "is an update available" -
           so the previous answer is kept and put back on every path out
           of here. */
        var previous = ReadJsonSecure(UpdateStateFile, new JsonObject());
        WriteSecure(UpdateStateFile, new JsonObject
        {
            ["last_check"] = NowIso(),
            ["update_available"] = true,
            ["latest"] = upd.DeepClone(),
            ["repair"] = true,
        });

        JsonObject result;
        try
        {
            result = ApplyUpdate(JsText(upd["id"]), "", opts);
        }
        catch (Exception e)
        {
            result = new JsonObject
            {
                ["ok"] = false,
                ["error"] = e.Message.Length > 0 ? e.Message : "repair_failed",
            };
        }

        if (!Truthy(result["ok"]))
        {
            try { WriteSecure(UpdateStateFile, previous); } catch { }
            return new JsonObject
            {
                ["ok"] = false,
                ["error"] = Truthy(result["error"]) ? result["error"]!.DeepClone() : "repair_failed",
                ["applied"] = Truthy(result["applied"]) ? result["applied"]!.DeepClone() : new JsonArray(),
            };
        }
        /* a successful apply has already rewritten the state file to say
           this machine is current, which after a repair is exactly true */
        var outp = result.DeepClone().AsObject();
        outp["repaired"] = true;
        outp["file_count"] = list.Count;
        return outp;
    }

    /* ---- the caches the old build hides in ----------------------------------- */

    public static List<string> PurgeBytecode(string? root = null)
    {
        var baseDir = string.IsNullOrEmpty(root) ? Path.Combine(Paths.Root, "engine") : root!;
        var removed = new List<string>();

        void Walk(string dir, int depth)
        {
            if (depth > 12) return;
            string[] entries;
            try { entries = Directory.GetFileSystemEntries(dir); }
            catch { return; }
            foreach (var abs in entries)
            {
                var name = Path.GetFileName(abs);
                if (Directory.Exists(abs))
                {
                    if (name == "__pycache__")
                    {
                        try { Directory.Delete(abs, true); removed.Add(abs); }
                        catch { /* locked */ }
                        continue;
                    }
                    /* virtualenvs and model stores are not ours to rake through */
                    if (name is "node_modules" or ".git" or "venv" or ".venv") continue;
                    Walk(abs, depth + 1);
                }
                else if (File.Exists(abs)
                         && (name.EndsWith(".pyc", StringComparison.Ordinal)
                             || name.EndsWith(".pyo", StringComparison.Ordinal)))
                {
                    try { File.Delete(abs); removed.Add(abs); }
                    catch { /* locked */ }
                }
            }
        }

        try { Walk(baseDir, 0); } catch { }
        return removed;
    }

    public static string WebviewProfileDir()
    {
        if (!IsWindows()) return "";
        var local = Environment.GetEnvironmentVariable("LOCALAPPDATA") ?? "";
        if (local.Length == 0) return "";
        /* mirrors AppWindow.ShowDeskAsync, which hands this exact path to
           CoreWebView2Environment.CreateAsync */
        return Path.Combine(local, "AxiaSoft", "AURION", "Window");
    }

    public static List<string> PurgeCaches(string? root = null)
    {
        var baseDir = string.IsNullOrEmpty(root) ? Paths.Root : root!;
        var removed = PurgeBytecode(Path.Combine(baseDir, "engine"));

        void Rm(string dir)
        {
            if (dir.Length == 0) return;
            try
            {
                if (!Directory.Exists(dir) && !File.Exists(dir)) return;
                if (Directory.Exists(dir)) Directory.Delete(dir, true);
                else File.Delete(dir);
                removed.Add(dir);
            }
            catch { /* locked, or gone between the test and the delete */ }
        }

        foreach (var rel in new[] { "cache", "tmp", "update_tmp" })
            Rm(Path.Combine(baseDir, "data", rel));

        /* the shell's browser cache - only the cache subtrees, never the
           whole profile, which also holds the window's own placement */
        var profile = WebviewProfileDir();
        if (profile.Length > 0)
        {
            foreach (var rel in new[]
            {
                new[] { "EBWebView", "Default", "Cache" },
                new[] { "EBWebView", "Default", "Code Cache" },
                new[] { "EBWebView", "Default", "Service Worker" },
                new[] { "EBWebView", "Default", "GPUCache" },
                new[] { "EBWebView", "ShaderCache" },
                new[] { "EBWebView", "GrShaderCache" },
            })
            {
                Rm(Path.Combine(new[] { profile }.Concat(rel).ToArray()));
            }
        }
        return removed;
    }

    /* ---- the apply ------------------------------------------------------------ */

    public static JsonObject ApplyUpdate(string updateId, string serverUrl, JsonObject? opts = null)
    {
        var kind = GetSourceKind();
        /* No publication test here, and there never was one that worked:
           what is installed is the target the last check agreed on,
           matched by id below. Who MAY install is decided by the route. */
        var settings = GetSettings();
        var url = kind == "github"
            ? ""
            : Regex.Replace(
                serverUrl.Length > 0 ? serverUrl : JsText(settings["update_server_url"]), "/+\\z", "");
        if (kind != "github" && url.Length == 0)
            return new JsonObject { ["ok"] = false, ["error"] = "no_server" };

        var state = ReadJsonSecure(UpdateStateFile, new JsonObject()) as JsonObject ?? new JsonObject();
        var latest = state["latest"];
        if (!Truthy(latest) || JsText(latest?["id"]) != updateId)
        {
            var check = CheckForUpdates();
            if (!Truthy(check["ok"]) || !Truthy(check["latest"])
                || JsText(check["latest"]?["id"]) != updateId)
            {
                return new JsonObject { ["ok"] = false, ["error"] = "update_not_found" };
            }
            /* Re-read it: the file list below comes from `state`, and the
               one path that had to fetch a fresh manifest was the one
               path that then applied the old one. */
            state = ReadJsonSecure(UpdateStateFile, new JsonObject()) as JsonObject ?? new JsonObject();
        }

        var files = new JsonArray();
        foreach (var f in state["latest"]?["files"] as JsonArray ?? new JsonArray())
        {
            var p = JsText(f?["filePath"]).Replace("\\", "/");
            if (p.Length == 0) continue;
            /* never let a remote manifest overwrite user state */
            if (p == "data" || p.StartsWith("data/", StringComparison.Ordinal)) continue;
            if (p == "config/aurion.json") continue;
            if (p.StartsWith("config/news_calendar", StringComparison.Ordinal)) continue;
            /* On GitHub, hold the write to the same set the check was
               allowed to read: the state file is the only thing standing
               between a file list and a write loop. */
            if (kind == "github" && !GithubUpdate.IsShippable(p)) continue;
            files.Add(f?.DeepClone());
        }

        /* Nothing to do is not a failure: the check leaves out every file
           whose content already matches, so an empty list means this desk
           is already running the build it was asked to install. */
        if (files.Count == 0)
        {
            SetProgress(new JsonObject
            {
                ["active"] = false, ["phase"] = "done", ["done"] = 0, ["total"] = 0, ["file"] = "",
            });
            return new JsonObject
            {
                ["ok"] = true,
                ["already_current"] = true,
                ["applied"] = new JsonArray(),
                ["version"] = Truthy(state["latest"]?["version"]) ? state["latest"]!["version"]!.DeepClone() : "",
            };
        }

        var backupDir = Path.Combine(Paths.Data, "update_backups", updateId + "_" + NowMs());
        EnsureDirSecure(backupDir);

        var changeBytes = ToNumber(state["latest"]?["download_bytes"]);
        SetProgress(new JsonObject
        {
            ["active"] = true,
            ["phase"] = "download",
            ["done"] = 0,
            ["total"] = files.Count,
            ["file"] = "",
            ["bytes"] = 0,
            /* what the update WRITES, which the check counted exactly -
               not the size of the transfer, which codeload does not
               declare in advance */
            ["change_bytes"] = double.IsNaN(changeBytes) || changeBytes == 0 ? 0 : changeBytes,
            ["started"] = NowMs(),
        });

        /* One download for the whole tree instead of one request per
           file. If it cannot be had, the per-file path below still
           works; it is just the expensive way round. */
        Dictionary<string, byte[]>? snapshot = null;
        if (kind == "github" && Truthy(state["latest"]?["ref"]))
        {
            try
            {
                snapshot = GithubUpdate.FetchSnapshot(LiveConfig(), JsText(state["latest"]!["ref"]),
                    n => SetProgress(new JsonObject { ["bytes"] = n }));
            }
            catch
            {
                snapshot = null;
            }
        }

        SetProgress(new JsonObject { ["phase"] = "apply" });
        /* a cancel pressed against a previous run must not kill this one */
        _cancelRequested = false;
        var applied = new List<string>();
        try
        {
            foreach (var f in files)
            {
                /* between files, never mid-file: a half-written file is
                   the one state this must not be able to produce */
                if (TakeCancel())
                {
                    var restoredNow = RestoreFromBackup(backupDir, applied);
                    SetProgress(new JsonObject
                    {
                        ["active"] = false, ["phase"] = "cancelled", ["file"] = "",
                    });
                    return new JsonObject
                    {
                        ["ok"] = false,
                        ["error"] = "cancelled",
                        ["cancelled"] = true,
                        ["applied_count"] = applied.Count,
                        ["restored"] = restoredNow.Count,
                        /* nothing was left changed, so there is nothing to
                           finish and nothing to warn about */
                        ["reverted"] = restoredNow.Count == applied.Count,
                    };
                }

                var fromArchive = snapshot is not null ? TakeFromSnapshot(snapshot, f) : null;
                Downloaded dl;
                if (fromArchive is not null) dl = fromArchive;
                else if (kind == "github")
                {
                    var got = GithubUpdate.FetchFile(LiveConfig(), f);
                    dl = new Downloaded(got.Buffer, got.FilePath, got.Hash);
                }
                else
                {
                    dl = DownloadUpdateFile(updateId, JsText(f?["id"]), url);
                }

                var targetPath = Path.Combine(Paths.Root, dl.FilePath);
                var safeRoot = Path.GetFullPath(Paths.Root);
                var safeTarget = Path.GetFullPath(targetPath);
                if (!safeTarget.StartsWith(safeRoot, StringComparison.Ordinal))
                    throw new InvalidOperationException("path_traversal_blocked: " + dl.FilePath);

                if (File.Exists(safeTarget))
                {
                    var backupPath = Path.Combine(backupDir, dl.FilePath);
                    EnsureDirSecure(Path.GetDirectoryName(backupPath)!);
                    File.Copy(safeTarget, backupPath, true);
                }
                EnsureDirSecure(Path.GetDirectoryName(safeTarget)!);
                var tmp = safeTarget + ".tmp." + NowMs();
                File.WriteAllBytes(tmp, dl.Buffer);
                TryChmod(tmp, UnixFileMode.UserRead | UnixFileMode.UserWrite);
                if (File.Exists(safeTarget)) File.Delete(safeTarget);
                File.Move(tmp, safeTarget);
                TryChmod(safeTarget, UnixFileMode.UserRead | UnixFileMode.UserWrite);
                applied.Add(dl.FilePath);
                SetProgress(new JsonObject { ["done"] = applied.Count, ["file"] = dl.FilePath });
            }

            try
            {
                var cfgPath = Path.Combine(Paths.Root, "config", "aurion.json");
                if (File.Exists(cfgPath))
                {
                    var cfg = JsonNode.Parse(File.ReadAllText(cfgPath, new UTF8Encoding(false)))!.AsObject();
                    cfg["version"] = Truthy(state["latest"]?["version"])
                        ? state["latest"]!["version"]!.DeepClone()
                        : cfg["version"]?.DeepClone();
                    var tmp = cfgPath + ".tmp";
                    File.WriteAllText(tmp, JsJson.Stringify(cfg, 2) + "\n", new UTF8Encoding(false));
                    if (File.Exists(cfgPath)) File.Delete(cfgPath);
                    File.Move(tmp, cfgPath);
                }
            }
            catch { }

            /* Did this update touch MetaTrader? Nothing here can recompile
               an expert inside a terminal, so the one useful thing is to
               say so and keep saying it. */
            var eaFiles = applied.Where(p => p.Replace("\\", "/")
                .StartsWith("engine/ea/", StringComparison.Ordinal)).ToList();
            if (eaFiles.Count > 0) CopyExpertsToTerminals();

            WriteSecure(LastUpdateFile, new JsonObject
            {
                ["update_id"] = updateId,
                ["version"] = state["latest"]?["version"]?.DeepClone(),
                ["applied_at"] = NowIso(),
                ["files"] = new JsonArray(applied.Select(a => (JsonNode)a!).ToArray()),
                ["backup_dir"] = backupDir,
                ["ea_files"] = new JsonArray(eaFiles.Select(a => (JsonNode)a!).ToArray()),
                ["ea_changed"] = eaFiles.Count > 0,
            });

            /* This installation is now the version it was being offered,
               so the stored "an update is available" is stale and saying
               yes - which would hold the end-of-support lock closed over
               an update that has just been installed. */
            WriteSecure(UpdateStateFile, new JsonObject
            {
                ["last_check"] = NowIso(),
                ["update_available"] = false,
                ["latest"] = null,
                ["installed_version"] = Truthy(state["latest"]?["version"])
                    ? state["latest"]!["version"]!.DeepClone() : "",
                ["installed_at"] = NowIso(),
            });

            /* Stale bytecode is what let an updated installation keep
               running the old modules, and it was never the only copy of
               the old build on the machine. */
            var purged = PurgeCaches();
            try { BuildId.Invalidate(); } catch { }

            try
            {
                BuildStamp.Record(
                    JsText(state["latest"]?["build_date"]),
                    JsText(state["latest"]?["build_seq"]),
                    JsText(state["latest"]?["version"]));
            }
            catch { /* a stamp is never worth failing an install over */ }

            /* And now actually finish the job. A RELAUNCH, not a restart:
               the process that reads these files has to be the new one. */
            var restart = !(opts?["restart"] is { } r && r.GetValueKind() == JsonValueKind.False);
            var restartScheduled = false;
            if (restart)
            {
                try { Relaunch(); restartScheduled = true; }
                catch { restartScheduled = false; }
            }

            SetProgress(new JsonObject
            {
                ["active"] = false,
                ["phase"] = restartScheduled ? "restart" : "done",
                ["done"] = applied.Count,
                ["file"] = "",
            });
            return new JsonObject
            {
                ["ok"] = true,
                ["applied"] = new JsonArray(applied.Select(a => (JsonNode)a!).ToArray()),
                ["backup_dir"] = backupDir,
                ["version"] = state["latest"]?["version"]?.DeepClone(),
                ["ea_changed"] = eaFiles.Count > 0,
                ["ea_files"] = new JsonArray(eaFiles.Select(a => (JsonNode)a!).ToArray()),
                ["bytecode_removed"] = purged.Count,
                /* the desk shows one of two different endings on the
                   strength of this, so it is always present */
                ["restarting"] = restartScheduled,
            };
        }
        catch (Exception e)
        {
            /* Say how far it got: an install that stops part way has left
               the machine in a mixed state. */
            SetProgress(new JsonObject { ["active"] = false, ["phase"] = "failed", ["file"] = "" });
            var rate = GithubUpdate.RateState();
            var outp = new JsonObject
            {
                ["ok"] = false,
                ["error"] = e.Message,
                ["applied"] = new JsonArray(applied.Select(a => (JsonNode)a!).ToArray()),
                ["applied_count"] = applied.Count,
                ["remaining"] = files.Count - applied.Count,
            };
            if (e.Message == "github_rate_limited")
            {
                var ge = e as GithubUpdate.GithubError;
                var reset = ge?.ResetAt ?? "";
                if (reset.Length == 0 && ToNumber(rate["reset"]) > 0)
                {
                    reset = DateTime.UnixEpoch.AddMilliseconds(ToNumber(rate["reset"]) * 1000)
                        .ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                }
                if (reset.Length > 0) outp["reset_at"] = reset;
                if (ge?.RetryAfterSeconds is { } ra) outp["retry_after_seconds"] = ra;
                outp["rate_authenticated"] = Truthy(rate["authenticated"]);
            }
            return outp;
        }
    }

    /* Best effort by design, and on anything but Windows there is no
       terminal to copy into. */
    public static bool CopyExpertsToTerminals()
    {
        if (!IsWindows()) return false;
        try
        {
            var script = Path.Combine(Paths.Root, "scripts", "copy-ea.ps1");
            if (!File.Exists(script)) return false;
            CopyEaScript?.Invoke();
            return true;
        }
        catch
        {
            return false;
        }
    }

    /* ---- what the desk reads -------------------------------------------------- */

    public static JsonObject GetUpdateState()
    {
        var state = ReadJsonSecure(UpdateStateFile, new JsonObject
        {
            ["last_check"] = null,
            ["update_available"] = false,
            ["latest"] = null,
        }) as JsonObject ?? new JsonObject();

        /* An update from main is an update. What survives from the old
           rule is the flag it set: a target with no release behind it has
           no release notes, and the panel says so rather than drawing an
           empty space where they would be. */
        if (Truthy(state["latest"])
            && !(state["latest"]!["published"] is { } pub && pub.GetValueKind() == JsonValueKind.True)
            && Truthy(state["update_available"]))
        {
            state["unpublished"] = true;
        }
        /* A state file written before version_changed existed cannot make
           that statement, and silence is not a new version. */
        if (Truthy(state["latest"]) && state["latest"] is JsonObject lat)
        {
            var vc = lat["version_changed"];
            var isBool = vc is not null
                && (vc.GetValueKind() == JsonValueKind.True || vc.GetValueKind() == JsonValueKind.False);
            if (!isBool) lat["version_changed"] = false;
        }

        var last = ReadJsonSecure(LastUpdateFile, null);
        if (Truthy(last))
        {
            state["last_applied"] = new JsonObject
            {
                ["version"] = Truthy(last!["version"]) ? last["version"]!.DeepClone() : "",
                ["applied_at"] = Truthy(last["applied_at"]) ? last["applied_at"]!.DeepClone() : "",
                ["ea_changed"] = Truthy(last["ea_changed"]),
                ["ea_files"] = Truthy(last["ea_files"]) ? last["ea_files"]!.DeepClone() : new JsonArray(),
            };
        }
        return state;
    }

    /* ---- the automatic check ---------------------------------------------------- */

    /// <summary>How soon after startup the first check runs.</summary>
    public const double AutoCheckFirstMs = 20 * 1000;

    /// <summary>And the gap between checks after that. Fixed, deliberately.</summary>
    public const double AutoCheckWindowMs = 30 * 60 * 1000;

    /* Pure: no clock, no disk, no network, no randomness. A scheduler
       that can only be observed by waiting six hours is a scheduler
       nobody checks. */
    public static double NextCheckDelayMs(double lastCheckMs, double nowMs)
    {
        var now = IsFinite(nowMs) ? nowMs : NowMs();
        var last = IsFinite(lastCheckMs) && lastCheckMs > 0 ? lastCheckMs : 0;
        /* Never checked, or the window elapsed while the desk was off.
           Go soon - but not in the first seconds of a boot. */
        if (last == 0) return AutoCheckFirstMs;
        var due = last + AutoCheckWindowMs;
        return Math.Max(AutoCheckFirstMs, due - now);
    }

    private static bool IsFinite(double d) => !double.IsNaN(d) && !double.IsInfinity(d);

    /* Something the updater must not decide for itself: whether this is a
       safe moment to replace the files and restart. */
    private static Func<JsonNode?>? _autoInstallGuard;

    public static void SetAutoInstallGuard(Func<JsonNode?>? fn) => _autoInstallGuard = fn;

    public static JsonObject MaybeAutoInstall(JsonNode? res)
    {
        var settings = GetSettings();
        if (!Truthy(settings["auto_check_enabled"]))
            return new JsonObject { ["ok"] = false, ["skipped"] = "notify_only" };
        if (!Truthy(res) || !Truthy(res?["ok"]) || !Truthy(res?["update_available"]))
            return new JsonObject { ["ok"] = false, ["skipped"] = "nothing_to_do" };

        var latest = Truthy(res?["latest"])
            ? res!["latest"]
            : (ReadJsonSecure(UpdateStateFile, new JsonObject()) as JsonObject ?? new JsonObject())["latest"];
        if (!Truthy(latest) || !Truthy(latest?["id"]))
            return new JsonObject { ["ok"] = false, ["skipped"] = "no_target" };

        /* Applying restarts the desk, and a desk that is still up beats a
           clean exit while positions are open. There is another check
           along in half an hour; nothing is lost by declining this one. */
        if (_autoInstallGuard is not null)
        {
            JsonNode? verdict;
            try { verdict = _autoInstallGuard(); }
            catch { verdict = null; }
            if (!Truthy(verdict) || !Truthy(verdict?["ok"]))
            {
                return new JsonObject
                {
                    ["ok"] = false,
                    ["skipped"] = Truthy(verdict?["why"]) ? verdict!["why"]!.DeepClone() : "guard_refused",
                };
            }
        }

        try
        {
            var outp = ApplyUpdate(JsText(latest?["id"]), "", new JsonObject { ["auto"] = true });
            return Truthy(outp) ? outp : new JsonObject { ["ok"] = false, ["error"] = "apply_failed" };
        }
        catch (Exception e)
        {
            return new JsonObject
            {
                ["ok"] = false,
                ["error"] = e.Message.Length > 0 ? e.Message : "apply_failed",
            };
        }
    }

    private static bool _timerArmed;

    public static bool AutoCheckerArmed => _timerArmed;

    public static void StartAutoChecker()
    {
        StopAutoChecker();
        var settings = GetSettings();
        /* Deliberately NOT gated on auto_check_enabled any more:
           detection is unconditional, and the setting decides only what
           happens afterwards. */
        if (GetSourceKind() != "github" && !Truthy(settings["update_server_url"])) return;

        var last = ParseDateMs(JsText(settings["last_check"]));
        var delay = NextCheckDelayMs(last, NowMs());
        _timerArmed = true;
        ScheduleTimer?.Invoke(delay);
    }

    public static void StopAutoChecker() => _timerArmed = false;

    /* Date.parse of an ISO string, and NaN when it is not one. The
       handwritten parser is SupportWindow's, for the reason recorded
       there: the platform's parser is not JavaScript's. */
    public static double ParseDateMs(string? s)
    {
        var ms = SupportWindow.ParseWhen(s);
        return ms is null ? double.NaN : ms.Value;
    }

    /* ---- helpers ------------------------------------------------------------- */

    private static string JsText(object? o) => Auth.JsText(o);

    private static double ToNumber(JsonNode? n) => Auth.ToNumber(n);

    private static bool Truthy(JsonNode? n) => Auth.Truthy(n);

    private static string JsTrim(string s) => s.Trim(JsWhitespace);

    private static readonly char[] JsWhitespace =
        " \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff".ToCharArray();
}
