// One line's floor from above, everything that stands there drawn by kind: the map's inside walls
// as the plan has them (black) and as drawn before the plan opened them (grey, under), rooms
// closed to travellers (brown), the walls of shops, cafés, lounges and restrooms (blue, doors
// green), the line's ropes (thin), its desks, booths or readers (red), its head (ring) and the
// way from the head to each server (dashed).
//
//   node tools/studies/hall-plan.ts "<place name>" [index of that name, from 0] [--near x,y] [--centre x,y] [--radius m] [--out file.svg]

import { writeFileSync } from 'node:fs';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { AIRLINES } from '../../src/sim/fleet.ts';
import { EDGE } from '../../src/sim/terminal/fittings.ts';
import { buildTerminalPlan } from '../../src/sim/terminal/plan.ts';
import { appSim, Drawing, parseClock } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const [name, nth] = [argv[0], argv[1] && !argv[1].startsWith('--') ? Number(argv[1]) : 0];
const out = option('out', 'artifacts/studies/hall-plan.svg');
const layout = loadLayoutFromDisk();
const sim = appSim(layout, 8, parseClock('07:00'));
const t = sim.terminals!;
const lines = [...t.queues].filter(([placeId]) => t.plan.places[placeId].name === name);
const nearAt = option('near', '').split(',').map(Number);
if (nearAt.length === 2) lines.sort((a, b) => Math.hypot(a[1].shape.x - nearAt[0], a[1].shape.y - nearAt[1]) - Math.hypot(b[1].shape.x - nearAt[0], b[1].shape.y - nearAt[1]));
const [placeId, queue] = lines[nearAt.length === 2 ? 0 : nth];
const place = t.plan.places[placeId];
const level = place.floor === 0 ? 'arrivals' : 'departures';
const shape = queue.shape;
const centre = option('centre', '').split(',').map(Number);
const s = centre.length === 2 ? { x: centre[0], y: centre[1] } : shape;
const R = Number(option('radius', String(Math.max(shape.length, shape.width) / 2 + 14)));
const d = new Drawing(s.x - R, s.y - R, s.x + R, s.y + R, 1100);
const near = (pts: readonly number[]): boolean => pts.some((v, i) => i % 2 === 0 && Math.hypot(v - s.x, pts[i + 1] - s.y) < R * 1.5);
for (const w of buildTerminalPlan(layout, AIRLINES).walls) if (w.floor === level && near(w.pts)) d.line(w.pts, 'fill:none;stroke:#bbb;stroke-width:5');
for (const r of t.plan.closed) if (r.floor === level && near(r.poly.outer)) d.line([...r.poly.outer, r.poly.outer[0], r.poly.outer[1]], 'fill:#c9a27e;fill-opacity:0.35;stroke:#8a5a2b;stroke-width:2');
for (const r of t.fittings.rooms) {
  if ((r.floor === 0) !== (place.floor === 0)) continue;
  const ring = layout.terminals.areas[r.room].poly.outer;
  if (!near(ring)) continue;
  const n = ring.length / 2;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    d.line([ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]], `fill:none;stroke:${r.edges[i] === EDGE.door ? '#1a9e3a' : r.edges[i] === EDGE.open ? '#9ad' : '#2a6fd6'};stroke-width:3`);
  }
  d.text(ring[0], ring[1], `${r.kind} ${layout.terminals.areas[r.room].name ?? ''}`, 'font:12px sans-serif;fill:#2a6fd6');
}
for (const w of t.plan.walls) if (w.floor === level && near(w.pts)) d.line(w.pts, 'fill:none;stroke:#111;stroke-width:2.5');
for (const rope of t.fittings.ropes) if ((rope.floor === 0) === (place.floor === 0) && near(rope.pts)) d.line(rope.pts, 'fill:none;stroke:#555;stroke-width:1');
const head = { x: 0, y: 0, dx: 0, dy: 0 };
queue.spotAt(0, head);
d.dot(head.x, head.y, 6, 'fill:none;stroke:#d62a2a;stroke-width:2');
for (const sv of queue.servers) {
  d.dot(sv.x, sv.y, 4, 'fill:#d62a2a');
  d.line([head.x, head.y, sv.x, sv.y], 'fill:none;stroke:#d62a2a;stroke-width:1;stroke-dasharray:4 3');
}
for (const f of t.fittings.items) if ((f.floor === 0) === (place.floor === 0) && Math.hypot(f.x - s.x, f.y - s.y) < R) d.box(f.x, f.y, Math.cos(f.heading), Math.sin(f.heading), f.length / 2, f.width / 2, 'fill:#888;fill-opacity:0.25;stroke:#666;stroke-width:0.5');
d.caption([`${place.name} (${place.kind}), ${queue.servers.length} servers`, 'black: inside walls as the plan has them, grey under them: as drawn before; brown: closed rooms', 'blue: shop/restroom walls (green doors); red: servers, ring: line head, dashed: head to server']);
writeFileSync(out, d.svg());
console.log(out);
