// The viaducts' columns stand where the renderer draws them, and nobody walks through one
// (src/shared/piers.ts, src/sim/behaviour/walking/piers.ts). Until 10 December only the renderer
// knew where they stood: over six hours from 08:30 on seed 7, looked at every ten seconds, people
// were in one at 660 looks, most on the arrivals curbs under the departures roads and on the
// departures curbs under the AirTrain, and some in Baggage Claim D, where its hall reaches out under
// a departures road whose columns stood in it.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { buildRail } from '../src/render/static/rail.ts';
import { heightRuns, laneSpec } from '../src/render/static/roads.ts';
import { piers } from '../src/render/static/structures.ts';
import { laneRibbonWidth } from '../src/render/textures.ts';
import { pavingOf } from '../src/shared/paving.ts';
import { pierless, roadOnDeck, viaductColumns, type PierColumn } from '../src/shared/piers.ts';
import { roadWidth } from '../src/shared/road-spec.ts';
import { PierClearance, type Walk, type WayPoint } from '../src/sim/behaviour/walking/piers.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import type { CurbWaypoint } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

/** How far a walker keeps from a column's face, metres. */
const PIER_CLEARANCE = CONFIG.walking.piers.clear;

/** How near a way's legs come to a column's face, sampled every 2 cm: the least, over every leg it is below the top of. */
function nearest(column: PierColumn, way: readonly WayPoint[]): number {
  const [ux, uy] = [Math.cos(column.heading), Math.sin(column.heading)];
  let least = Infinity;
  for (let i = 1; i < way.length; i += 1) {
    const [a, b] = [way[i - 1], way[i]];
    if (Math.min(a.height, b.height) >= column.top) continue;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.02));
    for (let k = 0; k <= n; k += 1) {
      const [x, y] = [a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n];
      const [du, dv] = [(x - column.x) * ux + (y - column.y) * uy, -(x - column.x) * uy + (y - column.y) * ux];
      // Outside the box, how far from it; inside, how deep in, as less than nothing.
      const [eu, ev] = [Math.abs(du) - column.halfAlong, Math.abs(dv) - column.halfAcross];
      least = Math.min(least, eu > 0 || ev > 0 ? Math.hypot(Math.max(eu, 0), Math.max(ev, 0)) : Math.max(eu, ev));
    }
  }
  return least;
}

describe('the viaducts\' columns', () => {
  const layout = loadLayoutFromDisk();
  const columns = viaductColumns(layout);

  it('turns between adjacent AirTrain supports and a live Arrivals lane, including the final walk to the car door', () => {
    // Real kerb in the morning pickup run. The corners are 0.604 and 0.620 m from the road.
    // A square turn put the pedestrian centre up to 9.5 cm into the lane. Include both
    // approaches and reverse the journeys to test the same clearance on the way in.
    const near = columns.filter(c => Math.hypot(c.x + 1110.4, c.y + 187.9) < 8);
    expect(near.filter(c => c.of === 'airtrain')).toHaveLength(2);
    const clearance = new PierClearance(near, CONFIG.walking.piers);
    const paving = pavingOf(layout.roads.edges);
    const walks: CurbWaypoint[][] = [
      [
        { x: -1108.9505, y: -187.4058, height: -0.047, action: 'loadBags', dwell: 7 },
        { x: -1110.303, y: -189.9484, height: -0.041, action: 'farewellDone', dwell: 2 },
      ], [
        { x: -1109.7697, y: -186.0106, height: 0.009 },
        { x: -1109.2263, y: -188.8569, height: -0.045, action: 'loadBags', dwell: 5 },
        { x: -1110.6332, y: -191.3916, height: -0.039, action: 'farewellDone', dwell: 2 },
      ],
    ];
    for (const way of walks) for (const path of [way, [...way].reverse()]) {
      const round = clearance.round(path, { clear: (x, y, h, margin = CONFIG.walking.piers.walkMargin) => paving.clear(x, y, h, margin) });
      expect(round.length).toBeGreaterThan(path.length);
      expect(round.filter(p => p.action)).toEqual(path.filter(p => p.action));
      for (const c of near) expect(nearest(c, round)).toBeGreaterThan(PIER_CLEARANCE - 0.001);
      for (let i = 1; i < round.length; i++) {
        const a = round[i - 1], b = round[i];
        const n = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) / 0.01);
        for (let j = 0; j <= n; ++j) {
          const mix = (u: number, v: number) => u + (v - u) * j / n;
          expect(paving.clear(mix(a.x, b.x), mix(a.y, b.y), mix(a.height, b.height), CONFIG.walking.piers.walkMargin / 2)).toBe(true);
        }
      }
    }
  });

  it('that walkers go round are the ones drawn: as many under the railways as the renderer stands, and the roads\' on the same decks, as wide', () => {
    const one = new MeshBuilder();
    piers(one, [0, 0, 12, 30, 0, 12], 3.1, [0.5, 0.5, 0.5], 24);
    let drawn = 0;
    buildRail(layout.rail, pierless(layout)).traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.name === 'rail-piers') drawn += mesh.geometry.getAttribute('position').count;
    });
    const rail = columns.filter((c) => c.of !== 'road').length;
    expect(rail).toBeGreaterThan(600);
    expect(drawn).toBe(rail * one.vertexCount);
    // The roads' columns stand under the decks roads.ts draws, as wide as it draws them.
    const differ = layout.roads.edges.filter((e) => roadOnDeck(e) !== heightRuns(e).some((run) => run.up) || Math.abs(roadWidth(e) - laneRibbonWidth(laneSpec(e))) > 1e-9);
    expect(differ.map((e) => e.name ?? e.cls)).toEqual([]);
    expect(columns.filter((c) => c.of === 'road').length).toBeGreaterThan(900);
  });

  it('stand on no floor anyone walks indoors: the terminals and all they map carry the decks over them, Baggage Claim D among them', () => {
    const plan = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true }).terminals!.plan;
    const standing: string[] = [];
    for (const c of columns) {
      const [ux, uy] = [Math.cos(c.heading), Math.sin(c.heading)];
      // Across the column every 10 cm, edges and all: any cell of a floor below its top is a floor through it.
      for (let a = -c.halfAlong; a <= c.halfAlong + 1e-9; a += c.halfAlong / Math.ceil(c.halfAlong / 0.1)) {
        for (let b = -c.halfAcross; b <= c.halfAcross + 1e-9; b += c.halfAcross / Math.ceil(c.halfAcross / 0.1)) {
          const [x, y] = [c.x + ux * a - uy * b, c.y + uy * a + ux * b];
          plan.grids.forEach((grid, floor) => {
            const cell = grid.cellAt(x, y);
            if (cell >= 0 && plan.heights[floor][cell] < c.top) standing.push(`${c.of} column at ${c.x.toFixed(1)}, ${c.y.toFixed(1)} through floor ${floor}`);
          });
        }
      }
    }
    expect([...new Set(standing)].slice(0, 6)).toEqual([]);
    // Where the departures road crosses Baggage Claim D's hall, beyond its terminal's walls.
    const claimD = layout.terminals.areas.find((a) => a.name === 'Baggage Claim D')!;
    const inClaimD = pierless({ roads: layout.roads, terminals: { ...layout.terminals, buildings: [], areas: [claimD] } });
    expect(columns.filter((c) => inClaimD(c.x, c.y))).toEqual([]);
  });
});

describe('a way round a column', () => {
  const column: PierColumn = { x: 0, y: 0, heading: 0.3, halfAlong: 0.9, halfAcross: 0.62, top: 18 };
  const clearance = new PierClearance([column], CONFIG.walking.piers);

  it('bends a way through a column round it, a body clear all the way, and keeps what the way\'s points carry', () => {
    const way: CurbWaypoint[] = [{ x: -12, y: 0.3, height: 0.2, dwell: 4, face: 1 }, { x: 12, y: -0.2, height: 0.2, action: 'farewellDone' }];
    const round = clearance.round(way);
    expect(nearest(column, way)).toBeLessThan(0);
    expect(nearest(column, round)).toBeGreaterThan(PIER_CLEARANCE - 0.001);
    expect(round[0]).toEqual(way[0]);
    expect(round.at(-1)).toEqual(way[1]);
    expect(round.slice(1, -1).every((p) => p.dwell === undefined && p.action === undefined && p.face === undefined && p.height === 0.2)).toBe(true);
    // The shortest way round, hugging the column: hardly longer than the straight one.
    const length = (w: readonly WayPoint[]): number => w.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - w[i].x, p.y - w[i].y), 0);
    expect(length(round) - length(way)).toBeLessThan(1.5);
  });

  it('goes round by the side on the walk, however much shorter the other, and by the other only when neither is', () => {
    const way: WayPoint[] = [{ x: -10, y: 0.5, height: 0 }, { x: 10, y: 0.5, height: 0 }];
    const below = clearance.round(way, { clear: (_x, y) => y < 0.5 });
    expect(below.slice(1, -1).every((p) => p.y < 0)).toBe(true);
    expect(clearance.round(way).slice(1, -1).every((p) => p.y > 0)).toBe(true);
    expect(nearest(column, clearance.round(way, { clear: () => false }))).toBeGreaterThan(PIER_CLEARANCE - 0.001);
  });

  it('does not go round across a wall where there is a way round that is not', () => {
    const way: WayPoint[] = [{ x: -10, y: 0.5, height: 0 }, { x: 10, y: 0.5, height: 0 }];
    // A wall along y = 1 from x = -8 to 8: the short way round, above, crosses it.
    const wall = (ax: number, ay: number, bx: number, by: number): boolean => (ay - 1) * (by - 1) < 0 && Math.abs(ax + ((1 - ay) / (by - ay)) * (bx - ax)) < 8;
    expect(clearance.round(way).slice(1, -1).some((p) => p.y > 1)).toBe(true);
    expect(clearance.round(way, { blocked: wall }).slice(1, -1).every((p) => p.y < 0)).toBe(true);
  });

  it('moves someone who would stand in a column out of it, to its nearest side on the walk, keeping why they stand there', () => {
    const way: CurbWaypoint[] = [{ x: -8, y: 3, height: 0 }, { x: 0.4, y: 0.1, height: 0, dwell: 30, face: 2 }];
    const round = clearance.round(way);
    const stand = round.at(-1)!;
    expect(stand.dwell).toBe(30);
    expect(stand.face).toBe(2);
    expect(nearest(column, [stand, stand])).toBeGreaterThan(PIER_CLEARANCE - 0.001);
    expect(Math.hypot(stand.x - 0.4, stand.y - 0.1)).toBeLessThan(1.6);
    expect(nearest(column, round)).toBeGreaterThan(PIER_CLEARANCE - 0.001);
    // On the walk: the side up the way is not, so it stands on another.
    const off = clearance.round(way, { clear: (x) => x < 0.2 || x > 3 });
    expect(off.at(-1)!.x).toBeLessThan(0.2);
  });

  it('leaves a way as it is that passes clear of a column, or over its top', () => {
    const clear: WayPoint[] = [{ x: -10, y: 2, height: 0 }, { x: 10, y: 2, height: 0 }];
    expect(clearance.round(clear)).toEqual(clear);
    const over: WayPoint[] = [{ x: -10, y: 0, height: 18.5 }, { x: 10, y: 0, height: 18.5 }];
    expect(clearance.round(over)).toEqual(over);
  });

  it('goes round a bent\'s two columns and a row of them, clear of every one', () => {
    const bent: PierColumn[] = [-7, 7].flatMap((v) => [0, 28].map((u) => ({ x: u, y: v, heading: 0, halfAlong: 0.9, halfAcross: 0.9, top: 7 })));
    const row = new PierClearance(bent, CONFIG.walking.piers);
    for (const way of [
      [{ x: -10, y: 7, height: 0 }, { x: 40, y: 7, height: 0 }],
      [{ x: 0, y: -12, height: 0 }, { x: 0, y: 12, height: 0 }],
      [{ x: -5, y: -9, height: 0 }, { x: 33, y: 9, height: 0 }],
    ]) {
      const round = row.round(way);
      for (const c of bent) expect(nearest(c, round)).toBeGreaterThan(PIER_CLEARANCE - 0.001);
    }
  });
});

describe('everyone on the curbs and the garages\' decks', () => {
  /** Half an hour from 07:30 on seed 7, with the roads, recording every way walked on a curb or a deck, and how many were bent round a column. */
  const run = once(() => {
    const layout = loadLayoutFromDisk();
    const sim = new Sim(layout, { seed: 7, startTime: 7.5 * 3600, roads: true, people: true });
    const t = sim.terminals!;
    const ways: { points: readonly CurbWaypoint[]; floor: number }[] = [];
    const follow = t.people.followCurb.bind(t.people);
    t.people.followCurb = (id, points, flow) => {
      ways.push({ points, floor: t.people.floor[id] });
      follow(id, points, flow);
    };
    let bent = 0;
    const round = t.piers.round.bind(t.piers) as <T extends WayPoint>(points: readonly T[], walk?: Walk) => T[];
    t.piers.round = <T extends WayPoint>(points: readonly T[], walk?: Walk): T[] => {
      const out = round(points, walk);
      if (out.length !== points.length || out.some((p, i) => p !== points[i])) bent += 1;
      return out;
    };
    sim.run(30 * 60);
    return { columns: viaductColumns(layout), ways, bent };
  });

  it('walks every way round the columns in it, a body clear of each', () => {
    const { columns, ways, bent } = run();
    // 920 ways on 10 December, 205 of them bent.
    expect(ways.length).toBeGreaterThan(600);
    expect(bent).toBeGreaterThan(120);
    const through: string[] = [];
    for (const { points } of ways) {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of points) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x), Math.max(y1, p.y)];
      for (const c of columns) {
        if (c.x < x0 - 3 || c.x > x1 + 3 || c.y < y0 - 3 || c.y > y1 + 3) continue;
        const d = nearest(c, points);
        if (d < PIER_CLEARANCE - 0.001) through.push(`${c.of} column at ${c.x.toFixed(1)}, ${c.y.toFixed(1)}: ${d.toFixed(2)} m from a way from ${points[0].x.toFixed(1)}, ${points[0].y.toFixed(1)}`);
      }
    }
    expect(through.slice(0, 6)).toEqual([]);
  });
});
