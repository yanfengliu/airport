// Where the staff of a place come on duty and walk to their posts (src/sim/terminal/staff-doors.ts),
// on made-up places and floors: a row of three desks facing east, a checkpoint's lanes, a gate. The
// real plan's doors are held by test/people.test.ts: every walk clear of the walls, and everyone at
// a post through a change of shift created and removed at their own door.
// Bound: the points chosen, not the walk along them, which is the people's.

import { describe, expect, it } from 'vitest';
import { DESK_FROM_PASSENGER, LANE } from '../src/sim/terminal/fittings.ts';
import type { Place, PlaceKind } from '../src/sim/terminal/plan.ts';
import { type Floor, IN_LANE, type Point, postAt, staffWay } from '../src/sim/terminal/staff-doors.ts';

/** A place of a kind at the origin, its people facing east. */
const place = (kind: PlaceKind, heading = 0): Place => ({ id: 0, kind, name: kind, floor: 0, x: 0, y: 0, cell: 0, area: '', size: 0, room: -1, heading });
/** Three counters a desk's width apart, northwards. */
const row = [0, 2, 4].map((y) => ({ x: 0, y }));
/** A made-up floor: where a door may stand, the walks across nothing, and where a post may stand, by default where a door may. */
const floorOf = (open: Floor['open'], clear: Floor['clear'] = () => true, stand: Floor['stand'] = open, through: Floor['through'] = () => false): Floor => ({ open, stand, clear, through });
const open = floorOf(() => true);
/** A floor with a wall along y = `at`, across everything. */
const wallAcross = (at: number): Floor => floorOf((_x, y) => Math.abs(y - at) > 0.1, (_ax, ay, _bx, by) => !(Math.min(ay, by) < at && Math.max(ay, by) > at));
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
    const southWall = floorOf((_x, y) => y > -0.5);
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
    const tight = floorOf((_x, y) => y < -2.5 || y > 6.5);
    expect(staffWay(place('checkin'), row, tight).ways.map((w) => w[0])).toEqual([0, 1, 2].map((): Point => [behind, -3]));
    const none = floorOf(() => false, () => false);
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
    const way = staffWay(place('checkpoint'), lanes, floorOf(() => false, () => false));
    expect(way.makeshift).toBe(true);
    expect(round(way.ways)).toEqual(lanes.map((lane) => [[7.4, lane.y + aside], [6.6, lane.y + aside]]));
  });
});

describe('a gate', () => {
  it('stands its agent beside the reader on the far side from the middle, or the near side where the far is no floor', () => {
    // A lane 1 m north of the gate's middle: the far side is to the north.
    const lane = { x: 0, y: 1 };
    expect(near(postAt(place('holdroom'), lane, open), [0.4, 2.55])).toBe(true);
    const southOnly = floorOf((_x, y) => y < 1.5);
    expect(near(postAt(place('holdroom'), lane, southOnly), [0.4, -0.55])).toBe(true);
  });

  it('never stands an agent in the next lane: where its far side is off the walking floor, it stands where a body fits there, closer to the reader', () => {
    // Two lanes 0.8 m either side of the middle, glass 2.2 m north of it: walking floor to 1.6 m
    // north, room for a body to 1.95 m. The north lane's agent once stood on its near side, 0.05 m
    // from the south lane's line, as at 29 of the airport's gates.
    const lanes = [{ x: 0, y: 0.8 }, { x: 0, y: -0.8 }];
    const glass = floorOf((_x, y) => y < 1.6, () => true, (_x, y) => y < 1.95);
    const posts = lanes.map((lane) => postAt(place('holdroom'), lane, glass, lanes));
    expect(near(posts[0], [0.4, 1.8])).toBe(true);
    expect(near(posts[1], [0.4, -2.35])).toBe(true);
    const way = staffWay(place('holdroom'), lanes, glass);
    expect(way.ways.map((w) => w.at(-1))).toEqual(posts);
    for (const [i, [, y]] of posts.entries()) expect(Math.abs(y - lanes[1 - i].y)).toBeGreaterThanOrEqual(IN_LANE);
  });

  it('stands an agent on the near side only clear of the other lanes, midway between them if need be', () => {
    // Lanes 1 m either side of the middle, nowhere to stand north of 1.5 m: the north lane's agent
    // stands between the lanes, 1.25 m from its own and 0.75 m from the other, not 1.55 m from its
    // own and 0.45 m from the other.
    const lanes = [{ x: 0, y: 1 }, { x: 0, y: -1 }];
    const southOnly = floorOf((_x, y) => y < 1.5);
    expect(near(postAt(place('holdroom'), lanes[0], southOnly, lanes), [0.4, -0.25])).toBe(true);
    // Lanes 1.6 m apart, both north of the middle, the first along glass to its south, as at Gates C1
    // and F22: its reader stands on its north side, toward the other lane, and its agent midway
    // between the lanes, on the reader's side, behind the reader where the floor is clear of it.
    const byGlass = [{ x: 0, y: 0.2 }, { x: 0, y: 1.8 }];
    const reader = (x: number, y: number): boolean => Math.abs(x - 0.35) < 0.45 && Math.abs(y - 0.62) < 0.45;
    const glass = floorOf((x, y) => y > -0.4 && !reader(x, y));
    const spot = postAt(place('holdroom'), byGlass[0], glass, byGlass);
    expect(spot[0]).toBeCloseTo(-0.4, 9);
    expect(spot[1]).toBeCloseTo(1.0, 9);
    for (const lane of byGlass) expect(Math.abs(spot[1] - lane.y)).toBeGreaterThanOrEqual(IN_LANE);
  });

  it('brings its agent in by the doorway to the bridge, or beside the podium when the doorway is no floor', () => {
    const lane = { x: 0, y: 1 };
    const way = staffWay(place('holdroom'), [lane], open);
    expect(way.ways).toEqual([[[1.6, 1], postAt(place('holdroom'), lane, open)]]);
    const noDoorway = floorOf((x) => x < 1);
    expect(near(staffWay(place('holdroom'), [lane], noDoorway).ways[0][0], [0.4, 5])).toBe(true);
  });

  it('reaches a reader standing against glass by the doorway: the walk in is tested to a little short of the agent\'s spot', () => {
    // A lane 1 m north of the middle, its agent's spot 1.55 m beyond it, and glass just past the
    // spot; a walk keeps 0.2 m off the glass. As at Gates B22, C7 and D5.
    const lane = { x: 0, y: 1 };
    const glass = floorOf((_x, y) => y < 2.7, (_ax, ay, _bx, by) => Math.max(ay, by) < 2.5);
    const way = staffWay(place('holdroom'), [lane], glass);
    expect(way.makeshift).toBe(false);
    expect(way.ways).toEqual([[[1.6, 1], postAt(place('holdroom'), lane, glass)]]);
  });

  it('never brings an agent to a spot against a wall through the wall, however near the spot it crosses', () => {
    // A lane 1 m north of the middle, its agent's spot 1.55 m beyond it, a wall 0.3 m past the spot:
    // floor for a door beyond the wall, and behind the readers 2.5 m west. The walk in from beyond
    // the wall crosses it within the 0.4 m it is tested short of the spot, as at Gate C11.
    const lane = { x: 0, y: 1 };
    const crosses = (_ax: number, ay: number, _bx: number, by: number): boolean => Math.min(ay, by) < 2.85 && Math.max(ay, by) > 2.85;
    const beyond = floorOf((x, y) => y > 2.95 || x < -2.5, (ax, ay, bx, by) => !crosses(ax, ay, bx, by), undefined, crosses);
    const way = staffWay(place('holdroom'), [lane], beyond);
    expect(way.makeshift).toBe(false);
    expect(near(way.ways[0][0], [-3, 2.55])).toBe(true);
    expect(way.ways[0].every(([, y]) => y < 2.85)).toBe(true);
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
