/* api/data.js: the sync endpoint (a Vercel Function at /api/data).
   Owns: checking the passphrase, and reading/writing the synced copy of the tracker in Upstash Redis.
   Talks to: sync.js in the browser (GET to read everything, POST to save changes);
   Upstash Redis through its REST API with plain fetch (no npm packages).

   Storage layout in Redis:
     hash "weeks"   field = week key "2026-11-30", value = JSON {plan, s, d, note, u}
     string "settings"  JSON {need, start, u}
   u = when that item was last edited (ms). A save only overwrites an item if it is at least as new.

   Environment variables (Vercel project settings):
     SYNC_PASSPHRASE                      the passphrase you type on each device
     KV_REST_API_URL / KV_REST_API_TOKEN  added automatically when Upstash Redis is connected
                                          (UPSTASH_REDIS_REST_URL / _TOKEN also accepted) */
const crypto = require('node:crypto');

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const PASSPHRASE = process.env.SYNC_PASSPHRASE;

// Send several Redis commands in one request. path '/multi-exec' runs them as one all-or-nothing transaction.
async function redis(commands, path = '/pipeline') {
  const r = await fetch(REDIS_URL.replace(/\/$/, '') + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!r.ok) throw new Error('Redis HTTP ' + r.status);
  const out = await r.json();
  for (const x of out) if (x.error) throw new Error('Redis: ' + x.error);
  return out.map(x => x.result);
}

// Compare hashes so the check takes the same time however much of the passphrase matches.
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
function authorized(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return false;
  let given;
  try { given = decodeURIComponent(h.slice(7)); } catch { return false; }
  return given.length > 0 && crypto.timingSafeEqual(sha(given), sha(PASSPHRASE));
}

// Never store anything that isn't the tracker's shape.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const seven = a => Array.from({ length: 7 }, (_, i) => !!(Array.isArray(a) && a[i]));
const cleanWeek = w => (w && typeof w === 'object')
  ? { plan: w.plan === 'token' || w.plan === 'drop' ? w.plan : null, s: seven(w.s), d: seven(w.d),
      note: String(w.note || '').slice(0, 5000), u: Number(w.u) || 0 }
  : null;
const cleanSettings = x => (x && typeof x === 'object' && DATE.test(x.start))
  ? { need: Math.min(7, Math.max(1, parseInt(x.need, 10) || 6)), start: x.start, u: Number(x.u) || 0 }
  : null;
const parse = s => { try { return JSON.parse(s); } catch { return null; } };

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!REDIS_URL || !REDIS_TOKEN || !PASSPHRASE) return res.status(500).json({ error: 'Sync isn’t configured on the server yet.' });
  if (!authorized(req)) {
    await new Promise(r => setTimeout(r, 500));   // slow down guessing
    return res.status(401).json({ error: 'Wrong passphrase.' });
  }
  try {
    if (req.method === 'GET') {
      const [flat, settings] = await redis([['HGETALL', 'weeks'], ['GET', 'settings']]);
      const weeks = {};
      for (let i = 0; i < (flat || []).length; i += 2) { const w = parse(flat[i + 1]); if (w) weeks[flat[i]] = w; }
      return res.status(200).json({ weeks, settings: parse(settings) });
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? (parse(req.body) || {}) : (req.body || {});
      const incoming = {};
      for (const [k, w] of Object.entries(body.weeks || {})) { const c = DATE.test(k) && cleanWeek(w); if (c) incoming[k] = c; }
      const settings = body.settings ? cleanSettings(body.settings) : null;
      const keys = Object.keys(incoming);
      const pairs = ks => ks.flatMap(k => [k, JSON.stringify(incoming[k])]);

      if (body.replace) {
        // Restore / "replace with this device": the synced copy becomes exactly what was sent.
        const cmds = [['DEL', 'weeks']];
        if (keys.length) cmds.push(['HSET', 'weeks', ...pairs(keys)]);
        if (settings) cmds.push(['SET', 'settings', JSON.stringify(settings)]);
        await redis(cmds, '/multi-exec');
        return res.status(200).json({ ok: true });
      }

      // Normal save: keep whichever version of each week (and the settings) was edited last.
      const lookups = [];
      if (keys.length) lookups.push(['HMGET', 'weeks', ...keys]);
      if (settings) lookups.push(['GET', 'settings']);
      const found = lookups.length ? await redis(lookups) : [];
      const current = keys.length ? found.shift() : [];
      const newer = keys.filter((k, i) => !current[i] || incoming[k].u >= ((parse(current[i]) || {}).u || 0));
      const cmds = [];
      if (newer.length) cmds.push(['HSET', 'weeks', ...pairs(newer)]);
      if (settings) { const cur = parse(found.shift()); if (!cur || settings.u >= (cur.u || 0)) cmds.push(['SET', 'settings', JSON.stringify(settings)]); }
      if (cmds.length) await redis(cmds);
      return res.status(200).json({ ok: true, kept: keys.filter(k => !newer.includes(k)) });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (err) {
    console.error('sync storage error:', err);
    return res.status(502).json({ error: 'Couldn’t reach storage.' });
  }
};
