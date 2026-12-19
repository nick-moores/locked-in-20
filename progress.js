/* progress.js: the maths that spans the whole journey. No page, no storage, no network.
   Owns: runs ("quests" in code, because "runs" already means jogs here): which one a date belongs to, its rules and its
     deficit bank; lift records and what counts as a PR; the all-time totals; and the cleaners for both new collections.
   Talks to: nothing. index.html loads it as a plain script, and lib/store.js and lib/mcp.js import it, so the page and
     Claude can't disagree. Everything hangs off globalThis.progress.

   Nothing is copied or archived when a new run starts. Weeks, food and lifts are stored by date, and a run is only a
   start date plus its targets. Run 1 is still the Settings you already have; later runs live in `quests`. So deleting a
   run gives its days back to the one before it, and no history is ever lost.

   D below is either the page's S (settings at the top level) or lib/store.js readAll() (settings nested). */
(function () {
  const KCAL_PER_LB = 3500, DATE = /^\d{4}-\d{2}-\d{2}$/;
  const pad = n => String(n).padStart(2, '0');
  const utc = k => new Date(k + 'T00:00:00Z');
  const add = (k, n) => { const d = utc(k); d.setUTCDate(d.getUTCDate() + n); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
  const dow = k => (utc(k).getUTCDay() + 6) % 7;                    // 0 = Monday
  const monday = k => add(k, -dow(k));
  const between = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
  const fold = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const num = (x, min, max, dp = 0) => { const n = Number(x); if (x === null || x === undefined || x === '' || !Number.isFinite(n) || n < min) return null; const f = 10 ** dp; return Math.round(Math.min(n, max) * f) / f; };
  const live = o => Object.entries(o || {}).filter(([, x]) => x && !x.deleted);

  // ---------- Runs ----------
  const DEF = { need: 6, start: '2026-11-30', maint: 2300, goal: 70000, baseDate: '2026-11-27', baseLeft: 69500 };
  const KINDS = {
    cut: { label: 'Fat Burn', target: 1800, pmin: 135, goal: 70000 },
    build: { label: 'Bulk', target: 2300, pmin: 150, goal: null },
  };
  const cleanQuest = x => {
    if (!(x && typeof x === 'object' && DATE.test(x.start) && KINDS[x.kind])) return null;
    const k = KINDS[x.kind];
    return { kind: x.kind, name: String(x.name || k.label).trim().slice(0, 40), start: monday(x.start),
      target: num(x.target, 800, 10000) || k.target, maint: num(x.maint, 1000, 10000) || DEF.maint, pmin: num(x.pmin, 1, 500) || k.pmin,
      goal: x.kind === 'cut' ? num(x.goal, 3500, 1000000) || k.goal : null, need: num(x.need, 1, 7) || DEF.need,
      deleted: !!x.deleted, u: Number(x.u) || 0 };
  };
  // Every run, oldest first. A run lasts until the next one starts, so every day belongs to exactly one.
  function quests(D) {
    const st = D.settings === undefined ? D : D.settings || {}, get = k => st[k] ?? DEF[k];
    const first = { id: 'first', kind: 'cut', name: KINDS.cut.label, start: monday(get('start')), need: get('need'), maint: get('maint'),
      goal: get('goal'), baseDate: get('baseDate'), baseLeft: get('baseLeft'), target: KINDS.cut.target, protein: { min: 135, aim: 150 } };
    const seen = {};
    for (const [id, raw] of live(D.quests)) { const x = cleanQuest(raw); if (!x || x.start <= first.start) continue;
      if (!seen[x.start] || seen[x.start].u < x.u) seen[x.start] = { ...x, id }; }
    const rest = Object.values(seen).sort((a, b) => a.start < b.start ? -1 : 1).map(x => ({ id: x.id, kind: x.kind, name: x.name, start: x.start,
      need: x.need, maint: x.maint, goal: x.goal ?? DEF.goal, baseDate: add(x.start, -1), baseLeft: x.goal ?? DEF.goal, target: x.target,
      protein: { min: x.pmin, aim: x.kind === 'cut' ? x.pmin + 15 : x.pmin } }));
    const all = [first, ...rest];
    return all.map((q, i) => ({ ...q, n: i + 1, end: all[i + 1] ? add(all[i + 1].start, -1) : null }));
  }
  // The run a date belongs to. Days before the first one belong to the first one.
  const questOn = (D, k) => { const all = quests(D); return all.filter(q => q.start <= k).pop() || all[0]; };
  // Fat Burn, then Fat Burn NG+, Fat Burn NG++ … and the same for bulks.
  const nextName = (D, kind) => { const n = quests(D).filter(q => q.kind === kind).length;
    return KINDS[kind].label + (n ? ' NG' + '+'.repeat(n) : ''); };
  // The kind, only when the name doesn't already say it (a run you named yourself).
  const kindNote = q => fold(q.name).includes(fold(KINDS[q.kind].label)) ? '' : KINDS[q.kind].label;

  const foodByDay = D => { const m = {}; for (const [, x] of live(D.foods)) { const t = m[x.date] ||= { cal: 0, p: 0 }; t.cal += x.cal || 0; t.p += x.p || 0; } return m; };
  const rungOn = (D, k) => !!(((D.weeks || {})[monday(k)] || {}).d || [])[dow(k)];
  // A run's deficit bank. Starts from baseLeft as of the END of baseDate; each later day with food logged adds
  // (maintenance − eaten). Days with nothing logged add nothing. Stops at the run's last day.
  function bank(D, q, today, food = foodByDay(D)) {
    const days = [], last = q.end && q.end < today ? q.end : today; let banked = 0;
    for (let k = add(q.baseDate, 1); k <= last; k = add(k, 1)) {
      const f = food[k];
      if (!f) { days.push({ k, logged: false }); continue; }
      const def = q.maint - f.cal; banked += def; days.push({ k, logged: true, eaten: f.cal, p: f.p, def });
    }
    const left = q.baseLeft - banked;
    return { maint: q.maint, goal: q.goal, left, done: q.goal - left, days, today: days.find(x => x.k === today && x.logged) };
  }
  // The same bank with today left out until its gong is rung, so a morning with little eaten can't count early.
  const lockedDone = (D, b, today) => b.done - (b.today && !rungOn(D, today) ? b.today.def : 0);
  // Token rule: all 4 sessions, 2 of the 3 conditioning sessions, and enough days on target.
  const isLocked = (w, need) => !!w && w.plan === 'token' && (w.s || []).slice(0, 4).filter(Boolean).length === 4
    && (w.s || []).slice(4, 7).filter(Boolean).length >= 2 && (w.d || []).filter(Boolean).length >= need;
  const tokens = (D, q) => Object.entries(D.weeks || {}).filter(([k, w]) => k >= q.start && (!q.end || k <= q.end) && isLocked(w, q.need)).length;

  // ---------- Lifts ----------
  // [name, weight is per hand, show an estimated max]. Small single-joint lifts go by best set: a one-rep max means little there.
  const CATALOG = [['Deadlift', 0, 1], ['Hip thrust', 0, 1], ['Belt squat', 0, 1], ['Flat bench', 0, 1], ['Incline bench', 0, 1],
    ['Overhead press', 0, 1], ['Dumbbell overhead press', 1, 1], ['Lat pulldown', 0, 1], ['Row', 0, 1], ['Leg extension', 0, 0],
    ['Lateral raise', 1, 0], ['Curl', 1, 0], ['Triceps pushdown', 0, 0]].map(([name, hand, est]) => ({ name, hand: !!hand, est: !!est }));
  const ALIAS = { bench: 'Flat bench', 'bench press': 'Flat bench', 'flat barbell bench': 'Flat bench', 'barbell bench': 'Flat bench',
    'incline barbell bench': 'Incline bench', incline: 'Incline bench', 'conventional deadlift': 'Deadlift', 'traditional deadlift': 'Deadlift',
    pulldown: 'Lat pulldown', 'lateral raises': 'Lateral raise', curls: 'Curl', pushdown: 'Triceps pushdown', 'leg extensions': 'Leg extension',
    'hip thrusts': 'Hip thrust', rows: 'Row', 'dumbbell press': 'Dumbbell overhead press' };
  const inCatalog = name => CATALOG.find(c => fold(c.name) === fold(name)) || null;
  // "bench" → "Flat bench". An unknown name is kept as typed, which makes a new lift.
  const liftName = (name, D) => { const f = fold(name); if (ALIAS[f]) return ALIAS[f]; const c = inCatalog(f); if (c) return c.name;
    const mine = live(D && D.lifts).find(([, x]) => fold(x.lift) === f); return mine ? mine[1].lift : String(name).trim().slice(0, 40); };
  const cleanLift = x => {
    if (!(x && typeof x === 'object' && DATE.test(x.date) && fold(x.lift))) return null;
    const w = num(x.w, 0.5, 2000, 2), reps = num(x.reps, 1, 100);
    if (!w || !reps) return null;
    return { date: x.date, t: Number(x.t) || 0, lift: String(x.lift).trim().slice(0, 40), w, reps, hand: !!x.hand, base: !!x.base, deleted: !!x.deleted, u: Number(x.u) || 0 };
  };
  // Epley: weight × (1 + reps ÷ 30). Past 12 reps it's too loose to claim.
  const estMax = (w, reps) => reps === 1 ? w : reps <= 12 ? w * (1 + reps / 30) : null;
  // Every lift with its sets oldest first, each marked with the PR it set, if any:
  //   'weight' heaviest ever · 'max' best estimated max · 'reps' more reps than ever at that weight or heavier.
  // PRs are worked out from the sets every time and never stored, so fixing or deleting a set fixes the records too.
  // Baselines, and the first set of any lift, set the bar without being a PR.
  function lifts(D) {
    const by = {};
    for (const [id, raw] of live(D.lifts)) { const x = cleanLift(raw); if (x) (by[fold(x.lift)] ||= []).push({ ...x, id }); }
    const order = k => { const i = CATALOG.findIndex(c => fold(c.name) === k); return i < 0 ? 99 : i; };
    return Object.entries(by).sort((a, b) => order(a[0]) - order(b[0]) || (a[0] < b[0] ? -1 : 1)).map(([key, sets]) => {
      const cat = inCatalog(key), est = cat ? cat.est : true;
      sets.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.t - b.t);
      let top = 0, max = 0; const before = [];
      for (const s of sets) {
        const e = est ? estMax(s.w, s.reps) : null, repsThere = Math.max(0, ...before.filter(p => p.w >= s.w).map(p => p.reps));
        s.est = e; s.pr = null;
        if (before.length && !s.base) s.pr = s.w > top ? 'weight' : e && e > max + 0.01 ? 'max' : s.reps > repsThere ? 'reps' : null;
        top = Math.max(top, s.w); max = Math.max(max, e || 0); before.push(s);
      }
      const better = (a, b) => est && (a.est || b.est) ? (a.est || 0) > (b.est || 0) : a.w > b.w || (a.w === b.w && a.reps > b.reps);
      const best = sets.reduce((b, s) => !b || better(s, b) ? s : b, null);
      return { key, name: sets[sets.length - 1].lift, hand: best.hand, est, sets, best, top, max: est && max ? max : null,
        prs: sets.filter(s => s.pr).length, next: { w: best.w, reps: best.reps + 1 } };
    });
  }
  const lb = w => String(Math.round(w * 100) / 100);
  const setText = s => `${lb(s.w)}${s.hand ? 's' : ''} × ${s.reps}`;

  // ---------- The whole journey ----------
  // Fat burned adds up fat burn runs only. A bulk's surplus isn't subtracted, because it isn't all fat and a
  // calorie log can't tell; the page says so.
  function journey(D, today) {
    const food = foodByDay(D), all = quests(D), recs = lifts(D), sets = recs.flatMap(r => r.sets);
    const inside = (q, k) => (q.n === 1 || k >= q.start) && (!q.end || k <= q.end);
    const list = all.map(q => {
      const b = bank(D, q, today, food), logged = b.days.filter(x => x.logged), done = lockedDone(D, b, today);
      const status = q.start > today && q.n > 1 ? 'next' : q.end && q.end < today ? 'done' : 'now';
      return { ...q, status, tokens: tokens(D, q), done, lb: done / KCAL_PER_LB, pct: Math.max(0, Math.min(100, done / q.goal * 100)),
        prs: sets.filter(s => s.pr && inside(q, s.date)).length, logged: logged.length,
        avgCal: logged.length ? logged.reduce((t, x) => t + x.eaten, 0) / logged.length : null,
        avgP: logged.length ? logged.reduce((t, x) => t + x.p, 0) / logged.length : null,
        pDays: logged.filter(x => x.p >= q.protein.min).length };
    });
    let rung = 0, strength = 0, miles = 0, cardio = 0;
    for (const w of Object.values(D.weeks || {})) { rung += (w.d || []).filter(Boolean).length; strength += (w.s || []).slice(0, 4).filter(Boolean).length;
      for (let i = 0; i < 3; i++) if ((w.s || [])[4 + i]) { cardio++; const r = (w.r || [])[i]; if (r && r.kind !== 'bike') miles += r.mi || 0; } }
    const cals = Math.max(0, list.filter(q => q.kind === 'cut' && q.status !== 'next').reduce((t, q) => t + q.done, 0));
    const since = all[0].baseDate;
    return { since, day: Math.max(1, between(since, today) + 1), cals, lb: cals / KCAL_PER_LB, tokens: list.reduce((t, q) => t + q.tokens, 0),
      rung, strength, cardio, miles: Math.round(miles * 100) / 100, prs: sets.filter(s => s.pr).length, quests: list };
  }

  globalThis.progress = { KCAL_PER_LB, KINDS, CATALOG, add, monday, quests, questOn, nextName, kindNote, cleanQuest, bank, lockedDone, isLocked, tokens,
    lifts, liftName, inCatalog, cleanLift, estMax, setText, journey, fold };
})();
