// Why walkers still step through indoor walls: for each step through one, whether the grid step
// they were taking crosses it (the field's way goes through: a wall the map drew without its
// door), or the step's line clips it while the grid step does not.
//
//   node tools/studies/wall-steps.ts [--seed 8] [--at 07:00] [--minutes 10]

import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { ACT } from '../../src/sim/terminal/people.ts';
import { appSim, parseClock, SegmentIndex, STEP_SECONDS } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const seed = Number(option('seed', '8'));
const clock = parseClock(option('at', '07:00'));
const steps = Math.round((Number(option('minutes', '10')) * 60) / STEP_SECONDS);
const sim = appSim(loadLayoutFromDisk(), seed, clock);
const t = sim.terminals!;
const p = t.people as any;
const walls = [new SegmentIndex<number>(), new SegmentIndex<number>()];
t.plan.walls.forEach((w, i) => walls[w.floor === 'arrivals' ? 0 : 1].addPolyline(w.pts, i));
const kinds: Record<string, number> = {};
// Each floor's pieces with the walls solid, and which of them have a place.
const pieces = t.plan.grids.map((grid) => {
  const label = new Int32Array(grid.count).fill(-1);
  const sizes: number[] = [];
  for (let c = 0; c < grid.count; c += 1) {
    if (label[c] >= 0) continue;
    const stack = [c];
    label[c] = sizes.length;
    let size = 0;
    while (stack.length) {
      const at = stack.pop()!;
      size += 1;
      for (let k = 0; k < 8; k += 1) {
        const n = grid.neighbours[at * 8 + k];
        if (n >= 0 && label[n] < 0 && grid.through[at * 8 + k] === 0) {
          label[n] = sizes.length;
          stack.push(n);
        }
      }
    }
    sizes.push(size);
  }
  return { label, sizes };
});
const placed = t.plan.grids.map((_, floor) => new Set(t.plan.places.filter((pl) => pl.floor === floor).map((pl) => pieces[floor].label[pl.cell])));
const pieceKind = (floor: number, cell: number): string => {
  const piece = pieces[floor].label[cell];
  const size = pieces[floor].sizes[piece];
  return `${placed[floor].has(piece) ? 'placed' : 'empty'} ${size < 60 ? 'small' : size < 1000 ? 'mid' : 'big'}`;
};
const byWall = new Map<number, number>();
const at: string[] = [];
for (let s = 0; s < steps; s += 1) {
  const n = p.high as number;
  const before = { x: Float32Array.from(p.x.subarray(0, n)), y: Float32Array.from(p.y.subarray(0, n)), floor: Int8Array.from(p.floor.subarray(0, n)), cell: Int32Array.from(p.cell.subarray(0, n)), act: Uint8Array.from(p.act.subarray(0, n)), alive: Uint8Array.from(p.alive.subarray(0, n)) };
  sim.step();
  for (let id = 0; id < n; id += 1) {
    if (!before.alive[id] || !p.alive[id] || before.floor[id] !== p.floor[id] || before.floor[id] < 0) continue;
    const hit = walls[before.floor[id] === 0 ? 0 : 1].crossing(before.x[id], before.y[id], p.x[id], p.y[id]);
    if (!hit) continue;
    byWall.set(hit.tag, (byWall.get(hit.tag) ?? 0) + 1);
    const grid = t.plan.grids[before.floor[id]];
    const c = before.cell[id];
    const target = p.toward[id];
    let kind = `act ${before.act[id]}`;
    if (before.act[id] === ACT.walk) {
      let k = -1;
      for (let j = 0; j < 8; j += 1) if (grid.neighbours[c * 8 + j] === target) k = j;
      if (k < 0) kind = target === c ? 'walk: target is own cell' : 'walk: target not a neighbour';
      else if (grid.through[c * 8 + k] > 0) {
        const field = p.fields[p.tx[id] | 0] as Uint16Array;
        const goesThrough = field[c] >= field[target] + grid.through[c * 8 + k];
        const pc = pieces[before.floor[id]].label[c], pt = pieces[before.floor[id]].label[target];
        kind = goesThrough ? `walk: field goes through: ${pc === pt ? 'same piece' : 'between pieces'} (${pieceKind(before.floor[id], c)} -> ${pieceKind(before.floor[id], target)})` : 'walk: chose a step through';
      } else kind = 'walk: line clips, grid step clear';
    }
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    if (kind === 'walk: field goes through' && at.length < 400) at.push(`${Math.round(p.x[id])},${Math.round(p.y[id])},${before.floor[id]}`);
  }
}
const heavy = [...byWall].sort((a, b) => b[1] - a[1]);
console.log(JSON.stringify({ kinds, walls: byWall.size, top: heavy.slice(0, 15).map(([w, k]) => `${k} wall ${w} (${t.plan.walls[w].floor}, ${t.plan.walls[w].pts.slice(0, 2).map(Math.round)})`) }, null, 1));
