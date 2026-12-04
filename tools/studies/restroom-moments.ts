// Moments to open the app at a restroom in use: as the app runs from 07:00 (seed 8), the first
// times a restroom has people in its stalls and waiting, and a janitor cleaning one, if any does in
// the minutes given. For tools/studies/capture.mjs.
//
//   node tools/studies/restroom-moments.ts [--minutes 30] [--out artifacts/studies/restroom-moments]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { appSim, clockOf, hhmm, parseClock, STEP_SECONDS, type AppMoment } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const out = resolve(option('out', 'artifacts/studies/restroom-moments'));
const steps = Math.round((Number(option('minutes', '30')) * 60) / STEP_SECONDS);
mkdirSync(out, { recursive: true });
const clock = parseClock('07:00');
const sim = appSim(loadLayoutFromDisk(), 8, clock);
const t = sim.terminals!;
const restrooms = (t as unknown as { restrooms: Map<number, { place: { x: number; y: number; floor: number; name: string; id: number }; facility: { users: number; line: number[]; open: boolean }; janitor: number; cleaning: boolean; stalls: number[] }> }).restrooms;
const moments: AppMoment[] = [];
const want = { busy: true, cleaning: true };
let uses = 0;
for (let step = 1; step <= steps && (want.busy || want.cleaning); step += 1) {
  sim.step();
  for (const r of restrooms.values()) {
    uses = Math.max(uses, r.facility.users);
    // Over the middle of its stalls.
    const n = r.stalls.length;
    const [sx, sy] = r.stalls.reduce(([x, y], p) => { const [px, py] = t.people.pointAt(p); return [x + px / n, y + py / n]; }, [0, 0]);
    const view = { x: sx, y: sy, h: t.plan.heightAt(r.place.floor, sx, sy), distance: 16, bearing: 20, tilt: 15 };
    const base = { clock: hhmm(clock), seed: 8, steps: step, inside: r.place.floor === 0 ? 'arrivals' : 'departures', view, checksum: sim.checksum(), person: -1, serial: -1 } as const;
    if (want.busy && r.facility.users >= 2 && r.facility.line.length >= 1) {
      want.busy = false;
      moments.push({ ...base, name: `restroom-busy-${r.place.id}`, caption: `${r.place.name} at ${clockOf(sim.time)}: ${r.facility.users} of ${r.stalls.length} stalls in use, ${r.facility.line.length} waiting by the way in` });
    }
    if (want.cleaning && r.cleaning) {
      want.cleaning = false;
      moments.push({ ...base, name: `restroom-cleaning-${r.place.id}`, caption: `${r.place.name} at ${clockOf(sim.time)}: closed, a janitor cleaning the stalls; ${r.facility.line.length} waiting` });
    }
  }
}
writeFileSync(join(out, 'moments.json'), `${JSON.stringify(moments, null, 1)}\n`);
console.log(moments.length ? moments.map((m) => `${m.name}: ${m.caption}`).join('\n') : `no moment found; most in stalls at once: ${uses}`);
