import React, { useEffect, useRef, useState } from "react";
import {
  Glass,
  Button,
  Progress,
  SearchField,
  SegmentedControl,
  Slider,
  Switch,
} from "glisse";
import { store, t, hasKey, fmt, clsPnl, getAPI, getCalendar, getCandleChart } from "../store";
import { enterCanvasGeometryFallback } from "./TradingViews";
import { useDesk, LockedUpgradeCard } from "../shared";
import { Icon, glisseIcon } from "../icons";

/* ===========================================================================
   3. AI INTELLIGENCE (`intelligence`)
   =========================================================================== */

export function IntelligenceView() {
  const s = useDesk();
  const snap = s.snap || {};
  const killed = Boolean(snap.kill_switch) && !s.aiKillSeen;

  if (killed) {
    return (
      <div className="aur-page aur-center-stage">
        <div className="aur-surface aur-card aur-kill-notice">
          <div className="aur-kill-ic">
            <Icon name="shield" size={32} />
          </div>
          <h3>{t("exec.kill_armed") || t("exec.kill")}</h3>
          <p className="aur-sub">{t("ai.kill_notice") || t("gate.r_kill_switch")}</p>
          <div className="aur-row-actions">
            <Button
              variant="filled"
              icon={glisseIcon("bolt")}
              onClick={() => store.toggleKillSwitch()}
            >
              {t("ai.disarm_kill") || t("exec.kill")}
            </Button>
            <Button
              variant="glass"
              onClick={() => store.update({ aiKillSeen: true })}
            >
              {t("ai.show_anyway") || t("common.continue")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const aiRoot = snap.ai || {};
  const bySymbol = aiRoot.by_symbol && typeof aiRoot.by_symbol === "object" ? aiRoot.by_symbol : {};
  const liveList = store.liveSymbols();
  const symbols = Object.keys(bySymbol).length
    ? Object.keys(bySymbol)
    : liveList.map((x) => x.symbol);
  const idx = Math.min(s.aiSlide, Math.max(0, symbols.length - 1));
  const curSym = symbols[idx] || s.symbol || "EURUSD";
  const ai = (curSym && bySymbol[curSym]) || aiRoot;
  const curTf =
    ai.timeframe ||
    liveList.find((x) => x.symbol === curSym)?.timeframe ||
    s.timeframe ||
    "M15";
  const analysisRoot = snap.analysis || {};
  const analysis = (analysisRoot.by_symbol && analysisRoot.by_symbol[curSym]) || analysisRoot;

  const confRaw = Number(ai.confidence ?? analysis.confidence ?? 0);
  const confPct = Math.round((confRaw <= 1 && confRaw >= 0 ? confRaw * 100 : confRaw) || 0);
  const minConfRaw = Number(snap.strategy?.min_ai_confidence ?? 0.35);
  const minConfPct = Math.round(minConfRaw <= 1 ? minConfRaw * 100 : minConfRaw);

  const dir = String(ai.direction || ai.bias || analysis.verdict || "neutral").toLowerCase();
  const regimeObj = ai.regime_obj || ai.regime;
  const regimeLabel =
    typeof regimeObj === "string" ? regimeObj : regimeObj?.name || t("ai.neutral") || "\u2014";
  const patternObj = ai.pattern_obj || ai.pattern;
  const patternLabel =
    typeof patternObj === "string" ? patternObj : patternObj?.name || "\u2014";

  const feats = ai.features && typeof ai.features === "object" ? Object.entries(ai.features) : [];
  const activity = Array.isArray(ai.activity || aiRoot.activity)
    ? (ai.activity || aiRoot.activity).slice(-16).reverse()
    : [];
  const reasons = Array.isArray(analysis.reasons) ? analysis.reasons : [];

  return (
    <div className="aur-page">
      {/* Header Slide Selector */}
      {symbols.length > 1 ? (
        <div className="aur-surface aur-card aur-market-bar">
          <SegmentedControl
            size="sm"
            value={curSym}
            onValueChange={(sym) => {
              const nextIdx = symbols.indexOf(sym);
              if (nextIdx >= 0) store.update({ aiSlide: nextIdx });
            }}
            items={symbols.map((sym) => ({ value: sym, label: sym }))}
          />
        </div>
      ) : null}

      {/* Headline Verdict & Confidence Meter */}
      <div className="aur-two-col">
        <div className="aur-surface aur-card">
          <div className="aur-card-head">
            <div>
              <p className="aur-eyebrow mono">
                {curSym} · {curTf}
              </p>
              <h3 className="aur-ai-verdict">
                {dir.toUpperCase()} · <span className="mono">{confPct}%</span>
              </h3>
            </div>
            <span
              className={`aur-side-pill is-${
                dir.includes("buy") || dir.includes("bull")
                  ? "buy"
                  : dir.includes("sell") || dir.includes("bear")
                  ? "sell"
                  : "flat"
              }`}
            >
              {dir.toUpperCase()}
            </span>
          </div>

          <div className="aur-meter-block">
            <div className="aur-field-label-row">
              <span>{t("ai.confidence")}</span>
              <b className="mono">
                {confPct}% / {minConfPct}%
              </b>
            </div>
            <Progress value={confPct} max={100} />
          </div>

          <div className="aur-kv-grid">
            <div className="aur-kv-item">
              <span>{t("ai.regime")}</span>
              <b id="ai-regime">{regimeLabel}</b>
            </div>
            <div className="aur-kv-item">
              <span>{t("ai.pattern")}</span>
              <b id="ai-pattern">{patternLabel}</b>
            </div>
            <div className="aur-kv-item">
              <span>{t("ai.samples")}</span>
              <b className="mono" id="ai-samples">
                {ai.samples ?? 0}
              </b>
            </div>
          </div>

          {ai.why || analysis.summary ? (
            <p className="aur-sub" id="ai-why">
              {ai.why || analysis.summary}
            </p>
          ) : null}

          {reasons.length ? (
            <ul className="aur-reason-list">
              {reasons.map((r: any, idx: number) => (
                <li key={idx}>{typeof r === "string" ? r : r.text || JSON.stringify(r)}</li>
              ))}
            </ul>
          ) : null}
        </div>

        {/* Live Features */}
        <Glass className="aur-card">
          <div className="aur-card-head">
            <div className="aur-card-title-row">
              <Icon name="spark" className="aur-accent-text" />
              <h3>{t("ai.features")}</h3>
            </div>
          </div>
          {feats.length ? (
            <div className="aur-feat-grid" id="ai-feat">
              {feats.slice(0, 18).map(([k, v]) => (
                <div key={k} className="aur-feat-row">
                  <span className="aur-dim">{k}</span>
                  <b className="mono">{fmt(v, 5)}</b>
                </div>
              ))}
            </div>
          ) : (
            <div className="aur-empty">
              <span>{t("status.ai_idle")}</span>
            </div>
          )}
        </Glass>
      </div>

      {/* AI Activity Feed */}
      <Glass className="aur-card">
        <div className="aur-card-head">
          <h3>{t("ai.activity") || t("nav.intelligence")}</h3>
        </div>
        {activity.length ? (
          <div className="aur-log-list" id="ai-feed">
            {activity.map((row: any, i: number) => (
              <div key={i} className="aur-log-row">
                <span className="mono aur-dim">{row.ts || ""}</span>
                <span>{row.text || row.msg || ""}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="aur-empty">
            <span>{t("status.ai_idle")}</span>
          </div>
        )}
      </Glass>
    </div>
  );
}

/* ===========================================================================
   4. ECONOMIC CALENDAR (`calendar`)
   =========================================================================== */

export function CalendarView() {
  const s = useDesk();
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    const cal = getCalendar();
    if (!el || !cal) return;
    try {
      if (typeof cal.mount === "function") {
        cal.mount(el, {
          onBacktest: (opts: any) => {
            if (opts && opts.from && opts.to) {
              store.update({ btSpan: "custom", btFrom: opts.from, btTo: opts.to });
              store.runBacktest({
                symbol: opts.symbol || store.defaultSymbol(),
                timeframe: opts.timeframe || s.timeframe || "M15",
                kind: "builtin",
                name: s.snap?.strategy?.name || "ema_rsi",
                from: opts.from,
                to: opts.to,
              });
            }
          },
        });
      } else if (typeof cal.render === "function") {
        cal.render(el);
      }
    } catch {}
  }, [s.lang]);

  return (
    <div className="aur-page">
      <div className="aur-surface aur-card">
        <div id="cal-root" ref={hostRef} className="aur-cal-host" />
      </div>
    </div>
  );
}

/* ===========================================================================
   5. STRATEGIES (`strategies`)
   =========================================================================== */

export function StrategiesView() {
  const s = useDesk();
  const st = s.snap?.strategy || {};
  const items: any[] =
    Array.isArray(st.items) && st.items.length
      ? st.items
      : [
          { name: "ema_rsi", enabled: false, last_action: "idle" },
          { name: "price_action", enabled: false, last_action: "idle" },
          { name: "atr_breakout", enabled: false, last_action: "idle" },
        ];

  const [minConf, setMinConf] = useState<number>(() =>
    Math.round(Number(st.min_ai_confidence ?? 0.35) * 100)
  );
  const [uploadName, setUploadName] = useState("");
  const [uploadCode, setUploadCode] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (st.min_ai_confidence != null) {
      setMinConf(Math.round(Number(st.min_ai_confidence) * 100));
    }
  }, [st.min_ai_confidence]);

  const ceiling = Number(s.snap?.ai?.ceiling || 0);
  const ceilingWarn =
    st.require_ai_agree !== false && ceiling > 0 && ceiling * 100 < minConf;

  const toggleStrategy = async (item: any, enabled: boolean) => {
    const r = await getAPI()!.post("/api/strategies/toggle", {
      name: item.name,
      kind: item.kind || "builtin",
      enabled,
    });
    if (r && r.ok === false) store.toast(r.error || t("errors.generic"));
    else await store.refresh(false);
  };

  const deleteCustomStrategy = async (name: string) => {
    const yes = await store.askConfirm({
      title: t("common.delete"),
      body: `${name}?`,
      okText: t("common.delete"),
      danger: true,
    });
    if (!yes) return;
    const r = await getAPI()!.post("/api/strategies/delete", { name });
    if (r && r.ok === false) store.toast(r.error || t("errors.generic"));
    else await store.refresh(false);
  };

  const saveAutoSetting = async (patch: Record<string, any>) => {
    const r = await getAPI()!.post("/api/auto", patch);
    if (r && r.ok === false) store.toast(r.error || t("errors.generic"));
    else await store.refresh(false);
  };

  const loadTemplate = async () => {
    try {
      const r = await getAPI()!.get("/api/strategies/template");
      const code = r?.template || r?.data?.template || r?.code || r?.data || "";
      if (typeof code === "string" && code) {
        setUploadCode(code);
        if (!uploadName) setUploadName("custom_strategy.py");
        setEditorOpen(true);
      }
    } catch {}
  };

  const submitCustomStrategy = async () => {
    if (!uploadName.trim() || !uploadCode.trim()) {
      store.toast(t("auth.need_fields"));
      return;
    }
    setUploading(true);
    try {
      const r = await getAPI()!.post("/api/strategies/upload", {
        filename: uploadName.trim(),
        source: uploadCode,
        code: uploadCode,
      });
      if (r && r.ok === false) store.toast(r.error || t("errors.generic"));
      else {
        store.toast(t("common.saved"));
        setUploadCode("");
        setEditorOpen(false);
        await store.refresh(false);
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="aur-page">
      {/* Global Execution & AI Gate Bar */}
      <div className="aur-surface aur-card">
        <div className="aur-card-head">
          <div className="aur-card-title-row">
            <Icon name="bolt" className="aur-accent-text" />
            <h3>{t("strategies.execution_controls") || t("nav.strategies")}</h3>
          </div>
          <div className="aur-switch-row">
            <span>{t("strategies.auto_trade")}</span>
            <Switch
              checked={Boolean(st.auto_trade)}
              onCheckedChange={(v) => saveAutoSetting({ auto_trade: v })}
              aria-label={t("strategies.auto_trade")}
            />
          </div>
        </div>

        <div className="aur-two-col">
          <div className="aur-field-block">
            <div className="aur-switch-row">
              <span>{t("strategies.require_ai")}</span>
              <Switch
                checked={st.require_ai_agree !== false}
                onCheckedChange={(v) => saveAutoSetting({ require_ai_agree: v })}
                aria-label={t("strategies.require_ai")}
              />
            </div>
          </div>

          <div className="aur-field-block">
            <div className="aur-field-label-row">
              <span>{t("strategies.min_confidence")}</span>
              <b className="mono">{minConf}%</b>
            </div>
            <Slider
              min={10}
              max={95}
              step={1}
              value={minConf}
              onValueChange={(v) => setMinConf(v)}
              onPointerUp={() => saveAutoSetting({ min_ai_confidence: minConf / 100 })}
              aria-label={t("strategies.min_confidence")}
            />
            {ceilingWarn ? (
              <p className="aur-warn-text" id="ai-conf-ceiling">
                {t("strategies.min_conf_unreachable", {
                  want: minConf,
                  can: Math.round(ceiling * 100),
                })}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {/* Strategy Cards Grid */}
      <div className="aur-cards-grid">
        {items.map((it) => {
          const isCustom = it.kind === "custom" || it.custom;
          const labelKey = "strategies.s_" + it.name;
          const title = hasKey(labelKey) ? t(labelKey) : it.title || it.name;
          return (
            <div key={it.name} className="aur-surface aur-card">
              <div className="aur-card-head">
                <div>
                  <h3>{title}</h3>
                  <span className="mono aur-dim">{it.name}</span>
                </div>
                <Switch
                  checked={Boolean(it.enabled)}
                  onCheckedChange={(v) => toggleStrategy(it, v)}
                  aria-label={title}
                />
              </div>
              <p className="aur-sub">
                {it.live_reason || it.last_reason || it.live_action || it.last_action || "idle"}
              </p>
              <div className="aur-row-actions">
                <Button
                  size="sm"
                  icon={glisseIcon("flask")}
                  onClick={() =>
                    store.runBacktest({
                      symbol: store.defaultSymbol(),
                      timeframe: s.timeframe || "M15",
                      kind: isCustom ? "custom" : "builtin",
                      name: it.name,
                    })
                  }
                >
                  {t("nav.backtest")}
                </Button>
                {isCustom ? (
                  <Button
                    size="sm"
                    destructive
                    icon={glisseIcon("close")}
                    aria-label={`${t("common.delete")} ${it.name}`}
                    onClick={() => deleteCustomStrategy(it.name)}
                  />
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {/* Custom Strategy Upload */}
      {store.licFeat("strategy_upload") ? (
        <div className="aur-surface aur-card" id="st-upload">
          <div className="aur-card-head">
            <div>
              <h3>{t("strategies.upload")}</h3>
              <p className="aur-sub">{t("strategies.file_hint")}</p>
            </div>
            <div className="aur-row-actions">
              <Button size="sm" icon={glisseIcon("code")} onClick={loadTemplate}>
                {t("strategies.template")}
              </Button>
              <Button
                size="sm"
                onClick={() => setEditorOpen((v) => !v)}
              >
                {editorOpen ? t("common.close") : t("strategies.edit_code") || "Code"}
              </Button>
            </div>
          </div>

          <label className="aur-dropzone" htmlFor="st-file-pick">
            <input
              id="st-file-pick"
              type="file"
              accept=".py,.txt"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setUploadName(f.name);
                f.text().then((txt) => {
                  setUploadCode(txt);
                  setEditorOpen(true);
                });
              }}
            />
            <Icon name="download" size={22} />
            <b>{t("strategies.drop")}</b>
            <small className="aur-dim">{uploadName || t("strategies.browse")}</small>
          </label>

          {editorOpen ? (
            <div className="aur-stack-fields">
              <div dir="ltr">
                <input
                  className="aur-code-name"
                  value={uploadName}
                  onChange={(e) => setUploadName(e.target.value)}
                  placeholder="my_strategy.py"
                  aria-label={t("strategies.file_name")}
                />
              </div>
              <textarea
                className="aur-code-editor mono"
                rows={12}
                dir="ltr"
                value={uploadCode}
                onChange={(e) => setUploadCode(e.target.value)}
                aria-label={t("strategies.upload")}
              />
              <div className="aur-row-actions">
                <Button
                  variant="filled"
                  loading={uploading}
                  icon={glisseIcon("check")}
                  onClick={submitCustomStrategy}
                >
                  {t("common.save")}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <LockedUpgradeCard feat="strategy_upload" />
      )}
    </div>
  );
}

/* ===========================================================================
   6. EA CHARTS WORKSPACE (`charts`)
   =========================================================================== */

export function ChartsView() {
  const s = useDesk();
  const [query, setQuery] = useState("");
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartInstRef = useRef<any>(null);

  const agents = store.liveAgents();
  const symbols = store.liveSymbols();
  const ticks = s.snap?.ticks || {};
  const focus = s.chartFocus;

  useEffect(() => {
    if (!focus) return;
    const cv = canvasRef.current;
    const ChartCtor = getCandleChart();
    if (!cv || typeof ChartCtor !== "function") return;
    enterCanvasGeometryFallback(cv);
    let ch: any = null;
    let uiCleanup: any = null;
    try {
      ch = new ChartCtor(cv, {});
      chartInstRef.current = ch;
      if (window.AurionChartUI?.mount && workspaceRef.current) {
        uiCleanup = window.AurionChartUI.mount(workspaceRef.current, ch, {
          symbol: focus.symbol,
          timeframe: focus.timeframe,
        });
      }
    } catch {}
    return () => {
      try {
        if (typeof uiCleanup === "function") uiCleanup();
        if (ch && typeof ch.destroy === "function") ch.destroy();
      } catch {}
      chartInstRef.current = null;
    };
  }, [focus?.symbol, focus?.timeframe]);

  useEffect(() => {
    const ch = chartInstRef.current;
    if (!ch || !focus) return;
    try {
      const spec = store.specFor(focus.symbol);
      if (typeof ch.setPriceDp === "function") {
        ch.setPriceDp(spec && spec.digits !== undefined ? spec.digits : null);
      }
      if (typeof ch.setBars === "function") ch.setBars(s.candles || []);
      else if (typeof ch.setData === "function")
        ch.setData(s.candles || [], { symbol: focus.symbol, timeframe: focus.timeframe });
      const tk = ticks[focus.symbol];
      if (tk && typeof ch.setTick === "function") ch.setTick(tk);
      if (typeof ch.setSignals === "function") ch.setSignals(s.chartSignals || []);
      if (typeof ch.setLevels === "function") {
        ch.setLevels(store.allPositions().filter((p) => p.symbol === focus.symbol));
      }
      if (s.pendingSignal && typeof ch.pinSignal === "function") {
        ch.pinSignal(s.pendingSignal);
        store.update({ pendingSignal: null });
      }
      if (typeof ch.draw === "function") ch.draw();
    } catch {}
  }, [s.candles, s.chartSignals, focus, s.snap?.positions, s.themeRev, ticks]);

  if (focus) {
    return (
      <div className="aur-page aur-chart-focus-page" ref={workspaceRef}>
        <div className="aur-surface aur-card aur-market-bar">
          <div className="aur-market-bar-start">
            <Button
              size="sm"
              icon={glisseIcon("back")}
              onClick={() => store.update({ chartFocus: null })}
            >
              {t("common.back")}
            </Button>
            <b className="mono">{focus.symbol}</b>
            <SegmentedControl
              size="sm"
              value={focus.timeframe}
              onValueChange={(tf) => store.openChartDesk(focus.symbol, tf)}
              items={["M1", "M5", "M15", "M30", "H1", "H4", "D1"].map((tf) => ({
                value: tf,
                label: tf,
              }))}
            />
          </div>
          <Button
            size="sm"
            icon={glisseIcon("layers")}
            onClick={() => {
              const el = workspaceRef.current;
              if (!el) return;
              if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
              else el.requestFullscreen?.().catch(() => {});
            }}
          >
            {t("charts.fullscreen") || "Fullscreen"}
          </Button>
        </div>

        <Glass className="aur-card aur-chart-card aur-chart-tall">
          <div className="chart-box aur-chart-canvas-host" data-glisse-backdrop="">
            <canvas ref={canvasRef} className="aur-chart-cv" />
          </div>
        </Glass>
      </div>
    );
  }

  const list = agents.length
    ? agents
    : symbols.map((x) => ({ symbol: x.symbol, timeframe: x.timeframe }));
  const filtered = list.filter((it) =>
    !query.trim() || String(it.symbol || "").toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="aur-page">
      <div className="aur-surface aur-card aur-market-bar">
        <div className="aur-flex-1">
          <SearchField
            value={query}
            onValueChange={setQuery}
            placeholder={t("markets.search_sym")}
            aria-label={t("markets.search_sym")}
          />
        </div>
      </div>

      {filtered.length ? (
        <div className="aur-cards-grid ch-grid">
          {filtered.map((ag: any, idx: number) => {
            const q = ticks[ag.symbol] || {};
            return (
              <Glass
                key={`${ag.symbol}-${ag.timeframe}-${idx}`}
                interactive
                className="aur-card aur-chart-tile"
                role="button"
                tabIndex={0}
                onClick={() => store.openChartDesk(ag.symbol, ag.timeframe || "M15")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    store.openChartDesk(ag.symbol, ag.timeframe || "M15");
                  }
                }}
              >
                <div className="aur-card-head">
                  <b className="mono">{ag.symbol}</b>
                  <span className="aur-badge mono">{ag.timeframe || "M15"}</span>
                </div>
                <div className="aur-tile-price mono">
                  <span>{q.bid ? store.fmtPrice(q.bid, ag.symbol) : "\u2014"}</span>
                  <span className="aur-dim"> / </span>
                  <span>{q.ask ? store.fmtPrice(q.ask, ag.symbol) : "\u2014"}</span>
                </div>
                <div className="aur-row-actions">
                  <span className="aur-badge">
                    {t("markets.open_chart") || t("nav.charts")}
                  </span>
                </div>
              </Glass>
            );
          })}
        </div>
      ) : (
        <Glass className="aur-card">
          <div className="aur-empty">
            <Icon name="layers" className="aur-empty-ic" />
            <span>{t("charts.wait_ea")}</span>
          </div>
        </Glass>
      )}
    </div>
  );
}

/* ===========================================================================
   7. TERMINAL LOGS (`terminal`)
   =========================================================================== */

export function TerminalView() {
  const s = useDesk();
  const [tab, setTab] = useState("live");
  const [query, setQuery] = useState("");
  const [fileLog, setFileLog] = useState<string>("");

  useEffect(() => {
    if (tab === "live") return;
    getAPI()!
      .get("/api/host-logs")
      .then((r) => {
        const txt = (r && r.data && r.data[tab]) || "";
        setFileLog(typeof txt === "string" ? txt : JSON.stringify(txt, null, 2));
      })
      .catch(() => setFileLog(""));
  }, [tab]);

  const rows = (s.logs || []).filter((l) => {
    if (!query.trim()) return true;
    const txt = typeof l === "string" ? l : `${l.ts || ""} ${l.level || ""} ${l.msg || l.text || ""}`;
    return txt.toLowerCase().includes(query.trim().toLowerCase());
  });

  return (
    <div className="aur-page">
      <div className="aur-surface aur-card aur-market-bar">
        <SegmentedControl
          size="sm"
          value={tab}
          onValueChange={setTab}
          items={[
            { value: "live", label: t("terminal.live") || "Live" },
            { value: "engine", label: "Engine" },
            { value: "desk", label: "Desk" },
          ]}
        />
        <div className="aur-flex-1">
          <SearchField
            id="log-q"
            size="sm"
            value={query}
            onValueChange={setQuery}
            placeholder={t("common.search") || "Filter logs..."}
            aria-label={t("common.search") || "Filter logs"}
          />
        </div>
      </div>

      <Glass className="aur-card">
        <div className="term aur-terminal-box mono" id="term" dir="ltr">
          {tab === "live" ? (
            rows.length ? (
              rows.slice(-200).map((r: any, idx: number) => (
                <div key={idx} className={`aur-term-line is-${String(r.level || "info").toLowerCase()}`}>
                  <span className="aur-dim">{r.ts || ""}</span>{" "}
                  <b>{r.level ? `[${r.level}]` : ""}</b>{" "}
                  <span>{typeof r === "string" ? r : r.msg || r.text || JSON.stringify(r)}</span>
                </div>
              ))
            ) : (
              <div className="aur-dim">{t("status.no_logs") || "No log entries."}</div>
            )
          ) : (
            <pre className="aur-term-pre">{fileLog || "\u2014"}</pre>
          )}
        </div>
      </Glass>
    </div>
  );
}
