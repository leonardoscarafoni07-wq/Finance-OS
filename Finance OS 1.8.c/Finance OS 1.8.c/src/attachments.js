// Finance OS 1.9.c · Allegati cifrati (foto di scontrini, coupon, ricevute).
//
// - Le immagini NON stanno nel profilo (localStorage ha un limite di circa 5 MB e su iPhone si riempiva subito):
//   stanno in IndexedDB, cifrate con AES-GCM usando la stessa chiave del profilo, che non lascia mai il dispositivo.
// - Nel profilo resta solo un riferimento (id, tipo, dimensioni), quindi gli allegati seguono backup e sincronizzazione.
// - Account sincronizzati: ogni immagine cifrata viene caricata nella tabella public.attachments (RLS: ogni utente
//   vede solo le proprie righe). Su un altro dispositivo viene scaricata e decifrata alla prima apertura.
// - La modalità demo usa solo la memoria: le foto spariscono chiudendo la demo, come il resto dei dati demo.
const DB = 'finance-os-attachments', STORE = 'files', TOMB = 'deleted';
const b64 = a => { let s = ''; const u = new Uint8Array(a); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const safeId = x => typeof x === 'string' && /^[A-Za-z0-9_.-]{1,160}$/.test(x);
export const MIME = ['image/jpeg', 'image/png', 'image/webp'];

let dbPromise = null;
function db() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) return reject(Error('Questo browser non consente di salvare allegati (IndexedDB non disponibile). In Safari esci dalla navigazione privata.'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'k' }).createIndex('owner', 'owner');
      if (!d.objectStoreNames.contains(TOMB)) d.createObjectStore(TOMB, { keyPath: 'k' }).createIndex('owner', 'owner');
    };
    r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbPromise = null; }; resolve(d); };
    r.onerror = () => reject(Error('Archivio allegati non disponibile: ' + (r.error?.message || 'errore sconosciuto')));
    r.onblocked = () => reject(Error('Archivio allegati bloccato da un’altra scheda di Finance OS. Chiudila e riprova.'));
  }).catch(e => { dbPromise = null; throw e; });
  return dbPromise;
}
const tx = async (stores, mode, fn) => {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, mode); let out;
    Promise.resolve(fn(t)).then(v => { out = v; }, reject);
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error?.name === 'QuotaExceededError' ? Error('Spazio di archiviazione del browser esaurito. Elimina qualche foto o libera spazio sul dispositivo.') : Error('Salvataggio allegato non riuscito: ' + (t.error?.message || '')));
    t.onabort = () => reject(t.error?.name === 'QuotaExceededError' ? Error('Spazio di archiviazione del browser esaurito. Elimina qualche foto o libera spazio sul dispositivo.') : Error('Salvataggio allegato interrotto.'));
  });
};
const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

/* ---------- vault per sessione ---------- */
// ctx: { owner, key (CryptoKey AES-GCM), cloud: { request(path, opts) } | null, memory: bool }
export function vault(ctx) {
  const memory = ctx.memory ? (ctx.memoryStore ??= new Map()) : null;
  const urls = new Map();
  const k = id => `${ctx.owner}|${id}`;
  let remoteState = ctx.cloud ? 'unknown' : 'off'; // unknown | ok | missing | offline
  let remoteError = '';

  async function encrypt(blob) {
    if (memory) return { iv: null, data: blob };
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, ctx.key, await blob.arrayBuffer());
    return { iv, data };
  }
  async function decrypt(rec) {
    if (memory) return rec.data;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv }, ctx.key, rec.data);
    return new Blob([plain], { type: rec.mime });
  }
  async function readLocal(id) {
    if (memory) return memory.get(id) || null;
    return tx([STORE], 'readonly', t => req(t.objectStore(STORE).get(k(id))));
  }
  async function writeLocal(rec) {
    if (memory) { memory.set(rec.id, rec); return; }
    await tx([STORE], 'readwrite', t => { t.objectStore(STORE).put({ ...rec, k: k(rec.id), owner: ctx.owner }); });
  }

  /* --- rete --- */
  const remoteFail = e => {
    if (e?.status === 404 || /42P01|relation|schema cache|attachments/i.test(e?.message || '')) { remoteState = 'missing'; remoteError = 'Il server non ha ancora la tabella degli allegati: esegui lo script SQL di SUPABASE-SETUP.md (sezione 1.9.c).'; }
    else { remoteState = 'offline'; remoteError = e?.message || 'Connessione non disponibile.'; }
  };
  async function upload(rec) {
    if (!ctx.cloud || remoteState === 'missing') return false;
    try {
      await ctx.cloud.request('/rest/v1/attachments?on_conflict=user_id,id', { method: 'POST', body: { id: rec.id, iv: b64(rec.iv), data: b64(rec.data), mime: rec.mime, bytes: rec.bytes }, prefer: 'resolution=merge-duplicates,return=minimal', timeout: 60000 });
      remoteState = 'ok';
      if (!memory) await tx([STORE], 'readwrite', async t => { const s = t.objectStore(STORE); const cur = await req(s.get(k(rec.id))); if (cur) s.put({ ...cur, synced: true }); });
      return true;
    } catch (e) { remoteFail(e); return false; }
  }
  async function download(id) {
    if (!ctx.cloud || remoteState === 'missing') return null;
    try {
      const rows = await ctx.cloud.request(`/rest/v1/attachments?id=eq.${encodeURIComponent(id)}&select=id,iv,data,mime,bytes`, { timeout: 60000 });
      remoteState = 'ok';
      const r = rows?.[0]; if (!r) return null;
      if (!MIME.includes(r.mime)) return null;
      const rec = { id, iv: unb64(r.iv), data: unb64(r.data).buffer, mime: r.mime, bytes: r.bytes, created: Date.now(), synced: true };
      await writeLocal(rec);
      return rec;
    } catch (e) { remoteFail(e); return null; }
  }

  return {
    get remote() { return { state: remoteState, error: remoteError }; },
    // Salva un'immagine già ricompressa; restituisce i metadati da conservare nel profilo.
    async put(blob, meta = {}) {
      if (!MIME.includes(blob.type)) throw Error('Formato immagine non consentito.');
      if (blob.size > 4500000) throw Error('Immagine troppo grande anche dopo la compressione.');
      const id = crypto.randomUUID();
      const { iv, data } = await encrypt(blob);
      const rec = { id, iv, data, mime: blob.type, bytes: blob.size, created: Date.now(), synced: false };
      await writeLocal(rec);
      if (ctx.cloud) upload(rec); // in background: il profilo è già salvato in locale
      return { id, mime: blob.type, bytes: blob.size, w: meta.w || 0, h: meta.h || 0, name: String(meta.name || '').slice(0, 120), added: new Date().toISOString().slice(0, 10) };
    },
    async blob(id) {
      if (!safeId(id)) throw Error('Allegato non valido.');
      let rec = await readLocal(id);
      if (!rec) rec = await download(id);
      if (!rec) return null;
      try { return await decrypt(rec); } catch { throw Error('Impossibile decifrare l’allegato con la chiave di questo profilo.'); }
    },
    async url(id) {
      if (urls.has(id)) return urls.get(id);
      const b = await this.blob(id); if (!b) return null;
      const u = URL.createObjectURL(b); urls.set(id, u); return u;
    },
    async has(id) { return !!(await readLocal(id)); },
    async remove(id) {
      if (!safeId(id)) return;
      const u = urls.get(id); if (u) { URL.revokeObjectURL(u); urls.delete(id); }
      if (memory) { memory.delete(id); return; }
      await tx([STORE, TOMB], 'readwrite', t => { t.objectStore(STORE).delete(k(id)); if (ctx.cloud) t.objectStore(TOMB).put({ k: k(id), id, owner: ctx.owner }); });
      if (ctx.cloud) this.flush();
    },
    // Invia gli allegati non ancora sincronizzati e le eliminazioni in attesa.
    async flush() {
      if (!ctx.cloud || memory || remoteState === 'missing') return;
      const pending = await tx([STORE], 'readonly', t => req(t.objectStore(STORE).index('owner').getAll(ctx.owner)));
      for (const rec of pending.filter(r => !r.synced)) if (!(await upload(rec)) && remoteState !== 'ok') break;
      const tombs = await tx([TOMB], 'readonly', t => req(t.objectStore(TOMB).index('owner').getAll(ctx.owner)));
      for (const t of tombs) {
        try { await ctx.cloud.request(`/rest/v1/attachments?id=eq.${encodeURIComponent(t.id)}`, { method: 'DELETE', prefer: 'return=minimal' }); remoteState = 'ok'; await tx([TOMB], 'readwrite', x => { x.objectStore(TOMB).delete(t.k); }); }
        catch (e) { remoteFail(e); break; }
      }
    },
    // Elimina le copie locali non più citate dal profilo (es. foto rimossa su un altro dispositivo).
    async prune(referenced, olderThanMs = 10 * 60 * 1000) {
      if (memory) { for (const id of [...memory.keys()]) if (!referenced.has(id)) memory.delete(id); return 0; }
      const all = await tx([STORE], 'readonly', t => req(t.objectStore(STORE).index('owner').getAll(ctx.owner)));
      const stale = all.filter(r => !referenced.has(r.id) && Date.now() - (r.created || 0) > olderThanMs);
      if (stale.length) await tx([STORE], 'readwrite', t => { for (const r of stale) t.objectStore(STORE).delete(r.k); });
      return stale.length;
    },
    async pendingCount() {
      if (memory || !ctx.cloud) return 0;
      const all = await tx([STORE], 'readonly', t => req(t.objectStore(STORE).index('owner').getAll(ctx.owner)));
      return all.filter(r => !r.synced).length;
    },
    // Scarica in anticipo le foto dell'account mancanti su questo dispositivo (restano disponibili anche offline).
    async prefetch(ids) {
      if (memory || !ctx.cloud || remoteState === 'missing') return 0;
      let n = 0;
      for (const id of ids) { if (!safeId(id) || await readLocal(id)) continue; if (await download(id)) n++; else if (remoteState !== 'ok') break; }
      return n;
    },
    async usage() {
      if (memory) return [...memory.values()].reduce((n, r) => n + (r.bytes || 0), 0);
      const all = await tx([STORE], 'readonly', t => req(t.objectStore(STORE).index('owner').getAll(ctx.owner)));
      return all.reduce((n, r) => n + (r.data?.byteLength || 0), 0);
    },
    revokeAll() { for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); }
  };
}

// Chiede al browser di non cancellare i dati del sito quando lo spazio scarseggia (importante su iPhone).
export async function persist() {
  try { if (navigator.storage?.persisted && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* non supportato */ }
}
export function dataUrlToBlob(url) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url || '');
  if (!m) return null;
  return new Blob([unb64(m[2])], { type: m[1] });
}
