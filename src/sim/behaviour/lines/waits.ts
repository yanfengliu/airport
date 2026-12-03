// The waits of those served at a kind of place, kept for reporting: how many were served, how long
// they waited in a histogram, and the longest wait. A party counts as many as it has people.

export interface WaitStats {
  served: number;
  /** Seconds of waiting each bin of the histogram holds. */
  readonly width: number;
  /** Count of waits in bins of `width` seconds; the last bin holds anything longer. */
  histogram: Uint32Array;
  longest: number;
}

/** No waits yet, in `bins` bins of `width` seconds. */
export const newWaits = (bins: number, width: number): WaitStats => ({ served: 0, width, histogram: new Uint32Array(bins), longest: 0 });

/** `count` people waited `waited` seconds. */
export function recordWait(stats: WaitStats, waited: number, count: number): void {
  stats.served += count;
  stats.histogram[Math.min(stats.histogram.length - 1, Math.floor(waited / stats.width))] += count;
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
    if (seen >= share * total) return (i + 1) * stats.width;
  }
  return stats.longest;
}
