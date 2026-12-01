/* gong.js: the celebration when you log a day at 1,800.
   Owns: the gong sound (synthesized with the browser's Web Audio API, no audio files), the full-screen
   "GONG!" overlay and its styles, and a short vibration where the phone supports it.
   Talks to: nothing. index.html and urge.js call window.ringGong({ title, detail, quiet }) and don't care how it's done.
   If this file fails to load, logging still works; there's just no ceremony. */
(function () {
  let audio = null, onClose = null;   // onClose: called once when the overlay closes (tap or timeout)

  // A gong is a bright mallet thump plus a cluster of inharmonic tones that "bloom" up in pitch and ring out.
  // volume: 1 = full ceremony, lower for late at night.
  function playGong(volume = 1) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audio = audio || new AC();
    if (audio.state === 'suspended') audio.resume();   // iOS only allows sound after a tap; this runs inside one
    const t = audio.currentTime + 0.02;
    const out = audio.createGain();
    out.gain.value = 0.9 * volume;
    const comp = audio.createDynamicsCompressor();
    out.connect(comp); comp.connect(audio.destination);

    const base = 92;   // Hz, roughly a low F#
    // [frequency ratio, loudness, seconds to fade]
    const partials = [[1, 1, 6.5], [1.52, .65, 5.5], [2.03, .5, 4.5], [2.61, .38, 3.8], [3.24, .28, 3.1],
                      [4.15, .2, 2.4], [5.4, .14, 1.7], [6.8, .1, 1.2], [8.9, .06, .8]];
    partials.forEach(([ratio, level, fade], i) => {
      for (const detune of [-0.35, 0.35]) {          // two slightly-off copies make it shimmer
        const osc = audio.createOscillator(), g = audio.createGain();
        const f = base * ratio + detune * (i + 1);
        osc.frequency.setValueAtTime(f * 0.985, t);
        osc.frequency.linearRampToValueAtTime(f, t + 0.7);   // the bloom
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(level * 0.22, t + 0.012 + i * 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t + fade);
        osc.connect(g); g.connect(out);
        osc.start(t); osc.stop(t + fade + 0.1);
      }
    });

    // Mallet: a very short burst of low-passed noise.
    const len = Math.floor(audio.sampleRate * 0.09);
    const buf = audio.createBuffer(1, len, audio.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const noise = audio.createBufferSource(), lp = audio.createBiquadFilter(), ng = audio.createGain();
    noise.buffer = buf; lp.type = 'lowpass'; lp.frequency.value = 1100; ng.gain.value = 0.6;
    noise.connect(lp); lp.connect(ng); ng.connect(out);
    noise.start(t);
  }

  const CSS = `
.gong-ov{position:fixed;inset:0;z-index:50;display:grid;place-items:center;align-content:center;gap:6px;padding:24px;text-align:center;
  background:radial-gradient(circle at 50% 42%,#c8402a 0,#9e2f1d 45%,#151312 100%);color:#fbf7f1;cursor:pointer}
.gong-ov[hidden]{display:none}
.gong-stage{position:relative;width:min(62vw,280px);aspect-ratio:1}
.gong-stage svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.gong-ring{position:absolute;left:50%;top:58%;width:56%;aspect-ratio:1;border:3px solid rgba(251,247,241,.7);border-radius:50%;transform:translate(-50%,-50%) scale(.6);opacity:0}
.gong-t{font-stretch:125%;font-weight:800;font-size:clamp(54px,15vw,104px);line-height:.95;letter-spacing:.02em}
.gong-d{font-size:clamp(17px,4.6vw,21px);max-width:30ch;line-height:1.4;opacity:.95;white-space:pre-line}
.gong-tap{font-size:13px;opacity:.6;margin-top:10px}
@media(prefers-reduced-motion:no-preference){
  .gong-ov.go{animation:gong-in .25s ease-out}
  .gong-ov.go .gong-disc{animation:gong-swing 1.8s cubic-bezier(.3,.7,.4,1)}
  .gong-ov.go .gong-ring{animation:gong-wave 1.5s ease-out forwards}
  .gong-ov.go .gong-ring:nth-of-type(2){animation-delay:.18s}
  .gong-ov.go .gong-ring:nth-of-type(3){animation-delay:.36s}
  .gong-ov.go .gong-t{animation:gong-shake .5s ease-out .05s}
}
@keyframes gong-in{from{opacity:0}to{opacity:1}}
@keyframes gong-swing{0%{transform:rotate(0)}12%{transform:rotate(10deg)}30%{transform:rotate(-7deg)}50%{transform:rotate(4.5deg)}70%{transform:rotate(-2deg)}100%{transform:rotate(0)}}
@keyframes gong-wave{0%{opacity:.85;transform:translate(-50%,-50%) scale(.6)}100%{opacity:0;transform:translate(-50%,-50%) scale(2.3)}}
@keyframes gong-shake{0%{transform:scale(.6)}35%{transform:scale(1.12) rotate(-2deg)}55%{transform:scale(.97) rotate(1.5deg)}75%{transform:scale(1.02)}100%{transform:scale(1)}}`;

  // Frame, two cords, and a bronze disc that swings from the crossbar.
  const SVG = `<svg viewBox="0 0 200 200" aria-hidden="true">
  <defs><radialGradient id="gong-bronze" cx="40%" cy="35%" r="70%">
    <stop offset="0" stop-color="#ffe3a3"/><stop offset=".35" stop-color="#e0a64a"/><stop offset=".75" stop-color="#a86d22"/><stop offset="1" stop-color="#5e3a10"/></radialGradient></defs>
  <g stroke="#fbf7f1" stroke-width="7" stroke-linecap="round" fill="none"><path d="M30 192V26M170 192V26M18 26h164"/></g>
  <g class="gong-disc" style="transform-origin:100px 26px">
    <path d="M78 26l6 34M122 26l-6 34" stroke="#fbf7f1" stroke-width="3"/>
    <circle cx="100" cy="116" r="60" fill="url(#gong-bronze)" stroke="#3d2608" stroke-width="3"/>
    <circle cx="100" cy="116" r="44" fill="none" stroke="rgba(61,38,8,.35)" stroke-width="2"/>
    <circle cx="100" cy="116" r="30" fill="none" stroke="rgba(61,38,8,.3)" stroke-width="2"/>
    <circle cx="100" cy="116" r="15" fill="#f6cf7f" stroke="rgba(61,38,8,.5)" stroke-width="2"/>
  </g></svg>`;

  let ov = null, timer = null;
  // Hides the overlay, then runs the caller's onClose once (e.g. a milestone reveal waiting behind the gong).
  function close() { if (!ov || ov.hidden) return; ov.hidden = true; ov.classList.remove('go'); clearTimeout(timer); const f = onClose; onClose = null; if (f) f(); }
  function overlay() {
    if (ov) return ov;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    ov = document.createElement('div');
    ov.className = 'gong-ov';
    ov.hidden = true;
    ov.setAttribute('role', 'status');
    ov.setAttribute('aria-live', 'assertive');
    ov.innerHTML = `<div class="gong-stage">${SVG}<span class="gong-ring"></span><span class="gong-ring"></span><span class="gong-ring"></span></div>
      <div class="gong-t"></div><div class="gong-d"></div><div class="gong-tap">Tap to close</div>`;
    ov.addEventListener('click', close);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !ov.hidden) close(); });
    document.body.appendChild(ov);
    return ov;
  }

  // quiet: true plays it softly (used by urge.js late at night so it doesn't wake anyone).
  window.ringGong = function ({ title = 'GONG!', detail = '', quiet = false, onClose: after = null } = {}) {
    try { playGong(quiet ? 0.2 : 1); } catch (e) { console.warn('Gong sound failed:', e); }
    if (navigator.vibrate) navigator.vibrate(quiet ? [40] : [70, 50, 140]);
    const el = overlay();
    el.querySelector('.gong-t').textContent = title;
    el.querySelector('.gong-d').textContent = detail;
    el.classList.remove('go');
    el.hidden = false;
    void el.offsetWidth;            // restart the animations if the gong is rung again
    el.classList.add('go');
    clearTimeout(timer);
    onClose = after;
    timer = setTimeout(close, /^POUND/.test(title) ? 7000 : 5200);
  };
})();
