import React from "react";
import { createRoot } from "react-dom/client";
import "glisse/styles.css";
import "./desk.css";
import { DeskApp } from "./App";

function mountDesk() {
  const host = document.getElementById("app");
  if (!host) return;

  // Preserve any pre-mounted status badges injected into #hdr-status before SPA boot
  const priorHdrStatus = document.getElementById("hdr-status");
  const externalStatusNodes: Element[] = [];
  if (priorHdrStatus) {
    for (const child of Array.from(priorHdrStatus.children)) {
      if (!["st-engine", "st-mt5", "st-tape", "st-eq"].includes(child.id)) {
        child.remove();
        externalStatusNodes.push(child);
      }
    }
  }

  // Mark static backdrop layers so glisse optical refraction can read them
  const aurora = document.querySelector(".aurora");
  if (aurora) aurora.setAttribute("data-glisse-backdrop", "");
  const bgFx = document.getElementById("bg-fx");
  if (bgFx) bgFx.setAttribute("data-glisse-backdrop", "");

  // Remove legacy static body-level toast/notify placeholders that React owns
  for (const id of ["toasts", "notify-stack", "notif-scrim", "notif-panel", "pay-veil"]) {
    const el = document.getElementById(id);
    if (el && el.parentElement === document.body) {
      el.remove();
    }
  }

  // Clear static pre-mount shell inside #app and mount React 19 + Glisse SPA
  host.innerHTML = "";
  const root = createRoot(host);
  root.render(<DeskApp externalStatusNodes={externalStatusNodes} />);

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountDesk, { once: true });
} else {
  mountDesk();
}
