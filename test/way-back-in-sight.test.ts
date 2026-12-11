// The next stretch of a walk down a field whose way ahead comes back into clear sight past a cell
// out of it (`nextStretch`, src/sim/behaviour/walking/steering.ts), on a made-up hall, nothing of
// the airport.
//
// Among a shop's shelves, on a day drawn with the car parks laid within their outlines (seed 8 from
// 07:00, 10 December), a shopper's way ahead ran a cell north, a cell east out of sight and a cell
// south, a metre from where they stood. The search for the furthest cell in clear sight, by halving,
// took the cells in sight for a run from the first and found the cell north. They walked 4 m north
// and 5 m back south past where they had set out: 7.9 m out of their way, where the walking test
// (test/walking-clear.test.ts, 'turns where something is in the way, seldom out of it') allows 7.
//
// Not mended, and not held here: a walk looks no further than its next stretch. On seeds 5 and 6
// of that test from 07:00, main walked 9.8 m and 10.8 m out of the way before this change. On seed
// 6 the walkers at check-in go into a pocket, the one cell ahead in sight, and from there round
// what stands beyond it, back past where they were: still 10.8 m with this change. On seed 5 a
// passenger up from a seat, with nothing ahead in sight, went round to a cell past what was in the
// way by a way that overshot it and came back. With this change people are elsewhere by 07:00, and
// the worst on seed 5 is 6.9 m, but that cause is still there.
//
// Bound: one hall 40 m by 25 m in cells of 2.5 m, a shelf and a wall.

import { describe, expect, it } from 'vitest';
import { NavGrid, type Wayfinding } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { cellsAhead, nextStretch, standsIn, type LookAhead, type Stretch } from '../src/sim/behaviour/walking/steering.ts';

const WAY: Wayfinding = { edge: 7, within: 4, share: 0.4 };
const LOOK: LookAhead = { cells: 16, most: 128, past: 5, clear: 0.25, arrived: 12 };
const rect = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];

describe('the next stretch of a walk whose way ahead comes back into sight by the walker', () => {
  // A hall 40 m by 25 m. The walker stands in the west of the cell at its west wall from (0, 10) to
  // (2.5, 12.5), with a shelf across the cell's south-east from (1, 10) to (2.5, 11.5), and a wall
  // along y = 10 from x = 2.6 to the hall's east wall. Both are costly to step across on the grid.
  // The field's way from there to the hall's far end below the wall goes round the shelf: a cell
  // north-east, a cell east, back to the cell south of the walker's, and on east below the wall.
  const grid = new NavGrid([{ outer: rect(0, 0, 40, 25) }], 2.5, WAY);
  const level = new Obstacles();
  for (const [ax, ay, bx, by] of [[1, 10, 2.5, 11.5], [2.6, 10, 40, 10]]) {
    level.add(ax, ay, bx, by);
    grid.addWall(ax, ay, bx, by, 120);
  }
  const field = grid.field([grid.cellAt(38.75, 8.75)]);
  const [x, y, ox, oy] = [0.5, 10.9, -0.6, 0.4];
  const cell = grid.cellAt(x, y);
  const south = grid.cellAt(1.25, 8.75);
  /** Where the walker stands in a cell, and whether that is in clear sight from where they are, a body's width wide, as the walk judges it. */
  const seen = (c: number): { x: number; y: number; clear: boolean } => {
    const at = { x: 0, y: 0 };
    const stands = standsIn(grid, c, ox, oy, level, LOOK.clear, undefined, at);
    const width = Math.min(LOOK.clear, level.clearance(x, y, LOOK.clear) * 0.98);
    return { ...at, clear: stands && grid.alongFloor(x, y, at.x, at.y) && !level.within(x, y, at.x, at.y, width) };
  };

  it("is the shopper's: in clear sight a cell ahead, then out of it, then back in sight by the walker, and on out of sight", () => {
    const way: number[] = [];
    const n = cellsAhead(grid, field, cell, 0, LOOK.arrived, LOOK.cells, way);
    expect(n).toBe(LOOK.cells);
    expect(way.slice(0, n).map((c) => seen(c).clear)).toEqual([true, false, true, ...Array<boolean>(n - 3).fill(false)]);
    expect(way[2]).toBe(south);
    // The cell back in sight is nearer the walker than the first: to go to the first and come back
    // is more than the first stretch's length out of the way.
    const [first, back] = [seen(way[0]), seen(way[2])];
    expect(Math.hypot(back.x - x, back.y - y)).toBeLessThan(Math.hypot(first.x - x, first.y - y) / 2);
  });

  it('goes straight to the cell back in sight, the furthest of the way in clear sight, not to the first one and back', () => {
    const out: Stretch = { cell: -1, x: 0, y: 0, via: null, forced: false };
    expect(nextStretch(grid, field, x, y, cell, ox, oy, 0, level, undefined, LOOK, undefined, out)).toBe(true);
    expect(out.cell).toBe(south);
    const at = seen(south);
    expect([out.x, out.y]).toEqual([at.x, at.y]);
    expect(out.via).toBe(null);
    expect(out.forced).toBe(false);
  });
});
