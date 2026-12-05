// Where a road vehicle is on the ground, and which way it points.
//
// The traffic keeps each vehicle as a place along a road: its link, its lane, and how far along
// the link its front bumper is. Nothing in the simulation needs more. Where that is on the ground
// is worked out here, when someone looks: the renderer for each vehicle it draws, at whatever
// instant between two steps it is drawing, and the studies and tests that measure what is drawn.
// A vehicle taken through a corner at speed covers several metres of it in a step; drawn on a
// straight line between where the steps leave it, it would cut the corner. Asked for the instant
// itself, it follows the curve.
//
// How a vehicle lies along its lane is in lane-path.ts: its rear axle on the lane's path, and its
// body pointing the way that axle is moving. A vehicle changing lane is between where it would be
// in the lane it is leaving and in the one it is making for.

import { CONFIG } from '../config.ts';
import { entryLane } from './lane-choice.ts';
import { LanePath, PATH_RANGE, type PathPoint } from './lane-path.ts';
import type { LanePoint, Link, RoadNet } from './net.ts';
import type { Vehicle } from './traffic.ts';

const DRIVING = CONFIG.driving;
/** The most links ahead of its own a vehicle's lane is laid out along. */
const LINKS_AHEAD = 5;

export interface Pose {
  /** The middle of the vehicle. */
  x: number;
  y: number;
  z: number;
  /** Radians anticlockwise from east. */
  heading: number;
}

/** A place, or how far one place is from another, with the way a path is going there, or how much more one is than another: see `VehiclePoser.apart` and `rearWas`. */
export interface Carried {
  x: number;
  y: number;
  z: number;
  goingX: number;
  goingY: number;
  goingZ: number;
}

export class VehiclePoser {
  private readonly net: RoadNet;
  /** The lane a vehicle is being laid along; see `layPath`. */
  private readonly path: LanePath;
  private readonly points: PathPoint[] = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, z: 0 }));
  private readonly point: LanePoint = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly gap = { x: 0, y: 0, z: 0, goingX: 0, goingY: 0, goingZ: 0 };
  /** The lane a path is laid in along each link of a vehicle's trail; see `layPath`. */
  private readonly laid: number[] = [];

  constructor(net: RoadNet) {
    this.net = net;
    this.path = new LanePath(net);
  }

  /**
   * A vehicle's pose `share` of the way through the step last made: 1 is where it is now, 0 where
   * it was a step ago.
   */
  pose(vehicle: Vehicle, share: number, out: Pose): Pose {
    const s = vehicle.ps + (vehicle.s - vehicle.ps) * share;
    const slide = vehicle.pslide + (vehicle.slide - vehicle.pslide) * share;
    const carry = vehicle.pcarry + (vehicle.carrySlide - vehicle.pcarry) * share;
    const axle = s - vehicle.rearAxle;
    // How far ahead of its rear axle its middle is.
    const ahead = vehicle.rearAxle - vehicle.length / 2;
    const changing = slide < 1 && vehicle.fromLane !== vehicle.lane;
    const carrying = carry < 1 && (vehicle.carryX !== 0 || vehicle.carryY !== 0 || vehicle.carryZ !== 0);
    // Most of the time a vehicle is on one straight of its road, in its lane and clear of the
    // road's ends: then it lies along its lane's line there, with nothing to work out.
    if (!changing && !carrying) {
      const link = this.net.links[vehicle.link];
      const at = this.point;
      if (this.net.straight(link, axle - vehicle.halfSpan, axle + vehicle.halfSpan, axle, ahead, this.net.offset(link, vehicle.lane), at)) {
        out.x = at.x;
        out.y = at.y;
        out.z = at.z;
        out.heading = at.heading;
        return out;
      }
    }
    const [rear, going, rearWas, goingWas] = this.points;
    this.rearIn(vehicle, vehicle.lane, axle, rear, going);
    // How fast its rear axle is moving across its lane, m/s east and north.
    let acrossX = 0;
    let acrossY = 0;
    if (changing) {
      // Between where it would be in the lane it is leaving and in the one it is making for.
      this.rearIn(vehicle, vehicle.fromLane, axle, rearWas, goingWas);
      const left = 1 - smooth(slide);
      const rate = slideRate(slide) / DRIVING.laneChangeSeconds;
      acrossX = (rear.x - rearWas.x) * rate;
      acrossY = (rear.y - rearWas.y) * rate;
      for (const [to, was] of [[rear, rearWas], [going, goingWas]]) {
        to.x += (was.x - to.x) * left;
        to.y += (was.y - to.y) * left;
        to.z += (was.z - to.z) * left;
      }
    }
    if (carrying) {
      const left = 1 - smooth(carry);
      const rate = slideRate(carry) / DRIVING.laneChangeSeconds;
      rear.x += vehicle.carryX * left;
      rear.y += vehicle.carryY * left;
      rear.z += vehicle.carryZ * left;
      going.x += vehicle.carryGoingX * left;
      going.y += vehicle.carryGoingY * left;
      going.z += vehicle.carryGoingZ * left;
      acrossX -= vehicle.carryX * rate;
      acrossY -= vehicle.carryY * rate;
    }
    // The way the rear axle is moving: along its lane's path at the vehicle's speed, and across.
    let ux = going.x;
    let uy = going.y;
    if (acrossX !== 0 || acrossY !== 0) {
      const along = Math.max(vehicle.pv + (vehicle.v - vehicle.pv) * share, DRIVING.yawSpeed);
      ux = ux * along + acrossX;
      uy = uy * along + acrossY;
    }
    const length = Math.hypot(ux, uy) || 1;
    ux /= length;
    uy /= length;
    out.x = rear.x + ux * ahead;
    out.y = rear.y + uy * ahead;
    // Up the slope its rear axle is on, as far as its middle.
    out.z = rear.z + going.z * ahead;
    out.heading = Math.atan2(uy, ux);
    return out;
  }

  /**
   * For a vehicle part way through a change of lane: how far, metres east, north and up, the lane
   * it is leaving is from the one it is making for, where its rear axle was a step ago; and how
   * much more to the east, the north and upward that lane was taking it for each metre driven
   * (`going`). Up as well: on a slope two lanes that are led round a corner differently are not at
   * one height abreast.
   */
  apart(vehicle: Vehicle): Carried {
    const [rear, going, rearWas, goingWas] = this.points;
    const axle = vehicle.ps - vehicle.rearAxle;
    this.rearIn(vehicle, vehicle.lane, axle, rear, going);
    this.rearIn(vehicle, vehicle.fromLane, axle, rearWas, goingWas);
    this.gap.x = rearWas.x - rear.x;
    this.gap.y = rearWas.y - rear.y;
    this.gap.z = rearWas.z - rear.z;
    this.gap.goingX = goingWas.x - going.x;
    this.gap.goingY = goingWas.y - going.y;
    this.gap.goingZ = goingWas.z - going.z;
    return this.gap;
  }

  /**
   * Where a vehicle's rear axle was a step ago on its lane's path as that path is laid now, and
   * how much to the east, the north and upward the path was taking it there for each metre driven
   * (`going`).
   */
  rearWas(vehicle: Vehicle): Carried {
    const [rear, going] = this.points;
    this.rearIn(vehicle, vehicle.lane, vehicle.ps - vehicle.rearAxle, rear, going);
    this.gap.x = rear.x;
    this.gap.y = rear.y;
    this.gap.z = rear.z;
    this.gap.goingX = going.x;
    this.gap.goingY = going.y;
    this.gap.goingZ = going.z;
    return this.gap;
  }

  /**
   * Where a vehicle's rear axle would be if it were following `lane`, `axle` metres along its
   * link, and how that place moves as it drives on (`LanePath.rear`).
   */
  private rearIn(vehicle: Vehicle, lane: number, axle: number, rear: PathPoint, going: PathPoint): void {
    this.layPath(vehicle, lane, axle);
    this.path.rear(axle, vehicle.halfSpan, rear, going);
  }

  /**
   * Lay out the lane a vehicle would be following in `lane`: the links behind it, its own, and
   * those it is about to turn onto, as far either way as the lane's path where its rear axle is
   * can depend on them.
   */
  private layPath(vehicle: Vehicle, lane: number, axle: number): void {
    const links = this.net.links;
    const path = this.path;
    const range = vehicle.halfSpan + PATH_RANGE;
    path.clear();
    let count = 0;
    let start = 0;
    while (count < vehicle.trail.length && start > axle - range) {
      start -= links[vehicle.trail[count]].len;
      count += 1;
    }
    // Behind: the lane it held as it left each link; but where the lane laid on the link after is
    // not the one it came onto that link in, it has moved over since, and then the lane that leads
    // into the one laid there, as if it had come in that one. Laid along the lanes it held, the
    // line of the lane it moved into would be drawn across from the lane it left over the 30 m
    // after the node (`RoadNet.corner`), and so would the vehicle, long after it had moved over.
    const laid = this.laid;
    let next = lane;
    let came = vehicle.entered;
    let into = vehicle.link;
    for (let i = 0; i < count; i += 1) {
      const held = vehicle.trailLanes[i];
      laid[i] = next === came ? held : this.leadingInto(links[vehicle.trail[i]], into, next, held);
      next = laid[i];
      came = vehicle.trailEntered[i];
      into = vehicle.trail[i];
    }
    for (let i = count - 1; i >= 0; i -= 1) {
      const link = links[vehicle.trail[i]];
      path.add(link, laid[i], start);
      start += link.len;
    }
    let from = links[vehicle.link];
    path.add(from, lane, 0);
    // Ahead: where this lane leads, as the traffic will have it when the vehicle gets there.
    let onLane = lane;
    for (let k = 0; k < LINKS_AHEAD && path.end < axle + range; k += 1) {
      const wanted = vehicle.route[vehicle.routeAt + k];
      const c = this.net.leadsTo(from, onLane, wanted);
      if (!c) break;
      // By its route, into the lane its way wants where one opens there, as the traffic will take it.
      onLane = c.link === wanted ? entryLane(this.net, c, onLane, vehicle.route, vehicle.routeAt + k + 1, vehicle.stopLink, vehicle.length) : this.net.landingLane(c, onLane);
      from = links[c.link];
      path.add(from, onLane, path.end);
      // Off its route from here: where it goes after that is not yet settled.
      if (c.link !== wanted) break;
    }
    path.close();
  }

  /** The lane of `from` that runs into `lane` of link `to`, the nearest of those to `held`: `held` if none does. */
  private leadingInto(from: Link, to: number, lane: number, held: number): number {
    let best = held;
    let off = Infinity;
    for (const c of from.next) {
      if (c.link !== to) continue;
      for (let l = c.lo; l <= c.hi; l += 1) {
        if (this.net.landingLane(c, l) === lane && Math.abs(l - held) < off) {
          best = l;
          off = Math.abs(l - held);
        }
      }
    }
    return best;
  }
}

/** How far across a vehicle changing lane is, `t` of the way through the change: all the way from 1 on. */
export function smooth(t: number): number {
  return t < 1 ? t * t * (3 - 2 * t) : 1;
}

/** How fast `smooth` is rising at `t`. */
function slideRate(t: number): number {
  return t < 1 ? 6 * t * (1 - t) : 0;
}
