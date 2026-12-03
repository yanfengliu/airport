// The rules of baggage handling in the library of behaviour (src/sim/behaviour/baggage/), each on a
// made-up scene of its own with made-up numbers, nothing of the airport: when a bag nobody takes is
// swept off a belt, and which an agent goes for in one trip; which flights may carry a bag whose
// owner is not aboard, and what comes off a hold to reach one. What the airport makes of them is
// held by its own tests (test/baggage-service.test.ts, test/bag-match.test.ts).
// Bound: the rules' bookkeeping, not where agents walk.

import { describe, expect, it } from 'vitest';
import { dueOff, sweep, type SweepTerms } from '../src/sim/behaviour/baggage/unclaimed.ts';
import { bagFliesAlone, dig } from '../src/sim/behaviour/baggage/match.ts';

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

describe('bags whose owner is not aboard', () => {
  it('fly on a flight within the country, and not on one abroad', () => {
    expect(bagFliesAlone('domestic')).toBe(true);
    expect(bagFliesAlone('abroad')).toBe(false);
  });

  // A made-up hold, loaded a cart at a time: 1 and 2 first, then 3 to 5, then 6, then 7 and 8.
  const hold = [[1, 2], [3, 4, 5], [6], [7, 8]];

  it('come off a hold with everything loaded after them, the last loaded first, and the rest goes back, the deepest first', () => {
    // A bag in the second load: the last two loads come off first, then its own; the others go back.
    expect(dig(hold, new Set([4]))).toEqual({ off: [[7, 8], [6], [3, 4, 5]], back: [[3, 5], [6], [7, 8]], found: [4] });
    // In the last load, nothing else comes off.
    expect(dig(hold, new Set([8]))).toEqual({ off: [[7, 8]], back: [[7]], found: [8] });
    // Two bags of one owner, in two loads: down to the deeper; an emptied load does not go back.
    expect(dig(hold, new Set([6, 2]))).toEqual({ off: [[7, 8], [6], [3, 4, 5], [1, 2]], back: [[1], [3, 4, 5], [7, 8]], found: [6, 2] });
  });

  it('leave a hold alone that holds none of them, and refuse a hold with a bag loaded twice', () => {
    expect(dig(hold, new Set([99]))).toEqual({ off: [], back: [], found: [] });
    expect(dig([], new Set([1]))).toEqual({ off: [], back: [], found: [] });
    expect(() => dig([[1, 2], [2]], new Set([1]))).toThrow();
  });
});
