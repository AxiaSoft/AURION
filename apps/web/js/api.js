const API = {
  // Secure token handling: memory + sessionStorage, never in URL query
  _memToken: "",
  get token() {
    if (this._memToken) return this._memToken;
    try {
      let s = sessionStorage.getItem("aurion.token") || "";
      if (!s) {
        /* One-time migration out of localStorage.
         *
         * The token was written to both stores, and the note beside the
         * writer said it was for backward compatibility and would move to
         * the session store. It never did, so the token outlived the tab
         * and the browser: a desk closed on Friday still had a usable
         * bearer token in localStorage on Monday, readable by any script
         * that ever runs on this origin.
         *
         * Nobody is logged out by this. A token found in the old place is
         * moved into the session store and taken out of the old one, so a
         * trader who is signed in right now stays signed in; only the
         * surviving-a-browser-restart part goes away, which is the whole
         * point of the finding.
         */
        const legacy = localStorage.getItem("aurion.token") || "";
        if (legacy) {
          s = legacy;
          try { sessionStorage.setItem("aurion.token", legacy); } catch { /* private mode */ }
          try { localStorage.removeItem("aurion.token"); } catch { /* nothing to undo */ }
        }
      }
      if (s) this._memToken = s;
      return s;
    } catch { return this._memToken; }
  },
  set token(v) { this._memToken = v || ""; },
  headers() {
    const h = { "content-type": "application/json" };
    const t = this.token;
    if (t) h.authorization = `Bearer ${t}`;
    return h;
  },
  async req(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: this.headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
    let json = {};
    try { json = await res.json(); } catch { json = { ok: false, error: "bad_response" }; }
    /* End of support. The desk is five days past a published update and
       the server is refusing everything but the way out of that. The
       facts travel in the body, so the screen that explains it needs no
       request of its own - which matters, because the request it would
       have made is one of the ones being refused. */
    if (res.status === 403 && json && json.error === "support_expired") {
      try {
        window.dispatchEvent(new CustomEvent("aurion:support-expired", { detail: json.support || null }));
      } catch {}
    }
    if (res.status === 401) {
      // secure: clear token and redirect to login gate
      this.setToken("");
      if (location.pathname !== "/" && !location.hash.includes("gate")) {
        // allow gate to handle
        try { window.dispatchEvent(new CustomEvent("aurion:auth-required")); } catch {}
      }
    }
    return json;
  },
  get(path) { return this.req("GET", path); },
  post(path, body) { return this.req("POST", path, body); },
  /**
   * Hand an in-memory artifact to the browser's download shelf.
   *
   * Every file the desk creates uses this one, boring route: an attached
   * anchor (Firefox ignores a detached one), a short-lived object URL, and a
   * delayed revoke.  The delay matters: WebView2 and a few browser engines
   * may still be reading the Blob just after click() returns.  Keeping the
   * lifecycle here means Expert source and the two PDF reports cannot drift
   * into subtly different download behaviour.
   */
  saveBlob(blob, filename, opts) {
    const size = Number(blob && blob.size);
    if (!blob || !Number.isFinite(size) || size <= 0) return { ok: false, error: "empty_file" };
    if (!globalThis.URL || typeof URL.createObjectURL !== "function") return { ok: false, error: "download_unavailable" };
    const wait = Math.max(5000, Number(opts && opts.revokeAfter) || 20000);
    let url = "";
    let a = null;
    try {
      url = URL.createObjectURL(blob);
      a = document.createElement("a");
      a.href = url;
      a.download = filename || "download";
      a.rel = "noopener";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      a = null;
      setTimeout(() => URL.revokeObjectURL(url), wait);
      return { ok: true, size, file: filename || "download" };
    } catch (err) {
      if (a) a.remove();
      if (url) {
        /* No click was successfully handed off, so revoking immediately is
           safe and does not leave a failed object URL behind. */
        try { URL.revokeObjectURL(url); } catch {}
      }
      return { ok: false, error: (err && err.message) || "download_failed" };
    }
  },
  /**
   * Binary download.
   *
   * A plain <a href> navigation cannot carry the Authorization header, and the
   * desk deliberately never puts the token in a query string (it would leak
   * into the server log).  So the bytes are fetched with the header and handed
   * to the shared short-lived-object-URL path above.
   */
  async download(path, filename) {
    let res;
    try {
      res = await fetch(path, { headers: this.headers(), credentials: "same-origin" });
    } catch (err) {
      return { ok: false, error: (err && err.message) || "network" };
    }
    if (res.status === 401) {
      this.setToken("");
      try { window.dispatchEvent(new CustomEvent("aurion:auth-required")); } catch {}
      return { ok: false, error: "auth_required" };
    }
    if (!res.ok) {
      let msg = "";
      try { const j = await res.json(); msg = (j && j.error) || ""; } catch {}
      return { ok: false, error: msg || ("http_" + res.status) };
    }
    const blob = await res.blob();
    return this.saveBlob(blob, filename);
  },
  setToken(token) {
    this._memToken = token || "";
    try {
      if (token) {
        sessionStorage.setItem("aurion.token", token);
        // The session store only. See the getter for why the second copy
        // is gone and how an existing one is carried across.
        try { localStorage.removeItem("aurion.token"); } catch { /* nothing to undo */ }
      } else {
        // Logging out still clears both, so a token left behind by an
        // older build of the desk cannot outlive the logout that was
        // meant to remove it.
        sessionStorage.removeItem("aurion.token");
        localStorage.removeItem("aurion.token");
      }
    } catch {}
  },
};

class LiveSocket {
  constructor(onMsg) {
    this.onMsg = onMsg;
    this.ws = null;
    this.timer = null;
    this._authed = false;
  }
  connect() {
    this.close();
    const proto = location.protocol === "https:" ? "wss" : "ws";
    // NEVER send token in query string (log leakage) - use first message auth
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws.onopen = () => {
      // send auth as first message
      const t = API.token;
      if (t) {
        try { this.ws.send(JSON.stringify({ type: "auth", token: t })); } catch {}
      }
    };
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg && msg.type === "ready") this._authed = true;
        this.onMsg(msg);
      } catch { /* ignore */ }
    };
    this.ws.onclose = () => {
      this._authed = false;
      this.timer = setTimeout(() => this.connect(), 2000);
    };
    this.ws.onerror = () => { try { this.ws.close(); } catch { /* */ } };
  }
  send(obj) {
    if (this.ws && this.ws.readyState === 1) {
      // prevent sending token in clear if object contains it
      this.ws.send(JSON.stringify(obj));
    }
  }
  close() {
    clearTimeout(this.timer);
    if (this.ws) {
      this.ws.onclose = null;
      try { this.ws.close(); } catch { /* */ }
    }
    this._authed = false;
  }
}
