import { InstancedMesh, Matrix4, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { overheads, SHELF } from '../src/render/models/cabin-bin.ts';
import { binPhase } from '../src/render/models/bin-timing.ts';
import { CHECKED_STYLES, personalStyle, travelModel } from '../src/render/models/luggage.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { BoardingCabin, LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { People } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it.each([false, true])('reopens the same locker for its neighbour and hides the bags when shut, arriving %s', arriving => {
  const type = AIRCRAFT.A320, c = cabinOf(type), deck = c.decks[0];
  const visit = { id: 1, stand: 'X', onBlockAt: 0, deplaned: 0,
    rotation: { type: type.id, paxIn: type.seats, paxOut: type.seats } } as Visit;
  const plane = new Aircraft(17, visit, type, AIRLINES[0]);
  plane.phase = 'parked';
  plane.x = -37;
  plane.y = -5;
  plane.heading = arriving ? -1.11 : 0.31;
  const people = new People(4, [], () => 0);
  const reserve = () => people.reserveSerial();
  const outbound = new BoardingCabin(visit, 1, new Rng(99));
  outbound.seated(type.seats, reserve);
  const inbound = new LandingCabin(visit, 1, { due: 900, seconds: 1 }, new Rng(23), () => 1, reserve);
  // Isolate three travellers on the same side, two under one lid and
  // a third already seated in the row behind.
  const seats = arriving ? ['7D', '7E', '8D'] : ['7C', '7B', '8C'];
  const isolated = new Set(seats);
  const plan0 = overheads(c, 0);
  const targetLocker = plan0.bySeat.get(c.seats.find(s => s.label === seats[0])!)!.locker;
  // Clear bags from other passengers sharing the same locker bay so the test isolates exactly the two under this lid.
  for (const p of inbound.parties) {
    const r = p.travellers[0];
    if (!isolated.has(r.route.seat.label) && plan0.bySeat.get(r.route.seat)?.locker === targetLocker) {
      r.bagTime = 0;
      r.party.bags = 0;
    }
  }
  for (const r of outbound.passengers) {
    if (!isolated.has(r.route.seat.label) && plan0.bySeat.get(r.route.seat)?.locker === targetLocker) {
      r.bagTime = 0;
      r.party.bags = 0;
    }
  }
  const keys: number[] = [];
  const start = 200, duration = 8;
  for (const [i, label] of seats.entries()) {
    const landing = inbound.parties.find(p => p.travellers[0].route.seat.label === label)!.travellers[0];
    const boarding = outbound.passengers.find(r => r.route.seat.label === label)!;
    const rider = arriving ? landing : boarding;
    rider.bagTime = duration;
    rider.party.bags = 1;
    boarding.atRow = i ? -Infinity : start;
    landing.freeAt = (i ? 800 : start) + duration + CONFIG.dt + landing.route.length / CONFIG.turnaround.cabin.aisleSpeed;
    keys.push(-(rider.party.serial * 8 + 1));
  }
  const models = loadModelsFromDisk(['traveller-92f20c', ...CHECKED_STYLES]);
  const aircraft = new AircraftLayer(new Map(), [{ stand: 'X', x0: -64, y0: -5, x1: -36, y1: -4, height: 4.1 }]);
  const crowd = new PeopleLayer(8, models);
  const cabin = { plane, level: 0, inbound: arriving ? inbound : undefined, outbound: arriving ? undefined : outbound };
  const seat = (i: number) => c.seats.find(s => s.label === seats[i])!;
  // Lifting, collecting and collecting through an already open lid
  // have different clocks. Seek a known point on the physical path
  // instead of assuming the hinge always moves at the same time.
  const render = (t: number) => {
    let lo = 0, hi = duration;
    for (let i=0; i<36; i++) {
      const at = (lo + hi)/2;
      if (binPhase(at, duration, arriving ? 'raise' : 'both') < t) lo = at;
      else hi = at;
    }
    const elapsed = t > 1 ? t * duration : (lo + hi)/2;
    const now = start + (arriving ? duration - elapsed : elapsed);
    const eye = new Vector3(plane.x, deck.floor + 5, -plane.y);
    aircraft.update([plane], 1, null, now, undefined, { ...cabin, eye });
    crowd.update(people, 1, 10, plane.x, plane.y, now, cabin, aircraft.cabinLockers);
    const live = new Map<number, Matrix4>();
    crowd.group.getObjectByName('cabin-travellers')!.traverseVisible(o => {
      if (!(o instanceof InstancedMesh) || !o.userData.caseIds) return;
      for (let i = 0; i < o.count; i++) {
        const key = o.userData.caseIds[i];
        expect(live.has(key)).toBe(false);
        const alpha = o.geometry.attributes.cutaway.getX(i);
        const fade = aircraft.cabinLockers!.visibility(seat(0));
        expect(alpha).toBe(key === keys[1] || t > .75 ? fade : 1);
        expect(o.userData.modelId).toBe(personalStyle(key));
        const matrix = new Matrix4();
        o.getMatrixAt(i, matrix);
        live.set(key, matrix);
        const bag = travelModel(models, personalStyle(key), key)!;
        const mid = bag.geometry.boundingBox!.getCenter(new Vector3()).applyMatrix4(matrix);
        const { pos, id, count } = crowd.drawnBags();
        const index = id.subarray(0, count).indexOf(key);
        const pick = new Vector3().fromArray(pos, 3 * index);
        pick.set(pick.x, pick.z, -pick.y);
        expect(pick.distanceTo(mid)).toBeLessThan(0.00001);
      }
    });
    expect(live.size).toBe(crowd.drawnBags().count);
    expect(live.has(keys[2])).toBe(false);
    return live;
  };
  expect([...render(0.02).keys()]).toEqual([keys[0]]);
  render(.115);
  const partial = aircraft.cabinLockers!.visibility(seat(0));
  expect(partial).toBeGreaterThan(0);
  expect(partial).toBeLessThan(1);
  const raised = render(0.65);
  expect(raised.size).toBe(2);
  expect(aircraft.cabinLockers!.accessible(seat(1))).toBe(true);
  const parked = render(0.82);
  const plan = overheads(c, 0);
  for (const i of [0, 1]) {
    const { x, locker } = plan.bySeat.get(seat(i))!;
    const bag = travelModel(models, personalStyle(keys[i]), keys[i])!;
    const { box } = bag.info;
    const mid = bag.geometry.boundingBox!.getCenter(new Vector3()).applyMatrix4(parked.get(keys[i])!);
    const y = seat(i).aisle + locker.side * (SHELF.inside + box[4] / 2);
    const a = Math.cos(plane.heading), b = Math.sin(plane.heading);
    expect(mid.y).toBeCloseTo(deck.floor + SHELF.floor + box[3] / 2, 5);
    expect(mid.x).toBeCloseTo(plane.x + a * x - b * y, 5);
    expect(-mid.z).toBeCloseTo(plane.y + b * x + a * y, 5);
  }
  expect(parked.get(keys[1])).toEqual(raised.get(keys[1]));
  expect(render(0.97).size).toBe(0);
  expect(render(1.5).size).toBe(0);
  expect(aircraft.cabinLockers!.accessible(seat(0))).toBe(false);
  // Follow the second traveller's case. Both cases in its locker are
  // now visible at exactly their parked positions, even in plan.
  crowd.selectedCarryOn = keys[1];
  const peek = render(1.5);
  expect(peek.size).toBe(2);
  expect(peek.get(keys[1])).toEqual(parked.get(keys[1]));
  // The turning case ends with cos(pi/2), the stored one uses zero.
  for (const [i, n] of peek.get(keys[0])!.elements.entries())
    expect(n).toBeCloseTo(parked.get(keys[0])!.elements[i], 12);
  const section = aircraft.cabinLockers!.groups.map(g => g.getObjectByName('locker-section')).find(x => x?.visible);
  expect(section).toBeDefined();
  expect(section!.position.x).toBeCloseTo(plan.bySeat.get(seat(1))!.locker.x);
  // Neither the missing roof nor the end panels may mask the target
  // when the eye orbits around the exposed side of the compartment.
  section!.updateMatrixWorld(true);
  const bay = plan.bySeat.get(seat(1))!;
  const bag = travelModel(models, personalStyle(keys[1]), keys[1])!.info.box;
  const middle = new Vector3((bay.x - bay.locker.x) / bay.locker.length, SHELF.floor - SHELF.hinge + bag[3] / 2,
    -bay.locker.side * (SHELF.inside - SHELF.front + bag[4] / 2));
  for (const axis of [new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 1, 0)]) {
    const eye = middle.clone().add(axis).applyMatrix4(section!.matrixWorld);
    const aim = middle.clone().applyMatrix4(section!.matrixWorld).sub(eye);
    const ray = new Raycaster(eye, aim.clone().normalize(), 0, aim.length());
    expect(ray.intersectObject(section!, false)).toHaveLength(0);
  }
  expect(render(0.65)).toEqual(raised);
  expect(section!.visible).toBe(false);
  crowd.selectedCarryOn = undefined;
  expect(render(1.5).size).toBe(0);
  expect(section!.visible).toBe(false);
  // Seeking, then redrawing the same paused frame, must give the same cases.
  expect(render(0.65)).toEqual(raised);
  expect(render(0.65)).toEqual(raised);
});
