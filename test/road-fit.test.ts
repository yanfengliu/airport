// Where the lanes of one-way roads are put (road-fit.ts), on made-up merges, forks and lane drops
// small enough to work out by hand, and then on the map.
//
// In the small scenes the main road runs east along y = 0 and meets the others at x = 0, so a
// road's place across the others is the y of its line: its left is to the north.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { RoadEdge, Roads } from '../src/shared/layout.ts';
import { MEDIAN, fitRoads } from '../src/shared/road-fit.ts';
import { LANE_WIDTH, laneOffset, pavedSides, roadWidth } from '../src/shared/road-spec.ts';
import { loadLayout } from '../src/app/layout-loader.ts';
import { loadLayoutFromDisk, loadMappedLayoutFromDisk, repoRoot } from './helpers/layout.ts';
import { SCENES, fittedScene, slipIn } from './helpers/road-scenes.ts';
import { offLine, roadsOf, type Way } from './helpers/small-roads.ts';

const M = 'motorway' as const;
const L = 'motorway_link' as const;

/** The y of a road's line at its start, or at its end. */
const lineY = (e: RoadEdge, end: boolean): number => e.pts[end ? e.pts.length - 2 : 1];
/** The y of the middle of a lane of a road going east, at the road's start or its end; lanes are counted from the left. */
const laneY = (e: RoadEdge, lane: number, end: boolean): number => lineY(e, end) - laneOffset(e.cls, e.lanes, e.back, lane);
/** Half the width of a road's lanes. */
const half = (e: RoadEdge): number => ((e.lanes + e.back) * LANE_WIDTH[e.cls]) / 2;
/** The points of a line as x, y pairs. */
const points = (pts: readonly number[]): [number, number][] => Array.from({ length: pts.length / 3 }, (_, k) => [pts[k * 3], pts[k * 3 + 1]]);
/** The length of a line of x, y, z triples on the ground. */
const lengthOf = (pts: readonly number[]): number => points(pts).reduce((sum, p, k, all) => (k ? sum + Math.hypot(p[0] - all[k - 1][0], p[1] - all[k - 1][1]) : 0), 0);
/** The sharpest turn a line makes at any of its points, radians. */
function sharpest(pts: readonly number[]): number {
  const p = points(pts);
  let worst = 0;
  for (let k = 1; k + 1 < p.length; k += 1) {
    const turn = Math.atan2(p[k + 1][1] - p[k][1], p[k + 1][0] - p[k][0]) - Math.atan2(p[k][1] - p[k - 1][1], p[k][0] - p[k - 1][0]);
    worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))));
  }
  return worst;
}

/** The north and south edges of what is paved of a road going east, at its start or its end. */
function pavedAt(e: RoadEdge, end: boolean): [number, number] {
  const sides = pavedSides(e);
  const k = end ? e.pts.length / 3 - 1 : 0;
  const width = roadWidth(e) / 2;
  return [lineY(e, end) + (sides ? sides.lefts[k] : width), lineY(e, end) - (sides ? sides.rights[k] : width)];
}

/** The north and south edges of all that is paved coming into a node, and of all that leaves it. */
function pavedThrough(roads: Roads, node: number): { into: [number, number]; out: [number, number] } {
  const span = (edges: RoadEdge[], end: boolean): [number, number] => [Math.max(...edges.map((e) => pavedAt(e, end)[0])), Math.min(...edges.map((e) => pavedAt(e, end)[1]))];
  return { into: span(roads.edges.filter((e) => e.b === node), true), out: span(roads.edges.filter((e) => e.a === node), false) };
}

describe('a slip road joining a road', () => {
  it('runs onto the outer lane where the road after has no lane for it', () => {
    const { roads, mapped } = fittedScene(SCENES.taper.ways, SCENES.taper.speed);
    const [main, slip, after] = roads.edges;
    // The road itself has the same lanes all the way and is not moved: where it was given, and
    // the road after the very one that was given.
    expect(points(main.pts).every(([, y]) => y === 0)).toBe(true);
    expect(main.len).toBe(mapped.edges[0].len);
    expect(after).toBe(mapped.edges[2]);
    const beside = half(main) + half(slip);
    // At the node the slip road's lane lies on the road's outer lane, its outer edge on the edge of the lanes after.
    expect(Math.abs(laneY(slip, 0, true) - laneY(after, 1, false))).toBeLessThan(0.15);
    expect(lineY(slip, true) - half(slip)).toBeCloseTo(lineY(after, false) - half(after), 2);
    // As mapped its line came in to the middle of the road: its lane across both of the road's.
    expect(lineY(mapped.edges[1], true)).toBe(0);
    let last = Infinity;
    for (const [x, y] of points(slip.pts)) {
      // From 150 m back it is beside the road, no nearer than their lanes lie side by side, and where the map has it.
      if (x <= -150) {
        expect(-y, `at x ${x.toFixed(0)}`).toBeGreaterThanOrEqual(beside - 0.01);
        expect(offLine(x, y, slipIn(1)), `at x ${x.toFixed(0)}`).toBeLessThan(0.01);
      }
      // Never over more of the road than its own one lane, and coming in all the way.
      expect(-y, `at x ${x.toFixed(0)}`).toBeGreaterThanOrEqual(beside - LANE_WIDTH[L] - 0.01);
      expect(-y).toBeLessThanOrEqual(last + 1e-9);
      last = -y;
    }
    // And no sharper anywhere than the map's own line is at its sharpest.
    expect(sharpest(slip.pts)).toBeLessThan(sharpest(mapped.edges[1].pts) + 0.001);
  });

  it('lies beside the road where the road after has a lane for it, and the lanes that carry on run straight', () => {
    const { roads, mapped } = fittedScene(SCENES.gain.ways, SCENES.gain.speed);
    const [main, slip, after] = roads.edges;
    // As mapped, every lane of the road steps sideways by half a lane at the node.
    expect(Math.abs(laneY(mapped.edges[0], 0, true) - laneY(mapped.edges[2], 0, false))).toBeCloseTo(LANE_WIDTH[M] / 2, 6);
    expect(laneY(main, 0, true)).toBeCloseTo(laneY(after, 0, false), 6);
    expect(laneY(main, 1, true)).toBeCloseTo(laneY(after, 1, false), 6);
    // The slip road's lane is the new one: beside the road at the node, by exactly their lanes.
    expect(lineY(main, true) - lineY(slip, true)).toBeCloseTo(half(main) + half(slip), 2);
    expect(Math.abs(laneY(slip, 0, true) - laneY(after, 2, false))).toBeLessThan(0.15);
    // Which of the two pieces of the road is in the wrong place the map does not say: each is moved by half the step...
    expect(lineY(main, true)).toBeCloseTo(LANE_WIDTH[M] / 4, 6);
    expect(lineY(after, false)).toBeCloseTo(-LANE_WIDTH[M] / 4, 6);
    // ...and by less and less away from the node, until 150 m off they are where they were.
    for (const e of [main, after]) {
      let was = Infinity;
      for (const [x, y] of points(e.pts).sort((p, q) => Math.abs(p[0]) - Math.abs(q[0]))) {
        expect(Math.abs(y)).toBeLessThanOrEqual(was + 1e-9);
        was = Math.abs(y);
        if (Math.abs(x) >= 150) expect(y).toBe(0);
      }
      expect(sharpest(e.pts)).toBeLessThan(0.005);
    }
  });

  it('shares one lane where five lanes and two become six', () => {
    const { roads } = fittedScene(SCENES.weave.ways, SCENES.weave.speed);
    const [main, ramp, after] = roads.edges;
    for (let lane = 0; lane < 5; lane += 1) expect(laneY(main, lane, true)).toBeCloseTo(laneY(after, lane, false), 6);
    // The ramp's inner lane on the road's outer one, its outer lane the sixth.
    expect(Math.abs(laneY(ramp, 0, true) - laneY(after, 4, false))).toBeLessThan(0.35);
    expect(Math.abs(laneY(ramp, 1, true) - laneY(after, 5, false))).toBeLessThan(0.15);
    expect(Math.abs(laneY(ramp, 0, true) - laneY(main, 4, true))).toBeLessThan(0.35);
  });

  it('never shares more than one lane: with two too many, the outer one ends on the slip road', () => {
    const { roads, mapped } = fittedScene(SCENES.double.ways, SCENES.double.speed);
    const [main, ramp, after] = roads.edges;
    expect(points(main.pts).every(([, y]) => y === 0)).toBe(true);
    expect(main.len).toBe(mapped.edges[0].len);
    expect(after).toBe(mapped.edges[2]);
    // One lane of the ramp over the road's outer lane; shared over both, its inner lane would lie
    // on the road's middle lane, and whoever drove it would cross the outer lane to get there.
    expect(lineY(main, true) - lineY(ramp, true)).toBeCloseTo(half(main) + half(ramp) - LANE_WIDTH[L], 2);
    expect(Math.abs(laneY(ramp, 0, true) - laneY(after, 2, false))).toBeLessThan(0.15);
    // Its outer lane is outside the lanes of the road after, by all but the little a slip road's lane is the wider.
    expect(lineY(after, false) - half(after) - laneY(ramp, 1, true)).toBeGreaterThan(LANE_WIDTH[L] / 2 - 0.01);
  });
});

describe('a road parting, and a road losing a lane', () => {
  it('has the slip road spring from the lane that leads to it', () => {
    const { roads } = fittedScene(SCENES.fork.ways, SCENES.fork.speed);
    const [main, on, slip] = roads.edges;
    expect(laneY(main, 0, true)).toBeCloseTo(laneY(on, 0, false), 6);
    expect(laneY(main, 1, true)).toBeCloseTo(laneY(on, 1, false), 6);
    expect(Math.abs(laneY(main, 2, true) - laneY(slip, 0, false))).toBeLessThan(0.15);
    expect(lineY(on, false) - lineY(slip, false)).toBeCloseTo(half(on) + half(slip), 2);
  });

  it('has the middle lane of three lead both ways where two lanes leave', () => {
    const { roads } = fittedScene(SCENES.option.ways, SCENES.option.speed);
    const [main, on, slip] = roads.edges;
    expect(laneY(main, 0, true)).toBeCloseTo(laneY(on, 0, false), 6);
    expect(laneY(main, 1, true)).toBeCloseTo(laneY(on, 1, false), 6);
    expect(Math.abs(laneY(main, 1, true) - laneY(slip, 0, false))).toBeLessThan(0.35);
    expect(Math.abs(laneY(main, 2, true) - laneY(slip, 1, false))).toBeLessThan(0.15);
  });

  it('keeps the left edge straight where a lane ends with no slip road', () => {
    const { roads, mapped } = fittedScene(SCENES.drop.ways, SCENES.drop.speed);
    const [three, two] = roads.edges;
    expect(lineY(three, true) + half(three)).toBeCloseTo(lineY(two, false) + half(two), 6);
    expect(laneY(three, 0, true)).toBeCloseTo(laneY(two, 0, false), 6);
    expect(laneY(three, 1, true)).toBeCloseTo(laneY(two, 1, false), 6);
    // As mapped the two lines are one, and the left edge steps in by half a lane.
    expect(lineY(mapped.edges[0], true) + half(three) - (lineY(mapped.edges[1], false) + half(two))).toBeCloseTo(LANE_WIDTH[M] / 2, 6);
  });
});

describe('what is paved through a node', () => {
  it('has no step in either edge: a road wider than what it meets tapers to it', () => {
    for (const [name, made] of Object.entries(SCENES)) {
      const { roads } = fittedScene(made.ways, made.speed);
      roads.nodes.forEach((_, node) => {
        if (!roads.edges.some((e) => e.a === node) || !roads.edges.some((e) => e.b === node)) return;
        const { into, out } = pavedThrough(roads, node);
        expect(into[0], `${name}, node ${node}, left edge`).toBeCloseTo(out[0], 1);
        expect(into[1], `${name}, node ${node}, right edge`).toBeCloseTo(out[1], 1);
      });
    }
  });

  it('would step by a lane and more as the map draws it', () => {
    const steps: number[] = [];
    for (const made of Object.values(SCENES)) {
      const roads = roadsOf(made.ways, made.speed);
      roads.nodes.forEach((_, node) => {
        if (!roads.edges.some((e) => e.a === node) || !roads.edges.some((e) => e.b === node)) return;
        const { into, out } = pavedThrough(roads, node);
        steps.push(Math.max(Math.abs(into[0] - out[0]), Math.abs(into[1] - out[1])));
      });
    }
    expect(steps.filter((s) => s > 1).length).toBeGreaterThanOrEqual(7);
  });

  it('tapers over the last thirty metres, and to nothing where there is nothing to meet', () => {
    const { roads } = fittedScene(SCENES.drop.ways, SCENES.drop.speed);
    const three = roads.edges[0];
    expect(three.taper).toEqual([0, 0, 0, LANE_WIDTH[M]]);
    const sides = pavedSides(three)!;
    const full = roadWidth(three) / 2;
    points(three.pts).forEach(([x], k) => {
      expect(sides.lefts[k]).toBe(full);
      // A lane narrower at the node, all of that within 30 m of it.
      const share = Math.max(0, 1 + x / 30);
      expect(sides.rights[k]).toBeCloseTo(full - LANE_WIDTH[M] * share, 1);
    });
    expect(pavedSides(roads.edges[1])).toBeNull();
    // Drawn in from both sides by more than its width, it has no width left, and its edges meet.
    const gone = pavedSides({ pts: [0, 0, 0, 10, 0, 0], cls: L, lanes: 1, back: 0, taper: [0, 0, 6, 4] })!;
    expect(gone.lefts[1] + gone.rights[1]).toBeCloseTo(0, 9);
    expect(gone.lefts[0] + gone.rights[0]).toBeCloseTo(roadWidth({ cls: L, lanes: 1, back: 0 }), 9);
  });
});

describe('the line between two roads going the same way', () => {
  /** What lies along one side of a way of a scene, point by point: see `RoadEdge.joined`. */
  const flags = (name: keyof typeof SCENES, way: number, side: 'left' | 'right'): string => fittedScene(SCENES[name].ways, SCENES[name].speed).roads.edges[way].joined?.[side]?.join('') ?? '';

  it('is the greater road\'s to draw: solid where the other lies against it, dotted where the two run together', () => {
    // Joined by a slip road with a lane of its own: against the road all the way to the node.
    expect(flags('gain', 0, 'right')).toMatch(/^0+1+$/);
    // Joined onto its outer lane: beside it, then one with it.
    expect(flags('taper', 0, 'right')).toMatch(/^0+1+2+$/);
    expect(flags('double', 0, 'right')).toMatch(/^0+1+2+$/);
    expect(flags('weave', 0, 'right')).toMatch(/^0+1+2+$/);
    // Left by one: the same from the other end.
    expect(flags('fork', 1, 'right')).toMatch(/^1+0+$/);
    expect(flags('option', 1, 'right')).toMatch(/^2+1+0+$/);
    expect(flags('weave', 3, 'right')).toMatch(/^2+1+0+$/);
    // Two roads of one size: the one the other joins.
    expect(flags('zip', 0, 'right')).toMatch(/^0+1+2+$/);
  });

  it('is none of the lesser road\'s, wherever the greater one is beside it', () => {
    for (const name of ['gain', 'taper', 'double', 'weave', 'zip'] as const) expect(flags(name, 1, 'left'), name).toMatch(/^0+3+$/);
    expect(flags('fork', 2, 'left')).toMatch(/^3+0+$/);
    expect(flags('option', 2, 'left')).toMatch(/^3+0+$/);
    expect(flags('weave', 4, 'left')).toMatch(/^3+0+$/);
  });

  it('is on the side the other road is on, and nowhere else', () => {
    for (const name of Object.keys(SCENES) as (keyof typeof SCENES)[]) {
      const { roads } = fittedScene(SCENES[name].ways, SCENES[name].speed);
      roads.edges.forEach((e, way) => {
        // In every scene the slip road is on the right of the road it joins or leaves.
        if (e.cls === M || (name === 'zip' || name === 'swap' ? way === 0 || way === 3 : false)) expect(e.joined?.left, `${name} ${way}`).toBeUndefined();
        else expect(e.joined?.right, `${name} ${way}`).toBeUndefined();
        for (const side of [e.joined?.left, e.joined?.right]) if (side) expect(side.length).toBe(e.pts.length / 3);
      });
      // The road after a merge and the road before a fork have nothing beside them.
      const whole = name === 'weave' ? [2] : name === 'swap' ? [2] : name === 'fork' || name === 'option' || name === 'drop' ? [0] : [2];
      for (const way of whole) expect(roads.edges[way].joined, `${name} ${way}`).toBeUndefined();
    }
    // A slip road on the left of the road it joins has it the other way round.
    const { roads } = fittedScene([{ pts: [[-600, 0], [0, 0]], lanes: 2, back: 0, cls: M }, { pts: slipIn(-1), lanes: 1, back: 0, cls: L, speed: 22 }, { pts: [[0, 0], [600, 0]], lanes: 2, back: 0, cls: M }], 29);
    expect(roads.edges[0].joined?.left?.join('')).toMatch(/^0+1*2+$/);
    expect(roads.edges[0].joined?.right).toBeUndefined();
    expect(roads.edges[1].joined?.right?.join('')).toMatch(/^0+3+$/);
    expect(roads.edges[1].joined?.left).toBeUndefined();
  });

  it('is found for roads the map draws too near each other with no node between them', () => {
    const { roads } = fittedScene([{ pts: [[-300, 0], [300, 0]], lanes: 2, back: 0, cls: M }, { pts: [[-300, 3], [300, 3]], lanes: 1, back: 0, cls: L }], 29);
    const [road, link] = roads.edges;
    // Moved apart to where their lanes lie side by side: the lesser of the two gives way.
    expect(points(road.pts).every(([, y]) => y === 0)).toBe(true);
    expect(points(link.pts).every(([, y]) => Math.abs(y - (half(road) + half(link))) < 0.01)).toBe(true);
    // And the line between them is the greater one's.
    expect(road.joined?.left?.every((flag) => flag === 1)).toBe(true);
    expect(road.joined?.right).toBeUndefined();
    expect(link.joined?.right?.every((flag) => flag === 3)).toBe(true);
    expect(link.joined?.left).toBeUndefined();
    // Of two alike, the first in the list.
    const alike = fittedScene([{ pts: [[-300, 0], [300, 0]], lanes: 1, back: 0, cls: L }, { pts: [[-300, 3], [300, 3]], lanes: 1, back: 0, cls: L }], 29).roads.edges;
    expect(alike[0].joined?.left?.every((flag) => flag === 1)).toBe(true);
    expect(alike[1].joined?.right?.every((flag) => flag === 3)).toBe(true);
  });
});

describe('the two sides of a divided road', () => {
  it('are moved apart to leave a median between their lanes', () => {
    const { roads } = fittedScene([{ pts: [[-300, 2], [300, 2]], lanes: 2, back: 0, cls: M }, { pts: [[300, -2], [-300, -2]], lanes: 2, back: 0, cls: M }], 29);
    const [east, west] = roads.edges;
    for (const [, y] of points(east.pts)) expect(y).toBeCloseTo(half(east) + MEDIAN / 2, 2);
    for (const [, y] of points(west.pts)) expect(y).toBeCloseTo(-half(west) - MEDIAN / 2, 2);
    expect(east.joined).toBeUndefined();
  });
});

describe('what the fit leaves alone', () => {
  const road = (pts: number[][], more: Partial<Way> = {}): Way => ({ pts, lanes: 2, back: 0, cls: M, ...more });
  const untouched: [string, Way[]][] = [
    ['a road by itself', [road([[-300, 0], [0, 10], [300, 0]], { lanes: 3 })]],
    ['a road passing over another', [road([[-300, 0, 0], [300, 0, 0]]), road([[-300, 1, 8], [300, 1, 8]])]],
    ['roads that cross', [road([[-300, 0], [300, 0]]), road([[0, -300], [0.5, 300]])]],
    ['a two-way road beside a one-way one', [road([[-300, 0], [300, 0]]), road([[-300, 3], [300, 3]], { lanes: 1, back: 1, cls: 'tertiary' })]],
    ['a service road beside a one-way one', [road([[-300, 0], [300, 0]]), road([[-300, 3], [300, 3]], { lanes: 1, cls: 'service' })]],
  ];

  it.each(untouched)('%s', (_, ways) => {
    const mapped = roadsOf(ways, 29);
    const roads = fitRoads(mapped);
    roads.edges.forEach((e, i) => expect(e).toBe(mapped.edges[i]));
  });

  it('is every node, every height, and the line the map drew', () => {
    for (const [name, made] of Object.entries(SCENES)) {
      const { roads, mapped } = fittedScene(made.ways, made.speed);
      expect(roads.nodes, name).toBe(mapped.nodes);
      // Fitted once, they are fitted: a second go gives back the very same roads.
      expect(fitRoads(roads), name).toBe(roads);
      roads.edges.forEach((e, i) => {
        const was = mapped.edges[i];
        expect([e.a, e.b, e.cls, e.lanes, e.back, e.speed], name).toEqual([was.a, was.b, was.cls, was.lanes, was.back, was.speed]);
        expect(e.len, `${name}, way ${i}`).toBeCloseTo(lengthOf(e.pts), 6);
        if (e === was) {
          expect(e.mapped, `${name}, way ${i}`).toBeUndefined();
          return;
        }
        // The map's own line is kept beside the one its lanes are on, and the given roads are not written to.
        expect(e.mapped, `${name}, way ${i}`).toEqual({ pts: was.pts, len: was.len });
        expect(was.pts.length / 3, `${name}, way ${i}`).toBe(made.ways[i].pts.length);
        expect(was.mapped ?? was.joined ?? was.taper).toBeUndefined();
        // Moved sideways only: it starts and ends as far along as it did, on the ground it was on.
        for (const end of [0, e.pts.length - 3]) {
          const from = end ? was.pts.length - 3 : 0;
          expect(e.pts[end], `${name}, way ${i}`).toBeCloseTo(was.pts[from], 1);
          expect(e.pts[end + 2]).toBe(was.pts[from + 2]);
        }
        // With a point often enough to follow what it was moved off.
        const p = points(e.pts);
        for (let k = 1; k < p.length; k += 1) expect(Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1])).toBeLessThanOrEqual(15.01);
      });
    }
  });

  it('moves a road sideways with the heights it had along the way', () => {
    // A ramp that climbs 6 m to a road on a deck. What it is then brought up to beside that road is in road-heights.test.ts.
    const climb = slipIn(1).map(([x, y]) => [x, y, 6 + x / 100]);
    const mapped = roadsOf([{ pts: [[-600, 0, 6], [0, 0, 6]], lanes: 2, back: 0, cls: M }, { pts: climb, lanes: 1, back: 0, cls: L }, { pts: [[0, 0, 6], [600, 0, 6]], lanes: 3, back: 0, cls: M }], 29);
    const ramp = fitRoads(mapped, false).edges[1];
    expect(ramp.mapped).toBeDefined();
    expect(Math.abs(ramp.pts[ramp.pts.length - 2])).toBeGreaterThan(3);
    for (let k = 0; k < ramp.pts.length; k += 3) expect(ramp.pts[k + 2]).toBeCloseTo(6 + ramp.pts[k] / 100, 1);
    // Brought up or down, it is on the same line.
    const settled = fitRoads(mapped).edges[1];
    expect(points(settled.pts)).toEqual(points(ramp.pts));
    expect(settled.pts).not.toEqual(ramp.pts);
  });
});

describe('the map, fitted', () => {
  const mapped = loadMappedLayoutFromDisk().roads;
  const roads = loadLayoutFromDisk().roads;

  it('is what every reader of the layout is given, and leaves the generated roads as they were', () => {
    expect(roads.edges.length).toBe(mapped.edges.length);
    // Every node where it was: how high some of them now are is in road-heights.test.ts.
    expect(roads.nodes.map((node) => ({ ...node, z: 0 }))).toEqual(mapped.nodes.map((node) => ({ ...node, z: 0 })));
    expect(mapped.edges.some((e) => e.mapped || e.joined || e.taper)).toBe(false);
    expect(roads.edges.filter((e) => e.mapped).length).toBeGreaterThan(500);
  });

  it('is what the app is given when it fetches the layout', async () => {
    // The files as the app's own server would give them.
    const served: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      served.push(url);
      const text = readFileSync(join(repoRoot, 'public', url.replace(/^\/+/, '')), 'utf8');
      return { ok: true, status: 200, json: async () => JSON.parse(text) as unknown };
    });
    try {
      let steps = 0;
      const { layout, provenance } = await loadLayout(() => (steps += 1));
      expect(served.length).toBe(7);
      expect(steps).toBe(7);
      expect(provenance.source).toBeTruthy();
      expect(layout.roads.edges.filter((e) => e.mapped).length).toBe(roads.edges.filter((e) => e.mapped).length);
      expect(layout.roads).toEqual(roads);
      // And fitted, they are not fitted again by whoever is handed them.
      expect(fitRoads(layout.roads)).toBe(layout.roads);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('moves one-way roads only, sideways, and none of them far', () => {
    let moved = 0;
    let metres = 0;
    let furthest = 0;
    roads.edges.forEach((e, i) => {
      const was = mapped.edges[i];
      expect([e.a, e.b, e.cls, e.lanes, e.back], `edge ${i}`).toEqual([was.a, was.b, was.cls, was.lanes, was.back]);
      if (!e.mapped) {
        expect(e.pts, `edge ${i}`).toEqual(was.pts);
        return;
      }
      moved += 1;
      metres += e.len;
      expect(e.back, `edge ${i}`).toBe(0);
      expect(e.cls === 'service' || e.cls === 'airside' || e.tunnel === 1, `edge ${i}`).toBe(false);
      expect(e.mapped.pts, `edge ${i}`).toEqual(was.pts);
      const line = points(was.pts);
      let off = 0;
      for (const [x, y] of points(e.pts)) off = Math.max(off, offLine(x, y, line));
      // As long as its points make it; one only given its paint, where it was, may be as long as the map says.
      if (off > 0.01 || e.len !== was.len) expect(e.len, `edge ${i}`).toBeCloseTo(lengthOf(e.pts), 6);
      furthest = Math.max(furthest, off);
      // Its ends are beside its nodes, as far along as they were, and at their heights.
      for (const [end, node] of [[0, roads.nodes[e.a]], [e.pts.length - 3, roads.nodes[e.b]]] as const) expect(e.pts[end + 2], `edge ${i}`).toBeCloseTo(node.z, 6);
    });
    // A quarter of the map's roads, 76 km of them; the furthest any is moved is 12 m, half the
    // width of a freeway's lanes and a ramp's, where the map draws the ramp down the freeway's middle.
    expect(moved).toBeGreaterThan(600);
    expect(moved).toBeLessThan(760);
    expect(metres).toBeGreaterThan(70_000);
    expect(metres).toBeLessThan(82_000);
    expect(furthest).toBeGreaterThan(8);
    expect(furthest).toBeLessThan(16);
  });
});
