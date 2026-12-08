import React, { useEffect } from "react";
import {
  SidebarProvider,
  Sidebar,
  SidebarTrigger,
  SidebarInset,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  ScrollArea,
  TabBar,
  Button,
  Menu,
} from "glisse";
import { store, t, fmt } from "./store";
import { useDesk } from "./shared";
import { Icon, glisseIcon, IconName } from "./icons";
import { ViewId } from "./types";
import { AuthGateView } from "./views/AuthGateView";
import { CommandView, MarketsView } from "./views/TradingViews";
import {
  IntelligenceView,
  CalendarView,
  StrategiesView,
  ChartsView,
  TerminalView,
} from "./views/AnalysisViews";
import { BacktestView, HistoryView } from "./views/BacktestHistoryViews";
import {
  PropView,
  UpgradeView,
  SettingsView,
  ThemesView,
  AboutView,
} from "./views/SystemViews";
import { DeskOverlays } from "./Overlays";

const NAV_GROUPS: Array<{
  labelKey: string;
  fallback: string;
  items: Array<{ id: ViewId; labelKey: string; icon: IconName }>;
}> = [
  {
    labelKey: "nav.group_desk",
    fallback: "Trading Desk",
    items: [
      { id: "command", labelKey: "nav.command", icon: "grid" },
      { id: "markets", labelKey: "nav.markets", icon: "pulse" },
      { id: "charts", labelKey: "nav.charts", icon: "layers" },
      { id: "intelligence", labelKey: "nav.intelligence", icon: "spark" },
      { id: "calendar", labelKey: "nav.calendar", icon: "cal" },
    ],
  },
  {
    labelKey: "nav.group_automation",
    fallback: "Automation & Risk",
    items: [
      { id: "strategies", labelKey: "nav.strategies", icon: "code" },
      { id: "prop", labelKey: "nav.prop", icon: "shield" },
      { id: "backtest", labelKey: "nav.backtest", icon: "flask" },
      { id: "history", labelKey: "nav.history", icon: "book" },
      { id: "terminal", labelKey: "nav.terminal", icon: "term" },
    ],
  },
  {
    labelKey: "nav.group_system",
    fallback: "System",
    items: [
      { id: "themes", labelKey: "nav.themes", icon: "sun" },
      { id: "upgrade", labelKey: "nav.upgrade", icon: "key" },
      { id: "settings", labelKey: "nav.settings", icon: "gear" },
      { id: "about", labelKey: "nav.about", icon: "info" },
    ],
  },
];

function ActiveStageView({ view }: { view: ViewId }) {
  switch (view) {
    case "command":
      return <CommandView />;
    case "markets":
      return <MarketsView />;
    case "intelligence":
      return <IntelligenceView />;
    case "calendar":
      return <CalendarView />;
    case "strategies":
      return <StrategiesView />;
    case "prop":
      return <PropView />;
    case "charts":
      return <ChartsView />;
    case "terminal":
      return <TerminalView />;
    case "backtest":
      return <BacktestView />;
    case "history":
      return <HistoryView />;
    case "upgrade":
      return <UpgradeView />;
    case "settings":
      return <SettingsView />;
    case "themes":
      return <ThemesView />;
    case "about":
      return <AboutView />;
    default:
      return <CommandView />;
  }
}

export function DeskApp({ externalStatusNodes = [] }: { externalStatusNodes?: Element[] }) {
  const s = useDesk();
  const hdrStatusRef = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    store.boot();
  }, []);

  useEffect(() => {
    const el = hdrStatusRef.current;
    if (!el || !externalStatusNodes.length) return;
    for (const node of externalStatusNodes) {
      if (!node.isConnected) {
        el.prepend(node);
      }
    }
  });

  const isPrem = store.isPremium();
  const engineUp = store.engineLive();
  const mt5Up = store.mt5Live();
  const eaUp = store.eaLive();
  const acc = s.snap?.mt5?.account || s.snap?.account || {};
  const killed = Boolean(s.snap?.kill_switch);
  const unreadNotifs = s.notifLog.some((n) => !n.read);

  const cycleLang = () => {
    const order = ["en", "fa", "ar"];
    const next = order[(order.indexOf(s.lang) + 1) % order.length];
    store.setLang(next);
  };

  const toggleThemeMode = () => {
    const cur = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    const next = cur === "light" ? "dark" : "light";
    if (next === "light" && window.AurionTheme?.lightLocked?.()) {
      store.show("themes");
      return;
    }
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("aurion.theme", next);
    } catch {}
    window.AurionSkin?.apply?.();
    store.update({ themeRev: s.themeRev + 1 });
  };

  const pageTitle = t(`nav.${s.view}`);

  return (
    <div id="aurion-spa-root" dir={s.dir} className="aur-root-shell">
      {/* Auth / License Gate */}
      <AuthGateView />

      {/* Main Trading Desk Shell */}
      <section id="desk" className={s.shell === "desk" ? "aur-desk-shell" : "hidden"}>
        <SidebarProvider breakpoint={960}>
          <Sidebar
            id="nav"
            side="start"
            collapsible="offcanvas"
            value={s.view}
            onValueChange={(v) => store.show(v as ViewId)}
          >
            <SidebarHeader>
              <div className="aur-sidebar-brand">
                <img src="icons/mark.png?v=desk47" alt="AURION" className="aur-sidebar-logo" />
                <div className="aur-sidebar-brand-txt">
                  <b>AURION</b>
                  <small className="mono">{s.version ? `v${s.version}` : "MT5"}</small>
                </div>
              </div>
            </SidebarHeader>

            <SidebarContent>
              {NAV_GROUPS.map((grp) => (
                <SidebarGroup key={grp.labelKey}>
                  <SidebarGroupLabel>
                    {typeof I18N !== "undefined" && I18N.has?.(grp.labelKey) ? t(grp.labelKey) : grp.fallback}
                  </SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {grp.items.map((item) => (
                        <SidebarMenuItem key={item.id}>
                          <SidebarMenuButton
                            value={item.id}
                            isActive={s.view === item.id}
                            data-view={item.id}
                            onClick={() => store.show(item.id)}
                          >
                            <Icon name={item.icon} size={18} />
                            <span>{t(item.labelKey)}</span>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
            </SidebarContent>

            <SidebarFooter>
              <button
                type="button"
                id="nav-acc"
                className={`aur-nav-acc ${isPrem ? "prem" : ""}`}
                onClick={() => store.show("upgrade")}
              >
                <Icon name={isPrem ? "star" : "key"} size={16} />
                <div className="aur-nav-acc-txt">
                  <b>{isPrem ? "AURION PRO" : t("nav.upgrade")}</b>
                  <small className="mono">
                    {acc.server ? acc.server : isPrem ? "Active" : "Standard"}
                  </small>
                </div>
              </button>
            </SidebarFooter>
          </Sidebar>

          <SidebarInset className="aur-inset">
            {/* Top Translucent Glisse Header */}
            <header className="top aur-top-header">
              <div className="aur-top-start">
                <SidebarTrigger aria-label="Toggle sidebar" />
                <h2 id="page-title" className="aur-sr-only">
                  {pageTitle}
                </h2>
                <span className="aur-top-view-title">{pageTitle}</span>
              </div>

              {/* Status Chips — outside `.top-actions` */}
              <div className="hdr-status aur-hdr-status" id="hdr-status" ref={hdrStatusRef}>
                <span
                  className="st-chip aur-st-chip"
                  id="st-engine"
                  data-state={engineUp ? "live" : "down"}
                >
                  <i className="aur-dot" />
                  Engine
                </span>
                <span
                  className="st-chip mt5 aur-st-chip"
                  id="st-mt5"
                  data-state={mt5Up ? "live" : "down"}
                >
                  <i className="aur-dot" />
                  MT5
                </span>
                <span
                  className="st-chip tape aur-st-chip"
                  id="st-tape"
                  data-state={eaUp ? "live" : "idle"}
                >
                  <i className="aur-dot" />
                  EA
                </span>
                {acc.equity != null ? (
                  <span className="st-eq mono aur-st-eq" id="st-eq">
                    {fmt(acc.equity, 2)} {acc.currency || "USD"}
                  </span>
                ) : (
                  <span className="st-eq mono" id="st-eq" />
                )}
              </div>

              {/* Action Controls */}
              <div className="top-actions aur-top-actions">
                <div className="aur-bell-wrap">
                  <Button
                    id="btn-bell"
                    size="sm"
                    aria-label={t("notify.bell")}
                    icon={glisseIcon("bell")}
                    onClick={() => {
                      const marked = s.notifLog.map((n) => ({ ...n, read: true }));
                      store.update({ notifOpen: !s.notifOpen, notifLog: marked });
                    }}
                  />
                  {unreadNotifs ? <span className="aur-bell-dot" id="bell-dot" /> : null}
                </div>

                <Button
                  id="btn-refresh"
                  size="sm"
                  aria-label="Refresh"
                  icon={glisseIcon("refresh")}
                  onClick={() => store.refresh(true)}
                />

                <Button
                  id="btn-theme"
                  size="sm"
                  aria-label="Theme"
                  icon={glisseIcon("sun")}
                  onClick={toggleThemeMode}
                />

                <Button id="btn-lang" size="sm" onClick={cycleLang}>
                  {s.lang.toUpperCase()}
                </Button>

                <Button
                  id="btn-flat"
                  size="sm"
                  icon={glisseIcon("close")}
                  aria-label={t("exec.close_all")}
                  onClick={() => store.flattenAll("header")}
                >
                  <span className="aur-hide-sm">{t("exec.close_all")}</span>
                </Button>

                <Button
                  id="btn-kill"
                  size="sm"
                  variant={killed ? "filled" : "glass"}
                  destructive
                  icon={glisseIcon("shield")}
                  onClick={() => store.toggleKillSwitch()}
                >
                  {t("exec.kill")}
                </Button>

                <Menu
                  aria-label="System actions"
                  align="end"
                  icon={glisseIcon("power")}
                  items={[
                    {
                      label: t("nav.themes") || "Themes & Glass",
                      icon: glisseIcon("spark"),
                      onSelect: () => store.show("themes"),
                    },
                    {
                      label: t("nav.settings"),
                      icon: glisseIcon("gear"),
                      onSelect: () => store.show("settings"),
                    },
                    "separator",
                    {
                      label: t("host.restart"),
                      icon: glisseIcon("refresh"),
                      onSelect: () => {
                        void store.restartSystem();
                      },
                    },
                    {
                      label: t("auth.logout") || "Lock / Sign Out",
                      icon: glisseIcon("lock"),
                      onSelect: () => {
                        void store.logout();
                      },
                    },
                    {
                      label: t("quit.title") || "Shut Down AURION",
                      icon: glisseIcon("power"),
                      destructive: true,
                      onSelect: () => {
                        void store.quitAurion("desk");
                      },
                    },
                  ]}
                />
              </div>
            </header>

            {/* Main Scrollable Stage */}
            <ScrollArea className="aur-stage-scroll">
              <main id="stage" className="stage aur-stage" data-glisse-backdrop="">
                <ActiveStageView view={s.view} />
              </main>
            </ScrollArea>

            {/* Mobile Floating Glisse TabBar */}
            <div className="aur-mobile-tabbar">
              <TabBar
                value={
                  ["command", "markets", "intelligence", "strategies", "settings"].includes(s.view)
                    ? s.view
                    : "command"
                }
                onValueChange={(v) => store.show(v as ViewId)}
                items={[
                  { value: "command", label: t("nav.command"), icon: glisseIcon("grid") },
                  { value: "markets", label: t("nav.markets"), icon: glisseIcon("pulse") },
                  { value: "intelligence", label: t("nav.intelligence"), icon: glisseIcon("spark") },
                  { value: "strategies", label: t("nav.strategies"), icon: glisseIcon("code") },
                  { value: "settings", label: t("nav.settings"), icon: glisseIcon("gear") },
                ]}
              />
            </div>
          </SidebarInset>
        </SidebarProvider>
      </section>

      {/* Modals, Sheets, Toasts, Live Alerts */}
      <DeskOverlays />
    </div>
  );
}
