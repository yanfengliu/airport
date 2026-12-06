// Shifts and posts: the day cut into shifts from a given hour, and posts kept staffed through it.
// A post is a place a worker of some role stands at while it is wanted: a desk that is open, a
// security lane, a passport booth, a gate's reader while boarding, a shop's counter while it
// trades. A post changes hands in person: as a change of shift comes, a relief is brought, early
// enough to be there for it, and the holder goes only once the relief is at the post. A post no
// longer wanted is left once its work is done. A post whose holder has gone passes to the relief
// on the way, or is filled afresh. Its holder takes their breaks (breaks.ts) when a cover has come
// to the post, or, with nobody to cover it in time, with the post shut once its work is done.

/** Which shift of the day an hour falls in, for shifts of `hours` hours counted from `from` o'clock. An hour outside 0 to 24 is taken round the clock. */
export function shiftOf(hour: number, from: number, hours: number): number {
  return Math.floor(((((hour - from) % 24) + 24) % 24) / hours);
}

/**
 * How many shifts of `hours` hours have begun by time `t`, seconds on the clock: the first begins
 * at `from` o'clock of the clock's first day, and a time before it counts below nothing. Unlike
 * `shiftOf`, it tells one day's shift from the next day's.
 */
export function shiftCount(t: number, from: number, hours: number): number {
  return Math.floor((t / 3600 - from) / hours);
}

/** When shift `n` of `shiftCount` begins, seconds on the clock. */
export function shiftStart(n: number, from: number, hours: number): number {
  return (from + n * hours) * 3600;
}

/**
 * The shift a post is to be held for at time `t` by someone who takes `lead` seconds to come to
 * it: the one under way, until the next begins within `lead`, and then the next. Someone brought
 * as it changes is at the post as the next shift begins.
 */
export function shiftDue(t: number, lead: number, from: number, hours: number): number {
  return shiftCount(t + Math.max(0, lead), from, hours);
}

/**
 * Who holds a post: its holder, at it or on the way to it, the shift they came for, and a relief on
 * the way, if any; the holder's breaks still to come, someone covering one, if any, and whether the
 * holder is on one.
 */
export interface Held<P> {
  holder: P;
  shift: number;
  relief: P | null;
  /** The holder's breaks still to come, the next first. */
  breaks: PlannedBreak[];
  /** Someone covering the holder's break: on the way to the post, or at it while the holder is away. */
  cover: P | null;
  /**
   * Whether the holder is on a break: not ('no'); finishing the post's work to go on one with
   * nobody come to cover it, the post taking no more ('closing'); or away on one, or on the way
   * back to the post from it ('yes').
   */
  onBreak: 'no' | 'closing' | 'yes';
}

/** A break as planned for whoever holds a post: due `at`, seconds on the clock, `length` seconds long; with nobody come to cover it by `alone`, taken with the post shut. */
export interface PlannedBreak {
  at: number;
  length: number;
  alone: number;
}

/** Why someone is brought to a post: to fill it while nobody holds it, to relieve its holder at a change of shift, or to cover its holder's break. */
export type Brought = 'fill' | 'relieve' | 'cover';
/** Why someone is let go from a post: relieved by the next shift, the post no longer wanted, whether they were at it or on the way, or done covering a break. */
export type Released = 'relieved' | 'unwanted' | 'covered';

/** What the caller does for `keepPosts`, of posts keyed `K`, wanted as `W`, held by people `P`. */
export interface Duty<K, W, P> {
  /** Whether someone is still about to hold a post: not gone, nor someone else now. */
  present(person: P): boolean;
  /** Whether someone has come to the post. */
  atPost(person: P, post: K): boolean;
  /** Whether the post's work is done, so that its holder may leave it. */
  done(post: K): boolean;
  /** The shift a wanted post is to be held for now: the one under way, or the next once a relief has to set off for it (`shiftDue`). */
  shift(post: K, want: W): number;
  /** The breaks, in order, of whoever takes up a post now for shift `shift`: none for a post without breaks. */
  breaks(post: K, shift: number): PlannedBreak[];
  /** Someone brought for a post, and why, on the way to it, or null if nobody can come now. */
  bring(post: K, want: W, why: Brought): P | null;
  /** Someone let go from a post, and why. */
  release(person: P, post: K, why: Released): void;
  /** A post's holder sent on a break `length` seconds long, after which they come back to the post. */
  sendOnBreak(person: P, post: K, length: number): void;
}

/**
 * Keep posts staffed, handing each over in person, and give their holders their breaks. For each
 * post held, in the order held: a relief or a cover no longer present is forgotten, and a holder no
 * longer present gives way to the relief, sending back the cover, or, with no relief, to the cover,
 * or, with neither, gives the post up. A post no longer wanted sends back any cover not yet at it,
 * and, once its work is done, releases its relief, its cover and its holder, at it or away. A
 * post whose holder came for an earlier shift than it is now to be held for has a relief brought,
 * and once the relief is at the post, the holder, at it or away, and any cover are released and the
 * relief holds it. A holder away on a break who is back at the post sends the cover back. Otherwise
 * the holder's next break, once due with the holder at the post and no relief on the way, has a
 * cover brought, and once the cover is at the post the holder goes on it; with nobody come to cover
 * it by the time the break says, the post shuts for it (`worked`), and the holder goes once its work
 * is done. Then each wanted post nobody holds, in the order wanted, has someone brought. Whoever
 * cannot be brought now is asked for again at the next call, `now` seconds on the clock.
 */
export function keepPosts<K, W, P>(posts: Map<K, Held<P>>, wanted: ReadonlyMap<K, W>, duty: Duty<K, W, P>, now: number): void {
  for (const [key, held] of posts) {
    const want = wanted.get(key) as W;
    const due = wanted.has(key) ? duty.shift(key, want) : held.shift;
    if (held.relief !== null && !duty.present(held.relief)) held.relief = null;
    if (held.cover !== null && !duty.present(held.cover)) held.cover = null;
    if (!duty.present(held.holder)) {
      if (held.relief !== null) {
        if (held.cover !== null) duty.release(held.cover, key, 'covered');
        takeUp(key, held, held.relief, due, duty);
      } else if (held.cover !== null) {
        takeUp(key, held, held.cover, held.shift, duty);
      } else {
        posts.delete(key);
        continue;
      }
    }
    if (!wanted.has(key)) {
      // A relief on the way for the next shift comes on while the post is held: a lane shut in a
      // lull may be wanted again before the change, and the next shift does not go home because it
      // was. Sent back at once, until 5 December, a relief was brought afresh from a way into the
      // building each time the lane opened again: five times over at one checkpoint lane, as its
      // line hovered about wanting it, the last too late for the change.
      if (held.cover !== null && !duty.atPost(held.cover, key)) {
        duty.release(held.cover, key, 'unwanted');
        held.cover = null;
      }
      if (duty.done(key)) {
        if (held.relief !== null) duty.release(held.relief, key, 'unwanted');
        if (held.cover !== null) duty.release(held.cover, key, 'unwanted');
        duty.release(held.holder, key, 'unwanted');
        posts.delete(key);
      }
      continue;
    }
    if (held.shift < due && held.relief === null) held.relief = duty.bring(key, want, 'relieve');
    if (held.relief !== null && duty.atPost(held.relief, key)) {
      duty.release(held.holder, key, 'relieved');
      if (held.cover !== null) duty.release(held.cover, key, 'covered');
      takeUp(key, held, held.relief, due, duty);
      continue;
    }
    if (held.onBreak === 'yes') {
      if (duty.atPost(held.holder, key)) {
        if (held.cover !== null) duty.release(held.cover, key, 'covered');
        held.cover = null;
        held.onBreak = 'no';
      }
      continue;
    }
    const next = held.breaks[0];
    // Once begun, a break goes on though a relief is brought meanwhile; it is not begun with one on the way.
    const begun = held.cover !== null || held.onBreak === 'closing';
    if (!next || next.at > now || !duty.atPost(held.holder, key) || (!begun && held.relief !== null)) continue;
    if (held.cover === null) {
      held.cover = duty.bring(key, want, 'cover');
      if (held.cover === null && now >= next.alone) held.onBreak = 'closing';
    }
    if ((held.cover !== null && duty.atPost(held.cover, key)) || (held.onBreak === 'closing' && duty.done(key))) {
      held.breaks.shift();
      held.onBreak = 'yes';
      duty.sendOnBreak(held.holder, key, next.length);
    }
  }
  for (const [key, want] of wanted) {
    if (posts.has(key)) continue;
    const person = duty.bring(key, want, 'fill');
    if (person === null) continue;
    const shift = duty.shift(key, want);
    posts.set(key, { holder: person, shift, relief: null, breaks: duty.breaks(key, shift), cover: null, onBreak: 'no' });
  }
}

/** `person` takes up a post for shift `shift`: its holder, at work, with that shift's breaks from now. */
function takeUp<K, W, P>(key: K, held: Held<P>, person: P, shift: number, duty: Duty<K, W, P>): void {
  held.holder = person;
  held.shift = shift;
  held.relief = null;
  held.cover = null;
  held.onBreak = 'no';
  held.breaks = duty.breaks(key, shift);
}

/**
 * Whether someone is at a post to work it: its holder while not on a break, nor finishing up for
 * one with the post shut; while the holder is away on one, whoever covers it.
 */
export function worked<K, P>(held: Held<P> | undefined, post: K, atPost: (person: P, post: K) => boolean): boolean {
  if (!held) return false;
  if (held.onBreak === 'no') return atPost(held.holder, post);
  return held.onBreak === 'yes' && held.cover !== null && atPost(held.cover, post);
}
