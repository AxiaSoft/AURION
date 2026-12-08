import React, { useEffect, useRef, useState } from "react";
import {
  Glass,
  Button,
  Input,
  Progress,
  SegmentedControl,
  Select,
  Switch,
} from "glisse";
import { store, t, hasKey, fmt, fmtNum, clsPnl } from "../store";
import { useDesk, KpiTile, SymbolPicker } from "../shared";
import { Icon, glisseIcon } from "../icons";

/* ===========================================================================
   8. BACKTEST (`backtest`)
   =========================================================================== */

const TIMEFRAMES = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"];

function drawSimpleCurve(canvas: HTMLCanvasElement | null, values: number[]) {
  if (!canvas || !values.length) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 640;
  const h = canvas.clientHeight || 220;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  if (typeof ctx.scale === "function") ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(1e-6, max - min);
  const pad = 16;

  const accent =
    getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#1fb978";

  ctx.beginPath();
  values.forEach((v, i) => {
    const x = pad + (i / Math.max(1, values.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / range) * (h - pad * 2);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.2;
  ctx.stroke();
}

export function BacktestView() {
  const s = useDesk();
  const stItems: any[] =
    Array.isArray(s.snap?.strategy?.items) && s.snap.strategy.items.length
      ? s.snap.strategy.items
      : [
          { name: "ema_rsi", kind: "builtin" },
          { name: "price_action", kind: "builtin" },
          { name: "atr_breakout", kind: "builtin" },
        ];

  const [symbol, setSymbol] = useState(() => store.defaultSymbol());
  const [timeframe, setTimeframe] = useState(() => s.timeframe || "M15");
  const [stratKey, setStratKey] = useState(() => {
    const first = stItems[0] || { name: "ema_rsi", kind: "builtin" };
    return `${first.kind || "builtin"}:${first.name}`;
  });
  const [exporting, setExporting] = useState(false);

  const curveRef = useRef<HTMLCanvasElement | null>(null);
  const bt = s.backtest || s.snap?.backtest || {};
  const running = Boolean(s.btBusy || bt.running);
  const curve: number[] = Array.isArray(bt.equity_curve)
    ? bt.equity_curve.map(Number).filter(Number.isFinite)
    : [];

  useEffect(() => {
    if (curve.length && curveRef.current) {
      drawSimpleCurve(curveRef.current, curve);
    }
  }, [curve.length, bt, s.themeRev]);

  const propAllowed = store.licFeat("prop");
  const propEnabled = propAllowed && s.btProp;

  const setSpan = (span: string) => {
    const now = new Date();
    const to = now.toISOString().slice(0, 10);
    let from = "";
    if (span === "1w") {
      from = new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10);
    } else if (span === "1m") {
      from = new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10);
    } else if (span === "3m") {
      from = new Date(now.getTime() - 90 * 86400000).toISOString().slice(0, 10);
    }
    store.update({
      btSpan: span,
      btFrom: span === "all" ? "" : from || s.btFrom,
      btTo: span === "all" ? "" : to,
    });
  };

  const handleRun = () => {
    const [kind, name] = stratKey.includes(":") ? stratKey.split(":") : ["builtin", stratKey];
    store.runBacktest({
      symbol,
      timeframe,
      kind,
      name,
      from: s.btSpan === "all" ? undefined : s.btFrom || undefined,
      to: s.btSpan === "all" ? undefined : s.btTo || undefined,
      prop: propEnabled,
    });
  };

  const handleExportPdf = async () => {
    if (!window.AurionBtPdf?.export || !bt?.ok) return;
    setExporting(true);
    try {
      const blob = await window.AurionBtPdf.export(bt);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `aurion-backtest-${symbol}-${timeframe}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      store.toast(t("bt.pdf_done"));
    } catch {
      store.toast(t("bt.pdf_failed"));
    } finally {
      setExporting(false);
    }
  };

  const trades: any[] = Array.isArray(bt.trades) ? bt.trades : [];

  return (
    <div className="aur-page">
      {/* Configuration Card */}
      <div className="aur-surface aur-card">
        <div className="aur-card-head">
          <div className="aur-card-title-row">
            <Icon name="flask" className="aur-accent-text" />
            <h3>{t("nav.backtest")}</h3>
          </div>
          <div className="aur-row-actions">
            <Button
              size="sm"
              icon={glisseIcon("gear")}
              onClick={() => store.show("settings", { focus: "robot", from: "backtest" })}
            >
              {t("settings.robot") || t("nav.settings")}
            </Button>
            {propAllowed ? (
              <Button
                size="sm"
                icon={glisseIcon("shield")}
                onClick={() => store.show("prop", { focus: "prop", from: "backtest" })}
              >
                {t("nav.prop")}
              </Button>
            ) : null}
          </div>
        </div>

        <div className="aur-form-grid">
          <div className="aur-field-block">
            <label className="aur-label">{t("markets.symbol")}</label>
            <SymbolPicker value={symbol} onChange={setSymbol} />
          </div>

          <div className="aur-field-block">
            <label className="aur-label">{t("markets.timeframe") || "Timeframe"}</label>
            <Select
              value={timeframe}
              onValueChange={setTimeframe}
              items={TIMEFRAMES.map((tf) => ({ value: tf, label: tf }))}
              aria-label="Timeframe"
            />
          </div>

          <div className="aur-field-block">
            <label className="aur-label">{t("nav.strategies")}</label>
            <Select
              value={stratKey}
              onValueChange={setStratKey}
              items={stItems.map((it) => {
                const k = `${it.kind || "builtin"}:${it.name}`;
                return { value: k, label: it.title || it.name };
              })}
              aria-label={t("nav.strategies")}
            />
          </div>
        </div>

        <div className="aur-two-col">
          <div className="aur-field-block">
            <label className="aur-label">{t("bt.period") || "Period"}</label>
            <SegmentedControl
              size="sm"
              value={s.btSpan}
              onValueChange={setSpan}
              items={[
                { value: "all", label: t("bt.span_all") || "All" },
                { value: "1w", label: "1W" },
                { value: "1m", label: "1M" },
                { value: "3m", label: "3M" },
                { value: "custom", label: t("bt.span_custom") || "Custom" },
              ]}
            />
          </div>

          {propAllowed ? (
            <div className="aur-field-block">
              <div className="aur-switch-row">
                <span>{t("bt.use_prop") || t("nav.prop")}</span>
                <Switch
                  checked={propEnabled}
                  onCheckedChange={(on) => {
                    try {
                      localStorage.setItem("aurion.btProp", on ? "1" : "0");
                    } catch {}
                    store.update({ btProp: on });
                  }}
                  aria-label={t("nav.prop")}
                />
              </div>
            </div>
          ) : null}
        </div>

        {s.btSpan === "custom" ? (
          <div className="aur-two-fields" dir="ltr">
            <Input
              size="sm"
              value={s.btFrom}
              onValueChange={(v) => store.update({ btFrom: v })}
              placeholder="YYYY-MM-DD"
              aria-label="From date"
            />
            <Input
              size="sm"
              value={s.btTo}
              onValueChange={(v) => store.update({ btTo: v })}
              placeholder="YYYY-MM-DD"
              aria-label="To date"
            />
          </div>
        ) : null}

        <div className="aur-row-actions">
          <Button
            variant="filled"
            size="lg"
            loading={running}
            icon={glisseIcon("play")}
            onClick={handleRun}
          >
            {t("bt.run")}
          </Button>
          {running ? (
            <Button
              destructive
              size="lg"
              disabled={s.btCancelling}
              icon={glisseIcon("close")}
              onClick={() => store.cancelBacktest()}
            >
              {t("common.cancel")}
            </Button>
          ) : null}
          {bt.ok && !running ? (
            <Button
              size="lg"
              loading={exporting}
              icon={glisseIcon("download")}
              onClick={handleExportPdf}
            >
              {t("bt.export_pdf") || "PDF"}
            </Button>
          ) : null}
        </div>

        {running ? (
          <div className="aur-meter-block">
            <div className="aur-field-label-row">
              <span>{s.btCancelling ? t("bt.cancelling") : t("bt.running")}</span>
              <b className="mono">{Math.round(Number(bt.progress || 0) * 100)}%</b>
            </div>
            <Progress value={Math.round(Number(bt.progress || 0) * 100)} max={100} />
          </div>
        ) : null}
      </div>

      {/* Results Summary + Equity Curve */}
      {bt.ok && !running ? (
        <>
          <div className="aur-kpi-grid">
            <KpiTile
              label={t("bt.net") || t("history.net")}
              value={fmt(bt.net_profit ?? bt.net ?? 0, 2)}
              tone={clsPnl(bt.net_profit ?? bt.net)}
            />
            <KpiTile
              label={t("bt.winrate") || t("history.winrate")}
              value={`${fmt(Number(bt.win_rate ?? 0) * (Number(bt.win_rate) <= 1 ? 100 : 1), 1)}%`}
            />
            <KpiTile
              label={t("bt.trades") || t("history.trades")}
              value={fmtNum(bt.total_trades ?? trades.length, 0)}
            />
            <KpiTile
              label={t("bt.dd")}
              value={fmt(bt.max_drawdown ?? bt.drawdown ?? 0, 2)}
              tone="down"
            />
          </div>

          {bt.prop ? (
            <Glass className="aur-card">
              <div className="aur-card-head">
                <div className="aur-card-title-row">
                  <Icon name="shield" className="aur-accent-text" />
                  <h3>{t("bt.prop_result")}</h3>
                </div>
                <span
                  className={`aur-side-pill is-${
                    bt.prop.passed ? "buy" : bt.prop.locked ? "sell" : "flat"
                  }`}
                >
                  {bt.prop.passed
                    ? t("bt.prop_passed")
                    : bt.prop.locked
                    ? t("bt.prop_failed")
                    : t("bt.prop_survived")}
                </span>
              </div>
              {bt.prop_stopped ? (
                <p className="aur-warn-text">
                  {t("bt.prop_halted", {
                    why: bt.prop_stopped.why || "",
                    at: bt.prop_stopped.at || "",
                  })}
                </p>
              ) : null}
            </Glass>
          ) : null}

          {curve.length ? (
            <Glass className="aur-card">
              <div className="aur-card-head">
                <h3>{t("bt.equity_curve") || "Equity Curve"}</h3>
              </div>
              <div className="aur-curve-box" data-glisse-backdrop="">
                <canvas id="bt-curve" ref={curveRef} className="aur-curve-cv" />
              </div>
            </Glass>
          ) : null}

          {trades.length ? (
            <Glass className="aur-card">
              <div className="aur-card-head">
                <h3>
                  {t("history.trades")} ({trades.length})
                </h3>
              </div>
              <div className="aur-table-wrap">
                <table className="aur-table">
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      <th scope="col">{t("table.side")}</th>
                      <th scope="col">{t("table.volume")}</th>
                      <th scope="col">{t("table.open")}</th>
                      <th scope="col">{t("table.close") || "Exit"}</th>
                      <th scope="col">{t("table.profit")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trades.slice(0, 120).map((tr: any, i: number) => {
                      const pnl = Number(tr.pnl ?? tr.profit ?? tr.net ?? 0);
                      return (
                        <tr key={i}>
                          <td className="mono">{i + 1}</td>
                          <td>
                            <span
                              className={`aur-side-pill is-${
                                String(tr.side || tr.type).toLowerCase() === "sell" ? "sell" : "buy"
                              }`}
                            >
                              {String(tr.side || tr.type || "").toUpperCase()}
                            </span>
                          </td>
                          <td className="mono">{fmt(tr.volume ?? tr.lots ?? 0.01, 2)}</td>
                          <td className="mono">{store.fmtPrice(tr.entry ?? tr.price_open, symbol)}</td>
                          <td className="mono">{store.fmtPrice(tr.exit ?? tr.price_close, symbol)}</td>
                          <td className={`mono ${clsPnl(pnl)}`}>
                            <b>
                              {pnl > 0 ? "+" : ""}
                              {fmt(pnl, 2)}
                            </b>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Glass>
          ) : null}
        </>
      ) : bt.error ? (
        <Glass className="aur-card">
          <p className="aur-err">{bt.error}</p>
        </Glass>
      ) : null}
    </div>
  );
}

/* ===========================================================================
   9. TRADE HISTORY & ANALYTICS (`history`)
   =========================================================================== */

export function HistoryView() {
  const s = useDesk();
  const pnlHostRef = useRef<HTMLDivElement | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    store.loadHistory();
  }, []);

  const modes: Array<{ id: string; label?: string }> =
    typeof window.PNL?.modes === "function"
      ? window.PNL.modes()
      : [{ id: "equity", label: "Equity" }];

  useEffect(() => {
    const host = pnlHostRef.current;
    if (!host || !window.PNL) return;
    try {
      const series = window.PNL.series(s.histRaw || []);
      window.PNL.paint(host, series, s.pnlMode);
    } catch {}
  }, [s.histRaw, s.pnlMode, s.themeRev, s.lang]);

  const raw = s.histRaw || [];
  let net = 0;
  let wins = 0;
  for (const r of raw) {
    const v = Number(r.net ?? r.profit ?? 0);
    net += v;
    if (v >= 0) wins++;
  }
  const winRate = raw.length ? (wins / raw.length) * 100 : 0;

  const exportPdf = async () => {
    if (!raw.length) {
      store.toast(t("status.no_history"));
      return;
    }
    if (!window.AurionBtPdf?.export) return;
    setExporting(true);
    try {
      const blob = await window.AurionBtPdf.export({
        ok: true,
        net_profit: net,
        win_rate: winRate / 100,
        total_trades: raw.length,
        trades: raw,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `aurion-history-${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      store.toast(t("bt.pdf_done"));
    } catch {
      store.toast(t("bt.pdf_failed"));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="aur-page">
      <div className="aur-kpi-grid">
        <KpiTile
          label={t("history.net")}
          value={`${net > 0 ? "+" : ""}${fmt(net, 2)}`}
          tone={clsPnl(net)}
          icon="chart"
        />
        <KpiTile label={t("history.winrate")} value={`${fmt(winRate, 1)}%`} icon="spark" />
        <KpiTile label={t("history.trades")} value={fmtNum(raw.length, 0)} icon="book" />
      </div>

      {/* PNL Analytics Card */}
      <div className="aur-surface aur-card">
        <div className="aur-card-head">
          <h3>{t("history.analytics") || t("nav.history")}</h3>
          <Button
            size="sm"
            loading={exporting}
            icon={glisseIcon("download")}
            onClick={exportPdf}
          >
            {t("bt.export_pdf") || "PDF"}
          </Button>
        </div>

        {modes.length > 1 ? (
          <SegmentedControl
            size="sm"
            value={s.pnlMode}
            onValueChange={(m) => {
              try {
                localStorage.setItem("aurion.history.pnl.mode", m);
              } catch {}
              store.update({ pnlMode: m });
            }}
            items={modes.slice(0, 6).map((m) => ({
              value: m.id,
              label: hasKey("pnl." + m.id) ? t("pnl." + m.id) : m.label || m.id,
            }))}
          />
        ) : null}

        <div id="h-pnl" ref={pnlHostRef} className="aur-pnl-host" data-glisse-backdrop="" />
      </div>

      {/* Closed Deals Statement Table */}
      <Glass className="aur-card">
        <div className="aur-card-head">
          <h3>{t("nav.history")}</h3>
        </div>
        {raw.length ? (
          <div className="aur-table-wrap" id="h-body">
            <table className="aur-table">
              <thead>
                <tr>
                  <th scope="col">{t("table.time") || "Time"}</th>
                  <th scope="col">{t("table.symbol")}</th>
                  <th scope="col">{t("table.side")}</th>
                  <th scope="col">{t("table.volume")}</th>
                  <th scope="col">{t("table.open")}</th>
                  <th scope="col">{t("table.close") || "Close"}</th>
                  <th scope="col">{t("table.profit")}</th>
                </tr>
              </thead>
              <tbody>
                {raw.map((row: any, i: number) => {
                  const v = Number(row.net ?? row.profit ?? 0);
                  const side = String(row.type || row.side || "buy").toLowerCase();
                  return (
                    <tr key={row.ticket || i}>
                      <td className="mono aur-dim">{row.ts || row.time || ""}</td>
                      <td className="mono">
                        <b>{row.symbol || ""}</b>
                      </td>
                      <td>
                        <span
                          className={`aur-side-pill is-${side.includes("sell") ? "sell" : "buy"}`}
                        >
                          {side.toUpperCase()}
                        </span>
                      </td>
                      <td className="mono">{fmt(row.volume, 2)}</td>
                      <td className="mono">{store.fmtPrice(row.price_open, row.symbol)}</td>
                      <td className="mono">{store.fmtPrice(row.price, row.symbol)}</td>
                      <td className={`mono ${clsPnl(v)}`}>
                        <b>
                          {v > 0 ? "+" : ""}
                          {fmt(v, 2)}
                        </b>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="aur-empty">
            <Icon name="book" className="aur-empty-ic" />
            <span>{t("status.no_history")}</span>
          </div>
        )}
      </Glass>
    </div>
  );
}
