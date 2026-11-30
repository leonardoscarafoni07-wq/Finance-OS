// Finance OS 1.10.c · Contabilità degli scontrini.
// Regola: uno scontrino confermato con totale pagato produce UN movimento di uscita, collegato in modo univoco
// (scontrino.tx ↔ movimento.receiptId). Il saldo dei conti, la liquidità, il patrimonio, i budget e i grafici
// leggono solo i movimenti: gli importi degli scontrini non vengono mai sommati una seconda volta.
// Gli sconti sono già compresi nel totale pagato: non vengono sottratti di nuovo.
// Modulo puro: lavora sullo stato passato, senza DOM né archivio.

export class ReceiptError extends Error {
  constructor(message, code, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}
const list = data => (data.extras ??= {}).receipts ??= [];
const norm = s => String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '');
const dayDiff = (a, b) => Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000;
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
export const money = n => (n / 10000).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });

// Totale effettivamente pagato: quello stampato; se manca, la somma degli articoli al netto degli sconti.
export function paidTotal(r) {
  if (Number.isSafeInteger(r.total) && r.total > 0) return r.total;
  const items = (r.items || []).reduce((n, i) => n + (i.price || 0) - (i.discount || 0), 0);
  return items > 0 ? items : null;
}

// Categoria del movimento (quelle dei budget) suggerita da esercente e articoli.
const MERCHANTS = [
  ['Alimentari', /SUPERMERC|IPERMERC|MARKET|COOP|CONAD|ESSELUNGA|LIDL|EUROSPIN|CARREFOUR|\bPAM\b|DESPAR|SPAR\b|ALDI|\bMD\b|PENNY|TIGROS|FAMILA|BENNET|CRAI|SIGMA|TODIS|IPER|PANIFICIO|FORNO|MACELLERIA|ALIMENTARI|FRUTTA|ORTOFRUTT|PESCHERIA|GASTRONOMIA|NATURASI|PRIX|DECO|ARD|IN'S|EKOM|TUODI|DIMEGLIO|U2|ALI\b|POLI\b|BASKO|UNES|VIVO|SIMPLY|AUCHAN|INTERSPAR/],
  ['Salute', /FARMACIA|PARAFARM|SANITARIA|OTTICA|DENTIST|MEDIC|CLINICA|LABORATORIO|ANALISI/],
  ['Trasporti', /CARBURANT|BENZINA|DISTRIBUTORE|\bENI\b|\bQ8\b|\bIP\b|TAMOIL|ESSO|AGIP|API\b|AUTOSTRAD|TELEPASS|TRENITALIA|ITALO|\bATM\b|\bATAC\b|PARCHEGG|TAXI|UBER|AUTOFFICINA|GOMMISTA/],
  ['Svago', /RISTORANTE|PIZZERIA|TRATTORIA|OSTERIA|\bBAR\b|CAFFE|CAFFETTERIA|PASTICCERIA|GELATERIA|PUB\b|SUSHI|MCDONALD|BURGER|KFC|CINEMA|TEATRO|MUSEO|PALESTRA|PISCINA|DISCOTECA/],
  ['Istruzione', /LIBRERIA|FELTRINELLI|MONDADORI|CARTOLERIA|UNIVERSITA|SCUOLA|COPISTERIA/],
  ['Casa', /\bIKEA\b|LEROY|BRICO|\bOBI\b|FERRAMENTA|MOBILI|ARREDAMENT|CASALINGHI|TIGOTA|ACQUA E SAPONE|ACQUA&SAPONE|CASA\b/],
  ['Utenze', /\bENEL\b|\bHERA\b|\bA2A\b|\bIREN\b|\bTIM\b|VODAFONE|WINDTRE|ILIAD|FASTWEB|SORGENIA|EDISON|ACEA/],
  ['Shopping', /\bZARA\b|H&M|\bH M\b|DECATHLON|MEDIAWORLD|UNIEURO|EURONICS|AMAZON|OVS|OVIESSE|PRIMARK|CALZEDONIA|INTIMISSIMI|DOUGLAS|SEPHORA|BENETTON|NIKE|ADIDAS|FOOT ?LOCKER|EXPERT|TRONY|COIN\b|UPIM/]
];
const ITEM_TO_APP = { 'Frutta e verdura': 'Alimentari', 'Carne e pesce': 'Alimentari', 'Latte, uova e formaggi': 'Alimentari', 'Pane, pasta e dispensa': 'Alimentari', 'Bevande': 'Alimentari', 'Casa e pulizia': 'Casa', 'Igiene e cura persona': 'Salute', 'Animali': 'Altro', 'Altro': 'Altro' };
export function suggestCategory(r, cats) {
  const m = String(r.merchant || '').toUpperCase();
  for (const [c, re] of MERCHANTS) if (re.test(m) && cats.includes(c)) return c;
  const weight = new Map();
  for (const i of r.items || []) { const c = ITEM_TO_APP[i.category] || 'Altro'; weight.set(c, (weight.get(c) || 0) + Math.max(1, i.price || 0)); }
  const best = [...weight].filter(([c]) => c !== 'Altro').sort((a, b) => b[1] - a[1])[0];
  if (best && cats.includes(best[0])) return best[0];
  return cats.includes('Altro') ? 'Altro' : cats[0];
}

// Movimenti candidati a essere lo stesso pagamento (per evitare doppi addebiti).
export function matchingTransactions(data, total, date, exceptReceipt = null) {
  if (!total) return [];
  return data.transactions.filter(t => t.amount === -total && t.status !== 'Cancelled' && isDate(t.date) && (!date || dayDiff(t.date, date) <= 3) && !t.group &&
    !(t.receiptId && t.receiptId !== exceptReceipt && list(data).some(r => r.id === t.receiptId)));
}
export function duplicateReceipt(data, row) {
  const total = paidTotal(row);
  return list(data).find(r => r.id !== row.id && norm(r.merchant) === norm(row.merchant) && r.date === row.date && paidTotal(r) === total && total != null && (!row.time || !r.time || r.time === row.time)) || null;
}

function expense(row, account, category, id) {
  return { id, account, amount: -paidTotal(row), date: row.date, description: row.merchant || 'Scontrino', category, kind: 'Expense', status: 'Confirmed', receiptId: row.id, receiptAuto: true };
}

// opts: { link: 'new'|'existing'|'none', account, category, tx, force: { duplicate, movement, align } , uid }
export function addReceipt(data, row, opts) {
  const receipts = list(data);
  if (!isDate(row.date)) throw new ReceiptError('Inserisci la data dello scontrino.', 'DATE');
  const total = paidTotal(row);
  const force = opts.force || {};
  const dup = duplicateReceipt(data, row);
  if (dup && !force.duplicate) throw new ReceiptError(`Hai già registrato uno scontrino di ${row.merchant || 'questo esercente'} del ${row.date} da ${money(total)}.`, 'DUP_RECEIPT', { receipt: dup.id });
  if (opts.link === 'new') {
    if (!total) throw new ReceiptError('Serve il totale pagato per registrare l’uscita.', 'TOTAL');
    if (!data.accounts.some(a => a.id === opts.account && !a.archived)) throw new ReceiptError('Scegli il conto da cui è stato pagato lo scontrino.', 'ACCOUNT');
    const same = matchingTransactions(data, total, row.date).filter(t => !t.receiptId);
    if (same.length && !force.movement) throw new ReceiptError(`Esiste già un movimento di ${money(-same[0].amount)} del ${same[0].date} (“${same[0].description}”). Probabilmente è lo stesso pagamento.`, 'DUP_TX', { tx: same[0].id });
    const tx = expense(row, opts.account, opts.category || 'Altro', opts.uid());
    data.transactions.push(tx); row.tx = tx.id;
  } else if (opts.link === 'existing') {
    const tx = data.transactions.find(t => t.id === opts.tx);
    if (!tx) throw new ReceiptError('Movimento non trovato.', 'TX');
    if (receipts.some(r => r.tx === tx.id) || (tx.receiptId && receipts.some(r => r.id === tx.receiptId))) throw new ReceiptError('Quel movimento è già collegato a un altro scontrino.', 'TX_LINKED');
    if (tx.amount > 0) throw new ReceiptError('Si può collegare solo un movimento di uscita.', 'TX');
    if (total && tx.amount !== -total) {
      if (!force.align) throw new ReceiptError(`Il movimento è di ${money(-tx.amount)}, lo scontrino di ${money(total)}.`, 'AMOUNT_MISMATCH', { tx: tx.id });
      tx.amount = -total;
    }
    tx.receiptId = row.id; tx.receiptAuto = false; row.tx = tx.id;
  } else row.tx = '';
  receipts.push(row);
  return row;
}

// Aggiorna scontrino e movimento collegato. patch può contenere date, merchant, total, items, ecc.
export function updateReceipt(data, id, patch, opts = {}) {
  const r = list(data).find(x => x.id === id);
  if (!r) throw new ReceiptError('Scontrino non trovato.', 'NOT_FOUND');
  const next = { ...r, ...patch };
  if (!isDate(next.date)) throw new ReceiptError('Inserisci la data dello scontrino.', 'DATE');
  const dup = duplicateReceipt(data, next);
  if (dup && !opts.force?.duplicate) throw new ReceiptError(`Esiste già uno scontrino identico (${next.merchant}, ${next.date}, ${money(paidTotal(next))}).`, 'DUP_RECEIPT', { receipt: dup.id });
  const tx = r.tx ? data.transactions.find(t => t.id === r.tx) : null;
  if (tx) {
    const total = paidTotal(next);
    if (!total) throw new ReceiptError('Lo scontrino ha un movimento collegato: serve il totale pagato.', 'TOTAL');
    tx.amount = -total;
    tx.date = next.date;
    if (tx.receiptAuto) { tx.description = next.merchant || 'Scontrino'; if (opts.category) tx.category = opts.category; if (opts.account && data.accounts.some(a => a.id === opts.account)) tx.account = opts.account; }
  }
  Object.assign(r, patch);
  return r;
}

// Registra l'uscita per uno scontrino che non ne ha (es. salvati con la versione precedente).
export function addMovement(data, id, opts) {
  const receipts = list(data), r = receipts.find(x => x.id === id);
  if (!r) throw new ReceiptError('Scontrino non trovato.', 'NOT_FOUND');
  if (r.tx && data.transactions.some(t => t.id === r.tx)) throw new ReceiptError('Lo scontrino ha già un movimento collegato.', 'LINKED');
  const idx = receipts.indexOf(r); receipts.splice(idx, 1);
  try { addReceipt(data, r, { ...opts, force: { ...(opts.force || {}), duplicate: true } }); }
  catch (e) { receipts.splice(idx, 0, r); throw e; }
  receipts.splice(receipts.indexOf(r), 1); receipts.splice(idx, 0, r);
  return r;
}

export function deleteReceipt(data, id, { deleteMovement }) {
  const r = list(data).find(x => x.id === id);
  if (!r) throw new ReceiptError('Scontrino non trovato.', 'NOT_FOUND');
  const tx = r.tx ? data.transactions.find(t => t.id === r.tx) : null;
  if (tx) {
    if (deleteMovement) data.transactions = data.transactions.filter(t => t.id !== tx.id);
    else { delete tx.receiptId; delete tx.receiptAuto; }
  }
  data.extras.receipts = list(data).filter(x => x.id !== id);
  return r;
}

// Mantiene coerenti i collegamenti dopo modifiche fatte altrove (es. movimento eliminato dalla pagina Movimenti).
export function normalizeLinks(data) {
  const receipts = data.extras?.receipts; if (!Array.isArray(receipts)) { for (const t of data.transactions) if (t.receiptId) { delete t.receiptId; delete t.receiptAuto; } return; }
  const txIds = new Set(data.transactions.map(t => t.id)), rIds = new Map(receipts.map(r => [r.id, r]));
  for (const r of receipts) if (r.tx && !txIds.has(r.tx)) r.tx = '';
  // scontrini collegati con la versione precedente: completa il collegamento anche sul movimento
  const byId = new Map(data.transactions.map(t => [t.id, t]));
  for (const r of receipts) { const t = r.tx && byId.get(r.tx); if (t && !t.receiptId) { t.receiptId = r.id; t.receiptAuto = false; } }
  for (const t of data.transactions) if (t.receiptId && (!rIds.has(t.receiptId) || rIds.get(t.receiptId).tx !== t.id)) { delete t.receiptId; delete t.receiptAuto; }
}
