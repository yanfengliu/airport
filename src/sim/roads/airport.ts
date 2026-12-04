// Traffic the airport itself makes: cars, taxis and shuttles that come in off the freeways to set
// someone down at Departures or pick someone up at Arrivals and then leave, and cars that go
// into the garages or come out of them.

import { alongLine, pointAlong } from '../../shared/curbs.ts';
import type { Curb, IndoorFloor, RoadEdge, Stand } from '../../shared/layout.ts';
import type { FlightBook } from '../airside/flights.ts';
import type { PassengerHalls } from '../terminal/passenger-halls.ts';
import { FlightCurbDemand } from './flight-curbs.ts';
import { dueIn } from '../behaviour/arrivals/rates.ts';
import type { Rng } from '../rng.ts';
import { hourlyShare, paintFor } from './demand.ts';
import type { Link, RoadNet } from './net.ts';
import type { RoadTraffic, Vehicle, VehicleKind } from './traffic.ts';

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

/** Where along a curb link vehicles pull up (`curbStretch`). */
export interface CurbStretch {
  /** From how far along the link to how far a vehicle may mean to pull up. */
  from: number;
  to: number;
  /** From how far along it to how far the whole of a vehicle has to be when it does: the curb. */
  lo: number;
  hi: number;
}

/** A curb link, where along it vehicles pull up, and the terminal building whose curb it is, by its place in the map's list. */
export interface CurbLink extends CurbStretch {
  link: Link;
  building: number;
}

export interface AirportTrafficStats {
  /** Vehicles that pulled up at the curb, not just set out to. */
  dropOffs: number;
  pickUps: number;
  /** Vehicles that reached a garage, and that came out of one. */
  intoGarages: number;
  outOfGarages: number;
  /** Errands that could not start because the way in was full. */
  turnedAway: number;
}

export class AirportTraffic {
  readonly stats: AirportTrafficStats = { dropOffs: 0, pickUps: 0, intoGarages: 0, outOfGarages: 0, turnedAway: 0 };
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
  private readonly ways: { link: Link; weight: number }[];
  private readonly out: (link: Link) => boolean;
  private readonly garagesIn: Link[];
  private readonly garagesOut: Link[];
  private readonly routes = new Map<string, number[] | null>();
  private readonly owed = { dropOff: 0, pickUp: 0, toGarage: 0, fromGarage: 0 };

  /**
   * `edges` are the roads the network was made from, with their curbs (`RoadEdge.curb`); `atEdge`
   * says whether a point is where the mapped area ends; `centre` is the middle of the terminal
   * area, which the garages and curbs stand round.
   */
  constructor(net: RoadNet, edges: readonly RoadEdge[], rng: Rng, atEdge: (x: number, y: number) => boolean, centre: readonly [number, number]) {
    this.net = net;
    this.rng = rng;
    const start = (l: Link): [number, number] => [l.pts[0], l.pts[1]];
    const end = (l: Link): [number, number] => [l.pts[l.pts.length - 3], l.pts[l.pts.length - 2]];
    const near = (p: [number, number], reach: number): boolean => Math.hypot(p[0] - centre[0], p[1] - centre[1]) < reach;
    // People come to the airport mostly by freeway.
    this.ways = net.links
      .filter((l) => l.enters && atEdge(...start(l)) && (l.cls === 'motorway' || l.cls === 'primary'))
      .map((link) => ({ link, weight: link.lanes * (link.cls === 'motorway' ? 6 : 1) }));
    this.out = (l) => l.exits && atEdge(...end(l)) && (l.cls === 'motorway' || l.cls === 'primary' || l.cls === 'motorway_link');
    // The curbs the layout marks on the roads (curbs.ts), each in the direction it is driven.
    const curbsOn = (floor: IndoorFloor): Link[] =>
      net.links.filter((l) => {
        const curb = edges[l.edge].curb;
        if (curb?.floor !== floor || l.lanes < 2) return false;
        const stretch = curbStretch(net, l, kerbAlong(l, edges[l.edge], curb));
        if (stretch) this.curbs.set(l.id, { link: l, building: curb.building, ...stretch });
        return stretch !== null;
      });
    this.departuresCurbs = curbsOn('departures');
    this.arrivalsCurbs = curbsOn('arrivals');
    // A road that stops inside the airport stops at a car park: the map shows the way in, not the bays.
    this.garagesIn = net.links.filter((l) => l.exits && !atEdge(...end(l)) && near(end(l), 1500) && l.cls !== 'motorway');
    this.garagesOut = net.links.filter((l) => l.enters && !atEdge(...start(l)) && near(start(l), 1500) && l.cls !== 'motorway');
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

  private pickWay(): Link {
    return this.rng.weighted(this.ways, (w) => w.weight).link;
  }

  /** Start one errand; false if there was no way to do it or no room to start. */
  private start(traffic: RoadTraffic, errand: keyof typeof PEAK): boolean {
    const rng = this.rng;
    if (errand === 'dropOff' || errand === 'pickUp') {
      const curbs = errand === 'dropOff' ? this.departuresCurbs : this.arrivalsCurbs;
      if (!curbs.length || !this.ways.length) return false;
      const way = this.pickWay();
      const curb = this.flights ? this.flights.pick(errand, rng, boundFor(traffic)) : rng.pick(curbs);
      const inbound = this.route(way.id, curb.id);
      const outbound = inbound && this.route(curb.id, this.out);
      if (!inbound || !outbound) return false;
      const kind = rng.weighted(CURB_KINDS, (k) => k[1])[0];
      const vehicle = traffic.spawn(rng, kind, paintFor(rng, kind), way.id, [...inbound, ...outbound], way.speed * 0.9);
      if (!vehicle) return false;
      vehicle.purpose = errand === 'dropOff' ? PURPOSE.dropOff : PURPOSE.pickUp;
      // Setting down is quick; someone waiting for a passenger with bags takes longer.
      const dwell = errand === 'dropOff' ? rng.range(25, 75) : rng.range(35, 120);
      const at = this.curbs.get(curb.id)!;
      traffic.planStop(vehicle, curb.id, rng.range(at.from, at.to), kind === 'bus' || kind === 'shuttle' ? dwell + 40 : dwell, [at.lo, at.hi]);
      return true;
    }
    if (errand === 'toGarage') {
      if (!this.garagesIn.length || !this.ways.length) return false;
      const way = this.pickWay();
      const inbound = this.route(way.id, rng.pick(this.garagesIn).id);
      if (!inbound) return false;
      const kind = rng.weighted(PARKING_KINDS, (k) => k[1])[0];
      const vehicle = traffic.spawn(rng, kind, paintFor(rng, kind), way.id, inbound, way.speed * 0.9);
      if (!vehicle) return false;
      vehicle.purpose = PURPOSE.toGarage;
      return true;
    }
    if (!this.garagesOut.length) return false;
    const from = rng.pick(this.garagesOut);
    const outbound = this.route(from.id, this.out);
    if (!outbound) return false;
    const kind = rng.weighted(PARKING_KINDS, (k) => k[1])[0];
    const vehicle = traffic.spawn(rng, kind, paintFor(rng, kind), from.id, outbound, 3);
    if (!vehicle) return false;
    vehicle.purpose = PURPOSE.fromGarage;
    this.stats.outOfGarages += 1;
    return true;
  }

  /** A vehicle has pulled up where it planned to. */
  arrived(vehicle: Vehicle): void {
    if (vehicle.purpose === PURPOSE.dropOff) this.stats.dropOffs += 1;
    else if (vehicle.purpose === PURPOSE.pickUp) this.stats.pickUps += 1;
  }

  /** A vehicle has driven off the end of the road: off the map, or into a car park. */
  left(vehicle: Vehicle): void {
    if (vehicle.purpose === PURPOSE.toGarage && this.garagesIn.some((l) => l.id === vehicle.link)) this.stats.intoGarages += 1;
  }

  step(traffic: RoadTraffic, dt: number, now: number, secondsOfDay: number): void {
    const share = hourlyShare(secondsOfDay) * this.scale;
    this.flights?.update(now);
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
        if (!this.start(traffic, errand)) this.stats.turnedAway += 1;
      }
    }
  }
}

/**
 * Where along a curb link vehicles pull up: null where there is too little of it to be worth
 * pulling up at. `kerb` is the stretch of the link that runs beside the terminal (`kerbAlong`).
 * There is no curb where the curb lane lies under a lane of another road, one that has just
 * parted from it or is about to run into it: whoever stood there would stand in that road's way.
 * A vehicle pulls up only with the whole of it on the curb (`Vehicle.stopFrom`, `Vehicle.stopTo`),
 * a little short of where it meant to behind another as often as not, or a little past it, and
 * nobody means to pull up nearer the curb's start than the longest vehicle is long.
 */
export function curbStretch(net: RoadNet, link: Link, kerb: readonly [number, number] = [0, link.len]): CurbStretch | null {
  const [own, until] = net.ownStretch(link, link.lanes - 1);
  const lo = Math.max(0, own, kerb[0]);
  const hi = Math.min(link.len, until, kerb[1]);
  const from = lo + CURB_IN;
  const to = hi < link.len ? Math.min(link.len - CURB_OUT, hi - 3) : link.len - CURB_OUT;
  return to - from >= CURB_LENGTH - CURB_IN - CURB_OUT ? { from, to, lo, hi } : null;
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

/** How many vehicles are on their way to pull up at a link, or standing there: by link. */
function boundFor(traffic: RoadTraffic): (link: Link) => number {
  const bound = new Map<number, number>();
  for (const v of traffic.vehicles) if (v.stopLink >= 0 && !v.gone) bound.set(v.stopLink, (bound.get(v.stopLink) ?? 0) + 1);
  return (link) => bound.get(link.id) ?? 0;
}

/** A vehicle stopped at a curb, for whoever puts people into and out of it. */
export function atCurb(vehicle: Vehicle): boolean {
  return vehicle.stoppedUntil >= 0 && (vehicle.purpose === PURPOSE.dropOff || vehicle.purpose === PURPOSE.pickUp);
}
