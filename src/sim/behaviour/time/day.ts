// The time of day on a simulation's clock, which counts seconds from a midnight, and values that go
// by the hour of the day, such as how much traffic there is.

/** Seconds in a day. */
export const DAY = 86_400;

/** Seconds since the last midnight, for a time before the clock's first midnight too. */
export function secondsOfDay(t: number): number {
  return ((t % DAY) + DAY) % DAY;
}

/** The hour of the day, with its fraction, 0 to 24, of a time on a clock counting up from a midnight, for a time before the clock's first midnight too. */
export function hourOfDay(t: number): number {
  return t >= 0 ? (t / 3600) % 24 : secondsOfDay(t) / 3600;
}

/** The whole hour of the day, 0 to 23, that a time falls in, for a time before the clock's first midnight too. */
export function hourIndex(t: number): number {
  return ((Math.floor(t / 3600) % 24) + 24) % 24;
}

/**
 * A value given for each hour of the day, at the hour (24 of them, from midnight), at an hour of
 * the day: in a straight line between the hours either side, round midnight from the last to the
 * first. An hour outside 0 to 24 is taken round the clock.
 */
export function profileAt(hourly: readonly number[], hour: number): number {
  const at = ((Math.floor(hour) % 24) + 24) % 24;
  const a = hourly[at];
  const b = hourly[(at + 1) % 24];
  return a + (b - a) * (hour - Math.floor(hour));
}
