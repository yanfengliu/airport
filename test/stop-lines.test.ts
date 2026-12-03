// Where a driver waits at a junction, and what it does at its lights. The line it waits behind is
// clear of the lanes of the roads that cross its own, so nobody stands in a street that has the
// green; a light goes amber before it goes red, and a driver stops for the amber if it can by
// braking as for anything it sees coming, and goes on through if it cannot.
// Bound: made-up junctions of roads that meet at one node or two, with nobody turning across
// anybody. Who gives way to whom in a junction is not held here.

import { describe, expect, it } from 'vitest';
import { LANE_WIDTH } from '../src/shared/road-spec.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AMBER, GREEN, RED, type Light } from '../src/sim/roads/traffic.ts';
import { Rng } from '../src/sim/rng.ts';
import { divided, junctionOf, meeting, put, runThrough, step, type Junction, type Movement } from './helpers/junction-scenes.ts';
import { fittedScene, park } from './helpers/road-scenes.ts';
import type { Way } from './helpers/small-roads.ts';

const SIGNAL = CONFIG.driving.signal;
/** The limit on the made-up streets, m/s. */
const SPEED = 13;
/** What a driver brakes at for anything it sees coming, m/s², and the distance it stops in from `v` m/s after half a second. */
const BRAKE = 2.6;
const stopsIn = (v: number): number => v * 0.5 + (v * v) / (2 * BRAKE);
/** The most a driver's speed falls, m/s², stopping for a light from where it only just can: it begins gently and ends more firmly than the 2.6 it reckoned with. */
const FIRM = 3.5;

const hold = (j: Junction, arm: string): number => j.net.links[j.arms[arm].in].hold;
/** How far short of its line a vehicle's front is: less than nothing once over it. */
const short = (j: Junction, arm: string, s: number): number => j.net.links[j.arms[arm].in].len - hold(j, arm) - s;
const light = (j: Junction, arm: string, time: number): Light => j.traffic.light(j.net.links[j.arms[arm].in], time);
/** The first time from `from` on, to the half second, that the light of an arm shows `shows`, having shown something else the half second before. */
function turns(j: Junction, arm: string, shows: Light, from = 0): number {
  for (let t = from; t < from + 2 * SIGNAL.cycle; t += 0.5) if (light(j, arm, t) === shows && light(j, arm, t - 0.5) !== shows) return t;
  throw new Error('the light never shows that');
}

const crossroads = (lanes: number): Junction => meeting({ W: { lanes }, E: { lanes }, S: { lanes }, N: { lanes } }, { lights: true });
const T = LANE_WIDTH.tertiary;

describe('the line a driver waits behind at a junction', () => {
  it('is clear of the lanes of the road that crosses, both ways, and a metre more', () => {
    // Two lanes each way: four lanes cross, two of them this side of the road's line.
    const wide = crossroads(2);
    for (const arm of ['W', 'E', 'S', 'N']) expect(hold(wide, arm), arm).toBeCloseTo(2 * T + 1, 6);
    const narrow = crossroads(1);
    for (const arm of ['W', 'E', 'S', 'N']) expect(hold(narrow, arm), arm).toBeCloseTo(T + 1, 6);
    // Nothing at the far end of a road that leaves the junction: nothing crosses it there.
    for (const arm of ['W', 'E', 'S', 'N']) expect(wide.net.links[wide.arms[arm].out].hold, arm).toBe(0);
    // A street of a lane each way that ends at a road of two: the street's line is clear of the road, and the road's lines of the street.
    const tee = meeting({ W: { lanes: 2, cls: 'secondary' }, E: { lanes: 2, cls: 'secondary' }, S: { lanes: 1, cls: 'local' } });
    expect(hold(tee, 'S')).toBeCloseTo(2 * LANE_WIDTH.secondary + 1, 6);
    expect(hold(tee, 'W')).toBeCloseTo(LANE_WIDTH.local + 1, 6);
    expect(hold(tee, 'E')).toBeCloseTo(LANE_WIDTH.local + 1, 6);
    // A street that is a lane each way on one side of the road and two on the other: the road's lines are clear of the wider.
    const uneven = meeting({ W: { lanes: 1 }, E: { lanes: 1 }, S: { lanes: 1 }, N: { lanes: 2 } }, { lights: true });
    expect(hold(uneven, 'W')).toBeCloseTo(2 * T + 1, 6);
    expect(hold(uneven, 'E')).toBeCloseTo(2 * T + 1, 6);
    expect(hold(uneven, 'S')).toBeCloseTo(T + 1, 6);
  });

  it('lies further back from a road that crosses at a slant', () => {
    // A street of a lane each way crossed at 45 degrees by another: its line comes to the edge of the other's lanes 1.41 times their half width back.
    const ways: Way[] = [
      { pts: [[-300, 0], [0, 0]], lanes: 1, back: 1 },
      { pts: [[0, 0], [300, 0]], lanes: 1, back: 1 },
      { pts: [[-200, -200], [0, 0]], lanes: 1, back: 1 },
      { pts: [[0, 0], [200, 200]], lanes: 1, back: 1 },
    ];
    const on = fittedScene(ways, SPEED);
    expect(on.net.links[on.link(0)].hold).toBeCloseTo(T * Math.SQRT2 + 1, 6);
    expect(on.net.links[on.link(2)].hold).toBeCloseTo(T * Math.SQRT2 + 1, 6);
  });

  it('is at the node where no road crosses: where a road carries on, parts, or is joined from beside', () => {
    const M = 'motorway' as const;
    const L = 'motorway_link' as const;
    // A road cut into two ways; a road that parts into two at 11 degrees; a slip road that joins at 11 degrees.
    const cut = fittedScene([{ pts: [[-300, 0], [0, 0]], lanes: 2, back: 0 }, { pts: [[0, 0], [300, 0]], lanes: 2, back: 0 }], SPEED);
    expect(cut.net.links.map((l) => l.hold)).toEqual([0, 0]);
    const fork = fittedScene([{ pts: [[-300, 0], [0, 0]], lanes: 3, back: 0, cls: M }, { pts: [[0, 0], [300, 0]], lanes: 2, back: 0, cls: M }, { pts: [[0, 0], [100, -20], [300, -60]], lanes: 1, back: 0, cls: L }], 29);
    expect(fork.net.links.map((l) => l.hold)).toEqual([0, 0, 0]);
    const join = fittedScene([{ pts: [[-300, 0], [0, 0]], lanes: 2, back: 0, cls: M }, { pts: [[-300, -60], [-100, -20], [0, 0]], lanes: 1, back: 0, cls: L }, { pts: [[0, 0], [300, 0]], lanes: 3, back: 0, cls: M }], 29);
    expect(join.net.links.map((l) => l.hold)).toEqual([0, 0, 0]);
  });

  it('is before each carriageway of a road of two, and no further back than a short piece of road is long', () => {
    // Three lanes each way, 16 m apart, crossed by a street: a line before the first carriageway, and one on the piece between before the second.
    const road = divided(3, 1, { lights: true });
    const first = 1.5 * LANE_WIDTH.primary + 1;
    expect(hold(road, 'S')).toBeCloseTo(first, 6);
    expect(hold(road, 'N')).toBeCloseTo(first, 6);
    const between = road.net.links.filter((l) => Math.abs(l.len - 16) < 1e-6);
    expect(between.length).toBe(2);
    for (const piece of between) expect(piece.hold).toBeCloseTo(first, 6);
    // The carriageways 6 m apart: the piece between is 6 m long, and its line a metre from its start.
    const close = divided(3, 1, { lights: true, apart: 6 });
    for (const piece of close.net.links.filter((l) => Math.abs(l.len - 6) < 1e-6)) expect(piece.hold).toBeCloseTo(5, 6);
  });
});

describe('the lights of a junction', () => {
  it('show each pair of roads green, amber and red in turn, with red for all between', () => {
    const j = crossroads(2);
    const seen = new Map<string, number>();
    for (let t = 0; t < SIGNAL.cycle; t += 0.5) {
      const [ew, ns] = [light(j, 'W', t), light(j, 'S', t)];
      // The two ways along a road show the same.
      expect(light(j, 'E', t)).toBe(ew);
      expect(light(j, 'N', t)).toBe(ns);
      // One of the roads is at red always.
      expect(ew === RED || ns === RED, `${t} s`).toBe(true);
      const key = `${ew}${ns}`;
      seen.set(key, (seen.get(key) ?? 0) + 0.5);
    }
    const green = SIGNAL.cycle / 2 - SIGNAL.amber - SIGNAL.clear;
    expect(Object.fromEntries(seen)).toEqual({ [`${GREEN}${RED}`]: green, [`${AMBER}${RED}`]: SIGNAL.amber, [`${RED}${RED}`]: 2 * SIGNAL.clear, [`${RED}${GREEN}`]: green, [`${RED}${AMBER}`]: SIGNAL.amber });
    // After a road's amber comes red for all, then the other road's green.
    const amber = turns(j, 'W', AMBER);
    expect(light(j, 'W', amber + SIGNAL.amber)).toBe(RED);
    expect(light(j, 'S', amber + SIGNAL.amber)).toBe(RED);
    expect(light(j, 'S', amber + SIGNAL.amber + SIGNAL.clear)).toBe(GREEN);
    // A road with no lights is at green.
    const none = meeting({ W: { lanes: 1 }, E: { lanes: 1 }, S: { lanes: 1 } });
    expect(light(none, 'S', 10)).toBe(GREEN);
  });
});

describe('a driver at a red light', () => {
  it('comes to rest with its front just short of the line, braking as for anything it sees coming', () => {
    for (const lanes of [1, 2]) {
      const j = crossroads(lanes);
      const red = turns(j, 'W', RED);
      const car = put(j, 'car', 'W', 'E', lanes - 1, 150, SPEED);
      let slowed = 0;
      step(j, 25, () => {
        slowed = Math.max(slowed, (car.pv - car.v) / CONFIG.dt);
      }, red);
      expect(car.v).toBeLessThan(0.05);
      const rest = short(j, 'W', car.s);
      expect(rest, `${lanes} lanes`).toBeGreaterThan(SIGNAL.short - 0.1);
      expect(rest, `${lanes} lanes`).toBeLessThan(SIGNAL.short + 0.7);
      expect(slowed).toBeLessThan(BRAKE + 0.2);
      // And it goes when the light does: over the line within a few seconds of the green.
      const green = turns(j, 'W', GREEN, red);
      step(j, green + 4 - (red + 25), undefined, red + 25);
      expect(short(j, 'W', car.s) < 0 || car.link !== j.arms.W.in).toBe(true);
    }
  });

  it('is not driven through by the street that crosses: ten minutes of two streets at lights, nobody turning', () => {
    for (const lanes of [1, 2]) {
      const j = crossroads(lanes);
      const movements: Movement[] = [
        { from: 'W', to: 'E', perHour: 350 * lanes },
        { from: 'E', to: 'W', perHour: 350 * lanes },
        { from: 'S', to: 'N', perHour: 300 * lanes },
        { from: 'N', to: 'S', perHour: 300 * lanes },
      ];
      // Nobody waits further over its line than a driver who could not stop is let go on from.
      let over = -Infinity;
      const r = runThrough(j, movements, {
        minutes: 10,
        each: (time) => {
          for (const v of j.traffic.vehicles) {
            const l = j.net.links[v.link];
            if (l.signal && v.v < 0.1 && j.traffic.light(l, time) === RED) over = Math.max(over, v.s - (l.len - l.hold));
          }
        },
      });
      expect(r.inside, r.examples.join('\n')).toBe(0);
      expect(over).toBeLessThan(0);
      expect(r.missedTurns).toBe(0);
      // Everyone gets through: no more are left on the roads than a red light holds.
      for (let i = 0; i < movements.length; i += 1) expect(r.entered[i] - r.through[i], `${movements[i].from}`).toBeLessThan(16 * lanes);
      expect(r.longestStand).toBeLessThan(SIGNAL.cycle / 2 + SIGNAL.amber + SIGNAL.clear + 6);
    }
  });

  it('stops as gently where the road is cut into two before the junction: the line is on the piece ahead', () => {
    // The west arm in two ways, the second of 24 m: the line is 7.6 m back from the node, 16.4 m on from where the piece begins.
    const cut: Way[] = [
      { pts: [[-300, 0], [-24, 0]], lanes: 2, back: 2 },
      { pts: [[-24, 0], [0, 0]], lanes: 2, back: 2 },
      { pts: [[300, 0], [0, 0]], lanes: 2, back: 2 },
      { pts: [[0, -300], [0, 0]], lanes: 2, back: 2 },
      { pts: [[0, 300], [0, 0]], lanes: 2, back: 2 },
    ];
    const j = junctionOf(cut, SPEED, [[0, 0]], { W: 0, piece: 1, E: 2, S: 3, N: 4 });
    const piece = j.net.links[j.arms.piece.in];
    expect([piece.len, piece.signal]).toEqual([24, true]);
    expect(piece.hold).toBeCloseTo(2 * T + 1, 6);
    const red = turns(j, 'piece', RED);
    const car = put(j, 'car', 'W', 'E', 1, 150, SPEED);
    let slowed = 0;
    step(j, 25, () => {
      slowed = Math.max(slowed, (car.pv - car.v) / CONFIG.dt);
    }, red);
    expect(car.v).toBeLessThan(0.05);
    expect(slowed).toBeLessThan(BRAKE + 0.2);
    // At rest on the piece, short of its line.
    expect(car.link).toBe(piece.id);
    expect(piece.len - piece.hold - car.s).toBeGreaterThan(SIGNAL.short - 0.1);
    expect(piece.len - piece.hold - car.s).toBeLessThan(SIGNAL.short + 0.7);
  });

  it('goes on out of the junction if it is over the line already', () => {
    const j = crossroads(2);
    const red = turns(j, 'W', RED);
    // Three metres over the line at 2 m/s, as one crawling out behind a queue that has moved on.
    const car = put(j, 'car', 'W', 'E', 1, -3, 2);
    step(j, 6, undefined, red);
    expect(car.link).toBe(j.arms.E.out);
    expect(car.v).toBeGreaterThan(5);
  });
});

describe('a driver coming to a light as it turns amber', () => {
  /** A car on the west arm, `back` metres short of its line at `v` m/s as the light turns amber, driven for `seconds`: how far it got, whether it crossed the line and when, and the most its speed fell in a step. */
  function atAmber(back: number, v: number, kind: 'car' | 'van' | 'bus' = 'car', to = 'E', lane = 1, seconds = 14): { rest: number; crossed: number; slowed: number; v: number; red: number } {
    const j = crossroads(2);
    const amber = turns(j, 'W', AMBER);
    const car = put(j, kind, 'W', to, lane, back, v);
    let crossed = Infinity;
    let slowed = 0;
    step(j, seconds, (time) => {
      slowed = Math.max(slowed, (car.pv - car.v) / CONFIG.dt);
      if (crossed === Infinity && (car.link !== j.arms.W.in || short(j, 'W', car.s) < 0)) crossed = time - amber;
    }, amber);
    return { rest: car.link === j.arms.W.in ? short(j, 'W', car.s) : -Infinity, crossed, slowed, v: car.v, red: SIGNAL.amber };
  }

  it('stops if it can by braking as for anything it sees coming, and goes on through if it cannot', () => {
    // At 13 m/s a driver stops in 39 m: half a second, and 32.5 m of braking at 2.6 m/s².
    expect(stopsIn(SPEED)).toBeCloseTo(39, 6);
    for (const back of [41, 60, 100]) {
      const far = atAmber(back, SPEED, 'car', 'E', 1, 25);
      expect(far.crossed, `${back} m`).toBe(Infinity);
      expect(far.v, `${back} m`).toBeLessThan(0.05);
      expect(far.rest, `${back} m`).toBeGreaterThan(SIGNAL.short - 0.1);
      expect(far.rest, `${back} m`).toBeLessThan(SIGNAL.short + 0.7);
      expect(far.slowed, `${back} m`).toBeLessThan(FIRM);
    }
    for (const back of [5, 20, 37]) {
      const near = atAmber(back, SPEED);
      // Over the line before the red, and without touching its brakes.
      expect(near.crossed, `${back} m`).toBeLessThanOrEqual(SIGNAL.amber);
      expect(near.slowed, `${back} m`).toBeLessThan(0.05);
    }
    // Slower, it can stop from nearer: at 6 m/s in 9.9 m.
    expect(atAmber(12, 6).crossed).toBe(Infinity);
    expect(atAmber(9, 6).crossed).toBeLessThanOrEqual(SIGNAL.amber);
  });

  it('goes on through a light that is red before it is over the line, slowing for its turn, and does not stand on its brakes', () => {
    // A van bound round the corner to the right: it slows for the corner from 13 m/s, and too near the line to stop
    // when the amber comes on is over it a second or so into the red.
    const van = atAmber(37, SPEED, 'van', 'S');
    expect(van.crossed).toBeGreaterThan(SIGNAL.amber);
    expect(van.crossed).toBeLessThanOrEqual(SIGNAL.amber + SIGNAL.late);
    // It brakes as it does for the corner, and no harder.
    expect(van.slowed).toBeLessThan(CONFIG.driving.bend.sideways.van * CONFIG.driving.bend.brake + 0.4);
    // The same from where it can stop: it does.
    expect(atAmber(41, SPEED, 'van', 'S').crossed).toBe(Infinity);
  });

  it('stops for the red after all if something held it up short of the line', () => {
    // Too near to stop as the light turns, a car goes on; a van that has broken down with its front 2 m over the line is in
    // its way. When the van is moved on, well into the red, the car is a driver at a red light like any other.
    const j = crossroads(1);
    const amber = turns(j, 'W', AMBER);
    const van = park(put(j, 'van', 'W', 'E', 0, -2, 0));
    const car = put(j, 'car', 'W', 'E', 0, 30, SPEED);
    const moved = step(j, SIGNAL.amber + SIGNAL.late + 4, undefined, amber);
    expect(car.v).toBeLessThan(0.3);
    van.stopFor = 0;
    van.stoppedUntil = moved;
    let over = -Infinity;
    step(j, 12, () => {
      if (car.link === j.arms.W.in) over = Math.max(over, -short(j, 'W', car.s));
      else over = Infinity;
    }, moved);
    // The van, over the line by then, goes on out of the junction; the car comes up to the line and waits.
    expect(van.link).not.toBe(j.arms.W.in);
    expect(over).toBeLessThan(0);
    expect(car.v).toBeLessThan(0.05);
  });

  it('stops for the next light though it went on through this one', () => {
    // Two streets cross the road 50 m apart, each at lights of its own, the second 17 s behind the first: when the first turns
    // amber the second has been red a while. A car too near the first line to stop goes on through it, and stops at the second.
    const ways: Way[] = [
      { pts: [[-300, 0], [0, 0]], lanes: 1, back: 1 },
      { pts: [[0, 0], [50, 0]], lanes: 1, back: 1 },
      { pts: [[50, 0], [350, 0]], lanes: 1, back: 1 },
      { pts: [[0, -300], [0, 0]], lanes: 1, back: 1 },
      { pts: [[0, 300], [0, 0]], lanes: 1, back: 1 },
      { pts: [[50, -300], [50, 0]], lanes: 1, back: 1 },
      { pts: [[50, 300], [50, 0]], lanes: 1, back: 1 },
    ];
    const j = junctionOf(ways, SPEED, [[0, 0], [50, 0]], { W: 0, mid: 1 });
    const [first, second] = [j.net.links[j.arms.W.in], j.net.links[j.arms.mid.in]];
    expect(second.signal && second.junction !== first.junction).toBe(true);
    const amber = turns(j, 'W', AMBER);
    expect(j.traffic.light(second, amber + SIGNAL.amber + SIGNAL.late)).toBe(RED);
    const car = j.traffic.spawn(new Rng(1), 'car', 0x3366aa, first.id, [second.id, j.net.links.find((l) => l.edge === 2 && l.from === second.to)!.id], SPEED)!;
    car.s = car.ps = first.len - first.hold - 30;
    car.keenness = 1;
    let slowed = 0;
    step(j, 14, () => {
      slowed = Math.max(slowed, (car.pv - car.v) / CONFIG.dt);
    }, amber);
    expect(car.link).toBe(second.id);
    expect(car.v).toBeLessThan(0.1);
    expect(second.len - second.hold - car.s).toBeGreaterThan(SIGNAL.short - 0.1);
    expect(slowed).toBeLessThan(FIRM);
  });

  it('stops though the one ahead of it went through', () => {
    // Two cars 1.6 s apart at 13 m/s: the first 30 m short of the line as the light turns, the second 51 m.
    const j = crossroads(2);
    const amber = turns(j, 'W', AMBER);
    const first = put(j, 'car', 'W', 'E', 1, 30, SPEED);
    const second = put(j, 'car', 'W', 'E', 1, 30 + SPEED * 1.6 + first.length, SPEED);
    let slowed = 0;
    step(j, 14, () => {
      slowed = Math.max(slowed, (second.pv - second.v) / CONFIG.dt);
    }, amber);
    expect(first.link).not.toBe(j.arms.W.in);
    expect(second.link).toBe(j.arms.W.in);
    expect(second.v).toBeLessThan(0.05);
    expect(short(j, 'W', second.s)).toBeGreaterThan(SIGNAL.short - 0.1);
    expect(slowed).toBeLessThan(FIRM);
  });
});
