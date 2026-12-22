// Pure simulation-grounded planned-route, destination, and floor-level resolver for every
// selectable entity in SFO (aircraft, passengers, terminal/ramp/baggage staff, baggage items,
// trains, road vehicles, and parking garage cars). Imports neither three.js nor DOM globals.

import { claimBeltPoint } from '../shared/claim-belt.ts';
import { laneOffset } from '../shared/road-spec.ts';
import { DESTINATIONS } from './fleet.ts';
import { PURPOSE, kerbAlong } from './roads/airport.ts';
import type { Link } from './roads/net.ts';
import type { Vehicle, VehicleKind } from './roads/traffic.ts';
import type { Sim } from './sim.ts';
import { onTakeaway } from './terminal/checkin-load.ts';
import { logisticsBagFloor } from './terminal/baggage-logistics.ts';
import { decodeCarryOnKey } from './terminal/inspect.ts';
import type { PathVertex } from './terminal/people.ts';
import { FLOOR } from './terminal/plan.ts';
import { carIndex, pointOn } from './transit/trains.ts';

export type FloorLevelHint = 'off' | 'departures' | 'arrivals' | 'baggage';

export type SimEntityRef =
  | { kind: 'aircraft'; id: number }
  | { kind: 'train'; id: number; car: number }
  | { kind: 'person'; serial: number; member?: number }
  | { kind: 'bag'; id: number }
  | { kind: 'rampCrew'; key: string }
  | { kind: 'baggageWorker'; id: string }
  | { kind: 'vehicle'; id: number }
  | { kind: 'garageCar'; id: number };

export interface PathPoint3D {
  x: number;
  y: number;
  h: number;
}

export interface EntityPlannedPath {
  /** Walker's serial, also for the route of a carried bag. */
  walker?: number;
  /** Ordered 3D world polyline along the entity's actual remaining simulation trajectory. */
  points: PathPoint3D[];
  /** Destination marker at the end of the planned route (or active stand/post when stationary). */
  destination: { x: number; y: number; h: number; label: string; floorHint: FloorLevelHint } | null;
  /** Semantic accent colour (sRGB hex) for the 3D ribbon and destination beacon. */
  color: number;
  /** True when the path spans real remaining travel distance (> 1.5 m). */
  active: boolean;
  /** Cutaway level that reveals this entity cleanly. */
  floorHint: FloorLevelHint;
}

export interface RoadVehicleInspection {
  id: number;
  kindLabel: string;
  now: string;
  headingTo: string;
  road: string;
  speedMph: number;
  purpose: string;
  x: number;
  y: number;
  h: number;
}

export interface GarageCarInspection {
  id: number;
  garageName: string;
  now: string;
  headingTo: string;
  stateLabel: string;
  personSerial: number | null;
  x: number;
  y: number;
  h: number;
}

const VEHICLE_KIND_LABELS: Record<VehicleKind, string> = {
  car: 'Passenger Car',
  suv: 'SUV',
  van: 'Passenger Van',
  taxi: 'Airport Taxi',
  shuttle: 'Airport Shuttle',
  bus: 'Transit / Coach Bus',
  truck: 'Commercial Truck',
};

const COLOR_AIRCRAFT = 0x38bdf8; // Sky cyan
const COLOR_PERSON = 0xf59e0b; // Warm SFO amber
const COLOR_STAFF = 0x22c55e; // Crisp emerald
const COLOR_BAG = 0xf43f5e; // Coral rose
const COLOR_VEHICLE = 0xa78bfa; // Soft violet

/** Follow the physical car clicked, even when it becomes the opposite end of the train. */
export function trainCar(sim: Sim, entity: Extract<SimEntityRef, { kind: 'train' }>, alpha = 1) {
  const transit = sim.transit;
  const train = transit?.trains.find(t => t.id === entity.id);
  if (!transit || !train) return null;
  const route = transit.routes[train.route];
  if (!Number.isInteger(entity.car) || entity.car < 0 || entity.car >= route.cars) return null;
  const pose = { x: 0, y: 0, z: 0, heading: 0, visible: false };
  transit.carPose(train, carIndex(train, route, entity.car), pose, alpha);
  return pose.visible ? { train, route, pose } : null;
}

function sampleRoadLinkSegment(
  link: Link,
  lane: number,
  fromS: number,
  toS: number,
  out: PathPoint3D[],
): void {
  const { pts, cum, mitre, len, lanes } = link;
  if (pts.length < 6 || len <= 0.1) return;
  const start = Math.max(0, Math.min(len, fromS));
  const end = Math.max(start, Math.min(len, toS));
  const off = laneOffset(link.cls, lanes, link.opposing, Math.max(0, Math.min(lanes - 1, lane)));
  const n = cum.length;
  const pushAt = (s: number): void => {
    let lo = 0;
    let hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid + 1] < s) lo = mid + 1;
      else hi = mid;
    }
    const seg = Math.max(1e-5, cum[lo + 1] - cum[lo]);
    const t = Math.max(0, Math.min(1, (s - cum[lo]) / seg));
    const i0 = lo * 3;
    const i1 = (lo + 1) * 3;
    const m0 = lo * 2;
    const m1 = (lo + 1) * 2;
    const mx = mitre[m0] + (mitre[m1] - mitre[m0]) * t;
    const my = mitre[m0 + 1] + (mitre[m1 + 1] - mitre[m0 + 1]) * t;
    const x = pts[i0] + (pts[i1] - pts[i0]) * t + mx * off;
    const y = pts[i0 + 1] + (pts[i1 + 1] - pts[i0 + 1]) * t + my * off;
    const h = pts[i0 + 2] + (pts[i1 + 2] - pts[i0 + 2]) * t + 0.3;
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(x - prev.x, y - prev.y, h - prev.h) > 1.2) out.push({ x, y, h });
  };

  pushAt(start);
  const span = end - start;
  const steps = Math.max(1, Math.min(40, Math.ceil(span / 12)));
  for (let i = 1; i <= steps; i += 1) pushAt(start + (span * i) / steps);
}

function roadDestinationLabel(sim: Sim, v: Vehicle): string {
  const roads = sim.roads;
  if (!roads) return 'SFO Roadway';
  const targetLinkId = v.stopLink >= 0 ? v.stopLink : (v.goal >= 0 ? v.goal : (v.route.length ? v.route[v.route.length - 1] : v.link));
  const link = roads.net.links[targetLinkId];
  const roadName = link?.name || 'SFO Access Road';
  const edge = link ? sim.layout.roads.edges[link.edge] : undefined;
  const curbBldg = edge?.curb ? sim.layout.terminals.buildings[edge.curb.building]?.name : undefined;
  if (v.purpose === PURPOSE.dropOff) {
    if (curbBldg) return `${curbBldg} Departures Curb`;
    return `Departures Curb (${roadName})`;
  }
  if (v.purpose === PURPOSE.pickUp) {
    if (curbBldg) return `${curbBldg} Arrivals Curb`;
    return `Arrivals Curb (${roadName})`;
  }
  if (v.purpose === PURPOSE.toGarage) {
    const endLink = roads.net.links[v.goal >= 0 ? v.goal : targetLinkId];
    const ex = endLink ? endLink.pts[endLink.pts.length - 3] : 0;
    const ey = endLink ? endLink.pts[endLink.pts.length - 2] : 0;
    let bestName = 'Terminal Parking Garage';
    let bestD = Infinity;
    for (const b of sim.layout.buildings.buildings) {
      if (!/garage|park/i.test(b.name || '')) continue;
      let cx = 0, cy = 0;
      const ring = b.poly.outer;
      for (let i = 0; i < ring.length; i += 2) { cx += ring[i]; cy += ring[i + 1]; }
      const cnt = ring.length / 2 || 1;
      const d = Math.hypot(cx / cnt - ex, cy / cnt - ey);
      if (d < bestD) { bestD = d; bestName = b.name || bestName; }
    }
    return bestName;
  }
  if (v.purpose === PURPOSE.fromGarage) return `Exit via ${roadName}`;
  return roadName || 'US-101 / I-380 Exit';
}

/** Pure simulation-grounded inspection record for any live road vehicle. */
export function inspectRoadVehicle(sim: Sim, vehicleId: number): RoadVehicleInspection | null {
  const roads = sim.roads;
  if (!roads) return null;
  const v = roads.traffic.vehicles.find((x) => x.id === vehicleId && !x.gone);
  if (!v) return null;
  const link = roads.net.links[v.link];
  if (!link) return null;
  const pts: PathPoint3D[] = [];
  sampleRoadLinkSegment(link, v.lane, v.s, v.s, pts);
  const pos = pts[0] ?? { x: link.pts[0], y: link.pts[1], h: link.pts[2] };
  const dest = roadDestinationLabel(sim, v);
  const speedMph = Math.round(v.v * 2.23694);
  const purposeLabel =
    v.purpose === PURPOSE.dropOff
      ? 'Departures Drop-off'
      : v.purpose === PURPOSE.pickUp
        ? 'Arrivals Pick-up'
        : v.purpose === PURPOSE.toGarage
          ? 'Parking at SFO Garage'
          : v.purpose === PURPOSE.fromGarage
            ? 'Departing SFO Garage'
            : 'Through Traffic';
  const now =
    v.stoppedUntil >= 0
      ? v.purpose === PURPOSE.dropOff
        ? `Stopped at ${dest} dropping off passengers`
        : `Stopped at ${dest} picking up passengers`
      : v.v < 0.8
        ? `Waiting in traffic on ${link.name || 'SFO roadway'}`
        : `Driving on ${link.name || 'SFO roadway'} (${speedMph} mph)`;
  return {
    id: v.id,
    kindLabel: VEHICLE_KIND_LABELS[v.kind] ?? 'Vehicle',
    now,
    headingTo: dest,
    road: link.name || 'SFO Roadway',
    speedMph,
    purpose: purposeLabel,
    x: pos.x,
    y: pos.y,
    h: pos.h,
  };
}

/** Pure simulation-grounded inspection record for any dynamic parking-garage car. */
export function inspectGarageCar(sim: Sim, carId: number): GarageCarInspection | null {
  const t = sim.terminals;
  if (!t) return null;
  const car = t.garageWalks.cars.find((c) => c.id === carId);
  if (!car) return null;
  const personSerial = car.person >= 0 && t.people.alive[car.person] ? t.people.serial[car.person] : null;
  const now =
    car.state === 'drivingIn'
      ? `Driving up ramp in ${car.garageName} to Stall #${car.stallIndex + 1}`
      : car.state === 'drivingOut'
        ? `Reversing out and exiting ${car.garageName}`
        : car.state === 'leavingSoon'
          ? `Passenger returning to parked car in ${car.garageName}`
          : `Parked on ${car.garageName} deck (Stall #${car.stallIndex + 1})`;
  const headingTo =
    car.state === 'drivingIn'
      ? `${car.garageName} · Stall #${car.stallIndex + 1}`
      : car.state === 'drivingOut'
        ? `${car.garageName} Exit Ramp`
        : `${car.garageName} Roof Deck`;
  const stateLabel =
    car.state === 'drivingIn'
      ? 'Arriving & Parking'
      : car.state === 'drivingOut'
        ? 'Exiting Garage'
        : car.state === 'leavingSoon'
          ? 'Loading & Preparing to Leave'
          : 'Parked';
  return {
    id: car.id,
    garageName: car.garageName,
    now,
    headingTo,
    stateLabel,
    personSerial,
    x: car.x,
    y: car.y,
    h: car.h,
  };
}

/**
 * Determine the exact cutaway floor level (`'off'`, `'departures'`, `'arrivals'`, `'baggage'`)
 * that renders `entity` cleanly in the 3D scene. Used when jumping across inspector links or
 * navigating back through inspector history.
 */
export function floorHintForEntity(sim: Sim, entity: SimEntityRef): FloorLevelHint {
  if (entity.kind === 'vehicle') {
    // Beside an arrivals curb, under the departures roadway, the Arrivals view sees it from above,
    // leaving out the roadway over the curb (src/shared/over-arrivals-curbs.ts); anywhere else on
    // the roads, the curb's road before and after the curb too, the view with the roofs on.
    const v = sim.roads?.traffic.vehicles.find((w) => w.id === entity.id && !w.gone);
    const link = v ? sim.roads?.net.links[v.link] : undefined;
    const edge = link ? sim.layout.roads.edges[link.edge] : undefined;
    if (!v || !link || !edge?.curb || edge.curb.floor !== 'arrivals') return 'off';
    // Some of it, from its front bumper back, along the link beside the curb.
    const [from, to] = kerbAlong(link, edge, edge.curb);
    return v.s >= from && v.s - v.length <= to ? 'arrivals' : 'off';
  }
  if (entity.kind === 'aircraft' || entity.kind === 'train' || entity.kind === 'rampCrew' || entity.kind === 'garageCar') {
    return 'off';
  }
  const t = sim.terminals;
  if (!t) return 'off';

  if (entity.kind === 'baggageWorker') {
    const w = t.baggageLogistics.worker(entity.id);
    if (!w) return 'baggage';
    return w.zone === 'apron' ? 'off' : 'baggage';
  }

  if (entity.kind === 'person') {
    const idx = t.personBySerial(entity.serial);
    if (idx < 0 || !t.people.alive[idx]) return 'departures';
    // At an arrivals curb, under the departures roadway, the Arrivals view sees them from above,
    // leaving out the roadway over the curb (src/shared/over-arrivals-curbs.ts); at any other
    // curb or out on a garage's deck, the view with the roofs on.
    if (t.people.curb[idx] > 0) return t.people.floor[idx] === FLOOR.arrivals ? 'arrivals' : 'off';
    if (t.people.bridge[idx] > 0) return 'departures';
    const floor = t.people.floor[idx];
    return floor === FLOOR.arrivals ? 'arrivals' : 'departures';
  }

  // Bag
  if (entity.id < 0) {
    const decoded = decodeCarryOnKey(entity.id);
    return decoded ? floorHintForEntity(sim, { kind: 'person', serial: decoded.serial }) : 'departures';
  }
  // Connecting customers recheck at arrivals before taking the lift.
  const drop = t.recentCheckinCases().find(c => c.id === entity.id && onTakeaway(c,sim.time));
  if (drop) return t.plan.places[drop.place].floor === FLOOR.arrivals ? 'arrivals' : 'departures';

  // 2. Check live BHS / apron tug logistics pipeline
  const logiBag = t.baggageLogistics.bag(entity.id);
  if (logiBag && logiBag.stage !== 'claimHandedOff' && logiBag.stage !== 'stowed') {
    return logisticsBagFloor(logiBag);
  }

  // 3. Check public Baggage Claim / carried / owner
  const info = t.inspectBag(entity.id, sim.time);
  if (info) {
    if (info.handler === 'Owner' && info.ownerSerial !== null) {
      return floorHintForEntity(sim, { kind: 'person', serial: info.ownerSerial });
    }
    if (/claim|baggage service office|runner/i.test(info.now) || /claim|baggage service/i.test(info.location)) {
      return 'arrivals';
    }
    if (/aircraft|hold|stand|apron|cart en route|loading|unloading|offloading/i.test(info.now) || /apron|hold|stand/i.test(info.location)) {
      return 'off';
    }
    if (/baggage handling|bhs|x-ray|make-up|early bag|chute|trunk|encoding|tsa/i.test(info.now) || /baggage/i.test(info.location)) {
      return 'baggage';
    }
  }
  return 'departures';
}

/**
 * The level `entity` is on now, as `floorHintForEntity` has it, or null once it is nowhere in the
 * airport: a traveller gone in a car, a bag gone with its owner, an aircraft flown off. For the view
 * that follows it from level to level, which must not take the level `floorHintForEntity` guesses
 * for what it cannot find: on 9 December, following someone out to a car, the view went down onto
 * the departures level as they drove off.
 */
export function levelOfEntity(sim: Sim, entity: SimEntityRef): FloorLevelHint | null {
  return isSomewhere(sim, entity) ? floorHintForEntity(sim, entity) : null;
}

/**
 * Whether the simulation has `entity` anywhere now. A ramp crew is drawn round an aircraft at its
 * stand and kept by nothing here, and is always on the apron: it is taken to be there.
 */
function isSomewhere(sim: Sim, entity: SimEntityRef): boolean {
  const t = sim.terminals;
  switch (entity.kind) {
    case 'aircraft': {
      const a = sim.airside.byIdMap.get(entity.id);
      return a !== undefined && a.phase !== 'gone';
    }
    case 'train':
      return trainCar(sim, entity) !== null;
    case 'vehicle':
      return sim.roads !== null && sim.roads.traffic.vehicles.some((v) => v.id === entity.id && !v.gone);
    case 'garageCar':
      return t !== null && t.garageWalks.cars.some((c) => c.id === entity.id);
    case 'rampCrew':
      return true;
    case 'baggageWorker':
      return t !== null && t.baggageLogistics.worker(entity.id) !== undefined;
    case 'person':
      return t !== null && (t.personBySerial(entity.serial) >= 0 || !!t.onBoard(entity.serial));
    case 'bag':
      return t !== null && t.bagWorldHint(entity.id, sim.time) !== null;
  }
}

function pathLength(pts: readonly PathPoint3D[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i += 1) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].h - pts[i - 1].h);
  }
  return len;
}

/** Metres the ribbon of someone's way is drawn over the floor, and metres between the heights it takes from the floor along a stretch. */
export const PATH_LIFT = 0.012;
const PATH_SAMPLE = 1.25;

/**
 * Someone's way (`Terminals.plannedPath`) as the ribbon drawn over it: every point they turn at,
 * lifted clear of the floor, and between two on one floor the floor's own height every little
 * way, since a stretch may run a hall's length across floors that step or slope. A walk along a
 * jet bridge or in from a curb is on no floor, and keeps the heights its own points give.
 */
function overTheFloor(heightAt: (floor: number, x: number, y: number) => number, way: readonly PathVertex[]): PathPoint3D[] {
  const out: PathPoint3D[] = [];
  for (let i = 0; i < way.length; i += 1) {
    const p = way[i];
    const prev = way[i - 1];
    if (prev && prev.floor === p.floor && p.floor >= 0) {
      const d = Math.hypot(p.x - prev.x, p.y - prev.y);
      for (let at = PATH_SAMPLE; at < d - PATH_SAMPLE / 2; at += PATH_SAMPLE) {
        const [x, y] = [prev.x + ((p.x - prev.x) * at) / d, prev.y + ((p.y - prev.y) * at) / d];
        out.push({ x, y, h: heightAt(p.floor, x, y) + PATH_LIFT });
      }
    }
    out.push({ x: p.x, y: p.y, h: p.h + PATH_LIFT });
  }
  return out;
}

/**
 * Pure simulation-grounded planned route and destination marker for any selected entity.
 * Returns null if the entity has left the simulation.
 */
export function plannedPathForEntity(
  sim: Sim,
  entity: SimEntityRef,
  crewPos?: { x: number; y: number; h: number; aircraftId: number },
): EntityPlannedPath | null {
  const floorHint = floorHintForEntity(sim, entity);

  if (entity.kind === 'train') {
    const car = trainCar(sim, entity);
    if (!car) return null;
    const { train, route, pose } = car;
    const stop = route.stops[train.target];
    const points = [{ x: pose.x, y: pose.y, h: pose.z + 0.45 }];
    const color = route.id === 'AirTrain Red Line' ? 0xf43f5e : 0x38bdf8;
    if (!stop) return { points, destination: null, active: false, color, floorHint };
    // Follow the actual track up to the stop. Car and stop can be on opposite sides
    // of the join of a loop, and commuter trains also run backwards along the route.
    const start = train.s - train.direction * (carIndex(train, route, entity.car) + 0.5) * route.carLength;
    const end = route.loop && stop.s < start ? stop.s + route.total : stop.s;
    const at = (s: number) => {
      pointOn(route, s, pose);
      return { x: pose.x, y: pose.y, h: pose.z + 0.45 };
    };
    if (train.doorsUntil < 0) {
      // The first vertex of a loop is also its last. Include that join just once.
      const n = route.loop ? route.cum.length - 1 : route.cum.length;
      for (let lap = start < 0 ? -1 : 0; lap <= (end > route.total ? 1 : 0); lap++) {
        for (let k = 0; k < n; k++) {
          const s = route.cum[train.direction === 1 ? k : n - k - 1] + lap * route.total;
          if ((s - start) * train.direction > 0 && (end - s) * train.direction > 0) points.push(at(s));
        }
      }
      points.push(at(end));
    }
    return {
      points, color, floorHint, active: points.length > 1,
      destination: { ...at(stop.s), label: stop.name, floorHint },
    };
  }

  if (entity.kind === 'aircraft') {
    const a = sim.airside.byIdMap.get(entity.id);
    if (!a || a.phase === 'gone') return null;
    const points = a.plannedPath(sim.airside.net);
    const v = a.visit;
    const to = DESTINATIONS[v.rotation.to];
    const departing = a.phase === 'pushback' || a.phase === 'starting' || a.phase === 'taxiOut' || a.phase === 'lineUp' || a.phase === 'takeoff' || a.phase === 'climb';
    let destLabel = v.stand ? `Gate ${v.stand}` : 'Apron Stand';
    if (a.phase === 'takeoff' || a.phase === 'climb') destLabel = to ? `${to.city} (${v.rotation.to})` : v.rotation.to;
    else if (departing) destLabel = `Runway ${v.departureRunway || a.runwayEnd || '01R'}`;
    else if (a.phase === 'approach' && !a.wayFixed) destLabel = `Runway ${v.arrivalRunway || a.runwayEnd || '28R'}${v.stand ? ` → Gate ${v.stand}` : ''}`;
    const last = points[points.length - 1] ?? { x: a.x, y: a.y, h: a.alt };
    return {
      points,
      destination: { x: last.x, y: last.y, h: last.h, label: destLabel, floorHint: 'off' },
      color: COLOR_AIRCRAFT,
      active: pathLength(points) > 2.5,
      floorHint: 'off',
    };
  }

  if (entity.kind === 'vehicle') {
    const roads = sim.roads;
    if (!roads) return null;
    const v = roads.traffic.vehicles.find((x) => x.id === entity.id && !x.gone);
    if (!v) return null;
    const points: PathPoint3D[] = [];
    const curLink = roads.net.links[v.link];
    if (curLink) {
      const stopHere = v.stopLink === v.link && v.stopS > v.s ? v.stopS : curLink.len;
      sampleRoadLinkSegment(curLink, v.lane, v.s, stopHere, points);
      if (v.stopLink !== v.link) {
        for (let i = v.routeAt; i < v.route.length; i += 1) {
          const lid = v.route[i];
          const lk = roads.net.links[lid];
          if (!lk) break;
          const endS = v.stopLink === lid ? v.stopS : lk.len;
          sampleRoadLinkSegment(lk, Math.min(v.lane, lk.lanes - 1), 0, endS, points);
          if (v.stopLink === lid) break;
          if (points.length > 260) break;
        }
      }
    }
    const last = points[points.length - 1];
    const destLabel = roadDestinationLabel(sim, v);
    return {
      points,
      destination: last ? { x: last.x, y: last.y, h: last.h, label: destLabel, floorHint: 'off' } : null,
      color: COLOR_VEHICLE,
      active: pathLength(points) > 2.0,
      floorHint: 'off',
    };
  }

  if (entity.kind === 'garageCar') {
    const t = sim.terminals;
    if (!t) return null;
    const car = t.garageWalks.cars.find((c) => c.id === entity.id);
    if (!car) return null;
    const points: PathPoint3D[] = [{ x: car.x, y: car.y, h: car.h + 0.35 }];
    for (let i = Math.max(0, car.pathIdx); i < car.path.length; i += 1) {
      const pt = car.path[i];
      points.push({ x: pt.x, y: pt.y, h: pt.h + 0.35 });
    }
    const last = points[points.length - 1];
    const info = inspectGarageCar(sim, car.id);
    return {
      points,
      destination: { x: last.x, y: last.y, h: last.h, label: info?.headingTo ?? car.garageName, floorHint: 'off' },
      color: COLOR_VEHICLE,
      active: pathLength(points) > 1.5,
      floorHint: 'off',
    };
  }

  if (entity.kind === 'rampCrew') {
    if (!crewPos) return null;
    const a = sim.airside.byIdMap.get(crewPos.aircraftId);
    const label = a?.visit.stand ? `Gate ${a.visit.stand}` : 'Aircraft Stand';
    const dest = a ? { x: a.x, y: a.y, h: a.alt + 1.0, label, floorHint: 'off' as const } : { x: crewPos.x, y: crewPos.y, h: crewPos.h + 0.5, label, floorHint: 'off' as const };
    return {
      points: [{ x: crewPos.x, y: crewPos.y, h: crewPos.h + 0.3 }, { x: dest.x, y: dest.y, h: dest.h }],
      destination: dest,
      color: COLOR_STAFF,
      active: Math.hypot(dest.x - crewPos.x, dest.y - crewPos.y) > 2,
      floorHint: 'off',
    };
  }

  const t = sim.terminals;
  if (!t) return null;

  if (entity.kind === 'baggageWorker') {
    const res = t.baggageLogistics.plannedPathForWorker(entity.id);
    if (!res) return null;
    const last = res.points[res.points.length - 1];
    return {
      points: res.points,
      destination: last ? { x: last.x, y: last.y, h: last.h, label: res.destLabel, floorHint: res.floorHint } : null,
      color: COLOR_STAFF,
      active: pathLength(res.points) > 1.5,
      floorHint: res.floorHint,
    };
  }

  if (entity.kind === 'person') {
    const idx = t.personBySerial(entity.serial);
    if (idx < 0 || !t.people.alive[idx]) return null;
    const info = t.inspectPerson(entity.serial, sim.time);
    // The way they are going to walk, by the rules that walk them: every stretch and turn of it,
    // along the lines they will stand in, and on to their gate past what they have been told so far
    // (`Terminals.plannedPath`). Until 8 December the way shown was the walking grid's own, from
    // the middle of one cell to the middle of the next, which nobody walks: a staircase down every
    // hall that runs aslant the grid, straight across the ropes of a line.
    const path = t.plannedPath(idx);
    const points = overTheFloor((floor, x, y) => t.plan.heightAt(floor, x, y), path);
    const last = points[points.length - 1] ?? { x: t.people.x[idx], y: t.people.y[idx], h: t.people.h[idx] + PATH_LIFT };
    // A sloping arrivals hall can be higher than a neighbouring gate.
    // Off-grid stretches on curbs and bridges keep their own cutaway.
    const level = path.at(-1)?.floor;
    const destFloor: FloorLevelHint = level === undefined || level < 0 ? floorHint
      : level === FLOOR.arrivals ? 'arrivals' : 'departures';
    return {
      points,
      destination: { x: last.x, y: last.y, h: last.h, label: info?.headingTo ?? 'Destination', floorHint: destFloor },
      color: info?.category === 'staff' ? COLOR_STAFF : COLOR_PERSON,
      walker: entity.serial,
      active: pathLength(points) > 1.5,
      floorHint,
    };
  }

  // Bag
  if (entity.id < 0) {
    const decoded = decodeCarryOnKey(entity.id);
    if (!decoded) return null;
    const ownerPath = plannedPathForEntity(sim, { kind: 'person', serial: decoded.serial });
    return ownerPath ? { ...ownerPath, color: COLOR_BAG } : null;
  }

  // 1. Live BHS / apron tug / claim-intake logistics path
  const logiPath = t.baggageLogistics.plannedPathForBag(entity.id);
  if (logiPath && logiPath.points.length > 0) {
    const last = logiPath.points[logiPath.points.length - 1];
    const destFloor: FloorLevelHint = /claim/i.test(logiPath.destLabel) ? 'arrivals' : /gate/i.test(logiPath.destLabel) ? 'off' : 'baggage';
    return {
      points: logiPath.points.map((p) => ({ x: p.x, y: p.y, h: p.h + 0.22 })),
      destination: { x: last.x, y: last.y, h: last.h + 0.22, label: logiPath.destLabel, floorHint: destFloor },
      color: COLOR_BAG,
      active: pathLength(logiPath.points) > 1.5,
      floorHint: logiPath.floorHint,
    };
  }

  // 2. Carried by owner or sitting on claim carousel
  const info = t.inspectBag(entity.id, sim.time);
  if (!info) return null;
  if (info.handler === 'Owner' && info.ownerSerial !== null) {
    const ownerPath = plannedPathForEntity(sim, { kind: 'person', serial: info.ownerSerial });
    if (ownerPath) return { ...ownerPath, color: COLOR_BAG };
  }
  const claim = t.claimCaseStatus(entity.id, sim.time);
  if (claim && claim.onBelt) {
    const belt = t.fittings.carousels[claim.carousel];
    if (belt) {
      const pts: PathPoint3D[] = [];
      for (let i = 0; i <= 24; i += 1) {
        const [bx, by] = claimBeltPoint(belt, i / 24);
        pts.push({ x: bx, y: by, h: belt.level + 0.9 });
      }
      const dest = info.ownerSerial !== null && t.personBySerial(info.ownerSerial) >= 0
        ? (() => {
          const oIdx = t.personBySerial(info.ownerSerial!);
          return { x: t.people.x[oIdx], y: t.people.y[oIdx], h: t.people.h[oIdx] + 0.5, label: info.ownerLabel, floorHint: 'arrivals' as const };
        })()
        : { x: belt.x, y: belt.y, h: belt.level + 0.9, label: info.headingTo, floorHint: 'arrivals' as const };
      return {
        points: pts,
        destination: dest,
        color: COLOR_BAG,
        active: true,
        floorHint: 'arrivals',
      };
    }
  }
  if (info.x !== null && info.y !== null && info.h !== null) {
    return {
      points: [{ x: info.x, y: info.y, h: info.h + 0.3 }],
      destination: { x: info.x, y: info.y, h: info.h + 0.3, label: info.headingTo, floorHint },
      color: COLOR_BAG,
      active: false,
      floorHint,
    };
  }
  return null;
}
