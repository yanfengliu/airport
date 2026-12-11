// A walk that looks on past the stretch it picks (`nextStretch`, src/sim/behaviour/walking/steering.ts),
// on the map's own floor by Checkpoint F, one walker at a time.
//
// On the way to the line at Checkpoint F from the south-east, the field's way ahead runs north-west,
// then west into a pocket of what stands there, and on north-west out of it past the far side of
// what closes it. A walk that picked its next stretch from what it could see where it stood went to
// the furthest cell of its way in clear sight, the pocket, and from there round what stood beyond
// it, back past where it had come in: more than 6 m out of its way with the lines laid for seed 8's
// day from most places a walker stands in each cell, and 10.8 m with seed 6's, where the walking test
// (test/walking-clear.test.ts, 'turns where something is in the way, seldom out of it') allows 7.
// Until 10 December. Now from the end of the stretch it picks a walk looks on at the next stretches,
// and goes straight to the furthest place of them in clear sight from where it stands or from a
// corner it goes by.
//
// Bound: the terminals as laid out for seed 8 from 07:00; each walker's way worked out as it is
// shown (`Terminals.plannedPath`), not walked, so nobody else is in it.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { cellsAhead } from '../src/sim/behaviour/walking/steering.ts';
import { ROLE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { outOfTheWay } from '../tools/studies/paths.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

describe('a walk whose way ahead goes into a pocket', () => {
  const sim = new Sim(loadLayoutFromDisk(), { seed: 8, startTime: 7 * 3600, people: true });
  const t = sim.terminals!;
  const people = t.people;
  const floor = FLOOR.landside;
  const grid = t.plan.grids[floor];
  const [x, y] = [-1048.76, -43.68];
  const goal = grid.cellAt(-1068.75, -31.25);
  const pocket = grid.cellAt(-1058.75, -33.75);

  it("is the walk's: the field's way ahead goes through the pocket", () => {
    const way: number[] = [];
    const n = cellsAhead(grid, grid.field([goal]), grid.cellAt(x, y), 0, CONFIG.walking.arrived, 16, way);
    expect(pocket).toBeGreaterThanOrEqual(0);
    expect(way.slice(0, n)).toContain(pocket);
  });

  it('goes on past it, no turn of the way more than a metre out of it, wherever the walker stands in each cell', () => {
    const worst: string[] = [];
    for (const [ox, oy] of [[0, 0], [0.5, 0.5], [-0.5, 0.5], [0.5, -0.5], [-0.5, -0.5], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]]) {
      const id = people.add(ROLE.passenger, floor, x, y, 1.3, 0, 0);
      [people.ox[id], people.oy[id]] = [ox, oy];
      people.setScript(id, [STEP.walk, people.addGoalField(floor, [goal], grid.cx[goal], grid.cy[goal]), STEP.leave, 0]);
      const path = t.plannedPath(id);
      expect(Math.hypot(path[path.length - 1].x - grid.cx[goal], path[path.length - 1].y - grid.cy[goal])).toBeLessThan(2.5);
      for (let i = 1; i < path.length - 1; i += 1) {
        const saved = outOfTheWay(path, i, grid, people.obstacles?.[floor], CONFIG.walking.look.clear);
        if (saved >= 1) worst.push(`standing at ${ox}, ${oy} in each cell: ${saved.toFixed(2)} m out of the way at ${path[i].x.toFixed(2)}, ${path[i].y.toFixed(2)}`);
      }
      people.remove(id);
    }
    expect(worst).toEqual([]);
  });
});
