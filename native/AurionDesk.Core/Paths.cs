namespace Aurion.Desk;

/*
 * The port of backend/src/paths.js.
 *
 * Every runtime path in one place, and - the part that matters for the
 * migration - the same two environment variables the Node desk honours.
 * AURION_DATA_DIR and AURION_CONFIG_DIR are how a deployment points the
 * desk at a per-user profile or a throwaway sandbox, and they are how
 * the parity harness runs both implementations side by side without
 * either of them touching the other's files.
 */
public static class Paths
{
    private static string? _root;

    /// <summary>The repository / installation root.</summary>
    public static string Root
    {
        get => _root ??= Path.GetFullPath(AppContext.BaseDirectory);
        set => _root = Path.GetFullPath(value);
    }

    private static string Resolve(string env, params string[] fallback)
    {
        var v = Environment.GetEnvironmentVariable(env);
        return string.IsNullOrEmpty(v)
            ? Path.Combine(new[] { Root }.Concat(fallback).ToArray())
            : Path.GetFullPath(v);
    }

    public static string ConfigDir => Resolve("AURION_CONFIG_DIR", "config");
    public static string Data => Resolve("AURION_DATA_DIR", "data");
    public static string Config => Path.Combine(ConfigDir, "aurion.json");
    public static string Lang => Path.Combine(Root, "lang");
    public static string Web => Path.Combine(Root, "apps", "web");
    public static string Exports => Path.Combine(Data, "exports");
    public static string Uploads => Path.Combine(Data, "uploads");
    public static string Users => Path.Combine(Data, "users.json");
    public static string SecretFile => Path.Combine(Data, "jwt.secret");
    public static string AccessDb => Path.Combine(Data, "aurion.access.db");

    /* access_db.py sits NEXT TO the JavaScript that calls it -
       path.join(__dirname, "access_db.py") - not under the data
       directory and not under the root. Deriving it any other way
       would send a correct command to a file that is not there. */
    public static string AccessPy => Path.Combine(Root, "backend", "src", "access_db.py");
}
