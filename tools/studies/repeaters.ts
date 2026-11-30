// Who steps through walls, furniture and ropes most often, one person at a time: a walker turned
// back and forth across one shows up as a person with many. Each step of everyone in the
// terminals, checked against what walkers keep clear of (People.obstacles).
//
//   node tools/studies/repeaters.ts [--seed 8] [--at 07:00] [--minutes 10]

import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { appSim, clockOf, parseClock, STEP_SECONDS } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const seed = Number(option('seed', '8'));
const clock = parseClock(option('at', '07:00'));
const steps = Math.round((Number(option('minutes', '10')) * 60) / STEP_SECONDS);
const sim = appSim(loadLayoutFromDisk(), seed, clock);
const people = sim.terminals!.people;
const obstacles = people.obstacles!;
const counts = new Map<number, { n: number; act: number; role: number; x: number; y: number; first: number }>();
let total = 0;
for (let s = 0; s < steps; s += 1) {
  const n = people.high;
  const before = { x: Float32Array.from(people.x.subarray(0, n)), y: Float32Array.from(people.y.subarray(0, n)), floor: Uint8Array.from(people.floor.subarray(0, n)), serial: Float64Array.from(people.serial.subarray(0, n)), act: Uint8Array.from(people.act.subarray(0, n)) };
  sim.step();
  for (let id = 0; id < n; id += 1) {
    if (!people.alive[id] || before.serial[id] !== people.serial[id] || before.floor[id] !== people.floor[id] || people.bridge[id]) continue;
    if (!obstacles[people.floor[id] === 0 ? 0 : 1].crosses(before.x[id], before.y[id], people.x[id], people.y[id])) continue;
    total += 1;
    const c = counts.get(people.serial[id]) ?? { n: 0, act: before.act[id], role: people.role[id], x: people.x[id], y: people.y[id], first: sim.time };
    c.n += 1;
    counts.set(people.serial[id], c);
  }
}
const top = [...counts].sort((a, b) => b[1].n - a[1].n).slice(0, 12);
console.log(JSON.stringify({ seed, steps, total, people: counts.size, top: top.map(([serial, c]) => `${c.n} serial ${serial} role ${c.role} act ${c.act} near ${c.x.toFixed(0)},${c.y.toFixed(0)} from ${clockOf(c.first)}`) }, null, 1));
