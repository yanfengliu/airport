import { expect, it } from 'vitest';
import { apronCamera, atStand, cabinCamera, cabinUnderCamera, nextCabin } from '../src/app/cabins.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import type { Sim } from '../src/sim/sim.ts';
import { BoardingCabin, LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { cabinWalk } from '../src/sim/terminal/cabin-walk.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';

function stand(side: number) {
  const aircraft: Aircraft[] = [];
  const t = {
    inboundCabins: new WeakMap<Visit, LandingCabin>(), outboundCabins: new WeakMap<Visit, BoardingCabin>(),
    bridges: { side: () => side, occupied: () => false }, people: new People(1, [], () => 0),
  };
  const sim = { airside: { aircraft }, terminals: t, time: 204 } as unknown as Sim;
  function dock(type = AIRCRAFT.A320) {
    const n = aircraft.length;
    const visit = { stand: 'X' + n, rotation: { type: type.id, paxIn: 50, paxOut: 50 }, onBlockAt: 100,
      doorsClosed: false, deplaned: 0 } as Visit;
    const plane = new Aircraft(n, visit, type, AIRLINES[0]);
    plane.phase = 'parked';
    plane.x = -241 - n * 101;
    plane.y = 22;
    plane.heading = -0.718;
    aircraft.push(plane);
    return plane;
  }
  return { sim, t, dock };
}

function localEye(view: ReturnType<typeof cabinCamera>, plane: Aircraft) {
  const tilt = view.tilt * Math.PI / 180, bearing = view.bearing * Math.PI / 180;
  const dx = view.x - plane.x - Math.sin(bearing) * Math.sin(tilt) * view.distance;
  const dy = view.y - plane.y - Math.cos(bearing) * Math.sin(tilt) * view.distance;
  const s = Math.sin(plane.heading), c = Math.cos(plane.heading);
  return { x: dx * c + dy * s, y: dy * c - dx * s };
}

it('only enters a docked cabin and retains it through small camera movements', () => {
  const { sim, t, dock } = stand(1);
  const a = dock(), b = dock(), c = dock();
  const rng = new Rng(21);
  const arrival = new LandingCabin(a.visit, 1, { due: 208, seconds: 2 }, rng, () => 2, () => t.people.reserveSerial());
  t.inboundCabins.set(a.visit, arrival);
  t.outboundCabins.set(b.visit, new BoardingCabin(b.visit, 1, rng));
  expect(atStand(sim, a, 139)).toBeUndefined();
  expect(nextCabin(sim, 140, undefined, 'arriving')?.plane).toBe(a);
  expect(nextCabin(sim, 140, a, 'boarding')?.plane).toBe(b);
  expect(nextCabin(sim, 140)?.plane).toBe(a);
  const view = { x: a.x, y: a.y, tilt: 40, bearing: 22, distance: 58 };
  const showing = cabinUnderCamera(sim, 150, view)!;
  expect(showing.plane).toBe(a);
  expect(cabinUnderCamera(sim, 150, { ...view, x: c.x })).toBeUndefined();
  expect(cabinUnderCamera(sim, 150, { ...view, distance: 70 })).toBeUndefined();
  expect(cabinUnderCamera(sim, 150, { ...view, distance: 70 }, showing)?.plane).toBe(a);
  expect(cabinUnderCamera(sim, 150, apronCamera(showing), showing)).toBeUndefined();
  arrival.at = arrival.parties.length;
  expect(nextCabin(sim, 150, b, 'arriving')).toBeUndefined();
  a.visit.doorsClosed = true;
  expect(cabinUnderCamera(sim, 151, view, showing)).toBeUndefined();
  b.phase = 'pushback';
  expect(nextCabin(sim, 152, undefined, 'boarding')).toBeUndefined();
});

it('keeps all four sights attached to the same cabin on both bridge sides and both decks', () => {
  for (const type of Object.values(AIRCRAFT)) for (const side of [-1, 1]) {
    const { sim, dock } = stand(side), plane = dock(type);
    const plan = cabinOf(type);
    for (const [level, deck] of plan.decks.entries()) {
      const room = atStand(sim, plane, 160, level)!;
      for (const angle of ['door', 'aisle', 'cutaway', 'whole'] as const) {
        if (angle === 'door' && level) continue;
        const view = cabinCamera(sim, room, angle);
        expect(cabinUnderCamera(sim, 160, view, room)?.level).toBe(level);
        expect(view.distance).toBeGreaterThanOrEqual(3);
        const tilt = view.tilt * Math.PI / 180;
        const h = view.h! + Math.cos(tilt) * view.distance - deck.floor;
        if (angle === 'cutaway' || angle === 'whole') expect(h).toBeGreaterThan(3);
        else {
          const { y } = localEye(view, plane);
          expect(h).toBeGreaterThan(1.50);
          expect(h).toBeLessThan(1.75);
          expect(Math.abs(y)).toBeLessThan(deck.wall);
          if (angle === 'door') expect(side * y).toBeLessThan(-1);
        }
      }
    }
  }
});

it('keeps the Aisle eye clear as the first passengers walk past it', () => {
  for (const type of Object.values(AIRCRAFT)) for (const side of [-1, 1]) {
    const { sim, t, dock } = stand(side), plane = dock(type);
    plane.visit.rotation.paxOut = type.seats;
    const outbound = new BoardingCabin(plane.visit, side, new Rng(42));
    const id = t.people.add(ROLE.passenger, 0, 0, 0, 1.2, 0, 0, 1);
    outbound.admit(t.people, id);
    outbound.receive(t.people, id);
    const rider = outbound.passengers[0];
    const level = rider.route.seat.deck;
    const cabin = { plane, level, side, outbound };
    const aisle = rider.route.legs.at(-1)!;
    rider.previous = rider.distance = aisle.start;
    const eye = localEye(cabinCamera(sim, cabin, 'aisle'), plane);
    let nearest = Infinity;
    for (let tick = 0; tick < 32; tick++) {
      sim.time += 0.5;
      outbound.advance(sim.time, 0.5);
      cabinWalk(cabin, t.people, sim.time, 1, p => {
        nearest = Math.min(nearest, Math.hypot(p.x - eye.x, p.y - eye.y));
      });
    }
    expect(nearest, type.id).toBeGreaterThan(0.4);
    expect(nearest, type.id).toBeLessThan(0.7);
  }
});

it('looks into a shelf in use from across its own aisle, including the centre bank', () => {
  for (const type of Object.values(AIRCRAFT)) for (const side of [-1, 1]) {
    const { sim, t, dock } = stand(side), plane = dock(type);
    plane.visit.rotation.paxOut = type.seats;
    const outbound = new BoardingCabin(plane.visit, side, new Rng(42));
    outbound.seated(type.seats, () => t.people.reserveSerial());
    for (const [level, deck] of cabinOf(type).decks.entries()) {
      const cabin = { plane, level, side, outbound };
      const eye = () => localEye(cabinCamera(sim, cabin, 'cutaway'), plane);
      expect(Math.sign(eye().y)).toBe(side);
      for (const aisle of deck.aisles) for (const bank of [-1, 1]) {
        const rider = outbound.passengers.find(({ route: { seat } }) =>
          seat.deck === level && seat.aisle === aisle && (seat.y - aisle) * bank > 0)!;
        rider.bagTime = 4;
        rider.atRow = sim.time - 2;
        expect((eye().y - aisle) * bank, type.id + ' ' + rider.route.seat.label).toBeLessThan(0);
        rider.atRow = -Infinity;
      }
    }
  }
});
