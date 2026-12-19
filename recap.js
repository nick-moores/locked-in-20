/* recap.js: the recap card for one week: an earned token's "how you crushed it", or any week from the Week log.
   Owns: the full-screen recap sheet (its markup, CSS and close behaviour).
   Talks to: index.html builds the numbers with weekRecap(k) and calls window.recap.open(data) when an earned
   token in the wallet, or a row of the Week log, is pressed and held. This file reads no tracker data itself and never writes any.

   data: { plan:'token'|'drop'|null, status:'past'|'current'|'future', n (token number, or undefined), tier:{name,emoji,cls}, range, earnedOn, spare, days:[{dow,date,cal,gong,rest,p}], gongs, need,
           lifts:[names], cond:[words], banked, lb, avgCal, avgP, pDays, logged, surfed, note, highlights:[...], next } */
(function () {
  const CSS = `
.rcp{position:fixed;inset:0;z-index:70;background:rgba(0,0,0,.6);display:grid;place-items:center;padding:14px;overflow:auto}
.rcp[hidden]{display:none}
.rcpc{background:var(--card);color:var(--ink);border-radius:20px;width:min(440px,100%);max-height:calc(100dvh - 28px);overflow:auto;box-shadow:0 16px 48px rgba(0,0,0,.4)}
.rcph{background:var(--red);color:var(--chalk);padding:22px 20px 18px;text-align:center;border-radius:20px 20px 0 0;
  background-image:repeating-linear-gradient(180deg,transparent 0 30px,rgba(255,255,255,.13) 30px 32px)}
.rcph .tok{width:92px;margin:0 auto 10px;font-size:34px;cursor:default}
.rcph.alt{background-color:#2f3a44}
.rcpe{width:92px;aspect-ratio:1;margin:0 auto 10px;border-radius:50%;border:2px dashed rgba(255,255,255,.6);display:grid;place-items:center;font-size:40px}
.rcpk{font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.9}
.rcpt{font-stretch:112%;font-weight:800;font-size:30px;line-height:1.05;margin:4px 0 6px}
.rcps{font-size:15px;opacity:.95}
.rcpb{padding:18px 20px 20px}
.rcpg{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.rcpg div{border:1px solid var(--line);border-radius:14px;padding:10px 12px}
.rcpg b{display:block;font-stretch:112%;font-weight:800;font-size:24px;line-height:1.1}
.rcpg span{font-size:13px;color:var(--mute)}
.rcpd{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;margin-top:16px;text-align:center}
.rcpd div{border-radius:10px;padding:6px 0;background:var(--bg);font-size:12px;line-height:1.3}
.rcpd div.g{background:var(--okbg);color:var(--ok)}
.rcpd b{display:block;font-size:13px}
.rcpd i{display:block;font-style:normal;font-size:15px}
.rcph3{font-size:14px;font-weight:700;color:var(--mute);margin:18px 0 6px}
.rcpl{margin:0;padding:0;list-style:none;display:grid;gap:6px}
.rcpl li{padding-left:26px;position:relative}
.rcpl li::before{content:"✓";position:absolute;left:4px;font-weight:800;color:var(--ok)}
.rcpw{font-size:15px}
.rcpn{margin:14px 0 0;padding:10px 12px;border-left:3px solid var(--red);background:var(--bg);border-radius:0 10px 10px 0;font-style:italic}
.rcpf{margin-top:16px;font-size:14px;color:var(--mute);text-align:center}
.rcpx{display:block;width:100%;margin-top:14px;min-height:48px;border-radius:12px;border:0;background:var(--ink);color:var(--card);font-weight:700;cursor:pointer}
@media(prefers-reduced-motion:no-preference){.rcp:not([hidden]) .rcpc{animation:rcp-in .28s ease-out}
  @keyframes rcp-in{from{transform:translateY(24px) scale(.97);opacity:0}to{transform:none;opacity:1}}}`;

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = x => Math.round(x).toLocaleString('en-US');
  let el = null, back = null;

  function sheet() {
    if (el) return el;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    el = document.createElement('div');
    el.className = 'rcp'; el.hidden = true;
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Week recap');
    el.addEventListener('click', e => { if (e.target === el || e.target.closest('.rcpx')) close(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && el && !el.hidden) close(); });
    document.body.appendChild(el);
    return el;
  }

  // A different cheer for each token, so the recaps don't all read the same.
  const HEADS = ['You crushed it.', 'Locked. In.', 'That’s how it’s done.', 'One more pound, gone.', 'Clean week.',
    'Nothing missed.', 'Showed up, every time.', 'Another one in the wallet.'];

  // What the top of the sheet says for a week that isn't an earned token. Honest, and kind about Drop cloth weeks:
  // during birthdays and holidays, still showing up is the win.
  function heading(d) {
    if (d.n) return { kicker: `Token #${d.n} · ${d.tier.name} ${d.tier.emoji}`, title: HEADS[(d.n - 1) % HEADS.length], emoji: null };
    const so = d.status === 'current' ? ' so far' : '';
    if (d.status === 'future') return { kicker: d.plan === 'drop' ? 'Drop cloth week' : d.plan === 'token' ? 'Lock-in week' : 'Upcoming week', title: 'Not here yet.', emoji: '📅' };
    if (d.plan === 'drop') {
      if (d.gongs >= 5) return { kicker: 'Drop cloth week' + so, title: 'Still in the game.', emoji: '🔥' };
      if (d.logged) return { kicker: 'Drop cloth week' + so, title: 'Life happened. You kept going.', emoji: '🧭' };
      return { kicker: 'Drop cloth week', title: 'A week off. That was the plan.', emoji: '🛋️' };
    }
    if (d.plan === 'token') return d.status === 'current'
      ? { kicker: 'Lock-in week so far', title: 'Still in play.', emoji: '⏳' }
      : { kicker: 'Lock-in week', title: 'Not this one. The next one.', emoji: '💪' };
    return { kicker: 'Week' + so, title: 'The week at a glance.', emoji: '📋' };
  }

  function open(d) {
    const s = sheet(), h = heading(d);
    back = document.activeElement;
    const banked = d.banked == null ? null : d.banked;
    const stats = [
      banked != null ? [`🔥 ${banked >= 0 ? num(banked) : '−' + num(-banked)}`, `cal banked${d.logged < 7 ? ` (${d.logged} days logged)` : ''}`] : null,
      banked != null && banked > 0 ? [`${(Math.floor(banked / 350) / 10).toFixed(1)} lb`, 'of fat burned'] : null,
      [`🔔 ${d.gongs}/7`, `days at ${d.target || '1,800'}`],
      [`💪 ${d.sessions}`, `sessions done`],
      d.avgP != null ? [`${num(d.avgP)} g`, `avg protein · goal hit ${d.pDays}/${d.logged}`] : null,
      d.avgCal != null ? [`${num(d.avgCal)}`, 'avg cal a day'] : null,
    ].filter(Boolean).slice(0, 6);
    s.innerHTML = `<div class="rcpc">
      <div class="rcph${d.n ? '' : ' alt'}">
        ${d.n ? `<div class="tok ${esc(d.tier.cls)} on" aria-hidden="true">${d.tier.cls === 'plat' ? '🏆' : d.n}</div>` : `<div class="rcpe" aria-hidden="true">${h.emoji}</div>`}
        <div class="rcpk">${esc(h.kicker)}</div>
        <div class="rcpt">${esc(h.title)}</div>
        <div class="rcps">Week of ${esc(d.range)}${d.earnedOn ? `<br>Locked in on ${esc(d.earnedOn)}${d.spare ? `, with ${d.spare} day${d.spare > 1 ? 's' : ''} to spare` : ''}` : ''}</div>
      </div>
      <div class="rcpb">
        <div class="rcpg">${stats.map(([b, t]) => `<div><b>${b}</b><span>${t}</span></div>`).join('')}</div>
        <div class="rcpd" aria-label="Day by day">${d.days.map(x => `<div class="${x.gong ? 'g' : ''}"><b>${x.dow}</b><i>${x.gong ? '🔔' : x.rest ? '' : '·'}${x.rest && window.rest ? window.rest.mark() : ''}</i>${x.cal != null ? num(x.cal) : '–'}</div>`).join('')}</div>
        ${d.highlights.length ? `<div class="rcph3">${d.n || d.gongs >= 5 ? 'How you crushed it' : 'What went well'}</div><ul class="rcpl">${d.highlights.map(h => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
        <div class="rcph3">The work</div>
        <div class="rcpw">${d.lifts.length || d.cond.length ? `${esc(d.lifts.join(' · '))}${d.lifts.length && d.cond.length ? '<br>' : ''}${esc(d.cond.join(' · '))}` : 'No sessions ticked.'}</div>
        ${d.note ? `<p class="rcpn">“${esc(d.note)}”</p>` : ''}
        ${d.next ? `<div class="rcpf">${esc(d.next)}</div>` : ''}
        <button class="rcpx">Close</button>
      </div></div>`;
    s.hidden = false;
    if (navigator.vibrate) navigator.vibrate(30);
    s.querySelector('.rcpx').focus({ preventScroll: true });
  }

  function close() {
    if (!el) return;
    el.hidden = true;
    if (back && back.focus) back.focus({ preventScroll: true });
  }

  window.recap = { open, close };
})();
