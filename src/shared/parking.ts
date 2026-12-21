// Where cars stand in a car park. The map gives each car park as an outline and little else: of
// the 169 here, 19 have a road drawn through them. So the stalls are laid out by rule, as a car
// park is painted: double rows nose to nose along the lot's long side, an aisle between each pair,
// a cross aisle every so many stalls, and no stall where it, or the aisle it opens onto, would be
// off the lot, on a road, in a building, on an apron or on a patch of something else drawn over
// the lot. Worked out from the layout alone, so the same for the renderer, which parks cars in a
// share of them (src/render/static/parked-cars.ts), and for the tests that hold it to the lots.
// The roof of a multi-storey car park is a lot as well, but what its stalls are depends on how the
// building is drawn, so those are made beside the drawing (src/render/static/garage-decks.ts).

import { finishBuild } from './build-steps.ts';
import type { Layout, PolygonData } from './layout.ts';
import { roadWidth } from './road-spec.ts';
import { CAR_PAINT, PLAIN_PAINTS, PLAIN_SHARE } from './vehicle-paint.ts';

export interface Stall {
  /** The middle of the stall. */
  x: number;
  y: number;
  /** The way a car that drove in nose first faces, radians from east. */
  heading: number;
  /** Its width and depth where they are not STALL's: a stall painted on a car park's deck is its model's. */
  width?: number;
  depth?: number;
}

export const STALL = {
  /** A stall's width and depth, and the width of the aisle two rows open onto, metres. */
  width: 2.7,
  depth: 5.2,
  aisle: 6.8,
  /** Stalls in a row between cross aisles. */
  run: 24,
  /** Metres a stall keeps from the edge of its lot, and from the edge of a road through it. */
  edge: 0.6,
} as const;

/** What stands on a lot besides its stalls. */
export interface Ground {
  /** Is something here that a car can neither park on nor drive over: a building, grass, an apron? */
  solid(x: number, y: number): boolean;
  /** Is this a road, where a car may drive but not park? */
  road(x: number, y: number): boolean;
}

const OPEN: Ground = { solid: () => false, road: () => false };
/** Of the ways of setting the rows across a lot, how many of the best by the outline alone are tried against what stands on it. */
const TRIED = 2;
/** Metres within which a stall's edge and the lot's are the same line. */
const TOUCHING = 1e-6;
/** Fewest stalls side by side that are worth painting. */
const LEAST_TOGETHER = 3;

function inRing(ring: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const yi = ring[i + 1];
    const yj = ring[j + 1];
    if (yi > y !== yj > y && x < ((ring[j] - ring[i]) * (y - yi)) / (yj - yi) + ring[i]) inside = !inside;
  }
  return inside;
}

export function inPolygon(poly: PolygonData, x: number, y: number): boolean {
  if (!inRing(poly.outer, x, y)) return false;
  for (const hole of poly.holes ?? []) if (inRing(hole, x, y)) return false;
  return true;
}

/**
 * The direction a lot's rows run, radians from east: the one most of its outline runs along or
 * square to, by length, taken along the lot's longer side.
 */
export function rowDirection(outer: readonly number[]): number {
  const edges: [number, number][] = [];
  for (let i = 0, j = outer.length - 2; i < outer.length; j = i, i += 2) {
    const dx = outer[i] - outer[j];
    const dy = outer[i + 1] - outer[j + 1];
    const length = Math.hypot(dx, dy);
    if (length > 1) edges.push([Math.atan2(dy, dx), length]);
  }
  let best = 0;
  let most = -1;
  for (const [angle] of edges) {
    let score = 0;
    for (const [other, length] of edges) score += length * Math.cos(2 * (other - angle)) ** 4;
    if (score > most + 1e-9) {
      most = score;
      best = angle;
    }
  }
  // Along the longer of the lot's two extents in that frame.
  const c = Math.cos(best);
  const s = Math.sin(best);
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < outer.length; i += 2) {
    const u = outer[i] * c + outer[i + 1] * s;
    const v = -outer[i] * s + outer[i + 1] * c;
    [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
  }
  const along = u1 - u0 >= v1 - v0 ? best : best + Math.PI / 2;
  // One answer for a direction and its reverse.
  return ((along % Math.PI) + Math.PI) % Math.PI;
}

/**
 * The stalls of one lot: double rows along its long side, each pair either side of an aisle. The
 * rows are set across the lot whichever way fits the most: against one long edge or the other,
 * with a row or with an aisle along it, or a third of a pair in from there.
 *
 * A stall is kept when its whole rectangle and a margin round it are on the lot, when the full
 * width of the aisle in front of it is, and when nothing of `ground` is in either.
 */
export function layOutStalls(poly: PolygonData, ground: Ground = OPEN): Stall[] {
  const angle = rowDirection(poly.outer);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  // The lot's outline, holes and all, in the rows' own frame: u along them, v across.
  const rings = [poly.outer, ...(poly.holes ?? [])].map((ring) => {
    const turned = new Array<number>(ring.length);
    for (let i = 0; i < ring.length; i += 2) {
      turned[i] = ring[i] * c + ring[i + 1] * s;
      turned[i + 1] = -ring[i] * s + ring[i + 1] * c;
    }
    return turned;
  });
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < rings[0].length; i += 2) [u0, u1, v0, v1] = [Math.min(u0, rings[0][i]), Math.max(u1, rings[0][i]), Math.min(v0, rings[0][i + 1]), Math.max(v1, rings[0][i + 1])];
  const { width, depth, aisle, run, edge } = STALL;
  const period = 2 * depth + aisle;
  const block = run * width + aisle;

  /** The stretches of u over which the lot's outline passes through the band of v from `lo` to `hi`. */
  const crossed = (from: number, to: number): number[] => {
    // A stall or an aisle that just touches the outline is on the lot.
    const [lo, hi] = [from + TOUCHING, to - TOUCHING];
    const spans: number[] = [];
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const [pu, pv, qu, qv] = [ring[j], ring[j + 1], ring[i], ring[i + 1]];
        if (Math.max(pv, qv) < lo || Math.min(pv, qv) > hi) continue;
        // The part of the edge within the band.
        let [t0, t1] = [0, 1];
        if (qv !== pv) {
          const [a, b] = [(lo - pv) / (qv - pv), (hi - pv) / (qv - pv)];
          [t0, t1] = [Math.max(0, Math.min(a, b)), Math.min(1, Math.max(a, b))];
        }
        const [ua, ub] = [pu + t0 * (qu - pu), pu + t1 * (qu - pu)];
        spans.push(Math.min(ua, ub), Math.max(ua, ub));
      }
    }
    return spans;
  };
  /** Where the line at `v` crosses the lot's outline, in order: the lot is between each odd crossing and the next. */
  const crossings = (v: number): number[] => {
    const at: number[] = [];
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const [pu, pv, qu, qv] = [ring[j], ring[j + 1], ring[i], ring[i + 1]];
        if (pv > v !== qv > v) at.push(pu + ((v - pv) * (qu - pu)) / (qv - pv));
      }
    }
    return at.sort((a, b) => a - b);
  };
  const inside = (at: readonly number[], u: number): boolean => {
    let count = 0;
    for (const x of at) if (x < u) count += 1;
    return count % 2 === 1;
  };
  const clear = (spans: readonly number[], from: number, to: number): boolean => {
    for (let i = 0; i < spans.length; i += 2) if (spans[i] < to - TOUCHING && spans[i + 1] > from + TOUCHING) return false;
    return true;
  };
  const solid = (u: number, v: number): boolean => ground.solid(u * c - v * s, u * s + v * c);
  const blocked = (u: number, v: number): boolean => {
    const x = u * c - v * s;
    const y = u * s + v * c;
    return ground.solid(x, y) || ground.road(x, y);
  };

  /** Fast stall count by outline alone without allocating Stall objects. */
  const countOutline = (phase: number): number => {
    let total = 0;
    const first = phase - Math.ceil((phase - (v0 - period)) / period) * period;
    for (let base = first; base < v1; base += period) {
      const vAisle = base + depth + aisle / 2;
      const aisleSpans = crossed(vAisle - aisle / 2 + 0.1, vAisle + aisle / 2 - 0.1);
      const aisleIn = crossings(vAisle);
      for (const side of [-1, 1]) {
        const vc = vAisle + side * (aisle / 2 + depth / 2);
        const spans = crossed(vc - depth / 2 - edge, vc + depth / 2 + edge);
        const within = crossings(vc);
        if (!within.length) continue;
        let runCount = 0;
        for (let j = 0; ; j += 1) {
          const uc = u0 + edge + Math.floor(j / run) * block + ((j % run) + 0.5) * width;
          if (uc > u1) break;
          if (j % run === 0) {
            if (runCount >= LEAST_TOGETHER) total += runCount;
            runCount = 0;
          }
          const ua = uc - width / 2;
          const ub = uc + width / 2;
          if (inside(within, uc) && clear(spans, ua - edge, ub + edge) && inside(aisleIn, uc) && clear(aisleSpans, ua, ub)) {
            runCount += 1;
          } else {
            if (runCount >= LEAST_TOGETHER) total += runCount;
            runCount = 0;
          }
        }
        if (runCount >= LEAST_TOGETHER) total += runCount;
      }
    }
    return total;
  };

  /** The stalls with the lower row of each pair starting at `phase` across the lot, a pair every `period`; with `checked`, clear of the ground's own things too. */
  const rows = (phase: number, checked: boolean): Stall[] => {
    const stalls: Stall[] = [];
    const first = phase - Math.ceil((phase - (v0 - period)) / period) * period;
    for (let base = first; base < v1; base += period) {
      const vAisle = base + depth + aisle / 2;
      const aisleSpans = crossed(vAisle - aisle / 2 + 0.1, vAisle + aisle / 2 - 0.1);
      const aisleIn = crossings(vAisle);
      // Two rows either side of one aisle: the lower faces down, away from it, the upper faces up.
      for (const side of [-1, 1]) {
        const vc = vAisle + side * (aisle / 2 + depth / 2);
        const spans = crossed(vc - depth / 2 - edge, vc + depth / 2 + edge);
        const within = crossings(vc);
        if (!within.length) continue;
        // Stalls side by side are kept; one or two left on their own by what cut the row are not painted.
        let together: Stall[] = [];
        const keep = (): void => {
          if (together.length >= LEAST_TOGETHER) stalls.push(...together);
          together = [];
        };
        const va = vc - depth / 2;
        const vb = vc + depth / 2;
        const heading = angle + (side * Math.PI) / 2;
        for (let j = 0; ; j += 1) {
          const uc = u0 + edge + Math.floor(j / run) * block + ((j % run) + 0.5) * width;
          if (uc > u1) break;
          if (j % run === 0) keep();
          const ua = uc - width / 2;
          const ub = uc + width / 2;
          let fits = inside(within, uc) && clear(spans, ua - edge, ub + edge) && inside(aisleIn, uc) && clear(aisleSpans, ua, ub);
          if (fits && checked) {
            // Nothing of the ground's in the stall, at its corners, its sides' middles or a margin beyond its corners; nor in its aisle.
            fits =
              !blocked(uc, vc) && !blocked(ua, va) && !blocked(ub, va) && !blocked(ua, vb) && !blocked(ub, vb) && !blocked(ua, vc) && !blocked(ub, vc) &&
              !solid(ua - edge, va - edge) && !solid(ub + edge, va - edge) && !solid(ua - edge, vb + edge) && !solid(ub + edge, vb + edge) &&
              !solid(uc, vAisle) && !solid(uc, vAisle - side * (aisle / 2 - 0.5)) && !solid(uc, vAisle + side * (aisle / 2 - 0.5));
          }
          if (!fits) {
            keep();
            continue;
          }
          together.push({ x: uc * c - vc * s, y: uc * s + vc * c, heading });
        }
        keep();
      }
    }
    return stalls;
  };

  // A row against the lower edge, or the upper; an aisle along the lower edge, or the upper; and between.
  const phases = [v0 + edge, v1 - edge - period, v0 - depth, v1 - depth - aisle, v0 + edge + period / 3, v0 + edge + (2 * period) / 3];
  // By the outline alone first: only the two that fit the most are then held to the ground's things.
  const byOutline = phases.map((phase, index) => ({ phase, index, count: countOutline(phase) })).sort((p, q) => q.count - p.count || p.index - q.index);
  if (!byOutline[0].count) return [];
  let best: Stall[] = [];
  for (const candidate of ground === OPEN ? byOutline.slice(0, 1) : byOutline.slice(0, TRIED)) {
    const stalls = rows(candidate.phase, true);
    if (stalls.length > best.length) best = stalls;
  }
  return best;
}

/** Points in buckets on a grid, to ask quickly what is near a place. */
class Buckets<T> {
  private readonly cells = new Map<number, T[]>();
  private readonly size: number;

  constructor(size: number) {
    this.size = size;
  }

  private key(i: number, j: number): number {
    return (i + 32_768) * 65_536 + (j + 32_768);
  }

  add(x0: number, y0: number, x1: number, y1: number, item: T): void {
    for (let i = Math.floor(x0 / this.size); i <= Math.floor(x1 / this.size); i += 1) {
      for (let j = Math.floor(y0 / this.size); j <= Math.floor(y1 / this.size); j += 1) {
        const key = this.key(i, j);
        const cell = this.cells.get(key);
        if (cell) cell.push(item);
        else this.cells.set(key, [item]);
      }
    }
  }

  at(x: number, y: number): readonly T[] {
    return this.cells.get(this.key(Math.floor(x / this.size), Math.floor(y / this.size))) ?? NONE;
  }
}
const NONE: readonly never[] = [];

function boxOf(ring: readonly number[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, ring[i]), Math.min(y0, ring[i + 1]), Math.max(x1, ring[i]), Math.max(y1, ring[i + 1])];
  return [x0, y0, x1, y1];
}

export interface ParkingLot {
  /** Which of the layout's surfaces the lot is. */
  surface: number;
  name?: string;
  poly: PolygonData;
  stalls: Stall[];
  /**
   * Where people walk to from their cars, as points (x, y, x, y, ...): along the wall of the nearest
   * large building, or with none near, the one point of the lot nearest the terminals. The stalls
   * nearest them fill first.
   */
  doors: number[];
  /** Height of its ground, metres, where that is not the ground: the roof of a multi-storey car park. */
  h?: number;
  /** How full it is, as the least and most share of its stalls, where not FULLNESS: a roof is the last deck to fill. */
  full?: readonly [number, number];
  /** True where what the lot is drawn with paints its lines itself: the deck of a car park's model. */
  painted?: boolean;
  /** How far a car's end may stand out of its stall into the aisle, metres, where not OUT_MOST: lines painted shorter than a stall is. */
  out?: number;
}

/** A building this size or more on the ground, m², is somewhere people park to go to; and how near a lot it has to be, metres. */
const DESTINATION_AREA = 300;
const DESTINATION_WITHIN = 90;
/** Metres between the points taken along a destination's wall. */
const DOOR_EVERY = 4;

function areaOf(ring: readonly number[]): number {
  let twice = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) twice += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return Math.abs(twice) / 2;
}

/** Points every few metres along a ring. */
function along(ring: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [ring[j], ring[j + 1], ring[i], ring[i + 1]];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / DOOR_EVERY));
    for (let k = 0; k < steps; k += 1) out.push(ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps);
  }
  return out;
}

/** The least distance from a point to any of `points` (x, y, x, y, ...). */
function nearest(points: readonly number[], x: number, y: number): number {
  let least = Infinity;
  for (let i = 0; i < points.length; i += 2) {
    const dx = points[i] - x;
    const dy = points[i + 1] - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < least) least = d2;
  }
  return Math.sqrt(least);
}

/** Whether any point in `points` (x, y, x, y, ...) lies within `maxDistSq` squared distance of (x, y). */
function withinPointsSq(points: readonly number[], x: number, y: number, maxDistSq: number): boolean {
  for (let i = 0; i < points.length; i += 2) {
    const dx = points[i] - x;
    const dy = points[i + 1] - y;
    if (dx * dx + dy * dy <= maxDistSq) return true;
  }
  return false;
}

/**
 * For a layout, the way to say where people walk to from a set of stalls (a lot's `doors`): the
 * wall of the largest building within a short walk of one of them, `own` apart (the car park's own
 * building, for stalls on its roof); or with none, the stall nearest the terminals, where the bus
 * to them stops.
 */
export function doorFinder(layout: Pick<Layout, 'buildings' | 'terminals'>): (stalls: readonly Stall[], own?: PolygonData) => number[] {
  const destinations: { poly: PolygonData; box: [number, number, number, number]; area: number; wall: number[] }[] = [];
  const destination = (poly: PolygonData): void => {
    const area = areaOf(poly.outer);
    if (area >= DESTINATION_AREA) destinations.push({ poly, box: boxOf(poly.outer), area, wall: along(poly.outer) });
  };
  for (const b of layout.buildings.buildings) if (b.kind !== 'roof') destination(b.poly);
  for (const b of layout.terminals.buildings) destination(b.poly);
  let [tx, ty, tn] = [0, 0, 0];
  for (const b of layout.terminals.buildings) for (let i = 0; i < b.poly.outer.length; i += 2) [tx, ty, tn] = [tx + b.poly.outer[i], ty + b.poly.outer[i + 1], tn + 1];
  return (stalls, own) => {
    if (!stalls.length) return [];
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const stall of stalls) [x0, y0, x1, y1] = [Math.min(x0, stall.x), Math.min(y0, stall.y), Math.max(x1, stall.x), Math.max(y1, stall.y)];
    let wall: number[] | null = null;
    let largest = 0;
    const within = DESTINATION_WITHIN;
    const within2 = within * within;
    for (const d of destinations) {
      if (d.poly === own || d.area <= largest || d.box[0] > x1 + within || d.box[2] < x0 - within || d.box[1] > y1 + within || d.box[3] < y0 - within) continue;
      const bx0 = d.box[0] - within;
      const bx1 = d.box[2] + within;
      const by0 = d.box[1] - within;
      const by1 = d.box[3] + within;
      let hit = false;
      for (let i = 0; i < stalls.length; i += 1) {
        const st = stalls[i];
        if (st.x < bx0 || st.x > bx1 || st.y < by0 || st.y > by1) continue;
        if (withinPointsSq(d.wall, st.x, st.y, within2)) { hit = true; break; }
      }
      if (!hit) continue;
      largest = d.area;
      wall = d.wall;
    }
    if (wall) return wall;
    const [gx, gy] = tn ? [tx / tn, ty / tn] : [0, 0];
    let best = stalls[0];
    for (const stall of stalls) if ((stall.x - gx) ** 2 + (stall.y - gy) ** 2 < (best.x - gx) ** 2 + (best.y - gy) ** 2) best = stall;
    return [best.x, best.y];
  };
}

const lots = new WeakMap<object, ParkingLot[]>();

/**
 * Every mapped car park's stalls. A stall keeps off the roads on the ground (not those on bridges
 * over a lot), out of buildings other than open roofs, off the aprons and taxiways, and off any
 * smaller patch the map draws over its lot, another car park included: that one lays out its own.
 */
export function parkingLots(layout: Pick<Layout, 'land' | 'roads' | 'buildings' | 'terminals' | 'airfield'>): ParkingLot[] {
  return finishBuild(prepareLots(layout));
}

export function* prepareLots(layout: Pick<Layout, 'land' | 'roads' | 'buildings' | 'terminals' | 'airfield'>): Generator<void, ParkingLot[]> {
  const cached = lots.get(layout.land);
  if (cached) return cached;
  const CELL = 40;
  // Roads on the ground, piece by piece, each with half its width and a margin.
  const roads = new Buckets<[number, number, number, number, number]>(CELL);
  for (const e of layout.roads.edges) {
    if (e.bridge || e.tunnel) continue;
    const reach = roadWidth(e) / 2 + STALL.edge;
    for (let k = 0; k + 5 < e.pts.length; k += 3) {
      const [ax, ay, bx, by] = [e.pts[k], e.pts[k + 1], e.pts[k + 3], e.pts[k + 4]];
      roads.add(Math.min(ax, bx) - reach, Math.min(ay, by) - reach, Math.max(ax, bx) + reach, Math.max(ay, by) + reach, [ax, ay, bx, by, reach]);
    }
  }
  // Taxiways and stand lines likewise, as wide as an aircraft needs.
  for (const e of layout.airfield.edges) {
    const reach = 30;
    for (let k = 0; k + 3 < e.pts.length; k += 2) {
      const [ax, ay, bx, by] = [e.pts[k], e.pts[k + 1], e.pts[k + 2], e.pts[k + 3]];
      roads.add(Math.min(ax, bx) - reach, Math.min(ay, by) - reach, Math.max(ax, bx) + reach, Math.max(ay, by) + reach, [ax, ay, bx, by, reach]);
    }
  }
  const onRoad = (x: number, y: number): boolean => {
    const list = roads.at(x, y);
    for (let i = 0; i < list.length; i += 1) {
      const seg = list[i];
      const ax = seg[0], ay = seg[1], bx = seg[2], by = seg[3], reach = seg[4];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const dot = (x - ax) * dx + (y - ay) * dy;
      let ux: number;
      let uy: number;
      if (dot <= 0 || len2 === 0) {
        ux = x - ax;
        uy = y - ay;
      } else if (dot >= len2) {
        ux = x - bx;
        uy = y - by;
      } else {
        const t = dot / len2;
        ux = x - ax - t * dx;
        uy = y - ay - t * dy;
      }
      if (ux * ux + uy * uy < reach * reach) return true;
    }
    return false;
  };
  // What stands on the ground whatever the lot: buildings, terminals and aprons.
  const standing = new Buckets<{ poly: PolygonData; x0: number; y0: number; x1: number; y1: number }>(CELL);
  const stand = (poly: PolygonData): void => {
    const b = boxOf(poly.outer);
    standing.add(b[0], b[1], b[2], b[3], { poly, x0: b[0], y0: b[1], x1: b[2], y1: b[3] });
  };
  for (const b of layout.buildings.buildings) if (b.kind !== 'roof' && !(b.minHeight && b.minHeight > 2.5)) stand(b.poly);
  for (const b of layout.terminals.buildings) if (b.minHeight <= 2.5) stand(b.poly);
  for (const a of layout.airfield.aprons) stand(a.poly);
  const boxes = layout.buildings.boxes;
  for (let i = 0; i + 5 < boxes.length; i += 6) {
    const [x, y, hl, hw, heading] = [boxes[i], boxes[i + 1], boxes[i + 2], boxes[i + 3], boxes[i + 4]];
    const [c, s] = [Math.cos(heading), Math.sin(heading)];
    stand({ outer: [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].flatMap(([u, v]) => [x + u * c - v * s, y + u * s + v * c]) });
  }
  const doorsOf = doorFinder(layout);
  const surfaces = layout.land.surfaces;
  const boxes2 = surfaces.map((sf) => boxOf(sf.poly.outer));
  const result: ParkingLot[] = [];
  let batch = 0;
  for (const [index, surface] of surfaces.entries()) {
    if (surface.kind !== 'parking') continue;
    if (++batch % 24 === 0) yield;
    const [x0, y0, x1, y1] = boxes2[index];
    // Smaller patches drawn over this lot.
    const over: { poly: PolygonData; x0: number; y0: number; x1: number; y1: number }[] = [];
    for (let k = index + 1; k < surfaces.length; k += 1) {
      const bk = boxes2[k];
      if (bk[0] < x1 && bk[2] > x0 && bk[1] < y1 && bk[3] > y0) {
        over.push({ poly: surfaces[k].poly, x0: bk[0], y0: bk[1], x1: bk[2], y1: bk[3] });
      }
    }
    const ground: Ground = {
      road: onRoad,
      solid: (x, y) => {
        const list = standing.at(x, y);
        for (let i = 0; i < list.length; i += 1) {
          const item = list[i];
          if (x >= item.x0 && x <= item.x1 && y >= item.y0 && y <= item.y1 && inPolygon(item.poly, x, y)) return true;
        }
        for (let i = 0; i < over.length; i += 1) {
          const item = over[i];
          if (x >= item.x0 && x <= item.x1 && y >= item.y0 && y <= item.y1 && inPolygon(item.poly, x, y)) return true;
        }
        return false;
      },
    };
    const stalls = layOutStalls(surface.poly, ground);
    result.push({ surface: index, name: surface.name, poly: surface.poly, stalls, doors: doorsOf(stalls) });
  }
  lots.set(layout.land, result);
  return result;
}

// ---- the lines painted between them ----------------------------------------------------------

/** Width of a painted stall line, metres. */
export const LINE_WIDTH = 0.12;

/**
 * The lines painted on a lot, as segments (x0, y0, x1, y1, ...): one down each side of every
 * stall, the one between two stalls painted once.
 */
export function stallLines(lot: ParkingLot): number[] {
  const out: number[] = [];
  // Middles of the lines so far, by the metre square they are in: two stalls' shared side is one line.
  const painted = new Map<number, number[]>();
  const key = (i: number, j: number): number => (i + 32_768) * 65_536 + (j + 32_768);
  const { width, depth } = STALL;
  for (const stall of lot.stalls) {
    const [c, s] = [Math.cos(stall.heading), Math.sin(stall.heading)];
    const [wide, deep] = [stall.width ?? width, stall.depth ?? depth];
    for (const side of [-1, 1]) {
      const mx = stall.x - (s * side * wide) / 2;
      const my = stall.y + (c * side * wide) / 2;
      const [i, j] = [Math.floor(mx), Math.floor(my)];
      let there = false;
      for (let di = -1; di <= 1 && !there; di += 1) {
        for (let dj = -1; dj <= 1 && !there; dj += 1) {
          const cell = painted.get(key(i + di, j + dj));
          if (!cell) continue;
          for (let k = 0; k < cell.length; k += 2) if (Math.abs(cell[k] - mx) < 0.05 && Math.abs(cell[k + 1] - my) < 0.05) there = true;
        }
      }
      if (there) continue;
      const cell = painted.get(key(i, j));
      if (cell) cell.push(mx, my);
      else painted.set(key(i, j), [mx, my]);
      out.push(mx - (c * deep) / 2, my - (s * deep) / 2, mx + (c * deep) / 2, my + (s * deep) / 2);
    }
  }
  return out;
}

// ---- the cars in them ------------------------------------------------------------------------

export type ParkedKind = 'car' | 'suv' | 'van';

/**
 * What stands in a car park: Polyfork's cars (public/models), each at the size a real one of its
 * sort is, mirrors and all, and its share of the cars parked. The models are drawn chunkier than
 * that, so src/render/static/parked-cars.ts brings each to these numbers and test/parked-cars.test.ts
 * holds what is drawn to them.
 */
export interface ParkedModel {
  id: string;
  kind: ParkedKind;
  length: number;
  width: number;
  height: number;
  share: number;
}

export const PARKED_MODELS: readonly ParkedModel[] = [
  { id: 'compact-hatchback-386417', kind: 'car', length: 4, width: 1.87, height: 1.52, share: 0.16 },
  { id: 'town-car-56eeb6', kind: 'car', length: 4.85, width: 1.86, height: 1.44, share: 0.19 },
  { id: 'hatchback-80s-e95554', kind: 'car', length: 4.17, width: 1.81, height: 1.46, share: 0.11 },
  { id: 'station-wagon-70s-11d67b', kind: 'car', length: 4.93, width: 1.87, height: 1.46, share: 0.08 },
  { id: 'family-crossover-suv-42027f', kind: 'suv', length: 4.4, width: 2.04, height: 1.98, share: 0.26 },
  { id: 'pickup-truck-a34bf2', kind: 'suv', length: 5.12, width: 1.96, height: 1.89, share: 0.1 },
  { id: 'family-minivan-924de0', kind: 'van', length: 4.99, width: 2.05, height: 1.75, share: 0.08 },
  { id: 'boxy-delivery-van-a3ceae', kind: 'van', length: 5.16, width: 1.98, height: 2.41, share: 0.02 },
];

export interface ParkedCar {
  /** The lot it is in (the surface's place in the layout) and which of that lot's stalls. */
  lot: number;
  stall: number;
  /** Its middle, and the height of the ground it stands on. */
  x: number;
  y: number;
  h: number;
  /** The way it faces, radians from east: nose in, or backed in. */
  heading: number;
  /** Which of PARKED_MODELS it is. */
  model: number;
  /** Paint, sRGB hex. */
  colour: number;
}

/** Share of drivers who back in. */
const BACKED_IN = 0.16;
/** How full a lot is: between these shares of its stalls. */
const FULLNESS: [number, number] = [0.45, 0.9];
/**
 * How a lot fills. People take the stall nearest where they are going, give or take: RAGGED metres
 * either way from one part of a lot to another (over about PATCH metres), FUSSY from one driver to
 * the next. Of the stalls a lot has filled to, TAKEN are taken, the rest just left; beyond them a
 * few STRAGGLERS stand far out; and the edge between is EDGE of the lot's stalls deep either side.
 */
const PATCH = 45;
const RAGGED = 14;
const FUSSY = 4;
const TAKEN = 0.95;
const STRAGGLERS = 0.04;
const EDGE = 0.1;
/**
 * How a car stands in its stall: its leading end this far short of the stall's far line, metres,
 * but with its other end no more than OUT_MOST out in the aisle; this far off the middle, across;
 * and this far off straight, radians.
 */
const SHORT_OF_LINE: [number, number] = [0.15, 0.6];
export const OUT_MOST = 0.3;
const OFF_ACROSS = 0.18;
const OFF_STRAIGHT = 0.035;
/** A car takes a stall only if it is this much narrower than it, metres: room to open a door. */
const DOOR_ROOM = 0.2;

/** Whether a sort of car takes a stall of a size: narrow enough to open a door in, and short enough to stand no more than `out` out of. */
function fits(sort: ParkedModel, wide: number, deep: number, out: number): boolean {
  return sort.width <= wide - DOOR_ROOM && sort.length <= deep + out - SHORT_OF_LINE[0];
}

/** A number in [0, 1) from whole numbers, the same every time. */
function chance(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b) ^ Math.imul(c | 0, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4_294_967_296;
}

/** A number in [0, 1) that changes smoothly from place to place, over about `PATCH` metres. */
function patch(x: number, y: number, salt: number): number {
  const [gx, gy] = [x / PATCH, y / PATCH];
  const [ix, iy] = [Math.floor(gx), Math.floor(gy)];
  const [fx, fy] = [gx - ix, gy - iy];
  const [sx, sy] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
  const at = (i: number, j: number): number => chance(i, j, salt);
  return (at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx) * (1 - sy) + (at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx) * sy;
}

/**
 * The cars standing in the car parks. Each lot is full from where people walk to (`doors`) out to
 * a ragged edge, with a few cars beyond it; each car is pulled up short of its stall's far line, a
 * little off the middle and not quite straight. The same cars every time: nothing here is
 * simulated or changes with the hour.
 */
export function parkedCars(lots: readonly ParkingLot[]): ParkedCar[] {
  const cars: ParkedCar[] = [];
  for (const lot of lots) {
    const count = lot.stalls.length;
    if (!count) continue;
    const [least, most] = lot.full ?? FULLNESS;
    const out = lot.out ?? OUT_MOST;
    const fullness = least + (most - least) * chance(lot.surface, 0, 1);
    // The order the stalls are taken in, and each one's place in it as a share of the lot.
    const walk = lot.stalls.map((stall, index) => nearest(lot.doors, stall.x, stall.y) + RAGGED * (2 * patch(stall.x, stall.y, lot.surface) - 1) + FUSSY * (2 * chance(lot.surface, index, 10) - 1));
    const order = lot.stalls.map((_, index) => index).sort((a, b) => walk[a] - walk[b] || a - b);
    const place = new Array<number>(count);
    order.forEach((index, at) => {
      place[index] = at / count;
    });
    lot.stalls.forEach((stall, index) => {
      const t = Math.max(0, Math.min(1, (place[index] - fullness + EDGE) / (2 * EDGE)));
      const taken = TAKEN + (STRAGGLERS - TAKEN) * t * t * (3 - 2 * t);
      if (chance(lot.surface, index, 2) >= taken) return;
      // One of the sorts that fit the stall, by their shares of those that do.
      const wide = stall.width ?? STALL.width;
      const deep = stall.depth ?? STALL.depth;
      let fitting = 0;
      for (const sort of PARKED_MODELS) if (fits(sort, wide, deep, out)) fitting += sort.share;
      if (!fitting) return;
      const pick = chance(lot.surface, index, 3) * fitting;
      let model = -1;
      for (let k = 0, below = 0; k < PARKED_MODELS.length; k += 1) {
        if (!fits(PARKED_MODELS[k], wide, deep, out)) continue;
        model = k;
        below += PARKED_MODELS[k].share;
        if (pick < below) break;
      }
      const plain = chance(lot.surface, index, 4) < PLAIN_SHARE;
      const colour = CAR_PAINT[Math.floor(chance(lot.surface, index, 5) * (plain ? PLAIN_PAINTS : CAR_PAINT.length))];
      const backed = chance(lot.surface, index, 6) < BACKED_IN;
      const [c, s] = [Math.cos(stall.heading), Math.sin(stall.heading)];
      const { length, width } = PARKED_MODELS[model];
      // Pulled up short of the far line, but less so where that would leave its other end too far out.
      const short = Math.min(SHORT_OF_LINE[0] + (SHORT_OF_LINE[1] - SHORT_OF_LINE[0]) * chance(lot.surface, index, 7), deep + out - length);
      const ahead = deep / 2 - short - length / 2;
      // Not quite straight and off the middle, but with every corner clear of the lines either side: the
      // room there is goes first to how far its ends swing, then to how far off the middle it stands.
      const room = (wide - width - LINE_WIDTH) / 2;
      const askew = (2 * chance(lot.surface, index, 9) - 1) * Math.min(OFF_STRAIGHT, room / (length / 2));
      const across = (2 * chance(lot.surface, index, 8) - 1) * Math.min(OFF_ACROSS, room - (Math.abs(askew) * length) / 2);
      cars.push({
        lot: lot.surface,
        stall: index,
        x: stall.x + c * ahead - s * across,
        y: stall.y + s * ahead + c * across,
        h: lot.h ?? 0,
        heading: stall.heading + (backed ? Math.PI : 0) + askew,
        model,
        colour,
      });
    });
  }
  return cars;
}
