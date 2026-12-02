// The airside service roads at the level of the apron (src/shared/apron-roads.ts): on made-up
// roads small enough to work out by hand, and then on the map.

import { describe, expect, it } from 'vitest';
import { onTheApron } from '../src/shared/apron-roads.ts';
import type { Roads } from '../src/shared/layout.ts';
import { CUT_BELOW } from '../src/shared/road-cuttings.ts';
import { fitRoads } from '../src/shared/road-fit.ts';
import { withinAny } from '../src/sim/terminal/fittings.ts';
import { loadLayoutFromDisk, loadMappedLayoutFromDisk } from './helpers/layout.ts';
import { roadsOf, type Way } from './helpers/small-roads.ts';

const A = 'airside' as const;
const heights = (pts: readonly number[]): number[] => pts.filter((_, k) => k % 3 === 2);
const plan = (pts: readonly number[]): number[] => pts.filter((_, k) => k % 3 !== 2);
const made = (ways: readonly Way[]): { before: Roads; after: Roads } => {
  const before = roadsOf(ways, 8);
  return { before, after: onTheApron(before) };
};

describe('an airside road that goes down to a passage under a terminal', () => {
  // As the map has one: down to a level below the ground, 60 m of it marked a tunnel, and up again.
  const ways: Way[] = [
    { pts: [[0, 0, 0], [100, 0, -2], [200, 0, -6.5]], cls: A },
    { pts: [[200, 0, -6.5], [260, 0, -6.5]], cls: A, tunnel: true },
    { pts: [[260, 0, -6.5], [330, 0, -3], [400, 0, 0]], cls: A },
  ];
  const { before, after } = made(ways);

  it('is on the ground all the way, the passage with it', () => {
    for (const e of after.edges) expect(heights(e.pts)).toEqual(heights(e.pts).map(() => 0));
    expect(after.nodes.map((n) => n.z)).toEqual([0, 0, 0, 0]);
  });

  it('is where it was in plan, and is the road it was', () => {
    after.edges.forEach((e, i) => {
      expect(plan(e.pts)).toEqual(plan(before.edges[i].pts));
      expect({ ...e, pts: [] }).toEqual({ ...before.edges[i], pts: [] });
    });
    expect(after.nodes.map((n) => [n.x, n.y])).toEqual(before.nodes.map((n) => [n.x, n.y]));
    expect(after.edges[1].tunnel).toBe(1);
  });

  it('leaves the roads it was given as they were, and is not done twice', () => {
    expect(heights(before.edges[0].pts)).toEqual([0, -2, -6.5]);
    expect(before.nodes[1].z).toBe(-6.5);
    expect(onTheApron(after)).toBe(after);
  });
});

describe('an airside road above the ground, or with part of it above', () => {
  it('is as high as it was there, and on the ground where it was below', () => {
    const { after } = made([{ pts: [[0, 0, 3], [50, 0, 1], [100, 0, -1], [150, 0, -3]], cls: A }]);
    expect(heights(after.edges[0].pts)).toEqual([3, 1, 0, 0]);
    expect(after.nodes.map((n) => n.z)).toEqual([3, 0]);
  });

  it('is left alone where none of it is below: the roads come back as they were given', () => {
    const before = roadsOf([{ pts: [[0, 0, 0], [50, 0, 3], [100, 0, 6]], cls: A, bridge: true }, { pts: [[100, 0, 6], [200, 0, 0]], cls: A }], 8);
    expect(onTheApron(before)).toBe(before);
  });
});

describe('a road that is not airside', () => {
  it('stays below the ground where the map has it: an underpass is not a passage', () => {
    const before = roadsOf([{ pts: [[0, 0, 0], [120, 0, -6.5]] }, { pts: [[120, 0, -6.5], [220, 0, -6.5]], tunnel: true }, { pts: [[220, 0, -6.5], [340, 0, 0]], cls: 'service' }], 12);
    expect(onTheApron(before)).toBe(before);
  });

  it('is the very road it was beside airside roads that are brought up', () => {
    const { before, after } = made([{ pts: [[0, 0, 0], [120, 0, -6.5]] }, { pts: [[0, 50, -2], [120, 50, -4]], cls: A }]);
    expect(after.edges[0]).toBe(before.edges[0]);
    expect(after.nodes[0]).toBe(before.nodes[0]);
    expect(after.nodes[1]).toBe(before.nodes[1]);
    expect(heights(after.edges[1].pts)).toEqual([0, 0]);
  });
});

describe('an airside road that comes to a public road below the ground', () => {
  // A street 5 m down, and a gate's road off it to the west that the map has coming up slowly.
  const street: Way[] = [{ pts: [[0, -100, -5], [0, 0, -5]] }, { pts: [[0, 0, -5], [0, 100, -5]] }];
  const { before, after } = made([...street, { pts: [[0, 0, -5], [-30, 0, -4.5], [-80, 0, -1.5]], cls: A }, { pts: [[-80, 0, -1.5], [-200, 0, 0]], cls: A }]);

  it('goes down to it evenly along its own length, from the ground at its other end', () => {
    const z = heights(after.edges[2].pts);
    expect(z[0]).toBe(-5);
    expect(z[1]).toBeCloseTo(-5 + (5 * 30) / 80, 9);
    expect(z[2]).toBe(0);
    // And the road beyond is on the ground.
    expect(heights(after.edges[3].pts)).toEqual([0, 0]);
    expect(after.nodes.map((n) => n.z)).toEqual([-5, -5, -5, 0, 0]);
  });

  it('leaves the street where it was', () => {
    expect(after.edges[0]).toBe(before.edges[0]);
    expect(after.edges[1]).toBe(before.edges[1]);
  });

  it('does the same whichever way the road is given', () => {
    const turned = made([...street, { pts: [[-80, 0, -1.5], [-30, 0, -4.5], [0, 0, -5]], cls: A }]).after;
    const z = heights(turned.edges[2].pts);
    expect(z[0]).toBe(0);
    expect(z[1]).toBeCloseTo((-5 * 50) / 80, 9);
    expect(z[2]).toBe(-5);
  });

  it('stays below between two of them, sloping from the one to the other', () => {
    const between = made([{ pts: [[0, -50, -4], [0, 0, -4]] }, { pts: [[100, -50, -6], [100, 0, -6]] }, { pts: [[0, 0, -4], [50, 0, -9], [100, 0, -6]], cls: A }]).after;
    const z = heights(between.edges[2].pts);
    expect(z[0]).toBe(-4);
    expect(z[1]).toBeCloseTo(-5, 9);
    expect(z[2]).toBe(-6);
  });
});

describe('the map’s airside roads', () => {
  const mapped = loadMappedLayoutFromDisk();
  const roads = loadLayoutFromDisk().roads;
  /** How much of a road is below the ground and not in a tunnel, metres, as its cutting would be reckoned. */
  const sunk = (pts: readonly number[]): number => {
    let length = 0;
    for (let k = 3; k < pts.length; k += 3) if ((pts[k + 2] + pts[k - 1]) / 2 < -CUT_BELOW) length += Math.hypot(pts[k] - pts[k - 3], pts[k + 1] - pts[k - 2]);
    return length;
  };

  it('are below the ground on the map only for the passages they take under buildings', () => {
    // What the rule rests on: every airside tunnel the map has lies under a building.
    const built = withinAny([...mapped.terminals.buildings, ...mapped.buildings.buildings].map((b) => b.poly));
    const tunnels = mapped.roads.edges.filter((e) => e.cls === A && e.tunnel);
    expect(tunnels.length).toBeGreaterThan(5);
    for (const e of tunnels) {
      let [under, all] = [0, 0];
      for (let k = 3; k < e.pts.length; k += 3) {
        const steps = Math.max(1, Math.ceil(Math.hypot(e.pts[k] - e.pts[k - 3], e.pts[k + 1] - e.pts[k - 2]) / 2));
        for (let s = 0; s <= steps; s += 1) {
          all += 1;
          if (built(e.pts[k - 3] + ((e.pts[k] - e.pts[k - 3]) * s) / steps, e.pts[k - 2] + ((e.pts[k + 1] - e.pts[k - 2]) * s) / steps)) under += 1;
        }
      }
      expect(under / all, `the tunnel from (${e.pts[0]}, ${e.pts[1]})`).toBeGreaterThan(0.85);
    }
    // And what the map makes of them: five kilometres of service road in trenches across the aprons.
    const open = mapped.roads.edges.filter((e) => e.cls === A && !e.tunnel);
    expect(open.reduce((sum, e) => sum + sunk(e.pts), 0)).toBeGreaterThan(5000);
  });

  it('are on the ground in the layout, but where one comes to a public road below it', () => {
    const publicAt = new Set(roads.edges.filter((e) => e.cls !== A).flatMap((e) => [e.a, e.b]));
    let down = 0;
    for (const [id, e] of roads.edges.entries()) {
      if (e.cls !== A) continue;
      // Its ends are as high as the nodes they are at.
      expect(e.pts[2], `edge ${id}`).toBe(roads.nodes[e.a].z);
      expect(e.pts[e.pts.length - 1], `edge ${id}`).toBe(roads.nodes[e.b].z);
      if (Math.min(...heights(e.pts)) >= 0) continue;
      down += 1;
      const held = [e.a, e.b].filter((n) => publicAt.has(n) && roads.nodes[n].z < 0);
      expect(held.length, `edge ${id}`).toBeGreaterThan(0);
      // Evenly down to it: every piece as steep as the whole.
      const whole = (e.pts[e.pts.length - 1] - e.pts[2]) / e.len;
      for (let k = 3; k < e.pts.length; k += 3) {
        const run = Math.hypot(e.pts[k] - e.pts[k - 3], e.pts[k + 1] - e.pts[k - 2]);
        if (run > 0.5) expect((e.pts[k + 2] - e.pts[k - 1]) / run, `edge ${id}`).toBeCloseTo(whole, 2);
      }
      // What is drawn of it is no steeper than a gate's ramp.
      if (!e.tunnel) expect(Math.abs(whole), `edge ${id}`).toBeLessThan(0.12);
    }
    // The map has two: a gate's road down to the lower terminal road, and a passage that meets a street's tunnel.
    expect(down).toBe(2);
    expect(roads.edges.filter((e) => e.cls === A && !e.tunnel).reduce((sum, e) => sum + sunk(e.pts), 0)).toBeLessThan(60);
  });

  it('leave every other road of the map as it was', () => {
    const levelled = onTheApron(mapped.roads);
    expect(levelled).not.toBe(mapped.roads);
    let [same, raised] = [0, 0];
    levelled.edges.forEach((e, id) => {
      const was = mapped.roads.edges[id];
      if (e.cls !== A) expect(e, `edge ${id}`).toBe(was);
      if (e === was) same += 1;
      else {
        raised += 1;
        expect(plan(e.pts), `edge ${id}`).toEqual(plan(was.pts));
        expect({ ...e, pts: [] }, `edge ${id}`).toEqual({ ...was, pts: [] });
      }
    });
    expect(raised).toBeGreaterThan(80);
    expect(same + raised).toBe(mapped.roads.edges.length);
    // A node that a public road comes to is where it was, and as high.
    const publicAt = new Set(mapped.roads.edges.filter((e) => e.cls !== A).flatMap((e) => [e.a, e.b]));
    levelled.nodes.forEach((node, i) => {
      if (publicAt.has(i)) expect(node, `node ${i}`).toBe(mapped.roads.nodes[i]);
      else expect(node.z, `node ${i}`).toBeGreaterThanOrEqual(0);
    });
  });

  it('move no other road\'s lanes: fitted with them on the apron and fitted as mapped, every road that is driven on is the same', () => {
    // The traffic drives on every class but this one, so it is where it was, and as high.
    const [as, with_] = [fitRoads(mapped.roads), roads];
    expect(with_.edges).toHaveLength(as.edges.length);
    let others = 0;
    with_.edges.forEach((e, id) => {
      if (e.cls === A) return;
      others += 1;
      expect(e.pts, `edge ${id}`).toEqual(as.edges[id].pts);
    });
    expect(others).toBeGreaterThan(2000);
    with_.nodes.forEach((node, i) => expect([node.x, node.y], `node ${i}`).toEqual([as.nodes[i].x, as.nodes[i].y]));
  });
});
