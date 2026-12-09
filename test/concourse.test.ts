// The concourse of a floor and the rooms that lie across it (src/sim/terminal/concourse.ts), on
// made-up floors: a room's doorway opens on the concourse, and a room the walkers would go through
// rather than round is not walled.
//
// On 9 December 2026, with every restroom the map draws given walls: forty people in ten minutes
// walked through the corner of one that lies over the neck between a landside hall and the
// passage on from it, the only way between them; one restroom's doorway opened into the café next
// door, through its glass; two side by side opened only into each other; and one opened onto a
// pocket of floor walled in between three rooms.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { besideRoom, boxedRoom, cellsOutside, CONCOURSE_LEAST, concourseOf, DOOR_LEAST, doorOnConcourse, liesAcrossAWay, onTheConcourse, roundFrom, segmentsMeet } from '../src/sim/terminal/concourse.ts';

/** The terminals' cells, and what a walker counts a step through a room's wall. */
const CELL = 2.5;
const MOST = CONFIG.walking.roomWallThrough;
const rect = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
const floorOf = (outer: number[], holes: number[][] = []): NavGrid => new NavGrid([{ outer, holes }], CELL, CONFIG.walking.way);
const rooms = (...outers: number[][]) => outers.map((outer) => boxedRoom({ outer }));

describe('the concourse of a floor', () => {
  it('is the floor in no room; the two sides of a room across a corridor are two concourses', () => {
    // A corridor 10 m wide and 60 m long, a room right across the middle of it.
    const grid = floorOf(rect(0, 0, 60, 10));
    const all = rooms(rect(25, 0, 35, 10));
    const { on, inRoom } = concourseOf(grid, all);
    const [west, inside, east] = [grid.cellAt(6, 4), grid.cellAt(30, 4), grid.cellAt(54, 4)];
    expect([inRoom[west], inRoom[inside], inRoom[east]]).toEqual([0, 1, 0]);
    expect(on[inside]).toBe(-1);
    expect(on[west]).toBeGreaterThanOrEqual(0);
    expect(on[east]).toBeGreaterThanOrEqual(0);
    expect(on[west]).not.toBe(on[east]);
    // Every cell is on one of the two or in the room.
    for (let c = 0; c < grid.count; c += 1) expect(inRoom[c] === 1 || on[c] === on[west] || on[c] === on[east], `cell ${c}`).toBe(true);
    expect(onTheConcourse(grid, { on, inRoom }, all, 6, 4)).toBe(true);
    expect(onTheConcourse(grid, { on, inRoom }, all, 30, 4)).toBe(false);
    // Off the floor altogether.
    expect(onTheConcourse(grid, { on, inRoom }, all, 30, 14)).toBe(false);
  });

  it('is not a pocket left between rooms: less floor than makes a concourse, shut in by them', () => {
    // A hall 40 m by 30 m. Three rooms against its north wall leave 5 m by 5 m between them, shut
    // off from the hall by the third.
    const grid = floorOf(rect(0, 0, 40, 30));
    const all = rooms(rect(5, 20, 17.5, 30), rect(22.5, 20, 35, 30), rect(17.5, 20, 22.5, 25));
    const concourse = concourseOf(grid, all);
    const pocket = grid.cellAt(20, 27.5);
    expect(pocket).toBeGreaterThanOrEqual(0);
    expect(concourse.inRoom[pocket]).toBe(0);
    expect(5 * 5).toBeLessThan(CONCOURSE_LEAST);
    expect(concourse.on[pocket]).toBe(-1);
    expect(onTheConcourse(grid, concourse, all, 20, 27.5)).toBe(false);
    // The hall is one.
    expect(onTheConcourse(grid, concourse, all, 20, 10)).toBe(true);
  });

  it('is not joined across the corners of rooms: a step between two rooms that touch only at their corners is a step through them', () => {
    // Against the north wall of the hall, 5 m by 10 m of floor between one room to its west, one
    // to its east and one to its south; the rooms to the east and south touch only at a corner,
    // which is where four cells meet. The step slantwise across that corner, from the pocket to
    // the hall, is between two cells in no room.
    const grid = floorOf(rect(0, 0, 40, 30));
    const all = rooms(rect(5, 20, 15, 30), rect(20, 20, 30, 30), rect(10, 10, 20, 20));
    const concourse = concourseOf(grid, all);
    const [pocket, hall] = [grid.cellAt(18.75, 21.25), grid.cellAt(21.25, 18.75)];
    expect([concourse.inRoom[pocket], concourse.inRoom[hall]]).toEqual([0, 0]);
    expect([...grid.neighbours.subarray(pocket * 8, pocket * 8 + 8)]).toContain(hall);
    expect(concourse.on[hall]).toBeGreaterThanOrEqual(0);
    expect(5 * 10).toBeLessThan(CONCOURSE_LEAST);
    expect(concourse.on[pocket]).toBe(-1);
    expect(onTheConcourse(grid, concourse, all, 18.75, 21.25)).toBe(false);
  });

  it('has floor just outside a room on it only where no room\'s wall and no wall the map draws is between', () => {
    const grid = floorOf(rect(0, 0, 40, 30));
    // Two rooms side by side against the north wall.
    const all = rooms(rect(10, 20, 20, 30), rect(20, 20, 30, 30));
    const concourse = concourseOf(grid, all);
    // Outside the south wall of the first: the hall.
    expect(onTheConcourse(grid, concourse, all, 15, 19.2)).toBe(true);
    // Outside its east wall: the room next door.
    expect(onTheConcourse(grid, concourse, all, 20.8, 25)).toBe(false);
    // With a wall the map draws 0.4 m in front of its south wall, nothing of the hall is come to from there.
    const wall = (ax: number, ay: number, bx: number, by: number): boolean => segmentsMeet(ax, ay, bx, by, 8, 19.6, 22, 19.6);
    expect(onTheConcourse(grid, concourse, all, 15, 19.8, wall)).toBe(false);
    expect(onTheConcourse(grid, concourse, all, 15, 19.2, wall)).toBe(true);
  });

  it('is not joined through a wall the map draws: floor behind one is a concourse of its own, or a pocket', () => {
    const grid = floorOf(rect(0, 0, 40, 30));
    // A wall right across the hall 5 m from its east end, and a corner of the rest walled off.
    grid.addWall(35, 0, 35, 30, 120);
    grid.addWall(0, 22.5, 5, 22.5, 120);
    grid.addWall(5, 22.5, 5, 30, 120);
    const concourse = concourseOf(grid, []);
    const [hall, strip, corner] = [grid.cellAt(20, 15), grid.cellAt(37.5, 15), grid.cellAt(2.5, 27.5)];
    expect(concourse.on[hall]).toBeGreaterThanOrEqual(0);
    expect(concourse.on[strip]).toBeGreaterThanOrEqual(0);
    expect(concourse.on[strip]).not.toBe(concourse.on[hall]);
    expect(5 * 7.5).toBeLessThan(CONCOURSE_LEAST);
    expect(concourse.on[corner]).toBe(-1);
  });
});

describe('a room across a way', () => {
  it('is one right across a corridor: there is no way round it', () => {
    const grid = floorOf(rect(0, 0, 60, 10));
    const room = { outer: rect(25, 0, 35, 10) };
    expect(liesAcrossAWay(grid, concourseOf(grid, [boxedRoom(room)]), room, MOST)).toBe(true);
  });

  it('is not one against the wall of a hall, or in the middle of it: the way round is a few steps', () => {
    const grid = floorOf(rect(0, 0, 60, 30));
    for (const outer of [rect(25, 0, 35, 10), rect(25, 10, 35, 20), rect(0, 0, 10, 10)]) {
      const room = { outer };
      expect(liesAcrossAWay(grid, concourseOf(grid, [boxedRoom(room)]), room, MOST), outer.join(' ')).toBe(false);
    }
  });

  it('is one where the way round is further than a walker goes rather than through a wall, and not where it is nearer', () => {
    // A corridor 10 m wide round a block, the room across one side of it. Round a block 20 m by
    // 10 m the other way is some 90 m; round one 80 m by 40 m, some 270 m. A walker counts a
    // room's wall as 150 m.
    expect(MOST).toBe(600);
    const near = floorOf(rect(0, 0, 40, 30), [rect(10, 10, 30, 20)]);
    const nearRoom = { outer: rect(15, 0, 25, 10) };
    expect(liesAcrossAWay(near, concourseOf(near, [boxedRoom(nearRoom)]), nearRoom, MOST)).toBe(false);
    const far = floorOf(rect(0, 0, 100, 60), [rect(10, 10, 90, 50)]);
    const farRoom = { outer: rect(45, 0, 55, 10) };
    expect(liesAcrossAWay(far, concourseOf(far, [boxedRoom(farRoom)]), farRoom, MOST)).toBe(true);
    // The same far room is not across a way to a walker who counts a wall as dearer than the way round.
    expect(liesAcrossAWay(far, concourseOf(far, [boxedRoom(farRoom)]), farRoom, 1500)).toBe(false);
  });

  it('counts a wall the map draws in the way round at what the grid counts it, and another room in the way as no way', () => {
    const grid = floorOf(rect(0, 0, 60, 30));
    const room = { outer: rect(25, 0, 35, 10) };
    // The rest of the hall's width is shut by a wall on the grid, dear to step through but not as
    // dear as a room's: walkers go through it rather than the room.
    grid.addWall(30, 10, 30, 30, 120);
    expect(liesAcrossAWay(grid, concourseOf(grid, [boxedRoom(room)]), room, MOST)).toBe(false);
    // Shut by a wall dearer than a room's, or by another room: the room is across the way.
    const shut = floorOf(rect(0, 0, 60, 30));
    shut.addWall(30, 10, 30, 30, 700);
    expect(liesAcrossAWay(shut, concourseOf(shut, [boxedRoom(room)]), room, MOST)).toBe(true);
    const hall = floorOf(rect(0, 0, 60, 30));
    const other = { outer: rect(25, 10, 35, 30) };
    expect(liesAcrossAWay(hall, concourseOf(hall, [boxedRoom(room), boxedRoom(other)]), room, MOST)).toBe(true);
  });

  it('is not one with concourse on one side only', () => {
    // At the end of a corridor: nothing beyond it to come from.
    const grid = floorOf(rect(0, 0, 60, 10));
    const room = { outer: rect(50, 0, 60, 10) };
    expect(liesAcrossAWay(grid, concourseOf(grid, [boxedRoom(room)]), room, MOST)).toBe(false);
  });
});

describe('the way into a room', () => {
  // A room's door is in one of its edges, the whole edge. On 9 December, with the door in the
  // longest edge that had any floor outside, 37 of the 134 shops, cafés and lounges opened only into
  // the room next door, and those going in and out walked through its glass.
  const every = (): boolean => true;
  // Edge 0 runs along y = 0 from x = 0 to 10, edge 1 up x = 10, edge 2 back along y = 10, edge 3 down x = 0.
  const square = rect(0, 0, 10, 10);

  it('is in the edge with most concourse outside, not the longest edge onto the room next door', () => {
    // A hall 60 m by 30 m. The room stands in its north-west corner, 10 m wide and 20 m deep, and
    // another room, 20 m wide, beside it to the east: only its south edge, 10 m, has the hall outside.
    const grid = floorOf(rect(0, 0, 60, 30));
    const room = rect(0, 10, 10, 30);
    const all = rooms(room, rect(10, 10, 30, 30));
    const concourse = concourseOf(grid, all);
    const on = (x: number, y: number): boolean => onTheConcourse(grid, concourse, all, x, y);
    // The east edge is the longest and has floor outside, the other room's.
    expect(grid.cellAt(12.5, 20)).toBeGreaterThanOrEqual(0);
    expect(doorOnConcourse(room, every, on)).toBe(0);
    // Without the south edge to have it, none.
    expect(doorOnConcourse(room, (edge) => edge !== 0, on)).toBe(-1);
  });

  it('counts the concourse a step and two steps out, the outward side of each edge whichever way round the outline runs', () => {
    // Floor only inside the room and beyond its north edge: the door is in the north edge, with
    // the outline given either way round. (The room's own floor is never the concourse where it is
    // asked; here a made-up concourse has it, to show the inside of an edge is not its outside.)
    const north = (x: number, y: number): boolean => y > 0 && x > 0 && x < 10;
    expect(doorOnConcourse(square, every, north)).toBe(2);
    // Clockwise, the same edge, from (10, 10) to (0, 10), is the outline's first.
    const clockwise = [0, 10, 10, 10, 10, 0, 0, 0];
    expect(doorOnConcourse(clockwise, every, north)).toBe(0);
    // A strip of floor less than two steps deep outside the south edge, between it and another
    // room's glass, say, is not where a door opens.
    expect(doorOnConcourse(square, every, (_x, y) => y < 0 && y > -1.2)).toBe(-1);
    expect(doorOnConcourse(square, every, (_x, y) => y < 0 && y > -2)).toBe(0);
  });

  it('needs at least a metre of concourse outside an edge; the longer edge wins a tie, then the first', () => {
    expect(DOOR_LEAST).toBe(1);
    // Concourse outside half a metre of the south edge: not enough for a door. A metre and a half is.
    expect(doorOnConcourse(square, every, (x, y) => y < 0 && x > 3 && x < 3.6)).toBe(-1);
    expect(doorOnConcourse(square, every, (x, y) => y < 0 && x > 3 && x < 4.5)).toBe(0);
    // Concourse all round a square: the first edge. All round a rectangle: the first long edge.
    const outside = (x: number, y: number): boolean => x < 0 || y < 0 || x > 10 || y > 10;
    expect(doorOnConcourse(square, every, outside)).toBe(0);
    const long = rect(0, 0, 4, 10);
    expect(doorOnConcourse(long, every, (x, y) => x < 0 || y < 0 || x > 4 || y > 10)).toBe(1);
    // As much outside a short edge as a long one, two metres each: the long edge.
    expect(doorOnConcourse(long, every, (x, y) => (y < 0 && x > 1 && x < 3) || (x > 4 && y > 1 && y < 3))).toBe(1);
    // More concourse outside a short edge than a long one: the short edge.
    expect(doorOnConcourse(long, every, (x, y) => y < 0 || (x > 4 && y < 2))).toBe(0);
    // An edge `usable` says no to is passed over, however much concourse is outside it.
    expect(doorOnConcourse(square, (edge) => edge !== 0, outside)).toBe(1);
  });
});

describe('the concourse beside a room, and how far round it a way in is', () => {
  // What a shop, café or lounge with concourse beside it far from every way in is given another
  // door by (src/sim/terminal/fittings.ts, `moreDoors`), and a room across a way is found by. A
  // hall 60 m by 30 m with a room 10 m square in the middle of it: four cells by four of the grid
  // in the room, the grid's cells 2.5 m.
  const grid = floorOf(rect(0, 0, 60, 30));
  const poly = { outer: rect(25, 10, 35, 20) };
  const concourse = concourseOf(grid, rooms(poly.outer));
  const at = (ids: readonly number[]): string[] => ids.map((id) => `${grid.cx[id]},${grid.cy[id]}`).sort();
  const inRoom = [...Array(grid.count).keys()].filter((id) => concourse.inRoom[id]);

  it('is the ring of concourse a step from the floor of the room', () => {
    expect(inRoom.length).toBe(16);
    const beside = besideRoom(grid, concourse, poly);
    // Six cells by six round the four by four.
    expect(beside.length).toBe(20);
    expect(new Set(beside).size).toBe(20);
    for (const id of beside) {
      expect(concourse.on[id]).toBeGreaterThanOrEqual(0);
      expect(inRoom.some((r) => Math.max(Math.abs(grid.cx[r] - grid.cx[id]), Math.abs(grid.cy[r] - grid.cy[id])) <= CELL + 1e-9), `cell ${id}`).toBe(true);
    }
  });

  it('asks a step and two steps outside an edge, on its outward side whichever way round the outline runs', () => {
    expect(at(cellsOutside(grid, concourse, poly.outer, 3))).toEqual(['23.75,11.25', '23.75,13.75', '23.75,16.25', '23.75,18.75']);
    expect(at(cellsOutside(grid, concourse, poly.outer, 1))).toEqual(['36.25,11.25', '36.25,13.75', '36.25,16.25', '36.25,18.75']);
    // The same room, its outline the other way round: its west edge is its second, its east its fourth.
    const other = [35, 10, 25, 10, 25, 20, 35, 20];
    expect(at(cellsOutside(grid, concourse, other, 1))).toEqual(at(cellsOutside(grid, concourse, poly.outer, 3)));
    expect(at(cellsOutside(grid, concourse, other, 3))).toEqual(at(cellsOutside(grid, concourse, poly.outer, 1)));
  });

  it('counts how far it is round the room, through none of its floor, and no further than asked', () => {
    const west = cellsOutside(grid, concourse, poly.outer, 3);
    const far = roundFrom(grid, concourse, west, 1000);
    // From the west side to the east round a corner: a step across, three along and another across,
    // 58 tenths of a cell, from the cells at the ends of the side, and a step more from the middles.
    expect(cellsOutside(grid, concourse, poly.outer, 1).map((id) => far.get(id)).sort()).toEqual([58, 58, 68, 68]);
    expect(inRoom.filter((id) => far.has(id))).toEqual([]);
    expect(far.size).toBe(grid.count - inRoom.length);
    // Out to a straight step: the four themselves, the four west of them and one north and one south, and no step across.
    const near = roundFrom(grid, concourse, west, 10);
    expect([...near.values()].sort()).toEqual([0, 0, 0, 0, 10, 10, 10, 10, 10, 10]);
  });
});
