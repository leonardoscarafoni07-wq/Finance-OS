// Finance OS 1.9.c · Strumenti a rendimento programmato (Buoni fruttiferi, conti deposito, vincolati,
// obbligazioni a tasso fisso, libretti). Modulo puro: nessun accesso a DOM, rete o archivio.
//
// Unità: importi in decimillesimi di euro (come il resto dell'app, 1 € = 10000), tassi in punti percentuali
// (1,75% = 1.75), date nel formato AAAA-MM-GG. Ogni importo liquidato è arrotondato al centesimo come fanno
// gli intermediari: lordo e netto sono arrotondati separatamente dal valore esatto, l'imposta è la differenza.
//
// Modello
// - Un "periodo" va da una liquidazione alla successiva. Un "termine" va dalla sottoscrizione (o da un rinnovo)
//   alla scadenza. Ogni termine contiene uno o più periodi, secondo la frequenza di liquidazione.
// - Interesse semplice: capitale × tasso × tempo; gli interessi di ogni periodo vengono pagati.
//   Interesse composto: capitale × ((1 + tasso)^tempo − 1); gli interessi dei periodi intermedi si sommano al capitale.
// - A scadenza: "capital" rinnova il solo capitale e paga gli interessi; "all" rinnova capitale e interessi;
//   "none" rimborsa tutto. I rinnovi residui sono quelli successivi al primo termine inserito.
// - Il tasso di un periodo è quello in vigore alla data di inizio del periodo (tasso base o ultima variazione).
// - Il rateo maturato dentro un periodo cresce in modo lineare con i giorni (rateo teorico).
// - Se l'intermediario comunica il valore netto a scadenza del primo termine, quel valore è usato come ufficiale
//   e gli interessi del primo termine vengono ricalibrati su di esso.

export const KINDS = {
  bfp: 'Buono fruttifero postale',
  conto_deposito: 'Conto deposito',
  vincolato: 'Deposito vincolato',
  obbligazione: 'Obbligazione a tasso fisso',
  libretto: 'Libretto remunerato',
  altro: 'Altro strumento a rendimento programmato'
};
export const FREQUENCIES = { maturity: 'Alla scadenza', monthly: 'Mensile', quarterly: 'Trimestrale', semiannual: 'Semestrale', annual: 'Annuale' };
const FREQ_MONTHS = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };
export const BASES = { months: 'Mesi interi (come Poste Italiane)', act365: 'Giorni effettivi / 365', act360: 'Giorni effettivi / 360' };
export const EARLY = {
  accrued: 'Capitale più interessi netti maturati',
  capital: 'Solo il capitale (interessi del termine persi)',
  reduced: 'Capitale più interessi a tasso ridotto',
  none: 'Non rimborsabile prima della scadenza'
};
export const RENEWAL = { capital: 'Rinnova il solo capitale, interessi accreditati', all: 'Rinnova capitale e interessi', none: 'Nessun rinnovo: rimborso a scadenza' };

// Valori proposti per tipo di strumento: l'utente può modificarli tutti.
export const PRESETS = {
  bfp: { taxRate: 12.5, interest: 'compound', basis: 'months', frequency: 'maturity', renewal: 'capital', early: 'capital', stampMode: 'none', stampValue: 0 },
  conto_deposito: { taxRate: 26, interest: 'simple', basis: 'act365', frequency: 'annual', renewal: 'none', early: 'accrued', stampMode: 'pct', stampValue: 0.2 },
  vincolato: { taxRate: 26, interest: 'simple', basis: 'act365', frequency: 'maturity', renewal: 'none', early: 'none', stampMode: 'pct', stampValue: 0.2 },
  obbligazione: { taxRate: 26, interest: 'simple', basis: 'act365', frequency: 'semiannual', renewal: 'none', early: 'accrued', stampMode: 'pct', stampValue: 0.2 },
  libretto: { taxRate: 26, interest: 'simple', basis: 'act365', frequency: 'annual', renewal: 'none', early: 'accrued', stampMode: 'fixed', stampValue: 34.2 },
  altro: { taxRate: 26, interest: 'simple', basis: 'act365', frequency: 'maturity', renewal: 'none', early: 'accrued', stampMode: 'none', stampValue: 0 }
};

/* ---------- date ---------- */
const DAY = 86400000;
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const ms = s => Date.parse(s + 'T00:00:00Z');
export const daysBetween = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
const iso = t => new Date(t).toISOString().slice(0, 10);
export const addDays = (a, n) => iso(ms(a) + n * DAY);
// Aggiunge mesi mantenendo il giorno di ancoraggio; se il mese è più corto usa l'ultimo giorno (31/01 + 1 mese = 28/02).
export function addMonths(a, n, anchorDay = +a.slice(8, 10)) {
  const y = +a.slice(0, 4), m = +a.slice(5, 7) - 1 + n;
  const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  return `${yy}-${String(mm + 1).padStart(2, '0')}-${String(Math.min(anchorDay, last)).padStart(2, '0')}`;
}
// Mesi interi tra due date più i giorni restanti.
export function monthsBetween(a, b) {
  let m = (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
  while (m > 0 && addMonths(a, m) > b) m--;
  return { months: m, days: daysBetween(addMonths(a, m), b) };
}
export function yearFraction(a, b, basis) {
  if (basis === 'act360') return daysBetween(a, b) / 360;
  if (basis === 'months') { const { months, days } = monthsBetween(a, b); return months / 12 + days / 365; }
  return daysBetween(a, b) / 365;
}

/* ---------- numeri ---------- */
const CENT = 100;
const toCent = x => Math.round(x / CENT) * CENT;
const num = (v, label, { min = -Infinity, max = Infinity, int = false } = {}) => {
  const s = String(v ?? '').trim().replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number(s);
  if (s === '' || !Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw Error(label + ' non valido.');
  return n;
};
const money = (v, label, { zero = true } = {}) => {
  const n = num(v, label, { min: 0, max: 9e11 });
  const minor = Math.round(n * 10000);
  if (!zero && minor <= 0) throw Error(label + ' deve essere maggiore di zero.');
  return minor;
};
const pick = (v, allowed, label) => { if (!Object.hasOwn(allowed, v)) throw Error(label + ' non valido.'); return v; };
const text = (v, max, label) => { const t = String(v ?? '').trim(); if (t.length > max) throw Error(label + ' troppo lungo.'); return t; };

/* ---------- creazione e validazione ---------- */
// v: valori del modulo (stringhe). Restituisce lo strumento normalizzato o lancia un errore leggibile.
export function createInstrument(v, id, previous) {
  const kind = pick(v.kind || 'altro', KINDS, 'Tipo di strumento');
  const name = text(v.name, 120, 'Nome') || KINDS[kind];
  const start = String(v.start || '');
  if (!isDate(start)) throw Error('Data di sottoscrizione non valida.');
  const maturity = String(v.maturity || '');
  const open = !maturity;
  if (open && !['libretto', 'conto_deposito', 'altro'].includes(kind)) throw Error('Inserisci la data di scadenza.');
  if (!open && (!isDate(maturity) || maturity <= start)) throw Error('La scadenza deve essere successiva alla sottoscrizione.');
  if (!open && daysBetween(start, maturity) > 366 * 50) throw Error('Durata superiore a 50 anni non supportata.');
  const capital = money(v.capital, 'Capitale iniziale', { zero: false });
  const rate = num(v.rate, 'Tasso lordo annuo', { min: -5, max: 50 });
  const taxRate = num(v.taxRate ?? 26, 'Aliquota fiscale', { min: 0, max: 100 });
  const interest = pick(v.interest || 'simple', { simple: 1, compound: 1 }, 'Tipo di interesse');
  const basis = pick(v.basis || 'act365', BASES, 'Base di calcolo');
  let frequency = pick(v.frequency || 'maturity', FREQUENCIES, 'Frequenza di liquidazione');
  if (open && frequency === 'maturity') frequency = 'annual';
  const renewal = open ? 'none' : pick(v.renewal || 'none', RENEWAL, 'Reinvestimento');
  const renewals = renewal === 'none' ? 0 : num(v.renewals || 0, 'Numero di rinnovi', { min: 0, max: 600, int: true });
  const early = pick(v.early || 'accrued', EARLY, 'Rimborso anticipato');
  const earlyRate = early === 'reduced' ? num(v.earlyRate, 'Tasso in caso di rimborso anticipato', { min: 0, max: 50 }) : null;
  const stampMode = pick(v.stampMode || 'none', { none: 1, pct: 1, fixed: 1 }, 'Imposta di bollo');
  const stampValue = stampMode === 'none' ? 0 : num(v.stampValue, 'Imposta di bollo', { min: 0, max: stampMode === 'pct' ? 5 : 10000 });
  const officialNet = String(v.officialNet ?? '').trim() ? money(v.officialNet, 'Valore netto ufficiale a scadenza', { zero: false }) : null;
  if (officialNet != null) {
    if (open) throw Error('Il valore ufficiale a scadenza richiede una data di scadenza.');
    if (officialNet < capital && rate >= 0) throw Error('Il valore netto ufficiale a scadenza non può essere inferiore al capitale.');
  }
  const rates = Array.isArray(previous?.rates) ? previous.rates : [];
  return {
    id, kind, name,
    issuer: text(v.issuer, 80, 'Intermediario'),
    account: text(v.account, 160, 'Conto'),
    capital, start, maturity: open ? '' : maturity, rate, taxRate, interest, basis, frequency, renewal, renewals,
    early, earlyRate, stampMode, stampValue, officialNet,
    autoCredit: v.autoCredit === 'on' || v.autoCredit === true,
    note: text(v.note, 400, 'Note'),
    rates,
    created: previous?.created || null,
    fundingTx: previous?.fundingTx || null
  };
}

// Variazione del tasso valida per i periodi che iniziano dalla data indicata (rinnovi compresi).
export function addRateChange(inst, from, rate, note = '') {
  if (!isDate(from)) throw Error('Data di decorrenza non valida.');
  const r = num(rate, 'Nuovo tasso', { min: -5, max: 50 });
  if (from <= inst.start) throw Error('Il nuovo tasso deve decorrere dopo la sottoscrizione. Per il tasso iniziale modifica lo strumento.');
  const rates = (inst.rates || []).filter(x => x.from !== from);
  rates.push({ from, rate: r, note: text(note, 120, 'Nota') });
  rates.sort((a, b) => a.from.localeCompare(b.from));
  inst.rates = rates;
  return inst;
}

export function validateInstruments(rows) {
  if (rows == null) return;
  if (!Array.isArray(rows) || rows.length > 2000) throw Error('Registro strumenti a rendimento non valido.');
  for (const r of rows) {
    if (!r || typeof r !== 'object' || !Number.isSafeInteger(r.capital) || r.capital <= 0 || !isDate(r.start) || (r.maturity && !isDate(r.maturity)) || !Number.isFinite(r.rate) || !Number.isFinite(r.taxRate) || !Array.isArray(r.rates || []))
      throw Error('Strumento a rendimento non valido.');
    if (r.officialNet != null && !Number.isSafeInteger(r.officialNet)) throw Error('Valore ufficiale non valido.');
  }
}

/* ---------- calendario dei periodi ---------- */
export function rateAt(inst, date) {
  let r = inst.rate;
  for (const x of inst.rates || []) if (x.from <= date) r = x.rate;
  return r;
}
function termShape(inst) {
  if (!inst.maturity) return null;
  const { months, days } = monthsBetween(inst.start, inst.maturity);
  return days === 0 && months > 0 ? { months } : { days: daysBetween(inst.start, inst.maturity) };
}
function termBounds(inst, shape, k) {
  if (shape.months) return [addMonths(inst.start, k * shape.months), addMonths(inst.start, (k + 1) * shape.months)];
  return [addDays(inst.start, k * shape.days), addDays(inst.start, (k + 1) * shape.days)];
}
function periodsOf(inst, a, b) {
  const f = FREQ_MONTHS[inst.frequency];
  if (!f) return [[a, b]];
  const out = []; let p = a;
  for (let j = 1; j < 2000 && p < b; j++) { const q = addMonths(a, j * f, +a.slice(8, 10)); const e = q < b ? q : b; out.push([p, e]); p = e; }
  return out;
}
const interestExact = (inst, capital, rate, t) => inst.interest === 'compound' ? capital * (Math.pow(1 + rate / 100, t) - 1) : capital * rate / 100 * t;
const stampFor = (inst, capital, a, b) => inst.stampMode === 'pct' ? capital * inst.stampValue / 100 * daysBetween(a, b) / 365 : inst.stampMode === 'fixed' ? inst.stampValue * 10000 * daysBetween(a, b) / 365 : 0;

// Simula l'intera vita dello strumento. horizon serve solo per gli strumenti senza scadenza.
export function schedule(inst, horizon) {
  const shape = termShape(inst);
  const terms = shape ? 1 + (inst.renewal === 'none' ? 0 : inst.renewals || 0) : 1;
  const openEnd = horizon || addMonths(inst.start, 120);
  const periods = [], events = [];
  let capital = inst.capital;
  // Fattore di ricalibrazione del primo termine sul valore ufficiale comunicato dall'intermediario.
  let factor = 1;
  if (shape && inst.officialNet != null) {
    const [a, b] = termBounds(inst, shape, 0); let c = inst.capital, net = 0;
    for (const [p, q] of periodsOf(inst, a, b)) {
      const x = interestExact(inst, c, rateAt(inst, p), yearFraction(p, q, inst.basis)) * (1 - inst.taxRate / 100);
      net += x; if (inst.interest === 'compound') c += x;
    }
    const stamp = stampFor(inst, inst.capital, a, b);
    const target = inst.officialNet - inst.capital + stamp;
    factor = net > 0 ? target / net : 1;
  }
  for (let k = 0; k < terms; k++) {
    const [ta, tb] = shape ? termBounds(inst, shape, k) : [inst.start, openEnd];
    const termCapital = capital;
    const list = periodsOf(inst, ta, tb);
    list.forEach(([a, b], j) => {
      const rate = rateAt(inst, a), t = yearFraction(a, b, inst.basis);
      let exact = interestExact(inst, capital, rate, t);
      if (k === 0 && factor !== 1) exact *= factor;
      const gross = toCent(exact), net = toCent(exact * (1 - inst.taxRate / 100)), tax = gross - net;
      const stamp = toCent(stampFor(inst, capital, a, b));
      const paid = net - stamp;
      const lastOfTerm = j === list.length - 1, final = lastOfTerm && k === terms - 1;
      const period = { term: k, index: j, start: a, end: b, rate, capital, exact, gross, tax, net, stamp, paid, official: k === 0 && inst.officialNet != null };
      periods.push(period);
      if (!lastOfTerm) {
        if (inst.interest === 'compound') { capital += paid; events.push(ev(inst, b, 'capitalized', paid, period, { fresh: paid })); }
        else events.push(ev(inst, b, 'interest', paid, period, { fresh: paid }));
        return;
      }
      // Fine termine (o fine orizzonte per gli strumenti aperti).
      const accrued = capital - termCapital + paid; // interessi del termine, compresi quelli capitalizzati
      if (!shape) { events.push(ev(inst, b, inst.interest === 'compound' ? 'capitalized' : 'interest', paid, period, { fresh: paid })); if (inst.interest === 'compound') capital += paid; return; }
      if (!final && inst.renewal === 'all') { capital += paid; events.push(ev(inst, b, 'capitalized', paid, period, { renew: true, fresh: paid })); return; }
      events.push(ev(inst, b, 'interest', accrued, period, { termInterest: true, fresh: paid }));
      capital = termCapital;
      if (final) { events.push(ev(inst, b, 'capital', capital, period)); capital = 0; }
      else events.push(ev(inst, b, 'renewal', capital, period));
    });
  }
  return { periods, events, terms, shape, factor, end: shape ? termBounds(inst, shape, terms - 1)[1] : null };
}
function ev(inst, date, kind, amount, period, extra = {}) {
  return { key: `${inst.id}|${date}|${kind}`, inst: inst.id, date, kind, amount, fresh: 0, term: period.term, period: period.index, gross: period.gross, tax: period.tax, stamp: period.stamp, rate: period.rate, official: period.official, ...extra };
}
export const payable = e => e.kind === 'interest' || e.kind === 'capital';

/* ---------- situazione alla data ---------- */
// credited: Map chiave → importo realmente registrato sul conto (dai movimenti collegati).
export function status(inst, today, credited = new Map()) {
  const horizon = inst.maturity ? null : addMonths(today > inst.start ? today : inst.start, 60);
  const sch = schedule(inst, horizon);
  const started = today >= inst.start;
  const past = sch.events.filter(e => e.date <= today);
  const due = past.filter(payable);
  const pending = due.filter(e => !credited.has(e.key));
  const received = due.filter(e => credited.has(e.key));
  const closed = sch.end != null && today >= sch.end;
  const current = sch.periods.find(p => p.start <= today && today < p.end) || null;
  const currentTerm = current ? current.term : closed ? sch.terms - 1 : 0;
  const termPeriods = sch.periods.filter(p => p.term === currentTerm);
  const termStart = termPeriods[0]?.start || inst.start, termEnd = sch.shape ? (termPeriods.at(-1)?.end || inst.maturity) : null;
  let accruedGross = 0, accruedNet = 0, accruedStamp = 0, capitalNow = 0;
  if (current) {
    const share = Math.max(0, daysBetween(current.start, today)) / Math.max(1, daysBetween(current.start, current.end));
    accruedGross = toCent(current.exact * share);
    accruedNet = toCent(current.exact * share * (1 - inst.taxRate / 100));
    accruedStamp = toCent(current.stamp * share);
    capitalNow = current.capital;
  } else if (!started) capitalNow = inst.capital;
  const termCapital = termPeriods[0]?.capital ?? inst.capital;
  // Interessi del termine corrente già capitalizzati (composto con liquidazioni intermedie).
  const capitalizedInTerm = current ? current.capital - termCapital : 0;
  const pendingAmount = pending.reduce((n, e) => n + e.amount, 0);
  const pendingInterest = pending.filter(e => e.kind === 'interest').reduce((n, e) => n + e.amount, 0);
  const receivedInterest = received.filter(e => e.kind === 'interest').reduce((n, e) => n + (credited.get(e.key) ?? e.amount), 0);
  const capitalizedTotal = past.filter(e => e.kind === 'capitalized').reduce((n, e) => n + e.amount, 0);
  const theoretical = (current ? capitalNow + accruedNet - accruedStamp : started ? 0 : inst.capital) + pendingAmount;
  let redeemable = null;
  if (!started) redeemable = inst.capital;
  else if (current) {
    if (inst.early === 'accrued') redeemable = capitalNow + accruedNet - accruedStamp;
    else if (inst.early === 'capital') redeemable = termCapital;
    else if (inst.early === 'reduced') redeemable = termCapital - past.filter(e => e.kind === 'interest' && e.term === currentTerm).reduce((n, e) => n + e.amount, 0) + toCent(termCapital * (inst.earlyRate || 0) / 100 * yearFraction(termStart, today, inst.basis) * (1 - inst.taxRate / 100)) - toCent(stampFor(inst, termCapital, termStart, today));
  }
  if (redeemable != null) redeemable += pendingAmount;
  else if (closed) redeemable = pendingAmount;
  // Valore usato nel patrimonio netto: quanto si incasserebbe oggi; se non rimborsabile, il capitale vincolato.
  const worth = redeemable ?? (capitalNow + pendingAmount);
  const fresh = list => list.reduce((n, e) => n + (e.fresh || 0), 0);
  const accruedNow = accruedNet - accruedStamp;
  const maturityValue = termEnd ? termCapital + fresh(sch.events.filter(e => e.term === currentTerm)) : null;
  const futureNet = Math.max(0, fresh(sch.events.filter(e => e.date > today)) - accruedNow);
  const finalCapital = sch.end ? sch.events.filter(e => e.date === sch.end && payable(e)).reduce((n, e) => n + e.amount, 0) : null;
  const earnedNet = fresh(past) + accruedNow;
  const tTerm = termEnd ? yearFraction(termStart, termEnd, inst.basis) : 1;
  const termNet = termEnd ? maturityValue - termCapital : null;
  return {
    schedule: sch, started, closed, current, currentTerm, termStart, termEnd, termCapital, capitalNow, capitalizedInTerm,
    accruedGross, accruedNet, accruedStamp,
    pending, pendingAmount, pendingInterest, received, receivedInterest, capitalizedTotal,
    theoretical, redeemable, worth, maturityValue,
    officialMaturity: currentTerm === 0 && inst.officialNet != null,
    futureNet, finalCapital, finalDate: sch.end,
    earnedNet, yieldPct: inst.capital ? earnedNet / inst.capital * 100 : 0,
    netAnnual: termNet != null && termCapital > 0 && tTerm > 0 ? (Math.pow(1 + termNet / termCapital, 1 / tTerm) - 1) * 100 : null,
    daysToMaturity: termEnd ? Math.max(0, daysBetween(today, termEnd)) : null,
    daysToFinal: sch.end ? Math.max(0, daysBetween(today, sch.end)) : null,
    termProgress: termEnd ? Math.min(1, Math.max(0, daysBetween(termStart, today) / Math.max(1, daysBetween(termStart, termEnd)))) : null,
    renewalsLeft: sch.shape && inst.renewal !== 'none' ? Math.max(0, sch.terms - 1 - currentTerm) : 0
  };
}

// Movimenti collegati: Map chiave → importo realmente accreditato (somma dei movimenti con la stessa chiave).
export function creditedMap(transactions, instId) {
  const map = new Map();
  for (const t of transactions || []) if (t.fi && t.fi.inst === instId && typeof t.fi.key === 'string' && t.status !== 'Cancelled') map.set(t.fi.key, (map.get(t.fi.key) || 0) + (t.amount || 0));
  return map;
}

// Movimento da creare per un evento maturato. Interessi = entrata; rimborso del capitale = investimento (non è reddito).
export function creditTransaction(inst, e, id) {
  const interest = e.kind === 'interest';
  return {
    id, account: inst.account, amount: e.amount, date: e.date,
    description: `${interest ? 'Interessi' : 'Rimborso capitale'} · ${inst.name}`,
    kind: interest ? 'Income' : 'Investment', category: interest ? 'Interessi' : 'Rimborso investimenti', status: 'Confirmed',
    fi: { inst: inst.id, key: e.key, expected: e.amount, kind: e.kind, reconciled: false }
  };
}

// Accrediti dovuti e non ancora registrati, per tutti gli strumenti con accredito automatico.
export function dueCredits(state, today) {
  const out = [];
  for (const inst of state.extras?.fixedIncome || []) {
    if (!inst.account || !state.accounts.some(a => a.id === inst.account)) continue;
    const st = status(inst, today, creditedMap(state.transactions, inst.id));
    for (const e of st.pending) if (e.amount > 0) out.push({ inst, e });
  }
  return out;
}

/* ---------- integrazione con il resto dell'app ---------- */
export function totals(state, today) {
  let worth = 0, theoretical = 0, redeemableNow = 0, accrued = 0, pending = 0, capital = 0, count = 0;
  for (const inst of state.extras?.fixedIncome || []) {
    const st = status(inst, today, creditedMap(state.transactions, inst.id));
    if (st.closed && st.pendingAmount === 0) continue;
    count++; worth += st.worth; theoretical += st.theoretical; accrued += st.accruedNet - st.accruedStamp; pending += st.pendingAmount; capital += st.capitalNow;
    if (inst.early !== 'none') redeemableNow += st.redeemable || 0;
  }
  return { worth, theoretical, redeemableNow, accrued, pending, capital, count };
}

// Eventi futuri (o di un intervallo) per calendario, scadenze e previsioni.
export function eventsBetween(state, from, to) {
  const out = [];
  for (const inst of state.extras?.fixedIncome || []) {
    const sch = schedule(inst, inst.maturity ? null : to);
    for (const e of sch.events) if (e.date >= from && e.date <= to && e.kind !== 'capitalized' && e.amount > 0)
      out.push({ ...e, name: inst.name, account: inst.account, label: e.kind === 'interest' ? 'Liquidazione interessi' : e.kind === 'capital' ? 'Rimborso finale' : 'Rinnovo' });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// Serie per il grafico: valore nello strumento e interessi netti cumulati, con la parte futura marcata come stima.
export function projection(inst, today, maxPoints = 240) {
  const sch = schedule(inst, inst.maturity ? null : addMonths(today > inst.start ? today : inst.start, 60));
  const st = status(inst, today);
  const points = [{ date: inst.start, capital: inst.capital, interest: 0, estimate: inst.start > today }];
  let interest = 0, capital = inst.capital, todayAdded = false;
  for (const e of sch.events) {
    if (!todayAdded && e.date > today && today > inst.start) { points.push({ date: today, capital: st.capitalNow, interest: interest + st.accruedNet - st.accruedStamp, estimate: false, today: true }); todayAdded = true; }
    interest += e.fresh || 0;
    if (e.kind === 'capitalized') capital += e.amount;
    if (e.termInterest) capital = sch.periods.find(p => p.term === e.term)?.capital ?? capital;
    // il rimborso finale torna sul conto: nel grafico il capitale resta visibile fino alla scadenza finale
    if (e.kind !== 'renewal') points.push({ date: e.date, capital, interest, estimate: e.date > today });
  }
  if (!todayAdded && today > inst.start) points.push({ date: today, capital: st.capitalNow, interest, estimate: false, today: true });
  const merged = [];
  for (const p of points) { const last = merged.at(-1); if (last && last.date === p.date && !p.today) Object.assign(last, p); else merged.push(p); }
  if (merged.length <= maxPoints) return merged;
  const step = Math.ceil(merged.length / maxPoints);
  return merged.filter((p, i) => i % step === 0 || p.today || i === merged.length - 1);
}
