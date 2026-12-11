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
// By MAC Cosmetics (seeds 3 and 6 from 07:00, 11 December), the hall's floor reaches in between the
// gates' floor's walls, and those who came onto the gates' floor there stood outside those walls:
// no stretch from there was clear of them, and the walk's last resort, the field's next cell
// straight through what stands between, went across the gap beside the hall's floor.
//
// Bound: the airport's own floors there, on seed 8's morning; nine walkers in each place, set one
// at a time, each walked for 30 s.

import { describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { CONFIG } from '../src/sim/config.ts';
import { ROLE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();

/**
 * Nine walkers set one at a time at the spots given on floor `from`, each come onto floor `to` and
 * walked for 30 s down to the cell at `goal`: every tenth of a metre of each step that is not over
 * floor at the height of the floor they came from, and how far each got on average.
 */
function walkOn(from: number, to: number, spots: [number, number][], goal: [number, number]): { across: string[]; walked: number } {
  const sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
  const t = sim.terminals!;
  const p = t.people;
  const [x0, y0] = spots[0];
  const height = t.plan.heights[from][t.plan.grids[from].cellAt(x0, y0)];
  /** Whether some floor has walking floor here at that height. */
  const floored = (x: number, y: number): boolean =>
    t.plan.grids.some((g, f) => {
      const c = g.cellAt(x, y);
      return c >= 0 && Math.abs(t.plan.heights[f][c] - height) < 0.01;
    });
  // Each spot on the floor they come from, off the one they come onto, over floor at its height.
  for (const [x, y] of spots) {
    expect(t.plan.grids[from].cellAt(x, y)).toBeGreaterThanOrEqual(0);
    expect(t.plan.grids[to].cellAt(x, y)).toBe(-1);
    expect(floored(x, y)).toBe(true);
  }
  const cell = t.plan.grids[to].cellAt(...goal);
  expect(cell).toBeGreaterThanOrEqual(0);
  const field = p.addGoalField(to, [cell], t.plan.grids[to].cx[cell], t.plan.grids[to].cy[cell]);
  const across: string[] = [];
  let walked = 0;
  for (const [x, y] of spots) {
    const id = p.add(ROLE.passenger, from, x, y, 1.3, 0, 0.5);
    expect(id).toBeGreaterThanOrEqual(0);
    p.setScript(id, [STEP.floor, to, STEP.walk, field]);
    let [px, py] = [x, y];
    for (let k = 0; k < 30 / CONFIG.dt; k += 1) {
      sim.step();
      const [qx, qy] = [p.x[id], p.y[id]];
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
  return { across, walked: walked / spots.length };
}

describe('walking on from where someone comes onto a floor from another on one slab', () => {
  it('keeps over floor all along, of the one or the other, from the edge of the gates by Checkpoint F', () => {
    // Where they stood: on the gates' floor at its east edge, off the hall's, beside the corner
    // where neither is; on to where that passenger was going on the hall's floor, south-south-east.
    const spots = [-1055.9, -1055.6, -1055.3].flatMap((x) => [-23.5, -24.1, -24.7].map((y): [number, number] => [x, y]));
    const { across, walked } = walkOn(FLOOR.airside, FLOOR.landside, spots, [-1046.25, -58.75]);
    expect(walked).toBeGreaterThan(15);
    expect(across).toEqual([]);
  });

  it("keeps over floor from where the hall's floor reaches in between the gates' floor's walls, though nothing in sight is clear of them", () => {
    // Where they stood: on the hall's floor by MAC Cosmetics, off the gates', outside the gates'
    // floor's walls; on to the gates' floor past the shop, east-south-east.
    const spots = [-926.2, -925.95, -925.7].flatMap((x) => [-560.9, -561.4, -561.9].map((y): [number, number] => [x, y]));
    const { across, walked } = walkOn(FLOOR.landside, FLOOR.airside, spots, [-918.75, -568.75]);
    expect(walked).toBeGreaterThan(5);
    expect(across).toEqual([]);
  });
});
