// The terminals' floor plan: every gate can be walked to from its concourse's checkpoint, and the
// concourses are joined after security as SFO's are, so a closed checkpoint can be gone round.
// Bound: the plan is built from the map; whether people actually take these ways is checked by
// the people tests and `node tools/sim/people.ts`.

import { describe, expect, it } from 'vitest';
import { courtyard3 } from '../src/shared/courtyard3.ts';
import { withCurbs } from '../src/shared/curbs.ts';
import { insidePolygon, withinAny } from '../src/sim/terminal/fittings.ts';
import { AIRLINES } from '../src/sim/fleet.ts';
import { UNREACHABLE } from '../src/sim/behaviour/walking/grid.ts';
import { buildTerminalPlan, FLOOR, WALK_EDGE } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk, loadMappedLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const plan = buildTerminalPlan(layout, AIRLINES);

describe('the floor plan of the terminals', () => {
  it('stands where the map draws the terminals’ roads, wherever their lanes are put, but for the floor their paving takes', () => {
    // The halls are told from the Departures roads and the curbs from the map's lines (curbs.ts, marked as the layout is made), and the lanes of some of those roads are moved (road-fit.ts).
    const moved = layout.roads.edges.filter((e) => (e.name === 'Departures' || e.name === 'Arrivals' || e.curb) && e.mapped);
    expect(moved.length).toBeGreaterThan(10);
    const mapped = loadMappedLayoutFromDisk();
    const asMapped = buildTerminalPlan({ ...mapped, roads: withCurbs(mapped.roads, mapped.terminals.buildings) }, AIRLINES);
    expect(plan.grids.length).toBe(asMapped.grids.length);
    // The halls are the same, cell for cell.
    let cells = 0;
    plan.grids.forEach((g) => {
      for (let c = 0; c < g.count; c += 1, cells += 1) expect(plan.landside(g.cx[c], g.cy[c])).toBe(asMapped.landside(g.cx[c], g.cy[c]));
    });
    expect(cells).toBeGreaterThan(40_000);
    // A floor is walked only half a cell clear of where a road's paving is drawn, and the lanes of
    // some roads are moved (paving.ts), so the floors differ there. Every place and way is as it is
    // from the map's lines, but one whose cell either paving takes, which is on a cell nearby.
    const taken = (p: typeof plan, floor: number, x: number, y: number): boolean => p.grids[floor].cellAt(x, y) === -1 && !p.paving.clear(x, y, p.heightAt(floor, x, y), WALK_EDGE);
    // But the ways down to the arrivals floor, last of all: one is where the paving cuts the floor
    // below an exit off from its claim halls (test/standard-claim-halls.test.ts), so where the paving
    // is decides which exits have one.
    const placed = (p: typeof plan) => p.places.filter((q) => q.kind !== 'down');
    for (const p of [plan, asMapped]) expect(p.places.slice(placed(p).length).every((q) => q.kind === 'down')).toBe(true);
    let shifted = 0;
    for (const [list, other] of [[placed(plan), placed(asMapped)], [plan.ways, asMapped.ways]] as const) {
      expect(list.length).toBe(other.length);
      list.forEach((p, i) => {
        const q = other[i];
        expect({ ...p, cell: 0, x: 0, y: 0 }).toEqual({ ...q, cell: 0, x: 0, y: 0 });
        if (p.x === q.x && p.y === q.y) return;
        expect(taken(plan, p.floor, q.x, q.y) || taken(asMapped, p.floor, p.x, p.y), `${p.name} at ${p.x}, ${p.y}, from the map's lines at ${q.x}, ${q.y}`).toBe(true);
        expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThan(10);
        shifted += 1;
      });
    }
    expect(shifted).toBeLessThanOrEqual(6);
    // And the doorways cut in the map's walls are where they are from the map's lines, or within a
    // few metres; but for a few near the floor either paving takes: a doorway is cut where a wall
    // leaves floor beside it cut off without one (doorways.ts), and which pieces those are changes
    // for a few cells round floor that goes.
    const byPaving = (floor: number, x: number, y: number): boolean => {
      for (let dx = -15; dx <= 15; dx += 1.25) {
        for (let dy = -15; dy <= 15; dy += 1.25) {
          if ([plan, asMapped].some((p) => !p.paving.clear(x + dx, y + dy, p.heightAt(floor, x + dx, y + dy), WALK_EDGE))) return true;
        }
      }
      return false;
    };
    let differ = 0;
    for (const [one, other] of [[plan.doorways, asMapped.doorways], [asMapped.doorways, plan.doorways]]) {
      for (let i = 0; i < one.length; i += 3) {
        const [x, y, floor] = [one[i], one[i + 1], one[i + 2]];
        let least = Infinity;
        for (let k = 0; k < other.length; k += 3) if (other[k + 2] === floor) least = Math.min(least, Math.hypot(other[k] - x, other[k + 1] - y));
        if (least < 3) continue;
        expect(byPaving(floor, x, y), `doorway at ${x}, ${y}`).toBe(true);
        differ += 1;
      }
    }
    expect(differ).toBeLessThanOrEqual(8);
    expect(plan.doorways.length).toBeGreaterThan(1000);
  });

  it('lets every gate be walked to from its own concourse after security', () => {
    const unreached: string[] = [];
    for (const holdroom of plan.holdroom.values()) {
      const exit = plan.exit.get(holdroom.area);
      if (!exit) continue;
      if (plan.field(exit)[holdroom.cell] === UNREACHABLE) unreached.push(holdroom.name);
    }
    expect(unreached).toEqual([]);
  });

  it('has every way in and out: curbs on both levels, AirTrain, BART and the garages', () => {
    // A way the plan cannot place is dropped without a word, and its travellers quietly take the curb.
    const kinds = new Set(plan.ways.map((w) => w.kind));
    for (const kind of ['curb', 'pickup', 'airtrain', 'bart', 'garage'] as const) expect(kinds.has(kind), kind).toBe(true);
    const stations = plan.ways.filter((w) => w.kind === 'airtrain').map((w) => w.name);
    expect(stations).toContain('Terminals 2 and 3');
    expect(stations).not.toContain('Terminal 3');
    expect(plan.ways.filter((w) => w.kind === 'garage').length).toBeGreaterThanOrEqual(3);
  });

  it('walks between D1 and E4 in both directions through the mapped upper gallery only', () => {
    const gallery = courtyard3(layout.terminals)!;
    const inBuilding = withinAny(layout.terminals.buildings.map((b) => b.poly));
    const grid = plan.grids[FLOOR.airside];
    let galleryCells = 0;
    const invalid = [];
    for (let i = 0; i < grid.count; i++) {
      const x = grid.cx[i], y = grid.cy[i];
      if (inBuilding(x, y)) continue;
      if (!insidePolygon(gallery, x, y) || plan.grids[FLOOR.landside].cellAt(x, y) >= 0 || plan.grids[FLOOR.arrivals].cellAt(x, y) >= 0) invalid.push([x, y]);
      galleryCells++;
    }
    expect(invalid).toEqual([]);
    expect(galleryCells).toBeGreaterThan(50);
    for (const [from, to] of [['D1', 'E4'], ['E4', 'D1']]) {
      const end = plan.holdroom.get(to)!;
      const costs = plan.field(end);
      let at = plan.holdroom.get(from)!.cell;
      let throughGallery = false;
      for (let steps = 0; at !== end.cell && steps < 500; steps++) {
        const next = grid.neighbours.subarray(at * 8, at * 8 + 8).reduce((best, n) => n >= 0 && costs[n] < costs[best] ? n : best, at);
        expect(next).not.toBe(at);
        at = next;
        if (!inBuilding(grid.cx[at], grid.cy[at]) && insidePolygon(gallery, grid.cx[at], grid.cy[at])) throughGallery = true;
      }
      expect(at).toBe(end.cell);
      expect(throughGallery).toBe(true);
    }
  });

  it('joins every adjacent pair of concourses on foot after security', () => {
    const joined = (a: string, b: string): boolean => plan.field(plan.exit.get(a)!)[plan.exit.get(b)!.cell] !== UNREACHABLE;
    for (const [a, b] of [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'E'], ['E', 'F'], ['F', 'G']]) expect(joined(a, b), `${a} to ${b}`).toBe(true);
  });
});
