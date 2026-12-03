// Arrivals at a rate. Some come steadily at a rate an hour that goes by the time of day: they fall
// due a fraction at a time, owed until a whole one is, and then let in. Some come in a wave about a
// time, as people for a flight: none before the first, most about the peak, all by the last.

/** How many arrivals fall due in `seconds` at `perHour` an hour. */
export function dueIn(perHour: number, seconds: number): number {
  return (perHour * seconds) / 3600;
}

/** A wave of arrivals: when the first come, when most do, and when the last have. */
export type Wave = readonly [first: number, peak: number, last: number];

/**
 * The share of a wave come by a time `t`: none by the first, all by the last, and between them as
 * a triangle rising to the peak and falling to the last.
 */
export function waveShare(t: number, [first, peak, last]: Wave): number {
  if (t <= first) return 0;
  if (t >= last) return 1;
  if (t <= peak) return (t - first) ** 2 / ((last - first) * (peak - first));
  return 1 - (last - t) ** 2 / ((last - first) * (last - peak));
}
