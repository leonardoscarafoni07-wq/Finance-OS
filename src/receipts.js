// Finance OS 1.9.c · Sezioni Scontrini e Spesa.
// Foto da galleria o fotocamera (anche HEIC), anteprima prima del salvataggio, più immagini per scontrino,
// visualizzazione a schermo intero, sostituzione ed eliminazione, lettura automatica di articoli e prezzi.
import * as d from './domain.js';
import { prepare } from './image-tools.js';
import { persist, dataUrlToBlob } from './attachments.js';
import { parseReceipt, guessCategory, CATEGORIES, productKey } from './receipt-parser.js';

const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const m = d.money;
const raw = n => n == null ? '' : String(n / 10000).replace('.', ',');
const toMinor = v => { const s = String(v ?? '').trim(); if (!s) return null; const n = d.minor(s); return n; };
const fmtDay = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Senza data';
const KINDS = { receipt: 'Scontrino', coupon: 'Coupon, codice sconto o promozione', invoice: 'Ricevuta o fattura' };
const MAX_IMAGES = 12;
const vendorHint = e => /fetch|import|load|network|404|script|worker/i.test(e?.message || '') ? ' Se il problema continua, verifica che la cartella vendor sia stata caricata per intero sul sito.' : '';

const list = s => s.extras?.receipts || [];
const own = r => r.__scope !== 'public';

// Bozza del nuovo scontrino: sopravvive ai ridisegni della pagina finché non viene salvata o annullata.
const drafts = new Map();
const draftFor = owner => { if (!drafts.has(owner)) drafts.set(owner, { images: [], fields: { date: d.today(), kind: 'receipt', link: 'none' }, items: null, ocr: null, busy: '' }); return drafts.get(owner); };
const resetDraft = owner => { const dr = drafts.get(owner); if (dr) for (const im of dr.images) URL.revokeObjectURL(im.url); drafts.delete(owner); };

/* ---------- interfaccia ---------- */
function itemsEditor(items, total) {
  const sum = items.reduce((n, i) => n + (i.price || 0) - (i.discount || 0), 0);
  const check = total == null ? '' : Math.abs(sum - total) < 100 ? `<p class="rc-ok">La somma degli articoli corrisponde al totale (${m(sum)}).</p>` : `<p class="rc-warn">Somma degli articoli ${m(sum)} · totale scontrino ${m(total)}: controlla le righe evidenziate o aggiungi quelle mancanti.</p>`;
  return `<div class="rc-items"><div class="table"><table><thead><tr><th>Articolo</th><th>Q.tà</th><th>Prezzo (€)</th><th>Sconto (€)</th><th>Categoria</th><th></th></tr></thead><tbody>
  ${items.map((i, k) => `<tr data-row="${k}" class="${i.check ? 'rc-check' : ''}"><td><input data-k="name" value="${esc(i.name)}" maxlength="80" aria-label="Articolo"></td><td><input data-k="qty" value="${esc(String(i.qty ?? 1).replace('.', ','))}" inputmode="decimal" aria-label="Quantità"></td><td><input data-k="price" value="${esc(raw(i.price))}" inputmode="decimal" aria-label="Prezzo"></td><td><input data-k="discount" value="${esc(i.discount ? raw(i.discount) : '')}" inputmode="decimal" aria-label="Sconto"></td><td><select data-k="category" aria-label="Categoria">${CATEGORIES.map(c => `<option ${c === i.category ? 'selected' : ''}>${c}</option>`).join('')}</select></td><td><button type="button" class="secondary rc-x" data-item-remove="${k}" aria-label="Rimuovi riga">×</button></td></tr>`).join('')}
  </tbody></table></div>${items.some(i => i.check) ? '<p class="rc-warn rc-check-note">Le righe evidenziate sono state ricostruite o completate dal totale: verificale sulla foto.</p>' : ''}<div class="rc-items-foot"><button type="button" class="secondary" data-item-add>＋ Aggiungi riga</button>${check}</div></div>`;
}
function readItems(root) {
  return [...root.querySelectorAll('.rc-items tbody tr')].map(tr => {
    const v = n => tr.querySelector(`[data-k=${n}]`).value;
    const name = v('name').trim(); if (!name) return null;
    const price = toMinor(v('price')); if (price == null || price < 0) throw Error(`Prezzo non valido per “${name}”.`);
    const discount = toMinor(v('discount')) || 0;
    const qty = Number(String(v('qty') || '1').replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0 || qty > 10000) throw Error(`Quantità non valida per “${name}”.`);
    return { id: d.uid(), name: name.slice(0, 80), qty, price, discount: Math.max(0, discount), unit: Math.round(price / qty), category: CATEGORIES.includes(v('category')) ? v('category') : guessCategory(name) };
  }).filter(Boolean);
}
const fromParsed = p => p.items.map(i => ({ name: i.name, qty: i.qty, price: i.price == null ? null : Math.round(i.price * 10000), discount: Math.round((i.discount || 0) * 10000), category: i.category, check: !!(i.fixed || i.fromTotal || i.guess || i.price == null) }));

function composer(s, dr, ctx) {
  const f = dr.fields, accounts = s.accounts.filter(a => !a.archived);
  const expenses = s.transactions.filter(t => own(t) && t.amount < 0).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 200);
  return `<section class="panel full rc-composer" id="rc-composer">
  <div class="inv-section-title"><div><h3>Nuovo scontrino</h3><p class="muted">Scontrini, ricevute, coupon e codici sconto. Fino a ${MAX_IMAGES} foto per voce.</p></div></div>
  <div class="rc-drop" data-rc-drop tabindex="0">
    <div class="rc-pick">
      <label class="rc-btn"><input type="file" accept="image/*" capture="environment" data-rc-camera hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13" r="3.5"/></svg>Scatta una foto</label>
      <label class="rc-btn secondary"><input type="file" accept="image/*,.heic,.heif" multiple data-rc-files hidden><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 16 5-5 4 4 3-3 6 6"/><circle cx="15.5" cy="8.5" r="1.5"/></svg>Galleria, screenshot o file</label>
    </div>
    <p class="muted rc-drop-hint">JPEG, PNG, WebP e HEIC. Sul computer puoi anche trascinare qui le immagini o incollarle.</p>
    ${dr.busy ? `<p class="rc-busy" role="status">${esc(dr.busy)}</p>` : ''}
    ${dr.images.length ? `<div class="rc-staged">${dr.images.map((im, i) => `<figure><button type="button" class="rc-thumb" data-staged-view="${i}" aria-label="Apri anteprima"><img src="${im.url}" alt="Anteprima ${i + 1}"></button><figcaption>${Math.round(im.blob.size / 1024)} KB<span><button type="button" class="secondary rc-small" data-staged-replace="${i}">Sostituisci</button><button type="button" class="secondary rc-small" data-staged-remove="${i}">Rimuovi</button></span></figcaption></figure>`).join('')}</div>` : ''}
  </div>
  <form class="inv-form rc-form" data-rc-new>
    <label>Tipo<select name="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${f.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label>Data<input type="date" name="date" value="${esc(f.date || '')}"></label>
    <label>Negozio o emittente<input name="merchant" maxlength="80" value="${esc(f.merchant || '')}" placeholder="Es. Supermercato"></label>
    <label>Totale (€)<input name="total" inputmode="decimal" value="${esc(f.total || '')}" placeholder="Facoltativo"></label>
    <label class="rc-coupon">Codice sconto<input name="code" maxlength="60" value="${esc(f.code || '')}" autocapitalize="characters"></label>
    <label class="rc-coupon">Valido fino al<input type="date" name="expires" value="${esc(f.expires || '')}"></label>
    <label class="inv-wide">Movimento<select name="link"><option value="none" ${f.link === 'none' ? 'selected' : ''}>Nessun movimento</option>${accounts.length ? `<option value="new" ${f.link === 'new' ? 'selected' : ''}>Registra una spesa con il totale</option>` : ''}${expenses.length ? `<option value="existing" ${f.link === 'existing' ? 'selected' : ''}>Collega a un movimento già registrato</option>` : ''}</select></label>
    <label class="rc-link-new">Conto<select name="account">${accounts.map(a => `<option value="${esc(a.id)}" ${f.account === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
    <label class="rc-link-new">Categoria<select name="category">${ctx.cats.map(c => `<option ${(f.category || 'Alimentari') === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <label class="inv-wide rc-link-existing">Movimento da collegare<select name="tx">${expenses.map(t => `<option value="${esc(t.id)}" ${f.tx === t.id ? 'selected' : ''}>${esc(t.date)} · ${esc(t.description)} · ${m(t.amount)}</option>`).join('')}</select></label>
    <label class="inv-wide">Note<input name="note" maxlength="300" value="${esc(f.note || '')}"></label>
    <div class="inv-wide rc-ocr">
      <div><b>Articoli e prezzi</b><p class="muted">${dr.ocr ? esc(dr.ocr) : 'Finance OS può leggere lo scontrino dalla foto e compilare l’elenco degli acquisti. Il riconoscimento avviene sul dispositivo: la foto non viene inviata a nessun servizio.'}</p></div>
      <button type="button" class="secondary" data-rc-ocr ${dr.images.length ? '' : 'disabled'}>Leggi lo scontrino</button>
    </div>
    ${dr.items ? `<div class="inv-wide">${itemsEditor(dr.items, toMinorSafe(f.total))}</div>` : ''}
    <div class="inv-wide rc-actions"><button ${dr.busy ? 'disabled' : ''}>Salva</button>${dr.images.length || dr.items ? '<button type="button" class="secondary" data-rc-cancel>Annulla</button>' : ''}</div>
    <p class="notice inv-wide" role="alert"></p>
  </form></section>`;
}
function toMinorSafe(v) { try { return toMinor(v); } catch { return null; } }

function card(s, r) {
  const tx = r.tx ? s.transactions.find(t => t.id === r.tx) : null;
  const items = r.items || [];
  return `<article class="panel rc-card" data-rc-card="${esc(r.id)}">
  <div class="rc-gallery">${(r.images || []).map((im, i) => `<button type="button" class="rc-thumb" data-view="${esc(r.id)}" data-index="${i}" aria-label="Apri foto ${i + 1} a schermo intero"><img data-att="${esc(im.id)}" alt="Foto ${i + 1} di ${esc(r.merchant || KINDS[r.kind] || 'scontrino')}"></button>`).join('') || '<div class="rc-noimg">Nessuna foto</div>'}</div>
  <div class="rc-body">
    <div class="rc-head"><div><span class="inv-kicker">${esc(KINDS[r.kind] || 'Scontrino')}${r.__scope === 'public' ? ' · profilo principale' : ''}</span><h3>${esc(r.merchant || 'Senza nome')}</h3><p class="muted">${fmtDay(r.date)}${r.code ? ` · codice <b class="rc-code">${esc(r.code)}</b>` : ''}${r.expires ? ` · valido fino al ${fmtDay(r.expires)}` : ''}</p></div><strong>${r.total == null ? '' : m(r.total)}</strong></div>
    ${tx ? `<p class="rc-tx">Movimento: ${esc(tx.date)} · ${esc(tx.description)} · ${m(tx.amount)}</p>` : ''}
    ${items.length ? `<details class="rc-list"><summary>${items.length} articoli · ${m(items.reduce((n, i) => n + i.price - (i.discount || 0), 0))}</summary><ul>${items.map(i => `<li><span>${esc(i.name)}${i.qty !== 1 ? ` <small>× ${String(i.qty).replace('.', ',')}</small>` : ''}</span><em>${esc(i.category)}</em><b>${m(i.price - (i.discount || 0))}</b></li>`).join('')}</ul></details>` : ''}
    ${r.note ? `<p class="muted">${esc(r.note)}</p>` : ''}
    ${own(r) ? `<div class="rc-card-actions">
      <label class="secondary rc-small rc-btn-sm"><input type="file" accept="image/*,.heic,.heif" multiple hidden data-add-photos="${esc(r.id)}">Aggiungi foto</label>
      ${(r.images || []).length ? `<button type="button" class="secondary rc-small" data-read="${esc(r.id)}">${items.length ? 'Rileggi articoli' : 'Leggi articoli'}</button>` : ''}
      <button type="button" class="secondary rc-small" data-edit="${esc(r.id)}">Modifica</button>
      <button type="button" class="secondary rc-small" data-delete="${esc(r.id)}">Elimina</button></div>` : ''}
  </div></article>`;
}

export function receiptsPage(s, ctx) {
  const dr = draftFor(ctx.owner), rows = [...list(s)].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || '').localeCompare(a.created || ''));
  const legacy = s.transactions.filter(t => own(t) && typeof t.receipt === 'string' && t.receipt.startsWith('data:image/')).length;
  return `${ctx.readOnly ? '<section class="panel full"><p class="muted">Sezione in sola lettura in questa modalità.</p></section>' : composer(s, dr, ctx)}
  ${legacy ? `<section class="panel full rc-migrate" role="status">Sto spostando ${legacy} foto delle versioni precedenti nel nuovo archivio cifrato degli allegati…</section>` : ''}
  <section class="panel full rc-archive"><div class="inv-section-title"><div><h3>Archivio</h3><p class="muted" data-rc-usage>${rows.length} voci salvate</p></div><label class="inv-search rc-search">Cerca<input type="search" data-rc-filter placeholder="Negozio, codice, articolo…"></label></div>
  <div class="rc-grid">${rows.map(r => card(s, r)).join('') || '<div class="inv-empty"><h3>Nessuno scontrino salvato</h3><p>Scatta una foto o scegli un’immagine dalla galleria per iniziare.</p></div>'}</div></section>`;
}

export function movementsTeaser(s) {
  const n = list(s).length;
  return `<section class="panel full rc-teaser"><div><h3>Scontrini e ricevute</h3><p class="muted">${n ? `${n} voci in archivio, con foto cifrate e articoli letti in automatico.` : 'Fotografa scontrini, coupon e ricevute e collegali ai movimenti.'}</p></div><button type="button" data-page="Scontrini" data-rc-open>Apri Scontrini</button></section>`;
}

/* ---------- Spesa ---------- */
export function shoppingPage(s, month) {
  const all = list(s).flatMap(r => (r.items || []).map(i => ({ ...i, date: r.date, merchant: r.merchant, rid: r.id })));
  const inMonth = all.filter(i => (i.date || '').startsWith(month));
  const spent = inMonth.reduce((n, i) => n + i.price - (i.discount || 0), 0), saved = inMonth.reduce((n, i) => n + (i.discount || 0), 0);
  const byCat = new Map(); for (const i of inMonth) byCat.set(i.category || 'Altro', (byCat.get(i.category || 'Altro') || 0) + i.price - (i.discount || 0));
  const cats = [...byCat].sort((a, b) => b[1] - a[1]);
  const prods = new Map();
  for (const i of all) { const k = productKey(i.name); if (!k) continue; const p = prods.get(k) || { name: i.name, rows: [] }; p.rows.push(i); prods.set(k, p); }
  const repeated = [...prods.values()].filter(p => p.rows.length > 1).map(p => { const unit = p.rows.map(r => ({ date: r.date, v: Math.round((r.price - (r.discount || 0)) / (r.qty || 1)), merchant: r.merchant })).sort((a, b) => (a.date || '').localeCompare(b.date || '')); return { name: p.name, n: p.rows.length, last: unit.at(-1), min: Math.min(...unit.map(u => u.v)), max: Math.max(...unit.map(u => u.v)) }; }).sort((a, b) => b.n - a.n).slice(0, 12);
  const label = new Date(month + '-15T12:00:00').toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
  return `<section class="panel full rc-shop"><div class="inv-section-title"><div><span class="inv-kicker">FINANCE OS / SPESA</span><h3>Cosa hai comprato · ${esc(label)}</h3><p class="muted">Articoli letti dagli scontrini e controllati da te. Cambia mese dal selettore del periodo in alto.</p></div><button type="button" data-page="Scontrini">＋ Aggiungi scontrino</button></div>
  <div class="inv-overview inv-mini"><div class="inv-kpi"><small>Speso in articoli</small><strong>${m(spent)}</strong><span>${inMonth.length} articoli</span></div><div class="inv-kpi"><small>Risparmiato con sconti</small><strong>${m(saved)}</strong><span>Sconti e promozioni sugli scontrini</span></div><div class="inv-kpi"><small>Scontrini del mese</small><strong>${new Set(inMonth.map(i => i.rid)).size}</strong><span>Con articoli registrati</span></div></div>
  ${cats.length ? `<div class="rc-cats">${cats.map(([c, v]) => `<div class="rc-cat"><span>${esc(c)}</span><div class="bar"><i style="width:${Math.max(2, v / Math.max(1, cats[0][1]) * 100)}%"></i></div><b>${m(v)}</b></div>`).join('')}</div>` : '<p class="muted">Nessun articolo registrato in questo mese. Leggi uno scontrino dalla sezione Scontrini.</p>'}
  </section>
  <section class="panel full"><div class="inv-section-title"><div><h3>Articoli</h3></div><label class="inv-search rc-search">Cerca un prodotto<input type="search" data-shop-filter placeholder="Es. latte"></label></div>
  <div class="table rc-shop-table"><table><thead><tr><th>Data</th><th>Articolo</th><th>Negozio</th><th>Categoria</th><th>Q.tà</th><th>Importo</th></tr></thead><tbody>${inMonth.sort((a, b) => (b.date || '').localeCompare(a.date || '')).map(i => `<tr data-shop-row="${esc(productKey(i.name) + ' ' + String(i.merchant || '').toUpperCase())}"><td>${esc(i.date || '')}</td><td>${esc(i.name)}</td><td>${esc(i.merchant || '')}</td><td>${esc(i.category)}</td><td>${String(i.qty).replace('.', ',')}</td><td>${m(i.price - (i.discount || 0))}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nessun articolo nel mese selezionato.</td></tr>'}</tbody></table></div></section>
  ${repeated.length ? `<section class="panel full"><div class="inv-section-title"><div><h3>Prezzi a confronto</h3><p class="muted">Prodotti acquistati più volte, su tutti gli scontrini salvati. Prezzo per unità o per pezzo.</p></div></div><div class="table"><table><thead><tr><th>Prodotto</th><th>Acquisti</th><th>Ultimo prezzo</th><th>Minimo</th><th>Massimo</th></tr></thead><tbody>${repeated.map(p => `<tr><td>${esc(p.name)}</td><td>${p.n}</td><td>${m(p.last.v)} <small class="muted">${esc(p.last.date || '')} · ${esc(p.last.merchant || '')}</small></td><td>${m(p.min)}</td><td>${m(p.max)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
}

/* ---------- visualizzatore a schermo intero ---------- */
async function viewer({ title, images, start = 0, vaultFor, onReplace, onRemove }) {
  document.querySelector('#rc-viewer')?.remove();
  const el = document.createElement('dialog'); el.id = 'rc-viewer'; el.className = 'rc-viewer';
  let i = start;
  el.innerHTML = `<div class="rc-viewer-bar"><span class="rc-viewer-title"></span><div>${onReplace ? '<label class="secondary rc-small rc-btn-sm"><input type="file" accept="image/*,.heic,.heif" hidden data-v-replace>Sostituisci</label>' : ''}${onRemove ? '<button type="button" class="secondary rc-small" data-v-remove>Elimina</button>' : ''}<a class="secondary rc-small rc-btn-sm" data-v-download download>Scarica</a><button type="button" class="rc-small" data-v-close aria-label="Chiudi">Chiudi</button></div></div><div class="rc-viewer-stage"><button type="button" class="rc-nav rc-prev" aria-label="Foto precedente">‹</button><div class="rc-viewer-scroll"><img alt=""></div><button type="button" class="rc-nav rc-next" aria-label="Foto successiva">›</button></div><p class="rc-viewer-err" role="alert"></p>`;
  document.body.append(el);
  const img = el.querySelector('img'), err = el.querySelector('.rc-viewer-err');
  const show = async () => {
    const im = images[i]; if (!im) { el.close(); return; }
    el.querySelector('.rc-viewer-title').textContent = `${title} · ${i + 1} di ${images.length}`;
    el.querySelector('.rc-prev').hidden = el.querySelector('.rc-next').hidden = images.length < 2;
    err.textContent = ''; img.removeAttribute('src');
    try { const u = await vaultFor().url(im.id); if (!u) throw Error('Foto non disponibile su questo dispositivo e non scaricabile in questo momento.'); img.src = u; img.alt = `Foto ${i + 1}`; const a = el.querySelector('[data-v-download]'); a.href = u; a.download = (title || 'scontrino').replace(/[^\p{L}\d]+/gu, '-') + `-${i + 1}.jpg`; }
    catch (e) { err.textContent = e.message; }
  };
  el.querySelector('.rc-prev').onclick = () => { i = (i - 1 + images.length) % images.length; show(); };
  el.querySelector('.rc-next').onclick = () => { i = (i + 1) % images.length; show(); };
  el.querySelector('[data-v-close]').onclick = () => el.close();
  el.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') el.querySelector('.rc-prev').click(); if (e.key === 'ArrowRight') el.querySelector('.rc-next').click(); });
  let x0 = null; el.querySelector('.rc-viewer-scroll').addEventListener('touchstart', e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  el.querySelector('.rc-viewer-scroll').addEventListener('touchend', e => { if (x0 == null || images.length < 2 || window.visualViewport?.scale > 1.05) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 60) (dx > 0 ? el.querySelector('.rc-prev') : el.querySelector('.rc-next')).click(); });
  el.querySelector('[data-v-remove]')?.addEventListener('click', async () => { if (!confirm('Eliminare questa foto?')) return; try { await onRemove(images[i], i); el.close(); } catch (e) { err.textContent = e.message; } });
  el.querySelector('[data-v-replace]')?.addEventListener('change', async e => { const f = e.target.files?.[0]; if (!f) return; err.textContent = 'Preparo la nuova foto…'; try { await onReplace(images[i], i, f); el.close(); } catch (x) { err.textContent = x.message; } });
  el.addEventListener('close', () => el.remove());
  el.showModal(); show();
}

/* ---------- comportamento ---------- */
export function wireReceipts({ root, s, change, ctx, go }) {
  const area = root.querySelector('main'); if (!area) return;
  const comp = root.querySelector('#rc-composer');
  const dr = draftFor(ctx.owner);
  const rerender = () => ctx.render();
  const notice = (msg, el = comp?.querySelector('.notice')) => { if (el) el.textContent = msg; };

  // miniature dell'archivio, caricate e decifrate dopo il disegno della pagina
  const vaultFor = row => ctx.vaultFor(row);
  root.querySelectorAll('img[data-att]').forEach(async img => {
    const row = list(s).find(r => (r.images || []).some(x => x.id === img.dataset.att));
    try { const u = await vaultFor(row).url(img.dataset.att); if (u) img.src = u; else img.closest('.rc-thumb')?.classList.add('rc-missing'); }
    catch { img.closest('.rc-thumb')?.classList.add('rc-missing'); }
  });
  const usage = root.querySelector('[data-rc-usage]');
  if (usage && !ctx.demo) ctx.vault()?.usage().then(b => { const remote = ctx.vault().remote; usage.textContent = `${list(s).length} voci salvate · allegati su questo dispositivo ${(b / 1048576).toFixed(1).replace('.', ',')} MB${remote.state === 'missing' ? ' · sincronizzazione foto non attiva sul server' : remote.state === 'offline' ? ' · foto in attesa di sincronizzazione' : ctx.cloud ? ' · foto sincronizzate con l’account' : ' · solo su questo dispositivo'}`; }).catch(() => {});
  if (ctx.cloud && !ctx.demo) ctx.vault()?.flush().catch(() => {});

  // filtro archivio
  const filter = root.querySelector('[data-rc-filter]');
  if (filter) filter.oninput = () => { const t = filter.value.trim().toUpperCase(); root.querySelectorAll('[data-rc-card]').forEach(c => { c.hidden = !!t && !c.innerText.toUpperCase().includes(t); }); };
  const shopFilter = root.querySelector('[data-shop-filter]');
  if (shopFilter) shopFilter.oninput = () => { const t = productKey(shopFilter.value); root.querySelectorAll('[data-shop-row]').forEach(r => { r.hidden = !!t && !r.dataset.shopRow.includes(t); }); };
  if (!ctx.pruned && !ctx.demo && !ctx.readOnly && ctx.vault()) { ctx.pruned = true; ctx.vault().prune(ctx.allReferenced()).catch(() => {}); }

  // migrazione delle foto salvate dalle versioni precedenti dentro i movimenti (campo "receipt")
  if (!ctx.readOnly && !ctx.migrating && s.transactions.some(t => own(t) && typeof t.receipt === 'string' && t.receipt.startsWith('data:image/'))) {
    ctx.migrating = true;
    (async () => {
      const moved = [];
      for (const t of s.transactions.filter(t => own(t) && typeof t.receipt === 'string')) {
        const blob = dataUrlToBlob(t.receipt);
        if (!blob) { moved.push({ tx: t.id, meta: null }); continue; }
        moved.push({ tx: t.id, meta: await ctx.vault().put(blob, { name: 'ricevuta' }), date: t.date, merchant: t.description, total: t.amount < 0 ? -t.amount : null });
      }
      await change('Spostamento foto nel nuovo archivio allegati', data => {
        data.extras ??= {}; data.extras.receipts ??= [];
        for (const mv of moved) {
          const t = data.transactions.find(x => x.id === mv.tx); if (!t) continue;
          delete t.receipt;
          if (mv.meta) data.extras.receipts.push({ id: d.uid(), kind: 'receipt', date: mv.date, merchant: mv.merchant, total: mv.total, tx: mv.tx, note: '', images: [mv.meta], items: [], created: new Date().toISOString() });
        }
      });
    })().catch(e => alert('Spostamento delle vecchie foto non riuscito: ' + e.message)).finally(() => { ctx.migrating = false; });
  }

  if (!comp) return wireArchive();
  const form = comp.querySelector('form');
  const keepFields = () => { const fd = Object.fromEntries(new FormData(form)); Object.assign(dr.fields, fd); try { if (dr.items) dr.items = readItems(comp); } catch { /* righe incomplete: restano nel DOM fino al salvataggio */ } };
  const syncLink = () => { const v = form.elements.link.value; comp.querySelectorAll('.rc-link-new').forEach(x => x.hidden = v !== 'new'); comp.querySelectorAll('.rc-link-existing').forEach(x => x.hidden = v !== 'existing'); comp.querySelectorAll('.rc-coupon').forEach(x => x.hidden = form.elements.kind.value !== 'coupon'); };
  form.elements.link.onchange = syncLink; form.elements.kind.onchange = syncLink; syncLink();

  async function addFiles(files, replaceIndex = null) {
    files = [...files].filter(Boolean);
    if (!files.length) return;
    keepFields();
    if (replaceIndex == null && dr.images.length + files.length > MAX_IMAGES) { notice(`Puoi allegare al massimo ${MAX_IMAGES} foto per voce.`); return; }
    const errors = [];
    for (const [n, file] of files.entries()) {
      dr.busy = `Preparo ${files.length > 1 ? `la foto ${n + 1} di ${files.length}` : 'la foto'}…`; rerender();
      try {
        const out = await prepare(file);
        const im = { blob: out.blob, url: URL.createObjectURL(out.blob), w: out.width, h: out.height, name: out.name };
        if (replaceIndex != null) { URL.revokeObjectURL(dr.images[replaceIndex].url); dr.images[replaceIndex] = im; }
        else dr.images.push(im);
      } catch (e) { errors.push(e.message); }
    }
    dr.busy = ''; rerender();
    if (errors.length) setTimeout(() => notice(errors.join(' ')), 0);
  }
  comp.querySelector('[data-rc-camera]').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  comp.querySelector('[data-rc-files]').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  const drop = comp.querySelector('[data-rc-drop]');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('rc-over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('rc-over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('rc-over'); addFiles(e.dataTransfer.files); });
  if (!ctx.pasteBound) { ctx.pasteBound = true; document.addEventListener('paste', e => { const c = document.querySelector('#rc-composer'); if (!c || e.target.closest?.('input,textarea')) return; const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/')); if (files.length) { e.preventDefault(); c.dispatchEvent(new CustomEvent('rc-paste', { detail: files })); } }); }
  comp.addEventListener('rc-paste', e => addFiles(e.detail));

  comp.querySelectorAll('[data-staged-remove]').forEach(b => b.onclick = () => { keepFields(); const [im] = dr.images.splice(+b.dataset.stagedRemove, 1); URL.revokeObjectURL(im.url); rerender(); });
  comp.querySelectorAll('[data-staged-replace]').forEach(b => b.onclick = () => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*,.heic,.heif'; inp.onchange = () => addFiles(inp.files, +b.dataset.stagedReplace); inp.click(); });
  comp.querySelectorAll('[data-staged-view]').forEach(b => b.onclick = () => {
    const i = +b.dataset.stagedView, im = dr.images[i];
    const el = document.createElement('dialog'); el.className = 'rc-viewer';
    el.innerHTML = `<div class="rc-viewer-bar"><span class="rc-viewer-title">Anteprima · ${i + 1} di ${dr.images.length} · ${im.w}×${im.h}</span><div><button type="button" class="rc-small" data-v-close>Chiudi</button></div></div><div class="rc-viewer-stage"><div class="rc-viewer-scroll"><img src="${im.url}" alt="Anteprima"></div></div>`;
    document.body.append(el); el.querySelector('[data-v-close]').onclick = () => el.close(); el.addEventListener('close', () => el.remove()); el.showModal();
  });
  comp.querySelector('[data-rc-cancel]')?.addEventListener('click', () => { resetDraft(ctx.owner); rerender(); });

  // righe articoli
  comp.querySelector('[data-item-add]')?.addEventListener('click', () => { keepFields(); dr.items = [...(dr.items || []), { name: '', qty: 1, price: 0, discount: 0, category: 'Altro' }]; rerender(); });
  comp.querySelectorAll('[data-item-remove]').forEach(b => b.onclick = () => { keepFields(); const rows = [...comp.querySelectorAll('.rc-items tbody tr')]; rows[+b.dataset.itemRemove]?.remove(); try { dr.items = readItems(comp); } catch { dr.items = (dr.items || []).filter((_, k) => k !== +b.dataset.itemRemove); } rerender(); });

  // lettura automatica
  comp.querySelector('[data-rc-ocr]')?.addEventListener('click', async () => {
    keepFields();
    if (!dr.images.length) return;
    dr.busy = 'Preparo il lettore di scontrini (solo la prima volta scarica circa 7 MB)…'; rerender();
    try {
      const { readText } = await import('./ocr.js');
      let text = '';
      for (const [k, im] of dr.images.entries()) {
        const r = await readText(im.blob, p => { if (p.status === 'recognizing text') { dr.busy = `Leggo la foto ${k + 1} di ${dr.images.length}… ${Math.round((p.progress || 0) * 100)}%`; const el = document.querySelector('.rc-busy'); if (el) el.textContent = dr.busy; } });
        text += '\n' + r.text;
      }
      const p = parseReceipt(text);
      if (p.merchant && !dr.fields.merchant) dr.fields.merchant = p.merchant;
      if (p.date) dr.fields.date = p.date;
      if (p.total != null && !dr.fields.total) dr.fields.total = String(p.total).replace('.', ',');
      dr.items = fromParsed(p);
      dr.ocr = p.items.length ? `Trovati ${p.items.length} articoli${p.total != null ? `, totale ${String(p.total.toFixed(2)).replace('.', ',')} €` : ''}${p.matches ? ' · la somma corrisponde al totale' : ''}. Controlla e correggi prima di salvare.` : 'Non ho riconosciuto righe di acquisto. Prova con una foto più nitida, dritta e ben illuminata, oppure aggiungi le righe a mano.';
      if (!p.items.length && !dr.items.length) dr.items = [];
    } catch (e) { dr.ocr = 'Lettura non riuscita: ' + e.message + vendorHint(e); }
    dr.busy = ''; rerender();
  });

  form.onsubmit = async e => {
    e.preventDefault();
    const btn = form.querySelector('button:not([type=button])'); btn.disabled = true;
    try {
      const v = Object.fromEntries(new FormData(form));
      const items = dr.items ? readItems(comp) : [];
      if (!dr.images.length && !items.length && !v.merchant.trim()) throw Error('Aggiungi almeno una foto oppure i dati dello scontrino.');
      const total = toMinor(v.total);
      if (total != null && total < 0) throw Error('Il totale deve essere positivo.');
      if (v.link === 'new' && (total == null || total <= 0)) throw Error('Per registrare la spesa serve il totale.');
      if (v.date && !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw Error('Data non valida.');
      const vault = ctx.vault(); if (!vault) throw Error('Archivio allegati non disponibile in questa modalità.');
      await persist();
      const metas = [];
      try { for (const im of dr.images) metas.push(await vault.put(im.blob, im)); }
      catch (err) { for (const mt of metas) await vault.remove(mt.id).catch(() => {}); throw err; }
      try {
        await change('Nuovo scontrino', data => {
          data.extras ??= {}; data.extras.receipts ??= [];
          const row = { id: d.uid(), kind: KINDS[v.kind] ? v.kind : 'receipt', date: v.date || '', merchant: v.merchant.trim().slice(0, 80), total, note: v.note.trim().slice(0, 300), images: metas, items, tx: '', created: new Date().toISOString() };
          if (row.kind === 'coupon') { row.code = (v.code || '').trim().slice(0, 60); row.expires = /^\d{4}-\d{2}-\d{2}$/.test(v.expires || '') ? v.expires : ''; }
          if (v.link === 'new') {
            if (!data.accounts.some(a => a.id === v.account)) throw Error('Conto non valido.');
            const t = { id: d.uid(), account: v.account, amount: -total, date: row.date || d.today(), description: row.merchant || 'Spesa', category: v.category || 'Alimentari', kind: 'Expense', status: 'Confirmed', receiptId: row.id };
            data.transactions.push(t); row.tx = t.id;
          } else if (v.link === 'existing') {
            if (!data.transactions.some(t => t.id === v.tx)) throw Error('Movimento non trovato.');
            if (data.extras.receipts.some(r => r.tx === v.tx)) throw Error('Quel movimento ha già uno scontrino collegato.');
            row.tx = v.tx;
          }
          data.extras.receipts.push(row);
        });
      } catch (err) { for (const mt of metas) await vault.remove(mt.id).catch(() => {}); throw err; }
      resetDraft(ctx.owner); rerender();
    } catch (err) { notice(err.message); btn.disabled = false; }
  };
  wireArchive();

  function wireArchive() {
    const find = id => list(s).find(r => r.id === id);
    root.querySelectorAll('[data-view]').forEach(b => b.onclick = () => {
      const r = find(b.dataset.view); if (!r) return;
      viewer({
        title: r.merchant || KINDS[r.kind] || 'Scontrino', images: r.images, start: +b.dataset.index, vaultFor: () => vaultFor(r),
        onRemove: own(r) && !ctx.readOnly ? async im => { await change('Eliminazione foto scontrino', data => { const x = data.extras.receipts.find(q => q.id === r.id); x.images = x.images.filter(q => q.id !== im.id); }); await vaultFor(r).remove(im.id); } : null,
        onReplace: own(r) && !ctx.readOnly ? async (im, i, file) => { const out = await prepare(file); const meta = await vaultFor(r).put(out.blob, { w: out.width, h: out.height, name: out.name }); try { await change('Sostituzione foto scontrino', data => { const x = data.extras.receipts.find(q => q.id === r.id); const k = x.images.findIndex(q => q.id === im.id); if (k < 0) throw Error('Foto non trovata.'); x.images[k] = meta; }); } catch (e) { await vaultFor(r).remove(meta.id); throw e; } await vaultFor(r).remove(im.id); } : null
      });
    });
    root.querySelectorAll('[data-add-photos]').forEach(inp => inp.onchange = async () => {
      const r = find(inp.dataset.addPhotos); const files = [...inp.files]; inp.value = ''; if (!r || !files.length) return;
      if ((r.images || []).length + files.length > MAX_IMAGES) { alert(`Massimo ${MAX_IMAGES} foto per voce.`); return; }
      const label = inp.closest('label'); const old = label.lastChild.textContent; label.lastChild.textContent = 'Preparo…';
      const metas = [];
      try {
        for (const f of files) { const out = await prepare(f); metas.push(await vaultFor(r).put(out.blob, { w: out.width, h: out.height, name: out.name })); }
        await change('Nuove foto scontrino', data => { const x = data.extras.receipts.find(q => q.id === r.id); x.images = [...(x.images || []), ...metas]; });
      } catch (e) { for (const mt of metas) await vaultFor(r).remove(mt.id).catch(() => {}); alert(e.message); label.lastChild.textContent = old; }
    });
    root.querySelectorAll('[data-delete]').forEach(b => b.onclick = async () => {
      const r = find(b.dataset.delete); if (!r) return;
      if (!confirm(`Eliminare “${r.merchant || 'questo scontrino'}” e le sue ${r.images?.length || 0} foto? Il movimento collegato resta.`)) return;
      try { await change('Eliminazione scontrino', data => { data.extras.receipts = data.extras.receipts.filter(q => q.id !== r.id); }); for (const im of r.images || []) await vaultFor(r).remove(im.id).catch(() => {}); }
      catch (e) { alert(e.message); }
    });
    root.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => editDialog(find(b.dataset.edit), false));
    root.querySelectorAll('[data-read]').forEach(b => b.onclick = () => editDialog(find(b.dataset.read), true));
  }

  async function editDialog(r, ocr) {
    if (!r) return;
    document.querySelector('#rc-edit')?.remove();
    const el = document.createElement('dialog'); el.id = 'rc-edit'; el.className = 'pro-dialog inv-dialog rc-edit';
    let items = (r.items || []).map(i => ({ ...i }));
    const paint = (msg = '') => {
      el.innerHTML = `<div class="inv-section-title"><h2>${ocr ? 'Articoli dello scontrino' : 'Modifica scontrino'}</h2><button type="button" class="secondary" data-close aria-label="Chiudi">×</button></div>
      <form class="inv-form"><label>Tipo<select name="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${r.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label>Data<input type="date" name="date" value="${esc(r.date || '')}"></label><label>Negozio o emittente<input name="merchant" maxlength="80" value="${esc(r.merchant || '')}"></label><label>Totale (€)<input name="total" inputmode="decimal" value="${esc(raw(r.total))}"></label>${r.kind === 'coupon' ? `<label>Codice sconto<input name="code" maxlength="60" value="${esc(r.code || '')}"></label><label>Valido fino al<input type="date" name="expires" value="${esc(r.expires || '')}"></label>` : ''}<label class="inv-wide">Note<input name="note" maxlength="300" value="${esc(r.note || '')}"></label>
      ${msg ? `<p class="inv-wide rc-busy" role="status">${esc(msg)}</p>` : ''}
      <div class="inv-wide">${itemsEditor(items, toMinorSafe(raw(r.total)))}</div>
      <button>Salva</button><p class="notice inv-wide" role="alert"></p></form>`;
      el.querySelector('[data-close]').onclick = () => el.close();
      el.querySelector('[data-item-add]').onclick = () => { try { items = readItems(el); } catch { } items.push({ name: '', qty: 1, price: 0, discount: 0, category: 'Altro' }); paint(); };
      el.querySelectorAll('[data-item-remove]').forEach(b => b.onclick = () => { el.querySelectorAll('.rc-items tbody tr')[+b.dataset.itemRemove]?.remove(); try { items = readItems(el); } catch { items.splice(+b.dataset.itemRemove, 1); } paint(); });
      const f = el.querySelector('form');
      f.onsubmit = async e => {
        e.preventDefault();
        try {
          const v = Object.fromEntries(new FormData(f)), list2 = readItems(el), total = toMinor(v.total);
          if (total != null && total < 0) throw Error('Totale non valido.');
          await change('Modifica scontrino', data => { const x = data.extras.receipts.find(q => q.id === r.id); if (!x) throw Error('Scontrino non trovato.'); Object.assign(x, { kind: KINDS[v.kind] ? v.kind : 'receipt', date: v.date || '', merchant: v.merchant.trim().slice(0, 80), total, note: v.note.trim().slice(0, 300), items: list2 }); if (x.kind === 'coupon') { x.code = (v.code || '').trim().slice(0, 60); x.expires = v.expires || ''; } });
          el.close();
        } catch (err) { f.querySelector('.notice').textContent = err.message; }
      };
    };
    document.body.append(el); el.addEventListener('close', () => el.remove());
    paint(ocr ? 'Leggo le foto sul dispositivo…' : ''); el.showModal();
    if (!ocr) return;
    try {
      const { readText } = await import('./ocr.js');
      let text = '';
      for (const [k, im] of r.images.entries()) {
        const blob = await vaultFor(r).blob(im.id); if (!blob) continue;
        const res = await readText(blob, p => { const b = el.querySelector('.rc-busy'); if (b && p.status === 'recognizing text') b.textContent = `Leggo la foto ${k + 1} di ${r.images.length}… ${Math.round((p.progress || 0) * 100)}%`; else if (b && /load|initializ/i.test(p.status || '')) b.textContent = 'Preparo il lettore di scontrini (solo la prima volta scarica circa 7 MB)…'; });
        text += '\n' + res.text;
      }
      const p = parseReceipt(text);
      items = fromParsed(p);
      if (!r.total && p.total != null) r = { ...r, total: Math.round(p.total * 10000) };
      if (!r.merchant && p.merchant) r = { ...r, merchant: p.merchant };
      if (!r.date && p.date) r = { ...r, date: p.date };
      paint(p.items.length ? `Trovati ${p.items.length} articoli${p.matches ? ' · la somma corrisponde al totale' : ''}. Controlla e salva.` : 'Nessuna riga di acquisto riconosciuta: aggiungi le righe a mano o usa una foto più nitida.');
    } catch (e) { paint('Lettura non riuscita: ' + e.message + vendorHint(e)); }
  }
}

// Riferimenti ancora usati dal profilo, per ripulire le copie locali orfane.
export function referenced(s) { return new Set(list(s).flatMap(r => (r.images || []).map(i => i.id))); }
