import { Quaternion, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { critiqueBodyFrames } from '../tools/visual/body-critic.ts';
import { bodyTrials, sampleBodyMotion, stressTrial, type BodyFrame } from '../tools/visual/body-samples.ts';

const trial = bodyTrials[0];

it('accepts constant motion through a half turn and detects repeated pops, a lost grip and a case kick', () => {
  const frames = Array.from({ length: 61 }, (_, i): BodyFrame => {
    const time = i / 60, points: BodyFrame['points'] = {}, turns: BodyFrame['turns'] = {};
    for (const name of ['head', 'roller', ...['left', 'right'].flatMap(side =>
      ['wrist', 'palm', 'elbow', 'ankle'].map(part => side + ' ' + part))]) points[name] = new Vector3(time, 0, 0);
    for (const name of ['left hand', 'right hand', 'roller']) {
      const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI + time - 0.5);
      // Two signs represent the same rotation.
      turns[name] = i % 2 ? q : new Quaternion(-q.x, -q.y, -q.z, -q.w);
    }
    return { time, phase: time, stage: i < 54 ? 'test lift' : 'step aside', points, turns,
      gaps: { door: 0.001, support: 0.002, both: 0.003, slide: 0.004 } };
  });
  const run = () => critiqueBodyFrames({ ...trial, duration: 0.9, step: 0.1, offset: -0.1 }, frames);
  expect(run().every(f => f.severity === 'pass')).toBe(true);
  frames[18].points['left elbow'].z += 0.25;
  frames[39].points['left elbow'].z += 0.20;
  frames[23].turns['right hand'].identity();
  frames[29].gaps.support = 0.045;
  frames[31].points.roller.y += 0.085;
  frames[46].turns.roller.identity();
  frames[54].points['right ankle'].x += 0.18;
  const failures = run().filter(f => f.severity === 'fail');
  expect(failures.map(f => f.check)).toEqual(expect.arrayContaining([
    'Elbow path', 'Hand rotation', 'Case support', 'Roller path', 'Roller rotation', 'Step from locker',
  ]));
  expect(failures.find(f => f.check === 'Elbow path')!.peaks).toMatchObject([
    { time: 0.2, value: 250, at30Hz: 250 }, { time: 0.55, value: 200, at30Hz: 200 },
  ]);
  expect(critiqueBodyFrames(trial, [])[0].severity).toBe('unavailable');
  frames[11].points['left wrist'].x = NaN;
  delete frames[45].gaps.slide;
  expect(run().find(f => f.check === 'Grip path')!.severity).toBe('unavailable');
  expect(run().find(f => f.check === 'Final push')!.severity).toBe('unavailable');
});

it('keeps the dressed 26F elbows continuous through both releases at common 30 and 60 Hz samples', () => {
  const frames = sampleBodyMotion(trial, 60);
  const half = sampleBodyMotion(trial, 30);
  const metrics = critiqueBodyFrames(trial, frames);
  expect(metrics.filter(f => f.severity === 'fail' || f.severity === 'unavailable')).toEqual([]);
  let drift = 0;
  for (let i = 0; i * 2 < frames.length; i++) {
    const a = frames[i*2], b = half[i];
    for (const [key, v] of Object.entries(a.points)) drift = Math.max(drift, v.distanceTo(b.points[key]));
    for (const [key, q] of Object.entries(a.turns)) drift = Math.max(drift, q.angleTo(b.turns[key]));
    expect(a.gaps).toEqual(b.gaps);
  }
  expect(drift).toBeLessThan(1e-6);
  // The lift clock can redistribute time between pushing and raising.
  // Require every sample from first weight to shelf contact across
  // both rates, including the two ends, with at least 3 s of support.
  for (const [hz, samples] of [[60, frames], [30, half]] as const) {
    const lifting = samples.filter(f => f.phase >= .302 && f.phase <= .73);
    expect(lifting.length).toBeGreaterThanOrEqual(3 * hz);
    expect(samples.filter(f => 'support' in f.gaps).map(f=>f.time)).toEqual(lifting.map(f=>f.time));
    expect(lifting[0].phase).toBeLessThan(.31);
    expect(lifting.at(-1)!.phase).toBeGreaterThan(.72);
  }
  for (const check of ['Case support', 'Two-hand support', 'Final push', 'Door contact', 'Step from locker']) {
    expect(metrics.find(f => f.check === check)?.severity).toBe('pass');
  }
  expect(metrics.find(f => f.check === 'Elbow path')?.value).toBeLessThan(60);
  let turn = 0;
  for (let i = 1; frames[i].phase < 0.072; i++) {
    turn = Math.max(turn, frames[i].turns['right hand'].angleTo(frames[i-1].turns['right hand']));
  }
  expect(turn).toBeLessThan(12 * Math.PI / 180);
});

it('supports the low-reach lift and distinguishes a released door from a dropped case', () => {
  const small = bodyTrials[2], frames = sampleBodyMotion(small, 60);
  const scores = critiqueBodyFrames(small, frames);
  for (const check of ['Case support', 'Two-hand support']) {
    expect(scores.find(f => f.check === check)?.severity).toBe('pass');
  }
  const door = scores.find(f => f.check === 'Door contact')!;
  const gap = Math.max(...frames.map(f => f.gaps.door ?? 0));
  expect(door.severity).toBe(gap > 0.012 ? 'warn' : 'pass');
  expect(door.value).toBeCloseTo(1000 * gap, 2);
  expect(stressTrial(7)).toEqual(stressTrial(7));
  expect(stressTrial(8).key).not.toEqual(stressTrial(7).key);
});
