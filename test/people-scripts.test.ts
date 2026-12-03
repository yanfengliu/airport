// A person's script in the terminals' people (src/sim/terminal/people.ts): steps run in order to the
// last, each a kind and one argument, fourteen at most. A member of staff going off duty is walked
// back to their door and told to leave there; with the leave step's argument missing, the script
// came up half a step short, and they stood in the door for good. A script of more steps than a
// person holds lost its last ones the same way, unseen, until it was refused.
// Bound: the script's bookkeeping, on one person with no floor to walk; the walks are the people's.

import { describe, expect, it } from 'vitest';
import { People, ROLE, STEP } from '../src/sim/terminal/people.ts';

describe('a script', () => {
  it('runs to its last step: one walked to a point and told to leave is gone, from that point', () => {
    const people = new People(4, [], () => 0);
    const id = people.add(ROLE.security, 0, 0, 0, 1.3, 0, 0);
    people.setScript(id, [STEP.point, people.addPoint(3, 4), STEP.leave, 0]);
    const seen: [number, number][] = [];
    for (let tick = 0; tick < 20 && people.alive[id]; tick += 1) {
      seen.push([people.x[id], people.y[id]]);
      people.step(tick * 0.5, 0.5, 0, 1);
    }
    expect(people.alive[id]).toBe(0);
    // Five metres at 1.3 m/s, 0.65 m a tick: there after eight ticks, and gone at the ninth.
    expect(seen.length).toBe(9);
    expect(seen.at(-1)).toEqual([3, 4]);
  });

  it('is pairs of a step and its argument: a step without its argument is refused', () => {
    const people = new People(4, [], () => 0);
    const id = people.add(ROLE.security, 0, 0, 0, 1.3, 0, 0);
    expect(() => people.setScript(id, [STEP.point, people.addPoint(3, 4), STEP.leave])).toThrow(/pairs/);
  });

  it('holds 14 steps at most: a longer script is refused, not cut short of its last steps', () => {
    const people = new People(4, [], () => 0);
    const id = people.add(ROLE.security, 0, 0, 0, 1.3, 0, 0);
    const point = people.addPoint(3, 4);
    // Fourteen, the last of them the leave: it runs to the end.
    people.setScript(id, [...Array.from({ length: 13 }, () => [STEP.point, point]).flat(), STEP.leave, 0]);
    for (let tick = 0; tick < 40 && people.alive[id]; tick += 1) people.step(tick * 0.5, 0.5, 0, 1);
    expect(people.alive[id]).toBe(0);
    // Fifteen: refused.
    const next = people.add(ROLE.security, 0, 0, 0, 1.3, 0, 0);
    expect(() => people.setScript(next, [...Array.from({ length: 14 }, () => [STEP.point, point]).flat(), STEP.leave, 0])).toThrow(/at most 14/);
  });
});
