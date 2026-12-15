// A place where people wait in line to be served: check-in desks, security lanes, passport
// booths, a gate. The line snakes back and forth between ropes inside a rectangle; the servers
// stand at its head. Who is in the line and who is called when are the library's
// (src/sim/behaviour/lines/line.ts); where each of them stands follows from how much line is ahead
// of them, and is held here.

import { hypot } from '../behaviour/geometry.ts';
import { ServiceLine, counter, type Counter } from '../behaviour/lines/line.ts';
import { CONFIG } from '../config.ts';
import type { Fitting } from './fittings.ts';

export interface QueueShape {
  /** Centre of the waiting area, the direction people face while queuing, and its size. */
  x: number;
  y: number;
  heading: number;
  length: number;
  width: number;
}

/** A desk, lane, booth or reader at the head of a line, and where it stands. */
export interface Server extends Counter {
  /** The actual pedestal beside this boarding lane and the last successful scan. */
  reader?: { fixture: Fitting; acceptedAt: number };
  x: number;
  y: number;
  /** Where someone served here walks to before going on: through the lane, past the booth; NaN for nowhere. */
  exitX: number;
  exitY: number;
  /** Where someone served here steps to first on the way out: aside, in front of the booth, to walk on past its side; NaN for straight out. */
  exitViaX: number;
  exitViaY: number;
  /** Where someone called here comes by on the way: the mouth of a lane, behind its bins; NaN for straight there. */
  approachX: number;
  approachY: number;
  /**
   * Where someone called here stops on the way in, past the approach, to be looked at before they
   * are let on: a security lane's document check. NaN for nowhere.
   */
  checkX: number;
  checkY: number;
  /** What someone served here does with their hands once they have come to it, for as long as they are served (a `DOING` of the people's; 0 for nothing), and the way they face (NaN: the way they came). */
  doing: number;
  facing: number;
  /** How they stand there and for how long (`stop`, `each`, `most`, `doing` and `facing` as a `Stop`'s). */
  check: Readonly<Omit<Stop, 'x' | 'y'>> | null;
  /**
   * The points someone served here walks by on the way out, in order, before the exit: through a
   * security lane's scanner and by the end of its belt. None for straight out, or by `exitVia`.
   */
  exitWay: readonly Readonly<Stop>[];
}

/**
 * A point of a server's way where whoever is served may stand a while: `stop` seconds for a party
 * of one and `each` more for each further member, `most` at the most (0 to walk on); what they do
 * with their hands meanwhile (a `DOING` of the people's); and the way they face, radians from east
 * (NaN: the way they came).
 */
export interface Stop {
  x: number;
  y: number;
  stop: number;
  each: number;
  most: number;
  doing: number;
  facing: number;
}

/** How long a party of `size` stands at a stop, seconds. */
export const stopFor = (s: Readonly<Pick<Stop, 'stop' | 'each' | 'most'>>, size: number): number => Math.min(s.most, s.stop + s.each * Math.max(0, size - 1));

/** Where a server stands, and the ways to it and out from it that it has: what a line is laid out with. */
export type ServerAt = { x: number; y: number } & Partial<Pick<Server, 'exitX' | 'exitY' | 'exitViaX' | 'exitViaY' | 'approachX' | 'approachY' | 'checkX' | 'checkY' | 'check' | 'exitWay' | 'doing' | 'facing'>>;

/** A point on the line, and which way the line runs there towards its head. */
export interface LineSpot {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

export const LANE_WIDTH = 1.3;
/**
 * Metres that two lines' ropes keep apart at the least: a lane's width, room for someone to walk
 * between the feet of their stanchions. On 3 December gate A15's line ended 9 cm from A12's, the
 * feet of the two lines' stanchions over each other.
 */
export const LINE_GAP = LANE_WIDTH;
/**
 * Metres the feet of a rope's stanchions reach to either side of it: half the depth of the run of
 * stanchions drawn along it. A line stands with them inside the building: on 3 December the ropes of
 * gates E11 and F22, laid along the glass, ran 3 cm through it.
 */
export const ROPE_FOOT = 0.175;
/** How many lanes a line of a width has between its ropes. */
export const lanesFor = (width: number): number => Math.max(1, Math.floor(width / LANE_WIDTH));
/** Metres of line each person takes up, on average. */
export const SPACING = 0.85;
/** Metres the line past the ropes is traced in, and looked along for room when it turns. */
const TAIL_STEP = 0.5;
const TAIL_LOOK = 12;
/** Metres the line past the ropes keeps clear to either side of its middle: someone's shoulders and a little room. */
export const TAIL_SIDE = 0.45;
/**
 * Metres the line past the ropes keeps from itself further back: it is one file, which nobody
 * stands beside in a second without ropes between the two. Until 6 December it was a crowd behind
 * the ropes, which the floor round it pressed into files side by side.
 */
export const TAIL_APART = 5;
/** Metres of line past the ropes traced at the most. */
const TAIL_LONGEST = 600;
/**
 * The turns the line past the ropes may take where it can go no further, radians either way, each
 * with the metres of room it is worth less than a square turn: square first, along the wall it has
 * come up against, then less sharply, along a wall that runs aslant; and never back the way it
 * came, as a line turned further than square crossed the hall back towards its own ropes (Customs
 * G, 6 December).
 */
const TAIL_TURNS: readonly (readonly [number, number])[] = [90, 75, 60, 45, 30, 15].map((deg, i) => [(deg * Math.PI) / 180, i / 2] as const);
/** Metres of room a turn of the line past the ropes needs ahead of it: less, and it has come to a dead end, not round a corner. */
const TAIL_TURN_ROOM = 2;
/**
 * Past its first stretch, straight back from the entrance, the line past the ropes keeps along a
 * wall, the floor's edge or its own ropes, this many metres beyond its side clearance at the most,
 * as a real line does where nothing ropes it; across a gap in the wall, a door, no more than
 * `TAIL_GAP` metres. Without it the file wound round and round an open hall, its turns 3 m apart.
 */
const TAIL_WALL = 1.2;
const TAIL_GAP = 4;
/**
 * Where the floor has no more room for the line past the ropes in one file, those further back
 * bunch up past its end, as where a corridor is full: each of them stands in a whole place of a
 * spiral there, one in each, the spiral's places this much of a person apart so that no two share
 * one; and so many places are looked through for the next it may stand in.
 */
const CROWD_LOOSER = 0.75;
const CROWD_TRIES = 3000;
/** How far from the file's end the `k`th place of the crowd past it stands, metres: its spiral fills a circle round the end, a place to each 1.4 m² of it. */
const spiralRadius = (k: number): number => 0.67 * Math.sqrt(k + 0.5);
/** Metres the crowd past the file keeps off the file itself. */
const CROWD_OFF_FILE = 0.6;
/** Radians round the file's end from their own way out that someone in the crowd past the file stands where they may not stand on it, or from their place that they step up to where they may not step straight in: all the way round, nearest first. */
const CROWD_TURNS: readonly number[] = [0, 0.15, -0.15, 0.3, -0.3, 0.5, -0.5, 0.8, -0.8, 1.2, -1.2, 1.7, -1.7, 2.3, -2.3, 3, -3];
/** Metres at most that someone in the crowd past the file steps up at once other than straight in towards its end, but to catch up with it once far behind: a stride or two. */
const CROWD_STEP = 2;
/** Metres someone in the crowd past the file looks round them for somewhere nearer its end, when what bars the way straight in is right before them: out to `CROWD_STEP`. */
const CROWD_SLIDE: readonly number[] = [0.5, 1, 1.5, CROWD_STEP];
/** Metres in from the ropes' front or back that a walk along the line turns from one lane into the next: half the gap the ropes between lanes leave. */
export const TURN_IN = LANE_WIDTH / 2;
/** Metres beyond the ropes' front that someone called out of the line steps before heading for their server. */
const HEAD_OUT = 0.8;
/** Metres out from the ropes that someone walks round them to the way in, and stands at it before stepping in. */
export const ROUND_OUT = 0.6;
/**
 * Metres beyond the ropes' front that the line past them comes out of an entrance there, beside
 * the head, to turn along their side: short of a checkpoint's lanes' bins, 0.75 m beyond the ropes,
 * among which `ROUND_OUT` stood those a little to one side of it (Checkpoint E, 6 December); and
 * beyond the 0.3 m that still counts as between the ropes for the way there (`waypoint`, `approach`).
 */
const FRONT_OUT = 0.35;
/**
 * Metres a place may lie past the end of the ropes and still be their last, not the file's past them:
 * what a sum of the room each person takes may be out by. Where they stand and the way they walk
 * there both ask `pastRopes`; when one put a place a hair past the end in the file and the other
 * kept it on the line, its holder stepped back and forth across the back rope between the two.
 */
const PAST_ROPES = 0.01;

/**
 * The way a line faces along each stretch of `points` (x, y pairs from its head back), as x, y
 * pairs: back along the stretch, the way the line goes. Worked out once for `spotAt`, which was
 * asked it for everyone in every line at every step; the same numbers it worked out each time.
 */
function facingAlong(points: readonly number[]): Float64Array {
  const out = new Float64Array(Math.max(0, points.length - 2));
  for (let k = 2; k < points.length; k += 2) {
    const [x0, y0, x1, y1] = [points[k - 2], points[k - 1], points[k], points[k + 1]];
    const len = hypot(x1 - x0, y1 - y0) || 1;
    out[k - 2] = (x0 - x1) / len;
    out[k - 1] = (y0 - y1) / len;
  }
  return out;
}

export class ServiceQueue extends ServiceLine<Server> {
  /** Where the line stands, which stays as given: the way it faces is worked out once from it, below. */
  readonly shape: QueueShape;
  /** The way the line faces, as a unit vector: asked for several times for everyone in every line, every step. */
  private readonly ux: number;
  private readonly uy: number;
  /** Lanes the rope makes inside the rectangle. */
  readonly lanes: number;
  /** Corners of the snaking line, from the head back to the tail, as x, y pairs. */
  private readonly path: number[] = [];
  private readonly cum: number[] = [0];
  /** Precomputed path segments for `along`: x0, y0, dx, dy, len2, segLen per stretch. */
  private readonly pathSegs: Float64Array;
  readonly capacity: number;
  /**
   * Whether a straight leg from one point to another goes through something walkers keep clear of
   * (furniture, walls, other lines' ropes), which the terminal sets once its furniture is laid out;
   * the walk round the ropes then prefers the way round whose legs are clear. Null: nothing is.
   */
  blocked: ((x0: number, y0: number, x1: number, y1: number) => boolean) | null = null;
  /** Which sides of the walk round the ropes are blocked, in the order `approach` runs round them. */
  private sidesBlocked: boolean[] | null = null;
  /** Whether the back of the first lane can be come to from the walk round the ropes; null until asked, with `blocked` set. */
  private backOpen: boolean | null = null;
  /**
   * Where the line past the ropes may stand, or null for anywhere: a matter of the floor alone,
   * the same for the same place whenever it is asked, as `tail` counts on.
   */
  private readonly standable: ((x: number, y: number) => boolean) | null;
  /**
   * The line past its ropes, as x, y pairs from the entrance: one file, out of the ropes the way
   * the last lane runs and on over the floor (`traceTail`), and how far along it each point is.
   * Traced the first time anyone stands in it, when the floor and what stands on it are known.
   */
  private tail: number[] | null = null;
  private readonly tailCum: number[] = [];
  /** End of `tail`, outward unit vector there, bbox and flat segments [x0, y0, dx, dy, len2, minX, minY, maxX, maxY] for `crowdOn` and `crowdMay`. */
  private tailEndX = 0;
  private tailEndY = 0;
  private tailOutX = 0;
  private tailOutY = 0;
  private tailMinX = Infinity;
  private tailMinY = Infinity;
  private tailMaxX = -Infinity;
  private tailMaxY = -Infinity;
  private tailSegs: Float64Array | null = null;
  /** The way the line faces along each stretch of `path`, and of `tail` once traced: x, y in pairs (`facingAlong`). */
  private readonly pathFacing: Float64Array;
  private tailFacing: Float64Array | null = null;
  /** The order each person in the line joined it in: their way out from the middle of the crowd past the file. */
  private readonly tickets = new Map<number, number>();
  private nextTicket = 0;
  /**
   * For a ticket in the crowd past the file, where its place is and how much line was ahead when
   * that was last worked out. Everyone's place is asked for at every step, and while the line stands
   * still it is the same place: the floor is asked again only once there is less line ahead, and
   * then only if the place is further from the file's end than that calls for. `found` false: no
   * place yet.
   */
  private readonly crowdSpot = new Map<number, { d: number; found: boolean; x: number; y: number }>();
  /**
   * The same for whoever is being shown their way (`spotAt`'s `showing`, the number of the asking),
   * kept apart from everyone's own: a copy of theirs to begin with, or, for someone not yet in the
   * line, what the ticket they would be given next would find; so that asking changes nothing, and
   * shows the place they will take.
   */
  private readonly shown = { showing: 0, ticket: -1, d: NaN, found: false, x: 0, y: 0 };
  /** The whole places of the crowd's spiral it may stand in, in the order it fills them: found as far as needed. */
  private readonly crowd: number[] = [];
  /** Whether the crowd has every place near enough that it may stand in. */
  private crowdFull = false;
  /** Metres from the head of the line out through the ropes' front (`headExit`). */
  private readonly headStep: number;

  constructor(shape: QueueShape, servers: readonly ServerAt[], standable: ((x: number, y: number) => boolean) | null = null) {
    super(
      servers.map((s) => ({ ...counter(), x: s.x, y: s.y, exitX: s.exitX ?? NaN, exitY: s.exitY ?? NaN, exitViaX: s.exitViaX ?? NaN, exitViaY: s.exitViaY ?? NaN, approachX: s.approachX ?? NaN, approachY: s.approachY ?? NaN, checkX: s.checkX ?? NaN, checkY: s.checkY ?? NaN, check: s.check ?? null, exitWay: s.exitWay ?? [], doing: s.doing ?? 0, facing: s.facing ?? NaN })),
      { recent: CONFIG.lines.recent, atDesk: CONFIG.lines.atDesk },
    );
    this.shape = shape;
    this.ux = Math.cos(shape.heading);
    this.uy = Math.sin(shape.heading);
    this.standable = standable;
    // The head of the line is at the front edge; lanes run back and forth behind it.
    const ux = Math.cos(shape.heading);
    const uy = Math.sin(shape.heading);
    const nx = -uy;
    const ny = ux;
    this.lanes = lanesFor(shape.width);
    const halfL = shape.length / 2;
    for (let lane = 0; lane < this.lanes; lane += 1) {
      const across = (lane - (this.lanes - 1) / 2) * LANE_WIDTH;
      // Each lane's ends stand in from the ropes' front and back, in the middle of the gap the ropes
      // between lanes leave there: the line turns from one lane into the next inside its ropes.
      const end = halfL - TURN_IN;
      const near: [number, number] = [shape.x + ux * end + nx * across, shape.y + uy * end + ny * across];
      const far: [number, number] = [shape.x - ux * end + nx * across, shape.y - uy * end + ny * across];
      const [first, second] = lane % 2 === 0 ? [near, far] : [far, near];
      this.addPoint(first[0], first[1]);
      this.addPoint(second[0], second[1]);
    }
    this.capacity = Math.max(4, Math.floor(this.cum[this.cum.length - 1] / SPACING));
    this.pathFacing = facingAlong(this.path);
    const segCount = this.cum.length - 1;
    this.pathSegs = new Float64Array(segCount * 6);
    for (let i = 1; i <= segCount; i += 1) {
      const x0 = this.path[(i - 1) * 2];
      const y0 = this.path[(i - 1) * 2 + 1];
      const dx = this.path[i * 2] - x0;
      const dy = this.path[i * 2 + 1] - y0;
      const len2 = dx * dx + dy * dy || 1;
      const o = (i - 1) * 6;
      this.pathSegs[o] = x0;
      this.pathSegs[o + 1] = y0;
      this.pathSegs[o + 2] = dx;
      this.pathSegs[o + 3] = dy;
      this.pathSegs[o + 4] = len2;
      this.pathSegs[o + 5] = Math.sqrt(len2);
    }
    // Out of the line no further than the mouths of its servers' lanes, where they have them ahead:
    // `HEAD_OUT` beyond the ropes, 0.4 m short of a checkpoint's lanes' mouths, landed among their
    // bins wherever it lined up with a lane's, as at Checkpoint A on its second lane's until 6 December.
    let step = TURN_IN + HEAD_OUT;
    for (const s of this.servers) {
      const ahead = (s.approachX - this.path[0]) * ux + (s.approachY - this.path[1]) * uy;
      if (ahead > TURN_IN) step = Math.min(step, ahead);
    }
    this.headStep = step;
  }

  private addPoint(x: number, y: number): void {
    const n = this.path.length;
    if (n) this.cum.push(this.cum[this.cum.length - 1] + hypot(x - this.path[n - 2], y - this.path[n - 1]));
    this.path.push(x, y);
  }

  override join(person: number, now: number): void {
    this.tickets.set(person, this.nextTicket++);
    super.join(person, now);
  }

  /** Someone called, given up or called away: their way out of the crowd, and where it was found, go with them. */
  protected override forget(person: number): void {
    this.crowdSpot.delete(this.tickets.get(person) ?? -1);
    this.tickets.delete(person);
  }

  /** Metres of line between the ropes. */
  get roped(): number {
    return this.cum[this.cum.length - 1];
  }

  /** Whether a place `d` metres from the head is past the end of the ropes, in the file beyond them. */
  pastRopes(d: number): boolean {
    return d > this.roped + PAST_ROPES;
  }

  /** Where the line is joined: the far end of the ropes. */
  get entrance(): { x: number; y: number } {
    return { x: this.path[this.path.length - 2], y: this.path[this.path.length - 1] };
  }

  /** Whether a point stands between the ropes, at least `margin` metres in from them (out from them, below zero). */
  inside(x: number, y: number, margin = 0): boolean {
    const { x: cx, y: cy, length } = this.shape;
    const { ux, uy } = this;
    const a = (x - cx) * ux + (y - cy) * uy;
    const b = -(x - cx) * uy + (y - cy) * ux;
    return Math.abs(a) <= length / 2 - margin && Math.abs(b) <= (this.lanes * LANE_WIDTH) / 2 - margin;
  }

  /**
   * Whether a point is between the ropes as someone walking the line is: inside them, or a step
   * out of one of their open ends, the head, the way in, or the back of the first lane. Beside
   * the ropes, however near, or past an end that is roped, it is outside them. Until 8 December
   * anywhere within 0.3 m of the ropes counted as between them: where a walk to a line ended
   * beside its ropes, as it does by a boarding line one lane wide, whoever joined from there was
   * taken for someone in the lane, and went up it on the wrong side of the rope and through it.
   */
  between(x: number, y: number): boolean {
    const { x: cx, y: cy, length } = this.shape;
    const { ux, uy, lanes } = this;
    const a = (x - cx) * ux + (y - cy) * uy;
    const b = -(x - cx) * uy + (y - cy) * ux;
    const [halfL, halfW] = [length / 2, (lanes * LANE_WIDTH) / 2];
    if (Math.abs(b) > halfW || Math.abs(a) > halfL + 0.3) return false;
    if (Math.abs(a) <= halfL) return true;
    // Past an end: the first lane is open at both, and the last at the one the line is joined by,
    // the front with an even number of lanes and the back with an odd one (`ropes`).
    const lane = Math.min(lanes - 1, Math.floor((b + halfW) / LANE_WIDTH));
    return lane === 0 || (lane === lanes - 1 && a > 0 !== (lanes % 2 === 1));
  }

  /** How far along the line from its head the point of its path nearest (x, y) is, metres, scanning segments `fromSeg..toSeg`. */
  private alongRange(x: number, y: number, fromSeg: number, toSeg: number): number {
    const { cum, pathSegs } = this;
    let best = Infinity;
    let best2 = Infinity;
    let at = 0;
    for (let i = fromSeg, o = (fromSeg - 1) * 6; i <= toSeg; i += 1, o += 6) {
      const x0 = pathSegs[o];
      const y0 = pathSegs[o + 1];
      const dx = pathSegs[o + 2];
      const dy = pathSegs[o + 3];
      const len2 = pathSegs[o + 4];
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / len2));
      const ex = x0 + dx * t - x;
      const ey = y0 + dy * t - y;
      const d2 = ex * ex + ey * ey;
      if (d2 > best2 * (1 + 1e-12)) continue;
      const d = hypot(ex, ey);
      if (d < best) {
        best = d;
        best2 = d * d;
        at = cum[i - 1] + t * pathSegs[o + 5];
      }
    }
    return at;
  }

  /** How far along the line from its head the point of its path nearest (x, y) is, metres. */
  along(x: number, y: number): number {
    return this.alongRange(x, y, 1, this.cum.length - 1);
  }

  /** Point `i` of the line's path: a lane's end, where the line turns into the next lane, in the gap the ropes leave. */
  private turnPoint(i: number, out: LineSpot): void {
    out.x = this.path[i * 2];
    out.y = this.path[i * 2 + 1];
  }

  /**
   * Where someone between the line's ropes at (x, y), on the way to the place `to` metres along
   * it, steps next so as to keep between them: round each turn of the lanes between here and there,
   * through the middle of its gap; to a place in the file past the ropes, along the line to its
   * entrance and out. False when the way straight there is clear, in the same lane, or when they
   * are outside the ropes.
   */
  waypoint(x: number, y: number, to: number, out: LineSpot): boolean {
    const cum = this.cum;
    const last = cum.length - 1;
    // From outside the ropes, `approach` says.
    const { x: cx, y: cy } = this.shape;
    const { ux: qUx, uy: qUy } = this;
    const b = -(x - cx) * qUy + (y - cy) * qUx;
    if (!this.between(x, y)) return false;
    // Going to the file past the ropes from between them: along the line to its entrance first.
    const past = this.pastRopes(to);
    const into = to - this.roped;
    if (past) to = cum[last];
    // Inside the ropes (within 0.3 m), the nearest stretch lies in this lane or an adjacent one.
    const lane = Math.max(0, Math.min(this.lanes - 1, Math.round(b / LANE_WIDTH + (this.lanes - 1) / 2)));
    const from = this.alongRange(x, y, Math.max(1, 2 * lane - 1), Math.min(last, 2 * lane + 3));
    const down = to < from;
    const path = this.path;
    // The turns between here and there, nearest first; any one already reached is passed.
    let pick = -1;
    if (down) {
      const hiVal = from + 0.05;
      const loVal = to + 0.05;
      // Binary search for the largest index i in [1, last - 1] with cum[i] < hiVal.
      let lo = 1, hi = last;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] < hiVal) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo - 1; i >= 1; i -= 1) {
        const c = cum[i];
        if (c <= loVal) break;
        if (hypot(path[i * 2] - x, path[i * 2 + 1] - y) < 0.3) continue;
        pick = i;
        break;
      }
    } else {
      const loVal = from - 0.05;
      const hiVal = to - 0.05;
      // Binary search for the smallest index i in [1, last - 1] with cum[i] > loVal.
      let lo = 1, hi = last;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= loVal) lo = mid + 1;
        else hi = mid;
      }
      let pickC = Infinity;
      for (let i = lo; i < last; i += 1) {
        const c = cum[i];
        if (c >= hiVal || c > pickC) break;
        if (hypot(path[i * 2] - x, path[i * 2 + 1] - y) < 0.3) continue;
        pick = i;
        pickC = c;
      }
    }
    if (pick >= 0) {
      this.turnPoint(pick, out);
      return true;
    }
    if (!past) return false;
    // In the last lane on the way to the file past the ropes: to the entrance, then out past their
    // end the way the lane runs, to where the file begins.
    const n = this.path.length;
    const [ex, ey] = [this.path[n - 2], this.path[n - 1]];
    const [lx, ly] = [ex - this.path[n - 4], ey - this.path[n - 3]];
    const length = hypot(lx, ly) || 1;
    const [ux, uy] = [lx / length, ly / length];
    // Short of the entrance, to it; level with it or past it, on out.
    if ((x - ex) * ux + (y - ey) * uy < -0.3 && hypot(ex - x, ey - y) > 0.3) {
      out.x = ex;
      out.y = ey;
      return true;
    }
    // A place on the file's first stretch, short of where it begins out of the ropes, straight
    // there: until 9 December, on out to where the file begins and back, a step each way, again and
    // again, as the first of a one-lane line's file lies in its open back.
    if (!this.tail) this.traceTail();
    if (into <= this.tailCum[1]) return false;
    out.x = this.tail![2];
    out.y = this.tail![3];
    return hypot(out.x - x, out.y - y) > 0.05;
  }

  /**
   * Where someone outside the ropes on the way to the place `to` metres along the line steps next:
   * round the outside of the ropes, keeping clear of them, to the way in, and in. The way in is the
   * entrance, but when their place is in the first lane, the back of the first lane, which is left
   * open as a real line's belt is unhooked there to let people into a short line without walking
   * its empty lanes. Someone going to a place in the file past the ropes (`spotX`, `spotY`) goes
   * round them to it. False when they are inside the ropes (`waypoint` then) or when the way
   * straight to their place in the file is clear.
   */
  approach(x: number, y: number, to: number, spotX: number, spotY: number, out: LineSpot): boolean {
    if (this.between(x, y)) return false;
    const past = this.pastRopes(to);
    const { x: cx, y: cy, length } = this.shape;
    const { ux, uy } = this;
    const [halfL, halfW] = [length / 2, (this.lanes * LANE_WIDTH) / 2];
    const local = (px: number, py: number): [number, number] => [(px - cx) * ux + (py - cy) * uy, -(px - cx) * uy + (py - cy) * ux];
    const world = (a: number, b: number): void => {
      out.x = cx + ux * a - uy * b;
      out.y = cy + uy * a + ux * b;
    };
    const [A, B] = [halfL + ROUND_OUT, halfW + ROUND_OUT];
    // The way in, as the point of the line's path just inside it and the point just outside it. The
    // back of the first lane only where nothing stands between it and the walk round the ropes:
    // where a line stands with its back to a wall, the walk round to it went behind the wall, and
    // whoever came for the first lane stepped in through the wall.
    const n = this.path.length;
    if (this.blocked && this.backOpen === null && this.lanes >= 2) {
      const [ba, bb] = local(this.path[2], this.path[3]);
      const side = Math.sign(ba) || -1;
      const at = (a: number, b: number): [number, number] => [cx + ux * a - uy * b, cy + uy * a + ux * b];
      this.backOpen = !this.blocked(...at(side * A, bb), ...at(side * (halfL + 0.05), bb));
    }
    const [ia, ib] = this.lanes >= 2 && to <= this.cum[1] && this.backOpen !== false ? local(this.path[2], this.path[3]) : local(this.path[n - 2], this.path[n - 1]);
    // Where they make for outside the ropes: their place in the file past them, or the way in; for
    // a place in the file within the margin the walk round keeps from the ropes, as the first of a
    // one-lane line's file is, out of its back, the point of the walk round nearest it, and from
    // there straight in. Until 9 December the way straight to such a place was never clear, and
    // from each back corner of the walk round the way to it went by the other: a passenger running
    // to gate D11's boarding line went from one to the other for 28 s, a metre from their place.
    const [sa, sb] = past ? local(spotX, spotY) : [0, 0];
    const near = past && Math.abs(sa) < halfL + 0.3 && Math.abs(sb) < halfW + 0.3;
    const [da, db] = !past ? [ia > 0 ? A : -A, ib] : !near ? [sa, sb] : Math.abs(sa) / A >= Math.abs(sb) / B ? [(Math.sign(sa) || 1) * A, Math.max(-B, Math.min(B, sb))] : [Math.max(-A, Math.min(A, sa)), (Math.sign(sb) || 1) * B];
    const [pa, pb] = local(x, y);
    if (!past && hypot(pa - da, pb - db) < 0.35) {
      world(ia, ib);
      return true;
    }
    if (near) {
      // On the way in from that point: within a step of the straight way from it to their place.
      const [wa, wb] = [sa - da, sb - db];
      const k = Math.max(0, Math.min(1, ((pa - da) * wa + (pb - db) * wb) / (wa * wa + wb * wb || 1)));
      if (hypot(da + wa * k - pa, db + wb * k - pb) < 0.35) return false;
    }
    // Round the outside: straight there where nothing of the ropes is in the way, else by the corner
    // of the walk round them that makes the way shortest.
    const clear = (a0: number, b0: number, a1: number, b1: number): boolean => this.clearAlong(a0, b0, a1, b1);
    if (clear(pa, pb, da, db)) {
      // Nothing in the way: straight there, which for a place in the file past the ropes is theirs to walk to.
      if (past && !near) return false;
      world(da, db);
      return true;
    }
    // Distance along the walk round the ropes, anticlockwise from the front's right-hand end.
    const total = 4 * (A + B);
    const along = (a: number, b: number): number => {
      if (Math.abs(a - A) < 1e-6) return b + B;
      if (Math.abs(b - B) < 1e-6) return 2 * B + (A - a);
      if (Math.abs(a + A) < 1e-6) return 2 * B + 2 * A + (B - b);
      return 4 * B + 2 * A + (a + A);
    };
    // The four sides of the walk round, as `along` runs, and which go through something that stands
    // by the line (the same for the whole of its life, so found the first time anyone comes round).
    const starts = [0, 2 * B, 2 * B + 2 * A, 4 * B + 2 * A];
    if (this.blocked && !this.sidesBlocked) {
      const ends: [number, number][] = [[A, -B], [A, B], [-A, B], [-A, -B]];
      this.sidesBlocked = ends.map(([a0, b0], i) => {
        const [a1, b1] = ends[(i + 1) % 4];
        return this.blocked!(cx + ux * a0 - uy * b0, cy + uy * a0 + ux * b0, cx + ux * a1 - uy * b1, cy + uy * a1 + ux * b1);
      });
    }
    const sideAt = (s: number): number => (s < starts[1] ? 0 : s < starts[2] ? 1 : s < starts[3] ? 2 : 3);
    // The way round from one place on the walk to another, the shorter of the two ways, each side
    // either goes along that is blocked counting CONFIG.lines.blockedLeg metres longer: the whole way
    // weighed, so that a way chosen stays the cheapest as one goes along it.
    const round = (s0: number, s1: number): number => {
      let best = Infinity;
      for (const dir of [1, -1]) {
        let left = (((dir * (s1 - s0)) % total) + total) % total;
        let cost = left;
        let at = s0;
        for (let guard = 0; this.sidesBlocked && left > 1e-6 && guard < 6; guard += 1) {
          if (dir > 0) {
            if (at >= total - 1e-9) at -= total;
            const side = sideAt(at);
            const step = Math.min(left, (side === 3 ? total : starts[side + 1]) - at);
            if (this.sidesBlocked[side]) cost += CONFIG.lines.blockedLeg;
            at += step;
            left -= step;
          } else {
            if (at <= 1e-9) at += total;
            const side = sideAt(at - 1e-9);
            const step = Math.min(left, at - starts[side]);
            if (this.sidesBlocked[side]) cost += CONFIG.lines.blockedLeg;
            at -= step;
            left -= step;
          }
        }
        best = Math.min(best, cost);
      }
      return best;
    };
    // Where they make for, taken to the walk round the ropes: out to its nearest side.
    const door = Math.abs(da) / A >= Math.abs(db) / B ? along(Math.sign(da) * A, Math.max(-B, Math.min(B, db))) : along(Math.max(-A, Math.min(A, da)), Math.sign(db) * B);
    let best: [number, number] | null = null;
    let bestWay = Infinity;
    for (const [ka, kb] of [[A, B], [-A, B], [-A, -B], [A, -B]] as const) {
      // Not the corner they stand at: from there, the next.
      if (hypot(ka - pa, kb - pb) < 0.05 || !clear(pa, pb, ka, kb)) continue;
      // A way to the corner through what stands round the line counts as much longer: the other
      // way round, if clear, rather than through the trays along the front of a checkpoint's lanes.
      const through = this.blocked?.(x, y, cx + ux * ka - uy * kb, cy + uy * ka + ux * kb) ? CONFIG.lines.blockedLeg : 0;
      const way = hypot(ka - pa, kb - pb) + round(along(ka, kb), door) + through;
      if (way < bestWay) [best, bestWay] = [[ka, kb], way];
    }
    if (best) world(best[0], best[1]);
    else {
      // Close in by the ropes with no corner in sight: out to the walk round them first.
      const outA = Math.abs(pa) / A, outB = Math.abs(pb) / B;
      if (outA >= outB) world(Math.sign(pa) * A, Math.max(-B, Math.min(B, pb)));
      else world(Math.max(-A, Math.min(A, pa)), Math.sign(pb) * B);
    }
    return true;
  }

  /**
   * Whether the way straight from (ax, ay) to (bx, by) keeps out of the ropes' rectangle and the
   * 0.3 m round it that the walk round them keeps clear of (`approach`).
   */
  clearOfRopes(ax: number, ay: number, bx: number, by: number): boolean {
    const { x: cx, y: cy } = this.shape;
    const { ux, uy } = this;
    return this.clearAlong((ax - cx) * ux + (ay - cy) * uy, -(ax - cx) * uy + (ay - cy) * ux, (bx - cx) * ux + (by - cy) * uy, -(bx - cx) * uy + (by - cy) * ux);
  }

  /** `clearOfRopes` for the way given as along the line from its middle and across it at each end (Liang and Barsky). */
  private clearAlong(a0: number, b0: number, a1: number, b1: number): boolean {
    const [ra, rb] = [this.shape.length / 2 + 0.3, (this.lanes * LANE_WIDTH) / 2 + 0.3];
    let [t0, t1] = [0, 1];
    for (const [p, q] of [[-(a1 - a0), a0 + ra], [a1 - a0, ra - a0], [-(b1 - b0), b0 + rb], [b1 - b0, rb - b0]]) {
      if (Math.abs(p) < 1e-12) {
        if (q < 0) return true;
        continue;
      }
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return true;
    }
    return false;
  }

  /** Metres of line in its first lane, the one open at the head. */
  get firstLane(): number {
    return this.cum[1];
  }

  /** Out of the line through its head: a step beyond the ropes' front, where the first lane is open, and short of its servers' lanes' mouths. */
  headExit(out: LineSpot): void {
    const { ux, uy } = this;
    out.x = this.path[0] + ux * this.headStep;
    out.y = this.path[1] + uy * this.headStep;
  }

  /**
   * Where someone stands with `d` metres of line ahead of them (0 is the head), and which way the
   * line runs there: between the ropes, or past them in the line's one file over the floor, or,
   * past all the room the floor has for that, in a crowd bunched up past its end. Given who they
   * are, a place in the crowd keeps their own way out from its middle, and only comes nearer as
   * the line moves: a crowd drifts forward, its people each stepping up when there is room, never
   * crossing it to the next place of an order. With `showing`, the number of an asking after
   * someone's way, the place is found as theirs would be and nothing of it kept: their own for
   * someone in the line, and for someone yet to join it the one whoever joins next will take
   * (until 9 December the way shown of anyone bound for a crowd went to a place of the crowd's
   * order, metres from the one they then took).
   */
  spotAt(d: number, out: LineSpot, person = -1, showing = 0): void {
    const past = this.pastRopes(d);
    if (past && !this.tail) this.traceTail();
    if (past && d - this.roped > this.tailRoom + PAST_ROPES) {
      this.crowdAt(d - this.roped - this.tailRoom, out, person, showing);
      return;
    }
    const path = past ? this.tail! : this.path;
    const cum = past ? this.tailCum : this.cum;
    const at = past ? d - this.roped : d;
    // The stretch it is on: the first whose far end is as far along, or the last.
    let lo = 1;
    let hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < at) lo = mid + 1;
      else hi = mid;
    }
    const x0 = path[(lo - 1) * 2];
    const y0 = path[(lo - 1) * 2 + 1];
    const x1 = path[lo * 2];
    const y1 = path[lo * 2 + 1];
    const span = cum[lo] - cum[lo - 1] || 1;
    // Past the far end of the file the floor has no more room: there, at its end.
    const t = Math.max(0, Math.min(1, (at - cum[lo - 1]) / span));
    out.x = x0 + (x1 - x0) * t;
    out.y = y0 + (y1 - y0) * t;
    // The path runs from the head back to the tail; the line faces the other way.
    const facing = past ? this.tailFacing! : this.pathFacing;
    out.dx = facing[(lo - 1) * 2];
    out.dy = facing[(lo - 1) * 2 + 1];
  }

  /** Metres of line past the ropes the floor has room for, in one file. */
  get tailRoom(): number {
    if (!this.tail) this.traceTail();
    return this.tailCum[this.tailCum.length - 1];
  }

  /** Whether a place `d` metres from the head is past the end of the line's file too, in the crowd bunched up there: on no line, a place of its own. */
  inCrowd(d: number): boolean {
    return this.pastRopes(d) && d - this.roped > this.tailRoom + PAST_ROPES;
  }

  /**
   * How far from the head the nearest turn of the line short of `d` metres along it is: the end of a
   * lane between the ropes, or a bend of the file past them. Where whoever moves up the line from
   * `d` turns next; 0, the head, with none.
   */
  turnBefore(d: number): number {
    const short = d - 0.01;
    if (this.pastRopes(d)) {
      const cum = this.tailCum;
      const at = Math.min(d - this.roped, this.tailRoom);
      for (let i = cum.length - 1; i >= 0; i -= 1) if (cum[i] < at - 0.01) return this.roped + cum[i];
      return this.roped;
    }
    const cum = this.cum;
    for (let i = cum.length - 1; i >= 0; i -= 1) if (cum[i] < short) return cum[i];
    return 0;
  }

  /** Someone `s` metres past the end of the line's one file, in the crowd bunched up round it; `person` -1 for a place of the crowd's order. */
  private crowdAt(s: number, out: LineSpot, person: number, showing: number): void {
    this.crowdPlaceAt(s, out, person, showing);
    // Facing the file's end, where the line goes on from.
    const ex = this.tailEndX;
    const ey = this.tailEndY;
    const far = hypot(ex - out.x, ey - out.y);
    if (far > 0.3) {
      out.dx = (ex - out.x) / far;
      out.dy = (ey - out.y) / far;
    } else {
      out.dx = -this.tailOutX;
      out.dy = -this.tailOutY;
    }
  }

  /**
   * Where someone stands in the crowd past the file, `s` metres past its end. Each keeps the place
   * they have, and steps up only when the line moving up calls for it: to be no further from the
   * file's end than the crowd's own order reaches for as much line as is ahead of them
   * (`crowdReach`), in towards the end (`crowdStepIn`). So the crowd drifts forward, and nobody in
   * it ever steps back, nor round it more than a stride but to catch up with the crowd once on a
   * patch of floor of their own. Their first place is on their own way out at that reach, or turned
   * round the end from it to where they may stand; with neither, the crowd's own place for how far
   * back they are.
   * Until 9 December someone none of whose own ways out was on floor they could stand on took the
   * place of the crowd's order for how far back they were, anew at each step up: the order's places
   * lie round the file's end a golden angle apart, so each step up sent them across the crowd,
   * at Checkpoint F a median 2.6 m and up to 16 m; at Checkpoint E, whose order has 28 places and
   * then starts again, round the same few by the back of its ropes (the owner: "These people keep
   * walking in circle while in queue as if they cannot find a good spot to stand still"). Someone
   * whose own ways out came and went as they stepped up went between their own place and the
   * order's, at Checkpoint F 17.7 m in a step up; and a place of their own, the nearest to the last
   * of those a little further out or round, stepped them back from the end as often as not. On
   * 6 December, taking the first of their own ways out, someone whose own way ran into a wall went
   * 27 m round the file's end in a step up.
   */
  private crowdPlaceAt(s: number, out: LineSpot, person: number, showing: number): void {
    const i = Math.floor(s / SPACING / CROWD_LOOSER);
    // By their ticket; shown their way before they have one, by the one whoever joins next is given.
    const own = person >= 0 ? this.tickets.get(person) : undefined;
    const ticket = own ?? (showing && person >= 0 ? this.nextTicket : undefined);
    if (ticket === undefined) {
      // Nobody in particular: the crowd's own order of places, filling the floor round the file's end outwards.
      const place = this.crowdPlace(i);
      [out.x, out.y] = this.crowdOn(spiralRadius(place), place);
      return;
    }
    let kept = showing ? undefined : this.crowdSpot.get(ticket);
    if (showing) {
      const shown = this.shown;
      if (shown.showing !== showing || shown.ticket !== ticket) Object.assign(shown, this.crowdSpot.get(ticket) ?? { d: NaN, found: false, x: 0, y: 0 }, { showing, ticket });
      kept = shown;
    } else if (kept === undefined) this.crowdSpot.set(ticket, (kept = { d: NaN, found: false, x: 0, y: 0 }));
    if (kept!.d !== s) {
      kept.d = s;
      const reach = this.crowdReach(i);
      const ex = this.tailEndX;
      const ey = this.tailEndY;
      if (!kept.found) {
        kept.found = true;
        let placed = false;
        for (let k = 0; k < CROWD_TURNS.length && !placed; k += 1) {
          const [x, y] = this.crowdOn(reach, ticket, CROWD_TURNS[k]);
          if (!this.crowdMay(x, y)) continue;
          kept.x = x;
          kept.y = y;
          placed = true;
        }
        if (!placed) {
          const place = this.crowdPlace(i);
          [kept.x, kept.y] = this.crowdOn(spiralRadius(place), place);
        }
      } else {
        const far = hypot(kept.x - ex, kept.y - ey);
        if (far > reach + 1e-9) this.crowdStepIn(i, reach, far, kept);
      }
    }
    out.x = kept.x;
    out.y = kept.y;
  }

  /**
   * Someone in the crowd past the file, `far` metres from its end, stepping in to be no further
   * from it than `reach`: straight in, however far, where they may stand there (nothing walkers
   * keep clear of lies between there and the end, as nothing does between their place and the end,
   * but the floor to stand on may not be there, or the file or the ropes may be in the way); else
   * turned round the end from that, or to the nearest of the crowd's places within the reach,
   * either no more than `CROWD_STEP` away; else straight in to the nearest the end they may stand
   * on the way; else along what bars that way, to where within a stride they come nearest the end;
   * and with nowhere nearer the end within a stride and more than a stride behind, to the nearest
   * of the crowd's places within the reach, however far. Straight in, they never go round the
   * crowd, and catch up with its order however thin it is spread. Kept to a stride at every step
   * up, as first fixed, someone at Gate G2, where the floor round the file's end is narrow and its
   * order's places far apart, fell behind them and stood 85 m out, a place of the order 9 m out
   * theirs, until it was their turn to walk the 85 m to the file; and at Gate C11, on a patch of
   * floor of their own among the hold room's seats, someone stood 62 m out with nowhere nearer.
   */
  private crowdStepIn(i: number, reach: number, far: number, at: { x: number; y: number }): void {
    const ex = this.tailEndX;
    const ey = this.tailEndY;
    const ox = this.tailOutX;
    const oy = this.tailOutY;
    const [ux, uy] = [(at.x - ex) / far, (at.y - ey) / far];
    if (this.crowdMay(ex + ux * reach, ey + uy * reach)) {
      at.x = ex + ux * reach;
      at.y = ey + uy * reach;
      return;
    }
    const base = Math.atan2(-ux * oy + uy * ox, ux * ox + uy * oy);
    for (let k = 1; k < CROWD_TURNS.length; k += 1) {
      const on = reach * Math.cos(base + CROWD_TURNS[k]);
      const side = reach * Math.sin(base + CROWD_TURNS[k]);
      const x = ex + ox * on - oy * side;
      const y = ey + oy * on + ox * side;
      if (hypot(x - at.x, y - at.y) > CROWD_STEP || !this.crowdMay(x, y)) continue;
      at.x = x;
      at.y = y;
      return;
    }
    if (this.crowdNearest(i, at)) return;
    // Straight in to the nearest the end of where they may stand on the way, past what they may
    // not stand on but walk across, the room kept round a row of seats or another line's lanes; in
    // steps of a quarter metre or more.
    const step = Math.max(0.25, (far - reach) / 32);
    for (let r = reach + step; r < far - 0.05; r += step) {
      if (!this.crowdMay(ex + ux * r, ey + uy * r)) continue;
      at.x = ex + ux * r;
      at.y = ey + uy * r;
      return;
    }
    // Against what bars the way straight in, the floor's edge, the file or the ropes: along it,
    // to where within a stride they come nearest the end, if that is any nearer.
    let best = far - 0.05;
    let [bx, by] = [NaN, NaN];
    for (const length of CROWD_SLIDE) {
      for (let k = 0; k < 16; k += 1) {
        const x = at.x + length * Math.cos((k * Math.PI) / 8);
        const y = at.y + length * Math.sin((k * Math.PI) / 8);
        const d = Math.max(reach, hypot(x - ex, y - ey));
        if (d < best && this.crowdMay(x, y)) [best, bx, by] = [d, x, y];
      }
    }
    if (!Number.isNaN(bx)) {
      at.x = bx;
      at.y = by;
      return;
    }
    // Nowhere nearer the end within a stride, as on a patch of floor of its own among the seats of a
    // gate's hold room: more than a stride behind, to the nearest of the crowd's places within the reach.
    if (far - reach > CROWD_STEP) this.crowdNearest(i, at, Infinity);
  }

  /**
   * How far from the file's end the crowd past it reaches for someone `i` places of its order back:
   * out to the `i`th of the order's places, the floor round the end having room for those ahead of
   * them within that; or, past all it has room for, to the last.
   */
  private crowdReach(i: number): number {
    this.crowdPlace(i);
    return spiralRadius(this.crowd[Math.min(i, this.crowd.length - 1)]);
  }

  /** To the place of the crowd's order nearest where someone stands of those within `crowdReach(i)`, which are all on floor they may stand on, if one is within `within` of them: whether one was. */
  private crowdNearest(i: number, at: { x: number; y: number }, within = CROWD_STEP): boolean {
    const last = Math.min(i, this.crowd.length - 1);
    let best = within;
    let [bx, by] = [NaN, NaN];
    for (let k = 0; k <= last; k += 1) {
      const [x, y] = this.crowdOn(spiralRadius(this.crowd[k]), this.crowd[k]);
      const d = hypot(x - at.x, y - at.y);
      if (d <= best) [best, bx, by] = [d, x, y];
    }
    if (Number.isNaN(bx)) return false;
    at.x = bx;
    at.y = by;
    return true;
  }

  /**
   * Whether someone in the crowd past the file may stand at (x, y): on the floor, off the file, not
   * between the line's own ropes, which a short file's end may lie beside, nor ahead of them, among
   * its servers, where a file that has come round to the front may end; and with nothing walkers
   * keep clear of between there and the file's end, which they bunch up round and go on from.
   * Until 8 December a place had only to be on the floor: where Checkpoint A's file ends between
   * two walls, the crowd past it stood in the hall beyond one of them, and went on to the file
   * through the wall.
   */
  private crowdMay(x: number, y: number): boolean {
    if (this.inside(x, y, -TAIL_SIDE)) return false;
    if ((x - this.shape.x) * this.ux + (y - this.shape.y) * this.uy > this.shape.length / 2 + ROUND_OUT) return false;
    if (this.standable && !this.standable(x, y)) return false;
    if (this.blocked && this.blocked(this.tailEndX, this.tailEndY, x, y)) return false;
    const segs = this.tailSegs!;
    if (x >= this.tailMinX - CROWD_OFF_FILE && x <= this.tailMaxX + CROWD_OFF_FILE && y >= this.tailMinY - CROWD_OFF_FILE && y <= this.tailMaxY + CROWD_OFF_FILE) {
      for (let o = 0; o < segs.length; o += 9) {
        if (x < segs[o + 5] || x > segs[o + 7] || y < segs[o + 6] || y > segs[o + 8]) continue;
        const x0 = segs[o];
        const y0 = segs[o + 1];
        const dx = segs[o + 2];
        const dy = segs[o + 3];
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / segs[o + 4]));
        if (hypot(x0 + dx * t - x, y0 + dy * t - y) < CROWD_OFF_FILE) return false;
      }
    }
    return true;
  }

  /** In the crowd past the file, `r` metres from its end the way its spiral's `k`th place lies, turned `turn` radians: all round the end, on first. */
  private crowdOn(r: number, k: number, turn = 0): [number, number] {
    const a = ((k * 2.39996323) % (2 * Math.PI)) - Math.PI + turn;
    const on = r * Math.cos(a);
    const side = r * Math.sin(a);
    return [this.tailEndX + this.tailOutX * on - this.tailOutY * side, this.tailEndY + this.tailOutY * on + this.tailOutX * side];
  }

  /**
   * The `i`th whole place of the crowd's spiral that it may stand in; with no more near enough, one
   * of those it has again, and with none at all, the next place of any.
   */
  private crowdPlace(i: number): number {
    while (this.crowd.length <= i && !this.crowdFull) {
      const after = this.crowd.length ? this.crowd[this.crowd.length - 1] + 1 : 0;
      let j = after;
      while (j < after + CROWD_TRIES && !this.crowdMay(...this.crowdOn(spiralRadius(j), j))) j += 1;
      if (j < after + CROWD_TRIES) this.crowd.push(j);
      else if (this.crowd.length) this.crowdFull = true;
      else this.crowd.push(after);
    }
    return this.crowd[i % this.crowd.length];
  }

  /**
   * Lays out the line past its ropes, one file as a real line is where nothing ropes it: from the
   * entrance out of the ropes the way the last lane runs; where that is at their front, beside the
   * head, round the corner and back along their side; then on away from the servers as far as the
   * floor goes, and from wherever it stops along whichever way has the more room. It keeps to the
   * floor (`standable`), clear of what walkers keep clear of (`blocked`), out of its own ropes and
   * never ahead of their front, and never comes back within `TAIL_APART` of itself.
   */
  private traceTail(): void {
    const { ux, uy } = this;
    const { x: cx, y: cy, length } = this.shape;
    const halfL = length / 2;
    const n = this.path.length;
    const [ex, ey] = [this.path[n - 2], this.path[n - 1]];
    const [lx, ly] = [ex - this.path[n - 4], ey - this.path[n - 3]];
    const ll = hypot(lx, ly) || 1;
    const front = lx * ux + ly * uy > 0;
    const out = TURN_IN + (front ? FRONT_OUT : ROUND_OUT);
    const tail = [ex, ey, ex + (lx / ll) * out, ey + (ly / ll) * out];
    if (front) {
      // Joined at the front: round the end of the side rope on the entrance's side, to run along it.
      const side = Math.sign((ex - cx) * -uy + (ey - cy) * ux) || 1;
      const [a, b] = [halfL + FRONT_OUT, side * ((this.lanes * LANE_WIDTH) / 2 + ROUND_OUT)];
      tail.push(cx + ux * a - uy * b, cy + uy * a + ux * b);
    }
    const cum = [0];
    for (let k = 2; k < tail.length; k += 2) cum.push(cum[cum.length - 1] + hypot(tail[k] - tail[k - 2], tail[k + 1] - tail[k - 1]));
    // Every half metre of it as it is traced on from there, as x, y and how far along: what it
    // keeps clear of further on. Not the way out of the ropes before it, which it runs on from
    // alongside them.
    const kept: number[] = [];
    const keep = (x0: number, y0: number, x1: number, y1: number, from: number): void => {
      const span = hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(span / TAIL_STEP));
      for (let s = 0; s <= steps; s += 1) kept.push(x0 + ((x1 - x0) * s) / steps, y0 + ((y1 - y0) * s) / steps, from + (span * s) / steps);
    };
    // Whether the file may go on to (x, y) from (px, py), going (dx, dy), `at` metres along.
    const fits = (px: number, py: number, x: number, y: number, dx: number, dy: number, at: number): boolean => {
      if (this.inside(x, y, -TAIL_SIDE)) return false;
      if ((x - cx) * ux + (y - cy) * uy > halfL + ROUND_OUT + 1e-9) return false;
      // Clear to either side, and as far ahead, so that it may turn there either way.
      const [sx, sy] = [-dy * TAIL_SIDE, dx * TAIL_SIDE];
      const [ax, ay] = [x + dx * TAIL_SIDE, y + dy * TAIL_SIDE];
      if (this.standable && !(this.standable(x, y) && this.standable(x + sx, y + sy) && this.standable(x - sx, y - sy) && this.standable(ax, ay))) return false;
      if (this.blocked && (this.blocked(px, py, ax, ay) || this.blocked(x - sx, y - sy, x + sx, y + sy))) return false;
      for (let k = 0; k < kept.length && kept[k + 2] < at - 2 * TAIL_APART; k += 3) if (hypot(kept[k] - x, kept[k + 1] - y) < TAIL_APART) return false;
      return true;
    };
    // Whether at (x, y), going (dx, dy), the file has a wall beside it: the floor's edge, something
    // walkers keep clear of, or its own ropes, to either side.
    const walled = (x: number, y: number, dx: number, dy: number): boolean => {
      for (const side of [1, -1]) {
        const [wx, wy] = [x - dy * side * (TAIL_SIDE + TAIL_WALL), y + dx * side * (TAIL_SIDE + TAIL_WALL)];
        if (this.inside(wx, wy) || (this.standable && !this.standable(wx, wy)) || (this.blocked && this.blocked(x, y, wx, wy))) return true;
      }
      return false;
    };
    // How far straight on from (x, y) the file may go, in whole steps, up to `most`; along a wall
    // (`along`), to its last step beside one where it runs on past a gap longer than a door.
    const room = (x: number, y: number, dx: number, dy: number, at: number, most: number, along: boolean): number => {
      let [s, walledTo] = [0, 0];
      while (s + TAIL_STEP <= most + 1e-9 && fits(x + dx * s, y + dy * s, x + dx * (s + TAIL_STEP), y + dy * (s + TAIL_STEP), dx, dy, at + s + TAIL_STEP)) {
        s += TAIL_STEP;
        if (!along || walled(x + dx * s, y + dy * s, dx, dy)) walledTo = s;
        else if (s - walledTo > TAIL_GAP) break;
      }
      return walledTo;
    };
    let [x, y] = [tail[tail.length - 2], tail[tail.length - 1]];
    let [dx, dy] = [-ux, -uy];
    let at = cum[cum.length - 1];
    for (let legs = 0; legs < 400 && at < TAIL_LONGEST - TAIL_STEP; legs += 1) {
      const run = room(x, y, dx, dy, at, TAIL_LONGEST - at, legs > 0);
      if (run > 0) {
        keep(x, y, x + dx * run, y + dy * run, at);
        [x, y, at] = [x + dx * run, y + dy * run, at + run];
        tail.push(x, y);
        cum.push(at);
      }
      // As far as it goes: the turn with the most room on along a wall, for what the turn costs; the
      // right on a tie.
      let best: [number, number, number] | null = null;
      for (const [turn, cost] of TAIL_TURNS) {
        for (const side of [-1, 1]) {
          const [c, s] = [Math.cos(side * turn), Math.sin(side * turn)];
          const [tx, ty] = [dx * c - dy * s, dx * s + dy * c];
          const got = room(x, y, tx, ty, at, TAIL_LOOK, true);
          if (got >= TAIL_TURN_ROOM && (!best || got - cost > best[2])) best = [tx, ty, got - cost];
        }
      }
      if (!best) break;
      [dx, dy] = [best[0], best[1]];
    }
    this.tail = tail;
    this.tailCum.push(...cum);
    this.tailFacing = facingAlong(tail);
    const tn = tail.length;
    this.tailEndX = tail[tn - 2];
    this.tailEndY = tail[tn - 1];
    const endLen = hypot(this.tailEndX - tail[tn - 4], this.tailEndY - tail[tn - 3]) || 1;
    this.tailOutX = (this.tailEndX - tail[tn - 4]) / endLen;
    this.tailOutY = (this.tailEndY - tail[tn - 3]) / endLen;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const segs = new Float64Array(((tn - 2) / 2) * 9);
    for (let k = 2, o = 0; k < tn; k += 2, o += 9) {
      const x0 = tail[k - 2], y0 = tail[k - 1], x1 = tail[k], y1 = tail[k + 1];
      const dx = x1 - x0, dy = y1 - y0;
      const sx0 = Math.min(x0, x1), sy0 = Math.min(y0, y1), sx1 = Math.max(x0, x1), sy1 = Math.max(y0, y1);
      if (sx0 < minX) minX = sx0;
      if (sy0 < minY) minY = sy0;
      if (sx1 > maxX) maxX = sx1;
      if (sy1 > maxY) maxY = sy1;
      segs[o] = x0;
      segs[o + 1] = y0;
      segs[o + 2] = dx;
      segs[o + 3] = dy;
      segs[o + 4] = dx * dx + dy * dy || 1;
      segs[o + 5] = sx0 - CROWD_OFF_FILE;
      segs[o + 6] = sy0 - CROWD_OFF_FILE;
      segs[o + 7] = sx1 + CROWD_OFF_FILE;
      segs[o + 8] = sy1 + CROWD_OFF_FILE;
    }
    this.tailMinX = minX;
    this.tailMinY = minY;
    this.tailMaxX = maxX;
    this.tailMaxY = maxY;
    this.tailSegs = segs;
  }

  /**
   * The ropes that keep the line to its lanes, as polylines of x, y pairs: the two sides, one
   * between each pair of lanes, open at the end where the line turns, and the front and back,
   * open where the line leaves for the servers, where it is joined, and at the back of the first
   * lane, the way into a short line.
   */
  ropes(): number[][] {
    const { x, y, heading, length } = this.shape;
    const ux = Math.cos(heading);
    const uy = Math.sin(heading);
    const at = (along: number, across: number): [number, number] => [x + ux * along - uy * across, y + uy * along + ux * across];
    const lanes = this.lanes;
    const halfL = length / 2;
    const side = (lanes / 2) * LANE_WIDTH;
    const between = (i: number): number => (i + 1 - lanes / 2) * LANE_WIDTH;
    const out: number[][] = [
      [...at(halfL, -side), ...at(-halfL, -side)],
      [...at(halfL, side), ...at(-halfL, side)],
    ];
    for (let i = 0; i + 1 < lanes; i += 1) {
      // Lane i runs from the front to the back when i is even, so it joins the next at the back.
      if (i % 2 === 0) out.push([...at(halfL, between(i)), ...at(-halfL + LANE_WIDTH, between(i))]);
      else out.push([...at(halfL - LANE_WIDTH, between(i)), ...at(-halfL, between(i))]);
    }
    if (lanes >= 2) {
      // The last lane is joined at the back when there is an odd number of lanes, else at the front;
      // the first lane's back is left open, the way into a short line.
      const odd = lanes % 2 === 1;
      out.push([...at(halfL, between(0)), ...at(halfL, odd ? side : between(lanes - 2))]);
      if (odd) {
        if (lanes >= 3) out.push([...at(-halfL, between(0)), ...at(-halfL, between(lanes - 2))]);
      } else out.push([...at(-halfL, between(0)), ...at(-halfL, side)]);
    }
    return out;
  }

  /**
   * Across the back of the first lane, which the ropes leave open as the way into a short line:
   * shut to walkers passing by, as if roped, since nobody walks up a line's lanes to get somewhere
   * else (the first lane was a way through every line of two lanes or more). Those joining are
   * brought in by `approach`, not the walking grid. Empty for a line of one lane.
   */
  firstLaneBack(): number[] {
    if (this.lanes < 2) return [];
    const { x, y, heading, length } = this.shape;
    const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
    const side = (this.lanes / 2) * LANE_WIDTH;
    const [back, from, to] = [-length / 2, -side, (1 - this.lanes / 2) * LANE_WIDTH];
    return [x + ux * back - uy * from, y + uy * back + ux * from, x + ux * back - uy * to, y + uy * back + ux * to];
  }
}

/** The legs of the way out from a server, each as x, y to x, y: by the step aside, if it has one, and the points of its way out, to the exit; none for no way out. */
export function wayFromServer(s: Readonly<Server>): [number, number, number, number][] {
  if (Number.isNaN(s.exitX)) return [];
  const pts: [number, number][] = [[s.x, s.y]];
  if (!Number.isNaN(s.exitViaX)) pts.push([s.exitViaX, s.exitViaY]);
  for (const p of s.exitWay) pts.push([p.x, p.y]);
  pts.push([s.exitX, s.exitY]);
  return pts.slice(1).map(([bx, by], i) => [pts[i][0], pts[i][1], bx, by]);
}

/**
 * The legs of the way whoever is called to a server takes from the head of the line
 * (People.approachServer), each as x, y to x, y: a step out past the ropes, then by the server's
 * approach, if it has one, to it. A security lane's mouth, its approach, is come to from behind the
 * row of mouths, stepping back to it first from in front.
 */
export function wayToServer(queue: ServiceQueue, s: Readonly<Server>): [number, number, number, number][] {
  const head = { x: 0, y: 0, dx: 0, dy: 0 };
  const step = { x: 0, y: 0, dx: 0, dy: 0 };
  queue.spotAt(0, head);
  queue.headExit(step);
  const pts: [number, number][] = [[head.x, head.y], [step.x, step.y]];
  if (!Number.isNaN(s.approachX)) {
    const [dx, dy] = [s.x - s.approachX, s.y - s.approachY];
    const length2 = dx * dx + dy * dy;
    const ahead = length2 ? ((step.x - s.approachX) * dx + (step.y - s.approachY) * dy) / length2 : 0;
    if (ahead > 0.01) pts.push([step.x - ahead * dx, step.y - ahead * dy]);
    pts.push([s.approachX, s.approachY]);
  }
  if (!Number.isNaN(s.checkX)) pts.push([s.checkX, s.checkY]);
  pts.push([s.x, s.y]);
  return pts.slice(1).map(([bx, by], i) => [pts[i][0], pts[i][1], bx, by]);
}
