/* rest.js: the Rest row in the week card, and the quiet counterpart to gong.js.
   The gong is a strike; rest is the silence after it (ma, 間). So there's no sound, confetti, or score here:
   hold a circle for one slow breath and a brushstroke ring (an ensō) draws itself while you do.
   Owns: the ring, the press-and-hold gesture, the line under the row, and their styles.
   Talks to: index.html only. It calls window.rest.draw({ days, readOnly, onSet, onNote }) on every render(), and uses
   window.rest.mark() for the small ring in the week recap (recap.js). Saving and the rules live in index.html. */
(() => {
  const HOLD = 3000;   // ms: one slow breath
  const STEADY = 10;   // px: moving further than this lets go

  // Three overlapping strokes, slightly off-center from each other, so the line swells and thins like a brush.
  // [center x, center y, radius, width, length (% of the circle), opacity]. Each stops short, leaving the gap open.
  const STROKES = [[20, 20, 15.6, 2, 92, 1], [20.9, 20.3, 15.2, 3, 64, 1], [19.3, 20.5, 16.1, .9, 95, .6]];
  const ring = () => `<svg viewBox="0 0 40 40" aria-hidden="true"><circle class="rst-o" cx="20" cy="20" r="15.5"/>${STROKES.map(([x, y, r, w, len, o]) =>
    `<circle class="rst-b" cx="${x}" cy="${y}" r="${r}" pathLength="100" stroke-width="${w}" stroke-opacity="${o}" style="--len:${len}" stroke-dasharray="${len} 200" transform="rotate(118 20 20)"/>`).join('')}</svg>`;

  const CSS = `
.rsts{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.rst{min-height:48px;padding:0;border:0;border-radius:12px;background:none;color:var(--mute);cursor:pointer;display:grid;place-items:center;
  -webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.rst svg,.rst-mini svg{display:block;width:min(40px,100%);overflow:visible;pointer-events:none}
.rst:disabled{cursor:default;opacity:.4}
.rst-o{fill:none;stroke:var(--line);stroke-width:1.5}
.rst-b{fill:none;stroke:currentColor;stroke-linecap:round;stroke-dashoffset:var(--len);opacity:0;transition:opacity .5s,stroke-dashoffset 0s .5s}
.rst.on .rst-b,.rst-mini .rst-b{stroke-dashoffset:0;opacity:1}
.rst.on .rst-o,.rst-mini .rst-o{stroke:none}
.rst.on .rst-b{transition:stroke-dashoffset .5s}
.rst.hold .rst-b{opacity:1;stroke-dashoffset:0;transition:stroke-dashoffset ${HOLD}ms cubic-bezier(.45,.05,.55,.95)}
.rst.on.hold .rst-b{stroke-dashoffset:var(--len);transition:stroke-dashoffset ${HOLD}ms cubic-bezier(.45,.05,.55,.95),opacity .3s ${HOLD - 300}ms;opacity:0}
.rst-l{margin:6px 0 0;min-height:44px;display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center;font-size:15px;color:var(--mute)}
.rst-l input{flex:1 1 180px;min-height:44px;font:16px inherit;font-family:inherit;padding:6px 2px;border:0;border-bottom:1px solid var(--line);border-radius:0;background:none;color:var(--ink)}
.rst-mini{display:inline-block;width:15px;vertical-align:-2px;color:var(--mute)}
@media(prefers-reduced-motion:reduce){.rst .rst-b,.rst.hold .rst-b,.rst.on.hold .rst-b{transition:none}.rst.hold:not(.on) .rst-b{opacity:0}.rst.on.hold .rst-b{opacity:1;stroke-dashoffset:0}}`;

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const row = document.getElementById('rests'), line = document.getElementById('restLine');
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  let v = null;          // what index.html last asked us to draw
  let picked = null;     // the date whose line shows under the row
  let hint = '', hintAt = 0;   // a passing message, shown in place of the line, and when it appeared
  const say = t => { hint = t; hintAt = Date.now(); };
  let held = null;       // { el, date, x, y, timer } while a finger is down
  let done = null;       // the date a hold just finished on, until the finger lifts
  let touched = 0;       // when a pointer was last used, so its click isn't mistaken for the keyboard's

  const day = date => v.days.find(d => d.date === date);

  function drawRow() {
    if (held) return;    // a sync can redraw the page mid-breath: leave the stroke alone until it's done
    const focus = document.activeElement && row.contains(document.activeElement) ? document.activeElement.dataset.date : null;
    row.innerHTML = v.days.map(d => `<button type="button" class="rst${d.rest ? ' on' : ''}" data-date="${d.date}" aria-pressed="${d.rest}"${d.future ? ' disabled' : ''}
      aria-label="${esc(d.label)}: ${d.rest ? 'rest day' : 'not marked as rest'}${v.readOnly || d.future ? '' : d.rest ? '. Hold to remove' : '. Hold to mark as rest'}">${ring()}</button>`).join('');
    if (focus) { const b = row.querySelector(`[data-date="${focus}"]`); if (b) b.focus({ preventScroll: true }); }
  }
  function drawLine() {
    if (line.contains(document.activeElement) && document.activeElement.dataset.date === picked && day(picked)?.rest) return;   // don't redraw under someone typing
    if (hint) { line.textContent = hint; return; }
    const d = day(picked);
    if (!d || !d.rest) { line.textContent = v.readOnly ? '' : 'Hold for one breath.'; return; }
    line.innerHTML = `<span>${esc(d.name)}: Rested. Steps only.</span>` + (v.readOnly ? (d.note ? `<span>“${esc(d.note)}”</span>` : '')
      : `<input type="text" maxlength="200" data-date="${d.date}" value="${esc(d.note)}" placeholder="A few words, if you like" aria-label="Note for ${esc(d.label)}">`);
  }
  function draw(view) {
    const moved = !v || v.days[0].date !== view.days[0].date;
    v = view;
    if (moved || Date.now() - hintAt > 4000) hint = '';   // a background sync shouldn't cut a message short
    if (moved) { letGo(); picked = null; }
    if (!day(picked)?.rest) picked = (v.days.filter(d => d.rest).pop() || {}).date || null;   // the latest rest day this week
    drawRow(); drawLine();
  }

  // Mark or lift one day. index.html saves it and calls draw() again.
  function toggle(date) {
    const d = day(date);
    if (!d || d.future || v.readOnly) return;
    if (!d.rest && d.trained) { say('You trained this day.'); drawRow(); drawLine(); return; }
    hint = ''; picked = date;
    v.onSet(date, !d.rest);
  }
  function letGo() {
    if (!held) return;
    clearTimeout(held.timer); held.el.classList.remove('hold'); held = null;
  }

  row.addEventListener('pointerdown', e => {
    touched = Date.now(); done = null;
    const el = e.target.closest('.rst');
    if (!el || el.disabled || held || e.button > 0) return;
    const date = el.dataset.date, d = day(date);
    if (v.readOnly) return;
    if (!d.rest && d.trained) { say('You trained this day.'); drawLine(); return; }
    hint = '';
    el.classList.add('hold');
    held = { el, date, x: e.clientX, y: e.clientY, timer: setTimeout(() => { done = date; letGo(); if (navigator.vibrate) navigator.vibrate(12); toggle(date); }, HOLD) };
  });
  // On the window, so letting go anywhere counts.
  addEventListener('pointermove', e => { if (held && Math.hypot(e.clientX - held.x, e.clientY - held.y) > STEADY) { letGo(); drawRow(); } });
  for (const ev of ['pointerup', 'pointercancel', 'blur']) addEventListener(ev, () => { if (held) { touched = Date.now(); letGo(); } });
  row.addEventListener('contextmenu', e => e.preventDefault());

  row.addEventListener('click', e => {
    const el = e.target.closest('.rst');
    if (!el) return;
    const d = day(el.dataset.date);
    if (!d) return;
    if (e.detail === 0 && Date.now() - touched > 700) { toggle(d.date); return; }   // keyboard or screen reader: no hold needed
    if (d.date === done) { done = null; return; }                                   // the release after a finished hold
    // A quick tap changes nothing. It shows that day's line, or how to mark it.
    if (d.rest) { picked = d.date; hint = ''; }
    else if (!v.readOnly) say(d.trained ? 'You trained this day.' : 'Hold for one breath.');
    drawLine();
  });

  line.addEventListener('change', e => { if (e.target.matches('input')) v.onNote(e.target.dataset.date, e.target.value.trim()); });
  line.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); });

  window.rest = { draw, mark: () => `<span class="rst-mini" role="img" aria-label="Rest day">${ring()}</span>` };
})();
