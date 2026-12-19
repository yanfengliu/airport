import { expect, it } from 'vitest';
import { SeatAttention } from '../src/render/dynamic/seat-attention.ts';
import { beltLook } from '../src/render/models/cabin-gaze.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { cabinWalk, type CabinWalker } from '../src/sim/terminal/cabin-walk.ts';
import { People } from '../src/sim/terminal/people.ts';

function row() {
  const visit = { id: 1, rotation: { type: 'A320', paxIn: AIRCRAFT.A320.seats }, deplaned: 0 } as Visit;
  const plane = new Aircraft(1, visit, AIRCRAFT.A320, AIRLINES[0]);
  const p = new People(4, [], () => 0);
  const inbound = new LandingCabin(visit, 1, { due: 500, seconds: 3 }, new Rng(87), () => 4, () => p.reserveSerial());
  const bySeat: CabinWalker[] = [];
  cabinWalk({ plane, level: 0, inbound }, p, 5, 1, w => { bySeat[w.rider.route.seat.index] = w; });
  // Row 4 is the first 3-3 Economy row behind the 2-2 Domestic First cabin.
  return bySeat.filter(w => w.rider.route.seat.row === 4);
}

it('waits for a seated neighbour and returns a companion’s nod across the armrest', () => {
  const seats = row(), [a, b, c, d] = seats;
  expect(a.rider.party).toBe(b.rider.party);
  expect(c.rider.party).toBe(d.rider.party);
  expect(c.rider.route.seat.right && d.rider.route.seat.left).toBe(true);
  const room = new SeatAttention(), alone = new SeatAttention();
  for (const p of seats) room.add(p);
  alone.add(a);
  const acrossAisle = new SeatAttention();
  acrossAisle.add(c);
  acrossAisle.add(d);
  let sample = -1, peak = 0;
  const onset = [-1, -1], prev = [0, 0];
  let across = 0;
  for (let i = 0; i < 6000; i++) {
    const time = i / 100;
    const looks = [room.look(a, time), room.look(b, time)];
    const together = (looks[0]?.yaw ?? 0) <= -0.41 && (looks[1]?.yaw ?? 0) >= 0.41;
    if (together) {
      if (sample < 0) sample = time;
      expect(alone.look(a, time)).toBeUndefined();
    }
    if ((acrossAisle.look(c, time)?.pitch ?? 0) > 0.09 ||
        (acrossAisle.look(d, time)?.pitch ?? 0) > 0.09) across++;
    for (const [j, g] of looks.entries()) {
      // Count their shared exchange. B can also nod to C in another interval.
      if (together && onset[j] < 0 && g && g.pitch > 0.09) onset[j] = time;
      const yaw = g?.yaw ?? 0;
      if (i) peak = Math.max(peak, Math.abs(yaw - prev[j]) * 100);
      prev[j] = yaw;
    }
  }
  expect(sample).toBeGreaterThanOrEqual(0);
  expect(Math.min(...onset)).toBeGreaterThan(0);
  expect(Math.abs(onset[0] - onset[1])).toBeCloseTo(0.6, 1);
  expect(peak).toBeGreaterThan(0.83);
  expect(peak).toBeLessThan(0.9);
  expect(across).toBe(0);
  const one = room.look(a, sample);
  room.begin();
  for (const w of seats.reverse()) room.add(w);
  expect(room.look(a, sample)).toEqual(one);
  room.begin();
  room.add(a);
  room.add({ ...b, rise: 0.2, atSeat: undefined });
  expect(room.look(a, sample)).toBeUndefined();
  const unbuckling = { ...b, atSeat: b.rider.beltWait + CONFIG.turnaround.cabin.belt.motion / 2 };
  room.add(unbuckling);
  expect(room.look(a, sample)).toBeUndefined();
  expect(room.look(unbuckling, sample)).toEqual(beltLook(unbuckling.atSeat, b.rider.beltWait));
  room.begin();
  room.add(a);
  room.add({ ...b, rider: { ...b.rider, party: { ...b.rider.party, serial: a.rider.party.serial + 1 } } });
  expect(room.look(a, sample)).toBeUndefined();
});

it('follows the lift at the aisle seat and ignores a stationary case or a different row', () => {
  const [window, , c, d] = row(), cabin = new SeatAttention();
  for (const inbound of [true, false]) {
    const duration = 23, move = CONFIG.turnaround.cabin.binAction;
    const q = {
      ...c, rider: { ...c.rider, bagTime: duration }, inbound, bag: true,
      atSeat: undefined, rise: undefined, atBin: 0, y: c.rider.route.seat.aisle,
    };
    const at = (w: CabinWalker, t: number, lifter?: CabinWalker) => {
      cabin.begin();
      cabin.add(w);
      if (lifter) cabin.add(lifter);
      return cabin.look(w, t);
    };
    for (const u of [0, 0.12, 0.58, 0.91, 1]) {
      const t = q.atBin = inbound ? (1 - u) * move : duration - (1 - u) * move;
      const base = at(d, t);
      expect(at(window, t, q)).toEqual(at(window, t));
      expect(at(d, t, { ...q, bag: false })).toEqual(base);
      const route = q.rider.route;
      const other = { ...route, seat: { ...route.seat, row: route.seat.row + 1 } };
      expect(at(d, t, { ...q, rider: { ...q.rider, route: other } })).toEqual(base);
      const g = at(d, t, q);
      if (u === 0.58) {
        expect(g!.yaw).toBeGreaterThan(0.33);
        expect(g!.pitch).toBeLessThan(-0.05);
        const belt = { ...d, atSeat: d.rider.beltWait };
        expect(at(belt, t, q)).toEqual(at(belt, t));
      } else {
        expect(g).toEqual(base);
      }
    }
    q.atBin = inbound ? duration - 1 : 1;
    expect(at(d, q.atBin, q)).toEqual(at(d, q.atBin));
  }
});
