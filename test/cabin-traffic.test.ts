import { expect, it } from 'vitest';
import type { Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { cabinExit } from '../src/sim/terminal/cabin-exit.ts';
import { BoardingCabin, LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';

it('uses free time at the bin without retrieving a case through the last passenger in that row', () => {
  const visit = { rotation: { type: 'A320', paxIn: AIRCRAFT.A320.seats }, deplaned: 0 } as Visit;
  const cfg = CONFIG.turnaround.cabin;
  let serial = 0;
  const sim = (seconds: number) => new LandingCabin(visit, 1, { due: 80, seconds },
    new Rng(701), () => 1, () => ++serial).parties.map(p => p.travellers[0]);
  const fast = sim(1.5), spaced = sim(12);
  const bags: number[] = [];
  let neighbours = 0;
  for (const [i, rider] of fast.entries()) {
    const { bagTime, freeAt, route } = rider;
    expect(!!bagTime).toBe(!!spaced[i].bagTime);
    if (!bagTime) continue;
    bags.push(bagTime);
    expect(bagTime).toBeGreaterThanOrEqual(3);
    expect(spaced[i].bagTime).toBeGreaterThanOrEqual(bagTime - 1e-6);
    expect(spaced[i].bagTime).toBeLessThanOrEqual(9);
    const previous = fast[i-1];
    // A roller can occupy 93 cm of file and the traveller can move
    // 55 cm along it while reaching. At 78 cm pitch this includes
    // the person at the previous row, even across the aisle.
    if (previous && route.length - previous.route.length < 1.48) {
      if (previous.route.seat.row !== route.seat.row) neighbours++;
      expect(freeAt - bagTime - previous.freeAt).toBeGreaterThanOrEqual(cfg.rowSpacing / cfg.shuffle - 1e-6);
    }
  }
  expect(neighbours).toBeGreaterThan(5);
  expect(Math.min(...bags)).toBeLessThan(4);
  expect(Math.max(...bags)).toBeGreaterThan(6);
  expect(spaced.some((p, i) => p.bagTime - fast[i].bagTime > 1)).toBe(true);
});

it.each(Object.values(AIRCRAFT))('passes a full $id cabin through one recycled walking slot without losing a passenger', type => {
  const rotation = { type: type.id, paxIn: type.seats, paxOut: type.seats };
  const visit = { id: 51, rotation, deplaned: 0 } as Visit;
  const r = new Rng(7), people = new People(1, [], () => 0);
  const door = cabinExit(visit, 30, r);
  const reserve = () => people.reserveSerial();
  const inbound = new LandingCabin(visit, 1, door, r.fork('arrival'), () => 1 + r.int(4), reserve);
  expect(people.count).toBe(0);
  const arrivals = new Set<number>();
  const assigned = new Set<string>();
  const due = door.due, second = inbound.parties[1].due;
  while (Number.isFinite(door.due)) {
    const party = inbound.release(door, door.due + (arrivals.size ? 0 : 9));
    if (!arrivals.size) {
      expect(party.due).toBe(due);
      expect(door.due).toBe(second + 9);
    }
    const id = people.add(ROLE.passenger, 0, 1, 1, 1, 0, 0, party.size, party.serial);
    expect(id).toBe(0);
    arrivals.add(people.serial[id]);
    for (const rider of party.travellers) assigned.add(rider.route.seat.label);
    people.remove(id);
  }
  expect(arrivals.size).toBe(inbound.parties.length);
  expect(assigned.size).toBe(type.seats);
  expect(people.count).toBe(0);

  const outbound = new BoardingCabin(visit, -1, r.fork('departure'));
  outbound.seated(3, reserve);
  let pressure = 0, stationary = 0, issued = 3, fastest = 0;
  for (let now = 0; now < 6 * 3600 && outbound.settled < type.seats; now += CONFIG.dt) {
    if (issued < type.seats && outbound.room >= 0.5) {
      const id = people.add(ROLE.passenger, 0, 1, 1, 1.2, 1, 0);
      expect(arrivals.has(people.serial[id])).toBe(false);
      // Alternate bags with unencumbered passengers. At exactly 76 cm pitch
      // a file consisting entirely of trailing bags can stop 5 cm past the
      // sill. A person without a bag can come to a stop on the bridge itself.
      people.cabinLuggage[id] = issued % 2;
      outbound.admit(people, id);
      outbound.receive(people, id);
      people.remove(id);
      issued++;
    }
    outbound.advance(now, CONFIG.dt);
    if (outbound.room < 0) pressure++;
    const tail = outbound.passengers.at(-1)!;
    if (tail.distance === tail.previous && tail.distance < tail.route.length) stationary++;
    fastest = Math.max(fastest, (tail.distance - tail.previous) / CONFIG.dt);
  }
  expect(outbound.settled).toBe(type.seats);
  expect(pressure).toBeGreaterThan(0);
  expect(stationary).toBeGreaterThan(0);
  expect(fastest).toBeCloseTo(CONFIG.turnaround.cabin.aisleSpeed, 6);
  expect(new Set(outbound.passengers.map(p => p.party.serial)).size).toBe(type.seats);
  expect(new Set(outbound.passengers.map(p => p.route.seat.label))).toEqual(assigned);
});
