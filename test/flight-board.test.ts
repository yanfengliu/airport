// The departures board, one flight through its day: what it says at each turn, from on time to
// departed, and why it waits when it does. Every status either board shows fits its column, drawn,
// is tools/visual/controls.mjs's to hold.
// Bound: the statuses as the flight book gives them, not how the panel draws them.

import { expect, it } from 'vitest';
import { FlightBook, NOT_YET } from '../src/sim/airside/flights.ts';
import type { Rotation } from '../src/sim/schedule.ts';

const rotation: Rotation = { id: 0, airline: 'UA', type: 'B789', tail: 'N1', arrFlight: 'UA 1', depFlight: 'UA 837',
  from: 'ORD', to: 'NRT', arr: 3600, dep: 3 * 3600, paxIn: 200, paxOut: 250, stand: 'G2', customs: false, internationalOut: true };

it('tells a departure from on time to departed, the bags of passengers not aboard coming off, and the take-off roll', () => {
  const book = new FlightBook([rotation]);
  book.extendTo(0);
  const v = [...book.visits.values()].find((x) => x.std === 3 * 3600)!;
  const status = (now: number) => book.departuresBoard(now, 100).find((r) => r.visit === v.id)!;
  expect(status(2 * 3600).status).toBe('On time');
  v.state = 'atStand';
  v.boardingOpen = true;
  expect(status(2 * 3600 + 1200)).toMatchObject({ status: 'Boarding', tone: 'warn' });
  expect(status(v.etd - 600)).toMatchObject({ status: 'Final call', tone: 'warn' });
  // Bags asked off with the last aboard still on the bridge: the board waits for the doors to close.
  v.baggageOffloadUntil = Infinity;
  expect(status(v.etd - 500)).toMatchObject({ status: 'Final call', tone: 'warn' });
  v.baggageOffloadUntil = undefined;
  v.boardingOpen = false;
  v.doorsClosed = true;
  v.doorsClosedAt = v.etd - 420;
  expect(status(v.etd - 400).status).toBe('Gate closed');
  // Bags of passengers not aboard coming off: the board says so until the hold is shut again, and
  // shows the flight late once its estimate moves.
  v.baggageOffloadUntil = Infinity;
  expect(status(v.etd - 300)).toMatchObject({ status: 'Offloading bags', tone: 'late' });
  v.baggageOffloadUntil = v.etd + 1500;
  v.etd = v.baggageOffloadUntil;
  expect(status(v.etd - 60)).toMatchObject({ status: 'Offloading bags', tone: 'late' });
  expect(status(v.etd - 60).estimated).toBe(3 * 3600 + 1500);
  expect(status(v.etd).status).toBe('Gate closed');
  v.state = 'pushback';
  v.offBlockAt = v.etd + 30;
  expect(status(v.etd + 40).status).toBe('Taxiing');
  v.state = 'taxiOut';
  expect(status(v.etd + 400).status).toBe('Taxiing');
  // Cleared for take-off, rolling: still on its way, not back at a closed gate.
  v.state = 'airborne';
  expect(v.airborneAt).toBe(NOT_YET);
  expect(status(v.etd + 900).status).toBe('Taxiing');
  v.airborneAt = v.etd + 930;
  expect(status(v.etd + 940)).toMatchObject({ status: 'Departed', tone: 'done' });
});
