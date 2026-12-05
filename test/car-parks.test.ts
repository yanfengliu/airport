// The car parks the airport's road traffic parks in and comes out of (src/sim/roads/car-parks.ts):
// the lots and multi-storey car parks the map draws inside the airport, each as big as its floor,
// with the roads that stop at it as its ways in and those that start there as its ways out. Every
// way in is reached from every way onto the map, and every way out leads to a way off it.
// Bound: the map as it is. Garages A and G can be driven into and not out of, as their ramps down
// are not in the map, and car parks no road is drawn to are not used (docs/design/car-parks.md).

import { describe, expect, it } from 'vitest';
import { carParks } from '../src/sim/roads/car-parks.ts';
import { RoadSim } from '../src/sim/roads/roads.ts';
import { Rng } from '../src/sim/rng.ts';
import { CONFIG } from '../src/sim/config.ts';
import { twiceArea } from '../src/shared/convex.ts';
import { inPolygon } from '../src/shared/parking.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const parks = carParks(layout);
const { net, airport } = new RoadSim(layout.roads, layout.land.bounds, parks, new Rng(1).fork('roads'));
const named = (list: readonly { park: { name: string } }[]): string[] => list.map((p) => p.park.name).filter(Boolean).sort();

describe('the car parks', () => {
  it('are the lots and multi-storey car parks inside the airport, each as big as its floor', () => {
    const middle = (ring: readonly number[]): [number, number] => {
      let [x, y] = [0, 0];
      for (let i = 0; i < ring.length; i += 2) [x, y] = [x + ring[i], y + ring[i + 1]];
      return [x / (ring.length / 2), y / (ring.length / 2)];
    };
    const inside = (poly: Parameters<typeof inPolygon>[0]): boolean => layout.land.airport.some((a) => inPolygon(a, ...middle(poly.outer)));
    const lots = layout.land.surfaces.filter((s) => s.kind === 'parking' && inside(s.poly));
    const garages = layout.buildings.buildings.filter((b) => b.kind === 'garage' && inside(b.poly));
    expect(parks.length).toBe(lots.length + garages.length);
    expect(parks.length).toBeLessThan(layout.land.surfaces.filter((s) => s.kind === 'parking').length);
    // A garage's floor is its area, less its courtyards, times the storeys its height holds: the
    // Domestic Garage, 10 m high round a courtyard, has three.
    const domestic = parks.find((p) => p.name === 'Domestic Garage')!;
    const area = (ring: readonly number[]): number => Math.abs(twiceArea(ring)) / 2;
    expect(domestic.poly.holes).toHaveLength(1);
    expect(domestic.size).toBeCloseTo((area(domestic.poly.outer) - area(domestic.poly.holes![0])) * Math.round(10 / CONFIG.carParks.storey), 0);
    for (const name of ['Domestic Garage', 'Garage A', 'Garage G', 'SFO Lot D', 'SFO Long-Term Parking', 'SFO Rental Car Center']) expect(parks.map((p) => p.name)).toContain(name);
  });

  it('are reached by every way in from every way onto the map, and left by every way out for a way off it', () => {
    expect(airport.ways.length).toBeGreaterThan(0);
    for (const { park, ways } of airport.parksIn) {
      for (const way of ways) {
        expect(way.exits, `${park.name} way in ${way.id} ends where no road meets it`).toBe(true);
        for (const { link } of airport.ways) expect(net.route(link.id, (l) => l === way), `${park.name} way in ${way.id} from ${link.id}`).not.toBeNull();
      }
    }
    for (const { park, ways } of airport.parksOut) {
      for (const way of ways) {
        expect(way.enters, `${park.name} way out ${way.id} starts where no road joins it`).toBe(true);
        expect(net.route(way.id, airport.out), `${park.name} way out ${way.id}`).not.toBeNull();
      }
    }
  });

  it('are parked in where the roads reach them and come out of where the roads leave them', () => {
    const both = ['Domestic Garage', 'SFO Free Cell Phone Waiting Lot', 'SFO Long-Term Parking', 'SFO Lot D', 'United Airlines East Parking Lot', 'United Airlines Parking', 'West Field Garage'];
    // Garages A and G: their roads reach their decks, 10 to 15 m up, and the ramps down are not drawn.
    expect(named(airport.parksIn)).toEqual([...both, 'Garage A', 'Garage G'].sort());
    expect(named(airport.parksOut)).toEqual(both);
    // The rest of the floor has no road drawn to it, the Rental Car Center's and the long-term garages' among it.
    const used = new Set([...airport.parksIn, ...airport.parksOut].map((p) => p.park));
    const unused = parks.filter((p) => !used.has(p));
    for (const name of ['SFO Rental Car Center', 'SFO Long-Term Parking Garage #1', 'SFO Long-Term Parking Garage #2']) expect(unused.map((p) => p.name)).toContain(name);
  });

  it('where there are none the roads reach, leave those who would park with no way to go, counted as such', () => {
    const none = new RoadSim(layout.roads, layout.land.bounds, [], new Rng(1).fork('roads'));
    for (let time = 8 * 3600; time < 8 * 3600 + 120; time += CONFIG.dt) none.step(CONFIG.dt, time, time);
    expect(none.airport.parksIn).toEqual([]);
    expect(none.airport.stats.noWay).toBeGreaterThan(5);
    expect(none.airport.stats.intoGarages + none.airport.stats.outOfGarages).toBe(0);
    expect(none.airport.stats.dropOffs + none.airport.stats.pickUps + none.traffic.vehicles.length).toBeGreaterThan(0);
  });
});
