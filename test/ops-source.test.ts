// The operations panel's numbers are the simulation's: movements that happened, in the hour they
// happened, whatever time of day the run starts. The app starts half an hour early, so a day opened
// at midnight runs through negative times, where "not happened yet" must not read as a time.

import { describe, expect, it } from 'vitest';
import { opsSnapshot } from '../src/app/ops-source.ts';
import { NOT_YET } from '../src/sim/airside/flights.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();

describe('operations panel numbers', () => {
  for (const [label, start] of [['midnight', 0], ['the morning peak', 8 * 3600]] as const) {
    it(`counts only movements that happened, in a day opened at ${label}`, () => {
      const sim = new Sim(layout, { seed: 7, startTime: start - 1800 });
      sim.run(1800 + 15 * 60);
      const ops = opsSnapshot(sim);
      const span = Math.max(600, Math.min(3600, sim.time - sim.startTime));
      let landed = 0;
      let airborne = 0;
      for (const v of sim.airside.book.visits.values()) {
        if (v.landedAt !== NOT_YET && v.landedAt > sim.time - span) landed += 1;
        if (v.airborneAt !== NOT_YET && v.airborneAt > sim.time - span) airborne += 1;
      }
      // No more in the window than the tower has cleared since the start.
      expect(landed).toBeLessThanOrEqual(sim.airside.tower.stats.landings);
      expect(airborne).toBeLessThanOrEqual(sim.airside.tower.stats.takeoffs);
      expect(ops.movements.arrivals).toBeCloseTo((landed * 3600) / span, 6);
      expect(ops.movements.departures).toBeCloseTo((airborne * 3600) / span, 6);
      // SFO lands at most about sixty an hour; a counter fooled by an unset time reads thousands.
      expect(ops.movements.arrivals).toBeLessThan(80);
      expect(ops.movements.departures).toBeLessThan(80);
      if (start === 0) expect(ops.movements.arrivalDelay).toBeLessThan(3600);
    });
  }
});

it('reconciles concessions, occupied claim slots and parked ramp teams at the morning peak', () => {
  const sim = new Sim(layout, {seed:7, startTime:8*3600, people:true});
  sim.warmUp(30*60, 0);
  const t = sim.terminals!, ids = new Set<number>();
  const { connections, recheck } = opsSnapshot(sim);
  expect(connections).toEqual(t.stats.internationalConnections);
  expect(connections?.rechecked).toBeGreaterThan(0);
  expect(recheck.map(d => d.area).sort()).toEqual(['A', 'G']);
  for (const row of recheck) {
    const q = t.queues.get(t.plan.recheck.find(d => d.area === row.area)!.id)!;
    expect(row).toMatchObject({ open: q.openServers, desks: q.servers.length });
  }
  const outlets = opsSnapshot(sim).concessions!;
  expect(outlets).toEqual(t.concessionSummary());
  expect(outlets.stock + outlets.unitsSold).toBe(outlets.openingStock + outlets.unitsDelivered);
  expect(outlets.estimatedRent).toBeGreaterThan(0);
  expect(outlets.estimatedRent).toBeLessThan(outlets.revenue);
  expect(outlets.revenue).toBeCloseTo(Object.values(t.stats.takings).reduce((a, b) => a + b, 0), 2);
  for (let i=0; i<t.fittings.carousels.length; i++) {
    for (const bag of t.carouselCases(i, sim.time)) {
      expect(ids.has(bag.id)).toBe(false);
      ids.add(bag.id);
    }
  }
  const jobs = sim.airside.aircraft.filter(a => a.phase === 'parked').map(a => t.currentRampJob(a.visit.id, sim.time));
  expect(opsSnapshot(sim).bags).toMatchObject({
    onBelts:ids.size, loading:jobs.filter(j => j?.direction === 'load').length,
    unloading:jobs.filter(j => j?.direction === 'unload').length, collected:t.stats.bags.collected,
    inSystem:t.stats.bags.pendingOutbound,
    // Every bag taken off a belt by the baggage service is held at its office.
    held:t.stats.bags.swept,
  });
  expect(t.stats.bags.arrived).toBeGreaterThan(0);
});
