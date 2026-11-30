import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/receipt-ledger.js';
import * as d from '../src/domain.js';

const E = n => Math.round(n * 10000);
let n = 0; const uid = () => 'id' + (++n);
const state = () => ({ accounts: [{ id: 'c1', name: 'Conto', opening: E(1000), date: '2026-01-01', type: 'Checking' }], transactions: [], budgets: [{ id: 'b1', category: 'Alimentari', amount: E(300) }], extras: {} });
const row = (x = {}) => ({ id: uid(), kind: 'receipt', date: '2026-11-30', merchant: 'Supermercato Rossi', total: E(25), items: [], images: [], ...x });
const cats = ['Stipendio', 'Alimentari', 'Casa', 'Trasporti', 'Salute', 'Svago', 'Shopping', 'Istruzione', 'Utenze', 'Altro'];

test('scontrino da 25 €: il saldo scende di esattamente 25 € e il budget lo conta una volta', () => {
  const s = state(); const before = d.balance(s, s.accounts[0], '2026-12-31');
  L.addReceipt(s, row(), { link: 'new', account: 'c1', category: 'Alimentari', uid });
  assert.equal(before - d.balance(s, s.accounts[0], '2026-12-31'), E(25));
  assert.equal(s.transactions.length, 1);
  assert.equal(s.transactions[0].receiptId, s.extras.receipts[0].id);
  assert.equal(s.extras.receipts[0].tx, s.transactions[0].id);
  assert.equal(d.budgetSpent(s, s.budgets[0], '2026-11'), E(25));
  assert.equal(d.flows(s, '2026-11-01', '2026-11-30').out, E(25));
});

test('sconti già compresi nel totale: non vengono sottratti due volte', () => {
  const s = state();
  L.addReceipt(s, row({ total: E(25), items: [{ name: 'A', price: E(20), discount: E(2) }, { name: 'B', price: E(7), discount: 0 }] }), { link: 'new', account: 'c1', category: 'Alimentari', uid });
  assert.equal(s.transactions[0].amount, -E(25));
  // senza totale stampato si usa la somma degli articoli al netto degli sconti
  const t = state();
  L.addReceipt(t, row({ total: null, items: [{ name: 'A', price: E(20), discount: E(2) }, { name: 'B', price: E(7), discount: 0 }] }), { link: 'new', account: 'c1', category: 'Alimentari', uid });
  assert.equal(t.transactions[0].amount, -E(25));
});

test('doppi addebiti: stesso scontrino e movimento già registrato vengono intercettati', () => {
  const s = state();
  L.addReceipt(s, row(), { link: 'new', account: 'c1', category: 'Alimentari', uid });
  assert.throws(() => L.addReceipt(s, row(), { link: 'new', account: 'c1', category: 'Alimentari', uid }), e => e.code === 'DUP_RECEIPT');
  assert.equal(s.transactions.length, 1);
  const t = state();
  t.transactions.push({ id: 'manual', account: 'c1', amount: -E(25), date: '2026-11-29', description: 'Spesa', category: 'Alimentari', kind: 'Expense', status: 'Confirmed' });
  assert.throws(() => L.addReceipt(t, row(), { link: 'new', account: 'c1', category: 'Alimentari', uid }), e => e.code === 'DUP_TX' && e.tx === 'manual');
  L.addReceipt(t, row(), { link: 'existing', tx: 'manual', uid });
  assert.equal(t.transactions.length, 1, 'collegato al movimento esistente, nessuna nuova uscita');
  assert.equal(t.transactions[0].receiptId, t.extras.receipts[0].id);
  assert.throws(() => L.addReceipt(t, row({ merchant: 'Altro negozio' }), { link: 'existing', tx: 'manual', uid }), e => e.code === 'TX_LINKED');
});

test('modifica: il movimento segue totale, data ed esercente', () => {
  const s = state();
  const r = L.addReceipt(s, row(), { link: 'new', account: 'c1', category: 'Alimentari', uid });
  L.updateReceipt(s, r.id, { total: E(31.5), date: '2026-11-28', merchant: 'Coop' }, { category: 'Casa' });
  const tx = s.transactions[0];
  assert.equal(tx.amount, -E(31.5)); assert.equal(tx.date, '2026-11-28'); assert.equal(tx.description, 'Coop'); assert.equal(tx.category, 'Casa');
  assert.throws(() => L.updateReceipt(s, r.id, { total: null }), e => e.code === 'TOTAL');
});

test('eliminazione: con il movimento oppure solo scollegando', () => {
  const s = state();
  const r = L.addReceipt(s, row(), { link: 'new', account: 'c1', category: 'Alimentari', uid });
  L.deleteReceipt(s, r.id, { deleteMovement: true });
  assert.equal(s.transactions.length, 0); assert.equal(s.extras.receipts.length, 0);
  const t = state();
  const r2 = L.addReceipt(t, row(), { link: 'new', account: 'c1', category: 'Alimentari', uid });
  L.deleteReceipt(t, r2.id, { deleteMovement: false });
  assert.equal(t.transactions.length, 1); assert.equal(t.transactions[0].receiptId, undefined);
});

test('scontrini senza movimento (versione precedente): registrazione dell’uscita successiva', () => {
  const s = state();
  const r = L.addReceipt(s, row(), { link: 'none', uid });
  assert.equal(s.transactions.length, 0);
  L.addMovement(s, r.id, { link: 'new', account: 'c1', category: 'Alimentari', uid });
  assert.equal(s.transactions.length, 1); assert.equal(s.extras.receipts.length, 1); assert.equal(s.extras.receipts[0].tx, s.transactions[0].id);
  assert.throws(() => L.addMovement(s, r.id, { link: 'new', account: 'c1', uid }), e => e.code === 'LINKED');
});

test('collegamenti coerenti se il movimento viene eliminato da Movimenti', () => {
  const s = state();
  const r = L.addReceipt(s, row(), { link: 'new', account: 'c1', category: 'Alimentari', uid });
  s.transactions = [];
  L.normalizeLinks(s);
  assert.equal(s.extras.receipts[0].tx, '');
});

test('categoria suggerita', () => {
  assert.equal(L.suggestCategory({ merchant: 'ESSELUNGA SPA' }, cats), 'Alimentari');
  assert.equal(L.suggestCategory({ merchant: 'Farmacia Centrale' }, cats), 'Salute');
  assert.equal(L.suggestCategory({ merchant: 'Ditta X', items: [{ category: 'Casa e pulizia', price: E(10) }] }, cats), 'Casa');
});
