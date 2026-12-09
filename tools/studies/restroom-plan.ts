// Restrooms from above, as laid out: each room's walls (its doorway green), the screen inside it,
// stalls, basins, dryers and bin, and the points people use there: stall doors (blue), basins
// (cyan), places to wait (orange), just inside the doorway (green) and just outside it (red). And
// of every restroom the map draws, what is in it, or why nothing is.
//
//   node tools/studies/restroom-plan.ts [count] [--near x,y] [--rooms 192,209] [--bare] [--out artifacts/studies/restrooms.svg]

import { writeFileSync } from 'node:fs';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { insidePolygon, roomOpenings, roomWalls } from '../../src/sim/terminal/fittings.ts';
import { appSim, Drawing, parseClock } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const count = Number(argv[0] && !argv[0].startsWith('--') ? argv[0] : 6);
const out = option('out', 'artifacts/studies/restrooms.svg');
const sim = appSim(loadLayoutFromDisk(), 8, parseClock('07:00'));
const t = sim.terminals!;
const areas = sim.layout.terminals.areas;
const places = new Map(t.plan.places.filter((p) => p.kind === 'restroom').map((p) => [p.room, p]));
const near = option('near', '').split(',').map(Number);
/** The rooms asked for by number, where any are. */
const only = option('rooms', '').split(',').filter(Boolean).map(Number);
const middle = (room: number): [number, number] => {
  const ring = areas[room].poly.outer;
  let [x, y] = [0, 0];
  for (let i = 0; i < ring.length; i += 2) [x, y] = [x + ring[i] / (ring.length / 2), y + ring[i + 1] / (ring.length / 2)];
  return [x, y];
};
const rooms = t.fittings.rooms.filter((r) => r.kind === 'toilets').map((r) => {
  const poly = areas[r.room].poly;
  const inside = t.fittings.items.filter((f) => f.floor === r.floor && insidePolygon(poly, f.x, f.y));
  const of = (kind: string): number => inside.filter((f) => f.kind === kind).length;
  const place = places.get(r.room);
  return { r, poly, inside, place, stalls: of('stall'), basins: of('sink'), screen: of('screen'), at: middle(r.room), used: place ? t.fittings.restrooms.has(place.id) : false };
});
const fitted = rooms.filter((q) => q.stalls > 0);
console.log(`${rooms.length} restrooms drawn; ${fitted.length} fitted out (${fitted.filter((q) => q.screen).length} with a screen), ${rooms.filter((q) => q.used).length} of them people are sent to; stalls ${fitted.reduce((n, q) => n + q.stalls, 0)}, basins ${fitted.reduce((n, q) => n + q.basins, 0)}`);
const why = new Map<string, number[]>();
for (const q of rooms) if (!q.stalls) why.set(q.r.bare ?? 'no reason given', [...(why.get(q.r.bare ?? 'no reason given') ?? []), q.r.room]);
for (const [reason, list] of why) console.log(`  bare, ${reason}: ${list.length} (rooms ${list.join(', ')})`);
for (const floor of [0, 1, 2]) console.log(`  on ${['arrivals', 'landside', 'airside'][floor]}: ${rooms.filter((q) => q.r.floor === floor).length} drawn, ${fitted.filter((q) => q.r.floor === floor).length} fitted out`);
// Each restroom in its own square of a grid of panels, 24 m across.
const shown = (only.length ? rooms.filter((q) => only.includes(q.r.room)) : argv.includes('--bare') ? rooms.filter((q) => !q.stalls) : fitted).sort((a, b) => (near.length === 2 ? Math.hypot(a.at[0] - near[0], a.at[1] - near[1]) - Math.hypot(b.at[0] - near[0], b.at[1] - near[1]) : 0)).slice(0, only.length || count);
const cols = Math.ceil(Math.sqrt(shown.length));
const size = 24;
const d = new Drawing(0, 0, cols * size, Math.ceil(shown.length / cols) * size, 1600);
const FILL: Record<string, string> = { stall: 'fill:#d6d0c4;stroke:#7a7365;stroke-width:1', sink: 'fill:#eef;stroke:#88a;stroke-width:1', screen: 'fill:#777;stroke:#333;stroke-width:1', dryer: 'fill:#c66;stroke:#733;stroke-width:1', bin: 'fill:#6a6;stroke:#363;stroke-width:1' };
shown.forEach((q, i) => {
  const [ox, oy] = [(i % cols) * size + size / 2 - q.at[0], Math.floor(i / cols) * size + size / 2 - q.at[1]];
  const shift = (pts: readonly number[]): number[] => pts.map((v, k) => v + (k % 2 === 0 ? ox : oy));
  const ring = q.poly.outer;
  for (const wall of roomWalls(q.r, ring)) d.line(shift(wall.pts), 'fill:none;stroke:#333;stroke-width:2.5');
  for (const way of roomOpenings(q.r, ring)) d.line(shift(way.pts), 'fill:none;stroke:#1a9e3a;stroke-width:1.5;stroke-dasharray:4 3');
  for (const f of q.inside) d.box(f.x + ox, f.y + oy, Math.cos(f.heading), Math.sin(f.heading), f.length / 2, f.width / 2, FILL[f.kind] ?? 'fill:#fc6;stroke:#963;stroke-width:1');
  const fit = q.place ? t.fittings.restrooms.get(q.place.id) : undefined;
  if (fit) {
    for (const [pts, colour] of [[fit.doors, '#2a6fd6'], [fit.stalls, '#8ab0ee'], [fit.sinks, '#16b8c4'], [fit.waits, '#f08a24'], [fit.entry, '#1a9e3a'], [fit.outside, '#d62a2a']] as const) {
      for (let k = 0; k < pts.length; k += 3) d.dot(pts[k] + ox, pts[k + 1] + oy, 3.5, `fill:${colour}`);
    }
  }
  d.text(q.at[0] + ox - size / 2 + 0.5, q.at[1] + oy - size / 2 + 0.6, `room ${q.r.room} ${q.place ? `${q.place.name} ${q.place.id}` : 'no place'} (${['arrivals', 'landside', 'airside'][q.r.floor]})${q.r.bare ? `: ${q.r.bare}` : `: ${q.stalls} stalls, ${q.basins} basins${q.used ? ', in use' : ''}`}`, 'font:11px sans-serif;fill:#333');
});
d.caption(['Restrooms as laid out: walls, the doorway dashed green, the screen dark, stalls, basins, dryers red, bin green; points: stall doors blue, in the stalls pale blue, basins cyan, waiting orange, inside the doorway green, outside it red']);
writeFileSync(out, d.svg());
console.log(out);
