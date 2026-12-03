// People in the terminals over a busy morning: nobody goes missing from the books, security keeps
// up, bags get where they are going, staff are at work, a closed checkpoint's travellers go round,
// a shift hands over, the trains carry people, and the same seed gives the same morning.
// Bound: one morning, 07:00 to 08:30 on seed 4, serves most of this (it was three mornings and a
// second pair for determinism until 1 December, 6.5 hours of simulation more for the same checks).
// The whole day, on another seed, is `node tools/sim/people.ts --start 04:00 --hours 24` (some two
// minutes), which test/day.test.ts runs: it judges the rates over a day, and this the same rates
// on the morning peak together with what the day does not ask: that there were people, bags and
// connections to judge at all, staff of every kind, and shops selling.

import { describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { ROLE } from '../src/sim/terminal/people.ts';
import { percentile } from '../src/sim/behaviour/lines/waits.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();

/**
 * The morning these tests share, with Checkpoint C closed from the start or as it is: an hour and
 * a half from 07:00, and what the books said ten minutes in.
 */
const morningRun = (close: boolean) => {
  const sim = new Sim(layout, { seed: 4, startTime: 7 * 3600, people: true });
  const t = sim.terminals!;
  if (close) expect(t.setCheckpointClosed(t.plan.checkpoint.get('C')!.id, true)).toBeNull();
  sim.run(10 * 60);
  const early = { placed: t.stats.departing.placed, created: t.stats.departing.created };
  sim.run(80 * 60);
  return { sim, t, s: t.stats, here: t.audit(), early };
};
const morning = once(() => morningRun(false));
const closedMorning = once(() => morningRun(true));

describe('people in the terminals, over a morning', () => {
  it('accounts for everyone it creates', () => {
    const { s, here } = morning();
    expect(s.departing.created).toBeGreaterThan(5000);
    expect(s.arriving.created).toBeGreaterThan(1000);
    expect(s.departing.created - s.departing.boarded - s.departing.missed - s.departing.cancelled - here.departingHere - here.departingRiding).toBe(0);
    expect(s.arriving.created - s.arriving.left - here.arrivingHere).toBe(0);
  });

  it('boards almost everyone whose flight leaves', () => {
    const { s } = morning();
    expect(s.departing.boarded).toBeGreaterThan(3000);
    expect(s.departing.missed).toBeLessThan(0.02 * (s.departing.boarded + s.departing.missed));
  });

  it('places nobody part-way along after the start', () => {
    // At the start some are placed where they would be by now; after that, everyone comes in by a
    // door and goes through check-in and security, however close to departure they come.
    const { s, early } = morning();
    expect(early.placed).toBeGreaterThan(0);
    expect(s.departing.created - early.created).toBeGreaterThan(1000);
    expect(s.departing.placed).toBe(early.placed);
  });

  it('has passengers change planes airside, and almost all of them make their connection', () => {
    const { s } = morning();
    expect(s.connecting.created).toBeGreaterThan(50);
    expect(s.connecting.boarded).toBeGreaterThan(0);
    expect(s.connecting.boarded + s.connecting.missed).toBeLessThanOrEqual(s.connecting.created);
    expect(s.connecting.missed).toBeLessThan(0.02 * Math.max(50, s.connecting.boarded + s.connecting.missed));
  });

  it('keeps the wait at security under half an hour for 95 in 100', () => {
    const { t, s } = morning();
    expect(s.security.served).toBeGreaterThan(3000);
    // Those still in line when the morning ends count too, as if served now.
    expect(percentile(t.waitsWithLines('checkpoint'), 0.95)).toBeLessThan(30 * 60);
  });

  it('accounts for every bag, and mishandles fewer than one in a hundred', () => {
    const { t, s } = morning();
    const bags = s.bags;
    expect(bags.checked).toBeGreaterThan(2000);
    expect(bags.arrived).toBeGreaterThan(500);
    // Every checked bag has exactly one outcome, and every arriving one is collected, lost or still inside.
    expect(bags.pendingOutbound + bags.loaded + bags.leftBehind + bags.misrouted + bags.returned).toBe(bags.checked + bags.transferAccepted);
    expect(bags.collected + bags.lost + t.arrivingBagsInside()).toBe(bags.arrived);
    expect(bags.leftBehind + bags.misrouted + bags.lost).toBeLessThan(0.01 * (bags.checked + bags.transferAccepted + bags.arrived));
  });

  it('has staff of each kind at work, and shops taking money', () => {
    const { t, s } = morning();
    const roles = new Map<number, number>();
    for (let id = 0; id < t.people.high; id += 1) if (t.people.alive[id]) roles.set(t.people.role[id], (roles.get(t.people.role[id]) ?? 0) + 1);
    for (const role of [ROLE.security, ROLE.agent, ROLE.gate, ROLE.shop, ROLE.cleaner, ROLE.officer]) expect(roles.get(role) ?? 0).toBeGreaterThan(0);
    const takings = Object.values(s.takings).reduce((a, b) => a + b, 0);
    const concessions = t.concessionSummary();
    expect(takings).toBeGreaterThan(1000);
    expect(concessions.revenue).toBeCloseTo(takings, 2);
    expect(concessions.open).toBe(t.onPosts().filter((id) => t.people.role[id] === ROLE.shop).length);
    expect(concessions.unitsSold).toBeGreaterThan(100);
    expect(concessions.unitsDelivered).toBeGreaterThan(0);
  });
});

describe('a start after boarding has begun', () => {
  it('has the travellers of flights already boarding on board, not left to miss them', () => {
    // At 06:00 a first wave of flights leaves within minutes, their boarding begun before the start.
    const sim = new Sim(layout, { seed: 3, startTime: 6 * 3600, people: true });
    sim.run(1800);
    const s = sim.terminals!.stats.departing;
    expect(s.boarded).toBeGreaterThan(1000);
    expect(s.missed).toBeLessThan(0.02 * (s.boarded + s.missed));
  });
});

describe('a closed checkpoint', () => {
  // The same morning twice, with Checkpoint C open and with it closed from the start.
  const both = once(() => ({ open: morning().sim, closed: closedMorning().sim }));
  const queue = (sim: Sim, area: string) => sim.terminals!.queues.get(sim.terminals!.plan.checkpoint.get(area)!.id)!;

  it('empties its line and shuts its lanes', () => {
    const { open, closed } = both();
    expect(queue(closed, 'C').line.length).toBe(0);
    expect(queue(closed, 'C').openServers).toBe(0);
    expect(queue(closed, 'C').totalServed).toBeLessThan(queue(open, 'C').totalServed / 2);
  });

  it('sends its travellers through the next checkpoint, and loses nobody', () => {
    const { open, closed } = both();
    expect(queue(closed, 'D').totalServed).toBeGreaterThan(queue(open, 'D').totalServed);
    const s = closed.terminals!.stats.departing;
    const here = closed.terminals!.audit();
    expect(s.created - s.boarded - s.missed - s.cancelled - here.departingHere - here.departingRiding).toBe(0);
  });

  it('is refused when it would leave a concourse with no way through security', () => {
    const t = both().closed.terminals!;
    // C is already closed. With the D–E gallery, all the other areas can still reach D.
    for (const area of ['E', 'F', 'G', 'A', 'B']) expect(t.setCheckpointClosed(t.plan.checkpoint.get(area)!.id, true)).toBeNull();
    expect(t.setCheckpointClosed(t.plan.checkpoint.get('D')!.id, true)).toMatch(/No other way/);
  });
});

describe('staff through a change of shift', () => {
  // The 14:00 handover: everyone on the morning shift's posts goes home and others take them over.
  // Looked at half a minute either side. People are told apart by their serial numbers: someone
  // going home by a door next to their post is gone in a quarter of a minute, and their index in
  // the store may be someone new's by the time the second look is taken.
  const handover = once(() => {
    const sim = new Sim(layout, { seed: 4, startTime: 13 * 3600 + 40 * 60, people: true });
    const who = (ids: number[]): number[] => ids.map((id) => sim.terminals!.people.serial[id]);
    sim.run(20 * 60 - 30);
    const before = new Set(who(sim.terminals!.onPosts()));
    sim.run(60);
    return { before, after: who(sim.terminals!.onPosts()) };
  });

  it('hands every post to someone else at the shift change', () => {
    const { before, after } = handover();
    expect(before.size).toBeGreaterThan(50);
    expect(after.length).toBeGreaterThan(50);
    expect(after.filter((serial) => before.has(serial)).length).toBe(0);
  });
});

describe('people and the trains', () => {
  // With the roads on, AirTrain and BART run, and those who come and go by them ride them.
  const morning = once(() => {
    const sim = new Sim(layout, { seed: 5, startTime: 7 * 3600, roads: true, people: true });
    const loads = { airtrain: 0, bart: 0 };
    let riding = 0;
    for (let k = 0; k < 40; k += 1) {
      sim.run(60);
      for (const train of sim.transit!.trains) {
        const kind = sim.transit!.routes[train.route].kind;
        if (kind === 'airtrain' || kind === 'bart') loads[kind] = Math.max(loads[kind], train.load);
      }
      riding = Math.max(riding, sim.terminals!.audit().departingRiding);
    }
    return { t: sim.terminals!, loads, riding };
  });

  it('brings travellers in off the trains and takes others away on them', () => {
    const { t, loads, riding } = morning();
    expect(t.stats.byTrain.off).toBeGreaterThan(100);
    expect(t.stats.byTrain.on).toBeGreaterThan(50);
    expect(loads.airtrain).toBeGreaterThan(0);
    expect(loads.bart).toBeGreaterThan(0);
    // Between trains, some are still on their way.
    expect(riding).toBeGreaterThan(0);
  });

  it('still accounts for everyone, those on the trains included', () => {
    const { t } = morning();
    const s = t.stats;
    const here = t.audit();
    expect(s.departing.created - s.departing.boarded - s.departing.missed - s.departing.cancelled - here.departingHere - here.departingRiding).toBe(0);
    expect(s.arriving.created - s.arriving.left - here.arrivingHere).toBe(0);
  });
});

describe('determinism with people', () => {
  it('gives the same terminals after the same morning for the same seed', () => {
    expect(morningRun(false).sim.checksum()).toBe(morning().sim.checksum());
  });
});
