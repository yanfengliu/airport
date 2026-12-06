// A place where people wait in line to be served: check-in desks, security lanes, passport
// booths, a gate. The line snakes back and forth between ropes inside a rectangle; the servers
// stand at its head. Who is in the line and who is called when are the library's
// (src/sim/behaviour/lines/line.ts); where each of them stands follows from how much line is ahead
// of them, and is held here.

import { ServiceLine, counter, type Counter } from '../behaviour/lines/line.ts';
import { CONFIG } from '../config.ts';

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
}

/** Where a server stands, and the ways to it and out from it that it has: what a line is laid out with. */
export type ServerAt = { x: number; y: number } & Partial<Pick<Server, 'exitX' | 'exitY' | 'exitViaX' | 'exitViaY' | 'approachX' | 'approachY'>>;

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
/**
 * Where the crowd past the ropes may stand only on some of the floor: each of its people stands in
 * a whole place of its spiral, one in each, the spiral's places this much of a person apart so that
 * no two share one; and so many places are looked through for the next it may stand in.
 */
const CROWD_LOOSER = 0.75;
const CROWD_TRIES = 3000;
/** How far from its middle the `k`th place of the crowd past the ropes stands, metres: its spiral fills a half circle. */
const spiralRadius = (k: number): number => 0.95 * Math.sqrt(k + 0.5);
/** Where someone in the crowd past the ropes may stand instead of on their own way out: metres further out, and radians round, nearest first. */
const CROWD_BENDS: readonly (readonly [number, number])[] = [0, 1, 2, 4, 6].flatMap((dr) => [0, 0.15, -0.15, 0.3, -0.3, 0.5, -0.5, 0.8, -0.8, 1.2, -1.2].map((da) => [dr, da] as const));
/** Metres in from the ropes' front or back that a walk along the line turns from one lane into the next: half the gap the ropes between lanes leave. */
export const TURN_IN = LANE_WIDTH / 2;
/** Metres beyond the ropes' front that someone called out of the line steps before heading for their server. */
const HEAD_OUT = 0.8;
/** Metres out from the ropes that someone walks round them to the way in, and stands at it before stepping in. */
const ROUND_OUT = 0.6;
/**
 * Metres a place may lie past the end of the ropes and still be the line's last, not the crowd's:
 * what a sum of the room each person takes may be out by. Where they stand and the way they walk
 * there both ask `pastRopes`; when one put a place a hair past the end in the crowd and the other
 * kept it on the line, its holder stepped back and forth across the back rope between the two.
 */
const PAST_ROPES = 0.01;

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
  readonly capacity: number;
  /** The order each person in the line joined it in: their way out from the middle of the crowd past the ropes. */
  private readonly tickets = new Map<number, number>();
  private nextTicket = 0;
  /** For a ticket whose own way out runs off the floor, how much further out and how far round it stands instead. */
  private readonly crowdBend = new Map<number, [number, number]>();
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
   * Where the crowd past the ropes may stand, or null for anywhere: a matter of the floor alone,
   * the same for the same place whenever it is asked, as `crowdSpot` counts on.
   */
  private readonly standable: ((x: number, y: number) => boolean) | null;
  /**
   * For a ticket in the crowd past the ropes, with how much line ahead its place was last worked
   * out and where that was. Everyone's place is asked for at every step, and while the line stands
   * still it is the same place: the floor is asked again only once there is less line ahead.
   * `found` false: none of the ticket's own ways out is on the floor, and the places the crowd
   * shares serve instead (in one hour of an afternoon that was one asking in sixty, and half of
   * all that was asked of the floor, each trying every bend again).
   */
  private readonly crowdSpot = new Map<number, { d: number; found: boolean; x: number; y: number }>();
  /** The whole places of the crowd's spiral it may stand in, in the order it fills them: found as far as needed. */
  private readonly crowd: number[] = [];
  /** Whether the crowd has every place near enough that it may stand in. */
  private crowdFull = false;
  /** Metres from the head of the line out through the ropes' front (`headExit`). */
  private readonly headStep: number;

  constructor(shape: QueueShape, servers: readonly ServerAt[], standable: ((x: number, y: number) => boolean) | null = null) {
    super(
      servers.map((s) => ({ ...counter(), x: s.x, y: s.y, exitX: s.exitX ?? NaN, exitY: s.exitY ?? NaN, exitViaX: s.exitViaX ?? NaN, exitViaY: s.exitViaY ?? NaN, approachX: s.approachX ?? NaN, approachY: s.approachY ?? NaN })),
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
    if (n) this.cum.push(this.cum[this.cum.length - 1] + Math.hypot(x - this.path[n - 2], y - this.path[n - 1]));
    this.path.push(x, y);
  }

  override join(person: number, now: number): void {
    this.tickets.set(person, this.nextTicket++);
    super.join(person, now);
  }

  /** Someone called, given up or called away: their way out of the crowd, and where it was found, go with them. */
  protected override forget(person: number): void {
    this.crowdBend.delete(this.tickets.get(person) ?? -1);
    this.crowdSpot.delete(this.tickets.get(person) ?? -1);
    this.tickets.delete(person);
  }

  /** Metres of line between the ropes. */
  get roped(): number {
    return this.cum[this.cum.length - 1];
  }

  /** Whether a place `d` metres from the head is past the end of the ropes, in the crowd beyond them. */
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

  /** How far along the line from its head the point of its path nearest (x, y) is, metres. */
  along(x: number, y: number): number {
    const { path, cum } = this;
    let best = Infinity;
    let at = 0;
    for (let i = 1; i < cum.length; i += 1) {
      const x0 = path[(i - 1) * 2];
      const y0 = path[(i - 1) * 2 + 1];
      const dx = path[i * 2] - x0;
      const dy = path[i * 2 + 1] - y0;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / len2));
      const d = Math.hypot(x0 + dx * t - x, y0 + dy * t - y);
      if (d < best) {
        best = d;
        at = cum[i - 1] + t * Math.sqrt(len2);
      }
    }
    return at;
  }

  /** Point `i` of the line's path: a lane's end, where the line turns into the next lane, in the gap the ropes leave. */
  private turnPoint(i: number, out: LineSpot): void {
    out.x = this.path[i * 2];
    out.y = this.path[i * 2 + 1];
  }

  /**
   * Where someone between the line's ropes at (x, y), on the way to the place `to` metres along
   * it, steps next so as to keep between them: round each turn of the lanes between here and there,
   * through the middle of its gap; to a place in the crowd past the ropes, along the line to its
   * entrance and out. False when the way straight there is clear, in the same lane, or when they
   * are outside the ropes.
   */
  waypoint(x: number, y: number, to: number, out: LineSpot): boolean {
    const last = this.cum.length - 1;
    // From outside the ropes, `approach` says.
    if (!this.inside(x, y, -0.3)) return false;
    // Going to the crowd past the ropes from between them: along the line to its entrance first.
    const crowd = this.pastRopes(to);
    if (crowd) to = this.cum[last];
    const from = this.along(x, y);
    const down = to < from;
    // The turns between here and there, nearest first; any one already reached is passed.
    let pick = -1;
    for (let i = 1; i < last; i += 1) {
      const c = this.cum[i];
      if (down ? !(c < from + 0.05 && c > to + 0.05) : !(c > from - 0.05 && c < to - 0.05)) continue;
      if (pick >= 0 && (down ? c < this.cum[pick] : c > this.cum[pick])) continue;
      this.turnPoint(i, out);
      if (Math.hypot(out.x - x, out.y - y) < 0.3) continue;
      pick = i;
    }
    if (pick >= 0) {
      this.turnPoint(pick, out);
      return true;
    }
    if (!crowd) return false;
    // In the last lane on the way to the crowd: to the entrance, then out past the ropes' end the
    // way the lane runs.
    const n = this.path.length;
    const [ex, ey] = [this.path[n - 2], this.path[n - 1]];
    const [lx, ly] = [ex - this.path[n - 4], ey - this.path[n - 3]];
    const length = Math.hypot(lx, ly) || 1;
    const [ux, uy] = [lx / length, ly / length];
    // Short of the entrance, to it; level with it or past it, on out.
    if ((x - ex) * ux + (y - ey) * uy < -0.3 && Math.hypot(ex - x, ey - y) > 0.3) {
      out.x = ex;
      out.y = ey;
      return true;
    }
    out.x = ex + ux * (TURN_IN + ROUND_OUT);
    out.y = ey + uy * (TURN_IN + ROUND_OUT);
    return true;
  }

  /**
   * Where someone outside the ropes on the way to the place `to` metres along the line steps next:
   * round the outside of the ropes, keeping clear of them, to the way in, and in. The way in is the
   * entrance, but when their place is in the first lane, the back of the first lane, which is left
   * open as a real line's belt is unhooked there to let people into a short line without walking
   * its empty lanes. Someone going to a place in the crowd past the ropes (`spotX`, `spotY`) goes
   * round them to it. False when they are inside the ropes (`waypoint` then) or when the way
   * straight to their place in the crowd is clear.
   */
  approach(x: number, y: number, to: number, spotX: number, spotY: number, out: LineSpot): boolean {
    if (this.inside(x, y, -0.3)) return false;
    const crowd = this.pastRopes(to);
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
    // Where they make for outside the ropes: their place in the crowd past them, or the way in.
    const [da, db] = crowd ? local(spotX, spotY) : [ia > 0 ? A : -A, ib];
    const [pa, pb] = local(x, y);
    if (!crowd && Math.hypot(pa - da, pb - db) < 0.35) {
      world(ia, ib);
      return true;
    }
    // Round the outside: straight there where nothing of the ropes is in the way, else by the corner
    // of the walk round them that makes the way shortest.
    const clear = (a0: number, b0: number, a1: number, b1: number): boolean => {
      // Whether the segment keeps out of the ropes' rectangle, with a margin (Liang and Barsky).
      const [ra, rb] = [halfL + 0.3, halfW + 0.3];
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
    };
    if (clear(pa, pb, da, db)) {
      // Nothing in the way: straight there, which for a place in the crowd is theirs to walk to.
      if (crowd) return false;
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
      if (Math.hypot(ka - pa, kb - pb) < 0.05 || !clear(pa, pb, ka, kb)) continue;
      // A way to the corner through what stands round the line counts as much longer: the other
      // way round, if clear, rather than through the trays along the front of a checkpoint's lanes.
      const through = this.blocked?.(x, y, cx + ux * ka - uy * kb, cy + uy * ka + ux * kb) ? CONFIG.lines.blockedLeg : 0;
      const way = Math.hypot(ka - pa, kb - pb) + round(along(ka, kb), door) + through;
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
   * line runs there. Given who they are, a place in the crowd past the ropes keeps their own way
   * out from its middle, and only comes nearer as the line moves: a crowd drifts forward, its
   * people each stepping up when there is room, never crossing it to the next place of an order.
   */
  spotAt(d: number, out: LineSpot, person = -1): void {
    const ticket = person >= 0 ? this.tickets.get(person) : undefined;
    if (ticket !== undefined && this.pastRopes(d)) {
      let kept = this.crowdSpot.get(ticket);
      if (kept === undefined) this.crowdSpot.set(ticket, (kept = { d: NaN, found: false, x: 0, y: 0 }));
      if (kept.d !== d) {
        kept.d = d;
        kept.found = false;
        const r = spiralRadius((d - this.cum[this.cum.length - 1]) / SPACING / CROWD_LOOSER);
        // Their own way out, or, where the floor is not there, the nearest way round from it that
        // is, or a little further out; what served before is tried first.
        const bends = this.crowdBend.get(ticket);
        for (const [dr, da] of bends ? [bends, ...CROWD_BENDS] : CROWD_BENDS) {
          const [x, y] = this.crowdOn(r + dr, ticket, da);
          if (this.standable && !this.standable(x, y)) continue;
          if (dr || da || bends) this.crowdBend.set(ticket, [dr, da]);
          [kept.found, kept.x, kept.y] = [true, x, y];
          break;
        }
      }
      if (kept.found) {
        out.dx = this.ux;
        out.dy = this.uy;
        [out.x, out.y] = [kept.x, kept.y];
        return;
      }
    }
    const total = this.cum[this.cum.length - 1];
    if (!this.pastRopes(d)) {
      let i = 1;
      while (i < this.cum.length - 1 && this.cum[i] < d) i += 1;
      const x0 = this.path[(i - 1) * 2];
      const y0 = this.path[(i - 1) * 2 + 1];
      const x1 = this.path[i * 2];
      const y1 = this.path[i * 2 + 1];
      const span = this.cum[i] - this.cum[i - 1] || 1;
      const t = Math.max(0, Math.min(1, (d - this.cum[i - 1]) / span));
      out.x = x0 + (x1 - x0) * t;
      out.y = y0 + (y1 - y0) * t;
      // The path runs from the head back to the tail; the line faces the other way.
      const len = Math.hypot(x1 - x0, y1 - y0) || 1;
      out.dx = (x0 - x1) / len;
      out.dy = (y0 - y1) / len;
      return;
    }
    // Past the end of the ropes the line is a loose crowd, behind the back of the rectangle where
    // the ropes begin, filling a half circle outwards from its middle as people bunch up there;
    // where the floor is limited, in the places of it the floor has.
    const k = (d - total) / SPACING;
    out.dx = this.ux;
    out.dy = this.uy;
    [out.x, out.y] = this.crowdAt(this.standable ? this.crowdPlace(Math.floor(k / CROWD_LOOSER)) : k);
  }

  /** The `k`th place of the crowd past the ropes, as its half circle fills, the floor aside. */
  private crowdAt(k: number): [number, number] {
    return this.crowdOn(spiralRadius(k), k);
  }

  /** In the crowd past the ropes, `r` metres from its middle the way its spiral's `k`th place lies, turned `turn` radians, within the half circle. */
  private crowdOn(r: number, k: number, turn = 0): [number, number] {
    const { ux, uy } = this;
    const n = this.path.length;
    const ex = this.path[n - 2];
    const ey = this.path[n - 1];
    // The entrance's place across the rectangle; the crowd stands behind the back edge there.
    const across = (ex - this.shape.x) * -uy + (ey - this.shape.y) * ux;
    const a = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, ((k * 2.39996323) % Math.PI) - Math.PI / 2 + turn));
    const back = this.shape.length / 2 + 0.9 + r * Math.cos(a);
    const side = across + r * Math.sin(a);
    return [this.shape.x - ux * back - uy * side, this.shape.y - uy * back + ux * side];
  }

  /**
   * The `i`th whole place of the crowd's spiral that it may stand in; with no more near enough, one
   * of those it has again, and with none at all, the next place of any.
   */
  private crowdPlace(i: number): number {
    while (this.crowd.length <= i && !this.crowdFull) {
      const after = this.crowd.length ? this.crowd[this.crowd.length - 1] + 1 : 0;
      let j = after;
      while (j < after + CROWD_TRIES && !this.standable!(...this.crowdAt(j))) j += 1;
      if (j < after + CROWD_TRIES) this.crowd.push(j);
      else if (this.crowd.length) this.crowdFull = true;
      else this.crowd.push(after);
    }
    return this.crowd[i % this.crowd.length];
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

/** The legs of the way out from a server, each as x, y to x, y: by the step aside, if it has one, to the exit; none for no way out. */
export function wayFromServer(s: Readonly<Server>): [number, number, number, number][] {
  if (Number.isNaN(s.exitX)) return [];
  if (Number.isNaN(s.exitViaX)) return [[s.x, s.y, s.exitX, s.exitY]];
  return [[s.x, s.y, s.exitViaX, s.exitViaY], [s.exitViaX, s.exitViaY, s.exitX, s.exitY]];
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
  pts.push([s.x, s.y]);
  return pts.slice(1).map(([bx, by], i) => [pts[i][0], pts[i][1], bx, by]);
}
