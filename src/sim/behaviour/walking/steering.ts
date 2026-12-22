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
  const neighbours = grid.neighbours;
  const through = grid.through;
  const within = grid.way.within;
  const share = grid.way.share;
  while (n < most) {
    const here = field[at];
    if (here === 0 || here === UNREACHABLE) break;
    let best = at;
    let bestCost = here;
    let second = -1;
    let secondCost = UNREACHABLE;
    const base = at * 8;
    for (let k = 0; k < 8; k += 1) {
      const nb = neighbours[base + k];
      if (nb < 0) continue;
      const cost = field[nb] + through[base + k];
      if (cost < bestCost) {
        second = best === at ? -1 : best;
        secondCost = bestCost;
        best = nb;
        bestCost = cost;
      } else if (cost < secondCost && cost < here) {
        second = nb;
        secondCost = cost;
      }
    }
    const next = second >= 0 && secondCost - bestCost <= within && choice < share ? second : best;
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
  const mx = grid.cx[cell];
  const my = grid.cy[cell];
  if (ox !== 0 || oy !== 0) {
    const gx = mx + ox;
    const gy = my + oy;
    if (
      grid.cellAt(gx, gy) === cell &&
      (!level || level.clearance(gx, gy, clear) >= clear) &&
      (!also || also(gx, gy, gx, gy)) &&
      !(level && level.crosses(mx, my, gx, gy))
    ) {
      out.x = gx;
      out.y = gy;
      return true;
    }
  }
  out.x = mx;
  out.y = my;
  return (!level || level.clearance(mx, my, clear) >= clear) && (!also || also(mx, my, mx, my));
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
    s.cell = c;
    s.x = via[i];
    s.y = via[i + 1];
    s.via = i ? via.slice(0, i) : null;
    return;
  }
}

/**
 * A walk repeats much of the look ahead on reaching its next turn. Keep
 * only the straight stretches, before any detour search and its counters.
 * The actual stride and sight from the walker's current position are always
 * worked out afresh. Nothing here is part of the opening image.
 */
interface Preview {
  grid: NavGrid;
  level: Obstacles;
  version: number;
  field: object;
  choice: number;
  ox: number;
  oy: number;
  tight: number;
  look: LookAhead;
  fromTo: Float64Array;
  used: number;
  write: number;
}
// At four stretches ahead the packed coordinates take at most 768 KiB
// per People instance, however many walkers pass through it.
const PREVIEW_SLOTS = 4096;
const previews = new WeakMap<Stretch, (Preview | undefined)[]>();
// An evicted field must not stay alive through its walkers.
const identities = new WeakMap<Uint16Array, object>();

/** Opt in with a fixed floor plan, immutable distance fields and fixed look settings. */
export function retainLookAhead(out: Stretch): void {
  previews.set(out, new Array<Preview | undefined>(PREVIEW_SLOTS));
}

function preview(out: Stretch, grid: NavGrid, field: Uint16Array, level: Obstacles, round: WaysRound, choice: number,
    ox: number, oy: number, look: LookAhead): Preview | undefined {
  const walkers = previews.get(out);
  if (!walkers) return;
  let key = identities.get(field);
  if (!key) {
    key = {};
    identities.set(field, key);
  }
  // Use 12 bits of preference(id) to bound storage. A collision costs a miss.
  const slot = (choice * 4294967296) & (PREVIEW_SLOTS - 1);
  const p = walkers[slot];
  if (p && p.field === key && p.grid === grid && p.level === level && p.version === level.version &&
      p.choice === choice && p.ox === ox && p.oy === oy && p.tight === round.tight && p.look === look) return p;
  const fromTo = p?.look === look ? p.fromTo : new Float64Array(6 * look.on);
  const entry = { grid, level, version: level.version, field: key, choice, ox, oy, tight: round.tight, look, fromTo, used: 0, write: 0 };
  walkers[slot] = entry;
  return entry;
}

// Both ends of a clear stretch as (cell, x, y). Coordinates here must keep
// all their bits, even though a walker's eventual position is Float32.
function reuse(p: Preview, cell: number, x: number, y: number, end: Stretch): boolean {
  const a = p.fromTo;
  for (let i = 0; i < p.used; i += 6) {
    if (cell !== a[i] || x !== a[i + 1] || y !== a[i + 2]) continue;
    end.cell = a[i + 3];
    end.x = a[i + 4];
    end.y = a[i + 5];
    end.via = null;
    end.forced = false;
    return true;
  }
  return false;
}

function retain(p: Preview, cell: number, x: number, y: number, end: Stretch): void {
  const a = p.fromTo, i = p.write;
  a[i] = cell;
  a[i + 1] = x;
  a[i + 2] = y;
  a[i + 3] = end.cell;
  a[i + 4] = end.x;
  a[i + 5] = end.y;
  p.used = Math.max(i + 6, p.used);
  p.write = i + 6 < a.length ? i + 6 : 0;
}

export function nextStretch(grid: NavGrid, field: Uint16Array, x: number, y: number, cell: number, ox: number, oy: number, choice: number, level: Obstacles | undefined, round: WaysRound | undefined, look: LookAhead, also: ((ax: number, ay: number, bx: number, by: number) => boolean) | undefined, out: Stretch): boolean {
  if (!stretchFrom(grid, field, x, y, cell, ox, oy, choice, level, round, look, also, out)) return false;
  cutAtCorner(grid, field, out);
  if (out.forced) return true;
  while (CHAIN.length < look.on) CHAIN.push({ cell: -1, x: 0, y: 0, via: null, forced: false });
  const clear = look.clear;
  const xOnFloor = grid.cellAt(x, y) >= 0;
  let xClear = -1;
  // A custom clearance test may depend on something that changed.
  const memo = !also && level && round && look.on > 0 ? preview(out, grid, field, level, round, choice, ox, oy, look) : undefined;
  let have = 0;
  for (let guard = 0; guard < 2 * look.on; guard += 1) {
    // The chain on from this stretch's end, to `look.on` stretches; none past the goal.
    while (have < look.on) {
      const from = have ? CHAIN[have - 1] : out;
      if (field[from.cell] <= look.arrived || !stretchFrom(grid, field, from.x, from.y, from.cell, ox, oy, choice, level, round, look, also, CHAIN[have], memo)) break;
      cutAtCorner(grid, field, CHAIN[have]);
      have += 1;
    }
    // The furthest place of the chain in clear sight from where the walker stands or a corner of
    // this stretch, and the first of those it is in sight from. (From the end of this stretch, the
    // walker looks on as it comes there.)
    const via = out.via;
    const kept = via ? via.length : 0;
    let found = -1;
    let at = -1;
    let fromIdx = -2;
    search: for (let i = have - 1; i >= 0; i -= 1) {
      const s = CHAIN[i];
      const sVia = s.via;
      const m = sVia ? sVia.length : 0;
      for (let j = m; j >= 0; j -= 2) {
        const wx = j === m ? s.x : sVia![j];
        const wy = j === m ? s.y : sVia![j + 1];
        let wClear = -1;
        for (let k = -2; k < kept; k += 2) {
          const ax = k < 0 ? x : via![k];
          const ay = k < 0 ? y : via![k + 1];
          const aOnFloor = k < 0 ? xOnFloor : grid.cellAt(ax, ay) >= 0;
          if (aOnFloor && !grid.alongFloor(ax, ay, wx, wy)) continue;
          if (level) {
            let ca: number;
            if (k < 0) {
              if (xClear < 0) xClear = level.clearance(x, y, clear);
              ca = xClear;
            } else {
              ca = level.clearance(ax, ay, clear);
            }
            if (wClear < 0) wClear = level.clearance(wx, wy, clear);
            const r = Math.min(clear, ca, wClear) * 0.98;
            if (r > 0.001 ? level.within(ax, ay, wx, wy, r) : level.crosses(ax, ay, wx, wy)) continue;
          }
          if (also && !also(ax, ay, wx, wy)) continue;
          found = i;
          at = j;
          fromIdx = k;
          break search;
        }
      }
    }
    if (found < 0) break;
    const s = CHAIN[found];
    const m = s.via ? s.via.length : 0;
    const corners = via ? via.slice(0, fromIdx + 2) : [];
    for (let i = at; i < m; i += 1) corners.push(s.via![i]);
    out.via = corners.length ? corners : null;
    out.cell = s.cell;
    out.x = s.x;
    out.y = s.y;
    out.forced = false;
    // The chain on from there is what was left of it past that stretch.
    for (let i = found + 1; i < have; i += 1) {
      const dst = i - found - 1;
      const tmp = CHAIN[dst];
      CHAIN[dst] = CHAIN[i];
      CHAIN[i] = tmp;
    }
    have -= found + 1;
  }
  return true;
}

function seesStretch(
  grid: NavGrid,
  onFloor: boolean,
  level: Obstacles | undefined,
  also: ((ax: number, ay: number, bx: number, by: number) => boolean) | undefined,
  x: number,
  y: number,
  px: number,
  py: number,
  r: number,
): boolean {
  if (onFloor && !grid.alongFloor(x, y, px, py)) return false;
  if (level && (r > 0.001 ? level.within(x, y, px, py, r) : level.crosses(x, y, px, py))) return false;
  return !also || also(x, y, px, py);
}

function stretchFrom(grid: NavGrid, field: Uint16Array, x: number, y: number, cell: number, ox: number, oy: number, choice: number, level: Obstacles | undefined, round: WaysRound | undefined, look: LookAhead, also: ((ax: number, ay: number, bx: number, by: number) => boolean) | undefined, out: Stretch, memo?: Preview): boolean {
  if (memo && reuse(memo, cell, x, y, out)) return true;
  let n = cellsAhead(grid, field, cell, choice, look.arrived, look.cells, WAY);
  if (!n) return false;
  out.via = null;
  out.forced = false;
  // Off the floor, as on a doorstep beyond its edge, only what stands between counts.
  const onFloor = grid.cellAt(x, y) >= 0;
  const clear = look.clear;
  const width = level ? Math.min(clear, level.clearance(x, y, clear) * 0.98) : 0;
  let pickX = 0;
  let pickY = 0;
  let pick = 0;
  // The nearest cell known not to be in clear sight; one past the last, with none known.
  let far = n;
  if (standsIn(grid, WAY[n - 1], ox, oy, level, clear, also, HERE) && seesStretch(grid, onFloor, level, also, x, y, HERE.x, HERE.y, width)) {
    pickX = HERE.x;
    pickY = HERE.y;
    pick = n;
    far = n + 1;
    while (n < look.most) {
      const on = cellsAhead(grid, field, cell, choice, look.arrived, Math.min(look.most, n * 2), WAY, n);
      if (on === n) break;
      n = on;
      if (standsIn(grid, WAY[n - 1], ox, oy, level, clear, also, HERE) && seesStretch(grid, onFloor, level, also, x, y, HERE.x, HERE.y, width)) {
        pickX = HERE.x;
        pickY = HERE.y;
        pick = n;
        far = n + 1;
      } else {
        far = n;
        break;
      }
    }
  }
  while (far - pick > 1) {
    const mid = (pick + far) >> 1;
    if (standsIn(grid, WAY[mid - 1], ox, oy, level, clear, also, HERE) && seesStretch(grid, onFloor, level, also, x, y, HERE.x, HERE.y, width)) {
      pickX = HERE.x;
      pickY = HERE.y;
      pick = mid;
    } else {
      far = mid;
    }
  }
  if (pick) {
    const px = pickX;
    const py = pickY;
    for (let j = n - 1; j > far; j -= 1) {
      const c = WAY[j - 1];
      const cx0 = grid.cx[c];
      const cy0 = grid.cy[c];
      const d1x = cx0 - x;
      const d1y = cy0 - y;
      const d2x = cx0 - px;
      const d2y = cy0 - py;
      if (d1x * d1x + d1y * d1y >= d2x * d2x + d2y * d2y) continue;
      if (standsIn(grid, c, ox, oy, level, clear, also, HERE) && seesStretch(grid, onFloor, level, also, x, y, HERE.x, HERE.y, width)) {
        pickX = HERE.x;
        pickY = HERE.y;
        pick = j;
        break;
      }
    }
  }
  if (pick) {
    out.cell = WAY[pick - 1];
    out.x = pickX;
    out.y = pickY;
    if (memo) retain(memo, cell, x, y, out);
    return true;
  }
  const tight = Math.min(width, round?.tight ?? 0);
  for (let j = Math.min(n, 2); j >= 1; j -= 1) {
    const to = WAY[j - 1];
    const mx = grid.cx[to];
    const my = grid.cy[to];
    standsIn(grid, to, ox, oy, level, clear, also, HERE);
    if ((HERE.x !== mx || HERE.y !== my) && seesStretch(grid, onFloor, level, also, x, y, HERE.x, HERE.y, tight)) {
      out.cell = to;
      out.x = HERE.x;
      out.y = HERE.y;
      if (memo) retain(memo, cell, x, y, out);
      return true;
    }
    if (seesStretch(grid, onFloor, level, also, x, y, mx, my, tight)) {
      out.cell = to;
      out.x = mx;
      out.y = my;
      if (memo) retain(memo, cell, x, y, out);
      return true;
    }
  }
  const cx = grid.cx[cell];
  const cy = grid.cy[cell];
  const first = WAY[0];
  let k = 0;
  const cellBase = cell * 8;
  while (k < 8 && grid.neighbours[cellBase + k] !== first) k += 1;
  const walled = k < 8 && grid.through[cellBase + k] > 0;
  let through = walled && !(round && onFloor && round.stepRound(cell, k));
  let past = 0;
  if (through && round && onFloor) {
    const maxPast = Math.min(n, look.past);
    for (let j = 2; j <= maxPast && !past; j += 1) {
      const to = WAY[j - 1];
      const mx = grid.cx[to];
      const my = grid.cy[to];
      if (level && level.clearance(mx, my, clear) < clear) continue;
      if (also && !also(mx, my, mx, my)) continue;
      if (round.route(cx, cy, mx, my)) past = j;
    }
    if (past) through = false;
  }
  const atMiddle = Math.abs(x - cx) < AT_MIDDLE && Math.abs(y - cy) < AT_MIDDLE;
  if (!through && !atMiddle && seesStretch(grid, onFloor, level, also, x, y, cx, cy, 0)) {
    out.cell = cell;
    out.x = cx;
    out.y = cy;
    return true;
  }
  if (round && onFloor && !through) {
    const maxJ = Math.min(n, past || 3);
    for (let j = past || 1; j <= maxJ; j += 1) {
      const to = WAY[j - 1];
      if (atMiddle && !round.middlesRound(cell, to)) continue;
      const mx = grid.cx[to];
      const my = grid.cy[to];
      const stands = standsIn(grid, to, ox, oy, level, clear, also, HERE);
      if (!stands || ((!level || level.clearance(mx, my, clear) >= clear) && (!also || also(mx, my, mx, my)))) {
        HERE.x = mx;
        HERE.y = my;
      }
      const way = round.route(x, y, HERE.x, HERE.y);
      if (!way) continue;
      out.cell = to;
      out.x = HERE.x;
      out.y = HERE.y;
      out.via = way.length > 2 ? way.slice(0, -2) : null;
      return true;
    }
  }
  if (onFloor && !atMiddle && !seesStretch(grid, onFloor, level, also, x, y, cx, cy, 0)) {
    let best = -1;
    for (let d = 0; d < 8; d += 1) {
      const beside = grid.neighbours[cellBase + d];
      if (beside < 0 || field[beside] === UNREACHABLE || (best >= 0 && field[beside] >= field[best]) || !seesStretch(grid, onFloor, level, also, x, y, grid.cx[beside], grid.cy[beside], 0)) continue;
      best = beside;
    }
    if (best >= 0) {
      out.cell = best;
      out.x = grid.cx[best];
      out.y = grid.cy[best];
      return true;
    }
  }
  if (field[first] <= look.arrived) return false;
  if (round && onFloor) {
    for (let j = Math.min(n, look.past); j > 0; j--) {
      const to = WAY[j - 1];
      if (!standsIn(grid, to, ox, oy, level, clear, also, HERE)) continue;
      const way = round.route(x, y, HERE.x, HERE.y, true);
      if (!way) continue;
      out.cell = to;
      out.x = HERE.x;
      out.y = HERE.y;
      out.via = way.length > 2 ? way.slice(0, -2) : null;
      return true;
    }
  }
  out.cell = first;
  out.x = grid.cx[first];
  out.y = grid.cy[first];
  out.forced = true;
  return true;
}
