// Encodeur GIF animé minimal, pensé pour de petites boucles légères (aucune dépendance).
//
// - Palette globale fournie (≤ 255 couleurs) + un index réservé à la transparence (255).
// - Tramage ordonné (Bayer 8 × 8) léger : pas de bandes dans les dégradés, et un motif fixe
//   d'une image à l'autre (contrairement à la diffusion d'erreur), donc rien ne « grésille ».
// - Différences entre images : un pixel dont la couleur affichée est déjà assez proche de la
//   couleur voulue (seuil `keep`) devient transparent, l'image précédente reste visible dessous.
// - LZW « avec pertes » (même idée que gifsicle --lossy) : pendant la compression, un pixel peut
//   prendre une couleur voisine (seuil `lossy`) si cela prolonge une chaîne déjà connue du
//   dictionnaire. Les seuils sont des distances RVB pondérées (0–255).

const TRANSPARENT = 255;

const BAYER8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];

function dist2(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return (2 * dr * dr + 4 * dg * dg + 3 * db * db) / 9;
}

// Flux de codes LZW à taille variable, découpé en sous-blocs GIF de 255 octets.
class CodeWriter {
  constructor() {
    this.bytes = [];
    this.acc = 0;
    this.bits = 0;
  }

  write(code, size) {
    this.acc |= code << this.bits;
    this.bits += size;
    while (this.bits >= 8) {
      this.bytes.push(this.acc & 0xff);
      this.acc >>>= 8;
      this.bits -= 8;
    }
  }

  blocks() {
    if (this.bits > 0) this.bytes.push(this.acc & 0xff);
    const out = [];
    for (let i = 0; i < this.bytes.length; i += 255) {
      const chunk = this.bytes.slice(i, i + 255);
      out.push(chunk.length, ...chunk);
    }
    out.push(0);
    return out;
  }
}

// Compresse n pixels. prefer(i) = index idéal du pixel i ; cost(k, i) = écart (≥ 0) si l'index k
// est acceptable pour le pixel i, sinon Infinity. Renvoie les sous-blocs et les index réellement émis.
function lzwLossy(n, prefer, cost) {
  const MIN = 8;
  const CLEAR = 1 << MIN;
  const EOI = CLEAR + 1;
  const firstChild = new Int32Array(4096);
  const sibling = new Int32Array(4096);
  const suffix = new Int32Array(4096);
  const out = new Uint8Array(n);
  const w = new CodeWriter();
  let next;
  let size;
  const reset = () => {
    firstChild.fill(-1);
    for (let k = 0; k < CLEAR; k++) suffix[k] = k;
    next = EOI + 1;
    size = MIN + 1;
  };
  reset();
  w.write(CLEAR, size);
  let cur = prefer(0);
  out[0] = cur;
  for (let i = 1; i < n; i++) {
    let best = -1;
    let bestCost = Infinity;
    const want = prefer(i);
    for (let c = firstChild[cur]; c !== -1; c = sibling[c]) {
      const k = suffix[c];
      const e = k === want ? -1 : cost(k, i);
      if (e < bestCost) {
        bestCost = e;
        best = c;
        if (e < 0) break;
      }
    }
    if (best !== -1) {
      cur = best;
      out[i] = suffix[best];
      continue;
    }
    w.write(cur, size);
    if (next === 4096) {
      w.write(CLEAR, size);
      reset();
    } else {
      if (next >= 1 << size) size++;
      suffix[next] = want;
      firstChild[next] = -1;
      sibling[next] = firstChild[cur];
      firstChild[cur] = next;
      next++;
    }
    cur = want;
    out[i] = want;
  }
  w.write(cur, size);
  w.write(EOI, size);
  return { data: [MIN, ...w.blocks()], indices: out };
}

/**
 * @param {object} o
 * @param {number} o.width
 * @param {number} o.height
 * @param {Uint8Array[]} o.frames   images RVBA (width × height × 4), opaques
 * @param {number} o.delay          durée de chaque image, en centièmes de seconde
 * @param {number[][]} o.palette    jusqu'à 255 couleurs [r, v, b]
 * @param {number} [o.dither]       amplitude du tramage ordonné
 * @param {number} [o.keep]         seuil sous lequel un pixel déjà affiché est conservé
 * @param {number} [o.lossy]        seuil du LZW avec pertes (images suivantes)
 * @param {number} [o.lossyFirst]   seuil du LZW avec pertes pour la première image (complète)
 * @returns {Buffer}
 */
export function encodeGif({ width, height, frames, delay, palette, dither = 9, keep = 9, lossy = 16, lossyFirst = 6 }) {
  if (palette.length > 255) throw new Error('255 couleurs au maximum (un index est réservé à la transparence)');
  const N = width * height;
  const pal = new Int16Array(256 * 3);
  palette.forEach(([r, g, b], i) => pal.set([r, g, b], i * 3));
  const nColors = palette.length;

  const cache = new Map();
  const nearest = (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    let best = cache.get(key);
    if (best === undefined) {
      let bestD = Infinity;
      for (let k = 0; k < nColors; k++) {
        const d = dist2(r, g, b, pal[k * 3], pal[k * 3 + 1], pal[k * 3 + 2]);
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      }
      cache.set(key, best);
    }
    return best;
  };

  const bytes = [];
  const push16 = (v) => bytes.push(v & 0xff, (v >> 8) & 0xff);
  bytes.push(...Buffer.from('GIF89a'));
  push16(width);
  push16(height);
  bytes.push(0xf7, 0, 0); // palette globale de 256 entrées
  for (let k = 0; k < 256; k++) bytes.push(pal[k * 3], pal[k * 3 + 1], pal[k * 3 + 2]);
  bytes.push(0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, 0, 0, 0); // boucle infinie

  const shown = new Int16Array(N).fill(-1); // index actuellement affiché pour chaque pixel
  const target = new Uint8Array(N);
  const keepable = new Uint8Array(N);
  const keep2 = keep * keep;

  frames.forEach((px, f) => {
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
        const o = (BAYER8[(y & 7) * 8 + (x & 7)] / 64 - 0.5 + 1 / 128) * dither;
        target[i] = nearest(
          Math.min(255, Math.max(0, Math.round(r + o))),
          Math.min(255, Math.max(0, Math.round(g + o))),
          Math.min(255, Math.max(0, Math.round(b + o))),
        );
        const s = shown[i];
        keepable[i] = f > 0
          && (s === target[i] || dist2(r, g, b, pal[s * 3], pal[s * 3 + 1], pal[s * 3 + 2]) <= keep2) ? 1 : 0;
        if (!keepable[i]) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) { // rien ne change : un pixel transparent suffit
      x0 = y0 = x1 = y1 = 0;
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const at = (j) => (y0 + Math.floor(j / w)) * width + x0 + (j % w);
    const lim2 = (f === 0 ? lossyFirst : lossy) ** 2;
    const prefer = (j) => {
      const i = at(j);
      return keepable[i] ? TRANSPARENT : target[i];
    };
    const cost = (k, j) => {
      const i = at(j);
      const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
      let d;
      if (k === TRANSPARENT) {
        if (!keepable[i]) return Infinity;
        const s = shown[i];
        return dist2(r, g, b, pal[s * 3], pal[s * 3 + 1], pal[s * 3 + 2]);
      }
      if (k >= nColors) return Infinity;
      d = dist2(r, g, b, pal[k * 3], pal[k * 3 + 1], pal[k * 3 + 2]);
      return d <= lim2 ? d : Infinity;
    };
    const { data, indices } = lzwLossy(w * h, prefer, cost);
    for (let j = 0; j < w * h; j++) if (indices[j] !== TRANSPARENT) shown[at(j)] = indices[j];

    // extension de contrôle graphique : ne pas effacer, délai, index transparent
    bytes.push(0x21, 0xf9, 0x04, f === 0 ? 0x04 : 0x05);
    push16(delay);
    bytes.push(TRANSPARENT, 0);
    bytes.push(0x2c);
    push16(x0);
    push16(y0);
    push16(w);
    push16(h);
    bytes.push(0);
    for (const v of data) bytes.push(v);
  });
  bytes.push(0x3b);
  return Buffer.from(bytes);
}
