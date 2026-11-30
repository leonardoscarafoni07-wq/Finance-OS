import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseReceipt, guessCategory, productKey } from '../src/receipt-parser.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const clean = `SUPERMERCATO ROSSI S.R.L.
VIA ROMA 10 - 20100 MILANO
P.IVA 01234567890
DOCUMENTO COMMERCIALE
di vendita o prestazione
DESCRIZIONE IVA Prezzo(€)
LATTE INTERO 1L 4% 1,29
PANE COMUNE 4% 2,10
2 x 0,89
BISCOTTI FROLLINI 10% 1,78
SCONTO -0,30
DETERSIVO PIATTI 22% 2,49
0,512 kg x 2,99 €/kg
MELE GOLDEN 4% 1,53
TOTALE COMPLESSIVO 8,89
di cui IVA 0,73
PAGAMENTO ELETTRONICO 8,89
30-11-2026 18:42`;

test('scontrino leggibile: negozio, data, totale, righe, quantità, peso e sconti', () => {
  const r = parseReceipt(clean);
  assert.equal(r.merchant, 'Supermercato Rossi S.r.l.');
  assert.equal(r.date, '2026-11-30');
  assert.equal(r.total, 8.89);
  assert.deepEqual(r.items.map(i => i.name), ['Latte Intero 1l', 'Pane Comune', 'Biscotti Frollini', 'Detersivo Piatti', 'Mele Golden']);
  const b = r.items[2]; assert.equal(b.qty, 2); assert.equal(b.unit, 0.89); assert.equal(b.discount, 0.3);
  assert.equal(r.items[4].qty, 0.512);
  assert.ok(r.matches, 'la somma degli articoli corrisponde al totale');
  assert.ok(!r.items.some(i => /TOTALE|IVA|PAGAMENTO/i.test(i.name)));
});

test('testo OCR reale con errori: prezzo illeggibile e cifra sbagliata ricostruiti dal totale', () => {
  const ocr = `SUPERMERCATO ROSSI S.R.L.
DESCRIZIONE        IVA Prezzo(€)
LATTE INTERO 1L     4%       1, 29
PANE COMUNE         4%       2 A0
2 X 0,89
BISCOTTI FROLLINI 10%       1, 78
SCONTO                      -0, 30
DETERSIVO PIATTI   22%       2,49
0,512 kg x 2,99 €/kg
MELE GOLDEN         4%       1,63
YOGURT BIANCO       4%       0, 99
TOTALE COMPLESSIVO           9, 88`;
  const r = parseReceipt(ocr);
  const pane = r.items.find(i => i.name === 'Pane Comune'), mele = r.items.find(i => i.name === 'Mele Golden');
  assert.equal(mele.price, 1.53); assert.ok(mele.fixed, 'cifra corretta da quantità × prezzo unitario stampati');
  assert.equal(pane.price, null, 'prezzo illeggibile: non viene inventato');
  assert.ok(r.warnings.some(w => /Pane Comune.*2,10/.test(w)), 'la differenza dal totale è solo suggerita');
  assert.ok(!r.matches);
});

test('categorie e chiavi prodotto', () => {
  assert.equal(guessCategory('Mozzarella di bufala'), 'Latte, uova e formaggi');
  assert.equal(guessCategory('Detersivo lavatrice'), 'Casa e pulizia');
  assert.equal(guessCategory('Qualcosa di strano'), 'Altro');
  assert.equal(productKey('Latte Intero 1L'), productKey('LATTE INTERO 1 L'.replace(' 1 L', ' 1L')));
});

test('pubblicazione: nomi, cartelle e chiavi di archiviazione invariati, nuovi file in cache offline', () => {
  for (const f of ['index.html', 'app.html', 'sw.js', 'manifest.webmanifest', 'src/app.js', 'src/store.js', 'src/cloud-config.js']) assert.ok(fs.existsSync(new URL('../' + f, import.meta.url)), f);
  assert.match(read('src/store.js'), /fos\.profiles/);
  const sw = read('sw.js');
  for (const f of ['./src/fixed-income.js', './src/receipts.js?v=2', './src/attachments.js?v=2', './src/receipt-ledger.js', './src/assistant.js', './src/image-tools.js', './src/heic-worker.js', './fixed-income.css?v=1', './receipts.css?v=2']) assert.ok(sw.includes(`'${f}'`), f);
  const html = read('app.html');
  assert.ok(sw.includes(`'./${html.match(/src="(src\/app\.js\?v=\d+)"/)[1]}'`), 'versione di app.js in cache');
  assert.match(html, /worker-src 'self'/);
  assert.match(html, /img-src 'self' data: blob:/);
  for (const f of ['vendor/libheif/libheif-bundle.js', 'vendor/tesseract/tesseract.esm.min.js', 'vendor/tesseract/worker.min.js', 'vendor/tesseract/tesseract-core-simd-lstm.wasm.js', 'vendor/tesseract/tesseract-core-lstm.wasm.js', 'vendor/tesseract/lang/ita.traineddata']) assert.ok(fs.existsSync(new URL('../' + f, import.meta.url)), f);
});

test('gli specificatori dei moduli modificati sono coerenti in tutto il progetto', () => {
  const src = fs.readdirSync(new URL('../src/', import.meta.url)).filter(f => f.endsWith('.js')).map(f => read('src/' + f)).join('\n');
  for (const mod of ['wealth-ui.js', 'pro.js', 'cloud.js', 'investment-ui.js', 'attachments.js', 'receipt-parser.js', 'receipts.js']) {
    const specs = new Set([...src.matchAll(new RegExp(`from '\\./${mod.replace('.', '\\.')}(\\?v=\\d+)?'`, 'g'))].map(m => m[0]));
    assert.ok(specs.size <= 1, mod + ': ' + [...specs].join(' / '));
  }
});

test('testo illeggibile: nessun dato inventato', () => {
  const r = parseReceipt('~~ ,, .. ## \n ||| ');
  assert.equal(r.total, null); assert.equal(r.items.length, 0); assert.equal(r.merchant, ''); assert.equal(r.date, '');
  assert.ok(r.warnings.length > 0);
});
test('ora, metodo di pagamento e sconto sul totale', () => {
  const r = parseReceipt('COOP ALLEANZA 3.0\nLATTE 4% 1,29\nPANE 4% 2,10\nSUBTOTALE 3,39\nSCONTO SOCIO -0,39\nTOTALE COMPLESSIVO 3,00\nPAGAMENTO CONTANTE 5,00\nRESTO 2,00\n30/11/2026 18:42');
  assert.equal(r.time, '18:42'); assert.equal(r.payment, 'Contanti'); assert.equal(r.total, 3); assert.equal(r.discount, 0.39); assert.ok(r.matches);
});

test('riga quantità letta male dall’OCR (“2 Xx 0,89”) non diventa un articolo', () => {
  const r = parseReceipt('ESSELUNGA S.P.A.\nLATTE INTERO 1L 4% 1,29\n2 Xx 0,89\nBISCOTTI FROLLINI 10% 1,78\nTOTALE COMPLESSIVO 25,609\nIMPORTO PAGATO 25,00\n30-11-2026 18:42');
  assert.deepEqual(r.items.map(i => i.name), ['Latte Intero 1l', 'Biscotti Frollini']);
  assert.equal(r.items[1].qty, 2);
  assert.equal(r.total, 25, 'totale illeggibile (25,609): si usa l’importo pagato');
});
