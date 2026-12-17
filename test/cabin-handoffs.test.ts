import { expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { BRIDGE_FLOW } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('carries real parties, their identities and cases through both directions at a working stand', () => {
  const start = 8 * 3600;
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: start, people: true });
  const t = sim.terminals!, p = t.people;
  const visit = sim.airside.aircraft.find(a => a.visit.stand === 'C11')!.visit;
  const inbound = new Set<number>(), outbound = new Set<number>();
  let off = 0, on = 0, cases = 0, hold = false, turning = false;
  while (!visit.doorsClosed && sim.time < start + 3000) {
    sim.step();
    const arrival = t.inboundCabins.get(visit);
    const departure = t.outboundCabins.get(visit);
    for (const id of p['crossings'].keys()) {
      if (t.bridges.flightOf(id) !== visit) continue;
      const serial = p.serial[id], size = p.size[id];
      if (p.bridge[id] === BRIDGE_FLOW.arriving) {
        if (inbound.has(serial)) continue;
        const source = arrival!.parties.find(q => q.serial === serial)!;
        expect(source.person).toBe(id);
        expect(source.bags).toBe(p.cabinLuggage[id]);
        expect(source.travellers).toHaveLength(size);
        off += size;
        inbound.add(serial);
      } else {
        if (outbound.has(serial)) continue;
        const group = departure!.passengers.filter(q => q.party.serial === serial);
        expect(group).toHaveLength(size);
        expect(group[0].party.person).toBe(id);
        expect(group.filter(q => q.bagTime > 0)).toHaveLength(p.cabinLuggage[id]);
        cases += p.cabinLuggage[id];
        on += size;
        outbound.add(serial);
      }
    }
    if (departure && departure.room < 0) hold = true;
    if (departure && departure.settled < visit.boarded) {
      expect(visit.doorsClosed).toBe(false);
      turning = true;
    }
  }
  expect(off).toBeGreaterThan(100);
  expect(off).toBe(visit.rotation.paxIn);
  expect(on).toBeGreaterThan(100);
  expect(on).toBe(visit.boarded);
  // Most of these parties were created at their gate before the first tick.
  expect(cases).toBeGreaterThan(10);
  expect(cases).toBeLessThan(on);
  expect(hold && turning).toBe(true);
  expect(visit.doorsClosed).toBe(true);
  const seats = t.outboundCabins.get(visit)!;
  expect(seats.settled).toBe(on);
  expect(new Set(seats.passengers.map(q => q.route.seat.index)).size).toBe(on);
  expect(seats.passengers.every(q => q.party.person === -1 && outbound.has(q.party.serial))).toBe(true);
  expect(t.bridges.occupied(visit)).toBe(false);
}, 60000);
