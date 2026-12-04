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
// On 30 November, the step a walker chose came to count what a wall adds to it; a walker heads for
// the nearest-the-goal cell in sight and never for one further than the last; the plan cuts
// doorways where the map draws walls without them (src/sim/terminal/doorways.ts); and the walls
// between lines and their own desks are opened. Ten minutes then held about 560 steps through
// walls, 490 through furniture, 200 ending inside a piece and 330 through shops' and restrooms'
// walls, most of them people walking straight to a point, standing in a line or going to their
// server, and walkers on the few metres after stepping across from one floor to the next. What
// remains is held below and lowered as it is fixed.
//
// In and around the airport's lines, the same ten minutes (tools/studies/lines.ts; the two studies
// watch one run, since the half hour the app warms the airport up for is most of either). On 29
// November a gate's boarding scan could finish with the passenger still 17.6 m from the reader,
// people called to a security lane crossed the line's ropes to reach it, people moving up a line
// cut across its lanes at the turns, and walkers going elsewhere walked through lines' ropes some
// 5,000 times in ten minutes. Now a service ends only once the person has reached the desk and
// been there their share of it; people in a line move up along it and turn between lanes in the
// gaps the ropes leave; someone called leaves by the line's head; walkers go round lines' ropes as
// round walls. On 30 November people joining a line still went straight from where their walk to
// it ended to their place, across its empty lanes (749 times in ten minutes); now they go round
// the ropes to the entrance, or to the open back of the first lane when their place is in it, and
// someone bound for the crowd past the ropes from between them goes along the line to its entrance
// and out (2). What remains is held below and lowered as it is fixed.
//
// On 3 December, with the floors kept off the roads that run through them (docs/design/storeys.md),
// arrivals coming down at D's exit, over the edge of a road the ground floor stops short of, stepped
// off the paving and through the glass along it onto the floor, 616 steps in ten minutes; now
// someone who comes onto a floor where there is none under them steps onto the nearest of it, and
// nobody steps through that glass or onto a road.
//
// On 4 December (review 0 of work unit 9, F12), someone moved straight to a point, along a line or
// up to a desk, across the step between two buildings' storeys, kept the height they left; now
// anyone standing on a floor is at its height where they stand.
//
// On 4 December too (F10), someone coming onto another floor stayed where they stood if that was in
// a cell of it, though it might be beyond the glass along a road, and was put at the middle of the
// nearest cell if it was not, on one slab too: past every checkpoint's lanes and at every exit,
// 4 to 9 m on, through what was between, 260 of 362 changes of floor in ten minutes. Now on one
// slab they stay where they stand and walk on to the nearest cell they can see, and only those
// going to another storey are put on it: where they stand if that is in its nearest cell with
// nothing between them and its middle, else at that middle. Exits D and F stood among their
// checkpoints' lanes, and everyone leaving by them walked through a belt to it (at D, 55 steps
// ending inside one in these ten minutes); now they stand where their gates walk to them through
// nothing.

import { describe, expect, it } from 'vitest';
import { appSim } from '../tools/studies/study.ts';
import { watchEveryone, type EveryoneStudy } from '../tools/studies/everyone.ts';
import { studyLines, type LineStudy } from '../tools/studies/lines.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

/** Ten minutes from 07:00 on seed 8, as the app opens it, with both studies watching each step. */
const studies = once((): { everyone: EveryoneStudy; lines: LineStudy } => {
  const sim = appSim(loadLayoutFromDisk(), 8, 7 * 3600);
  const everyone = watchEveryone(sim, 1);
  const lines = studyLines(sim, 1200, 0, everyone.look);
  return { everyone: everyone.study, lines };
});
const total = (rule: string): number => Object.entries(studies().everyone.counts).filter(([k]) => k.startsWith(`${rule}:`)).reduce((n, [, v]) => n + v, 0);
const crossings = (doing: string): number => studies().lines.byDoing[`rope: ${doing}`] ?? 0;

describe('everyone walking in the terminals, ten minutes from 07:00', () => {
  it('walks round furniture, seldom through it or into it', () => {
    expect(Object.values(studies().everyone.steps).reduce((a, b) => a + b, 0)).toBeGreaterThan(500_000);
    expect(total('furniture')).toBeLessThan(700);
    expect(total('inside')).toBeLessThan(300);
  });

  it('keeps walls between rooms, held where the map gives them no door', () => {
    expect(total('wall')).toBeLessThan(750);
    expect(total('room')).toBeLessThan(450);
  });

  it('moves nobody more than a step at a time on a floor', () => {
    expect(total('jump')).toBe(0);
  });

  it('keeps everyone off the roads that run through the floors, behind the glass along them', () => {
    expect(total('road')).toBe(0);
  });

  it('keeps everyone at the height of the floor where they stand, however they moved there', () => {
    expect(total('height')).toBe(0);
  });

  it('lands everyone who comes onto another floor on it, off the roads, on their side of the glass along them', () => {
    // 390 changes of floor on 4 December, as many again before the ten minutes.
    expect(studies().everyone.landed).toBeGreaterThan(250);
    expect(total('landing')).toBe(0);
  });
});

describe('walking in and around the lines, ten minutes from 07:00', () => {
  it('serves people at the desk, lane, booth or reader that called them', () => {
    expect(studies().lines.served).toBeGreaterThan(400);
    // Within a metre of the server when the service ends, every one.
    expect(studies().lines.endDistances.filter((d) => d > 1)).toEqual([]);
  });

  it('brings people called out of a line by its head and across to their server, seldom through a rope', () => {
    expect(crossings('served')).toBeLessThan(300);
  });

  it('moves people up a line along it, turning between its lanes where the ropes leave room', () => {
    expect(crossings('queued, moving up')).toBeLessThan(100);
  });

  it('brings people joining a line round its ropes and in, not across its lanes', () => {
    expect(crossings('queued, joining')).toBeLessThan(15);
  });

  it('sends walkers going elsewhere round the lines rather than through their ropes', () => {
    expect(crossings('walk, passing another line') + crossings('toPoint, passing another line')).toBeLessThan(2900);
  });
});
