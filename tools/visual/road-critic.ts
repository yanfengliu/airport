// Sample the same fitted roads, drivers, poses and meshes as the app.
//   node tools/visual/road-critic.ts
import { pathToFileURL } from 'node:url';
import { angleDiff } from '../../src/shared/geo.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { Rng } from '../../src/sim/rng.ts';
import { carParks } from '../../src/sim/roads/car-parks.ts';
import type { RoadNet } from '../../src/sim/roads/net.ts';
import { VehiclePoser } from '../../src/sim/roads/pose.ts';
import { RoadSim } from '../../src/sim/roads/roads.ts';
import { RoadTraffic, type Vehicle } from '../../src/sim/roads/traffic.ts';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { BODY_WIDTH, place } from '../../test/helpers/road-scenes.ts';
import { results, type Finding } from './critic-result.ts';
import { RoadShells, type RoadBody } from './road-shell.ts';

const { dt } = CONFIG;
// Match the deep body overlaps measured in test/helpers/road-scenes.ts.
// Keep vertically separated pairs here too, to test a high roof below
// a low bridge against the actual geometry.
const SKIN = 0.2, CELL = 20;

interface Footprint extends RoadBody {
  ux: number;
  uy: number;
  half: number;
  side: number;
}

interface Event {
  time: number;
  end: number;
  pair: string;
  links: string;
  firstHit?: number;
  depth: number;
  sameLevel: boolean;
  separated: boolean;
  near: boolean;
  far: boolean;
}

function depth(a: Footprint, b: Footprint) {
  const x = b.x - a.x, y = b.y - a.y;
  const reach = a.half + a.side + b.half + b.side;
  if (Math.abs(x) > reach || Math.abs(y) > reach) return -1;
  const c = Math.abs(a.ux * b.ux + a.uy * b.uy), s = Math.abs(a.uy * b.ux - a.ux * b.uy);
  return Math.min(a.half + c * b.half + s * b.side - Math.abs(a.ux * x + a.uy * y),
    a.side + s * b.half + c * b.side - Math.abs(a.uy * x - a.ux * y),
    b.half + c * a.half + s * a.side - Math.abs(b.ux * x + b.uy * y),
    b.side + s * a.half + c * a.side - Math.abs(b.uy * x - b.ux * y));
}

const driver = (v: Vehicle) => v.kind + ' #' + v.id + ' on ' + v.link + ' lane ' + v.lane;
const rounded = (value: number) => Number(value.toFixed(3));

/** Feed complete consecutive scenes in simulation time. A contact is
 * one episode per pair, regardless of fleet order or how long it lasts. */
export class RoadAudit {
  private readonly shells: RoadShells;
  private active = new Map<string, Event>();
  private previous = new Map<number, Footprint>();
  private last?: number;
  readonly events: Event[] = [];
  steps = 0;
  hard = 0;
  harder = 0;
  extra = 0;
  peak = 0;
  peakAt = '';
  furthest = 0;
  furthestAt = '';
  invalid = 0;

  constructor(shells: RoadShells) {
    this.shells = shells;
  }

  private sample(a: Footprint, b: Footprint, time: number, overlap: number, next: Map<string, Event>) {
    const p = a.vehicle, q = b.vehicle;
    const key = p.id + '-' + q.id;
    let event = this.active.get(key);
    if (!event) {
      event = { time, end: time, pair: driver(p) + ' and ' + driver(q),
        links: Math.min(p.link, q.link) + '/' + Math.max(p.link, q.link),
        depth: 0, sameLevel: false, separated: true, near: false, far: false };
      this.events.push(event);
    }
    next.set(key, event);
    event.end = time;
    event.depth = Math.max(event.depth, overlap);
    event.sameLevel ||= Math.abs(a.z - b.z) <= 2;
    if (event.near && event.far) return;
    const { near, far } = this.shells.check(a, b);
    event.near ||= near === 'cross';
    event.far ||= far === 'cross';
    if (event.firstHit === undefined && (event.near || event.far)) {
      event.firstHit = time;
      event.pair = driver(p) + ' and ' + driver(q);
      event.links = Math.min(p.link, q.link) + '/' + Math.max(p.link, q.link);
    }
    event.separated &&= near === 'different heights' && far === 'different heights';
  }

  private movement(a: Footprint, b: Footprint, time: number) {
    const v = b.vehicle, back = v.rearAxle - v.length / 2;
    const travel = Math.hypot(b.x - a.x - (b.ux - a.ux) * back, b.y - a.y - (b.uy - a.uy) * back);
    const extra = travel - (v.s - v.ps);
    const pushed = Math.abs(angleDiff(a.heading, b.heading)) * travel / (dt * dt);
    if (!Number.isFinite(extra + pushed)) this.invalid++;
    this.steps++;
    if (extra > 1) this.extra++;
    if (pushed >= 6) this.hard++;
    if (pushed >= 8) this.harder++;
    if (extra > this.furthest) {
      this.furthest = extra;
      this.furthestAt = time + ' s · ' + driver(v);
    }
    if (pushed > this.peak) {
      this.peak = pushed;
      this.peakAt = time + ' s · ' + driver(v);
    }
  }

  frame(vehicles: readonly Vehicle[], poser: Pick<VehiclePoser, 'pose'>, time: number) {
    if (!Number.isFinite(time) || this.last !== undefined && Math.abs(time - this.last - dt) > 1e-6) this.invalid++;
    this.last = time;
    const grid = new Map<number, Footprint[]>(), next = new Map<string, Event>(), current = new Map<number, Footprint>();
    for (const vehicle of vehicles) {
      const p: Footprint = { vehicle, x: 0, y: 0, z: 0, heading: 0, ux: 0, uy: 0,
        half: vehicle.length / 2 - SKIN, side: BODY_WIDTH[vehicle.kind] / 2 - SKIN };
      poser.pose(vehicle, 1, p);
      if (!Number.isFinite(p.x + p.y + p.z + p.heading) || current.has(vehicle.id)) {
        this.invalid++;
        continue;
      }
      p.ux = Math.cos(p.heading);
      p.uy = Math.sin(p.heading);
      const before = this.previous.get(vehicle.id);
      if (before) this.movement(before, p, time);
      current.set(vehicle.id, p);
      const cell = Math.floor(p.x / CELL) * 65536 + Math.floor(p.y / CELL);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const neighbours = grid.get(cell + i * 65536 + j);
        if (neighbours) for (const q of neighbours) {
          const d = depth(p, q);
          if (d >= 0) {
            if (vehicle.id < q.vehicle.id) this.sample(p, q, time, d, next);
            else this.sample(q, p, time, d, next);
          }
        }
      }
      const list = grid.get(cell);
      if (list) list.push(p);
      else grid.set(cell, [p]);
    }
    this.active = next;
    this.previous = current;
  }

  report(location: string) {
    const findings: Finding[] = [], coverage: string[] = [];
    const limits = ['One sample per simulation step. A contact between samples or outside the 20 cm inset footprints can escape detection.',
      'A triangle pierced by an edge confirms a surface crossing. Coplanar touches and containment may not pierce a face.',
      'Times are seconds from the start. Lanes count from 0 on the left. Height is the difference between road poses, not the clearance under a deck.'];
    if (!this.steps || this.invalid) {
      findings.push({ check: 'Road sampling', location, severity: 'unavailable', value: this.invalid + ' invalid, ' + this.steps + ' steps',
        tolerance: 'Consecutive finite poses', suggestion: 'Capture a complete run without gaps or duplicate vehicles.' });
      return results(findings, coverage, limits);
    }
    const contacts = this.events.filter(e => e.near || e.far);
    const uncertain = this.events.filter(e => !e.separated && !e.near && !e.far);
    const count = (keep: (e: Event) => boolean) => this.events.filter(keep).length;
    coverage.push(location + ' · ' + this.steps + ' vehicle steps · ' + count(e => e.sameLevel) + ' inset footprint episodes within 2 m height',
      count(e => e.separated) + ' vertically clear · ' + contacts.length + ' mesh crossings (' + count(e => e.near) +
      ' detailed, ' + count(e => e.far) + ' distant) · ' + uncertain.length + ' footprint only');
    for (const [check, list, severity, action] of [
      ['Vehicle mesh crossings within 2 m in height', contacts.filter(e => e.sameLevel), 'fail', 'Inspect lane paths and queue spacing'],
      ['Vehicle mesh crossings over 2 m apart in height', contacts.filter(e => !e.sameLevel), 'fail', 'Inspect deck clearance'],
      ['Unconfirmed footprint overlaps', uncertain, 'warn', 'Inspect vehicle outlines'],
    ] as const) {
      const sites = new Map<string, number>();
      for (const event of list) sites.set(event.links, (sites.get(event.links) ?? 0) + 1);
      const top = [...sites].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const worst = [...list].sort((a, b) => (b.end - b.time) - (a.end - a.time) || b.depth - a.depth)[0];
      findings.push({ check, location: !worst ? location : location + ' · ' + (worst.firstHit ?? worst.time) + ' s · ' + worst.pair,
        severity: worst ? severity : 'pass', value: list.length, tolerance: '0 episodes',
        suggestion: !worst ? '' : action + ' at link pairs ' + top.map(([site, n]) => site + ' (' + n + ')').join(', ') + '.' });
    }
    const bad = this.peak >= 14 || this.hard / this.steps >= 0.00015 || this.harder / this.steps >= 0.00002;
    findings.push({ check: 'Rear axle lateral acceleration', location: [location, this.peakAt].filter(Boolean).join(' · '),
      severity: bad ? 'fail' : this.harder ? 'warn' : 'pass', value: rounded(this.peak) + ' m/s², ' + this.hard + ' at least 6, ' + this.harder + ' at least 8',
      tolerance: 'Peak below 14 m/s², under 150 per million at 6 and 20 per million at 8',
      suggestion: bad || this.harder ? 'Inspect bend speed and lane transitions around the peak.' : '' });
    const jump = this.furthest >= 2 || this.extra / this.steps >= 0.0001;
    findings.push({ check: 'Rear axle excess travel', location: [location, this.furthestAt].filter(Boolean).join(' · '),
      severity: jump ? 'fail' : 'pass', value: rounded(this.furthest),
      tolerance: 'Under 2 m beyond the odometer, fewer than 100 per million above 1 m',
      suggestion: jump ? 'Inspect odometer continuity and lane placement at the join.' : '' });
    return results(findings, coverage, limits);
  }
}

/** Isolate two recurring contacts on real links, without the chance
 * variation of the surrounding traffic. The through movements have
 * passed the outer lights. The right turns start one lane apart. */
export function roadEncounter(net: RoadNet, shells: RoadShells, kind: 'crossing' | 'convergence', speed = 4) {
  const traffic = new RoadTraffic(net), poser = new VehiclePoser(net);
  const scene = { roads: loadLayoutFromDisk().roads, net, traffic, poser, link: (id: number) => id };
  const crossing = kind === 'crossing';
  const a = crossing ? place(scene, 'car', [1647, 2215, 1920], 1, 0, speed) : place(scene, 'suv', [2320, 200, 1452], 1, 36, speed);
  const b = crossing ? place(scene, 'suv', [1750, 2304, 1030], 1, 0, speed) : place(scene, 'suv', [2320, 200, 1452], 2, 34, speed);
  const audit = new RoadAudit(shells);
  for (let time = dt; time <= 14; time += dt) {
    traffic.step(dt, time);
    audit.frame(traffic.vehicles, poser, time);
  }
  const clear = !traffic.stats.missedTurns && (crossing ? ![1647, 2215].includes(a.link) && ![1750, 2304].includes(b.link)
    : a.link !== 2320 && b.link !== 2320);
  const hit = audit.events.find(e => e.near || e.far);
  return { clear, hit, audit };
}

/** The ten-minute peak used by vehicle-pose, then independent traffic. */
export function critiqueRoads(seeds: readonly number[] = [1, 2, 47]) {
  const layout = loadLayoutFromDisk(), shells = new RoadShells(layout.roads);
  const findings: Finding[] = [], coverage: string[] = [], limits = new Set<string>();
  if (!seeds.length || !seeds.every(Number.isSafeInteger)) throw Error('Road critic needs integer traffic seeds');
  for (const [i, seed] of seeds.entries()) {
    const roads = new RoadSim(layout.roads, layout.land.bounds, carParks(layout), new Rng(seed).fork('roads'));
    if (!i) for (const kind of ['crossing', 'convergence'] as const) {
      const { clear, hit, audit } = roadEncounter(roads.net, shells, kind);
      const crossing = kind === 'crossing';
      const missing = audit.invalid || !audit.steps;
      findings.push({ check: crossing ? 'Crossing inside the signals' : 'Two lanes turning into one',
        location: (crossing ? 'El Camino Real and Millbrae Avenue' : 'El Camino Real and Capuchino Drive') + (hit ? ' · ' + hit.firstHit + ' s' : ''),
        severity: missing ? 'unavailable' : clear && !hit ? 'pass' : 'fail',
        value: missing ? 'Missing poses' : hit?.pair ?? (clear ? 'Both cleared' : 'Blocked'),
        tolerance: 'Both drivers clear within 14 s without a mesh crossing',
        suggestion: clear && !hit && !missing ? '' : crossing ?
          'Inspect node 1188 between the four short internal approaches. Keep the exits clear.' :
          'Inspect both turning lanes at node 156, including the driver one lane from the kerb.' });
      coverage.push(crossing ? 'Internal crossing · car 1647 → 2215 and SUV 1750 → 2304 · lane 1 on both approaches, 4 m/s from each link start'
        : 'Converging turns · two SUVs 2320 → 200 · lanes 1 and 2, 36 and 34 m along, both at 4 m/s');
    }
    const poser = new VehiclePoser(roads.net), audit = new RoadAudit(shells);
    for (let time = dt; time <= 600; time += dt) {
      const now = 7.5 * 3600 + time;
      roads.step(dt, now, now);
      audit.frame(roads.traffic.vehicles, poser, time);
    }
    const location = '07:30–07:40 · seed ' + seed;
    const run = audit.report(location), stats = roads.traffic.stats;
    coverage.push(...run.coverage, stats.spawned + ' entered · ' + stats.finished + ' finished · ' + stats.missedTurns + ' missed turns');
    for (const limit of run.limits) limits.add(limit);
    findings.push(...run.findings);
    const empty = audit.steps <= 1_000_000 || !stats.finished;
    findings.push({ check: 'Road flow', location, severity: empty ? 'unavailable' : stats.longestStuck >= 300 ? 'fail' : 'pass',
      value: stats.longestStuck, tolerance: 'Over one million vehicle steps, departures and no stand of 300 s or more',
      suggestion: empty || stats.longestStuck >= 300 ? 'Check demand and the queues at compound junctions.' : '' });
  }
  return results(findings, coverage, [...limits]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(critiqueRoads(), null, 2));
