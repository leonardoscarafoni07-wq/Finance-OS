/* Finance OS 1.1.c · home pubblica. Nessuna dipendenza, nessuna richiesta esterna. */
(() => {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smooth = (p, e0, e1) => { const t = clamp((p - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  const easeOut = t => 1 - Math.pow(1 - t, 3);
  const seg = (p, a, b) => clamp((p - a) / (b - a), 0, 1);
  function rng(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }

  const stage = $('#stage'), hero = $('.hero'), vault = $('#vault');
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- costruzione SVG: chiavistelli, tacche, polvere ---------- */
  function el(tag, attrs, parent) { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); parent && parent.appendChild(n); return n; }
  const bolts = $('#bolts'), frameBolts = $('#frameBolts'), ticks = $('#ticks'), motes = $('#motes');
  for (let i = 0; i < 10; i++) {
    const a = i * 36 + 18;
    const b = el('rect', { x: 1060 + 262, y: 439, width: 72, height: 22, rx: 8, class: 'bolt' }, bolts);
    b.style.setProperty('--a', a + 'deg');
    const rad = a * Math.PI / 180;
    el('circle', { cx: 1060 + Math.cos(rad) * 332, cy: 450 + Math.sin(rad) * 332, r: 6 }, frameBolts);
  }
  for (let i = 0; i < 60; i++) {
    const a = i * 6 * Math.PI / 180, major = i % 5 === 0, r1 = major ? 140 : 148, r2 = 160;
    el('path', { d: `M${1060 + Math.cos(a) * r1} ${450 + Math.sin(a) * r1}L${1060 + Math.cos(a) * r2} ${450 + Math.sin(a) * r2}`, class: major ? 'major' : '' }, ticks);
  }
  const mr = rng(7);
  for (let i = 0; i < 26; i++) {
    const c = el('circle', { cx: (700 + mr() * 760).toFixed(1), cy: (120 + mr() * 660).toFixed(1), r: (1 + mr() * 2.2).toFixed(2), opacity: (.12 + mr() * .3).toFixed(2) }, motes);
    c.style.animationDelay = (-mr() * 14).toFixed(2) + 's';
    c.style.animationDuration = (10 + mr() * 10).toFixed(1) + 's';
  }

  /* ---------- testo diviso in parole e lettere ---------- */
  function split(node, seed, spread) {
    const text = node.textContent.trim();
    const r = rng(seed);
    const sr = document.createElement('span'); sr.className = 'sr'; sr.textContent = text;
    const vis = document.createElement('span'); vis.setAttribute('aria-hidden', 'true');
    const words = text.split(' ');
    const total = text.replace(/ /g, '').length;
    const lines = node.hasAttribute('data-lines');
    let ci = 0;
    words.forEach((w, wi) => {
      const ws = document.createElement('span'); ws.className = 'w';
      ws.style.setProperty('--th', (wi / words.length * .5).toFixed(3));
      for (const ch of w) {
        const cs = document.createElement('span'); cs.className = 'c'; cs.textContent = ch;
        cs.style.setProperty('--th', (ci / total * spread + r() * .06).toFixed(3));
        cs.style.setProperty('--jx', ((r() < .5 ? -1 : 1) * (18 + r() * 40)).toFixed(1) + 'px');
        ws.appendChild(cs); ci++;
      }
      vis.appendChild(ws);
      if (wi < words.length - 1) vis.appendChild(lines && /[.!?,]$/.test(w) ? document.createElement('br') : document.createTextNode(' '));
    });
    node.textContent = ''; node.append(sr, vis);
  }

  const bands = $$('.band').map((b, i) => {
    b.classList.add('fx-' + b.dataset.fx);
    $$('.split', b).forEach((n, j) => split(n, 11 + i * 7 + j, parseFloat(b.dataset.spread || '.35')));
    return { el: b, a: parseFloat(b.dataset.a), b: parseFloat(b.dataset.b), ramp: parseFloat(b.dataset.ramp || '0') || null, op: -1, k: -1, i };
  });
  const lastBand = bands.length - 1;

  /* ---------- stato della scena, scritto solo se cambia ---------- */
  const sceneCache = {};
  function setVar(name, v) {
    const r = Math.round(v * 1000) / 1000;
    if (sceneCache[name] === r) return;
    sceneCache[name] = r; stage.style.setProperty(name, r);
  }
  function applyScene(p) {
    setVar('--wheel', easeOut(seg(p, .16, .36)));
    setVar('--bolt', smooth(p, .24, .40));
    setVar('--open', smooth(p, .40, .60));
    setVar('--rays', smooth(p, .44, .68));
    setVar('--push', smooth(p, .58, .84));
    setVar('--sh1', smooth(p, .60, .70));
    setVar('--sh2', smooth(p, .64, .74));
    setVar('--sh3', smooth(p, .68, .78));
  }

  let loadK = 0, loadStart = 0;
  function updateCaptions(p) {
    bands.forEach(B => {
      const { a, b } = B, f = Math.min(.02, (b - a) / 3);
      let op;
      if (B.i === 0) op = 1 - smooth(p, b - f, b);
      else if (B.i === lastBand) op = smooth(p, a, a + f);
      else op = smooth(p, a, a + f) * (1 - smooth(p, b - f, b));
      let k = clamp((p - a) / (B.ramp || Math.min(.06, (b - a) * .4)), 0, 1);
      if (B.i === 0) k = Math.max(k, loadK);
      op = Math.round(op * 1000) / 1000;
      if (Math.abs(op - B.op) > .004 || (op !== B.op && (op === 0 || op === 1))) {
        B.op = op; B.el.style.opacity = op;
        B.el.classList.toggle('on', op > .5);
      }
      if (Math.abs(k - B.k) > .008 || (k !== B.k && (k === 0 || k === 1))) { B.k = k; B.el.style.setProperty('--k', k.toFixed(3)); }
    });
  }

  /* ---------- scorrimento: lerp normalizzato, loop che riposa ---------- */
  let target = 0, shown = 0, rafId = null, lastTick = 0, heroOnScreen = true, scrubOn = false, scrolledFlag = false;
  function heroProgress() {
    const r = hero.getBoundingClientRect();
    const range = hero.offsetHeight - innerHeight;
    return range > 0 ? clamp(-r.top / range, 0, 1) : 0;
  }
  function tick(now) {
    const dt = Math.min(100, now - (lastTick || now)); lastTick = now;
    shown += (target - shown) * (1 - Math.pow(1 - .14, dt / 16.667));
    if (Math.abs(target - shown) < .0004 && loadK >= 1) { shown = target; rafId = null; lastTick = 0; }
    else rafId = requestAnimationFrame(tick);
    if (loadK < 1) loadK = clamp((now - loadStart) / 1100, 0, 1);
    applyScene(shown); updateCaptions(shown);
  }
  function kick() { if (rafId === null && heroOnScreen && scrubOn) rafId = requestAnimationFrame(tick); }
  function onScroll() {
    target = heroProgress();
    const s = target > .02;
    if (s !== scrolledFlag) { scrolledFlag = s; stage.classList.toggle('scrolled', s); }
    kick();
  }
  new IntersectionObserver(es => { heroOnScreen = es[0].isIntersecting; if (heroOnScreen) kick(); }).observe(hero);

  /* ---------- le cinque condizioni del hero statico (uguali al CSS) ---------- */
  const GATES = [
    '(max-width: 720px)',
    '(orientation: portrait) and (max-width: 1024px)',
    '(orientation: portrait) and (pointer: coarse)',
    '(orientation: landscape) and (pointer: coarse) and (max-height: 560px)',
    '(prefers-reduced-motion: reduce)'
  ];
  const MQLS = GATES.map(q => matchMedia(q));
  const FULL_VB = '0 0 1600 900', STATIC_VB = '680 70 760 760';
  function enableScrub() {
    if (scrubOn) return; scrubOn = true;
    vault.setAttribute('viewBox', FULL_VB);
    for (const k in sceneCache) delete sceneCache[k];
    bands.forEach(b => { b.op = -1; b.k = -1; });
    loadStart = performance.now(); loadK = 0;
    addEventListener('scroll', onScroll, { passive: true });
    target = shown = heroProgress();
    onScroll(); kick();
  }
  function disableScrub() {
    if (!scrubOn && vault.getAttribute('viewBox') === STATIC_VB) return;
    scrubOn = false;
    removeEventListener('scroll', onScroll);
    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    vault.setAttribute('viewBox', STATIC_VB);
    for (const k in sceneCache) delete sceneCache[k];
    applyScene(1); setVar('--push', .55);
  }
  function applyHeroMode() { MQLS.some(m => m.matches) ? disableScrub() : enableScrub(); }
  MQLS.forEach(m => m.addEventListener('change', applyHeroMode));
  applyHeroMode();
  addEventListener('resize', () => { if (scrubOn) onScroll(); }, { passive: true });

  /* ---------- ingressi delle sezioni ---------- */
  const reveals = $$('.reveal');
  const groups = new Map();
  reveals.forEach(r => { const p = r.parentElement; const n = groups.get(p) || 0; groups.set(p, n + 1); r.style.setProperty('--d', (Math.min(n, 6) * .09).toFixed(2) + 's'); });
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    const t = e.target; t.classList.add('in'); io.unobserve(t);
    setTimeout(() => t.classList.add('done'), 1700);
    $$('[data-count]', t).forEach(countUp);
  }), { rootMargin: '0px 0px -12% 0px', threshold: .12 });
  reveals.forEach(r => io.observe(r));

  const fmt = new Intl.NumberFormat('it-IT', { useGrouping: 'always' });
  function countUp(n) {
    const to = +n.dataset.count;
    if (reduceMQ.matches) { n.textContent = fmt.format(to); return; }
    const t0 = performance.now(), dur = 1400;
    let last = '';
    const step = now => {
      const t = clamp((now - t0) / dur, 0, 1), txt = fmt.format(Math.round(to * easeOut(t)));
      if (txt !== last) { last = txt; n.textContent = txt; }
      if (t < 1 && !reduceMQ.matches) requestAnimationFrame(step); else n.textContent = fmt.format(to);
    };
    requestAnimationFrame(step);
  }

  /* ---------- il momento interattivo: tieni premuto per chiudere ---------- */
  const card = $('#lockCard'), hold = $('#hold'), hint = $('#holdHint'), label = $('#holdLabel'), state = $('#lockState'), ledger = $('#ledger');
  const cells = $$('[data-plain]', ledger).map((n, i) => {
    const plain = n.dataset.plain, r = rng(101 + i * 13), A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const cipher = [...plain].map(() => A[Math.floor(r() * A.length)]).join('');
    return { n, plain, cipher, last: '' };
  });
  let hp = 0, holding = false, locked = false, holdRaf = null, holdLast = 0;
  const HOLD_MS = 1500;
  function renderLock() {
    card.style.setProperty('--hp', hp.toFixed(3));
    cells.forEach(c => {
      const cut = Math.floor(c.plain.length * hp);
      const txt = c.cipher.slice(0, cut) + c.plain.slice(cut);
      if (txt !== c.last) { c.last = txt; c.n.textContent = txt; }
    });
  }
  function setLocked(v) {
    locked = v; ledger.classList.toggle('locked', v);
    state.textContent = v ? 'Chiuso' : 'Aperto';
    label.textContent = v ? 'Riapri' : 'Tieni premuto';
    hint.textContent = v ? 'Cifrato. Solo la tua password lo riapre.' : 'Tieni premuto per chiudere.';
  }
  function holdTick(now) {
    const dt = Math.min(64, now - (holdLast || now)); holdLast = now;
    if (holding) hp = Math.min(1, hp + dt / HOLD_MS);
    else hp = Math.max(0, hp - dt / 700 * (0.4 + hp));
    renderLock();
    if (holding && hp >= 1) { holding = false; hold.classList.remove('active'); setLocked(true); holdRaf = null; holdLast = 0; return; }
    if (!holding && hp <= 0) { holdRaf = null; holdLast = 0; return; }
    holdRaf = requestAnimationFrame(holdTick);
  }
  function startHold() {
    if (locked) { hp = 0; renderLock(); setLocked(false); return; }
    if (reduceMQ.matches) { hp = 1; renderLock(); setLocked(true); return; }
    holding = true; hold.classList.add('active');
    if (holdRaf === null) holdRaf = requestAnimationFrame(holdTick);
  }
  function endHold() {
    if (!holding) return;
    holding = false; hold.classList.remove('active');
    if (holdRaf === null) holdRaf = requestAnimationFrame(holdTick);
  }
  hold.addEventListener('pointerdown', e => { if (e.button !== 0) return; hold.setPointerCapture?.(e.pointerId); startHold(); });
  hold.addEventListener('pointerup', endHold);
  hold.addEventListener('pointercancel', endHold);
  hold.addEventListener('lostpointercapture', endHold);
  hold.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); startHold(); } });
  hold.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') endHold(); });
  hold.addEventListener('contextmenu', e => e.preventDefault());

  /* ---------- movimento ridotto dal vivo, nei due sensi ---------- */
  function pinToFinalStates() {
    $$('.reveal').forEach(r => r.classList.add('in', 'done'));
    $$('[data-count]').forEach(n => { n.textContent = fmt.format(+n.dataset.count); });
    if (holding) { hp = 1; holding = false; renderLock(); setLocked(true); }
  }
  reduceMQ.addEventListener('change', e => { if (e.matches) pinToFinalStates(); applyHeroMode(); });
  if (reduceMQ.matches) pinToFinalStates();

  /* ---------- pausa delle animazioni a scheda nascosta ---------- */
  document.addEventListener('visibilitychange', () => document.body.classList.toggle('paused', document.hidden));
})();
