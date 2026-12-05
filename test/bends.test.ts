// A driver slows for a bend: to the speed at which it pushes across the vehicle no harder than
// its driver lets it, braking for it in good time and as gently as for anything seen coming, and
// speeding up again as the bend opens. What is read is the bend of the road, not the corners the
// map cuts it into: one bend reads the same in pieces of three metres or of ten, and a kink of a
// few degrees in a fast road's line slows nobody. A bus takes a corner slower than a car, a keener
// driver faster, and one coming onto a road with a lower limit brakes for it as for anything seen
// coming, not as hard as a driver can.
// Bound: made-up roads with one vehicle on each. What pushes across a vehicle as it is drawn is
// held at corners only: round a bend cut into pieces the drawn path still turns at each of the
// map's corners, and a kink that slows nobody is still drawn over a few metres. A kink is read on
// its own, so at a freeway's speed one of 8 degrees slows a car and one of 5 a bus or a lorry,
// though the map may mean by it a bend wide enough for either (docs/work/5_realism/plan.md). The
// morning's traffic on the map is held in vehicle-pose.test.ts.

import { describe, expect, it } from 'vitest';
import { laneOffset } from '../src/shared/road-spec.ts';
import { CONFIG } from '../src/sim/config.ts';
import { CLEAR_START } from '../src/sim/roads/airport.ts';
import { BEND_BEHIND, Bends, longSpan, SLOPE, WIDEST } from '../src/sim/roads/bends.ts';
import { axleBack } from '../src/sim/roads/lane-path.ts';
import { VEHICLE_LENGTH, type Vehicle, type VehicleKind } from '../src/sim/roads/traffic.ts';
import { Rng } from '../src/sim/rng.ts';
import { fittedScene, place, run as runScene, SCENES } from './helpers/road-scenes.ts';
import { drive, enter, scene, turnBetween, type Sample, type Scene, type Way } from './helpers/small-roads.ts';

const BEND = CONFIG.driving.bend;
const DEGREE = Math.PI / 180;
const KINDS = Object.keys(BEND.sideways) as VehicleKind[];
/** How long the road is before the turn, and after it, metres. */
const LEG = 300;
/** Times a vehicle is drawn in each step. */
const POSES = 10;
/** How far right of the middle of a road with a lane each way its lane is, metres. */
const LANE = laneOffset('tertiary', 1, 1, 0);
/**
 * The speed along a road, m/s, at which a bend to the right of `radius` in the road's line pushes
 * `sideways` across a vehicle in its lane. The lane is inside the road's line: the vehicle turns
 * as fast as the road does and goes less far, so its speed counted along the road is a little
 * more than the bend of the road's own line would give.
 */
const speedRound = (sideways: number, radius: number): number => Math.sqrt((sideways * radius * radius) / (radius - LANE));

/**
 * A road with a lane each way, east along y = 0 to the origin and turning right there by `angle`
 * degrees: at one corner between two ways, or, given a `radius`, round a bend of that radius cut
 * into pieces of `piece` metres within one way. The first way can stop `short` metres before the
 * turn, with another way that long between.
 */
function turning(angle: number, radius = 0, piece = 10, short = 0): Way[] {
  const pts: number[][] = [[0, 0]];
  let [x, y, heading] = [0, 0, 0];
  if (radius > 0) {
    const n = Math.max(1, Math.round((radius * angle * DEGREE) / piece));
    const each = (angle / n) * DEGREE;
    for (let i = 0; i < n; i += 1) {
      heading -= i === 0 ? each / 2 : each;
      const l = 2 * radius * Math.tan(each / 2);
      x += Math.cos(heading) * l;
      y += Math.sin(heading) * l;
      pts.push([x, y]);
    }
    heading -= each / 2;
  } else heading -= angle * DEGREE;
  pts.push([x + Math.cos(heading) * LEG, y + Math.sin(heading) * LEG]);
  const before: Way[] = short > 0 ? [{ pts: [[-LEG, 0], [-short, 0]] }, { pts: [[-short, 0], [0, 0]] }] : [{ pts: [[-LEG, 0], [0, 0]] }];
  if (radius > 0) return [...before.slice(0, -1), { pts: [...before[before.length - 1].pts.slice(0, 1), ...pts] }];
  return [...before, { pts }];
}

interface Run {
  vehicle: Vehicle;
  /** The speed it holds on the road before the turn, m/s: the road's own times how keen its driver is. */
  cruise: number;
  samples: Sample[];
  /** Where it was at the end of each step. */
  steps: Sample[];
  slowest: number;
  /** The most speed it lost in a step, m/s². */
  braked: number;
  /** The most that pushed across it as drawn, m/s²: how fast its rear axle went times how fast it turned, over a tenth of a second. */
  pushed: number;
}

/** A vehicle of a kind driven along all the ways of a scene, from the start of the first at that road's speed. */
function run(on: Scene, ways: readonly Way[], kind: VehicleKind, vehicle = enter(on, kind, ways.map((_, i) => i))): Run {
  // It is put on the road at the road's speed: at its own, so that what it does next is for the bend.
  const cruise = on.net.links[vehicle.link].speed * vehicle.keenness;
  vehicle.v = vehicle.pv = cruise;
  const samples = drive(on, vehicle, { poses: POSES, seconds: 200 }).samples;
  const steps = samples.filter((_, i) => i % POSES === POSES - 1);
  let braked = 0;
  for (let i = 1; i < steps.length; i += 1) braked = Math.max(braked, (steps[i - 1].v - steps[i].v) / CONFIG.dt);
  let pushed = 0;
  for (let i = 1; i + 1 < samples.length; i += 1) {
    const [a, b] = [samples[i - 1], samples[i + 1]];
    const dt = b.time - a.time;
    pushed = Math.max(pushed, (Math.abs(turnBetween(a.heading, b.heading)) / dt) * (Math.hypot(b.rx - a.rx, b.ry - a.ry) / dt));
  }
  return { vehicle, cruise, samples, steps, slowest: Math.min(...steps.map((s) => s.v)), braked, pushed };
}

const round = (angle: number, kind: VehicleKind, speed = 13, radius = 0, piece = 10, short = 0): Run => {
  const ways = turning(angle, radius, piece, short);
  return run(scene(ways, speed), ways, kind);
};

describe('a driver coming to a corner', () => {
  const cases: [number, VehicleKind][] = [[90, 'car'], [45, 'car'], [20, 'car'], [60, 'van'], [90, 'shuttle'], [90, 'bus'], [45, 'bus'], [90, 'truck']];

  it.each(cases)('takes one of %i degrees in a %s as fast as its driver lets it be pushed across, and no faster', (angle, kind) => {
    const { vehicle, pushed, slowest, cruise } = round(angle, kind);
    expect(slowest).toBeLessThan(cruise * 0.85);
    expect(pushed).toBeLessThan(vehicle.sideways * 1.05);
    expect(pushed).toBeGreaterThan(vehicle.sideways * 0.9);
  });

  it.each(cases)('brakes for one of %i degrees in a %s in good time and gently, and speeds up when round it', (angle, kind) => {
    const { vehicle, braked, steps, cruise, slowest } = round(angle, kind);
    // As hard as a driver brakes for a bend, and no harder: 2 m/s² in a car.
    expect(braked).toBeLessThan(BEND.brake * vehicle.sideways * 1.05);
    expect(braked).toBeGreaterThan(BEND.brake * vehicle.sideways * 0.8);
    // Still at its speed 80 m before the corner, slowest about the corner, and most of the way back to its speed 150 m on.
    const first = steps[0].link;
    const before = steps.filter((s) => s.link === first && s.s < LEG - 80);
    expect(Math.min(...before.map((s) => s.v))).toBeGreaterThan(cruise * 0.995);
    const at = steps.find((s) => s.v === slowest)!;
    expect(at.link === first ? LEG - at.s : -at.s).toBeLessThan(vehicle.length);
    expect(at.link === first ? LEG - at.s : -at.s).toBeGreaterThan(-25);
    const after = steps.filter((s) => s.link !== first && s.s > 150);
    expect(after.length).toBeGreaterThan(5);
    expect(Math.min(...after.map((s) => s.v))).toBeGreaterThan(cruise * 0.9);
  });

  it('takes a bus round slower than a car, and a lorry no faster than a bus', () => {
    const [car, bus, truck] = (['car', 'bus', 'truck'] as const).map((kind) => round(90, kind));
    expect(bus.slowest / bus.vehicle.keenness).toBeLessThan((car.slowest / car.vehicle.keenness) * 0.96);
    expect(truck.slowest / truck.vehicle.keenness).toBeCloseTo(bus.slowest / bus.vehicle.keenness, 1);
  });

  it('takes a keener driver round faster, by as much as it is keener', () => {
    const ways = turning(90);
    const runs = [1, 2, 3, 4, 5, 6].map((seed) => {
      const on = scene(ways, 13);
      const links = ways.map((_, i) => on.link(i));
      return run(on, ways, 'car', on.traffic.spawn(new Rng(seed), 'car', 0x3366aa, links[0], links.slice(1), 13)!);
    });
    const keen = runs.map((r) => r.vehicle.keenness);
    expect(Math.max(...keen) / Math.min(...keen)).toBeGreaterThan(1.05);
    const each = runs.map((r) => r.slowest / r.vehicle.keenness);
    expect(Math.max(...each) / Math.min(...each)).toBeLessThan(1.01);
  });

  it('sees one from the road before, past a short road between', () => {
    const plain = round(90, 'car');
    const past = round(90, 'car', 13, 0, 10, 20);
    expect(past.slowest).toBeCloseTo(plain.slowest, 1);
    expect(past.braked).toBeLessThan(BEND.brake * past.vehicle.sideways * 1.05);
    // It began to brake on the road before the short one.
    const first = past.steps.filter((s) => s.link === past.steps[0].link);
    expect(first[first.length - 1].v).toBeLessThan(past.cruise * 0.9);
  });

  it('brakes harder for one it comes on late, and no harder than a driver does for a bend', () => {
    // On the road at its speed a car's length from the corner.
    const ways: Way[] = [{ pts: [[-12, 0], [0, 0]] }, { pts: [[0, 0], [0, -LEG]] }];
    const late = run(scene(ways, 13), ways, 'car');
    expect(late.braked).toBeGreaterThan(BEND.brake * late.vehicle.sideways * 1.3);
    expect(late.braked).toBeLessThan(BEND.hardest + 1e-6);
    // Which is 4 m/s²: a firm brake, and not all a driver can.
    expect(late.braked).toBeCloseTo(4, 6);
  });

  // At a freeway's speed a car begins to brake for a right angle 200 m back: seven links of 30 m
  // before it, or forty of 5. As first written a place past a link's end was read as the link's
  // end, so a driver let up for a step at the end of every link and braked the harder on the next:
  // at 3.1 m/s² where it brakes at 2.2.
  it.each([[5, 'car'], [30, 'car'], [100, 'car'], [30, 'bus']] as const)('brakes for one on a road cut into links of %i m, in a %s, step for step as on the road in one piece', (piece, kind) => {
    const whole = round(90, kind, 29);
    const ways: Way[] = [...Array.from({ length: LEG / piece }, (_, i) => ({ pts: [[-LEG + i * piece, 0], [-LEG + (i + 1) * piece, 0]] })), { pts: [[0, 0], [0, -LEG]] }];
    const cut = run(scene(ways, 29), ways, kind);
    expect(cut.steps.length).toBe(whole.steps.length);
    expect(Math.max(...cut.steps.map((s, i) => Math.abs(s.v - whole.steps[i].v)))).toBeLessThan(0.01);
  });

  // Bound: a sixth either way. The stretch a driver reads as one bend is never shorter than three
  // metres, and the path of a vehicle turning as tightly as it can turns tightest over less.
  it.each([[120, 'car'], [150, 'car'], [150, 'bus'], [170, 'car']] as const)('takes one sharper than a right angle, of %i degrees in a %s, within a sixth of what its driver lets it be pushed across', (angle, kind) => {
    const { vehicle, pushed, slowest, cruise } = round(angle, kind);
    expect(slowest).toBeLessThan(cruise * 0.5);
    expect(pushed).toBeLessThan((vehicle.sideways * 7) / 6);
    expect(pushed).toBeGreaterThan((vehicle.sideways * 5) / 6);
  });

  it('takes a turn off a road of two lanes from the kerb lane as fast as the path from that lane lets it', () => {
    const ways: Way[] = [{ pts: [[-LEG, 0], [0, 0]], lanes: 2, back: 0 }, { pts: [[0, 0], [LEG, 0]], lanes: 2, back: 0 }, { pts: [[0, 0], [0, -LEG]], lanes: 1, back: 0 }];
    const on = scene(ways, 13);
    const { vehicle, pushed, slowest, cruise } = run(on, ways, 'car', enter(on, 'car', [0, 2], 1));
    expect(slowest).toBeLessThan(cruise * 0.5);
    expect(pushed).toBeLessThan(vehicle.sideways * 1.05);
    expect(pushed).toBeGreaterThan(vehicle.sideways * 0.9);
  });

  it('slows for the corner its lane leads it round when it has no way of its own', () => {
    // A driver that missed the one turn to where it was going has no way on, and goes where its lane leads.
    const ways = turning(90);
    const on = scene(ways, 13);
    const led = run(on, ways, 'car', enter(on, 'car', [0]));
    const plain = round(90, 'car');
    expect(led.steps.some((s) => s.link === on.link(1))).toBe(true);
    expect(led.slowest).toBeCloseTo(plain.slowest, 6);
    expect(led.braked).toBeLessThan(BEND.brake * led.vehicle.sideways * 1.05);
  });
});

describe('a bend the map cuts into pieces', () => {
  // Where the pieces are long for the bend it is read a little tighter than it is, since the
  // stretch a driver reads as one bend then holds one of the map's corners whole and little of
  // the straight either side of it; never wider.
  it.each([[27, 13, [3, 5, 10], 0.99], [80, 20, [5, 10, 16], 0.98], [150, 29, [8, 15, 25], 0.93]] as const)('of %i m radius on a road of %i m/s is taken at the speed for that radius however it is cut', (radius, speed, pieces, least) => {
    for (const piece of pieces) {
      const { vehicle, slowest, cruise, braked } = round(90, 'car', speed, radius, piece);
      expect(slowest).toBeLessThan(cruise * 0.9);
      expect(slowest / speedRound(vehicle.sideways, radius)).toBeGreaterThan(least);
      expect(slowest / speedRound(vehicle.sideways, radius)).toBeLessThan(1.01);
      expect(braked).toBeLessThan(BEND.brake * vehicle.sideways * 1.1);
    }
  });

  it('is taken the same where the road is cut into two links a couple of metres before it', () => {
    // A place past the first link's end is in the bend already: it is no tighter there for being past the end.
    const whole = round(90, 'car', 20, 80, 10);
    const cut = round(90, 'car', 20, 80, 10, 2);
    expect(cut.steps.length).toBe(whole.steps.length);
    expect(Math.max(...cut.steps.map((s, i) => Math.abs(s.v - whole.steps[i].v)))).toBeLessThan(0.01);
  });

  it('is taken as fast where the road is cut into two links in the middle of it', () => {
    // Past the first link's end the bend is no tighter than it is: a place there is in it still.
    // Bound: 0.2 m/s of 15.7. A lane's line is not quite the same through a node as through a
    // point of a way, so the bend reads as 78 m at the cut where it reads as 80 m in one piece.
    const [way] = turning(90, 80, 10);
    const mid = way.pts.length >> 1;
    const halves: Way[] = [{ pts: way.pts.slice(0, mid + 1) }, { pts: way.pts.slice(mid) }];
    const whole = run(scene([way], 20), [way], 'car');
    const cut = run(scene(halves, 20), halves, 'car');
    expect(cut.steps.length).toBe(whole.steps.length);
    expect(Math.max(...cut.steps.map((s, i) => Math.abs(s.v - whole.steps[i].v)))).toBeLessThan(0.2);
  });

  it('slows a bus more than a car round the same bend', () => {
    const [car, bus] = (['car', 'bus'] as const).map((kind) => round(90, kind, 13, 27, 5));
    expect(bus.slowest / speedRound(bus.vehicle.sideways, 27)).toBeGreaterThan(0.99);
    expect(bus.slowest / speedRound(bus.vehicle.sideways, 27)).toBeLessThan(1.01);
    expect(bus.slowest / bus.vehicle.keenness).toBeLessThan((car.slowest / car.vehicle.keenness) * 0.8);
  });

  it('slows nobody where it is wide enough for the speed of the road', () => {
    const { slowest, cruise } = round(60, 'car', 29, 500, 20);
    expect(slowest).toBeGreaterThan(cruise * 0.999);
  });
});

describe('a kink in the line of a road', () => {
  // A bus and a lorry are let be pushed across less than a car: at a freeway's speed they drive through a kink of 4 degrees and slow for one of 5 (the bound above).
  it.each([[3, 29, 'car'], [6, 29, 'car'], [10, 13, 'car'], [4, 29, 'bus'], [4, 29, 'truck']] as const)('of %i degrees at %i m/s is driven by a %s as the road would be without it', (angle, speed, kind) => {
    const kinked = round(angle, kind, speed);
    const straight = round(0, kind, speed);
    expect(kinked.steps.length).toBe(straight.steps.length);
    expect(Math.max(...kinked.steps.map((s, i) => Math.abs(s.v - straight.steps[i].v)))).toBeLessThan(1e-9);
  });
});

describe('a swerve in the line of a road', () => {
  /** A road of `speed` m/s that bears right by `angle` degrees and `on` metres further bears back, in one way. */
  const swerved = (angle: number, on: number, kind: VehicleKind, speed = 29): Run => {
    const [dx, dy] = [Math.cos(-angle * DEGREE) * on, Math.sin(-angle * DEGREE) * on];
    const ways: Way[] = [{ pts: [[-LEG, 0], [0, 0], [dx, dy], [dx + LEG, dy]] }, { pts: [[dx + LEG, dy], [dx + LEG + 100, dy]] }];
    return run(scene(ways, speed), ways, kind);
  };

  it("of a lane's width in 20 m is slowed for, as the two bends it is", () => {
    const [car, bus] = (['car', 'bus'] as const).map((kind) => swerved(10.5, 20, kind));
    expect(car.slowest).toBeLessThan(car.cruise * 0.7);
    expect(car.slowest).toBeGreaterThan(car.cruise * 0.5);
    expect(bus.slowest).toBeLessThan(bus.cruise * 0.55);
  });

  it('is not read as straight on because its two turns cancel: half a lane in 20 m slows a bus', () => {
    const bus = swerved(5, 20, 'bus');
    expect(bus.slowest).toBeLessThan(bus.cruise * 0.97);
  });

  it('is read over no longer a stretch for bearing back: 2 m aside in 6 m at 20 m/s slows a car by a tenth and more', () => {
    // A stretch is one bend for as long as a smooth curve keeps within half a metre of the path,
    // which goes by all the turning in it, left and right alike. Grown by what it turns in all,
    // left less right, a stretch that holds both turns of a swerve counts as straight however far
    // aside the swerve goes, and the car comes through this one at 0.96 of its speed.
    const car = swerved(20, 6, 'car', 20);
    expect(car.slowest).toBeLessThan(car.cruise * 0.9);
  });

  it("of a lane's width drawn out over 100 m slows nobody", () => {
    for (const kind of ['car', 'bus'] as const) {
      const { slowest, cruise } = swerved(2, 100, kind);
      expect(slowest).toBeGreaterThan(cruise * 0.999);
    }
  });
});

describe('a driver who has to change lane for its way on', () => {
  // A road is read for a driver in the lane it comes by for the first half of each link, and in
  // the lane it leaves by for the rest: a change of lane is no bend. On the weave (five lanes and
  // a ramp's two become six, and 161 m on five carry on and two leave), read in the one lane to
  // the end and then across two lanes into the exit, the change was a swerve that slowed a car
  // from 29 m/s to 13. On the swap (two roads of one lane run as two lanes for 260 m and part
  // again), read from the start in the lane it leaves by, it was a swerve where the ramp comes in
  // that had a bus brake at 4 m/s².
  it.each([
    ['weave', 'car', 'from the middle of the road to its exit', [0, 2, 4], 2],
    ['swap', 'bus', 'from the ramp across to the lane that carries on', [1, 2, 3], 0],
  ] as const)('does not read the change as a bend: on the %s a %s goes %s at the speed of the road', (name, kind, _how, route, lane) => {
    const { ways, speed } = SCENES[name];
    const on = fittedScene(ways, speed);
    const vehicle = place(on, kind, route, lane, 10, speed);
    const before = route.slice(0, -1).map(on.link);
    let slowest = Infinity;
    let left = false;
    runScene(on, 80, () => {
      if (vehicle.gone) return;
      if (before.includes(vehicle.link)) slowest = Math.min(slowest, vehicle.v);
      else left = true;
    });
    expect(left).toBe(true);
    expect(slowest).toBeGreaterThan(speed * 0.999);
  });
});

describe('what is read of a road', () => {
  it('is read once for all who drive it the same way, and again for those who turn off it another', () => {
    // A road with a side road off it to the left, 20 m before it turns right.
    const ways: Way[] = [{ pts: [[-LEG, 0], [-20, 0]] }, { pts: [[-20, 0], [0, 0]] }, { pts: [[0, 0], [0, -LEG]] }, { pts: [[-20, 0], [-20, LEG]] }];
    const on = scene(ways, 13);
    const bends = new Bends(on.net);
    const first = on.net.links[on.link(0)];
    const round = bends.tableFor(false, first, [], [on.link(1), on.link(2)], 0);
    expect(bends.tableFor(false, first, [], [on.link(1), on.link(2)], 0)).toBe(round);
    const off = bends.tableFor(false, first, [], [on.link(3)], 0);
    expect(off).not.toBe(round);
    // The turn off is 20 m nearer: at the end of the first road it is the tighter of the two.
    const end = Math.round(first.len + BEND_BEHIND);
    expect(off[end]).toBeLessThan(round[end] - 10);
    // A long vehicle's is its own: on the short road before the corner it turns wider than a car does.
    const short = on.net.links[on.link(1)];
    const [car, bus] = [false, true].map((long) => Math.min(...bends.tableFor(long, short, [first.id], [on.link(2)], 0)));
    expect(bus).toBeGreaterThan(car * 1.3);
    // A turn ahead counts as wider by as much for each metre it is away as there is room to brake in; past the last turn there is nothing to slow for.
    expect(round[0] - round[100]).toBeCloseTo(SLOPE * 100, 2);
    const onward = bends.tableFor(false, on.net.links[on.link(2)], [short.id], [], 0);
    expect(onward[BEND_BEHIND + 100]).toBe(WIDEST);
  });

  it('is read the same whether the curbs ahead are known or not: along the lanes a way needs, as though there were none', () => {
    // A road of one lane runs on into the third of three, the two on its left opening at the node,
    // and on (way 3) from the second and third. Kept for the way whenever it is first read, what is
    // read must not hang on whether the curbs have been marked yet: way 1 signed a curb from near its
    // start, the lane a driver going on comes into it in is the second, not the third (`entryLane`),
    // and the path into it swerves. The reading of the lanes came to that for the road ahead though
    // not for the road it is read for (review 3's F37).
    const ways: Way[] = [
      { pts: [[-300, 0], [0, 0]], lanes: 1, back: 2, cls: 'secondary' },
      { pts: [[0, 0], [300, 0]], lanes: 3, back: 0, cls: 'secondary' },
      { pts: [[300, 0], [300, 200]], lanes: 2, back: 0, cls: 'secondary' },
      { pts: [[300, 0], [600, 0]], lanes: 1, back: 0, cls: 'secondary' },
    ];
    const tables = [false, true].map((signed) => {
      const on = scene(ways, 13);
      if (signed) on.net.markCurb(on.link(1), CLEAR_START);
      return [...new Bends(on.net).tableFor(false, on.net.links[on.link(0)], [], [on.link(1), on.link(3)], 0)];
    });
    expect(tables[1]).toEqual(tables[0]);
  });

  it('is read again for those who come onto a road round a corner: their rear axle is in it still', () => {
    // Two roads into one, the first straight on and the second round 60 degrees.
    const ways: Way[] = [{ pts: [[-LEG, 0], [0, 0]] }, { pts: [[-LEG * Math.cos(60 * DEGREE), LEG * Math.sin(60 * DEGREE)], [0, 0]] }, { pts: [[0, 0], [LEG, 0]] }];
    const on = scene(ways, 13);
    const bends = new Bends(on.net);
    const after = on.net.links[on.link(2)];
    const straight = bends.tableFor(false, after, [on.link(0)], [], 0);
    const turned = bends.tableFor(false, after, [on.link(1)], [], 0);
    expect(turned).not.toBe(straight);
    // Where the road begins there is nothing to slow for on the way straight on, and the corner on the way round it.
    expect(straight[BEND_BEHIND]).toBe(WIDEST);
    expect(turned[BEND_BEHIND]).toBeLessThan(30);
  });

  it("reaches as far behind a vehicle's front as any rear axle is", () => {
    for (const kind of KINDS) expect(axleBack(VEHICLE_LENGTH[kind], false)).toBeLessThanOrEqual(BEND_BEHIND);
  });

  it('is read for a long vehicle by a bus and a lorry, and for a short one by the rest', () => {
    const ways = turning(90);
    for (const kind of KINDS) {
      const on = scene(ways, 13);
      const vehicle = enter(on, kind, [0, 1]);
      expect(longSpan(vehicle.halfSpan)).toBe(kind === 'bus' || kind === 'truck');
      // And what its driver lets push across it is its kind's, more for a keener driver by the square.
      expect(vehicle.sideways).toBeCloseTo(BEND.sideways[kind] * vehicle.keenness * vehicle.keenness, 9);
    }
  });
});

describe('a driver coming onto a road with a lower limit', () => {
  it('brakes for it as for anything seen coming, and is within a twentieth of the limit 150 m on', () => {
    // From 65 mph onto 40.
    const ways: Way[] = [{ pts: [[-LEG, 0], [0, 0]], speed: 29 }, { pts: [[0, 0], [900, 0]], speed: 17.9 }];
    const { steps, braked, vehicle, cruise } = run(scene(ways, 29), ways, 'car');
    const first = steps[0].link;
    // Not before it is there: the limit is the road's it is on.
    expect(Math.min(...steps.filter((s) => s.link === first).map((s) => s.v))).toBeGreaterThan(cruise * 0.999);
    // As hard as a driver brakes for a stop it sees coming, 2.6 m/s², and no harder: as first written the model had it brake at 7.
    expect(braked).toBeGreaterThan(2.5);
    expect(braked).toBeLessThan(2.6 + 1e-9);
    // Which is what a slip road's first 150 m are for.
    const limit = 17.9 * vehicle.keenness;
    const on = steps.filter((s) => s.link !== first);
    expect(on.find((s) => s.s > 50)!.v).toBeGreaterThan(limit * 1.2);
    expect(on.find((s) => s.s > 100)!.v).toBeLessThan(limit * 1.12);
    expect(on.find((s) => s.s > 150)!.v).toBeLessThan(limit * 1.05);
    // And it comes down to the limit, not through it.
    expect(on.find((s) => s.s > 400)!.v).toBeLessThan(limit * 1.005);
    expect(Math.min(...on.map((s) => s.v))).toBeGreaterThan(limit * 0.999);
  });
});
