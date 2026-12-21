// A build can prepare the first morning once. Only data goes into the asset.
// The classes and all callbacks come from this build's own simulation code.
// Object identity matters: a visit can be in a book, a bridge and a cabin at once.
import { readArchive } from '../shared/archive.ts';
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

export function readOpening(data: ArrayBuffer): Sim {
  const { root: sim, checksum, callbacks } = readArchive(data, classes, sharedReferences());
  if (!(sim instanceof Sim)) throw new Error('Invalid opening');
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
