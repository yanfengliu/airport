// Keeping an eye on the time. Someone who must be somewhere by a time and stops on the way, in a
// lounge or at a café table, means to stay a while and goes when they meant to, or a margin before
// they must be there, whichever comes first. A few lose track of the time: they stay on past when
// they should have gone, until the time or a call over the speakers brings it home to them, and may
// get there too late. Lounges make no calls, and the comfortable lose the most time there.

import type { Random } from '../random.ts';

/** How people keep the time. */
export interface KeepingTime {
  /** Seconds before they must be there by which they mean to have left. */
  readonly margin: number;
  /** The share who lose track of the time. */
  readonly lose: number;
  /** How long past the time they should have gone those who lose track stay on, seconds, drawn evenly between these. */
  readonly over: readonly [least: number, most: number];
}

/**
 * How long someone stays, seconds, who means to stay `meant` and must be gone in `spare`: as long as
 * they mean, but no later than `margin` before they must be gone; or, having lost track of the time,
 * on until a time drawn from `over` past that. Draws: whether they lose track, then, for those who
 * do, how long past they stay. Throws on a stay or margin below nothing, a share outside 0 to 1, or
 * an `over` that runs backwards.
 */
export function stayFor(meant: number, spare: number, terms: KeepingTime, random: Random): { seconds: number; lost: boolean } {
  const [least, most] = terms.over;
  if (!(meant >= 0) || !(terms.margin >= 0) || !(terms.lose >= 0 && terms.lose <= 1) || !(least >= 0 && most >= least)) {
    throw new Error('keeping the time needs a stay and a margin of nothing or more, a share between 0 and 1, and an overstay that runs forwards');
  }
  if (!random.chance(terms.lose)) return { seconds: Math.min(meant, spare - terms.margin), lost: false };
  // However long they meant to stay: they lose track, so stay on past when they should have gone.
  return { seconds: spare - terms.margin + random.range(least, most), lost: true };
}
