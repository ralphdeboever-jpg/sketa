/* SKETA opslag: localStorage (altijd), lokale server (laptop) en GitHub (sync). */
(function (root) {
  "use strict";
  const LS_DATA = "sketa.data", LS_GH = "sketa.github", LS_SHA = "sketa.sha";

  const Store = {
    data: null,
    server: false,          // draait via tools/serve.ps1
    gh: null,               // {owner, repo, path, token}
    sha: localStorage.getItem(LS_SHA) || null,
    state: "idle",          // idle | saving | error | offline
    message: "",
    onChange: null,         // callback wanneer data van buitenaf verandert
    _timer: null, _saving: false, _again: false,

    ghConfig() { try { return JSON.parse(localStorage.getItem(LS_GH) || "null"); } catch (e) { return null; } },
    setGhConfig(cfg) {
      if (cfg) localStorage.setItem(LS_GH, JSON.stringify(cfg)); else localStorage.removeItem(LS_GH);
      this.gh = cfg; this.sha = null; localStorage.removeItem(LS_SHA);
      if (this.server) {
        // geef SKETA (Claude Code) toegang tot dezelfde GitHub-opslag via .sketa/github.json
        fetch("sketa-config", { method: "PUT", body: JSON.stringify(cfg || {}) }).catch(() => {});
      }
    },
    cached() { try { return JSON.parse(localStorage.getItem(LS_DATA) || "null"); } catch (e) { return null; } },
    cache() { localStorage.setItem(LS_DATA, JSON.stringify(this.data)); },

    async load() {
      this.gh = this.ghConfig();
      let serverData = null;
      try {
        const r = await fetch("data/sketa.json", { cache: "no-store" });
        if (r.ok && r.headers.get("X-Sketa-Local")) { this.server = true; serverData = await r.json(); }
      } catch (e) { /* geen lokale server */ }

      const cached = this.cached();
      if (this.gh) {
        try {
          const remote = await this.ghGet();
          if (remote) {
            let d = remote.data;
            if (cached) d = merge(cached, d);
            if (serverData) d = merge(d, serverData);
            this.data = d; this.sha = remote.sha; localStorage.setItem(LS_SHA, remote.sha);
          } else {
            // nog geen bestand op GitHub: eerste upload
            this.data = serverData || cached;
            if (this.data) await this.ghPut();
          }
          this.state = "idle"; this.message = "";
        } catch (e) {
          this.data = cached || serverData;
          this.state = "offline"; this.message = e.message;
        }
      } else {
        this.data = serverData || cached;
      }
      if (this.data) this.cache();
      return this.data;
    },

    // Bewaren: meteen lokaal, daarna (na korte pauze) naar server en GitHub.
    save() {
      if (!this.data) return;
      this.data.updatedAt = new Date().toISOString();
      this.cache();
      clearTimeout(this._timer);
      this._timer = setTimeout(() => this.flush(), 1200);
    },
    async flush() {
      if (this._saving) { this._again = true; return; }
      this._saving = true; this.state = "saving"; this.emitStatus();
      try {
        if (this.server) {
          await fetch("data/sketa.json", { method: "PUT", body: JSON.stringify(this.data, null, 2) });
        }
        if (this.gh) await this.ghPut();
        this.state = "idle"; this.message = "";
      } catch (e) {
        this.state = navigator.onLine === false ? "offline" : "error"; this.message = e.message;
      }
      this._saving = false; this.emitStatus();
      if (this._again) { this._again = false; this.flush(); }
    },

    // Kijk of er op een ander toestel iets veranderd is.
    async pull() {
      if (!this.gh || this._saving || !this.data) return false;
      try {
        const remote = await this.ghGet();
        if (!remote || remote.sha === this.sha) { this.state = "idle"; this.emitStatus(); return false; }
        this.data = merge(this.data, remote.data);
        this.sha = remote.sha; localStorage.setItem(LS_SHA, remote.sha);
        this.cache();
        if (this.server) fetch("data/sketa.json", { method: "PUT", body: JSON.stringify(this.data, null, 2) }).catch(() => {});
        this.state = "idle"; this.emitStatus();
        return true;
      } catch (e) { this.state = "offline"; this.message = e.message; this.emitStatus(); return false; }
    },

    emitStatus() { if (this.onStatus) this.onStatus(); },

    // ---------- GitHub API ----------
    ghUrl() {
      const g = this.gh;
      return "https://api.github.com/repos/" + encodeURIComponent(g.owner) + "/" + encodeURIComponent(g.repo) + "/contents/" + (g.path || "sketa.json");
    },
    ghHeaders() { return { "Authorization": "Bearer " + this.gh.token, "Accept": "application/vnd.github+json" }; },
    async ghGet() {
      const r = await fetch(this.ghUrl(), { headers: this.ghHeaders(), cache: "no-store" });
      if (r.status === 404) return null;
      if (r.status === 401) throw new Error("Token ongeldig of verlopen");
      if (!r.ok) throw new Error("GitHub gaf fout " + r.status);
      const j = await r.json();
      return { sha: j.sha, data: JSON.parse(b64decode(j.content)) };
    },
    async ghPut(retry) {
      const body = { message: "SKETA dashboard " + new Date().toISOString(), content: b64encode(JSON.stringify(this.data, null, 2)) };
      if (this.sha) body.sha = this.sha;
      const r = await fetch(this.ghUrl(), { method: "PUT", headers: this.ghHeaders(), body: JSON.stringify(body) });
      if ((r.status === 409 || r.status === 422) && !retry) {
        // iemand anders (gsm of SKETA) was sneller: ophalen, samenvoegen, opnieuw proberen
        const remote = await this.ghGet();
        if (remote) { this.data = merge(this.data, remote.data); this.sha = remote.sha; this.cache(); if (this.onChange) this.onChange(); }
        else this.sha = null;
        return this.ghPut(true);
      }
      if (r.status === 401) throw new Error("Token ongeldig of verlopen");
      if (r.status === 403 || r.status === 404) throw new Error("Geen schrijfrechten op " + this.gh.owner + "/" + this.gh.repo);
      if (!r.ok) throw new Error("GitHub gaf fout " + r.status);
      const j = await r.json();
      this.sha = j.content.sha; localStorage.setItem(LS_SHA, this.sha);
    },
    async ghTest(cfg) {
      const r = await fetch("https://api.github.com/repos/" + encodeURIComponent(cfg.owner) + "/" + encodeURIComponent(cfg.repo),
        { headers: { "Authorization": "Bearer " + cfg.token, "Accept": "application/vnd.github+json" }, cache: "no-store" });
      if (r.status === 401) return "De token klopt niet.";
      if (r.status === 404) return "Repository niet gevonden. Controleer je gebruikersnaam, de naam van de repository en de rechten van de token.";
      if (!r.ok) return "GitHub gaf fout " + r.status + ".";
      const j = await r.json();
      if (!j.private) return "LET OP: deze repository is openbaar. Maak ze privé (Settings > General > Danger Zone).";
      return "";
    }
  };

  // ---------- samenvoegen van twee versies ----------
  function merge(a, b) {
    if (!a) return b; if (!b) return a;
    const newer = (a.updatedAt || "") >= (b.updatedAt || "") ? a : b;
    const out = JSON.parse(JSON.stringify(newer));
    // planning: de versie waarin het laatst gepland/verschoven werd
    const base = (a.planTs || 0) >= (b.planTs || 0) ? a : b, other = base === a ? b : a;
    out.tasks = JSON.parse(JSON.stringify(base.tasks || []));
    out.planTs = base.planTs || 0; out.planMeta = base.planMeta;
    const om = new Map((other.tasks || []).map(t => [t.id, t]));
    out.tasks.forEach(t => { const o = om.get(t.id); if (o && (o.doneTs || 0) > (t.doneTs || 0)) { t.done = o.done; t.doneTs = o.doneTs; } });
    // vinkjes per hoofdstuk: de laatst gewijzigde wint
    out.progress = {};
    const pa = a.progress || {}, pb = b.progress || {};
    new Set([...Object.keys(pa), ...Object.keys(pb)]).forEach(k => {
      const x = pa[k], y = pb[k];
      out.progress[k] = JSON.parse(JSON.stringify(!x ? y : !y ? x : ((x.ts || 0) >= (y.ts || 0) ? x : y)));
    });
    // opdrachten van SKETA niet verliezen
    const reqs = [...(a.requests || []), ...(b.requests || [])];
    const seen = new Set();
    out.requests = reqs.filter(r => { const k = r.type + r.at; if (seen.has(k)) return false; seen.add(k); return true; })
      .filter(r => !(out.handled || []).includes(r.type + r.at));
    out.handled = [...new Set([...(a.handled || []), ...(b.handled || [])])].slice(-50);
    out.requests = out.requests.filter(r => !out.handled.includes(r.type + r.at));
    return out;
  }

  function b64encode(str) {
    const bytes = new TextEncoder().encode(str); let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    const bin = atob(b64.replace(/\s/g, "")); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  Store.merge = merge;
  root.Store = Store;
})(this);
