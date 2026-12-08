import { ViewId, ConfirmRequest, PricePromptRequest, ToastItem, NotifItem, TicketState } from "./types";

/* ===========================================================================
   AURION Desk Core Helpers & Reactive Store
   =========================================================================== */

export const getI18N = () =>
  typeof I18N !== "undefined" ? I18N : typeof window !== "undefined" ? window.I18N : undefined;

export const getAPI = () =>
  typeof API !== "undefined" ? API : typeof window !== "undefined" ? window.API : undefined;

export const getLiveSocket = () =>
  typeof LiveSocket !== "undefined"
    ? LiveSocket
    : typeof window !== "undefined"
    ? window.LiveSocket
    : undefined;

export const getCalendar = () =>
  typeof Calendar !== "undefined" ? Calendar : typeof window !== "undefined" ? window.Calendar : undefined;

export const getCandleChart = () =>
  typeof CandleChart !== "undefined"
    ? CandleChart
    : typeof window !== "undefined"
    ? window.CandleChart
    : undefined;

export const t = (key: string, vars?: Record<string, any>): string => {
  const i18n = getI18N();
  if (i18n && typeof i18n.t === "function") {
    return i18n.t(key, vars);
  }
  return key;
};

export const hasKey = (key: string): boolean => {
  const i18n = getI18N();
  if (i18n && typeof i18n.has === "function") {
    return i18n.has(key);
  }
  return false;
};

export function fmt(n: any, dp = 2): string {
  const v = Number(n);
  if (!Number.isFinite(v)) return "0." + "0".repeat(Math.max(0, dp)).slice(0, dp);
  return v.toLocaleString("en-US", {
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  });
}

export function fmtNum(n: any, dp = 2): string {
  const v = Number(n) || 0;
  const i18n = getI18N();
  const loc = i18n?.locale ? i18n.locale() : undefined;
  return v.toLocaleString(loc, {
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  });
}

export function fmtMoney(n: any, currency?: string): string {
  const v = Number(n) || 0;
  const unit = String(currency || "").trim() || t("money.unit");
  return fmtNum(v, 2) + " " + unit;
}

export function clsPnl(n: any): string {
  const v = Number(n) || 0;
  if (v > 0) return "up";
  if (v < 0) return "down";
  return "";
}

export function buildTag(iso?: string, seq?: any): string {
  const MONTHS = ["J", "F", "M", "A", "Y", "U", "L", "G", "S", "O", "N", "D"];
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  if (!m) return "AURION-00J0101";
  const yy = m[1].slice(2);
  const mon = MONTHS[Math.max(0, Math.min(11, parseInt(m[2], 10) - 1))] || "J";
  const dd = m[3];
  const n = Math.trunc(Number(seq));
  const nn = Number.isFinite(n) && n >= 1 ? String(Math.min(99, n)).padStart(2, "0") : "01";
  return `AURION-${yy}${mon}${dd}${nn}`;
}

export function errText(r: any, fallbackKey?: string): string {
  const o = r && typeof r === "object" ? r : {};
  const raw = String(o.error || o.detail || o.message || (typeof r === "string" ? r : "") || "").trim();
  const code = String(o.code || "").trim();
  for (const key of [code, raw]) {
    if (key && /^[a-z0-9_]+$/.test(key) && hasKey("engerr." + key)) {
      return t("engerr." + key, o.args || {});
    }
  }
  if (raw) return raw;
  return t(fallbackKey || "errors.generic");
}

export function symbolSeriesKey(symbol: any): string {
  const s = String(symbol || "").trim().toUpperCase();
  if (!s) return "";
  const m = /[._\-\s][A-Z]{1,4}$/.exec(s);
  const base = m && m.index >= 3 ? s.slice(0, m.index) : s;
  return base.replace(/[^A-Z0-9]/g, "");
}

export function sameSeriesSymbol(a: any, b: any): boolean {
  const ka = symbolSeriesKey(a);
  return Boolean(ka) && ka === symbolSeriesKey(b);
}

export function parseVer(v: any): number[] {
  return String(v || "")
    .replace(/^v/i, "")
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map((x) => parseInt(x, 10) || 0);
}

export function cmpVer(a: any, b: any): number {
  const pa = parseVer(a);
  const pb = parseVer(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da - db;
  }
  return 0;
}

/* ---------------- Sound synthesizer ---------------- */

const SOUNDS: Record<string, { steps: [number, number, number][]; wave: OscillatorType } | null> = {
  none: null,
  chime: { steps: [[880, 0.0, 0.12], [1320, 0.1, 0.18]], wave: "sine" },
  ding: { steps: [[1568, 0.0, 0.22]], wave: "sine" },
  rise: { steps: [[523, 0.0, 0.1], [659, 0.08, 0.1], [784, 0.16, 0.2]], wave: "triangle" },
  fall: { steps: [[659, 0.0, 0.12], [523, 0.1, 0.12], [392, 0.2, 0.26]], wave: "triangle" },
  alert: { steps: [[440, 0.0, 0.1], [440, 0.16, 0.1]], wave: "square" },
  soft: { steps: [[330, 0.0, 0.26]], wave: "sine" },
};
export const SOUND_NAMES = Object.keys(SOUNDS);
export const SOUND_SLOTS = ["entry", "profit", "loss", "notice"] as const;
const NOTIFY_DEFAULTS = {
  entry: "chime",
  profit: "rise",
  loss: "fall",
  notice: "soft",
  volume: 0.6,
  windows: true,
};

export function notifyPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem("aurion.notify") || "{}");
    const saved = raw && typeof raw === "object" ? raw : {};
    const out: any = { ...NOTIFY_DEFAULTS, ...saved };
    for (const key of SOUND_SLOTS) {
      if (!SOUND_NAMES.includes(out[key])) out[key] = (NOTIFY_DEFAULTS as any)[key];
    }
    out.volume = Math.min(1, Math.max(0, Number(out.volume) || 0));
    out.windows = out.windows !== false;
    return out;
  } catch {
    return { ...NOTIFY_DEFAULTS };
  }
}

export function saveNotifyPrefs(patch: Record<string, any>) {
  const next = { ...notifyPrefs(), ...(patch || {}) };
  try {
    localStorage.setItem("aurion.notify", JSON.stringify(next));
  } catch {}
  return next;
}

let _audioCtx: AudioContext | null = null;
export function playSound(name: string, volume = 0.6) {
  if (!name || name === "none" || !(volume > 0)) return;
  const spec = SOUNDS[name];
  if (!spec) return;
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    if (!_audioCtx) _audioCtx = new Ctx();
    const ctx = _audioCtx!;
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime || 0;
    for (const [freq, start, dur] of spec.steps) {
      if (typeof ctx.createOscillator !== "function" || typeof ctx.createGain !== "function") return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = spec.wave;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(Math.max(0.001, volume * 0.25), now + start);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.02);
    }
  } catch {}
}

let _lastNoticeSound = 0;
export function noticeSound() {
  const now = Date.now();
  if (now - _lastNoticeSound < 900) return;
  _lastNoticeSound = now;
  const p = notifyPrefs();
  playSound(p.notice, p.volume);
}

/* ---------------- Store ---------------- */

export interface DeskStoreState {
  shell: "boot" | "auth" | "desk";
  view: ViewId;
  lang: string;
  dir: "ltr" | "rtl";
  version: string;
  buildDate: string;
  buildSeq: string;
  user: any;
  license: any;
  gateLic: any;
  gateErr: string;
  gateBusy: boolean;
  snap: any;
  engineUp: boolean | undefined;
  logs: any[];
  candles: any[];
  symbol: string;
  timeframe: string;
  ticket: TicketState;
  pickLevel: "sl" | "tp" | "price" | null;
  chartFocus: { symbol: string; timeframe: string } | null;
  chartSignals: any[];
  pendingSignal: any | null;
  backtest: any;
  btBusy: boolean;
  btCancelling: boolean;
  btWaitingHistory: boolean;
  btSpan: string;
  btFrom: string;
  btTo: string;
  btProp: boolean;
  histRaw: any[];
  pnlMode: string;
  plans: any[];
  setFocus: string;
  setFocusFrom: ViewId | "";
  gateSlide: number;
  aiSlide: number;
  aiKillSeen: boolean;
  toasts: ToastItem[];
  notifLog: NotifItem[];
  liveCards: NotifItem[];
  notifOpen: boolean;
  hdrDrawerOpen: boolean;
  confirmReq: ConfirmRequest | null;
  priceReq: PricePromptRequest | null;
  propStageModal: { kind: "stage" | "funded" | "failed"; evalRes: any } | null;
  support: any | null;
  shuttingDown: { reason: string; done: boolean } | null;
  payResult: "ok" | "fail" | null;
  suppressedTickets: Record<string, number>;
  themeRev: number;
}

const initialLot = (() => {
  try {
    const v = Number(localStorage.getItem("aurion.lot"));
    if (Number.isFinite(v) && v > 0) return String(v);
  } catch {}
  return "0.01";
})();

const initialPnlMode = (() => {
  try {
    return localStorage.getItem("aurion.history.pnl.mode") || "equity";
  } catch {}
  return "equity";
})();

const initialBtProp = (() => {
  try {
    return localStorage.getItem("aurion.btProp") === "1";
  } catch {}
  return false;
})();

class DeskStore {
  state: DeskStoreState = {
    shell: "boot",
    view: "command",
    lang: getI18N()?.lang || "en",
    dir: "ltr",
    version: "1.0.0",
    buildDate: new Date().toISOString().slice(0, 10),
    buildSeq: "1",
    user: null,
    license: null,
    gateLic: null,
    gateErr: "",
    gateBusy: false,
    snap: null,
    engineUp: undefined,
    logs: [],
    candles: [],
    symbol: "EURUSD",
    timeframe: "M15",
    ticket: { volume: initialLot, type: "market", sl: "", tp: "", price: "" },
    pickLevel: null,
    chartFocus: null,
    chartSignals: [],
    pendingSignal: null,
    backtest: null,
    btBusy: false,
    btCancelling: false,
    btWaitingHistory: false,
    btSpan: "all",
    btFrom: "",
    btTo: "",
    btProp: initialBtProp,
    histRaw: [],
    pnlMode: initialPnlMode,
    plans: [],
    setFocus: "",
    setFocusFrom: "",
    gateSlide: 0,
    aiSlide: 0,
    aiKillSeen: false,
    toasts: [],
    notifLog: [],
    liveCards: [],
    notifOpen: false,
    hdrDrawerOpen: false,
    confirmReq: null,
    priceReq: null,
    propStageModal: null,
    support: null,
    shuttingDown: null,
    payResult: null,
    suppressedTickets: {},
    themeRev: 0,
  };

  private listeners = new Set<() => void>();
  liveSocket: { connect: () => void; close: () => void } | null = null;
  pollTimer: any = null;
  engineTimer: any = null;
  btPollTimer: any = null;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = () => this.state;

  update(patch: Partial<DeskStoreState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  /* ---- Computed selectors ---- */

  licObj() {
    return (this.state.snap && this.state.snap.license) || this.state.license || this.state.gateLic || {};
  }

  isPremium(): boolean {
    const L = this.licObj();
    return Boolean(L && (L.premium || L.tier === "paid" || L.status === "active"));
  }

  licFeat(feat: string): boolean {
    if (this.isPremium()) return true;
    const L = this.licObj();
    const feats = L && L.features;
    if (feats && typeof feats === "object" && feat in feats) return Boolean(feats[feat]);
    return false;
  }

  liveAgents(): any[] {
    const agents = (this.state.snap && this.state.snap.agents) || [];
    if (!Array.isArray(agents)) return [];
    return agents.filter((a) => a && (a.alive !== false && a.online !== false));
  }

  eaLive(): boolean {
    return this.liveAgents().length > 0;
  }

  mt5Live(): boolean {
    const mt = (this.state.snap && this.state.snap.mt5) || {};
    return Boolean(mt.connected || this.eaLive());
  }

  engineLive(): boolean {
    if (this.state.engineUp === true) return true;
    const e = this.state.snap?.engine;
    return Boolean(e && e !== "offline" && e !== "down");
  }

  liveSymbols(): Array<{ symbol: string; timeframe: string; chart_id?: string }> {
    const seen = new Set<string>();
    const out: Array<{ symbol: string; timeframe: string; chart_id?: string }> = [];
    for (const a of this.liveAgents()) {
      const sym = String(a.symbol || "").trim();
      if (!sym || seen.has(sym)) continue;
      seen.add(sym);
      out.push({ symbol: sym, timeframe: String(a.timeframe || "M15"), chart_id: a.chart_id });
    }
    const ticks = (this.state.snap && this.state.snap.ticks) || {};
    for (const sym of Object.keys(ticks)) {
      if (!seen.has(sym)) {
        seen.add(sym);
        out.push({ symbol: sym, timeframe: this.state.timeframe || "M15" });
      }
    }
    return out;
  }

  defaultSymbol(): string {
    const list = this.liveSymbols();
    if (list.some((x) => x.symbol === this.state.symbol)) return this.state.symbol;
    return (list[0] && list[0].symbol) || this.state.symbol || "EURUSD";
  }

  allPositions(): any[] {
    const raw = (this.state.snap && this.state.snap.positions) || [];
    if (!Array.isArray(raw)) return [];
    const now = Date.now();
    const sup = this.state.suppressedTickets;
    return raw.filter((p) => {
      const exp = sup[String(p.ticket)];
      return !(exp && exp > now);
    });
  }

  specFor(symbol: string): any | null {
    const specs = ((this.state.snap?.strategy?.money) || {}).specs || {};
    const want = String(symbol || "").trim();
    if (!want) return null;
    if (specs[want]) return specs[want];
    if (!symbolSeriesKey(want)) return null;
    for (const key of Object.keys(specs)) {
      if (sameSeriesSymbol(key, want)) return specs[key];
    }
    return null;
  }

  priceDigits(symbol: string): number {
    const spec = this.specFor(symbol);
    if (spec && Number.isFinite(Number(spec.digits))) return Number(spec.digits);
    const s = String(symbol || "").toUpperCase();
    if (/JPY/.test(s)) return 3;
    if (/XAU|XAG|GOLD|US500|US30|NAS|BTC|ETH|DE40/.test(s)) return 2;
    return 5;
  }

  fmtPrice(val: any, symbol: string): string {
    const v = Number(val);
    if (!Number.isFinite(v) || v === 0) return "\u2014";
    return fmt(v, this.priceDigits(symbol));
  }

  lotBounds(symbol: string) {
    const spec = this.specFor(symbol);
    const step = Number(spec && spec.volume_step) > 0 ? Number(spec.volume_step) : 0.01;
    const min = Number(spec && spec.volume_min) > 0 ? Number(spec.volume_min) : step;
    const max = Number(spec && spec.volume_max) > 0 ? Number(spec.volume_max) : 100;
    let dp = 2;
    for (let d = 0; d <= 8; d++) {
      const scaled = step * 10 ** d;
      if (Math.abs(scaled - Math.round(scaled)) < 1e-9) {
        dp = d;
        break;
      }
    }
    return { step, min, max, dp };
  }

  /* ---- Actions & Modals ---- */

  toast(msg: string, opts?: { silent?: boolean }) {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const next = [...this.state.toasts.slice(-2), { id, msg: String(msg || ""), at: Date.now() }];
    this.update({ toasts: next });
    if (!opts?.silent) noticeSound();
    setTimeout(() => {
      this.dismissToast(id);
    }, 3600);
  }

  dismissToast(id: string) {
    if (!this.state.toasts.some((x) => x.id === id)) return;
    this.update({ toasts: this.state.toasts.filter((x) => x.id !== id) });
  }

  pushNotice(item: Omit<NotifItem, "id" | "at"> & { id?: string; at?: number }) {
    const id = item.id || `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (this.state.notifLog.some((x) => x.id === id)) return;
    const entry: NotifItem = {
      ...item,
      id,
      at: item.at || Date.now(),
      read: this.state.notifOpen,
    };
    const notifLog = [entry, ...this.state.notifLog].slice(0, 60);
    const liveCards = [entry, ...this.state.liveCards].slice(0, 4);
    this.update({ notifLog, liveCards });
    setTimeout(() => {
      this.dismissLiveCard(id);
    }, 5200);
  }

  dismissLiveCard(id: string) {
    if (!this.state.liveCards.some((x) => x.id === id)) return;
    this.update({ liveCards: this.state.liveCards.filter((x) => x.id !== id) });
  }

  askConfirm(opts: Omit<ConfirmRequest, "resolve">): Promise<boolean> {
    return new Promise((resolve) => {
      this.update({
        confirmReq: {
          ...opts,
          resolve: (ok: boolean) => {
            this.update({ confirmReq: null });
            resolve(ok);
          },
        },
      });
    });
  }

  askPrice(opts: Omit<PricePromptRequest, "resolve">): Promise<number | null> {
    return new Promise((resolve) => {
      this.update({
        priceReq: {
          ...opts,
          resolve: (val: number | null) => {
            this.update({ priceReq: null });
            resolve(val);
          },
        },
      });
    });
  }

  show(view: ViewId, opts?: { focus?: string; from?: ViewId }) {
    const patch: Partial<DeskStoreState> = {
      view,
      hdrDrawerOpen: false,
    };
    if (opts?.focus !== undefined) {
      patch.setFocus = opts.focus;
      patch.setFocusFrom = opts.from || "";
    } else if (view !== "settings" && view !== "prop") {
      patch.setFocus = "";
      patch.setFocusFrom = "";
    }
    if (view !== "charts") {
      patch.chartFocus = null;
    }
    this.update(patch);
    if (view === "history") {
      this.loadHistory();
    }
  }

  async setLang(code: string) {
    const i18n = getI18N();
    if (!i18n) return;
    await i18n.load(code);
    i18n.apply();
    const dir = code === "fa" || code === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = code;
    document.documentElement.dir = dir;
    this.update({ lang: code, dir });
    try {
      getAPI()?.post("/api/auth/language", { language: code }).catch(() => {});
    } catch {}
  }

  suppressTicket(ticket: any) {
    const next = { ...this.state.suppressedTickets, [String(ticket)]: Date.now() + 8000 };
    this.update({ suppressedTickets: next });
  }

  async closePosition(ticket: number) {
    try {
      const r = await getAPI()!.post("/api/order", { action: "close", ticket });
      if (r && r.ok === false) {
        this.toast(r.message || errText(r));
        return false;
      }
      this.suppressTicket(ticket);
      await this.refresh(false);
      return true;
    } catch (e: any) {
      this.toast(e?.message || t("errors.generic"));
      return false;
    }
  }

  async flattenAll(reason = "header") {
    const ok = await this.askConfirm({
      title: t("exec.close_all"),
      body: t("exec.confirm_flat"),
      okText: t("exec.close_all"),
      cancelText: t("common.cancel"),
      danger: true,
    });
    if (!ok) return false;
    try {
      const open = this.allPositions().map((p) => p.ticket);
      const r = await getAPI()!.post("/api/flatten", { reason });
      this.toast(r && r.ok ? t("exec.close_all") : errText(r));
      if (r && r.ok) {
        for (const tk of open) this.suppressTicket(tk);
      }
      await this.refresh(false);
      return Boolean(r && r.ok);
    } catch (e: any) {
      this.toast(e?.message || t("errors.generic"));
      return false;
    }
  }

  async toggleKillSwitch() {
    const armed = !this.state.snap?.kill_switch;
    try {
      const r = await getAPI()!.post("/api/kill", { armed });
      if (r && r.ok === false) {
        this.toast(errText(r));
        return;
      }
      const nextSnap = this.state.snap ? { ...this.state.snap, kill_switch: armed } : { kill_switch: armed };
      this.update({
        snap: nextSnap,
        aiKillSeen: armed ? false : this.state.aiKillSeen,
      });
      await this.refresh(false);
    } catch (e: any) {
      this.toast(e?.message || t("errors.generic"));
    }
  }

  async refresh(full = false) {
    try {
      const r = await getAPI()!.get("/api/snapshot");
      if (r && r.ok !== false) {
        const snap = r.data || r;
        const lic = snap.license || this.state.license;
        if (window.AurionTheme && typeof window.AurionTheme.setPaid === "function") {
          const paid = Boolean(lic && (lic.premium || lic.tier === "paid" || lic.status === "active"));
          window.AurionTheme.setPaid(paid);
        }
        const symbols = (() => {
          const ag = Array.isArray(snap.agents) ? snap.agents : [];
          for (const a of ag) if (a && a.symbol) return a.symbol;
          const tk = snap.ticks ? Object.keys(snap.ticks) : [];
          return tk[0] || this.state.symbol || "EURUSD";
        })();
        const nextSym =
          this.state.symbol && snap.ticks && snap.ticks[this.state.symbol]
            ? this.state.symbol
            : symbols;
        this.update({
          snap,
          license: lic || this.state.license,
          engineUp: snap.engine !== "offline" && snap.engine !== "down",
          symbol: nextSym || this.state.symbol,
          backtest: snap.backtest || this.state.backtest,
        });
        if (full || this.state.view === "markets" || this.state.view === "charts") {
          await this.loadCandles(nextSym || this.state.symbol, this.state.timeframe);
        }
      }
    } catch {
      this.update({ engineUp: false });
    }
  }

  async loadCandles(symbol?: string, timeframe?: string) {
    const sym = symbol || this.defaultSymbol();
    const tf = timeframe || this.state.timeframe || "M15";
    if (!sym) return;
    try {
      const api = getAPI()!;
      const r = await api.get(
        `/api/candles?symbol=${encodeURIComponent(sym)}&timeframe=${encodeURIComponent(tf)}&count=800`
      );
      const candles = Array.isArray(r?.data) ? r.data : Array.isArray(r?.candles) ? r.candles : [];
      this.update({ candles, symbol: sym, timeframe: tf });
      const sigRes = await api
        .get(`/api/chart/signals?symbol=${encodeURIComponent(sym)}&timeframe=${encodeURIComponent(tf)}`)
        .catch(() => null);
      if (sigRes && Array.isArray(sigRes.data)) {
        this.update({ chartSignals: sigRes.data });
      }
    } catch {}
  }

  async loadHistory() {
    try {
      const r = await getAPI()!.get("/api/history?limit=400");
      const raw = Array.isArray(r?.data) ? r.data : [];
      const closed = raw.filter((row: any) => {
        const kind = String(row.kind || row.entry || "").toLowerCase();
        if (kind === "in" || kind === "entry") return false;
        if (kind === "out" || kind === "inout" || kind === "close") return true;
        return [row.profit, row.net, row.swap, row.commission].some(
          (v) => v !== null && v !== undefined && v !== "" && Number(v) !== 0
        );
      });
      this.update({ histRaw: closed });
    } catch {}
  }

  async loadPlans() {
    try {
      const r = await getAPI()!.get("/api/billing/plans");
      if (r && Array.isArray(r.plans || r.data?.plans || r.data)) {
        const plans = r.plans || r.data?.plans || r.data;
        this.update({ plans });
      }
    } catch {}
  }

  onLive = (msg: any) => {
    if (!msg || typeof msg !== "object") return;
    const type = msg.type || msg.event;
    const data = msg.data ?? msg.payload ?? msg;
    if (type === "snapshot" && data) {
      this.update({
        snap: data,
        license: data.license || this.state.license,
        engineUp: data.engine !== "offline" && data.engine !== "down",
      });
      return;
    }
    if (type === "tick" && data && data.symbol) {
      const snap = this.state.snap ? { ...this.state.snap } : {};
      snap.ticks = { ...(snap.ticks || {}), [data.symbol]: data };
      this.update({ snap, engineUp: true });
      return;
    }
    if (type === "log" && data) {
      const logs = [...this.state.logs.slice(-299), data];
      this.update({ logs });
      return;
    }
    if (type === "signal" && data) {
      const prefs = notifyPrefs();
      playSound(prefs.entry, prefs.volume);
      const side = String(data.action || data.side || "").toUpperCase();
      this.pushNotice({
        kind: "signal",
        title: `${side} ${data.symbol || ""}`.trim(),
        body: data.strategy ? `${t("signal.from_strategy")} ${data.strategy}` : "",
        symbol: data.symbol || "",
        timeframe: data.timeframe || this.state.timeframe,
        sig: data,
      });
      return;
    }
    if (type === "trade" && data) {
      const prefs = notifyPrefs();
      const slot = data.kind === "entry" ? "entry" : data.result === "loss" ? "loss" : "profit";
      playSound(prefs[slot], prefs.volume);
      this.pushNotice({
        kind: "fill",
        title: `${String(data.side || data.type || "").toUpperCase()} ${data.symbol || ""}`.trim(),
        body: data.profit != null ? fmtMoney(data.profit) : "",
        symbol: data.symbol || "",
      });
      this.refresh(false);
      return;
    }
    if (type === "prop_check" && data) {
      const ok = Boolean(data.ok);
      if (!ok) noticeSound();
      this.pushNotice({
        kind: ok ? "pass" : "block",
        title: t(ok ? "notify.prop_pass" : "notify.prop_stop"),
        body: [String(data.side || "").toUpperCase(), data.symbol || "", data.volume || ""]
          .filter(Boolean)
          .join(" "),
        extra: ok ? "" : String(data.why || ""),
        symbol: data.symbol || "",
      });
      return;
    }
    if ((type === "backtest" || type === "backtest_progress") && data) {
      const running = Boolean(data.running);
      this.update({
        backtest: data,
        btBusy: running,
        btCancelling: running ? this.state.btCancelling : false,
      });
      if (!running && data.ok) {
        this.toast(t(data.cancelled ? "bt.cancelled_toast" : "history.backtest_done"));
      }
    }
  };

  async enterDesk(lic?: any) {
    document.documentElement.classList.remove("mode-auth");
    document.documentElement.classList.add("mode-desk");
    document.body.classList.remove("mode-auth");
    document.body.classList.add("mode-desk");
    if (lic && window.AurionTheme?.setPaid) {
      const paid = Boolean(lic.premium || lic.tier === "paid" || lic.status === "active");
      window.AurionTheme.setPaid(paid);
    }
    this.update({
      shell: "desk",
      license: lic || this.state.license || this.state.gateLic,
      gateErr: "",
    });

    const api = getAPI()!;
    try {
      const acc = await api.get("/api/profile");
      if (acc && acc.data) {
        this.update({ user: acc.data.user || acc.data });
      }
    } catch {}

    this.loadPlans();
    const q = new URLSearchParams(location.search);
    if (q.get("paid") === "ok") this.update({ payResult: "ok" });
    else if (q.get("paid") === "fail") this.update({ payResult: "fail" });

    const LiveSock = getLiveSocket();
    if (LiveSock) {
      try {
        if (this.liveSocket) this.liveSocket.close();
        this.liveSocket = new LiveSock(this.onLive);
        this.liveSocket.connect();
      } catch {}
    }

    try {
      const logs = await api.get("/api/logs?limit=200");
      if (logs && Array.isArray(logs.data)) {
        this.update({ logs: logs.data });
      }
    } catch {}

    await this.refresh(true);

    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      const active = document.activeElement;
      const typing =
        active &&
        (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || (active as HTMLElement).isContentEditable);
      if (!typing) this.refresh(false);
    }, 12000);

    try {
      const cal = getCalendar();
      if (cal?.startReminder) cal.startReminder();
      if (cal?.warm) cal.warm();
    } catch {}
  }

  async licenseSessionEnter(mode: "auto" | "free", lic?: any) {
    this.update({ gateBusy: true, gateErr: "" });
    const api = getAPI()!;
    try {
      const r = await api.post("/api/auth/license-session", { mode });
      const tok = r?.data?.token || r?.token;
      if (tok) api.setToken(tok);
      if (r?.data?.user) this.update({ user: r.data.user });
      if (r && r.ok === false && mode !== "free") {
        this.showGate(lic);
        this.update({ gateBusy: false, gateErr: errText(r) });
        return;
      }
      await this.enterDesk((r && r.license) || lic);
    } catch {
      await this.enterDesk(lic);
    } finally {
      this.update({ gateBusy: false });
    }
  }

  async activateKey(keyRaw: string) {
    const key = String(keyRaw || "").trim();
    if (!key) {
      this.update({ gateErr: t("auth.need_fields") });
      return false;
    }
    this.update({ gateBusy: true, gateErr: "" });
    try {
      const r = await getAPI()!.post("/api/license/activate", { key });
      if (!r || r.ok === false) {
        this.update({ gateBusy: false, gateErr: errText(r) });
        return false;
      }
      const lic = r.license || r.data || r;
      this.update({ license: lic, gateLic: lic });
      if (this.state.shell === "auth") {
        await this.licenseSessionEnter("auto", lic);
      } else {
        this.toast(t("license.activated"));
        await this.refresh(false);
      }
      this.update({ gateBusy: false });
      return true;
    } catch (e: any) {
      this.update({ gateBusy: false, gateErr: e?.message || t("errors.generic") });
      return false;
    }
  }

  showGate(lic?: any) {
    document.documentElement.classList.remove("mode-desk");
    document.documentElement.classList.add("mode-auth");
    document.body.classList.remove("mode-desk");
    document.body.classList.add("mode-auth");
    this.update({
      shell: "auth",
      gateLic: lic || this.state.gateLic,
    });
  }

  leaveDesk(msg?: string) {
    if (this.liveSocket) {
      try {
        this.liveSocket.close();
      } catch {}
      this.liveSocket = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    getAPI()?.setToken("");
    this.showGate(this.state.gateLic);
    this.update({
      user: null,
      snap: null,
      gateErr: msg || "",
    });
  }

  async logout() {
    try {
      await getAPI()?.post("/api/auth/logout", {});
    } catch {}
    this.leaveDesk(t("auth.signed_out"));
  }

  async boot() {
    window.AURION_onAuthLost = () => {
      if (this.state.shell === "desk") {
        this.leaveDesk(t("auth.session_boot"));
      }
    };
    window.cancelBacktest = () => this.cancelBacktest();

    window.addEventListener("aurion:support-expired", (e: any) => {
      this.update({ support: e?.detail || { expired: true, grace_days: 5 } });
    });

    window.addEventListener("aurion:theme", () => {
      this.update({ themeRev: this.state.themeRev + 1 });
    });

    window.addEventListener("aurion:i18n", () => {
      const code = getI18N()?.lang || "en";
      const dir = code === "fa" || code === "ar" ? "rtl" : "ltr";
      this.update({ lang: code, dir });
    });

    try {
      const bridge = window.chrome?.webview;
      if (bridge && typeof bridge.addEventListener === "function") {
        bridge.addEventListener("message", (e: any) => {
          let msg = e.data;
          if (typeof msg === "string") {
            try {
              msg = JSON.parse(msg);
            } catch {
              return;
            }
          }
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "visibility") window.__aurionWindowHidden = Boolean(msg.hidden);
          if (msg.type === "shutdown") {
            this.update({ shuttingDown: { reason: msg.reason || "window", done: false } });
          }
          if (msg.type === "ask-shutdown") {
            this.quitAurion("window");
          }
          if (msg.type === "open-signal" && msg.symbol) {
            this.openChartDesk(msg.symbol, msg.timeframe || this.state.timeframe, msg);
          }
        });
      }
    } catch {}

    const i18n = getI18N();
    if (i18n) {
      await i18n.load(i18n.lang || "en");
      i18n.apply();
      const code = i18n.lang || "en";
      const dir = code === "fa" || code === "ar" ? "rtl" : "ltr";
      document.documentElement.lang = code;
      document.documentElement.dir = dir;
      this.update({ lang: code, dir });
    }

    const api = getAPI()!;
    try {
      const meta = await api.get("/api/meta");
      if (meta && meta.ok && meta.data) {
        this.update({
          version: meta.data.version || "1.0.0",
          buildDate: meta.data.build_date || new Date().toISOString().slice(0, 10),
          buildSeq: meta.data.build_seq || "1",
        });
      }
    } catch {}

    let lic: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await api.get("/api/license");
        if (res && (res.ok || res.premium !== undefined || res.data)) {
          lic = res.data || res.license || res;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    this.update({ gateLic: lic, license: lic });

    this.dismissWelcomeCurtain();

    if (lic && (lic.premium || lic.tier === "paid" || lic.status === "active")) {
      await this.licenseSessionEnter("auto", lic);
    } else {
      this.showGate(lic);
    }
  }

  dismissWelcomeCurtain() {
    const wrap = document.getElementById("welcome");
    if (!wrap) return;
    wrap.classList.add("out");
    setTimeout(() => {
      wrap.hidden = true;
      wrap.classList.remove("out");
      const vid = document.getElementById("welcome-vid") as HTMLVideoElement | null;
      if (vid) {
        try {
          vid.pause();
          vid.removeAttribute("src");
          vid.load();
        } catch {}
      }
    }, 120);
  }

  openChartDesk(symbol: string, timeframe?: string, pendingSig?: any) {
    const tf = timeframe || this.state.timeframe || "M15";
    this.update({
      view: "charts",
      symbol,
      timeframe: tf,
      chartFocus: { symbol, timeframe: tf },
      pendingSignal: pendingSig || null,
    });
    this.loadCandles(symbol, tf);
  }

  async sendOrder(opts: {
    side: "buy" | "sell";
    symbol: string;
    volume: number;
    sl?: number;
    tp?: number;
    orderType?: string;
    price?: number;
  }) {
    if (!this.mt5Live()) {
      const err = t("errors.no_mt5");
      this.toast(err);
      return { ok: false, error: err };
    }
    const symbol = String(opts.symbol || this.defaultSymbol()).trim();
    const volume = Number(opts.volume || 0);
    if (!(volume > 0)) {
      const err = t("errors.bad_volume");
      this.toast(err);
      return { ok: false, error: err };
    }
    const body: any = {
      action: opts.orderType || opts.side,
      side: opts.side,
      symbol,
      volume,
      sl: Number(opts.sl || 0),
      tp: Number(opts.tp || 0),
      strategy: "@" + (this.state.user?.username || "desk"),
    };
    if (opts.orderType && opts.price) body.price = Number(opts.price);
    try {
      const r = await getAPI()!.post("/api/order", body);
      if (!r || r.ok === false) {
        const msg = errText(r);
        this.toast(msg);
        return { ok: false, error: msg };
      }
      this.toast(`${opts.side.toUpperCase()} ${symbol} ${fmt(volume, 2)}`);
      await this.refresh(false);
      return { ok: true, data: r };
    } catch (e: any) {
      const msg = e?.message || t("errors.generic");
      this.toast(msg);
      return { ok: false, error: msg };
    }
  }

  async runBacktest(params: {
    symbol: string;
    timeframe: string;
    kind: string;
    name: string;
    from?: string;
    to?: string;
    prop?: boolean;
  }) {
    const { symbol, timeframe, kind, name, from, to, prop } = params;
    if (!symbol) {
      this.toast(t("exec.no_ea_symbol"));
      return false;
    }
    this.update({
      view: "backtest",
      btBusy: true,
      btCancelling: false,
      backtest: {
        running: true,
        mode: "backtest",
        symbol,
        timeframe,
        strategy: name,
        progress: 0,
        from,
        to,
        prop,
      },
    });
    try {
      const body: any = { symbol, timeframe, strategy: { kind, name } };
      if (prop) body.prop = true;
      if (from) body.from = from;
      if (to) body.to = to;
      const r = await getAPI()!.post("/api/backtest", body);
      if (!r || r.ok === false) {
        this.update({
          btBusy: false,
          backtest: { ok: false, running: false, error: errText(r) },
        });
        this.toast(errText(r));
        return false;
      }
      const d = r.data || r;
      const stillRunning = Boolean(d.running);
      this.update({
        backtest: d,
        btBusy: stillRunning,
      });
      if (stillRunning) {
        this.watchBacktest();
      } else if (d.ok) {
        this.toast(t("history.backtest_done"));
      }
      return true;
    } catch (e: any) {
      this.update({
        btBusy: false,
        backtest: { ok: false, running: false, error: e?.message || "generic" },
      });
      this.toast(t("errors.generic"));
      return false;
    }
  }

  watchBacktest() {
    if (this.btPollTimer) clearInterval(this.btPollTimer);
    let misses = 0;
    this.btPollTimer = setInterval(async () => {
      if (!this.state.btBusy) {
        clearInterval(this.btPollTimer);
        this.btPollTimer = null;
        return;
      }
      try {
        const r = await getAPI()!.get("/api/backtest");
        const d = r?.data || r;
        if (!d) {
          if (++misses >= 10) {
            clearInterval(this.btPollTimer);
            this.btPollTimer = null;
            this.update({ btBusy: false });
          }
          return;
        }
        misses = 0;
        if (d.running) {
          this.update({ backtest: d });
          return;
        }
        clearInterval(this.btPollTimer);
        this.btPollTimer = null;
        this.update({
          backtest: d,
          btBusy: false,
          btCancelling: false,
        });
        if (d.ok) this.toast(t(d.cancelled ? "bt.cancelled_toast" : "history.backtest_done"));
      } catch {}
    }, 3500);
  }

  async cancelBacktest() {
    if (!this.state.btBusy && !this.state.backtest?.running) return false;
    this.update({ btCancelling: true });
    try {
      const r = await getAPI()!.post("/api/backtest/cancel", {});
      if (!r || r.ok === false) {
        this.update({ btCancelling: false });
        this.toast(errText(r));
        return false;
      }
      this.toast(t("bt.cancel_sent"));
      return true;
    } catch {
      this.update({ btCancelling: false });
      return false;
    }
  }

  async restartSystem() {
    const yes = await this.askConfirm({
      title: t("host.restart"),
      body: t("host.restart_confirm"),
      okText: t("host.restart"),
      danger: false,
    });
    if (!yes) return;
    try {
      await getAPI()!.post("/api/host/restart", {});
      this.toast(t("host.restarting"));
    } catch (e: any) {
      this.toast(e?.message || t("errors.generic"));
    }
  }

  async quitAurion(asked = "desk") {
    if (this.state.shuttingDown) return;
    try {
      if (asked === "window" && window.chrome?.webview) {
        window.chrome.webview.postMessage(JSON.stringify({ type: "ask-shutdown-shown" }));
      }
    } catch {}
    const yes = await this.askConfirm({
      title: t("quit.title"),
      body: t("quit.body"),
      okText: t("quit.confirm"),
      danger: true,
    });
    if (!yes) return;
    this.update({ shuttingDown: { reason: asked, done: false } });
    try {
      if (this.liveSocket) this.liveSocket.close();
      if (this.pollTimer) clearInterval(this.pollTimer);
    } catch {}
    try {
      if (window.chrome?.webview) {
        window.chrome.webview.postMessage(JSON.stringify({ type: "shutdown", reason: asked }));
        return;
      }
    } catch {}
    try {
      await getAPI()?.post("/api/shutdown", { reason: asked });
    } catch {}
    this.update({ shuttingDown: { reason: asked, done: true } });
  }
}

export const store = new DeskStore();
