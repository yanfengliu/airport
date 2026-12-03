// How a walker steps across a walking grid (grid.ts) towards a goal: the pace a crowd allows, and
// which cell to make for next. Thousands walk downhill on shared distance fields; asked, a walker
// picks among the cells round it the nearest the goal that it can see past what stands in the way,
// if that is nearer than the one it is making for, so that, told which that is, it never turns
// back. When to ask, where in a cell a walker stands and how many stand in each cell are the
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
