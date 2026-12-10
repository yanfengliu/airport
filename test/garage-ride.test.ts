// A traveller who parks in a garage walks across its deck to the elevator, rides down and steps out
// into the terminal hall; one going back to their car rides up and steps out onto the deck. Each is
// the same traveller all the way, to be found by their serial at every step of the ride, with the
// same party, flight and bags, so that whoever follows them, in the inspector or with the camera,
// follows them through it (`People.stepAway`; `Terminals.intoGarageElevator`, `exitByGarage`).
// Until 9 December they were taken out of `People` at one end of the ride and someone new was made
// at the other, so that following a traveller in from a garage ended at its elevator, where the view
// that goes onto each level they go onto (src/app/follow-level.ts) lost them.

import { describe, expect, it } from 'vitest';
import { LevelFollower } from '../src/app/follow-level.ts';
import { CONFIG } from '../src/sim/config.ts';
import { levelOfEntity, type FloorLevelHint } from '../src/sim/planned-path.ts';
import { Sim } from '../src/sim/sim.ts';
import { ACT, CURB_FLOW } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import type { Inside } from '../src/ui/hud.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

/** What the inspector and the drawing show of someone, for telling them by. */
interface Looks {
  party: number;
  visit: number | null;
  flight: string | null;
  colour: number;
  speed: number;
  luggage: number;
  carryOn: number;
  bags: string;
}

interface Journey {
  serial: number;
  /** Down from the deck into the hall, or up from the hall to the deck. */
  down: boolean;
  /** As last seen before the ride, and when. */
  before: Looks;
  leftAt: number;
  /** As first seen after it, and when; null while it is not over. */
  after: Looks | null;
  arrivedAt: number | null;
  /** Times they were nowhere to be found before stepping out at the other end. */
  lost: number[];
  /** What the inspector said they were doing during the ride. */
  riding: string[];
  /** Where they waited out of sight, one point a step. */
  waited: { x: number; y: number; h: number }[];
  /** The level the view following them takes them to be on, a step at a time, until they step out: null while they are nowhere. */
  levels: (FloorLevelHint | null)[];
}

describe('the elevator between a garage deck and its terminal', () => {
  // Twelve minutes of a morning, with the garages busy both ways.
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 8 * 3600, roads: true, people: true });
  sim.warmUp(1800, 900);
  const t = sim.terminals!;
  const p = t.people;
  const gw = t.garageWalks;
  const [shortest, longest] = CONFIG.garageParking.elevatorTransit;
  const garageWays = t.plan.places.filter((w) => w.kind === 'garage' && gw.hasGarage(w.name));
  const garageNames = new Set(garageWays.map((w) => w.name));

  const looks = (i: number): Looks => {
    const info = t.inspectPerson(p.serial[i])!;
    return {
      party: info.partySize,
      visit: info.visitId,
      flight: info.flightSummary,
      colour: p.colour[i],
      speed: p.speed[i],
      luggage: p.luggage[i],
      carryOn: info.carryOnCount,
      bags: info.bags.map((b) => b.id).sort((a, b) => a - b).join(),
    };
  };
  /** Walking across a deck from their car (`entering`) or to it (`leaving`). */
  const onDeck = (i: number, flow: number): boolean => gw.isWalking(i) && p.curb[i] === flow;
  /** In the hall, on their own two feet. */
  const inHall = (i: number): boolean => p.curb[i] === 0 && p.bridge[i] === 0 && p.act[i] !== ACT.away && !gw.isWalking(i);

  const journeys = new Map<number, Journey>();
  const start = (i: number, down: boolean): void => {
    journeys.set(p.serial[i], { serial: p.serial[i], down, before: looks(i), leftAt: sim.time, after: null, arrivedAt: null, lost: [], riding: [], waited: [], levels: [] });
  };
  const steps = Math.round((12 * 60) / CONFIG.dt);
  for (let step = 0; step < steps; step += 1) {
    sim.step();
    // Down: anyone walking from their car to the elevator. Up: anyone in the hall a few metres
    // from a garage's door who is heading out to their car through it.
    for (let i = 0; i < p.high; i += 1) {
      if (!p.alive[i] || journeys.has(p.serial[i])) continue;
      if (onDeck(i, CURB_FLOW.entering)) start(i, true);
      else if (inHall(i) && p.floor[i] === FLOOR.landside && garageWays.some((w) => Math.hypot(p.x[i] - w.x, p.y[i] - w.y) < 12)) {
        const info = t.inspectPerson(p.serial[i]);
        if (info?.roleLabel.startsWith('Arriving') && garageNames.has(info.headingTo)) start(i, false);
      }
    }
    for (const j of journeys.values()) {
      if (j.arrivedAt !== null) continue;
      const i = t.personBySerial(j.serial);
      // Their level as the view that follows them takes it, null once they are nowhere.
      j.levels.push(levelOfEntity(sim, { kind: 'person', serial: j.serial }));
      if (i < 0) {
        j.lost.push(sim.time);
        continue;
      }
      if (j.down ? onDeck(i, CURB_FLOW.entering) : inHall(i)) {
        j.before = looks(i);
        j.leftAt = sim.time;
      } else if (j.down ? inHall(i) : onDeck(i, CURB_FLOW.leaving)) {
        j.after = looks(i);
        j.arrivedAt = sim.time;
      } else {
        j.riding.push(t.inspectPerson(j.serial)?.now ?? 'nothing');
        j.waited.push({ x: p.x[i], y: p.y[i], h: p.h[i] });
      }
    }
  }
  const all = [...journeys.values()];
  const over = all.filter((j) => j.arrivedAt !== null);
  const label = (j: Journey): string => `#${j.serial} ${j.down ? 'down' : 'up'} from ${j.leftAt}`;
  /** The journeys over, many each way, so that no check of them passes on there being none to check. */
  const followed = (): Journey[] => {
    expect(over.filter((j) => j.down).length, 'travellers down from a deck into the hall').toBeGreaterThanOrEqual(20);
    expect(over.filter((j) => !j.down).length, 'travellers up from the hall to a deck').toBeGreaterThanOrEqual(20);
    return over;
  };

  it('follows travellers through the ride both ways, many of them', () => {
    followed();
  });

  it('finds each of them by their serial at every step, and on the far side within the ride', () => {
    for (const j of all) expect(j.lost, `${label(j)}: not found at`).toEqual([]);
    // A journey begun as the twelve minutes ended may still be on its way.
    const late = all.filter((j) => j.arrivedAt === null);
    for (const j of late) expect(j.leftAt, label(j)).toBeGreaterThan(sim.time - longest - 2 * CONFIG.dt);
    for (const j of followed()) {
      // Out of sight from the step after they were last seen at one end to the step they come out
      // at the other: the ride, to the nearest step.
      const ride = j.arrivedAt! - j.leftAt;
      expect(ride, label(j)).toBeGreaterThanOrEqual(shortest);
      expect(ride, label(j)).toBeLessThanOrEqual(longest + 2 * CONFIG.dt);
    }
  });

  it('keeps their party, flight, looks and bags through the ride', () => {
    for (const j of followed()) expect(j.after, label(j)).toEqual(j.before);
    // Not by there being nothing to keep.
    expect(over.filter((j) => j.before.bags !== '').length).toBeGreaterThanOrEqual(10);
    expect(over.filter((j) => j.down && j.before.bags !== '').length).toBeGreaterThanOrEqual(5);
    expect(over.filter((j) => !j.down && j.before.bags !== '').length).toBeGreaterThanOrEqual(5);
    expect(over.filter((j) => j.before.party > 1).length).toBeGreaterThanOrEqual(5);
  });

  it('has the inspector say they are riding the elevator, and holds them still, out of sight, where they come out or went in', () => {
    for (const j of followed()) {
      expect(j.riding.length, label(j)).toBeGreaterThan(0);
      for (const now of j.riding) expect(now, label(j)).toMatch(j.down ? /^Riding the elevator from .+ into the terminal$/ : /^Riding the elevator up to .+$/);
      const first = j.waited[0];
      for (const at of j.waited) expect(Math.hypot(at.x - first.x, at.y - first.y, at.h - first.h), label(j)).toBe(0);
      // Down, at the garage's door into the hall, where they step out.
      if (j.down) expect(Math.min(...garageWays.map((w) => Math.hypot(first.x - w.x, first.y - w.y))), label(j)).toBeLessThan(1);
    }
  });

  it('takes the view that follows someone in from a garage deck onto the departures level with them, and one out to their car onto the deck', () => {
    for (const j of followed()) {
      // Out of doors on the deck; from the elevator on, where they step out into the hall. Going
      // the other way, on the level they leave the hall by until they step out onto the deck. Never
      // nowhere, which would leave the view where it was.
      const runs = j.levels.filter((l, k) => k === 0 || l !== j.levels[k - 1]);
      expect(runs.join('>'), label(j)).toBe(j.down ? 'off>departures' : 'departures>off');
      // The view, moved by the rule the app runs every frame (src/app/main.ts), from a level that
      // is neither, goes onto each in turn and is on the far one as they step out.
      const follower = new LevelFollower();
      let shown: Inside = 'arrivals';
      const views: Inside[] = [];
      for (const level of j.levels) {
        shown = follower.next(level, shown) ?? shown;
        views.push(shown);
      }
      expect(views.filter((v, k) => k === 0 || v !== views[k - 1]).join('>'), label(j)).toBe(runs.join('>'));
      expect(views.at(-1), label(j)).toBe(j.down ? 'departures' : 'off');
    }
  });

  it('balances the books with them in the building all the while', () => {
    const here = t.audit();
    const s = t.stats;
    expect(s.departing.created - s.departing.boarded - s.departing.missed - s.departing.cancelled - here.departingHere - here.departingRiding).toBe(0);
    expect(s.arriving.created - s.arriving.left - here.arrivingHere).toBe(0);
  });
});
