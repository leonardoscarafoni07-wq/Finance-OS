// Finance OS 1.9.c · Decodifica HEIC/HEIF nei browser che non la supportano (Chrome, Firefox, Edge).
// Safari su iPhone, iPad e Mac apre le HEIC da solo e non arriva mai qui. Libreria: libheif (LGPL), in vendor/libheif.
let lib = null;
self.onmessage = async e => {
  const { id, buffer, maxSide } = e.data || {};
  try {
    if (!lib) { importScripts('../vendor/libheif/libheif-bundle.js'); lib = self.libheif(); }
    const decoder = new lib.HeifDecoder();
    const images = decoder.decode(new Uint8Array(buffer));
    if (!images || !images.length) throw Error('file HEIC non valido');
    const img = images[0];
    const w = img.get_width(), h = img.get_height();
    if (!w || !h || w * h > 80e6) throw Error('dimensioni non supportate');
    const full = await new Promise((resolve, reject) => img.display({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }, d => d ? resolve(d) : reject(Error('decodifica non riuscita'))));
    // Riduzione nel worker (media dei pixel) per non creare canvas enormi nella pagina.
    const scale = Math.min(1, (maxSide || 2200) / Math.max(w, h));
    let out = full.data, ow = w, oh = h;
    if (scale < 1) {
      ow = Math.max(1, Math.round(w * scale)); oh = Math.max(1, Math.round(h * scale));
      out = new Uint8ClampedArray(ow * oh * 4);
      const sx = w / ow, sy = h / oh;
      for (let y = 0; y < oh; y++) {
        const y0 = Math.floor(y * sy), y1 = Math.min(h, Math.floor((y + 1) * sy) || y0 + 1);
        for (let x = 0; x < ow; x++) {
          const x0 = Math.floor(x * sx), x1 = Math.min(w, Math.floor((x + 1) * sx) || x0 + 1);
          let r = 0, g = 0, b = 0, n = 0;
          for (let yy = y0; yy < Math.max(y1, y0 + 1); yy++) for (let xx = x0; xx < Math.max(x1, x0 + 1); xx++) { const i = (yy * w + xx) * 4; r += full.data[i]; g += full.data[i + 1]; b += full.data[i + 2]; n++; }
          const o = (y * ow + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
        }
      }
    }
    for (const im of images) im.free?.();
    self.postMessage({ id, width: ow, height: oh, data: out.buffer }, [out.buffer]);
  } catch (err) {
    self.postMessage({ id, error: err?.message || 'errore sconosciuto' });
  }
};
