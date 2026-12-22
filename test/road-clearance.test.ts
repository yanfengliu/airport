import { describe, expect, it } from 'vitest';
import { GREEN } from '../src/sim/behaviour/driving/signals.ts';
import { CONFIG } from '../src/sim/config.ts';
import { crossingHolds } from '../src/sim/roads/crossings.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { VehiclePoser } from '../src/sim/roads/pose.ts';
import { RoadTraffic, type Vehicle } from '../src/sim/roads/traffic.ts';
import { RoadShells } from '../tools/visual/road-shell.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { pavementOf } from './helpers/pavement.ts';
import { drawnInside, park, place } from './helpers/road-scenes.ts';
import { outline } from './helpers/small-roads.ts';

const { roads } = loadLayoutFromDisk();
const net = new RoadNet(roads);
const scene = () => ({ net, roads, traffic: new RoadTraffic(net), poser: new VehiclePoser(net), link: (id: number) => id });

/** Put the back of a vehicle on the roads it just left. */
function approach(v: Vehicle, links: number[], lanes = links.map(() => v.lane)): void {
  v.trail = links;
  v.trailLanes = lanes;
  v.trailEntered = [...lanes];
}

/** Compare the near and far meshes even where the inset body check is clear. */
function separate(shells: RoadShells, frame: VehiclePoser, a: Vehicle, b: Vehicle): void {
  const p = frame.pose(a, 1, { x: 0, y: 0, z: 0, heading: 0 });
  const q = frame.pose(b, 1, { x: 0, y: 0, z: 0, heading: 0 });
  if (Math.hypot(p.x - q.x, p.y - q.y) > a.length + b.length) return;
  const result = shells.check({ ...p, vehicle: a }, { ...q, vehicle: b });
  expect(result.near).not.toBe('cross');
  expect(result.far).not.toBe('cross');
}

/** Probe the bodies at 10 Hz, including between steps of the traffic. */
function advance(on: ReturnType<typeof scene>, seconds: number, from = 0, inspect?: (frame: VehiclePoser) => void): void {
  const frame = new VehiclePoser(net);
  for (let t = from + CONFIG.dt; t <= from + seconds; t += CONFIG.dt) {
    on.traffic.step(CONFIG.dt, t);
    for (let i = 1; i <= 5; i++) {
      frame.pose = (v, _share, p) => on.poser.pose(v, i / 5, p);
      const pairs = drawnInside(on.traffic.vehicles, frame);
      expect(pairs.map(([a, b]) => [a.id, b.id]), 'step ending at ' + t).toEqual([]);
      inspect?.(frame);
    }
  }
  expect(on.traffic.stats.missedTurns).toBe(0);
}

describe('the two carriageways of El Camino Real at Millbrae Avenue', () => {
  it.each([3, 4, 5])('clears two through drivers already inside the signals at %i m/s', speed => {
    const on = scene();
    const car = place(on, 'car', [1647, 2215, 1920], 1, 0, speed);
    const suv = place(on, 'suv', [1750, 2304, 1030, 1644, 1031], 1, 0, speed);
    advance(on, 14);
    expect(car.link).toBe(1920);
    expect(suv.routeAt).toBeGreaterThanOrEqual(2);
  });

  it('keeps a truck out when the queue at the exit is one short road further on', () => {
    const on = scene();
    const tail = park(place(on, 'car', [1920], 0, 5, 0));
    const truck = place(on, 'truck', [3032, 1647, 2215, 1920], 1, 0, 0);
    approach(truck, [3031, 3034, 2210]);
    const across = place(on, 'suv', [1750, 2304, 1030, 1644, 1031], 1, 0, 3);
    advance(on, 9);
    expect(truck.link).toBe(3032);
    expect(truck.s).toBeLessThan(net.links[3032].len - net.links[3032].hold);
    expect(across.routeAt).toBeGreaterThanOrEqual(2);
    tail.stoppedUntil = -1;
    advance(on, 10, 9);
    expect(truck.link).toBe(1920);
  });

  it('waits for a trailer still blocking the crossing after its nose leaves the short exit', () => {
    const on = scene();
    const truck = park(place(on, 'truck', [1920], 0, 0.1, 0));
    approach(truck, [2215, 1647, 3032], [0, 1, 1]);
    const across = place(on, 'suv', [1750, 2304, 1030, 1644, 1031], 1, 0, 3);
    advance(on, 8);
    expect(across.link).toBe(1750);
    truck.stoppedUntil = -1;
    advance(on, 14, 8);
    expect(across.routeAt).toBeGreaterThanOrEqual(2);
  });

  it('keeps the next receiving lane open when only one exit lane has filled up', () => {
    const on = scene();
    const tail = park(place(on, 'car', [1920], 0, 5, 0));
    const path = [3032, 1647, 2215, 1920];
    const truck = place(on, 'truck', path, 1, 0, 0);
    const beside = place(on, 'suv', path, 2, 0, 3);
    for (const v of [truck, beside]) approach(v, [3031, 3034, 2210]);
    advance(on, 8);
    expect(truck.link).toBe(3032);
    expect(beside.link).toBe(1920);
    expect(beside.entered).toBe(1);
    tail.stoppedUntil = -1;
    advance(on, 10, 8);
    expect(truck.link).toBe(1920);
  });

  it('takes cars turning right into the two receiving lanes in order', () => {
    const on = scene();
    // Both want the same through lane at Rollins Road, but have
    // 127 m on link 1031 alone to sort into lane after this turn.
    const path = [1832, 1833, 1030, 1644, 1031, 1032, 2300, 2213, 2214, 2301, 1646];
    const a = place(on, 'car', path, 3, 16, 4);
    const b = place(on, 'suv', path, 4, 16, 4);
    const link = net.links[1832];
    const lights = on.traffic.signals.junctions[link.lights];
    lights.at = link.turn;
    lights.since = 0;
    expect([a.laneLo, a.laneHi]).toEqual([3, 4]);
    expect([b.laneLo, b.laneHi]).toEqual([3, 4]);
    const lanes = new Map<number, number>();
    advance(on, 15, 0, () => {
      for (const v of [a, b]) if (v.link === 1030) lanes.set(v.id, v.entered);
    });
    expect([lanes.get(a.id), lanes.get(b.id)]).toEqual([0, 1]);
  });

  it('takes a van and an SUV through a double right side by side, then sorts after the exit', () => {
    // The two full-width bodies clear by 0.21 m. At metre intervals
    // the swept paths gave the van a false claim on the other lane.
    const on = scene(), shells = new RoadShells(roads);
    const path = [1832, 1833, 1030, 1644, 1031, 1032, 2300, 2213, 2214, 2301, 1646];
    const suv = place(on, 'suv', path, 3, 16, 4);
    const van = place(on, 'van', path, 4, 16, 4);
    const link = net.links[1832];
    const lights = on.traffic.signals.junctions[link.lights];
    lights.at = link.turn;
    lights.since = 0;
    const holds = crossingHolds(net, on.traffic.vehicles, () => false);
    expect(holds.has(suv) || holds.has(van)).toBe(false);
    const lanes = new Set<number>();
    advance(on, 15, 0, frame => {
      separate(shells, frame, suv, van);
      for (const v of [suv, van]) if (v.link === 1030) {
        lanes.add(v.lane);
        expect(v.lane).toBe(v.entered);
      }
    });
    expect([...lanes].sort()).toEqual([0, 1]);
    expect(suv.routeAt).toBeGreaterThan(2);
    expect(van.routeAt).toBeGreaterThan(2);
  });

  it.each([[15, 4], [18, 2], [12, 6]])('waits out a wide truck turn before joining its lane at %i m and %i m/s', (at, speed) => {
    const on = scene(), shells = new RoadShells(roads);
    const path = [1832, 1833, 1030, 1644, 1031, 1032, 2300, 2213, 2214, 2301, 1646];
    const van = place(on, 'van', path, 2, at, speed);
    const truck = place(on, 'truck', path, 3, 18, speed);
    const link = net.links[1832];
    const lights = on.traffic.signals.junctions[link.lights];
    lights.at = link.turn;
    lights.since = 0;
    let entry = -1, exit = -1;
    advance(on, 15, 0, frame => {
      if (van.link === 1833) entry = van.entered;
      if (van.link === 1030) exit = van.entered;
      separate(shells, frame, van, truck);
    });
    expect([entry, exit]).toEqual([3, 0]);
  });

  it.each(['shuttle', 'bus', 'truck'] as const)('keeps the whole %s on the pavement through a wide right turn', kind => {
    const on = scene();
    const link = net.links[1832];
    const lights = on.traffic.signals.junctions[link.lights];
    lights.at = link.turn;
    lights.since = 0;
    // The pavement of just this crossing and its approaches.
    const edges = new Set([1832, 1833, 2304, 2305, 1030, 1644].map(id => net.links[id].edge));
    const paved = pavementOf({ ...roads, edges: roads.edges.filter((_, id) => edges.has(id)) });
    const v = place(on, kind, [1832, 1833, 1030, 1644, 1031], 3, 16, 4);
    expect([v.laneLo, v.laneHi]).toEqual([3, 3]);
    let exit = -1, off = 0;
    advance(on, 15, 0, frame => {
      if (v.link === 1030) exit = v.entered;
      if (v.routeAt > 2) return;
      const p = frame.pose(v, 1, { x: 0, y: 0, z: 0, heading: 0 });
      for (const [x, y] of outline(p, v.length, CONFIG.driving.crossing.widths[kind])) off = Math.max(off, paved(x, y));
    });
    expect(exit).toBe(1);
    expect(off).toBe(0);
  });

  it.each(['car', 'truck'] as const)('leaves space for a bus turning from beside a %s into the same lane', kind => {
    const on = scene(), shells = new RoadShells(roads);
    const path = [1832, 1833, 1030, 1644, 1031];
    // The car is in its usual lane. The truck has missed its chance
    // to move over from the kerb. Neither may be sideswiped.
    const outside = place(on, kind, path, 4, 16, 4);
    const bus = place(on, 'bus', path, 3, 16, 4);
    const link = net.links[1832];
    const lights = on.traffic.signals.junctions[link.lights];
    lights.at = link.turn;
    lights.since = 0;
    advance(on, 16, 0, frame => separate(shells, frame, bus, outside));
    for (const v of [bus, outside]) expect(v.routeAt).toBeGreaterThanOrEqual(2);
  });

  it('never swings a truck across a second lane to pass a queue at a red light', () => {
    const on = scene();
    const link = net.links[2192];
    const lights = on.traffic.signals.junctions[link.lights];
    lights.at = (link.turn + 1) % lights.turns.length;
    lights.since = 0;
    const path = [2192, 2193, 2224, 378, 3030];
    park(place(on, 'car', path, 3, 48.15, 0));
    const truck = place(on, 'truck', path, 3, 41.14, 0.35);
    const outside = place(on, 'car', [2192, 2193, 2218, 2216, 2743], 5, 32.48, 9.33);
    advance(on, 3);
    expect(truck.lane).toBe(3);
    expect(outside.s).toBeGreaterThan(truck.s);
  });
});

describe('drivers already moving towards a conflict', () => {
  it('reserves a short two-way road before either turn enters the shared space', () => {
    // Seed 7 at 22:19:49. On the road between a junction and the
    // split each driver used to wait for the rear of the other.
    const on = scene(), shells = new RoadShells(roads);
    const through = place(on, 'car', [2890, 2891, 2893], 0, 8, 6.8);
    const turning = place(on, 'car', [3418, 2892, 2991, 2993, 1764, 1773], 0, 1.35, 5.7);
    approach(through, [2992, 3390, 3375], [0, 1, 1]);
    approach(turning, [3422]);
    through.keenness = 1.018;
    turning.keenness = 1.038;
    advance(on, 16, 0, frame => separate(shells, frame, through, turning));
    expect(through.routeAt).toBeGreaterThanOrEqual(2);
    expect(turning.routeAt).toBeGreaterThanOrEqual(3);
  });

  it('looks through the short fork on Departures before merging into the same lane', () => {
    const on = scene(), shells = new RoadShells(roads);
    const a = place(on, 'car', [2407, 1188, 1199, 1200], 0, 9.5, 8);
    const b = place(on, 'car', [2413, 2795, 1188, 1199, 1200], 0, 84, 10);
    approach(a, [3352, 3347, 3346]);
    approach(b, [2412]);
    advance(on, 9, 0, frame => {
      separate(shells, frame, a, b);
      expect(Math.max(-a.accel, -b.accel)).toBeLessThanOrEqual(CONFIG.driving.merge.brake);
    });
    expect(a.routeAt).toBeGreaterThanOrEqual(2);
    expect(b.routeAt).toBeGreaterThanOrEqual(2);
  });
});

describe('space beyond the line', () => {
  it.each([4, 12])('gives way at the fork on San Mateo Avenue with an SUV %i m along its approach', distance => {
    const on = scene();
    const suv = place(on, 'suv', [2146, 3103, 2144, 2142, 1498], 0, distance, 4);
    const from = net.links[2145];
    const car = place(on, 'car', [2145, 2147, 3547, 3477, 3475], 0, from.len - from.hold - 3, 4.5);
    approach(suv, [3546, 3476]);
    approach(car, [2143, 2141], [1, 1]);
    const order = new Set<number>();
    advance(on, 10, 0, () => {
      for (const v of [suv, car]) if (v.routeAt) order.add(v.id);
    });
    expect([...order]).toEqual(distance === 4 ? [car.id, suv.id] : [suv.id, car.id]);
  });

  it.each([5, 25])('takes turns through the narrow hairpin with a car %i m before the bend', distance => {
    const on = scene();
    const a = place(on, 'car', [3276, 3273, 3275, 2751, 3272], 0, net.links[3276].len - distance, 4);
    const from = net.links[3271];
    const b = place(on, 'car', [3271, 3274, 3277, 2758], 0, from.len - from.hold - 3, 4.5);
    approach(a, [2757]);
    approach(b, [2381, 2869]);
    const order = new Set<number>();
    advance(on, 21, 0, () => {
      for (const v of [a, b]) if (v.routeAt) order.add(v.id);
    });
    expect([...order]).toEqual(distance === 5 ? [a.id, b.id] : [b.id, a.id]);
    for (const v of [a, b]) expect(v.routeAt).toBeGreaterThanOrEqual(2);
  });

  it('stops short of the back of a turning SUV across the Rollins Road signal, then gets through', () => {
    const on = scene();
    const link = net.links[2213];
    const lights = on.traffic.signals.junctions[link.lights];
    lights.at = (link.turn + 1) % lights.turns.length;
    lights.since = 0;
    // The SUV is on the short feeder that leads to the right turn.
    // Its odometer puts its rear past the signal, but it is still
    // several metres short of it on the inside of the bend.
    const suv = park(place(on, 'suv', [2214, 2071, 2785, 2072, 3117, 1282], 4, 6.12, 0));
    approach(suv, [2213, 2300, 1032], [4, 3, 2]);
    const van = place(on, 'van', [2213, 2214, 2301, 1646, 2211, 2815], 4, 30, 6);
    advance(on, 8);
    expect(van.link).toBe(2213);
    expect(van.v).toBeLessThan(0.1);
    suv.stoppedUntil = -1;
    lights.at = link.turn;
    lights.since = 8;
    lights.shows = GREEN;
    advance(on, 6, 8);
    expect(van.link).toBe(2301);
    expect(suv.link).toBe(2071);
  });

  it.each([3, 4, 5])('orders the two right turns into Capuchino Drive at %i m/s', speed => {
    const on = scene();
    const a = place(on, 'suv', [2320, 200, 1452], 1, 36, speed);
    const b = place(on, 'suv', [2320, 200, 1452], 2, 34, speed);
    advance(on, 14);
    expect([a.link, b.link]).not.toContain(2320);
  });

  it('keeps an SUV back when the truck ahead needs the entire short road at San Mateo Avenue', () => {
    // Seed 19 at 07:53:22. A truck has space after the light for
    // itself alone. Its follower would close the road that must
    // empty before the truck can reach the far side of the fork.
    const on = scene();
    const link = net.links[3504];
    const lights = on.traffic.signals.junctions[link.lights];
    lights.at = link.turn;
    lights.since = 0;
    const north = [3103, 2144, 2142, 1498, 2226];
    const south = [3504, 2145, 2147, 3547, 3477];
    const a = place(on, 'car', north, 0, 17, 0);
    const b = place(on, 'taxi', north, 0, 3, 4);
    const c = place(on, 'suv', [2146, ...north], 0, 4, 9);
    const truck = place(on, 'truck', south, 0, 22, 3);
    const suv = place(on, 'suv', [3506, ...south], 0, 6, 2);
    for (const v of [a, b]) approach(v, [2146, 3546, 3476]);
    approach(c, [3546, 3476]);
    approach(truck, [3506, 1989, 1991]);
    approach(suv, [1989, 1991]);
    advance(on, 12);
    expect(suv.link).toBe(link.id);
    expect(suv.s).toBeLessThan(link.len - link.hold);
    advance(on, 53, 12);
    for (const v of [a, b, c, truck, suv]) expect(v.routeAt).toBeGreaterThanOrEqual(3);
  });

  it('leaves the two short approaches at San Mateo Avenue clear when both leaders are still moving', () => {
    // Seed 7 at 12:31:16. Each truck follows a moving car towards a
    // second line. If both follow before there is space for a trailer,
    // the two leaders stop behind the opposite trailers indefinitely.
    const on = scene();
    const link = net.links[3504];
    const lights = on.traffic.signals.junctions[link.lights];
    lights.at = link.turn;
    lights.shows = GREEN;
    lights.since = 0;
    const north = [2146, 3103, 2144, 2142, 1498];
    const south = [3504, 2145, 2147, 3547, 3477];
    const a = place(on, 'car', north, 0, 21.37, 2.6);
    const b = place(on, 'truck', north, 0, 12.55, 1);
    const c = place(on, 'suv', south, 0, 21.85, 2.7);
    const d = place(on, 'truck', south, 0, 7.66, 0);
    d.v = d.pv = 4.9;
    // The backs of the trucks are still over the previous links.
    for (const v of [a, b, c, d]) {
      v.trail = v.link === 2146 ? [3546, 3476] : [3506, 1989, 1991];
      v.trailLanes = v.trail.map(() => 0);
      v.trailEntered = [...v.trailLanes];
    }
    advance(on, 20);
    for (const v of [a, b, c, d]) expect(v.routeAt).toBeGreaterThanOrEqual(2);
    expect(on.traffic.stats.longestStuck).toBeLessThan(15);
  });
});
