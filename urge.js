/* urge.js: the urge-surfing tool and the "Waves surfed" log.
   Owns: the full-screen 5-minute flow (opened by the "Riding an urge?" button or the #urge link), its timer,
   writing each session into S.urges, and drawing the log card (#waves).
   Talks to: index.html through the app object passed to initUrge(app): getState() to read S, changed('urge:<id>')
   to save and sync like any edit, render() to redraw. gong.js (window.ringGong) for the end-of-timer celebration.

   A session is saved the moment it starts and updated at every step, so urges you abandon halfway still show
   up in the log. Shape of S.urges[id]:
   { t: start time (ms), strength: 1-10, trigger: 'habit'|'feeling'|'now'|'unsure'|'hungry', feeling: 'Bored'…,
     note: '', after: 1-10, choice: 'pass'|'planned'|'bed'|'eat', surfed: true once the 5 minutes ran out, u } */
(function () {
  const SECONDS = 300;

  // ---------- Content (written for this app) ----------
  const TRIGGERS = {
    habit:   { label: 'Autopilot', sub: 'It’s the time, the place or the routine. I’m not really hungry.' },
    feeling: { label: 'A feeling', sub: 'Stressed, bored, tired, lonely… food sounds like relief.' },
    now:     { label: 'Now or never', sub: 'It’s special, it’s right here, it might be gone tomorrow.' },
    unsure:  { label: 'Not sure', sub: 'I just want it, and I can’t say why.' },
    hungry:  { label: 'Actually hungry', sub: 'My stomach is empty. This isn’t a craving.' },
  };
  const FEELINGS = {
    Stressed: ['Five slow breaths, longer out than in.', 'Write down the one thing that’s on your mind.', 'Step outside for two minutes.'],
    Bored: ['Pick a 10-minute task you’ve been putting off.', 'Text someone you haven’t talked to in a while.', 'Walk around the block or stretch.'],
    Tired: ['Bed is the answer. Seriously.', 'If it’s too early, lie down for ten minutes first.', 'Food won’t give you energy at this hour. Sleep will.'],
    Lonely: ['Message or call someone, even just to say hi.', 'Get around people, even online.', 'Write what you’d tell a friend who felt this way.'],
    Anxious: ['Box breathing: in for 4, hold 4, out 4, hold 4.', 'Name five things you can see right now.', 'Write the worry down so it’s out of your head.'],
    Sad: ['Let it be sad for a minute. It’s allowed.', 'A warm shower or a hot tea.', 'Music, a show, or someone to talk to.'],
    Frustrated: ['Burn it off: push-ups, squats, a fast walk.', 'Vent in writing. Nobody has to read it.', 'Decide one thing you’ll do about it tomorrow.'],
    'Avoiding something': ['Do just the first two minutes of it.', 'Write down the next tiny step.', 'Or decide it’s tomorrow’s job, and let it go tonight.'],
  };
  const COACHING = {
    habit: { h: 'This is a loop, not hunger.', p: 'Loops break when you change one thing. Pick a move:',
      list: ['Leave the room the food is in.', 'Brush your teeth, or drink a big glass of water.', 'Give your hands a job: dishes, a shower, a walk.', 'Say it out loud: “This is a habit, not hunger.”'] },
    now: { h: 'It’ll still exist tomorrow.', p: 'Scarcity makes food feel urgent. It almost never is.',
      list: ['You can have this on purpose, on a day you plan for it.', 'Ask: if I could have this any time, would I still want it right now?', 'The first bite is the best one. The rest is momentum.'] },
    unsure: { h: 'You don’t need to know why. Just watch it.', p: 'Get curious instead of fighting it:',
      list: ['Where do you feel it? Mouth, chest, stomach?', 'Breathe in for 4 and out for 6, five times.', 'Notice it shift: stronger, weaker, moving around.', 'A wave always breaks. This one will too.'] },
    hungry: { h: 'Hunger isn’t an urge. Eat on purpose.', p: 'Real hunger deserves real food:',
      list: ['Pick something that fits your 1,800: protein first, like Greek yogurt, eggs or a shake.', 'Put it on a plate, sit down, and eat it slowly.', 'Already at 1,800 today? Have water or tea and check in again in 20 minutes.'] },
  };
  const CHOICES = {
    pass:    { label: 'I’m letting it pass', log: 'let it pass', done: 'That was real work.' },
    planned: { label: 'I’ll eat something planned, mindfully', log: 'ate something planned', done: 'That’s a choice, made on purpose.' },
    bed:     { label: 'I’m going to bed', log: 'went to bed', done: 'Best move of the night.' },
    eat:     { label: 'I’m choosing to eat it', sub: 'Your call, made on purpose. No guilt.', log: 'chose to eat it', done: 'You chose. That’s the skill.' },
  };

  const CSS = `
.urge{position:fixed;inset:0;z-index:40;background:#151312;color:#f3eee8;overflow-y:auto;-webkit-overflow-scrolling:touch}
.urge[hidden]{display:none}
.urge-in{max-width:560px;margin:0 auto;padding:16px 20px 48px}
.urge-top{display:flex;align-items:center;gap:12px;min-height:56px;position:sticky;top:0;background:#151312;z-index:1}
.urge-x{width:44px;height:44px;border-radius:50%;border:1px solid #38302c;background:transparent;color:#f3eee8;font-size:22px;cursor:pointer;flex:none}
.urge-timer{display:flex;align-items:center;gap:10px;margin-left:auto;font-weight:700;font-variant-numeric:tabular-nums}
.urge-timer svg{width:40px;height:40px;transform:rotate(-90deg)}
.urge-timer .lbl{font-weight:400;font-size:14px;color:#a99f97}
.urge h2{font-stretch:112%;font-weight:800;font-size:clamp(28px,7vw,38px);line-height:1.1;margin:22px 0 10px;text-wrap:balance}
.urge p{font-size:18px;line-height:1.5;color:#d9d1c9;margin:0 0 14px}
.urge ul{padding-left:22px;margin:0 0 18px}.urge li{font-size:18px;line-height:1.45;margin:0 0 10px}
.urge-opts{display:grid;gap:10px;margin:16px 0}
.urge-opt{text-align:left;min-height:56px;padding:12px 16px;border-radius:14px;border:1.5px solid #38302c;background:#211d1b;color:#f3eee8;font:inherit;font-weight:700;font-size:18px;cursor:pointer}
.urge-opt small{display:block;font-weight:400;font-size:15px;color:#a99f97;margin-top:2px}
.urge-opt[aria-pressed=true]{border-color:#c8402a;background:#3a1a14}
.urge-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:16px 0}
.urge-grid .urge-opt{text-align:center;font-size:16px}
.urge-scale{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin:14px 0 6px}
.urge-scale button{min-height:56px;border-radius:12px;border:1.5px solid #38302c;background:#211d1b;color:#f3eee8;font:inherit;font-weight:800;font-size:20px;cursor:pointer}
.urge-scale button[aria-pressed=true]{background:#c8402a;border-color:#c8402a}
.urge-hint{font-size:14px;color:#a99f97}
.urge-go{display:block;width:100%;min-height:56px;margin-top:18px;border-radius:14px;border:0;background:#c8402a;color:#fbf7f1;font:inherit;font-weight:800;font-size:19px;cursor:pointer}
.urge-go:disabled{opacity:.4;cursor:default}
.urge-ghost{display:block;width:100%;min-height:48px;margin-top:10px;border-radius:14px;border:1.5px solid #38302c;background:transparent;color:#d9d1c9;font:inherit;font-weight:700;cursor:pointer}
.urge textarea{width:100%;min-height:120px;font:18px/1.45 inherit;font-family:inherit;padding:12px 14px;border-radius:14px;border:1.5px solid #38302c;background:#211d1b;color:#f3eee8;resize:vertical}
.urge-wave{font-stretch:125%;font-weight:800;font-size:clamp(44px,13vw,72px);line-height:1;margin:28px 0 8px;color:#fbf7f1}
.urge button:focus-visible,.urge textarea:focus-visible{outline:3px solid #f3eee8;outline-offset:2px}
.waves-sum{font-weight:700;margin:6px 0 12px}
.waves-list{list-style:none;padding:0;margin:0}
.waves-list li{padding:10px 0;border-bottom:1px solid var(--line)}
.waves-list .when{font-size:13px;color:var(--mute)}
.waves-list .what{font-weight:700}
.waves-list .note{display:block;margin-top:2px}`;

  // ---------- State ----------
  let app = null, view = null, sess = null, screen = 'welcome', timer = null;
  const $ = s => view.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const left = () => sess ? Math.max(0, SECONDS - (Date.now() - sess.t) / 1000) : SECONDS;
  const isNight = () => { const h = new Date().getHours(); return h >= 21 || h < 6; };

  function persist() {
    const S = app.getState();
    S.urges = S.urges || {};
    S.urges[sess.id] = { t: sess.t, strength: sess.strength, trigger: sess.trigger, feeling: sess.feeling,
      note: sess.note, after: sess.after, choice: sess.choice, surfed: sess.surfed };
    app.changed('urge:' + sess.id);
    app.render();
  }

  // ---------- Timer ----------
  function startTimer() {
    clearInterval(timer);
    timer = setInterval(tickTimer, 500);
    tickTimer();
  }
  function tickTimer() {
    if (!sess) return;
    const l = left();
    if (view && !view.hidden) {
      const m = Math.floor(Math.ceil(l) / 60), s = Math.ceil(l) % 60;
      $('.urge-time').textContent = l > 0 ? `${m}:${String(s).padStart(2, '0')}` : '✓';
      $('.urge-timer .lbl').textContent = l > 0 ? 'Riding the wave' : '5 minutes. Wave surfed.';
      $('.urge-arc').style.strokeDashoffset = String(113.1 * (1 - l / SECONDS));
    }
    if (l <= 0 && timer) {             // only a running timer can finish a wave (not a stale one being redrawn)
      clearInterval(timer); timer = null;
      if (!sess.surfed) {
        sess.surfed = true; persist();
        if (window.ringGong) window.ringGong({ title: 'WAVE SURFED', quiet: isNight(),
          detail: 'Five minutes. The urge rose, and you rode it out.' });
      }
    }
  }

  // ---------- Screens ----------
  const scale = (field, val) => `<div class="urge-scale" role="group" aria-label="Urge strength, 1 to 10">${
    Array.from({ length: 10 }, (_, i) => `<button data-act="${field}" data-v="${i + 1}" aria-pressed="${val === i + 1}">${i + 1}</button>`).join('')
  }</div><div class="urge-hint">1 is barely there. 10 is overwhelming.</div>`;

  function html() {
    switch (screen) {
      case 'welcome': return `
        <h2>Feeling the pull?</h2>
        <p>Urges rise, peak and fade like a wave, usually within minutes. You don’t have to fight this one. Just ride it for five.</p>
        <button class="urge-go" data-act="start">Start my 5 minutes</button>
        <button class="urge-ghost" data-act="close">Back to the tracker</button>`;
      case 'strength': return `
        <h2>How strong is it right now?</h2>${scale('strength', sess.strength)}
        <button class="urge-go" data-act="go" data-to="trigger" ${sess.strength ? '' : 'disabled'}>Next</button>`;
      case 'trigger': return `
        <h2>What’s pulling at you?</h2>
        <div class="urge-opts">${Object.entries(TRIGGERS).map(([k, t]) =>
          `<button class="urge-opt" data-act="trigger" data-v="${k}" aria-pressed="${sess.trigger === k}">${t.label}<small>${t.sub}</small></button>`).join('')}</div>`;
      case 'note': return `
        <h2>What happened today that led here?</h2>
        <p>A line or two is plenty. Patterns show up when you look back.</p>
        <textarea id="urgeNote" placeholder="Rough meeting, skipped dinner, just got home…">${esc(sess.note || '')}</textarea>
        <button class="urge-go" data-act="note">Keep going</button>
        <button class="urge-ghost" data-act="go" data-to="coach">Skip</button>`;
      case 'coach':
        if (sess.trigger === 'feeling') {
          const tips = sess.feeling && FEELINGS[sess.feeling];
          return `<h2>Your body wants something. Food isn’t it.</h2>
            <p>Name the feeling:</p>
            <div class="urge-grid">${Object.keys(FEELINGS).map(f =>
              `<button class="urge-opt" data-act="feeling" data-v="${esc(f)}" aria-pressed="${sess.feeling === f}">${esc(f)}</button>`).join('')}</div>
            ${tips ? `<p><strong>What it might really need:</strong></p><ul>${tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
              <button class="urge-go" data-act="go" data-to="decide">Got it. What’s next?</button>` : ''}`;
        } else {
          const c = COACHING[sess.trigger];
          return `<h2>${c.h}</h2><p>${c.p}</p><ul>${c.list.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
            <button class="urge-go" data-act="go" data-to="decide">Done. What’s next?</button>`;
        }
      case 'decide': return `
        <h2>Check in again.</h2>
        <p>How strong is it now?</p>${scale('after', sess.after)}
        <h2 style="margin-top:28px">Now choose, on purpose.</h2>
        <div class="urge-opts">${Object.entries(CHOICES).map(([k, c]) =>
          `<button class="urge-opt" data-act="choice" data-v="${k}" aria-pressed="${sess.choice === k}">${c.label}${c.sub ? `<small>${c.sub}</small>` : ''}</button>`).join('')}</div>`;
      case 'done': {
        const n = Object.keys(app.getState().urges || {}).length;
        const l = left();
        return `<div class="urge-wave">${esc(CHOICES[sess.choice].done)}</div>
          <p>Wave #${n}. Strength ${sess.strength}${sess.after ? ' → ' + sess.after : ''}.</p>
          ${l > 0 ? `<p>The timer’s still going. Stay here with it if you can. The gong rings when the wave’s done.</p>` : ''}
          <button class="urge-go" data-act="close">Back to the tracker</button>`;
      }
    }
    return '';
  }

  function show(next) {
    screen = next;
    $('.urge-body').innerHTML = html();
    view.scrollTop = 0;
    const h = $('.urge-body h2, .urge-body .urge-wave');
    if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
  }

  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, v = b.dataset.v;
    if (act === 'close') return leave();
    if (act === 'start') {
      $('.urge-timer').style.visibility = 'visible';
      sess = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t: Date.now(), strength: null, trigger: null,
        feeling: null, note: '', after: null, choice: null, surfed: false };
      persist(); startTimer(); return show('strength');
    }
    if (act === 'go') return show(b.dataset.to);
    if (act === 'strength' || act === 'after') { sess[act] = +v; persist(); return show(screen); }
    if (act === 'trigger') { sess.trigger = v; persist(); return show('note'); }
    if (act === 'note') { sess.note = $('#urgeNote').value.trim(); persist(); return show('coach'); }
    if (act === 'feeling') { sess.feeling = v; persist(); show('coach');
      const tips = $('.urge-body ul'); if (tips && tips.scrollIntoView) tips.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (act === 'choice') { sess.choice = v; persist(); return show('done'); }
  }

  // ---------- Open / close (#urge in the address bar) ----------
  function open() {
    view.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    // Resume only while the 5 minutes are still running. Anything older (finished or abandoned) stays in
    // the log, and the next urge starts fresh at the welcome screen.
    const resume = sess && !sess.choice && left() > 0;
    $('.urge-timer').style.visibility = sess && left() > 0 ? 'visible' : 'hidden';
    show(resume ? screen : 'welcome');
    if (resume) startTimer(); else tickTimer();
  }
  function close() {
    if (!view || view.hidden) return;
    // Closing before making a choice pauses the ceremony: no "WAVE SURFED" gong for a wave you walked away from.
    // After a choice, the timer keeps going and the gong still rings on the tracker.
    if (sess && !sess.choice) { clearInterval(timer); timer = null; }
    view.hidden = true;
    document.documentElement.style.overflow = '';
  }
  function leave() {
    if (location.hash === '#urge') history.replaceState(null, '', location.pathname + location.search);
    close();
  }
  // The read-only (coach) view never opens the tool: it would create sessions that can't be saved.
  function route() { if (location.hash === '#urge' && !(app.isReadOnly && app.isReadOnly())) open(); else close(); }

  function build() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    view = document.createElement('div');
    view.className = 'urge'; view.hidden = true;
    view.setAttribute('role', 'dialog'); view.setAttribute('aria-modal', 'true'); view.setAttribute('aria-label', 'Urge surfing');
    view.innerHTML = `<div class="urge-in">
      <div class="urge-top">
        <button class="urge-x" data-act="close" aria-label="Close and go back to the tracker">×</button>
        <div class="urge-timer" aria-live="off">
          <svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18" fill="none" stroke="#38302c" stroke-width="4"/>
            <circle class="urge-arc" cx="20" cy="20" r="18" fill="none" stroke="#c8402a" stroke-width="4" stroke-linecap="round" stroke-dasharray="113.1" stroke-dashoffset="0"/></svg>
          <div><div class="urge-time">5:00</div><div class="lbl">Riding the wave</div></div>
        </div>
      </div>
      <div class="urge-body"></div></div>`;
    view.addEventListener('click', onClick);
    $('.urge-timer').style.visibility = 'hidden';     // shown once a session starts
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !view.hidden && !document.querySelector('.gong-ov:not([hidden])')) leave(); });
    document.body.appendChild(view);
  }

  // ---------- Log card ----------
  function renderLog(S) {
    const box = document.getElementById('waves');
    if (!box) return;
    const all = Object.entries(S.urges || {}).map(([id, u]) => ({ id, ...u })).sort((a, b) => b.t - a.t);
    const head = `<h2 id="wavesh">Waves surfed</h2>`;
    if (!all.length) {
      box.innerHTML = head + `<p class="note">No waves yet. When an urge hits, tap <strong>Riding an urge?</strong> at the top, or save
        <strong>${esc(location.origin + location.pathname)}#urge</strong> to your home screen to jump straight in.</p>`;
      return;
    }
    const passed = all.filter(u => u.choice === 'pass' || u.choice === 'bed').length;
    const surfed = all.filter(u => u.surfed).length;
    const counts = {};
    for (const u of all) if (u.trigger) { const k = u.trigger === 'feeling' && u.feeling ? `${TRIGGERS.feeling.label}: ${u.feeling}` : TRIGGERS[u.trigger]?.label; if (k) counts[k] = (counts[k] || 0) + 1; }
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    const when = t => new Date(t).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    box.innerHTML = head + `<p class="waves-sum">${all.length} wave${all.length > 1 ? 's' : ''} · ${surfed} rode the full 5 minutes · ${passed} let pass${top ? ` · most often: ${esc(top[0])}` : ''}</p>
      <ul class="waves-list">${all.slice(0, 10).map(u => {
        const what = [u.trigger ? (u.trigger === 'feeling' && u.feeling ? `${TRIGGERS.feeling.label}: ${u.feeling}` : TRIGGERS[u.trigger]?.label) : 'Started',
          u.strength ? `strength ${u.strength}${u.after ? ' → ' + u.after : ''}` : '',
          u.choice ? CHOICES[u.choice]?.log : 'unfinished'].filter(Boolean).join(' · ');
        return `<li><div class="when">${esc(when(u.t))}${u.surfed ? ' · 🌊 5 min' : ''}</div><div class="what">${esc(what)}</div>${u.note ? `<span class="note">${esc(u.note)}</span>` : ''}</li>`;
      }).join('')}</ul>`;
  }

  window.initUrge = function (a) {
    app = a;
    build();
    addEventListener('hashchange', route);
    route();
  };
  window.renderUrgeLog = renderLog;
})();
