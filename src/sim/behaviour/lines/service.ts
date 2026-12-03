// How long serving someone takes: a fixed part and a part for each of what takes time (each person
// of a party at a security lane or a passport booth, each bag at a bag drop), the whole scattered
// by a factor drawn evenly between two bounds, so that no two people take quite the same time.

import type { Rng } from '../../rng.ts';

export interface ServiceTime {
  /** Seconds whatever is served, and seconds for each of what takes time. */
  base: number;
  each: number;
  /** The factor the whole is scattered by, drawn evenly between these. */
  low: number;
  high: number;
}

/** Seconds to serve someone with `count` of what takes time: one draw. */
export function serviceTime(t: Readonly<ServiceTime>, count: number, rng: Rng): number {
  return (t.base + t.each * count) * rng.range(t.low, t.high);
}
