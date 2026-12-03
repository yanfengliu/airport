// Odd-size items: checked things too long or awkward for the belt that brings a flight's bags round,
// sports gear above all (golf clubs, skis and snowboards, bicycles). A party has one now and then
// besides its bags. They are not sent down the feed with the rest but carried by hand from the ramp
// and put on the odd-size claim's belt where the airport has one, so they come out later than the
// party's other bags; on a belt they lie along it, taking up the room of more than one case.

import type { Random } from '../random.ts';

/** How often a party has an odd-size item, what it is, and how much later than its bags it comes out. */
export interface OddSizeTerms<K extends string> {
  /** Of parties with checked bags, the share with an odd-size item besides them. */
  readonly share: number;
  /** Each kind of item, with how often it is the one, against the others. */
  readonly kinds: Readonly<Record<K, number>>;
  /** Seconds after it would have come with the party's bags that it comes out, at least and at most: carried by hand rather than sent down the feed. */
  readonly later: readonly [number, number];
}

function check<K extends string>(terms: OddSizeTerms<K>): void {
  const weights = Object.values(terms.kinds) as number[];
  if (!(terms.share >= 0 && terms.share <= 1)) throw new Error(`a share of ${terms.share} is no share of parties`);
  if (!weights.length || weights.some((w) => !(w >= 0)) || !weights.some((w) => w > 0)) throw new Error('odd-size items need a kind that is sometimes the one');
  const [least, most] = terms.later;
  if (!(least >= 0 && most >= least)) throw new Error(`odd-size items come out ${least} to ${most} seconds later: not a span of time`);
}

/** Whether a party with checked bags has an odd-size item besides them, and which: one draw, and a second when it has. */
export function oddItem<K extends string>(random: Random, terms: OddSizeTerms<K>): K | undefined {
  check(terms);
  if (!random.chance(terms.share)) return undefined;
  const kinds = Object.entries(terms.kinds) as [K, number][];
  let left = random.next() * kinds.reduce((sum, [, w]) => sum + w, 0);
  for (const [kind, weight] of kinds) {
    if (left < weight) return kind;
    left -= weight;
  }
  // Only when the draw lands on the very end of the last kind with a weight.
  return kinds.filter(([, w]) => w > 0).at(-1)![0];
}

/** How many seconds after it would have come with the party's bags an odd-size item comes out: one draw. */
export function oddLater<K extends string>(random: Random, terms: OddSizeTerms<K>): number {
  check(terms);
  return random.range(terms.later[0], terms.later[1]);
}

/**
 * How many places on a belt, `pitch` metres apart, an item `length` metres long takes lying along
 * it, with `clear` metres at either end between it and what lies in the places either side.
 */
export function placesFor(length: number, pitch: number, clear: number): number {
  if (!(length > 0 && pitch > 0 && clear >= 0)) throw new Error(`an item ${length} m long on places ${pitch} m apart, ${clear} m clear: not a thing on a belt`);
  return Math.max(1, Math.ceil((length + 2 * clear) / pitch - 1e-9));
}
