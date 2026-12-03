// The waits of those served at a kind of place, kept for reporting: how many were served, how long
// they waited in a histogram, and the longest wait. A party counts as many as it has people.

export interface WaitStats {
  served: number;
  /** Count of waits in bins of `WAIT_BIN` seconds; the last bin holds anything longer. */
  histogram: Uint32Array;
  longest: number;
}

/** Seconds of waiting each bin of the histogram holds. */
export const WAIT_BIN = 20;

/** No waits yet, in `bins` bins. */
export const newWaits = (bins: number): WaitStats => ({ served: 0, histogram: new Uint32Array(bins), longest: 0 });

/** `count` people waited `waited` seconds. */
export function recordWait(stats: WaitStats, waited: number, count: number): void {
  stats.served += count;
  stats.histogram[Math.min(stats.histogram.length - 1, Math.floor(waited / WAIT_BIN))] += count;
  stats.longest = Math.max(stats.longest, waited);
}

/**
 * The wait that `share` of everyone served waited no longer than, seconds: to the end of its bin,
 * or, in the last bin, which holds anything longer, the longest wait.
 */
export function percentile(stats: WaitStats, share: number): number {
  const total = stats.histogram.reduce((a, b) => a + b, 0);
  if (!total) return 0;
  let seen = 0;
  for (let i = 0; i < stats.histogram.length - 1; i += 1) {
    seen += stats.histogram[i];
    if (seen >= share * total) return (i + 1) * WAIT_BIN;
  }
  return stats.longest;
}
