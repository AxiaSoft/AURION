import React, { useState } from "react";
import { Glass, Button, Input, SegmentedControl } from "glisse";
import { store, t, getAPI } from "../store";
import { useDesk } from "../shared";
import { Icon, glisseIcon } from "../icons";

export function AuthGateView() {
  const s = useDesk();
  const [keyVal, setKeyVal] = useState("");
  const lic = s.gateLic || s.license || {};
  const alreadyActive = Boolean(lic && (lic.premium || lic.tier === "paid" || lic.status === "active"));

  const handleBuy = async () => {
    try {
      const r = await getAPI()?.post("/api/billing/checkout", { plan: "monthly" });
      const url = r?.url || r?.data?.url;
      if (url) {
        window.open(url, "_blank", "noopener");
        return;
      }
    } catch {}
    store.toast(t("upgrade.visit_store"));
  };

  return (
    <section id="auth" className={s.shell === "auth" ? "aur-auth-screen" : "hidden"}>
      <div className="aur-auth-grid">
        <Glass className="aur-auth-brand">
          <div className="aur-auth-logo-row">
            <img src="icons/mark.png?v=desk47" alt="AURION" className="aur-auth-mark" />
            <div>
              <p className="aur-kicker">{t("auth.kicker")}</p>
              <h1 className="aur-auth-h1">AURION</h1>
            </div>
          </div>
          <p className="aur-lede">{t("brand.tagline")}</p>
          <ul className="aur-auth-points">
            <li>
              <Icon name="check" className="aur-accent-text" />
              <span>{t("auth.point1")}</span>
            </li>
            <li>
              <Icon name="check" className="aur-accent-text" />
              <span>{t("auth.point2")}</span>
            </li>
            <li>
              <Icon name="check" className="aur-accent-text" />
              <span>{t("auth.point3")}</span>
            </li>
          </ul>
          <div className="aur-axiasoft-foot">
            <img src="assets/axiasoft-logo.png?v=desk45" alt="Axiasoft" className="aur-axiasoft-logo" />
            <span>{t("auth.licensed_by")}</span>
          </div>
        </Glass>

        <div className="aur-surface aur-auth-card" id="gate-card">
          <div className="aur-auth-top">
            <div className="aur-gate-badge">
              <Icon name="key" size={22} />
            </div>
            <SegmentedControl
              size="sm"
              value={s.lang}
              onValueChange={(val) => store.setLang(val)}
              items={[
                { value: "en", label: "EN" },
                { value: "fa", label: "فارسی" },
                { value: "ar", label: "العربية" },
              ]}
            />
          </div>

          <h2 id="gate-title" className="aur-card-h2">
            {t("keygate.title")}
          </h2>
          <p id="gate-sub" className="aur-sub">
            {t("keygate.sub")}
          </p>

          <div className="aur-form-field">
            <label htmlFor="gate-key" className="aur-label">
              {t("keygate.key")}
            </label>
            <div dir="ltr">
              <Input
                id="gate-key"
                value={keyVal}
                onValueChange={setKeyVal}
                clearable
                disabled={alreadyActive || s.gateBusy}
                icon={glisseIcon("key")}
                placeholder="AXIA-M1-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
              />
            </div>
          </div>

          {s.gateErr ? (
            <p className="aur-err" id="gate-err">
              {s.gateErr}
            </p>
          ) : (
            <p id="gate-err" hidden />
          )}

          {alreadyActive ? (
            <p className="aur-sub" id="gate-lock-note">
              {t("license.already_active")}
            </p>
          ) : null}

          <div className="aur-stack-actions">
            <Button
              id="gate-go"
              variant="filled"
              size="lg"
              loading={s.gateBusy}
              icon={glisseIcon("bolt")}
              onClick={() => {
                if (alreadyActive) store.licenseSessionEnter("auto", lic);
                else store.activateKey(keyVal);
              }}
            >
              {t("keygate.activate")}
            </Button>

            {!alreadyActive ? (
              <Button
                id="gate-buy"
                variant="glass"
                size="md"
                icon={glisseIcon("star")}
                onClick={handleBuy}
              >
                {t("keygate.buy")}
              </Button>
            ) : null}

            <Button
              id="gate-free"
              variant="glass"
              size="md"
              disabled={s.gateBusy}
              onClick={() => store.licenseSessionEnter("free", lic)}
            >
              {t("keygate.free")}
            </Button>
          </div>

          <p className="aur-sub aur-dim" id="gate-limits">
            {t("keygate.limits")}
          </p>
        </div>
      </div>
    </section>
  );
}
