using System.Text;
using System.Text.RegularExpressions;

namespace Aurion.Desk;

/*
 * The port of backend/src/mailer.js - the parts of it that are decisions
 * rather than sockets.
 *
 * What is here: logLine (including its redaction), the channel choice in
 * smsSend and deliver, and the message the SMTP conversation sends. What
 * is NOT here is the conversation itself - connect, EHLO, STARTTLS, AUTH
 * LOGIN - because it moves with the HTTP layer and because a parity
 * check for it needs a scripted SMTP server on both sides, which is a
 * piece of work in its own right. That gap is stated in
 * docs/NATIVE-MIGRATION.md rather than left for someone to discover.
 *
 * The redaction is the part worth being careful about. It is what stands
 * between a one-time code and a log file a user will cheerfully paste
 * into a support chat, and it has a quirk that looks like a bug and is
 * load-bearing: the second rule tests the WHOLE LINE for the words
 * "code" or "otp", then replaces every six-digit run in it. So a line
 * that mentions a code has all its six-digit numbers starred - ticket
 * numbers included - and a line that does not mention one keeps them.
 * Preserved exactly; a port that redacted more carefully would make the
 * two desks write different logs for the same event.
 */
public static class Mailer
{
    private static readonly Regex CodeEquals =
        new(@"code=[0-9]{6}", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex SixDigits =
        new(@"[0-9]{6}", RegexOptions.CultureInvariant);
    private static readonly Regex MentionsCode =
        new(@"code|otp", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    public static string LogFile => Path.Combine(Paths.Data, "logs", "desk.log");

    /// <summary>What actually gets written for a given line.</summary>
    public static string Redact(string? line)
    {
        var safe = line ?? string.Empty;
        safe = CodeEquals.Replace(safe, "code=***");
        /* The test is against `safe` as a whole - the string being built -
           not against the match. That is what the JavaScript closes over,
           and it is why one mention of "otp" anywhere starts every
           six-digit run on the line. */
        if (MentionsCode.IsMatch(safe)) safe = SixDigits.Replace(safe, "***");
        return safe;
    }

    public static void LogLine(string? line)
    {
        try
        {
            var log = LogFile;
            Directory.CreateDirectory(Path.GetDirectoryName(log)!);
            var safe = Redact(line);
            File.AppendAllText(log, safe.EndsWith('\n') ? safe : safe + "\n");
        }
        catch { /* a log line is never worth failing a request over */ }
    }

    /* `String(to).slice(0,3)` - the form every line in desk.log uses
       for an identity. The caller supplies the already-stringified
       value, because C# cannot tell null from undefined and JavaScript
       writes "nul" for one and "und" for the other. */
    public static string Slice3(string s) => s.Length <= 3 ? s : s[..3];

    public sealed record Sent(bool Ok, string Channel, string? Error = null);

    /// <summary>smsSend: it never actually sends, and says so honestly.</summary>
    public static Sent SmsSend(string? smsUrl, string to)
    {
        if (string.IsNullOrEmpty(smsUrl) || to.Length == 0 || to == "undefined" || to == "null")
        {
            LogLine($"[sms] queued log-only to={Slice3(to)}***");
            return new Sent(true, "log");
        }
        LogLine($"[sms] pending url={smsUrl} to={Slice3(to)}***");
        return new Sent(true, "sms_pending");
    }

    /// <summary>Which channels deliver() would use, in order.</summary>
    public static List<string> DeliverChannels(string gmail, string phone, string? smtpHost,
                                               string? smtpUser, string? smsUrl, string subject)
    {
        var outp = new List<string>();
        if (gmail.Length > 0)
        {
            /* smtpSend's log-only branch, which is the only one reachable
               without a socket: no host, no user, or no recipient. */
            outp.Add(string.IsNullOrEmpty(smtpHost) || string.IsNullOrEmpty(smtpUser)
                ? "log" : "smtp-attempted");
        }
        if (phone.Length > 0) outp.Add(SmsSend(smsUrl, phone).Channel);
        if (outp.Count == 0)
        {
            LogLine($"[deliver] no channel {subject}");
            outp.Add("log");
        }
        return outp;
    }

    /// <summary>The body smtpSend puts on the wire, exactly.</summary>
    public static string MessageBody(string from, string to, string subject, string text) =>
        $"From: {from}\r\nTo: {to}\r\nSubject: {subject}\r\n" +
        "Content-Type: text/plain; charset=utf-8\r\n\r\n" + text + "\r\n.\r\n";

    /// <summary>AUTH LOGIN sends the user and password base64, one line each.</summary>
    public static string AuthLine(string? value) =>
        Convert.ToBase64String(Encoding.UTF8.GetBytes(value ?? string.Empty)) + "\r\n";
}
