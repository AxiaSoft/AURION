using System.Linq;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Aurion.Desk;

/*
 * The port of backend/src/excel.js - the history workbook.
 *
 * This file writes an .xlsx by hand: the XML parts, the CRC-32, and
 * the ZIP container, with no library between it and the bytes. That
 * makes it unusually easy to get subtly wrong and unusually easy to
 * check, because the output is deterministic.
 *
 * What the workbook is FOR decides what matters here. It is the file a
 * trader opens next to the broker's own statement to reconcile the
 * two, line by line. So:
 *
 *   * it carries commission and swap and a net, because a statement
 *     nets them and a gross-profit-only export cannot be reconciled
 *     at all;
 *   * it carries open time and open price, because that is how a row
 *     is identified in MetaTrader's History tab;
 *   * it contains the same rows as the on-screen table and no others,
 *     because an entry row with nine empty columns is a line the
 *     reader has to find and skip by hand;
 *   * an estimated close is labelled "estimate" rather than presented
 *     as fact.
 *
 * One divergence is deliberate and is NOT a parity failure: the
 * compressed bytes. Node's zlib and .NET's DeflateStream both produce
 * valid raw deflate streams and they do not produce the same ones.
 * Nothing observable depends on which - a spreadsheet is judged by
 * what Excel reads out of it - so the parity harness compares every
 * part of the container EXCEPT the compressed payload, and then has
 * each side read its own file back and compare the parts that come
 * out. The CRC-32 and the uncompressed lengths are compared, which is
 * what actually protects the reader.
 */
public static class Excel
{
    /* Injectable only for the parity harness, which must hold both
       sides to the same filename. */
    public static Func<DateTime> Now = () => DateTime.UtcNow;

    public static void Reset() => Now = () => DateTime.UtcNow;

    /* ---------------------------------------------------------- styles */

    public static class S
    {
        public const int Base = 0, Title = 1, Label = 2, Value = 3, Header = 4;
        public const int ProfitUp = 5, ProfitDown = 6, Buy = 7, Sell = 8;
        public const int Cell = 9, CellAlt = 10, Num = 11, NumAlt = 12, Accent = 13;
    }

    /* A raw string literal takes its newlines from THIS FILE, so a
       Windows checkout with CRLF endings would silently change the
       bytes of the stylesheet. Normalise them back to the \n the
       JavaScript template literal produces. */
    public static readonly string Styles = StylesRaw.Replace("\r\n", "\n");

    private const string StylesRaw = """
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="7">
    <font><sz val="11"/><color rgb="FF1A1A1A"/><name val="Calibri"/></font>
    <font><b/><sz val="18"/><color rgb="FF10233F"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1A1A1A"/><name val="Calibri"/></font>
    <font><b/><sz val="12"/><color rgb="FF0B6B2E"/><name val="Calibri"/></font>
    <font><b/><sz val="12"/><color rgb="FF9B1B1B"/><name val="Calibri"/></font>
    <font><sz val="11"/><color rgb="FF334155"/><name val="Calibri"/></font>
  </fonts>
  <fills count="8">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF3F5F8"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF163A6B"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFD4EDDA"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8D7DA"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE8F4FC"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFC5CDD8"/></left>
      <right style="thin"><color rgb="FFC5CDD8"/></right>
      <top style="thin"><color rgb="FFC5CDD8"/></top>
      <bottom style="thin"><color rgb="FFC5CDD8"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="14">
    <xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/>
    <xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/>
    <xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="4" fontId="4" fillId="5" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="4" fontId="5" fillId="6" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="6" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="2" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1"/>
    <xf numFmtId="4" fontId="0" fillId="2" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1" applyNumberFormat="1"/>
    <xf numFmtId="4" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1" applyNumberFormat="1"/>
    <xf numFmtId="0" fontId="6" fillId="7" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>
""";

    public static readonly string RootRels = RootRelsRaw.Replace("\r\n", "\n");

    private const string RootRelsRaw = """
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>
""";

    /* ------------------------------------------------------------- xml */

    /// <summary>
    /// The four replacements the JavaScript makes, in that order, and
    /// NOT one more. Note the apostrophe is deliberately left alone:
    /// every attribute written here is double-quoted.
    /// </summary>
    public static string Xml(JsonNode? value)
    {
        var s = JsString(value);
        var sb = new StringBuilder(s.Length);
        foreach (var c in s)
        {
            switch (c)
            {
                case '&': sb.Append("&amp;"); break;
                case '<': sb.Append("&lt;"); break;
                case '>': sb.Append("&gt;"); break;
                case '"': sb.Append("&quot;"); break;
                default: sb.Append(c); break;
            }
        }
        return sb.ToString();
    }

    /// <summary>1 -> A, 26 -> Z, 27 -> AA. Zero and below give "".</summary>
    public static string ColName(double n)
    {
        var s = "";
        var x = n;
        while (x > 0)
        {
            var m = Mod(x - 1, 26);
            s = (char)(65 + (int)m) + s;
            x = Math.Floor((x - 1) / 26);
        }
        return s;
    }

    /* JavaScript's % keeps the sign of the dividend, which only
       matters here if someone passes a negative column, but getting it
       wrong would produce a control character rather than a letter. */
    private static double Mod(double a, double b) => a - b * Math.Truncate(a / b);

    public static string CellXml(string reference, JsonNode? value, JsonNode? style)
    {
        var sAttr = style is null || style.GetValueKind() == JsonValueKind.Null
            ? ""
            : $" s=\"{JsString(style)}\"";

        /* `typeof value === "number" && Number.isFinite(value)` - a
           numeric STRING is not a number here and goes in as text, so
           Excel will not quietly reinterpret "007" as seven. */
        if (value is JsonValue && value.GetValueKind() == JsonValueKind.Number)
        {
            var d = ToNumber(value);
            if (!double.IsNaN(d) && !double.IsInfinity(d))
                return $"<c r=\"{reference}\"{sAttr} t=\"n\"><v>{JsJson.NumberToString(d)}</v></c>";
        }

        if (value is null || value.GetValueKind() == JsonValueKind.Null ||
            (value.GetValueKind() == JsonValueKind.String && value.GetValue<string>().Length == 0))
            return $"<c r=\"{reference}\"{sAttr}/>";

        return $"<c r=\"{reference}\"{sAttr} t=\"inlineStr\"><is><t>{Xml(value)}</t></is></c>";
    }

    public sealed class SheetOpts
    {
        public double[] Widths = Array.Empty<double>();
        public double Freeze;
        public bool TitleRow;
        public JsonNode? DefaultStyle;
    }

    public static string SheetXml(JsonArray rows, SheetOpts? opts = null)
    {
        opts ??= new SheetOpts();
        var parts = new List<string>
        {
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>",
            "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">",
            "<sheetPr><tabColor rgb=\"FFE8C07A\"/></sheetPr>",
            "<sheetViews><sheetView workbookViewId=\"0\" zoomScale=\"120\" showGridLines=\"1\">",
        };

        if (opts.Freeze > 0)
        {
            var f = JsJson.NumberToString(opts.Freeze);
            var f1 = JsJson.NumberToString(opts.Freeze + 1);
            parts.Add($"<pane ySplit=\"{f}\" topLeftCell=\"A{f1}\" activePane=\"bottomLeft\" state=\"frozen\"/>");
        }
        parts.Add("</sheetView></sheetViews>");

        if (opts.Widths.Length > 0)
        {
            parts.Add("<cols>");
            for (var i = 0; i < opts.Widths.Length; i++)
                parts.Add($"<col min=\"{i + 1}\" max=\"{i + 1}\" width=\"{JsJson.NumberToString(opts.Widths[i])}\" customWidth=\"1\"/>");
            parts.Add("</cols>");
        }

        parts.Add("<sheetData>");
        for (var i = 0; i < rows.Count; i++)
        {
            var r = i + 1;
            var ht = i == 0 && opts.TitleRow ? " ht=\"28\" customHeight=\"1\"" : "";
            parts.Add($"<row r=\"{r}\"{ht}>");
            if (rows[i] is JsonArray row)
            {
                for (var c = 0; c < row.Count; c++)
                {
                    var reference = ColName(c + 1) + r;
                    var cell = row[c];
                    /* A cell is {v, s} only if it is a non-array object
                       carrying one of those keys; anything else is the
                       value itself. An object with neither key falls
                       through and is stringified, which is how
                       "[object Object]" would reach a sheet. */
                    if (cell is JsonObject co && (co.ContainsKey("v") || co.ContainsKey("s")))
                        parts.Add(CellXml(reference, co["v"], co["s"]));
                    else
                        parts.Add(CellXml(reference, cell, opts.DefaultStyle));
                }
            }
            parts.Add("</row>");
        }
        parts.Add("</sheetData></worksheet>");
        return string.Concat(parts);
    }

    public static string ContentTypes(int sheetCount)
    {
        var overrides = new StringBuilder();
        for (var i = 1; i <= sheetCount; i++)
            overrides.Append($"<Override PartName=\"/xl/worksheets/sheet{i}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>");

        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
             + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\n"
             + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\n"
             + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>\n"
             + "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>\n"
             + "<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>\n"
             + overrides + "\n"
             + "</Types>";
    }

    public static string WorkbookXml(IReadOnlyList<JsonNode?> names)
    {
        var sheets = new StringBuilder();
        for (var i = 0; i < names.Count; i++)
        {
            /* ESCAPE FIRST, THEN CUT TO 31. That is what the
               JavaScript does, and it means a sheet name whose 31st
               character lands inside an "&amp;" is truncated to
               broken XML - which Excel refuses to open. Reproduced
               rather than fixed: a port that cut first would write a
               DIFFERENT file, and the repair belongs in its own
               commit. Recorded in docs/NATIVE-MIGRATION.md. */
            var name = Slice(Xml(names[i]), 31);
            sheets.Append($"<sheet name=\"{name}\" sheetId=\"{i + 1}\" r:id=\"rId{i + 1}\"/>");
        }
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
             + "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">\n"
             + $"<sheets>{sheets}</sheets>\n"
             + "</workbook>";
    }

    public static string WorkbookRels(int count)
    {
        var rels = new StringBuilder();
        for (var i = 1; i <= count; i++)
            rels.Append($"<Relationship Id=\"rId{i}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{i}.xml\"/>");
        rels.Append($"<Relationship Id=\"rId{count + 1}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>");
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
             + $"<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{rels}</Relationships>";
    }

    /* ------------------------------------------------------------- zip */

    /// <summary>CRC-32, the ZIP polynomial, computed exactly as the JavaScript does.</summary>
    public static uint Crc32(byte[] buf)
    {
        var crc = ~0u;
        foreach (var b in buf)
        {
            crc ^= b;
            for (var j = 0; j < 8; j++)
                crc = (crc >> 1) ^ (0xedb88320u & (uint)(-(int)(crc & 1)));
        }
        return ~crc;
    }

    public sealed record ZipEntry(string Name, byte[] Data);

    /// <summary>
    /// A ZIP with one deflated entry per file, no directory entries,
    /// no data descriptors, and a zeroed timestamp - which is what
    /// makes the output reproducible.
    /// </summary>
    public static byte[] ZipStore(IReadOnlyList<ZipEntry> files)
    {
        var body = new MemoryStream();
        var central = new MemoryStream();
        var offset = 0u;

        foreach (var file in files)
        {
            var name = Encoding.UTF8.GetBytes(file.Name);
            var data = file.Data;
            var deflated = DeflateRaw(data);
            var crc = Crc32(data);

            var local = new byte[30];
            W32(local, 0, 0x04034b50);
            W16(local, 4, 20);
            W16(local, 6, 0);
            W16(local, 8, 8);           // method: deflate
            W16(local, 10, 0);
            W16(local, 12, 0);
            W32(local, 14, crc);
            W32(local, 18, (uint)deflated.Length);
            W32(local, 22, (uint)data.Length);
            W16(local, 26, (ushort)name.Length);
            W16(local, 28, 0);
            body.Write(local); body.Write(name); body.Write(deflated);

            var cen = new byte[46];
            W32(cen, 0, 0x02014b50);
            W16(cen, 4, 20);
            W16(cen, 6, 20);
            W16(cen, 8, 0);
            W16(cen, 10, 8);
            W16(cen, 12, 0);
            W16(cen, 14, 0);
            W32(cen, 16, crc);
            W32(cen, 20, (uint)deflated.Length);
            W32(cen, 24, (uint)data.Length);
            W16(cen, 28, (ushort)name.Length);
            W16(cen, 30, 0);
            W16(cen, 32, 0);
            W16(cen, 34, 0);
            W16(cen, 36, 0);
            W32(cen, 38, 0);
            W32(cen, 42, offset);
            central.Write(cen); central.Write(name);

            offset += (uint)(local.Length + name.Length + deflated.Length);
        }

        var centralBuf = central.ToArray();
        var end = new byte[22];
        W32(end, 0, 0x06054b50);
        W16(end, 4, 0);
        W16(end, 6, 0);
        W16(end, 8, (ushort)files.Count);
        W16(end, 10, (ushort)files.Count);
        W32(end, 12, (uint)centralBuf.Length);
        W32(end, 16, offset);
        W16(end, 20, 0);

        var all = new MemoryStream();
        body.Position = 0; body.CopyTo(all);
        all.Write(centralBuf);
        all.Write(end);
        return all.ToArray();
    }

    /* Raw deflate. The BYTES will not match Node's zlib - both are
       valid, neither is canonical - and nothing observable depends on
       which, because a spreadsheet is judged by what Excel reads out
       of it. The CRC-32 and the uncompressed length, which are what
       actually protect the reader, are identical on both sides. */
    private static byte[] DeflateRaw(byte[] data)
    {
        using var ms = new MemoryStream();
        using (var ds = new DeflateStream(ms, CompressionLevel.Optimal, leaveOpen: true))
            ds.Write(data, 0, data.Length);
        return ms.ToArray();
    }

    private static void W16(byte[] b, int at, ushort v)
    {
        b[at] = (byte)(v & 0xff);
        b[at + 1] = (byte)((v >> 8) & 0xff);
    }

    private static void W32(byte[] b, int at, uint v)
    {
        b[at] = (byte)(v & 0xff);
        b[at + 1] = (byte)((v >> 8) & 0xff);
        b[at + 2] = (byte)((v >> 16) & 0xff);
        b[at + 3] = (byte)((v >> 24) & 0xff);
    }

    /* ----------------------------------------------------------- rules */

    /// <summary>Number(v) or zero - never NaN into a cell.</summary>
    public static double Num(JsonNode? v)
    {
        var n = ToNumber(v);
        return double.IsNaN(n) || double.IsInfinity(n) ? 0 : n;
    }

    public static int SideStyle(JsonNode? side)
    {
        var s = JsString(side).ToLowerInvariant();
        if (s == "buy") return S.Buy;
        if (s == "sell") return S.Sell;
        return S.Cell;
    }

    public static int ProfitStyle(JsonNode? profit)
    {
        var n = ToNumber(profit);
        if (n > 0) return S.ProfitUp;
        if (n < 0) return S.ProfitDown;
        return S.Num;     // NaN lands here too: NaN > 0 and NaN < 0 are both false
    }

    /// <summary>
    /// Did this row finish?
    ///
    /// An entry row has no close time, no close price, no profit, no
    /// swap, no commission and no net - nine of seventeen columns
    /// empty. The workbook exists to be compared line by line against
    /// the broker's statement, and the statement has no such rows, so
    /// every one of them is a line the reader has to find and skip by
    /// hand. The rule here is the engine's own (store._is_close_row),
    /// widened to swap and commission so this gate is never stricter
    /// than the one upstream, and identical to the desk's
    /// historyRows() so the sheet and the screen can never disagree.
    /// </summary>
    public static bool IsFinishedTrade(JsonNode? tradeNode)
    {
        if (tradeNode is not JsonObject trade) return false;

        var kind = JsString(Truthy(trade["kind"]) ? trade["kind"] : trade["entry"]).ToLowerInvariant();
        if (kind == "in" || kind == "entry") return false;
        if (kind == "out" || kind == "inout" || kind == "close") return true;

        foreach (var key in new[] { "profit", "net", "swap", "commission" })
        {
            var v = trade[key];
            if (v is null) continue;
            if (v.GetValueKind() == JsonValueKind.Null) continue;
            if (v.GetValueKind() == JsonValueKind.String && v.GetValue<string>().Length == 0) continue;
            /* Number(v) !== 0 - and NaN !== 0 is TRUE, so a row whose
               profit is the word "pending" counts as finished. That is
               what the desk does, and the sheet must contain the same
               rows as the screen. */
            if (ToNumber(v) != 0) return true;
        }
        return false;
    }

    /* ------------------------------------------------------------ build */

    public sealed record Built(string Filename, string Path, string Locale, List<ZipEntry> Files);

    public static Built ExportHistory(string lang, JsonArray? trades, JsonArray? equity,
                                      JsonObject? account, JsonObject? metrics)
    {
        Directory.CreateDirectory(Paths.Exports);
        var meta = I18n.Pack(lang)?["meta"] as JsonObject;
        var locale = Truthy(meta?["locale"]) ? JsString(meta!["locale"]) : "en-GB";

        JsonObject C(JsonNode? v, int s) => new() { ["v"] = v, ["s"] = s };
        JsonNode? Field(JsonObject? o, string k) => o is null ? null : o[k]?.DeepClone();

        var cover = new JsonArray
        {
            new JsonArray { C(I18n.T(lang, "brand.name"), S.Title), C(I18n.T(lang, "brand.tagline"), S.Accent) },
            new JsonArray { C(I18n.T(lang, "command.login"), S.Label), C(Field(account, "login"), S.Value) },
            new JsonArray { C(I18n.T(lang, "command.server"), S.Label), C(Field(account, "server"), S.Value) },
            new JsonArray { C(I18n.T(lang, "command.currency"), S.Label), C(Field(account, "currency"), S.Value) },
            new JsonArray { C(I18n.T(lang, "command.balance"), S.Label), C(Num(Field(account, "balance")), S.Num) },
            new JsonArray { C(I18n.T(lang, "command.equity"), S.Label), C(Num(Field(account, "equity")), S.Num) },
            new JsonArray { C(I18n.T(lang, "history.net"), S.Label),
                            C(Num(Field(metrics, "net")), ProfitStyle(Field(metrics, "net"))) },
            new JsonArray { C(I18n.T(lang, "history.winrate"), S.Label), C(Num(Field(metrics, "win_rate")), S.Accent) },
            new JsonArray { C(I18n.T(lang, "history.pf"), S.Label), C(Num(Field(metrics, "profit_factor")), S.Num) },
            new JsonArray { C(I18n.T(lang, "history.sharpe"), S.Label), C(Num(Field(metrics, "sharpe")), S.Num) },
            new JsonArray { C(I18n.T(lang, "history.rr"), S.Label), C(Num(Field(metrics, "avg_rr")), S.Num) },
        };

        /* `t(lang, key) !== key ? t(...) : fallback` - the pack
           answers with the key itself when it has no translation, so
           this is how a missing column heading becomes English rather
           than a dotted path in the customer's spreadsheet. */
        string Label(string key, string fallback)
        {
            var v = I18n.T(lang, key);
            return v != key ? v : fallback;
        }

        var heads = new[]
        {
            Label("table.ts_open", "Open time"),
            Label("table.time", "Close time"),
            I18n.T(lang, "table.ticket"),
            I18n.T(lang, "table.symbol"),
            I18n.T(lang, "table.side"),
            I18n.T(lang, "table.volume"),
            Label("table.price_open", "Open price"),
            Label("table.price_close", "Close price"),
            I18n.T(lang, "table.sl"),
            I18n.T(lang, "table.tp"),
            Label("table.commission", "Commission"),
            Label("table.swap", "Swap"),
            I18n.T(lang, "table.profit"),
            Label("table.net", "Net"),
            Label("table.source", "Source"),
            Label("table.strategy", "Strategy"),
            I18n.T(lang, "table.comment"),
        };
        var tradeHead = new JsonArray();
        foreach (var h in heads) tradeHead.Add(C(h, S.Header));

        var tradeRows = new JsonArray { tradeHead };
        foreach (var tNode in trades ?? new JsonArray())
        {
            if (!IsFinishedTrade(tNode)) continue;
            var trade = (JsonObject)tNode!;

            var alt = tradeRows.Count % 2 == 0;
            var textS = alt ? S.CellAlt : S.Cell;
            var numS = alt ? S.NumAlt : S.Num;

            var side = Truthy(trade["side"]) ? trade["side"] : (trade["type"] ?? JsonValue.Create(""));
            var profit = Num(trade["profit"]);
            var swap = Num(trade["swap"]);
            var commission = Num(trade["commission"]);

            /* The stored net is preferred: it is what the
               reconciliation wrote from MT5's own deals. Recomputing
               is only a fallback for rows that predate it - and the
               test is undefined-or-null, so a net of exactly 0 is a
               value, not a gap. */
            var net = trade["net"] is null || trade["net"]!.GetValueKind() == JsonValueKind.Null
                ? profit + swap + commission
                : Num(trade["net"]);

            tradeRows.Add(new JsonArray
            {
                C(Truthy(trade["time_open"]) ? trade["time_open"]!.DeepClone()
                    : Truthy(trade["ts_open"]) ? trade["ts_open"]!.DeepClone() : "", textS),
                C(Truthy(trade["ts"]) ? trade["ts"]!.DeepClone()
                    : Truthy(trade["time"]) ? trade["time"]!.DeepClone() : "", textS),
                C(Coalesce(trade["ticket"]), textS),
                C(Coalesce(trade["symbol"]), textS),
                C(side?.DeepClone(), SideStyle(side)),
                C(Num(trade["volume"]), numS),
                C(Num(trade["price_open"]), numS),
                C(Num(trade["price"]), numS),
                C(Num(trade["sl"]), numS),
                C(Num(trade["tp"]), numS),
                C(commission, ProfitStyle(JsonValue.Create(commission))),
                C(swap, ProfitStyle(JsonValue.Create(swap))),
                C(profit, ProfitStyle(JsonValue.Create(profit))),
                C(net, ProfitStyle(JsonValue.Create(net))),
                /* An estimated close is MARKED, not presented as
                   fact. The trader is reconciling against a broker
                   statement; a guessed close price that looks like a
                   quoted one is the worst thing this file could
                   contain. */
                C(JsString(trade["source"]) == "estimate" ? "estimate" : "mt5", textS),
                C(Truthy(trade["strategy"]) ? trade["strategy"]!.DeepClone() : "", textS),
                C(Truthy(trade["comment"]) ? trade["comment"]!.DeepClone() : "", textS),
            });
        }

        var eqHead = new JsonArray();
        foreach (var h in new[]
                 {
                     I18n.T(lang, "table.time"), I18n.T(lang, "command.balance"),
                     I18n.T(lang, "command.equity"), I18n.T(lang, "command.profit"),
                     I18n.T(lang, "command.drawdown"),
                 })
            eqHead.Add(C(h, S.Header));

        var eqRows = new JsonArray { eqHead };
        foreach (var pNode in equity ?? new JsonArray())
        {
            var point = pNode as JsonObject ?? new JsonObject();
            var alt = eqRows.Count % 2 == 0;
            var textS = alt ? S.CellAlt : S.Cell;
            var numS = alt ? S.NumAlt : S.Num;
            var pl = Num(point["profit"]);
            eqRows.Add(new JsonArray
            {
                C(Truthy(point["ts"]) ? point["ts"]!.DeepClone() : "", textS),
                C(Num(point["balance"]), numS),
                C(Num(point["equity"]), numS),
                C(pl, ProfitStyle(JsonValue.Create(pl))),
                C(Num(point["drawdown"]), numS),
            });
        }

        var names = new List<JsonNode?>
        {
            Or(I18n.T(lang, "history.title"), "History"),
            Or(I18n.T(lang, "command.equity"), "Equity"),
            Or(I18n.T(lang, "brand.name"), "AURION"),
        };

        var files = new List<ZipEntry>
        {
            new("[Content_Types].xml", Utf8(ContentTypes(3))),
            new("_rels/.rels", Utf8(RootRels)),
            new("xl/workbook.xml", Utf8(WorkbookXml(names))),
            new("xl/_rels/workbook.xml.rels", Utf8(WorkbookRels(3))),
            new("xl/styles.xml", Utf8(Styles)),
            new("xl/worksheets/sheet1.xml", Utf8(SheetXml(tradeRows, new SheetOpts
            {
                Freeze = 1,
                Widths = new double[] { 22, 22, 12, 14, 10, 12, 14, 14, 12, 12, 13, 11, 13, 13, 10, 16, 28 },
            }))),
            new("xl/worksheets/sheet2.xml", Utf8(SheetXml(eqRows, new SheetOpts
            {
                Freeze = 1,
                Widths = new double[] { 22, 16, 16, 14, 14 },
            }))),
            new("xl/worksheets/sheet3.xml", Utf8(SheetXml(cover, new SheetOpts
            {
                Widths = new double[] { 28, 40 },
                TitleRow = true,
            }))),
        };

        /* new Date().toISOString() with : and . replaced. Always UTC,
           always three decimal places - a local-time stamp would make
           two exports of the same data land on different filenames. */
        var stamp = Now().ToUniversalTime()
            .ToString("yyyy-MM-ddTHH:mm:ss.fffZ", System.Globalization.CultureInfo.InvariantCulture)
            .Replace(":", "-").Replace(".", "-");
        var filename = $"aurion-history-{lang}-{stamp}.xlsx";
        var dest = Path.Combine(Paths.Exports, filename);
        File.WriteAllBytes(dest, ZipStore(files));
        return new Built(filename, dest, locale, files);
    }

    /* ---------------------------------------------------------- helpers */

    private static byte[] Utf8(string s) => new UTF8Encoding(false).GetBytes(s);

    /// <summary>`a ?? ""` - null and undefined only, not falsiness.</summary>
    private static JsonNode? Coalesce(JsonNode? n) =>
        n is null || n.GetValueKind() == JsonValueKind.Null ? JsonValue.Create("") : n.DeepClone();

    private static JsonNode Or(string s, string fallback) =>
        JsonValue.Create(s.Length > 0 ? s : fallback)!;

    private static string Slice(string s, int n) => s.Length <= n ? s : s[..n];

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

    public static double ToNumber(JsonNode? n)
    {
        if (n is not JsonValue v) return n is null ? double.NaN : double.NaN;
        if (v.TryGetValue<long>(out var l)) return l;
        if (v.TryGetValue<double>(out var d)) return d;
        if (v.TryGetValue<int>(out var i)) return i;
        if (v.TryGetValue<decimal>(out var m)) return (double)m;
        if (v.TryGetValue<bool>(out var b)) return b ? 1 : 0;
        if (v.TryGetValue<string>(out var s))
        {
            var t = s.Trim();
            if (t.Length == 0) return 0;
            return double.TryParse(t, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var ds) ? ds : double.NaN;
        }
        return double.NaN;
    }

    private static string JsString(JsonNode? n)
    {
        if (n is null) return "";
        try
        {
            return n.GetValueKind() switch
            {
                JsonValueKind.String => n.GetValue<string>(),
                JsonValueKind.Null => "",          // String(s ?? "") - null becomes ""
                JsonValueKind.True => "true",
                JsonValueKind.False => "false",
                JsonValueKind.Number => JsJson.NumberToString(ToNumber(n)),
                JsonValueKind.Object => "[object Object]",
                /* String(array) is Array.prototype.join(","), NOT JSON:
                   String(["a"]) is "a", not "[\"a\"]". A null or an
                   undefined element joins as an empty string, and a
                   nested array is flattened by the same rule. */
                JsonValueKind.Array => string.Join(",",
                    ((JsonArray)n).Select(e => e is null ? "" : JsString(e))),
                _ => n.ToJsonString(),
            };
        }
        catch
        {
            return "";
        }
    }
}
