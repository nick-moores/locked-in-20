// lib/mcp.js: Claude's tools for the tracker (an MCP server). Main job: logging food conversationally.
// Owns: the tool definitions, Claude's instructions, and date handling in the user's time zone.
// Talks to: lib/store.js directly (the same storage and validation the devices' /api/data uses), so whatever
//   is logged here reaches every device on its next sync. Served by api/mcp/[secret].js.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as store from "./store.js";
import * as usda from "./usda.js";
import "../progress.js";   // sets globalThis.progress: runs, the bank, and PR rules, shared with the page

const P = globalThis.progress;

const INSTRUCTIONS = `Tools for the user's "20 Locked-In Weeks" fat-loss tracker. Main job: logging food conversationally.

Logging food:
- When the user says what they ate, log one item per food. Prefer real numbers from USDA FoodData Central:
  search_foods for each food (kind "branded" for packaged/brand-name items), pick the closest match, work out the
  grams eaten from its portions (or get_food for portions), then log_food with { fdc_id, grams }. The server
  computes calories and macros from USDA, so don't do that math yourself.
- If the user gives their own numbers (e.g. from a label or restaurant menu), log those with { name, calories, ... }.
- If USDA has no good match, or lookups are unavailable, estimate { name, calories, protein_g, carbs_g, fat_g }
  from typical portions and say in your reply that it's an estimate.
- If a portion is genuinely ambiguous and it matters (e.g. "some pasta"), ask once, briefly, before logging.
- Saved foods and saved meals: the user keeps their regulars saved. A saved food is one item per serving
  (e.g. "Kodiak pancakes"); a saved meal is several items (e.g. "normal egg breakfast" = eggs + toast + coffee).
  When they mention something that sounds like a regular ("my normal egg breakfast", "the usual", "a Barebells"),
  call list_saved_foods first and match by meaning, not just exact words; if it's there, log { saved, servings }
  and the server adds every item with exact numbers. Don't ask them to re-list the parts.
- The user does NOT want to think about truing up the log. If they describe something they clearly eat often and
  it isn't saved, log it, then offer in one short line to save it (save_food for one item, save_meal with from_day
  for a meal they just logged). If they ask to save "what I had for breakfast today", use save_meal with from_day.
- For questions about the past ("what did I have for lunch on Tuesday?", "when did I last have salmon?", "what do I
  usually eat for breakfast?"), use food_history (or get_day for a single day).
- Track fiber (fiber_g) whenever it's known.
- The day view includes a "deficit_bank": the user's running calorie deficit toward their goal (maintenance minus
  calories eaten each logged day, counted down from a starting point). After logging, it's motivating to mention
  today's deficit so far and how much is still to burn, briefly. Days with nothing logged count for nothing.
- Don't run a search for every trivial item if the user is clearly rattling off a long list: one search per food
  is fine, but reuse fdc_ids you already found in this conversation.
- Dates are the user's local dates (YYYY-MM-DD). Omit date for "today". Use yesterday's date if they say they're
  logging something from last night after midnight.
- After logging, report the day's total against the target and what's left, in one short line.
- The day view also has "fat_burned": lb of fat burned so far as an object you can picture, counting only locked-in
  days (today joins once its gong is rung). If reached_this_day isn't
  empty, celebrate it in one line ("That's a pint glass of fat burned!"). It's calories-based, not a weigh-in.
- Protein goal: at least 135 g, aiming for 150 g. Mention the day's protein against it briefly. It never decides
  whether a day is a win: calories at the 1,800 target do.
- To fix a mistake, use update_food or delete_food with the entry id from get_day. Confirm before deleting
  anything the user didn't just ask you to remove.

The tracker's rules (do not change them): a week is a "Lock-in week" or a "Drop cloth" week (a planned break week for
when life gets messy: eat around maintenance, no token on the line, no guilt). A Lock-in week earns one token
(about 1 lb of fat) when all 4 sessions (upper, lower, full body, cross-train) and at least 2 of the 3 conditioning sessions
are done (one conditioning session a week is grace; the 4 sessions never are) and at
least N days are at the 1,800-calorie target. Days at target are ticked by the user as a ritual ("ringing the gong").
- Only call mark_day_on_target when the user explicitly asks (e.g. "ring the gong for today", "I hit my target
  yesterday"). Never tick a day just because the logged total is under the target.
- Conditioning: each of the week's 3 conditioning slots is either a run or a workout on the user's Rep Strive Air Bike
  ("the Strive", "air bike", "assault bike"). When they ran ("log my run, 30 minutes, 2.8 miles"), call log_run with
  kind "run"; when they did a Strive workout ("15 minutes on the Strive", "did a Strive workout"), call log_run with
  kind "strive". A Strive workout counts at any length and has no miles. Minutes and calories are optional for both.
  calories is always the number on the console (the Peloton treadmill or the Strive); never adjust it yourself. Runs
  before Dec 13, 2026 count at 2/3 of the readout (the garage treadmill sloped down ~2% then); the treadmill is level
  now, so later runs and every Strive workout count as shown (calories_counted). log_run ticks the week's next open slot and records the numbers
  given; if they only give some, log those and don't push for the rest. To add calories to a session already logged,
  call log_run again with the same kind, calories, and that slot's run number. Conditioning calories are a workout stat
  only: never food, never added to the day's budget, and never a change to the deficit bank.
  get_week and log_run return challenge-wide totals (runs with minutes, miles, and counted calories; Strive workouts
  with minutes and calories); mention them briefly after logging.
- Rest days: when the user says a day was a rest day ("rest day today", "just steps, I'm wiped"), call mark_rest_day, with
  their reason as the note if they gave one. Rest is a record only: it doesn't change tokens, grace, the gong, or the
  deficit bank, so never ring the gong because of it. Confirm in one quiet line. No streaks, scores, or pep talk.
  Don't mark rest just because nothing was logged.
- Lifts: when the user reports a set ("bench 135 for 9", "deadlift 205x5, 205x4"), call log_lift. One entry per set, weight
  in lb as they said it; per_hand for dumbbells held one in each hand ("45s"). If the reps or weight are missing, ask once.
  The server decides what's a PR, so only call something a PR when pr is set in the result, and then celebrate it in a line.
  Estimated maxes are rough: never suggest the user go try one. baseline: true is only for old bests they give you to start from.
  Logging a set doesn't tick a session.
- Runs of the challenge (not jogs): the first is Fat Burn, the original 20 lb. Later runs (Fat Burn NG+, a Bulk) have their own targets, and
  the numbers these tools return already use the right ones for each date, so go by the target and protein goal in the
  result over the ones written here. journey has the totals since day one. New runs are started by the user in the app.`;

const ITEM_ID = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const MEALS = store.MEALS;
const SESSION_NAMES = ["upper", "lower", "full body", "cross-train", "conditioning 1", "conditioning 2", "conditioning 3"];
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function buildServer({ timeZone = "America/Los_Angeles", target = 1800 } = {}) {
  // Private tallies are the app's alone: Claude's tools never see them.
  const load = async () => { const d = await store.readAll(); delete d.tally; return d; };
  const save = (body) => store.write(body);

  // ---------- Dates (all in the user's time zone) ----------
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const today = () => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const toUTC = (d) => new Date(d + "T00:00:00Z");
  const iso = (dt) => dt.toISOString().slice(0, 10);
  const addDays = (d, n) => { const x = toUTC(d); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
  const weekday = (d) => (toUTC(d).getUTCDay() + 6) % 7;            // 0 = Monday
  const mondayOf = (d) => addDays(d, -weekday(d));
  const resolveDate = (d) => {
    if (!d || d === "today") return today();
    if (d === "yesterday") return addDays(today(), -1);
    if (!DATE.test(d)) throw new Error(`Date must be YYYY-MM-DD, "today" or "yesterday" (got "${d}").`);
    return d;
  };
  const label = (d) => `${DAY_NAMES[weekday(d)]} ${d}`;

  // ---------- Views over the tracker data ----------
  // Rest days: a record only. Training wins: a marked day with a session ticked on that date isn't a rest day.
  // Same rule as trainedOn() / isRest() in index.html.
  const trainedOn = (data, date) => { const w = (data.weeks || {})[mondayOf(date)] || {};
    return SESSION_NAMES.filter((_, i) => (w.s || [])[i] && (w.sd || [])[i] === date); };
  const isRest = (data, date) => !!(data.rests || {})[date]?.on && !trainedOn(data, date).length;
  const restView = (data, date) => { const on = isRest(data, date); return { rest_day: on, rest_note: (on && data.rests[date].note) || undefined }; };
  const r1 = (n) => Math.round(n * 10) / 10;
  function dayView(data, date) {
    const foods = Object.entries(data.foods || {})
      .filter(([, x]) => x.date === date && !x.deleted)
      .sort((a, b) => (a[1].t || 0) - (b[1].t || 0))
      .map(([id, x]) => ({ id, name: x.name, calories: x.cal, protein_g: x.p, carbs_g: x.c, fat_g: x.f, fiber_g: x.fib ?? undefined,
        meal: x.meal || undefined, source: x.src?.startsWith("usda:") ? "USDA" : x.src?.startsWith("saved:") ? "saved food" : "estimate or user-given" }));
    const total = foods.reduce((t, f) => ({ calories: t.calories + (f.calories || 0), protein_g: r1(t.protein_g + (f.protein_g || 0)),
      carbs_g: r1(t.carbs_g + (f.carbs_g || 0)), fat_g: r1(t.fat_g + (f.fat_g || 0)), fiber_g: r1(t.fiber_g + (f.fiber_g || 0)) }),
      { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 });
    const week = (data.weeks || {})[mondayOf(date)], q = P.questOn(data, date), goal = targetOf(q), cut = q.kind === "cut";
    return {
      date, day: label(date), run: q.n > 1 ? q.name : undefined, target: goal, protein_goal_g: q.n > 1 ? q.protein.min : undefined, total, remaining: goal - total.calories,
      day_ticked_on_target: !!(week && week.d && week.d[weekday(date)]),
      ...restView(data, date),
      ...(cut ? { deficit_bank: deficitBank(data, date), fat_burned: fatBurned(data, date) } : {}),
      lifts: liftsOn(data, date),
      foods,
    };
  }

  // Run 1's daily target can be set with DAILY_TARGET; later runs carry their own.
  const targetOf = (q) => (q.n === 1 ? target : q.target);
  // The bank of the run that date belongs to (progress.js, the same maths as the app's card).
  function deficitBank(data, date) {
    const q = P.questOn(data, date), b = P.bank(data, q, today()), day = b.days.find((x) => x.k === date && x.logged);
    return { maintenance: q.maint, deficit_this_day: day ? day.def : null, still_to_burn: Math.max(0, Math.round(b.left)),
      lb_to_go: Math.round(Math.max(0, b.left) / 350) / 10, goal: q.goal, percent_done: Math.round(Math.max(0, b.done) / q.goal * 1000) / 10 };
  }
  // Lifts: what was logged on a day, with the PR each set earned, if any.
  const PR = { weight: "heaviest ever", max: "best estimated max", reps: "rep PR" };
  const setView = (r, s) => ({ id: s.id, lift: r.name, set: P.setText(s), per_hand: s.hand || undefined, estimated_max: s.est && s.reps > 1 ? Math.round(s.est / 5) * 5 : undefined,
    baseline: s.base || undefined, pr: s.pr ? PR[s.pr] : undefined });
  const liftsOn = (data, date) => { const v = P.lifts(data).flatMap((r) => r.sets.filter((s) => s.date === date).map((s) => setView(r, s))); return v.length ? v : undefined; };
  // Fat burned as objects you can picture. Same ladder as milestones.js in the app (keep the two lists the same).
  // Unlocks use the highest running total so far, so a surplus day never takes one back.
  const LADDER = [[0.25, "a stick of butter"], [0.5, "a mug of coffee"], [1, "a pint glass"], [2, "a 32 oz Nalgene"],
    [3, "a magnum of wine"], [4, "a 2-liter soda bottle"], [5, "a big cantaloupe"], [8, "a gallon milk jug"],
    [10, "a bowling ball"], [15, "a basketball"], [20, "a big summer watermelon"]];
  function fatBurned(data, date) {
    const q = P.questOn(data, date), b = P.bank(data, q, today()), now = today();
    let done = q.goal - q.baseLeft, best = Math.max(0, done);
    const on = {}, mark = (d) => { for (const [lb] of LADDER) if (!on[lb] && best >= lb * 3500) on[lb] = d; };
    mark(q.baseDate);
    // Locked-in days only: today joins once its gong is rung, so a morning with little eaten can't unlock early.
    const rungToday = !!((data.weeks || {})[mondayOf(now)]?.d || [])[weekday(now)];
    for (const x of b.days) {
      if (!x.logged || (x.k === now && !rungToday)) continue;
      done += x.def; best = Math.max(best, done); mark(x.k);
    }
    const lb = Math.max(0, done) / 3500, reached = LADDER.filter(([l]) => on[l]), next = LADDER.find(([l]) => !on[l]);
    return { lb_burned: Math.floor(lb * 10) / 10, current_object: reached.length ? reached[reached.length - 1][1] : null,
      next_object: next ? next[1] : null, lb_to_next: next ? Math.round(Math.max(0, next[0] - lb) * 10) / 10 : 0,
      butter_sticks: Math.floor(best / 875),
      reached_this_day: reached.filter(([l]) => on[l] === date).map(([l, o]) => `${o} (${l} lb)`) };
  }
  // Conditioning slots (s[4..6], details in r[0..2]): a run, or a Rep Strive air bike workout when r[i].kind === "bike".
  // r[i].cal is the console's calorie readout. Until Dec 13, 2026 the garage treadmill sloped down ~2% and the Peloton
  // overstated, so runs before TREAD_LEVEL_FROM count at RUN_CAL_FACTOR; from then on the treadmill is level and runs
  // count as shown. A run's date is the day its slot was ticked (w.sd[4+i]), or its week's Monday if that wasn't
  // recorded. Strive calories always count as shown. Keep in step with index.html.
  const RUN_CAL_FACTOR = 2 / 3, TREAD_LEVEL_FROM = "2026-12-13";
  const runDate = (w, i, mon) => (w?.sd || [])[4 + i] || mon || null;
  const calCounted = (x, date) => x.cal ? (x.kind === "bike" || (date && date >= TREAD_LEVEL_FROM) ? x.cal : Math.round(x.cal * RUN_CAL_FACTOR)) : null;
  const runsOf = (w, mon) => [0, 1, 2].map(i => { const x = (w?.r || [])[i] || {}, done = !!(w?.s || [])[4 + i];
    const o = { slot: i + 1, done, kind: done ? (x.kind === "bike" ? "strive" : "run") : null, minutes: x.min ?? null, miles: x.kind === "bike" ? null : x.mi ?? null };
    if (done) { o.calories_on_console = x.cal ?? null; o.calories_counted = calCounted(x, runDate(w, i, mon)); }
    return o; });
  const runTotals = (data) => {
    const { start } = P.questOn(data, today()), t = { runs: 0, minutes: 0, miles: 0, strive_workouts: 0, strive_minutes: 0, strive_calories: 0, run_calories_counted: 0 };
    for (const [k, w] of Object.entries(data.weeks || {})) if (k >= start) for (let i = 0; i < 3; i++) if ((w.s || [])[4 + i]) {
      const x = (w.r || [])[i] || {};
      if (x.kind === "bike") { t.strive_workouts++; t.strive_minutes += x.min || 0; t.strive_calories += x.cal || 0; } else { t.runs++; t.minutes += x.min || 0; t.miles += x.mi || 0; t.run_calories_counted += calCounted(x, runDate(w, i, k)) || 0; } }
    t.miles = Math.round(t.miles * 100) / 100;
    t.exercise_calories = t.run_calories_counted + t.strive_calories;   // informational, never in the deficit bank
    return t;
  };
  const isLocked = P.isLocked;   // the token rule lives in progress.js
  const needOn = (data, date) => P.questOn(data, date).need;

  // ---------- Server + tools ----------
  const server = new McpServer({ name: "locked-in-tracker", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  function tool(name, description, schema, handler) {
    server.registerTool(name, { description, inputSchema: schema }, async (args) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await handler(args), null, 1) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    });
  }

  const dateArg = z.string().optional().describe('YYYY-MM-DD in the user\'s time zone, or "today" / "yesterday". Omit for today.');
  const num = (max) => z.number().min(0).max(max);
  // Either { fdc_id, grams } (numbers come from USDA) or { name, calories, ... } (user-given or estimated).
  const foodItem = z.object({
    fdc_id: z.number().int().positive().optional().describe("USDA food id from search_foods / get_food"),
    grams: z.number().positive().max(5000).optional().describe("Amount eaten in grams (with fdc_id)"),
    name: z.string().min(1).max(120).optional().describe('What was eaten, with portion, e.g. "2 large eggs, scrambled". Optional with fdc_id (defaults to the USDA name + grams).'),
    calories: num(10000).optional().describe("kcal for this item (without fdc_id)"),
    protein_g: num(1000).optional(),
    carbs_g: num(1000).optional(),
    fat_g: num(1000).optional(),
    fiber_g: num(1000).optional(),
    saved: z.string().min(1).max(80).optional().describe("A saved food's id or name (see list_saved_foods)"),
    servings: z.number().positive().max(100).optional().describe("How many servings of the saved food (with saved)"),
  });

  // An entry's numbers for q servings of its base b. Same as scaled() in index.html (keep the two the same),
  // so an entry logged here reads exactly as it would after a change in the app's servings editor.
  const qStr = (q) => String(Math.round(q * 100) / 100);
  function scaled(b, q) {
    const k = (v) => (v === null || v === undefined ? null : r1(v * q));
    const byWeight = b.g && /, \d+(?:\.\d+)? g$/.test(b.name);
    const name = q === 1 ? b.name : byWeight ? b.name.replace(/, \d+(?:\.\d+)? g$/, `, ${Math.round(b.g * q)} g`)
      : `${b.name} × ${qStr(q)}${b.g ? `, ${Math.round(b.g * q)} g total` : ""}`;
    return { name: name.slice(0, 120), cal: Math.round(b.cal * q), p: k(b.p), c: k(b.c), f: k(b.f), fib: k(b.fib) };
  }
  const gramsIn = (name) => { const m = [...String(name).matchAll(/(\d+(?:\.\d+)?) ?g(?=\)|$)/g)].pop(); return m ? +m[1] : null; };

  // ---------- Saved foods (the user's regulars, per serving) ----------
  const liveSaved = (data) => Object.entries(data.saved || {}).filter(([, x]) => !x.deleted);
  const savedView = ([id, x]) => ({ id, name: x.name, kind: x.items ? "meal" : "food", serving: x.serving, grams_per_serving: x.grams ?? undefined, calories: x.cal,
    protein_g: x.p ?? undefined, carbs_g: x.c ?? undefined, fat_g: x.f ?? undefined, fiber_g: x.fib ?? undefined,
    items: x.items ? x.items.map((i) => ({ name: i.name, calories: i.cal, protein_g: i.p ?? undefined, carbs_g: i.c ?? undefined, fat_g: i.f ?? undefined, fiber_g: i.fib ?? undefined })) : undefined });
  const norm = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  function findSaved(data, q) {
    const all = liveSaved(data), byId = all.find(([id]) => id === q);
    if (byId) return byId;
    const exact = all.filter(([, x]) => norm(x.name) === norm(q));
    if (exact.length === 1) return exact[0];
    const part = all.filter(([, x]) => norm(x.name).includes(norm(q)) || norm(q).includes(norm(x.name)));
    if (part.length === 1) return part[0];
    const names = (exact.length ? exact : part).map(([, x]) => x.name);
    throw new Error(names.length ? `"${q}" matches several saved foods: ${names.join(" | ")}. Use the id.` : `No saved food matching "${q}". Call list_saved_foods.`);
  }

  tool("list_saved_foods", "The user's saved foods and saved meals (regulars): per-serving nutrition, and for meals, their items.",
    {}, async () => ({ saved_foods: liveSaved(await load()).map(savedView).sort((a, b) => a.name.localeCompare(b.name)) }));

  tool("save_food", "Save (or update, if the name already exists) a food the user eats regularly, with nutrition for ONE serving. Then it can be logged as { saved, servings }.",
    { name: z.string().min(1).max(80).describe('e.g. "Kodiak pancakes"'),
      serving: z.string().min(1).max(60).optional().describe('What one serving is, e.g. "1 pancake (35 g)". Default "1 serving".'),
      grams: num(5000).optional().describe("Grams in one serving, if known"),
      calories: num(5000), protein_g: num(500).optional(), carbs_g: num(500).optional(), fat_g: num(500).optional(), fiber_g: num(500).optional() },
    async ({ name, serving, grams, calories, protein_g, carbs_g, fat_g, fiber_g }) => {
      const data = await load(), existing = liveSaved(data).find(([, x]) => norm(x.name) === norm(name));
      const id = existing ? existing[0] : ITEM_ID();
      await save({ saved: { [id]: { name, serving: serving || "1 serving", grams: grams ?? null, cal: calories, p: protein_g ?? null,
        c: carbs_g ?? null, f: fat_g ?? null, fib: fiber_g ?? null, deleted: false, u: Date.now() } } });
      return { [existing ? "updated" : "saved"]: savedView([id, (await load()).saved[id]]) };
    });

  tool("save_meal", "Save a meal the user eats regularly (several items) under a name, e.g. \"normal egg breakfast\". Either copy what they logged (from_day: { date, meal }) or give items. Saving the same name again replaces it. Then it logs with { saved, servings }.",
    { name: z.string().min(1).max(80),
      from_day: z.object({ date: dateArg, meal: z.enum(MEALS) }).optional().describe("Copy every entry of this meal on this day"),
      items: z.array(z.object({ saved: z.string().optional(), servings: z.number().positive().max(100).optional(), name: z.string().min(1).max(120).optional(),
        calories: num(5000).optional(), protein_g: num(500).optional(), carbs_g: num(500).optional(), fat_g: num(500).optional(), fiber_g: num(500).optional() })).max(20).optional()
        .describe("Each item: { saved, servings } from saved foods, or { name, calories, ... }") },
    async ({ name, from_day, items }) => {
      const data = await load();
      let parts = [];
      if (from_day) {
        const day = resolveDate(from_day.date);
        parts = Object.values(data.foods || {}).filter((x) => x.date === day && !x.deleted && x.meal === from_day.meal)
          .sort((a, b) => (a.t || 0) - (b.t || 0)).map((x) => ({ name: x.name, cal: x.cal, p: x.p, c: x.c, f: x.f, fib: x.fib }));
        if (!parts.length) throw new Error(`Nothing logged for ${from_day.meal} on ${day}.`);
      } else if (items?.length) {
        for (const [i, it] of items.entries()) {
          if (it.saved) {
            const [, sf] = findSaved(data, it.saved), n = it.servings ?? 1, k = (v) => (v === null || v === undefined ? null : r1(v * n));
            if (sf.items) { for (const p of sf.items) parts.push({ name: p.name, cal: r1(p.cal * n), p: k(p.p), c: k(p.c), f: k(p.f), fib: k(p.fib) }); continue; }
            parts.push({ name: `${sf.name}${n === 1 ? "" : ` (${r1(n)} × ${sf.serving})`}`, cal: r1(sf.cal * n), p: k(sf.p), c: k(sf.c), f: k(sf.f), fib: k(sf.fib) });
          } else {
            if (!it.name || it.calories === undefined) throw new Error(`Item ${i + 1}: give saved (+ servings) or name + calories.`);
            parts.push({ name: it.name, cal: it.calories, p: it.protein_g ?? null, c: it.carbs_g ?? null, f: it.fat_g ?? null, fib: it.fiber_g ?? null });
          }
        }
      } else throw new Error("Give from_day or items.");
      const existing = liveSaved(data).find(([, x]) => norm(x.name) === norm(name)), id = existing ? existing[0] : ITEM_ID();
      await save({ saved: { [id]: { name, serving: "1 meal", items: parts, cal: 0, deleted: false, u: Date.now() } } });
      return { [existing ? "updated" : "saved"]: savedView([id, (await load()).saved[id]]) };
    });

  tool("food_history", "Past food entries over a date range (default: the last 14 days), optionally filtered by meal and/or a text match on the food name. Use for \"what did I have for lunch on Tuesday\", \"when did I last have salmon\", \"what do I usually eat for breakfast\".",
    { from: dateArg, to: dateArg, meal: z.enum(MEALS).optional(), query: z.string().min(1).max(60).optional() },
    async ({ from, to, meal, query }) => {
      const end = resolveDate(to), start = from ? resolveDate(from) : addDays(end, -13);
      if (start > end) throw new Error("from must be on or before to.");
      if (addDays(start, 92) < end) throw new Error("Ask for 93 days or fewer at a time.");
      const q = query ? norm(query) : null, data = await load(), days = {};
      for (const [id, x] of Object.entries(data.foods || {})) {
        if (x.deleted || x.date < start || x.date > end) continue;
        if (meal && x.meal !== meal) continue;
        if (q && !norm(x.name).includes(q)) continue;
        (days[x.date] ||= []).push({ id, t: x.t || 0, name: x.name, meal: x.meal || undefined, calories: x.cal, protein_g: x.p ?? undefined });
      }
      const out = Object.keys(days).sort().reverse().map((d) => ({ day: label(d), entries: days[d].sort((a, b) => a.t - b.t).map(({ t, ...e }) => e),
        calories: days[d].reduce((s, e) => s + (e.calories || 0), 0) }));
      return { from: start, to: end, meal, query, days_with_matches: out.length, days: out };
    });

  tool("delete_saved_food", "Remove a saved food (by id or name). Already-logged entries are not affected. Confirm with the user first.",
    { saved: z.string().min(1).max(80) },
    async ({ saved }) => {
      const data = await load(), [id, x] = findSaved(data, saved);
      await save({ saved: { [id]: { ...x, deleted: true, u: Date.now() } } });
      return { deleted: x.name };
    });

  tool("search_foods", "Search USDA FoodData Central. Returns matches with nutrition per 100 g and common portions (label + grams). kind: 'generic' for everyday foods and dishes, 'branded' for packaged/brand-name products, 'any' for both.",
    { query: z.string().min(2).max(100), kind: z.enum(["any", "generic", "branded"]).optional(), limit: z.number().int().min(1).max(10).optional() },
    async ({ query, kind = "any", limit = 6 }) => ({ results: await usda.search(query, { kind, limit }) }));

  tool("get_food", "One USDA food by fdc_id, with nutrition per 100 g and all its portions (label + grams). Use when search results didn't include the portion you need.",
    { fdc_id: z.number().int().positive() },
    async ({ fdc_id }) => usda.get(fdc_id));

  tool("get_day", "A day's food log: each entry (with id), totals vs the calorie target, whether the day is ticked as on target, and whether it was a rest day.",
    { date: dateArg },
    async ({ date }) => dayView(await load(), resolveDate(date)));

  tool("log_food", "Log one or more foods to a day, one item per food. Each item is one of: { saved, servings } (a saved food), { fdc_id, grams } (USDA numbers), or { name, calories, protein_g, carbs_g, fat_g, fiber_g } (user-given or estimated). Returns the updated day.",
    { items: z.array(foodItem).min(1).max(30), date: dateArg, meal: z.enum(MEALS).optional() },
    async ({ items, date, meal }) => {
      const d = resolveDate(date), now = Date.now(), foods = {};
      let data = null, t = now;
      const add = (entry) => { foods[ITEM_ID()] = { date: d, t: t++, ...entry, meal: meal ?? null, deleted: false, u: now }; };
      for (const [i, it] of items.entries()) {
        if (it.saved !== undefined) {
          data = data || await load();
          const [sid, sf] = findSaved(data, it.saved), n = it.servings ?? 1, k = (v) => (v === null || v === undefined ? null : r1(v * n));
          if (sf.items) {          // a saved meal: one entry per item, each scaled by servings
            for (const part of sf.items) add({ name: n === 1 ? part.name : `${part.name} (× ${r1(n)})`, cal: Math.round(part.cal * n),
              p: k(part.p), c: k(part.c), f: k(part.f), fib: k(part.fib), src: `saved:${sid}` });
            continue;
          }
          // Keep one serving as the entry's base (b) and the count as q, so the app's Servings box shows
          // "10" for 10 pancakes and − / + change it one pancake at a time.
          const b = { name: sf.name, cal: sf.cal, p: sf.p ?? null, c: sf.c ?? null, f: sf.f ?? null, fib: sf.fib ?? null, g: sf.grams ?? null };
          add({ ...scaled(b, n), ...(it.name ? { name: it.name } : {}), src: `saved:${sid}`, q: n, b });
        } else if (it.fdc_id !== undefined) {
          if (!it.grams) throw new Error(`Item ${i + 1}: fdc_id needs grams.`);
          const food = await usda.get(it.fdc_id), n = usda.forGrams(food, it.grams);
          add({ name: it.name || `${food.name}${food.brand ? ` (${food.brand})` : ""}, ${Math.round(it.grams)} g`,
            cal: n.calories, p: n.protein_g, c: n.carbs_g, f: n.fat_g, fib: n.fiber_g, src: `usda:${food.fdc_id}` });
        } else {
          if (!it.name || it.calories === undefined) throw new Error(`Item ${i + 1}: give saved + servings, fdc_id + grams, or name + calories.`);
          add({ name: it.name, cal: Math.round(it.calories), p: it.protein_g ?? null, c: it.carbs_g ?? null, f: it.fat_g ?? null, fib: it.fiber_g ?? null, src: null });
        }
      }
      await save({ foods });
      return { logged: Object.keys(foods).length, ...dayView(await load(), d) };
    });

  tool("update_food", "Change a logged food entry (use the id from get_day). Only the fields given are changed. servings sets how many servings the entry is (e.g. 11 pancakes instead of 10) and rescales its numbers from one serving; for an entry logged as a single amount, that whole amount is 1 serving.",
    { id: z.string(), servings: z.number().positive().max(100).optional(), name: z.string().min(1).max(120).optional(), calories: num(10000).optional(), protein_g: num(1000).optional(),
      carbs_g: num(1000).optional(), fat_g: num(1000).optional(), fiber_g: num(1000).optional(), meal: z.enum(MEALS).optional(), date: dateArg },
    async ({ id, servings, name, calories, protein_g, carbs_g, fat_g, fiber_g, meal, date }) => {
      const data = await load(), x = (data.foods || {})[id];
      if (!x || x.deleted) throw new Error(`No food entry with id ${id}. Call get_day to see ids.`);
      const next = { ...x, u: Date.now() };
      if (servings !== undefined) {   // same maths as setAmount() in index.html
        const q = Math.round(servings * 1000) / 1000;
        const b = x.b || { name: x.name, cal: x.cal, p: x.p ?? null, c: x.c ?? null, f: x.f ?? null, fib: x.fib ?? null, g: gramsIn(x.name) };
        Object.assign(next, scaled(b, q), { q, b });
      }
      // New name or numbers replace the amount set in the app, so the app's servings/grams editor starts again from these.
      if ([name, calories, protein_g, carbs_g, fat_g, fiber_g].some((v) => v !== undefined)) { delete next.q; delete next.b; }
      if (name !== undefined) next.name = name;
      if (calories !== undefined) next.cal = Math.round(calories);
      if (protein_g !== undefined) next.p = protein_g;
      if (carbs_g !== undefined) next.c = carbs_g;
      if (fat_g !== undefined) next.f = fat_g;
      if (fiber_g !== undefined) next.fib = fiber_g;
      if (meal !== undefined) next.meal = meal;
      if (date !== undefined) next.date = resolveDate(date);
      await save({ foods: { [id]: next } });
      return dayView(await load(), next.date);
    });

  tool("delete_food", "Remove a logged food entry (use the id from get_day). Confirm with the user first unless they just asked for it.",
    { id: z.string() },
    async ({ id }) => {
      const data = await load(), x = (data.foods || {})[id];
      if (!x || x.deleted) throw new Error(`No food entry with id ${id}. Call get_day to see ids.`);
      await save({ foods: { [id]: { ...x, deleted: true, u: Date.now() } } });
      return { deleted: x.name, ...dayView(await load(), x.date) };
    });

  tool("get_week", "The Monday–Sunday week containing a date: plan, sessions done, days ticked, rest days, daily food totals, token status, and tokens earned overall.",
    { date: dateArg },
    async ({ date }) => {
      const data = await load(), d = resolveDate(date), mon = mondayOf(d), w = (data.weeks || {})[mon] || {};
      const need = needOn(data, mon), q = P.questOn(data, mon), s = w.s || [], dd = w.d || [];
      return {
        week_of: mon, plan: w.plan === "token" ? "Lock-in week" : w.plan === "drop" ? "Drop cloth (planned break week)" : "no plan yet",
        sessions_done: SESSION_NAMES.filter((_, i) => s[i]), sessions_left: SESSION_NAMES.filter((_, i) => !s[i]),
        days_needed: need, days_ticked: dd.filter(Boolean).length,
        locked_in: isLocked(w, need), run: q.name, tokens_earned: P.tokens(data, q), goal: 20,
        days: DAY_NAMES.map((n, i) => { const day = addDays(mon, i), v = dayView(data, day);
          return { day: `${n} ${day}`, ticked: !!dd[i], calories: v.total.calories, protein_g: v.total.protein_g, entries: v.foods.length, rest_day: v.rest_day, rest_note: v.rest_note }; }),
        conditioning: runsOf(w, mon), conditioning_totals: runTotals(data),
        note: w.note || undefined,
      };
    });

  tool("log_run", "Log a conditioning session: a run (kind \"run\", with minutes and/or miles) or a Rep Strive air bike workout (kind \"strive\", any length, minutes optional, no miles). Either kind takes the console's calorie readout, counted as shown (runs before Dec 13, 2026 count at 2/3: the treadmill sloped down then). Ticks the week's next open conditioning slot (or the one given). Returns the week's conditioning and challenge-wide totals.",
    { date: dateArg, kind: z.enum(["run", "strive"]).optional().describe('Default "run".'),
      // z.coerce: a client still holding an older copy of this tool's schema sends unknown fields as text ("100").
      minutes: z.coerce.number().positive().max(600).optional(), miles: z.coerce.number().positive().max(100).optional(),
      calories: z.coerce.number().positive().max(5000).optional().describe("Calories as shown on the console (Peloton or Strive), unadjusted. Counted as shown (the treadmill is level now). A workout stat, never counted against food."),
      run: z.coerce.number().int().min(1).max(3).optional().describe("Which conditioning slot of the week (1–3) to set or correct. Omit to use the next open one.") },
    async ({ date, kind = "run", minutes, miles, calories, run }) => {
      const bike = kind === "strive";
      if (bike && miles != null) throw new Error("A Strive workout has no miles. Give minutes, calories, or nothing.");
      if (!bike && minutes == null && miles == null && calories == null) throw new Error("Give minutes, miles, calories, or any of them.");
      const data = await load(), d = resolveDate(date), mon = mondayOf(d);
      const w = (data.weeks || {})[mon] || { plan: null, s: Array(7).fill(false), d: Array(7).fill(false), note: "" };
      const s = Array.from({ length: 7 }, (_, i) => !!(w.s || [])[i]), sd = Array.from({ length: 7 }, (_, i) => (w.sd || [])[i] || null);
      const rr = [0, 1, 2].map(i => (w.r || [])[i] || null);
      const i = run ? run - 1 : [0, 1, 2].find(j => !s[4 + j]);
      if (i === undefined) throw new Error("All 3 conditioning sessions this week are already ticked. Pass run (1–3) to correct one.");
      const prev = rr[i] || {};
      rr[i] = { min: minutes != null ? Math.round(minutes) : prev.min ?? null, mi: bike ? null : miles != null ? Math.round(miles * 100) / 100 : prev.mi ?? null };
      if (bike) rr[i].kind = "bike";
      const cal = calories != null ? Math.round(calories) : prev.cal ?? null; if (cal) rr[i].cal = cal;
      s[4 + i] = true; sd[4 + i] = sd[4 + i] || d;
      await save({ weeks: { [mon]: { plan: w.plan ?? null, s, d: Array.from({ length: 7 }, (_, j) => !!(w.d || [])[j]), sd, r: rr, note: w.note || "", u: Date.now() } } });
      const after = await load(), wk = after.weeks[mon];
      return { logged: `${bike ? "Strive workout" : "run"} (conditioning ${i + 1}), ${label(d)}`, conditioning_this_week: runsOf(wk, mon), conditioning_totals: runTotals(after) };
    });

  tool("mark_day_on_target", "Tick (or untick) a day as on target, the same as ringing the gong in the app. Only when the user explicitly asks.",
    { date: dateArg, on: z.boolean().optional().describe("false to untick. Default true.") },
    async ({ date, on = true }) => {
      const data = await load(), d = resolveDate(date), mon = mondayOf(d);
      const w = (data.weeks || {})[mon] || { plan: null, s: Array(7).fill(false), d: Array(7).fill(false), note: "" };
      const dd = Array.from({ length: 7 }, (_, i) => !!(w.d || [])[i]);
      dd[weekday(d)] = on;
      await save({ weeks: { [mon]: { plan: w.plan ?? null, s: Array.from({ length: 7 }, (_, i) => !!(w.s || [])[i]), d: dd, sd: w.sd || null, r: w.r || null, note: w.note || "", u: Date.now() } } });
      const after = await load();
      return { day: label(d), ticked: on, ...(() => { const wk = after.weeks[mon]; return { days_ticked_this_week: wk.d.filter(Boolean).length, days_needed: needOn(after, mon), locked_in: isLocked(wk, needOn(after, mon)) }; })() };
    });

  tool("mark_rest_day", "Mark (or lift) a complete rest day: steps only, no training. A record only: it never changes tokens, grace, the gong, or the deficit bank. Not for future days or days with a session ticked.",
    { date: dateArg, on: z.boolean().optional().describe("false to lift the mark. Default true."),
      note: z.string().max(200).optional().describe('A few words from the user, e.g. "tired and sore". Omit to keep the existing note.') },
    async ({ date, on = true, note }) => {
      const data = await load(), d = resolveDate(date);
      if (d > today()) throw new Error(`${label(d)} hasn't happened yet. Rest days are marked on the day or after.`);
      const trained = trainedOn(data, d);
      if (on && trained.length) throw new Error(`${label(d)} has a session ticked (${trained.join(", ")}), so it isn't a rest day.`);
      const prev = (data.rests || {})[d];
      await save({ rests: { [d]: { on, note: on ? note ?? prev?.note ?? "" : "", u: Date.now() } } });
      return { day: label(d), ...restView(await load(), d) };
    });

  // ---------- Lifts ----------
  const setArg = z.object({ lift: z.string().min(1).max(40).describe('e.g. "Flat bench", "Deadlift", "Dumbbell overhead press"'),
    weight: z.coerce.number().positive().max(2000).describe("Pounds. For dumbbells, the weight in one hand."), reps: z.coerce.number().int().min(1).max(100),
    per_hand: z.boolean().optional().describe("True when the weight is per hand. Known dumbbell lifts default to true.") });
  tool("log_lift", "Log one or more lifting sets. Returns each set with the PR it earned, if any, and that lift's new best. Doesn't tick a session.",
    { sets: z.array(setArg).min(1).max(40), date: dateArg, baseline: z.boolean().optional().describe("True only for starting bests the user gives you to measure from. Never a PR.") },
    async ({ sets, date, baseline = false }) => {
      const data = await load(), d = resolveDate(date), now = Date.now(), lifts = {}, known = new Set(P.lifts(data).map((r) => r.key)), fresh = new Set();
      if (d > today()) throw new Error(`${label(d)} hasn't happened yet.`);
      sets.forEach((x, i) => { const name = P.liftName(x.lift, data);
        if (!known.has(P.fold(name))) fresh.add(name);
        lifts[ITEM_ID()] = { date: d, t: now + i, lift: name, w: x.weight, reps: x.reps, hand: x.per_hand ?? !!P.inCatalog(name)?.hand, base: baseline, deleted: false, u: now }; });
      await save({ lifts });
      const recs = P.lifts(await load());
      return { logged: recs.flatMap((r) => r.sets.filter((s) => lifts[s.id]).map((s) => setView(r, s))), first_time: fresh.size ? [...fresh] : undefined,
        bests: recs.filter((r) => r.sets.some((s) => lifts[s.id])).map(recView) };
    });
  const recView = (r) => ({ lift: r.name, best: P.setText(r.best), on: r.best.date, per_hand: r.hand || undefined, heaviest: r.top,
    estimated_max: r.max ? Math.round(r.max / 5) * 5 : undefined, prs: r.prs, next_pr: P.setText({ ...r.next, hand: r.hand }) });

  tool("lift_records", "The user's best set on every lift, with PR counts. Pass lift to also get that lift's recent sets (with ids).",
    { lift: z.string().min(1).max(40).optional() },
    async ({ lift }) => {
      const data = await load(), recs = P.lifts(data);
      if (!lift) return { records: recs.map(recView) };
      const key = P.fold(P.liftName(lift, data)), r = recs.find((x) => x.key === key);
      if (!r) throw new Error(`No sets logged for "${lift}". Lifts on record: ${recs.map((x) => x.name).join(", ") || "none yet"}.`);
      return { ...recView(r), recent: r.sets.slice(-20).reverse().map((s) => ({ date: s.date, ...setView(r, s) })) };
    });

  tool("fix_lift", "Correct or remove a logged set (id from log_lift, lift_records, or get_day). Records and PRs recalculate.",
    { id: z.string(), weight: z.coerce.number().positive().max(2000).optional(), reps: z.coerce.number().int().min(1).max(100).optional(),
      per_hand: z.boolean().optional(), date: dateArg, remove: z.boolean().optional().describe("True to delete the set") },
    async ({ id, weight, reps, per_hand, date, remove }) => {
      const data = await load(), x = (data.lifts || {})[id];
      if (!x || x.deleted) throw new Error(`No set with id ${id}. Call lift_records with a lift to see ids.`);
      const d = date === undefined ? x.date : resolveDate(date);
      if (d > today()) throw new Error(`${label(d)} hasn't happened yet.`);
      await save({ lifts: { [id]: { ...x, w: weight ?? x.w, reps: reps ?? x.reps, hand: per_hand ?? x.hand, date: d, deleted: !!remove, u: Date.now() } } });
      const r = P.lifts(await load()).find((q) => q.key === P.fold(x.lift));
      return { [remove ? "removed" : "fixed"]: x.lift, now: r ? recView(r) : "no sets left" };
    });

  tool("journey", "Totals since day one across every run (fat burned, tokens, gongs, PRs, sessions, miles), and each run's own numbers.",
    {}, async () => {
      const j = P.journey(await load(), today()), lb = (x) => Math.floor(Math.max(0, x) * 10 + 1e-9) / 10;
      return { since: j.since, day: j.day, fat_burned_lb: lb(j.lb), calories_banked: Math.floor(j.cals), tokens: j.tokens, days_rung: j.rung, lift_prs: j.prs,
        strength_sessions: j.strength, conditioning_sessions: j.cardio, miles_run: j.miles,
        runs: j.quests.map((q) => ({ name: q.name, kind: P.KINDS[q.kind].label, status: { now: "current", done: "finished", next: "not started" }[q.status], start: q.start, end: q.end ?? undefined,
          calories_a_day: targetOf(q), protein_goal_g: q.protein.min, tokens: q.tokens, prs: q.prs, fat_burned_lb: q.kind === "cut" ? lb(q.lb) : undefined })),
        note: "Fat burned counts Fat Burn runs only. Today counts once its gong is rung." };
    });

  return server;
}
