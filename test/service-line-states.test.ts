// Every state a small service line can reach, and the rules it keeps in each (test/helpers/service-line.ts):
// the line served longest waiting first, nobody in two places, nobody waiting beside a free open
// desk, a desk finishing each person once, only once they have reached it and only when their time
// is up, a closing desk still finishing its customer, the counts kept true, and from anywhere, with
// a desk open and nobody else coming, everyone served. A seeded day sees the orders of events it
// happens to make; this tries all of them, against the real ServiceQueue, for a few people at a
// few desks. Bound: the line's own bookkeeping, not where people stand or walk.

import { describe, expect, it } from 'vitest';
import { exploreServiceLine } from './helpers/service-line.ts';

/** What the exploration must reach, so that a rule cannot pass for want of the case that breaks it. */
const SITUATIONS = [
  'a closed desk finished its last customer',
  'a desk closed while serving',
  'called away from a desk',
  'called with others behind',
  'came late to the desk',
  'every desk busy with people waiting',
  'everyone waiting at once',
  'finished and joined again at once',
  'left a line they were not in',
  'someone behind gave up',
  'the longest waiting gave up',
];

describe('every state a small service line can reach', () => {
  it('keeps every rule for four people at two desks, whatever they and the desks do in between', () => {
    const { explored, reached } = exploreServiceLine({ people: 4, desks: 2 });
    expect(reached).toEqual(SITUATIONS);
    // Two desks, each closed or open, idle or serving one of four people who has or has not yet
    // reached it, with their service's length and what is left of it, and the rest in line in
    // every order: 18,231 states can be reached.
    expect(explored.states).toBe(18_231);
  });

  it('keeps every rule for three people at three desks', () => {
    const { explored, reached } = exploreServiceLine({ people: 3, desks: 3 });
    // Three people cannot keep three desks busy and wait besides.
    expect(reached).toEqual(SITUATIONS.filter((s) => s !== 'every desk busy with people waiting'));
    expect(explored.states).toBe(30_844);
  });

  it('counts the states of the smallest line by hand: two people at one desk reach 82', () => {
    // The desk open or closed and idle, with nobody, A, B, A then B or B then A in line: 10. Or
    // serving A or B, the other in line or not, the desk open or closed (8 ways), in one of 9
    // states of the service: not yet at the desk with a 1-tick service 1 or 0 ticks from its time
    // or a 2-tick service 2, 1 or 0 from it (5); at the desk with 1 or half a tick left of a 1-tick
    // service, or 2 or 1 of a 2-tick one (4). 10 + 8 × 9 = 82.
    expect(exploreServiceLine({ people: 2, desks: 1 }).explored.states).toBe(82);
  });
});
