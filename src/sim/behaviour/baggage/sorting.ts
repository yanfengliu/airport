// The bag room: how a bag gets from where it goes in to its flight's aircraft. A belt takes a bag
// checked at a desk down to the bag room, and every one is screened on the way: a machine looks at
// it first, an officer at a screen looks again at those the machine is unsure of, and the few still
// in doubt are taken off and searched by hand. A reader takes its tag, and one the readers miss is
// keyed in by hand. The sorter sends it on to its flight's make-up, where handlers stack the
// flight's bags on carts: one sorted before the make-up opens waits in the early bag store until it
// does. A cart goes out to the aircraft when it is full, and the last when the make-up closes, some
// time before the flight leaves; a bag that reaches the make-up after that has missed its flight,
// and is sent on the next of its airline's flights to the same place.
//
// A bag changing planes comes off its inbound aircraft and, when its onward flight leaves soon, is
// driven straight across to it, tail to tail; otherwise it is taken to the bag room and put on the
// sorter at the transfer input, where it is not screened again, having been screened where it was
// first checked, and goes on as any other bag. A bag sent on after missing its flight goes in there
// too.

import type { Random } from '../random.ts';

/** Where a bag goes into the bag room: down from a check-in desk, or at the transfer input. */
export type Input = 'desk' | 'transfer';

/** The bag room's times and shares, and when a flight's make-up is open. */
export interface SortTerms {
  /** Seconds before a flight leaves that its make-up opens, and that it closes. */
  readonly open: number;
  readonly close: number;
  /** Seconds along the belts to the make-up, at least and at most: from a desk, through the screening machine; and from the transfer input. */
  readonly belts: readonly [number, number];
  readonly transferBelts: readonly [number, number];
  /** Of the bags screened, the share an officer looks at again on a screen, and seconds that takes; and of those, the share searched by hand, and seconds that takes. */
  readonly onScreen: number;
  readonly screenFor: readonly [number, number];
  readonly searched: number;
  readonly searchFor: readonly [number, number];
  /** The share of tags the readers miss, and seconds to key one in by hand. */
  readonly unread: number;
  readonly keyFor: readonly [number, number];
  /** Bags a cart takes from the make-up to the aircraft. */
  readonly cart: number;
  /** Bags changing planes whose onward flight leaves within this many seconds of their being off the inbound aircraft go straight across. */
  readonly hot: number;
  /** Seconds before a flight leaves after which nothing more goes into its hold. */
  readonly shut: number;
}

const span = (what: string, [least, most]: readonly [number, number]): void => {
  if (!(least >= 0 && most >= least)) throw new Error(`${what} of ${least} to ${most} seconds: not a span of time`);
};

function check(terms: SortTerms): void {
  if (!(terms.open > terms.close && terms.close >= 0)) throw new Error(`a make-up open from ${terms.open} to ${terms.close} seconds before departure: it opens after it closes`);
  span('belts from a desk', terms.belts);
  span('belts from the transfer input', terms.transferBelts);
  span('a look on a screen', terms.screenFor);
  span('a search', terms.searchFor);
  span('keying a tag in', terms.keyFor);
  for (const share of [terms.onScreen, terms.searched, terms.unread]) if (!(share >= 0 && share <= 1)) throw new Error(`a share of ${share} is no share of bags`);
  if (!(Number.isInteger(terms.cart) && terms.cart >= 1)) throw new Error(`a cart of ${terms.cart} bags takes none`);
  if (!(terms.hot >= 0)) throw new Error(`${terms.hot} seconds is no connection`);
  if (!(terms.shut >= 0 && terms.shut <= terms.close)) throw new Error(`a hold shut ${terms.shut} seconds before departure, its make-up closed ${terms.close} before`);
}

/** How a bag went through the bag room: seconds from going in to reaching its make-up, and whether it was looked at on a screen, searched by hand, or had its tag keyed in. */
export interface Sorting {
  seconds: number;
  onScreen: boolean;
  searched: boolean;
  keyed: boolean;
}

/**
 * How a bag going in at `input` goes through the bag room to its flight's make-up: a draw for its
 * time on the belts; for one from a desk, a draw for whether it is looked at on a screen, and if it
 * is, a draw for that time and one for whether it is searched, and a draw for the search's time if
 * it is; then a draw for whether its tag is read, and one for keying it in if not. A bag from the
 * transfer input is not screened again.
 */
export function sortTime(random: Random, input: Input, terms: SortTerms): Sorting {
  check(terms);
  const belts = input === 'desk' ? terms.belts : terms.transferBelts;
  let seconds = random.range(belts[0], belts[1]);
  let onScreen = false, searched = false, keyed = false;
  if (input === 'desk' && random.chance(terms.onScreen)) {
    onScreen = true;
    seconds += random.range(terms.screenFor[0], terms.screenFor[1]);
    if (random.chance(terms.searched)) {
      searched = true;
      seconds += random.range(terms.searchFor[0], terms.searchFor[1]);
    }
  }
  if (random.chance(terms.unread)) {
    keyed = true;
    seconds += random.range(terms.keyFor[0], terms.keyFor[1]);
  }
  return { seconds, onScreen, searched, keyed };
}

/** When the make-up of a flight leaving at `departs` is open: from `opens` until `closes`. */
export function makeUpOpen(departs: number, terms: SortTerms): { opens: number; closes: number } {
  check(terms);
  return { opens: departs - terms.open, closes: departs - terms.close };
}

/** What becomes of a bag that reaches a make-up open from `opens` until `closes` at `at`: kept in the early bag store until it opens, put on a cart, or too late, its flight missed. */
export function atMakeUp(at: number, opens: number, closes: number): 'store' | 'cart' | 'late' {
  if (!(opens < closes)) throw new Error(`a make-up open from ${opens} until ${closes}: it opens after it closes`);
  return at >= closes ? 'late' : at < opens ? 'store' : 'cart';
}

/** Whether the cart at a make-up closing at `closes`, with `bags` on it, goes out to the aircraft at `now`: once it is full, or once the make-up has closed, with any bag on it. */
export function cartGoes(bags: number, now: number, closes: number, terms: SortTerms): boolean {
  check(terms);
  if (!(Number.isInteger(bags) && bags >= 0 && bags <= terms.cart)) throw new Error(`${bags} bags on a cart of ${terms.cart}`);
  return bags === terms.cart || (bags > 0 && now >= closes);
}

/**
 * How bags changing planes, off their inbound aircraft at `off`, go on to their onward flight leaving
 * at `departs`: straight across, tail to tail, when it leaves within `hot` of their being off and a
 * run of `across` seconds has them at it before its hold shuts; too late for it, when it leaves that
 * soon and the run would not; otherwise by the bag room.
 */
export function transferWay(off: number, departs: number, across: number, terms: SortTerms): 'across' | 'late' | 'sorter' {
  check(terms);
  if (!(across >= 0)) throw new Error(`a run of ${across} seconds`);
  if (departs - off >= terms.hot) return 'sorter';
  return off + across > departs - terms.shut ? 'late' : 'across';
}

/** A flight as a bag might be sent on it: whose it is, where it goes, and when it leaves. */
export interface Onward {
  readonly airline: string;
  readonly to: string;
  readonly departs: number;
}

/**
 * The flight a bag that missed `missed` is sent on from the bag room at `at`: of `flights`, the first
 * to leave of those of its airline to the same place, other than the one it missed, whose make-up
 * has not closed by `at`; none when there is none.
 */
export function sendOn<F extends Onward>(flights: Iterable<F>, missed: Onward, at: number, terms: SortTerms): F | undefined {
  check(terms);
  let best: F | undefined;
  for (const f of flights) {
    if (f === missed || f.airline !== missed.airline || f.to !== missed.to || makeUpOpen(f.departs, terms).closes <= at) continue;
    if (!best || f.departs < best.departs) best = f;
  }
  return best;
}
