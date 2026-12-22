// How drivers behave where roads join and part, lanes end, and the kerb is: streams of traffic and
// single vehicles on the small fitted scenes of road-scenes.ts, each small enough to say what
// ought to happen. What is counted throughout is what would be seen: vehicles as they are drawn,
// one inside another or not.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { CLEAR_END, CLEAR_START, curbRoads, curbStretch, kerbAlong, kerbWayOn, type CurbStretch } from '../src/sim/roads/airport.ts';
import { carParks } from '../src/sim/roads/car-parks.ts';
import { approachOf, type Approach, type Link } from '../src/sim/roads/net.ts';
import { RoadSim } from '../src/sim/roads/roads.ts';
import { VehiclePoser, type Pose } from '../src/sim/roads/pose.ts';
import { VEHICLE_LENGTH, type Vehicle, type VehicleKind } from '../src/sim/roads/traffic.ts';
import type { Curb, Layout, RoadClass } from '../src/shared/layout.ts';
import { Rng } from '../src/sim/rng.ts';
import { loadLayoutFromDisk, loadMappedLayoutFromDisk } from './helpers/layout.ts';
import { LONE, SCENES, WEAVE_FULL, drawnInside, fittedScene, flow, held as heldBack, midChange, park, place, roomIn, run, slipIn, slipOut, snapped, type FittedScene, type Made } from './helpers/road-scenes.ts';
import { scene, turnBetween, type Way } from './helpers/small-roads.ts';

const M = 'motorway' as const;
const P = 'primary' as const;
const DEGREE = Math.PI / 180;
const names = Object.keys(SCENES) as (keyof typeof SCENES)[];
const made = (name: keyof typeof SCENES): FittedScene => fittedScene(SCENES[name].ways, SCENES[name].speed);
/** The way a vehicle is on. */
const wayOf = (on: FittedScene, vehicle: Vehicle): number => on.net.links[vehicle.link].edge;
/** How many pairs are drawn one inside the other now. */
const inside = (on: FittedScene): number => drawnInside(on.traffic.vehicles, on.poser).length;

describe('streams through a merge, a fork and a lane drop', () => {
  it.each(names)('%s: nobody is drawn inside anybody, is stopped short of anybody, stands, or misses a turn', (name) => {
    const { ways, speed, streams }: Made = SCENES[name];
    for (const seed of [11, 5]) {
      const result = flow(fittedScene(ways, speed), streams, { seed });
      expect(result.examples, `seed ${seed}`).toEqual([]);
      expect(result.inside).toBe(0);
      // Nobody loses speed or ground that its driver did not brake off: each saw what was ahead in
      // time. Before a link's lanes were moved together and drivers moving out of a lane kept from
      // running into whoever was ahead in it, drivers changing lane did, in every scene but the zip.
      expect(result.heldExamples, `seed ${seed}`).toEqual([]);
      expect(result.longestStand).toBeLessThan(5);
      expect(result.missedTurns).toBe(0);
      streams.forEach((stream, i) => {
        // Ten minutes of each stream came on, all but a few; and all of those drove off the far
        // end but the minute's worth still on their way.
        expect(result.entered[i], `seed ${seed}, stream ${i}`).toBeGreaterThan((stream.perHour / 6) * 0.95);
        expect(result.through[i], `seed ${seed}, stream ${i}`).toBeGreaterThan(result.entered[i] * 0.7);
      });
    }
  });

  it('a ramp with more than it carries queues in the lane that leads on, and nobody in the queue is drawn inside anybody or misses a turn', () => {
    // 1,500 an hour from the weave's ramp of two lanes. One of the two runs into the road's last
    // lane and the other into the lane that leaves 161 m on, so the nine in ten who carry on come
    // by the one lane and take turns with the road's: about 1,100 an hour get on, and the rest
    // wait on the ramp at a crawl with the lane beside them all but empty. A real ramp's drivers
    // would take that lane too and cross in the 161 m, which these do not: this holds what they
    // do, and its upper bound is here to be met when they learn to (docs/work/5_realism/plan.md).
    for (const seed of [11, 5]) {
      const result = flow(made('weave'), WEAVE_FULL, { seed });
      expect(result.examples, `seed ${seed}`).toEqual([]);
      expect(result.inside).toBe(0);
      expect(result.heldExamples, `seed ${seed}`).toEqual([]);
      expect(result.longestStand).toBeLessThan(5);
      expect(result.missedTurns).toBe(0);
      // The road's own traffic gets on and through as it does beside a ramp that flows.
      expect(result.entered[0], `seed ${seed}`).toBeGreaterThan((WEAVE_FULL[0].perHour / 6) * 0.95);
      expect(result.through[0], `seed ${seed}`).toBeGreaterThan(result.entered[0] * 0.7);
      // Of the ramp's 250 in ten minutes: more than the 150 that one lane taking turns passes, and not the 225 that would be all of them but the minute's worth on their way.
      expect(result.through[1], `seed ${seed}`).toBeGreaterThan(150);
      expect(result.through[1], `seed ${seed}`).toBeLessThan(205);
    }
  });

  it('as the map draws the same roads, they are driven through each other', () => {
    // With the lanes laid either side of the lines as given: a ramp's lanes across the road's.
    const drawn = (name: keyof typeof SCENES): number => flow(scene(SCENES[name].ways, SCENES[name].speed), SCENES[name].streams).inside;
    expect(drawn('weave')).toBeGreaterThan(50);
    expect(drawn('option')).toBeGreaterThan(30);
    expect(drawn('double') + drawn('swap') + drawn('gain') + drawn('fork')).toBeGreaterThan(30);
  });
});

describe('two streams into one lane', () => {
  const zip = (scale: number, seed: number): { through: number[]; entered: number[]; inside: number } => flow(made('zip'), SCENES.zip.streams, { scale, seed, minutes: 20 });

  it('both get through whole while there is room for both', () => {
    // 880 an hour of each: 1,760 into a lane that carries 1,800.
    for (const seed of [11, 5]) {
      const { through, entered, inside: drawn } = zip(1.1, seed);
      expect(drawn).toBe(0);
      for (const i of [0, 1]) {
        expect(entered[i]).toBeGreaterThan(285);
        expect(through[i]).toBeGreaterThan(entered[i] * 0.93);
      }
    }
  });

  it('take turns once both are queued: each gets half of what the lane carries', () => {
    for (const scale of [1.5, 2]) {
      for (const seed of [11, 5]) {
        const { through, inside: drawn } = zip(scale, seed);
        expect(drawn).toBe(0);
        // 1,800 an hour between them, and neither more than a twentieth ahead of the other.
        expect(through[0] + through[1]).toBeGreaterThan(580);
        expect(Math.min(...through) / Math.max(...through)).toBeGreaterThan(0.93);
      }
    }
  });

  it('do not starve the one that queues first', () => {
    // 1,000 an hour of each is a little more than the lane carries. Whichever stream first has to
    // queue then stays the slower: those still at speed are at the lanes' end sooner. It gets
    // three quarters of what the other does, and which of the two it is goes by chance.
    const shares = [11, 5, 23, 41].map((seed) => zip(1.25, seed).through);
    for (const through of shares) expect(Math.min(...through) / Math.max(...through)).toBeGreaterThan(0.65);
    expect(shares.some((through) => through[0] > through[1])).toBe(true);
    expect(shares.some((through) => through[1] > through[0])).toBe(true);
  });

  it('let a vehicle standing at the end of the slip road in beside a full road', () => {
    const on = made('taper');
    const ramp = on.net.links[on.link(1)];
    const car = place(on, 'car', [1, 2], 0, ramp.len - 20, 0);
    let onRoadAt = -1;
    let atSpeedAt = -1;
    const result = flow(on, [{ way: 0, perHour: 3400, routes: [[[2], 1]] }], {
      minutes: 3,
      each: (time) => {
        if (onRoadAt < 0 && wayOf(on, car) === 2) onRoadAt = time;
        if (atSpeedAt < 0 && car.v > 20) atSpeedAt = time;
      },
    });
    // It is on the road as soon as it can drive the 20 m, and up to speed with the rest.
    expect(onRoadAt).toBeGreaterThan(0);
    expect(onRoadAt).toBeLessThan(8);
    expect(atSpeedAt).toBeLessThan(20);
    expect(result.examples).toEqual([]);
    expect(result.through[0]).toBeGreaterThan(result.entered[0] * 0.65);
  });

  it('do not hold a vehicle at speed for a slow one far back on the other road', () => {
    const on = made('taper');
    // 250 m short of the node at 29 m/s, and a car crawling 200 m short of it on the slip road.
    const fast = place(on, 'car', [0, 2], 1, 350, 29);
    place(on, 'car', [1, 2], 0, on.net.links[on.link(1)].len - 207, 5);
    let least = Infinity;
    run(on, 12, () => {
      if (!fast.gone) least = Math.min(least, fast.v);
      expect(inside(on)).toBe(0);
    });
    expect(least).toBeGreaterThan(28.9);
  });

  it('have the one behind in the file brake as hard as the one ahead has to', () => {
    // A queue's tail stands just past the node; two come at it at 20 m/s, one from each road,
    // 12 m apart. The first has 38 m to stop in, and the second no more.
    const on = made('zip');
    park(place(on, 'car', [2], 0, 15, 0));
    const first = place(on, 'car', [0, 2], 0, 570, 20);
    const second = place(on, 'car', [1, 2], 0, on.net.links[on.link(1)].len - 42, 20);
    let hardest = 0;
    run(on, 20, () => {
      hardest = Math.min(hardest, second.accel);
      expect(inside(on)).toBe(0);
    });
    expect(on.traffic.overlaps()).toBe(0);
    expect(Math.max(first.v, second.v)).toBeLessThan(0.01);
    // Held to the 3 m/s² of an ordinary merge it would have been in the back of the first.
    expect(hardest).toBeLessThan(-5);
  });

  it('have one of two that come level give way, and only one', () => {
    // Level where the file begins, 80 m short of the node, at one speed, on roads as fast as each other.
    for (const speed of [20, 12]) {
      const on = made('zip');
      const first = place(on, 'car', [0, 2], 0, on.net.links[on.link(0)].len - 80, speed);
      const second = place(on, 'car', [1, 2], 0, on.net.links[on.link(1)].len - 80, speed);
      const least = [Infinity, Infinity];
      let hardest = 0;
      run(on, 14, () => {
        least[0] = Math.min(least[0], first.v);
        least[1] = Math.min(least[1], second.v);
        hardest = Math.min(hardest, second.accel);
        expect(inside(on)).toBe(0);
      });
      // One never slows. The other makes room behind it at the 3 m/s² of an ordinary merge, and both are through.
      expect(least[0], `${speed} m/s`).toBeGreaterThanOrEqual(speed);
      expect(hardest).toBeCloseTo(-CONFIG.driving.merge.brake, 6);
      expect(least[1]).toBeLessThan(speed - 4);
      expect([wayOf(on, first), wayOf(on, second)]).toEqual([2, 2]);
      expect(first.s - second.s).toBeGreaterThan(40);
    }
  });

  it('give no turn to someone standing for good in a lane that ends', () => {
    // Three lanes into two, and someone 30 m short of the end of the lane that ends. Stood there for good, they are
    // gone by at the speed of the road; pulling away from a stand, they are made room for.
    const beside = (standing: boolean): number => {
      const on = made('drop');
      const before = on.net.links[on.link(0)];
      const stood = place(on, 'car', [0, 1], 2, before.len - 30, 0);
      if (standing) park(stood);
      const car = place(on, 'car', [0, 1], 1, before.len - 300, 27);
      car.nextChange = 1e9;
      let least = Infinity;
      run(on, 14, () => {
        expect(inside(on)).toBe(0);
        if (!car.gone) least = Math.min(least, car.v);
      });
      return least;
    };
    expect(beside(true)).toBeGreaterThanOrEqual(27);
    expect(beside(false)).toBeLessThan(25);
  });

  it('give no turn to someone bound for another road', () => {
    // A ramp whose lane runs into the road's outer lane and leads to a slip road as well. One on it 10 m nearer the
    // node than a car in that outer lane: bound for the road it goes first, and bound for the slip road it is not
    // coming this way at all.
    const besideOne = (bound: number): number => {
      const on = fittedScene(LONE.mergeFork.ways, LONE.mergeFork.speed);
      const road = on.net.links[on.link(0)];
      const ramp = on.net.links[on.link(1)];
      const other = place(on, 'car', [1, bound], 0, ramp.len - 190, 22);
      other.keenness = 22 / ramp.speed;
      const car = place(on, 'car', [0, 2], 1, road.len - 200, 22);
      car.keenness = 22 / road.speed;
      car.nextChange = 1e9;
      let least = Infinity;
      run(on, 14, () => {
        expect(inside(on)).toBe(0);
        if (!car.gone) least = Math.min(least, car.v);
      });
      expect([wayOf(on, car), wayOf(on, other)]).toEqual([2, bound]);
      return least;
    };
    expect(besideOne(3)).toBeGreaterThanOrEqual(22);
    expect(besideOne(2)).toBeLessThan(18);
  });

  it('have a driver begin to slow for a slow one ahead in the file while that can still be done gently', () => {
    // A lorry at 8 or 10 m/s near the end of the slip road, and a car at 29 m/s on the road whose place is behind it.
    for (const [slow, short] of [[8, 100], [10, 120]]) {
      const on = made('taper');
      const ramp = on.net.links[on.link(1)];
      const lorry = place(on, 'truck', [1, 2], 0, ramp.len - short, slow);
      lorry.keenness = slow / ramp.speed;
      const car = place(on, 'car', [0, 2], 1, on.net.links[on.link(0)].len - 250, 29);
      car.nextChange = 1e9;
      let hardest = 0;
      run(on, 25, () => {
        expect(inside(on)).toBe(0);
        if (!car.gone && wayOf(on, car) === 0) hardest = Math.min(hardest, car.accel);
      });
      // Left until the lorry's place is reached it takes all of the 3 m/s² a merge allows.
      expect(hardest, `${slow} m/s`).toBeLessThan(-1.5);
      expect(hardest, `${slow} m/s`).toBeGreaterThan(-2.5);
    }
  });
});

describe('two lanes that become one a short piece of road further on', () => {
  // US 101 south is six lanes for 96 m after the ramp from I 380 joins it, and five from there:
  // the ramp's two lanes are one. A driver on the ramp is 250 m from that with 154 m of ramp to go.
  const squeezed = (cls: RoadClass, ramp: RoadClass, speed: number): FittedScene => fittedScene(SCENES.squeeze.ways.map((way, i) => ({ ...way, cls: i === 1 ? ramp : cls })), speed);
  /** The lanes that lead to a lane, as `RoadNet.approaches` has them, by way. */
  const leading = (on: FittedScene, way: number, lane: number): string[] => on.net.approaches(on.net.links[on.link(way)], lane).map((a) => `way ${on.net.links[a.link].edge} lane ${a.lane}, ${Math.round(a.offset)} m short, by ${a.via.map((id) => on.net.links[id].edge).join(' and ')}`).sort();

  /**
   * Two put level in lanes 1 and 0 of way `route[0]`, `back` metres short of its end, at `speed`,
   * the first of `kinds` with the lower number: how far apart along the road they are when the
   * first of them leaves that way, and how they got there.
   */
  const level = (on: FittedScene, route: readonly number[], back: number, speed: number, kinds: readonly [VehicleKind, VehicleKind], seconds = 16, prepare?: (pair: Vehicle[]) => void): { pair: Vehicle[]; apart: number; drawn: number; hardest: number; least: number[] } => {
    const link = on.net.links[on.link(route[0])];
    const pair = kinds.map((kind, i) => place(on, kind, route, 1 - i, link.len - back, speed));
    for (const vehicle of pair) {
      vehicle.keenness = speed / link.speed;
      vehicle.nextChange = 1e9;
    }
    prepare?.(pair);
    const result = { pair, apart: NaN, drawn: 0, hardest: 0, least: [Infinity, Infinity] };
    run(on, seconds, () => {
      result.drawn += inside(on);
      pair.forEach((vehicle, i) => {
        result.hardest = Math.min(result.hardest, vehicle.accel);
        result.least[i] = Math.min(result.least[i], vehicle.v);
      });
      const off = pair.filter((vehicle) => vehicle.link !== link.id);
      if (Number.isNaN(result.apart) && off.length) result.apart = off.length === 2 ? 0 : off[0].s + link.len - pair.find((vehicle) => vehicle.link === link.id)!.s;
    });
    return result;
  };

  /**
   * A car in lane 0 of way `route[0]`, 100 m short of its end at `speed`, and someone crawling at 3 m/s 30 m along the
   * way after it, in `lane` of that, or nobody if no lane is given: how fast the car is going as it comes onto that way.
   */
  const comingOnto = (on: FittedScene, route: readonly number[], lane: number | null, speed: number): number => {
    const link = on.net.links[on.link(route[0])];
    if (lane !== null) {
      const slow = place(on, 'car', route.slice(1), lane, 30, 3);
      slow.keenness = 3 / on.net.links[on.link(route[1])].speed;
      slow.nextChange = 1e9;
    }
    const car = place(on, 'car', route, 0, link.len - 100, speed);
    car.keenness = speed / link.speed;
    car.nextChange = 1e9;
    let onto = NaN;
    run(on, 20, () => {
      expect(inside(on)).toBe(0);
      if (Number.isNaN(onto) && car.link !== link.id) onto = car.v;
    });
    return onto;
  };

  it('are the ramp\'s two, as far back along it as the 250 m reach', () => {
    const on = made('squeeze');
    const [six, five] = [2, 3].map((way) => on.net.links[on.link(way)]);
    expect(six.runIn).toEqual([1, 1, 1, 1, 1, 1]);
    expect(five.runIn).toEqual([1, 1, 1, 1, 2]);
    expect(leading(on, 3, 4)).toEqual(['way 1 lane 0, 96 m short, by 2 and 3', 'way 1 lane 1, 96 m short, by 2 and 3', 'way 2 lane 4, 0 m short, by 3', 'way 2 lane 5, 0 m short, by 3']);
    expect(leading(on, 3, 0)).toEqual(['way 0 lane 0, 96 m short, by 2 and 3', 'way 2 lane 0, 0 m short, by 3']);
    // And no further: of a slip road in pieces of 150 m, the piece whose end is 300 m short has nobody within reach on it.
    const pieces: Way[] = [[-450, -300], [-300, -150], [-150, 0]].map(([from, to]) => ({ pts: [[from, 0], [to, 0]], lanes: 2, back: 0, cls: 'motorway_link' }));
    const cut = fittedScene([...pieces, { pts: [[0, 0], [400, 0]], lanes: 1, back: 0, cls: 'motorway_link' }], 22);
    expect(leading(cut, 3, 0)).toEqual(['way 1 lane 0, 150 m short, by 2 and 3', 'way 1 lane 1, 150 m short, by 2 and 3', 'way 2 lane 0, 0 m short, by 3', 'way 2 lane 1, 0 m short, by 3']);
  });

  it('are planned for from 250 m along the road, and not from further', () => {
    const plan = (short: number): number => {
      const on = made('squeeze');
      const car = place(on, 'car', [1, 2, 3], 0, on.net.links[on.link(1)].len - (short - 96), 29);
      run(on, CONFIG.dt);
      return car.slot;
    };
    expect(plan(255)).toBeLessThan(0);
    expect(plan(245)).toBeGreaterThan(0);
  });

  it('take their turns before the short piece: of two that come level one gives way, and only one', () => {
    for (const kinds of [['truck', 'car'], ['car', 'truck']] as const) {
      const on = made('squeeze');
      const { pair, apart, drawn, hardest, least } = level(on, [1, 2, 3], 120, 29, kinds);
      // By the time the first is on the road the other is its length and more behind it, having
      // slowed no harder than a merge asks; the first never slowed at all.
      expect(apart, kinds.join(' and ')).toBeGreaterThan(pair[0].length + 4);
      expect(drawn).toBe(0);
      expect(hardest).toBeGreaterThanOrEqual(-CONFIG.driving.merge.brake);
      expect(least[0]).toBeGreaterThanOrEqual(29);
      expect(least[1]).toBeLessThan(24);
      expect(pair.map((vehicle) => [wayOf(on, vehicle), vehicle.lane])).toEqual([[3, 4], [3, 4]]);
      expect(pair[0].s - pair[0].length - pair[1].s).toBeGreaterThan(20);
    }
  });

  it('are one file from 80 m before their end, on whichever piece of road that is', () => {
    // Six lanes for 40 m only: the file begins on the ramp. A lorry 30 m short of the road, and a car in the other lane 6 m
    // behind its front, beside it: the car drops back behind it before the lanes are one.
    for (const speed of [29, 12]) {
      const on = fittedScene(SCENES.squeeze.ways.map((way, i) => (i === 2 ? { ...way, pts: [[0, 0], [40, 0]] } : i === 3 ? { ...way, pts: [[40, 0], [640, 0]] } : way)), 29);
      const ramp = on.net.links[on.link(1)];
      const lorry = place(on, 'truck', [1, 2, 3], 1, ramp.len - 30, speed);
      const car = place(on, 'car', [1, 2, 3], 0, ramp.len - 36, speed);
      for (const vehicle of [lorry, car]) {
        vehicle.keenness = speed / ramp.speed;
        vehicle.nextChange = 1e9;
      }
      let behind = NaN;
      run(on, 10, () => {
        expect(inside(on), `${speed} m/s`).toBe(0);
        if (Number.isNaN(behind) && wayOf(on, lorry) === 3 && wayOf(on, car) === 3) behind = lorry.s - lorry.length - car.s;
      });
      expect(behind, `${speed} m/s`).toBeGreaterThan(2);
    }
  });

  it('pass a steady 1,800 an hour between them with more than that coming, and nobody stands for long', () => {
    // 2,400 an hour on the ramp. Left to sort themselves out on the 96 m, between 1,680 and 2,250
    // an hour got through from one run to the next, and they stood for up to 9 s.
    const streams = [SCENES.squeeze.streams[0], { ...SCENES.squeeze.streams[1], perHour: 2400 }];
    const through = [11, 5, 23, 41].map((seed) => {
      const result = flow(made('squeeze'), streams, { seed, minutes: 15 });
      expect(result.examples, `seed ${seed}`).toEqual([]);
      expect(result.missedTurns).toBe(0);
      expect(result.longestStand, `seed ${seed}`).toBeLessThan(5);
      return result.through[1];
    });
    expect(Math.min(...through)).toBeGreaterThan(445);
    expect(Math.min(...through) / Math.max(...through)).toBeGreaterThan(0.95);
  });

  it('give a driver its turn after whoever is ahead in its own lane on the piece of road ahead, and never after someone behind it', () => {
    // A lorry at 6 m/s on the last piece of the ramp, and a car at 29 m/s on the piece before, in its lane: the car
    // could be at the file sooner, were the lorry not in its way.
    const on = fittedScene(LONE.forkedRamp.ways, LONE.forkedRamp.speed);
    const last = on.net.links[on.link(3)];
    const lorry = place(on, 'truck', [3, 4, 5], 0, 10, 6);
    lorry.keenness = 6 / last.speed;
    const car = place(on, 'car', [2, 3, 4, 5], 0, 10, 29);
    run(on, CONFIG.dt);
    // The lorry is where the file begins when it has driven there, whoever is behind it; and the car after that.
    expect(lorry.slot).toBeCloseTo(CONFIG.dt + (last.len - 10 + on.net.links[on.link(4)].len - CONFIG.driving.merge.file) / 6, 6);
    expect(car.slot - lorry.slot).toBeGreaterThan(CONFIG.driving.merge.headway + lorry.length / 6);
    // The car pulls out to pass. Until it has, the lorry goes on at its 6 m/s, no slower for a car behind it. And the
    // turn the car had settled behind the lorry is no turn of its in the other lane: the lorry's own is put off by no
    // more than the second it takes to let the car, which will be at the file first, in ahead.
    let latest = 0;
    let pulledOut = false;
    run(
      on,
      8,
      () => {
        expect(inside(on)).toBe(0);
        pulledOut ||= wayOf(on, car) === 3 && car.lane === 1;
        if (!pulledOut) expect(lorry.v).toBeGreaterThan(5.999);
        latest = Math.max(latest, lorry.slot);
      },
      CONFIG.dt,
    );
    expect(pulledOut).toBe(true);
    expect(latest).toBeLessThan(12);
  });

  it('are counted to by the way a driver is going, where its lane leads there by two', () => {
    // A lorry at 1 m/s on one of two roads that part and come together again, and a car at 22 m/s 60 m short of where
    // they part. Bound the lorry's way, the car is behind it; bound the other, it is first to the file by six seconds.
    for (const [lorrys, cars] of [[1, 1], [2, 2], [1, 2], [2, 1]]) {
      const on = fittedScene(LONE.diamond.ways, LONE.diamond.speed);
      const [before, through] = [on.net.links[on.link(0)], on.net.links[on.link(cars)]];
      expect(leading(on, 3, 0)).toEqual(['way 0 lane 0, 100 m short, by 1 and 3', 'way 0 lane 0, 103 m short, by 2 and 3', 'way 1 lane 0, 0 m short, by 3', 'way 2 lane 0, 0 m short, by 3']);
      const lorry = place(on, 'truck', [lorrys, 3], 0, 10, 1);
      lorry.keenness = 1 / through.speed;
      const car = place(on, 'car', [0, cars, 3], 0, before.len - 60, 22);
      car.keenness = 22 / before.speed;
      run(on, CONFIG.dt);
      const free = CONFIG.dt + (60 + through.len - CONFIG.driving.merge.file) / 22;
      if (lorrys === cars) expect(car.slot - lorry.slot).toBeGreaterThan(CONFIG.driving.merge.headway + lorry.length);
      else expect(car.slot).toBeCloseTo(free, 6);
      expect(lorry.slot).toBeGreaterThan(free + 6);
    }
  });

  it('are counted to by the whole of the way a driver is going, however many links that is', () => {
    // No road here loops back on itself within the 250 m, so the list is made by hand: lane 0 of link 7 leads to the
    // place on link 3 straight, by link 8, and by links 8 and 9, and a driver bound one way is not on another's entry.
    const list: Approach[] = [
      { link: 7, lane: 0, offset: 150, via: [8, 9, 3], end: 1 },
      { link: 7, lane: 0, offset: 40, via: [3], end: 2 },
      { link: 7, lane: 0, offset: 90, via: [8, 3], end: 3 },
      { link: 8, lane: 1, offset: 0, via: [3], end: 4 },
    ];
    expect(approachOf(list, 0, [7], 1)).toBe(1);
    expect(approachOf(list, 0, [7, 8], 2)).toBe(2);
    expect(approachOf(list, 0, [7, 8, 9], 3)).toBe(0);
    expect(approachOf(list, 1, [8], 1)).toBe(3);
    expect(approachOf(list, 1, [7], 1)).toBe(-1);
    expect(approachOf(list, 0, [7, 5], 2)).toBe(-1);
    expect(approachOf(list, 0, [6], 1)).toBe(-1);
  });

  it('are sorted the same for someone with no way of its own, who goes where its lane leads', () => {
    // A driver whose way cannot be found has none, and follows its lane at each node.
    for (const lost of [0, 1]) {
      const on = made('squeeze');
      const { pair, apart, drawn } = level(on, [1, 2, 3], 120, 29, ['car', 'car'], 16, (two) => {
        two[lost].route = [];
        two[lost].routeAt = 0;
      });
      expect(apart, `the ${lost ? 'second' : 'first'} of them`).toBeGreaterThan(pair[0].length + 4);
      expect(drawn).toBe(0);
      expect(pair.map((vehicle) => wayOf(on, vehicle))).toEqual([3, 3]);
      // And it had no turn to miss.
      expect(on.traffic.stats.missedTurns).toBe(0);
    }
  });

  it('on a street are sorted on the short piece itself: a junction there is taken as it comes', () => {
    // The same roads as streets at 13 m/s, and as a freeway driven that slowly.
    const street = level(squeezed('primary', 'primary', 13), [1, 2, 3], 120, 13, ['truck', 'car'], 30);
    expect(street.apart).toBeLessThan(1);
    expect(street.drawn).toBe(0);
    const freeway = level(squeezed('motorway', 'motorway_link', 13), [1, 2, 3], 120, 13, ['truck', 'car'], 30);
    expect(freeway.apart).toBeGreaterThan(freeway.pair[0].length + 2);
    expect(freeway.drawn).toBe(0);
    // Nor does a driver on the street slow, before it is on the short piece, for someone crawling in the other lane of it.
    const onto = (on: FittedScene): number => comingOnto(on, [1, 2, 3], 5, 13);
    expect(onto(squeezed('primary', 'primary', 13))).toBeGreaterThanOrEqual(13);
    expect(onto(squeezed('motorway', 'motorway_link', 13))).toBeLessThan(12);
  });

  it('are not looked for round a corner', () => {
    // A slip road of two lanes that turns 96 m before they become one: by 10 degrees it is the same road still, by 45 it
    // is not. Everyone slows for the turn itself (bends.test.ts): so the two side by side are of a kind, which take it
    // alike, and what a driver does for someone on the short piece is told against a run with nobody there.
    const turning = (degrees: number): number[] => {
      const [x, y] = [-300 * Math.cos(degrees * DEGREE), -300 * Math.sin(degrees * DEGREE)];
      const ways: Way[] = [{ pts: [[x, y], [0, 0]], lanes: 2, back: 0, cls: 'motorway_link' }, { pts: [[0, 0], [96, 0]], lanes: 2, back: 0, cls: 'motorway_link' }, { pts: [[96, 0], [500, 0]], lanes: 1, back: 0, cls: 'motorway_link' }];
      const result = level(fittedScene(ways, 22), [0, 1, 2], 120, 22, ['car', 'car']);
      expect(result.drawn).toBe(0);
      return [result.apart, comingOnto(fittedScene(ways, 22), [0, 1, 2], 1, 22), comingOnto(fittedScene(ways, 22), [0, 1, 2], null, 22)];
    };
    const [apartOn, speedOn, aloneOn] = turning(10);
    const [apartRound, speedRound, aloneRound] = turning(45);
    // In file two car's lengths and more apart by the bend, and still side by side at the corner.
    expect(apartOn).toBeGreaterThan(10);
    expect(apartRound).toBeLessThan(1);
    // And someone crawling in the other lane of the short piece is slowed for from before the bend, and not from before the corner.
    expect(speedOn).toBeLessThan(aloneOn - 4);
    expect(speedRound).toBe(aloneRound);
  });

  it('give no turn to someone further back who is bound for another road', () => {
    // The ramp is in three pieces and parts at the end of the second. One in its outer lane 10 m ahead of a car in its
    // inner lane, on the first piece or on the second: bound for the road it goes first, and bound for the slip road
    // away, whose turning is one piece on or two, it is not coming.
    const behindOne = (from: number, bound: readonly number[]): number => {
      const on = fittedScene(LONE.forkedRamp.ways, LONE.forkedRamp.speed);
      const before = on.net.links[on.link(from)];
      const way = from === 1 ? [1, 2] : [2];
      const other = place(on, 'car', [...way, ...bound], 1, before.len - 20, 25);
      const car = place(on, 'car', [...way, 3, 4, 5], 0, before.len - 30, 25);
      for (const vehicle of [other, car]) {
        vehicle.keenness = 25 / before.speed;
        vehicle.nextChange = 1e9;
      }
      let least = Infinity;
      run(on, 12, () => {
        expect(inside(on)).toBe(0);
        if (!car.gone) least = Math.min(least, car.v);
      });
      expect([wayOf(on, car), wayOf(on, other)]).toEqual([5, bound[bound.length - 1]]);
      return least;
    };
    for (const from of [1, 2]) {
      expect(behindOne(from, [6]), `from way ${from}`).toBeGreaterThanOrEqual(25);
      expect(behindOne(from, [3, 4, 5]), `from way ${from}`).toBeLessThan(21);
    }
  });
});

describe('room to change lane', () => {
  it('is none beside a vehicle coming in on a slip road, level with it', () => {
    // 40 m short of the node in the inner lane, wanting the outer one that the slip road runs onto.
    const beside = (short: number | null): boolean => {
      const on = made('taper');
      const car = place(on, 'car', [0, 2], 0, 560, 25);
      if (short !== null) place(on, 'car', [1, 2], 0, on.net.links[on.link(1)].len - short, 25);
      return roomIn(on, car, 1, 1);
    };
    expect(beside(null)).toBe(true);
    expect(beside(40)).toBe(false);
    // Well ahead of the one on the slip road, or well behind it, there is.
    expect(beside(80)).toBe(true);
    expect(beside(10)).toBe(true);
  });

  it('is none beside a vehicle in the lane of another road that has just parted from the one wanted', () => {
    // Past a fork whose middle lane led both ways: the road's outer lane and the slip road's
    // inner one lie one over the other for the first 120 m.
    const beside = (at: number, slipAt: number | null): boolean => {
      const on = made('option');
      const car = place(on, 'car', [1], 0, at, 25);
      if (slipAt !== null) place(on, 'car', [2], 0, slipAt, 25);
      return roomIn(on, car, 1, 1);
    };
    expect(beside(30, null)).toBe(true);
    expect(beside(30, 31)).toBe(false);
    expect(beside(100, 100)).toBe(false);
    expect(beside(30, 60)).toBe(true);
    // Once the two lanes are clear of each other, someone level in the other is beside, not in the way.
    expect(beside(130, 130)).toBe(true);
  });

  it('is none in the lane over one of another road just past a fork, with one about to come onto that from before the fork', () => {
    // A car at 20 m/s on the road 10 m past the fork, wanting its outer lane, which lies over the
    // slip road's inner one; one at 29 m/s 3 m short of the fork in the lane that leads both ways,
    // bound for the slip road. Looked for on the road before only for the lane wanted itself, it
    // was not seen: the car moved over in front of it, and it lost 9 m/s within a step.
    const room = (short: number | null): boolean => {
      const on = made('option');
      const car = place(on, 'car', [1], 0, 10, 20);
      if (short !== null) place(on, 'car', [0, 2], 1, on.net.links[on.link(0)].len - short, 29);
      return roomIn(on, car, 1, 1);
    };
    expect(room(null)).toBe(true);
    expect(room(3)).toBe(false);
    expect(room(60)).toBe(true);
  });

  it('is none into a gap whose leader is just past the end of the link', () => {
    const behind = (pastEnd: number | null, going: number): boolean => {
      const on = fittedScene([{ pts: [[-300, 0], [0, 0]], lanes: 2, back: 0, cls: M }, { pts: [[0, 0], [300, 0]], lanes: 2, back: 0, cls: M }], 29);
      const car = place(on, 'car', [0, 1], 0, 295, 25);
      if (pastEnd !== null) place(on, 'car', [1], 1, pastEnd, going);
      return roomIn(on, car, 1, 1);
    };
    expect(behind(null, 0)).toBe(true);
    // Someone going 5 m/s, 8 m and 20 m past the end: on the next link, and in the way all the same.
    expect(behind(8, 5)).toBe(false);
    expect(behind(20, 5)).toBe(false);
    expect(behind(40, 5)).toBe(true);
    // Going as fast as it is, they are no nearer for being 8 m ahead.
    expect(behind(8, 25)).toBe(true);
  });

  it('always leaves room to brake, however much the driver has to get across', () => {
    // A car at 20 m/s and another in the lane it wants, `gap` metres clear of it and closing at `closing`.
    const room = (gap: number, closing: number, ahead: boolean): boolean => {
      const on = fittedScene([{ pts: [[-300, 0], [300, 0]], lanes: 2, back: 0, cls: M }], 29);
      const car = place(on, 'car', [0], 0, 300, 20);
      if (ahead) place(on, 'car', [0], 1, 300 + 4.6 + gap, 20 - closing);
      else place(on, 'car', [0], 1, 300 - 4.6 - gap, 20 + closing);
      return roomIn(on, car, 1, 1);
    };
    for (const ahead of [true, false]) {
      // One that must will take a gap of 3 m from someone going as fast, or drawing away.
      expect(room(3, 0, ahead)).toBe(true);
      expect(room(3, -5, ahead)).toBe(true);
      // Not from someone closing at 5 m/s, who would be 2.5 m nearer before they had begun to brake.
      expect(room(3, 5, ahead)).toBe(false);
      expect(room(8, 5, ahead)).toBe(true);
      // At 10 m/s it takes 5 m to react and 7 m to brake.
      expect(room(12, 10, ahead)).toBe(false);
      expect(room(25, 10, ahead)).toBe(true);
    }
  });
});

describe('moving out of a lane', () => {
  /** A straight road of `lanes` lanes with a limit of `speed`. */
  const straight = (lanes: number, cls: RoadClass, speed: number): FittedScene => fittedScene([{ pts: [[-300, 0], [300, 0]], lanes, back: 0, cls }], speed);
  /** A driver who keeps to `v` and to its lane. */
  const steady = (on: FittedScene, lane: number, s: number, v: number): Vehicle => {
    const vehicle = place(on, 'car', [0], lane, s, v);
    vehicle.keenness = v / on.net.links[on.link(0)].speed;
    vehicle.nextChange = 1e9;
    return vehicle;
  };
  /** A car with its front `s` metres along, going `v`, that has just begun to move from lane `from` to lane `to`. */
  const movingOut = (on: FittedScene, from: number, to: number, s: number, v: number): Vehicle => {
    const car = midChange(on, place(on, 'car', [0], to, s, v), from, 0);
    car.nextChange = 1e9;
    return car;
  };
  /** Run a scene: the most speed anyone lost in a step beyond what they braked off, the slowest `car` went and the hardest it braked, and how many times two were drawn one inside the other. */
  const watch = (on: FittedScene, car: Vehicle, seconds: number): { snapped: number; slowest: number; hardest: number; inside: number } => {
    const seen = { snapped: 0, slowest: car.v, hardest: 0, inside: 0 };
    run(on, seconds, () => {
      for (const vehicle of on.traffic.vehicles) seen.snapped = Math.max(seen.snapped, snapped(vehicle));
      seen.slowest = Math.min(seen.slowest, car.v);
      seen.hardest = Math.min(seen.hardest, car.accel);
      seen.inside += inside(on);
    });
    return seen;
  };

  it('pulling out at speed from behind a slower driver, to either side, it goes by without slowing', () => {
    // A car at 25 m/s 12 m behind one at 20 m/s in the middle lane of three, just begun to move out
    // of it: it is clear of that lane 1.4 s on, 7 m nearer, with room to spare, and need not slow.
    // Moved a lane at a time, the one in the lane it was leaving was taken where it had been a step
    // before for a car moving to the lane on one side, and that car lost 5 m/s within the step.
    for (const to of [0, 2]) {
      const on = straight(3, M, 29);
      steady(on, 1, 120, 20);
      const car = movingOut(on, 1, to, 120 - VEHICLE_LENGTH.car - 12, 25);
      const seen = watch(on, car, 6);
      expect(seen.snapped, `to lane ${to}`).toBe(0);
      expect(seen.slowest, `to lane ${to}`).toBeGreaterThanOrEqual(25);
      expect(seen.inside, `to lane ${to}`).toBe(0);
      expect(car.lane).toBe(to);
    }
  });

  it('moving out of a lane that another is moving into from the far side, it is not slowed for that one: they are a lane apart', () => {
    // A car at 25 m/s moving from the middle lane of three to the inner one, 3 m behind one at 18
    // m/s that began a step before to move from the outer lane to the middle one: the two go across
    // side by side, a lane apart. Counted as in the lane the car is leaving, that one was in its
    // way, and it lost 7 m/s within the step.
    const on = straight(3, M, 29);
    midChange(on, steady(on, 1, 120, 18), 2, CONFIG.dt / CONFIG.driving.laneChangeSeconds);
    const car = movingOut(on, 1, 0, 120 - VEHICLE_LENGTH.car - 3, 25);
    const seen = watch(on, car, 6);
    expect(seen.snapped).toBe(0);
    expect(seen.slowest).toBeGreaterThanOrEqual(25);
    expect(seen.inside).toBe(0);
  });

  it('moving into a lane that another is moving out of to the far side, it is not slowed for that one: they are a lane apart', () => {
    // A car at 25 m/s moving from the inner lane of three to the middle one, 5 m behind one at 20
    // m/s that began a step before to move from the middle lane to the outer one: the two go across
    // side by side, a lane apart. Counted as still in the lane the car is moving into, that one
    // was followed as one ahead in it is, and the car braked at 7 m/s² for it.
    const on = straight(3, M, 29);
    midChange(on, steady(on, 2, 120, 20), 1, CONFIG.dt / CONFIG.driving.laneChangeSeconds);
    const car = movingOut(on, 0, 1, 120 - VEHICLE_LENGTH.car - 5, 25);
    const seen = watch(on, car, 6);
    expect(seen.snapped).toBe(0);
    expect(seen.slowest).toBeGreaterThanOrEqual(25);
    expect(seen.inside).toBe(0);
  });

  it('pulling out from close behind one standing at the kerb, it eases out by it and is not stopped dead', () => {
    // A car in the kerb lane 6 m short of one standing there, at 4 m/s, and another standing 2.2 m
    // short of it, the gap drivers leave standing, each just begun to move out to the lane beside:
    // at the speed it is going the first would be up to it in 1.4 s, before it is clear of its lane,
    // and the second has nothing to go on. Free of the lane it was leaving as soon as it had begun,
    // each sped up into the one standing and was stopped dead within a step, the first from 6.7
    // m/s. Easing out, each is by it without braking harder than drivers like to.
    for (const [gap, v] of [
      [6, 4],
      [CONFIG.driving.follow.minGap, 0],
    ]) {
      const on = straight(2, P, 13.4);
      const standing = park(place(on, 'car', [0], 1, 120, 0));
      const car = movingOut(on, 1, 0, 120 - VEHICLE_LENGTH.car - gap, v);
      const seen = watch(on, car, 8);
      expect(seen.snapped, `${gap} m short at ${v} m/s`).toBe(0);
      expect(seen.inside, `${gap} m short at ${v} m/s`).toBe(0);
      expect(car.s - car.length, `${gap} m short at ${v} m/s`).toBeGreaterThan(standing.s);
      expect(seen.hardest, `${gap} m short at ${v} m/s`).toBeGreaterThanOrEqual(-CONFIG.driving.follow.brake);
    }
  });

  it('with one moving in ahead of it at speed, on the same link, across a node, leaving its lane or past a fork, drops back without braking hard', () => {
    // A car at 24.45 m/s with one moving into its lane 13 m ahead at 21.85 m/s: the room a move
    // in no hurry leaves behind (`gapBehind` is 12.99 m). Plain IDM wants 46.2 m there and slams
    // on the brakes at 7 m/s²; with the ACC constant-acceleration heuristic (Kesting, Treiber and
    // Helbing 2010), it slows near the braking drivers like to and keeps clear without touching.
    const sameLink = straight(2, M, 29);
    const cutIn = movingOut(sameLink, 0, 1, 120, 21.85);
    cutIn.keenness = 21.85 / 29;
    const car = place(sameLink, 'car', [0], 1, 120 - VEHICLE_LENGTH.car - 13, 24.45);
    car.nextChange = 1e9;
    const seen = watch(sameLink, car, 8);
    expect(seen.snapped).toBe(0);
    expect(seen.inside).toBe(0);
    expect(seen.hardest).toBeGreaterThan(-3.5);
    expect(seen.slowest).toBeGreaterThan(19);

    // The same across a link boundary (`beyond`): the follower 5 m short of the node and the car
    // moving in 8 m past it (13 m gap). Without passing the leader's acceleration through `beyond`,
    // the follower brakes at 7 m/s² in the step before it crosses.
    const cut = fittedScene(
      [
        { pts: [[-300, 0], [0, 0]], lanes: 2, back: 0, cls: M },
        { pts: [[0, 0], [400, 0]], lanes: 2, back: 0, cls: M },
      ],
      29,
    );
    const over = midChange(cut, place(cut, 'car', [1], 1, 8 + VEHICLE_LENGTH.car, 21.85), 0, 0);
    over.keenness = 21.85 / 29;
    over.nextChange = 1e9;
    const behind = place(cut, 'car', [0, 1], 1, cut.net.links[cut.link(0)].len - 5, 24.45);
    behind.nextChange = 1e9;
    const across = watch(cut, behind, 8);
    expect(across.snapped).toBe(0);
    expect(across.inside).toBe(0);
    expect(across.hardest).toBeGreaterThan(-3.5);
    expect(across.slowest).toBeGreaterThan(19);

    // Two cars swapping lanes 13 m apart (`leaving`): one leaving lane 1 for lane 0 ahead of one
    // moving from lane 0 into lane 1. For the first second they are clear across, so the one behind
    // closes to 9.7 m before their paths cross; without `leaving.accel` it slams on at 7 m/s², with
    // it it eases at 3.7 m/s².
    const swap = straight(2, M, 29);
    const leaving = movingOut(swap, 1, 0, 120, 21.85);
    leaving.keenness = 21.85 / 29;
    const entering = movingOut(swap, 0, 1, 120 - VEHICLE_LENGTH.car - 13, 24.45);
    const swapped = watch(swap, entering, 8);
    expect(swapped.snapped).toBe(0);
    expect(swapped.inside).toBe(0);
    expect(swapped.hardest).toBeGreaterThan(-4);
    expect(swapped.slowest).toBeGreaterThan(19);

    // Just past a fork where two lanes spring from one (`parting`): a car 13 m behind one on the
    // twin lane at 21.85 m/s. Without `ahead.accel` in `parting`, it brakes at 7 m/s² until they part.
    const forked = made('option');
    const forkLead = place(forked, 'car', [2], 0, 20, 21.85);
    forkLead.keenness = 21.85 / forked.net.links[forked.link(2)].speed;
    forkLead.nextChange = 1e9;
    const forkFollow = place(forked, 'car', [1], 1, 20 - VEHICLE_LENGTH.car - 13, 24.45);
    forkFollow.nextChange = 1e9;
    const parted = watch(forked, forkFollow, 8);
    expect(parted.snapped).toBe(0);
    expect(parted.inside).toBe(0);
    expect(parted.hardest).toBeGreaterThan(-3.5);
    expect(parted.slowest).toBeGreaterThan(19);

    // If the car moving in is itself braking hard (for a standing vehicle 40 m ahead of it), the
    // follower sees its deceleration and brakes hard too rather than running into it.
    const urgent = straight(2, M, 29);
    park(place(urgent, 'car', [0], 1, 160 + VEHICLE_LENGTH.car, 0));
    const braking = movingOut(urgent, 0, 1, 120, 21.85);
    braking.keenness = 21.85 / 29;
    const follower = place(urgent, 'car', [0], 1, 120 - VEHICLE_LENGTH.car - 13, 24.45);
    follower.nextChange = 1e9;
    const hard = watch(urgent, follower, 10);
    expect(hard.inside).toBe(0);
    expect(hard.hardest).toBeLessThan(-5);
  });
});

describe('on to the next link', () => {
  it('two in a lane that both cross to the next link in one step keep their order there', () => {
    // A car 1 m short of the end of a link at 25 m/s and another 4 m behind it, both crossing in
    // the step. Gone on in the order they came onto the road, the one behind, there first, took
    // the start of the lane ahead, and the one in front was held at the end of its link, 11 m
    // back, at the other's speed.
    const on = fittedScene([{ pts: [[-300, 0], [0, 0]], lanes: 2, back: 0, cls: M }, { pts: [[0, 0], [300, 0]], lanes: 2, back: 0, cls: M }], 29);
    const end = on.net.links[on.link(0)].len;
    const behind = place(on, 'car', [0, 1], 0, end - 1 - VEHICLE_LENGTH.car - 4, 25);
    const front = place(on, 'car', [0, 1], 0, end - 1, 25);
    behind.nextChange = front.nextChange = 1e9;
    run(on, CONFIG.dt);
    expect([front.link, behind.link]).toEqual([on.link(1), on.link(1)]);
    expect(front.s - front.length).toBeGreaterThan(behind.s);
    expect(snapped(front)).toBe(0);
    expect(inside(on)).toBe(0);
  });
});

describe('one lane out of its turn at a fork', () => {
  /** A car in the middle lane of three, 30 m short of a fork, that wants the slip road the outer lane leads to; and perhaps one beside it there. */
  const atFork = (beside: boolean): { on: FittedScene; car: Vehicle; other: Vehicle | null } => {
    const on = made('fork');
    const car = place(on, 'car', [0, 2], 1, 570, 25);
    // It has left it too late to change lane: what it does at the fork itself is the question.
    car.nextChange = 1e9;
    const other = beside ? place(on, 'car', [0, 2], 2, 571, 25) : null;
    return { on, car, other };
  };

  it('cuts across with the lane beside clear', () => {
    const { on, car } = atFork(false);
    run(on, 4);
    expect(wayOf(on, car)).toBe(2);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });

  it('goes where its own lane leads with someone in the way, and is drawn without a jump as it does', () => {
    const { on, car, other } = atFork(true);
    const pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
    let last: Pose | null = null;
    let apart = 0;
    let turned = 0;
    run(on, 6, () => {
      expect(inside(on)).toBe(0);
      if (last) {
        on.poser.pose(car, 0, pose);
        apart = Math.max(apart, Math.hypot(pose.x - last.x, pose.y - last.y));
        turned = Math.max(turned, Math.abs(turnBetween(last.heading, pose.heading)));
      }
      on.poser.pose(car, 1, pose);
      last = { ...pose };
    });
    expect(wayOf(on, car)).toBe(1);
    expect(wayOf(on, other!)).toBe(2);
    expect(on.traffic.stats.missedTurns).toBe(1);
    // Its lane's path was laid for the turn until it was not made: each step still begins where the last ended.
    expect(apart).toBeLessThan(0.001);
    expect(turned).toBeLessThan(0.01 * DEGREE);
  });

  it('is drawn without a jump where its path had come across before the node, as it does where roads join there too', () => {
    // Two lanes and a ramp into a node, two lanes and a slip road out of it. A car in the inner
    // lane that wants the slip road, with a faster one coming up 12 m behind it in the outer lane.
    const on = fittedScene(LONE.mergeFork.ways, LONE.mergeFork.speed);
    const car = place(on, 'car', [0, 3], 0, 570, 25);
    car.nextChange = 1e9;
    place(on, 'car', [0, 2], 1, 558, 29).nextChange = 1e9;
    const pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
    let last: Pose | null = null;
    let first: number | null = null;
    let across = 0;
    let apart = 0;
    let turned = 0;
    run(on, 6, () => {
      expect(inside(on)).toBe(0);
      if (last) {
        on.poser.pose(car, 0, pose);
        apart = Math.max(apart, Math.hypot(pose.x - last.x, pose.y - last.y));
        turned = Math.max(turned, Math.abs(turnBetween(last.heading, pose.heading)));
      }
      on.poser.pose(car, 1, pose);
      first ??= pose.y;
      if (wayOf(on, car) === 0) across = Math.abs(pose.y - first);
      last = { ...pose };
    });
    expect(wayOf(on, car)).toBe(2);
    expect(on.traffic.stats.missedTurns).toBe(1);
    // Where roads join at a node a lane's path comes across before it: by the node, the path
    // for the turn had the car most of a lane over from the lane it is left in.
    expect(across).toBeGreaterThan(2.5);
    expect(apart).toBeLessThan(0.001);
    expect(turned).toBeLessThan(0.01 * DEGREE);
  });

  it('with its turn missed for good, knows at once which way it is going instead', () => {
    // The road it is left on is cut into two pieces 300 m on, and the slip road it wanted cannot be reached from either.
    const on = fittedScene(LONE.cutFork.ways, LONE.cutFork.speed);
    const car = place(on, 'car', [0, 2], 1, 570, 25);
    car.nextChange = 1e9;
    place(on, 'car', [0, 2], 2, 571, 25);
    run(on, 4);
    expect(wayOf(on, car)).toBe(1);
    // Off the map by the road it is on, from now: not found out at the end of this piece of it.
    expect(car.route.slice(car.routeAt).map((id) => on.net.links[id].edge)).toEqual([3]);
    run(on, 30, undefined, 4);
    expect(car.gone).toBe(true);
    // And it missed the one turn, once.
    expect(on.traffic.stats.missedTurns).toBe(1);
  });
});

describe('a short piece of road before a fork', () => {
  it('is reached in the lane for the turn: a driver sorts itself out before it, not on it', () => {
    // 40 m of three lanes before they part. A car in the inner lane 410 m short of the fork that wants the slip road.
    const on = fittedScene(LONE.shortFork.ways, LONE.shortFork.speed);
    const car = place(on, 'car', [0, 1, 3], 0, 150, 27);
    let entered = -1;
    run(on, 30, () => {
      expect(inside(on)).toBe(0);
      if (!car.gone && entered < 0 && wayOf(on, car) === 1) entered = car.lane;
    });
    expect(entered).toBe(2);
    expect(car.gone || wayOf(on, car) === 3).toBe(true);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });
});

describe('two side by side, one of which has to be in the other lane', () => {
  /**
   * 400 m short of a fork at 27 m/s: a car in the middle lane that wants the slip road, and one in
   * the outer lane that leads there, `lead` metres ahead of it and going `otherSpeed`. With a
   * `carSpeed`, the car is doing that and wants to go no faster.
   */
  const pair = (lead: number, otherSpeed = 27, carSpeed?: number): { on: FittedScene; car: Vehicle; other: Vehicle; watch: () => { carLeast: number; otherLeast: number; easedBy: number; changedAt: number } } => {
    const on = made('fork');
    const other = place(on, 'car', [0, 2], 2, 200 + lead, otherSpeed);
    other.keenness = otherSpeed / 29;
    const car = place(on, 'car', [0, 2], 1, 200, carSpeed ?? 27);
    if (carSpeed !== undefined) car.keenness = carSpeed / 29;
    const watch = (): { carLeast: number; otherLeast: number; easedBy: number; changedAt: number } => {
      const seen = { carLeast: Infinity, otherLeast: Infinity, easedBy: 0, changedAt: -1 };
      run(on, 25, (time) => {
        expect(inside(on)).toBe(0);
        if (!car.gone && wayOf(on, car) === 0) {
          seen.carLeast = Math.min(seen.carLeast, car.v);
          if (car.lane === 2 && seen.changedAt < 0) seen.changedAt = time;
          // How hard it braked while still beside the other, before it moved across.
          if (seen.changedAt < 0) seen.easedBy = Math.min(seen.easedBy, car.accel);
        }
        if (!other.gone && wayOf(on, other) === 0) seen.otherLeast = Math.min(seen.otherLeast, other.v);
      });
      return seen;
    };
    return { on, car, other, watch };
  };

  it('has the one whose front is behind ease back, gently, and drop in behind', () => {
    const { on, car, watch } = pair(2);
    const seen = watch();
    // No harder than 1.5 m/s², and the one ahead never slows for it.
    expect(seen.easedBy).toBeLessThan(-0.5);
    expect(seen.easedBy).toBeGreaterThanOrEqual(-CONFIG.driving.tuck.ease - 1e-9);
    expect(seen.otherLeast).toBeGreaterThan(26.99);
    expect(seen.changedAt).toBeGreaterThan(0);
    expect(seen.changedAt).toBeLessThan(8);
    expect(car.gone || wayOf(on, car) === 2).toBe(true);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });

  it('has the one in the lane wanted ease back for one whose front is ahead of its own, or level', () => {
    for (const lead of [-2, 0]) {
      const { on, car, watch } = pair(lead);
      const seen = watch();
      // The one that has to move never slows: the other lets it in.
      expect(seen.carLeast, `${lead} m`).toBeGreaterThan(27);
      expect(seen.easedBy).toBe(0);
      expect(seen.otherLeast).toBeLessThan(26);
      expect(seen.changedAt).toBeGreaterThan(0);
      expect(seen.changedAt).toBeLessThan(8);
      expect(car.gone || wayOf(on, car) === 2).toBe(true);
      expect(on.traffic.stats.missedTurns).toBe(0);
    }
  });

  it('does not have a driver ease back for someone much slower: it goes on past', () => {
    const { on, car, watch } = pair(2, 20);
    const seen = watch();
    expect(seen.carLeast).toBeGreaterThan(27);
    expect(seen.easedBy).toBe(0);
    expect(car.gone || wayOf(on, car) === 2).toBe(true);
  });

  it('does not have a driver go on easing back for one it has since drawn ahead of', () => {
    // The one that has to move is 3 m ahead and 3 m/s slower: the other eases back for it, is ahead of it within
    // two seconds all the same, and from then on it is the slower one that drops in behind.
    const { on, car, watch } = pair(-3, 27, 24);
    const seen = watch();
    expect(seen.otherLeast).toBeLessThan(26.5);
    expect(seen.otherLeast).toBeGreaterThan(25);
    expect(seen.carLeast).toBeGreaterThan(19);
    expect(seen.changedAt).toBeGreaterThan(0);
    expect(seen.changedAt).toBeLessThan(8);
    expect(car.gone || wayOf(on, car) === 2).toBe(true);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });
});

describe('past a fork, in a lane that another road springs from too', () => {
  /** Someone standing on the slip road's inner lane `at` metres past the fork, and a car carrying on along the road in the lane that one sprang from. */
  const behindOne = (at: number): { on: FittedScene; car: Vehicle; least: number; hardest: number } => {
    const on = made('option');
    park(place(on, 'car', [2], 0, at, 0));
    const car = place(on, 'car', [0, 1], 1, 400, 27);
    const seen = { on, car, least: Infinity, hardest: 0 };
    run(on, 30, () => {
      expect(inside(on)).toBe(0);
      if (car.gone) return;
      seen.least = Math.min(seen.least, car.v);
      seen.hardest = Math.min(seen.hardest, car.accel);
    });
    return seen;
  };

  it('a driver slows for whoever is ahead in the other road\'s lane, and moves over to pass', () => {
    for (const at of [40, 100]) {
      const { on, car, least, hardest } = behindOne(at);
      // Seen from far enough off to brake as for anyone else, and passed in the lane beside.
      expect(least, `${at} m`).toBeLessThan(21);
      expect(hardest).toBeGreaterThan(-3);
      expect(car.gone || (wayOf(on, car) === 1 && car.lane === 0 && car.s > at + 100)).toBe(true);
    }
  });

  it('takes no notice of them once the two lanes are clear of each other', () => {
    const { least } = behindOne(125);
    expect(least).toBeGreaterThan(27);
  });

  it('a driver who cannot move over stops behind them, by braking as for anyone else', () => {
    const on = made('option');
    const stood = park(place(on, 'car', [2], 0, 60, 0));
    park(place(on, 'car', [1], 0, 58, 0));
    const car = place(on, 'car', [0, 1], 1, 400, 27);
    let held = 0;
    let hardest = 0;
    run(on, 40, () => {
      expect(inside(on)).toBe(0);
      // How much slower it was left at a step than its own braking left it: held back by nothing else.
      held = Math.max(held, Math.max(0, car.pv + car.accel * CONFIG.dt) - car.v);
      hardest = Math.min(hardest, car.accel);
    });
    expect(held).toBeLessThan(1e-9);
    expect(hardest).toBeGreaterThan(-3);
    expect(car.v).toBeLessThan(0.01);
    expect([wayOf(on, car), car.lane]).toEqual([1, 1]);
    const gap = stood.s - stood.length - car.s;
    expect(gap).toBeGreaterThan(2);
    expect(gap).toBeLessThan(3);
  });

  it('a driver too near to stop is held behind them all the same, not driven through', () => {
    // 10 m behind the one standing, at 25 m/s: nothing a driver can do stops it in that.
    const on = made('option');
    const stood = park(place(on, 'car', [2], 0, 40, 0));
    const car = place(on, 'car', [1], 1, 25, 25);
    car.nextChange = 1e9;
    run(on, 6);
    expect(wayOf(on, car)).toBe(1);
    expect(car.s).toBeLessThanOrEqual(stood.s - stood.length);
    expect(car.v).toBe(0);
  });

  it('a driver short of a short piece of road before the fork sees one standing past it, and stops behind them by braking', () => {
    // An 18 m piece of road before the fork; someone standing 1 m past it on the slip road's inner
    // lane, which lies over the road's outer one; and a car at 20 m/s 100 m short of the piece,
    // carrying on along the road in the lane that leads both ways. Looked for in a lane of another
    // road only past the end of a driver's own link, the one standing was seen only from the
    // piece, too near to stop for: the car braked its hardest from 25 m/s, came over the fork into
    // them and was stopped dead there from 18 m/s within a step.
    const on = fittedScene([{ pts: [[-600, 0], [-18, 0]], lanes: 3, back: 0, cls: M }, { pts: [[-18, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [600, 0]], lanes: 2, back: 0, cls: M }, { pts: slipOut(0, 1), lanes: 2, back: 0, cls: 'motorway_link', speed: 22 }], 29);
    const stood = park(place(on, 'car', [3], 0, 1 + VEHICLE_LENGTH.car, 0));
    const car = place(on, 'car', [0, 1, 2], 1, on.net.links[on.link(0)].len - 100, 20);
    car.nextChange = 1e9;
    let lost = 0;
    let hardest = 0;
    run(on, 25, () => {
      expect(inside(on)).toBe(0);
      lost = Math.max(lost, snapped(car));
      hardest = Math.min(hardest, car.accel);
    });
    expect(lost).toBeLessThan(1e-9);
    expect(hardest).toBeGreaterThan(-CONFIG.driving.follow.hardest);
    expect(car.v).toBeLessThan(0.01);
    expect(wayOf(on, car)).toBe(1);
    const gap = on.net.links[on.link(1)].len - car.s + stood.s - stood.length;
    expect(gap).toBeGreaterThan(2);
    expect(gap).toBeLessThan(3);
  });

  it('a driver close behind one on the other road goes as far as its speed takes it, not kept short of where that one was', () => {
    // A car on the road 2 m behind one on the slip road just past the fork, in the lanes that lie
    // over each other, both at 20 m/s, as a keen move over can leave it. Moved a road at a time,
    // the road before the slip road, it was kept short of where the other had been a step before,
    // and went 1.6 m of the 8 its speed took it.
    const on = made('option');
    const ahead = place(on, 'car', [2], 0, 40, 20);
    const car = place(on, 'car', [1], 1, 40 - VEHICLE_LENGTH.car - 2, 20);
    ahead.nextChange = car.nextChange = 1e9;
    run(on, CONFIG.dt);
    expect(heldBack(car)).toBe(false);
    expect(car.s - car.ps).toBeGreaterThan(5);
    expect(inside(on)).toBe(0);
  });

  it('a driver behind a lorry does not pull out to pass into the lane they stand over', () => {
    // A lorry at 8 m/s on the road's inner lane 50 m past the fork and a car behind it wanting to go faster. With
    // someone standing 50 m along the slip road's inner lane, over the road's outer lane, and with nobody.
    const passing = (standing: boolean): { at: number; least: number } => {
      const on = made('option');
      if (standing) park(place(on, 'car', [2], 0, 50, 0));
      const lorry = place(on, 'truck', [1], 0, 50, 8);
      lorry.keenness = 8 / 29;
      const car = place(on, 'car', [1], 0, 20, 10);
      const seen = { at: -1, least: Infinity };
      run(on, 20, () => {
        expect(inside(on)).toBe(0);
        if (car.gone) return;
        seen.least = Math.min(seen.least, car.v);
        if (seen.at < 0 && car.lane === 1) seen.at = car.s;
      });
      return seen;
    };
    // Out at once with the lane clear; with someone standing over it, not until it is past them, and never slowed for them.
    expect(passing(false).at).toBeGreaterThan(0);
    expect(passing(false).at).toBeLessThan(30);
    const waited = passing(true);
    expect(waited.at).toBeGreaterThan(50);
    expect(waited.least).toBeGreaterThan(8);
  });
});

describe('the kerb', () => {
  const stretch = (ways: readonly Way[], way: number): CurbStretch | null => {
    const on = fittedScene(ways, 13);
    return curbStretch(on.net, on.net.links[on.link(way)]);
  };
  const road = (pts: number[][], lanes = 2): Way => ({ pts, lanes, back: 0, cls: P });

  it('is all of a road that keeps its kerb lane to itself, but for its ends', () => {
    // Its start is kept clear, as a real curb's is past a junction: the longest vehicle, 13.5 m, the
    // gap kept standing, 2.2 m, and a metre, so that whoever comes on in the kerb lane behind the
    // first one pulled up stands wholly on the road and may steer out round them. (Until the curbs'
    // ends were kept clear this curb began at the road's start: from 14 m, `lo` 0.) Its end is not
    // kept clear: nothing comes after it, so its kerb lane is no driver's way on.
    expect(CLEAR_START).toBeCloseTo(13.5 + 2.2 + 1, 9);
    expect(stretch([road([[0, 0], [300, 0]])], 0)).toEqual({ from: CLEAR_START + 14, to: 290, lo: CLEAR_START, hi: 300 });
    // And none of one too short to pull up on.
    expect(stretch([road([[0, 0], [40, 0]])], 0)).toBeNull();
  });

  it('stops short of where another road runs into the kerb lane', () => {
    const on = fittedScene([road([[-300, 0], [0, 0]]), road(slipIn(1).map(([x, y]) => [x / 2, y / 2]), 1), road([[0, 0], [300, 0]])], 13);
    const link = on.net.links[on.link(0)];
    const [, until] = on.net.ownStretch(link, 1);
    expect(until).toBeLessThan(link.len - 50);
    // Its start kept clear as every curb's is (until the ends were kept clear: from 14 m, `lo` 0).
    expect(curbStretch(on.net, link)).toEqual({ from: CLEAR_START + 14, to: until - 3, lo: CLEAR_START, hi: until });
  });

  it('begins where the kerb lane is clear of a lane that parted from it, with room for the longest vehicle to stand', () => {
    const on = fittedScene([road([[-300, 0], [0, 0]]), road([[0, 0], [300, 0]]), road([[0, 0], [50, -2], [100, -7], [150, -15], [300, -45]])], 13);
    const link = on.net.links[on.link(1)];
    const [own] = on.net.ownStretch(link, 1);
    expect(own).toBeGreaterThan(50);
    // A vehicle pulls up only with the whole of it on the curb, and a bus is 12 m long.
    expect(curbStretch(on.net, link)).toEqual({ from: own + 14, to: 290, lo: own, hi: 300 });
  });

  /**
   * Roads of two lanes at 15.6 m/s, as Arrivals road 1191 is. `corridor`: way 1 (185 m) after way 0, and on from it
   * way 2 (203 m), at whose end the kerb lane alone turns off to the right (way 3) and both lanes go straight on (way
   * 4): drivers bound right keep to way 1's kerb lane from far back, so its kerb lane is their way on. `fork`: way 1
   * (200 m), at whose end the kerb lane alone bears right (way 2) and the other lane alone turns left (way 3), as at
   * the end of Terminal 3's Arrivals road 2839. `left`: way 1, at whose end both lanes go straight on (way 2) and the
   * other lane alone turns left (way 3). `straight`: way 1 and both lanes on (way 2).
   */
  const roadsOn = {
    corridor: () => fittedScene([road([[-500, 0], [0, 0]]), road([[0, 0], [185, 0]]), road([[185, 0], [388, 0]]), road([[388, 0], [418, -12], [470, -60], [520, -160]], 1), road([[388, 0], [800, 0]])], 15.6),
    fork: () => fittedScene([road([[-400, 0], [0, 0]]), road([[0, 0], [200, 0]]), road([[200, 0], [260, -5], [330, -20], [600, -40]], 1), road([[200, 0], [240, 8], [280, 30], [320, 200]], 1)], 15.6),
    left: () => fittedScene([road([[-400, 0], [0, 0]]), road([[0, 0], [200, 0]]), road([[200, 0], [600, 0]]), road([[200, 0], [240, 8], [280, 30], [320, 200]], 1)], 15.6),
    straight: () => fittedScene([road([[-400, 0], [0, 0]]), road([[0, 0], [200, 0]]), road([[200, 0], [600, 0]])], 15.6),
  };

  it('keeps clear the end of a road whose kerb lane is the way on: room for the longest vehicle to get by the last one pulled up there and back in', () => {
    // A truck, 13.5 m, with the gap kept standing either side of it, 2.2 m, short of where the last
    // change of lane before a road's end is made, 4 m: a driver going on in the kerb lane behind the
    // last one pulled up comes back in before the road's end, wherever that one stands.
    expect(CLEAR_END).toBeCloseTo(13.5 + 2 * 2.2 + 4, 9);
    for (const [name, wayOn] of [['corridor', true], ['fork', true], ['left', false], ['straight', false]] as const) {
      const on = roadsOn[name]();
      const link = on.net.links[on.link(1)];
      expect(kerbWayOn(on.net, link), name).toBe(wayOn);
      const hi = wayOn ? link.len - CLEAR_END : link.len;
      expect(curbStretch(on.net, link), name).toEqual({ from: CLEAR_START + 14, to: wayOn ? hi - 3 : link.len - 10, lo: CLEAR_START, hi });
    }
  });

  it('keeps clear the end of a road whose kerb lane is the only way to a place at the kerb of the next: room to get by the last one pulled up there and on to it', () => {
    // Way 1, a curb road of two lanes (200 m), runs into way 2, a curb road of three (200 m): its
    // other lane into the first, its kerb lane into the second and the new kerb lane that opens
    // beside it, and all three go on (way 3); at 15.6 m/s, way 2's curb from 30 m on. Going on,
    // either lane of way 1 will do; for a place at way 2's kerb, which a driver comes to in the lane
    // beside the kerb lane there (`lanesFor`), only way 1's kerb lane, and on way 2 it could not have
    // moved over by its curb. Counting only those going on, way 1's curb ran to its end, where a
    // shuttle loading as near that as it may stand left a driver for way 2's curb no room to get by
    // and back in: it stood behind the shuttle for all its stop (review 3's F34).
    const on = fittedScene([road([[-400, 0], [0, 0]]), road([[0, 0], [200, 0]]), road([[200, 0], [400, 0]], 3), road([[400, 0], [800, 0]], 3)], 15.6);
    const [a, b] = [1, 2].map((way) => on.net.links[on.link(way)]);
    const stops = (l: Link): boolean => l === a || l === b;
    expect(kerbWayOn(on.net, a)).toBe(false);
    expect(kerbWayOn(on.net, a, stops)).toBe(true);
    const at = curbStretch(on.net, a, [0, a.len], { stops })!;
    expect(at.hi).toBeCloseTo(a.len - CLEAR_END, 9);
    on.net.markCurb(a.id, at.lo);
    on.net.markCurb(b.id, 30);
    const shuttle = park(place(on, 'shuttle', [1, 2, 3], 1, at.hi, 0));
    shuttle.stopLink = a.id;
    shuttle.stopS = at.hi;
    shuttle.stoppedUntil = shuttle.stopFor = 156;
    const there = curbStretch(on.net, b, [0, b.len], { stops })!;
    const driver = on.traffic.spawn(new Rng(1), 'car', 0x3366aa, on.link(0), [1, 2, 3].map(on.link), 14)!;
    on.traffic.planStop(driver, b.id, there.from + 20, 30, [there.lo, there.hi]);
    run(on, 60, () => expect(inside(on)).toBe(0));
    expect(on.traffic.stats.stopsMade).toBe(1);
    expect(on.traffic.stats.longestStuck).toBeLessThan(5);
  });

  /**
   * A shuttle loading 156 s on way 1 of the corridor as near the start of its curb as it may stand
   * (its rear at `lo`), half way along it, or as near the end (its front at `hi`), and five cars
   * bound right coming on behind it, two seconds apart, with nobody else on the roads: the longest
   * any vehicle stands, how many take their turn, turns missed, and the seconds the cars spend in
   * the kerb lane along the curb. Nobody is drawn inside anybody. Way 1 is `signed` a curb as the
   * map's are (`AirportTraffic`), or not, when drivers know it from no sign and keep to the kerb
   * lane their turn needs further on, as they did before they knew the curbs.
   */
  const behindOne = (near: 'start' | 'middle' | 'end', signed = false): { longest: number; turned: number; missed: number; inKerb: number } => {
    const on = roadsOn.corridor();
    const at = curbStretch(on.net, on.net.links[on.link(1)])!;
    if (signed) on.net.markCurb(on.link(1), at.lo);
    const front = near === 'start' ? at.lo + VEHICLE_LENGTH.shuttle : near === 'end' ? at.hi : (at.lo + VEHICLE_LENGTH.shuttle + at.hi) / 2;
    const shuttle = park(place(on, 'shuttle', [1, 2, 4], 1, front, 0));
    shuttle.stopLink = on.link(1);
    shuttle.stopS = front;
    shuttle.stoppedUntil = shuttle.stopFor = 156;
    const rng = new Rng(11);
    const cars: Vehicle[] = [];
    const turned = new Set<number>();
    let inKerb = 0;
    run(on, 240, (time) => {
      expect(inside(on)).toBe(0);
      if (cars.length < 5 && time >= cars.length * 2) {
        const car = on.traffic.spawn(rng, 'car', 0x3366aa, on.link(0), [1, 2, 3].map(on.link), 14);
        if (car) cars.push(car);
      }
      for (const car of cars) {
        if (!car.gone && wayOf(on, car) === 3) turned.add(car.id);
        if (!car.gone && car.link === on.link(1) && car.lane === 1 && car.s > at.lo && car.s - car.length < at.hi) inKerb += CONFIG.dt;
      }
    });
    expect(cars).toHaveLength(5);
    return { longest: on.traffic.stats.longestStuck, turned: turned.size, missed: on.traffic.stats.missedTurns, inKerb };
  };

  it('is kept clear at its ends so that a driver going on gets round one pulled up as near either end as may be', () => {
    // Until the ends were kept clear, the cars stood behind the shuttle for all its stop: at the end,
    // with no room past it to come back in before the road's end (107 s; on the map 135 s on road
    // 1191 and 138 s on 2839); at the start, the first of them with its rear still on the road before,
    // where nobody may steer out (119.5 s).
    for (const near of ['start', 'end'] as const) {
      const seen = behindOne(near);
      expect(seen.longest, near).toBeLessThan(5);
      expect([seen.turned, seen.missed], near).toEqual([5, 0]);
    }
  });

  it('is passed in the lane beside its kerb lane by drivers going on, who move over for their turn on the road they need it on', () => {
    // Signed a curb, way 1 is driven past in the lane beside by the cars bound right, wherever the
    // shuttle loads, and they move over on way 2 for their turn (lane-choice.ts). Unsigned, they
    // keep to the kerb lane along it, where those loading stand, and go round the shuttle.
    for (const near of ['start', 'middle', 'end'] as const) {
      const seen = behindOne(near, true);
      expect(seen.inKerb, near).toBe(0);
      expect(seen.longest, near).toBeLessThan(5);
      expect([seen.turned, seen.missed], near).toEqual([5, 0]);
    }
    expect(behindOne('middle').inKerb).toBeGreaterThan(30);
  });

  it('beside a terminal is the curb’s stretch of the map’s line, each end where the link passes it, and turned for the link driven the other way', () => {
    const on = scene([{ ...road([[0, 0], [300, 0]]), back: 2 }], 13);
    const edge = on.roads.edges[0];
    const [ahead, back] = [edge.a, edge.b].map((from) => on.net.links.find((l) => l.edge === 0 && l.from === from)!);
    const curb: Curb = { floor: 'departures', building: 0, from: 100, to: 160, at: [130, 0] };
    expect(kerbAlong(ahead, edge, curb)).toEqual([100, 160]);
    expect(kerbAlong(back, edge, curb)).toEqual([140, 200]);
    // Where the lanes were moved and the line made 28 m longer, all of it in its second half: the
    // curb in its first half is where the map has it, not 14% further on.
    const bent = scene([{ ...road([[0, 0], [100, 0], [150, 40], [200, 0]]), back: 2 }], 13);
    const line = { ...bent.roads.edges[0], mapped: { pts: [0, 0, 0, 200, 0, 0], len: 200 } };
    const [on2, off2] = [line.a, line.b].map((from) => bent.net.links.find((l) => l.edge === 0 && l.from === from)!);
    expect(on2.len).toBeCloseTo(100 + 2 * Math.hypot(50, 40), 9);
    const early: Curb = { ...curb, from: 50, to: 100, at: [75, 0] };
    expect(kerbAlong(on2, line, early)).toEqual([50, 100]);
    const [b0, b1] = kerbAlong(off2, line, early);
    expect([b0, b1].map((s) => off2.len - s)).toEqual([100, 50].map((s) => expect.closeTo(s, 9)));
  });

  it('is pulled up at only with the whole of a vehicle on it, however near where it meant to the vehicle is held up', () => {
    // A car in the kerb lane held up at `s` behind one standing just ahead, meaning to pull up at
    // `meant` on a curb from 100 m to 200 m along its road; then the one ahead drives off.
    const heldUp = (s: number, meant: number): { held: boolean; stopped: number[] } => {
      const on = fittedScene([road([[0, 0], [500, 0]])], 13);
      const ahead = park(place(on, 'car', [0], 1, s + 0.5 + 4.6, 0));
      const car = place(on, 'car', [0], 1, s, 0);
      on.traffic.planStop(car, on.link(0), meant, 60, [100, 200]);
      const stopped: number[] = [];
      let time = run(on, 5, () => {
        if (car.stoppedUntil >= 0 && !stopped.length) stopped.push(car.s);
      });
      const held = stopped.length > 0;
      ahead.stoppedUntil = -1;
      on.traffic.release(ahead);
      time = run(on, 60, () => {
        if (car.stoppedUntil >= 0 && !stopped.length) stopped.push(car.s);
      }, time);
      expect(on.traffic.stats.stopsMade).toBe(stopped.length);
      return { held, stopped };
    };
    // Its front 5 m past the curb's end, 8 m past where it meant to: it does not pull up there, nor
    // anywhere further on.
    expect(heldUp(205, 197)).toEqual({ held: false, stopped: [] });
    // Its rear 2.6 m short of the curb's start, 8 m short of where it meant to: not there, but at its place once it can get there.
    const short = heldUp(102, 110);
    expect(short.held).toBe(false);
    expect(short.stopped).toHaveLength(1);
    expect(short.stopped[0] - VEHICLE_LENGTH.car).toBeGreaterThanOrEqual(100);
    expect(Math.abs(short.stopped[0] - 110)).toBeLessThan(3);
    // Wholly on the curb, 10 m short of where it meant to: there, behind the one ahead.
    expect(heldUp(150, 160)).toMatchObject({ held: true, stopped: [expect.closeTo(150, 0)] });
  });

  it('on the map is on every curb’s link, along more than three quarters of the curbs in all but for their ends kept clear, each stretch clear of every other road’s lanes and beside its terminal, and every place a driver means to pull up at is on one', () => {
    const layout = loadLayoutFromDisk();
    const roads = new RoadSim(layout.roads, layout.land.bounds, carParks(layout), new Rng(1).fork('roads'));
    const { net } = roads;
    // The roads the layout marks as curbs (curbs.ts), each along the stretch that runs beside its
    // terminal, with its ends kept clear and (`was`) without.
    const { edges } = layout.roads;
    const stops = curbRoads(edges);
    const kerbOf = (l: Link): readonly [number, number] => kerbAlong(l, edges[l.edge], edges[l.edge].curb!);
    const kerbs = net.links.filter(stops).map((l) => ({ link: l, at: curbStretch(net, l, kerbOf(l), { stops }), was: curbStretch(net, l, kerbOf(l), { clear: false }) }));
    const used = kerbs.filter((k) => k.at !== null);
    expect(used.length).toBeGreaterThanOrEqual(22);
    // None is lost whole: every curb is 45 m or more of a public road with two lanes one way (curbs.ts).
    expect(used.length).toBe(net.links.filter((l) => edges[l.edge].curb).length);
    // Many lose a part to a road that joins or leaves, or to where the longest vehicle stands short
    // of its place, but no more than a quarter of the kerb is lost in all: 2,613 m of 3,243 m. And
    // keeping their ends clear takes from each no more than its ends: its start to `CLEAR_START`,
    // and its end to `CLEAR_END` short of the road's end where its kerb lane is the way on (10 of
    // the 23): 345 m more in all, and no more than a third is lost: 2,268 m. (Checked in all alone,
    // at two thirds, the whole of the curbs could have lost another 100 m to anything; review 3's F39.)
    expect(used.filter((k) => k.was!.lo > 0 || k.was!.hi < k.link.len).length).toBeGreaterThanOrEqual(5);
    expect(used.filter((k) => kerbWayOn(net, k.link, stops)).length).toBeGreaterThanOrEqual(5);
    const kerb = kerbs.reduce((sum, k) => sum + kerbOf(k.link)[1] - kerbOf(k.link)[0], 0);
    expect(used.reduce((sum, k) => sum + k.was!.to - k.was!.from, 0)).toBeGreaterThan(0.75 * kerb);
    expect(used.reduce((sum, k) => sum + k.at!.to - k.at!.from, 0)).toBeGreaterThan((2 / 3) * kerb);
    for (const { link, at, was } of used) {
      const [own, until] = net.ownStretch(link, link.lanes - 1);
      const [from, to] = kerbOf(link);
      expect(was!.lo, `link ${link.id}`).toBeGreaterThanOrEqual(Math.max(own, from));
      expect(was!.hi, `link ${link.id}`).toBeLessThanOrEqual(Math.min(until, to));
      expect([at!.lo, at!.hi], `link ${link.id}`).toEqual([Math.max(was!.lo, CLEAR_START), Math.min(was!.hi, kerbWayOn(net, link, stops) ? link.len - CLEAR_END : Infinity)]);
      // Where a driver means to pull up, the longest vehicle is wholly on the curb.
      expect(at!.from, `link ${link.id}`).toBeGreaterThanOrEqual(at!.lo + VEHICLE_LENGTH.bus);
      expect(at!.to, `link ${link.id}`).toBeLessThanOrEqual(at!.hi);
    }
    expect(new Set([...roads.airport.departuresCurbs, ...roads.airport.arrivalsCurbs])).toEqual(new Set(used.map((k) => k.link)));
    // Each is signed a curb from where it begins, and no other road is: drivers going on choose their
    // lanes knowing them (lane-choice.ts). Where a curb may be is a matter of the roads' lanes alone:
    // found now, with every curb signed, each is where the airport found it before any was.
    expect(net.links.filter((l) => net.kerbFrom[l.id] < Infinity).map((l) => [l.id, net.kerbFrom[l.id]])).toEqual(used.map((k) => [k.link.id, k.at!.lo]));
    const found = [...roads.airport.curbLinks('departures'), ...roads.airport.curbLinks('arrivals')].map(({ link, from, to, lo, hi }) => [link.id, { from, to, lo, hi }] as const);
    expect(new Map(found)).toEqual(new Map(used.map((k) => [k.link.id, k.at])));
    // Every place a driver means to pull up at in the morning is on one of them, and the curb it is to stand on with it.
    let planned = 0;
    let time = 7.5 * 3600;
    const seen = new Set<number>();
    for (let step = 0; step < 600; step += 1) {
      time += CONFIG.dt;
      roads.step(CONFIG.dt, time, time);
      for (const v of roads.traffic.vehicles) {
        if (v.stopLink < 0 || seen.has(v.id)) continue;
        seen.add(v.id);
        planned += 1;
        const at = curbStretch(net, net.links[v.stopLink], kerbOf(net.links[v.stopLink]));
        expect(at, `link ${v.stopLink}`).not.toBeNull();
        expect(v.stopS).toBeGreaterThanOrEqual(at!.from);
        expect(v.stopS).toBeLessThanOrEqual(at!.to);
        expect([v.stopFrom, v.stopTo]).toEqual([at!.lo, at!.hi]);
      }
    }
    expect(planned).toBeGreaterThan(60);
  });

  /**
   * A kerb lane full of standing cars but for a space at 300 m, `space` metres from one's front
   * bumper to the next one's rear; and a car in the lane beside with that space as its place.
   */
  const pullIn = (space: number, crawl: boolean): { made: number; missed: number; passing: number; last: number } => {
    const on = fittedScene([road([[0, 0], [500, 0]])], 13);
    for (let s = 300 - space / 2; s >= 150; s -= 6) park(place(on, 'car', [0], 1, s, 0));
    for (let s = 300 + space / 2 + 4.6; s <= 420; s += 6) park(place(on, 'car', [0], 1, s, 0));
    const car = place(on, 'car', [0], 0, 140, 13);
    on.traffic.planStop(car, on.link(0), 300 + space / 2 - 1.2, 60);
    const pull = CONFIG.driving.pullIn as { speed: number };
    const usual = pull.speed;
    if (!crawl) pull.speed = 99;
    const seen = { made: 0, missed: 0, passing: -1, last: 13 };
    try {
      run(on, 60, () => {
        expect(inside(on)).toBe(0);
        if (seen.passing < 0 && car.s >= 275) seen.passing = car.v;
        if (car.s < 220) seen.last = car.v;
      });
    } finally {
      pull.speed = usual;
    }
    seen.made = on.traffic.stats.stopsMade;
    seen.missed = on.traffic.stats.stopsMissed;
    return seen;
  };

  it('is reached from the lane beside by slowing to look for a space', () => {
    for (const space of [14, 18, 24]) {
      const seen = pullIn(space, true);
      // At its own speed until 70 m short of its place; then down to 6 m/s, and into the space.
      expect(seen.last, `${space} m`).toBeGreaterThan(12.9);
      expect(seen.passing).toBeLessThan(6.5);
      expect([seen.made, seen.missed]).toEqual([1, 0]);
    }
  });

  it('would be driven past at speed: a space that size has no room to brake into from 13 m/s', () => {
    for (const space of [14, 18, 24]) {
      const seen = pullIn(space, false);
      expect(seen.passing, `${space} m`).toBeGreaterThan(12.9);
      expect([seen.made, seen.missed]).toEqual([0, 1]);
    }
  });

  /**
   * A kerb road (way 0) and another road (way 1) that run together into the road beyond (way 2):
   * of a lane each into one lane, or the kerb road of two lanes and the other running into its
   * lane beside the kerb lane.
   */
  const kerbAndRoad = (lanes = 1): FittedScene => fittedScene([road([[-300, 0], [0, 0]], lanes), road(slipIn(lanes === 1 ? 1 : -1).map(([x, y]) => [x / 2, y / 2]), 1), road([[0, 0], [300, 0]], lanes)], 13);
  /** How far along a way of the scene is the place `short` metres short of its end. */
  const shortOf = (on: FittedScene, way: number, short: number): number => on.net.links[on.link(way)].len - short;
  /**
   * A car on the other road from `short` metres short of where the roads run together: how slow
   * it gets, how hard it brakes, and when it is on the road beyond. Nobody is drawn inside anybody.
   */
  const otherRoad = (on: FittedScene, short: number): { slowest: number; hardest: number; through: number } => {
    const car = place(on, 'car', [1, 2], 0, shortOf(on, 1, short), 13);
    const seen = { slowest: 13, hardest: 0, through: -1 };
    run(on, 60, (time) => {
      expect(inside(on)).toBe(0);
      if (car.gone) return;
      seen.slowest = Math.min(seen.slowest, car.v);
      seen.hardest = Math.min(seen.hardest, car.accel);
      if (seen.through < 0 && wayOf(on, car) === 2) seen.through = time;
    });
    return seen;
  };

  it('is waited for in the kerb lane without holding up a road that runs into the lane ahead', () => {
    // Someone standing at the kerb 65 m short of where the roads run together, and behind them
    // one whose place is 30 m beyond, or one done at the kerb going on: by where it is, the next
    // in the file for the lane ahead, and it is going nowhere until the one in front does.
    const beside = (behind: 'nobody' | 'waiting' | 'going on'): { slowest: number; hardest: number; through: number } => {
      const on = kerbAndRoad();
      const standing = park(place(on, 'car', [0, 2], 0, shortOf(on, 0, 65), 0));
      const held = behind === 'nobody' ? null : place(on, 'car', [0, 2], 0, standing.s - standing.length - 2.2, 0);
      if (held && behind === 'waiting') on.traffic.planStop(held, on.link(0), shortOf(on, 0, 35), 60);
      return otherRoad(on, 260);
    };
    const [waited, held, alone] = [beside('waiting'), beside('going on'), beside('nobody')];
    // The other road's car drives by as if nobody were there: on the map a road stood six minutes
    // behind one waiting so, and with one going on waited for, the car stood for good (review 4's F58).
    expect(alone.slowest).toBeGreaterThan(12.9);
    expect(alone.through).toBeGreaterThan(0);
    expect(waited).toEqual(alone);
    expect(held).toEqual(alone);
  });

  it('is driven on by beside one done behind someone standing at the kerb where the lanes run into one, who then pulls out behind', () => {
    // A kerb road of two lanes into a road of one: someone standing at the kerb 70 m short of
    // the end, and behind them one done at the kerb going on, in the file for the lane ahead; in
    // the lane beside, a car come to stand at the start of the file, its front 3.8 m behind the
    // held one's, as on the map. Waited for while held, the held one had no room to pull out, and
    // both stood for as long as the one at the kerb did (review 4's F58: 106 s on Departures road 1187).
    const on = fittedScene([road([[-300, 0], [0, 0]]), road([[0, 0], [300, 0]], 1)], 11.2);
    const standing = park(place(on, 'car', [0, 1], 1, shortOf(on, 0, 70), 0));
    const held = place(on, 'car', [0, 1], 1, standing.s - standing.length - 2.2, 0);
    const car = place(on, 'car', [0, 1], 0, held.s - 3.8, 0);
    const on1 = { car: -1, held: -1 };
    run(on, 30, (time) => {
      expect(inside(on)).toBe(0);
      if (on1.car < 0 && wayOf(on, car) === 1) on1.car = time;
      if (on1.held < 0 && wayOf(on, held) === 1) on1.held = time;
    });
    expect(on1.car).toBeGreaterThan(0);
    expect(on1.held).toBeGreaterThan(on1.car);
  });

  it('is pulled up at as it would be if no lanes ran together beyond it', () => {
    // A car 200 m short of the end with its place 35 m short, and on the other road one a
    // little nearer the end, which will be by first: nothing the kerb's car has to fit in with.
    const pulledUp = (other: boolean): number => {
      const on = kerbAndRoad();
      const car = place(on, 'car', [0, 2], 0, shortOf(on, 0, 200), 13);
      on.traffic.planStop(car, on.link(0), shortOf(on, 0, 35), 60);
      if (other) place(on, 'car', [1, 2], 0, shortOf(on, 1, 190), 13);
      let at = -1;
      run(on, 40, (time) => {
        expect(inside(on)).toBe(0);
        if (at < 0 && car.stoppedUntil >= 0) at = time;
      });
      return at;
    };
    expect(pulledUp(false)).toBeGreaterThan(0);
    expect(pulledUp(true)).toBe(pulledUp(false));
  });

  it('once driven by leaves its driver in the file like anyone', () => {
    // At 6 m/s in the kerb lane 60 m short of the end, its place 20 m behind it or none at all; and the other road's car 100 m short at 13 m/s.
    const behind = (planned: boolean): { slowest: number; hardest: number; through: number } => {
      const on = kerbAndRoad();
      const car = place(on, 'car', [0, 2], 0, shortOf(on, 0, 60), 6);
      car.keenness = 6 / 13;
      if (planned) on.traffic.planStop(car, on.link(0), shortOf(on, 0, 80), 60);
      return otherRoad(on, 100);
    };
    const [by, none] = [behind(true), behind(false)];
    expect(none.slowest).toBeLessThan(8);
    expect(by).toEqual(none);
  });

  it('looked for from the lane beside leaves its driver in the file: it may find no space and drive on', () => {
    const on = kerbAndRoad(2);
    expect(on.net.links[on.link(2)].runIn).toEqual([2, 1]);
    // The kerb full for its last 80 m, and a car in the lane beside it 50 m short of the end, looking for its place among them.
    for (let short = 80; short >= 10; short -= 6) park(place(on, 'car', [0, 2], 1, shortOf(on, 0, short), 0));
    const car = place(on, 'car', [0, 2], 0, shortOf(on, 0, 50), 6);
    on.traffic.planStop(car, on.link(0), shortOf(on, 0, 30), 60);
    // The other road's car falls in behind it, braking as for anyone in the file.
    const seen = otherRoad(on, 75);
    expect(seen.slowest).toBeLessThan(8);
    expect(seen.hardest).toBeGreaterThan(-CONFIG.driving.merge.brake - 0.01);
    expect(on.traffic.stats.stopsMade).toBe(0);
  });

  /**
   * A curb 115 m long on a road of two lanes one way, 300 m on from where its cars come on, and
   * `perHour` cars for it, each with a place along it at random and a stop of `dwell` seconds:
   * over twenty minutes after the first five, the stops made and given up an hour, how many stand
   * at the curb at once on average, the most standing on its road at once waiting to pull up, and
   * whether anyone is ever drawn inside anyone.
   */
  const curbAt = (perHour: number, dwell: number): { made: number; givenUp: number; atCurb: number; waiting: number; inside: number } => {
    const on = fittedScene([road([[-300, 0], [0, 0]]), road([[0, 0], [400, 0]])], 13);
    const [from, link] = [on.link(0), on.link(1)];
    const curb = [100, 215] as const;
    const rng = new Rng(5);
    const { stats } = on.traffic;
    const seen = { made: 0, givenUp: 0, atCurb: 0, waiting: 0, inside: 0 };
    let owed = 0;
    let steps = 0;
    run(on, 25 * 60, (time) => {
      seen.inside += inside(on);
      if (time === 300) [seen.made, seen.givenUp] = [-stats.stopsMade, -stats.stopsMissed];
      if (time > 300) {
        steps += 1;
        let waiting = 0;
        for (const v of on.traffic.vehicles) {
          if (v.stoppedUntil >= 0) seen.atCurb += 1;
          else if (v.link === link && v.stopLink === link && v.v < 0.4) waiting += 1;
        }
        seen.waiting = Math.max(seen.waiting, waiting);
      }
      owed += (perHour * CONFIG.dt) / 3600;
      if (owed < 1) return;
      const car = on.traffic.spawn(rng, 'car', 0x336699, from, [link], 12);
      if (!car) return;
      owed -= 1;
      on.traffic.planStop(car, link, curb[0] + car.length + rng.next() * (curb[1] - curb[0] - car.length), dwell, curb);
    });
    seen.made = (seen.made + stats.stopsMade) * 3;
    seen.givenUp = (seen.givenUp + stats.stopsMissed) * 3;
    seen.atCurb /= steps;
    return seen;
  };

  it('turns over about as a real one of its length does: those looking for a space keep to the lane beside, out of the way of those pulling out', () => {
    // A curb lane where nobody may stand two deep takes as many at once as it is long over the
    // length each needs (ACRP Research Report 266), about 7.6 m (25 ft) a car, the slot the FAA's
    // guide to planning terminals gives a private car (AC 150/5360-13); each in turn for its stop.
    // That is 15 on 115 m, so 900 stops an hour of 60 s at the most, and 450 of 120 s. Two thirds of that is
    // asked of it, at either length of stop. More than half of it is in use on average, four in
    // five of the cars stop, and the rest find no space near their place and drive on, with never
    // more than a few standing on the road to pull up: where those looking for a space queued in
    // the kerb lane behind whoever stood there, it made 282 of 600 an hour, with 4.6 at the curb
    // on average and up to 31 standing waiting.
    for (const [perHour, dwell] of [[600, 60], [300, 120]]) {
      const seen = curbAt(perHour, dwell);
      expect(seen.atCurb, `${dwell} s`).toBeGreaterThan(115 / 7.6 / 2);
      expect(seen.made, `${dwell} s`).toBeGreaterThanOrEqual(0.8 * perHour);
      expect(seen.givenUp, `${dwell} s`).toBeLessThanOrEqual(0.2 * perHour);
      expect(seen.waiting, `${dwell} s`).toBeLessThanOrEqual(5);
      expect(seen.inside).toBe(0);
    }
  });

  it('is looked along from the road before where the place is near the curb’s start', () => {
    // The kerb lane full for its first 120 m but for a space of 14 m whose far end is 22 m along,
    // and a car on the road before, 150 m short of it at 13 m/s, whose place is in that space. It
    // slows from 70 m short of its place, on the road before, as it would on the curb's own road,
    // and is slow enough to see the space and stop for it: one that came onto the curb's road at
    // 13 m/s and only then slowed would be past it before it could.
    const on = fittedScene([road([[-300, 0], [0, 0]]), road([[0, 0], [400, 0]])], 13);
    park(place(on, 'car', [1], 1, 8, 0));
    for (let s = 22 + VEHICLE_LENGTH.car; s <= 120; s += 6) park(place(on, 'car', [1], 1, s, 0));
    const car = place(on, 'car', [0, 1], 0, on.net.links[on.link(0)].len - 150, 13);
    on.traffic.planStop(car, on.link(1), 18, 60);
    let onCurbRoad = -1;
    const stood: number[] = [];
    run(on, 40, () => {
      expect(inside(on)).toBe(0);
      if (onCurbRoad < 0 && wayOf(on, car) === 1) onCurbRoad = car.v;
      if (car.stoppedUntil >= 0 && !stood.length) stood.push(car.s);
    });
    expect(onCurbRoad).toBeLessThan(6.5);
    expect([on.traffic.stats.stopsMade, on.traffic.stats.stopsMissed]).toEqual([1, 0]);
    expect(stood[0] - VEHICLE_LENGTH.car).toBeGreaterThan(8);
    expect(stood[0]).toBeLessThan(22);
  });

  /**
   * A kerb road (way 0) 400 m long whose kerb lane leads off to the right at its end (way 2), and its
   * other lane straight on (way 1), all at `speed`; with `before`, a road of two lanes 400 m long
   * into its start (way 3).
   */
  const turnOff = (speed = 13, before = false): FittedScene => fittedScene([road([[0, 0], [400, 0]]), road([[400, 0], [800, 0]], 1), road(slipOut(400, 1).map(([x, y]) => [400 + (x - 400) / 2, y / 2]), 1), ...(before ? [road([[-400, 0], [0, 0]])] : [])], speed);

  it('is gone by in the lane beside by a driver whose way keeps it in the kerb lane, not waited behind', () => {
    // A car pulled up at the kerb 200 m along for two minutes, and one in the kerb lane 100 m behind it, bound right.
    const on = turnOff();
    expect(on.net.links[on.link(0)].next.map((c) => [on.net.links[c.link].edge, c.lo, c.hi])).toEqual([[1, 0, 0], [2, 1, 1]]);
    const standing = place(on, 'car', [0, 1], 1, 199, 0);
    on.traffic.planStop(standing, on.link(0), 200, 120);
    const car = place(on, 'car', [0, 2], 1, 100, 13);
    let off = -1;
    let slowest = 13;
    run(on, 60, (time) => {
      expect(inside(on)).toBe(0);
      if (off >= 0) return;
      slowest = Math.min(slowest, car.v);
      if (wayOf(on, car) === 2) off = time;
    });
    // By in about the time the road takes at its speed (23 s), never held up to less than 8 m/s,
    // and off by its turn while the other still stands there: waited behind, it was off at 142.5 s.
    expect(off).toBeGreaterThan(0);
    expect(off).toBeLessThan(27);
    expect(slowest).toBeGreaterThan(8);
    expect(standing.stoppedUntil).toBeGreaterThan(off);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });

  it('is waited behind by a driver whose way keeps it in the kerb lane where there is no room past it to come back in before the turn', () => {
    // As above, but the car pulled up at the very end of the kerb lane, 395 m along, for a minute:
    // gone round in the lane beside, the driver behind would have nowhere to come back in before
    // its turn, and would stand at the end of the lane beside or miss the turn. It waits, and turns
    // once the other has gone.
    const on = turnOff();
    const standing = place(on, 'car', [0, 1], 1, 394, 0);
    on.traffic.planStop(standing, on.link(0), 395, 60);
    const car = place(on, 'car', [0, 2], 1, 300, 13);
    let off = -1;
    let left = -1;
    let lanes = 0;
    run(on, 120, (time) => {
      expect(inside(on)).toBe(0);
      if (left < 0 && standing.stoppedUntil < 0 && on.traffic.stats.stopsMade === 1) left = time;
      if (off >= 0) return;
      if (wayOf(on, car) === 2) off = time;
      else if (car.lane !== 1) lanes += 1;
    });
    expect(on.traffic.stats.stopsMade).toBe(1);
    expect(lanes, 'steps out of the kerb lane before the turn').toBe(0);
    expect(off).toBeGreaterThan(left);
    expect(left).toBeGreaterThan(0);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });

  it('is waited behind by a driver whose way keeps it in the kerb lane where the only room past it is between others standing there', () => {
    // As above, but beyond the one pulled up the kerb lane is full from 15 m on to 10 m short of its
    // end: of others pulled up at the kerb for a minute, or of a queue for the turn. Gone round, at
    // speed or from a stand behind it, the driver would be past the space, or too fast to stop in
    // it, by when it may change lane again, and would stand at the end of the lane beside, where
    // everyone leaving the kerb goes, or miss its turn. It waits, and turns once those have gone.
    for (const queue of [false, true]) {
      const on = turnOff();
      on.traffic.planStop(place(on, 'car', [0, 1], 1, 200, 0), on.link(0), 200, 60);
      for (let s = 390; s - VEHICLE_LENGTH.car >= 215; s -= VEHICLE_LENGTH.car + 2.2) {
        const other = place(on, 'car', queue ? [0, 2] : [0, 1], 1, s, 0);
        if (queue) park(other);
        else on.traffic.planStop(other, on.link(0), s, 60);
      }
      const car = place(on, 'car', [0, 2], 1, 100, 13);
      let off = -1;
      let lanes = 0;
      run(on, queue ? 55 : 120, (time) => {
        expect(inside(on)).toBe(0);
        if (off >= 0) return;
        if (wayOf(on, car) === 2) off = time;
        else if (car.lane !== 1) lanes += 1;
      });
      expect(lanes, `steps out of the kerb lane, ${queue ? 'a queue' : 'others at the kerb'} beyond`).toBe(0);
      if (queue) continue;
      expect(on.traffic.stats.stopsMade).toBe(27);
      expect(off).toBeGreaterThan(60);
      expect(on.traffic.stats.missedTurns).toBe(0);
    }
  });

  it('is gone round from a stand by a driver whose way keeps it in the kerb lane, back in to a long space before others standing further on', () => {
    // A car pulled up at the kerb 100 m along for a minute, a driver bound right standing behind it,
    // and others pulled up from 200 m on to 10 m short of the end, or queued there for the turn: as
    // at Terminal 3's Arrivals curb at the midday peak, where those leaving the curb keep to its
    // kerb lane, their only way on. From a stand the driver is back in long before the space ends,
    // and goes on to stand behind those further on; it does not stand behind the first for all its
    // stop, as drivers did while no space between those standing counted for room.
    for (const queue of [false, true]) {
      const on = turnOff();
      on.traffic.planStop(place(on, 'car', [0, 1], 1, 100, 0), on.link(0), 100, 60);
      let nearest = null as Vehicle | null;
      for (let s = 390; s - VEHICLE_LENGTH.car >= 200; s -= VEHICLE_LENGTH.car + 2.2) {
        nearest = place(on, 'car', queue ? [0, 2] : [0, 1], 1, s, 0);
        if (queue) park(nearest);
        else on.traffic.planStop(nearest, on.link(0), s, 60);
      }
      const car = place(on, 'car', [0, 2], 1, 100 - VEHICLE_LENGTH.car - 2.2, 0);
      let back = -1;
      run(on, 30, (time) => {
        expect(inside(on)).toBe(0);
        if (back < 0 && car.lane === 1 && car.s - car.length > 100) back = time;
      });
      expect(back, `${queue ? 'a queue' : 'others at the kerb'} beyond`).toBeGreaterThan(0);
      expect(back).toBeLessThan(10);
      expect(car.lane).toBe(1);
      expect(car.s).toBeLessThan(nearest!.s - nearest!.length);
    }
  });

  it('is not gone round where the lane beside gets a driver no further, nor come back in to behind to be gone round again', () => {
    // A car pulled up at the kerb 200 m along for a minute and another standing level with it in
    // the lane beside, 20 cm further on; and a driver bound right 3 m behind the first, in the kerb
    // lane or already out in the lane beside. Out there it stands behind the one in the lane beside,
    // and back in behind the one at the kerb: going out and in again, as drivers did every three or
    // four seconds, gets it no further. It keeps to the lane it is in until the one at the kerb has
    // gone: from the lane beside it moves into the kerb lane, past one standing in its own lane, only
    // where that gets it past them (review 2's F22).
    for (const lane of [1, 0]) {
      const on = turnOff();
      const standing = place(on, 'car', [0, 1], 1, 200, 0);
      on.traffic.planStop(standing, on.link(0), 200, 60);
      park(place(on, 'car', [0, 1], 0, 200.2, 0));
      const car = place(on, 'car', [0, 2], lane, 200 - VEHICLE_LENGTH.car - 3, 0);
      let changes = 0;
      let was = lane;
      run(on, 55, () => {
        expect(inside(on)).toBe(0);
        if (car.lane !== was) changes += 1;
        was = car.lane;
      });
      expect(standing.stoppedUntil, `from lane ${lane}`).toBeGreaterThan(55);
      expect(changes, `from lane ${lane}`).toBe(0);
    }
  });

  it('is gone by in the kerb lane by a driver held out in the lane beside behind one standing there, where one pulled up a little further on has a space past them: by the first, then round the second', () => {
    // A car standing for good in the lane beside with its front at 145 m, one loading at the kerb at
    // 168 m for two minutes, and a driver bound right standing behind the first, its front at
    // 138.2 m. Held out in the lane beside for the space past the one loading, which it could not get
    // to past the one standing in its own lane, it stood there for as long as either stood (review
    // 2's F22). It moves into the kerb lane, past the one standing, goes round the one loading, and
    // turns while they still load.
    const on = turnOff();
    park(place(on, 'car', [0, 1], 0, 145, 0));
    pulledUpAt(on, [168]);
    const driver = place(on, 'car', [0, 2], 0, 145 - VEHICLE_LENGTH.car - CONFIG.driving.follow.minGap, 0);
    let off = -1;
    run(on, 60, (time) => {
      expect(inside(on)).toBe(0);
      if (off < 0 && wayOf(on, driver) === 2) off = time;
    });
    expect(off).toBeGreaterThan(0);
    expect(off).toBeLessThan(40);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });

  it('is not come back in to behind the next one pulled up by a driver out to go round them, though level with a space behind them past another further back', () => {
    // Cars pulled up at the kerb 100 m and 150 m along for two minutes, the kerb lane clear beyond;
    // a driver bound right out in the lane beside to go round the second, 12 m short of them at
    // 1 m/s behind a car going round them at that. Coming back in level with any space past one
    // pulled up, it was level with the space past the first, came straight back in behind the
    // second and went out again, as three drivers did three or four times over on Arrivals road
    // 1192 in the hour from 11:30 on seed 7. It stays out until it is past them, comes back in
    // once, and turns.
    const on = turnOff();
    pulledUpAt(on, [100, 150]);
    place(on, 'car', [0, 1], 0, 145, 1).keenness = 1 / 13;
    const driver = place(on, 'car', [0, 2], 0, 150 - VEHICLE_LENGTH.car - 12, 1);
    let changes = 0;
    let was = driver.lane;
    let backAt = -1;
    run(on, 60, () => {
      expect(inside(on)).toBe(0);
      if (wayOf(on, driver) !== 0) return;
      if (driver.lane !== was) changes += 1;
      if (driver.lane === 1 && backAt < 0) backAt = driver.s - driver.length;
      was = driver.lane;
    });
    expect(changes).toBe(1);
    expect(backAt).toBeGreaterThan(150);
    expect(on.traffic.stats.missedTurns).toBe(0);
    expect(wayOf(on, driver)).toBe(2);
  });

  /** Cars pulled up at the kerb of `turnOff()` for two minutes, their fronts at `fronts`. */
  const pulledUpAt = (on: FittedScene, fronts: readonly number[]): void => {
    for (const s of fronts) on.traffic.planStop(place(on, 'car', [0, 1], 1, s, 0), on.link(0), s, 120);
  };
  /** Fronts of cars a standing gap apart, from `from` to no further than `to`. */
  const row = (from: number, to: number): number[] => {
    const fronts: number[] = [];
    for (let s = from; s <= to + 1e-6; s += VEHICLE_LENGTH.car + CONFIG.driving.follow.minGap) fronts.push(s);
    return fronts;
  };
  /**
   * A driver bound right on `turnOff()` over `seconds`: when it first went out to the lane beside,
   * and where its front was when it first came back in to the kerb lane and when, the longest it
   * stood in the lane beside at a time, when it turned, and the hardest it braked before it did,
   * and out in the lane beside, m/s².
   */
  const goingRound = (on: FittedScene, car: Vehicle, seconds: number): { outAt: number; backAt: number; backTime: number; stoodBeside: number; off: number; braked: number; brakedOut: number } => {
    const seen = { outAt: -1, backAt: -1, backTime: -1, stoodBeside: 0, off: -1, braked: 0, brakedOut: 0 };
    let standing = 0;
    let was = car.v;
    run(on, seconds, (time) => {
      expect(inside(on)).toBe(0);
      if (seen.off >= 0) return;
      const braking = (was - car.v) / CONFIG.dt;
      seen.braked = Math.max(seen.braked, braking);
      was = car.v;
      if (wayOf(on, car) === 2) seen.off = time;
      else if (car.lane === 0) {
        if (seen.outAt < 0) seen.outAt = time;
        seen.brakedOut = Math.max(seen.brakedOut, braking);
        standing = car.v < 0.3 ? standing + CONFIG.dt : 0;
        seen.stoodBeside = Math.max(seen.stoodBeside, standing);
      } else if (seen.outAt >= 0 && seen.backAt < 0) {
        seen.backAt = car.s;
        seen.backTime = time;
      }
    });
    return seen;
  };

  it('is come back in to by a driver going round those pulled up there at a space it can come in to, slowing for it, and not behind the next one while there is such a space past them: not driven by, to stand at the end of the lane beside', () => {
    // A car pulled up at the kerb 100 m along for two minutes, a driver bound right standing behind
    // it, and others pulled up beyond, as at Terminal 3's Arrivals curb at the peak, where those
    // leaving the curb keep to its kerb lane, their only way on. Held out in the lane beside while
    // any space past the next one pulled up would do at a stand, or reckoning its speed there as
    // from free running, drivers came to a space too fast to come in, drove on beside a full kerb
    // lane and stood at the end of the lane beside for half a minute, where every driver for the
    // curb comes along, and missed their turn. It comes back in where it can, at a space it slows
    // for, or does not go out; and turns once those ahead have gone. Coming back in at any space it
    // was level with, it came in behind the next one where a space past them waited, to go round
    // them in turn: on the map, three drivers out round one pulled up came straight back in behind
    // them, three or four times over.
    const car = VEHICLE_LENGTH.car;
    const scenes: [string, number[], (on: FittedScene) => void, [number, number]][] = [
      // Another pulled up 28 m on, a space past it too short to come back in to, and full from there to the end.
      ['a space after the next one too short', [128 + car, ...row(147.1 + car, 396.5)], () => {}, [100, 128]],
      // As before, but the space past the next one long enough: on past it, back in there.
      ['a space after the next one long enough', [128 + car, ...row(153.9 + car, 396.5)], () => {}, [128 + car, 153.9]],
      // A row 150 m long from the first one on, then a space of 19 or 23 m, then full to the end.
      ['a space of 19 m 150 m on', [...row(106.8, 250), ...row(249.6 + 19 + car, 396.5)], () => {}, [249.6, 249.6 + 19]],
      ['a space of 23 m 150 m on', [...row(106.8, 250), ...row(249.6 + 23 + car, 396.5)], () => {}, [249.6, 249.6 + 23]],
      // The space before the next one being pulled in to by another driver, who will stand in the
      // middle of it: no space left to come back in to, and the driver waits.
      ['the space being pulled in to', [128 + car, ...row(147.1 + car, 396.5)], (on) => on.traffic.planStop(place(on, 'car', [0, 1], 1, 108, 4), on.link(0), 118, 120), [-1, -1]],
    ];
    for (const [name, fronts, more, [from, to]] of scenes) {
      const on = turnOff();
      pulledUpAt(on, [100, ...fronts]);
      more(on);
      const driver = place(on, 'car', [0, 2], 1, 100 - car - CONFIG.driving.follow.minGap, 0);
      const seen = goingRound(on, driver, 170);
      expect(on.traffic.stats.missedTurns, name).toBe(0);
      expect(seen.off, name).toBeGreaterThan(120);
      // A second or so pulling out from close behind one standing: never the half minute at the end.
      expect(seen.stoodBeside, name).toBeLessThan(3);
      // Slowing for the space firmly at most, never braking its hardest (`canStopFor`).
      expect(seen.brakedOut, name).toBeLessThan(0.6 * CONFIG.driving.follow.hardest);
      // Back in within the space it went out for, wholly past the one before it; or not out at all
      // while the others stand there.
      if (from < 0) expect(seen.outAt < 0 || seen.outAt > 120, name).toBe(true);
      else {
        expect(seen.backAt - car, name).toBeGreaterThan(from);
        expect(seen.backAt, name).toBeLessThan(to);
      }
    }
  });

  it('once driven by, is gone round for again from where a missed turn led, the turn counted as missed', () => {
    // A kerb road whose kerb lane turns off right (way 2) and whose other lane goes straight on (way
    // 1), each round to it again (way 3); a driver bound right 50 m past its place in the lane
    // beside, and a queue standing in the kerb lane beside it to the end of the road for a minute.
    // Shut out of the kerb lane, the driver waits at the last place it can move over for as long as
    // drivers wait there, goes on straight, comes round by the other way and makes its stop. The
    // turn it missed went uncounted, as there was a way back to its stop from where it went (review
    // 2's F26).
    const above = [[400, 0], [800, 0], [900, 100], [800, 200], [-200, 200], [-300, 100], [-200, 0]];
    const below = [...slipOut(400, 1).map(([x, y]) => [400 + (x - 400) / 2, y / 2]), [760, -150], [-200, -150], [-260, -60], [-200, 0]];
    const on = fittedScene([road([[0, 0], [400, 0]]), road(above, 1), road(below, 1), road([[-200, 0], [0, 0]])], 13);
    expect(on.net.links[on.link(0)].next.map((c) => [on.net.links[c.link].edge, c.lo, c.hi])).toEqual([[1, 0, 0], [2, 1, 1]]);
    expect([1, 2].map((way) => on.net.links[on.link(way)].next.map((c) => on.net.links[c.link].edge))).toEqual([[3], [3]]);
    for (let s = 399.5; s - VEHICLE_LENGTH.car >= 160; s -= VEHICLE_LENGTH.car + CONFIG.driving.follow.minGap) {
      const queued = park(place(on, 'car', [0, 2], 1, s, 0));
      queued.stoppedUntil = queued.stopFor = 60;
    }
    const driver = place(on, 'car', [0, 2], 0, 200, 6);
    on.traffic.planStop(driver, on.link(0), 150, 20);
    let straight = -1;
    let pulled = -1;
    run(on, 300, (time) => {
      expect(inside(on)).toBe(0);
      if (straight < 0 && wayOf(on, driver) === 1) straight = time;
      if (pulled < 0 && driver.stoppedUntil >= 0) pulled = time;
    });
    expect(straight).toBeGreaterThan(CONFIG.driving.moveOver.patience);
    expect(straight).toBeLessThan(60);
    expect(pulled).toBeGreaterThan(straight);
    expect(driver.stopTries).toBe(1);
    expect(on.traffic.stats.missedTurns).toBe(1);
    expect([on.traffic.stats.stopsMade, on.traffic.stats.stopsMissed]).toEqual([1, 0]);
  });

  it('is not gone round for the space past one creeping in to its place there: that is theirs up to their place', () => {
    // A car pulled up at the kerb 99 m along for two minutes, a driver bound right standing behind
    // it; a car pulling in to the kerb lane from the lane beside with its front at 108 m, its place
    // at 118 m, held part way across behind one standing in that lane, which goes at 2 s; the next
    // pulled up with its rear at 128 m, and others to the end of the road. Counted where it was while
    // it crept in, under 0.4 m/s, the one pulling in left a space of 20 m past it; the driver went out
    // round the first, and came back in behind it once it went on to its place, to wait there (review
    // 2's F27). Counted to its place, the space is 10 m, too short to come back in to: the driver
    // waits behind the first.
    const car = VEHICLE_LENGTH.car;
    const on = turnOff();
    pulledUpAt(on, [99, 128 + car, ...row(128 + 2 * car + CONFIG.driving.follow.minGap, 396.5)]);
    const creeping = place(on, 'car', [0, 1], 1, 108, 0);
    on.traffic.planStop(creeping, on.link(0), 118, 120);
    midChange(on, creeping, 0, 0.3);
    const holding = park(place(on, 'car', [0, 1], 0, 113, 0));
    holding.stoppedUntil = holding.stopFor = 2;
    const driver = place(on, 'car', [0, 2], 1, 99 - car - CONFIG.driving.follow.minGap, 0);
    const seen = goingRound(on, driver, 60);
    expect(creeping.stoppedUntil).toBeGreaterThan(0);
    expect(creeping.s).toBeGreaterThan(115);
    expect(seen.outAt).toBe(-1);
  });

  it('is not made for by a driver out in the lane beside where it is the space one creeping in to its place there will take', () => {
    // As above, but with nobody pulled up at 99 m: the driver bound right is out in the lane beside,
    // behind the one standing there, and the first ahead of it in the kerb lane is the one creeping
    // in to its place. Counted from where that one was, there was 20 m past it to come back in to,
    // and the driver was held out for it (review 4's F51); counted from its place, 10 m, too short
    // to come back in to (18.1 m for a car), and with the rest of the kerb lane full there is no
    // space to go round for: it is never held out.
    const car = VEHICLE_LENGTH.car;
    const on = turnOff();
    pulledUpAt(on, [128 + car, ...row(128 + 2 * car + CONFIG.driving.follow.minGap, 396.5)]);
    const creeping = place(on, 'car', [0, 1], 1, 108, 0);
    on.traffic.planStop(creeping, on.link(0), 118, 120);
    midChange(on, creeping, 0, 0.3);
    const holding = park(place(on, 'car', [0, 1], 0, 113, 0));
    holding.stoppedUntil = holding.stopFor = 2;
    const driver = place(on, 'car', [0, 2], 0, 113 - car - CONFIG.driving.follow.minGap, 0);
    let heldFor = -1;
    run(on, 30, () => {
      expect(inside(on)).toBe(0);
      if (heldFor < 0 && driver.backIn < Infinity) heldFor = driver.backIn;
    });
    expect(heldFor).toBe(-1);
    expect(creeping.stoppedUntil).toBeGreaterThan(0);
  });

  it('is not come back in to by a driver out in the lane beside level with one creeping in to its place there, in the space that one will take, nor bounded by one driven by its place', () => {
    // A car pulled up with its rear at 128 m and others to the end of the road, and one creeping in
    // to its place at 118 m with its front at 108 m; a driver out in the lane beside with its front
    // at 112 m, level with the space past the one creeping in. Counted from where that one is, the
    // space is 20 m and the driver came back in to it (review 4's F51); from its place, 10 m, too
    // short to come back in to.
    const car = VEHICLE_LENGTH.car;
    const traffic = (on: FittedScene): { spaceLevel(v: Vehicle, l: Link): number | null; spacePast(v: Vehicle, l: Link, a: Vehicle): number | null } => on.traffic as never;
    {
      const on = turnOff();
      pulledUpAt(on, [128 + car, ...row(128 + 2 * car + CONFIG.driving.follow.minGap, 396.5)]);
      on.traffic.planStop(place(on, 'car', [0, 1], 1, 108, 0), on.link(0), 118, 120);
      const driver = place(on, 'car', [0, 2], 0, 112, 0);
      expect(traffic(on).spaceLevel(driver, on.net.links[on.link(0)])).toBe(null);
    }
    // And a car pulled up at 100 m and another with its rear at 128.4 m, and between them one going
    // on at 4 m/s in the kerb lane 25 m past its place, past where it could pull up: a driver going
    // round the first comes back in to the space between the two pulled up, which the one going on
    // leaves. Counted as one that will stand there for as long as its place was on the road, it cut
    // that space in two too short to come back in to, and the driver made for the end of the road.
    {
      const on = turnOff();
      pulledUpAt(on, [100, 133]);
      on.traffic.planStop(place(on, 'car', [0, 1], 1, 115, 4), on.link(0), 90, 60);
      const driver = place(on, 'car', [0, 2], 0, 95, 0);
      const first = on.traffic.vehicles.find((v) => v.s === 100)!;
      expect(traffic(on).spacePast(driver, on.net.links[on.link(0)], first)).toBeCloseTo(133 - car, 6);
    }
  });

  it('is looked for by a driver driven by its place slowly only until the curb ends, where that is less than 22 m past its place', () => {
    // The curb of a long road ending at 385 m, every space near the driver's place at 381 m taken,
    // and the driver in the lane beside looking for a space. Past the curb's end it has nowhere to
    // pull up and goes on at the road's speed; it kept to the speed drivers look for a space at to
    // 22 m past its place, 403 m (review 4's F53).
    const on = fittedScene([road([[0, 0], [700, 0]])], 13);
    for (const s of row(300, 385)) on.traffic.planStop(place(on, 'car', [0], 1, s, 0), on.link(0), s, 120, [0, 385]);
    const driver = place(on, 'car', [0], 0, 250, 6);
    on.traffic.planStop(driver, on.link(0), 381, 60, [0, 385]);
    let at400 = -1;
    run(on, 40, () => {
      expect(inside(on)).toBe(0);
      if (at400 < 0 && driver.s >= 400) at400 = driver.v;
    });
    expect(at400).toBeGreaterThan(CONFIG.driving.pullIn.speed + 1);
  });

  it('is come back in to by a driver out in the lane beside at the first space past those standing in the kerb lane ahead, pulled up there or not, and not at one whose end it has passed', () => {
    // A car pulled up at the kerb 100 m along for two minutes, others standing in the kerb lane
    // beyond it, and a driver bound right going round. Following the end of a space as if behind
    // one standing there, a driver out in the lane beside braked for a space whose end it had
    // passed and stood until one of those it stood between went: on the map, behind another that
    // came back in ahead of it at the space they both made for, on Arrivals road 1192, 84 s. And
    // making only for a space past the next one pulled up, it lost sight of a space past a queue,
    // standing behind one pulled up, once past the one it went out round: it drove by the queue at
    // the road's speed and braked its hardest for the space, or drove by it and missed its turn. It
    // comes back in at the first space past them all that it can still stop short of, slowing for it
    // as for one standing there, never braking its hardest; and turns.
    const car = VEHICLE_LENGTH.car;
    /** Each scene, its driver, the space it comes back in to, from its rear to its front, and by when it comes back in and turns. */
    const scenes: [string, (on: FittedScene) => Vehicle, [number, number], number, number][] = [
      // A bus standing for good from 128 to 140 m, not pulled up, and a driver in the lane beside at
      // 1 m/s with its front 2 m past the bus's rear: back in past the bus.
      ['level with a bus standing', (on) => {
        park(place(on, 'bus', [0, 2], 1, 140, 0));
        return place(on, 'car', [0, 2], 0, 130, 1);
      }, [140, Infinity], 60, 60],
      // A queue standing for good from the one loading to one pulled up with its front at 249.6 m, a
      // space of 19 m, then others pulled up to the end, and the driver behind the one loading, from
      // a stand: back in at the space, while those past it still stand there (to 120 s), its front
      // short of the rear of the first of them (268.6 m). (Until a row with nobody there for the curb
      // in it was taken for a queue at a light, joined and not gone round, those in this one all
      // stood for good, with nobody pulled up at its front; review 3's F33.)
      ['past a queue standing', (on) => {
        for (const s of row(106.8, 243)) park(place(on, 'car', [0, 1], 1, s, 0));
        pulledUpAt(on, [249.6, ...row(249.6 + 19 + car, 396.5)]);
        return place(on, 'car', [0, 2], 1, 100 - car - CONFIG.driving.follow.minGap, 0);
      }, [249.6, 249.6 + 19], 120, 140],
      // The bus, and beyond it a row pulled up to the end of the road for 15 s more, bound right too;
      // the driver at 9 or 12 m/s in the lane beside, 10 m short of the bus: too near to stop short of
      // the space behind it braking as it likes to (15.6 m at 9 m/s, 6.7 m braking its hardest), and
      // with none past it until the row goes. On, and back in past them once they go, not standing
      // beside the bus until then. (Braking its hardest, it could stop for it at 9 m/s from 118 m,
      // where the scene starts; review 3's F32.)
      ...[9, 12].map((v): [string, (on: FittedScene) => Vehicle, [number, number], number, number] => [`too near the space behind a bus to stop for it at ${v} m/s`, (on) => {
        park(place(on, 'bus', [0, 2], 1, 140, 0));
        for (const s of row(147 + car, 392)) on.traffic.planStop(place(on, 'car', [0, 2], 1, s, 0), on.link(0), s, 15);
        return place(on, 'car', [0, 2], 0, 118, v);
      }, [140, Infinity], 35, 35]),
    ];
    for (const [name, made, [from, to], backBy, by] of scenes) {
      const on = turnOff();
      pulledUpAt(on, [100]);
      const driver = made(on);
      const seen = goingRound(on, driver, by + 30);
      expect(on.traffic.stats.missedTurns, name).toBe(0);
      expect(seen.stoodBeside, name).toBeLessThan(3);
      expect(seen.backAt - car, name).toBeGreaterThan(from);
      expect(seen.backAt, name).toBeLessThanOrEqual(to);
      expect(seen.backTime, name).toBeGreaterThan(0);
      expect(seen.backTime, name).toBeLessThan(backBy);
      expect(seen.off, name).toBeGreaterThan(0);
      expect(seen.off, name).toBeLessThan(by);
      expect(seen.brakedOut, name).toBeLessThan(0.6 * CONFIG.driving.follow.hardest);
    }
  });

  it('is come back in to at once by a driver out in the lane beside, standing level with a space, however near its end it has come to stand', () => {
    // A car loading at the kerb 100 m along, a bus with its rear at 128 m and cars beyond it to the
    // end of the road, all pulled up for two minutes; a driver bound right in the lane beside,
    // slowing for the end of the space between the car and the bus as if behind one standing there,
    // has come to stand 1.2 or 1.5 m short of it: less than the gap it keeps standing (2.2 m), as a
    // driver stands that has had to brake for one that has just stood, the bus pulling up as it
    // came. Moving over only into the gap it would take as far from the junction as it was, 1.75 m
    // there, it stood beside the space for all the minute it was watched (review 3's F31). It comes in
    // as one pulling in to a space does (`pullIn`), into the least gap it ever moves over into, 1.1 m.
    // So too one brought to a stand 1.4 m short of the end of a space by one ahead of it in the lane
    // beside, which goes after 10 s: it stood there for all the two minutes those at the kerb did.
    const car = VEHICLE_LENGTH.car;
    {
      const on = turnOff();
      pulledUpAt(on, [100, 134.6, ...row(141.4, 393)]);
      const ahead = park(place(on, 'car', [0, 1], 0, 130.8 + car, 0));
      ahead.stoppedUntil = ahead.stopFor = 10;
      const driver = place(on, 'car', [0, 2], 0, 128.6, 0);
      run(on, 1, () => expect(inside(on)).toBe(0));
      expect(driver.lane, 'held by one ahead').toBe(1);
      expect(driver.s, 'held by one ahead').toBeLessThanOrEqual(130);
      expect(driver.s - car, 'held by one ahead').toBeGreaterThan(100);
    }
    for (const short of [1.2, 1.5]) {
      const on = turnOff();
      on.traffic.planStop(place(on, 'bus', [0, 1], 1, 128 + VEHICLE_LENGTH.bus, 0), on.link(0), 128 + VEHICLE_LENGTH.bus, 120);
      pulledUpAt(on, [100, ...row(128 + VEHICLE_LENGTH.bus + CONFIG.driving.follow.minGap + car, 396.5)]);
      const driver = place(on, 'car', [0, 2], 0, 128 - short, 0);
      driver.backIn = 128;
      run(on, 1, () => expect(inside(on)).toBe(0));
      expect(driver.lane, `${short} m short`).toBe(1);
      expect(driver.s, `${short} m short`).toBeLessThanOrEqual(128);
      expect(driver.s - car, `${short} m short`).toBeGreaterThan(100);
    }
  });

  it('is not gone round where those standing in its kerb lane are a queue with nobody there for the curb, as at a light: a driver whose way needs the kerb lane comes in behind the last of them', () => {
    // On the turn-off road, with nobody pulled up: one standing in the kerb lane 20 m short of the
    // turn, as at the front of a queue at a light or as one waits to turn, and two in the lane
    // beside; a driver bound right standing behind those in the lane beside, 15.8 m behind the one
    // in the kerb lane. Taken for one pulled up at a curb with room past it to come back in to, the
    // one standing in the kerb lane held the driver out in the lane beside, to wait there for as long
    // as it stood: 25 s and more, for good at a light that stayed red (review 3's F33). It comes in
    // behind them as into any gap, at once.
    const car = VEHICLE_LENGTH.car;
    const on = turnOff();
    park(place(on, 'car', [0, 2], 1, 380, 0));
    park(place(on, 'car', [0, 1], 0, 380, 0));
    park(place(on, 'car', [0, 1], 0, 380 - car - CONFIG.driving.follow.minGap, 0));
    const driver = place(on, 'car', [0, 2], 0, 359.6, 0);
    run(on, 1, () => expect(inside(on)).toBe(0));
    expect(driver.lane).toBe(1);
    expect(driver.s).toBeLessThan(380 - car);
  });

  it('is not come back in to by a driver going round where it cannot stop short of the space: it makes for the next', () => {
    // On a road faster than any curb's on the map, 22 m/s, a car pulled up with its front at 200 m,
    // a space of 19 m, others pulled up from there to 300 m, all for two minutes; a driver bound
    // right comes up beside the first at the road's speed, from 185 m or from 150 m. A space past the
    // one beside it ends 23 m ahead of where it first looks for one from 185 m, short of the 35.7 m
    // it takes to stop at that speed braking its hardest, and 47 m ahead from 150 m, short of the
    // 94.2 m it takes braking as it likes to (`canStopFor`, `FOLLOW.brake`): made for, it braked its
    // hardest and came to it too fast to come in (review 3's F32), and with the space counted for
    // braking its hardest, from 150 m it braked its hardest for it all the same. It makes for the room past the row,
    // slowing only for the end of that room (`spacePast`), comes back in there, wholly past the
    // last of the row, and turns.
    const car = VEHICLE_LENGTH.car;
    for (const from of [185, 150]) {
      const on = turnOff(22);
      const fronts = [200, ...row(200 + 19 + car, 300)];
      pulledUpAt(on, fronts);
      const driver = place(on, 'car', [0, 2], 0, from, 22);
      const seen = goingRound(on, driver, 30);
      expect(seen.braked, `from ${from} m`).toBeLessThan(CONFIG.driving.follow.brake);
      expect(seen.backAt - car, `from ${from} m`).toBeGreaterThan(fronts.at(-1)!);
      expect(seen.off, `from ${from} m`).toBeGreaterThan(0);
      expect(on.traffic.stats.missedTurns, `from ${from} m`).toBe(0);
    }
  });

  it('is gone round near the end of the road by a driver slowing for the end of the room past it as for one standing there, back in before the end without braking hard', () => {
    // A car pulled up at the kerb for two minutes, its front 45, 35 or 25 m short of the turn, the
    // kerb lane clear past it to the end; a car, a bus or a truck bound right comes up behind it at
    // the road's speed and goes round. Given no end to the room past the car (`spacePast`), a
    // driver had nothing to slow for until it could change lane again, 4 s on: a truck ran up to
    // 12.5 m/s beside the car, its rear not yet past it, and braked its hardest, 7 m/s², to come
    // back in before the turn. It slows for the end of that room as for one standing there, comes
    // back in once past the car, and turns, braking no harder than it likes to.
    for (const kind of ['car', 'bus', 'truck'] as const) {
      for (const short of [45, 35, 25]) {
        const name = `a ${kind}, the car ${short} m short of the turn`;
        const on = turnOff();
        pulledUpAt(on, [400 - short]);
        const driver = place(on, kind, [0, 2], 1, 300 - short, 13);
        const seen = goingRound(on, driver, 30);
        expect(seen.outAt, name).toBeGreaterThan(0);
        expect(seen.backAt, name).toBeGreaterThan(400 - short + VEHICLE_LENGTH[kind]);
        expect(seen.off, name).toBeGreaterThan(0);
        expect(seen.braked, name).toBeLessThan(CONFIG.driving.follow.brake);
        expect(on.traffic.stats.missedTurns, name).toBe(0);
      }
    }
  });

  it('is come in to behind one pulled up there by a driver in the lane beside whose way needs the kerb lane, where the space past them is too short to come back in to', () => {
    // A driver bound right at 12 m/s in the lane beside, 25 m short of one pulled up for two
    // minutes; past them a space of 15 m, then a queue for the turn to the end. Held out to go round
    // them for a space it could take only from a stand, it drove by them and the queue, stood at the
    // end of the lane beside for half a minute and missed its turn. It comes in behind them.
    const on = turnOff();
    const ahead = 150 + 25 + VEHICLE_LENGTH.car;
    pulledUpAt(on, [ahead]);
    for (const s of row(ahead + 15 + VEHICLE_LENGTH.car, 396)) park(place(on, 'car', [0, 2], 1, s, 0));
    run(on, 0.5);
    const driver = place(on, 'car', [0, 2], 0, 150, 12);
    const seen = goingRound(on, driver, 30);
    expect(driver.lane).toBe(1);
    expect(driver.s).toBeLessThan(ahead - VEHICLE_LENGTH.car);
    expect(seen.stoodBeside).toBe(0);
  });

  /** `turnOff()` with the road off to the right cut 2 m past the node: way 2 is those 2 m, and way 3 the rest of it. */
  const turnOffCut = (at = 2): FittedScene => {
    const slip = slipOut(400, 1).map(([x, y]) => [400 + (x - 400) / 2, y / 2]);
    const [a, b] = slip;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const cut = [a[0] + ((b[0] - a[0]) * at) / d, a[1] + ((b[1] - a[1]) * at) / d];
    return fittedScene([road([[0, 0], [400, 0]]), road([[400, 0], [800, 0]], 1), road([a, cut], 1), road([cut, ...slip.slice(1)], 1)], 13);
  };

  it('is waited behind by a driver whose way keeps it in the kerb lane where someone standing across the node leaves no room past them, however the road beyond is cut', () => {
    // A car pulled up 15 m short of the node for a minute, a driver bound right behind it, and a bus
    // standing on the road off to the right with its front 1 or 3 m along it, the rest of it back
    // across the node: no room for the driver past the car. Counted from the end of the road, there
    // was, and the driver stood in the lane beside for 56 s. With the bus 6 m along there is room to
    // squeeze in past the car, and it does. So too with the road off cut 2 m past the node and the
    // bus's front on the road after that: looked for on the next road alone, the bus was missed and
    // the room past the car counted to the end of the road, and the driver went round into no room
    // (review 2's F24).
    for (const cut of [false, true]) {
      for (const [busFront, out] of [[1, false], [3, false], [6, true]] as const) {
        if (cut && busFront < 2) continue;
        const name = `bus ${busFront} m along${cut ? ', the road cut 2 m on' : ''}`;
        const on = cut ? turnOffCut() : turnOff();
        const ahead = 400 - 15;
        on.traffic.planStop(place(on, 'car', [0, 1], 1, ahead, 0), on.link(0), ahead, 60);
        park(place(on, 'bus', cut ? [3] : [2], 0, cut ? busFront - 2 : busFront, 0));
        const driver = place(on, 'car', cut ? [0, 2, 3] : [0, 2], 1, ahead - VEHICLE_LENGTH.car - CONFIG.driving.follow.minGap, 0);
        let steps = 0;
        run(on, 30, () => {
          expect(inside(on)).toBe(0);
          if (driver.lane === 0) steps += 1;
        });
        expect(steps > 0, name).toBe(out);
        expect(steps, name).toBeLessThan(30);
        expect(driver.lane, name).toBe(1);
      }
    }
    // And nobody moves into the kerb lane just short of the node with the bus's rear too near ahead:
    // 1 m ahead of a car standing there, where it wants 1.1 m at the least, and room 3 m ahead.
    for (const cut of [false, true]) {
      for (const [front, ok] of [[388, true], [390, false]] as const) {
        const on = cut ? turnOffCut() : turnOff();
        park(place(on, 'bus', cut ? [3] : [2], 0, cut ? 1 : 3, 0));
        const car = place(on, 'car', cut ? [0, 2, 3] : [0, 2], 0, front, 0);
        expect(roomIn(on, car, 1, 1), `front at ${front} m${cut ? ', the road cut' : ''}`).toBe(ok);
      }
    }
  });

  it('is moved into just short of the node by a driver at speed only with room to slow for one standing past the node, however the road beyond is cut', () => {
    // A car doing 10 m/s 4 m short of the node in the lane beside the kerb lane, and a truck standing
    // on the road off the kerb lane with its rear 1 m or 11.5 m past the node: keen as it can be, the
    // car wants 13.2 m to it to move over. With the road off cut 14 m past the node, the truck's
    // front on the road after that, the last one past the node was looked for no further on than
    // the longest vehicle is long, and the car moved over 5 m behind the truck (review 4's F50).
    for (const cut of [false, true]) {
      for (const [rear, ok] of [[1, false], [11.5, true]] as const) {
        const on = cut ? turnOffCut(14) : turnOff();
        const front = rear + VEHICLE_LENGTH.truck;
        park(place(on, 'truck', cut ? [3] : [2], 0, cut ? front - 14 : front, 0));
        const car = place(on, 'car', cut ? [0, 2, 3] : [0, 2], 0, 396, 10);
        expect(roomIn(on, car, 1, 1), `rear ${rear} m past the node${cut ? ', the road cut' : ''}`).toBe(ok);
      }
    }
  });

  it('once driven too far by to pull up at leaves its driver to sort into the lane its way needs, and to go round for its place again', () => {
    // A driver in the kerb lane 30 m past its place, coming up behind one pulled up 50 m on for two
    // minutes; its way on is the turn off the kerb lane, the only road round to the curb again. Past
    // its place it kept the lanes of the curb, and went on in the lane beside to the end of the road,
    // to cut across there if the kerb lane let it, or go straight on and give up its stop. It goes
    // round the one pulled up and back in to the kerb lane, as its way has it, turns, and makes its
    // stop on its second go.
    const loop = [...slipOut(400, 1).map(([x, y]) => [400 + (x - 400) / 2, y / 2]), [760, -150], [-200, -150], [-260, -60], [-200, 0]];
    const on = fittedScene([road([[0, 0], [400, 0]]), road([[400, 0], [800, 0]], 1), road(loop, 1), road([[-200, 0], [0, 0]])], 13);
    expect(on.net.links[on.link(0)].pointed).toBe(true);
    on.traffic.planStop(place(on, 'car', [0, 1], 1, 250, 0), on.link(0), 250, 120);
    run(on, 0.5);
    const driver = place(on, 'car', [0, 2], 1, 200, 6);
    on.traffic.planStop(driver, on.link(0), 170, 60);
    let beside = 0;
    run(on, 260, () => {
      expect(inside(on)).toBe(0);
      if (wayOf(on, driver) === 0 && driver.lane === 0 && driver.s > 350 && driver.stopTries === 0) beside += 1;
    });
    expect(beside, 'steps in the lane beside over its last 50 m').toBe(0);
    expect(on.traffic.stats.missedTurns).toBe(0);
    expect(driver.stopTries).toBe(1);
    expect([on.traffic.stats.stopsMade, on.traffic.stats.stopsMissed]).toEqual([2, 0]);
  });

  it('is gone round by a driver who keeps to the lanes of its place only until the curb ends, where that is less than 22 m past it: back to the kerb lane for its turn', () => {
    // The curb of `turnOff()` ending at 385 m, a driver's place at 381 m with every space near it
    // taken, a car standing in the kerb lane at 399 m for 20 s, bound right as the driver is; the
    // driver comes along the lane beside looking for a space. Kept to the curb's lanes until 22 m
    // past its place, 403 m, past the road's end, it kept to the lane beside to the node and went
    // straight on, missing its turn (review 2's F25). Past the curb's end it moves over behind the
    // car standing there, and turns once it goes.
    const on = turnOff();
    for (const s of row(300, 385)) on.traffic.planStop(place(on, 'car', [0, 1], 1, s, 0), on.link(0), s, 120, [0, 385]);
    const standing = park(place(on, 'car', [0, 2], 1, 399, 0));
    standing.stoppedUntil = standing.stopFor = 20;
    const driver = place(on, 'car', [0, 2], 0, 250, 6);
    on.traffic.planStop(driver, on.link(0), 381, 60, [0, 385]);
    let off = -1;
    run(on, 60, (time) => {
      expect(inside(on)).toBe(0);
      if (off < 0 && wayOf(on, driver) === 2) off = time;
    });
    expect(off).toBeGreaterThan(20);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });

  it('once driven by, is gone round for again by a way that comes back to it, where the way on leads off with no way back', () => {
    // A kerb road whose kerb lane turns off right, off the map (way 2), and whose other lane goes
    // straight on and round back to it (way 1, then way 3); a driver bound right, its place at 250 m
    // where every space is taken for half a minute. Past its place it sorted for its way on, the
    // turn off the kerb lane, found on it no way back, and gave up its stop (review 2's F26). It
    // goes round by the way back, pulls up on its second go, and turns off by its way on after it.
    const loop = [[400, 0], [800, 0], [900, 100], [800, 200], [-200, 200], [-300, 100], [-200, 0]];
    const on = fittedScene([road([[0, 0], [400, 0]]), road(loop, 1), road(slipOut(400, 1).map(([x, y]) => [400 + (x - 400) / 2, y / 2]), 1), road([[-200, 0], [0, 0]])], 13);
    expect(on.net.links[on.link(0)].next.map((c) => [on.net.links[c.link].edge, c.lo, c.hi])).toEqual([[1, 0, 0], [2, 1, 1]]);
    for (const s of row(220, 290)) on.traffic.planStop(place(on, 'car', [0, 2], 1, s, 0), on.link(0), s, 30);
    const driver = place(on, 'car', [0, 2], 0, 150, 6);
    on.traffic.planStop(driver, on.link(0), 250, 60);
    let pulled = -1;
    let turned = -1;
    run(on, 360, (time) => {
      expect(inside(on)).toBe(0);
      if (pulled < 0 && driver.stoppedUntil >= 0) pulled = time;
      if (turned < 0 && pulled >= 0 && wayOf(on, driver) === 2) turned = time;
    });
    expect(pulled).toBeGreaterThan(30);
    expect(turned).toBeGreaterThan(pulled + 60);
    expect(driver.stopTries).toBe(1);
    expect(on.traffic.stats.missedTurns).toBe(0);
    expect(on.traffic.stats.stopsMissed).toBe(0);
  });

  it('once driven by, is gone round for again by a driver who moves over for the way round there and then, where that leaves the next road two lanes from its way on', () => {
    // A kerb road of four lanes into a road 2 m long whose left lane goes round back to it (way 2,
    // then way 4) and whose other three lead off the map (way 3); a driver bound off, looking for a
    // space from the lane beside the kerb lane, every space near its place at 250 m taken for half a
    // minute. Its way on having a way back, it kept to the lanes of its way on, found the way back
    // only on the short road, two lanes from where it was, went off and gave up its stop (review
    // 4's F48). It moves over for the way round once past its place, and pulls up on its second go.
    const loop = [[402, 0], [800, 0], [900, 100], [800, 200], [-200, 200], [-300, 100], [-200, 0]];
    const off = slipOut(402, 1).map(([x, y]) => [402 + (x - 402) / 2, y / 2]);
    const on = fittedScene([road([[0, 0], [400, 0]], 4), road([[400, 0], [402, 0]], 4), road(loop, 1), road(off, 3), road([[-200, 0], [0, 0]], 4)], 13);
    expect(on.net.links[on.link(1)].next.map((c) => [on.net.links[c.link].edge, c.lo, c.hi])).toEqual([[2, 0, 0], [3, 1, 3]]);
    for (const s of row(220, 290)) on.traffic.planStop(place(on, 'car', [0, 1, 3], 3, s, 0), on.link(0), s, 30);
    const driver = place(on, 'car', [0, 1, 3], 2, 150, 6);
    on.traffic.planStop(driver, on.link(0), 250, 60);
    let pulled = -1;
    run(on, 300, (time) => {
      expect(inside(on)).toBe(0);
      if (pulled < 0 && driver.stoppedUntil >= 0) pulled = time;
    });
    expect(pulled).toBeGreaterThan(30);
    expect(driver.stopTries).toBe(1);
    expect([on.traffic.stats.missedTurns, on.traffic.stats.stopsMissed]).toEqual([0, 0]);
  });

  it('once driven by, is gone round for again by a driver who slows for the way round as one does who had that way all along', () => {
    // A kerb road whose lanes both go straight on, off the map (way 2), and whose lane beside the
    // kerb lane also turns left onto a way round back to it (way 1, then way 3); a driver bound
    // straight on, its place at 250 m where every space is taken for half a minute. Going round, it
    // slowed for the bends of the way it no longer took, and came into the turn at 13 m/s, where one
    // driving that way all along comes into it at 5 m/s (review 4's F49).
    const back = [[400, 0], [400, 100], [300, 200], [-200, 200], [-300, 100], [-200, 0]];
    const made = (): FittedScene => fittedScene([road([[0, 0], [400, 0]]), road(back, 1), road([[400, 0], [800, 0]], 1), road([[-200, 0], [0, 0]])], 13);
    const intoTurn = (on: FittedScene, car: Vehicle): number => {
      let v = -1;
      run(on, 60, () => {
        if (v < 0 && wayOf(on, car) === 1) v = car.v;
      });
      return v;
    };
    const all = made();
    const along = intoTurn(all, place(all, 'car', [0, 1, 3], 0, 150, 6));
    expect(along).toBeLessThan(6);
    const on = made();
    expect(on.net.links[on.link(0)].next.map((c) => [on.net.links[c.link].edge, c.lo, c.hi])).toEqual([[1, 0, 0], [2, 0, 1]]);
    for (const s of row(220, 290)) on.traffic.planStop(place(on, 'car', [0, 2], 1, s, 0), on.link(0), s, 30);
    const driver = place(on, 'car', [0, 2], 0, 150, 6);
    on.traffic.planStop(driver, on.link(0), 250, 60);
    expect(intoTurn(on, driver)).toBeCloseTo(along, 1);
    expect(driver.stopTries).toBe(1);
  });

  it('once driven by, is gone round for again by the way that is quickest as the driver reckons it: round no lights, where a shorter way goes through two sets', () => {
    // Two ways round from the end of a kerb road whose lanes go on straight, off the map (way 7):
    // left through two sets of lights (ways 1, 2 and 3), 20 m shorter, and right through none (ways
    // 4 and 5), both back by way 6. Each way off the kerb road was searched for a way back by
    // itself and the quickest picked by length alone, not the turns and lights the search counts:
    // the driver went round through the lights (review 4's F54). It goes round by the way without
    // them; with no lights, by the shorter way.
    const ways = [[[0, 0], [400, 0]], [[400, 0], [400, 50]], [[400, 50], [-100, 50]], [[-100, 50], [-300, 50], [-300, 0]], [[400, 0], [400, -60]], [[400, -60], [-300, -60], [-300, 0]], [[-300, 0], [0, 0]], [[400, 0], [800, 0]]];
    const wayRound = (lights: number[][]): number[] => {
      const on = fittedScene(ways.map((pts, i) => road(pts, i === 0 || i === 6 ? 2 : 1)), 13, lights);
      for (const s of row(220, 290)) on.traffic.planStop(place(on, 'car', [0, 7], 1, s, 0), on.link(0), s, 30);
      const driver = place(on, 'car', [0, 7], 0, 150, 6);
      on.traffic.planStop(driver, on.link(0), 250, 60);
      const seen = new Set<number>();
      run(on, 200, () => {
        expect(inside(on)).toBe(0);
        seen.add(wayOf(on, driver));
      });
      expect(driver.stopTries).toBe(1);
      return [...seen];
    };
    expect(wayRound([[400, 50], [-100, 50]])).toEqual([0, 4, 5, 6]);
    expect(wayRound([])).toEqual([0, 1, 2, 3, 6]);
  });

  it('is no way past a slow car for a driver with a place at it, who goes into it only to pull in near its place', () => {
    // A driver whose place is 200 m on, held up behind a car doing 4 m/s in the lane beside the kerb
    // lane, with the kerb lane clear. The kerb lane is where vehicles stand, and one driven along it
    // would be held behind the next standing short of its place: the driver keeps behind the slow
    // car, and moves over only to pull in, from 22 m short of its place.
    const on = fittedScene([road([[0, 0], [500, 0]])], 13);
    place(on, 'car', [0], 0, 140, 4).keenness = 4 / 13;
    const car = place(on, 'car', [0], 0, 100, 13);
    on.traffic.planStop(car, on.link(0), 300, 60);
    let early = 0;
    run(on, 90, () => {
      expect(inside(on)).toBe(0);
      if (car.lane === 1 && car.s < 300 - 22) early += 1;
    });
    expect(early, 'steps in the kerb lane short of where it may pull in').toBe(0);
    expect([on.traffic.stats.stopsMade, on.traffic.stats.stopsMissed]).toEqual([1, 0]);
  });

  it('is driven on from by a driver in the kerb lane past its place, round whoever is pulled up ahead', () => {
    // A driver in the kerb lane 30 m past its place, too far past to pull up there, coming up behind
    // one pulled up 50 m on for two minutes: it goes on as anyone would, round them, and does not
    // stand behind them for the whole of their stop.
    const on = fittedScene([road([[0, 0], [500, 0]])], 13);
    on.traffic.planStop(place(on, 'car', [0], 1, 250, 0), on.link(0), 250, 120);
    const car = place(on, 'car', [0], 1, 200, 6);
    on.traffic.planStop(car, on.link(0), 170, 60);
    let out = -1;
    run(on, 30, (time) => {
      expect(inside(on)).toBe(0);
      if (out < 0 && car.lane === 0) out = time;
    });
    expect(out).toBeGreaterThan(0);
    expect(out).toBeLessThan(10);
    expect(on.traffic.stats.stopsMade).toBe(1);
  });

  it('is a lane like any other to a driver past where it could pull up at its place: moved over to for its way on, by the last place it can be, and taken to pass a slow car', () => {
    // A driver at 13 m/s in the lane beside, 70 m past its place, bound right off the kerb lane,
    // beside a queue for the turn standing behind one pulled up at the end for 20 s. With its stop
    // still on, it had no last place to move over by, drove by the queue and went straight on. It
    // slows to stand at the end, is let in once the queue moves, and turns.
    {
      const on = turnOff();
      on.traffic.planStop(place(on, 'car', [0, 2], 1, 399, 0), on.link(0), 399, 20);
      for (const s of row(256.2, 399 - VEHICLE_LENGTH.car - CONFIG.driving.follow.minGap).reverse()) place(on, 'car', [0, 2], 1, s, 0);
      run(on, 0.5);
      const driver = place(on, 'car', [0, 2], 0, 240, 13);
      on.traffic.planStop(driver, on.link(0), 170, 60);
      run(on, 40, () => expect(inside(on)).toBe(0));
      expect(on.traffic.stats.missedTurns).toBe(0);
      expect(wayOf(on, driver)).toBe(2);
    }
    // And 55 m past its place behind a car doing 4 m/s, the kerb lane clear: it goes by in the kerb
    // lane, as anyone would, where with its stop on it kept that lane for pulling in.
    {
      const on = fittedScene([road([[0, 0], [500, 0]])], 13);
      const slow = place(on, 'car', [0], 0, 240, 4);
      slow.keenness = 4 / 13;
      run(on, 0.5);
      const driver = place(on, 'car', [0], 0, 225, 6);
      on.traffic.planStop(driver, on.link(0), 170, 60);
      let by = -1;
      run(on, 20, (time) => {
        expect(inside(on)).toBe(0);
        if (by < 0 && driver.lane === 1 && driver.s - driver.length > slow.s) by = time;
      });
      expect(by).toBeGreaterThan(0);
      expect(by).toBeLessThan(15);
    }
  });

  it('is come to in the lane beside the kerb lane by a driver given its place on the road ahead, though its way after the curb leaves from the kerb lane', () => {
    // A road of two lanes (way 0) into the curb's road (way 1), 120 m long, whose kerb lane leads
    // off to the right (way 3) and whose other lane goes straight on (way 2). A driver in the lane
    // of the road before that runs into the kerb lane, bound right, is given a place at the curb:
    // from then on it sorts for the curb and not for the turn after it, and comes onto the curb's
    // road out of the way of whoever stands at the kerb.
    const on = fittedScene([road([[-150, 0], [0, 0]]), road([[0, 0], [120, 0]]), road([[120, 0], [520, 0]], 1), road(slipOut(120, 1).map(([x, y]) => [120 + (x - 120) / 2, y / 2]), 1)], 13);
    expect(on.net.links[on.link(1)].next.map((c) => [on.net.links[c.link].edge, c.lo, c.hi])).toEqual([[2, 0, 0], [3, 1, 1]]);
    const car = place(on, 'car', [0, 1, 3], 1, 20, 13);
    expect([car.laneLo, car.laneHi]).toEqual([1, 1]);
    on.traffic.planStop(car, on.link(1), 70, 60);
    expect([car.laneLo, car.laneHi]).toEqual([0, 0]);
    let came = -1;
    run(on, 40, () => {
      expect(inside(on)).toBe(0);
      if (came < 0 && wayOf(on, car) === 1) came = car.lane;
    });
    expect(came).toBe(0);
    expect([on.traffic.stats.stopsMade, on.traffic.stats.stopsMissed]).toEqual([1, 0]);
  });

  it('is pulled up at only once a driver is drawn wholly in the kerb lane', () => {
    // A car standing at its place in the kerb lane while still drawn 1 m to the side of it, making
    // up a change of lane cut short at the node behind it or a path laid there for a turn it did
    // not make (`carryOver`, `carryFrom`). That is set by hand: on the map such a change is done
    // before a vehicle can come to a stand with the whole of it on a curb, but nothing else makes
    // sure of it. Its stop begins only once it is drawn in its lane, as it then stays all the stop.
    const on = fittedScene([road([[0, 0], [300, 0]])], 13);
    const pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
    const kerb = on.poser.pose(park(place(on, 'car', [0], 1, 250, 0)), 1, pose).y;
    const car = place(on, 'car', [0], 1, 100, 0);
    car.carryY = 1;
    car.carrySlide = car.pcarry = 0.2;
    on.traffic.planStop(car, on.link(0), 100, 60);
    let steps = 0;
    let off = 0;
    run(on, 30, () => {
      if (car.stoppedUntil < 0) return;
      steps += 1;
      off = Math.max(off, Math.abs(on.poser.pose(car, 1, pose).y - kerb));
    });
    expect(steps).toBeGreaterThan(50);
    expect(off).toBeLessThan(0.01);
    expect(on.traffic.stats.stopsMade).toBe(1);
  });

  it('is waited level with for only a few seconds where there is no room to pull in to it', () => {
    // The kerb lane full from 300 m to 10 m short of its end, and the road after queued back over
    // the node in the lane the kerb lane runs into, its last car's rear 3.6 m back into the kerb
    // lane: by those on the curb's own road there is a space at its end, but no room to pull in to
    // it. A driver whose place is at 385 m stands level with the space for `PULL_IN.wait` and then
    // drives on, to go round again as it would on the map, and the car behind it with it: waiting
    // for room that does not come, both stood for as long as the queue did.
    const on = fittedScene([road([[0, 0], [400, 0]]), road([[400, 0], [800, 0]])], 13);
    for (let s = 390; s >= 300; s -= VEHICLE_LENGTH.car + 2.2) park(place(on, 'car', [0, 1], 1, s, 0));
    park(place(on, 'car', [1], 1, 1, 0));
    const car = place(on, 'car', [0, 1], 0, 250, 13);
    on.traffic.planStop(car, on.link(0), 385, 60);
    const behind = place(on, 'car', [0, 1], 0, 200, 13);
    const stood = { car: 0, behind: 0 };
    run(on, 90, () => {
      expect(inside(on)).toBe(0);
      if (wayOf(on, car) === 0 && car.v < 0.3) stood.car += CONFIG.dt;
      if (wayOf(on, behind) === 0 && behind.v < 0.3) stood.behind += CONFIG.dt;
    });
    const { wait } = CONFIG.driving.pullIn;
    expect(stood.car).toBeGreaterThan(wait - 1);
    expect(stood.car).toBeLessThanOrEqual(wait + CONFIG.dt);
    expect(stood.behind).toBeLessThanOrEqual(wait + CONFIG.dt);
    expect([on.traffic.stats.stopsMade, on.traffic.stats.stopsMissed]).toEqual([0, 1]);
  });

  /**
   * On `turnOff()`, a vehicle of kind `ahead` loading at the kerb with its front at 200 m for two
   * minutes, and pulled up close behind it a car bound for `way` whose stop ends at 5 s; in the lane
   * beside, a stream bound straight on at `speed`, led by one that wants no more and followed by
   * drivers that want `wants`, as far apart as such drivers keep at `speed` (`follow` at rest), from
   * 300 m and `phase` of that apart back to the start of the road and coming on there, the `n`th of
   * them, from 0, as ready to let one in at speed as `courtesy(n)` (`Vehicle.courtesy`). When one in
   * the stream first held back for the one done loading (`letIn`), and how ready that one was, and
   * when the one done loading was out in the lane beside; the hardest any of the stream braked,
   * m/s², and the slowest any went from 100 m on, over `seconds`.
   */
  const pullingOut = (way: 1 | 2, speed: number, wants: number, phase: number, seconds: number, ahead: VehicleKind = 'car', courtesy: (n: number) => number = () => 1): { asked: number; courtesy: number; out: number; braked: number; slowest: number } => {
    const on = turnOff();
    const car = VEHICLE_LENGTH.car;
    const { minGap, headway } = CONFIG.driving.follow;
    on.traffic.planStop(place(on, ahead, [0, 1], 1, 200, 0), on.link(0), 200, 120);
    const done = place(on, 'car', [0, way], 1, 200 - VEHICLE_LENGTH[ahead] - minGap, 0);
    on.traffic.planStop(done, on.link(0), done.s, 5);
    const spacing = car + (minGap + speed * headway) / Math.sqrt(1 - (speed / wants) ** 4);
    const stream: Vehicle[] = [];
    const join = (s: number, keen: number): Vehicle => {
      const v = place(on, 'car', [0, 1], 0, s, speed);
      v.keenness = keen;
      v.courtesy = courtesy(stream.length);
      stream.push(v);
      return v;
    };
    let last = join(300 + phase * spacing, speed / 13);
    const fill = (): void => {
      while (last.s - spacing >= car) last = join(last.s - spacing, wants / 13);
    };
    fill();
    const seen = { asked: -1, courtesy: -1, out: -1, braked: 0, slowest: speed };
    run(on, seconds, (time) => {
      expect(inside(on)).toBe(0);
      for (const v of stream) {
        if (v.gone || wayOf(on, v) !== 0) continue;
        seen.braked = Math.max(seen.braked, (v.pv - v.v) / CONFIG.dt);
        if (v.s > 100) seen.slowest = Math.min(seen.slowest, v.v);
        if (seen.asked < 0 && v.letIn === done) [seen.asked, seen.courtesy] = [time, v.courtesy];
      }
      if (seen.out < 0 && wayOf(on, done) === 0 && done.lane === 0) seen.out = time;
      fill();
    });
    return seen;
  };

  it('is pulled out from into a slow stream in the lane beside by a driver done loading behind one still loading there: a driver coming up in the stream lets it out', () => {
    // A stream at 5 m/s, its drivers wanting 6.5 (a curb road's 15 mph), a car every 3 s, 10.2 m
    // apart, where a driver pulling out from a stand in no hurry wants 12.5 m behind it. Nobody let
    // it out: bound right off the kerb lane, out round the one loading to come back in past them, it
    // stood as long as the stream ran (in the held-out corridor of two short curbs of work unit 10's
    // search, for up to 178.5 s); bound straight on, it took the room of a move that has to be made
    // now, and the one coming up braked at up to 6.6 m/s², at 5 of 10 places in a gap. Having looked
    // for a gap for 2 s it asks the first coming up in the stream that can hold back for it braking
    // as it likes to, who does, as drivers let one out from a kerb in slow traffic: it is out 3 to
    // 6 s after its stop's end, and nobody in the stream brakes harder than drivers like to, wherever
    // the gaps fall.
    for (const way of [1, 2] as const) {
      for (let k = 0; k < 50; k += 1) {
        const seen = pullingOut(way, 5, 6.5, k / 50, 40);
        const name = `bound for way ${way}, the stream ${k / 50} of a gap on`;
        expect(seen.asked, name).toBeGreaterThanOrEqual(5 + CONFIG.driving.pullOut.ask);
        expect(seen.out, name).toBeGreaterThan(seen.asked);
        expect(seen.out, name).toBeLessThan(15);
        expect(seen.braked, name).toBeLessThanOrEqual(CONFIG.driving.follow.brake);
      }
    }
  });

  it('is not pulled out from into a stream at speed by a driver done loading behind one still loading there: nobody stops for it, and it waits for a gap the one coming up can fall in behind it in braking as it likes to', () => {
    // As above, the stream at 11 m/s. Its drivers wanting the road's 13, 22 m apart: bound straight
    // on, with the turn its lane leads to 200 m on, it took the room of a move that pressing, and the
    // one coming up braked at 4 to 7 m/s², at 6.6 or more at 8 of 10 places in a gap. Wanting 11.6,
    // 35 m apart: pulling out from a stand in no hurry a driver wants 24.8 m behind it, and taking
    // that with no thought of how hard the one coming up would brake, it pulled out at every place in
    // a gap, and that one braked at up to 5.2 m/s². Nobody in the stream slows for the one at the
    // kerb, and it waits, wherever the gaps fall: behind a car, though every driver in the stream
    // would let one out from behind a bus (`courtesy` 0), and behind a bus, where none would.
    for (const [ahead, ready] of [['car', 0], ['bus', CONFIG.driving.pullOut.atSpeed]] as const) {
      for (const [wants, apart] of [[13, 22], [11.6, 35]] as const) {
        for (const way of [1, 2] as const) {
          for (let k = 0; k < 10; k += 1) {
            const seen = pullingOut(way, 11, wants, k / 10, 30, ahead, () => ready);
            const name = `behind a ${ahead}, ${apart} m apart, bound for way ${way}, the stream ${k / 10} of a gap on`;
            expect(seen.asked, name).toBe(-1);
            expect(seen.out, name).toBe(-1);
            expect(seen.slowest, name).toBeGreaterThan(10.9);
          }
        }
      }
    }
  });

  it('is pulled out from into a stream at speed by a driver done loading behind a bus or shuttle still loading there: the first coming up whose driver would let it out does, and nobody brakes harder than they like to', () => {
    // As above, behind a bus or a shuttle, which stands at the curb 40 s longer than a car, and of
    // the stream only every third driver would let one out at speed (`courtesy` under `atSpeed`).
    // With only drivers at no more than 6 m/s asked, nobody let it out, and it stood till the bus
    // went. The first coming up whose driver would, and can hold back for it braking a little easier
    // than drivers like to, does, slowing to as little as 3.3 m/s: it is out 7.5 to 11 s after its
    // stop's end wherever the gaps fall, and nobody in the stream brakes harder than drivers like to.
    const { atSpeed, ask } = CONFIG.driving.pullOut;
    for (const ahead of ['bus', 'shuttle'] as const) {
      for (const [wants, apart] of [[13, 22], [11.6, 35]] as const) {
        for (const way of [1, 2] as const) {
          for (let k = 0; k < 10; k += 1) {
            const seen = pullingOut(way, 11, wants, k / 10, 40, ahead, (n) => (n % 3 === 2 ? atSpeed - 0.01 : atSpeed));
            const name = `behind a ${ahead}, ${apart} m apart, bound for way ${way}, the stream ${k / 10} of a gap on`;
            expect(seen.asked, name).toBeGreaterThanOrEqual(5 + ask);
            expect(seen.courtesy, name).toBeLessThan(atSpeed);
            expect(seen.out, name).toBeGreaterThan(seen.asked);
            expect(seen.out, name).toBeLessThanOrEqual(5 + 12);
            expect(seen.braked, name).toBeLessThanOrEqual(CONFIG.driving.follow.brake);
          }
        }
      }
    }
  });

  it('is pulled out from near the start of its road only into a gap that one coming onto the road from the road before can fall in behind it in braking as it likes to', () => {
    // A driver done loading behind one still loading, its rear 18 m or 45 m along the road, nobody
    // behind it in the lane beside on its own road, and onto that lane a stream from the road before
    // at 11.2 m/s, 60 m apart, or 15.6 m/s, 80 m apart, its drivers wanting nine tenths of the limit.
    // Looking only at whoever was behind it on its own road, it pulled out in front of one coming onto
    // the road, which braked at up to 5.3 or 7 m/s² (review 4's F45). Wherever the gaps fall, it waits
    // for one that the driver coming up can fall in behind it in braking as it likes to, and is out
    // within 8 s of its stop's end.
    const { brake, minGap } = CONFIG.driving.follow;
    const car = VEHICLE_LENGTH.car;
    for (const [rear, speed, apart] of [[18, 11.2, 60], [45, 15.6, 80]] as const) {
      for (let k = 0; k < 20; k += 1) {
        const limit = Math.ceil(speed / 0.9);
        const on = turnOff(limit, true);
        on.traffic.planStop(place(on, 'car', [0, 1], 1, rear + 2 * car + minGap, 0), on.link(0), rear + 2 * car + minGap, 120);
        const done = place(on, 'car', [0, 1], 1, rear + car, 0);
        on.traffic.planStop(done, on.link(0), done.s, 2);
        const stream: Vehicle[] = [];
        const join = (s: number): Vehicle => {
          const v = place(on, 'car', [3, 0, 1], 0, s, speed);
          v.keenness = speed / limit;
          stream.push(v);
          return v;
        };
        let last = join(400 - (k / 20) * apart);
        const fill = (): void => {
          while (last.s - apart >= car) last = join(last.s - apart);
        };
        fill();
        let braked = 0;
        let out = -1;
        run(on, 40, (time) => {
          expect(inside(on)).toBe(0);
          for (const v of stream) if (!v.gone && wayOf(on, v) !== 1) braked = Math.max(braked, (v.pv - v.v) / CONFIG.dt);
          if (out < 0 && wayOf(on, done) === 0 && done.lane === 0) out = time;
          fill();
        });
        const name = `its rear ${rear} m along, the stream at ${speed} m/s ${apart} m apart, ${k / 20} of a gap on`;
        expect(braked, name).toBeLessThanOrEqual(brake);
        expect(out, name).toBeGreaterThan(2);
        expect(out, name).toBeLessThan(10);
      }
    }
  });

  it('of three lanes is pulled out from only once one moving out of the lane beside behind the driver can fall in behind it braking as it likes to', () => {
    // A driver done loading behind one still loading, its rear 150 m along a road of three lanes; one
    // coming up in the middle lane at 11 m/s, bound for a road off the far lane, begins to move over
    // to it as the driver's stop ends, its front then 0 to 16 m behind the driver's rear. Looking only
    // at whoever was behind it in the middle lane, of whom one moving out of it was no longer one, the
    // driver pulled out in front of it, and it, in that lane until across, was stopped dead, at 20 to
    // 22 m/s² (review 4's F45). The driver waits until it is by, and nobody brakes harder than they
    // like to.
    const { brake, minGap } = CONFIG.driving.follow;
    const car = VEHICLE_LENGTH.car;
    const rear = 150;
    for (let d = 0; d <= 16; d += 1) {
      const on = fittedScene([road([[0, 0], [400, 0]], 3), road([[400, 0], [800, 0]], 2), road(slipOut(400, 1).map(([x, y]) => [400 + (x - 400) / 2, y / 2]), 1), road([[400, 0], [450, 60], [460, 300]], 1)], 13);
      expect(on.net.links[on.link(0)].next.map((c) => [on.net.links[c.link].edge, c.lo, c.hi])).toEqual([[3, 0, 0], [1, 0, 2], [2, 2, 2]]);
      on.traffic.planStop(place(on, 'car', [0, 1], 2, rear + 2 * car + minGap, 0), on.link(0), rear + 2 * car + minGap, 120);
      const done = place(on, 'car', [0, 1], 2, rear + car, 0);
      on.traffic.planStop(done, on.link(0), done.s, 2);
      // Its front `d` behind the driver's rear at 2.5 s, and moving over from 2 s.
      const by = place(on, 'car', [0, 3], 1, rear - d - 11 * 2.5, 11);
      by.keenness = 11 / 13;
      by.nextChange = 2;
      let braked = 0;
      let out = -1;
      run(on, 20, (time) => {
        expect(inside(on)).toBe(0);
        if (!by.gone && wayOf(on, by) === 0) braked = Math.max(braked, (by.pv - by.v) / CONFIG.dt);
        if (out < 0 && wayOf(on, done) === 0 && done.lane === 1) out = time;
      });
      expect(braked, `${d} m behind`).toBeLessThanOrEqual(brake);
      expect(out, `${d} m behind`).toBeGreaterThan(2);
    }
  });

  it('is pulled out from in front of one holding back for it only once that one could fall in behind it braking as it likes to', () => {
    // A curb road of 3.3 m/s; a driver boxed in at its kerb has stood 3 s, and in the lane beside one
    // comes up at 7.3 m/s, wanting 3.7, 30 to 60 m behind its rear, slowing for the road's limit as
    // hard as it likes to. Asked once down to 6 m/s, from 42 m back or more, it could hold back for
    // the driver a little easier than it likes to brake; but the driver went as soon as it held back,
    // and following the driver then, still going faster than it wanted, it braked at up to
    // 2.82 m/s² (review 4's F46). The driver goes only once it could fall in behind it braking as it
    // likes to, by 1.5 s, and it brakes no harder than that.
    const { brake, minGap } = CONFIG.driving.follow;
    const car = VEHICLE_LENGTH.car;
    const rear = 100;
    for (let g = 30; g <= 60; g += 2) {
      const on = turnOff(3.3);
      on.traffic.planStop(place(on, 'car', [0, 2], 1, rear + 2 * car + minGap, 0), on.link(0), rear + 2 * car + minGap, 120);
      const done = place(on, 'car', [0, 1], 1, rear + car, 0);
      done.stuck = 3;
      const coming = place(on, 'car', [0, 1], 0, rear - g, 7.3);
      coming.keenness = 1.12;
      let braked = 0;
      let out = -1;
      run(on, 20, (time) => {
        expect(inside(on)).toBe(0);
        if (out >= 0 && wayOf(on, coming) === 0) braked = Math.max(braked, (coming.pv - coming.v) / CONFIG.dt);
        if (out < 0 && wayOf(on, done) === 0 && done.lane === 0) out = time;
      });
      expect(braked, `${g} m back`).toBeLessThanOrEqual(brake);
      expect(out, `${g} m back`).toBeGreaterThan(0);
      expect(out, `${g} m back`).toBeLessThanOrEqual(1.5);
    }
  });

  it('of three lanes is come to in the middle lane and pulled in to from it, out of the way of the far lane', () => {
    // A driver in the far lane of a road of three, its place 250 m on, and a car going straight on
    // 50 m behind it in that lane: the driver moves to the middle lane, beside the kerb lane, looks
    // for a space from there and pulls in to the kerb lane, and from 150 m on, by when it has eased
    // back up to its speed from following the driver, the car going straight on is never slowed.
    const on = fittedScene([road([[0, 0], [500, 0]], 3)], 13);
    const car = place(on, 'car', [0], 0, 50, 13);
    on.traffic.planStop(car, on.link(0), 300, 60);
    const by = place(on, 'car', [0], 0, 0, 13);
    let looking = -1;
    let at = -1;
    let slowest = 13;
    run(on, 60, () => {
      expect(inside(on)).toBe(0);
      if (looking < 0 && car.s >= 250) looking = car.lane;
      if (at < 0 && car.stoppedUntil >= 0) at = car.lane;
      if (!by.gone && by.s >= 150) slowest = Math.min(slowest, by.v);
    });
    expect(looking).toBe(1);
    expect(at).toBe(2);
    expect(slowest).toBeGreaterThan(12.9);
    expect([on.traffic.stats.stopsMade, on.traffic.stats.stopsMissed]).toEqual([1, 0]);
  });
});

describe('coming onto the road', () => {
  it('out of a car park, behind one only just out of it, waits to come on a standing gap behind them', () => {
    // A car park's way out 5.4 m long, as the Domestic Garage's, onto a road; cars made one after
    // another to come out at 3 m/s, each let on as soon as there is room. With the way out counted
    // clear once the one before had its front past its end, the next came on 2.8 m inside it
    // (review 4's F43).
    const on = fittedScene([{ pts: [[0, 0], [5.4, 0]], lanes: 1, back: 0, cls: P }, { pts: [[5.4, 0], [300, 0]], lanes: 1, back: 0, cls: P }], 13);
    const out = on.net.links[on.link(0)];
    const along = (v: Vehicle): number => (v.link === out.id ? 0 : out.len) + v.s;
    const rng = new Rng(1);
    const next = (): Vehicle => on.traffic.make(rng, 'car', 0x3366aa, out.id, [on.link(1)], 3);
    let waiting = next();
    const cameOn: Vehicle[] = [];
    run(on, 30, () => {
      expect(inside(on)).toBe(0);
      if (!on.traffic.enter(waiting)) return;
      const ahead = cameOn[cameOn.length - 1];
      if (ahead) expect(along(ahead) - ahead.length - along(waiting)).toBeGreaterThanOrEqual(CONFIG.driving.follow.minGap);
      cameOn.push(waiting);
      waiting = next();
    });
    expect(cameOn.length).toBeGreaterThan(5);
  });

  it('at the start of a freeway, behind one crawling, comes on no faster than it can fall in behind them braking as it likes to', () => {
    // A car made to come on at 26 m/s, as one does at the start of a freeway, 25.6 m behind a car
    // doing 1 m/s. Let on as fast as it was going, with a standing gap and 0.9 s at that speed to
    // them, it braked as hard as a driver can (review 4's F43).
    const on = fittedScene([{ pts: [[0, 0], [600, 0]], lanes: 1, back: 0, cls: M }], 29);
    place(on, 'car', [0], 0, VEHICLE_LENGTH.car + 25.6 + VEHICLE_LENGTH.car, 1);
    const car = on.traffic.make(new Rng(1), 'car', 0x3366aa, on.link(0), [], 26);
    expect(on.traffic.enter(car)).toBe(true);
    expect(car.v).toBeLessThan(20);
    let was = car.v;
    let hardest = 0;
    run(on, 10, () => {
      expect(inside(on)).toBe(0);
      hardest = Math.max(hardest, (was - car.v) / CONFIG.dt);
      was = car.v;
    });
    expect(hardest).toBeLessThanOrEqual(CONFIG.driving.follow.brake + 0.05);
  });
});

describe('a link shorter than a step', () => {
  it('is crossed, and the next, and the next, in the one step', () => {
    // At 29 m/s a step is 14.5 m: over one link of 3 m, three of 2 m, and six.
    for (const short of [[3], [2, 2, 2], [2, 2, 2, 2, 2, 2]]) {
      const ways: Way[] = [{ pts: [[0, 0], [300, 0]], lanes: 2, back: 0, cls: M }];
      let x = 300;
      for (const length of short) {
        ways.push({ pts: [[x, 0], [x + length, 0]], lanes: 2, back: 0, cls: M });
        x += length;
      }
      ways.push({ pts: [[x, 0], [x + 300, 0]], lanes: 2, back: 0, cls: M });
      const on = fittedScene(ways, 29);
      const car = place(on, 'car', ways.map((_, i) => i), 0, 196.5, 29);
      const pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
      const seen: number[] = [];
      let lastX = NaN;
      run(on, 6, () => {
        if (car.gone) return;
        if (!Number.isNaN(lastX)) {
          on.poser.pose(car, 0, pose);
          expect(pose.x).toBeCloseTo(lastX, 6);
        }
        on.poser.pose(car, 1, pose);
        // 14.5 m on the ground every step, whatever it crossed.
        if (!Number.isNaN(lastX)) expect(pose.x - lastX).toBeCloseTo(14.5, 6);
        lastX = pose.x;
        seen.push(wayOf(on, car));
      });
      // Seven steps on the first road, and by the end on the last: never seen on most of those between.
      expect(seen.slice(0, 7)).toEqual([0, 0, 0, 0, 0, 0, 0]);
      expect(seen[seen.length - 1]).toBe(ways.length - 1);
      expect(new Set(seen).size).toBeLessThanOrEqual(short.length > 4 ? 3 : 2);
      expect(on.traffic.stats.missedTurns).toBe(0);
    }
  });
});

describe("a morning's traffic on the map", () => {
  /**
   * The one place the map has two roads through each other: a slip road at the I 380 interchange
   * (way 2314) is mapped climbing from 1.6 m as it crosses the US 101 Spur (way 526), 1.9 m over
   * it where a bridge would be 5 m, so a vehicle on the one and a vehicle on the other are drawn
   * through each other when they come there together.
   */
  const CROSSING = [2314, 526];

  /**
   * The pairs that come to be drawn one inside the other over ten minutes from 07:30, by the roads
   * the two are on: both on a freeway, one on a freeway and one on a slip road, both on slip roads,
   * and all of them wherever they are. Those at the map's `CROSSING` are counted apart and in `all`.
   */
  const morning = (layout: Layout, seed: number): { freeway: number; joining: number; slips: number; crossing: number; all: number } => {
    const roads = new RoadSim(layout.roads, layout.land.bounds, carParks(layout), new Rng(seed).fork('roads'));
    const poser = new VehiclePoser(roads.net);
    const count = { freeway: 0, joining: 0, slips: 0, crossing: 0, all: 0 };
    let open = new Set<string>();
    let time = 7.5 * 3600;
    for (let step = 0; step < 1200; step += 1) {
      time += CONFIG.dt;
      roads.step(CONFIG.dt, time, time);
      const now = new Set<string>();
      for (const [a, b] of drawnInside(roads.traffic.vehicles, poser)) {
        const key = `${a.id}:${b.id}`;
        now.add(key);
        if (open.has(key)) continue;
        const classes = [roads.net.links[a.link].cls, roads.net.links[b.link].cls];
        const freeways = classes.filter((cls) => cls === 'motorway').length;
        const slips = classes.filter((cls) => cls === 'motorway_link').length;
        count.all += 1;
        const ways = [roads.net.links[a.link].edge, roads.net.links[b.link].edge];
        if (CROSSING.every((way) => ways.includes(way))) count.crossing += 1;
        else if (freeways === 2) count.freeway += 1;
        else if (freeways === 1 && slips === 1) count.joining += 1;
        else if (slips === 2) count.slips += 1;
      }
      open = now;
    }
    return count;
  };

  it('as the map draws the roads, has a hundred pairs a minute driven through each other on the freeways', () => {
    const mapped = morning(loadMappedLayoutFromDisk(), 1);
    expect(mapped.freeway).toBeGreaterThan(500);
    expect(mapped.joining).toBeGreaterThan(150);
    expect(mapped.all).toBeGreaterThan(1200);
  });

  it('with the lanes where they lie, has nobody drawn inside anybody on a freeway or where a slip road meets one', () => {
    for (const seed of [1, 2]) {
      const fitted = morning(loadLayoutFromDisk(), seed);
      expect(fitted.freeway, `seed ${seed}`).toBe(0);
      expect(fitted.joining, `seed ${seed}`).toBe(0);
      // Where the map has one road through another, as often as two happen to be there at once:
      // twice in the ten minutes at most over eight seeds.
      expect(fitted.crossing, `seed ${seed}`).toBeLessThan(4);
      // What is left on slip roads is at their ends among the streets, where a queue at the
      // lights changes lane at a crawl; and the streets' own junctions make up the rest.
      expect(fitted.slips, `seed ${seed}`).toBeLessThan(25);
      // Before choosing turn lanes early and giving way across the
      // junction, 188 and 181 pairs in the same two mornings.
      expect(fitted.all, `seed ${seed}`).toBeLessThan(110);
    }
  });
});
