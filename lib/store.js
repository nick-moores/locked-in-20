/* lib/store.js: the synced copy of the tracker in Upstash Redis.
   Owns: the storage layout, validating everything before it's stored, and "newest edit wins" on every save.
   Talks to: Upstash Redis through its REST API with plain fetch. Used by api/data.js (the devices' sync endpoint)
   and lib/mcp.js (Claude's tools), so both follow exactly the same rules.

   Storage layout in Redis:
     hash "weeks"   field = week key "2026-11-30", value = JSON {plan, s, d, note, u}
     hash "urges"   field = session id, value = JSON {t, strength, trigger, feeling, note, after, choice, surfed, u}
     hash "foods"   field = entry id, value = JSON {date, t, name, cal, p, c, f, fib, meal, src, deleted, u, q?, b?}
     hash "saved"   field = saved-food id, value = JSON {name, serving, grams, cal, p, c, f, fib, items?, deleted, u} (per serving;
                    a saved MEAL has items [{name, cal, p, c, f, fib}] and its totals are their sums)
     hash "tally"   field = entry id, value = JSON {date, k: "a"|"b", t, deleted, u}; field "names" = {a, b, u} (the two labels)
                    Private tallies: never sent to the read-only key, never read by Claude's tools.
     hash "rests"   field = date "2026-12-14", value = JSON {on, note, u}  (complete rest days; on: false = the mark was lifted)
     hash "lifts"   field = set id, value = JSON {date, t, lift, w, reps, hand, base, deleted, u}  (PRs are never stored)
     hash "quests"  field = run id, value = JSON {kind, name, start, target, maint, pmin, goal, need, deleted, u}  (runs after
                    the first; Run 1 is the settings string)
     string "settings"  JSON {need, start, maint, goal, baseDate, baseLeft, u}
   u = when that item was last edited (ms). A save only overwrites an item if it is at least as new.

   Env: KV_REST_API_URL / KV_REST_API_TOKEN (added when Upstash Redis is connected; UPSTASH_REDIS_REST_* also accepted).
   Read at call time, not import time, so tests can change them. */

import '../progress.js';   // sets globalThis.progress: the cleaners for lifts and runs, shared with the page
const { cleanLift, cleanQuest } = globalThis.progress;

const env = () => ({
  url: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
});
export const configured = () => { const e = env(); return !!(e.url && e.token); };

// Send several Redis commands in one request. path '/multi-exec' runs them as one all-or-nothing transaction.
async function redis(commands, path = '/pipeline') {
  const { url, token } = env();
  const r = await fetch(url.replace(/\/$/, '') + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!r.ok) throw new Error('Redis HTTP ' + r.status);
  const out = await r.json();
  for (const x of out) if (x.error) throw new Error('Redis: ' + x.error);
  return out.map(x => x.result);
}

// ---------- Validation: never store anything that isn't the tracker's shape ----------
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
const seven = a => Array.from({ length: 7 }, (_, i) => !!(Array.isArray(a) && a[i]));
// Runs 1–3 of a week: minutes and miles, either may be blank.
// Conditioning slots 1–3 (formerly "runs"): { min, mi, kind?, cal? }. kind "bike" = a Rep Strive air bike workout
// (any length, no miles); no kind = a run. cal = calories as shown on the machine's console (Peloton treadmill or
// Strive), stored raw; runs before Dec 13, 2026 count at 2/3 when shown (see TREAD_LEVEL_FROM in index.html / lib/mcp.js).
// A bike slot is kept even with no minutes, so its kind isn't lost. cal is a workout stat only: it never touches the
// food log or the deficit bank.
const cleanRuns = a => Array.from({ length: 3 }, (_, i) => { const x = Array.isArray(a) ? a[i] : null;
  if (!x || typeof x !== 'object') return null; const bike = x.kind === 'bike', min = num(x.min, 600), mi = bike ? null : num(x.mi, 100, 2);
  const cal = num(x.cal, 5000);
  if (!(min || mi || bike)) return null; const o = { min: min || null, mi: mi || null }; if (bike) o.kind = 'bike'; if (cal) o.cal = cal; return o; });
const cleanWeek = w => (w && typeof w === 'object')
  ? { plan: w.plan === 'token' || w.plan === 'drop' ? w.plan : null, s: seven(w.s), d: seven(w.d),
      sd: Array.from({ length: 7 }, (_, i) => DATE.test((w.sd || [])[i]) ? w.sd[i] : null),   // the date each session was ticked
      r: cleanRuns(w.r),                                                                       // conditioning 1–3: { min, mi, kind? } or null
      note: String(w.note || '').slice(0, 5000), u: Number(w.u) || 0 }
  : null;
// Settings: token rule (need, start) plus the calorie-deficit bank (maint, goal, baseDate, baseLeft).
const cleanSettings = x => (x && typeof x === 'object' && DATE.test(x.start))
  ? { need: Math.min(7, Math.max(1, parseInt(x.need, 10) || 6)), start: x.start,
      maint: num(x.maint, 10000) || null,                    // maintenance kcal/day (default 2300 in the app)
      goal: num(x.goal, 1000000) || null,                    // total deficit goal in kcal (default 70,000)
      baseDate: DATE.test(x.baseDate) ? x.baseDate : null,   // deficit still to go as of the END of this day…
      baseLeft: num(x.baseLeft, 1000000),                    // …was this many kcal
      runMin: num(x.runMin, 180) || null,                    // run length in minutes (default 20 in the app)
      u: Number(x.u) || 0 }
  : null;
const level = x => (Number(x) >= 1 && Number(x) <= 10) ? Math.round(Number(x)) : null;
const cleanUrge = x => (x && typeof x === 'object' && Number(x.t) > 0)
  ? { t: Number(x.t), strength: level(x.strength),
      trigger: ['habit', 'feeling', 'now', 'unsure', 'hungry'].includes(x.trigger) ? x.trigger : null,
      feeling: x.feeling ? String(x.feeling).slice(0, 40) : null, note: String(x.note || '').slice(0, 2000),
      after: level(x.after), choice: ['pass', 'planned', 'bed', 'eat'].includes(x.choice) ? x.choice : null,
      surfed: !!x.surfed, u: Number(x.u) || 0 }
  : null;
const ITEM_ID = /^[a-z0-9]{4,40}$/;        // ids for urge sessions and food entries
const num = (x, max, dp = 0) => { const n = Number(x); if (x === null || x === undefined || !Number.isFinite(n) || n < 0) return null; const f = 10 ** dp; return Math.round(Math.min(n, max) * f) / f; };
export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const SRC = /^(usda:\d{1,10}|saved:[a-z0-9]{4,40})$/;   // "usda:<fdc_id>" or "saved:<saved-food id>"
// A saved food: nutrition for ONE serving, e.g. { name: "Kodiak pancakes", serving: "1 pancake", grams: 35, cal: 47, ... }.
// A saved MEAL also has items: [{ name, cal, p, c, f, fib }, ...] (each item's numbers for one serving of the meal);
// its cal/p/c/f/fib are then the sums. Logging a meal adds one entry per item.
const cleanPart = x => (x && typeof x === 'object' && String(x.name || '').trim())
  ? { name: String(x.name).trim().slice(0, 120), cal: num(x.cal, 5000, 1) ?? 0, p: num(x.p, 500, 1), c: num(x.c, 500, 1), f: num(x.f, 500, 1), fib: num(x.fib, 500, 1) }
  : null;
const sumOf = (items, k) => { const v = items.map(i => i[k]).filter(v => v !== null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) * 10) / 10 : null; };
const cleanSaved = x => {
  if (!(x && typeof x === 'object' && String(x.name || '').trim())) return null;
  const items = Array.isArray(x.items) ? x.items.map(cleanPart).filter(Boolean).slice(0, 20) : [];
  const out = { name: String(x.name).trim().slice(0, 80), serving: String(x.serving || (items.length ? '1 meal' : '1 serving')).trim().slice(0, 60),
    grams: num(x.grams, 5000, 1), cal: num(x.cal, 5000, 1) ?? 0, p: num(x.p, 500, 1), c: num(x.c, 500, 1), f: num(x.f, 500, 1),
    fib: num(x.fib, 500, 1), deleted: !!x.deleted, u: Number(x.u) || 0 };
  if (items.length) { out.items = items; out.cal = sumOf(items, 'cal') ?? 0; for (const k of ['p', 'c', 'f', 'fib']) out[k] = sumOf(items, k); }
  return out;
};
// An entry resized in the app keeps b, its numbers as first logged ("1 serving", with grams if known), and
// q, how many of those it now is; name/cal/p/c/f/fib are then b × q. Entries never resized have neither.
const cleanAmount = x => {
  const q = num(x.q, 100, 3), b = cleanPart(x.b);
  if (!(q > 0) || !b) return {};
  b.cal = num(x.b.cal, 10000, 1) ?? 0; b.g = num(x.b.g, 5000, 1);
  return { q, b };
};
const cleanFood = x => (x && typeof x === 'object' && DATE.test(x.date) && String(x.name || '').trim())
  ? { date: x.date, t: Number(x.t) || 0, name: String(x.name).trim().slice(0, 120),
      cal: num(x.cal, 10000) ?? 0, p: num(x.p, 1000, 1), c: num(x.c, 1000, 1), f: num(x.f, 1000, 1), fib: num(x.fib, 1000, 1),
      meal: MEALS.includes(x.meal) ? x.meal : null,
      src: typeof x.src === 'string' && SRC.test(x.src) ? x.src : null,   // where the numbers came from
      deleted: !!x.deleted,                  // a "tombstone", so a deletion syncs instead of coming back
      u: Number(x.u) || 0, ...cleanAmount(x) }
  : null;
// Private tallies: two plain counters (a, b) with your own labels. Entries are dated +1s; "names" holds the labels.
const cleanTally = (x, k) => {
  if (!x || typeof x !== 'object') return null;
  if (k === 'names') return { a: String(x.a || '').slice(0, 24), b: String(x.b || '').slice(0, 24), u: Number(x.u) || 0 };
  return (DATE.test(x.date) && (x.k === 'a' || x.k === 'b'))
    ? { date: x.date, k: x.k, t: Number(x.t) || 0, deleted: !!x.deleted, u: Number(x.u) || 0 } : null;
};
// A complete rest day (steps only). A record and nothing more: it never touches tokens, grace, the gong, or the bank.
const cleanRest = x => (x && typeof x === 'object')
  ? { on: !!x.on, note: x.on ? String(x.note || '').trim().slice(0, 200) : '', u: Number(x.u) || 0 }
  : null;
const parse = s => { try { return JSON.parse(s); } catch { return null; } };

// Every synced collection is a Redis hash of JSON items keyed by id. Each has a key check and a cleaner.
const COLLECTIONS = {
  weeks: { validKey: k => DATE.test(k), clean: cleanWeek },
  urges: { validKey: k => ITEM_ID.test(k), clean: cleanUrge },
  foods: { validKey: k => ITEM_ID.test(k), clean: cleanFood },
  saved: { validKey: k => ITEM_ID.test(k), clean: cleanSaved },
  tally: { validKey: k => ITEM_ID.test(k), clean: cleanTally },
  rests: { validKey: k => DATE.test(k), clean: cleanRest },
  lifts: { validKey: k => ITEM_ID.test(k), clean: cleanLift },
  quests: { validKey: k => ITEM_ID.test(k), clean: cleanQuest },
};
const NAMES = Object.keys(COLLECTIONS);

// Everything, as { weeks, urges, foods, saved, tally, rests, settings }. A viewer (read-only key) never receives urge notes or tallies.
export async function readAll({ viewer = false } = {}) {
  const results = await redis([...NAMES.map(n => ['HGETALL', n]), ['GET', 'settings']]);
  const out = {};
  NAMES.forEach((n, i) => {
    out[n] = {};
    const flat = results[i] || [];
    for (let j = 0; j < flat.length; j += 2) { const v = parse(flat[j + 1]); if (v) out[n][flat[j]] = v; }
  });
  out.settings = parse(results[NAMES.length]);
  if (viewer) { for (const x of Object.values(out.urges)) x.note = ''; out.tally = {}; }   // private: the read-only key gets none
  return out;
}

// Save { weeks?, urges?, foods?, saved?, rests?, settings?, replace? }. Invalid items are dropped silently.
// replace: the stored copy becomes exactly what was sent (restore / "replace with this device").
// Otherwise each item is written only if it's at least as new as what's stored. Returns the keys that were kept.
export async function write(body = {}) {
  const incoming = {};
  for (const n of NAMES) {
    incoming[n] = {};
    for (const [k, x] of Object.entries(body[n] || {})) {
      const c = COLLECTIONS[n].validKey(k) && COLLECTIONS[n].clean(x, k);
      if (c) incoming[n][k] = c;
    }
  }
  const settings = body.settings ? cleanSettings(body.settings) : null;
  const pairs = (n, keys) => keys.flatMap(k => [k, JSON.stringify(incoming[n][k])]);

  if (body.replace) {
    const cmds = NAMES.map(n => ['DEL', n]);
    for (const n of NAMES) { const keys = Object.keys(incoming[n]); if (keys.length) cmds.push(['HSET', n, ...pairs(n, keys)]); }
    if (settings) cmds.push(['SET', 'settings', JSON.stringify(settings)]);
    await redis(cmds, '/multi-exec');
    return { ok: true };
  }

  const withKeys = NAMES.filter(n => Object.keys(incoming[n]).length);
  const lookups = withKeys.map(n => ['HMGET', n, ...Object.keys(incoming[n])]);
  if (settings) lookups.push(['GET', 'settings']);
  const found = lookups.length ? await redis(lookups) : [];
  const cmds = [], kept = {};
  withKeys.forEach((n, i) => {
    const keys = Object.keys(incoming[n]), current = found[i];
    const newer = keys.filter((k, j) => !current[j] || incoming[n][k].u >= ((parse(current[j]) || {}).u || 0));
    kept[n] = keys.filter(k => !newer.includes(k));
    if (newer.length) cmds.push(['HSET', n, ...pairs(n, newer)]);
  });
  if (settings) { const cur = parse(found[withKeys.length]); if (!cur || settings.u >= (cur.u || 0)) cmds.push(['SET', 'settings', JSON.stringify(settings)]); }
  if (cmds.length) await redis(cmds);
  // kept = items the store already had a newer version of. `kept` alone stays the week list, as before.
  return { ok: true, kept: kept.weeks || [], keptAll: kept };
}
