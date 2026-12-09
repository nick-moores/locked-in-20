# 20 Locked-In Weeks

A single-page tracker for earning 20 tokens (locked-in weeks) toward a 20 lb fat-loss goal. A **Lock-in week** locks in when all 4 sessions (upper, lower, full body, cross-train), at least 2 of the 3 twenty-minute runs (one run a week is grace), and enough days at 1,800 calories are logged.

- Static site: just `index.html`, no build step.
- Data is stored in the browser's localStorage. Connecting a device with the sync passphrase also syncs it through a small Vercel Function (`api/data.js`) backed by Upstash Redis, so phone and laptop match. **Copy backup** / **Restore** in Settings still work.
- How it fits together: [ARCHITECTURE.md](ARCHITECTURE.md).

This is my personal tracker, built for my own 20-week plan, so the numbers (1,800 calories a day, 2,300 maintenance, a 20 lb goal) are mine. Most can be changed in Settings. The story of how it was built is on its "How I built this" page (`about.js`).

## Run your own

1. Fork this repo and import it in Vercel (Framework preset: Other, no build command, output directory `.`). Every push to `main` redeploys.
2. In the Vercel project, connect **Upstash Redis** from the Marketplace. That adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
3. Add the environment variables below, then redeploy.

Without step 2 and 3 the page still works on one device, saving to that browser only.

| Variable | Needed for | Notes |
| --- | --- | --- |
| `SYNC_PASSPHRASE` | Syncing devices | Long and random. You type it once on each device. |
| `SYNC_VIEW_PASSPHRASE` | Optional coach view | Read-only. Never sees urge-session notes or private tallies. |
| `MCP_SECRET` | Claude's connector | At least 32 characters, e.g. `openssl rand -hex 32`. The connector URL is `https://<your-site>/api/mcp/<MCP_SECRET>`. |
| `USDA_API_KEY` | Food lookups | Free from [FoodData Central](https://fdc.nal.usda.gov/api-key-signup). Without it, Claude estimates. |
| `TRACKER_TZ` | Optional | Your time zone, e.g. `America/New_York`. Default `America/Los_Angeles`. |
| `DAILY_TARGET` | Optional | Daily calorie target. Default 1800. |

Mark the passphrases, `MCP_SECRET`, `USDA_API_KEY` and the Redis token as Sensitive. More in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). This tracker is not medical advice; talk to a doctor or a coach before changing how you eat.
