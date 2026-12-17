/* SKETA dashboard: schermen en interactie. */
(function () {
  "use strict";
  const P = window.Planner, S = window.Store;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const app = $("#app");
  let view = (location.hash || "#vandaag").slice(1);
  let filter = null;        // vak-filter in Planning
  let openSubjects = {};    // uitgeklapte vakken in Voortgang

  // ---------- hulpjes ----------
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const D = () => S.data;
  const today = () => P.todayStr();
  const subj = id => D().subjects.find(s => s.id === id);
  const fmtLong = new Intl.DateTimeFormat("nl-BE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const fmtShort = new Intl.DateTimeFormat("nl-BE", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const dLong = d => fmtLong.format(P.parse(d));
  const dShort = d => fmtShort.format(P.parse(d));
  const hrs = h => { h = Math.round(h * 100) / 100; const u = Math.floor(h), m = Math.round((h - u) * 60); return u && m ? u + "u" + String(m).padStart(2, "0") : u ? u + "u" : m + " min"; };
  const inDays = n => n === 0 ? "vandaag" : n === 1 ? "morgen" : "over " + n + " dagen";
  const pct = x => Math.round(x * 100) + "%";

  function save() { S.save(); render(); }

  // ---------- opdrachten van SKETA (in sketa.json -> requests) ----------
  function processRequests() {
    const d = D(); if (!d || !d.requests || !d.requests.length) return false;
    d.handled = d.handled || [];
    for (const r of d.requests) {
      if (r.type === "generate") P.generate(d, { from: r.from });
      else if (r.type === "replan") P.replan(d, { from: r.from || today() });
      d.handled.push(r.type + r.at);
    }
    d.handled = d.handled.slice(-50);
    d.requests = [];
    return true;
  }

  // ---------- acties ----------
  function findTask(id) { return D().tasks.find(t => t.id === id); }
  function toggleTask(id) {
    const t = findTask(id); if (!t) return;
    t.done = !t.done; t.doneTs = Date.now();
    P.applyTaskToProgress(D(), t);
    save();
  }
  function moveTask(id, date) {
    const t = findTask(id); if (!t || !date) return;
    t.date = date; t.pinned = true; P.touchPlan(D()); save();
  }
  function deleteTask(id) {
    const t = findTask(id); if (!t) return;
    if (!confirm("Taak verwijderen?\n\n" + t.title)) return;
    D().tasks = D().tasks.filter(x => x.id !== id);
    if (t.chapter) P.applyTaskToProgress(D(), Object.assign({}, t));
    P.touchPlan(D()); save();
  }
  function toggleProgress(ch, key) {
    const d = D(); d.progress = d.progress || {};
    const p = d.progress[ch] = d.progress[ch] || { read: false, summary: false, review: false, ts: 0 };
    p[key] = !p[key]; p.ts = Date.now();
    P.applyProgressToTasks(d, ch);
    save();
  }
  function doReplan() {
    if (!confirm("Alle open taken opnieuw verdelen vanaf vandaag?\n\nAfgevinkte taken, eigen taken en taken die je zelf verschoven hebt blijven staan.")) return;
    P.replan(D(), { from: today() });
    save();
    toast("Planning opnieuw verdeeld" + warnText());
  }
  function warnText() { const w = (D().planMeta || {}).warnings || []; return w.length ? ". Let op: " + w.join("; ") : "."; }

  // ---------- dialoogvensters ----------
  function openMove(id) {
    const t = findTask(id); const dlg = $("#dlg-move");
    $("#move-title", dlg).textContent = t.title;
    $("#move-date", dlg).value = t.date;
    dlg.dataset.id = id; dlg.showModal();
  }
  function openAdd(date) {
    const dlg = $("#dlg-add");
    $("#add-date", dlg).value = date || (today() < D().settings.startDate ? D().settings.startDate : today());
    $("#add-subject", dlg).innerHTML = '<option value="">Algemeen</option>' + D().subjects.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    $("#add-title", dlg).value = ""; $("#add-hours", dlg).value = "1";
    dlg.showModal(); $("#add-title", dlg).focus();
  }
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 4000);
  }

  // ---------- bouwstenen ----------
  function taskRow(t, opts) {
    opts = opts || {};
    const s = t.subject ? subj(t.subject) : null;
    const color = s ? s.color : "var(--muted)";
    const typeLabel = { study: "Leren", review: "Herhalen", exam: "Examen", buffer: "Buffer", custom: "Eigen taak" }[t.type];
    const check = t.type === "buffer" ? '<span class="chk ghost"></span>'
      : `<button class="chk ${t.done ? "on" : ""}" data-act="toggle" data-id="${t.id}" aria-label="Afvinken"></button>`;
    const title = t.type === "study" || t.type === "review" ? t.title.replace(/^(Leren|Herhalen): /, "") : t.title;
    return `<li class="task ${t.done ? "done" : ""} type-${t.type}" draggable="${t.type !== "exam"}" data-id="${t.id}" style="--c:${color}">
      ${check}
      <div class="task-main">
        <div class="task-title">${esc(title)}</div>
        <div class="task-meta"><span class="tag">${typeLabel}</span>${s ? `<span>${esc(s.name)}</span>` : ""}${t.hours ? `<span>${hrs(t.hours)}</span>` : ""}${opts.showDate ? `<span>${dShort(t.date)}</span>` : ""}${t.pinned ? '<span title="Zelf verschoven">vast</span>' : ""}</div>
      </div>
      ${t.type === "exam" ? "" : `<div class="task-actions">
        <button class="icon" data-act="move" data-id="${t.id}" title="Verplaatsen">${ICON.move}</button>
        <button class="icon" data-act="delete" data-id="${t.id}" title="Verwijderen">${ICON.del}</button>
      </div>`}
    </li>`;
  }
  const ICON = {
    move: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M10 15h6m-2-2 2 2-2 2"/></svg>',
    del: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>'
  };
  function bar(frac, color) {
    return `<div class="bar"><div class="bar-fill" style="width:${Math.min(100, frac * 100)}%;${color ? "--c:" + color : ""}"></div></div>`;
  }
  function ring(frac) {
    const r = 34, c = 2 * Math.PI * r, off = c * (1 - Math.min(1, frac));
    return `<svg class="ring" viewBox="0 0 80 80"><circle cx="40" cy="40" r="${r}" class="ring-bg"/><circle cx="40" cy="40" r="${r}" class="ring-fg" stroke-dasharray="${c}" stroke-dashoffset="${off}"/><text x="40" y="45" text-anchor="middle">${pct(frac)}</text></svg>`;
  }

  // ---------- schermen ----------
  function viewToday() {
    const d = D(), st = P.status(d, today()), set = d.settings;
    const before = today() < set.startDate;
    const day = before ? set.startDate : today();
    const list = d.tasks.filter(t => t.date === day).sort(sortTasks);
    const planned = list.filter(P.isAuto).reduce((a, t) => a + t.hours, 0) + list.filter(t => t.type === "custom").reduce((a, t) => a + t.hours, 0);
    const doneH = list.filter(t => t.done && t.type !== "exam").reduce((a, t) => a + t.hours, 0);
    const overdue = d.tasks.filter(t => P.isAuto(t) && !t.done && t.date < today()).sort(sortTasks);
    const next = st.nextExam;
    const lastExam = d.subjects.reduce((m, s) => s.examDate > m ? s.examDate : m, "");
    const totalDays = P.daysBetween(set.startDate, lastExam) + 1;
    const dayNr = P.daysBetween(set.startDate, today()) + 1;

    let schema, schemaCls;
    if (before) { schema = "Start " + inDays(P.daysBetween(today(), set.startDate)); schemaCls = "neutral"; }
    else if (st.balance < -0.01) { schema = hrs(-st.balance) + " achter"; schemaCls = "behind"; }
    else if (st.balance > 0.01) { schema = hrs(st.balance) + " voor"; schemaCls = "ahead"; }
    else { schema = "Op schema"; schemaCls = "ok"; }

    const dayKind = d.tasks.find(t => t.date === day && t.type === "buffer") ? "Bufferdag" : (set.freeDays || []).includes(day) ? "Vrije dag" : null;

    return `
    <section class="hero">
      <div class="hero-date">${before ? "Vandaag is " + dLong(today()) : dLong(today())}</div>
      <h1>${before ? "Je blok start " + inDays(P.daysBetween(today(), set.startDate)) + "." : dayKind === "Vrije dag" ? "Vrije dag. Geen studie gepland." : "Dag " + dayNr + " van " + totalDays + "."}</h1>
    </section>
    <section class="stats">
      <div class="card stat">
        <div class="label">Volgende examen</div>
        ${next ? `<div class="big" style="--c:${next.color}">${st.daysToNext === 0 ? "Vandaag" : st.daysToNext + "<small> dagen</small>"}</div>
        <div class="sub"><span class="dot" style="--c:${next.color}"></span>${esc(next.name)} &middot; ${dShort(next.examDate)} ${esc(next.examTime || "")}</div>` : `<div class="big">Klaar</div><div class="sub">Alle examens zijn voorbij.</div>`}
      </div>
      <div class="card stat">
        <div class="label">Schema</div>
        <div class="big state-${schemaCls}">${schema}</div>
        <div class="sub">${st.behindCount ? st.behindCount + " open " + (st.behindCount === 1 ? "taak" : "taken") + " van vorige dagen" : schemaCls === "ahead" ? "Je werkt vooruit." : "Geen achterstand."}</div>
        ${st.behindCount ? `<button class="btn primary sm" data-act="replan">Herverdeel planning</button>` : ""}
      </div>
      <div class="card stat ring-card">
        <div><div class="label">${before ? "Eerste dag" : "Vandaag"}</div>
        <div class="sub">${hrs(doneH)} van ${hrs(planned || 0)} gedaan</div></div>
        ${ring(planned ? doneH / planned : 0)}
      </div>
    </section>

    <section class="card">
      <div class="card-head"><h2>${before ? "Plan voor " + dLong(day) : "Te doen vandaag"}</h2>
        <button class="btn ghost sm" data-act="add" data-date="${day}">${ICON.plus} Taak</button></div>
      ${dayKind ? `<p class="note">${dayKind}${dayKind === "Bufferdag" ? ": haal achterstand in, of neem rust." : "."}</p>` : ""}
      ${list.length ? `<ul class="tasks">${list.map(t => taskRow(t)).join("")}</ul>` : `<p class="empty">Niets gepland.</p>`}
    </section>

    ${overdue.length ? `<section class="card warn">
      <div class="card-head"><h2>Nog open van eerdere dagen</h2><button class="btn primary sm" data-act="replan">Herverdeel</button></div>
      <ul class="tasks">${overdue.map(t => taskRow(t, { showDate: true })).join("")}</ul>
    </section>` : ""}

    <section class="card">
      <div class="card-head"><h2>Examens</h2></div>
      <ul class="exams">${[...d.subjects].sort((a, b) => a.examDate.localeCompare(b.examDate)).map(s => {
        const n = P.daysBetween(today(), s.examDate), past = n < 0;
        return `<li class="${past ? "past" : ""}" style="--c:${s.color}"><span class="dot"></span><span class="ex-name">${esc(s.name)}</span>
          <span class="ex-date">${dShort(s.examDate)} ${esc(s.examTime || "")}</span><span class="ex-left">${past ? "voorbij" : inDays(n)}</span>
          <span class="ex-pct">${pct(P.subjectProgress(d, s))}</span></li>`;
      }).join("")}</ul>
    </section>`;
  }

  function sortTasks(a, b) {
    const o = { exam: 0, review: 1, study: 2, custom: 3, buffer: 4 };
    return a.date.localeCompare(b.date) || o[a.type] - o[b.type] || (subj(a.subject) && subj(b.subject) ? subj(a.subject).examDate.localeCompare(subj(b.subject).examDate) : 0);
  }

  function viewPlan() {
    const d = D(), set = d.settings;
    const end = d.subjects.reduce((m, s) => s.examDate > m ? s.examDate : m, "");
    const first = d.tasks.reduce((m, t) => t.date < m ? t.date : m, set.startDate);
    const exams = {}; d.subjects.forEach(s => exams[s.examDate] = s);
    const warn = (d.planMeta || {}).warnings || [];
    let html = `
    <section class="toolbar">
      <button class="btn primary" data-act="replan">Herverdeel resterende planning</button>
      <button class="btn ghost" data-act="add">${ICON.plus} Taak toevoegen</button>
      <div class="chips"><button class="chip ${!filter ? "on" : ""}" data-act="filter" data-id="">Alles</button>${d.subjects.map(s =>
        `<button class="chip ${filter === s.id ? "on" : ""}" data-act="filter" data-id="${s.id}" style="--c:${s.color}"><span class="dot"></span>${esc(s.name)}</button>`).join("")}</div>
    </section>
    ${warn.length ? `<p class="note warn-note">${warn.map(esc).join("<br>")}</p>` : ""}
    <p class="hint">Sleep een taak naar een andere dag, of gebruik het kalendericoon. Verschoven taken blijven staan als je herverdeelt.</p>
    <div class="days">`;
    for (let day = first; day <= end; day = P.addDays(day, 1)) {
      const list = d.tasks.filter(t => t.date === day && (!filter || t.subject === filter || t.type === "buffer" || (!t.subject && !filter))).sort(sortTasks);
      const all = d.tasks.filter(t => t.date === day);
      const load = all.filter(t => t.type !== "exam" && t.type !== "buffer").reduce((a, t) => a + t.hours, 0);
      const doneAll = all.length && all.filter(t => t.type !== "buffer").every(t => t.done);
      const isFree = (set.freeDays || []).includes(day);
      const isBuf = all.some(t => t.type === "buffer");
      const ex = exams[day];
      const cls = ["day", day === today() ? "is-today" : "", day < today() ? "is-past" : "", isFree ? "is-free" : "", ex ? "is-exam" : "", isBuf ? "is-buffer" : ""].join(" ");
      html += `<div class="${cls}" data-day="${day}" id="day-${day}">
        <div class="day-head">
          <div class="day-name">${dShort(day)}${day === today() ? ' <span class="badge cyan">vandaag</span>' : ""}</div>
          <div class="day-badges">${ex ? `<span class="badge" style="--c:${ex.color}">Examen ${esc(ex.name)}</span>` : ""}${isFree ? '<span class="badge">Vrij</span>' : ""}${isBuf ? '<span class="badge">Buffer</span>' : ""}
          ${load ? `<span class="load ${load > set.hoursPerDay + 0.01 ? "over" : ""}">${hrs(load)}</span>` : ""}${doneAll && !isFree ? '<span class="badge ok">klaar</span>' : ""}</div>
          <button class="icon add-day" data-act="add" data-date="${day}" title="Taak toevoegen">${ICON.plus}</button>
        </div>
        ${list.length ? `<ul class="tasks">${list.map(t => taskRow(t)).join("")}</ul>` : `<div class="drop-empty">${isFree ? "Geen studie." : "Leeg"}</div>`}
      </div>`;
    }
    return html + "</div>";
  }

  function viewProgress() {
    const d = D();
    const tot = d.subjects.reduce((a, s) => { const n = s.chapters.length * 3; return [a[0] + P.subjectProgress(d, s) * n, a[1] + n]; }, [0, 0]);
    const chDone = d.subjects.reduce((a, s) => a + s.chapters.filter(c => { const p = d.progress[c.id] || {}; return p.read && p.summary && p.review; }).length, 0);
    const chAll = d.subjects.reduce((a, s) => a + s.chapters.length, 0);
    const counts = ["read", "summary", "review"].map(k => d.subjects.reduce((a, s) => a + s.chapters.filter(c => (d.progress[c.id] || {})[k]).length, 0));
    return `
    <section class="card total">
      <div class="total-top">${ring(tot[1] ? tot[0] / tot[1] : 0)}
        <div><h2>Totaal</h2><p class="sub">${chDone} van ${chAll} hoofdstukken volledig klaar</p>
        <div class="mini-stats"><span>Gelezen <b>${counts[0]}/${chAll}</b></span><span>Samengevat <b>${counts[1]}/${chAll}</b></span><span>Herhaald <b>${counts[2]}/${chAll}</b></span></div></div>
      </div>
    </section>
    <section class="subjects">${[...d.subjects].sort((a, b) => a.examDate.localeCompare(b.examDate)).map(s => {
      const f = P.subjectProgress(d, s), n = P.daysBetween(today(), s.examDate), open = openSubjects[s.id];
      return `<div class="card subject" style="--c:${s.color}">
        <button class="subject-head" data-act="expand" data-id="${s.id}">
          <span class="dot"></span><span class="s-name">${esc(s.name)}</span>
          <span class="s-days">${n < 0 ? "examen voorbij" : n === 0 ? "examen vandaag" : n + " dagen tot examen"}</span>
          <span class="s-pct">${pct(f)}</span>
        </button>
        ${bar(f, s.color)}
        <div class="s-meta">${dLong(s.examDate)} om ${esc(s.examTime)} &middot; moeilijkheid ${s.difficulty}/5 &middot; ${s.chapters.length} hoofdstukken</div>
        ${open ? `<table class="chapters"><thead><tr><th>Hoofdstuk</th><th>Gelezen</th><th>Samengevat</th><th>Herhaald</th></tr></thead><tbody>
          ${s.chapters.map(c => { const p = d.progress[c.id] || {}; return `<tr><td><div>${esc(c.name)}</div>${c.note ? `<div class="c-note">${esc(c.note)}</div>` : ""}</td>
            ${["read", "summary", "review"].map(k => `<td><button class="chk ${p[k] ? "on" : ""}" data-act="prog" data-ch="${c.id}" data-key="${k}" aria-label="${{ read: "Gelezen", summary: "Samengevat", review: "Herhaald" }[k]}"></button></td>`).join("")}</tr>`; }).join("")}
        </tbody></table>` : `<button class="link" data-act="expand" data-id="${s.id}">Hoofdstukken tonen</button>`}
      </div>`;
    }).join("")}</section>`;
  }

  function viewSettings() {
    const d = D(), g = S.gh || {}, set = d ? d.settings : null;
    return `
    <section class="card">
      <div class="card-head"><h2>Synchronisatie met GitHub</h2><span class="badge ${S.gh ? "ok" : ""}">${S.gh ? "verbonden" : "niet verbonden"}</span></div>
      <p class="sub">Zo zie je op je gsm en laptop dezelfde planning. Je data staat in een <b>privé</b> repository op GitHub. Vul dit één keer in op elk toestel.</p>
      <form id="gh-form" class="form">
        <label>GitHub-gebruikersnaam<input name="owner" value="${esc(g.owner || "")}" autocomplete="off" required></label>
        <label>Naam van de privé repository<input name="repo" value="${esc(g.repo || "sketa-data")}" autocomplete="off" required></label>
        <label>Token<input name="token" type="password" value="${esc(g.token || "")}" autocomplete="off" required></label>
        <div class="row"><button class="btn primary" type="submit">Verbinden</button>
        ${S.gh ? '<button class="btn ghost" type="button" data-act="gh-off">Ontkoppelen</button>' : ""}</div>
        <p id="gh-msg" class="note">${S.message ? esc(S.message) : ""}</p>
      </form>
    </section>
    ${d ? `<section class="card">
      <div class="card-head"><h2>Planning</h2></div>
      <form id="plan-form" class="form">
        <label>Uren studie per dag<input name="hours" type="number" min="1" max="12" step="0.5" value="${set.hoursPerDay}"></label>
        <div class="diffs">${d.subjects.map(s => `<label style="--c:${s.color}"><span class="dot"></span><span class="d-name">${esc(s.name)}</span><input name="diff-${s.id}" type="number" min="1" max="5" step="0.5" value="${s.difficulty}"></label>`).join("")}</div>
        <div class="row"><button class="btn ghost" type="submit">Bewaren</button>
        <button class="btn danger" type="button" data-act="regen">Volledig nieuwe planning maken</button></div>
        <p class="note">Bewaren past alleen de instellingen aan. Herverdeel daarna in Planning, of maak een volledig nieuwe planning. Je vinkjes blijven altijd bewaard.</p>
      </form>
    </section>
    <section class="card">
      <div class="card-head"><h2>Back-up</h2></div>
      <div class="row"><button class="btn ghost" data-act="export">Exporteer (JSON)</button>
      <label class="btn ghost file">Importeer (JSON)<input type="file" id="import" accept=".json,application/json" hidden></label></div>
    </section>` : ""}
    <section class="card">
      <div class="card-head"><h2>Installeren als app</h2></div>
      <p class="sub"><b>Laptop (Chrome of Edge):</b> klik in de adresbalk op het installeericoon (scherm met pijl), of menu &gt; Apps &gt; Installeren.<br>
      <b>Android (Chrome):</b> menu (drie puntjes) &gt; Toevoegen aan startscherm.<br>
      <b>iPhone (Safari):</b> deelknop &gt; Zet op beginscherm.</p>
    </section>`;
  }

  function viewWelcome() {
    return `<section class="hero"><h1>Welkom. Ik ben SKETA.</h1>
      <p class="sub">Op dit toestel staat nog geen data. Verbind met GitHub om je planning op te halen, of importeer een back-up.</p></section>` + viewSettings();
  }

  // ---------- render ----------
  function render() {
    document.querySelectorAll(".nav a").forEach(a => a.classList.toggle("on", a.getAttribute("href") === "#" + view));
    renderStatus();
    if (!D()) { app.innerHTML = viewWelcome(); bindForms(); return; }
    const y = window.scrollY;
    app.innerHTML = view === "planning" ? viewPlan() : view === "voortgang" ? viewProgress() : view === "instellingen" ? viewSettings() : viewToday();
    bindForms();
    window.scrollTo(0, y);
  }
  function renderStatus() {
    const el = $("#sync"); if (!el) return;
    let txt, cls;
    if (S.gh) {
      txt = S.state === "saving" ? "Bewaren..." : S.state === "error" ? "Sync-fout" : S.state === "offline" ? "Offline" : "Gesynchroniseerd";
      cls = S.state === "error" ? "err" : S.state === "offline" ? "off" : "ok";
    } else { txt = S.server ? "Lokaal bestand" : "Alleen dit toestel"; cls = "local"; }
    el.className = "sync " + cls; el.textContent = txt; el.title = S.message || "";
  }

  function bindForms() {
    const gh = $("#gh-form");
    if (gh) gh.onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(gh), cfg = { owner: f.get("owner").trim(), repo: f.get("repo").trim(), token: f.get("token").trim(), path: "sketa.json" };
      const msg = $("#gh-msg"); msg.textContent = "Verbinding testen...";
      try {
        const err = await S.ghTest(cfg);
        if (err && !err.startsWith("LET OP")) { msg.textContent = err; return; }
        S.setGhConfig(cfg);
        await S.load();
        if (processRequests()) S.save();
        msg.textContent = err || "Verbonden.";
        toast(err || "Verbonden met GitHub.");
        if (D()) { P.applyProgressToTasks(D()); }
        render();
      } catch (ex) { msg.textContent = "Mislukt: " + ex.message; }
    };
    const pf = $("#plan-form");
    if (pf) pf.onsubmit = e => {
      e.preventDefault();
      const f = new FormData(pf), d = D();
      d.settings.hoursPerDay = Math.max(1, Number(f.get("hours")) || 6);
      d.subjects.forEach(s => { const v = Number(f.get("diff-" + s.id)); if (v >= 1 && v <= 5) s.difficulty = v; });
      save(); toast("Instellingen bewaard.");
    };
    const imp = $("#import");
    if (imp) imp.onchange = async () => {
      const file = imp.files[0]; if (!file) return;
      try {
        const j = JSON.parse(await file.text());
        if (!j.subjects || !j.settings) throw new Error("Dit is geen SKETA-bestand.");
        if (D() && !confirm("De huidige data vervangen door dit bestand?")) return;
        S.data = j; processRequests(); save(); toast("Geimporteerd.");
      } catch (ex) { alert("Importeren mislukt: " + ex.message); }
    };
  }

  // ---------- events ----------
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const id = b.dataset.id, act = b.dataset.act;
    if (act === "toggle") toggleTask(id);
    else if (act === "move") openMove(id);
    else if (act === "delete") deleteTask(id);
    else if (act === "add") openAdd(b.dataset.date);
    else if (act === "replan") doReplan();
    else if (act === "filter") { filter = id || null; render(); }
    else if (act === "expand") { openSubjects[id] = !openSubjects[id]; render(); }
    else if (act === "prog") toggleProgress(b.dataset.ch, b.dataset.key);
    else if (act === "gh-off") { if (confirm("GitHub ontkoppelen op dit toestel?")) { S.setGhConfig(null); render(); } }
    else if (act === "regen") {
      if (!confirm("Volledig nieuwe planning maken vanaf vandaag?\n\nJe vinkjes en eigen taken blijven bewaard, maar zelf verschoven taken niet.")) return;
      P.generate(D(), { from: today() }); save(); toast("Nieuwe planning gemaakt" + warnText());
    }
    else if (act === "export") {
      const blob = new Blob([JSON.stringify(D(), null, 2)], { type: "application/json" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "sketa-" + today() + ".json"; a.click();
    }
    else if (act === "move-quick") { $("#move-date").value = P.addDays(today() < D().settings.startDate ? D().settings.startDate : today(), Number(b.dataset.n)); }
  });

  $("#dlg-move form").addEventListener("submit", e => {
    const dlg = $("#dlg-move");
    if (e.submitter && e.submitter.value === "ok") moveTask(dlg.dataset.id, $("#move-date").value);
  });
  $("#dlg-add form").addEventListener("submit", e => {
    if (!(e.submitter && e.submitter.value === "ok")) return;
    const title = $("#add-title").value.trim(); if (!title) { e.preventDefault(); return; }
    D().tasks.push({ id: P.uid(), date: $("#add-date").value, subject: $("#add-subject").value || null, chapter: null, type: "custom",
      title, hours: Math.max(0, Number($("#add-hours").value) || 0), done: false, doneTs: 0, pinned: true });
    P.touchPlan(D()); save();
  });

  // slepen en neerzetten (laptop)
  document.addEventListener("dragstart", e => {
    const li = e.target.closest && e.target.closest(".task[draggable=true]"); if (!li) return;
    e.dataTransfer.setData("text/plain", li.dataset.id); e.dataTransfer.effectAllowed = "move"; li.classList.add("dragging");
  });
  document.addEventListener("dragend", e => { const li = e.target.closest && e.target.closest(".task"); if (li) li.classList.remove("dragging"); });
  document.addEventListener("dragover", e => { const day = e.target.closest && e.target.closest(".day"); if (day) { e.preventDefault(); day.classList.add("drop"); } });
  document.addEventListener("dragleave", e => { const day = e.target.closest && e.target.closest(".day"); if (day && !day.contains(e.relatedTarget)) day.classList.remove("drop"); });
  document.addEventListener("drop", e => {
    const day = e.target.closest && e.target.closest(".day"); if (!day) return;
    e.preventDefault(); day.classList.remove("drop");
    const id = e.dataTransfer.getData("text/plain"); if (id) moveTask(id, day.dataset.day);
  });

  window.addEventListener("hashchange", () => {
    view = (location.hash || "#vandaag").slice(1); render(); window.scrollTo(0, 0);
    if (view === "planning") setTimeout(() => { const el = document.getElementById("day-" + today()); if (el) el.scrollIntoView({ block: "start" }); }, 30);
  });

  // ---------- sync met andere toestellen ----------
  S.onStatus = renderStatus;
  S.onChange = () => render();
  async function refresh() {
    if (document.visibilityState !== "visible") return;
    if (await S.pull()) {
      const changed = processRequests();
      P.applyProgressToTasks(D());
      if (changed) S.save();
      render();
    }
  }
  document.addEventListener("visibilitychange", refresh);
  setInterval(refresh, 60000);

  // ---------- start ----------
  (async function start() {
    app.innerHTML = '<p class="loading">SKETA start op...</p>';
    await S.load();
    if (D()) {
      D().progress = D().progress || {}; D().tasks = D().tasks || [];
      const changed = processRequests();
      P.applyProgressToTasks(D());
      if (changed) { S.save(); toast("SKETA heeft je planning bijgewerkt" + warnText()); }
    }
    render();
    if (view === "planning") { const el = document.getElementById("day-" + today()); if (el) el.scrollIntoView({ block: "start" }); }
  })();

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();
