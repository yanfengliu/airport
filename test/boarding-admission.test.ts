// Regressions at the boundary between booked outbound service and the physical cabin.
import { expect, it } from 'vitest';
import { BRIDGE_TRAVEL_SECONDS } from '../src/shared/jet-bridge.ts';
import { NOT_YET } from '../src/sim/airside/flights.ts';
import { Sim } from '../src/sim/sim.ts';
import { ACT, BRIDGE_FLOW } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const start = 8 * 3600;

it('cancels the outbound B20 customers and bags, then unloads the late inbound and releases the empty aircraft', () => {
  const sim = new Sim(layout, { seed: 7, startTime: start, people: true });
  const t = sim.terminals!, air = sim.airside;
  const visit = [...air.book.visits.values()].find((v) => v.stand === 'B20' && v.rotation.paxIn > 100 && v.state === 'scheduled' && t['partiesOf'].get(v.id)?.size)!;
  const bookings = [...t['partiesOf'].get(visit.id)!].reduce((n, person) => n + t.people.size[person], 0);
  const bags = t.acceptedBagsFor(visit.id);
  visit.std = start - 4 * 3600 - 1;
  t['manageBoarding'](start);
  expect(visit.outboundCancelled).toBe(true);
  expect(visit.doorsClosedAt).toBe(NOT_YET);
  expect(t.stats.departing.cancelled).toBe(bookings);
  expect(t.stats.bags.returned).toBe(bags);
  expect(air.book.departuresBoard(start, Infinity).find((row) => row.visit === visit.id)?.status).toBe('Cancelled');

  // Deliver the delayed inbound to its assigned stand without replaying four hours of air traffic.
  const plane = air['create'](visit);
  visit.onBlockAt = sim.time;
  expect(plane.startParked(air['svc'])).toBe(true);
  let offAtSill = 0;
  const follow = t.people.followBridge.bind(t.people);
  t.people.followBridge = (person, path, direction, transfer) => {
    if (direction === BRIDGE_FLOW.arriving && t.bridges.flightOf(person) === visit) offAtSill += t.people.size[person];
    follow(person, path, direction, transfer);
  };
  while (sim.time < start + 800 && (visit.service?.jobs.cleaning.crew == null || t.bridges.occupied(visit))) sim.step();
  expect(offAtSill).toBe(visit.rotation.paxIn);
  expect(visit.deplaned).toBe(visit.rotation.paxIn);
  expect(visit.service!.jobs.cleaning.status).toBe('working');
  expect(visit.doorsClosed).toBe(false);
  expect(visit.boardingOpen).toBe(false);
  // The crews have been dispatched; shorten the remaining service and minimum stand times.
  visit.etd = sim.time - 1;
  visit.onBlockAt -= 4 * 3600;
  for (const job of Object.values(visit.service!.jobs)) {
    expect(job.crew).not.toBeNull();
    job.endsAt = sim.time;
  }
  // The outbound service was cancelled, but this aircraft still arrived carrying people's bags.
  const unloadedAt = visit.baggageUnloadUntil!;
  expect(unloadedAt).toBeGreaterThan(sim.time);
  expect(unloadedAt).toBeLessThan(start + 1800);
  sim.run(unloadedAt - sim.time - 1);
  expect(visit.offBlockAt).toBe(NOT_YET);
  sim.run(BRIDGE_TRAVEL_SECONDS + 60);
  expect(visit.offBlockAt).toBeGreaterThanOrEqual(unloadedAt);
  expect(visit.boarded).toBe(0);
  expect(visit.offBlockAt - visit.doorsClosedAt).toBeGreaterThanOrEqual(BRIDGE_TRAVEL_SECONDS);
  expect(visit.offBlockAt).toBeLessThanOrEqual(sim.time);
});

// Seed 6 has both E3 and C5 parked with docked bridges at 08:00.
const pairedGates = { seed: 6, startTime: start, people: true };

it('accepts a scan completed a quarter second before cutoff while the party is walking out of the scanner', () => {
  const sim = new Sim(layout, pairedGates);
  const t = sim.terminals!, p = t.people;
  const visit = sim.airside.aircraft.find((a) => a.phase === 'parked' && t.bridges.side(a.visit) && a.visit.stand === 'E3')?.visit
    ?? sim.airside.aircraft.find((a) => a.phase === 'parked' && t.bridges.side(a.visit) && t.plan.holdroom.has(a.visit.stand))?.visit;
  expect(visit).toBeDefined();
  const gate = t.plan.holdroom.get(visit!.stand)!, queue = t.queues.get(gate.id)!;
  visit!.boardingOpen = true;
  t['boarding'].add(visit!.id);
  const first = queue.servers[0];
  // The readers face the door, the glass a metre ahead: the way out is half a metre, longer than a
  // quarter second's walk, so the party is still on it at the cutoff.
  expect(Math.hypot(first.exitX - first.x, first.exitY - first.y)).toBeCloseTo(0.5);
  const person = t['addParty'](1, FLOOR.airside, first.x, first.y, 1, visit!);
  t['atGate'](person, visit!);
  queue.setOpen(queue.servers.length);
  // The people and the lines are stepped by hand here, so nobody is brought to the readers: they are taken as staffed.
  for (const s of queue.servers) s.attended = true;
  let now = start;
  while (now < start + 120 && !queue.servers.some((s) => s.serving === person)) {
    now += 0.5;
    p.step(now, 0.5, person, p.capacity);
    p.stepQueues(now);
  }
  const scanner = queue.servers.find((s) => s.serving === person)!;
  // Called from the line, the party walks to the reader: a scan ends only once they are there.
  while (!scanner.arrived || now + 0.5 < scanner.until) {
    now += 0.5;
    p.step(now, 0.5, person, p.capacity);
    p.stepQueues(now);
  }
  expect(scanner.serving).toBe(person);
  expect(scanner.arrived).toBe(true);
  expect(scanner.reader!.acceptedAt).toBe(-Infinity);
  const cutoff = scanner.until + 0.25;
  visit!.etd = cutoff + 120;
  const boarded = visit!.boarded;
  // This simulation tick observes the scan and cutoff together; its scanner finished first.
  t['nextHousekeeping'] = cutoff;
  t.step(cutoff, 0.5);
  expect(p.act[person]).toBe(ACT.exit);
  expect(t.bridges.flightOf(person)).toBe(visit);
  expect(scanner.reader!.acceptedAt).toBe(cutoff - 0.25);
  expect(visit!.doorsClosed).toBe(false);
  expect(visit!.boarded).toBe(boarded);
  let crossed = false;
  for (let step = 1; step < 500 && visit!.boarded === boarded; step++) {
    t.step(cutoff + step * 0.5, 0.5);
    crossed ||= p.bridge[person] === BRIDGE_FLOW.boarding;
  }
  expect(crossed).toBe(true);
  expect(visit!.boarded).toBe(boarded + 1);
});

it('never signals a successful scan on or beyond the cutoff, or at the wrong gate', () => {
  const sim = new Sim(layout, pairedGates);
  const t = sim.terminals!;
  const visit = sim.airside.aircraft.find((a) => a.phase === 'parked' && t.bridges.side(a.visit) && a.visit.stand === 'E3')?.visit
    ?? sim.airside.aircraft.find((a) => a.phase === 'parked' && t.bridges.side(a.visit) && t.plan.holdroom.has(a.visit.stand))?.visit;
  expect(visit).toBeDefined();
  visit!.boardingOpen = true;
  visit!.etd = start + 120;
  const wrong = visit!.stand === 'B21' ? 'C5' : 'B21';
  for (const [stand, instant] of [[visit!.stand, start], [visit!.stand, start + 0.25], [wrong, start - 1]] as const) {
    const gate = t.plan.holdroom.get(stand)!, queue = t.queues.get(gate.id)!;
    const s = queue.servers[0], person = t['addParty'](1, FLOOR.airside, s.x, s.y, 1, visit!);
    const q = t['placeByQueue'].indexOf(gate);
    expect(t.people.queueAt(q)).toBe(queue);
    s.until = instant;
    t['onServed'](person, q, 0);
    expect(s.reader!.acceptedAt).toBe(-Infinity);
    expect(t.bridges.flightOf(person)).toBeUndefined();
  }
});

it('leaves the recent C5 warm-start arrival at the entrance and requires time for a gate scan and bridge crossing after cabin release', () => {
  const sim = new Sim(layout, pairedGates);
  const t = sim.terminals!, p = t.people;
  const v = sim.airside.aircraft.find((a) => a.visit.stand === 'C5')!.visit;
  v.etd = start + 600;
  const boarded = v.boarded;
  const parties = t['partiesOf'].get(v.id)!;
  function place(secondsAgo: number): number {
    const before = new Set(parties);
    t['spawnDeparting'](v, 1, 0, secondsAgo);
    return [...parties].find((id) => !before.has(id)) ?? -1;
  }
  const recent = place(16.69);
  expect(recent).toBeGreaterThanOrEqual(0);
  expect(p.floor[recent]).not.toBe(FLOOR.airside);
  expect(v.boarded).toBe(boarded);
  v.service!.jobs.cleaning.endsAt = start - 2;
  const atGate = place(7200);
  expect(atGate).toBeGreaterThanOrEqual(0);
  expect(p.floor[atGate]).toBe(FLOOR.airside);
  expect(v.boarded).toBe(boarded);
  v.service!.jobs.cleaning.endsAt = start - 1800;
  expect(place(7200)).toBe(-1);
  expect(v.boarded).toBe(boarded + 1);
});
