// Where the viaducts' piers stand: the one place that says so. The renderer draws them from it
// (src/render/static/structures.ts), and walkers go round them (src/sim/behaviour/walking/piers.ts).
// Until 10 December only the renderer knew of them, and people walked through the columns of the
// roads and of the AirTrain over the curbs, and of the departures road where Baggage Claim D
// reaches out under it.

import type { Layout, PolygonData, RailLine, RoadEdge } from './layout.ts';
import { DECK_THICKNESS } from './paving.ts';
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
/** How deep a bent's beam is under its deck, metres. */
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
export type Carried = (x: number, y: number, reach?: number) => boolean;

/**
 * The piers under a deck along `pts` (x, y, z triples) `width` wide: one every `spacing` metres,
 * the first half that from its start, wherever the deck is higher than `PIER_FROM`; and none
 * where `carried` says something else carries the deck at a corner of the pier's footprint, or
 * within `PIER_OFF_INDOORS` of any of its columns.
 */
export function pierSpots(pts: readonly number[], width: number, spacing = ROAD_PIER_SPACING, carried: Carried = () => false): PierSpot[] {
  const spots: PierSpot[] = [];
  const n = pts.length / 3;
  let over = spacing / 2;
  for (let i = 1; i < n; i += 1) {
    const x0 = pts[(i - 1) * 3];
    const y0 = pts[(i - 1) * 3 + 1];
    const z0 = pts[(i - 1) * 3 + 2];
    const x1 = pts[i * 3];
    const y1 = pts[i * 3 + 1];
    const z1 = pts[i * 3 + 2];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 0.01) continue;
    const heading = Math.atan2(y1 - y0, x1 - x0);
    let s = spacing - over;
    while (s <= len) {
      const t = s / len;
      const z = z0 + (z1 - z0) * t;
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t;
      // Its footprint's corners, along the deck and across it: a bent's beam reaches furthest across;
      // and all round each of its columns, and their middles. A bent's beam's ends can be outside a
      // hall that one of its columns stands in, and a hall's corner can reach into a column's side
      // between its corners.
      const spot = { x, y, z, heading, segment: i - 1 };
      const across = pierReach(width);
      const [ux, uy, nx, ny] = [Math.cos(heading), Math.sin(heading), -Math.sin(heading), Math.cos(heading)];
      const footprint = [-1, 1].flatMap((a) => [-1, 1].map((c) => [x + ux * PIER_HALF_ALONG * a + nx * across * c, y + uy * PIER_HALF_ALONG * a + ny * across * c]));
      if (z > PIER_FROM && !footprint.some(([fx, fy]) => carried(fx, fy)) && !pierColumns(spot, width).some((column) => columnOutline(column).some(([fx, fy]) => carried(fx, fy, PIER_OFF_INDOORS)))) spots.push(spot);
      s += spacing;
    }
    over = (over + len) % spacing;
  }
  return spots;
}

/** The columns of a pier under a deck `width` wide: one, or a bent's two, in the order they are drawn. */
export function pierColumns(spot: PierSpot, width: number): PierColumn[] {
  const { x, y, heading } = spot;
  const top = spot.z - DECK_THICKNESS;
  if (!onBents(width)) return [{ x, y, heading, halfAlong: PIER_HALF_ALONG, halfAcross: pierReach(width), top }];
  const ox = -Math.sin(heading) * width * BENT_COLUMNS_AT;
  const oy = Math.cos(heading) * width * BENT_COLUMNS_AT;
  return [
    { x: x + ox, y: y + oy, heading, halfAlong: PIER_HALF_ALONG, halfAcross: BENT_COLUMN, top },
    { x: x - ox, y: y - oy, heading, halfAlong: PIER_HALF_ALONG, halfAcross: BENT_COLUMN, top },
  ];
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

/**
 * Where something else carries a deck, so that no pier stands (`Carried`): a terminal, all it maps
 * (its halls reach beyond its walls in places, as Baggage Claim D does under the departures road,
 * and the gallery of Courtyard 3 between two of them), whose floors people walk, within `reach`
 * of them; and a cutting, on the road below. `cut` is the roads' cuttings, if already found.
 */
export function pierless(layout: Pick<Layout, 'roads' | 'terminals'>, cut: Cuttings = cuttings(layout.roads, ELEVATED_FROM)): Carried {
  const indoors = nearAny([...layout.terminals.buildings.map((b) => b.poly), ...layout.terminals.areas.map((a) => a.poly)], PIER_OFF_INDOORS);
  const floors = cuttingFloors(cut);
  return (x, y, reach = 0) => indoors(x, y, reach) || floors(x, y).length > 0;
}

const COLUMNS = new WeakMap<object, readonly ViaductColumn[]>();

/** Every column of every viaduct, standing as the renderer stands them: under the railways' runs on viaducts and the roads' decks. */
export function viaductColumns(layout: Pick<Layout, 'rail' | 'roads' | 'terminals'>): readonly ViaductColumn[] {
  const made = COLUMNS.get(layout);
  if (made) return made;
  const carried = pierless(layout);
  const columns: ViaductColumn[] = [];
  for (const line of layout.rail.lines) {
    const width = RAIL_WIDTH[line.kind];
    for (const { pts } of visibleRuns(line.pts)) {
      if (!onViaduct(pts)) continue;
      for (const spot of pierSpots(pts, width, RAIL_PIER_SPACING, carried)) for (const column of pierColumns(spot, width)) columns.push({ ...column, of: line.kind });
    }
  }
  for (const e of layout.roads.edges) {
    if (!roadOnDeck(e)) continue;
    const width = roadWidth(e);
    for (const spot of pierSpots(e.pts, width, ROAD_PIER_SPACING, carried)) for (const column of pierColumns(spot, width)) columns.push({ ...column, of: 'road' });
  }
  COLUMNS.set(layout, columns);
  return columns;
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
      if (Math.hypot(ax + dx * t - x, ay + dy * t - y) < reach) return true;
    }
    return false;
  };
  const boxed = polys.map((poly) => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < poly.outer.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, poly.outer[i]), Math.min(y0, poly.outer[i + 1]), Math.max(x1, poly.outer[i]), Math.max(y1, poly.outer[i + 1])];
    return { poly, x0: x0 - most, y0: y0 - most, x1: x1 + most, y1: y1 + most };
  });
  return (x, y, reach) =>
    boxed.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && ((ring(b.poly.outer, x, y) && !(b.poly.holes ?? []).some((h) => ring(h, x, y))) || (reach > 0 && by(b.poly.outer, x, y, Math.min(reach, most)))));
}
