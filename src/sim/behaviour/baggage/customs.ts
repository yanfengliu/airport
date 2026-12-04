// Customs at the way out for those off a flight from abroad. With their bags, each party hands its
// declaration to an officer at the exit from the claim hall, who looks at it and waves most of them
// on out. A few are sent to secondary, where officers look in their bags: put through an X-ray, the
// party lifting each onto its belt at one end and off it at the other once it has come through; or
// opened on a bench and gone through by hand, with questions while it is done. Then they go on out.

import type { Random } from '../random.ts';

/** How a party's bags are looked at in secondary: through the X-ray, or opened on a bench. */
export type Look = 'xray' | 'open';

/** How long the exit takes, how many are sent to secondary, and what is done with their bags there. */
export interface CustomsTerms {
  /** Seconds the exit officer takes over a party's declaration, at least and at most. */
  readonly exit: readonly [number, number];
  /** The share of parties sent to secondary. */
  readonly refer: number;
  /** Of those sent, the share whose bags are opened on a bench; the rest's go through the X-ray. */
  readonly open: number;
  /** Seconds to lift a bag onto the X-ray's belt, or off it, at least and at most. */
  readonly lift: readonly [number, number];
  /** Seconds of questions and the declaration at the bench, whatever the bags; and of going through each bag. */
  readonly talk: readonly [number, number];
  readonly search: readonly [number, number];
}

const span = (what: string, [least, most]: readonly [number, number]): void => {
  if (!(least > 0 && most >= least)) throw new Error(`${what} of ${least} to ${most} seconds: not a span of time`);
};

function check(terms: CustomsTerms): void {
  for (const share of [terms.refer, terms.open]) if (!(share >= 0 && share <= 1)) throw new Error(`a share of ${share} is no share of parties`);
  span('an exit', terms.exit);
  span('a lift', terms.lift);
  span('a talk', terms.talk);
  span('a search', terms.search);
}

const many = (bags: number): void => {
  if (!(Number.isInteger(bags) && bags >= 1)) throw new Error(`${bags} bags: a party sent to secondary has a bag to look in`);
};

/** Seconds the officer at the exit takes over a party's declaration: one draw. */
export function exitTime(random: Random, terms: CustomsTerms): number {
  check(terms);
  return random.range(terms.exit[0], terms.exit[1]);
}

/**
 * Whether a party with `bags` bags is sent to secondary, and how its bags are looked at there; null
 * for waved on out: one draw, and a second when sent. A party with no bag is waved on with no draw,
 * as there is nothing for secondary to look in.
 */
export function referral(random: Random, bags: number, terms: CustomsTerms): Look | null {
  check(terms);
  if (!(Number.isInteger(bags) && bags >= 0)) throw new Error(`${bags} bags: not a party's bags`);
  if (bags === 0 || !random.chance(terms.refer)) return null;
  return random.chance(terms.open) ? 'open' : 'xray';
}

/** Seconds a party stands at the bench while its `bags` are opened and gone through: the talk, then each bag, a draw for each. */
export function searchTime(random: Random, bags: number, terms: CustomsTerms): number {
  check(terms);
  many(bags);
  let seconds = random.range(terms.talk[0], terms.talk[1]);
  for (let b = 0; b < bags; b += 1) seconds += random.range(terms.search[0], terms.search[1]);
  return seconds;
}

/** Seconds to lift each of `bags` onto the X-ray's belt or off it, in turn: a draw for each. */
export function liftTimes(random: Random, bags: number, terms: CustomsTerms): number[] {
  check(terms);
  many(bags);
  return Array.from({ length: bags }, () => random.range(terms.lift[0], terms.lift[1]));
}

/**
 * When each bag is lifted off the far end of the X-ray's belt, seconds on the clock: each comes to
 * the end `through` seconds after it went on at `on`, and its owner, at the end from `there`, lifts
 * them off in the order they went on, one at a time, each taking its `lift`.
 */
export function liftedOff(on: readonly number[], through: number, there: number, lift: readonly number[]): number[] {
  if (on.length !== lift.length || !(through >= 0)) throw new Error('a lift off for each bag that went on, through a belt in no less than no time');
  const off: number[] = [];
  let free = there;
  for (const [b, at] of on.entries()) {
    free = Math.max(free, at + through) + lift[b];
    off.push(free);
  }
  return off;
}
