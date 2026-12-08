import React, { useState } from "react";
import { Dialog, Modal, Sheet, Button, Input, Glass } from "glisse";
import { store, t } from "./store";
import { useDesk } from "./shared";
import { Icon, glisseIcon } from "./icons";

export function DeskOverlays() {
  const s = useDesk();
  const [priceVal, setPriceVal] = useState("");

  React.useEffect(() => {
    if (s.priceReq) setPriceVal(s.priceReq.initial || "");
  }, [s.priceReq]);

  const confirm = s.confirmReq;
  const priceReq = s.priceReq;

  return (
    <>
      {/* 1. Confirmation Dialog (glisse Dialog) */}
      <Dialog
        open={Boolean(confirm)}
        onOpenChange={(open) => {
          if (!open && confirm) confirm.resolve(false);
        }}
        title={confirm?.title || ""}
        description={confirm?.body || ""}
        actions={
          <>
            <Button onClick={() => confirm?.resolve(false)}>
              {confirm?.cancelText || t("common.cancel")}
            </Button>
            <Button
              variant={confirm?.danger ? "glass" : "filled"}
              destructive={confirm?.danger}
              onClick={() => confirm?.resolve(true)}
            >
              {confirm?.okText || t("common.confirm") || "OK"}
            </Button>
          </>
        }
      />

      {/* 2. Price Input Modal (glisse Modal) */}
      <Modal
        open={Boolean(priceReq)}
        onOpenChange={(open) => {
          if (!open && priceReq) priceReq.resolve(null);
        }}
        title={priceReq?.title || t("exec.entry")}
        closeButton
        size="sm"
        footer={
          <div className="aur-row-actions">
            <Button onClick={() => priceReq?.resolve(null)}>{t("common.cancel")}</Button>
            <Button
              variant="filled"
              onClick={() => {
                const n = Number(priceVal);
                priceReq?.resolve(Number.isFinite(n) && n > 0 ? n : null);
              }}
            >
              {t("common.save")}
            </Button>
          </div>
        }
      >
        <div className="aur-field-block" dir="ltr">
          <label className="aur-label">{priceReq?.label || ""}</label>
          <Input
            value={priceVal}
            onValueChange={setPriceVal}
            autoFocus
            aria-label={priceReq?.label || "Price"}
          />
        </div>
      </Modal>

      {/* 3. Payment Result Modal */}
      <Dialog
        open={Boolean(s.payResult)}
        onOpenChange={(open) => {
          if (!open) store.update({ payResult: null });
        }}
        title={
          s.payResult === "ok"
            ? t("upgrade.pay_ok") || "Payment Verified"
            : t("upgrade.pay_fail") || "Payment Incomplete"
        }
        description={
          s.payResult === "ok"
            ? t("license.activated") || "Your premium license is active."
            : t("errors.generic")
        }
        actions={
          <Button variant="filled" onClick={() => store.update({ payResult: null })}>
            OK
          </Button>
        }
      />

      {/* 4. Notifications Bell Sheet (glisse Sheet) */}
      <Sheet
        open={s.notifOpen}
        onOpenChange={(open) => store.update({ notifOpen: open })}
        title={t("notify.bell")}
        closeButton
        action={
          s.notifLog.length ? (
            <Button
              size="sm"
              onClick={() => store.update({ notifLog: [] })}
            >
              {t("notify.clear")}
            </Button>
          ) : undefined
        }
      >
        <div className="aur-notif-sheet-body">
          {s.notifLog.length ? (
            s.notifLog.map((n) => (
              <div key={n.id} className={`aur-surface aur-notif-item is-${n.kind}`}>
                <div className="aur-notif-item-head">
                  <b>{n.title}</b>
                  <span className="mono aur-dim">
                    {new Date(n.at).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                {n.body ? <p className="aur-sub">{n.body}</p> : null}
                {n.extra ? <p className="aur-sub aur-dim">{n.extra}</p> : null}
                {n.symbol && n.kind === "signal" ? (
                  <div className="aur-row-actions">
                    <Button
                      size="sm"
                      icon={glisseIcon("chart")}
                      onClick={() => {
                        store.update({ notifOpen: false });
                        store.openChartDesk(n.symbol!, n.timeframe, n.sig);
                      }}
                    >
                      {t("signal.open_ea_chart")}
                    </Button>
                  </div>
                ) : null}
              </div>
            ))
          ) : (
            <div className="aur-empty">
              <Icon name="bell" className="aur-empty-ic" />
              <span>{t("notify.empty") || "No notifications yet."}</span>
            </div>
          )}
        </div>
      </Sheet>

      {/* 5. Live Floating Signal / Trade Cards */}
      {s.liveCards.length > 0 ? (
        <div className="aur-live-stack" id="notify-stack" aria-live="polite">
          {s.liveCards.map((c) => (
            <div key={c.id} className={`aur-surface aur-live-card is-${c.kind}`}>
              <div className="aur-notif-item-head">
                <b>{c.title}</b>
                <Button
                  size="sm"
                  aria-label={t("notify.dismiss")}
                  icon={glisseIcon("close")}
                  onClick={() => store.dismissLiveCard(c.id)}
                />
              </div>
              {c.body ? <p className="aur-sub">{c.body}</p> : null}
              {c.symbol && c.kind === "signal" ? (
                <Button
                  size="sm"
                  icon={glisseIcon("chart")}
                  onClick={() => {
                    store.dismissLiveCard(c.id);
                    store.openChartDesk(c.symbol!, c.timeframe, c.sig);
                  }}
                >
                  {t("signal.open_ea_chart")}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {/* 6. Toast Stack */}
      {s.toasts.length > 0 ? (
        <div className="aur-toast-stack" id="toasts" aria-live="polite">
          {s.toasts.map((item) => (
            <div key={item.id} className="aur-surface aur-toast-pill">
              <span>{item.msg}</span>
              <Button
                size="sm"
                aria-label={t("notify.dismiss")}
                icon={glisseIcon("close")}
                onClick={() => store.dismissToast(item.id)}
              />
            </div>
          ))}
        </div>
      ) : null}

      {/* 7. Support Expired Lock Curtain */}
      {s.support?.expired ? (
        <div className="aur-fullscreen-curtain" role="alertdialog" aria-modal="true">
          <div className="aur-surface aur-curtain-card">
            <Icon name="shield" size={32} className="aur-accent-text" />
            <h3>{t("sup.eos_title") || "Update Required"}</h3>
            <p className="aur-sub">{t("sup.eos_halted")}</p>
            <div className="aur-row-actions">
              <Button
                variant="filled"
                icon={glisseIcon("download")}
                onClick={() => store.show("settings")}
              >
                {t("sup.eos_action") || "Update AURION"}
              </Button>
              <Button
                destructive
                onClick={() => store.flattenAll("support_expired")}
              >
                {t("sup.eos_flatten") || t("exec.close_all")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* 8. Non-Dismissible Shutdown Curtain */}
      {s.shuttingDown ? (
        <div className="aur-fullscreen-curtain" id="shutdown-veil" role="status">
          <Glass className="aur-curtain-card">
            <img src="icons/mark.png?v=desk47" alt="AURION" className="aur-auth-mark" />
            <h3>{s.shuttingDown.done ? t("quit.stopped") : t("quit.stopping")}</h3>
            <p className="aur-sub">
              {s.shuttingDown.done ? t("quit.stopped_sub") : t("quit.stopping_sub")}
            </p>
          </Glass>
        </div>
      ) : null}
    </>
  );
}
