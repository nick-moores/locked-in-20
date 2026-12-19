/* journey.js: the "Your journey" card: totals since day one, every run so far, and starting the next one.
   Owns: the card's markup and CSS and the new-run form.
   Talks to: index.html calls window.journey.draw({ data, readOnly, today, name, maint, onStart, onRemove }) on every render.
     All the numbers come from progress.journey(); this file only draws them.
   A new run never moves or erases anything: it's a start date and targets laid over the same dated log. */
(function () {
  const P = globalThis.progress, $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = x => Math.round(x).toLocaleString('en-US'), lb1 = x => (Math.floor(Math.max(0, x) * 10 + 1e-9) / 10).toFixed(1);
  const day = (k, y) => new Date(k + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(y ? { year: 'numeric' } : {}) });
  const CSS = `
.jy-top{display:flex;align-items:center;gap:14px;margin-top:10px}
.jy-big{white-space:nowrap;font-stretch:112%;font-weight:800;font-size:clamp(44px,12vw,68px);line-height:1;font-variant-numeric:tabular-nums}
.jy-g{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px 10px;margin:18px 0 4px;padding:14px 0;border-block:1px solid var(--line)}
.jy-g b{display:block;font-stretch:112%;font-weight:800;font-size:24px;line-height:1.1;font-variant-numeric:tabular-nums}.jy-g span{font-size:14px;color:var(--mute)}
.jy-l{list-style:none;margin:0;padding:0}.jy-l li{padding:14px 0;border-bottom:1px solid var(--line)}
.jy-h{display:flex;gap:10px;align-items:center;justify-content:space-between}.jy-h strong{font-size:18px}
.jy-l .bank-bar{height:10px;margin:8px 0 6px}.jy-l .m .bank-bar span{background:var(--ok)}
.jy-l .now .pill{background:var(--red);color:var(--chalk)}
.jy-f{margin-top:12px;display:grid;gap:14px}.jy-f .set{gap:10px 16px}.jy-f input[type=number]{width:104px}
.jy-f input[type=text]{font:16px inherit;font-family:inherit;min-height:44px;padding:6px 10px;border-radius:10px;border:1.5px solid var(--line);background:var(--bg);color:var(--ink);width:min(100%,220px)}
.jy-f .seg{margin:0}.jy-rm{all:unset;cursor:pointer;color:var(--mute);font-size:14px;text-decoration:underline;min-height:32px}
.jy-rm:focus-visible{outline:3px solid var(--red);outline-offset:2px}
[data-readonly] .jy-new,[data-readonly] .jy-rm{display:none}`;
  let ctx = null, ready = false, kind = 'cut', sure = null;

  function item(q) {
    const tag = { now: 'Now', next: `Starts ${day(q.start)}`, done: 'Finished' }[q.status];
    const when = `${day(q.n === 1 ? P.add(q.baseDate, 0) : q.start, q.status === 'done')} – ${q.status === 'done' ? day(q.end, true) : 'now'}`;
    const line = q.status === 'next' ? `${num(q.target)} calories and ${q.protein.min} g protein a day`
      : q.kind === 'cut' ? `${lb1(q.lb)} of ${num(q.goal / P.KCAL_PER_LB)} lb · ${q.tokens} token${q.tokens === 1 ? '' : 's'} · ${q.prs} PR${q.prs === 1 ? '' : 's'}`
      : `${q.prs} PR${q.prs === 1 ? '' : 's'} · ${q.tokens} token${q.tokens === 1 ? '' : 's'}${q.logged ? ` · averaging ${num(q.avgCal)} cal and ${num(q.avgP)} g protein` : ''}`;
    const pct = q.kind === 'cut' ? q.pct : Math.min(100, q.tokens / 20 * 100);
    return `<li class="${q.status}${q.kind === 'build' ? ' m' : ''}"><div class="jy-h"><strong>${esc(q.name)}</strong><span class="pill">${tag}</span></div>
      <div class="note">${P.KINDS[q.kind].label}${q.status === 'next' ? '' : ' · ' + when}</div>
      ${q.status === 'next' ? '' : `<div class="bank-bar" role="img" aria-label="${Math.round(pct)} percent"><span style="width:${pct}%"></span></div>`}
      <div>${line}</div>
      ${q.n > 1 ? `<button type="button" class="jy-rm" data-id="${q.id}">${sure === q.id ? 'Tap again to remove this run. Your food, weeks, and lifts stay.' : 'Remove this run'}</button>` : ''}</li>`;
  }
  function build() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    $('journeyCard').insertAdjacentHTML('beforeend', `<div id="jyBody"></div><div class="jy-new" style="margin-top:16px">
      <button class="btn" type="button" id="jyToggle" aria-expanded="false">Start a new run</button>
      <form class="jy-f" id="jyForm" hidden autocomplete="off">
        <div class="seg" role="group" aria-label="Kind of run"><button type="button" data-kind="cut">Fat loss</button><button type="button" data-kind="build">Build muscle</button></div>
        <div class="set"><label>Name <input type="text" id="jyName" maxlength="40"></label><label>Starts <input type="date" id="jyStart"></label></div>
        <div class="set"><label id="jyLbL">Fat to lose (lb) <input type="number" id="jyLb" min="1" max="200" step="1"></label><label>Calories a day <input type="number" id="jyCal" min="800" max="10000" step="1"></label></div>
        <div class="set"><label>Maintenance <input type="number" id="jyMaint" min="1000" max="10000" step="1"></label><label>Protein (g) <input type="number" id="jyP" min="1" max="500" step="1"></label></div>
        <p class="note" style="margin:0" id="jySay"></p>
        <div class="set"><button class="btn">Start it</button><span class="note" id="jyMsg" role="status"></span></div>
      </form></div>`);
    $('jyToggle').addEventListener('click', () => { const f = $('jyForm'), o = f.hidden; f.hidden = !o; $('jyToggle').setAttribute('aria-expanded', o); $('jyToggle').textContent = o ? 'Close' : 'Start a new run'; if (o) fill('cut'); });
    $('jyForm').addEventListener('click', e => { const b = e.target.closest('[data-kind]'); if (b) fill(b.dataset.kind); });
    $('jyBody').addEventListener('click', e => { const b = e.target.closest('.jy-rm'); if (!b || ctx.readOnly) return;
      if (sure === b.dataset.id) { sure = null; ctx.onRemove(b.dataset.id); } else { sure = b.dataset.id; draw(ctx); } });
    $('jyForm').addEventListener('submit', e => { e.preventDefault(); if (ctx.readOnly) return;
      const start = $('jyStart').value && P.monday($('jyStart').value), last = ctx.data.quests[ctx.data.quests.length - 1];
      if (!start) return void ($('jyMsg').textContent = 'Pick a start date.');
      if (start <= last.start) return void ($('jyMsg').textContent = `It has to start after ${last.name} did (${day(last.start, true)}).`);
      const q = P.cleanQuest({ kind, name: $('jyName').value, start, target: $('jyCal').value, maint: $('jyMaint').value, pmin: $('jyP').value, goal: kind === 'cut' ? ($('jyLb').value || 20) * P.KCAL_PER_LB : null });
      $('jyForm').hidden = true; $('jyToggle').textContent = 'Start a new run'; $('jyToggle').setAttribute('aria-expanded', false); $('jyMsg').textContent = '';
      ctx.onStart(q); });
    ready = true;
  }
  function fill(k) {
    kind = k; const d = P.KINDS[k];
    for (const b of $('jyForm').querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', b.dataset.kind === k);
    const nextMon = P.add(P.monday(ctx.today), 7);
    $('jyName').value = ctx.name(k); $('jyStart').value = nextMon; $('jyCal').value = d.target; $('jyP').value = d.pmin; $('jyMaint').value = ctx.maint; $('jyLb').value = 20;
    $('jyLbL').hidden = k !== 'cut';
    $('jySay').textContent = `Runs start on a Monday. ${k === 'cut' ? 'You get 20 empty tokens and a fresh deficit bank.' : 'You get 20 empty tokens, and PRs and protein take the place of the deficit bank.'} Everything so far stays in your totals.`;
  }
  function draw(c) {
    ctx = c; if (!ready) build();
    const j = c.data;
    $('jyBody').innerHTML = `<p class="note" style="margin:6px 0 0">Since ${day(j.since, true)} · day ${j.day}</p>
      <div class="jy-top"><span class="jy-big">${lb1(j.lb)} lb</span><span>of fat burned<br><span class="note">${num(Math.floor(j.cals))} calories banked</span></span></div>
      <div class="jy-g"><div><b>${j.tokens}</b><span>tokens</span></div><div><b>${j.rung}</b><span>days rung</span></div><div><b>${j.prs}</b><span>lift PRs</span></div>
        <div><b>${j.strength}</b><span>lift and cross-train sessions</span></div><div><b>${j.cardio}</b><span>conditioning sessions</span></div><div><b>${j.miles}</b><span>miles run</span></div></div>
      <ul class="jy-l">${j.quests.slice().reverse().map(item).join('')}</ul>
      ${j.quests.some(q => q.kind === 'build') ? '<p class="note">Fat burned counts fat loss runs only. Eating more on a muscle run isn’t subtracted, because a calorie log can’t tell muscle from fat.</p>' : ''}`;
  }
  window.journey = { draw };
})();
