import type { Terminals } from '../../shared/layout.ts';
import { insidePolygon, orient, SIZE, type Fitting } from './fittings.ts';
import { FLOOR } from './plan.ts';
import { passengerFloorEvidence } from '../../shared/passenger-floor-evidence.ts';

/** Approximate furnishings inside the mapped café. The public lobby polygon sets which side
 * the counter serves. The shop, its staff and its equipment share one storey.
 * https://www.flysfo.com/passengers/shop-dine-relax/starbucks */
export function arrivalsCafeFittings(terminals: Terminals, evidence: ReturnType<typeof passengerFloorEvidence>): Fitting[] {
  const cafe = terminals.areas.find((area, i) => area.name === 'Starbucks' && area.kind === 'food' && evidence.rooms[i] === 'arrivals');
  const hall = terminals.areas.find((area, i) => area.name === 'International arrival waiting area' && evidence.rooms[i] === 'arrivals');
  if (!cafe || !hall) return [];
  const frame = orient(cafe.poly), lobby = orient(hall.poly);
  const side = Math.sign((lobby.x - frame.x) * -frame.uy + (lobby.y - frame.y) * frame.ux);
  if (!side) return [];
  const nx = -side * frame.uy, ny = side * frame.ux;
  const heading = Math.atan2(ny, nx) + Math.PI / 2, items: Fitting[] = [];
  function put(kind: 'counter' | 'kitchen', along: number, across: number) {
    const [length, width, height] = SIZE[kind];
    const x = frame.x + frame.ux * along + nx * across, y = frame.y + frame.uy * along + ny * across;
    for (const u of [-length / 2, length / 2]) for (const v of [-width / 2, width / 2]) {
      if (!insidePolygon(cafe!.poly, x + frame.ux * u + nx * v, y + frame.uy * u + ny * v)) return;
    }
    items.push({kind, x, y, floor: FLOOR.arrivals, heading, length, width, height, tint: 0});
  }
  for (const along of [-3, -1, 1, 3]) put('counter', along, 0.15);
  for (const along of [-3, -1, 1, 3]) put('kitchen', along, -frame.halfW + SIZE.kitchen[1] / 2 + 0.18);
  return items;
}
