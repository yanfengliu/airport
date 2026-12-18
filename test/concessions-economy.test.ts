// Whole-class invariants for the SFO survey-calibrated concessions economy:
// monotonic purchase propensity across arrival lead-time bins, takeaway food allowed inside the
// 900 s sit-down meal margin, no orders after boarding opens, stock conservation across hourly
// cart deliveries, and RNG-free inspection & path previews.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();

describe('SFO concessions economy and hourly restocking', () => {
  it('increases multi-stop purchase propensity monotonically with time before boarding', () => {
    const d = CONFIG.concessions.demand;
    const rate = (minsBeforeBoard: number, connecting: number) => {
      const x = Math.max(-1, Math.min(1, (minsBeforeBoard - 80) / 60));
      const both = d.bothBase + d.bothTimeSlope * x + d.bothTransferBonus * connecting;
      const food = d.foodBase + d.foodTimeSlope * x + d.foodTransferBonus * connecting;
      const store = d.storeBase + d.storeTimeSlope * x;
      expect(both).toBeGreaterThan(0);
      expect(food).toBeGreaterThan(0);
      expect(store).toBeGreaterThan(0);
      expect(both + food + store).toBeLessThanOrEqual(1);
      return { both, foodAny: both + food, storeAny: both + store };
    };
    const bins = [20, 50, 80, 110, 140];
    for (const c of [0, 1]) {
      let prevBoth = -1;
      let prevFood = -1;
      for (const mins of bins) {
        const r = rate(mins, c);
        expect(r.both).toBeGreaterThan(prevBoth);
        expect(r.foodAny).toBeGreaterThan(prevFood);
        prevBoth = r.both;
        prevFood = r.foodAny;
      }
      // Beyond 140 min before boarding, propensity plateaus cleanly at x = 1.
      expect(rate(200, c)).toEqual(rate(140, c));
      // Connecting passengers have higher both-stop propensity than local passengers at the same lead.
      if (c === 1) expect(rate(100, 1).both).toBeGreaterThan(rate(100, 0).both);
    }
  });

  it('allows quick takeaway food inside the 900 s meal margin, blocks orders after boarding opens, and conserves stock across cart runs', () => {
    const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true });
    const t = sim.terminals!;
    const p = t.people;
    let quickTakeaway = 0;
    let sawInTransit = false;
    let sawActiveCarts = false;
    let sawDelivered = false;

    // Step across the 08:30 hourly supply cart dispatch and morning rush (45 simulated minutes).
    for (let k = 0; k < 2700 / CONFIG.dt; k += 1) {
      sim.step();
      if (k % 20 === 0) {
        const summary = t.concessionSummary();
        expect(summary.openingStock + summary.unitsDelivered).toBe(summary.stock + summary.unitsSold);
        expect(summary.inTransit).toBeGreaterThanOrEqual(0);
        if (summary.inTransit > 0) sawInTransit = true;
        if (summary.activeCarts > 0) sawActiveCarts = true;
        if (summary.unitsDelivered > 0) sawDelivered = true;
        for (const order of t['checkouts'].pending()) {
          const visit = t['book'].visits.get(p.visit[order.person]);
          expect(visit?.boardingOpen, `order while boarding open for #${order.serial}`).toBe(false);
          if (order.kind === 'food' && visit) {
            const spare = t['boardingStarts'](visit) - sim.time;
            if (spare < CONFIG.travellers.keepTime.margin) quickTakeaway += 1;
          }
        }
      }
    }

    const end = t.concessionSummary();
    expect(sawInTransit).toBe(true);
    expect(sawActiveCarts).toBe(true);
    expect(sawDelivered).toBe(true);
    expect(quickTakeaway).toBeGreaterThan(0);
    expect(end.deliveries).toBeGreaterThan(0);
    expect(end.transactions).toBeGreaterThan(500);
    expect(end.openingStock + end.unitsDelivered).toBe(end.stock + end.unitsSold);

    // Inspection and path previews must never touch any RNG stream.
    const beforeNext = t['shopRng'].next();
    const sim2 = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true });
    for (let k = 0; k < 200; k += 1) sim2.step();
    const t2 = sim2.terminals!;
    const snapBefore = t2['shopRng'].next();
    const sim3 = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true });
    for (let k = 0; k < 200; k += 1) sim3.step();
    const t3 = sim3.terminals!;
    for (let id = 0; id < t3.people.high; id += 1) {
      if (!t3.people.alive[id]) continue;
      t3.inspectPerson(t3.people.serial[id], sim3.time);
      t3.plannedPath(t3.people.serial[id]);
    }
    expect(t3['shopRng'].next()).toBe(snapBefore);
    expect(beforeNext).toBeGreaterThanOrEqual(0);
  }, 60_000);
});
