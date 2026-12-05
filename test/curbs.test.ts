// Which roads are the terminals' curbs (src/shared/curbs.ts). A curb is at its floor's kerb, a
// step below the floor it serves, beside the building whose floor it is. The International
// Terminal's curbs were once the ramps that cross under its hall at the ground, named Departures
// and Arrivals in the map, with the hall's drop-off and pick-up in the middle of the hall; its
// own curb roads along its west front, a storey apart, have no name in the map
// (docs/learning/defect-register.md, 2026-12-03).

import { describe, expect, it } from 'vitest';
import { curbsOf } from '../src/shared/curbs.ts';
import { flatRingDistance } from '../src/shared/geo.ts';
import type { IndoorFloor, RoadEdge, TerminalBuilding } from '../src/shared/layout.ts';
import { ARRIVALS_LEVEL, KERB_STEP } from '../src/shared/storeys.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { atCurb } from '../src/sim/roads/airport.ts';
import { carParks } from '../src/sim/roads/car-parks.ts';
import { RoadSim } from '../src/sim/roads/roads.ts';
import { buildTerminalPlan, FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const plan = buildTerminalPlan(layout, AIRLINES);
const buildings = layout.terminals.buildings;
const edges = layout.roads.edges;
const curbs = edges.flatMap((e, k) => (e.curb ? [{ k, e, curb: e.curb }] : []));
const terminals = buildings.flatMap((b, i) => (ARRIVALS_LEVEL.has(b.name) ? [i] : []));
const hall = buildings.findIndex((b) => b.name === 'International Terminal Main Hall');
const kerbOf = (building: number, floor: 'departures' | 'arrivals'): number => plan.storeys[building][floor === 'departures' ? FLOOR.landside : FLOOR.arrivals] - KERB_STEP;
const nearest = (x: number, y: number): number => terminals.reduce((best, i) => (flatRingDistance(x, y, buildings[i].poly.outer) < flatRingDistance(x, y, buildings[best].poly.outer) ? i : best), terminals[0]);
/** The points of a road's mapped line from `from` to `to` metres along it, with their heights. */
function stretch(pts: readonly number[], from: number, to: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  let along = 0;
  for (let i = 3; i < pts.length; i += 3) {
    const long = Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
    for (let s = 0.5; s < long; s += 1) {
      const t = s / long;
      if (along + s >= from && along + s <= to) out.push([pts[i - 3] + (pts[i] - pts[i - 3]) * t, pts[i - 2] + (pts[i + 1] - pts[i - 2]) * t, pts[i - 1] + (pts[i + 2] - pts[i - 1]) * t]);
    }
    along += long;
  }
  return out;
}
const profiles = new Map<number, { outline: number[]; floor: number[]; own: number; cell: number }>();
/**
 * Along the curb on edge `k`, a metre at a time: how far its building's outline is, and how far the
 * nearest floor at the height of the floor it serves, in any building; how near the road that floor
 * comes in its own building; and how big the floor's cells are.
 */
function alongCurb(k: number): { outline: number[]; floor: number[]; own: number; cell: number } {
  let got = profiles.get(k);
  if (!got) {
    const e = edges[k];
    const curb = e.curb!;
    const floor = curb.floor === 'departures' ? FLOOR.landside : FLOOR.arrivals;
    const grid = plan.grids[floor];
    const height = kerbOf(curb.building, curb.floor) + KERB_STEP;
    const road = stretch((e.mapped ?? e).pts, curb.from, curb.to);
    // The floor's cells at that height within 120 m of the road's box: further than any curb's floor is.
    const xs = road.map(([x]) => x);
    const ys = road.map(([, y]) => y);
    const [x0, y0, x1, y1] = [Math.min(...xs) - 120, Math.min(...ys) - 120, Math.max(...xs) + 120, Math.max(...ys) + 120];
    const cells: number[] = [];
    for (let c = 0; c < grid.count; c += 1) {
      if (Math.abs(plan.heights[floor][c] - height) < 1e-9 && grid.cx[c] >= x0 && grid.cx[c] <= x1 && grid.cy[c] >= y0 && grid.cy[c] <= y1) cells.push(c);
    }
    const nearestOf = (among: number[], x: number, y: number): number => among.reduce((least, c) => Math.min(least, Math.hypot(grid.cx[c] - x, grid.cy[c] - y)), Infinity);
    const mine = cells.filter((c) => plan.buildingAt(grid.cx[c], grid.cy[c]) === curb.building);
    got = {
      outline: road.map(([x, y]) => flatRingDistance(x, y, buildings[curb.building].poly.outer)),
      floor: road.map(([x, y]) => nearestOf(cells, x, y)),
      own: Math.min(...road.map(([x, y]) => nearestOf(mine, x, y))),
      cell: grid.cell,
    };
    profiles.set(k, got);
  }
  return got;
}

describe('the terminals’ curbs', () => {
  it('are at the kerb of the floor they serve all along, beside its building and never under one, each at least 45 m of a public road with two lanes one way', () => {
    expect(curbs.length).toBeGreaterThan(20);
    for (const { k, e, curb } of curbs) {
      const { pts } = e.mapped ?? e;
      const kerb = kerbOf(curb.building, curb.floor);
      const points = stretch(pts, curb.from, curb.to);
      // Long enough to pull up along, with a lane to pull up in and one to drive on in.
      expect(curb.to - curb.from, `#${k}`).toBeGreaterThanOrEqual(45);
      expect(Math.max(e.lanes, e.back), `#${k}`).toBeGreaterThanOrEqual(2);
      expect(['service', 'airside'], `#${k}`).not.toContain(e.cls);
      const named = e.name === 'Departures' || e.name === 'Arrivals';
      if (named) expect(curb.floor).toBe(e.name === 'Departures' ? 'departures' : 'arrivals');
      else expect(e.name, `#${k}`).toBeUndefined();
      for (const [x, y, z] of points) {
        // Within 3 m of the kerb all along for a road named for its curb, 0.8 m for another, as the road is followed two metres at a time.
        expect(Math.abs(z - kerb), `#${k} at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeLessThanOrEqual(named ? 3.1 : 0.8);
        // An unnamed one within 45 m of it.
        if (!named) expect(flatRingDistance(x, y, buildings[curb.building].poly.outer)).toBeLessThanOrEqual(46);
      }
      // Nearer its building than any other, or as near where two meet at a corner, and under none:
      // judged at the middle of each two metres of the road, so all along but the metre at each end.
      for (const [x, y] of stretch(pts, curb.from + 1, curb.to - 1)) {
        const from = (i: number): number => flatRingDistance(x, y, buildings[i].poly.outer);
        expect(from(curb.building), `#${k} at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeLessThanOrEqual(Math.min(...terminals.map(from)) + 1e-9);
        expect(buildings.some((b) => insidePolygon(b.poly, x, y)), `#${k} at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBe(false);
      }
      // Its place: the middle of its stretch.
      const [mx, my] = stretch(pts, (curb.from + curb.to) / 2 - 0.5, (curb.from + curb.to) / 2 + 0.5)[0];
      expect(Math.hypot(curb.at[0] - mx, curb.at[1] - my), `#${k}`).toBeLessThan(1);
    }
    // A road with no name is a curb only of a floor that has no road named for its curb.
    const named = new Set(curbs.filter(({ e }) => e.name === 'Departures' || e.name === 'Arrivals').map(({ curb }) => `${curb.building} ${curb.floor}`));
    for (const { k, e, curb } of curbs) if (!e.name) expect(named.has(`${curb.building} ${curb.floor}`), `#${k}`).toBe(false);
  });

  it('puts the International Terminal’s drop-off on its upper road along its west front and its pick-up on the lower one, and none on the roads under it', () => {
    const own = curbs.filter(({ curb }) => /^International/.test(buildings[curb.building].name));
    expect(own.every(({ curb }) => curb.building === hall)).toBe(true);
    const drop = own.filter(({ curb }) => curb.floor === 'departures');
    const pick = own.filter(({ curb }) => curb.floor === 'arrivals');
    expect(drop.length).toBeGreaterThanOrEqual(1);
    expect(pick.length).toBeGreaterThanOrEqual(1);
    for (const { e, curb } of own) {
      expect(e.name, 'a road the map names for a curb').toBeUndefined();
      // West of the hall's middle, along its front.
      expect(curb.at[0]).toBeLessThan(-1290);
      expect(curb.to - curb.from).toBeGreaterThanOrEqual(45);
      // The upper road at 11.5 m, the lower at 6.5 m, as the map has them.
      for (const [, , z] of stretch((e.mapped ?? e).pts, curb.from, curb.to)) expect(Math.abs(z - (curb.floor === 'departures' ? 11.5 : 6.5))).toBeLessThanOrEqual(0.8);
    }
    // The roads named for a curb that run under the hall or beside it, a storey below its floors, are none of its curbs.
    const byHall = edges.flatMap((e, k) => ((e.name === 'Departures' || e.name === 'Arrivals') && stretch((e.mapped ?? e).pts, 0, Infinity).some(([x, y]) => nearest(x, y) === hall) ? [k] : []));
    expect(byHall.length).toBeGreaterThanOrEqual(10);
    for (const k of byHall) expect(edges[k].curb?.building, `#${k}`).not.toBe(hall);
  });

  it('has the passengers come and go at each curb on the floor it serves, in the building it serves, at the edge of its floor nearest the road', () => {
    const ways = plan.ways.filter((w) => w.kind === 'curb' || w.kind === 'pickup');
    expect(ways.length).toBe(curbs.length);
    curbs.forEach(({ k, e, curb }, i) => {
      const way = ways[i];
      expect(way.kind).toBe(curb.floor === 'departures' ? 'curb' : 'pickup');
      expect(way.floor).toBe(curb.floor === 'departures' ? FLOOR.landside : FLOOR.arrivals);
      const inside = buildings.findIndex((b) => insidePolygon(b.poly, way.x, way.y));
      expect(inside < 0 ? nearest(way.x, way.y) : inside).toBe(curb.building);
      expect(plan.heights[way.floor][way.cell] - KERB_STEP).toBeCloseTo(kerbOf(curb.building, curb.floor), 9);
      // Where the floor comes out to the curb, not somewhere inside: no further from its road than
      // the building's outline is at the curb's middle, or than the building's floor at that height
      // comes to the road anywhere where it stands back from the paving, and a cell.
      const road = stretch((e.mapped ?? e).pts, curb.from, curb.to);
      const off = Math.min(...road.map(([x, y]) => Math.hypot(way.x - x, way.y - y)));
      const outline = flatRingDistance(curb.at[0], curb.at[1], buildings[curb.building].poly.outer);
      expect(off, `#${k}`).toBeLessThanOrEqual(Math.max(outline, alongCurb(k).own) + plan.grids[way.floor].cell);
    });
    const ownWays = ways.filter((w) => /^International/.test(buildings[nearest(w.x, w.y)].name));
    expect(new Set(ownWays.map((w) => w.kind))).toEqual(new Set(['curb', 'pickup']));
  });

  it('has the floor each curb serves come out to it all along, at that floor’s height, as near as the building does', () => {
    // So the line between the hall's check-in floor and its gates floor, which is measured from the
    // roads the map names Departures (the ramps under the hall), has check-in all along its drop-off.
    // In any building: Terminal 1's departures road 1723 runs along Boarding Area C's floor for its
    // last 40 m, the two buildings' outlines side by side.
    for (const { k, curb } of curbs) {
      const { outline, floor, cell } = alongCurb(k);
      // Within three cells further than the outline, every metre.
      floor.forEach((d, i) => expect(d, `#${k} ${curb.floor} of ${buildings[curb.building].name}, ${i} m along it`).toBeLessThanOrEqual(outline[i] + 3 * cell));
    }
  });

  it('has the road traffic stop at the same curbs, and at the hall’s only along its front, each vehicle wholly at the curb in its kerb lane', () => {
    const roads = new RoadSim(layout.roads, layout.land.bounds, carParks(layout), new Rng(1).fork('roads'));
    const { net, airport } = roads;
    const marked = new Set(curbs.map(({ k }) => k));
    for (const link of [...airport.departuresCurbs, ...airport.arrivalsCurbs]) expect(marked.has(link.edge), `link ${link.id}`).toBe(true);
    expect(new Set(airport.departuresCurbs.map((l) => edges[l.edge].curb!.floor))).toEqual(new Set(['departures']));
    expect(new Set(airport.arrivalsCurbs.map((l) => edges[l.edge].curb!.floor))).toEqual(new Set(['arrivals']));
    const stretches = new Map([...airport.curbLinks('departures'), ...airport.curbLinks('arrivals')].map((c) => [c.link.id, c]));
    // At every curb some vehicles may pull up, wherever the passengers come and go.
    expect(new Set([...stretches.values()].map((c) => c.link.edge))).toEqual(new Set(curbs.map(({ k }) => k)));
    const own = [...stretches.values()].filter((c) => edges[c.link.edge].curb!.building === hall);
    expect(own.length).toBeGreaterThanOrEqual(2);
    // Every vehicle that pulls up at a curb over an hour stands wholly on it, in its kerb lane; at
    // the hall's, all of it where its road runs beside the hall at its kerb.
    const stopped = new Map<number, IndoorFloor | null>();
    let time = 10 * 3600;
    for (let step = 0; step < 3600 / 0.5; step += 1) {
      time += 0.5;
      roads.step(0.5, time, time);
      for (const v of roads.traffic.vehicles) {
        if (!atCurb(v) || stopped.has(v.id)) continue;
        const link = net.links[v.link];
        const at = stretches.get(link.id);
        expect(at, `vehicle ${v.id} on link ${link.id}`).toBeDefined();
        expect(v.lane).toBe(link.lanes - 1);
        expect(v.s - v.length, `link ${link.id}`).toBeGreaterThanOrEqual(at!.lo);
        expect(v.s, `link ${link.id}`).toBeLessThanOrEqual(at!.hi);
        const curb = edges[link.edge].curb!;
        stopped.set(v.id, curb.building === hall ? curb.floor : null);
        if (curb.building !== hall) continue;
        for (const s of [v.s - v.length, v.s]) {
          const p = net.point(link, s, link.lanes - 1, { x: 0, y: 0, z: 0, heading: 0 });
          expect(Math.abs(p.z - kerbOf(hall, curb.floor)), `link ${link.id} at ${s.toFixed(0)}`).toBeLessThanOrEqual(0.8);
          expect(flatRingDistance(p.x, p.y, buildings[hall].poly.outer)).toBeLessThanOrEqual(46);
        }
      }
    }
    // Vehicles set down at the upper road and pick up at the lower one.
    const floors = [...stopped.values()];
    expect(floors.filter((f) => f === 'departures').length).toBeGreaterThan(10);
    expect(floors.filter((f) => f === 'arrivals').length).toBeGreaterThan(10);
  });
});

describe('a road beside a made-up terminal', () => {
  // Terminal 2's floors are the domestic ones: its departures kerb is at 6.5 m, its arrivals kerb at -0.1 m.
  const box = (name: string, x0: number, y0: number, x1: number, y1: number): TerminalBuilding => ({ id: name, name, poly: { outer: [x0, y0, x1, y0, x1, y1, x0, y1] }, height: 20, minHeight: 0 });
  const road = (pts: number[][], more: Partial<RoadEdge> = {}): RoadEdge => {
    let len = 0;
    for (let i = 1; i < pts.length; i += 1) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return { a: 0, b: 1, pts: pts.flat(), len, cls: 'primary', lanes: 2, back: 0, speed: 13, ...more };
  };
  const t2 = box('Terminal 2', 0, 0, 100, 200);
  const curbOf = (edge: RoadEdge, terminals = [t2]) => curbsOf([edge], terminals)[0];
  /** 10 m west of Terminal 2, all along it, at a height. */
  const along = (z: number): number[][] => [[-10, 0, z], [-10, 200, z]];

  it('is the curb of the floor whose kerb it runs at, if it is a public road of two lanes, along its longest stretch at the kerb', () => {
    expect(curbOf(road(along(6.5)))).toEqual({ floor: 'departures', building: 0, from: 0, to: 200, at: [-10, 100] });
    expect(curbOf(road(along(-0.1)))).toMatchObject({ floor: 'arrivals', building: 0, from: 0, to: 200 });
    // Half a metre off the kerb is still at it; a metre off is a ramp to it, or a road past it.
    expect(curbOf(road(along(7)))?.floor).toBe('departures');
    for (const z of [7.5, 5.5]) expect(curbOf(road(along(z))), `${z} m`).toBeUndefined();
    // Two lanes either way is a curb; a service road, an airside one or one of a lane each way is none.
    expect(curbOf(road(along(6.5), { lanes: 0, back: 2 }))?.floor).toBe('departures');
    for (const more of [{ cls: 'service' }, { cls: 'airside' }, { lanes: 1 }, { lanes: 1, back: 1 }] as const) expect(curbOf(road(along(6.5), more)), JSON.stringify(more)).toBeUndefined();
    // Two stretches at the kerb with a hump between: the curb is the longer, whichever comes first.
    const humped = [[-10, 0, 6.5], [-10, 120, 6.5], [-10, 124, 9], [-10, 136, 9], [-10, 140, 6.5], [-10, 200, 6.5]];
    expect(curbOf(road(humped))).toMatchObject({ from: 0, to: 122 });
    expect(curbOf(road([...humped].reverse()))).toMatchObject({ from: 78, to: 200 });
  });

  it('if named for a curb, is the curb of that floor in the terminal nearest it, along its longest stretch within 3 m of the kerb, judged where it runs', () => {
    const named = (pts: number[][], name = 'Departures', more: Partial<RoadEdge> = {}): RoadEdge => road(pts, { name, ...more });
    // All of it at the kerb: the whole road, 30 m off as well as 10 m.
    expect(curbOf(named([[-30, 0, 6.5], [-30, 200, 6.5]]))).toEqual({ floor: 'departures', building: 0, from: 0, to: 200, at: [-30, 100] });
    // Running down from the kerb for its last 80 m to 6 m under it: as far as it is within 3 m of
    // the kerb, not the whole of it as judged at its middle point.
    expect(curbOf(named([[-10, 0, 6.5], [-10, 120, 6.5], [-10, 200, 0.5]]))).toEqual({ floor: 'departures', building: 0, from: 0, to: 160, at: [-10, expect.closeTo(80, 9)] });
    // A ramp of two points, up to the kerb: its upper half, not all of it as judged at its top.
    expect(curbOf(named([[-10, 0, 0.5], [-10, 200, 6.5]]))).toMatchObject({ from: 100, to: 200 });
    // Beside Terminal 2 for 210 m and then Terminal 3 for 190 m: Terminal 2's, along its stretch, whichever its end is nearer.
    const t3 = box('Terminal 3', -60, 220, -20, 400);
    for (const terminals of [[t2, t3], [t3, t2]]) expect(curbOf(named([[-10, 0, 6.5], [-10, 400, 6.5]]), terminals)).toMatchObject({ building: terminals.indexOf(t2), from: 0, to: 210 });
    // Named for the other floor; a lane each way; a service road; too short to pull up along: none.
    expect(curbOf(named(along(6.5), 'Arrivals'))).toBeUndefined();
    expect(curbOf(named(along(6.5), 'Departures', { lanes: 1, back: 1 }))).toBeUndefined();
    expect(curbOf(named(along(6.5), 'Departures', { cls: 'service' }))).toBeUndefined();
    expect(curbOf(named([[-10, 0, 6.5], [-10, 40, 6.5]]))).toBeUndefined();
  });

  it('leaves a floor to the unnamed roads beside it where the road named for its curb is none', () => {
    // Terminal 2's departures road on its east side has no name; the one on its west side is 30 m long, or one lane.
    const east = road([[110, 0, 6.5], [110, 200, 6.5]]);
    const curb = { floor: 'departures', building: 0, from: 0, to: 200, at: [110, 100] };
    expect(curbsOf([road([[-10, 0, 6.5], [-10, 30, 6.5]], { name: 'Departures' }), east], [t2])).toEqual([undefined, curb]);
    expect(curbsOf([road(along(6.5), { name: 'Departures', lanes: 1 }), east], [t2])).toEqual([undefined, curb]);
    // One long enough to pull up along is the floor's curb, and the unnamed road is none.
    expect(curbsOf([road([[-10, 0, 6.5], [-10, 60, 6.5]], { name: 'Departures' }), east], [t2])).toEqual([{ floor: 'departures', building: 0, from: 0, to: 60, at: [-10, 30] }, undefined]);
  });

  it('if unnamed, is looked at wherever it comes near a terminal, not only where one of its points does, and a road with a name of its own is none', () => {
    // Two points, 100 m short of Terminal 2 and 100 m past it, 10 m to its west: neither within 45 m of it.
    expect(curbOf(road([[-10, -100, 6.5], [-10, 300, 6.5]]))).toMatchObject({ floor: 'departures', building: 0, from: 56, to: 344 });
    expect(curbOf(road(along(6.5), { name: 'Airport Boulevard' }))).toBeUndefined();
  });

  it('is beside the terminal it is nearest, and never through one', () => {
    // Terminal 3 30 m west of the road and Terminal 2 10 m east of it, whichever is listed first.
    const t3 = box('Terminal 3', -80, 0, -40, 200);
    expect(curbOf(road(along(6.5)), [t2, t3])?.building).toBe(0);
    expect(curbOf(road(along(6.5)), [t3, t2])?.building).toBe(1);
    // A road through the building at its kerb's height runs under its floor, not beside it.
    expect(curbOf(road([[50, -20, 6.5], [50, 220, 6.5]]))).toBeUndefined();
  });
});
