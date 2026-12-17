/* SKETA planner: pure functies, geen DOM.
   Werkt op het data-object uit sketa.json. Datums zijn altijd "YYYY-MM-DD". */
(function (root) {
  "use strict";

  // ---------- datums ----------
  function parse(d) { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd)); }
  function fmt(dt) { return dt.toISOString().slice(0, 10); }
  function addDays(d, n) { const x = parse(d); x.setUTCDate(x.getUTCDate() + n); return fmt(x); }
  function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }
  function todayStr() {
    const n = new Date();
    return n.getFullYear() + "-" + String(n.getMonth() + 1).padStart(2, "0") + "-" + String(n.getDate()).padStart(2, "0");
  }
  function maxDate(a, b) { return a > b ? a : b; }

  // ---------- regels ----------
  // Moeilijkheid 3 = factor 1.0, elke halve punt erbij = +10% tijd.
  function diffFactor(d) { return 0.4 + 0.2 * Number(d || 3); }
  // Herhaaltijd voor het examen: moeilijkheid 5 = 2 dagen, 4 tot 4.5 = 1,5 dag, lager = 1 dag.
  function revisionDays(d) { d = Number(d || 3); return d >= 5 ? 2 : d >= 4 ? 1.5 : 1; }

  const r05 = h => Math.max(0.5, Math.floor(h * 2 + 1e-9) / 2);
  const r05round = h => Math.max(0.5, Math.round(h * 2) / 2);
  const uid = () => "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function subjectById(data, id) { return data.subjects.find(s => s.id === id); }
  function lastExam(data) { return data.subjects.reduce((m, s) => maxDate(m, s.examDate), "0000-00-00"); }
  function examDates(data) { return new Set(data.subjects.map(s => s.examDate)); }
  function isAuto(t) { return t.type === "study" || t.type === "review"; }

  // ---------- examentaken (vast) ----------
  function examTasks(data) {
    const st = data.settings;
    return data.subjects.map(s => {
      const early = (s.examTime || "15:30") < "13:00";
      return {
        id: "exam-" + s.id, date: s.examDate, subject: s.id, chapter: null, type: "exam",
        title: early ? "Examen om " + s.examTime : "Laatste overloop, examen om " + s.examTime,
        hours: early ? 0 : (st.examDayReviewHours || 2), done: false, doneTs: 0, pinned: false
      };
    });
  }

  // ---------- dagen met capaciteit ----------
  function buildDays(data, from, keptTasks, bufferSet) {
    const st = data.settings, end = lastExam(data), exams = examDates(data);
    const free = new Set(st.freeDays || []);
    const days = [];
    for (let d = from; d <= end; d = addDays(d, 1)) {
      let kind = "study", cap = st.hoursPerDay;
      if (free.has(d)) { kind = "free"; cap = 0; }
      else if (exams.has(d)) { kind = "exam"; cap = 0; }
      else if (bufferSet.has(d)) { kind = "buffer"; cap = 0; }
      if (cap > 0) {
        for (const t of keptTasks) if (t.date === d && t.type !== "exam" && t.type !== "buffer") cap -= Number(t.hours || 0);
      }
      days.push({ date: d, kind, cap: Math.max(0, cap) });
    }
    return days;
  }

  // ---------- kern: werk inplannen ----------
  // work = [{subject, chapter, type: 'study'|'review', hours, order}]
  function schedule(data, from, keptTasks, work, bufferList) {
    const days = buildDays(data, from, keptTasks, new Set(bufferList));
    const byDate = Object.fromEntries(days.map(d => [d.date, d]));
    const subjects = [...data.subjects].sort((a, b) => a.examDate.localeCompare(b.examDate));
    const out = [], overflow = [];

    // 1. Herhaling: zo dicht mogelijk voor het examen, vroegste examen eerst.
    for (const s of subjects) {
      const items = work.filter(w => w.type === "review" && w.subject === s.id).sort((a, b) => a.order - b.order);
      let need = items.reduce((a, w) => a + w.hours, 0);
      const slots = [];
      for (let d = addDays(s.examDate, -1); need > 1e-9 && d >= from; d = addDays(d, -1)) {
        const day = byDate[d];
        if (!day || day.kind !== "study" || day.cap <= 0) continue;
        const h = Math.min(day.cap, need);
        day.cap -= h; need -= h;
        slots.unshift({ date: d, hours: h });
      }
      // verdeel de herhaaltaken over de gereserveerde slots, in hoofdstukvolgorde
      let si = 0;
      for (const it of items) {
        let rem = it.hours, part = 0;
        const pieces = [];
        while (rem > 1e-9 && si < slots.length) {
          const h = Math.min(rem, slots[si].hours);
          pieces.push({ date: slots[si].date, hours: h });
          slots[si].hours -= h; rem -= h;
          if (slots[si].hours <= 1e-9) si++;
        }
        if (rem > 1e-9) overflow.push(Object.assign({}, it, { hours: rem }));
        pieces.forEach(p => out.push(mkTask(data, it, p.date, p.hours, pieces.length > 1 ? (++part) + "/" + pieces.length : null)));
      }
    }

    // 2. Leren: eerst het vak met het vroegste examen (EDF).
    const queue = work.filter(w => w.type === "study")
      .map(w => Object.assign({}, w, { rem: w.hours, pieces: [] }))
      .sort((a, b) => {
        const ea = subjectById(data, a.subject).examDate, eb = subjectById(data, b.subject).examDate;
        return ea.localeCompare(eb) || a.order - b.order;
      });
    let qi = 0;
    for (const day of days) {
      if (day.kind !== "study") continue;
      while (day.cap > 0.24 && qi < queue.length) {
        const it = queue[qi];
        const exam = subjectById(data, it.subject).examDate;
        if (exam <= day.date) { overflow.push(it); qi++; continue; }
        const h = Math.min(day.cap, it.rem);
        it.pieces.push({ date: day.date, hours: h });
        day.cap -= h; it.rem -= h;
        if (it.rem <= 1e-9) qi++;
      }
    }
    for (; qi < queue.length; qi++) if (queue[qi].rem > 1e-9) overflow.push(queue[qi]);
    for (const it of queue) {
      const n = it.pieces.length + (it.rem > 1e-9 ? 1 : 0);
      it.pieces.forEach((p, i) => out.push(mkTask(data, it, p.date, p.hours, n > 1 ? (i + 1) + "/" + n : null)));
    }
    return { tasks: out, overflow: overflow.filter((o, i, a) => a.indexOf(o) === i), days };
  }

  function mkTask(data, it, date, hours, part) {
    const s = subjectById(data, it.subject);
    const ch = s.chapters.find(c => c.id === it.chapter);
    const name = ch ? ch.name : "";
    return {
      id: uid(), date, subject: it.subject, chapter: it.chapter, type: it.type,
      title: (it.type === "review" ? "Herhalen: " : "Leren: ") + name + (part ? " (deel " + part + ")" : ""),
      hours: Math.round(hours * 100) / 100, done: false, doneTs: 0, pinned: false
    };
  }

  // Probeer in te plannen; lukt het niet voor de examens, geef dan bufferdagen vrij (vroegste eerst).
  function scheduleWithBuffers(data, from, kept, work, buffers) {
    let list = [...buffers].sort();
    let res = schedule(data, from, kept, work, list);
    while (res.overflow.length && list.length) {
      list = list.slice(1);
      res = schedule(data, from, kept, work, list);
    }
    const warnings = [];
    if (res.overflow.length) {
      // Past echt niet: zet de rest op de laatste studiedag voor het examen en waarschuw.
      for (const it of res.overflow) {
        const exam = subjectById(data, it.subject).examDate;
        const day = [...res.days].reverse().find(d => d.date < exam && d.kind === "study") || res.days[0];
        const h = it.rem !== undefined ? it.rem : it.hours;
        res.tasks.push(mkTask(data, it, day ? day.date : from, h, null));
        warnings.push(subjectById(data, it.subject).name + ": te weinig tijd, " + h + "u extra gepland op " + (day ? day.date : from));
      }
    }
    return { tasks: res.tasks, buffers: list, warnings };
  }

  function bufferTask(date) {
    return { id: "buf-" + date, date, subject: null, chapter: null, type: "buffer", title: "Bufferdag: inhalen of rust", hours: 0, done: false, doneTs: 0, pinned: false };
  }

  // ---------- volledige nieuwe planning ----------
  function generate(data, opts) {
    opts = opts || {};
    const st = data.settings;
    const from = maxDate(st.startDate, opts.from || st.startDate);
    const exams = examTasks(data);
    const custom = (data.tasks || []).filter(t => t.type === "custom");
    const kept = [...exams, ...custom.filter(t => t.date >= from)];

    // buffers kiezen: gelijk verspreid over de dagen zonder herhaling
    const probeDays = buildDays(data, from, kept, new Set());
    const revByDate = new Set();
    for (const s of data.subjects) {
      let need = revisionDays(s.difficulty) * st.hoursPerDay;
      for (let d = addDays(s.examDate, -1); need > 0 && d >= from; d = addDays(d, -1)) {
        const day = probeDays.find(x => x.date === d);
        if (day && day.kind === "study" && !revByDate.has(d)) { revByDate.add(d); need -= st.hoursPerDay; }
      }
    }
    // bufferdagen gelijk gespreid over de hele blokperiode (niet in de eerste 3 dagen)
    const cands = probeDays.filter(d => d.kind === "study" && d.cap >= st.hoursPerDay && !revByDate.has(d.date) && daysBetween(from, d.date) >= 3).map(d => d.date);
    const B = Math.min(st.bufferDays || 0, Math.max(0, cands.length - 4));
    const span = daysBetween(from, lastExam(data));
    const buffers = [];
    for (let k = 1; k <= B; k++) {
      const target = addDays(from, Math.round(k * span / (B + 1)));
      const best = cands.filter(c => !buffers.includes(c))
        .sort((a, b) => Math.abs(daysBetween(target, a)) - Math.abs(daysBetween(target, b)) || a.localeCompare(b))[0];
      if (best) buffers.push(best);
    }

    // beschikbare uren
    const days = buildDays(data, from, kept, new Set(buffers));
    const capacity = days.reduce((a, d) => a + (d.kind === "study" ? d.cap : 0), 0);
    const reviewTotal = data.subjects.reduce((a, s) => a + revisionDays(s.difficulty) * st.hoursPerDay, 0);
    const studyCap = Math.max(0, capacity - reviewTotal);
    let wsum = 0;
    data.subjects.forEach(s => s.chapters.forEach(c => { wsum += c.size * diffFactor(s.difficulty); }));
    const perUnit = wsum ? studyCap / wsum : 1;

    const work = [];
    const studyItems = [];
    data.subjects.forEach(s => {
      const sw = s.chapters.reduce((a, c) => a + c.size, 0) || 1;
      const R = revisionDays(s.difficulty) * st.hoursPerDay;
      s.chapters.forEach((c, i) => {
        const exact = c.size * diffFactor(s.difficulty) * perUnit;
        const it = { subject: s.id, chapter: c.id, type: "study", hours: r05(exact), order: i, exact };
        studyItems.push(it); work.push(it);
        work.push({ subject: s.id, chapter: c.id, type: "review", hours: r05round(R * c.size / sw), order: i });
      });
    });
    // afrondingsverlies terug verdelen (per half uur), grootste tekort eerst
    const reviewSum = work.filter(w => w.type === "review").reduce((a, w) => a + w.hours, 0);
    let slack = capacity - reviewSum - studyItems.reduce((a, w) => a + w.hours, 0);
    while (slack >= 0.5) {
      const it = studyItems.slice().sort((a, b) => (b.exact - b.hours) - (a.exact - a.hours))[0];
      it.hours += 0.5; slack -= 0.5;
    }
    work.forEach(w => delete w.exact);

    const res = scheduleWithBuffers(data, from, kept, work, buffers);
    data.tasks = [...exams, ...custom, ...res.buffers.map(bufferTask), ...res.tasks];
    data.planMeta = { generatedAt: new Date().toISOString(), from, hoursPerUnit: perUnit, warnings: res.warnings };
    // vinkjes die al gezet waren blijven gelden
    applyProgressToTasks(data);
    touchPlan(data);
    return data;
  }

  // ---------- resterende planning herverdelen ----------
  function replan(data, opts) {
    opts = opts || {};
    const st = data.settings;
    const from = maxDate(st.startDate, opts.from || todayStr());
    const tasks = data.tasks || [];
    const prog = data.progress || {};
    const exams = examTasks(data).map(e => {
      const old = tasks.find(t => t.id === e.id);
      return old ? Object.assign(e, { done: old.done, doneTs: old.doneTs }) : e;
    });
    const custom = tasks.filter(t => t.type === "custom");
    const doneAuto = tasks.filter(t => isAuto(t) && t.done);
    const pinned = tasks.filter(t => isAuto(t) && !t.done && t.pinned && t.date >= from);
    const kept = [...exams, ...custom.filter(t => t.date >= from), ...doneAuto.filter(t => t.date >= from), ...pinned];
    const buffers = tasks.filter(t => t.type === "buffer" && t.date >= from).map(t => t.date);
    const perUnit = (data.planMeta && data.planMeta.hoursPerUnit) || 0.8;

    const work = [];
    data.subjects.forEach(s => {
      const sw = s.chapters.reduce((a, c) => a + c.size, 0) || 1;
      s.chapters.forEach((c, i) => {
        const p = prog[c.id] || {};
        ["study", "review"].forEach(type => {
          const finished = type === "study" ? (p.read && p.summary) : p.review;
          if (finished) return;
          const mine = tasks.filter(t => t.chapter === c.id && t.type === type);
          let h;
          if (mine.length === 0) {
            // nieuw hoofdstuk (bv. toegevoegd door SKETA): uren schatten
            h = type === "study" ? r05(c.size * diffFactor(s.difficulty) * perUnit)
              : r05round(revisionDays(s.difficulty) * st.hoursPerDay * c.size / sw);
          } else {
            h = mine.filter(t => !t.done && !(t.pinned && t.date >= from)).reduce((a, t) => a + Number(t.hours || 0), 0);
          }
          if (h > 1e-9) work.push({ subject: s.id, chapter: c.id, type, hours: h, order: i });
        });
      });
    });

    const res = scheduleWithBuffers(data, from, kept, work, buffers);
    const pastKept = tasks.filter(t => t.date < from && (t.type === "custom" || (isAuto(t) && t.done) || t.type === "buffer"));
    const keptIds = new Set();
    const merged = [];
    for (const t of [...exams, ...pastKept, ...custom.filter(t => t.date >= from), ...doneAuto.filter(t => t.date >= from), ...pinned]) {
      if (!keptIds.has(t.id)) { keptIds.add(t.id); merged.push(t); }
    }
    data.tasks = [...merged, ...res.buffers.map(bufferTask), ...res.tasks];
    data.planMeta = Object.assign({}, data.planMeta, { replannedAt: new Date().toISOString(), from, warnings: res.warnings });
    touchPlan(data);
    return data;
  }

  function touchPlan(data) { data.planTs = Date.now(); data.updatedAt = new Date().toISOString(); }

  // ---------- koppeling taken <-> vinkjes ----------
  // Na het afvinken van een taak: als alle leertaken van een hoofdstuk klaar zijn -> gelezen + samengevat.
  function applyTaskToProgress(data, task) {
    if (!task.chapter || !isAuto(task)) return;
    data.progress = data.progress || {};
    const p = data.progress[task.chapter] = data.progress[task.chapter] || { read: false, summary: false, review: false, ts: 0 };
    const same = data.tasks.filter(t => t.chapter === task.chapter && t.type === task.type);
    const all = same.length > 0 && same.every(t => t.done);
    if (task.type === "study") { p.read = all; p.summary = all; }
    else { p.review = all; }
    p.ts = Date.now();
  }
  // Na het aanvinken in Voortgang: bijhorende taken op klaar zetten (of terug open).
  function applyProgressToTasks(data, chapterId) {
    const now = Date.now(), groups = {};
    for (const t of data.tasks || []) {
      if (!isAuto(t) || (chapterId && t.chapter !== chapterId)) continue;
      (groups[t.chapter + "|" + t.type] = groups[t.chapter + "|" + t.type] || []).push(t);
    }
    for (const key in groups) {
      const [ch, type] = key.split("|");
      const p = (data.progress || {})[ch]; if (!p) continue;
      const want = type === "study" ? !!(p.read && p.summary) : !!p.review;
      const g = groups[key];
      if (want) g.forEach(t => { if (!t.done) { t.done = true; t.doneTs = now; } });
      else if (g.every(t => t.done)) g.forEach(t => { t.done = false; t.doneTs = now; });
    }
  }

  // ---------- status ----------
  function status(data, today) {
    today = today || todayStr();
    const tasks = (data.tasks || []).filter(isAuto);
    const behindTasks = tasks.filter(t => !t.done && t.date < today);
    const behind = behindTasks.reduce((a, t) => a + t.hours, 0);
    const ahead = tasks.filter(t => t.done && t.date > today).reduce((a, t) => a + t.hours, 0);
    const next = [...data.subjects].filter(s => s.examDate >= today).sort((a, b) => a.examDate.localeCompare(b.examDate))[0] || null;
    return {
      today, behind, ahead, balance: ahead - behind, behindCount: behindTasks.length,
      nextExam: next, daysToNext: next ? daysBetween(today, next.examDate) : null
    };
  }

  function subjectProgress(data, s) {
    let n = 0, done = 0;
    for (const c of s.chapters) {
      const p = data.progress[c.id] || {};
      n += 3; done += (p.read ? 1 : 0) + (p.summary ? 1 : 0) + (p.review ? 1 : 0);
    }
    return n ? done / n : 0;
  }

  const api = {
    parse, fmt, addDays, daysBetween, todayStr, diffFactor, revisionDays,
    generate, replan, examTasks, status, subjectProgress,
    applyTaskToProgress, applyProgressToTasks, touchPlan, uid, isAuto
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Planner = api;
})(this);
