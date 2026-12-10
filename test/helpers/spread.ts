// How spread out the open counters of a row are, weighed as `spreadOrder` weighs them
// (src/sim/behaviour/lines/staffing.ts), but worked out here on their own: how far the farthest
// point of the row is from an open one, the row reaching half the counters' least spacing past its
// end ones; and the least that can be for so many open, every set of them weighed. For
// test/behaviour-lines.test.ts, on made-up rows, and test/checkpoint-lanes.test.ts, on the airport's.

/** Half the least spacing between a row's counters: how far the row reaches past its end ones. */
export function halfSpacing(along: readonly number[]): number {
  const x = [...along].sort((a, b) => a - b);
  let least = Infinity;
  for (let k = 1; k < x.length; k += 1) if (x[k] > x[k - 1]) least = Math.min(least, x[k] - x[k - 1]);
  return least / 2;
}

/** How far the farthest point of a row, its counters standing at `along`, is from one of its `open` counters. */
export function reach(along: readonly number[], open: readonly number[]): number {
  const half = halfSpacing(along);
  const p = open.map((i) => along[i]).sort((a, b) => a - b);
  let far = Math.max(p[0] - (Math.min(...along) - half), Math.max(...along) + half - p[p.length - 1]);
  for (let k = 1; k < p.length; k += 1) far = Math.max(far, (p[k] - p[k - 1]) / 2);
  return far;
}

/** The least reach any so many of a row's counters can have, by how many are open: every set of them weighed. */
export function leastReach(along: readonly number[]): number[] {
  const least = Array<number>(along.length + 1).fill(Infinity);
  for (let set = 1; set < 1 << along.length; set += 1) {
    const open = along.flatMap((_, i) => ((set >> i) & 1 ? [i] : []));
    least[open.length] = Math.min(least[open.length], reach(along, open));
  }
  return least;
}
