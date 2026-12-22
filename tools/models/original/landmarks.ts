// SFO's replacement control tower. +z looks out over the domestic garage, the origin is
// under the offset cab. Dimensions from SFO (221 ft, 147 ft waterfall), ENR (24 panes,
// nominally 11 ft tall) and Architect (25° rake). Proportions including the 5.7 m offset
// are estimates from Fentress's two published sections. Roof kit is indicative.
// https://www.flysfo.com/vi/node/15364
// https://www.enr.com/articles/40307-airporttransit-best-project---sfo-replacement-airport-traffic-control-tower
// https://www.architectmagazine.com/project-gallery/sfo-airport-traffic-control-tower_o/
// https://fentress-studios.com/project/sfo-air-traffic-control-tower/

import { ModelKit, type V3 } from './kit.ts';
import type { OriginalSpec } from './trains.ts';

const FT = 0.3048;
const TAU = 2 * Math.PI;
const CROWN = 221 * FT;
const SHAFT_Z = 5.7;
const SILL = 14.45;
const FALL = 147 * FT;
const ROWS = 34;
const COLUMNS = 72;

function point(t: number, r: number, h: number, z = 0): V3 {
  return [r * Math.sin(t), h, z + r * Math.cos(t)];
}

function ring(n: number, r: number, h: number, z = 0, slope = 0): V3[] {
  return Array.from({ length: n }, (_, i) => {
    const t = TAU * i / n;
    return point(t, r, h - slope * r * Math.cos(t), z);
  });
}

function paint(kit: ModelKit) {
  return {
    silver: kit.colour('silver', 0xe3e5e7),
    cheek: kit.colour('returns', 0xc3c9ce),
    rim: kit.colour('rim', 0xe0e2e3),
    rail: kit.colour('rail', 0xd0d6db),
    mullion: kit.colour('mullion', 0xb2bec3),
    trim: kit.colour('trim', 0x75818b),
    seal: kit.colour('seal', 0x20313e),
    louvers: kit.colour('louvers', 0x4b5962),
    glass: kit.colour('glass', 0x14353f),
    waterfall: kit.colour('waterfall', 0x87c1d9),
    roof: kit.colour('roof', 0xb4b9bb),
    concrete: kit.colour('concrete', 0xcbd0d1),
    skylight: kit.colour('skylight', 0x6d9aab),
    beacon: kit.colour('beacon', 0xe04125),
  };
}

type Paint = ReturnType<typeof paint>;

// The radius reaches a minimum well below mid-shaft. At the garage side the shell breaks
// into two fins. Its returns look into a deep slot with a much flatter curve of glass.
const radius = (h: number): number => 4.92 + 0.00576 * (h - 26.3) ** 2;
const opening = (h: number): number => 0.48 + 0.00021 * (h - 26.3) ** 2;
const glassZ = (h: number): number => SHAFT_Z + 3.72 + 0.0015 * (h - 26.3) ** 2;
const height = (row: number): number => SILL + FALL * row / ROWS;

function skin(h: number, column: number): V3 {
  const top = Math.min(h, height(ROWS));
  const a = opening(top);
  const t = Math.max(a, Math.min(TAU - a, TAU * column / COLUMNS + 0.024 * (top - 37)));
  // The last course finishes against the raked parapet.
  const y = h > top ? 60.18 - 0.98 * Math.cos(t) : top;
  return point(t, radius(y), y, SHAFT_Z);
}

function mix(a: V3, b: V3, f: number): V3 {
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

function facade(kit: ModelKit, p: Paint): void {
  // The rainscreen's joints wind up the tower. Clip each course to the fins. The long
  // ventilation grilles follow those same joints, three courses high under the cab.
  const grilles = new Set([14, 18, 23, 27, 32, 36, 40, 44, 49, 53, 57]);
  const parapet: V3[] = [], base: V3[] = [];
  for (let row = 0; row <= ROWS; row++) {
    const h = height(row), next = height(row + 1);
    for (let col = -1; col < COLUMNS + 1; col++) {
      const a = skin(h, col), b = skin(h, col + 1);
      const c = skin(next, col + 1), d = skin(next, col);
      const vent = grilles.has(col) && row >= 26 && row < 32;
      const slot = vent ? p.louvers : p.silver;
      // A joint disappearing into the slot part way up the course leaves a triangle.
      if (a[0] !== b[0] || a[2] !== b[2]) {
        kit.tri(0, slot, a, b, c);
        if (!row) base.push(a);
      }
      if (c[0] !== d[0] || c[2] !== d[2]) {
        kit.tri(0, slot, a, c, d);
        if (row === ROWS) parapet.push(d);
      }
    }
  }
  parapet.push(skin(height(ROWS + 1), COLUMNS + 1));
  // The two columns of panes meet at a narrow central vertical seal. Metal returns are
  // folded back at the leading edge and recessed on a shadow line next to the glass.
  function front(h: number): V3[] {
    const w = 0.3 * radius(h), z = glassZ(h);
    return [[-w, h, z], [-0.032, h, z], [0.032, h, z], [w, h, z]];
  }
  function fold(h: number, sign: number): V3[] {
    const tip = skin(h, sign < 0 ? COLUMNS + 1 : -1);
    const x = sign * 0.3 * radius(h), z = glassZ(h);
    const edge: V3 = [x + sign * 0.08, h, z + 0.074];
    return [[x, h, z], edge, mix(edge, tip, 0.96), tip];
  }
  // The underside of the projecting skin is visible when the terminal is cut away.
  base.push(...fold(SILL, -1).reverse(), ...front(SILL).slice(1, 3), ...fold(SILL, 1).slice(0, -1));
  for (let i = 0; i < base.length; i++) kit.tri(0, p.trim, [0, SILL, SHAFT_Z], base[(i + 1) % base.length], base[i]);
  for (let row = 0; row < ROWS; row++) {
    const h = height(row), next = height(row + 1);
    const a = front(h), b = front(next);
    for (let i = 0; i < 3; i++) kit.quad(0, i === 1 ? p.seal : p.waterfall, a[i], a[i + 1], b[i + 1], b[i]);
    for (const sign of [-1, 1]) {
      const lower = fold(h, sign), upper = fold(next, sign);
      for (const [i, slot] of [p.seal, p.cheek, p.rail].entries()) {
        const j = i + 1;
        if (sign > 0) kit.quad(0, slot, lower[i], lower[j], upper[j], upper[i]);
        else kit.quad(0, slot, lower[j], lower[i], upper[i], upper[j]);
      }
      // Inner anchor covers. Spacing follows the changing depth of the return.
      if (row % 2 === 1) {
        const stud = mix(lower[1], lower[2], 0.62);
        kit.cylinder(0, p.trim, stud, [stud[0] - sign * 0.046, h, stud[2] + 0.042], 0.035, 6);
      }
    }
    if (row) {
      const w = a[3][0], z = a[3][2];
      kit.box(0, p.seal, [-w, h - 0.026, z - 0.026], [w, h + 0.026, z + 0.044]);
    }
  }
  // Close the raked parapet against a flat, recessed service deck. At the notch close
  // the two raised tips separately so the waterfall stops at a level lintel.
  const top = height(ROWS);
  const left = fold(top, -1).reverse(), right = fold(top, 1);
  for (let i = 0; i < 2; i++) {
    kit.tri(0, p.rail, left[i], left[i + 1], parapet.at(-1)!);
    kit.tri(0, p.rail, right[i + 1], right[i + 2], parapet[0]);
  }
  const boundary = [...parapet, ...left.slice(2), ...front(top).slice(1, 3), ...right.slice(0, 2)];
  const deck: V3 = [0, 59.04, SHAFT_Z];
  const inset = boundary.map((a): V3 => [a[0] * 0.979, a[1], SHAFT_Z + 0.979 * (a[2] - SHAFT_Z)]);
  const foot = inset.map(([x, , z]): V3 => [x, deck[1], z]);
  for (let i = 0; i < boundary.length; i++) {
    const j = (i + 1) % boundary.length;
    kit.quad(0, p.rail, boundary[i], boundary[j], inset[j], inset[i]);
    kit.quad(0, p.trim, inset[i], inset[j], foot[j], foot[i]);
    kit.tri(0, p.roof, deck, foot[i], foot[j]);
  }
}

function cab(kit: ModelKit, p: Paint): void {
  const n = 24;
  const rake = 25 * TAU / 360;
  const low = 61.45;
  const high = low + 11 * FT * Math.cos(rake);
  const sill = 4.91;
  // Account for the difference between the radius at a corner and the apothem:
  // the rake is measured perpendicular to the centre of the pane.
  const head = sill + 11 * FT * Math.sin(rake) / Math.cos(Math.PI / n);
  const a = ring(n, sill, low), b = ring(n, head, high);
  kit.loft(0, [ring(n, 4.52, 58.98), ring(n, 4.52, 61.19), ring(n, sill, low - 0.1), a],
    i => [p.trim, p.rail, p.seal][i]);
  kit.loft(0, [a, b], () => p.glass);
  for (let i = 0; i < n; i++) {
    const next = TAU * (i + 1) / n;
    // Butt-glazed joints and narrow bright edge caps on the exposed cab.
    const t = TAU * i / n;
    kit.tri(0, p.trim, [0, 58.98, 0], point(next, 4.52, 58.98), point(t, 4.52, 58.98));
    kit.tri(0, p.seal, [0, high, 0], b[i], b[(i + 1) % n]);
    kit.cylinder(0, p.seal, a[i], b[i], 0.044, 6);
    kit.cylinder(0, p.mullion, point(t, sill + 0.039, low), point(t, head + 0.039, high), 0.02, 5);
  }
  // Raked silver fascia above a recessed black soffit and a sloping roof membrane.
  const r = 7.42, pitch = 0.094;
  const y = CROWN - pitch * r;
  const edge = (r: number, drop: number): V3[] => ring(n * 2, r, y - drop, 0, pitch);
  kit.loft(0, [
    ring(n * 2, head - 0.08, high - 0.016), ring(n * 2, head + 0.09, high + 0.08),
    ring(n * 2, head + 0.18, high + 0.08), edge(r, 0.07), edge(r, 0),
    edge(r - 0.18, 0), edge(r - 0.18, 0.24),
  ], i => [p.seal, p.trim, p.rim, p.rail, p.rail, p.trim][i], [p.seal, p.roof]);

  const roof = (z: number): number => y - 0.24 - pitch * z;
  // A service hatch, plant housings, a ladder and the feed tray under the aerials.
  kit.box(0, [p.trim, p.rail, p.trim], [-1.38, roof(1.2) - 0.05, -1.2], [1.38, y + 0.28, 1.2]);
  kit.box(0, p.roof, [-1.12, y + 0.28, -0.76], [0.6, y + 0.36, 0.76]);
  for (let i = 0; i < 7; i++) kit.box(0, p.trim, [-1, y + 0.36, -0.62 + 0.19 * i], [0.5, y + 0.39, -0.58 + 0.19 * i]);
  for (const sign of [-1, 1]) {
    const x = 2.54 * sign;
    kit.box(0, [p.trim, p.rail, p.trim], [x - 0.66, roof(1.8) - 0.06, -1.8], [x + 0.66, y + 0.4, 1.8]);
    for (const z of [-1.07, 0, 1.07]) {
      kit.cylinder(0, [p.roof, p.louvers], [x, y + 0.38, z], [x, y + 0.49, z], 0.41, 12);
      kit.cylinder(0, p.rail, [x, y + 0.48, z], [x, y + 0.53, z], 0.105, 8);
    }
  }
  for (const x of [-0.35, 0.35]) kit.cylinder(0, p.rail, [x, roof(1.2) + 0.1, 1.2], [x, roof(6) + 0.1, 6], 0.047, 6);
  for (let i = 0; i < 11; i++) {
    const z = 1.35 + i * 0.42;
    kit.cylinder(0, p.trim, [-0.35, roof(z) + 0.1, z], [0.35, roof(z) + 0.1, z], 0.04, 6);
  }
  const heights = [2.9, 1.1, 3.4, 2.15, 4.1, 0.94, 2.85, 1.32, 3.6, 0.9, 2.2, 3.1, 1.1, 3.3, 1.08, 2.94];
  heights.forEach((length, i) => {
    const [x, , z] = point(TAU * i / heights.length + 0.12, 5.41, 0);
    const base = roof(z), h = base + length;
    kit.cylinder(0, p.trim, [x, base - 0.05, z], [x, base + 0.34, z], 0.17, 8);
    kit.cylinder(0, p.rail, [x, base + 0.34, z], [x, h - 0.42, z], 0.044, 6);
    kit.cylinder(0, p.trim, [x, h - 0.42, z], [x, h, z], 0.028, 6);
    if (i === 4 || i === 8) kit.cylinder(0, p.beacon, [x, h, z], [x, h + 0.13, z], 0.075, 8);
    const next = point(TAU * (i + 1) / heights.length + 0.12, 5.41, 0);
    kit.cylinder(0, p.trim, [x, base + 0.09, z], [next[0], roof(next[2]) + 0.09, next[2]], 0.063, 6);
  });
}

/** The exposed crescent of roof in front of the cab. The paired maintenance booms
 * pivot on posts, each stayed to the top of its post, with a travelling hoist. */
function terrace(kit: ModelKit, p: Paint): void {
  const floor = 59.04;
  for (const sign of [-1, 1]) {
    const x = 5.88 * sign;
    kit.box(0, [p.trim, p.rail, p.trim], [x - 0.78, floor - 0.03, 3.3], [x + 0.78, floor + 0.62, 5.65]);
    for (let i = 0; i < 7; i++) {
      const z = 3.46 + 0.29 * i;
      kit.box(0, p.trim, [x - 0.6, floor + 0.62, z], [x + 0.6, floor + 0.67, z + 0.11]);
    }
    const z = 6.62;
    kit.cylinder(0, p.trim, [x, floor, z], [x, 60.1, z], 0.44, 10);
    kit.box(0, p.rail, [x - 0.15, 60.1, z - 0.15], [x + 0.15, 63.98, z + 0.15]);
    kit.box(0, p.rail, [x - 0.11, 62.28, z - 0.64], [x + 0.11, 62.54, 14.18]);
    kit.cylinder(0, p.trim, [x, 63.88, z], [x, 62.47, 14.08], 0.035, 6);
    kit.cylinder(0, p.rail, [x, 61.32, z], [x, 62.36, z + 1.32], 0.074, 6);
    kit.box(0, p.trim, [x - 0.17, 62.13, 13.84], [x + 0.17, 62.57, 14.13]);
    kit.cylinder(0, p.seal, [x, 61.01, 13.96], [x, 62.13, 13.96], 0.018, 5);
    kit.cylinder(0, p.trim, [x, 60.78, 13.96], [x, 61.01, 13.96], 0.073, 6);
  }
  // Handrail along the exposed side of the walking route around the cab.
  for (let i = -10; i <= 10; i++) {
    const t = TAU * i / 36;
    kit.cylinder(0, p.trim, point(t, 5.35, floor), point(t, 5.35, floor + 1.08), 0.033, 5);
    if (i > -10) for (const dy of [0.54, 1.08]) {
      kit.cylinder(0, p.rail, point(t - TAU / 36, 5.35, floor + dy), point(t, 5.35, floor + dy), 0.03, 5);
    }
  }
}

function podium(kit: ModelKit, p: Paint): void {
  // Concrete core inside the three-storey connector. The low flashing and glazed
  // light well sit on the mapped T2 roof, higher than the section's podium.
  const courses = [0, 4.58, 4.69, 9.17, 9.28, 13.86, SILL];
  kit.loft(0, courses.map(h => ring(48, 4.72, h, SHAFT_Z)), i => i % 2 ? p.trim : p.concrete, [p.concrete, p.trim]);
  for (const h of [0, 4.69, 9.28]) {
    kit.box(0, p.trim, [-1.06, h, SHAFT_Z + 4.54], [1.06, h + 2.36, SHAFT_Z + 4.78]);
    for (const x of [-0.49, 0.49]) {
      kit.box(0, p.rail, [x - 0.46, h + 0.04, SHAFT_Z + 4.78], [x + 0.46, h + 2.26, SHAFT_Z + 4.81]);
      kit.box(0, p.seal, [x - 0.13, h + 1.36, SHAFT_Z + 4.81], [x + 0.13, h + 1.86, SHAFT_Z + 4.83]);
    }
  }
  const foot = ring(72, 5.55, 19.94, SHAFT_Z);
  kit.loft(0, [foot, ring(72, 5.55, 20.11, SHAFT_Z), ring(72, 4.8, 20.16, SHAFT_Z), ring(72, 4.8, 19.94, SHAFT_Z), foot],
    i => i === 1 ? p.rail : p.trim);
  const back = 10.5, front = 18.75;
  kit.box(0, [p.trim, p.skylight, p.rail], [-6.3, 19.97, back], [6.3, 20.21, front]);
  for (let i = -4; i <= 4; i++) {
    const x = i * 1.57;
    kit.box(0, p.rail, [x - 0.042, 20.2, back], [x + 0.042, 20.31, front]);
  }
  for (let i = 0; i <= 6; i++) {
    const z = back + i * (front - back) / 6;
    kit.box(0, p.rail, [-6.3, 20.19, z - 0.04], [6.3, 20.3, z + 0.04]);
  }
}

function sfoTower(): ModelKit {
  const kit = new ModelKit();
  const p = paint(kit);
  podium(kit, p);
  facade(kit, p);
  terrace(kit, p);
  cab(kit, p);
  return kit;
}

export const LANDMARK_MODELS: OriginalSpec[] = [{ id: 'sfo-control-tower', name: 'SFO Control Tower', category: 'building', build: sfoTower }];
