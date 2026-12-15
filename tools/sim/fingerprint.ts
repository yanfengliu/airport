// Fingerprints of the simulation: a number per system that changes if any driver, person, aircraft
// or train is anywhere else by as little as the last bit of a coordinate, or any count in the books
// is other. A fingerprint is folded over a run every simulated minute and read off at marks along
// it, so that a difference that comes and goes still shows, and the first mark that differs says
// when it began.
//
// The goldens (test/goldens.json) pin them for the two day-long runs the suite makes anyway
// (test/day.test.ts) and for a few minutes of the airport as the app opens it
// (test/goldens.test.ts). They hold behaviour exactly, as moving a rule without changing what it
// does must leave it: any change in what anything does, or in the order of the arithmetic, shows.
// A change made on purpose writes them anew (`node tools/sim/goldens.ts --write`) and says so in
// its commit. Bound: only what is read below is held, though what it leaves out shows as soon as it
// moves anything; and Math.sin and its like are V8's own, so another Node may need them written anew.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Layout } from '../../src/shared/layout.ts';
import type { Airside } from '../../src/sim/airside/airside.ts';
import type { RoadSim } from '../../src/sim/roads/roads.ts';
import type { Sim } from '../../src/sim/sim.ts';
import type { Terminals } from '../../src/sim/terminal/terminals.ts';
import type { Transit } from '../../src/sim/transit/trains.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { appSim } from '../studies/study.ts';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Where the goldens are kept. */
export const GOLDENS = join(root, 'test', 'goldens.json');

/** What a golden holds: for each system, its fingerprint at each mark, as hex. */
export type Golden = Record<string, string[]>;

export function readGoldens(): Record<string, Golden> {
  return JSON.parse(readFileSync(GOLDENS, 'utf8')) as Record<string, Golden>;
}

/** The day-long runs the suite makes, by the name of their golden: the tool and its arguments. */
export const DAY_RUNS: Record<string, { tool: string; args: string[] }> = {
  'roads, a day from 04:00 on seed 7': { tool: 'roads.ts', args: ['--hours', '24', '--start', '04:00', '--seed', '7', '--every', '86400'] },
  'people, a day from 04:00 on seed 7': { tool: 'people.ts', args: ['--hours', '24', '--start', '04:00', '--seed', '7', '--every', '86400'] },
};

/** The line a run prints its fingerprints on, and how to read it back. */
export const fingerprintLine = (golden: Golden): string => `fingerprints: ${JSON.stringify(golden)}`;
export const readFingerprints = (output: string): Golden | null => {
  const line = output.match(/^fingerprints: (.+)$/m);
  return line ? (JSON.parse(line[1]) as Golden) : null;
};

/** A failed day can still print every fingerprint. Do not make its failures
 * the reference behaviour, even when writing new goldens on purpose. */
export function passingDay(tool: string, status: number | null, output: string): Golden | null {
  if (status !== 0 || !/^pass: /m.test(output)) return null;
  const found = readFingerprints(output);
  const systems = tool === 'roads.ts' ? ['roads'] : ['airside', 'people'];
  return found && systems.every(name => found[name]?.length === 24) ? found : null;
}

/** Steps between the times a fingerprint is folded: a simulated minute. */
export const FOLD_STEPS = Math.round(60 / CONFIG.dt);

/** FNV-1a over 32-bit words: numbers by their exact bits, whole numbers by their low 32. */
export class Print {
  private h = 0x811c9dc5;
  private readonly float = new Float64Array(1);
  private readonly words = new Uint32Array(this.float.buffer);

  int(n: number): void {
    this.h = Math.imul(this.h ^ (n | 0), 0x01000193);
  }

  num(x: number): void {
    this.float[0] = x;
    this.int(this.words[0]);
    this.int(this.words[1]);
  }

  text(s: string): void {
    this.int(s.length);
    for (let i = 0; i < s.length; i += 1) this.int(s.charCodeAt(i));
  }

  /** Numbers, text, flags, arrays, typed arrays and plain objects of them, keys in their order. */
  any(value: unknown): void {
    if (typeof value === 'number') this.num(value);
    else if (typeof value === 'string') this.text(value);
    else if (typeof value === 'boolean') this.int(value ? 1 : 2);
    else if (value === null || value === undefined) this.int(3);
    else if (Array.isArray(value) || ArrayBuffer.isView(value)) {
      const list = value as ArrayLike<unknown>;
      this.int(list.length);
      for (let i = 0; i < list.length; i += 1) this.any(list[i]);
    } else if (typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        this.text(key);
        this.any(inner);
      }
    }
  }

  get hex(): string {
    return (this.h >>> 0).toString(16).padStart(8, '0');
  }
}

/** Every vehicle on the roads, where it is, how fast and in which lane; the lights; the books. */
export function printRoads(p: Print, roads: RoadSim): void {
  const traffic = roads.traffic;
  p.int(traffic.vehicles.length);
  for (const v of traffic.vehicles) {
    p.int(v.id);
    p.int(v.link);
    p.int(v.lane);
    p.num(v.s);
    p.num(v.v);
    p.int(v.routeAt);
  }
  for (const lights of traffic.signals.junctions) {
    p.int(lights.at);
    p.int(lights.shows);
    p.num(lights.since);
  }
  p.any(traffic.stats);
  p.any(roads.airport.stats);
  p.num(roads.through.backlog);
}

/** Everyone in the terminals, where and what they are doing; every line and its servers; the books. */
export function printPeople(p: Print, terminals: Terminals): void {
  const people = terminals.people;
  p.int(people.high);
  p.int(people.count);
  for (let id = 0; id < people.high; id += 1) {
    if (!people.alive[id]) continue;
    p.int(id);
    p.num(people.serial[id]);
    p.int(people.role[id]);
    p.int(people.act[id]);
    p.int(people.floor[id]);
    p.num(people.x[id]);
    p.num(people.y[id]);
    p.num(people.h[id]);
    p.int(people.pose[id]);
    p.num(people.facing[id]);
    p.int(people.queue[id]);
    p.int(people.seat[id]);
    p.int(people.visit[id]);
    p.int(people.flags[id]);
  }
  for (const [id, queue] of terminals.queues) {
    p.int(id);
    p.int(queue.line.length);
    for (const person of queue.line) p.int(person);
    for (const server of queue.servers) {
      p.int(server.open ? 1 : 0);
      p.int(server.serving);
      p.num(server.until);
      p.int(server.served);
    }
  }
  p.any(terminals.stats);
}

/** Every aircraft, where, how high and fast, in which phase, its passengers off and on; the tower's books. */
export function printAirside(p: Print, airside: Airside): void {
  p.int(airside.aircraft.length);
  for (const a of airside.aircraft) {
    p.int(a.id);
    p.text(a.phase);
    p.num(a.x);
    p.num(a.y);
    p.num(a.alt);
    p.num(a.heading);
    p.num(a.speed);
    p.num(a.visit.deplaned);
    p.num(a.visit.boarded);
  }
  p.any(airside.tower.stats);
  p.any(airside.totals);
}

/** Every train, where, how fast, its doors and its load. */
export function printTrains(p: Print, transit: Transit): void {
  p.int(transit.trains.length);
  for (const t of transit.trains) {
    p.int(t.id);
    p.num(t.s);
    p.num(t.v);
    p.num(t.doorsUntil);
    p.num(t.load);
  }
}

/** The systems a whole simulation has, each folded into its own print. */
export function printSim(prints: Record<string, Print>, sim: Sim): void {
  printAirside((prints.airside ??= new Print()), sim.airside);
  if (sim.roads) printRoads((prints.roads ??= new Print()), sim.roads);
  if (sim.transit) printTrains((prints.trains ??= new Print()), sim.transit);
  if (sim.terminals) printPeople((prints.people ??= new Print()), sim.terminals);
}

/** Read off each print at a mark. */
export function mark(golden: Golden, prints: Record<string, Print>): void {
  for (const [name, print] of Object.entries(prints)) (golden[name] ??= []).push(print.hex);
}

/** The airport as the app opens it when nothing is asked for (src/app/main.ts), and how long it is followed. */
export const APP_RUN = { name: 'the app as it opens, 08:30 on seed 7', seed: 7, clock: 8.5 * 3600, minutes: 5 };

/**
 * The airport as the app opens it, warmed up as the app warms it, then followed minute by minute:
 * every system's fingerprint as it opens and at each minute after.
 */
export function appRun(layout: Layout): Golden {
  const sim = appSim(layout, APP_RUN.seed, APP_RUN.clock);
  const prints: Record<string, Print> = {};
  const golden: Golden = {};
  printSim(prints, sim);
  mark(golden, prints);
  for (let minute = 1; minute <= APP_RUN.minutes; minute += 1) {
    for (let k = 0; k < FOLD_STEPS; k += 1) sim.step();
    printSim(prints, sim);
    mark(golden, prints);
  }
  return golden;
}
