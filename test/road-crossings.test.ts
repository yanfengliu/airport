// Check the bodies on the ground, independently of the lane samples
// the drivers use. A perfectly empty junction would be safe too, so
// check who gets through, in what order and how long anyone stands.
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { VehiclePoser, type Pose } from '../src/sim/roads/pose.ts';
import { RoadTraffic, type Vehicle } from '../src/sim/roads/traffic.ts';
import { allMovements, divided, giveGreen, meeting, put, runThrough, step, type Junction } from './helpers/junction-scenes.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { BODY_WIDTH, drawnInside, park, place } from './helpers/road-scenes.ts';

function crossroads(lanes: number, lights: boolean, turned = 0): Junction {
  return meeting({ W: { lanes }, E: { lanes }, S: { lanes }, N: { lanes } }, { lights, turned });
}

/** Check the renderer's positions between traffic steps as well as at the ends. */
class Frame extends VehiclePoser {
  fraction = 1;

  override pose(v: Vehicle, share: number, out: Pose): Pose {
    return super.pose(v, this.fraction * share, out);
  }
}

function drive(j: Junction, seconds: number, each?: (time: number) => void): void {
  const frame = new Frame(j.net);
  step(j, seconds, (time) => {
    for (const part of [0.2, 0.4, 0.6, 0.8, 1]) {
      frame.fraction = part;
      const hits = drawnInside(j.traffic.vehicles, frame);
      expect(hits.length, `at ${time - CONFIG.dt * (1 - part)} s`).toBe(0);
    }
    each?.(time);
  });
}

describe('crossing and turning traffic', () => {
  it('uses the vehicle widths measured by the independent body checks', () => {
    expect(CONFIG.driving.crossing.widths).toEqual(BODY_WIDTH);
  });

  it('waits for oncoming traffic before turning left on green', () => {
    const j = crossroads(2, true, 37);
    giveGreen(j, 'W', 0, 16);
    const left = put(j, 'car', 'W', 'N', 0, 35, 10);
    const through = put(j, 'bus', 'E', 'W', 0, 35, 10);
    let first = 0;
    drive(j, 16, () => {
      if (!first && left.link === j.arms.N.out) first = left.id;
      if (!first && through.link === j.arms.W.out) first = through.id;
    });
    expect(first).toBe(through.id);
    expect(left.link).toBe(j.arms.N.out);
  });

  it('breaks a four-way tie without holding up traffic going the opposite way', () => {
    const j = crossroads(2, false);
    const cars = [['W', 'E'], ['S', 'N'], ['E', 'W'], ['N', 'S']].map(([from, to]) =>
      put(j, 'car', from, to, 0, 48, 11));
    const times = cars.map(() => 0);
    drive(j, 15, (time) => {
      cars.forEach((v, i) => {
        if (!times[i] && v.link === v.goal) times[i] = time;
      });
    });
    expect(times.every(t => t > 0)).toBe(true);
    expect(times[0]).toBe(times[2]);
    expect(times[1]).toBe(times[3]);
    expect(times[0]).toBeLessThan(times[1]);
  });

  it('takes a right turn into the near lane, clear of through traffic', () => {
    const j = crossroads(2, false);
    const turning = put(j, 'truck', 'S', 'E', 1, 35, 9);
    const through = put(j, 'car', 'W', 'E', 0, 35, 9);
    drive(j, 15);
    expect([turning.link, turning.entered]).toEqual([j.arms.E.out, 1]);
    expect([through.link, through.entered]).toEqual([j.arms.E.out, 0]);
  });

  it('leaves a crossing clear when the car ahead has stopped just beyond it', () => {
    const j = crossroads(1, false);
    const lead = put(j, 'car', 'S', 'N', 0, 1, 6);
    let time = step(j, 1.5);
    expect(lead.link).toBe(j.arms.N.out);
    park(lead);
    const next = put(j, 'car', 'S', 'N', 0, 22, 7);
    time = step(j, 9, undefined, time);
    const approach = j.net.links[j.arms.S.in];
    expect(next.link).toBe(approach.id);
    expect(approach.len - next.s).toBeGreaterThan(approach.hold);
    const across = put(j, 'car', 'W', 'E', 0, 15, 6);
    time = step(j, 12, () => expect(drawnInside(j.traffic.vehicles, j.poser)).toHaveLength(0), time);
    expect(across.link).toBe(j.arms.E.out);
    lead.stoppedUntil = -1;
    step(j, 8, undefined, time);
    expect(next.link).toBe(j.arms.N.out);
  });

  it('leaves room on a narrow street for the nose of a turning bus, then releases the queue', () => {
    const j = crossroads(1, true);
    giveGreen(j, 'W', 0, 15);
    const bus = put(j, 'bus', 'W', 'S', 0, 56, 9);
    const car = put(j, 'car', 'S', 'N', 0, 38, 8);
    const behind = put(j, 'suv', 'S', 'N', 0, 58, 8);
    const south = j.net.links[car.link];
    let room = Infinity;
    drive(j, 36, () => {
      if (bus.link === j.arms.S.out && bus.s < bus.length) room = Math.min(room, south.len - south.hold - car.s);
    });
    expect(room).toBeGreaterThan(10);
    expect(room).toBeLessThan(20);
    expect(car.link).toBe(j.arms.N.out);
    expect(behind.link).toBe(j.arms.N.out);
  });
});

describe('ten minutes at 430 vehicles per hour on each approach', () => {
  const cases = [
    ['one lane each way with lights', () => crossroads(1, true)],
    ['two lanes each way without lights', () => crossroads(2, false)],
    ['two carriageways with lights', () => divided(2, 2, { lights: true })],
    ['two carriageways without lights', () => divided(2, 2)],
  ] as const;

  it.each(cases)('serves all twelve movements without a body crossing another on %s', (_, make) => {
    const j = make();
    const ways = allMovements(j, { W: 430, E: 430, S: 430, N: 430 });
    const result = runThrough(j, ways, { minutes: 10, seed: 11 });
    expect(result.inside, result.examples.join('\n')).toBe(0);
    expect(result.missedTurns).toBe(0);
    expect(result.longestStand).toBeLessThan(90);
    expect(result.through).toHaveLength(12);
    expect(Math.min(...result.through)).toBeGreaterThan(7);
    expect(result.through.reduce((sum, n) => sum + n, 0)).toBeGreaterThan(225);
  });
});

describe('short approaches on the map', () => {
  const { roads } = loadLayoutFromDisk();
  const net = new RoadNet(roads);
  const onRoad = () => ({ net, roads, traffic: new RoadTraffic(net), poser: new VehiclePoser(net), link: (id: number) => id });

  it('does not make a driver on Broadway yield to its follower where one lane is opening into two', () => {
    const on = onRoad();
    const leader = place(on, 'car', [2054, 634, 2439, 2190], 1, 22.5, 0);
    const follower = place(on, 'car', [2054, 2150, 1157, 1158], 0, 15.7, 0);
    for (let i = 1; i <= 24; i++) on.traffic.step(CONFIG.dt, i * CONFIG.dt);
    expect(leader.link).not.toBe(2054);
    expect(follower.link).not.toBe(2054);
    expect(on.traffic.stats.missedTurns).toBe(0);
  });

  it('keeps a waiting truck’s place when Jenevein Avenue joins San Mateo Avenue', () => {
    // A queue on the far side leaves space for a car before there is
    // room for a truck. Cars kept taking the gap for over ten minutes.
    const on = onRoad();
    const line = (id: number) => net.links[id].len - net.links[id].hold;
    const truck = place(on, 'truck', [2362, 2364, 2352, 1512], 0, line(2362) - 0.6, 0);
    const car = place(on, 'car', [2367, 2364, 2352, 1512], 0, line(2367) - 1.8, 0);
    const lead = park(place(on, 'car', [2364, 2352, 1512], 0, 16, 0));
    lead.trail.push(2367);
    lead.trailLanes.push(0);
    lead.trailEntered.push(0);
    truck.stuck = 20;
    car.stuck = 9;
    const order = new Set<number>();
    for (let i = 1; i <= 40; i++) {
      if (i === 12) lead.stoppedUntil = -1;
      on.traffic.step(CONFIG.dt, i * CONFIG.dt);
      for (const driver of [truck, car]) if (driver.link === 2364) order.add(driver.id);
      expect(drawnInside(on.traffic.vehicles, on.poser)).toHaveLength(0);
    }
    expect([...order]).toEqual([truck.id, car.id]);
  });

  it('stops behind the back of a van queued across the red line on El Camino Real', () => {
    const on = onRoad();
    const link = net.links[1832];
    const lights = on.traffic.signals.junctions[link.lights];
    lights.at = (link.turn + 1) % lights.turns.length;
    lights.since = 20;
    const van = park(place(on, 'van', [1833, 2305], 2, 0.25, 0));
    const car = place(on, 'car', [1832, 1833, 2305], 2, 5, 5);
    for (let i = 1; i <= 20; i++) on.traffic.step(CONFIG.dt, i * CONFIG.dt);
    expect(car.v).toBeLessThan(0.1);
    expect(link.len - car.s + van.s - van.length).toBeGreaterThan(1);
  });
});
