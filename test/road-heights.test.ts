// How high a road is where it lies beside the road it joins or leaves (road-fit.ts): on made-up
// ramps small enough to work out by hand, and then on the map.
//
// In the small scenes the main road runs east along y = 0 and meets the others at x = 0; a slip
// road is moved off it to the south only, so the point of the main road beside any of its points
// is the one at the same x.

import { describe, expect, it } from 'vitest';
import { onTheApron } from '../src/shared/apron-roads.ts';
import type { RoadEdge, Roads } from '../src/shared/layout.ts';
import { ONE_SURFACE, STEEPEST, fitRoads } from '../src/shared/road-fit.ts';
import { LANE_WIDTH } from '../src/shared/road-spec.ts';
import type { Pose } from '../src/sim/roads/pose.ts';
import { loadLayoutFromDisk, loadMappedLayoutFromDisk } from './helpers/layout.ts';
import { fittedScene, run, slipIn, slipOut } from './helpers/road-scenes.ts';
import { enter, offLine, roadsOf, type Way } from './helpers/small-roads.ts';

const M = 'motorway' as const;
const L = 'motorway_link' as const;

/** The points of a line, each with how far along the line it is. */
function stations(pts: readonly number[]): { x: number; y: number; z: number; s: number }[] {
  const out: { x: number; y: number; z: number; s: number }[] = [];
  for (let k = 0, s = 0; k < pts.length; k += 3) {
    if (k) s += Math.hypot(pts[k] - pts[k - 3], pts[k + 1] - pts[k - 2]);
    out.push({ x: pts[k], y: pts[k + 1], z: pts[k + 2], s });
  }
  return out;
}

/** The steepest a line is between any two of its points. */
function steepest(pts: readonly number[]): number {
  const p = stations(pts);
  let most = 0;
  for (let k = 1; k < p.length; k += 1) if (p[k].s - p[k - 1].s > 0.01) most = Math.max(most, Math.abs(p[k].z - p[k - 1].z) / (p[k].s - p[k - 1].s));
  return most;
}

/** A road of two lanes at the height `high(x)`, a slip road in from its right at the height `ramp(x)`, and the road after with `after` lanes. */
function joining(high: (x: number) => number, ramp: (x: number) => number, after: number, more: Partial<Way> = {}): Way[] {
  return [
    { pts: [[-600, 0, high(-600)], [0, 0, high(0)]], lanes: 2, back: 0, cls: M },
    { pts: slipIn(1).map(([x, y]) => [x, y, ramp(x)]), lanes: 1, back: 0, cls: L, ...more },
    { pts: [[0, 0, high(0)], [600, 0, high(600)]], lanes: after, back: 0, cls: M },
  ];
}

const flat = (): number => 0;

describe('a slip road that comes down to the road it joins', () => {
  // Six metres up at its start and down at one in a hundred, as the map has a ramp off a bridge:
  // still a metre and a half up where its lanes first lie beside the road's.
  const made = fittedScene(joining(flat, (x) => -x / 100, 3), 29);
  const level = fittedScene(joining(flat, flat, 3), 29);
  const slip = made.roads.edges[1];
  const p = stations(slip.pts);
  const first = slip.joined!.left!.indexOf(3);

  it('is on the road wherever its lanes lie beside the road’s', () => {
    // It lies beside it just where it would if the two were level, and is painted so.
    expect(slip.joined).toEqual(level.roads.edges[1].joined);
    expect(made.roads.edges[0].joined).toEqual(level.roads.edges[0].joined);
    expect(first).toBeGreaterThan(0);
    // As mapped, it was well above the road there.
    expect(-p[first].x / 100).toBeGreaterThan(1);
    for (let k = first; k < p.length; k += 1) expect(p[k].z, `point ${k}`).toBeCloseTo(0, 9);
  });

  it('comes down to it sooner, and no steeper than a ramp is made', () => {
    // From where the map has it at its start, down all the way.
    expect(p[0].z).toBe(6);
    for (let k = 1; k < p.length; k += 1) expect(p[k].z, `point ${k}`).toBeLessThanOrEqual(p[k - 1].z + 1e-9);
    expect(steepest(slip.pts)).toBeLessThan(STEEPEST);
    // What it has to make up is made up over the 150 m before, and before that it is as the map has it.
    for (let k = 0; k < first; k += 1) {
      const mapped = -p[k].x / 100;
      if (p[first].s - p[k].s >= 150) expect(p[k].z, `point ${k}`).toBeCloseTo(mapped, 9);
      else expect(p[k].z, `point ${k}`).toBeLessThan(mapped);
    }
    // The steepest of it is the map's one in a hundred and half as much again of the metre and more it makes up in 150 m.
    expect(steepest(slip.pts)).toBeCloseTo(0.01 + (1.5 * -p[first].x) / 100 / 150, 2);
  });

  it('leaves the road it joins as it was, and every node', () => {
    for (const way of [0, 2]) for (const q of stations(made.roads.edges[way].pts)) expect(q.z).toBe(0);
    expect(made.roads.nodes).toBe(made.mapped.nodes);
    // The line the map drew is kept, with the heights the map gave it.
    expect(slip.mapped!.pts).toBe(made.mapped.edges[1].pts);
  });

  it('carries a vehicle down onto the road, and no lower', () => {
    const car = enter(made, 'car', [1, 2]);
    const pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
    let before = Infinity;
    let onTheRoad = 0;
    run(made, 60, () => {
      if (!made.traffic.vehicles.includes(car)) return;
      made.poser.pose(car, 1, pose);
      // To the millimetre: where it is drawn is eased a little round the foot of the ramp.
      expect(pose.z).toBeLessThanOrEqual(before + 0.002);
      expect(pose.z).toBeGreaterThan(-0.002);
      before = pose.z;
      if (pose.x > p[first].x && pose.z < 0.002) onTheRoad += 1;
    });
    expect(onTheRoad).toBeGreaterThan(10);
  });
});

describe('a slip road too steep to come down any sooner', () => {
  // Level at five and a half metres until 100 m from the node, then down at the steepest a ramp is made.
  // The road after has the two lanes of the road before, so that neither is moved and the slip road is moved only square to them.
  const ramp = (x: number): number => (x < -100 ? 5.5 : -x * 0.055);
  const made = fittedScene(joining(flat, ramp, 2), 29);
  const slip = made.roads.edges[1];

  it('is left at the heights the map gives it', () => {
    // Moved off the road's lanes, and in every other way what it is with no height brought to another's.
    expect(slip.mapped).toBeDefined();
    expect(slip).toEqual(fitRoads(made.mapped, false).edges[1]);
    expect(made.roads.nodes).toBe(made.mapped.nodes);
    // Down from as high at two in a hundred, it is on the road wherever its lanes lie beside the road's.
    const easier = fittedScene(joining(flat, (x) => (x < -275 ? 5.5 : -x * 0.02), 2), 29).roads.edges[1];
    expect(easier.joined).toEqual(fittedScene(joining(flat, flat, 2), 29).roads.edges[1].joined);
    expect(easier.joined!.left!.filter((f) => f === 3).length).toBeGreaterThan(5);
    expect(steepest(easier.pts)).toBeLessThanOrEqual(STEEPEST);
  });

  it('is not painted as one with the road while it is above it', () => {
    const p = stations(slip.pts);
    const left = slip.joined?.left ?? p.map(() => 0);
    p.forEach((q, k) => expect(left[k], `point ${k}`).toBe(q.z <= ONE_SURFACE ? 3 : 0));
    // Only its very end is down: 15 m back it is most of a metre up.
    expect(left.filter((f) => f === 3).length).toBe(1);
    const right = made.roads.edges[0].joined?.right ?? [];
    expect(right.slice(0, -1).every((f) => f === 0)).toBe(true);
    // Beside it all the same: the two are as far apart as their lanes lie side by side, at two heights.
    const beside = p.filter((q) => q.z > ONE_SURFACE && Math.abs(q.y) < LANE_WIDTH[M] + LANE_WIDTH[L] / 2 + 0.5);
    expect(beside.length).toBeGreaterThan(5);
  });
});

describe('a slip road that can come down sooner only part of the way', () => {
  // Level at six metres until 200 m from the node, then down at three in a hundred: two metres and
  // more above the road where its lanes first lie beside the road's.
  const ramp = (x: number): number => (x < -200 ? 6 : -x * 0.03);
  const made = fittedScene(joining(flat, ramp, 2), 29);
  const slip = made.roads.edges[1];
  const p = stations(slip.pts);
  const left = slip.joined!.left!;
  const beside = fittedScene(joining(flat, flat, 2), 29).roads.edges[1].joined!.left!;
  const first = left.indexOf(3);

  it('is on the road as far back from the node as a ramp can be made to bring it', () => {
    // On it from some way back to the node, and beside it for longer than that.
    expect(left.slice(first).every((f) => f === 3)).toBe(true);
    expect(first).toBeGreaterThan(beside.indexOf(3) + 1);
    expect(first).toBeLessThan(left.length - 3);
    // What it makes up is eased over 150 m, half as steep again in the middle of that as on the whole, on top of
    // the ramp's own three in a hundred: 0.03 + 1.5 D / 150 is no more than 0.055 while D is no more than 2.5 m,
    // which is how high the ramp is 83 m from the node.
    expect(-p[first].x).toBeLessThan(83.3);
    expect(-p[first - 1].x).toBeGreaterThan(83.4);
    expect(steepest(slip.pts)).toBeLessThanOrEqual(STEEPEST);
    expect(steepest(slip.pts)).toBeCloseTo(0.03 + (1.5 * ramp(p[first].x)) / 150, 3);
  });

  it('is above the road before that, lower than the map has it, and painted as a road of its own', () => {
    p.forEach((q, k) => {
      if (k >= first) expect(q.z, `point ${k}`).toBeCloseTo(0, 9);
      else if (p[first].s - q.s < 150) expect(q.z, `point ${k}`).toBeLessThan(ramp(q.x));
      else expect(q.z, `point ${k}`).toBeCloseTo(ramp(q.x), 9);
      if (k < first) expect(left[k], `point ${k}`).toBe(0);
      // Where its lanes lie beside the road's and it is not yet down, it is well above it.
      if (k < first && beside[k] === 3) expect(q.z, `point ${k}`).toBeGreaterThan(ONE_SURFACE);
    });
  });
});

describe('what is not brought to another road’s height', () => {
  it('a bridge, which is left as the map has it', () => {
    const made = fittedScene(joining(flat, (x) => -x / 100, 2, { bridge: true }), 29);
    // Moved off the road's lanes all the same, and a metre and more above them where it lies beside them.
    expect(made.roads.edges[1].mapped).toBeDefined();
    expect(made.roads.edges[1]).toEqual(fitRoads(made.mapped, false).edges[1]);
    expect(stations(made.roads.edges[1].pts).filter((q) => q.z > ONE_SURFACE && Math.abs(q.y) < LANE_WIDTH[M] + LANE_WIDTH[L] / 2 + 0.5).length).toBeGreaterThan(5);
    // Painted as one with the road only at its foot: the node, and 14 m before it, a hand's breadth up.
    const painted = stations(made.roads.edges[1].pts).filter((_, k) => made.roads.edges[1].joined!.left![k] === 3);
    expect(painted.length).toBe(2);
    expect(painted.every((q) => q.z <= ONE_SURFACE)).toBe(true);
    // And the same ramp, not a bridge, is brought down.
    const down = fittedScene(joining(flat, (x) => -x / 100, 2), 29).roads.edges[1];
    expect(stations(down.pts).some((q) => q.x < -20 && q.z === 0)).toBe(true);
  });

  it('a road that only runs beside another, at whatever height', () => {
    // Two roads with no node between them, the lesser 5 m to the south where its lanes would lie in the other's.
    const pair = (z: number): Roads => fitRoads(roadsOf([{ pts: [[-300, 0], [300, 0]], lanes: 2, back: 0, cls: M }, { pts: [[-300, -5, z], [300, -5, z]], lanes: 1, back: 0, cls: L }], 29));
    // Level, they are one surface, with a line between them.
    const one = pair(0);
    expect(one.edges[0].joined!.right!.every((f) => f === 1)).toBe(true);
    expect(one.edges[1].joined!.left!.every((f) => f === 3)).toBe(true);
    // A hand's breadth apart in height, still.
    expect(pair(0.1).edges[1].joined!.left!.every((f) => f === 3)).toBe(true);
    // Half a metre apart they are two roads side by side, each as high as it was, and each with its own edge.
    const two = pair(0.5);
    expect(two.edges[0].joined).toBeUndefined();
    expect(two.edges[1].joined).toBeUndefined();
    for (const q of stations(two.edges[1].pts)) expect(q.z).toBe(0.5);
    // Moved off the other's lanes all the same.
    expect(two.edges[1].pts[1]).toBeCloseTo(-(LANE_WIDTH[M] + LANE_WIDTH[L] / 2), 6);
  });
});

describe('a slip road that leaves a road and climbs', () => {
  // Up at one in a hundred from the node, to six metres.
  const ways: Way[] = [
    { pts: [[-600, 0], [0, 0]], lanes: 3, back: 0, cls: M },
    { pts: [[0, 0], [600, 0]], lanes: 2, back: 0, cls: M },
    { pts: slipOut(0, 1).map(([x, y]) => [x, y, x / 100]), lanes: 1, back: 0, cls: L },
  ];
  const made = fittedScene(ways, 29);
  const level = fittedScene(ways.map((w) => ({ ...w, pts: w.pts.map(([x, y]) => [x, y]) })), 29);
  const slip = made.roads.edges[2];
  const p = stations(slip.pts);

  it('stays on the road while its lanes lie beside the road’s, then climbs to where the map has it', () => {
    expect(slip.joined).toEqual(level.roads.edges[2].joined);
    const left = slip.joined!.left!;
    const last = left.lastIndexOf(3);
    expect(last).toBeGreaterThan(3);
    for (let k = 0; k <= last; k += 1) expect(p[k].z, `point ${k}`).toBeCloseTo(0, 9);
    for (let k = last + 1; k < p.length; k += 1) {
      expect(p[k].z, `point ${k}`).toBeGreaterThanOrEqual(p[k - 1].z - 1e-9);
      if (p[k].s - p[last].s >= 150) expect(p[k].z, `point ${k}`).toBeCloseTo(p[k].x / 100, 9);
    }
    expect(p[p.length - 1].z).toBe(6);
    expect(steepest(slip.pts)).toBeLessThan(STEEPEST);
  });
});

describe('a road that leaves a road and comes back to it', () => {
  /**
   * Out to the right of a road going east and back to it 1200 m on, or 400 m on if given five
   * heights: as high at each of its points as `heights` says, the road itself on the ground.
   */
  const loop = (heights: readonly number[]): Way[] => {
    const long = heights.length > 5;
    const length = long ? 1200 : 400;
    const line = long ? [[0, 0], [100, -4], [200, -14], [300, -30], [450, -60], [600, -90], [750, -60], [900, -30], [1000, -14], [1100, -4], [1200, 0]] : [[0, 0], [100, -4], [200, -14], [300, -4], [400, 0]];
    return [
      { pts: [[-600, 0], [0, 0]], lanes: 3, back: 0, cls: M },
      { pts: [[0, 0], [length, 0]], lanes: 2, back: 0, cls: M },
      { pts: line.map(([x, y], i) => [x, y, heights[i]]), lanes: 1, back: 0, cls: L },
      { pts: [[length, 0], [length + 600, 0]], lanes: 3, back: 0, cls: M },
    ];
  };
  /**
   * How many of its points are on the road, of those that lie beside the road's lanes, where it
   * leaves and where it comes back; and the points themselves. Beside the road is where it is
   * painted as one with it when the two are level.
   */
  const fitted = (heights: readonly number[]): { away: [number, number]; back: [number, number]; slip: RoadEdge } => {
    const slip = fittedScene(loop(heights), 29).roads.edges[2];
    const beside = fittedScene(loop(heights.map(() => 0)), 29).roads.edges[2].joined!.left!;
    const on = slip.joined!.left!;
    const p = stations(slip.pts);
    const middle = p[p.length - 1].x / 2;
    const count = (flags: readonly number[], far: boolean): number => p.filter((q, k) => flags[k] === 3 && q.x > middle === far).length;
    // On the road it is one surface with it, and nowhere is it on the road without lying beside it.
    p.forEach((q, k) => {
      if (on[k] === 3) expect(Math.abs(q.z), `point ${k}`).toBeLessThanOrEqual(ONE_SURFACE);
      expect(on[k] === 3 && beside[k] !== 3, `point ${k}`).toBe(false);
    });
    return { away: [count(on, false), count(beside, false)], back: [count(on, true), count(beside, true)], slip };
  };

  it('is let go of the road where it would be too steep, and not where it would not, however far it is brought down there', () => {
    // Up at four in a hundred as it leaves and down at one in a hundred as it comes back: nine points beside the road at each end.
    const steepAway = fitted([0, 4, 6, 6, 6, 6, 6, 3, 2, 1, 0]);
    expect(steepAway.away).toEqual([7, 9]);
    expect(steepAway.back).toEqual([9, 9]);
    expect(steepest(steepAway.slip.pts)).toBeLessThanOrEqual(STEEPEST);
    // Two and a half metres up as it leaves, on the level, and down at five in a hundred to a little above the road as it
    // comes back: brought down further where it leaves, and too steep only where it comes back.
    const steepBack = fitted([0, 2.5, 3, 4, 5.4, 5.4, 5.4, 5.4, 5.4, 0.4, 0]);
    expect(steepBack.away).toEqual([9, 9]);
    expect(steepBack.back).toEqual([8, 9]);
    expect(steepest(steepBack.slip.pts)).toBeLessThanOrEqual(STEEPEST);
  });

  it('is let go, where it cannot be on the road at both ends of a short way round, of the end it is brought further down at', () => {
    // 400 m round: up to three and a half metres where it leaves, a metre and a half where it comes back, and up at
    // four and a half in a hundred between.
    const hump = fitted([0, 3, 7.5, 0.5, 0]);
    expect(hump.away).toEqual([7, 9]);
    expect(hump.back).toEqual([9, 9]);
    // Down to below the road just after it leaves, which is where it would be too steep, and five metres up where it
    // comes back: it is where it comes back that it is brought further, and there that it is let go, as far as it takes.
    const dip = fitted([0, 2, -3.3, 5, 0]);
    expect(dip.away).toEqual([9, 9]);
    expect(dip.back).toEqual([3, 9]);
  });

  it('stays on the road it leaves where the map has it too high at the node it comes back to for any ramp', () => {
    // Three metres above the road at the very node, and down at four in a hundred before: nothing that can be let go
    // would make that less steep, so nothing else is let go for it.
    const forced = fitted([0, 2.5, 3, 4, 5.4, 5.4, 5.4, 5.4, 7.3, 3.3, 3]);
    expect(forced.away).toEqual([9, 9]);
    expect(forced.back[0]).toBeLessThan(3);
    const p = stations(forced.slip.pts);
    expect(p[p.length - 1].z).toBe(0);
    expect(steepest(forced.slip.pts)).toBeGreaterThan(STEEPEST);
  });
});

describe('a road that slopes', () => {
  // The road climbs at one in two hundred; the slip road comes down to it from three metres above.
  const high = (x: number): number => 3 + x / 200;
  const made = fittedScene(joining(high, (x) => high(x) - x / 200, 3), 29);
  const slip = made.roads.edges[1];

  it('has the slip road at its own height all along where they lie together, not at one height', () => {
    const p = stations(slip.pts);
    const left = slip.joined!.left!;
    expect(left.filter((f) => f === 3).length).toBeGreaterThan(5);
    p.forEach((q, k) => {
      // To half a millimetre: the road's own line is moved a little where it gains its lane, so the point of it beside this one is not quite at the same x.
      if (left[k] === 3) expect(q.z, `point ${k}`).toBeCloseTo(high(q.x), 3);
      // Before that it is on its way down to it, and never below it.
      else expect(q.z, `point ${k}`).toBeGreaterThan(high(q.x));
    });
    // Where they lie together the road is from 2.3 m to 3 m up: the slip road is not at any one height there.
    const on = p.filter((_, k) => left[k] === 3).map((q) => q.z);
    expect(Math.max(...on) - Math.min(...on)).toBeGreaterThan(0.5);
  });
});

describe('a slip road in two pieces', () => {
  // The same ramp, given as one way to 200 m from the node and another from there on.
  const line = slipIn(1).map(([x, y]) => [x, y, -x / 100]);
  const pieces = (side: Way[]): Way[] => [
    { pts: [[-600, 0], [0, 0]], lanes: 2, back: 0, cls: M },
    { pts: line.slice(0, 4), lanes: 1, back: 0, cls: L },
    { pts: line.slice(3), lanes: 1, back: 0, cls: L },
    { pts: [[0, 0], [600, 0]], lanes: 3, back: 0, cls: M },
    ...side,
  ];
  const whole = fittedScene(joining(flat, (x) => -x / 100, 3), 29).roads.edges[1];

  it('comes down as one road, and the node between the pieces with it', () => {
    const { roads, mapped } = fittedScene(pieces([]), 29);
    const [, first, second] = roads.edges;
    const node = roads.nodes[first.b];
    // The two pieces together are the one road, point for point.
    const together = [...stations(first.pts), ...stations(second.pts).slice(1)].map((q) => q.z);
    expect(together.length).toBe(whole.pts.length / 3);
    stations(whole.pts).forEach((q, k) => expect(together[k], `point ${k}`).toBeCloseTo(q.z, 9));
    // The node is as high as the ends that meet at it, lower than the map has it, and where it was.
    expect(mapped.nodes[first.b].z).toBe(2);
    expect(node.z).toBeLessThan(1.9);
    expect(node.z).toBeGreaterThan(0.5);
    expect(first.pts[first.pts.length - 1]).toBe(node.z);
    expect(second.pts[2]).toBe(node.z);
    expect([node.x, node.y]).toEqual([mapped.nodes[first.b].x, mapped.nodes[first.b].y]);
    // No other node is touched.
    roads.nodes.forEach((n, i) => {
      if (i !== first.b) expect(n).toBe(mapped.nodes[i]);
    });
  });

  it('keeps the node where it is if anything else comes to it', () => {
    // A street of two ways off the node between the pieces.
    const { roads, mapped } = fittedScene(pieces([{ pts: [[-200, -14, 2], [-200, -120, 2]] }]), 29);
    const [, first, second] = roads.edges;
    expect(roads.nodes).toBe(mapped.nodes);
    // The piece before it is as the map has it, and the piece after starts from its height all the same.
    expect(first).toBe(mapped.edges[1]);
    expect(second.pts[2]).toBe(2);
    const p = stations(second.pts);
    const left = second.joined!.left!;
    expect(left.filter((f) => f === 3).length).toBeGreaterThan(5);
    p.forEach((q, k) => {
      if (left[k] === 3) expect(q.z, `point ${k}`).toBeCloseTo(0, 9);
    });
    expect(steepest(second.pts)).toBeLessThanOrEqual(STEEPEST + 1e-9);
  });
});

/** The height the map has a road at, at the point of the line it drew for it that is nearest (`x`, `y`). */
function mappedHeight(was: RoadEdge, x: number, y: number): number {
  const m = stations(was.pts);
  let best = Infinity;
  let z = m[0].z;
  for (let k = 1; k < m.length; k += 1) {
    const [dx, dy] = [m[k].x - m[k - 1].x, m[k].y - m[k - 1].y];
    const l2 = dx * dx + dy * dy;
    const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((x - m[k - 1].x) * dx + (y - m[k - 1].y) * dy) / l2)) : 0;
    const d = Math.hypot(x - m[k - 1].x - dx * t, y - m[k - 1].y - dy * t);
    if (d < best) {
      best = d;
      z = m[k - 1].z + (m[k].z - m[k - 1].z) * t;
    }
  }
  return z;
}

/**
 * The height the map gives each point of a fitted road, and how far the road is from where it
 * lies with every height left as mapped (`placed`). Fitted that way, a road that is moved sideways
 * has the same points; one that is not moved is the map's own line, with more points on it or
 * fewer, and every point of it is on that line.
 */
function asMapped(e: RoadEdge, placed: RoadEdge, was: RoadEdge): { z: number[]; off: number } {
  const p = stations(e.pts);
  if (placed.pts.length === e.pts.length) {
    const u = stations(placed.pts);
    return { z: u.map((q) => q.z), off: Math.max(...p.map((q, k) => Math.hypot(q.x - u[k].x, q.y - u[k].y))) };
  }
  const line = stations(was.pts).map((q) => [q.x, q.y]);
  return { z: p.map((q) => mappedHeight(was, q.x, q.y)), off: Math.max(...p.map((q) => offLine(q.x, q.y, line))) };
}

/** Whether an edge's lanes are put where they lie by the fit. */
const fitted = (e: RoadEdge): boolean => e.back === 0 && e.cls !== 'service' && e.cls !== 'airside' && !e.tunnel;

/**
 * For each point of each one-way road of the map: the roads going the same way whose lanes lie
 * beside its own there or on them, and how much higher the point is than each.
 */
function besides(roads: Roads): { edge: number; k: number; other: number; dz: number }[] {
  const CELL = 50;
  const grid = new Map<number, [number, number][]>();
  roads.edges.forEach((e, id) => {
    if (!fitted(e)) return;
    for (let k = 0; k + 1 < e.pts.length / 3; k += 1) {
      const x0 = Math.floor(Math.min(e.pts[k * 3], e.pts[k * 3 + 3]) / CELL);
      const x1 = Math.floor(Math.max(e.pts[k * 3], e.pts[k * 3 + 3]) / CELL);
      const y0 = Math.floor(Math.min(e.pts[k * 3 + 1], e.pts[k * 3 + 4]) / CELL);
      const y1 = Math.floor(Math.max(e.pts[k * 3 + 1], e.pts[k * 3 + 4]) / CELL);
      for (let x = x0; x <= x1; x += 1) {
        for (let y = y0; y <= y1; y += 1) {
          const key = x * 65537 + y;
          const list = grid.get(key);
          if (list) list.push([id, k]);
          else grid.set(key, [[id, k]]);
        }
      }
    }
  });
  const found: { edge: number; k: number; other: number; dz: number }[] = [];
  roads.edges.forEach((e, id) => {
    if (!fitted(e)) return;
    const n = e.pts.length / 3;
    const half = (e.lanes * LANE_WIDTH[e.cls]) / 2;
    for (let k = 0; k < n; k += 1) {
      const [x, y, z] = [e.pts[k * 3], e.pts[k * 3 + 1], e.pts[k * 3 + 2]];
      const a = Math.max(0, k - 1) * 3;
      const b = Math.min(n - 1, k + 1) * 3;
      const al = Math.hypot(e.pts[b] - e.pts[a], e.pts[b + 1] - e.pts[a + 1]) || 1;
      const [ux, uy] = [(e.pts[b] - e.pts[a]) / al, (e.pts[b + 1] - e.pts[a + 1]) / al];
      const best = new Map<number, { d: number; dz: number }>();
      for (let gx = -1; gx <= 1; gx += 1) {
        for (let gy = -1; gy <= 1; gy += 1) {
          for (const [oid, ok] of grid.get((Math.floor(x / CELL) + gx) * 65537 + Math.floor(y / CELL) + gy) ?? []) {
            const o = roads.edges[oid];
            if (oid === id || o.a === e.b || o.b === e.a) continue;
            const i = ok * 3;
            const [dx, dy] = [o.pts[i + 3] - o.pts[i], o.pts[i + 4] - o.pts[i + 1]];
            const l = Math.hypot(dx, dy);
            if (l < 1e-6 || (dx * ux + dy * uy) / l < 0.9) continue;
            let t = ((x - o.pts[i]) * dx + (y - o.pts[i + 1]) * dy) / l;
            const past = o.a === e.a || o.b === e.b ? 3 : 0;
            if ((ok === 0 && t < -past) || (ok === o.pts.length / 3 - 2 && t > l + past)) continue;
            t = Math.max(0, Math.min(l, t));
            const d = Math.hypot(x - o.pts[i] - (dx / l) * t, y - o.pts[i + 1] - (dy / l) * t);
            const was = best.get(oid);
            if (!was || d < was.d) best.set(oid, { d, dz: z - (o.pts[i + 2] + ((o.pts[i + 5] - o.pts[i + 2]) * t) / l) });
          }
        }
      }
      for (const [other, near] of best) {
        const o = roads.edges[other];
        if (half + (o.lanes * LANE_WIDTH[o.cls]) / 2 - near.d > -0.5 && Math.abs(near.dz) <= 4.5) found.push({ edge: id, k, other, dz: near.dz });
      }
    }
  });
  return found;
}

describe('the heights of the map’s roads, fitted', () => {
  // What the fit is given: the map's roads with the airside ones on the apron (apron-roads.test.ts).
  const mapped = onTheApron(loadMappedLayoutFromDisk().roads);
  const roads = loadLayoutFromDisk().roads;
  // The lanes where the fit puts them, with every road as high as the map has it.
  const placed = fitRoads(mapped, false);
  const was = roads.edges.map((e, id) => asMapped(e, placed.edges[id], mapped.edges[id]));

  it('moves no road sideways in bringing it up or down', () => {
    expect(placed.nodes).toBe(mapped.nodes);
    roads.edges.forEach((e, id) => {
      expect(was[id].off, `edge ${id}`).toBeLessThan(1e-9);
      expect(e.len, `edge ${id}`).toBe(placed.edges[id].len);
      expect(e.taper, `edge ${id}`).toEqual(placed.edges[id].taper);
    });
  });

  it('puts lanes that lie side by side on one surface, at most of the places where the map has them at two heights', () => {
    const off = (list: { dz: number }[]): number => list.filter((b) => Math.abs(b.dz) > ONE_SURFACE).length;
    const now = besides(roads);
    const before = besides({ nodes: mapped.nodes, edges: roads.edges.map((e, id) => ({ ...e, pts: e.pts.map((v, j) => (j % 3 === 2 ? was[id].z[(j - 2) / 3] : v)) })) });
    // 1300 points of the map's roads have another road's lanes beside them: 347 of them at another height as mapped, and 124 now.
    expect(before.length).toBe(now.length);
    expect(now.length).toBeGreaterThan(1000);
    expect(off(before)).toBeGreaterThan(300);
    // What is left is one road coming down beside another too steeply to be on it any sooner, or two decks of the terminal's roads.
    expect(off(now)).toBeLessThan(140);
  });

  it('paints two roads as one only where they are one surface', () => {
    const near = besides(roads);
    const beside = new Map<string, number>();
    for (const b of near) beside.set(`${b.edge}:${b.k}`, Math.min(beside.get(`${b.edge}:${b.k}`) ?? Infinity, Math.abs(b.dz)));
    let painted = 0;
    roads.edges.forEach((e, id) => {
      for (const flags of [e.joined?.left, e.joined?.right]) {
        flags?.forEach((f, k) => {
          if (!f) return;
          painted += 1;
          // Some road going the same way lies beside it there, at its height.
          expect(beside.get(`${id}:${k}`), `edge ${id}, point ${k}`).toBeLessThanOrEqual(ONE_SURFACE + 1e-6);
        });
      }
    });
    expect(painted).toBeGreaterThan(1000);
  });

  it('makes no road steeper than a ramp is made, unless the map has it steeper there', () => {
    let lifted = 0;
    let furthest = 0;
    let steeper = 0;
    roads.edges.forEach((e, id) => {
      const p = stations(e.pts);
      const z = was[id].z;
      let moved = 0;
      p.forEach((q, k) => {
        moved = Math.max(moved, Math.abs(q.z - z[k]));
        if (!k || q.s - p[k - 1].s < 0.01) return;
        const run = q.s - p[k - 1].s;
        const now = Math.abs(q.z - p[k - 1].z) / run;
        const before = Math.abs(z[k] - z[k - 1]) / run;
        expect(now, `edge ${id}, point ${k}`).toBeLessThanOrEqual(Math.max(STEEPEST, before) + 1e-9);
        if (now > before + 0.01) steeper += 1;
      });
      // A bridge is as high as it was, and so is every road the fit does not move or paint.
      if (e.bridge || !e.mapped) expect(moved, `edge ${id}`).toBe(0);
      if (moved > 0.05) lifted += 1;
      furthest = Math.max(furthest, moved);
    });
    // 54 of the map's roads, the furthest by 2.4 m: none by as much as a storey. Steeper for it by one in a hundred and more on 68 stretches.
    expect(lifted).toBeGreaterThan(40);
    expect(lifted).toBeLessThan(80);
    expect(furthest).toBeGreaterThan(1.5);
    expect(furthest).toBeLessThan(3);
    expect(steeper).toBeGreaterThan(30);
  });

  it('moves a node up or down only where one-way roads alone meet, none of them a bridge, and their ends with it', () => {
    let changed = 0;
    roads.nodes.forEach((node, i) => {
      const was = mapped.nodes[i];
      expect([node.x, node.y]).toEqual([was.x, was.y]);
      if (node.z === was.z) return;
      changed += 1;
      const at = roads.edges.filter((e) => e.a === i || e.b === i);
      expect(at.every((e) => fitted(e) && !e.bridge), `node ${i}`).toBe(true);
    });
    expect(changed).toBeGreaterThan(10);
    expect(changed).toBeLessThan(80);
    // Every road still ends at the height of its node.
    roads.edges.forEach((e, id) => {
      expect(e.pts[2], `edge ${id}`).toBeCloseTo(roads.nodes[e.a].z, 6);
      expect(e.pts[e.pts.length - 1], `edge ${id}`).toBeCloseTo(roads.nodes[e.b].z, 6);
    });
  });
});
