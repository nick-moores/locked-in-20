/* lifts.js: the "Lifts" card: a trophy shelf of records, the form to add a set, and the PR moments.
   Owns: the card's markup and CSS, the form, each lift's history, and which PRs this device has already celebrated.
   Talks to: index.html calls window.lifts.draw({ recs, readOnly, today, onAdd, onDelete }) on every render and
     window.lifts.maybeReveal(recs) when the data is fresh. What counts as a PR is decided in progress.js.
   Heaviest weight and best estimated max get the gong. A rep PR gets a quieter flash, so the gong stays special. */
(function () {
  const P = globalThis.progress, SEEN = 'locked-in-20-pr-seen', $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const day = k => new Date(k + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const five = x => Math.round(x / 5) * 5;                 // an estimate shown to the pound would look more exact than it is
  const KIND = { weight: 'Heaviest yet', max: 'Best estimated max', reps: 'Rep PR' };
  const CSS = `
.lf-list{list-style:none;padding:0;margin:14px 0 0;display:grid;gap:10px}
.lf-list>li{border:1px solid var(--line);border-radius:14px;overflow:hidden}
.lf-b{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;padding:12px 14px;align-items:baseline}
.lf-b:focus-visible{outline:3px solid var(--red);outline-offset:-3px;border-radius:14px}
.lf-n{font-weight:700}.lf-w{text-align:right;font-stretch:112%;font-weight:800;font-size:22px;font-variant-numeric:tabular-nums;white-space:nowrap}
.lf-s{font-size:14px;color:var(--mute)}.lf-x{font-size:14px;color:var(--mute);text-align:right}
.lf-pr{color:var(--ok);font-weight:700}
.lf-h{list-style:none;margin:0;padding:0 14px 10px}
.lf-h li{display:flex;gap:10px;align-items:center;border-top:1px solid var(--line);padding:8px 0;font-size:15px}
.lf-h li>span{flex:1}.lf-h small{color:var(--mute)}
.lf-f{margin-top:10px;border-top:1px solid var(--line);padding-top:14px;display:grid;gap:12px}
.lf-f .set{gap:10px}.lf-f select,.lf-f input[type=text]{font:16px inherit;font-family:inherit;min-height:44px;padding:6px 10px;border-radius:10px;border:1.5px solid var(--line);background:var(--bg);color:var(--ink);max-width:100%}
.lf-f input[type=number]{width:92px}.lf-f input[type=checkbox]{width:22px;height:22px;accent-color:var(--red)}
.lf-flash{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:45;background:var(--ok);color:var(--card);font-weight:800;padding:12px 20px;border-radius:99px;box-shadow:0 8px 24px rgba(0,0,0,.3);width:max-content;max-width:calc(100vw - 32px);text-align:center}
.lf-flash[hidden]{display:none}
[data-readonly] .lf-add,[data-readonly] .lf-h .fdel{display:none}
@media(prefers-reduced-motion:no-preference){.lf-flash{animation:lf-up .3s ease-out}@keyframes lf-up{from{transform:translate(-50%,20px);opacity:0}}}`;
  let ctx = null, open = null, ready = false, timer = null;

  const row = r => {
    const last = r.sets.filter(s => s.pr).pop(), on = open === r.key;
    return `<li><button type="button" class="lf-b" data-key="${esc(r.key)}" aria-expanded="${on}">
      <span class="lf-n">${esc(r.name)}</span><span class="lf-w">${P.setText(r.best)}</span>
      <span class="lf-s">${last ? `<span class="lf-pr">🏆 ${r.prs} PR${r.prs > 1 ? 's' : ''}</span> · last ${day(last.date)}` : `Baseline · ${day(r.best.date)}`}</span>
      <span class="lf-x">${r.max ? `max ≈ ${five(r.max)}` : ''}</span></button>
      ${on ? `<ul class="lf-h"><li><span><b>Next PR: ${P.setText({ ...r.next, hand: r.hand })}</b></span></li>${r.sets.slice().reverse().slice(0, 12).map(s => `<li><small>${day(s.date)}</small><span>${P.setText(s)} ${s.pr ? `<b class="lf-pr">${KIND[s.pr]}</b>` : s.base ? '<small>baseline</small>' : ''}</span>
        <button type="button" class="fdel" data-id="${s.id}" aria-label="Delete ${esc(r.name)} ${P.setText(s)}">×</button></li>`).join('')}</ul>` : ''}</li>`;
  };
  function build() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    $('liftCard').insertAdjacentHTML('beforeend', `<div id="lfBody"></div>
      <div class="lf-add" style="margin-top:14px"><button class="btn" type="button" id="lfToggle" aria-expanded="false">+ Add a set</button>
      <form class="lf-f" id="lfForm" hidden autocomplete="off">
        <div class="set"><label>Lift <select id="lfLift"></select></label><input type="text" id="lfNew" maxlength="40" placeholder="Name of the lift" aria-label="Name of the lift" hidden></div>
        <div class="set"><label><input type="number" id="lfW" min="0.5" max="2000" step="any" inputmode="decimal" aria-label="Weight in pounds"> lb</label>
          <label>× <input type="number" id="lfR" min="1" max="100" step="1" inputmode="numeric" aria-label="Reps"> reps</label></div>
        <div class="set"><label><input type="checkbox" id="lfHand"> per hand</label><label>on <input type="date" id="lfDate"></label></div>
        <div class="set"><button class="btn">Add set</button><span class="note" id="lfMsg" role="status"></span></div>
      </form></div>`);
    const flash = document.createElement('div'); flash.className = 'lf-flash'; flash.id = 'lfFlash'; flash.hidden = true; flash.setAttribute('role', 'status'); document.body.appendChild(flash);
    $('lfToggle').addEventListener('click', () => { const f = $('lfForm'), o = f.hidden; f.hidden = !o; $('lfToggle').setAttribute('aria-expanded', o); $('lfToggle').textContent = o ? 'Close' : '+ Add a set';
      if (o) { $('lfDate').value = ctx.today; pick(); } });
    $('lfLift').addEventListener('change', pick);
    $('lfBody').addEventListener('click', e => {
      const d = e.target.closest('.fdel'); if (d) { if (!ctx.readOnly) ctx.onDelete(d.dataset.id); return; }
      const b = e.target.closest('.lf-b'); if (b) { open = open === b.dataset.key ? null : b.dataset.key; draw(ctx); } });
    $('lfForm').addEventListener('submit', e => { e.preventDefault(); if (ctx.readOnly) return;
      const name = $('lfLift').value === '+' ? $('lfNew').value.trim() : $('lfLift').value, msg = t => { $('lfMsg').textContent = t; };
      const set = P.cleanLift({ lift: name, w: $('lfW').value, reps: $('lfR').value, hand: $('lfHand').checked, date: $('lfDate').value || ctx.today, t: Date.now() });
      if (!P.fold(name)) return msg('Name the lift.');
      if (!set) return msg('Add a weight and reps.');
      if (set.date > ctx.today) return msg('That date hasn’t happened yet.');
      msg(`Added ${P.setText(set)}.`); ctx.onAdd(set); });
    ready = true;
  }
  // Picking a lift fills in your best set, so a PR is usually one tap on the reps away.
  function pick() {
    const v = $('lfLift').value, r = ctx.recs.find(x => x.key === P.fold(v)), c = P.inCatalog(v);
    $('lfNew').hidden = v !== '+'; $('lfW').value = r ? r.best.w : ''; $('lfR').value = r ? r.best.reps : ''; $('lfHand').checked = r ? r.hand : !!(c && c.hand); $('lfMsg').textContent = '';
  }
  function draw(c) {
    ctx = c; if (!ready) build();
    const n = c.recs.reduce((t, r) => t + r.prs, 0);
    $('lfBody').innerHTML = c.recs.length
      ? `<p class="note" style="margin:6px 0 0">${n ? `${n} PR${n > 1 ? 's' : ''} so far. ` : 'Your baselines are set. One more rep on any of them is a PR. '}Tap a lift for its history.</p><ul class="lf-list">${c.recs.map(row).join('')}</ul>
        <p class="note">Max is estimated from your best set, so read it as a trend, not a weight to go try.</p>`
      : '<p class="note" style="margin-top:12px">No lifts yet. Add a set here, or tell Claude “bench 135 for 8”. The first set of each lift is your baseline.</p>';
    const names = [...P.CATALOG.map(x => x.name), ...c.recs.filter(r => !P.inCatalog(r.key)).map(r => r.name)], keep = $('lfLift').value;
    $('lfLift').innerHTML = names.map(x => `<option>${esc(x)}</option>`).join('') + '<option value="+">Another lift…</option>';
    if (keep) $('lfLift').value = keep;
  }

  const seen = { get() { try { const v = localStorage.getItem(SEEN); return v === null ? null : +v; } catch (e) { return 0; } }, set(v) { try { localStorage.setItem(SEEN, String(v)); } catch (e) {} } };
  const detail = (r, s) => `${KIND[s.pr]}: ${P.setText(s)}${s.hand ? ' (per hand)' : ''}.${s.est && s.reps > 1 ? `\nEstimated max ≈ ${five(s.est)} lb.` : ''}\nNext: ${P.setText({ ...r.next, hand: r.hand })}.`;
  function flash(text) { const f = $('lfFlash'); f.textContent = text; f.hidden = true; void f.offsetWidth; f.hidden = false; clearTimeout(timer); timer = setTimeout(() => { f.hidden = true; }, 3500); }
  // Right after a set is added on this device.
  function celebrate(recs, id) {
    for (const r of recs) { const s = r.sets.find(x => x.id === id); if (!s || !s.pr) continue;
      seen.set(Math.max(seen.get() || 0, s.t));
      if (s.pr === 'reps') flash(`${r.name} rep PR: ${P.setText(s)} 💪`);
      else if (window.ringGong) window.ringGong({ title: 'PR!', detail: `${r.name}\n${detail(r, s)}` });
      return true; }
    return false;
  }
  // PRs logged elsewhere (Claude, another device) since this device last looked: show the newest once.
  function maybeReveal(recs) {
    const all = recs.flatMap(r => r.sets.filter(s => s.pr).map(s => ({ r, s }))).sort((a, b) => a.s.t - b.s.t), was = seen.get();
    const top = all.length ? all[all.length - 1].s.t : 0;
    if (was === null) { seen.set(top); return false; }          // first visit: don't replay old PRs
    const fresh = all.filter(x => x.s.t > was);
    if (!fresh.length) return false;
    seen.set(top);
    const big = fresh.filter(x => x.s.pr !== 'reps').pop(), more = fresh.length > 1 ? `\n${fresh.length} PRs since you last looked.` : '';
    if (big && window.milestones) window.milestones.celebrate({ emoji: '🏆', title: `${big.r.name} PR!`, detail: (detail(big.r, big.s) + more).replace(/\n/g, ' ') });
    else { const x = fresh[fresh.length - 1]; flash(`${x.r.name} rep PR: ${P.setText(x.s)} 💪`); }
    return true;
  }
  window.lifts = { draw, celebrate, maybeReveal };
})();
