using System.Globalization;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Aurion.Desk;

/* backend/src/github-update.js
 *
 * Where an update comes from, what counts as shippable, what the build
 * number means, and how the bytes are checked. The long reasoning lives
 * in the JavaScript; what is copied here is every decision it makes.
 *
 * NOT ported, on purpose: the HTTPS sockets. What travels - the path,
 * the headers, the conditional request - is compared instead, through a
 * transport seam, exactly as the payments port compares the request
 * handed to the gateway rather than the TLS conversation.
 *
 * Everything else IS here, including the zip reader, because an archive
 * this cannot read is an update that cannot be installed.
 */
public static class GithubUpdate
{
    public const string ApiHost = "api.github.com";
    public const string UpdateBranch = "main";
    public const int MaxFiles = 600;
    public const long MaxBlob = 25L * 1024 * 1024;
    public const long MaxArchive = 60L * 1024 * 1024;
    public const int CacheMaxEntries = 64;
    public const long CacheMaxBytes = 8L * 1024 * 1024;

    public static readonly string[] IncludeDirs =
    {
        "backend/src", "engine/aurion", "engine/ea", "apps/web", "lang", "scripts",
    };

    public static readonly string[] IncludeFiles =
    {
        "config/aurion.factory.json",
        "start-aurion.cmd", "stop-aurion.cmd", "start-desk.cmd", "start-engine.cmd",
        "engine/main.py", "engine/requirements.txt",
    };

    /* ---- seams ------------------------------------------------------- */

    /* What the transport hands back. The body arrives in CHUNKS because
       the JavaScript sees it that way: the size ceiling is enforced
       while the bytes arrive, and the progress callback fires once per
       chunk. A single buffer would quietly change both. */
    public sealed record Reply(int Status, Dictionary<string, string> Headers, List<byte[]> Chunks);

    /* The transport failing. The message a caller sees is built HERE,
       not by whoever supplies the seam. */
    public sealed class TransportFault : Exception
    {
        public string Code { get; }
        public TransportFault(string code) : base("transport") { Code = code; }
    }

    public static Func<DateTime> Now = () => DateTime.UtcNow;
    /* (method-less GET) host, path, headers, timeoutMs -> the reply, or throw */
    public static Func<string, string, Dictionary<string, string>, int, Reply> Transport =
        (_, _, _, _) => throw new TransportFault("");

    public static void Reset()
    {
        Now = () => DateTime.UtcNow;
        Transport = (_, _, _, _) => throw new TransportFault("");
        _cacheMem = null;
    }

    private static long NowMs() => (long)(Now().ToUniversalTime() - DateTime.UnixEpoch).TotalMilliseconds;

    /* ---- the cache ---------------------------------------------------- */

    private static string CacheFile => Path.Combine(Paths.Data, "github-cache.json");

    private static JsonObject? _cacheMem;

    public static JsonObject CacheLoad()
    {
        if (_cacheMem is not null) return _cacheMem;
        try
        {
            var raw = File.ReadAllText(CacheFile, new UTF8Encoding(false));
            var parsed = JsonNode.Parse(raw);
            _cacheMem = parsed is JsonObject o && o["paths"] is not null
                ? o
                : new JsonObject { ["paths"] = new JsonObject(), ["rate"] = new JsonObject() };
        }
        catch
        {
            _cacheMem = new JsonObject { ["paths"] = new JsonObject(), ["rate"] = new JsonObject() };
        }
        if (!Truthy(_cacheMem["paths"])) _cacheMem["paths"] = new JsonObject();
        if (!Truthy(_cacheMem["rate"])) _cacheMem["rate"] = new JsonObject();
        return _cacheMem;
    }

    public static void CacheSave()
    {
        if (_cacheMem is null) return;
        try
        {
            var paths = _cacheMem["paths"] as JsonObject ?? new JsonObject();
            /* Oldest out first, so a long-lived desk does not keep the
               tree of every release it was ever offered. A stable sort,
               as JavaScript's is. */
            var keys = paths.Select(kv => kv.Key)
                .OrderByDescending(k => ToNumber(paths[k]?["at"]) is var n && double.IsNaN(n) ? 0 : n)
                .ToList();
            long bytes = 0;
            var kept = new JsonObject();
            foreach (var k in keys)
            {
                var size = JsText(paths[k]?["body"]).Length;
                if (kept.Count >= CacheMaxEntries) break;
                if (bytes + size > CacheMaxBytes) continue;
                bytes += size;
                kept[k] = paths[k]?.DeepClone();
            }
            _cacheMem["paths"] = kept;

            Directory.CreateDirectory(Path.GetDirectoryName(CacheFile)!);
            var tmp = CacheFile + ".tmp";
            File.WriteAllText(tmp, JsJson.Stringify(_cacheMem, 0), new UTF8Encoding(false));
            TryChmod(tmp);
            if (File.Exists(CacheFile)) File.Delete(CacheFile);
            File.Move(tmp, CacheFile);
        }
        catch
        {
            /* a cache that cannot be written is slow, not broken */
        }
    }

    private static void TryChmod(string p)
    {
        try
        {
            if (!OperatingSystem.IsWindows())
                File.SetUnixFileMode(p, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
        catch { }
    }

    /* ---- the hourly budget ---------------------------------------------- */

    public static JsonObject RateState()
    {
        var c = CacheLoad();
        var r = c["rate"] as JsonObject ?? new JsonObject();
        /* Number(undefined) is NaN but Number(null) is 0, so an absent
           key and a null one are different answers here. */
        var rem = r.ContainsKey("remaining") ? ToNumber(r["remaining"]) : double.NaN;
        var hasRem = !double.IsNaN(rem) && !double.IsInfinity(rem);
        return new JsonObject
        {
            ["limit"] = Or0(ToNumber(r["limit"])),
            ["remaining"] = hasRem ? rem : null,
            ["reset"] = Or0(ToNumber(r["reset"])),
            ["authenticated"] = Truthy(r["authenticated"]),
        };
    }

    private static double Or0(double n) => double.IsNaN(n) || n == 0 ? 0 : n;

    public static void NoteRate(Dictionary<string, string> headers, bool authenticated)
    {
        var c = CacheLoad();
        var lim = HeaderNumber(headers, "x-ratelimit-limit");
        var rem = HeaderNumber(headers, "x-ratelimit-remaining");
        var rst = HeaderNumber(headers, "x-ratelimit-reset");
        if (!double.IsNaN(rem) && !double.IsInfinity(rem))
        {
            c["rate"] = new JsonObject
            {
                ["limit"] = double.IsNaN(lim) || double.IsInfinity(lim) ? 0 : lim,
                ["remaining"] = rem,
                ["reset"] = double.IsNaN(rst) || double.IsInfinity(rst) ? 0 : rst,
                ["authenticated"] = authenticated,
            };
        }
    }

    private static double HeaderNumber(Dictionary<string, string> headers, string name)
    {
        if (!headers.TryGetValue(name, out var v) || v is null) return double.NaN;
        var t = v.Trim();
        if (t.Length == 0) return 0;
        return double.TryParse(t, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : double.NaN;
    }

    public sealed class GithubError : Exception
    {
        public string? ResetAt { get; init; }
        public double? RetryAfterSeconds { get; init; }
        public GithubError(string message) : base(message) { }
    }

    public static GithubError RateLimitError()
    {
        var reset = ToNumber(RateState()["reset"]);
        if (reset > 0)
        {
            return new GithubError("github_rate_limited")
            {
                ResetAt = DateTime.UnixEpoch.AddMilliseconds(reset * 1000)
                    .ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture),
                RetryAfterSeconds = Math.Max(0, reset - Math.Floor(NowMs() / 1000d)),
            };
        }
        return new GithubError("github_rate_limited");
    }

    public static bool RateExhausted()
    {
        var st = RateState();
        var remaining = st["remaining"];
        if (remaining is null || remaining.GetValueKind() == JsonValueKind.Null) return false;
        if (ToNumber(remaining) > 0) return false;
        return ToNumber(st["reset"]) > Math.Floor(NowMs() / 1000d);
    }

    /* ---- what belongs in a release ---------------------------------------- */

    public static bool IsProtected(string? rel)
    {
        var p = JsText(rel).Replace("\\", "/");
        if (p.Length == 0) return true;
        if (p == "data" || p.StartsWith("data/", StringComparison.Ordinal)) return true;
        if (p == "config/aurion.json") return true;
        if (p.StartsWith("config/news_calendar", StringComparison.Ordinal)) return true;
        return false;
    }

    private static readonly Regex DotSegment = new(@"(^|/)\.", RegexOptions.Compiled);
    private static readonly Regex LogOrPyc = new(@"\.(log|pyc|pyo)\z", RegexOptions.Compiled);
    private static readonly Regex TestFile = new(@"\.test\.(js|cjs|mjs)\z", RegexOptions.Compiled);

    public static bool IsShippable(string? rel)
    {
        var p = JsText(rel).Replace("\\", "/");
        if (IsProtected(p)) return false;
        var inTree = IncludeDirs.Any(d => p == d || p.StartsWith(d + "/", StringComparison.Ordinal));
        if (!inTree && !IncludeFiles.Contains(p)) return false;
        if (p.Contains("/node_modules/", StringComparison.Ordinal)) return false;
        if (p.Contains("/__pycache__/", StringComparison.Ordinal)) return false;
        if (DotSegment.IsMatch(p)) return false;
        if (LogOrPyc.IsMatch(p)) return false;
        if (TestFile.IsMatch(p)) return false;
        return true;
    }

    /* ---- where to look ------------------------------------------------------ */

    public sealed record Source(string Owner, string Repo, string Branch, string Token, string IgnoredBranch);

    public static Source GetSource(JsonNode? cfg)
    {
        var gh = cfg?["update_server"]?["github"];
        var owner = JsTrim(Truthy(gh?["owner"]) ? JsText(gh!["owner"]) : "AxiaSoft");
        var repo = JsTrim(Truthy(gh?["repo"]) ? JsText(gh!["repo"]) : "AURION");
        var envToken = Environment.GetEnvironmentVariable("AURION_GITHUB_TOKEN");
        var token = JsTrim(!string.IsNullOrEmpty(envToken)
            ? envToken!
            : (Truthy(gh?["token"]) ? JsText(gh!["token"]) : ""));
        /* A branch key left over in an old config is REPORTED, not
           obeyed: silently ignoring a setting someone wrote is how a
           machine ends up doing the opposite of what it appears to say. */
        var asked = JsTrim(Truthy(gh?["branch"]) ? JsText(gh!["branch"]) : "");
        var ignored = asked.Length > 0 && asked != UpdateBranch ? asked : "";
        return new Source(owner, repo, UpdateBranch, token, ignored);
    }

    public static string Describe(Source src) => $"github.com/{src.Owner}/{src.Repo}@{UpdateBranch}";

    /* ---- one API request ------------------------------------------------------ */

    public static JsonNode? Request(Source src, string pathname, int timeoutMs = 20000)
    {
        if (RateExhausted()) throw RateLimitError();

        var cache = CacheLoad();
        var paths = (JsonObject)cache["paths"]!;
        /* keyed with the token's identity folded in, so a desk that
           gains or loses a token cannot be served the other's body */
        var key = (src.Token.Length > 0 ? "t:" : "a:") + src.Owner + "/" + src.Repo + pathname;
        var hit = paths[key];

        var headers = new Dictionary<string, string>
        {
            ["Accept"] = "application/vnd.github+json",
            ["User-Agent"] = "AURION-Updater/2.0",
            ["X-GitHub-Api-Version"] = "2022-11-28",
        };
        if (Truthy(hit?["etag"])) headers["If-None-Match"] = JsText(hit!["etag"]);
        if (src.Token.Length > 0) headers["Authorization"] = "Bearer " + src.Token;

        Reply res;
        try
        {
            res = Transport(ApiHost, pathname, headers, timeoutMs);
        }
        catch (TransportFault f)
        {
            /* keep the cause: no route, an untrusted TLS proxy and a DNS
               failure are three different fixes, and the panel shows
               this string to whoever has to pick one */
            throw new GithubError("network_error" + (f.Code.Length > 0 ? ":" + f.Code : ""));
        }

        var bytes = new List<byte>();
        foreach (var chunk in res.Chunks)
        {
            /* REPRODUCED, not repaired: the JavaScript answers an
               oversized body by destroying the request, which fires the
               error handler, so the "response_too_large" it builds
               never reaches a caller - what a caller sees is
               network_error. */
            if (bytes.Count + chunk.Length > 40 * 1024 * 1024) throw new GithubError("network_error");
            bytes.AddRange(chunk);
        }
        var data = new UTF8Encoding(false).GetString(bytes.ToArray());

        NoteRate(res.Headers, src.Token.Length > 0);

        /* Not modified: GitHub charges nothing, and the body already
           held is by definition still current. */
        if (res.Status == 304 && Truthy(hit))
        {
            JsonNode? reused = null;
            GithubError? bad = null;
            try { reused = JsonNode.Parse(JsText(hit!["body"])); }
            catch { bad = new GithubError("invalid_json"); }
            /* the timestamp is touched either way, as the JavaScript
               does: its return comes after the bookkeeping */
            hit!["at"] = NowMs();
            CacheSave();
            if (bad is not null) throw bad;
            return reused;
        }

        /* A rate limit is not a server error: "try again later" is
           advice a user can act on, "github_403" is not. */
        var spent = HeaderNumber(res.Headers, "x-ratelimit-remaining") == 0;
        if ((res.Status == 403 || res.Status == 429)
            && (spent || Regex.IsMatch(data, "rate limit", RegexOptions.IgnoreCase)))
        {
            CacheSave();
            throw RateLimitError();
        }
        if (res.Status == 404) throw new GithubError("github_not_found");
        if (res.Status < 200 || res.Status >= 300) throw new GithubError("github_http_" + res.Status);

        JsonNode? parsed;
        try { parsed = JsonNode.Parse(data); }
        catch { throw new GithubError("invalid_json"); }

        var etag = res.Headers.TryGetValue("etag", out var et) && et is not null ? et : "";
        if (etag.Length > 0 && data.Length <= CacheMaxBytes)
        {
            paths[key] = new JsonObject { ["etag"] = etag, ["body"] = data, ["at"] = NowMs() };
        }
        CacheSave();
        return parsed;
    }

    /* ---- hashing like git ------------------------------------------------------- */

    public static string BlobSha(byte[] buf)
    {
        var header = new UTF8Encoding(false).GetBytes("blob " + buf.Length + "\0");
        var all = new byte[header.Length + buf.Length];
        Buffer.BlockCopy(header, 0, all, 0, header.Length);
        Buffer.BlockCopy(buf, 0, all, header.Length, buf.Length);
        return Convert.ToHexString(SHA1.HashData(all)).ToLowerInvariant();
    }

    public static string? LocalBlobSha(string rel)
    {
        try
        {
            var full = Path.Combine(Paths.Root, rel);
            var info = new FileInfo(full);
            if (!info.Exists || info.Length > MaxBlob) return null;
            return BlobSha(File.ReadAllBytes(full));
        }
        catch
        {
            return null;
        }
    }

    /* ---- which commit, and which build of its day --------------------------------- */

    public static bool ContainedInMain(Source src, string? refName)
    {
        try
        {
            var cmp = Request(src,
                $"/repos/{src.Owner}/{src.Repo}/compare/{Esc(UpdateBranch)}...{Esc(JsText(refName))}?per_page=1",
                30000);
            var ahead = cmp?["ahead_by"];
            if (ahead is null || ahead.GetValueKind() != JsonValueKind.Number) return false;
            return ToNumber(ahead) == 0;
        }
        catch
        {
            /* could not establish that it is on main, so it is not
               treated as being on main */
            return false;
        }
    }

    public static JsonArray FirstParentChain(JsonNode? list)
    {
        var rows = (list as JsonArray ?? new JsonArray())
            .Where(c => Truthy(c) && Truthy(c?["sha"]))
            .ToList();
        var chain = new JsonArray();
        if (rows.Count == 0) return chain;

        var bySha = new Dictionary<string, JsonNode?>();
        foreach (var c in rows) bySha[JsText(c!["sha"])] = c;

        var claimed = new HashSet<string>();
        foreach (var c in rows)
        {
            foreach (var p in c!["parents"] as JsonArray ?? new JsonArray())
            {
                if (Truthy(p) && Truthy(p?["sha"])) claimed.Add(JsText(p!["sha"]));
            }
        }

        /* the tip is the newest commit nothing else claims as a parent;
           falling back to the first entry keeps this honest */
        var tip = rows.FirstOrDefault(c => !claimed.Contains(JsText(c!["sha"]))) ?? rows[0];

        var seen = new HashSet<string>();
        var at = tip;
        while (at is not null && !seen.Contains(JsText(at["sha"])))
        {
            seen.Add(JsText(at["sha"]));
            chain.Add(JsText(at["sha"]));
            var parents = at["parents"] as JsonArray ?? new JsonArray();
            var first = parents.Count > 0 && Truthy(parents[0]?["sha"]) ? JsText(parents[0]!["sha"]) : "";
            at = first.Length > 0 && bySha.TryGetValue(first, out var next) ? next : null;
        }
        return chain;
    }

    public static string LandingFor(JsonNode? list, JsonArray chain, string? sha)
    {
        var want = JsText(sha);
        if (want.Length == 0) return "";
        if (ChainHas(chain, want)) return want;
        foreach (var c in list as JsonArray ?? new JsonArray())
        {
            if (!Truthy(c) || c?["parents"] is not JsonArray parents) continue;
            if (!parents.Any(p => Truthy(p) && JsText(p?["sha"]) == want)) continue;
            if (ChainHas(chain, JsText(c!["sha"]))) return JsText(c["sha"]);
        }
        return "";
    }

    private static bool ChainHas(JsonArray chain, string sha) =>
        chain.Any(c => JsText(c) == sha);

    private static readonly Regex IsoDay = new(@"\A[0-9]{4}-[0-9]{2}-[0-9]{2}\z", RegexOptions.Compiled);

    public static string DailySeq(Source src, string? isoWhen, string? sha)
    {
        var day = Slice(JsText(isoWhen), 10);
        if (!IsoDay.IsMatch(day)) return "";
        try
        {
            var list = Request(src,
                $"/repos/{src.Owner}/{src.Repo}/commits"
                + $"?sha={Esc(UpdateBranch)}"
                + $"&since={day}T00:00:00Z&until={day}T23:59:59Z&per_page=100",
                20000);
            if (list is not JsonArray arr || arr.Count == 0) return "";

            /* Count LANDINGS, not commits: a pull request merged with a
               merge commit puts two commits in this window, and the
               build number means "how many times the branch moved
               today". That is its first-parent history. */
            var chain = FirstParentChain(arr);
            var want = JsText(sha);
            var target = want.Length > 0 ? (Truthy2(LandingFor(arr, chain, want)) ?? want) : "";
            var at = -1;
            if (target.Length > 0)
            {
                for (var i = 0; i < chain.Count; i++)
                {
                    if (JsText(chain[i]) == target) { at = i; break; }
                }
            }
            var n = at < 0 ? chain.Count : chain.Count - at;
            return Math.Max(1, Math.Min(99, n)).ToString(CultureInfo.InvariantCulture).PadLeft(2, '0');
        }
        catch
        {
            /* a rate limit or a network fault is not a build number */
            return "";
        }
    }

    private static string? Truthy2(string s) => s.Length > 0 ? s : null;

    public static JsonObject ResolveTarget(Source src)
    {
        try
        {
            var rel = Request(src, $"/repos/{src.Owner}/{src.Repo}/releases/latest");
            if (Truthy(rel) && Truthy(rel?["tag_name"]) && ContainedInMain(src, JsText(rel!["tag_name"])))
            {
                var tag = JsText(rel["tag_name"]);
                var when = Truthy(rel["published_at"]) ? JsText(rel["published_at"])
                         : (Truthy(rel["created_at"]) ? JsText(rel["created_at"]) : "");
                return new JsonObject
                {
                    ["channel"] = "release",
                    /* the one fact the rest of the system may act on */
                    ["published"] = true,
                    ["ref"] = tag,
                    ["id"] = tag,
                    ["version"] = Regex.Replace(tag, @"\A[vV]", ""),
                    ["changelog"] = Slice(
                        Truthy(rel["body"]) ? JsText(rel["body"]) : (Truthy(rel["name"]) ? JsText(rel["name"]) : ""),
                        4000),
                    ["published_at"] = when,
                    ["build_date"] = Slice(when, 10),
                    ["build_seq"] = DailySeq(src, when, ""),
                    ["html_url"] = Truthy(rel["html_url"]) ? JsText(rel["html_url"]) : "",
                };
            }
        }
        catch (Exception e)
        {
            /* the JavaScript tests the message, whatever the error is */
            if (e.Message != "github_not_found") throw;
        }

        var head = Request(src, $"/repos/{src.Owner}/{src.Repo}/commits/{Esc(UpdateBranch)}");
        var sha = JsText(head?["sha"]);
        if (sha.Length == 0) throw new GithubError("no_commit");
        var commit = head?["commit"];
        var date = Truthy(commit?["committer"]?["date"]) ? JsText(commit!["committer"]!["date"])
                 : (Truthy(commit?["author"]?["date"]) ? JsText(commit!["author"]!["date"]) : "");

        return new JsonObject
        {
            ["channel"] = "branch",
            /* a statement about where the NOTES and the version come
               from, not about whether this may be installed */
            ["published"] = false,
            ["ref"] = sha,
            ["id"] = Slice(sha, 12),
            ["version"] = "",
            /* deliberately empty: "Merge pull request #4 from ..." is
               not release notes */
            ["changelog"] = "",
            ["published_at"] = date,
            ["build_date"] = Slice(date, 10),
            ["build_seq"] = DailySeq(src, date, sha),
            ["html_url"] = Truthy(head?["html_url"]) ? JsText(head!["html_url"]) : "",
        };
    }

    /* ---- version numbers ----------------------------------------------------- */

    private static readonly Regex VersionShape =
        new(@"\A[0-9][0-9A-Za-z.\-+]{0,30}\z", RegexOptions.Compiled);

    public static string LocalFactoryVersion()
    {
        try
        {
            var raw = File.ReadAllText(Path.Combine(Paths.Root, "config", "aurion.factory.json"),
                new UTF8Encoding(false));
            var parsed = JsonNode.Parse(raw);
            var v = JsTrim(Truthy(parsed?["version"]) ? JsText(parsed!["version"]) : "");
            return VersionShape.IsMatch(v) ? v : "";
        }
        catch
        {
            return "";
        }
    }

    public static string RemoteVersion(JsonNode? cfg, JsonNode? entry)
    {
        if (!Truthy(entry) || !Truthy(entry?["sha"])) return "";
        try
        {
            var got = FetchFile(cfg, new JsonObject
            {
                ["hash"] = JsText(entry!["sha"]),
                ["filePath"] = "config/aurion.factory.json",
            });
            var parsed = JsonNode.Parse(new UTF8Encoding(false).GetString(got.Buffer));
            var v = JsTrim(Truthy(parsed?["version"]) ? JsText(parsed!["version"]) : "");
            return VersionShape.IsMatch(v) ? v : "";
        }
        catch
        {
            return "";
        }
    }

    /* ---- what differs --------------------------------------------------------- */

    public static JsonObject Check(JsonNode? cfg, JsonObject? opts = null)
    {
        var src = GetSource(cfg);
        var target = ResolveTarget(src);
        var tree = Request(src,
            $"/repos/{src.Owner}/{src.Repo}/git/trees/{Esc(JsText(target["ref"]))}?recursive=1",
            30000);
        if (!Truthy(tree) || tree?["tree"] is not JsonArray entries) throw new GithubError("bad_tree");

        var files = new JsonArray();
        var truncatedScan = false;
        JsonNode? factoryEntry = null;
        var all = Truthy(opts?["all"]);

        foreach (var entry in entries)
        {
            if (!Truthy(entry) || JsText(entry?["type"]) != "blob") continue;
            var rel = JsText(entry?["path"]).Replace("\\", "/");
            if (!IsShippable(rel)) continue;
            /* noted whether or not it differs - the version is read
               from the release's copy every time */
            if (rel == "config/aurion.factory.json") factoryEntry = entry;
            if (files.Count >= MaxFiles) { truncatedScan = true; break; }
            var mine = LocalBlobSha(rel);
            var theirs = JsText(entry!["sha"]);
            if (!all && mine == theirs) continue;
            files.Add(new JsonObject
            {
                ["id"] = theirs,
                ["filePath"] = rel,
                ["hash"] = theirs,
                ["size"] = Truthy(entry["size"]) ? ToNumber(entry["size"]) : 0,
                ["status"] = mine == theirs ? "same" : (mine is not null && mine.Length > 0 ? "changed" : "added"),
            });
        }

        /* a release names itself by its tag; a branch build is asked */
        var version = Truthy(target["version"]) ? JsText(target["version"]) : RemoteVersion(cfg, factoryEntry);
        var published = target["published"] is { } pub && pub.GetValueKind() == JsonValueKind.True;

        /* Did the BUILDER move the number? Only a real difference, and
           only when both ends could be read - silence must never start
           a clock. */
        var localVersion = LocalFactoryVersion();
        var versionChanged = version.Length > 0 && localVersion.Length > 0 && version != localVersion;

        double downloadBytes = 0;
        foreach (var f in files)
        {
            var n = ToNumber(f?["size"]);
            downloadBytes += double.IsNaN(n) || n == 0 ? 0 : n;
        }

        return new JsonObject
        {
            ["ok"] = true,
            ["source"] = Describe(src),
            ["channel"] = target["channel"]?.DeepClone(),
            ["published"] = published,
            ["behind"] = files.Count > 0,
            ["update_available"] = files.Count > 0,
            ["version_changed"] = versionChanged,
            ["local_version"] = localVersion,
            ["update"] = new JsonObject
            {
                ["id"] = target["id"]?.DeepClone(),
                ["ref"] = target["ref"]?.DeepClone(),
                ["version"] = version,
                ["published"] = published,
                ["version_changed"] = versionChanged,
                ["local_version"] = localVersion,
                ["build_date"] = Truthy(target["build_date"]) ? target["build_date"]!.DeepClone() : "",
                ["build_seq"] = Truthy(target["build_seq"]) ? target["build_seq"]!.DeepClone() : "",
                ["changelog"] = target["changelog"]?.DeepClone(),
                ["published_at"] = target["published_at"]?.DeepClone(),
                ["html_url"] = target["html_url"]?.DeepClone(),
                ["file_count"] = files.Count,
                ["download_bytes"] = downloadBytes,
                ["files"] = files.DeepClone(),
            },
            ["truncated"] = truncatedScan || Truthy(tree!["truncated"]),
        };
    }

    /* ---- the archive ------------------------------------------------------------ */

    private static readonly Regex GithubHost = new(@"(^|\.)github\.com\z", RegexOptions.Compiled);

    public static byte[] Download(Source src, string url, int timeoutMs, int hops = 0,
        Action<long>? onBytes = null)
    {
        if (hops > 5) throw new GithubError("too_many_redirects");

        Uri u;
        try { u = new Uri(url, UriKind.Absolute); }
        catch
        {
            /* the JavaScript builds the URL before it checks anything,
               so what escapes is the URL parser's own words */
            throw new GithubError("Invalid URL");
        }
        /* only ever GitHub's own hosts: a Location header is
           attacker-shaped input if it is trusted blindly */
        if (u.Scheme != "https" || !GithubHost.IsMatch(u.Host)) throw new GithubError("bad_redirect");

        var headers = new Dictionary<string, string>
        {
            ["Accept"] = "application/vnd.github+json",
            ["User-Agent"] = "AURION-Updater/2.0",
            ["X-GitHub-Api-Version"] = "2022-11-28",
        };
        /* the token authorises the API host only: sending credentials
           on a redirect is how they leak */
        if (src.Token.Length > 0 && u.Host == ApiHost) headers["Authorization"] = "Bearer " + src.Token;

        Reply res;
        try
        {
            res = Transport(u.Host, u.PathAndQuery, headers, timeoutMs);
        }
        catch (TransportFault f)
        {
            throw new GithubError("network_error" + (f.Code.Length > 0 ? ":" + f.Code : ""));
        }

        if (res.Status is 301 or 302 or 303 or 307 or 308
            && res.Headers.TryGetValue("location", out var loc) && !string.IsNullOrEmpty(loc))
        {
            var next = new Uri(new Uri(url), loc).ToString();
            return Download(src, next, timeoutMs, hops + 1, onBytes);
        }

        var body = new List<byte>();
        foreach (var chunk in res.Chunks)
        {
            if (body.Count + chunk.Length > MaxArchive)
            {
                /* REPRODUCED, as in Request: the destroyed request
                   surfaces as network_error, never archive_too_large. */
                throw new GithubError("network_error");
            }
            body.AddRange(chunk);
            /* the only honest download figure there is - codeload sends
               the archive chunked, with no Content-Length at all - so
               what is reported is how much has ARRIVED */
            try { onBytes?.Invoke(body.Count); }
            catch { /* reporting must not stop a download */ }
        }

        if (u.Host == ApiHost) NoteRate(res.Headers, src.Token.Length > 0);
        var spent = HeaderNumber(res.Headers, "x-ratelimit-remaining") == 0;
        if ((res.Status == 403 || res.Status == 429) && spent) throw RateLimitError();
        if (res.Status == 404) throw new GithubError("github_not_found");
        if (res.Status < 200 || res.Status >= 300) throw new GithubError("github_http_" + res.Status);
        return body.ToArray();
    }

    /* Driven from the central directory rather than by walking local
       headers, because an entry streamed into the archive carries its
       sizes in a trailing descriptor the local header does not have. */
    public static Dictionary<string, byte[]> ReadZip(byte[] buf)
    {
        int eocd = -1;
        var floor = Math.Max(0, buf.Length - 66000);
        for (var i = buf.Length - 22; i >= floor; i--)
        {
            if (U32(buf, i) == 0x06054b50) { eocd = i; break; }
        }
        if (eocd < 0) throw new GithubError("bad_archive");

        long count = U16(buf, eocd + 10);
        long start = U32(buf, eocd + 16);

        /* a tree big enough to saturate the 32-bit fields keeps its real
           ones in the zip64 record just before the end of directory */
        if (start == 0xffffffffL || count == 0xffff)
        {
            var loc = eocd - 20;
            if (loc < 0 || U32(buf, loc) != 0x07064b50) throw new GithubError("bad_archive");
            var z64 = (long)U64(buf, loc + 8);
            if (z64 < 0 || z64 + 56 > buf.Length || U32(buf, (int)z64) != 0x06064b50)
                throw new GithubError("bad_archive");
            count = (long)U64(buf, (int)z64 + 32);
            start = (long)U64(buf, (int)z64 + 48);
        }

        var outp = new Dictionary<string, byte[]>();
        var off = start;
        for (long i = 0; i < count; i++)
        {
            if (off + 46 > buf.Length || U32(buf, (int)off) != 0x02014b50) throw new GithubError("bad_archive");
            var method = U16(buf, (int)off + 10);
            long csize = U32(buf, (int)off + 20);
            var nlen = U16(buf, (int)off + 28);
            var elen = U16(buf, (int)off + 30);
            var clen = U16(buf, (int)off + 32);
            long lho = U32(buf, (int)off + 42);
            var name = new UTF8Encoding(false).GetString(buf, (int)off + 46, nlen);
            off += 46 + nlen + elen + clen;
            if (name.EndsWith("/", StringComparison.Ordinal)) continue;
            if (lho + 30 > buf.Length || U32(buf, (int)lho) != 0x04034b50) throw new GithubError("bad_archive");
            var dataAt = lho + 30 + U16(buf, (int)lho + 26) + U16(buf, (int)lho + 28);
            if (dataAt + csize > buf.Length) throw new GithubError("bad_archive");
            var raw = new byte[csize];
            Array.Copy(buf, dataAt, raw, 0, csize);
            if (method == 0) outp[name] = raw;
            else if (method == 8) outp[name] = Inflate(raw);
            else throw new GithubError("bad_archive");
        }
        return outp;
    }

    private static byte[] Inflate(byte[] raw)
    {
        using var input = new MemoryStream(raw);
        using var deflate = new DeflateStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        deflate.CopyTo(output);
        return output.ToArray();
    }

    private static uint U32(byte[] b, int at) =>
        (uint)(b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24));

    private static int U16(byte[] b, int at) => b[at] | (b[at + 1] << 8);

    private static ulong U64(byte[] b, int at)
    {
        ulong v = 0;
        for (var i = 7; i >= 0; i--) v = (v << 8) | b[at + i];
        return v;
    }

    private static readonly Regex RefShape = new(@"\A[A-Za-z0-9._/\-]{1,120}\z", RegexOptions.Compiled);

    public static Dictionary<string, byte[]> FetchSnapshot(JsonNode? cfg, string? refName,
        Action<long>? onBytes = null)
    {
        var src = GetSource(cfg);
        if (!RefShape.IsMatch(JsText(refName))) throw new GithubError("bad_ref");
        var buf = Download(src,
            $"https://{ApiHost}/repos/{src.Owner}/{src.Repo}/zipball/{Esc(JsText(refName))}",
            120000,
            0,
            onBytes);
        var entries = ReadZip(buf);
        var files = new Dictionary<string, byte[]>();
        /* GitHub wraps the archive in one "<owner>-<repo>-<sha>/" folder */
        foreach (var kv in entries)
        {
            var cut = kv.Key.IndexOf('/');
            if (cut < 0) continue;
            files[kv.Key.Substring(cut + 1)] = kv.Value;
        }
        if (files.Count == 0) throw new GithubError("bad_archive");
        return files;
    }

    public sealed record Fetched(byte[] Buffer, string FilePath, string Hash);

    private static readonly Regex Sha40 = new(@"\A[0-9a-fA-F]{40}\z", RegexOptions.Compiled);

    public static Fetched FetchFile(JsonNode? cfg, JsonNode? file)
    {
        var src = GetSource(cfg);
        var sha = JsText(Truthy(file?["hash"]) ? file!["hash"] : (Truthy(file?["id"]) ? file!["id"] : null));
        if (!Sha40.IsMatch(sha)) throw new GithubError("bad_blob_id");

        var blob = Request(src, $"/repos/{src.Owner}/{src.Repo}/git/blobs/{sha}", 60000);
        if (!Truthy(blob) || blob?["content"] is not { } content
            || content.GetValueKind() != JsonValueKind.String
            || JsText(blob["encoding"]) != "base64")
        {
            throw new GithubError("bad_blob");
        }

        byte[] buffer;
        try { buffer = FromBase64Loose(content.GetValue<string>()); }
        catch { buffer = Array.Empty<byte>(); }
        if (buffer.LongLength > MaxBlob) throw new GithubError("file_too_large");
        var got = BlobSha(buffer);
        if (got != sha.ToLowerInvariant()) throw new GithubError("hash_mismatch");
        return new Fetched(buffer, JsText(file?["filePath"]), got);
    }

    /* Buffer.from(s, "base64") ignores whitespace and anything that is
       not base64, and does not insist on padding - the blobs API wraps
       its content at sixty characters, so a strict decoder refuses
       every real answer. */
    private static byte[] FromBase64Loose(string s)
    {
        var sb = new StringBuilder(s.Length);
        foreach (var ch in s)
        {
            if (ch is (>= 'A' and <= 'Z') or (>= 'a' and <= 'z') or (>= '0' and <= '9') or '+' or '/')
                sb.Append(ch);
        }
        var text = sb.ToString();
        var pad = text.Length % 4;
        if (pad == 1) text = text.Substring(0, text.Length - 1);
        else if (pad == 2) text += "==";
        else if (pad == 3) text += "=";
        return Convert.FromBase64String(text);
    }

    /* ---- helpers ------------------------------------------------------------------ */

    private static string Esc(string s) => Billing.EncodeUriComponent(s);

    private static string Slice(string s, int n) => s.Length <= n ? s : s.Substring(0, n);

    private static string JsTrim(string s) => s.Trim(JsWhitespace);

    private static readonly char[] JsWhitespace =
        " \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff".ToCharArray();

    private static string JsText(object? o) => Auth.JsText(o);

    /* for the parity answerer, which must speak JavaScript's String() */
    public static string JsTextOf(JsonNode? n) => Auth.JsText(n);

    /* a restarted backend has only what is on disk */
    public static void DropCacheMemory() => _cacheMem = null;

    private static double ToNumber(JsonNode? n) => Auth.ToNumber(n);

    private static bool Truthy(JsonNode? n) => Auth.Truthy(n);
}
