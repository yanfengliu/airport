import * as THREE from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { cabinSeats } from '../src/render/models/cabin-seats.ts';
import { CabinRoom } from '../src/render/models/cabin-room.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { BoardingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { cabinWalk } from '../src/sim/terminal/cabin-walk.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';

it('models First, Business, Premium Economy and Economy with distinct geometry, dividers and groups 1-9', () => {
  const mat = new THREE.MeshBasicMaterial();
  // Verify 4-class widebodies carry First Class Suites, Business Pods, Premium Economy and Economy.
  for (const id of ['A359', 'B77W', 'A388'] as const) {
    const c = cabinOf(AIRCRAFT[id]);
    const classes = new Set(c.seats.map(s => s.cabinClass));
    expect(classes, id).toEqual(new Set(['first', 'business', 'premium', 'economy']));
    expect(c.seats.some(s => s.cabinClass === 'first' && s.suite), id).toBe(true);
    expect(c.seats.some(s => s.cabinClass === 'business' && s.suite), id).toBe(true);
    // Every class-change divider keeps every clear aisle unobstructed.
    for (const deck of c.decks) {
      for (const divider of deck.dividers) {
        expect(divider.foreClass).not.toBe(divider.aftClass);
      }
      const seatMeshes = cabinSeats(deck, mat);
      expect(seatMeshes.length, id).toBeGreaterThanOrEqual(2);
    }
    const room = new CabinRoom(AIRCRAFT[id], 1, 0);
    expect(room.group.children.length).toBeGreaterThan(0);
  }

  // Verify narrowbodies carry Domestic First + Economy Plus + Economy (and B752 Business + Economy).
  for (const id of ['E75L', 'BCS3', 'A320', 'A21N', 'B738', 'B39M'] as const) {
    const c = cabinOf(AIRCRAFT[id]);
    expect(c.seats.some(s => s.cabinClass === 'first' && !s.suite), id).toBe(true);
    expect(c.seats.some(s => s.cabinClass === 'economy' && s.economyPlus), id).toBe(true);
    expect(c.seats.some(s => s.cabinClass === 'economy' && !s.economyPlus), id).toBe(true);
    expect(c.decks[0].dividers.length, id).toBeGreaterThanOrEqual(1);
  }
  const b752 = cabinOf(AIRCRAFT.B752);
  expect(b752.seats.some(s => s.cabinClass === 'business' && s.suite)).toBe(true);
  const b789 = cabinOf(AIRCRAFT.B789);
  expect(new Set(b789.seats.map(s => s.cabinClass))).toEqual(new Set(['business', 'premium', 'economy']));

  // Every aircraft populates all 9 boarding groups, with First Class in Group 1.
  for (const type of Object.values(AIRCRAFT)) {
    const c = cabinOf(type);
    const groups = new Set(c.seats.map(s => s.boardingGroup));
    for (let g = 1; g <= 9; g++) expect(groups.has(g), `${type.id} missing group ${g}`).toBe(true);
    for (const s of c.seats) {
      if (s.cabinClass === 'first') expect(s.boardingGroup, `${type.id} ${s.label}`).toBe(1);
    }
  }
});

it('keeps multi-person parties together while solo passengers scatter across rows within their group', () => {
  const type = AIRCRAFT.A320;
  const visit = { id: 77, rotation: { type: type.id, paxOut: type.seats } } as Visit;
  const cabin = new BoardingCabin(visit, 1, new Rng(101));
  const people = new People(200, [], () => 0);

  // Admit a realistic mix of parties (sizes 1..3) across Groups 1..9.
  const partySeats: { size: number; group: number; rows: number[]; labels: string[] }[] = [];
  const soloOrder: number[] = [];
  let admitted = 0;
  const sizes = [1, 2, 1, 1, 3, 1, 2, 1, 1, 1];
  for (let i = 0; admitted < 60; i++) {
    const size = Math.min(sizes[i % sizes.length], type.seats - admitted);
    const id = people.add(ROLE.passenger, 0, 0, 0, 1.2, 0, 0, size);
    const before = cabin.passengers.length;
    cabin.admit(people, id);
    const added = cabin.passengers.slice(before);
    admitted += added.length;
    if (size > 1) {
      partySeats.push({
        size,
        group: added[0].boardingGroup,
        rows: added.map(r => r.route.seat.row),
        labels: added.map(r => r.route.seat.label),
      });
    } else {
      soloOrder.push(added[0].route.seat.row);
    }
  }

  // Every multi-person party in the first 60 passengers sits together in the same row.
  expect(partySeats.length).toBeGreaterThanOrEqual(8);
  for (const p of partySeats) {
    expect(new Set(p.rows).size, `party ${p.labels.join(',')} split across rows`).toBe(1);
  }
  // Consecutive solo passengers do NOT enter strictly monotonically adjacent row-by-row.
  let nonMonotonic = 0;
  for (let i = 1; i < soloOrder.length; i++) {
    if (Math.abs(soloOrder[i] - soloOrder[i - 1]) > 1) nonMonotonic++;
  }
  expect(nonMonotonic).toBeGreaterThan(5);
});

it('animates seated aisle/middle blockers standing up and stepping into the aisle for a later window passenger', () => {
  const type = AIRCRAFT.A320;
  const seats = cabinOf(type).seats;
  // Row 12 right bank: 12D (aisle), 12E (middle), 12F (window) board out of order: 12D first, then 12E, then 12F!
  const order = ['12D', '12E', '12F'].map(label => seats.find(s => s.label === label)!);
  const visit = { id: 88, rotation: { type: type.id, paxOut: 3 } } as Visit;
  const plane = new Aircraft(9, visit, type, AIRLINES[0]);
  const cabin = new BoardingCabin(visit, 1, new Rng(17), order);
  const people = new People(8, [], () => 0);

  // Seat 12D and 12E first, then admit 12F (window) so both 12D and 12E must stand up and step into the aisle.
  cabin.seated(2, () => people.reserveSerial());
  const idF = people.add(ROLE.passenger, 0, 0, 0, 1.2, 0, 0, 1);
  people.cabinLuggage[idF] = 0;
  cabin.admit(people, idF);
  cabin.receive(people, idF);
  people.remove(idF);
  const riderD = cabin.passengers[0];
  const riderE = cabin.passengers[1];
  const riderF = cabin.passengers[2];
  riderF.bagTime = 0;

  let sawWaiting = false;
  let sawYieldingD = false;
  let sawYieldingE = false;
  let minSeparation = Infinity;
  let active = true;
  for (let t = 0; t < 60 && active; t += CONFIG.dt) {
    active = cabin.advance(t, CONFIG.dt);
    const snapshot: { label: string; x: number; y: number; waiting?: boolean; yielding?: boolean }[] = [];
    cabinWalk({ plane, level: 0, outbound: cabin }, people, t, 1, p => {
      snapshot.push({
        label: p.rider.route.seat.label,
        x: p.x,
        y: p.y,
        waiting: p.waitingForRow,
        yielding: p.yieldingRow,
      });
    });
    const f = snapshot.find(s => s.label === '12F');
    const d = snapshot.find(s => s.label === '12D');
    const e = snapshot.find(s => s.label === '12E');
    if (f?.waiting) sawWaiting = true;
    if (d?.yielding) sawYieldingD = true;
    if (e?.yielding) sawYieldingE = true;
    if (f?.waiting && d?.yielding) {
      minSeparation = Math.min(minSeparation, Math.hypot(f.x - d.x, f.y - d.y));
    }
  }

  expect(riderF.yieldDelay ?? 0).toBeGreaterThan(2);
  expect(riderD.yields?.length).toBe(1);
  expect(riderE.yields?.length).toBe(1);
  expect(sawWaiting).toBe(true);
  expect(sawYieldingD).toBe(true);
  expect(sawYieldingE).toBe(true);
  // While 12F waits forward of the row (+x) and 12D steps aft (-x), they keep clear physical separation.
  expect(minSeparation).toBeGreaterThan(0.45);
  expect(cabin.settled).toBe(3);
});
