// Road traffic: every vehicle follows the one ahead by the Intelligent Driver Model, keeps to
// lanes that lead where it is going, changes lane when it must or when it pays, merges in turn,
// and stops for signals and for the curb. The rules of driving it goes by, with their numbers as
// parameters, are in the library of behaviour (src/sim/behaviour/driving/); this is where they
// meet the lanes and links of the roads.
//
// Each lane of each link holds its vehicles in order, so the one ahead is the next in the list.
// A driver who cannot get into the lane for a turn does what drivers do: carries on where the
// lane leads and finds another way, rather than stopping in a moving lane.

import { fallInSpeed, fallsInBehind, follow, freeRun, stoppingDistance, stopWithin } from '../behaviour/driving/following.ts';
import { arriveIn, easeBehind, gapAhead, gapBehind, outFromBehind, turnAfter } from '../behaviour/driving/lanes.ts';
import { GREEN, amberFor, comingToLine, stopsForLight } from '../behaviour/driving/signals.ts';
import { CONFIG } from '../config.ts';
import { Rng } from '../rng.ts';
import { BEND_BEHIND, BEND_STEP, Bends, longSpan } from './bends.ts';
import { crossingHolds, orderedAtCrossing } from './crossings.ts';
import { NO_CHANGE, entryLane, lanesFor, lookDistance, type Lanes } from './lane-choice.ts';
import { PATH_RANGE, axleBack, turnHalfSpan } from './lane-path.ts';
import { JOIN_REACH, JUNCTION_LENGTH, RUNS_ON, approachOf, type Approach, type Connection, type Link, type RoadNet } from './net.ts';
import { VehiclePoser, smooth, type Carried } from './pose.ts';
import { Signals } from './signals.ts';

export type VehicleKind = 'car' | 'suv' | 'van' | 'taxi' | 'shuttle' | 'bus' | 'truck';

export const VEHICLE_LENGTH: Record<VehicleKind, number> = { car: 4.6, suv: 4.9, van: 5.4, taxi: 4.7, shuttle: 7.4, bus: 12, truck: 13.5 };

export interface Vehicle {
  id: number;
  kind: VehicleKind;
  length: number;
  /** How far behind its front bumper its rear axle is, and half the stretch of lane that axle is put at the middle of (`turnHalfSpan`). */
  rearAxle: number;
  halfSpan: number;
  /** Paint colour, sRGB hex. */
  colour: number;
  /** Links still to drive after the current one, in order. */
  route: number[];
  routeAt: number;
  /** The link the vehicle is making for, or -1 when any way off the map will do. */
  goal: number;
  link: number;
  lane: number;
  /** Distance of the front bumper along the link, and speed. */
  s: number;
  v: number;
  accel: number;
  /** How fast this driver likes to go relative to the limit. */
  keenness: number;
  /**
   * How ready its driver is to let another in at speed, from 0, the readiest, to 1: drawn for
   * each driver, it does where this is less than the share of drivers who do
   * (`CONFIG.driving.pullOut.atSpeed`).
   */
  courtesy: number;
  /** The most its driver lets a bend push across the vehicle, m/s²: what its kind takes, and more the keener the driver. */
  sideways: number;
  /** The radius of the bend its driver is slowing for at each place of its link, metres (`Bends.tableFor`). */
  bends: Float32Array;
  /** Lane the vehicle is sliding from while it changes lane, and how far through the slide it is: done at 1 or more. */
  fromLane: number;
  slide: number;
  /** A planned stop: on which link, where, and for how long. */
  stopLink: number;
  stopS: number;
  stopFor: number;
  /** Where along that link the whole of the vehicle has to be for it to pull up, from its rear to its front: the curb. */
  stopFrom: number;
  stopTo: number;
  /** Times it has gone round again for its stop, after driving past it or missing a turn on the way. */
  stopTries: number;
  /** While stopped: when the stop ends. Negative when not stopped. */
  stoppedUntil: number;
  /** What the vehicle is on the road for; the owner of the vehicle gives it meaning. */
  purpose: number;
  /** Seconds it has been unable to move. */
  stuck: number;
  /**
   * The links it has come along, the last first, and the lane it held on each as it left: its
   * rear is still on them for a while after its front has left. And the lane it came onto each of
   * them in, and onto the one it is on now (`entered`): once it has moved over from that one, its
   * lane's path behind it is laid along the lanes that lead into the one it is in (`VehiclePoser`).
   */
  trail: number[];
  trailLanes: number[];
  trailEntered: number[];
  entered: number;
  /**
   * What is left of a change of lane that the end of a link cut short: how far, metres east,
   * north and up, the vehicle stood from its lane's line when it began; how much more to the east,
   * the north and upward the lane it was leaving was taking it for each metre driven; and how far
   * through it is.
   */
  carryX: number;
  carryY: number;
  carryZ: number;
  carryGoingX: number;
  carryGoingY: number;
  carryGoingZ: number;
  carrySlide: number;
  /**
   * As it was a step ago, for drawing it between steps (`VehiclePoser`): how far along its link,
   * counted from the start of the link it is on now, so less than nothing if it was on the link
   * before; how fast it was going; and how far through a change of lane, and through one carried
   * over.
   */
  ps: number;
  pv: number;
  pslide: number;
  pcarry: number;
  gone: boolean;
  /** Lanes of the current link from which the route can be followed, inclusive. */
  laneLo: number;
  laneHi: number;
  nextChange: number;
  /** A vehicle in the next lane that has asked to come in ahead; this one eases off for it. */
  letIn: Vehicle | null;
  letInUntil: number;
  /**
   * A vehicle in the lane it has to move to that is in its way there: it eases off to drop in
   * behind it, until `tuckUntil`.
   */
  tuck: Vehicle | null;
  tuckUntil: number;
  /**
   * Until when it is looking for room to move over to a lane it has to be in: till then it slows so
   * as to be able to stop at the last place it can move over (`CONFIG.driving.moveOver`). And the
   * link on which it gave up waiting there, to go on and miss its turn; less than nothing if none.
   */
  movingOver: number;
  gaveUpOn: number;
  /**
   * Going round someone pulled up at the kerb, to come back in to the kerb lane past them: how far
   * along its link the rear of the one standing beyond the space it is making for is, which it
   * drives as if it were behind already, so as to come to the space slowly enough to come in.
   * Infinity if none, or where the space runs to the end of the link.
   */
  backIn: number;
  /**
   * When it means to be where its lane and another become one file, at the first place along its
   * way where lanes run together; less than nothing while it has no such plan. See
   * `CONFIG.driving.merge`.
   */
  slot: number;
  /**
   * How far along its link it works its lanes out again: where the next junction of its way that
   * it does not plan for yet has come near enough (`Lanes.again`).
   */
  sortAt: number;
  /**
   * The link whose light it last met at amber, when, and whether it chose to go on through: what
   * it chose it keeps to while that amber shows. Less than nothing before it has met one.
   */
  amberLine: number;
  amberAt: number;
  amberGo: boolean;
}

const DRIVING = CONFIG.driving;
/** How drivers follow whoever is ahead, and brake. */
const FOLLOW = DRIVING.follow;
/** How much room a driver changing lane wants. */
const ROOM = DRIVING.laneRoom;
const LANE_CHANGE_SECONDS = DRIVING.laneChangeSeconds;
const CHANGE_AGAIN = DRIVING.changeAgain;
/**
 * How far across, in lane widths, a vehicle changing lane has to be before it is clear of the
 * lane it is leaving: two vehicles side by side closer than this would be inside each other.
 */
const CLEAR_OF_LANE = 0.6;
/**
 * The nearest, metres, that one vehicle is let come to the back of another as it moves: nearer, they
 * would touch. A driver moving out from behind another means to come no nearer (`outFromBehind`).
 */
const TOUCHING = 0.4;
/** A driver who has come to a stand this near to where it meant to pull up, metres, with the whole of the vehicle at the curb, has pulled up: behind someone already there, as often as not. */
const STOP_REACH = 22;
/** A driver in the kerb lane pulls up for its place until it is this far past it, metres; from there it has driven by. */
const PAST_PLACE = 3;
/** Going slower than this, m/s, a vehicle stands: come to a stand behind someone, at a line, or at its place at the kerb. */
const STANDING = 0.4;
/** Times a driver who passed the curb, or missed a turn on the way to it, goes round to try again. */
const STOP_TRIES = 2;
const SIGNAL = DRIVING.signal;
/** How long the amber lasts at the end of a road of a given limit, seconds (`amberFor`): long enough for a driver too near to stop (`stopsFor`). */
const amberOf = (speed: number): number => amberFor(FOLLOW, SIGNAL.amber, speed, CONFIG.dt);
/** The furthest from a stop line, metres, that anyone is looked for who may be coming to it: the keenest driver on the fastest road. */
const LINE_REACH = SIGNAL.zone + 36 * SIGNAL.gap;
/** No links between a stop line and the link that ends at it. */
const AT_ITS_END: readonly number[] = [];
/** Where what a driver stops for at a line is put, metres past the line: it comes to rest its standing gap short of that. */
const PAST_LINE = FOLLOW.minGap - SIGNAL.short;
/** The most links a vehicle moves on to in one step: a junction is mapped as several, each a few metres long. */
const MOST_HOPS = 4;
const MERGE = DRIVING.merge;
const TUCK = DRIVING.tuck;
const MOVE_OVER = DRIVING.moveOver;
const PULL_IN = DRIVING.pullIn;
const PULL_OUT = DRIVING.pullOut;
const HOLD_BACK = DRIVING.holdBack;
const BEND = DRIVING.bend;

export interface TrafficStats {
  spawned: number;
  finished: number;
  /** Times a driver missed a turn and went another way. */
  missedTurns: number;
  /**
   * Planned curb stops made, and given up: by a driver who has driven past the curb or missed a
   * turn on the way once too often, or who leaves the map with the stop still to make. Every stop
   * planned is one or the other once it is over.
   */
  stopsMade: number;
  stopsMissed: number;
  /** The longest any vehicle has stood still, seconds, signals included, planned curb stops not. */
  longestStuck: number;
}

export class RoadTraffic {
  readonly vehicles: Vehicle[] = [];
  readonly stats: TrafficStats = { spawned: 0, finished: 0, missedTurns: 0, stopsMade: 0, stopsMissed: 0, longestStuck: 0 };
  /** Per link, per lane: vehicles in order of increasing distance along the link. */
  private readonly lanes: Vehicle[][][];
  /** Per link, vehicles that began a change of lane there and may still be partly in the lane they left; checked before use. */
  private readonly changing: Vehicle[][];
  /** Links whose list of vehicles changing lane is not empty. */
  private readonly changingOn: number[] = [];
  /**
   * The lanes whose vehicles are moved together, from the front (`step`): all of a link's, with
   * those of the links whose lanes lie over its own where they part (`Link.twins`).
   */
  private readonly moveGroups: Vehicle[][][];
  /** For each lane of the group being moved, the next of its vehicles to move. */
  private readonly nextToMove: number[];
  /** The vehicles past the end of their link this step, to go on to the next (`step`). */
  private readonly crossing: Vehicle[] = [];
  private nextId = 1;
  /** Turns and interrupted changes of lane, and the space between bumpers at a junction. */
  private readonly poser: VehiclePoser;
  /** How tight the bends of each road are, for whoever drives it. */
  private readonly bends: Bends;
  /** The lights of the junctions: whose turn at the green it is at each. */
  readonly signals: Signals;
  /** The length of the step being made, seconds. */
  private dt: number = CONFIG.dt;
  onArrive: ((vehicle: Vehicle) => void) | null = null;
  onLeave: ((vehicle: Vehicle) => void) | null = null;
  readonly net: RoadNet;
  /** Where the traits of each driver made are drawn from (`make`), a stream of its own, so that drawing them changes no other draw. */
  private readonly drivers: Rng;

  constructor(net: RoadNet, drivers: Rng = new Rng(1)) {
    this.net = net;
    this.drivers = drivers;
    this.poser = new VehiclePoser(net);
    this.bends = new Bends(net);
    this.lanes = net.links.map((link) => Array.from({ length: link.lanes }, () => []));
    this.changing = net.links.map(() => []);
    this.signals = new Signals(net, amberOf);
    // Links whose lanes lie over each other where they part go together, and with them any that
    // lie over either of those.
    const root = net.links.map((link) => link.id);
    const find = (id: number): number => (root[id] === id ? id : (root[id] = find(root[id])));
    for (const link of net.links) for (const twins of link.twins) for (const twin of twins) root[find(twin.link)] = find(link.id);
    const groups = new Map<number, Vehicle[][]>();
    for (const link of net.links) {
      const group = groups.get(find(link.id));
      if (group) group.push(...this.lanes[link.id]);
      else groups.set(find(link.id), [...this.lanes[link.id]]);
    }
    this.moveGroups = [...groups.values()];
    this.nextToMove = new Array<number>(this.moveGroups.reduce((most, group) => Math.max(most, group.length), 0)).fill(0);
  }

  /** Vehicles on a link, for measuring flow and speed. */
  count(link: number): number {
    let n = 0;
    for (const lane of this.lanes[link]) n += lane.length;
    return n;
  }

  /**
   * Pairs of vehicles in one lane of one link that are inside each other, or out of order; zero
   * always, if the model is right. For the tests.
   */
  overlaps(): number {
    let bad = 0;
    for (const byLane of this.lanes) {
      for (const list of byLane) {
        for (let i = 1; i < list.length; i += 1) {
          const behind = list[i - 1];
          const ahead = list[i];
          // A vehicle waiting at the end of its link for room on the next may sit level with the
          // one ahead of it there; that is not an overlap on this link.
          if (behind.s > ahead.s - ahead.length + 0.05) bad += 1;
        }
      }
    }
    // A vehicle changing lane is partly in both until it is across: nobody may be beside it in
    // either, closer sideways than CLEAR_OF_LANE.
    const across = (v: Vehicle): number => v.fromLane + (v.lane - v.fromLane) * smooth(v.slide);
    for (const byLane of this.lanes) {
      for (const list of byLane) {
        for (const v of list) {
          if (v.slide >= 1 || v.fromLane === v.lane) continue;
          const at = across(v);
          for (const other of [...byLane[v.fromLane], ...list]) {
            if (other === v || other.s <= v.s - v.length || other.s - other.length >= v.s) continue;
            if (Math.abs(across(other) - at) < CLEAR_OF_LANE) bad += 1;
          }
        }
      }
    }
    return bad;
  }

  meanSpeed(link: number): number {
    let n = 0;
    let sum = 0;
    for (const lane of this.lanes[link]) {
      for (const v of lane) {
        n += 1;
        sum += v.v;
      }
    }
    return n ? sum / n : this.net.links[link].speed;
  }

  /**
   * Put a vehicle at the start of a link if there is room (`make`, `enter`). `route` lists the
   * links after it. Returns null when the entry is blocked.
   */
  spawn(rng: Rng, kind: VehicleKind, colour: number, link: number, route: number[], speed: number): Vehicle | null {
    const vehicle = this.make(rng, kind, colour, link, route, speed);
    return this.enter(vehicle) ? vehicle : null;
  }

  /**
   * A vehicle for the roads, not on them yet: of `kind`, painted `colour`, to start at the start of
   * `link` going `speed` and drive the links of `route` after it, its driver's keenness drawn now
   * from `rng`, and its courtesy from the traffic's own stream of drivers.
   * It comes onto the roads with `enter`, when there is room.
   */
  make(rng: Rng, kind: VehicleKind, colour: number, link: number, route: number[], speed: number): Vehicle {
    const l = this.net.links[link];
    const length = VEHICLE_LENGTH[kind];
    const keenness = kind === 'truck' || kind === 'bus' ? rng.range(0.82, 0.94) : rng.range(0.93, 1.12);
    const vehicle: Vehicle = {
      id: 0,
      kind,
      length,
      rearAxle: axleBack(length, false),
      halfSpan: turnHalfSpan(length),
      colour,
      route,
      routeAt: 0,
      goal: route.length ? route[route.length - 1] : -1,
      link,
      lane: 0,
      s: length,
      v: speed,
      accel: 0,
      keenness,
      courtesy: this.drivers.next(),
      sideways: BEND.sideways[kind] * keenness * keenness,
      bends: NO_BENDS,
      fromLane: 0,
      slide: 1,
      stopLink: -1,
      stopS: 0,
      stopFor: 0,
      stopFrom: 0,
      stopTo: Infinity,
      stopTries: 0,
      stoppedUntil: -1,
      purpose: 0,
      stuck: 0,
      trail: [],
      trailLanes: [],
      trailEntered: [],
      entered: 0,
      carryX: 0,
      carryY: 0,
      carryZ: 0,
      carryGoingX: 0,
      carryGoingY: 0,
      carryGoingZ: 0,
      carrySlide: 1,
      ps: length,
      pv: speed,
      pslide: 1,
      pcarry: 1,
      gone: false,
      laneLo: 0,
      laneHi: l.lanes - 1,
      nextChange: 0,
      letIn: null,
      letInUntil: 0,
      tuck: null,
      tuckUntil: 0,
      movingOver: -1,
      gaveUpOn: -1,
      backIn: Infinity,
      slot: -1,
      sortAt: Infinity,
      amberLine: -1,
      amberAt: 0,
      amberGo: false,
    };
    this.setLaneRange(vehicle);
    return vehicle;
  }

  /**
   * Put a vehicle made with `make` on the roads, at the start of its link, if there is room there
   * for it: whether there was. It comes on in the lane its way allows that it can come on fastest
   * in, with the most room of those, as fast as it was going or as it can and still fall in behind
   * the one ahead there braking no harder than it likes to (`fallInSpeed`), as a driver coming up
   * on a queue has slowed for it by the time it is there; and a little more than a standing gap
   * and 0.9 s at that speed from them. The one ahead may be past the end of the link where the lane
   * is clear on it, as far on as a driver looks (`SEEN`, `lastPast`). Coming on at its own speed
   * with the lane counted clear past the link's end, one came on 2.8 m inside one just out of a
   * car park's way out 5.4 m long, and one waiting at a freeway's start came on at 26 m/s 25.6 m
   * behind one doing 1 m/s and braked as hard as a driver can (review 4's F43).
   */
  enter(vehicle: Vehicle): boolean {
    const link = this.net.links[vehicle.link];
    const desired = link.speed * vehicle.keenness;
    let best = -1;
    let bestV = -1;
    let bestRoom = 0;
    for (let lane = vehicle.laneLo; lane <= vehicle.laneHi; lane += 1) {
      const [v, room] = this.comeOnIn(vehicle, link, lane, desired);
      if (v > bestV || (v === bestV && v >= 0 && room > bestRoom)) [best, bestV, bestRoom] = [lane, v, room];
    }
    if (best === -1 || bestV < 0) return false;
    vehicle.v = vehicle.pv = bestV;
    vehicle.id = this.nextId;
    vehicle.lane = best;
    vehicle.fromLane = best;
    vehicle.entered = best;
    this.readBends(vehicle);
    this.nextId += 1;
    this.lanes[link.id][best].unshift(vehicle);
    this.vehicles.push(vehicle);
    this.stats.spawned += 1;
    return true;
  }

  /**
   * How fast a vehicle made to start at the start of `lane` of `link` can come on there (`enter`),
   * less than nothing where it cannot, and the room ahead of it there.
   */
  private comeOnIn(vehicle: Vehicle, link: Link, lane: number, desired: number): [number, number] {
    let first: Vehicle | null = this.lanes[link.id][lane][0] ?? null;
    // Someone sliding out of that lane is in it until they are across.
    const leaving = this.leavingAhead(link.id, lane, vehicle.s - vehicle.length, (first ? first.s : link.len) - vehicle.s + vehicle.length);
    if (leaving && (!first || leaving.s - leaving.length < first.s - first.length)) first = leaving;
    if (first) {
      const room = first.s - first.length - vehicle.s;
      return [fallInAt(vehicle, desired, room, first.v), room];
    }
    const toEnd = link.len - vehicle.s;
    let v = vehicle.v;
    let room = Infinity;
    if (SEEN - toEnd > -LONGEST) {
      this.lastPast(link, lane, SEEN - toEnd);
      for (let k = 0; k < PAST.length; k += 1) {
        v = Math.min(v, fallInAt(vehicle, desired, toEnd + PAST_AT[k], PAST[k].v));
        room = Math.min(room, toEnd + PAST_AT[k]);
      }
    }
    return [v, room];
  }

  /**
   * Work out which lanes of its current link keep a vehicle on its route (`lanesFor`). On the link
   * of its stop, until it has driven too far by its place to pull up there (`stopAhead`); then as
   * its way after the curb has it, as anyone's, keeping the stop to go round for again.
   */
  private setLaneRange(vehicle: Vehicle): void {
    const link = this.net.links[vehicle.link];
    const onStop = vehicle.stopLink === link.id;
    const ahead = onStop && this.stopAhead(vehicle, link);
    if (onStop && !ahead && vehicle.stoppedUntil < 0) this.roundFrom(vehicle, link);
    const lanes = lanesFor(this.net, link, vehicle.s, vehicle.route, vehicle.routeAt, onStop && !ahead ? -1 : vehicle.stopLink, LANES, vehicle.length);
    vehicle.sortAt = ahead ? Math.min(lanes.again, stopEnd(vehicle)) : lanes.again;
    vehicle.laneLo = lanes.lo;
    vehicle.laneHi = lanes.hi;
  }

  /**
   * Whether a vehicle has a place on `link` it can still pull up at: it has driven neither
   * `STOP_REACH` past it nor past the end of the curb (`stopEnd`). Kept to the curb's lanes until
   * 22 m past its place where the curb ended sooner, a driver passed by a move to the kerb lane it
   * could have made past the curb's end, and missed its turn off it (review 2's F25).
   */
  private stopAhead(vehicle: Vehicle, link: Link): boolean {
    return vehicle.stopLink === link.id && vehicle.s < stopEnd(vehicle);
  }

  /**
   * For a driver on the link of its stop that has driven by its place: the quickest way round to
   * the link again (`RoadNet.route`, `round`), if it has tries left (`STOP_TRIES`), so that it sorts
   * into the lanes for that and goes round, as a driver who missed its place does, its way after
   * the stop kept for after it; and the bends of that way, which it slows for. Sorting for its way
   * on, a driver took a road with no way back, found that only on it, and gave up its stop (review
   * 2's F26); and where its way on had a way back, sorting for its way on still took it where the
   * way back had gone two lanes over on a road too short to move over on (review 4's F48). Each way
   * off the link was searched for a way back by itself and the quickest picked by its length alone,
   * not the turns and lights the search counts (F54); and the bends it slowed for were those of the
   * way it no longer took (F49).
   */
  private roundFrom(vehicle: Vehicle, link: Link): void {
    if (vehicle.stopTries >= STOP_TRIES || vehicle.route.indexOf(link.id, vehicle.routeAt) >= 0) return;
    const round = this.net.route(link.id, (l) => l.id === link.id, undefined, true);
    if (!round) return;
    vehicle.route = [...round, ...vehicle.route.slice(vehicle.routeAt)];
    vehicle.routeAt = 0;
    this.readBends(vehicle);
  }

  /**
   * The lane of the link after that a vehicle goes into from `lane` by connection `c`, which is
   * taken from the link `k` links on from its own: by its route, the lane its way wants where one
   * opens there (`entryLane`); off its route, where the lane runs.
   */
  private laneInto(vehicle: Vehicle, c: Connection, lane: number, k: number): number {
    if (c.link !== vehicle.route[vehicle.routeAt + k]) return this.net.landingLane(c, lane);
    return entryLane(this.net, c, lane, vehicle.route, vehicle.routeAt + k + 1, vehicle.stopLink, vehicle.length);
  }

  /**
   * Give a vehicle somewhere to pull up: at `s` on `link`, at the curb, for `seconds`, with the
   * whole of it `within` that stretch of the link when it does, wherever that is.
   */
  planStop(vehicle: Vehicle, link: number, s: number, seconds: number, within: readonly [number, number] = [0, Infinity]): void {
    vehicle.stopLink = link;
    vehicle.stopS = s;
    vehicle.stopFor = seconds;
    [vehicle.stopFrom, vehicle.stopTo] = within;
    // The lanes that bring it to the curb, from the link it is on now: worked out without the stop,
    // for where its way goes after it, they could keep it in the kerb lane to the curb.
    this.setLaneRange(vehicle);
  }

  /** Let a stopped vehicle go, for example when its passengers are aboard. */
  release(vehicle: Vehicle): void {
    vehicle.stoppedUntil = -1;
    vehicle.stopLink = -1;
    this.setLaneRange(vehicle);
  }

  /**
   * Whether anyone is at the stop line a link ends at, or coming to it: within `SIGNAL.zone` metres
   * of it, or `SIGNAL.gap` seconds further off at its speed. What the lights go by (`Signals.step`).
   */
  private wantsSignal(line: number): boolean {
    const link = this.net.links[line];
    return this.comingTo(link, AT_ITS_END, -link.hold);
  }
  private wanted = this.wantsSignal.bind(this);

  reconnect(): void {
    this.wanted = this.wantsSignal.bind(this);
  }

  /**
   * Whether anyone on `link` is at a stop line or coming to it that lies `beyond` metres past the
   * link's end by way of the links `via`, the nearest first; and, where the link is too short to
   * tell, anyone on the roads that lead into it.
   */
  private comingTo(link: Link, via: readonly number[], beyond: number): boolean {
    for (const list of this.lanes[link.id]) {
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const v = list[i];
        const toLine = link.len - v.s + beyond;
        if (toLine > LINE_REACH) break;
        // Not one over the line, who is in the junction; nor one standing at the kerb; nor one too far off yet.
        if (toLine < -SIGNAL.over || v.stoppedUntil >= 0 || !comingToLine(SIGNAL, toLine, v.v)) continue;
        // Nor one bound another way before the line.
        let bound = true;
        for (let k = 0; k < via.length && bound; k += 1) bound = v.route[v.routeAt + k] === via[k];
        if (bound) return true;
      }
    }
    const before = link.len + beyond;
    if (before >= LINE_REACH) return false;
    for (const p of link.prev) if (this.comingTo(this.net.links[p], [link.id, ...via], before)) return true;
    return false;
  }

  /** Whether a driver stops for the light at the end of `link`, whose line is `toLine` metres ahead of its front (`stopsForLight`). */
  private stopsFor(vehicle: Vehicle, link: Link, toLine: number, now: number): boolean {
    const light = this.signals.light(link);
    // Only a link with lights has an amber.
    return light !== GREEN && stopsForLight(FOLLOW, SIGNAL, vehicle, link.id, light, this.signals.amber(link), toLine, vehicle.v, now);
  }

  /** Position of an actual bumper relative to the end of the approach. */
  private bumper(v: Vehicle, link: Link, front: boolean): number {
    const p = this.poser.pose(v, 1, BUMPER);
    const i = link.pts.length - 3;
    const along = (p.x - link.pts[i]) * Math.cos(link.headOut) + (p.y - link.pts[i + 1]) * Math.sin(link.headOut);
    const angle = p.heading - link.headOut;
    const half = (v.length * Math.abs(Math.cos(angle)) + DRIVING.crossing.widths[v.kind] * Math.abs(Math.sin(angle))) / 2;
    return front ? along + half : along - half;
  }

  /** As the road opens into a junction a right turn takes a shorter
   * arc than a left turn. Even waiting in one lane, two vehicles with
   * different turns can be closer than their odometers would suggest. */
  private followingGap(v: Vehicle, leader: Vehicle, link: Link): number {
    const gap = leader.s - leader.length - v.s;
    if (!link.hold || link.len - leader.s > JOIN_REACH || leader.route[leader.routeAt] === v.route[v.routeAt]) return gap;
    return Math.min(gap, this.bumper(leader, link, false) - this.bumper(v, link, true));
  }

  private atLine(v: Vehicle, link: Link, distance: number): number {
    if (link.hold && distance <= link.len - v.s && link.len - v.s < JOIN_REACH &&
      (this.net.connection(link.id, v.route[v.routeAt])?.turn ?? 0) > RUNS_ON) {
      return Math.min(distance, -this.bumper(v, link, true) - link.hold);
    }
    return distance;
  }

  /** Still partly in the lane it is changing out of: not yet far enough across to be clear of it. */
  private stillLeaving(vehicle: Vehicle, linkId: number, lane: number): boolean {
    return vehicle.link === linkId && !vehicle.gone && vehicle.fromLane === lane && vehicle.lane !== lane && smooth(vehicle.slide) < CLEAR_OF_LANE;
  }

  /** Note a vehicle that has begun to change lane, so that those in the lane it leaves still see it. */
  private addChanging(vehicle: Vehicle): void {
    const list = this.changing[vehicle.link];
    if (list.includes(vehicle)) return;
    if (!list.length) this.changingOn.push(vehicle.link);
    list.push(vehicle);
  }

  /**
   * The nearest vehicle ahead of `s` that is still pulling out of `lane` into a lane beside it:
   * until it is clear, it is in the way of both. Null for none within `reach` metres; and, for a
   * vehicle `by` that is itself changing lane, none it is clear of to one side (`inLine`).
   */
  private leavingAhead(linkId: number, lane: number, s: number, reach: number, by?: Vehicle): Vehicle | null {
    let best: Vehicle | null = null;
    for (const other of this.changing[linkId]) {
      if (!this.stillLeaving(other, linkId, lane) || other.s <= s || other.s - other.length > s + reach) continue;
      if (by && !inLine(by, other, 0)) continue;
      if (!best || other.s < best.s) best = other;
    }
    return best;
  }

  /**
   * For a vehicle part way through a change of lane, the first ahead of it in the lane it is
   * leaving, within `reach` of its front, that it is not yet clear of to one side (`inLine`): not
   * one moving into that lane a lane's width from it.
   */
  private aheadInLaneLeft(vehicle: Vehicle, linkId: number, reach: number): Vehicle | null {
    if (!this.stillLeaving(vehicle, linkId, vehicle.fromLane)) return null;
    const list = this.lanes[linkId][vehicle.fromLane];
    for (let k = this.firstBeyond(list, vehicle.s); k < list.length && list[k].s - list[k].length <= vehicle.s + reach; k += 1) {
      if (inLine(vehicle, list[k], 0)) return list[k];
    }
    return null;
  }

  /**
   * How hard a vehicle moving out of a lane may speed up, m/s², so as not to run into whoever is
   * ahead in that lane before it is out of their way (`outFromBehind`): the first it will still be
   * in line with at a move before then (`stepsInLine`). No limit while it is clear of them all.
   */
  private outOfLane(vehicle: Vehicle, linkId: number, dt: number): number {
    if (!this.stillLeaving(vehicle, linkId, vehicle.fromLane)) return Infinity;
    const list = this.lanes[linkId][vehicle.fromLane];
    // No further than it could go in a whole change of lane.
    const reach = LANE_CHANGE_SECONDS * (vehicle.v + FOLLOW.accel * LANE_CHANGE_SECONDS);
    for (let k = this.firstBeyond(list, vehicle.s); k < list.length && list[k].s - list[k].length <= vehicle.s + reach; k += 1) {
      const other = list[k];
      const steps = stepsInLine(vehicle, other, dt);
      if (steps > 0) return outFromBehind(FOLLOW, vehicle.v, other.s - other.length - TOUCHING - vehicle.s, other.v, steps, dt);
    }
    return Infinity;
  }

  /** A vehicle pulling out of `lane` whose body overlaps the stretch from `rear` to `front`, or comes within `margin`. */
  private leavingBeside(linkId: number, lane: number, rear: number, front: number, margin: number): Vehicle | null {
    for (const other of this.changing[linkId]) {
      if (this.stillLeaving(other, linkId, lane) && other.s > rear - margin && other.s - other.length < front + margin) return other;
    }
    return null;
  }

  /** Index of the first vehicle in an ordered lane whose front is beyond `s`. */
  private firstBeyond(list: readonly Vehicle[], s: number): number {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].s > s) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  /**
   * What is ahead of the front vehicle of a lane, beyond the end of its link: a red signal, the
   * last vehicle on the lane it will land in, or nothing.
   */
  private beyond(vehicle: Vehicle, link: Link, now: number): { gap: number; v: number; accel?: number } {
    const toEnd = link.len - vehicle.s;
    if (toEnd > SEEN) return FREE;
    const wait = this.stopsFor(vehicle, link, toEnd - link.hold, now);
    const line = wait ? this.atLine(vehicle, link, toEnd - link.hold) + PAST_LINE : Infinity;
    let gap = toEnd;
    let fromLink = link;
    let lane = vehicle.lane;
    for (let k = 0; k < 3; k += 1) {
      const c = this.net.leadsTo(fromLink, lane, vehicle.route[vehicle.routeAt + k]);
      if (wait && !c) return { gap: line, v: 0 };
      if (!c) return k === 0 && !fromLink.exits && fromLink.next.length ? { gap: toEnd - 1, v: 0 } : FREE;
      const next = this.net.links[c.link];
      lane = this.laneInto(vehicle, c, lane, k);
      let first: Vehicle | undefined = this.lanes[c.link][lane][0];
      // Someone at the start of that lane who is pulling out of it is still in the way.
      const leaving = this.leavingAhead(c.link, lane, -50, (first ? first.s : SEEN - gap) + 50);
      if (leaving && (!first || leaving.s < first.s)) first = leaving;
      // And so is the last one into a lane of another road that springs from the lane this one does,
      // at whichever link on it is. Looked for only on the link just after a driver's own, a queue
      // standing in the other road's lane a metre past a fork was seen only from the short piece of
      // road before it, too near to stop for, and a driver was stopped dead from 6 m/s at the fork
      // (on the map, on seed 3 at 12:00, turning off East Millbrae Avenue past a queue on it).
      for (const twin of next.twins[lane]) {
        const last = this.lanes[twin.link][twin.lane][0];
        if (last && last.s - last.length < twin.until && (!first || last.s - last.length < first.s - first.length)) first = last;
      }
      // A driver that got over the line just before it went red may
      // still have its whole vehicle on this side of it in a queue.
      if (first) {
        let space = gap + first.s - first.length;
        // The two drivers may turn differently just across the light.
        // A right turn cuts the corner and leaves the tail of the
        // queue well behind the indicated distance along the road.
        if (!k && link.signal && next.hold && next.len < JOIN_REACH && toEnd < JOIN_REACH &&
          Math.abs(c.turn) < RUNS_ON && first.trail[0] === link.id && first.trailLanes[0] === vehicle.lane &&
          first.route[first.routeAt] !== vehicle.route[vehicle.routeAt + 1]) {
          space = Math.min(space, this.bumper(first, link, false) - this.bumper(vehicle, link, true));
        }
        return wait ? { gap: Math.min(line, space), v: 0 } : { gap: space, v: first.v, accel: first.accel };
      }
      if (wait) return { gap: line, v: 0 };
      gap += next.len;
      if (gap > SEEN) return FREE;
      if (this.stopsFor(vehicle, next, gap - next.hold, now)) return { gap: gap - next.hold + PAST_LINE, v: 0 };
      fromLink = next;
    }
    return FREE;
  }

  /**
   * The most a vehicle may speed up, m/s², for whoever is ahead in a lane of another road that
   * springs from the lane `lane` of its link did (`Link.twins`): until that one's tail is where
   * the two lanes are clear of each other, they are one file still.
   */
  private parting(vehicle: Vehicle, link: Link, lane: number, desired: number, withAccel = false): number {
    let accel = Infinity;
    for (const twin of link.twins[lane]) {
      if (vehicle.s >= twin.until) continue;
      const list = this.lanes[twin.link][twin.lane];
      const ahead = list[this.firstBeyond(list, vehicle.s)];
      if (!ahead || ahead.s - ahead.length > twin.until) continue;
      accel = Math.min(accel, follow(FOLLOW, vehicle.v, desired, ahead.s - ahead.length - vehicle.s, ahead.v, withAccel ? ahead.accel : undefined));
    }
    return accel;
  }

  /**
   * Whether a vehicle has a place at the kerb of the link it is on still to pull up at: it is in
   * the kerb lane and has not driven by the place. It will stand there before it comes to the end
   * of the link, so it takes no turn where lanes run together there, and nobody waits for it to
   * take one: a driver waiting behind others for its place at the kerb is not in the file for the
   * road ahead. One in the lane beside may yet find no space and drive on, and is.
   */
  private kerbFirst(vehicle: Vehicle): boolean {
    const stop = vehicle.stopLink;
    return stop === vehicle.link && vehicle.lane === this.net.links[stop].lanes - 1 && vehicle.stopS - vehicle.s > -PAST_PLACE;
  }

  /**
   * The most a vehicle may speed up, m/s², for the lanes that run together with its own into one
   * lane, at the first place along its way where that happens, so that the streams take turns and
   * are one file by the time their lanes are one. The place may be at the end of a link further
   * on: a road is cut into links wherever anything joins or leaves it, and every distance here is
   * counted along the road through them (`RoadNet.approaches`). Within `MERGE.file` of the lanes'
   * end the vehicle follows the nearest one of another such lane that is nearer the end, as it
   * would one in front. Before that it settles when to be at the start of the file: after
   * everyone, of any of those lanes, who means to be there sooner, by `MERGE.headway` and by what
   * it takes to slow to their speed. Whoever can be there first goes first, a driver pulling away
   * from a stand as much as one passing at speed.
   */
  private merging(vehicle: Vehicle, link: Link, now: number, desired: number, holds: ReadonlyMap<Vehicle, number>): number {
    vehicle.slot = -1;
    const here = link.len - vehicle.s;
    if (here > MERGE.zone) return Infinity;
    // Along its way, to the first lane that another lane runs into as well as its own: where
    // another road joins, or where the road loses a lane.
    let from = link;
    let lane = vehicle.lane;
    let beyond = 0;
    let pieces = 0;
    let next: Link;
    let landed: number;
    let crossing: Approach[] | undefined;
    for (;;) {
      // By its route; with none, where its lane leads, which is the way it will go (`advance`).
      const nextId = vehicle.route[vehicle.routeAt + pieces];
      const c = nextId === undefined ? this.net.leadsTo(from, lane, undefined) : this.net.connection(from.id, nextId);
      if (!c) return Infinity;
      OWN_LINK[pieces] = from.id;
      pieces += 1;
      next = this.net.links[c.link];
      landed = this.laneInto(vehicle, c, lane, pieces - 1);
      crossing = c.crossing?.[landed];
      if (crossing || next.runIn[landed] > 1) break;
      // Not at the end of this link: at the end of the next, then, if the road carries on into
      // it and that is still within the zone.
      beyond += next.len;
      if (here + beyond > MERGE.zone || !this.net.carriesOn(from, c)) return Infinity;
      from = next;
      lane = landed;
    }
    // With a place at the kerb to pull up at before it is there, it takes no turn yet.
    if (this.kerbFirst(vehicle)) return Infinity;
    // A second order here can make someone in the crossing wait for
    // the same driver who was asked to let them out.
    if (orderedAtCrossing(this.net, from)) return Infinity;
    // Its own place among the lanes that lead there. Its distance is counted as everyone else's
    // is, from the same entry: any two of them have to agree, to the last digit, on which could
    // be there sooner.
    const approaches = crossing ?? this.net.approaches(next, landed);
    const me = approachOf(approaches, vehicle.lane, OWN_LINK, pieces);
    const toEnd = (me < 0 ? beyond : approaches[me].offset) + link.len - vehicle.s;
    const inFile = toEnd <= MERGE.file;
    const mine = Math.round(toEnd);
    let accel = Infinity;
    // When it could be at the start of the file with nothing in its way, and how fast by then.
    let free = now;
    let arriving = vehicle.v;
    if (!inFile) {
      freeRun(FOLLOW, toEnd - MERGE.file, vehicle.v, desired, RUN);
      free = now + RUN.t;
      arriving = RUN.v;
    }
    // The earliest it may be there for those ahead of it.
    let after = -Infinity;
    for (let i = 0; i < approaches.length; i += 1) {
      const a = approaches[i];
      // The lanes that lead into its own, further back: whoever is there is behind it.
      if (me >= 0 && i > me && i < approaches[me].end) continue;
      const list = this.lanes[a.link][a.lane];
      if (!list.length) continue;
      const otherLink = this.net.links[a.link];
      // A road whose light is not green has no turn to go first: its traffic is stopping at the line.
      if (a.link !== link.id && this.signals.light(otherLink) !== GREEN) continue;
      // Its own lane, here and on the links ahead: whoever is there it follows anyway.
      const own = i === me || (i < me && me < a.end);
      const bound = a.via;
      // From the one nearest the lanes' end back, as far as the zone reaches.
      let filed: Vehicle | null = null;
      let held = false;
      for (let k = list.length - 1; k >= 0; k -= 1) {
        const other = list[k];
        const otherToEnd = a.offset + otherLink.len - other.s;
        if (otherToEnd > MERGE.zone) break;
        // Someone standing at the kerb, or about to, or bound elsewhere, is not coming this way.
        // Nor is anyone in the lane behind one standing there: they come by once it goes, or by
        // the lane beside, where they are followed as anyone ahead is. Waited for while held, one
        // done at the kerb behind another stood beside the driver waiting, who left it no room to
        // pull out, for as long as the other stood (106 s on the map, review 4's F58). Someone with
        // no way of their own is coming: they go where their lane leads.
        // A driver yielding at the line and everyone behind it have no
        // turn in the merge beyond the crossing until the lane is free.
        if (other.stoppedUntil >= 0 || (!own && (holds.get(other) ?? Infinity) <= otherToEnd)) held = true;
        if (other === vehicle || held || this.kerbFirst(other)) continue;
        if (crossing && other.route[other.routeAt] === undefined && this.net.leadsTo(otherLink, a.lane, undefined)?.link !== next.id) continue;
        let coming = true;
        for (let i = 0; i < bound.length; i += 1) {
          const theirWay = other.route[other.routeAt + i];
          if (theirWay !== undefined && theirWay !== bound[i]) coming = false;
        }
        if (!coming) continue;
        if (otherToEnd <= MERGE.file || inFile) {
          if (own) continue;
          // In the file the nearer goes first; a tie goes to the bigger road, then the lower id.
          // Distances to the metre, so that the order is the same whichever pair is compared and
          // three streams cannot each wait for another: a strict order, never a ring.
          const theirs = Math.round(otherToEnd);
          const ahead = theirs < mine || (theirs === mine && (otherLink.speed > link.speed || (otherLink.speed === link.speed && other.id < vehicle.id)));
          if (ahead) filed = other;
          else if (inFile) break;
          continue;
        }
        // Both still on their way to the file: whoever could be there sooner is ahead, which
        // both agree on whatever either has since settled for.
        const run = otherToEnd - MERGE.file;
        freeRun(FOLLOW, run, other.v, otherLink.speed * other.keenness, RUN);
        const could = now + RUN.t;
        const ahead = own ? otherToEnd < toEnd : could < free || (could === free && (otherLink.speed > link.speed || (otherLink.speed === link.speed && other.id < vehicle.id)));
        if (!ahead) continue;
        // When they mean to be there, and how fast by then if they change speed steadily.
        let theirs = could;
        let theirSpeed = RUN.v;
        if (other.slot > could) {
          theirs = other.slot;
          theirSpeed = Math.max(0, Math.min(theirSpeed, (2 * run) / (theirs - now) - other.v));
        }
        // As far behind as it would follow (`turnAfter`).
        after = Math.max(after, turnAfter(FOLLOW, MERGE, theirs, theirSpeed, other.length, arriving));
      }
      if (filed) {
        const gap = toEnd - (a.offset + otherLink.len - filed.s) - filed.length;
        const closing = vehicle.v - filed.v;
        // As hard as they are braking, and as much harder as it takes to be going no faster
        // than them by the time it is up to them; no harder than that for someone who is still
        // in the next lane.
        const needed = Math.max(0, -filed.accel) + (closing > 0 ? (closing * closing) / (2 * Math.max(gap - FOLLOW.minGap, 1)) : 0);
        // Already inside the standing gap of crossing traffic, the other vehicle is directly in
        // the way. Use the driver's normal following braking limit instead of the lateral merge cap.
        const limit = crossing && a.link !== from.id && gap < FOLLOW.minGap ? FOLLOW.hardest : Math.max(MERGE.brake, needed);
        accel = Math.min(accel, Math.max(follow(FOLLOW, vehicle.v, desired, gap, filed.v), -limit));
      }
    }
    if (inFile) return accel;
    vehicle.slot = Math.max(free, after);
    if (after > free) {
      // Later than it could be there: the steady change of speed that has it there then, or, if
      // that would have it stop on the way, the braking that stops it at the file's start.
      accel = Math.min(accel, arriveIn(MERGE, toEnd - MERGE.file, after - now, vehicle.v));
    }
    return accel;
  }

  /** Have a vehicle that has just come onto a link, with its way on from there settled, read the bends ahead of it (`Bends.tableFor`). */
  private readBends(vehicle: Vehicle): void {
    const link = this.net.links[vehicle.link];
    if (vehicle.routeAt < vehicle.route.length) {
      vehicle.bends = this.bends.tableFor(longSpan(vehicle.halfSpan), link, vehicle.trail, vehicle.route, vehicle.routeAt);
      return;
    }
    // With no way of its own it goes where its lane leads (`advance`).
    const c = this.net.leadsTo(link, vehicle.lane, undefined);
    WAY_ON.length = 0;
    if (c) WAY_ON.push(c.link);
    vehicle.bends = this.bends.tableFor(longSpan(vehicle.halfSpan), link, vehicle.trail, WAY_ON, 0);
  }

  /**
   * The most a vehicle may speed up, m/s², for the bends ahead: so as to be going, through this
   * step, no faster than its driver takes the bend it is slowing for, which is the root of what it
   * lets a bend push across the vehicle times the bend's radius (`Vehicle.bends`). Where its rear
   * axle is now and where the step will leave it, whichever asks less: into a bend that is the
   * place ahead, and out of one the place it is still at, so that it speeds up as the bend opens
   * and not before. Braking no harder than `BEND.hardest` for a bend it has come on late.
   */
  private cornering(vehicle: Vehicle): number {
    const table = vehicle.bends;
    const last = table.length - 2;
    const here = Math.min(last, Math.max(0, (vehicle.s - vehicle.rearAxle + BEND_BEHIND) / BEND_STEP));
    const there = Math.min(last, here + (vehicle.v * this.dt) / BEND_STEP);
    const i = Math.floor(here);
    const j = Math.floor(there);
    const radius = Math.min(table[i] + (table[i + 1] - table[i]) * (here - i), table[j] + (table[j + 1] - table[j]) * (there - j));
    const fastest2 = vehicle.sideways * radius;
    // Most of the time there is nothing to slow for: no faster than that even speeding up all it can.
    const could = vehicle.v + FOLLOW.accel * this.dt;
    if (fastest2 >= could * could) return Infinity;
    return Math.max((Math.sqrt(fastest2) - vehicle.v) / this.dt, -BEND.hardest);
  }

  step(dt: number, now: number): void {
    const net = this.net;
    this.dt = dt;
    this.signals.step(now, this.wanted);
    const holds = crossingHolds(net, this.vehicles, (vehicle, link, distance) => this.stopsFor(vehicle, link, distance, now), this.lanes);
    // Forget the vehicles that are clear of the lane they left, or gone from the link.
    if (this.changingOn.length) {
      const links = this.changingOn.splice(0);
      for (let li = 0; li < links.length; li += 1) {
        const linkId = links[li];
        const list = this.changing[linkId];
        let write = 0;
        for (let k = 0; k < list.length; k += 1) {
          const v = list[k];
          if (this.stillLeaving(v, linkId, v.fromLane)) list[write++] = v;
        }
        list.length = write;
        if (write > 0) this.changingOn.push(linkId);
      }
    }
    // First decide every acceleration from the present state, lane by lane from the front.
    for (let linkId = 0; linkId < this.lanes.length; linkId += 1) {
      const link = net.links[linkId];
      const byLane = this.lanes[linkId];
      for (let lane = 0; lane < byLane.length; lane += 1) {
        const list = byLane[lane];
        for (let i = list.length - 1; i >= 0; i -= 1) {
          const vehicle = list[i];
          vehicle.ps = vehicle.s;
          vehicle.pv = vehicle.v;
          vehicle.pslide = vehicle.slide;
          vehicle.pcarry = vehicle.carrySlide;
          if (vehicle.stoppedUntil >= 0) {
            vehicle.accel = 0;
            vehicle.v = 0;
            if (now >= vehicle.stoppedUntil && vehicle.stopFor < 1e8) this.release(vehicle);
            continue;
          }
          const desired = link.speed * vehicle.keenness;
          const leader = list[i + 1];
          let accel: number;
          if (leader) {
            accel = follow(FOLLOW, vehicle.v, desired, this.followingGap(vehicle, leader, link), leader.v, leader.accel);
            // The light at the end of its road is every driver's to stop for, not the first one's
            // only: the one ahead may go through on an amber that the one behind cannot.
            if (link.signal) {
              const toLine = link.len - vehicle.s - link.hold;
              if (this.stopsFor(vehicle, link, toLine, now)) accel = Math.min(accel, follow(FOLLOW, vehicle.v, desired, this.atLine(vehicle, link, toLine) + PAST_LINE, 0));
            }
          } else {
            const lead = this.beyond(vehicle, link, now);
            accel = follow(FOLLOW, vehicle.v, desired, lead.gap, lead.v, lead.accel);
          }
          const line = holds.get(vehicle);
          if (line !== undefined) {
            const room = this.atLine(vehicle, link, line);
            const needed = vehicle.v * vehicle.v / (2 * Math.max(room - SIGNAL.short, 0.1));
            accel = Math.min(accel, Math.max(-Math.max(FOLLOW.brake, needed), follow(FOLLOW, vehicle.v, desired, room + PAST_LINE, 0)));
          }
          accel = Math.min(accel, this.merging(vehicle, link, now, desired, holds));
          if (link.twins[lane].length) accel = Math.min(accel, this.parting(vehicle, link, lane, desired, true));
          // Someone ahead pulling out of this lane is still in it until they are across.
          const leaving = this.changing[linkId].length && this.leavingAhead(linkId, lane, vehicle.s, leader ? leader.s - vehicle.s : 200, vehicle);
          if (leaving) accel = Math.min(accel, follow(FOLLOW, vehicle.v, desired, leaving.s - leaving.length - vehicle.s, leaving.v, leaving.accel));
          // Pulling out of a lane, not into whoever is ahead in it before it is out of their way.
          if (vehicle.fromLane !== lane) accel = Math.min(accel, this.outOfLane(vehicle, linkId, dt));
          // Ease off for someone who has asked to come in ahead.
          const guest = vehicle.letIn;
          if (guest) {
            // Only for someone whose front is ahead of its own, and not for ever: it goes on past
            // a driver who is behind that. From alongside it eases back until they are wholly
            // ahead; then it follows them, a little closer than it would one in its own lane.
            const gap = guest.s - guest.length - vehicle.s;
            if (guest.gone || guest.link !== vehicle.link || guest.lane === vehicle.lane || guest.s < vehicle.s || now > vehicle.letInUntil) vehicle.letIn = null;
            else if (gap >= 1) accel = Math.min(accel, follow(FOLLOW, vehicle.v, desired, gap, guest.v) + HOLD_BACK);
            else if (guest.v > vehicle.v - TUCK.slower) accel = Math.min(accel, easeBehind(TUCK, vehicle.v, guest.v, link.speed));
          }
          // And drop back for someone in the way in the lane it has to move to: a driver who must
          // change lane finds a gap by easing off for one, to a little less than they are doing
          // within a second or so.
          const tuck = vehicle.tuck;
          if (tuck) {
            if (tuck.gone || tuck.link !== vehicle.link || tuck.lane === vehicle.lane || now > vehicle.tuckUntil) vehicle.tuck = null;
            else accel = Math.min(accel, easeBehind(TUCK, vehicle.v, tuck.v, link.speed));
          }
          // Going round someone pulled up at the kerb: as if behind the one standing beyond the
          // space it is making for already, so as to come to it slowly enough to come in.
          if (vehicle.backIn < Infinity) accel = Math.min(accel, follow(FOLLOW, vehicle.v, desired, vehicle.backIn - vehicle.s, 0));
          // Still looking for room to move over to a lane it has to be in: slow, so as to be able
          // to stop at the last place it can move over, and stop there if it must, to be let in.
          // At the lights the last chance to get across can be the
          // next step, before the driver would next look for a space.
          const lastChance = link.signal && vehicle.slide >= 1 && (vehicle.lane < vehicle.laneLo || vehicle.lane > vehicle.laneHi) &&
            link.next.length === 1 && this.net.links[link.next[0].link].next.some(c => c.crossing && c.turn < -RUNS_ON);
          if ((vehicle.movingOver >= now || lastChance) && vehicle.gaveUpOn !== linkId && link.cls !== 'motorway') {
            if (vehicle.stuck > MOVE_OVER.patience) vehicle.gaveUpOn = linkId;
            else accel = Math.min(accel, stopWithin(FOLLOW, MOVE_OVER.brake, vehicle.v, this.toLastPlace(vehicle, link) - MOVE_OVER.short, dt));
          }
          // A planned stop at the curb: in the curb lane, up to the place; not there yet, slowly
          // past it, looking for a space to pull in to (`pullIn`), from `PULL_IN.from` short of it
          // along its way, on the links before the curb's own where the place is near its start.
          if (vehicle.stopLink >= 0) {
            const gap = this.toPlace(vehicle, link);
            if (vehicle.stopLink === linkId && vehicle.lane === link.lanes - 1) {
              if (gap > -PAST_PLACE) accel = Math.min(accel, follow(FOLLOW, vehicle.v, desired, Math.max(0.05, gap + FOLLOW.minGap), 0));
            } else if (gap < PULL_IN.from && gap > vehicle.stopS - stopEnd(vehicle)) {
              accel = Math.min(accel, Math.max(follow(FOLLOW, vehicle.v, Math.min(desired, PULL_IN.speed), Infinity, 0), -FOLLOW.brake));
              // A space seen at the kerb that it fits: slow to stand level with it, to pull in; but
              // not stand there for ever, holding up the lane, if it cannot (`PULL_IN.wait`).
              const space = vehicle.stopLink === linkId && vehicle.lane === link.lanes - 2 && vehicle.stuck < PULL_IN.wait ? this.spaceAhead(vehicle, link) : Infinity;
              if (space < Infinity) accel = Math.min(accel, follow(FOLLOW, vehicle.v, Math.min(desired, PULL_IN.speed), space + FOLLOW.minGap, 0));
            }
          }
          vehicle.accel = Math.min(accel, this.cornering(vehicle));
        }
      }
    }

    // Then move everyone, so nobody can end up inside the one ahead: from the front, across all the
    // lanes of a link and of the links whose lanes lie over its own where they part, so that
    // whoever is ahead in any of them has moved before anyone behind is kept short of them, and is
    // kept short of where they are, not where they were. Moved a lane at a time, one moving out
    // of a lane moved before it was kept short of where whoever was ahead there had been a step
    // before, and lost whatever speed that took within the step.
    const next = this.nextToMove;
    for (const group of this.moveGroups) {
      for (let k = 0; k < group.length; k += 1) next[k] = group[k].length - 1;
      for (;;) {
        let from = -1;
        for (let k = 0; k < group.length; k += 1) if (next[k] >= 0 && (from < 0 || group[k][next[k]].s > group[from][next[from]].s)) from = k;
        if (from < 0) break;
        const list = group[from];
        const i = next[from]--;
        const vehicle = list[i];
        if (vehicle.stoppedUntil >= 0) continue;
        const linkId = vehicle.link;
        const lane = vehicle.lane;
        vehicle.v = Math.max(0, vehicle.v + vehicle.accel * dt);
        let s = vehicle.s + vehicle.v * dt;
        const leader = list[i + 1];
        if (leader) {
          const room = leader.s - leader.length - TOUCHING;
          if (s > room) {
            s = Math.max(vehicle.s, room);
            vehicle.v = Math.min(vehicle.v, leader.v);
          }
        }
        // Nor into someone still pulling out of this lane, nor, while this one is still partly in
        // the lane it is leaving, into whoever is ahead there: it is moving out of their way and
        // need not keep its distance, only not touch (`outOfLane`). Either only while the two are
        // not yet clear of each other to one side.
        const lookSpan = s - vehicle.s + 1;
        const other1 = this.changing[linkId].length && this.leavingAhead(linkId, lane, vehicle.s, lookSpan, vehicle);
        if (other1) {
          const room = other1.s - other1.length - TOUCHING;
          if (s > room) {
            s = Math.max(vehicle.s, room);
            vehicle.v = Math.min(vehicle.v, other1.v);
          }
        }
        const other2 = vehicle.fromLane !== lane && this.aheadInLaneLeft(vehicle, linkId, lookSpan);
        if (other2) {
          const room = other2.s - other2.length - TOUCHING;
          if (s > room) {
            s = Math.max(vehicle.s, room);
            vehicle.v = Math.min(vehicle.v, other2.v);
          }
        }
        // Nor into the one ahead in a lane that has only just parted from this one.
        for (const twin of net.links[linkId].twins[lane]) {
          if (vehicle.s >= twin.until) continue;
          const others = this.lanes[twin.link][twin.lane];
          const other = others[this.firstBeyond(others, vehicle.s)];
          if (!other || other.s - other.length > twin.until) continue;
          const room = other.s - other.length - TOUCHING;
          if (s > room) {
            s = Math.max(vehicle.s, room);
            vehicle.v = Math.min(vehicle.v, other.v);
          }
        }
        vehicle.s = s;
      }
    }

    // Then the things that move a vehicle from one list to another. Over the whole fleet rather
    // than lane by lane, since the lanes change under them.
    const crossing = this.crossing;
    for (const vehicle of this.vehicles) {
      if (vehicle.stoppedUntil >= 0 || vehicle.gone) continue;
      const link = net.links[vehicle.link];
      // A change of lane is done at 1, and is let run on past it by the part of this step that was
      // left over: that says when within the step it was done, for whoever draws it then.
      if (vehicle.slide < 1) vehicle.slide += dt / LANE_CHANGE_SECONDS;
      // Before it can move on to the next link: a change cut short there is as far through as this.
      if (vehicle.carrySlide < 1) vehicle.carrySlide += dt / LANE_CHANGE_SECONDS;
      // Standing at a light counts too: a red phase is far shorter than any wait worth reporting,
      // and a jam at a junction must not hide behind its signal.
      vehicle.stuck = vehicle.v < 0.3 ? vehicle.stuck + dt : 0;
      if (vehicle.stuck > this.stats.longestStuck) this.stats.longestStuck = vehicle.stuck;
      // Close enough to another junction ahead now to choose a lane for it.
      if (vehicle.s >= vehicle.sortAt) this.setLaneRange(vehicle);

      // Arrived at a planned stop? Near where it meant to, in the kerb lane, and all of it at the
      // curb: one held up short of the curb or past its end waits, or drives on round again. One
      // still pulling in from the lane beside is not there until it is across, out of that lane,
      // nor one still finishing a change of lane begun before it came onto the link (`carryOver`).
      const atCurb = vehicle.s - vehicle.length >= vehicle.stopFrom && vehicle.s <= vehicle.stopTo;
      if (vehicle.stopLink === vehicle.link && vehicle.v < STANDING && Math.abs(vehicle.stopS - vehicle.s) < STOP_REACH && vehicle.lane === link.lanes - 1 && vehicle.slide >= 1 && vehicle.carrySlide >= 1 && atCurb) {
        vehicle.v = 0;
        vehicle.stuck = 0;
        vehicle.stoppedUntil = now + vehicle.stopFor;
        this.stats.stopsMade += 1;
        this.onArrive?.(vehicle);
        continue;
      }
      if (now >= vehicle.nextChange && vehicle.slide >= 1) this.considerLaneChange(vehicle, link, now);
      if (vehicle.s >= link.len) crossing.push(vehicle);
    }

    // On to the next link, and to the one after where that is shorter than the step: left beyond
    // the end of a link it could not leave, a vehicle would be put back to its end a step later.
    // From the front, whoever is furthest past the end of its link first, so that nobody behind
    // takes the room ahead of one in front of it: gone on first in whatever order the fleet is
    // in, one behind took the start of the lane ahead and held the one in front at the end of
    // its link, at its own speed.
    crossing.sort((a, b) => b.s - net.links[b.link].len - (a.s - net.links[a.link].len));
    for (const vehicle of crossing) {
      for (let on = net.links[vehicle.link], hops = 0; vehicle.s >= on.len && hops < MOST_HOPS && this.advance(vehicle, on); hops += 1) on = net.links[vehicle.link];
    }
    crossing.length = 0;

    // Tidy: drop the gone.
    for (let i = this.vehicles.length - 1; i >= 0; i -= 1) {
      const vehicle = this.vehicles[i];
      if (vehicle.gone) {
        this.vehicles[i] = this.vehicles[this.vehicles.length - 1];
        this.vehicles.pop();
      }
    }
  }

  private removeFromLane(vehicle: Vehicle): void {
    const list = this.lanes[vehicle.link][vehicle.lane];
    const at = list.indexOf(vehicle);
    if (at >= 0) list.splice(at, 1);
  }

  /** Move a vehicle that has reached the end of its link on to the next, if there is room there: whether it is now on another link. */
  private advance(vehicle: Vehicle, link: Link): boolean {
    const wanted = vehicle.route[vehicle.routeAt];
    let c = this.net.leadsTo(link, vehicle.lane, wanted);
    // From one lane out, where the lanes each run on into a lane of their own, the way there is
    // across the lane beside: with someone in the way in that lane, it goes where its own leads.
    let refused = false;
    if (c && link.pointed && link.len >= JUNCTION_LENGTH && (vehicle.lane < c.lo || vehicle.lane > c.hi) && !this.roomIn(vehicle, vehicle.lane < c.lo ? c.lo : c.hi, 1).ok) {
      const own = this.net.leadsTo(link, vehicle.lane, undefined);
      if (own) {
        c = own;
        refused = true;
      }
    }
    if (!c) {
      // The end of the road: off the map, or into a car park the map does not show. A stop it has
      // not made by now it never will.
      this.giveUpStop(vehicle);
      this.removeFromLane(vehicle);
      vehicle.gone = true;
      this.stats.finished += 1;
      this.onLeave?.(vehicle);
      return false;
    }
    const landed = this.laneInto(vehicle, c, vehicle.lane, 0);
    const target = this.lanes[c.link][landed];
    const s = vehicle.s - link.len;
    // No room at the start of the next link, counting anyone still pulling out of that lane: wait
    // at the end of this one.
    const first = target[0];
    const blocked = first && first.s - first.length < s + 0.5 ? first : this.leavingBeside(c.link, landed, s - vehicle.length, s, 0.5);
    if (blocked) {
      vehicle.s = link.len - 0.01;
      vehicle.v = Math.min(vehicle.v, blocked.v);
      return false;
    }
    this.removeFromLane(vehicle);
    this.carryOver(vehicle);
    // Its lane's path was laid for the turn it is not making after all: where that had it.
    const had = refused ? { ...this.poser.rearWas(vehicle) } : null;
    this.remember(vehicle, link);
    vehicle.s = s;
    vehicle.ps -= link.len;
    vehicle.link = c.link;
    vehicle.lane = landed;
    vehicle.fromLane = landed;
    vehicle.entered = landed;
    vehicle.slide = 1;
    vehicle.pslide = 1;
    vehicle.letIn = null;
    vehicle.tuck = null;
    vehicle.backIn = Infinity;
    target.unshift(vehicle);
    this.routeFrom(vehicle, link, c, wanted);
    this.readBends(vehicle);
    if (had) this.carryFrom(vehicle, had);
    return true;
  }

  /** For a vehicle just moved on from `link` by connection `c`, wanting `wanted`: its route from there. */
  private routeFrom(vehicle: Vehicle, link: Link, c: Connection, wanted: number | undefined): void {
    // Driven past the curb without stopping: round the loop for another go, as drivers do, a
    // couple of times at most; then on its way. The way on from the curb is the rest of its route,
    // from where it comes back to the curb where its way goes round already, as planned once it
    // drove by its place (`roundFrom`).
    if (vehicle.stopLink === link.id && vehicle.stoppedUntil < 0) {
      const again = vehicle.route.indexOf(link.id, vehicle.routeAt);
      // Gone round as planned: the way is planned already.
      if (again >= 0 && c.link === wanted && vehicle.stopTries < STOP_TRIES) {
        vehicle.stopTries += 1;
        vehicle.routeAt += 1;
        this.setLaneRange(vehicle);
        return;
      }
      const back = this.roundToStop(vehicle, c.link, vehicle.route.slice(again >= 0 ? again + 1 : vehicle.routeAt));
      if (back) {
        // Not where it meant to go: a turn missed, though there is a way back from where it went
        // (uncounted, review 2's F26).
        if (c.link !== wanted && wanted !== undefined) this.stats.missedTurns += 1;
        vehicle.route = back;
        vehicle.routeAt = 0;
        this.setLaneRange(vehicle);
        return;
      }
      this.giveUpStop(vehicle);
    }
    if (c.link === wanted) vehicle.routeAt += 1;
    else {
      // Missed the turn: find another way from where the lane has led, by the curb if it has yet
      // to stop there. With no way it knew of, it had no turn to miss.
      if (wanted !== undefined) this.stats.missedTurns += 1;
      const goal = vehicle.goal;
      let route: number[] | null = null;
      if (vehicle.stopLink >= 0) {
        const at = vehicle.route.indexOf(vehicle.stopLink, vehicle.routeAt);
        const onward = at >= 0 ? vehicle.route.slice(at + 1) : this.routeOn(vehicle.stopLink, goal);
        route = c.link === vehicle.stopLink ? onward : onward && this.roundToStop(vehicle, c.link, onward);
        if (!route) this.giveUpStop(vehicle);
      }
      route ??= this.routeOn(c.link, goal);
      // Where it was going cannot be reached from here: off the map, then, by the nearest way, and
      // from now, not from the end of this link, so that it knows meanwhile where it is heading.
      if (!route && goal >= 0) {
        vehicle.goal = -1;
        route = this.routeOn(c.link, -1);
      }
      vehicle.route = route ?? [];
      vehicle.routeAt = 0;
    }
    this.setLaneRange(vehicle);
  }

  /** The way from the end of a link to the goal, or off the map anywhere without one. */
  private routeOn(from: number, goal: number): number[] | null {
    return goal >= 0 ? this.net.route(from, (l) => l.id === goal) : this.net.route(from, (l) => l.exits);
  }

  /**
   * The way from the end of link `from` round to a vehicle's stop and then `onward` from it, if it
   * has not been round for its stop too often already; null if not.
   */
  private roundToStop(vehicle: Vehicle, from: number, onward: number[]): number[] | null {
    if (vehicle.stopTries >= STOP_TRIES) return null;
    const stop = vehicle.stopLink;
    const back = this.net.route(from, (l) => l.id === stop);
    if (!back) return null;
    vehicle.stopTries += 1;
    return [...back, ...onward];
  }

  /** A stop the vehicle will not make now: counted as missed, so that every stop planned is counted once. */
  private giveUpStop(vehicle: Vehicle): void {
    if (vehicle.stopLink < 0) return;
    this.stats.stopsMissed += 1;
    vehicle.stopLink = -1;
  }

  /**
   * Room for `vehicle` in `lane` beside where it is now? `keen` is 0 for a change of choice, up
   * to 1 for one that has to be made now. Returns the vehicle that would be behind, if any, so it
   * can be asked to ease off.
   */
  private roomIn(vehicle: Vehicle, lane: number, keen: number): Room {
    const list = this.lanes[vehicle.link][lane];
    const index = this.firstBeyond(list, vehicle.s);
    const front = list[index];
    const behind = index > 0 ? list[index - 1] : null;
    let ok = true;
    // The one ahead there, if too near: whom it would have to drop back from for there to be room.
    let blocker: Vehicle | null = null;
    // Someone still sliding out of that lane is in it until they are across: as much room to them
    // as to someone behind there going its own speed.
    const margin = gapBehind(FOLLOW, ROOM, keen, 0, vehicle.v);
    if (this.leavingBeside(vehicle.link, lane, vehicle.s - vehicle.length, vehicle.s, margin)) ok = false;
    if (front) {
      if (front.s - front.length - vehicle.s < gapAhead(FOLLOW, ROOM, keen, vehicle.v - front.v)) {
        ok = false;
        blocker = front;
      }
    } else {
      // Nobody ahead in that lane on this link, but the last one out of it may be only just past
      // its end, on any of the links the lane leads into, as far on as one standing there would
      // leave too little room (`lastPast`): no further than the longest vehicle is long, one
      // standing beyond a road cut that far on was missed (review 4's F50). Nobody that far on
      // matters to a driver further back than that.
      const link = this.net.links[vehicle.link];
      const toEnd = link.len - vehicle.s;
      const reach = gapAhead(FOLLOW, ROOM, keen, vehicle.v) - toEnd;
      if (reach > -LONGEST) {
        this.lastPast(link, lane, reach);
        for (let k = 0; k < PAST.length; k += 1) if (toEnd + PAST_AT[k] < gapAhead(FOLLOW, ROOM, keen, vehicle.v - PAST[k].v)) ok = false;
      }
    }
    if (behind) {
      const gap = vehicle.s - vehicle.length - behind.s;
      if (gap < gapBehind(FOLLOW, ROOM, keen, behind.v - vehicle.v, behind.v)) ok = false;
    } else if (this.comingIn(vehicle, vehicle.link, lane, keen)) ok = false;
    // Nor beside someone in a lane that runs together with that one ahead, or that has only just
    // parted from it: they are as good as in it.
    if (ok && (this.mergingBeside(vehicle, lane, keen) || this.partingBeside(vehicle, lane, keen))) ok = false;
    return { ok, behind, blocker };
  }

  /**
   * Whether, with nobody behind a vehicle in `lane` of link `linkId` (its own link, or one whose
   * lanes lie over its own where they part, as far along), someone on a link before is about to
   * come onto that lane too near behind it: cutting in at the very start of a link would leave
   * them no way in.
   */
  private comingIn(vehicle: Vehicle, linkId: number, lane: number, keen: number): boolean {
    const rear = vehicle.s - vehicle.length;
    if (rear >= 40) return false;
    for (const feederId of this.net.links[linkId].prev) {
      const feeder = this.net.links[feederId];
      const c = this.net.connection(feederId, linkId);
      if (!c) continue;
      for (let from = c.lo; from <= c.hi; from += 1) {
        if (lane < this.net.entryFirst(c, from) || lane > this.net.entryLast(c, from)) continue;
        const queue = this.lanes[feederId][from];
        const coming = queue[queue.length - 1];
        if (!coming || coming.route[coming.routeAt] !== linkId || this.laneInto(coming, c, from, 0) !== lane) continue;
        if (rear + (feeder.len - coming.s) < Math.max(FOLLOW.minGap, gapBehind(FOLLOW, ROOM, keen, coming.v - vehicle.v, coming.v))) return true;
      }
    }
    return false;
  }

  /**
   * Whether someone in a lane that springs from the one `lane` does (`Link.twins`) is where
   * `vehicle` would be in `lane`, or too near in front or behind, or about to come onto it from
   * the link before (`comingIn`): passed over, one coming up to a fork moved in, in the lane over
   * the one it went on into, right in front of one a step from the fork that came on at speed.
   */
  private partingBeside(vehicle: Vehicle, lane: number, keen: number): boolean {
    for (const twin of this.net.links[vehicle.link].twins[lane]) {
      // The lane it is in: who is ahead and behind it there it has kept clear of already.
      if (vehicle.s - vehicle.length > twin.until || (twin.link === vehicle.link && twin.lane === vehicle.lane)) continue;
      const list = this.lanes[twin.link][twin.lane];
      const index = this.firstBeyond(list, vehicle.s);
      const front = list[index];
      const behind = index > 0 ? list[index - 1] : null;
      if (front && front.s - front.length - vehicle.s < gapAhead(FOLLOW, ROOM, keen, vehicle.v - front.v)) return true;
      if (behind ? vehicle.s - vehicle.length - behind.s < gapBehind(FOLLOW, ROOM, keen, behind.v - vehicle.v, behind.v) : twin.link !== vehicle.link && this.comingIn(vehicle, twin.link, twin.lane, keen)) return true;
    }
    return false;
  }

  /**
   * Whether, in a lane that runs into the same lane of the next link as `lane` of this one does,
   * someone is where `vehicle` would be if it moved to `lane`, or too near in front or behind:
   * each as far from the lanes' end as the other, they are side by side now and one file there.
   */
  private mergingBeside(vehicle: Vehicle, lane: number, keen: number): boolean {
    const link = this.net.links[vehicle.link];
    const toEnd = link.len - vehicle.s;
    if (toEnd > MERGE.zone) return false;
    const nextId = vehicle.route[vehicle.routeAt];
    if (nextId === undefined) return false;
    const c = this.net.connection(link.id, nextId);
    if (!c || lane < c.lo || lane > c.hi) return false;
    const landed = this.net.landingLane(c, lane);
    for (const otherLinkId of this.net.links[nextId].prev) {
      const otherLink = this.net.links[otherLinkId];
      const oc = this.net.connection(otherLinkId, nextId);
      if (!oc) continue;
      for (let from = oc.lo; from <= oc.hi; from += 1) {
        if (this.net.landingLane(oc, from) !== landed) continue;
        // The lane it would be in has been looked at, and the one it is in it is leaving.
        if (otherLinkId === link.id && (from === lane || from === vehicle.lane)) continue;
        const list = this.lanes[otherLinkId][from];
        for (let k = list.length - 1; k >= 0; k -= 1) {
          const other = list[k];
          const otherToEnd = otherLink.len - other.s;
          if (otherToEnd > toEnd + vehicle.length + 60) break;
          if (other.stoppedUntil >= 0 || other.route[other.routeAt] !== nextId) continue;
          if (otherToEnd <= toEnd) {
            if (toEnd - otherToEnd - other.length < gapAhead(FOLLOW, ROOM, keen, vehicle.v - other.v)) return true;
          } else if (otherToEnd - toEnd - vehicle.length < gapBehind(FOLLOW, ROOM, keen, other.v - vehicle.v, other.v)) return true;
        }
      }
    }
    return false;
  }

  /** The first in `lane` of a vehicle's link whose front is behind the vehicle's rear. */
  private whollyBehind(vehicle: Vehicle, lane: number): Vehicle | null {
    const list = this.lanes[vehicle.link][lane];
    for (let k = this.firstBeyond(list, vehicle.s) - 1; k >= 0; k -= 1) if (list[k].s <= vehicle.s - vehicle.length) return list[k];
    return null;
  }

  private moveToLane(vehicle: Vehicle, lane: number, now: number): void {
    this.carryOver(vehicle);
    this.removeFromLane(vehicle);
    const to = this.lanes[vehicle.link][lane];
    to.splice(this.firstBeyond(to, vehicle.s), 0, vehicle);
    vehicle.fromLane = vehicle.lane;
    vehicle.lane = lane;
    vehicle.slide = 0;
    vehicle.pslide = 0;
    vehicle.letIn = null;
    vehicle.tuck = null;
    vehicle.movingOver = -1;
    // A turn settled among those ahead in the lane it has left says nothing in this one.
    vehicle.slot = -1;
    vehicle.nextChange = now + CHANGE_AGAIN;
    this.addChanging(vehicle);
  }

  private considerLaneChange(vehicle: Vehicle, link: Link, now: number): void {
    vehicle.nextChange = now + 0.5;
    vehicle.backIn = Infinity;
    // Until it is in a lane that keeps it on its way it is ready to wait for room to move over.
    if (link.lanes > 1 && (vehicle.lane < vehicle.laneLo || vehicle.lane > vehicle.laneHi)) vehicle.movingOver = now + 1;
    // Not at the very end of the link: a move there would be a dive past whoever is waiting. Nor
    // before the whole vehicle is on it, where those coming on behind cannot see it.
    if (link.lanes < 2 || vehicle.s > link.len - NO_CHANGE.end || vehicle.s - vehicle.length < NO_CHANGE.start) return;
    if (this.pullIn(vehicle, link, now) || this.passStanding(vehicle, link, now)) return;
    // Must: towards a lane that continues on the route.
    if (vehicle.lane < vehicle.laneLo || vehicle.lane > vehicle.laneHi) {
      // Going round those standing at the kerb: not in behind the next one, where it would only go
      // round them again, while there is a space past them it can come back in to, but on, to that
      // space, slowing for it (`backIn`); with none past the next one, level with a space past one
      // it has gone round, in, slowing for it. Level with any space whatever, a driver that went
      // out to go round the next one came straight back in behind them, three or four times over.
      // Those standing ahead are any standing there, pulled up or queued behind someone who is: a
      // driver that made only for a space past the next one pulled up lost sight of a space past a
      // queue, drove by it and missed its turn.
      let level: number | null = null;
      if (vehicle.laneLo === link.lanes - 1 && vehicle.lane === link.lanes - 2) {
        const ahead = this.standingAhead(vehicle, link, false);
        const to = ahead ? this.spacePast(vehicle, link, ahead) : null;
        // Held out for that space while the lane beside gets it by those standing at the kerb. Where
        // it does not, as behind one standing in the lane beside, it goes by that one in the kerb
        // lane, and round those at the kerb after, if the kerb lane gets it past them (review 2's
        // F22); where neither lane gets it further, it waits where it is.
        if (to !== null && (this.besideClear(vehicle, link, ahead!) || !this.kerbPast(vehicle, link, ahead!))) {
          vehicle.backIn = to;
          return;
        }
        level = this.spaceLevel(vehicle, link);
        if (level !== null) vehicle.backIn = level;
      }
      const step = vehicle.lane < vehicle.laneLo ? 1 : -1;
      const toEnd = link.len - vehicle.s;
      // The nearer the junction, the smaller the gap that will do. Into a space at the kerb it is
      // level with, as small as pulling in to one takes (`pullIn`): slowing for the space's end as
      // for one standing there, it comes to stand nearer that end than a gap it would move over into
      // further from the junction, and waited there, beside the space, until someone went.
      const keen = Math.max(0, Math.min(1, 1 - (toEnd - 60) / (lookDistance(link) * 0.7)));
      const room = this.roomIn(vehicle, vehicle.lane + step, level === null ? keen : 1);
      if (step < 0 && this.boxedIn(vehicle, link) ? this.outFromKerb(vehicle, link, now) : room.ok) {
        this.moveToLane(vehicle, vehicle.lane + step, now);
        // With more lanes still to cross, the next move follows as soon as this one is made.
        vehicle.nextChange = now + LANE_CHANGE_SECONDS + 0.2;
      } else {
        // Running out of road, and going no faster than the lane it wants: ask to be let in. By the
        // one behind it there; or, if that one is alongside and too much faster to drop back for it,
        // as beside a slow file, by the first wholly behind it, who can hold back.
        const alongside = room.behind && room.behind.s > vehicle.s - vehicle.length && room.behind.v >= vehicle.v + TUCK.slower;
        const asked = alongside ? this.whollyBehind(vehicle, vehicle.lane + step) : room.behind;
        // Not one boxed in at the kerb: that asks for itself, of one that can hold back for it (`outFromKerb`).
        if (asked && asked.letIn === null && keen > 0.55 && vehicle.v - asked.v < 4 && !this.boxedIn(vehicle, link)) {
          asked.letIn = vehicle;
          asked.letInUntil = now + 10;
        }
        // And, with the turn coming up, ease off to drop in behind whoever is in the way there.
        if (room.blocker && keen > TUCK.keen && room.blocker.v > vehicle.v - TUCK.slower) {
          vehicle.tuck = room.blocker;
          vehicle.tuckUntil = now + 1;
        }
      }
      return;
    }
    // May: a faster lane within those that still lead the right way.
    if (vehicle.laneLo === vehicle.laneHi) return;
    // Keep the approach lane through the crossing. A driver swapping for
    // a momentary gain here would need to cut across the queue to turn.
    if (link.junction >= 0 && (!link.signal || link.len - vehicle.s < link.hold + vehicle.length)) return;
    // A long vehicle creeping in a signal queue cannot swing its nose
    // into a quicker lane without sweeping the next one as well.
    if (link.signal && vehicle.v < DRIVING.yawSpeed && longSpan(vehicle.halfSpan)) return;
    const desired = link.speed * vehicle.keenness;
    if (vehicle.v > desired * 0.86) return;
    const list = this.lanes[vehicle.link][vehicle.lane];
    const mine = list[this.firstBeyond(list, vehicle.s)];
    // In the kerb lane on the way to its place, it stays there while nothing stands between it and
    // where it may pull up: from a little short of the place. Once it has driven by its place, it
    // goes on like anyone else, round whoever is pulled up ahead.
    const kerb = link.lanes - 1;
    const forPlace = vehicle.stopLink === link.id && vehicle.stopS - vehicle.s > -PAST_PLACE;
    if (forPlace && vehicle.lane === kerb && (!mine || mine.s - mine.length - FOLLOW.minGap >= vehicle.stopS - STOP_REACH)) return;
    // Whoever it is held behind counts, in its own lane or in one that sprang from the same lane as its own.
    const here = Math.min(mine ? follow(FOLLOW, vehicle.v, desired, mine.s - mine.length - vehicle.s, mine.v) : follow(FOLLOW, vehicle.v, desired, Infinity, 0), this.parting(vehicle, link, vehicle.lane, desired));
    let best = -1;
    let bestGain = 0.35;
    for (const step of [-1, 1]) {
      const lane = vehicle.lane + step;
      if (lane < vehicle.laneLo || lane > vehicle.laneHi) continue;
      // Into the kerb lane on the link of its stop only to pull in at a space (`pullIn`): it is where
      // vehicles stand, not a way past those in the lane beside, and once in it a driver would be
      // held behind the next one standing short of its place, and move out again.
      if (lane === kerb && this.stopAhead(vehicle, link)) continue;
      const other = this.lanes[vehicle.link][lane];
      const front = other[this.firstBeyond(other, vehicle.s)];
      const there = Math.min(front ? follow(FOLLOW, vehicle.v, desired, front.s - front.length - vehicle.s, front.v) : follow(FOLLOW, vehicle.v, desired, Infinity, 0), this.parting(vehicle, link, lane, desired));
      if (there - here <= bestGain) continue;
      if (step < 0 && this.boxedIn(vehicle, link) ? this.outFromKerb(vehicle, link, now) : this.roomIn(vehicle, lane, 0).ok) {
        bestGain = there - here;
        best = lane;
      }
    }
    if (best >= 0) this.moveToLane(vehicle, best, now);
  }

  /**
   * How far a driver with a place to pull up at has still to go to it along its way: on the link
   * of its stop, or on one before it where the place is within `PULL_IN.from` of where it is.
   * Infinity where it is further on than that.
   */
  private toPlace(vehicle: Vehicle, link: Link): number {
    if (vehicle.stopLink === link.id) return vehicle.stopS - vehicle.s;
    let gap = link.len - vehicle.s;
    for (let k = vehicle.routeAt; gap < PULL_IN.from && k < vehicle.route.length; k += 1) {
      const id = vehicle.route[k];
      if (id === vehicle.stopLink) return gap + vehicle.stopS;
      gap += this.net.links[id].len;
    }
    return Infinity;
  }

  /**
   * How far on a driver looking for a space at the kerb from the lane beside would stand level with
   * the first one it sees that it fits: between two standing at the kerb, or one of them and an end
   * of the curb, with the gap kept standing at a squeeze (`ROOM.squeeze`) either end; near where it
   * meant to pull up (`STOP_REACH`), within `PULL_IN.see` of its front, far enough on to slow to a
   * stand there, and where a driver may change lane (`NO_CHANGE`). Infinity if none: a space behind
   * someone moving in the kerb lane is theirs to take.
   */
  private spaceAhead(vehicle: Vehicle, link: Link): number {
    const list = this.lanes[link.id][link.lanes - 1];
    const end = Math.min(vehicle.stopTo, link.len);
    // A metre inside the reach `pullIn` takes at either end, and half a metre short of where no lane
    // may be changed: a driver brought to stand level with a space is then still where it may pull in.
    const lo = Math.max(vehicle.stopS - STOP_REACH + 1, Math.max(vehicle.stopFrom, NO_CHANGE.start) + vehicle.length, vehicle.s + (vehicle.v * vehicle.v) / (2 * FOLLOW.brake));
    const hi = Math.min(vehicle.stopS + STOP_REACH - 1, end, link.len - NO_CHANGE.end - 0.5, vehicle.s + PULL_IN.see);
    if (hi < lo) return Infinity;
    const keep = FOLLOW.minGap * (1 - ROOM.squeeze) + PULL_IN.spare;
    let back = -Infinity;
    let open = true;
    for (let k = this.firstBeyond(list, lo - vehicle.length - keep); k <= list.length; k += 1) {
      const other = list[k];
      const front = other ? other.s - other.length - keep : end;
      if (open) {
        const at = Math.min(front, hi);
        if (at >= lo && at - vehicle.length >= back) return at - vehicle.s;
      }
      if (!other || front > hi) return Infinity;
      back = other.s + keep;
      open = other.v < STANDING;
    }
    return Infinity;
  }

  /**
   * Pull in to the kerb from the lane beside it, on the link of its stop, near where it meant to
   * (`STOP_REACH`): at the first space it is level with, which is where the kerb lane beside it has
   * room for it as for a move that has to be made now, with all of it at the curb and room to stop
   * before the curb's end. Its place is then that space, as far on as it takes to stop at the
   * speed it is looking at. Whether it did.
   */
  private pullIn(vehicle: Vehicle, link: Link, now: number): boolean {
    const kerb = link.lanes - 1;
    if (vehicle.stopLink !== link.id || vehicle.lane !== kerb - 1) return false;
    if (vehicle.s < vehicle.stopS - STOP_REACH || vehicle.s - vehicle.length < vehicle.stopFrom) return false;
    const stop = Math.max(vehicle.stopS, vehicle.s + (vehicle.v * vehicle.v) / (2 * FOLLOW.brake));
    if (stop - vehicle.stopS >= STOP_REACH || stop > Math.min(vehicle.stopTo, link.len) || !this.roomIn(vehicle, kerb, 1).ok) return false;
    this.moveToLane(vehicle, kerb, now);
    vehicle.stopS = stop;
    return true;
  }

  /**
   * Go by someone standing at the kerb: a driver in the kerb lane whose way keeps it there, held up
   * behind one pulled up at the kerb that it will not pull up behind itself, moves out to the lane
   * beside to pass, as drivers go round a car stopped at the kerb, where there is a space past them
   * to come back in to (`spacePast`) and the lane beside lets it get by them (`besideClear`). Out
   * there it makes for that space, slowing for it as if behind the one standing beyond it already
   * (`backIn`), and comes back in once level with it, as its way has it (`considerLaneChange`), as
   * a driver pulls in at a space it has seen. Whether it moved.
   */
  private passStanding(vehicle: Vehicle, link: Link, now: number): boolean {
    const kerb = link.lanes - 1;
    if (vehicle.lane !== kerb || vehicle.laneLo < kerb || this.stopAhead(vehicle, link)) return false;
    const standing = this.standingAhead(vehicle, link, true);
    const to = standing ? this.spacePast(vehicle, link, standing) : null;
    if (to === null || !this.besideClear(vehicle, link, standing!)) return false;
    if (!(this.boxedIn(vehicle, link) ? this.outFromKerb(vehicle, link, now) : this.roomIn(vehicle, kerb - 1, 0).ok)) return false;
    this.moveToLane(vehicle, kerb - 1, now);
    vehicle.backIn = to;
    return true;
  }

  /**
   * The next one in the kerb lane ahead of a driver, within `PULL_IN.pass` of its front or beside
   * it, if standing there for the curb: one it may go round. With `pulled`, only one pulled up
   * there: one in the queue behind them will move up when they go. Otherwise one standing in a row
   * with someone there for the curb in it (`forCurb`), the gaps in the row too short to come back
   * in to (`roomToComeIn`). A row with nobody in it there for the curb stands for something else,
   * as at a light, and moves on with it: it is a queue to join, not to go round. Taken for one to
   * go round, a driver whose way needed the kerb lane drove on by a gap behind the last of a queue
   * at a light, and waited at the front of the queue in the lane beside for the light to change.
   */
  private standingAhead(vehicle: Vehicle, link: Link, pulled: boolean): Vehicle | null {
    const list = this.lanes[link.id][link.lanes - 1];
    const at = this.firstBeyond(list, vehicle.s);
    const ahead = list[at];
    if (!ahead || ahead.s - ahead.length - vehicle.s > PULL_IN.pass) return null;
    if (pulled) return pulledUp(ahead) ? ahead : null;
    if (ahead.v >= STANDING) return null;
    const room = roomToComeIn(vehicle);
    let free = ahead.s - ahead.length;
    for (let k = at; k < list.length; k += 1) {
      const one = list[k];
      if (!standsOn(one, link.id) || one.s - one.length - free >= room) return null;
      if (forCurb(one, link.id)) return ahead;
      free = Math.max(free, standsAt(one, link.id));
    }
    return null;
  }

  /**
   * Where the first space past `ahead`, standing at the kerb, ends that a driver going round them
   * can come back in to (`roomToComeIn`) and stop short of the end of (`canStopFor`): the rear of
   * the next one standing in the kerb lane beyond (`standsOn`). Or, where there is room for it
   * before the end of the link, where that room ends: short of the end, and of the rear of anyone
   * standing across the node in a lane the kerb lane runs into, where it must be back in by. Null
   * if there is neither. Made for however near, a space ahead of a driver at speed had it brake its
   * hardest, and come to the space too fast to come in all the same. Given no end to the room
   * before the end of the link, a driver had nothing to slow for until it could change lane again:
   * a truck ran up to the road's speed beside the one it went round and braked its hardest to come
   * back in before its turn, and a bus came to the end too fast to come in, and missed its turn.
   */
  private spacePast(vehicle: Vehicle, link: Link, ahead: Vehicle): number | null {
    const kerb = link.lanes - 1;
    const list = this.lanes[link.id][kerb];
    const room = roomToComeIn(vehicle);
    let free = standsAt(ahead, link.id);
    for (let k = this.firstBeyond(list, ahead.s); k < list.length; k += 1) {
      const next = list[k];
      if (!standsOn(next, link.id)) continue;
      if (next.s - next.length - free >= room && this.canStopFor(vehicle, next.s - next.length)) return next.s - next.length;
      free = Math.max(free, standsAt(next, link.id));
    }
    let end = link.len - MOVE_OVER.short;
    this.lastPast(link, kerb);
    for (let k = 0; k < PAST.length; k += 1) if (PAST[k].v < STANDING) end = Math.min(end, link.len + PAST_AT[k]);
    return free + FOLLOW.minGap + vehicle.length + FOLLOW.minGap <= end ? end : null;
  }

  /**
   * The last vehicle in each lane that `lane` of `link` runs into, the nearest the node, and how far
   * past the end of `link` its rear is, less than nothing where it reaches back across the node:
   * on the next link, and where nobody's front is on that, on the links after it too, as far on as
   * one whose rear is less than `reach` past the node could be. Looked for on the next link alone,
   * one standing across a short one with its front beyond was missed, and the room before it
   * counted to the end of the curb's road (review 2's F24). Into `PAST` and `PAST_AT`.
   */
  private lastPast(link: Link, lane: number, reach = 0): void {
    PAST.length = 0;
    PAST_AT.length = 0;
    this.lastFrom(link, lane, 0, reach);
  }

  private lastFrom(link: Link, lane: number, behind: number, reach: number): void {
    for (const c of link.next) {
      if (lane < c.lo || lane > c.hi) continue;
      const next = this.net.links[c.link];
      // Into the lane it runs into, or one that opens beside that.
      for (let into = this.net.entryFirst(c, lane); into <= this.net.entryLast(c, lane); into += 1) {
        const last = this.lanes[c.link][into][0];
        if (last) {
          PAST.push(last);
          PAST_AT.push(behind + last.s - last.length);
        } else if (behind + next.len < LONGEST + reach) this.lastFrom(next, into, behind + next.len, reach);
      }
    }
  }

  /**
   * Where the space ends that a driver going round those standing at the kerb is level with, its
   * front past one standing there, if it can come back in to it (`roomToComeIn`) and still stop
   * short of its end (`canStopFor`): the rear of the next one standing beyond (`standsOn`). Null if
   * not, or where the kerb lane is clear on to the end of the link. A space whose end it cannot stop
   * short of it has passed: following that end as if behind one standing there, it stood beside the
   * one beyond until someone went.
   */
  private spaceLevel(vehicle: Vehicle, link: Link): number | null {
    const list = this.lanes[link.id][link.lanes - 1];
    const at = this.firstBeyond(list, vehicle.s);
    const past = list[at - 1];
    if (!past || past.v >= STANDING) return null;
    for (let k = at; k < list.length; k += 1) {
      const next = list[k];
      if (!standsOn(next, link.id)) continue;
      const end = next.s - next.length;
      return end - standsAt(past, link.id) >= roomToComeIn(vehicle) && this.canStopFor(vehicle, end) ? end : null;
    }
    return null;
  }

  /**
   * Whether a driver can stop short of `end` ahead of it, braking as hard as it likes to, by the
   * least gap it ever moves over with (`gapAhead` at its keenest): the gap it moves over into a
   * space with (`considerLaneChange`). A space it could stop for only braking its hardest it drives
   * by, for the next or the end of the lane, as a driver does that has come up to a space too fast.
   */
  private canStopFor(vehicle: Vehicle, end: number): boolean {
    return end - gapAhead(FOLLOW, ROOM, 1, 0) - vehicle.s >= (vehicle.v * vehicle.v) / (2 * FOLLOW.brake);
  }

  /**
   * Whether the lane beside the kerb lets a driver get by `standing`, at the kerb: the next one in
   * it ahead, from beside the driver on, is moving, or stands clear beyond where the driver would be
   * once past. Out there behind someone standing, it would only come back in behind the one it went
   * round; and held out there behind one standing in that lane, for a space past one at the kerb a
   * little further on that it could not get to, a driver stood as long as either did, where in the
   * kerb lane it could go by the first and then round the second (review 2's F22).
   */
  private besideClear(vehicle: Vehicle, link: Link, standing: Vehicle): boolean {
    const next = this.nextBeside(vehicle, link);
    return !next || next.v >= STANDING || next.s - next.length - FOLLOW.minGap >= standing.s + FOLLOW.minGap + vehicle.length;
  }

  /**
   * Whether the kerb lane gets a driver in the lane beside past the next one there: short of
   * `standing`, the next one in the kerb lane, it would stand wholly past them, the standing gap
   * either end, to move out ahead of them. Where it would only stand beside them, moving over gets
   * it no further: it would wait behind those at the kerb instead of behind the one beside them.
   */
  private kerbPast(vehicle: Vehicle, link: Link, standing: Vehicle): boolean {
    const next = this.nextBeside(vehicle, link);
    return !!next && standing.s - standing.length - FOLLOW.minGap >= next.s + FOLLOW.minGap + vehicle.length;
  }

  /** The next one in the lane beside the kerb ahead of a driver, from beside it on, not the driver itself. */
  private nextBeside(vehicle: Vehicle, link: Link): Vehicle | undefined {
    const list = this.lanes[link.id][link.lanes - 2];
    let k = this.firstBeyond(list, vehicle.s - vehicle.length);
    if (list[k] === vehicle) k += 1;
    return list[k];
  }

  /**
   * Whether a driver is boxed in at the kerb: standing in the kerb lane, not pulled up itself, close
   * behind the next one there, who stands there for the curb (`forCurb`). It goes on only out into
   * the lane beside.
   */
  private boxedIn(vehicle: Vehicle, link: Link): boolean {
    if (vehicle.lane !== link.lanes - 1 || vehicle.v >= STANDING || vehicle.stoppedUntil >= 0) return false;
    const list = this.lanes[link.id][vehicle.lane];
    const ahead = list[this.firstBeyond(list, vehicle.s)];
    return !!ahead && ahead.v < STANDING && ahead.s - ahead.length - vehicle.s < PULL_IN.pass && forCurb(ahead, link.id);
  }

  /**
   * Whether a driver boxed in at the kerb (`boxedIn`) may pull out into the lane beside now.
   * Standing, it is in no hurry, however near the end of the road: it goes where there is room there
   * for a move it need not make yet (`roomIn`) and all who would come up behind it can fall in
   * behind it braking no harder than they like to (`fallInFor`), as a driver pulling out from a kerb
   * waits for; or, once the one right behind holds back for it, into the gap that one makes, as for
   * a move made now, once that one, following it then as one ahead in its own lane, can fall in
   * behind it so. If neither, once it has stood `PULL_OUT.ask` seconds, it asks the first driver
   * coming up wholly behind it that can hold back for it a little easier than that (`HOLD_BACK`)
   * and is doing no more than `PULL_OUT.slow` to let it out, as drivers let one out from a kerb in
   * slow traffic; past one doing more, nobody is asked. But boxed in behind a bus or shuttle
   * loading (`PULL_OUT.longStands`), it asks those doing more too, and the first of them whose
   * driver would (`courtesy`) lets it out as one in slow traffic does. With nobody letting it out,
   * a driver done loading behind another still loading pulled out only into a gap in a slow
   * stream, which a close one never had: in a made-up corridor of two short curbs, it stood up to
   * 178.5 s. And taking the room of a move as pressing as its distance from the road's end made
   * it, it pulled out in front of one coming up at 11 m/s, which braked at up to 7 m/s². With only
   * a slow driver letting it out, one behind a bus loading for two minutes beside a stream at
   * 11 m/s, too close for a gap it could take calmly, stood till the bus went.
   */
  private outFromKerb(vehicle: Vehicle, link: Link, now: number): boolean {
    const lane = link.lanes - 2;
    const room = this.roomIn(vehicle, lane, 0);
    const holder = room.behind;
    if (holder?.letIn === vehicle) return this.roomIn(vehicle, lane, 1).ok && this.fallInFor(vehicle, link, lane, holder);
    if (room.ok && this.fallInFor(vehicle, link, lane, holder)) return true;
    if (vehicle.stuck < PULL_OUT.ask) return false;
    const kerb = this.lanes[link.id][link.lanes - 1];
    const long = PULL_OUT.longStands.includes(kerb[this.firstBeyond(kerb, vehicle.s)].kind);
    const list = this.lanes[link.id][lane];
    for (let k = this.firstBeyond(list, vehicle.s - vehicle.length) - 1; k >= 0; k -= 1) {
      const other = list[k];
      const atSpeed = other.v > PULL_OUT.slow;
      if (other.letIn === vehicle || (atSpeed && !long)) break;
      if (other.letIn !== null || (atSpeed && other.courtesy >= PULL_OUT.atSpeed) || !this.canHoldBack(other, vehicle, link, HOLD_BACK)) continue;
      other.letIn = vehicle;
      other.letInUntil = now + PULL_OUT.hold;
      break;
    }
    return false;
  }

  /**
   * Whether all who would come up behind a driver at the kerb pulling out into `lane` of `link` now
   * could fall in behind it braking no harder than they like to, following it as one ahead in their
   * own lane once it is out (`canHoldBack`): `behind`, the one behind it in that lane; any behind it
   * still sliding out of that lane, who are in it until they are across; and with nobody behind in
   * that lane on the link, the nearest coming into it from the roads before (`comingUpCalm`). The one
   * behind on the link alone looked at, a driver pulled out 25 m ahead of one coming onto the road
   * at 11.2 m/s, which braked at 5.7 m/s², and 3 m ahead of one sliding out of that lane at 11 m/s,
   * which its own lane's following stopped dead (review 4's F45); and once one held back for it, it
   * went at once, and that one, following it then as one in its own lane, braked at 2.84 m/s² (F46).
   */
  private fallInFor(guest: Vehicle, link: Link, lane: number, behind: Vehicle | null): boolean {
    if (behind && !this.canHoldBack(behind, guest, link, 0)) return false;
    for (const other of this.changing[link.id]) {
      if (other !== guest && other.s <= guest.s - guest.length && this.stillLeaving(other, link.id, lane) && !this.canHoldBack(other, guest, link, 0)) return false;
    }
    return behind !== null || this.comingUpCalm(guest, link, lane, guest.s - guest.length);
  }

  /**
   * Whether the nearest driver coming up into `lane` of `link` from each road before can fall in
   * behind `guest`, whose rear is `ahead` metres past the start of `link`, braking no harder than it
   * likes to: the nearest on each lane leading into it whose way leads there, or, with nobody on
   * that lane, the nearest on the roads before that, as far back as a driver sees (`SEEN`).
   */
  private comingUpCalm(guest: Vehicle, link: Link, lane: number, ahead: number): boolean {
    for (const feederId of link.prev) {
      const feeder = this.net.links[feederId];
      const c = this.net.connection(feederId, link.id);
      if (!c) continue;
      for (let from = c.lo; from <= c.hi; from += 1) {
        if (lane < this.net.entryFirst(c, from) || lane > this.net.entryLast(c, from)) continue;
        const queue = this.lanes[feederId][from];
        let seen = false;
        for (let k = queue.length - 1; k >= 0 && !seen; k -= 1) {
          const coming = queue[k];
          const gap = ahead + feeder.len - coming.s;
          if (gap > SEEN) break;
          const into = this.net.leadsTo(feeder, from, coming.route[coming.routeAt]);
          if (into?.link !== link.id || this.laneInto(coming, into, from, 0) !== lane) continue;
          seen = true;
          if (!fallsInBehind(FOLLOW, coming.v, link.speed * coming.keenness, gap, guest.v)) return false;
        }
        if (!seen && !queue.length && ahead + feeder.len < SEEN && !this.comingUpCalm(guest, feeder, from, ahead + feeder.len)) return false;
      }
    }
    return true;
  }

  /**
   * Whether `other`, wholly behind `guest` in the lane beside it, can fall in behind it braking no
   * harder than it likes to (`fallsInBehind`), following it as though it were ahead in its own lane,
   * `easier` m/s² easier than that, as one holding back for it does (`letIn`).
   */
  private canHoldBack(other: Vehicle, guest: Vehicle, link: Link, easier: number): boolean {
    return fallsInBehind(FOLLOW, other.v, link.speed * other.keenness, guest.s - guest.length - other.s, guest.v, easier);
  }

  /**
   * How far a driver can go on in the lane it is in before it is too late to move over to one that
   * keeps it on its way: to the end of the link from which its lane no longer leads that way.
   * Infinity if the lane leads its way as far as it plans its lanes (`lookDistance`), or its way
   * ends, or runs to a place at the curb that it can still pull up at, which is pulled in at by its
   * own rule (`PULL_IN`), or where it is too late is a link of one lane, with no other to move to.
   */
  private toLastPlace(vehicle: Vehicle, link: Link): number {
    let lane = vehicle.lane;
    let from = link;
    let toEnd = link.len - vehicle.s;
    const look = lookDistance(link);
    for (let k = 0; toEnd <= look; k += 1) {
      const nextId = vehicle.route[vehicle.routeAt + k];
      if (nextId === undefined || (from.id === vehicle.stopLink && (k > 0 || this.stopAhead(vehicle, link)))) return Infinity;
      const c = this.net.connection(from.id, nextId);
      if (!c) return Infinity;
      if (lane < c.lo || lane > c.hi) {
        // A short road after the lights is already the turning area.
        // Sort before the signal so the turn starts in its own lane.
        if (k && c.crossing && c.turn < -RUNS_ON && from.prev.length === 1) {
          const before = this.net.links[from.prev[0]];
          if (before.signal && before.lanes === from.lanes && before.next.length === 1) return toEnd - from.len - before.hold;
        }
        // On a short piece of road inside a junction a turn is made from any lane (`lanesFor`).
        if (from.len >= JUNCTION_LENGTH || from.pointed) return from.lanes > 1 ? toEnd : Infinity;
        lane = Math.min(c.hi, Math.max(c.lo, lane));
      }
      lane = this.laneInto(vehicle, c, lane, k);
      from = this.net.links[nextId];
      toEnd += from.len;
    }
    return Infinity;
  }

  /**
   * As a vehicle leaves a link: keep it, the lane held on it and the lane it came onto it in, for
   * as long as the lane's path where the vehicle's rear is can depend on them.
   */
  private remember(vehicle: Vehicle, link: Link): void {
    const links = this.net.links;
    const trail = vehicle.trail;
    trail.unshift(link.id);
    vehicle.trailLanes.unshift(vehicle.lane);
    vehicle.trailEntered.unshift(vehicle.entered);
    // How far behind its front bumper that is.
    const reach = vehicle.rearAxle + vehicle.halfSpan + PATH_RANGE;
    let keep = 0;
    let back = 0;
    while (keep < trail.length && back < reach) {
      back += links[trail[keep]].len;
      keep += 1;
    }
    keep = Math.min(keep + 1, DRIVING.trail);
    if (trail.length > keep) {
      trail.length = keep;
      vehicle.trailLanes.length = keep;
      vehicle.trailEntered.length = keep;
    }
  }

  /**
   * As a vehicle leaves a link, or sets off for another lane, with a change of lane not yet made
   * at the start of this step: note how far it then was from the lane it was making for, to be
   * made up over the rest of the time that change would have taken. Without this it would be in
   * that lane at once.
   */
  private carryOver(vehicle: Vehicle): void {
    if (vehicle.pslide >= 1 || vehicle.fromLane === vehicle.lane) return;
    const apart = this.poser.apart(vehicle);
    const left = 1 - smooth(vehicle.pslide);
    // With one already being made up, the two together, as one that is as far through as this.
    const old = vehicle.pcarry < 1 && left > 1e-6 ? Math.min(1, (1 - smooth(vehicle.pcarry)) / left) : 0;
    vehicle.carryX = apart.x + vehicle.carryX * old;
    vehicle.carryY = apart.y + vehicle.carryY * old;
    vehicle.carryZ = apart.z + vehicle.carryZ * old;
    vehicle.carryGoingX = apart.goingX + vehicle.carryGoingX * old;
    vehicle.carryGoingY = apart.goingY + vehicle.carryGoingY * old;
    vehicle.carryGoingZ = apart.goingZ + vehicle.carryGoingZ * old;
    vehicle.carrySlide = vehicle.slide;
    vehicle.pcarry = vehicle.pslide;
  }

  /**
   * For a vehicle whose lane's path is no longer the one it was on a step ago, that one having
   * been laid for a turn it has not made: note how far apart the two are where its rear axle then
   * was (`had` is where the old one had it), to be made up over the time a change of lane takes.
   * Without this it would be on the new path at once.
   */
  private carryFrom(vehicle: Vehicle, had: Carried): void {
    const has = this.poser.rearWas(vehicle);
    // With one already being made up, what is left of that and this together, as one just begun.
    const old = vehicle.pcarry < 1 ? 1 - smooth(vehicle.pcarry) : 0;
    vehicle.carryX = had.x - has.x + vehicle.carryX * old;
    vehicle.carryY = had.y - has.y + vehicle.carryY * old;
    vehicle.carryZ = had.z - has.z + vehicle.carryZ * old;
    vehicle.carryGoingX = had.goingX - has.goingX + vehicle.carryGoingX * old;
    vehicle.carryGoingY = had.goingY - has.goingY + vehicle.carryGoingY * old;
    vehicle.carryGoingZ = had.goingZ - has.goingZ + vehicle.carryGoingZ * old;
    vehicle.pcarry = 0;
    vehicle.carrySlide = this.dt / LANE_CHANGE_SECONDS;
  }
}

/** Standing at the kerb where it planned to pull up, making its stop. */
const pulledUp = (vehicle: Vehicle): boolean => vehicle.stoppedUntil >= 0 && vehicle.stopLink === vehicle.link;

/**
 * Whether one in the kerb lane of `link` stands there or will: standing, pulled up or queued, or on
 * its way to a place at the kerb it can still pull up at (`stopEnd`). One going on along the kerb
 * lane leaves the space behind it, and so does one driven by its place: counted to stand while it
 * had a place on the link, one going on round again held back a space it would never take (review
 * 4's F51, and review 2's F27).
 */
const standsOn = (vehicle: Vehicle, link: number): boolean => vehicle.v < STANDING || (vehicle.stopLink === link && vehicle.stoppedUntil < 0 && vehicle.s < stopEnd(vehicle));

/**
 * How far along the link one standing in its kerb lane stands, or will (`standsOn`): one on its way
 * to a place, somewhere between where it is and there, however slowly it goes. Counted where it was
 * while it crept in at under `STANDING`, a driver went out round one pulled up for the space past
 * it and came back in behind it once it moved on (review 2's F27).
 */
const standsAt = (vehicle: Vehicle, link: number): number => (vehicle.stoppedUntil < 0 && forCurb(vehicle, link) ? Math.max(vehicle.s, vehicle.stopS) : vehicle.s);

/** How far along its link a vehicle with a place there can pull up no further than: `STOP_REACH` past the place, or the end of the curb. */
const stopEnd = (vehicle: Vehicle): number => Math.min(vehicle.stopS + STOP_REACH, vehicle.stopTo);

/**
 * Where a vehicle is across its link, in lanes, `later` (a share of a whole change) further through
 * any change of lane it is making than it is now: its lane, or part way to it from the one it is
 * leaving, as it is drawn (`VehiclePoser`).
 */
const across = (vehicle: Vehicle, later: number): number => (vehicle.fromLane === vehicle.lane ? vehicle.lane : vehicle.fromLane + (vehicle.lane - vehicle.fromLane) * smooth(vehicle.slide + later));

/**
 * Whether two vehicles on a link are, `later` further through any change of lane they are making,
 * near enough across it that the one behind would run into the other: not clear of each other to
 * one side (`CLEAR_OF_LANE`).
 */
const inLine = (a: Vehicle, b: Vehicle, later: number): boolean => Math.abs(across(a, later) - across(b, later)) < CLEAR_OF_LANE;

/**
 * At how many of the moves from this step's on two vehicles on a link will still be in line
 * (`inLine`), each going on across as it is, a step's worth of its change of lane a step: up to
 * and including the last such. None if they are clear of each other at every one.
 */
const stepsInLine = (a: Vehicle, b: Vehicle, dt: number): number => {
  const step = dt / LANE_CHANGE_SECONDS;
  let steps = 0;
  for (let k = 0; ; k += 1) {
    if (inLine(a, b, k * step)) steps = k + 1;
    if (a.slide + k * step >= 1 && b.slide + k * step >= 1) return steps;
  }
};

/**
 * Whether one in the kerb lane of `link` is there for the curb: pulled up at it, or with its place
 * at it still ahead of it (`PAST_PLACE`). Whoever stands behind them moves up only when they go.
 */
const forCurb = (vehicle: Vehicle, link: number): boolean => vehicle.stopLink === link && (vehicle.stoppedUntil >= 0 || vehicle.stopS - vehicle.s > -PAST_PLACE);

/**
 * The room a driver going round those pulled up at the kerb needs in a space between them to come
 * back in to: a standing gap at a squeeze past the one before, as a space to pull in to has
 * (`spaceAhead`), its own length, and room to stop behind the one beyond coming in at the speed
 * drivers look for a space at (`PULL_IN.speed`), which it slows to for the space (`backIn`).
 */
const roomToComeIn = (vehicle: Vehicle): number => FOLLOW.minGap * (1 - ROOM.squeeze) + PULL_IN.spare + vehicle.length + stoppingDistance(FOLLOW, PULL_IN.speed) + FOLLOW.minGap;

/** Whether a vehicle has room to move into a lane (`roomIn`), and who would be behind it there and in its way ahead. */
interface Room {
  ok: boolean;
  behind: Vehicle | null;
  blocker: Vehicle | null;
}

const FREE: { readonly gap: number; readonly v: number; readonly accel?: number } = { gap: Infinity, v: 0 };
/** What a vehicle has for its bends until it is on the road. */
const NO_BENDS = new Float32Array(2).fill(Infinity);
/** Where a vehicle with no way of its own goes on to: scratch for `readBends`. */
const WAY_ON: number[] = [];



const RUN = { t: 0, v: 0 };
/** Scratch for `setLaneRange`. */
const LANES: Lanes = { lo: 0, hi: 0, again: Infinity };
/** The links ahead of a vehicle as far as where its lane runs together with another, and its lane on each: scratch for `merging`. */
const OWN_LINK: number[] = [];
/** The last vehicles past a node and where their rears are: scratch for `lastPast`. */
/** How far past the end of its link a driver sees whoever is ahead of it, metres (`beyond`). */
const SEEN = 260;
const BUMPER = { x: 0, y: 0, z: 0, heading: 0 };

/**
 * How fast a vehicle can come onto the roads `room` metres behind one doing `leadV`: as fast as it
 * is going or as it can and still fall in behind them braking no harder than it likes to, with a
 * standing gap and 0.9 s at that speed to them; less than nothing where it cannot (`enter`).
 */
const fallInAt = (vehicle: Vehicle, desired: number, room: number, leadV: number): number => {
  const v = fallInSpeed(FOLLOW, desired, room, leadV, vehicle.v);
  return v >= 0 && room >= FOLLOW.minGap + v * 0.9 ? v : -1;
};

const PAST: Vehicle[] = [];
const PAST_AT: number[] = [];
/** The longest vehicle on the roads, metres. */
const LONGEST = Math.max(...Object.values(VEHICLE_LENGTH));


