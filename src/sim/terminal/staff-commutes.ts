// Where staff coming to work from the ways into the building step from one walking grid to
// another on the way to their staff door, and back on the way home (work unit 7, M2). The
// departures level is walked on two grids, landside and airside, which meet beside each
// checkpoint: staff for a post airside cross there, beside the lanes, as travellers cross once
// screened. The arrivals level lies below, gone down to where both levels have floor, as travellers
// leaving by the garage go up. The walks themselves are the walking grid's fields.

import type { NavGrid } from '../behaviour/walking/grid.ts';
import type { Point } from './staff-doors.ts';

/** A step from a cell of one walking grid, `from`, to a cell of another, `to`. */
export interface Link {
  from: number;
  to: number;
}

/** Where a link is looked for, and which steps will do. */
export interface LinkSearch {
  /** The link nearest this point is taken, measured from the middle of its step. */
  near: Point;
  /** Only cells of the first grid within `reach` metres of `around` are looked at. */
  around: Point;
  reach: number;
  /**
   * Whether the other grid's cell may be a cell's width to one side, a step across on one level,
   * or only at the same point, a way down between levels.
   */
  beside: boolean;
  /** Whether a step may be taken from a cell of the first grid to one of the second: nothing between them, and each joined to where the walk goes on. */
  ok(from: number, to: number): boolean;
}

/**
 * The cell of `grid` a point is walked to and from: the cell it stands in, or, where it stands in
 * none, the cell whose centre is nearest it within `reach` metres from which `clear` allows a
 * straight step to it. -1 when there is none.
 */
export function cellBeside(grid: NavGrid, point: Point, reach: number, clear: (x: number, y: number) => boolean): number {
  const own = grid.cellAt(point[0], point[1]);
  if (own >= 0) return own;
  const r = Math.ceil(reach / grid.cell);
  const [col, row] = [Math.floor((point[0] - grid.x0) / grid.cell), Math.floor((point[1] - grid.y0) / grid.cell)];
  let best = -1;
  let bestD = Infinity;
  for (let j = row - r; j <= row + r; j += 1) {
    for (let i = col - r; i <= col + r; i += 1) {
      if (i < 0 || j < 0 || i >= grid.cols || j >= grid.rows) continue;
      const cell = grid.index[j * grid.cols + i];
      if (cell < 0) continue;
      const d = Math.hypot(grid.cx[cell] - point[0], grid.cy[cell] - point[1]);
      if (d > reach || d >= bestD || !clear(grid.cx[cell], grid.cy[cell])) continue;
      best = cell;
      bestD = d;
    }
  }
  return best;
}

/** Where the other grid's cell may be: at the same point, or a cell's width to one side. */
const AT = [[0, 0]] as const;
const AT_OR_BESIDE = [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]] as const;

/**
 * The link from grid `from` to grid `to` nearest `search.near`: a cell of `from` within reach, and
 * the cell of `to` at its centre or, where `beside`, a cell's width to one side, that `ok` allows.
 * Of links as near, the first found. Null when there is none.
 */
export function linkNear(from: NavGrid, to: NavGrid, search: LinkSearch): Link | null {
  let best: Link | null = null;
  let bestD = Infinity;
  const offsets = search.beside ? AT_OR_BESIDE : AT;
  const [ax, ay] = search.around;
  const [nx, ny] = search.near;
  const reach = search.reach;
  // Walk only grid cells whose centre can lie within `reach` of `around`, in row-major order
  // (identical to increasing cell id `c`, so equal-distance ties keep the exact same first match).
  const r0 = Math.max(0, Math.floor((ay - reach - from.y0) / from.cell));
  const r1 = Math.min(from.rows - 1, Math.floor((ay + reach - from.y0) / from.cell));
  const c0 = Math.max(0, Math.floor((ax - reach - from.x0) / from.cell));
  const c1 = Math.min(from.cols - 1, Math.floor((ax + reach - from.x0) / from.cell));
  const { index, cols, cx, cy, cell } = from;
  for (let row = r0; row <= r1; row += 1) {
    const rowBase = row * cols;
    for (let col = c0; col <= c1; col += 1) {
      const c = index[rowBase + col];
      if (c < 0) continue;
      const x = cx[c];
      const y = cy[c];
      if (Math.hypot(x - ax, y - ay) > reach) continue;
      for (const [dx, dy] of offsets) {
        const t = to.cellAt(x + dx * cell, y + dy * cell);
        if (t < 0) continue;
        const d = Math.hypot((x + to.cx[t]) / 2 - nx, (y + to.cy[t]) / 2 - ny);
        if (d >= bestD || !search.ok(c, t)) continue;
        best = { from: c, to: t };
        bestD = d;
      }
    }
  }
  return best;
}
