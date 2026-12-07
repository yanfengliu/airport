// Terminal curbside structures: sidewalks, raised center islands, pedestrian crosswalks and
// parapet suppression, derived from the layout's marked curbs (curbs.ts), road paving (paving.ts)
// and terminal building outlines. Pure geometry (no three.js or DOM), shared by the renderer,
// simulation and tests.

import { flatRingDistance } from './geo.ts';
import type { IndoorFloor, Layout, PolygonData, RoadEdge, TerminalBuilding } from './layout.ts';
import { DECK_THICKNESS, type Paving, VEHICLE, pavingOf } from './paving.ts';
import { ELEVATED_FROM, pavedSides, roadWidth, surfaceHeight } from './road-spec.ts';
import { buildingStoreys, KERB_STEP } from './storeys.ts';

/** Raised concrete kerb step above the asphalt running surface, metres. */
export const KERB_RISE = 0.18;
/** Width of a painted pedestrian zebra crosswalk along the roadway, metres. */
export const CROSSWALK_WIDTH = 3.6;
/** Target spacing between crosswalks along a center island, metres (matches SFO vestibule bays). */
const CROSSWALK_SPACING = 34;
/** Minimum inset from each end of a center island before placing a crosswalk, metres. */
const CROSSWALK_INSET = 8;
/** Sampling step along a curb edge when tracing sidewalks and center islands, metres. */
const SAMPLE_STEP = 3;
/** Minimum continuous length for a sidewalk or center island strip, metres. */
const MIN_STRIP_LENGTH = 10;
/** Minimum clear width for a sidewalk or center island strip, metres. */
const MIN_SIDEWALK_WIDTH = 0.5;
const MAX_SIDEWALK_WIDTH = 43;
const MIN_ISLAND_WIDTH = 1.2;
/** Maximum perpendicular distance from an outer curb kerb to its inner curb kerb for a center island, metres. */
const MAX_ISLAND_WIDTH = 22;
/** Structural slab thickness for elevated pedestrian decks when thinner than a road deck is needed over roads below, metres. */
const PEDESTRIAN_SLAB = 0.65;
/** Margin from strip endpoints when probing `paving.clear`, avoiding miter corners at road joints, metres. */
const CLEAR_END_MARGIN = 0.4;

/** One cross-section of a sidewalk or center island ribbon, ordered along the road. */
export interface CurbStripSection {
  /** Distance along the driving edge where this cross-section sits, metres. */
  s: number;
  /** Point on the driving edge's right-hand kerb. */
  ax: number;
  ay: number;
  /** Surface height of the top of the kerb at A, metres. */
  za: number;
  /** Point on the far edge of the strip (building facade for a sidewalk, inner road left kerb for an island). */
  bx: number;
  by: number;
  /** Surface height at B, metres. */
  zb: number;
  /** Nominal roadway centerline z at this section (used for viaduct soffit height). */
  roadZ: number;
  /** Bottom z of the deck soffit at this section (elevated strips only; NaN on ground). */
  bottomZ: number;
  /** For islands: matched inner curb edge index and longitudinal distance along it. */
  innerEdge?: number;
  innerS?: number;
}

/** A continuous sidewalk or raised center island along a terminal curb. */
export interface CurbStrip {
  kind: 'sidewalk' | 'island';
  building: number;
  floor: IndoorFloor;
  /** Driving curb edge whose right-hand kerb forms edge A of this strip. */
  edge: number;
  elevated: boolean;
  /** Longitudinal span along `edge`, metres. */
  from: number;
  to: number;
  sections: CurbStripSection[];
}

/** A painted pedestrian crosswalk linking a center island to the terminal sidewalk across an inner roadway. */
export interface CurbCrosswalk {
  building: number;
  floor: IndoorFloor;
  /** The inner curb roadway crossed. */
  innerEdge: number;
  /** Distance along `innerEdge` where the crosswalk centre lies, metres. */
  innerS: number;
  /** The outer curb roadway whose island this crosswalk serves. */
  outerEdge: number;
  /** Centre of the crosswalk on the roadway. */
  x: number;
  y: number;
  /** Roadway running-surface height at the crosswalk. */
  z: number;
  /** Direction of traffic along `innerEdge`, radians. */
  heading: number;
  /** Distance across `innerEdge` between left (island) kerb and right (sidewalk) kerb, metres. */
  span: number;
  /** Width of the crosswalk along `innerEdge`, metres. */
  width: number;
  /** Curb-cut point on the center island edge. */
  islandPoint: [number, number];
  /** Curb-cut point on the terminal sidewalk edge. */
  sidewalkPoint: [number, number];
}

/** Intervals `[from, to]` (metres along a road edge) where a side parapet is omitted because a sidewalk or island meets it. */
export interface ParapetSuppression {
  left: [number, number][];
  right: [number, number][];
}

export interface CurbDecks {
  /** Role of each curb edge (by index in `edges`): `'inner'` beside the terminal or `'outer'` across a center island. */
  roles: Map<number, 'inner' | 'outer'>;
  sidewalks: CurbStrip[];
  islands: CurbStrip[];
  crosswalks: CurbCrosswalk[];
  /** Per-edge intervals where elevated highway parapets are suppressed because a sidewalk or island adjoins the kerb. */
  suppressParapet: Map<number, ParapetSuppression>;
}

/** Whether `(x, y, z)` lies within any painted pedestrian zebra crosswalk strip connecting a center island to a terminal sidewalk. */
export function isOnCurbCrosswalk(
  crosswalks: readonly CurbCrosswalk[],
  x: number,
  y: number,
  z: number,
): boolean {
  for (const cw of crosswalks) {
    if (Math.abs(z - cw.z) > 0.6) continue;
    const c = Math.cos(cw.heading);
    const s = Math.sin(cw.heading);
    const dx = x - cw.x;
    const dy = y - cw.y;
    const along = Math.abs(dx * c + dy * s);
    const across = Math.abs(-dx * s + dy * c);
    if (along <= cw.width / 2 + 0.5 && across <= cw.span / 2 + 1.4) return true;
  }
  return false;
}

interface SampledRoad {
  edge: number;
  e: RoadEdge;
  lefts: number[];
  rights: number[];
  cum: number[];
  /** Left kerb polyline [x0, y0, z0, ...] (exact edge of road surface). */
  leftEdge: number[];
  /** Right kerb polyline [x0, y0, z0, ...]. */
  rightEdge: number[];
}

function pointInRing(x: number, y: number, ring: readonly number[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function insidePoly(poly: PolygonData, x: number, y: number): boolean {
  if (!pointInRing(x, y, poly.outer)) return false;
  return !(poly.holes ?? []).some((h) => pointInRing(x, y, h));
}

function sampleEdgeAt(sr: SampledRoad, s: number): {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  leftHalf: number;
  rightHalf: number;
} {
  const { pts } = sr.e;
  const n = sr.cum.length;
  let seg = n - 2;
  for (let i = 0; i < n - 1; i += 1) {
    if (sr.cum[i + 1] >= s) {
      seg = i;
      break;
    }
  }
  const len = sr.cum[seg + 1] - sr.cum[seg];
  const t = len > 1e-9 ? Math.max(0, Math.min(1, (s - sr.cum[seg]) / len)) : 0;
  const i0 = seg * 3;
  const i1 = (seg + 1) * 3;
  const dx = pts[i1] - pts[i0];
  const dy = pts[i1 + 1] - pts[i0 + 1];
  const dl = Math.hypot(dx, dy) || 1;
  return {
    x: pts[i0] + dx * t,
    y: pts[i0 + 1] + dy * t,
    z: pts[i0 + 2] + (pts[i1 + 2] - pts[i0 + 2]) * t,
    tx: dx / dl,
    ty: dy / dl,
    leftHalf: sr.lefts[seg] + (sr.lefts[seg + 1] - sr.lefts[seg]) * t,
    rightHalf: sr.rights[seg] + (sr.rights[seg + 1] - sr.rights[seg]) * t,
  };
}

function buildSampledRoad(edge: number, e: RoadEdge): SampledRoad {
  const pts = e.pts;
  const n = pts.length / 3;
  const half = roadWidth(e) / 2;
  const sides = pavedSides(e);
  const lefts = sides ? sides.lefts : new Array<number>(n).fill(half);
  const rights = sides ? sides.rights : new Array<number>(n).fill(half);
  const cum = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i += 1) {
    cum[i] = cum[i - 1] + Math.hypot(pts[i * 3] - pts[(i - 1) * 3], pts[i * 3 + 1] - pts[(i - 1) * 3 + 1]);
  }
  const leftEdge = new Array<number>(n * 3);
  const rightEdge = new Array<number>(n * 3);
  for (let i = 0; i < n; i += 1) {
    const p = Math.max(0, i - 1);
    const q = Math.min(n - 1, i + 1);
    let tx = pts[q * 3] - pts[p * 3];
    let ty = pts[q * 3 + 1] - pts[p * 3 + 1];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    const lx = -ty;
    const ly = tx;
    leftEdge[i * 3] = pts[i * 3] + lx * lefts[i];
    leftEdge[i * 3 + 1] = pts[i * 3 + 1] + ly * lefts[i];
    leftEdge[i * 3 + 2] = pts[i * 3 + 2];
    rightEdge[i * 3] = pts[i * 3] - lx * rights[i];
    rightEdge[i * 3 + 1] = pts[i * 3 + 1] - ly * rights[i];
    rightEdge[i * 3 + 2] = pts[i * 3 + 2];
  }
  return { edge, e, lefts, rights, cum, leftEdge, rightEdge };
}

/** Ray (ox, oy) + t*(dx, dy) (t >= 0) against segment (ax, ay)-(bx, by). Returns { t, u } or null. */
function raySegment(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { t: number; u: number } | null {
  const sx = bx - ax;
  const sy = by - ay;
  const den = dx * sy - dy * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qx = ax - ox;
  const qy = ay - oy;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * dy - qy * dx) / den;
  if (t < 0 || u < -1e-6 || u > 1 + 1e-6) return null;
  return { t, u: Math.max(0, Math.min(1, u)) };
}

function nearestOnRing(x: number, y: number, ring: readonly number[]): [number, number, number] {
  let bestD = Infinity;
  let bx = x;
  let by = y;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const [ax, ay, dx, dy] = [ring[i], ring[i + 1], ring[j] - ring[i], ring[j + 1] - ring[i + 1]];
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    const px = ax + dx * t;
    const py = ay + dy * t;
    const d = Math.hypot(x - px, y - py);
    if (d < bestD) {
      bestD = d;
      bx = px;
      by = py;
    }
  }
  return [bx, by, bestD];
}

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const s1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const s2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const s3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const s4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return s1 * s2 < 0 && s3 * s4 < 0;
}

/** Merge overlapping or adjacent `[from, to]` intervals (within `gap` m). */
function mergeIntervals(list: [number, number][], gap = 0.5): [number, number][] {
  if (list.length <= 1) return list.slice();
  const sorted = [...list].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const last = out[out.length - 1];
    if (sorted[i][0] <= last[1] + gap) last[1] = Math.max(last[1], sorted[i][1]);
    else out.push([sorted[i][0], sorted[i][1]]);
  }
  return out;
}

/** Compute the elevated soffit bottom height at a pedestrian deck point without intruding on roads underneath. */
function soffitBottom(paving: Paving, ax: number, ay: number, bx: number, by: number, roadZ: number, topZ: number): number {
  let bottom = roadZ - DECK_THICKNESS;
  // Check samples along the interior of the cross-section for roads running underneath; keep at least VEHICLE + 0.15 m clearance.
  for (const t of [0.2, 0.5, 0.8]) {
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t;
    const under = paving.heights(x, y, 0.5);
    if (under && under.surface < topZ - 3.5) {
      bottom = Math.max(bottom, Math.min(topZ - PEDESTRIAN_SLAB, under.surface + VEHICLE + 0.2));
    }
  }
  return Math.min(bottom, topZ - 0.35);
}

/** Verify no road surface intrudes into the interior of a strip cross-section A -> B. */
function stripInteriorClear(
  paving: Paving,
  ax: number,
  ay: number,
  za: number,
  bx: number,
  by: number,
  zb: number,
  startMargin = CLEAR_END_MARGIN,
): boolean {
  const dist = Math.hypot(bx - ax, by - ay);
  if (dist <= startMargin + CLEAR_END_MARGIN) return true;
  const tMin = startMargin / dist;
  const tMax = 1 - CLEAR_END_MARGIN / dist;
  const steps = Math.max(2, Math.ceil((dist - startMargin - CLEAR_END_MARGIN) / 2.5));
  for (let i = 0; i <= steps; i += 1) {
    const t = tMin + ((tMax - tMin) * i) / steps;
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t;
    const z = za + (zb - za) * t;
    // Stay away from road surfaces at the same level; allow roads > 4.5 m below or decks > 2.4 m above.
    if (!paving.clear(x, y, z, 0.05)) return false;
  }
  return true;
}

/** Sample positions `s` along `[from, to]`, including every original polyline vertex inside the span. */
function samplePositions(sr: SampledRoad, from: number, to: number): number[] {
  const set: number[] = [from];
  for (const c of sr.cum) if (c > from + 0.25 && c < to - 0.25) set.push(c);
  set.push(to);
  set.sort((a, b) => a - b);
  const out: number[] = [set[0]];
  for (let i = 1; i < set.length; i += 1) {
    const prev = out[out.length - 1];
    const next = set[i];
    const span = next - prev;
    if (span < 0.25) continue;
    const n = Math.max(1, Math.ceil(span / SAMPLE_STEP));
    for (let k = 1; k <= n; k += 1) out.push(prev + (span * k) / n);
  }
  return out;
}

/** Split a list of cross-sections into clean non-crossing strips of at least `MIN_STRIP_LENGTH`. */
function splitStrips(
  kind: 'sidewalk' | 'island',
  building: number,
  floor: IndoorFloor,
  edge: number,
  elevated: boolean,
  candidates: (CurbStripSection | null)[],
  maxJumpB = 8,
): CurbStrip[] {
  const out: CurbStrip[] = [];
  let run: CurbStripSection[] = [];
  const flush = (): void => {
    if (run.length >= 2 && run[run.length - 1].s - run[0].s >= MIN_STRIP_LENGTH) {
      out.push({ kind, building, floor, edge, elevated, from: run[0].s, to: run[run.length - 1].s, sections: run });
    }
    run = [];
  };
  for (const sec of candidates) {
    if (!sec) {
      flush();
      continue;
    }
    const prev = run[run.length - 1];
    if (prev) {
      const jumpB = Math.hypot(sec.bx - prev.bx, sec.by - prev.by);
      const jumpA = Math.hypot(sec.ax - prev.ax, sec.ay - prev.ay);
      const crossed = segmentsCross(prev.ax, prev.ay, prev.bx, prev.by, sec.ax, sec.ay, sec.bx, sec.by);
      const backward = (sec.ax - prev.ax) * (sec.bx - prev.bx) + (sec.ay - prev.ay) * (sec.by - prev.by) < -0.5;
      if (crossed || backward || jumpB > Math.max(maxJumpB, jumpA * 3.5)) {
        flush();
      }
    }
    run.push(sec);
  }
  flush();
  return out;
}

/**
 * Compute all terminal curbside sidewalks, raised center islands, pedestrian crosswalks and
 * elevated-parapet suppressions from the fitted layout.
 */
export function buildCurbDecks(
  edges: readonly RoadEdge[],
  buildings: readonly TerminalBuilding[],
  paving: Paving = pavingOf(edges),
): CurbDecks {
  const storeys = buildingStoreys(buildings);
  const sampled = new Map<number, SampledRoad>();
  const curbEdges: number[] = [];
  /** Maximum road half-width incident on each road node (matches pavingOf's round end-cap radius). */
  const nodeHalf = new Map<number, number>();
  edges.forEach((e, k) => {
    const half = roadWidth(e) / 2;
    nodeHalf.set(e.a, Math.max(nodeHalf.get(e.a) ?? 0, half));
    nodeHalf.set(e.b, Math.max(nodeHalf.get(e.b) ?? 0, half));
    if (!e.curb) return;
    curbEdges.push(k);
    sampled.set(k, buildSampledRoad(k, e));
  });

  // ---- 1. Classify each curb edge as 'inner' (beside building) or 'outer' (across an island) ---
  const roles = new Map<number, 'inner' | 'outer'>();
  const byGroup = new Map<string, number[]>();
  for (const k of curbEdges) {
    const c = edges[k].curb!;
    const key = `${c.building}:${c.floor}`;
    const list = byGroup.get(key);
    if (list) list.push(k);
    else byGroup.set(key, [k]);
  }
  for (const k of curbEdges) {
    const sr = sampled.get(k)!;
    const c = sr.e.curb!;
    const siblings = (byGroup.get(`${c.building}:${c.floor}`) ?? []).filter((o) => o !== k);
    if (!siblings.length) {
      roles.set(k, 'inner');
      continue;
    }
    const b = buildings[c.building];
    let samples = 0;
    let outerHits = 0;
    for (let s = c.from + 2; s <= c.to - 2; s += 4) {
      const p = sampleEdgeAt(sr, s);
      const rx = p.ty;
      const ry = -p.tx;
      const ax = p.x + rx * p.rightHalf;
      const ay = p.y + ry * p.rightHalf;
      const [bx, by] = nearestOnRing(ax, ay, b.poly.outer);
      const dx = bx - p.x;
      const dy = by - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.5) continue;
      samples += 1;
      const ux = dx / dist;
      const uy = dy / dist;
      let hit = false;
      for (const sibId of siblings) {
        const sib = sampled.get(sibId)!;
        const sp = sib.e.pts;
        for (let i = 3; i < sp.length; i += 3) {
          const res = raySegment(p.x, p.y, ux, uy, sp[i - 3], sp[i - 2], sp[i], sp[i + 1]);
          if (res && res.t < dist) {
            const sz = sp[i - 1] + (sp[i + 2] - sp[i - 1]) * res.u;
            if (Math.abs(sz - p.z) < 2.5) {
              hit = true;
              break;
            }
          }
        }
        if (hit) break;
      }
      if (hit) outerHits += 1;
    }
    roles.set(k, samples > 0 && outerHits > samples * 0.3 ? 'outer' : 'inner');
  }

  const suppressParapet = new Map<number, ParapetSuppression>();
  const addSuppress = (edge: number, side: 'left' | 'right', from: number, to: number): void => {
    if (to <= from) return;
    let entry = suppressParapet.get(edge);
    if (!entry) suppressParapet.set(edge, (entry = { left: [], right: [] }));
    entry[side].push([from, to]);
  };

  // ---- 2. Center islands between each outer curb edge and its inner sibling(s) -----------------
  const islands: CurbStrip[] = [];
  for (const k of curbEdges) {
    if (roles.get(k) !== 'outer') continue;
    const sr = sampled.get(k)!;
    const c = sr.e.curb!;
    const inners = (byGroup.get(`${c.building}:${c.floor}`) ?? []).filter((o) => roles.get(o) === 'inner');
    if (!inners.length) continue;
    const elevated = sr.e.pts.some((v, idx) => idx % 3 === 2 && v > ELEVATED_FROM);
    const positions = samplePositions(sr, c.from, c.to);
    const candidates: (CurbStripSection | null)[] = positions.map((s) => {
      const p = sampleEdgeAt(sr, s);
      const rx = p.ty;
      const ry = -p.tx;
      const ax = p.x + rx * p.rightHalf;
      const ay = p.y + ry * p.rightHalf;
      let best: { d: number; bx: number; by: number; bz: number; innerEdge: number; innerS: number } | null = null;
      for (const inId of inners) {
        const inSr = sampled.get(inId)!;
        const le = inSr.leftEdge;
        const n = le.length / 3;
        for (let i = 1; i < n; i += 1) {
          const x0 = le[(i - 1) * 3];
          const y0 = le[(i - 1) * 3 + 1];
          const z0 = le[(i - 1) * 3 + 2];
          const x1 = le[i * 3];
          const y1 = le[i * 3 + 1];
          const z1 = le[i * 3 + 2];
          const sl = Math.hypot(x1 - x0, y1 - y0) || 1;
          // Roads must run roughly parallel here (within ~45 degrees) so we don't project onto a perpendicular ramp.
          if (Math.abs(((x1 - x0) / sl) * p.tx + ((y1 - y0) / sl) * p.ty) < 0.7) continue;
          const hit = raySegment(ax, ay, rx, ry, x0, y0, x1, y1);
          if (!hit || hit.t < MIN_ISLAND_WIDTH || hit.t > MAX_ISLAND_WIDTH) continue;
          const bz = z0 + (z1 - z0) * hit.u;
          if (Math.abs(bz - p.z) > 1.8) continue;
          if (!best || hit.t < best.d) {
            const innerS = inSr.cum[i - 1] + (inSr.cum[i] - inSr.cum[i - 1]) * hit.u;
            best = { d: hit.t, bx: ax + rx * hit.t, by: ay + ry * hit.t, bz, innerEdge: inId, innerS };
          }
        }
      }
      if (!best) return null;
      const za = surfaceHeight(p.z) + KERB_RISE;
      const zb = surfaceHeight(best.bz) + KERB_RISE;
      if (!stripInteriorClear(paving, ax, ay, za, best.bx, best.by, zb)) return null;
      const roadZ = (p.z + best.bz) / 2;
      const bottomZ = elevated ? soffitBottom(paving, ax, ay, best.bx, best.by, roadZ, Math.min(za, zb)) : NaN;
      return { s, ax, ay, za, bx: best.bx, by: best.by, zb, roadZ, bottomZ, innerEdge: best.innerEdge, innerS: best.innerS };
    });
    const made = splitStrips('island', c.building, c.floor, k, elevated, candidates);
    for (const strip of made) {
      islands.push(strip);
      if (elevated) {
        addSuppress(k, 'right', strip.from, strip.to);
        // Also suppress the left parapet on each paired inner curb edge along the island overlap.
        const byInner = new Map<number, [number, number]>();
        for (const sec of strip.sections) {
          if (sec.innerEdge === undefined || sec.innerS === undefined) continue;
          const prev = byInner.get(sec.innerEdge);
          if (prev) {
            prev[0] = Math.min(prev[0], sec.innerS);
            prev[1] = Math.max(prev[1], sec.innerS);
          } else byInner.set(sec.innerEdge, [sec.innerS, sec.innerS]);
        }
        for (const [inId, [lo, hi]] of byInner) addSuppress(inId, 'left', lo, hi);
      }
    }
  }

  // ---- 3. Terminal sidewalks between each inner curb edge and its building facade --------------
  const sidewalks: CurbStrip[] = [];
  /** Per inner edge: `[from, to]` intervals where the right kerb meets either a sidewalk or the building directly. */
  const innerWalkable = new Map<number, [number, number][]>();
  const addWalkable = (edge: number, from: number, to: number): void => {
    if (to <= from) return;
    let list = innerWalkable.get(edge);
    if (!list) innerWalkable.set(edge, (list = []));
    list.push([from, to]);
  };
  for (const k of curbEdges) {
    if (roles.get(k) !== 'inner') continue;
    const sr = sampled.get(k)!;
    const c = sr.e.curb!;
    const b = buildings[c.building];
    const floorHeight = storeys[c.building][c.floor === 'departures' ? 1 : 0];
    const kerbHeight = floorHeight - KERB_STEP;
    const elevated = sr.e.pts.some((v, idx) => idx % 3 === 2 && v > ELEVATED_FROM);
    const positions = samplePositions(sr, c.from, c.to);
    const ring = b.poly.outer;
    const castToWall = (ax: number, ay: number, rx: number, ry: number, minDot: number, maxDist: number): { d: number; bx: number; by: number } | null => {
      let best: { d: number; bx: number; by: number } | null = null;
      for (let i = 0; i < ring.length; i += 2) {
        const j = (i + 2) % ring.length;
        const [x0, y0, x1, y1] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
        const sl = Math.hypot(x1 - x0, y1 - y0) || 1;
        const wallNx = -(y1 - y0) / sl;
        const wallNy = (x1 - x0) / sl;
        if (Math.abs(rx * wallNx + ry * wallNy) < minDot) continue;
        const hit = raySegment(ax, ay, rx, ry, x0, y0, x1, y1);
        if (!hit || hit.t < MIN_SIDEWALK_WIDTH || hit.t > maxDist) continue;
        if (!best || hit.t < best.d) best = { d: hit.t, bx: ax + rx * hit.t, by: ay + ry * hit.t };
      }
      return best;
    };
    // For elevated curbs, cap curved ramp flares using the median parallel-frontage gap so
    // ramp approaches do not sprout wide wings, while legitimately wide plazas (e.g. Intl Arrivals) stay whole.
    let maxReach = elevated ? MAX_SIDEWALK_WIDTH : 34;
    if (elevated) {
      const parallelGaps: number[] = [];
      for (const s of positions) {
        const p = sampleEdgeAt(sr, s);
        if (Math.abs(p.z - kerbHeight) > 2.2) continue;
        const rx = p.ty;
        const ry = -p.tx;
        const ax = p.x + rx * p.rightHalf;
        const ay = p.y + ry * p.rightHalf;
        if (insidePoly(b.poly, ax, ay)) {
          parallelGaps.push(0);
          continue;
        }
        const hit = castToWall(ax, ay, rx, ry, 0.85, MAX_SIDEWALK_WIDTH);
        if (hit) parallelGaps.push(hit.d);
      }
      if (parallelGaps.length) {
        parallelGaps.sort((a, b2) => a - b2);
        const median = parallelGaps[Math.floor(parallelGaps.length / 2)];
        maxReach = Math.min(MAX_SIDEWALK_WIDTH, Math.max(14, median + 8));
      }
    }
    // Track runs where the building overhangs or abuts the right kerb directly (no exterior sidewalk
    // needed, yet elevated highway parapets are still suppressed and crosswalks may still land).
    let flushStart: number | null = null;
    let flushEnd = 0;
    const endFlush = (): void => {
      if (flushStart !== null && flushEnd > flushStart + 0.5) {
        if (elevated) addSuppress(k, 'right', flushStart, flushEnd);
        addWalkable(k, flushStart, flushEnd);
      }
      flushStart = null;
    };
    const candidates: (CurbStripSection | null)[] = positions.map((s) => {
      const p = sampleEdgeAt(sr, s);
      if (Math.abs(p.z - kerbHeight) > 2.2) {
        endFlush();
        return null;
      }
      const rx = p.ty;
      const ry = -p.tx;
      const ax = p.x + rx * p.rightHalf;
      const ay = p.y + ry * p.rightHalf;
      if (insidePoly(b.poly, ax, ay) || flatRingDistance(ax, ay, ring) < MIN_SIDEWALK_WIDTH) {
        if (flushStart === null) flushStart = s;
        flushEnd = s;
        return null;
      }
      endFlush();
      const best = castToWall(ax, ay, rx, ry, 0.72, maxReach);
      if (!best) return null;
      const za = surfaceHeight(p.z) + KERB_RISE;
      const zb = floorHeight;
      // Near an edge's own end nodes, skip pavingOf's round end-cap circle where lane counts step
      // up or down between consecutive curb edges (e.g. 4L -> 3L), while still checking the rest of the strip.
      const totalLen = sr.cum[sr.cum.length - 1];
      const capA = nodeHalf.get(sr.e.a) ?? 0;
      const capB = nodeHalf.get(sr.e.b) ?? 0;
      let startMargin = CLEAR_END_MARGIN;
      if (s < capA + 0.5) startMargin = Math.max(startMargin, capA - p.rightHalf + 2.5);
      if (totalLen - s < capB + 0.5) startMargin = Math.max(startMargin, capB - p.rightHalf + 2.5);
      if (!stripInteriorClear(paving, ax, ay, za, best.bx, best.by, zb, startMargin)) return null;
      const bottomZ = elevated ? soffitBottom(paving, ax, ay, best.bx, best.by, p.z, Math.min(za, zb)) : NaN;
      return { s, ax, ay, za, bx: best.bx, by: best.by, zb, roadZ: p.z, bottomZ };
    });
    endFlush();
    const made = splitStrips('sidewalk', c.building, c.floor, k, elevated, candidates, 10);
    for (const strip of made) {
      sidewalks.push(strip);
      if (elevated) addSuppress(k, 'right', strip.from, strip.to);
      addWalkable(k, strip.from, strip.to);
    }
  }
  for (const [edge, list] of innerWalkable) innerWalkable.set(edge, mergeIntervals(list, 2));

  // ---- 4. Pedestrian zebra crosswalks across inner roadways from each center island ------------
  // Only place crosswalks where the inner roadway's far side actually has a sidewalk or flush terminal front!
  const hasLanding = (edge: number, s: number): boolean => {
    const intervals = innerWalkable.get(edge);
    if (!intervals) return false;
    return intervals.some(([lo, hi]) => s >= lo + 1 && s <= hi - 1);
  };
  const crosswalks: CurbCrosswalk[] = [];
  for (const island of islands) {
    const landingSections = island.sections.filter(
      (sec) => sec.innerEdge !== undefined && sec.innerS !== undefined && hasLanding(sec.innerEdge, sec.innerS),
    );
    if (landingSections.length < 2) continue;
    const spanFrom = landingSections[0].s;
    const spanTo = landingSections[landingSections.length - 1].s;
    const length = spanTo - spanFrom;
    const usable = length - 2 * CROSSWALK_INSET;
    const count = usable >= 0 ? Math.max(1, Math.round(usable / CROSSWALK_SPACING) + 1) : 1;
    for (let i = 0; i < count; i += 1) {
      const targetS = count === 1 ? (spanFrom + spanTo) / 2 : spanFrom + CROSSWALK_INSET + (usable * i) / (count - 1);
      // Find nearest landing section along the island.
      let bestSec: CurbStripSection | null = null;
      let bestDist = Infinity;
      for (const sec of landingSections) {
        const d = Math.abs(sec.s - targetS);
        if (d < bestDist) {
          bestDist = d;
          bestSec = sec;
        }
      }
      if (!bestSec || bestSec.innerEdge === undefined || bestSec.innerS === undefined) continue;
      const inSr = sampled.get(bestSec.innerEdge)!;
      const p = sampleEdgeAt(inSr, bestSec.innerS);
      const rx = p.ty;
      const ry = -p.tx;
      const leftX = p.x - rx * p.leftHalf;
      const leftY = p.y - ry * p.leftHalf;
      const rightX = p.x + rx * p.rightHalf;
      const rightY = p.y + ry * p.rightHalf;
      crosswalks.push({
        building: island.building,
        floor: island.floor,
        innerEdge: bestSec.innerEdge,
        innerS: bestSec.innerS,
        outerEdge: island.edge,
        x: (leftX + rightX) / 2,
        y: (leftY + rightY) / 2,
        z: surfaceHeight(p.z),
        heading: Math.atan2(p.ty, p.tx),
        span: p.leftHalf + p.rightHalf,
        width: CROSSWALK_WIDTH,
        islandPoint: [leftX, leftY],
        sidewalkPoint: [rightX, rightY],
      });
    }
  }

  for (const sup of suppressParapet.values()) {
    sup.left = mergeIntervals(sup.left, 4);
    sup.right = mergeIntervals(sup.right, 4);
  }

  return { roles, sidewalks, islands, crosswalks, suppressParapet };
}

const DECKS_CACHE = new WeakMap<Layout, CurbDecks>();

/** Cached `buildCurbDecks` for a layout, shared across renderer, navigation plan and simulation. */
export function curbDecksOf(layout: Layout, paving: Paving = pavingOf(layout.roads.edges)): CurbDecks {
  let cached = DECKS_CACHE.get(layout);
  if (!cached) {
    cached = buildCurbDecks(layout.roads.edges, layout.terminals.buildings, paving);
    DECKS_CACHE.set(layout, cached);
  }
  return cached;
}
