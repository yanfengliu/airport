// Arrivals at a rate. Some come steadily at a rate an hour that goes by the time of day: they fall
// due a fraction at a time. How the simulation keeps what is owed and how many it lets in at once
// are its own. Some come in a wave about a time, as people for a flight: none before the first,
// most about the peak, all by the last.

/** How many arrivals fall due in `seconds` at `perHour` an hour: a fraction, for the simulation to owe. */
export function dueIn(perHour: number, seconds: number): number {
  return (perHour * seconds) / 3600;
}

/** A wave of arrivals: when the first come, when most do, and when the last have. */
export type Wave = readonly [first: number, peak: number, last: number];

/**
 * The share of a wave come by a time `t`: none by the first, all by the last, and between them as
 * a triangle rising to the peak and falling to the last: the cumulative share of the triangular
 * distribution. The times need only follow each other; a wave counted back from an event, in
 * minutes before it, is one too.
 */
export function waveShare(t: number, [first, peak, last]: Wave): number {
  if (t <= first) return 0;
  if (t >= last) return 1;
  if (t <= peak) return (t - first) ** 2 / ((last - first) * (peak - first));
  return 1 - (last - t) ** 2 / ((last - first) * (last - peak));
}
