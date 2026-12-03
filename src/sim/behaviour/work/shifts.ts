// Shifts and posts: the day cut into shifts from a given hour, and posts kept staffed through it.
// A post is a place a worker of some role stands at while it is wanted: a desk that is open, a
// security lane, a passport booth, a gate's reader while boarding, a shop's counter while it
// trades. At each change of shift every post changes hands: whoever held it goes, and someone new
// takes it. Between changes, a post no longer wanted, or whose holder has gone, is given up, and
// a wanted post nobody holds is filled.

/** Which shift of the day an hour falls in, for shifts of `hours` hours counted from `from` o'clock. An hour outside 0 to 24 is taken round the clock. */
export function shiftOf(hour: number, from: number, hours: number): number {
  return Math.floor(((((hour - from) % 24) + 24) % 24) / hours);
}

/** Who holds a post. */
export interface Held {
  person: number;
}

/**
 * Keep posts staffed. At a handover every post is given up; between them, those no longer wanted
 * or whose holder is not `present`. A holder still present is sent off (`send`). Then each wanted
 * post nobody holds, in the order wanted, goes to whoever `hire` brings for it, unless it brings
 * nobody (-1).
 */
export function staffPosts<W extends object>(
  posts: Map<string, W & Held>,
  wanted: ReadonlyMap<string, W>,
  handover: boolean,
  present: (person: number) => boolean,
  send: (post: W & Held) => void,
  hire: (want: W) => number,
): void {
  for (const [key, post] of posts) {
    if (!handover && wanted.has(key) && present(post.person)) continue;
    if (present(post.person)) send(post);
    posts.delete(key);
  }
  for (const [key, want] of wanted) {
    if (posts.has(key)) continue;
    const person = hire(want);
    if (person < 0) continue;
    posts.set(key, { ...want, person });
  }
}
