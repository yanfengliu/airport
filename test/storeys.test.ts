// How high the terminals' floors are. The International Terminal stands a storey higher than the
// domestic terminals: its hall spans the access roads that cross under it at the ground, with
// customs, immigration and baggage claim at the gates' height and check-in a storey above, over
// its curb roads' upper deck (src/shared/storeys.ts). Its arrivals floor was once at the domestic
// terminals' 0.6 m, and the roads under the hall ran through it (docs/learning/defect-register.md,
// 2026-12-03).

import { describe, expect, it } from 'vitest';
import { flatRingDistance } from '../src/shared/geo.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { AIRLINES } from '../src/sim/fleet.ts';
import { buildTerminalPlan, FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const plan = buildTerminalPlan(layout, AIRLINES);
const buildings = layout.terminals.buildings;
/** The building a point is in, else the one whose outline is nearest. */
function buildingOf(x: number, y: number): number {
  const inside = buildings.findIndex((b) => insidePolygon(b.poly, x, y));
  if (inside >= 0) return inside;
  let best = -1;
  let least = Infinity;
  buildings.forEach((b, i) => {
    const d = flatRingDistance(x, y, b.poly.outer);
    if (d < least) [best, least] = [i, d];
  });
  return best;
}
const international = (i: number): boolean => /^International/.test(buildings[i].name);

describe('the heights of the terminals’ floors', () => {
  it('has the International Terminal’s arrivals at the gates’ height and its check-in a storey above, the domestic terminals’ a storey lower', () => {
    const hall = (letter: string) => [plan.claim.get(letter)!.international, plan.customs.get(letter)!, plan.exit.get(letter)!];
    for (const letter of ['A', 'G']) {
      for (const p of hall(letter)) {
        expect(international(buildingOf(p.x, p.y)), `${p.kind} ${p.name}`).toBe(true);
        expect(plan.heights[p.floor][p.cell], `${p.kind} ${p.name}`).toBe(7.2);
      }
      const checkpoint = plan.checkpoint.get(letter)!;
      expect(checkpoint.floor).toBe(FLOOR.landside);
      expect(plan.heights[FLOOR.landside][checkpoint.cell]).toBe(12.2);
    }
    // Check-in in the hall, every desk of it.
    const desks = [...plan.checkin.values()].flat();
    const abroad = desks.filter((d) => international(buildingOf(d.x, d.y)));
    expect(abroad.length).toBeGreaterThan(5);
    for (const d of abroad) expect(plan.heights[FLOOR.landside][d.cell], d.name).toBe(12.2);
    for (const d of desks.filter((d) => !international(buildingOf(d.x, d.y)))) expect(plan.heights[FLOOR.landside][d.cell], d.name).toBe(7.2);
    for (const letter of ['B', 'C', 'D', 'E', 'F']) {
      const claim = plan.claim.get(letter)!.domestic;
      expect(plan.heights[FLOOR.arrivals][claim.cell], `claim ${letter}`).toBe(0.6);
    }
    // The gates are at the jet bridges' height in every building.
    for (const holdroom of plan.holdroom.values()) expect(plan.heights[FLOOR.airside][holdroom.cell], holdroom.name).toBe(7.2);
  });

  it('gives every walkable cell the storey of the building it is in, and steps between storeys only where two buildings meet', () => {
    const steps = new Map<string, number>();
    plan.grids.forEach((grid, floor) => {
      const of = Int32Array.from({ length: grid.count }, (_, c) => buildingOf(grid.cx[c], grid.cy[c]));
      for (let c = 0; c < grid.count; c += 1) {
        expect(plan.heights[floor][c]).toBe(plan.storeys[of[c]][floor]);
        for (let k = 0; k < 8; k += 1) {
          const n = grid.neighbours[c * 8 + k];
          if (n < c || plan.heights[floor][n] === plan.heights[floor][c]) continue;
          expect(of[n], `cells ${c} and ${n} of floor ${floor}`).not.toBe(of[c]);
          const key = `floor ${floor}: ${[buildings[of[c]].name, buildings[of[n]].name].sort().join(' and ')}`;
          steps.set(key, (steps.get(key) ?? 0) + 1);
        }
      }
    });
    // Where the International Terminal's arrivals and check-in floors meet Terminals 1 and 3 only:
    // there a person steps a storey, as at a change of floor. The gates' floor has no step.
    expect([...steps.keys()].sort()).toEqual([
      'floor 0: Harvey Milk Terminal 1 and International Boarding Area A',
      'floor 0: International Terminal Main Hall and Terminal 3',
      'floor 1: Harvey Milk Terminal 1 and International Boarding Area A',
      'floor 1: International Terminal Main Hall and Terminal 3',
    ]);
  });

  it('draws the departures level at check-in’s height on the hall’s landside and at the gates’ beyond', () => {
    // The landside is within 95 m of a departures road, where the map draws it: over the hall,
    // its check-in a storey over the gates' floor beyond that line.
    const hall = buildings[buildings.findIndex((b) => b.name === 'International Terminal Main Hall')];
    const fronts = layout.roads.edges.filter((e) => e.name === 'Departures').map((e) => (e.mapped ?? e).pts);
    const fromFront = (x: number, y: number): number => {
      let least = Infinity;
      for (const p of fronts) {
        for (let i = 3; i < p.length; i += 3) {
          const [ax, ay, dx, dy] = [p[i - 3], p[i - 2], p[i] - p[i - 3], p[i + 1] - p[i - 2]];
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
          least = Math.min(least, Math.hypot(x - ax - dx * t, y - ay - dy * t));
        }
      }
      return least;
    };
    const o = hall.poly.outer;
    const xs = o.filter((_, k) => k % 2 === 0), ys = o.filter((_, k) => k % 2 === 1);
    const counted = { high: 0, low: 0 };
    for (let x = Math.min(...xs) + 0.37; x < Math.max(...xs); x += 4) {
      for (let y = Math.min(...ys) + 0.61; y < Math.max(...ys); y += 4) {
        const d = fromFront(x, y);
        if (!insidePolygon(hall.poly, x, y) || Math.abs(d - 95) < 1) continue;
        expect(plan.levelHeightAt('departures', x, y), `${x.toFixed(1)}, ${y.toFixed(1)}, ${d.toFixed(1)} m from the departures road`).toBe(d < 95 ? 12.2 : 7.2);
        counted[d < 95 ? 'high' : 'low'] += 1;
      }
    }
    expect(counted.high).toBeGreaterThan(500);
    expect(counted.low).toBeGreaterThan(20);
    for (const holdroom of plan.holdroom.values()) expect(plan.levelHeightAt('departures', holdroom.x, holdroom.y), holdroom.name).toBe(7.2);
  });
});
