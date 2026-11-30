// Finance OS 1.9.c · Lettura del testo di uno scontrino italiano (documento commerciale) già riconosciuto dall'OCR.
// Modulo puro: riceve il testo, restituisce negozio, data, totale e righe di acquisto con prezzi.
// Il risultato è sempre una proposta: l'utente lo controlla e lo corregge prima di salvarlo.

const SKIP = /\b(TOTALE|SUBTOTALE|SUB-TOTALE|TOT\.|IMPONIBILE|IVA\b|DI CUI|RESTO|CONTANT|PAGAMENTO|PAGATO|CARTA|BANCOMAT|POS\b|CREDITO|DEBITO|VISA|MASTERCARD|MAESTRO|AMEX|SATISPAY|TICKET|BUONI PASTO|NON RISCOSSO|ARROTONDAMENTO|ARROT\.|DOCUMENTO|DOC\.|SCONTRINO|N\.\s?DOC|NUMERO|CASSA|CASSIERE|OPERATORE|P\.?\s?IVA|PARTITA IVA|C\.?F\.|CODICE FISCALE|TEL\.?|TELEFONO|VIA |PIAZZA|CORSO|VIALE|LARGO|CAP\b|WWW\.|HTTP|EMAIL|E-MAIL|GRAZIE|ARRIVEDERCI|ARTICOLI|N\.\s?PEZZI|PEZZI|ESERCENTE|TERMINALE|TRANSAZIONE|AUTORIZZ|AUT\.|STAN|ACQUIRER|RIEPILOGO|VENDITA|PRESTAZIONE|EURO\s*$|IMPORTO|SALDO|PUNTI|FIDELITY|CARTA FEDELTA|RT\b|MATRICOLA|ESENTE|NATURA|ALIQUOTA|DESCRIZIONE|PREZZO)/i;
const DISCOUNT = /\b(SCONTO|SC\.|PROMO|OFFERTA|COUPON|BUONO SCONTO|RISPARMIO|RIDUZIONE|STORNO|ABBUONO)\b/i;
const PRICE_AT_END = /(-?\s?\d{1,5}[.,]\s?\d{2})\s*(?:€|EUR|E)?\s*(?:[A-Z]{1,2}|\*|%)?\s*(-)?\s*$/i;
const QTY_LINE = /^\s*(\d{1,3}(?:[.,]\d{1,3})?)\s*(?:PZ|N\.?|NR\.?|KG|K)?\s*[Xx×\*]{1,2}\s*(?:€\s*)?(\d{1,5}[.,]\d{2,3})\s*(?:€\s*)?(?:\/\s*KG)?\s*$/i;
const WEIGHT_LINE = /(\d{1,3}[.,]\d{1,3})\s*KG\s*[Xx×\*]?\s*(?:€\s*)?(\d{1,5}[.,]\d{2})\s*(?:€)?\s*\/\s*KG/i;
const VAT = /\b(\d{1,2})\s?%/;

const toNum = s => { const n = Number(String(s).replace(/\s/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const cents = n => Math.round(n * 100) / 100;
// Correzioni tipiche dell'OCR nei numeri: O→0, l/I→1, S→5, B→8.
const fixDigits = s => s.replace(/(?<=\d|[.,])[Oo](?=\d|[.,]|$)/g, '0').replace(/(?<=\d[.,]?)[lI](?=\d)/g, '1').replace(/(?<=\d[.,])S(?=\d)/g, '5');
const clean = s => s.replace(PRICE_AT_END, '').replace(/\b\d{1,2}\s?%/, '').replace(/\s{2,}/g, ' ').replace(/^[\s*#.\-:]+|[\s*#.\-:]+$/g, '').trim();
const titleCase = s => s.toLowerCase().replace(/(^|\s|\/|-)(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

function findDate(lines) {
  for (const l of lines) {
    const m = l.match(/\b(\d{1,2})\s?[\/.\-]\s?(\d{1,2})\s?[\/.\-]\s?(\d{2,4})\b/);
    if (!m) continue;
    let [, dd, mm, yy] = m; dd = +dd; mm = +mm; yy = +yy; if (yy < 100) yy += 2000;
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12 && yy >= 2000 && yy <= 2100) {
      const iso = `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      if (new Date(iso + 'T00:00:00Z').toISOString().slice(0, 10) === iso) return iso;
    }
  }
  return '';
}
function findTotal(lines) {
  const pick = re => { for (const l of lines) if (re.test(l)) { const m = l.match(PRICE_AT_END); if (m) { const n = toNum(m[1]); if (n != null && n > 0) return n; } } return null; };
  return pick(/TOTALE\s+COMPLESSIVO/i) ?? pick(/TOTALE\s+(EURO|EUR|€)/i) ?? pick(/IMPORTO\s+PAGATO/i) ?? pick(/^\s*TOTALE\b(?!.*IVA)/i) ?? pick(/\bTOTALE\b(?!.*IVA)/i);
}
function findMerchant(lines) {
  for (const l of lines.slice(0, 6)) {
    const t = l.replace(/[^\p{L}\d&'.\s-]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (t.length < 3 || !/\p{L}{3}/u.test(t) || /DOCUMENTO|COMMERCIALE|SCONTRINO|P\.?\s?IVA|^VIA |^TEL|BENVENUT/i.test(t)) continue;
    return titleCase(t).slice(0, 60);
  }
  return '';
}

function findTime(lines) {
  for (const l of lines) { const m = l.match(/\b([01]?\d|2[0-3])\s?[:.]\s?([0-5]\d)(?:\s?[:.]\s?[0-5]\d)?\b/); if (m && (/\d{1,2}\s?[\/.\-]\s?\d{1,2}\s?[\/.\-]\s?\d{2,4}/.test(l) || /\bORE\b|ORA\b/i.test(l))) return `${m[1].padStart(2, '0')}:${m[2]}`; }
  for (const l of lines) { const m = l.match(/^\s*([01]?\d|2[0-3]):([0-5]\d)\s*$/); if (m) return `${m[1].padStart(2, '0')}:${m[2]}`; }
  return '';
}
const PAYMENTS = [['Contanti', /CONTANT|CASH/i], ['Buoni pasto', /BUONI PASTO|TICKET RESTAURANT|EDENRED|PELLEGRINI|DAY\b/i], ['Satispay', /SATISPAY/i], ['Carta', /CARTA|BANCOMAT|\bPOS\b|ELETTRONIC|VISA|MASTERCARD|MAESTRO|AMEX|CREDITO|DEBITO|APPLE ?PAY|GOOGLE ?PAY|CONTACTLESS/i]];
function findPayment(lines) {
  for (const [name, re] of PAYMENTS) if (lines.some(l => re.test(l) && !/NON RISCOSSO/i.test(l))) return name;
  return '';
}
export function parseReceipt(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => fixDigits(l.replace(/[|]/g, ' ').trim())).filter(Boolean);
  const items = [];
  let pendingQty = null;
  // Le righe di acquisto si trovano dopo l'intestazione e prima del totale.
  const totalIdx = lines.findIndex(l => /TOTALE\s+COMPLESSIVO|^\s*TOTALE\b|SUBTOTALE/i.test(l));
  const body = totalIdx > 0 ? lines.slice(0, totalIdx) : lines;
  for (const raw of body) {
    const qty = raw.match(QTY_LINE) || raw.match(WEIGHT_LINE);
    if (qty && !/\p{L}{3}/u.test(raw.replace(/KG|PZ|NR/ig, ''))) {
      const q = toNum(qty[1]), u = toNum(qty[2]);
      if (q && u) {
        const last = items.at(-1);
        // formato "articolo, poi quantità": la riga si riferisce all'articolo precedente se il prezzo torna
        if (last && !last.qtyKnown && Math.abs(cents(q * u) - last.price) < 0.02) { last.qty = q; last.unit = u; last.qtyKnown = true; }
        else pendingQty = { q, u };
      }
      continue;
    }
    const m = raw.match(PRICE_AT_END);
    if (!m) {
      // riga d'acquisto con aliquota IVA ma prezzo illeggibile: la proponiamo senza prezzo, da completare
      if (VAT.test(raw) && !SKIP.test(raw) && !DISCOUNT.test(raw)) { const nm = clean(raw.replace(/(\s+\S*\d\S*)+\s*$/, '')); if (/\p{L}{3}/u.test(nm)) { items.push({ name: titleCase(nm).slice(0, 80), qty: 1, unit: null, price: null, discount: 0, vat: +raw.match(VAT)[1], qtyKnown: false, alt: pendingQty ? cents(pendingQty.q * pendingQty.u) : null }); pendingQty = null; } }
      continue;
    }
    let price = toNum(m[1]);
    if (price == null) continue;
    if (m[2] === '-' || /^-/.test(m[1].trim())) price = -Math.abs(price);
    const name = clean(raw);
    if (DISCOUNT.test(raw) || price < 0) {
      const last = items.at(-1);
      if (last) { last.discount = cents((last.discount || 0) + Math.abs(price)); }
      continue;
    }
    if (SKIP.test(raw) || !/\p{L}{3}/u.test(name)) continue;
    if (price <= 0 || price > 5000) continue;
    const item = { name: titleCase(name).slice(0, 80), qty: 1, unit: price, price: cents(price), discount: 0, vat: null, qtyKnown: false };
    const v = raw.match(VAT); if (v) item.vat = +v[1];
    if (pendingQty && Math.abs(cents(pendingQty.q * pendingQty.u) - price) < 0.02) { item.qty = pendingQty.q; item.unit = pendingQty.u; item.qtyKnown = true; }
    else if (pendingQty) { item.alt = cents(pendingQty.q * pendingQty.u); item.altQty = pendingQty; }
    pendingQty = null;
    items.push(item);
  }
  let receiptDiscount = 0;
  if (totalIdx > 0) for (const l of lines.slice(totalIdx)) { if (!DISCOUNT.test(l) || /TOTALE/i.test(l)) continue; const m = l.match(PRICE_AT_END); const v = m && toNum(m[1]); if (v) receiptDiscount = cents(receiptDiscount + Math.abs(v)); }
  const total = findTotal(lines);
  const net = () => cents(items.reduce((n, i) => n + (i.price ?? 0) - (i.discount || 0), 0) - receiptDiscount);
  // Riconciliazione con il totale: l'OCR sbaglia spesso una cifra. Se il prezzo calcolato da quantità × prezzo
  // unitario fa quadrare il totale, lo usiamo; se manca un solo prezzo, è la differenza rispetto al totale.
  if (total != null && Math.abs(net() - total) >= 0.015) {
    const missing = items.filter(i => i.price == null);
    if (missing.length === 1) {
      for (const i of items) if (i.alt != null && i.price != null && i.price !== i.alt) { i.price = i.alt; i.qty = i.altQty.q; i.unit = i.altQty.u; i.fixed = true; }
      // il prezzo illeggibile NON viene ricavato per differenza: resta vuoto e lo indichiamo all'utente
      const rest = cents(total - net());
      if (rest > 0) missing[0].hint = rest;
    } else if (!missing.length) {
      for (const i of items) if (i.alt != null) {
        const before = i.price; i.price = i.alt;
        if (Math.abs(net() - total) < 0.015) { i.qty = i.altQty.q; i.unit = i.altQty.u; i.fixed = true; break; }
        i.price = before;
      }
    }
  }
  for (const i of items) if (i.price == null && i.alt != null) { i.price = i.alt; i.guess = true; }
  const sum = net();
  const discount = cents(items.reduce((n, i) => n + (i.discount || 0), 0) + receiptDiscount);
  const date = findDate(lines), time = findTime(lines), payment = findPayment(lines), merchant = findMerchant(lines);
  const warnings = [];
  if (!lines.length) warnings.push('Nessun testo leggibile nella foto.');
  else {
    if (total == null) warnings.push('Totale non leggibile: inseriscilo a mano.');
    if (!date) warnings.push('Data non leggibile.');
    if (!merchant) warnings.push('Esercente non riconosciuto.');
    if (!items.length) warnings.push('Nessuna riga di acquisto riconosciuta.');
    if (total != null && items.length && Math.abs(sum - total) >= 0.015) warnings.push(`Gli articoli letti sommano ${sum.toFixed(2).replace('.', ',')} €, il totale è ${total.toFixed(2).replace('.', ',')} €: alcune righe mancano o sono lette male.`);
    for (const i of items.filter(i => i.price == null)) warnings.push(`Prezzo illeggibile per “${i.name}”${i.hint ? `: rispetto al totale mancano ${i.hint.toFixed(2).replace('.', ',')} €, verifica sulla foto` : ''}.`);
    if (items.some(i => i.fixed || i.guess)) warnings.push('Alcuni prezzi sono stati ricalcolati da quantità × prezzo unitario stampati sullo scontrino: controlla le righe evidenziate.');
  }
  return {
    merchant, date, time, payment, receiptDiscount, warnings,
    total,
    items: items.map(({ qtyKnown, alt, altQty, ...i }) => ({ ...i, category: guessCategory(i.name) })),
    sum, discount,
    matches: total != null && Math.abs(sum - total) < 0.015,
    lines: lines.length
  };
}

// Categorie di spesa indicative, per i riepiloghi della sezione Spesa. Sempre modificabili.
const CATS = [
  ['Frutta e verdura', /\b(MEL[EA]|PER[EA]|BANAN|ARANC|LIMON|MANDARIN|CLEMENTIN|KIWI|UVA|FRAGOL|PESC[AH]E?|ALBICOCC|CILIEG|ANANAS|INSALAT|LATTUG|RUCOLA|POMODOR|PATAT|CIPOLL|CAROT|ZUCCHIN|MELANZAN|PEPERON|SPINAC|BROCCOL|CAVOL|FINOCCH|SEDANO|AGLIO|FUNGH|VERDUR|FRUTTA|ORTAGG|LEGUM|FAGIOL|CECI|LENTICCH)/i],
  ['Carne e pesce', /\b(POLLO|TACCHIN|MANZO|VITELL|MAIALE|SUIN|BOVIN|HAMBURG|SALSICC|CARNE|BISTECC|FETTIN|MACINAT|SPIEDIN|PROSCIUTT|SALAME|MORTADELL|BRESAOL|SPECK|WURSTEL|PANCETT|SALUM|TONNO|SALMONE|MERLUZZ|PESCE|GAMBER|COZZE|VONGOL|ORATA|BRANZIN|ACCIUG|SGOMBR)/i],
  ['Latte, uova e formaggi', /\b(LATTE|YOGURT|YOGHURT|BURRO|PANNA|FORMAGG|MOZZAREL|PARMIG|GRANA|RICOTT|STRACCH|GORGONZ|PECORIN|FONTINA|EMMENT|PROVOL|SCAMORZ|MASCARP|UOVA|UOVO|KEFIR)/i],
  ['Pane, pasta e dispensa', /\b(PANE|PANINI|FOCACC|GRISSIN|CRACKER|FETTE BISC|PASTA|SPAGHETT|PENNE|FUSILL|RIGATON|RISO|FARINA|ZUCCHERO|SALE|OLIO|ACETO|PASSATA|PELATI|SUGO|PESTO|TONNO IN|CAFFE|CAFFÈ|THE |TÈ|TISAN|CEREAL|BISCOTT|MARMELL|CONFETTUR|MIELE|NUTELLA|CIOCCOLAT|MERENDIN|SNACK|PATATINE|LIEVITO|SPEZIE|MAIONES|KETCHUP|SENAPE|SURGEL|GELATO|PIZZA)/i],
  ['Bevande', /\b(ACQUA|BIBITA|COCA|FANTA|SPRITE|ARANCIATA|SUCCO|SPREMUT|BIRRA|VINO|PROSECCO|SPUMANT|LIQUOR|AMARO|GIN|VODKA|RUM|WHISKY|ENERGY|TÈ FREDDO|THE FREDDO|ESTATHE)/i],
  ['Casa e pulizia', /\b(DETERSIV|AMMORB|CANDEGG|SGRASS|ANTICALC|PIATTI|LAVATRIC|LAVASTOV|SPUGN|SACCHI|SACCHETT|CARTA IGIEN|CARTA CUCINA|SCOTTEX|TOVAGLIOL|ALLUMIN|PELLICOL|DEODOR.*AMB|INSETTICID|PILE|BATTERI|LAMPADIN)/i],
  ['Igiene e cura persona', /\b(SHAMPOO|BALSAMO|BAGNOSCH|DOCCIA|SAPONE|DENTIFRIC|SPAZZOLIN|COLLUTOR|DEODORANT|ASSORBENT|SALVASLIP|PANNOLIN|SALVIETT|CREMA|RASOI|SCHIUMA DA BARBA|COTTON|CEROTT|FARMAC)/i],
  ['Animali', /\b(CROCCANT|CANE|GATTO|LETTIERA|PET|PEDIGREE|WHISKAS|FRISKIES|MONGE)/i]
];
export function guessCategory(name) {
  for (const [c, re] of CATS) if (re.test(String(name || '').toUpperCase())) return c;
  return 'Altro';
}
export const CATEGORIES = [...CATS.map(c => c[0]), 'Altro'];
// Nome normalizzato per confrontare lo stesso prodotto tra scontrini diversi.
export const productKey = name => String(name || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9 ]/g, ' ').replace(/\b(\d+([.,]\d+)?\s?(G|GR|KG|ML|CL|L|LT|PZ|X\d+))\b/g, '').replace(/\s+/g, ' ').trim();
