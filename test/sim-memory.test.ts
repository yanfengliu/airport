import { describe, expect, it } from 'vitest';
import type { PolygonData } from '../src/shared/layout.ts';
import { pavingOf } from '../src/shared/paving.ts';
import { buildingFinder } from '../src/shared/storeys.ts';
import { DIAGONAL, NavGrid, STRAIGHT, UNREACHABLE } from '../src/sim/behaviour/walking/grid.ts';
import { Rng } from '../src/sim/rng.ts';
import { insidePolygon, withinAny } from '../src/sim/terminal/fittings.ts';
import { People, ROLE, STEP } from '../src/sim/terminal/people.ts';

const WAY = { edge: 6, within: 4, share: 0.35 } as const;

describe('simulation memory and fast-path invariants', () => {
  it('grows People storage past its initial allocation with identical defaults and behaviour', () => {
    const grid = new NavGrid([{ outer: [0, 0, 40, 0, 40, 40, 0, 40] }], 2, WAY);
    const people = new People(10_000, [grid], () => 7.2);
    expect(people.capacity).toBe(10_000);
    // Spawn past INITIAL_STORE (4096) so grow() runs at least once.
    const ids: number[] = [];
    for (let i = 0; i < 4200; i += 1) {
      ids.push(people.add(ROLE.passenger, 0, 2 + (i % 18) * 2, 2 + ((i / 18) | 0) % 18 * 2, 1.3, i & 7, i * 17));
    }
    const last = ids[ids.length - 1];
    expect(last).toBe(4199);
    expect(people.high).toBe(4200);
    // Unallocated-at-start slots still carry the exact sentinel defaults.
    expect(people.queue[last]).toBe(-1);
    expect(people.visit[last]).toBe(-1);
    expect(people.party[last]).toBe(-1);
    expect(people.seat[last]).toBe(-1);
    expect(people.alive[last]).toBe(1);
    expect(people.cell[last]).toBeGreaterThanOrEqual(0);
    // An unspawned slot past 4096 also has -1 sentinels.
    expect(people.cell[4500]).toBe(-1);
    expect(people.queue[4500]).toBe(-1);
    expect(people.seat[4500]).toBe(-1);

    // Walking a person above index 4096 reaches the goal cell (crowd-slowed through 4,200 people).
    const goal = grid.cellAt(35, 35);
    const field = people.addGoalField(0, [goal], grid.cx[goal], grid.cy[goal]);
    people.setScript(last, [STEP.walk, field, STEP.wait, 100]);
    for (let t = 0; t < 200; t += 1) people.step(t * 0.5, 0.5, 0, 1);
    expect(Math.hypot(people.x[last] - grid.cx[goal], people.y[last] - grid.cy[goal])).toBeLessThan(3);
  });

  it('computes lazy goal fields identically to eager fields even across cache trims', () => {
    const grid = new NavGrid([{ outer: [0, 0, 50, 0, 50, 50, 0, 50] }], 2.5, WAY);
    grid.addWall(25, 0, 25, 35, 120);
    const eager = new People(64, [grid], () => 0.6);
    const lazy = new People(64, [grid], () => 0.6);
    const goals = [grid.cellAt(45, 5), grid.cellAt(45, 45), grid.cellAt(5, 45)];
    const eagerIds = goals.map((g) => eager.addField(0, grid.field([g]), grid.cx[g], grid.cy[g]));
    const lazyIds = goals.map((g) => lazy.addGoalField(0, [g], grid.cx[g], grid.cy[g]));

    for (let i = 0; i < 12; i += 1) {
      const a = eager.add(ROLE.passenger, 0, 5, 5 + i * 3, 1.3, i, i * 131);
      const b = lazy.add(ROLE.passenger, 0, 5, 5 + i * 3, 1.3, i, i * 131);
      const g = i % goals.length;
      eager.setScript(a, [STEP.walk, eagerIds[g], STEP.wait, 1000]);
      lazy.setScript(b, [STEP.walk, lazyIds[g], STEP.wait, 1000]);
    }
    for (let step = 0; step < 120; step += 1) {
      eager.step(step * 0.5, 0.5, 0, 1);
      lazy.step(step * 0.5, 0.5, 0, 1);
      if (step % 15 === 0) lazy.trimFieldCache(0);
    }
    for (let i = 0; i < 12; i += 1) {
      expect(lazy.x[i]).toBe(eager.x[i]);
      expect(lazy.y[i]).toBe(eager.y[i]);
      expect(lazy.act[i]).toBe(eager.act[i]);
    }
    // Once everyone has arrived and is waiting, trimming with keepIdle=0 drops every idle field.
    lazy.trimFieldCache(0);
    const cache = (lazy as unknown as { goalCache: Map<string, unknown> }).goalCache;
    expect(cache.size).toBe(0);
  });

  it('matches reference Dijkstra on NavGrid.field with walls, furniture and duplicate goals, and NavGrid.subset matches constructor', () => {
    const poly = { outer: [0, 0, 40, 0, 40, 30, 0, 30], holes: [[12, 10, 18, 10, 18, 18, 12, 18]] };
    const base = new NavGrid([poly], 2, WAY);
    const keep = (x: number, y: number): boolean => x < 34 || y > 10;
    const leaveOut = new Set<number>([base.cols * 3 + 4, base.cols * 5 + 6]);
    const direct = new NavGrid([poly], 2, WAY, keep, leaveOut);
    const sub = base.subset(keep, leaveOut);
    expect(sub.count).toBe(direct.count);
    expect([...sub.index]).toEqual([...direct.index]);
    expect([...sub.cx]).toEqual([...direct.cx]);
    expect([...sub.cy]).toEqual([...direct.cy]);
    expect([...sub.neighbours]).toEqual([...direct.neighbours]);
    expect([...sub.edge]).toEqual([...direct.edge]);

    sub.addWall(20, 0, 20, 22, 120);
    for (let c = 0; c < sub.count; c += 7) sub.extra[c] = (c * 13) % 40;
    const g0 = sub.cellAt(5, 5);
    const g1 = sub.cellAt(30, 25);
    const got = sub.field([g0, g1, g0]);

    // Independent O(V^2) reference Dijkstra.
    const ref = new Uint16Array(sub.count).fill(UNREACHABLE);
    const done = new Uint8Array(sub.count);
    ref[g0] = 0;
    ref[g1] = 0;
    for (;;) {
      let best = -1;
      let bestD = UNREACHABLE;
      for (let i = 0; i < sub.count; i += 1) if (!done[i] && ref[i] < bestD) { best = i; bestD = ref[i]; }
      if (best < 0) break;
      done[best] = 1;
      for (let k = 0; k < 8; k += 1) {
        const n = sub.neighbours[best * 8 + k];
        if (n < 0) continue;
        const step = bestD + (k < 4 ? STRAIGHT : DIAGONAL) + (sub.edge[n] ? WAY.edge : 0) + sub.extra[n] + sub.through[best * 8 + k];
        if (step < ref[n] && step < UNREACHABLE) ref[n] = step;
      }
    }
    expect([...got]).toEqual([...ref]);

    // canReach agrees with field reachability on connected and disconnected cells.
    const disjoint = new NavGrid([{ outer: [0, 0, 10, 0, 10, 10, 0, 10] }, { outer: [30, 0, 40, 0, 40, 10, 30, 10] }], 2, WAY);
    const a0 = disjoint.cellAt(3, 3), a1 = disjoint.cellAt(7, 7), b0 = disjoint.cellAt(35, 5);
    expect(disjoint.canReach(a0, a1)).toBe(true);
    expect(disjoint.canReach(a0, b0)).toBe(false);
  });

  it('matches insidePolygon across y-slab indexed polygons and buildingFinder', () => {
    // 64-vertex star polygon with an 18-vertex hole so both trigger y-slab indexing.
    const makeStar = (cx: number, cy: number, r1: number, r2: number, count: number): number[] => {
      const out: number[] = [];
      for (let i = 0; i < count; i += 1) {
        const a = (i / count) * Math.PI * 2;
        const r = i % 2 === 0 ? r1 : r2;
        out.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      return out;
    };
    const polys: PolygonData[] = [
      { outer: makeStar(0, 0, 50, 25, 64), holes: [makeStar(0, 0, 12, 8, 20)] },
      { outer: makeStar(120, 30, 40, 20, 48) },
    ];
    const inAny = withinAny(polys);
    const find = buildingFinder(polys);
    const rng = new Rng(42);
    for (let i = 0; i < 2000; i += 1) {
      const x = rng.range(-70, 180);
      const y = rng.range(-70, 90);
      const ref = polys.some((p) => insidePolygon(p, x, y));
      expect(inAny(x, y)).toBe(ref);
      const found = find(x, y);
      if (insidePolygon(polys[0], x, y)) expect(found).toBe(0);
      else if (insidePolygon(polys[1], x, y)) expect(found).toBe(1);
      else expect(found === 0 || found === 1).toBe(true);
    }
  });

  it('preserves exact paving clear, underside, heights and cuts with packed storage on sloped ramps', () => {
    const edges = [
      { cls: 'primary' as const, lanes: 2, back: 0, pts: [0, 0, 0, 50, 0, 6] },
      { cls: 'primary' as const, lanes: 2, back: 0, pts: [0, 30, 10, 50, 30, 10] },
    ];
    const paving = pavingOf(edges);
    // Low end of ramp (z=0): floor at 7.2 m is clear (> 4.5 m above surface).
    expect(paving.clear(2, 0, 7.2, 0.5)).toBe(true);
    // High end of ramp (z=6): floor at 7.2 m is NOT clear (within 4.5 m of surface).
    expect(paving.clear(48, 0, 7.2, 0.5)).toBe(false);
    // Elevated road at z=10 over ground floor h=0.6: clear (deck underside 8.7 m gives > 2.4 m headroom).
    expect(paving.clear(25, 30, 0.6, 0.5)).toBe(true);
    expect(paving.underside(25, 30, 0.6, 0.5)).toBeCloseTo(10 - 1.3, 6);
    const h = paving.heights(25, 30, 0.5);
    expect(h).not.toBeNull();
    expect(h!.line).toBeCloseTo(10, 6);
    expect(paving.cuts(-5, -10, 55, 10, 7.2, 7.2, 0.5).length).toBeGreaterThan(0);
  });
});
