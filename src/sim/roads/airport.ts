// Traffic the airport itself makes: cars, taxis and shuttles that come in off the freeways to set
// someone down at Departures or pick someone up at Arrivals and then leave, and cars that park in
// the airport's car parks or come out of them (car-parks.ts).

import { alongLine, pointAlong } from '../../shared/curbs.ts';
import type { Curb, IndoorFloor, RoadEdge, Stand } from '../../shared/layout.ts';
import type { FlightBook } from '../airside/flights.ts';
import type { PassengerHalls } from '../terminal/passenger-halls.ts';
import { type CarPark, roadsAt } from './car-parks.ts';
import { FlightCurbDemand } from './flight-curbs.ts';
import { NO_CHANGE, drivable, lanesFor, lookDistance, type Lanes } from './lane-choice.ts';
import { dueIn } from '../behaviour/arrivals/rates.ts';
import { CONFIG } from '../config.ts';
import type { Rng } from '../rng.ts';
import { hourlyShare, paintFor } from './demand.ts';
import type { Link, RoadNet } from './net.ts';
import { VEHICLE_LENGTH, type RoadTraffic, type Vehicle, type VehicleKind } from './traffic.ts';

/** What a vehicle on an airport errand is doing; kept in `vehicle.purpose`. */
export const PURPOSE = { through: 0, dropOff: 1, pickUp: 2, toGarage: 3, fromGarage: 4 } as const;

/** Vehicles an hour at the busiest time of day, for each kind of errand. */
const PEAK = { dropOff: 620, pickUp: 560, toGarage: 300, fromGarage: 280 } as const;

const CURB_KINDS: [VehicleKind, number][] = [['car', 44], ['suv', 26], ['taxi', 17], ['shuttle', 8], ['van', 4], ['bus', 1]];
const PARKING_KINDS: [VehicleKind, number][] = [['car', 58], ['suv', 36], ['van', 6]];

/** A stretch of curb must be at least this long to be worth pulling up at. */
const CURB_LENGTH = 45;
/** Nobody means to pull up within this much of the start of a stretch of curb, metres, or of its end: at the start the longest vehicle that pulls up at one, 12 m, and a little more. */
const CURB_IN = 14;
const CURB_OUT = 10;
/**
 * How far short of its road's end a curb stops where its kerb lane is the way on (`kerbWayOn`), metres: room for the
 * longest vehicle on the roads, going on in the kerb lane, to get by the last one pulled up there and back into the
 * lane before the road ends, as a driver goes round one stopped at the kerb: its own length with the gap kept standing
 * either side of it, short of where the last change of lane before a road's end is made.
 */
export const CLEAR_END = Math.max(...Object.values(VEHICLE_LENGTH)) + 2 * CONFIG.driving.follow.minGap + CONFIG.driving.moveOver.short;
/**
 * How far past its road's start a curb begins, metres: far enough for whoever comes on in the kerb lane behind the
 * first one pulled up there to stand wholly on the road, clear of the junction behind it, and as far again as a
 * driver's rear must be onto a road before it steers out round someone (`NO_CHANGE`).
 */
export const CLEAR_START = Math.max(...Object.values(VEHICLE_LENGTH)) + CONFIG.driving.follow.minGap + NO_CHANGE.start;

/** Where along a curb link vehicles pull up (`curbStretch`). */
export interface CurbStretch {
  /** From how far along the link to how far a vehicle may mean to pull up. */
  from: number;
  to: number;
  /** From how far along it to how far the whole of a vehicle has to be when it does: the curb. */
  lo: number;
  hi: number;
}

/**
 * Whether vehicles may pull up at a link's kerb, of the roads `edges`: it has two lanes or more and
 * the layout marks its road a curb (curbs.ts). Where a curb's stretch is (`curbStretch`) is a matter
 * of the roads' lanes as well.
 */
export const curbRoads = (edges: readonly RoadEdge[]) => (link: Link): boolean => !!edges[link.edge].curb && link.lanes >= 2;

/** A curb link, where along it vehicles pull up, and the terminal building whose curb it is, by its place in the map's list. */
export interface CurbLink extends CurbStretch {
  link: Link;
  building: number;
}

export interface AirportTrafficStats {
  /** Vehicles that pulled up at the curb, not just set out to. */
  dropOffs: number;
  pickUps: number;
  /** Vehicles that drove into a car park, and that came out of one. */
  intoGarages: number;
  outOfGarages: number;
  /**
   * Errands whose vehicle found no room on the road where it starts and waited there, first come
   * first served: at a way onto the map, the tail of a queue beyond it, or at a car park's way out,
   * inside it. The longest any has waited, seconds, those still waiting included; and the most
   * waiting at one place at once.
   */
  waited: number;
  longestWait: number;
  mostWaiting: number;
  /** Errands given up because as many as `CONFIG.roadDemand.queueBeyond` were waiting where they would start. */
  turnedAway: number;
  /** Errands that had nowhere to go: no curb or car park the roads reach, or no way on from it. */
  noWay: number;
}

/** A car park the roads reach, with its ways in, or one they leave, with its ways out. */
export interface CarParkWays {
  park: CarPark;
  ways: Link[];
}

/** An errand's vehicle waiting for room where it starts, and since when. */
interface Waiting {
  vehicle: Vehicle;
  since: number;
}

/** The most that wait for room where they start, at one place: more are given up. */
const QUEUE_BEYOND = CONFIG.roadDemand.queueBeyond;

export class AirportTraffic {
  readonly stats: AirportTrafficStats = { dropOffs: 0, pickUps: 0, intoGarages: 0, outOfGarages: 0, waited: 0, longestWait: 0, mostWaiting: 0, turnedAway: 0, noWay: 0 };
  /** Multiplies every volume; 1 is a normal day. */
  scale = 1;
  readonly departuresCurbs: Link[];
  readonly arrivalsCurbs: Link[];
  /** Each curb link's stretch and terminal, by link: see `curbStretch`. */
  private readonly curbs = new Map<number, CurbLink>();
  private readonly net: RoadNet;
  private readonly rng: Rng;
  private flights: FlightCurbDemand | null = null;
  /** Vehicles per hour requested at the two curbs, including the current traffic scale. */
  readonly curbDemandPerHour = { dropOff: 0, pickUp: 0 };
  /** The ways onto the map the airport's traffic comes in by, mostly the freeways, each with how much of it does; and whether a link is a way off it. */
  readonly ways: { link: Link; weight: number }[];
  readonly out: (link: Link) => boolean;
  /** The car parks drivers park in, each with the ways in that every way onto the map leads to; and those they come out of, each with the ways out that lead to a way off it. */
  readonly parksIn: CarParkWays[] = [];
  readonly parksOut: CarParkWays[] = [];
  /** Every car park's ways in, for counting those who drive in. */
  private readonly intoParks = new Set<number>();
  private readonly routes = new Map<string, number[] | null>();
  private readonly owed = { dropOff: 0, pickUp: 0, toGarage: 0, fromGarage: 0 };
  /** Errands' vehicles waiting for room where they start, by the link they start on, the first come first. */
  private readonly waiting = new Map<number, Waiting[]>();

  /**
   * `edges` are the roads the network was made from, with their curbs (`RoadEdge.curb`); `atEdge`
   * says whether a point is where the mapped area ends; `parks` are the car parks (`carParks`).
   */
  constructor(net: RoadNet, edges: readonly RoadEdge[], rng: Rng, atEdge: (x: number, y: number) => boolean, parks: readonly CarPark[]) {
    this.net = net;
    this.rng = rng;
    const start = (l: Link): [number, number] => [l.pts[0], l.pts[1]];
    const end = (l: Link): [number, number] => [l.pts[l.pts.length - 3], l.pts[l.pts.length - 2]];
    // People come to the airport mostly by freeway.
    this.ways = net.links
      .filter((l) => l.enters && atEdge(...start(l)) && (l.cls === 'motorway' || l.cls === 'primary'))
      .map((link) => ({ link, weight: link.lanes * (link.cls === 'motorway' ? 6 : 1) }));
    this.out = (l) => l.exits && atEdge(...end(l)) && (l.cls === 'motorway' || l.cls === 'primary' || l.cls === 'motorway_link');
    // The curbs the layout marks on the roads (curbs.ts), each in the direction it is driven.
    const stops = curbRoads(edges);
    const curbsOn = (floor: IndoorFloor): Link[] =>
      net.links.filter((l) => {
        const curb = edges[l.edge].curb;
        if (!stops(l) || curb?.floor !== floor) return false;
        const stretch = curbStretch(net, l, kerbAlong(l, edges[l.edge], curb), { stops });
        if (stretch) this.curbs.set(l.id, { link: l, building: curb.building, ...stretch });
        return stretch !== null;
      });
    this.departuresCurbs = curbsOn('departures');
    this.arrivalsCurbs = curbsOn('arrivals');
    // Signed as curbs: drivers going on choose their lanes knowing where vehicles stand to load
    // (lane-choice.ts). Marked once all are found, as where a curb may be is a matter of the
    // roads' lanes alone, not of the curbs found before it (`kerbWayOn`).
    for (const { link, lo } of this.curbs.values()) net.markCurb(link.id, lo);
    // A car park is parked in where every way onto the map leads to one of its ways in, and come
    // out of where one of its ways out leads to a way off the map.
    const fromEach = this.ways.map((w) => reached(net, [w.link.id], (l) => l.next.map((c) => c.link)));
    const toOut = reached(net, net.links.filter(this.out).map((l) => l.id), (l) => l.prev);
    for (const park of parks) {
      const { ending, starting } = roadsAt(net, park);
      const waysIn = ending.filter((l) => fromEach.every((seen) => seen.has(l.id)));
      const waysOut = starting.filter((l) => toOut.has(l.id));
      if (waysIn.length) this.parksIn.push({ park, ways: waysIn });
      if (waysOut.length) this.parksOut.push({ park, ways: waysOut });
      for (const l of waysIn) this.intoParks.add(l.id);
    }
  }

  /** Drive the terminal curbs from the flight book when running with the airfield. */
  connectFlights(book: FlightBook, stands: readonly Stand[], plan: PassengerHalls): void {
    this.flights = new FlightCurbDemand(book, stands, this.net, this.curbLinks('departures'), this.curbLinks('arrivals'), plan);
  }

  /** The curb links of a floor, each with where along it vehicles pull up and the terminal it serves. */
  curbLinks(floor: IndoorFloor): CurbLink[] {
    return (floor === 'departures' ? this.departuresCurbs : this.arrivalsCurbs).map((l) => this.curbs.get(l.id)!);
  }

  private route(from: number, goal: number | ((l: Link) => boolean)): number[] | null {
    if (typeof goal !== 'number') return this.net.route(from, goal);
    const key = `${from}>${goal}`;
    let found = this.routes.get(key);
    if (found === undefined) {
      found = this.net.route(from, (l) => l.id === goal);
      this.routes.set(key, found);
    }
    return found;
  }

  /**
   * The way from a link into a car park: by whichever of its ways in the driver comes to first of
   * those it can drive to for the changes of lane they ask (`drivable`), or the first it comes to
   * where it can drive to none.
   */
  private routeIn(from: number, park: CarParkWays): number[] | null {
    const key = `${from}>${this.parksIn.indexOf(park)} in`;
    const known = this.routes.get(key);
    if (known !== undefined) return known;
    const left = new Set(park.ways);
    let first: number[] | null = null;
    let found: number[] | null = null;
    while (left.size && !found) {
      const way = this.net.route(from, (l) => left.has(l));
      if (!way) break;
      first ??= way;
      if (drivable(this.net, from, way)) found = way;
      left.delete(this.net.links[way[way.length - 1]]);
    }
    found ??= first;
    this.routes.set(key, found);
    return found;
  }

  private pickWay(): Link {
    return this.rng.weighted(this.ways, (w) => w.weight).link;
  }

  /** One of the car parks `list` (`parksIn`, `parksOut`), chosen by its floor: the bigger one has the more cars coming and going. */
  pickPark(list: readonly CarParkWays[]): CarParkWays {
    return this.rng.weighted(list, (p) => p.park.size);
  }

  /**
   * Draw one errand, if there is somewhere for it to go, and set it on its way: onto the road where
   * it starts if there is room there, and if not, once there is (`comeOn`). Whether there was a way.
   */
  private start(traffic: RoadTraffic, errand: keyof typeof PEAK, now: number): boolean {
    const rng = this.rng;
    let vehicle: Vehicle;
    if (errand === 'dropOff' || errand === 'pickUp') {
      const curbs = errand === 'dropOff' ? this.departuresCurbs : this.arrivalsCurbs;
      if (!curbs.length || !this.ways.length) return false;
      const way = this.pickWay();
      const curb = this.flights ? this.flights.pick(errand, rng, this.boundFor(traffic)) : rng.pick(curbs);
      const inbound = this.route(way.id, curb.id);
      const outbound = inbound && this.route(curb.id, this.out);
      if (!inbound || !outbound) return false;
      const kind = rng.weighted(CURB_KINDS, (k) => k[1])[0];
      vehicle = traffic.make(rng, kind, paintFor(rng, kind), way.id, [...inbound, ...outbound], way.speed * 0.9);
      vehicle.purpose = errand === 'dropOff' ? PURPOSE.dropOff : PURPOSE.pickUp;
      // Setting down is quick; someone waiting for a passenger with bags takes longer.
      const dwell = errand === 'dropOff' ? rng.range(25, 75) : rng.range(35, 120);
      const at = this.curbs.get(curb.id)!;
      traffic.planStop(vehicle, curb.id, rng.range(at.from, at.to), kind === 'bus' || kind === 'shuttle' ? dwell + 40 : dwell, [at.lo, at.hi]);
    } else if (errand === 'toGarage') {
      if (!this.parksIn.length || !this.ways.length) return false;
      const way = this.pickWay();
      const inbound = this.routeIn(way.id, this.pickPark(this.parksIn));
      if (!inbound) return false;
      const kind = rng.weighted(PARKING_KINDS, (k) => k[1])[0];
      vehicle = traffic.make(rng, kind, paintFor(rng, kind), way.id, inbound, way.speed * 0.9);
      vehicle.purpose = PURPOSE.toGarage;
    } else {
      if (!this.parksOut.length) return false;
      const from = rng.pick(this.pickPark(this.parksOut).ways);
      const outbound = this.route(from.id, this.out);
      if (!outbound) return false;
      const kind = rng.weighted(PARKING_KINDS, (k) => k[1])[0];
      vehicle = traffic.make(rng, kind, paintFor(rng, kind), from.id, outbound, 3);
      vehicle.purpose = PURPOSE.fromGarage;
    }
    this.comeOn(traffic, vehicle, now);
    return true;
  }

  /**
   * Put an errand's vehicle on the road where it starts, or have it wait there for room behind
   * any waiting already, as a driver joins a moment later behind one that has just come on; given
   * up where as many are waiting as the road ahead of them could ever be short of
   * (`QUEUE_BEYOND`).
   */
  private comeOn(traffic: RoadTraffic, vehicle: Vehicle, now: number): void {
    let queue = this.waiting.get(vehicle.link);
    if (!queue && traffic.enter(vehicle)) {
      this.cameOn(vehicle);
      return;
    }
    if (queue && queue.length >= QUEUE_BEYOND) {
      this.stats.turnedAway += 1;
      return;
    }
    if (!queue) this.waiting.set(vehicle.link, (queue = []));
    queue.push({ vehicle, since: now });
    this.stats.waited += 1;
    this.stats.mostWaiting = Math.max(this.stats.mostWaiting, queue.length);
  }

  /** Let on those waiting for room where they start, first come first, while there is room. */
  private letOn(traffic: RoadTraffic, now: number): void {
    for (const [link, queue] of this.waiting) {
      while (queue.length && traffic.enter(queue[0].vehicle)) {
        const { vehicle, since } = queue.shift()!;
        this.stats.longestWait = Math.max(this.stats.longestWait, now - since);
        this.cameOn(vehicle);
      }
      if (queue.length) this.stats.longestWait = Math.max(this.stats.longestWait, now - queue[0].since);
      else this.waiting.delete(link);
    }
  }

  private cameOn(vehicle: Vehicle): void {
    if (vehicle.purpose === PURPOSE.fromGarage) this.stats.outOfGarages += 1;
  }

  /** How many errands' vehicles are waiting for room where they start. */
  get waitingNow(): number {
    let n = 0;
    for (const queue of this.waiting.values()) n += queue.length;
    return n;
  }

  /** How many vehicles are on their way to pull up at a link, or standing there, or waiting to come onto the roads to: by link. */
  private boundFor(traffic: RoadTraffic): (link: Link) => number {
    const bound = new Map<number, number>();
    const count = (v: Vehicle): void => {
      if (v.stopLink >= 0 && !v.gone) bound.set(v.stopLink, (bound.get(v.stopLink) ?? 0) + 1);
    };
    for (const v of traffic.vehicles) count(v);
    for (const queue of this.waiting.values()) for (const w of queue) count(w.vehicle);
    return (link) => bound.get(link.id) ?? 0;
  }

  /** A vehicle has pulled up where it planned to. */
  arrived(vehicle: Vehicle): void {
    if (vehicle.purpose === PURPOSE.dropOff) this.stats.dropOffs += 1;
    else if (vehicle.purpose === PURPOSE.pickUp) this.stats.pickUps += 1;
  }

  /** A vehicle has driven off the end of the road: off the map, or into a car park. */
  left(vehicle: Vehicle): void {
    if (vehicle.purpose === PURPOSE.toGarage && this.intoParks.has(vehicle.link)) this.stats.intoGarages += 1;
  }

  step(traffic: RoadTraffic, dt: number, now: number, secondsOfDay: number): void {
    const share = hourlyShare(secondsOfDay) * this.scale;
    this.flights?.update(now);
    this.letOn(traffic, now);
    for (const errand of Object.keys(PEAK) as (keyof typeof PEAK)[]) {
      let rate = PEAK[errand] * share;
      if (errand === 'dropOff' || errand === 'pickUp') {
        if (this.flights) rate = this.flights.perHour[errand] * this.scale;
        this.curbDemandPerHour[errand] = rate;
      }
      this.owed[errand] += dueIn(rate, dt);
      let tries = 0;
      while (this.owed[errand] >= 1 && tries < 2) {
        tries += 1;
        this.owed[errand] -= 1;
        if (!this.start(traffic, errand, now)) this.stats.noWay += 1;
      }
    }
  }
}

/**
 * Where along a curb link vehicles pull up: null where there is too little of it to be worth
 * pulling up at. `kerb` is the stretch of the link that runs beside the terminal (`kerbAlong`).
 * There is no curb where the curb lane lies under a lane of another road, one that has just
 * parted from it or is about to run into it: whoever stood there would stand in that road's way.
 * Of what is left, the ends of the road are kept clear, as a real curb's are at a junction: its
 * start (`CLEAR_START`), and its end where the kerb lane is the way on (`CLEAR_END`), counting
 * roads further on that vehicles may pull up at (`stops`); with `clear` false, not.
 * A vehicle pulls up only with the whole of it on the curb (`Vehicle.stopFrom`, `Vehicle.stopTo`),
 * a little short of where it meant to behind another as often as not, or a little past it, and
 * nobody means to pull up nearer the curb's start than the longest vehicle is long.
 */
export function curbStretch(net: RoadNet, link: Link, kerb: readonly [number, number] = [0, link.len], { clear = true, stops = NO_STOPS }: { clear?: boolean; stops?: (link: Link) => boolean } = {}): CurbStretch | null {
  const [own, until] = net.ownStretch(link, link.lanes - 1);
  const start = Math.max(0, own, kerb[0]);
  const end = Math.min(link.len, until, kerb[1]);
  if (places(link, start, end).length < CURB_LENGTH - CURB_IN - CURB_OUT) return null;
  const lo = clear ? Math.max(start, CLEAR_START) : start;
  const hi = clear ? Math.min(end, kerbWayOn(net, link, stops) ? link.len - CLEAR_END : Infinity) : end;
  const { from, to } = places(link, lo, hi);
  return to >= from ? { from, to, lo, hi } : null;
}

/** Where along a link vehicles may mean to pull up at a curb from `lo` to `hi` along it, and how long a stretch that is. */
function places(link: Link, lo: number, hi: number): { from: number; to: number; length: number } {
  const from = lo + CURB_IN;
  const to = hi < link.len ? Math.min(link.len - CURB_OUT, hi - 3) : link.len - CURB_OUT;
  return { from, to, length: to - from };
}

/**
 * The stretch of a link that runs beside the terminal whose curb its road is, from how far along
 * it to how far: the curb's stretch of the line the map draws (`Curb.from`, `Curb.to`), each end
 * where the link's own line passes it. Its lanes may have been moved a little from the map's line,
 * and the line made longer or shorter in one part of it and not another.
 */
export function kerbAlong(link: Link, edge: RoadEdge, curb: Curb): readonly [number, number] {
  const { pts } = edge.mapped ?? edge;
  const [a, b] = [curb.from, curb.to].map((s) => alongLine(link.pts, ...pointAlong(pts, s)));
  return [Math.min(a, b), Math.max(a, b)];
}

/** No road further on is pulled up at (`kerbWayOn`). */
const NO_STOPS = (): boolean => false;

/**
 * Whether a link's kerb lane is the way on from it: at its end the only one of its lanes that keeps a driver on some
 * way from there (`lanesFor`), to a road that leaves from that lane, or to a lane further on that alone leads to one,
 * or to a road further on that vehicles may pull up at (`stops`), which a driver with a place there comes to in the
 * lane beside its kerb lane; as far ahead as drivers sort into lane (`lookDistance`). A matter of the roads' lanes and
 * which roads have curbs alone, not of where drivers keep out of a curb's kerb lane, which needs to know where along
 * them the curbs begin. Counting only those going on, a curb that a driver for the next one went along in its kerb lane
 * was stood at to its end, and the driver stood behind whoever was there for all their stop.
 */
export function kerbWayOn(net: RoadNet, link: Link, stops: (link: Link) => boolean = NO_STOPS): boolean {
  const kerb = link.lanes - 1;
  const look = lookDistance(link);
  const way: number[] = [];
  const lanes: Lanes = { lo: 0, hi: 0, again: Infinity };
  const only = (stop: number): boolean => {
    lanesFor(net, link, link.len, way, 0, stop, lanes, 0, false);
    return lanes.lo === kerb && lanes.hi === kerb;
  };
  const search = (from: Link, reach: number): boolean => {
    for (const c of from.next) {
      if (way.includes(c.link)) continue;
      way.push(c.link);
      const next = net.links[c.link];
      if (only(-1) || (stops(next) && only(next.id)) || (reach + next.len <= look && search(next, reach + next.len))) return true;
      way.pop();
    }
    return false;
  };
  return search(link, 0);
}

/** The links reached from `starts`, the starts among them, going from each to those `step` gives. */
function reached(net: RoadNet, starts: readonly number[], step: (link: Link) => readonly number[]): Set<number> {
  const seen = new Set(starts);
  const queue = [...starts];
  while (queue.length) {
    for (const id of step(net.links[queue.pop()!])) {
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(id);
    }
  }
  return seen;
}

/** A vehicle stopped at a curb, for whoever puts people into and out of it. */
export function atCurb(vehicle: Vehicle): boolean {
  return vehicle.stoppedUntil >= 0 && (vehicle.purpose === PURPOSE.dropOff || vehicle.purpose === PURPOSE.pickUp);
}
