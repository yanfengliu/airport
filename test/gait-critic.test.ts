import { expect, it } from 'vitest';
import { judgeWalk, recordWalk, trials, type GaitTrial } from '../tools/visual/gait-critic.ts';

const record = (trial: GaitTrial) => [30, 60, 120].map(hz => recordWalk(trial, hz));
function failures(trial: GaitTrial, runs: ReturnType<typeof record>) {
  return judgeWalk(trial, runs).filter(f => f.severity !== 'pass').map(f => f.check);
}

it('detects a planted material point sliding even if the sole remains flat', () => {
  const trial = trials[0], runs = record(trial);
  expect(failures(trial, runs)).toEqual([]);
  const frames = runs[1].actors[0];
  const point = frames[0].shoes.map((shoe, side) => shoe.findIndex((_, i) =>
    i % 3 === 0 && shoe[i + 1] < .001 && frames[1].shoes[side][i + 1] < .001));
  const side = point.findIndex(i => i >= 0);
  expect(side).toBeGreaterThanOrEqual(0);
  frames[1].shoes[side][point[side]] += .035;
  expect(failures(trial, runs)).toEqual(['Sole drift, penetration and ankle gap (mm)']);
});

it('rejects a missed grip, a skipped pose, a paused move and incomplete data', () => {
  const trial = trials[0], runs = record(trial);
  const frame = runs[1].actors[0][100];
  frame.bag!.grip = .04;
  frame.points[3].x += .4;
  runs[2].pause = .001;
  expect(failures(trial, runs)).toEqual(expect.arrayContaining([
    'Pause stability', 'Handle gap and wheel height error (mm)', 'Fastest tracked point (m/s)',
    'Midpoint deviation (mm)', 'Same-time pose difference (mm)',
  ]));
  frame.bag = undefined;
  expect(failures(trial, runs)).toContain('Live skin and prop samples');
  runs[1].actors[0] = new Array(runs[1].actors[0].length);
  expect(failures(trial, runs)).toContain('Live skin and prop samples');
  expect(failures(trial, [])).toEqual(['Display rates']);
});

it('distinguishes two independent strides from two copies of the same cycle', () => {
  const trial = trials.find(t => t.members === 2)!;
  const runs = record(trial);
  expect(failures(trial, runs)).toEqual([]);
  for (const run of runs) {
    const [a, b] = run.actors;
    for (const [n, frame] of b.entries()) frame.shoes = a[n].shoes;
  }
  expect(failures(trial, runs)).toContain('Independent steps (%)');
});

it('resolves the same footfall through a change of pace at 30, 60 and 120 Hz', () => {
  const trial = trials.find(t => t.mode === 'accelerate')!;
  const runs = record(trial);
  expect(failures(trial, runs)).toEqual([]);
});
