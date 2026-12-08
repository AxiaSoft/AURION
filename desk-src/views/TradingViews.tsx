import React, { useEffect, useRef, useState } from "react";
import {
  Glass,
  Button,
  Input,
  SegmentedControl,
  Stepper,
  Switch,
} from "glisse";
import { store, t, hasKey, fmt, fmtNum, fmtMoney, clsPnl, getAPI, getCandleChart } from "../store";
import { useDesk, KpiTile, PositionsTable, SymbolPicker } from "../shared";
import { Icon, glisseIcon } from "../icons";

/* ===========================================================================
   1. COMMAND CENTRE (`command`)
   =========================================================================== */

function getGateSlides(snap: any, mt5Up: boolean, eaUp: boolean, symbol: string, timeframe: string) {
  const raw = snap?.gates;
  if (Array.isArray(raw) && raw.length) {
    return raw.map((slide: any) => {
      const g = { ...(slide || {}) };
      if (mt5Up || eaUp) {
        g.mt5 = true;
        g.reasons = (g.reasons || []).filter((r: string) => r !== "mt5_down");
        if (!g.who || g.who === "nobody") g.who = g.ready ? "robot" : "manual";
      } else {
        g.mt5 = false;
        g.who = "nobody";
        if (!(g.reasons || []).includes("mt5_down")) g.reasons = ["mt5_down", ...(g.reasons || [])];
      }
      return g;
    });
  }
  const st = snap?.strategy || {};
  const enabledList = (st.items || []).filter((x: any) => x.enabled);
  const ready = Boolean((mt5Up || eaUp) && st.auto_trade && !snap?.kill_switch && enabledList.length);
  return [
    {
      symbol,
      timeframe,
      who: ready ? "robot" : mt5Up || eaUp ? "manual" : "nobody",
      ready,
      mt5: mt5Up || eaUp,
      auto_trade: Boolean(st.auto_trade),
      strategies: enabledList.map((x: any) => x.name),
      kill: Boolean(snap?.kill_switch),
      prop: Boolean(snap?.prop?.enabled),
      prop_locked: Boolean(snap?.prop?.locked),
      ai_gate: st.require_ai_agree !== false,
      reasons: [],
    },
  ];
}

function gateReasonLabel(code: string): string {
  const r = String(code || "");
  if (r === "freemium_trade_limit") {
    const L = store.licObj();
    return t("lock.auto_left", {
      left: L.bot_remaining ?? "\u2014",
      limit: L.bot_limit ?? "\u2014",
      h: L.bot_window_hours || 5,
    });
  }
  const key = "gate.r_" + r;
  if (hasKey(key)) return t(key);
  return t("gate.r_unknown", { code: r });
}

export function CommandView() {
  const s = useDesk();
  const snap = s.snap || {};
  const mt = snap.mt5 || {};
  const acc = mt.account || snap.account || {};
  const currency = acc.currency || "USD";
  const agents = store.liveAgents();
  const positions = store.allPositions();
  const mt5Up = store.mt5Live();
  const eaUp = store.eaLive();

  const slides = getGateSlides(snap, mt5Up, eaUp, s.symbol, s.timeframe);
  const slideIdx = Math.min(s.gateSlide, Math.max(0, slides.length - 1));
  const gate = slides[slideIdx] || slides[0] || {};
  const who = gate.who || "nobody";

  const gateChecks: Array<[string, boolean, string]> = [
    ["mt5", Boolean(gate.mt5), t("gate.mt5")],
    ["auto", Boolean(gate.auto_trade), t("gate.auto")],
    ["st", Boolean((gate.strategies || []).length), t("gate.strategies")],
    ["kill", !gate.kill, t("gate.kill_ok")],
    ["prop", !(gate.prop && gate.prop_locked), gate.prop ? t("gate.prop_ok") : t("gate.prop_off")],
    ["ai", !(gate.reasons || []).includes("ai_low"), gate.ai_gate ? t("gate.ai_on") : t("gate.ai_off")],
  ];

  const toggleAutoTrade = async (next: boolean) => {
    const r = await getAPI()!.post("/api/auto", { auto_trade: next });
    if (r && r.ok === false) store.toast(r.error || t("errors.generic"));
    else await store.refresh(false);
  };

  return (
    <div className="aur-page">
      {/* Top KPI Row */}
      <div className="aur-kpi-grid">
        <KpiTile
          label={t("kpi.balance")}
          value={acc.balance != null ? `${fmt(acc.balance, 2)} ${currency}` : "\u2014"}
          sub={acc.server ? `${acc.server}${acc.login ? ` · #${acc.login}` : ""}` : t("status.mt5_down")}
          icon="building"
        />
        <KpiTile
          label={t("kpi.equity")}
          value={acc.equity != null ? `${fmt(acc.equity, 2)} ${currency}` : "\u2014"}
          sub={
            acc.margin_free != null
              ? `${t("kpi.free_margin")}: ${fmt(acc.margin_free, 2)} ${currency}`
              : undefined
          }
          icon="pulse"
        />
        <KpiTile
          label={t("kpi.open_pnl")}
          value={
            acc.profit != null
              ? `${Number(acc.profit) > 0 ? "+" : ""}${fmt(acc.profit, 2)} ${currency}`
              : "0.00"
          }
          tone={clsPnl(acc.profit)}
          sub={`${positions.length} ${t("kpi.positions")}`}
          icon="chart"
        />
        <KpiTile
          label={t("nav.prop")}
          value={
            snap.prop?.enabled
              ? snap.prop?.locked
                ? t("risk.locked")
                : `${fmt(snap.prop?.daily_pl_pct || 0, 2)}%`
              : t("common.off")
          }
          tone={snap.prop?.locked ? "down" : clsPnl(snap.prop?.daily_pl_pct)}
          sub={
            snap.prop?.profile?.id
              ? `${t("risk.preset")}: ${snap.prop.profile.id}`
              : t("risk.prop_guard")
          }
          icon="shield"
        />
      </div>

      {/* Main Two-Column Grid: Who Trades Gate + Live EA Agents */}
      <div className="aur-two-col">
        <div className="aur-surface aur-card">
          <div className="aur-card-head">
            <div className="aur-who-head">
              <span className={`aur-who-badge is-${who}`}>
                <Icon name={who === "robot" ? "bolt" : who === "manual" ? "user" : "sad"} size={20} />
              </span>
              <div>
                <p className="aur-eyebrow">{t("gate.title")}</p>
                <h3 className="aur-who-title">{t("gate.who_" + who)}</h3>
              </div>
            </div>
            <div className="aur-head-end">
              {gate.symbol ? (
                <span className="aur-badge mono">
                  {gate.symbol}
                  {gate.timeframe ? ` · ${gate.timeframe}` : ""}
                </span>
              ) : null}
              <span className={`aur-status-pill ${gate.ready ? "is-live" : "is-idle"}`}>
                <i className="aur-dot" />
                {gate.ready ? t("gate.armed") : t("gate.idle")}
              </span>
            </div>
          </div>

          {slides.length > 1 ? (
            <div className="aur-slide-bar">
              <Button
                size="sm"
                aria-label={t("common.prev")}
                icon={glisseIcon("back")}
                onClick={() =>
                  store.update({ gateSlide: (slideIdx - 1 + slides.length) % slides.length })
                }
              />
              <span className="mono aur-dim">
                {slideIdx + 1} / {slides.length}
              </span>
              <Button
                size="sm"
                aria-label={t("common.next")}
                icon={glisseIcon("chevron")}
                onClick={() => store.update({ gateSlide: (slideIdx + 1) % slides.length })}
              />
            </div>
          ) : null}

          <div className="aur-gate-chips">
            {gateChecks.map(([id, ok, label]) => (
              <div key={id} className={`aur-gate-chip ${ok ? "is-ok" : "is-bad"}`}>
                <Icon name={ok ? "check" : "close"} size={15} />
                <span>{label}</span>
              </div>
            ))}
          </div>

          <ul className="aur-gate-reasons">
            {(gate.reasons || []).length ? (
              (gate.reasons || []).map((r: string, idx: number) => (
                <li key={idx}>{gateReasonLabel(r)}</li>
              ))
            ) : (
              <li className="is-ready">{t("gate.ready")}</li>
            )}
          </ul>

          <div className="aur-card-foot-row">
            <div className="aur-switch-row">
              <span>{t("strategies.auto_trade")}</span>
              <Switch
                checked={Boolean(snap.strategy?.auto_trade)}
                onCheckedChange={toggleAutoTrade}
                aria-label={t("strategies.auto_trade")}
              />
            </div>
            <Button
              size="sm"
              icon={glisseIcon("code")}
              onClick={() => store.show("strategies")}
            >
              {t("nav.strategies")}
            </Button>
          </div>
        </div>

        <div className="aur-surface aur-card">
          <div className="aur-card-head">
            <div className="aur-card-title-row">
              <Icon name="layers" className="aur-accent-text" />
              <h3>{t("nav.charts")}</h3>
            </div>
            <Button size="sm" icon={glisseIcon("layers")} onClick={() => store.show("charts")}>
              {t("charts.open_all") || t("nav.charts")}
            </Button>
          </div>

          {agents.length ? (
            <div className="aur-agent-list">
              {agents.map((ag: any, idx: number) => {
                const tk = (snap.ticks && snap.ticks[ag.symbol]) || {};
                return (
                  <div
                    key={`${ag.chart_id || idx}-${ag.symbol}`}
                    className="aur-agent-row"
                    onClick={() => store.openChartDesk(ag.symbol, ag.timeframe)}
                  >
                    <div className="aur-agent-main">
                      <b className="mono">{ag.symbol}</b>
                      <span className="aur-badge mono">{ag.timeframe || "M15"}</span>
                    </div>
                    <div className="aur-agent-quote mono">
                      <span>{tk.bid ? store.fmtPrice(tk.bid, ag.symbol) : "\u2014"}</span>
                      <span className="aur-dim">/</span>
                      <span>{tk.ask ? store.fmtPrice(tk.ask, ag.symbol) : "\u2014"}</span>
                    </div>
                    <Button
                      size="sm"
                      aria-label={`${t("markets.open_chart")} ${ag.symbol}`}
                      icon={glisseIcon("chart")}
                      onClick={(e) => {
                        e.stopPropagation();
                        store.openChartDesk(ag.symbol, ag.timeframe);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="aur-empty">
              <Icon name="pulse" className="aur-empty-ic" />
              <span>{t("charts.wait_ea")}</span>
            </div>
          )}
        </div>
      </div>

      {/* Open Positions Card */}
      <div className="aur-surface aur-card">
        <div className="aur-card-head">
          <div className="aur-card-title-row">
            <Icon name="bolt" className="aur-accent-text" />
            <h3>{t("exec.open_positions")}</h3>
          </div>
          {positions.length > 0 ? (
            <Button
              size="sm"
              destructive
              icon={glisseIcon("close")}
              onClick={() => store.flattenAll("command")}
            >
              {t("exec.close_all")}
            </Button>
          ) : null}
        </div>
        <PositionsTable id="cmd-pos" positions={positions} showClose />
      </div>
    </div>
  );
}

/* ===========================================================================
   2. LIVE MARKETS & ORDER TICKET (`markets`)
   =========================================================================== */

const TIMEFRAMES = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"];

export function OrderTicketPanel({ symbol }: { symbol: string }) {
  const s = useDesk();
  const tk = s.ticket;
  const tick = (s.snap?.ticks && s.snap.ticks[symbol]) || {};
  const bounds = store.lotBounds(symbol);
  const [sending, setSending] = useState<"buy" | "sell" | null>(null);

  const volNum = Number(tk.volume) || bounds.min;
  const slNum = Number(tk.sl) || 0;
  const tpNum = Number(tk.tp) || 0;
  const priceNum = Number(tk.price) || 0;
  const isPending = tk.type === "limit" || tk.type === "stop";

  const updateTicket = (patch: Partial<typeof tk>) => {
    const next = { ...tk, ...patch };
    store.update({ ticket: next });
    if (patch.volume !== undefined) {
      const v = Number(patch.volume);
      if (v > 0) {
        try {
          localStorage.setItem("aurion.lot", String(v));
        } catch {}
      }
    }
  };

  // Risk & margin calculation
  const spec = store.specFor(symbol);
  const refPrice = isPending ? priceNum : Number(tick.ask || tick.bid || 0);
  const riskLine = (() => {
    if (!spec || !(volNum > 0) || !(refPrice > 0)) return null;
    const tickSize = Number(spec.tick_size || 0);
    const tickVal = Number(spec.tick_value || 0);
    if (!(tickSize > 0) || !(tickVal > 0)) return null;
    const parts: string[] = [];
    if (slNum > 0) {
      const pts = Math.abs(refPrice - slNum) / tickSize;
      const loss = pts * tickVal * volNum;
      parts.push(`SL: ${fmtNum(pts, 0)} pts (-${fmtMoney(loss, spec.currency)})`);
    }
    if (tpNum > 0) {
      const pts = Math.abs(tpNum - refPrice) / tickSize;
      const gain = pts * tickVal * volNum;
      parts.push(`TP: ${fmtNum(pts, 0)} pts (+${fmtMoney(gain, spec.currency)})`);
    }
    return parts.length ? parts.join(" · ") : null;
  })();

  const fire = async (side: "buy" | "sell") => {
    setSending(side);
    const orderType = isPending ? `${side}_${tk.type}` : "";
    await store.sendOrder({
      side,
      symbol,
      volume: volNum,
      sl: slNum,
      tp: tpNum,
      orderType,
      price: isPending ? priceNum : 0,
    });
    setSending(null);
  };

  return (
    <div className="aur-surface aur-card aur-ticket" id="chart-ticket">
      <div className="aur-card-head">
        <div className="aur-card-title-row">
          <Icon name="bolt" className="aur-accent-text" />
          <h3>{symbol || t("markets.symbol")}</h3>
        </div>
        <span className="mono aur-dim" id="tick-spread">
          {tick.spread != null ? `${t("markets.spread")}: ${tick.spread}` : ""}
        </span>
      </div>

      <SegmentedControl
        size="sm"
        value={tk.type}
        onValueChange={(val) => updateTicket({ type: val as any })}
        items={[
          { value: "market", label: t("exec.market") },
          { value: "limit", label: t("exec.limit") },
          { value: "stop", label: t("exec.stop") },
        ]}
      />

      {/* Lot Volume with Glisse Stepper + numeric readout */}
      <div className="aur-field-block">
        <div className="aur-field-label-row">
          <label htmlFor="ct-vol">{t("exec.volume")}</label>
          <span className="mono aur-val-pill">{fmt(volNum, bounds.dp)}</span>
        </div>
        <div className="aur-stepper-row">
          <div className="aur-flex-1" dir="ltr">
            <Input
              id="ct-vol"
              size="sm"
              value={tk.volume}
              onValueChange={(val) => updateTicket({ volume: val })}
              aria-label={t("exec.volume")}
            />
          </div>
          <Stepper
            size="sm"
            value={volNum}
            min={bounds.min}
            max={bounds.max}
            step={bounds.step}
            onValueChange={(v) => updateTicket({ volume: String(Number(v.toFixed(bounds.dp))) })}
            aria-label={t("exec.volume")}
          />
        </div>
      </div>

      {isPending ? (
        <div className="aur-field-block" id="ct-entry-row">
          <div className="aur-field-label-row">
            <label htmlFor="ct-price">{t("exec.entry")}</label>
            <Button
              size="sm"
              tint={s.pickLevel === "price" ? "var(--accent)" : undefined}
              icon={glisseIcon("target")}
              aria-label={t("exec.set_entry")}
              onClick={() =>
                store.update({ pickLevel: s.pickLevel === "price" ? null : "price" })
              }
            />
          </div>
          <div dir="ltr">
            <Input
              id="ct-price"
              size="sm"
              clearable
              value={tk.price}
              onValueChange={(val) => updateTicket({ price: val })}
              placeholder={t("exec.chart_click")}
              aria-label={t("exec.entry")}
            />
          </div>
        </div>
      ) : null}

      <div className="aur-two-fields">
        <div className="aur-field-block">
          <div className="aur-field-label-row">
            <label htmlFor="ct-sl" className="down">
              {t("exec.sl")}
            </label>
            <Button
              size="sm"
              tint={s.pickLevel === "sl" ? "var(--accent)" : undefined}
              icon={glisseIcon("target")}
              aria-label={t("exec.set_sl")}
              onClick={() => store.update({ pickLevel: s.pickLevel === "sl" ? null : "sl" })}
            />
          </div>
          <div dir="ltr">
            <Input
              id="ct-sl"
              size="sm"
              clearable
              value={tk.sl}
              onValueChange={(val) => updateTicket({ sl: val })}
              placeholder={t("exec.chart_click")}
              aria-label={t("exec.sl")}
            />
          </div>
        </div>

        <div className="aur-field-block">
          <div className="aur-field-label-row">
            <label htmlFor="ct-tp" className="up">
              {t("exec.tp")}
            </label>
            <Button
              size="sm"
              tint={s.pickLevel === "tp" ? "var(--accent)" : undefined}
              icon={glisseIcon("target")}
              aria-label={t("exec.set_tp")}
              onClick={() => store.update({ pickLevel: s.pickLevel === "tp" ? null : "tp" })}
            />
          </div>
          <div dir="ltr">
            <Input
              id="ct-tp"
              size="sm"
              clearable
              value={tk.tp}
              onValueChange={(val) => updateTicket({ tp: val })}
              placeholder={t("exec.chart_click")}
              aria-label={t("exec.tp")}
            />
          </div>
        </div>
      </div>

      {riskLine ? (
        <p className="aur-sub mono" id="ct-risk">
          {riskLine}
        </p>
      ) : null}

      <div className="aur-trade-btns">
        <Button
          id="ct-sell"
          variant="filled"
          destructive
          size="lg"
          loading={sending === "sell"}
          onClick={() => fire("sell")}
        >
          <span className="aur-side-btn-inner">
            <span>{isPending ? t(`exec.sell_${tk.type}`) : t("exec.sell")}</span>
            <b className="mono" id="ct-bid">
              {tick.bid ? store.fmtPrice(tick.bid, symbol) : "\u2014"}
            </b>
          </span>
        </Button>

        <Button
          id="ct-buy"
          variant="filled"
          tint="#1fb978"
          size="lg"
          loading={sending === "buy"}
          onClick={() => fire("buy")}
        >
          <span className="aur-side-btn-inner">
            <span>{isPending ? t(`exec.buy_${tk.type}`) : t("exec.buy")}</span>
            <b className="mono" id="ct-ask">
              {tick.ask ? store.fmtPrice(tick.ask, symbol) : "\u2014"}
            </b>
          </span>
        </Button>
      </div>
    </div>
  );
}

export function enterCanvasGeometryFallback(cv: HTMLCanvasElement) {
  const rect = cv.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) return;
  const orig = cv.getBoundingClientRect.bind(cv);
  cv.getBoundingClientRect = () => {
    const r = orig();
    if (r.width > 0 && r.height > 0) return r;
    const w = cv.clientWidth || 760;
    const h = cv.clientHeight || 420;
    return {
      width: w,
      height: h,
      top: 0,
      left: 0,
      right: w,
      bottom: h,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  };
}

export function MarketsView() {
  const s = useDesk();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartInstRef = useRef<any>(null);
  const symbol = s.symbol || store.defaultSymbol();
  const timeframe = s.timeframe || "M15";
  const positions = store.allPositions();
  const symbols = store.liveSymbols();
  const ticks = s.snap?.ticks || {};

  useEffect(() => {
    store.loadCandles(symbol, timeframe);
  }, [symbol, timeframe]);

  useEffect(() => {
    const cv = canvasRef.current;
    const ChartCtor = getCandleChart();
    if (!cv || typeof ChartCtor !== "function") return;
    enterCanvasGeometryFallback(cv);
    let ch: any = null;
    try {
      ch = new ChartCtor(cv, {
        onPrice: (px: number) => {
          const pick = store.state.pickLevel;
          if (!pick || !Number.isFinite(px)) return;
          const formatted = px.toFixed(store.priceDigits(store.state.symbol));
          const cur = store.state.ticket;
          if (pick === "sl") store.update({ ticket: { ...cur, sl: formatted }, pickLevel: null });
          else if (pick === "tp") store.update({ ticket: { ...cur, tp: formatted }, pickLevel: null });
          else if (pick === "price")
            store.update({ ticket: { ...cur, price: formatted }, pickLevel: null });
        },
      });
      chartInstRef.current = ch;
    } catch {}
    return () => {
      if (ch && typeof ch.destroy === "function") {
        try {
          ch.destroy();
        } catch {}
      }
      chartInstRef.current = null;
    };
  }, []);

  useEffect(() => {
    const ch = chartInstRef.current;
    if (!ch) return;
    try {
      const spec = store.specFor(symbol);
      if (typeof ch.setPriceDp === "function") {
        ch.setPriceDp(spec && spec.digits !== undefined ? spec.digits : null);
      }
      if (typeof ch.setBars === "function") ch.setBars(s.candles || []);
      else if (typeof ch.setData === "function") ch.setData(s.candles || [], { symbol, timeframe });
      const tk = ticks[symbol];
      if (tk && typeof ch.setTick === "function") ch.setTick(tk);
      if (typeof ch.setLevels === "function") {
        ch.setLevels(positions.filter((p) => p.symbol === symbol));
      }
      if (typeof ch.setSignals === "function") {
        ch.setSignals(s.chartSignals || []);
      }
      if (typeof ch.setPending === "function") {
        const isPending = s.ticket.type === "limit" || s.ticket.type === "stop";
        ch.setPending({
          sl: Number(s.ticket.sl || 0),
          tp: Number(s.ticket.tp || 0),
          entry: isPending ? Number(s.ticket.price || 0) : 0,
          kind: isPending ? s.ticket.type : "",
        });
      }
      if (typeof ch.draw === "function") ch.draw();
    } catch {}
  }, [s.candles, s.chartSignals, positions, symbol, timeframe, s.ticket, s.themeRev, ticks]);

  const curTick = ticks[symbol] || {};

  return (
    <div className="aur-page">
      {/* Instrument & Timeframe Bar */}
      <div className="aur-surface aur-card aur-market-bar">
        <div className="aur-market-bar-start">
          <SymbolPicker
            value={symbol}
            onChange={(nextSym) => store.loadCandles(nextSym, timeframe)}
            size="sm"
          />
          <SegmentedControl
            size="sm"
            value={timeframe}
            onValueChange={(tf) => store.loadCandles(symbol, tf)}
            items={TIMEFRAMES.map((tf) => ({ value: tf, label: tf }))}
          />
        </div>
        <div className="aur-market-bar-end mono" id="tick-lbl">
          <span>
            {curTick.bid ? store.fmtPrice(curTick.bid, symbol) : "\u2014"} /{" "}
            {curTick.ask ? store.fmtPrice(curTick.ask, symbol) : "\u2014"}
          </span>
          <Button
            size="sm"
            icon={glisseIcon("layers")}
            onClick={() => store.openChartDesk(symbol, timeframe)}
          >
            {t("nav.charts")}
          </Button>
        </div>
      </div>

      {/* Main Chart + Order Ticket Grid */}
      <div className="aur-market-grid">
        <Glass className="aur-card aur-chart-card">
          <div className="chart-box aur-chart-canvas-host" data-glisse-backdrop="">
            <canvas id="cv" ref={canvasRef} className="aur-chart-cv" />
            {!s.candles.length ? (
              <div className="aur-chart-empty">
                <Icon name="pulse" size={24} />
                <span>{t("status.waiting_bars") || t("charts.wait_ea")}</span>
              </div>
            ) : null}
          </div>
        </Glass>

        <div className="aur-market-side">
          <OrderTicketPanel symbol={symbol} />

          {/* Watchlist */}
          <Glass className="aur-card">
            <div className="aur-card-head">
              <h3>{t("markets.watchlist") || t("markets.symbol")}</h3>
            </div>
            <div className="aur-watchlist">
              {symbols.map((it) => {
                const q = ticks[it.symbol] || {};
                const active = it.symbol === symbol;
                return (
                  <button
                    key={it.symbol}
                    type="button"
                    className={`aur-watch-row ${active ? "is-active" : ""}`}
                    onClick={() => store.loadCandles(it.symbol, it.timeframe || timeframe)}
                  >
                    <span className="mono">
                      <b>{it.symbol}</b>
                    </span>
                    <span className="mono aur-dim">
                      {q.bid ? store.fmtPrice(q.bid, it.symbol) : "\u2014"}
                    </span>
                  </button>
                );
              })}
            </div>
          </Glass>
        </div>
      </div>

      {/* Open Positions */}
      <div className="aur-surface aur-card">
        <div className="aur-card-head">
          <h3>{t("exec.open_positions")}</h3>
        </div>
        <PositionsTable id="mk-pos" positions={positions} showClose />
      </div>
    </div>
  );
}
