/* milestones.js: "fat burned" as objects you can picture (a stick of butter, a pint glass, a bowling ball).
   Owns: the milestone ladder, the maths from the deficit bank's days to lb burned and unlock dates, the
   fat-burned block inside the Deficit bank card (stat, progress to the next object, butter counter, trophy
   shelf), and the full-screen reveal with confetti when a new object is reached.
   Talks to: index.html calls window.milestones.compute(bank, opts), .html(m), .afterRender(m, {fresh}) and
   .maybeReveal(m, {held}). It reads no tracker data itself. lib/mcp.js has a copy of LADDER for Claude;
   keep the two lists the same.
   This is calories-based fat burned (3,500 kcal per lb), not scale weight. */
(function () {
  const KCAL_PER_LB = 3500, ML_PER_LB = 453.6 / 0.9;        // body fat is about 0.9 g/mL, so 1 lb ≈ 504 mL
  const SEEN = 'locked-in-20-ms-seen', BUTTER = 'locked-in-20-butter';
  // At (lb) · object · emoji. Volumes come from ML_PER_LB; objects are picked to be easy to picture.
  const LADDER = [
    [0.25, 'a stick of butter', '🧈'], [0.5, 'a mug of coffee', '☕'], [1, 'a pint glass', '🍺'],
    [2, 'a 32 oz Nalgene', '💧'], [3, 'a magnum of wine', '🍾'], [4, 'a 2-liter soda bottle', '🥤'],
    [5, 'a big cantaloupe', '🍈'], [8, 'a gallon milk jug', '🥛'], [10, 'a bowling ball', '🎳'],
    [15, 'a basketball', '🏀'], [20, 'a big summer watermelon', '🍉'],
  ].map(([lb, object, emoji]) => ({ lb, object, emoji, ml: Math.round(lb * ML_PER_LB) }));

  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
                  set(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) {} } };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lb1 = x => (Math.floor(x * 10) / 10).toFixed(1);       // one decimal, never rounded up past a milestone
  const lbUp = x => (Math.ceil(x * 10 - 1e-9) / 10).toFixed(1); // distances still to go round up, never claim less
  const day = k => new Date(k + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  // bank: deficitBank() from index.html ({ goal, done, days:[{k, logged, def}] }); start: { baseDate, baseLeft }.
  // Unlock dates come from the running total day by day. An unlock is never taken back: a surplus day that
  // dips the total keeps it, because it uses the highest total reached so far.
  function compute(bank, start) {
    let done = bank.goal - start.baseLeft, best = Math.max(0, done);
    const unlocked = {};
    for (const m of LADDER) if (best >= m.lb * KCAL_PER_LB) unlocked[m.lb] = start.baseDate;
    for (const d of bank.days) {
      if (!d.logged) continue;
      done += d.def; best = Math.max(best, done);
      for (const m of LADDER) if (!unlocked[m.lb] && best >= m.lb * KCAL_PER_LB) unlocked[m.lb] = d.k;
    }
    const lb = Math.max(0, bank.done) / KCAL_PER_LB;           // the stat shows the true current number
    const reached = LADDER.filter(m => unlocked[m.lb]);
    const current = reached[reached.length - 1] || null, next = LADDER.find(m => !unlocked[m.lb]) || null;
    const prev = current ? current.lb : 0;
    return { lb, ml: Math.round(lb * ML_PER_LB), current, next, unlocked, reached,
      toNext: next ? Math.max(0, next.lb - lb) : 0,
      pct: next ? Math.max(0, Math.min(100, (lb - prev) / (next.lb - prev) * 100)) : 100,
      sticks: Math.floor(best / KCAL_PER_LB / 0.25), goalLb: bank.goal / KCAL_PER_LB };
  }

  let last = null;   // the latest compute() result drawn by html(), for replaying a trophy's reveal
  function html(m) {
    last = m;
    const head = m.lb >= m.goalLb
      ? `Goal reached: ${LADDER[LADDER.length - 1].object} plus ${lb1(m.lb - m.goalLb)} lb.`
      : m.current ? `Past ${esc(m.current.object)}.` : 'Your first object is a stick of butter.';
    const shelf = LADDER.map(t => {
      const on = m.unlocked[t.lb];
      return `<li class="${on ? 'got' : ''}"${on ? ` data-lb="${t.lb}" role="button" tabindex="0" aria-label="${esc(t.object)}, reached ${day(on)}. Replay the celebration."` : ''}><span class="ms-e" aria-hidden="true">${t.emoji}</span><b>${esc(t.object)}</b>
        <small>${on ? `${t.lb} lb · ${day(on)}` : `${lbUp(Math.max(0.1, t.lb - m.lb))} lb to go`}</small></li>`;
    }).join('');
    return `<div class="ms">
      <div class="ms-stat"><span class="ms-big">${m.current ? m.current.emoji : '🔥'} ${lb1(m.lb)} lb</span> <span class="ms-unit">of fat burned</span></div>
      <div class="ms-sub">${head}${m.next ? ` ${lbUp(m.toNext)} lb to ${esc(m.next.object)} ${m.next.emoji}` : ''}</div>
      ${m.next ? `<div class="bank-bar ms-bar" role="img" aria-label="${Math.round(m.pct)} percent of the way to ${esc(m.next.object)}"><span style="width:${m.pct}%"></span></div>` : ''}
      <div class="ms-butter" id="msButter">🧈 ${m.sticks} stick${m.sticks === 1 ? '' : 's'} of butter burned</div>
      <details class="ms-shelf"><summary>Trophy shelf · ${m.reached.length} of ${LADDER.length}</summary><ul>${shelf}</ul></details>
      <p class="note ms-note">Fat burned from your calorie log (3,500 cal per lb), not a weigh-in. Today counts once you ring the gong.</p></div>`;
  }

  // A quiet pulse on the butter line when a new stick has been added since this device last looked.
  // fresh: false while the page is still showing this browser's saved copy before sync. Lowering SEEN from that
  // could make the device forget a milestone it really revealed (and reveal it again), so only fresh data lowers it.
  function afterRender(m, { fresh = true } = {}) {
    const top = m.reached.length ? m.reached[m.reached.length - 1].lb : 0;
    if (fresh && (+store.get(SEEN) || 0) > top) store.set(SEEN, top);
    const was = +store.get(BUTTER) || 0;
    if (m.sticks > was && was > 0) { const el = document.getElementById('msButter'); if (el) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); } }
    if (m.sticks !== was) store.set(BUTTER, m.sticks);
  }

  // The newest object reached that this device hasn't revealed yet (only the highest one if several).
  const pending = m => { const seen = +store.get(SEEN) || 0, r = m.reached.filter(t => t.lb > seen); return r[r.length - 1] || null; };

  let ov = null, after = null;   // after: called once when the overlay is closed
  function overlay() {
    if (ov) return ov;
    const st = document.createElement('style');
    st.textContent = `
.ms-ov{position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;
  padding:24px;text-align:center;background:radial-gradient(circle at 50% 40%,#2f6b3a,#123018 70%);color:#fff;overflow:hidden;cursor:pointer}
.ms-ov[hidden]{display:none}
.ms-ov .ms-obj{font-size:min(38vw,190px);line-height:1;animation:ms-pop .9s cubic-bezier(.2,1.6,.4,1) both}
.ms-ov .ms-t{font-weight:800;font-size:clamp(28px,8vw,46px);line-height:1.1;max-width:16ch;animation:ms-up .6s .25s both}
.ms-ov .ms-d{font-size:clamp(17px,4.6vw,21px);opacity:.92;max-width:30ch;animation:ms-up .6s .4s both}
.ms-ov .ms-tap{font-size:14px;opacity:.7;margin-top:12px}
.ms-ov i{position:absolute;top:-12px;width:10px;height:16px;border-radius:2px;animation:ms-fall linear forwards}
@keyframes ms-pop{0%{transform:scale(.2) rotate(-20deg);opacity:0}100%{transform:none;opacity:1}}
@keyframes ms-up{0%{transform:translateY(16px);opacity:0}100%{transform:none;opacity:1}}
@keyframes ms-fall{to{transform:translateY(110vh) rotate(720deg)}}
@media (prefers-reduced-motion:reduce){.ms-ov *{animation:none!important}.ms-ov i{display:none}}`;
    document.head.appendChild(st);
    ov = document.createElement('div');
    ov.className = 'ms-ov'; ov.hidden = true; ov.setAttribute('role', 'status'); ov.setAttribute('aria-live', 'assertive');
    ov.addEventListener('click', () => { ov.hidden = true; const f = after; after = null; if (f) f(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && ov && !ov.hidden) ov.hidden = true; });
    document.body.appendChild(ov);
    return ov;
  }
  // A card on the confetti overlay: { emoji, title, detail, onClose }. Used for milestones and token tiers.
  function show({ emoji, title, detail, onClose = null }) {
    const el = overlay(), colors = ['#f6c344', '#ff7a59', '#7bd88f', '#6cc4ff', '#ffffff', '#e58cff'];
    const confetti = Array.from({ length: 48 }, (_, i) =>
      `<i style="left:${(i * 37) % 100}%;background:${colors[i % colors.length]};animation-duration:${2.4 + (i % 7) * 0.35}s;animation-delay:${(i % 9) * 0.12}s"></i>`).join('');
    el.innerHTML = `${confetti}<div class="ms-obj" aria-hidden="true">${emoji}</div><div class="ms-t">${esc(title)}</div>
      <div class="ms-d">${esc(detail)}</div><div class="ms-tap">Tap to close</div>`;
    after = onClose; el.hidden = false;
    if (navigator.vibrate) navigator.vibrate([60, 40, 60, 40, 160]);
  }
  function reveal(t, m) {
    const el = overlay(), colors = ['#f6c344', '#ff7a59', '#7bd88f', '#6cc4ff', '#ffffff', '#e58cff'];
    const confetti = Array.from({ length: 48 }, (_, i) =>
      `<i style="left:${(i * 37) % 100}%;background:${colors[i % colors.length]};animation-duration:${2.4 + (i % 7) * 0.35}s;animation-delay:${(i % 9) * 0.12}s"></i>`).join('');
    el.innerHTML = `${confetti}<div class="ms-obj" aria-hidden="true">${t.emoji}</div>
      <div class="ms-t">You’ve burned ${esc(t.object)}!</div>
      <div class="ms-d">${t.lb} lb of fat, about ${t.ml.toLocaleString('en-US')} mL.${m.next ? ` Next up: ${esc(m.next.object)} ${m.next.emoji}` : ' That’s the goal. 🎉'}</div>
      <div class="ms-tap">Tap to close</div>`;
    el.hidden = false;
    if (navigator.vibrate) navigator.vibrate([60, 40, 60, 40, 160]);
  }

  // Tap (or Enter/Space on) a reached trophy on the shelf to see its reveal again. Replays never touch SEEN.
  function replay(lb) {
    const t = LADDER.find(x => x.lb === lb);
    if (!t || !last || !last.unlocked[lb]) return;
    const nx = LADDER[LADDER.indexOf(t) + 1];
    show({ emoji: t.emoji, title: `You burned ${t.object}!`,
      detail: `${t.lb} lb of fat, about ${t.ml.toLocaleString('en-US')} mL. Reached ${day(last.unlocked[lb])}.${nx ? ` Next on the shelf: ${nx.object} ${nx.emoji}` : ' That’s the goal. 🎉'}` });
  }
  const shelfItem = e => e.target.closest && e.target.closest('.ms-shelf li.got[data-lb]');
  document.addEventListener('click', e => { const li = shelfItem(e); if (li) replay(+li.dataset.lb); });
  document.addEventListener('keydown', e => { const li = shelfItem(e); if (li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); replay(+li.dataset.lb); } });

  // held: true during a Drop cloth week. The reveal waits for the next week that isn't one.
  function maybeReveal(m, { held = false } = {}) {
    if (held) return false;
    const t = pending(m);
    if (!t) return false;
    store.set(SEEN, t.lb);
    reveal(t, m);
    return true;
  }

  window.milestones = { LADDER, compute, html, afterRender, maybeReveal, celebrate: show, hasPending: m => !!pending(m) };
})();
