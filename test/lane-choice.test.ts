// Which lanes of a road keep a driver on its way, and how it gets into them. A driver plans for the
// junctions it can see, as far off as it looks and however many links the map has cut the road
// into; knows of each as it comes into view, and not only from the start of a road; keeps the lane
// a turn needs through the short pieces of a junction on the way to it; and, where no lane of its
// road runs into the lane it will need, keeps to the nearest. On a street, as on a freeway, a
// driver who has to move over beside someone eases back to go in behind them; and on a street one
// who has to join a slow file slows to its speed in time, waits at the last place it can move over
// if it must, and is let in there. A way a driver plans asks no more changes of lane on a road
// than the road gives room for at its speed, which is where drivers in traffic stop missing turns.
// A driver going on past a curb keeps out of its kerb lane where its way lets it: it comes onto a
// curb road in another lane where those loading stand near its start, and where its way needs the
// kerb lane only on the next road it moves over there.
// Bound: made-up streets of a few ways. What a driver does inside a junction itself is not held:
// there a turn is still made from any lane.

import { describe, expect, it } from 'vitest';
import type { RoadClass } from '../src/shared/layout.ts';
import { CONFIG } from '../src/sim/config.ts';
import { CLEAR_START } from '../src/sim/roads/airport.ts';
import { drivable, lanesFor, lookDistance, movedOverBy } from '../src/sim/roads/lane-choice.ts';
import { VEHICLE_LENGTH, type Vehicle, type VehicleKind } from '../src/sim/roads/traffic.ts';
import { fittedScene, flow, park, place, run, turningLane, type FittedScene } from './helpers/road-scenes.ts';
import { drive, enter, scene, type Scene, type Way } from './helpers/small-roads.ts';

const S = 'secondary' as const;
/** The limit on the made-up streets, m/s: a driver on them looks 520 m ahead. */
const SPEED = 13;

/** The lanes of `way` that keep a driver in a vehicle `length` metres long, a car's unless said, `s` metres along it on its way by the ways in `route`, and how far along it works them out again. */
function choice(on: Scene, way: number, s: number, route: readonly number[], length = VEHICLE_LENGTH.car): { lanes: [number, number]; again: number } {
  const got = lanesFor(on.net, on.net.links[on.link(way)], s, route.map(on.link), 0, -1, { lo: 0, hi: 0, again: 0 }, length);
  return { lanes: [got.lo, got.hi], again: got.again };
}
const lanes = (on: Scene, way: number, s: number, route: readonly number[], length = VEHICLE_LENGTH.car): [number, number] => choice(on, way, s, route, length).lanes;

/** The street with a turning lane 19 m long (`turningLane`), the road before it cut into `pieces` of `each` metres: ways 0 to `pieces` - 1, then the piece with the turning lane, the road on and the road off. */
function cut(pieces: number, each: number): { on: FittedScene; turning: number[]; straight: number[] } {
  const ways: Way[] = [];
  for (let i = 0; i < pieces; i += 1) ways.push({ pts: [[(i - pieces) * each, 0], [(i + 1 - pieces) * each, 0]], lanes: 2, back: 0, cls: S });
  ways.push({ pts: [[0, 0], [19, 0]], lanes: 3, back: 0, cls: S }, { pts: [[19, 0], [519, 0]], lanes: 2, back: 0, cls: S }, { pts: [[19, 0], [49, -4], [74, -16], [89, -36], [94, -200]], lanes: 1, back: 0, cls: S });
  const along = Array.from({ length: pieces }, (_, i) => i + 1);
  return { on: fittedScene(ways, SPEED), turning: [...along, pieces + 2], straight: [...along, pieces + 1] };
}

describe('the lanes that keep a driver on its way', () => {
  it('are worked out again where the next junction comes into view, and not only from the start of a road', () => {
    // 500 m to a turning lane 70 m long: the turn at its end is 570 m from the start of the road, and a driver looks 520 m.
    const on = turningLane(70, SPEED);
    const road = on.net.links[on.link(0)];
    expect(lookDistance(road)).toBe(520);
    // From 10 m along, the turn is not in view: either lane, and the lanes are to be worked out again 50 m along.
    expect(choice(on, 0, 10, [1, 3]).lanes).toEqual([0, 1]);
    expect(choice(on, 0, 10, [1, 3]).again).toBeCloseTo(50, 1);
    expect(choice(on, 0, 49, [1, 3]).lanes).toEqual([0, 1]);
    // From there it is: the lane beside the turning lane, and nothing more will come into view from this road.
    expect(choice(on, 0, 51, [1, 3])).toEqual({ lanes: [1, 1], again: Infinity });
    expect(choice(on, 0, 51, [1, 2])).toEqual({ lanes: [0, 1], again: Infinity });
    // A road longer than a driver looks: nothing in view until the junction at its end is.
    const long = turningLane(19, SPEED, 900);
    expect(choice(long, 0, 100, [1, 3]).lanes).toEqual([0, 1]);
    expect(choice(long, 0, 100, [1, 3]).again).toBeCloseTo(380, 1);
    expect(choice(long, 0, 381, [1, 3]).again).toBeCloseTo(399, 1);
    expect(choice(long, 0, 400, [1, 3])).toEqual({ lanes: [1, 1], again: Infinity });
  });

  it('are moved into by a driver who came onto the road before its turn was in view', () => {
    const on = turningLane(70, SPEED);
    const road = on.net.links[on.link(0)];
    const car = place(on, 'car', [0, 1, 3], 0, 20, 12);
    const wanted: string[] = [];
    let movedAt = Infinity;
    run(on, 60, () => {
      if (car.gone || car.link !== road.id) return;
      const now = `${car.laneLo}-${car.laneHi}`;
      if (wanted[wanted.length - 1] !== now) wanted.push(now);
      // Once it knows: from 50 m along.
      if (car.s > 50 + 13 * CONFIG.dt) expect(now).toBe('1-1');
      if (car.lane === 1 && movedAt === Infinity) movedAt = car.s;
    });
    expect(wanted).toEqual(['0-1', '1-1']);
    // It is across within a hundred metres of knowing, with four hundred still to go; and takes its turn.
    expect(movedAt).toBeLessThan(150);
    expect(on.traffic.stats.missedTurns).toBe(0);
    expect(on.net.links[car.link].edge).toBe(3);
  });

  it('are known as far off as a driver looks, however many links the road is cut into', () => {
    // Ten pieces of 40 m before the turning lane: the turn is 419 m and eleven junctions from the start of the first.
    const ten = cut(10, 40);
    for (const piece of [0, 3, 9]) {
      expect(lanes(ten.on, piece, 5, ten.turning.slice(piece)), `piece ${piece}`).toEqual([1, 1]);
      expect(lanes(ten.on, piece, 5, ten.straight.slice(piece)), `piece ${piece}`).toEqual([0, 1]);
    }
    // Twenty: from 5 m along the eighth the turn is 534 m off, and from 19 m along it, or from the ninth, it is in view.
    const twenty = cut(20, 40);
    expect(choice(twenty.on, 7, 5, twenty.turning.slice(7)).lanes).toEqual([0, 1]);
    expect(choice(twenty.on, 7, 5, twenty.turning.slice(7)).again).toBeCloseTo(19, 1);
    expect(lanes(twenty.on, 7, 20, twenty.turning.slice(7))).toEqual([1, 1]);
    expect(lanes(twenty.on, 8, 5, twenty.turning.slice(8))).toEqual([1, 1]);
    expect(lanes(twenty.on, 0, 5, twenty.turning)).toEqual([0, 1]);
  });

  it('are kept through the short piece of a junction on the way to the turn', () => {
    // 300 m of road, a piece of 24 m that a side street leaves at the end of, and 100 m more to the turning lane.
    const ways: Way[] = [
      { pts: [[-424, 0], [-124, 0]], lanes: 2, back: 0, cls: S },
      { pts: [[-124, 0], [-100, 0]], lanes: 2, back: 0, cls: S },
      { pts: [[-100, 0], [0, 0]], lanes: 2, back: 0, cls: S },
      { pts: [[0, 0], [19, 0]], lanes: 3, back: 0, cls: S },
      { pts: [[19, 0], [519, 0]], lanes: 2, back: 0, cls: S },
      { pts: [[19, 0], [49, -4], [74, -16], [89, -36], [94, -200]], lanes: 1, back: 0, cls: S },
      { pts: [[-100, 0], [-100, -150]], lanes: 1, back: 0, cls: S },
    ];
    const on = fittedScene(ways, SPEED);
    // The piece is of the junction: short, and with a road turning off it, its lanes do not each lead somewhere of their own.
    const piece = on.net.links[on.link(1)];
    expect([piece.len, piece.pointed]).toEqual([24, false]);
    // Bound for the turning lane a driver is in the lane beside it before the junction, on its piece and after.
    for (const [way, route] of [[0, [1, 2, 3, 5]], [1, [2, 3, 5]], [2, [3, 5]]] as const) expect(lanes(on, way, 5, route), `way ${way}`).toEqual([1, 1]);
    expect(lanes(on, 0, 5, [1, 2, 3, 4])).toEqual([0, 1]);
    // The turn at the end of the piece itself, into the side street, is made from either lane still, as the traffic
    // makes it (`RoadNet.leadsTo`): which lane a turn inside a junction is made from is not settled here.
    expect(piece.next.map((c) => [on.net.links[c.link].edge, c.lo, c.hi])).toEqual([[2, 0, 1], [6, 1, 1]]);
    expect(lanes(on, 1, 5, [6])).toEqual([0, 1]);
    expect(lanes(on, 0, 200, [1, 6])).toEqual([0, 1]);
    // And a car that starts in the other lane is across before the junction, goes through it in that lane and takes its turn.
    const car = place(on, 'car', [0, 1, 2, 3, 5], 0, 20, 12);
    const through = new Set<number>();
    run(on, 60, () => {
      if (!car.gone && car.link === piece.id) through.add(car.lane);
    });
    expect([...through]).toEqual([1]);
    expect(on.traffic.stats.missedTurns).toBe(0);
    expect(on.net.links[car.link].edge).toBe(5);
  });

  it('are the one lane a new lane opens for, on the short piece of a junction before it', () => {
    // A right turn at a junction onto a road of two lanes, and right again 200 m along it from its second lane. The turn is marked from the
    // right lane of the junction's piece, which runs into the road's first lane; the second opens there, for that lane.
    const ways: Way[] = [
      { pts: [[-324, 0], [-24, 0]], lanes: 2, back: 0, cls: S },
      { pts: [[-24, 0], [0, 0]], lanes: 2, back: 0, cls: S },
      { pts: [[0, 0], [300, 0]], lanes: 2, back: 0, cls: S },
      { pts: [[0, 0], [0, -200]], lanes: 2, back: 0, cls: S },
      { pts: [[0, -200], [0, -500]], lanes: 1, back: 0, cls: S },
      { pts: [[0, -200], [-200, -200]], lanes: 1, back: 0, cls: S },
    ];
    const on = fittedScene(ways, SPEED);
    const piece = on.net.links[on.link(1)];
    const road = on.net.links[on.link(3)];
    expect([piece.len, piece.pointed]).toEqual([24, false]);
    expect(on.net.connection(piece.id, road.id)).toMatchObject({ lo: 1, hi: 1, base: 0, opensLeft: 0, opensRight: 1 });
    expect(road.runIn).toEqual([1, 0]);
    expect(lanes(on, 3, 5, [5])).toEqual([1, 1]);
    // On the piece every lane makes the turn, into the road's first lane; only the right one is taken into the second. So that is the lane
    // to be in, on the piece and before it, though the left one runs in as near.
    expect(lanes(on, 1, 5, [3, 5])).toEqual([1, 1]);
    expect(lanes(on, 0, 5, [1, 3, 5])).toEqual([1, 1]);
    // Bound straight on down that road, either.
    expect(lanes(on, 1, 5, [3, 4])).toEqual([0, 1]);
    // A car from the left lane is across before the junction, comes round into the new lane and takes its second turn from it.
    const car = place(on, 'car', [0, 1, 3, 5], 0, 20, 12);
    const held = new Set<string>();
    run(on, 60, () => {
      if (!car.gone && (car.link === piece.id || car.link === road.id)) held.add(`${on.net.links[car.link].edge}: ${car.lane} from ${car.fromLane}`);
    });
    expect([...held]).toEqual(['1: 1 from 1', '3: 1 from 1']);
    expect(on.traffic.stats.missedTurns).toBe(0);
    expect(on.net.links[car.link].edge).toBe(5);
  });

  it('are those that run in nearest to the lane wanted, where none runs into it', () => {
    // Three lanes and a slip road from the left become four for 100 m, and the first of the four leaves to the left:
    // the slip road's lane runs into that one, and the road's three into the others.
    const ways: Way[] = [
      { pts: [[-400, 0], [0, 0]], lanes: 3, back: 0, cls: S },
      { pts: [[-300, 60], [-150, 25], [-60, 8], [0, 0]], lanes: 1, back: 0, cls: S },
      { pts: [[0, 0], [100, 0]], lanes: 4, back: 0, cls: S },
      { pts: [[100, 0], [500, 0]], lanes: 3, back: 0, cls: S },
      { pts: [[100, 0], [130, 4], [155, 16], [170, 36], [175, 200]], lanes: 1, back: 0, cls: S },
    ];
    const on = fittedScene(ways, SPEED);
    const four = on.net.links[on.link(2)];
    expect(on.net.connection(on.link(0), four.id)).toMatchObject({ lo: 0, hi: 2, base: 1 });
    expect(four.next.map((c) => [on.net.links[c.link].edge, c.lo, c.hi])).toEqual([[4, 0, 0], [3, 1, 3]]);
    // Bound off to the left from the road: its left lane, which runs into the lane beside the one that leaves.
    expect(lanes(on, 0, 100, [2, 4])).toEqual([0, 0]);
    expect(lanes(on, 0, 100, [2, 3])).toEqual([0, 2]);
    expect(lanes(on, 1, 100, [2, 4])).toEqual([0, 0]);
    // A car from the road's right lane is in its left by the four lanes, has one lane to cross on them, and leaves.
    const car = place(on, 'car', [0, 2, 4], 2, 100, 12);
    let entered = -1;
    run(on, 60, () => {
      if (!car.gone && car.link === four.id && entered < 0) entered = car.lane;
    });
    expect(entered).toBe(1);
    expect(on.traffic.stats.missedTurns).toBe(0);
    expect(on.net.links[car.link].edge).toBe(4);
    // The same from the other side: the slip road comes in from the right, and the last of the four leaves to the right.
    const mirrored: Way[] = [
      { pts: [[-400, 0], [0, 0]], lanes: 3, back: 0, cls: S },
      { pts: [[-300, -60], [-150, -25], [-60, -8], [0, 0]], lanes: 1, back: 0, cls: S },
      { pts: [[0, 0], [100, 0]], lanes: 4, back: 0, cls: S },
      { pts: [[100, 0], [500, 0]], lanes: 3, back: 0, cls: S },
      { pts: [[100, 0], [130, -4], [155, -16], [170, -36], [175, -200]], lanes: 1, back: 0, cls: S },
    ];
    const other = fittedScene(mirrored, SPEED);
    expect(other.net.connection(other.link(0), other.link(2))).toMatchObject({ lo: 0, hi: 2, base: 0 });
    expect(other.net.links[other.link(2)].next.map((c) => [other.net.links[c.link].edge, c.lo, c.hi])).toEqual([[3, 0, 2], [4, 3, 3]]);
    expect(lanes(other, 0, 100, [2, 4])).toEqual([2, 2]);
    expect(lanes(other, 0, 100, [2, 3])).toEqual([0, 2]);
    expect(lanes(other, 1, 100, [2, 4])).toEqual([0, 0]);
  });
});

describe('a driver who has to move over beside someone', () => {
  /** Two side by side 200 m short of a turning lane, both doing `v`: the one on the left bound for the turn, the other straight on with its front 2 m ahead. */
  function beside(limit: number, v: number): { on: FittedScene; mover: ReturnType<typeof place>; other: ReturnType<typeof place> } {
    const on = turningLane(19, limit);
    const road = on.net.links[on.link(0)];
    const mover = place(on, 'car', [0, 1, 3], 0, road.len - 200, v);
    const other = place(on, 'car', [0, 1, 2], 1, road.len - 198, v);
    // Neither is in a hurry to be going faster than this.
    mover.keenness = other.keenness = v / limit;
    return { on, mover, other };
  }

  it('eases back on a street and goes in behind them, as it would at speed on a freeway', () => {
    const { on, mover, other } = beside(SPEED, 12);
    let slowest = Infinity;
    let movedAt = Infinity;
    run(on, 40, (time) => {
      if (mover.gone) return;
      // While it is still beside them: how it follows once it is behind is another matter.
      if (movedAt === Infinity && mover.lane === 0) slowest = Math.min(slowest, mover.v);
      if (mover.lane === 1 && mover.link === on.link(0) && movedAt === Infinity) movedAt = time;
    });
    // To 2 m/s less than the other, no slower, and it is in behind them within a few seconds, 150 m short of the turn.
    expect(slowest).toBeGreaterThan(12 - CONFIG.driving.tuck.drop);
    expect(slowest).toBeLessThan(10.5);
    expect(movedAt).toBeLessThan(5);
    expect(on.traffic.stats.missedTurns).toBe(0);
    expect(on.net.links[mover.link].edge).toBe(3);
    expect(other.gone || on.net.links[other.link].edge === 2).toBe(true);
  });

  it('does not slow beside a queue to push into it: what is at speed on a street is a crawl on a freeway', () => {
    // The same two at 12 m/s where the limit is 29: a queue, and a driver beside it holds its speed.
    const { on, mover } = beside(29, 12);
    let slowest = Infinity;
    run(on, 10, () => {
      if (!mover.gone) slowest = Math.min(slowest, mover.v);
    });
    expect(CONFIG.driving.tuck.crawl * 29).toBeGreaterThan(11.5);
    expect(slowest).toBeGreaterThan(CONFIG.driving.tuck.crawl * 29 - 0.05);
  });
});

describe('a driver who has to move into a slow file to stay on its way', () => {
  const MOVE_OVER = CONFIG.driving.moveOver;
  /**
   * A road of three lanes 600 m long, in `pieces` links of a length, whose kerb lane leads only to a
   * road off to the right and the other two straight on, at `limit` m/s. In the kerb lane a file of
   * cars that will go no faster than `fileV` m/s, `every` seconds apart and fed from behind; in the
   * middle lane a `kind` 500 m short of the turn at 13 m/s, bound for it. `stand` has the file stand
   * for good.
   */
  function file(kind: VehicleKind, fileV: number, every: number, options: { cls?: RoadClass; limit?: number; stand?: boolean; pieces?: number } = {}): { on: FittedScene; mover: Vehicle; feed: (time: number) => void; road: number[] } {
    const cls = options.cls ?? S;
    const limit = options.limit ?? 15.6;
    const pieces = options.pieces ?? 1;
    const each = 600 / pieces;
    const ways: Way[] = [];
    for (let i = 0; i < pieces; i += 1) ways.push({ pts: [[-600 + i * each, 0], [-600 + (i + 1) * each, 0]], lanes: 3, back: 0, cls });
    ways.push({ pts: [[0, 0], [400, 0]], lanes: 2, back: 0, cls }, { pts: [[0, 0], [30, -4], [55, -16], [70, -36], [75, -300]], lanes: 1, back: 0, cls });
    const on = fittedScene(ways, limit);
    const last = on.net.links[on.link(pieces - 1)];
    expect(last.next.map((c) => [on.net.links[c.link].edge, c.lo, c.hi])).toEqual([[pieces, 0, 1], [pieces + 1, 2, 2]]);
    // Way `i` of the road, on to the turn.
    const from = (i: number): number[] => [...Array.from({ length: pieces - i }, (_, k) => i + k), pieces + 1];
    const mover = place(on, kind, from(0), 1, 100, 13);
    const join = (s: number): void => {
      const i = Math.min(pieces - 1, Math.floor(s / each));
      const car = place(on, 'car', from(i), 2, s - i * each, options.stand ? 0 : fileV);
      car.keenness = fileV / limit;
      if (options.stand) park(car);
    };
    for (let s = 590; s > 20; s -= Math.max(fileV, 6) * every) join(s);
    const feed = (time: number): void => {
      const first = (on.traffic as unknown as { lanes: Vehicle[][][] }).lanes[on.link(0)][2][0];
      if (!options.stand && time % every === 0 && (!first || first.s - first.length > 12)) join(5);
    };
    return { on, mover, feed, road: Array.from({ length: pieces }, (_, i) => on.link(i)) };
  }

  it('slows to the speed of the file in time, waits at the last place it can move over if it must, and is let in there by the first driver wholly behind it', () => {
    // With the road one link, and cut into two: the last place it can move over is where the kerb lane parts, not where the link it is on ends.
    for (const [kind, pieces] of [['car', 1], ['truck', 1], ['truck', 2]] as const) {
      const { on, mover, feed, road } = file(kind, 6, 2.5, { pieces });
      let hardest = 0;
      let stood = 0;
      let askedBehind = false;
      run(on, 80, (time) => {
        feed(time);
        if (mover.gone || !road.includes(mover.link)) return;
        // Braking as it does to stop at the last place, until it is going at a walk.
        if (mover.pv > 3) hardest = Math.max(hardest, (mover.pv - mover.v) / CONFIG.dt);
        if (mover.v < 0.3) stood += CONFIG.dt;
        // Whether, while it stands, one wholly behind it is asked to let it in.
        if (mover.v < 0.3) for (const other of on.traffic.vehicles) if (other.letIn === mover && other.s <= mover.s - mover.length) askedBehind = true;
      });
      expect(on.traffic.stats.missedTurns, kind).toBe(0);
      expect(mover.gone || on.net.links[mover.link].edge === pieces + 1, kind).toBe(true);
      expect(hardest, kind).toBeLessThan(MOVE_OVER.brake + 0.25);
      expect(stood, kind).toBeLessThan(6);
      // The truck stood beside the file, and was let in by one wholly behind it: whoever is beside it cannot drop back for it.
      if (kind === 'truck') expect(askedBehind).toBe(true);
    }
  });

  it('does not stop for it in a running lane of a freeway: it misses its exit', () => {
    const { on, mover, feed } = file('truck', 6, 2.5, { cls: 'motorway', limit: 29 });
    let slowest = Infinity;
    run(on, 40, (time) => {
      feed(time);
      if (!mover.gone && mover.link === on.link(0)) slowest = Math.min(slowest, mover.v);
    });
    expect(on.traffic.stats.missedTurns).toBe(1);
    expect(slowest).toBeGreaterThan(3);
  });

  it('gives up waiting at the last place when the file does not move, and goes on', () => {
    const { on, mover } = file('truck', 6, 2.5, { stand: true });
    let stood = 0;
    run(on, 90, () => {
      if (!mover.gone && mover.link === on.link(0) && mover.v < 0.3) stood += CONFIG.dt;
    });
    expect(stood).toBeGreaterThan(MOVE_OVER.patience);
    expect(stood).toBeLessThan(MOVE_OVER.patience + 1.5);
    expect(on.traffic.stats.missedTurns).toBe(1);
    expect(on.net.links[mover.link].edge).toBe(1);
  });
});

describe('the lanes a driver going on plans past a curb', () => {
  // Roads of two lanes at 15.6 m/s, as Arrivals road 1191. A curb is where vehicles stand in the
  // kerb lane to load, from some way along a road on (`RoadNet.markCurb`): the map's are marked from
  // their stretches, as a driver knows them from the signs, and a made-up road where a stop is
  // planned along it. Moving over a lane takes `laneChangeSeconds`, 37.4 m at this speed, begun
  // once all of the vehicle is on the road and a metre more (`NO_CHANGE`): a car has moved over
  // 43.0 m onto a road at the soonest, a bus 50.4 m (`movedOverBy`); it may begin no nearer than 3 m
  // to the road's end (`canBeginOn`).
  const road = (pts: number[][], lanes = 2): Way => ({ pts, lanes, back: 0, cls: 'primary' });

  it('come onto a curb road outside its kerb lane where those loading stand nearer its start than it could move out of it by, if another lane keeps it on its way', () => {
    // Way 0, then way 1 (200 m), then on: both lanes all the way; or, at way 1's end, its kerb lane
    // alone bears right (way 2) and the other lane turns left (way 3).
    const straight = fittedScene([road([[-400, 0], [0, 0]]), road([[0, 0], [200, 0]]), road([[200, 0], [600, 0]])], 15.6);
    const fork = fittedScene([road([[-400, 0], [0, 0]]), road([[0, 0], [200, 0]]), road([[200, 0], [260, -5], [330, -20], [600, -40]], 1), road([[200, 0], [240, 8], [280, 30], [320, 200]], 1)], 15.6);
    expect(lanes(straight, 0, 350, [1, 2])).toEqual([0, 1]);
    // A curb that begins where a car would have moved out of the kerb lane: either lane will do for
    // a car; not for a bus, longer to come wholly onto the road before it may begin to.
    const moved = movedOverBy(straight.net.links[straight.link(1)], VEHICLE_LENGTH.car);
    expect(moved).toBeCloseTo(4.6 + 1 + CONFIG.driving.laneChangeSeconds * 15.6, 9);
    straight.net.markCurb(straight.link(1), moved);
    expect(lanes(straight, 0, 350, [1, 2])).toEqual([0, 1]);
    expect(lanes(straight, 0, 350, [1, 2], VEHICLE_LENGTH.bus)).toEqual([0, 0]);
    // One that begins where the map's do: come on in the kerb lane, a driver would stand behind the
    // first one loading, its rear across the node, where no lane is changed.
    straight.net.markCurb(straight.link(1), CLEAR_START);
    expect(lanes(straight, 0, 350, [1, 2])).toEqual([0, 0]);
    // Unless its way needs the kerb lane there.
    fork.net.markCurb(fork.link(1), CLEAR_START);
    expect(lanes(fork, 0, 350, [1, 2])).toEqual([1, 1]);
  });

  it('keep along a curb road to the lane beside its kerb lane where the way needs the kerb lane only on the next road, if that road has room to move over before its own curb', () => {
    // Way 1 (185 m) and on from it way 2 (203 m), at whose end the kerb lane alone turns off to the
    // right (way 3) and both lanes go on (way 4): Arrivals road 1191 and the way along 1192 to
    // Terminal 3.
    const corridor = fittedScene([road([[-500, 0], [0, 0]]), road([[0, 0], [185, 0]]), road([[185, 0], [388, 0]]), road([[388, 0], [418, -12], [470, -60], [520, -160]], 1), road([[388, 0], [800, 0]])], 15.6);
    expect(lanes(corridor, 1, 20, [2, 3])).toEqual([1, 1]);
    // Along a curb, it moves over on the road it needs the kerb lane on.
    corridor.net.markCurb(corridor.link(1), CLEAR_START);
    expect(lanes(corridor, 1, 20, [2, 3])).toEqual([0, 1]);
    // A bus as well, which may begin to move over on that road (`canBeginOn`): it is in the kerb
    // lane from the moment it begins, and comes in behind whoever stands at that road's curb as
    // anyone moving over does.
    const move = CONFIG.driving.laneChangeSeconds * 15.6;
    corridor.net.markCurb(corridor.link(2), move);
    expect(lanes(corridor, 1, 20, [2, 3])).toEqual([0, 1]);
    expect(lanes(corridor, 1, 20, [2, 3], VEHICLE_LENGTH.bus)).toEqual([0, 1]);
    // Not if that road's own curb begins before it could move over there at its speed.
    corridor.net.markCurb(corridor.link(2), move - 0.1);
    expect(lanes(corridor, 1, 20, [2, 3])).toEqual([1, 1]);
    expect(lanes(corridor, 1, 20, [2, 3], VEHICLE_LENGTH.bus)).toEqual([1, 1]);
  });

  it('send no vehicle along a curb in the lane beside to a road too short for it to begin to move over on, all of it on that road, before the last place a change may begin: a truck takes the kerb lane before it, and makes its turn', () => {
    // Way 1, a curb road of 200 m, then way 2, 16 or 20 m, at whose end its kerb lane alone bears
    // right (way 3) and its other lane alone left (way 4); all at 5 m/s, where moving over takes
    // 12 m. A vehicle bound right comes along the curb in the lane beside, with nobody else about.
    // With 12 m of 16 counted as room enough, a truck, 13.5 m long, kept to the lane beside along
    // the curb, could not begin to move over on way 2 until 14.5 m along it nor after 13 m, and
    // went left (review 3's F35). It takes the kerb lane before way 2. One that can begin to move
    // over there, a car on either or a truck on 20 m (from 14.5 m to 17 m), keeps out of the kerb
    // lane along the curb and moves over on way 2, and turns.
    for (const [short, kind, along] of [[16, 'truck', 1], [16, 'car', 0], [20, 'truck', 0], [20, 'car', 0]] as const) {
      const on = fittedScene([road([[-400, 0], [0, 0]]), road([[0, 0], [200, 0]]), road([[200, 0], [200 + short, 0]]), road([[200 + short, 0], [260 + short, -5], [330 + short, -20], [600 + short, -40]], 1), road([[200 + short, 0], [240 + short, 8], [280 + short, 30], [320 + short, 200]], 1)], 5);
      expect(on.net.links[on.link(2)].pointed, `${kind} on ${short} m`).toBe(true);
      on.net.markCurb(on.link(1), CLEAR_START);
      const vehicle = place(on, kind, [1, 2, 3], 0, 20, 5);
      let laneOff = -1;
      run(on, 80, () => {
        if (laneOff < 0 && vehicle.link === on.link(2)) laneOff = vehicle.entered;
      });
      expect(laneOff, `${kind} on ${short} m`).toBe(along);
      expect(on.net.links[vehicle.link].edge, `${kind} on ${short} m`).toBe(3);
      expect(on.traffic.stats.missedTurns, `${kind} on ${short} m`).toBe(0);
    }
  });
});

describe('a way a driver plans', () => {
  /**
   * A three-lane road (way 0) and a one-lane slip road on its right (way 1) run into four lanes
   * (way 2), which a road leaves on the left (way 3) `length` metres on, from the leftmost lane,
   * while the four go on (way 4): off the slip road, the left road is three lanes over. Airport
   * Access Road is so, for 72 m, between the slip road from US 101 and the way into the Domestic
   * Garage's lower floors.
   */
  const weave = (length: number): Scene =>
    scene(
      [
        { pts: [[-400, 0], [0, 0]], lanes: 3, back: 0, cls: 'primary' },
        { pts: [[-400, -60], [-200, -40], [-60, -6], [0, 0]], lanes: 1, back: 0, cls: 'primary' },
        { pts: [[0, 0], [length, 0]], lanes: 4, back: 0, cls: 'primary' },
        { pts: [[length, 0], [length + 30, 15], [length + 120, 90], [length + 200, 250]], lanes: 1, back: 0, cls: 'primary' },
        { pts: [[length, 0], [length + 400, 0]], lanes: 4, back: 0, cls: 'primary' },
      ],
      15.6,
    );

  it('asks no more changes of lane on a road than it gives room for at its speed, which is where drivers in traffic stop missing the turn', () => {
    // Three changes, each begun `changeAgain` after the last and the last taking `laneChangeSeconds`, take 10.4 s: 162 m at 15.6 m/s.
    const { laneChangeSeconds, changeAgain } = CONFIG.driving;
    expect((2 * changeAgain + laneChangeSeconds) * 15.6).toBeCloseTo(162, 0);
    for (const [length, can] of [[72, false], [120, false], [170, true], [250, true]] as const) {
      const on = weave(length);
      expect(on.net.connection(on.link(2), on.link(3))).toMatchObject({ lo: 0, hi: 0 });
      expect(drivable(on.net, on.link(1), [on.link(2), on.link(3)]), `off the slip road, ${length} m`).toBe(can);
      expect(drivable(on.net, on.link(0), [on.link(2), on.link(3)]), `off the three lanes, ${length} m`).toBe(true);
      expect(drivable(on.net, on.link(1), [on.link(2), on.link(4)]), `straight on, ${length} m`).toBe(true);
    }
    // With 2,400 an hour going straight on from the three lanes and 300 an hour off the slip road
    // for the left road, over half an hour: at 72 m 26 of the 150 miss it, at 120 m 6, at 170 m 1
    // and at 250 m none. A driver alone on the road makes it even at 72 m, cutting across as the
    // junction opens (`RoadNet.leadsTo`), and nobody plans a way on that.
    const missed = (length: number): number => flow(weave(length), [{ way: 0, perHour: 2400, routes: [[[2, 4], 1]] }, { way: 1, perHour: 300, routes: [[[2, 3], 1]] }], { minutes: 30 }).missedTurns;
    expect(missed(72)).toBeGreaterThan(15);
    expect(missed(250)).toBe(0);
  });

  it('asks no change of lane on the short piece of a junction, where the turn is made from any lane', () => {
    // Two one-lane roads run into a piece 20 m long, from the west into its left lane and from the
    // south-west into its right; a road leaves it to the right from its right lane, and two go on.
    const on = scene(
      [
        { pts: [[-300, 0], [0, 0]], lanes: 1, back: 0, cls: 'primary' },
        { pts: [[-300, -60], [-150, -40], [-40, -6], [0, 0]], lanes: 1, back: 0, cls: 'primary' },
        { pts: [[0, 0], [20, 0]], lanes: 2, back: 0, cls: 'primary' },
        { pts: [[20, 0], [400, 0]], lanes: 2, back: 0, cls: 'primary' },
        { pts: [[20, 0], [45, -12], [70, -40], [90, -200]], lanes: 1, back: 0, cls: 'primary' },
      ],
      15.6,
    );
    expect(on.net.connection(on.link(0), on.link(2))).toMatchObject({ lo: 0, hi: 0, base: 0 });
    expect(on.net.connection(on.link(2), on.link(4))).toMatchObject({ lo: 1, hi: 1 });
    expect(drivable(on.net, on.link(0), [on.link(2), on.link(4)])).toBe(true);
    const car = enter(on, 'car', [0, 2, 4]);
    car.v = 15.6;
    drive(on, car, { seconds: 40 });
    expect(car.link).toBe(on.link(4));
    expect(on.traffic.stats.missedTurns).toBe(0);
  });
});
