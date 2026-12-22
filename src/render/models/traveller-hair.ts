// The fitted head is in millimetres about the eyes. +X points to the
// traveller's left and +Z through the nose. Every strand belongs to the
// same joint as the cranium, including the strands going under a hat.
import { TAU, Surface, clamp } from './tailor.ts';

const { sin, cos, abs, PI, max, min } = Math;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function sweep(a: number, b: number, u: number) {
  const t = clamp((u - a) / (b - a));
  return t * t * (3 - 2 * t);
}

// Repeatable spacing of tufts and loose ends. Neighbours share the
// overall cut but vary in colour, width, and the length of their layers.
function variation(i: number) {
  const p = sin(13.716 * i + 2.13) * 137.52;
  return p - Math.floor(p);
}

interface Point { x: number; y: number; z: number; flex: number }

// Derive the tangent from the actual curved strip after fitting to
// this wearer's head width, including both the root and the free tip.
function direction(s: Surface, i: number, from: number, to: number, flex: number, roughness: number) {
  const a = s.xyz, u = from * 3, v = to * 3;
  s.fibre(i, a[v] - a[u], a[v+1] - a[u+1], a[v+2] - a[u+2], flex, roughness);
}

function quad(s: Surface, a: number, b: number) {
  s.triangles.push(a, b, a + 1, b, b + 1, a + 1);
}

/** Open curved ribbons, fading into the base on both sides. The wide
 * central crest carries the highlight. A few fine hooks at the front and
 * back separate from their neighbours as they run out past the hairline. */
function ribbon(s: Surface, slot: number, rows: number, cols: number, shade: number, roughness: number,
  path: (u: number, v: number, arch: number) => Point) {
  const first = s.slots.length;
  const flex: number[] = [];
  for (let k = 0; k <= rows; k++) {
    const u = k / rows;
    const light = shade * (0.70 + 0.3 * sweep(0, 0.21, u) - 0.18 * u * u);
    for (let j = 0; j < cols; j++) {
      const v = 2 * j / (cols - 1) - 1, arch = cols === 2 ? 1 : 1 - v * v;
      const p = path(u, v, arch);
      const i = s.point(p.x, p.y, p.z, slot, light * (0.66 + 0.39 * arch + 0.08 * v));
      flex.push(p.flex);
      if (k && j) quad(s, i - cols - 1, i - 1);
    }
  }
  for (let i = first; i < s.slots.length; i++) {
    direction(s, i, i < first + cols ? i : i - cols, i < s.slots.length - cols ? i + cols : i, flex[i - first], roughness);
  }
}

// Pin the ends of a brushed-back cut into a folded coil behind the nape.
// Round the folds into the swept hair so the join stays below the crown.
function knot(s: Surface, slot: number, side: number, high: boolean) {
  const n = 27, rows = 10, y = high ? 1 : -29;
  const top = s.point(side * 6, y + 36, -90, slot, 0.73);
  let last = -1;
  for (let k = 1; k < rows; k++) {
    const first = s.slots.length, b = PI * k / rows;
    for (let j = 0; j < n; j++) {
      const a = j * TAU / n + 0.62 * b, loop = cos(9 * a - 6.3 * b);
      const r = sin(b) * (1 + 0.065 * loop);
      const i = s.point(6 * side + 42 * sin(a) * r, y + 36 * cos(b), -88 + 30 * cos(a) * r, slot,
        0.63 + 0.24 * loop + 0.16 * cos(b));
      direction(s, i, k > 1 ? i - n : top, i, 0.03, 0.41);
    }
    if (last < 0) s.cap(top, first, n);
    else s.stitch(last, first, n);
    last = first;
  }
  const bottom = s.point(6 * side, y - 36, -88, slot, 0.27);
  s.cap(bottom, last, n, true);
  direction(s, top, top, top + 1, 0, 0.41);
  direction(s, bottom, last, bottom, 0, 0.41);
}

export function hair(s: Surface, slot: number, length: number, curl: number, part: number, cropped: boolean, hat: boolean, id: string) {
  // A roll above a neck pillow, lob cut on the bias, short taper at the
  // ear or a heavier fall under a knit cap. Keep the forward tips back
  // from glasses and short enough to swing clear when the head nods.
  const swept = /business-|family-parent/.test(id);
  const textured = /student-with-backpack|commuter-38|child/.test(id);
  const formal = /luxury/.test(id);
  const curls = /passenger-|traveller-92|student-with-backpack|child/.test(id);
  const scarf = /senior|spectator/.test(id);
  const wave = /passenger-/.test(id) ? 0.84 : /luxury|family-traveller/.test(id) ? 0.58 : curl;
  const loose = length > 35 && !swept && !scarf;
  // End the longest strands above the coat even at full head turn.
  const fall = loose ? /passenger-/.test(id) ? 140 : /luxury/.test(id) ? 129
    : min(/family-traveller/.test(id) ? 106 : 110, 71 + length * 0.38) : 0;
  const height = hat ? 128 : cropped ? 134 : swept ? 141 : 138 + 11 * wave;
  const volume = (cropped || swept ? 3.5 : 5 * wave) + (loose ? 6 : 0);
  const colour = /tourist/.test(id) ? 0.19 : /family-traveller/.test(id) ? 1.18 : 1;
  const roughness = swept ? 0.33 : textured ? 0.58 : 0.42;
  const seed = 0.017 * length + curl * 11 + part + (id.length % 7) * 0.47;
  const split = part * (swept ? 0.48 : cropped ? 0.28 : 0.16 + wave * 0.41);
  const open = (a: number) => Math.acos(max(-1, min(1, cos(a))));

  // The same parameterisation fits the solid underlayer and all the
  // independent locks. Upper strands fan away from the part. At ear
  // height the surface becomes a fall of hair, narrowing at the nape.
  function line(a: number) {
    const b = open(a), side = sin(a);
    const rear = sweep(1.47, 2.45, b), temple = sweep(0.50, 1.38, b);
    const fringe = (cropped || swept ? 64 : textured ? 43 : 54) + 10 * side * part + 2 * cos(5 * a + seed);
    const sideburn = cropped || swept ? 16 : 3;
    const clip = mix(fringe, sideburn, temple) - (scarf ? 52 : 64) * rear;
    const bias = 8 * part * side + 6 * sin(a * 3 + seed);
    const drop = sweep(0.88 - 0.10 * part * side, 1.55 + 0.10 * part * side, b);
    const end = loose ? mix(clip - 7 * (1 - temple), -fall + bias + 10 * rear, drop) : clip;
    return hat ? mix(56, min(50, end), sweep(0.42, 1.0, b)) : end;
  }

  // Evaluate positions from the crown to the ends. Below the ears the
  // radial profile follows the neck rather than the back of the skull.
  function strand(a: number, u: number, rise: number, tip: number, phase: number): Point {
    const side = sin(a), end = line(a);
    const start = hat ? Math.acos((62 - 19) / (height - 19)) : 0;
    const finish = Math.acos((max(-12, end) - 19) / (height - 19));
    const distance = mix(start, finish + max(0, -12 - end) / 100, u);
    const arc = min(distance, finish), tail = max(0, distance - finish);
    const extent = sin(arc), taper = sweep(0, 0.73, tail);
    const waveAt = (textured ? 15 : 8) * distance + 3.5 * a + seed;
    const weight = sweep(0.46, 1.55, distance);
    const displaced = wave * (curls ? 1.3 : loose ? 0.78 : 0.28) * sin(waveAt * 0.61 + phase) * weight;
    const release = sweep(0.44, 1, u);
    const comb = hat ? 0.08 * sweep(0, 0.62, u) : (swept ? 0.66 : 0.42) * max(0, 1 - u) ** 1.8;
    const yaw = a + part * comb + 0.060 * displaced;
    const lock = cos(8 * a + 1.1 * sin(3 * distance + seed));
    const root = 1 - sweep(0, 1.46, distance);
    const mass = (1.42 * lock + (textured ? 3.9 : 1.7) * wave * cos(waveAt)) * extent;
    const crest = max(0, sin(arc)) * (1 - taper) * (1 - sweep(0.2, 1, abs(side)));
    const groove = !hat ? -4.2 * crest * Math.exp(-((sin(yaw) * 8) ** 2)) : 0;
    const hem = clamp((20 - end) / 96) * release;
    const soft = (mass + rise + groove) * (hat ? sweep(0, 0.18, u) : 1);
    const tuck = sweep(0.22, 1.48, tail);
    const ear = loose ? 5.5 * sweep(0.75, 1.0, abs(side)) * Math.exp(-((distance-1.72)**2)*7) : 0;
    const w = (80.5 + ear + volume + soft + (loose ? 5 : -14) * taper) * extent;
    const d = (104 + volume * 0.43 + soft - (loose ? 8 : 19) * taper) * extent;
    let x = sin(yaw) * w + part * root * (swept || cropped ? 6 : 11) + 3.1 * displaced;
    let y = 19 + (height - 19 + soft) * cos(arc) - 100 * tail + tip * release;
    let z = 10 + cos(yaw) * d + 2.86 * displaced;
    if (loose) {
      const turn = sweep(0.25, 1.36, tail);
      x += (3 * sin(8 * a) + (curls ? 8 : 4) * wave * sin(9 * tail + a)) * turn;
      x -= side * tuck * (formal ? 27 : curls ? 23 : 19);
      z += (part * side * 6 - 2.6 * sin(6 * a) + (formal ? -6 : 7) * cos(a * 2)) * turn;
    }
    if (hat && y > -6) {
      // The hair goes inside the lower edge of the hat. Never let the
      // short flyaways project through the hatband or rolled cuff.
      const crease = min(max(rise, -1), 6);
      const cap = max(1, Math.hypot(x / (81 + crease), (z - 7) / (100 + crease)));
      const shrink = mix(1, 1 / cap, sweep(-6, 41, y));
      x *= shrink; z = 7 + (z - 7) * shrink; y = min(63, y);
    }
    return { x, y, z, flex: min(1, hem * (loose ? 0.82 : 0.23) + (hat ? 0 : 0.05 * weight)) };
  }

  const columns = hat ? 42 : 52, layers = hat ? loose ? 10 : 7 : loose ? 15 : 12;
  const pole = hat ? -1 : s.point((swept || cropped ? 6 : 11) * part, height, 10, slot, 0.54 * colour);
  let last = -1;
  for (let k = hat ? 0 : 1; k <= layers + 1; k++) {
    const first = s.slots.length, fold = k > layers, u = min(k / layers, 1);
    for (let j = 0; j < columns; j++) {
      const a = j * TAU / columns;
      const p = strand(a, u, 0, (loose ? 5 : 1.5) * cos(11 * a) + 2 * sin(7 * a), 0);
      const light = 0.64 + (hat ? -0.08 : 0.17) * (1 - u) + 0.076 * cos(13 * a + 1.3 * u)
        + 0.057 * sin(7 * a - 2 * u) - 0.19 * u * u;
      const r = fold ? loose ? 0.89 : 0.82 : 1;
      const i = s.point(p.x * r, p.y + (fold ? 5 : 0), 10 + (p.z - 10) * r, slot,
        colour * (fold ? 0.19 : light));
      if (last >= 0) direction(s, i, i - columns, i, p.flex, roughness);
      else if (hat) s.fibre(i, 0, -1, 0, 0, roughness);
      else direction(s, i, pole, i, 0, roughness);
    }
    if (last >= 0) s.stitch(last, first, columns);
    else if (!hat) {
      s.cap(pole, first, columns);
      direction(s, pole, pole, first, 0, roughness);
    }
    last = first;
  }

  // Continue the turned underlayer upwards and close to the neck.
  // Front views see this shaded underside between the jaw and ends.
  if (loose) {
    const inner = s.slots.length;
    for (let j = 0; j < columns; j++) {
      const from = last + j, k = 3 * from;
      const x = s.xyz[k] * 1000 / s.wide;
      const y = (s.xyz[k+1] - s.eye) * 1000 / s.size;
      const z = s.xyz[k+2] * 1000 / s.size;
      const i = s.point(0.81 * x, max(-28, y + 10), 7 + 0.84 * (z - 7), slot,
        colour * (0.20 + 0.04 * cos(1.2 * j)));
      direction(s, i, i, from, 0.03, roughness);
    }
    s.stitch(last, inner, columns);
  }

  // A staggered upper layer and finer, independently curved ends. Each
  // broad lock enters the scalp at its root and vanishes into the next.
  const count = hat ? loose ? 25 : 18 : textured ? 33 : 29;
  for (let i = 0; i < count; i++) {
    const at = variation(i + 4 * seed), skew = variation(3 * i + 12 + seed);
    const a = TAU * (i + 0.28 * skew) / count;
    if (open(a) < (hat ? 0.96 : textured ? 0.19 : 0.87)) continue;
    const start = hat ? 0.05 : 0.03 + 0.17 * at;
    const width = (0.97 + 0.34 * at) * PI / count;
    const depth = (textured ? 8.2 : swept ? 2.8 : cropped ? 2.3 : 4.4) * (0.81 + 0.36 * skew);
    const tip = (loose ? 25 : 11) * (at - 0.61);
    const shade = colour * (0.66 + 0.27 * variation(i + seed));
    const phase = TAU * skew;
    ribbon(s, slot, loose ? 10 : hat ? 6 : 8, 4, shade, roughness, (u, v, arch) => {
      const t = mix(start, 1, u);
      const band = (1 - 0.982 * sweep(0.48, 1.02, u)) * (0.63 + 0.37 * sweep(0, 0.34, u));
      const drift = (0.058 + 0.065 * wave) * sin(7.3 * u + phase) * u;
      const ridge = 1 - sweep(0.70, 1, u);
      const lift = (depth * (1 - ridge * 0.52 * (1 - arch)) - (1 - arch) * 0.55 * ridge) * sweep(0, 0.28, u);
      return strand(a + drift + width * band * v, t, lift, tip + 3 * v * band, 0.022 * phase);
    });
  }

  // Flyaways and narrow highlights leave a broken edge at the nape.
  const strands = loose ? 44 : hat ? 13 : 22;
  for (let i = 0; i < strands; i++) {
    const q = variation(31 + i + seed);
    const limit = hat || loose ? 1.24 : 0.82;
    const a = (i & 1 ? 1 : -1) * (limit + (PI - limit) * variation(i * 3.3 + seed));
    const start = 0.19 + q * 0.54;
    const bend = (q - 0.51) * (loose ? 0.37 : 0.27);
    ribbon(s, slot, 7, 2, (0.61 + 0.62 * q) * colour, roughness, (u, v) => {
      const angle = a + bend * u * u * (open(a) < 1.42 ? 0.25 : 1) + (0.006 + 0.011 * q) * (1 - u * 0.94) * v;
      return strand(angle, mix(start, 1, u), -2 + 9.5 * sin(2.42 * u), -16 * q, 0.15);
    });
  }

  // Lay the front locks across the brow from a displaced part. A
  // short crop brushes up from one temple. Textured cuts break into
  // finer, staggered hooks. The long side rolls back over the ear.
  if (!hat) for (const sign of [-1, 1]) {
    const broad = sign !== part;
    const count = broad ? (cropped ? 7 : textured ? 11 : 10) : 6;
    for (let i = 0; i < count; i++) {
      const q = i / (count - 1), j = variation(i + seed);
      const start = split + sign * (0.12 * j - 0.04);
      const stop = sign * (1.58 - (textured ? 1.21 : cropped ? 0.96 : 0.65) * q + 0.21 * (j - 0.5));
      const root = 0.12 + (loose ? 0.77 : 0.8) * q;
      const height = (textured ? 10 : cropped ? 4 : swept ? 5 : 8) * (broad ? 1 : 0.6);
      const light = 0.69 + 0.21 * j;
      ribbon(s, slot, 9, 3, light, roughness, (u, v, arch) => {
        const weight = sin(PI * u), span = (1 - 0.98 * sweep(0.50, 1.01, u));
        const a = mix(start, stop, u) - part * 0.32 * (1-u) * (1-q);
        const drift = (cropped ? -0.15 : (textured ? 0.064 : 0) + 0.086 * j) * weight;
        const t = mix(root, loose ? 0.62 + 0.31 * q : 0.985, u) + drift - 0.066 * sign * v * span;
        const lift = (height + 3 * (j - 0.5)) * weight * (0.59 + 0.41 * arch) - 0.7;
        return strand(a, t, lift, cropped ? 4 : -1 + 5 * (j - 0.5), 0.05);
      });
    }
  }
  if (swept) knot(s, slot, part, /family/.test(id));
}

// Profiles descend from the crown around the rim to its shaded underside.
// Each row gives height above the eyes, fraction of head width and tint.
type Course = [height: number, radius: number, value: number, trim?: boolean];
type HatPoint = { x: number; y: number; z: number; shade: number };

function crown(s: Surface, top: number, body: number, band: number, n: number, rows: Course[],
  shape: (a: number, h: number, r: number, k: number) => HatPoint) {
  let prior = -1;
  const peak = s.point(0, top, 7, body, 0.92);
  for (const [k, [h, r, value, trim]] of rows.entries()) {
    const first = s.slots.length;
    for (let i = 0; i < n; i++) {
      const { x, y, z, shade } = shape(TAU * i / n, h, r, k);
      s.point(x, y, z, trim ? band : body, value * shade);
    }
    if (prior < 0) s.cap(peak, first, n);
    else s.stitch(prior, first, n);
    prior = first;
  }
}

function beanie(s: Surface, id: string, body: number, band: number) {
  const tall = /winter|spectator/.test(id), cuff = /passenger/.test(id);
  const top = tall ? 169 : 154;
  const rows: Course[] = [
    [top - 1, 0.17, 0.94], [top - 5, 0.40, 0.97], [top - 14, 0.64, 0.95],
    [top - 27, 0.79, 0.97], [top - 42, 0.90, 0.95], [top - 56, 0.97, 0.91],
    [89, 0.99, 0.92], [80, 1.00, 0.63], [78, 1.015, 0.52],
    [81, 1.046, 0.94, !cuff], [78, 1.079, 1.01, !cuff], [73, 1.092, 0.89, !cuff],
    [67, 1.096, 0.98, !cuff], [61, 1.096, 0.92, !cuff], [55, 1.095, 0.89, !cuff],
    [49, 1.083, 0.88, true], [44, 1.062, 0.81, true], [42, 1.035, 0.58, true],
    [44, 0.88, 0.25, true],
  ];
  crown(s, top, body, band, 90, rows, (a, h, radius, k) => {
    // Stagger the two arms of each V across the rib. Darts converge
    // into a soft gather on top. The turned lip has a dark inner edge.
    const gather = sweep(89, top, h), turn = k > 8;
    const t = a + (turn ? 0.025 * (k % 2) : gather * 0.24);
    const rib = cos(30 * a + (turn ? 0.39 * (k % 2) : 0.25 * cos(4 * a)));
    const dart = cos(6 * t + 1.10 * gather);
    const r = radius * (1 + (turn ? 0.012 : 0.006) * rib + gather * 0.026 * dart);
    const side = tall ? -1 : 1;
    const fold = (2.8 * cos(3 * a) + side * 1.9 * sin(2 * a)) * gather;
    return {
      x: 91 * r * sin(t) + side * 9 * gather * radius, z: 7 + 109 * r * cos(t) - 11 * gather * radius,
      y: h + radius * (7 * cos(t) + side * 2 * sin(t) + fold),
      shade: 0.89 + (turn ? 0.24 : 0.10) * rib + 0.07 * dart
        + (turn ? 0.11 * sin(30 * a - PI * k) : 0),
    };
  });
}

/** Woven brim with a rolled binding, a dented crown and two raised edges
 * on the grosgrain band. The shorter walking hat turns up at the back. */
function brimmed(s: Surface, id: string, body: number, band: number) {
  const wide = /tourist|luxury/.test(id), felt = /luxury|photographer/.test(id);
  const brim = wide ? felt ? 1.42 : 1.49 : 1.29;
  const rows: Course[] = [
    [136, 0.35, 0.72], [141, 0.57, 0.96], [139, 0.72, 1.02],
    [133, 0.80, 0.93], [116, 0.88, 0.90], [86, 0.96, 0.93], [79, 0.982, 0.57],
    [79.8, 1.008, 0.99, true], [76.5, 1.02, 1.16, true], [72.5, 1.019, 0.82, true],
    [57, 1.043, 0.84, true], [54, 1.054, 1.04, true], [52, 1.054, 0.47, true],
    [51, 1.08, 0.94], [49, brim - 0.042, 0.92], [49, brim - 0.025, 0.72],
    [49, brim, 1.06], [46, brim + 0.005, 0.71], [45, brim - 0.026, 0.42],
    [47, 1.046, 0.39], [47, 0.84, 0.21],
  ];
  crown(s, 134, body, band, 48, rows, (a, h, radius) => {
    const front = cos(a), side = sin(a), reach = sweep(1.04, brim, radius);
    const pinch = felt ? sweep(85, 146, h) * max(0, cos(abs(Math.atan2(side, front)) * 4 - 2.2)) : 0;
    const r = radius * (1 - 0.037 * pinch);
    const bend = (wide ? 4.8 : 9.2) * cos(2 * a + (felt ? 2.5 : 0.5)) - (felt ? 6 : 11) * front;
    return {
      x: 94 * r * side, z: 7 + 113 * r * front,
      y: h + radius * (2.8 * front + 1.9 * side) + reach * bend + (felt ? 5 : 2) * pinch,
      shade: 0.96 + 0.041 * cos(17 * a) - 0.063 * pinch,
    };
  });
  // A folded keeper on the band. Keep the folds aligned with the cone.
  const start = s.slots.length;
  for (const h of [79, 75, 58, 53]) for (let i = 0; i < 8; i++) {
    const a = -1.42 + i * 0.044, r = 1.036 + (79 - h) * 0.00132 + (i === 0 || i === 7 ? -0.019 : 0.008 * sin(i * 0.92));
    const j = s.point(94 * r * sin(a), h + 2.8 * cos(a) + 1.9 * sin(a), 7 + 113 * r * cos(a),
      band, 0.92 + 0.25 * cos(1.36 * i));
    if (i && j >= start + 8) quad(s, j - 9, j - 1);
  }
}

function cap(s: Surface, body: number, band: number) {
  const profile: Course[] = [
    [146, 0.043, 1.12, true], [143.5, 0.082, 0.73, true], [141.5, 0.088, 0.43],
    [136, 0.41, 1.00], [126, 0.64, 0.97], [111, 0.81, 0.94], [86, 0.95, 0.91],
    [68, 1.017, 0.89], [54, 1.025, 0.84], [48, 1.022, 0.82],
    [48, 1.031, 1.03, true], [43, 1.028, 0.74, true], [44, 0.84, 0.31],
  ];
  crown(s, 147, body, band, 54, profile, (a, h, radius) => {
    const seam = max(0, cos(6 * a)) ** 7;
    const r = radius * (1 - 0.009 * seam);
    return { x: 92 * r * sin(a), y: h + r * 6 * cos(a), z: 7 + 111 * r * cos(a),
      shade: 0.99 - 0.21 * seam + 0.035 * sin(3 * a) };
  });
  visor(s,body);
}

function visor(s:Surface,body:number) {
  // A crescent bill. Vary the extension along its cut so the edges
  // sweep back to the sides of the hat. Return underneath to close it.
  const n = 25;
  let prev = -1;
  for (const [d, y, value] of [[0, 0, 0.58], [0.42, 0.5, 0.87], [0.86, 0, 0.91], [0.93, 0, 0.70],
    [0.98, 0.4, 0.98], [1, -0.4, 0.81], [1, -3.4, 0.55], [0.98, -4, 0.42], [0, -4, 0.34]]) {
    const row = s.slots.length;
    for (let i = 0; i < n; i++) {
      const u = 2 * i / (n - 1) - 1, a = 1.11 * u;
      const sweep = 1 - u * u;
      const x = 91 * sin(a) + d * 3 * u;
      const z = 7 + 111 * cos(a) + d * (6 + 62 * sweep ** 0.58);
      const h = 56 + y - 5 * u * u - d * (6 + 17 * u * u);
      const j = s.point(x, h, z, body, value);
      if (prev >= 0 && i) quad(s, prev + i - 1, j - 1);
    }
    prev = row;
  }
}

export function hat(s: Surface, id: string, body: number, band: number) {
  if (/airline-pilot|police-officer|customs-border/.test(id)) {
    const profile:Course[] = [
      [154,.45,1.03],[148,.85,.97],[140,1.03,1.04],[135,1.06,.79],
      [130,1.045,.54,true],[128,1.04,.98],[121,1.025,.71],[90,.99,.86],
      [82,1.024,.96,true],[75,1.023,.73,true],[57,1.015,.92,true],[53,.98,.42,true],[48,.78,.36],
    ];
    crown(s,156,body,band,48,profile,(a,h,r)=>({
      x:99*r*sin(a), y:h+10*r*cos(a)*clamp((h-72)/50),
      z:6+116*r*cos(a)+clamp((h-83)/41)*7, shade:.98+.064*cos(4*a),
    }));
    visor(s,band);
  } else if (id.startsWith('flight-attendant')) {
    // Small soft-sided pillbox. Return the brim beneath the hair.
    const profile:Course[] = [
      [149,.53,1.07],[143,.86,1.08],[134,.97,.9],[119,1,.95],
      [74,1,.81],[68,1.04,1.14],[57,1.04,.9],[54,.97,.59],[56,.77,.48],
    ];
    crown(s,151,body,band,48,profile,(a,h,r)=>({
      x:95*r*sin(a), y:h+9*r*sin(a)-8*r*cos(a), z:4+118*r*cos(a), shade:.98-.072*cos(5*a),
    }));
  } else if (/winter|passenger|spectator|backpacker/.test(id)) beanie(s, id, body, band);
  else if (/tourist|luxury|senior|photographer/.test(id)) brimmed(s, id, body, band);
  else cap(s, body, band);
}
