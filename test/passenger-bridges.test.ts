// The settled aircraft's door, rather than the podium, is the boarding accounting boundary.
import { expect, it } from 'vitest';
import { BRIDGE_TRAVEL_SECONDS, bridgeLines, dockedWalkway, type WalkwayPoint } from '../src/shared/jet-bridge.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { Sim } from '../src/sim/sim.ts';
import { BRIDGE_FLOW } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const lines = new Map(bridgeLines(layout).map((line) => [line.stand, line]));
const distance = (p: WalkwayPoint, x: number, y: number, h: number) => Math.hypot(x - p.x, y - p.y, h - p.height);

it('walks the docked bridge both ways, hands arrivals and connections back to the terminal, and credits boarding at the aircraft door', () => {
  const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true });
  const t = sim.terminals!, p = t.people;
  const original = p.events!.bridgeEnded!;
  let boarded = 0, arrived = 0, customs = 0, connections = 0, sloping = 0;
  const active = new Map<number, { serial: number; direction: number; visit: Visit }>();
  const start = p.followBridge.bind(p);
  p.followBridge = (person, points, direction, transfer) => {
    const visit = t.bridges.flightOf(person)!;
    const aircraft = sim.airside.byIdMap.get(visit.aircraft)!;
    expect(aircraft.phase).toBe('parked');
    expect(visit.doorsClosed).toBe(false);
    const walk = dockedWalkway(lines.get(visit.stand)!, aircraft);
    const before = visit.boarded;
    expect(p.canEnterBridge(points, direction), visit.stand + ' enters a clear passage').toBe(true);
    start(person, points, direction, transfer);
    active.set(person, { serial: p.serial[person], direction, visit });
    expect(p.cell[person]).toBe(-1);
    expect(p.bridge[person]).toBe(direction);
    expect(visit.boarded).toBe(before);
    if (direction === BRIDGE_FLOW.arriving) expect(distance(walk.at(-1)!, p.x[person], p.y[person], p.h[person])).toBeLessThan(0.001);
  };
  p.events!.bridgeEnded = (person, direction) => {
    const seen = active.get(person)!;
    expect(seen.serial).toBe(p.serial[person]);
    expect(seen.direction).toBe(direction);
    active.delete(person);
    const visit = seen.visit;
    const before = visit.boarded, size = p.size[person];
    const aircraft = sim.airside.byIdMap.get(visit.aircraft)!;
    expect(aircraft.phase).toBe('parked');
    expect(visit.doorsClosed).toBe(false);
    if (direction === BRIDGE_FLOW.boarding) {
      const door = dockedWalkway(lines.get(visit.stand)!, aircraft).at(-1)!;
      expect(distance(door, p.x[person], p.y[person], p.h[person])).toBeLessThan(0.001);
      boarded += size;
    } else {
      expect(p.cell[person]).toBeGreaterThanOrEqual(0);
      expect(p.h[person]).toBeCloseTo(7.2);
      arrived += size;
      if (visit.rotation.customs) customs += size;
      if (p.visit[person] !== visit.id) connections += size;
    }
    original(person, direction);
    expect(visit.boarded - before).toBe(direction === BRIDGE_FLOW.boarding ? size : 0);
    expect(Boolean(p.alive[person])).toBe(direction === BRIDGE_FLOW.arriving);
  };
  for (let sec = 0; sec < 20 * 60; sec++) {
    sim.run(1);
    if (sec % 5) continue;
    for (const [id, party] of active) {
      expect(p.cell[id]).toBe(-1);
      if (p.h[id] < 6.8 && p.h[id] > 5.8) sloping++;
      expect(party.visit.doorsClosed).toBe(false);
    }
  }
  expect(Math.min(boarded, arrived, customs, connections, sloping)).toBeGreaterThan(0);
  const here = t.audit();
  expect(t.stats.arriving.created).toBe(t.stats.arriving.left + here.arrivingHere);
  const dep = t.stats.departing;
  expect(dep.created).toBe(dep.boarded + dep.missed + dep.cancelled + here.departingHere + here.departingRiding);
});

/** The flight is past ETD and the stand crews finished well before the final party boarded. */
function makeOverdue(visit: Visit, now: number): void {
  visit.std = visit.etd = now - 10;
  visit.onBlockAt = Math.min(visit.onBlockAt, now - 4 * 3600);
  for (const job of Object.values(visit.service!.jobs)) {
    job.crew ??= 0;
    job.endsAt = now - 3 * 3600;
    job.startsAt = job.endsAt - job.duration;
  }
}

it('keeps an overdue aircraft docked for its final passenger and parked until the bridge has retracted', () => {
  const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true });
  const t = sim.terminals!, p = t.people;
  let person = -1;
  for (let seconds = 0; seconds < 900 && person < 0; seconds++) {
    sim.run(1);
    person = p.bridge.indexOf(BRIDGE_FLOW.boarding);
  }
  expect(person).toBeGreaterThanOrEqual(0);
  const visit = t.bridges.flightOf(person)!;
  const serial = p.serial[person], size = p.size[person], before = visit.boarded;
  // This accepted party is still outside the cabin as the last-call cutoff passes.
  const aircraft = sim.airside.byIdMap.get(visit.aircraft)!;
  makeOverdue(visit, sim.time);
  for (let k = 0; k < 480 && !visit.doorsClosed; k++) {
    sim.step();
    expect(aircraft.phase).toBe('parked');
    if (p.alive[person] && p.serial[person] === serial && t.bridges.flightOf(person) === visit) {
      expect(visit.doorsClosed).toBe(false);
    }
  }
  expect(visit.doorsClosed).toBe(true);
  expect(visit.boarded).toBeGreaterThanOrEqual(before + size);
  expect(t.bridges.occupied(visit)).toBe(false);
  expect(t.bridges.flightOf(person)).not.toBe(visit);
  expect(visit.doorsClosedAt).toBe(sim.time);
  expect(visit.doorsClosedAt).toBeGreaterThan(visit.etd);
  sim.run(BRIDGE_TRAVEL_SECONDS - 0.5);
  expect(aircraft.phase).toBe('parked');
  // Off as soon as the bridge is back and nothing else holds it. Its bags do, while the ramp still
  // loads them or takes some off, and the ground may refuse the push, which it says: neither is
  // this test's, and which flight is found first turns on the whole morning before it (of eight
  // mornings tried on 8 December, four waited for their bags, from 20 s to ten minutes; until
  // then the test took it that none did, and passed or failed by the flight it happened on).
  let unheld = 0;
  for (let k = 0; k < 3600 && aircraft.phase === 'parked'; k++) {
    sim.step();
    if (aircraft.phase !== 'parked') break;
    const bags = visit.baggagePending || sim.time < (visit.baggageUnloadUntil ?? -Infinity) || sim.time < (visit.baggageOffloadUntil ?? -Infinity);
    if (!bags && !aircraft.refusal) unheld += 1;
  }
  // The steps in which the last hold lets go and the push is asked for, and no more.
  expect(unheld).toBeLessThanOrEqual(6);
  expect(aircraft.phase).toBe('pushback');
  expect(visit.offBlockAt - visit.doorsClosedAt).toBeGreaterThanOrEqual(BRIDGE_TRAVEL_SECONDS);
});

it('applies the same bridge retraction time with aggregate passengers and releases a ready remote stand immediately', () => {
  const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: false });
  const parked = sim.airside.aircraft.filter((plane) => plane.phase === 'parked');
  const at = (contact: boolean) => parked.find((plane) => sim.airside.net.stands.get(plane.visit.stand)!.contact === contact)!;
  const gate = at(true), remote = at(false);
  for (const { visit } of [gate, remote]) {
    makeOverdue(visit, sim.time);
    visit.boarded = visit.rotation.paxOut;
    visit.deplaned = visit.rotation.paxIn;
  }
  sim.step();
  expect(gate.visit.doorsClosedAt).toBe(sim.time);
  expect(remote.visit.offBlockAt).toBe(remote.visit.doorsClosedAt);
  expect(remote.phase).toBe('pushback');
  sim.run(BRIDGE_TRAVEL_SECONDS - 0.5);
  expect(gate.phase).toBe('parked');
  sim.step();
  expect(gate.phase).toBe('pushback');
  expect(gate.visit.offBlockAt - gate.visit.doorsClosedAt).toBe(BRIDGE_TRAVEL_SECONDS);
});
