// How many of a line's counters are open: enough that those waiting are served within a target
// time, no fewer than a floor and no more than there are; and opened at once when more are
// wanted, but closed one at a time, so that a short lull does not empty them.

/**
 * Counters wanted for `load` people waiting, each reckoned to take `mean` seconds of a counter, so
 * that the last of them is called within `target` seconds: at least `least`, at most `most`.
 */
export function countersFor(load: number, mean: number, target: number, least: number, most: number): number {
  return Math.max(least, Math.min(most, Math.ceil((load * mean) / target)));
}

/** Counters open next, of `open` now with `wanted` wanted: all wanted at once, but one fewer at a time. */
export function openNext(open: number, wanted: number): number {
  return wanted >= open ? wanted : open - 1;
}
