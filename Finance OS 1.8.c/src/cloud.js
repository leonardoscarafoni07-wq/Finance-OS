// Finance OS 1.2.c · account sincronizzato con cifratura lato dispositivo.
//
// Modello (come i gestori di password):
// - Dalla password dell'utente si ricavano DUE valori indipendenti con PBKDF2:
//   1) authSecret = PBKDF2(password, "finance-os/auth/v1:" + email) → è la sola cosa che il server riceve
//      come password dell'account. Dalla authSecret non si risale né alla password né alla chiave.
//   2) chiave AES-GCM = PBKDF2(password, salt casuale) → non lascia mai il dispositivo.
// - Il server (tabella public.vaults, protetta da RLS) conserva solo: salt, iv, testo cifrato, revisione.
// - Ogni scrittura è condizionata alla revisione letta (PATCH ... &revision=eq.N): se un altro dispositivo
//   ha scritto nel frattempo, nessuna riga viene aggiornata e l'utente sceglie quale versione tenere.
// - Una copia cifrata resta in locale (fos.profiles), così l'app funziona anche senza rete.
import { SUPABASE_URL, SUPABASE_KEY } from './cloud-config.js';
import * as store from './store.js';

const enc = new TextEncoder();
const b64 = a => { let s = ''; const u = new Uint8Array(a); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const base = () => (SUPABASE_URL || location.origin).replace(/\/+$/, '');

export const configured = () => typeof SUPABASE_KEY === 'string' && SUPABASE_KEY.length > 20;
export const normEmail = e => String(e || '').trim().toLowerCase();
const validEmail = e => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e) && e.length <= 254;
export const passwordRule = p => typeof p === 'string' && p.length >= 10 && p.length <= 1024 && /[a-z]/i.test(p) && /\d/.test(p);

let hooks = { onStatus() {}, onRemote() {}, onConflict: async () => 'mine', onSignedOut() {} };
export function setHooks(h) { hooks = { ...hooks, ...h }; }

class CloudError extends Error { constructor(msg, kind, status) { super(msg); this.kind = kind; this.status = status; } }
const offline = e => e instanceof CloudError ? e.kind === 'network' : true;

async function authSecret(password, email) {
  const material = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode('finance-os/auth/v1:' + email), iterations: 210000, hash: 'SHA-256' }, material, 256);
  return b64(bits);
}

async function call(path, { method = 'GET', body, token, prefer, timeout = 15000 } = {}) {
  if (!configured()) throw new CloudError('Account sincronizzati non ancora attivi: manca la chiave del progetto in src/cloud-config.js.', 'config');
  const headers = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  else if (SUPABASE_KEY.startsWith('eyJ')) headers.Authorization = 'Bearer ' + SUPABASE_KEY;
  if (prefer) headers.Prefer = prefer;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  let res;
  try { res = await fetch(base() + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }); }
  catch { throw new CloudError('Connessione non disponibile.', 'network'); }
  finally { clearTimeout(t); }
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const code = data?.error_code || data?.code || data?.error || '';
    const msg = data?.msg || data?.error_description || data?.message || '';
    throw new CloudError(translate(code, msg, res.status), res.status === 401 ? 'auth' : res.status >= 500 ? 'network' : 'http', res.status);
  }
  return data;
}

function translate(code, msg, status) {
  const m = (code + ' ' + msg).toLowerCase();
  if (m.includes('email_not_confirmed') || m.includes('not confirmed')) return 'Email non ancora confermata. Apri il link che ti abbiamo mandato, poi accedi.';
  if (m.includes('invalid_credentials') || m.includes('invalid login') || m.includes('invalid_grant')) return 'Email o password non corrette.';
  if (m.includes('user_already_exists') || m.includes('already registered')) return 'Esiste già un account con questa email. Accedi.';
  if (m.includes('over_email_send_rate_limit') || m.includes('rate limit') || status === 429) return 'Troppi tentativi ravvicinati. Riprova fra qualche minuto.';
  if (m.includes('signup_disabled') || m.includes('signups not allowed')) return 'Le nuove registrazioni sono disattivate per questo progetto.';
  if (m.includes('weak_password')) return 'Il progetto Supabase richiede password diverse: lascia i requisiti password predefiniti (vedi SUPABASE-SETUP.md).';
  if (m.includes('email_address_invalid') || m.includes('invalid email')) return 'Indirizzo email non valido.';
  if (status === 404 || m.includes('42p01') || m.includes('relation')) return 'Il database non è pronto: esegui lo script di SUPABASE-SETUP.md.';
  if (status >= 500) return 'Il servizio online non risponde. Riprova più tardi.';
  return 'Operazione online non riuscita' + (msg ? ': ' + msg : '.');
}

/* ---------- sessione di autenticazione (solo in memoria) ---------- */
async function signIn(email, secret) {
  const r = await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password: secret } });
  return { token: r.access_token, refresh: r.refresh_token, exp: Date.now() + (r.expires_in || 3600) * 1000 - 60000, uid: r.user?.id };
}
async function ensureToken(c) {
  if (c.token && Date.now() < c.exp) return c.token;
  if (c.refresh) {
    try { const r = await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: c.refresh } }); Object.assign(c, { token: r.access_token, refresh: r.refresh_token, exp: Date.now() + (r.expires_in || 3600) * 1000 - 60000 }); return c.token; }
    catch (e) { if (offline(e)) throw e; }
  }
  const s = await signIn(c.email, c.secret);
  if (c.uid && s.uid !== c.uid) throw new CloudError('Account online diverso da quello salvato su questo dispositivo.', 'http');
  Object.assign(c, s); c.offline = false; return c.token;
}
async function authed(c, path, opts = {}) {
  await ensureToken(c);
  try { return await call(path, { ...opts, token: c.token }); }
  catch (e) { if (e.kind !== 'auth') throw e; c.token = null; c.exp = 0; await ensureToken(c); return call(path, { ...opts, token: c.token }); }
}

/* ---------- copia locale cifrata ---------- */
function readLocal(email) { const p = store.profiles(); return Object.hasOwn(p, email) && p[email]?.cloud ? p[email] : null; }
function writeLocal(email, update) {
  const p = store.profiles();
  const cur = Object.hasOwn(p, email) ? p[email] : null;
  if (cur && !cur.cloud) throw new CloudError('Esiste già un profilo locale con questo nome.', 'http');
  Object.defineProperty(p, email, { value: { ...(cur || {}), ...update, cloud: { ...(cur?.cloud || {}), ...(update.cloud || {}) } }, enumerable: true, writable: true, configurable: true });
  localStorage.setItem('fos.profiles', JSON.stringify(p));
}
const toRow = payload => ({ iv: payload.iv, cipher: b64(Uint8Array.from(payload.cipher)) });
const fromRow = row => ({ iv: row.iv, cipher: Array.from(bytes(row.cipher)) });
const deviceName = () => { const ua = navigator.userAgent; return (/(iPhone|iPad|Android|Windows|Mac OS X|Linux)/.exec(ua)?.[1] || 'Browser').slice(0, 40); };

/* ---------- registrazione e accesso ---------- */
export async function register(emailRaw, password) {
  const email = normEmail(emailRaw);
  if (!validEmail(email)) throw new CloudError('Indirizzo email non valido.', 'http');
  if (!passwordRule(password)) throw new CloudError('Password di almeno 10 caratteri, con lettere e cifre.', 'http');
  const p = store.profiles(); if (Object.hasOwn(p, email) && !p[email].cloud) throw new CloudError('Esiste già un profilo locale con questo nome.', 'http');
  const secret = await authSecret(password, email);
  const redirect = location.origin + location.pathname;
  const r = await call('/auth/v1/signup?redirect_to=' + encodeURIComponent(redirect), { method: 'POST', body: { email, password: secret } });
  if (r && r.access_token) return { confirmed: true };
  if (r && Array.isArray(r.identities) && r.identities.length === 0) throw new CloudError('Esiste già un account con questa email. Accedi.', 'http');
  return { confirmed: false };
}

export async function login(emailRaw, password, initialData) {
  const email = normEmail(emailRaw);
  if (!validEmail(email) || typeof password !== 'string' || password.length > 1024) throw new CloudError('Email o password non corrette.', 'http');
  const p = store.profiles(); if (Object.hasOwn(p, email) && !p[email].cloud) throw new CloudError('Esiste già un profilo locale con questo nome.', 'http');
  const secret = await authSecret(password, email);
  const local = readLocal(email);
  let auth;
  try { auth = await signIn(email, secret); }
  catch (e) {
    if (!offline(e) || !local) throw e;
    // Senza rete: si apre la copia locale cifrata e si sincronizza appena torna la connessione.
    let k, data;
    try { k = await store.key(password, bytes(local.salt)); data = await store.open(local.data, k); }
    catch { throw new CloudError('Email o password non corrette.', 'http'); }
    const c = { email, secret, uid: local.cloud.uid, rev: local.cloud.rev || 0, pending: !!local.cloud.pending, salt: local.salt, offline: true, token: null, exp: 0, status: 'offline' };
    return finish({ id: email, k, data, revision: local.data.iv, cloud: c });
  }
  if (local && local.cloud.uid && local.cloud.uid !== auth.uid) throw new CloudError('Su questo dispositivo c’è la copia di un altro account con la stessa email. Esporta un backup e cancellala prima di continuare.', 'http');
  const c = { email, secret, ...auth, rev: 0, pending: false, salt: null, offline: false, status: 'syncing' };
  const rows = await authed(c, '/rest/v1/vaults?select=*');
  let row = rows?.[0];
  if (!row) {
    // Primo accesso: si crea la cassaforte online (dalla copia locale se esiste, altrimenti vuota).
    let k, data, salt;
    if (local) { salt = bytes(local.salt); k = await store.key(password, salt); data = await store.open(local.data, k); }
    else { salt = crypto.getRandomValues(new Uint8Array(16)); k = await store.key(password, salt); data = initialData; }
    const payload = await store.seal(data, k);
    row = (await authed(c, '/rest/v1/vaults', { method: 'POST', body: { salt: b64(salt), ...toRow(payload), revision: 1, device: deviceName() }, prefer: 'return=representation' }))[0];
    writeLocal(email, { name: email, salt: b64(salt), data: payload, cloud: { uid: c.uid, rev: row.revision, pending: false } });
    Object.assign(c, { rev: row.revision, salt: b64(salt), status: 'ok', last: Date.now() });
    return finish({ id: email, k, data, revision: payload.iv, cloud: c });
  }
  const k = await store.key(password, bytes(row.salt));
  c.salt = row.salt;
  // Modifiche fatte offline su questo dispositivo e mai inviate?
  if (local && local.cloud.pending && local.salt === row.salt) {
    const localData = await store.open(local.data, k).catch(() => null);
    if (localData) {
      if ((local.cloud.rev || 0) === row.revision) {
        Object.assign(c, { rev: row.revision, pending: true });
        const s = finish({ id: email, k, data: localData, revision: local.data.iv, cloud: c });
        schedulePush(s, 0); return s;
      }
      const choice = await hooks.onConflict({ when: 'login' });
      if (choice === 'mine') {
        Object.assign(c, { rev: row.revision, pending: true });
        const s = finish({ id: email, k, data: localData, revision: local.data.iv, cloud: c });
        schedulePush(s, 0); return s;
      }
    }
  }
  let data;
  try { data = await store.open(fromRow(row), k); }
  catch { throw new CloudError('Impossibile decifrare i dati online con questa password.', 'http'); }
  const payload = fromRow(row);
  writeLocal(email, { name: email, salt: row.salt, data: payload, cloud: { uid: c.uid, rev: row.revision, pending: false } });
  Object.assign(c, { rev: row.revision, status: 'ok', last: Date.now() });
  return finish({ id: email, k, data, revision: payload.iv, cloud: c });
}

function finish(session) { active = session; watch(); hooks.onStatus(session); return session; }

/* ---------- invio (push) ---------- */
let active = null, timer = null, chain = Promise.resolve();
export function isCloud(s) { return !!(s && s.cloud); }
// 1.9.c · richiesta autenticata per altre tabelle dell'utente (allegati cifrati). Errori con .status e .kind.
export function request(session, path, opts = {}) {
  if (!session?.cloud) return Promise.reject(new CloudError('Account non sincronizzato.', 'http'));
  return authed(session.cloud, path, opts);
}
export function afterLocalSave(session) {
  if (!session?.cloud) return;
  session.cloud.pending = true;
  writeLocal(session.id, { cloud: { pending: true, rev: session.cloud.rev } });
  schedulePush(session, 900);
}
function schedulePush(session, delay) { clearTimeout(timer); setStatus(session, session.cloud.offline && !navigator.onLine ? 'offline' : 'pending'); timer = setTimeout(() => { chain = chain.then(() => push(session)).catch(() => {}); }, delay); }
export function syncNow(session) { if (!session?.cloud) return Promise.resolve(); clearTimeout(timer); chain = chain.then(() => session.cloud.pending ? push(session) : pull(session)).catch(() => {}); return chain; }

function setStatus(session, status, error) { const c = session.cloud; if (c.status === status && c.error === error) return; c.status = status; c.error = error || ''; hooks.onStatus(session); }

async function push(session, force) {
  const c = session.cloud; if (session !== active || !c.pending) return;
  const local = readLocal(session.id); if (!local) return;
  setStatus(session, 'syncing');
  try {
    const next = c.rev + 1;
    const body = { ...toRow(local.data), revision: next, device: deviceName(), updated_at: new Date().toISOString() };
    const q = force ? `user_id=eq.${c.uid}` : `user_id=eq.${c.uid}&revision=eq.${c.rev}`;
    const rows = await authed(c, '/rest/v1/vaults?' + q, { method: 'PATCH', body, prefer: 'return=representation' });
    if (session !== active) return;
    if (Array.isArray(rows) && rows.length === 1) {
      const sent = readLocal(session.id);
      const stillSame = sent && sent.data.iv === local.data.iv;
      c.rev = rows[0].revision; c.pending = !stillSame; c.last = Date.now();
      writeLocal(session.id, { cloud: { rev: c.rev, pending: c.pending } });
      if (c.pending) return push(session);
      setStatus(session, 'ok'); return;
    }
    await resolveConflict(session);
  } catch (e) {
    if (session !== active) return;
    setStatus(session, offline(e) ? 'offline' : 'error', offline(e) ? '' : e.message);
  }
}

/* ---------- ricezione (pull) e conflitti ---------- */
async function fetchRow(c) { return (await authed(c, '/rest/v1/vaults?select=*'))?.[0] || null; }

async function pull(session) {
  const c = session.cloud; if (session !== active) return;
  setStatus(session, 'syncing');
  try {
    const row = await fetchRow(c);
    if (session !== active) return;
    if (!row) { setStatus(session, 'error', 'I dati online non ci sono più. Esci e accedi di nuovo.'); return; }
    if (row.revision > c.rev) {
      if (c.pending) { await resolveConflict(session, row); return; }
      await applyRemote(session, row);
    }
    c.last = Date.now(); setStatus(session, c.pending ? 'pending' : 'ok');
    if (c.pending) return push(session);
  } catch (e) { if (session === active) setStatus(session, offline(e) ? 'offline' : 'error', offline(e) ? '' : e.message); }
}

async function applyRemote(session, row) {
  if (row.salt !== session.cloud.salt) throw new CloudError('La password è stata cambiata su un altro dispositivo. Esci e accedi di nuovo.', 'http');
  const payload = fromRow(row);
  const data = await store.open(payload, session.k);
  await hooks.onRemote(session, () => {
    writeLocal(session.id, { data: payload, cloud: { rev: row.revision, pending: false } });
    session.data = data; session.revision = payload.iv;
    session.cloud.rev = row.revision; session.cloud.pending = false;
  });
}

async function resolveConflict(session, known) {
  const c = session.cloud;
  const row = known || await fetchRow(c);
  if (!row || session !== active) return;
  setStatus(session, 'conflict');
  const choice = await hooks.onConflict({ when: 'sync', device: row.device, at: row.updated_at });
  if (session !== active) return;
  if (choice === 'mine') { c.rev = row.revision; c.pending = true; writeLocal(session.id, { cloud: { rev: c.rev, pending: true } }); return push(session); }
  await applyRemote(session, row);
  c.last = Date.now(); setStatus(session, 'ok');
}

/* ---------- osservatori: rete, ritorno sulla scheda, controllo periodico ---------- */
let watching = false, poll = null;
function watch() {
  if (watching) return; watching = true;
  addEventListener('online', () => { if (active) syncNow(active); });
  addEventListener('offline', () => { if (active) setStatus(active, 'offline'); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && active) syncNow(active); });
  poll = setInterval(() => { if (active && !document.hidden && navigator.onLine) syncNow(active); }, 45000);
}

export async function signOut(session) {
  if (!session?.cloud) return;
  const c = session.cloud;
  if (c.pending) { clearTimeout(timer); await push(session).catch(() => {}); }
  if (active === session) active = null;
  clearTimeout(timer);
  if (c.token) call('/auth/v1/logout', { method: 'POST', token: c.token }).catch(() => {});
  c.token = null; c.refresh = null; c.secret = null;
}

export async function deleteAccount(session) {
  const c = session.cloud;
  await authed(c, '/rest/v1/rpc/delete_my_account', { method: 'POST', body: {} });
  if (active === session) active = null;
  clearTimeout(timer);
  const p = store.profiles(); delete p[session.id]; localStorage.setItem('fos.profiles', JSON.stringify(p));
}

export function statusLabel(session) {
  const c = session.cloud; if (!c) return '';
  const when = c.last ? new Date(c.last).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : '';
  return ({ ok: 'Sincronizzato' + (when ? ' alle ' + when : ''), syncing: 'Sincronizzazione…', pending: 'Modifiche da inviare', offline: 'Senza rete: salvato su questo dispositivo', conflict: 'Due versioni diverse: scegli quale tenere', error: c.error || 'Sincronizzazione non riuscita' })[c.status] || '';
}
