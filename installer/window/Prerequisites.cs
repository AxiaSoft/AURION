using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;
using System.Text.RegularExpressions;

namespace Aurion.Window;

/// <summary>What one requirement is, and whether this machine has it.</summary>
internal enum ReqState
{
    Checking,
    Present,
    Missing,
    Installing,
    Installed,
    Failed,
}

internal sealed class Requirement
{
    public required string Id { get; init; }
    public required string Title { get; init; }

    /// <summary>One line saying what it is for, in the trader's terms.</summary>
    public required string Why { get; init; }

    /// <summary>Where it comes from, shown before anything is downloaded.</summary>
    public string Source { get; init; } = "";

    /// <summary>Roughly how big the download is, for the consent screen.</summary>
    public string Size { get; init; } = "";

    public ReqState State { get; set; } = ReqState.Checking;

    /// <summary>What was found, when something was: "Python 3.12.7".</summary>
    public string Found { get; set; } = "";

    /// <summary>Why it failed, when it did.</summary>
    public string Problem { get; set; } = "";
}

/// <summary>
/// The check that runs before the desk is started, on every launch.
///
/// A fresh Windows machine has none of what AURION runs on. Until now the
/// launcher noticed that, printed three lines of advice into a console window
/// this app deliberately hides, and exited - so the trader watched a progress
/// bar crawl for three minutes and then got "AURION could not be started".
/// The information existed and nobody could see it.
///
/// Now the window asks the same questions itself, says plainly what is
/// missing, and offers to fetch it. Three rules the implementation keeps:
///
///   1. Nothing is downloaded without being asked. The list of what will be
///      fetched, from which vendor, and how large it is, is on screen before
///      the button that starts it.
///   2. Nothing unsigned is executed. Every downloaded installer is checked
///      for an Authenticode signature from the expected publisher before it
///      is run; a file that fails is deleted, not run and reported.
///   3. Nothing is installed that is already there. The check is cheap and
///      runs every launch, so a machine that is already set up goes straight
///      to the desk and never sees any of this.
/// </summary>
internal static class Prerequisites
{
    /// <summary>Python versions the engine runs on, newest first.</summary>
    private static readonly string[] PythonVersions = { "3.12", "3.11", "3.10" };

    // ---------------------------------------------------------------------
    // Where the runtimes come from.
    //
    // Official vendor URLs only, https only. The publisher name is what the
    // downloaded file's Authenticode signature is checked against - a far
    // better guarantee than a pinned hash, because it stays true when the
    // vendor releases a patch and does not silently rot into "refuses the
    // real file" the way a stale hash does.
    // ---------------------------------------------------------------------
    private const string PythonFullVersion = "3.12.7";
    private const string PythonExeName = "python-" + PythonFullVersion + "-amd64.exe";
    private const string PythonZipName = "python-" + PythonFullVersion + "-embed-amd64.zip";
    // The same interpreter with the engine's libraries already installed in
    // it, built by installer\tools\prepare-runtime.ps1. When a build carries
    // this, installing Python is one unzip: no pip run, no wheels to unpack,
    // nothing that can reach the network.
    private const string RuntimePythonZipName = "runtime-python.zip";
    private const string GetPipName = "get-pip.py";
    private const string PythonExeName2 = "python.exe";
    private const string PythonUrl =
        "https://www.python.org/ftp/python/" + PythonFullVersion + "/" + PythonExeName;
    private const string PythonPublisher = "Python Software Foundation";

    // ---------------------------------------------------------------------
    // Bundled runtimes
    //
    // installer\tools\fetch-vendor.ps1 downloads these on the build machine
    // and stage.ps1 puts them in the payload, so a customer's machine
    // installs AURION without reaching the network at all. That machine is
    // the worst possible place to be discovering a proxy, an expired root
    // certificate or a blocked vendor domain: nobody can log into it and the
    // only symptom is a desk that does not start.
    //
    // The filenames are a contract with fetch-vendor.ps1. A test keeps them
    // in step. When the folder is absent - a build that skipped the bundle -
    // every one of these falls back to downloading, exactly as before.
    // ---------------------------------------------------------------------

    /// <summary>A file shipped in the payload, or "" when it was not bundled.</summary>
    private static string Bundled(string installDir, string name)
    {
        try
        {
            var path = Path.Combine(installDir, "vendor", name);
            return File.Exists(path) ? path : "";
        }
        catch
        {
            return "";
        }
    }

    /// <summary>
    /// pip's own wheel, from the wheels this build bundled.
    ///
    /// A wheel is a zip, and a zip with a package at its root can be run:
    /// python "pip-24.2-py3-none-any.whl\pip" install ... bootstraps pip
    /// with nothing but the interpreter and the file. It is how pip is
    /// installed on a machine that has no pip and no network, and it is
    /// the only route here that cannot reach for one.
    /// </summary>
    private static string BundledPipWheel(string installDir)
    {
        try
        {
            var dir = Path.Combine(installDir, "vendor", "wheels");
            if (!Directory.Exists(dir)) return "";
            // "pip-*" also matches pipdeptree and pip-tools; the version
            // that follows the dash has to start with a digit.
            foreach (var file in Directory.GetFiles(dir, "pip-*.whl"))
            {
                var name = Path.GetFileName(file);
                if (name.Length > 4 && char.IsDigit(name[4])) return file;
            }
            return "";
        }
        catch
        {
            return "";
        }
    }

    // Node arrives as the official zip, not the MSI, and is unpacked into the
    // installation folder.
    //
    // The MSI is per-machine: it raises a UAC prompt that a trader running a
    // per-user install was never warned about, fails outright on a managed
    // laptop, and - the reason this was rewritten - puts node.exe somewhere
    // only a PATH refresh can find. A zip under the install folder needs no
    // elevation, no PATH, and no administrator; it is found by absolute path
    // and it leaves with the uninstall.
    //
    // A zip carries no Authenticode signature, so it is verified against the
    // SHA-256 published alongside it on nodejs.org over https instead.
    private const string NodeVersion = "v20.17.0";
    private const string NodeZipName = "node-" + NodeVersion + "-win-x64.zip";
    private const string NodeZipUrl = "https://nodejs.org/dist/" + NodeVersion + "/" + NodeZipName;
    private const string NodeSumsUrl = "https://nodejs.org/dist/" + NodeVersion + "/SHASUMS256.txt";

    // Microsoft's evergreen bootstrapper: a tiny stub that fetches the current
    // runtime itself. Deliberately not version-pinned - that is the supported
    // way to install it and the only link Microsoft keeps stable.
    private const string WebViewUrl = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
    private const string WebViewPublisher = "Microsoft Corporation";

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(10) };

    /// <summary>The Python interpreter found by the last inspection.</summary>
    public static string PythonCommand { get; private set; } = "";

    /// <summary>The node.exe found by the last inspection, absolute when known.</summary>
    public static string NodeCommand { get; private set; } = "";

    /// <summary>AURION's own copy of Node, if it has been unpacked.</summary>
    public static string PrivateNode(string installDir) =>
        Path.Combine(installDir, "runtime", "node", "node.exe");

    /// <summary>
    /// AURION's own Python, if it has been installed.
    ///
    /// Private on purpose, and it is the whole answer to "I want to upgrade
    /// the system Python". The engine is pinned to NumPy 1.26.4 because it
    /// is the last official Windows wheel that does not require x86-64-v2,
    /// and that wheel exists only for CPython 3.9 to 3.12. Depending on
    /// whatever Python the machine happens to have meant that upgrading it -
    /// an ordinary, sensible thing to do - silently broke the engine.
    ///
    /// So AURION brings its own, inside its own folder, on PATH for nobody.
    /// The machine's Python can be 3.15, or absent, and neither matters.
    /// </summary>
    public static string PrivatePython(string installDir) =>
        Path.Combine(installDir, "runtime", "python", "python.exe");

    /// <summary>Everything AURION needs, in the order it is shown.</summary>
    public static List<Requirement> Build() => new()
    {
        new Requirement
        {
            Id = "python",
            Title = "Python 3.12",
            Why = "Runs the engine. Installed inside AURION, so upgrading the machine's own Python cannot break it.",
            Source = "python.org (into AURION's folder, no administrator)",
            Size = "25 MB",
        },
        new Requirement
        {
            Id = "pydeps",
            Title = "Engine libraries",
            Why = "FastAPI, NumPy and scikit-learn, from engine\\requirements.txt.",
            Source = "PyPI",
            Size = "90 MB",
        },
        new Requirement
        {
            Id = "node",
            Title = "Node.js 20",
            Why = "Runs the desk's API between the engine and this window.",
            Source = "nodejs.org (unpacked into AURION's own folder, no administrator)",
            Size = "30 MB",
        },
        new Requirement
        {
            Id = "nodedeps",
            Title = "Desk API libraries",
            Why = "The packages backend\\package.json asks for.",
            Source = "npm",
            Size = "15 MB",
        },
        new Requirement
        {
            Id = "webview",
            Title = "WebView2 runtime",
            Why = "Draws the desk inside this window. Windows 11 already has it.",
            Source = "microsoft.com",
            Size = "2 MB",
        },
    };

    // =====================================================================
    // Detection
    // =====================================================================

    /// <summary>
    /// Ask the machine what it already has. Fast, offline, and safe to run on
    /// every launch - the whole point is that a prepared machine never waits.
    /// </summary>
    public static async Task InspectAsync(
        IEnumerable<Requirement> items, string installDir, IProgress<string>? say = null)
    {
        var list = items.ToList();

        // Off the UI thread, all of it.
        //
        // This method is async, but everything it did first was not: three
        // `py -3.1x` probes, a `where python`, a `python --version`, then
        // the same again for Node. On a machine that has none of them every
        // one of those runs to its timeout, and they were running on the
        // thread that paints the window. The setup panel appeared unpainted
        // and Windows marked AURION "not responding" for the best part of a
        // minute before the first line of text arrived.
        var (python, nodeCommand, pythonVersion) = await Task.Run(() =>
        {
            var py = FindPython(installDir);
            var nd = FindNode(installDir);
            return (py, nd, py.Length > 0 ? PythonVersionOf(py) : "");
        });

        PythonCommand = python;
        NodeCommand = nodeCommand;

        foreach (var req in list)
        {
            switch (req.Id)
            {
                case "python":
                    Settle(req, python.Length > 0, pythonVersion,
                        "No supported Python found. The engine needs 3.10, 3.11 or 3.12.");
                    break;

                case "pydeps":
                    if (python.Length == 0)
                    {
                        Settle(req, false, "", "Waiting for Python.");
                        break;
                    }
                    // The slowest check by a wide margin on a first run,
                    // and the only one with nothing to show for itself.
                    var imports = say is null
                        ? await ImportsWorkAsync(python)
                        : await WithHeartbeatResult(
                            "Checking the engine's libraries", say, default,
                            () => ImportsWorkAsync(python));

                    Settle(req, imports, "fastapi, numpy, scikit-learn",
                        "The engine's Python libraries are not installed.");
                    break;

                case "node":
                    var node = await NodeVersionAsync(installDir, nodeCommand);
                    Settle(req, node.Length > 0, node, "Node.js 18 or newer was not found.");
                    break;

                case "nodedeps":
                    var marker = Path.Combine(installDir, "backend", "node_modules", "express");
                    Settle(req, Directory.Exists(marker), "backend\\node_modules",
                        "The desk API's packages have not been installed yet.");
                    break;

                case "webview":
                    var wv = WebViewVersion();
                    Settle(req, wv.Length > 0, wv, "The WebView2 runtime is missing.");
                    break;
            }
        }

        // Hand the launcher absolute paths. start-aurion.cmd runs in a console
        // whose environment was captured before any of this happened, so PATH
        // is the one thing it cannot trust.
        WriteRuntimeEnv(installDir);
    }

    /// <summary>
    /// Record only runtimes that physically belong to this installation.
    ///
    /// data\runtime.env survives launchers and PATH refreshes, so it is not a
    /// harmless discovery cache when it names an arbitrary machine-wide (or
    /// build-tree) interpreter. In particular, an installer started from a
    /// checkout must never teach an installed copy to run
    /// D:\AURION-BUILD\runtime\python\python.exe. The product runtime is
    /// deliberately private and is the only Python path we persist.
    /// </summary>
    public static void WriteRuntimeEnv(string installDir)
    {
        try
        {
            var lines = new List<string>();
            var py = PrivatePython(installDir);
            var node = PrivateNode(installDir);
            if (File.Exists(py)) lines.Add("PYTHON=" + py);
            if (File.Exists(node)) lines.Add("NODE=" + node);

            var dir = Path.Combine(installDir, "data");
            var file = Path.Combine(dir, "runtime.env");
            if (lines.Count == 0)
            {
                // Do not let an old setup keep an external build runtime
                // alive forever. The launchers will provision/search again.
                if (File.Exists(file)) File.Delete(file);
                return;
            }
            Directory.CreateDirectory(dir);
            File.WriteAllLines(file, lines);
        }
        catch
        {
            // A cache that could not be written costs a fresh private-runtime
            // check, nothing more.
        }
    }

    private static void Settle(Requirement req, bool ok, string found, string problem)
    {
        req.State = ok ? ReqState.Present : ReqState.Missing;
        req.Found = ok ? found : "";
        req.Problem = ok ? "" : problem;
    }

    /// <summary>
    /// The interpreter AURION should use: its own first, the machine's only
    /// as a fallback for installations that predate the private runtime.
    /// </summary>
    private static string FindPython(string installDir)
    {
        var mine = PrivatePython(installDir);
        if (File.Exists(mine) && PythonVersionOf(Quoted(mine)).Length > 0) return Quoted(mine);

        // A protected release carries a ready-to-unpack runtime. Do not let a
        // Python inherited from the build machine satisfy this check: that is
        // how an installed copy once recorded D:\AURION-BUILD\runtime\python
        // and launched outside its own product root. Returning no candidate
        // makes the normal setup path unpack its bundled runtime instead.
        if (Bundled(installDir, RuntimePythonZipName).Length > 0) return "";

        // Where python.org records what it installed.
        //
        // A machine had a perfectly good CPython 3.12.7 and AURION could
        // not see it. It was not on PATH, because we install with
        // PrependPath=0 on purpose; `py` could not find it, because we
        // install with Include_launcher=0 on purpose; and bare `python`
        // resolved to the Microsoft Store alias, which is refused. Three
        // deliberate decisions adding up to an interpreter that exists,
        // works, and is invisible.
        //
        // Every python.org installer writes its location here regardless
        // of all three.
        foreach (var version in PythonVersions)
        {
            foreach (var root in new[] { Microsoft.Win32.Registry.CurrentUser,
                                         Microsoft.Win32.Registry.LocalMachine })
            {
                try
                {
                    using var key = root.OpenSubKey(
                        $@"Software\Python\PythonCore\{version}\InstallPath");
                    var dir = key?.GetValue(null) as string;
                    if (string.IsNullOrWhiteSpace(dir)) continue;

                    var candidate = Path.Combine(dir, PythonExeName2);
                    if (File.Exists(candidate) && PythonVersionOf(Quoted(candidate)).Length > 0)
                    {
                        return Quoted(candidate);
                    }
                }
                catch
                {
                    // An unreadable key means "not there", never a crash.
                }
            }
        }

        // py.exe is an app execution alias too on a machine with no Python,
        // and launching it opens the Microsoft Store rather than answering.
        // Each of the three probes below then runs to its timeout for
        // nothing: twelve seconds of a bare machine's first launch spent
        // waiting for a program that was never going to reply.
        if (!IsStoreAlias(WhereIs("py")))
        {
            foreach (var v in PythonVersions)
            {
                if (RunQuiet("py", $"-{v} -c \"import sys\"")) return $"py -{v}";
            }
        }
        // No launcher, or no versioned entry: fall back to whatever `python`
        // is, but only accept it if it is a version the engine supports and
        // is not the Store alias.
        if (!IsStoreAlias(WhereIs("python")))
        {
            var bare = PythonVersionOf("python");
            if (bare.Length > 0 && PythonVersions.Any(v => bare.Contains(" " + v + ".")))
            {
                return "python";
            }
        }
        return "";
    }

    /// <summary>Quote a path so Split() hands it back in one piece.</summary>
    private static string Quoted(string path) => "\"" + path + "\"";

    /// <summary>
    /// Reject the Microsoft Store's Python.
    ///
    /// %LocalAppData%\Microsoft\WindowsApps\python.exe is not an
    /// interpreter, it is an app execution alias, and it behaves like one.
    /// It resolves only inside an interactive session belonging to the user
    /// who installed it, it redirects writes away from site-packages, and
    /// started detached through wscript it exits without producing output
    /// or a log.
    ///
    /// On the machine this was found on, it had been recorded in
    /// runtime.env on a first run and believed ever since: the engine and
    /// the desk wrote nothing whatsoever, and the launcher returned 1 with
    /// nothing to say about why.
    /// </summary>
    /// <summary>What the PATH would actually run for a bare name, or "".</summary>
    private static string WhereIs(string name)
    {
        try
        {
            var p = new Process
            {
                StartInfo = new ProcessStartInfo("where.exe", name)
                {
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    CreateNoWindow = true
                }
            };
            p.Start();
            var first = p.StandardOutput.ReadLine() ?? "";
            p.StandardError.ReadToEnd();
            if (!p.WaitForExit(4000))
            {
                try { p.Kill(entireProcessTree: true); } catch { }
            }
            return first.Trim();
        }
        catch
        {
            return "";
        }
    }

    private static bool IsStoreAlias(string path) =>
        path.Contains("\\WindowsApps\\", StringComparison.OrdinalIgnoreCase);

    private static string PythonVersionOf(string command)
    {
        if (command.Length == 0) return "";
        var (exe, args) = Split(command);
        var text = Capture(exe, (args + " -V").Trim());
        var m = Regex.Match(text, @"Python\s+\d+\.\d+\.\d+");
        return m.Success ? m.Value : "";
    }

    /// <summary>
    /// Can this interpreter import what the engine needs?
    ///
    /// Four minutes, not four seconds. On a machine that has never run the
    /// engine, importing numpy and scikit-learn compiles several thousand
    /// files to bytecode on the way, and on a slow disk that is a minute or
    /// more. It only ever happens once - every later import reads the cache
    /// - but giving up on it is indistinguishable from the libraries not
    /// being installed, and leads straight to reinstalling them.
    /// </summary>
    private static async Task<bool> ImportsWorkAsync(string python, CancellationToken ct = default)
    {
        var (exe, args) = Split(python);
        return await Task.Run(() =>
            RunQuiet(exe, (args + " -c \"import fastapi, numpy, sklearn, cryptography\"").Trim(),
                timeoutMs: 240_000), ct);
    }

    /// <summary>
    /// node.exe, by absolute path wherever possible.
    ///
    /// Order: AURION's own copy, then PATH, then the two places the official
    /// installers use. Asking PATH alone is what left a freshly prepared
    /// machine insisting Node was missing - this process inherited its
    /// environment before Node existed and nothing it did could change that.
    /// </summary>
    private static string FindNode(string installDir)
    {
        var mine = PrivateNode(installDir);
        if (File.Exists(mine)) return mine;

        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            if (dir.Trim().Length == 0) continue;
            try
            {
                var candidate = Path.Combine(dir.Trim(), "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            catch
            {
                // An unparseable PATH entry is not an error, it is just not Node.
            }
        }

        string[] usual =
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs", "nodejs", "node.exe"),
        };
        return usual.FirstOrDefault(File.Exists) ?? "";
    }

    /// <param name="known">
    /// What InspectAsync already resolved, so this does not search for Node
    /// a second time. On a machine that has none, that search is a run of
    /// child processes that each wait out a timeout, and doing it twice in
    /// one pass doubled the slowest part of a first launch for no reason.
    /// </param>
    private static async Task<string> NodeVersionAsync(string installDir, string known = "")
    {
        return await Task.Run(() =>
        {
            var exe = known.Length > 0 ? known : FindNode(installDir);
            if (exe.Length == 0) return "";
            NodeCommand = exe;

            var text = Capture(exe, "--version").Trim();        // "v20.17.0"
            var m = Regex.Match(text, @"^v(\d+)\.");
            if (!m.Success) return "";
            return int.TryParse(m.Groups[1].Value, out var major) && major >= 18
                ? "Node.js " + text.TrimStart('v')
                : "";
        });
    }

    /// <summary>The installed WebView2 runtime version, or "" when absent.</summary>
    private static string WebViewVersion()
    {
        const string clientId = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
        string[] keys =
        {
            @"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\" + clientId,
            @"SOFTWARE\Microsoft\EdgeUpdate\Clients\" + clientId,
        };
        foreach (var root in new[] { Microsoft.Win32.Registry.LocalMachine, Microsoft.Win32.Registry.CurrentUser })
        {
            foreach (var key in keys)
            {
                try
                {
                    using var k = root.OpenSubKey(key);
                    var pv = k?.GetValue("pv") as string;
                    if (!string.IsNullOrWhiteSpace(pv) && pv != "0.0.0.0") return "WebView2 " + pv;
                }
                catch
                {
                    // An unreadable key means "not detected", never a crash.
                }
            }
        }
        return "";
    }

    // =====================================================================
    // Installation
    // =====================================================================

    /// <summary>
    /// Fetch and install everything in <paramref name="missing"/>, in order.
    ///
    /// Order matters: Python before its libraries, Node before its packages.
    /// Build() already lists them that way and the caller preserves it.
    /// </summary>
    public static async Task InstallAsync(
        IEnumerable<Requirement> missing,
        string installDir,
        IProgress<string> say,
        CancellationToken ct)
    {
        var work = Path.Combine(Path.GetTempPath(), "AURION-setup");
        Directory.CreateDirectory(work);

        // Everything said on screen is also written down. A first run that
        // fails on somebody else's machine is unsupportable otherwise: the
        // one line still on screen is never the line that mattered.
        var log = Path.Combine(installDir, "data", "logs", "setup.log");
        using var recorder = new Recorder(say, log);
        recorder.Report($"--- setup started, {missing.Count()} item(s) missing ---");
        say = recorder;

        foreach (var req in missing)
        {
            ct.ThrowIfCancellationRequested();
            req.State = ReqState.Installing;
            try
            {
                switch (req.Id)
                {
                    case "python": await InstallPythonAsync(work, installDir, say, ct); break;
                    case "pydeps": await InstallPythonLibsAsync(installDir, say, ct); break;
                    case "node": await InstallNodeAsync(work, installDir, say, ct); break;
                    case "nodedeps": await InstallNodeLibsAsync(installDir, say, ct); break;
                    case "webview": await InstallWebViewAsync(work, installDir, say, ct); break;
                }
                req.State = ReqState.Installed;
                req.Problem = "";
            }
            catch (OperationCanceledException)
            {
                req.State = ReqState.Missing;
                throw;
            }
            catch (Exception ex)
            {
                req.State = ReqState.Failed;
                req.Problem = ex.Message;
                recorder.Log($"{req.Id}: FAILED - {ex}");
            }
        }

        recorder.Log("--- setup finished ---");
        try { Directory.Delete(work, recursive: true); } catch { /* temp files */ }
    }

    private static async Task InstallPythonAsync(string work, string installDir, IProgress<string> say, CancellationToken ct)
    {
        // The runtime this build ships, libraries and all.
        //
        // Everything below this point - python.org's Burn bundle, the retries
        // around the Windows Installer mutex, /passive when /quiet fails, the
        // unpack fallback, the pip bootstrap - exists because installing a
        // Python from an installer is a thing that can go wrong on a machine
        // we cannot see. A zip cannot. This is the branch that makes all of
        // that dead code, and it is the branch a release build takes.
        if (Bundled(installDir, RuntimePythonZipName).Length > 0)
        {
            say.Report("Unpacking the Python that ships with AURION…");
            await UnpackPythonAsync(installDir, say, ct);
            return;
        }

        var file = Bundled(installDir, PythonExeName);
        if (file.Length > 0)
        {
            say.Report("Using the Python that ships with AURION…");
            // Still verified. It came out of our own MSI, but the check costs
            // nothing and a bundle is only as good as the thing that made it.
            if (!SignedBy(file, PythonPublisher))
            {
                throw new InvalidOperationException(
                    "The bundled Python installer is not signed by " + PythonPublisher + ".");
            }
        }
        else
        {
            file = await DownloadAsync(PythonUrl, Path.Combine(work, "python-setup.exe"),
                PythonPublisher, "Python", say, ct);
        }

        var target = Path.Combine(installDir, "runtime", "python");

        // Everything here is "ours, and only ours".
        //
        // TargetDir puts the interpreter inside the installation, so the
        // engine's pinned NumPy cannot be broken by someone upgrading the
        // machine's Python - which is an ordinary thing to do and used to
        // be fatal. PrependPath=0 and AssociateFiles=0 because a trading
        // desk has no business owning the PATH or the .py extension.
        // Include_launcher=0 so py.exe in C:\Windows is left exactly as it
        // was found. No elevation is needed for any of it.
        var options =
            "InstallAllUsers=0 TargetDir=\"" + target + "\" " +
            "PrependPath=0 AssociateFiles=0 Shortcuts=0 " +
            "Include_launcher=0 InstallLauncherAllUsers=0 " +
            "Include_pip=1 Include_test=0 Include_doc=0 Include_tcltk=0";

        // /log, always.
        //
        // python.org's installer is a Burn bundle: with /quiet it prints
        // nothing, writes nothing to stdout and reports failure as a bare
        // exit code. The first time it refused to install there was
        // literally nothing to look at - the row went red, Node installed
        // happily afterwards, and the only visible fact was that Python
        // had not appeared. /log is the one way to find out why.
        var installLog = Path.Combine(installDir, "data", "logs", "python-install.log");
        Directory.CreateDirectory(Path.GetDirectoryName(installLog)!);

        // Wait for Windows Installer to be free before starting.
        //
        // This is almost certainly why Python failed where Node did not.
        // Node is a zip - unpacking it answers to nobody. Python is an MSI
        // bundle, and Windows permits exactly one installation at a time
        // across the whole machine. AURION is very often launched from its
        // own MSI's finish page, while that MSI is still finalising, so
        // the Python bundle asks for the installer mutex, cannot have it,
        // and exits 1618 immediately: no download, no progress, no
        // message. The row goes red and Node installs happily afterwards,
        // which is exactly the shape of the report.
        await WaitForWindowsInstaller(say, ct);

        Exception? quiet = null;
        for (var attempt = 1; attempt <= 3; attempt++)
        {
            try
            {
                say.Report(attempt == 1
                    ? "Installing Python into AURION's own folder…"
                    : $"Windows was busy with another installation. Trying again ({attempt} of 3)…");
                await WithHeartbeat("Installing Python into AURION's own folder", say, ct, () =>
                    RunAsync(file, $"/quiet /log \"{installLog}\" {options}", elevate: false, ct));
                quiet = null;
                break;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                quiet = ex;

                // 1618 is "another installation is in progress" and is the
                // one failure that is worth simply waiting out.
                if (!ex.Message.Contains("code 1618") || attempt == 3) break;
                await Task.Delay(TimeSpan.FromSeconds(15), ct);
            }
        }

        if (quiet is not null)
        {
            // Try again where it can speak.
            //
            // /passive shows the installer's own progress bar and, more
            // importantly, lets it put a UAC prompt on screen. /quiet
            // cannot: a bundle that decides it needs elevation simply
            // fails, and it fails with a number. This asks no questions
            // that /quiet would not have asked - it is the same unattended
            // install with a window.
            say.Report("The silent install did not work. Trying again visibly…");
            try
            {
                await WithHeartbeat("Installing Python", say, ct, () =>
                    RunAsync(file, $"/passive /log \"{installLog}\" {options}", elevate: false, ct));
            }
            catch (Exception visible) when (visible is not OperationCanceledException)
            {
                // Neither mode of the MSI bundle would run. Unpack a Python
                // instead - no Windows Installer, no mutex, no elevation,
                // nothing to race. Exactly how Node is installed, which is
                // the one runtime that has never failed to install here.
                say.Report("The Python installer will not run on this machine. "
                           + "Unpacking a copy instead…");
                try
                {
                    await UnpackPythonAsync(installDir, say, ct);
                    return;
                }
                catch (Exception unpack) when (unpack is not OperationCanceledException)
                {
                    throw new InvalidOperationException(
                        "Python could not be installed. " + Explain(quiet!.Message) +
                        Environment.NewLine + Environment.NewLine +
                        "Unpacking a copy did not work either: " + unpack.Message +
                        Environment.NewLine + Environment.NewLine +
                        "What the installer logged:" + Environment.NewLine +
                        Decisive(installLog) +
                        Environment.NewLine +
                        "    (full log: " + installLog + ")", visible);
                }
            }
        }

        var mine = PrivatePython(installDir);
        if (File.Exists(mine))
        {
            PythonCommand = Quoted(mine);
            WriteRuntimeEnv(installDir);
            say.Report("Python is ready, inside AURION.");
            return;
        }

        // Succeeded, installed nothing.
        //
        // This is the real behaviour that cost several builds to find, and
        // it looks like success from every angle. If this user already has
        // CPython 3.12.7 - which they will, if an earlier AURION installed
        // it before the private runtime existed - the bundle detects its
        // own packages as Present, switches to Modify, plans "execute:
        // None" for all fifty-two of them, ignores TargetDir completely,
        // and exits 0:
        //
        //     Detected package: core_JustForMe, state: Present
        //     Plan begin, 52 packages, action: Modify
        //     Apply complete, result: 0x0
        //
        // So an exit code of zero is not the question. Whether python.exe
        // is now in runtime\python is the question, and it is not.
        RefreshPath();

        // The one it already has, if the registry knows where it is.
        PythonCommand = FindPython(installDir);
        if (PythonCommand.Length > 0)
        {
            say.Report("Python is already installed on this machine. Using it.");
            WriteRuntimeEnv(installDir);
            return;
        }

        // Nothing usable anywhere. Unpack our own, which cannot be
        // declined on the grounds of already being there.
        say.Report("The installer had nothing to do and left no Python behind. "
                   + "Unpacking a copy instead…");
        await UnpackPythonAsync(installDir, say, ct);
    }

    /// <summary>
    /// Install Python by unpacking it, the way Node is installed.
    ///
    /// python.org's embeddable build is a zip of files. No Windows
    /// Installer, so nothing to queue behind and no machine-wide mutex to
    /// lose a race to; no elevation; no registry; nothing that can refuse.
    /// It is the same interpreter, built without the installer, the
    /// launcher, tkinter, the test suite and the documentation.
    ///
    /// Two things have to be done by hand that the full installer does for
    /// you. The ._pth file ships with "import site" commented out, which
    /// leaves site-packages disabled and makes pip useless; and there is no
    /// pip at all, which is what the bundled get-pip.py is for - it carries
    /// its own copy inside it and needs no network.
    /// </summary>
    private static async Task UnpackPythonAsync(string installDir, IProgress<string> say, CancellationToken ct)
    {
        // The prepared runtime first: same interpreter, with the engine's
        // libraries already installed into it, so the pip step at the end of
        // this method finds pip present and has nothing to do.
        var zip = Bundled(installDir, RuntimePythonZipName);
        if (zip.Length > 0)
        {
            say.Report("Using the Python that ships with AURION, libraries included…");
        }
        else
        {
            zip = Bundled(installDir, PythonZipName);
        }
        if (zip.Length == 0)
        {
            throw new FileNotFoundException(
                "This build does not carry " + RuntimePythonZipName + " or " + PythonZipName +
                ", so there is nothing to unpack.");
        }

        var target = Path.Combine(installDir, "runtime", "python");

        await WithHeartbeat("Unpacking Python", say, ct, () => Task.Run(() =>
        {
            if (Directory.Exists(target)) Directory.Delete(target, recursive: true);
            Directory.CreateDirectory(target);
            System.IO.Compression.ZipFile.ExtractToDirectory(zip, target);

            // Turn site-packages back on. Without this pip installs into a
            // directory the interpreter will not look in, and every import
            // the engine needs fails with the libraries sitting right there.
            foreach (var pth in Directory.GetFiles(target, "python*._pth"))
            {
                var lines = File.ReadAllLines(pth)
                    .Select(l => l.Trim() == "#import site" ? "import site" : l)
                    .ToList();
                if (!lines.Any(l => l.Trim() == "import site")) lines.Add("import site");
                if (!lines.Any(l => l.Trim() == "Lib\\site-packages")) lines.Add("Lib\\site-packages");
                File.WriteAllLines(pth, lines);
            }
            Directory.CreateDirectory(Path.Combine(target, "Lib", "site-packages"));
        }, ct));

        var exe = PrivatePython(installDir);
        if (!File.Exists(exe))
        {
            throw new InvalidOperationException("Python unpacked but python.exe is not in " + target + ".");
        }

        // The embeddable build has no pip, and this is the first place on a
        // bare machine that needs one.
        //
        // It used to run get-pip.py here with its defaults, which is how a
        // customer with a working internet connection got a network error:
        // get-pip.py carries pip, but unless told otherwise it also fetches
        // setuptools and wheel from PyPI, and an unreachable index took the
        // whole unpack down before a single bundled wheel was tried.
        //
        // EnsurePipAsync is the one routine that knows every way to get a
        // pip without a network - the bundled pip wheel first, get-pip with
        // the offline flags after it - and having two places that bootstrap
        // pip differently is what let this survive in one of them.
        //
        // The prepared runtime already has pip, and EnsurePipAsync asks
        // before it does anything, so this costs nothing when it is there.
        await EnsurePipAsync(exe, "", installDir, say, ct);

        PythonCommand = Quoted(exe);
        WriteRuntimeEnv(installDir);
        say.Report("Python is ready, inside AURION.");
    }

    /// <summary>
    /// The lines of a Burn log that say what went wrong.
    ///
    /// python.org's installer writes thousands of lines and the useful one
    /// is rarely the last. Quoting the tail produced four lines about
    /// cleaning up temporary files. This pulls the ones that name a
    /// failure, which is what somebody reading an error box needs.
    /// </summary>
    private static string Decisive(string path)
    {
        try
        {
            if (!File.Exists(path)) return "    (the installer wrote no log at all)";

            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var reader = new StreamReader(stream);

            var interesting = reader.ReadToEnd()
                .Split('\n')
                .Select(l => l.TrimEnd('\r').Trim())
                .Where(l => l.Length > 0)
                .Where(l => l.Contains("Error", StringComparison.OrdinalIgnoreCase)
                            || l.Contains("Failed", StringComparison.OrdinalIgnoreCase)
                            || l.Contains("Exit code", StringComparison.OrdinalIgnoreCase)
                            || l.Contains("cannot", StringComparison.OrdinalIgnoreCase)
                            || l.Contains("Detected related", StringComparison.OrdinalIgnoreCase))
                .Distinct()
                .TakeLast(6)
                .Select(l => "    " + (l.Length > 160 ? l[..160] + "…" : l))
                .ToList();

            return interesting.Count > 0
                ? string.Join(Environment.NewLine, interesting)
                : "    (nothing in the log names a failure)";
        }
        catch
        {
            return "    (the log could not be read)";
        }
    }

    /// <summary>
    /// Block until no other MSI installation is running, or two minutes.
    ///
    /// Windows serialises installations with a machine-wide mutex called
    /// _MSIExecute. Asking for it politely first turns the most likely
    /// failure of a first run - AURION started from its own installer's
    /// finish page, racing the installer that started it - into a short,
    /// explained wait.
    /// </summary>
    private static async Task WaitForWindowsInstaller(IProgress<string> say, CancellationToken ct)
    {
        var told = false;
        for (var i = 0; i < 60; i++)
        {
            ct.ThrowIfCancellationRequested();

            bool busy;
            try
            {
                // Opening it is enough to know. It is never held here: the
                // handle is released immediately, and failing to open it
                // means somebody else has it.
                using var mutex = System.Threading.Mutex.OpenExisting("Global\\_MSIExecute");
                busy = !mutex.WaitOne(0);
                if (!busy) mutex.ReleaseMutex();
            }
            catch (System.Threading.WaitHandleCannotBeOpenedException)
            {
                busy = false;      // Nothing is installing. The usual case.
            }
            catch
            {
                busy = false;      // Not worth failing a setup over.
            }

            if (!busy) return;

            if (!told)
            {
                say.Report("Waiting for Windows to finish another installation…");
                told = true;
            }
            await Task.Delay(2000, ct);
        }
    }

    /// <summary>
    /// Turn an installer exit code into something worth reading.
    ///
    /// These are the ones that actually come back from python.org's
    /// bundle, and every one of them means something a person could act
    /// on - which "finished with code 1603" does not.
    /// </summary>
    private static string Explain(string message)
    {
        var codes = new (string Code, string Means)[]
        {
            ("1602", "The installation was cancelled - usually a declined administrator prompt."),
            ("1603", "The installer hit a fatal error. The usual causes are antivirus holding a file, or a half-removed Python already on the machine."),
            ("1618", "Another installation is already running. Windows allows only one at a time."),
            ("1638", "This version of Python is already installed. It may need removing from Settings first."),
            ("5",    "Access was denied writing to the installation folder."),
            ("1",    "The installer rejected its options."),
        };

        foreach (var (code, means) in codes)
        {
            if (message.Contains("code " + code)) return means;
        }
        return message;
    }

    /// <summary>
    /// Install the engine's Python libraries, and say what happened.
    ///
    /// Reported from a bare machine: "pydeps" missing, four times in a row,
    /// on an installation whose Python was present and working. The window
    /// said the libraries could not be installed; the log said
    /// "python.exe finished with code 1"; pip's own output - the only
    /// thing that knows WHY - went through a relay that drops every line
    /// inside 400 ms of the last one and cuts what survives at 120
    /// characters. pip's failures arrive as a burst, so the lines that
    /// mattered were exactly the ones thrown away, and the setup log
    /// promised an account it did not contain.
    ///
    /// Four things changed:
    ///
    ///   * Every attempt is written to data\logs\setup.log in full, with
    ///     its command line and its exit code, through the handle the
    ///     Recorder already holds open. The screen still gets the
    ///     throttled tail; the file gets all of it.
    ///   * The failure is named. "Cannot reach the package index" and
    ///     "no wheel for this Python" are different problems with
    ///     different answers, and a code of 1 distinguishes neither.
    ///   * A retry escalates instead of repeating: the copies bundled
    ///     with AURION, then PyPI, then a mirror if one is configured.
    ///     A bundle that is incomplete no longer ends the attempt - it
    ///     used to throw before the network was ever tried.
    ///   * Success is proved by importing, not by pip's exit code. pip
    ///     can install perfectly into a directory this interpreter has
    ///     been told not to read, which is its own failure and needs its
    ///     own sentence.
    /// </summary>
    private static async Task InstallPythonLibsAsync(string installDir, IProgress<string> say, CancellationToken ct)
    {
        // Off the UI thread, like every other probe: FindPython runs a
        // series of child processes and waits for each one.
        if (PythonCommand.Length == 0) PythonCommand = await Task.Run(() => FindPython(installDir), ct);
        if (PythonCommand.Length == 0) throw new InvalidOperationException("Python is not available yet.");

        var requirements = Path.Combine(installDir, "engine", "requirements.txt");
        if (!File.Exists(requirements))
        {
            throw new FileNotFoundException("engine\\requirements.txt is missing from the installation.");
        }

        // An installation whose runtime was unpacked by an older build can
        // have an ._pth that never had site-packages switched on. pip then
        // succeeds, the files land in Lib\site-packages, and the
        // interpreter refuses to look there - which presents as libraries
        // that will not install no matter how many times you ask.
        RepairPrivatePythonPath(installDir, say);

        var (exe, args) = Split(PythonCommand);
        LogOnly(say, "== installing the engine's libraries with " + PythonCommand);

        // pip first, because everything below is pip. A machine can have a
        // working interpreter and no pip at all - the embeddable build
        // ships without one - and then every install below fails with "No
        // module named pip" and exit code 1.
        await EnsurePipAsync(exe, args, installDir, say, ct);

        // The prepared runtime arrives with the libraries already inside it,
        // which makes the whole of the rest of this method a no-op. Asking
        // first is the difference between a first install that unzips and
        // one that unzips and then watches pip confirm thirteen packages it
        // just arrived with.
        if (await ImportsWorkAsync(PythonCommand, ct))
        {
            say.Report("The engine's libraries are already in the runtime that ships with AURION.");
            return;
        }

        // Wheels bundled by fetch-vendor.ps1 mean no PyPI, no proxy, no
        // ninety-megabyte download on somebody else's laptop.
        var wheels = Path.Combine(installDir, "vendor", "wheels");
        var offline = Directory.Exists(wheels) && Directory.GetFiles(wheels, "*.whl").Length > 0;
        var mirror = ConfiguredIndexUrl(installDir);

        var attempts = new List<(string Label, string Args)>();
        if (offline)
        {
            // --only-binary here as well as on the PyPI attempts below.
            // fetch-vendor.ps1 collects this folder with --only-binary, so
            // it should hold nothing but wheels - but it sits inside the
            // install directory, and an sdist that appeared in it would
            // otherwise run its setup.py during a first-run repair.
            attempts.Add(("the copies that ship with AURION",
                $" -m pip install --no-index --find-links \"{wheels}\" -r \"{requirements}\" --only-binary=:all:"));
        }
        // --only-binary, because a machine with no compiler cannot do
        // anything with the source archive PyPI offers when a wheel is
        // missing except spend four minutes failing to build it.
        attempts.Add(("PyPI",
            $" -m pip install -r \"{requirements}\" --only-binary=:all: --retries 2 --timeout 30"));
        if (mirror.Length > 0)
        {
            // Somebody whose network cannot reach PyPI can name a mirror
            // that it can, rather than being told to install the product
            // on a different machine.
            attempts.Add(("the mirror this machine is pointed at",
                $" -m pip install -r \"{requirements}\" --only-binary=:all: --retries 2 --timeout 30" +
                $" --index-url \"{mirror}\" --trusted-host \"{HostOf(mirror)}\""));
        }

        var reasons = new List<string>();
        for (var i = 0; i < attempts.Count; i += 1)
        {
            var (label, tail) = attempts[i];
            ct.ThrowIfCancellationRequested();
            say.Report($"Installing the engine's libraries from {label}…");

            var (code, output) = await RunCapturedAsync(exe,
                (args + tail + " --no-input --disable-pip-version-check").Trim(), ct, say);
            LogOnly(say, $"-- attempt {i + 1}/{attempts.Count}: {label} -> exit {code}", output);

            if (code == 0)
            {
                say.Report("Checking that the engine can import them…");
                if (await ImportsWorkAsync(PythonCommand, ct))
                {
                    say.Report("The engine's libraries are installed.");
                    return;
                }
                // pip succeeded and the imports still fail: the packages
                // are somewhere this interpreter does not look. Worth
                // saying plainly, because reinstalling cannot fix it.
                var where = await SitePathAsync(exe, args, ct);
                LogOnly(say, "pip reported success but the imports still fail. sys.path:", where);
                reasons.Add($"{label}: installed, but this Python cannot import them");
                continue;
            }

            var reason = ExplainPipFailure(output, label, offline);
            say.Report(reason);
            reasons.Add(reason);
        }

        // What the row says is what the trader has to act on, and
        // "python.exe finished with code 1" is not something a person can
        // act on.
        throw new InvalidOperationException(
            string.Join("  ", reasons) +
            Environment.NewLine + Environment.NewLine +
            "If this machine cannot reach pypi.org, point it at an index it can reach" +
            Environment.NewLine +
            "(set AURION_PIP_INDEX_URL), or put the wheels from a build machine into" +
            Environment.NewLine +
            Path.Combine(installDir, "vendor", "wheels") + " and try again." +
            Environment.NewLine + Environment.NewLine +
            "What pip said, line by line, is in data\\logs\\setup.log.");
    }

    /// <summary>
    /// Switch site-packages back on in an existing private runtime.
    ///
    /// Same edit UnpackPythonAsync makes, applied to a runtime that is
    /// already on disk. An installation upgraded from a build that did not
    /// make it would otherwise be permanently unable to import anything
    /// pip installs, and nothing about the symptom points at a text file.
    /// </summary>
    private static void RepairPrivatePythonPath(string installDir, IProgress<string> say)
    {
        try
        {
            var target = Path.Combine(installDir, "runtime", "python");
            if (!Directory.Exists(target)) return;

            foreach (var pth in Directory.GetFiles(target, "python*._pth"))
            {
                var lines = File.ReadAllLines(pth).ToList();
                var before = string.Join("\n", lines);
                lines = lines.Select(l => l.Trim() == "#import site" ? "import site" : l).ToList();
                if (!lines.Any(l => l.Trim() == "import site")) lines.Add("import site");
                if (!lines.Any(l => l.Trim() == "Lib\\site-packages")) lines.Add("Lib\\site-packages");
                if (string.Join("\n", lines) == before) continue;

                File.WriteAllLines(pth, lines);
                say.Report("Repaired " + Path.GetFileName(pth) + " so Python can see its own packages.");
                LogOnly(say, "repaired " + pth);
            }
            Directory.CreateDirectory(Path.Combine(target, "Lib", "site-packages"));
        }
        catch (Exception ex)
        {
            // A read-only runtime is a different problem, and pip will
            // report it in terms the reader can act on.
            LogOnly(say, "could not repair the runtime's ._pth: " + ex.Message);
        }
    }

    /// <summary>
    /// A package index this machine can actually reach, if one was named.
    ///
    /// AURION_PIP_INDEX_URL, or config\aurion.json:
    /// { "setup": { "pip_index_url": "https://..." } }. The environment
    /// variable is for the person standing at the machine; the config file
    /// is for an owner provisioning several of them. Deliberately not a
    /// default - shipping somebody else's mirror as the standard source of
    /// the engine's libraries is a supply-chain decision, not a fallback.
    /// </summary>
    private static string ConfiguredIndexUrl(string installDir)
    {
        foreach (var name in new[] { "AURION_PIP_INDEX_URL", "AURION_PIP_INDEX" })
        {
            var fromEnv = (Environment.GetEnvironmentVariable(name) ?? "").Trim();
            if (IsHttpUrl(fromEnv)) return fromEnv;
        }

        try
        {
            var cfg = Path.Combine(installDir, "config", "aurion.json");
            if (!File.Exists(cfg)) return "";
            using var doc = System.Text.Json.JsonDocument.Parse(File.ReadAllText(cfg));
            if (doc.RootElement.TryGetProperty("setup", out var setup)
                && setup.ValueKind == System.Text.Json.JsonValueKind.Object
                && setup.TryGetProperty("pip_index_url", out var url)
                && url.ValueKind == System.Text.Json.JsonValueKind.String)
            {
                var value = (url.GetString() ?? "").Trim();
                if (IsHttpUrl(value)) return value;
            }
        }
        catch
        {
            // A malformed config must not stop an installation.
        }
        return "";
    }

    private static bool IsHttpUrl(string value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var u) && (u.Scheme == "https" || u.Scheme == "http");

    private static string HostOf(string url)
    {
        try { return new Uri(url).Host; } catch { return ""; }
    }

    /// <summary>
    /// Turn pip's output into the sentence the reader needs.
    ///
    /// These are the endings a bare machine actually meets. Anything else
    /// keeps pip's own last meaningful line, which is still a great deal
    /// better than an exit code.
    /// </summary>
    private static string ExplainPipFailure(string output, string label, bool offline)
    {
        var text = output ?? "";
        if (Regex.IsMatch(text, @"(?i)(failed to establish a new connection|network is unreachable|temporary failure in name resolution|connection (reset|refused|timed out)|read timed out|retries exceeded|proxyerror|tunnel connection failed)"))
        {
            return $"Could not reach {label}: this machine's network refused the connection. " +
                   (offline ? "" : "If it has no internet access, install a build that carries the libraries, " +
                                   "or name a reachable mirror in config\\aurion.json as setup.pip_index_url.");
        }
        if (Regex.IsMatch(text, @"(?i)(certificate verify failed|ssl: |sslerror)"))
        {
            return $"Could not verify the secure connection to {label}. A proxy or antivirus is replacing the certificate.";
        }
        if (Regex.IsMatch(text, @"(?i)no matching distribution found|could not find a version"))
        {
            var what = Regex.Match(text, @"(?i)no matching distribution found for (\S+)").Groups[1].Value;
            return $"{label} has no build of {(what.Length > 0 ? what : "one of the libraries")} for this Python. " +
                   "The engine needs CPython 3.10, 3.11 or 3.12 on 64-bit Windows.";
        }
        if (Regex.IsMatch(text, @"(?i)microsoft visual c\+\+ .* is required|error: command .*cl\.exe|metadata-generation-failed|building wheel for"))
        {
            return $"{label} offered source code instead of a ready-made build, and this machine has no compiler.";
        }
        if (Regex.IsMatch(text, @"(?i)(access is denied|permission denied|winerror 5|errno 13)"))
        {
            return "Windows refused to write the libraries into AURION's folder. " +
                   "Close anything using AURION, then try again.";
        }
        if (Regex.IsMatch(text, @"(?i)no space left|errno 28|there is not enough space"))
        {
            return "There is not enough free disk space for the engine's libraries (they need about 400 MB).";
        }

        var last = (text.Split('\n')
            .Select(l => l.Trim())
            .LastOrDefault(l => l.StartsWith("ERROR", StringComparison.OrdinalIgnoreCase)) ?? "").Trim();
        return last.Length > 0
            ? $"{label}: {(last.Length > 200 ? last[..200] + "…" : last)}"
            : $"{label} did not finish. See data\\logs\\setup.log.";
    }

    /// <summary>Where this interpreter looks for packages - for the log, when nothing else explains it.</summary>
    private static async Task<string> SitePathAsync(string exe, string args, CancellationToken ct)
    {
        var (_, output) = await RunCapturedAsync(exe,
            (args + " -c \"import sys,site;print('\\n'.join(sys.path));print(site.getsitepackages())\"").Trim(), ct, null);
        return output;
    }

    /// <summary>
    /// Into the setup log, without putting it on the panel.
    ///
    /// Everything setup says already goes through a Recorder that holds
    /// data\logs\setup.log open for the session; opening the same file
    /// again from here would hit a sharing violation and lose the lines
    /// silently. pip's output is exactly what a support conversation
    /// needs and exactly what nobody wants scrolling across a setup
    /// screen, so it goes to the file and no further.
    /// </summary>
    private static void LogOnly(IProgress<string> say, string line, string? body = null)
    {
        if (say is not Recorder recorder) return;
        recorder.Log(line);
        if (!string.IsNullOrWhiteSpace(body)) recorder.Log(body!.TrimEnd());
    }

    /// <summary>
    /// Make sure this interpreter has a working pip.
    ///
    /// The embeddable Python ships without one - get-pip.py is what puts it
    /// there - and an interpreter in that state answers every install above
    /// with "No module named pip" and exit code 1, which reads like a broken
    /// installation and says nothing about what to do next. It is also the
    /// state an interrupted first run leaves behind: Python unpacked, the
    /// libraries never installed, and the next launch unable to finish the
    /// job because the thing that would finish it is missing.
    /// </summary>
    private static async Task EnsurePipAsync(
        string exe, string args, string installDir, IProgress<string> say, CancellationToken ct)
    {
        if (PipWorks(exe, args)) return;

        say.Report("pip is missing from the engine's Python. Setting it up…");

        // ensurepip is part of the standard library and needs nothing from
        // the network: the one repair that works on a machine with none.
        try
        {
            await RunAsync(exe, (args + " -m ensurepip --upgrade --default-pip").Trim(),
                elevate: false, ct, null, say);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception)
        {
            // The embeddable build carries no ensurepip. get-pip.py is next.
        }

        if (PipWorks(exe, args))
        {
            say.Report("pip is ready.");
            return;
        }

        // pip's own wheel, before get-pip.py, because this step must not be
        // able to reach the network and get-pip.py can.
        //
        // Reported from a bare machine whose internet was working: "could
        // not install the prerequisites", a network error, and thirty
        // perfectly good wheels sitting unused in vendor\wheels. The
        // embeddable build has no pip and no ensurepip, so setup fell
        // through to get-pip.py - which by default does not only install
        // pip, it also fetches setuptools and wheel from PyPI. One
        // unreachable index, and the offline install below was never
        // attempted at all. The customer saw a network error from a step
        // that was never supposed to need a network.
        //
        // prepare-runtime.ps1 has passed --no-setuptools --no-wheel for
        // exactly this reason since it was written. This path did not.
        var pipWheel = BundledPipWheel(installDir);
        if (pipWheel.Length > 0)
        {
            say.Report("Setting up pip from the copy that ships with AURION…");
            var wheelDir = Path.GetDirectoryName(pipWheel) ?? "";
            try
            {
                // The wheel is both the thing being run and the thing being
                // installed, and --no-index makes needing PyPI an error
                // rather than a silent download.
                var (code, output) = await RunCapturedAsync(exe,
                    (args + $" \"{Path.Combine(pipWheel, "pip")}\" install" +
                     $" --no-index --find-links \"{wheelDir}\" \"{pipWheel}\"" +
                     " --no-warn-script-location --no-input --disable-pip-version-check").Trim(), ct, say);
                LogOnly(say, $"-- pip from the bundled wheel -> exit {code}", output);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception ex)
            {
                LogOnly(say, "-- pip from the bundled wheel could not be run: " + ex.Message);
            }

            if (PipWorks(exe, args))
            {
                say.Report("pip is ready.");
                return;
            }
        }

        var getPip = Bundled(installDir, GetPipName);
        if (getPip.Length == 0)
        {
            // The address pip's own installation guide names, over https, for
            // the one build that has no other way to obtain pip. A build that
            // bundled the file - which is every release build, see
            // fetch-vendor.ps1 - never reaches this.
            // This downloads a Python script and then executes it on the
            // customer's machine. The only check it ever had was a length
            // test, which rejects an error page and nothing else: any file
            // over 100 kB was run as-is.
            //
            // It cannot be fixed the way the Node zip and the installers are.
            // bootstrap.pypa.io publishes no checksum file for get-pip.py and
            // the script is rolling - it changes without a version bump - so
            // there is nothing stable to pin and nothing signed to verify.
            //
            // What makes that acceptable is that no release build reaches
            // here: fetch-vendor.ps1 bundles get-pip.py, and the bundled copy
            // is taken above. Only a build made without the vendor step has
            // an empty Bundled() result. So rather than keep an unverifiable
            // remote-execute on a path customers can hit, it now requires the
            // person doing the build to ask for it explicitly. A customer who
            // somehow lands here gets the repair instruction instead, which is
            // the correct answer for them anyway.
            var allowUnverified =
                string.Equals(
                    Environment.GetEnvironmentVariable("AURION_ALLOW_UNVERIFIED_GETPIP"),
                    "1", StringComparison.Ordinal);
            if (!allowUnverified)
            {
                throw new InvalidOperationException(
                    "This build does not bundle get-pip.py, and get-pip.py cannot be " +
                    "verified after download - bootstrap.pypa.io publishes no checksum " +
                    "or signature for it. Downloading and running it unchecked is not " +
                    "done on a customer's machine. Repair AURION from Settings > Apps to " +
                    "restore the runtime it ships with. To bootstrap pip anyway on a " +
                    "development machine, set AURION_ALLOW_UNVERIFIED_GETPIP=1.");
            }

            getPip = Path.Combine(Path.GetTempPath(), "AURION-setup", GetPipName);
            Directory.CreateDirectory(Path.GetDirectoryName(getPip)!);
            say.Report("Downloading get-pip.py from bootstrap.pypa.io (UNVERIFIED - opt-in)…");
            var bytes = await Http.GetByteArrayAsync("https://bootstrap.pypa.io/get-pip.py", ct);
            if (bytes.Length < 100_000)
            {
                throw new InvalidOperationException(
                    "The get-pip.py download was too small to be real (" + bytes.Length + " bytes).");
            }
            await File.WriteAllBytesAsync(getPip, bytes, ct);
        }

        // --no-setuptools --no-wheel first. Without them get-pip.py installs
        // two packages nothing here asks for, from an index this machine may
        // not be able to reach, and takes the whole setup down with it. They
        // are get-pip's own options and have been for years; the plain call
        // stays as a second attempt in case a future get-pip.py drops them.
        foreach (var tail in new[]
                 {
                     " --no-setuptools --no-wheel --no-warn-script-location --no-input",
                     " --no-warn-script-location --no-input",
                 })
        {
            var (code, output) = await RunCapturedAsync(exe, (args + $" \"{getPip}\"" + tail).Trim(), ct, say);
            LogOnly(say, $"-- get-pip.py{tail} -> exit {code}", output);
            if (PipWorks(exe, args))
            {
                say.Report("pip is ready.");
                return;
            }
        }

        throw new InvalidOperationException(
            "pip could not be set up in " + exe + ", so the engine's libraries cannot be installed. " +
            "Repair AURION from Settings > Apps, which puts back the runtime it ships with. " +
            "What each attempt said is in data\\logs\\setup.log.");
    }

    /// <summary>Does this interpreter answer "-m pip --version"?</summary>
    private static bool PipWorks(string exe, string args) =>
        RunQuiet(exe, (args + " -m pip --version").Trim(), timeoutMs: 60_000);

    /// <summary>
    /// Unpack Node into the installation folder. No installer, no elevation.
    ///
    /// Nothing outside AURION's own directory is touched, so there is no UAC
    /// prompt to decline, no PATH to go stale, and nothing left behind when
    /// AURION is uninstalled.
    /// </summary>
    private static async Task InstallNodeAsync(string work, string installDir, IProgress<string> say, CancellationToken ct)
    {
        var zip = Bundled(installDir, NodeZipName);
        if (zip.Length > 0)
        {
            say.Report("Using the Node.js that ships with AURION…");
            // fetch-vendor.ps1 bundles nodejs.org's checksum list next to the
            // zip precisely so this can still be checked with no network.
            var sums = Bundled(installDir, "SHASUMS256.txt");
            if (sums.Length > 0)
            {
                // SHA-256 over 28 MB, off the UI thread. Short, but this
                // runs while the setup panel is meant to be showing
                // progress, and a frozen window is how the whole thing
                // looked broken in the first place.
                var text = await File.ReadAllTextAsync(sums, ct);
                await Task.Run(() => VerifyAgainstSums(zip, text, NodeZipName), ct);
            }
        }
        else
        {
            zip = Path.Combine(work, NodeZipName);
            // The empty publisher is deliberate: a zip has no Authenticode
            // signature, and the line below is what replaces that check.
            await DownloadAsync(NodeZipUrl, zip, "", "Node.js", say, ct);

            say.Report("Checking the Node.js download…");
            await VerifyAgainstPublishedSumAsync(zip, NodeSumsUrl, NodeZipName, ct);
        }

        var runtime = Path.Combine(installDir, "runtime");
        var target = Path.Combine(runtime, "node");
        var staging = Path.Combine(runtime, "node-new");

        // Unzipping Node is around 50 MB of files and says nothing while it
        // happens; so does deleting and moving the tree afterwards, which
        // was being done on the UI thread.
        await WithHeartbeat("Unpacking Node.js", say, ct, () => Task.Run(() =>
        {
            if (Directory.Exists(staging)) Directory.Delete(staging, recursive: true);
            Directory.CreateDirectory(runtime);
            System.IO.Compression.ZipFile.ExtractToDirectory(zip, staging);

            // The zip holds a single node-vX.Y.Z-win-x64 folder; promote its
            // contents so node.exe sits where PrivateNode() says it does.
            var inner = Directory.GetDirectories(staging).FirstOrDefault() ?? staging;
            if (Directory.Exists(target)) Directory.Delete(target, recursive: true);
            Directory.Move(inner, target);
            try { Directory.Delete(staging, recursive: true); } catch { /* already empty */ }
        }, ct));

        var node = PrivateNode(installDir);
        if (!File.Exists(node))
        {
            throw new InvalidOperationException("Node.js unpacked but node.exe is not where it should be.");
        }
        NodeCommand = node;
        WriteRuntimeEnv(installDir);
        say.Report("Node.js is ready.");
    }

    /// <summary>
    /// Verify a download against the checksum file the vendor publishes next
    /// to it.
    ///
    /// A zip has no Authenticode signature, so the publisher check that
    /// guards the .exe downloads cannot be used. The checksum list is fetched
    /// over https from the same origin and is not pinned, so it keeps being
    /// correct when the pinned version is bumped.
    /// </summary>
    private static async Task VerifyAgainstPublishedSumAsync(
        string file, string sumsUrl, string name, CancellationToken ct)
    {
        var sums = await Http.GetStringAsync(sumsUrl, ct);
        try
        {
            VerifyAgainstSums(file, sums, name);
        }
        catch
        {
            // Only a *downloaded* file is deleted on a bad checksum. The
            // bundled copy lives in the installation and deleting it would
            // turn a verification failure into a broken install that needs a
            // repair; the exception is enough to stop it being used.
            File.Delete(file);
            throw;
        }
    }

    /// <summary>
    /// The comparison itself, so the bundled path can reuse it.
    /// Throws without touching the file - see the caller above.
    /// </summary>
    private static void VerifyAgainstSums(string file, string sums, string name)
    {
        var wanted = sums
            .Split('\n')
            .Select(line => line.Trim())
            .FirstOrDefault(line => line.EndsWith(" " + name, StringComparison.OrdinalIgnoreCase)
                                 || line.EndsWith("*" + name, StringComparison.OrdinalIgnoreCase));
        if (wanted is null)
        {
            throw new InvalidOperationException($"{name} is not listed in the vendor's checksum file.");
        }

        var expected = wanted.Split(' ')[0].Trim();
        string actual;
        using (var stream = File.OpenRead(file))
        {
            actual = Convert.ToHexString(
                System.Security.Cryptography.SHA256.HashData(stream)).ToLowerInvariant();
        }

        if (!string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                $"{name} does not match the checksum published for it. It was not used.");
        }
    }

    private static async Task InstallNodeLibsAsync(string installDir, IProgress<string> say, CancellationToken ct)
    {
        var backend = Path.Combine(installDir, "backend");
        if (!Directory.Exists(backend))
        {
            throw new DirectoryNotFoundException("The backend folder is missing from the installation.");
        }

        if (NodeCommand.Length == 0 || !File.Exists(NodeCommand))
        {
            NodeCommand = await Task.Run(() => FindNode(installDir), ct);
        }
        if (NodeCommand.Length == 0) throw new InvalidOperationException("Node.js is not available yet.");

        say.Report("Installing the desk API's packages…");

        // npm is run as a script through node, by absolute path, rather than
        // as the npm.cmd shim through the shell: the shim is only reachable
        // via a PATH this process may not have, and AURION's own copy of Node
        // is deliberately not on PATH at all.
        var cli = Path.Combine(Path.GetDirectoryName(NodeCommand)!,
            "node_modules", "npm", "bin", "npm-cli.js");
        if (File.Exists(cli))
        {
            // --ignore-scripts, for the reason backend/src/deps.js gives at the
            // update-driven install of this same folder: all six dependencies
            // are pure JavaScript pinned to exact versions, so nothing
            // legitimate is skipped, and without it any of the 89 packages in
            // the resolved tree could run a preinstall/postinstall script on
            // the customer's machine during setup. Hardening one of the two
            // installs of the same manifest is not hardening it.
            await RunAsync(NodeCommand, $"\"{cli}\" install --omit=dev --no-audit --no-fund --ignore-scripts",
                elevate: false, ct, backend, say);
        }
        else
        {
            // A system-wide Node installed by the MSI keeps npm on PATH.
            await RunAsync("cmd.exe", "/c npm install --omit=dev --no-audit --no-fund --ignore-scripts",
                elevate: false, ct, backend, say);
        }
    }

    private static async Task InstallWebViewAsync(string work, string installDir, IProgress<string> say, CancellationToken ct)
    {
        var file = Bundled(installDir, "MicrosoftEdgeWebview2Setup.exe");
        if (file.Length > 0)
        {
            say.Report("Using the WebView2 installer that ships with AURION…");
            if (!SignedBy(file, WebViewPublisher))
            {
                throw new InvalidOperationException(
                    "The bundled WebView2 installer is not signed by " + WebViewPublisher + ".");
            }
        }
        else
        {
            file = await DownloadAsync(WebViewUrl, Path.Combine(work, "webview2-setup.exe"),
                WebViewPublisher, "WebView2", say, ct);
        }

        say.Report("Installing the WebView2 runtime…");
        await WithHeartbeat("Installing the WebView2 runtime", say, ct, () =>
            RunAsync(file, "/silent /install", elevate: false, ct));
    }

    // ---------------------------------------------------------------------
    // Downloading, with the checks that make it defensible
    // ---------------------------------------------------------------------

    private static async Task<string> DownloadAsync(
        string url, string target, string expectedPublisher, string label,
        IProgress<string> say, CancellationToken ct)
    {
        say.Report($"Downloading {label}…");

        using (var response = await Http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, ct))
        {
            response.EnsureSuccessStatusCode();
            var total = response.Content.Headers.ContentLength ?? 0L;
            await using var from = await response.Content.ReadAsStreamAsync(ct);
            await using var to = File.Create(target);

            // Copied by hand rather than with CopyToAsync so the trader can
            // see it moving. A 90 MB download behind a single unchanging
            // line of text is indistinguishable from a hang, and the first
            // thing anybody does with a hang is kill it.
            var buffer = new byte[128 * 1024];
            long done = 0;
            var lastReport = DateTime.MinValue;
            int read;
            while ((read = await from.ReadAsync(buffer, ct)) > 0)
            {
                await to.WriteAsync(buffer.AsMemory(0, read), ct);
                done += read;
                if (DateTime.UtcNow - lastReport < TimeSpan.FromMilliseconds(250)) continue;
                lastReport = DateTime.UtcNow;
                say.Report(total > 0
                    ? $"Downloading {label}…  {Megabytes(done)} of {Megabytes(total)}"
                    : $"Downloading {label}…  {Megabytes(done)}");
            }
        }

        if (new FileInfo(target).Length < 100_000)
        {
            File.Delete(target);
            throw new InvalidOperationException($"The {label} download was too small to be real.");
        }

        // An empty publisher means the caller verifies integrity another way
        // (see VerifyAgainstPublishedSumAsync); it never means "unchecked".
        if (expectedPublisher.Length > 0 && !SignedBy(target, expectedPublisher))
        {
            File.Delete(target);
            throw new InvalidOperationException(
                $"The {label} download is not signed by {expectedPublisher}. It was deleted without being run.");
        }

        return target;
    }

    /// <summary>
    /// Is this file Authenticode-signed by who we expect?
    ///
    /// Checked instead of a pinned hash on purpose. A hash pins one exact
    /// build and quietly starts rejecting the genuine file the day the vendor
    /// ships a patch; a publisher check keeps being true, and is the same
    /// question Windows itself asks before it runs the thing.
    /// </summary>
    // --- Authenticode verification -----------------------------------
    //
    // CreateFromSignedFile does NOT verify anything. It reads the
    // certificate out of the PE's security directory and hands it back:
    // it does not hash the file, does not check that the signature covers
    // the bytes, does not build a chain and does not consult revocation.
    // So the old check here answered "what does this file CLAIM", and a
    // binary carrying a copied certificate blob - or a genuine signed
    // installer modified after signing - passed it while being whatever
    // the attacker wanted. That gate stood in front of running
    // python-3.12.7-amd64.exe and the WebView2 bootstrapper on the
    // trader's machine.
    //
    // WinVerifyTrust is the call Windows itself makes. It is the only way
    // to ask the question the old doc comment claimed to be asking.

    private static readonly Guid WINTRUST_ACTION_GENERIC_VERIFY_V2 =
        new("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");

    private const uint WTD_UI_NONE = 2;
    private const uint WTD_REVOKE_NONE = 0;
    private const uint WTD_CHOICE_FILE = 1;
    private const uint WTD_STATEACTION_VERIFY = 1;
    private const uint WTD_STATEACTION_CLOSE = 2;
    private const uint WTD_SAFER_FLAG = 0x100;

    [StructLayout(LayoutKind.Sequential)]
    private struct WINTRUST_FILE_INFO
    {
        public uint cbStruct;
        [MarshalAs(UnmanagedType.LPWStr)] public string pcwszFilePath;
        public IntPtr hFile;
        public IntPtr pgKnownSubject;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WINTRUST_DATA
    {
        public uint cbStruct;
        public IntPtr pPolicyCallbackData;
        public IntPtr pSIPClientData;
        public uint dwUIChoice;
        public uint fdwRevocationChecks;
        public uint dwUnionChoice;
        public IntPtr pUnion;
        public uint dwStateAction;
        public IntPtr hWVTStateData;
        public IntPtr pwszURLReference;
        public uint dwProvFlags;
        public uint dwUIContext;
        public IntPtr pSignatureSettings;
    }

    [DllImport("wintrust.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern int WinVerifyTrust(
        IntPtr hwnd,
        [MarshalAs(UnmanagedType.LPStruct)] Guid pgActionID,
        IntPtr pWVTData);

    /// <summary>
    /// Does Windows itself trust this file's Authenticode signature?
    ///
    /// Revocation is deliberately NOT checked (WTD_REVOKE_NONE). This runs
    /// during setup on machines that may have no route to a CRL/OCSP
    /// responder, and a revocation lookup that times out would fail an
    /// install for a reason that has nothing to do with the file. The hash
    /// and the chain are still verified, which is what stops a tampered or
    /// forged binary.
    /// </summary>
    private static bool TrustedByWindows(string path)
    {
        var file = new WINTRUST_FILE_INFO
        {
            cbStruct = (uint)Marshal.SizeOf<WINTRUST_FILE_INFO>(),
            pcwszFilePath = path,
            hFile = IntPtr.Zero,
            pgKnownSubject = IntPtr.Zero,
        };
        var filePtr = Marshal.AllocHGlobal(Marshal.SizeOf<WINTRUST_FILE_INFO>());
        var dataPtr = IntPtr.Zero;
        try
        {
            Marshal.StructureToPtr(file, filePtr, false);
            var data = new WINTRUST_DATA
            {
                cbStruct = (uint)Marshal.SizeOf<WINTRUST_DATA>(),
                dwUIChoice = WTD_UI_NONE,
                fdwRevocationChecks = WTD_REVOKE_NONE,
                dwUnionChoice = WTD_CHOICE_FILE,
                pUnion = filePtr,
                dwStateAction = WTD_STATEACTION_VERIFY,
                dwProvFlags = WTD_SAFER_FLAG,
            };
            dataPtr = Marshal.AllocHGlobal(Marshal.SizeOf<WINTRUST_DATA>());
            Marshal.StructureToPtr(data, dataPtr, false);

            var result = WinVerifyTrust(IntPtr.Zero, WINTRUST_ACTION_GENERIC_VERIFY_V2, dataPtr);

            // The state handle has to be released whatever the verdict,
            // or every checked file leaks one for the life of the process.
            var close = Marshal.PtrToStructure<WINTRUST_DATA>(dataPtr);
            close.dwStateAction = WTD_STATEACTION_CLOSE;
            Marshal.StructureToPtr(close, dataPtr, false);
            WinVerifyTrust(IntPtr.Zero, WINTRUST_ACTION_GENERIC_VERIFY_V2, dataPtr);

            return result == 0;
        }
        catch
        {
            // wintrust unavailable or the call blew up: refuse, never allow.
            return false;
        }
        finally
        {
            if (dataPtr != IntPtr.Zero) Marshal.FreeHGlobal(dataPtr);
            Marshal.FreeHGlobal(filePtr);
        }
    }

    /// <summary>
    /// Is this file Authenticode-signed, genuinely, by who we expect?
    ///
    /// Two questions, and both have to be answered. WinVerifyTrust says
    /// the signature is real and covers these exact bytes; the subject
    /// check says it is the publisher we wanted rather than merely some
    /// publisher Windows happens to trust - without it, any validly
    /// signed binary on earth would pass.
    ///
    /// Checked instead of a pinned hash on purpose. A hash pins one exact
    /// build and quietly starts rejecting the genuine file the day the
    /// vendor ships a patch; a publisher check keeps being true.
    /// </summary>
    private static bool SignedBy(string path, string publisher)
    {
        if (!TrustedByWindows(path)) return false;
        try
        {
            using var cert = new X509Certificate2(X509Certificate.CreateFromSignedFile(path));
            var subject = cert.Subject ?? "";
            return subject.IndexOf(publisher, StringComparison.OrdinalIgnoreCase) >= 0;
        }
        catch
        {
            // No signature at all, or one Windows cannot read: refuse it.
            return false;
        }
    }

    // ---------------------------------------------------------------------
    // Processes
    // ---------------------------------------------------------------------

    /// <summary>
    /// Run something slow while the screen keeps saying how long it has been.
    ///
    /// Some steps cannot narrate themselves. python-3.12.7-amd64.exe is run
    /// with /quiet, which means exactly that: it prints nothing for one to
    /// three minutes. A static line of text for three minutes is a hang as
    /// far as anybody watching is concerned, and the usual response to a
    /// hang is to kill the installer halfway through laying down a Python.
    ///
    /// A counter is a small thing, but it is the difference between "this
    /// is stuck" and "this is working".
    /// </summary>
    private static async Task WithHeartbeat(
        string message, IProgress<string> say, CancellationToken ct, Func<Task> work)
    {
        using var beat = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var clock = Stopwatch.StartNew();

        var ticking = Task.Run(async () =>
        {
            try
            {
                while (!beat.Token.IsCancellationRequested)
                {
                    await Task.Delay(2000, beat.Token);
                    var t = clock.Elapsed;
                    var spent = t.TotalMinutes >= 1
                        ? $"{(int)t.TotalMinutes}m {t.Seconds:00}s"
                        : $"{t.Seconds}s";
                    say.Report($"{message}  ({spent})");
                }
            }
            catch (OperationCanceledException)
            {
                // The work finished. That is the only way out of this loop.
            }
        }, beat.Token);

        try
        {
            await work();
        }
        finally
        {
            beat.Cancel();
            try { await ticking; } catch (OperationCanceledException) { }
        }
    }

    /// <summary>WithHeartbeat, for work that produces an answer.</summary>
    private static async Task<T> WithHeartbeatResult<T>(
        string message, IProgress<string> say, CancellationToken ct, Func<Task<T>> work)
    {
        var result = default(T)!;
        await WithHeartbeat(message, say, ct, async () => { result = await work(); });
        return result;
    }

    /// <summary>
    /// Run a program to completion, showing what it is saying while it does.
    ///
    /// <paramref name="tail"/> is the difference between a setup screen and
    /// a frozen one. pip installing numpy, scipy and scikit-learn takes
    /// minutes, and it used to do so behind one unchanging line of text.
    /// Nothing was wrong, but there is no way for anyone to know that, and
    /// the first thing anybody does with a hang is kill it. pip and npm both
    /// narrate their work perfectly well; this just lets it through.
    /// </summary>
    private static async Task RunAsync(string exe, string args, bool elevate, CancellationToken ct,
        string? workingDirectory = null, IProgress<string>? tail = null)
    {
        var watch = tail is not null && !elevate;

        var psi = new ProcessStartInfo
        {
            FileName = exe,
            Arguments = args,
            UseShellExecute = elevate,
            CreateNoWindow = !elevate,
            WindowStyle = ProcessWindowStyle.Hidden,
            WorkingDirectory = workingDirectory ?? Path.GetTempPath(),
            RedirectStandardOutput = watch,
            RedirectStandardError = watch,
        };
        if (elevate) psi.Verb = "runas";

        using var proc = Process.Start(psi)
            ?? throw new InvalidOperationException($"Could not start {Path.GetFileName(exe)}.");

        if (watch)
        {
            var last = DateTime.MinValue;
            void Relay(object _, DataReceivedEventArgs e)
            {
                var line = e.Data?.Trim();
                if (string.IsNullOrEmpty(line)) return;

                // Throttled: pip can emit hundreds of lines a second while
                // unpacking, and marshalling every one of them to the UI
                // thread is its own way of making a window stop painting.
                var now = DateTime.UtcNow;
                if (now - last < TimeSpan.FromMilliseconds(400)) return;
                last = now;

                tail!.Report(line.Length > 120 ? line[..120] + "…" : line);
            }

            proc.OutputDataReceived += Relay;
            proc.ErrorDataReceived += Relay;
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();
        }

        await proc.WaitForExitAsync(ct);

        // 3010 is "installed, wants a reboot" and is a success everywhere.
        if (proc.ExitCode != 0 && proc.ExitCode != 3010)
        {
            throw new InvalidOperationException(
                $"{Path.GetFileName(exe)} finished with code {proc.ExitCode}.");
        }
    }

    /// <summary>
    /// Run a child process, keep everything it said, and never throw over
    /// its exit code.
    ///
    /// RunAsync throws "finished with code 1" and relays a throttled
    /// sample of the output to a label. That is right for a step whose
    /// failure is final; it is useless for pip, where the output IS the
    /// diagnosis and the failure is the beginning of a decision about
    /// what to try next. Nothing is dropped here - the UI still sees a
    /// throttled line, the log sees all of it.
    /// </summary>
    private static async Task<(int Code, string Output)> RunCapturedAsync(string exe, string args,
        CancellationToken ct, IProgress<string>? tail)
    {
        var psi = new ProcessStartInfo
        {
            FileName = exe,
            Arguments = args,
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = Path.GetTempPath(),
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };

        var lines = new List<string>();
        var last = DateTime.MinValue;

        using var proc = Process.Start(psi)
            ?? throw new InvalidOperationException($"Could not start {Path.GetFileName(exe)}.");

        void Take(object _, DataReceivedEventArgs e)
        {
            var line = e.Data?.TrimEnd();
            if (string.IsNullOrEmpty(line)) return;
            lock (lines)
            {
                // A download that goes wrong can print thousands of lines.
                // The first few hundred and the last few hundred are where
                // the answer always is; the middle is progress bars.
                if (lines.Count < 400) lines.Add(line);
                else
                {
                    lines.Add(line);
                    if (lines.Count > 800) lines.RemoveAt(400);
                }
            }
            if (tail is null) return;
            var now = DateTime.UtcNow;
            if (now - last < TimeSpan.FromMilliseconds(400)) return;
            last = now;
            tail.Report(line.Length > 120 ? line[..120] + "\u2026" : line);
        }

        proc.OutputDataReceived += Take;
        proc.ErrorDataReceived += Take;
        proc.BeginOutputReadLine();
        proc.BeginErrorReadLine();

        try
        {
            await proc.WaitForExitAsync(ct);
        }
        catch (OperationCanceledException)
        {
            try { proc.Kill(entireProcessTree: true); } catch { /* already gone */ }
            throw;
        }

        string text;
        lock (lines) text = string.Join(Environment.NewLine, lines);
        return (proc.ExitCode, text);
    }

    /// <summary>
    /// Run something and report whether it succeeded.
    ///
    /// <paramref name="timeoutMs"/> defaults to a figure suited to the
    /// question "is this interpreter here?", which is answered in well
    /// under a second or not at all. It is badly wrong for the other
    /// question asked through this method - "can it import numpy and
    /// scikit-learn?" - because the first time anything imports those on a
    /// machine, Python compiles several thousand files to bytecode, and
    /// that takes tens of seconds.
    ///
    /// Four seconds for both meant the first launch on a fully prepared
    /// machine killed the import halfway and reported the libraries as
    /// missing. The second launch found a warm cache, took two seconds and
    /// worked - which is precisely how it was reported: hangs once, fine
    /// afterwards.
    /// </summary>
    private static bool RunQuiet(string exe, string args, int timeoutMs = 4000)
    {
        try
        {
            var psi = new ProcessStartInfo(exe, args)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            using var p = Process.Start(psi);
            if (p is null) return false;

            // Four seconds, not eight, and the probe is killed if it
            // overruns. An interpreter that cannot answer "import sys" in
            // four seconds is not one the engine is going to run on, and
            // these probes are tried one after another: on a bare machine
            // the old budget added up to most of a minute of waiting for
            // programs that were never there. A timed-out probe used to be
            // left running, too.
            if (!p.WaitForExit(timeoutMs))
            {
                try { p.Kill(entireProcessTree: true); } catch { }
                return false;
            }
            return p.ExitCode == 0;
        }
        catch
        {
            return false;
        }
    }

    private static string Capture(string exe, string args)
    {
        try
        {
            var psi = new ProcessStartInfo(exe, args)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            using var p = Process.Start(psi);
            if (p is null) return "";
            var text = p.StandardOutput.ReadToEnd() + p.StandardError.ReadToEnd();
            if (!p.WaitForExit(4000))
            {
                try { p.Kill(entireProcessTree: true); } catch { }
            }
            return text;
        }
        catch
        {
            return "";
        }
    }

    /// <summary>
    /// Pick up PATH changes an installer just made.
    ///
    /// A process inherits the environment it started with, so the Python that
    /// was installed thirty seconds ago is invisible until this is done.
    /// </summary>
    private static void RefreshPath()
    {
        try
        {
            var machine = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.Machine) ?? "";
            var user = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.User) ?? "";
            Environment.SetEnvironmentVariable("PATH", machine + ";" + user);
        }
        catch
        {
            // Not fatal: the next launch will see it even if this one does not.
        }
    }

    /// <summary>Append one line to the setup log, and never fail doing it.</summary>
    /// <summary>
    /// Writes every line to the log, then forwards it to the screen.
    ///
    /// The ordering matters, and so does the thread. This used to be a
    /// Progress&lt;string&gt;, whose callback runs on the thread that
    /// created it - the UI thread. Each line therefore did a
    /// CreateDirectory and an open-append-close from the message loop.
    ///
    /// That was survivable while setup reported five or six lines in
    /// total. Then pip and npm output started being relayed, five lines a
    /// second for several minutes, and on a bare machine with Defender
    /// scanning every write to a .log it stopped being survivable: the
    /// message loop spent its time in file I/O and the window went grey.
    /// The fix for a frozen screen had frozen the screen.
    ///
    /// Report runs on whichever thread produced the line - the background
    /// reader, for the high-frequency case - and the file is held open for
    /// the session instead of being reopened per line. Only the handover
    /// to the UI goes through a Progress.
    /// </summary>
    private sealed class Recorder : IProgress<string>, IDisposable
    {
        private readonly IProgress<string> _screen;
        private readonly object _gate = new();
        private StreamWriter? _file;

        public Recorder(IProgress<string> screen, string path)
        {
            _screen = screen;
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                var stream = new FileStream(path, FileMode.Append, FileAccess.Write,
                    FileShare.ReadWrite);
                _file = new StreamWriter(stream) { AutoFlush = true };
            }
            catch
            {
                // Logging must never be the reason setup stops.
                _file = null;
            }
        }

        public void Report(string value)
        {
            Log(value);
            _screen.Report(value);
        }

        /// <summary>
        /// Write to the log without putting it on screen.
        ///
        /// For the things worth keeping but not worth showing - a full
        /// stack trace belongs in the file, not across a setup panel.
        /// It also has to go through here rather than File.AppendAllText,
        /// which would hit a sharing violation against the handle this
        /// class holds open and lose the line silently.
        /// </summary>
        public void Log(string value)
        {
            lock (_gate)
            {
                try { _file?.WriteLine($"{DateTime.Now:u}  {value}"); }
                catch { /* logging must never be the reason setup stops */ }
            }
        }

        public void Dispose()
        {
            lock (_gate)
            {
                try { _file?.Dispose(); } catch { }
                _file = null;
            }
        }
    }

    private static string Megabytes(long bytes) => (bytes / 1024d / 1024d).ToString("0.0") + " MB";

    /// <summary>
    /// Break "py -3.12" into a program and its arguments.
    ///
    /// A quoted path is taken whole: the private interpreter lives under
    /// %LocalAppData%\Programs\AURION, and splitting that on its first
    /// space would hand the compiler half a directory name.
    /// </summary>
    private static (string exe, string args) Split(string command)
    {
        if (command.StartsWith('"'))
        {
            var close = command.IndexOf('"', 1);
            if (close > 0)
            {
                return (command[1..close], command[(close + 1)..].Trim());
            }
        }

        var at = command.IndexOf(' ');
        return at < 0 ? (command, "") : (command[..at], command[(at + 1)..]);
    }
}
