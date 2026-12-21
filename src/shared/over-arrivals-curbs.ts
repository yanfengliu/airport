// What lies over the terminals' arrivals curbs, which the Arrivals view leaves out.
//
// Each domestic terminal's arrivals curb runs at the ground under its departures roadway, and the
// International Terminal's under its upper roadway: the roads' decks, the sidewalks, islands and
// crosswalks along them and the skybridges from the garages lie over the curb's road and walks.
// Seen from above they hid everyone walking out to a ride and the cars waiting for them: found on
// 9 December, once the view followed what it follows onto each level, with a traveller followed
// out of baggage claim to Terminal 1's curb and the view on the top of the deck. So the Arrivals
// view leaves out what lies over that ground more than `CUT_ABOVE` over it, and what stands on
// what it leaves out: the vehicles on those decks and the people on those walks. The other views
// draw it all, as before.
//
// Pure geometry, with no three.js or DOM in it: the renderer leaves out what this says
// (src/render/static/cut-away.ts) and test/arrivals-curbs-seen.test.ts holds it.

import type { CurbCrosswalk, CurbDecks, CurbStrip, CurbStripSection } from './curb-decks.ts';
import { alongLine } from './curbs.ts';
import type { Building, RoadEdge } from './layout.ts';
import { DECK_THICKNESS, pavingPieces } from './paving.ts';
import { DECK_LIFT, ELEVATED_FROM, roadWidth } from './road-spec.ts';
import { mitredNormal } from './strip.ts';

/**
 * How far over an arrivals curb's ground, metres, and over the ground's surface where the curb is
 * sunk below it, what lies over it is left out: over the heads of those walking there and the roofs
 * of the cars, and under the decks over it, the lowest of which, the International Terminal's upper
 * roadway's, has its underside 3.4 m over the curb under it. What lies on the ground's surface over
 * a sunken curb is the ground's, opened over a road in a cutting (src/shared/road-cuttings.ts).
 */
export const CUT_ABOVE = 2.5;
/** How far under or over the surface of what is left out, metres, something stands on it. */
const STANDS_UNDER = 1;
const STANDS_OVER = 1.5;
/** Side of the squares the pieces are filed under, metres. */
const BUCKET = 16;

/** A convex outline in plan, as x, y pairs, and how high it is: the ground's surface, or the lowest of what lies over it. */
export interface Piece {
  ring: number[];
  h: number;
}

/** A piece of what is left out, and the heights of its surface, for what stands on it. */
interface Footing {
  ring: number[];
  low: number;
  high: number;
}

/** Use indices into a layout to preserve object keys when loading a prepared map. */
export type CurbMarks = ReturnType<typeof markCurbs>;

export interface OverArrivalsCurbs {
  /** The arrivals curbs' ground, as triangles: their sidewalks, islands and crosswalks, and their roads' paving along the curb. */
  ground: readonly Piece[];
  /** For each road on a deck over that ground, by its place in the list of roads: for each stretch between two of its points, 1 if it is left out. */
  segments: ReadonlyMap<number, Uint8Array>;
  /** For each sidewalk or island over that ground: for each stretch between two of its sections, 1 if it is left out. */
  strips: ReadonlyMap<CurbStrip, Uint8Array>;
  /** The crosswalks painted on a stretch of deck that is left out. */
  crosswalks: ReadonlySet<CurbCrosswalk>;
  /** The buildings over that ground: the skybridges from the garages. */
  buildings: ReadonlySet<Building>;
  /** Whether a convex outline in plan, its lowest point `low` metres up, lies over some of that ground more than `CUT_ABOVE` over it and over the ground's surface. */
  over(ring: readonly number[], low: number): boolean;
  /** Whether something standing at (x, y), `z` metres up, stands on what is left out: a vehicle on a deck, a person on a walk. */
  standsOn(x: number, y: number, z: number): boolean;
}

/** A grid of squares, each listing the outlines whose boxes reach into it. */
class Buckets<T extends { ring: readonly number[] }> {
  private readonly cells = new Map<number, T[]>();

  constructor(items: readonly T[]) {
    items.forEach((item) => {
      const [x0, y0, x1, y1] = box(item.ring);
      for (let i = Math.floor(x0 / BUCKET); i <= Math.floor(x1 / BUCKET); i += 1) {
        for (let j = Math.floor(y0 / BUCKET); j <= Math.floor(y1 / BUCKET); j += 1) {
          const key = cellKey(i, j);
          const list = this.cells.get(key);
          if (list) list.push(item);
          else this.cells.set(key, [item]);
        }
      }
    });
  }

  /** Each outline whose box reaches into a square that the box (x0, y0)-(x1, y1) reaches into, once. */
  near(x0: number, y0: number, x1: number, y1: number, each: (item: T) => boolean): boolean {
    const [i0, i1, j0, j1] = [Math.floor(x0 / BUCKET), Math.floor(x1 / BUCKET), Math.floor(y0 / BUCKET), Math.floor(y1 / BUCKET)];
    // One square, as for a point, asked of every vehicle and walker each frame drawn: nothing to
    // remember, and nothing made.
    if (i0 === i1 && j0 === j1) {
      const list = this.cells.get(cellKey(i0, j0));
      if (list) for (const item of list) if (each(item)) return true;
      return false;
    }
    const seen = new Set<T>();
    for (let i = i0; i <= i1; i += 1) {
      for (let j = j0; j <= j1; j += 1) {
        for (const item of this.cells.get(cellKey(i, j)) ?? []) {
          if (seen.has(item)) continue;
          seen.add(item);
          if (each(item)) return true;
        }
      }
    }
    return false;
  }
}

const cellKey = (i: number, j: number): number => (i + 4096) * 8192 + (j + 4096);

function box(ring: readonly number[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i]);
    x1 = Math.max(x1, ring[i]);
    y0 = Math.min(y0, ring[i + 1]);
    y1 = Math.max(y1, ring[i + 1]);
  }
  return [x0, y0, x1, y1];
}

/** Whether two convex outlines overlap by more than touching: neither lies wholly beyond a side of the other. */
export function convexOverlap(a: readonly number[], b: readonly number[]): boolean {
  for (const [p, q] of [
    [a, b],
    [b, a],
  ]) {
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      // Across the side from p[j] to p[i]: the outlines are apart if their spans across it do not meet.
      const nx = p[i + 1] - p[j + 1];
      const ny = p[j] - p[i];
      if (nx === 0 && ny === 0) continue;
      let [pMin, pMax, qMin, qMax] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let k = 0; k < p.length; k += 2) {
        const d = p[k] * nx + p[k + 1] * ny;
        pMin = Math.min(pMin, d);
        pMax = Math.max(pMax, d);
      }
      for (let k = 0; k < q.length; k += 2) {
        const d = q[k] * nx + q[k + 1] * ny;
        qMin = Math.min(qMin, d);
        qMax = Math.max(qMax, d);
      }
      const slack = 1e-9 * Math.hypot(nx, ny);
      if (pMax <= qMin + slack || qMax <= pMin + slack) return false;
    }
  }
  return true;
}

/** Whether (x, y) is inside a convex outline, either way round. */
function insideConvex(ring: readonly number[], x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const cross = (ring[i] - ring[j]) * (y - ring[j + 1]) - (ring[i + 1] - ring[j + 1]) * (x - ring[j]);
    if (cross === 0) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

/** The two triangles of a stretch between two sections of a sidewalk or island, and the stretch's outline. */
function stretchOutline(a: CurbStripSection, b: CurbStripSection): number[] {
  return [a.ax, a.ay, b.ax, b.ay, b.bx, b.by, a.bx, a.by];
}

/** A quadrilateral as its two triangles, each a convex outline. */
function triangles(quad: readonly number[]): number[][] {
  return [
    [quad[0], quad[1], quad[2], quad[3], quad[4], quad[5]],
    [quad[0], quad[1], quad[4], quad[5], quad[6], quad[7]],
  ];
}

/** The outline in plan of a crosswalk's paint across its road. */
function crosswalkOutline(cw: CurbCrosswalk): number[] {
  const [tx, ty] = [Math.cos(cw.heading), Math.sin(cw.heading)];
  const [rx, ry] = [ty, -tx];
  const [hl, hs] = [cw.width / 2, cw.span / 2];
  return [-1, 1, 1, -1].flatMap((a, k) => {
    const b = k < 2 ? -1 : 1;
    return [cw.x + tx * hl * b + rx * hs * a, cw.y + ty * hl * b + ry * hs * a];
  });
}

/**
 * The outline in plan of the stretch of a road's deck between its points k and k + 1, as wide as
 * the deck is drawn, its parapets and all (src/render/static/structures.ts).
 */
export function deckStretch(e: Pick<RoadEdge, 'pts' | 'cls' | 'lanes' | 'back'>, k: number): number[] {
  const half = roadWidth(e) / 2 + 0.25;
  const out: number[] = [];
  for (const [i, side] of [
    [k, 1],
    [k + 1, 1],
    [k + 1, -1],
    [k, -1],
  ] as const) {
    const [lx, ly] = mitredNormal(e.pts, 3, i);
    out.push(e.pts[i * 3] + lx * half * side, e.pts[i * 3 + 1] + ly * half * side);
  }
  return out;
}

/** Whether a polygon in plan (not always convex) and a convex outline overlap. */
function polygonMeetsConvex(polygon: readonly number[], convex: readonly number[]): boolean {
  if (!convexOverlap(box4(box(polygon)), convex)) return false;
  for (let i = 0; i < convex.length; i += 2) if (insidePolygon(polygon, convex[i], convex[i + 1])) return true;
  for (let i = 0; i < polygon.length; i += 2) if (insideConvex(convex, polygon[i], polygon[i + 1])) return true;
  for (let i = 0, j = polygon.length - 2; i < polygon.length; j = i, i += 2) {
    for (let k = 0, m = convex.length - 2; k < convex.length; m = k, k += 2) {
      if (segmentsCross(polygon[j], polygon[j + 1], polygon[i], polygon[i + 1], convex[m], convex[m + 1], convex[k], convex[k + 1])) return true;
    }
  }
  return false;
}

const box4 = ([x0, y0, x1, y1]: [number, number, number, number]): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];

function insidePolygon(ring: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [ring[j], ring[j + 1], ring[i], ring[i + 1]];
    if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx) inside = !inside;
  }
  return inside;
}

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * What lies over the arrivals curbs of `edges` (the curbs marked on them, src/shared/curbs.ts),
 * whose sidewalks, islands and crosswalks are `decks`: the stretches of the roads' decks, of the
 * sidewalks and islands and the crosswalks over them, and of `buildings` the ones raised over them.
 */
export function overArrivalsCurbs(edges: readonly RoadEdge[], decks: CurbDecks, buildings: readonly Building[] = [], saved?: CurbMarks): OverArrivalsCurbs & { marks: CurbMarks } {
  const ground = saved?.ground ?? curbGround(edges, decks);
  const groundBuckets = new Buckets(ground);
  const over = (ring: readonly number[], low: number): boolean => {
    const [x0, y0, x1, y1] = box(ring);
    return groundBuckets.near(x0, y0, x1, y1, (piece) => low > above(piece) && convexOverlap(piece.ring, ring));
  };

  const marks = saved ?? markCurbs(edges, decks, buildings, ground, groundBuckets, over);
  // These are keys in live maps. Use the current objects, not copies of their coordinates.
  const all = [...decks.sidewalks, ...decks.islands];
  const strips = new Map(Array.from(marks.strips, ([i, m]) => [all[i], m] as const));
  const crosswalks = new Set(Array.from(marks.crosswalks, i => decks.crosswalks[i]));
  const raised = new Set(Array.from(marks.raised, i => buildings[i]));
  const footingBuckets = new Buckets(marks.footings);
  const standsOn = (x: number, y: number, z: number): boolean =>
    footingBuckets.near(x, y, x, y, (f) => z >= f.low - STANDS_UNDER && z <= f.high + STANDS_OVER && insideConvex(f.ring, x, y));

  return { marks, ground, segments: marks.segments, strips, crosswalks, buildings: raised, over, standsOn };
}

/** How high something is to be over a piece of that ground to be over it. */
const above = (piece: Piece): number => Math.max(piece.h, 0) + CUT_ABOVE;

function curbGround(edges: readonly RoadEdge[], decks: CurbDecks) {
  // The ground: the walks of each arrivals curb and its road's paving from where its curb begins to where it ends.
  const ground: Piece[] = [];
  for (const strip of [...decks.sidewalks, ...decks.islands]) {
    if (strip.floor !== 'arrivals') continue;
    for (let k = 1; k < strip.sections.length; k += 1) {
      const [a, b] = [strip.sections[k - 1], strip.sections[k]];
      const h = Math.max(a.za, a.zb, b.za, b.zb);
      for (const ring of triangles(stretchOutline(a, b))) ground.push({ ring, h });
    }
  }
  for (const cw of decks.crosswalks) {
    if (cw.floor === 'arrivals') for (const ring of triangles(crosswalkOutline(cw))) ground.push({ ring, h: cw.z });
  }
  edges.forEach((e) => {
    const curb = e.curb;
    if (curb?.floor !== 'arrivals') return;
    const line = (e.mapped ?? e).pts;
    for (const piece of pavingPieces([e])) {
      // The paving's triangles, not the outlines round its ends, each that reaches into the curb.
      if (piece.length !== 12) continue;
      const along = [0, 4, 8].map((k) => alongLine(line, piece[k], piece[k + 1]));
      if (Math.max(...along) < curb.from || Math.min(...along) > curb.to) continue;
      ground.push({ ring: [piece[0], piece[1], piece[4], piece[5], piece[8], piece[9]], h: Math.max(piece[2], piece[6], piece[10]) });
    }
  });
  return ground;
}

function markCurbs(edges: readonly RoadEdge[], decks: CurbDecks, buildings: readonly Building[], ground: Piece[], buckets: Buckets<Piece>, over: OverArrivalsCurbs['over']) {
  const footings: Footing[] = [];
  const segments = new Map<number, Uint8Array>();
  edges.forEach((e, index) => {
    if (e.tunnel) return;
    const n = e.pts.length / 3;
    let marks: Uint8Array | null = null;
    for (let k = 0; k + 1 < n; k += 1) {
      const [z0, z1] = [e.pts[k * 3 + 2], e.pts[k * 3 + 5]];
      // Only a stretch drawn as a deck (src/render/static/roads.ts, `heightRuns`), under it all.
      if (z0 <= ELEVATED_FROM && z1 <= ELEVATED_FROM) continue;
      const ring = deckStretch(e, k);
      if (!over(ring, Math.min(z0, z1) - DECK_THICKNESS)) continue;
      marks ??= new Uint8Array(n - 1);
      marks[k] = 1;
      footings.push({ ring, low: Math.min(z0, z1), high: Math.max(z0, z1) + DECK_LIFT });
    }
    if (marks) segments.set(index, marks);
  });

  const strips = new Map<number, Uint8Array>();
  for (const [index, strip] of [...decks.sidewalks, ...decks.islands].entries()) {
    if (!strip.elevated) continue;
    let marks: Uint8Array | null = null;
    for (let k = 1; k < strip.sections.length; k += 1) {
      const [a, b] = [strip.sections[k - 1], strip.sections[k]];
      const outline = stretchOutline(a, b);
      const low = Math.min(...[a.bottomZ, b.bottomZ].map((z, i) => (Number.isFinite(z) ? z : Math.min(...(i ? [b.za, b.zb] : [a.za, a.zb])))));
      if (!triangles(outline).some((ring) => over(ring, low))) continue;
      marks ??= new Uint8Array(strip.sections.length - 1);
      marks[k - 1] = 1;
      for (const ring of triangles(outline)) footings.push({ ring, low: Math.min(a.za, a.zb, b.za, b.zb), high: Math.max(a.za, a.zb, b.za, b.zb) });
    }
    if (marks) strips.set(index, marks);
  }

  // A crosswalk goes with the stretch of deck it is painted on.
  const crosswalks = new Set<number>();
  for (const [index, cw] of decks.crosswalks.entries()) {
    const marks = segments.get(cw.innerEdge);
    if (!marks) continue;
    const e = edges[cw.innerEdge];
    let [nearest, least] = [-1, Infinity];
    for (let k = 0; k < marks.length; k += 1) {
      const [ax, ay, bx, by] = [e.pts[k * 3], e.pts[k * 3 + 1], e.pts[k * 3 + 3], e.pts[k * 3 + 4]];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((cw.x - ax) * dx + (cw.y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + dx * t - cw.x, ay + dy * t - cw.y);
      if (d < least) [nearest, least] = [k, d];
    }
    if (nearest >= 0 && marks[nearest]) crosswalks.add(index);
  }

  // A building raised off the ground over it: a skybridge from a garage.
  const raised = new Set<number>();
  for (const [index, b] of buildings.entries()) {
    const base = b.minHeight ?? 0;
    if (base <= ELEVATED_FROM) continue;
    const [x0, y0, x1, y1] = box(b.poly.outer);
    if (buckets.near(x0, y0, x1, y1, (piece) => base > above(piece) && polygonMeetsConvex(b.poly.outer, piece.ring))) {
      raised.add(index);
      // Its floor, for anyone on it.
      const ring = b.poly.outer;
      for (let i = 2; i + 3 < ring.length; i += 2) footings.push({ ring: [ring[0], ring[1], ring[i], ring[i + 1], ring[i + 2], ring[i + 3]], low: base, high: base });
    }
  }

  return { ground, footings, segments, strips, crosswalks, raised };
}
