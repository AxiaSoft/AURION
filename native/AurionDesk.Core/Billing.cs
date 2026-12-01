using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/*
 * The port of backend/src/billing.js.
 *
 * Everything here decides whether a customer who has just paid gets an
 * activation key, or a refund notice, or silence. There is no margin
 * for "close enough": the two implementations have to agree on which
 * gateway codes count as paid, on when a payment may be fulfilled
 * twice, and on exactly what is written to the payments table.
 *
 * What is NOT ported is the HTTPS conversation with Zarinpal itself -
 * the socket, the TLS minimum version, the 1 MiB response cap - for
 * the same reason the SMTP conversation is not: a parity check for it
 * needs a scripted TLS server on both sides, which is a piece of work
 * in its own right, and it moves with the HTTP layer. The gap is
 * recorded in docs/NATIVE-MIGRATION.md.
 *
 * What IS ported, and what the parity harness compares, is the REQUEST
 * each implementation hands to that transport - merchant id, amount,
 * callback url, description, metadata - and every decision made about
 * the answer. The request body is the part a wrong port would get
 * wrong while still looking like it worked.
 */
public static class Billing
{
    public static readonly string[] PlanIds = { "m1", "m3", "m6", "y1" };

    /* Seams. The desk leaves them alone; the parity harness drives
       both implementations through the same clock, the same uuid, and
       the same scripted gateway answers. */
    public static Func<string> NowIso = () =>
        DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ",
            System.Globalization.CultureInfo.InvariantCulture);
    public static Func<string> NewId = () => Guid.NewGuid().ToString();
    public static Func<string, JsonNode?, JsonNode?> HttpsJson =
        (_, _) => throw new InvalidOperationException("the payment gateway transport is not ported");
    public static Func<string, string, JsonNode?, JsonNode?> EngineProxy =
        (_, _, _) => throw new InvalidOperationException("the engine transport is not wired here");
    public static Action<JsonObject> Deliver = _ => { };

    public static void Reset()
    {
        NowIso = () => DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ",
            System.Globalization.CultureInfo.InvariantCulture);
        NewId = () => Guid.NewGuid().ToString();
        HttpsJson = (_, _) => throw new InvalidOperationException("the payment gateway transport is not ported");
        EngineProxy = (_, _, _) => throw new InvalidOperationException("the engine transport is not wired here");
        Deliver = _ => { };
    }

    /* ----------------------------------------------------------- config */

    public static JsonObject BillingCfg() => Config.Load()["billing"] as JsonObject ?? new JsonObject();

    public static JsonArray Catalog(string lang = "en")
    {
        var b = BillingCfg();
        var plans = b["plans"] as JsonObject ?? new JsonObject();
        var outArr = new JsonArray();
        foreach (var id in PlanIds)
        {
            var p = plans[id] as JsonObject ?? new JsonObject();
            var labels = p["label"] as JsonObject ?? new JsonObject();
            var fallbackDays = id switch { "y1" => 365, "m6" => 180, "m3" => 90, _ => 30 };

            /* Number(p.days || <default>): falsiness first, so days: 0
               means the default, and days: "abc" means NaN - which
               JSON.stringify writes as null. A port that quietly used
               the default for NaN would sell a plan the desk refuses
               to sell. */
            outArr.Add(new JsonObject
            {
                ["id"] = id,
                ["days"] = Num(Truthy(p["days"]) ? p["days"] : JsonValue.Create(fallbackDays)),
                ["amount"] = Num(Truthy(p["amount"]) ? p["amount"] : JsonValue.Create(0)),
                /* `||` keeps the VALUE, it does not stringify it: a
                   label configured as a number stays a number all the
                   way to the browser. */
                ["currency"] = Truthy(b["currency"]) ? b["currency"]!.DeepClone() : "IRR",
                ["label"] = Truthy(labels[lang]) ? labels[lang]!.DeepClone()
                          : Truthy(labels["en"]) ? labels["en"]!.DeepClone()
                          : id,
            });
        }
        return outArr;
    }

    public static JsonObject? PlanOf(string? id)
    {
        foreach (var p in Catalog())
            if (p is JsonObject o && o["id"]!.GetValue<string>() == id) return o.DeepClone().AsObject();
        return null;
    }

    public static bool Configured()
    {
        var z = BillingCfg()["zarinpal"] as JsonObject;
        return JsString(z?["merchant_id"]).Trim().Length > 0;
    }

    public static string Support()
    {
        var s = BillingCfg()["support"];
        /* String(x || default): a support address configured as an
           empty string falls back, because a refund notice telling a
           customer to "write " is worse than no customisation. */
        return Truthy(s) ? JsString(s) : "support@axiasoft";
    }

    public static string PublicBase()
    {
        var cfg = Config.Load();
        var backend = cfg["backend"] as JsonObject;
        var pub = JsString(backend?["public_url"]);
        if (pub.EndsWith('/')) pub = pub[..^1];   // replace(/\/$/, "") - one, at the end
        if (pub.Length > 0) return pub;
        /* `${Number(port || 8080)}` - String(Number(x)), so a port
           configured as nonsense really does produce
           "http://127.0.0.1:NaN" rather than a silent 8080. */
        var port = Truthy(backend?["port"]) ? ToNumber(backend!["port"]) : 8080;
        return "http://127.0.0.1:" + NumberText(port);
    }

    /* ------------------------------------------------------------- rows */

    public static JsonObject PublicPay(JsonNode? rowNode)
    {
        var row = rowNode as JsonObject;
        var outRow = new JsonObject();
        void Carry(string key)
        {
            /* An absent column is undefined and JSON.stringify drops
               it; an explicit null is kept. */
            if (row is not null && row.ContainsKey(key)) outRow[key] = row[key]?.DeepClone();
        }
        Carry("id"); Carry("plan"); Carry("amount"); Carry("currency");
        Carry("status"); Carry("created");

        var o = new JsonObject(outRow.Select(kv => KeyValuePair.Create(kv.Key, kv.Value?.DeepClone())));
        o["paid_at"] = Truthy(row?["paid_at"]) ? row!["paid_at"]!.DeepClone() : null;
        o["fail_reason"] = Truthy(row?["fail_reason"]) ? row!["fail_reason"]!.DeepClone() : "";
        o["key_prefix"] = Truthy(row?["key_prefix"]) ? row!["key_prefix"]!.DeepClone() : "";
        o["ref_id"] = Truthy(row?["ref_id"]) ? row!["ref_id"]!.DeepClone() : "";
        return o;
    }

    public static JsonObject? FindByAuthority(string? authority)
    {
        var rows = Db.Query(
            "SELECT * FROM payments WHERE authority = ? ORDER BY created DESC LIMIT 1",
            new JsonArray { authority ?? "" });
        return rows.Count > 0 ? rows[0]?.DeepClone() as JsonObject : null;
    }

    public static JsonObject? FindById(JsonNode? id)
    {
        var rows = Db.Query("SELECT * FROM payments WHERE id = ? LIMIT 1",
            new JsonArray { id?.DeepClone() });
        return rows.Count > 0 ? rows[0]?.DeepClone() as JsonObject : null;
    }

    public static JsonArray History(JsonNode? userId)
    {
        var rows = Db.Query(
            "SELECT * FROM payments WHERE user_id = ? ORDER BY created DESC LIMIT 40",
            new JsonArray { userId?.DeepClone() });
        var outArr = new JsonArray();
        foreach (var r in rows) outArr.Add(PublicPay(r));
        return outArr;
    }

    /* --------------------------------------------------------- checkout */

    public static JsonObject Checkout(JsonObject user, string? planId)
    {
        var plan = PlanOf(planId);
        if (plan is null) return Fail("plan");
        if (!Truthy(plan["amount"])) return Fail("amount_unset");
        if (!Configured()) return Fail("gateway_unconfigured");

        var z = BillingCfg()["zarinpal"] as JsonObject ?? new JsonObject();
        var merchant = JsString(z["merchant_id"]).Trim();
        /* `z.sandbox !== false` - anything that is not literally false
           means the sandbox, including a missing key and including the
           string "false". Getting this backwards would take real money
           on a test install, or test money on a real one. */
        var sandbox = !(z["sandbox"] is JsonValue sv && sv.TryGetValue<bool>(out var sb) && sb == false);
        var id = NewId();
        var callback = PublicBase() + "/api/billing/callback";
        var host = sandbox ? "sandbox.zarinpal.com" : "api.zarinpal.com";
        var startHost = sandbox ? "sandbox.zarinpal.com" : "www.zarinpal.com";

        string authority;
        string url;
        try
        {
            var res = HttpsJson($"https://{host}/pg/v4/payment/request.json", new JsonObject
            {
                ["merchant_id"] = merchant,
                ["amount"] = plan["amount"]?.DeepClone(),
                ["callback_url"] = callback,
                ["description"] = $"AURION {plan["id"]!.GetValue<string>()} {JsString(user["username"])}",
                ["metadata"] = new JsonObject
                {
                    ["email"] = Truthy(user["gmail"]) ? user["gmail"]!.DeepClone() : "",
                    ["mobile"] = Truthy(user["phone"]) ? user["phone"]!.DeepClone() : "",
                },
            });
            /* `const data = res && res.data` keeps three states
               apart that C# collapses into one null: no answer at all
               (null), an answer with no data key (undefined), and an
               answer whose data is null. They produce different
               bodies, so they are tracked separately. */
            var resObj = res as JsonObject;
            var dataIsUndefined = res is not null && resObj is not null && !resObj.ContainsKey("data");
            var data = resObj?["data"] as JsonObject;
            /* data.code !== 100 - strictly the number. The gateway has
               been known to answer with the string "100", and that is
               NOT a successful payment request. */
            if (data is null || !IsExactly(data["code"], 100) || !Truthy(data["authority"]))
            {
                /* `detail: data && data.message`. With no data at all
                   that is null and the key is KEPT; with data but no
                   message it is undefined and JSON.stringify DROPS the
                   key. Third time this distinction has mattered in
                   this migration. */
                var fail = new JsonObject { ["ok"] = false, ["error"] = "gateway" };
                if (data is not null)
                {
                    /* data && data.message - undefined when the key is
                       absent, and JSON.stringify drops it. */
                    if (data.ContainsKey("message")) fail["detail"] = data["message"]?.DeepClone();
                }
                else if (!dataIsUndefined)
                {
                    fail["detail"] = null;
                }
                return fail;
            }
            authority = JsString(data["authority"]);
            url = $"https://{startHost}/pg/StartPay/{authority}";
        }
        catch (Exception err)
        {
            return new JsonObject { ["ok"] = false, ["error"] = "gateway", ["detail"] = err.Message };
        }

        Db.Exec(
            "INSERT INTO payments(id, user_id, plan, amount, currency, provider, authority, ref_id, status, created, updated, paid_at, fail_reason, key_prefix, key_hash)\n     VALUES (?, ?, ?, ?, ?, 'zarinpal', ?, NULL, 'pending', ?, ?, NULL, NULL, NULL, NULL)",
            new JsonArray
            {
                id, user["id"]?.DeepClone(), plan["id"]!.DeepClone(), plan["amount"]?.DeepClone(),
                plan["currency"]?.DeepClone(), authority, NowIso(), NowIso(),
            });

        return new JsonObject
        {
            ["ok"] = true,
            ["data"] = new JsonObject
            {
                ["id"] = id,
                ["url"] = url,
                ["authority"] = authority,
                ["plan"] = plan["id"]!.DeepClone(),
                ["amount"] = plan["amount"]?.DeepClone(),
                ["currency"] = plan["currency"]?.DeepClone(),
            },
        };
    }

    /* ---------------------------------------------------------- fulfil */

    public static JsonObject Fulfill(JsonObject? row, JsonObject user)
    {
        /* `user.gmail || user.phone || user.username` keeps the VALUE
           of the first truthy one, and otherwise the value of the
           last - which is undefined when the user row has no username
           at all, and an undefined property is DROPPED from the body
           rather than sent as "". The engine sees a request with no
           identity key, and that is what the desk sends it. */
        var identityPresent = true;
        JsonNode? identity;
        if (Truthy(user["gmail"])) identity = user["gmail"]!.DeepClone();
        else if (Truthy(user["phone"])) identity = user["phone"]!.DeepClone();
        else if (user.ContainsKey("username")) identity = user["username"]?.DeepClone();
        else { identity = null; identityPresent = false; }

        var issueBody = new JsonObject { ["plan"] = row?["plan"]?.DeepClone() };
        if (identityPresent) issueBody["identity"] = identity?.DeepClone();
        issueBody["note"] = "paid:" + JsString(row?["id"]);

        var issued = EngineProxy("POST", "/v1/license/issue", issueBody) as JsonObject;

        if (issued is null || !Truthy(issued["ok"]) || !Truthy(issued["key"]))
            return new JsonObject
            {
                ["ok"] = false, ["error"] = "issue_failed", ["detail"] = issued?["error"]?.DeepClone(),
            };

        var key = issued["key"]!.DeepClone();
        var activateBody = new JsonObject { ["key"] = key.DeepClone() };
        if (identityPresent) activateBody["identity"] = identity?.DeepClone();
        var act = EngineProxy("POST", "/v1/license/activate", activateBody) as JsonObject;

        if (act is null || !Truthy(act["ok"]))
            return new JsonObject
            {
                ["ok"] = false, ["error"] = "activate_failed",
                ["detail"] = act?["error"]?.DeepClone(), ["key"] = key.DeepClone(),
            };

        /* String(key).slice(0, 12) - UTF-16 units - and a real ellipsis
           character, not three dots. The prefix is what the customer
           is shown and what support matches against. */
        var prefix = Slice(JsString(key), 12) + "\u2026";

        Db.Exec(
            "UPDATE payments SET status = ?, paid_at = ?, updated = ?, key_prefix = ? WHERE id = ?",
            new JsonArray { "paid", NowIso(), NowIso(), prefix, row?["id"]?.DeepClone() });

        var text = $"AURION plan {JsString(row?["plan"])} is active.\nActivation key: {JsString(key)}\n"
                 + "Keep this key. It cannot be reused after activation.";

        /* The key goes only to a VERIFIED address, falling back to the
           username only when the username is itself an address. An
           unverified gmail on the account is not somewhere a licence
           key may be sent. */
        var username = JsString(user["username"]);
        Deliver(new JsonObject
        {
            ["gmail"] = Truthy(user["gmail_verified"]) ? JsString(user["gmail"])
                      : username.Contains('@') ? username : "",
            ["phone"] = Truthy(user["phone_verified"]) ? JsString(user["phone"])
                      : username.StartsWith("09", StringComparison.Ordinal) ? username : "",
            ["subject"] = "AURION activation key",
            ["text"] = text,
        });

        Notify.Push(JsStringOrNull(user["id"]), "payment_ok", "Plan activated",
            $"Plan {JsString(row?["plan"])} is active. The key was sent to your verified Gmail and/or mobile.",
            new JsonObject { ["payment"] = row?["id"]?.DeepClone(), ["plan"] = row?["plan"]?.DeepClone() });

        return new JsonObject
        {
            ["ok"] = true,
            ["key"] = key.DeepClone(),
            ["prefix"] = prefix,
            ["license"] = Truthy(act["license"]) ? act["license"]!.DeepClone() : act["data"]?.DeepClone(),
        };
    }

    public static JsonObject FailPayment(JsonObject row, string? reason, JsonObject? user)
    {
        Db.Exec(
            "UPDATE payments SET status = ?, fail_reason = ?, updated = ? WHERE id = ?",
            new JsonArray
            {
                "failed",
                Slice(string.IsNullOrEmpty(reason) ? "failed" : reason, 200),
                NowIso(),
                row["id"]?.DeepClone(),
            });

        if (user is not null)
        {
            Notify.Push(JsStringOrNull(user["id"]), "payment_fail", "Payment failed",
                "No activation key was issued. If money left your account, wait up to 72 hours "
                + $"for a refund. Then write {Support()}.",
                new JsonObject { ["payment"] = row["id"]?.DeepClone() });
        }

        return new JsonObject
        {
            ["ok"] = false, ["error"] = "payment_failed", ["refund_hours"] = 72, ["support"] = Support(),
        };
    }

    /* --------------------------------------------------------- callback */

    public static JsonObject HandleCallback(JsonObject query)
    {
        var authority = JsString(query["Authority"] ?? query["authority"]);
        var status = JsString(query["Status"] ?? query["status"]);
        var row = FindByAuthority(authority);
        if (row is null)
            return new JsonObject { ["ok"] = false, ["error"] = "missing", ["html"] = FailHtml("missing") };

        var users = Db.Query("SELECT * FROM users WHERE id = ?", new JsonArray { row["user_id"]?.DeepClone() });
        var user = users.Count > 0
            ? users[0]?.DeepClone() as JsonObject ?? new JsonObject()
            : new JsonObject { ["id"] = row["user_id"]?.DeepClone(), ["username"] = "" };

        if (status != "OK")
        {
            FailPayment(row, "gateway_cancel", user);
            return new JsonObject
            {
                ["ok"] = false, ["error"] = "payment_failed", ["html"] = FailHtml("cancel"),
                ["payment"] = PublicPay(FindById(row["id"])),
            };
        }

        /* Already paid: answer with the receipt and do NOT fulfil
           again. The gateway retries its callback, and a second
           fulfilment would issue a second licence key for one
           payment. */
        if (JsString(row["status"]) == "paid")
            return new JsonObject
            {
                ["ok"] = true, ["already"] = true,
                ["html"] = OkHtml(JsString(row["plan"]), JsString(row["key_prefix"]), null),
                ["payment"] = PublicPay(row),
            };

        var z = BillingCfg()["zarinpal"] as JsonObject ?? new JsonObject();
        var merchant = JsString(z["merchant_id"]).Trim();
        var sandbox = !(z["sandbox"] is JsonValue sv2 && sv2.TryGetValue<bool>(out var sb2) && sb2 == false);
        var host = sandbox ? "sandbox.zarinpal.com" : "api.zarinpal.com";

        try
        {
            var res = HttpsJson($"https://{host}/pg/v4/payment/verify.json", new JsonObject
            {
                ["merchant_id"] = merchant,
                ["amount"] = Num(row["amount"]),
                ["authority"] = authority,
            });
            /* `const data = res && res.data` keeps three states
               apart that C# collapses into one null: no answer at all
               (null), an answer with no data key (undefined), and an
               answer whose data is null. They produce different
               bodies, so they are tracked separately. */
            var resObj = res as JsonObject;
            var dataIsUndefined = res is not null && resObj is not null && !resObj.ContainsKey("data");
            var data = resObj?["data"] as JsonObject;
            var code = data?["code"];

            /* 100 is paid, 101 is "already verified" - which is still
               paid, and is what the gateway answers when its own
               callback is retried. Anything else, including the
               strings "100" and "101", is a failure. */
            if (!IsExactly(code, 100) && !IsExactly(code, 101))
            {
                FailPayment(row, "verify_" + (Truthy(code) ? JsString(code) : "fail"), user);
                return new JsonObject
                {
                    ["ok"] = false, ["error"] = "payment_failed", ["html"] = FailHtml("verify"),
                    ["payment"] = PublicPay(FindById(row["id"])),
                };
            }

            Db.Exec("UPDATE payments SET ref_id = ?, updated = ? WHERE id = ?",
                new JsonArray { JsString(data!["ref_id"]), NowIso(), row["id"]?.DeepClone() });

            var done = Fulfill(FindById(row["id"]), user);
            if (!Truthy(done["ok"]))
            {
                FailPayment(row, JsString(done["error"]), user);
                return new JsonObject
                {
                    ["ok"] = false, ["error"] = done["error"]?.DeepClone(), ["html"] = FailHtml("issue"),
                    ["payment"] = PublicPay(FindById(row["id"])),
                };
            }

            var fresh = FindById(row["id"]);
            return new JsonObject
            {
                ["ok"] = true,
                ["key"] = done["key"]?.DeepClone(),
                ["html"] = OkHtml(JsString(row["plan"]), JsString(done["prefix"]), JsString(done["key"])),
                ["payment"] = PublicPay(fresh),
            };
        }
        catch (Exception err)
        {
            FailPayment(row, err.Message, user);
            return new JsonObject
            {
                ["ok"] = false, ["error"] = "gateway", ["html"] = FailHtml("gateway"),
                ["payment"] = PublicPay(FindById(row["id"])),
            };
        }
    }

    /* ------------------------------------------------------------- html */

    public static string OkHtml(string plan, string? prefix, string? key)
    {
        var shown = !string.IsNullOrEmpty(key) ? key : (!string.IsNullOrEmpty(prefix) ? prefix : "");
        return "<!doctype html><meta charset=\"utf-8\"><title>AURION paid</title>\n"
             + "<body style=\"font-family:system-ui;background:#06070b;color:#e8edf7;display:grid;place-items:center;min-height:100vh\">\n"
             + $"<script>location.replace(\"/?paid=ok&plan={EncodeUriComponent(plan)}&v=\"+Date.now());</script>\n"
             + $"<p>Payment successful. Plan {plan}. {shown}</p></body>";
    }

    public static string FailHtml(string why) =>
        "<!doctype html><meta charset=\"utf-8\"><title>AURION payment</title>\n"
      + "<body style=\"font-family:system-ui;background:#06070b;color:#e8edf7;display:grid;place-items:center;min-height:100vh\">\n"
      + $"<script>location.replace(\"/?paid=fail&why={EncodeUriComponent(why)}&v=\"+Date.now());</script>\n"
      + "<p>Payment failed. No activation key was sent.</p></body>";

    /* encodeURIComponent, which is NOT Uri.EscapeDataString: the two
       disagree about ! ' ( ) * and about how lone surrogates are
       handled. The value goes into a location.replace inside a script
       tag, so the difference is a cross-site-scripting question, not a
       cosmetic one. */
    public static string EncodeUriComponent(string s)
    {
        const string unreserved = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()";
        var sb = new StringBuilder();
        for (var i = 0; i < s.Length; i++)
        {
            var c = s[i];
            if (unreserved.IndexOf(c) >= 0) { sb.Append(c); continue; }

            int codepoint;
            if (char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1]))
            {
                codepoint = char.ConvertToUtf32(c, s[i + 1]);
                i++;
            }
            else if (char.IsSurrogate(c))
            {
                /* encodeURIComponent THROWS a URIError on a lone
                   surrogate. Reproduced, because the alternative is
                   writing broken bytes into a page. */
                throw new ArgumentException("URI malformed");
            }
            else
            {
                codepoint = c;
            }

            foreach (var b in Encoding.UTF8.GetBytes(char.ConvertFromUtf32(codepoint)))
                sb.Append('%').Append(b.ToString("X2"));
        }
        return sb.ToString();
    }

    /* ------------------------------------------------------ expiry warn */

    public static void WarnExpiry(JsonObject? user, JsonObject? license)
    {
        if (user is null || license is null || !Truthy(license["expires"]) || Truthy(license["developer"]))
            return;

        var days = ToNumber(license["days_left"]);
        if (double.IsNaN(days) || double.IsInfinity(days)) return;

        var raw = BillingCfg()["expire_warn_days"];
        var marks = new List<double>();
        if (Truthy(raw) && raw is JsonArray arr)
            foreach (var m in arr) marks.Add(ToNumber(m));
        else
            marks.AddRange(new double[] { 14, 7, 3, 1 });

        /* sort((a, b) => b - a) - descending, numerically, and NaN
           compares false against everything so it simply stays where
           it was. OrderByDescending would reorder NaN. */
        marks = StableDescending(marks);

        double? hit = null;
        foreach (var d in marks)
        {
            if (days <= d) { hit = d; break; }   // NaN <= d is false
        }
        if (hit is null) return;

        Notify.Push(JsStringOrNull(user["id"]), "plan_expiring", "Plan ending soon",
            $"Your Axiasoft plan has {NumberText(days)} day(s) left. Renew whenever you want.",
            new JsonObject { ["days"] = Num(JsonValue.Create(hit.Value)) });
    }

    private static List<double> StableDescending(List<double> xs)
    {
        /* An insertion sort with the comparator the JavaScript uses,
           so that a NaN in the configured list lands exactly where
           Array.prototype.sort leaves it. */
        var a = new List<double>(xs);
        for (var i = 1; i < a.Count; i++)
        {
            var v = a[i];
            var j = i - 1;
            /* comparator (x, y) => y - x, so "greater" means SMALLER:
               the list ends up descending, as the JavaScript does. */
            while (j >= 0 && (v - a[j]) > 0) { a[j + 1] = a[j]; j--; }
            a[j + 1] = v;
        }
        return a;
    }

    /* ----------------------------------------------------------- helpers */

    private static JsonObject Fail(string error) => new() { ["ok"] = false, ["error"] = error };

    private static bool IsExactly(JsonNode? n, double want) =>
        n is JsonValue v && v.GetValueKind() == JsonValueKind.Number && ToNumber(n) == want;

    /// <summary>Number(x), as a JSON node - NaN serialises as null, as in JavaScript.</summary>
    private static JsonNode? Num(JsonNode? n)
    {
        var d = ToNumber(n);
        if (double.IsNaN(d) || double.IsInfinity(d)) return null;
        return JsonValue.Create(d == Math.Floor(d) && Math.Abs(d) < 9.007199254740992E15
            ? (object)(long)d
            : d);
    }

    public static double ToNumber(JsonNode? n)
    {
        if (n is null) return double.NaN;               // Number(undefined) is NaN
        if (n is not JsonValue v) return double.NaN;    // Number({}) is NaN; arrays are rarer here
        if (v.TryGetValue<long>(out var l)) return l;
        if (v.TryGetValue<double>(out var d)) return d;
        if (v.TryGetValue<int>(out var i)) return i;
        if (v.TryGetValue<decimal>(out var m)) return (double)m;
        if (v.TryGetValue<bool>(out var b)) return b ? 1 : 0;
        if (v.TryGetValue<string>(out var s))
        {
            var t = s.Trim();
            if (t.Length == 0) return 0;                 // Number("") is 0
            return double.TryParse(t, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var ds) ? ds : double.NaN;
        }
        return double.NaN;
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
                JsonValueKind.Number => ToNumber(n) != 0 && !double.IsNaN(ToNumber(n)),
                _ => true,
            };
        }
        catch
        {
            return true;
        }
    }

    /// <summary>String(x) for the values that turn up in a payments row.</summary>
    private static string JsString(JsonNode? n)
    {
        if (n is null) return "";
        try
        {
            return n.GetValueKind() switch
            {
                JsonValueKind.String => n.GetValue<string>(),
                JsonValueKind.Null => "null",
                JsonValueKind.True => "true",
                JsonValueKind.False => "false",
                JsonValueKind.Number => NumberText(ToNumber(n)),
                _ => n.ToJsonString(),
            };
        }
        catch
        {
            return "";
        }
    }

    private static string? JsStringOrNull(JsonNode? n) => n is null ? null : JsString(n);

    /* String(number), NOT JSON.stringify(number): a template literal
       writes "NaN" and "Infinity" where JSON writes null, and
       publicBase puts the port straight into a url. CI caught this -
       the desk really does produce "http://127.0.0.1:NaN" for a
       nonsense port, and the port has to say the same thing. */
    public static string NumberText(double d)
    {
        if (double.IsNaN(d)) return "NaN";
        if (double.IsPositiveInfinity(d)) return "Infinity";
        if (double.IsNegativeInfinity(d)) return "-Infinity";
        return JsJson.NumberToString(d);
    }

    private static string Slice(string s, int n) => s.Length <= n ? s : s[..n];
}
