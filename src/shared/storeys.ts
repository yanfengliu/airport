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
import type { PolygonData, TerminalBuilding } from './layout.ts';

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
