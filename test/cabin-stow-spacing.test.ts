import { expect, it } from 'vitest';
import type { Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { BoardingCabin, type BoardingPassenger } from '../src/sim/terminal/cabin-traffic.ts';
import { seatOrder } from '../src/sim/terminal/cabin-route.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';

const { dt, turnaround: { cabin: cfg, bridge } } = CONFIG;

// Reproduce actual adjacent seat assignments through the normal admission
// sequence, with the other boarders already seated. Time starts at the sill.
function board(type: keyof typeof AIRCRAFT, side: number, stops: Record<string, number>,
  measure: (riders: Record<string, BoardingPassenger>, now: number) => void): void {
  const craft = AIRCRAFT[type];
  const visit = { id: 501, rotation: { type, paxOut: craft.seats } } as Visit;
  const cabin = new BoardingCabin(visit, side, new Rng(521));
  const order = seatOrder(craft, craft.seats, true, new Rng(521));
  const people = new People(1, [], () => 0);
  const labels = Object.keys(stops);
  const riders: Record<string, BoardingPassenger> = {};
  let submitted = 0;
  for (let t = 0; t < 250; t += dt) {
    if (submitted < labels.length && cabin.room >= 0.5) {
      const label = labels[submitted++];
      const place = order.findIndex(s => s.label === label);
      expect(place).toBeGreaterThanOrEqual(cabin.passengers.length);
      cabin.seated(place, () => people.reserveSerial());
      const id = people.add(ROLE.passenger, 0, 1, 1, 1.2, 1, 0);
      people.cabinLuggage[id] = Number(stops[label] > 0);
      cabin.admit(people, id);
      cabin.receive(people, id);
      people.remove(id);
      const rider = cabin.passengers.at(-1)!;
      expect(rider.route.seat.label).toBe(label);
      rider.bagTime = stops[label];
      riders[label] = rider;
    }
    cabin.advance(t, dt);
    if (submitted === labels.length) {
      measure(riders, t);
      if (cabin.settled === cabin.passengers.length) return;
    }
  }
  throw Error('Boarding did not finish');
}

it('leaves room for a follower already turning towards a seat behind a lifting passenger', () => {
  let frames = 0;
  board('A320', 1, { '27C': 17.8711, '26F': 0, '26E': 0 }, ({ '27C': lift, '26F': turn, '26E': next }, now) => {
    const fraction = (now - lift.atRow) / lift.bagTime;
    if (fraction < 0.36 || fraction > 0.44) return;
    expect(lift.distance - turn.distance).toBeGreaterThanOrEqual(1 - 1e-6);
    expect(turn.distance - next.distance).toBeGreaterThanOrEqual(bridge.fileSpacing - 1e-6);
    frames++;
  });
  expect(frames).toBeGreaterThan(0);
});

it('clears the working space of the next lift while the first roller goes in', () => {
  let ready = false;
  board('A388', -1, { '51B': 11.8094, '50D': 7.2683 }, ({ '51B': first, '50D': second }) => {
    if (!Number.isFinite(second.atRow)) return;
    expect(second.atRow + 0.25 * second.bagTime).toBeGreaterThanOrEqual(first.atRow + first.bagTime);
    ready = true;
  });
  expect(ready).toBe(true);
});

it('waits for the trailing case to leave the crossing even after the carrier rounds the corner', () => {
  let holds = 0;
  board('B789', -1, { '1D': 20, '1C': 12, '1B': 0 }, ({ '1C': roller, '1B': behind }) => {
    const gap = roller.distance - roller.route.turn;
    if (gap < 2 * cfg.corner || gap >= roller.route.legs[1].length + bridge.rollerSpacing - cfg.corner) return;
    if (roller.distance !== roller.previous) return;
    expect(behind.distance).toBeLessThanOrEqual(roller.distance - roller.gap + 1e-6);
    holds++;
  });
  expect(holds).toBeGreaterThan(0);
});
