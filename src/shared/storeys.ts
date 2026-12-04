// How high each walking floor of a terminal building stands above the ground, metres.
//
// The domestic terminals have baggage claim on the ground (SFO's Level 1) and check-in and the
// gates a storey up (Level 2). The International Terminal stands a storey higher: its main hall
// spans the airport's access roads, which cross under it at the ground, with customs, immigration
// and baggage claim on Level 2 and check-in on Level 3. The map numbers the levels the same way
// (`ARRIVALS_LEVEL` in passenger-floor-evidence.ts: arrivals mapped at 0 in the domestic terminals
// and at 1 in the international buildings), and its roads say how high a storey is: the hall's two
// curb roads along its west front are on the first and second road layers, 6.5 m and 11.5 m up
// (`layerHeight` in tools/osm/roads.ts), and a floor stands at its kerb 0.7 m above the road, as
// the domestic departures floors stand over their 6.5 m road.
//
// The gates are at the jet bridges' height in every building, so the floor past security is too.

import { DEPARTURES_FLOOR_HEIGHT } from './jet-bridge.ts';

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
