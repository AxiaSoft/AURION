using System.Net.WebSockets;
using System.Text;
using System.Text.Json.Nodes;

namespace Aurion.Desk.App;

/*
 * The live stream, as the browser client has it.
 *
 * /ws is not a second opinion about the engine - it is a proxy of the
 * engine's own stream, which means this socket learns that the engine
 * has gone the instant the TCP connection drops, seconds before any
 * poll would. That is the whole reason the window wants it: the
 * engine light stops being a five-second guess and becomes the truth.
 *
 * Three rules are copied from apps/web/js/api.js deliberately, because
 * they were each paid for:
 *
 *   - the token goes in the FIRST MESSAGE, never in the URL. A query
 *     string ends up in logs, and a desk that leaks its own session
 *     token into a log file has not authenticated anything.
 *   - a close is not a verdict. The desk reconnects after two
 *     seconds and says nothing about the engine in between; the
 *     desk's own proxy already retries upstream four times before it
 *     admits the engine is gone, and duplicating that judgement here
 *     would only make the light flash twice as often.
 *   - "engine" frames carry the state, and "ready" means the session
 *     was accepted. Everything else is passed up untouched.
 *
 * This class owns no UI. It raises events; the caller marshals them.
 */
public sealed class LiveSocket : IDisposable
{
    /// <summary>
    /// How the session token is obtained, if there is one.
    ///
    /// The window does not mint its own: being the process that holds
    /// the signing key is not the same as being a logged-in user, and
    /// a window that signed itself in would make the desk's audit log
    /// a work of fiction. Until the native sign-in exists this returns
    /// nothing and the socket stays shut - the poll keeps the light
    /// honest in the meantime.
    /// </summary>
    public Func<string?> Token { get; set; } = () => null;

    /// <summary>A decoded frame from the desk.</summary>
    public event Action<JsonNode>? Message;

    /// <summary>"online" / "offline", straight off an engine frame.</summary>
    public event Action<string>? EngineState;

    /// <summary>The socket opened and the session was accepted.</summary>
    public event Action? Ready;

    private static readonly TimeSpan Retry = TimeSpan.FromSeconds(2);

    private CancellationTokenSource? _life;

    /// <summary>Connect, and keep reconnecting until <see cref="Stop"/>.</summary>
    public void Start()
    {
        if (_life is not null) return;
        _life = new CancellationTokenSource();
        _ = Loop(_life.Token);
    }

    public void Stop()
    {
        _life?.Cancel();
        _life = null;
    }

    private async Task Loop(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try
            {
                await Session(stop);
            }
            catch
            {
                /* Refused, dropped, or answered with nonsense. All of
                   them mean the same thing here: try again shortly. */
            }

            if (stop.IsCancellationRequested) return;
            try { await Task.Delay(Retry, stop); }
            catch (OperationCanceledException) { return; }
        }
    }

    private async Task Session(CancellationToken stop)
    {
        var token = Token();
        if (string.IsNullOrEmpty(token))
        {
            /* No session, so no stream. Waiting quietly is right: the
               sign-in can happen at any moment and this loop is what
               will notice. */
            return;
        }

        var (_, port) = Desk.Address();
        using var socket = new ClientWebSocket();
        await socket.ConnectAsync(new Uri($"ws://127.0.0.1:{port}/ws"), stop);

        await Send(socket, new JsonObject { ["type"] = "auth", ["token"] = token }, stop);

        /* The desk gives an unauthenticated socket five seconds and
           then closes it with 4401. Reading is how we find that out -
           there is nothing to do differently, the loop simply waits
           its two seconds and tries the session again. */
        var buffer = new byte[16 * 1024];
        var frame = new StringBuilder();

        while (socket.State == WebSocketState.Open && !stop.IsCancellationRequested)
        {
            var part = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), stop);
            if (part.MessageType == WebSocketMessageType.Close) return;

            frame.Append(Encoding.UTF8.GetString(buffer, 0, part.Count));
            /* A frame can arrive in pieces; JSON half-read is not JSON. */
            if (!part.EndOfMessage) continue;

            var text = frame.ToString();
            frame.Clear();
            Dispatch(text);
        }
    }

    private void Dispatch(string text)
    {
        JsonNode? msg;
        try { msg = JsonNode.Parse(text); }
        catch { return; }
        if (msg is null) return;

        var type = Auth.JsText(msg["type"]);
        if (type == "ready") Ready?.Invoke();
        if (type == "engine")
        {
            var state = Auth.JsText(msg["data"]?["state"]);
            if (state.Length > 0) EngineState?.Invoke(state);
        }

        Message?.Invoke(msg);
    }

    private static Task Send(ClientWebSocket socket, JsonNode body, CancellationToken stop) =>
        socket.SendAsync(
            new ArraySegment<byte>(Encoding.UTF8.GetBytes(body.ToJsonString())),
            WebSocketMessageType.Text,
            true,
            stop);

    public void Dispose() => Stop();
}
