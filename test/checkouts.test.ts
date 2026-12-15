import { describe, expect, it } from 'vitest';
import { Rng } from '../src/sim/rng.ts';
import { Checkouts } from '../src/sim/terminal/checkouts.ts';
import { Concessions } from '../src/sim/terminal/concessions.ts';

const noon = 12 * 3600;
const staffed = () => true;

function scene() {
  const shops = new Concessions([{ id: 1, kind: 'food', area: 'D', size: 120 }, { id: 2, kind: 'shop', area: 'D', size: 110 }], new Rng(5), noon);
  return { shops, tills: new Checkouts(shops, new Rng(7)) };
}

function party(person: number, size = 1) {
  return { person, serial: 100 + person, size, shop: 1, kind: 'food' as const, places: 2, latest: noon + 900 };
}

describe('a café with one cashier and room for one waiting party', () => {
  it('counts only unsuccessful checkout attempts, once per party, including a cancelled order', () => {
    const { tills } = scene();
    expect(tills.canJoin(1, 3, 2, noon, false)).toBe(false);
    expect(tills.summary().leftWithoutBuying).toBe(0);
    expect(tills.join(party(1, 3), noon, false)).toBeNull();
    const order = tills.join(party(2, 4), noon, true)!;
    expect(tills.summary().leftWithoutBuying).toBe(1);
    tills.cancel(order);
    tills.cancel(order);
    expect(tills.summary().leftWithoutBuying).toBe(2);
  });

  it('starts when the party reaches the till, serves in order and settles once after payment', () => {
    const { shops, tills } = scene();
    const start = shops.summary(noon, staffed);
    const first = tills.join(party(1, 3), noon, true)!;
    const second = tills.join(party(2), noon, true)!;
    expect(tills.join(party(3), noon, true)).toBeNull();
    expect(tills.line(1)).toEqual([first, second]);
    expect(tills.start(second, noon + 1, true)).toBe(false);
    expect(tills.start(first, noon + 4, true)).toBe(true);
    expect(tills.start(first, noon + 5, true)).toBe(false);
    expect(tills.summary()).toMatchObject({ waiting: 1, serving: 1, transactions: 0, leftWithoutBuying: 1 });
    const due = noon + 4 + first.handling + first.payment;
    expect(tills.pay(first, due - 0.5, true)).toBeNull();
    expect(tills.pay(first, due, false)).toBeNull();
    expect(shops.summary(due, staffed)).toEqual(start);
    const a = tills.pay(first, due, true)!;
    expect(tills.pay(first, due, true)).toBeNull();
    expect(tills.start(second, due + 1, true)).toBe(true);
    const end = due + 1 + second.handling + second.payment;
    const b = tills.pay(second, end, true)!;
    expect(tills.line(1)).toEqual([]);
    expect(shops.summary(end, staffed)).toMatchObject({ unitsSold: 4, stock: start.stock - 4, revenue: (a.cents + b.cents) / 100 });
    expect(tills.summary()).toEqual({ waiting: 0, serving: 0, transactions: 2, leftWithoutBuying: 1,
      meanWait: (due + 1 - noon + 4) / 2, meanService: (end - noon - 5) / 2 });
  });

  it('holds the last units for those ahead, releases them on cancellation and ignores old occupants of a slot', () => {
    const { shops, tills } = scene();
    while (shops.canServe(1, 4, noon, true)) shops.sell(1, 1, noon, true);
    const before = shops.summary(noon, staffed);
    const one = tills.join(party(1, 2), noon, true)!;
    expect(tills.join(party(2, 2), noon, true)).toBeNull();
    const next = tills.join(party(3), noon, true)!;
    expect(tills.start(one, noon, true)).toBe(true);
    tills.cancel(one);
    expect(tills.start(next, noon + 1, true)).toBe(true);
    const replacement = tills.join({ ...party(1, 2), serial: 1001 }, noon + 2, true)!;
    expect(replacement).toBeTruthy();
    tills.cancel(one);
    expect(tills.order(1, 101)).toBeUndefined();
    expect(tills.line(1)).toEqual([next, replacement]);
    expect(tills.pay(one, noon + 200, true)).toBeNull();
    expect(shops.summary(noon, staffed)).toEqual(before);
  });

  it('accounts for boarding time, patience, remaining service, closing time and breaks before taking money', () => {
    const { shops, tills } = scene();
    const before = shops.summary(noon, staffed);
    expect(tills.join(party(1), noon, false)).toBeNull();
    expect(tills.join({ ...party(1), latest: noon + 5 }, noon, true)).toBeNull();
    expect(tills.join({ ...party(1), latest: Infinity }, 23.5 * 3600 - 1, true)).toBeNull();
    const a = tills.join(party(1, 3), noon, true)!;
    expect(tills.start(a, noon, false)).toBe(false);
    expect(tills.start(a, noon + 1, true)).toBe(true);
    expect(tills.join({ ...party(2), latest: noon + a.handling + a.payment }, noon + 2, true)).toBeNull();
    const b = tills.join(party(3), noon + 3, true)!;
    tills.cancel(a);
    expect(tills.start(b, b.giveUp + 1, true)).toBe(false);
    tills.cancel(b);
    expect(shops.summary(noon, staffed)).toEqual(before);
    expect([...tills.pending()]).toEqual([]);
  });

  it('keeps cashier totals around the reference distribution over different party sizes', () => {
    const sample = () => {
      const { tills } = scene();
      const methods = new Set<string>();
      const times: number[] = [];
      for (let i = 0; i < 2000; i++) {
        const o = tills.join(party(i, [1, 1, 1, 1, 1, 2, 2, 2, 3, 3][i % 10]), noon, true)!;
        times.push(o.handling + o.payment);
        methods.add(o.method);
        tills.cancel(o);
      }
      const mean = times.reduce((a, b) => a + b) / times.length;
      const deviation = Math.sqrt(times.reduce((a, b) => a + (b - mean) ** 2, 0) / times.length);
      return { mean, deviation, methods };
    };
    const result = sample();
    expect(sample()).toEqual(result);
    expect(result.methods).toEqual(new Set(['cash', 'chip', 'tap']));
    expect(result.mean).toBeCloseTo(58.7, -1);
    expect(result.deviation).toBeGreaterThan(20);
    expect(result.deviation).toBeLessThan(35);
  });
});
