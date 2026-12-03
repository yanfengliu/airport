// Crews that work about a place rather than at a post, such as cleaners: how many are at work at
// an hour of the day, and bringing the crew to that many. Those no longer needed go home, the last
// taken on first, but never one busy at a job; new ones are taken on until there are enough.

/** How big a crew is by the hour of the day. */
export interface CrewHours {
  /** The hours, 0 to 24, between which the crew is `day` strong, round midnight when `from` is the later. */
  readonly from: number;
  readonly to: number;
  /** How many are at work between those hours, and how many at other hours. */
  readonly day: number;
  readonly night: number;
}

/** How many of a crew are at work at an hour of the day, 0 to 24. */
export function crewAt(c: CrewHours, hour: number): number {
  const between = c.from <= c.to ? hour > c.from && hour < c.to : hour > c.from || hour < c.to;
  return between ? c.day : c.night;
}

/**
 * Bring a crew to `want`: while there are too many, the last of them not `busy` is sent home
 * (`send`), and none is if all are busy; while there are too few, whoever `hire` brings is taken on,
 * until it brings nobody (-1).
 */
export function resizeCrew(crew: number[], want: number, busy: (person: number) => boolean, send: (person: number) => void, hire: () => number): void {
  while (crew.length > want) {
    const at = crew.findLastIndex((person) => !busy(person));
    if (at < 0) break;
    const [person] = crew.splice(at, 1);
    send(person);
  }
  while (crew.length < want) {
    const person = hire();
    if (person < 0) break;
    crew.push(person);
  }
}
