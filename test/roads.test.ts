// Road traffic moves: freeways near their limits at the morning peak, nobody stuck, nobody inside
// anybody else, cars at the curbs and every curb stop accounted for, cars into and out of the car
// parks by their floor, three streams merging in turn, and the same seed giving the same traffic.
// Bound: forty simulated minutes of one morning (ten for sameness), not a whole day; a day of
// roads is `tools/sim/roads.ts`, which test/day.test.ts runs.

import { describe, expect, it } from 'vitest';
import type { Roads } from '../src/shared/layout.ts';
import { CONFIG } from '../src/sim/config.ts';
import { PURPOSE, type CarParkWays } from '../src/sim/roads/airport.ts';
import { carParks, type CarPark } from '../src/sim/roads/car-parks.ts';
import { drivable } from '../src/sim/roads/lane-choice.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { RoadSim } from '../src/sim/roads/roads.ts';
import { RoadTraffic, type Vehicle } from '../src/sim/roads/traffic.ts';
import { Rng } from '../src/sim/rng.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();
const parks = carParks(layout);

function run(seed: number, minutes: number, each?: (roads: RoadSim, time: number) => void, setup?: (roads: RoadSim) => void): RoadSim {
  const roads = new RoadSim(layout.roads, layout.land.bounds, parks, new Rng(seed).fork('roads'));
  setup?.(roads);
  let time = 7.5 * 3600;
  const end = time + minutes * 60;
  while (time < end) {
    time += CONFIG.dt;
    roads.step(CONFIG.dt, time, time);
    each?.(roads, time);
  }
  return roads;
}

const speedOn = (roads: RoadSim, name: string): number => {
  let n = 0;
  let sum = 0;
  for (const v of roads.traffic.vehicles) {
    if (roads.net.links[v.link].name !== name) continue;
    n += 1;
    sum += v.v;
  }
  return n ? sum / n : 0;
};

describe('road network', () => {
  const roads = new RoadSim(layout.roads, layout.land.bounds, parks, new Rng(1).fork('roads'));

  it('lets traffic in and out along both freeways', () => {
    const net = roads.net;
    for (const name of ['US 101', 'I 380']) {
      expect(net.links.some((l) => l.name === name && l.enters), `${name} has a way in`).toBe(true);
      expect(net.links.some((l) => l.name === name && l.exits), `${name} has a way out`).toBe(true);
    }
    // Both carriageways of US 101 carry traffic in at their own end of the map.
    expect(roads.through.peakOn('US 101')).toBeGreaterThan(5000);
  });

  it('has curbs on both levels of the terminal roads', () => {
    expect(roads.airport.departuresCurbs.length).toBeGreaterThanOrEqual(4);
    expect(roads.airport.arrivalsCurbs.length).toBeGreaterThanOrEqual(4);
  });
});

describe('road traffic at the morning peak', () => {
  const peak = once(() => {
    let overlaps = 0;
    let curbStops = 0;
    /** Every vehicle out to set down or pick up, each with a stop planned; and those that were going a way that missed it. */
    const errands = new Set<number>();
    const astray = new Set<number>();
    /** Every car park drawn for a trip into one or out of one, as it was drawn, and whether for one into it. */
    const drawn: { park: CarPark; into: boolean }[] = [];
    /**
     * Every vehicle let onto the roads, as it was let on, before it moved: the car park drawn for it
     * as it was made, if any, the road it starts on and its way from there. Looked for once on the
     * road, a car out of a car park was missed where it left the way out it started on in its first
     * step: the Domestic Garage's is 5.4 m long (review 3's F38).
     */
    const admitted: { vehicle: Vehicle; park: CarPark | null; from: number; route: number[] }[] = [];
    const watch = (r: RoadSim): void => {
      const { airport, traffic } = r;
      let last: CarPark | null = null;
      const parkOf = new Map<Vehicle, CarPark>();
      const pick = airport.pickPark.bind(airport);
      airport.pickPark = (list: readonly CarParkWays[]): CarParkWays => {
        const got = pick(list);
        drawn.push({ park: got.park, into: list === airport.parksIn });
        last = got.park;
        return got;
      };
      const make = traffic.make.bind(traffic);
      traffic.make = (...args: Parameters<RoadTraffic['make']>): Vehicle => {
        const vehicle = make(...args);
        if (last) parkOf.set(vehicle, last);
        last = null;
        return vehicle;
      };
      const enter = traffic.enter.bind(traffic);
      traffic.enter = (vehicle: Vehicle): boolean => {
        const on = enter(vehicle);
        if (on) admitted.push({ vehicle, park: parkOf.get(vehicle) ?? null, from: vehicle.link, route: [...vehicle.route] });
        return on;
      };
    };
    const roads = run(7, 40, (r, time) => {
      for (const v of r.traffic.vehicles) {
        if (v.purpose !== PURPOSE.dropOff && v.purpose !== PURPOSE.pickUp) continue;
        errands.add(v.id);
        if (v.stopLink >= 0 && v.stoppedUntil < 0 && v.link !== v.stopLink && v.route.indexOf(v.stopLink, v.routeAt) < 0) astray.add(v.id);
      }
      if (Math.round(time / CONFIG.dt) % 20) return;
      overlaps += r.traffic.overlaps();
      curbStops = Math.max(curbStops, r.traffic.vehicles.filter((v) => v.stoppedUntil >= 0 && (v.purpose === PURPOSE.dropOff || v.purpose === PURPOSE.pickUp)).length);
    }, watch);
    return { roads, overlaps, curbStops, errands, astray, drawn, admitted };
  });

  it('keeps the freeways moving', () => {
    const { roads } = peak();
    // Free flow is 65 mph; at the peak traffic is heavy but not stopped.
    expect(speedOn(roads, 'US 101')).toBeGreaterThan(18);
    expect(roads.traffic.stats.finished).toBeGreaterThan(5000);
  });

  it('leaves nobody standing still for long, at a red light or anywhere but a curb', () => {
    const { roads } = peak();
    expect(roads.traffic.stats.longestStuck).toBeLessThan(300);
  });

  it('never has one vehicle inside another, in a lane or changing lanes', () => {
    const { overlaps } = peak();
    expect(overlaps).toBe(0);
  });

  it('brings cars to the curbs and the garages', () => {
    const { roads, curbStops } = peak();
    const s = roads.airport.stats;
    // Counted when they pull up or drive in, not when they set out.
    expect(s.dropOffs).toBeGreaterThan(100);
    expect(s.pickUps).toBeGreaterThan(100);
    expect(s.intoGarages).toBeGreaterThan(50);
    expect(s.outOfGarages).toBeGreaterThan(50);
    expect(curbStops).toBeGreaterThan(5);
    const t = roads.traffic.stats;
    expect(t.stopsMade).toBe(s.dropOffs + s.pickUps);
    expect(t.stopsMissed).toBeLessThan(0.05 * (t.stopsMade + t.stopsMissed));
  });

  it('parks cars in the car parks by their floor, each by an entrance its driver can drive to, and turns none away for want of a way', () => {
    const { roads, drawn, admitted } = peak();
    const { airport, net } = roads;
    expect(airport.stats.noWay).toBe(0);
    expect(airport.stats.turnedAway).toBe(0);
    expect(airport.stats.longestWait).toBeLessThan(10);
    const intoPark = new Map(airport.parksIn.flatMap((p) => p.ways.map((l) => [l.id, p.park] as const)));
    const outOfPark = new Map(airport.parksOut.flatMap((p) => p.ways.map((l) => [l.id, p.park] as const)));
    let into = 0;
    let out = 0;
    for (const { vehicle, park, from, route } of admitted) {
      if (vehicle.purpose === PURPOSE.toGarage) {
        into += 1;
        expect(intoPark.get(route[route.length - 1]), `vehicle ${vehicle.id} goes to the car park drawn for it`).toBe(park);
        expect(drivable(net, from, route), `vehicle ${vehicle.id}'s way in`).toBe(true);
      } else if (vehicle.purpose === PURPOSE.fromGarage) {
        out += 1;
        expect(outOfPark.get(from), `vehicle ${vehicle.id} comes out of the car park drawn for it`).toBe(park);
      }
    }
    // Every car out of a car park is counted as it is let onto the roads, and every one let on is
    // seen; none goes into one but for a car park drawn for it.
    expect(out).toBe(airport.stats.outOfGarages);
    expect(out).toBeGreaterThan(100);
    expect(into).toBeGreaterThan(100);
    expect(into).toBeLessThanOrEqual(drawn.filter((d) => d.into).length);
    // By floor, the Domestic Garage is 36.9% of the car parks drivers go into and 44.6% of those
    // they come out of, as the map has them; picked by car park alone, it would be one in fourteen
    // and one in twelve, eight standard errors and more off on the draws of a morning. Each draw is
    // its own, so its share of them is its floor's within four standard errors; how near, to a
    // hundredth or so, is the pick's own test below.
    // And those let on are the draws less those still waiting for room where they start, or given
    // up. Where that falls on every car park alike, those let on are a sample of the draws taken
    // without putting back, and the Domestic Garage's share of them is its share of the draws
    // within four standard errors of such a sample: exactly its share where all have come on. A
    // change that turned away a quarter of its drivers in and nobody else's is red, where the band
    // of four standard errors about its floor that this test had at 5dbd869 let half of them go,
    // and the fixed band before that, 0.28 to 0.48, a third (review 3's F38). On this morning a
    // few dozen errands wait a second or so where they start, and none is given up.
    const domestic = parks.find((p) => p.name === 'Domestic Garage')!;
    for (const [list, mapped] of [[airport.parksIn, 0.369], [airport.parksOut, 0.446]] as const) {
      const floor = domestic.size / list.reduce((sum, p) => sum + p.park.size, 0);
      expect(floor).toBeCloseTo(mapped, 3);
      const goingIn = list === airport.parksIn;
      const draws = drawn.filter((d) => d.into === goingIn);
      expect(draws.length).toBeGreaterThan(100);
      const share = draws.filter((d) => d.park === domestic).length / draws.length;
      expect(Math.abs(share - floor), `${share} of ${draws.length} draws, where its floor is ${floor}`).toBeLessThan(4 * Math.sqrt((floor * (1 - floor)) / draws.length));
      const letOn = admitted.filter((a) => a.vehicle.purpose === (goingIn ? PURPOSE.toGarage : PURPOSE.fromGarage));
      const shareOn = letOn.filter((a) => a.park === domestic).length / letOn.length;
      const spread = Math.sqrt((share * (1 - share) * (draws.length - letOn.length)) / ((draws.length - 1) * letOn.length));
      expect(Math.abs(shareOn - share), `${shareOn} of ${letOn.length} let on, where ${share} of ${draws.length} drawn`).toBeLessThanOrEqual(4 * spread);
    }
  });

  it('accounts for every curb stop: made, given up, or still to come, and none lost with a vehicle that leaves', () => {
    const { roads, errands, astray } = peak();
    const t = roads.traffic.stats;
    const toCome = roads.traffic.vehicles.filter((v) => v.stopLink >= 0 && v.stoppedUntil < 0).length;
    expect(t.stopsMade + t.stopsMissed + toCome).toBe(errands.size);
    // A driver who misses a turn on the way to the curb finds another way to it, not straight off the map.
    expect([...astray], 'vehicles going a way that does not pass their stop').toEqual([]);
  });
});

describe('the car park drawn for a trip into one or out of one', () => {
  it('is drawn by its floor: over 20,000 draws each car park has its share of the floor to within four standard errors', () => {
    // Sensitive where the morning's draws are not: four standard errors of 20,000 draws are 0.014
    // of the Domestic Garage's 0.369, and 0.003 of a car park with one draw in a hundred.
    const { airport } = new RoadSim(layout.roads, layout.land.bounds, parks, new Rng(5).fork('roads'));
    const draws = 20000;
    for (const list of [airport.parksIn, airport.parksOut]) {
      const total = list.reduce((sum, p) => sum + p.park.size, 0);
      const counts = new Map<CarParkWays, number>();
      for (let i = 0; i < draws; i += 1) {
        const got = airport.pickPark(list);
        counts.set(got, (counts.get(got) ?? 0) + 1);
      }
      expect([...counts.keys()].every((p) => list.includes(p))).toBe(true);
      for (const p of list) {
        const floor = p.park.size / total;
        expect(Math.abs((counts.get(p) ?? 0) / draws - floor), p.park.name).toBeLessThan(4 * Math.sqrt((floor * (1 - floor)) / draws));
      }
    }
  });
});

describe('vehicles whose start has no room', () => {
  // Every way onto the map the airport's errands come by, and every car park's way out, shut by a
  // lorry standing at its start in each lane, through traffic coming as it would and errands drawn
  // at twenty times the peak's rate for a minute; then the lorries go, and no more errands are
  // drawn. Until then each vehicle waits where it starts, behind any there first, as a driver joins
  // a queue: on the road beyond the map, or in the car park, through traffic and errands in the one
  // queue. As many as `queueBeyond` wait at one place, and more are let go, counted. Turned away at
  // once, errands came and went with how the random draws fell (review 3); and with a queue each,
  // through traffic, let on first every step, took the openings ahead of errands waiting longer,
  // and as many again waited at one start (review 4's F44).
  const seen = once(() => {
    const roads = new RoadSim(layout.roads, layout.land.bounds, parks, new Rng(5).fork('roads'));
    const { airport, through, traffic } = roads;
    const starts = new Set([...airport.ways.map((w) => w.link.id), ...airport.parksOut.flatMap((p) => p.ways.map((l) => l.id))]);
    const lorries: Vehicle[] = [];
    for (const id of starts) {
      for (let lane = 0; lane < roads.net.links[id].lanes; lane += 1) {
        const lorry = traffic.spawn(new Rng(1), 'truck', 0xffffff, id, [], 0)!;
        lorry.stopFor = lorry.stoppedUntil = 1e9;
        lorries.push(lorry);
      }
    }
    /** Vehicles as they were made to start at the starts shut, and as they came on there, by where they start; errands made anywhere else. */
    const made = new Map<number, Vehicle[]>();
    const cameOn = new Map<number, Vehicle[]>();
    let strays = 0;
    const note = (list: Map<number, Vehicle[]>, vehicle: Vehicle): void => {
      if (!starts.has(vehicle.link)) return;
      if (!list.has(vehicle.link)) list.set(vehicle.link, []);
      list.get(vehicle.link)!.push(vehicle);
    };
    const make = traffic.make.bind(traffic);
    traffic.make = (...args: Parameters<RoadTraffic['make']>): Vehicle => {
      const vehicle = make(...args);
      note(made, vehicle);
      return vehicle;
    };
    const enter = traffic.enter.bind(traffic);
    traffic.enter = (vehicle: Vehicle): boolean => {
      const on = enter(vehicle);
      if (on) note(cameOn, vehicle);
      if (on && vehicle.purpose !== PURPOSE.through && !starts.has(vehicle.link)) strays += 1;
      return on;
    };
    let time = 8 * 3600;
    const run = (seconds: number): void => {
      for (const end = time + seconds; time < end; ) {
        time += CONFIG.dt;
        roads.step(CONFIG.dt, time, time);
      }
    };
    airport.scale = 20;
    run(60);
    const shut = {
      made: new Map([...made].map(([link, list]) => [link, [...list]])),
      cameOn: [...cameOn.values()].flat().length,
      waiting: [...starts].map((id) => roads.starts.at(id)),
      letGo: airport.stats.turnedAway + through.backlog,
    };
    airport.scale = 0;
    for (const lorry of lorries) traffic.release(lorry);
    run(240);
    return { airport, shut, cameOn, strays: () => strays };
  });

  it('wait where they start, through traffic and errands in one queue, as many as the most that queue at one place, and the rest are let go', () => {
    const { shut, strays } = seen();
    const most = CONFIG.roadDemand.queueBeyond;
    const madeAt = [...shut.made.values()].map((list) => list.length);
    expect(shut.cameOn).toBe(0);
    expect(Math.max(...madeAt)).toBeGreaterThan(most);
    expect(Math.max(...shut.waiting)).toBe(most);
    expect(shut.waiting.reduce((a, n) => a + n, 0)).toBe(madeAt.reduce((a, n) => a + Math.min(n, most), 0));
    expect(shut.letGo).toBe(madeAt.reduce((a, n) => a + Math.max(0, n - most), 0));
    // Through traffic and errands among the first to wait at one start.
    const mixed = (list: Vehicle[]): boolean => list.slice(0, most).some((v) => v.purpose === PURPOSE.through) && list.slice(0, most).some((v) => v.purpose !== PURPOSE.through);
    expect([...shut.made.values()].some(mixed)).toBe(true);
    expect(strays()).toBe(0);
  });

  it('come on once there is room, the first come first whatever brought them: those that came first while it was shut', () => {
    const { airport, shut, cameOn } = seen();
    expect(airport.waitingNow).toBe(0);
    for (const [link, list] of shut.made) {
      const first = list.slice(0, CONFIG.roadDemand.queueBeyond);
      const came = cameOn.get(link)!.slice(0, first.length);
      expect(came.every((v, i) => v === first[i]), `link ${link}: the first ${first.length} to come on are the first to come`).toBe(true);
    }
    expect(airport.stats.longestWait).toBeGreaterThan(60);
  });
});

describe('a curb stop that cannot be made', () => {
  // Nothing leads onto a road where it comes onto the map: a stop there is on nobody's way.
  const given = once(() => {
    const roads = new RoadSim(layout.roads, layout.land.bounds, parks, new Rng(3).fork('roads'));
    roads.airport.scale = 0;
    const nowhere = roads.net.links.find((l) => l.enters)!;
    let time = 7.5 * 3600;
    const step = (): void => {
      time += CONFIG.dt;
      roads.step(CONFIG.dt, time, time);
    };
    for (let i = 0; i < 120; i += 1) step();
    const vehicle = roads.traffic.vehicles.find((v) => v.link !== nowhere.id)!;
    roads.traffic.planStop(vehicle, nowhere.id, 10, 30);
    while (!vehicle.gone && time < 9 * 3600) step();
    return { roads, vehicle };
  });

  it('is counted as given up once the vehicle leaves the map with it still to make', () => {
    const { roads, vehicle } = given();
    expect(vehicle.gone).toBe(true);
    const t = roads.traffic.stats;
    expect({ made: t.stopsMade, missed: t.stopsMissed }).toEqual({ made: 0, missed: 1 });
  });
});

describe('three streams merging into one lane at once', () => {
  // Three one-lane roads, alike but for their direction, run into one. A car waits at the end of
  // each, 10.0, 10.4 and 10.8 metres short of the join, and the further car has the lower number:
  // close enough that a merge judged with a margin, not to the metre, has each wait for another.
  const ends: [number, number][] = [
    [-100, 0],
    [-70.7, -70.7],
    [-70.7, 70.7],
  ];
  const roads: Roads = {
    nodes: [{ x: 0, y: 0, z: 0 }, ...ends.map(([x, y]) => ({ x, y, z: 0 })), { x: 100, y: 0, z: 0 }],
    edges: [
      ...ends.map(([x, y], k) => ({ a: k + 1, b: 0, pts: [x, y, 0, 0, 0, 0], len: 100, cls: 'primary' as const, lanes: 1, back: 0, speed: 15 })),
      { a: 0, b: 4, pts: [0, 0, 0, 100, 0, 0], len: 100, cls: 'primary', lanes: 1, back: 0, speed: 15 },
    ],
  };
  const net = new RoadNet(roads);
  const traffic = new RoadTraffic(net);
  const out = net.links.find((l) => l.from === 0)!.id;
  const rng = new Rng(1);
  // Spawned furthest first, so that the further a car stands, the lower its number.
  const cars = [10.8, 10.4, 10.0].map((short, k) => {
    const approach = net.links.find((l) => l.from === 3 - k)!;
    const car = traffic.spawn(rng, 'car', 0xffffff, approach.id, [out], 0)!;
    car.s = approach.len - short;
    return car;
  });
  const order: number[] = [];
  let now = 0;
  for (let i = 0; i < 60 / CONFIG.dt; i += 1) {
    now += CONFIG.dt;
    traffic.step(CONFIG.dt, now);
    for (const car of cars) if ((car.link === out || car.gone) && !order.includes(car.id)) order.push(car.id);
  }

  it('lets them through one at a time, in a strict order, rather than have each wait for another', () => {
    const [further, middle, nearest] = cars.map((c) => c.id);
    // To the metre the two nearest are level, and the lower number goes first; the furthest goes last.
    expect(order).toEqual([middle, nearest, further]);
  });
});

describe('the drivers made', () => {
  it('are each as ready to let one out at speed as a draw from a stream of their own: about a third would, and the draws that bring them are as they were', () => {
    // Drawn from the stream that brings them, each driver's courtesy would shift every draw after it:
    // the kinds, ways and times of all who come after, on every run.
    const roads: Roads = { nodes: [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }], edges: [{ a: 0, b: 1, pts: [0, 0, 0, 100, 0, 0], len: 100, cls: 'primary', lanes: 1, back: 0, speed: 15 }] };
    const made = [1, 2].map((seed) => {
      const traffic = new RoadTraffic(new RoadNet(roads), new Rng(seed).fork('drivers'));
      const rng = new Rng(3);
      return Array.from({ length: 3000 }, () => traffic.make(rng, 'car', 0, 0, [], 0));
    });
    expect(made[1].map((v) => v.keenness)).toEqual(made[0].map((v) => v.keenness));
    expect(made[1].map((v) => v.courtesy)).not.toEqual(made[0].map((v) => v.courtesy));
    const { atSpeed } = CONFIG.driving.pullOut;
    for (const drivers of made) {
      // Within four standard errors of the share.
      const share = drivers.filter((v) => v.courtesy < atSpeed).length / drivers.length;
      expect(Math.abs(share - atSpeed)).toBeLessThan(4 * Math.sqrt((atSpeed * (1 - atSpeed)) / drivers.length));
    }
  });
});

describe('road determinism', () => {
  it('gives the same traffic for the same seed, and different traffic for another', () => {
    const a = run(11, 10).checksum();
    const b = run(11, 10).checksum();
    const c = run(12, 10).checksum();
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });
});
