# Architecture

20 Locked-In Weeks is a single-user tracker. The page is plain files with no build step. A few Vercel Functions sit behind it:

- `index.html`: the tracker page.
- `sync.js`: optional sync in the browser.
- `gong.js`: the "ring the gong" celebration when you log a day at 1,800.
- `urge.js`: the 5-minute urge-surfing tool (`#urge`) and the "Waves surfed" log.
- `about.js`: the "How I built this" page (`#about`), with a short and a technical version.
- `progress.js`: the maths shared by the page and Claude: runs, the deficit bank, the token rule, PRs, and all-time totals.
- `lifts.js`: the Lifts card (records, add a set, PR moments).
- `journey.js`: the Your journey card (totals since day one, every run, starting a new one).
- `api/data.js`: the sync endpoint your devices use (passphrase-protected).
- `api/mcp/[secret].js`: Claude's connector endpoint (MCP), mainly for logging food conversationally.
- `lib/store.js`: the one place that reads and writes Upstash Redis, shared by both endpoints.
- `lib/mcp.js`: Claude's tools and instructions.
- `lib/usda.js`: food lookups in USDA FoodData Central.

`package.json` exists only for the MCP endpoint's two packages. The page itself loads no npm code.

Data always lives in the browser's localStorage. When a device is connected with the sync passphrase, it's also kept in step with every other connected device.

## 1. Stack & Trade-offs

| Piece | Choice | Why this over the obvious alternative |
|---|---|---|
| UI | Plain HTML, CSS and vanilla JavaScript in `index.html` | The app is one screen. A framework would add a build step and dependencies just to redraw a handful of elements. The cost is that `render()` rebuilds the page's dynamic HTML on every click. That's instant at this size. |
| State | One plain object `S`, saved as JSON | The whole dataset is a few KB. A state library solves problems this app doesn't have. |
| Local storage | `localStorage` | Zero setup, works offline, and keeps the tracker fully usable without sync. It's always the copy the screen reads from. |
| Sync server | `api/data.js` (a Vercel Function, ES module) on top of `lib/store.js` | The only server code needed is "check the passphrase, read or write the data". A database-plus-auth service like Supabase was considered and dropped: one user doesn't need accounts or sign-in emails. |
| Sync storage | Upstash Redis via the Vercel Marketplace, called over its REST API with plain `fetch` | A tiny key–value store fits one user's data, a hash of weeks plus a settings string. It's set up inside Vercel, which also adds its connection details as environment variables. **Swap cost:** only `redis()` and the commands in `lib/store.js` change. The browser side doesn't know what storage is behind `/api/data`. |
| Access control | One passphrase in the `SYNC_PASSPHRASE` environment variable, sent by the browser on every request, plus an optional read-only `SYNC_VIEW_PASSPHRASE` (for a coach) | Simplest lock for a single user: no accounts, no email. Anyone with the main passphrase has full access, so make it long. The view passphrase can load but never save, and it never receives urge-session notes. |
| Celebration | `gong.js`: Web Audio API for a synthesized gong, plus a CSS-animated overlay | The browser can make the sound itself, so there are no audio files or packages. A recorded gong sample would sound more real, but it adds a file to load, and sound loaded on demand can lag on phones. **Swap cost:** none. Anything that provides `window.ringGong({title, detail})` can replace it. |
| Urge surfing | `urge.js`: plain JS screens drawn into one full-screen overlay, opened by the `#urge` address | It's a linear 5-minute flow, so a `screen` variable and one `html()` switch is all the routing it needs, and there's no router library. Using `#urge` (not a separate page) means it shares `S`, sync and the gong, and the link can be saved to your home screen. **Swap cost:** low. Its data is plain objects in `S.urges`. |
| Claude connector (MCP) | `api/mcp/[secret].js` + `lib/mcp.js`, using `@modelcontextprotocol/sdk` and `zod` (the same pair as `ynab-mcp`) | It lets Claude log food and check days and weeks from any device. It lives in this repo and calls `lib/store.js` directly, so it uses the same validation and newest-edit-wins rules as your devices and needs **no copy of the sync passphrase**. A separate project calling `/api/data` was tried and dropped: one more repo, and one more copy of the passphrase. The cost is a `package.json` and an install step on deploy. The URL secret (`MCP_SECRET`) is the connector's only key. |
| Food numbers | USDA FoodData Central via `lib/usda.js` (free api.data.gov key, plain `fetch`) | Real calories and macros per 100 g, plus portions ("1 egg" = 55 g), for everyday foods and branded products, with no IP restrictions. **Skipped:** FatSecret, whose free tier only allows whitelisted fixed IPs, which Vercel can't provide. You've applied for its Premier Free tier, which allows IP ranges. Claude estimating everything was the other fallback, and it's still what happens when there's no match or no key. **Swap cost:** `lib/usda.js` only. Its output shape (`per_100g`, `portions`) is what `lib/mcp.js` uses. |
| Hosting | Vercel project `locked-in-20-lfg` (serves locked-in-20.vercel.app): framework "Other", no build command, default install (for the MCP packages), output `.` | Static files plus the `api/` functions. Pushes to `main` deploy to production, and other branches get preview URLs. |

## 2. End-to-End Data Flow

**Data shape** (`S`, saved under localStorage key `locked-in-20-v1`):

```js
{
  need: 6, start: "2026-11-30", u: 1764500000000,   // u = last edit time (ms), used for sync
  maint: 2300, goal: 70000,                          // deficit bank: maintenance kcal/day, total deficit goal
  baseDate: "2026-11-27", baseLeft: 69500,           // …and the starting point: kcal still to burn as of the END of baseDate
  runMin: 30,                                        // planned run length in minutes (default 20)
  weeks: {
    "2026-11-30": {                                  // that week's Monday, local time
      plan: "token" | "drop" | null,                  // shown as "Lock-in week" / "Drop cloth"
      s: [7 booleans],   // 0 Upper, 1 Lower, 2 Full body, 3 Cross-train, 4–6 Conditioning 1–3 ("runs" in older code)
      d: [7 booleans],   // Mon … Sun at 1,800 calories
      sd: [7 dates|null], // the day each session was ticked
      r: [3 × { min, mi, kind?, cal? } | null], // Conditioning 1–3: kind "bike" = a Rep Strive air bike workout (any length,
                                            // minutes only, no miles); no kind = a run (minutes and miles, either may
                                            // be blank). cal = the console's calorie readout, stored raw, either kind;
                                            // runs before TREAD_LEVEL_FROM (2026-12-13) count at RUN_CAL_FACTOR (2/3):
                                            // the garage treadmill sloped down and the Peloton overstated. It's level
                                            // now, so later runs count as shown. Workout stat only: never food, never in
                                            // the deficit bank.
      note: "", u: 1764500000000
    }
  },
  urges: {                                           // urge-surfing sessions, keyed by a random id
    "mih3k2x1a9f": {
      t: 1764392400000,                              // when it started (ms)
      strength: 8, after: 3,                         // 1–10 at the start and at the check-in
      trigger: "habit" | "feeling" | "now" | "unsure" | "hungry",
      feeling: "Bored",                              // only for trigger "feeling"
      note: "", choice: "pass" | "planned" | "bed" | "eat",
      surfed: true,                                  // stayed for the full 5 minutes
      u: 1764392700000
    }
  },
  foods: {                                           // food entries, keyed by a random id
    "k3j9a0bq1x2y": {
      date: "2026-11-28", t: 1764350000000,         // the day it counts toward, and when it was logged
      name: "2 large eggs, scrambled", cal: 180, p: 12, c: 1, f: 14,   // p/c/f in grams, or null
      meal: "breakfast" | "lunch" | "dinner" | "snack" | null,
      fib: 1,                                        // fiber in grams, or null
      src: "usda:172187" | "saved:<id>" | null,      // where the numbers came from
      deleted: false,                                // true = removed (kept so the deletion syncs)
      u: 1764350000000
    }
  },
  saved: {                                           // saved foods (regulars), nutrition for ONE serving
    "a1b2c3d4e5f6": { name: "Kodiak pancakes", serving: "1 pancake (35 g)", grams: 35,
                      cal: 47, p: 3, c: 7, f: 1, fib: 1, deleted: false, u: 1764350000000 },
    "f6e5d4c3b2a1": { name: "Normal egg breakfast", serving: "1 meal",   // a saved MEAL: several items
                      items: [{ name: "3 large eggs, scrambled", cal: 234, p: 18, c: 2, f: 16, fib: null }, …],
                      cal: 349, p: 23, …, deleted: false, u: … }       // totals = sums of the items
  },
  rests: {                                           // complete rest days (steps only), keyed by date
    "2026-12-14": { on: true, note: "tired and sore", u: 1765769700000 }   // on: false = the mark was lifted (kept so it syncs)
  }
}
```

**Runs and lifts** (both synced collections, like `foods`):

```js
  lifts: { "<id>": { date, t, lift: "Flat bench", w: 135, reps: 9, hand: false, base: false, deleted, u } },  // base = a starting best
  quests: { "<id>": { kind: "cut" | "build", name: "Fat Burn NG+", start: "<a Monday>", target, maint, pmin, goal, need, deleted, u } }
```

"Quest" is the code's word for a run of the challenge, because "run" already means a jog. Run 1 is the settings string, unchanged. A run lasts until the next one starts, so every date belongs to exactly one, and nothing is copied when a run starts or ends. Removing one gives its days back to the run before it. In `index.html`, `CQ` / `TARGET` / `PROTEIN` are the run in play, and `withQuest(date, fn)` judges an older day or week by its own run's rules.

**PRs are never stored.** `progress.lifts()` works them out from the sets in date order, so fixing or deleting a set fixes the records. Heaviest weight and best estimated max (Epley, up to 12 reps) ring the gong. A rep PR gets a small flash. Baselines and a lift's first set are never PRs. All-time fat burned adds up Fat Burn runs only.

**On the server (Redis):**
- Hash `weeks`: each field is a week key, and its value is that week as JSON, including `u`.
- Hash `urges`: each field is a session id, and its value is that session as JSON, including `u`.
- Hash `foods`: each field is an entry id, and its value is that entry as JSON, including `u` and `deleted`.
- Hash `saved`: each field is a saved-food id, and its value is that food's per-serving nutrition as JSON.
- Hash `tally`: private tallies. Each field is an entry id with `{date, k: "a" | "b", t, deleted, u}`; the field `names` holds the two labels `{a, b, u}`.
- Hash `rests`: rest days. Each field is a date, and its value is `{on, note, u}`.
- String `settings`: `{need, start, maint, goal, baseDate, baseLeft, u}`.

**Other localStorage keys:**
- `locked-in-20-pending`: what changed here and hasn't reached the server yet. It holds week keys, `"urge:<id>"`, `"food:<id>"`, `"saved:<id>"`, `"settings"`, or `"*"`, meaning "replace the synced copy with this device". It's written by `index.html`, so offline edits are remembered even if `sync.js` never loads.
- `locked-in-20-pass`: the passphrase, saved after the server accepts it.
- `locked-in-20-linked`: `"1"` once this device has been reconciled with the synced copy.

**One tap, start to finish** (tapping "Session 2" under Conditioning on a connected phone):
1. The shared click listener on `<main>` finds the chip and flips `w.s[5]` for the open week, `cur`.
2. `changed(cur)` stamps the week's `u` with the current time, calls `save()` to write `S` to localStorage, adds `cur` to the pending list, and calls `app.onChange()`.
3. `render()` recounts tokens (`tokenMap()` → `locked()`) and redraws the page. That's instant and doesn't wait for the network.
4. In `sync.js`, `app.onChange` waits for a 1.2-second pause in edits, then runs `sync()`:
   - `GET /api/data` fetches everything.
   - `merge()` brings in server changes. For a week changed on both sides, the newer `u` wins. Weeks gone from the server (after a restore on another device) are dropped here, unless they have local edits.
   - `push()` sends `POST /api/data` with the pending weeks and settings, then clears only the keys that weren't edited again while the request was in flight.
5. In `api/data.js`, the function checks the passphrase, cleans every incoming week, and writes only the weeks at least as new as what's stored (`HMGET` → compare `u` → `HSET`).
6. The sync panel shows "Synced at …", "Changes waiting to sync" or the error.

Sync also runs on page load, when the app comes back into view, when the device comes back online, and when you tap **Sync now**.

**First connect on a device** (`sync()`, when `locked-in-20-linked` isn't set):

| This device | Synced copy | Result |
|---|---|---|
| Anything | Empty | Upload this device's data |
| Only defaults | Has data | Take the synced data |
| Has your data | Has data | Ask: "Use the synced data" or "Replace the synced data with this device" |

**Ringing the gong** (the Yesterday / Today buttons in the red header): `logDay(date)` finds that date's week and weekday, ticks the day in `d` if it isn't already, calls `changed()` (so it saves and syncs like any edit), opens that week, then calls `celebrate()`. `celebrate()` writes the message (progress toward `S.need`, a newly locked token, or a note that the day is before your first week) and calls `window.ringGong()` in `gong.js`, which plays the sound, vibrates on Android and shows the overlay. Ticking a day chip on also calls `celebrate()`. Un-ticking never rings. A day before the first week is still saved, but doesn't count until First week is moved earlier in Settings.

**Reading "How I built this":** the **How I built this →** link under the title sets the address to `#about`. `about.js` sees the `hashchange` and opens its full-screen page. It reads no tracker data, so it works the same in the coach view. The toggle swaps between `SHORT` and `TECH` and remembers the choice in localStorage (`locked-in-20-about`). × or Escape clears the address and closes it.

**Surfing an urge:**
1. The **Riding an urge?** button in the header sets the address to `#urge`; a saved `…/#urge` link does the same.
2. `urge.js` sees the `hashchange` and opens its full-screen overlay at the welcome screen.
3. **Start** creates a session in `S.urges` and calls `app.changed('urge:<id>')`, so it saves and syncs like any edit. It also starts the 5-minute timer, which is worked out from the start time, so it stays right if the phone sleeps.
4. Each step updates the same session: strength, trigger (habit, feeling, now or never, not sure, hungry), an optional note, the coaching screen for that trigger, the check-in strength and the choice.
5. When the timer runs out while the tool is open, or after you've made a choice, the session gets `surfed: true` and `ringGong({title: 'WAVE SURFED', quiet})` rings, quietly between 9pm and 6am.
6. Closing before making a choice pauses the timer, so a wave you walked away from doesn't ring. Reopening within the 5 minutes resumes it; otherwise you get a fresh start.
7. `render()` calls `window.renderUrgeLog(S)`, which draws the **Waves surfed** card: totals, the most common trigger, and the last 10 sessions.

**Logging food through Claude** ("had 2 scrambled eggs"):
1. Claude calls `search_foods` (`lib/usda.js` → USDA) and picks the closest match, for example "Egg, whole, cooked, scrambled", fdc_id 172187, 149 kcal per 100 g, "1 large = 61 g".
2. It calls `log_food({ items: [{ fdc_id: 172187, grams: 122 }], meal: "breakfast" })` on `api/mcp/<secret>`.
3. `lib/mcp.js` fetches that food (cached per warm instance) and has `forGrams()` work out 182 kcal and the macros, so Claude doesn't do the math. It saves the entry with `src: "usda:172187"` through `lib/store.js`, which validates it with `cleanFood()` into the `foods` hash.
4. If there's no good match or no `USDA_API_KEY`, Claude logs `{ name, calories, … }` itself and says it's an estimate.

**Saved foods** ("14 Kodiak pancakes for breakfast"): Claude checks `list_saved_foods`, then calls `log_food({ items: [{ saved: "Kodiak pancakes", servings: 14 }] })`. The server multiplies the saved per-serving numbers (14 × 47 = 658 cal, 14 g fiber), names the entry "Kodiak pancakes × 14, 490 g total" and sets `src: "saved:<id>"`. It also stores one serving as the entry's `b` and the count as `q` (14), so in the app's editor the Servings box reads 14 and − / + change it one pancake at a time. The Add food form does the same. `save_food` creates a saved food, or updates it if the name already exists. Updating it never changes entries that were already logged. **Saved meals** ("my normal egg breakfast"): a saved food with `items`. `save_meal` creates one by copying a meal you already logged (`from_day: { date, meal }`), or from a list of items, which can include saved foods. Logging it (`{ saved, servings }`) adds **one entry per item**, scaled by servings, so the Food log still shows each part. Claude's instructions tell it to match regulars by meaning ("the usual", "normal egg breakfast"), log them without asking you to re-list the parts, and offer in one line to save anything you clearly eat often.

**History:** `food_history({ from, to, meal, query })` lists past entries by day, newest first, up to 93 days at a time (default: the last 14). It answers "what did I have for lunch Tuesday?" and "when did I last have salmon?".

**Copy for coach** (Food log card, also in the coach view): **Copy day** puts `summaryDay(foodDay)` on the clipboard, written as a chat update: the date and 🔔 if the gong was rung, calories against budget with protein against its goal, the workouts ticked that day, the week so far (sessions and days at 1,800), the foods grouped by meal, the day's deficit, and fat burned as an object. Workouts come from `sd` on each week: the date each session was ticked (set when you tick it in its own week; older ticks have no date, so they show in the week line only). `cleanWeek()` in `lib/store.js` keeps `sd` through sync. **Copy week** runs `summaryWeek()` for the Monday–Sunday around it: plan, sessions done, days ticked, each day's total with its foods indented, the average on logged days, and the bank. It's plain text for pasting into a text or the ERF chat. If the browser blocks the clipboard, `copyText()` shows the text in a selected box to copy by hand.

**Add food form** (Food log card, hidden in the coach view): it adds to the day the card is showing. "A saved food or meal" (pick, × servings, live preview) does the same maths as `log_food`, meals expanding into their items. "Or your own numbers" takes a name and calories (required) plus optional protein, carbs, fat and fiber. The meal is pre-picked from the time of day. Entries sync like any edit, and the Deficit bank updates at once. Saved foods themselves are created through Claude; the app only uses them.

**Changing an amount** (Food log card, hidden in the coach view): tapping an entry opens its editor under it (`openFood`, `editorHtml()`). **Servings** has − / + buttons and a box; **Grams** shows when the weight is known; **Had another** adds a copy of the entry. Every change goes through `setAmount()`. The first time an entry is resized, it keeps `b`, its numbers as first logged ("1 serving"), and `q`, how many servings it is now. Name, calories and macros are always `b × q`, so changing it several times never drifts, and setting servings back to 1 restores the original. Grams come from `b.g`, or `gramsIn()` reads them from the weight at the end of the name ("…, 58 g", "(2 cookies, 16 g)"), so older entries work too. Claude's `update_food` drops `b` and `q` when it changes the name or numbers, so the next resize starts from Claude's values. Its `servings` argument does the same as the Servings box (`scaled()` in `lib/mcp.js` matches the one in `index.html`; keep the two the same). `cleanFood()` keeps both fields through sync.

Devices pull new entries on their next sync. Devices pull it on their next sync. `sync.js` treats `foods` and `urges` the same way, through its `ITEMS` table. `renderFood()` in `index.html` draws the Food log card for `foodDay` (today by default; ‹ › change it): the entries that aren't deleted, the total against `TARGET` (1,800), the macros, and a delete button. Deleting sets `deleted: true` and syncs it. Food never ticks a day on its own: days are still ticked by the gong, or by Claude's `mark_day_on_target` when you ask.

**Restore from backup** checks and cleans every week, stamps them all as the newest edits, and sets pending to `"*"`. The next sync sends `replace: true`, which swaps the whole synced copy in one Redis transaction.

**Read-only (coach) connection:** connecting with `SYNC_VIEW_PASSPHRASE` makes `GET` return `role: "viewer"`, with urge notes blanked. `sync()` then always replaces local data with the server copy, never pushes, and calls `app.setReadOnly(true)`. In read-only mode, `index.html` shows the coach banner, hides the gong buttons, the urge button and restore, and disables the chips, plan buttons, settings and note. Its handlers also refuse to make changes, and `urge.js` won't open `#urge`. The mode is remembered in localStorage (`locked-in-20-viewer`), so it applies right away on the next visit. The server refuses any `POST` from the view passphrase with 403 regardless. **Disconnect this device** on a viewer browser wipes your data from it and unlocks it. If the view passphrase is revoked or changed, the next sync does the same.

**Fat burned milestones** (`milestones.js`, shown inside the Deficit bank card): lb of fat burned to one decimal, as an object you can picture (`LADDER`: a stick of butter at 0.25 lb up to a watermelon at 20 lb; 1 lb of fat ≈ 504 mL). It shows the latest object, a bar to the next one, a butter counter (one stick per 875 kcal, with a small pulse when one is added), and a trophy shelf of all 11 objects with the date each was reached. Only locked-in days count (`lockedBank()`): past days as they are, and today only once its gong is rung, so a morning with little eaten can't unlock anything early. The pound gong uses the same total, and a reveal or pound recorded too early is forgotten so it plays again when real. Unlock dates are computed from the log, not stored: the highest running total so far decides them, so a surplus day never takes one back. A new object gets a full-screen reveal with confetti, on the next open or right after the gong closes (`ringGong({ onClose })`), once per object per device (`locked-in-20-ms-seen`). Reveals wait while the current week is a Drop cloth week. `lib/mcp.js` has the same ladder and adds `fat_burned` to `get_day` / `log_food`, with `reached_this_day` so Claude can celebrate right after logging; keep the two ladders the same.

**Celebrations wait for fresh data** (`index.html`: `dataFresh`, `checkReveal`, `setSyncState`): on a connected device the page first draws from this browser's saved copy, which can be days old (a day rung halfway through its food then looks like a huge deficit). So milestone reveals, and lowering the per-device "seen" markers, wait until sync reports `ok` (or `off`). Switching back to the app re-syncs first. A device that isn't connected uses its own data at once. While sync keeps failing (offline), reveals hold until it succeeds.

**The gong's numbers** (`celebrate()` in `index.html`): when the day rung has food logged, the overlay adds that day's fat gone (deficit ÷ 3,500) and share of the goal, protein against `PROTEIN` (at least 135 g, aiming for 150; it never decides the win), and "Kitchen's closed" for today. **Pound gong:** when the bank's total burned has crossed another whole 3,500 calories since this device last celebrated one (`locked-in-20-lb-seen` in localStorage), that gong becomes "POUND #N: GONE!". It's per device, so phone and laptop each celebrate it once. The Food log's macro line shows protein against the 150 g aim, and Claude's instructions mention it briefly after logging.

**Deficit bank** (the first card): `deficitBank()` in `index.html` starts from `baseLeft` as of the end of `baseDate`. For each later day up to today that has food logged, it subtracts `maint − calories eaten`. Today counts live, so logging food shrinks today's deficit. Days with nothing logged count for nothing, so the bank never assumes a day of zero eating. A day over maintenance adds the difference back. `renderBank()` shows calories left, lb to go (÷ 3,500), % done, a progress bar, today's line, and the last 7 days as bars (green deficit, red surplus, grey not logged). Settings has Maintenance, Deficit goal, and the starting point. Blank falls back to `DEF` (2,300 / 70,000 / Nov 27 / 69,500). Claude's `get_day` returns the same numbers as `deficit_bank`, computed by `deficitBank()` in `lib/mcp.js`, which uses the same rules.

**Sync status on the page:** every time `sync.js` updates its panel (`showStatus()`), it also calls `app.setSyncState({kind, text})`. `index.html` (`renderSync()`) shows a quiet "✓ Synced 2:18 PM" / "Syncing…" / "Changes waiting to sync" line under the token count when all is well. When the device isn't syncing, it shows a dark banner at the top with a button that jumps to the Sync panel. That covers: not connected (`off`), waiting for you to choose which copy wins (`asking`), a failed sync or changed passphrase (`problem`), and `sync.js` failing to load (`unavailable`). × hides the banner until the next visit. The coach's read-only view never shows it.

**Headline line** (`#sub` under the token count): `🔥 <cal> cal banked · <lb> lb of fat gone · <n> tokens`. Calories banked are the goal minus what's left, counted the same conservative way as the fat figure (`lockedBank()`: today joins only once its gong is rung), so the two numbers always agree.

**Private tallies:** pressing and holding the headline line for 0.7 s opens two plain counters, A and B, whose labels you type yourself (stored in `S.tally.names`, so the code holds no labels). +1 adds a dated entry for today; −1 marks the latest one deleted. Each shows the season total and this week against last week. They sync between your own devices like urge sessions (`tally:<id>` pending keys), but the read-only key gets an empty `tally` (`readAll()` in `lib/store.js`), Claude's tools drop it on load (`lib/mcp.js`), and no summary or coach copy mentions them. The page has no button or hint pointing to them, and the coach view can't open them.

**Not connected or offline:** steps 1–3 work the same, and pending keeps growing until the next successful sync. If `sync.js` can't load, the panel says so and the tracker keeps working.

## 3. The Load-Bearing Files

| File | Owns |
|---|---|
| `index.html`: `locked()` | **The rule.** It's a Lock-in week (`plan: "token"` in the data), all 7 items in `s` are checked, and `d` has at least `S.need` days. |
| `index.html`: `fresh` / `load` / `save` / `changed` / pending helpers / `app` | Local data: default data, localStorage, recording edits, and the only connection to `sync.js`. |
| `index.html`: `render()` and the event listeners | Everything you see, and every way you can change `S`. |
| `index.html`: `logDay()` / `celebrate()` | What the gong buttons and day chips log, and what the celebration says. |
| `recap.js` + `index.html`: `weekRecap()` | The week recap: press and hold an earned token in the wallet, or any row of the Week log, to see that week. `weekRecap()` gathers the numbers, `recap.js` draws the sheet. |
| `rest.js` | The Rest row in the week card: the brushstroke ring, the three-second hold, and the line under it. |
| `urge.js` | The urge-surfing flow and its coaching text, the timer, writing `S.urges`, and the Waves surfed card. |
| `index.html`: `renderFood()` / `dayFoods()` | The Food log card. |
| `sync.js` | The sync panel, the saved passphrase, and `sync()` → `merge()` / `push()`. The only browser code that talks to the server. |
| `api/data.js` | The devices' sync endpoint: passphrase and read-only-key checks, then `lib/store.js`. |
| `lib/store.js` | All Redis access, the shape of every stored item (`clean*`), and newest-edit-wins on write. |
| `lib/mcp.js` + `api/mcp/[secret].js` | Claude's nineteen tools (food log, saved foods and meals, history, USDA, day/week, gong, rest days) and instructions, plus the URL-secret check. |
| `lib/usda.js` | USDA search and detail calls, nutrients per 100 g, portions, `forGrams()`. |

## 4. Where to Touch What

| I want to… | Open |
|---|---|
| Change colors, fonts or spacing | `index.html`: the CSS variables in `:root` |
| Move sections or change the mobile layout | `index.html`: the HTML in `<body>` and the `@media(max-width:600px)` rule |
| Change the plan names or their ⓘ explanations | `index.html`: the `#pToken` / `#pDrop` button labels and `title`s, and the `#planInfo` text. The stored values stay `"token"` / `"drop"`. Also the plan labels in `summaryWeek()` and in `get_week` / `INSTRUCTIONS` in `lib/mcp.js`. |
| Change what earns a token | `index.html`: `locked()` |
| Add or rename a session type | `index.html`: `LIFTS`, `liftsDone()` / `runsDone()` / `RUNS_NEED` used by `locked()` (and `isLocked()` in `lib/mcp.js`), the run chips in `render()`. Also `seven()` in `sync.js` and `api/data.js`. Old data is stored by position, so plan a migration. |
| Change the default Drop cloth weeks or default N | `index.html`: `fresh()`, and `fromServer()` in `sync.js` |
| Change the "not syncing" banner or the header sync line | `index.html`: `SB` (banner text per state), `renderSync()`, the `.sb` / `.syncline` CSS. `sync.js`: the `report(...)` calls in `showStatus()` decide the state. |
| Change the sync panel's wording or buttons | Markup is in `index.html` (`.sync` section). Behaviour is in `sync.js`: `showStatus()` and the handlers. |
| Change how conflicts are settled | `sync.js`: `merge()` and the first-connect branch in `sync()`, plus the `newer` filter in `write()` in `lib/store.js` |
| Change what the coach view hides or locks | `index.html`: the `[data-readonly]` CSS rule, the disable loop at the end of `render()`, and `setReadOnly()` |
| Give someone read-only access, or revoke it | Vercel → Settings → Environment Variables → `SYNC_VIEW_PASSPHRASE`: add or change it, or delete it to revoke, then redeploy. What a viewer sees is controlled by the `who === 'viewer'` lines in `api/data.js`. |
| Change the passphrase | Vercel → project → Settings → Environment Variables → `SYNC_PASSPHRASE`, then redeploy. Each device will ask for the new one. |
| Move storage somewhere else | `api/data.js`: `redis()` and the GET/POST branches. Keep the same JSON in and out, and nothing else changes. |
| Change rest days | `rest.js`: the ring (`STROKES`), the hold length (`HOLD`), the wording and the CSS. `index.html`: `trainedOn()` / `isRest()` (a session ticked on that date hides the mark) and `setRest()`; keep the same rule in `lib/mcp.js`. Rest is a record only: no token, grace, streak or bank code reads `S.rests`. It's its own collection, not a week field, because week fields are copied by name in several places and one miss would erase it. |
| Add a lift, change which show an estimated max, or change what counts as a PR | `progress.js`: `CATALOG`, `ALIAS`, `lifts()` |
| Change what a new run starts with | `progress.js`: `KINDS`; the form is in `journey.js` |
| Change the gong sound, animation or overlay look | `gong.js`: `playGong()` for the sound (`base` sets the pitch, `partials` the tone), and `CSS` / `SVG` for the visuals |
| Change the in-progress token (segmented rings) | `index.html`: `progressNow()` decides when it shows (this week is a Lock-in week, not locked yet), `ringsSvg()` draws it (outer ring = days at 1,800, `S.need` ticks; inner ring = the 6 sessions that count: 4 lifts + 2 runs, via `counted()`), and the `.tok.prog`, `.rb` / `.rd` / `.rs` CSS. |
| Change the token recap (press and hold an earned token) | `index.html`: `weekRecap()` (the numbers and the "How you crushed it" highlights), `earnedDay()` (the day the rule was first met, from the session tick dates `sd` and the gong days; unknown for older weeks without `sd`), and `holdToOpen()` under "Token recaps", used by the wallet and the Week log (550 ms hold, cancelled by a 10 px move; Enter or Space on a focused token; `heldAt` stops a row's tap from also opening the week). `recap.js`: `heading()` picks the top of the sheet for weeks that aren't tokens (Drop cloth with 5+ days at 1,800 is "Still in the game."). Earned tokens carry `data-k` (their week's Monday) from `render()`. `recap.js`: the sheet's markup, `CSS`, and the rotating headlines in `HEADS`. Read-only: it never changes `S`. |
| Change what tapping a trophy on the shelf does | `milestones.js`: `replay()` (re-shows a reached object's reveal on the confetti overlay with the date it was reached; never changes `SEEN`, so it can't affect real reveals) and the shelf `<li>` markup in `html()`, which gives reached items `data-lb`. |
| Change the "days rung" counter or the streak | `index.html`: in `render()`, `rung` counts every ticked day in `S.weeks`, including weeks before First week. `streak` counts consecutive ticked days back from today, starting from yesterday if today isn't ticked yet, since today isn't over. The pills are `#gongCount` and `#streak` in `.gstats`. |
| Change Conditioning (run or Strive) | `index.html`: the chip labels in `render()` (`🏃 Run` / `🚲 Strive` / `Session n`), the `.rk` Run/Strive switch in each `#runLog` row and its click handler (switching to Strive drops miles, and drops minutes still equal to the run-length default), `isBike()`, `condName()` / `sessWord()` for summaries, `runTotals()` (runs and Strive counted separately; miles are runs only, shown in `#runMiles`/`#runMins`, with Strive workouts and their total calories as `#bikeStat`, and all exercise calories (runs counted, Strive as shown) as `#exCal`, informational only). Every row has a `cal` input for the console readout; a run row also shows what it counts at. `RUN_CAL_FACTOR`, `TREAD_LEVEL_FROM`, `runDate()`, and `calCounted(x, date)` live in both `index.html` and `lib/mcp.js`; change them together. Runs dated before `TREAD_LEVEL_FROM` (the day the garage treadmill was leveled) count at 2/3; later runs count as shown. A run's date is its slot's tick date (`sd[4+i]`), or the week's Monday when none was recorded. Storage: `cleanRuns()` in `lib/store.js` keeps `kind: "bike"` even with no minutes, and keeps `cal` (≤ 5,000, raw readout) on either kind. Claude: `log_run` takes `kind: "run" | "strive"` and `calories` (the raw console readout for either kind; re-call with `run` to add them to a logged slot), and `runsOf()` / `runTotals()` in `lib/mcp.js` report `conditioning` and `conditioning_totals`. The Lock-in rule is unchanged: 2 of the 3 slots count, whatever kind. |
| Change the run totals (miles and minutes run) | `index.html`: `runTotals()` sums every ticked run from First week on. They show as the `#runMiles` and `#runMins` pills in `#runStats` in the header (hidden until a run is ticked) and as the "Challenge so far" line (`#runTot`) under the week's runs. `runTotals()` in `lib/mcp.js` gives Claude the same numbers; keep the two the same. |
| Change what the celebration says or when it rings | `index.html`: `celebrate()`, `logDay()` and the day-chip branch of the `<main>` click listener |
| Change urge-surfing wording, triggers, feelings or tips | `urge.js`: `TRIGGERS`, `FEELINGS`, `COACHING` and `CHOICES` at the top. A new trigger or choice also needs its name added to `cleanUrge()` in `api/data.js` and to the restore cleanup in `index.html`. |
| Change the "How I built this" page | `about.js`: the `SHORT` and `TECH` strings (plain HTML), `flow()` for the boxes-and-arrows diagrams, `CSS` for the look. The header link is `.aboutl` in `index.html`. |
| Change the urge timer length or night hours | `urge.js`: `SECONDS` and `isNight()` |
| Change the Waves surfed card | `urge.js`: `renderLog()`, plus the `#waves` section in `index.html` |
| Change the deficit bank's maths, defaults or look | `index.html`: `DEF`, `deficitBank()`, `renderBank()`, the `.bank-*` CSS. Keep `deficitBank()` in `lib/mcp.js` matching. |
| Change the Food log card or the daily target shown | `index.html`: `renderFood()`, `TARGET`, the `.f*` CSS rules |
| Add a field to food entries | `cleanFood()` in `lib/store.js`, the restore cleanup in `index.html`, `renderFood()`, and `log_food`/`update_food` in `lib/mcp.js` |
| Change how Claude logs (prefer USDA, estimates, asking about portions) | `INSTRUCTIONS` in `lib/mcp.js` |
| Add or change one of Claude's tools | the `tool(...)` calls in `lib/mcp.js` |
| Change the coach summaries | `index.html`: `summaryDay()` (one day, with every food item), `summaryWeek()` (a recap with no food items: result, days at 1,800, lifts, conditioning, daily calories, averages, the week's deficit, highlights, misses, the week note and the overall bank; built on `weekRecap()`, and leaves out urge sessions), `dayLines()`, `copyText()` and the `.fcopy` buttons |
| Change the Add food form | `index.html`: the `.fadd` markup in the Food log card, `renderAddForm()`, `previewSaved()`, `addFood()` and their listeners |
| Change saved meals or history | `lib/mcp.js`: `save_meal`, the `sf.items` branch of `log_food`, `food_history`; `cleanSaved()`/`cleanPart()` in `lib/store.js`; the meal branch of the `#fAddSaved` handler in `index.html` |
| Change saved foods (fields, name matching, how servings are multiplied) | `lib/mcp.js`: `save_food`, `findSaved()`, the `saved` branch of `log_food`; `cleanSaved()` in `lib/store.js` |
| Change the food database or how its numbers are read | `lib/usda.js` (`per100()`, `portions()`) |
| Change the connector URL secret | Vercel env `MCP_SECRET` (at least 32 characters, Sensitive), then update the URL in Claude |
| Add another synced collection like `foods` | `COLLECTIONS` in `lib/store.js` and `ITEMS` in `sync.js` |
| Change the backup format | `index.html`: the Copy backup and Restore handlers |

## Fragile spots

- **The read-only key hides urge notes and private tallies, not week notes or rest-day notes.** If one of those is private, it's still visible to anyone with the view passphrase.
- **The passphrase is the only lock.** Anyone who has it can read and overwrite your tracker. Wrong guesses are slowed by half a second each, but there's no lockout, so make the passphrase long. It's stored in plain text in each connected browser's localStorage.
- **Newest edit wins, by each device's clock.** If one device's clock is badly off, its edits can wrongly win or lose. The server compares and then writes in two steps, so two devices saving the same week in the same instant could still overwrite each other. That's fine for one person.
- **The gong is silent if the iPhone's ring/silent switch is on.** Web Audio follows the switch, and iPhones ignore the vibration request.
- **The connector URL is the key.** Anyone with `…/api/mcp/<MCP_SECRET>` can read and write your tracker. Keep it only in Claude's connector settings, and change `MCP_SECRET` if it leaks.
- **USDA matches can be wrong.** "Scrambled egg" has several entries, ranging from 131 to 212 kcal per 100 g. Claude picks one, and entries show "USDA" so you know where the numbers came from. Say "use the fast-food one" or give grams when it matters.
- **The USDA key is rate-limited** (the demo key allows only 10 requests an hour; a personal key allows far more). When it hits the limit, Claude falls back to estimates.
- **The page is served from the repo root**, so `lib/` and `package.json` are publicly readable. They contain no secrets (all secrets are environment variables), but don't put any there.
- **Saved-food maths lives in two places**, Claude's `log_food` and the app's Add food form, so change both together.
- **The deficit bank is only as honest as the logging.** A day where you logged breakfast but not dinner looks like a huge deficit. Maintenance is a fixed estimate (2,300), and exercise isn't added. The bank and Claude compute the same thing in two places (`index.html` and `lib/mcp.js`), so change both together.
- **Calorie numbers from Claude are estimates** unless they come from USDA or you give them. The Food log shows them as fact, so trust them only as far as the description you gave.
- **Deleted foods stay in storage as tombstones.** They're tiny, but they never go away unless you restore a backup without them.
- **Waves can't be deleted yet.** A mistaken session stays in the log. Deleting would need a "deleted" marker so sync doesn't bring it back from another device.
- **The urge timer only runs while the page is open.** If the phone locks during a wave, the timer catches up when you come back, because it's based on the start time. But the gong rings only when the page is awake.
- **Session slots are positions.** `s` is 7 booleans in order, locally and on the server. Changing the session list changes what old data means.
- **Settings outside git:** `SYNC_PASSPHRASE` and the Upstash connection live in Vercel's environment variables. Recreating the project means setting them again. Upstash data isn't backed up by this app, so Copy backup is still your safety net.
- **Preview deployments use the same Upstash database and passphrase as production** unless the variables are scoped differently. Testing on a preview URL changes your real synced data.
