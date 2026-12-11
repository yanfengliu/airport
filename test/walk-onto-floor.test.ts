// Walking on from where someone comes onto a floor from another on one slab, standing off the new
// floor's grid over the old one's (`People.setOut`, src/sim/terminal/people.ts): over floor all
// along, of the one or the other.
//
// Out of the gates by Checkpoint F's way out (seed 8 from 07:00, 10 December), a passenger came
// onto the hall's floor from a step on the gates' floor at its east edge, and walked on straight
// for where they were going, south-south-east: across a corner where neither floor is, between the
// gates' floor's east edge and the hall's north edge (test/walking-clear.test.ts, 'lands everyone
// who comes onto another floor on it…'). A walk's stretch from off its floor's grid counted only
// what stands between, and so did the walk that looks on past it.
//
// Bound: the airport's own floors there, on seed 8's morning; nine walkers set one at a time where
// that passenger stood, each walked for 30 s.

import { describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { CONFIG } from '../src/sim/config.ts';
import { ROLE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();

describe('walking on from where someone comes onto a floor from another on one slab', () => {
  it('keeps over floor all along, of the one or the other, from the edge of the gates by Checkpoint F', () => {
    const sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
    const t = sim.terminals!;
    const p = t.people;
    const [hall, gates] = [t.plan.grids[FLOOR.landside], t.plan.grids[FLOOR.airside]];
    const height = t.plan.heights[FLOOR.airside][gates.cellAt(-1056.25, -23.75)];
    /** Whether some floor has walking floor here at the gates' height. */
    const floored = (x: number, y: number): boolean =>
      t.plan.grids.some((g, f) => {
        const c = g.cellAt(x, y);
        return c >= 0 && Math.abs(t.plan.heights[f][c] - height) < 0.01;
      });
    // Where they stood: on the gates' floor, off the hall's, beside the corner where neither is.
    expect(gates.cellAt(-1055.45, -24.1)).toBeGreaterThanOrEqual(0);
    expect(hall.cellAt(-1055.45, -24.1)).toBe(-1);
    expect(floored(-1054.5, -26)).toBe(false);
    // Where that passenger was going on the hall's floor, south-south-east.
    const goal = hall.cellAt(-1046.25, -58.75);
    expect(goal).toBeGreaterThanOrEqual(0);
    const field = p.addGoalField(FLOOR.landside, [goal], hall.cx[goal], hall.cy[goal]);
    const across: string[] = [];
    let walked = 0;
    for (const [x, y] of [-1055.9, -1055.6, -1055.3].flatMap((x) => [-23.5, -24.1, -24.7].map((y) => [x, y]))) {
      const id = p.add(ROLE.passenger, FLOOR.airside, x, y, 1.3, 0, 0.5);
      expect(id).toBeGreaterThanOrEqual(0);
      p.setScript(id, [STEP.floor, FLOOR.landside, STEP.walk, field]);
      let [px, py] = [x, y];
      for (let k = 0; k < 30 / CONFIG.dt; k += 1) {
        sim.step();
        const [qx, qy] = [p.x[id], p.y[id]];
        // Over floor at every tenth of a metre of each step.
        const n = Math.ceil(Math.hypot(qx - px, qy - py) / 0.1);
        for (let i = 1; i <= n; i += 1) {
          const [sx, sy] = [px + ((qx - px) * i) / n, py + ((qy - py) * i) / n];
          if (!floored(sx, sy)) {
            across.push(`from ${x}, ${y}: at ${sx.toFixed(2)}, ${sy.toFixed(2)}`);
            break;
          }
        }
        [px, py] = [qx, qy];
      }
      walked += Math.hypot(px - x, py - y);
      p.remove(id);
    }
    // Each a good way on, not stood still.
    expect(walked / 9).toBeGreaterThan(15);
    expect(across).toEqual([]);
  });
});
