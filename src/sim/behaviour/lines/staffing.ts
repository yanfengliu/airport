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

/** A row of at most this many counters has every order its counters could open in weighed (`spreadOrder`): 2^16 sets of them. */
export const SPREAD_EXACT = 16;
/**
 * Shares and reaches this near are the same to `spreadOrder`, so that a counter a hair from where its
 * spacing puts it, as the map's are, does not turn the order round: the first along the row is taken.
 */
const SPREAD_TIE = 1e-9;

/**
 * The order a row of counters opens in, the first to open first, so that however many of them are
 * open they are spread along the row, not bunched at one end of it, given where each stands along it
 * (`along`, metres). How spread out the open ones are is how far the farthest point of the row is from
 * one of them, the row reaching half the counters' least spacing past its end ones; and each count of
 * them open is weighed against the most spread out that many could be. Of every order, the one
 * whose worst count is nearest its best, then whose counts are nearest theirs all told; a row of more
 * than `SPREAD_EXACT` opens, each in turn, the counter that leaves the farthest point nearest an
 * open one, then the counters nearest open ones. Either way each count's open counters are the last
 * count's and one more, so that one opening or closing moves no other.
 */
export function spreadOrder(along: readonly number[]): number[] {
  const n = along.length;
  const byPlace = [...along.keys()].sort((a, b) => along[a] - along[b] || a - b);
  const x = byPlace.map((i) => along[i]);
  let spacing = Infinity;
  for (let k = 1; k < n; k += 1) if (x[k] > x[k - 1]) spacing = Math.min(spacing, x[k] - x[k - 1]);
  // None, one, or all standing in one place: no counter is any farther along the row than another.
  if (spacing === Infinity) return byPlace;
  const lo = x[0] - spacing / 2;
  const hi = x[n - 1] + spacing / 2;
  /** How far the farthest point of the row is from an open counter, of those `open` says are open, counted along the row. */
  const reach = (open: (k: number) => boolean): number => {
    let far = 0;
    let last = -1;
    for (let k = 0; k < n; k += 1) {
      if (!open(k)) continue;
      far = Math.max(far, last < 0 ? x[k] - lo : (x[k] - x[last]) / 2);
      last = k;
    }
    return last < 0 ? Infinity : Math.max(far, hi - x[last]);
  };
  if (n <= SPREAD_EXACT) {
    // Each set of counters, as the bits of a number in the order they stand along the row: how far
    // its farthest point is from an open one, and the least that is for any set as large.
    const sets = 1 << n;
    const far = new Float64Array(sets);
    const size = new Uint8Array(sets);
    const least = new Array<number>(n + 1).fill(Infinity);
    for (let set = 1; set < sets; set += 1) {
      size[set] = size[set >> 1] + (set & 1);
      far[set] = reach((k) => ((set >> k) & 1) === 1);
      least[size[set]] = Math.min(least[size[set]], far[set]);
    }
    // The best order to have opened each set's counters in, of its counts the worst one's reach as a
    // share of the least it could be, and the shares summed; and which of them that order opens last.
    const worst = new Float64Array(sets);
    const sum = new Float64Array(sets);
    const last = new Uint8Array(sets);
    for (let set = 1; set < sets; set += 1) {
      const share = far[set] / least[size[set]];
      worst[set] = Infinity;
      sum[set] = Infinity;
      for (let k = 0; k < n; k += 1) {
        if (((set >> k) & 1) === 0) continue;
        const before = set ^ (1 << k);
        const w = Math.max(worst[before], share);
        const s = sum[before] + share;
        if (w < worst[set] - SPREAD_TIE || (w <= worst[set] + SPREAD_TIE && s < sum[set] - SPREAD_TIE)) {
          worst[set] = w;
          sum[set] = s;
          last[set] = k;
        }
      }
    }
    const order: number[] = [];
    for (let set = sets - 1; set > 0; set ^= 1 << last[set]) order.push(byPlace[last[set]]);
    return order.reverse();
  }
  const open = new Uint8Array(n);
  /** How far each counter is from the nearest open one, squared and summed. */
  const near = (): number => {
    let total = 0;
    for (let k = 0; k < n; k += 1) {
      let d = Infinity;
      for (let j = 0; j < n; j += 1) if (open[j]) d = Math.min(d, Math.abs(x[k] - x[j]));
      total += d * d;
    }
    return total;
  };
  const order: number[] = [];
  while (order.length < n) {
    let best = -1;
    let bestReach = Infinity;
    let bestNear = Infinity;
    for (let k = 0; k < n; k += 1) {
      if (open[k]) continue;
      open[k] = 1;
      const r = reach((j) => open[j] === 1);
      const d = r <= bestReach + SPREAD_TIE ? near() : Infinity;
      open[k] = 0;
      if (r < bestReach - SPREAD_TIE || (r <= bestReach + SPREAD_TIE && d < bestNear - SPREAD_TIE)) {
        best = k;
        bestReach = r;
        bestNear = d;
      }
    }
    open[best] = 1;
    order.push(byPlace[best]);
  }
  return order;
}
