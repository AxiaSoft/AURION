namespace Aurion.Desk.App;

/*
 * Who the window is signed in as.
 *
 * One object, held by the window, read by everything that talks to
 * the desk. The token is kept in memory and nowhere else: the web
 * client puts it in localStorage because a browser tab has no other
 * memory, and a desktop process does not have that excuse. Nothing
 * here writes it to disk, and a closed window is a closed session.
 *
 * The window does not sign itself in either, even though it is the
 * process holding the signing key. Holding the key is not the same as
 * being a user, and a window that minted its own session would turn
 * the desk's access log into a work of fiction.
 */
public sealed class Session
{
    private string _token = "";

    /// <summary>The session changed - signed in, or signed out.</summary>
    public event Action? Changed;

    /// <summary>The bearer token, or empty when nobody is signed in.</summary>
    public string Token => _token;

    public bool SignedIn => _token.Length > 0;

    /// <summary>The user object the desk returned, as it returned it.</summary>
    public System.Text.Json.Nodes.JsonNode? User { get; private set; }

    public void Open(string token, System.Text.Json.Nodes.JsonNode? user)
    {
        _token = token ?? "";
        User = user;
        Changed?.Invoke();
    }

    public void Close()
    {
        _token = "";
        User = null;
        Changed?.Invoke();
    }
}
