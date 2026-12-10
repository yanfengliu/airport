// `samplePath3DInto` (src/shared/baggage-network.ts) finds the segment a distance is on from a table
// built with the path (`segAt`), where until 9 December it halved the whole path every time. Bags
// and tugs are placed by it at every step, and the runs are held to the last bit, so it must find
// the very segment the halving found, and give the same pose: over paths with segments of every
// length, of none (points repeated in all but height), up and down slopes, at every distance from
// before the start to past the end, at the ends of segments exactly, and at NaN.

import { describe, expect, it } from 'vitest';
import { buildPath3D, samplePath3DInto, type Path3D, type Pt3, type SampledPose } from '../src/shared/baggage-network.ts';

/** A small seeded generator, so a failure can be found again. */
function generator(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** The pose found by halving the path, as before the table: the same path without it. */
function halving(path: Path3D, d: number): SampledPose {
  const out: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
  samplePath3DInto({ ...path, segAt: undefined, segStep: undefined }, d, out);
  return out;
}

function sampled(path: Path3D, d: number): SampledPose {
  const out: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
  samplePath3DInto(path, d, out);
  return out;
}

/** A path of `n` points: steps of very different lengths, some of nothing across but a rise, some flat. */
function randomPath(r: () => number, n: number): Pt3[] {
  const pts: Pt3[] = [];
  let [x, y, h] = [(r() - 0.5) * 500, (r() - 0.5) * 500, r() * 5];
  for (let i = 0; i < n; i += 1) {
    pts.push({ x, y, h });
    const kind = r();
    const len = kind < 0.2 ? r() * 0.01 : kind < 0.4 ? 0 : kind < 0.8 ? r() * 3 : r() * 60;
    const a = r() * Math.PI * 2;
    x += Math.cos(a) * len;
    y += Math.sin(a) * len;
    h += kind < 0.5 ? (r() - 0.5) * 0.5 : 0;
  }
  return pts;
}

describe('samplePath3DInto from its table', () => {
  it('finds the segment and pose halving the path found, at every distance', () => {
    const r = generator(11);
    const differ: string[] = [];
    let paths = 0;
    for (let p = 0; p < 400; p += 1) {
      const path = buildPath3D(randomPath(r, 2 + Math.floor(r() * (p % 4 === 0 ? 400 : 30))));
      if (!path.segAt) continue;
      paths += 1;
      const ds = [-1, 0, path.length, path.length + 1, Number.NaN, ...path.cum, ...path.cum.map((c) => c + 1e-9), ...path.cum.map((c) => c - 1e-9)];
      for (let k = 0; k < 300; k += 1) ds.push(r() * path.length);
      for (const d of ds) {
        const [want, got] = [halving(path, d), sampled(path, d)];
        for (const key of ['x', 'y', 'h', 'heading', 'pitch', 'cosH', 'sinH'] as const) {
          if (!Object.is(want[key], got[key]) && differ.length < 5) differ.push(`path ${p} at ${d}: ${key} ${got[key]}, halving gives ${want[key]}`);
        }
      }
    }
    expect(paths).toBeGreaterThan(300);
    expect(differ).toEqual([]);
  });

  it('finds it at the ends of the stretches too, where rounding puts a distance in the stretch beside', () => {
    // Equal segments of lengths no double holds exactly, so that the ends of segments and of
    // stretches fall together, and a distance at one of them, or a double either side, divided by
    // the stretch, can come out in the stretch beside the one it is in. Zigzagging, so that the
    // segment either side of where two meet has a heading of its own: on a straight path the end
    // of one and the start of the next are the same pose, and the wrong one of them would not show.
    const bits = new Float64Array(1);
    const whole = new BigInt64Array(bits.buffer);
    const beside = (v: number, by: bigint): number => {
      bits[0] = v;
      whole[0] += by;
      return bits[0];
    };
    const differ: string[] = [];
    let outside = 0;
    for (const step of [0.1, 0.3, 1 / 3, 0.7, 1.1, 2.9, 0.01, 7 / 3]) {
      for (const n of [3, 10, 37, 200]) {
        const path = buildPath3D(Array.from({ length: n }, (_, i) => ({ x: i * step, y: (i % 2) * step * 0.6, h: 0 })));
        const ends = [...path.cum, ...Array.from({ length: n }, (_, b) => b * path.segStep!)];
        for (const end of ends) {
          for (const d of [beside(end, -2n), beside(end, -1n), end, beside(end, 1n), beside(end, 2n)]) {
            const b = Math.floor(d / path.segStep!);
            if (b * path.segStep! > d || (b + 1) * path.segStep! < d) outside += 1;
            const [want, got] = [halving(path, d), sampled(path, d)];
            if ((!Object.is(want.x, got.x) || !Object.is(want.heading, got.heading)) && differ.length < 5) differ.push(`${n} segments of ${step} at ${d}: x ${got.x}, halving gives ${want.x}`);
          }
        }
      }
    }
    // Some of them must have come out in the stretch beside, or this has not looked at what it is for.
    expect(outside).toBeGreaterThan(0);
    expect(differ).toEqual([]);
  });
});
