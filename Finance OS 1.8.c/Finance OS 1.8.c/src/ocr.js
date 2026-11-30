// Finance OS 1.10.c · Lettura degli scontrini sul dispositivo (Tesseract, italiano). Nessun servizio esterno:
// motore e dizionario sono in vendor/tesseract e vengono scaricati solo al primo uso (circa 7 MB).
//
// Le foto reali di scontrini (carta termica, ombre, sfondo del tavolo, foto storta) vengono preparate così:
// 1. ritaglio automatico della striscia di carta chiara;
// 2. scala di grigi e ingrandimento perché i caratteri abbiano un'altezza leggibile;
// 3. binarizzazione adattiva (soglia locale, resiste a ombre e riflessi).
// Il testo viene letto in più modi e si tiene la lettura migliore, cioè quella che trova il totale e le righe
// d'acquisto che lo compongono. Se nessuna lettura è affidabile lo diciamo: nessun dato viene inventato.
let workerPromise = null;
const base = new URL('../vendor/tesseract/', import.meta.url).href;

async function getWorker(progress) {
  if (!workerPromise) workerPromise = (async () => {
    let T;
    try { T = await import('../vendor/tesseract/tesseract.esm.min.js'); }
    catch { throw Error('il motore di lettura non è presente sul sito (cartella vendor/tesseract). Carica la cartella vendor completa.'); }
    const createWorker = T.createWorker || T.default?.createWorker;
    return createWorker('ita', 1, { workerPath: base + 'worker.min.js', corePath: base, langPath: base + 'lang', gzip: false, workerBlobURL: false, cacheMethod: 'write', logger: m => progress?.(m) });
  })().catch(e => { workerPromise = null; throw e; });
  return workerPromise;
}

const loadImage = url => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(Error('immagine non leggibile')); i.src = url; });

// Restituisce due canvas: grigio con contrasto e binarizzato. Entrambi ritagliati sulla carta.
async function prepareVariants(blob) {
  const url = URL.createObjectURL(blob);
  let img;
  try { img = await loadImage(url); } finally { URL.revokeObjectURL(url); }
  const W = img.naturalWidth, H = img.naturalHeight;
  // 1. ritaglio: soglia di Otsu su una copia piccola, poi proiezioni di righe e colonne chiare
  const sw = Math.min(400, W), sh = Math.max(1, Math.round(H * sw / W));
  const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh;
  const sg = sc.getContext('2d', { willReadFrequently: true }); sg.drawImage(img, 0, 0, sw, sh);
  const sp = sg.getImageData(0, 0, sw, sh).data, gray = new Uint8Array(sw * sh), hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < sp.length; i += 4, j++) { const y = (sp[i] * 299 + sp[i + 1] * 587 + sp[i + 2] * 114) / 1000 | 0; gray[j] = y; hist[y]++; }
  let sum = 0, total = sw * sh; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = total - wB; if (!wF) break; sumB += t * hist[t]; const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; thr = t; } }
  const rows = new Float32Array(sh), cols = new Float32Array(sw);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (gray[y * sw + x] > thr) { rows[y]++; cols[x]++; }
  const span = (arr, len, min) => { let a = 0, b = arr.length - 1; while (a < b && arr[a] < min * len) a++; while (b > a && arr[b] < min * len) b--; return [a, b]; };
  let [x0, x1] = span(cols, sh, 0.35), [y0, y1] = span(rows, sw, 0.2);
  // se il ritaglio è troppo piccolo (foto già ritagliata o screenshot) si usa l'immagine intera
  if ((x1 - x0) < sw * 0.25 || (y1 - y0) < sh * 0.25) { x0 = 0; x1 = sw - 1; y0 = 0; y1 = sh - 1; }
  const k = W / sw, pad = 0.015;
  const cx = Math.max(0, Math.floor((x0 - sw * pad) * k)), cy = Math.max(0, Math.floor((y0 - sh * pad) * k));
  const cw = Math.min(W - cx, Math.ceil((x1 - x0 + 2 * sw * pad) * k)), chh = Math.min(H - cy, Math.ceil((y1 - y0 + 2 * sh * pad) * k));
  // 2. ingrandimento: la carta deve essere larga circa 1600 px (caratteri di 25-35 px)
  const scale = Math.max(0.6, Math.min(2.5, 1600 / cw)), ow = Math.round(cw * scale), oh = Math.min(9000, Math.round(chh * scale));
  const c = document.createElement('canvas'); c.width = ow; c.height = oh;
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
  g.drawImage(img, cx, cy, cw, chh, 0, 0, ow, oh);
  const d = g.getImageData(0, 0, ow, oh), p = d.data, n = ow * oh, lum = new Uint8ClampedArray(n);
  const h2 = new Uint32Array(256);
  for (let i = 0, j = 0; i < p.length; i += 4, j++) { const y = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000; lum[j] = y; h2[lum[j]]++; }
  let acc = 0, lo = 0, hi = 255; for (let i = 0; i < 256; i++) { acc += h2[i]; if (acc > n * 0.01) { lo = i; break; } } acc = 0; for (let i = 255; i >= 0; i--) { acc += h2[i]; if (acc > n * 0.01) { hi = i; break; } }
  const rng = Math.max(1, hi - lo);
  for (let j = 0; j < n; j++) lum[j] = (lum[j] - lo) * 255 / rng;
  const grayCanvas = document.createElement('canvas'); grayCanvas.width = ow; grayCanvas.height = oh;
  { const gd = new ImageData(ow, oh); for (let j = 0, i = 0; j < n; j++, i += 4) { gd.data[i] = gd.data[i + 1] = gd.data[i + 2] = lum[j]; gd.data[i + 3] = 255; } grayCanvas.getContext('2d').putImageData(gd, 0, 0); }
  // 3. soglia locale (Bradley) con immagine integrale: finestra di circa 1/16 della larghezza
  const integ = new Float64Array((ow + 1) * (oh + 1));
  for (let y = 1; y <= oh; y++) { let row = 0; for (let x = 1; x <= ow; x++) { row += lum[(y - 1) * ow + x - 1]; integ[y * (ow + 1) + x] = integ[(y - 1) * (ow + 1) + x] + row; } }
  const r = Math.max(8, Math.round(ow / 32)), T = 0.15;
  const bin = new ImageData(ow, oh);
  for (let y = 0; y < oh; y++) {
    const ya = Math.max(0, y - r), yb = Math.min(oh, y + r + 1);
    for (let x = 0; x < ow; x++) {
      const xa = Math.max(0, x - r), xb = Math.min(ow, x + r + 1), area = (xb - xa) * (yb - ya);
      const s = integ[yb * (ow + 1) + xb] - integ[ya * (ow + 1) + xb] - integ[yb * (ow + 1) + xa] + integ[ya * (ow + 1) + xa];
      const v = lum[y * ow + x] * area < s * (1 - T) ? 0 : 255, i = (y * ow + x) * 4;
      bin.data[i] = bin.data[i + 1] = bin.data[i + 2] = v; bin.data[i + 3] = 255;
    }
  }
  const binCanvas = document.createElement('canvas'); binCanvas.width = ow; binCanvas.height = oh; binCanvas.getContext('2d').putImageData(bin, 0, 0);
  c.width = c.height = 0;
  return { gray: grayCanvas, bin: binCanvas, crop: { x: cx, y: cy, w: cw, h: chh } };
}

const score = p => (p.matches ? 100 : 0) + Math.min(30, p.items.length * 4) + (p.total != null ? 25 : 0) + (p.date ? 8 : 0) + (p.merchant ? 4 : 0) + (p.time ? 2 : 0) + (p.payment ? 2 : 0) - p.items.filter(i => i.price == null).length * 3;

// Legge uno scontrino da una o più foto. parse: funzione testo → risultato (parseReceipt).
export async function readReceipt(blobs, parse, progress) {
  const worker = await getWorker(m => progress?.({ stage: 'load', ...m }));
  const variants = [];
  for (const [k, blob] of blobs.entries()) { progress?.({ stage: 'prepare', index: k, count: blobs.length }); variants.push(await prepareVariants(blob)); }
  const passes = [['bin', '6'], ['gray', '4'], ['gray', '6']];
  let bestRun = null;
  for (const [pi, [kind, psm]] of passes.entries()) {
    await worker.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1', user_defined_dpi: '300' });
    let text = '', conf = 0;
    for (const [k, v] of variants.entries()) {
      const { data } = await worker.recognize(v[kind]);
      text += (k ? '\n' : '') + (data.text || ''); conf += data.confidence || 0;
      progress?.({ stage: 'read', pass: pi + 1, passes: passes.length, index: k, count: variants.length });
    }
    const parsed = parse(text), run = { text, confidence: Math.round(conf / variants.length), parsed, score: score(parsed), pass: pi + 1 };
    if (!bestRun || run.score > bestRun.score) bestRun = run;
    if (parsed.matches && parsed.items.length && parsed.date) break; // lettura completa: inutile continuare
  }
  for (const v of variants) { v.gray.width = v.gray.height = v.bin.width = v.bin.height = 0; }
  const ok = bestRun.text.replace(/\s/g, '').length > 15 && bestRun.confidence >= 35;
  return { ...bestRun, readable: ok };
}
