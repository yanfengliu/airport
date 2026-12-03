#!/usr/bin/env node
// Run the road traffic headless and report how it flows.
//
//   node tools/sim/roads.ts [--hours 3] [--start 07:00] [--seed 7] [--every 900]
//
// Prints, every `every` simulated seconds: vehicles on the map, how many have come and gone, the
// mean speed on each freeway, the longest any vehicle has stood still, and what could not get in.
// At the end, the run's fingerprint at every hour (tools/sim/fingerprint.ts).

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { layoutFrom } from '../../src/shared/layout-from.ts';
import { formatClock } from '../../src/shared/sun.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { Rng } from '../../src/sim/rng.ts';
import { RoadSim } from '../../src/sim/roads/roads.ts';
import { FOLD_STEPS, Print, fingerprintLine, printRoads } from './fingerprint.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const hours = Number(option('hours', '3'));
const seed = Number(option('seed', '7'));
const every = Number(option('every', '900'));
const [hh, mm] = option('start', '07:00').split(':').map(Number);

const layout = layoutFrom((name) => JSON.parse(readFileSync(join(root, 'public', 'data', `${name}.json`), 'utf8')));
const started = performance.now();
const gates = layout.airfield.stands.filter((s) => s.contact);
const centre: [number, number] = [gates.reduce((sum, s) => sum + s.x, 0) / gates.length, gates.reduce((sum, s) => sum + s.y, 0) / gates.length];
const roads = new RoadSim(layout.roads, layout.land.bounds, centre, new Rng(seed).fork('roads'));
roads.through.scale = Number(option('scale', '1'));
console.log(`network: ${roads.net.links.length} links; ${roads.through.entryCount} ways in; built in ${(performance.now() - started).toFixed(0)} ms`);
for (const name of ['US 101', 'I 380']) console.log(`  ${name}: ${Math.round(roads.through.peakOn(name))} vehicles an hour entering at the peak`);

const speedOn = (name: string): string => {
  let n = 0;
  let sum = 0;
  for (const v of roads.traffic.vehicles) {
    if (roads.net.links[v.link].name !== name) continue;
    n += 1;
    sum += v.v;
  }
  return n ? `${((sum / n) * 2.237).toFixed(0)} mph (${n})` : '-';
};

let time = hh * 3600 + mm * 60;
const end = time + hours * 3600;
let nextReport = time;
const wall = performance.now();
let steps = 0;
const print = new Print();
const marks: string[] = [];
const HOUR_STEPS = Math.round(3600 / CONFIG.dt);
while (time < end) {
  time += CONFIG.dt;
  steps += 1;
  roads.step(CONFIG.dt, time, time % 86400);
  if (steps % FOLD_STEPS === 0) printRoads(print, roads);
  if (steps % HOUR_STEPS === 0) marks.push(print.hex);
  if (time >= nextReport) {
    nextReport += every;
    const s = roads.traffic.stats;
    console.log(`${formatClock(time % 86400)}  on the map ${roads.traffic.vehicles.length}  in ${s.spawned} out ${s.finished}  US 101 ${speedOn('US 101')}  I 380 ${speedOn('I 380')}  longest stand ${Math.round(s.longestStuck)} s  missed turns ${s.missedTurns}  turned away ${Math.round(roads.through.backlog)}`);
  }
}
const elapsed = (performance.now() - wall) / 1000;
console.log(`airport: ${JSON.stringify(roads.airport.stats)}; curbs ${roads.airport.departuresCurbs.length} departures, ${roads.airport.arrivalsCurbs.length} arrivals; curb stops made ${roads.traffic.stats.stopsMade}, given up ${roads.traffic.stats.stopsMissed}`);
// The 'Roads flow' criterion, judged on this run when it covers a day; exit code 1 if it fails.
const failures: string[] = [];
const s = roads.traffic.stats;
if (s.longestStuck >= 600) failures.push(`a vehicle stood still ${Math.round(s.longestStuck)} s`);
for (const name of ['US 101', 'I 380']) {
  // Carried means driven through and off the map at its edge, not just let in.
  const road = roads.through.roads.get(name);
  const served = road ? road.completed / Math.max(1, road.requested) : 0;
  console.log(`${name}: ${Math.round(road?.requested ?? 0)} vehicles wanted to come in, ${road?.admitted ?? 0} did, ${road?.completed ?? 0} got through (${(served * 100).toFixed(1)}%)`);
  if (served < 0.8) failures.push(`${name} carried ${(served * 100).toFixed(1)}% of its demand through`);
}
const stops = s.stopsMade + s.stopsMissed;
if (stops && s.stopsMissed > 0.05 * stops) failures.push(`${s.stopsMissed} of ${stops} curb stops given up`);
// A turn is missed by a driver carried past it in the wrong lane: by no more than one driver in
// five thousand, which is what knowing the lane in time comes to (one in 270 before drivers went
// straight into a lane that opens and kept the lane for a turn through the junctions before it).
if (s.missedTurns * 5000 > s.spawned) failures.push(`${s.missedTurns} turns missed by ${s.spawned} drivers`);
if (hours >= 24) console.log(failures.length ? `FAIL: ${failures.join('; ')}` : 'pass: nobody stuck ten minutes, the freeways carry their demand, the curbs are served, hardly a turn is missed');
console.log(fingerprintLine({ roads: marks }));
console.log(`ran ${hours} h in ${elapsed.toFixed(1)} s (${Math.round((hours * 3600) / elapsed)}x real time, ${((elapsed * 1000) / steps).toFixed(2)} ms a step); checksum ${roads.checksum()}`);
process.exit(hours >= 24 && failures.length ? 1 : 0);
