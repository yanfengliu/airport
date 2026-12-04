// How many of a line's counters are open: enough that those waiting are served within a target
// time, no fewer than a floor and no more than there are; and opened at once when more are
// wanted, but closed one at a time, so that a short lull does not empty them; or held open, closed
// one at a time only once a lull has lasted a while.

/** What a line's counters are opened for. */
export interface Staffing {
  /** Seconds within which the last of those waiting is to be called. */
  readonly target: number;
  /** Counters open at the least, and at the most: as many as there are, which wins over the least. */
  readonly least: number;
  readonly most: number;
}

/**
 * Counters wanted for `load` people waiting, each reckoned to take `mean` seconds of a counter, so
 * that the last of them is called within the target: no fewer than the least, and no more than the most.
 */
export function countersFor(s: Staffing, load: number, mean: number): number {
  return Math.min(s.most, Math.max(s.least, Math.ceil((load * mean) / s.target)));
}

/** Counters open next, of `open` now with `wanted` wanted: all wanted at once, but one fewer at a time. */
export function openNext(open: number, wanted: number): number {
  return wanted >= open ? wanted : open - 1;
}

/** Counters open, and since when as many as are open have been needed or the last was closed, seconds on the clock. */
export interface HeldOpen {
  readonly open: number;
  readonly since: number;
}

/**
 * Counters open next, of `held` with `wanted` wanted at `now`: all wanted at once; but one fewer only
 * once fewer have been wanted for `hold` seconds, since as many as are open last were or since the
 * last was closed. A lull shorter than the hold closes none, and those who came to work them are
 * not sent back as soon as they are there; a long one closes them one by one.
 */
export function openHeld(held: HeldOpen, wanted: number, now: number, hold: number): HeldOpen {
  if (wanted >= held.open) return { open: wanted, since: now };
  if (now - held.since < hold) return held;
  return { open: held.open - 1, since: now };
}
