// The path a vehicle follows along its lane, across the links it lies on, and where on that path
// its body is.
//
// A lane's own line turns each corner at a point (RoadNet.corner, LaneRun), and nothing on wheels
// does. A vehicle's rear axle is put at the middle of the stretch of lane around it, which rounds
// every corner of the line into a curve no tighter than the vehicle can turn, and takes out of it
// whatever small steps the map leaves in a lane where one link ends and the next begins.
//
// The rear wheels of a vehicle do not steer: they roll the way the vehicle points. So the body
// points the way its rear axle is moving, along that curve, and its front goes wherever that puts
// it: round a bend the nose of a bus swings wide of the lane its rear wheels keep to, as a bus's
// does, rather than its rear cutting across the inside of the corner.
//
// A vehicle's place is counted in metres along its road's own line, and its lane's path is not
// that long: round the outside of a turn it is longer, round the inside shorter, and a lane well
// to one side of a road whose branch is mapped from its middle meets that branch's line some
// metres past the node. The vehicle is on its path as far along as it has driven; what the path
// gains or loses at a corner is made up evenly over `JOIN_REACH` either side of the node, so that
// it neither races up to a corner nor crawls away from one.

import { LANE_WIDTH, SHOULDER } from '../../shared/road-spec.ts';
import { CONFIG } from '../config.ts';
import { JOIN_REACH, RUNS_ON, type LaneRun, type LaneSum, type Link, type RoadNet } from './net.ts';

const DRIVING = CONFIG.driving;
const LONG_SIDE = Math.max(DRIVING.crossing.widths.bus, DRIVING.crossing.widths.truck) / 2;

/** The shortest a lane's line along a link is taken to be, metres, where its two corners would otherwise pass each other. */
const SHORTEST_RUN = 1;
/**
 * How far along a road, metres either side of a place on it, the lane's path there can depend on
 * what the road does: as far as a corner reaches, and as much again as the path can be ahead of
 * the road's own line or behind it.
 */
export const PATH_RANGE = JOIN_REACH + 12;

export interface PathPoint {
  x: number;
  y: number;
  z: number;
}

/** A lane's line along one link of a path. */
interface Part extends LaneRun {
  /** Where the link begins, in metres along the road from the start of the path's own link: before it, less than nothing. */
  start: number;
  /** What to add to metres along this link to have metres along the lane's path. */
  shift: number;
}

/** The lane's corner at the node between two links of a path, and how much longer the lane's path is through it than the road's own line. */
interface Corner {
  x: number;
  y: number;
  excess: number;
}

export class LanePath {
  private readonly net: RoadNet;
  /** The links the path lies along, the rearmost first. */
  private readonly parts: Part[] = [];
  private readonly corners: Corner[] = [];
  private count = 0;
  /** Which of the parts the path's own link is: the one both measures are counted from the start of. */
  private own = 0;
  private readonly sum: LaneSum = { x: 0, y: 0, z: 0, w: 0 };
  private readonly point: PathPoint = { x: 0, y: 0, z: 0 };
  /** Metres of the lane's path gone for each metre of road, where `along` was last asked. */
  private rate = 1;

  constructor(net: RoadNet) {
    this.net = net;
  }

  /** Start a path over. Then `add` its links from the rearmost on, and `close` it. */
  clear(): void {
    this.count = 0;
    this.own = 0;
  }

  /**
   * The next link of the path and the lane held on it, beginning `start` metres along the road
   * from the start of the path's own link: that link itself is the one added at 0.
   */
  add(link: Link, lane: number, start: number): void {
    const part = this.parts[this.count] ?? (this.parts[this.count] = { link, offset: 0, begin: 0, end: 0, inX: 0, inY: 0, outX: 0, outY: 0, reachIn: 1, reachOut: 1, start: 0, shift: 0 });
    part.link = link;
    part.offset = this.net.offset(link, lane);
    part.start = start;
    if (start === 0) this.own = this.count;
    this.count += 1;
  }

  /** The end of the last link added, in metres along the road from the start of the path's own link. */
  get end(): number {
    const part = this.parts[this.count - 1];
    return part.start + part.link.len;
  }

  /** Work out the lane's corners between the links added, and its line along each. */
  close(): void {
    const net = this.net;
    const parts = this.parts;
    const corners = this.corners;
    const n = this.count;
    const point = this.point;
    for (let i = 0; i + 1 < n; i += 1) {
      net.corner(parts[i].link, parts[i].offset, parts[i + 1].link, parts[i + 1].offset, corners[i] ?? (corners[i] = { x: 0, y: 0, excess: 0 }));
    }
    for (let i = 0; i < n; i += 1) {
      const part = parts[i];
      const link = part.link;
      const before = i > 0 ? corners[i - 1] : null;
      const after = i + 1 < n ? corners[i] : null;
      let begin = before ? net.lineParam(link, part.offset, false, before.x, before.y) : -Infinity;
      let end = after ? net.lineParam(link, part.offset, true, after.x, after.y) : Infinity;
      if (end - begin < SHORTEST_RUN) {
        // A link shorter than its lane's two corners are far from its ends: they meet in the middle.
        const middle = (begin + end) / 2;
        begin = middle - SHORTEST_RUN / 2;
        end = middle + SHORTEST_RUN / 2;
      }
      part.begin = begin;
      part.end = end;
      part.reachIn = Math.min(Math.max(1, JOIN_REACH - Math.max(0, begin)), end - begin);
      part.reachOut = Math.min(Math.max(1, JOIN_REACH - Math.max(0, link.len - end)), end - begin);
      part.inX = part.inY = part.outX = part.outY = 0;
      if (before) {
        net.linePoint(link, part.offset, begin, point);
        part.inX = before.x - point.x;
        part.inY = before.y - point.y;
      }
      if (after) {
        net.linePoint(link, part.offset, end, point);
        part.outX = after.x - point.x;
        part.outY = after.y - point.y;
      }
    }
    // Where several lanes open at once, a short first piece of the wider
    // road can ask for three lanes of sideways travel in just 13 m. Carry
    // its taper across a plain continuation. The same displacement on
    // either side of the cut makes one straight approach to the new lane.
    for (let i = 1; i + 1 < n; i += 1) {
      const a = parts[i], b = parts[i + 1];
      const length = a.end - a.begin;
      if (length >= JOIN_REACH || a.link.lanes < parts[i - 1].link.lanes + 2 ||
        a.link.lanes !== b.link.lanes || a.offset !== b.offset || a.link.prev.length !== 1 ||
        a.link.next.length !== 1 || b.link.prev.length !== 1 || Math.abs(a.link.next[0].turn) >= RUNS_ON ||
        a.reachIn !== length || a.reachOut !== length) continue;
      const left = Math.min(JOIN_REACH - length, b.reachIn);
      const carry = left / (length + left);
      a.outX += a.inX * carry;
      a.outY += a.inY * carry;
      b.inX += a.inX * carry;
      b.inY += a.inY * carry;
      b.reachIn = left;
    }
    // Along the path, each link's line carries on where the one before stopped.
    const own = this.own;
    parts[own].shift = 0;
    for (let i = own; i + 1 < n; i += 1) parts[i + 1].shift = parts[i].shift + parts[i].end - parts[i + 1].begin;
    for (let i = own - 1; i >= 0; i -= 1) parts[i].shift = parts[i + 1].shift - parts[i].end + parts[i + 1].begin;
    for (let i = 0; i + 1 < n; i += 1) corners[i].excess = parts[i + 1].shift - parts[i + 1].start - (parts[i].shift - parts[i].start);
  }

  /**
   * How far along the lane's path a place `at` metres along the road is, both from the start of
   * the path's own link. Away from any node the two are the same on that link; what the path
   * gains or loses at each corner comes evenly over `JOIN_REACH` either side of its node.
   */
  along(at: number): number {
    const parts = this.parts;
    let gained = 0;
    let rate = 1;
    for (let j = 0; j + 1 < this.count; j += 1) {
      const excess = this.corners[j].excess;
      const share = Math.max(0, Math.min(1, (at - parts[j + 1].start + JOIN_REACH) / (2 * JOIN_REACH)));
      // Corners ahead of the path's own link are still to come there, and those behind are past.
      gained += excess * (j >= this.own ? share : share - 1);
      if (share > 0 && share < 1) rate += excess / (2 * JOIN_REACH);
    }
    this.rate = rate;
    return at + gained;
  }

  /** The lane's own line `at` metres along its path. Before the first link and beyond the last it runs straight on. */
  at(at: number, out: PathPoint): void {
    const parts = this.parts;
    let i = 0;
    while (i + 1 < this.count && at >= parts[i].end + parts[i].shift) i += 1;
    this.net.lanePoint(parts[i], at - parts[i].shift, out);
  }

  /** The middle of the lane from `lo` to `hi` metres along its path. */
  middle(lo: number, hi: number, out: PathPoint): void {
    const parts = this.parts;
    const sum = this.sum;
    sum.x = sum.y = sum.z = sum.w = 0;
    for (let i = 0; i < this.count; i += 1) {
      const part = parts[i];
      const a = Math.max(lo, part.begin + part.shift);
      const b = Math.min(hi, part.end + part.shift);
      if (b > a) this.net.laneSum(part, a - part.shift, b - part.shift, sum);
    }
    out.x = sum.x / sum.w;
    out.y = sum.y / sum.w;
    out.z = sum.z / sum.w;
  }

  /**
   * Where a rear axle `at` metres along the road from the start of the path's own link is, the
   * lane smoothed over `half` metres either side of it, and how that place moves as the axle
   * goes on: `going` is how far it moves, east, north and up, for each metre the vehicle drives.
   * Less than a metre round a corner, since the curve is shorter than the corner it rounds.
   */
  rear(at: number, half: number, out: PathPoint, going: PathPoint): void {
    const along = this.along(at);
    this.middle(along - half, along + half, out);
    this.moving(along, half, going);
    if (half > DRIVING.turnRadius * Math.SQRT2 && this.count > 1) this.swing(at, half, going, out);
  }

  /** How a rear axle `at` metres along the road moves as it goes on: what `rear` gives as `going`, for whoever wants no more than that. */
  going(at: number, half: number, going: PathPoint): void {
    this.moving(this.along(at), half, going);
    if (half > DRIVING.turnRadius * Math.SQRT2 && this.count > 1) this.swing(at, half, going);
  }

  /** A long vehicle turning right between two kerb lanes can use some
   * of the adjacent lane on each leg. Carry the whole bend out along
   * the bisector so its radius is unchanged. Ease into that position
   * and back, adding the derivative to the heading and bend readings. */
  private swing(at: number, half: number, going: PathPoint, rear?: PathPoint): void {
    for (let i = 1; i < this.count; i += 1) {
      const a = this.parts[i - 1], b = this.parts[i];
      const d = at - b.start;
      if (Math.abs(d) >= JOIN_REACH || a.link.lanes < 2 || b.link.lanes < 2 ||
        a.offset !== this.net.offset(a.link, a.link.lanes - 1) || b.offset !== this.net.offset(b.link, b.link.lanes - 1)) continue;
      const n = a.link.mitre.length;
      const ax = a.link.mitre[n - 2], ay = a.link.mitre[n - 1], bx = b.link.mitre[0], by = b.link.mitre[1];
      const cross = ay * bx - ax * by, dot = ax * bx + ay * by;
      if (cross <= 0 || dot <= -0.87) continue;
      // At the middle of the turn the average of the outgoing half
      // of the lane puts the axle half * sin(turn) / 4 inside its line.
      // Add the side of the body projected onto the road's normal.
      const room = Math.min(LANE_WIDTH[a.link.cls] / 2 + SHOULDER[a.link.cls], LANE_WIDTH[b.link.cls] / 2 + SHOULDER[b.link.cls]);
      const need = half * cross / 4 + LONG_SIDE * Math.sqrt((1 + dot) / 2);
      if (need <= room) continue;
      // Do not start a swing that would crowd a vehicle centred in the
      // next lane. Where there is not enough room to complete it, stay
      // inside our own lane on approach. The sharp inside corner then
      // still needs a kerb return, just as on single-lane streets.
      const margin = Math.min(LANE_WIDTH[a.link.cls], LANE_WIDTH[b.link.cls]) / 2 - LONG_SIDE;
      const want = need - room;
      const amount = (want <= 2 * margin ? want : margin) / (1 + dot);
      const x = (ax + bx) * amount, y = (ay + by) * amount;
      const t = Math.max(0, (Math.abs(d) - half) / (JOIN_REACH - half));
      const rate = 6 * t * (1 - t) * Math.sign(d) / (JOIN_REACH - half);
      if (rear) {
        const weight = 1 - t * t * (3 - 2 * t);
        rear.x -= x * weight;
        rear.y -= y * weight;
      }
      going.x += x * rate;
      going.y += y * rate;
    }
  }

  /** How the middle of the stretch `half` either side of `along`, which `along` has just given, moves for each metre the vehicle drives. */
  private moving(along: number, half: number, going: PathPoint): void {
    const rate = this.rate / (2 * half);
    // The middle of a stretch moves as its far end gains what its near end loses.
    const behind = this.point;
    this.at(along - half, behind);
    this.at(along + half, going);
    going.x = (going.x - behind.x) * rate;
    going.y = (going.y - behind.y) * rate;
    going.z = (going.z - behind.z) * rate;
  }
}

/**
 * How far behind its front bumper a vehicle's front or rear axle is. The front one is a fifth of
 * its length back; the rear one as far from the other end, but no further behind the front than
 * `longestWheelbase`.
 */
export function axleBack(length: number, front: boolean): number {
  const first = length * DRIVING.frontAxle;
  return front ? first : first + Math.min(length * (DRIVING.rearAxle - DRIVING.frontAxle), DRIVING.longestWheelbase);
}

/**
 * Half the stretch of lane the rear axle of a vehicle is put at the middle of. The middle of a
 * stretch `2 h` long rounds a right-angled corner into a curve `h / sqrt(2)` in radius at its
 * tightest, so this is the tightest turn the vehicle makes, times the root of two: a car's
 * `turnRadius`, or the vehicle's own wheelbase if that is more.
 */
export function turnHalfSpan(length: number): number {
  return Math.max(DRIVING.turnRadius, axleBack(length, false) - axleBack(length, true)) * Math.SQRT2;
}
