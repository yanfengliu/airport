// How a walker steps across a walking grid (grid.ts) towards a goal: the pace a crowd allows, and
// the next stretch of its walk. Thousands walk down shared distance fields; asked, a walker looks
// along the field's way ahead for the furthest place it can walk straight to, a body's width clear
// of what stands on the floor, and round what stands between by the corners of the way round it
// (ways-round.ts), so that down a hall aslant the grid it walks one straight line, where it had
// stepped from one cell's middle to the next. When to ask, where in a cell a walker stands and how
// many stand in each cell are the simulation's own (the airport's are in `People.walk`,
// src/sim/terminal/people.ts). Among ways nearly as good, a preference of its own spreads a crowd
// across a hall instead of filing it down one line of cells.

import { hypot } from '../geometry.ts';
import { UNREACHABLE, type NavGrid } from './grid.ts';
import type { Obstacles } from './obstacles.ts';
import type { WaysRound } from './ways-round.ts';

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

/** Within this of a cell's middle each way, metres, a walker is at it: where it stands may be kept less finely than the middle. */
const AT_MIDDLE = 0.01;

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
  const far = (id: number): number => hypot(grid.cx[id] - x, grid.cy[id] - y);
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

/** How a walker on a field picks its way ahead. */
export interface LookAhead {
  /** How many cells down the field it looks along for the furthest place it can walk straight to. */
  readonly cells: number;
  /** How many at the most: where the furthest of those is in clear sight it looks as far again, and again. */
  readonly most: number;
  /** How many cells on it looks for one to go round to, where the field's next step is through something there is no way round into. */
  readonly past: number;
  /** Metres its way keeps from what walkers keep clear of: half a body's width. */
  readonly clear: number;
  /** A field's value at or below which a walk has arrived, tenths of a cell: the way ahead is looked along no further. */
  readonly arrived: number;
  /** How many stretches on it looks, at the most, from the end of the one it picks, for somewhere further on in clear sight. */
  readonly on: number;
}

/** The next stretch of a walk down a field. */
export interface Stretch {
  /** The cell it ends in, and where in it. */
  cell: number;
  x: number;
  y: number;
  /** The corners gone by on the way there, x, y in pairs, where the way is round something; else null. */
  via: number[] | null;
  /** Whether it goes through what stands between, the field's own way there with no way round it near. */
  forced: boolean;
}

/**
 * The cells down `field` from `cell`, each the field's own step from the one before
 * (`NavGrid.downhill`, by the walker's own `choice`), into `out`: as many as `most`, and none
 * beyond the first within `arrived` of the goal. How many there are: none from a cell at the goal,
 * or cut off from it. With `have` of them in `out` already, on from the last of those.
 */
export function cellsAhead(grid: NavGrid, field: Uint16Array, cell: number, choice: number, arrived: number, most: number, out: number[], have = 0): number {
  let n = have;
  let at = have ? out[have - 1] : cell;
  if (have && field[at] <= arrived) return n;
  while (n < most) {
    const next = grid.downhill(field, at, choice);
    if (next === at) break;
    out[n++] = next;
    if (field[next] <= arrived) break;
    at = next;
  }
  return n;
}

const HERE = { x: 0, y: 0 };

/**
 * Where a walker stands in `cell`, into `out`: a little off its middle, each their own way
 * (`ox`, `oy`), where nothing walkers keep clear of comes within `clear` of that place or lies
 * between the middle and it; else the middle, where nothing comes within `clear` of that. False
 * where neither does: a cell with a wall or a piece of furniture over its middle is walked through,
 * not stood in.
 */
export function standsIn(grid: NavGrid, cell: number, ox: number, oy: number, level: Obstacles | undefined, clear: number, also: ((ax: number, ay: number, bx: number, by: number) => boolean) | undefined, out: { x: number; y: number }): boolean {
  const [mx, my] = [grid.cx[cell], grid.cy[cell]];
  const [gx, gy] = [mx + ox, my + oy];
  const free = (x: number, y: number): boolean => (!level || level.clearance(x, y, clear) >= clear) && (!also || also(x, y, x, y));
  if ((ox !== 0 || oy !== 0) && grid.cellAt(gx, gy) === cell && free(gx, gy) && !(level && level.crosses(mx, my, gx, gy))) {
    out.x = gx;
    out.y = gy;
    return true;
  }
  out.x = mx;
  out.y = my;
  return free(mx, my);
}

const WAY: number[] = [];

/** The stretches after the one picked, looked at as it is picked (`nextStretch`): as many as `look.on`, made as first needed. */
const CHAIN: Stretch[] = [];

/**
 * `s` cut short at the first corner of its way round whose cell is nearer the goal by the field
 * than the cell it ends in: the walker sets out anew from there. The way round a wall to the next
 * cell, the other side of it, can be all round what the wall is part of, past cells much nearer
 * the goal: whoever came to Checkpoint 8's line from the hall south of it went round the line by
 * its mouth, 8 m back along its far side to the cell behind the wall, and back again. (Until 10
 * December the walk set out anew as it came to such a corner, `People.walk`, and the stretch
 * looked on from was the one it would not finish.)
 */
function cutAtCorner(grid: NavGrid, field: Uint16Array, s: Stretch): void {
  const via = s.via;
  if (!via) return;
  for (let i = 0; i < via.length; i += 2) {
    const c = grid.cellAt(via[i], via[i + 1]);
    if (c < 0 || c === s.cell || field[c] >= field[s.cell]) continue;
    [s.cell, s.x, s.y] = [c, via[i], via[i + 1]];
    s.via = i ? via.slice(0, i) : null;
    return;
  }
}

/**
 * Whether (bx, by) is in clear sight from (ax, ay): on the floor all along, where (ax, ay) is on
 * it, and a body's width clear of what walkers keep clear of, or as near it as either end stands;
 * and clear of whatever else there is.
 */
function inSight(grid: NavGrid, level: Obstacles | undefined, clear: number, also: ((ax: number, ay: number, bx: number, by: number) => boolean) | undefined, ax: number, ay: number, bx: number, by: number): boolean {
  if (grid.cellAt(ax, ay) >= 0 && !grid.alongFloor(ax, ay, bx, by)) return false;
  if (level) {
    const r = Math.min(clear, level.clearance(ax, ay, clear), level.clearance(bx, by, clear)) * 0.98;
    if (r > 0.001 ? level.within(ax, ay, bx, by, r) : level.crosses(ax, ay, bx, by)) return false;
  }
  return !also || also(ax, ay, bx, by);
}

/**
 * The next stretch of the walk of someone at (x, y), counted in `cell`, down `field`, into `out`;
 * false with nowhere to go, at the goal or cut off from it. A walker asks on setting out and at
 * the end of each stretch, never between, so where it walks does not turn on when it is asked.
 *
 * It picks a stretch from what it can see from where it stands (`stretchFrom`), and looks on at
 * the `look.on` stretches it would pick after it, each from where the one before ends. Where a
 * corner or the end of one of them is in clear sight from where it stands or from a corner of this
 * stretch, it goes straight on from the first of those it is in sight from to the furthest of
 * them, and on by the rest of that stretch, as one; and looks on again from there. Picking from
 * what it could see alone, a walk to Checkpoint F's line went into a pocket, the one cell of its
 * way it could see, and from the middle of that cell round what stood beyond it, back past where
 * it had been: 10.8 m out of its way (seed 6 from 07:00, near -1058.8, -38.8, 10 December;
 * test/walk-past-pocket.test.ts). And a passenger up from a seat went round what stood between
 * them and their way by a way that overshot the cell it went to and came back, where from its last
 * corner the next stretch's end was in sight: 9.8 m (seed 5 from 07:00, near -593.8, -191.3, on
 * 9c4001b).
 */
export function nextStretch(grid: NavGrid, field: Uint16Array, x: number, y: number, cell: number, ox: number, oy: number, choice: number, level: Obstacles | undefined, round: WaysRound | undefined, look: LookAhead, also: ((ax: number, ay: number, bx: number, by: number) => boolean) | undefined, out: Stretch): boolean {
  if (!stretchFrom(grid, field, x, y, cell, ox, oy, choice, level, round, look, also, out)) return false;
  cutAtCorner(grid, field, out);
  if (out.forced) return true;
  while (CHAIN.length < look.on) CHAIN.push({ cell: -1, x: 0, y: 0, via: null, forced: false });
  let have = 0;
  for (let guard = 0; guard < 2 * look.on; guard += 1) {
    // The chain on from this stretch's end, to `look.on` stretches; none past the goal.
    while (have < look.on) {
      const from = have ? CHAIN[have - 1] : out;
      if (field[from.cell] <= look.arrived || !stretchFrom(grid, field, from.x, from.y, from.cell, ox, oy, choice, level, round, look, also, CHAIN[have])) break;
      cutAtCorner(grid, field, CHAIN[have]);
      have += 1;
    }
    // The furthest place of the chain in clear sight from where the walker stands or a corner of
    // this stretch, and the first of those it is in sight from. (From the end of this stretch, the
    // walker looks on as it comes there.)
    const via = out.via;
    const kept = via ? via.length : 0;
    let [found, at, from] = [-1, -1, -2];
    search: for (let i = have - 1; i >= 0; i -= 1) {
      const s = CHAIN[i];
      const m = s.via ? s.via.length : 0;
      for (let j = m; j >= 0; j -= 2) {
        const wx = j === m ? s.x : s.via![j];
        const wy = j === m ? s.y : s.via![j + 1];
        for (let k = -2; k < kept; k += 2) {
          if (!inSight(grid, level, look.clear, also, k < 0 ? x : via![k], k < 0 ? y : via![k + 1], wx, wy)) continue;
          [found, at, from] = [i, j, k];
          break search;
        }
      }
    }
    if (found < 0) break;
    const s = CHAIN[found];
    const m = s.via ? s.via.length : 0;
    const corners = via ? via.slice(0, from + 2) : [];
    for (let i = at; i < m; i += 1) corners.push(s.via![i]);
    out.via = corners.length ? corners : null;
    [out.cell, out.x, out.y, out.forced] = [s.cell, s.x, s.y, false];
    // The chain on from there is what was left of it past that stretch.
    for (let i = found + 1; i < have; i += 1) [CHAIN[i - found - 1], CHAIN[i]] = [CHAIN[i], CHAIN[i - found - 1]];
    have -= found + 1;
  }
  return true;
}

/**
 * The next stretch of a walk as far as the walker can see from (x, y), counted in `cell`, down
 * `field`, into `out`; false with nowhere to go, at the goal or cut off from it.
 *
 * It looks along the field's way ahead (`cellsAhead`) for the furthest cell it can walk straight to,
 * to where it stands in it (`standsIn`), on the floor all along and a body's width clear of what
 * walkers keep clear of: down a hall that runs aslant the grid that is one straight stretch, where
 * the cells step from side to side. Where the furthest of the cells it looks along is in clear
 * sight it looks as far again, and again, to `look.most`: looking 40 m ahead and no further, a
 * walk down a long hall aslant the grid was two straight stretches with a bend of up to 27 degrees
 * between them, in the middle of an empty floor, since the field's way to somewhere far off runs
 * aslant first and straight after. Where the way comes back into clear sight past a cell out of it,
 * nearer the walker than the cell found, it goes to the furthest such cell instead, not out and
 * back. From close by something it sets off as close by it as it stands.
 * With none so clear, the nearest cell or two ahead whose place or middle it can at least see
 * straight; else by the middle of its own cell, from where the field's next step is in sight
 * unless a wall is across it; else round what stands between (`round`), to the nearest cell
 * ahead there is a way round to. Only where the field itself steps through something, with no way
 * round near, does it go through: where the map draws a wall and no door.
 */
function stretchFrom(grid: NavGrid, field: Uint16Array, x: number, y: number, cell: number, ox: number, oy: number, choice: number, level: Obstacles | undefined, round: WaysRound | undefined, look: LookAhead, also: ((ax: number, ay: number, bx: number, by: number) => boolean) | undefined, out: Stretch): boolean {
  let n = cellsAhead(grid, field, cell, choice, look.arrived, look.cells, WAY);
  if (!n) return false;
  out.via = null;
  out.forced = false;
  // Off the floor, as on a doorstep beyond its edge, only what stands between counts.
  const onFloor = grid.cellAt(x, y) >= 0;
  const sees = (px: number, py: number, r: number): boolean => {
    if (onFloor && !grid.alongFloor(x, y, px, py)) return false;
    if (level && (r > 0.001 ? level.within(x, y, px, py, r) : level.crosses(x, y, px, py))) return false;
    return !also || also(x, y, px, py);
  };
  const width = level ? Math.min(look.clear, level.clearance(x, y, look.clear) * 0.98) : 0;
  // Where it stands in the cell of the last look found clear: the cell picked, since the looks
  // below move `pick` only to a cell just found clear. Until 9 December that cell was looked at
  // once more at the end, to find again where it stands there.
  let [pickX, pickY] = [0, 0];
  const wide = (j: number): boolean => {
    if (!standsIn(grid, WAY[j - 1], ox, oy, level, look.clear, also, HERE) || !sees(HERE.x, HERE.y, width)) return false;
    [pickX, pickY] = [HERE.x, HERE.y];
    return true;
  };
  let pick = 0;
  // The nearest cell known not to be in clear sight; one past the last, with none known.
  let far = n;
  if (wide(n)) {
    pick = n;
    far = n + 1;
    while (n < look.most) {
      const on = cellsAhead(grid, field, cell, choice, look.arrived, Math.min(look.most, n * 2), WAY, n);
      if (on === n) break;
      n = on;
      if (wide(n)) [pick, far] = [n, n + 1];
      else {
        far = n;
        break;
      }
    }
  }
  while (far - pick > 1) {
    const mid = (pick + far) >> 1;
    if (wide(mid)) pick = mid;
    else far = mid;
  }
  // Halving takes the cells in clear sight for a run from the first, but past one out of sight the
  // field's way can come back into sight by the walker. Among a shop's shelves it ran a cell north,
  // a cell east out of sight and a cell south, a metre from where the shopper stood: halving found
  // the cell north, so they walked 4 m north and 5 m back south past where they set out (seed 8
  // from 07:00 with the car parks laid within their outlines, 10 December). So past the nearest
  // cell found out of sight, the cells whose middle is nearer the walker than the place picked are
  // looked at too, from the furthest on: going to that place first would take them more than its
  // own length out of their way. The others, on beyond it as the way runs, are not looked at, which
  // keeps a walk down a hall to the looks it took before.
  if (pick) {
    const [px, py] = [pickX, pickY];
    for (let j = n - 1; j > far; j -= 1) {
      const c = WAY[j - 1];
      if (Math.hypot(grid.cx[c] - x, grid.cy[c] - y) >= Math.hypot(grid.cx[c] - px, grid.cy[c] - py)) continue;
      if (wide(j)) {
        pick = j;
        break;
      }
    }
  }
  if (pick) {
    out.cell = WAY[pick - 1];
    out.x = pickX;
    out.y = pickY;
    return true;
  }
  // Nothing a body's width clear: what it can see straight, of the next cell or two. To where it
  // stands there, which is a body's width clear of everything though the way to it is not (its own
  // place in the cell, taken whatever stood by it, brushed the tables' corners); else to the middle.
  // A centre line just clear of the end of a rope can cross it after
  // rounding a step to Float32. Keep the narrow-gap clearance here too.
  const tight = Math.min(width, round?.tight ?? 0);
  for (let j = Math.min(n, 2); j >= 1; j -= 1) {
    const to = WAY[j - 1];
    const [mx, my] = [grid.cx[to], grid.cy[to]];
    standsIn(grid, to, ox, oy, level, look.clear, also, HERE);
    if ((HERE.x !== mx || HERE.y !== my) && sees(HERE.x, HERE.y, tight)) {
      [out.cell, out.x, out.y] = [to, HERE.x, HERE.y];
      return true;
    }
    if (sees(mx, my, tight)) {
      [out.cell, out.x, out.y] = [to, mx, my];
      return true;
    }
  }
  // By the middle of its own cell: the field's ways run from middle to middle, and the way round
  // what stands between two middles is the same for everyone, looked for once (`WaysRound.route`
  // remembers it). Not where the field steps through a wall with no way round near: that step is
  // taken from where it stands.
  const [cx, cy] = [grid.cx[cell], grid.cy[cell]];
  const first = WAY[0];
  let k = 0;
  while (k < 8 && grid.neighbours[cell * 8 + k] !== first) k += 1;
  const walled = k < 8 && grid.through[cell * 8 + k] > 0;
  let through = walled && !(round && onFloor && round.stepRound(cell, k));
  // Where that step is into something there is no way round into, as into the lanes of a line the
  // field only cuts the corner of: the nearest cell further on whose middle can be stood on and
  // come to round what stands between, from the middle of this one. Until 8 December the step
  // was taken through: whoever came to a check-in line's entrance by the narrow floor past its
  // end went through the ropes at its corner.
  let past = 0;
  if (through && round && onFloor) {
    for (let j = 2; j <= Math.min(n, look.past) && !past; j += 1) {
      const to = WAY[j - 1];
      const [mx, my] = [grid.cx[to], grid.cy[to]];
      if (level && level.clearance(mx, my, look.clear) < look.clear) continue;
      if (also && !also(mx, my, mx, my)) continue;
      if (round.route(cx, cy, mx, my)) past = j;
    }
    if (past) through = false;
  }
  const atMiddle = Math.abs(x - cx) < AT_MIDDLE && Math.abs(y - cy) < AT_MIDDLE;
  if (!through && !atMiddle && sees(cx, cy, 0)) {
    [out.cell, out.x, out.y] = [cell, cx, cy];
    return true;
  }
  // Round what stands between, where there is a way round, to the nearest cell ahead there is one
  // to: to its middle, where that can be stood on, since from one middle to another the way is
  // everyone's; to its own place there where the middle cannot. From its cell's middle it does not
  // look for a way the middles have none of, which every walker that came there would look for
  // again, each over all the floor near.
  if (round && onFloor && !through) {
    for (let j = past || 1; j <= Math.min(n, past || 3); j += 1) {
      const to = WAY[j - 1];
      if (atMiddle && !round.middlesRound(cell, to)) continue;
      const [mx, my] = [grid.cx[to], grid.cy[to]];
      const stands = standsIn(grid, to, ox, oy, level, look.clear, also, HERE);
      if (!stands || ((!level || level.clearance(mx, my, look.clear) >= look.clear) && (!also || also(mx, my, mx, my)))) {
        HERE.x = mx;
        HERE.y = my;
      }
      const way = round.route(x, y, HERE.x, HERE.y);
      if (!way) continue;
      [out.cell, out.x, out.y] = [to, HERE.x, HERE.y];
      out.via = way.length > 2 ? way.slice(0, -2) : null;
      return true;
    }
  }
  // Cut off from the middle of the cell it stands in, by a wall that runs through the cell: it is
  // on the far side of that wall from where the field takes the cell to be, and the field's way on
  // from the cell is not its way. To the middle of the cell beside that it can see and that is
  // nearest the goal, and on from there by the field, round the wall as that side of it goes.
  if (onFloor && !atMiddle && !sees(cx, cy, 0)) {
    let best = -1;
    for (let d = 0; d < 8; d += 1) {
      const beside = grid.neighbours[cell * 8 + d];
      if (beside < 0 || field[beside] === UNREACHABLE || (best >= 0 && field[beside] >= field[best]) || !sees(grid.cx[beside], grid.cy[beside], 0)) continue;
      best = beside;
    }
    if (best >= 0) {
      [out.cell, out.x, out.y] = [best, grid.cx[best], grid.cy[best]];
      return true;
    }
  }
  // The way's last cell, with no way into it, as where a table or a row of seats stands on its
  // middle: as near as the floor lets anyone come, and the walk is over here. Until 8 December the
  // last step of a walk to a café went into its table.
  if (field[first] <= look.arrived) return false;
  // Before forcing a passage through a barrier, try the far end of the
  // next few steps. The shorter search can get trapped behind a row of
  // seats. Rejoin the field beyond the row instead of doubling back.
  if (round && onFloor) {
    for (let j = Math.min(n, look.past); j > 0; j--) {
      const to = WAY[j - 1];
      if (!standsIn(grid, to, ox, oy, level, look.clear, also, HERE)) continue;
      const way = round.route(x, y, HERE.x, HERE.y, true);
      if (!way) continue;
      [out.cell, out.x, out.y] = [to, HERE.x, HERE.y];
      out.via = way.length > 2 ? way.slice(0, -2) : null;
      return true;
    }
  }
  [out.cell, out.x, out.y] = [first, grid.cx[first], grid.cy[first]];
  out.forced = true;
  return true;
}
