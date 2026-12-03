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

import { CONFIG } from '../config.ts';
import { JOIN_REACH, type LaneRun, type LaneSum, type Link, type RoadNet } from './net.ts';

const DRIVING = CONFIG.driving;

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
  }

  /** How a rear axle `at` metres along the road moves as it goes on: what `rear` gives as `going`, for whoever wants no more than that. */
  going(at: number, half: number, going: PathPoint): void {
    this.moving(this.along(at), half, going);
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
