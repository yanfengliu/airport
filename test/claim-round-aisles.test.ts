import { expect, it } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { claimBeltIn, claimPickupSpot } from '../src/shared/claim-belt.ts';
import { Sim } from '../src/sim/sim.ts';
import { CONFIG } from '../src/sim/config.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { ClaimAisles } from '../src/sim/terminal/claim-aisles.ts';
import { People, ROLE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR, WALL_THROUGH } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';

const airport = once(() => new Sim(loadLayoutFromDisk(), {seed: 7, startTime: 0, people: true}).terminals!);
const floor = FLOOR.arrivals;

it('checks both ends of short walks over a tile boundary, including after replacing the islands', () => {
  const aisles = new ClaimAisles({ buildings: [], pois: [], areas: [], closed: [] });
  const hall = { outer: [-100,-100,100,-100,100,100,-100,100] };
  const grid = new NavGrid([hall], 2.5, CONFIG.walking.way);
  const fit = (x: number, y: number) =>
    aisles.includeCarousels([{ x, y, length: 12, width: 4, floor, place: 0, level: 0, heading: 0 }], grid, WALL_THROUGH);
  // The starting cell contains no part of the island beyond its northeast corner.
  fit(-24, 35);
  expect(aisles.clear(-33, 31, -15, 39)).toBe(false);
  expect(aisles.clear(-15, 39, -33, 31)).toBe(false);
  expect(aisles.clear(-24, 35, -24, 35)).toBe(false);
  fit(40, -29);
  expect(aisles.clear(-33, 31, -15, 39)).toBe(true);
  expect(aisles.clear(31, -33, 49, -25)).toBe(false);
  expect(aisles.clear(40, -90, 40, 90)).toBe(false);
  expect(aisles.clear(48, -90, 48, 90)).toBe(true);
});

it('widens the search when the only path is all the way around a long island', () => {
  const hall = { outer: [-60,-8,60,-8,60,8,-60,8] };
  const aisles = new ClaimAisles({ buildings: [], pois: [], areas: [], closed: [] });
  const grid = new NavGrid([hall], 2.5, CONFIG.walking.way);
  aisles.includeCarousels([{ x: 0, y: 0, length: 100, width: 4, floor, place: 0, level: 0, heading: 0 }], grid, WALL_THROUGH);
  expect(aisles.detour(0, -3, 0, 0)).toBeUndefined();
  const corner = aisles.detour(0, -3, 0, 3)!;
  expect(Math.abs(corner[0])).toBeGreaterThan(47);
  expect(aisles.clear(0, -3, ...corner)).toBe(true);
});

it('routes an opposite-side walk round every fitted belt, with every step clear and the destination reached', () => {
  const { fittings, plan } = airport();
  const belts = fittings.carousels;
  const p = new People(belts.length, plan.grids, (f, cell) => plan.heights[f][cell]);
  p.claimAisles = plan.claimAisles;
  // At 12:30 on seed 7 a party of four from AA 1450 took the direct line
  // across the island to Carousel 3 in Terminal 1. A point walk used to
  // ignore all round-ended belts, even when the waiting spot was valid.
  const goals = belts.map(c => {
    const [x, y] = claimPickupSpot(c, 0);
    const target = claimPickupSpot(c, 0.5);
    const id = p.add(ROLE.passenger, floor, x, y, 1.3, 0, 0, 4);
    p.setScript(id, [STEP.point, p.addPoint(...target), STEP.wait, 120]);
    return target;
  });
  expect(belts.filter(c => !c.track).length).toBeGreaterThan(10);
  expect(belts.some(c => c.track)).toBe(true);
  let least = Infinity;
  for (let tick = 0; tick < 120; tick++) {
    p.step(tick / 2, 0.5, 0, 1);
    for (const [id, c] of belts.entries()) {
      if (!plan.claimAisles.clear(p.px[id], p.py[id], p.x[id], p.y[id])) throw Error(`Crossed a belt on step ${tick} of walk ${id}`);
      // Independently sample the real rim, including between simulation ticks.
      for (const a of [0, 0.5, 1]) {
        const x = p.px[id] + a * (p.x[id] - p.px[id]), y = p.py[id] + a * (p.y[id] - p.py[id]);
        least = Math.min(least, -claimBeltIn(c, x, y) - 0.6);
      }
    }
  }
  expect(least).toBeGreaterThan(0.299);
  for (const [id, [x, y]] of goals.entries()) {
    expect(Math.hypot(p.x[id] - x, p.y[id] - y), `belt ${id}`).toBeLessThan(0.001);
    p.remove(id);
  }
});

it('takes the field around the Domestic A island when both the start and finish are clear', () => {
  // Seed 7 at midday. The field chose a diagonal towards a cell under the
  // island. The physical clearance check stopped the walk there indefinitely.
  const t = airport(), grid = t.plan.grids[floor];
  const [x, y] = [-1246.25, -491.25], [gx, gy] = [-1253.75, -491.25];
  expect(t.plan.claimAisles.clear(x, y, gx, gy)).toBe(false);
  for (let k = 0; k < 12; k++) {
    const p = new People(1, t.plan.grids, (f, cell) => t.plan.heights[f][cell]);
    p.claimAisles = t.plan.claimAisles;
    p.obstacles = t.people.obstacles;
    const id = p.add(ROLE.passenger, floor, x, y, 1.3, 0, k * 17517, 4);
    const field = p.addGoalField(floor, [grid.cellAt(gx, gy)], gx, gy);
    p.setScript(id, [STEP.walk, field, STEP.point, p.addPoint(gx, gy), STEP.wait, 120]);
    for (let tick = 0; tick < 80; tick++) {
      p.step(tick / 2, 0.5, 0, 1);
      expect(p.claimAisles.clear(p.px[id], p.py[id], p.x[id], p.y[id])).toBe(true);
    }
    expect(Math.hypot(p.x[id] - gx, p.y[id] - gy)).toBeLessThan(0.001);
    p.remove(id);
  }
});

it('sends every wait and pickup approach to an accessible cell even if the nearest cell centre is under a belt', () => {
  const t = airport(), grid = t.plan.grids[floor];
  let shifted = 0;
  function check(cell: number, x: number, y: number) {
    if (cell !== grid.cellAt(x, y)) shifted++;
    if (cell < 0 || !t.plan.claimAisles.clear(grid.cx[cell], grid.cy[cell], x, y)) throw Error(`No way from cell ${cell} to ${x}, ${y}`);
  }
  for (const line of t['claimLines']) {
    expect(line.fronts.length).toBeGreaterThan(0);
    for (const s of line.fronts) check(s.waitCell, s.approach!.x, s.approach!.y);
    for (const w of line.readyWaits) check(w.cell, w.x, w.y);
  }
  expect(shifted).toBeGreaterThan(0);
});

it.each([30, 650])('keeps lone and accompanied arrivals clear of both curved ends at %i m, even during pickup', camera => {
  const { fittings, plan } = airport();
  const models = loadModelsFromDisk(['traveller-92f20c', 'neighborhood-child-8cc5ac', 'spinner-suitcase-1a55f1']);
  const p = new People(1, plan.grids, (f, cell) => plan.heights[f][cell]);
  p.claimAisles = plan.claimAisles;
  const layer = new PeopleLayer(8, models);
  layer.fittings = fittings;
  let least = Infinity, closestPickup = Infinity, greatestStep = 0;
  for (const [index, c] of fittings.carousels.entries()) {
    if (c.track) continue;
    for (const size of [1, 4]) {
      const [x, y] = claimPickupSpot(c, 0);
      const id = p.add(ROLE.passenger, floor, x, y, 1.3, 0, 0, size);
      const item = {id: 90, member: 0, side: 0, carousel: index, contactPhase: 0, reachAt: 0.45, contactAt: 1, liftedAt: 1.7};
      layer.claims = { passengerCases: (_, now) => now >= item.reachAt ? [item] : [] };
      let last: number[] = [];
      function present(now: number) {
        layer.update(p, 1, camera, c.x, c.y, now);
        const {count, pos} = layer.drawnPeople();
        if (count !== size) throw Error(`Missing companion at belt ${index}`);
        for (let i = 0; i < count; i++) {
          const d = -claimBeltIn(c, pos[i * 4], pos[i * 4 + 1]) - 0.6;
          if (!i && now >= item.reachAt) closestPickup = Math.min(closestPickup, d);
          else least = Math.min(least, d);
          if (last.length) greatestStep = Math.max(greatestStep, Math.hypot(pos[i * 4] - last[i * 2], pos[i * 4 + 1] - last[i * 2 + 1]));
        }
        last = Array.from({length: 2 * size}, (_, i) => pos[Math.floor(i / 2) * 4 + i % 2]);
      }
      // Traverse both semicircles at the pickup radius, then stand and collect a bag.
      const frames = 480;
      for (let k = -frames; k <= 0; k++) {
        p.px[id] = p.x[id]; p.py[id] = p.y[id];
        [p.x[id], p.y[id], p.facing[id]] = claimPickupSpot(c, k / frames);
        present(k / 20);
      }
      p.px[id] = p.x[id]; p.py[id] = p.y[id];
      for (let k = 1; k <= 180; k++) present(k / 60);
      p.remove(id);
    }
  }
  expect(least).toBeGreaterThan(0.87);
  expect(closestPickup).toBeGreaterThan(0.298);
  expect(closestPickup).toBeLessThan(0.47);
  expect(greatestStep).toBeLessThan(0.25);
});
