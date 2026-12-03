// The rules of baggage handling in the library of behaviour (src/sim/behaviour/baggage/), each on a
// made-up scene of its own with made-up numbers, nothing of the airport: when a bag nobody takes is
// swept off a belt, and which an agent goes for in one trip. What the airport makes of them is held
// by its own tests (test/baggage-service.test.ts).
// Bound: the rules' bookkeeping, not where agents walk.

import { describe, expect, it } from 'vitest';
import { dueOff, sweep, type SweepTerms } from '../src/sim/behaviour/baggage/unclaimed.ts';

describe('bags nobody takes', () => {
  const terms: SweepTerms = { after: 1200, carry: 2 };

  it('are due off a belt once they have gone round for the time the sweep allows, and not before', () => {
    expect(dueOff(1000, 2199, terms)).toBe(false);
    expect(dueOff(1000, 2200, terms)).toBe(true);
    expect(dueOff(1000, 9000, terms)).toBe(true);
    // Not yet on the belt: not due.
    expect(dueOff(3000, 2200, terms)).toBe(false);
  });

  it('are taken the longest gone round first, as many as an agent carries', () => {
    const left = [{ id: 1, fedAt: 500 }, { id: 2, fedAt: 100 }, { id: 3, fedAt: 1900 }, { id: 4, fedAt: 300 }];
    expect(sweep(left, 2000, terms).map((b) => b.id)).toEqual([2, 4]);
    // One due: that one alone; none due: none.
    expect(sweep(left, 1350, terms).map((b) => b.id)).toEqual([2]);
    expect(sweep(left, 1000, terms)).toEqual([]);
    expect(sweep([], 9000, terms)).toEqual([]);
    // An agent with hands for three takes three.
    expect(sweep(left, 9000, { after: 1200, carry: 3 }).map((b) => b.id)).toEqual([2, 4, 1]);
  });

  it('refuses a sweep with no time to wait or no bag to carry', () => {
    expect(() => dueOff(0, 10, { after: 0, carry: 2 })).toThrow();
    expect(() => sweep([{ fedAt: 0 }], 10, { after: 600, carry: 0 })).toThrow();
  });
});
