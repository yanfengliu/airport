// A lane that begins at a node, with no lane of any road running into it, is entered where it
// opens: a turning lane, or the lane a road gains. The driver bound for it keeps to the lane beside
// it on the road before and goes straight into it, and is drawn doing so; it does not land in the
// lane beside and then look for a gap in the few metres the new lane is long.
// Bound: made-up roads of a few ways, and the map's own counts. What the lane's first metres are
// like, a taper as wide as the lane only at its end, is held as far as who follows whom there.

import { describe, expect, it } from 'vitest';
import { LANE_WIDTH } from '../src/shared/road-spec.ts';
import { CLEAR_START } from '../src/sim/roads/airport.ts';
import { entryLane, lanesFor, type Lanes } from '../src/sim/roads/lane-choice.ts';
import { VEHICLE_LENGTH } from '../src/sim/roads/traffic.ts';
import { LanePath, type PathPoint } from '../src/sim/roads/lane-path.ts';
import { JOIN_REACH, RoadNet, type Connection, type Link } from '../src/sim/roads/net.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { drawnInside, fittedScene, flow, park, place, roomIn, run, turningLane, type FittedScene, type Stream } from './helpers/road-scenes.ts';
import { drive, scene, type Scene, type Way } from './helpers/small-roads.ts';

const S = 'secondary' as const;
/** The limit on the made-up roads, m/s. */
const SPEED = 13;

/** The street with a turning lane `length` metres long that opens on the right (`turningLane`). */
const pocket = (length: number): FittedScene => turningLane(length, SPEED);

/**
 * The same with a lane coming the other way on the road before and the road after, and the turn
 * off to the left: the piece between has all three of its lanes this way, so its first lane lies
 * where the other way's lane was, opens at the origin on the left, and leads only to the turn.
 */
function medianPocket(length: number): FittedScene {
  const ways: Way[] = [
    { pts: [[-500, 0], [0, 0]], lanes: 2, back: 1, cls: S },
    { pts: [[0, 0], [length, 0]], lanes: 3, back: 0, cls: S },
    { pts: [[length, 0], [length + 500, 0]], lanes: 2, back: 1, cls: S },
    { pts: [[length, 0], [length + 30, 4], [length + 55, 16], [length + 70, 36], [length + 75, 200]], lanes: 1, back: 0, cls: S },
  ];
  return fittedScene(ways, SPEED);
}

const linkOf = (on: Scene, way: number): Link => on.net.links[on.link(way)];
const connection = (on: Scene, from: number, to: number): Connection => on.net.connection(on.link(from), on.link(to))!;
/** What opens for each connection of a scene: `way>way` and how many lanes to the left and to the right, for those where any does. */
function opening(on: Scene): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const link of on.net.links) for (const c of link.next) if (c.opensLeft || c.opensRight) out[`${link.edge}>${on.net.links[c.link].edge}`] = [c.opensLeft, c.opensRight];
  return out;
}
const lanes = (on: Scene, way: number, s: number, route: readonly number[], stop = -1): [number, number] => {
  const got = lanesFor(on.net, linkOf(on, way), s, route.map(on.link), 0, stop >= 0 ? on.link(stop) : -1, { lo: 0, hi: 0, again: Infinity } satisfies Lanes, VEHICLE_LENGTH.car);
  return [got.lo, got.hi];
};
/** The lane of way `to` that a driver of a car in `lane` of way `from` goes into, bound on by the ways in `then`. */
const into = (on: Scene, from: number, to: number, lane: number, then: readonly number[], stop = -1): number =>
  entryLane(on.net, connection(on, from, to), lane, [to, ...then].map(on.link), 1, stop >= 0 ? on.link(stop) : -1, VEHICLE_LENGTH.car);

describe('a turning lane that opens at a node', () => {
  it('is known to the lane beside it on the road before, and to no other', () => {
    for (const length of [19, 70, 200]) {
      const on = pocket(length);
      const piece = linkOf(on, 1);
      // The road's two lanes run into the piece's first two, and nothing runs into its third.
      expect(connection(on, 0, 1)).toMatchObject({ lo: 0, hi: 1, base: 0 });
      expect(piece.runIn).toEqual([1, 1, 0]);
      expect(opening(on)).toEqual({ '0>1': [0, 1] });
      const c = connection(on, 0, 1);
      expect([on.net.entryFirst(c, 0), on.net.entryLast(c, 0)]).toEqual([0, 0]);
      expect([on.net.entryFirst(c, 1), on.net.entryLast(c, 1)]).toEqual([1, 2]);
      // Nothing is counted as running into it for that: it is not a place where lanes become one.
      expect(piece.runIn[2]).toBe(0);
    }
  });

  it('opens on the left as on the right', () => {
    const on = medianPocket(70);
    const piece = linkOf(on, 1);
    expect(piece.runIn).toEqual([0, 1, 1]);
    expect(connection(on, 0, 1)).toMatchObject({ lo: 0, hi: 1, base: 1 });
    expect(opening(on)).toEqual({ '0>1': [1, 0] });
    const c = connection(on, 0, 1);
    expect([on.net.entryFirst(c, 0), on.net.entryLast(c, 0)]).toEqual([0, 1]);
    expect([on.net.entryFirst(c, 1), on.net.entryLast(c, 1)]).toEqual([2, 2]);
    expect(piece.twins.map((t) => t.map((x) => x.lane))).toEqual([[1], [0], []]);
    // Bound for the turn a driver keeps to the left lane before, and goes into the new one; straight on, where its lane runs.
    expect(lanes(on, 0, 100, [1, 3])).toEqual([0, 0]);
    expect(lanes(on, 0, 100, [1, 2])).toEqual([0, 1]);
    expect(into(on, 0, 1, 0, [3])).toBe(0);
    expect(into(on, 0, 1, 0, [2])).toBe(1);
    expect(into(on, 0, 1, 1, [2])).toBe(2);
    expect(into(on, 0, 1, 1, [3])).toBe(2);
    // And a car driven so is in the new lane from its first moment on the piece.
    const car = place(on, 'car', [0, 1, 3], 0, linkOf(on, 0).len - 30, 12);
    const held = new Set<string>();
    run(on, 8, () => {
      if (!car.gone && car.link === piece.id) held.add(`${car.lane} from ${car.fromLane}`);
    });
    expect([...held]).toEqual(['0 from 0']);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });

  it('has the driver bound for it keep to the lane beside it before, and go into it where it opens', () => {
    for (const length of [19, 50]) {
      const on = pocket(length);
      // From anywhere on the road before: the turn is two junctions on, and within what a driver plans for.
      expect(lanes(on, 0, 100, [1, 3])).toEqual([1, 1]);
      expect(lanes(on, 0, 100, [1, 2])).toEqual([0, 1]);
      expect(into(on, 0, 1, 1, [3])).toBe(2);
      // Straight on, a driver goes where its lane runs; and so does one in the lane that is not beside the new one.
      expect(into(on, 0, 1, 1, [2])).toBe(1);
      expect(into(on, 0, 1, 0, [2])).toBe(0);
      expect(into(on, 0, 1, 0, [3])).toBe(0);
    }
  });

  it('is gone into by a driver with a place to pull up at its curb', () => {
    const on = pocket(70);
    // The curb lane of the piece is the one that opens: it is reached from the lane beside it,
    // before, and on the piece too the driver keeps to the lane beside it, out of the way of
    // whoever stands at the kerb, with the kerb lane good as well (`RoadTraffic.pullIn`).
    expect(lanes(on, 0, 100, [1, 2], 1)).toEqual([1, 1]);
    expect(into(on, 0, 1, 1, [2], 1)).toBe(1);
    expect(into(on, 0, 1, 1, [2])).toBe(1);
    expect(lanes(on, 1, 10, [2], 1)).toEqual([1, 2]);
    // And it goes into it: driven so, a car pulls up in the curb lane, at its place.
    const car = place(on, 'car', [0, 1, 2], 1, linkOf(on, 0).len - 60, SPEED);
    on.traffic.planStop(car, on.link(1), 40, 30);
    const stood: { lane: number; s: number }[] = [];
    run(on, 30, () => {
      if (car.stoppedUntil >= 0 && !stood.length) stood.push({ lane: car.lane, s: car.s });
    });
    expect(on.traffic.stats.stopsMade).toBe(1);
    expect(stood).toEqual([{ lane: 2, s: expect.closeTo(40, 0) }]);
  });

  it('takes a car straight in, on a path with no jump in it, and on the paving', () => {
    const on = pocket(19);
    const road = linkOf(on, 0);
    const car = place(on, 'car', [0, 1, 3], 1, road.len - 60, 12);
    const where: string[] = [];
    const run_ = drive(on, car, { poses: 5, seconds: 40 });
    for (const s of run_.samples) {
      const at = `${on.net.links[s.link].edge}`;
      if (where[where.length - 1] !== at) where.push(at);
    }
    // Onto the piece and off it by the road that turns away, with no turn missed.
    expect(where).toEqual(['0', '1', '3']);
    expect(on.traffic.stats.missedTurns).toBe(0);
    // Each step begins where the one before left it: the path was laid into the lane it then took.
    expect(Math.max(...run_.seams.map((s) => s.apart))).toBeLessThan(1e-6);
    expect(Math.max(...run_.seams.map((s) => s.turned))).toBeLessThan(1e-6);
    // It goes across by one lane's width over the piece, from its lane's line before to the turning road's, never pointing more than a few degrees off the road.
    const y = (x: number): number => run_.samples.reduce((best, s) => (Math.abs(s.x - x) < Math.abs(best.x - x) ? s : best)).y;
    const line = { x: 0, y: 0, z: 0 };
    on.net.linePoint(road, on.net.offset(road, 1), road.len - 30, line);
    expect(y(-30)).toBeCloseTo(line.y, 1);
    expect(y(40) - y(-30)).toBeCloseTo(-LANE_WIDTH[S], 1);
    const steepest = Math.max(...run_.samples.filter((s) => s.x < 45).map((s) => Math.abs(s.heading)));
    expect(steepest).toBeGreaterThan(0.08);
    expect(steepest).toBeLessThan(0.3);
  });

  it('is in the lane from its first moment on the piece: it does not land beside and move across', () => {
    const on = pocket(19);
    const road = linkOf(on, 0);
    const piece = on.link(1);
    const car = place(on, 'car', [0, 1, 3], 1, road.len - 30, 12);
    const held: number[] = [];
    run(on, 8, () => {
      if (!car.gone && car.link === piece) held.push(car.lane, car.fromLane, car.slide);
    });
    expect(held.length).toBeGreaterThan(0);
    for (let i = 0; i < held.length; i += 3) expect(held.slice(i, i + 3)).toEqual([2, 2, 1]);
  });

  it('is seen into from the road before: a driver bound for it slows in good time for someone standing in it, and not at all for someone standing beside it', () => {
    // A car stands in the new lane with its tail just past where the lane is clear of the one beside, and one bound for the lane comes up the road at 12 m/s.
    const on = pocket(70);
    const piece = linkOf(on, 1);
    const until = piece.twins[2][0].until;
    const standing = park(place(on, 'car', [1, 3], 2, until + 8, 0));
    const car = place(on, 'car', [0, 1, 3], 1, linkOf(on, 0).len - 150, 12);
    let hardest = 0;
    let inside = 0;
    run(on, 40, () => {
      hardest = Math.min(hardest, car.accel);
      inside += drawnInside(on.traffic.vehicles, on.poser).length;
    });
    // It is stopped for as anyone ahead is, from the road before: not come upon in the 25 m after the node.
    expect(hardest).toBeGreaterThan(-3);
    expect(inside).toBe(0);
    expect([car.link, car.lane]).toEqual([piece.id, 2]);
    expect(car.v).toBeLessThan(0.1);
    expect(standing.s - standing.length - car.s).toBeGreaterThan(1);
    // Standing in the lane beside instead, it is in nobody's way who is bound for the new lane: that driver does not slow for it, and goes by.
    const by = pocket(70);
    park(place(by, 'car', [1, 2], 1, until + 8, 0));
    const turning = place(by, 'car', [0, 1, 3], 1, linkOf(by, 0).len - 150, 12);
    let slowest = Infinity;
    run(by, 40, () => {
      if (!turning.gone && turning.link === by.link(0)) slowest = Math.min(slowest, turning.v);
      inside += drawnInside(by.traffic.vehicles, by.poser).length;
    });
    expect(slowest).toBeGreaterThan(11.5);
    expect(inside).toBe(0);
    expect(turning.gone || by.net.links[turning.link].edge === 3).toBe(true);
    expect(by.traffic.stats.missedTurns).toBe(0);
  });

  it('carries a stream with two in five turning off, none missing the turn and none braking hard', () => {
    // As it was, with the lane found only once on the piece: 13 of some 80 missed the turn in ten minutes, and some braked as hard as a driver can.
    const on = pocket(19);
    const streams: Stream[] = [{ way: 0, perHour: 1200, routes: [[[1, 2], 0.6], [[1, 3], 0.4]] }];
    const result = flow(on, streams, { minutes: 10 });
    expect(result.entered[0]).toBeGreaterThan(180);
    expect(result.through[0]).toBeGreaterThan(result.entered[0] - 40);
    expect(result.missedTurns).toBe(0);
    expect(result.inside, result.examples.join('\n')).toBe(0);
    expect(result.hardest).toBeGreaterThan(-3);
    expect(result.longestStand).toBe(0);
  });
});

describe('the first metres of a lane that opens', () => {
  /** How far apart, `d` metres along the piece, the lane that opens and the lane beside it are as driven from the lane they both spring from. */
  function apartAt(on: FittedScene, d: number): number {
    const paths = [[1, 2, 3, 0], [1, 1, 2, 1]].map(([from, lane, way, then]) => {
      const path = new LanePath(on.net);
      path.clear();
      path.add(linkOf(on, 0), from, -linkOf(on, 0).len);
      path.add(linkOf(on, 1), lane, 0);
      path.add(linkOf(on, way), then, linkOf(on, 1).len);
      path.close();
      const at: PathPoint = { x: 0, y: 0, z: 0 };
      path.at(path.along(d), at);
      return at;
    });
    return Math.hypot(paths[0].x - paths[1].x, paths[0].y - paths[1].y);
  }

  it('lie over the lane beside it, which the two know of each other for as far as they do', () => {
    for (const [length, least, most] of [[19, 15, 19], [70, 22, JOIN_REACH], [200, 22, JOIN_REACH]]) {
      const on = pocket(length);
      const piece = linkOf(on, 1);
      expect(piece.twins[0]).toEqual([]);
      expect(piece.twins[1]).toEqual([{ link: piece.id, lane: 2, until: piece.twins[2][0].until }]);
      expect(piece.twins[2]).toEqual([{ link: piece.id, lane: 1, until: piece.twins[1][0].until }]);
      // Until they are a lane apart, less the half metre two vehicles may be drawn nearer than that: the lane is as wide as a lane only at the end of its taper.
      const until = piece.twins[1][0].until;
      const clear = LANE_WIDTH[S] - 0.5;
      expect(until).toBeGreaterThanOrEqual(least);
      expect(until).toBeLessThanOrEqual(most);
      expect(apartAt(on, until)).toBeGreaterThanOrEqual(clear - 0.05);
      expect(apartAt(on, until - 2)).toBeLessThan(clear);
      expect(apartAt(on, 0)).toBeLessThan(0.5);
      // And the lane has the rest of its road to itself.
      expect(on.net.ownStretch(piece, 2)).toEqual([until, piece.len]);
      expect(on.net.ownStretch(piece, 0)).toEqual([0, piece.len]);
    }
  });

  it('have a driver going straight on follow one that has gone into the new lane until its tail is clear', () => {
    // A slow lorry turns off; a car close behind it carries straight on. Until the lorry's tail is off the car's lane the car is behind it still.
    const on = pocket(70);
    const road = linkOf(on, 0);
    const lorry = place(on, 'truck', [0, 1, 3], 1, road.len - 2, 4);
    lorry.keenness = 0.3;
    const car = place(on, 'car', [0, 1, 2], 1, road.len - 2 - lorry.length - 5, 10);
    // It keeps its lane: the question is what it does behind the lorry, not whether it would go round by the left.
    car.nextChange = Infinity;
    let inside = 0;
    let beside = false;
    let nearest = Infinity;
    const until = linkOf(on, 1).twins[1][0].until;
    run(on, 30, () => {
      inside += drawnInside(on.traffic.vehicles, on.poser).length;
      if (car.gone || lorry.gone || lorry.link !== on.link(1)) return;
      // The car's front against the lorry's tail, along the road, while that tail is short of where the lanes are clear.
      const tail = lorry.s - lorry.length;
      const front = car.link === on.link(1) ? car.s : car.s - road.len;
      if (tail < until) nearest = Math.min(nearest, tail - front);
      else if (front > tail) beside = true;
    });
    expect(inside).toBe(0);
    expect(nearest).toBeGreaterThan(0.3);
    // And then it goes by: the lorry is in its own lane, doing a third of what the car does.
    expect(beside).toBe(true);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });

  it('have nobody move into the lane beside while someone is still coming across it into the new one', () => {
    const on = pocket(70);
    const until = linkOf(on, 1).twins[1][0].until;
    const mover = place(on, 'car', [1, 2], 0, 12, 8);
    // Someone level with it in the lane that opens is over the middle lane there.
    const entering = place(on, 'car', [1, 3], 2, 13, 8);
    expect(roomIn(on, mover, 1, 1)).toBe(false);
    // Further on the new lane is its own, and there is room beside it.
    entering.s = entering.ps = until + entering.length + 8;
    mover.s = mover.ps = until + entering.length + 7;
    expect(roomIn(on, mover, 1, 1)).toBe(true);
  });

  it('let a driver in the new lane move back out of it, with nobody about', () => {
    const on = pocket(70);
    const car = place(on, 'car', [1, 2], 2, 12, 8);
    expect(roomIn(on, car, 1, 1)).toBe(true);
  });

  it('have nobody on the road before move into the lane beside close behind someone standing where the new lane begins', () => {
    // A car stands with its tail 2 m into the new lane, where that lane is still over the one beside it. Whoever is 6 m short of the node in the
    // left lane, doing 10 m/s, would be 8 m behind it in the right lane, which leads into the lane it stands in as into the one beside.
    const on = pocket(70);
    park(place(on, 'car', [1, 3], 2, 6.5, 0));
    const mover = place(on, 'car', [0, 1, 2], 0, linkOf(on, 0).len - 6, 10);
    expect(roomIn(on, mover, 1, 1)).toBe(false);
    // With the new lane empty there is room.
    const clear = pocket(70);
    expect(roomIn(clear, place(clear, 'car', [0, 1, 2], 0, linkOf(clear, 0).len - 6, 10), 1, 1)).toBe(true);
  });

  it('have a driver beside the new lane look behind for whoever is coming straight into it, and for nobody else', () => {
    // A slow car 8 m along the piece in the lane beside the new one, which it wants; and one doing 13 m/s a metre short of the node, in the lane behind it.
    const scene_ = (then: number): { on: FittedScene; mover: ReturnType<typeof place> } => {
      const on = pocket(70);
      const mover = place(on, 'car', [1, 3], 1, 8, 3);
      place(on, 'car', [0, 1, then], 1, linkOf(on, 0).len - 1, 13);
      return { on, mover };
    };
    // Bound for the new lane as well, that one is coming straight into it: the slow car has no room there in front of it.
    const both = scene_(3);
    expect(roomIn(both.on, both.mover, 2, 1)).toBe(false);
    // Going straight on, it is coming along the lane the slow car is leaving, and the new lane is clear.
    const one = scene_(2);
    expect(roomIn(one.on, one.mover, 2, 1)).toBe(true);
  });
});

describe('lanes that open, and which lane each is entered from', () => {
  /** A road with `own` lanes this way and `back` the other, east to the origin, and one of `after` and `afterBack` on from there. */
  const widening = (own: number, back: number, after: number, afterBack: number): Scene =>
    scene([{ pts: [[-300, 0], [0, 0]], lanes: own, back, cls: S }, { pts: [[0, 0], [300, 0]], lanes: after, back: afterBack, cls: S }], SPEED);

  it('are two where a road gains two lanes on one side, both entered from the lane beside them', () => {
    // One lane each way becomes three each way: the lane lines up with the first of the three.
    const on = widening(1, 1, 3, 3);
    const c = connection(on, 0, 1);
    expect(linkOf(on, 1).runIn).toEqual([1, 0, 0]);
    expect([c.opensLeft, c.opensRight]).toEqual([0, 2]);
    expect([on.net.entryFirst(c, 0), on.net.entryLast(c, 0)]).toEqual([0, 2]);
    // Each pair of the three springs from the one lane: the further apart, the sooner clear.
    const wide = linkOf(on, 1);
    const until = (a: number, b: number): number => wide.twins[a].find((t) => t.lane === b)!.until;
    expect(wide.twins.map((t) => t.map((x) => x.lane).sort())).toEqual([[1, 2], [0, 2], [0, 1]]);
    expect(until(0, 1)).toBe(until(1, 0));
    expect(until(0, 2)).toBeLessThan(until(0, 1));
    expect(until(0, 2)).toBeGreaterThan(8);
    expect(until(1, 2)).toBe(until(0, 1));
  });

  it('are one each side where a road gains a lane on both', () => {
    // One lane each way becomes three one way and one the other: the lane lines up with the middle of the three.
    const on = widening(1, 1, 3, 1);
    const c = connection(on, 0, 1);
    expect(linkOf(on, 1).runIn).toEqual([0, 1, 0]);
    expect([c.opensLeft, c.opensRight]).toEqual([1, 1]);
    expect([on.net.entryFirst(c, 0), on.net.entryLast(c, 0)]).toEqual([0, 2]);
  });

  it('are none where every lane has a lane running into it, or a road only loses one', () => {
    // Each way of a road with as many lanes after as before; and a road of one way that loses a lane.
    for (const [own, back, after, afterBack] of [[2, 2, 2, 2], [1, 1, 1, 1], [3, 0, 2, 0], [2, 0, 1, 0]]) {
      const on = widening(own, back, after, afterBack);
      expect(opening(on), `${own} to ${after}`).toEqual({});
      for (const link of on.net.links) expect(link.twins.flat()).toEqual([]);
    }
  });

  it('are gone into no further than the way wants: the nearer of two, where either will do', () => {
    // One lane becomes three, the two new ones on the right, and 300 m on a road of one lane carries straight on and a road of two turns off to the right:
    // straight on from the first two lanes, off to the right from the last two.
    const right = scene([
      { pts: [[-300, 0], [0, 0]], lanes: 1, back: 1, cls: S },
      { pts: [[0, 0], [300, 0]], lanes: 3, back: 3, cls: S },
      { pts: [[300, 0], [600, 0]], lanes: 1, back: 0, cls: S },
      { pts: [[300, 0], [300, -200]], lanes: 2, back: 0, cls: S },
    ], SPEED);
    expect([connection(right, 0, 1).opensLeft, connection(right, 0, 1).opensRight]).toEqual([0, 2]);
    expect(lanes(right, 1, 5, [3])).toEqual([1, 2]);
    expect(lanes(right, 1, 5, [2])).toEqual([0, 1]);
    // Bound off to the right: into the first of the new lanes, not across it to the second. Straight on: where its lane runs.
    expect(into(right, 0, 1, 0, [3])).toBe(1);
    expect(into(right, 0, 1, 0, [2])).toBe(0);
    // The same with the two new lanes on the left, where the lanes the other way were, and a road of two lanes off to the left.
    const left = scene([
      { pts: [[-300, 0], [0, 0]], lanes: 1, back: 2, cls: S },
      { pts: [[0, 0], [300, 0]], lanes: 3, back: 0, cls: S },
      { pts: [[300, 0], [300, 200]], lanes: 2, back: 0, cls: S },
      { pts: [[300, 0], [600, 0]], lanes: 1, back: 0, cls: S },
    ], SPEED);
    expect([connection(left, 0, 1).opensLeft, connection(left, 0, 1).opensRight]).toEqual([2, 0]);
    expect(lanes(left, 1, 5, [2])).toEqual([0, 1]);
    expect(lanes(left, 1, 5, [3])).toEqual([1, 2]);
    expect(into(left, 0, 1, 0, [2])).toBe(1);
    expect(into(left, 0, 1, 0, [3])).toBe(2);
  });

  it('are not gone into at the kerb lane of a road where those loading stand near its start, by a driver going on whose way another of them keeps it on', () => {
    // The road of one lane that runs on into the third of three, the two on its left opening at the
    // node: lanes 1 and 2 go straight on (way 3). Signed a curb from where the map's begin, way 1's
    // kerb lane is where vehicles stand to load: the lanes on the road before were chosen for lane
    // 1 (`lanesFor`), but left to where its lane ran, a driver went into lane 2, among those loading
    // (review 3's F36). It goes into lane 1.
    const left = scene([
      { pts: [[-300, 0], [0, 0]], lanes: 1, back: 2, cls: S },
      { pts: [[0, 0], [300, 0]], lanes: 3, back: 0, cls: S },
      { pts: [[300, 0], [300, 200]], lanes: 2, back: 0, cls: S },
      { pts: [[300, 0], [600, 0]], lanes: 1, back: 0, cls: S },
    ], SPEED);
    expect(into(left, 0, 1, 0, [3])).toBe(2);
    left.net.markCurb(left.link(1), CLEAR_START);
    expect(into(left, 0, 1, 0, [3])).toBe(1);
    // Bound off to the left, lanes 0 and 1 go there: into lane 1, where its lane runs nearest, as before.
    expect(into(left, 0, 1, 0, [2])).toBe(1);
    const car = place(left, 'car', [0, 1, 3], 0, 250, SPEED);
    let entered = -1;
    run(left, 10, () => {
      if (entered < 0 && car.link === left.link(1)) entered = car.entered;
    });
    expect(entered).toBe(1);
  });

  it('are entered only from the road that comes in beside them, not from one that turns in across the road', () => {
    // A road of one lane runs on into the middle of three, and a side road turns in from the south onto the third: the first opens, for the road that runs on.
    const one = { lanes: 1, back: 0, cls: S } as const;
    const south = scene([{ pts: [[-200, 0], [0, 0]], ...one }, { pts: [[0, -200], [0, 0]], ...one }, { pts: [[0, 0], [300, 0]], lanes: 3, back: 0, cls: S }], SPEED);
    expect(linkOf(south, 2).runIn).toEqual([0, 1, 1]);
    expect(opening(south)).toEqual({ '0>2': [1, 0] });
    // With the side road from the north onto the first, it is the third that opens.
    const north = scene([{ pts: [[-200, 0], [0, 0]], ...one }, { pts: [[0, 200], [0, 0]], ...one }, { pts: [[0, 0], [300, 0]], lanes: 3, back: 0, cls: S }], SPEED);
    expect(linkOf(north, 2).runIn).toEqual([1, 1, 0]);
    expect(opening(north)).toEqual({ '0>2': [0, 1] });
  });

  it('are entered from a road that turns onto them, when it is the only one that does', () => {
    // A side road of one lane comes up from the south and turns right onto a road of two lanes east.
    const on = scene([{ pts: [[0, -200], [0, 0]], lanes: 1, back: 0, cls: S }, { pts: [[0, 0], [300, 0]], lanes: 2, back: 0, cls: S }], SPEED);
    expect(linkOf(on, 1).runIn).toEqual([1, 0]);
    expect(opening(on)).toEqual({ '0>1': [0, 1] });
  });

  it('are not entered where two lanes run into the lane beside them: neither has the new lane to itself', () => {
    // Two roads of two lanes cross a road of two lanes east at the origin, one from the south and one from the north, each turning onto it from one lane.
    const two = { lanes: 2, back: 0, cls: S } as const;
    const on = scene([{ pts: [[0, -200], [0, 0]], ...two }, { pts: [[0, 200], [0, 0]], ...two }, { pts: [[0, 0], [300, 0]], ...two }, { pts: [[0, 0], [0, 200]], ...two }, { pts: [[0, 0], [0, -200]], ...two }], SPEED);
    const east = linkOf(on, 2);
    expect(east.runIn).toEqual([2, 0]);
    expect(opening(on)).toEqual({});
    expect(east.twins.flat()).toEqual([]);
    // And on the left: a road with a lane each way becomes two lanes one way, its lane running into the second of them, and a slip road joins it there.
    const joined = scene([{ pts: [[-300, 0], [0, 0]], lanes: 1, back: 1, cls: S }, { pts: [[-300, -60], [-150, -25], [-60, -8], [0, 0]], lanes: 1, back: 0, cls: S }, { pts: [[0, 0], [300, 0]], lanes: 2, back: 0, cls: S }], SPEED);
    expect(linkOf(joined, 2).runIn).toEqual([0, 2]);
    expect(opening(joined)).toEqual({});
    expect(linkOf(joined, 2).twins.flat()).toEqual([]);
  });

  it('are not entered where the lane lies between two that are run into: it is neither one\'s', () => {
    // Two side roads of one lane turn onto a road of three lanes east, one from each side: the middle lane is between them.
    const one = { lanes: 1, back: 0, cls: S } as const;
    const on = scene([{ pts: [[0, -200], [0, 0]], ...one }, { pts: [[0, 200], [0, 0]], ...one }, { pts: [[0, 0], [300, 0]], lanes: 3, back: 0, cls: S }], SPEED);
    expect(linkOf(on, 2).runIn).toEqual([1, 0, 1]);
    expect(opening(on)).toEqual({});
  });
});

describe('the map’s lanes that open', () => {
  const net = new RoadNet(loadLayoutFromDisk().roads);

  it('are entered where they open, nearly all of them: each from one lane, beside a lane that lane alone runs into', () => {
    let opens = 0;
    let entered = 0;
    const from = new Map<string, number>();
    for (const link of net.links) {
      if (link.prev.length) opens += link.runIn.filter((n) => n === 0).length;
      for (const c of link.next) {
        const next = net.links[c.link];
        const sides: [number, number, number][] = [[c.lo, c.opensLeft, -1], [c.hi, c.opensRight, 1]];
        for (const [lane, count, step] of sides) {
          if (!count) continue;
          const landed = net.landingLane(c, lane);
          expect(next.runIn[landed], `link ${next.id}`).toBe(1);
          for (let k = 1; k <= count; k += 1) {
            const opened = landed + step * k;
            expect(next.runIn[opened], `link ${next.id} lane ${opened}`).toBe(0);
            const key = `${next.id}:${opened}`;
            from.set(key, (from.get(key) ?? 0) + 1);
            entered += 1;
            // It and the lane it is entered beside know of each other, for no further than a taper is long.
            const twin = next.twins[opened].find((t) => t.link === next.id && t.lane === landed);
            if (twin) expect(twin.until, `link ${next.id}`).toBeLessThanOrEqual(Math.min(next.len, JOIN_REACH));
          }
          // All the way to the edge of the road on that side.
          expect(landed + step * count, `link ${next.id}`).toBe(step < 0 ? 0 : next.lanes - 1);
        }
      }
    }
    for (const [key, n] of from) expect(n, key).toBe(1);
    // Nine previously empty outside lanes now receive a right turn from
    // the outside lane of a multi-lane approach. They were all beside
    // a shared lane, leaving the count of direct taper entries unchanged.
    for (const [approach, exit] of [[2123,1161],[2521,2116],[2111,2129],[2054,2154],
      [1922,2155],[2124,2520],[2021,2618],[2834,3182],[3541,3543]]) {
      const road = net.links[approach], next = net.links[exit];
      const turn = road.next.find(c => c.link === exit)!;
      expect(turn.turn).toBeLessThan(0);
      expect(net.landingLane(turn, road.lanes - 1)).toBe(next.lanes - 1);
      expect(next.runIn.at(-1)).toBe(1);
    }
    expect(opens).toBe(228);
    expect(entered).toBe(206);
  });
});
