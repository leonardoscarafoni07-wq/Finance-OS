// Finance OS 1.10.c · Assistente locale. Risponde in italiano a domande su saldi, movimenti, budget,
// scontrini, prodotti, prezzi ed esercenti usando SOLO i dati registrati nel profilo. Nessun servizio esterno:
// le domande non lasciano il dispositivo. Se un dato non c'è lo dice, senza stimarlo né inventarlo.
import * as d from './domain.js';
import { productKey } from './receipt-parser.js?v=2';
import { paidTotal } from './receipt-ledger.js';

const m = d.money;
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const iso = x => x.toISOString().slice(0, 10);
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const fmt = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }) : '';

// Periodo citato nella domanda; senza indicazioni: tutto lo storico (o il mese per saldi e budget).
export function period(q, today) {
  const t = new Date(today + 'T12:00:00Z'), y = t.getUTCFullYear(), mo = t.getUTCMonth();
  const range = (a, b, label) => ({ from: iso(a), to: iso(b), label });
  const monthRange = (yy, mm, label) => range(new Date(Date.UTC(yy, mm, 1)), new Date(Date.UTC(yy, mm + 1, 0)), label);
  if (/\boggi\b/.test(q)) return { from: today, to: today, label: 'oggi' };
  if (/\bieri\b/.test(q)) { const a = new Date(t); a.setUTCDate(a.getUTCDate() - 1); return range(a, a, 'ieri'); }
  let n = q.match(/ultim[ie]\s+(\d{1,3})\s+giorn/); if (n) { const a = new Date(t); a.setUTCDate(a.getUTCDate() - +n[1] + 1); return range(a, t, `negli ultimi ${n[1]} giorni`); }
  n = q.match(/ultim[ie]\s+(\d{1,2})\s+mes/); if (n) { const a = new Date(Date.UTC(y, mo - +n[1] + 1, 1)); return range(a, t, `negli ultimi ${n[1]} mesi`); }
  if (/questa settimana|settimana corrente/.test(q)) { const a = new Date(t); a.setUTCDate(a.getUTCDate() - ((a.getUTCDay() + 6) % 7)); return range(a, t, 'questa settimana'); }
  if (/settimana scorsa/.test(q)) { const a = new Date(t); a.setUTCDate(a.getUTCDate() - ((a.getUTCDay() + 6) % 7) - 7); const b = new Date(a); b.setUTCDate(b.getUTCDate() + 6); return range(a, b, 'la settimana scorsa'); }
  if (/mese scorso|scorso mese/.test(q)) return monthRange(y, mo - 1, 'il mese scorso');
  if (/questo mese|mese corrente|del mese/.test(q)) return monthRange(y, mo, 'questo mese');
  if (/anno scorso|scorso anno/.test(q)) return range(new Date(Date.UTC(y - 1, 0, 1)), new Date(Date.UTC(y - 1, 11, 31)), `nel ${y - 1}`);
  if (/quest'?anno|anno corrente/.test(q)) return range(new Date(Date.UTC(y, 0, 1)), t, `nel ${y}`);
  for (const [i, name] of MONTHS.entries()) { const r = new RegExp(`\\b${name}\\b(?:\\s+(\\d{4}))?`).exec(q); if (r) { const yy = r[1] ? +r[1] : (i > mo ? y - 1 : y); return monthRange(yy, i, `a ${name} ${yy}`); } }
  n = q.match(/\b(20\d{2})\b/); if (n) return range(new Date(Date.UTC(+n[1], 0, 1)), new Date(Date.UTC(+n[1], 11, 31)), `nel ${n[1]}`);
  return null;
}

function receiptsOf(s) { return (s.extras?.receipts || []).filter(r => r.kind !== 'coupon'); }
function itemsOf(s) { return receiptsOf(s).flatMap(r => (r.items || []).map(i => ({ ...i, date: r.date, merchant: r.merchant || '', rid: r.id }))); }
const inRange = (date, p) => !p || ((date || '') >= p.from && (date || '') <= p.to);

// Riconosce un esercente o un prodotto citato nella domanda confrontandolo con quelli registrati.
function mentioned(q, names) {
  const nq = ' ' + norm(q).replace(/[^a-z0-9 ]/g, ' ') + ' ';
  let best = null;
  for (const name of names) {
    const words = norm(name).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !['srl', 'spa', 'snc', 'the', 'via'].includes(w));
    const hit = words.filter(w => nq.includes(' ' + w + ' ') || nq.includes(' ' + w.replace(/[aeio]$/, ''))).length;
    if (hit && (!best || hit > best.hit)) best = { name, hit };
  }
  return best?.name || null;
}

export function answer(question, s, today = d.today()) {
  const q = norm(question).trim();
  if (!q) return { text: 'Scrivi una domanda, per esempio: “Quanto ho speso da Esselunga questo mese?”' };
  const p = period(q, today);
  const receipts = receiptsOf(s), items = itemsOf(s);
  const merchants = [...new Set(receipts.map(r => r.merchant).filter(Boolean))];
  const products = [...new Map(items.map(i => [productKey(i.name), i.name])).values()];
  const merchant = mentioned(q, merchants);
  const productWord = (q.match(/(?:prezzo|costa|costava|pagato|pago|comprato|compro|acquistato|quante volte)\s+(?:il |lo |la |i |gli |le |l'|del |della |dei |delle )?([a-z ]{3,40})/) || [])[1];
  const product = mentioned(productWord || q, products);
  const label = p ? p.label : 'in tutto lo storico';
  // esercente citato ma mai registrato: lo diciamo invece di rispondere con dati generici
  const asked = (q.match(/\b(?:da|presso|all[ao]?|al)\s+([a-z][a-z0-9'&.\- ]{2,30}?)(?:\s+(?:questo|questa|il|la|lo|nel|nell|a|ad|di|in|oggi|ieri|ultim|quest|mese|anno|settimana)\b|\?|$)/) || [])[1];
  const PERIOD_WORDS = /^(oggi|ieri|inizio|sempre|quando|gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre|\d+)/;
  if (asked && !merchant && !PERIOD_WORDS.test(asked) && /spes|speso|spend|scontrin|comprat|acquist/.test(q)) return { text: `Non trovo scontrini di “${asked.trim()}”. Esercenti registrati: ${merchants.slice(0, 8).join(', ') || 'nessuno'}.` };
  const rowsR = receipts.filter(r => inRange(r.date, p) && (!merchant || r.merchant === merchant));

  // --- prezzi e prodotti ---
  if (product && /prezz|costa|costava|quanto (ho )?pagat|andamento|aumentat|diminuit|conveni/.test(q)) {
    const rows = items.filter(i => productKey(i.name) === productKey(product)).map(i => ({ date: i.date, merchant: i.merchant, unit: Math.round((i.price - (i.discount || 0)) / (i.qty || 1)) })).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const last = rows.at(-1), lo = rows.reduce((a, b) => b.unit < a.unit ? b : a), hi = rows.reduce((a, b) => b.unit > a.unit ? b : a);
    const ch = rows.length > 1 ? (last.unit - rows[0].unit) / rows[0].unit * 100 : null;
    return { text: `${product}: ultimo prezzo ${m(last.unit)} da ${last.merchant || 'esercente non indicato'} il ${fmt(last.date)}. Minimo ${m(lo.unit)} (${lo.merchant || '—'}), massimo ${m(hi.unit)} (${hi.merchant || '—'}), ${rows.length} acquisti registrati.${ch != null ? ` Dal primo acquisto il prezzo è ${ch >= 0 ? 'aumentato' : 'diminuito'} del ${Math.abs(ch).toFixed(1).replace('.', ',')}%.` : ''}`, rows: rows.slice(-8).reverse().map(r => [fmt(r.date), r.merchant, m(r.unit)]) };
  }
  if (product && /quante volte|quanto spesso|ogni quanto|frequenz/.test(q)) {
    const rows = items.filter(i => productKey(i.name) === productKey(product) && inRange(i.date, p));
    return { text: rows.length ? `${product}: acquistato ${rows.length} ${rows.length === 1 ? 'volta' : 'volte'} ${label}, per ${m(rows.reduce((n, i) => n + i.price - (i.discount || 0), 0))} in totale.` : `Non trovo acquisti di ${product} ${label}.` };
  }
  if (/prodott|articol|cosa (ho )?compr/.test(q) && /piu|spesso|frequent|top|principal/.test(q)) {
    const map = new Map(); for (const i of items.filter(i => inRange(i.date, p) && (!merchant || i.merchant === merchant))) { const k = productKey(i.name); const x = map.get(k) || { name: i.name, n: 0, v: 0 }; x.n++; x.v += i.price - (i.discount || 0); map.set(k, x); }
    const top = [...map.values()].sort((a, b) => b.n - a.n || b.v - a.v).slice(0, 8);
    return top.length ? { text: `Prodotti acquistati più spesso ${label}${merchant ? ' da ' + merchant : ''}:`, rows: top.map(x => [x.name, `${x.n} volte`, m(x.v)]) } : { text: `Non ci sono articoli registrati ${label}. Leggi gli articoli dalle foto degli scontrini nella sezione Scontrini.` };
  }
  if (/sconti|risparmi(at|o con|ato con)|promozion|coupon/.test(q)) {
    const saved = rowsR.reduce((n, r) => n + (r.items || []).reduce((a, i) => a + (i.discount || 0), 0) + (r.extraDiscount || 0), 0);
    const coupons = (s.extras?.receipts || []).filter(r => r.kind === 'coupon' && (!r.expires || r.expires >= today));
    return { text: `Sconti sugli scontrini ${label}${merchant ? ' da ' + merchant : ''}: ${m(saved)} (già compresi nei totali pagati).${coupons.length ? ` Coupon ancora validi: ${coupons.length}.` : ''}`, rows: coupons.slice(0, 6).map(c => [c.merchant || 'Coupon', c.code || '', c.expires ? 'fino al ' + fmt(c.expires) : 'senza scadenza']) };
  }
  if (/ultim[oi] scontrin|ultima spesa|ultimo acquisto/.test(q)) {
    const last = [...receipts].filter(r => !merchant || r.merchant === merchant).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.time || '').localeCompare(a.time || '')).slice(0, 5);
    return last.length ? { text: `Ultimi scontrini${merchant ? ' da ' + merchant : ''}:`, rows: last.map(r => [fmt(r.date) + (r.time ? ' ' + r.time : ''), r.merchant || '—', paidTotal(r) == null ? '—' : m(paidTotal(r))]) } : { text: 'Nessuno scontrino registrato.' };
  }
  if (/esercent|negoz|supermercat|dove (spendo|ho speso)|quali (posti|negozi)/.test(q) && !merchant) {
    const map = new Map(); for (const r of rowsR) map.set(r.merchant || 'Non indicato', (map.get(r.merchant || 'Non indicato') || 0) + (paidTotal(r) || 0));
    const top = [...map].sort((a, b) => b[1] - a[1]).slice(0, 8);
    return top.length ? { text: `Dove hai speso di più ${label} (dagli scontrini):`, rows: top.map(([k, v]) => [k, m(v)]) } : { text: `Nessuno scontrino ${label}.` };
  }
  if (merchant || /scontrin|spesa media|media/.test(q)) {
    if (!rowsR.length) return { text: `Non trovo scontrini${merchant ? ' di ' + merchant : ''} ${label}.` };
    const tot = rowsR.reduce((n, r) => n + (paidTotal(r) || 0), 0);
    return { text: `${merchant ? 'Da ' + merchant : 'Scontrini'} ${label}: ${rowsR.length} scontrin${rowsR.length === 1 ? 'o' : 'i'} per ${m(tot)}, in media ${m(Math.round(tot / rowsR.length))} a scontrino.`, rows: rowsR.sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 6).map(r => [fmt(r.date), r.merchant || '—', paidTotal(r) == null ? '—' : m(paidTotal(r))]) };
  }

  // --- movimenti, saldi, budget (valori contabili: solo movimenti) ---
  const pp = p || period('questo mese', today);
  const f = d.flows(s, pp.from, pp.to);
  const cat = (s.budgets || []).map(b => b.category).concat(['Alimentari', 'Casa', 'Trasporti', 'Salute', 'Svago', 'Shopping', 'Istruzione', 'Utenze', 'Stipendio']).find(c => norm(q).includes(norm(c)));
  if (cat && /spes|spend|uscit|quanto/.test(q)) {
    const out = s.transactions.filter(t => d.active(t, pp.to) && t.date >= pp.from && t.category === cat && t.amount < 0).reduce((n, t) => n - t.amount, 0);
    const b = (s.budgets || []).find(x => x.category === cat);
    return { text: `Spese per ${cat} ${pp.label}: ${m(out)}.${b && pp.label === 'questo mese' ? ` Budget ${m(b.amount)}, ${b.amount - out >= 0 ? 'restano ' + m(b.amount - out) : 'superato di ' + m(out - b.amount)}.` : ''}` };
  }
  if (/saldo|disponibil|liquidit|quanto ho sul/.test(q)) {
    const rows = s.accounts.filter(a => !a.archived).map(a => [a.name, m(d.balance(s, a))]);
    return { text: `Saldo totale dei conti: ${m(s.accounts.filter(a => !a.archived).reduce((n, a) => n + d.balance(s, a), 0))}.`, rows };
  }
  if (/budget/.test(q)) {
    const mo = today.slice(0, 7);
    return { text: `Budget di questo mese: residuo ${m((s.budgets || []).reduce((n, b) => n + b.amount - d.budgetSpent(s, b, mo), 0))}.`, rows: (s.budgets || []).map(b => [b.category, `${m(d.budgetSpent(s, b, mo))} su ${m(b.amount)}`]) };
  }
  if (/entrat|guadagn|stipend/.test(q)) return { text: `Entrate ${pp.label}: ${m(f.income)}.` };
  if (/risparm/.test(q)) return { text: `Risparmio ${pp.label}: ${m(f.net)}${f.rate != null ? ` (${(f.rate * 100).toFixed(1).replace('.', ',')}% delle entrate)` : ''}.` };
  if (/spes|spend|uscit|speso/.test(q)) {
    const byCat = new Map(); for (const t of s.transactions) if (d.active(t, pp.to) && t.date >= pp.from && t.amount < 0 && !t.group && t.kind !== 'Investment') byCat.set(t.category || 'Da classificare', (byCat.get(t.category || 'Da classificare') || 0) - t.amount);
    return { text: `Uscite ${pp.label}: ${m(f.out)}.`, rows: [...byCat].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, m(v)]) };
  }
  return { text: 'Non ho capito la domanda. Prova con: “quanto ho speso da Esselunga questo mese?”, “prezzo del latte”, “prodotti che compro più spesso”, “ultimi scontrini”, “sconti ottenuti quest’anno”, “spese per Alimentari il mese scorso”, “saldo”.' };
}
