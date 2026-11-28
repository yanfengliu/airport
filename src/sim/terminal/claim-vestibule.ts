import { hasTerminal3ClaimLayout, terminal3ClaimHall } from '../../shared/terminal3-claim.ts';
import type { Terminals } from '../../shared/layout.ts';
import { claimSeparation, PICKUP_RADIUS, type ClaimPosition } from './claim-clearance.ts';
import type { ClaimStance } from './baggage-stands.ts';
import { type Fittings, type InnerWalls, withinAny } from './fittings.ts';
import { FLOOR, type TerminalPlan } from './plan.ts';

const FAMILY_RADIUS = 1.05;
const MAX_WALK = 20;
const MAX_CELLS = 72;

/** Finite receiving positions in the public arrivals hall. Each is a short, wall-clear
 * grid walk from a frontage and stays outside every belt's standing and pickup space. */
export function receivingCells(plan: TerminalPlan, fittings: Fittings, fronts: ClaimStance[][],
  walls: InnerWalls, data: Terminals): number[][] {
  const grid = plan.grids[FLOOR.arrivals];
  const arrivals = data.areas.filter((_, i) => plan.mappedFloors.rooms[i] === 'arrivals');
  const publicKinds = new Set(['hall', 'claim', 'corridor']);
  const halls = arrivals.filter(a => publicKinds.has(a.kind)).map(a => a.poly);
  if (hasTerminal3ClaimLayout(data)) halls.push(terminal3ClaimHall);
  const publicFloor = withinAny(halls);
  const rooms = withinAny([
    ...arrivals.filter(a => !publicKinds.has(a.kind)).map(a => a.poly),
    ...(data.closed ?? []).filter(room => room.floor === 'arrivals').map(room => room.poly),
  ]);
  const occupied = new Uint8Array(grid.count);
  // Mark only grid centres in each protected footprint's bounding box.
  function protect(spot: ClaimPosition) {
    const path = [spot, spot.approach ?? spot, spot.entry ?? spot];
    const x = path.map(p => p.x), y = path.map(p => p.y), gap = 2 * FAMILY_RADIUS;
    const left = Math.max(0, Math.floor((Math.min(...x) - gap - grid.x0) / grid.cell));
    const right = Math.min(grid.cols-1, Math.floor((Math.max(...x) + gap - grid.x0) / grid.cell));
    const bottom = Math.max(0, Math.floor((Math.min(...y) - gap - grid.y0) / grid.cell));
    const top = Math.min(grid.rows-1, Math.floor((Math.max(...y) + gap - grid.y0) / grid.cell));
    for (let row = bottom; row <= top; row++) for (let col = left; col <= right; col++) {
      const id = grid.index[row * grid.cols + col];
      if (id >= 0 && claimSeparation({x:grid.cx[id], y:grid.cy[id]}, spot) < gap * gap) occupied[id] = 1;
    }
  }
  for (const belt of fronts) for (const front of belt) protect(front);
  for (const spots of fittings.claimSpots) {
    for (let i = 0; i < spots.length; i += 3) protect({x:spots[i], y:spots[i+1]});
  }

  const floor = new Int8Array(grid.count);
  function inHall(id: number) {
    if (!floor[id]) {
      const x = grid.cx[id], y = grid.cy[id];
      floor[id] = !grid.extra[id] && publicFloor(x,y) && !rooms(x,y)
        && plan.claimAisles.clear(x,y,x,y) && !walls.across(FLOOR.arrivals,x,y,0,FAMILY_RADIUS,FAMILY_RADIUS) ? 1 : -1;
    }
    return floor[id] === 1;
  }

  const options = fronts.map(belt => {
    const queue = [...new Set(belt.map(s => s.waitCell))].filter(id => id >= 0 && inHall(id));
    const seen = new Set(queue), cells: number[] = [];
    let begin = 0;
    for (let steps = 0; begin < queue.length && steps * grid.cell <= MAX_WALK; steps++) {
      const end = queue.length;
      for (; begin < end; begin++) {
        const cell = queue[begin], x = grid.cx[cell], y = grid.cy[cell];
        if (!occupied[cell] && belt.some(front => (front.x-x)**2 + (front.y-y)**2 < PICKUP_RADIUS**2)) {
          cells.push(cell);
        }
        if ((steps + 1) * grid.cell > MAX_WALK) continue;
        for (let k = 0; k < 4; k++) {
          const next = grid.neighbours[cell * 8 + k];
          if (next < 0 || seen.has(next) || !inHall(next) || grid.through[cell * 8 + k]) continue;
          const u = grid.cx[next], v = grid.cy[next];
          if (!plan.claimAisles.clear(x,y,u,v) || walls.across(FLOOR.arrivals,(x+u)/2,(y+v)/2,
            Math.atan2(v-y,u-x),grid.cell/2,FAMILY_RADIUS)) continue;
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return cells;
  });

  // Neighbouring belts can reach the same hall cells. Take turns choosing the nearest free one.
  const used = new Uint8Array(grid.count), cursor = options.map(() => 0), result = options.map((): number[] => []);
  for (let round = 0; round < MAX_CELLS; round++) {
    for (const [i, cells] of options.entries()) {
      while (cursor[i] < cells.length && used[cells[cursor[i]]]) cursor[i]++;
      if (cursor[i] === cells.length) continue;
      const id = cells[cursor[i]++];
      used[id] = 1;
      result[i].push(id);
    }
  }
  return result;
}
