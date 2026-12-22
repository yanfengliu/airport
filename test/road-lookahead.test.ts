import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { crossingHolds } from '../src/sim/roads/crossings.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { RoadTraffic } from '../src/sim/roads/traffic.ts';
import { lightsAt, roadsOf } from './helpers/small-roads.ts';

it('sees an amber line on the last link in range, even when the road is split into many pieces', () => {
  const pieces = CONFIG.driving.trail - 1;
  const split = Array.from({ length: pieces }, (_, i) => -26 - 2 * (pieces - 1 - i));
  const x = [-120, ...split, 0, 80];
  const roads = roadsOf(x.slice(1).map((end, i) => ({ pts: [[x[i], 0], [end, 0]], back: 0 })), 16);
  lightsAt(roads, [[0, 0]]);
  const net = new RoadNet(roads);
  const first = net.links[0], line = net.links[pieces];
  expect(line.signal).toBe(true);
  const car = new RoadTraffic(net).make(new Rng(1), 'car', 0, first.id, net.links.slice(1).map(l => l.id), 16);
  car.s = first.len - 4.25;
  const seen: number[][] = [];
  const check = () => crossingHolds(net, [car], (v, link, distance) => {
    expect(v).toBe(car);
    seen.push([link.id, distance]);
    return true;
  });
  check();
  expect(seen).toEqual([[line.id, 4.25 - split[0] - line.hold]]);
  // Check the same approach while standing a long way back, then
  // moving again. A map of possible lines must not cache a decision.
  seen.length = 0;
  car.v = 0;
  check();
  expect(seen).toHaveLength(0);
  car.v = 16;
  check();
  expect(seen).toHaveLength(1);
});
