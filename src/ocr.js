// Finance OS 1.9.c · Lettura del testo degli scontrini direttamente sul dispositivo (Tesseract, italiano).
// Nessun servizio esterno: motore e dizionario sono nella cartella vendor/tesseract del sito e vengono scaricati
// solo la prima volta che si usa la funzione (circa 7 MB), poi restano nella cache del browser.
let workerPromise = null;
const base = new URL('../vendor/tesseract/', import.meta.url).href;

async function getWorker(progress) {
  if (!workerPromise) workerPromise = (async () => {
    const T = await import('../vendor/tesseract/tesseract.esm.min.js');
    const createWorker = T.createWorker || T.default?.createWorker;
    return createWorker('ita', 1, {
      workerPath: base + 'worker.min.js',
      corePath: base,
      langPath: base + 'lang',
      gzip: false,
      workerBlobURL: false,
      cacheMethod: 'write',
      logger: m => progress?.(m)
    });
  })().catch(e => { workerPromise = null; throw e; });
  return workerPromise;
}

// Migliora la leggibilità: scala di grigi, contrasto, ingrandimento dei testi piccoli.
async function preprocess(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(Error('Immagine non leggibile.')); i.src = url; });
    const w = img.naturalWidth, h = img.naturalHeight;
    const scale = Math.min(2, Math.max(1, 1700 / Math.min(w, h * 0.6 || w)));
    const cw = Math.round(w * Math.min(scale, 2400 / Math.max(w, h) * 1.4)), ch = Math.round(h * cw / w);
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, cw, ch);
    const d = g.getImageData(0, 0, cw, ch), p = d.data;
    let lo = 255, hi = 0; const hist = new Uint32Array(256);
    for (let i = 0; i < p.length; i += 4) { const y = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0; p[i] = y; hist[y]++; }
    // estremi al 1% per ignorare riflessi e ombre
    let acc = 0, total = p.length / 4; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc > total * 0.01) { lo = i; break; } }
    acc = 0; for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc > total * 0.01) { hi = i; break; } }
    const span = Math.max(1, hi - lo);
    for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, (p[i] - lo) * 255 / span)); p[i] = p[i + 1] = p[i + 2] = v; }
    g.putImageData(d, 0, 0);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

export async function readText(blob, progress) {
  const worker = await getWorker(progress);
  const canvas = await preprocess(blob);
  await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
  const { data } = await worker.recognize(canvas);
  canvas.width = canvas.height = 0;
  return { text: data.text || '', confidence: data.confidence ?? null };
}
