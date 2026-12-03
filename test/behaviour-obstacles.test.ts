// The index walkers ask, at every step, whether their way crosses something they keep clear of
// (src/sim/behaviour/walking/obstacles.ts). It was made over on 1 December to ask less of the machine (a
// fifth of a day of people was spent in it), so what it answers is held here against asking every
// segment in turn, the plain way. Bound: the index and its rule for what crossing is; what is put
// in it, and what walkers do about the answer, test/doorways.test.ts and test/walking-clear.test.ts.

import { describe, expect, it } from 'vitest';
import { Rng } from '../src/sim/rng.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';

type Segment = [number, number, number, number];

/** Which side of the line from p to q the point r is on, as twice the triangle's area. */
const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => (qx - px) * (ry - py) - (qy - py) * (rx - px);
/** Whether the way from a to b goes through the segment: its ends on either side of the way's line, and the way's ends not both on one side of it. */
const through = ([cx, cy, dx, dy]: Segment, ax: number, ay: number, bx: number, by: number): boolean => {
  const [d1, d2, d3, d4] = [side(cx, cy, dx, dy, ax, ay), side(cx, cy, dx, dy, bx, by), side(ax, ay, bx, by, cx, cy), side(ax, ay, bx, by, dx, dy)];
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && !((d3 > 1e-9 && d4 > 1e-9) || (d3 < -1e-9 && d4 < -1e-9));
};

describe('the obstacles walkers keep clear of, as an index', () => {
  it('answers as asking every segment in turn would, for short ways and long, on the ground it covers and off it', () => {
    const rng = new Rng(11);
    const segments: Segment[] = [];
    const obstacles = new Obstacles();
    // Furniture's sides and walls: short and long, either side of the origin.
    for (let i = 0; i < 500; i += 1) {
      const [x, y, turn, long] = [rng.range(-70, 90), rng.range(-90, 70), rng.range(0, 2 * Math.PI), rng.next() < 0.8 ? rng.range(0.3, 3) : rng.range(3, 40)];
      segments.push([x, y, x + Math.cos(turn) * long, y + Math.sin(turn) * long]);
      obstacles.add(...segments[i]);
    }
    const wrong: string[] = [];
    let crossing = 0;
    const ask = (ax: number, ay: number, bx: number, by: number): void => {
      const plain = segments.some((s) => through(s, ax, ay, bx, by));
      if (plain) crossing += 1;
      if (obstacles.crosses(ax, ay, bx, by) !== plain) wrong.push(`${ax},${ay} to ${bx},${by}: ${plain ? 'crosses' : 'clear'} asked plainly`);
    };
    for (let i = 0; i < 30_000; i += 1) {
      // A walker's step, a look across a hall, and ways that begin or end off the ground the index covers.
      const reach = i % 3 === 0 ? 1.5 : i % 3 === 1 ? 12 : 80;
      const wide = i % 5 === 0 ? 260 : 90;
      const [x, y, turn] = [rng.range(-wide, wide), rng.range(-wide, wide), rng.range(0, 2 * Math.PI)];
      const long = rng.range(0.05, reach);
      ask(x, y, x + Math.cos(turn) * long, y + Math.sin(turn) * long);
    }
    // Across every segment at its middle and by each end, so that no bucket holding one goes unasked, the outermost least of all.
    for (const [x1, y1, x2, y2] of segments) {
      const long = Math.hypot(x2 - x1, y2 - y1);
      const [ux, uy] = [(x2 - x1) / long, (y2 - y1) / long];
      for (const along of [0.02, 0.5, 0.98]) {
        const [mx, my] = [x1 + (x2 - x1) * along, y1 + (y2 - y1) * along];
        ask(mx + uy * 0.4, my - ux * 0.4, mx - uy * 0.4, my + ux * 0.4);
      }
    }
    // Along the grid's own lines and through its corners, where a bucket begins and ends.
    for (let i = -24; i <= 24; i += 1) {
      ask(i * 4, -100, i * 4, 100);
      ask(-100, i * 4, 100, i * 4);
      ask(i * 4 - 0.5, i * 4 - 0.5, i * 4 + 0.5, i * 4 + 0.5);
    }
    expect(wrong).toEqual([]);
    expect(crossing).toBeGreaterThan(4000);
    expect(crossing).toBeLessThan(25_000);
  });

  it('answers the same whatever the size of its buckets, which is how quickly it answers, not what', () => {
    const rng = new Rng(12);
    const indexes = [0.7, 4, 33].map((size) => new Obstacles(size));
    for (let i = 0; i < 300; i += 1) {
      const [x, y, turn, long] = [rng.range(-40, 40), rng.range(-40, 40), rng.range(0, 2 * Math.PI), rng.range(0.3, 12)];
      for (const index of indexes) index.add(x, y, x + Math.cos(turn) * long, y + Math.sin(turn) * long);
    }
    let [crossing, differ] = [0, 0];
    for (let i = 0; i < 5000; i += 1) {
      const [x, y, turn, long] = [rng.range(-50, 50), rng.range(-50, 50), rng.range(0, 2 * Math.PI), rng.range(0.05, i % 2 ? 2 : 30)];
      const answers = indexes.map((index) => index.crosses(x, y, x + Math.cos(turn) * long, y + Math.sin(turn) * long));
      if (answers.some((a) => a !== answers[0])) differ += 1;
      if (answers[0]) crossing += 1;
    }
    expect(differ).toBe(0);
    expect(crossing).toBeGreaterThan(500);
  });

  it('counts a way that ends on a segment or starts from one as not crossing it, and one through a corner where two meet as crossing', () => {
    const obstacles = new Obstacles();
    obstacles.add(0, 0, 4, 0);
    obstacles.add(4, 0, 4, 4);
    expect(obstacles.crosses(2, -1, 2, 1)).toBe(true);
    // From either side, to it and from it.
    expect(obstacles.crosses(2, -1, 2, 0)).toBe(false);
    expect(obstacles.crosses(2, 1, 2, 0)).toBe(false);
    expect(obstacles.crosses(2, 0, 2, 1)).toBe(false);
    expect(obstacles.crosses(2, 0, 2, -1)).toBe(false);
    expect(obstacles.crosses(2, 0.5, 3, 0.5)).toBe(false);
    // Out through the corner the two make.
    expect(obstacles.crosses(3, 1, 5, -1)).toBe(true);
    // Past the end of both.
    expect(obstacles.crosses(5, -1, 6, 1)).toBe(false);
  });

  it('knows a segment added after it was first asked, and answers clear with none at all', () => {
    const obstacles = new Obstacles();
    expect(obstacles.crosses(-5, 0, 5, 0)).toBe(false);
    obstacles.add(0, -1, 0, 1);
    expect(obstacles.crosses(-5, 0, 5, 0)).toBe(true);
    obstacles.add(-300, -1, -300, 1);
    expect(obstacles.crosses(-305, 0, -295, 0)).toBe(true);
    expect(obstacles.crosses(-5, 0, 5, 0)).toBe(true);
    expect(obstacles.crosses(-5, 3, 5, 3)).toBe(false);
  });
});
