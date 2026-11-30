namespace Aurion.Desk;

/*
 * The port of backend/src/host.js.
 *
 * Two very different things live in this file.
 *
 * The first is wipeDeskState, which DELETES THE USER'S DATA - accounts,
 * the JWT secret, the access database, logs, exports, uploads, the
 * trained models. Getting its list wrong in either direction is bad in
 * a different way: one file too many and something irreplaceable is
 * gone, one file too few and a "reset" leaves credentials behind that
 * the user believes they erased. So the parity check does not compare a
 * return value; it builds a populated installation, runs both sides
 * over their own copy, and compares the complete list of what survived.
 *
 * The second is the promise-to-restart state machine, which exists
 * because of a specific field report: "I asked for the app to close and
 * open again after an update. It closes. It never opens." Two rules
 * carry that fix and both are preserved:
 *
 *   * a relaunch already promised is never downgraded to a restart by
 *     whatever else calls in while the update is being carried out;
 *   * the promise must survive the shutdown that follows it, so it is
 *     flushed on the way out rather than left on a timer that exit
 *     throws away.
 *
 * Spawning the script itself is not here. It is a detached cscript.exe
 * on Windows and a bash script elsewhere, it cannot be compared without
 * actually restarting the machine's AURION, and it moves with the
 * process supervision in a later stage. Stated, not hidden.
 */
public static class Host
{
    public static string Factory => Path.Combine(Paths.Root, "config", "aurion.factory.json");

    private static void WipeFile(string file)
    {
        try { if (File.Exists(file)) File.Delete(file); } catch { /* keep going */ }
    }

    private static void WipeDirContents(string dir)
    {
        try
        {
            if (!Directory.Exists(dir)) { Directory.CreateDirectory(dir); return; }
            foreach (var entry in Directory.GetFileSystemEntries(dir))
            {
                try
                {
                    if (Directory.Exists(entry)) Directory.Delete(entry, true);
                    else File.Delete(entry);
                }
                catch { /* skip this one */ }
            }
        }
        catch { /* nothing to wipe */ }
    }

    public static bool RestoreFactoryConfig()
    {
        if (!File.Exists(Factory)) return false;
        File.Copy(Factory, Paths.Config, true);
        return true;
    }

    public static void WipeDeskState()
    {
        WipeFile(Paths.Users);
        WipeFile(Paths.SecretFile);
        WipeFile(Paths.AccessDb);
        WipeFile(Paths.AccessDb + "-wal");
        WipeFile(Paths.AccessDb + "-shm");
        WipeDirContents(Path.Combine(Paths.Data, "logs"));
        WipeDirContents(Paths.Exports);
        WipeDirContents(Paths.Uploads);
        WipeDirContents(Path.Combine(Paths.Data, "archive"));
        foreach (var name in new[] { "aurion.engine.db", "aurion.engine.db-wal", "aurion.engine.db-shm" })
            WipeFile(Path.Combine(Paths.Data, name));
        WipeDirContents(Path.Combine(Paths.Root, "engine", "models"));
        /* These two are dead code, and are kept anyway.
           WipeDirContents already creates a directory that was missing
           (first branch), so by the time control reaches here both
           always exist. The parity harness proved it the hard way: a
           stand-in with both lines deleted passed every one of the 100
           steps, including the ones written specifically to catch it.
           They stay because they are in host.js and this is a port, not
           a tidy-up - but nothing may claim they are tested. */
        try { Directory.CreateDirectory(Path.Combine(Paths.Data, "logs")); } catch { /* best effort */ }
        try { Directory.CreateDirectory(Path.Combine(Paths.Root, "engine", "models")); } catch { /* best effort */ }
    }

    /* ---------------- the promise to restart ---------------- */

    public sealed class Job
    {
        public bool Full;
    }

    private static Job? _pending;

    /// <summary>What would be spawned, so the decision can be checked without spawning it.</summary>
    public static string? LastScript { get; private set; }

    /// <summary>Set by the host application; returns false to simulate a failed spawn.</summary>
    public static Func<bool, bool> Spawn { get; set; } = _ => true;

    public static bool Pending => _pending is not null;
    public static bool PendingIsFull => _pending?.Full ?? false;

    /// <summary>Start the script now. Safe to call twice: the second call is a no-op.</summary>
    public static bool RunScriptNow(string? kind = null)
    {
        if (_pending is null && kind is null) return false;
        var job = _pending ?? new Job { Full = (kind ?? "restart") == "relaunch" };
        _pending = null;
        LastScript = job.Full ? "relaunch" : "restart";
        try { return Spawn(job.Full); }
        catch { return false; }
    }

    /// <summary>Start whatever was promised, because this process is about to end.</summary>
    public static bool FlushPendingRestart() => _pending is not null && RunScriptNow();

    public static void ScheduleRestart(string? kind = null)
    {
        var full = (kind ?? "restart") == "relaunch";
        /* A relaunch already promised is not replaced by a lesser
           restart: an update's full relaunch must not be downgraded by
           whatever else happens to call this while it is under way. */
        _pending = new Job { Full = full || (_pending?.Full ?? false) };
    }

    public static void ScheduleRelaunch() => ScheduleRestart("relaunch");

    /// <summary>For tests: forget any promise.</summary>
    public static void ResetPending() { _pending = null; LastScript = null; }
}
