import test from 'node:test';
import assert from 'node:assert/strict';
import * as fi from '../src/fixed-income.js';

const E = n => Math.round(n * 10000); // euro → unità interne
const bfpInput = {
  kind: 'bfp', name: 'Buono 6 mesi', issuer: 'Poste Italiane', capital: '13.800', start: '2026-08-05', maturity: '2027-02-05',
  rate: '1,75', taxRate: '12,5', interest: 'compound', basis: 'months', frequency: 'maturity', renewal: 'capital', renewals: '39',
  early: 'capital', stampMode: 'none', account: 'c1'
};
const bfp = (extra = {}) => fi.createInstrument({ ...bfpInput, ...extra }, 'bfp1');

test('caso Poste: Buono 6 mesi 13.800 € all’1,75% lordo, tassazione 12,5%', () => {
  const sch = fi.schedule(bfp());
  const first = sch.periods[0];
  assert.equal(first.net, E(105.20), 'interessi netti a scadenza come indicati da Poste');
  assert.equal(first.capital + first.net, E(13905.20), 'valore netto a scadenza come indicato da Poste');
  assert.equal(first.gross - first.net, first.tax);
  assert.equal(sch.terms, 40, 'primo termine più 39 reinvestimenti');
  assert.equal(sch.end, '2046-08-05');
  const st = fi.status(bfp(), '2026-08-05');
  assert.equal(st.futureNet, E(105.20) * 40, 'proiezione a tasso invariato: 40 cedole da 105,20 €');
  assert.equal(st.renewalsLeft, 39);
  assert.equal(st.daysToMaturity, 184);
});

test('caso Poste al 30/11/2026: rateo teorico, riscattabile solo capitale', () => {
  const st = fi.status(bfp(), '2026-11-30');
  // 117 giorni su 184 del periodo: 120,2287 € lordi esatti × 117/184 × 0,875
  assert.equal(st.accruedNet, E(66.89));
  assert.equal(st.theoretical, E(13800 + 66.89));
  assert.equal(st.redeemable, E(13800), 'rimborso anticipato: solo il capitale');
  assert.equal(st.worth, E(13800), 'nel patrimonio entra il valore realmente riscattabile');
  assert.equal(st.maturityValue, E(13905.20));
  assert.equal(st.daysToMaturity, 67);
  assert.equal(st.pendingAmount, 0);
  assert.equal(st.earnedNet, E(66.89));
});

test('a scadenza gli interessi diventano disponibili e il capitale si rinnova', () => {
  const st = fi.status(bfp(), '2027-02-05');
  assert.equal(st.pendingAmount, E(105.20));
  assert.deepEqual(st.pending.map(e => e.kind), ['interest']);
  assert.equal(st.capitalNow, E(13800));
  assert.equal(st.renewalsLeft, 38);
  assert.equal(st.termStart, '2027-02-05');
  assert.equal(st.termEnd, '2027-08-05');
  // dopo l'accredito sul conto gli interessi non sono più conteggiati nello strumento
  const credited = new Map([[st.pending[0].key, E(105.20)]]);
  const after = fi.status(bfp(), '2027-02-05', credited);
  assert.equal(after.pendingAmount, 0);
  assert.equal(after.receivedInterest, E(105.20));
  assert.equal(after.worth, E(13800));
});

test('valore ufficiale a scadenza: il primo termine coincide esattamente', () => {
  const inst = bfp({ officialNet: '13.905,30' });
  const sch = fi.schedule(inst);
  assert.equal(sch.periods[0].net, E(105.30));
  assert.equal(sch.periods[1].net, E(105.20), 'i rinnovi restano calcolati (stima)');
  assert.ok(sch.periods[0].official && !sch.periods[1].official);
});

test('variazione di tasso dal rinnovo: proiezione aggiornata solo dai periodi successivi', () => {
  const inst = bfp();
  fi.addRateChange(inst, '2027-02-05', '1,5', 'Nuove condizioni');
  const sch = fi.schedule(inst);
  assert.equal(sch.periods[0].rate, 1.75);
  assert.equal(sch.periods[1].rate, 1.5);
  assert.ok(sch.periods[1].net < sch.periods[0].net);
  assert.throws(() => fi.addRateChange(inst, '2026-08-01', '2'), /dopo la sottoscrizione/);
});

test('conto vincolato 12 mesi con bollo 0,20% e interesse semplice', () => {
  const inst = fi.createInstrument({ kind: 'vincolato', capital: '10000', start: '2026-01-10', maturity: '2027-01-10', rate: '3', taxRate: '26', interest: 'simple', basis: 'act365', frequency: 'maturity', renewal: 'none', early: 'none', stampMode: 'pct', stampValue: '0,2' }, 'v1');
  const [interest, capital] = fi.schedule(inst).events;
  assert.equal(interest.gross, E(300));
  assert.equal(interest.tax, E(78));
  assert.equal(interest.stamp, E(20));
  assert.equal(interest.amount, E(202));
  assert.equal(capital.kind, 'capital');
  assert.equal(capital.amount, E(10000));
  const mid = fi.status(inst, '2026-07-10');
  assert.equal(mid.redeemable, null, 'non svincolabile');
  assert.equal(mid.worth, E(10000), 'nel patrimonio resta il capitale vincolato');
  const end = fi.status(inst, '2027-01-10');
  assert.ok(end.closed);
  assert.equal(end.pendingAmount, E(10202));
});

test('composto trimestrale con reinvestimento di capitale e interessi: nessun interesse contato due volte', () => {
  const inst = fi.createInstrument({ kind: 'conto_deposito', capital: '10000', start: '2026-01-01', maturity: '2028-01-01', rate: '4', taxRate: '26', interest: 'compound', basis: 'act365', frequency: 'quarterly', renewal: 'all', renewals: '1', early: 'accrued' }, 'q1');
  const sch = fi.schedule(inst);
  const fresh = sch.events.reduce((n, e) => n + e.fresh, 0);
  const payout = sch.events.filter(fi.payable).reduce((n, e) => n + e.amount, 0);
  assert.equal(payout, inst.capital + fresh, 'rimborso finale = capitale + somma degli interessi netti');
  const st = fi.status(inst, '2027-06-15');
  assert.equal(st.finalCapital, payout);
  assert.equal(st.redeemable, st.capitalNow + st.accruedNet - st.accruedStamp);
  assert.equal(st.earnedNet + st.futureNet, fresh);
});

test('libretto senza scadenza: liquidazione annuale con bollo fisso', () => {
  const inst = fi.createInstrument({ kind: 'libretto', capital: '5000', start: '2025-01-01', maturity: '', rate: '1', taxRate: '26', interest: 'simple', basis: 'act365', frequency: 'annual', early: 'accrued', stampMode: 'fixed', stampValue: '34,20' }, 'l1');
  const st = fi.status(inst, '2026-11-30');
  assert.equal(st.termEnd, null);
  assert.equal(st.pending.length, 1);
  assert.equal(st.pending[0].amount, E(50 - 13 - 34.20));
});

test('accrediti automatici: un movimento per evento, mai duplicati', () => {
  const inst = bfp();
  const state = { accounts: [{ id: 'c1' }], transactions: [], extras: { fixedIncome: [inst] } };
  const due = fi.dueCredits(state, '2027-08-10');
  assert.equal(due.length, 2, 'due liquidazioni maturate');
  state.transactions.push(fi.creditTransaction(inst, due[0].e, 't1'));
  const again = fi.dueCredits(state, '2027-08-10');
  assert.equal(again.length, 1);
  assert.notEqual(again[0].e.key, due[0].e.key);
  const tx = fi.creditTransaction(inst, due[1].e, 't2');
  assert.equal(tx.kind, 'Income');
  assert.equal(tx.account, 'c1');
  // riconciliazione: importo realmente ricevuto diverso dal previsto
  tx.amount = E(105.10); state.transactions.push(tx);
  const st = fi.status(inst, '2027-08-10', fi.creditedMap(state.transactions, inst.id));
  assert.equal(st.pendingAmount, 0);
  assert.equal(st.receivedInterest, E(105.20) + E(105.10));
});

test('date: fine mese e mesi interi', () => {
  assert.equal(fi.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(fi.addMonths('2026-01-31', 2), '2026-03-31');
  assert.deepEqual(fi.monthsBetween('2026-08-05', '2027-02-05'), { months: 6, days: 0 });
  assert.equal(fi.yearFraction('2026-08-05', '2027-02-05', 'months'), 0.5);
});

test('validazione degli input', () => {
  assert.throws(() => fi.createInstrument({ ...bfpInput, maturity: '2026-08-01' }, 'x'), /scadenza/);
  assert.throws(() => fi.createInstrument({ ...bfpInput, capital: '0' }, 'x'), /maggiore di zero/);
  assert.throws(() => fi.createInstrument({ ...bfpInput, rate: 'abc' }, 'x'), /Tasso/);
  assert.throws(() => fi.createInstrument({ ...bfpInput, officialNet: '100' }, 'x'), /inferiore al capitale/);
  assert.equal(fi.createInstrument({ ...bfpInput, capital: '13.800,50' }, 'x').capital, E(13800.5));
});
