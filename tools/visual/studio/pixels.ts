// Measure the displayed sRGB bytes of the normal render. A separate render
// labels the visible surfaces and reports the energy of their highlights.
export const part = {
  other: 1, face: 2, hair: 3, eyes: 4, lips: 5, clothes: 6,
  back: 7, pan: 8, pad: 9, shell: 10, pocket: 11, metal: 12, chair: 13,
} as const;

export interface Capture {
  width: number;
  rgba: Uint8Array;
  label: Uint8Array;
}

export interface Patch {
  count: number;
  low: number;
  median: number;
  high: number;
  clipped: number;
  roughness: number;
  glint: number;
  detail: number;
  hash: number;
}

export type Readings = Record<number, Patch>;

function histogram() {
  return { count: 0, y: new Uint32Array(256), gloss: new Uint32Array(256), rough: new Uint32Array(256),
    clipped: 0, residual: 0, samples: 0, hash: 2166136261 };
}

function quantile(hist: Uint32Array, count: number, q: number) {
  if (!count) return 0;
  let at = Math.ceil(count * q);
  for (let i = 0; i < hist.length; i++) if ((at -= hist[i]) <= 0) return i;
  return 255;
}

function light(rgb: Uint8Array, p: number) {
  return Math.round(.2126 * rgb[p] + .7152 * rgb[p + 1] + .0722 * rgb[p + 2]);
}

// Reject mixed silhouette pixels from the anti-aliased buffer. A 16-code
// gap between labels also keeps quantisation noise out of the material IDs.
export function measure({ width, rgba, label }: Capture): Readings {
  const data = Array.from({ length: part.chair + 1 }, histogram);
  const stride = 4 * width;
  for (let p = stride + 4; p < label.length - stride - 4; p += 4) {
    const id = label[p];
    if (!id || id % 16 || id !== label[p - 4] || id !== label[p + 4] ||
      id !== label[p - stride] || id !== label[p + stride]) continue;
    const x = (p / 4) % width;
    if (!x || x === width - 1) continue;
    const h = data[id / 16];
    if (!h) continue;
    const y = light(rgba, p);
    h.count++;
    h.y[y]++;
    h.rough[label[p + 1]]++;
    h.gloss[label[p + 2]]++;
    if (y <= 2 || y >= 253) h.clipped++;
    h.hash = Math.imul(h.hash ^ p ^ (rgba[p] << 16) ^ (rgba[p+1] << 8) ^ rgba[p+2], 16777619) >>> 0;
    // Four pixels each way at the native macro resolution. Linear
    // gradients cancel. Restrict the stencil to one contiguous finish.
    if (id === part.back * 16 && x >= 4 && x < width - 4) {
      let clear = true;
      for (let j = 8; j <= 16; j += 4) if (label[p-j] !== id || label[p+j] !== id) clear = false;
      if (clear) {
        h.samples++;
        h.residual += Math.abs(y - (light(rgba, p - 16) + light(rgba, p + 16)) / 2);
      }
    }
  }
  return data.map(h => ({
    count: h.count, low: quantile(h.y, h.count, .05), median: quantile(h.y, h.count, .5),
    high: quantile(h.y, h.count, .95), clipped: h.clipped / Math.max(1, h.count),
    roughness: quantile(h.rough, h.count, .5) / 255, glint: quantile(h.gloss, h.count, .99),
    detail: h.residual / Math.max(1, h.samples), hash: h.hash,
  }));
}

/** Same camera and pose. Check the overlapping interiors, so an outline
 * moving a pixel cannot masquerade as a new outfit or a change of light. */
export function difference(a: Capture, b: Capture, id: number) {
  if (a.width !== b.width || a.rgba.length !== b.rgba.length) throw Error('Unregistered studio captures');
  let n = 0, changed = 0;
  for (let i = 0; i < a.label.length; i += 4) {
    if (a.label[i] !== 16 * id || b.label[i] !== 16 * id) continue;
    n++;
    if (Math.max(Math.abs(a.rgba[i] - b.rgba[i]), Math.abs(a.rgba[i+1] - b.rgba[i+1]),
      Math.abs(a.rgba[i+2] - b.rgba[i+2])) >= 8) changed++;
  }
  return changed / Math.max(n, 1);
}
