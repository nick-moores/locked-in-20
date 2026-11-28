# Architecture

20 Locked-In Weeks is a single-user static site with no build step:

- `index.html`: the tracker.
- `sync.js`: optional sync in the browser.
- `gong.js`: the "ring the gong" celebration when you log a day at 1,800.
- `urge.js`: the 5-minute urge-surfing tool (`#urge`) and the "Waves surfed" log.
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
| Access control | One passphrase in the `SYNC_PASSPHRASE` environment variable, sent by the browser on every request, plus an optional read-only `SYNC_VIEW_PASSPHRASE` (for a coach) | Simplest lock for a single user: no accounts, no email. Anyone with the main passphrase has full access, so make it long. The view passphrase can load but never save, and it never receives urge-session notes. |
| Celebration | `gong.js`: Web Audio API for a synthesized gong, plus a CSS-animated overlay | The browser can make the sound itself, so there are no audio files or packages. A recorded gong sample would sound more real, but it adds a file to load, and sound loaded on demand can lag on phones. **Swap cost:** none. Anything that provides `window.ringGong({title, detail})` can replace it. |
| Urge surfing | `urge.js`: plain JS screens drawn into one full-screen overlay, opened by the `#urge` address | It's a linear 5-minute flow, so a `screen` variable and one `html()` switch is all the routing it needs, and there's no router library. Using `#urge` (not a separate page) means it shares `S`, sync and the gong, and the link can be saved to your home screen. **Swap cost:** low. Its data is plain objects in `S.urges`. |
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
  }
}
```

**On the server (Redis):**
- Hash `weeks`: each field is a week key, and its value is that week as JSON, including `u`.
- Hash `urges`: each field is a session id, and its value is that session as JSON, including `u`.
- String `settings`: `{need, start, u}`.

**Other localStorage keys:**
- `locked-in-20-pending`: what changed here and hasn't reached the server yet. It holds week keys, `"urge:<id>"`, `"settings"`, or `"*"`, meaning "replace the synced copy with this device". It's written by `index.html`, so offline edits are remembered even if `sync.js` never loads.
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

**Ringing the gong** (the Yesterday / Today buttons in the red header): `logDay(date)` finds that date's week and weekday, ticks the day in `d` if it isn't already, calls `changed()` (so it saves and syncs like any edit), opens that week, then calls `celebrate()`. `celebrate()` writes the message (progress toward `S.need`, a newly locked token, or a note that the day is before your first week) and calls `window.ringGong()` in `gong.js`, which plays the sound, vibrates on Android and shows the overlay. Ticking a day chip on also calls `celebrate()`. Un-ticking never rings. A day before the first week is still saved, but doesn't count until First week is moved earlier in Settings.

**Surfing an urge:**
1. The **Riding an urge?** button in the header sets the address to `#urge`; a saved `…/#urge` link does the same.
2. `urge.js` sees the `hashchange` and opens its full-screen overlay at the welcome screen.
3. **Start** creates a session in `S.urges` and calls `app.changed('urge:<id>')`, so it saves and syncs like any edit. It also starts the 5-minute timer, which is worked out from the start time, so it stays right if the phone sleeps.
4. Each step updates the same session: strength, trigger (habit, feeling, now or never, not sure, hungry), an optional note, the coaching screen for that trigger, the check-in strength and the choice.
5. When the timer runs out while the tool is open, or after you've made a choice, the session gets `surfed: true` and `ringGong({title: 'WAVE SURFED', quiet})` rings, quietly between 9pm and 6am.
6. Closing before making a choice pauses the timer, so a wave you walked away from doesn't ring. Reopening within the 5 minutes resumes it; otherwise you get a fresh start.
7. `render()` calls `window.renderUrgeLog(S)`, which draws the **Waves surfed** card: totals, the most common trigger, and the last 10 sessions.

**Restore from backup** checks and cleans every week, stamps them all as the newest edits, and sets pending to `"*"`. The next sync sends `replace: true`, which swaps the whole synced copy in one Redis transaction.

**Read-only (coach) connection:** connecting with `SYNC_VIEW_PASSPHRASE` makes `GET` return `role: "viewer"`, with urge notes blanked. `sync()` then always replaces local data with the server copy and never pushes. Edits on that browser reset on the next sync, and the server refuses any `POST` with 403. **Disconnect this device** on a viewer browser also wipes your data from it.

**Not connected or offline:** steps 1–3 work the same, and pending keeps growing until the next successful sync. If `sync.js` can't load, the panel says so and the tracker keeps working.

## 3. The Load-Bearing Files

| File | Owns |
|---|---|
| `index.html`: `locked()` | **The rule.** It's a Token week, all 7 items in `s` are checked, and `d` has at least `S.need` days. |
| `index.html`: `fresh` / `load` / `save` / `changed` / pending helpers / `app` | Local data: default data, localStorage, recording edits, and the only connection to `sync.js`. |
| `index.html`: `render()` and the event listeners | Everything you see, and every way you can change `S`. |
| `index.html`: `logDay()` / `celebrate()` | What the gong buttons and day chips log, and what the celebration says. |
| `urge.js` | The urge-surfing flow and its coaching text, the timer, writing `S.urges`, and the Waves surfed card. |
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
| Give someone read-only access, or revoke it | Vercel → Settings → Environment Variables → `SYNC_VIEW_PASSPHRASE`: add or change it, or delete it to revoke, then redeploy. What a viewer sees is controlled by the `who === 'viewer'` lines in `api/data.js`. |
| Change the passphrase | Vercel → project → Settings → Environment Variables → `SYNC_PASSPHRASE`, then redeploy. Each device will ask for the new one. |
| Move storage somewhere else | `api/data.js`: `redis()` and the GET/POST branches. Keep the same JSON in and out, and nothing else changes. |
| Change the gong sound, animation or overlay look | `gong.js`: `playGong()` for the sound (`base` sets the pitch, `partials` the tone), and `CSS` / `SVG` for the visuals |
| Change the "days rung" counter or the streak | `index.html`: in `render()`, `rung` counts every ticked day in `S.weeks`, including weeks before First week. `streak` counts consecutive ticked days back from today, starting from yesterday if today isn't ticked yet, since today isn't over. The pills are `#gongCount` and `#streak` in `.gstats`. |
| Change what the celebration says or when it rings | `index.html`: `celebrate()`, `logDay()` and the day-chip branch of the `<main>` click listener |
| Change urge-surfing wording, triggers, feelings or tips | `urge.js`: `TRIGGERS`, `FEELINGS`, `COACHING` and `CHOICES` at the top. A new trigger or choice also needs its name added to `cleanUrge()` in `api/data.js` and to the restore cleanup in `index.html`. |
| Change the urge timer length or night hours | `urge.js`: `SECONDS` and `isNight()` |
| Change the Waves surfed card | `urge.js`: `renderLog()`, plus the `#waves` section in `index.html` |
| Change the backup format | `index.html`: the Copy backup and Restore handlers |

## Fragile spots

- **The read-only key hides urge notes, not week notes.** If a week note is private, it's visible to anyone with the view passphrase.
- **The passphrase is the only lock.** Anyone who has it can read and overwrite your tracker. Wrong guesses are slowed by half a second each, but there's no lockout, so make the passphrase long. It's stored in plain text in each connected browser's localStorage.
- **Newest edit wins, by each device's clock.** If one device's clock is badly off, its edits can wrongly win or lose. The server compares and then writes in two steps, so two devices saving the same week in the same instant could still overwrite each other. That's fine for one person.
- **The gong is silent if the iPhone's ring/silent switch is on.** Web Audio follows the switch, and iPhones ignore the vibration request.
- **Waves can't be deleted yet.** A mistaken session stays in the log. Deleting would need a "deleted" marker so sync doesn't bring it back from another device.
- **The urge timer only runs while the page is open.** If the phone locks during a wave, the timer catches up when you come back, because it's based on the start time. But the gong rings only when the page is awake.
- **Session slots are positions.** `s` is 7 booleans in order, locally and on the server. Changing the session list changes what old data means.
- **Settings outside git:** `SYNC_PASSPHRASE` and the Upstash connection live in Vercel's environment variables. Recreating the project means setting them again. Upstash data isn't backed up by this app, so Copy backup is still your safety net.
- **Preview deployments use the same Upstash database and passphrase as production** unless the variables are scoped differently. Testing on a preview URL changes your real synced data.
