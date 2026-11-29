# 20 Locked-In Weeks

A single-page tracker for earning 20 tokens (locked-in weeks) toward a 20 lb fat-loss goal. A **Lock-in week** locks in when all 4 sessions (upper, lower, full body, cross-train), all 3 twenty-minute runs, and enough days at 1,800 calories are logged.

- Static site: just `index.html`, no build step.
- Data is stored in the browser's localStorage. Connecting a device with the sync passphrase also syncs it through a small Vercel Function (`api/data.js`) backed by Upstash Redis, so phone and laptop match. **Copy backup** / **Restore** in Settings still work.
- How it fits together: [ARCHITECTURE.md](ARCHITECTURE.md).

## Deploy

Import this repo in Vercel (Framework preset: Other, no build command, output directory `.`). Every push to `main` redeploys.
