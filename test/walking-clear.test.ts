// Everyone in the terminals, passengers and staff alike, followed every step for ten minutes of
// the real airport (tools/studies/everyone.ts, seed 8 from 07:00, as the app opens it), for steps
// through what nobody walks through. On 30 November, ten minutes held 3,877 steps through
// furniture (x-ray belts, booths, gondolas, podiums, tables), 1,590 steps ending inside a piece,
// 6,364 steps through indoor walls and 2,571 through shops' walls and glass. The walking grid's
// 2.5 m cells counted a piece of furniture only where it covered a cell's middle, which a belt,
// booth or gondola often does not; now the sides of every piece are walls to walkers, and a walker
// whose way to its place in the next cell would cut a wall's end, a piece or a rope aims for the
// cell's middle instead. The walls and glass drawn round shops, cafés, lounges and restrooms were
// not walls to the grid at all; now they are, but for their doors and open sides.
//
// What remains is held below and lowered as it is fixed. Most of it is the grid's own way through
// a wall where the map has no door (a step across a wall costs a long way round, but is allowed),
// and a few walls drawn between check-in desks and the hall they serve.

import { describe, expect, it } from 'vitest';
import { appSim } from '../tools/studies/study.ts';
import { studyEveryone, type EveryoneStudy } from '../tools/studies/everyone.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const study = once((): EveryoneStudy => studyEveryone(appSim(loadLayoutFromDisk(), 8, 7 * 3600), 1200, 1));
const total = (rule: string): number => Object.entries(study().counts).filter(([k]) => k.startsWith(`${rule}:`)).reduce((n, [, v]) => n + v, 0);

describe('everyone walking in the terminals, ten minutes from 07:00', () => {
  it('walks round furniture, seldom through it or into it', () => {
    expect(Object.values(study().steps).reduce((a, b) => a + b, 0)).toBeGreaterThan(500_000);
    expect(total('furniture')).toBeLessThan(2000);
    expect(total('inside')).toBeLessThan(900);
  });

  it('keeps walls between rooms, held where the map gives them no door', () => {
    expect(total('wall')).toBeLessThan(5500);
    expect(total('room')).toBeLessThan(1100);
  });

  it('moves nobody more than a step at a time on a floor', () => {
    expect(total('jump')).toBe(0);
  });
});
