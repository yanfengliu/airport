// The rules of walking in the library of behaviour (src/sim/behaviour/walking/), on made-up floors
// of their own, nothing of the airport: a floor as a grid of cells and how far each is from a goal
// on foot, dearer along its edge, through a wall or into furniture; whether a stretch lies on its
// cells all along; the step downhill; which cell a
// walker makes for next, and when it goes by the middle of its own; the pace a crowd allows; and a
// walker's own preference between ways nearly as good; the cell a walker off the floor takes; how
// one comes down to another floor on its way to a goal there; and the ways about a room between
// places in it. What a walker keeps clear of between cells
// is held by test/behaviour-obstacles.test.ts; where the airport's walkers get to on its floors as
// furnished, by its own tests (test/walking.test.ts, test/walking-clear.test.ts,
// test/doorways.test.ts).
// Bound: the rules on floors of a few cells, 1 m each.

import { describe, expect, it } from 'vitest';
import { NavGrid, UNREACHABLE, type Wayfinding } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { byTheMiddle, cellToTake, nextCell, paceIn, preference } from '../src/sim/behaviour/walking/steering.ts';
import { roomWays } from '../src/sim/behaviour/walking/room-ways.ts';
import { wayDown } from '../src/sim/behaviour/walking/ways-down.ts';

/** Walkers here keep 0.7 of a cell off the walls, and two in five take the second of two ways within 0.4 of a cell of each other. */
const TEST_WAY: Wayfinding = { edge: 7, within: 4, share: 0.4 };
/** A rectangle from (x0, y0) to (x1, y1), as flat x, y pairs. */
const rect = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
/** A room 5 m by 3 m in cells of 1 m: three rows of five. */
const room = (): NavGrid => new NavGrid([{ outer: rect(0, 0, 5, 3) }], 1, TEST_WAY);
const neighboursOf = (g: NavGrid, cell: number): number[] => [...g.neighbours.subarray(cell * 8, cell * 8 + 8)].filter((n) => n >= 0);
const ACROSS = [0.5, 1.5, 2.5, 3.5, 4.5];

describe('a floor as a grid', () => {
  it('lays a floor out in cells, holes and all, each a neighbour of those round it but not across a corner of the floor', () => {
    const g = room();
    expect(g.count).toBe(15);
    const c = g.cellAt(2.2, 1.9);
    expect([g.cx[c], g.cy[c]]).toEqual([2.5, 1.5]);
    expect([g.cellAt(-0.2, 1), g.cellAt(5.1, 1), g.cellAt(2, 3.2), g.cellAt(9.5, 0.5)]).toEqual([-1, -1, -1, -1]);
    // Only the three in the middle touch no edge of the floor.
    expect(ACROSS.map((x) => g.edge[g.cellAt(x, 1.5)])).toEqual([1, 0, 0, 0, 1]);
    expect(ACROSS.map((x) => g.edge[g.cellAt(x, 0.5)])).toEqual([1, 1, 1, 1, 1]);
    const pillar = new NavGrid([{ outer: rect(0, 0, 5, 3), holes: [rect(2, 1, 3, 2)] }], 1, TEST_WAY);
    expect(pillar.count).toBe(14);
    expect(pillar.cellAt(2.5, 1.5)).toBe(-1);
    // A cell that touches a pillar only at its corner is not along an edge.
    const hall = new NavGrid([{ outer: rect(0, 0, 5, 5), holes: [rect(2, 2, 3, 3)] }], 1, TEST_WAY);
    expect([hall.edge[hall.cellAt(1.5, 1.5)], hall.edge[hall.cellAt(2.5, 1.5)]]).toEqual([0, 1]);
    // An L: the cells either side of its inside corner touch only across it.
    const l = new NavGrid([{ outer: [0, 0, 3, 0, 3, 1, 1, 1, 1, 3, 0, 3] }], 1, TEST_WAY);
    expect(l.count).toBe(5);
    expect(neighboursOf(l, l.cellAt(1.5, 0.5)).sort()).toEqual([l.cellAt(0.5, 0.5), l.cellAt(2.5, 0.5)].sort());
    expect(neighboursOf(l, l.cellAt(0.5, 0.5)).length).toBe(2);
    // Cells left out by where their middles are, or by their place in the grid.
    expect(new NavGrid([{ outer: rect(0, 0, 5, 3) }], 1, TEST_WAY, (x) => x < 3).count).toBe(9);
    const left = new NavGrid([{ outer: rect(0, 0, 5, 3) }], 1, TEST_WAY, undefined, new Set([1 * g.cols + 1]));
    expect([left.count, left.cellAt(0.5, 0.5)]).toEqual([14, -1]);
  });

  it('tells whether a stretch lies on the floor all along, past the corner of a square with none as through it', () => {
    const g = room();
    const pillar = new NavGrid([{ outer: rect(0, 0, 5, 3), holes: [rect(2, 1, 3, 2)] }], 1, TEST_WAY);
    expect([g.alongFloor(0.5, 1.5, 4.5, 1.5), pillar.alongFloor(0.5, 0.5, 4.5, 0.5), pillar.alongFloor(0.5, 1.5, 4.5, 1.5)]).toEqual([true, true, false]);
    // Past the pillar's corner, across it between the stretch's ends and its middle, which are all
    // on the floor (review 0 of work unit 9, F13: a way about customs' secondary room at A did so
    // on 4 December, looked at every eighth of a metre), either way.
    expect([pillar.cellAt(1.5, 0.5), pillar.cellAt(3.5, 1.2), pillar.cellAt(2.5, 0.85)].every((c) => c >= 0)).toBe(true);
    expect([pillar.alongFloor(1.5, 0.5, 3.5, 1.2), pillar.alongFloor(3.5, 1.2, 1.5, 0.5)]).toEqual([false, false]);
    // Through a corner: on the floor where both squares beside it are, not where either is not.
    expect([g.alongFloor(0.5, 0.5, 1.5, 1.5), pillar.alongFloor(1.5, 1.5, 2.5, 0.5)]).toEqual([true, false]);
    // From or to off the floor; and standing still, on it and off it.
    expect([pillar.alongFloor(-0.5, 0.5, 1, 0.5), pillar.alongFloor(1, 0.5, 5.5, 0.5), pillar.alongFloor(0.5, 0.5, 0.5, 0.5), pillar.alongFloor(2.5, 1.5, 2.5, 1.5)]).toEqual([false, false, true, false]);
  });

  it('reckons how far each cell is from the nearest goal on foot: ten a cell straight, 14 across, 7 more into a cell along an edge', () => {
    const g = room();
    const f = g.field([g.cellAt(0.5, 1.5)]);
    expect(ACROSS.map((x) => f[g.cellAt(x, 1.5)])).toEqual([0, 10, 20, 30, 47]);
    expect(ACROSS.map((x) => f[g.cellAt(x, 0.5)])).toEqual([17, 21, 31, 41, 51]);
    expect(ACROSS.map((x) => f[g.cellAt(x, 2.5)])).toEqual([17, 21, 31, 41, 51]);
    const both = g.field([g.cellAt(0.5, 1.5), g.cellAt(4.5, 1.5)]);
    expect(ACROSS.map((x) => both[g.cellAt(x, 1.5)])).toEqual([0, 10, 20, 10, 0]);
    // Round a pillar, every cell now along an edge: the way across a corner of it is no way.
    const pillar = new NavGrid([{ outer: rect(0, 0, 5, 3), holes: [rect(2, 1, 3, 2)] }], 1, TEST_WAY);
    const round = pillar.field([pillar.cellAt(0.5, 1.5)]);
    expect([0.5, 1.5, 3.5, 4.5].map((x) => round[pillar.cellAt(x, 1.5)])).toEqual([0, 17, 72, 76]);
    expect(ACROSS.map((x) => round[pillar.cellAt(x, 0.5)])).toEqual([17, 21, 38, 55, 72]);
  });

  it('cannot reach a floor apart, and knows which cells can be walked to', () => {
    const apart = new NavGrid([{ outer: rect(0, 0, 2, 2) }, { outer: rect(4, 0, 6, 2) }], 1, TEST_WAY);
    const f = apart.field([apart.cellAt(0.5, 0.5)]);
    expect([f[apart.cellAt(1.5, 1.5)], f[apart.cellAt(4.5, 0.5)]]).toEqual([14 + 7, UNREACHABLE]);
    const seen = apart.reachable(apart.cellAt(1.5, 0.5));
    expect([seen.reduce((a, b) => a + b, 0), seen[apart.cellAt(0.5, 1.5)], seen[apart.cellAt(5.5, 1.5)]]).toEqual([4, 1, 0]);
    expect(apart.reachable(-1).reduce((a, b) => a + b, 0)).toBe(0);
    expect(apart.field([-1, apart.count]).every((d) => d === UNREACHABLE)).toBe(true);
  });

  it('makes a step through a wall dearer by what the wall adds, both ways and through its end, and a step into furniture dearer', () => {
    const g = room();
    g.addWall(2, 0, 2, 3, 100);
    const f = g.field([g.cellAt(0.5, 1.5)]);
    expect(f[g.cellAt(2.5, 1.5)]).toBe(120);
    expect(g.wallBetween(g.cellAt(1.5, 1.5), g.cellAt(2.5, 1.5))).toBe(100);
    expect(g.wallBetween(g.cellAt(2.5, 0.5), g.cellAt(1.5, 1.5))).toBe(100);
    expect(g.wallBetween(g.cellAt(1.5, 1.5), g.cellAt(1.5, 0.5))).toBe(0);
    expect(g.wallBetween(g.cellAt(1.5, 1.5), g.cellAt(1.5, 1.5))).toBe(0);
    expect(g.wallBetween(g.cellAt(0.5, 1.5), g.cellAt(2.5, 1.5))).toBe(UNREACHABLE);
    // A wall that ends on the way between two cells is walked through, as where two walls meet at a corner.
    const end = room();
    end.addWall(2, 0.2, 2, 1.5, 60);
    expect(end.wallBetween(end.cellAt(1.5, 1.5), end.cellAt(2.5, 1.5))).toBe(60);
    expect(end.wallBetween(end.cellAt(1.5, 2.5), end.cellAt(2.5, 2.5))).toBe(0);
    // Through two, the dearer.
    end.addWall(1.9, 1, 2.1, 2, 30);
    expect(end.wallBetween(end.cellAt(1.5, 1.5), end.cellAt(2.5, 1.5))).toBe(60);
    // No dearer than unreachable, however dear it is said to be: a way through it is not found.
    end.addWall(1.9, 1, 2.1, 2, 70_000);
    expect(end.wallBetween(end.cellAt(1.5, 1.5), end.cellAt(2.5, 1.5))).toBe(UNREACHABLE);
    // A seat in the middle: dearer to step into, so the way past goes round it.
    const seat = room();
    seat.extra[seat.cellAt(2.5, 1.5)] = 50;
    const past = seat.field([seat.cellAt(0.5, 1.5)]);
    expect([past[seat.cellAt(2.5, 1.5)], past[seat.cellAt(3.5, 1.5)]]).toEqual([70, 45]);
  });

  it('finds the cell nearest a point off the floor, within reach', () => {
    const g = room();
    expect(g.nearestCell(-0.7, 1.4, 2)).toBe(g.cellAt(0.5, 1.5));
    expect(g.nearestCell(2.2, 1.2, 2)).toBe(g.cellAt(2.5, 1.5));
    expect(g.nearestCell(5.8, 3.9, 2)).toBe(g.cellAt(4.5, 2.5));
    expect(g.nearestCell(-30, 1.5, 10)).toBe(-1);
    expect(g.nearestCell(-30, 1.5, 31)).toBe(g.cellAt(0.5, 1.5));
  });

  it('steps downhill, what a wall adds counted, a walker of its own preference under 0.4 taking a second way as good, and stays at the goal', () => {
    const g = room();
    const ends = g.field([g.cellAt(0.5, 0.5), g.cellAt(0.5, 2.5)]);
    const middle = g.cellAt(1.5, 1.5);
    expect(g.downhill(ends, middle, 0.1)).toBe(g.cellAt(0.5, 0.5));
    expect(g.downhill(ends, middle, 0.9)).toBe(g.cellAt(0.5, 2.5));
    // Within 4 of the best is as good; 5 more is not.
    const near = ends.slice();
    near[g.cellAt(0.5, 0.5)] = 4;
    expect(g.downhill(near, middle, 0.1)).toBe(g.cellAt(0.5, 0.5));
    near[g.cellAt(0.5, 0.5)] = 5;
    expect(g.downhill(near, middle, 0.1)).toBe(g.cellAt(0.5, 2.5));
    expect(g.downhill(ends, g.cellAt(0.5, 0.5), 0.1)).toBe(g.cellAt(0.5, 0.5));
    // With no way on nearer the goal, it stays: no step aside, however it likes to choose.
    expect(g.downhill(new Uint16Array(g.count).fill(14), middle, 0.1)).toBe(middle);
    // A wall with a door at the top: the far side is nearer the goal, but the way is round by the door.
    const door = room();
    door.addWall(2, 0, 2, 2, 100);
    const f = door.field([door.cellAt(0.5, 1.5)]);
    expect(f[door.cellAt(2.5, 1.5)]).toBe(48);
    expect(door.downhill(f, door.cellAt(2.5, 1.5), 0.9)).toBe(door.cellAt(2.5, 2.5));
    const apart = new NavGrid([{ outer: rect(0, 0, 2, 2) }, { outer: rect(4, 0, 6, 2) }], 1, TEST_WAY);
    const far = apart.cellAt(4.5, 0.5);
    expect(apart.downhill(apart.field([apart.cellAt(0.5, 0.5)]), far, 0.1)).toBe(far);
  });
});

describe('the numbers walkers find their way by', () => {
  const made = (way: Wayfinding): NavGrid => new NavGrid([{ outer: rect(0, 0, 5, 3) }], 1, way);

  it('adds what it was given for a cell along an edge, and keeps those numbers as given when the grid was made', () => {
    const plain = made({ ...TEST_WAY, edge: 0 });
    const f = plain.field([plain.cellAt(0.5, 1.5)]);
    expect(ACROSS.map((x) => f[plain.cellAt(x, 1.5)])).toEqual([0, 10, 20, 30, 40]);
    expect(ACROSS.map((x) => f[plain.cellAt(x, 0.5)])).toEqual([10, 14, 24, 34, 44]);
    // A step east into the last cell of the middle row, along the edge, and one north-east into a corner.
    const g = room();
    expect([plain.stepCost(plain.cellAt(3.5, 1.5), 0), g.stepCost(g.cellAt(3.5, 1.5), 0), g.stepCost(g.cellAt(3.5, 1.5), 4)]).toEqual([10, 17, 21]);
    const way = { edge: 7, within: 4, share: 0.4 };
    const kept = made(way);
    way.edge = 0;
    expect(kept.field([kept.cellAt(0.5, 1.5)])[kept.cellAt(4.5, 1.5)]).toBe(47);
  });

  it('spreads a crowd by the share and the nearness it was given, stepping downhill and making for the next cell alike', () => {
    const [all, none, close] = [made({ ...TEST_WAY, share: 1 }), made({ ...TEST_WAY, share: 0 }), made({ ...TEST_WAY, within: 3 })];
    const g = room();
    const ends = g.field([g.cellAt(0.5, 0.5), g.cellAt(0.5, 2.5)]);
    const middle = g.cellAt(1.5, 1.5);
    const [low, high] = [g.cellAt(0.5, 0.5), g.cellAt(0.5, 2.5)];
    expect([all, none, g].map((grid) => grid.downhill(ends, middle, 0.9))).toEqual([low, high, high]);
    expect([all, none, g].map((grid) => grid.downhill(ends, middle, 0.1))).toEqual([low, high, low]);
    expect([all, none, g].map((grid) => nextCell(grid, ends, 1.5, 1.5, middle, -1, false, undefined, 0.9))).toEqual([low, high, high]);
    expect([all, none, g].map((grid) => nextCell(grid, ends, 1.5, 1.5, middle, -1, false, undefined, 0.1))).toEqual([low, high, low]);
    // Four apart is as good within 4, not within 3.
    const near = ends.slice();
    near[low] = 4;
    expect([g, close].map((grid) => grid.downhill(near, middle, 0.1))).toEqual([low, high]);
    expect([g, close].map((grid) => nextCell(grid, near, 1.5, 1.5, middle, -1, false, undefined, 0.1))).toEqual([low, high]);
  });
});

/** Obstacles that count how often a walker asks whether its way crosses one. */
class Asked extends Obstacles {
  asked = 0;
  override crosses(ax: number, ay: number, bx: number, by: number): boolean {
    this.asked += 1;
    return super.crosses(ax, ay, bx, by);
  }
}

describe('making for the next cell', () => {
  const g = room();
  const c = (x: number, y: number): number => g.cellAt(x, y);
  const f = g.field([c(0.5, 1.5)]);

  it('makes for the cell nearest the goal, keeps making for it until there or something nearer shows, and never turns back', () => {
    expect(nextCell(g, f, 3.5, 1.5, c(3.5, 1.5), -1, false, undefined, 0.9)).toBe(c(2.5, 1.5));
    // On the way to it, nothing nearer in sight: still for it.
    expect(nextCell(g, f, 3.2, 1.5, c(3.5, 1.5), c(2.5, 1.5), false, undefined, 0.9)).toBe(c(2.5, 1.5));
    // In it: the next nearer.
    expect(nextCell(g, f, 2.6, 1.4, c(2.5, 1.5), c(2.5, 1.5), false, undefined, 0.9)).toBe(c(1.5, 1.5));
    // Making for a cell nearer than any round it: never back for one further.
    expect(nextCell(g, f, 3.5, 1.5, c(3.5, 1.5), c(1.5, 1.5), false, undefined, 0.9)).toBe(c(1.5, 1.5));
  });

  it('looks only at cells whose middle it can see past what stands in the way, and with none nearer in sight, once at its place, takes the step downhill', () => {
    const wall = new Obstacles();
    wall.add(2, 0, 2, 3);
    // At its place in its cell, nothing nearer in sight: the field's own step, through what is in the way.
    expect(nextCell(g, f, 2.5, 1.5, c(2.5, 1.5), c(2.5, 1.5), true, wall, 0.9)).toBe(c(1.5, 1.5));
    // Not yet at its place there: for it still.
    expect(nextCell(g, f, 2.7, 1.5, c(2.5, 1.5), c(2.5, 1.5), false, wall, 0.9)).toBe(c(2.5, 1.5));
    // A short screen in front: the cell behind it is not in sight; its own cell is the nearest that is, or, of its own preference, a way round as near.
    const screen = new Obstacles();
    screen.add(3, 1.2, 3, 1.8);
    expect(nextCell(g, f, 3.5, 1.5, c(3.5, 1.5), -1, false, screen, 0.9)).toBe(c(3.5, 1.5));
    expect(nextCell(g, f, 3.5, 1.5, c(3.5, 1.5), -1, false, screen, 0.1)).toBe(c(2.5, 2.5));
  });

  it('goes by the middle of its own cell to a cell it cannot see from where it stands, if it can see the middle', () => {
    // A wall's end, as a doorway's jamb, between a place off the middle of (2.5, 1.5) and the next
    // cell's middle (1.5, 1.5), but not between the two middles.
    const jamb = new Obstacles();
    jamb.add(2, 1.6, 2, 3);
    const [cell, next] = [c(2.5, 1.5), c(1.5, 1.5)];
    expect(jamb.crosses(2.4, 1.85, 1.5, 1.5)).toBe(true);
    expect(byTheMiddle(g, 2.4, 1.85, cell, next, jamb)).toBe(true);
    // At the middle, from where the way is the field's; or the next cell in sight: as it chose.
    expect(byTheMiddle(g, 2.5, 1.5, cell, next, jamb)).toBe(false);
    expect(byTheMiddle(g, 2.4, 1.55, cell, next, jamb)).toBe(false);
    // Nothing to keep clear of, or staying in its own cell: as it chose.
    expect(byTheMiddle(g, 2.4, 1.85, cell, next, undefined)).toBe(false);
    expect(byTheMiddle(g, 2.4, 1.85, cell, cell, jamb)).toBe(false);
    // The middle out of sight too, behind a piece of wall across the cell: as it chose.
    jamb.add(2.3, 1.7, 2.7, 1.7);
    expect(byTheMiddle(g, 2.4, 1.85, cell, next, jamb)).toBe(false);
  });

  it('asks what it can see only of cells nearer the goal than the one it makes for, as every walker asks at every step', () => {
    const wall = new Asked();
    wall.add(2, 0, 2, 3);
    expect(nextCell(g, f, 3.2, 1.5, c(3.5, 1.5), c(2.5, 1.5), false, wall, 0.9)).toBe(c(2.5, 1.5));
    expect(wall.asked).toBe(0);
  });

  it('spreads a crowd: of two cells within 4 of each other, a walker of its own preference under 0.4 takes the second', () => {
    const ends = g.field([c(0.5, 0.5), c(0.5, 2.5)]);
    expect(nextCell(g, ends, 1.5, 1.5, c(1.5, 1.5), -1, false, undefined, 0.1)).toBe(c(0.5, 0.5));
    expect(nextCell(g, ends, 1.5, 1.5, c(1.5, 1.5), -1, false, undefined, 0.9)).toBe(c(0.5, 2.5));
    const near = ends.slice();
    near[c(0.5, 0.5)] = 4;
    expect(nextCell(g, near, 1.5, 1.5, c(1.5, 1.5), -1, false, undefined, 0.39)).toBe(c(0.5, 0.5));
    expect(nextCell(g, near, 1.5, 1.5, c(1.5, 1.5), -1, false, undefined, 0.4)).toBe(c(0.5, 2.5));
    near[c(0.5, 0.5)] = 5;
    expect(nextCell(g, near, 1.5, 1.5, c(1.5, 1.5), -1, false, undefined, 0.1)).toBe(c(0.5, 2.5));
    // The nearer found second: the first is then the second way.
    const other = ends.slice();
    other[c(0.5, 2.5)] = 4;
    expect(nextCell(g, other, 1.5, 1.5, c(1.5, 1.5), -1, false, undefined, 0.1)).toBe(c(0.5, 2.5));
    expect(nextCell(g, other, 1.5, 1.5, c(1.5, 1.5), -1, false, undefined, 0.9)).toBe(c(0.5, 0.5));
  });
});

describe('the pace of a crowd and a walker\'s own way', () => {
  it('slows a walker by how many stand in the cell it makes for', () => {
    const p = { busy: 5, busyPace: 0.6, packed: 9, packedPace: 0.3 };
    expect([0, 5, 6, 9, 10, 40].map((n) => paceIn(p, n))).toEqual([1, 1, 0.6, 0.6, 0.3, 0.3]);
    expect([2, 3, 4, 5].map((n) => paceIn({ busy: 2, busyPace: 0.5, packed: 4, packedPace: 0.25 }, n))).toEqual([1, 0.5, 0.5, 0.25]);
  });

  it('gives each walker a fixed preference of its own, spread evenly over [0, 1)', () => {
    expect(preference(0)).toBe(0);
    // Steps of the golden ratio's fraction, in 32 bits, round the unit: no two walkers near in id near in preference.
    expect(preference(1)).toBe(2654435761 / 2 ** 32);
    expect(preference(2)).toBe(1013904226 / 2 ** 32);
    let under = 0;
    for (let id = 0; id < 10000; id += 1) {
      const p = preference(id);
      expect(p >= 0 && p < 1).toBe(true);
      if (p < 0.4) under += 1;
    }
    expect(Math.abs(under / 10000 - 0.4)).toBeLessThan(0.002);
  });
});

describe('taking a cell, and coming down to another floor', () => {
  it('takes the cell it stands in; off the floor, the nearest whose middle it can see, else the nearest, within reach', () => {
    const g = room();
    const wall = new Obstacles();
    wall.add(1.9, 3.3, 3.1, 3.3);
    expect(cellToTake(g, 2.2, 1.9, 5, wall)).toBe(g.cellAt(2.2, 1.9));
    // A metre north of the floor, the nearest cell's middle behind the wall: the nearest in sight,
    // along the edge east of it (review 0 of work unit 9, F10: until 4 December the nearest, walked
    // to through the wall).
    expect(cellToTake(g, 2.6, 4, 5, undefined)).toBe(g.cellAt(2.5, 2.5));
    expect(cellToTake(g, 2.6, 4, 5, wall)).toBe(g.cellAt(4.5, 2.5));
    // None in sight: the nearest; none within reach: none.
    const shut = new Obstacles();
    shut.add(-1, 3.2, 6, 3.2);
    expect(cellToTake(g, 2.6, 4, 5, shut)).toBe(g.cellAt(2.5, 2.5));
    expect(cellToTake(g, 2.6, 40, 5, wall)).toBe(-1);
  });

  it('comes down where it stands onto floor joined to the goal; else by the way down nearest on foot that lands on such floor; else none', () => {
    // Below, two rooms 2 m apart, as a road at the ground cuts a terminal's ground floor in two, the
    // goal in the east one; above, one floor over both, or two not joined, split over the gap.
    const below = new NavGrid([{ outer: rect(0, 0, 4, 3) }, { outer: rect(6, 0, 10, 3) }], 1, TEST_WAY);
    const above = new NavGrid([{ outer: rect(0, 0, 10, 3) }], 1, TEST_WAY);
    const split = new NavGrid([{ outer: rect(0, 0, 5, 3) }, { outer: rect(7, 0, 10, 3) }], 1, TEST_WAY);
    const toGoal = below.field([below.cellAt(9.5, 1.5)]);
    const way = (on: NavGrid, x: number, y: number): readonly [{ x: number; y: number }, Uint16Array] => [{ x, y }, on.field([on.cellAt(x, y)])];
    const [west, east, further] = [way(above, 0.5, 1.5), way(above, 6.8, 1.5), way(above, 9.5, 1.5)];
    expect(wayDown(above, below, 5, toGoal, [west, east, further], 8.5, 1.5)).toBe('here');
    // Over the west room, or over the gap nearer it: by the way down over the east room nearest on
    // foot, however the ways are listed (review 0 of work unit 9, F14: until 4 December where they
    // stood, the floor below reaching a claim hall, whichever).
    expect(wayDown(above, below, 5, toGoal, [west, east, further], 2.5, 1.5)).toBe(east[0]);
    expect(wayDown(above, below, 5, toGoal, [further, west, east], 2.5, 1.5)).toBe(east[0]);
    expect(wayDown(above, below, 5, toGoal, [west, further], 2.5, 1.5)).toBe(further[0]);
    expect(wayDown(above, below, 5, toGoal, [west, east], 4.8, 1.5)).toBe(east[0]);
    // No way down that lands on floor joined to the goal, or none they can walk to: none (until 4
    // December the same answer as coming down where they stood).
    expect(wayDown(above, below, 5, toGoal, [west], 2.5, 1.5)).toBe('none');
    expect(wayDown(split, below, 5, toGoal, [way(split, 0.5, 1.5), way(split, 8.5, 1.5)], 2.5, 1.5)).toBe('none');
    expect(wayDown(split, below, 5, toGoal, [way(split, 0.5, 1.5), way(split, 8.5, 1.5)], 7.5, 1.5)).toBe('here');
  });
});

describe('the ways about a room between places in it', () => {
  // A room 10 m by 6 m, a pillar 2 m square in its middle; places either side of the pillar, one by
  // a wall, and one in a corner.
  const inRoom = (x: number, y: number): boolean => x > 0 && x < 10 && y > 0 && y < 6;
  const inPillar = (x: number, y: number): boolean => x > 4 && x < 6 && y > 2 && y < 4;
  /** Whether a stretch keeps out of the pillar, looked at every centimetre. */
  const offPillar = (ax: number, ay: number, bx: number, by: number): boolean => {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.01));
    for (let k = 0; k <= n; k += 1) if (inPillar(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n)) return false;
    return true;
  };
  const places: [number, number][] = [[2, 3], [8, 3], [5, 5.5], [0.5, 0.5]];
  const box = [0, 0, 10, 6] as const;

  it('goes straight between places with nothing between, and round what stands between, by the shortest way it can see', () => {
    const open = roomWays(places, () => true, inRoom, box);
    expect(open.places).toBe(4);
    for (let i = 0; i < 4; i += 1) for (let j = 0; j < 4; j += 1) expect(open.via[i * 4 + j]).toEqual(i === j ? [] : places[j]);
    const ways = roomWays(places, offPillar, inRoom, box);
    // Round the pillar, every stretch off it, to the far side, turning at two points: what it can
    // go straight past it leaves out.
    const round = ways.via[0 * 4 + 1]!;
    expect(round.slice(-2)).toEqual(places[1]);
    expect(round.length / 2).toBe(3);
    let [x, y] = places[0], length = 0;
    for (let i = 0; i < round.length; i += 2) {
      expect(offPillar(x, y, round[i], round[i + 1])).toBe(true);
      length += Math.hypot(round[i] - x, round[i + 1] - y);
      [x, y] = [round[i], round[i + 1]];
    }
    // Hardly longer than the way round the pillar's corners, 6.47 m: not by the other places.
    expect(length).toBeGreaterThan(6.4);
    expect(length).toBeLessThan(7);
    // Places in sight of each other, still straight.
    expect(ways.via[0 * 4 + 2]).toEqual(places[2]);
    expect(ways.via[3 * 4 + 0]).toEqual(places[0]);
  });

  it('has no way between places a wall across the room parts', () => {
    const walled = (ax: number, ay: number, bx: number, by: number): boolean => (ax < 7) === (bx < 7) && ax !== 7 && bx !== 7;
    const ways = roomWays(places, walled, inRoom, box);
    expect(ways.via[0 * 4 + 1]).toBeNull();
    expect(ways.via[1 * 4 + 0]).toBeNull();
    expect(ways.via[0 * 4 + 2]).toEqual(places[2]);
  });
});

