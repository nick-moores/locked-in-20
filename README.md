# 20 Locked-In Weeks

A single-page tracker for earning 20 tokens (locked-in weeks) toward a 20 lb fat-loss goal. A **Lock-in week** locks in when all 4 sessions (upper, lower, full body, cross-train), all 3 twenty-minute runs, and enough days at 1,800 calories are logged.

- Static site: just `index.html`, no build step.
- Data is stored in the browser's localStorage. Connecting a device with the sync passphrase also syncs it through a small Vercel Function (`api/data.js`) backed by Upstash Redis, so phone and laptop match. **Copy backup** / **Restore** in Settings still work.
- How it fits together: [ARCHITECTURE.md](ARCHITECTURE.md).

## Logging food with Claude (for my coach)

Most of my food gets logged by telling Claude what I ate, in plain words. Claude is connected to the tracker, so the entry lands in the Food log with calories, protein, carbs, fat and fiber.

This shines with food that doesn't fit a logging app. Say I have a slice of a custom pizza from Blaze Pizza with specific toppings. I just describe the slice. Claude looks up each ingredient on its own:

- first in Blaze's published nutrition information;
- then in other cited sources where that falls short;
- and the tracker pulls USDA FoodData Central figures straight from the USDA API.

It adds the pieces up and logs the slice, for example at about 250 calories. It says when a number is an estimate.

In a normal logging app, I'd have to build a custom food for that meal, which is a pain. More likely I'd pick something close-ish and probably underestimate. This way I get a good-faith estimate I can stand behind, and I keep moving.

If an amount is off, I can fix it in the tracker without going back to Claude: tap the entry to change servings or grams, or tap "Had another" for a second one.

## Deploy

Import this repo in Vercel (Framework preset: Other, no build command, output directory `.`). Every push to `main` redeploys.
