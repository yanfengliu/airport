// How high each walking floor of a terminal building stands above the ground, metres.
//
// The domestic terminals have baggage claim on the ground (SFO's Level 1) and check-in and the
// gates a storey up (Level 2). The International Terminal stands a storey higher: its main hall
// spans the airport's access roads, which cross under it at the ground, with customs, immigration
// and baggage claim on Level 2 and check-in on Level 3. The map numbers the levels the same way
// (`ARRIVALS_LEVEL`: arrivals mapped at 0 in the domestic terminals and at 1 in the international
// buildings), and its roads say how high a storey is: the hall's two curb roads along its west
// front are on the first and second road layers, 6.5 m and 11.5 m up (`layerHeight` in
// tools/osm/roads.ts), and a floor stands at its kerb 0.7 m above the road, as the domestic
// departures floors stand over their 6.5 m road.
//
// The gates are at the jet bridges' height in every building, so the floor past security is too.

import { flatRingDistance, pointInFlatRing } from './geo.ts';
import { DEPARTURES_FLOOR_HEIGHT } from './jet-bridge.ts';
import type { IndoorFloor, PolygonData, TerminalBuilding } from './layout.ts';

/**
 * The level the map puts each passenger terminal's arrivals floor on: 0 in the domestic terminals,
 * 1 in the international buildings. Their public signage reads Level 1 and Level 2.
 * https://www.flysfo.com/maps/static-maps
 */
export const ARRIVALS_LEVEL: ReadonlyMap<string, number> = new Map([
  ['Harvey Milk Terminal 1', 0], ['Boarding Area C', 0], ['Terminal 2', 0], ['Terminal 3', 0],
  ['International Terminal Main Hall', 1], ['International Boarding Area A', 1], ['International Boarding Area G', 1],
]);

/** How far a floor stands above the road at its kerb, metres. */
export const KERB_STEP = 0.7;
/** Height above the ground of a floor on each mapped level of a building, from the ground floor up, metres. */
export const LEVEL_HEIGHT = [0.6, DEPARTURES_FLOOR_HEIGHT, 11.5 + KERB_STEP] as const;

/** Heights above the ground of a building's three walking floors, metres, by floor: arrivals, landside, airside. */
export type Storeys = readonly [number, number, number];

/** A building's storeys, from the mapped level of its arrivals floor. */
export function storeys(arrivalsLevel: number): Storeys {
  return [LEVEL_HEIGHT[arrivalsLevel], LEVEL_HEIGHT[arrivalsLevel + 1], DEPARTURES_FLOOR_HEIGHT];
}

/** Each terminal building's storeys, by its place in the map's list: a building the table does not name has the domestic ones. */
export function buildingStoreys(buildings: readonly Pick<TerminalBuilding, 'name'>[]): Storeys[] {
  return buildings.map((b) => storeys(ARRIVALS_LEVEL.get(b.name) ?? 0));
}

/**
 * Whether a building has an arrivals floor: not if its underside is over that floor's height, as a
 * bridge between two buildings is, such as the connector from Terminal 2 to Boarding Area C, 5 m
 * over the ground. Nobody walks there at that height, and no floor is drawn there.
 */
export function reachesArrivals(b: Pick<TerminalBuilding, 'minHeight'>, s: Storeys): boolean {
  return b.minHeight <= s[0];
}

/** The building a point is in, or else the one whose outline is nearest: its place in the list, -1 when the list is empty. */
export function buildingFinder(polys: readonly PolygonData[]): (x: number, y: number) => number {
  const boxes = polys.map((p) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.outer.length; i += 2) {
      box[0] = Math.min(box[0], p.outer[i]);
      box[1] = Math.min(box[1], p.outer[i + 1]);
      box[2] = Math.max(box[2], p.outer[i]);
      box[3] = Math.max(box[3], p.outer[i + 1]);
    }
    return box;
  });
  const inside = (p: PolygonData, x: number, y: number): boolean => pointInFlatRing(x, y, p.outer) && !(p.holes ?? []).some((h) => pointInFlatRing(x, y, h));
  return (x, y) => {
    for (let i = 0; i < polys.length; i += 1) {
      const [x0, y0, x1, y1] = boxes[i];
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && inside(polys[i], x, y)) return i;
    }
    let best = -1;
    let least = Infinity;
    for (let i = 0; i < polys.length; i += 1) {
      const d = flatRingDistance(x, y, polys[i].outer);
      if (d < least) [best, least] = [i, d];
    }
    return best;
  };
}

/** A set of walking floors, as bits: 1 << floor, the floors numbered as in a building's storeys (arrivals 0, landside 1, airside 2). */
export type FloorBits = number;

/** The floors in a set, lowest first. */
export function floorsIn(bits: FloorBits): number[] {
  const out: number[] = [];
  for (let floor = 0; floor < 3; floor += 1) if (bits & (1 << floor)) out.push(floor);
  return out;
}

/** A stretch of a line on a level, with the floors it is in the way on all along it. */
export interface StoreyPiece {
  floors: FloorBits;
  /** x, y pairs. */
  pts: number[];
}

/** Which walking floors what stands on a level is in the way on (`storeyFloors`). */
export interface StoreyFloors {
  /**
   * The floors a thing standing at (x, y) is in the way on: on floor `on`, or, for a wall of a
   * level, which has no floor of its own, on the level `on` names; made for `height`, as the glass
   * along a cut is, on its level's floors at that height there.
   */
  floorsAt(on: number | IndoorFloor, x: number, y: number, height?: number): FloorBits;
  /** A line of x, y pairs standing as `floorsAt` says, cut where the floors it is in the way on change along it, to a centimetre. */
  piecesOn(on: number | IndoorFloor, pts: readonly number[], height?: number): StoreyPiece[];
}

/** Along a line, how far apart the floors it is in the way on are looked at, metres; then found to `PIECE_TOLERANCE` between two that differ. */
const PIECE_SAMPLE = 1;
const PIECE_TOLERANCE = 0.01;

/**
 * Which walking floors a wall, a rope, a piece of furniture, a room's wall or the glass along a cut
 * is in the way on, from the storeys where it stands. On the arrivals level, the arrivals floor's.
 * On the departures level, check-in's and the gates' where they are one slab at one height, as in
 * the domestic terminals; where check-in is a storey over the gates, as in the International
 * Terminal's hall and boarding areas, those of the one it stands on alone, five metres from the
 * other. A wall of the departures level, mapped with no floor of its own, stands on the slab where
 * it is: check-in's on the landside (`landside`), the gates' beyond. Before, everything on the
 * departures level was in the way of both floors, though over the hall, A and G they are a storey
 * apart (review 0 of work unit 9, F11).
 */
export function storeyFloors(storeyAt: (x: number, y: number) => Storeys, landside: (x: number, y: number) => boolean): StoreyFloors {
  const [ARRIVALS, LANDSIDE, AIRSIDE] = [0, 1, 2];
  const floorsAt = (on: number | IndoorFloor, x: number, y: number, height?: number): FloorBits => {
    if (on === ARRIVALS || on === 'arrivals') return 1 << ARRIVALS;
    const s = storeyAt(x, y);
    const h = height ?? (typeof on === 'number' ? s[on] : s[landside(x, y) ? LANDSIDE : AIRSIDE]);
    const bits = (Math.abs(s[LANDSIDE] - h) < 0.01 ? 1 << LANDSIDE : 0) | (Math.abs(s[AIRSIDE] - h) < 0.01 ? 1 << AIRSIDE : 0);
    // Made for a height neither floor has there, as glass may be by the join of two buildings: the nearer's.
    return bits || (Math.abs(s[LANDSIDE] - h) <= Math.abs(s[AIRSIDE] - h) ? 1 << LANDSIDE : 1 << AIRSIDE);
  };
  const piecesOn = (on: number | IndoorFloor, pts: readonly number[], height?: number): StoreyPiece[] => {
    const out: StoreyPiece[] = [];
    let piece: StoreyPiece | null = null;
    for (let i = 2; i + 1 < pts.length; i += 2) {
      const [ax, ay, bx, by] = [pts[i - 2], pts[i - 1], pts[i], pts[i + 1]];
      const length = Math.hypot(bx - ax, by - ay);
      // A point along the segment, its ends exactly.
      const x = (t: number): number => (t === 0 ? ax : t === 1 ? bx : ax + (bx - ax) * t);
      const y = (t: number): number => (t === 0 ? ay : t === 1 ? by : ay + (by - ay) * t);
      const at = (t: number): FloorBits => floorsAt(on, x(t), y(t), height);
      const put = (floors: FloorBits, from: number, to: number): void => {
        const [x0, y0, x1, y1] = [x(from), y(from), x(to), y(to)];
        const last = piece?.pts.length ?? 0;
        if (piece && piece.floors === floors && piece.pts[last - 2] === x0 && piece.pts[last - 1] === y0) piece.pts.push(x1, y1);
        else out.push((piece = { floors, pts: [x0, y0, x1, y1] }));
      };
      const n = on === ARRIVALS || on === 'arrivals' ? 1 : Math.max(1, Math.ceil(length / PIECE_SAMPLE));
      let [from, floors, before] = [0, at(0), 0];
      for (let k = 1; k <= n; k += 1) {
        const t = k / n;
        // Each change between the last look and this one, in turn: the first after `before` found by halving.
        while (at(t) !== floors) {
          let [lo, hi] = [before, t];
          while ((hi - lo) * length > PIECE_TOLERANCE) {
            const mid = (lo + hi) / 2;
            if (at(mid) === floors) lo = mid;
            else hi = mid;
          }
          put(floors, from, hi);
          [from, floors, before] = [hi, at(hi), hi];
        }
        before = t;
      }
      put(floors, from, 1);
    }
    return out;
  };
  return { floorsAt, piecesOn };
}

/**
 * Each segment of a line of x, y pairs standing on `on` (made for `height`, if given), on each
 * walking floor it is in the way on, as `piecesOn` cuts it: how the walkers, the fittings and the
 * studies all take a wall, a rope, a side of a piece of furniture or a pane.
 */
export function eachInTheWay(
  piecesOn: StoreyFloors['piecesOn'],
  on: number | IndoorFloor,
  pts: readonly number[],
  each: (floor: number, ax: number, ay: number, bx: number, by: number) => void,
  height?: number,
): void {
  for (const piece of piecesOn(on, pts, height)) {
    for (const floor of floorsIn(piece.floors)) for (let i = 2; i + 1 < piece.pts.length; i += 2) each(floor, piece.pts[i - 2], piece.pts[i - 1], piece.pts[i], piece.pts[i + 1]);
  }
}
