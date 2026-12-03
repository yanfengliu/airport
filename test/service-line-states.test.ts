// The airport's lines (src/sim/terminal/queue.ts) keep the rules of a line served at a row of
// counters (src/sim/behaviour/lines/line.ts, explored in test/behaviour-lines.test.ts) with their
// ropes and the crowd past them: every state four people at two desks of a roped line can reach,
// the line's own bookkeeping against the rules' account (test/helpers/service-line.ts): the line
// served longest waiting first, nobody in two places, nobody waiting beside a free open desk, a
// desk finishing each person once, only once they have reached it and only when their time is
// up, a closing desk still finishing its customer, the counts kept true, and from anywhere, with a
// desk open and nobody else coming, everyone served. Bound: the line's own bookkeeping, not where
// people stand or walk.

import { describe, expect, it } from 'vitest';
import { ServiceQueue } from '../src/sim/terminal/queue.ts';
import { SITUATIONS, exploreServiceLine } from './helpers/service-line.ts';

/** A roped line 8 m by 4 with `desks` desks at its head. */
const roped = (desks: number): ServiceQueue => new ServiceQueue({ x: 0, y: 0, heading: 0, length: 8, width: 4 }, Array.from({ length: desks }, (_, i) => ({ x: 6, y: (i - (desks - 1) / 2) * 2 })));

describe('every state a small line of the airport can reach', () => {
  it('keeps every rule of a line for four people at two desks, roped', () => {
    const { explored, reached } = exploreServiceLine({ people: 4, desks: 2 }, roped);
    expect(reached).toEqual(SITUATIONS);
    expect(explored.states).toBe(18_231);
  });
});
