// How high the terminals' floors are. The International Terminal stands a storey higher than the
// domestic terminals: its hall spans the access roads that cross under it at the ground, with
// customs, immigration and baggage claim at the gates' height and check-in a storey above, over
// its curb roads' upper deck (src/shared/storeys.ts). Its arrivals floor was once at the domestic
// terminals' 0.6 m, and the roads under the hall ran through it (docs/learning/defect-register.md,
// 2026-12-03).

import { describe, expect, it } from 'vitest';
import { flatRingDistance } from '../src/shared/geo.ts';
import { buildingFinder, floorsIn, storeyFloors, type Storeys } from '../src/shared/storeys.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { AIRLINES } from '../src/sim/fleet.ts';
import { buildTerminalPlan, FLOOR } from '../src/sim/terminal/plan.ts';
import { Sim } from '../src/sim/sim.ts';
import type { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();
const plan = buildTerminalPlan(layout, AIRLINES);
const buildings = layout.terminals.buildings;
/** Whether a point is on a walkway before security across a boarding area. */
const onWalkway = (x: number, y: number): boolean => plan.walkways.some((w) => insidePolygon({ outer: [...w] }, x, y));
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
        // On a walkway across a boarding area, whose slab is the gates', the landside is on the gates' floor (below).
        const across = floor === FLOOR.landside && plan.departuresHeights[of[c]] === plan.storeys[of[c]][FLOOR.airside] && onWalkway(grid.cx[c], grid.cy[c]);
        expect(plan.heights[floor][c]).toBe(plan.storeys[of[c]][across ? FLOOR.airside : floor]);
        for (let k = 0; k < 8; k += 1) {
          const n = grid.neighbours[c * 8 + k];
          if (n < c || plan.heights[floor][n] === plan.heights[floor][c]) continue;
          expect(of[n], `cells ${c} and ${n} of floor ${floor}`).not.toBe(of[c]);
          const key = `floor ${floor}: ${[buildings[of[c]].name, buildings[of[n]].name].sort().join(' and ')}`;
          steps.set(key, (steps.get(key) ?? 0) + 1);
        }
      }
    });
    // Where the International Terminal's arrivals and check-in floors meet Terminal 3, and at the
    // two ends of the walkway across Boarding Area A, on its gates' floor: from the hall's check-in,
    // and onto Terminal 1's arrivals: there a person steps a storey, as at a change of floor. The
    // gates' floor has no step. Until 6 December A's corner toward Terminal 1, inside the departures
    // road's reach, was the landside's, a storey up, and stepped down to Terminal 1's departures.
    expect([...steps.keys()].sort()).toEqual([
      'floor 0: Harvey Milk Terminal 1 and International Boarding Area A',
      'floor 0: International Terminal Main Hall and Terminal 3',
      'floor 1: International Boarding Area A and International Terminal Main Hall',
      'floor 1: International Terminal Main Hall and Terminal 3',
    ]);
  });

  it('has the departures level at one height all over each building: check-in’s over the International Terminal’s hall, the gates’ over its boarding areas', () => {
    // At the departures road's reach until 6 December, the step ran across the hall's two ends on
    // the slant, and the boarding areas were check-in's height in front of their checkpoints.
    const level = new Map<string, number>();
    buildings.forEach((b, i) => {
      const [, checkIn, gates] = plan.storeys[i];
      expect(plan.departuresHeights[i], b.name).toBe(checkIn === gates ? gates : b.name === 'International Terminal Main Hall' ? checkIn : gates);
      if (checkIn !== gates) level.set(b.name, plan.departuresHeights[i]);
      const o = b.poly.outer;
      const xs = o.filter((_, k) => k % 2 === 0), ys = o.filter((_, k) => k % 2 === 1);
      for (let x = Math.min(...xs) + 0.37; x < Math.max(...xs); x += 4) {
        for (let y = Math.min(...ys) + 0.61; y < Math.max(...ys); y += 4) {
          if (!insidePolygon(b.poly, x, y) || buildings.some((other, j) => j !== i && insidePolygon(other.poly, x, y))) continue;
          expect(plan.levelHeightAt('departures', x, y), `${b.name} at ${x.toFixed(1)}, ${y.toFixed(1)}`).toBe(plan.departuresHeights[i]);
          if (checkIn !== gates) expect(plan.landside(x, y), `${b.name} at ${x.toFixed(1)}, ${y.toFixed(1)}`).toBe(plan.departuresHeights[i] === checkIn || onWalkway(x, y));
        }
      }
    });
    expect(Object.fromEntries(level)).toEqual({ 'International Boarding Area A': 7.2, 'International Boarding Area G': 7.2, 'International Terminal Main Hall': 12.2 });
    for (const holdroom of plan.holdroom.values()) expect(plan.levelHeightAt('departures', holdroom.x, holdroom.y), holdroom.name).toBe(7.2);
  });

  it('joins the International Terminal’s hall to Terminal 1 before security by one straight walkway across Boarding Area A, on its gates’ floor', () => {
    // With the boarding areas the gates' all over, the hall's check-in was cut off on foot from
    // Terminal 1's, which Boarding Area A's corner, inside the departures road's reach, had joined.
    const at = (name: string): number => buildings.findIndex((b) => b.name === name);
    const [hall, t1, a] = [at('International Terminal Main Hall'), at('Harvey Milk Terminal 1'), at('International Boarding Area A')];
    expect(plan.walkways).toHaveLength(1);
    const w = plan.walkways[0];
    // A rectangle 5 m wide: its sides square to each other, from Terminal 1 to the hall.
    expect(w).toHaveLength(8);
    const side = (k: number): number[] => [w[(k + 2) % 8] - w[k], w[(k + 3) % 8] - w[k + 1]];
    const [along, across, back, down] = [0, 2, 4, 6].map(side);
    expect(along[0] * across[0] + along[1] * across[1]).toBeCloseTo(0, 6);
    expect([along[0] + back[0], along[1] + back[1], across[0] + down[0], across[1] + down[1]].map((v) => Math.abs(v))).toEqual([0, 0, 0, 0].map(() => expect.closeTo(0, 6)));
    expect(Math.hypot(across[0], across[1])).toBeCloseTo(5, 6);
    const ends = [[(w[0] + w[6]) / 2, (w[1] + w[7]) / 2], [(w[2] + w[4]) / 2, (w[3] + w[5]) / 2]];
    expect(ends.map(([x, y]) => buildingOf(x, y))).toEqual([t1, hall]);
    // On the landside floor it joins the hall's check-in to Terminal 1's, ...
    const g = plan.grids[FLOOR.landside];
    const cellsOf = (i: number): number[] => Array.from({ length: g.count }, (_, c) => c).filter((c) => plan.buildingAt(g.cx[c], g.cy[c]) === i);
    const field = g.field(cellsOf(hall));
    expect((Math.min(...cellsOf(t1).map((c) => field[c])) / 10) * g.cell).toBeLessThan(100);
    // ... and it is all of Boarding Area A's landside, at its gates' height, so that the level
    // changes at the hall's wall, and no checkpoint stands on it.
    const onIt = cellsOf(a);
    expect(onIt.length).toBeGreaterThan(20);
    for (const c of onIt) {
      expect(onWalkway(g.cx[c], g.cy[c]), `${g.cx[c]}, ${g.cy[c]}`).toBe(true);
      expect(plan.heights[FLOOR.landside][c]).toBe(7.2);
    }
    for (const p of plan.checkpoint.values()) expect(buildingOf(p.x, p.y), p.name).not.toBe(a);
  });
});

describe('the floors what stands on a level is in the way on', () => {
  // A domestic building, its check-in and gates one slab at 7.2 m, and beside it at x = 100 one
  // built like the International Terminal's hall, check-in at 12.2 m over the gates' 7.2 m; the
  // landside where y < 50, as within reach of a departures road.
  const box = (x0: number, x1: number) => ({ outer: [x0, 0, x1, 0, x1, 100, x0, 100] });
  const at = buildingFinder([box(0, 100), box(100, 200)]);
  const storeys: Storeys[] = [[0.6, 7.2, 7.2], [7.2, 12.2, 7.2]];
  const { floorsAt, piecesOn } = storeyFloors((x, y) => storeys[at(x, y)], (_, y) => y < 50);
  const [ARRIVALS, LANDSIDE, AIRSIDE] = [FLOOR.arrivals, FLOOR.landside, FLOOR.airside];

  it('is both of check-in and the gates where they are one slab, and the one it stands on where they are a storey apart', () => {
    // Domestic: a rope at check-in or at the gates is in the way on both.
    expect(floorsIn(floorsAt(LANDSIDE, 50, 20))).toEqual([LANDSIDE, AIRSIDE]);
    expect(floorsIn(floorsAt(AIRSIDE, 50, 80))).toEqual([LANDSIDE, AIRSIDE]);
    // The hall: check-in's things are not in the way of the gates' passage 5 m under them, nor theirs of check-in.
    expect(floorsIn(floorsAt(LANDSIDE, 150, 20))).toEqual([LANDSIDE]);
    expect(floorsIn(floorsAt(AIRSIDE, 150, 20))).toEqual([AIRSIDE]);
    expect(floorsIn(floorsAt(AIRSIDE, 150, 80))).toEqual([AIRSIDE]);
    // A wall of the departures level stands on its slab: check-in's on the landside, the gates' beyond.
    expect(floorsIn(floorsAt('departures', 150, 20))).toEqual([LANDSIDE]);
    expect(floorsIn(floorsAt('departures', 150, 80))).toEqual([AIRSIDE]);
    expect(floorsIn(floorsAt('departures', 50, 20))).toEqual([LANDSIDE, AIRSIDE]);
    // Glass made for a height: the floors at that height there.
    expect(floorsIn(floorsAt('departures', 150, 20, 7.2))).toEqual([AIRSIDE]);
    expect(floorsIn(floorsAt('departures', 150, 20, 12.2))).toEqual([LANDSIDE]);
    expect(floorsIn(floorsAt('departures', 50, 20, 7.2))).toEqual([LANDSIDE, AIRSIDE]);
    // The arrivals floor's are its own.
    expect(floorsIn(floorsAt(ARRIVALS, 150, 20))).toEqual([ARRIVALS]);
    expect(floorsIn(floorsAt('arrivals', 50, 80))).toEqual([ARRIVALS]);
  });

  it('cuts a line where that changes, to a centimetre, and keeps it whole where it does not', () => {
    // Each piece's floors, and its points to within a centimetre and a half.
    const expectPieces = (pieces: { floors: number; pts: number[] }[], want: [number[], number[]][]): void => {
      expect(pieces.map((p) => floorsIn(p.floors))).toEqual(want.map(([floors]) => floors));
      pieces.forEach((p, i) => {
        expect(p.pts.length, `piece ${i}`).toBe(want[i][1].length);
        p.pts.forEach((v, k) => expect(Math.abs(v - want[i][1][k]), `piece ${i}, value ${k}: ${v}`).toBeLessThan(0.015));
      });
    };
    // A wall across the hall's landside line.
    expectPieces(piecesOn('departures', [140, 20, 160, 80]), [[[LANDSIDE], [140, 20, 150, 50]], [[AIRSIDE], [150, 50, 160, 80]]]);
    // A rope at check-in from the domestic building into the hall, over three points.
    expectPieces(piecesOn(LANDSIDE, [60, 20, 90, 20, 130, 30]), [[[LANDSIDE, AIRSIDE], [60, 20, 90, 20, 100, 22.5]], [[LANDSIDE], [100, 22.5, 130, 30]]]);
    // A room astride the join, its ring cut where it goes into the hall and where it comes out.
    expectPieces(piecesOn(LANDSIDE, [99.5, 10, 100.6, 10, 100.6, 11, 99.5, 11, 99.5, 10]), [
      [[LANDSIDE, AIRSIDE], [99.5, 10, 100, 10]],
      [[LANDSIDE], [100, 10, 100.6, 10, 100.6, 11, 100, 11]],
      [[LANDSIDE, AIRSIDE], [100, 11, 99.5, 11, 99.5, 10]],
    ]);
    // Two changes between two looks, within a metre: a wall into the hall's landside and on over its line.
    expectPieces(piecesOn('departures', [99.9, 49.85, 100.3, 50.25]), [
      [[LANDSIDE, AIRSIDE], [99.9, 49.85, 100, 49.95]],
      [[LANDSIDE], [100, 49.95, 100.05, 50]],
      [[AIRSIDE], [100.05, 50, 100.3, 50.25]],
    ]);
    // Nothing changes: one piece, every point.
    expectPieces(piecesOn(AIRSIDE, [10, 60, 40, 70, 80, 90]), [[[LANDSIDE, AIRSIDE], [10, 60, 40, 70, 80, 90]]]);
    expectPieces(piecesOn('arrivals', [140, 20, 160, 80]), [[[ARRIVALS], [140, 20, 160, 80]]]);
    // A line of one point, or none, is no piece.
    expect(piecesOn(LANDSIDE, [10, 10])).toEqual([]);
  });
});

describe('what walkers keep clear of, on the storey it stands on', () => {
  // At Boarding Areas A and G check-in's floor, with the checkpoints, is 12.2 m up and the gates'
  // floor, with customs, 7.2 m: Checkpoint A stands over customs' hall at A (-1210, -521). Until
  // 4 December every rope, piece of furniture, wall and pane of the departures level was in the way
  // on both floors, and Customs G's officers' staff door stood where only check-in's floor is
  // (review 0 of work unit 9, F11).
  const terminals = once(() => new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 7.5 * 3600, people: true }).terminals!);
  /** The segments an index of obstacles holds, each as its ends to a millimetre, either way round. */
  const held = (o: Obstacles): Set<string> => {
    const segs = o['segs'] as number[];
    const out = new Set<string>();
    const mm = (v: number): string => v.toFixed(3);
    for (let i = 0; i < segs.length; i += 4) {
      out.add(`${mm(segs[i])},${mm(segs[i + 1])},${mm(segs[i + 2])},${mm(segs[i + 3])}`);
      out.add(`${mm(segs[i + 2])},${mm(segs[i + 3])},${mm(segs[i])},${mm(segs[i + 1])}`);
    }
    return out;
  };

  it('keeps a checkpoint’s ropes and furniture on check-in’s floor, gates’ on airside and customs’ on arrivals at A and G, and both departures floors on both where they are one slab', () => {
    const t = terminals();
    const on = t.people.obstacles!.map(held);
    const mm = (v: number): string => v.toFixed(3);
    /**
     * The ropes and the sides of the furniture on a place's floor within `reach` of it, each as the
     * floors whose walkers keep clear of it: 'arrivals', 'landside', 'airside', 'both' (landside +
     * airside) or 'neither' (furniture walked through, as a scanner is).
     */
    const kept = (place: { x: number; y: number; floor: number }, reach: number): Record<string, number> => {
      const out: Record<string, number> = { arrivals: 0, landside: 0, airside: 0, both: 0, neither: 0 };
      const count = (ax: number, ay: number, bx: number, by: number): void => {
        const key = `${mm(ax)},${mm(ay)},${mm(bx)},${mm(by)}`;
        const [r, l, a] = [on[FLOOR.arrivals].has(key), on[FLOOR.landside].has(key), on[FLOOR.airside].has(key)];
        if (r && !l && !a) out.arrivals += 1;
        else out[l && a ? 'both' : l ? 'landside' : a ? 'airside' : 'neither'] += 1;
      };
      for (const rope of t.fittings.ropes) {
        if (rope.floor !== place.floor || Math.hypot(rope.pts[0] - place.x, rope.pts[1] - place.y) > reach) continue;
        for (let i = 2; i < rope.pts.length; i += 2) count(rope.pts[i - 2], rope.pts[i - 1], rope.pts[i], rope.pts[i + 1]);
      }
      for (const f of t.fittings.items) {
        if (f.floor !== place.floor || Math.hypot(f.x - place.x, f.y - place.y) > reach) continue;
        const [c, sn, a, b] = [Math.cos(f.heading), Math.sin(f.heading), f.length / 2, f.width / 2];
        const corners = [[a, b], [a, -b], [-a, -b], [-a, b]].map(([u, v]) => [f.x + c * u - sn * v, f.y + sn * u + c * v]);
        for (let i = 0; i < 4; i += 1) count(corners[i][0], corners[i][1], corners[(i + 1) % 4][0], corners[(i + 1) % 4][1]);
      }
      return out;
    };
    for (const letter of ['A', 'G']) {
      const checkpoint = t.plan.checkpoint.get(letter)!, customs = t.plan.customs.get(letter)!;
      const gate = [...t.plan.holdroom.values()].find((p) => p.area === letter)!;
      expect([checkpoint.floor, gate.floor, customs.floor]).toEqual([FLOOR.landside, FLOOR.airside, FLOOR.arrivals]);
      // Check-in's alone, the gates' alone, and customs' on arrivals alone.
      const up = kept(checkpoint, 40), air = kept(gate, 25), down = kept(customs, 60);
      expect(up.landside, `Checkpoint ${letter}: ${JSON.stringify(up)}`).toBeGreaterThan(20);
      expect([up.arrivals, up.airside, up.both], `Checkpoint ${letter}: ${JSON.stringify(up)}`).toEqual([0, 0, 0]);
      expect(air.airside, `Gate ${gate.name}: ${JSON.stringify(air)}`).toBeGreaterThan(10);
      expect([air.arrivals, air.landside, air.both], `Gate ${gate.name}: ${JSON.stringify(air)}`).toEqual([0, 0, 0]);
      expect(down.arrivals, `Customs ${letter}: ${JSON.stringify(down)}`).toBeGreaterThan(20);
      expect([down.landside, down.airside, down.both], `Customs ${letter}: ${JSON.stringify(down)}`).toEqual([0, 0, 0]);
    }
    // A domestic checkpoint's, on one slab with the gates beyond it: both.
    const e = kept(t.plan.checkpoint.get('E')!, 40);
    expect(e.both, JSON.stringify(e)).toBeGreaterThan(20);
    expect([e.landside, e.airside], JSON.stringify(e)).toEqual([0, 0]);
  });
});
