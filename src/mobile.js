// Finance OS 1.6.c · interfaccia per telefono.
// Aggiunge, sopra l'app già disegnata, una barra in basso con le sezioni principali
// e un pulsante menu che apre l'elenco completo delle sezioni. Sul computer non si vede nulla.
const MAIN = [
  ['Dashboard', 'Panoramica', '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'],
  ['Movimenti', 'Movimenti', '<path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4"/>'],
  ['Budget', 'Budget', '<path d="M21 12A9 9 0 1 1 12 3v9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/>'],
  ['Obiettivi', 'Obiettivi', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>']
];
const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const MENU_ICON = '<path d="M4 7h16M4 12h16M4 17h16"/>';
const CLOSE_ICON = '<path d="M6 6l12 12M18 6 6 18"/>';
const phone = matchMedia('(max-width: 760px)');

function setMenu(layout, open) {
  layout.classList.toggle('menu-open', open);
  document.documentElement.classList.toggle('menu-lock', open && phone.matches);
  const b = layout.querySelector('.mnav-toggle');
  if (b) { b.setAttribute('aria-expanded', String(open)); b.setAttribute('aria-label', open ? 'Chiudi menu' : 'Apri menu'); b.innerHTML = svg(open ? CLOSE_ICON : MENU_ICON); }
  const tab = layout.querySelector('.tabbar [data-tab-menu]');
  if (tab) tab.setAttribute('aria-expanded', String(open));
  if (open) layout.querySelector('aside nav button.on, aside nav button')?.focus({ preventScroll: true });
}

function enhance() {
  const layout = document.querySelector('#app > .layout');
  if (!layout || layout.dataset.mobile === '1') return;
  layout.dataset.mobile = '1';
  const aside = layout.querySelector(':scope > aside');
  const current = aside?.querySelector('nav button.on')?.dataset.page || 'Dashboard';

  // pulsante menu nella barra in alto
  if (aside && !aside.querySelector('.mnav-toggle')) {
    const t = document.createElement('button');
    t.type = 'button'; t.className = 'mnav-toggle'; t.setAttribute('aria-expanded', 'false'); t.setAttribute('aria-label', 'Apri menu');
    t.innerHTML = svg(MENU_ICON);
    t.addEventListener('click', () => setMenu(layout, !layout.classList.contains('menu-open')));
    aside.querySelector('.brand-mark')?.after(t);
  }

  // barra delle sezioni principali
  const bar = document.createElement('nav');
  bar.className = 'tabbar'; bar.setAttribute('aria-label', 'Sezioni principali');
  const inMain = MAIN.some(([p]) => p === current);
  bar.innerHTML = MAIN.map(([p, label, d]) => `<button type="button" data-tab="${p}" ${p === current ? 'class="on" aria-current="page"' : ''}>${svg(d)}<span>${label}</span></button>`).join('')
    + `<button type="button" data-tab-menu aria-expanded="false" ${inMain ? '' : 'class="on"'}>${svg(MENU_ICON)}<span>${inMain ? 'Altro' : current}</span></button>`;
  bar.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-tab-menu')) { setMenu(layout, !layout.classList.contains('menu-open')); return; }
    setMenu(layout, false);
    layout.querySelector(`aside nav button[data-page="${b.dataset.tab}"]`)?.click();
  });
  layout.appendChild(bar);

  // chiusura: tocco su una voce, tasto Esc, ritorno a schermo largo
  aside?.querySelector('nav')?.addEventListener('click', () => setMenu(layout, false));
}

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const layout = document.querySelector('#app > .layout.menu-open');
  if (layout) { setMenu(layout, false); layout.querySelector('.mnav-toggle')?.focus(); }
});
phone.addEventListener('change', () => { const l = document.querySelector('#app > .layout'); if (l) setMenu(l, false); });

const root = document.querySelector('#app');
if (root) {
  new MutationObserver(() => { document.documentElement.classList.remove('menu-lock'); enhance(); }).observe(root, { childList: true });
  enhance();
}

// 1.8.c · Su iPhone e iPad il Periodo in alto usa la stessa misura di testo degli altri pulsanti (13,5 px).
// Safari ingrandirebbe la pagina toccandolo: maximum-scale lo evita, e su iOS lo zoom con due dita resta attivo.
{
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const vp = document.querySelector('meta[name=viewport]');
  if (ios && vp && !/maximum-scale/.test(vp.content)) vp.content += ',maximum-scale=1';
}
