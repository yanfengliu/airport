// Shifts and posts: the day cut into shifts from a given hour, and posts kept staffed through it.
// A post is a place a worker of some role stands at while it is wanted: a desk that is open, a
// security lane, a passport booth, a gate's reader while boarding, a shop's counter while it
// trades. A post changes hands in person: at a change of shift a relief is brought, and the holder
// goes only once the relief is at the post. A post no longer wanted is left once its work is done.
// A post whose holder has gone passes to the relief on the way, or is filled afresh.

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

/** Who holds a post: its holder, at it or on the way to it, the shift they came for, and a relief on the way, if any. */
export interface Held<P> {
  holder: P;
  shift: number;
  relief: P | null;
}

/** What the caller does for `keepPosts`, of posts keyed `K`, wanted as `W`, held by people `P`. */
export interface Duty<K, W, P> {
  /** Whether someone is still about to hold a post: not gone, nor someone else now. */
  present(person: P): boolean;
  /** Whether someone has come to the post. */
  atPost(person: P, post: K): boolean;
  /** Whether the post's work is done, so that its holder may leave it. */
  done(post: K): boolean;
  /** Someone brought for a post, on the way to it, or null if nobody can come now. */
  bring(post: K, want: W): P | null;
  /** Someone let go from a post: relieved, no longer wanted there, or sent back on the way. */
  release(person: P, post: K): void;
}

/**
 * Keep posts staffed, handing each over in person, for shift `shift`. For each post held, in the
 * order held: a relief no longer present is forgotten, and a holder no longer present gives way to
 * the relief, or, with none, gives the post up; a post no longer wanted sends its relief back and,
 * once its work is done, releases its holder; a post whose holder came for another shift has a
 * relief brought; and once the relief is at the post, the holder is released and the relief holds
 * it. Then each wanted post nobody holds, in the order wanted, has someone brought. Whoever cannot
 * be brought now is asked for again at the next call.
 */
export function keepPosts<K, W, P>(posts: Map<K, Held<P>>, wanted: ReadonlyMap<K, W>, shift: number, duty: Duty<K, W, P>): void {
  for (const [key, held] of posts) {
    if (held.relief !== null && !duty.present(held.relief)) held.relief = null;
    if (!duty.present(held.holder)) {
      if (held.relief === null) {
        posts.delete(key);
        continue;
      }
      held.holder = held.relief;
      held.shift = shift;
      held.relief = null;
    }
    if (!wanted.has(key)) {
      if (held.relief !== null) duty.release(held.relief, key);
      held.relief = null;
      if (duty.done(key)) {
        duty.release(held.holder, key);
        posts.delete(key);
      }
      continue;
    }
    if (held.shift !== shift && held.relief === null) held.relief = duty.bring(key, wanted.get(key) as W);
    if (held.relief !== null && duty.atPost(held.relief, key)) {
      duty.release(held.holder, key);
      held.holder = held.relief;
      held.shift = shift;
      held.relief = null;
    }
  }
  for (const [key, want] of wanted) {
    if (posts.has(key)) continue;
    const person = duty.bring(key, want);
    if (person !== null) posts.set(key, { holder: person, shift, relief: null });
  }
}
