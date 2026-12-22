import { expect, it } from 'vitest';
import { TaxiNet } from '../src/sim/airfield/net.ts';
import { Airside } from '../src/sim/airside/airside.ts';
import { usableStands } from '../src/sim/airside/stands.ts';
import { SOUTHEAST_PLAN, WEST_PLAN } from '../src/sim/airside/tower.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const net = new TaxiNet(loadLayoutFromDisk().airfield);
const usable = usableStands(net, [...WEST_PLAN.arrivals, ...SOUTHEAST_PLAN.arrivals],
  [...WEST_PLAN.departures, ...WEST_PLAN.longDepartures, ...SOUTHEAST_PLAN.departures]);

// D12's tow starts first. E5 and E9 share a long exit. E5 asks at the
// same time as D12, but its aircraft sits *after* E9 in the dispatch loop.
// F5 has its own lane. Preserve that concurrency while the E gates queue.
function dispatch(lateBag: boolean) {
  const t = 16 * 3600 + 25 * 60;
  const gates = [
    ['D12', 'A320', 0], ['E9', 'BCS3', 360], ['E7', 'A320', 415], ['F5', 'A320', 360], ['E5', 'A320', 0],
  ] as const;
  const rotations = gates.map(([stand, type, offset], i) => ({
    id: i + 1, arr: t - 11000 + i, dep: t + offset, stand, type, tail: 'N' + i, airline: 'UA',
    arrFlight: 'UA A' + i, depFlight: 'UA D' + i, from: 'LAX', to: 'LAX', paxIn: 100, paxOut: 100,
    customs: false, internationalOut: false,
  }));
  const scene = new Airside(net, usable, rotations, new Rng(21).fork('airside'), t - 1400);
  const visits = new Map(scene.aircraft.map(a => [a.visit.stand, a.visit]));
  expect([...visits.keys()]).toEqual(gates.map(([stand]) => stand));
  const older = visits.get('E5')!;
  while (scene.now < t + 2400 && scene.totals.departed < gates.length) {
    if (lateBag) older.baggagePending = +(scene.now >= t + 345 && scene.now < t + 510);
    scene.step(CONFIG.dt);
  }
  expect(scene.totals.departed).toBe(gates.length);
  return (stand: string) => visits.get(stand)!.offBlockAt - t;
}

it('gives a long-held crew first use of the shared tug lane and leaves an independent lane open', () => {
  const off = dispatch(false);
  expect(off('D12')).toBeLessThan(off('E5'));
  expect(off('E5')).toBeGreaterThanOrEqual(360);
  expect(off('E5')).toBeLessThan(off('E9'));
  expect(off('F5')).toBeLessThan(off('E9'));
  expect(off('E7')).toBeGreaterThan(off('E5'));
});

it('does not protect a stale request when the older flight is waiting for a bag', () => {
  const off = dispatch(true);
  expect(off('E9')).toBeLessThan(510);
  expect(off('F5')).toBeLessThan(510);
  expect(off('E5')).toBeGreaterThanOrEqual(510);
});
