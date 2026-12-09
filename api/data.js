/* api/data.js: the sync endpoint for devices (a Vercel Function at /api/data).
   Owns: checking the sync passphrase and turning GET/POST into store reads and writes.
   Talks to: sync.js in the browser (GET to read everything, POST to save changes); lib/store.js for storage.

   Environment variables (Vercel project settings):
     SYNC_PASSPHRASE        the passphrase you type on each device (read and write)
     SYNC_VIEW_PASSPHRASE   optional read-only passphrase, e.g. for a coach: can load, never save,
                            and urge-session notes and private tallies are left out of what it sees
     KV_REST_API_URL / _TOKEN   Upstash Redis (see lib/store.js) */
import crypto from 'node:crypto';
import { configured, readAll, write } from '../lib/store.js';

// Compare hashes so the check takes the same time however much of the passphrase matches.
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
// Returns 'owner', 'viewer' (read-only), or null. Both checks always run, so timing doesn't hint which one matched.
function role(req) {
  const PASSPHRASE = process.env.SYNC_PASSPHRASE, VIEW = process.env.SYNC_VIEW_PASSPHRASE;
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  let given;
  try { given = decodeURIComponent(h.slice(7)); } catch { return null; }
  if (!given) return null;
  const owner = crypto.timingSafeEqual(sha(given), sha(PASSPHRASE));
  const viewer = !!VIEW && VIEW !== PASSPHRASE && crypto.timingSafeEqual(sha(given), sha(VIEW));
  return owner ? 'owner' : viewer ? 'viewer' : null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!configured() || !process.env.SYNC_PASSPHRASE) return res.status(500).json({ error: 'Sync isn’t configured on the server yet.' });
  const who = role(req);
  if (!who) {
    await new Promise(r => setTimeout(r, 500));   // slow down guessing
    return res.status(401).json({ error: 'Wrong passphrase.' });
  }
  if (who === 'viewer' && req.method !== 'GET') return res.status(403).json({ error: 'This passphrase is read-only.' });
  try {
    if (req.method === 'GET') return res.status(200).json({ role: who, ...(await readAll({ viewer: who === 'viewer' })) });
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? (JSON.parse(req.body || '{}') || {}) : (req.body || {});
      return res.status(200).json(await write(body));
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (err) {
    console.error('sync storage error:', err);
    return res.status(502).json({ error: 'Couldn’t reach storage.' });
  }
}
