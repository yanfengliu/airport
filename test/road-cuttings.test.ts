// Where the ground is opened over a road below it (src/shared/road-cuttings.ts), on made-up roads
// small enough to work the answer out by hand, and then on the map's own.

import { describe, expect, it } from 'vitest';
import { CUT_BELOW, CUT_MARGIN, MOUTH_REACH, MOUTH_SETBACK, ONE_FLOOR, cuttingFloors, cuttings, type Cuttings } from '../src/shared/road-cuttings.ts';
import { roadWidth } from '../src/shared/road-spec.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { roadsOf, type Way } from './helpers/small-roads.ts';

/** From this height a road is on a deck, as the renderer has it. */
const DECK = 0.6;
/** Half the paving of the made-up roads, each a tertiary road with a lane each way: 2 × 3.3 m of lanes and 2 × 0.5 m of shoulder. */
const HALF = 3.8;
/** And from the road's line to the wall of its cutting. */
const SIDE = HALF + CUT_MARGIN;

interface Wall {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  top: number;
  length: number;
  /** Its middle. */
  x: number;
  y: number;
  foot: number;
}

interface Mouth {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  half: number;
  top: number;
}

const wallsOf = (cut: Cuttings): Wall[] => {
  const out: Wall[] = [];
  for (let i = 0; i < cut.walls.length; i += 7) {
    const [ax, ay, az, bx, by, bz, top] = cut.walls.slice(i, i + 7);
    out.push({ ax, ay, az, bx, by, bz, top, length: Math.hypot(bx - ax, by - ay), x: (ax + bx) / 2, y: (ay + by) / 2, foot: (az + bz) / 2 });
  }
  return out;
};

const mouthsOf = (cut: Cuttings): Mouth[] => {
  const out: Mouth[] = [];
  for (let i = 0; i < cut.mouths.length; i += 7) {
    const [x, y, z, dx, dy, half, top] = cut.mouths.slice(i, i + 7);
    out.push({ x, y, z, dx, dy, half, top });
  }
  return out;
};

const total = (walls: readonly Wall[]): number => walls.reduce((sum, w) => sum + w.length, 0);
/** The walls along the line x = `x`, or y = `y`: both ends on it. */
const alongX = (walls: readonly Wall[], x: number): Wall[] => walls.filter((w) => Math.abs(w.ax - x) < 0.01 && Math.abs(w.bx - x) < 0.01);
const alongY = (walls: readonly Wall[], y: number): Wall[] => walls.filter((w) => Math.abs(w.ay - y) < 0.01 && Math.abs(w.by - y) < 0.01);

/** Whether a place is on one of the triangles of x and y, six numbers each. */
const onOne = (tris: readonly number[], x: number, y: number): boolean => {
  for (let i = 0; i < tris.length; i += 6) {
    const side = (k: number): number => {
      const [x0, y0, x1, y1] = [tris[i + k * 2], tris[i + k * 2 + 1], tris[i + ((k + 1) % 3) * 2], tris[i + ((k + 1) % 3) * 2 + 1]];
      return (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0);
    };
    const [a, b, c] = [side(0), side(1), side(2)];
    if ((a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0)) return true;
  }
  return false;
};

/**
 * What is wrong with the walls, if anything: each is to have its own floor at its foot on the left
 * of the way it is given, no floor at its foot or lower on the right, and its top at the lowest
 * floor above it there, or at the ground.
 */
const wrongWalls = (walls: readonly Wall[], floors: (x: number, y: number) => number[]): string[] => {
  const wrong: string[] = [];
  for (const w of walls) {
    const [ux, uy] = [(w.bx - w.ax) / w.length, (w.by - w.ay) / w.length];
    const say = (what: string): void => void wrong.push(`${what} at (${w.x.toFixed(1)}, ${w.y.toFixed(1)}, ${w.foot.toFixed(2)}) top ${w.top.toFixed(2)}`);
    if (!(w.top > w.foot && w.top <= 0)) say('no height');
    if (!floors(w.x - uy * 0.1, w.y + ux * 0.1).some((z) => Math.abs(z - w.foot) < 0.05)) say('no floor inside');
    const outside = floors(w.x + uy * 0.05, w.y - ux * 0.05);
    const others = outside.filter((z) => z > w.foot + ONE_FLOOR);
    if (others.length < outside.length) say('floor at its foot outside');
    const least = others.length ? Math.min(0, ...others) : 0;
    if (Math.abs(w.top - least) > 0.05) say(`top is not ${least.toFixed(2)}`);
  }
  return wrong;
};

const made = (ways: readonly Way[]): { cut: Cuttings; walls: Wall[]; mouths: Mouth[]; floors: (x: number, y: number) => number[] } => {
  const cut = cuttings(roadsOf(ways, 12), DECK);
  return { cut, walls: wallsOf(cut), mouths: mouthsOf(cut), floors: cuttingFloors(cut) };
};

describe('a road that dips below the ground and comes up again', () => {
  // Level for 100 m, down at 5.5% to 5.5 m below the ground, level for 100 m, and up again.
  const height = (x: number): number => (x < 100 ? 0 : x < 200 ? -0.055 * (x - 100) : x < 300 ? -5.5 : x < 400 ? -0.055 * (400 - x) : 0);
  const { cut, walls, mouths, floors } = made([{ pts: [0, 100, 200, 300, 400, 500].map((x) => [x, 0, height(x)]) }]);

  it('is in a cutting from where it goes below the ground to where it comes up, as wide as its paving and a margin', () => {
    expect(floors(250, 0)[0]).toBeCloseTo(-5.5, 6);
    expect(floors(150, 0)[0]).toBeCloseTo(-2.75, 6);
    expect(floors(150, SIDE - 0.1)[0]).toBeCloseTo(-2.75, 6);
    expect(floors(150, -(SIDE - 0.1))[0]).toBeCloseTo(-2.75, 6);
    expect(floors(150, SIDE + 0.1)).toEqual([]);
    expect(floors(150, -(SIDE + 0.1))).toEqual([]);
    // It is CUT_BELOW down 0.36 m past the top of each slope: the cutting begins there.
    expect(floors(99, 0)).toEqual([]);
    expect(floors(100.2, 0)).toEqual([]);
    expect(floors(100.6, 0)[0]).toBeCloseTo(-0.033, 3);
    expect(floors(399.4, 0)[0]).toBeCloseTo(-0.033, 3);
    expect(floors(399.8, 0)).toEqual([]);
    expect(floors(401, 0)).toEqual([]);
  });

  it('has a wall up each side from the road to the ground, the cutting on the left of the way the wall is given, and none across its ends', () => {
    expect(walls.length).toBeGreaterThan(500);
    for (const w of walls) {
      expect(w.top).toBe(0);
      expect(Math.abs(w.ay)).toBeCloseTo(SIDE, 6);
      expect(w.by).toBeCloseTo(w.ay, 6);
      expect(w.az).toBeCloseTo(height(w.ax), 6);
      expect(w.bz).toBeCloseTo(height(w.bx), 6);
      // On the side to the right of the road the wall is given the way the road goes, and on the left the other way.
      expect(Math.sign(w.bx - w.ax)).toBe(w.ay < 0 ? 1 : -1);
    }
    const from = 100 + CUT_BELOW / 0.055;
    expect(total(alongY(walls, -SIDE))).toBeCloseTo(400 - from - (from - 100), 3);
    expect(total(alongY(walls, SIDE))).toBeCloseTo(400 - from - (from - 100), 3);
    // As much wall as the road is deep, each side: 5.5 m for 100 m and half that down each slope of 100 m.
    const area = walls.reduce((sum, w) => sum + w.length * (w.top - w.foot), 0);
    expect(area).toBeGreaterThan(2 * 1100 - 0.1);
    expect(area).toBeLessThan(2 * 1100);
  });

  it('has no tunnel mouth, and nothing over it', () => {
    expect(mouths).toEqual([]);
    expect(cut.over).toEqual([]);
  });

  it('has a floor that is the road itself, all of it below the ground', () => {
    for (let i = 0; i < cut.floor.length; i += 3) {
      expect(cut.floor[i + 2]).toBeCloseTo(height(cut.floor[i]), 6);
      expect(cut.floor[i + 2]).toBeLessThanOrEqual(-CUT_BELOW + 1e-9);
      expect(Math.abs(cut.floor[i + 1])).toBeCloseTo(SIDE, 6);
    }
    // Counter-clockwise from above, every triangle of it.
    for (let i = 0; i < cut.floor.length; i += 9) {
      const f = cut.floor;
      expect((f[i + 3] - f[i]) * (f[i + 7] - f[i + 1]) - (f[i + 4] - f[i + 1]) * (f[i + 6] - f[i])).toBeGreaterThan(0);
    }
  });
});

describe('a road that ends below the ground', () => {
  it('has a wall across its end', () => {
    const { walls } = made([{ pts: [[0, 0, 0], [100, 0, -5.5]] }]);
    const across = alongX(walls, 100);
    expect(total(across)).toBeCloseTo(2 * SIDE, 6);
    for (const w of across) {
      expect(w.top).toBe(0);
      expect(w.foot).toBeCloseTo(-5.5, 6);
      // The cutting is to the left of it: it is given going up the page.
      expect(w.by).toBeGreaterThan(w.ay);
    }
  });
});

describe('two roads that part below the ground at one level', () => {
  // One road 5 m down for 100 m, and then one straight on and one off to the left by 21.8 degrees (40 m in 100).
  const { walls, floors } = made([
    { pts: [[0, 0, -5], [100, 0, -5]] },
    { pts: [[100, 0, -5], [200, 0, -5]] },
    { pts: [[100, 0, -5], [200, 40, -5]] },
  ]);

  it('are in one cutting: no wall stands between them until they are apart', () => {
    // The left edge of the road straight on is inside the other's cutting until the two edges
    // cross, 23.0 m on: 2 × SIDE across at the tangent of half 21.8 degrees.
    const inner = alongY(walls, SIDE).filter((w) => w.x > 100);
    const first = Math.min(...inner.map((w) => Math.min(w.ax, w.bx)));
    expect(first).toBeGreaterThan(122);
    expect(first).toBeLessThan(124);
    expect(total(inner)).toBeGreaterThan(200 - 124);
    expect(total(inner)).toBeLessThan(200 - 122);
    for (const w of walls) expect(w.top).toBe(0);
    // And where both are, the floor of each is at the one height.
    expect(floors(110, 3)).toHaveLength(1);
    expect(floors(110, 3)[0]).toBeCloseTo(-5, 6);
  });

  it('have as much wall as the outline of the two together is long', () => {
    // Three ends of 8.8 m; the right side of the road and of the one straight on, 200 m; the left
    // side of the road up to the branch, 99.3 m; the left of the one straight on from where the
    // branch is clear of it, 77.0 m; the right of the branch from there, 84.7 m of its 107.7; and
    // the left of the branch, 107.0 m. A wall between the two would be 46 m more.
    const all = total(walls);
    expect(all).toBeGreaterThan(594.4 - 2.5);
    expect(all).toBeLessThan(594.4 + 2.5);
  });
});

describe('roads that meet at an angle below the ground', () => {
  // A road 5 m down that turns 45 degrees to the left at a node.
  const { walls, floors } = made([
    { pts: [[-100, 0, -5], [0, 0, -5]] },
    { pts: [[0, 0, -5], [70.7, 70.7, -5]] },
  ]);

  it('have the floor filled out between their ends', () => {
    // On the outside of the bend, 3.5 m from the node and midway between the two roads' ends:
    // past the end of the one and short of the start of the other.
    const [x, y] = [3.5 * Math.cos((-67.5 * Math.PI) / 180), 3.5 * Math.sin((-67.5 * Math.PI) / 180)];
    expect(floors(x, y)).toHaveLength(1);
    expect(floors(x, y)[0]).toBeCloseTo(-5, 6);
    // And not further out than the line from the corner of one end to the corner of the other, 4.07 m from the node there.
    expect(floors((x * 4.2) / 3.5, (y * 4.2) / 3.5)).toEqual([]);
  });

  it('have a wall round the outside of that, corner to corner, and none across the ends where they meet', () => {
    const corner = [SIDE * Math.SQRT1_2, -SIDE * Math.SQRT1_2];
    const chord = walls.filter((w) => w.x > 0.01 && w.x < corner[0] - 0.01 && w.y < -3);
    expect(total(chord)).toBeCloseTo(Math.hypot(corner[0], corner[1] + SIDE), 6);
    for (const w of chord) expect(w.top).toBe(0);
    // Nothing stands inside the bend: no wall's middle is nearer the node than the corners are, bar the chord, 4.07 m off.
    for (const w of walls) expect(Math.hypot(w.x, w.y)).toBeGreaterThan(4);
  });
});

describe('a deep road with a shallow one crossing over it, both below the ground', () => {
  // One 6.5 m down along the page, and one a metre down across it, with no node where they cross.
  const { walls, floors } = made([
    { pts: [[0, 0, -6.5], [200, 0, -6.5]] },
    { pts: [[100, -100, -1], [100, 100, -1]] },
  ]);
  const deep = [...alongY(walls, SIDE), ...alongY(walls, -SIDE)];
  const shallow = [...alongX(walls, 100 + SIDE), ...alongX(walls, 100 - SIDE)];

  it('has its wall up to the shallow road\'s floor under that, and to the ground elsewhere', () => {
    expect(total(deep)).toBeCloseTo(400, 6);
    for (const w of deep) {
      expect(w.foot).toBeCloseTo(-6.5, 6);
      if (Math.abs(w.x - 100) < SIDE - 1) expect(w.top).toBeCloseTo(-1, 6);
      if (Math.abs(w.x - 100) > SIDE + 1) expect(w.top).toBe(0);
    }
    expect(deep.filter((w) => w.top < -0.5).length).toBeGreaterThanOrEqual(2 * 7);
  });

  it('leaves the shallow road with no wall where the deep one is open beside it', () => {
    for (const w of shallow) {
      expect(Math.abs(w.y)).toBeGreaterThan(SIDE - 1);
      expect(w.top).toBe(0);
      expect(w.foot).toBeCloseTo(-1, 6);
    }
    expect(total(shallow)).toBeGreaterThan(2 * (200 - 2 * SIDE) - 2.1);
    expect(total(shallow)).toBeLessThan(2 * (200 - 2 * SIDE) + 2.1);
  });

  it('has both floors where they cross', () => {
    expect(floors(100, 0).map((z) => Math.round(z * 10) / 10)).toEqual([-6.5, -1]);
    expect(floors(50, 0).map((z) => Math.round(z * 10) / 10)).toEqual([-6.5]);
    expect(floors(100, 50).map((z) => Math.round(z * 10) / 10)).toEqual([-1]);
  });

  const crossedAt = (z: number): Wall[] => made([{ pts: [[0, 0, -6.5], [200, 0, -6.5]] }, { pts: [[100, -100, z], [100, 100, z]] }]).walls;

  it('counts floors a kerb\'s height apart as one floor, with no wall between', () => {
    // 35 cm up, and 35 cm down.
    for (const z of [-6.15, -6.85]) {
      const stepped = crossedAt(z);
      // The lower one's wall is not there where the other is; the higher one's is not there either.
      for (const w of [...alongY(stepped, SIDE), ...alongY(stepped, -SIDE)]) expect(Math.abs(w.x - 100)).toBeGreaterThan(SIDE - 1);
      for (const w of [...alongX(stepped, 100 + SIDE), ...alongX(stepped, 100 - SIDE)]) expect(Math.abs(w.y)).toBeGreaterThan(SIDE - 1);
    }
  });

  it('counts floors half a metre apart or more as two: the lower one keeps its wall under the other, that far up', () => {
    for (const z of [-6, -5.5, -3]) {
      const stepped = crossedAt(z);
      const under = [...alongY(stepped, SIDE), ...alongY(stepped, -SIDE)].filter((w) => Math.abs(w.x - 100) < SIDE - 1);
      expect(total(under), `the other at ${z}`).toBeGreaterThan(2 * (2 * SIDE - 2) - 2.1);
      for (const w of under) expect(w.top, `the other at ${z}`).toBeCloseTo(z, 6);
    }
  });
});

describe('a road whose cutting lies on itself', () => {
  it('has no wall on its own floor where it turns tighter than its cutting is wide', () => {
    // 5 m down: east for 60 m, a quarter turn to the left on a radius of 2 m, and north for 60 m.
    // The inner edge of the way in and of the way out cross 2.4 m short of the turn, and what is
    // past that of each lies on the other's floor.
    const turn = Array.from({ length: 7 }, (_, k) => [2 * Math.sin((k * Math.PI) / 12), 2 - 2 * Math.cos((k * Math.PI) / 12), -5]);
    const { walls, floors } = made([{ pts: [[-60, 0, -5], ...turn, [2, 62, -5]] }]);
    expect(wrongWalls(walls, floors)).toEqual([]);
    // The two inner walls come to their corner, and stop there.
    const [inX, inY] = [2 - SIDE, SIDE];
    const inner = [...alongY(walls, inY).filter((w) => w.x < 0), ...alongX(walls, inX).filter((w) => w.y > 2)];
    for (const w of alongY(walls, inY)) expect(Math.max(w.ax, w.bx)).toBeLessThan(inX + 1.01);
    for (const w of alongX(walls, inX)) expect(Math.min(w.ay, w.by)).toBeGreaterThan(inY - 1.01);
    expect(total(inner)).toBeGreaterThan(2 * (60 + inX) - 2.1);
    expect(total(inner)).toBeLessThan(2 * (60 + inX) + 2.1);
    // All of it: the two ends, 8.8 m each; the outside, 60 m, a quarter of a circle of 6.4 m and
    // 60 m; and the inside, 57.6 m twice. The walls on its own floor would be 8.6 m more.
    expect(total(walls)).toBeGreaterThan(262.9 - 2.5);
    expect(total(walls)).toBeLessThan(262.9 + 2.5);
    // And the floor is whole across the turn.
    for (const [x, y] of [[0, 0], [2, 2], [-2, 4], [4, -2], [-2.3, 4.3], [5, 1]]) expect(floors(x, y)[0], `(${x}, ${y})`).toBeCloseTo(-5, 6);
  });

  it('is two floors where it winds round over itself: its wall below goes up to its own floor above, as to another road\'s', () => {
    // One road: east 8 m down, round to the left as it climbs, and back across its own start 2 m down.
    const { walls, floors } = made([{ pts: [[-60, 0, -8], [60, 0, -8], [120, 0, -7], [120, 80, -5], [0, 80, -3], [0, 30, -2], [0, -60, -2]] }]);
    expect(floors(0, 0).map((z) => Math.round(z * 10) / 10)).toEqual([-8, -2]);
    expect(wrongWalls(walls, floors)).toEqual([]);
    const below = [...alongY(walls, SIDE), ...alongY(walls, -SIDE)].filter((w) => w.foot < -7.9 && Math.abs(w.x) < SIDE - 1);
    expect(total(below)).toBeGreaterThan(2 * (2 * SIDE - 2) - 2.1);
    for (const w of below) expect(w.top).toBeCloseTo(-2, 6);
    // And above, no wall stands where the road below is open beside it.
    for (const w of [...alongX(walls, SIDE), ...alongX(walls, -SIDE)].filter((v) => v.foot > -2.1 && v.y < 30)) expect(Math.abs(w.y)).toBeGreaterThan(SIDE - 1);
  });
});

describe('a tunnel', () => {
  // Down to 6.5 m below the ground in 120 m, 100 m of tunnel, and up again.
  const down: Way = { pts: [[0, 0, 0], [120, 0, -6.5]] };
  const up = (from: number): Way => ({ pts: [[from, 0, -6.5], [from + 120, 0, 0]] });
  const tunnel = (from: number, to: number): Way => ({ pts: [[from, 0, -6.5], [to, 0, -6.5]], tunnel: true });

  it('has its mouth a few metres in from each end, in a wall across the cutting, and no cutting between the two', () => {
    const { walls, mouths, floors } = made([down, tunnel(120, 220), up(220)]);
    expect(mouths).toHaveLength(2);
    const [first, second] = mouths.sort((p, q) => p.x - q.x);
    for (const [mouth, x, into] of [[first, 120 + MOUTH_SETBACK, 1], [second, 220 - MOUTH_SETBACK, -1]] as const) {
      expect(mouth.x).toBeCloseTo(x, 6);
      expect(mouth.y).toBeCloseTo(0, 6);
      expect(mouth.z).toBeCloseTo(-6.5, 6);
      expect(mouth.dx).toBeCloseTo(into, 6);
      expect(mouth.dy).toBeCloseTo(0, 6);
      expect(mouth.half).toBeCloseTo(HALF, 6);
      expect(mouth.top).toBe(0);
      const across = alongX(walls, x);
      expect(total(across)).toBeCloseTo(2 * SIDE, 6);
      for (const w of across) {
        expect(w.top).toBe(0);
        expect(w.foot).toBeCloseTo(-6.5, 6);
        // The cutting is on the left of it: the open side, away from the tunnel.
        expect(Math.sign(w.by - w.ay)).toBe(into);
      }
    }
    expect(floors(122.9, 0)[0]).toBeCloseTo(-6.5, 6);
    expect(floors(123.1, 0)).toEqual([]);
    expect(floors(170, 0)).toEqual([]);
    expect(floors(216.9, 0)).toEqual([]);
    expect(floors(217.1, 0)[0]).toBeCloseTo(-6.5, 6);
  });

  it('gives each open end as a line, the way the tunnel goes, for its road to be laid there', () => {
    const lines = (ways: readonly Way[]): number[][] => made(ways).cut.ends.map((end) => end.pts.map((v) => Math.round(v * 1e6) / 1e6));
    // The tunnel is the second of the roads: three metres of it at its start, and three at its end.
    expect(made([down, tunnel(120, 220), up(220)]).cut.ends.map((end) => end.edge)).toEqual([1, 1]);
    expect(lines([down, tunnel(120, 220), up(220)])).toEqual([[120, 0, -6.5, 123, 0, -6.5], [217, 0, -6.5, 220, 0, -6.5]]);
    // Given the other way, its ends go that way.
    expect(lines([down, { pts: [[220, 0, -6.5], [120, 0, -6.5]], tunnel: true }, up(220)])).toEqual([[220, 0, -6.5, 217, 0, -6.5], [123, 0, -6.5, 120, 0, -6.5]]);
    // As far as the mouth is in: straight on past the end of a first piece shorter than that, and the two metres each end of a short tunnel.
    expect(lines([down, tunnel(120, 121), tunnel(121, 221), up(221)])).toEqual([[120, 0, -6.5, 123, 0, -6.5], [218, 0, -6.5, 221, 0, -6.5]]);
    expect(lines([down, tunnel(120, 126), up(126)])).toEqual([[120, 0, -6.5, 122, 0, -6.5], [124, 0, -6.5, 126, 0, -6.5]]);
    // And none where no open road comes.
    expect(made([tunnel(0, 100), tunnel(100, 200)]).cut.ends).toEqual([]);
    expect(made([down, tunnel(120, 220), tunnel(220, 320), up(320)]).cut.ends.map((end) => end.edge)).toEqual([1, 2]);
  });

  it('is opened only at an end that an open road comes to: not where one tunnel carries on as another', () => {
    const { mouths, floors } = made([down, tunnel(120, 220), tunnel(220, 320), up(320)]);
    expect(mouths.map((m) => Math.round(m.x * 1000) / 1000).sort((p, q) => p - q)).toEqual([123, 317]);
    for (let x = 124; x <= 316; x += 1) expect(floors(x, 0)).toEqual([]);
    // And tunnels that no open road comes to are not opened at all.
    expect(cuttings(roadsOf([tunnel(0, 100), tunnel(100, 200)], 12), DECK).floor).toEqual([]);
  });

  it('has its mouth as far in where the map gives it a first piece shorter than that: the open end carries straight on', () => {
    const { mouths } = made([down, tunnel(120, 121), tunnel(121, 221), up(221)]);
    expect(mouths.map((m) => Math.round(m.x * 1000) / 1000).sort((p, q) => p - q)).toEqual([123, 218]);
  });

  it('keeps a roof over its middle where it is short and open at both ends', () => {
    const { mouths, floors } = made([down, tunnel(120, 126), up(126)]);
    expect(mouths.map((m) => Math.round(m.x * 1000) / 1000).sort((p, q) => p - q)).toEqual([122, 124]);
    expect(floors(123, 0)).toEqual([]);
  });

  it('has its mouth further in where it leaves an open road at an angle: clear of that road\'s cutting', () => {
    // An open road through, up the page, and a tunnel off to the right at the node. Three metres
    // in, the mouth would stand inside the open road's cutting, which is 4.4 m to its edge.
    const { walls, mouths } = made([
      { pts: [[0, -100, -6.5], [0, 0, -6.5]] },
      { pts: [[0, 0, -6.5], [0, 100, -6.5]] },
      { pts: [[0, 0, -6.5], [100, 0, -6.5]], tunnel: true },
    ]);
    expect(mouths).toHaveLength(1);
    expect(mouths[0].x).toBeCloseTo(5, 6);
    expect(mouths[0].y).toBeCloseTo(0, 6);
    expect(mouths[0].dx).toBeCloseTo(1, 6);
    expect(total(alongX(walls, 5))).toBeCloseTo(2 * SIDE, 6);
    // The open road's own wall is not there across the way into the tunnel, and is there either side of it.
    const side = alongX(walls, SIDE);
    for (const w of side) expect(Math.abs(w.y)).toBeGreaterThan(SIDE - 1);
    expect(total(side)).toBeGreaterThan(200 - 2 * SIDE - 2.1);
    expect(total(side)).toBeLessThan(200 - 2 * SIDE + 2.1);
    expect(total(alongX(walls, -SIDE))).toBeCloseTo(200, 6);
  });

  it('has the floor filled out between an open road\'s end and its own where it leaves at an angle', () => {
    // An open road east to a node, and a tunnel on from it 45 degrees to the left.
    const { floors, mouths } = made([
      { pts: [[-100, 0, -6.5], [0, 0, -6.5]] },
      { pts: [[0, 0, -6.5], [70.7, 70.7, -6.5]], tunnel: true },
    ]);
    // On the outside of the bend, past the end of the one and short of the start of the other.
    const [x, y] = [3.5 * Math.cos((-67.5 * Math.PI) / 180), 3.5 * Math.sin((-67.5 * Math.PI) / 180)];
    expect(floors(x, y)).toHaveLength(1);
    expect(floors(x, y)[0]).toBeCloseTo(-6.5, 6);
    expect(floors((x * 4.2) / 3.5, (y * 4.2) / 3.5)).toEqual([]);
    expect(mouths).toHaveLength(1);
  });

  it('has its mouth no further in than MOUTH_REACH, whatever is in the way', () => {
    // A tunnel that leaves an open road at 5 degrees: it is not clear of that road's cutting for 100 m.
    const far = [200 * Math.cos((5 * Math.PI) / 180), 200 * Math.sin((5 * Math.PI) / 180)];
    const { floors, mouths, cut } = made([
      { pts: [[-100, 0, -6.5], [0, 0, -6.5]] },
      { pts: [[0, 0, -6.5], [200, 0, -6.5]] },
      { pts: [[0, 0, -6.5], [far[0], far[1], -6.5]], tunnel: true },
    ]);
    // On the tunnel's line and on the side away from the open road: opened for 24 m, and no further.
    const at = (s: number): number[] => floors((far[0] * s) / 200 - (far[1] / 200) * 4.3, (far[1] * s) / 200 + (far[0] / 200) * 4.3);
    expect(MOUTH_REACH).toBe(24);
    expect(at(23.5)).toHaveLength(1);
    expect(at(24.5)).toEqual([]);
    expect(cut.ends).toHaveLength(1);
    // And it is given no mouth there: a mouth is in a wall that stands all the way across, and half of this one would be in the open road.
    expect(mouths).toEqual([]);
  });

  it('has its mouth in a wall that goes up to a road crossing over it, where there is one', () => {
    // An open road a metre down crosses the line 2 m into the tunnel, over where the mouth stands.
    const { walls, mouths } = made([
      { pts: [[0, 0, -6.5], [120, 0, -6.5]] },
      tunnel(120, 220),
      { pts: [[122, -100, -1], [122, 100, -1]] },
    ]);
    expect(mouths).toHaveLength(1);
    expect(mouths[0].x).toBeCloseTo(123, 6);
    expect(mouths[0].top).toBeCloseTo(-1, 6);
    const across = alongX(walls, 123);
    expect(total(across)).toBeCloseTo(2 * SIDE, 6);
    for (const w of across) expect(w.top).toBeCloseTo(-1, 6);
  });
});

describe('a road on the ground that crosses over a cutting', () => {
  const deep: Way = { pts: [[0, 0, -6.5], [200, 0, -6.5]] };

  it('is given as what the ground is not to be opened under: its paving, where that lies over the cutting', () => {
    const { cut, walls } = made([deep, { pts: [[100, -100, 0], [100, 100, 0]] }]);
    expect(cut.over.length).toBeGreaterThan(0);
    for (let i = 0; i < cut.over.length; i += 6) {
      const xs = [cut.over[i], cut.over[i + 2], cut.over[i + 4]];
      const ys = [cut.over[i + 1], cut.over[i + 3], cut.over[i + 5]];
      // The road's paving and no wider, and only the pieces of it that lie on the cutting's floor.
      for (const x of xs) expect(Math.abs(x - 100)).toBeLessThan(HALF + 1e-6);
      expect(Math.min(...ys)).toBeLessThan(SIDE);
      expect(Math.max(...ys)).toBeGreaterThan(-SIDE);
    }
    for (const [x, y] of [[100, 0], [97, 4], [103.5, -4.3], [96.3, -4.39], [103.7, 4.39]]) expect(onOne(cut.over, x, y)).toBe(true);
    expect(onOne(cut.over, 100, 7)).toBe(false);
    expect(onOne(cut.over, 100, -7)).toBe(false);
    // The cutting's walls are as they would be without it: the road is a bridge over them.
    for (const w of [...alongY(walls, SIDE), ...alongY(walls, -SIDE)]) expect(w.top).toBe(0);
    expect(total(alongY(walls, SIDE))).toBeCloseTo(200, 6);
  });

  it('is not given where it is on a deck: the ground is opened under a deck as under the sky', () => {
    expect(made([deep, { pts: [[100, -100, 8], [100, 100, 8]] }]).cut.over).toEqual([]);
  });

  it('is not given where it only comes up to the cutting: a road is not over its own', () => {
    expect(made([{ pts: [[0, 0, 0], [100, 0, 0], [200, 0, -5.5]] }, { pts: [[200, 0, -5.5], [300, 0, 0], [400, 0, 0]] }]).cut.over).toEqual([]);
  });
});

describe('the map\'s own roads', () => {
  const roads = loadLayoutFromDisk().roads;
  const cut = cuttings(roads, DECK);
  const floors = cuttingFloors(cut);
  const walls = wallsOf(cut);
  const mouths = mouthsOf(cut);
  const at = new Map<number, number[]>();
  roads.edges.forEach((e, id) => {
    for (const node of [e.a, e.b]) (at.get(node) ?? at.set(node, []).get(node)!).push(id);
  });
  /** Places a metre apart along an edge: x, y, z. */
  const along = (pts: readonly number[]): [number, number, number][] => {
    const out: [number, number, number][] = [];
    for (let i = 3; i < pts.length; i += 3) {
      const length = Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
      const steps = Math.max(1, Math.ceil(length));
      for (let k = i === 3 ? 0 : 1; k <= steps; k += 1) out.push([pts[i - 3] + ((pts[i] - pts[i - 3]) * k) / steps, pts[i - 2] + ((pts[i + 1] - pts[i - 2]) * k) / steps, pts[i - 1] + ((pts[i + 2] - pts[i - 1]) * k) / steps]);
    }
    return out;
  };

  it('are in a cutting wherever they are below the ground and not in a tunnel', () => {
    let below = 0;
    const missed: string[] = [];
    roads.edges.forEach((e, id) => {
      if (e.tunnel) return;
      for (const [x, y, z] of along(e.pts)) {
        if (z > -0.1) continue;
        below += 1;
        // Its own floor, at its own height; another road's may be there too, over it or under it.
        if (!floors(x, y).some((f) => Math.abs(f - z) < 0.05)) missed.push(`edge ${id} at (${x.toFixed(0)}, ${y.toFixed(0)}, ${z.toFixed(1)})`);
      }
    });
    // Some five kilometres of them, all public roads: the airside ones are on the apron (apron-roads.test.ts).
    expect(below).toBeGreaterThan(5000);
    expect(roads.edges.filter((e) => e.cls === 'airside' && !e.tunnel && e.pts.some((v, k) => k % 3 === 2 && v < -0.1)).length).toBeLessThan(3);
    expect(missed).toEqual([]);
  });

  it('have the ground opened nowhere else: every piece of floor is at a road below the ground, or at a tunnel\'s end', () => {
    const CELL = 16;
    const sunk = new Map<number, [number, number][]>();
    let widest = 0;
    for (const e of roads.edges) {
      for (const [x, y, z] of along(e.pts)) {
        if (z > -CUT_BELOW) continue;
        widest = Math.max(widest, roadWidth(e) / 2 + CUT_MARGIN);
        const key = Math.floor(x / CELL) * 100000 + Math.floor(y / CELL);
        (sunk.get(key) ?? sunk.set(key, []).get(key)!).push([x, y]);
      }
    }
    expect(widest).toBeLessThan(CELL);
    const stray: string[] = [];
    for (let i = 0; i < cut.floor.length; i += 9) {
      const [x, y] = [(cut.floor[i] + cut.floor[i + 3] + cut.floor[i + 6]) / 3, (cut.floor[i + 1] + cut.floor[i + 4] + cut.floor[i + 7]) / 3];
      let near = Infinity;
      for (let cx = -1; cx <= 1; cx += 1) {
        for (let cy = -1; cy <= 1; cy += 1) {
          for (const [px, py] of sunk.get((Math.floor(x / CELL) + cx) * 100000 + Math.floor(y / CELL) + cy) ?? []) near = Math.min(near, Math.hypot(px - x, py - y));
        }
      }
      // Within the widest road's cutting of a road's line; a tunnel's open end that carries straight on past a bend may be a little off the line.
      if (near > widest + 2) stray.push(`(${x.toFixed(0)}, ${y.toFixed(0)}) is ${near.toFixed(1)} m from any`);
    }
    expect(stray).toEqual([]);
    for (let i = 2; i < cut.floor.length; i += 3) expect(cut.floor[i]).toBeLessThanOrEqual(1e-9);
  });

  it('have a wall wherever a floor has no other at its edge, as high as to the ground or to the next floor up', () => {
    expect(walls.length).toBeGreaterThan(10000);
    // The cutting on the left of each, its own floor at its foot; on the right no floor at its
    // foot or below, only floors higher up, and it goes up to the lowest of those.
    expect(wrongWalls(walls, floors).slice(0, 20)).toEqual([]);
  });

  it('have a tunnel mouth at every end of a tunnel that an open road below the ground comes to, and at no other', () => {
    const reached = (node: number): boolean => at.get(node)!.some((id) => !roads.edges[id].tunnel) && roads.nodes[node].z < -1;
    const ends: { edge: number; node: number; dx: number; dy: number }[] = [];
    roads.edges.forEach((e, id) => {
      if (!e.tunnel) return;
      const n = e.pts.length;
      if (reached(e.a)) ends.push({ edge: id, node: e.a, dx: e.pts[3] - e.pts[0], dy: e.pts[4] - e.pts[1] });
      if (reached(e.b)) ends.push({ edge: id, node: e.b, dx: e.pts[n - 6] - e.pts[n - 3], dy: e.pts[n - 5] - e.pts[n - 2] });
    });
    expect(ends.length).toBeGreaterThan(10);
    expect(mouths).toHaveLength(ends.length);
    const taken = new Set<number>();
    for (const end of ends) {
      const node = roads.nodes[end.node];
      const length = Math.hypot(end.dx, end.dy);
      // Its mouth: in from the node along the tunnel, facing in, as wide as the tunnel's road.
      const found = mouths.findIndex((m, k) => !taken.has(k) && Math.abs(m.half - roadWidth(roads.edges[end.edge]) / 2) < 1e-6 && Math.hypot(m.x - node.x, m.y - node.y) < MOUTH_REACH + 0.5 && (m.dx * end.dx + m.dy * end.dy) / length > 0.7 && ((m.x - node.x) * end.dx + (m.y - node.y) * end.dy) / length > 1.9);
      expect(found, `tunnel ${end.edge} at node ${end.node}`).toBeGreaterThanOrEqual(0);
      taken.add(found);
    }
    for (const m of mouths) {
      // Open on the near side of it and not on the far side; and a wall over it, down to the road.
      expect(floors(m.x - m.dx * 0.5, m.y - m.dy * 0.5).some((z) => Math.abs(z - m.z) < 0.05)).toBe(true);
      expect(floors(m.x + m.dx * 0.5, m.y + m.dy * 0.5).filter((z) => z < m.z + ONE_FLOOR)).toEqual([]);
      expect(m.top).toBeGreaterThan(m.z + 3);
    }
  });

  it('have the open end of each of those tunnels given, the way its edge goes, from the tunnel\'s end to its mouth', () => {
    expect(cut.ends).toHaveLength(mouths.length);
    for (const end of cut.ends) {
      const e = roads.edges[end.edge];
      expect(e.tunnel, `edge ${end.edge}`).toBe(1);
      const [n, m] = [end.pts.length, e.pts.length];
      const [fx, fy] = [end.pts[n - 3] - end.pts[0], end.pts[n - 2] - end.pts[1]];
      expect(Math.hypot(fx, fy), `edge ${end.edge}`).toBeGreaterThan(MOUTH_SETBACK - 1e-6);
      expect(Math.hypot(fx, fy), `edge ${end.edge}`).toBeLessThan(MOUTH_REACH + 1e-6);
      expect(fx * (e.pts[m - 3] - e.pts[0]) + fy * (e.pts[m - 2] - e.pts[1]), `edge ${end.edge}`).toBeGreaterThan(0);
      // One end of it is the edge's own, and the other is at a mouth.
      const atStart = Math.hypot(end.pts[0] - e.pts[0], end.pts[1] - e.pts[1]) < 1e-6;
      const atEnd = Math.hypot(end.pts[n - 3] - e.pts[m - 3], end.pts[n - 2] - e.pts[m - 2]) < 1e-6;
      expect(atStart || atEnd, `edge ${end.edge}`).toBe(true);
      const [ix, iy, iz] = atStart ? end.pts.slice(n - 3) : end.pts.slice(0, 3);
      expect(mouths.some((mouth) => Math.hypot(mouth.x - ix, mouth.y - iy) < 1e-3 && Math.abs(mouth.z - iz) < 1e-3), `edge ${end.edge}`).toBe(true);
      // And it lies on the floor that was opened for it.
      expect(floors((end.pts[0] + end.pts[n - 3]) / 2, (end.pts[1] + end.pts[n - 2]) / 2).some((z) => Math.abs(z - (end.pts[2] + end.pts[n - 1]) / 2) < 0.05), `edge ${end.edge}`).toBe(true);
    }
  });

  it('have the paving of roads on the ground over them given, and it is little: a road seldom crosses a cutting on the ground', () => {
    expect(cut.over.length / 6).toBeGreaterThan(10);
    expect(cut.over.length / 6).toBeLessThan(200);
    let area = 0;
    for (let i = 0; i < cut.over.length; i += 6) {
      const o = cut.over.slice(i, i + 6);
      area += Math.abs((o[2] - o[0]) * (o[5] - o[1]) - (o[3] - o[1]) * (o[4] - o[0])) / 2;
      // Each lies on a floor: some place on it has one under it.
      let on = false;
      for (let u = 0; u <= 24 && !on; u += 1) {
        for (let v = 0; u + v <= 24 && !on; v += 1) on = floors((o[0] * u + o[2] * v + o[4] * (24 - u - v)) / 24, (o[1] * u + o[3] * v + o[5] * (24 - u - v)) / 24).length > 0;
      }
      expect(on, `the triangle at (${o[0].toFixed(1)}, ${o[1].toFixed(1)})`).toBe(true);
    }
    expect(area).toBeLessThan(1000);
  });
});
