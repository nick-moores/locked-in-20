/* sync.js: keeps this device in sync with the copy stored behind /api/data.
   Owns: the "Sync across devices" panel, the saved passphrase, and moving weeks/settings to and from the server.
   Talks to: index.html only through the `app` object passed to start(app); api/data.js over fetch.
   index.html works without this file. If it fails to load, the tracker stays local-only.

   One sync = GET everything -> merge into local data -> POST pending local edits.
   Conflicts are settled per week: whichever side was edited last wins (the server applies the same rule). */

const PASS = 'locked-in-20-pass';       // the passphrase, saved on this device after it's accepted
const LINKED = 'locked-in-20-linked';   // '1' once this device's data has been reconciled with the synced copy
const $ = id => document.getElementById(id);
// Collections of id-keyed items besides weeks. Pending keys look like 'urge:<id>' / 'food:<id>' / 'saved:<id>' / 'rest:<date>'.
const ITEMS = { urges: 'urge:', foods: 'food:', saved: 'saved:', tally: 'tally:', rests: 'rest:', lifts: 'lift:', quests: 'quest:' };
// Settings fields that sync (token rule + calorie-deficit bank).
const SETTINGS = ['need', 'start', 'maint', 'goal', 'baseDate', 'baseLeft', 'runMin'];
const itemOf = k => { for (const [name, pre] of Object.entries(ITEMS)) if (k.startsWith(pre)) return [name, k.slice(pre.length)]; return null; };

export function start(app) {
  let pass = localStorage.getItem(PASS) || '';
  let busy = false, again = false, asking = false, lastSynced = null, problem = '', timer = null;
  let viewer = false;   // true when connected with the read-only passphrase (SYNC_VIEW_PASSPHRASE)

  // ---------- Server ----------
  async function api(method, body) {
    let r;
    try {
      r = await fetch('/api/data', {
        method, cache: 'no-store',
        headers: { Authorization: 'Bearer ' + encodeURIComponent(pass), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new Error('offline'); }
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) { const e = new Error('Wrong passphrase.'); e.auth = true; throw e; }
    if (!r.ok) throw new Error(data.error || 'HTTP ' + r.status);
    return data;
  }

  // ---------- Panel ----------
  function show(view, text) {
    for (const id of ['passForm', 'conflictBox', 'connectedBox']) $(id).hidden = id !== view;
    $('syncMsg').textContent = text;
  }
  function showStatus() {
    const time = d => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    // Tell the page too, so it can warn at the top when this device isn't syncing (index.html: setSyncState).
    const report = (kind, text = '') => app.setSyncState && app.setSyncState({ kind, text });
    if (asking) { report('asking'); return show('conflictBox', 'Sync is paused until you choose.'); }
    if (!pass) { report(problem ? 'problem' : 'off'); return show('passForm', problem || 'This device isn’t syncing yet. Enter your sync passphrase to keep it in step with your other devices.'); }
    let t = viewer ? 'Read-only view of the synced tracker. ' : 'Connected. ';
    if (busy) { t += 'Syncing…'; report('busy'); }
    else if (problem) { t += problem; report('problem'); }
    else if (app.getPending().length) { t += 'Changes waiting to sync.'; report('pending'); }
    else if (lastSynced) { t += `Synced at ${time(lastSynced)}.`; report('ok', `Synced ${time(lastSynced)}`); }
    else report('busy');
    show('connectedBox', t);
  }

  $('passForm').addEventListener('submit', async e => {
    e.preventDefault();
    pass = $('pass').value;
    show('passForm', 'Checking…');
    try {
      await api('GET');                 // proves the passphrase before saving it
      localStorage.setItem(PASS, pass); $('pass').value = ''; problem = '';
      sync();
    } catch (err) {
      pass = '';
      problem = err.auth ? 'That passphrase didn’t match.' : `Couldn’t reach the server (${err.message}).`;
      showStatus();
    }
  });
  $('syncNow').addEventListener('click', () => sync());
  $('disconnect').addEventListener('click', () => {
    // Owner: local data stays on this device, and reconnecting picks up where it left off.
    // Viewer: the read-only copy is someone else's data, so it's cleared from this browser.
    if (viewer) { app.replaceState(app.fresh()); app.setPending([]); localStorage.removeItem(LINKED); viewer = false; app.setReadOnly(false); }
    pass = ''; localStorage.removeItem(PASS); problem = ''; showStatus();
  });
  $('useServer').addEventListener('click', async () => {
    try {
      const remote = await api('GET');
      app.replaceState(fromServer(remote)); app.setPending([]);
      localStorage.setItem(LINKED, '1'); asking = false; sync();
    } catch (err) { $('syncMsg').textContent = `Couldn’t load the synced data (${err.message}). Try again.`; }
  });
  $('useDevice').addEventListener('click', () => {
    app.setPending(['*']); localStorage.setItem(LINKED, '1'); asking = false; sync();
  });

  // Edits: wait for a short pause in typing/tapping, then sync. Also sync when the app comes back into view or back online.
  app.onChange = () => { if (!pass) return; clearTimeout(timer); timer = setTimeout(sync, 1200); showStatus(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  addEventListener('online', () => sync());

  // ---------- Sync ----------
  async function sync() {
    if (!pass || asking) return;
    if (busy) { again = true; return; }
    busy = true; problem = ''; showStatus();
    try {
      const remote = await api('GET');
      viewer = remote.role === 'viewer';
      if (viewer !== app.isReadOnly()) app.setReadOnly(viewer);   // lock or unlock the controls
      if (viewer) {
        // Read-only: always show exactly what's on the server, and never send anything back.
        app.replaceState(fromServer(remote)); app.setPending([]);
        lastSynced = new Date();
        return;
      }
      const remoteEmpty = !Object.keys(remote.weeks).length && Object.keys(ITEMS).every(n => !Object.keys(remote[n] || {}).length) && !remote.settings;
      if (localStorage.getItem(LINKED) !== '1') {
        // First sync on this device.
        if (remoteEmpty) app.setPending(['*']);                     // nothing synced yet: upload this device
        else if (app.hasUserData()) { asking = true; return; }      // both have data: ask (useServer / useDevice)
        else { app.replaceState(fromServer(remote)); app.setPending([]); }   // fresh device: take the synced data
        localStorage.setItem(LINKED, '1');
      } else {
        merge(remote);
      }
      await push();
      lastSynced = new Date();
    } catch (err) {
      console.warn('Sync failed:', err);
      if (err.auth) {
        // A read-only key that stopped working was revoked: clear the owner's data from this browser.
        if (viewer || app.isReadOnly()) { app.replaceState(app.fresh()); app.setPending([]); localStorage.removeItem(LINKED); viewer = false; app.setReadOnly(false); }
        pass = ''; localStorage.removeItem(PASS); problem = 'The passphrase was changed. Enter the new one.';
      }
      else problem = `Couldn’t sync (${err.message}). Your changes are saved here and will sync later.`;
    } finally {
      busy = false;
      showStatus();
      if (again) { again = false; sync(); }
    }
  }

  // Bring server changes into local data. A week edited here and not yet pushed keeps the newer of the two edits.
  function merge(remote) {
    const S = app.getState(), pending = new Set(app.getPending());
    if (pending.has('*')) return;                     // this device is about to replace the synced copy
    for (const [k, r] of Object.entries(remote.weeks)) {
      const local = S.weeks[k];
      if (pending.has(k) && local && (local.u || 0) >= (r.u || 0)) continue;   // ours is newer, push it
      S.weeks[k] = { plan: r.plan, s: r.s, d: r.d, sd: r.sd, r: r.r, note: r.note, u: r.u };
      pending.delete(k);
    }
    // Weeks gone from the server (another device restored a backup) and not edited here go away too.
    for (const k of Object.keys(S.weeks)) if (!(k in remote.weeks) && !pending.has(k)) delete S.weeks[k];
    // Urge sessions and food entries: same rule as weeks, keyed 'urge:<id>' / 'food:<id>' in the pending list.
    for (const [name, pre] of Object.entries(ITEMS)) {
      S[name] = S[name] || {};
      const remoteItems = remote[name] || {};
      for (const [id, r] of Object.entries(remoteItems)) {
        const k = pre + id, local = S[name][id];
        if (pending.has(k) && local && (local.u || 0) >= (r.u || 0)) continue;
        S[name][id] = { ...r };
        pending.delete(k);
      }
      for (const id of Object.keys(S[name])) if (!(id in remoteItems) && !pending.has(pre + id)) delete S[name][id];
    }
    const rs = remote.settings;
    if (rs && !(pending.has('settings') && (S.u || 0) >= (rs.u || 0))) {
      for (const k of SETTINGS) if (rs[k] !== undefined) S[k] = rs[k];
      S.u = rs.u; pending.delete('settings');
    }
    app.setPending([...pending]);
    app.save(); app.render();
  }

  // Send pending local edits. Keys edited again while the request was in flight stay pending for the next round.
  async function push() {
    const S = app.getState();
    let keys = app.getPending();
    if (!keys.length) return;
    const replace = keys.includes('*');
    if (replace) {
      // Skip weeks that are completely blank (render() creates these just by viewing a week).
      keys = ['settings', ...Object.keys(S.weeks).filter(k => { const w = S.weeks[k];
        return w.plan || w.note || (w.s || []).some(Boolean) || (w.d || []).some(Boolean); }),
        ...Object.entries(ITEMS).flatMap(([name, pre]) => Object.keys(S[name] || {}).map(id => pre + id))];
    }
    const sentU = {}, weeks = {}, items = Object.fromEntries(Object.keys(ITEMS).map(n => [n, {}]));
    for (const k of keys) {
      const it = itemOf(k);
      if (it) {
        const [name, id] = it, x = (S[name] || {})[id];
        if (!x) continue;
        if (!x.u) x.u = Date.now();
        sentU[k] = x.u;
        items[name][id] = { ...x };
        continue;
      }
      if (k === 'settings' || k === '*' || !S.weeks[k]) continue;
      const w = S.weeks[k];
      if (!w.u) w.u = Date.now();
      sentU[k] = w.u;
      weeks[k] = { plan: w.plan || null, s: seven(w.s), d: seven(w.d), sd: w.sd || null, r: w.r || null, note: w.note || '', u: w.u };
    }
    let settings;
    if (keys.includes('settings')) {
      if (!S.u) S.u = Date.now();
      sentU.settings = S.u;
      settings = { u: S.u }; for (const k of SETTINGS) settings[k] = S[k] ?? null;
    }
    await api('POST', { replace, weeks, ...items, settings });
    const now = app.getState();
    const uNow = k => { const it = itemOf(k); return (k === 'settings' ? now.u : it ? now[it[0]]?.[it[1]]?.u : now.weeks[k]?.u) || 0; };
    app.setPending(app.getPending().filter(k => {
      if (k === '*') return !replace;
      return !(k in sentU && uNow(k) === sentU[k]);
    }));
    app.save();
  }

  showStatus();
  sync();
}

// Server data -> the S shape index.html uses.
function fromServer(remote) {
  const weeks = {};
  for (const [k, r] of Object.entries(remote.weeks)) weeks[k] = { plan: r.plan, s: r.s, d: r.d, sd: r.sd, r: r.r, note: r.note, u: r.u };
  const out = { weeks };
  for (const name of Object.keys(ITEMS)) { out[name] = {}; for (const [id, r] of Object.entries(remote[name] || {})) out[name][id] = { ...r }; }
  const st = remote.settings;
  const set = { need: st?.need ?? 6, start: st?.start ?? '2026-11-30' };
  for (const k of SETTINGS.slice(2)) if (st?.[k] !== undefined && st?.[k] !== null) set[k] = st[k];
  return { ...set, u: st?.u || 0, ...out };
}

const seven = a => Array.from({ length: 7 }, (_, i) => !!(a || [])[i]);
