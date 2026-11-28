import { closestOnSegment } from '../../shared/geo.ts';
import { passengerFloorEvidence } from '../../shared/passenger-floor-evidence.ts';
import type { Terminals } from '../../shared/layout.ts';
import type { TerminalPlan } from './plan.ts';

/** Freestanding public fixtures mapped on an arrivals storey. Face away from the closest partition. */
export function arrivalAmenities(data: Terminals, plan: TerminalPlan) {
  const levels = passengerFloorEvidence(data);
  return data.pois.flatMap(point => {
    if (point.kind !== 'atm' && point.kind !== 'water') return [];
    if (levels.locate(point.x, point.y, point.level)?.floor !== 'arrivals') return [];
    let nearest = Infinity, facing = 0;
    for (const wall of plan.walls) {
      if (wall.floor !== 'arrivals') continue;
      for (let i = 2; i < wall.pts.length; i += 2) {
        const [ax, ay, bx, by] = wall.pts.slice(i - 2, i + 2);
        const foot = closestOnSegment([point.x, point.y], [ax, ay], [bx, by]);
        if (foot.distance >= nearest) continue;
        nearest = foot.distance;
        facing = Math.atan2(point.y - foot.point[1], point.x - foot.point[0]);
      }
    }
    return [{ kind: point.kind === 'atm' ? 'atm' as const : 'bottlefiller' as const, point, facing }];
  });
}
