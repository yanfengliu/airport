// A steady measure of how walkers keep clear of walls, furniture and ropes: walkers set off from
// every 53rd cell of each floor, with each of the offsets people keep in a cell, to a spread of
// places on that floor (gates, checkpoints, shops, check-in halls, claim halls), on the floors as
// furnished in the app, each alone, and every step through what walkers keep clear of is counted.
// Unlike a run of the airport, nothing here depends on who else happened to be where. A walker
// that gets no nearer for five minutes is trapped; one still walking after 25 minutes is slow (the
// walkers to one place crowd its approach, and a crowd walks at a third of the pace).
//
//   node tools/studies/walk-bench.ts [--every 53] [--goals 60]

import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { UNREACHABLE } from '../../src/sim/behaviour/walking/grid.ts';
import { ACT, People, ROLE, STEP } from '../../src/sim/terminal/people.ts';
import { FLOOR_HEIGHT } from '../../src/sim/terminal/plan.ts';
import { appSim, SegmentIndex } from './study.ts';

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const every = Number(option('every', '53'));
const goalCount = Number(option('goals', '60'));
const started = performance.now();
const sim = appSim(loadLayoutFromDisk(), 8, 7 * 3600);
const t = sim.terminals!;
const walls = [new SegmentIndex<number>(), new SegmentIndex<number>()];
t.plan.walls.forEach((w, i) => walls[w.floor === 'arrivals' ? 0 : 1].addPolyline(w.pts, i));
const obstacles = t.people.obstacles!;
const kinds = ['holdroom', 'checkpoint', 'shop', 'food', 'checkin', 'claim', 'customs', 'exit'];
const places = t.plan.places.filter((p) => kinds.includes(p.kind));
const goals = Array.from({ length: goalCount }, (_, i) => places[Math.floor((i * places.length) / goalCount)]);
let walkers = 0, steps = 0, wallSteps = 0, obstacleSteps = 0, stuck = 0, trapped = 0;
const trappedAt: string[] = [];
const stuckAt: string[] = [];
for (const goal of goals) {
  const grid = t.plan.grids[goal.floor];
  const field = t.plan.field(goal);
  const people = new People(4096, t.plan.grids, (floor) => FLOOR_HEIGHT[floor] ?? 0);
  people.obstacles = obstacles;
  const f = people.addField(goal.floor, field, goal.x, goal.y);
  const ids: number[] = [];
  for (let c = goal.id % every; c < grid.count; c += every) {
    if (field[c] === UNREACHABLE || field[c] < 40) continue;
    const jitter = ((c * 7919) % 200) | ((((c * 104729) >>> 3) % 200) << 8);
    const id = people.add(ROLE.passenger, goal.floor, grid.cx[c] + (((c * 31) % 9) - 4) * 0.25, grid.cy[c] + (((c * 17) % 9) - 4) * 0.25, 1.3, 0, jitter);
    people.setScript(id, [STEP.walk, f]);
    ids.push(id);
  }
  walkers += ids.length;
  const x0 = Float32Array.from(people.x), y0 = Float32Array.from(people.y);
  let left = ids;
  const best = new Map(ids.map((id) => [id, Infinity]));
  const since = new Map(ids.map((id) => [id, 0]));
  for (let now = 0; left.length && now < 1500; now += CONFIG.dt) {
    people.step(now, CONFIG.dt, 0, 1);
    left = left.filter((id) => {
      const d = field[people.cell[id]];
      if (d < best.get(id)!) {
        best.set(id, d);
        since.set(id, now);
      } else if (now - since.get(id)! > 300) {
        trapped += 1;
        if (trappedAt.length < 8) trappedAt.push(`${goal.name}: ${people.x[id].toFixed(1)},${people.y[id].toFixed(1)}`);
        people.remove(id);
        return false;
      }
      steps += 1;
      const level = goal.floor === 0 ? 0 : 1;
      if (walls[level].crossing(x0[id], y0[id], people.x[id], people.y[id])) wallSteps += 1;
      if (obstacles[level].crosses(x0[id], y0[id], people.x[id], people.y[id])) obstacleSteps += 1;
      x0[id] = people.x[id];
      y0[id] = people.y[id];
      if (people.act[id] === ACT.idle) {
        people.remove(id);
        return false;
      }
      return true;
    });
  }
  stuck += left.length;
  for (const id of left.slice(0, 2)) stuckAt.push(`${goal.name}: ${people.x[id].toFixed(1)},${people.y[id].toFixed(1)}`);
}
console.log(JSON.stringify({ walkers, steps, wallSteps, obstacleSteps, trapped, trappedAt, slow: stuck, slowAt: stuckAt.slice(0, 4), seconds: Math.round((performance.now() - started) / 100) / 10 }));
