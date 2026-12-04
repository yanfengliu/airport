// Where the roads' paving keeps a floor off (src/shared/paving.ts), on made-up roads: the paving is
// the strip a road is drawn as (src/render/builder.ts, `ribbon`), corner for corner and as high as
// its running surface is laid; a floor is clear of a road only where there is room for the tallest
// vehicle and the slab between the paving and a floor over it, or headroom under the deck of a road
// over it, and keeps any margin it is asked to all round the part of a road too near it, along a
// ramp as across it; the outlines it gives of where a floor is not clear hold every point that is
// not, edge for edge along the road; the glass along a floor's edge stands all along it however the
// road is given; and the convex cutting they are drawn with (src/shared/convex.ts) takes what they
// cover and nothing else.

import { describe, expect, it } from 'vitest';
import { MeshBuilder, ribbon } from '../src/render/builder.ts';
import { insidePolygonRuns, minusConvex, outsideConvex, twiceArea, unionSide } from '../src/shared/convex.ts';
import { DECK_THICKNESS, EDGE_GLASS, FLOOR_EDGE, OVER_FLOOR, pavingOf, UNDER_FLOOR } from '../src/shared/paving.ts';
import { DECK_LIFT, roadWidth, surfaceHeight } from '../src/shared/road-spec.ts';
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

/** How much more than its margin an outline of where a floor is not clear may reach: the sixteen sides it is grown by stand off the circle. */
const GROWN = 1 / Math.cos(Math.PI / 16);

describe('the paving a floor keeps off', () => {
  const half = roadWidth(road()) / 2;

  it('keeps a floor off a road at its own height, and not off one under it with room for a vehicle or over it with headroom', () => {
    const flat = (z: number) => pavingOf([road(0, 0, z, 100, 0, z)]);
    // On the road and beside it, at the floor's height and either side of it.
    expect(flat(0).clear(50, 0, 0.6)).toBe(false);
    expect(flat(0).clear(50, half + 0.05, 0.6)).toBe(true);
    expect(flat(0).clear(50, half + 0.05, 0.6, 0.1)).toBe(false);
    // Under a floor, on the ground: 4.5 m below it is room enough, a little less is not.
    expect(flat(0.5).clear(50, 0, 0.5 + UNDER_FLOOR)).toBe(true);
    expect(flat(0.51).clear(50, 0, 0.5 + UNDER_FLOOR)).toBe(false);
    // On a deck the running surface is laid higher than the road's line, and it is the surface that
    // is 4.5 m under the floor: with the line 4.5 m under it there is not room enough.
    expect(surfaceHeight(2.7)).toBe(2.7 + DECK_LIFT);
    expect(flat(7.2 - UNDER_FLOOR - DECK_LIFT).clear(50, 0, 7.2)).toBe(true);
    expect(flat(7.2 - UNDER_FLOOR - DECK_LIFT + 0.01).clear(50, 0, 7.2)).toBe(false);
    expect(flat(7.2 - UNDER_FLOOR).clear(50, 0, 7.2)).toBe(false);
    // Over one: 3.7 m above it is headroom under the deck, a little less is not.
    expect(flat(7.2 + OVER_FLOOR).clear(50, 0, 7.2)).toBe(true);
    expect(flat(7.2 + OVER_FLOOR - 0.01).clear(50, 0, 7.2)).toBe(false);
    expect(flat(11.5).underside(50, 0, 7.2)).toBeCloseTo(11.5 - DECK_THICKNESS, 9);
    expect(flat(11.5).underside(50, half + 0.15, 7.2, 0.2)).toBeCloseTo(11.5 - DECK_THICKNESS, 9);
    expect(flat(11.5).underside(50, half + 0.25, 7.2, 0.2)).toBe(Infinity);
    expect(flat(0).underside(50, 0, 7.2)).toBe(Infinity);
    // Past its end the road is as near as its end.
    expect(flat(0).clear(100 + half - 0.05, 0, 0.6)).toBe(false);
    expect(flat(0).clear(100 + half + 0.05, 0, 0.6)).toBe(true);
  });

  it('is the strip the road is drawn as, corner for corner, mitred round a bend', () => {
    // A road at the ground turning left square at (50, 0), and its strip as it is drawn.
    const e = road(0, 0, 0, 50, 0, 0, 50, 50, 0);
    const paving = pavingOf([e]);
    const strip = new MeshBuilder();
    ribbon(strip, e.pts, 3, roadWidth(e), [1, 1, 1]);
    const at = strip.build().getAttribute('position');
    expect(at.count).toBe(6);
    for (let k = 0; k < at.count; k += 1) {
      const [x, y] = [at.getX(k), -at.getZ(k)];
      // Every corner of it is paving, and a little beyond it, away from the road's line, is not.
      expect(paving.clear(x, y, 0.6), `${x}, ${y}`).toBe(false);
      const away = Math.hypot(x - e.pts[3 * Math.floor(k / 2)], y - e.pts[3 * Math.floor(k / 2) + 1]);
      const [ox, oy] = [(x - e.pts[3 * Math.floor(k / 2)]) / away, (y - e.pts[3 * Math.floor(k / 2) + 1]) / away];
      if (k === 0 || k === 1 || k === 4 || k === 5) continue;
      expect(paving.clear(x + ox * 0.01, y + oy * 0.01, 0.6), `${x}, ${y}`).toBe(true);
    }
    // The outside of the bend is mitred out to half the width from each side: well beyond the
    // half-circle round the corner of the line.
    const corner = [50 + half, -half];
    expect(paving.clear(50 + 0.95 * half, -0.95 * half, 0.6)).toBe(false);
    expect(Math.hypot(0.95 * half, 0.95 * half)).toBeGreaterThan(half * 1.3);
    expect(paving.clear(corner[0] + 0.05, corner[1] - 0.05, 0.6)).toBe(true);
    const [cut] = paving.cuts(40, -10, 60, 10, 0.6, 0.6).filter((c) => inside(c, 50 + 0.95 * half, -0.95 * half));
    expect(cut).toBeDefined();
  });

  it('cuts a floor where a ramp passes up through it, between the heights too near it, square across the road', () => {
    // Up 12 m over 120 m, its running surface from the ground to 12.12 m: too near a floor at 7.2 m
    // where the surface is over 2.7 m and the line under 10.9 m.
    const ramp = pavingOf([road(0, 0, 0, 120, 0, 12)]);
    const [from, to] = [((7.2 - UNDER_FLOOR) / (12 + DECK_LIFT)) * 120, ((7.2 + OVER_FLOOR) / 12) * 120];
    expect(ramp.clear(from - 0.05, 0, 7.2)).toBe(true);
    expect(ramp.clear(from + 0.05, 0, 7.2)).toBe(false);
    expect(ramp.clear(to - 0.05, 0, 7.2)).toBe(false);
    expect(ramp.clear(to + 0.05, 0, 7.2)).toBe(true);
    // Drawn as two triangles, it is cut as two, which together are the stretch between.
    const cuts = ramp.cuts(-10, -10, 130, 10, 7.2, 7.2);
    expect(cuts.length).toBe(2);
    for (const cut of cuts) expect(twiceArea(cut)).toBeGreaterThan(0);
    const xs = cuts.flat().filter((_, k) => k % 2 === 0), ys = cuts.flat().filter((_, k) => k % 2 === 1);
    expect(Math.min(...xs)).toBeCloseTo(from, 6);
    expect(Math.max(...xs)).toBeCloseTo(to, 6);
    expect(Math.min(...ys)).toBeCloseTo(-half, 6);
    expect(Math.max(...ys)).toBeCloseTo(half, 6);
    expect(cuts.reduce((sum, c) => sum + twiceArea(c) / 2, 0)).toBeCloseTo((to - from) * 2 * half, 6);
    // A floor between 7.2 m and 12.2 m is too near more of it.
    const both = ramp.cuts(-10, -10, 130, 10, 7.2, 12.2);
    expect(Math.max(...both.flat().filter((_, k) => k % 2 === 0))).toBeGreaterThan(to);
  });

  it('keeps its margin all round the part of a ramp too near it, along the road as across it', () => {
    // The ramp's surface comes within 4.5 m of a floor at 7.2 m `from` metres along it: a floor that
    // keeps a margin off the paving stops that much short of there, on the road's line as at its sides.
    const ramp = pavingOf([road(0, 0, 0, 120, 0, 12)]);
    const [from, to] = [((7.2 - UNDER_FLOOR) / (12 + DECK_LIFT)) * 120, ((7.2 + OVER_FLOOR) / 12) * 120];
    for (const margin of [FLOOR_EDGE, EDGE_GLASS, 1.25, 2]) {
      expect(ramp.clear(from - margin + 0.01, 0, 7.2, margin), `${margin}`).toBe(false);
      expect(ramp.clear(from - margin - 0.01, 0, 7.2, margin), `${margin}`).toBe(true);
      expect(ramp.clear(to + margin - 0.01, 0, 7.2, margin), `${margin}`).toBe(false);
      expect(ramp.clear(to + margin + 0.01, 0, 7.2, margin), `${margin}`).toBe(true);
      expect(ramp.clear(60, half + margin - 0.01, 7.2, margin), `${margin}`).toBe(false);
      expect(ramp.clear(60, half + margin + 0.01, 7.2, margin), `${margin}`).toBe(true);
      // And round the corner where the part too near begins.
      const [cx, cy] = [from - margin * Math.SQRT1_2, -half - margin * Math.SQRT1_2];
      expect(ramp.clear(cx + 0.01, cy + 0.01, 7.2, margin), `${margin}`).toBe(false);
      expect(ramp.clear(cx - 0.01, cy - 0.01, 7.2, margin), `${margin}`).toBe(true);
      // The outlines of where it is not clear reach as far, and no more than the sides they are grown by.
      const xs = ramp.cuts(-10, -10, 130, 10, 7.2, 7.2, margin).flat().filter((_, k) => k % 2 === 0);
      expect(Math.min(...xs)).toBeLessThanOrEqual(from - margin + 1e-9);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(from - margin * GROWN - 1e-9);
    }
  });

  it('holds every point a floor is not clear at inside its outlines, and only those but for a fiftieth of the margin', () => {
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
        if (within && clear) expect(paving.clear(x, y, 6, margin * GROWN + 1e-6), `${x}, ${y}`).toBe(false);
        if (!within) out += 1;
      }
      expect(out).toBeGreaterThan(5000);
    }
  });

  it('paves a road with a point given twice as one with it once', () => {
    const [once, twice] = [pavingOf([road(0, 0, 0, 50, 0, 0, 100, 0, 0)]), pavingOf([road(0, 0, 0, 50, 0, 0, 50, 0, 0, 100, 0, 0)])];
    for (const [x, y] of points(5000, -10, -10, 110, 10)) {
      for (const margin of [0, 0.3]) expect(twice.clear(x, y, 0.6, margin), `${x}, ${y}`).toBe(once.clear(x, y, 0.6, margin));
    }
    // And a floor cut round it keeps what it keeps of one round the other, once.
    const floor = [10, -20, 90, -20, 90, 20, 10, 20];
    const area = (cuts: number[][]): number => minusConvex(floor, cuts).reduce((sum, p) => sum + twiceArea(p) / 2, 0);
    const kept = area(once.cuts(10, -20, 90, 20, 0.6, 0.6, FLOOR_EDGE));
    expect(kept).toBeCloseTo(80 * 40 - 80 * 2 * (half + FLOOR_EDGE), 6);
    expect(area(twice.cuts(10, -20, 90, 20, 0.6, 0.6, FLOOR_EDGE))).toBeCloseTo(kept, 6);
  });
});

describe('the glass along a floor’s edge where a road runs through it', () => {
  const half = roadWidth(road()) / 2;
  const box = (x0: number, x1: number) => ({ outer: [x0, -20, x1, -20, x1, 20, x0, 20] });

  it('stands along both sides of the road, off its paving, within the floor and across a sliver between two buildings, and nowhere the floor is clear or not there', () => {
    // A road at the ground along y = 0 through two buildings side by side with 0.2 m between them.
    const paving = pavingOf([road(-50, 0, 0, 150, 0, 0)]);
    const level = (h: number, floorAt = (_x: number, _y: number): boolean => true): RoadsideLevel => ({ floor: 'arrivals', outlines: [box(0, 50), box(50.2, 100)], heights: [h], heightAt: () => h, floorAt });
    const glass = roadsideGlass(paving, [level(0.6)]);
    expect(glass.length).toBe(2);
    for (const { pts, h } of glass) {
      expect(h).toBe(0.6);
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

  it('stands all along each side, once, however the road is given: whole, split at a point, as two roads, or twice', () => {
    const level: RoadsideLevel = { floor: 'arrivals', outlines: [box(0, 100)], heights: [0.6], heightAt: () => 0.6, floorAt: () => true };
    const ways = {
      whole: [road(-50, 0, 0, 150, 0, 0)],
      'split at a point': [road(-50, 0, 0, 50, 0, 0, 150, 0, 0)],
      'as two roads': [road(-50, 0, 0, 50, 0, 0), road(50, 0, 0, 150, 0, 0)],
      twice: [road(-50, 0, 0, 150, 0, 0), road(-50, 0, 0, 150, 0, 0)],
    };
    for (const [way, roads] of Object.entries(ways)) {
      const glass = roadsideGlass(pavingOf(roads), [level]);
      for (const side of [-1, 1]) {
        // The stretches of glass along this side, from west to east.
        const along = glass.filter((w) => Math.sign(w.pts[1]) === side).map((w) => {
          expect(Math.abs(w.pts[1]), way).toBeCloseTo(half + EDGE_GLASS, 9);
          expect(w.pts[3], way).toBeCloseTo(w.pts[1], 9);
          return [Math.min(w.pts[0], w.pts[2]), Math.max(w.pts[0], w.pts[2])];
        }).sort((p, q) => p[0] - q[0]);
        expect(along.length, way).toBeGreaterThan(0);
        expect(along[0][0], way).toBeCloseTo(0, 9);
        expect(along[along.length - 1][1], way).toBeCloseTo(100, 9);
        for (let k = 1; k < along.length; k += 1) expect(Math.abs(along[k][0] - along[k - 1][1]), `${way}: ${along.map((s) => s.map((v) => v.toFixed(6)).join('–')).join(', ')}`).toBeLessThan(1e-6);
      }
      // Nothing else: no glass across the road where it is split or given twice.
      expect(glass.every((w) => Math.abs(Math.abs(w.pts[1]) - half - EDGE_GLASS) < 1e-6), way).toBe(true);
    }
  });

  it('stands round the end of a road that ends in the floor, unbroken and off its paving all round', () => {
    // A road that comes in across the floor's west side and ends in the middle of it, straight, and
    // with a bend, at no round angle: the outline round its end has a side along its strip's.
    const level: RoadsideLevel = { floor: 'arrivals', outlines: [box(0, 100)], heights: [0.6], heightAt: () => 0.6, floorAt: () => true };
    for (const roads of [[road(-50, -7.31, 0, 50.37, 3.17, 0)], [road(-50, -7.31, 0, 30.11, 0.53, 0, 50.37, 8.29, 0)]]) {
      const paving = pavingOf(roads);
      const glass = roadsideGlass(paving, [level]);
      // Every end of a piece but the two on the floor's west side is the end of another.
      const ends = glass.flatMap((w) => [[w.pts[0], w.pts[1]], [w.pts[w.pts.length - 2], w.pts[w.pts.length - 1]]]);
      const loose = ends.filter(([x, y]) => ends.filter(([u, v]) => Math.hypot(u - x, v - y) < 1e-6).length < 2);
      expect(loose.map(([x, y]) => [+x.toFixed(6) + 0, Math.sign(y)]).sort((p, q) => p[1] - q[1])).toEqual([[0, -1], [0, 1]]);
      // Off the paving by its margin, and by no more than the sixteen sides it is grown by stand off the circle.
      let length = 0;
      for (const { pts } of glass) {
        for (let k = 0; k + 3 < pts.length; k += 2) {
          length += Math.hypot(pts[k + 2] - pts[k], pts[k + 3] - pts[k + 1]);
          for (let f = 0; f <= 1; f += 0.125) {
            const [x, y] = [pts[k] + (pts[k + 2] - pts[k]) * f, pts[k + 1] + (pts[k + 3] - pts[k + 1]) * f];
            expect(paving.clear(x, y, 0.6, EDGE_GLASS * (1 - 1e-6)), `${x}, ${y}`).toBe(true);
            expect(paving.clear(x, y, 0.6, EDGE_GLASS * GROWN * (1 + 1e-6)), `${x}, ${y}`).toBe(false);
          }
        }
      }
      // Along both sides and round the end: about twice the road's length in the floor and half way round it.
      expect(length).toBeGreaterThan(2 * 50 + Math.PI * (half + EDGE_GLASS) * 0.95);
    }
  });

  it('stands at the height of the floor it was made for, where a level’s floor is at two', () => {
    // A road 3 m up, too near a floor at 0.6 m and one at 7.2 m, through a level at 0.6 m west of x = 50 and 7.2 m east of it.
    const paving = pavingOf([road(-50, 0, 3, 150, 0, 3)]);
    const heightAt = (x: number): number => (x < 50 ? 0.6 : 7.2);
    const glass = roadsideGlass(paving, [{ floor: 'departures', outlines: [box(0, 100)], heights: [0.6, 7.2], heightAt, floorAt: () => true }]);
    expect(new Set(glass.map((w) => w.h))).toEqual(new Set([0.6, 7.2]));
    for (const w of glass) for (let k = 0; k < w.pts.length; k += 2) expect(heightAt(w.pts[k])).toBe(w.h);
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
    // A cut with a corner given twice, a side of no length, takes the same.
    const area = (ps: number[][]): number => ps.reduce((sum, p) => sum + twiceArea(p) / 2, 0);
    expect(area(minusConvex(piece, [[3, 3, 6, 3, 6, 3, 6, 6, 3, 6]]))).toBeCloseTo(100 - 9, 9);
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

  it('gives the edge of outlines taken together: once where two share a side, not where they lie either side of it', () => {
    // Each side of a square, by its index: 0 along the bottom, 1 up the right, 2 along the top, 3 down the left.
    const sides = (cuts: number[][], c: number): [number, number][][] => [0, 1, 2, 3].map((i) => unionSide(cuts, c, i));
    // Side by side: the side between is inside them both.
    const [a, b] = [square(0, 0, 10, 10), square(10, 0, 20, 10)];
    expect(sides([a, b], 0)).toEqual([[[0, 1]], [], [[0, 1]], [[0, 1]]]);
    expect(sides([a, b], 1)).toEqual([[[0, 1]], [[0, 1]], [[0, 1]], []]);
    // The same twice: the first keeps it all, the second none.
    expect(sides([a, a], 0)).toEqual([[[0, 1]], [[0, 1]], [[0, 1]], [[0, 1]]]);
    expect(sides([a, a], 1)).toEqual([[], [], [], []]);
    // Overlapping along the bottom: the first keeps its side, the second what runs on beyond it.
    const d = square(5, 0, 15, 10);
    expect(unionSide([a, d], 0, 0)).toEqual([[0, 1]]);
    expect(unionSide([a, d], 1, 0)).toEqual([[0.5, 1]]);
    expect(unionSide([a, d], 0, 1)).toEqual([]);
    // A corner of an earlier one touching the middle of a side, from inside or from outside: the
    // side is kept whole, as the outline round a road's end is where its strip's corner meets it.
    const within = [4, 3, 10, 5, 4, 7];
    const beyond = [10, 5, 16, 2, 16, 8];
    expect(unionSide([within, a], 1, 1)).toEqual([[0, 1]]);
    expect(unionSide([beyond, a], 1, 1)).toEqual([[0, 1]]);
    expect([0, 1, 2].map((i) => unionSide([beyond, a], 0, i))).toEqual([[[0, 1]], [[0, 1]], [[0, 1]]]);
    // A strip, and the outline round its end, one side of which runs along the strip's side from
    // its corner and on past its end; turned and moved off, so that their sides are along each
    // other's only to within a rounding. The earlier keeps what they share, and the other what runs on.
    const [cos, sin] = [Math.cos(0.7), Math.sin(0.7)];
    const place = (ring: number[]): number[] => ring.map((_, k) => (k % 2 ? ring[k - 1] * sin + ring[k] * cos - 89.01 : ring[k] * cos - ring[k + 1] * sin + 1234.567));
    const strip = place(square(0, -2, 10, 2));
    const far = 2 / Math.cos(Math.PI / 8);
    const end = place(Array.from({ length: 16 }, (_, k) => (k % 2 ? far * Math.sin(((k - 1) / 2 + 0.5) * (Math.PI / 4)) : 10 + far * Math.cos((k / 2 + 0.5) * (Math.PI / 4)))));
    const near = (got: [number, number][], want: [number, number][]): void => {
      expect(got.length, JSON.stringify(got)).toBe(want.length);
      got.forEach(([s, e], k) => {
        expect(s).toBeCloseTo(want[k][0], 6);
        expect(e).toBeCloseTo(want[k][1], 6);
      });
    };
    // How far along the strip's side, from its corner, the outline round its end runs: a tenth of 2 tan(π/8).
    const along = (2 * Math.tan(Math.PI / 8)) / 10;
    near(unionSide([strip, end], 1, 1), [[0, 0.5]]);
    near(unionSide([strip, end], 0, 2), [[0, 1]]);
    near(unionSide([strip, end], 0, 1), []);
    near(unionSide([end, strip], 0, 1), [[0, 1]]);
    near(unionSide([end, strip], 1, 2), [[along, 1]]);
  });
});
