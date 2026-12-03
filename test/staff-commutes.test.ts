// Where staff coming to work step from one walking grid to another on the way to their staff door
// (src/sim/terminal/staff-commutes.ts), on made-up floors of 1 m cells: a landside hall south of an
// airside one, a wall between them but for a gap; and a hall over another, overlapping. The real
// plan's crossings, and everyone through a change of shift crossing beside a checkpoint, are held
// by test/people.test.ts.
// Bound: the cells chosen, not the walks between them, which are the walking grid's.

import { describe, expect, it } from 'vitest';
import { NavGrid, type Wayfinding } from '../src/sim/behaviour/walking/grid.ts';
import { cellBeside, linkNear, type LinkSearch } from '../src/sim/terminal/staff-commutes.ts';

const WAY: Wayfinding = { edge: 7, within: 4, share: 0.4 };
const rect = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
const grid = (x0: number, y0: number, x1: number, y1: number): NavGrid => new NavGrid([{ outer: rect(x0, y0, x1, y1) }], 1, WAY);
/** A landside hall, and an airside one north of it: a wall along y = 10 from x = 0 to 14, open beyond. */
const land = grid(0, 0, 20, 10);
const air = grid(0, 10, 20, 20);
const throughGap = (from: number, to: number): boolean => {
  // The step from the landside cell to the airside one crosses y = 10 where the wall is not.
  const [ax, ay, bx, by] = [land.cx[from], land.cy[from], air.cx[to], air.cy[to]];
  if (ay === by) return true;
  return ax + ((10 - ay) / (by - ay)) * (bx - ax) > 14;
};
const centre = (g: NavGrid, cell: number): [number, number] => [g.cx[cell], g.cy[cell]];
const search = (over: Partial<LinkSearch>): LinkSearch => ({ near: [4, 9], around: [10, 5], reach: 30, beside: true, ok: throughGap, ...over });

describe('a step from one grid to another', () => {
  it('crosses where the wall leaves a gap, as near as it can to where it is wanted', () => {
    const link = linkNear(land, air, search({}))!;
    // The gap's first column of cells, straight across the line between the halls.
    expect(centre(land, link.from)).toEqual([14.5, 9.5]);
    expect(centre(air, link.to)).toEqual([14.5, 10.5]);
    // Wanted at the far end, it crosses there.
    const far = linkNear(land, air, search({ near: [19, 9] }))!;
    expect(centre(land, far.from)).toEqual([18.5, 9.5]);
  });

  it('finds none beyond its reach, nor where no step will do', () => {
    // Every cell within 6 m of the west end is behind the wall.
    expect(linkNear(land, air, search({ around: [0, 9], reach: 6 }))).toBeNull();
    expect(linkNear(land, air, search({ ok: () => false }))).toBeNull();
  });

  it('goes down between levels only where both have floor at the same point', () => {
    // A hall above, x 0 to 20, over one below, x 10 to 30: the way down nearest (25, 5) is at the
    // overlap's east edge, and its two cells are one above the other.
    const below = grid(10, 0, 30, 10);
    const down = linkNear(land, below, { near: [25, 5], around: [25, 5], reach: 40, beside: false, ok: () => true })!;
    expect(centre(land, down.from)[0]).toBe(19.5);
    expect(centre(below, down.to)).toEqual(centre(land, down.from));
    // A step to the side allowed, it would go down a cell's width east of the floor above, to be
    // nearer: which is why a way down takes the same point.
    const aside = linkNear(land, below, { near: [25, 5], around: [25, 5], reach: 40, beside: true, ok: () => true })!;
    expect([centre(land, aside.from)[0], centre(below, aside.to)[0]]).toEqual([19.5, 20.5]);
  });
});

describe('the cell a staff door is walked to', () => {
  it('is the cell the door stands in', () => {
    expect(centre(land, cellBeside(land, [3.2, 4.7], 5, () => false))).toEqual([3.5, 4.5]);
  });

  it('is, for a door off the grid, the nearest cell beside it with nothing between, within reach', () => {
    // Just east of the hall: the nearest cell.
    expect(centre(land, cellBeside(land, [21, 5.2], 5, () => true))).toEqual([19.5, 5.5]);
    // A wall north of y = 5 between: the nearest south of it.
    expect(centre(land, cellBeside(land, [21, 5.2], 5, (_x, y) => y < 5))).toEqual([19.5, 4.5]);
    // Further off than the reach, if only just, though within the cells looked at: none.
    expect(cellBeside(land, [24.6, 5.2], 5, () => true)).toBe(-1);
    expect(centre(land, cellBeside(land, [24.4, 5.2], 5, () => true))).toEqual([19.5, 5.5]);
  });
});
