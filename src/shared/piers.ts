// Where the viaducts' piers stand: the one place that says so. The renderer draws them from it
// (src/render/static/structures.ts), and walkers go round them (src/sim/behaviour/walking/piers.ts).
// Until 10 December only the renderer knew of them, and people walked through the columns of the
// roads and of the AirTrain over the curbs, and of the departures road where Baggage Claim D
// reaches out under it.

import type { Layout, PolygonData, RailLine, RoadEdge } from './layout.ts';
import { DECK_THICKNESS } from './paving.ts';
import { pierLanes, type LaneConflict } from './pier-lanes.ts';
import { onViaduct, visibleRuns } from './rail-runs.ts';
import { cuttingFloors, cuttings, type Cuttings } from './road-cuttings.ts';
import { ELEVATED_FROM, roadWidth } from './road-spec.ts';

/** Below this height a structure is drawn as a solid ramp down to the ground, on no piers, metres. */
export const PIER_FROM = 3.6;
/** How far apart a road deck's piers stand, and a railway's, metres. */
export const ROAD_PIER_SPACING = 28;
export const RAIL_PIER_SPACING = 24;
/** Each railway's deck, side to side, metres. */
export const RAIL_WIDTH: Record<RailLine['kind'], number> = { airtrain: 3.1, bart: 4, caltrain: 4.4 };
/** A deck wider than this stands on bents, two columns under a beam across it; a narrower one on one column. */
const BENT_FROM = 13;
/** Half a column's length along its deck, metres. */
export const PIER_HALF_ALONG = 0.9;
/** Half a bent's column's width across its deck, metres. */
const BENT_COLUMN = 0.9;
/** A bent's columns stand this share of its deck's width either side of the deck's line. */
const BENT_COLUMNS_AT = 0.27;
/** A bent's beam reaches this share of its deck's width either side of the deck's line. */
const BENT_BEAM = 0.42;
/** Full depth of a bent's crossbeam, metres. */
export const BENT_BEAM_DEPTH = 1.1;
/** No pier stands nearer than this to where a terminal carries the deck, metres: not hard against a hall's wall. */
export const PIER_OFF_INDOORS = 0.5;
/** A pier is judged by the points round each of its columns this far apart at most, and their middles, metres. */
const PIER_SAMPLE = 0.5;

/** Where a pier stands on its deck's line, which way the deck runs there and how high its line is; on the stretch of the line from point `segment` to the next. */
export interface PierSpot {
  x: number;
  y: number;
  z: number;
  heading: number;
  segment: number;
  /** A cross street can require a wider bent. Signed offsets to its two columns, left and right. */
  legs?: readonly [number, number];
}

/** A column from the ground to under its deck: a box `halfAlong` either way along the deck from (x, y), and `halfAcross` across it, up to `top`. */
export interface PierColumn {
  x: number;
  y: number;
  heading: number;
  halfAlong: number;
  halfAcross: number;
  top: number;
}

/** A column as it stands, and what it holds up: a railway, or a road. */
export interface ViaductColumn extends PierColumn {
  of: RailLine['kind'] | 'road';
}

/** Whether a deck this wide stands on bents of two columns under a beam. */
export function onBents(width: number): boolean {
  return width > BENT_FROM;
}

/** How far a pier reaches across its deck from the deck's line: a lone column's half-width, or a bent's beam's half-length. */
export function pierReach(width: number): number {
  return onBents(width) ? width * BENT_BEAM : Math.min(1.4, Math.max(0.6, width * 0.2));
}

/**
 * Where something else carries a deck, so that no pier stands; and, given `reach`, within that of
 * where something does, for what stands on the ground. A plain test of a point will do.
 */
export interface Carried {
  (x: number, y: number, reach?: number): boolean;
  /** The map's decks share one plan. A plain predicate still works for a single deck. */
  supports?: (pts: readonly number[], width: number, spacing: number) => PierSpot[];
}

/** A bent's beam can extend beyond both columns. A corner of a hall can also run into a column
 * without taking in any of its corners. Check the full outline against the building and cuttings. */
function cornersCarried(outer: PierColumn, carried: Carried): boolean {
  const u = Math.cos(outer.heading), v = Math.sin(outer.heading);
  for (const a of [-outer.halfAlong, outer.halfAlong]) for (const b of [-outer.halfAcross, outer.halfAcross]) {
    if (carried(outer.x + u * a - v * b, outer.y + v * a + u * b)) return true;
  }
  return false;
}

function carriedAt(spot: PierSpot, width: number, carried: Carried): boolean {
  const outer = pierBeam(spot, width) ?? across(spot, 0, pierReach(width));
  return cornersCarried(outer, carried) || pierColumns(spot, width).some((column) => columnOutline(column).some(([x, y]) => carried(x, y, PIER_OFF_INDOORS)));
}

function obstructs(spot: PierSpot, width: number, blocked: LaneConflict): boolean {
  const beam = pierBeam(spot, width);
  if (beam && blocked(beam, reserveUnder(spot))) return true;
  return pierColumns(spot, width).some((column) => blocked(column));
}

/** Where a crossing is too wide to step over, put one column beyond each side of the traffic.
 * Only span it if there is room above the road for the beam too. */
function straddle(spot: PierSpot, width: number, blocked: LaneConflict, carried: Carried): PierSpot | null {
  const least = Math.max(2, width * BENT_COLUMNS_AT);
  // Reject low ceilings before looking for either column.
  const middle = across(spot, 0, least + BENT_COLUMN);
  if (blocked(middle, reserveUnder(spot))) return null;
  const leg = (side: number): number => {
    for (let d = least; d <= 16; d += 0.5) {
      const column = across(spot, side * d, BENT_COLUMN);
      if (blocked(column)) continue;
      if (!columnOutline(column).some(([x, y]) => carried(x, y, PIER_OFF_INDOORS))) return side * d;
    }
    return 0;
  };
  const left = leg(1);
  if (!left) return null;
  const right = leg(-1);
  if (!right) return null;
  const bent: PierSpot = { ...spot, legs: [left, right] };
  const beam = pierBeam(bent, width)!;
  return blocked(beam, reserveUnder(spot)) || cornersCarried(beam, carried) ? null : bent;
}

/** Recompute the grade, heading and cutaway segment when a support slides across a bend. */
function pointAt(pts: readonly number[], cum: number[], s: number): PierSpot {
  let k = 0;
  while (k + 2 < cum.length && cum[k + 1] <= s) k += 1;
  const t = (s - cum[k]) / (cum[k + 1] - cum[k] || 1);
  const i = k * 3, dx = pts[i + 3] - pts[i], dy = pts[i + 4] - pts[i + 1];
  return { x: pts[i] + dx * t, y: pts[i + 1] + dy * t, z: pts[i + 2] + t * (pts[i + 5] - pts[i + 2]), heading: Math.atan2(dy, dx), segment: k };
}

/**
 * One support per span where the deck is high enough and nothing else carries it. Leave ordinary
 * supports in place. For a support over traffic, search its own span first for a free spot, then
 * for the nearest clear bent. Where neither fits, the deck spans the crossing.
 */
export function pierSpots(pts: readonly number[], width: number, spacing = ROAD_PIER_SPACING, carried: Carried = () => false): PierSpot[] {
  return carried.supports?.(pts, width, spacing) ?? place(pts, width, spacing, carried);
}

function place(pts: readonly number[], width: number, spacing: number, carried: Carried, blocked?: LaneConflict): PierSpot[] {
  const spots: PierSpot[] = [];
  const cum = [0];
  for (let i = 3; i < pts.length; i += 3) cum.push(cum[cum.length - 1] + Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]));
  const length = cum[cum.length - 1];
  let previous = -Infinity;
  for (let s = spacing / 2; s <= length; s += spacing) {
    const spot = pointAt(pts, cum, s);
    if (spot.z <= PIER_FROM || carriedAt(spot, width, carried)) continue;
    if (!blocked || !obstructs(spot, width, blocked)) {
      spots.push(spot);
      previous = s;
      continue;
    }
    const candidates = [{ at: s, spot }];
    let best: PierSpot | null = null, at = s;
    for (let d = 0.5; d <= spacing / 2 && !best; d += 0.5) {
      for (const t of [s - d, s + d]) {
        if (t < PIER_HALF_ALONG || t > length - PIER_HALF_ALONG || t - previous < 0.4 * spacing) continue;
        const p = pointAt(pts, cum, t);
        if (p.z <= PIER_FROM) continue;
        if (!obstructs(p, width, blocked) && !carriedAt(p, width, carried)) {
          best = p;
          at = t;
          break;
        }
        candidates.push({ at: t, spot: p });
      }
    }
    if (!best) {
      for (const p of candidates) {
        const bent = straddle(p.spot, width, blocked, carried);
        if (bent) {
          best = bent;
          at = p.at;
          break;
        }
      }
    }
    if (best) {
      spots.push(best);
      previous = at;
    }
  }
  return spots;
}

/** The columns of a pier under a deck `width` wide: one, or a bent's two, in the order they are drawn. */
export function pierColumns(spot: PierSpot, width: number): PierColumn[] {
  const { x, y, heading } = spot;
  const top = spot.z - DECK_THICKNESS;
  if (!spot.legs && !onBents(width)) return [{ x, y, heading, halfAlong: PIER_HALF_ALONG, halfAcross: pierReach(width), top }];
  const offset = width * BENT_COLUMNS_AT;
  return (spot.legs ?? [offset, -offset]).map((d) => across(spot, d, BENT_COLUMN));
}

/** A box under the deck, offset by `d` to its left. */
function across(spot: PierSpot, d: number, halfAcross: number): PierColumn {
  const { x, y, heading } = spot;
  return { x: x - Math.sin(heading) * d, y: y + Math.cos(heading) * d, heading, halfAlong: PIER_HALF_ALONG, halfAcross, top: spot.z - DECK_THICKNESS };
}

/** Leave a full beam's depth clear under the slab when siting a bent, even if part of the
 * beam is cast into the slab. This also protects clearance at the low end of a sloping deck. */
function reserveUnder(spot: PierSpot): number {
  return spot.z - DECK_THICKNESS - BENT_BEAM_DEPTH;
}

/** The beam joining both columns to the underside of the deck, with an overhang beyond each. */
export function pierBeam(spot: PierSpot, width: number): PierColumn | null {
  if (!spot.legs) return onBents(width) ? across(spot, 0, pierReach(width)) : null;
  const [left, right] = spot.legs;
  const beam = across(spot, (left + right) / 2, (left - right) / 2 + BENT_COLUMN + 0.1);
  // On a narrow guideway the transverse beam can sit partly inside the slab. Keep its
  // full depth across the street and the high clearance over the arrivals curbs.
  if (width <= RAIL_WIDTH.caltrain) beam.top += BENT_BEAM_DEPTH / 2;
  return beam;
}

/** A column's middle, and points all round its edge no more than `PIER_SAMPLE` apart, its corners among them. */
export function columnOutline(c: PierColumn): [number, number][] {
  const [ux, uy] = [Math.cos(c.heading), Math.sin(c.heading)];
  const at = (a: number, b: number): [number, number] => [c.x + ux * a - uy * b, c.y + uy * a + ux * b];
  const points: [number, number][] = [[c.x, c.y]];
  const [na, nb] = [Math.ceil((2 * c.halfAlong) / PIER_SAMPLE), Math.ceil((2 * c.halfAcross) / PIER_SAMPLE)];
  for (let k = 0; k < na; k += 1) {
    const a = -c.halfAlong + (2 * c.halfAlong * k) / na;
    points.push(at(a, -c.halfAcross), at(-a, c.halfAcross));
  }
  for (let k = 0; k < nb; k += 1) {
    const b = -c.halfAcross + (2 * c.halfAcross * k) / nb;
    points.push(at(c.halfAlong, b), at(-c.halfAlong, -b));
  }
  return points;
}

/** Whether a road is on a deck anywhere along it, and so stands on piers where the deck is high enough. */
export function roadOnDeck(e: Pick<RoadEdge, 'pts'>): boolean {
  if (e.pts.length < 6) return false;
  for (let i = 2; i < e.pts.length; i += 3) if (e.pts[i] > ELEVATED_FROM) return true;
  return false;
}

type PierLayout = Pick<Layout, 'roads' | 'terminals'> & Partial<Pick<Layout, 'rail'>>;

/** A column or crossbeam of a neighbouring deck can already be standing on this shoulder. */
function overlap(a: PierColumn, b: PierColumn): boolean {
  const x = a.x - b.x, y = a.y - b.y;
  const u = Math.abs(Math.cos(a.heading - b.heading)), v = Math.abs(Math.sin(a.heading - b.heading));
  const apart = (p: PierColumn, q: PierColumn): boolean => {
    const c = Math.cos(p.heading), s = Math.sin(p.heading);
    return Math.abs(x * c + y * s) >= p.halfAlong + q.halfAlong * u + q.halfAcross * v ||
      Math.abs(y * c - x * s) >= p.halfAcross + q.halfAcross * u + q.halfAlong * v;
  };
  return !apart(a, b) && !apart(b, a);
}

const COLUMNS = new WeakMap<object, readonly ViaductColumn[]>();
const CARRIED = new WeakMap<object, Carried>();

/** Resolve all supports in map order once, so the result is independent of which deck is drawn
 * first. The renderer splits rail lines into fresh arrays of the same coordinates. */
function plan(layout: PierLayout, carried: Carried): NonNullable<Carried['supports']> {
  const key = (pts: readonly number[], width: number, spacing: number) => `${width},${spacing},${pts}`;
  const placed = new Map<string, PierSpot[]>();
  const columns: ViaductColumn[] = [];
  const occupied: { box: PierColumn; base: number }[] = [];
  const lanes = pierLanes(layout.roads, true);
  const blocked: LaneConflict = (box, base = 0) => {
    if (lanes(box, base)) return true;
    const radius = box.halfAlong + box.halfAcross;
    for (const p of occupied) {
      const b = p.box;
      const reach = radius + b.halfAlong + b.halfAcross;
      if (Math.abs(box.x - b.x) > reach || Math.abs(box.y - b.y) > reach || base >= b.top || p.base >= box.top) continue;
      if (overlap(box, b)) return true;
    }
    return false;
  };
  function deck(pts: readonly number[], width: number, spacing: number, of: ViaductColumn['of']): void {
    const spots = place(pts, width, spacing, carried, blocked);
    placed.set(key(pts, width, spacing), spots);
    for (const spot of spots) {
      for (const box of pierColumns(spot, width)) {
        occupied.push({ box, base: 0 });
        columns.push({ ...box, of });
      }
      const beam = pierBeam(spot, width);
      if (beam) occupied.push({ box: beam, base: reserveUnder(spot) });
    }
  }
  for (const line of layout.rail?.lines ?? []) {
    for (const { pts } of visibleRuns(line.pts)) {
      if (onViaduct(pts)) deck(pts, RAIL_WIDTH[line.kind], RAIL_PIER_SPACING, line.kind);
    }
  }
  for (const e of layout.roads.edges) if (roadOnDeck(e)) deck(e.pts, roadWidth(e), ROAD_PIER_SPACING, 'road');
  COLUMNS.set(layout, columns);
  return (pts, width, spacing) => placed.get(key(pts, width, spacing)) ?? place(pts, width, spacing, carried, lanes);
}

/**
 * Where something else carries a deck, so that no pier stands (`Carried`): a terminal, all it maps
 * (its halls reach beyond its walls in places, as Baggage Claim D does under the departures road,
 * and the gallery of Courtyard 3 between two of them), whose floors people walk, within `reach`
 * of them; and a cutting, on the road below. `cut` is the roads' cuttings, if already found.
 */
export function pierless(layout: PierLayout, cut?: Cuttings): Carried {
  const made = CARRIED.get(layout);
  if (made) return made;
  const indoors = nearAny([...layout.terminals.buildings.map((b) => b.poly), ...layout.terminals.areas.map((a) => a.poly)], PIER_OFF_INDOORS);
  const floors = cuttingFloors(cut ?? cuttings(layout.roads, ELEVATED_FROM));
  const carried: Carried = (x, y, reach = 0) => indoors(x, y, reach) || floors(x, y).length > 0;
  carried.supports = plan(layout, carried);
  CARRIED.set(layout, carried);
  return carried;
}

/** Every column of every viaduct, standing as the renderer stands them: under the railways' runs on viaducts and the roads' decks. */
export function viaductColumns(layout: Pick<Layout, 'rail' | 'roads' | 'terminals'>): readonly ViaductColumn[] {
  pierless(layout);
  return COLUMNS.get(layout)!;
}

/** Whether a point is inside a column's box, grown by `grow` metres on every side. */
export function inColumn(c: PierColumn, x: number, y: number, grow = 0): boolean {
  const [dx, dy] = [x - c.x, y - c.y];
  const [ux, uy] = [Math.cos(c.heading), Math.sin(c.heading)];
  return Math.abs(dx * ux + dy * uy) < c.halfAlong + grow && Math.abs(-dx * uy + dy * ux) < c.halfAcross + grow;
}

/** Whether a point is within any of some outlines, or within `reach` of one, up to `most`; each first judged by its box. */
function nearAny(polys: readonly PolygonData[], most: number): (x: number, y: number, reach: number) => boolean {
  const ring = (r: readonly number[], x: number, y: number): boolean => {
    let inside = false;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const [xi, yi, xj, yj] = [r[i], r[i + 1], r[j], r[j + 1]];
      if (yi > y !== yj > y && x < xi + ((y - yi) / (yj - yi)) * (xj - xi)) inside = !inside;
    }
    return inside;
  };
  /** Whether a point is within `reach` of a ring's edge. */
  const by = (r: readonly number[], x: number, y: number, reach: number): boolean => {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const [ax, ay, dx, dy] = [r[j], r[j + 1], r[i] - r[j], r[i + 1] - r[j + 1]];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const u = ax + dx * t - x, v = ay + dy * t - y;
      if (u * u + v * v < reach * reach) return true;
    }
    return false;
  };
  const boxed = polys.map((poly) => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < poly.outer.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, poly.outer[i]), Math.min(y0, poly.outer[i + 1]), Math.max(x1, poly.outer[i]), Math.max(y1, poly.outer[i + 1])];
    return { poly, x0: x0 - most, y0: y0 - most, x1: x1 + most, y1: y1 + most };
  });
  const minX = Math.min(...boxed.map((b) => b.x0)), maxX = Math.max(...boxed.map((b) => b.x1));
  const minY = Math.min(...boxed.map((b) => b.y0)), maxY = Math.max(...boxed.map((b) => b.y1));
  return (x, y, reach) => x >= minX && x <= maxX && y >= minY && y <= maxY &&
    boxed.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && ((ring(b.poly.outer, x, y) && !(b.poly.holes ?? []).some((h) => ring(h, x, y))) || (reach > 0 && by(b.poly.outer, x, y, Math.min(reach, most)))));
}
