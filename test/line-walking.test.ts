// How people walk in and around the airport's lines, followed every step for ten minutes of the
// real airport (tools/studies/lines.ts, seed 8 from 07:00, as the app opens it). On 29 November a
// gate's boarding scan could finish with the passenger still 17.6 m from the reader, people called
// to a security lane crossed the line's ropes to reach it, people moving up a line cut across its
// lanes at the turns, and walkers going elsewhere walked through lines' ropes some 5,000 times in
// ten minutes.
//
// Now a service ends only once the person has reached the desk and been there their share of it;
// people in a line move up along it and turn between lanes in the gaps the ropes leave; someone
// called leaves by the line's head; walkers go round lines' ropes as round walls. What remains is
// held below and lowered as it is fixed: joining a short line still cuts across its empty lanes
// (the ropes do not shorten the way a real checkpoint's belts are reset), and the walking grid's
// 2.5 m cells do not see every rope in a walker's way.

import { describe, expect, it } from 'vitest';
import { appSim } from '../tools/studies/study.ts';
import { studyLines, type LineStudy } from '../tools/studies/lines.ts';
import { once } from './helpers/once.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const study = once((): LineStudy => studyLines(appSim(layout, 8, 7 * 3600), 1200, 0));
const crossings = (doing: string): number => study().byDoing[`rope: ${doing}`] ?? 0;

describe('walking in and around the lines, ten minutes from 07:00', () => {
  it('serves people at the desk, lane, booth or reader that called them', () => {
    expect(study().served).toBeGreaterThan(400);
    // Within a metre of the server when the service ends, every one.
    expect(study().endDistances.filter((d) => d > 1)).toEqual([]);
  });

  it('brings people called out of a line by its head and across to their server, seldom through a rope', () => {
    expect(crossings('served')).toBeLessThan(300);
  });

  it('moves people up a line along it, turning between its lanes where the ropes leave room', () => {
    expect(crossings('queued, moving up')).toBeLessThan(150);
  });

  it('sends walkers going elsewhere round the lines rather than through their ropes', () => {
    expect(crossings('walk, passing another line') + crossings('toPoint, passing another line')).toBeLessThan(2900);
  });
});
