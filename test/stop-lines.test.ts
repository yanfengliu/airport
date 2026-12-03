// Where a driver waits at a junction, whose turn its lights give the green to, and what a driver
// does at them. The line it waits behind is clear of the lanes of the roads that cross its own, so
// nobody stands in a street that has the green. The roads of a junction that do not cross have
// the green together, however the junction lies to the compass, and the green passes on by who
// is at the lines. A light goes amber before it goes red, and a driver stops for the amber if it
// can by braking as for anything it sees coming, and goes on through if it cannot.
// Bound: made-up junctions of roads that meet at one node or two, with nobody turning across
// anybody, and the map's own junctions for whose turn is whose. Who gives way to whom in a
// junction is not held here.

import { describe, expect, it } from 'vitest';
import { LANE_WIDTH } from '../src/shared/road-spec.ts';
import { CONFIG } from '../src/sim/config.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { AMBER, GREEN, RED, type Light } from '../src/sim/behaviour/driving/signals.ts';
import { Rng } from '../src/sim/rng.ts';
import { RoadTraffic, type Vehicle } from '../src/sim/roads/traffic.ts';
import { divided, giveGreen, junctionOf, lightsOf, meeting, put, runThrough, step, turnAmber, wayThrough, type Junction, type Movement } from './helpers/junction-scenes.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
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
const light = (j: Junction, arm: string): Light => j.traffic.signals.light(j.net.links[j.arms[arm].in]);
/** How long the amber lasts on the made-up streets, whose limit is 13 m/s, and with the red for all after it, seconds. */
const AMBER_FOR = SIGNAL.amber;
const CHANGE = AMBER_FOR + SIGNAL.clear;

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
  /** The arms whose stop lines have the green together, turn by turn. */
  const turnsOf = (j: Junction): string[][] => {
    const lines = Object.entries(j.arms).filter(([, arm]) => arm.in >= 0 && j.net.links[arm.in].signal);
    const lights = j.net.lights[j.net.links[lines[0][1].in].lights];
    return lights.map((turn) => turn.map((id) => lines.find(([, arm]) => arm.in === id)![0]).sort());
  };

  it('give the green together to the roads that do not cross, and to no two that do, however the junction lies to the compass', () => {
    for (const turned of [0, 20, 45, 70, 135]) {
      // The wider road's turn is the first, though the map lists the narrower first.
      const j = meeting({ S: { lanes: 1 }, N: { lanes: 1 }, W: { lanes: 2 }, E: { lanes: 2 } }, { lights: true, turned });
      expect(turnsOf(j), `${turned} degrees`).toEqual([['E', 'W'], ['N', 'S']]);
      const even = meeting({ S: { lanes: 1 }, N: { lanes: 1 }, W: { lanes: 1 }, E: { lanes: 1 } }, { lights: true, turned });
      expect(turnsOf(even), `${turned} degrees`).toEqual([['N', 'S'], ['E', 'W']]);
    }
    // A street that ends at a road has a turn of its own.
    expect(turnsOf(meeting({ W: { lanes: 1 }, E: { lanes: 1 }, S: { lanes: 1 } }, { lights: true, turned: 45 }))).toEqual([['E', 'W'], ['S']]);
    // Three roads that all cross each other have a turn each.
    const star = meeting({ A: { lanes: 1, at: 90 }, B: { lanes: 1, at: 210 }, C: { lanes: 1, at: 330 } }, { lights: true });
    expect(turnsOf(star)).toEqual([['A'], ['B'], ['C']]);
    // A side road that comes in at 45 degrees to a road crosses it; one that comes in at 25 degrees comes in beside it.
    const slant = meeting({ W: { lanes: 2 }, E: { lanes: 2 }, Y: { lanes: 1, at: 225 } }, { lights: true });
    expect(turnsOf(slant)).toEqual([['E', 'W'], ['Y']]);
    const beside = meeting({ W: { lanes: 2 }, E: { lanes: 2 }, Y: { lanes: 1, at: 205 } }, { lights: true });
    expect(turnsOf(beside)).toEqual([['E', 'W', 'Y']]);
    // Two side roads that come in beside the road from either side of it cross each other: each may share the road's turn, not both.
    const fan = meeting({ W: { lanes: 2 }, E: { lanes: 2 }, X: { lanes: 1, at: 210 }, Y: { lanes: 1, at: 150 } }, { lights: true });
    expect(turnsOf(fan)).toEqual([['E', 'W', 'X'], ['Y']]);
    // The two carriageways of a road, and the street that crosses them.
    expect(turnsOf(divided(3, 1, { lights: true }))).toEqual([['E', 'W'], ['N', 'S']]);
    // Every stop line knows its lights and its turn, and no other link has either.
    const j = divided(3, 1, { lights: true });
    for (const link of j.net.links) {
      if (link.signal) expect(j.net.lights[link.lights][link.turn]).toContain(link.id);
      else expect([link.lights, link.turn]).toEqual([-1, -1]);
    }
  });

  it('give no two roads that cross the green together anywhere on the map, and every stop line a turn', () => {
    const net = new RoadNet(loadLayoutFromDisk().roads);
    const between = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    let lines = 0;
    for (const turns of net.lights) {
      for (const turn of turns) {
        lines += turn.length;
        for (const a of turn) {
          for (const b of turn) {
            const angle = between(net.links[a].headOut, net.links[b].headOut);
            expect(angle < 0.6 || angle > Math.PI - 0.6, `links ${a} and ${b}`).toBe(true);
          }
        }
      }
    }
    expect(lines).toBe(net.links.filter((link) => link.signal).length);
    // 50 junctions with lights: 38 of two turns, 4 of three, and 8 whose roads do not cross, where the green rests.
    const count = (n: number): number => net.lights.filter((turns) => turns.length === n).length;
    expect([net.lights.length, count(1), count(2), count(3)]).toEqual([50, 8, 38, 4]);
  });

  it('show a road green, amber and red, with red for all before the next road\'s green; green where there are no lights', () => {
    const j = crossroads(2);
    turnAmber(j, 'W', 0, 'S');
    put(j, 'car', 'S', 'N', 0, 3, 0);
    const seen: string[] = [];
    step(j, CHANGE + 1, (time) => {
      // The two ways along a road show the same, and one of the two roads shows red always.
      expect(light(j, 'E')).toBe(light(j, 'W'));
      expect(light(j, 'N')).toBe(light(j, 'S'));
      seen.push(`${time}:${light(j, 'W')}${light(j, 'S')}`);
    }, 0);
    const shown = (time: number): string => seen.find((entry) => entry.startsWith(`${time}:`))!.split(':')[1];
    expect(shown(AMBER_FOR - 0.5)).toBe(`${AMBER}${RED}`);
    expect(shown(AMBER_FOR)).toBe(`${RED}${RED}`);
    expect(shown(CHANGE - 0.5)).toBe(`${RED}${RED}`);
    expect(shown(CHANGE)).toBe(`${RED}${GREEN}`);
    const none = meeting({ W: { lanes: 1 }, E: { lanes: 1 }, S: { lanes: 1 } });
    expect(light(none, 'S')).toBe(GREEN);
  });

  it('show amber for as long as a driver at the road\'s limit, too near the line to stop, takes to reach it', () => {
    // Half a second and the limit over twice 2.6 m/s², to the half second above, and 3 s at the least.
    for (const [speed, amber] of [[9, 3], [13, 3], [15.6, 3.5], [18, 4], [29, 6.5]]) {
      const j = meeting({ W: { lanes: 1 }, E: { lanes: 1 }, S: { lanes: 1 }, N: { lanes: 1 } }, { lights: true, speed });
      expect(lightsOf(j, 'W').lights.amber, `${speed} m/s`).toEqual([amber, amber]);
      // And it shows amber for so long, then red.
      turnAmber(j, 'W', 0, 'S');
      let red = -1;
      step(j, 8, (time) => {
        if (red < 0 && light(j, 'W') === RED) red = time;
      }, 0);
      expect(red, `${speed} m/s`).toBe(amber);
    }
    // A turn's amber is that of its fastest road: here the road from the east is the faster.
    const j = meeting({ W: { lanes: 1 }, E: { lanes: 1 }, S: { lanes: 1 }, N: { lanes: 1 } }, { lights: true });
    j.net.links[j.arms.E.in].speed = 18;
    const lights = new RoadTraffic(j.net).signals.junctions[j.net.links[j.arms.E.in].lights];
    expect(lights.amber[j.net.links[j.arms.E.in].turn]).toBe(4);
    expect(lights.amber[j.net.links[j.arms.S.in].turn]).toBe(3);
  });

  it('rest at green for the first road while nobody comes to the other, and stop nobody', () => {
    const j = crossroads(1);
    const movements: Movement[] = [
      { from: 'W', to: 'E', perHour: 500 },
      { from: 'E', to: 'W', perHour: 500 },
    ];
    let slowest = Infinity;
    const r = runThrough(j, movements, {
      minutes: 5,
      each: () => {
        expect(light(j, 'W')).toBe(GREEN);
        for (const v of j.traffic.vehicles) slowest = Math.min(slowest, v.v);
      },
    });
    expect(r.entered[0] + r.entered[1]).toBeGreaterThan(60);
    expect(slowest).toBeGreaterThan(SPEED * 0.8);
  });

  it('change for a driver who comes to the other road, soon enough that it need not stand, and go back when nobody has come for a while', () => {
    const j = crossroads(1);
    const car = put(j, 'car', 'S', 'N', 0, 150, SPEED);
    const seen: [number, Light, Light][] = [];
    // After each step, whether the car is near enough to its line for the lights to count it as coming.
    const near: boolean[] = [];
    let slowest = Infinity;
    step(j, 40, (time) => {
      const now: [Light, Light] = [light(j, 'W'), light(j, 'S')];
      const last = seen[seen.length - 1];
      if (!last || last[1] !== now[0] || last[2] !== now[1]) seen.push([time, ...now]);
      near.push(car.link !== j.arms.S.in || short(j, 'S', car.s) <= SIGNAL.zone + car.v * SIGNAL.gap);
      if (car.link === j.arms.S.in) slowest = Math.min(slowest, car.v);
    }, 0);
    // The road's green until the car is near; amber, red for all, the car's green; and back the same way.
    expect(seen.map(([, road, street]) => `${road}${street}`)).toEqual([`${GREEN}${RED}`, `${AMBER}${RED}`, `${RED}${RED}`, `${RED}${GREEN}`, `${RED}${AMBER}`, `${RED}${RED}`, `${GREEN}${RED}`]);
    const [asked, red, green, back] = seen.slice(1).map(([time]) => time);
    expect(red - asked).toBe(AMBER_FOR);
    expect(green - asked).toBe(CHANGE);
    // The lights began to change in the step after the one that brought it within 20 m and two and a half seconds of its line.
    const step0 = asked / CONFIG.dt - 1;
    expect([near[step0 - 2], near[step0 - 1]]).toEqual([false, true]);
    expect(asked).toBeGreaterThan(7);
    expect(asked).toBeLessThan(10);
    // It slowed for the red and was given the green before it had to stand.
    expect(slowest).toBeGreaterThan(5);
    expect(car.link).toBe(j.arms.N.out);
    // Its green lasted the least a green does, and until nobody had come to it for the idle time.
    expect(back - green).toBeGreaterThanOrEqual(SIGNAL.least);
    expect(back - green).toBeLessThanOrEqual(SIGNAL.least + SIGNAL.idle);
  });

  it('do not change for a driver standing at the kerb near the other road\'s line', () => {
    const j = crossroads(1);
    park(put(j, 'car', 'S', 'N', 0, 10, 0));
    step(j, 30, () => expect(light(j, 'W')).toBe(GREEN), 0);
  });

  it('keep a green that is not the first road\'s while drivers keep coming to it, with nobody waiting elsewhere', () => {
    const j = crossroads(1);
    const [first, ...rest] = wayThrough(j, 'S', 'N');
    const rng = new Rng(3);
    // A car every three seconds up the street for half a minute; nobody on the road.
    const changes: [number, Light][] = [];
    step(j, 75, (time) => {
      if (time <= 30 && time % 3 === 0) j.traffic.spawn(rng, 'car', 0x3366aa, first, rest, SPEED)!.keenness = 1;
      const now = light(j, 'S');
      if (!changes.length || changes[changes.length - 1][1] !== now) changes.push([time, now]);
    }, 0);
    // Its green comes for the first of them, who came on 296 m from its line at 3 s, and holds till the last is through: no amber while they come.
    expect(changes.map(([, shows]) => shows)).toEqual([RED, GREEN, AMBER, RED]);
    const [, [green], [amber]] = changes;
    expect(green).toBeLessThan(3 + 300 / SPEED + CHANGE);
    // The last came on at 30 s, 296 m from its line: some 23 s, and then the idle time.
    expect(amber).toBeGreaterThan(30 + 280 / SPEED + SIGNAL.idle);
    expect(amber).toBeLessThan(30 + 300 / SPEED + SIGNAL.idle + 2);
  });

  it('show no green for less than the least, though someone waits elsewhere and nobody is coming to it', () => {
    const j = crossroads(1);
    const { lights, turn } = lightsOf(j, 'S');
    Object.assign(lights, { at: turn, shows: GREEN, since: 0, asked: -1, quiet: 0 });
    put(j, 'car', 'W', 'E', 0, 3, 0);
    let amber = -1;
    step(j, 20, (time) => {
      if (amber < 0 && light(j, 'S') === AMBER) amber = time;
    }, 0);
    expect(amber).toBe(SIGNAL.least);
  });

  it('hold the green for those still coming to it, for no longer than the most once someone else waits, and pass it on when they have gone by', () => {
    /**
     * A car every three seconds along the road until `until`, and one that comes to the other road's line at 40 s:
     * when the road's light turns amber, and when the last of its cars was more than a metre over the line.
     */
    const run = (until: number): { amber: number; over: number } => {
      const j = crossroads(1);
      const [first, ...rest] = wayThrough(j, 'W', 'E');
      const rng = new Rng(5);
      const at = { amber: -1, over: -1 };
      let last: Vehicle | null = null;
      step(j, 100, (time) => {
        if (time < until && time % 3 === 0) {
          last = j.traffic.spawn(rng, 'car', 0x3366aa, first, rest, SPEED);
          expect(last, `${time} s`).not.toBeNull();
          last!.keenness = 1;
        }
        if (time === 40) put(j, 'car', 'S', 'N', 0, 3, 0);
        if (at.amber < 0 && light(j, 'W') === AMBER) at.amber = time;
        if (at.over < 0 && time >= until && (last!.link !== first || short(j, 'W', last!.s) < -1)) at.over = time;
      }, 0);
      return at;
    };
    // They keep coming: the green is kept for the most, counted from when the other was first seen, and no longer.
    expect(run(Infinity).amber).toBe(40.5 + SIGNAL.most);
    // The last of them comes on at 42 s: the green passes on in the step after it is over the line, well before the most.
    const ended = run(44);
    expect(ended.over).toBeGreaterThan(60);
    expect(ended.amber).toBe(ended.over + CONFIG.dt);
    expect(ended.amber).toBeLessThan(40.5 + SIGNAL.most - 10);
  });

  it('pass over a turn that nobody wants, and take those that are wanted in their order', () => {
    const order = (waiting: string[]): string[] => {
      const j = meeting({ A: { lanes: 1, at: 90 }, B: { lanes: 1, at: 210 }, C: { lanes: 1, at: 330 } }, { lights: true });
      for (const arm of waiting) put(j, 'car', arm, 'A', 0, 3, 0);
      const had: string[] = [];
      const note = (): void => {
        const green = ['A', 'B', 'C'].filter((arm) => light(j, arm) === GREEN);
        expect(green.length).toBeLessThan(2);
        if (green.length && had[had.length - 1] !== green[0]) had.push(green[0]);
      };
      note();
      step(j, 60, note, 0);
      return had;
    };
    expect(order(['C'])).toEqual(['A', 'C', 'A']);
    expect(order(['B'])).toEqual(['A', 'B', 'A']);
    expect(order(['B', 'C'])).toEqual(['A', 'B', 'C', 'A']);
    expect(order([])).toEqual(['A']);
  });

  it('look along the roads that lead to a stop line on a short piece of road, for those bound for it and no others', () => {
    // The west arm in two ways, the second of 24 m, with a side road off to the south where they meet.
    const ways: Way[] = [
      { pts: [[-300, 0], [-24, 0]], lanes: 1, back: 1 },
      { pts: [[-24, 0], [0, 0]], lanes: 1, back: 1 },
      { pts: [[300, 0], [0, 0]], lanes: 1, back: 1 },
      { pts: [[0, -300], [0, 0]], lanes: 1, back: 1 },
      { pts: [[0, 300], [0, 0]], lanes: 1, back: 1 },
      { pts: [[-24, 0], [-24, -300]], lanes: 1, back: 1, cls: 'local' },
    ];
    const made = (): Junction => {
      const j = junctionOf(ways, SPEED, [[0, 0]], { W: 0, piece: 1, E: 2, S: 3, N: 4, side: 5 });
      giveGreen(j, 'S', 0);
      return j;
    };
    const from = (j: Junction): Junction['net']['links'][number] => j.net.links[j.arms.W.in];
    const comes = (j: Junction, to: number[], back: number): Light[] => {
      const car = j.traffic.spawn(new Rng(1), 'car', 0x3366aa, from(j).id, to, SPEED)!;
      car.s = car.ps = from(j).len - back;
      car.keenness = 1;
      const shown: Light[] = [];
      step(j, 1.5, () => shown.push(light(j, 'S')), 0);
      return shown;
    };
    // The side road leaves by the link that goes out of the arm named for it.
    const j = made();
    const piece = j.arms.piece.in;
    const side = j.net.links.find((l) => l.edge === 5 && l.from === from(j).to)!.id;
    const beyond = j.net.links[piece].len - j.net.links[piece].hold;
    const reach = SIGNAL.zone + SPEED * SIGNAL.gap;
    // Bound for the line and near enough though still on the road before the piece: the street's green begins to pass on.
    expect(comes(j, [piece, j.arms.E.out], reach - beyond - 10)).toContain(AMBER);
    // As near, and bound down the side road: it does not.
    expect(comes(made(), [side], reach - beyond - 10)).toEqual([GREEN, GREEN, GREEN]);
    // Bound for the line, and too far off yet.
    expect(comes(made(), [piece, j.arms.E.out], reach - beyond + 30)).toEqual([GREEN, GREEN, GREEN]);
  });
});

describe('a driver at a red light', () => {
  it('comes to rest with its front just short of the line, braking as for anything it sees coming, and goes when the light does', () => {
    for (const lanes of [1, 2]) {
      const j = crossroads(lanes);
      // The cross street's green, held for half a minute though nobody is on it.
      giveGreen(j, 'S', 0, 30);
      const car = put(j, 'car', 'W', 'E', lanes - 1, 150, SPEED);
      let slowed = 0;
      step(j, 25, () => {
        slowed = Math.max(slowed, (car.pv - car.v) / CONFIG.dt);
      }, 0);
      expect(car.v).toBeLessThan(0.05);
      const rest = short(j, 'W', car.s);
      expect(rest, `${lanes} lanes`).toBeGreaterThan(SIGNAL.short - 0.1);
      expect(rest, `${lanes} lanes`).toBeLessThan(SIGNAL.short + 0.7);
      expect(slowed).toBeLessThan(BRAKE + 0.2);
      // The street's green passes on when it has had its time, and the car is over the line within a few seconds of its own.
      step(j, 30 + CHANGE + 4 - 25, undefined, 25);
      expect(light(j, 'W')).toBe(GREEN);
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
          expect(light(j, 'W') === RED || light(j, 'S') === RED, `${time} s`).toBe(true);
          for (const v of j.traffic.vehicles) {
            const l = j.net.links[v.link];
            if (l.signal && v.v < 0.1 && j.traffic.signals.light(l) === RED) over = Math.max(over, v.s - (l.len - l.hold));
          }
        },
      });
      expect(r.inside, r.examples.join('\n')).toBe(0);
      expect(over).toBeLessThan(0);
      expect(r.missedTurns).toBe(0);
      // Everyone gets through: no more are left on the roads than a red light holds, and nobody stands for longer than
      // the other street's green may be kept from it.
      for (let i = 0; i < movements.length; i += 1) expect(r.entered[i] - r.through[i], `${movements[i].from}`).toBeLessThan(16 * lanes);
      expect(r.longestStand).toBeLessThan(SIGNAL.most + CHANGE + 6);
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
    giveGreen(j, 'S', 0, 30);
    const car = put(j, 'car', 'W', 'E', 1, 150, SPEED);
    let slowed = 0;
    step(j, 25, () => {
      slowed = Math.max(slowed, (car.pv - car.v) / CONFIG.dt);
    }, 0);
    expect(car.v).toBeLessThan(0.05);
    expect(slowed).toBeLessThan(BRAKE + 0.2);
    // At rest on the piece, short of its line.
    expect(car.link).toBe(piece.id);
    expect(piece.len - piece.hold - car.s).toBeGreaterThan(SIGNAL.short - 0.1);
    expect(piece.len - piece.hold - car.s).toBeLessThan(SIGNAL.short + 0.7);
  });

  it('goes on out of the junction if it is over the line already', () => {
    const j = crossroads(2);
    giveGreen(j, 'S', 0, 30);
    // Three metres over the line at 2 m/s, as one crawling out behind a queue that has moved on.
    const car = put(j, 'car', 'W', 'E', 1, -3, 2);
    step(j, 6, undefined, 0);
    expect(light(j, 'W')).toBe(RED);
    expect(car.link).toBe(j.arms.E.out);
    expect(car.v).toBeGreaterThan(5);
  });
});

describe('a driver coming to a light as it turns amber', () => {
  /** Step a junction whose west arm's light has just turned amber for `seconds`, with the cross street's green after it held so that whoever stops stays stopped. */
  function afterAmber(j: Junction, seconds: number, each?: (time: number) => void): number {
    const red = step(j, CHANGE, each, 0);
    giveGreen(j, 'S', red, 60);
    return step(j, seconds - CHANGE, each, red);
  }

  /** A car on the west arm, `back` metres short of its line at `v` m/s as the light turns amber, driven for `seconds`: how far it got, whether it crossed the line and when, and the most its speed fell in a step. */
  function atAmber(back: number, v: number, kind: 'car' | 'van' | 'bus' = 'car', to = 'E', lane = 1, seconds = 14): { rest: number; crossed: number; slowed: number; v: number } {
    const j = crossroads(2);
    turnAmber(j, 'W', 0, 'S');
    const car = put(j, kind, 'W', to, lane, back, v);
    let crossed = Infinity;
    let slowed = 0;
    afterAmber(j, seconds, (time) => {
      slowed = Math.max(slowed, (car.pv - car.v) / CONFIG.dt);
      if (crossed === Infinity && (car.link !== j.arms.W.in || short(j, 'W', car.s) < 0)) crossed = time;
    });
    return { rest: car.link === j.arms.W.in ? short(j, 'W', car.s) : -Infinity, crossed, slowed, v: car.v };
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
      expect(near.crossed, `${back} m`).toBeLessThanOrEqual(AMBER_FOR);
      expect(near.slowed, `${back} m`).toBeLessThan(0.05);
    }
    // Slower, it can stop from nearer: at 6 m/s in 9.9 m.
    expect(atAmber(12, 6).crossed).toBe(Infinity);
    expect(atAmber(9, 6).crossed).toBeLessThanOrEqual(AMBER_FOR);
  });

  it('goes on through a light that is red before it is over the line, slowing for its turn, and does not stand on its brakes', () => {
    // A van bound round the corner to the right: it slows for the corner from 13 m/s, and too near the line to stop
    // when the amber comes on is over it a second or so into the red.
    const van = atAmber(37, SPEED, 'van', 'S');
    expect(van.crossed).toBeGreaterThan(AMBER_FOR);
    expect(van.crossed).toBeLessThanOrEqual(AMBER_FOR + SIGNAL.late);
    // It brakes as it does for the corner, and no harder.
    expect(van.slowed).toBeLessThan(CONFIG.driving.bend.sideways.van * CONFIG.driving.bend.brake + 0.4);
    // The same from where it can stop: it does.
    expect(atAmber(41, SPEED, 'van', 'S').crossed).toBe(Infinity);
  });

  it('stops for the red after all if something held it up short of the line', () => {
    // Too near to stop as the light turns, a car goes on; a van that has broken down with its front 2 m over the line is in
    // its way. When the van is moved on, well into the red, the car is a driver at a red light like any other.
    const j = crossroads(1);
    turnAmber(j, 'W', 0, 'S');
    const van = park(put(j, 'van', 'W', 'E', 0, -2, 0));
    const car = put(j, 'car', 'W', 'E', 0, 30, SPEED);
    const moved = afterAmber(j, AMBER_FOR + SIGNAL.late + 4);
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
    // Two streets cross the road 50 m apart, each at lights of its own. As the first turns amber the second is at red.
    // A car too near the first line to stop goes on through it, and stops at the second.
    const ways: Way[] = [
      { pts: [[-300, 0], [0, 0]], lanes: 1, back: 1 },
      { pts: [[0, 0], [50, 0]], lanes: 1, back: 1 },
      { pts: [[50, 0], [350, 0]], lanes: 1, back: 1 },
      { pts: [[0, -300], [0, 0]], lanes: 1, back: 1 },
      { pts: [[0, 300], [0, 0]], lanes: 1, back: 1 },
      { pts: [[50, -300], [50, 0]], lanes: 1, back: 1 },
      { pts: [[50, 300], [50, 0]], lanes: 1, back: 1 },
    ];
    const j = junctionOf(ways, SPEED, [[0, 0], [50, 0]], { W: 0, mid: 1, S: 3, S2: 5 });
    const [first, second] = [j.net.links[j.arms.W.in], j.net.links[j.arms.mid.in]];
    expect(second.signal && second.lights !== first.lights).toBe(true);
    turnAmber(j, 'W', 0, 'S');
    giveGreen(j, 'S2', 0, 60);
    const car = j.traffic.spawn(new Rng(1), 'car', 0x3366aa, first.id, [second.id, j.net.links.find((l) => l.edge === 2 && l.from === second.to)!.id], SPEED)!;
    car.s = car.ps = first.len - first.hold - 30;
    car.keenness = 1;
    let slowed = 0;
    afterAmber(j, 14, () => {
      slowed = Math.max(slowed, (car.pv - car.v) / CONFIG.dt);
    });
    expect(light(j, 'mid')).toBe(RED);
    expect(car.link).toBe(second.id);
    expect(car.v).toBeLessThan(0.1);
    expect(second.len - second.hold - car.s).toBeGreaterThan(SIGNAL.short - 0.1);
    expect(slowed).toBeLessThan(FIRM);
  });

  it('stops though the one ahead of it went through', () => {
    // Two cars 1.6 s apart at 13 m/s: the first 30 m short of the line as the light turns, the second 51 m.
    const j = crossroads(2);
    turnAmber(j, 'W', 0, 'S');
    const first = put(j, 'car', 'W', 'E', 1, 30, SPEED);
    const second = put(j, 'car', 'W', 'E', 1, 30 + SPEED * 1.6 + first.length, SPEED);
    let slowed = 0;
    afterAmber(j, 14, () => {
      slowed = Math.max(slowed, (second.pv - second.v) / CONFIG.dt);
    });
    expect(first.link).not.toBe(j.arms.W.in);
    expect(second.link).toBe(j.arms.W.in);
    expect(second.v).toBeLessThan(0.05);
    expect(short(j, 'W', second.s)).toBeGreaterThan(SIGNAL.short - 0.1);
    expect(slowed).toBeLessThan(FIRM);
  });
});
