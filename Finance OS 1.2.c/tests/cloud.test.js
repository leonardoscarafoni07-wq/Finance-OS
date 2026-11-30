import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('la CSP consente solo il progetto Supabase configurato', () => {
  const url = read('src/cloud-config.js').match(/SUPABASE_URL = '([^']+)'/)[1];
  const csp = read('index.html').match(/connect-src ([^;]+);/)[1];
  assert.ok(csp.split(' ').includes(url));
});

test('nel sito non finisce mai una chiave segreta', () => {
  const cfg = read('src/cloud-config.js');
  assert.ok(!/sb_secret_|service_role/.test(cfg.replace(/\/\/.*$/gm, '')));
});

test('il server riceve una password derivata, non quella vera', () => {
  const src = read('src/cloud.js');
  assert.ok(src.includes("'finance-os/auth/v1:' + email"));
  assert.ok(/password: secret/.test(src));
  assert.ok(!/password: password/.test(src));
});

test('le scritture online sono condizionate alla revisione', () => {
  assert.ok(read('src/cloud.js').includes('&revision=eq.${c.rev}'));
});

test('un profilo sincronizzato non si apre come profilo locale', async () => {
  globalThis.localStorage = { d: {}, getItem(k) { return this.d[k] ?? null; }, setItem(k, v) { this.d[k] = String(v); } };
  localStorage.setItem('fos.profiles', JSON.stringify({ 'a@b.it': { name: 'a@b.it', salt: 'AAAAAAAAAAAAAAAAAAAAAA==', data: { iv: 'x', cipher: [] }, cloud: { uid: 'u' } } }));
  const store = await import('../src/store.js');
  await assert.rejects(store.login('a@b.it', 'qualcosa123'), /account sincronizzato/);
});
