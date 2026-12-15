import { it, expect } from 'vitest';
import { FlightBook, type Visit } from '../src/sim/airside/flights.ts';
import { UNREACHABLE } from '../src/sim/behaviour/walking/grid.ts';
import { Rng } from '../src/sim/rng.ts';
import type { Rotation } from '../src/sim/schedule.ts';
import type { Place } from '../src/sim/terminal/plan.ts';
import { Terminals } from '../src/sim/terminal/terminals.ts';

function booked(seats = [10]) {
  const base: Rotation = {
    id: 1, airline: 'UA', type: 'B738', tail: 'N100UA', arrFlight: 'UA 10', depFlight: 'UA 11',
    from: 'SEA', to: 'LAX', arr: 0, dep: 3600, paxIn: 20, paxOut: 10,
    stand: 'B2', customs: false, internationalOut: false,
  };
  const hall: Place = { id: 1, kind: 'holdroom', name: 'Gate B2', floor: 2, x: 0, y: 0, cell: 0, area: 'B', size: 0, room: -1, heading: 0 };
  // The last flight goes straight back to SEA. Its seats cannot be used by this inbound.
  const book = new FlightBook([
    ...seats.map((paxOut, i) => ({ ...base, id: i + 1, paxOut })),
    { ...base, id: seats.length + 1, to: 'SEA', paxOut: 100 },
  ]);
  book.extendTo(0);
  const flights = [...book.visits.values()].filter((v) => v.std === 3600 && v.rotation.to === 'LAX');
  const t: Terminals = Object.assign(Object.create(Terminals.prototype), {
    book, rng: new Rng(9), now: 0, planned: new Set(), partiesOf: new Map(), pendingAt: 0, pending: [],
    connectionSeats: new WeakMap(), onwardChoices: new Map(),
    holdroomOf: (v: Visit) => v.stand ? { ...hall, name: v.stand } : null,
    plan: { field: (h: Place) => [h.name === 'B2' ? 0 : UNREACHABLE] },
  });
  t['planDepartures'](0, false);
  const local = (flight: Visit) => t['pending'].filter((r) => r.visit === flight.id).reduce((n, r) => n + r.size, 0);
  return { t, hall, flights, local };
}

it('reserves every local passenger first and accepts only a whole connecting party with time for the transfer', () => {
  const { t, hall, flights: [flight], local } = booked();
  expect(local(flight)).toBe(7);
  // Two different aircraft feed the same departure. All seven local travellers are still pending.
  const first = { ...flight, id: -1 }, second = { ...flight, id: -2 };
  expect(t['onwardFlight'](first, hall, 4)).toBeNull();
  expect(t['onwardFlight'](first, hall, 2)).toBe(flight);
  expect(t['onwardFlight'](second, hall, 2)).toBeNull();
  // A cached choice goes out of range and comes back when the flight is delayed.
  t['now'] = 901;
  expect(t['onwardFlight'](first, hall, 1)).toBeNull();
  flight.etd = t['now'] + 4 * 3600 + 1;
  expect(t['onwardFlight'](second, hall, 1)).toBeNull();
  flight.etd = t['now'] + 45 * 60;
  expect(t['onwardFlight'](second, hall, 1)).toBe(flight);
  expect(t['onwardFlight'](first, hall, 1)).toBeNull();
});

it('checks changed gates and cancellations even for the same inbound flight', () => {
  const { t, hall, flights: [flight] } = booked();
  const inbound = { ...flight, id: -1 };
  expect(t['onwardFlight'](inbound, hall, 1)).toBe(flight);
  for (const stand of ['G9', '']) {
    flight.stand = stand;
    expect(t['onwardFlight'](inbound, hall, 1)).toBeNull();
  }
  flight.stand = 'B2';
  flight.etd = 4 * 3600;
  expect(t['onwardFlight'](inbound, hall, 1)).toBe(flight);
  flight.outboundCancelled = true;
  expect(t['onwardFlight'](inbound, hall, 1)).toBeNull();
});

it('fills the booked seats exactly when several inbounds share departures and the last passengers arrive alone', () => {
  const { t, hall, flights, local } = booked([29, 78, 143, 97, 19, 6]);
  const left = new Map(flights.map(v => [v, v.rotation.paxOut - local(v)]));
  const rng = new Rng(42);
  for (let i = 0; i < 160; i++) {
    const inbound = { ...flights[0], id: -(1 + rng.int(7)) };
    const size = i < 60 ? 1 + rng.int(4) : 1;
    const choices = flights.filter(v => left.get(v)! >= size);
    const chosen = t['onwardFlight'](inbound, hall, size);
    if (!choices.length) expect(chosen).toBeNull();
    else {
      expect(choices).toContain(chosen);
      left.set(chosen!, left.get(chosen!)! - size);
    }
  }
  expect([...left.values()]).toEqual([0, 0, 0, 0, 0, 0]);
});
