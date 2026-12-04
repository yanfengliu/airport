// Where the plan opens the map's walls: the doorways worked out from the floor, and the ways
// through a wall between a line's head and its own desks, booths or readers. Writes moments for
// tools/studies/capture.mjs looking at the service openings of each kind and at a few doorways.
//
//   node tools/studies/openings.ts [--out artifacts/studies/openings]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { AIRLINES } from '../../src/sim/fleet.ts';
import { buildTerminalPlan } from '../../src/sim/terminal/plan.ts';
import { appSim, hhmm, parseClock, type AppMoment } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const out = resolve(option('out', 'artifacts/studies/openings'));
mkdirSync(out, { recursive: true });
const layout = loadLayoutFromDisk();
const clock = parseClock('07:00');
const sim = appSim(layout, 8, clock);
const t = sim.terminals!;
// The walls the plan has before the lines are laid, and as the lines left them.
const before = buildTerminalPlan(layout, AIRLINES).walls;
const o = (p: number[], q: number[], r: number[]): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
const crosses = (a: number[], b: number[], c: number[], d: number[]): boolean => {
  const [d1, d2, d3, d4] = [o(c, d, a), o(c, d, b), o(a, b, c), o(a, b, d)];
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
};
const views: { name: string; x: number; y: number; floor: number; caption: string; bearing: number }[] = [];
const kinds = new Set<string>();
for (const [placeId, queue] of t.queues) {
  const place = t.plan.places[placeId];
  if (kinds.has(place.kind) && place.kind !== 'checkin') continue;
  const level = place.floor === 0 ? 'arrivals' : 'departures';
  const head = { x: 0, y: 0, dx: 0, dy: 0 };
  queue.spotAt(0, head);
  const cut = queue.servers.filter((s) => before.some((w) => w.floor === level && w.pts.some((_, k) => k >= 2 && k % 2 === 0 && crosses([head.x, head.y], [s.x, s.y], [w.pts[k - 2], w.pts[k - 1]], [w.pts[k], w.pts[k + 1]]))));
  if (!cut.length || views.filter((v) => v.name.startsWith(place.kind)).length >= (place.kind === 'checkin' ? 2 : 1)) continue;
  kinds.add(place.kind);
  const [x, y] = [cut.reduce((m, s) => m + s.x, 0) / cut.length, cut.reduce((m, s) => m + s.y, 0) / cut.length];
  views.push({ name: `${place.kind}-${place.name.replace(/[^A-Za-z0-9]+/g, '-')}-${views.length + 1}`, x: (x + head.x) / 2, y: (y + head.y) / 2, floor: place.floor, caption: `${place.name}: ${cut.length} of its ${queue.servers.length} ${place.kind === 'checkin' ? 'desks' : place.kind === 'customs' ? 'booths' : 'readers'} stood across a wall from its line's head; the wall now has a way through`, bearing: (-queue.shape.heading * 180) / Math.PI + 90 });
}
// A few doorways the floor needed, on the departures level.
for (const i of [40, 160, 300]) {
  const [x, y, floor] = t.plan.doorways.slice(i * 3, i * 3 + 3);
  if (floor === undefined) continue;
  views.push({ name: `doorway-${i}`, x, y, floor, caption: `A doorway worked out from the floor (${t.plan.doorways.length / 3} in all), where the map draws the wall without one`, bearing: 30 });
}
const moments: AppMoment[] = views.map((v) => ({
  name: v.name,
  clock: hhmm(clock),
  seed: 8,
  steps: 1,
  inside: v.floor === 0 ? 'arrivals' : 'departures',
  view: { x: v.x, y: v.y, h: t.plan.heightAt(v.floor, v.x, v.y), distance: 22, bearing: v.bearing, tilt: 42 },
  checksum: 0,
  person: -1,
  serial: -1,
  caption: v.caption,
}));
const check = appSim(layout, 8, clock);
check.step();
for (const m of moments) m.checksum = check.checksum();
writeFileSync(join(out, 'moments.json'), `${JSON.stringify(moments, null, 1)}\n`);
console.log(moments.map((m) => `${m.name}: ${m.caption}`).join('\n'));
