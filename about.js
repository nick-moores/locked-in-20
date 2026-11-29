/* about.js: the "How I built this" page.
   Owns: a full-screen reading page opened by the header link or the #about address, with two versions of the
   story (short and technical) behind a toggle, and remembering which one you last read.
   Talks to: nothing else in the app. It reads no tracker data, so it works the same in the coach view.
   To change the words, edit SHORT and TECH below. They're plain HTML strings. */
(function () {
  const KEY = 'locked-in-20-about';            // localStorage: 'short' | 'tech', the last version you read

  // A row of boxes joined by arrows. Wraps to a column on a phone.
  // An outside link that opens in a new tab, so the tracker stays open behind it.
  const L = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
  const CLAUDE = 'https://claude.ai', CODE = 'https://claude.com/product/claude-code', GH = 'https://github.com',
    VC = 'https://vercel.com', UP = 'https://upstash.com', USDA = 'https://fdc.nal.usda.gov', MCP = 'https://modelcontextprotocol.io';

  const flow = steps => `<ol class="ab-flow">${steps.map(([t, s]) => `<li><strong>${t}</strong><span>${s}</span></li>`).join('')}</ol>`;

  // ---------- The short version ----------
  const SHORT = `
<p class="ab-lede">My coach asked how I made this. Short answer: I described it, and ${L(CLAUDE, 'Claude')} built it.</p>

<h3>Why I built it</h3>
<p>The honest answer: I wanted to log food by just talking to Claude and have it land in my coaching app. There wasn’t
a way to connect the two (an “MCP” connector, the standard way to give Claude tools), and building my own tool that
does it turned out to be surprisingly easy.</p>
<p>It doesn’t replace the coaching app. It sits alongside it: it helps me track every small win and watch the
consistency compound over 20 weeks. And it takes the friction out of logging food, because that honest accounting of
what I’m eating is the whole ballgame. And it’s the first thing I want to stop doing when life gets busy.</p>
<p>After two years of tracking, I find that each day of compliance doesn’t always feel like a win. So I built this
tool to put points on the board every single day, and watch as I chip away at the calorie deficit I’d need to lose 20
pounds.</p>
<p>I’ve had some pretty serious weight fluctuations in my life, and don’t have a great relationship with the scale. But
I know in my heart that <em>doing the right thing, again and again</em> will produce the result I care about,
regardless of the number on the scale. <strong>I want to prove to myself that I can track every single win, put points
on the board every day, watch the big number go down and the weeks stack up, and I WILL achieve my goal.</strong></p>

<h3>I described it; Claude built it</h3>
<p>I didn’t write the code. I’ve built plenty of software over the years, but this time I told Claude what I
wanted in plain English, like “I want a gong to ring when I hit 1,800
calories. I need to be able to celebrate every small win like a salesman celebrates closing each deal.” It wrote the code and put it online, and I tried it on my phone. When something felt off, I said so and it
fixed it.</p>

<h3>The four pieces that make it work</h3>
<ul class="ab-pieces">
  <li><strong>${L(CLAUDE, 'Claude')} is the builder.</strong> It turns a sentence like that one into a working app.</li>
  <li><strong>${L(GH, 'GitHub')} is the filing cabinet.</strong> It saves every version of the app, so nothing is ever lost and any
    change can be undone.</li>
  <li><strong>${L(VC, 'Vercel')} is the host.</strong> It turns the code into a real website with its own address. Every time
    Claude saves a change, the live site updates within seconds.</li>
  <li><strong>I am the architect, I am the product manager, I am the primary user.</strong> I have the vision, I use these tools to safely execute and iterate on it.</li>
</ul>
${flow([['I describe it', 'in plain English'], ['Claude builds it', 'writes the code'], ['GitHub saves it', 'every version kept'], ['Vercel publishes it', 'live in seconds']])}
<p><strong>Together:</strong> describe what you want, and minutes later it’s a live site anyone can open. The hosting is free.</p>

<h3>How it grew</h3>
<ol class="ab-time">
  <li><strong>Nov 26</strong> A simple weekly checklist and a wallet of 20 tokens. Then syncing, so my phone and laptop
    show the same thing.</li>
  <li><strong>Nov 28</strong> The big day: the gong, the streak, the 5-minute urge-surfing tool, a coach view, food
    logging by talking to Claude, and the deficit bank.</li>
  <li><strong>Nov 29</strong> Small fixes from actually using it, like tapping a food to change how much I had. And
    this page, because my coach asked how I built it.</li>
</ol>
<p>Each of those was a conversation, not a project plan. Roughly 20 rounds of “make it do this” in four days.</p>

<h3>The coolest part</h3>
<p>For me, it’s logging food. I just describe what I ate in my own words, and it works phenomenally well. As I’m eating,
I can send a quick voice note (“I had my normal breakfast again”). Or I take a picture of a recipe, weigh how much I had, and tell
Claude the grams.</p>
<p>Claude looks up real nutrition numbers from the U.S. Department of Agriculture’s ${L(USDA, 'free food database')}
(official government nutrition data, not guesses) and logs them straight into this tracker.</p>
<p>Another great situation for logging what you ate with Claude: I can say I ate a slice of something with exact
ingredients from Blaze Pizza, and it will look for things on my behalf in the Blaze nutritional database, and fall back
to other cited estimates, other studies, or other USDA figures straight from the API, without me having to do all that
work. And at the end of the day, it helps me know that that slice was right around 250 calories, and to just keep
moving.</p>
<p>If I had to make a custom food for that meal in my logging app, it would have been a pain in the butt, and I would
have maybe found something close-ish and potentially underestimated. But this at least is a good-faith estimate that I
can get behind.</p>

<h3>What you see as my coach</h3>
<p>A read-only copy of everything: my weeks, sessions, food and the deficit bank. Nothing you tap changes it. The one
thing left out is the private notes I write while riding out an urge (and yes, I was able to “borrow” Coach Eric’s
urge surfing tool and make it my own. I needed one page to go to, and not have to remember 4 or 5 different tools on
different pages).</p>
`;

  // ---------- The technical version ----------
  const TECH = `
<p class="ab-lede">The same story, with the actual parts named. Still no code required to follow it.</p>

<p>I originally wanted to conversationally talk to Claude and have it log to my coaching app. But the app doesn’t
expose an MCP server, nor are its logging APIs visible in a way that lets me roll my own MCP wrapper. I even went down
the rabbit hole of proxying into my phone and monitoring web traffic. Trust me when I say <em>there wasn’t a good way
to do it.</em> So I started exploring getting access to the Fatsecret API that the coaching tool uses, and to get the
level of access you’d need would require approval from their team, who were probably all busy eating turkey with their
family for Thanksgiving! That’s when I discovered that the USDA has a database and <strong>free API</strong> to access
it. Claude and I pivoted from conversationally logging to my fitness app to building a running log on a Vercel site
that I could easily update. Building my own tool that does it turned out to be surprisingly easy.</p>
<p>It doesn’t replace my coaching app, but at least I will have a reference of what I’ve logged to read back from if
I get behind in my coaching app.</p>
<p>This project also built on patterns I’d already learned. Using Vercel for hosting came from my very first
AI-assisted project: a Pokémon battling app I built with my kids this summer
(${L('https://github.com/nick-moores/pokemon-battle', 'source')}, ${L('https://pokemon-battle-ashy.vercel.app/', 'live site')}).
And I’d already built my own MCP wrapper around another service I need to “log” to regularly: YNAB, my budgeting app.
I now do all my budgeting catch-up by voice, in quick check-ins with Claude
(${L('https://github.com/nick-moores/ynab-claude-connector', 'public, shareable source')}; my own budget integration
runs on a private repo and a private MCP server).</p>

<h3>The tools</h3>
<dl class="ab-tools">
  <dt>${L(CODE, 'Claude Code')}</dt><dd>Claude working directly in the project’s files. I describe a change, and it edits the code,
    explains the trade-offs and publishes it.</dd>
  <dt>${L(GH, 'GitHub')}</dt><dd>Stores the code and its full history. Every change is a “commit” with a one-line description, so
    any version can be inspected or restored.</dd>
  <dt>${L(VC, 'Vercel')}</dt><dd>Hosting. It watches the GitHub project and, on every change, publishes a new version of the site
    in about 10 seconds. It also runs the app’s few small server functions.</dd>
  <dt>${L(UP, 'Upstash Redis')}</dt><dd>A tiny database (added through Vercel) that holds the synced copy of my data.</dd>
  <dt>${L(USDA, 'USDA FoodData Central')}</dt><dd>The Department of Agriculture’s public nutrition database, used through its
    free API: calories, macros and fiber per 100 g, plus portion sizes (“1 large egg = 50 g”).</dd>
  <dt>${L(MCP, 'MCP')}</dt><dd>Model Context Protocol, the standard way to give Claude tools. It’s how Claude can log food here.</dd>
</dl>

<h3>How the pieces talk</h3>
<p class="ab-cap">When I tap something in the tracker:</p>
${flow([['My phone or laptop', 'the page, with a full copy of the data'], ['Vercel', 'checks the passphrase'], ['Redis', 'the synced copy']])}
<p class="ab-cap">When I tell Claude what I ate:</p>
${flow([['Claude', '“had 25 g of coffee creamer plus my normal breakfast”'], ['The connector', 'on Vercel, private link'], ['USDA', 'real numbers'], ['Redis', 'same storage']])}
<p>Every device keeps its own full copy and syncs a second or so after each change. When two devices edit the same
thing, the newest edit wins. If the internet drops, the tracker keeps working and catches up later.</p>

<h3>Deliberately simple</h3>
<ul>
  <li><strong>One page, no framework.</strong> Plain HTML, CSS and JavaScript, with no build step. The page loads no
    outside code at all.</li>
  <li><strong>No accounts.</strong> A passphrase unlocks sync. Sign-ups and password resets solve problems a one-person
    app doesn’t have.</li>
  <li><strong>Small, readable files.</strong> The page, sync, the gong, urge surfing and this page are separate files,
    and an architecture guide explains which file owns what.</li>
</ul>

<h3>How Claude plugs in</h3>
<p>The connector gives Claude a short list of tools: search USDA, log a food, save a regular (“my normal egg
breakfast”), look up history, and check a day or week. Claude picks the closest USDA match and works out the grams.
The server does the calorie math, so the numbers come from the database, not from Claude’s memory. When there’s no
good match, Claude estimates and says so, and I can look at nutrition labels and quickly dictate what’s on them.</p>
<p>Because it’s a conversation, the input can be anything Claude understands: a typed line, a voice note, or a photo of
a recipe plus the weight of my portion. Claude reads the ingredients, works out my share of each in grams, and logs
them through the same tools.</p>

<h3>The workflow</h3>
${flow([['Describe', 'a change, in a sentence'], ['Claude Code', 'edits and tests it'], ['GitHub', 'commit and push'], ['Vercel', 'live in ~10 seconds'], ['My phone', 'try it for real']])}
<p>Then repeat. Experiments can go on a separate branch, which Vercel publishes at its own preview address without
touching the real site. With Remote Control I can keep the same Claude session going from my phone while my laptop
does the work.</p>

<h3>What’s private</h3>
<ul>
  <li>Passphrases and keys live in Vercel’s settings, never in the page or on GitHub.</li>
  <li>The coach passphrase is read-only, and the server leaves out urge notes for it.</li>
  <li>Claude’s connector sits behind its own private link, separate from the sync passphrase.</li>
</ul>

<h3>What it costs</h3>
<ul>
  <li><strong>Free:</strong> GitHub, Vercel (its personal plan), Upstash Redis and the USDA database are all free at
    this size.</li>
  <li><strong>Paid:</strong> Claude, as a subscription. It’s the one piece that costs money.</li>
</ul>
`;

  const CSS = `
.about{position:fixed;inset:0;z-index:40;background:var(--bg);color:var(--ink);overflow-y:auto;-webkit-overflow-scrolling:touch}
.about[hidden]{display:none}
.ab-in{max-width:680px;margin:0 auto;padding:0 20px 56px}
.ab-top{display:flex;align-items:center;gap:12px;min-height:64px;position:sticky;top:0;background:var(--bg);z-index:1;border-bottom:1px solid var(--line)}
.ab-top h2{font-size:22px;flex:1}
.ab-x{width:44px;height:44px;border-radius:50%;border:1px solid var(--line);background:transparent;color:var(--ink);font-size:22px;cursor:pointer;flex:none}
.ab-seg{display:grid;grid-template-columns:1fr 1fr;margin:20px 0 6px;border:1.5px solid var(--line);border-radius:14px;padding:4px;gap:4px}
.ab-seg button{min-height:44px;border:0;border-radius:10px;background:transparent;color:var(--mute);font-weight:700;cursor:pointer}
.ab-seg button[aria-pressed=true]{background:var(--red);color:var(--chalk)}
.ab-body{font-size:17px;line-height:1.6}
.ab-body h3{font-stretch:112%;font-weight:800;font-size:21px;line-height:1.2;color:var(--ink);margin:32px 0 8px}
.ab-body p{margin:0 0 12px}
.ab-body ul{padding-left:22px;margin:0 0 12px}.ab-body li{margin:0 0 8px}
.ab-body a{color:inherit;text-decoration:underline;text-decoration-color:var(--red);text-decoration-thickness:2px;text-underline-offset:3px}
.ab-lede{font-size:20px;line-height:1.45;margin-top:18px!important}
.ab-flow{list-style:none;padding:0;margin:16px 0;display:flex;flex-wrap:wrap;gap:22px}
.ab-flow li{flex:1 1 120px;position:relative;margin:0;padding:10px 12px;border:1.5px solid var(--line);border-radius:12px;background:var(--card);line-height:1.3}
.ab-flow li strong{display:block}.ab-flow li span{font-size:14px;color:var(--mute)}
.ab-flow li+li::before{content:'→';position:absolute;left:-18px;top:50%;transform:translateY(-50%);color:var(--red);font-weight:800}
.ab-cap{font-weight:700;margin:18px 0 -4px!important}
.ab-time{list-style:none;padding:0;margin:0 0 12px;border-left:3px solid var(--red)}
.ab-time li{padding:0 0 12px 16px;margin:0}.ab-time strong{display:block}
.ab-tools{margin:0 0 12px}.ab-tools dt{font-weight:800;margin-top:12px}.ab-tools dd{margin:2px 0 0}
.about button:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
@media(max-width:600px){.ab-flow{flex-direction:column;gap:20px}.ab-flow li{flex:none}.ab-flow li+li::before{content:'↓';left:50%;top:-19px;transform:translateX(-50%)}}
`;

  let view, mode;
  try { mode = localStorage.getItem(KEY) === 'tech' ? 'tech' : 'short'; } catch (e) { mode = 'short'; }

  function show(m) {
    mode = m;
    try { localStorage.setItem(KEY, m); } catch (e) {}
    view.querySelector('.ab-body').innerHTML = m === 'tech' ? TECH : SHORT;
    for (const b of view.querySelectorAll('.ab-seg button')) b.setAttribute('aria-pressed', String(b.dataset.m === m));
  }
  function open() {
    if (!view.hidden) return;
    view.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    view.scrollTop = 0;
    view.querySelector('.ab-x').focus();
  }
  function close() {
    if (view.hidden) return;
    view.hidden = true;
    document.documentElement.style.overflow = '';
  }
  function leave() {
    if (location.hash === '#about') history.replaceState(null, '', location.pathname + location.search);
    close();
  }
  function route() { location.hash === '#about' ? open() : close(); }

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  view = document.createElement('div');
  view.className = 'about'; view.hidden = true;
  view.setAttribute('role', 'dialog'); view.setAttribute('aria-modal', 'true'); view.setAttribute('aria-labelledby', 'abh');
  view.innerHTML = `<div class="ab-in">
    <div class="ab-top"><h2 id="abh">How I built this</h2>
      <button class="ab-x" aria-label="Close and go back to the tracker">×</button></div>
    <div class="ab-seg" role="group" aria-label="Which version">
      <button data-m="short">The short version</button><button data-m="tech">The technical version</button></div>
    <div class="ab-body"></div></div>`;
  view.addEventListener('click', e => {
    if (e.target.closest('.ab-x')) return leave();
    const b = e.target.closest('.ab-seg button');
    if (b) { show(b.dataset.m); view.querySelector('.ab-seg').scrollIntoView({ block: 'nearest' }); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !view.hidden) leave(); });
  document.body.appendChild(view);
  show(mode);
  addEventListener('hashchange', route);
  route();
})();
