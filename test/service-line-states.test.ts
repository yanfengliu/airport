// Every state a small service line can reach, and the rules it keeps in each (test/helpers/service-line.ts):
// the line served longest waiting first, nobody in two places, nobody waiting beside a free open
// desk, a desk finishing each person once and only when their time is up, a closing desk still
// finishing its customer, the counts kept true, and from anywhere, with a desk open and nobody
// else coming, everyone served. A seeded day sees the orders of events it happens to make; this
// tries all of them, against the real ServiceQueue, for a few people at a few desks. Bound: the
// line's own bookkeeping, not where people stand or walk.

import { describe, expect, it } from 'vitest';
import { exploreServiceLine } from './helpers/service-line.ts';

/** What the exploration must reach, so that a rule cannot pass for want of the case that breaks it. */
const SITUATIONS = [
  'a closed desk finished its last customer',
  'a desk closed while serving',
  'called away from a desk',
  'called with others behind',
  'every desk busy with people waiting',
  'everyone waiting at once',
  'finished and joined again at once',
  'left a line they were not in',
  'someone behind gave up',
  'the longest waiting gave up',
];

describe('every state a small service line can reach', () => {
  it('keeps every rule for five people at two desks, whatever they and the desks do in between', () => {
    const { explored, reached } = exploreServiceLine({ people: 5, desks: 2 });
    expect(reached).toEqual(SITUATIONS);
    // Two desks, each closed or open, idle or serving one of five people with one or two ticks to
    // go, and the rest in line in every order: 8,718 states can be reached.
    expect(explored.states).toBe(8718);
  });

  it('keeps every rule for four people at three desks', () => {
    const { explored, reached } = exploreServiceLine({ people: 4, desks: 3 });
    expect(reached).toEqual(SITUATIONS);
    expect(explored.states).toBe(6212);
  });

  it('counts the states of the smallest line by hand: two people at one desk reach 26', () => {
    // The desk open or closed, and idle with nobody, A, B, A then B or B then A in line (10); or
    // serving A or B with one or two ticks to go while the other is in line or not (16).
    expect(exploreServiceLine({ people: 2, desks: 1 }).explored.states).toBe(26);
  });
});
