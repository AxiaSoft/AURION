using System.Text.Json;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/*
 * The port of backend/src/notify.js.
 *
 * Sixty lines, almost all of it SQL, which is why it belongs with the
 * database gateway rather than before it: every function here is a
 * statement handed to Db, and the thing a port can get wrong is the
 * statement, not the control flow. The parity harness therefore checks
 * what actually goes over the wire - the SQL text and the bound
 * parameters - and not merely that both sides returned a row.
 *
 * Three details that are decisions rather than accidents:
 *
 *   * push() de-duplicates on (user_id, kind, dismissed = 0, payload)
 *     and returns the EXISTING row rather than inserting a second one.
 *     Without that, a supervisor that re-reports the same condition
 *     every few seconds buries everything else the trader needs to
 *     see.
 *
 *   * The id is a v4 UUID generated here, not by the database, so the
 *     caller has it before the insert returns.
 *
 *   * title is cut at 160 characters and body at 800, by UTF-16 units,
 *     which is what String.prototype.slice counts. Cutting by bytes or
 *     by text elements would disagree with the desk on any Persian
 *     title long enough to matter, and could split a surrogate pair
 *     differently.
 */
public static class Notify
{
    /* Injectable only for the parity harness; the desk never sets
       them, and both sides are driven through the same values so that
       a clock and a UUID cannot make two correct implementations
       disagree. */
    public static Func<string> NowIso = () =>
        DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ",
            System.Globalization.CultureInfo.InvariantCulture);
    public static Func<string> NewId = () => Guid.NewGuid().ToString();

    public static void Reset()
    {
        NowIso = () => DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ",
            System.Globalization.CultureInfo.InvariantCulture);
        NewId = () => Guid.NewGuid().ToString();
    }

    public const int TitleMax = 160;
    public const int BodyMax = 800;
    public const int ListLimit = 80;

    public static JsonArray List(string? userId, bool includeDismissed = false)
    {
        var sql = includeDismissed
            ? "SELECT * FROM notifications WHERE user_id = ? ORDER BY created DESC LIMIT 80"
            : "SELECT * FROM notifications WHERE user_id = ? AND dismissed = 0 ORDER BY created DESC LIMIT 80";
        return Db.Query(sql, new JsonArray { Node(userId) });
    }

    public static JsonObject Push(string? userId, string? kind, string? title, string? body, JsonNode? payload)
    {
        var payloadText = Truthy(payload) ? JsJson.Stringify(payload, 0) : "";

        var existing = Db.Query(
            "SELECT id FROM notifications WHERE user_id = ? AND kind = ? AND dismissed = 0 AND payload = ? LIMIT 1",
            new JsonArray { Node(userId), JsString(kind), payloadText });
        if (existing.Count > 0) return (existing[0]?.DeepClone() as JsonObject) ?? new JsonObject();

        /* String(kind || "info") - note that the de-duplication query
           above used String(kind || ""), so a push with no kind looks
           for an empty kind and then stores "info". Preserved: a port
           that tidied this up would stop de-duplicating exactly the
           notifications the desk currently de-duplicates. */
        var row = new JsonObject
        {
            ["id"] = NewId(),
            ["user_id"] = Node(userId),
            ["kind"] = Or(kind, "info"),
            ["title"] = Slice(JsString(title), TitleMax),
            ["body"] = Slice(JsString(body), BodyMax),
            ["created"] = NowIso(),
            ["payload"] = payloadText,
        };

        Db.Exec(
            "INSERT INTO notifications(id, user_id, kind, title, body, created, dismissed, dismissed_at, payload) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?)",
            /* DeepClone on a null node throws, and user_id is null
               whenever the caller had no user - which is exactly the
               row the desk still inserts. */
            new JsonArray
            {
                Clone(row["id"]), Clone(row["user_id"]), Clone(row["kind"]),
                Clone(row["title"]), Clone(row["body"]), Clone(row["created"]),
                Clone(row["payload"]),
            });
        return row;
    }

    public static JsonObject Dismiss(string? userId, string? id)
    {
        Db.Exec(
            "UPDATE notifications SET dismissed = 1, dismissed_at = ? WHERE id = ? AND user_id = ? AND dismissed = 0",
            new JsonArray { NowIso(), Node(id), Node(userId) });
        return new JsonObject { ["ok"] = true };
    }

    /// <summary>The shape the browser is given - payload parsed, dismissed a boolean.</summary>
    public static JsonObject PublicRow(JsonNode? row)
    {
        var o = row as JsonObject;
        JsonNode? payload = null;
        try
        {
            var text = o?["payload"]?.ToString();
            /* `row.payload ? ... : null` - an empty string is falsy in
               JavaScript, so an empty payload is null and never
               reaches the parser. */
            if (!string.IsNullOrEmpty(text)) payload = JsonNode.Parse(text);
        }
        catch
        {
            payload = null;
        }

        /* A key the row did not have is undefined in JavaScript, and
           JSON.stringify DROPS it - while a key that was explicitly
           null is kept as null. System.Text.Json cannot tell the two
           apart from the value alone, so the presence of the key is
           what decides. The same distinction bit this migration in
           i18n.js; it is the second time. */
        var outRow = new JsonObject();
        void Carry(string key)
        {
            if (o is not null && o.ContainsKey(key)) outRow[key] = o[key]?.DeepClone();
        }
        Carry("id");
        Carry("kind");
        Carry("title");
        Carry("body");
        Carry("created");

        return new JsonObject(outRow.Select(kv => KeyValuePair.Create(kv.Key, kv.Value?.DeepClone())))
        {
            /* Boolean(Number(row.dismissed)): the column comes back as
               a string from some drivers and a number from others, and
               Number("") is 0 while Number("x") is NaN - both falsy.
               Anything that is not a number that is not zero is
               false. */
            ["dismissed"] = NumberTruthy(o?["dismissed"]),
            ["payload"] = payload,
        };
    }

    private static bool NumberTruthy(JsonNode? n)
    {
        /* Boolean(Number(x)). TryGetValue rather than GetValue, because
           a JsonValue holding a CLR long throws when read as a double -
           the fault CI caught in Otp.AsMs. */
        if (n is not JsonValue v) return false;
        if (v.TryGetValue<long>(out var l)) return l != 0;
        if (v.TryGetValue<double>(out var d)) return d != 0 && !double.IsNaN(d);
        if (v.TryGetValue<int>(out var i)) return i != 0;
        if (v.TryGetValue<decimal>(out var m)) return m != 0;
        if (v.TryGetValue<bool>(out var b)) return b;           // Number(true) === 1
        if (v.TryGetValue<string>(out var s))
        {
            var t = s.Trim();
            if (t.Length == 0) return false;                    // Number("") === 0
            return double.TryParse(t, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var ds) && ds != 0;
        }
        return false;
    }

    private static bool Truthy(JsonNode? n)
    {
        if (n is null) return false;
        try
        {
            return n.GetValueKind() switch
            {
                JsonValueKind.Null => false,
                JsonValueKind.False => false,
                JsonValueKind.String => n.GetValue<string>().Length > 0,
                JsonValueKind.Number => n.GetValue<double>() != 0,
                _ => true,
            };
        }
        catch
        {
            return true;
        }
    }

    private static JsonNode? Clone(JsonNode? n) => n?.DeepClone();

    private static string JsString(string? s) => s ?? "";
    private static string Or(string? s, string fallback) => string.IsNullOrEmpty(s) ? fallback : s;
    /* A missing user id is bound as JSON null, not as "": JSON.stringify
       of [undefined] is [null], and a port that sent an empty string
       would match rows the desk does not match. */
    private static JsonNode? Node(string? s) => s is null ? null : JsonValue.Create(s);

    /// <summary>String.prototype.slice(0, n) - UTF-16 units.</summary>
    private static string Slice(string s, int n) => s.Length <= n ? s : s.Substring(0, n);
}
