// A moment to open the app at the BART ticket machines: as the app runs from 07:00 (seed 8), the
// first time at least two are in use, or else the end of the minutes given. For capture.mjs.
//
//   node tools/studies/ticket-moments.ts [--minutes 60] [--out artifacts/studies/ticket-moments]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { appSim, clockOf, hhmm, parseClock, STEP_SECONDS, type AppMoment } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const out = resolve(option('out', 'artifacts/studies/ticket-moments'));
const steps = Math.round((Number(option('minutes', '60')) * 60) / STEP_SECONDS);
mkdirSync(out, { recursive: true });
const clock = parseClock('07:00');
const sim = appSim(loadLayoutFromDisk(), 8, clock);
const t = sim.terminals!;
const [machines] = [...(t as unknown as { machines: Map<number, { way: { name: string; floor: number }; facility: { users: number; line: number[] }; spots: number[] }> }).machines.values()];
const centre = (): [number, number] => {
  const n = machines.spots.length;
  return machines.spots.reduce(([x, y], p) => { const [px, py] = t.people.pointAt(p); return [x + px / n, y + py / n]; }, [0, 0]);
};
let step = 1;
for (; step <= steps; step += 1) {
  sim.step();
  if (machines.facility.users >= 2) break;
}
const [x, y] = centre();
const moment: AppMoment = { name: 'ticket-machines', clock: hhmm(clock), seed: 8, steps: Math.min(step, steps), inside: 'departures', view: { x, y, h: t.plan.levelHeightAt('departures', x, y), distance: 12, bearing: 30, tilt: 35 }, checksum: sim.checksum(), person: -1, serial: -1, caption: `BART ticket machines at ${clockOf(sim.time)}: ${machines.facility.users} of ${machines.spots.length} in use, ${machines.facility.line.length} waiting` };
writeFileSync(join(out, 'moments.json'), `${JSON.stringify([moment], null, 1)}\n`);
console.log(moment.caption);
