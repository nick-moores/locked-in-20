# Architecture

20 Locked-In Weeks is one static page, `index.html`, served as-is by Vercel. It has no build step, no package.json and no server. Line numbers below refer to `index.html` as of commit `08d4bc1`.

## 1. Stack & Trade-offs

| Piece | Choice | Why this over the obvious alternative |
|---|---|---|
| UI | Plain HTML, CSS and vanilla JavaScript in one file | The app is one screen with about 80 lines of logic. React, Vue or Svelte would add a build step, a `node_modules` folder and a framework to keep updated, all to redraw a handful of elements. The cost is that `render()` rebuilds the whole page's dynamic HTML on every click. That's instant at this size, but it wouldn't scale to thousands of rows. |
| State | One plain object `S`, saved as JSON | The whole dataset is a few KB. A state library (Redux, Zustand) solves problems this app doesn't have: many components sharing state, or async updates. |
| Storage | `localStorage` key `locked-in-20-v1` | Zero setup and works offline. The cost is that data lives in one browser on one device. Copy backup and Restore are the only way to move it. Sync is the next planned change. |
| Hosting | Vercel, framework "Other", no build, output `.` | Free and serves static files from a CDN. It's connected to `nick-moores/locked-in-20`, so every push to `main` redeploys. Any static host (GitHub Pages, Netlify) would work the same way. |
| Fonts | Archivo from Google Fonts | The only outside dependency. If it fails to load, the page falls back to the system font and still works. |

## 2. End-to-End Data Flow

**The data shape** (what `S` holds and what's saved):

```js
{
  need: 6,                 // days on target needed to lock a week (1–7)
  start: "2026-11-30",     // first Monday the tracker counts from
  weeks: {
    "2026-11-30": {        // key = that week's Monday, local time
      plan: "token" | "drop" | null,
      s: [7 booleans],     // 0 Upper, 1 Lower, 2 Full body, 3 Cross-train, 4–6 Runs 1–3
      d: [7 booleans],     // Mon … Sun, at 1,800 calories
      note: ""
    }
  }
}
```

**Where state lives:**
- `S`: all your data, in memory. It mirrors localStorage exactly.
- `cur`: the Monday of the week card that's open. Not saved, so a reload goes back to this week (or the start week if that's later).
- `lastCount`: the token count at the last redraw, used only to play the "pop" animation on newly earned coins.
- Nothing is stored in the HTML itself. The page is always redrawn from `S`.

**One click, start to finish** (tapping the "Run 2" chip):
1. The click lands on `<main>`, which has one shared click listener (line 198). It finds the nearest `.chip` and reads `data-g="s"` and `data-i="5"`.
2. It gets this week's record with `wk(cur)` (line 149), which creates an empty record if the week has none yet, and flips `w.s[5]`.
3. `save()` (line 146) writes all of `S` to localStorage.
4. `render()` (line 166) redraws everything:
   - `tokenMap()` (line 159) walks every week from the start date with `weekKeys()` and numbers the weeks where `locked()` is true. That gives the count and which week earned token #1, #2, and so on.
   - It fills in the wallet, the week card, the status box, the week log and the settings fields.

Every other control follows the same path: change `S`, `save()`, `render()`. The Token week and Drop cloth buttons use `setPlan()` (line 195). The note box saves on every keystroke but only redraws when you leave the box, so your cursor doesn't jump.

**Startup:** `load()` (line 145) reads localStorage. If that's empty or unreadable, it uses `fresh()` (line 144), which marks Nov 30, 2026 to Jan 3, 2027 as Drop cloth. Then it picks the starting week and calls `render()` once.

## 3. The Load-Bearing Parts

It's one file, so these are the sections of `index.html` that matter:

| Lines | What | Owns |
|---|---|---|
| 151 | `locked(w)` | **The rule.** A week earns a token only if it's a Token week, all 7 items in `s` are checked, and `d` has at least `S.need` days. |
| 143–159 | `fresh`, `load`, `save`, `wk`, `weekKeys`, `tokenMap` | The data layer: default data, reading and writing localStorage, which weeks exist, and token numbering. |
| 166–193 | `render()` | Turns `S` and `cur` into everything you see. |
| 195–211 | Event listeners | Every way you can change `S`, including the backup and restore code. |
| 10–71, 73–129 | CSS and HTML | Look and layout. The empty containers (`#wallet`, `#lifts`, `#logb` and so on) are filled by `render()`. |

## 4. Where to Touch What

| I want to… | Open |
|---|---|
| Change the colors, fonts or spacing | CSS variables in `:root`, lines 16–19 |
| Move sections around or change the mobile layout | HTML, lines 73–129, and the `@media(max-width:600px)` rule on line 70 |
| Change what earns a token | `locked()`, line 151 |
| Rename or add a session type | `LIFTS`, line 134. Adding one also means changing the `7` in `locked()`, the run indexes in `render()` (line 178) and the `/7` columns in the log. Existing saved data has 7 slots, so plan a migration. |
| Change the default Drop cloth weeks or default N | `fresh()`, line 144 |
| Change the status messages | `render()`, lines 183–186 |
| Add sync or another data source | Replace `load()` and `save()`, lines 145–146, which are the only places that touch storage. Restore (line 211) also writes `S` directly. |
| Change the backup format | Copy backup, line 209, and Restore, line 211 |
| Change the storage key or data version | `KEY`, line 133. Changing it makes existing data disappear unless you migrate it. |
| Change deployment | Vercel project `locked-in-20` settings. No config file lives in the repo. |

## Fragile spots

- **Data on one device.** If the browser clears its storage, everything not in a backup is gone. iPhone Safari can delete a site's localStorage after about 7 days without a visit, unless the page was added to the home screen.
- **Session slots are positions.** `s` is just 7 booleans in order. Adding, removing or reordering session types silently changes what old data means.
- **Restore barely checks the backup.** It only confirms there's a `weeks` object. A malformed week inside it can break `render()`.
- **Moving the start date later hides earlier tokens.** `weekKeys()` only counts weeks from the start date onward. The data isn't deleted, but those weeks stop counting.
- **Dates use the device's local time.** Week keys come from your phone or laptop's clock. If you're in another time zone around Sunday midnight, a check can land in a different week.
