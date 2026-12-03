// Wandering about a beat, as a cleaner does between jobs: to one of the places within reach at
// random, a while there, then on to the next.

import type { Rng } from '../../rng.ts';

/** One of `options` at random, and whole seconds to stay there, drawn evenly between the bounds: two draws, in that order. */
export function wanderTo<T>(options: readonly T[], stay: readonly [number, number], rng: Rng): { to: T; stay: number } {
  const to = rng.pick(options);
  return { to, stay: Math.round(rng.range(stay[0], stay[1])) };
}
