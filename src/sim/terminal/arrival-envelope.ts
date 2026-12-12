// Common floor outline and exposed glass. The walkers need the very same spans the
// cutaway draws, including where a claim hall sticks out past the terminal outline.
import type { PolygonData, Terminals as TerminalData } from '../../shared/layout.ts';
import { passengerFloorEvidence } from '../../shared/passenger-floor-evidence.ts';
import { reachesArrivals } from '../../shared/storeys.ts';
import { FLOOR_EDGE, MOST_MARGIN } from '../../shared/paving.ts';
import { withinAny } from './fittings.ts';
import { FLOOR, type TerminalPlan } from './plan.ts';
import { arrivalCells } from './arrival-cells.ts';

type Point = [number, number];
type Wall = [number, number, number, number];
type Contains = (x: number, y: number) => boolean;

/** Real facade portions adjoining supported downstairs floor. The edge of an inferred walking
 * area inside the building is not evidence of an interior wall. */
function facade(polys: PolygonData[], contains: Contains, doorPoints: Point[], inside?: Contains): Wall[] {
  const spans: Wall[] = [];
  for (const poly of polys) for (const ring of [poly.outer, ...(poly.holes ?? [])]) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const ax = ring[j], ay = ring[j + 1], dx = ring[i] - ax, dy = ring[i + 1] - ay;
      const length = Math.hypot(dx, dy);
      if (length < 0.05) continue;
      const ux = dx / length, uy = dy / length;
      const ends = [0, length];
      const steps = Math.ceil(length / 1.25);
      for (let k = 1; k < steps; k++) ends.push(k * length / steps);
      const doors: [number, number][] = [];
      for (const [x, y] of doorPoints) {
        const along = (x - ax) * ux + (y - ay) * uy;
        if (along < -0.75 || along > length + 0.75 || Math.abs((x - ax) * uy - (y - ay) * ux) > 0.6) continue;
        const lo = Math.max(0, along - 0.75), hi = Math.min(length, along + 0.75);
        doors.push([lo, hi]);
        ends.push(lo, hi);
      }
      ends.sort((a, b) => a - b);
      let start: number | undefined;
      for (let k = 1; k < ends.length; k++) {
        if (ends[k] - ends[k - 1] < 1e-6) continue;
        const mid = (ends[k - 1] + ends[k]) / 2, x = ax + ux * mid, y = ay + uy * mid;
        const exposed = !inside?.(x, y) && contains(x - 0.18 * uy, y + 0.18 * ux) !== contains(x + 0.18 * uy, y - 0.18 * ux);
        if (exposed && !doors.some(([lo, hi]) => lo < mid && mid < hi)) start ??= ends[k - 1];
        else if (start !== undefined) {
          spans.push([ax + ux * start, ay + uy * start, ax + ux * ends[k - 1], ay + uy * ends[k - 1]]);
          start = undefined;
        }
      }
      if (start !== undefined) spans.push([ax + ux * start, ay + uy * start, ax + dx, ay + dy]);
    }
  }
  return spans;
}

export type FloorPlan = Pick<TerminalPlan, 'grids' | 'mappedFloors' | 'storeys' | 'buildingAt' | 'arrivalsSlab' | 'levelHeightAt' | 'paving'>;

export function arrivalEnvelope(data: TerminalData, plan: FloorPlan) {
  // The buildings their arrivals floor is in, as the plan has it: not a bridge whose underside is higher than that.
  const lowerAt = data.buildings.flatMap((b, i) => (reachesArrivals(b, plan.storeys[i]) ? [i] : []));
  const buildings = lowerAt.map(i => data.buildings[i]);
  const evidence = passengerFloorEvidence(data);
  const publicKinds = new Set(['claim', 'hall', 'corridor', 'toilets', 'shop', 'food']);
  // The operating floor is authoritative at gates, lounges and staffed facilities. A
  // building's numeric OSM level alone does not relocate those places or their finishes.
  const roomFloors = data.areas.map((a, i) =>
    (publicKinds.has(a.kind) ? evidence.rooms[i] : undefined) ?? plan.mappedFloors.rooms[i]);
  const publicRooms = data.areas.filter((a, i) => publicKinds.has(a.kind) && roomFloors[i] === 'arrivals');
  const customsRooms = data.areas.filter((a, i) => a.kind === 'customs' && roomFloors[i] === 'arrivals');
  // The SFO map supplies public floors for halls that have no individual OSM room.
  const rooms = [...new Set([...publicRooms, ...customsRooms, ...evidence.publicArrivalAreas].map(a => a.poly))];
  const withinShell = withinAny(buildings.map(b => b.poly)), withinRoom = withinAny(rooms);
  // A building whose arrivals floor is a storey up, over the roads, with no gates, has it all over:
  // a slab is not left out where nobody walks, as a floor on the ground is (plan.ts, storeys.ts).
  const raised = lowerAt.filter(i => plan.arrivalsSlab[i]);
  const withinRaised = withinAny(raised.map(i => data.buildings[i].poly));
  // The cells walked, and beside them the cells not walked for a road running through the floor
  // nearby (paving.ts): the floor reaches to the road's edge, where it is cut.
  const byRoad = (x: number, y: number): boolean => !plan.paving.clear(x, y, plan.levelHeightAt('arrivals', x, y), MOST_MARGIN);
  const cells = arrivalCells(plan.grids[FLOOR.arrivals], withinShell, byRoad);
  // The floor walked, the raised slabs and the mapped public rooms, but not where a road runs through them.
  const contains = (x: number, y: number) => (withinRoom(x, y) || withinRaised(x, y) || (cells.contains(x, y) && withinShell(x, y))) && plan.paving.clear(x, y, plan.levelHeightAt('arrivals', x, y), FLOOR_EDGE);
  return {
    lowerAt, raised, cells, evidence,
    roomFloors,
    rooms,
    contains,
    glazing() {
      const doors: Point[] = data.pois.filter(p => p.kind === 'door' &&
        evidence.doorFloor(p.x, p.y, p.level) === 'arrivals').map(p => [p.x, p.y]);
      // A hall boundary inside the terminal is a partition, with openings in the
      // walking plan. Glazing it as well closed the exits into claims A and G where
      // the next walked cell fell just short of the hall. Only glaze its extensions.
      const halls = publicRooms.filter(a => a.kind === 'hall' || a.kind === 'claim').map(a => a.poly);
      return [
        ...facade(buildings.map(b => b.poly), contains, doors),
        ...facade(halls, contains, doors, withinShell),
      ];
    },
  };
}
