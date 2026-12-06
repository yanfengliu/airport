// Made-up merges, forks and lane drops, with the lanes fitted as the map's are (road-fit.ts), and
// streams of traffic to run through them: scenes small enough to say what ought to happen, and to
// count what does.

import { fitRoads } from '../../src/shared/road-fit.ts';
import type { Roads } from '../../src/shared/layout.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { RoadNet } from '../../src/sim/roads/net.ts';
import { VehiclePoser, type Pose } from '../../src/sim/roads/pose.ts';
import { RoadTraffic, type Vehicle, type VehicleKind } from '../../src/sim/roads/traffic.ts';
import { Rng } from '../../src/sim/rng.ts';
import { lightsAt, roadsOf, type Scene, type Way } from './small-roads.ts';

/** A scene whose one-way roads have had their lanes put where they lie, and the roads as they were given. */
export interface FittedScene extends Scene {
  mapped: Roads;
}

/** The roads of `ways`, their lanes fitted, with lights at the nodes at `lights`. */
export function fittedScene(ways: readonly Way[], speed: number, lights: readonly (readonly number[])[] = []): FittedScene {
  const mapped = roadsOf(ways, speed);
  lightsAt(mapped, lights);
  const roads = fitRoads(mapped);
  const net = new RoadNet(roads);
  return { mapped, roads, net, traffic: new RoadTraffic(net), poser: new VehiclePoser(net), link: (way) => net.links.find((l) => l.edge === way && l.from === roads.edges[way].a)!.id };
}

/**
 * A street with a turning lane. Way 0 runs two lanes east to a node at the origin; way 1 is a piece
 * of three lanes `length` metres long; from its end way 2 carries two lanes straight on and way 3
 * takes one off to the right. The piece's third lane opens at the origin, on the right, and leads
 * only to the road that turns off. Limits of `speed` m/s; the road before is `before` metres long.
 */
export function turningLane(length: number, speed = 13, before = 500): FittedScene {
  const cls = 'secondary' as const;
  const ways: Way[] = [
    { pts: [[-before, 0], [0, 0]], lanes: 2, back: 0, cls },
    { pts: [[0, 0], [length, 0]], lanes: 3, back: 0, cls },
    { pts: [[length, 0], [length + 500, 0]], lanes: 2, back: 0, cls },
    { pts: [[length, 0], [length + 30, -4], [length + 55, -16], [length + 70, -36], [length + 75, -200]], lanes: 1, back: 0, cls },
  ];
  return fittedScene(ways, speed);
}

/** Vehicles coming onto a way, so many an hour, each to drive one of `routes`: the ways after the first, and the share of the stream that takes them. */
export interface Stream {
  way: number;
  perHour: number;
  routes: readonly (readonly [readonly number[], number])[];
}

export interface Made {
  ways: Way[];
  streams: Stream[];
  speed: number;
}

const M = 'motorway' as const;
const L = 'motorway_link' as const;
/** A slip road's line as the map draws one: in from 90 m to the side over 600 m, to the middle of the road it joins at (0, 0). `side` is 1 for the right of a road going east. */
export const slipIn = (side: number): number[][] => [[-600, -90 * side], [-450, -60 * side], [-300, -30 * side], [-200, -14 * side], [-100, -4 * side], [0, 0]];
/** And out again from the middle of the road at (x, 0). */
export const slipOut = (x: number, side: number): number[][] => [[x, 0], [x + 100, -4 * side], [x + 200, -14 * side], [x + 300, -30 * side], [x + 450, -60 * side], [x + 600, -90 * side]];

/**
 * The scenes, each with the traffic a road of its kind carries when it is busy. The main road runs
 * east along y = 0 and the node is at x = 0; ways are numbered as given.
 */
export const SCENES = {
  // A slip road of one lane joins two lanes that stay two.
  taper: { speed: 29, ways: [{ pts: [[-600, 0], [0, 0]], lanes: 2, back: 0, cls: M }, { pts: slipIn(1), lanes: 1, back: 0, cls: L, speed: 22 }, { pts: [[0, 0], [600, 0]], lanes: 2, back: 0, cls: M }], streams: [{ way: 0, perHour: 2800, routes: [[[2], 1]] }, { way: 1, perHour: 800, routes: [[[2], 1]] }] },
  // The same, and the road after has a lane more.
  gain: { speed: 29, ways: [{ pts: [[-600, 0], [0, 0]], lanes: 2, back: 0, cls: M }, { pts: slipIn(1), lanes: 1, back: 0, cls: L, speed: 22 }, { pts: [[0, 0], [600, 0]], lanes: 3, back: 0, cls: M }], streams: [{ way: 0, perHour: 3200, routes: [[[2], 1]] }, { way: 1, perHour: 1200, routes: [[[2], 1]] }] },
  // Five lanes and a ramp of two become six, and 161 m on five carry on and two leave. Of the
  // ramp's lanes one runs into the road's last lane and the other into the lane that leaves, so
  // what comes on to carry on comes by one lane and takes turns with the road's: the ramp carries
  // about 1,100 an hour, and 1,000 is a busy one (`WEAVE_FULL` is one with more than it carries).
  weave: {
    speed: 29,
    ways: [{ pts: [[-600, 0], [0, 0]], lanes: 5, back: 0, cls: M }, { pts: slipIn(1), lanes: 2, back: 0, cls: L, speed: 22 }, { pts: [[0, 0], [161, 0]], lanes: 6, back: 0, cls: M }, { pts: [[161, 0], [800, 0]], lanes: 5, back: 0, cls: M }, { pts: slipOut(161, 1), lanes: 2, back: 0, cls: L, speed: 22 }],
    streams: [{ way: 0, perHour: 5750, routes: [[[2, 3], 0.88], [[2, 4], 0.12]] }, { way: 1, perHour: 1000, routes: [[[2, 3], 0.9], [[2, 4], 0.1]] }],
  },
  // Three lanes and a ramp of two become three: two lanes too many.
  double: { speed: 29, ways: [{ pts: [[-600, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: slipIn(1), lanes: 2, back: 0, cls: L, speed: 22 }, { pts: [[0, 0], [600, 0]], lanes: 3, back: 0, cls: M }], streams: [{ way: 0, perHour: 3600, routes: [[[2], 1]] }, { way: 1, perHour: 900, routes: [[[2], 1]] }] },
  // Four lanes and a ramp of two become six, and 96 m on five: the ramp's two lanes are one from there, as on US 101 south after the ramp from I 380.
  squeeze: {
    speed: 29,
    ways: [{ pts: [[-600, 0], [0, 0]], lanes: 4, back: 0, cls: M }, { pts: slipIn(1), lanes: 2, back: 0, cls: L }, { pts: [[0, 0], [96, 0]], lanes: 6, back: 0, cls: M }, { pts: [[96, 0], [700, 0]], lanes: 5, back: 0, cls: M }],
    streams: [{ way: 0, perHour: 4600, routes: [[[2, 3], 1]] }, { way: 1, perHour: 1500, routes: [[[2, 3], 1]] }],
  },
  // Three lanes become two.
  drop: { speed: 29, ways: [{ pts: [[-600, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [600, 0]], lanes: 2, back: 0, cls: M }], streams: [{ way: 0, perHour: 3300, routes: [[[1], 1]] }] },
  // Three lanes part into two and a slip road of one.
  fork: { speed: 29, ways: [{ pts: [[-600, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [600, 0]], lanes: 2, back: 0, cls: M }, { pts: slipOut(0, 1), lanes: 1, back: 0, cls: L, speed: 22 }], streams: [{ way: 0, perHour: 4200, routes: [[[1], 0.75], [[2], 0.25]] }] },
  // Three lanes part into two and a slip road of two: the middle lane leads both ways.
  option: { speed: 29, ways: [{ pts: [[-600, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [600, 0]], lanes: 2, back: 0, cls: M }, { pts: slipOut(0, 1), lanes: 2, back: 0, cls: L, speed: 22 }], streams: [{ way: 0, perHour: 4500, routes: [[[1], 0.6], [[2], 0.4]] }] },
  // Two roads of one lane become one.
  zip: { speed: 22, ways: [{ pts: [[-600, 0], [0, 0]], lanes: 1, back: 0, cls: L }, { pts: slipIn(1), lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [600, 0]], lanes: 1, back: 0, cls: L }], streams: [{ way: 0, perHour: 800, routes: [[[2], 1]] }, { way: 1, perHour: 800, routes: [[[2], 1]] }] },
  // Two roads of one lane run as two lanes for 260 m and part again, half of each crossing to the other side.
  swap: {
    speed: 22,
    ways: [{ pts: [[-600, 0], [0, 0]], lanes: 1, back: 0, cls: L }, { pts: slipIn(1), lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [260, 0]], lanes: 2, back: 0, cls: L }, { pts: [[260, 0], [860, 0]], lanes: 1, back: 0, cls: L }, { pts: slipOut(260, 1), lanes: 1, back: 0, cls: L }],
    streams: [{ way: 0, perHour: 600, routes: [[[2, 3], 0.5], [[2, 4], 0.5]] }, { way: 1, perHour: 600, routes: [[[2, 3], 0.5], [[2, 4], 0.5]] }],
  },
} satisfies Record<string, Made>;

/** The weave's streams with half as much again from its ramp as the ramp carries: the lane of it that leads on queues. */
export const WEAVE_FULL: Stream[] = SCENES.weave.streams.map((stream, i) => (i === 1 ? { ...stream, perHour: 1500 } : stream));

/** Scenes for a vehicle or two placed by hand, with no traffic of their own. */
export const LONE = {
  // Three lanes, the last 40 m of them a piece of road of its own, part into two and a slip road of one.
  shortFork: { speed: 29, ways: [{ pts: [[-600, 0], [-40, 0]], lanes: 3, back: 0, cls: M }, { pts: [[-40, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [600, 0]], lanes: 2, back: 0, cls: M }, { pts: slipOut(0, 1), lanes: 1, back: 0, cls: L, speed: 22 }] },
  // Two lanes and a ramp of one into a node, and two lanes and a slip road of one out of it: the ramp's lane runs into the road's outer lane, and leads to the slip road as well.
  mergeFork: { speed: 29, ways: [{ pts: [[-600, 0], [0, 0]], lanes: 2, back: 0, cls: M }, { pts: slipIn(1), lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [600, 0]], lanes: 2, back: 0, cls: M }, { pts: slipOut(0, 1), lanes: 1, back: 0, cls: L, speed: 22 }] },
  // The squeeze, with its ramp in three pieces, the last two of 50 m, and parting between those: two lanes on to the road, and its outer lane to a slip road away as well.
  forkedRamp: {
    speed: 29,
    ways: [
      { pts: [[-600, 0], [0, 0]], lanes: 4, back: 0, cls: M },
      { pts: [[-600, -90], [-450, -60], [-300, -30], [-200, -14], [-100, -4]], lanes: 2, back: 0, cls: L },
      { pts: [[-100, -4], [-50, -2]], lanes: 2, back: 0, cls: L },
      { pts: [[-50, -2], [0, 0]], lanes: 2, back: 0, cls: L },
      { pts: [[0, 0], [96, 0]], lanes: 6, back: 0, cls: M },
      { pts: [[96, 0], [700, 0]], lanes: 5, back: 0, cls: M },
      { pts: [[-50, -2], [50, -22], [150, -58], [300, -128]], lanes: 1, back: 0, cls: L },
    ],
  },
  // Three lanes part into two and a slip road of one, and the two are cut into two pieces of road 300 m on.
  cutFork: { speed: 29, ways: [{ pts: [[-600, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [300, 0]], lanes: 2, back: 0, cls: M }, { pts: slipOut(0, 1), lanes: 1, back: 0, cls: L, speed: 22 }, { pts: [[300, 0], [600, 0]], lanes: 2, back: 0, cls: M }] },
  // A slip road of one lane parts into two that come together again 100 m on, the one on the right by 3 m the longer way round: its one lane leads to where they join by either.
  diamond: { speed: 22, ways: [{ pts: [[-300, 0], [0, 0]], lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [100, 0]], lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [27, -9], [73, -9], [100, 0]], lanes: 1, back: 0, cls: L }, { pts: [[100, 0], [500, 0]], lanes: 1, back: 0, cls: L }] },
} satisfies Record<string, { ways: Way[]; speed: number }>;

/** How wide each kind of vehicle is drawn, metres. */
export const BODY_WIDTH: Record<VehicleKind, number> = { car: 1.9, suv: 2, van: 2, taxi: 1.9, shuttle: 2.4, bus: 2.5, truck: 2.5 };
/** Taken off each side and each end of a vehicle's outline, metres, so that two brushing past do not count as one inside the other. */
const SKIN = 0.2;

interface Box {
  vehicle: Vehicle;
  x: number;
  y: number;
  z: number;
  cos: number;
  sin: number;
  halfLength: number;
  halfWidth: number;
}

/** Whether two boxes share any ground: a separating axis is looked for along the sides of each. */
function boxesMeet(a: Box, b: Box): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [ux, uy] of [
    [a.cos, a.sin],
    [-a.sin, a.cos],
    [b.cos, b.sin],
    [-b.sin, b.cos],
  ]) {
    const ra = a.halfLength * Math.abs(a.cos * ux + a.sin * uy) + a.halfWidth * Math.abs(-a.sin * ux + a.cos * uy);
    const rb = b.halfLength * Math.abs(b.cos * ux + b.sin * uy) + b.halfWidth * Math.abs(-b.sin * ux + b.cos * uy);
    if (Math.abs(dx * ux + dy * uy) > ra + rb) return false;
  }
  return true;
}

/**
 * The pairs of vehicles drawn one inside the other at the end of the step just made: each taken
 * as its outline on the ground where it is drawn, less a skin, and only those on one level.
 */
export function drawnInside(vehicles: readonly Vehicle[], poser: VehiclePoser): [Vehicle, Vehicle][] {
  const CELL = 20;
  const pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
  const grid = new Map<number, Box[]>();
  const boxes: Box[] = [];
  for (const vehicle of vehicles) {
    poser.pose(vehicle, 1, pose);
    const box: Box = { vehicle, x: pose.x, y: pose.y, z: pose.z, cos: Math.cos(pose.heading), sin: Math.sin(pose.heading), halfLength: vehicle.length / 2 - SKIN, halfWidth: BODY_WIDTH[vehicle.kind] / 2 - SKIN };
    boxes.push(box);
    const key = Math.floor(box.x / CELL) * 100003 + Math.floor(box.y / CELL);
    const cell = grid.get(key);
    if (cell) cell.push(box);
    else grid.set(key, [box]);
  }
  const pairs: [Vehicle, Vehicle][] = [];
  for (const a of boxes) {
    const cx = Math.floor(a.x / CELL);
    const cy = Math.floor(a.y / CELL);
    for (let i = -1; i <= 1; i += 1) {
      for (let j = -1; j <= 1; j += 1) {
        for (const b of grid.get((cx + i) * 100003 + cy + j) ?? []) {
          if (b.vehicle.id > a.vehicle.id && Math.abs(a.z - b.z) <= 2 && boxesMeet(a, b)) pairs.push([a.vehicle, b.vehicle]);
        }
      }
    }
  }
  return pairs;
}

export interface Flow {
  /** For each stream: how many came on, and how many drove off the far end. */
  entered: number[];
  through: number[];
  /** Times two vehicles came to be drawn one inside the other, and the first few of them. */
  inside: number;
  examples: string[];
  /** The longest anyone stood still, seconds, and the slowest anyone went after the first two minutes, m/s. */
  longestStand: number;
  slowest: number;
  missedTurns: number;
  /** The hardest anyone braked, m/s²: less than nothing. */
  hardest: number;
  /** The first few times anyone was stopped short of running into someone (`held`). */
  heldExamples: string[];
}

const MIX: VehicleKind[] = ['car', 'car', 'car', 'suv', 'suv', 'van', 'truck', 'car', 'taxi', 'bus'];

/**
 * Run streams of mixed traffic through a scene for `minutes`, `scale` times as thick as given,
 * and say how they fared. `each` is called after every step with the time.
 */
export function flow(on: Scene, streams: readonly Stream[], options: { minutes?: number; scale?: number; seed?: number; each?: (time: number) => void } = {}): Flow {
  const { traffic, net, poser } = on;
  const minutes = options.minutes ?? 10;
  const scale = options.scale ?? 1;
  const rng = new Rng(options.seed ?? 11);
  const origin = new Map<number, number>();
  const result: Flow = { entered: streams.map(() => 0), through: streams.map(() => 0), inside: 0, examples: [], longestStand: 0, slowest: Infinity, missedTurns: 0, hardest: 0, heldExamples: [] };
  const owed = streams.map(() => 0);
  traffic.onLeave = (vehicle) => {
    const from = origin.get(vehicle.id);
    if (from !== undefined) result.through[from] += 1;
  };
  const open = new Set<string>();
  let time = 0;
  while (time < minutes * 60) {
    streams.forEach((stream, i) => {
      owed[i] += ((stream.perHour * scale * CONFIG.dt) / 3600) * (0.5 + rng.next());
      if (owed[i] < 1) return;
      let pick = rng.next();
      const route = (stream.routes.find(([, share]) => (pick -= share) <= 0) ?? stream.routes[0])[0].map(on.link);
      const link = on.link(stream.way);
      const vehicle = traffic.spawn(rng, MIX[Math.floor(rng.next() * MIX.length)], 0x336699, link, route, net.links[link].speed * 0.9);
      if (!vehicle) return;
      origin.set(vehicle.id, i);
      result.entered[i] += 1;
      owed[i] -= 1;
    });
    time += CONFIG.dt;
    traffic.step(CONFIG.dt, time);
    for (const vehicle of traffic.vehicles) {
      if (time > 120) result.slowest = Math.min(result.slowest, vehicle.v);
      result.hardest = Math.min(result.hardest, vehicle.accel);
      if (held(vehicle) && result.heldExamples.length < 6) {
        result.heldExamples.push(`${time.toFixed(1)} s: ${vehicle.kind} on way ${net.links[vehicle.link].edge} lane ${vehicle.lane}${vehicle.fromLane !== vehicle.lane && vehicle.slide < 1 ? ` from ${vehicle.fromLane}` : ''}, ${vehicle.pv.toFixed(1)} m/s braking ${vehicle.accel.toFixed(1)} to ${vehicle.v.toFixed(1)}, ${(vehicle.s - vehicle.ps).toFixed(2)} m on, ${(net.links[vehicle.link].len - vehicle.s).toFixed(0)} m to go`);
      }
    }
    const now = new Set<string>();
    for (const [a, b] of drawnInside(traffic.vehicles, poser)) {
      const key = `${a.id}:${b.id}`;
      now.add(key);
      if (open.has(key)) continue;
      result.inside += 1;
      const say = (v: Vehicle): string => `${v.kind} on way ${net.links[v.link].edge} lane ${v.lane}, ${(net.links[v.link].len - v.s).toFixed(0)} m to go at ${v.v.toFixed(1)} m/s`;
      if (result.examples.length < 6) result.examples.push(`${time.toFixed(1)} s: ${say(a)} | ${say(b)}`);
    }
    open.clear();
    for (const key of now) open.add(key);
    options.each?.(time);
  }
  result.longestStand = traffic.stats.longestStuck;
  result.missedTurns = traffic.stats.missedTurns;
  return result;
}

/** The traffic's own lists of who is in each lane of each link, the rearmost first. */
function lanesOf(on: Scene): Vehicle[][][] {
  return (on.traffic as unknown as { lanes: Vehicle[][][] }).lanes;
}

/**
 * A vehicle put on the first of the ways in `route`, in `lane` of it, with its front bumper `s`
 * metres along and going `v` m/s, to drive the rest of them. A driver who goes at the limit.
 */
export function place(on: Scene, kind: VehicleKind, route: readonly number[], lane: number, s: number, v: number): Vehicle {
  const links = route.map(on.link);
  const vehicle = on.traffic.spawn(new Rng(1), kind, 0x3366aa, links[0], links.slice(1), v);
  if (!vehicle) throw new Error('no room to enter the scene');
  const lanes = lanesOf(on)[links[0]];
  lanes[vehicle.lane].splice(lanes[vehicle.lane].indexOf(vehicle), 1);
  vehicle.lane = vehicle.fromLane = vehicle.entered = lane;
  vehicle.s = vehicle.ps = s;
  vehicle.v = vehicle.pv = v;
  // A driver who goes at the limit, and takes a bend as such a one does; a scene that then gives it another speed to hold leaves that be.
  vehicle.keenness = 1;
  vehicle.sideways = CONFIG.driving.bend.sideways[kind];
  lanes[lane].push(vehicle);
  lanes[lane].sort((a, b) => a.s - b.s);
  return vehicle;
}

/** Have a vehicle stand where it is for good: broken down, or waiting for someone. */
export function park(vehicle: Vehicle): Vehicle {
  vehicle.v = vehicle.pv = 0;
  vehicle.stopFor = 1e9;
  vehicle.stoppedUntil = 1e9;
  return vehicle;
}

/** Have a vehicle put in a lane be part way across to it from lane `from`, `slide` of the way through its change. */
export function midChange(on: Scene, vehicle: Vehicle, from: number, slide: number): Vehicle {
  vehicle.fromLane = from;
  vehicle.slide = vehicle.pslide = slide;
  (on.traffic as unknown as { addChanging(v: Vehicle): void }).addChanging(vehicle);
  return vehicle;
}

/** The speed, m/s, a vehicle lost in the step just made beyond what its driver braked off: none unless it was stopped short of running into someone. */
export function snapped(vehicle: Vehicle): number {
  return Math.max(0, Math.max(0, vehicle.pv + vehicle.accel * CONFIG.dt) - vehicle.v);
}

/**
 * Whether a vehicle was stopped short of running into someone in the step just made: it lost speed
 * its driver did not brake off (`snapped`), or went less far than its speed took it, kept short of
 * someone going as fast. A vehicle that has just pulled up at its place is let lose what it had
 * left, under a walking pace.
 */
export function held(vehicle: Vehicle): boolean {
  if (vehicle.stoppedUntil >= 0) return false;
  return snapped(vehicle) > 1e-9 || vehicle.v * CONFIG.dt - (vehicle.s - vehicle.ps) > 1e-9;
}

/** Whether the traffic would let a vehicle begin to move across to `lane` now, as keen to as `keen`: 1 for one that must. */
export function roomIn(on: Scene, vehicle: Vehicle, lane: number, keen: number): boolean {
  return (on.traffic as unknown as { roomIn(vehicle: Vehicle, lane: number, keen: number): { ok: boolean } }).roomIn(vehicle, lane, keen).ok;
}

/** Step a scene for `seconds`, calling `each` after every step with the time. */
export function run(on: Scene, seconds: number, each?: (time: number) => void, from = 0): number {
  let time = from;
  const end = from + seconds;
  while (time < end - 1e-9) {
    time += CONFIG.dt;
    on.traffic.step(CONFIG.dt, time);
    each?.(time);
  }
  return time;
}
