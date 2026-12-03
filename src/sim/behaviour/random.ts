// The random numbers a rule draws. Any seeded source with these will do: this airport's is
// `src/sim/rng.ts`, and a simulation that takes every random number from one seeded source gives
// the same answer twice.

/** A seeded source of random numbers, as the rules draw from it. */
export interface Random {
  /** Evenly between 0 and 1, never 1. */
  next(): number;
  /** Evenly between `min` and `max`, never `max`: one draw. */
  range(min: number, max: number): number;
  /** True with the given chance: one draw. */
  chance(probability: number): boolean;
  /** One of `items`, each as likely: one draw. */
  pick<T>(items: readonly T[]): T;
  /** Drawn from a normal spread of this mean and deviation, and kept between `min` and `max` by taking the bound when it falls beyond it: two draws. */
  bounded(mean: number, deviation: number, min: number, max: number): number;
}
