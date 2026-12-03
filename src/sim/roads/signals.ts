// The lights of the junctions: whose turn at the green it is at each, and when it passes on.
// The roads of a junction that do not cross each other have their turn together
// (`RoadNet.lights`). A green rests until someone is at another turn's line or coming to it, and
// then passes on once nobody is coming to its own, or after a while if they keep coming.
import { CONFIG } from '../config.ts';
import type { Link, RoadNet } from './net.ts';

/** What a light shows. */
export type Light = 0 | 1 | 2;
export const GREEN = 0;
export const AMBER = 1;
export const RED = 2;

const SIGNAL = CONFIG.driving.signal;

/** The lights of one junction as they stand. */
export interface Lights {
  /** The stop lines that have the green together, turn by turn: the links that end at them. */
  readonly turns: readonly (readonly number[])[];
  /** How long each turn's amber lasts, seconds: longer for a faster road. */
  readonly amber: readonly number[];
  /** Whose turn it is, or was last: one of `turns`. */
  at: number;
  /** What that turn's lights show. Red is red for all, before the next turn's green. */
  shows: Light;
  /** When they came to show it, seconds. */
  since: number;
  /** Whose turn is next, once the red for all is over. */
  next: number;
  /** When someone first wanted another turn during this green, seconds; less than nothing if nobody has. */
  asked: number;
  /** When someone was last at this green's lines or coming to them, seconds. */
  quiet: number;
}

export class Signals {
  /** Every junction's lights, numbered as `Link.lights`. */
  readonly junctions: Lights[];

  /** `amberFor` says how long the amber lasts at the end of a road of a given limit, m/s. */
  constructor(net: RoadNet, amberFor: (speed: number) => number) {
    // The first turn, the widest road's, is at green and has been for long enough to pass on.
    this.junctions = net.lights.map((turns) => ({
      turns,
      amber: turns.map((lines) => Math.max(...lines.map((id) => amberFor(net.links[id].speed)))),
      at: 0,
      shows: GREEN,
      since: -Infinity,
      next: 0,
      asked: -1,
      quiet: -Infinity,
    }));
  }

  /** What the light at the end of a link shows; green where there is none. */
  light(link: Link): Light {
    if (!link.signal) return GREEN;
    const j = this.junctions[link.lights];
    return j.at === link.turn ? j.shows : RED;
  }

  /** How long the amber at the end of a link lasts, seconds. */
  amber(link: Link): number {
    return this.junctions[link.lights].amber[link.turn];
  }

  /**
   * Move every junction's lights on to `now`. `wanted` says of a stop line, by the link that ends
   * at it, whether anyone is at it or coming to it.
   */
  step(now: number, wanted: (line: number) => boolean): void {
    for (const j of this.junctions) {
      if (j.shows === AMBER) {
        if (now - j.since >= j.amber[j.at]) {
          j.shows = RED;
          j.since = now;
        }
        continue;
      }
      if (j.shows === RED) {
        if (now - j.since >= SIGNAL.clear) {
          j.at = j.next;
          j.shows = GREEN;
          j.since = now;
          j.asked = -1;
          j.quiet = now;
        }
        continue;
      }
      const coming = j.turns[j.at].some(wanted);
      if (coming) j.quiet = now;
      // Whose turn would be next: the first round from this one that anyone wants.
      let next = -1;
      for (let k = 1; k < j.turns.length && next < 0; k += 1) {
        const turn = (j.at + k) % j.turns.length;
        if (j.turns[turn].some(wanted)) next = turn;
      }
      // No green is shorter than the least.
      const young = now - j.since < SIGNAL.least;
      if (next < 0) {
        j.asked = -1;
        // Nobody is waiting anywhere. The first turn's green rests; another's goes back to the
        // first once nobody has come to it for a while.
        if (j.at === 0 || young || now - j.quiet < SIGNAL.idle) continue;
        next = 0;
      } else {
        if (j.asked < 0) j.asked = now;
        // It is held for those still coming to it, for no longer than the most since someone
        // else first asked.
        if (young || (coming && now - j.asked < SIGNAL.most)) continue;
      }
      j.shows = AMBER;
      j.since = now;
      j.next = next;
    }
  }
}
