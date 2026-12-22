import { ACESFilmicToneMapping, PCFShadowMap, SRGBColorSpace } from 'three';
import { expect, it } from 'vitest';

// This file exercises the verdicts without running a browser on test hosts.
const scorer = '../tools/visual/experience-score.mjs';
type Verdict = {check: string; location: string; severity: string};
const { assess, stats, hotStacks }: {
  assess: (data: unknown) => {summary: {fail: number}; findings: Verdict[]};
  stats: (values: number[]) => unknown;
  hotStacks: (data: unknown) => { samples: number; methods: {id: number; selfPct: number; inclusivePct: number}[] };
} = await import(scorer);

const series = (n: number) => Array<number>(180).fill(n);

function evidence() {
  const position = (t: number, speed: number, bearing = 0) => ({t, steps: t*2, bearing, seed: 7, speed});
  const quality = {
    gpu: 'Desktop GPU', viewport: [2560,1440], canvas: [2560,1440], buffer: [2560,1440], dpr: 1, pixelRatio: 1,
    shadows: true, shadowType: PCFShadowMap, antialias: true, samples: 4, calls: 10, triangles: 100,
    toneMapping: ACESFilmicToneMapping, exposure: 1, colorSpace: SRGBColorSpace, speed: 1,
    camera: {worldMatrix: Array<number>(16).fill(1), projection: Array<number>(16).fill(1)}, hudHidden: true,
  };
  const picture = { blank: false };
  const intervals = () => ({ count: 180, warmup: 36, firstTime: 100, lastTime: 103.6, aircraftMetres: 15,
    simulationMs: series(20), renders: series(1), callbackMs: series(20), rafMs: series(20) });
  const profile = { submit: [4,5], gpu: [8,9] };
  const cabin = () => ({
    intervals: {...intervals(), passenger: {travel: .94}}, quality: {...quality}, picture, profile,
    tracking: {anchor: {flight: 'HA 491', gate: 'A12', seat: '26F'}},
  });
  return {
    opening: { usableMs: 2800, submittedMs: 2550, fenceMs: 2700, movingMs: 2800 }, errors: [] as string[],
    views: {
      overview: { intervals: intervals(), profile, quality, picture,
        fast: {...intervals(), lastTime:316, simulationMs: series(1200)} },
      seat: cabin(), wide: cabin(),
      reserved: { preset: 'airtrain', quality: {...quality, seed: 91, time: 81000}, picture },
    },
    controls: {
      opening: position(100,1), faster: position(101,5), paused: position(102,0),
      turned: position(102,0,30), released: position(102,0,30), resumed: position(105,5), reset: position(45000,0),
    },
    replay: { matched: true, held: true, sameStart: true, diverged: true,
      ordinary: [45000,45001,45002], changed: [45000,45001,45006], counts: { aircraft: 14, passengers: 64, vehicles: 64 } },
  };
}

it('reports a median and nearest-rank P95 without reordering raw frames', () => {
  const times = Array.from({length:20}, (_,i)=>20-i);
  expect(stats(times)).toEqual({n:20, median:10.5, mean:10.5, p95:19, max:20});
  expect(times[0]).toBe(20);
  expect(stats([])).toBeNull();
});

it('distinguishes CPU self samples from the time in child calls', () => {
  const callFrame = { functionName: 'update', url:'dist/main.js', lineNumber: 0, columnNumber: 9 };
  const trace = hotStacks({ nodes: [{id:1,children:[2],callFrame},{id:2,callFrame}], samples:[1,2,2,2] });
  expect(trace.samples).toBe(4);
  expect(trace.methods[0]).toMatchObject({id:1,selfPct:25,inclusivePct:100});
  expect(trace.methods[1]).toMatchObject({id:2,selfPct:75,inclusivePct:75});
});

it('rejects missing resources, stalled frames, wrong settings, frozen passengers and broken controls', () => {
  const run = evidence();
  expect(assess(run).summary.fail).toBe(0);
  run.errors.push('Missing GLB');
  run.views.overview.intervals.renders[13] = 0;
  run.views.seat.intervals.passenger.travel = 0;
  run.views.wide.quality.buffer = [1280,720];
  run.views.wide.intervals.callbackMs.fill(45,0,11);
  run.views.overview.fast.callbackMs.fill(55);
  run.controls.released.bearing += 15;
  run.replay.held = false;
  run.replay.sameStart = false;
  const failed = assess(run).findings.filter(f => f.severity==='fail').map(f => f.check);
  expect(failed).toEqual(expect.arrayContaining(['Runtime and assets', 'Moving sample', 'Live row 26',
    'Native quality', 'Frame pacing', 'Peak speed', 'Input and recovery', 'Repeatable trajectory', 'Changed input']));
});

it('reports a startup failure even if no WebGL view became available', () => {
  const result = assess({ views:{ overview:{} }, errors:['Missing build asset'] });
  expect(result.findings[0]).toMatchObject({check:'Runtime and assets',severity:'fail'});
});
