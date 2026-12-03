// Where the lanes of one-way roads are put (road-fit.ts), on made-up merges, forks and lane drops
// small enough to work out by hand, and then on the map.
//
// In the small scenes the main road runs east along y = 0 and meets the others at x = 0, so a
// road's place across the others is the y of its line: its left is to the north.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { onTheApron } from '../src/shared/apron-roads.ts';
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
/** The y of a line of x, y points at an x: the line runs on from west to east. */
function yAt(line: readonly (readonly number[])[], x: number): number {
  let k = 1;
  while (k < line.length - 1 && line[k][0] < x) k += 1;
  const [a, b] = [line[k - 1], line[k]];
  return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
}
/** The end of a ray of `length` metres from (0, 0), so many degrees left of east. */
const ray = (degrees: number, length: number): number[] => [Math.cos((degrees * Math.PI) / 180) * length, Math.sin((degrees * Math.PI) / 180) * length];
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

/**
 * How hard a line bends, as the sideways pull on something driven along it at `speed`, m/s²: at
 * each of its points at least `inside` metres from both its ends, the turn between the chord from
 * 15 m back along the line and the chord to 15 m on, times the speed squared, over the 15 m. The
 * same for a line however many points it is drawn with. The most, and where.
 */
function hardestBend(pts: readonly number[], speed: number, inside: number): { pull: number; x: number; y: number } {
  const p = points(pts);
  const along = [0];
  for (let k = 1; k < p.length; k += 1) along.push(along[k - 1] + Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]));
  const length = along[p.length - 1];
  const at = (s: number): [number, number] => {
    let k = 1;
    while (k < p.length - 1 && along[k] < s) k += 1;
    const t = along[k] > along[k - 1] ? (s - along[k - 1]) / (along[k] - along[k - 1]) : 0;
    return [p[k - 1][0] + (p[k][0] - p[k - 1][0]) * t, p[k - 1][1] + (p[k][1] - p[k - 1][1]) * t];
  };
  let worst = { pull: 0, x: 0, y: 0 };
  for (let k = 1; k + 1 < p.length; k += 1) {
    const reach = Math.min(15, along[k], length - along[k]);
    if (reach < 3 || Math.min(along[k], length - along[k]) < inside) continue;
    const [a, b] = [at(along[k] - reach), at(along[k] + reach)];
    const [ax, ay, bx, by] = [p[k][0] - a[0], p[k][1] - a[1], b[0] - p[k][0], b[1] - p[k][1]];
    const pull = (speed * speed * Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by))) / reach;
    if (pull > worst.pull) worst = { pull, x: p[k][0], y: p[k][1] };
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

  it.each([
    ['leaves', [{ pts: [[-300, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], ray(11, 300)], lanes: 2, back: 0, cls: M }, { pts: [[0, 0], ray(-30, 300)], lanes: 1, back: 0, cls: L }], 1, 2, false],
    ['joins', [{ pts: [ray(169, 300), [0, 0]], lanes: 2, back: 0, cls: M }, { pts: [ray(210, 300), [0, 0]], lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [300, 0]], lanes: 3, back: 0, cls: M }], 0, 1, true],
  ] as [string, Way[], number, number, boolean][])('has a slip road beside the road it %s at the node itself, however wide the angle the map draws between them there', (_, ways, mainAt, slipAt, atEnd) => {
    // Two lanes and one make three, or three part into two and one: the two lanes 11 degrees to
    // the left of the three, and the slip road 30 degrees to their right.
    const { roads, mapped } = fittedScene(ways, 22);
    const end = (e: RoadEdge, back = 0): [number, number] => points(e.pts)[atEnd ? e.pts.length / 3 - 1 - back : back];
    const [main, slip] = [roads.edges[mainAt], roads.edges[slipAt]];
    // As mapped the two lines are one point at the node: the slip road's lane down the middle of the road.
    expect(end(mapped.edges[slipAt])).toEqual(end(mapped.edges[mainAt]));
    // The way the main road runs at the node, and from its end there to the slip road's.
    const [from, to] = atEnd ? [end(main, 1), end(main)] : [end(main), end(main, 1)];
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
    const [dx, dy] = [end(slip)[0] - end(main)[0], end(slip)[1] - end(main)[1]];
    // Square to the road, on its right, as far off as their lanes lie side by side.
    expect(dx * uy - dy * ux).toBeCloseTo(half(main) + half(slip), 2);
    expect(Math.abs(dx * ux + dy * uy)).toBeLessThan(0.05);
  });

  it.each([
    ['leaves', [{ pts: [[-300, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [400, 0]], lanes: 2, back: 0, cls: M }, { pts: [[0, 0], [60, -12], [120, -40], [150, -40], [200, 20], [230, 56]], lanes: 1, back: 0, cls: L }], 1, 2],
    ['joins', [{ pts: [[-400, 0], [0, 0]], lanes: 2, back: 0, cls: M }, { pts: [[-230, 56], [-200, 20], [-150, -40], [-120, -40], [-60, -12], [0, 0]], lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [300, 0]], lanes: 3, back: 0, cls: M }], 0, 1],
  ] as [string, Way[], number, number][])('has a slip road beside the road it %s near the node only: where it turns across that road 180 m off, it is where the map has it', (_, ways, mainAt, slipAt) => {
    // The slip road loops round and crosses the road it belongs to at 50 degrees, with no node there: over it, or under.
    const { roads, mapped } = fittedScene(ways, 22);
    const slip = points(roads.edges[slipAt].pts);
    const was = points(mapped.edges[slipAt].pts);
    // At the node it is beside the road...
    expect(Math.abs(slip[slipAt === 2 ? 0 : slip.length - 1][1])).toBeGreaterThan(4);
    // ...and more than 40 m from it, on both sides of the road, on the map's own line.
    const far = slip.filter(([x]) => Math.abs(x) > 40);
    expect(far.length).toBe(19);
    for (const [x, y] of far) expect(offLine(x, y, was), `at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeLessThan(0.01);
    expect(far.filter(([, y]) => y > 5).length).toBeGreaterThan(3);
    expect(far.filter(([, y]) => y < -5).length).toBeGreaterThan(8);
    // Nor is the road moved where the slip road crosses it.
    const crossed = points(roads.edges[mainAt].pts).filter(([x]) => Math.abs(x) > 150);
    expect(crossed.length).toBeGreaterThan(10);
    for (const [x, y] of crossed) expect(y, `the road at ${x.toFixed(0)}`).toBe(0);
  });

  /** A line from (0, 0) that runs `first` metres so many degrees left of east, then turns by `turn` degrees after each `piece` metres, `pieces` times. */
  const bending = (degrees: number, first: number, turn: number, piece: number, pieces: number): number[][] => {
    const line = [[0, 0], ray(degrees, first)];
    for (let k = 1; k <= pieces; k += 1) {
      const [x, y] = ray(degrees + turn * k, piece);
      line.push([line[k][0] + x, line[k][1] + y]);
    }
    return line;
  };
  /** A line the other way about: joining at (0, 0) from the west what the line given leaves there to the east. */
  const coming = (line: number[][]): number[][] => line.map(([x, y]) => [-x, y]).reverse();
  // The map's line for a slip road that has drawn clear of the road in 50 m: out at 12 degrees to there, and on at 2.
  const outAndBack = [[0, 0], [50, -11], [400, -25]];
  // And for one that bears away from the node in a curve of 90 m: 12 degrees off the road at the node, and 8.9 more every 14 m.
  const curve = bending(-12, 20, -8.9, 14, 8);
  it.each([
    ['leaves a road of three lanes: out to where it has drawn clear, and back to run on beside the road', [{ pts: [[-300, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [400, 0]], lanes: 2, back: 0, cls: M }, { pts: outAndBack, lanes: 1, back: 0, cls: L }], 1, 2, false, 0.1, 0.1],
    ['joins a road of two lanes, drawn the same way about', [{ pts: [[-400, 0], [0, 0]], lanes: 2, back: 0, cls: M }, { pts: coming(outAndBack), lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [300, 0]], lanes: 3, back: 0, cls: M }], 0, 1, true, 0.1, 0.1],
    ['leaves a road of six lanes with two of its own, one of them a lane of the road', [{ pts: [[-300, 0], [0, 0]], lanes: 6, back: 0, cls: M }, { pts: [[0, 0], [400, 0]], lanes: 5, back: 0, cls: M }, { pts: outAndBack, lanes: 2, back: 0, cls: L }], 1, 2, false, 0.05, 0.05],
    ['leaves a road that bears 6 degrees the other way, in a curve of its own from the node', [{ pts: [[-300, 0], [0, 0]], lanes: 2, back: 0, cls: M }, { pts: [[0, 0], [400, 42]], lanes: 1, back: 0, cls: M }, { pts: curve, lanes: 1, back: 0, cls: L }], 1, 2, false, 0.23, 0.04],
    ['joins a road that comes in 6 degrees off, out of a curve of its own to the node', [{ pts: [[-400, 42], [0, 0]], lanes: 1, back: 0, cls: M }, { pts: coming(curve), lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [300, 0]], lanes: 2, back: 0, cls: M }], 0, 1, true, 0.23, 0.04],
  ] as [string, Way[], number, number, boolean, number, number][])('leads a slip road the map draws steeply out of the middle of the road as a lane is led, with no swerve: one that %s', (_, ways, mainAt, slipAt, atEnd, sharp, off) => {
    // Held beside the road until the map's line came out past it, and left on the map's line from
    // there, the first would run along the road for 25 m, turn out 9 degrees, and turn back 10
    // where the map's line does: the second, with a lane of the road's to run in, 7 degrees out
    // and 7 back; and the one that curves away would follow the other road for 10 m and turn
    // 17 degrees at once. The curve itself turns 8.9 degrees at each of its points, so that
    // one's line turns no less than that.
    const { roads, mapped } = fittedScene(ways, 29);
    const [main, slip] = [roads.edges[mainAt], roads.edges[slipAt]];
    const line = points(slip.pts);
    const was = points(mapped.edges[slipAt].pts);
    // Nowhere does it turn as much as that, and it leaves the node the way the road runs there: due east, or comes to it so.
    expect(sharpest(slip.pts)).toBeLessThan(sharp);
    const [a, b] = atEnd ? [line[line.length - 2], line[line.length - 1]] : [line[0], line[1]];
    expect(Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]))).toBeLessThan(off);
    // At the node it is beside the road, in the lanes it leads from or to...
    expect(line[atEnd ? line.length - 1 : 0][1]).toBeLessThan(-2.5);
    // ...from the first corner of the map's line it is where the map has it...
    const corner = was[atEnd ? was.length - 2 : 1];
    const past = line.filter(([x]) => Math.abs(x) >= Math.abs(corner[0]) - 0.01);
    expect(past.length).toBeGreaterThan(5);
    for (const [x, y] of past) expect(offLine(x, y, was), `at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeLessThan(0.01);
    // ...and between the two it is nowhere nearer the road than their lanes lie side by side, less the lane they share.
    const shared = Math.max(0, half(main) + half(slip) - half(roads.edges[atEnd ? 2 : 0]));
    const road = points(main.pts);
    for (const [x, y] of line) expect(offLine(x, y, road), `at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeGreaterThan(half(main) + half(slip) - 2 * shared - 0.01);
  });

  it('leads a slip road the map draws straight for 600 m to a place on its line no more than 200 m from the node', () => {
    // Out of the middle of the road at 7 degrees, with no corner to lead it to: the road holds it
    // for 38 m. Led to the first of its points 150 m out or more (`SPREAD`), which is 164 m out,
    // it turns a degree and a half at each of its points and is on the map's line 90 m out. Led
    // to the line's far end, the curve of least bending runs nearer the road than the map's line
    // does and is not taken, and the slip road turns its 7 degrees where the road lets go of it.
    const ways: Way[] = [{ pts: [[-300, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [400, 0]], lanes: 2, back: 0, cls: M }, { pts: [[0, 0], ray(-7, 600)], lanes: 1, back: 0, cls: L }];
    const { roads, mapped } = fittedScene(ways, 29);
    const line = points(roads.edges[2].pts);
    const was = points(mapped.edges[2].pts);
    expect(sharpest(roads.edges[2].pts)).toBeLessThan(0.04);
    // Led: 30 to 60 m out it is off the map's line still.
    const led = line.filter(([x, y]) => Math.hypot(x, y) > 25 && Math.hypot(x, y) < 65);
    expect(led.length).toBeGreaterThan(1);
    for (const [x, y] of led) expect(offLine(x, y, was), `at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeGreaterThan(0.3);
    // And from 200 m out it is where the map has it.
    const past = line.filter(([x, y]) => Math.hypot(x, y) > 205);
    expect(past.length).toBeGreaterThan(5);
    for (const [x, y] of past) expect(offLine(x, y, was), `at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeLessThan(0.01);
  });

  it('leaves a slip road the map draws at 3 degrees as it is: beside the road as far as the road holds it, and on the map\'s line from there', () => {
    // Out of the middle of the road to a corner 150 m out. Kept beside the road it is back on the
    // map's line 109 m out, having turned a degree and a half to get there: it leaves gently
    // already. Led to the corner as a steeper one is, it would be neither beside the road nor
    // where the map has it for all that way: up to 2 m further from the road, and 4 m off the line.
    const corner = ray(-3, 150);
    const ways: Way[] = [{ pts: [[-300, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [500, 0]], lanes: 2, back: 0, cls: M }, { pts: [[0, 0], corner, [corner[0] + ray(-1, 300)[0], corner[1] + ray(-1, 300)[1]]], lanes: 1, back: 0, cls: L }];
    const { roads, mapped } = fittedScene(ways, 29);
    const [, on, slip] = roads.edges;
    const road = points(on.pts);
    const was = points(mapped.edges[2].pts);
    const beside = half(on) + half(slip);
    let held = 0;
    let free = 0;
    // Past the node, where it is beside the three lanes it springs from.
    for (const [x, y] of points(slip.pts).slice(1)) {
      const against = Math.abs(offLine(x, y, road) - beside) < 0.01;
      expect(against || offLine(x, y, was) < 0.01, `at ${x.toFixed(0)}, ${y.toFixed(2)}`).toBe(true);
      if (against) held += 1;
      else free += 1;
    }
    expect(held).toBeGreaterThan(5);
    expect(free).toBeGreaterThan(20);
  });

  it('leads only the piece of a slip road that is at the node: the pieces further on keep the line the map draws', () => {
    // The road bears left from the node and the slip road follows it round on its right, in three
    // ways: 91 m to a node, 32 m more to where it widens to three lanes, and on. The further two
    // are straight on the map and stay so, moved over only for the lanes gained. Led as the piece
    // at the node is, each from its own start as if it left the road there and the road ran there
    // as it does before the node, the second would turn 16 degrees and the third 9, 13 m off its line.
    const ways: Way[] = [
      { pts: [[-300, 0], [0, 0]], lanes: 3, back: 0, cls: M },
      { pts: [[0, 0], [40, 6], [80, 22], [120, 48], [300, 180]], lanes: 2, back: 0, cls: M },
      { pts: [[0, 0], [50, -8], [90, -2]], lanes: 1, back: 0, cls: L },
      { pts: [[90, -2], [120, 10]], lanes: 1, back: 0, cls: L },
      { pts: [[120, 10], [300, 110]], lanes: 3, back: 0, cls: L },
    ];
    const { roads, mapped } = fittedScene(ways, 29);
    // The piece at the node is led: the map's line turns 18 degrees at its one corner, and it no more than 9 at any point.
    expect(sharpest(mapped.edges[2].pts)).toBeGreaterThan(0.3);
    expect(sharpest(roads.edges[2].pts)).toBeLessThan(0.15);
    for (const way of [3, 4]) {
      const line = points(roads.edges[way].pts);
      expect(line.length, `way ${way}`).toBeGreaterThan(3);
      expect(sharpest(roads.edges[way].pts), `way ${way}`).toBeLessThan(0.01);
      for (const [x, y] of line) expect(offLine(x, y, points(mapped.edges[way].pts)), `way ${way} at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeLessThan(LANE_WIDTH[L]);
    }
  });

  it('leaves a slip road where the map has it at a junction, where it leaves 50 degrees off the road that carries on', () => {
    // The same three roads at a node a street comes to as well: the legs of a junction, not a road parting.
    const mapped = roadsOf([{ pts: [[-300, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], ray(20, 300)], lanes: 2, back: 0, cls: M }, { pts: [[0, 0], ray(-30, 300)], lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [0, 200]] }], 22);
    const roads = fitRoads(mapped);
    roads.edges.forEach((e, i) => expect(e, `way ${i}`).toBe(mapped.edges[i]));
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

describe('which of two like roads carries on, where two of as many lanes and of one class part or join', () => {
  const P = 'primary' as const;
  /** The road before, or after: two lanes east along y = 0, to the node at (0, 0) or from it. */
  const third = (joining: boolean, name?: string, lanes = 2): Way => ({ pts: joining ? [[0, 0], [300, 0]] : [[-300, 0], [0, 0]], lanes, back: 0, cls: P, name });
  /** A road out of the node, or into it, heading so many degrees to the left of east. */
  const branch = (joining: boolean, degrees: number, name?: string, lanes = 2): Way => ({ pts: joining ? [ray(degrees + 180, 300), [0, 0]] : [[0, 0], ray(degrees, 300)], lanes, back: 0, cls: P, name });
  /** How far each of the two ends from the node, where the road before or after has its line. */
  const off = (roads: Roads, joining: boolean): [number, number] => [1, 2].map((i) => Math.hypot(...points(roads.edges[i].pts)[joining ? roads.edges[i].pts.length / 3 - 1 : 0])) as [number, number];
  const W = LANE_WIDTH[P];

  // Two lanes and two cannot both be the two lanes before, or after: the lanes of one carry on,
  // and the other is a lane's width to the side, its nearer lane on the outer lane of the first.
  it.each([
    ['parting: the one with the name of the road before, listed second and leaving it at the same angle', false, 'Arrivals', [12, undefined], [-12, 'Arrivals'], 1],
    ['parting: the one with the name, listed first', false, 'Arrivals', [12, 'Arrivals'], [-12, undefined], 0],
    ['parting: the one with the name, though it turns 15 degrees and the other runs straight on', false, 'Arrivals', [0, undefined], [-15, 'Arrivals'], 1],
    ['parting: the one with the name of the road before, where the other has a name of its own', false, 'Arrivals', [3, 'Departures'], [-15, 'Arrivals'], 1],
    ['joining: the one with the name of the road after, listed second', true, 'Arrivals', [12, undefined], [-12, 'Arrivals'], 1],
    ['joining: the one with the name, though it comes in at 15 degrees and the other straight', true, 'Arrivals', [0, undefined], [15, 'Arrivals'], 1],
    ['parting, neither named: the first in the data, though the other runs straighter', false, undefined, [20, undefined], [-3, undefined], 0],
    ['parting, neither named: the first in the data, which runs straighter', false, undefined, [-3, undefined], [20, undefined], 0],
    ['joining, neither named: the first in the data, though the other runs straighter', true, undefined, [20, undefined], [-3, undefined], 0],
    ['parting, both with the name of the road before: the first in the data', false, 'Arrivals', [20, 'Arrivals'], [-3, 'Arrivals'], 0],
    ['parting, with a name that is not the name of the road before: the first in the data', false, 'Arrivals', [3, undefined], [-20, 'Departures'], 0],
    ['parting, one named and the road before not: the first in the data', false, undefined, [3, undefined], [-20, 'Arrivals'], 0],
    ['joining, one named and the road after not: the first in the data', true, undefined, [3, undefined], [-20, 'Arrivals'], 0],
    ['parting from a road with no name, the first named and the second not: the first in the data, since no name is not a name they share', false, undefined, [3, 'Arrivals'], [-20, undefined], 0],
  ] as [string, boolean, string | undefined, [number, string?], [number, string?], number][])('%s', (_, joining, name, a, b, main) => {
    const { roads, mapped } = fittedScene([third(joining, name), branch(joining, ...a), branch(joining, ...b)], 16);
    const ends = off(roads, joining);
    // As mapped, both lines end at the node.
    expect(off(mapped, joining)).toEqual([0, 0]);
    expect(ends[main]).toBeLessThan(0.05);
    expect(ends[1 - main]).toBeCloseTo(W, 1);
    // The road before, or after, is where it was.
    expect(roads.edges[0]).toBe(mapped.edges[0]);
  });

  it.each([
    ['parting: one of them 45 degrees off the road before', false, [0, 'Arrivals'], [45, undefined]],
    ['joining: one of them 45 degrees off the road after', true, [0, 'Arrivals'], [45, undefined]],
    ['parting: the one with the name 45 degrees off the road before, and the other straight on', false, [45, 'Arrivals'], [0, undefined]],
    ['joining: the one with the name 45 degrees off the road after, and the other straight on', true, [45, 'Arrivals'], [0, undefined]],
  ] as [string, boolean, [number, string?], [number, string?]][])('is neither, and both are where the map has them, with one of them turning off: %s', (_, joining, a, b) => {
    // A road turned into or out of, not a slip road: nothing is beside anything at the node.
    const { roads, mapped } = fittedScene([third(joining, 'Arrivals'), branch(joining, ...a), branch(joining, ...b)], 16);
    roads.edges.forEach((e, i) => expect(e, `way ${i}`).toBe(mapped.edges[i]));
  });

  /**
   * A road into the node, or out of it, with a bend 80 m from the node: heading `near` degrees to
   * the left of east between the bend and the node, and `far` degrees for the 200 m beyond it.
   */
  const bent = (into: boolean, near: number, far: number, name?: string): Way => {
    const [bx, by] = ray(into ? near + 180 : near, 80);
    const [fx, fy] = ray(into ? far + 180 : far, 200);
    const pts = [[0, 0], [bx, by], [bx + fx, by + fy]];
    return { pts: into ? pts.reverse() : pts, lanes: 2, back: 0, cls: P, name };
  };

  // Whether two roads run on with a third is how the three run at the node where they meet. A
  // slip road the map brings round a bend is a slip road still, and so is one beside a road that
  // bends away further on.
  it.each([
    ['joining: a road that comes round a bend 80 m back, 60 degrees off the road there and 12 at the node', true, third(true, 'Arrivals'), bent(true, 12, 60)],
    ['parting: a road that leaves at 12 degrees and bends away to 60, 80 m on', false, third(false, 'Arrivals'), bent(false, 12, 60)],
    ['joining: the road after bends away by 60 degrees, 80 m on', true, bent(false, 0, 60, 'Arrivals'), branch(true, 12)],
    ['parting: the road before comes round a bend of 60 degrees, 80 m back', false, bent(true, 0, 60, 'Arrivals'), branch(false, 12)],
  ] as [string, boolean, Way, Way][])('is told by how the roads run at the node, not further off: %s', (_, joining, other, slip) => {
    const { roads, mapped } = fittedScene([other, branch(joining, 0, 'Arrivals'), slip], 16);
    expect(off(mapped, joining)).toEqual([0, 0]);
    const ends = off(roads, joining);
    // The road is where it was at the node, and the other a lane's width to its side.
    expect(ends[0]).toBeLessThan(0.05);
    expect(ends[1]).toBeCloseTo(W, 1);
  });

  it('is the wider of the two before anything else: three lanes carry on as the three, though the two have the name and run straight on', () => {
    // Three lanes part into three, 15 degrees to the left, and two straight on that keep the name.
    const { roads } = fittedScene([third(false, 'Arrivals', 3), branch(false, 15, undefined, 3), branch(false, 0, 'Arrivals', 2)], 16);
    const ends = off(roads, false);
    expect(ends[0]).toBeLessThan(0.05);
    // The two lanes are beside the three but for the one lane they share: a lane and a half over.
    expect(ends[1]).toBeCloseTo(1.5 * W, 1);
  });
});

describe('a road that parts round an island and comes together again', () => {
  const P = 'primary' as const;
  const W = LANE_WIDTH[P];
  /**
   * Two lanes east, and from (0, 0) to (60, 0) a bay of two lanes on their left, 10 m off: drawn
   * away from the road at 30 degrees and back to it at 45, steeper than a slip road is taken to
   * join at. The bay is given before the road it lies beside.
   */
  const island = (back: readonly number[][] = [[42, 10], [52, 8], [60, 0]]): Way[] => [
    { pts: [[-300, 0], [0, 0]], lanes: 2, back: 0, cls: P, name: 'Arrivals' },
    { pts: [[0, 0], [12, 7], [24, 10], ...back], lanes: 2, back: 0, cls: P },
    { pts: [[0, 0], [60, 0]], lanes: 2, back: 0, cls: P, name: 'Arrivals' },
    { pts: [[60, 0], [360, 0]], lanes: 2, back: 0, cls: P, name: 'Arrivals' },
  ];

  it('has the bay beside the road at both ends, a lane over, its nearer lane on the road\'s outer lane', () => {
    const on = fittedScene(island(), 16);
    const [before, bay, road, after] = on.roads.edges;
    // The road is where it was, all of it.
    for (const e of [before, road, after]) expect(points(e.pts).every(([, y]) => y === 0)).toBe(true);
    const line = points(bay.pts);
    const [first, last] = [line[0], line[line.length - 1]];
    expect(Math.abs(first[0])).toBeLessThan(0.05);
    expect(first[1]).toBeCloseTo(W, 1);
    expect(Math.abs(last[0] - 60)).toBeLessThan(0.05);
    expect(last[1]).toBeCloseTo(W, 1);
    // Between its ends it is where the map has it.
    const was = points(on.mapped.edges[1].pts);
    const between = line.filter(([x]) => x > 10 && x < 55);
    expect(between.length).toBeGreaterThan(3);
    for (const [x, y] of between) expect(offLine(x, y, was), `at x ${x.toFixed(0)}`).toBeLessThan(0.01);
    // The lanes lead as they lie: the road's two straight on at both nodes, its left lane into the
    // bay's right lane as well, and the bay's right lane back into the road's left one. The bay's
    // left lane begins at the one node and ends at the other.
    const [l0, l1, l2, l3] = [0, 1, 2, 3].map(on.link);
    const to = (from: number, into: number): [number, number, number] => {
      const c = on.net.connection(from, into)!;
      return [c.lo, c.hi, c.base];
    };
    expect(to(l0, l2)).toEqual([0, 1, 0]);
    expect(to(l0, l1)).toEqual([0, 0, 1]);
    expect(to(l2, l3)).toEqual([0, 1, 0]);
    expect(to(l1, l3)).toEqual([0, 1, -1]);
    expect(on.net.links[l1].runIn).toEqual([0, 1]);
  });

  it('is left where the map has it where a road parts both ways round the island, neither side running on from it', () => {
    // Three lanes to a node, two lanes away from it at 50 degrees to the left and two at 50 to
    // the right, and three lanes on from where they come together 100 m on: the two halves of a
    // ring, not a road and a bay beside it.
    const side = (way: number): number[][] => [[0, 0], [30, 36 * way], [70, 36 * way], [100, 0]];
    const { roads, mapped } = fittedScene(
      [
        { pts: [[-300, 0], [0, 0]], lanes: 3, back: 0, cls: P, name: 'Arrivals' },
        { pts: side(1), lanes: 2, back: 0, cls: P, name: 'Arrivals' },
        { pts: side(-1), lanes: 2, back: 0, cls: P },
        { pts: [[100, 0], [400, 0]], lanes: 3, back: 0, cls: P, name: 'Arrivals' },
      ],
      16,
    );
    roads.edges.forEach((e, i) => expect(e, `way ${i}`).toBe(mapped.edges[i]));
  });

  it('is left where the map has it at the far end, where the bay comes back square to the road: a junction, not a road joining', () => {
    const { roads, mapped } = fittedScene(island([[45, 10], [58, 9], [60, 0]]), 16);
    const line = points(roads.edges[1].pts);
    expect(line[line.length - 1]).toEqual([60, 0]);
    // Away from the road it is still its slip road.
    expect(line[0][1]).toBeCloseTo(W, 1);
    expect(points(mapped.edges[1].pts)[0]).toEqual([0, 0]);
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

describe('a road that is not beside another', () => {
  /** How much of a move sideways is left `t` of the way along the 150 m it is eased away over. */
  const left = (t: number): number => {
    const u = Math.min(1, Math.max(0, t));
    return 1 - u * u * (3 - 2 * u);
  };
  const road = (pts: number[][], lanes: number, cls: 'motorway' | 'motorway_link' = M): Way => ({ pts, lanes, back: 0, cls });

  it('is not moved off the line the other kept to before it turned away', () => {
    // Three lanes part into two that turn north 40 m on and a slip road that leaves to the right,
    // comes back across the line the two lanes were on, and goes off to the north-east.
    const slip = [[0, 0], [20, -7], [45, -7], [75, -1], [100, 20]];
    const { roads, mapped } = fittedScene([road([[-300, 0], [0, 0]], 3), road([[0, 0], [40, 0], [40, 100]], 2), road(slip, 1, L)], 22);
    const [, main, out] = roads.edges;
    // Beside the two lanes it leaves, it is kept off them: it springs from the edge of their lanes.
    expect(lineY(out, false)).toBeCloseTo(lineY(main, false) - half(main) - half(out), 2);
    expect(lineY(out, false)).toBeLessThan(-4);
    // Past where they turned away it is beside nothing, and is where the map drew it.
    const line = points(mapped.edges[2].pts);
    const beyond = points(out.pts).filter(([x]) => x > 30);
    expect(beyond.length).toBeGreaterThan(6);
    for (const [x, y] of beyond) expect(offLine(x, y, line), `at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeLessThan(0.01);
    for (const corner of slip.slice(2)) expect(beyond.some(([x, y]) => Math.hypot(x - corner[0], y - corner[1]) < 0.01), `${corner}`).toBe(true);
  });

  it('is not moved off a road it passes over, whatever height the map build gave it there', () => {
    // A ramp crosses a road at ten degrees with no node between them: one of them is over the other.
    const ramp = [[-200, -35.3], [200, 35.3]];
    const at = (pts: number[][], up: number): number[][] => pts.map(([x, y]) => [x, y, up]);
    const crossings: [string, (up: number) => Way[]][] = [
      ['a ramp over a road', (up) => [road([[-300, 0, 0], [300, 0, 0]], 2), road(at(ramp, up), 2, L)]],
      // Neither gives way to the other: each is left where it is, the first in the list and the second.
      ['a road over one like it', (up) => [road([[-300, 0, 0], [300, 0, 0]], 2), road(at(ramp, up), 2)]],
      // The road is in two pieces that meet 10 m past the crossing: the ramp is over the road, not over one piece of it.
      ['a ramp over a road in two pieces', (up) => [road([[-300, 0, 0], [10, 0, 0]], 2), road([[10, 0, 0], [300, 0, 0]], 2), road(at(ramp, up), 2, L)]],
      // Going the other way it is not clear of the road until it is a median further off.
      ['a ramp over a road that goes the other way', (up) => [road([[-300, 0, 0], [300, 0, 0]], 2), road(at([...ramp].reverse(), up), 2, L)]],
    ];
    for (const [name, ways] of crossings) {
      for (const up of [2, 5]) {
        const mapped = roadsOf(ways(up), 22);
        const roads = fitRoads(mapped);
        roads.edges.forEach((e, i) => expect(e, `${name}, ${up} m up, way ${i}`).toBe(mapped.edges[i]));
      }
    }
  });

  it('is moved off a road it has passed over from where it stops drawing away from it', () => {
    // The same ramp bends 30 m past the crossing to run on beside the road, nearer than their lanes lie.
    const { roads, mapped } = fittedScene([road([[-300, 0, 0], [300, 0, 0]], 2), road([[-200, -35.3, 2], [0, 0, 2], [30, 5.3, 2], [300, 5.3, 2]], 2, L)], 22);
    const [main, ramp] = roads.edges;
    expect(main).toBe(mapped.edges[0]);
    const line = points(mapped.edges[1].pts);
    const p = points(ramp.pts);
    // Across the road and as far as the bend it is where the map drew it, on both sides of the crossing.
    for (const [x, y] of p.filter(([x]) => x <= 30.01)) expect(offLine(x, y, line), `at ${x.toFixed(0)}`).toBeLessThan(0.01);
    expect(p.filter(([x, y]) => x <= 30.01 && Math.abs(y) < half(main) + half(ramp)).length).toBeGreaterThan(6);
    // From the next point on it is beside the road, as far off as their lanes lie side by side.
    const beside = p.filter(([x]) => x > 30.01);
    expect(beside.length).toBe(18);
    for (const [x, y] of beside) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(half(main) + half(ramp), 2);
  });

  it('is two roads, one over the other, where they are more than 4.5 m apart in height all along', () => {
    const mapped = roadsOf([road([[-300, 0, 0], [300, 0, 0]], 2), road([[-300, 1, 5], [300, 1, 5]], 2)], 29);
    const roads = fitRoads(mapped);
    roads.edges.forEach((e, i) => expect(e, `way ${i}`).toBe(mapped.edges[i]));
  });

  it('is moved off a road it comes down beside by more and more over 150 m before it is level with it', () => {
    // A ramp 4 m from the middle of a road and 12 m over it at its start comes down to it over 800 m.
    const { roads, mapped } = fittedScene([road([[-400, 0, 0], [400, 0, 0]], 2), road([[-400, -4, 12], [400, -4, 0]], 1, L)], 22);
    const [main, ramp] = roads.edges;
    for (const [x, y] of points(main.pts)) expect(y, `the road at ${x.toFixed(0)}`).toBe(0);
    expect(mapped.edges[1].pts.length).toBe(6);
    const wanting = half(main) + half(ramp) - 4;
    const p = points(ramp.pts);
    const height = (x: number): number => 12 - ((x + 400) * 12) / 800;
    // The first of its points within 4.5 m of the road's height, and every one after it: beside the road.
    const level = p.findIndex(([x]) => height(x) <= 4.5);
    expect(height(p[level - 1][0])).toBeGreaterThan(4.5);
    for (const [x, y] of p.slice(level)) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(-4 - wanting, 3);
    // Before it: by what is left of that, 150 m back to none.
    for (const [x, y] of p.slice(0, level)) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(-4 - wanting * left((p[level][0] - x) / 150), 3);
    expect(p.filter(([, y]) => y === -4).length).toBeGreaterThan(20);
    expect(p.filter(([, y]) => y < -4.01 && y > -3.99 - wanting).length).toBeGreaterThan(8);
    // And nowhere a corner: the map's line had none.
    expect(sharpest(ramp.pts)).toBeLessThan(0.01);
    expect(ramp.pts.filter((_, i) => i % 3 === 2)).toEqual(p.map(([x]) => expect.closeTo(height(x), 6)));
  });

  it('is moved off a road it climbs away from by less and less over 150 m past where it was last level with it', () => {
    // The same ramp the other way up: beside the road at its start, and 12 m over it 800 m on.
    const { roads } = fittedScene([road([[-400, 0, 0], [400, 0, 0]], 2), road([[-400, -4, 0], [400, -4, 12]], 1, L)], 22);
    const [main, ramp] = roads.edges;
    for (const [x, y] of points(main.pts)) expect(y, `the road at ${x.toFixed(0)}`).toBe(0);
    const wanting = half(main) + half(ramp) - 4;
    const p = points(ramp.pts);
    const height = (x: number): number => ((x + 400) * 12) / 800;
    // The last of its points within 4.5 m of the road's height, and every one before it: beside the road.
    const level = p.reduce((last, [x], k) => (height(x) <= 4.5 ? k : last), -1);
    expect(height(p[level + 1][0])).toBeGreaterThan(4.5);
    for (const [x, y] of p.slice(0, level + 1)) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(-4 - wanting, 3);
    // After it: by what is left of that, 150 m on to none.
    for (const [x, y] of p.slice(level + 1)) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(-4 - wanting * left((x - p[level][0]) / 150), 3);
    expect(p.filter(([, y]) => y === -4).length).toBeGreaterThan(20);
    expect(p.filter(([, y]) => y < -4.01 && y > -3.99 - wanting).length).toBeGreaterThan(8);
    expect(sharpest(ramp.pts)).toBeLessThan(0.01);
  });

  it('is never moved further off a road it comes down beside than their lanes lie side by side', () => {
    // A ramp half a metre clear of a road's lanes closes on the road over the 150 m before it is
    // level with it. Where the map has it nearer than their lanes lie it is beside them, level or
    // not, and nowhere is it led further off than that.
    const line = [[-400, -6.15, 12], [-50, -6.15, 6.75], [100, -4, 4.5], [400, -4, 0]];
    const { roads } = fittedScene([road([[-400, 0, 0], [400, 0, 0]], 2), road(line, 1, L)], 22);
    const [main, ramp] = roads.edges;
    for (const [x, y] of points(main.pts)) expect(y, `the road at ${x.toFixed(0)}`).toBe(0);
    const beside = half(main) + half(ramp);
    const p = points(ramp.pts);
    for (const [x, y] of p) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(Math.min(yAt(line, x), -beside), 3);
    // Eight of its points are nearer than that on the map and more than 4.5 m over the road.
    expect(p.filter(([x]) => yAt(line, x) > -beside + 0.05 && x < 99).length).toBe(8);
  });

  it.each([
    ['ends', [road([[-300, 2], [300, 2]], 2), road([[300, -2], [0, -2]], 2)]],
    ['begins', [road([[300, 2], [-300, 2]], 2), road([[0, -2], [300, -2]], 2)]],
  ] as [string, Way[]][])('is moved off the other side of a divided road less and less past where the map %s that side', (_, ways) => {
    // One side runs the whole 600 m. The other is drawn only east of x = 0, with a node of its own there that nothing else comes to.
    const { roads } = fittedScene(ways, 29);
    const [whole, part] = roads.edges;
    const apart = half(whole) + MEDIAN / 2;
    for (const [x, y] of points(part.pts)) expect(y, `the part at ${x.toFixed(0)}`).toBeCloseTo(-apart, 3);
    const p = points(whole.pts);
    expect(p.length).toBe(41);
    for (const [x, y] of p) expect(y, `the whole at ${x.toFixed(0)}`).toBeCloseTo(x >= 0 ? apart : 2 + (apart - 2) * left(-x / 150), 3);
    expect(p.filter(([x, y]) => x < 0 && y === 2).length).toBe(11);
    // A step of 3.1 m in one stretch would be a corner of 12 degrees and one back.
    expect(sharpest(whole.pts)).toBeLessThan(0.02);
  });

  it('is moved over for a lane the road beside it gains on its side, from 150 m before the lane begins', () => {
    // Two lanes become three at a node nothing else comes to, the new one on the right; a road runs along 6 m to the right.
    const made = (lanes: number): Roads => fittedScene([road([[-300, 0], [0, 0]], 2), road([[0, 0], [300, 0]], lanes), road([[-300, -6], [300, -6]], 1, L)], 22).roads;
    for (const [x, y] of points(made(2).edges[2].pts)) expect(y, `with no lane gained, at ${x.toFixed(0)}`).toBe(-6);
    const roads = made(3);
    const [before, after, beside] = roads.edges;
    // The left edge of the road's lanes runs straight through the node, and the right edge steps out by a lane.
    expect(lineY(before, true) + half(before)).toBeCloseTo(lineY(after, false) + half(after), 6);
    expect(lineY(before, true) - half(before) - (lineY(after, false) - half(after))).toBeCloseTo(LANE_WIDTH.motorway, 6);
    const p = points(beside.pts);
    // Moved off a line that is itself eased sideways, it is moved a hair along as well.
    const at = (x: number): number => p.find(([px]) => Math.abs(px - x) < 0.1)![1];
    // Off the three lanes by its own half width all the way along them, and where the lane begins.
    for (const [x, y] of p.filter(([px]) => px >= -0.1)) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(points(after.pts).find(([ax]) => Math.abs(ax - x) < 0.1)![1] - half(after) - half(beside), 2);
    const lane = LANE_WIDTH.motorway;
    expect(at(0)).toBeCloseTo(-lane / 4 - half(after) - half(beside), 2);
    expect(at(0)).toBeLessThan(-8);
    // Before it, by more and more: the lane is counted a little at first and wholly at the node, as
    // far out as the road's own line is eased a quarter of a lane the other way. Nothing 120 m back.
    const led = (x: number): number => Math.max(0, half(before) + half(beside) + (lane - lane / 4) * left(-x / 150) - 6);
    for (const [x, y] of p.filter(([px]) => px <= -120)) expect(y, `at ${x.toFixed(0)}`).toBe(-6);
    for (const x of [-105, -90, -75, -60, -45, -30, -15]) expect(at(x), `at ${x}`).toBeCloseTo(-6 - led(x), 2);
    expect(led(-105)).toBeGreaterThan(0.02);
    expect(led(-15)).toBeGreaterThan(2);
    for (let k = 1; k < p.length; k += 1) if (p[k][0] <= 0) expect(p[k][1], `at ${p[k][0].toFixed(0)}`).toBeLessThanOrEqual(p[k - 1][1] + 1e-9);
    expect(sharpest(beside.pts)).toBeLessThan(0.04);
  });

  it('is moved over as far after the node for a lane the road beside it has lost there', () => {
    // The same roads the other way about, three lanes becoming two: what the road beside them is given is the mirror of it.
    const beside = (before: number, after: number): [number, number][] => points(fittedScene([road([[-300, 0], [0, 0]], before), road([[0, 0], [300, 0]], after), road([[-300, -6], [300, -6]], 1, L)], 22).roads.edges[2].pts);
    const gained = beside(2, 3);
    const lost = beside(3, 2);
    expect(lost.length).toBe(gained.length);
    lost.forEach(([x, y], k) => {
      const [gx, gy] = gained[gained.length - 1 - k];
      expect(x, `point ${k}`).toBeCloseTo(-gx, 3);
      expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(gy, 3);
    });
    expect(lost.filter(([x, y]) => x > 1 && y < -6.2).length).toBeGreaterThan(6);
  });

  it('is moved over for the lane from where the piece of road before it begins, where that is nearer than 150 m', () => {
    // The two lanes are in two pieces, the second 60 m long: the lane is counted along that one, none of it at its start and all of it at the node.
    const { roads } = fittedScene([road([[-300, 0], [-60, 0]], 2), road([[-60, 0], [0, 0]], 2), road([[0, 0], [300, 0]], 3), road([[-300, -6], [300, -6]], 1, L)], 22);
    const [, before, after, beside] = roads.edges;
    const lane = LANE_WIDTH.motorway;
    const p = points(beside.pts);
    const at = (x: number): number => p.find(([px]) => Math.abs(px - x) < 0.1)![1];
    // The road's own line is eased a quarter of a lane the other way over 150 m, as it is in one piece.
    const led = (x: number): number => Math.max(0, half(before) + half(beside) + lane * left(-x / 60) - (lane / 4) * left(-x / 150) - 6);
    for (const [x, y] of p.filter(([px]) => px <= -45)) expect(y, `at ${x.toFixed(0)}`).toBe(-6);
    expect(led(-45)).toBe(0);
    for (const x of [-30, -15]) expect(Math.abs(at(x) + 6 + led(x)), `at ${x}`).toBeLessThan(0.01);
    expect(led(-30)).toBeGreaterThan(0.6);
    expect(at(0)).toBeCloseTo(-lane / 4 - half(after) - half(beside), 2);
  });

  it('is moved off a road in two pieces as off a road in one, where it is beside the end of the one and the start of the other', () => {
    const { roads } = fittedScene([road([[-300, 0], [0, 0]], 2), road([[0, 0], [300, 0]], 2), road([[-300, -5], [300, -5]], 1, L)], 22);
    const [first, second, beside] = roads.edges;
    for (const e of [first, second]) for (const [x, y] of points(e.pts)) expect(y, `the road at ${x.toFixed(0)}`).toBe(0);
    const p = points(beside.pts);
    expect(p.some(([x]) => x === 0)).toBe(true);
    for (const [x, y] of p) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(-half(first) - half(beside), 6);
  });

  it('is led off the road it is beside, and not off one it is over', () => {
    // Two roads on a deck 8 m up, 2 m nearer than their lanes lie. Under the first of them, 3 m to its other side, a wider road.
    const { roads, mapped } = fittedScene([road([[-300, 0, 8], [300, 0, 8]], 2), road([[-300, 3, 0], [300, 3, 0]], 3), road([[-300, -5.4, 8], [300, -5.4, 8]], 2)], 29);
    const [deck, under, other] = roads.edges;
    expect(under).toBe(mapped.edges[1]);
    // Each of the two on the deck gives way by half of what is wanting, and the one over the wide road by no more for that.
    const wanting = 2 * half(deck) - 5.4;
    for (const [x, y] of points(deck.pts)) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(wanting / 2, 6);
    for (const [x, y] of points(other.pts)) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(-5.4 - wanting / 2, 6);
  });

  it('is beside a road all the way round the outside of a corner in it', () => {
    // A road turns 22 degrees to its right at (0, 0). A slip road 4.5 m to its left turns with it, with a point in the
    // wedge between the road's two stretches: past the end of the one and before the start of the other.
    const corner = [[-200, 0], [0, 0], [200, -80]];
    const { roads } = fittedScene([road(corner, 2), road([[-200, 4.5], [1, 4.5], [200, -75.5]], 1, L)], 22);
    const [main, outer] = roads.edges;
    const p = points(outer.pts);
    expect(p.filter(([x, y]) => x > 0 && x * 200 - y * 80 < 0).length).toBe(1);
    for (const [x, y] of p) expect(offLine(x, y, corner), `at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeCloseTo(half(main) + half(outer), 2);
  });

  it('keeps to its side of a road it leaves at a junction, where the map draws its line across the road\'s a little way on', () => {
    // Three lanes come to a junction with a street. Two carry on, and a slip road leaves whose line
    // the map draws half a metre to the left of theirs for 30 m, and then across them to the right.
    const line = [[0, 0], [30, 0.5], [60, -1], [150, -10], [300, -40]];
    const { roads, mapped } = fittedScene([road([[-300, 0], [0, 0]], 3), road([[0, 0], [300, 0]], 2), road(line, 1, L), { pts: [[0, 0], [0, 200]] }], 22);
    const [before, on, slip] = roads.edges;
    expect(before).toBe(mapped.edges[0]);
    for (const [x, y] of points(on.pts)) expect(y, `the road at ${x.toFixed(0)}`).toBe(0);
    const beside = half(on) + half(slip);
    const p = points(slip.pts);
    // Beside the two lanes from the node on, on their right, wherever the map has it nearer than that; and where the map has it, beyond.
    for (const [x, y] of p) expect(y, `at ${x.toFixed(0)}`).toBeCloseTo(Math.min(-beside, yAt(line, x)), 2);
    expect(p[0][1]).toBeCloseTo(-beside, 6);
    expect(p.filter(([, y]) => Math.abs(y + beside) < 0.01).length).toBeGreaterThan(8);
  });

  it('keeps to its side of the road it joins, where the map draws its line across that road\'s a piece of road back', () => {
    // The road is in two pieces before the node. Along the further one, 130 m and more back, the
    // slip road's line wanders a metre across the road's and back again.
    const line = [[-600, -30], [-300, -3], [-200, 1], [-100, -0.5], [0, 0]];
    const { roads } = fittedScene([road([[-600, 0], [-100, 0]], 2), road([[-100, 0], [0, 0]], 2), road(line, 1, L), road([[0, 0], [300, 0]], 3)], 22);
    const [far, near, slip] = roads.edges;
    const main = [...points(far.pts), ...points(near.pts)];
    const beside = half(far) + half(slip);
    let against = 0;
    for (const [x, y] of points(slip.pts)) {
      // On the road's right, no nearer than their lanes lie side by side; and beside them from where the map first has it nearer.
      expect(yAt(main, x) - y, `at ${x.toFixed(0)}`).toBeGreaterThan(beside - 0.01);
      if (x < -329) continue;
      against += 1;
      expect(yAt(main, x) - y, `at ${x.toFixed(0)}`).toBeLessThan(beside + 0.01);
    }
    expect(against).toBeGreaterThan(20);
  });
});

describe('one-way roads that turn back on each other at a node', () => {
  const road = (pts: number[][], lanes: number, cls: 'motorway' | 'motorway_link' = M): Way => ({ pts, lanes, back: 0, cls });
  /** How much of what opens from the node is still shut `t` of the way along the 30 m it opens over. */
  const shut = (t: number): number => {
    const u = Math.min(1, Math.max(0, t));
    return 1 - u * u * (3 - 2 * u);
  };
  /** How far along a line each of its points is from its first. */
  const along = (line: readonly (readonly number[])[]): number[] => line.map((_, k) => line.slice(1, k + 1).reduce((sum, p, j) => sum + Math.hypot(p[0] - line[j][0], p[1] - line[j][1]), 0));

  it.each([
    ['each side one road', [road([[-300, -2], [0, 0]], 2), road([[0, 0], [-300, 2]], 2)]],
    ['one side cut in two 20 m from the node', [road([[-300, -2], [-20, -2 / 15]], 2), road([[-20, -2 / 15], [0, 0]], 2), road([[0, 0], [-300, 2]], 2)]],
    ['one road carrying on from the node', [road([[-300, -2], [0, 0]], 2), road([[0, 0], [-300, 2]], 2), { pts: [[0, 0], [300, 0]], lanes: 2, back: 2, cls: 'secondary' }]],
  ] as [string, Way[]][])('have their lanes side by side at the node where they are the two sides of one road, and the median opens over 30 m: %s', (_, ways) => {
    // A road comes east to a node and goes back west from it, the map's two lines 4 m apart 300 m out.
    const { roads } = fittedScene(ways, 22);
    const sides = roads.edges.filter((e) => e.back === 0);
    const pieces = sides.slice(0, -1).map((e) => points(e.pts));
    // Each side from the node outwards.
    const east = pieces.flat().reverse();
    const west = points(sides[sides.length - 1].pts);
    const lanes = 2 * half(sides[0]);
    for (const [side, other] of [[east, west], [west, east]]) {
      const from = along(side);
      // To within what a line with a point every 15 m sags from a curve: the two sides' points are not opposite each other.
      side.forEach(([x, y], k) => expect(Math.abs(offLine(x, y, other) - lanes - MEDIAN * (1 - shut(from[k] / 30))), `${from[k].toFixed(0)} m from the node`).toBeLessThan(0.12));
      // At the node half the road's lanes from it, as on the one road past it; 30 m out, a median between the two.
      expect(Math.hypot(side[0][0], side[0][1])).toBeCloseTo(lanes / 2, 2);
      expect(side.filter((_, k) => from[k] > 1 && from[k] < 29).length).toBeGreaterThanOrEqual(1);
    }
    // And a side cut in two has no step where it is cut.
    for (let k = 1; k < pieces.length; k += 1) {
      const [end, start] = [pieces[k - 1][pieces[k - 1].length - 1], pieces[k][0]];
      expect(Math.hypot(end[0] - start[0], end[1] - start[1])).toBeLessThan(0.02);
    }
  });

  it('open no wider between two such nodes than the nearer of the two lets them', () => {
    // The two sides of a road are apart for 40 m, with one road at each end of that.
    const { roads } = fittedScene([road([[-40, 0], [-20, -2], [0, 0]], 2), road([[0, 0], [-20, 2], [-40, 0]], 2), { pts: [[0, 0], [300, 0]], lanes: 2, back: 2, cls: 'secondary' }, { pts: [[-340, 0], [-40, 0]], lanes: 2, back: 2, cls: 'secondary' }], 22);
    const [east, west] = [points(roads.edges[0].pts), points(roads.edges[1].pts)];
    const lanes = 2 * half(roads.edges[0]);
    for (const [side, other] of [[east, west], [west, east]]) {
      const from = along(side);
      const length = from[from.length - 1];
      expect(side.length).toBe(5);
      side.forEach(([x, y], k) => expect(Math.abs(offLine(x, y, other) - lanes - MEDIAN * (1 - shut(Math.min(from[k], length - from[k]) / 30))), `${from[k].toFixed(0)} m along`).toBeLessThan(0.12));
      // At each end the lanes of the two are side by side; half way they are most of a median apart.
      for (const k of [0, 4]) expect(offLine(side[k][0], side[k][1], other), `point ${k}`).toBeCloseTo(lanes, 2);
      expect(offLine(side[2][0], side[2][1], other)).toBeGreaterThan(lanes + 2);
    }
  });

  it('are a median apart right up to a junction where they are the two sides of a street that a one-way road crosses', () => {
    // The one-way road runs east through the street's southbound side at (0, 0) and its northbound
    // side 8 m on; the street is 6 degrees off square to it, and its sides 8 m apart on the map.
    const street = (from: number[], to: number[]): Way => ({ pts: [from, to], lanes: 2, back: 0, cls: 'secondary' });
    const [north, south] = [ray(96, 300), ray(276, 300)];
    const ways = [street([-300, 0], [0, 0]), street([0, 0], [8, 0]), street([8, 0], [300, 0]), street(north, [0, 0]), street([0, 0], south), street([8 + south[0], south[1]], [8, 0]), street([8, 0], [8 + north[0], north[1]])];
    const { roads, mapped } = fittedScene(ways, 13);
    for (const way of [0, 1, 2]) expect(roads.edges[way], `way ${way}`).toBe(mapped.edges[way]);
    const down = [...points(roads.edges[3].pts), ...points(roads.edges[4].pts)];
    const up = [...points(roads.edges[5].pts), ...points(roads.edges[6].pts)];
    const need = 2 * half(roads.edges[3]) + MEDIAN;
    // The turn from the one-way road into the southbound side is sharper than a right angle, and
    // the piece between the two sides is 8 m long: the northbound side is no leg of that junction.
    // (At the map's edge, 300 m off, the two sides do not end level with each other.)
    for (const [side, other] of [[down, up], [up, down]]) {
      const near = side.filter(([, y]) => Math.abs(y) < 280);
      expect(near.length).toBeGreaterThan(38);
      for (const [x, y] of near) expect(offLine(x, y, other), `at ${x.toFixed(0)}, ${y.toFixed(0)}`).toBeCloseTo(need, 2);
    }
  });

  it('are the legs of a junction where one of them runs on through the node: not side by side at the node, and less so the nearer it', () => {
    // A road runs east through a node, and a ramp leaves the node back the way the road came, 11 degrees off it.
    const { roads, mapped } = fittedScene([road([[-300, 0], [0, 0]], 2), road([[0, 0], [300, 0]], 2), road([[0, 0], [-60, 12], [-300, 12]], 1, L)], 22);
    const [before, after, ramp] = roads.edges;
    expect(after).toBe(mapped.edges[1]);
    // Taken for the two sides of one road, the road's end and the ramp's start would each be half its lanes off the node.
    expect(points(before.pts)[before.pts.length / 3 - 1]).toEqual([0, 0]);
    expect(points(ramp.pts)[0]).toEqual([0, 0]);
    const need = half(before) + half(ramp) + MEDIAN;
    const lines = [points(before.pts).reverse(), points(ramp.pts)];
    lines.forEach((line, which) => {
      const was = points(mapped.edges[which * 2].pts);
      const from = along(line);
      let moved = 0;
      line.forEach(([x, y], k) => {
        // No nearer the other than the two may be that far from the node, and where the map has it unless it was nearer than that.
        const apart = offLine(x, y, lines[1 - which]);
        expect(apart, `${from[k].toFixed(0)} m from the node`).toBeGreaterThan(need * (1 - shut(from[k] / 30)) - 0.05);
        if (offLine(x, y, was) < 0.01) return;
        moved += 1;
        // The other is moved for where it is itself along the road, a little further out along the ramp than along the road.
        expect(apart, `${from[k].toFixed(0)} m from the node`).toBeLessThan(need * (1 - shut((from[k] + 1) / 30)) + 0.3);
      });
      expect(moved).toBeGreaterThanOrEqual(2);
    });
  });

  it('are not side by side at all where two leave a node opposite ways, or come to it head on', () => {
    const street: Way = { pts: [[0, -300], [0, 0]] };
    const junctions: [string, Way[]][] = [
      ['leaving', [road([[0, 0], [-300, 0]], 2), road([[0, 0], [300, 0]], 2), street]],
      ['arriving', [road([[-300, 0], [0, 0]], 2), road([[300, 0], [0, 0]], 2), street]],
    ];
    for (const [name, ways] of junctions) {
      const mapped = roadsOf(ways, 22);
      const roads = fitRoads(mapped);
      roads.edges.forEach((e, i) => expect(e, `${name}, way ${i}`).toBe(mapped.edges[i]));
    }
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
    // Nothing says which side of the other it belongs on.
    ['a road drawn on the very line of another going the same way', [road([[-300, 0], [300, 0]]), road([[-300, 0], [300, 0]], { lanes: 1, cls: L })]],
    ['a road drawn on the line of another going the same way for a part of its length', [road([[-300, 0], [300, 0]]), road([[-200, 0], [200, 0]], { lanes: 1, cls: L })]],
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
  // What the fit is given: the map's roads with the airside ones on the apron (apron-roads.test.ts).
  const mapped = onTheApron(loadMappedLayoutFromDisk().roads);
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

  it('puts no bend into a road that the map does not draw, but where a slip road comes alongside', () => {
    // More than 40 m from its ends a road is moved only off what lies beside it, and what lies
    // beside it comes and goes little by little: so the line bends as the map's does, and at one
    // place more, where it stops closing on the road it joins and runs on beside it. The hardest
    // of those is a slip road's 14 degrees, 5.1 m/s² at its 18 m/s. A road stepped sideways by a
    // lane's width between one point and the next, as the freeway was where the map ends its
    // other side, pulls 12 m/s² and more. At its ends a road is moved to where its lanes meet the
    // lanes of the roads there, and what bends is the corner the map draws at the node.
    let hardest = 0;
    let looked = 0;
    roads.edges.forEach((e, i) => {
      if (!e.mapped) return;
      const now = hardestBend(e.pts, e.speed, 40);
      if (!now.pull) return;
      looked += 1;
      const was = hardestBend(e.mapped.pts, e.speed, 0);
      if (now.pull > was.pull + 0.5) hardest = Math.max(hardest, now.pull);
      expect(now.pull, `edge ${i} (${e.cls}, ${e.speed.toFixed(0)} m/s) at ${now.x.toFixed(0)}, ${now.y.toFixed(0)}, where the map's line pulls ${was.pull.toFixed(1)} at most`).toBeLessThan(Math.max(5.5, was.pull + 0.5));
    });
    expect(looked).toBeGreaterThan(250);
    expect(hardest).toBeGreaterThan(4);
  });
});
