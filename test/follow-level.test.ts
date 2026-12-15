// Following someone or something, the view goes onto each level they go onto, and keeps the last once
// they are gone: the rule in src/app/follow-level.ts, called every frame by src/app/main.ts with the
// level levelOfEntity (src/sim/planned-path.ts) gives, and driven through real controls by
// tools/visual/controls.mjs. Until 9 December the level was set only on jumping to them by a link, so
// a traveller followed in from the curb, or a bag down into the baggage halls, was followed on a level
// that did not show them.

import { describe, expect, it } from 'vitest';
import { LevelFollower } from '../src/app/follow-level.ts';
import { CONFIG } from '../src/sim/config.ts';
import { floorHintForEntity, levelOfEntity, type FloorLevelHint, type SimEntityRef } from '../src/sim/planned-path.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics, logisticsBagFloor } from '../src/sim/terminal/baggage-logistics.ts';
import { CURB_FLOW, ROLE } from '../src/sim/terminal/people.ts';
import { INSIDE, type Inside } from '../src/ui/hud.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const LEVELS: readonly Inside[] = INSIDE.map((option) => option.id);

/** The levels the view shows, frame by frame, following something on each of `levels` in turn; null for nothing followed. */
function shownWhile(levels: readonly (Inside | null)[], from: Inside, picked: ReadonlyMap<number, Inside> = new Map()): Inside[] {
  const follower = new LevelFollower();
  let shown = from;
  return levels.map((level, frame) => {
    const next = follower.next(level, shown);
    if (next !== null) shown = next;
    // The viewer picks a level of their own after this frame.
    shown = picked.get(frame) ?? shown;
    return shown;
  });
}

describe('following onto another level', () => {
  it('shows their level when following starts, from every level, and leaves it alone when it is shown already', () => {
    for (const from of LEVELS) for (const level of LEVELS) expect(shownWhile([level], from)).toEqual([level]);
  });

  it('goes with them from every level onto every other, and stays there while they do', () => {
    for (const a of LEVELS) {
      for (const b of LEVELS) {
        expect(shownWhile([a, a, b, b, b, a], 'off')).toEqual([a, a, b, b, b, a]);
      }
    }
  });

  it('keeps a level the viewer picks while following until they next change level', () => {
    const picked = new Map<number, Inside>([[1, 'baggage']]);
    expect(shownWhile(['off', 'off', 'off', 'departures', 'departures'], 'off', picked)).toEqual(['off', 'baggage', 'baggage', 'departures', 'departures']);
  });

  it('changes nothing while nothing is followed, and starts again from what they are on when following resumes', () => {
    expect(shownWhile([null, null, 'arrivals', null, 'arrivals'], 'departures', new Map([[2, 'departures']]))).toEqual(['departures', 'departures', 'departures', 'departures', 'arrivals']);
  });

  it('takes the level of whatever it is moved on to follow, after a reset', () => {
    const follower = new LevelFollower();
    expect(follower.next('departures', 'off')).toBe('departures');
    // The viewer looks at the baggage halls, then follows someone else on the departures level.
    follower.reset();
    expect(follower.next('departures', 'baggage')).toBe('departures');
  });
});

describe('the level of what is followed, over its way through the airport', () => {
  // Ten minutes of a morning, following travellers in from the departures curbs, travellers out to
  // the arrivals curbs and the garages, travellers in from their cars across a garage's deck and down
  // its elevator, and bags from the check-in belts into the baggage halls. Started as the app starts
  // the airport, so that there are travellers out of doors going each way.
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 8.5 * 3600, roads: true, people: true });
  sim.warmUp(CONFIG.warmUp.seconds, CONFIG.warmUp.roads);
  const t = sim.terminals!;
  const p = t.people;

  interface Journey { kind: 'in' | 'out' | 'bag' | 'garage'; ref: SimEntityRef; levels: (FloorLevelHint | null)[]; there: boolean[]; outdoors: boolean[] }
  const journeys: Journey[] = [];
  /** The travellers walking out to a garage's deck, not to an arrivals curb. */
  const toGarage = new Set<SimEntityRef>();
  const taken = { in: 0, out: 0 };
  for (let i = 0; i < p.high && (taken.in < 8 || taken.out < 8); i += 1) {
    if (!p.alive[i] || p.role[i] !== ROLE.passenger || p.curb[i] === 0) continue;
    const end = p.curbTarget(i);
    if (!end || Math.hypot(end.x - p.x[i], end.y - p.y[i]) < 3) continue;
    const kind = p.curb[i] === 1 ? 'in' : 'out';
    if (taken[kind] >= 8) continue;
    taken[kind] += 1;
    journeys.push({ kind, ref: { kind: 'person', serial: p.serial[i] }, levels: [], there: [], outdoors: [] });
    if (kind === 'out' && t.garageWalks.isWalking(i)) toGarage.add(journeys.at(-1)!.ref);
  }
  /** Travellers walking from their cars across a garage's deck to its elevator, as many as there are, up to six. */
  const fromDecks = new Set<number>();
  const takeFromDecks = (): void => {
    for (let i = 0; i < p.high && fromDecks.size < 6; i += 1) {
      if (!p.alive[i] || p.role[i] !== ROLE.passenger || p.curb[i] !== CURB_FLOW.entering || !t.garageWalks.isWalking(i) || fromDecks.has(p.serial[i])) continue;
      const end = p.curbTarget(i);
      if (!end || Math.hypot(end.x - p.x[i], end.y - p.y[i]) < 3) continue;
      fromDecks.add(p.serial[i]);
      journeys.push({ kind: 'garage', ref: { kind: 'person', serial: p.serial[i] }, levels: [], there: [], outdoors: [] });
    }
  };
  takeFromDecks();
  const bags = new Set<number>();
  const stepsTaken = 1200;
  for (let step = 0; step < stepsTaken; step += 1) {
    sim.step();
    // More from the garages' decks as they step out of their cars, in the first two minutes.
    if (step < 240) takeFromDecks();
    // Bags as they are put on the belt, in the first two minutes.
    if (step < 240 && bags.size < 8) {
      for (const drop of t.recentCheckinCases()) {
        if (bags.size >= 8 || bags.has(drop.id) || sim.time - drop.at > 1) continue;
        bags.add(drop.id);
        journeys.push({ kind: 'bag', ref: { kind: 'bag', id: drop.id }, levels: [], there: [], outdoors: [] });
      }
    }
    for (const j of journeys) {
      j.levels.push(levelOfEntity(sim, j.ref));
      if (j.ref.kind === 'person') {
        const idx = t.personBySerial(j.ref.serial);
        j.there.push(idx >= 0);
        j.outdoors.push(idx >= 0 && p.curb[idx] !== 0);
      } else {
        j.there.push(j.ref.kind === 'bag' ? t.bagWorldHint(j.ref.id, sim.time) !== null : true);
        j.outdoors.push(false);
      }
    }
  }
  /** The levels in turn, each once for as long as it lasts. */
  const runs = (levels: readonly (FloorLevelHint | null)[]): (FloorLevelHint | null)[] => levels.filter((l, i) => i === 0 || l !== levels[i - 1]);

  it('has travellers going each way and bags going down to follow', () => {
    expect(journeys.filter((j) => j.kind === 'in').length).toBe(8);
    expect(journeys.filter((j) => j.kind === 'out').length).toBe(8);
    expect(journeys.filter((j) => j.kind === 'bag').length).toBe(8);
    expect(journeys.filter((j) => j.kind === 'garage').length).toBe(6);
  });

  it('is the level of the curb out of doors and of the floor inside, and nothing once they are gone', () => {
    for (const j of journeys) {
      // At an arrivals curb, under the departures roadway, the Arrivals view, which leaves the
      // roadway out over it (src/shared/over-arrivals-curbs.ts); at a departures curb or on a
      // garage's deck, the roofs.
      const outdoors = j.kind === 'out' && !toGarage.has(j.ref) ? 'arrivals' : 'off';
      for (let i = 0; i < j.levels.length; i += 1) {
        if (!j.there[i]) expect(j.levels[i], `${JSON.stringify(j.ref)} gone at step ${i}`).toBeNull();
        else expect(j.levels[i], `${JSON.stringify(j.ref)} there at step ${i}`).not.toBeNull();
        if (j.outdoors[i]) expect(j.levels[i], `${JSON.stringify(j.ref)} out of doors at step ${i}`).toBe(outdoors);
      }
    }
  });

  it('goes from the curb onto the departures level with a traveller walking in', () => {
    const walkedIn = journeys.filter((j) => j.kind === 'in' && runs(j.levels).join() === 'off,departures');
    expect(walkedIn.length, journeys.filter((j) => j.kind === 'in').map((j) => runs(j.levels).join('>')).join(' | ')).toBeGreaterThanOrEqual(4);
  });

  it('goes from a garage deck onto the departures level with a traveller walking in from their car, through its elevator', () => {
    const fromDeck = journeys.filter((j) => j.kind === 'garage');
    // From the deck straight onto the level they come out on, never nothing between: until
    // 9 December they were gone at the elevator, someone new made in the hall, and the view stayed out.
    for (const j of fromDeck) expect(runs(j.levels).slice(0, 2).join(), runs(j.levels).join('>')).toBe('off,departures');
    const inside = fromDeck.filter((j) => runs(j.levels).join() === 'off,departures');
    expect(inside.length, fromDeck.map((j) => runs(j.levels).join('>')).join(' | ')).toBeGreaterThanOrEqual(4);
    // The view following them from the roofs is on the departures level with them.
    for (const j of inside) {
      const follower = new LevelFollower();
      let shown: Inside = 'off';
      for (const level of j.levels) shown = follower.next(level, shown) ?? shown;
      expect(shown, JSON.stringify(j.ref)).toBe('departures');
    }
  });

  it('stays on the arrivals level with a traveller walking out to an arrivals curb until they are gone, on the roofs with one out to a garage, and is nothing after', () => {
    const out = journeys.filter((x) => x.kind === 'out');
    for (const j of out) {
      const level = toGarage.has(j.ref) ? 'off' : 'arrivals';
      expect([level, `${level},`].includes(runs(j.levels).join()), runs(j.levels).join('>')).toBe(true);
    }
    expect(out.filter((j) => !toGarage.has(j.ref)).length, 'travellers walking out to an arrivals curb').toBeGreaterThanOrEqual(4);
    const gone = out.filter((j) => runs(j.levels).at(-1) === null);
    expect(gone.filter((j) => !toGarage.has(j.ref)).length, 'travellers who left an arrivals curb by car within the ten minutes').toBeGreaterThanOrEqual(3);
    // What a jump to them takes, by contrast, is a guess for someone it cannot find.
    for (const j of gone) expect(floorHintForEntity(sim, j.ref)).toBe('departures');
  });

  it('goes from the check-in hall down into the baggage halls with a bag, and not back', () => {
    for (const j of journeys.filter((x) => x.kind === 'bag')) {
      const seen = runs(j.levels).filter((l) => l !== null);
      expect(seen[0], seen.join('>')).toBe('departures');
      expect(seen.lastIndexOf('departures'), seen.join('>')).toBe(0);
    }
    const down = journeys.filter((j) => j.kind === 'bag' && j.levels.includes('baggage'));
    expect(down.length, journeys.filter((j) => j.kind === 'bag').map((j) => runs(j.levels).join('>')).join(' | ')).toBeGreaterThanOrEqual(4);
  });

  it('keeps queued cases on the same floor as their belt through the chute and claim hood, even after reusing an id', () => {
    // At 09:00:13.5 case 4214 on a collector at 7.75 m vanished for one step
    // when the belt filled. Force this at each boundary with just five cases.
    const network = t.baggageLogistics.network;
    const log = new BaggageLogistics(network, new Rng(7), () => undefined, () => '', 0);
    const ids = [1, 2, 3, 4, 5];
    const drop = (id: number, at: number) => {
      log.onSortScheduled(id, 1, at, at + 500, at, at + 600, { onScreen: false, searched: false, keyed: false }, 'desk');
      log.onCheckinDrop(id, 1, network.checkins[0].placeId, 0, at);
    };
    const hiddenAt = (id: number, floor: FloorLevelHint) => {
      const bag = log.bag(id)!;
      expect(bag.zone, bag.stage).toBe('hidden');
      expect(logisticsBagFloor(bag), bag.stage).toBe(floor);
      expect(log.plannedPathForBag(id)?.floorHint, bag.stage).toBe(floor);
    };
    for (const id of ids) drop(id, 0);
    hiddenAt(5, 'departures');
    const stages = new Set<string>();
    for (let now = CONFIG.baggageLogistics.deskBeltSeconds; now < 120; now += CONFIG.dt) {
      log.step(now);
      const lead = log.bag(1)!;
      const cross = lead.stage + '/' + lead.zone;
      if (stages.has(cross)) continue;
      stages.add(cross);
      expect(log.bag(5)?.stage).toBe(lead.stage);
      hiddenAt(5, lead.zone === 'departures' ? 'departures' : 'baggage');
      if (lead.stage === 'trunkBelt') break;
    }
    expect([...stages]).toEqual(['checkinCollector/departures', 'dropChute/departures', 'dropChute/baggage', 'trunkBelt/baggage']);
    log.onLoadBatch(1, ids, 150, 160);
    log.step(150);
    hiddenAt(5, 'off');

    const feed = 200;
    for (const id of ids) log.onInboundClaimBag(id + 100, 2, 0, 101, feed);
    log.step(feed - 3);
    expect(log.bag(101)?.zone).toBe('baggage');
    hiddenAt(105, 'baggage');
    log.step(feed - 0.5);
    expect(log.bag(101)?.zone).toBe('arrivals');
    hiddenAt(105, 'arrivals');
    log.step(feed - 0.05);
    hiddenAt(101, 'arrivals'); // The feeder itself hides cases just before handoff.
    hiddenAt(105, 'arrivals');
    for (const id of ids) log.onClaimFed(id + 100, feed);
    log.step(feed);
    log.step(feed + 2);
    expect(log.bag(105)).toBeUndefined();
    drop(105, feed + 3);
    hiddenAt(105, 'departures');
  });

  it('never goes back to a level it left within ten seconds', () => {
    for (const j of journeys) {
      const left = new Map<FloorLevelHint | null, number>();
      for (let i = 1; i < j.levels.length; i += 1) {
        if (j.levels[i] === j.levels[i - 1]) continue;
        left.set(j.levels[i - 1], i);
        const when = left.get(j.levels[i]);
        if (when !== undefined) expect((i - when) * 0.5, `${JSON.stringify(j.ref)}: ${runs(j.levels).join('>')}`).toBeGreaterThanOrEqual(10);
      }
    }
  });

  it('shows the view each level they come onto as they do, and keeps the last once they are gone', () => {
    for (const j of journeys) {
      const follower = new LevelFollower();
      let shown: Inside = 'arrivals';
      let last: Inside | null = null;
      for (const level of j.levels) {
        const next = follower.next(level, shown);
        if (next !== null) shown = next;
        if (level !== null) last = level;
        if (last !== null) expect(shown).toBe(last);
      }
    }
  });
});
