// The way round what stands between a walker and a place near it, where the way straight there is
// not clear: over points a quarter of a metre apart, on the floor and half a body's width clear of
// what walkers keep clear of (obstacles.ts), the shortest way by them; and then every corner of it
// that can be gone straight past, left out. So each stretch of a way is clear by a body's width all
// along where there is such a way, and by less only through a gap a body just passes. Walkers on a
// distance field ask it where no cell ahead is in sight (steering.ts), and so do those walked
// straight to a point with something in between. What it answers is the same for the same two
// points whoever asks and whenever, so a way can be shown before it is walked.

import type { NavGrid } from './grid.ts';
import type { Obstacles } from './obstacles.ts';

/** How ways round are looked for. */
export interface RoundSpec {
  /** Metres between the points a way round is looked for over. */
  readonly step: number;
  /** Metres a way round keeps from what walkers keep clear of: half a body's width. */
  readonly clear: number;
  /** The less it keeps where that leaves no way: through a gap a body only just passes. */
  readonly tight: number;
  /** Metres beyond the two places, to every side, that a way round is looked for in. */
  readonly reach: number;
  /** Optional second search before a walker would step through a barrier. */
  readonly fallback?: number;
}

/** Points to a side of the squares the floor is remembered in. */
const TILE = 32;
/** The most points a way is looked for over at once: further apart than that leaves room for, there is no way round. */
const MOST = 1 << 18;
/** Metres from a place that the points a way starts from, and ends at, may lie. */
const JOIN = 0.9;
/** What a stretch of a way gives up of its clearance, metres: the points it runs between keep the whole of it, to within what sums are out by. */
const SLACK = 0.02;
/** A search that ends having looked over fewer points than this was shut in where it began, as inside a bank of seats: 25 m² of floor. */
const SHUT_IN = 400;
/**
 * How many points a search looks over before it asks whether the place it makes for is shut in
 * (`pocket`): half the searches that find a way have found it by then, and ask nothing.
 */
const LOOK_FIRST = 256;
/** How many ways asked for are remembered at once, by the two places exactly. */
const KNOWN_MOST = 20000;
/**
 * What a step across the points adds to one along them, and the most the way between two places
 * over the points is longer than straight between them: on a floor with nothing standing on it a
 * way runs along and across, as a king moves, further than straight by up to this share.
 */
const ACROSS = Math.SQRT2 - 1;
const OVER_STRAIGHT = Math.sqrt(4 - 2 * Math.SQRT2) - 1;
/**
 * By how much a point's distance still to go counts for more than what it has come: the search
 * makes for the place and looks to either side of what stands in its way only as far as it must.
 * A way found is then a quarter longer than the shortest at the very most, and in the airport a
 * hundredth on average and never a tenth (417 ways of a busy ten minutes, 8 December), for two
 * fifths fewer points looked over: at 1.001, the shortest way to the millimetre, looking for ways
 * was a third of all the work of walking.
 */
const NEARER_FIRST = 1.25;

// What a search keeps, for every point of the window it looks over: kept between searches, which
// run one at a time and to their end.
let room = 0;
let blocked = new Uint8Array(0);
let seenAt = new Uint32Array(0);
let doneAt = new Uint32Array(0);
let endAt = new Uint32Array(0);
let cost = new Float64Array(0);
let endCost = new Float64Array(0);
let cameFrom = new Int32Array(0);
/** The points a search that kept `clear` came to with one beside them it could not step to and a search keeping `tight` might (`tighter`), and how many. */
let brink = new Int32Array(0);
let brinks = 0;
/** The points still to look on from, of a look that only asks whether a place can be come to (`tighter`). */
let line = new Int32Array(0);
let search = 0;
let heapCost = new Float64Array(1024);
let heapNode = new Int32Array(1024);
let heapSize = 0;

function push(f: number, node: number): void {
  if (heapSize === heapCost.length) {
    const [c, n] = [new Float64Array(heapSize * 2), new Int32Array(heapSize * 2)];
    c.set(heapCost);
    n.set(heapNode);
    [heapCost, heapNode] = [c, n];
  }
  let at = heapSize++;
  while (at > 0) {
    const up = (at - 1) >> 1;
    if (heapCost[up] <= f) break;
    heapCost[at] = heapCost[up];
    heapNode[at] = heapNode[up];
    at = up;
  }
  heapCost[at] = f;
  heapNode[at] = node;
}

/** The node with the least cost, taken off. */
function pop(): number {
  const node = heapNode[0];
  heapSize -= 1;
  if (heapSize > 0) {
    const f = heapCost[heapSize];
    const n = heapNode[heapSize];
    let at = 0;
    for (;;) {
      let down = at * 2 + 1;
      if (down >= heapSize) break;
      if (down + 1 < heapSize && heapCost[down + 1] < heapCost[down]) down += 1;
      if (heapCost[down] >= f) break;
      heapCost[at] = heapCost[down];
      heapNode[at] = heapNode[down];
      at = down;
    }
    heapCost[at] = f;
    heapNode[at] = n;
  }
  return node;
}

const DI = [1, 0, -1, 0, 1, -1, -1, 1];
const DJ = [0, 1, 0, -1, 1, 1, -1, -1];

export class WaysRound {
  private readonly grid: NavGrid;
  private readonly level: Obstacles;
  private readonly spec: RoundSpec;
  /** Whatever else must be clear along a stretch, and of a point as a stretch from it to itself: true where it is. */
  private readonly also: ((ax: number, ay: number, bx: number, by: number) => boolean) | null;
  /**
   * For each square of `TILE` points a side that a way has been looked for over, what each of its
   * points is: 1 where it is within `clear` of something, 2 where within `tight`, 3 where off the
   * floor. Worked out once, for the obstacles as they then were.
   */
  private readonly tiles = new Map<number, Uint8Array>();
  private version = -1;
  get tight(): number {
    return this.spec.tight;
  }

  /** Whether there is a way round from the middle of one cell to the middle of another (`middlesRound`), once asked. */
  private readonly middles = new Map<number, boolean>();
  /** The ways asked for, by the two places exactly: asked again by whoever stands where another did, and at every look at a way being shown. */
  private readonly known = new Map<string, number[] | null>();
  /** For each place a way has been asked to, the pocket it is shut in (`pocket`), or null for one with open floor before it. */
  private readonly pockets = new Map<string, Set<number> | null>();
  /** The square of points last read (`at`), and which it is. */
  private lastTile: Uint8Array | null = null;
  private lastTi = 0;
  private lastTj = 0;
  /** How many ways have been asked for, and how many there were none of: what the work has been. */
  readonly asked = { ways: 0, none: 0 };
  /** Whether the last search ended with no way because there is none whatever is kept clear of, not looked for again closer by things. */
  private gaveUp = false;
  /**
   * For checking only: to look for a way keeping `tight` over all the floor again wherever there is
   * none keeping `clear`, without first asking whether the place can be come to so (`tighter`).
   * The ways are the same either way, which test/behaviour-ways-round.test.ts holds.
   */
  lookAgain = false;

  constructor(grid: NavGrid, level: Obstacles, spec: RoundSpec, also: ((ax: number, ay: number, bx: number, by: number) => boolean) | null = null) {
    this.grid = grid;
    this.level = level;
    this.spec = { step: spec.step, clear: spec.clear, tight: spec.tight, reach: spec.reach, fallback: spec.fallback };
    this.also = also;
  }

  /** Forgets what it worked out from the obstacles, if any has been added since. */
  private fresh(): void {
    if (this.version === this.level.version) return;
    this.tiles.clear();
    this.middles.clear();
    this.known.clear();
    this.pockets.clear();
    this.lastTile = null;
    this.version = this.level.version;
  }

  /** What the point (i, j) is, as `tile` marks it. */
  private at(i: number, j: number): number {
    const ti = Math.floor(i / TILE);
    const tj = Math.floor(j / TILE);
    if (!this.lastTile || ti !== this.lastTi || tj !== this.lastTj) {
      this.lastTile = this.tile(ti, tj);
      this.lastTi = ti;
      this.lastTj = tj;
    }
    return this.lastTile[(j - tj * TILE) * TILE + (i - ti * TILE)];
  }

  /**
   * The pocket a place is shut in, as a post inside its own desk is, or a seat between two banks:
   * where fewer than `SHUT_IN` points can be come to from it, those points; null for a place with
   * open floor before it. Nobody with none of them near has a way round to the place, and that is
   * then known without looking for one over all the floor within reach: a third of the ways looked
   * for and not found were to such a place, each over some 3,400 points, twice (8 December).
   */
  private pocket(x: number, y: number): Set<number> | null {
    const key = `${x},${y}`;
    let pocket = this.pockets.get(key);
    if (pocket !== undefined) return pocket;
    const seen = this.spreadFrom(x, y, -Infinity, -Infinity, Infinity, Infinity);
    pocket = seen.size < SHUT_IN ? seen : null;
    if (this.pockets.size >= KNOWN_MOST) this.pockets.clear();
    this.pockets.set(key, pocket);
    return pocket;
  }

  /**
   * The points that can be come to from a place by those of columns i0 to i1 and rows j0 to j1,
   * as a search goes that keeps least clear of things; no more of them than `SHUT_IN`, which is
   * enough to say the place is not shut in.
   */
  private spreadFrom(x: number, y: number, i0: number, j0: number, i1: number, j1: number): Set<number> {
    const g = this.spec.step;
    const reachN = Math.ceil(JOIN / g);
    const [bi, bj] = [Math.round(x / g), Math.round(y / g)];
    const seen = new Set<number>();
    const queue: number[] = [];
    for (let dj = -reachN; dj <= reachN; dj += 1) {
      for (let di = -reachN; di <= reachN; di += 1) {
        const [i, j] = [bi + di, bj + dj];
        if (i < i0 || i > i1 || j < j0 || j > j1 || this.at(i, j) & 2) continue;
        const [px, py] = [i * g, j * g];
        if ((px - x) * (px - x) + (py - y) * (py - y) > JOIN * JOIN || !this.open(px, py, x, y, 0)) continue;
        seen.add((i + 32768) * 65536 + (j + 32768));
        queue.push(i, j);
      }
    }
    // As a search goes that keeps least clear of things: by the points beside each, not past a
    // corner of something, nor across anything that lies between two points (which only one hard
    // by it can have: `find`).
    for (let q = 0; q < queue.length && seen.size < SHUT_IN; q += 2) {
      const i = queue[q];
      const j = queue[q + 1];
      const here = this.at(i, j);
      for (let n = 0; n < 8; n += 1) {
        const ni = i + DI[n];
        const nj = j + DJ[n];
        if (ni < i0 || ni > i1 || nj < j0 || nj > j1) continue;
        const there = this.at(ni, nj);
        if (there & 2 || (n >= 4 && (this.at(ni, j) & 2 || this.at(i, nj) & 2))) continue;
        const k = (ni + 32768) * 65536 + (nj + 32768);
        if (seen.has(k) || ((here | there) & 1 && this.level.crosses(i * g, j * g, ni * g, nj * g))) continue;
        seen.add(k);
        queue.push(ni, nj);
      }
    }
    return seen;
  }

  /**
   * Whether b is shut in and a is outside what shuts it in: none of the points a way from a could
   * start at is one of those that can be come to from b. Not where b is not shut in, or a is in
   * there with it.
   */
  private shutOut(ax: number, ay: number, bx: number, by: number): boolean {
    const pocket = this.pocket(bx, by);
    if (!pocket) return false;
    const g = this.spec.step;
    const reachN = Math.ceil(JOIN / g);
    const [ai, aj] = [Math.round(ax / g), Math.round(ay / g)];
    for (let dj = -reachN; dj <= reachN; dj += 1) {
      for (let di = -reachN; di <= reachN; di += 1) {
        const [px, py] = [(ai + di) * g, (aj + dj) * g];
        if ((px - ax) * (px - ax) + (py - ay) * (py - ay) <= JOIN * JOIN && pocket.has((ai + di + 32768) * 65536 + (aj + dj + 32768)) && this.open(ax, ay, px, py, 0)) return false;
      }
    }
    return pocket.size > 0;
  }

  private tile(ti: number, tj: number): Uint8Array {
    const key = (ti + 32768) * 65536 + (tj + 32768);
    let tile = this.tiles.get(key);
    if (tile) return tile;
    tile = new Uint8Array(TILE * TILE);
    const { step: g, clear, tight } = this.spec;
    const [i0, j0] = [ti * TILE, tj * TILE];
    for (let jj = 0; jj < TILE; jj += 1) {
      for (let ii = 0; ii < TILE; ii += 1) {
        const [x, y] = [(i0 + ii) * g, (j0 + jj) * g];
        if (this.grid.cellAt(x, y) < 0 || (this.also && !this.also(x, y, x, y))) tile[jj * TILE + ii] = 3;
      }
    }
    const [clear2, tight2] = [clear * clear, tight * tight];
    const marked = tile;
    this.level.each(i0 * g - clear, j0 * g - clear, (i0 + TILE - 1) * g + clear, (j0 + TILE - 1) * g + clear, (ax, ay, bx, by) => {
      const ia = Math.max(i0, Math.ceil((Math.min(ax, bx) - clear) / g));
      const ib = Math.min(i0 + TILE - 1, Math.floor((Math.max(ax, bx) + clear) / g));
      const ja = Math.max(j0, Math.ceil((Math.min(ay, by) - clear) / g));
      const jb = Math.min(j0 + TILE - 1, Math.floor((Math.max(ay, by) + clear) / g));
      const [dx, dy] = [bx - ax, by - ay];
      const d2 = dx * dx + dy * dy;
      for (let j = ja; j <= jb; j += 1) {
        for (let i = ia; i <= ib; i += 1) {
          const [x, y] = [i * g, j * g];
          let t = d2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / d2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const [ex, ey] = [ax + dx * t - x, ay + dy * t - y];
          const e2 = ex * ex + ey * ey;
          if (e2 < clear2) marked[(j - j0) * TILE + (i - i0)] |= e2 < tight2 ? 3 : 1;
        }
      }
    });
    this.tiles.set(key, tile);
    return tile;
  }

  /**
   * Whether the stretch from a to b may be walked: on the floor all along, `r` metres clear of what
   * walkers keep clear of (with no width, not across any of it), and clear of whatever else there is.
   */
  open(ax: number, ay: number, bx: number, by: number, r: number): boolean {
    if (!this.grid.alongFloor(ax, ay, bx, by)) return false;
    if (r > 0.001 ? this.level.within(ax, ay, bx, by, r) : this.level.crosses(ax, ay, bx, by)) return false;
    return !this.also || this.also(ax, ay, bx, by);
  }

  /**
   * Whether there is a way round from the middle of `cell` to the middle of its neighbour `k`: asked
   * of a step the field takes through a wall, a rope or a side of something, which a walker then
   * goes round where it can and through only where there is no way round near (`middlesRound`).
   */
  stepRound(cell: number, k: number): boolean {
    const next = this.grid.neighbours[cell * 8 + k];
    return next >= 0 && this.middlesRound(cell, next);
  }

  /**
   * Whether there is a way round from the middle of `cell` to the middle of the cell `to`; and true
   * where either middle is shut in by what stands over it, which says nothing of the rest of its
   * cell. The same for the same two cells whenever it is asked, so it is worked out once: where
   * there is none, every walker that came to the middle of `cell` would look for it again, over
   * all the floor within reach.
   */
  middlesRound(cell: number, to: number): boolean {
    this.fresh();
    const grid = this.grid;
    const key = cell * grid.cx.length + to;
    let has = this.middles.get(key);
    if (has === undefined) {
      const [ax, ay, bx, by] = [grid.cx[cell], grid.cy[cell], grid.cx[to], grid.cy[to]];
      // A middle shut in where it stands, inside a bank of seats or under a counter, says nothing
      // of the way round from anywhere else in its cell: there may be one, for whoever asks from
      // where they stand. Shut in, that is, on the floor a way between the two is looked for over
      // (`search`): few points of it can be come to from the middle. Until 9 December that was
      // read off how far the search for the way had spread, and where that was far, off a second
      // search the other way, which looked over all the floor within reach again to say it.
      const { step: g, reach } = this.spec;
      const [i0, i1] = [Math.floor((Math.min(ax, bx) - reach) / g), Math.ceil((Math.max(ax, bx) + reach) / g)];
      const [j0, j1] = [Math.floor((Math.min(ay, by) - reach) / g), Math.ceil((Math.max(ay, by) + reach) / g)];
      has = this.route(ax, ay, bx, by) !== null || this.spreadFrom(ax, ay, i0, j0, i1, j1).size < SHUT_IN || this.spreadFrom(bx, by, i0, j0, i1, j1).size < SHUT_IN;
      this.middles.set(key, has);
    }
    return has;
  }

  /**
   * The way from a to b round what stands between: the corners to go by, in turn, and then b, as
   * x, y pairs; b alone where the way straight is clear; null where there is no way round near.
   */
  route(ax: number, ay: number, bx: number, by: number, extend = false): number[] | null {
    this.fresh();
    if (extend && !this.spec.fallback) return null;
    const key = (extend ? 'far:' : '') + `${ax},${ay},${bx},${by}`;
    const known = this.known.get(key);
    if (known !== undefined) return known && known.slice();
    const way = this.search(ax, ay, bx, by, extend);
    if (this.known.size >= KNOWN_MOST) this.known.clear();
    this.known.set(key, way && way.slice());
    return way;
  }

  private search(ax: number, ay: number, bx: number, by: number, extend: boolean): number[] | null {
    this.asked.ways += 1;
    const { step: g, clear, tight } = this.spec;
    const reach = extend ? this.spec.fallback ?? this.spec.reach : this.spec.reach;
    const [i0, i1] = [Math.floor((Math.min(ax, bx) - reach) / g), Math.ceil((Math.max(ax, bx) + reach) / g)];
    const [j0, j1] = [Math.floor((Math.min(ay, by) - reach) / g), Math.ceil((Math.max(ay, by) + reach) / g)];
    const [cols, rows] = [i1 - i0 + 1, j1 - j0 + 1];
    if (cols * rows > MOST) {
      this.asked.none += 1;
      return null;
    }
    if (cols * rows + 1 > room) {
      room = Math.max(cols * rows + 1, room * 2, 4096);
      blocked = new Uint8Array(room);
      seenAt = new Uint32Array(room);
      doneAt = new Uint32Array(room);
      endAt = new Uint32Array(room);
      cost = new Float64Array(room);
      endCost = new Float64Array(room);
      cameFrom = new Int32Array(room);
      brink = new Int32Array(room);
      line = new Int32Array(room);
      search = 0;
    }
    for (let tj = Math.floor(j0 / TILE); tj <= Math.floor(j1 / TILE); tj += 1) {
      for (let ti = Math.floor(i0 / TILE); ti <= Math.floor(i1 / TILE); ti += 1) {
        const tile = this.tile(ti, tj);
        const ia = Math.max(i0, ti * TILE);
        const ib = Math.min(i1, ti * TILE + TILE - 1);
        const span = ib - ia + 1;
        const fromOff = ia - ti * TILE;
        const toOff = ia - i0;
        const ja = Math.max(j0, tj * TILE);
        const jb = Math.min(j1, tj * TILE + TILE - 1);
        for (let j = ja; j <= jb; j += 1) {
          const from = (j - tj * TILE) * TILE + fromOff;
          blocked.set(tile.subarray(from, from + span), (j - j0) * cols + toOff);
        }
      }
    }
    this.gaveUp = false;
    // Keeping `clear` of things; and where there is no such way, keeping `tight`, if the place can
    // be come to so at all: which is asked on from where the first search got to, not looked for
    // over all that floor again. Of the searches that found no way keeping `clear`, one in
    // seventeen found one keeping `tight` (2,961 of a busy three hours, 9 December), and the rest
    // looked over the same floor twice to find none.
    const way = this.find(ax, ay, bx, by, i0, j0, cols, rows, 1, clear) ?? (this.gaveUp || (!this.lookAgain && !this.tighter(ax, ay, bx, by, i0, j0, cols, rows)) ? null : this.find(ax, ay, bx, by, i0, j0, cols, rows, 2, tight));
    if (!way) this.asked.none += 1;
    return way;
  }

  /**
   * Whether b can be come to from a at all keeping only `tight` clear of things, asked after a
   * search keeping `clear` has found no way (`find`, which this follows at once): every point that
   * search came to can be come to so, and what more can is looked for on from those of them with
   * a point beside them that only a search keeping less clear may step to, and from the points near
   * a that only such a search may start at. Just what a search keeping `tight` would say by
   * finding a way or none, for far less looking: no order to keep, and none of it over the floor
   * already looked over.
   */
  private tighter(ax: number, ay: number, bx: number, by: number, i0: number, j0: number, cols: number, rows: number): boolean {
    const g = this.spec.step;
    const level = this.level;
    const first = search;
    const blk = blocked;
    const done = doneAt;
    const seen = seenAt;
    const ending = endAt;
    const queue = line;
    search += 1;
    const stamp = search;
    const reachN = Math.ceil(JOIN / g);
    const openA = this.inTheOpen(ax, ay);
    const openB = this.inTheOpen(bx, by);
    let ends = 0;
    const bi = Math.round(bx / g) - i0;
    const bj = Math.round(by / g) - j0;
    const join2 = JOIN * JOIN;
    for (let dj = -reachN; dj <= reachN; dj += 1) {
      const j = bj + dj;
      if (j < 0 || j >= rows) continue;
      const y = (j0 + j) * g;
      const dy = y - by;
      const dy2 = dy * dy;
      const rowBase = j * cols;
      for (let di = -reachN; di <= reachN; di += 1) {
        const i = bi + di;
        if (i < 0 || i >= cols || blk[rowBase + i] & 2) continue;
        const x = (i0 + i) * g;
        const dx = x - bx;
        if (dx * dx + dy2 > join2 || (!openB && !this.open(x, y, bx, by, 0))) continue;
        ending[rowBase + i] = stamp;
        ends += 1;
      }
    }
    if (!ends) return false;
    let n1 = 0;
    const ai = Math.round(ax / g) - i0;
    const aj = Math.round(ay / g) - j0;
    for (let dj = -reachN; dj <= reachN; dj += 1) {
      const j = aj + dj;
      if (j < 0 || j >= rows) continue;
      const y = (j0 + j) * g;
      const dy = y - ay;
      const dy2 = dy * dy;
      const rowBase = j * cols;
      for (let di = -reachN; di <= reachN; di += 1) {
        const i = ai + di;
        if (i < 0 || i >= cols) continue;
        const k = rowBase + i;
        if (blk[k] & 2 || done[k] === first) continue;
        const x = (i0 + i) * g;
        const dx = x - ax;
        if (dx * dx + dy2 > join2 || (!openA && !this.open(ax, ay, x, y, 0))) continue;
        if (ending[k] === stamp) return true;
        seen[k] = stamp;
        queue[n1++] = k;
      }
    }
    for (let q = 0; q < brinks; q += 1) queue[n1++] = brink[q];
    for (let q = 0; q < n1; q += 1) {
      const k = queue[q];
      const i = k % cols;
      const j = (k - i) / cols;
      const near = blk[k];
      for (let n = 0; n < 8; n += 1) {
        const ni = i + DI[n];
        const nj = j + DJ[n];
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const nk = nj * cols + ni;
        const there = blk[nk];
        if (there & 2 || done[nk] === first || seen[nk] === stamp) continue;
        if (n >= 4 && (blk[j * cols + ni] & 2 || blk[nj * cols + i] & 2)) continue;
        if ((near | there) & 1 && level.crosses((i0 + i) * g, (j0 + j) * g, (i0 + ni) * g, (j0 + nj) * g)) continue;
        if (ending[nk] === stamp) return true;
        seen[nk] = stamp;
        queue[n1++] = nk;
      }
    }
    return false;
  }

  /**
   * Whether a place has every point near it in sight without looking: nothing walkers keep clear
   * of within reach of them, and floor under all of it. Most places a way starts or ends at are so.
   */
  private inTheOpen(x: number, y: number): boolean {
    const far = JOIN + this.spec.step;
    const grid = this.grid;
    return !this.also && this.level.clearance(x, y, far) >= far && grid.cellAt(x - JOIN, y - JOIN) >= 0 && grid.cellAt(x + JOIN, y - JOIN) >= 0 && grid.cellAt(x - JOIN, y + JOIN) >= 0 && grid.cellAt(x + JOIN, y + JOIN) >= 0;
  }

  /** The way over the points not marked `bit`, each stretch of it then `r` clear where it can be; null for none. */
  private find(ax: number, ay: number, bx: number, by: number, i0: number, j0: number, cols: number, rows: number, bit: number, r: number): number[] | null {
    const g = this.spec.step;
    const level = this.level;
    const openA = this.inTheOpen(ax, ay);
    const openB = this.inTheOpen(bx, by);
    search += 1;
    const stamp = search;
    heapSize = 0;
    if (bit === 1) brinks = 0;
    const goal = cols * rows;
    const reachN = Math.ceil(JOIN / g);
    const blk = blocked;
    const seen = seenAt;
    const done = doneAt;
    const costs = cost;
    const from = cameFrom;
    const ending = endAt;
    const endCosts = endCost;
    const short = OVER_STRAIGHT * JOIN;
    // The points the way may end at: near b, clear, and in sight of it.
    let ends = 0;
    const bi = Math.round(bx / g) - i0;
    const bj = Math.round(by / g) - j0;
    for (let dj = -reachN; dj <= reachN; dj += 1) {
      const j = bj + dj;
      if (j < 0 || j >= rows) continue;
      const y = (j0 + j) * g;
      const dy = y - by;
      const dy2 = dy * dy;
      const rowBase = j * cols;
      for (let di = -reachN; di <= reachN; di += 1) {
        const i = bi + di;
        if (i < 0 || i >= cols || blk[rowBase + i] & bit) continue;
        const x = (i0 + i) * g;
        const dx = x - bx;
        const d = Math.sqrt(dx * dx + dy2);
        if (d > JOIN || (!openB && !this.open(x, y, bx, by, 0))) continue;
        ending[rowBase + i] = stamp;
        endCosts[rowBase + i] = d;
        ends += 1;
      }
    }
    if (!ends) return null;
    // And those it may start from, near a.
    const ai = Math.round(ax / g) - i0;
    const aj = Math.round(ay / g) - j0;
    for (let dj = -reachN; dj <= reachN; dj += 1) {
      const j = aj + dj;
      if (j < 0 || j >= rows) continue;
      const y = (j0 + j) * g;
      const dy = y - ay;
      const dy2 = dy * dy;
      const rowBase = j * cols;
      for (let di = -reachN; di <= reachN; di += 1) {
        const i = ai + di;
        if (i < 0 || i >= cols || blk[rowBase + i] & bit) continue;
        const x = (i0 + i) * g;
        const dx = x - ax;
        const d = Math.sqrt(dx * dx + dy2);
        if (d > JOIN || (!openA && !this.open(ax, ay, x, y, 0))) continue;
        const k = rowBase + i;
        seen[k] = stamp;
        costs[k] = d;
        from[k] = -1;
        const hdx = Math.abs(x - bx);
        const hdy = Math.abs(y - by);
        const hd = (hdx > hdy ? hdx + ACROSS * hdy : hdy + ACROSS * hdx) - short;
        push(hd > 0 ? d + hd * NEARER_FIRST : d, k);
      }
    }
    // The search's own loop, where looking for ways spends its time: what it keeps is read here
    // once, and nothing is made in it, not a pair of numbers.
    const aslant = g * Math.SQRT2;
    let found = false;
    let looked = 0;
    while (heapSize) {
      const k = pop();
      if (done[k] === stamp) continue;
      done[k] = stamp;
      looked += 1;
      if (k === goal) {
        found = true;
        break;
      }
      // No way in to a place shut in, from outside what it is shut in.
      if (looked === LOOK_FIRST) {
        if (this.shutOut(ax, ay, bx, by)) {
          this.gaveUp = true;
          return null;
        }
      }
      const i = k % cols;
      const j = (k - i) / cols;
      const x = (i0 + i) * g;
      const y = (j0 + j) * g;
      const here = costs[k];
      if (ending[k] === stamp) {
        const to = here + endCosts[k];
        if (seen[goal] !== stamp || to < costs[goal]) {
          seen[goal] = stamp;
          costs[goal] = to;
          from[goal] = k;
          push(to, goal);
        }
      }
      const near = blk[k];
      // Whether a search keeping less clear might step from here to a point this one may not.
      let onBrink = false;
      for (let n = 0; n < 8; n += 1) {
        const ni = i + DI[n];
        const nj = j + DJ[n];
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const nk = nj * cols + ni;
        const there = blk[nk];
        if (done[nk] === stamp) continue;
        if (there & bit) {
          if (!(there & 2)) onBrink = true;
          continue;
        }
        // No cutting a corner: a step across needs both points beside it.
        if (n >= 4 && (blk[j * cols + ni] & bit || blk[nj * cols + i] & bit)) {
          onBrink = true;
          continue;
        }
        const nx = (i0 + ni) * g;
        const ny = (j0 + nj) * g;
        // Points less than a step's length clear of things may have one of them between: which
        // is then within half a step of one of the two, and that one marked as close by it.
        if (bit > 1 && (near | there) & 1 && level.crosses(x, y, nx, ny)) continue;
        const to = here + (n < 4 ? g : aslant);
        if (seen[nk] === stamp && to >= costs[nk] - 1e-9) continue;
        seen[nk] = stamp;
        costs[nk] = to;
        from[nk] = k;
        // `least`, written out.
        const dx = Math.abs(nx - bx);
        const dy = Math.abs(ny - by);
        const d = (dx > dy ? dx + ACROSS * dy : dy + ACROSS * dx) - short;
        push(d > 0 ? to + d * NEARER_FIRST : to, nk);
      }
      if (onBrink && bit === 1) brink[brinks++] = k;
    }
    if (!found) return null;
    // The way as its points, a first.
    const pts: number[] = [bx, by];
    for (let k = from[goal]; k >= 0; k = from[k]) {
      const i = k % cols;
      pts.push((i0 + i) * g, (j0 + (k - i) / cols) * g);
    }
    pts.push(ax, ay);
    const n = pts.length / 2;
    const last = (n - 1) * 2;
    // Every stretch as clear as its ends are: a place close by something is left, and come to, as
    // close by it as it stands.
    const ra = Math.min(r, level.clearance(ax, ay, r));
    const rb = Math.min(r, level.clearance(bx, by, r));
    const clearTo = (p: number, q: number): boolean => {
      if (q === p + 1) return true;
      const width = Math.min(r, p === 0 ? ra : r, q === n - 1 ? rb : r) - SLACK;
      return this.open(pts[last - p * 2], pts[last - p * 2 + 1], pts[last - q * 2], pts[last - q * 2 + 1], width);
    };
    // From each point, straight on to the furthest it can be gone to past those between.
    const kept: number[] = [0];
    for (let p = 0; p < n - 1; ) {
      let q = p + 1;
      if (clearTo(p, n - 1)) q = n - 1;
      else {
        let stride = 2;
        while (p + stride < n - 1 && clearTo(p, p + stride)) {
          q = p + stride;
          stride *= 2;
        }
        let far = Math.min(p + stride, n - 1);
        while (far - q > 1) {
          const mid = (q + far) >> 1;
          if (clearTo(p, mid)) q = mid;
          else far = mid;
        }
      }
      kept.push(q);
      p = q;
    }
    // And any corner left that can be gone straight past after all.
    for (let k = 1; k + 1 < kept.length; ) {
      if (clearTo(kept[k - 1], kept[k + 1])) kept.splice(k, 1);
      else k += 1;
    }
    const way: number[] = [];
    for (let k = 1; k < kept.length; k += 1) {
      const idx = (n - 1 - kept[k]) * 2;
      way.push(pts[idx], pts[idx + 1]);
    }
    return way;
  }
}
