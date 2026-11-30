// Finance OS 1.10.c · Sezioni Scontrini e Spesa.
// Flusso: foto (galleria, fotocamera, screenshot, HEIC) → salvataggio cifrato → lettura automatica sul dispositivo →
// verifica dei dati da parte dell'utente → conferma → movimento di uscita collegato (saldo, budget, grafici) →
// Spesa e Assistente aggiornati → foto disponibili su tutti i dispositivi dell'account sincronizzato.
import * as d from './domain.js';
import { prepare } from './image-tools.js';
import { persist, dataUrlToBlob } from './attachments.js?v=2';
import { parseReceipt, guessCategory, CATEGORIES, productKey } from './receipt-parser.js?v=2';
import * as L from './receipt-ledger.js';

const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const m = d.money;
const raw = n => n == null ? '' : String(n / 10000).replace('.', ',');
const toMinor = v => { const s = String(v ?? '').trim(); if (!s) return null; return d.minor(s); };
const toMinorSafe = v => { try { return toMinor(v); } catch { return null; } };
const fmtDay = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Senza data';
const KINDS = { receipt: 'Scontrino', coupon: 'Coupon, codice sconto o promozione', invoice: 'Ricevuta o fattura' };
const PAYMENTS = ['Carta', 'Contanti', 'Satispay', 'Buoni pasto', 'Bonifico', 'Altro'];
const MAX_IMAGES = 12;
const LIQUID = ['Checking', 'Cash', 'DebitCard', 'DigitalWallet', 'Savings', 'Deposit'];
const list = s => s.extras?.receipts || [];
const own = r => r.__scope !== 'public';
const paid = r => L.paidTotal(r);
const savings = r => (r.items || []).reduce((n, i) => n + (i.discount || 0), 0) + (r.extraDiscount || 0);

const drafts = new Map();
function defaultAccount(s) { const a = s.accounts.filter(x => !x.archived); return (a.find(x => LIQUID.includes(x.type)) || a[0])?.id || ''; }
const draftFor = (owner, s) => {
  if (!drafts.has(owner)) drafts.set(owner, { images: [], fields: { date: d.today(), time: '', kind: 'receipt', link: s.accounts.some(a => !a.archived) ? 'new' : 'none', account: defaultAccount(s), category: 'Alimentari', payment: '' }, catTouched: false, items: null, ocr: null, ocrText: '', warnings: [], busy: '', confirm: null, force: {}, read: false });
  return drafts.get(owner);
};
const resetDraft = owner => { const dr = drafts.get(owner); if (dr) for (const im of dr.images) URL.revokeObjectURL(im.url); drafts.delete(owner); };

/* ---------- articoli ---------- */
function itemsEditor(items, total) {
  const sum = items.reduce((n, i) => n + (i.price || 0) - (i.discount || 0), 0);
  const check = total == null || !items.length ? '' : Math.abs(sum - total) < 100 ? `<p class="rc-ok">La somma degli articoli corrisponde al totale pagato (${m(sum)}).</p>` : `<p class="rc-warn">Articoli ${m(sum)} · totale pagato ${m(total)}: differenza ${m(total - sum)}. Controlla le righe o aggiungi quelle mancanti (il movimento usa sempre il totale pagato).</p>`;
  return `<div class="rc-items"><div class="table"><table><thead><tr><th>Articolo</th><th>Q.tà</th><th>Prezzo (€)</th><th>Sconto (€)</th><th>Categoria</th><th></th></tr></thead><tbody>
  ${items.map((i, k) => `<tr data-row="${k}" class="${i.check ? 'rc-check' : ''}"><td><input data-k="name" value="${esc(i.name)}" maxlength="80" aria-label="Articolo"></td><td><input data-k="qty" value="${esc(String(i.qty ?? 1).replace('.', ','))}" inputmode="decimal" aria-label="Quantità"></td><td><input data-k="price" value="${esc(raw(i.price))}" inputmode="decimal" aria-label="Prezzo" placeholder="?"></td><td><input data-k="discount" value="${esc(i.discount ? raw(i.discount) : '')}" inputmode="decimal" aria-label="Sconto"></td><td><select data-k="category" aria-label="Categoria">${CATEGORIES.map(c => `<option ${c === i.category ? 'selected' : ''}>${c}</option>`).join('')}</select></td><td><button type="button" class="secondary rc-x" data-item-remove="${k}" aria-label="Rimuovi riga">×</button></td></tr>`).join('')}
  </tbody></table></div>${items.some(i => i.check) ? '<p class="rc-warn rc-check-note">Le righe evidenziate sono incerte (prezzo ricostruito o illeggibile): verificale sulla foto.</p>' : ''}<div class="rc-items-foot"><button type="button" class="secondary" data-item-add>＋ Aggiungi riga</button>${check}</div></div>`;
}
function readItems(root) {
  return [...root.querySelectorAll('.rc-items tbody tr')].map(tr => {
    const v = n => tr.querySelector(`[data-k=${n}]`).value;
    const name = v('name').trim(); if (!name) return null;
    const price = toMinor(v('price')); if (price == null || price < 0) throw Error(`Inserisci il prezzo di “${name}” (illeggibile sulla foto) oppure elimina la riga.`);
    const discount = toMinor(v('discount')) || 0;
    const qty = Number(String(v('qty') || '1').replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0 || qty > 10000) throw Error(`Quantità non valida per “${name}”.`);
    return { id: d.uid(), name: name.slice(0, 80), qty, price, discount: Math.max(0, discount), unit: Math.round(price / qty), category: CATEGORIES.includes(v('category')) ? v('category') : guessCategory(name) };
  }).filter(Boolean);
}
const fromParsed = p => p.items.map(i => ({ name: i.name, qty: i.qty, price: i.price == null ? null : Math.round(i.price * 10000), discount: Math.round((i.discount || 0) * 10000), category: i.category, check: !!(i.fixed || i.fromTotal || i.guess || i.price == null) }));

/* ---------- nuovo scontrino ---------- */
function movementFields(s, f, cats, prefix = '') {
  const accounts = s.accounts.filter(a => !a.archived);
  const total = toMinorSafe(f.total);
  const linked = new Set(list(s).map(r => r.tx).filter(Boolean));
  const expenses = s.transactions.filter(t => own(t) && t.amount < 0 && !linked.has(t.id) && !t.group)
    .map(t => ({ t, score: (total && t.amount === -total ? 0 : 1000) + (f.date ? Math.abs(Date.parse(t.date) - Date.parse(f.date)) / 864e5 : 0) }))
    .sort((a, b) => a.score - b.score).slice(0, 150).map(x => x.t);
  return `<fieldset class="inv-wide rc-move"><legend>Movimento di uscita</legend>
    <label class="fi-check"><input type="radio" name="link" value="new" ${f.link === 'new' ? 'checked' : ''} ${accounts.length ? '' : 'disabled'}> Registra l’uscita sul conto (il saldo scende del totale pagato)</label>
    <div class="rc-sub rc-link-new"><label>Conto<select name="account">${accounts.map(a => `<option value="${esc(a.id)}" ${f.account === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label><label>Categoria<select name="category">${cats.map(c => `<option ${f.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div>
    <label class="fi-check"><input type="radio" name="link" value="existing" ${f.link === 'existing' ? 'checked' : ''} ${expenses.length ? '' : 'disabled'}> Collega a un’uscita già registrata (nessun nuovo addebito)</label>
    <div class="rc-sub rc-link-existing"><label class="inv-wide">Movimento<select name="tx">${expenses.map(t => `<option value="${esc(t.id)}" ${f.tx === t.id ? 'selected' : ''}>${esc(t.date)} · ${esc(t.description)} · ${m(t.amount)}</option>`).join('')}</select></label></div>
    <label class="fi-check"><input type="radio" name="link" value="none" ${f.link === 'none' ? 'checked' : ''}> Non registrare l’uscita (pagato da altri o già incluso in un altro movimento)</label>
    ${accounts.length ? '' : '<p class="rc-warn">Crea prima un conto per scalare gli scontrini dal saldo.</p>'}
  </fieldset>`;
}
function confirmBox(c) {
  if (!c) return '';
  const actions = c.code === 'DUP_TX' ? '<button type="button" data-confirm="link">Collega a quel movimento</button><button type="button" class="secondary" data-confirm="movement">Registra comunque una nuova uscita</button>'
    : c.code === 'DUP_RECEIPT' ? '<button type="button" class="secondary" data-confirm="duplicate">È un altro acquisto: registra comunque</button>'
    : c.code === 'AMOUNT_MISMATCH' ? '<button type="button" data-confirm="align">Porta il movimento al totale dello scontrino</button>' : '';
  return `<div class="inv-wide rc-confirm" role="alert"><p>${esc(c.message)}</p><div>${actions}<button type="button" class="secondary" data-confirm="cancel">Annulla</button></div></div>`;
}
function ocrBox(dr) {
  const w = dr.warnings || [];
  return `<div class="inv-wide rc-ocr">
    <div class="rc-ocr-head"><div><b>Lettura automatica</b><p class="muted">${dr.ocr ? esc(dr.ocr) : dr.images.length ? 'Pronta.' : 'Aggiungi una foto: Finance OS legge esercente, data, ora, articoli, sconti, totale e pagamento direttamente sul dispositivo.'}</p></div>
    <button type="button" class="secondary" data-rc-ocr ${dr.images.length && !dr.busy ? '' : 'disabled'}>${dr.read ? 'Leggi di nuovo' : 'Leggi lo scontrino'}</button></div>
    ${w.length ? `<ul class="rc-warnings">${w.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${dr.ocrText ? `<details class="rc-raw"><summary>Testo letto dalla foto${dr.conf != null ? ` · affidabilità ${dr.conf}%` : ''}</summary><pre>${esc(dr.ocrText.trim())}</pre></details>` : ''}
  </div>`;
}
function composer(s, dr, ctx) {
  const f = dr.fields;
  return `<section class="panel full rc-composer" id="rc-composer">
  <div class="inv-section-title"><div><h3>Nuovo scontrino</h3><p class="muted">1 · Foto &nbsp; 2 · Lettura automatica &nbsp; 3 · Verifica &nbsp; 4 · Conferma: l’uscita viene registrata e il saldo aggiornato.</p></div></div>
  <div class="rc-drop" data-rc-drop tabindex="0">
    <div class="rc-pick">
      <label class="rc-btn"><input type="file" accept="image/*" capture="environment" data-rc-camera hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13" r="3.5"/></svg>Scatta una foto</label>
      <label class="rc-btn secondary"><input type="file" accept="image/*,.heic,.heif" multiple data-rc-files hidden><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 16 5-5 4 4 3-3 6 6"/><circle cx="15.5" cy="8.5" r="1.5"/></svg>Galleria, screenshot o file</label>
    </div>
    <p class="muted rc-drop-hint">JPEG, PNG, WebP e HEIC fino a 40 MB. Scontrini lunghi: più foto, dall’alto verso il basso. Sul computer puoi trascinare o incollare le immagini.</p>
    ${dr.busy ? `<p class="rc-busy" role="status">${esc(dr.busy)}</p>` : ''}
    ${dr.images.length ? `<div class="rc-staged">${dr.images.map((im, i) => `<figure><button type="button" class="rc-thumb" data-staged-view="${i}" aria-label="Apri anteprima"><img src="${im.url}" alt="Anteprima ${i + 1}"></button><figcaption>${Math.round(im.blob.size / 1024)} KB<span><button type="button" class="secondary rc-small" data-staged-replace="${i}">Sostituisci</button><button type="button" class="secondary rc-small" data-staged-remove="${i}">Rimuovi</button></span></figcaption></figure>`).join('')}</div>` : ''}
  </div>
  <form class="inv-form rc-form" data-rc-new>
    ${ocrBox(dr)}
    <label>Tipo<select name="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${f.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label>Esercente<input name="merchant" maxlength="80" value="${esc(f.merchant || '')}" placeholder="Es. Supermercato"></label>
    <label>Data<input type="date" name="date" value="${esc(f.date || '')}" required></label>
    <label>Ora<input type="time" name="time" value="${esc(f.time || '')}"></label>
    <label>Totale pagato (€)<input name="total" inputmode="decimal" value="${esc(f.total || '')}" placeholder="Es. 25,00"></label>
    <label>Pagamento<select name="payment"><option value="">Non indicato</option>${PAYMENTS.map(p => `<option ${f.payment === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
    <label class="rc-coupon">Codice sconto<input name="code" maxlength="60" value="${esc(f.code || '')}" autocapitalize="characters"></label>
    <label class="rc-coupon">Valido fino al<input type="date" name="expires" value="${esc(f.expires || '')}"></label>
    ${movementFields(s, f, ctx.cats)}
    <label class="inv-wide">Note<input name="note" maxlength="300" value="${esc(f.note || '')}"></label>
    <div class="inv-wide">${dr.items ? itemsEditor(dr.items, toMinorSafe(f.total)) : '<button type="button" class="secondary" data-item-add>＋ Inserisci gli articoli a mano</button>'}</div>
    ${confirmBox(dr.confirm)}
    <div class="inv-wide rc-actions"><button ${dr.busy ? 'disabled' : ''}>Conferma e registra</button>${dr.images.length || dr.items || f.merchant ? '<button type="button" class="secondary" data-rc-cancel>Annulla</button>' : ''}</div>
    <p class="notice inv-wide" role="alert"></p>
  </form></section>`;
}

/* ---------- archivio ---------- */
function movementLine(s, r) {
  const tx = r.tx ? s.transactions.find(t => t.id === r.tx) : null;
  const acc = tx ? s.accounts.find(a => a.id === tx.account) : null;
  if (tx) {
    const diff = -tx.amount - (paid(r) || 0);
    return `<p class="rc-tx rc-tx-ok">Uscita registrata · ${esc(acc?.name || 'conto')} · ${m(tx.amount)} · ${esc(tx.category || 'Da classificare')}${diff ? ` <span class="rc-warn">(il movimento differisce di ${m(diff)})</span>` : ''}</p>`;
  }
  return `<p class="rc-tx rc-tx-missing">Nessuna uscita registrata: il saldo non comprende questo scontrino.${own(r) && paid(r) ? ' <button type="button" class="rc-small" data-movement="' + esc(r.id) + '">Registra l’uscita</button>' : ''}</p>`;
}
function card(s, r) {
  const items = r.items || [];
  return `<article class="panel rc-card" data-rc-card="${esc(r.id)}">
  <div class="rc-gallery">${(r.images || []).map((im, i) => `<button type="button" class="rc-thumb" data-view="${esc(r.id)}" data-index="${i}" aria-label="Apri foto ${i + 1} a schermo intero"><img data-att="${esc(im.id)}" alt="Foto ${i + 1} di ${esc(r.merchant || KINDS[r.kind] || 'scontrino')}"></button>`).join('') || '<div class="rc-noimg">Nessuna foto</div>'}</div>
  <div class="rc-body">
    <div class="rc-head"><div><span class="inv-kicker">${esc(KINDS[r.kind] || 'Scontrino')}${r.payment ? ' · ' + esc(r.payment) : ''}${r.__scope === 'public' ? ' · profilo principale' : ''}</span><h3>${esc(r.merchant || 'Esercente non indicato')}</h3><p class="muted">${fmtDay(r.date)}${r.time ? ' · ' + esc(r.time) : ''}${r.code ? ` · codice <b class="rc-code">${esc(r.code)}</b>` : ''}${r.expires ? ` · valido fino al ${fmtDay(r.expires)}` : ''}</p></div><strong>${paid(r) == null ? '' : m(paid(r))}</strong></div>
    ${r.kind === 'coupon' ? '' : movementLine(s, r)}
    ${items.length ? `<details class="rc-list"><summary>${items.length} articoli${savings(r) ? ` · risparmio ${m(savings(r))}` : ''}</summary><ul>${items.map(i => `<li><span>${esc(i.name)}${i.qty !== 1 ? ` <small>× ${String(i.qty).replace('.', ',')}</small>` : ''}</span><em>${esc(i.category)}</em><b>${m(i.price - (i.discount || 0))}</b></li>`).join('')}</ul></details>` : ''}
    ${r.note ? `<p class="muted">${esc(r.note)}</p>` : ''}
    ${own(r) ? `<div class="rc-card-actions">
      <label class="secondary rc-small rc-btn-sm"><input type="file" accept="image/*,.heic,.heif" multiple hidden data-add-photos="${esc(r.id)}">Aggiungi foto</label>
      ${(r.images || []).length ? `<button type="button" class="secondary rc-small" data-read="${esc(r.id)}">${items.length ? 'Rileggi dalla foto' : 'Leggi dalla foto'}</button>` : ''}
      <button type="button" class="secondary rc-small" data-edit="${esc(r.id)}">Modifica</button>
      <button type="button" class="secondary rc-small" data-delete="${esc(r.id)}">Elimina</button></div>` : ''}
  </div></article>`;
}

export function receiptsPage(s, ctx) {
  const dr = draftFor(ctx.owner, s), rows = [...list(s)].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.time || '').localeCompare(a.time || '') || (b.created || '').localeCompare(a.created || ''));
  const legacy = s.transactions.filter(t => own(t) && typeof t.receipt === 'string' && t.receipt.startsWith('data:image/')).length;
  const unbooked = rows.filter(r => own(r) && r.kind !== 'coupon' && !s.transactions.some(t => t.id === r.tx) && paid(r));
  return `${ctx.readOnly ? '<section class="panel full"><p class="muted">Sezione in sola lettura in questa modalità.</p></section>' : composer(s, dr, ctx)}
  ${legacy ? `<section class="panel full rc-migrate" role="status">Sposto ${legacy} foto delle versioni precedenti nel nuovo archivio cifrato…</section>` : ''}
  ${unbooked.length ? `<section class="panel full rc-unbooked" role="status"><div><b>${unbooked.length} scontrin${unbooked.length === 1 ? 'o' : 'i'} senza uscita registrata</b><p class="muted">Totale ${m(unbooked.reduce((n, r) => n + paid(r), 0))} non scalato dal saldo. Registra l’uscita da ogni scheda: Finance OS controlla che il pagamento non sia già presente.</p></div></section>` : ''}
  <section class="panel full rc-archive"><div class="inv-section-title"><div><h3>Archivio</h3><p class="muted" data-rc-usage>${rows.length} voci salvate</p></div><label class="inv-search rc-search">Cerca<input type="search" data-rc-filter placeholder="Esercente, codice, articolo…"></label></div>
  ${ctx.cloud ? '' : ctx.demo ? '<p class="muted rc-sync-note">Modalità demo: le foto restano in memoria fino alla chiusura.</p>' : '<p class="rc-warn rc-sync-note">Profilo locale: scontrini e foto restano su questo dispositivo. Per vederli su iPhone, iPad e computer accedi con un account sincronizzato.</p>'}
  <div class="rc-grid">${rows.map(r => card(s, r)).join('') || '<div class="inv-empty"><h3>Nessuno scontrino salvato</h3><p>Scatta una foto o scegli un’immagine dalla galleria per iniziare.</p></div>'}</div></section>`;
}

export function movementsTeaser(s) {
  const n = list(s).length;
  return `<section class="panel full rc-teaser"><div><h3>Scontrini e ricevute</h3><p class="muted">${n ? `${n} voci in archivio. Ogni scontrino confermato registra qui la sua uscita.` : 'Fotografa scontrini, coupon e ricevute: l’uscita viene registrata qui in automatico.'}</p></div><button type="button" data-page="Scontrini">Apri Scontrini</button></section>`;
}

/* ---------- Spesa ---------- */
const shop = { from: '', to: '', merchant: '', category: '', product: '', min: '', max: '', tab: 'receipts', pick: '' };
function filtered(s) {
  const min = toMinorSafe(shop.min), max = toMinorSafe(shop.max), pk = productKey(shop.product);
  const txCat = r => s.transactions.find(t => t.id === r.tx)?.category || '';
  const receipts = list(s).filter(r => r.kind !== 'coupon').filter(r =>
    (!shop.from || (r.date || '') >= shop.from) && (!shop.to || (r.date || '') <= shop.to) &&
    (!shop.merchant || (r.merchant || '') === shop.merchant) &&
    (!shop.category || txCat(r) === shop.category || (r.items || []).some(i => i.category === shop.category)) &&
    (min == null || (paid(r) || 0) >= min) && (max == null || (paid(r) || 0) <= max) &&
    (!pk || (r.items || []).some(i => productKey(i.name).includes(pk))));
  const items = receipts.flatMap(r => (r.items || []).map(i => ({ ...i, date: r.date, merchant: r.merchant, rid: r.id })))
    .filter(i => (!shop.category || i.category === shop.category || txCat(list(s).find(r => r.id === i.rid)) === shop.category) && (!pk || productKey(i.name).includes(pk)));
  return { receipts, items };
}
const bars = (rows, max) => rows.map(([k, v]) => `<div class="rc-cat"><span>${esc(k)}</span><div class="bar"><i style="width:${Math.max(2, v / Math.max(1, max) * 100)}%"></i></div><b>${m(v)}</b></div>`).join('');
function priceHistory(all, key) {
  const rows = all.filter(i => productKey(i.name) === key).map(i => ({ date: i.date || '', unit: Math.round((i.price - (i.discount || 0)) / (i.qty || 1)), merchant: i.merchant || '', name: i.name })).sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) return '';
  const vals = rows.map(r => r.unit), lo = Math.min(...vals), hi = Math.max(...vals), avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  const W = 600, H = 120, x = i => rows.length < 2 ? W / 2 : i / (rows.length - 1) * (W - 20) + 10, y = v => hi === lo ? H / 2 : 10 + (1 - (v - lo) / (hi - lo)) * (H - 20);
  const cheapest = rows.reduce((a, b) => b.unit < a.unit ? b : a);
  const change = rows.length > 1 ? (rows.at(-1).unit - rows[0].unit) / rows[0].unit * 100 : 0;
  return `<div class="rc-price"><h4>${esc(rows.at(-1).name)}</h4>
  <div class="inv-overview inv-mini"><div class="inv-kpi"><small>Ultimo prezzo</small><strong>${m(rows.at(-1).unit)}</strong><span>${esc(rows.at(-1).merchant)} · ${esc(rows.at(-1).date)}</span></div><div class="inv-kpi"><small>Minimo · medio · massimo</small><strong>${m(lo)}</strong><span>${m(avg)} · ${m(hi)}</span></div><div class="inv-kpi"><small>Variazione dal primo acquisto</small><strong>${rows.length > 1 ? (change >= 0 ? '+' : '') + change.toFixed(1).replace('.', ',') + '%' : '—'}</strong><span>Più conveniente: ${esc(cheapest.merchant || '—')}</span></div></div>
  ${rows.length > 1 ? `<svg class="rc-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Andamento del prezzo"><path vector-effect="non-scaling-stroke" d="${rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r.unit).toFixed(1)}`).join('')}"/></svg>` : ''}
  <ul class="fi-events">${rows.slice().reverse().map(r => `<li><span class="fi-date">${esc(r.date)}</span><span>${esc(r.merchant)}</span><b>${m(r.unit)}</b><em></em></li>`).join('')}</ul></div>`;
}
export function shoppingPage(s) {
  const all = list(s).filter(r => r.kind !== 'coupon');
  const allItems = all.flatMap(r => (r.items || []).map(i => ({ ...i, date: r.date, merchant: r.merchant, rid: r.id })));
  const { receipts, items } = filtered(s);
  const spent = receipts.reduce((n, r) => n + (paid(r) || 0), 0), saved = receipts.reduce((n, r) => n + savings(r), 0);
  const months = new Map(); for (const r of receipts) if (r.date) months.set(r.date.slice(0, 7), (months.get(r.date.slice(0, 7)) || 0) + (paid(r) || 0));
  const monthRows = [...months].sort((a, b) => a[0].localeCompare(b[0])).slice(-12).map(([k, v]) => [new Date(k + '-15T12:00:00').toLocaleDateString('it-IT', { month: 'short', year: '2-digit' }), v]);
  const byCat = new Map(); for (const i of items) byCat.set(i.category || 'Altro', (byCat.get(i.category || 'Altro') || 0) + i.price - (i.discount || 0));
  const byMerchant = new Map(); for (const r of receipts) byMerchant.set(r.merchant || 'Non indicato', (byMerchant.get(r.merchant || 'Non indicato') || 0) + (paid(r) || 0));
  const merchants = [...new Set(all.map(r => r.merchant).filter(Boolean))].sort();
  const cats = [...new Set([...CATEGORIES, ...s.transactions.filter(t => list(s).some(r => r.tx === t.id)).map(t => t.category).filter(Boolean)])];
  const prods = new Map(); for (const i of allItems) { const k = productKey(i.name); if (!k) continue; const p = prods.get(k) || { key: k, name: i.name, n: 0 }; p.n++; p.name = i.name; prods.set(k, p); }
  const repeated = [...prods.values()].sort((a, b) => b.n - a.n);
  const pick = shop.pick || (shop.product ? repeated.find(p => p.key.includes(productKey(shop.product)))?.key : repeated[0]?.key) || '';
  const tab = (k, label) => `<button type="button" class="secondary" data-shop-tab="${k}" aria-pressed="${shop.tab === k}">${label}</button>`;
  const active = ['from', 'to', 'merchant', 'category', 'product', 'min', 'max'].some(k => shop[k]);
  return `<section class="panel full rc-shop"><div class="inv-section-title"><div><span class="inv-kicker">FINANCE OS / SPESA</span><h3>Scontrini e prodotti acquistati</h3><p class="muted">Dati degli scontrini registrati. Gli importi delle uscite stanno nei Movimenti e non vengono sommati una seconda volta.</p></div><button type="button" data-page="Scontrini">＋ Aggiungi scontrino</button></div>
  <form class="rc-filters" data-shop-filters>
    <label>Dal<input type="date" name="from" value="${esc(shop.from)}"></label><label>Al<input type="date" name="to" value="${esc(shop.to)}"></label>
    <label>Esercente<select name="merchant"><option value="">Tutti</option>${merchants.map(x => `<option ${shop.merchant === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
    <label>Categoria<select name="category"><option value="">Tutte</option>${cats.map(x => `<option ${shop.category === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
    <label>Prodotto<input type="search" name="product" value="${esc(shop.product)}" placeholder="Es. latte"></label>
    <label>Importo da (€)<input name="min" inputmode="decimal" value="${esc(shop.min)}"></label><label>a (€)<input name="max" inputmode="decimal" value="${esc(shop.max)}"></label>
    ${active ? '<button type="button" class="secondary" data-shop-reset>Azzera filtri</button>' : ''}
  </form>
  <div class="inv-overview inv-mini"><div class="inv-kpi"><small>Totale pagato</small><strong>${m(spent)}</strong><span>${receipts.length} scontrini</span></div><div class="inv-kpi"><small>Scontrino medio</small><strong>${m(receipts.length ? Math.round(spent / receipts.length) : 0)}</strong><span>${items.length} articoli letti</span></div><div class="inv-kpi"><small>Risparmiato con sconti</small><strong>${m(saved)}</strong><span>Già compresi nel totale pagato</span></div></div>
  ${receipts.length ? `<div class="rc-charts"><div><h4>Per mese</h4>${bars(monthRows, Math.max(...monthRows.map(r => r[1]), 1))}</div><div><h4>Per esercente</h4>${bars([...byMerchant].sort((a, b) => b[1] - a[1]).slice(0, 6), Math.max(...byMerchant.values(), 1))}</div>${byCat.size ? `<div><h4>Per categoria di prodotto</h4>${bars([...byCat].sort((a, b) => b[1] - a[1]), Math.max(...byCat.values(), 1))}</div>` : ''}</div>` : ''}
  </section>
  <section class="panel full"><nav class="inv-tabs rc-shop-tabs">${tab('receipts', `Scontrini (${receipts.length})`)}${tab('items', `Prodotti (${items.length})`)}${tab('prices', 'Andamento prezzi')}</nav>
  ${shop.tab === 'receipts' ? `<div class="table rc-shop-table"><table><thead><tr><th>Data</th><th>Esercente</th><th>Pagamento</th><th>Articoli</th><th>Totale</th><th>Uscita</th><th></th></tr></thead><tbody>${receipts.sort((a, b) => (b.date || '').localeCompare(a.date || '')).map(r => `<tr><td>${esc(r.date || '')}${r.time ? ' ' + esc(r.time) : ''}</td><td>${esc(r.merchant || '—')}</td><td>${esc(r.payment || '—')}</td><td>${(r.items || []).length || '—'}</td><td>${paid(r) == null ? '—' : m(paid(r))}</td><td>${s.transactions.some(t => t.id === r.tx) ? '✓ registrata' : '<span class="rc-warn">non registrata</span>'}</td><td>${(r.images || []).length ? `<button type="button" class="secondary rc-small" data-view="${esc(r.id)}" data-index="0">Foto</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nessuno scontrino con questi filtri.</td></tr>'}</tbody></table></div>`
  : shop.tab === 'items' ? `<div class="table rc-shop-table"><table><thead><tr><th>Data</th><th>Prodotto</th><th>Esercente</th><th>Categoria</th><th>Q.tà</th><th>Prezzo unitario</th><th>Importo</th><th>Sconto</th></tr></thead><tbody>${items.sort((a, b) => (b.date || '').localeCompare(a.date || '')).map(i => `<tr><td>${esc(i.date || '')}</td><td><button type="button" class="rc-linkbtn" data-shop-pick="${esc(productKey(i.name))}">${esc(i.name)}</button></td><td>${esc(i.merchant || '')}</td><td>${esc(i.category)}</td><td>${String(i.qty).replace('.', ',')}</td><td>${m(Math.round((i.price - (i.discount || 0)) / (i.qty || 1)))}</td><td>${m(i.price - (i.discount || 0))}</td><td>${i.discount ? m(i.discount) : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nessun prodotto: leggi gli articoli dalla foto di uno scontrino o inseriscili a mano.</td></tr>'}</tbody></table></div>`
  : `${repeated.length ? `<label class="rc-pickprod">Prodotto<select data-shop-product>${repeated.map(p => `<option value="${esc(p.key)}" ${p.key === pick ? 'selected' : ''}>${esc(p.name)} (${p.n})</option>`).join('')}</select></label>${priceHistory(allItems, pick)}` : '<p class="muted">Servono articoli letti dagli scontrini per confrontare i prezzi nel tempo.</p>'}`}
  </section>`;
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
    err.textContent = 'Carico la foto…'; img.removeAttribute('src');
    try { const u = await vaultFor().url(im.id); if (!u) throw Error(vaultFor().remote.error || 'Foto non presente su questo dispositivo e non ancora disponibile sul server.'); img.src = u; img.alt = `Foto ${i + 1}`; err.textContent = ''; const a = el.querySelector('[data-v-download]'); a.href = u; a.download = (title || 'scontrino').replace(/[^\p{L}\d]+/gu, '-') + `-${i + 1}.jpg`; }
    catch (e) { err.textContent = e.message; }
  };
  el.querySelector('.rc-prev').onclick = () => { i = (i - 1 + images.length) % images.length; show(); };
  el.querySelector('.rc-next').onclick = () => { i = (i + 1) % images.length; show(); };
  el.querySelector('[data-v-close]').onclick = () => el.close();
  el.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') el.querySelector('.rc-prev').click(); if (e.key === 'ArrowRight') el.querySelector('.rc-next').click(); });
  let x0 = null; el.querySelector('.rc-viewer-scroll').addEventListener('touchstart', e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  el.querySelector('.rc-viewer-scroll').addEventListener('touchend', e => { if (x0 == null || images.length < 2 || window.visualViewport?.scale > 1.05) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 60) (dx > 0 ? el.querySelector('.rc-prev') : el.querySelector('.rc-next')).click(); });
  el.querySelector('[data-v-remove]')?.addEventListener('click', async () => { if (!confirm('Eliminare questa foto da tutti i dispositivi?')) return; try { await onRemove(images[i], i); el.close(); } catch (e) { err.textContent = e.message; } });
  el.querySelector('[data-v-replace]')?.addEventListener('change', async e => { const f = e.target.files?.[0]; if (!f) return; err.textContent = 'Preparo la nuova foto…'; try { await onReplace(images[i], i, f); el.close(); } catch (x) { err.textContent = x.message; } });
  el.addEventListener('close', () => el.remove());
  el.showModal(); show();
}

/* ---------- comportamento ---------- */
export function wireReceipts({ root, s, change, ctx }) {
  const vaultFor = row => ctx.vaultFor(row);
  const find = id => list(s).find(r => r.id === id);

  // miniature e foto: decifrate dopo il disegno; su un altro dispositivo vengono scaricate dal server
  root.querySelectorAll('img[data-att]').forEach(async img => {
    const row = list(s).find(r => (r.images || []).some(x => x.id === img.dataset.att));
    try { const u = await vaultFor(row).url(img.dataset.att); if (u) img.src = u; else img.closest('.rc-thumb')?.classList.add('rc-missing'); }
    catch { img.closest('.rc-thumb')?.classList.add('rc-missing'); }
  });
  const usage = root.querySelector('[data-rc-usage]');
  const v = ctx.vault();
  if (usage && v && !ctx.demo) Promise.all([v.usage(), v.pendingCount()]).then(([b, pend]) => {
    const remote = v.remote;
    usage.textContent = `${list(s).length} voci · foto su questo dispositivo ${(b / 1048576).toFixed(1).replace('.', ',')} MB` + (!ctx.cloud ? '' : remote.state === 'missing' ? ' · server foto non configurato' : pend ? ` · ${pend} foto in attesa di invio` : remote.state === 'offline' ? ' · server non raggiungibile, riprovo' : ' · foto sincronizzate con l’account');
  }).catch(() => {});
  if (ctx.cloud && v && !ctx.demo) { v.flush().catch(() => {}); v.prefetch([...referenced(s)]).catch(() => {}); }
  if (!ctx.pruned && !ctx.demo && !ctx.readOnly && v) { ctx.pruned = true; v.prune(ctx.allReferenced()).catch(() => {}); }

  const filter = root.querySelector('[data-rc-filter]');
  if (filter) filter.oninput = () => { const t = filter.value.trim().toUpperCase(); root.querySelectorAll('[data-rc-card]').forEach(c => { c.hidden = !!t && !c.innerText.toUpperCase().includes(t); }); };

  // Spesa: filtri e schede
  const sf = root.querySelector('[data-shop-filters]');
  if (sf) {
    sf.addEventListener('change', () => { Object.assign(shop, Object.fromEntries(new FormData(sf))); shop.pick = ''; ctx.render(); });
    sf.addEventListener('submit', e => e.preventDefault());
    sf.querySelector('[name=product]').addEventListener('search', () => { shop.product = sf.querySelector('[name=product]').value; ctx.render(); });
    root.querySelector('[data-shop-reset]')?.addEventListener('click', () => { Object.assign(shop, { from: '', to: '', merchant: '', category: '', product: '', min: '', max: '', pick: '' }); ctx.render(); });
  }
  root.querySelectorAll('[data-shop-tab]').forEach(b => b.onclick = () => { shop.tab = b.dataset.shopTab; ctx.render(); });
  root.querySelectorAll('[data-shop-pick]').forEach(b => b.onclick = () => { shop.tab = 'prices'; shop.pick = b.dataset.shopPick; ctx.render(); });
  root.querySelector('[data-shop-product]')?.addEventListener('change', e => { shop.pick = e.target.value; ctx.render(); });

  migrateLegacy();
  wireArchive();
  const comp = root.querySelector('#rc-composer');
  if (comp) wireComposer(comp);

  function migrateLegacy() {
    if (ctx.readOnly || ctx.migrating || !s.transactions.some(t => own(t) && typeof t.receipt === 'string' && t.receipt.startsWith('data:image/'))) return;
    ctx.migrating = true;
    (async () => {
      const moved = [];
      for (const t of s.transactions.filter(t => own(t) && typeof t.receipt === 'string')) {
        const blob = dataUrlToBlob(t.receipt);
        moved.push({ tx: t.id, meta: blob ? await ctx.vault().put(blob, { name: 'ricevuta' }) : null, date: t.date, merchant: t.description, total: t.amount < 0 ? -t.amount : null });
      }
      await change('Spostamento foto nel nuovo archivio allegati', data => {
        data.extras ??= {}; data.extras.receipts ??= [];
        for (const mv of moved) {
          const t = data.transactions.find(x => x.id === mv.tx); if (!t) continue;
          delete t.receipt;
          if (!mv.meta) continue;
          const id = d.uid();
          data.extras.receipts.push({ id, kind: 'receipt', date: mv.date, merchant: mv.merchant, total: mv.total, tx: t.amount < 0 ? t.id : '', note: '', images: [mv.meta], items: [], created: new Date().toISOString() });
          if (t.amount < 0) { t.receiptId = id; t.receiptAuto = false; }
        }
      });
    })().catch(e => alert('Spostamento delle vecchie foto non riuscito: ' + e.message)).finally(() => { ctx.migrating = false; });
  }

  function wireComposer(comp) {
    const dr = draftFor(ctx.owner, s), form = comp.querySelector('form');
    const notice = msg => { const el = comp.querySelector('.notice'); if (el) el.textContent = msg; };
    const keep = () => { Object.assign(dr.fields, Object.fromEntries(new FormData(form))); try { if (dr.items) dr.items = readItems(comp); } catch { /* righe incomplete: restano finché non si salva */ } };
    const sync = () => {
      const link = form.querySelector('[name=link]:checked')?.value;
      comp.querySelectorAll('.rc-link-new').forEach(x => x.hidden = link !== 'new');
      comp.querySelectorAll('.rc-link-existing').forEach(x => x.hidden = link !== 'existing');
      comp.querySelectorAll('.rc-coupon').forEach(x => x.hidden = form.elements.kind.value !== 'coupon');
      comp.querySelector('.rc-move').hidden = form.elements.kind.value === 'coupon';
    };
    form.addEventListener('change', e => { if (e.target.name === 'category') dr.catTouched = true; if (['total', 'date', 'merchant', 'link', 'account', 'category', 'tx'].includes(e.target.name)) dr.confirm = null; keep(); sync(); });
    sync();

    async function addFiles(files, replaceIndex = null) {
      files = [...files].filter(Boolean); if (!files.length) return;
      keep();
      if (replaceIndex == null && dr.images.length + files.length > MAX_IMAGES) { notice(`Puoi allegare al massimo ${MAX_IMAGES} foto per voce.`); return; }
      const errors = [];
      for (const [n, file] of files.entries()) {
        dr.busy = `Preparo ${files.length > 1 ? `la foto ${n + 1} di ${files.length}` : 'la foto'}…`; ctx.render();
        try {
          const out = await prepare(file);
          const im = { blob: out.blob, url: URL.createObjectURL(out.blob), w: out.width, h: out.height, name: out.name };
          if (replaceIndex != null) { URL.revokeObjectURL(dr.images[replaceIndex].url); dr.images[replaceIndex] = im; } else dr.images.push(im);
        } catch (e) { errors.push(e.message); }
      }
      dr.busy = ''; ctx.render();
      if (errors.length) setTimeout(() => { const el = document.querySelector('#rc-composer .notice'); if (el) el.textContent = errors.join(' '); }, 0);
      else if (dr.images.length) runOcr();
    }
    async function runOcr() {
      keep();
      dr.busy = 'Analizzo lo scontrino…'; dr.ocr = null; ctx.render();
      const say = t => { dr.busy = t; const el = document.querySelector('#rc-composer .rc-busy'); if (el) el.textContent = t; };
      try {
        const { readReceipt } = await import('./ocr.js?v=2');
        const res = await readReceipt(dr.images.map(i => i.blob), parseReceipt, p => {
          if (p.stage === 'load') say(/load|download|initial/i.test(p.status || '') ? `Preparo il lettore (solo la prima volta circa 7 MB)… ${Math.round((p.progress || 0) * 100)}%` : `Leggo il testo… ${Math.round((p.progress || 0) * 100)}%`);
          else if (p.stage === 'prepare') say(`Ritaglio e miglioro la foto ${p.index + 1} di ${p.count}…`);
          else if (p.stage === 'read') say(`Lettura ${p.pass} di ${p.passes}…`);
        });
        dr.ocrText = res.text; dr.conf = res.confidence; dr.read = true;
        const p = res.parsed;
        if (!res.readable) {
          dr.ocr = 'Il testo della foto non è leggibile con sicurezza: nessun dato è stato compilato. Rifai la foto più vicina, dritta e senza ombre, oppure inserisci i dati a mano.';
          dr.warnings = p.warnings;
        } else {
          const f = dr.fields, auto = dr.auto ??= {};
          const fill = (k, val) => { if (val && (!f[k] || auto[k] === f[k])) { f[k] = val; auto[k] = val; } };
          fill('merchant', p.merchant); fill('date', p.date); fill('time', p.time); fill('payment', p.payment);
          if (p.total != null) fill('total', p.total.toFixed(2).replace('.', ','));
          dr.items = fromParsed(p); dr.extraDiscount = Math.round((p.receiptDiscount || 0) * 10000);
          if (!dr.catTouched) f.category = L.suggestCategory({ merchant: f.merchant, items: dr.items }, ctx.cats);
          dr.warnings = p.warnings;
          dr.ocr = `Letti: ${[p.merchant && 'esercente', p.date && 'data', p.time && 'ora', p.items.length && `${p.items.length} articoli`, p.total != null && 'totale', p.payment && 'pagamento'].filter(Boolean).join(', ') || 'nessun campo'}${p.matches ? ' · la somma degli articoli corrisponde al totale' : ''}. Controlla e correggi prima di confermare.`;
        }
      } catch (e) { dr.ocr = 'Lettura non riuscita: ' + e.message; dr.warnings = []; }
      dr.busy = ''; ctx.render();
    }

    comp.querySelector('[data-rc-camera]').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
    comp.querySelector('[data-rc-files]').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
    const drop = comp.querySelector('[data-rc-drop]');
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('rc-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('rc-over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('rc-over'); addFiles(e.dataTransfer.files); });
    if (!ctx.pasteBound) { ctx.pasteBound = true; document.addEventListener('paste', e => { const c = document.querySelector('#rc-composer'); if (!c || e.target.closest?.('input,textarea')) return; const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/')); if (files.length) { e.preventDefault(); c.dispatchEvent(new CustomEvent('rc-paste', { detail: files })); } }); }
    comp.addEventListener('rc-paste', e => addFiles(e.detail));
    comp.querySelectorAll('[data-staged-remove]').forEach(b => b.onclick = () => { keep(); const [im] = dr.images.splice(+b.dataset.stagedRemove, 1); URL.revokeObjectURL(im.url); ctx.render(); });
    comp.querySelectorAll('[data-staged-replace]').forEach(b => b.onclick = () => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*,.heic,.heif'; inp.onchange = () => addFiles(inp.files, +b.dataset.stagedReplace); inp.click(); });
    comp.querySelectorAll('[data-staged-view]').forEach(b => b.onclick = () => {
      const i = +b.dataset.stagedView, im = dr.images[i], el = document.createElement('dialog'); el.className = 'rc-viewer';
      el.innerHTML = `<div class="rc-viewer-bar"><span class="rc-viewer-title">Anteprima · ${i + 1} di ${dr.images.length} · ${im.w}×${im.h}</span><div><button type="button" class="rc-small" data-v-close>Chiudi</button></div></div><div class="rc-viewer-stage"><div class="rc-viewer-scroll"><img src="${im.url}" alt="Anteprima"></div></div>`;
      document.body.append(el); el.querySelector('[data-v-close]').onclick = () => el.close(); el.addEventListener('close', () => el.remove()); el.showModal();
    });
    comp.querySelector('[data-rc-cancel]')?.addEventListener('click', () => { resetDraft(ctx.owner); ctx.render(); });
    comp.querySelector('[data-rc-ocr]')?.addEventListener('click', runOcr);
    comp.querySelector('[data-item-add]')?.addEventListener('click', () => { keep(); dr.items = [...(dr.items || []), { name: '', qty: 1, price: null, discount: 0, category: 'Altro' }]; ctx.render(); });
    comp.querySelectorAll('[data-item-remove]').forEach(b => b.onclick = () => { keep(); comp.querySelectorAll('.rc-items tbody tr')[+b.dataset.itemRemove]?.remove(); try { dr.items = readItems(comp); } catch { dr.items = (dr.items || []).filter((_, k) => k !== +b.dataset.itemRemove); } ctx.render(); });
    comp.querySelectorAll('[data-confirm]').forEach(b => b.onclick = () => {
      const c = dr.confirm, act = b.dataset.confirm; dr.confirm = null;
      if (act === 'cancel') { ctx.render(); return; }
      if (act === 'link') { dr.fields.link = 'existing'; dr.fields.tx = c.tx; }
      else dr.force[act] = true;
      ctx.render();
      document.querySelector('#rc-composer form')?.requestSubmit();
    });

    form.onsubmit = async e => {
      e.preventDefault();
      const btn = form.querySelector('button:not([type=button])'); btn.disabled = true;
      let metas = [];
      try {
        keep();
        const f = dr.fields, items = dr.items ? readItems(comp) : [];
        if (!dr.images.length && !items.length && !String(f.merchant || '').trim() && !f.total) throw Error('Aggiungi almeno una foto oppure i dati dello scontrino.');
        const total = toMinor(f.total);
        if (total != null && total <= 0) throw Error('Il totale pagato deve essere maggiore di zero.');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date || '')) throw Error('Inserisci la data dello scontrino.');
        const link = f.kind === 'coupon' ? 'none' : (form.querySelector('[name=link]:checked')?.value || 'none');
        const vault = ctx.vault(); if (!vault) throw Error('Archivio foto non disponibile in questa modalità.');
        await persist();
        try { for (const im of dr.images) metas.push(await vault.put(im.blob, im)); }
        catch (err) { for (const mt of metas) await vault.remove(mt.id).catch(() => {}); metas = []; throw err; }
        await change('Nuovo scontrino', data => {
          const row = { id: d.uid(), kind: KINDS[f.kind] ? f.kind : 'receipt', date: f.date, time: /^\d{2}:\d{2}$/.test(f.time || '') ? f.time : '', merchant: String(f.merchant || '').trim().slice(0, 80), total, payment: PAYMENTS.includes(f.payment) ? f.payment : '', note: String(f.note || '').trim().slice(0, 300), images: metas, items, extraDiscount: dr.extraDiscount || 0, tx: '', created: new Date().toISOString(), ocr: dr.read ? { confidence: dr.conf ?? null, warnings: (dr.warnings || []).slice(0, 8) } : null };
          if (row.kind === 'coupon') { row.code = String(f.code || '').trim().slice(0, 60); row.expires = /^\d{4}-\d{2}-\d{2}$/.test(f.expires || '') ? f.expires : ''; }
          L.addReceipt(data, row, { link, account: f.account, category: f.category, tx: f.tx, force: dr.force, uid: d.uid });
        });
        resetDraft(ctx.owner); ctx.render();
      } catch (err) {
        for (const mt of metas) await ctx.vault()?.remove(mt.id).catch(() => {});
        if (err instanceof L.ReceiptError && ['DUP_TX', 'DUP_RECEIPT', 'AMOUNT_MISMATCH'].includes(err.code)) { dr.confirm = { code: err.code, message: err.message, tx: err.tx }; ctx.render(); }
        else { notice(err.message); btn.disabled = false; }
      }
    };
  }

  function wireArchive() {
    root.querySelectorAll('[data-view]').forEach(b => b.onclick = () => {
      const r = find(b.dataset.view); if (!r || !(r.images || []).length) return;
      viewer({
        title: r.merchant || KINDS[r.kind] || 'Scontrino', images: r.images, start: +b.dataset.index || 0, vaultFor: () => vaultFor(r),
        onRemove: own(r) && !ctx.readOnly ? async im => { await change('Eliminazione foto scontrino', data => { const x = data.extras.receipts.find(q => q.id === r.id); x.images = x.images.filter(q => q.id !== im.id); }); await vaultFor(r).remove(im.id); } : null,
        onReplace: own(r) && !ctx.readOnly ? async (im, i, file) => { const out = await prepare(file); const meta = await vaultFor(r).put(out.blob, { w: out.width, h: out.height, name: out.name }); try { await change('Sostituzione foto scontrino', data => { const x = data.extras.receipts.find(q => q.id === r.id); const k = x.images.findIndex(q => q.id === im.id); if (k < 0) throw Error('Foto non trovata.'); x.images[k] = meta; }); } catch (e) { await vaultFor(r).remove(meta.id); throw e; } await vaultFor(r).remove(im.id); } : null
      });
    });
    root.querySelectorAll('[data-add-photos]').forEach(inp => inp.onchange = async () => {
      const r = find(inp.dataset.addPhotos); const files = [...inp.files]; inp.value = ''; if (!r || !files.length) return;
      if ((r.images || []).length + files.length > MAX_IMAGES) { alert(`Massimo ${MAX_IMAGES} foto per voce.`); return; }
      const label = inp.closest('label'); label.classList.add('rc-busy-btn'); const metas = [];
      try {
        for (const f of files) { const out = await prepare(f); metas.push(await vaultFor(r).put(out.blob, { w: out.width, h: out.height, name: out.name })); }
        await change('Nuove foto scontrino', data => { const x = data.extras.receipts.find(q => q.id === r.id); x.images = [...(x.images || []), ...metas]; });
      } catch (e) { for (const mt of metas) await vaultFor(r).remove(mt.id).catch(() => {}); alert(e.message); label.classList.remove('rc-busy-btn'); }
    });
    root.querySelectorAll('[data-delete]').forEach(b => b.onclick = () => deleteDialog(find(b.dataset.delete)));
    root.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => editDialog(find(b.dataset.edit), false));
    root.querySelectorAll('[data-read]').forEach(b => b.onclick = () => editDialog(find(b.dataset.read), true));
    root.querySelectorAll('[data-movement]').forEach(b => b.onclick = () => movementDialog(find(b.dataset.movement)));
  }

  function dialogShell(id, title, html) {
    document.querySelector('#' + id)?.remove();
    const el = document.createElement('dialog'); el.id = id; el.className = 'pro-dialog inv-dialog rc-edit';
    el.innerHTML = `<div class="inv-section-title"><h2>${title}</h2><button type="button" class="secondary" data-close aria-label="Chiudi">×</button></div>${html}`;
    document.body.append(el); el.querySelector('[data-close]').onclick = () => el.close(); el.addEventListener('close', () => el.remove()); el.showModal();
    return el;
  }

  function deleteDialog(r) {
    if (!r) return;
    const tx = r.tx ? s.transactions.find(t => t.id === r.tx) : null;
    const el = dialogShell('rc-del', 'Elimina scontrino', `<form class="inv-form"><p class="inv-wide">${esc(r.merchant || 'Scontrino')} · ${fmtDay(r.date)}${paid(r) ? ' · ' + m(paid(r)) : ''}<br><span class="muted">Le ${(r.images || []).length} foto vengono eliminate da tutti i dispositivi.</span></p>
      ${tx ? `<label class="fi-check inv-wide"><input type="checkbox" name="tx" ${tx.receiptAuto ? 'checked' : ''}> Elimina anche l’uscita collegata (${m(tx.amount)} su ${esc(s.accounts.find(a => a.id === tx.account)?.name || 'conto')}): il saldo tornerà come prima</label><p class="muted inv-wide">${tx.receiptAuto ? 'L’uscita è stata creata dallo scontrino.' : 'L’uscita era già registrata prima dello scontrino: di solito va mantenuta.'}</p>` : ''}
      <button>Elimina</button><p class="notice inv-wide" role="alert"></p></form>`);
    const f = el.querySelector('form');
    f.onsubmit = async e => { e.preventDefault(); try { const del = !!f.elements.tx?.checked; await change('Eliminazione scontrino', data => L.deleteReceipt(data, r.id, { deleteMovement: del })); for (const im of r.images || []) await vaultFor(r).remove(im.id).catch(() => {}); el.close(); } catch (err) { f.querySelector('.notice').textContent = err.message; } };
  }

  function movementDialog(r) {
    if (!r) return;
    const f0 = { link: 'new', account: defaultAccount(s), category: L.suggestCategory(r, ctx.cats), total: raw(paid(r)), date: r.date };
    const el = dialogShell('rc-mov', 'Registra l’uscita', `<form class="inv-form"><p class="inv-wide">${esc(r.merchant || 'Scontrino')} · ${fmtDay(r.date)} · <b>${m(paid(r))}</b></p>${movementFields(s, f0, ctx.cats)}<div class="inv-wide rc-confirm-slot"></div><button>Conferma</button><p class="notice inv-wide" role="alert"></p></form>`);
    const f = el.querySelector('form'), slot = el.querySelector('.rc-confirm-slot'), force = {};
    const sync = () => { const link = f.querySelector('[name=link]:checked')?.value; el.querySelectorAll('.rc-link-new').forEach(x => x.hidden = link !== 'new'); el.querySelectorAll('.rc-link-existing').forEach(x => x.hidden = link !== 'existing'); };
    f.addEventListener('change', sync); sync();
    f.onsubmit = async e => {
      e.preventDefault(); slot.innerHTML = '';
      const v = Object.fromEntries(new FormData(f));
      try {
        if (v.link === 'none') { el.close(); return; }
        await change('Uscita da scontrino', data => L.addMovement(data, r.id, { link: v.link, account: v.account, category: v.category, tx: v.tx, force, uid: d.uid }));
        el.close();
      } catch (err) {
        if (err instanceof L.ReceiptError && ['DUP_TX', 'AMOUNT_MISMATCH'].includes(err.code)) {
          slot.innerHTML = confirmBox({ code: err.code, message: err.message });
          slot.querySelectorAll('[data-confirm]').forEach(b => b.onclick = () => { const a = b.dataset.confirm; if (a === 'cancel') { slot.innerHTML = ''; return; } if (a === 'link') { f.querySelector('[name=link][value=existing]').checked = true; f.elements.tx.value = err.tx; sync(); } else force[a] = true; f.requestSubmit(); });
        } else f.querySelector('.notice').textContent = err.message;
      }
    };
  }

  async function editDialog(r, ocr) {
    if (!r) return;
    const tx = r.tx ? s.transactions.find(t => t.id === r.tx) : null;
    let items = (r.items || []).map(i => ({ ...i })), draft = { ...r }, warn = [], text = '';
    const el = dialogShell('rc-edit', ocr ? 'Articoli dalla foto' : 'Modifica scontrino', '<div class="rc-edit-body"></div>');
    const body = el.querySelector('.rc-edit-body');
    const paint = (msg = '') => {
      body.innerHTML = `<form class="inv-form"><label>Tipo<select name="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${draft.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label>Esercente<input name="merchant" maxlength="80" value="${esc(draft.merchant || '')}"></label><label>Data<input type="date" name="date" value="${esc(draft.date || '')}" required></label><label>Ora<input type="time" name="time" value="${esc(draft.time || '')}"></label><label>Totale pagato (€)<input name="total" inputmode="decimal" value="${esc(raw(draft.total))}"></label><label>Pagamento<select name="payment"><option value="">Non indicato</option>${PAYMENTS.map(p => `<option ${draft.payment === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
      ${draft.kind === 'coupon' ? `<label>Codice sconto<input name="code" maxlength="60" value="${esc(draft.code || '')}"></label><label>Valido fino al<input type="date" name="expires" value="${esc(draft.expires || '')}"></label>` : ''}
      ${tx && tx.receiptAuto ? `<label>Conto dell’uscita<select name="account">${s.accounts.filter(a => !a.archived || a.id === tx.account).map(a => `<option value="${esc(a.id)}" ${a.id === tx.account ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label><label>Categoria dell’uscita<select name="category">${[...new Set([...ctx.cats, tx.category].filter(Boolean))].map(c => `<option ${c === tx.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : ''}
      ${tx ? `<p class="muted inv-wide">L’uscita collegata (${m(tx.amount)}) viene aggiornata con totale e data dello scontrino.</p>` : ''}
      <label class="inv-wide">Note<input name="note" maxlength="300" value="${esc(draft.note || '')}"></label>
      ${msg ? `<p class="inv-wide rc-busy" role="status">${esc(msg)}</p>` : ''}${warn.length ? `<ul class="inv-wide rc-warnings">${warn.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
      ${text ? `<details class="inv-wide rc-raw"><summary>Testo letto dalla foto</summary><pre>${esc(text.trim())}</pre></details>` : ''}
      <div class="inv-wide">${itemsEditor(items, toMinorSafe(raw(draft.total)))}</div>
      <div class="inv-wide rc-confirm-slot"></div><button>Salva</button><p class="notice inv-wide" role="alert"></p></form>`;
      const f = body.querySelector('form');
      const grab = () => { Object.assign(draft, Object.fromEntries(new FormData(f))); draft.total = toMinorSafe(draft.total); try { items = readItems(body); } catch { } };
      body.querySelector('[data-item-add]').onclick = () => { grab(); items.push({ name: '', qty: 1, price: null, discount: 0, category: 'Altro' }); paint(); };
      body.querySelectorAll('[data-item-remove]').forEach(b => b.onclick = () => { grab(); body.querySelectorAll('.rc-items tbody tr')[+b.dataset.itemRemove]?.remove(); try { items = readItems(body); } catch { items.splice(+b.dataset.itemRemove, 1); } paint(); });
      f.elements.kind.onchange = () => { grab(); paint(); };
      const force = {};
      f.onsubmit = async e => {
        e.preventDefault();
        try {
          const v = Object.fromEntries(new FormData(f)), list2 = readItems(body), total = toMinor(v.total);
          if (total != null && total <= 0) throw Error('Totale non valido.');
          const patch = { kind: KINDS[v.kind] ? v.kind : 'receipt', date: v.date, time: /^\d{2}:\d{2}$/.test(v.time || '') ? v.time : '', merchant: v.merchant.trim().slice(0, 80), total, payment: PAYMENTS.includes(v.payment) ? v.payment : '', note: v.note.trim().slice(0, 300), items: list2 };
          if (patch.kind === 'coupon') { patch.code = (v.code || '').trim().slice(0, 60); patch.expires = v.expires || ''; }
          await change('Modifica scontrino', data => L.updateReceipt(data, r.id, patch, { category: v.category, account: v.account, force }));
          el.close();
        } catch (err) {
          if (err instanceof L.ReceiptError && err.code === 'DUP_RECEIPT') { const slot = body.querySelector('.rc-confirm-slot'); slot.innerHTML = confirmBox({ code: err.code, message: err.message }); slot.querySelectorAll('[data-confirm]').forEach(b => b.onclick = () => { if (b.dataset.confirm === 'duplicate') { force.duplicate = true; f.requestSubmit(); } else slot.innerHTML = ''; }); }
          else f.querySelector('.notice').textContent = err.message;
        }
      };
    };
    paint(ocr ? 'Leggo le foto sul dispositivo…' : '');
    if (!ocr) return;
    try {
      const { readReceipt } = await import('./ocr.js?v=2');
      const blobs = [];
      for (const im of r.images) { const b = await vaultFor(r).blob(im.id); if (b) blobs.push(b); }
      if (!blobs.length) throw Error('foto non disponibili su questo dispositivo.');
      const res = await readReceipt(blobs, parseReceipt, p => { const b = body.querySelector('.rc-busy'); if (!b) return; b.textContent = p.stage === 'load' ? 'Preparo il lettore (solo la prima volta circa 7 MB)…' : p.stage === 'prepare' ? `Miglioro la foto ${p.index + 1} di ${p.count}…` : `Lettura ${p.pass} di ${p.passes}…`; });
      text = res.text; warn = res.parsed.warnings;
      if (!res.readable) { paint('Testo non leggibile con sicurezza: nessun dato modificato.'); return; }
      const p = res.parsed;
      items = fromParsed(p);
      if (!draft.total && p.total != null) draft.total = Math.round(p.total * 10000);
      if (!draft.merchant && p.merchant) draft.merchant = p.merchant;
      if (!draft.time && p.time) draft.time = p.time;
      if (!draft.payment && p.payment) draft.payment = p.payment;
      paint(p.items.length ? `Trovati ${p.items.length} articoli${p.matches ? ' · la somma corrisponde al totale' : ''}. Controlla e salva.` : 'Nessuna riga di acquisto riconosciuta: aggiungi le righe a mano.');
    } catch (e) { paint('Lettura non riuscita: ' + e.message); }
  }
}

export function referenced(s) { return new Set(list(s).flatMap(r => (r.images || []).map(i => i.id))); }
