import type { InstancedMesh } from 'three';
import { expect, it } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { cabinPerson } from '../src/sim/terminal/cabin-inspect.ts';
import { BoardingCabin, LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { cabinWalk, type CabinWalker } from '../src/sim/terminal/cabin-walk.ts';
import { People } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const cfg = CONFIG.turnaround.cabin;
const models = loadModelsFromDisk(['traveller-92f20c']);

it.each([false, true])('moves the belt only on the cushion and agrees with the passenger card, arrival %s', inbound => {
  const type = AIRCRAFT.A320, start = 160;
  const visit = { id: 1, stand: 'C11', deplaned: 0, onBlockAt: 0, eta: 0, etd: 3600,
    rotation: { type: type.id, paxIn: 1, paxOut: 1 } } as Visit;
  const plane = new Aircraft(3, visit, type, AIRLINES[0]);
  plane.phase = 'parked';
  plane.x = plane.y = plane.heading = plane.alt = 0;
  const people = new People(8, [], () => 0);
  const reserve = () => people.reserveSerial();
  const landing = new LandingCabin(visit, 1, { due: 900, seconds: 1 }, new Rng(12), () => 1, reserve);
  const boarding = new BoardingCabin(visit, 1, new Rng(11));
  boarding.seated(1, reserve);
  const cabin = { plane, level: 0, inbound: inbound ? landing : undefined, outbound: inbound ? undefined : boarding };
  const arriving = landing.parties[0].travellers[0], departing = boarding.passengers[0];
  const occupant = inbound ? arriving : departing;
  arriving.freeAt = start + CONFIG.dt + arriving.route.length / cfg.aisleSpeed + arriving.bagTime + arriving.rowTime + cfg.sit;
  departing.atRow = start - departing.bagTime - departing.rowTime - cfg.sit;
  const layer = new PeopleLayer(8, models);
  const belts = layer.group.getObjectByName('cabin-belts') as InstancedMesh;
  const loose = layer.group.getObjectByName('cabin-open-belts') as InstancedMesh;
  const moving = layer.group.getObjectByName('cabin-buckles') as InstancedMesh;
  const seats = [occupant.route.seat.label];
  const at = (age: number) => {
    const time = start + (inbound ? -age : age);
    const sampled: CabinWalker[] = [];
    cabinWalk(cabin, people, time, 1, p => sampled.push(p));
    expect(sampled).toHaveLength(1);
    const walker = sampled[0];
    const data = cabinPerson({ walker, plane, seats }, []);
    layer.update(people, 1, 10, 0, 0, time, cabin);
    expect(belts.visible).toBe(belts.count > 0);
    return [data.belt, belts.count, walker.rise];
  };
  expect(at(-0.3).slice(0, 2)).toEqual([undefined, 0]);
  // Mid-day occupants are already settled, give this one a clock to test.
  if (!inbound) departing.beltWait = 2;
  const wait = occupant.beltWait;
  expect(at(wait * 0.5)).toEqual(['Unfastened', 0, 0]);
  expect([loose.count, moving.count]).toEqual([1, 0]);
  at(wait + cfg.belt.motion * 0.5);
  const live = layer.group.getObjectByName('gesture-traveller-92f20c') as InstancedMesh;
  expect(live.visible).toBe(true);
  expect(live.count).toBe(1);
  expect(loose.count + belts.count).toBe(0);
  expect(moving.visible).toBe(true);
  expect(moving.count * moving.geometry.index!.count).toBe(loose.geometry.index!.count);
  const during = at(wait + 0.65 * cfg.belt.motion);
  expect(during).toEqual([inbound ? 'Unfastening' : 'Fastening', 1, 0]);
  expect(at(wait + cfg.belt.motion + 1)).toEqual(['Fastened', 1, 0]);
  expect([loose.count, moving.count]).toEqual([0, 0]);
  expect(at(-0.3).slice(0, 2)).toEqual([undefined, 0]);
  expect([loose.visible, moving.visible]).toEqual([false, false]);
  // An interpolated rise uses the live pose row too. The rider still
  // draws exactly once, without the clasp. Rewind past the entry into
  // this row to verify the old gesture is gone from the next batch.
  const row = layer.group.getObjectByName('row-traveller-92f20c') as InstancedMesh;
  expect(row.count + live.count).toBe(1);
  expect(at(-cfg.sit - occupant.rowTime - .3).slice(0, 2)).toEqual([undefined, 0]);
  expect(live.visible).toBe(false);
  expect(live.count).toBe(0);
  expect(row.count).toBe(0);
  expect(at(wait + 0.65 * cfg.belt.motion)).toEqual(during);
  expect(live.visible).toBe(true);
  expect(live.count).toBe(1);
});
