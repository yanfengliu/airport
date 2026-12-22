// How tight the bends of a road are, as a driver reads them: what the traffic slows for.
//
// A vehicle is drawn with its rear axle on its lane's path (lane-path.ts), which rounds every
// corner of the lane's line into a curve. How fast that path turns under a vehicle driving along
// it is what pushes across the vehicle, and what a driver slows for: round a corner between two
// streets it is the tightest turn the vehicle makes.
//
// A bend of the real road is mapped as corners some metres apart, and the path turns at each of
// them and runs straight between. A driver does not slow for each: it reads the bend, and steers
// round it. So the turning is taken over as long a stretch about each place as a smooth curve
// through it keeps within `room` of the path (`CONFIG.driving.bend`). That gives the bend's own
// radius where the map cuts it into short pieces, nothing at all for a kink of a few degrees in a
// freeway's line, and the vehicle's own tightest turn at a street corner, where no wider curve
// stays on the road.
//
// The radius is kept for each metre of a link, and with it what a driver there is slowing for:
// the turn at that place or one ahead, which counts as wider by `SLOPE` metres for each metre it
// is away, since that is the room there is to brake in (`RoadTraffic.cornering`). A table is of a
// link for those who came to it by the same links and go on from it by the same ones, as far
// either way as the bends on it can depend on them; it is made when the first of them comes.

import { angleDiff } from '../../shared/geo.ts';
import { CONFIG } from '../config.ts';
import { entryLane, lanesFor, wideRight, type Lanes } from './lane-choice.ts';
import { LanePath, type PathPoint } from './lane-path.ts';
import { JUNCTION_LENGTH, type Link, type RoadNet } from './net.ts';

const DRIVING = CONFIG.driving;
/** A representative length for choosing a lane on the long wheelbase's path. */
const LONG_LENGTH = DRIVING.longestWheelbase / (DRIVING.rearAxle - DRIVING.frontAxle);
const BEND = DRIVING.bend;

/** How far apart, metres, the places are that a table has a radius for. */
export const BEND_STEP = 1;
/** How far before the start of its link a table begins, metres: no vehicle's rear axle is further behind its front bumper than this. */
export const BEND_BEHIND = 10;
/** And how far past the link's end it goes on: a vehicle is asked about where a step will have taken it, which at a freeway's speed is 16 m on. */
const AFTER = 18;
/** No bend wider than this, metres, slows anyone on any road: a radius is never given as more. */
export const WIDEST = 2000;
/**
 * A bend ahead counts as this many metres wider for each metre it is away. A driver doing `v`
 * brakes at `b` to be doing `u` in `d` metres if `v² = u² + 2 b d`; the speed for a radius `r` is
 * the root of `sideways` times `r`, and `b` is `brake` times `sideways`: so `r` grows by twice
 * `brake` for each metre.
 */
export const SLOPE = 2 * BEND.brake;
/** How far before a link and after it, metres, the links a driver comes by and goes on by are part of what its bends are read from. */
const BACK = 25;
const AHEAD = 25;
/** The most places either side of one that are read as one bend with it. */
const WINDOW = 20;
/** The path is looked at this many places beyond those a table is of, either end: every stretch a place of the table can be part of, whole. */
const MARGIN = 2 * WINDOW + 1;

/**
 * What is known of a link's bends for those who came by some links and go on by others: one step
 * along that list of links, from which the next are reached.
 */
export class Known {
  private more: Map<number, Known> | null = null;
  /** The radius at each place of the link, and the least of them as a driver at the link's start has it: each as much wider as it is further on. */
  radius: Float32Array | null = null;
  first = WIDEST;
  /** The radius of the bend that `first` is of, at the place it is. */
  firstOf = WIDEST;
  /** The radius a driver at each place is slowing for, with the bends beyond the link counted in. */
  table: Float32Array | null = null;

  /** On by one link more: -1 for none. */
  by(id: number): Known {
    const more = this.more ?? (this.more = new Map());
    let next = more.get(id);
    if (!next) more.set(id, (next = new Known()));
    return next;
  }
}

const LANES: Lanes = { lo: 0, hi: 0, again: Infinity };

export class Bends {
  private readonly net: RoadNet;
  private readonly path: LanePath;
  /** For the shortest vehicles and for the longest, for each link: what is known of it. */
  private readonly known: (Known | undefined)[][] = [[], []];
  /** For each link, how far beyond its end, metres, a bend can slow someone who is on it. */
  private readonly sight: Float64Array;
  private readonly going: PathPoint = { x: 0, y: 0, z: 0 };

  constructor(net: RoadNet) {
    this.net = net;
    this.path = new LanePath(net);
    // As far as the widest bend that slows the vehicle that takes bends slowest from the link's
    // limit is worth in metres to brake in. Someone still slowing from the limit of a faster road
    // before brakes harder for the limit than for any bend (`RoadTraffic.follow`), and is seen
    // to slow in time without looking further: the map's morning is the same either way.
    const least = Math.min(...Object.values(BEND.sideways));
    this.sight = Float64Array.from(net.links, (link) => Math.max(AHEAD, (link.speed * link.speed) / (least * SLOPE)));
  }

  /**
   * For a vehicle that has just come onto `link`: the radius, metres, of the bend its driver is
   * slowing for at each place its rear axle can be, one for each `BEND_STEP` from `BEND_BEHIND`
   * before the start of the link to a little past its end. `trail` is the links it came along,
   * the last first, and its way on is `route[at]` and the links after. `long` is for a vehicle
   * whose path is smoothed over the longer of the two spans (`spanOf`).
   */
  tableFor(long: boolean, link: Link, trail: readonly number[], route: readonly number[], at: number): Float32Array {
    const links = this.net.links;
    const roots = this.known[long ? 1 : 0];
    let known = roots[link.id] ?? (roots[link.id] = new Known());
    for (let i = 0, covered = 0; covered < BACK; i += 1) {
      const id = i < trail.length ? trail[i] : -1;
      known = known.by(id);
      if (id < 0) break;
      covered += links[id].len;
    }
    const sight = this.sight[link.id];
    for (let k = at, covered = 0; covered < sight; k += 1) {
      const id = k < route.length ? route[k] : -1;
      known = known.by(id);
      if (id < 0) break;
      covered += links[id].len;
    }
    return known.table ?? (known.table = this.read(long, link, trail, route, at));
  }

  /** The table `tableFor` gives, worked out. */
  private read(long: boolean, link: Link, trail: readonly number[], route: readonly number[], at: number): Float32Array {
    const links = this.net.links;
    // The way through the link: the links before it, itself, and those after as far as it has sight.
    const way: number[] = [];
    for (let i = 0, covered = 0; covered < BACK && i < trail.length; i += 1) {
      way.unshift(trail[i]);
      covered += links[trail[i]].len;
    }
    const own = way.length;
    way.push(link.id);
    const sight = this.sight[link.id];
    for (let k = at, covered = 0; covered < sight && k < route.length; k += 1) {
      way.push(route[k]);
      covered += links[route[k]].len;
    }
    const radius = this.radiusOf(long, way, own).radius!;
    // The bends beyond the link's end, each as much wider as it is further on: the one that counts
    // for least from the link's end, and how tight that one is where it is.
    let beyond = WIDEST;
    let tight = WIDEST;
    let gone = 0;
    for (let j = own + 1; j < way.length && SLOPE * gone < beyond; j += 1) {
      const next = this.radiusOf(long, way, j);
      if (next.first + SLOPE * gone < beyond) {
        beyond = next.first + SLOPE * gone;
        tight = next.firstOf;
      }
      gone += links[way[j]].len;
    }
    // A place past the link's end is that much nearer the bend beyond, which is no tighter for
    // being come to: without that a driver braking for a bend some links on let up for a step
    // each time one of them ended, and braked the harder for it on the next.
    const table = new Float32Array(radius.length);
    let ahead = Infinity;
    for (let i = radius.length - 1; i >= 0; i -= 1) {
      const toEnd = link.len - (i * BEND_STEP - BEND_BEHIND);
      ahead = Math.min(radius[i], ahead + SLOPE * BEND_STEP, Math.max(tight, beyond + SLOPE * toEnd));
      table[i] = ahead;
    }
    return table;
  }

  /**
   * What is known of the bends of the link `way[at]` itself, for those who drive `way`: by as
   * many of the links before it and after it as its bends can depend on.
   */
  private radiusOf(long: boolean, way: readonly number[], at: number): Known {
    const links = this.net.links;
    const roots = this.known[long ? 1 : 0];
    let known = roots[way[at]] ?? (roots[way[at]] = new Known());
    let from = at;
    for (let covered = 0; covered < BACK; ) {
      const id = from > 0 ? way[from - 1] : -1;
      known = known.by(id);
      if (id < 0) break;
      from -= 1;
      covered += links[id].len;
    }
    let to = at;
    for (let covered = 0; covered < AHEAD; ) {
      const id = to + 1 < way.length ? way[to + 1] : -1;
      known = known.by(id);
      if (id < 0) break;
      to += 1;
      covered += links[id].len;
    }
    if (!known.radius) this.measure(known, long, way.slice(from, to + 1), at - from);
    return known;
  }

  /**
   * Read the bends of the link `on[own]` for those who drive `on`, from the path such a vehicle is
   * drawn along (`Known.radius`). It comes onto the link in the lane the road before leads it
   * into, and leaves it by the nearest lane to that from which its way on can be followed, as
   * though there were no curbs: what is read is kept for the way, whenever it is first driven. Where
   * those are two lanes it changes from the one to the other somewhere along the link, which is
   * no bend: the first half of the link is read in the one and the second in the other. Not on a
   * link too short for that, the inside of a junction, which it crosses as its lane lies.
   */
  private measure(known: Known, long: boolean, on: readonly number[], own: number): void {
    const net = this.net;
    const link = net.links[on[own]];
    const length = long ? LONG_LENGTH : 0;
    lanesFor(net, link, link.len, on, own + 1, -1, LANES, length, false);
    const before = own > 0 ? net.connection(on[own - 1], on[own]) : undefined;
    const came = before ? net.landingLane(before, wideRight(before, length) ? before.hi : (before.lo + before.hi) >> 1) : (LANES.lo + LANES.hi) >> 1;
    const leaves = Math.max(LANES.lo, Math.min(LANES.hi, came));
    const count = Math.ceil(link.len / BEND_STEP) + Math.round((BEND_BEHIND + AFTER) / BEND_STEP) + 1;
    const radius = new Float32Array(count).fill(WIDEST);
    if (came === leaves || link.len < JUNCTION_LENGTH) this.readAlong(radius, 0, count, long, on, own, came);
    else {
      const half = Math.round((BEND_BEHIND + link.len / 2) / BEND_STEP);
      this.readAlong(radius, 0, half, long, on.slice(0, own + 1), own, came);
      this.readAlong(radius, half, count, long, on.slice(own), 0, leaves);
    }
    let first = WIDEST;
    let firstOf = WIDEST;
    for (let i = Math.round(BEND_BEHIND / BEND_STEP); i < count; i += 1) {
      const from = radius[i] + SLOPE * (i * BEND_STEP - BEND_BEHIND);
      if (from >= first) continue;
      first = from;
      firstOf = radius[i];
    }
    known.radius = radius;
    known.first = first;
    known.firstOf = firstOf;
  }

  /**
   * Into `radius`, for the places `from` up to `to` of the link `on[own]`: how tight a turn each
   * asks of a vehicle that drives `on` and holds `lane` on that link, by the path it is drawn
   * along. After the link it holds the lane its own leads into, and before it one that leads to
   * its own.
   */
  private readAlong(radius: Float32Array, from: number, to: number, long: boolean, on: readonly number[], own: number, lane: number): void {
    const net = this.net;
    const links = net.links;
    const half = spanOf(long);
    const length = long ? LONG_LENGTH : 0;
    const lanes: number[] = [];
    lanes[own] = lane;
    for (let k = own + 1; k < on.length; k += 1) {
      const c = net.connection(on[k - 1], on[k]);
      lanes[k] = c ? entryLane(net, c, lanes[k - 1], on, k + 1, -1, length, false) : 0;
    }
    for (let k = own - 1; k >= 0; k -= 1) {
      const c = net.connection(on[k], on[k + 1]);
      lanes[k] = !c ? 0 : wideRight(c, length) ? c.lo : Math.max(c.lo, Math.min(c.hi, c.lo + lanes[k + 1] - c.base));
    }
    const path = this.path;
    path.clear();
    let start = 0;
    for (let k = 0; k < own; k += 1) start -= links[on[k]].len;
    for (let k = 0; k < on.length; k += 1) {
      if (k === own) start = 0;
      path.add(links[on[k]], lanes[k], start);
      start += links[on[k]].len;
    }
    path.close();

    // About each place a metre of the road: how far the path turns in it, to the left, and how
    // long the path is there. Round a corner the path is the shorter of the two, since it cuts
    // across. `MARGIN` places more either end, counted from the first of them.
    const count = to - from;
    const n = count + 2 * MARGIN;
    const turned = new Float64Array(n + 1);
    const either = new Float64Array(n + 1);
    const drawn = new Float64Array(n + 1);
    const going = this.going;
    let was = 0;
    let pace = 0;
    for (let k = 0; k <= n; k += 1) {
      path.going((from + k - MARGIN - 0.5) * BEND_STEP - BEND_BEHIND, half, going);
      const now = Math.hypot(going.x, going.y);
      // A line that doubles back on itself within the stretch leaves its middle standing still.
      const heading = now > 1e-3 ? Math.atan2(going.y, going.x) : was;
      if (k > 0) {
        const turn = angleDiff(heading, was);
        turned[k] = turned[k - 1] + turn;
        either[k] = either[k - 1] + Math.abs(turn);
        drawn[k] = drawn[k - 1] + ((now + pace) / 2) * BEND_STEP;
      }
      was = heading;
      pace = now;
    }

    // The turn a driver makes about each place: the path's own turning over the longest stretch
    // about the place that a smooth curve can be laid through within `room` of the path. An even
    // curve as long as a stretch `w` that turns `a` in all bows `w a / 8` from its chord, which
    // is how far it can be from a path that makes the same turn all at one place. Every place of
    // such a stretch is in that bend, and a driver there slows for the tightest it is in.
    for (let c = MARGIN - WINDOW; c < MARGIN + count + WINDOW; c += 1) {
      let m = 0;
      while (m < WINDOW && (drawn[c + m + 2] - drawn[c - m - 1]) * (either[c + m + 2] - either[c - m - 1]) <= 8 * BEND.room) m += 1;
      // A vehicle doing `v` along the road covers the stretch, `road` metres of it, in `road / v`
      // seconds, turning `turn` and going `along` metres: what pushes across it is how fast it
      // turns times how fast it goes, `v² turn along / road²`, as round a bend of this radius.
      const road = (2 * m + 1) * BEND_STEP;
      const turn = Math.abs(turned[c + m + 1] - turned[c - m]);
      const along = drawn[c + m + 1] - drawn[c - m];
      if (turn * along * WIDEST <= road * road) continue;
      const r = (road * road) / (turn * along);
      const last = Math.min(to - 1, from + c + m - MARGIN);
      for (let i = Math.max(from, from + c - m - MARGIN); i <= last; i += 1) if (r < radius[i]) radius[i] = r;
    }
  }
}

/**
 * Half the stretch of lane a vehicle's path is smoothed over, for the tables of bends: the least
 * any vehicle's is, or for a `long` one the most (`turnHalfSpan`). A bus and a lorry are long; a
 * shuttle's is within a twentieth of a car's, and reads the road as a car does.
 */
export function spanOf(long: boolean): number {
  return (long ? DRIVING.longestWheelbase : DRIVING.turnRadius) * Math.SQRT2;
}

/** Whether a vehicle whose path is smoothed over `half` metres either side is one of the long ones. */
export function longSpan(half: number): boolean {
  return half > (spanOf(false) + spanOf(true)) / 2;
}
