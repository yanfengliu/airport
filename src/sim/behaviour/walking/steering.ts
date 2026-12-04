// How a walker steps across a walking grid (grid.ts) towards a goal: the pace a crowd allows, and
// which cell to make for next. Thousands walk downhill on shared distance fields; asked, a walker
// picks among the cells round it the nearest the goal that it can see past what stands in the way,
// if that is nearer than the one it is making for, so that, told which that is, it never turns
// back; and, if it cannot see the cell it chose from where it stands, it goes by the middle of its
// own first. When to ask, where in a cell a walker stands and how many stand in each cell are the
// simulation's own (the airport's are in `People.walk`, src/sim/terminal/people.ts). Among cells
// nearly as near, a preference of its own spreads a crowd across a hall instead of filing it down
// one line of cells.

import { UNREACHABLE, type NavGrid } from './grid.ts';
import type { Obstacles } from './obstacles.ts';

/** The pace a crowd allows, as a share of a walker's own speed: by how many stand in the cell it makes for. */
export interface CrowdPace {
  /** More than `busy` people in the cell: `busyPace`; more than `packed`: `packedPace`. */
  busy: number;
  busyPace: number;
  packed: number;
  packedPace: number;
}

/** The share of its own speed a walker goes at, making for a cell with `crowd` people in it. */
export function paceIn(p: Readonly<CrowdPace>, crowd: number): number {
  return crowd > p.packed ? p.packedPace : crowd > p.busy ? p.busyPace : 1;
}

/**
 * A walker's own fixed preference in [0, 1), from its id: which of two nearly as good ways it
 * takes. Knuth's multiplicative hashing (2654435761 is 2³² over the golden ratio), so that walkers
 * near in id are not near in preference.
 */
export function preference(id: number): number {
  return ((id * 2654435761) >>> 0) / 4294967296;
}

/**
 * Of a walker at (x, y) in `cell` and the cells round it, the one nearest the goal of `field` whose
 * middle it can see past the obstacles (any, with none given), if that is nearer than the one it
 * is making for (`target`); else that one still, unless it is at its place there (`there`) with
 * nothing nearer in sight; then the field's own step from its cell (`NavGrid.downhill`), which may
 * be through a wall, a rope or a piece of furniture where the way round is longer. Among those
 * nearly as near (the grid's `way`), `choice` picks, so a crowd spreads across a hall.
 */
export function nextCell(grid: NavGrid, field: Uint16Array, x: number, y: number, cell: number, target: number, there: boolean, level: Obstacles | undefined, choice: number): number {
  const bound = target >= 0 ? field[target] : UNREACHABLE;
  let best = -1;
  let bestCost = bound;
  let second = -1;
  let secondCost = UNREACHABLE;
  for (let k = -1; k < 8; k += 1) {
    const n = k < 0 ? cell : grid.neighbours[cell * 8 + k];
    if (n < 0) continue;
    const cost = field[n];
    if (cost >= secondCost || cost >= bound || (level && level.crosses(x, y, grid.cx[n], grid.cy[n]))) continue;
    if (cost < bestCost) {
      [second, secondCost] = [best, bestCost];
      [best, bestCost] = [n, cost];
    } else {
      [second, secondCost] = [n, cost];
    }
  }
  if (best >= 0) return second >= 0 && secondCost - bestCost <= grid.way.within && choice < grid.way.share ? second : best;
  if (target >= 0 && !there) return target;
  return grid.downhill(field, cell, choice);
}

/** Within this of a cell's middle each way, metres, a walker is at it: where it stands may be kept less finely than the middle. */
const AT_MIDDLE = 0.01;

/**
 * Whether a walker at (x, y) in `cell`, choosing to make for `next`, goes by the middle of its own
 * cell first: when from where it stands, off that middle, it cannot see `next`'s middle past the
 * obstacles (any, with none given), but can see its own. The field's ways run from middle to
 * middle, so from there the way on is the one the field was worked out on. Beside a doorway, at a
 * place of its own off the middle of the doorway's cell, the cell beyond can lie round the end of
 * the wall, and the straight way to it through the wall's end, as at the Domestic Garage's door on
 * 3 December. At the middle already, or unable to see it, it goes on as it chose.
 */
export function byTheMiddle(grid: NavGrid, x: number, y: number, cell: number, next: number, level: Obstacles | undefined): boolean {
  if (!level) return false;
  const [mx, my] = [grid.cx[cell], grid.cy[cell]];
  if (Math.abs(x - mx) < AT_MIDDLE && Math.abs(y - my) < AT_MIDDLE) return false;
  return level.crosses(x, y, grid.cx[next], grid.cy[next]) && !level.crosses(x, y, mx, my);
}

/**
 * The cell a walker at (x, y) takes on coming onto a grid: the one it stands in; off the grid, the
 * nearest within `reach` whose middle it can see past the obstacles (any, with none given), since
 * from off the grid it makes for that middle straight; with none in sight, the nearest; -1 with
 * none within reach. Taking the nearest, someone come out of Boarding Area A onto the claim halls'
 * floor beside it, across a wall from that floor's nearest cell, walked through the wall to it.
 */
export function cellToTake(grid: NavGrid, x: number, y: number, reach: number, level: Obstacles | undefined): number {
  const nearest = grid.nearestCell(x, y, reach);
  if (nearest < 0 || !level || grid.cellAt(x, y) >= 0 || !level.crosses(x, y, grid.cx[nearest], grid.cy[nearest])) return nearest;
  // Every cell within reach, nearest first, and the first of them in sight.
  const far = (id: number): number => Math.hypot(grid.cx[id] - x, grid.cy[id] - y);
  const within: number[] = [];
  const [c0, c1] = [Math.max(0, Math.floor((x - reach - grid.x0) / grid.cell)), Math.min(grid.cols - 1, Math.floor((x + reach - grid.x0) / grid.cell))];
  const [r0, r1] = [Math.max(0, Math.floor((y - reach - grid.y0) / grid.cell)), Math.min(grid.rows - 1, Math.floor((y + reach - grid.y0) / grid.cell))];
  for (let r = r0; r <= r1; r += 1) {
    for (let c = c0; c <= c1; c += 1) {
      const id = grid.index[r * grid.cols + c];
      if (id >= 0 && far(id) <= reach) within.push(id);
    }
  }
  within.sort((a, b) => far(a) - far(b) || a - b);
  for (const id of within) if (!level.crosses(x, y, grid.cx[id], grid.cy[id])) return id;
  return nearest;
}
