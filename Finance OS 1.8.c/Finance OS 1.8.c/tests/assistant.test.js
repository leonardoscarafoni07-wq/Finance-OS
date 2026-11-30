import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, period } from '../src/assistant.js';

const E = n => Math.round(n * 10000);
const s = {
  accounts: [{ id: 'c1', name: 'Conto corrente', opening: E(1000), date: '2026-01-01', type: 'Checking' }],
  transactions: [
    { id: 't1', account: 'c1', amount: -E(25), date: '2026-11-30', description: 'Esselunga', category: 'Alimentari', kind: 'Expense', status: 'Confirmed', receiptId: 'r1' },
    { id: 't2', account: 'c1', amount: -E(18), date: '2026-10-12', description: 'Coop', category: 'Alimentari', kind: 'Expense', status: 'Confirmed', receiptId: 'r2' }
  ],
  budgets: [{ id: 'b1', category: 'Alimentari', amount: E(300) }],
  extras: { receipts: [
    { id: 'r1', kind: 'receipt', date: '2026-11-30', time: '18:42', merchant: 'Esselunga S.p.a.', total: E(25), tx: 't1', items: [{ name: 'Latte Intero 1l', qty: 1, price: E(1.29), discount: 0, category: 'Latte, uova e formaggi' }, { name: 'Biscotti', qty: 2, price: E(1.78), discount: E(0.3), category: 'Pane, pasta e dispensa' }] },
    { id: 'r2', kind: 'receipt', date: '2026-10-12', merchant: 'Coop', total: E(18), tx: 't2', items: [{ name: 'Latte intero 1L', qty: 1, price: E(1.19), discount: 0, category: 'Latte, uova e formaggi' }] }
  ] }
};
const today = '2026-11-30';

test('periodi in italiano', () => {
  assert.deepEqual(period('quanto ho speso questo mese', today), { from: '2026-11-01', to: '2026-11-30', label: 'questo mese' });
  assert.equal(period('il mese scorso', today).from, '2026-10-01');
  assert.equal(period('a ottobre', today).to, '2026-10-31');
  assert.equal(period('ciao', today), null);
});
test('domande su esercenti, prezzi, sconti e saldo usano solo i dati registrati', () => {
  assert.match(answer('Quanto ho speso da Esselunga questo mese?', s, today).text, /1 scontrino per 25,00/);
  const price = answer('prezzo del latte', s, today).text;
  assert.match(price, /ultimo prezzo 1,29/); assert.match(price, /Minimo 1,19\s€ \(Coop\)/); assert.match(price, /aumentato/);
  assert.match(answer('sconti ottenuti quest anno', s, today).text, /0,30/);
  assert.match(answer('saldo', s, today).text, /957,00/);
  assert.match(answer('spese per alimentari il mese scorso', s, today).text, /18,00/);
  assert.match(answer('quanto ho speso da Carrefour?', s, today).text, /Non ho capito|Non trovo/);
  assert.match(answer('prezzo del caviale', s, today).text, /Non ho capito|Non trovo/);
});
