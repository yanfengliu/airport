// Bags whose owner is not aboard (work unit 8, M2). On a flight abroad no checked bag flies without
// its owner: when the doors close without someone who checked bags, their bags come off before it
// leaves. A bag not yet in the hold is pulled from the bag room or its cart; one in it is dug out by
// a crew called to the hold, everything loaded after it coming off first and going back after, once
// for every bag asked off by the time the crew is there; the aircraft waits for the hold to be shut
// again, and the departures board says why. The bags go by the bag room to the baggage service
// office of the claim hall their owner comes down to, who waits there for them, is called to the
// counter once they are in its pen, and goes home with them. On a flight within the US the bags fly.
// Bound: the rules (which flights a bag may fly on alone, what comes off a hold) on made-up scenes
// are test/behaviour-baggage.test.ts's; losing track of the time is test/behaviour-time.test.ts's;
// the office's layout, runners and reports are test/baggage-service.test.ts's.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { FlightBook, type Visit } from '../src/sim/airside/flights.ts';
import type { Rotation } from '../src/sim/schedule.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageRamp } from '../src/sim/terminal/baggage-ramp.ts';
import { STEP } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { balanced, counts, plain, site as bagRoom } from './helpers/bag-room.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const rotation: Rotation = { id: 0, airline: 'UA', type: 'B738', tail: 'N1', arrFlight: 'UA 1', depFlight: 'UA 2',
  from: 'LAX', to: 'NRT', arr: 0, dep: 2400, paxIn: 45, paxOut: 45, stand: 'G2', customs: false, internationalOut: true };
/** A flight at its stand since midnight, its passengers off, leaving at 2400, its make-up closing at 600; and another aircraft at its stand, whose passengers some change to it. */
function scene(): { visit: Visit; arrival: Visit } {
  const book = new FlightBook([rotation, { ...rotation, id: 1, arrFlight: 'UA 3', depFlight: 'UA 4', stand: 'G4', dep: 20000 }]);
  book.extendTo(0);
  const [visit, arrival] = [0, 1].map((id) => [...book.visits.values()].find((v) => v.rotation.id === id && v.sta === 0)!);
  for (const v of [visit, arrival]) {
    v.onBlockAt = 0;
    v.deplaned = v.rotation.paxIn;
  }
  return { visit, arrival };
}
/** A bag room that takes no chances, every bag 240 s through it from a desk; a tug 60 s from it to a stand and 30 s from one stand to another; no later flight to send a bag on. */
const site = bagRoom();
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('bags whose owner is not aboard, in the ledger', () => {
  /** A hold loaded from the make-up: 1 to 16 and 17 to 32 on carts out full at 240, at the stand at 300, then 33 to 37 out at its close at 600. */
  function loaded() {
    const c = counts(), { visit, arrival } = scene(), ramp = new BaggageRamp(c, plain, site);
    ramp.accept(visit, 37, 0, false);
    for (const t of [300, 600, 660, 800]) ramp.advance(t);
    return { c, ramp, visit, arrival };
  }

  it('digs out a bag in the hold once a crew is there: everything loaded after it off, the last first, then back, before the aircraft may go', () => {
    const { c, ramp, visit } = loaded();
    expect(ramp.inHold(visit.id)).toEqual(range(1, 37));
    expect(c).toMatchObject({ loaded: 37, pendingOutbound: 0, carts: 3 });
    // Asked at 1000 for the first two loaded, a crew at the hold 400 s after the call: the aircraft
    // is held meanwhile, for as long as it takes.
    const offload = ramp.offload(visit, [1, 2], 1000, 400)!;
    ramp.advance(1395);
    expect(offload.found).toEqual([]);
    expect(visit.baggageOffloadUntil).toBe(Infinity);
    // The crew there: off the hold from 1400, a cart a minute and four seconds, the last loaded first.
    ramp.advance(1400);
    expect(offload.found).toEqual([1, 2]);
    expect(offload.offAt).toBe(1400 + 3 * 64);
    expect(ramp.current(visit.id, 1399)).toBeUndefined();
    expect(ramp.current(visit.id, 1400)).toMatchObject({ direction: 'unload', caseIds: range(33, 37) });
    expect(ramp.current(visit.id, 1470)).toMatchObject({ direction: 'unload', caseIds: range(17, 32) });
    expect(ramp.current(visit.id, 1530)).toMatchObject({ direction: 'unload', caseIds: range(1, 16) });
    // Then back, the deepest first, as long as loading takes.
    expect(ramp.current(visit.id, 1600)).toMatchObject({ direction: 'load', caseIds: range(3, 16) });
    const back = 1592 + (12 + 14 * 4) + (12 + 16 * 4) + (12 + 5 * 4);
    expect(ramp.current(visit.id, back - 1)).toMatchObject({ direction: 'load', caseIds: range(33, 37) });
    expect(visit.baggageOffloadUntil).toBe(back);
    // Counted off at once, and never loaded twice.
    expect(c).toMatchObject({ loaded: 35, offloaded: 2 });
    expect(balanced(c)).toBe(true);
    ramp.advance(back + 10);
    expect(c).toMatchObject({ loaded: 35, offloaded: 2, pendingOutbound: 0 });
    expect(ramp.manifest(visit.id)).toBe(35);
    expect(ramp.inHold(visit.id)).toEqual(range(3, 37));
    expect(ramp.current(visit.id, back + 10)).toBeUndefined();
  });

  it('pulls a bag not yet in the hold from the bag room, the make-up\'s cart or a load not yet begun, holding nothing up', () => {
    const c = counts(), { visit, arrival } = scene(), ramp = new BaggageRamp(c, plain, site);
    // Three bags checked at 0: in the bag room until 240, then on the make-up's cart until it closes at 600.
    const [a, b, d] = ramp.accept(visit, 3, 0, false);
    ramp.advance(100);
    const one = ramp.offload(visit, [a], 100, 400)!;
    expect(one).toMatchObject({ found: [a], offAt: 100 });
    expect(visit.baggageOffloadUntil).toBe(-Infinity);
    expect(c).toMatchObject({ pendingOutbound: 2, offloaded: 1 });
    expect(visit.baggagePending).toBe(2);
    ramp.advance(300);
    expect(ramp.inBagRoom(visit.id)).toEqual({ sorting: 0, cart: 2, late: 0 });
    expect(ramp.offload(visit, [b], 300, 400)).toMatchObject({ found: [b], offAt: 300 });
    expect(visit.baggagePending).toBe(1);
    // The third goes in alone: out at the close at 600, at the stand at 660.
    for (const t of [600, 660, 700]) ramp.advance(t);
    expect(ramp.inHold(visit.id)).toEqual([d]);
    // A load not yet begun, brought straight across from another aircraft, gives up its bag too:
    // off that aircraft at 1076, at the stand at 1106, in from 1124.
    const across = ramp.transfer(arrival, visit, 1000, 3, false);
    ramp.advance(1106);
    expect(ramp.current(visit.id, 1130)).toMatchObject({ direction: 'load', caseIds: across });
    ramp.offload(visit, [across[1]], 1110, 400);
    expect(ramp.current(visit.id, 1130)).toMatchObject({ direction: 'load', caseIds: [across[0], across[2]], endsAt: 1124 + 12 + 8 });
    ramp.advance(1200);
    expect(ramp.inHold(visit.id)).toEqual([d, across[0], across[2]]);
    // A load all of whose bags are pulled is not loaded at all.
    const last = ramp.transfer(arrival, visit, 1300, 1, false);
    ramp.advance(1406);
    expect(ramp.current(visit.id, 1430)).toMatchObject({ direction: 'load', caseIds: last });
    ramp.offload(visit, last, 1410, 400);
    expect(ramp.current(visit.id, 1430)).toBeUndefined();
    ramp.advance(1500);
    expect(ramp.inHold(visit.id)).toEqual([d, across[0], across[2]]);
    expect(c).toMatchObject({ loaded: 3, offloaded: 4, pendingOutbound: 0, tailToTail: 4 });
    expect(balanced(c)).toBe(true);
  });

  it('lets a bag going in finish going in, holding the aircraft meanwhile, then digs it out from the top', () => {
    const { c, ramp, visit, arrival } = loaded();
    // Four straight across from another aircraft: at the stand at 1106, going in from 1124.
    const across = ramp.transfer(arrival, visit, 1000, 4, false);
    ramp.advance(1106);
    const job = ramp.current(visit.id, 1130)!;
    expect(job).toMatchObject({ direction: 'load', startsAt: 1124, caseIds: across });
    const offload = ramp.offload(visit, [across[1]], 1130, 300)!;
    expect(offload.found).toEqual([]);
    expect(Number.isNaN(offload.offAt)).toBe(true);
    expect(visit.baggageOffloadUntil).toBe(Infinity);
    ramp.advance(job.endsAt);
    expect(offload.found).toEqual([]);
    // In the hold on top: only its own load comes off, once a crew is there 300 s after the call.
    ramp.advance(1430);
    expect(offload).toMatchObject({ found: [across[1]], offAt: 1430 + 64 });
    expect(ramp.current(visit.id, 1440)).toMatchObject({ direction: 'unload', caseIds: across });
    expect(ramp.current(visit.id, 1500)).toMatchObject({ direction: 'load', caseIds: [across[0], across[2], across[3]] });
    expect(visit.baggageOffloadUntil).toBe(1494 + 12 + 3 * 4);
    expect(balanced(c)).toBe(true);
  });

  it('digs once for every bag asked off by the time the crew is at the hold, and again, after it, for a call that comes later', () => {
    const { c, ramp, visit } = loaded();
    // Two parties not aboard, called off together: the crew comes at the first call's time, for both.
    const one = ramp.offload(visit, [2], 1000, 400)!;
    const two = ramp.offload(visit, [10], 1000, 600)!;
    ramp.advance(1400);
    expect(one).toMatchObject({ found: [2], offAt: 1400 + 3 * 64 });
    expect(two).toMatchObject({ found: [10], offAt: 1400 + 3 * 64 });
    // Back in, the deepest first: what is left of the first load, the second, and the third.
    const first = 1592 + (12 + 14 * 4) + (12 + 16 * 4) + (12 + 5 * 4);
    expect(visit.baggageOffloadUntil).toBe(first);
    // A third called while the first dig is under way: dug out after it, from the top.
    const three = ramp.offload(visit, [35], 1500, 100)!;
    expect(visit.baggageOffloadUntil).toBe(Infinity);
    ramp.advance(1600);
    expect(three).toMatchObject({ found: [35], offAt: first + 64 });
    expect(ramp.current(visit.id, first - 1)).toMatchObject({ direction: 'load', caseIds: range(33, 37) });
    expect(ramp.current(visit.id, first)).toMatchObject({ direction: 'unload', caseIds: range(33, 37) });
    expect(visit.baggageOffloadUntil).toBe(first + 64 + 12 + 4 * 4);
    ramp.advance(first + 200);
    expect(ramp.inHold(visit.id)).toEqual([1, ...range(3, 9), ...range(11, 34), 36, 37]);
    expect(c).toMatchObject({ loaded: 34, offloaded: 3 });
    expect(balanced(c)).toBe(true);
  });

  it('has the crew wait for a cart still to go in, and then dig from the top, that cart first', () => {
    const { c, ramp, visit, arrival } = loaded();
    // A bag in the second load asked off at 1000, the crew there at 1300; and a late cart straight
    // across from another aircraft, off it at 1326 and at the stand at 1356.
    const offload = ramp.offload(visit, [20], 1000, 300)!;
    const late = ramp.transfer(arrival, visit, 1250, 2, false);
    ramp.advance(1300);
    expect(offload.found).toEqual([]);
    expect(visit.baggageOffloadUntil).toBe(Infinity);
    ramp.advance(1356);
    const going = ramp.current(visit.id, 1380)!;
    expect(going).toMatchObject({ direction: 'load', caseIds: late });
    ramp.advance(going.endsAt);
    expect(offload).toMatchObject({ found: [20], offAt: going.endsAt + 3 * 64 });
    expect(ramp.current(visit.id, going.endsAt)).toMatchObject({ direction: 'unload', caseIds: late });
    // A cart come while the crew digs goes in after the loads going back, a load of its own.
    const dug = going.endsAt + 3 * 64 + (12 + 15 * 4) + (12 + 5 * 4) + (12 + 2 * 4);
    expect(visit.baggageOffloadUntil).toBe(dug);
    const more = ramp.transfer(arrival, visit, 1500, 1, false);
    ramp.advance(1626);
    expect(ramp.current(visit.id, dug)).toMatchObject({ direction: 'load', startsAt: dug, caseIds: more });
    ramp.advance(dug + 100);
    expect(ramp.inHold(visit.id)).toEqual([...range(1, 19), ...range(21, 37), ...late, ...more]);
    expect(c).toMatchObject({ loaded: 39, offloaded: 1, pendingOutbound: 0 });
    expect(balanced(c)).toBe(true);
  });

  it('asks nothing of a hold without the bags, and lets go of what it was asked when the flight will not go', () => {
    const { c, ramp, visit, arrival } = loaded();
    expect(ramp.offload(visit, [99], 1000, 400)).toBeUndefined();
    expect(visit.baggageOffloadUntil).toBeUndefined();
    // A bag in the hold asked for while more is still to go in waits for that; the flight called off, nothing is dug.
    ramp.transfer(arrival, visit, 1000, 1, false);
    const offload = ramp.offload(visit, [5], 1000, 400)!;
    expect(visit.baggageOffloadUntil).toBe(Infinity);
    visit.outboundCancelled = true;
    ramp.advance(1100);
    expect(offload).toMatchObject({ found: [], offAt: 1100 });
    expect(visit.baggageOffloadUntil).toBeUndefined();
    expect(c).toMatchObject({ returned: 38, loaded: 0, offloaded: 0 });
    expect(balanced(c)).toBe(true);
  });

  it('stops digging a flight called off, its bags all going back to their owners', () => {
    const { c, ramp, visit } = loaded();
    const offload = ramp.offload(visit, [5], 1000, 300)!;
    ramp.advance(1300);
    expect(ramp.current(visit.id, 1320)).toMatchObject({ direction: 'unload', caseIds: range(33, 37) });
    visit.outboundCancelled = true;
    ramp.advance(1310);
    expect(ramp.current(visit.id, 1320)).toBeUndefined();
    expect(offload.found).toEqual([5]);
    expect(c).toMatchObject({ returned: 36, loaded: 0, offloaded: 1 });
    expect(balanced(c)).toBe(true);
  });
});

describe('passengers who lose track of the time, abroad and at home', () => {
  // Seed 7 from 09:00: a party on a flight abroad and one on a flight within the US, each with bags
  // checked, airside an hour or less before their flights, stop where they are and stay put.
  const scene = once(() => {
    const layout = loadLayoutFromDisk();
    const sim = new Sim(layout, { seed: 7, startTime: 9 * 3600, people: true });
    const t = sim.terminals!;
    const p = t.people;
    const book = sim.airside.book;
    sim.run(60);
    const pick = (abroad: boolean): number => {
      for (let id = 0; id < p.high; id += 1) {
        if (!p.alive[id] || p.floor[id] !== FLOOR.airside || !t.checkedBags(id).length) continue;
        const v = book.visits.get(p.visit[id]);
        if (!v || v.rotation.internationalOut !== abroad || v.boardingOpen || v.etd - sim.time < 2400 || v.etd - sim.time > 4200) continue;
        return id;
      }
      throw new Error(`nobody to lose track of the time on a flight ${abroad ? 'abroad' : 'at home'}`);
    };
    const away = pick(true), home = pick(false);
    const awayFlight = book.visits.get(p.visit[away])!, homeFlight = book.visits.get(p.visit[home])!;
    const awaySerial = p.serial[away], homeSerial = p.serial[home];
    const awayBags = [...t.checkedBags(away)], homeBags = [...t.checkedBags(home)];
    for (const id of [away, home]) p.setScript(id, [STEP.wait, 1e8]);
    const statuses = new Set<string>();
    const faults: string[] = [];
    let inHoldAtPushback: readonly number[] | null = null, homeHoldAtPushback: readonly number[] | null = null;
    let collector: ReturnType<typeof t.collectingOf> = null;
    let waited = false, placedAt = -1, handed = -1, leftAt = -1, luggage = 0, cases: readonly number[] = [];
    let etdAtPushback = NaN, noteAtPushback = '';
    const heldBefore = t.stats.bags.handedBack;
    while (sim.time < 9 * 3600 + 4 * 3600 && leftAt < 0) {
      // Up to the push back a step at a time, to see what the hold has as it goes.
      const close = !Number.isFinite(awayFlight.offBlockAt) || !Number.isFinite(homeFlight.offBlockAt);
      const before = [t.bagsInHold(awayFlight.id), t.bagsInHold(homeFlight.id)];
      sim.run(close ? CONFIG.dt : 5);
      if (inHoldAtPushback === null && Number.isFinite(awayFlight.offBlockAt)) {
        inHoldAtPushback = before[0];
        etdAtPushback = awayFlight.etd;
        noteAtPushback = awayFlight.delayNote;
      }
      if (homeHoldAtPushback === null && Number.isFinite(homeFlight.offBlockAt)) homeHoldAtPushback = before[1];
      const row = book.departuresBoard(sim.time, 400).find((r) => r.visit === awayFlight.id);
      if (row) statuses.add(row.status);
      if (p.serial[away] === awaySerial && p.alive[away]) {
        const c = t.collectingOf(away);
        if (c) {
          collector = c;
          if (c.waiting) waited = true;
          if (c.placed && placedAt < 0) placedAt = sim.time;
          if (c.waiting && c.placed) faults.push('waiting with the bags in the pen');
        } else if (collector && handed < 0) {
          handed = sim.time;
          luggage = p.luggage[away];
          cases = [...p.departureCases.get(away) ?? []];
        }
      } else if (collector) leftAt = sim.time;
      if (p.alive[home] && p.serial[home] === homeSerial && t.collectingOf(home)) faults.push('sent to collect bags that flew');
    }
    return { t, sim, awayFlight, homeFlight, awayBags, homeBags, statuses, faults, inHoldAtPushback, homeHoldAtPushback, etdAtPushback, noteAtPushback, collector, waited, placedAt, handed, leftAt, luggage, cases, handedBack: t.stats.bags.handedBack - heldBefore };
  });

  it('takes the bags of the one who did not board the flight abroad off before it leaves, and holds it until the hold is shut', () => {
    const { awayFlight, awayBags, inHoldAtPushback, collector, faults } = scene();
    expect(faults).toEqual([]);
    expect(collector).not.toBeNull();
    // Every bag of theirs bound for the hold or in it came off; none was in it as it pushed back.
    expect([...collector!.ids].sort((a, b) => a - b)).toEqual([...awayBags].sort((a, b) => a - b));
    expect(inHoldAtPushback).not.toBeNull();
    expect(inHoldAtPushback!.filter((id) => awayBags.includes(id))).toEqual([]);
    expect(Number.isFinite(awayFlight.baggageOffloadUntil)).toBe(true);
    expect(awayFlight.offBlockAt).toBeGreaterThanOrEqual(awayFlight.baggageOffloadUntil!);
    expect(collector!.offAt).toBeGreaterThanOrEqual(awayFlight.doorsClosedAt + CONFIG.baggageService.offload.respond[0]);
  });

  it('says on the departures board why the flight abroad waits, and puts back its time', () => {
    const { awayFlight, statuses, etdAtPushback, noteAtPushback } = scene();
    expect(statuses.has('Offloading bags')).toBe(true);
    expect(statuses.has('Departed')).toBe(true);
    expect(noteAtPushback).toBe('Offloading bags');
    expect(etdAtPushback).toBe(awayFlight.baggageOffloadUntil);
  });

  it('flies the bags of the one who did not board the flight within the US, and sends them home without', () => {
    const { homeFlight, homeBags, homeHoldAtPushback, faults } = scene();
    expect(faults).toEqual([]);
    expect(homeHoldAtPushback).not.toBeNull();
    expect(homeBags.filter((id) => homeHoldAtPushback!.includes(id))).toEqual(homeBags);
    expect(homeFlight.baggageOffloadUntil ?? -Infinity).toBe(-Infinity);
  });

  it('has the one who missed the flight abroad wait at the office for their bags, be handed them at its counter, and go home with them', () => {
    const { collector, waited, placedAt, handed, leftAt, luggage, cases, handedBack, t } = scene();
    expect(waited).toBe(true);
    expect(placedAt).toBeGreaterThanOrEqual(collector!.offAt + CONFIG.baggageService.offload.toOffice[0]);
    // Called to the counter as the bags come into the pen, and handed them as long as that takes.
    const [least, most] = CONFIG.baggageService.offload.handBack;
    expect(handed - placedAt).toBeGreaterThanOrEqual(least);
    expect(handed - placedAt).toBeLessThanOrEqual(most + 30);
    expect(leftAt).toBeGreaterThan(handed);
    expect(handedBack).toBe(collector!.ids.length);
    // Their own cases, as they checked them, pulled out behind them.
    expect(luggage).toBe(Math.min(4, collector!.ids.length));
    expect(cases).toEqual(collector!.ids);
    const b = t.stats.bags;
    expect(b.offloaded).toBe(b.handedBack + t.offloadedBagsOut());
  });
});

describe('parties come since the start who lose track of the time: one changing planes, one with bags checked at a desk', () => {
  // Seed 7 from 10:00: the first party to change planes here for a flight abroad with bags sent
  // through to it, and the first come in since the start with bags checked at a desk for one, each
  // airside half an hour to 70 minutes before its flight leaves, stops where it is and stays put.
  const scene = once(() => {
    const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 10 * 3600, people: true });
    const t = sim.terminals!;
    const p = t.people;
    const book = sim.airside.book;
    sim.run(60);
    let since = 0;
    for (let id = 0; id < p.high; id += 1) if (p.alive[id]) since = Math.max(since, p.serial[id]);
    const found: Record<'through' | 'desk', number> = { through: -1, desk: -1 };
    while ((found.through < 0 || found.desk < 0) && sim.time < 14 * 3600) {
      sim.run(60);
      for (let id = 0; id < p.high; id += 1) {
        if (!p.alive[id] || p.floor[id] !== FLOOR.airside || !t.checkedBags(id).length || id === found.through || id === found.desk) continue;
        const v = book.visits.get(p.visit[id]);
        if (!v?.rotation.internationalOut || v.boardingOpen || v.etd - sim.time < 1800 || v.etd - sim.time > 4200) continue;
        const kind = t.changingPlanes(id) ? 'through' : p.serial[id] > since ? 'desk' : null;
        if (!kind || found[kind] >= 0) continue;
        found[kind] = id;
        p.setScript(id, [STEP.wait, 1e8]);
      }
    }
    if (found.through < 0 || found.desk < 0) throw new Error(`nobody ${found.through < 0 ? 'changing planes' : 'come with bags checked at a desk'} for a flight abroad`);
    const follow = (party: number) => ({ party, serial: p.serial[party], flight: book.visits.get(p.visit[party])!, bags: [...t.checkedBags(party)],
      inHoldAtPushback: null as readonly number[] | null, collector: null as ReturnType<typeof t.collectingOf>, handed: -1, cases: [] as readonly number[] });
    const parties = [follow(found.through), follow(found.desk)];
    while (sim.time < 16 * 3600 && parties.some((f) => f.handed < 0 && p.alive[f.party] && p.serial[f.party] === f.serial)) {
      const before = parties.map((f) => t.bagsInHold(f.flight.id));
      const close = parties.some((f) => !Number.isFinite(f.flight.offBlockAt));
      sim.run(close ? CONFIG.dt : 5);
      parties.forEach((f, i) => {
        if (f.inHoldAtPushback === null && Number.isFinite(f.flight.offBlockAt)) f.inHoldAtPushback = before[i];
        if (f.handed >= 0) return;
        const here = p.alive[f.party] && p.serial[f.party] === f.serial;
        const c = here ? t.collectingOf(f.party) : null;
        if (c) f.collector = c;
        // Handed their bags, a party may be out at the curb beside the office and gone in the same
        // step, as at Terminal 3's: what they carry is then what they were handed.
        const back = t.handedBackTo(f.serial);
        if (back && f.collector) {
          f.handed = back.at;
          f.cases = here ? [...p.departureCases.get(f.party) ?? []] : back.ids;
        }
      });
    }
    return { t, parties };
  });

  it('takes the bags of each off before its flight leaves, sent through or checked at a desk, and hands them back at the office', () => {
    const { t, parties } = scene();
    for (const { flight, bags, inHoldAtPushback, collector, handed, cases } of parties) {
      expect(collector).not.toBeNull();
      expect([...collector!.ids].sort((a, b) => a - b)).toEqual([...bags].sort((a, b) => a - b));
      expect(inHoldAtPushback).not.toBeNull();
      expect(inHoldAtPushback!.filter((id) => bags.includes(id))).toEqual([]);
      expect(flight.offBlockAt).toBeGreaterThanOrEqual(flight.baggageOffloadUntil ?? -Infinity);
      expect(handed).toBeGreaterThan(collector!.offAt);
      expect(cases).toEqual(collector!.ids);
    }
    const b = t.stats.bags;
    expect(b.offloaded).toBe(b.handedBack + t.offloadedBagsOut());
  });
});
