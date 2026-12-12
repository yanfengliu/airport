import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { PURPOSE } from '../src/sim/roads/airport.ts';
import type { Vehicle } from '../src/sim/roads/traffic.ts';
import { Sim } from '../src/sim/sim.ts';
import { CURB_FLOW, ROLE } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('boards successive whole parties up to the seats on a bus or shuttle and waits for the last bags', () => {
  const layout = loadLayoutFromDisk();
  const sim = new Sim(layout, { seed: 7, startTime: 0, visitsPerDay: 0, roads: true, people: true });
  const roads = sim.roads!;
  roads.airport.scale = roads.through.scale = 0;
  const { people, curbWalks, plan } = sim.terminals!;
  const cfg = CONFIG.curbDropOff;
  const rng = new Rng(8);

  // An Arrivals door with room for a taxi nearby and a bus beyond walking range.
  const curbs = roads.airport.curbLinks('arrivals');
  const door = curbWalks.doors.find((d) => d.door.floor === 'arrivals' && curbs.some(({ link, from, to }) =>
    link.edge === plan.curbDecks.sidewalks[d.stripIndex].edge && link.from === layout.roads.edges[link.edge].a &&
    d.stripS >= from + 10 && d.stripS + 102 < to,
  ))!;
  const { link, lo, hi } = curbs.find((c) => c.link.edge === plan.curbDecks.sidewalks[door.stripIndex].edge)!;

  function stop(kind: 'taxi' | 'bus' | 'shuttle' | 'van', ahead: number) {
    const v = roads.traffic.make(rng, kind, 0, link.id, [], 6);
    v.purpose = PURPOSE.pickUp;
    roads.traffic.planStop(v, link.id, door.stripS + ahead, 120, [lo, hi]);
    expect(roads.traffic.enter(v)).toBe(true);
    const start = sim.time;
    while (v.stoppedUntil < 0 && sim.time - start < 60) sim.step();
    expect(v.stoppedUntil).toBeGreaterThan(sim.time);
    return v;
  }

  function walk(size: number, bags: boolean, vehicleId: number) {
    const route = curbWalks.outwardRoute(door, rng, bags, size);
    expect(route.vehicleId).toBe(vehicleId);
    const party = people.add(ROLE.passenger, door.floorIdx, door.cx, door.cy, 1.25, 0, 0, size);
    people.luggage[party] = Number(bags);
    curbWalks.bindPerson(party, vehicleId, 'pickUp', sim.time);
    expect(curbWalks.vehicleFor(party)).toBe(vehicleId);
    people.followCurb(party, route.points, CURB_FLOW.leaving);
    return party;
  }

  function waitForBags(party: number, bus: Vehicle) {
    const before = curbWalks.stats.bagsLoaded;
    const start = sim.time;
    while (curbWalks.vehicleFor(party) === bus.id && sim.time - start < cfg.maxPickUpHold) {
      expect(bus.stoppedUntil).toBeGreaterThan(sim.time);
      sim.step();
    }
    expect(curbWalks.vehicleFor(party)).toBe(-1);
    expect(curbWalks.stats.bagsLoaded - before).toBe(1);
    sim.run(5);
  }

  for (const kind of ['bus', 'shuttle'] as const) {
    const taxi = stop('taxi', 26);
    const bus = stop(kind, 5);
    waitForBags(walk(3, true, bus.id), bus);
    expect(bus.stoppedUntil).toBeGreaterThan(sim.time);

    // The taxi is still unclaimed. Keep taking groups at the nearer bus until only one seat remains.
    const seats = kind === 'bus' ? 40 : 14;
    for (let n = 3; n < seats - 1; n += 2) {
      walk(2, false, bus.id);
      sim.run(1);
    }
    walk(2, false, taxi.id);
    const last = walk(1, true, bus.id);
    expect(curbWalks.outwardRoute(door, rng, false, 1).toVehicle).toBe(false);
    waitForBags(last, bus);
    expect(bus.stoppedUntil).toBe(-1);
    sim.run(60);
  }

  // An underfilled bus leaves on time even when no other party comes to the door.
  const bus = stop('bus', 5);
  walk(1, false, bus.id);
  sim.run(cfg.maxPickUpHold - cfg.pickUpMargin);
  expect(bus.stoppedUntil).toBeGreaterThan(sim.time);
  expect(curbWalks.outwardRoute(door, rng, false, 1).toVehicle).toBe(false);
  sim.run(cfg.driveOffDelay + CONFIG.dt);
  expect(bus.stoppedUntil).toBe(-1);

  // Even though the bus is still accepting groups, nobody can board it from
  // this far away. Both parties can reach the van beside them instead.
  sim.run(60);
  const distant = stop('bus', 100);
  const van = stop('van', 5);
  walk(2, false, van.id);
  expect(distant.stoppedUntil).toBeGreaterThan(sim.time);
  walk(2, false, van.id);
});
