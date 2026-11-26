# Architecture

20 Locked-In Weeks is a single-user static site with no build step:

- `index.html`: the tracker.
- `sync.js`: optional sync in the browser.
- `api/data.js`: one Vercel Function that stores the synced copy in Upstash Redis.

Data always lives in the browser's localStorage. When a device is connected with the sync passphrase, it's also kept in step with every other connected device.

## 1. Stack & Trade-offs

| Piece | Choice | Why this over the obvious alternative |
|---|---|---|
| UI | Plain HTML, CSS and vanilla JavaScript in `index.html` | The app is one screen. A framework would add a build step and dependencies just to redraw a handful of elements. The cost is that `render()` rebuilds the page's dynamic HTML on every click. That's instant at this size. |
| State | One plain object `S`, saved as JSON | The whole dataset is a few KB. A state library solves problems this app doesn't have. |
| Local storage | `localStorage` | Zero setup, works offline, and keeps the tracker fully usable without sync. It's always the copy the screen reads from. |
| Sync server | One Vercel Function, `api/data.js`, CommonJS with no npm packages | The only server code needed is "check the passphrase, read or write the data". A database-plus-auth service like Supabase was considered and dropped: one user doesn't need accounts or sign-in emails. |
| Sync storage | Upstash Redis via the Vercel Marketplace, called over its REST API with plain `fetch` | A tiny key–value store fits one user's data, a hash of weeks plus a settings string. It's set up inside Vercel, which also adds its connection details as environment variables. **Swap cost:** only `redis()` and the commands in `api/data.js` change. The browser side doesn't know what storage is behind `/api/data`. |
| Access control | One passphrase in the `SYNC_PASSPHRASE` environment variable, sent by the browser on every request | Simplest lock for a single user: no accounts, no email. The trade-off is that anyone who has the passphrase has full access, so make it long. |
| Hosting | Vercel project `locked-in-20`: framework "Other", no build, output `.` | Static files plus the `api/` function. Pushes to `main` deploy to production, and other branches get preview URLs. |

## 2. End-to-End Data Flow

**Data shape** (`S`, saved under localStorage key `locked-in-20-v1`):

```js
{
  need: 6, start: "2026-11-30", u: 1764500000000,   // u = last edit time (ms), used for sync
  weeks: {
    "2026-11-30": {                                  // that week's Monday, local time
      plan: "token" | "drop" | null,
      s: [7 booleans],   // 0 Upper, 1 Lower, 2 Full body, 3 Cross-train, 4–6 Runs 1–3
      d: [7 booleans],   // Mon … Sun at 1,800 calories
      note: "", u: 1764500000000
    }
  }
}
```

**On the server (Redis):**
- Hash `weeks`: each field is a week key, and its value is that week as JSON, including `u`.
- String `settings`: `{need, start, u}`.

**Other localStorage keys:**
- `locked-in-20-pending`: what changed here and hasn't reached the server yet. It holds week keys, `"settings"`, or `"*"`, meaning "replace the synced copy with this device". It's written by `index.html`, so offline edits are remembered even if `sync.js` never loads.
- `locked-in-20-pass`: the passphrase, saved after the server accepts it.
- `locked-in-20-linked`: `"1"` once this device has been reconciled with the synced copy.

**One tap, start to finish** (tapping "Run 2" on a connected phone):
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

**Restore from backup** checks and cleans every week, stamps them all as the newest edits, and sets pending to `"*"`. The next sync sends `replace: true`, which swaps the whole synced copy in one Redis transaction.

**Not connected or offline:** steps 1–3 work the same, and pending keeps growing until the next successful sync. If `sync.js` can't load, the panel says so and the tracker keeps working.

## 3. The Load-Bearing Files

| File | Owns |
|---|---|
| `index.html`: `locked()` | **The rule.** It's a Token week, all 7 items in `s` are checked, and `d` has at least `S.need` days. |
| `index.html`: `fresh` / `load` / `save` / `changed` / pending helpers / `app` | Local data: default data, localStorage, recording edits, and the only connection to `sync.js`. |
| `index.html`: `render()` and the event listeners | Everything you see, and every way you can change `S`. |
| `sync.js` | The sync panel, the saved passphrase, and `sync()` → `merge()` / `push()`. The only browser code that talks to the server. |
| `api/data.js` | Passphrase check, input cleaning, newest-edit-wins on write, and all Redis access. |

## 4. Where to Touch What

| I want to… | Open |
|---|---|
| Change colors, fonts or spacing | `index.html`: the CSS variables in `:root` |
| Move sections or change the mobile layout | `index.html`: the HTML in `<body>` and the `@media(max-width:600px)` rule |
| Change what earns a token | `index.html`: `locked()` |
| Add or rename a session type | `index.html`: `LIFTS`, the `7` in `locked()`, the run chips in `render()`. Also `seven()` in `sync.js` and `api/data.js`. Old data is stored by position, so plan a migration. |
| Change the default Drop cloth weeks or default N | `index.html`: `fresh()`, and `fromServer()` in `sync.js` |
| Change the sync panel's wording or buttons | Markup is in `index.html` (`.sync` section). Behaviour is in `sync.js`: `showStatus()` and the handlers. |
| Change how conflicts are settled | `sync.js`: `merge()` and the first-connect branch in `sync()`, plus the `newer` filter in `api/data.js` |
| Change the passphrase | Vercel → project → Settings → Environment Variables → `SYNC_PASSPHRASE`, then redeploy. Each device will ask for the new one. |
| Move storage somewhere else | `api/data.js`: `redis()` and the GET/POST branches. Keep the same JSON in and out, and nothing else changes. |
| Change the backup format | `index.html`: the Copy backup and Restore handlers |

## Fragile spots

- **The passphrase is the only lock.** Anyone who has it can read and overwrite your tracker. Wrong guesses are slowed by half a second each, but there's no lockout, so make the passphrase long. It's stored in plain text in each connected browser's localStorage.
- **Newest edit wins, by each device's clock.** If one device's clock is badly off, its edits can wrongly win or lose. The server compares and then writes in two steps, so two devices saving the same week in the same instant could still overwrite each other. That's fine for one person.
- **Session slots are positions.** `s` is 7 booleans in order, locally and on the server. Changing the session list changes what old data means.
- **Settings outside git:** `SYNC_PASSPHRASE` and the Upstash connection live in Vercel's environment variables. Recreating the project means setting them again. Upstash data isn't backed up by this app, so Copy backup is still your safety net.
- **Preview deployments use the same Upstash database and passphrase as production** unless the variables are scoped differently. Testing on a preview URL changes your real synced data.
