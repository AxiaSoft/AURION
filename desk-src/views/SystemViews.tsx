import React, { useEffect, useState } from "react";
import {
  Glass,
  Button,
  Input,
  Progress,
  SegmentedControl,
  Select,
  Slider,
  Stepper,
  Switch,
} from "glisse";
import {
  store,
  t,
  hasKey,
  fmt,
  fmtNum,
  clsPnl,
  buildTag,
  getAPI,
  notifyPrefs,
  saveNotifyPrefs,
  playSound,
  SOUND_NAMES,
  SOUND_SLOTS,
} from "../store";
import { useDesk, LockedUpgradeCard, FocusBackFab } from "../shared";
import { Icon, glisseIcon } from "../icons";

/* ===========================================================================
   10. PROP CHALLENGE & RISK GUARD (`prop`)
   =========================================================================== */

const PROP_PRESETS = ["conservative", "ftmo_challenge", "myforexfunds", "the5ers", "custom"];

function loadStoredLadder() {
  try {
    const raw = JSON.parse(localStorage.getItem("aurion.prop.stages") || "null");
    if (raw && typeof raw === "object") return raw;
  } catch {}
  return {
    stages: window.AurionPropStages?.DEFAULT_STAGES || [
      { name: "phase1", target: 8 },
      { name: "phase2", target: 5 },
    ],
    index: 0,
    start: 0,
  };
}

export function PropView() {
  const s = useDesk();
  const allowed = store.licFeat("prop");
  const prop = s.snap?.prop || {};
  const profile = prop.profile || {};
  const acc = s.snap?.mt5?.account || s.snap?.account || {};

  const [preset, setPreset] = useState<string>(profile.id || "conservative");
  const [maxDaily, setMaxDaily] = useState<string>(String(profile.max_daily_loss_pct ?? 4));
  const [maxDd, setMaxDd] = useState<string>(String(profile.max_drawdown_pct ?? 8));
  const [dailyCap, setDailyCap] = useState<string>(String(profile.daily_profit_cap_pct ?? 0));
  const [maxTradesDay, setMaxTradesDay] = useState<string>(String(profile.max_trades_per_day ?? 6));
  const [maxConsecLoss, setMaxConsecLoss] = useState<string>(
    String(profile.max_consecutive_losses ?? 3)
  );
  const [saving, setSaving] = useState(false);

  const [ladderState, setLadderState] = useState(loadStoredLadder);

  useEffect(() => {
    if (profile.id) setPreset(profile.id);
    if (profile.max_daily_loss_pct != null) setMaxDaily(String(profile.max_daily_loss_pct));
    if (profile.max_drawdown_pct != null) setMaxDd(String(profile.max_drawdown_pct));
    if (profile.daily_profit_cap_pct != null) setDailyCap(String(profile.daily_profit_cap_pct));
    if (profile.max_trades_per_day != null) setMaxTradesDay(String(profile.max_trades_per_day));
    if (profile.max_consecutive_losses != null)
      setMaxConsecLoss(String(profile.max_consecutive_losses));
  }, [
    profile.id,
    profile.max_daily_loss_pct,
    profile.max_drawdown_pct,
    profile.daily_profit_cap_pct,
  ]);

  if (!allowed) {
    return (
      <div className="aur-page">
        <LockedUpgradeCard feat="prop" />
      </div>
    );
  }

  const toggleProp = async (enabled: boolean) => {
    const r = await getAPI()!.post("/api/prop/enable", { enabled });
    if (r && r.ok === false) store.toast(r.error || t("errors.generic"));
    else await store.refresh(false);
  };

  const lockOrUnlock = async (lock: boolean) => {
    const url = lock ? "/api/prop/lock" : "/api/prop/unlock";
    const r = await getAPI()!.post(url, {});
    if (r && r.ok === false) store.toast(r.error || t("errors.generic"));
    else await store.refresh(false);
  };

  const savePropRules = async () => {
    setSaving(true);
    try {
      const body: any = {
        enabled: Boolean(prop.enabled),
        preset,
        profile: {
          id: preset,
          max_daily_loss_pct: Number(maxDaily) || 4,
          max_drawdown_pct: Number(maxDd) || 8,
          daily_profit_cap_pct: Number(dailyCap) || 0,
          max_trades_per_day: Number(maxTradesDay) || 6,
          max_consecutive_losses: Number(maxConsecLoss) || 3,
        },
      };
      const r = await getAPI()!.post("/api/prop", body);
      if (r && r.ok === false) store.toast(r.error || t("errors.generic"));
      else {
        store.toast(t("common.saved"));
        await store.refresh(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const dailyUsed = Math.abs(Number(prop.daily_pl_pct || 0));
  const dailyLim = Math.max(0.1, Number(profile.max_daily_loss_pct || 5));
  const ddUsed = Math.abs(Number(prop.drawdown_pct || 0));
  const ddLim = Math.max(0.1, Number(profile.max_drawdown_pct || 10));

  const stageEval = window.AurionPropStages?.evaluate
    ? window.AurionPropStages.evaluate(
        {
          ...ladderState,
          start: ladderState.start || Number(acc.balance || 0),
        },
        { balance: Number(acc.balance || 0), locked: Boolean(prop.locked) }
      )
    : null;

  const guideSections = window.PROP_GUIDE?.SECTIONS || [];

  return (
    <div className="aur-page">
      <FocusBackFab />

      {/* Live Prop Guard Meters */}
      <div className="aur-surface aur-card">
        <div className="aur-card-head">
          <div className="aur-card-title-row">
            <Icon name="shield" className="aur-accent-text" />
            <h3>{t("nav.prop")}</h3>
          </div>
          <div className="aur-row-actions">
            <span className={`aur-status-pill ${prop.locked ? "is-bad" : prop.enabled ? "is-live" : "is-idle"}`}>
              <i className="aur-dot" />
              {prop.locked ? t("risk.locked") : prop.enabled ? t("common.on") : t("common.off")}
            </span>
            <Switch
              id="prop-enable"
              checked={Boolean(prop.enabled)}
              onCheckedChange={toggleProp}
              aria-label={t("nav.prop")}
            />
          </div>
        </div>

        <div className="aur-two-col">
          <div className="aur-meter-block">
            <div className="aur-field-label-row">
              <span>{t("risk.daily_loss") || "Daily Loss"}</span>
              <b className={`mono ${clsPnl(prop.daily_pl_pct)}`}>
                {fmt(prop.daily_pl_pct || 0, 2)}% / {fmt(dailyLim, 1)}%
              </b>
            </div>
            <Progress value={Math.min(100, (dailyUsed / dailyLim) * 100)} max={100} />
          </div>

          <div className="aur-meter-block">
            <div className="aur-field-label-row">
              <span>{t("risk.max_dd") || "Max Drawdown"}</span>
              <b className="mono down">
                {fmt(ddUsed, 2)}% / {fmt(ddLim, 1)}%
              </b>
            </div>
            <Progress value={Math.min(100, (ddUsed / ddLim) * 100)} max={100} />
          </div>
        </div>

        <div className="aur-row-actions">
          <Button
            id="pr-lock"
            size="sm"
            destructive
            icon={glisseIcon("lock")}
            onClick={() => lockOrUnlock(true)}
          >
            {t("risk.lock") || "Lock"}
          </Button>
          <Button
            id="pr-unlock"
            size="sm"
            icon={glisseIcon("check")}
            onClick={() => lockOrUnlock(false)}
          >
            {t("risk.unlock") || "Unlock"}
          </Button>
        </div>
      </div>

      {/* Challenge Stages Ladder */}
      {stageEval ? (
        <div className="aur-surface aur-card">
          <div className="aur-card-head">
            <div className="aur-card-title-row">
              <Icon name="flag" className="aur-accent-text" />
              <h3>{t("prop.stages_title") || "Challenge Stages"}</h3>
            </div>
            <Button
              size="sm"
              onClick={() => {
                const next = {
                  ...ladderState,
                  start: Number(acc.balance || 0),
                  index: 0,
                };
                setLadderState(next);
                try {
                  localStorage.setItem("aurion.prop.stages", JSON.stringify(next));
                } catch {}
              }}
            >
              {t("common.reset") || "Reset Stage Baseline"}
            </Button>
          </div>
          <div className="aur-two-col">
            {stageEval.stages.map((st: any) => (
              <div key={st.i} className="aur-meter-block">
                <div className="aur-field-label-row">
                  <span>
                    <b>{st.name || `Phase ${st.i + 1}`}</b> ({st.state})
                  </span>
                  <span className="mono">+{fmt(st.target, 1)}%</span>
                </div>
                <Progress value={st.pct || 0} max={100} />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Prop Rulebook Form */}
      <div className="aur-surface aur-card">
        <div className="aur-card-head">
          <h3>{t("risk.rules_title") || "Prop Firm Rulebook"}</h3>
        </div>

        <div className="aur-form-grid">
          <div className="aur-field-block">
            <label className="aur-label">{t("risk.preset") || "Preset Profile"}</label>
            <Select
              value={preset}
              onValueChange={setPreset}
              items={PROP_PRESETS.map((id) => ({
                value: id,
                label: hasKey("risk.preset_" + id) ? t("risk.preset_" + id) : id,
              }))}
              aria-label="Preset Profile"
            />
          </div>

          <div className="aur-field-block">
            <label className="aur-label" htmlFor="pr-dday">
              {t("risk.daily_loss") || "Max Daily Loss (%)"}
            </label>
            <div dir="ltr">
              <Input
                id="pr-dday"
                value={maxDaily}
                onValueChange={setMaxDaily}
                disabled={preset !== "custom"}
                aria-label="Max Daily Loss (%)"
              />
            </div>
          </div>

          <div className="aur-field-block">
            <label className="aur-label" htmlFor="pr-mdd">
              {t("risk.max_dd") || "Max Drawdown (%)"}
            </label>
            <div dir="ltr">
              <Input
                id="pr-mdd"
                value={maxDd}
                onValueChange={setMaxDd}
                disabled={preset !== "custom"}
                aria-label="Max Drawdown (%)"
              />
            </div>
          </div>

          <div className="aur-field-block">
            <label className="aur-label" htmlFor="pr-dtp">
              {t("risk.daily_profit_cap") || "Daily Profit Cap (%)"}
            </label>
            <div dir="ltr">
              <Input
                id="pr-dtp"
                value={dailyCap}
                onValueChange={setDailyCap}
                aria-label="Daily Profit Cap (%)"
              />
            </div>
          </div>

          <div className="aur-field-block">
            <label className="aur-label" htmlFor="pr-mtd">
              {t("risk.max_trades") || "Max Trades / Day"}
            </label>
            <div dir="ltr">
              <Input
                id="pr-mtd"
                value={maxTradesDay}
                onValueChange={setMaxTradesDay}
                aria-label="Max Trades / Day"
              />
            </div>
          </div>

          <div className="aur-field-block">
            <label className="aur-label" htmlFor="pr-mcl">
              {t("risk.max_consec") || "Max Consecutive Losses"}
            </label>
            <div dir="ltr">
              <Input
                id="pr-mcl"
                value={maxConsecLoss}
                onValueChange={setMaxConsecLoss}
                aria-label="Max Consecutive Losses"
              />
            </div>
          </div>
        </div>

        <div className="aur-row-actions">
          <Button
            variant="filled"
            loading={saving}
            icon={glisseIcon("check")}
            onClick={savePropRules}
          >
            {t("common.save")}
          </Button>
        </div>
      </div>

      {/* Embedded Prop Guide */}
      {guideSections.length ? (
        <Glass className="aur-card">
          <div className="aur-card-head">
            <div className="aur-card-title-row">
              <Icon name="book" className="aur-accent-text" />
              <h3>{window.PROP_GUIDE?.pick(guideSections[0].title, s.lang) || "Prop Guide"}</h3>
            </div>
          </div>
          <div className="aur-guide-list">
            {guideSections.map((sec) => (
              <div key={sec.id} className="aur-guide-sec">
                <h4>{window.PROP_GUIDE?.pick(sec.title, s.lang)}</h4>
                {sec.rows.slice(0, 4).map((r) => (
                  <div key={r.id} className="aur-guide-row">
                    <b>{window.PROP_GUIDE?.pick(r.label, s.lang)}</b>
                    <p
                      className="aur-sub"
                      dangerouslySetInnerHTML={{
                        __html: window.PROP_GUIDE?.pick(r, s.lang) || "",
                      }}
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Glass>
      ) : null}
    </div>
  );
}

/* ===========================================================================
   11. LICENSE & UPGRADE (`upgrade`)
   =========================================================================== */

export function UpgradeView() {
  const s = useDesk();
  const [keyInput, setKeyInput] = useState("");
  const lic = store.licObj();
  const isPrem = store.isPremium();

  const checkoutPlan = async (planId: string) => {
    try {
      const r = await getAPI()!.post("/api/billing/checkout", { plan: planId });
      const url = r?.url || r?.data?.url;
      if (url) window.open(url, "_blank", "noopener");
      else store.toast(t("upgrade.visit_store"));
    } catch {
      store.toast(t("upgrade.visit_store"));
    }
  };

  const plans =
    Array.isArray(s.plans) && s.plans.length
      ? s.plans
      : [
          { id: "monthly", name: "Monthly Pro", price: "$29" },
          { id: "yearly", name: "Annual Institutional", price: "$249" },
        ];

  return (
    <div className="aur-page">
      <div className="aur-surface aur-card">
        <div className="aur-card-head">
          <div className="aur-card-title-row">
            <Icon name="key" className="aur-accent-text" />
            <h3>{t("nav.upgrade")}</h3>
          </div>
          <span className={`aur-status-pill ${isPrem ? "is-live" : "is-idle"}`}>
            <i className="aur-dot" />
            {isPrem ? t("license.premium") || "PREMIUM" : t("license.free") || "STANDARD"}
          </span>
        </div>

        {lic.expires_at ? (
          <p className="aur-sub mono">
            {t("license.expires") || "Expires"}: {String(lic.expires_at).slice(0, 10)}
          </p>
        ) : null}

        <div className="aur-form-field">
          <label className="aur-label" htmlFor="upg-key">
            {t("keygate.key")}
          </label>
          <div className="aur-stepper-row" dir="ltr">
            <div className="aur-flex-1">
              <Input
                id="upg-key"
                value={keyInput}
                onValueChange={setKeyInput}
                clearable
                placeholder="AXIA-M1-XXXX-XXXX-XXXX"
              />
            </div>
            <Button
              variant="filled"
              loading={s.gateBusy}
              icon={glisseIcon("check")}
              onClick={() => store.activateKey(keyInput)}
            >
              {t("keygate.activate")}
            </Button>
          </div>
        </div>
        {s.gateErr ? <p className="aur-err">{s.gateErr}</p> : null}
      </div>

      <div className="aur-cards-grid">
        {plans.map((pl: any, idx: number) => (
          <div key={pl.id || idx} className="aur-surface aur-card">
            <div className="aur-card-head">
              <h3>{pl.name || pl.title || pl.id}</h3>
              {pl.price ? <b className="mono aur-accent-text">{pl.price}</b> : null}
            </div>
            {pl.description ? <p className="aur-sub">{pl.description}</p> : null}
            <div className="aur-row-actions">
              <Button
                variant="filled"
                icon={glisseIcon("star")}
                onClick={() => checkoutPlan(pl.id || "monthly")}
              >
                {t("keygate.buy")}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ===========================================================================
   12. SETTINGS (`settings`)
   =========================================================================== */

export function SettingsView() {
  const s = useDesk();
  const [section, setSection] = useState("broker");

  const mt = s.snap?.mt5 || {};
  const st = s.snap?.strategy || {};
  const tg = s.snap?.telegram || {};

  const [login, setLogin] = useState(String(mt.account?.login || ""));
  const [password, setPassword] = useState("");
  const [server, setServer] = useState(String(mt.account?.server || ""));
  const [savingMt5, setSavingMt5] = useState(false);

  const [volMode, setVolMode] = useState<string>(st.volume_mode || "auto");
  const [manualVol, setManualVol] = useState<number>(Number(st.manual_volume || 0.1));
  const [maxOpen, setMaxOpen] = useState<number>(Number(st.max_open || 3));

  const [tgToken, setTgToken] = useState("");
  const [tgChat, setTgChat] = useState("");
  const [updStatus, setUpdStatus] = useState<any>(null);
  const [checkingUpd, setCheckingUpd] = useState(false);

  const [prefs, setPrefs] = useState(notifyPrefs);

  const saveMt5 = async () => {
    setSavingMt5(true);
    try {
      const r = await getAPI()!.post("/api/mt5/connect", {
        login: Number(login.trim()) || 0,
        password,
        server: server.trim(),
      });
      if (r && r.ok === false) store.toast(r.error || t("errors.generic"));
      else {
        store.toast(t("common.saved"));
        await store.refresh(false);
      }
    } finally {
      setSavingMt5(false);
    }
  };

  const saveRobot = async (patch: Record<string, any>) => {
    const r = await getAPI()!.post("/api/auto", patch);
    if (r && r.ok === false) store.toast(r.error || t("errors.generic"));
    else await store.refresh(false);
  };

  const checkUpdates = async () => {
    setCheckingUpd(true);
    try {
      const r = await getAPI()!.post("/api/system/update/check", {});
      setUpdStatus(r?.data || r);
    } catch {
      store.toast(t("errors.generic"));
    } finally {
      setCheckingUpd(false);
    }
  };

  return (
    <div className="aur-page">
      <FocusBackFab />

      <div className="aur-surface aur-card aur-market-bar">
        <SegmentedControl
          size="sm"
          value={section}
          onValueChange={setSection}
          items={[
            { value: "broker", label: "MT5" },
            { value: "robot", label: t("settings.robot") || "Robot & Money" },
            { value: "appearance", label: t("nav.themes") || "Appearance" },
            { value: "notifications", label: t("notify.bell") || "Alerts" },
            { value: "system", label: t("settings.system") || "System" },
          ]}
        />
      </div>

      {/* Broker / MetaTrader 5 */}
      {section === "broker" ? (
        <div className="aur-surface aur-card">
          <div className="aur-card-head">
            <div className="aur-card-title-row">
              <Icon name="building" className="aur-accent-text" />
              <h3>MetaTrader 5</h3>
            </div>
            <span className={`aur-status-pill ${store.mt5Live() ? "is-live" : "is-idle"}`} id="s-chip">
              <i className="aur-dot" />
              {store.mt5Live() ? t("status.mt5_live") : t("status.mt5_down")}
            </span>
          </div>

          <p className="aur-sub" id="s-msg">
            {mt.last_error || (mt.connected ? t("status.mt5_live") : t("status.mt5_down"))}
          </p>

          <div className="aur-form-grid" dir="ltr">
            <div className="aur-field-block">
              <label className="aur-label">Login</label>
              <Input value={login} onValueChange={setLogin} placeholder="5123456" />
            </div>
            <div className="aur-field-block">
              <label className="aur-label">Password</label>
              <Input
                type="password"
                value={password}
                onValueChange={setPassword}
                placeholder="••••••••"
              />
            </div>
            <div className="aur-field-block">
              <label className="aur-label">Server</label>
              <Input value={server} onValueChange={setServer} placeholder="Broker-Server" />
            </div>
          </div>

          <div className="aur-row-actions">
            <Button
              variant="filled"
              loading={savingMt5}
              icon={glisseIcon("check")}
              onClick={saveMt5}
            >
              {t("common.save")}
            </Button>
            <Button
              icon={glisseIcon("download")}
              onClick={async () => {
                const r = await getAPI()!.get("/api/experts/source?id=bridge");
                if (!r?.ok || !r?.data?.source) {
                  store.toast(r?.error || t("errors.generic"));
                  return;
                }
                const blob = new Blob([r.data.source], { type: "text/plain;charset=utf-8" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = r.data.filename || "AurionBridge.mq5";
                document.body.appendChild(a);
                a.click();
                setTimeout(() => {
                  URL.revokeObjectURL(url);
                  a.remove();
                }, 4000);
                store.toast(t("common.saved"));
              }}
            >
              {t("settings.install_ea") || "Download EA Bridge"}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Robot & Position Sizing */}
      {section === "robot" ? (
        <div className="aur-surface aur-card">
          <div className="aur-card-head">
            <div className="aur-card-title-row">
              <Icon name="bolt" className="aur-accent-text" />
              <h3>{t("settings.robot") || "Robot & Money Management"}</h3>
            </div>
          </div>

          <div className="aur-two-col">
            <div className="aur-field-block">
              <label className="aur-label">{t("settings.lot_mode") || "Volume Sizing"}</label>
              <SegmentedControl
                size="sm"
                value={volMode}
                onValueChange={(m) => {
                  setVolMode(m);
                  saveRobot({ volume_mode: m });
                }}
                items={[
                  { value: "auto", label: "Auto Risk" },
                  { value: "manual", label: "Fixed Lot" },
                ]}
              />
            </div>

            <div className="aur-field-block">
              <div className="aur-field-label-row">
                <label className="aur-label">{t("exec.volume")}</label>
                <b className="mono">{fmt(manualVol, 2)}</b>
              </div>
              <Stepper
                value={manualVol}
                min={0.01}
                max={50}
                step={0.01}
                onValueChange={(v) => {
                  const clean = Number(v.toFixed(2));
                  setManualVol(clean);
                  saveRobot({ manual_volume: clean });
                }}
                aria-label={t("exec.volume")}
              />
            </div>

            <div className="aur-field-block">
              <div className="aur-field-label-row">
                <label className="aur-label">{t("settings.max_open") || "Max Open Trades"}</label>
                <b className="mono">{maxOpen}</b>
              </div>
              <Stepper
                value={maxOpen}
                min={1}
                max={25}
                step={1}
                onValueChange={(v) => {
                  setMaxOpen(v);
                  saveRobot({ max_open: v });
                }}
                aria-label="Max Open Trades"
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* Quick Appearance & Theme Gallery Link */}
      {section === "appearance" ? (
        <div className="aur-surface aur-card">
          <div className="aur-card-head">
            <div className="aur-card-title-row">
              <Icon name="sun" className="aur-accent-text" />
              <h3>{t("nav.themes") || "Themes & Liquid Glass"}</h3>
            </div>
            <Button
              variant="filled"
              icon={glisseIcon("spark")}
              onClick={() => store.show("themes")}
            >
              {t("themes.open_gallery") || "Open Theme Studio"}
            </Button>
          </div>

          <div className="aur-two-col">
            <div className="aur-field-block">
              <label className="aur-label">{t("settings.language") || "Language"}</label>
              <SegmentedControl
                size="sm"
                value={s.lang}
                onValueChange={(c) => store.setLang(c)}
                items={[
                  { value: "en", label: "English" },
                  { value: "fa", label: "فارسی" },
                  { value: "ar", label: "العربية" },
                ]}
              />
            </div>

            <div className="aur-field-block">
              <div className="aur-switch-row">
                <span>Liquid Glass Optics</span>
                <Switch
                  checked={document.documentElement.dataset.glass !== "off"}
                  onCheckedChange={(on) => {
                    document.documentElement.dataset.glass = on ? "on" : "off";
                    try {
                      localStorage.setItem("aurion.glass", on ? "on" : "off");
                    } catch {}
                    window.AurionSkin?.apply?.();
                    store.update({ themeRev: s.themeRev + 1 });
                  }}
                  aria-label="Liquid Glass Optics"
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Sound & Telegram Notifications */}
      {section === "notifications" ? (
        <>
          <div className="aur-surface aur-card">
            <div className="aur-card-head">
              <div className="aur-card-title-row">
                <Icon name="volume" className="aur-accent-text" />
                <h3>{t("notify.sounds") || "Audio Alerts"}</h3>
              </div>
              <b className="mono">{Math.round(prefs.volume * 100)}%</b>
            </div>

            <Slider
              min={0}
              max={100}
              step={5}
              value={Math.round(prefs.volume * 100)}
              onValueChange={(v) => {
                const next = saveNotifyPrefs({ volume: v / 100 });
                setPrefs(next);
              }}
              aria-label="Volume"
            />

            <div className="aur-form-grid">
              {SOUND_SLOTS.map((slot) => (
                <div key={slot} className="aur-field-block">
                  <label className="aur-label">{slot.toUpperCase()}</label>
                  <Select
                    size="sm"
                    value={prefs[slot]}
                    onValueChange={(val) => {
                      const next = saveNotifyPrefs({ [slot]: val });
                      setPrefs(next);
                      playSound(val, next.volume);
                    }}
                    items={SOUND_NAMES.map((sn) => ({ value: sn, label: sn }))}
                    aria-label={slot}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="aur-surface aur-card">
            <div className="aur-card-head">
              <div className="aur-card-title-row">
                <Icon name="send" className="aur-accent-text" />
                <h3>Telegram Bridge</h3>
              </div>
              <Switch
                checked={Boolean(tg.enabled)}
                onCheckedChange={async (enabled) => {
                  await getAPI()!.post("/api/telegram", { enabled });
                  store.refresh(false);
                }}
                aria-label="Telegram Bridge"
              />
            </div>

            <div className="aur-two-fields" dir="ltr">
              <Input
                value={tgToken}
                onValueChange={setTgToken}
                placeholder="Bot token"
                aria-label="Telegram Bot Token"
              />
              <Input
                value={tgChat}
                onValueChange={setTgChat}
                placeholder="Chat ID"
                aria-label="Telegram Chat ID"
              />
            </div>

            <div className="aur-row-actions">
              <Button
                size="sm"
                variant="filled"
                onClick={async () => {
                  const r = await getAPI()!.post("/api/telegram", {
                    enabled: true,
                    token: tgToken.trim() || undefined,
                    chat_id: tgChat.trim() || undefined,
                  });
                  store.toast(r?.ok ? t("common.saved") : r?.error || t("errors.generic"));
                  store.refresh(false);
                }}
              >
                {t("common.save")}
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {/* System, Updates & Power */}
      {section === "system" ? (
        <div className="aur-surface aur-card">
          <div className="aur-card-head">
            <div className="aur-card-title-row">
              <Icon name="wrench" className="aur-accent-text" />
              <h3>{t("settings.system") || "System & Updates"}</h3>
            </div>
            <span className="mono aur-badge">{buildTag(s.buildDate, s.buildSeq)}</span>
          </div>

          <div className="aur-row-actions">
            <Button
              loading={checkingUpd}
              icon={glisseIcon("refresh")}
              onClick={checkUpdates}
            >
              {t("upd.check") || "Check for Updates"}
            </Button>
            <Button icon={glisseIcon("refresh")} onClick={() => store.restartSystem()}>
              {t("host.restart")}
            </Button>
            <Button
              destructive
              icon={glisseIcon("power")}
              onClick={() => store.quitAurion("desk")}
            >
              {t("quit.title") || "Shut Down"}
            </Button>
          </div>

          {updStatus ? (
            <p className="aur-sub mono">
              {updStatus.available || updStatus.update_available
                ? `${t("upd.available")}: ${updStatus.latest?.version || "new build"}`
                : t("upd.up_to_date") || "AURION is up to date."}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ===========================================================================
   13. THEMES & MATERIAL STUDIO (`themes`)
   =========================================================================== */

export function ThemesView() {
  const s = useDesk();
  const [, bump] = useState(0);
  const T = window.AurionTheme;
  const SK = window.AurionSkin;

  if (!T || !SK) {
    return (
      <div className="aur-page">
        <Glass className="aur-card">
          <p className="aur-sub">Theme engine unavailable.</p>
        </Glass>
      </div>
    );
  }

  const allThemes: any[] = Array.isArray(T.THEMES) ? T.THEMES : [];
  const activeId = T.effective ? T.effective() : T.DEFAULT;
  const knobs = T.knobs ? T.knobs() : { blur: 24, radius: 18, shadow: 40 };
  const accents = Object.keys(SK.ACCENTS || {});
  const curAccent = SK.getAccent ? SK.getAccent() : "aurora";
  const lightLocked = T.lightLocked ? T.lightLocked() : false;
  const curMode = document.documentElement.dataset.theme || "dark";

  const selectTheme = (id: string) => {
    if (!store.isPremium() && id !== T.DEFAULT) {
      store.toast(t("themes.locked_toast"));
      store.show("upgrade");
      return;
    }
    T.set(id);
    SK.apply?.();
    bump((x) => x + 1);
    store.update({ themeRev: s.themeRev + 1 });
  };

  return (
    <div className="aur-page">
      {/* Mode & Accent Picker */}
      <div className="aur-surface aur-card">
        <div className="aur-card-head">
          <div className="aur-card-title-row">
            <Icon name="spark" className="aur-accent-text" />
            <h3>{t("nav.themes") || "Appearance & Liquid Glass Studio"}</h3>
          </div>
          {!lightLocked ? (
            <SegmentedControl
              size="sm"
              value={curMode}
              onValueChange={(mode) => {
                document.documentElement.dataset.theme = mode;
                try {
                  localStorage.setItem("aurion.theme", mode);
                } catch {}
                SK.apply?.();
                bump((x) => x + 1);
                store.update({ themeRev: s.themeRev + 1 });
              }}
              items={[
                { value: "dark", label: "Dark" },
                { value: "light", label: "Light" },
              ]}
            />
          ) : null}
        </div>

        <div className="aur-accent-swatches">
          {accents.map((accName) => {
            const trip = SK.ACCENTS[accName];
            const hex = Array.isArray(trip) ? trip[0] : "#1fb978";
            const active = curAccent === accName;
            return (
              <button
                key={accName}
                type="button"
                className={`aur-swatch ${active ? "is-active" : ""}`}
                style={{ background: hex }}
                aria-label={accName}
                onClick={() => {
                  SK.setAccent(accName);
                  bump((x) => x + 1);
                  store.update({ themeRev: s.themeRev + 1 });
                }}
              />
            );
          })}
        </div>
      </div>

      {/* Theme Gallery */}
      <div className="aur-cards-grid" id="set-theme-grid">
        {allThemes.map((th: any) => {
          const id = th.id;
          const locked = !store.isPremium() && id !== T.DEFAULT;
          const selected = activeId === id;
          const nameKey = `themes.${id}_name`;
          const title = hasKey(nameKey) ? t(nameKey) : th.name || id;
          return (
            <Glass
              key={id}
              interactive
              tint={selected ? "var(--accent)" : undefined}
              className={`aur-card aur-theme-card ${selected ? "is-active" : ""}`}
              onClick={() => selectTheme(id)}
            >
              <div className="aur-card-head">
                <b>{title}</b>
                {locked ? (
                  <Icon name="lock" size={16} />
                ) : selected ? (
                  <Icon name="check" size={16} className="aur-accent-text" />
                ) : null}
              </div>
              <span className="mono aur-dim">{th.skin || "glass"}</span>
            </Glass>
          );
        })}
      </div>

      {/* Material Knobs */}
      <div className="aur-surface aur-card" id="set-theme-custom">
        <div className="aur-card-head">
          <h3>{t("themes.customize") || "Material Fine-Tuning"}</h3>
          <Button
            size="sm"
            onClick={() => {
              T.reset?.();
              SK.apply?.();
              bump((x) => x + 1);
            }}
          >
            {t("common.reset") || "Reset"}
          </Button>
        </div>

        <div className="aur-form-grid">
          <div className="aur-field-block">
            <div className="aur-field-label-row">
              <span>Frost Blur</span>
              <b className="mono">{knobs.blur ?? 24}px</b>
            </div>
            <Slider
              min={0}
              max={48}
              step={1}
              value={Number(knobs.blur ?? 24)}
              onValueChange={(v) => {
                T.edit?.({ blur: v });
                bump((x) => x + 1);
              }}
              aria-label="Frost Blur"
            />
          </div>

          <div className="aur-field-block">
            <div className="aur-field-label-row">
              <span>Corner Radius</span>
              <b className="mono">{knobs.radius ?? 18}px</b>
            </div>
            <Slider
              min={4}
              max={32}
              step={1}
              value={Number(knobs.radius ?? 18)}
              onValueChange={(v) => {
                T.edit?.({ radius: v });
                bump((x) => x + 1);
              }}
              aria-label="Corner Radius"
            />
          </div>

          <div className="aur-field-block">
            <div className="aur-field-label-row">
              <span>Depth Shadow</span>
              <b className="mono">{knobs.shadow ?? 40}%</b>
            </div>
            <Slider
              min={0}
              max={100}
              step={2}
              value={Number(knobs.shadow ?? 40)}
              onValueChange={(v) => {
                T.edit?.({ shadow: v });
                bump((x) => x + 1);
              }}
              aria-label="Depth Shadow"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ===========================================================================
   14. ABOUT AURION (`about`)
   =========================================================================== */

export function AboutView() {
  const s = useDesk();
  const stamp = buildTag(s.buildDate, s.buildSeq);

  return (
    <div className="aur-page">
      <Glass className="aur-card aur-about-hero">
        <div className="aur-about-brand">
          <img src="icons/mark.png?v=desk47" alt="AURION" className="aur-about-logo" />
          <div>
            <h2>AURION</h2>
            <p className="aur-sub">{t("brand.tagline")}</p>
            <div className="aur-row-actions">
              <span className="aur-badge mono">v{s.version}</span>
              <span className="aur-badge mono">{stamp}</span>
            </div>
          </div>
        </div>
      </Glass>

      <div className="aur-two-col">
        <Glass className="aur-card">
          <div className="aur-card-head">
            <div className="aur-card-title-row">
              <Icon name="shield" className="aur-accent-text" />
              <h3>{t("auth.licensed_by")}</h3>
            </div>
          </div>
          <p className="aur-sub">{t("auth.point1")}</p>
          <p className="aur-sub">{t("auth.point2")}</p>
          <p className="aur-sub">{t("auth.point3")}</p>
        </Glass>

        <Glass className="aur-card">
          <div className="aur-card-head">
            <div className="aur-card-title-row">
              <Icon name="headset" className="aur-accent-text" />
              <h3>{t("about.support") || "Diagnostics & Support"}</h3>
            </div>
          </div>
          <div className="aur-kv-grid">
            <div className="aur-kv-item">
              <span>Engine</span>
              <b className="mono">{store.engineLive() ? "ONLINE" : "OFFLINE"}</b>
            </div>
            <div className="aur-kv-item">
              <span>MT5</span>
              <b className="mono">{store.mt5Live() ? "CONNECTED" : "DISCONNECTED"}</b>
            </div>
            <div className="aur-kv-item">
              <span>Active Charts</span>
              <b className="mono">{fmtNum(store.liveAgents().length, 0)}</b>
            </div>
          </div>
        </Glass>
      </div>
    </div>
  );
}
