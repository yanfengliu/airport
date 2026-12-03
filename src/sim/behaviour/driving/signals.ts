// Traffic lights that go by who is waiting: whose turn at the green it is at a junction, when it
// passes on, and how long the amber lasts. The lines of a junction are shared into turns, no two
// roads that cross in one; a green rests until someone is at another turn's line or coming to it,
// is then held for those still coming to its own, for no longer than the most, and passes on once
// nobody more is; no green is shorter than the least; with nobody anywhere for a while the green
// goes back to the first turn. This is what traffic engineers call fully actuated control: a
// minimum green, a maximum green, and a green that ends when the gap between drivers coming to it
// grows too long. The amber is as long as a driver at the road's limit, too near the line to stop,
// takes to reach it: the kinematic rule engineers use for the yellow, a reaction time and the
// speed over twice a comfortable braking, on level ground.

import { angleDiff } from '../geometry.ts';
import { stoppingDistance, type Following } from './following.ts';

/** What a light shows. */
export type Light = 0 | 1 | 2;
export const GREEN = 0;
export const AMBER = 1;
export const RED = 2;

/** How a junction's lights are timed. How long each turn's amber lasts is the junction's own (`amberFor`). */
export interface SignalTiming {
  /** The red for all between one turn's amber and the next's green, seconds. */
  readonly clear: number;
  /** The shortest green, seconds. */
  readonly least: number;
  /** The longest a green is held for those still coming once someone waits elsewhere, seconds. */
  readonly most: number;
  /** How long a green other than the first's rests with nobody anywhere before it goes back, seconds. */
  readonly idle: number;
}

/** The lights of one junction as they stand. */
export interface Lights {
  /** The lines that have the green together, turn by turn, by whatever numbers them. */
  readonly turns: readonly (readonly number[])[];
  /** How long each turn's amber lasts, seconds. */
  readonly amber: readonly number[];
  /** Whose turn it is, or was last: one of `turns`. */
  at: number;
  /** What that turn's lights show. Red is red for all, before the next turn's green. */
  shows: Light;
  /** When they came to show it, seconds. */
  since: number;
  /** Whose turn is next, once the red for all is over. */
  next: number;
  /** When someone first wanted another turn during this green, seconds; -Infinity while nobody has. */
  asked: number;
  /** When someone was last at this green's lines or coming to them, seconds. */
  quiet: number;
}

/** A junction's lights, the first turn at green and green for long enough to pass on. A junction has a turn at least, and an amber for each. */
export function lightsFor(turns: readonly (readonly number[])[], amber: readonly number[]): Lights {
  if (!turns.length || amber.length !== turns.length) throw new Error('lightsFor: a junction needs a turn at least, and an amber for each');
  return { turns, amber, at: 0, shows: GREEN, since: -Infinity, next: 0, asked: -Infinity, quiet: -Infinity };
}

/** What a line's light shows, by its turn. */
export function showing(j: Lights, turn: number): Light {
  return j.at === turn ? j.shows : RED;
}

/** Move a junction's lights on to `now`. `wanted` says of a line whether anyone is at it or coming to it. */
export function stepLights(t: SignalTiming, j: Lights, now: number, wanted: (line: number) => boolean): void {
  if (j.shows === AMBER) {
    if (now - j.since >= j.amber[j.at]) {
      j.shows = RED;
      j.since = now;
    }
    return;
  }
  if (j.shows === RED) {
    if (now - j.since >= t.clear) {
      j.at = j.next;
      j.shows = GREEN;
      j.since = now;
      j.asked = -Infinity;
      j.quiet = now;
    }
    return;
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
  const young = now - j.since < t.least;
  if (next < 0) {
    j.asked = -Infinity;
    // Nobody is waiting anywhere. The first turn's green rests; another's goes back to the first
    // once nobody has come to it for a while.
    if (j.at === 0 || young || now - j.quiet < t.idle) return;
    next = 0;
  } else {
    if (j.asked === -Infinity) j.asked = now;
    // It is held for those still coming to it, for no longer than the most since someone else
    // first asked.
    if (young || (coming && now - j.asked < t.most)) return;
  }
  j.shows = AMBER;
  j.since = now;
  j.next = next;
}

/** Who the lights count as at a line or coming to it: what a detector in the road sees. */
export interface Detection {
  /** Metres short of the line within which anyone is counted, at any speed. */
  readonly zone: number;
  /** Seconds short of the line, at their speed, within which anyone further off is counted. */
  readonly gap: number;
}

/** Whether a driver `toLine` metres short of a line, doing `v`, is at it or coming to it. */
export function comingToLine(d: Detection, toLine: number, v: number): boolean {
  return toLine <= d.zone + v * d.gap;
}

/**
 * How long the amber lasts at the end of a road whose limit is `speed`, seconds: as long as a
 * driver at that speed takes to reach the line from where it can no longer stop for it, in whole
 * steps of `dt`, and no shorter than `least`. Such a driver goes on at the amber (`stopsForLight`).
 */
export function amberFor(f: Following, least: number, speed: number, dt: number): number {
  return Math.max(least, Math.ceil((f.reaction + speed / (2 * f.brake)) / dt - 1e-6) * dt);
}

/** How long a driver holds to what it chose at an amber, and where the junction begins. */
export interface AmberRule {
  /** Seconds past the end of the amber a choice still stands: by then a driver is over the line, or held up by something else. */
  readonly late: number;
  /** Metres past its line a driver is in the junction, and goes on out of it whatever the light shows. */
  readonly over: number;
}

/** What a driver chose at an amber, one for each driver: at which line, when, and whether it went on. */
export interface AmberChoice {
  /** The line it chose at, by whatever numbers them, or -1 before any. */
  amberLine: number;
  /** When it chose, seconds. */
  amberAt: number;
  /** Whether it went on. */
  amberGo: boolean;
}

/**
 * Whether a driver doing `v`, `toLine` metres short of a line (less than nothing past it), stops
 * for its light, which shows `light`, its amber lasting `amber` seconds. At amber it goes on only
 * if it cannot stop short of the line braking as it likes to, as the amber is timed for
 * (`amberFor`), and it holds to what it chose until `late` seconds past the amber: a driver
 * braking for the line does not think again half way, and one who went on does not stand on its
 * brakes when the red comes before it is over the line, as it may for one slowing for its turn.
 * At red, otherwise, it stops. What it chose is kept in `choice`.
 */
export function stopsForLight(f: Following, rule: AmberRule, choice: AmberChoice, line: number, light: Light, amber: number, toLine: number, v: number, now: number): boolean {
  if (light === GREEN || toLine < -rule.over) return false;
  const chosen = choice.amberLine === line && now - choice.amberAt <= amber + rule.late;
  if (light === RED) return !(chosen && choice.amberGo);
  if (!chosen) {
    choice.amberLine = line;
    choice.amberAt = now;
    choice.amberGo = toLine < stoppingDistance(f, v);
  }
  return !choice.amberGo;
}

/**
 * Whether two roads that come to one place heading `a` and `b`, radians, cross there: they head
 * neither the same way nor opposite ways, within `runsOn`.
 */
export function crosses(a: number, b: number, runsOn: number): boolean {
  const between = Math.abs(angleDiff(a, b));
  return between >= runsOn && between <= Math.PI - runsOn;
}

/**
 * A junction's lines shared into turns at the green, by the way each comes in, radians: each in
 * the first turn none of whose lines it crosses, in the order given, so that the first line given
 * is in the first turn, where the green rests. Turns of indices into `headings`.
 */
export function shareTurns(headings: readonly number[], runsOn: number): number[][] {
  const turns: number[][] = [];
  headings.forEach((heading, i) => {
    let turn = turns.find((members) => members.every((other) => !crosses(heading, headings[other], runsOn)));
    if (!turn) turns.push((turn = []));
    turn.push(i);
  });
  return turns;
}
