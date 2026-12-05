// A few made-up roads with one vehicle driven along them, and where it is drawn at each instant:
// scenes small enough to know what the right answer is. Ways that share an end point meet at a
// node there, as the map's do.

import type { RoadClass, Roads } from '../../src/shared/layout.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { RoadNet } from '../../src/sim/roads/net.ts';
import { VehiclePoser, type Pose } from '../../src/sim/roads/pose.ts';
import { RoadTraffic, type Vehicle, type VehicleKind } from '../../src/sim/roads/traffic.ts';
import { Rng } from '../../src/sim/rng.ts';

/** A road: its points (x, y and, off the ground, z), its lanes the way it is given and back, its class, its own limit if it has one, m/s, whether it is a bridge or a tunnel, and its name if it has one. */
export interface Way {
  pts: readonly (readonly number[])[];
  lanes?: number;
  back?: number;
  cls?: RoadClass;
  speed?: number;
  bridge?: boolean;
  tunnel?: boolean;
  name?: string;
}

export interface Scene {
  roads: Roads;
  net: RoadNet;
  traffic: RoadTraffic;
  poser: VehiclePoser;
  /** The link along a way in the direction its points were given. */
  link(way: number): number;
}

/** The roads as the map would give them, each with `speed` as its limit, m/s; a way is a tertiary road with a lane each way unless it says otherwise. */
export function roadsOf(ways: readonly Way[], speed: number): Roads {
  const nodes: Roads['nodes'] = [];
  const nodeAt = (p: readonly number[]): number => {
    const at = nodes.findIndex((n) => Math.hypot(n.x - p[0], n.y - p[1]) < 0.01);
    if (at >= 0) return at;
    nodes.push({ x: p[0], y: p[1], z: p[2] ?? 0 });
    return nodes.length - 1;
  };
  const edges: Roads['edges'] = ways.map((w) => {
    let len = 0;
    for (let i = 1; i < w.pts.length; i += 1) len += Math.hypot(w.pts[i][0] - w.pts[i - 1][0], w.pts[i][1] - w.pts[i - 1][1]);
    return { a: nodeAt(w.pts[0]), b: nodeAt(w.pts[w.pts.length - 1]), pts: w.pts.flatMap((p) => [p[0], p[1], p[2] ?? 0]), len, cls: w.cls ?? 'tertiary', lanes: w.lanes ?? 1, back: w.back ?? 1, speed: w.speed ?? speed, ...(w.bridge ? { bridge: 1 as const } : {}), ...(w.tunnel ? { tunnel: 1 as const } : {}), ...(w.name ? { name: w.name } : {}) };
  });
  return { nodes, edges };
}

/** Lights at the nodes of `roads` at `lights`, each given as where it stands. */
export function lightsAt(roads: Roads, lights: readonly (readonly number[])[]): void {
  for (const [x, y] of lights) {
    const node = roads.nodes.find((n) => Math.hypot(n.x - x, n.y - y) < 0.01);
    if (!node) throw new Error(`no node at ${x}, ${y}`);
    node.signal = 1;
  }
}

export function scene(ways: readonly Way[], speed: number): Scene {
  const roads = roadsOf(ways, speed);
  const net = new RoadNet(roads);
  return { roads, net, traffic: new RoadTraffic(net), poser: new VehiclePoser(net), link: (way) => net.links.find((l) => l.edge === way && l.from === roads.edges[way].a)!.id };
}

/**
 * A vehicle at the start of the first of the ways in `route`, to drive the rest of them; in `lane`
 * of it, counted from the left, if one is given.
 */
export function enter(on: Scene, kind: VehicleKind, route: readonly number[], lane?: number): Vehicle {
  const links = route.map(on.link);
  const vehicle = on.traffic.spawn(new Rng(1), kind, 0x3366aa, links[0], links.slice(1), on.net.links[links[0]].speed);
  if (!vehicle) throw new Error('no room to enter the scene');
  if (lane !== undefined && lane !== vehicle.lane) {
    const lanes = (on.traffic as unknown as { lanes: Vehicle[][][] }).lanes[links[0]];
    lanes[vehicle.lane].splice(lanes[vehicle.lane].indexOf(vehicle), 1);
    lanes[lane].push(vehicle);
    vehicle.lane = vehicle.fromLane = vehicle.entered = lane;
  }
  return vehicle;
}

/** Have a vehicle begin to move across to `lane` now, whatever is in the way: the traffic's own move, made to order. */
export function changeLane(on: Scene, vehicle: Vehicle, lane: number, now: number): void {
  (on.traffic as unknown as { moveToLane(vehicle: Vehicle, lane: number, now: number): void }).moveToLane(vehicle, lane, now);
}

/** A vehicle as drawn at one instant. */
export interface Sample extends Pose {
  /** Its rear axle. */
  rx: number;
  ry: number;
  /** How far it drove since the sample before, metres. */
  driven: number;
  /** Its speed then, m/s. */
  v: number;
  link: number;
  /** How far along its link its front bumper is. */
  s: number;
  time: number;
}

/** Where one step's first instant is drawn against where the step before left the vehicle: metres and radians apart. */
export interface Seam {
  apart: number;
  turned: number;
  time: number;
}

export interface Drive {
  samples: Sample[];
  seams: Seam[];
}

/** How far a point is from a line through the given points, each an x and a y. */
export function offLine(x: number, y: number, line: readonly (readonly number[])[]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i += 1) {
    const [ax, ay] = line[i - 1];
    const dx = line[i][0] - ax;
    const dy = line[i][1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}

/** The angle from one heading to another, radians, between minus pi and pi. */
export function turnBetween(from: number, to: number): number {
  const d = to - from;
  return Math.atan2(Math.sin(d), Math.cos(d));
}

/**
 * Step the scene until the vehicle has left it or `seconds` are up, taking its pose `poses` times
 * in each step, evenly, the last of them at the step's end. `before` is called ahead of each step
 * with the time it starts at.
 */
export function drive(on: Scene, vehicle: Vehicle, options: { poses?: number; seconds?: number; before?: (time: number) => void } = {}): Drive {
  const poses = options.poses ?? 1;
  const samples: Sample[] = [];
  const seams: Seam[] = [];
  const pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
  const back = vehicle.rearAxle - vehicle.length / 2;
  let time = 0;
  let last: Pose | null = null;
  while (time < (options.seconds ?? 120)) {
    options.before?.(time);
    time += CONFIG.dt;
    on.traffic.step(CONFIG.dt, time);
    if (vehicle.gone) break;
    if (last) {
      on.poser.pose(vehicle, 0, pose);
      seams.push({ apart: Math.hypot(pose.x - last.x, pose.y - last.y, pose.z - last.z), turned: Math.abs(turnBetween(last.heading, pose.heading)), time });
    }
    for (let k = 1; k <= poses; k += 1) {
      const share = k / poses;
      on.poser.pose(vehicle, share, pose);
      samples.push({
        ...pose,
        rx: pose.x - Math.cos(pose.heading) * back,
        ry: pose.y - Math.sin(pose.heading) * back,
        driven: (vehicle.s - vehicle.ps) / poses,
        v: vehicle.pv + (vehicle.v - vehicle.pv) * share,
        link: vehicle.link,
        s: vehicle.ps + (vehicle.s - vehicle.ps) * share,
        time: time - CONFIG.dt * (1 - share),
      });
    }
    last = { ...pose };
  }
  return { samples, seams };
}

/** Points all round a vehicle's outline as drawn, one every `every` metres or so: the side of a long vehicle crosses a corner its ends clear. */
export function outline(at: Pose, length: number, width: number, every = 0.5): [number, number][] {
  const c = Math.cos(at.heading);
  const s = Math.sin(at.heading);
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([f, r]) => [at.x + (f * length * c - r * width * s) / 2, at.y + (f * length * s + r * width * c) / 2]);
  const out: [number, number][] = [];
  for (let k = 0; k < 4; k += 1) {
    const [ax, ay] = corners[k];
    const [bx, by] = corners[(k + 1) % 4];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / every));
    for (let i = 0; i < n; i += 1) out.push([ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n]);
  }
  return out;
}
