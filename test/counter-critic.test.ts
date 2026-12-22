import { expect, it } from 'vitest';
import { critiqueCounter, type CounterMovie } from '../tools/visual/counter-critic.ts';
import { loadAt } from '../src/sim/terminal/checkin-load.ts';

function clip(): CounterMovie {
  const load = loadAt(0, 0, 0, 10, 0, [1, 2, 3], -6.5, 22.8, 4);
  const shot = {
    target: { load, size: 4, serial: 10, start: 0 }, lead: 3440,
    camera: { width: 2560, height: 1440, exposure: 1, pixelRatio: 1 },
    frames: Array.from({ length: 440 }, (_, i) => {
      const time = (3440 + i * 40) / 1000;
      return {
        ms: i * 40, time, visible: true, exposure: 1, error: 0,
        cases: load.ids.map((id, k) => {
          // 23 s release, 3.2 s return, .5 s pose lag. Two 6.5 s gaps.
          const dt = time - (7.3 + k * 6.5);
          return {
            id, model: 'case', batch: dt < -1e-8 ? 'luggage-case' : 'interior-recheck-bags-case',
            centre: [k, .8, 0], radius: .22, projection: [.2 * k, 0, .92], closed: Number(dt >= -.65),
          };
        }),
      };
    }),
  };
  return { tick: .5, durationMs: 17_600, fps: 25, views: { counter: shot, diagonal: structuredClone(shot) }, errors: [] };
}

it('rejects single-frame failures in either recheck film', () => {
  const faults = (change: (shot: CounterMovie['views']['counter']) => void) => {
    const film = clip();
    change(film.views.diagonal);
    return critiqueCounter(film).findings.filter(f => f.severity === 'fail').map(f => f.check);
  };
  expect(faults(() => {})).toEqual([]);
  expect(faults(s => s.frames[130].cases.pop())).toEqual(['Live receipt ownership']);
  expect(faults(s => s.frames[60].cases.push(s.frames[60].cases[0]))).toEqual(['Live receipt ownership']);
  expect(faults(s => { s.frames[3].cases[0].batch = 'interior-recheck-bags'; })).toEqual(['Camera independence', 'Live receipt ownership']);
  expect(faults(s => { s.frames[20].cases[1].centre[1] += .2; })).toEqual(['Camera independence', 'Case jumps']);
  expect(faults(s => { s.frames[98].cases[0].radius -= .06; })).toEqual(['Case dimensions']);
  expect(faults(s => { s.frames[200].cases[2].projection[0] = -1; })).toEqual(['Frame edges']);
  expect(faults(s => { s.frames[400].time += .002; })).toEqual(['Film clock']);
  expect(faults(s => { s.frames[40].exposure += .01; })).toEqual(['Morning light']);
  expect(faults(s => { s.frames[8].visible = false; })).toEqual(['Screen']);
  expect(faults(s => { for (const f of s.frames) f.cases[0].closed = 0; })).toEqual(['Handles']);
});
