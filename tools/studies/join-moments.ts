// Moments to open the app at someone joining a checkpoint's line: as the app runs from 07:00 (seed
// 8), the first join at each checkpoint named in the minutes given, the person ringed where they
// stand to join. Checkpoints B, F and G are joined at their front, across the aisle from their
// lanes, where the walk to the line once ended among the lanes' trays and x-ray belts. For
// tools/studies/capture.mjs.
//
//   node tools/studies/join-moments.ts [--minutes 30] [--places "Checkpoint B,Checkpoint F"] [--out artifacts/studies/join-moments]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { appSim, clockOf, hhmm, parseClock, STEP_SECONDS, type AppMoment } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const out = resolve(option('out', 'artifacts/studies/join-moments'));
const steps = Math.round((Number(option('minutes', '30')) * 60) / STEP_SECONDS);
const left = new Set(option('places', 'Checkpoint B,Checkpoint F,Checkpoint G').split(','));
mkdirSync(out, { recursive: true });
const clock = parseClock('07:00');
const sim = appSim(loadLayoutFromDisk(), 8, clock);
const t = sim.terminals!;
const people = t.people;
// The people's lines are the terminal's, in the same order.
const placeOf = [...t.queues.keys()].map((id) => t.plan.places[id]);
// Those already in a line after the app's warm-up joined it before the moments start.
const queuedBefore = new Uint8Array(people.capacity);
for (let id = 0; id < people.high; id += 1) queuedBefore[id] = people.alive[id] === 1 && people.queue[id] >= 0 ? 1 : 0;
const moments: AppMoment[] = [];
for (let step = 1; step <= steps && left.size; step += 1) {
  sim.step();
  for (let id = 0; id < people.high; id += 1) {
    const queued = people.alive[id] === 1 && people.queue[id] >= 0 ? 1 : 0;
    const place = queued && !queuedBefore[id] ? placeOf[people.queue[id]] : undefined;
    queuedBefore[id] = queued;
    if (!place || !left.has(place.name)) continue;
    left.delete(place.name);
    // Looking down between the person and the line's entrance, so both are in the picture.
    const { entrance } = t.queues.get(place.id)!;
    const view = { x: (people.x[id] + entrance.x) / 2, y: (people.y[id] + entrance.y) / 2, h: people.h[id] + 1, distance: 20, bearing: 20, tilt: 30 };
    const name = `join-${place.name.toLowerCase().replace(/\W+/g, '-')}`;
    moments.push({ name, clock: hhmm(clock), seed: 8, steps: step, inside: people.floor[id] === 0 ? 'arrivals' : 'departures', view, checksum: sim.checksum(), person: id, serial: people.serial[id], caption: `${place.name} at ${clockOf(sim.time)}: the ringed passenger joins its line from just outside the entrance, clear of the lanes' trays and belts` });
  }
}
writeFileSync(join(out, 'moments.json'), `${JSON.stringify(moments, null, 1)}\n`);
for (const m of moments) console.log(m.caption);
if (left.size) console.log(`no join in ${(steps * STEP_SECONDS) / 60} minutes at ${[...left].join(', ')}`);
