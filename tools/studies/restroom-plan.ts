// Restrooms from above, as laid out: each room's outline (its way in green), stalls, basins, and the
// points people use, with the stall doors (blue), basins (cyan) and places to wait (orange).
//
//   node tools/studies/restroom-plan.ts [count] [--near x,y] [--out artifacts/studies/restrooms.svg]

import { writeFileSync } from 'node:fs';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { EDGE } from '../../src/sim/terminal/fittings.ts';
import { appSim, Drawing, parseClock } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const count = Number(argv[0] && !argv[0].startsWith('--') ? argv[0] : 6);
const out = option('out', 'artifacts/studies/restrooms.svg');
const sim = appSim(loadLayoutFromDisk(), 8, parseClock('07:00'));
const t = sim.terminals!;
const areas = sim.layout.terminals.areas;
const restrooms = t.plan.places.filter((p) => p.kind === 'restroom');
const near = option('near', '').split(',').map(Number);
const fitted = restrooms.filter((p) => t.fittings.restrooms.has(p.id)).sort((a, b) => (near.length === 2 ? Math.hypot(a.x - near[0], a.y - near[1]) - Math.hypot(b.x - near[0], b.y - near[1]) : 0));
console.log(`${restrooms.length} restrooms, ${fitted.length} fitted; stalls ${fitted.reduce((n, p) => n + t.fittings.restrooms.get(p.id)!.stalls.length / 3, 0)}, basins ${fitted.reduce((n, p) => n + t.fittings.restrooms.get(p.id)!.sinks.length / 3, 0)}`);
// Each restroom in its own square of a grid of panels, 24 m across.
const cols = Math.ceil(Math.sqrt(count));
const size = 24;
const d = new Drawing(0, 0, cols * size, Math.ceil(count / cols) * size, 1200);
fitted.slice(0, count).forEach((place, i) => {
  const [ox, oy] = [(i % cols) * size + size / 2 - place.x, Math.floor(i / cols) * size + size / 2 - place.y];
  const shift = (pts: readonly number[]): number[] => pts.map((v, k) => v + (k % 2 === 0 ? ox : oy));
  const room = t.fittings.rooms.find((r) => r.room === place.room)!;
  const ring = areas[place.room].poly.outer;
  const n = ring.length / 2;
  for (let e = 0; e < n; e += 1) {
    const j = (e + 1) % n;
    d.line(shift([ring[e * 2], ring[e * 2 + 1], ring[j * 2], ring[j * 2 + 1]]), `fill:none;stroke:${room.edges[e] === EDGE.door ? '#1a9e3a' : '#333'};stroke-width:${room.edges[e] === EDGE.door ? 4 : 2}`);
  }
  for (const f of t.fittings.items) {
    if ((f.kind !== 'stall' && f.kind !== 'sink') || Math.hypot(f.x - place.x, f.y - place.y) > 14) continue;
    d.box(f.x + ox, f.y + oy, Math.cos(f.heading), Math.sin(f.heading), f.length / 2, f.width / 2, f.kind === 'stall' ? 'fill:#d6d0c4;stroke:#7a7365;stroke-width:1' : 'fill:#eef;stroke:#88a;stroke-width:1');
  }
  const fit = t.fittings.restrooms.get(place.id)!;
  for (const [pts, colour] of [[fit.doors, '#2a6fd6'], [fit.sinks, '#16b8c4'], [fit.waits, '#f08a24'], [fit.entry, '#1a9e3a'], [fit.outside, '#d62a2a']] as const) {
    for (let k = 0; k < pts.length; k += 3) d.dot(pts[k] + ox, pts[k + 1] + oy, 3.5, `fill:${colour}`);
  }
  d.text(ring[0] + ox, ring[1] + oy, `${place.name} (${['arrivals', 'landside', 'airside'][place.floor]})`, 'font:12px sans-serif;fill:#333');
});
d.caption(['Restrooms as laid out: way in green; stalls; basins; points: stall doors blue, basins cyan, waiting orange, just inside the way in green, just outside it red']);
writeFileSync(out, d.svg());
console.log(out);
