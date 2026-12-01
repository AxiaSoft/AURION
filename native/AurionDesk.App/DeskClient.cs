using System.Net.Http;
using System.Text.Json.Nodes;

namespace Aurion.Desk.App;

/*
 * The window asking the desk.
 *
 * The desk is in this very process, so the window could call the
 * handlers directly and skip the socket. It deliberately does not.
 * Everything on screen comes through the same /api the browser client
 * uses, which means the native window is held to the same contract as
 * the web one: a route that changes shape breaks both, and a view
 * cannot quietly start reading a field no API ever promised. The hop
 * is loopback and the cost is nothing against a five-second poll.
 *
 * Nothing here throws at the caller. A desk that does not answer is a
 * normal state of the world - it is starting, or it is shutting down -
 * and the view's job is to say so, not to fall over.
 */
public sealed class DeskClient : IDisposable
{
    private readonly HttpClient _http;

    public DeskClient()
    {
        var (_, port) = Desk.Address();
        _http = new HttpClient
        {
            BaseAddress = new Uri($"http://127.0.0.1:{port}/"),
            /* Four seconds, against the desk's own five-second patience
               with the engine. Shorter than that and the window
               becomes the one deciding the engine is down. */
            Timeout = TimeSpan.FromSeconds(4),
        };
    }

    /// <summary>Is the desk's own loop turning? One line, no engine involved.</summary>
    public Task<JsonNode?> Alive() => Get("api/alive");

    /// <summary>
    /// The engine, the build, and whether the files on disk are the
    /// ones the engine is running.
    /// </summary>
    public Task<JsonNode?> Health() => Get("api/health");

    /// <summary>
    /// Everything the desk knows in one answer - ticks, positions,
    /// account, the AI's reading. The web desk polls this and so does
    /// this one, rather than each view asking for its own slice: the
    /// slices would arrive at different moments and the page would
    /// show a position priced against a tick from four seconds ago.
    ///
    /// It is behind the session gate, so before sign-in it answers
    /// auth_required and the views say they have nothing. That is the
    /// truth and it is drawn as such.
    /// </summary>
    public Task<JsonNode?> Snapshot() => Get("api/snapshot");

    private async Task<JsonNode?> Get(string path)
    {
        try
        {
            var body = await _http.GetStringAsync(path);
            return JsonNode.Parse(body);
        }
        catch
        {
            /* Unreachable, timed out, or answered with something that
               is not JSON. All three mean the same thing to a view. */
            return null;
        }
    }

    public void Dispose() => _http.Dispose();
}
