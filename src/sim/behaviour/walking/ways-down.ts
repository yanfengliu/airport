// How a walker on one floor comes down (or up) to another on its way to a goal there, the floors
// joined by stairs, escalators and lifts the model does not draw: someone changing floor lands on
// the nearest cell of the new floor to where they stand (`STEP.floor`, src/sim/terminal/people.ts),
// so where they change floor decides which piece of it they land on. Where a road at the ground cuts
// a floor in two, the piece under them may not be joined to where they are going.

import { UNREACHABLE, type NavGrid } from './grid.ts';

/**
 * How someone at (x, y) on the floor `above` comes down to the floor `below` on their way to a goal
 * there, whose field on `below` is `toGoal`: 'here', where they stand, if they would land on floor
 * joined to the goal, on the nearest cell below within `reach`; else by the way down of `ways` (each
 * a point and its field on `above`) nearest on foot of those they can walk to that land on such
 * floor; else 'none'. Until 4 December (review 0 of work unit 9, F14) the airport's asked only that
 * the floor below reach some claim hall, wherever they were going, and gave one answer for coming
 * down where they stood and for there being no way down at all.
 */
export function wayDown<W extends { x: number; y: number }>(above: NavGrid, below: NavGrid, reach: number, toGoal: Uint16Array, ways: readonly (readonly [W, Uint16Array])[], x: number, y: number): W | 'here' | 'none' {
  const lands = (px: number, py: number): boolean => {
    const landing = below.nearestCell(px, py, reach);
    return landing >= 0 && toGoal[landing] !== UNREACHABLE;
  };
  if (lands(x, y)) return 'here';
  const from = above.nearestCell(x, y, reach);
  let best: W | null = null;
  let bestOnFoot: number = UNREACHABLE;
  if (from >= 0) {
    for (const [way, onFoot] of ways) {
      if (onFoot[from] < bestOnFoot && lands(way.x, way.y)) {
        best = way;
        bestOnFoot = onFoot[from];
      }
    }
  }
  return best ?? 'none';
}
