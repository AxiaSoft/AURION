import React, { useSyncExternalStore } from "react";
import { Glass, Button, Combobox } from "glisse";
import { store, t, fmt, clsPnl } from "./store";
import { Icon, glisseIcon, IconName } from "./icons";
import { ViewId } from "./types";

export function useDesk() {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/**
 * Locked feature prompt card (only rendered when licence does NOT unlock `feat`).
 * Note: demo-mode.test.js asserts zero `.locked-feature` elements when unlocked.
 */
export function LockedUpgradeCard({
  feat,
  titleKey,
  bodyKey,
}: {
  feat: string;
  titleKey?: string;
  bodyKey?: string;
}) {
  if (store.licFeat(feat)) return null;
  return (
    <div className="aur-surface aur-card locked-feature">
      <div className="aur-card-head">
        <div className="aur-card-title-row">
          <Icon name="lock" className="aur-accent-text" />
          <h3>{t(titleKey || "upgrade.locked_title")}</h3>
        </div>
      </div>
      <p className="aur-sub">{t(bodyKey || "upgrade.locked_sub")}</p>
      <div className="aur-row-actions">
        <Button
          variant="filled"
          icon={glisseIcon("key")}
          onClick={() => store.show("upgrade")}
        >
          {t("nav.upgrade")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Stat tile inside a Glass container or KPI grid.
 */
export function KpiTile({
  label,
  value,
  sub,
  tone,
  mono = true,
  icon,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: string;
  mono?: boolean;
  icon?: IconName;
}) {
  return (
    <Glass className="aur-kpi">
      <div className="aur-kpi-top">
        <span className="aur-kpi-label">{label}</span>
        {icon ? <Icon name={icon} className="aur-kpi-ic" /> : null}
      </div>
      <div className={`aur-kpi-val ${mono ? "mono" : ""} ${tone || ""}`}>{value}</div>
      {sub ? <div className="aur-kpi-sub">{sub}</div> : null}
    </Glass>
  );
}

/**
 * Reusable live Open Positions table across Command, Markets, and Execution.
 */
export function PositionsTable({
  positions,
  showClose = true,
  id,
}: {
  positions: any[];
  showClose?: boolean;
  id?: string;
}) {
  const [closingTicket, setClosingTicket] = React.useState<number | null>(null);

  if (!positions.length) {
    return (
      <div id={id} className="aur-empty">
        <Icon name="layers" className="aur-empty-ic" />
        <span>{t("status.no_positions")}</span>
      </div>
    );
  }

  return (
    <div id={id} className="aur-table-wrap">
      <table className="aur-table">
        <thead>
          <tr>
            <th scope="col">{t("table.ticket")}</th>
            <th scope="col">{t("table.symbol")}</th>
            <th scope="col">{t("table.side")}</th>
            <th scope="col">{t("table.volume")}</th>
            <th scope="col">{t("table.open")}</th>
            <th scope="col">{t("table.current")}</th>
            <th scope="col">{t("table.sl")}</th>
            <th scope="col">{t("table.tp")}</th>
            <th scope="col">{t("table.profit")}</th>
            {showClose ? <th scope="col" aria-label={t("common.close")} /> : null}
          </tr>
        </thead>
        <tbody>
          {positions.map((p) => {
            const side = String(p.type || p.side || "buy").toLowerCase();
            const profit = Number(p.profit || 0);
            const sym = String(p.symbol || "");
            const busy = closingTicket === Number(p.ticket);
            return (
              <tr
                key={String(p.ticket)}
                className="aur-pos-row"
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest("button")) return;
                  if (sym) store.openChartDesk(sym, p.timeframe);
                }}
              >
                <td className="mono">{p.ticket}</td>
                <td className="mono">
                  <b>{sym}</b>
                </td>
                <td>
                  <span className={`aur-side-pill is-${side === "sell" ? "sell" : "buy"}`}>
                    {side.toUpperCase()}
                  </span>
                </td>
                <td className="mono">{fmt(p.volume, 2)}</td>
                <td className="mono">{store.fmtPrice(p.price_open, sym)}</td>
                <td className="mono">{store.fmtPrice(p.price_current || p.price, sym)}</td>
                <td className="mono">{p.sl ? store.fmtPrice(p.sl, sym) : "\u2014"}</td>
                <td className="mono">{p.tp ? store.fmtPrice(p.tp, sym) : "\u2014"}</td>
                <td className={`mono ${clsPnl(profit)}`}>
                  <b>
                    {profit > 0 ? "+" : ""}
                    {fmt(profit, 2)}
                  </b>
                </td>
                {showClose ? (
                  <td className="aur-td-act">
                    <Button
                      size="sm"
                      destructive
                      loading={busy}
                      aria-label={t("exec.close")}
                      icon={glisseIcon("close")}
                      onClick={async () => {
                        setClosingTicket(Number(p.ticket));
                        await store.closePosition(Number(p.ticket));
                        setClosingTicket(null);
                      }}
                    />
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Symbol selector built on Glisse `Combobox` over live EA / tick symbols.
 */
export function SymbolPicker({
  value,
  onChange,
  size = "md",
}: {
  value: string;
  onChange: (sym: string) => void;
  size?: "sm" | "md" | "lg";
}) {
  const symbols = store.liveSymbols();
  const [query, setQuery] = React.useState("");

  if (!symbols.length) {
    return (
      <Button size={size} disabled icon={glisseIcon("pulse")}>
        {t("exec.no_ea_symbol_short")}
      </Button>
    );
  }

  const items = symbols.map((s) => ({
    value: s.symbol,
    label: s.timeframe ? `${s.symbol} · ${s.timeframe}` : s.symbol,
  }));

  return (
    <Combobox
      items={items}
      value={value || symbols[0].symbol}
      onValueChange={(val) => {
        if (val) onChange(val);
      }}
      inputValue={query}
      onInputValueChange={setQuery}
      size={size}
      icon={glisseIcon("search")}
      placeholder={t("markets.search_sym")}
      aria-label={t("markets.symbol")}
    />
  );
}

/**
 * Floating round Back button when navigating into focused Settings / Prop from Backtest.
 */
export function FocusBackFab() {
  const s = useDesk();
  if (!s.setFocusFrom) return null;
  const backTarget = s.setFocusFrom as ViewId;
  return (
    <div className="aur-focus-fab">
      <Button
        variant="filled"
        size="lg"
        icon={glisseIcon("back")}
        aria-label={t("risk.back_to_bt")}
        onClick={() => {
          store.update({ setFocus: "", setFocusFrom: "" });
          store.show(backTarget);
        }}
      >
        {t("risk.back_to_bt")}
      </Button>
    </div>
  );
}
