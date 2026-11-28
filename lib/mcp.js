// lib/mcp.js: Claude's tools for the tracker (an MCP server). Main job: logging food conversationally.
// Owns: the tool definitions, Claude's instructions, and date handling in the user's time zone.
// Talks to: lib/store.js directly (the same storage and validation the devices' /api/data uses), so whatever
//   is logged here reaches every device on its next sync. Served by api/mcp/[secret].js.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as store from "./store.js";
import * as usda from "./usda.js";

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
- Don't run a search for every trivial item if the user is clearly rattling off a long list: one search per food
  is fine, but reuse fdc_ids you already found in this conversation.
- Dates are the user's local dates (YYYY-MM-DD). Omit date for "today". Use yesterday's date if they say they're
  logging something from last night after midnight.
- After logging, report the day's total against the target and what's left, in one short line.
- To fix a mistake, use update_food or delete_food with the entry id from get_day. Confirm before deleting
  anything the user didn't just ask you to remove.

The tracker's rules (do not change them): a week is a "Token" or "Drop cloth" week. A Token week earns one token
(about 1 lb of fat) when all 4 sessions (upper, lower, full body, cross-train) and all 3 runs are done and at
least N days are at the 1,800-calorie target. Days at target are ticked by the user as a ritual ("ringing the gong").
- Only call mark_day_on_target when the user explicitly asks (e.g. "ring the gong for today", "I hit my target
  yesterday"). Never tick a day just because the logged total is under the target.`;

const ITEM_ID = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const MEALS = store.MEALS;
const SESSION_NAMES = ["upper", "lower", "full body", "cross-train", "run 1", "run 2", "run 3"];
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function buildServer({ timeZone = "America/Los_Angeles", target = 1800 } = {}) {
  const load = () => store.readAll();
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
  const r1 = (n) => Math.round(n * 10) / 10;
  function dayView(data, date) {
    const foods = Object.entries(data.foods || {})
      .filter(([, x]) => x.date === date && !x.deleted)
      .sort((a, b) => (a[1].t || 0) - (b[1].t || 0))
      .map(([id, x]) => ({ id, name: x.name, calories: x.cal, protein_g: x.p, carbs_g: x.c, fat_g: x.f, meal: x.meal || undefined,
        source: x.src ? "USDA" : "estimate or user-given" }));
    const total = foods.reduce((t, f) => ({ calories: t.calories + (f.calories || 0), protein_g: r1(t.protein_g + (f.protein_g || 0)),
      carbs_g: r1(t.carbs_g + (f.carbs_g || 0)), fat_g: r1(t.fat_g + (f.fat_g || 0)) }), { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
    const week = (data.weeks || {})[mondayOf(date)];
    return {
      date, day: label(date), target, total, remaining: target - total.calories,
      day_ticked_on_target: !!(week && week.d && week.d[weekday(date)]),
      foods,
    };
  }
  const isLocked = (w, need) => w && w.plan === "token" && (w.s || []).filter(Boolean).length === 7 && (w.d || []).filter(Boolean).length >= need;
  function tokensEarned(data) {
    const need = data.settings?.need ?? 6, start = mondayOf(data.settings?.start ?? "2026-11-30");
    return Object.entries(data.weeks || {}).filter(([k, w]) => k >= start && isLocked(w, need)).length;
  }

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
  });

  tool("search_foods", "Search USDA FoodData Central. Returns matches with nutrition per 100 g and common portions (label + grams). kind: 'generic' for everyday foods and dishes, 'branded' for packaged/brand-name products, 'any' for both.",
    { query: z.string().min(2).max(100), kind: z.enum(["any", "generic", "branded"]).optional(), limit: z.number().int().min(1).max(10).optional() },
    async ({ query, kind = "any", limit = 6 }) => ({ results: await usda.search(query, { kind, limit }) }));

  tool("get_food", "One USDA food by fdc_id, with nutrition per 100 g and all its portions (label + grams). Use when search results didn't include the portion you need.",
    { fdc_id: z.number().int().positive() },
    async ({ fdc_id }) => usda.get(fdc_id));

  tool("get_day", "A day's food log: each entry (with id), totals vs the calorie target, and whether the day is ticked as on target.",
    { date: dateArg },
    async ({ date }) => dayView(await load(), resolveDate(date)));

  tool("log_food", "Log one or more foods to a day, one item per food. Each item is either { fdc_id, grams } (USDA numbers, preferred) or { name, calories, protein_g, carbs_g, fat_g } (user-given or estimated). Returns the updated day.",
    { items: z.array(foodItem).min(1).max(30), date: dateArg, meal: z.enum(MEALS).optional() },
    async ({ items, date, meal }) => {
      const d = resolveDate(date), now = Date.now(), foods = {};
      for (const [i, it] of items.entries()) {
        let entry;
        if (it.fdc_id !== undefined) {
          if (!it.grams) throw new Error(`Item ${i + 1}: fdc_id needs grams.`);
          const food = await usda.get(it.fdc_id), n = usda.forGrams(food, it.grams);
          entry = { name: it.name || `${food.name}${food.brand ? ` (${food.brand})` : ""}, ${Math.round(it.grams)} g`,
            cal: n.calories, p: n.protein_g, c: n.carbs_g, f: n.fat_g, src: `usda:${food.fdc_id}` };
        } else {
          if (!it.name || it.calories === undefined) throw new Error(`Item ${i + 1}: give either fdc_id + grams, or name + calories.`);
          entry = { name: it.name, cal: Math.round(it.calories), p: it.protein_g ?? null, c: it.carbs_g ?? null, f: it.fat_g ?? null, src: null };
        }
        foods[ITEM_ID()] = { date: d, t: now + i, ...entry, meal: meal ?? null, deleted: false, u: now };
      }
      await save({ foods });
      return { logged: items.length, ...dayView(await load(), d) };
    });

  tool("update_food", "Change a logged food entry (use the id from get_day). Only the fields given are changed.",
    { id: z.string(), name: z.string().min(1).max(120).optional(), calories: num(10000).optional(), protein_g: num(1000).optional(),
      carbs_g: num(1000).optional(), fat_g: num(1000).optional(), meal: z.enum(MEALS).optional(), date: dateArg },
    async ({ id, name, calories, protein_g, carbs_g, fat_g, meal, date }) => {
      const data = await load(), x = (data.foods || {})[id];
      if (!x || x.deleted) throw new Error(`No food entry with id ${id}. Call get_day to see ids.`);
      const next = { ...x, u: Date.now() };
      if (name !== undefined) next.name = name;
      if (calories !== undefined) next.cal = Math.round(calories);
      if (protein_g !== undefined) next.p = protein_g;
      if (carbs_g !== undefined) next.c = carbs_g;
      if (fat_g !== undefined) next.f = fat_g;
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

  tool("get_week", "The Monday–Sunday week containing a date: plan, sessions done, days ticked, daily food totals, token status, and tokens earned overall.",
    { date: dateArg },
    async ({ date }) => {
      const data = await load(), d = resolveDate(date), mon = mondayOf(d), w = (data.weeks || {})[mon] || {};
      const need = data.settings?.need ?? 6, s = w.s || [], dd = w.d || [];
      return {
        week_of: mon, plan: w.plan === "token" ? "Token week" : w.plan === "drop" ? "Drop cloth" : "no plan yet",
        sessions_done: SESSION_NAMES.filter((_, i) => s[i]), sessions_left: SESSION_NAMES.filter((_, i) => !s[i]),
        days_needed: need, days_ticked: dd.filter(Boolean).length,
        locked_in: isLocked(w, need), tokens_earned: tokensEarned(data), goal: 20,
        days: DAY_NAMES.map((n, i) => { const day = addDays(mon, i), v = dayView(data, day);
          return { day: `${n} ${day}`, ticked: !!dd[i], calories: v.total.calories, protein_g: v.total.protein_g, entries: v.foods.length }; }),
        note: w.note || undefined,
      };
    });

  tool("mark_day_on_target", "Tick (or untick) a day as on target, the same as ringing the gong in the app. Only when the user explicitly asks.",
    { date: dateArg, on: z.boolean().optional().describe("false to untick. Default true.") },
    async ({ date, on = true }) => {
      const data = await load(), d = resolveDate(date), mon = mondayOf(d);
      const w = (data.weeks || {})[mon] || { plan: null, s: Array(7).fill(false), d: Array(7).fill(false), note: "" };
      const dd = Array.from({ length: 7 }, (_, i) => !!(w.d || [])[i]);
      dd[weekday(d)] = on;
      await save({ weeks: { [mon]: { plan: w.plan ?? null, s: Array.from({ length: 7 }, (_, i) => !!(w.s || [])[i]), d: dd, note: w.note || "", u: Date.now() } } });
      const after = await load();
      return { day: label(d), ticked: on, ...(() => { const wk = after.weeks[mon]; return { days_ticked_this_week: wk.d.filter(Boolean).length, days_needed: after.settings?.need ?? 6, locked_in: isLocked(wk, after.settings?.need ?? 6) }; })() };
    });

  return server;
}
