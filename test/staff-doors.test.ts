// Where the staff of a place come on duty and walk to their posts (src/sim/terminal/staff-doors.ts),
// on made-up places and floors: a row of three desks facing east, a checkpoint's lanes, a gate. The
// real plan's doors are held by test/people.test.ts: every walk clear of the walls, and everyone at
// a post through a change of shift created and removed at their own door.
// Bound: the points chosen, not the walk along them, which is the people's.

import { describe, expect, it } from 'vitest';
import { DESK_FROM_PASSENGER, LANE } from '../src/sim/terminal/fittings.ts';
import type { Place, PlaceKind } from '../src/sim/terminal/plan.ts';
import { type Floor, type Point, postAt, staffWay } from '../src/sim/terminal/staff-doors.ts';

/** A place of a kind at the origin, its people facing east. */
const place = (kind: PlaceKind, heading = 0): Place => ({ id: 0, kind, name: kind, floor: 0, x: 0, y: 0, cell: 0, area: '', size: 0, room: -1, heading });
/** Three counters a desk's width apart, northwards. */
const row = [0, 2, 4].map((y) => ({ x: 0, y }));
const open: Floor = { open: () => true, clear: () => true };
/** A floor with a wall along y = `at`, across everything. */
const wallAcross = (at: number): Floor => ({ open: (_x, y) => Math.abs(y - at) > 0.1, clear: (_ax, ay, _bx, by) => !(Math.min(ay, by) < at && Math.max(ay, by) > at) });
/** Metres from the passengers' spots to where the check-in agents stand. */
const behind = DESK_FROM_PASSENGER + 0.3;
const b = Math.round(behind * 100) / 100;
const near = (a: Point, c: Point): boolean => Math.hypot(a[0] - c[0], a[1] - c[1]) < 1e-9;
const round = (ways: Point[][]): number[][][] => ways.map((w) => w.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]));

describe('a row of desks', () => {
  it('puts the door beyond the near end of the agents\' aisle, and walks each agent along the aisle to the desk', () => {
    const way = staffWay(place('checkin'), row, open);
    expect(way.makeshift).toBe(false);
    expect(round(way.ways)).toEqual([[[b, -1.5], [b, 0]], [[b, -1.5], [b, 0], [b, 2]], [[b, -1.5], [b, 0], [b, 4]]]);
    // Nothing of the walk is on the travellers' side of the desks.
    for (const point of way.ways.flat()) expect(point[0]).toBeGreaterThanOrEqual(behind - 1e-9);
  });

  it('takes the far end when the near end is no floor, or a wall stands between it and the aisle', () => {
    const southWall: Floor = { open: (_x, y) => y > -0.5, clear: () => true };
    for (const floor of [southWall, wallAcross(-0.75)]) {
      const way = staffWay(place('checkin'), row, floor);
      expect(round(way.ways)).toEqual([[[b, 5.5], [b, 4], [b, 0]], [[b, 5.5], [b, 4], [b, 2]], [[b, 5.5], [b, 4]]]);
    }
  });

  it('brings those past a wall across the aisle by the door at its other end', () => {
    // A wall between the first desk and the second: the first comes by the near end, the others by the far.
    const way = staffWay(place('checkin'), row, wallAcross(1));
    expect(way.makeshift).toBe(false);
    expect(round(way.ways)).toEqual([[[b, -1.5], [b, 0]], [[b, 5.5], [b, 4], [b, 2]], [[b, 5.5], [b, 4]]]);
  });

  it('goes further off when both ends are closed close by, and comes and goes from the aisle itself only when nowhere will do', () => {
    // No floor within 2 m of the aisle's ends: the doors 3 m beyond them.
    const tight: Floor = { open: (_x, y) => y < -2.5 || y > 6.5, clear: () => true };
    expect(staffWay(place('checkin'), row, tight).ways.map((w) => w[0])).toEqual([0, 1, 2].map((): Point => [behind, -3]));
    const none: Floor = { open: () => false, clear: () => false };
    const way = staffWay(place('checkin'), row, none);
    expect(way.makeshift).toBe(true);
    expect(round(way.ways)).toEqual([[[b, 0]], [[b, 2]], [[b, 4]]]);
  });

  it('turns with its place: a row facing north has its agents to the north of it', () => {
    const north = staffWay(place('checkin', Math.PI / 2), [0, -2, -4].map((x) => ({ x, y: 0 })), open);
    for (const point of north.ways.flat()) expect(point[1]).toBeCloseTo(behind, 9);
  });

  it('runs a row of one across its heading: the door beside the desk, on the agents\' side', () => {
    expect(round(staffWay(place('checkin'), [{ x: 0, y: 0 }], open).ways)).toEqual([[[b, -1.5], [b, 0]]]);
    expect(round(staffWay(place('checkin', Math.PI / 2), [{ x: 0, y: 0 }], open).ways)).toEqual([[[1.5, b], [0, b]]]);
  });
});

describe('a checkpoint', () => {
  const lanes = [0, 3, 6].map((y) => ({ x: 0, y }));
  const aside = LANE.belt - 0.9;

  it('walks its officers along an aisle past the ends of the belts, and in to where the bags come off', () => {
    const way = staffWay(place('checkpoint'), lanes, open);
    for (const [i, lane] of lanes.entries()) {
      const walk = way.ways[i];
      expect(near(walk[0], [7.4, aside - 1.5])).toBe(true);
      expect(near(walk.at(-1)!, postAt(place('checkpoint'), lane, open))).toBe(true);
      expect(near(walk.at(-1)!, [6.6, lane.y + aside])).toBe(true);
      // The step before the post is the aisle beside it, further along than the officer stands.
      expect(near(walk.at(-2)!, [7.4, lane.y + aside])).toBe(true);
    }
  });

  it('brings its officers from their own place in the aisle when no door will do, not from the belt', () => {
    const way = staffWay(place('checkpoint'), lanes, { open: () => false, clear: () => false });
    expect(way.makeshift).toBe(true);
    expect(round(way.ways)).toEqual(lanes.map((lane) => [[7.4, lane.y + aside], [6.6, lane.y + aside]]));
  });
});

describe('a gate', () => {
  it('stands its agent beside the reader on the far side from the middle, or the near side where the far is no floor', () => {
    // A lane 1 m north of the gate's middle: the far side is to the north.
    const lane = { x: 0, y: 1 };
    expect(near(postAt(place('holdroom'), lane, open), [0.4, 2.55])).toBe(true);
    const southOnly: Floor = { open: (_x, y) => y < 1.5, clear: () => true };
    expect(near(postAt(place('holdroom'), lane, southOnly), [0.4, -0.55])).toBe(true);
  });

  it('brings its agent in by the doorway to the bridge, or beside the podium when the doorway is no floor', () => {
    const lane = { x: 0, y: 1 };
    const way = staffWay(place('holdroom'), [lane], open);
    expect(way.ways).toEqual([[[1.6, 1], postAt(place('holdroom'), lane, open)]]);
    const noDoorway: Floor = { open: (x) => x < 1, clear: () => true };
    expect(near(staffWay(place('holdroom'), [lane], noDoorway).ways[0][0], [0.4, 5])).toBe(true);
  });

  it('reaches a reader standing against glass by the doorway: the walk in is tested to a little short of the agent\'s spot', () => {
    // A lane 1 m north of the middle, its agent's spot 1.55 m beyond it, and glass just past the
    // spot; a walk keeps 0.2 m off the glass. As at Gates B22, C7 and D5.
    const lane = { x: 0, y: 1 };
    const glass: Floor = { open: (_x, y) => y < 2.7, clear: (_ax, ay, _bx, by) => Math.max(ay, by) < 2.5 };
    const way = staffWay(place('holdroom'), [lane], glass);
    expect(way.makeshift).toBe(false);
    expect(way.ways).toEqual([[[1.6, 1], postAt(place('holdroom'), lane, glass)]]);
  });

  it('brings the agent of a lane cut off from the doorway by a wall in by a door on its own side', () => {
    // Lanes 1 m either side of the middle, a wall along the middle: the doorway, on the first lane's
    // side, has a clear walk to the first lane's reader only.
    const lanes = [{ x: 0, y: 1 }, { x: 0, y: -1 }];
    const way = staffWay(place('holdroom'), lanes, wallAcross(0));
    expect(way.makeshift).toBe(false);
    expect(near(way.ways[0][0], [1.6, 1])).toBe(true);
    // Each walk keeps to its own side of the wall.
    expect(way.ways[0].every(([, y]) => y > 0)).toBe(true);
    expect(way.ways[1].every(([, y]) => y < 0)).toBe(true);
  });
});
