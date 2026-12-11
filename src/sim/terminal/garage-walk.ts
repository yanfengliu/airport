// Coupled parking-garage car-to-terminal and terminal-to-car flow for SFO's three terminal
// garages (Domestic Garage, Garage A, Garage G). Pure simulation (zero three.js or DOM):
// - Departing garage travellers drive up a module's ramp in a real car into an unoccupied painted
//   stall (strictly disjoint from static parked cars), step out empty-handed, unload suitcases from
//   the rear trunk, lock up, walk along the deck aisle to the elevator/stair core, and ride down to
//   the terminal entrance for kiosks, check-in and security.
// - Arriving garage travellers leave the terminal through its garage skybridge/tunnel, emerge from
//   the garage elevator/stair core with their bags, walk to their parked car, load suitcases into
//   the rear trunk, get in, and THAT exact car reverses smoothly out of the stall and drives down
//   the exit ramp.
// When `RoadSim` runs standalone (`people: false`), road traffic is completely untouched.

import {
  KIT_DECK,
  localToWorld,
  rampSurfaceY,
  terminalGarageDecks,
  type GarageDeck,
  type GarageModule,
  type OpenStall,
} from '../../shared/garage-decks.ts';
import type { Layout } from '../../shared/layout.ts';
import { PARKED_MODELS } from '../../shared/parking.ts';
import { CAR_PAINT, PLAIN_PAINTS, PLAIN_SHARE } from '../../shared/vehicle-paint.ts';
import { CONFIG } from '../config.ts';
import type { Rng } from '../rng.ts';
import { PURPOSE } from '../roads/airport.ts';
import type { RoadSim } from '../roads/roads.ts';
import type { VehicleKind } from '../roads/traffic.ts';
import type { CurbAction, CurbWaypoint } from './people.ts';

export type GarageCarState = 'drivingIn' | 'parked' | 'leavingSoon' | 'drivingOut';

interface CarLegPoint {
  x: number;
  y: number;
  h: number;
  speed: number;
  reverse: boolean;
  pause: number;
}

/** One dynamic vehicle currently driving on or parked on a terminal parking garage's roof deck. */
export interface GarageCar {
  readonly id: number;
  readonly garageName: string;
  readonly surface: number;
  readonly moduleIndex: number;
  readonly stallIndex: number;
  /** Index into `PARKED_MODELS`. */
  readonly model: number;
  /** Paint colour, sRGB hex. */
  readonly colour: number;
  state: GarageCarState;
  /** Current world pose (metres; heading radians from east; pitch radians nose-up). */
  x: number;
  y: number;
  h: number;
  heading: number;
  pitch: number;
  /** Pose at the start of the last simulation step, for smooth `alpha` interpolation and zero drift while paused. */
  px: number;
  py: number;
  ph: number;
  pheading: number;
  ppitch: number;
  /** Exact parked centre & heading in world space (used when building walking routes and verifying alignment). */
  readonly parkX: number;
  readonly parkY: number;
  readonly parkH: number;
  readonly parkHeading: number;
  readonly mzParked: number;
  parkedAt: number;
  /** Simulation time when a `leavingSoon` car begins backing out. */
  leaveAt: number;
  /** Passenger currently walking out from / back to this car (`-1` when none). */
  person: number;
  /** Departing rider still inside this car while `drivingIn`, or `null`. */
  departingRider: GarageDepartingRider | null;
  /** Arriving rider currently in the elevator on the way to this reserved parked car, or `null`. */
  reservedForReturn: boolean;
  /** Active driving path (internal). */
  path: CarLegPoint[];
  pathIdx: number;
  pauseLeft: number;
}

export interface GarageDepartingRider {
  visit: number;
  size: number;
  bags: number;
  cabin: number;
  checkin: number;
  way: number;
  wayX: number;
  wayY: number;
  garageName: string;
  colour: number;
  speed: number;
  seed: number;
  since: number;
}

/**
 * A departing party in a garage's elevator and skybridge, on the way down into the terminal hall.
 * Whoever walked across the deck to it is kept in `People`, out of sight where they will come out
 * (`People.stepAway`), and steps out into the hall as themselves: the same serial, party and bags.
 */
export interface GarageElevatorIn {
  /** Who rides, by their index in `People`; -1 for a party that never stepped out onto the deck, to be made in the hall. */
  person: number;
  /** Their serial, by which they are known again when the ride ends. */
  serial: number;
  visit: number;
  size: number;
  bags: number;
  checkin: number;
  way: number;
  garageName: string;
  colour: number;
  speed: number;
  seed: number;
  readyAt: number;
}

/**
 * An arriving party in a garage's elevator and skybridge, on the way up to their parked car: kept
 * in `People` out of sight where they went in (`People.stepAway`), to step out onto the deck as
 * themselves.
 */
export interface GarageElevatorOut {
  /** Who rides, by their index in `People`. */
  person: number;
  /** Their serial, by which they are known again when the ride ends. */
  serial: number;
  garageName: string;
  luggage: number;
  cabinLuggage: number;
  readyAt: number;
}

export interface GarageWalkStats {
  carsDrivenIn: number;
  carsParked: number;
  departingAlighted: number;
  bagsUnloaded: number;
  departingLockedUp: number;
  departingToTerminal: number;
  arrivingToDeck: number;
  bagsLoaded: number;
  carsBoarded: number;
  carsBackedOut: number;
  carsDrivenOut: number;
  coupledFromRoads: number;
  /** Departing riders whose car found no stall free, after waiting for a ramp, who went in without parking. */
  departingWithoutCar: number;
}

export interface GarageWalkCallbacks {
  /** Called when a departing car finishes parking in its open stall so `Terminals` spawns the party beside the door. */
  onCarParked(car: GarageCar, rider: GarageDepartingRider, points: CurbWaypoint[], unloadsBags: boolean): number;
  /** Called when a departing party finishes the elevator/skybridge ride into the terminal hall. */
  onDepartingAtTerminal(rider: GarageElevatorIn): void;
  /** Called when an arriving party steps out of the garage roof elevator core to walk to their parked car: who walks, or -1. */
  onArrivingOnDeck(car: GarageCar, rider: GarageElevatorOut, points: CurbWaypoint[]): number;
}

interface IncomingRoadCar {
  kind: VehicleKind;
  colour: number;
  at: number;
}

interface ActiveWalker {
  carId: number;
  direction: 'departing' | 'arriving';
  rider?: GarageDepartingRider;
}

const MAX_TURN_RATE = 4.2;
const ELEVATOR_DOOR_MX = 19.8;
const ELEVATOR_DOOR_MZ = 10.25;
const PEDESTRIAN_STRIP_Z = 9.35;
const EAST_WALKWAY_X = 20.6;
const ROAD_BUFFER_MAX = 24;
const ROAD_BUFFER_TTL = 120;

function angleDelta(from: number, to: number): number {
  let d = (to - from) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

function pickPaint(rng: Rng): number {
  const plain = rng.chance(PLAIN_SHARE);
  return CAR_PAINT[rng.int(plain ? PLAIN_PAINTS : CAR_PAINT.length)];
}

/** Choose a fitting `PARKED_MODELS` index for `stall`, preferring models whose kind matches `wantedKind` when given. */
function pickModelForStall(stall: OpenStall, rng: Rng, wantedKind?: VehicleKind): number {
  let pool = stall.fittingModels;
  if (wantedKind) {
    const matched = stall.fittingModels.filter((m) => PARKED_MODELS[m].kind === wantedKind);
    if (matched.length) pool = matched;
  }
  return rng.weighted(pool, (m) => PARKED_MODELS[m].share);
}

/** Exact parked pose inside `stall` using the same clearance rules as static `parkedCars`. */
function parkedPose(mod: GarageModule, stall: OpenStall, model: number): { x: number; y: number; h: number; heading: number; mzParked: number } {
  const sort = PARKED_MODELS[model];
  const short = Math.min(0.42, Math.max(0.16, stall.depth + mod.out - sort.length));
  const ahead = stall.depth / 2 - short - sort.length / 2;
  const c = Math.cos(stall.heading);
  const s = Math.sin(stall.heading);
  return {
    x: stall.x + c * ahead,
    y: stall.y + s * ahead,
    h: mod.deckH,
    heading: stall.heading,
    mzParked: stall.mz + stall.row * (ahead / mod.sz),
  };
}

/** Build smooth ramp-up -> straight runout past ramp walls -> aisle -> straight stall-entry driving waypoints in world space. */
function buildDriveInPath(mod: GarageModule, stall: OpenStall, mzParked: number): CarLegPoint[] {
  const spd = CONFIG.garageParking.driveSpeed;
  const slow = spd * 0.62;
  // Climb dead-center on the 5.9 m wide ramp and clear x = +12 walls completely (to x = +15.6) before turning.
  const raw: { mx: number; mz: number; my?: number; speed: number }[] = [
    { mx: -6.0, mz: 0, my: rampSurfaceY(-6.0), speed: spd },
    { mx: 12.0, mz: 0, my: KIT_DECK.height, speed: spd },
    { mx: 15.6, mz: 0, speed: slow },
  ];
  if (stall.row === 1) {
    if (stall.mx < 13.5) {
      raw.push(
        { mx: 17.6, mz: 2.6, speed: slow },
        { mx: 17.6, mz: 4.8, speed: slow },
        { mx: 16.0, mz: 5.8, speed: spd },
        { mx: Math.min(15.5, stall.mx + 2.6), mz: 5.8, speed: spd },
        { mx: stall.mx + 0.8, mz: 6.7, speed: slow },
      );
    } else {
      raw.push(
        { mx: 17.4, mz: 2.6, speed: slow },
        { mx: 17.2, mz: 4.9, speed: slow },
        { mx: stall.mx + 0.6, mz: 6.5, speed: slow },
      );
    }
    // Align squarely on the stall centreline well outside parked rear bumpers before pulling straight in.
    raw.push(
      { mx: stall.mx, mz: 7.7, speed: slow * 0.78 },
      { mx: stall.mx, mz: 9.8, speed: slow * 0.7 },
      { mx: stall.mx, mz: mzParked, speed: slow * 0.62 },
    );
  } else {
    if (stall.mx <= 14.5) {
      raw.push(
        { mx: 17.6, mz: -2.6, speed: slow },
        { mx: 17.6, mz: -4.8, speed: slow },
        { mx: 16.0, mz: -5.8, speed: spd },
        { mx: Math.min(15.5, stall.mx + 2.6), mz: -5.8, speed: spd },
        { mx: stall.mx + 0.8, mz: -6.7, speed: slow },
      );
    } else {
      raw.push(
        { mx: 17.6, mz: -2.2, speed: slow },
        { mx: Math.max(16.2, stall.mx - 0.8), mz: -5.0, speed: slow },
        { mx: stall.mx - 0.25, mz: -6.6, speed: slow * 0.85 },
      );
    }
    raw.push(
      { mx: stall.mx, mz: -7.7, speed: slow * 0.78 },
      { mx: stall.mx, mz: -9.8, speed: slow * 0.7 },
      { mx: stall.mx, mz: mzParked, speed: slow * 0.62 },
    );
  }

  return raw.map((pt) => {
    const w = localToWorld(mod, pt.mx, pt.my ?? KIT_DECK.height, pt.mz);
    return { x: w.x, y: w.y, h: w.h, speed: pt.speed, reverse: false, pause: 0 };
  });
}

/** Build smooth reverse-out-of-stall -> brief shift pause -> forward aisle -> ramp-down waypoints in world space. */
function buildDriveOutPath(mod: GarageModule, stall: OpenStall, mzParked: number): CarLegPoint[] {
  const spd = CONFIG.garageParking.driveSpeed;
  const slow = spd * 0.65;
  const rev = CONFIG.garageParking.reverseSpeed;
  const shift = CONFIG.garageParking.shiftPause;
  // Pull straight back out of the stall until front bumper clears all neighbouring parked cars before turning.
  const raw: { mx: number; mz: number; my?: number; speed: number; reverse: boolean; pause?: number }[] = [
    { mx: stall.mx, mz: mzParked, speed: rev, reverse: true },
    { mx: stall.mx, mz: stall.row * 7.6, speed: rev, reverse: true },
  ];

  if (stall.row === -1 && stall.mx > 14.5) {
    // Easternmost back-row stalls: reverse curving slightly east so nose aligns cleanly onto x = +15.6 -> ramp center.
    const backMx = Math.min(21.2, stall.mx + 1.4);
    raw.push(
      { mx: Math.min(21.0, stall.mx + 0.7), mz: -6.4, speed: rev, reverse: true },
      { mx: backMx, mz: -5.4, speed: rev, reverse: true, pause: shift },
      { mx: 18.0, mz: -2.4, speed: slow, reverse: false },
      { mx: 15.6, mz: 0, speed: slow, reverse: false },
    );
  } else {
    const backMx = Math.max(-20.4, stall.mx - 2.4);
    // Turned across the aisle at the end of the reverse as far from the ramp's side wall, in metres,
    // as on a copy of the model's own depth or deeper: on one cut back across to lie within its car
    // park's outline (10 December), the model's own measure brought a car's rear onto the wall.
    const turn = Math.max(5.6, KIT_DECK.rampHalfZ + (5.6 - KIT_DECK.rampHalfZ) / mod.sz);
    raw.push(
      { mx: Math.max(-20.4, stall.mx - 0.9), mz: stall.row * 6.5, speed: rev, reverse: true },
      { mx: backMx, mz: stall.row * turn, speed: rev, reverse: true, pause: shift },
      { mx: Math.max(backMx + 1.0, 15.8), mz: stall.row * turn, speed: spd, reverse: false },
      { mx: 18.0, mz: stall.row * 3.8, speed: slow, reverse: false },
      { mx: 18.0, mz: stall.row * 1.2, speed: slow, reverse: false },
      { mx: 15.6, mz: 0, speed: slow, reverse: false },
    );
  }

  raw.push(
    { mx: 12.0, mz: 0, my: KIT_DECK.height, speed: spd, reverse: false },
    { mx: -6.0, mz: 0, my: rampSurfaceY(-6.0), speed: spd, reverse: false },
  );

  return raw.map((pt) => {
    const w = localToWorld(mod, pt.mx, pt.my ?? KIT_DECK.height, pt.mz);
    return { x: w.x, y: w.y, h: w.h, speed: pt.speed, reverse: pt.reverse, pause: pt.pause ?? 0 };
  });
}

/** Clean up near-duplicate plain waypoints while preserving dwell and action steps. */
function cleanDeckWalk(points: readonly CurbWaypoint[]): CurbWaypoint[] {
  const out: CurbWaypoint[] = [];
  for (const pt of points) {
    const prev = out.at(-1);
    const keep = Boolean(pt.dwell || pt.action || prev?.dwell || prev?.action);
    if (!keep && prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.25) continue;
    out.push({ ...pt });
  }
  return out;
}

/** Compute door, rear-trunk, and elevator-core anchors for a parked car in `stall`. */
function carWalkAnchors(mod: GarageModule, stall: OpenStall, car: GarageCar): {
  door: CurbWaypoint;
  corner: CurbWaypoint;
  trunk: CurbWaypoint;
  stripAtStall: CurbWaypoint;
  elevator: CurbWaypoint;
  faceCar: number;
  faceTrunk: number;
  faceElevator: number;
} {
  const sort = PARKED_MODELS[car.model];
  const side = stall.staticRight && !stall.staticLeft ? -1 : 1;
  const doorOffset = Math.min(stall.width * 0.48, sort.width * 0.5 + 0.3);
  const doorMx = stall.mx + side * (doorOffset / mod.sx);
  const doorMz = car.mzParked - stall.row * (0.35 / mod.sz);
  const trunkDist = sort.length * 0.5 + 0.62;
  const trunkMz = car.mzParked - stall.row * (trunkDist / mod.sz);

  const doorW = localToWorld(mod, doorMx, KIT_DECK.height, doorMz);
  const cornerW = localToWorld(mod, doorMx, KIT_DECK.height, trunkMz);
  const trunkW = localToWorld(mod, stall.mx, KIT_DECK.height, trunkMz);
  const stripW = localToWorld(mod, stall.mx, KIT_DECK.height, stall.row * PEDESTRIAN_STRIP_Z);
  const elevW = localToWorld(mod, ELEVATOR_DOOR_MX, KIT_DECK.height, ELEVATOR_DOOR_MZ);

  return {
    door: { x: doorW.x, y: doorW.y, height: doorW.h },
    corner: { x: cornerW.x, y: cornerW.y, height: cornerW.h },
    trunk: { x: trunkW.x, y: trunkW.y, height: trunkW.h },
    stripAtStall: { x: stripW.x, y: stripW.y, height: stripW.h },
    elevator: { x: elevW.x, y: elevW.y, height: elevW.h },
    faceCar: Math.atan2(car.parkY - doorW.y, car.parkX - doorW.x),
    faceTrunk: stall.heading,
    faceElevator: mod.facing,
  };
}

/** Walk route from a newly parked car to the module's elevator/stair core (door -> rear trunk unload -> lock up -> aisle -> elevator). */
function buildWalkToCore(mod: GarageModule, stall: OpenStall, car: GarageCar, hasBags: boolean, rng: Rng): CurbWaypoint[] {
  const a = carWalkAnchors(mod, stall, car);
  const cfg = CONFIG.garageParking;
  const pts: CurbWaypoint[] = [];
  if (hasBags) {
    pts.push({ ...a.door, dwell: rng.range(...cfg.alight), face: a.faceCar });
    pts.push(a.corner);
    pts.push({ ...a.trunk, dwell: rng.range(...cfg.trunk), face: a.faceTrunk, action: 'unloadBags' });
    pts.push({ ...a.trunk, dwell: rng.range(...cfg.lockUp), face: a.faceTrunk, action: 'farewellDone' });
  } else {
    pts.push({ ...a.door, dwell: rng.range(...cfg.alight) + rng.range(...cfg.lockUp), face: a.faceCar, action: 'farewellDone' });
    pts.push(a.corner);
  }
  pts.push(a.stripAtStall);
  if (stall.row === 1) {
    const eastFront = localToWorld(mod, Math.max(stall.mx, 19.2), KIT_DECK.height, PEDESTRIAN_STRIP_Z);
    pts.push({ x: eastFront.x, y: eastFront.y, height: eastFront.h });
  } else {
    const eastBack = localToWorld(mod, Math.max(stall.mx, EAST_WALKWAY_X), KIT_DECK.height, -PEDESTRIAN_STRIP_Z);
    const eastFront = localToWorld(mod, EAST_WALKWAY_X, KIT_DECK.height, PEDESTRIAN_STRIP_Z);
    pts.push({ x: eastBack.x, y: eastBack.y, height: eastBack.h });
    pts.push({ x: eastFront.x, y: eastFront.y, height: eastFront.h });
  }
  pts.push({ ...a.elevator, dwell: 1.0, face: a.faceElevator });
  return cleanDeckWalk(pts);
}

/** Walk route from the module's elevator/stair core back to an arriving traveller's parked car (elevator -> aisle -> rear trunk load -> door board). */
function buildWalkFromCore(mod: GarageModule, stall: OpenStall, car: GarageCar, hasBags: boolean, rng: Rng): CurbWaypoint[] {
  const a = carWalkAnchors(mod, stall, car);
  const cfg = CONFIG.garageParking;
  const pts: CurbWaypoint[] = [{ ...a.elevator }];
  if (stall.row === 1) {
    const eastFront = localToWorld(mod, Math.max(stall.mx, 19.2), KIT_DECK.height, PEDESTRIAN_STRIP_Z);
    pts.push({ x: eastFront.x, y: eastFront.y, height: eastFront.h });
  } else {
    const eastFront = localToWorld(mod, EAST_WALKWAY_X, KIT_DECK.height, PEDESTRIAN_STRIP_Z);
    const eastBack = localToWorld(mod, Math.max(stall.mx, EAST_WALKWAY_X), KIT_DECK.height, -PEDESTRIAN_STRIP_Z);
    pts.push({ x: eastFront.x, y: eastFront.y, height: eastFront.h });
    pts.push({ x: eastBack.x, y: eastBack.y, height: eastBack.h });
  }
  pts.push(a.stripAtStall);
  if (hasBags) {
    pts.push({ ...a.trunk, dwell: rng.range(...cfg.trunk), face: a.faceTrunk, action: 'loadBags' });
  }
  pts.push(a.corner);
  pts.push({ ...a.door, dwell: rng.range(...cfg.board), face: a.faceCar, action: 'farewellDone' });
  return cleanDeckWalk(pts);
}

export class GarageWalks {
  readonly decks: readonly GarageDeck[];
  readonly stats: GarageWalkStats = {
    carsDrivenIn: 0,
    carsParked: 0,
    departingAlighted: 0,
    bagsUnloaded: 0,
    departingLockedUp: 0,
    departingToTerminal: 0,
    arrivingToDeck: 0,
    bagsLoaded: 0,
    carsBoarded: 0,
    carsBackedOut: 0,
    carsDrivenOut: 0,
    coupledFromRoads: 0,
    departingWithoutCar: 0,
  };
  private readonly deckByName = new Map<string, GarageDeck>();
  private readonly moduleByKey = new Map<string, GarageModule>();
  private readonly stallByKey = new Map<string, OpenStall>();
  private readonly rng: Rng;
  private readonly activeCars: GarageCar[] = [];
  private readonly carById = new Map<number, GarageCar>();
  private readonly occupiedStalls = new Set<string>();
  /** Module keys (`${surface}:${moduleIndex}`) that currently have a moving car (max 1 mover per module). */
  private readonly movingOnModule = new Set<string>();
  private readonly walkers = new Map<number, ActiveWalker>();
  private readonly pendingCars: GarageDepartingRider[] = [];
  private readonly elevatorIn: GarageElevatorIn[] = [];
  private readonly elevatorOut: GarageElevatorOut[] = [];
  private readonly incomingRoadCars = new Map<string, IncomingRoadCar[]>();
  private nextCarId = 1;
  private now = 0;

  constructor(layout: Layout, rng: Rng) {
    this.rng = rng;
    this.decks = terminalGarageDecks(layout);
    for (const deck of this.decks) {
      this.deckByName.set(deck.name, deck);
      for (const mod of deck.modules) {
        this.moduleByKey.set(`${deck.surface}:${mod.index}`, mod);
        for (const stall of mod.openStalls) {
          this.stallByKey.set(`${deck.surface}:${stall.stallIndex}`, stall);
        }
      }
    }
  }

  /** All dynamic cars currently driving on or parked on SFO's terminal parking garage roof decks. */
  get cars(): readonly GarageCar[] {
    return this.activeCars;
  }

  hasGarage(name: string): boolean {
    return this.deckByName.has(name);
  }

  isWalking(person: number): boolean {
    return this.walkers.has(person);
  }

  /** Car id coupled to a walking person on a garage deck, or `-1`. */
  carForPerson(person: number): number {
    return this.walkers.get(person)?.carId ?? -1;
  }

  /** Read-only summary of a garage-deck walker's garage and direction, or null if not on a garage deck. */
  walkerInfo(person: number): { garageName: string; direction: 'entering' | 'leaving'; carId: number } | null {
    const w = this.walkers.get(person);
    if (!w) return null;
    const car = this.activeCars.find((c) => c.id === w.carId);
    return { garageName: car?.garageName ?? 'Parking Garage', direction: w.direction === 'departing' ? 'entering' : 'leaving', carId: w.carId };
  }

  /**
   * Departing passengers currently inside a car driving up the ramp, waiting for a free ramp, or
   * riding the elevator into the terminal without having stepped out onto the deck. Those riding it
   * from the deck are still in `People`, and counted there.
   */
  departingInTransit(): number {
    let n = 0;
    for (const r of this.pendingCars) n += r.size;
    for (const c of this.activeCars) if (c.departingRider) n += c.departingRider.size;
    for (const r of this.elevatorIn) if (r.person < 0) n += r.size;
    return n;
  }

  /**
   * The elevator ride `person` is on, between a garage's deck and its terminal, and who it was
   * started for (`serial`), or null for anyone not riding one: `entering` the terminal, down from the
   * deck, or `leaving` it, up to their car.
   */
  rideOf(person: number): { garageName: string; direction: 'entering' | 'leaving'; serial: number } | null {
    if (person < 0) return null;
    for (const r of this.elevatorIn) if (r.person === person) return { garageName: r.garageName, direction: 'entering', serial: r.serial };
    for (const r of this.elevatorOut) if (r.person === person) return { garageName: r.garageName, direction: 'leaving', serial: r.serial };
    return null;
  }

  /** Observe live road cars entering `Domestic Garage`, `Garage A`, or `Garage G` without mutating road traffic. */
  connectRoads(roads: RoadSim): void {
    const linkToGarage = new Map<number, string>();
    for (const p of roads.airport.parksIn) {
      if (!this.deckByName.has(p.park.name)) continue;
      for (const link of p.ways) linkToGarage.set(link.id, p.park.name);
    }
    const prevLeave = roads.traffic.onLeave;
    roads.traffic.onLeave = (vehicle) => {
      prevLeave?.(vehicle);
      if (vehicle.purpose !== PURPOSE.toGarage) return;
      const garageName = linkToGarage.get(vehicle.link);
      if (!garageName) return;
      const buf = this.incomingRoadCars.get(garageName) ?? [];
      buf.push({ kind: vehicle.kind, colour: vehicle.colour, at: this.now });
      if (buf.length > ROAD_BUFFER_MAX) buf.shift();
      this.incomingRoadCars.set(garageName, buf);
    };
  }

  /** Schedule a departing party arriving by car into `rider.garageName`. */
  scheduleDeparture(rider: GarageDepartingRider, now: number): boolean {
    const deck = this.deckByName.get(rider.garageName);
    if (!deck) return false;
    this.now = now;
    if (!this.trySpawnDrivingIn(deck, rider, now)) {
      this.pendingCars.push(rider);
    }
    return true;
  }

  /** Begin an arriving party's elevator/skybridge ride from the terminal's garage exit up to the garage roof. */
  enterReturnElevator(rider: Omit<GarageElevatorOut, 'readyAt'>, now: number): boolean {
    if (!this.deckByName.has(rider.garageName)) return false;
    this.now = now;
    const transit = this.rng.range(...CONFIG.garageParking.elevatorTransit);
    this.elevatorOut.push({ ...rider, readyAt: now + transit });
    return true;
  }

  /**
   * Called when a departing roof walker reaches the garage's elevator/stair core door: into the
   * elevator, `person` of serial `serial`, to step out into the terminal hall when the ride ends
   * (`GarageWalkCallbacks.onDepartingAtTerminal`). The ride, or null for anyone not walking in
   * from a car parked here.
   */
  enterElevator(person: number, serial: number, now: number): GarageElevatorIn | null {
    const w = this.walkers.get(person);
    if (!w) return null;
    this.walkers.delete(person);
    const car = this.carById.get(w.carId);
    if (car && car.person === person) car.person = -1;
    if (w.direction !== 'departing' || !w.rider) return null;
    const transit = this.rng.range(...CONFIG.garageParking.elevatorTransit);
    const ride: GarageElevatorIn = {
      person,
      serial,
      visit: w.rider.visit,
      size: w.rider.size,
      bags: w.rider.bags,
      checkin: w.rider.checkin,
      way: w.rider.way,
      garageName: w.rider.garageName,
      colour: w.rider.colour,
      speed: w.rider.speed,
      seed: w.rider.seed,
      readyAt: now + transit,
    };
    this.elevatorIn.push(ride);
    return ride;
  }

  /** Called when an arriving roof walker steps into their parked car (starts the car's departure if not already scheduled). */
  finishBoardingCar(person: number, now: number): void {
    const w = this.walkers.get(person);
    if (!w) return;
    this.walkers.delete(person);
    const car = this.carById.get(w.carId);
    if (car) {
      if (car.person === person) car.person = -1;
      if (w.direction === 'arriving' && car.state === 'parked') {
        car.state = 'leavingSoon';
        car.leaveAt = now + CONFIG.garageParking.driveOffDelay;
        car.reservedForReturn = false;
        this.stats.carsBoarded += 1;
      }
    }
  }

  /** Handle `unloadBags`, `loadBags`, and `farewellDone` actions during a garage roof walk. */
  onAction(person: number, action: CurbAction, now: number): void {
    const w = this.walkers.get(person);
    if (!w) return;
    if (action === 'unloadBags') {
      this.stats.bagsUnloaded += 1;
      return;
    }
    if (action === 'loadBags') {
      this.stats.bagsLoaded += 1;
      return;
    }
    if (w.direction === 'departing') {
      this.stats.departingLockedUp += 1;
      return;
    }
    const car = this.carById.get(w.carId);
    if (car && car.state === 'parked') {
      car.state = 'leavingSoon';
      car.leaveAt = now + CONFIG.garageParking.driveOffDelay;
      car.reservedForReturn = false;
      this.stats.carsBoarded += 1;
    }
  }

  /** Clean up if a walking person is removed unexpectedly. */
  forgetPerson(person: number, now: number): void {
    const w = this.walkers.get(person);
    if (!w) return;
    this.walkers.delete(person);
    const car = this.carById.get(w.carId);
    if (car && car.person === person) {
      car.person = -1;
      if (w.direction === 'arriving' && car.state === 'parked') {
        car.state = 'leavingSoon';
        car.leaveAt = now + CONFIG.garageParking.driveOffDelay;
        car.reservedForReturn = false;
      }
    }
  }

  /** Advance all garage cars, spawn alighting/returning deck walkers, and complete elevator transits. */
  step(now: number, dt: number, cb: GarageWalkCallbacks): void {
    this.now = now;

    // 1. Dispatch queued departing cars onto newly freed garage modules.
    for (let i = 0; i < this.pendingCars.length; ) {
      const rider = this.pendingCars[i];
      const deck = this.deckByName.get(rider.garageName);
      if (!deck) {
        this.pendingCars.splice(i, 1);
        continue;
      }
      if (this.trySpawnDrivingIn(deck, rider, now)) {
        this.pendingCars.splice(i, 1);
        continue;
      }
      if (now - rider.since >= CONFIG.garageParking.maxModuleWait) {
        // Fallback after waiting: park straight into an open stall so the passenger never misses their flight.
        const parked = this.spawnAlreadyParked(deck, rider.wayX, rider.wayY, now, false);
        this.pendingCars.splice(i, 1);
        if (parked) this.alightDepartingFromCar(parked, rider, cb);
        else {
          this.stats.departingWithoutCar += 1;
          this.elevatorIn.push({
            person: -1,
            serial: -1,
            visit: rider.visit,
            size: rider.size,
            bags: rider.bags,
            checkin: rider.checkin,
            way: rider.way,
            garageName: rider.garageName,
            colour: rider.colour,
            speed: rider.speed,
            seed: rider.seed,
            readyAt: now + 2,
          });
        }
        continue;
      }
      i += 1;
    }

    // 2. Capture previous poses and advance every active dynamic car.
    for (let i = this.activeCars.length - 1; i >= 0; i -= 1) {
      const car = this.activeCars[i];
      car.px = car.x;
      car.py = car.y;
      car.ph = car.h;
      car.pheading = car.heading;
      car.ppitch = car.pitch;

      if (car.state === 'leavingSoon') {
        if (now >= car.leaveAt) {
          const modKey = `${car.surface}:${car.moduleIndex}`;
          if (!this.movingOnModule.has(modKey)) {
            const mod = this.moduleByKey.get(modKey);
            const stall = this.stallByKey.get(`${car.surface}:${car.stallIndex}`);
            if (mod && stall) {
              car.state = 'drivingOut';
              car.path = buildDriveOutPath(mod, stall, car.mzParked);
              car.pathIdx = 1;
              car.pauseLeft = 0;
              this.movingOnModule.add(modKey);
              this.stats.carsBackedOut += 1;
            } else {
              this.removeCarAt(i);
            }
          }
        }
        continue;
      }

      if (car.state === 'parked') continue;

      const done = this.advanceCar(car, dt);
      if (!done) continue;

      const modKey = `${car.surface}:${car.moduleIndex}`;
      this.movingOnModule.delete(modKey);

      if (car.state === 'drivingIn') {
        car.state = 'parked';
        car.x = car.parkX;
        car.y = car.parkY;
        car.h = car.parkH;
        car.heading = car.parkHeading;
        car.pitch = 0;
        car.parkedAt = now;
        car.path = [];
        car.pathIdx = 0;
        this.stats.carsParked += 1;
        const rider = car.departingRider;
        car.departingRider = null;
        if (rider) this.alightDepartingFromCar(car, rider, cb);
      } else if (car.state === 'drivingOut') {
        this.stats.carsDrivenOut += 1;
        this.removeCarAt(i);
      }
    }

    // 3. Complete departing elevator/skybridge transits into the terminal hall.
    for (let i = 0; i < this.elevatorIn.length; ) {
      if (this.elevatorIn[i].readyAt > now) {
        i += 1;
        continue;
      }
      const rider = this.elevatorIn.splice(i, 1)[0];
      this.stats.departingToTerminal += 1;
      cb.onDepartingAtTerminal(rider);
    }

    // 4. Complete arriving elevator/skybridge transits onto the garage roof deck.
    for (let i = 0; i < this.elevatorOut.length; ) {
      if (this.elevatorOut[i].readyAt > now) {
        i += 1;
        continue;
      }
      const rider = this.elevatorOut.splice(i, 1)[0];
      const deck = this.deckByName.get(rider.garageName);
      if (!deck) continue;
      let car = this.pickParkedCarForReturn(deck);
      if (!car) car = this.spawnAlreadyParked(deck, 0, 0, now, true);
      if (!car) {
        // Every open stall in this garage is momentarily occupied: recycle the oldest idle car and retry next tick.
        this.recycleOldestIdle(deck, now);
        this.elevatorOut.push({ ...rider, readyAt: now + 1 });
        continue;
      }
      car.reservedForReturn = true;
      const mod = this.moduleByKey.get(`${car.surface}:${car.moduleIndex}`)!;
      const stall = this.stallByKey.get(`${car.surface}:${car.stallIndex}`)!;
      const hasBags = rider.luggage > 0 || rider.cabinLuggage > 0;
      const points = buildWalkFromCore(mod, stall, car, hasBags, this.rng);
      const person = cb.onArrivingOnDeck(car, rider, points);
      if (person >= 0) {
        car.person = person;
        this.walkers.set(person, { carId: car.id, direction: 'arriving' });
        this.stats.arrivingToDeck += 1;
      } else {
        car.reservedForReturn = false;
      }
    }
  }

  /** Deterministic hash contribution for `Terminals.checksum()`. */
  mixChecksum(h: number): number {
    h = Math.imul(h ^ this.activeCars.length, 16777619) >>> 0;
    for (const c of this.activeCars) {
      h = Math.imul(h ^ (c.id * 31 + Math.round(c.x * 10)), 16777619) >>> 0;
      h = Math.imul(h ^ Math.round(c.y * 10), 16777619) >>> 0;
    }
    return h;
  }

  private alightDepartingFromCar(car: GarageCar, rider: GarageDepartingRider, cb: GarageWalkCallbacks): void {
    const mod = this.moduleByKey.get(`${car.surface}:${car.moduleIndex}`);
    const stall = this.stallByKey.get(`${car.surface}:${car.stallIndex}`);
    if (!mod || !stall) {
      this.elevatorIn.push({
        person: -1,
        serial: -1,
        visit: rider.visit,
        size: rider.size,
        bags: rider.bags,
        checkin: rider.checkin,
        way: rider.way,
        garageName: rider.garageName,
        colour: rider.colour,
        speed: rider.speed,
        seed: rider.seed,
        readyAt: this.now + 2,
      });
      return;
    }
    const hasBags = rider.bags > 0 || rider.cabin > 0;
    const points = buildWalkToCore(mod, stall, car, hasBags, this.rng);
    const person = cb.onCarParked(car, rider, points, hasBags);
    if (person >= 0) {
      car.person = person;
      this.walkers.set(person, { carId: car.id, direction: 'departing', rider });
      this.stats.departingAlighted += 1;
    }
  }

  private takeIncomingRoadCar(garageName: string, now: number): IncomingRoadCar | null {
    const buf = this.incomingRoadCars.get(garageName);
    if (!buf?.length) return null;
    while (buf.length && now - buf[0].at > ROAD_BUFFER_TTL) buf.shift();
    if (!buf.length) return null;
    this.stats.coupledFromRoads += 1;
    return buf.shift()!;
  }

  private pickFreeSlot(deck: GarageDeck, prefX: number, prefY: number, requireFreeRamp: boolean): { mod: GarageModule; stall: OpenStall } | null {
    const candidates: { mod: GarageModule; free: OpenStall[]; dist: number }[] = [];
    for (const mod of deck.modules) {
      if (requireFreeRamp && this.movingOnModule.has(`${deck.surface}:${mod.index}`)) continue;
      const free = mod.openStalls.filter((s) => !this.occupiedStalls.has(`${deck.surface}:${s.stallIndex}`));
      if (!free.length) continue;
      const dist = prefX !== 0 || prefY !== 0 ? Math.hypot(mod.x - prefX, mod.y - prefY) : 0;
      candidates.push({ mod, free, dist });
    }
    if (!candidates.length) return null;
    // On Domestic Garage, favour modules near the passenger's terminal side while spreading cars across the roof.
    candidates.sort((a, b) => a.dist - b.dist || a.mod.index - b.mod.index);
    const pool = candidates.slice(0, Math.min(candidates.length, 8));
    const chosen = this.rng.pick(pool);
    const stall = this.rng.pick(chosen.free);
    return { mod: chosen.mod, stall };
  }

  private garageCarCount(surface: number): number {
    let n = 0;
    for (const c of this.activeCars) if (c.surface === surface) n += 1;
    return n;
  }

  private recycleOldestIdle(deck: GarageDeck, now: number): boolean {
    let oldestIdx = -1;
    let oldestAt = Infinity;
    for (let i = 0; i < this.activeCars.length; i += 1) {
      const c = this.activeCars[i];
      if (c.surface !== deck.surface || c.state !== 'parked' || c.person >= 0 || c.reservedForReturn) continue;
      if (now - c.parkedAt < 30) continue;
      if (c.parkedAt < oldestAt) {
        oldestAt = c.parkedAt;
        oldestIdx = i;
      }
    }
    if (oldestIdx < 0) return false;
    this.removeCarAt(oldestIdx);
    return true;
  }

  private trySpawnDrivingIn(deck: GarageDeck, rider: GarageDepartingRider, now: number): boolean {
    if (this.garageCarCount(deck.surface) >= CONFIG.garageParking.maxCarsPerGarage) {
      this.recycleOldestIdle(deck, now);
    }
    const slot = this.pickFreeSlot(deck, rider.wayX, rider.wayY, true);
    if (!slot) return false;
    const { mod, stall } = slot;
    const roadCar = this.takeIncomingRoadCar(deck.name, now);
    const model = pickModelForStall(stall, this.rng, roadCar?.kind);
    const colour = roadCar ? roadCar.colour : pickPaint(this.rng);
    const pose = parkedPose(mod, stall, model);
    const path = buildDriveInPath(mod, stall, pose.mzParked);
    const p0 = path[0];
    const p1 = path[1];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const horiz = Math.hypot(dx, dy) || 1;
    const heading = Math.atan2(dy, dx);
    const pitch = Math.atan2(p1.h - p0.h, horiz);

    const car: GarageCar = {
      id: this.nextCarId++,
      garageName: deck.name,
      surface: deck.surface,
      moduleIndex: mod.index,
      stallIndex: stall.stallIndex,
      model,
      colour,
      state: 'drivingIn',
      x: p0.x,
      y: p0.y,
      h: p0.h,
      heading,
      pitch,
      px: p0.x,
      py: p0.y,
      ph: p0.h,
      pheading: heading,
      ppitch: pitch,
      parkX: pose.x,
      parkY: pose.y,
      parkH: pose.h,
      parkHeading: pose.heading,
      mzParked: pose.mzParked,
      parkedAt: now,
      leaveAt: -1,
      person: -1,
      departingRider: rider,
      reservedForReturn: false,
      path,
      pathIdx: 1,
      pauseLeft: 0,
    };
    this.activeCars.push(car);
    this.carById.set(car.id, car);
    this.occupiedStalls.add(`${deck.surface}:${stall.stallIndex}`);
    this.movingOnModule.add(`${deck.surface}:${mod.index}`);
    this.stats.carsDrivenIn += 1;
    return true;
  }

  private spawnAlreadyParked(deck: GarageDeck, prefX: number, prefY: number, now: number, forReturn: boolean): GarageCar | null {
    if (this.garageCarCount(deck.surface) >= CONFIG.garageParking.maxCarsPerGarage) {
      this.recycleOldestIdle(deck, now);
    }
    const slot = this.pickFreeSlot(deck, prefX, prefY, false);
    if (!slot) return null;
    const { mod, stall } = slot;
    const model = pickModelForStall(stall, this.rng);
    const colour = pickPaint(this.rng);
    const pose = parkedPose(mod, stall, model);
    const car: GarageCar = {
      id: this.nextCarId++,
      garageName: deck.name,
      surface: deck.surface,
      moduleIndex: mod.index,
      stallIndex: stall.stallIndex,
      model,
      colour,
      state: 'parked',
      x: pose.x,
      y: pose.y,
      h: pose.h,
      heading: pose.heading,
      pitch: 0,
      px: pose.x,
      py: pose.y,
      ph: pose.h,
      pheading: pose.heading,
      ppitch: 0,
      parkX: pose.x,
      parkY: pose.y,
      parkH: pose.h,
      parkHeading: pose.heading,
      mzParked: pose.mzParked,
      parkedAt: forReturn ? now - 1800 : now,
      leaveAt: -1,
      person: -1,
      departingRider: null,
      reservedForReturn: false,
      path: [],
      pathIdx: 0,
      pauseLeft: 0,
    };
    this.activeCars.push(car);
    this.carById.set(car.id, car);
    this.occupiedStalls.add(`${deck.surface}:${stall.stallIndex}`);
    this.stats.carsParked += 1;
    return car;
  }

  private pickParkedCarForReturn(deck: GarageDeck): GarageCar | null {
    let best: GarageCar | null = null;
    for (const c of this.activeCars) {
      if (c.surface !== deck.surface || c.state !== 'parked' || c.person >= 0 || c.reservedForReturn) continue;
      if (!best || c.parkedAt < best.parkedAt) best = c;
    }
    return best;
  }

  private removeCarAt(index: number): void {
    const car = this.activeCars[index];
    this.activeCars.splice(index, 1);
    this.carById.delete(car.id);
    this.occupiedStalls.delete(`${car.surface}:${car.stallIndex}`);
    if (car.state === 'drivingIn' || car.state === 'drivingOut') {
      this.movingOnModule.delete(`${car.surface}:${car.moduleIndex}`);
    }
  }

  private advanceCar(car: GarageCar, dt: number): boolean {
    if (car.pauseLeft > 0) {
      car.pauseLeft = Math.max(0, car.pauseLeft - dt);
      return false;
    }
    let remain = dt;
    while (remain > 1e-6 && car.pathIdx < car.path.length) {
      const target = car.path[car.pathIdx];
      const dx = target.x - car.x;
      const dy = target.y - car.y;
      const dh = target.h - car.h;
      const dist = Math.hypot(dx, dy, dh);
      const speed = target.speed;
      if (dist < 1e-4) {
        car.x = target.x;
        car.y = target.y;
        car.h = target.h;
        car.pathIdx += 1;
        if (target.pause > 0) {
          car.pauseLeft = target.pause;
          return false;
        }
        continue;
      }
      const horiz = Math.hypot(dx, dy);
      const desiredHeading = target.reverse ? Math.atan2(-dy, -dx) : Math.atan2(dy, dx);
      const desiredPitch = horiz > 1e-3 ? Math.atan2(target.reverse ? -dh : dh, horiz) : 0;
      const stepDist = speed * remain;
      const turn = angleDelta(car.heading, desiredHeading);
      const maxTurn = MAX_TURN_RATE * remain;
      car.heading += Math.max(-maxTurn, Math.min(maxTurn, turn));
      car.pitch += (desiredPitch - car.pitch) * Math.min(1, remain * 6);

      if (stepDist >= dist) {
        car.x = target.x;
        car.y = target.y;
        car.h = target.h;
        remain -= dist / speed;
        car.pathIdx += 1;
        if (target.pause > 0) {
          car.pauseLeft = target.pause;
          return false;
        }
      } else {
        const frac = stepDist / dist;
        car.x += dx * frac;
        car.y += dy * frac;
        car.h += dh * frac;
        remain = 0;
      }
    }
    return car.pathIdx >= car.path.length;
  }
}
