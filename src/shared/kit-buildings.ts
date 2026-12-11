// Pure placement math for buildings from Polyfork's airport kit where the map has a building of
// their kind whose footprint is near enough their shape: a hangar, a cargo shed, a multi-storey
// car park or a fuel tank, fitted to the footprint's box and the mapped height. A car park's copies
// are laid over its footprint itself, not the box round it: what is round its outline, such as
// the arrivals curbs round the Domestic Garage, is out from under it. Zero three.js or DOM imports
// so both the renderer (src/render/static/kit-buildings.ts) and the simulation
// (src/shared/garage-decks.ts) compute identical placements.

import type { Building, Layout } from './layout.ts';

/** The kit's building for each mapped kind, how it is laid over a footprint, and what its front faces. */
export const KIT_BUILDINGS = {
  hangar: { id: 'maintenance-hangar-6fab99', lay: 'length', faces: 'taxiway' },
  cargo: { id: 'cargo-shed-bcb2a8', lay: 'bays', faces: 'taxiway' },
  garage: { id: 'multi-storey-car-park-021465', lay: 'grid', faces: 'road' },
  tank: { id: 'fuel-farm-tank-ed67f0', lay: 'one', faces: null },
} as const;
type KitKind = keyof typeof KIT_BUILDINGS;

/** How near a footprint must be to the model's shape: its area as a share of its box's, or of its circle's. */
export const RECTANGULAR = 0.85;
export const CIRCULAR = 0.8;
/**
 * How far a copy of the kit's car park may be cut back to lie within its footprint, along and
 * across, as a share of the model's own size: a copy that would be cut back further is left out.
 */
export const LEAST_SCALE = 0.6;

export interface KitPlacement {
  id: string;
  /** The building it stands in for. */
  building: Building;
  x: number;
  y: number;
  h: number;
  facing: number;
  /** Scale of the model across its front, up and front to back. */
  sx: number;
  sy: number;
  sz: number;
}

/** A model's box as converted: least x, y, z, then its size along each. */
export type KitBox = readonly number[];

function area(o: readonly number[]): number {
  let a = 0;
  for (let i = 0, j = o.length - 2; i < o.length; j = i, i += 2) a += o[j] * o[i + 1] - o[i] * o[j + 1];
  return Math.abs(a / 2);
}

/** The smallest box round a footprint: its middle, its long side's direction, length and width. */
export function footprintBox(o: readonly number[]): { x: number; y: number; angle: number; length: number; width: number } {
  let best = { x: 0, y: 0, angle: 0, length: 0, width: 0, area: Infinity };
  for (let i = 0, j = o.length - 2; i < o.length; j = i, i += 2) {
    const angle = Math.atan2(o[i + 1] - o[j + 1], o[i] - o[j]);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < o.length; k += 2) {
      const u = o[k] * c + o[k + 1] * s;
      const v = -o[k] * s + o[k + 1] * c;
      [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
    }
    const a = (u1 - u0) * (v1 - v0);
    if (a >= best.area) continue;
    const [mu, mv] = [(u0 + u1) / 2, (v0 + v1) / 2];
    const long = u1 - u0 >= v1 - v0;
    best = { x: mu * c - mv * s, y: mu * s + mv * c, angle: long ? angle : angle + Math.PI / 2, length: Math.max(u1 - u0, v1 - v0), width: Math.min(u1 - u0, v1 - v0), area: a };
  }
  return best;
}

/** Whether (x, y) lies inside a ring of x, y pairs. */
function inRing(ring: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    if (ring[i + 1] > y !== ring[j + 1] > y && x < ((ring[j] - ring[i]) * (y - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) inside = !inside;
  }
  return inside;
}

/** Whether the segments a–b and c–d cross, each strictly between its ends. */
function crossing(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (d === 0) return false;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
  return t > 0 && t < 1 && u > 0 && u < 1;
}

/**
 * How far a box may stand out of a ring and still be within it, metres. Every footprint's box has a
 * side along one of its outline's edges, and a copy laid to that side has it a rounding to one side
 * of the edge or the other.
 */
const NEAR = 1e-6;

/** Whether the box from (u0, v0) to (u1, v1) lies within a ring of u, v pairs, to within `NEAR`: its corners inside, and the ring neither in it nor across its sides. */
export function boxWithin(ring: readonly number[], u0: number, u1: number, v0: number, v1: number): boolean {
  [u0, u1, v0, v1] = [u0 + NEAR, u1 - NEAR, v0 + NEAR, v1 - NEAR];
  if (!inRing(ring, u0, v0) || !inRing(ring, u1, v0) || !inRing(ring, u1, v1) || !inRing(ring, u0, v1)) return false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [x, y, px, py] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
    if (x > u0 && x < u1 && y > v0 && y < v1) return false;
    if (crossing(px, py, x, y, u0, v0, u1, v0) || crossing(px, py, x, y, u1, v0, u1, v1) || crossing(px, py, x, y, u1, v1, u0, v1) || crossing(px, py, x, y, u0, v1, u0, v0)) return false;
  }
  return true;
}

/** How far apart the boxes of the least size are tried, when no box cut back by eighths is within the ring, metres. */
const STEP = 0.25;

/**
 * The most of the box from (u0, v0) to (u1, v1) that lies within a ring of u, v pairs, cut back
 * from its sides but no shorter than `length` along u nor `width` across: [u0, u1, v0, v1], or
 * null if there is no such box. The boxes cut back from each side by eighths of what may be cut
 * off along and across are tried, the largest first; if none is within the ring, every box of the
 * least size, `STEP` apart, the one nearest the middle first. The box found is then given back,
 * side by side, as far as it can be to within a millimetre.
 */
export function cutBack(ring: readonly number[], u0: number, u1: number, v0: number, v1: number, length: number, width: number): [number, number, number, number] | null {
  if (boxWithin(ring, u0, u1, v0, v1)) return [u0, u1, v0, v1];
  const [spareL, spareW] = [u1 - u0 - length, v1 - v0 - width];
  if (spareL < 0 || spareW < 0) return null;
  // Every box of the least size or more within the whole has this middle part of it within it.
  if (spareL < length && spareW < width && !boxWithin(ring, u0 + spareL, u1 - spareL, v0 + spareW, v1 - spareW)) return null;
  // Cut back by p eighths of what may be cut off along and q across, the largest first, and each
  // way of sharing those between the two sides.
  const [l, w, el, ew] = [u1 - u0, v1 - v0, spareL / 8, spareW / 8];
  const sizes: [number, number][] = [];
  for (let p = 0; p <= 8; p += 1) for (let q = 0; q <= 8; q += 1) sizes.push([p, q]);
  sizes.sort(([p, q], [r, s]) => (l - r * el) * (w - s * ew) - (l - p * el) * (w - q * ew));
  let best: [number, number, number, number] | null = null;
  search: for (const [p, q] of sizes) {
    for (let a = 0; a <= p; a += 1) {
      for (let c = 0; c <= q; c += 1) {
        if (!boxWithin(ring, u0 + a * el, u1 - (p - a) * el, v0 + c * ew, v1 - (q - c) * ew)) continue;
        best = [u0 + a * el, u1 - (p - a) * el, v0 + c * ew, v1 - (q - c) * ew];
        break search;
      }
    }
  }
  if (!best) {
    const steps = (spare: number): number[] => {
      const n = Math.ceil(spare / STEP);
      return Array.from({ length: n + 1 }, (_, k) => (k * spare) / Math.max(1, n));
    };
    const least: [number, number, number, number][] = [];
    for (const a of steps(spareL)) for (const c of steps(spareW)) least.push([u0 + a, u0 + a + length, v0 + c, v0 + c + width]);
    const [mu, mv] = [(u0 + u1) / 2, (v0 + v1) / 2];
    const off = (box: readonly number[]): number => Math.hypot((box[0] + box[1]) / 2 - mu, (box[2] + box[3]) / 2 - mv);
    least.sort((p, q) => off(p) - off(q));
    best = least.find((box) => boxWithin(ring, ...box)) ?? null;
  }
  if (!best) return null;
  const whole = [u0, u1, v0, v1];
  for (let pass = 0; pass < 2; pass += 1) {
    for (let side = 0; side < 4; side += 1) {
      // From where it is, within the ring, out towards the side of the whole box.
      const tried: [number, number, number, number] = [...best];
      tried[side] = whole[side];
      if (boxWithin(ring, ...tried)) {
        best[side] = whole[side];
        continue;
      }
      let [within, beyond] = [best[side], whole[side]];
      while (Math.abs(beyond - within) > 0.001) {
        tried[side] = (within + beyond) / 2;
        if (boxWithin(ring, ...tried)) within = tried[side];
        else beyond = tried[side];
      }
      best[side] = within;
    }
  }
  return best;
}

/**
 * Where each of the kit's buildings stands in for a mapped one, given each model's box, and which
 * mapped buildings they replace. A car park is laid in copies of the model side by side and end to
 * end over its footprint's box, each cut back to lie within the footprint's outline, and left out
 * where it would be cut back to less than `LEAST_SCALE` of the model.
 */
export function kitBuildings(layout: Pick<Layout, 'buildings' | 'airfield' | 'roads'>, boxes: ReadonlyMap<string, KitBox>): { placements: KitPlacement[]; replaced: Set<Building> } {
  // The way from a point to the nearest taxiway, or road, as a direction.
  const towards = (x: number, y: number, what: 'taxiway' | 'road'): number | null => {
    let best = Infinity;
    let way: number | null = null;
    const visit = (ax: number, ay: number, bx: number, by: number): void => {
      const dx = bx - ax;
      const dy = by - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      const [px, py] = [ax + dx * t, ay + dy * t];
      const d = Math.hypot(px - x, py - y);
      if (d < best) [best, way] = [d, Math.atan2(py - y, px - x)];
    };
    if (what === 'taxiway') {
      for (const e of layout.airfield.edges) if (e.kind !== 'rwy') for (let i = 2; i < e.pts.length; i += 2) visit(e.pts[i - 2], e.pts[i - 1], e.pts[i], e.pts[i + 1]);
    } else {
      for (const e of layout.roads.edges) for (let i = 3; i < e.pts.length; i += 3) visit(e.pts[i - 3], e.pts[i - 2], e.pts[i], e.pts[i + 1]);
    }
    return way;
  };
  const placements: KitPlacement[] = [];
  const replaced = new Set<Building>();
  for (const b of layout.buildings.buildings) {
    if (!(b.kind in KIT_BUILDINGS) || (b.minHeight ?? 0) > 0) continue;
    const kit = KIT_BUILDINGS[b.kind as KitKind];
    const box = boxes.get(kit.id);
    if (!box) continue;
    const o = b.poly.outer;
    const fit = footprintBox(o);
    const shape = kit.lay === 'one' ? area(o) / (Math.PI * (fit.length / 2) ** 2) : area(o) / (fit.length * fit.width);
    if (shape < (kit.lay === 'one' ? CIRCULAR : RECTANGULAR)) continue;
    const [mx, my, mz] = [box[3], box[4], box[5]];
    // The model's long side (its x, across its front) along the footprint's length.
    const along = kit.lay === 'grid' || kit.lay === 'bays' ? Math.max(1, Math.round(fit.length / mx)) : kit.lay === 'length' ? Math.max(1, Math.round(fit.length / fit.width / (mx / mz))) : 1;
    const across = kit.lay === 'grid' ? Math.max(1, Math.round(fit.width / mz)) : 1;
    const tileL = fit.length / along;
    const tileW = fit.width / across;
    // A tank as wide as its round footprint is across, on average.
    const [sx, sz] = kit.lay === 'one' ? [(fit.length + fit.width) / 2 / mx, (fit.length + fit.width) / 2 / mz] : [tileL / mx, tileW / mz];
    const sy = b.height > 0 ? b.height / my : 1;
    // The front faces one long side or the other: the one towards what it serves.
    const c = Math.cos(fit.angle);
    const s = Math.sin(fit.angle);
    let facing = fit.angle - Math.PI / 2;
    if (kit.faces) {
      const way = towards(fit.x, fit.y, kit.faces);
      if (way !== null && Math.cos(way - (fit.angle + Math.PI / 2)) > 0) facing = fit.angle + Math.PI / 2;
    }
    const fx = Math.cos(facing);
    const fy = Math.sin(facing);
    // The outline in the frame of its box: u along its length, v across.
    const ring: number[] = [];
    for (let k = 0; k < o.length; k += 2) ring.push((o[k] - fit.x) * c + (o[k + 1] - fit.y) * s, -(o[k] - fit.x) * s + (o[k + 1] - fit.y) * c);
    const laid = placements.length;
    for (let i = 0; i < along; i += 1) {
      for (let j = 0; j < across; j += 1) {
        let u = (i + 0.5) * tileL - fit.length / 2;
        let v = (j + 0.5) * tileW - fit.width / 2;
        let [ix, iz] = [sx, sz];
        if (kit.lay === 'grid') {
          const whole = [u - tileL / 2, u + tileL / 2, v - tileW / 2, v + tileW / 2] as const;
          const cut = cutBack(ring, ...whole, LEAST_SCALE * mx, LEAST_SCALE * mz);
          if (!cut) continue;
          if (cut.some((side, k) => side !== whole[k])) [u, v, ix, iz] = [(cut[0] + cut[1]) / 2, (cut[2] + cut[3]) / 2, (cut[1] - cut[0]) / mx, (cut[3] - cut[2]) / mz];
        }
        // The model's middle in its own frame, off its origin, turned as placed: model +x runs
        // along facing + 90°, +z along facing.
        const [ox, oz] = [(box[0] + mx / 2) * ix, (box[2] + mz / 2) * iz];
        const offX = Math.cos(facing + Math.PI / 2) * ox + fx * oz;
        const offY = Math.sin(facing + Math.PI / 2) * ox + fy * oz;
        const x = fit.x + c * u - s * v;
        const y = fit.y + s * u + c * v;
        placements.push({ id: kit.id, building: b, x: x - offX, y: y - offY, h: 0, facing, sx: ix, sy, sz: iz });
      }
    }
    // A footprint no copy fits in is drawn as mapped.
    if (placements.length > laid) replaced.add(b);
  }
  return { placements, replaced };
}
