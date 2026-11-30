/* Finance OS 1.3.c · home pubblica. Nessuna dipendenza, nessuna richiesta esterna. */
(() => {
  'use strict';
  document.documentElement.classList.add('js');
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smooth = (p, a, b) => { const t = clamp((p - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const easeOut = t => 1 - Math.pow(1 - t, 3);
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const stage = $('#stage'), hero = $('.hero');

  /* ---------- parole divise per gli ingressi ---------- */
  function split(node) {
    const text = node.textContent.replace(/\s+/g, ' ').trim();
    const html = node.innerHTML;
    const sr = document.createElement('span'); sr.className = 'sr'; sr.textContent = text;
    const vis = document.createElement('span'); vis.setAttribute('aria-hidden', 'true');
    // conserva il corsivo (<em>) parola per parola
    const tmp = document.createElement('div'); tmp.innerHTML = html;
    const words = [];
    tmp.childNodes.forEach(n => {
      const isEm = n.nodeType === 1 && n.tagName === 'EM';
      (n.textContent || '').split(/\s+/).filter(Boolean).forEach(w => words.push({ w, isEm }));
    });
    words.forEach((o, i) => {
      const ws = document.createElement('span'); ws.className = 'w';
      ws.style.setProperty('--th', (i / words.length * .45).toFixed(3));
      if (o.isEm) { const em = document.createElement('em'); em.textContent = o.w; ws.appendChild(em); } else ws.textContent = o.w;
      vis.appendChild(ws);
      if (i < words.length - 1) vis.appendChild(document.createTextNode(' '));
    });
    node.textContent = ''; node.append(sr, vis);
  }
  $$('.band h1, .band .h2').forEach(n => { n.classList.add('split'); split(n); });

  const bands = $$('.band').map((el, i) => ({ el, a: +el.dataset.a, b: +el.dataset.b, i, op: -1, k: -1 }));
  const last = bands.length - 1;

  /* ---------- stato della scena: scritto solo quando cambia ---------- */
  const cache = {};
  let ty0 = .46;
  function measure() {
    const dev = $('#device'), cta = $('.b1 .cta-row');
    if (!dev || !cta) return;
    const st = stage.getBoundingClientRect(), bottom = cta.getBoundingClientRect().bottom - st.top;
    // il bordo superiore del dispositivo inclinato parte sotto i pulsanti
    ty0 = Math.max(.3, (bottom + 36 + dev.offsetHeight * .42 - innerHeight / 2) / innerHeight);
    delete cache['--ty'];
  }
  function setVar(name, v) { const r = Math.round(v * 1000) / 1000; if (cache[name] === r) return; cache[name] = r; stage.style.setProperty(name, r); }
  function scene(p) {
    const unfold = easeOut(smooth(p, .03, .24));
    const side = smooth(p, .15, .27);
    const l1 = smooth(p, .25, .31) * (1 - smooth(p, .38, .43));
    const l2 = smooth(p, .46, .52) * (1 - smooth(p, .58, .63));
    const sw = smooth(p, .63, .70);
    const settle = smooth(p, .82, .93);
    setVar('--rx', 28 * (1 - unfold));
    setVar('--ty', ty0 * (1 - unfold));
    setVar('--tx', side - settle * .12);
    setVar('--sc', 1 - side * .22 + settle * .02);
    setVar('--l1', l1);
    setVar('--l2', l2);
    setVar('--dim', Math.max(l1, l2));
    setVar('--sw', sw * (1 - settle));
  }

  let loadK = 0, loadStart = 0;
  function captions(p) {
    for (const B of bands) {
      const { a, b } = B, f = Math.min(.025, (b - a) / 3);
      let op = B.i === 0 ? 1 - smooth(p, b - f, b) : B.i === last ? smooth(p, a, a + f) : smooth(p, a, a + f) * (1 - smooth(p, b - f, b));
      let k = clamp((p - a) / Math.min(.06, (b - a) * .45), 0, 1);
      if (B.i === 0) k = Math.max(k, loadK);
      op = Math.round(op * 1000) / 1000;
      if (Math.abs(op - B.op) > .004 || (op !== B.op && (op === 0 || op === 1))) { B.op = op; B.el.style.opacity = op; B.el.classList.toggle('on', op > .5); }
      if (Math.abs(k - B.k) > .006 || (k !== B.k && (k === 0 || k === 1))) { B.k = k; B.el.style.setProperty('--k', k.toFixed(3)); }
    }
  }

  /* ---------- scorrimento: lerp normalizzato sul tempo, loop che riposa ---------- */
  let target = 0, shown = 0, raf = null, last_t = 0, onScreen = true, scrub = false, scrolled = false;
  const progress = () => { const r = hero.getBoundingClientRect(), range = hero.offsetHeight - innerHeight; return range > 0 ? clamp(-r.top / range, 0, 1) : 0; };
  function tick(now) {
    const dt = Math.min(100, now - (last_t || now)); last_t = now;
    shown += (target - shown) * (1 - Math.pow(1 - .12, dt / 16.667));
    if (loadK < 1) loadK = clamp((now - loadStart) / 1300, 0, 1);
    if (Math.abs(target - shown) < .0003 && loadK >= 1) { shown = target; raf = null; last_t = 0; }
    else raf = requestAnimationFrame(tick);
    scene(shown); captions(shown);
  }
  const kick = () => { if (raf === null && onScreen && scrub) raf = requestAnimationFrame(tick); };
  function onScroll() {
    target = progress();
    const s = target > .015; if (s !== scrolled) { scrolled = s; stage.classList.toggle('scrolled', s); }
    kick();
  }
  new IntersectionObserver(e => { onScreen = e[0].isIntersecting; if (onScreen) kick(); }).observe(hero);

  /* ---------- le cinque condizioni del hero statico (uguali al CSS) ---------- */
  const GATES = [
    '(max-width: 720px)',
    '(orientation: portrait) and (max-width: 1024px)',
    '(orientation: portrait) and (pointer: coarse)',
    '(orientation: landscape) and (pointer: coarse) and (max-height: 560px)',
    '(prefers-reduced-motion: reduce)'
  ];
  const MQ = GATES.map(q => matchMedia(q));
  function enable() {
    if (scrub) return; scrub = true;
    for (const k in cache) delete cache[k];
    bands.forEach(b => { b.op = -1; b.k = -1; });
    loadStart = performance.now(); loadK = 0;
    addEventListener('scroll', onScroll, { passive: true });
    measure(); target = shown = progress(); onScroll(); kick();
  }
  function disable() {
    if (!scrub && stage.dataset.mode === 'static') return;
    scrub = false; stage.dataset.mode = 'static';
    removeEventListener('scroll', onScroll);
    if (raf !== null) { cancelAnimationFrame(raf); raf = null; }
  }
  function mode() { if (MQ.some(m => m.matches)) disable(); else { stage.dataset.mode = 'scrub'; enable(); } }
  MQ.forEach(m => m.addEventListener('change', mode));
  mode();
  addEventListener('resize', () => { if (scrub) { measure(); onScroll(); kick(); } }, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (scrub) { measure(); scene(shown); } });

  /* ---------- ingressi delle sezioni ---------- */
  const groups = new Map();
  $$('.reveal').forEach(r => { const p = r.parentElement, n = groups.get(p) || 0; groups.set(p, n + 1); r.style.setProperty('--d', (Math.min(n, 6) * .08).toFixed(2) + 's'); });
  const fmt = new Intl.NumberFormat('it-IT', { useGrouping: 'always', maximumFractionDigits: 0 });
  function countUp(n) {
    const to = +n.dataset.count;
    if (reduceMQ.matches || to === 0) { n.textContent = fmt.format(to); return; }
    const t0 = performance.now(); let lastTxt = '';
    const step = now => { const t = clamp((now - t0) / 1300, 0, 1), txt = fmt.format(Math.round(to * easeOut(t))); if (txt !== lastTxt) { lastTxt = txt; n.textContent = txt; } if (t < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    const t = e.target; t.classList.add('in'); io.unobserve(t);
    setTimeout(() => t.classList.add('done'), 1600);
    $$('[data-count]', t).forEach(countUp);
  }), { rootMargin: '0px 0px -10% 0px', threshold: .1 });
  $$('.reveal').forEach(r => io.observe(r));

  /* ---------- il momento interattivo: quanto vale un piccolo risparmio ---------- */
  const rm = $('#r-m'), ry = $('#r-y'), rr = $('#r-r');
  if (rm && ry && rr) {
    const om = $('#o-m'), oy = $('#o-y'), or = $('#o-r'), total = $('#c-total'), splitOut = $('#c-split'), bars = $('#c-bars');
    const eur = v => fmt.format(Math.round(v)) + ' €';
    let shownTotal = null, animRaf = null;
    function grow(monthly, years, rate) {
      const r = rate / 100 / 12, out = []; let bal = 0;
      for (let m = 1; m <= years * 12; m++) { bal = bal * (1 + r) + monthly; if (m % 12 === 0) out.push(bal); }
      return out;
    }
    function animateTo(v) {
      if (reduceMQ.matches || shownTotal === null) { shownTotal = v; total.textContent = eur(v); return; }
      const from = shownTotal, t0 = performance.now(); cancelAnimationFrame(animRaf);
      const step = now => { const t = clamp((now - t0) / 450, 0, 1); shownTotal = from + (v - from) * easeOut(t); total.textContent = eur(shownTotal); if (t < 1) animRaf = requestAnimationFrame(step); };
      animRaf = requestAnimationFrame(step);
    }
    function update() {
      const m = +rm.value, y = +ry.value, r = +rr.value;
      om.textContent = eur(m); oy.textContent = y === 1 ? '1 anno' : y + ' anni'; or.textContent = String(r).replace('.', ',') + '%';
      const series = grow(m, y, r), fin = series[series.length - 1], paid = m * 12 * y;
      animateTo(fin);
      splitOut.textContent = `di cui versati ${eur(paid)} · crescita ${eur(Math.max(0, fin - paid))}`;
      const max = fin || 1;
      if (bars.children.length !== series.length) { bars.textContent = ''; series.forEach(() => bars.appendChild(document.createElement('i'))); }
      series.forEach((v, i) => { const el = bars.children[i]; el.style.height = Math.max(2, v / max * 100) + '%'; });
    }
    [rm, ry, rr].forEach(i => i.addEventListener('input', update));
    update();
  }

  /* ---------- barra di navigazione: chiara sulle sezioni chiare ---------- */
  const nav = $('#nav'), lightSet = new Set();
  const navIO = new IntersectionObserver(es => {
    es.forEach(e => e.isIntersecting ? lightSet.add(e.target) : lightSet.delete(e.target));
    nav.classList.toggle('on-light', lightSet.size > 0);
  }, { rootMargin: '-30px 0px -92% 0px' });
  $$('.why, .features, .devices, .calc, .faq').forEach(s => navIO.observe(s));

  /* ---------- movimento ridotto dal vivo ---------- */
  reduceMQ.addEventListener('change', e => { if (e.matches) $$('.reveal').forEach(r => r.classList.add('in', 'done')); mode(); });
  if (reduceMQ.matches) $$('.reveal').forEach(r => r.classList.add('in', 'done'));
  document.addEventListener('visibilitychange', () => document.body.classList.toggle('paused', document.hidden));
})();
