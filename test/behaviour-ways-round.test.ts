// How a walker keeps a body's width clear of what stands on a floor, on made-up halls of their own,
// nothing of the airport (src/sim/behaviour/walking/): how near a stretch comes to the walls,
// furniture and seats (`Obstacles.within`, `clearance`); the way round what stands between two
// places (`WaysRound`); and the next stretch of a walk down a field (`nextStretch`): straight to the
// furthest place ahead that is clear, round what is in the way, and through it only where the field
// itself goes through with no way round near. Where the airport's walkers get to on its own floors
// is held by test/walking-clear.test.ts.
// Bound: halls of some tens of metres with a few rows of seats, a wall and a doorway.

import { describe, expect, it } from 'vitest';
import { NavGrid, type Wayfinding } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { nextStretch, standsIn, cellsAhead, type LookAhead, type Stretch } from '../src/sim/behaviour/walking/steering.ts';
import { WaysRound, type RoundSpec } from '../src/sim/behaviour/walking/ways-round.ts';

const WAY: Wayfinding = { edge: 7, within: 4, share: 0.4 };
const ROUND: RoundSpec = { step: 0.25, clear: 0.25, tight: 0.1, reach: 8 };
const LOOK: LookAhead = { cells: 16, most: 128, past: 5, clear: 0.25, arrived: 12, on: 4 };
/** Of the 150 walks set anyhow among walls and furniture, the most that may end beside a last cell with no way into it. */
const SHORT_MOST = 2;
/** And the most stretches, of all those walks', that may go to the middle of a cell beside one no nearer the goal: only from behind a wall through the walker's own cell. */
const ASIDE_MOST = 3;
const rect = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
/** A hall 40 m by 25 m, in the airport's cells of 2.5 m. */
const hall = (): NavGrid => new NavGrid([{ outer: rect(0, 0, 40, 25) }], 2.5, WAY);

/** The four sides of a box about (x, y), `length` along `heading` and `width` across, as an obstacle and, costly to step across, on the grid. */
function box(level: Obstacles, grid: NavGrid | null, x: number, y: number, heading: number, length: number, width: number): void {
  const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => [x + (ux * a * length) / 2 - (uy * b * width) / 2, y + (uy * a * length) / 2 + (ux * b * width) / 2]);
  for (let i = 0; i < 4; i += 1) {
    const [a, b] = [corners[i], corners[(i + 1) % 4]];
    level.add(a[0], a[1], b[0], b[1]);
    grid?.addWall(a[0], a[1], b[0], b[1], 120);
  }
}
const inBox = (px: number, py: number, x: number, y: number, heading: number, length: number, width: number): boolean => {
  const [c, s] = [Math.cos(heading), Math.sin(heading)];
  return Math.abs((px - x) * c + (py - y) * s) < length / 2 - 1e-6 && Math.abs(-(px - x) * s + (py - y) * c) < width / 2 - 1e-6;
};
const lengthOf = (pts: readonly number[]): number => {
  let d = 0;
  for (let i = 2; i < pts.length; i += 2) d += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  return d;
};

describe('how near a stretch comes to what stands on the floor', () => {
  const level = new Obstacles();
  level.add(10, 5, 10, 15);

  it('is within a body\'s half width of a wall it passes close by, crosses, runs along or ends by, and not of one further off', () => {
    // Across it.
    expect(level.within(8, 10, 12, 10, 0.25)).toBe(true);
    // Past its end, 0.2 m off, and 0.3 m off.
    expect(level.within(8, 15.2, 12, 15.2, 0.25)).toBe(true);
    expect(level.within(8, 15.3, 12, 15.3, 0.25)).toBe(false);
    // Along it, 0.2 m and 0.3 m to one side, where no end of either is near an end of the other.
    expect(level.within(10.2, 8, 10.2, 12, 0.25)).toBe(true);
    expect(level.within(10.3, 8, 10.3, 12, 0.25)).toBe(false);
    // Ending against it; a stretch that only crosses it has no width to it, but crosses.
    expect(level.within(8, 10, 9.9, 10, 0.25)).toBe(true);
    expect(level.crosses(8, 10, 9.9, 10)).toBe(false);
    // A long stretch aslant is asked of every wall along it, not only those by its ends.
    expect(level.within(-40, -30, 60, 50, 0.25)).toBe(true);
    expect(level.within(-40, -40, 60, 40, 0.25)).toBe(false);
  });

  it('measures how near the nearest is to a point, as far as it is asked to look', () => {
    expect(level.clearance(10.2, 10, 1)).toBeCloseTo(0.2, 9);
    expect(level.clearance(13, 19, 10)).toBeCloseTo(5, 9);
    expect(level.clearance(13, 19, 2)).toBe(2);
    expect(new Obstacles().clearance(0, 0, 3)).toBe(3);
  });

  it('counts each addition, and gives every segment by a box', () => {
    const seen: number[][] = [];
    level.each(9, 4, 11, 6, (...s) => seen.push(s));
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) expect(s).toEqual([10, 5, 10, 15]);
    const before = level.version;
    level.add(0, 0, 1, 1);
    expect(level.version).toBe(before + 1);
  });
});

describe('the way round what stands between two places', () => {
  /** Every stretch of a way from (ax, ay): on the floor, across nothing, and `clear` from everything but at its two ends' own places. */
  const sound = (grid: NavGrid, level: Obstacles, ax: number, ay: number, way: readonly number[], clear: number): void => {
    const pts = [ax, ay, ...way];
    for (let i = 2; i < pts.length; i += 2) {
      const leg = [pts[i - 2], pts[i - 1], pts[i], pts[i + 1]] as const;
      expect(grid.alongFloor(...leg), `on the floor from ${leg.slice(0, 2)} to ${leg.slice(2)}`).toBe(true);
      expect(level.crosses(...leg), `across nothing from ${leg.slice(0, 2)} to ${leg.slice(2)}`).toBe(false);
      expect(level.within(...leg, clear), `clear from ${leg.slice(0, 2)} to ${leg.slice(2)}`).toBe(false);
    }
  };

  it('is the way straight across an open floor', () => {
    const grid = hall();
    const round = new WaysRound(grid, new Obstacles(), ROUND);
    expect(round.route(3, 4, 31, 19)).toEqual([31, 19]);
  });

  it('goes round a bank of seats by its nearer end, a body\'s width clear of it, and no further than that takes', () => {
    const grid = hall();
    const level = new Obstacles();
    // A bank 5 m long and 1.24 m deep, lying across the way.
    box(level, grid, 20, 12, Math.PI / 2, 5, 1.24);
    const round = new WaysRound(grid, level, ROUND);
    const way = round.route(15, 11, 25, 11)!;
    expect(way.slice(-2)).toEqual([25, 11]);
    expect(way.length).toBeGreaterThan(2);
    sound(grid, level, 15, 11, way, 0.23);
    // By the end at y = 9.5, the nearer: the taut way round it, 0.25 m clear, is 10.85 m.
    for (let i = 0; i < way.length - 2; i += 2) expect(way[i + 1]).toBeLessThan(9.5);
    expect(lengthOf([15, 11, ...way])).toBeLessThan(10.85 * 1.06);
    for (let i = 0; i < way.length; i += 2) expect(inBox(way[i], way[i + 1], 20, 12, Math.PI / 2, 5, 1.24)).toBe(false);
  });

  it('leads along the aisles between banks of seats to a place in front of a seat deep among them', () => {
    const grid = hall();
    const level = new Obstacles();
    const banks: [number, number][] = [];
    for (let row = 0; row < 3; row += 1) for (let col = 0; col < 4; col += 1) banks.push([8 + col * 6.9, 8 + row * 3.24]);
    for (const [x, y] of banks) box(level, grid, x, y, 0, 5.2, 1.24);
    const round = new WaysRound(grid, level, ROUND);
    // In front of a seat of the middle row's second bank, 0.35 m off its front; from the far side of the hall.
    const [tx, ty] = [14.9 + 1.2, 11.24 + 0.62 + 0.35];
    const way = round.route(37, 2, tx, ty)!;
    expect(way).not.toBeNull();
    expect(way.slice(-2)).toEqual([tx, ty]);
    sound(grid, level, 37, 2, way, 0.23);
    for (let i = 0; i < way.length; i += 2) for (const [x, y] of banks) expect(inBox(way[i], way[i + 1], x, y, 0, 5.2, 1.24)).toBe(false);
    // And out again the same way round, from in front of the seat.
    const back = round.route(tx, ty, 37, 2)!;
    sound(grid, level, tx, ty, back, 0.23);
  });

  it('has no way to a place walled off, nor between places too far apart to look between', () => {
    const grid = hall();
    const level = new Obstacles();
    box(level, null, 20, 12, 0, 6, 6);
    const round = new WaysRound(grid, level, ROUND);
    expect(round.route(5, 12, 20, 12)).toBeNull();
    expect(round.asked).toEqual({ ways: 1, none: 1 });
    const far = new NavGrid([{ outer: rect(0, 0, 400, 400) }], 2.5, WAY);
    const wall = new Obstacles();
    wall.add(200, 190, 200, 210);
    expect(new WaysRound(far, wall, ROUND).route(1, 1, 399, 399)).toBeNull();
  });

  it('passes a gap a body only just fits, where there is no wider way, across nothing', () => {
    const grid = hall();
    const level = new Obstacles();
    // Two walls across the hall with 0.45 m between their ends, set off the points ways are looked for over.
    level.add(20.07, 0, 20.07, 12.11);
    level.add(20.07, 12.56, 20.07, 25);
    const round = new WaysRound(grid, level, ROUND);
    const way = round.route(15, 12, 25, 13)!;
    expect(way).not.toBeNull();
    sound(grid, level, 15, 12, way, 0.05);
    // Through the gap, not round the hall.
    expect(lengthOf([15, 12, ...way])).toBeLessThan(11);
  });

  it('starts from a place close by a wall as close by it as that stands, and ends at one likewise', () => {
    const grid = hall();
    const level = new Obstacles();
    box(level, grid, 20, 12, Math.PI / 2, 5, 1.24);
    const round = new WaysRound(grid, level, ROUND);
    // 0.1 m off the bank's side, to 0.1 m off its other side.
    const way = round.route(19.28, 12, 20.72, 12)!;
    expect(way).not.toBeNull();
    sound(grid, level, 19.28, 12, way, 0.05);
    expect(way.slice(-2)).toEqual([20.72, 12]);
  });

  it('answers the same for the same two places whenever asked, whatever it was asked before', () => {
    const make = (): [NavGrid, Obstacles] => {
      const grid = hall();
      const level = new Obstacles();
      for (let col = 0; col < 4; col += 1) box(level, grid, 8 + col * 6.9, 12, 0.3, 5.2, 1.24);
      return [grid, level];
    };
    const [g1, l1] = make();
    const first = new WaysRound(g1, l1, ROUND);
    const a = first.route(3, 3, 30, 20);
    first.route(30, 3, 4, 21);
    first.route(12, 2, 12, 22);
    expect(first.route(3, 3, 30, 20)).toEqual(a);
    const [g2, l2] = make();
    expect(new WaysRound(g2, l2, ROUND).route(3, 3, 30, 20)).toEqual(a);
    // And afresh once something more stands on the floor.
    box(l1, g1, 20, 6, 0, 30, 0.5);
    const later = first.route(3, 3, 30, 20)!;
    sound(g1, l1, 3, 3, later, 0.23);
  });

  it('knows a step of the grid with a way round it from one with none', () => {
    const grid = hall();
    const level = new Obstacles();
    // A wall the length of the hall but for a doorway 2 m wide, 4 m from the first step asked of; and the second step far from it.
    level.add(20, 0, 20, 9);
    level.add(20, 11, 20, 25);
    const round = new WaysRound(grid, level, ROUND);
    const east = 0;
    expect(round.stepRound(grid.cellAt(18.75, 13.75), east)).toBe(true);
    expect(round.stepRound(grid.cellAt(18.75, 23.75), east)).toBe(false);
    const asked = round.asked.ways;
    round.stepRound(grid.cellAt(18.75, 23.75), east);
    expect(round.asked.ways).toBe(asked);
  });

  it('takes a step from or to a middle shut in where it stands as one with a way round, whatever of its cell is not', () => {
    const grid = hall();
    const level = new Obstacles();
    // A counter 2 m square over the middle of one cell, and nothing else in the hall.
    box(level, null, 18.75, 13.75, 0, 2, 2);
    const round = new WaysRound(grid, level, ROUND);
    const [east, west] = [0, 2];
    expect(round.route(18.75, 13.75, 21.25, 13.75)).toBeNull();
    expect(round.stepRound(grid.cellAt(18.75, 13.75), east)).toBe(true);
    expect(round.stepRound(grid.cellAt(21.25, 13.75), west)).toBe(true);
    // A room 6 m square about two middles is not being shut in: the step between the two has a way, and the step out through its wall has none.
    const room = new Obstacles();
    box(room, null, 18.75, 13.75, 0, 6, 6);
    const walled = new WaysRound(hall(), room, ROUND);
    expect(walled.stepRound(grid.cellAt(18.75, 13.75), east)).toBe(true);
    expect(walled.stepRound(grid.cellAt(21.25, 13.75), east)).toBe(false);
  });

  it('finds the same ways asking on from where the first search got to as looking over the floor a second time', () => {
    let seed = 2468;
    const rnd = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    let [asked, none, tightOnly] = [0, 0, 0];
    for (let trial = 0; trial < 12; trial += 1) {
      const grid = hall();
      const level = new Obstacles();
      for (let k = 0; k < 22; k += 1) {
        if (k % 3 === 0) box(level, grid, 4 + rnd() * 32, 4 + rnd() * 17, rnd() * Math.PI, 1 + rnd() * 5, 0.5 + rnd() * 1.5);
        else {
          const [x, y, a, l] = [3 + rnd() * 34, 2 + rnd() * 21, rnd() * Math.PI, 2 + rnd() * 9];
          level.add(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l);
        }
      }
      // And walls across the hall with gaps of 0.3 m to 0.6 m in them: some a body only just passes, some not that.
      for (let k = 0; k < 2; k += 1) {
        const [x, at, gap] = [10.07 + k * 19 + rnd(), 4 + rnd() * 17, 0.3 + rnd() * 0.3];
        level.add(x, 0, x, at);
        level.add(x, at + gap, x, 25);
      }
      const [quick, twice, wide] = [new WaysRound(grid, level, ROUND), new WaysRound(grid, level, ROUND), new WaysRound(grid, level, { ...ROUND, tight: ROUND.clear })];
      twice.lookAgain = true;
      for (let pair = 0; pair < 160; pair += 1) {
        const [ax, ay] = [1 + rnd() * 38, 1 + rnd() * 23];
        const [bx, by] = pair % 4 ? [Math.min(39, Math.max(1, ax + (rnd() - 0.5) * 24)), Math.min(24, Math.max(1, ay + (rnd() - 0.5) * 24))] : [1 + rnd() * 38, 1 + rnd() * 23];
        const way = quick.route(ax, ay, bx, by);
        expect(way, `trial ${trial}, from ${ax.toFixed(2)},${ay.toFixed(2)} to ${bx.toFixed(2)},${by.toFixed(2)}`).toEqual(twice.route(ax, ay, bx, by));
        asked += 1;
        if (!way) none += 1;
        else if (!wide.route(ax, ay, bx, by)) tightOnly += 1;
      }
    }
    // Enough of each kind for the comparison to mean something: ways there are none of, and ways only a search keeping less clear finds.
    expect(asked).toBe(1920);
    expect(none).toBeGreaterThan(150);
    expect(tightOnly).toBeGreaterThan(25);
  });
});

describe('the next stretch of a walk down a field', () => {
  /** A walk from (x, y) down `field` to its end, stretch by stretch: every point turned at, and how many stretches went through something. */
  const walk = (grid: NavGrid, field: Uint16Array, x: number, y: number, ox: number, oy: number, choice: number, level: Obstacles | undefined, round: WaysRound | undefined): { pts: number[]; forced: number; stretches: number } => {
    const out: Stretch = { cell: -1, x: 0, y: 0, via: null, forced: false };
    const pts = [x, y];
    let cell = grid.cellAt(x, y);
    let [forced, stretches] = [0, 0];
    while (field[cell] > LOOK.arrived && stretches < 200) {
      if (!nextStretch(grid, field, x, y, cell, ox, oy, choice, level, round, LOOK, undefined, out)) break;
      stretches += 1;
      if (out.forced) forced += 1;
      if (out.via) pts.push(...out.via);
      pts.push(out.x, out.y);
      [x, y, cell] = [out.x, out.y, out.cell];
    }
    return { pts, forced, stretches };
  };

  it('walks straight down a hall that runs aslant the grid, where the cells of the field\'s way step from side to side', () => {
    const grid = hall();
    const goal = grid.cellAt(36.25, 21.25);
    const field = grid.field([goal]);
    const cells: number[] = [];
    const n = cellsAhead(grid, field, grid.cellAt(3.75, 3.75), 0.9, LOOK.arrived, 40, cells);
    // The field's own way: a dozen cells and more, turning.
    expect(n).toBeGreaterThan(10);
    const { pts, forced, stretches } = walk(grid, field, 3.75, 3.75, 0, 0, 0.9, new Obstacles(), undefined);
    expect(forced).toBe(0);
    // One stretch, or two, not one a cell.
    expect(stretches).toBeLessThanOrEqual(2);
    const [ex, ey] = pts.slice(-2);
    expect(field[grid.cellAt(ex, ey)]).toBeLessThanOrEqual(LOOK.arrived);
    // No longer than the straight way by more than a twentieth.
    expect(lengthOf(pts)).toBeLessThan(Math.hypot(ex - 3.75, ey - 3.75) * 1.05);
  });

  it('stands a little off the middle of a cell, each walker its own way, where that is clear, and at the middle where it is not', () => {
    const grid = hall();
    const level = new Obstacles();
    const cell = grid.cellAt(21.25, 11.25);
    const at = { x: 0, y: 0 };
    expect(standsIn(grid, cell, 0.6, -0.4, level, 0.25, undefined, at)).toBe(true);
    expect([at.x, at.y]).toEqual([21.85, 10.85]);
    // Something 0.1 m from that place: the middle.
    level.add(21.95, 10, 21.95, 11);
    expect(standsIn(grid, cell, 0.6, -0.4, level, 0.25, undefined, at)).toBe(true);
    expect([at.x, at.y]).toEqual([21.25, 11.25]);
    // And something over the middle: nowhere.
    level.add(20, 11.3, 22, 11.3);
    expect(standsIn(grid, cell, 0.6, -0.4, level, 0.25, undefined, at)).toBe(false);
  });

  it('goes round banks of seats in its way, a body\'s width clear, whichever way each walker leans', () => {
    const grid = hall();
    const level = new Obstacles();
    const banks: [number, number][] = [];
    for (let row = 0; row < 4; row += 1) for (let col = 0; col < 4; col += 1) banks.push([9 + col * 6.9, 6 + row * 3.24]);
    for (const [x, y] of banks) box(level, grid, x, y, 0, 5.2, 1.24);
    const round = new WaysRound(grid, level, ROUND);
    const field = grid.field([grid.cellAt(36.25, 21.25)]);
    let walked = 0;
    for (let i = 0; i < 40; i += 1) {
      const [ox, oy] = [((i * 37) % 19) / 10 - 0.9, ((i * 53) % 19) / 10 - 0.9];
      const [x, y] = [2 + (i % 5) * 1.7, 1.5 + ((i * 7) % 9)];
      // Nobody sets out from inside a bank: someone sitting in one steps out to the front of their seat first.
      if (banks.some(([bx, by]) => inBox(x, y, bx, by, 0, 5.7, 1.74))) continue;
      const { pts, forced } = walk(grid, field, x, y, ox, oy, (i % 10) / 10, level, round);
      expect(forced, `walker ${i}`).toBe(0);
      expect(field[grid.cellAt(pts[pts.length - 2], pts[pts.length - 1])]).toBeLessThanOrEqual(LOOK.arrived);
      for (let k = 2; k < pts.length; k += 2) {
        expect(level.crosses(pts[k - 2], pts[k - 1], pts[k], pts[k + 1]), `walker ${i} from ${pts[k - 2]}, ${pts[k - 1]} to ${pts[k]}, ${pts[k + 1]}`).toBe(false);
        for (const [bx, by] of banks) expect(inBox(pts[k], pts[k + 1], bx, by, 0, 5.2, 1.24)).toBe(false);
      }
      walked += 1;
    }
    expect(walked).toBeGreaterThanOrEqual(30);
  });

  it('goes through a doorway clear of its jambs, and through a wall only where the field does with no way round near', () => {
    const grid = hall();
    const level = new Obstacles();
    const wall = (x0: number, y0: number, x1: number, y1: number): void => {
      level.add(x0, y0, x1, y1);
      grid.addWall(x0, y0, x1, y1, 120);
    };
    wall(20, 0, 20, 11);
    wall(20, 13.5, 20, 25);
    const round = new WaysRound(grid, level, ROUND);
    const field = grid.field([grid.cellAt(36.25, 3.75)]);
    for (const [x, y] of [[3.75, 21.25], [18.2, 20.1], [5, 2], [19.4, 6.3]]) {
      const { pts, forced } = walk(grid, field, x, y, 0.5, -0.3, 0.9, level, round);
      expect(forced).toBe(0);
      for (let k = 2; k < pts.length; k += 2) expect(level.crosses(pts[k - 2], pts[k - 1], pts[k], pts[k + 1])).toBe(false);
      expect(field[grid.cellAt(pts[pts.length - 2], pts[pts.length - 1])]).toBeLessThanOrEqual(LOOK.arrived);
    }
    // The doorway walled up: the field goes through the wall, and so does the walker, once.
    wall(20, 11, 20, 13.5);
    const shut = grid.field([grid.cellAt(36.25, 3.75)]);
    const through = walk(grid, shut, 3.75, 21.25, 0, 0, 0.9, level, new WaysRound(grid, level, ROUND));
    expect(through.forced).toBe(1);
    expect(shut[grid.cellAt(through.pts[through.pts.length - 2], through.pts[through.pts.length - 1])]).toBeLessThanOrEqual(LOOK.arrived);
  });

  it('always arrives among short walls and furniture set anyhow, each stretch nearer the goal or by the middle of its own cell', () => {
    // Made-up generators, the same every run: one for the floors and where the walkers set out
    // from, and one for which way each leans at each stretch, so that the floors are the same
    // however the walks go. Until 10 December one drew both, and the floors of each trial turned on
    // how many stretches the walks before had taken: with a walk that looks on past the stretch it
    // picks taking fewer, the 150 walks were others, and 6 of them ended short. On 2,400 walks on
    // the same floors, 24 end short and 10 stretches go aside whether a walk looks on or not.
    const generator = (seed: number) => (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const rnd = generator(12345);
    const lean = generator(54321);
    let [walks, short, aside] = [0, 0, 0];
    for (let trial = 0; trial < 25; trial += 1) {
      const grid = hall();
      const level = new Obstacles();
      for (let k = 0; k < 14; k += 1) {
        if (k % 2) box(level, grid, 4 + rnd() * 32, 4 + rnd() * 17, rnd() * Math.PI, 1 + rnd() * 5, 0.5 + rnd() * 1.5);
        else {
          const [x, y, a, l] = [4 + rnd() * 32, 3 + rnd() * 19, rnd() * Math.PI, 2 + rnd() * 6];
          level.add(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l);
          grid.addWall(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l, 120);
        }
      }
      const round = new WaysRound(grid, level, ROUND);
      const goal = grid.cellAt(36.25 - Math.floor(rnd() * 3) * 2.5, 21.25);
      const field = grid.field([goal]);
      const starts = Array.from({ length: 6 }, () => [1 + rnd() * 6, 1 + rnd() * 22]);
      for (const [x, y] of starts) {
        const out: Stretch = { cell: -1, x: 0, y: 0, via: null, forced: false };
        let [px, py, cell] = [x, y, grid.cellAt(x, y)];
        let steps = 0;
        while (field[cell] > LOOK.arrived) {
          const [ox, oy, choice] = [lean() * 1.8 - 0.9, lean() * 1.8 - 0.9, lean()];
          if (!nextStretch(grid, field, px, py, cell, ox, oy, choice, level, round, LOOK, undefined, out)) {
            // Over short of the goal only with the way's last cell next and its middle behind something.
            const ahead: number[] = [];
            expect(cellsAhead(grid, field, cell, choice, LOOK.arrived, LOOK.cells, ahead)).toBe(1);
            expect(field[ahead[0]]).toBeLessThanOrEqual(LOOK.arrived);
            expect(level.crosses(px, py, grid.cx[ahead[0]], grid.cy[ahead[0]])).toBe(true);
            short += 1;
            break;
          }
          // Nearer the goal, or the middle of its own cell from somewhere else in it; or, where a
          // wall through its cell cuts it off from that middle and there is no way round near, the
          // middle of a cell beside that it sees: the field counts its cell from the middle's side
          // of the wall, and its own side may well be further from the goal.
          if (out.cell === cell) expect([out.x, out.y]).toEqual([grid.cx[cell], grid.cy[cell]]);
          else if (field[out.cell] >= field[cell]) {
            expect(level.crosses(px, py, grid.cx[cell], grid.cy[cell]), `trial ${trial}, from ${px}, ${py}`).toBe(true);
            expect([...grid.neighbours.subarray(cell * 8, cell * 8 + 8)]).toContain(out.cell);
            expect([out.x, out.y, out.forced, out.via]).toEqual([grid.cx[out.cell], grid.cy[out.cell], false, null]);
            aside += 1;
          }
          expect(grid.cellAt(out.x, out.y)).toBe(out.cell);
          if (!out.forced) {
            const pts = [px, py, ...(out.via ?? []), out.x, out.y];
            for (let k = 2; k < pts.length; k += 2) expect(level.crosses(pts[k - 2], pts[k - 1], pts[k], pts[k + 1]), `trial ${trial}, from ${pts[k - 2]}, ${pts[k - 1]} to ${pts[k]}, ${pts[k + 1]}`).toBe(false);
          }
          [px, py, cell] = [out.x, out.y, out.cell];
          steps += 1;
          expect(steps).toBeLessThan(400);
        }
        walks += 1;
      }
    }
    expect(walks).toBe(150);
    expect(short).toBeLessThanOrEqual(SHORT_MOST);
    expect(aside).toBeLessThanOrEqual(ASIDE_MOST);
  });

  it('ends a walk beside the way\'s last cell where a table stands on its middle, not in the table', () => {
    const grid = hall();
    const level = new Obstacles();
    const goal = grid.cellAt(21.25, 11.25);
    box(level, grid, 21.25, 11.25, 0.4, 1.65, 1.19);
    const round = new WaysRound(grid, level, ROUND);
    const field = grid.field([goal]);
    for (const [x, y] of [[3.75, 3.75], [3.75, 11.25], [36.2, 22.4], [21.25, 23.75], [30.1, 2.2], [13.75, 18.75]]) {
      const { pts, forced } = walk(grid, field, x, y, 0.5, -0.3, 0.4, level, round);
      expect(forced, `from ${x}, ${y}`).toBe(0);
      for (let k = 2; k < pts.length; k += 2) expect(level.crosses(pts[k - 2], pts[k - 1], pts[k], pts[k + 1]), `from ${x}, ${y}`).toBe(false);
      const [ex, ey] = pts.slice(-2);
      expect(inBox(ex, ey, 21.25, 11.25, 0.4, 1.65, 1.19)).toBe(false);
      // In a cell beside the goal's.
      expect(Math.max(Math.abs(ex - 21.25), Math.abs(ey - 11.25))).toBeLessThan(3.75);
    }
  });
});
