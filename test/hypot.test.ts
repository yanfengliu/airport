// The quicker `hypot` (src/sim/behaviour/geometry.ts) stands for `Math.hypot` of two numbers in the
// simulation's busiest steps, and the goldens hold its runs to the last bit, so it must give
// exactly what `Math.hypot` gives: over lengths from a millimetre to the airport's width, over
// differences of the float32 coordinates people are kept at, over magnitudes from the smallest to
// the largest a double holds, and over every edge (zeros of either sign, infinities, NaN,
// subnormals, equal and opposite arguments). A V8 that works Math.hypot out another way fails here
// before it changes a run.

import { describe, expect, it } from 'vitest';
import { hypot } from '../src/sim/behaviour/geometry.ts';

/** A small seeded generator, so a failure can be found again. */
function generator(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** How many of the pairs give something else than Math.hypot, and the first few of them. */
function mismatches(pairs: Iterable<[number, number]>): { count: number; first: string[] } {
  let count = 0;
  const first: string[] = [];
  for (const [a, b] of pairs) {
    const want = Math.hypot(a, b);
    const got = hypot(a, b);
    if (Object.is(want, got)) continue;
    count += 1;
    if (first.length < 5) first.push(`hypot(${a}, ${b}) = ${got}, Math.hypot gives ${want}`);
  }
  return { count, first };
}

function* random(seed: number, n: number, pick: (r: () => number) => [number, number]): Generator<[number, number]> {
  const r = generator(seed);
  for (let i = 0; i < n; i += 1) yield pick(r);
}

describe('hypot, Math.hypot of two numbers to the last bit', () => {
  it('gives what Math.hypot gives over the lengths the airport measures', () => {
    // Steps and stretches across the floors, a millimetre to two kilometres, either way round.
    const near = mismatches(random(1, 400_000, (r) => [(r() - 0.5) * 10 ** (r() * 6 - 3), (r() - 0.5) * 10 ** (r() * 6 - 3)]));
    expect(near.first).toEqual([]);
    // Differences of the float32 coordinates people stand at, as the steps take them.
    const f32 = mismatches(random(2, 400_000, (r) => [Math.fround((r() - 0.5) * 4000) - Math.fround((r() - 0.5) * 4000), Math.fround((r() - 0.5) * 4000) - Math.fround((r() - 0.5) * 4000)]));
    expect(f32.first).toEqual([]);
    // One much the larger, and the two equal or opposite.
    const lopsided = mismatches(random(3, 200_000, (r) => [(r() - 0.5) * 1e3, (r() - 0.5) * 1e-6]));
    expect(lopsided.first).toEqual([]);
    const equal = mismatches(random(4, 200_000, (r) => {
      const v = (r() - 0.5) * 10 ** (r() * 10 - 5);
      return [v, r() < 0.5 ? v : -v];
    }));
    expect(equal.first).toEqual([]);
    expect(near.count + f32.count + lopsided.count + equal.count).toBe(0);
  });

  it('gives what Math.hypot gives from the smallest double to the largest', () => {
    const wide = mismatches(random(5, 400_000, (r) => [(r() - 0.5) * 10 ** (r() * 600 - 300), (r() - 0.5) * 10 ** (r() * 600 - 300)]));
    expect(wide.first).toEqual([]);
    expect(wide.count).toBe(0);
  });

  it('gives what Math.hypot gives at every edge', () => {
    const edges = [0, -0, 1, -1, 2, 3, 4, 0.1, 0.2, Infinity, -Infinity, NaN, Number.MIN_VALUE, -Number.MIN_VALUE, 2.2250738585072014e-308, Number.MAX_VALUE, -Number.MAX_VALUE, 1e-300, 1e300, 1e154, 1e-162];
    const pairs: [number, number][] = [];
    for (const a of edges) for (const b of edges) pairs.push([a, b]);
    const found = mismatches(pairs);
    expect(found.first).toEqual([]);
    expect(found.count).toBe(0);
    // Infinity before NaN, as Math.hypot has it; and nothing at all is a positive zero.
    expect(hypot(Infinity, NaN)).toBe(Infinity);
    expect(hypot(NaN, -Infinity)).toBe(Infinity);
    expect(hypot(NaN, 1)).toBeNaN();
    expect(Object.is(hypot(-0, -0), 0)).toBe(true);
  });
});
