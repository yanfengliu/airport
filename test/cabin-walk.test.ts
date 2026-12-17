import { expect, it } from 'vitest';
import { PeopleLayer, CHILD } from '../src/render/dynamic/people-layer.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { BoardingCabin, LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { cabinWalk, type OpenCabin } from '../src/sim/terminal/cabin-walk.ts';
import { BRIDGE_FLOW, People, ROLE } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const models = loadModelsFromDisk(['traveller-92f20c', CHILD, 'spinner-suitcase-1a55f1']);
const type = AIRCRAFT.A320, room = cabinOf(type);
const path = [9, 0.6, 0].map(d => ({ x: room.door, y: room.radius + d, height: room.decks[0].floor }));

for (const size of [1, 2, 3, 4]) for (const inbound of [true, false]) {
  it(`draws all ${size} members exactly once throughout an interpolated ${inbound ? 'arrival' : 'departure'}`, () => {
    const r = new Rng(42);
    const people = new People(2, [], () => 0);
    const visit = { id: 1, rotation: { type: type.id, paxIn: size, paxOut: size }, deplaned: 0 } as Visit;
    const plane = new Aircraft(3, visit, type, AIRLINES[0]);
    const cabin: OpenCabin = { plane, level: 0 };
    const layer = new PeopleLayer(256, models);
    layer.floors = [false, false, false];
    const door = { due: 0, seconds: 2 };
    const arrive = new LandingCabin(visit, 1, door, r, () => size, () => people.reserveSerial());
    const board = new BoardingCabin(visit, 1, r);
    const party = arrive.release(door, 0);
    const id = people.add(ROLE.passenger, 1, 0, 0, 1.25, 4, 0, size, party.serial);
    people.cabinLuggage[id] = 1;
    if (inbound) {
      cabin.inbound = arrive;
      party.person = id;
    } else {
      cabin.outbound = board;
      board.admit(people, id);
    }
    people.followBridge(id, path, inbound ? BRIDGE_FLOW.arriving : BRIDGE_FLOW.boarding);
    let crossing = 0, moved = 0;
    for (let now = 0.5; now <= 14; now += 0.5) {
      people.step(now, 0.5, 0, 1);
      if (!people.bridge[id]) {
        if (inbound) break;
        if (people.alive[id]) {
          board.receive(people, id);
          people.remove(id);
        }
        board.advance(now, 0.5);
      }
      for (const alpha of [0, 0.1, 0.35, 0.66, 0.98, 1]) {
        const time = now - 0.5 + alpha * 0.5;
        let inside = 0;
        cabinWalk(cabin, people, time, alpha, p => { inside++; if (p.distance > 0.01) moved++; });
        if (inside && inside < size) crossing++;
        layer.update(people, alpha, 10, room.door, 0, time, cabin);
        const seen = layer.drawnPeople(), bags = layer.drawnBags();
        expect(seen.count, String(now) + '/' + alpha).toBe(size);
        expect(new Set(seen.serial.slice(0, size))).toEqual(new Set([party.serial]));
        expect(bags.count).toBe(1);
        expect(bags.id[0]).toBe(-(party.serial * 8 + 1));
      }
    }
    if (size > 1) expect(crossing).toBeGreaterThan(0);
    if (!inbound || size > 1) expect(moved).toBeGreaterThan(0);
    if (!inbound) {
      // The only slot can already be in use by someone completely unrelated.
      expect(people.add(ROLE.passenger, 0, 0, 0, 1, 0, 0)).toBe(id);
      for (let now = 14.5; now < 180; now += 0.5) board.advance(now, 0.5);
      const seats: number[] = [];
      cabinWalk(cabin, people, 180, 1, p => {
        expect(p.rise).toBe(0);
        expect(p.x).toBe(p.rider.route.seat.x);
        expect(p.y).toBeCloseTo(p.rider.route.seat.y);
        expect(p.rider.party.serial).not.toBe(people.serial[id]);
        seats.push(p.rider.route.seat.index);
      });
      expect(new Set(seats).size).toBe(size);
    }
    layer.update(people, 1, 10);
    expect(layer.group.getObjectByName('cabin-travellers')!.visible).toBe(false);
  });
}
