// How a driver changes lane: how much room it wants in the lane it moves into, ahead of it and
// behind; how it keeps from running into whoever is ahead in the lane it is leaving until it is
// out of their way; how it drops back to make room for someone moving in beside it, or to slip in
// behind someone in the lane it is making for; and how it takes its turn where two lanes become one.
//
// The room is what a driver needs to slow to the speed of whoever is ahead without braking harder
// than it can, and what whoever is behind needs to do the same, with a margin that shrinks the
// more the move has to be made now (`keen`, from 0, when it can wait, to 1, when it cannot): a
// driver bound for an exit close ahead squeezes in where it would not otherwise.

import type { Following } from './following.ts';

/** How much room a driver changing lane wants. */
export interface LaneRoom {
  /** Seconds of room ahead for each m/s that whoever is ahead there is slower, when it need not move now. */
  readonly ahead: number;
  /** Seconds of room behind for each m/s that whoever is behind there is faster, when it need not move now. */
  readonly behind: number;
  /** Seconds of room behind for each m/s of that one's own speed, when it need not move now. */
  readonly behindOwn: number;
  /** The share of the gap kept standing that a driver that has to move now does without. */
  readonly squeeze: number;
}

/**
 * The least room, metres, a driver moving into a lane leaves to whoever is ahead there, who is
 * `closing` m/s slower: less the keener it is, and never less than it takes to slow to that one's
 * speed braking as hard as it can.
 */
export function gapAhead(f: Following, r: LaneRoom, keen: number, closing: number): number {
  const faster = Math.max(0, closing);
  return f.minGap * (1 - r.squeeze * keen) + Math.max(faster * r.ahead * (1 - keen), faster * f.reaction + (faster * faster) / (2 * f.hardest));
}

/** The same to whoever is behind there, doing `v` and `closing` m/s faster, who has to be able to slow as well. */
export function gapBehind(f: Following, r: LaneRoom, keen: number, closing: number, v: number): number {
  const faster = Math.max(0, closing);
  return f.minGap * (1 - r.squeeze * keen) + Math.max((faster * r.behind + v * r.behindOwn) * (1 - keen), faster * f.reaction + (faster * faster) / (2 * f.hardest));
}

/**
 * The most a driver doing `v` speeds up, m/s², moving out of a lane from behind one there doing
 * `leadV` that it is `gap` metres short of touching, and will be clear of to one side after `steps`
 * more steps of `dt`: so as to be, at the end of each of them, no nearer to touching it than it
 * would then close on it in the time it takes to react, should it not be clear after all. It need
 * not keep its distance, as from one it follows, since it is moving out of the way; only not run
 * into it on the way. The other is taken to keep its speed, and the driver to speed up or brake
 * evenly, by `a`, at each step's new speed over the whole step, as the traffic moves: after k
 * steps it is `c k dt + a dt² k(k+1)/2` nearer, closing at `c + a k dt`, where it closed at `c`.
 * Never harder than the hardest it brakes.
 */
export function outFromBehind(f: Following, v: number, gap: number, leadV: number, steps: number, dt: number): number {
  const closing = v - leadV;
  let most = Infinity;
  for (let k = 1; k <= steps; k += 1) {
    const nearer = (dt * dt * k * (k + 1)) / 2;
    // Closing still at the end of the k steps, it keeps what it then closes in its reaction time;
    // drawing away by then, it only must not have touched.
    const reacting = (gap - closing * (k * dt + f.reaction)) / (nearer + f.reaction * k * dt);
    most = Math.min(most, closing + reacting * k * dt >= 0 ? reacting : (gap - closing * k * dt) / nearer);
  }
  return Math.max(most, -f.hardest);
}

/** How a driver drops back: to let someone in beside it, or to slip in behind someone in the lane it is making for. */
export interface DropBack {
  /** How much slower than whoever it drops back from it eases to, m/s. */
  readonly drop: number;
  /** The slowest it eases to, as a share of the road's limit. */
  readonly crawl: number;
  /** How hard it brakes to drop back, m/s². */
  readonly ease: number;
}

/**
 * The most a driver doing `v` speeds up, m/s², while dropping back from someone beside who is
 * doing `theirs`, on a road whose limit is `limit`: easing to a little less than that, and no
 * slower than a crawl for that road. No limit at all once it is that slow.
 */
export function easeBehind(d: DropBack, v: number, theirs: number, limit: number): number {
  const slowTo = Math.max(d.crawl * limit, theirs - d.drop);
  return v > slowTo ? Math.max(slowTo - v, -d.ease) : Infinity;
}

/** How drivers take turns where lanes run together into one. */
export interface Merging {
  /** How long after whoever goes before it a driver means to be at the start of the file, seconds. */
  readonly headway: number;
  /** How hard it brakes to take its turn, m/s². */
  readonly brake: number;
}

/**
 * When a driver, coming at `arriving` m/s, means to be at the start of the file after someone who
 * means to be there at `theirs` doing `theirSpeed`, `theirLength` metres long: the headway; the
 * time they take to be their own length and a standing gap further on; and the time it loses
 * slowing to their speed at `brake`, against going on at its own (slower² / (2 brake arriving)).
 * Speeds under the driver's slowest are reckoned as that.
 */
export function turnAfter(f: Following, m: Merging, theirs: number, theirSpeed: number, theirLength: number, arriving: number): number {
  const slower = Math.max(0, arriving - theirSpeed);
  return theirs + m.headway + (theirLength + f.minGap) / Math.max(theirSpeed, f.slowest) + (slower * slower) / (2 * m.brake * Math.max(arriving, f.slowest));
}

/**
 * How a driver doing `v` changes speed, m/s², to be `d` metres on in `t` seconds: steadily, or,
 * if that would have it stop on the way, braking so as to stop there, within a metre as for a
 * metre; never harder than `m.brake`.
 */
export function arriveIn(m: Merging, d: number, t: number, v: number): number {
  const steady = (2 * (d - v * t)) / (t * t);
  const easing = v + steady * t >= 0 ? steady : -(v * v) / (2 * Math.max(d, 1));
  return Math.max(easing, -m.brake);
}
