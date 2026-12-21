// A build can prepare the first morning once. Only data goes into the asset.
// The classes and all callbacks come from this build's own simulation code.
// Object identity matters: a visit can be in a book, a bridge and a cabin at once.
import { cabinOf } from '../shared/cabin.ts';
import { OPENING } from './config.ts';
import { AIRCRAFT } from './fleet.ts';
import { TaxiNet } from './airfield/net.ts';
import { TileGrid } from './airfield/tiles.ts';
import { Traffic } from './airfield/traffic.ts';
import { Aircraft } from './airside/aircraft.ts';
import { Airside } from './airside/airside.ts';
import { FlightBook } from './airside/flights.ts';
import { GroundService } from './airside/ground-service.ts';
import { SOUTHEAST_PLAN, Tower, WEST_PLAN } from './airside/tower.ts';
import { Facility } from './behaviour/lines/facility.ts';
import { NavGrid } from './behaviour/walking/grid.ts';
import { Obstacles, Solids } from './behaviour/walking/obstacles.ts';
import { PierClearance } from './behaviour/walking/piers.ts';
import { WaysRound } from './behaviour/walking/ways-round.ts';
import { Rng } from './rng.ts';
import { AirportTraffic } from './roads/airport.ts';
import { Bends, Known } from './roads/bends.ts';
import { ThroughTraffic } from './roads/demand.ts';
import { FlightCurbDemand } from './roads/flight-curbs.ts';
import { LanePath } from './roads/lane-path.ts';
import { RoadNet } from './roads/net.ts';
import { VehiclePoser } from './roads/pose.ts';
import { RoadSim } from './roads/roads.ts';
import { Signals } from './roads/signals.ts';
import { Starts } from './roads/starts.ts';
import { RoadTraffic } from './roads/traffic.ts';
import { Sim } from './sim.ts';
import { AirTrainPassengers } from './terminal/airtrain.ts';
import { BaggageClaim } from './terminal/baggage-claim.ts';
import { BaggageLogistics } from './terminal/baggage-logistics.ts';
import { BaggageRamp } from './terminal/baggage-ramp.ts';
import { ClaimLine } from './terminal/baggage-stands.ts';
import { BoardingCabin, LandingCabin } from './terminal/cabin-traffic.ts';
import { Checkouts } from './terminal/checkouts.ts';
import { ClaimAisles } from './terminal/claim-aisles.ts';
import { Concessions } from './terminal/concessions.ts';
import { CurbWalks } from './terminal/curb-walk.ts';
import { InnerWalls } from './terminal/fittings.ts';
import { GarageWalks } from './terminal/garage-walk.ts';
import { MakeUpSchedule } from './terminal/make-up.ts';
import { PassengerBridges } from './terminal/passenger-bridges.ts';
import { People } from './terminal/people.ts';
import { ServiceQueue } from './terminal/queue.ts';
import { Terminals } from './terminal/terminals.ts';
import { Transit } from './transit/trains.ts';
import { SurfaceWind } from './weather.ts';

// A seat is the key to its locker, and a type is the key to its cabin. Reserve
// the first references for those shared objects in both processes. Copying a
// passenger's seat into the file would break the lookup in the renderer.
// The tower also uses identity to distinguish a new runway plan from a
// change in visibility under the same plan.
export function sharedReferences(): object[] {
  const fleet = Object.values(AIRCRAFT).flatMap(type => {
    const cabin = cabinOf(type);
    return [type, cabin, ...cabin.decks, ...cabin.seats];
  });
  return [WEST_PLAN, SOUTHEAST_PLAN, ...fleet];
}

// Positions are shared by the build tool and the page, even under minification.
export const classes = [
  Object, Sim, Airside, TaxiNet, TileGrid, Traffic, Tower, FlightBook, GroundService, Rng,
  Aircraft, SurfaceWind, RoadSim, RoadNet, RoadTraffic, VehiclePoser, LanePath,
  Bends, Known, Signals, ThroughTraffic, Starts, AirportTraffic, FlightCurbDemand,
  Transit, Terminals, ClaimAisles, NavGrid, People, ServiceQueue, Obstacles, WaysRound,
  PassengerBridges, InnerWalls, BoardingCabin, LandingCabin, BaggageRamp, BaggageClaim,
  BaggageLogistics, MakeUpSchedule, ClaimLine, Concessions, Checkouts, Solids,
  Facility, CurbWalks, GarageWalks, PierClearance, AirTrainPassengers,
];
export const views = [Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
export const tag = {
  nil: 0, absent: 1, yes: 2, no: 3, double: 4, array: 5, map: 6, set: 7, weak: 8, hole: 9,
  view: 16, record: 32, string: 0x100000, callback: 0x200000, ref: 0x400000, integer: 0x10000000,
};

export interface Directory {
  strings: string[];
  shapes: [number, string[]][];
  count: number;
  checksum: number;
}

export function readOpening(data: ArrayBuffer): Sim {
  const words = new Uint32Array(data);
  const header = new TextDecoder().decode(new Uint8Array(data, 4, words[0]));
  const { strings, shapes, count, checksum }: Directory = JSON.parse(header);
  if (!Number.isInteger(count) || count < 1 || count > words.length ||
      shapes.some(([kind, keys]) => !classes[kind] || keys.includes('__proto__'))) {
    throw new Error('Invalid opening directory');
  }
  const floats = new DataView(data);
  let at = Math.ceil((words[0] + 4) / 8) * 2;
  const refs = sharedReferences();
  let next = refs.length;
  refs.length = count;
  const weak: WeakMap<object, unknown>[] = [];
  const callbacks: [Record<string, unknown>, string][][] = [];
  function read(): unknown {
    const n = words[at++];
    if (n >= tag.integer) return n - tag.integer;
    if (n >= tag.ref) return refs[n - tag.ref];
    if (n >= tag.string) return strings[n - tag.string];
    if (n >= tag.record) {
      const [kind, keys] = shapes[n - tag.record];
      const item: Record<string, unknown> = kind ? Object.create(classes[kind].prototype) : {};
      refs[next++] = item;
      for (const key of keys) {
        const code = words[at];
        if (code >= tag.callback && code < tag.ref) {
          at++;
          (callbacks[code - tag.callback] ??= []).push([item, key]);
          item[key] = undefined;
        } else item[key] = read();
      }
      return item;
    }
    if (n >= tag.view) {
      const length = words[at++];
      const type = views[n - tag.view];
      at += at % 2;
      const array = new type(data, at * 4, length);
      refs[next++] = array;
      at += Math.ceil(array.byteLength / 4);
      return array;
    }
    switch (n) {
      case tag.nil: return null;
      case tag.absent: return undefined;
      case tag.yes: return true;
      case tag.no: return false;
      case tag.double: at += 2; return floats.getFloat64((at - 2) * 4, true);
      case tag.array: {
        const length = words[at++];
        if (length > words.length - at) throw new Error('Invalid opening array');
        const a = new Array(length);
        refs[next++] = a;
        for (let i = 0; i < length; i++) {
          if (words[at] === tag.hole) at++;
          else a[i] = read();
        }
        return a;
      }
      case tag.set: {
        const set = new Set();
        refs[next++] = set;
        for (let i = words[at++]; i; i--) set.add(read());
        return set;
      }
      case tag.map: {
        const map = new Map();
        refs[next++] = map;
        for (let i = words[at++]; i; i--) map.set(read(), read());
        return map;
      }
      case tag.weak: {
        const map = new WeakMap();
        refs[next++] = map;
        weak.push(map);
        return map;
      }
      default: throw new Error('Unknown opening record');
    }
  }

  const sim = read() as Sim;
  while (words[at]) {
    at++;
    // The owner and key have already been read. A value may introduce more records.
    const map = weak[words[at++]];
    const key = refs[words[at++]];
    map.set(key, read());
  }
  at++;
  if (at !== words.length || next !== count || !(sim instanceof Sim)) throw new Error('Incomplete opening');
  sim.airside.reconnect();
  sim.roads!.reconnect(sim.layout.land.bounds);
  sim.terminals!.reconnect(visit => sim.airside.byIdMap.get(visit.aircraft), sim.transit!, sim.roads!);
  // Waiting vehicles and their source share the very same admission callback.
  for (const uses of callbacks) {
    if (uses.length === 1) continue;
    const bound = uses.find(([owner, key]) => typeof owner[key] === 'function');
    if (bound) for (const [owner, key] of uses) owner[key] = bound[0][bound[1]];
  }
  if (sim.checksum() !== checksum || sim.time !== OPENING.time) throw new Error('Opening does not match');
  return sim;
}
