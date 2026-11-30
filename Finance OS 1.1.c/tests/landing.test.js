import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { money } from '../src/domain.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('le cinque condizioni del hero statico coincidono fra CSS e JS', () => {
  const js = read('landing.js'), css = read('landing.css');
  const block = js.match(/const GATES = \[([\s\S]*?)\];/)[1];
  const gates = [...block.matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.equal(gates.length, 5);
  const media = css.match(/@media ([^{]+)\{\s*\.hero\{height:auto\}/)[1];
  assert.deepEqual(media.split(',').map(s => s.trim()), gates);
});

test('le CTA della home portano alle tre entrate dell\'app', () => {
  const html = read('index.html');
  for (const go of ['demo', 'nuovo', 'accedi']) assert.ok(html.includes(`app.html?go=${go}`), go);
  const app = read('src/app.js');
  for (const go of ['demo', 'nuovo', 'accedi']) assert.ok(app.includes(`go==='${go}'`), go);
});

test('testi della home: niente trattini lunghi e niente parole stock', () => {
  const html = read('index.html');
  assert.ok(!html.includes('—'));
  assert.ok(!/leverage|seamless|empower|unlock|robust|actionable|data-driven|solutions/i.test(html));
});

test('il service worker mette in cache solo file esistenti', () => {
  const sw = read('sw.js');
  const files = JSON.parse(sw.match(/const FILES=(\[[^\]]+\])/)[1].replace(/'/g, '"'));
  for (const f of files) {
    const path = f.split('?')[0].replace(/^\.\//, '') || 'index.html';
    assert.ok(fs.existsSync(new URL('../' + path, import.meta.url)), path);
  }
});

test('gli importi usano sempre il separatore delle migliaia', () => {
  assert.equal(money(23500000), '2.350,00 €');
  assert.equal(money(4000), '0,40 €');
});
