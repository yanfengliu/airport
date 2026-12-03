// How long serving someone takes: a fixed part and a part for each of what takes time (each person
// of a party at a security lane or a passport booth, each bag at a bag drop), the whole scattered
// by a factor drawn evenly between two bounds, so that no two people take quite the same time.

import type { Random } from '../random.ts';

export interface ServiceTime {
  /** Seconds whatever is served, and seconds for each of what takes time. */
  readonly base: number;
  readonly each: number;
  /** The factor the whole is scattered by, drawn evenly between these. */
  readonly low: number;
  readonly high: number;
}

/** Seconds a service with `count` of what takes time takes before it is scattered: what it takes on the whole. */
export function meanService(t: ServiceTime, count: number): number {
  return t.base + t.each * count;
}

/** Seconds to serve someone with `count` of what takes time: one draw. */
export function serviceTime(t: ServiceTime, count: number, rng: Random): number {
  return meanService(t, count) * rng.range(t.low, t.high);
}
