// Made-up junctions with traffic through them, small enough to say what ought to happen at each.
// A junction's arms are named for where they lie, W, E, S and N, north being up and traffic keeping
// to the right, or by any name with the bearing it lies on. Each arm is a way given from its far
// end to the junction, so its forward link comes in and its back link goes out.
import { fitRoads } from '../../src/shared/road-fit.ts';
import type { RoadClass, Roads } from '../../src/shared/layout.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { Rng } from '../../src/sim/rng.ts';
import { RoadNet } from '../../src/sim/roads/net.ts';
import { VehiclePoser } from '../../src/sim/roads/pose.ts';
import { AMBER, GREEN, type Lights } from '../../src/sim/behaviour/driving/signals.ts';
import { RoadTraffic, type Vehicle, type VehicleKind } from '../../src/sim/roads/traffic.ts';
import { drawnInside } from './road-scenes.ts';
import { roadsOf, type Way } from './small-roads.ts';

export interface Arm {
  /** The link that comes in to the junction along this arm, and the one that goes out. */
  in: number;
  out: number;
}

export interface Junction {
  roads: Roads;
  net: RoadNet;
  traffic: RoadTraffic;
  poser: VehiclePoser;
  arms: Record<string, Arm>;
}

export interface ArmSpec {
  /** Lanes in to the junction, and out of it. */
  lanes: number;
  back?: number;
  cls?: RoadClass;
  name?: string;
  /** Where the arm lies from the junction, degrees anticlockwise from east: for an arm not named W, E, S or N. */
  at?: number;
}

const FAR = 300;
const BEARING: Record<string, number> = { E: 0, N: 90, W: 180, S: 270 };

/**
 * A junction of the ways given, with lights at the nodes at `lights`, and the arms named: each
 * the number of a way given from its far end to the junction, or of one that is one way only.
 */
export function junctionOf(ways: Way[], speed: number, lights: readonly (readonly number[])[], arms: Record<string, number>): Junction {
  const mapped = roadsOf(ways, speed);
  for (const [x, y] of lights) {
    const node = mapped.nodes.find((n) => Math.hypot(n.x - x, n.y - y) < 0.01);
    if (!node) throw new Error(`no node at ${x}, ${y}`);
    node.signal = 1;
  }
  const roads = fitRoads(mapped);
  const net = new RoadNet(roads);
  const out: Record<string, Arm> = {};
  for (const [name, way] of Object.entries(arms)) {
    const e = roads.edges[way];
    const into = net.links.find((l) => l.edge === way && l.from === e.a);
    const from = net.links.find((l) => l.edge === way && l.from === e.b);
    out[name] = { in: into ? into.id : -1, out: from ? from.id : -1 };
  }
  return { roads, net, traffic: new RoadTraffic(net), poser: new VehiclePoser(net), arms: out };
}

/**
 * Roads that meet at one node at the origin: the arms named of W, E, S and N, or lying where each
 * says, and the whole of it `turned` degrees anticlockwise.
 */
export function meeting(arms: Record<string, ArmSpec>, options: { speed?: number; lights?: boolean; turned?: number } = {}): Junction {
  const ways: Way[] = [];
  const which: Record<string, number> = {};
  for (const [name, spec] of Object.entries(arms)) {
    const bearing = (((spec.at ?? BEARING[name]) + (options.turned ?? 0)) * Math.PI) / 180;
    // To a hundredth of a millimetre, so that an arm due north is due north.
    const [x, y] = [Math.round(Math.cos(bearing) * FAR * 1e5) / 1e5, Math.round(Math.sin(bearing) * FAR * 1e5) / 1e5];
    which[name] = ways.length;
    ways.push({ pts: [[x, y], [0, 0]], lanes: spec.lanes, back: spec.back ?? spec.lanes, cls: spec.cls ?? 'tertiary', name: spec.name ?? (name === 'W' || name === 'E' ? 'Main Street' : 'Cross Street') });
  }
  return junctionOf(ways, options.speed ?? 13, options.lights ? [[0, 0]] : [], which);
}

/** The lights of the junction an arm comes to, and which of their turns at the green the arm has. */
export function lightsOf(j: Junction, arm: string): { lights: Lights; turn: number } {
  const link = j.net.links[j.arms[arm].in];
  return { lights: j.traffic.signals.junctions[link.lights], turn: link.turn };
}

/**
 * Give an arm's turn the green at `now`, to be held for `lasting` seconds whoever waits elsewhere:
 * no green is shorter than the least, so one counted as begun later is held the longer.
 */
export function giveGreen(j: Junction, arm: string, now: number, lasting = 0): void {
  const { lights, turn } = lightsOf(j, arm);
  lights.at = turn;
  lights.shows = GREEN;
  lights.since = now + lasting - CONFIG.driving.signal.least;
  lights.asked = -1;
  lights.quiet = now + lasting;
}

/** Turn an arm's light amber at `now`: after it and the red for all, the green goes to `next`'s turn. */
export function turnAmber(j: Junction, arm: string, now: number, next: string): void {
  const { lights, turn } = lightsOf(j, arm);
  lights.at = turn;
  lights.shows = AMBER;
  lights.since = now;
  lights.next = lightsOf(j, next).turn;
}

/**
 * A road of two carriageways `apart` metres apart, east and west, crossed by a street of a lane or
 * more each way: two nodes, and the piece of the street between them in the gap.
 */
export function divided(main: number, cross: number, options: { speed?: number; lights?: boolean; apart?: number; cls?: RoadClass; crossCls?: RoadClass } = {}): Junction {
  const half = (options.apart ?? 16) / 2;
  const cls = options.cls ?? 'primary';
  const crossCls = options.crossCls ?? 'tertiary';
  const ways: Way[] = [
    // East along the south side, and west along the north.
    { pts: [[-FAR, -half], [0, -half]], lanes: main, back: 0, cls, name: 'Main Street' },
    { pts: [[0, -half], [FAR, -half]], lanes: main, back: 0, cls, name: 'Main Street' },
    { pts: [[FAR, half], [0, half]], lanes: main, back: 0, cls, name: 'Main Street' },
    { pts: [[0, half], [-FAR, half]], lanes: main, back: 0, cls, name: 'Main Street' },
    { pts: [[0, -FAR], [0, -half]], lanes: cross, back: cross, cls: crossCls, name: 'Cross Street' },
    { pts: [[0, -half], [0, half]], lanes: cross, back: cross, cls: crossCls, name: 'Cross Street' },
    { pts: [[0, FAR], [0, half]], lanes: cross, back: cross, cls: crossCls, name: 'Cross Street' },
  ];
  const j = junctionOf(ways, options.speed ?? 13, options.lights ? [[0, -half], [0, half]] : [], { S: 4, N: 6 });
  const link = (way: number): number => j.net.links.find((l) => l.edge === way)!.id;
  j.arms.W = { in: link(0), out: link(3) };
  j.arms.E = { in: link(2), out: link(1) };
  return j;
}

export interface Movement {
  from: string;
  to: string;
  perHour: number;
}

const MIX: VehicleKind[] = ['car', 'car', 'car', 'suv', 'suv', 'van', 'truck', 'car', 'taxi', 'bus'];

export interface Result {
  /** For each movement: how many came on, and how many drove off the far end. */
  entered: number[];
  through: number[];
  /** Times two vehicles came to be drawn one inside the other, by the two movements they were making. */
  inside: number;
  pairs: Map<string, number>;
  examples: string[];
  missedTurns: number;
  longestStand: number;
  /** The hardest anyone braked, m/s²: less than nothing. */
  hardest: number;
  /** The most anyone's speed fell in a step, m/s²: what was braked, not what was asked for by one already standing. */
  slowed: number;
  /** The mean time each movement took from coming on to driving off, seconds. */
  took: number[];
}

/** Run traffic through a junction: `each` is called after every step with the time. */
export function runThrough(j: Junction, movements: readonly Movement[], options: { minutes?: number; seed?: number; cars?: boolean; each?: (time: number, moving: Map<number, number>) => void } = {}): Result {
  const { net, traffic, poser } = j;
  const rng = new Rng(options.seed ?? 11);
  const routes = movements.map((m) => {
    const from = j.arms[m.from].in;
    const goal = j.arms[m.to].out;
    const way = net.route(from, (l) => l.id === goal);
    if (!way) throw new Error(`no way from ${m.from} to ${m.to}`);
    return { from, way };
  });
  const result: Result = { entered: movements.map(() => 0), through: movements.map(() => 0), inside: 0, pairs: new Map(), examples: [], missedTurns: 0, longestStand: 0, hardest: 0, slowed: 0, took: movements.map(() => 0) };
  const origin = new Map<number, number>();
  const cameOn = new Map<number, number>();
  const owed = movements.map(() => 0);
  let time = 0;
  traffic.onLeave = (vehicle: Vehicle) => {
    const from = origin.get(vehicle.id);
    if (from === undefined) return;
    result.through[from] += 1;
    result.took[from] += time - cameOn.get(vehicle.id)!;
  };
  const open = new Set<string>();
  const name = (v: Vehicle): string => {
    const m = movements[origin.get(v.id)!];
    return `${m.from}>${m.to}`;
  };
  while (time < (options.minutes ?? 10) * 60) {
    movements.forEach((m, i) => {
      owed[i] += ((m.perHour * CONFIG.dt) / 3600) * (0.5 + rng.next());
      if (owed[i] < 1) return;
      const kind = options.cars ? 'car' : MIX[Math.floor(rng.next() * MIX.length)];
      const vehicle = traffic.spawn(rng, kind, 0x336699, routes[i].from, routes[i].way, net.links[routes[i].from].speed * 0.9);
      if (!vehicle) return;
      origin.set(vehicle.id, i);
      cameOn.set(vehicle.id, time);
      result.entered[i] += 1;
      owed[i] -= 1;
    });
    time += CONFIG.dt;
    traffic.step(CONFIG.dt, time);
    for (const vehicle of traffic.vehicles) {
      result.hardest = Math.min(result.hardest, vehicle.accel);
      result.slowed = Math.max(result.slowed, (vehicle.pv - vehicle.v) / CONFIG.dt);
    }
    const now = new Set<string>();
    for (const [a, b] of drawnInside(traffic.vehicles, poser)) {
      const key = `${a.id}:${b.id}`;
      now.add(key);
      if (open.has(key)) continue;
      result.inside += 1;
      const pair = [name(a), name(b)].sort().join(' with ');
      result.pairs.set(pair, (result.pairs.get(pair) ?? 0) + 1);
      const say = (v: Vehicle): string => `${v.kind} #${v.id} ${name(v)} on link ${v.link} lane ${v.lane}, ${v.s.toFixed(0)} m along at ${v.v.toFixed(1)} m/s`;
      if (result.examples.length < 8) result.examples.push(`${time.toFixed(1)} s: ${say(a)} | ${say(b)}`);
    }
    open.clear();
    for (const key of now) open.add(key);
    options.each?.(time, origin);
  }
  result.took = result.took.map((t, i) => (result.through[i] ? t / result.through[i] : NaN));
  result.longestStand = traffic.stats.longestStuck;
  result.missedTurns = traffic.stats.missedTurns;
  return result;
}

/** Every movement between the arms of a junction, with so many an hour from each arm shared out as given: left, on, right. */
export function allMovements(j: Junction, perHour: Record<string, number>, shares: { left: number; on: number; right: number } = { left: 0.2, on: 0.6, right: 0.2 }): Movement[] {
  const order = ['N', 'E', 'S', 'W'];
  const out: Movement[] = [];
  for (const from of Object.keys(j.arms)) {
    const at = order.indexOf(from);
    // Coming from the north one drives south: left is the east, straight on the south, right the west.
    const to = { left: order[(at + 1) % 4], on: order[(at + 2) % 4], right: order[(at + 3) % 4] };
    const present = (['left', 'on', 'right'] as const).filter((k) => j.arms[to[k]] && j.arms[to[k]].out >= 0);
    const total = present.reduce((sum, k) => sum + shares[k], 0);
    if (j.arms[from].in < 0) continue;
    for (const k of present) out.push({ from, to: to[k], perHour: ((perHour[from] ?? 0) * shares[k]) / total });
  }
  return out.filter((m) => m.perHour > 0);
}

/** The way from one arm of a junction to another: the link in, and the links after it. */
export function wayThrough(j: Junction, from: string, to: string): number[] {
  const first = j.arms[from].in;
  const goal = j.arms[to].out;
  const rest = j.net.route(first, (l) => l.id === goal);
  if (!rest) throw new Error(`no way from ${from} to ${to}`);
  return [first, ...rest];
}

/**
 * A vehicle put on an arm of a junction, bound for another: in `lane`, with its front `short`
 * metres short of the line at the arm's end (`Link.hold`), going `v` m/s. A driver who goes at
 * the limit.
 */
export function put(j: Junction, kind: VehicleKind, from: string, to: string, lane: number, short: number, v: number): Vehicle {
  const [first, ...rest] = wayThrough(j, from, to);
  const link = j.net.links[first];
  const vehicle = j.traffic.spawn(new Rng(1), kind, 0x3366aa, first, rest, v);
  if (!vehicle) throw new Error('no room to enter the scene');
  const lanes = (j.traffic as unknown as { lanes: Vehicle[][][] }).lanes[first];
  lanes[vehicle.lane].splice(lanes[vehicle.lane].indexOf(vehicle), 1);
  vehicle.lane = vehicle.fromLane = vehicle.entered = lane;
  vehicle.s = vehicle.ps = link.len - link.hold - short;
  vehicle.v = vehicle.pv = v;
  vehicle.keenness = 1;
  vehicle.sideways = CONFIG.driving.bend.sideways[kind];
  lanes[lane].push(vehicle);
  lanes[lane].sort((a, b) => a.s - b.s);
  return vehicle;
}

/** Step a junction's traffic from `from` seconds for `seconds`, calling `each` after every step with the time. */
export function step(j: Junction, seconds: number, each?: (time: number) => void, from = 0): number {
  let time = from;
  const end = from + seconds;
  while (time < end - 1e-9) {
    time += CONFIG.dt;
    j.traffic.step(CONFIG.dt, time);
    each?.(time);
  }
  return time;
}
