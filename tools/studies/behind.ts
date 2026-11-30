// Desks, lanes, booths and readers on the far side of an indoor wall from the head of the line
// that waits for them: whoever is called walks from the head to it, through the wall. For each
// kind of line, how many of its servers are, and which.
//
//   node tools/studies/behind.ts

import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { Sim } from '../../src/sim/sim.ts';

const sim = new Sim(loadLayoutFromDisk(), { seed: 8, startTime: 7 * 3600, people: true });
const t = sim.terminals!;
const o = (p: number[], q: number[], r: number[]): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
const crosses = (a: number[], b: number[], c: number[], d: number[]): boolean => {
  const [d1, d2, d3, d4] = [o(c, d, a), o(c, d, b), o(a, b, c), o(a, b, d)];
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
};
const out: Record<string, { servers: number; behind: number; which: string[] }> = {};
for (const [placeId, queue] of t.queues) {
  const place = t.plan.places[placeId];
  const level = place.floor === 0 ? 'arrivals' : 'departures';
  const head = { x: 0, y: 0, dx: 0, dy: 0 };
  queue.spotAt(0, head);
  const entry = (out[place.kind] ??= { servers: 0, behind: 0, which: [] });
  for (const [i, s] of queue.servers.entries()) {
    entry.servers += 1;
    const to = place.kind === 'checkpoint' ? [s.approachX, s.approachY] : [s.x, s.y];
    const through = t.plan.walls.some((w) => w.floor === level && w.pts.some((_, k) => k >= 2 && k % 2 === 0 && crosses([head.x, head.y], to, [w.pts[k - 2], w.pts[k - 1]], [w.pts[k], w.pts[k + 1]])));
    if (!through) continue;
    entry.behind += 1;
    if (entry.which.length < 12) entry.which.push(`${place.name} ${i + 1}`);
  }
}
console.log(JSON.stringify(out, null, 1));
