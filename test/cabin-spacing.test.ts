import { expect, it } from 'vitest';
import { CABIN_STAIRS, cabinOf } from '../src/shared/cabin.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { cabinExit } from '../src/sim/terminal/cabin-exit.ts';
import { BoardingCabin, LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { cabinWalk } from '../src/sim/terminal/cabin-walk.ts';
import { BRIDGE_FLOW, People, ROLE } from '../src/sim/terminal/people.ts';

it.each(Object.values(AIRCRAFT))('leaves space to stand up, collect a bag and merge on the way out of a full $id', type => {
  const plane = new Aircraft(3, { id: 501, rotation: { type: type.id, paxIn: type.seats }, deplaned: 0 } as Visit, type, AIRLINES[0]);
  const plan = cabinOf(type), side = -1;
  const people = new People(type.seats, [], () => 0);
  const path = [8, 0.6, 0].map(d => ({ x: plan.door, y: side * (plan.radius + d), height: plan.decks[0].floor }));
  const r = new Rng(87), door = cabinExit(plane.visit, 40, r);
  // Four people in the first five seats of the off-centre A220 aisle
  // previously stacked up on the very first curve inside the door.
  const inbound = new LandingCabin(plane.visit, side, door, r, () => type.id === 'BCS3' ? 4 : r.chance(0.39) ? 2 + r.int(3) : 1,
    () => people.reserveSerial());
  const steppedOut = new Set<number>(), queued = new Set<number>(), collected = new Set<number>();
  let closest = Infinity, departed = 0;
  for (let now = 0; now < 2500 && departed < type.seats; now += CONFIG.dt) {
    if (door.due <= now && people.canEnterBridge(path)) {
      const party = inbound.release(door, now);
      const id = people.add(ROLE.passenger, 0, 0, 0, r.range(1, 1.6), 0, 0, party.size, party.serial);
      party.person = id;
      people.cabinLuggage[id] = party.bags;
      people.followBridge(id, path, BRIDGE_FLOW.arriving);
      departed += party.size;
    }
    people.step(now, CONFIG.dt, 0, 1);
    for (const alpha of [0.25, 0.75]) for (let level = 0; level < plan.decks.length; level++) {
      const bodies: { x: number; y: number; h: number }[] = [];
      cabinWalk({ plane, inbound, level }, people, now - (1 - alpha) * CONFIG.dt, alpha, p => {
        const { index } = p.rider.route.seat;
        if (p.rise === 0) return;
        if (p.walking) steppedOut.add(index);
        if (p.atBin !== undefined) collected.add(index);
        if (p.rise === undefined && !p.walking && p.atBin === undefined) queued.add(index);
        // Seat anchors are behind the standing pose as it sidesteps.
        const x = p.x + (p.rise === undefined ? 0 : 0.1 + 0.17 * p.rise);
        for (const b of bodies) if (Math.abs(b.h - p.h) < 1.5) closest = Math.min(closest, Math.hypot(b.x - x, b.y - p.y));
        bodies.push({ x, y: p.y, h: p.h });
      });
    }
  }
  expect(departed).toBe(type.seats);
  expect(steppedOut.size).toBe(type.seats);
  expect(queued.size).toBeGreaterThan(0);
  expect(collected.size).toBeGreaterThan(0);
  expect(closest).toBeGreaterThan(0.42);
});

it.each([false, true])('leaves room for backpacks and carried cases on the double-deck stair, arriving %s', arriving => {
  const type = AIRCRAFT.A388, plan = cabinOf(type), r = new Rng(523);
  const visit = { id: 501, rotation: { type: type.id, paxIn: type.seats, paxOut: type.seats }, deplaned: 0 } as Visit;
  const plane = new Aircraft(5, visit, type, AIRLINES[0]);
  const people = new People(4, [], () => 0), door = cabinExit(visit, 40, r);
  const inbound = arriving ? new LandingCabin(visit, 1, door, r, () => 4, () => people.reserveSerial()) : undefined;
  const outbound = arriving ? undefined : new BoardingCabin(visit, 1, r);
  if (outbound) {
    const id = people.add(ROLE.passenger, 0, 0, 0, 1, 0, 0, 4);
    outbound.admit(people, id);
    outbound.receive(people, id);
    people.remove(id);
  }
  const seen = new Set<number>();
  const flight = Math.hypot(CABIN_STAIRS.run, CABIN_STAIRS.rise);
  let closest = Infinity;
  for (let now = 0; now <= 40; now += CONFIG.dt) {
    outbound?.advance(now, CONFIG.dt);
    for (const alpha of [0, 0.25, 0.5, 0.75]) {
      const steps: number[] = [];
      cabinWalk({ plane, inbound, outbound, level: 1 }, people, now - CONFIG.dt * (1 - alpha), alpha, q => {
        if (q.h <= plan.decks[0].floor || q.h >= plan.decks[1].floor) return;
        const at = q.distance - q.rider.route.legs[3].start;
        seen.add(q.rider.route.seat.index);
        for (const s of steps) closest = Math.min(closest, Math.abs(s - at));
        steps.push(at);
      });
    }
  }
  // 59G's backpack reached 52 cm back, and 59F's face 36 cm forward.
  // An aisle gap of 76 cm gives them only 66 cm in plan on the stairs.
  expect(seen.size).toBeGreaterThanOrEqual(4);
  expect(Number.isFinite(closest)).toBe(true);
  expect(closest * CABIN_STAIRS.steps / flight).toBeGreaterThanOrEqual(4 - 1e-6);
});
