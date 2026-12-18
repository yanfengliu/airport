import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { classifyOutlet, Concessions, tradingHours } from '../src/sim/terminal/concessions.ts';

const HOUR = 3600;
const staffed = () => true;
const cafe = { id: 1, kind: 'food', size: 120, area: 'F', floor: 1, x: 0, y: 0 } as const;

describe('concessions', () => {
  it('classifies mapped outlets into price tiers and separates duty-free from duty-paid retail', () => {
    expect(classifyOutlet('food', "Peet's Coffee")).toEqual({ category: 'food', tier: 'drinks' });
    expect(classifyOutlet('food', 'San Francisco Brewing Co')).toEqual({ category: 'food', tier: 'restaurant' });
    expect(classifyOutlet('food', 'Boudin Bakery')).toEqual({ category: 'food', tier: 'counter' });
    expect(classifyOutlet('shop', 'DFS Duty Free')).toEqual({ category: 'dutyFree', tier: 'duty' });
    expect(classifyOutlet('shop', 'Duty-free shop')).toEqual({ category: 'dutyFree', tier: 'duty' });
    expect(classifyOutlet('shop', 'DFS Watches')).toEqual({ category: 'retail', tier: 'luxury' });
    expect(classifyOutlet('shop', 'Burberry')).toEqual({ category: 'retail', tier: 'luxury' });
    expect(classifyOutlet('shop', 'InMotion Entertainment')).toEqual({ category: 'retail', tier: 'specialty' });
    expect(classifyOutlet('shop', 'Green Apple Books')).toEqual({ category: 'retail', tier: 'gifts' });
    expect(classifyOutlet('shop', 'Hudson News')).toEqual({ category: 'retail', tier: 'essentials' });
  });

  it('separates gross purchases from the airport share and duty-paid from duty-free shops', () => {
    const now = 14 * HOUR;
    const shops = new Concessions([
      cafe,
      { ...cafe, id: 2, kind: 'shop', name: 'DFS Watches' },
      { ...cafe, id: 3, kind: 'shop', name: 'DFS Duty Free' },
      { ...cafe, id: 4, kind: 'shop', name: 'Duty-free shop' },
    ], new Rng(7), now);
    const sale = (id: number) => shops.sell(id, 3, now, true)!.cents;
    const food = sale(1), retail = sale(2), dutyFree = sale(3) + sale(4);
    const result = shops.summary(now, staffed);
    expect(result.revenue).toBe((food + retail + dutyFree) / 100);
    expect(result.sales).toEqual({ food: food / 100, retail: retail / 100, dutyFree: dutyFree / 100 });
    expect(result.estimatedRent).toBe(Math.round((food * 1050 + retail * 1620 + dutyFree * 2800) / 10000) / 100);
    expect(result.stock).toBe(result.openingStock - 12);
    expect(shops.sell(3, 2, now, false)).toBeNull();
    expect(shops.summary(now, staffed)).toEqual(result);
  });

  it('sells only available stock, while staffed and trading, and charges whole cents', () => {
    const now = 14 * HOUR;
    const shops = new Concessions([cafe], new Rng(7), now);
    const opening = shops.summary(now, staffed).stock;
    expect(shops.sell(1, 1, now, false)).toBeNull();
    expect(shops.sell(1, 1, 23.5 * HOUR, true)).toBeNull();
    expect(shops.sell(1, opening + 1, now, true)).toBeNull();
    expect(shops.sell(1, 1.5, now, true)).toBeNull();
    const sale = shops.sell(1, opening, now, true)!;
    expect(sale.area).toBe('F');
    expect(Number.isInteger(sale.cents)).toBe(true);
    expect(shops.summary(now, staffed)).toMatchObject({ open: 1, soldOut: 1, stock: 0, unitsSold: opening, revenue: sale.cents / 100 });
    expect(shops.sell(1, 1, now, true)).toBeNull();
    expect(shops.summary(now, () => false)).toMatchObject({ open: 0, soldOut: 0 });
    expect(tradingHours((5 - 24) * HOUR)).toBe(true);
    expect(tradingHours((23.5 - 24) * HOUR)).toBe(false);
  });

  it('dispatches bounded supply carts on the half-hour, tracks in-transit goods, and conserves stock across midnight', () => {
    // 12 shops split into two concourses (6 each -> ceil(6 / 4) = 2 carts per depot).
    const outlets = Array.from({ length: 12 }, (_, i) => ({
      ...cafe,
      id: i,
      area: i < 6 ? 'F' : 'G',
      x: (i % 6) * 25,
      y: 0,
    }));
    const now = 6 * HOUR;
    const shops = new Concessions(outlets, new Rng(2), now);
    const opening = shops.summary(now, staffed).stock;
    for (const outlet of outlets) {
      while (shops.canServe(outlet.id, 1, now, true)) shops.sell(outlet.id, 1, now, true);
    }
    const at = 6.5 * HOUR;
    shops.advance(at - 0.5);
    expect(shops.summary(at - 0.5, staffed)).toMatchObject({ deliveries: 0, soldOut: 12, stock: 0, inTransit: 0, activeCarts: 0 });

    // At exact dispatch time, carts are loaded and in transit; shelves are not yet unloaded.
    shops.advance(at);
    const dispatched = shops.summary(at, staffed);
    expect(dispatched.deliveries).toBe(4);
    expect(dispatched.activeCarts).toBe(4);
    expect(dispatched.inTransit).toBeGreaterThan(0);
    expect(dispatched.unitsDelivered).toBe(0);
    expect(dispatched.stock).toBe(0);
    // Repeated advance at the same timestamp must not double-dispatch or mutate state.
    shops.advance(at);
    expect(shops.summary(at, staffed)).toEqual(dispatched);

    // After 25 minutes, all carts from the 06:30 wave have finished unloading and returned.
    const unloadedAt = at + 25 * 60;
    shops.advance(unloadedAt);
    const received = shops.summary(unloadedAt, staffed);
    expect(received.inTransit).toBe(0);
    expect(received.activeCarts).toBe(0);
    expect(received.unitsDelivered).toBe(dispatched.inTransit);
    expect(received.stock).toBe(opening - received.unitsSold + received.unitsDelivered);
    expect(received.unitsDelivered).toBeLessThanOrEqual(4 * CONFIG.concessions.unitsPerLoad);

    // Coarse jump across midnight processes every intermediate wave cleanly without overflow.
    const nextDayAt = 24 * HOUR + 7 * HOUR;
    shops.advance(nextDayAt);
    const nextDay = shops.summary(nextDayAt, staffed);
    expect(nextDay.soldOut).toBe(0);
    expect(nextDay.inTransit).toBe(0);
    expect(nextDay.stock).toBe(12 * Math.round(cafe.size * CONFIG.concessions.food.unitsPerSquareMetre));
    expect(nextDay.stock).toBe(opening - nextDay.unitsSold + nextDay.unitsDelivered);
  });

  it('starts mid-day with reproducible shelves and skips trivial drops under minDrop', () => {
    const now = 14 * HOUR;
    const run = () => {
      const shops = new Concessions([cafe], new Rng(8), now);
      shops.advance(now);
      const start = shops.summary(now, staffed);
      // Sell 5 units (>= minDrop = 4) so the next hourly cart dispatches and unloads.
      shops.sell(1, 5, now, true);
      shops.advance(15 * HOUR);
      return [start, shops.summary(15 * HOUR, staffed)];
    };
    const [start, after] = run();
    expect(start).toMatchObject({ deliveries: 0, unitsSold: 0, unitsDelivered: 0, inTransit: 0 });
    expect(after).toMatchObject({ deliveries: 1, unitsSold: 5, inTransit: 0 });
    expect(after.unitsDelivered).toBeGreaterThanOrEqual(5);
    expect(run()).toEqual([start, after]);
  });

  it('serves shops skipped on the previous run when demand repeatedly empties the shelves', () => {
    const outlets = Array.from({ length: 4 }, (_, id) => ({ ...cafe, id, size: 300, x: id * 10 }));
    const shops = new Concessions(outlets, new Rng(5), 6 * HOUR);
    const empty = (now: number) => {
      for (const { id } of outlets) {
        while (shops.canServe(id, 1, now, true)) shops.sell(id, 1, now, true);
      }
    };
    empty(6 * HOUR);
    const served = new Set<number>();
    for (const hour of [7, 8, 9, 10]) {
      const now = hour * HOUR;
      shops.advance(now);
      for (const { id } of outlets) if (shops.canServe(id, 1, now, true)) served.add(id);
      empty(now);
    }
    expect(served.size).toBe(outlets.length);
  });
});
