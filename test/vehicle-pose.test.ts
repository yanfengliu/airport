// A road vehicle is drawn as something on wheels: on its lane's line along a straight road however
// the map cuts that into links, round a corner on a curve no tighter than it can turn with its rear
// wheels never sliding sideways, across to the next lane without a jump even where a link ends on
// the way, up a slope with the road, and at every instant where the step before left it.
// Bound: made-up roads of a few ways with one vehicle on them, and ten minutes of one morning's
// real traffic for what no small scene has in it: there too, how hard anything is drawn pushed
// across round a bend. Whether a long vehicle's body stays on the drawn road at a tight corner is
// held only to how far off it is now: the corners of the drawn roads are square, with no kerb
// returns yet (docs/work/5_realism/plan.md).

import { describe, expect, it } from 'vitest';
import { laneOffset } from '../src/shared/road-spec.ts';
import { CONFIG } from '../src/sim/config.ts';
import { carParks } from '../src/sim/roads/car-parks.ts';
import { axleBack, LanePath, turnHalfSpan } from '../src/sim/roads/lane-path.ts';
import { VehiclePoser, type Pose } from '../src/sim/roads/pose.ts';
import { RoadSim } from '../src/sim/roads/roads.ts';
import { VEHICLE_LENGTH, type VehicleKind } from '../src/sim/roads/traffic.ts';
import { Rng } from '../src/sim/rng.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { pavementOf } from './helpers/pavement.ts';
import { fittedScene, place } from './helpers/road-scenes.ts';
import { changeLane, drive, enter, offLine, outline, scene, turnBetween, type Drive, type Sample, type Way } from './helpers/small-roads.ts';

const DRIVING = CONFIG.driving;
const KINDS: VehicleKind[] = ['car', 'van', 'shuttle', 'bus', 'truck'];
/** How wide each is taken to be on the road, metres: a car's 1.9, a bus's 2.5. */
const WIDTH: Record<VehicleKind, number> = { car: 1.9, suv: 2, van: 2, taxi: 1.9, shuttle: 2.4, bus: 2.5, truck: 2.5 };
/** The tightest a vehicle of a kind can turn, at its rear axle: a car's turning circle, or its own wheelbase if that is more. */
const tightestTurn = (kind: VehicleKind): number => Math.max(DRIVING.turnRadius, axleBack(VEHICLE_LENGTH[kind], false) - axleBack(VEHICLE_LENGTH[kind], true));
/** How far right of a two-way road's middle its one lane each way is, and of a one-way road's with two lanes or three. */
const LANE = laneOffset('tertiary', 1, 1, 0);
const DEGREE = Math.PI / 180;
/** How fast a vehicle moves across at the middle of a change of lane, m/s. */
const ACROSS = (lanes: number): number => (laneOffset('tertiary', lanes, 0, 1) - laneOffset('tertiary', lanes, 0, 0)) * 1.5 / DRIVING.laneChangeSeconds;

/** How a vehicle's rear axle moved from each pose to the next. */
function motion(samples: readonly Sample[]): { slowest: number; fastest: number; tightest: number; slip: number } {
  let slowest = Infinity;
  let fastest = 0;
  let tightest = Infinity;
  let slip = 0;
  for (let i = 1; i < samples.length; i += 1) {
    const a = samples[i - 1];
    const b = samples[i];
    const moved = Math.hypot(b.rx - a.rx, b.ry - a.ry);
    if (b.driven > 0.05) {
      slowest = Math.min(slowest, moved / b.driven);
      fastest = Math.max(fastest, moved / b.driven);
    }
    const turned = turnBetween(a.heading, b.heading);
    if (Math.abs(turned) > 1e-9) tightest = Math.min(tightest, moved / Math.abs(turned));
    // Sideways, against the way it pointed on the way from one to the other.
    const facing = a.heading + turned / 2;
    if (moved > 0.05) slip = Math.max(slip, Math.abs((b.ry - a.ry) * Math.cos(facing) - (b.rx - a.rx) * Math.sin(facing)) / moved);
  }
  return { slowest, fastest, tightest, slip };
}

/** The furthest apart, metres and radians, any step began from where the one before ended. */
const seams = (run: Drive): { apart: number; turned: number } => ({ apart: Math.max(0, ...run.seams.map((s) => s.apart)), turned: Math.max(0, ...run.seams.map((s) => s.turned)) });

/** The furthest any part of a vehicle's outline was from the drawn road. */
function offRoad(run: Drive, ways: readonly Way[], kind: VehicleKind): number {
  const paved = pavementOf(scene(ways, 5).roads);
  let off = 0;
  for (const s of run.samples) for (const [x, y] of outline(s, VEHICLE_LENGTH[kind], WIDTH[kind])) off = Math.max(off, paved(x, y));
  return off;
}

/** Three roads meeting at the origin: up from the south, on to the north, and off to the east (`side` 1) or the west (-1). */
function junction(side: number, wide = false): Way[] {
  const road = wide ? ({ lanes: 2, back: 2, cls: 'secondary' } as const) : {};
  return [{ pts: [[0, -80], [0, 0]], ...road }, { pts: [[0, 0], [80 * side, 0]], ...road }, { pts: [[0, 0], [0, 60]], ...road }];
}

/** A vehicle of a kind taken from the south round the corner of a junction at 5 m/s, posed every quarter of a metre or so. */
function turn(side: number, kind: VehicleKind, wide = false): Drive {
  const on = scene(junction(side, wide), 5);
  // On the wide roads: from the lane next the kerb to turn right, and from the one next the middle to turn left.
  return drive(on, enter(on, kind, [0, 1], wide ? (side === 1 ? 1 : 0) : undefined), { poses: 10 });
}

describe('a vehicle on a straight road cut into short links', () => {
  const ways: Way[] = [{ pts: [[0, -60], [0, -8]] }, { pts: [[0, -8], [0, -5]] }, { pts: [[0, -5], [0, -3]] }, { pts: [[0, -3], [0, 1]] }, { pts: [[0, 1], [0, 60]] }];

  it.each(KINDS)('keeps a %s on its lane and moving as far as it drives', (kind) => {
    const on = scene(ways, 5);
    const run = drive(on, enter(on, kind, [0, 1, 2, 3, 4]), { poses: 4 });
    expect(run.samples.length).toBeGreaterThan(80);
    // Laid on the middle of whichever link its front was on, it stood still at the start of each
    // short link and then leapt: between 59% and 141% of what it drove.
    for (const s of run.samples) {
      expect(Math.abs(s.x - LANE)).toBeLessThan(1e-6);
      expect(Math.abs(turnBetween(Math.PI / 2, s.heading))).toBeLessThan(1e-9);
      // Its front bumper is as far along its link as the traffic has it.
      expect(Math.abs(s.y + VEHICLE_LENGTH[kind] / 2 - (on.net.links[s.link].pts[1] + s.s))).toBeLessThan(1e-6);
    }
    const moved = motion(run.samples);
    expect(moved.slowest).toBeGreaterThan(1 - 1e-6);
    expect(moved.fastest).toBeLessThan(1 + 1e-6);
    expect(seams(run).apart).toBeLessThan(1e-6);
  });
});

describe('a vehicle turning at a junction', () => {
  const sides = [['right', 1], ['left', -1]] as const;
  const cases = sides.flatMap(([name, side]) => KINDS.map((kind) => [name, kind, side] as const));

  it.each(cases)('takes a %s turn in a %s from its lane on one road to its lane on the other', (_, kind, side) => {
    const run = turn(side, kind);
    const first = run.samples[0];
    const last = run.samples[run.samples.length - 1];
    expect(Math.abs(first.x - LANE)).toBeLessThan(1e-6);
    expect(Math.abs(turnBetween(Math.PI / 2, first.heading))).toBeLessThan(1e-9);
    // Right of the way it is going: south of the road east, north of the road west.
    expect(Math.abs(last.y + side * LANE)).toBeLessThan(1e-6);
    expect(Math.abs(turnBetween(side === 1 ? 0 : Math.PI, last.heading))).toBeLessThan(1e-9);
    expect(Math.abs(last.x)).toBeGreaterThan(60);
  });

  it.each(cases)('turns %s in a %s as tightly as it can, and no tighter', (_, kind, side) => {
    const least = tightestTurn(kind);
    const { tightest } = motion(turn(side, kind).samples);
    expect(tightest).toBeGreaterThan(least * 0.99);
    expect(tightest).toBeLessThan(least * 1.01);
  });

  it.each(cases)('turns %s in a %s without its rear wheels sliding sideways', (_, kind, side) => {
    expect(motion(turn(side, kind).samples).slip).toBeLessThan(0.005);
  });

  it.each(cases)('keeps moving round a %s turn in a %s, and no faster than it drives', (_, kind, side) => {
    const run = turn(side, kind);
    const moved = motion(run.samples);
    // Its lane is shorter than the road's middle round the inside of a turn by twice what it is
    // off the middle, and longer round the outside; that is made up over 30 m either side of the
    // corner. And the curve it takes is shorter than the corner it rounds, by the cosine of 45
    // degrees where it is half way round.
    const rate = 1 - (side * 2 * LANE) / 60;
    expect(moved.fastest).toBeLessThan(Math.max(1, rate) + 0.001);
    expect(moved.slowest).toBeGreaterThan(rate * Math.SQRT1_2 - 0.005);
    const seam = seams(run);
    expect(seam.apart).toBeLessThan(1e-6);
    expect(seam.turned).toBeLessThan(1e-6);
  });

  it.each(sides)('draws a car turning %s on the road, every part of it', (_, side) => {
    // To a centimetre: turning right as tightly as it can, its side brushes the square corner of the two roads.
    expect(offRoad(turn(side, 'car'), junction(side), 'car')).toBeLessThan(0.01);
  });

  it.each(sides.flatMap(([name, side]) => (['bus', 'truck'] as const).map((kind) => [name, kind, side] as const)))('draws a %s turn in a %s between roads of two lanes each way on the road', (_, kind, side) => {
    const run = turn(side, kind, true);
    expect(motion(run.samples).tightest).toBeGreaterThan(tightestTurn(kind) * 0.99);
    expect(offRoad(run, junction(side, true), kind)).toBe(0);
    expect(motion(run.samples).slip).toBeLessThan(0.005);
    expect(seams(run).apart).toBeLessThan(1e-6);
    expect(seams(run).turned).toBeLessThan(1e-6);
    if (side === 1) {
      const outer = laneOffset('secondary', 2, 2, 1);
      expect(run.samples[0].rx).toBeCloseTo(outer, 6);
      expect(run.samples.at(-1)!.ry).toBeCloseTo(-outer, 6);
    }
  });

  it.each(['truck', 'bus'] as const)('keeps the rear axle of a %s in the kerb lane where the next lane is too close for a full swing', (kind) => {
    // A centred 2.5 m vehicle would leave 0.8 m in a 3.3 m lane.
    // A full swing would use more than a metre. Use the width within
    // the lane instead, reducing the remaining cut over the square kerb.
    const ways = junction(1, true).map(way => ({ ...way, cls: 'tertiary' as const }));
    const on = scene(ways, 5);
    const run = drive(on, enter(on, kind, [0, 1], 1), { poses: 10 });
    const boundary = (laneOffset('tertiary', 2, 2, 0) + laneOffset('tertiary', 2, 2, 1)) / 2;
    const clearance = Math.min(...run.samples.map(s => Math.min(s.rx, -s.ry))) - WIDTH[kind] / 2;
    expect(clearance).toBeGreaterThanOrEqual(boundary);
    expect(offRoad(run, ways, kind)).toBeLessThan(0.7);
    expect(motion(run.samples).tightest).toBeGreaterThan(tightestTurn(kind) * 0.99);
  });

  it('has a long vehicle no further over the square corner of two narrow roads than it is now', () => {
    // A 12 m bus cannot turn between two roads 7.6 m wide inside their square corner: its rear
    // wheels cut the inside of a right turn, and its nose swings over the far corner of a left
    // one. Kerb returns are to cover both; until they are drawn this is how far over it is.
    const over = (side: number, kind: VehicleKind): number => offRoad(turn(side, kind), junction(side), kind);
    expect(over(1, 'van')).toBeLessThan(0.1);
    expect(over(1, 'shuttle')).toBeLessThan(0.3);
    expect(over(1, 'bus')).toBeLessThan(1.1);
    expect(over(1, 'truck')).toBeLessThan(1.1);
    expect(over(-1, 'van')).toBeLessThan(0.1);
    expect(over(-1, 'shuttle')).toBeLessThan(1.2);
    expect(over(-1, 'bus')).toBeLessThan(2.8);
    expect(over(-1, 'truck')).toBeLessThan(3);
  });
});

describe('a bend in a road', () => {
  it('is rounded as a corner between two roads is', () => {
    const on = scene([{ pts: [[0, -80], [0, 0], [80, 0]] }], 5);
    const bend = drive(on, enter(on, 'car', [0]), { poses: 10 });
    const corner = turn(1, 'car').samples.map((s) => [s.rx, s.ry]);
    let apart = 0;
    for (const s of bend.samples) if (s.ry < 70 && s.rx < 70) apart = Math.max(apart, offLine(s.rx, s.ry, corner));
    // Not to the millimetre: a lane's line is measured along its road's, and inside a bend it is the shorter of the two.
    expect(apart).toBeLessThan(0.05);
    const moved = motion(bend.samples);
    expect(moved.tightest).toBeGreaterThan(DRIVING.turnRadius * 0.97);
    expect(moved.tightest).toBeLessThan(DRIVING.turnRadius * 1.01);
    expect(moved.fastest).toBeLessThan(1.001);
    expect(moved.slowest).toBeGreaterThan(0.65);
    expect(moved.slip).toBeLessThan(0.005);
    expect(seams(bend).apart).toBeLessThan(1e-6);
  });

  it("keeps each lane's line whole round it", () => {
    const road: number[][] = [[0, -60], [0, -20], [2, -10], [6, -2], [12, 4], [20, 8], [30, 10], [70, 10]];
    const on = scene([{ pts: road, lanes: 2, back: 2, cls: 'secondary' }], 12);
    for (const way of [on.link(0), on.net.links.find((l) => l.id !== on.link(0))!.id]) {
      const link = on.net.links[way];
      const line = way === on.link(0) ? road : [...road].reverse();
      for (let lane = 0; lane < link.lanes; lane += 1) {
        const offset = on.net.offset(link, lane);
        const at = { x: 0, y: 0, z: 0 };
        const was = { x: 0, y: 0 };
        let shortest = Infinity;
        let longest = 0;
        let nearest = Infinity;
        let furthest = 0;
        let back = 0;
        const every = 0.25;
        for (let s = 0; s <= link.len; s += every) {
          on.net.linePoint(link, offset, s, at);
          const off = offLine(at.x, at.y, line);
          nearest = Math.min(nearest, off);
          furthest = Math.max(furthest, off);
          if (s > 0) {
            const moved = Math.hypot(at.x - was.x, at.y - was.y);
            shortest = Math.min(shortest, moved);
            longest = Math.max(longest, moved);
            // Which way the road runs here, near enough: the way it has come over the last few metres.
            const k = Math.max(0, link.cum.findIndex((c) => c > s) - 1);
            const dx = link.pts[k * 3 + 3] - link.pts[k * 3];
            const dy = link.pts[k * 3 + 4] - link.pts[k * 3 + 1];
            if ((at.x - was.x) * dx + (at.y - was.y) * dy < 0) back += 1;
          }
          was.x = at.x;
          was.y = at.y;
        }
        // The lane's line keeps its distance from the road's, a little more at the point of each
        // bend it is outside of; it never turns back on itself, and it has no step in it. Squared
        // off to each stretch of the road it had a step of up to 2 m at every bend, and inside a
        // bend it doubled back.
        expect(nearest, `lane ${lane} of link ${way}`).toBeGreaterThan(Math.abs(offset) - 1e-6);
        expect(furthest, `lane ${lane} of link ${way}`).toBeLessThan(Math.abs(offset) * 1.04);
        expect(back, `lane ${lane} of link ${way}`).toBe(0);
        expect(longest, `lane ${lane} of link ${way}`).toBeLessThan(every * 1.5);
        expect(shortest, `lane ${lane} of link ${way}`).toBeGreaterThan(every * 0.5);
      }
    }
  });
});

describe('a road that forks', () => {
  it('opens several new lanes on one taper even when the map cuts it short', () => {
    // Compare against the uncut road, including the direction used
    // by the bend tables. The old lane opening ended at the cut.
    const opening = (cut: number, lane: number) => {
      const narrow = { lanes: 3, back: 0, cls: 'primary' } as const;
      const wide = { ...narrow, lanes: 6 };
      const ways: Way[] = [{ ...narrow, pts: [[0, -100], [0, 0]] }];
      if (cut) ways.push({ ...wide, pts: [[0, 0], [0, cut]] });
      ways.push({ ...wide, pts: [[0, cut], [0, 120]] });
      const on = scene(ways, 15.6);
      const path = new LanePath(on.net);
      let start = 0;
      for (let i = 0; i < ways.length; i++) {
        path.add(on.net.links[on.link(i)], i ? lane : 2, start);
        start = path.end;
      }
      path.close();
      return path;
    };
    const a = { x: 0, y: 0, z: 0 }, b = { ...a }, u = { ...a }, v = { ...a };
    for (const lane of [4, 5]) {
      const whole = opening(0, lane);
      for (const cut of [7, 13.5, 24]) {
        const split = opening(cut, lane);
        let drift = 0;
        for (let s = 88; s <= 142; s += 0.5) {
          const half = turnHalfSpan(VEHICLE_LENGTH.car);
          whole.rear(s, half, a, u);
          split.rear(s, half, b, v);
          drift = Math.max(drift, Math.hypot(a.x - b.x, a.y - b.y), Math.hypot(u.x - v.x, u.y - v.y));
        }
        expect(drift).toBeLessThan(1e-6);
        expect(b.x).toBeCloseTo(laneOffset('primary', 6, 0, lane), 6);
      }
    }
  });

  // Three lanes one way, forking from the middle of the road as the map draws it: two lanes
  // bearing left and one bearing right.
  const left: number[][] = [[0, 0], [-4, 30], [-8, 120]];
  const right: number[][] = [[0, 0], [6, 30], [20, 120]];
  const ways: Way[] = [{ pts: [[0, -120], [0, 0]], lanes: 3, back: 0 }, { pts: left, lanes: 2, back: 0 }, { pts: right, lanes: 1, back: 0 }];
  const fork = (branch: number, lane: number): Drive => {
    const on = scene(ways, 12);
    return drive(on, enter(on, 'car', [0, branch], lane), { poses: 6 });
  };

  it('holds its lane to the fork, and is on the branch 40 m after it', () => {
    const before = laneOffset('tertiary', 3, 0, 2);
    const run = fork(2, 2);
    let further = 0;
    for (let i = 0; i < run.samples.length; i += 1) {
      const s = run.samples[i];
      if (s.ry < -10) expect(Math.abs(s.rx - before)).toBeLessThan(0.001);
      // The one lane of the branch is on the line the map draws.
      if (s.ry > 40 && s.ry < 110) expect(offLine(s.rx, s.ry, right)).toBeLessThan(0.02);
      if (i > 0) further = Math.max(further, run.samples[i - 1].rx - s.rx);
    }
    // It bears right all the way, at no more than the branch does, and never back to the left.
    expect(further).toBeLessThan(1e-9);
    for (const s of run.samples) expect(turnBetween(s.heading, Math.PI / 2)).toBeLessThan(Math.atan2(6, 30) + 2 * DEGREE);
    const moved = motion(run.samples);
    expect(moved.tightest).toBeGreaterThan(100);
    expect(moved.slowest).toBeGreaterThan(0.98);
    expect(moved.fastest).toBeLessThan(1.01);
    expect(seams(run).apart).toBeLessThan(1e-6);
  });

  it.each([0, 1])('takes lane %i of the road into the same lane of the branch that bears left', (lane) => {
    const run = fork(1, lane);
    const side = laneOffset('tertiary', 2, 0, lane);
    for (const s of run.samples) {
      if (s.ry < -10) expect(Math.abs(s.rx - laneOffset('tertiary', 3, 0, lane))).toBeLessThan(0.001);
      if (s.ry > 45 && s.ry < 110) expect(Math.abs(offLine(s.rx, s.ry, left) - Math.abs(side))).toBeLessThan(0.02);
    }
    expect(motion(run.samples).tightest).toBeGreaterThan(100);
    expect(seams(run).apart).toBeLessThan(1e-6);
  });
});

describe('a vehicle changing lane', () => {
  /** A straight road north, one way, in two links; the vehicle starts in its left lane. `at` lists when it makes for which lane. */
  const change = (lanes: number, speed: number, at: readonly (readonly [number, number])[], second: Partial<Way> = {}): Drive => {
    const on = scene([{ pts: [[0, 0], [0, 100]], lanes, back: 0 }, { pts: [[0, 100], [0, 300]], lanes, back: 0, ...second }], speed);
    const vehicle = enter(on, 'car', [0, 1], 0);
    return drive(on, vehicle, { poses: 5, seconds: 22, before: (time) => {
      for (const [when, lane] of at) if (time === when) changeLane(on, vehicle, lane, time);
    } });
  };
  const from = laneOffset('tertiary', 2, 0, 0);
  const to = laneOffset('tertiary', 2, 0, 1);
  /** How far it leans from the road's line at most, radians. */
  const lean = (run: Drive): number => Math.max(...run.samples.map((s) => Math.abs(turnBetween(Math.PI / 2, s.heading))));

  it('moves across in the time that takes, pointing the way it is going', () => {
    const run = change(2, 10, [[3, 1]]);
    let back = 0;
    let fastest = 0;
    for (let i = 1; i < run.samples.length; i += 1) {
      const a = run.samples[i - 1];
      const b = run.samples[i];
      if (b.time <= 3) expect(Math.abs(b.rx - from)).toBeLessThan(1e-9);
      if (b.time >= 3 + DRIVING.laneChangeSeconds) expect(Math.abs(b.rx - to)).toBeLessThan(1e-9);
      back = Math.max(back, a.rx - b.rx);
      fastest = Math.max(fastest, (b.rx - a.rx) / (b.time - a.time));
    }
    expect(back).toBeLessThan(1e-9);
    expect(fastest).toBeLessThan(ACROSS(2) * 1.001);
    expect(fastest).toBeGreaterThan(ACROSS(2) * 0.97);
    // Turned towards the lane it is making for by as much as going that way at its speed turns it, and straight again after.
    const middle = run.samples.find((s) => s.time >= 3 + DRIVING.laneChangeSeconds / 2)!;
    expect(Math.abs(lean(run) - Math.atan2(ACROSS(2), middle.v))).toBeLessThan(0.2 * DEGREE);
    expect(turnBetween(middle.heading, Math.PI / 2)).toBeGreaterThan(10 * DEGREE);
    expect(Math.abs(turnBetween(Math.PI / 2, run.samples[run.samples.length - 1].heading))).toBeLessThan(1e-9);
    // Its rear wheels roll the whole way, the last step of the change included.
    expect(motion(run.samples).slip).toBeLessThan(0.002);
    expect(seams(run).apart).toBeLessThan(1e-6);
    expect(seams(run).turned).toBeLessThan(1e-6);
  });

  it('is drawn as along one link however the road is cut: moving over across a node, just past one, or on a short link', () => {
    // A straight road north cut nowhere, at 100 m, and at 100 m and 125 m. The car makes for the
    // other lane at 8 s, with the node 17 m ahead of its rear, and every half second on to 12 s,
    // with the node 25 m behind it.
    const road = (cuts: readonly number[]): Way[] => [0, ...cuts].map((y, i, ys) => ({ pts: [[0, y], [0, ys[i + 1] ?? 300]], lanes: 2, back: 0 }));
    const moveOver = (cuts: readonly number[], at: number): Drive & { rear: number } => {
      const on = scene(road(cuts), 10);
      const vehicle = enter(on, 'car', [0, ...cuts.map((_, i) => i + 1)], 0);
      // How far past the node at 100 m its rear is as it begins: less than nothing before.
      let rear = 0;
      const run = drive(on, vehicle, { poses: 5, seconds: 22, before: (time) => {
        if (time !== at) return;
        changeLane(on, vehicle, 1, time);
        rear = on.net.links[vehicle.link].pts[1] + vehicle.s - vehicle.length - 100;
      } });
      return { ...run, rear };
    };
    const begun: number[] = [];
    for (let at = 8; at <= 12; at += 0.5) {
      const along = moveOver([], at);
      for (const cuts of [[100], [100, 125]]) {
        const cut = moveOver(cuts, at);
        begun.push(cut.rear);
        expect(cut.samples.length).toBe(along.samples.length);
        let apart = 0;
        let turned = 0;
        cut.samples.forEach((s, i) => {
          apart = Math.max(apart, Math.hypot(s.rx - along.samples[i].rx, s.ry - along.samples[i].ry));
          turned = Math.max(turned, Math.abs(turnBetween(s.heading, along.samples[i].heading)));
        });
        // Laid along the lane it held on the link before, the lane it moved into just past a node
        // was drawn coming across from the one it left over 30 m, and the car with it: 1.07 m off.
        expect(apart, `cut at ${cuts.join(' and ')} m, moving over at ${at} s`).toBeLessThan(1e-6);
        expect(turned).toBeLessThan(0.1 * DEGREE);
        expect(seams(cut).apart).toBeLessThan(1e-6);
        expect(seams(cut).turned).toBeLessThan(1e-6);
      }
    }
    // Begun with its front reaching the node part of the way across, and with all of it 15 m past.
    expect(begun.some((rear) => rear < -VEHICLE_LENGTH.car && rear > -VEHICLE_LENGTH.car - 10 * DRIVING.laneChangeSeconds)).toBe(true);
    expect(Math.max(...begun)).toBeGreaterThan(15);
  });

  it('carries on round a corner where a link ends', () => {
    // The two lanes turn the corner at different places, so between them the way a vehicle is going is neither's.
    const on = scene([{ pts: [[0, 0], [0, 100]], lanes: 2, back: 0 }, { pts: [[0, 100], [114.7, 263.8]], lanes: 2, back: 0 }], 10);
    const vehicle = enter(on, 'car', [0, 1], 0);
    const run = drive(on, vehicle, { poses: 5, seconds: 16, before: (time) => {
      if (time === 8.5) changeLane(on, vehicle, 1, time);
    } });
    const ended = run.samples.find((s) => s.link !== run.samples[0].link)!.time;
    expect(ended).toBeGreaterThan(8.5 + 0.4);
    expect(ended).toBeLessThan(8.5 + DRIVING.laneChangeSeconds - 0.4);
    expect(seams(run).apart).toBeLessThan(1e-6);
    expect(seams(run).turned).toBeLessThan(1e-6);
    // Rather than swing round at the end of the link, it keeps for a moment some of the way the lane
    // it left was taking it: its rear wheels are off the way it points by a degree or so, less than a tyre gives.
    expect(motion(run.samples).slip).toBeLessThan(0.03);
    // And ends in the lane it made for, on the road it turned onto.
    const last = run.samples[run.samples.length - 1];
    expect(Math.abs(offLine(last.rx, last.ry, [[0, 100], [114.7, 263.8]]) - to)).toBeLessThan(1e-6);
  });

  it('does not jump when it makes for another lane before it is in the first', () => {
    // The traffic never asks this of it, waiting out one change before the next; drawn, it would still be whole.
    for (const plan of [[[3, 1], [4, 2]], [[3, 1], [4, 0]], [[7.5, 1], [8.5, 2]]] as const) {
      const run = change(3, 10, plan);
      let jump = 0;
      for (let i = 1; i < run.samples.length; i += 1) jump = Math.max(jump, Math.abs(run.samples[i].rx - run.samples[i - 1].rx));
      // Two changes at once, at most: twice as fast across as one, a tenth of a second at a time.
      expect(jump).toBeLessThan(2 * ACROSS(3) * 0.1 * 1.001);
      const last = run.samples[run.samples.length - 1];
      expect(Math.abs(last.rx - laneOffset('tertiary', 3, 0, plan[1][1]))).toBeLessThan(1e-9);
    }
  });

  it('is drawn where the step before left it while it brakes', () => {
    // Onto a road with a far lower limit, part of the way across: slowing all through the rest of the change.
    const run = change(2, 14, [[6, 1]], { speed: 4 });
    const during = run.samples.filter((s) => s.time > 6 && s.time < 6 + DRIVING.laneChangeSeconds);
    expect(during[0].v - during[during.length - 1].v).toBeGreaterThan(3);
    expect(during[during.length - 1].v).toBeGreaterThan(DRIVING.yawSpeed);
    expect(seams(run).apart).toBeLessThan(1e-6);
    expect(seams(run).turned).toBeLessThan(1e-6);
  });

  it('is not turned sideways by a change made at a crawl', () => {
    const run = change(2, 2, [[3, 1]]);
    expect(run.samples.find((s) => s.time > 4)!.v).toBeLessThan(2.5);
    // At 2 m/s, going the way it moves would turn it 46 degrees; it turns as if it were doing 5 m/s.
    const most = Math.atan2(ACROSS(2), DRIVING.yawSpeed);
    expect(lean(run)).toBeLessThan(most + 0.1 * DEGREE);
    expect(lean(run)).toBeGreaterThan(most - 1 * DEGREE);
  });
});

describe('a vehicle on a slope', () => {
  it('is at the height of the road under its middle, on a climb and past it', () => {
    // 6 m up over 100 m, in two links, then level.
    const on = scene([{ pts: [[0, -100, 0], [0, -40, 3.6]] }, { pts: [[0, -40, 3.6], [0, 0, 6], [0, 100, 6]] }], 10);
    const run = drive(on, enter(on, 'bus', [0, 1]), { poses: 2 });
    let climbing = 0;
    let sunk = 0;
    for (const s of run.samples) {
      const road = s.y < 0 ? 6 + s.y * 0.06 : 6;
      // Clear of the top of the climb and of the ends of the scene, where there is no road to say how high.
      if ((s.y > -80 && s.y < -15) || (s.y > 20 && s.y < 60)) {
        expect(Math.abs(s.z - road)).toBeLessThan(0.001);
        if (s.y < 0) climbing += 1;
      }
      // Over the top its length bridges the angle in the road: a hand's breadth into it at most, and no more than a finger's above.
      expect(s.z).toBeLessThan(road + 0.02);
      if (s.y > -80 && s.y < 60) sunk = Math.max(sunk, road - s.z);
    }
    expect(climbing).toBeGreaterThan(8);
    expect(sunk).toBeLessThan(0.15);
    expect(seams(run).apart).toBeLessThan(1e-6);
  });

  it('keeps its height where the end of a link cuts a change of lane short', () => {
    // The corner of 'a vehicle changing lane', at the top of a climb of 8 m in 100. The two lanes turn it at different
    // places, so abreast they are not at one height: put straight onto the lane it was making for, it was 5 cm off
    // where the step before left it.
    const on = scene([{ pts: [[0, 0, 0], [0, 100, 8]], lanes: 2, back: 0 }, { pts: [[0, 100, 8], [114.7, 263.8, 8]], lanes: 2, back: 0 }], 10);
    const vehicle = enter(on, 'car', [0, 1], 0);
    const run = drive(on, vehicle, { poses: 5, seconds: 16, before: (time) => {
      if (time === 8.5) changeLane(on, vehicle, 1, time);
    } });
    const ended = run.samples.find((s) => s.link !== run.samples[0].link)!.time;
    expect(ended).toBeGreaterThan(8.5 + 0.4);
    expect(ended).toBeLessThan(8.5 + DRIVING.laneChangeSeconds - 0.4);
    expect(seams(run).apart).toBeLessThan(1e-6);
    expect(seams(run).turned).toBeLessThan(1e-6);
    // And it does climb: 8 m in the scene, a few centimetres from one pose to the next.
    expect(run.samples[run.samples.length - 1].z - run.samples[0].z).toBeGreaterThan(6);
  });

  it('keeps its height where a turn is not made, at the top of a climb', () => {
    // Two lanes climb 8 m in 100 and part at the top, the left one straight on and the right one 30 degrees off. A car in the
    // left lane that wants the road to the right has someone beside it, and goes where its own lane leads. The path it was
    // laid on was led round into the turn, and where its rear axle was that path is 3 cm lower than the one it is left with.
    const on = fittedScene([
      { pts: [[0, 0, 0], [0, 100, 8]], lanes: 2, back: 0 },
      { pts: [[0, 100, 8], [0, 300, 8]], lanes: 1, back: 0 },
      { pts: [[0, 100, 8], [100, 273.2, 8]], lanes: 1, back: 0 },
    ], 10);
    const car = place(on, 'car', [0, 2], 0, 60, 9);
    car.nextChange = 1e9;
    place(on, 'car', [0, 2], 1, 61, 9).nextChange = 1e9;
    let carried = 0;
    const run = drive(on, car, { poses: 5, seconds: 12, before: () => (carried = Math.max(carried, Math.abs(car.carryZ))) });
    expect(on.traffic.stats.missedTurns).toBe(1);
    expect(on.net.links[run.samples[run.samples.length - 1].link].edge).toBe(1);
    expect(carried).toBeGreaterThan(0.02);
    expect(seams(run).apart).toBeLessThan(1e-6);
    expect(seams(run).turned).toBeLessThan(1e-6);
  });
});

describe('a vehicle drawn between steps', () => {
  it('is on the same curve whatever its speed and however often it is drawn', () => {
    const track = (speed: number, poses: number): Sample[] => {
      const on = scene(junction(1), speed);
      return drive(on, enter(on, 'car', [0, 1]), { poses }).samples;
    };
    const slow = track(2, 10).map((s) => [s.x, s.y]);
    for (const [speed, poses] of [[12, 1], [12, 6], [17, 8]]) {
      const fast = track(speed, poses);
      // Six metres and more to a step: drawn on a straight line from one step to the next it would be half a metre inside the curve.
      expect(Math.max(...fast.map((s) => offLine(s.x, s.y, slow))), `at ${speed} m/s, ${poses} to a step`).toBeLessThan(0.005);
      // And some of those poses are part of the way round.
      expect(fast.filter((s) => s.heading > 10 * DEGREE && s.heading < 80 * DEGREE).length).toBeGreaterThan(poses > 1 ? 5 : 0);
    }
  });
});

describe("the morning's traffic, drawn", () => {
  it('has every vehicle somewhere, where the step before left it, and none leaping', () => {
    const layout = loadLayoutFromDisk();
    const roads = new RoadSim(layout.roads, layout.land.bounds, carParks(layout), new Rng(1).fork('roads'));
    const poser = new VehiclePoser(roads.net);
    const pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
    const was = new Map<number, { rx: number; ry: number; x: number; y: number; z: number; heading: number }>();
    let steps = 0;
    let nowhere = 0;
    let apart = 0;
    let turned = 0;
    let furthest = 0;
    let far = 0;
    let hard = 0;
    let harder = 0;
    let hardest = 0;
    let time = 7.5 * 3600;
    const end = time + 10 * 60;
    while (time < end) {
      time += CONFIG.dt;
      roads.step(CONFIG.dt, time, time);
      for (const v of roads.traffic.vehicles) {
        const back = v.rearAxle - v.length / 2;
        const before = was.get(v.id);
        if (before) {
          poser.pose(v, 0, pose);
          apart = Math.max(apart, Math.hypot(pose.x - before.x, pose.y - before.y, pose.z - before.z));
          turned = Math.max(turned, Math.abs(turnBetween(before.heading, pose.heading)));
        }
        poser.pose(v, 1, pose);
        if (!Number.isFinite(pose.x + pose.y + pose.z + pose.heading)) nowhere += 1;
        const rx = pose.x - Math.cos(pose.heading) * back;
        const ry = pose.y - Math.sin(pose.heading) * back;
        if (before) {
          // How much further its rear axle went than the vehicle drove.
          const extra = Math.hypot(rx - before.rx, ry - before.ry) - (v.s - v.ps);
          furthest = Math.max(furthest, extra);
          if (extra > 1) far += 1;
          // What pushed across it, m/s²: how fast its rear axle went times how fast it turned, over the step.
          const pushed = (Math.abs(turnBetween(before.heading, pose.heading)) / CONFIG.dt) * (Math.hypot(rx - before.rx, ry - before.ry) / CONFIG.dt);
          if (pushed >= 6) hard += 1;
          if (pushed >= 8) harder += 1;
          hardest = Math.max(hardest, pushed);
          steps += 1;
        }
        was.set(v.id, { rx, ry, x: pose.x, y: pose.y, z: pose.z, heading: pose.heading });
      }
    }
    expect(steps).toBeGreaterThan(1_000_000);
    expect(nowhere).toBe(0);
    // A step begins where the last ended: on the ground, in its height and in its heading.
    expect(apart).toBeLessThan(1e-6);
    expect(turned).toBeLessThan(0.1 * DEGREE);
    // Laid on the middle of its link, 18,000 of these steps in twenty minutes took a vehicle 2 m
    // or more further than it drove. Those left over a metre are cars taken the long way round a
    // wide junction from the far lane at speed: how they drive, not how they are drawn.
    expect(furthest).toBeLessThan(2);
    expect(far / steps).toBeLessThan(0.0001);
    // Nobody is drawn round a bend faster than anything on wheels takes it. Before drivers slowed
    // for bends (bends.test.ts), 33 of every 10,000 of these steps drew a vehicle pushed across at
    // 6 m/s² or more, which is more than tyres hold in the wet, 20 at 8 or more, and the worst at
    // 38. What is left is a car going two lanes over at once where a road opens from three lanes
    // to six, and a kink of some degrees in a fast road's line, which slows nobody and is drawn
    // over a few metres (docs/work/5_realism/plan.md).
    expect(hard / steps).toBeLessThan(0.00015);
    expect(harder / steps).toBeLessThan(0.00002);
    expect(hardest).toBeLessThan(14);
  });
});
