import { describe, expect, it } from 'vitest';
import { GREEN } from '../src/sim/behaviour/driving/signals.ts';
import { CONFIG } from '../src/sim/config.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { VehiclePoser } from '../src/sim/roads/pose.ts';
import { RoadTraffic } from '../src/sim/roads/traffic.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { drawnInside, place } from './helpers/road-scenes.ts';

const { roads } = loadLayoutFromDisk();
const net = new RoadNet(roads);
const scene = () => ({ net, roads, traffic: new RoadTraffic(net), poser: new VehiclePoser(net), link: (id: number) => id });

/** Probe the bodies at 10 Hz, including between steps of the traffic. */
function advance(on: ReturnType<typeof scene>, seconds: number): void {
  const frame = new VehiclePoser(net);
  for (let t = CONFIG.dt; t <= seconds; t += CONFIG.dt) {
    on.traffic.step(CONFIG.dt, t);
    for (let i = 1; i <= 5; i++) {
      frame.pose = (v, _share, p) => on.poser.pose(v, i / 5, p);
      const pairs = drawnInside(on.traffic.vehicles, frame);
      expect(pairs.map(([a, b]) => [a.id, b.id]), 'step ending at ' + t).toEqual([]);
    }
  }
  expect(on.traffic.stats.missedTurns).toBe(0);
}

describe('space beyond the line', () => {
  it.each([3, 4, 5])('orders the two right turns into Capuchino Drive at %i m/s', speed => {
    const on = scene();
    const a = place(on, 'suv', [2320, 200, 1452], 1, 36, speed);
    const b = place(on, 'suv', [2320, 200, 1452], 2, 34, speed);
    advance(on, 14);
    expect([a.link, b.link]).not.toContain(2320);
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
