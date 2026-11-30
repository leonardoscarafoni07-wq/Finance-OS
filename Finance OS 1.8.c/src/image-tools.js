// Finance OS 1.9.c · Preparazione delle foto: riconoscimento del formato, decodifica (HEIC compreso),
// orientamento corretto, ridimensionamento e ricompressione in JPEG. L'originale non viene mai salvato:
// la ricompressione elimina anche i metadati EXIF (posizione GPS, modello del telefono).
export const MAX_INPUT = 40 * 1024 * 1024;   // foto da 48 MP dei telefoni recenti comprese
const MAX_SIDE = 2200;                       // leggibile per scontrini e codici, compatibile con i limiti del canvas su iPhone
const TARGET = 1200 * 1024;                  // dimensione massima desiderata dopo la compressione

const head = async file => new Uint8Array(await file.slice(0, 32).arrayBuffer());
export async function sniff(file) {
  const b = await head(file), s = String.fromCharCode(...b);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && s.slice(1, 4) === 'PNG') return 'image/png';
  if (s.slice(0, 4) === 'RIFF' && s.slice(8, 12) === 'WEBP') return 'image/webp';
  if (s.slice(0, 3) === 'GIF') return 'image/gif';
  if (s.slice(4, 8) === 'ftyp') {
    const brand = s.slice(8, 12);
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif)$/.test(brand)) return brand === 'avif' ? 'image/avif' : 'image/heic';
  }
  if (s.slice(0, 2) === 'BM') return 'image/bmp';
  return '';
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(Error('decode'));
    img.src = url;
  });
}

let heicWorker = null;
function decodeHeic(file) {
  return new Promise(async (resolve, reject) => {
    try {
      heicWorker ??= new Worker(new URL('./heic-worker.js', import.meta.url));
      const id = Math.random().toString(36).slice(2);
      const done = e => { if (e.data?.id !== id) return; heicWorker.removeEventListener('message', done); e.data.error ? reject(Error(e.data.error)) : resolve(e.data); };
      heicWorker.addEventListener('message', done);
      heicWorker.postMessage({ id, buffer: await file.arrayBuffer(), maxSide: MAX_SIDE });
    } catch (e) { reject(e); }
  });
}

const canvasBlob = (c, type, q) => new Promise((resolve, reject) => c.toBlob(b => b ? resolve(b) : reject(Error('Compressione non riuscita: memoria insufficiente sul dispositivo.')), type, q));

// Restituisce { blob, width, height, name } pronto da cifrare e salvare.
export async function prepare(file) {
  if (!file || !file.size) throw Error('File vuoto o non leggibile.');
  if (file.size > MAX_INPUT) throw Error(`“${file.name || 'Foto'}” supera 40 MB.`);
  const kind = await sniff(file);
  const declared = (file.type || '').toLowerCase();
  const heicName = /\.(heic|heif)$/i.test(file.name || '');
  if (!kind && !declared.startsWith('image/') && !heicName) throw Error(`“${file.name || 'File'}” non è un’immagine. Usa JPEG, PNG, WebP o HEIC.`);
  let source = null, w = 0, h = 0, bitmap = null, url = null;
  try {
    {
      try {
        url = URL.createObjectURL(file);
        source = await loadImage(url);
        w = source.naturalWidth; h = source.naturalHeight;
      } catch {
        source = null;
        try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); source = bitmap; w = bitmap.width; h = bitmap.height; } catch { source = null; }
      }
    }
    if (!source && (kind === 'image/heic' || heicName || /hei[cf]/.test(declared))) {
      const out = await decodeHeic(file).catch(e => { throw Error('Impossibile convertire la foto HEIC: ' + e.message); });
      const c = document.createElement('canvas'); c.width = out.width; c.height = out.height;
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(out.data), out.width, out.height), 0, 0);
      source = c; w = out.width; h = out.height;
    }
    if (!source || !w || !h) throw Error(`Il browser non riesce ad aprire “${file.name || 'la foto'}”. Prova a esportarla in JPEG.`);
    let scale = Math.min(1, MAX_SIDE / Math.max(w, h));
    let blob = null, cw = 0, ch = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      cw = Math.max(1, Math.round(w * scale)); ch = Math.max(1, Math.round(h * scale));
      const c = document.createElement('canvas'); c.width = cw; c.height = ch;
      const g = c.getContext('2d', { alpha: false });
      g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch);
      g.imageSmoothingQuality = 'high';
      g.drawImage(source, 0, 0, cw, ch);
      blob = await canvasBlob(c, 'image/jpeg', attempt === 0 ? 0.85 : 0.78);
      c.width = c.height = 0; // libera memoria subito (Safari)
      if (blob.size <= TARGET) break;
      scale *= 0.82;
    }
    return { blob, width: cw, height: ch, name: (file.name || 'foto').replace(/\.[a-z0-9]+$/i, '') + '.jpg', originalType: kind || declared || 'sconosciuto', originalBytes: file.size };
  } finally {
    if (url) URL.revokeObjectURL(url);
    bitmap?.close?.();
  }
}
