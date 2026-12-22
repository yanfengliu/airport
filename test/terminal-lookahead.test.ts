// Follow one passenger's walk in a hall of alternating screens. Compare
// every decision with one made from scratch, including the detour counters
// that go into the simulation's opening state.
import { describe, expect, it } from 'vitest';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { nextStretch, preference, retainLookAhead, type Stretch } from '../src/sim/behaviour/walking/steering.ts';
import { WaysRound } from '../src/sim/behaviour/walking/ways-round.ts';

const look = { cells: 16, most: 128, past: 5, clear: 0.25, arrived: 12, on: 4 };

class Screens extends Obstacles {
  checks = 0;
  override within(ax: number, ay: number, bx: number, by: number, r: number): boolean {
    this.checks += 1;
    return super.within(ax, ay, bx, by, r);
  }
}

function hall(keep: boolean) {
  const grid = new NavGrid([{ outer: [0, 0, 100, 0, 100, 25, 0, 25] }], 2.5, { edge: 7, within: 4, share: 0.4 });
  const level = new Screens();
  for (let i = 1; i < 10; i += 1) {
    const x = i * 10, y = i % 2 ? 0 : 10;
    level.add(x, y, x, y + 15);
    grid.addWall(x, y, x, y + 15, 120);
  }
  const round = new WaysRound(grid, level, { step: 0.25, clear: 0.25, tight: 0.1, reach: 8 });
  const field = grid.field([grid.cellAt(98.75, 1.25)]);
  const out: Stretch = { cell: -1, x: 0, y: 0, via: null, forced: false };
  if (keep) retainLookAhead(out);
  function turn(x = 1.25, y = 1.25, id = 3, ox = 0.37, goal = field, also?: () => boolean) {
    const ok = nextStretch(grid, goal, x, y, grid.cellAt(x, y), ox, -0.23, preference(id), level, round, look, also, out);
    return { ok, ...out, asked: { ...round.asked } };
  }
  return { grid, level, field, turn };
}

describe('the way ahead of a terminal passenger', () => {
  it('takes the same turns with less repeated checking, including after rounding a position', () => {
    const fresh = hall(false), kept = hall(true);
    let x = 1.25, y = 1.25;
    for (let turn = 0; turn < 30; turn += 1) {
      const next = kept.turn(x, y);
      expect(next).toEqual(fresh.turn(x, y));
      expect(next.forced).toBe(false);
      if (!next.ok) break;
      x = Math.fround(next.x);
      y = Math.fround(next.y);
    }
    expect(kept.field[kept.grid.cellAt(x, y)]).toBeLessThanOrEqual(look.arrived);
    expect(kept.level.checks).toBeLessThan(fresh.level.checks);
  });

  it('reconsiders the way round a new screen and always consults a live clearance test', () => {
    const fresh = hall(false), kept = hall(true);
    expect(kept.turn()).toEqual(fresh.turn());
    const consulted = (h: ReturnType<typeof hall>) => {
      let calls = 0;
      const step = h.turn(1.25, 1.25, 3, 0.37, h.field, () => { calls += 1; return true; });
      return { step, calls };
    };
    const live = consulted(kept);
    expect(live.calls).toBeGreaterThan(0);
    expect(live).toEqual(consulted(fresh));
    for (const h of [fresh, kept]) h.level.add(19, 6, 19, 14);
    const changed = kept.turn();
    expect(changed.asked.ways).toBeGreaterThan(0);
    expect(changed).toEqual(fresh.turn());
    expect(kept.turn()).toEqual(fresh.turn());
  });

  it('does not mix walkers, their offsets or fields when a lookup slot is reused', () => {
    const fresh = hall(false), kept = hall(true);
    const sequence = (h: ReturnType<typeof hall>) => [
      h.turn(),
      h.turn(1.25, 1.25, 4099),
      h.turn(1.25, 1.25, 4099, -0.53),
      h.turn(1.25, 1.25, 4099, -0.53, h.grid.field([h.grid.cellAt(23.75, 11.25)])),
      h.turn(),
    ];
    expect(sequence(kept)).toEqual(sequence(fresh));
    expect(kept.level.checks).toBe(fresh.level.checks);
  });
});
