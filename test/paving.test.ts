// Where the roads' paving keeps a floor off (src/shared/paving.ts), on made-up roads: a floor is
// clear of a road only where there is room for the tallest vehicle and the slab between the paving
// and a floor over it, or headroom under the deck of a road over it; the outlines it gives of where
// a floor is not clear hold every point that is not, edge for edge along the road; and the convex
// cutting they are drawn with (src/shared/convex.ts) takes what they cover and nothing else.

import { describe, expect, it } from 'vitest';
import { insidePolygonRuns, minusConvex, outsideConvex, twiceArea } from '../src/shared/convex.ts';
import { EDGE_GLASS, OVER_FLOOR, pavingOf, UNDER_FLOOR } from '../src/shared/paving.ts';
import { roadWidth } from '../src/shared/road-spec.ts';
import type { RoadEdge } from '../src/shared/layout.ts';
import { roadsideGlass, type RoadsideLevel } from '../src/sim/terminal/roadside.ts';

/** A two-lane road through the given points, x, y and height in threes. */
const road = (...pts: number[]): Pick<RoadEdge, 'pts' | 'cls' | 'lanes' | 'back'> => ({ pts, cls: 'service', lanes: 2, back: 0 });

/** Whether a point is inside a counter-clockwise convex outline. */
function inside(ring: readonly number[], x: number, y: number): boolean {
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    if ((ring[i] - ring[j]) * (y - ring[j + 1]) - (ring[i + 1] - ring[j + 1]) * (x - ring[j]) < -1e-9) return false;
  }
  return true;
}

/** A little random, the same every run. */
function* points(n: number, x0: number, y0: number, x1: number, y1: number): Generator<[number, number]> {
  // mulberry32.
  let s = 12345;
  const next = (): number => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let k = 0; k < n; k += 1) yield [x0 + (x1 - x0) * next(), y0 + (y1 - y0) * next()];
}

describe('the paving a floor keeps off', () => {
  const half = roadWidth(road()) / 2;

  it('keeps a floor off a road at its own height, and not off one under it with room for a vehicle or over it with headroom', () => {
    const flat = (z: number) => pavingOf([road(0, 0, z, 100, 0, z)]);
    // On the road and beside it, at the floor's height and either side of it.
    expect(flat(0).clear(50, 0, 0.6)).toBe(false);
    expect(flat(0).clear(50, half + 0.05, 0.6)).toBe(true);
    expect(flat(0).clear(50, half + 0.05, 0.6, 0.1)).toBe(false);
    // Under a floor: 4.5 m below it is room enough, a little less is not.
    expect(flat(7.2 - UNDER_FLOOR).clear(50, 0, 7.2)).toBe(true);
    expect(flat(7.2 - UNDER_FLOOR + 0.01).clear(50, 0, 7.2)).toBe(false);
    // Over one: 3.7 m above it is headroom under the deck, a little less is not.
    expect(flat(7.2 + OVER_FLOOR).clear(50, 0, 7.2)).toBe(true);
    expect(flat(7.2 + OVER_FLOOR - 0.01).clear(50, 0, 7.2)).toBe(false);
    expect(flat(11.5).above(50, 0, 7.2)).toBe(11.5);
    expect(flat(0).above(50, 0, 7.2)).toBe(Infinity);
    // Past its end the road is as near as its end.
    expect(flat(0).clear(100 + half - 0.05, 0, 0.6)).toBe(false);
    expect(flat(0).clear(100 + half + 0.05, 0, 0.6)).toBe(true);
    expect(flat(0).near(0, 50, 100, 60, 0.6, 0.6)).toBe(false);
    expect(flat(0).near(0, 0, 100, 60, 0.6, 0.6)).toBe(true);
  });

  it('cuts a floor where a ramp passes up through it, between the heights too near it, square across the road', () => {
    // Up 12 m over 120 m: too near a floor at 7.2 m between 2.7 m and 10.9 m, 27 m to 109 m along.
    const ramp = pavingOf([road(0, 0, 0, 120, 0, 12)]);
    const [from, to] = [((7.2 - UNDER_FLOOR) / 12) * 120, ((7.2 + OVER_FLOOR) / 12) * 120];
    expect(ramp.clear(from - 0.05, 0, 7.2)).toBe(true);
    expect(ramp.clear(from + 0.05, 0, 7.2)).toBe(false);
    expect(ramp.clear(to - 0.05, 0, 7.2)).toBe(false);
    expect(ramp.clear(to + 0.05, 0, 7.2)).toBe(true);
    const cuts = ramp.cuts(-10, -10, 130, 10, 7.2, 7.2);
    expect(cuts.length).toBe(1);
    const [cut] = cuts;
    expect(twiceArea(cut)).toBeGreaterThan(0);
    const xs = cut.filter((_, k) => k % 2 === 0), ys = cut.filter((_, k) => k % 2 === 1);
    expect(Math.min(...xs)).toBeCloseTo(from, 6);
    expect(Math.max(...xs)).toBeCloseTo(to, 6);
    expect(Math.min(...ys)).toBeCloseTo(-half, 6);
    expect(Math.max(...ys)).toBeCloseTo(half, 6);
    // A floor between 7.2 m and 12.2 m is too near more of it.
    const [both] = ramp.cuts(-10, -10, 130, 10, 7.2, 12.2);
    expect(Math.max(...both.filter((_, k) => k % 2 === 0))).toBeGreaterThan(to);
  });

  it('holds every point a floor is not clear at inside its outlines, and only those but for the ends’ few centimetres', () => {
    // A bent ramp and a flat road crossing under it, with a floor at 6 m over all of it.
    const paving = pavingOf([road(0, 0, 0, 40, 10, 6, 60, 40, 9, 70, 80, 9), road(-20, 30, 1.8, 100, 25, 1.4)]);
    for (const margin of [0, 0.3, 1.25]) {
      const cuts = paving.cuts(-40, -40, 120, 120, 6, 6, margin);
      expect(cuts.length).toBeGreaterThan(2);
      for (const c of cuts) expect(twiceArea(c)).toBeGreaterThan(0);
      let out = 0;
      for (const [x, y] of points(20_000, -40, -40, 120, 120)) {
        const within = cuts.some((c) => inside(c, x, y));
        const clear = paving.clear(x, y, 6, margin);
        if (!clear) expect(within, `${x}, ${y}`).toBe(true);
        // Inside an outline but clear: only round an end, outside the half-circle by less than its corners reach.
        if (within && clear) expect(paving.clear(x, y, 6, margin + (half + margin) * (1 / Math.cos(Math.PI / 8) - 1) + 1e-6)).toBe(false);
        if (!within) out += 1;
      }
      expect(out).toBeGreaterThan(5000);
    }
  });
});

describe('the glass along a floor’s edge where a road runs through it', () => {
  it('stands along both sides of the road, off its paving, within the floor and across a sliver between two buildings, and nowhere the floor is clear or not there', () => {
    // A road at the ground along y = 0 through two buildings side by side with 0.2 m between them.
    const paving = pavingOf([road(-50, 0, 0, 150, 0, 0)]);
    const half = roadWidth(road()) / 2;
    const box = (x0: number, x1: number) => ({ outer: [x0, -20, x1, -20, x1, 20, x0, 20] });
    const level = (h: number, floorAt = (_x: number, _y: number): boolean => true): RoadsideLevel => ({ floor: 'arrivals', outlines: [box(0, 50), box(50.2, 100)], heights: [h], heightAt: () => h, floorAt });
    const glass = roadsideGlass(paving, [level(0.6)]);
    expect(glass.length).toBe(2);
    for (const { pts } of glass) {
      expect(pts.length).toBe(4);
      const [ax, ay, bx, by] = pts;
      expect(Math.abs(ay)).toBeCloseTo(half + EDGE_GLASS, 9);
      expect(by).toBeCloseTo(ay, 9);
      expect(Math.min(ax, bx)).toBeCloseTo(0, 9);
      expect(Math.max(ax, bx)).toBeCloseTo(100, 9);
    }
    // None for a floor 4.5 m over the road, and none where the level has no floor.
    expect(roadsideGlass(paving, [level(0.6 + UNDER_FLOOR)])).toEqual([]);
    const west = roadsideGlass(paving, [level(0.6, (x) => x < 30)]);
    expect(west.length).toBe(2);
    for (const { pts } of west) expect(Math.max(pts[0], pts[2])).toBeLessThan(30);
  });
});

describe('cutting convex outlines', () => {
  const square = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];

  it('takes what the cuts cover from a piece, and nothing else, in convex pieces', () => {
    const piece = square(0, 0, 10, 10);
    const cuts = [square(3, 3, 6, 6), [8, -2, 12, 4, 7, 9]];
    const pieces = minusConvex(piece, cuts);
    for (const p of pieces) {
      expect(twiceArea(p)).toBeGreaterThan(0);
      // Convex: every corner turns left.
      for (let i = 0; i < p.length; i += 2) {
        const [a, b, c] = [0, 1, 2].map((k) => (i + k * 2) % p.length);
        expect((p[b] - p[a]) * (p[c + 1] - p[b + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[b])).toBeGreaterThan(-1e-9);
      }
    }
    for (const [x, y] of points(5000, -1, -1, 11, 11)) {
      const covered = pieces.filter((p) => inside(p, x, y)).length;
      const want = inside(piece, x, y) && !cuts.some((c) => inside(c, x, y));
      // Points exactly on an edge between two pieces are in both; a random point is never on one.
      expect(covered, `${x}, ${y}`).toBe(want ? 1 : 0);
    }
    expect(minusConvex(piece, [square(20, 20, 30, 30)])).toEqual([piece]);
    expect(minusConvex(piece, [square(-1, -1, 11, 11)])).toEqual([]);
  });

  it('gives the stretches of a line outside the cuts, and inside a polygon, exactly', () => {
    expect(outsideConvex(0, 0, 10, 0, [square(2, -1, 4, 1), square(3, -1, 5, 1), square(8, -1, 12, 1)])).toEqual([[0, 0.2], [0.5, 0.8]]);
    expect(outsideConvex(0, 0, 10, 0, [square(2, 1, 4, 3)])).toEqual([[0, 1]]);
    const runs = outsideConvex(0, 0, 10, 10, [square(4, 4, 6, 6)]);
    expect(runs.map(([a, b]) => [+a.toFixed(9), +b.toFixed(9)])).toEqual([[0, 0.4], [0.6, 1]]);
    // An L, and a line across both its arms.
    const ell = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10];
    expect(insidePolygonRuns(-2, 2, 12, 2, [ell]).map(([a, b]) => [+a.toFixed(9), +b.toFixed(9)])).toEqual([[+(2 / 14).toFixed(9), +(12 / 14).toFixed(9)]]);
    expect(insidePolygonRuns(2, -2, 2, 12, [ell]).map(([a, b]) => [+a.toFixed(9), +b.toFixed(9)])).toEqual([[+(2 / 14).toFixed(9), +(12 / 14).toFixed(9)]]);
    expect(insidePolygonRuns(-2, 6, 12, 6, [ell]).map(([a, b]) => [+a.toFixed(9), +b.toFixed(9)])).toEqual([[+(2 / 14).toFixed(9), +(6 / 14).toFixed(9)]]);
    // With a hole.
    expect(insidePolygonRuns(-1, 5, 11, 5, [square(0, 0, 10, 10), square(4, 4, 6, 6)]).map(([a, b]) => [+a.toFixed(9), +b.toFixed(9)])).toEqual([[+(1 / 12).toFixed(9), +(5 / 12).toFixed(9)], [+(7 / 12).toFixed(9), +(11 / 12).toFixed(9)]]);
  });
});
