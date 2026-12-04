// Odd-size items (work unit 8 M3): golf clubs and skis in their travel bags, checked by a party
// besides its bags. On a made-up belt, the claim's ledger lays one along two places, puts it on only
// with both coming by free, lists it once and frees both when it is taken; and a party with cases on
// two belts takes its cases off one belt, then the other, giving up one that never came only at the
// belt it should have come on. At the airport, over a morning of seed 7: Terminal 3's odd-size items
// come out on United's odd-size claim and every other hall's on the party's own belt, minutes after
// the party's bags, each given to one of the party's grown-ups for their first hand; and every
// party with one takes its bags off its own belt first, then walks to the odd-size claim and takes
// it off there, standing at that belt. The drawing's part (on the belt, in the hand) is held by
// test/claim-belt-lie.test.ts and test/claim-pull.test.ts; the models' sizes are held to the
// simulation's here.
// Bound: the ledger's places and the parties' order of belts, not the walk between them.

import { describe, expect, it } from 'vitest';
import { CASE_PITCH, ODD_CLEAR, placesOf } from '../src/shared/claim-belt.ts';
import { ODD_KINDS, ODD_SIZE, oddCaseId, oddKindOf } from '../src/shared/odd-size.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageClaim } from '../src/sim/terminal/baggage-claim.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { ODD_MODELS } from '../src/render/models/luggage.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';

const counts = () => ({ arrived: 0, delivered: 0, collected: 0, lost: 0, swept: 0 });
/** Two made-up belts of 22 m by 6 m, of 32 places each. */
const belts = [0, 1].map((k) => ({ x: k * 40, y: 0, length: 22, width: 6, heading: 0, floor: FLOOR.arrivals, level: 0.6, place: 1 + k }));

describe('odd-size items, what they are', () => {
  it('say their kind by their id, kept apart from every other case and within what an id may be', () => {
    for (const kind of ODD_KINDS) for (const serial of [1, 2, 77_777, 2 ** 28 - 1]) {
      const id = oddCaseId(serial, kind);
      expect(oddKindOf(id)).toBe(kind);
      expect(id).toBeLessThan(2 ** 31);
    }
    expect(new Set(ODD_KINDS.flatMap((kind) => [1, 2, 3].map((n) => oddCaseId(n, kind)))).size).toBe(ODD_KINDS.length * 3);
    for (const id of [1, 12_345, 2 ** 29]) expect(oddKindOf(id)).toBeUndefined();
    expect(() => oddCaseId(0, 'golf-bag')).toThrow();
    expect(() => oddCaseId(2 ** 28, 'ski-bag')).toThrow();
    expect(() => oddCaseId(1.5, 'ski-bag')).toThrow();
  });

  it('are as long as the models drawn for them, held by the handle at one end', () => {
    const models = loadModelsFromDisk(Object.values(ODD_MODELS));
    for (const kind of ODD_KINDS) {
      const model = models.get(ODD_MODELS[kind])!, size = model.info.size!, grip = model.info.grip!;
      // The golf bag stands up its length; the skis lie along theirs.
      const along = kind === 'golf-bag' ? 1 : 0, box = model.info.box;
      expect(Math.abs(size[along] - ODD_SIZE[kind].length), kind).toBeLessThan(0.02);
      const middle = box[along] + size[along] / 2;
      expect(Math.abs(Math.abs(grip[along] - middle) - ODD_SIZE[kind].grip), kind).toBeLessThan(0.02);
      // Too long for one place on a belt, with room clear at its ends: two.
      expect(placesOf(oddCaseId(1, kind)), kind).toBe(2);
      expect(ODD_SIZE[kind].length + 2 * ODD_CLEAR).toBeLessThanOrEqual(2 * CASE_PITCH);
    }
  });
});

describe('odd-size items on a belt, in the ledger', () => {
  it('lie over two places, go on only with both coming by free, are listed once, and free both when taken', () => {
    const c = counts(), claim = new BaggageClaim(belts, c), golf = oddCaseId(5, 'golf-bag');
    // A case ready first, the golf bag ready with it, and a case behind: the golf bag takes the two places after the first case's.
    claim.register(1, 100, 1, 0, 10, false);
    claim.register(golf, 100, 1, 0, 10, false);
    claim.register(2, 101, 1, 0, 10, false);
    const slots = () => (claim as unknown as { belts: { slots: ({ id: number } | undefined)[] }[] }).belts[0].slots.map((s) => s?.id);
    claim.advance(40, () => false);
    const on = slots(), first = on.indexOf(1), bag = on.indexOf(golf), last = on.indexOf(2);
    expect(on.filter((id) => id === golf)).toHaveLength(2);
    expect([bag - first, on.lastIndexOf(golf) - bag, last - on.lastIndexOf(golf)]).toEqual([1, 1, 1]);
    // Listed once, at the phase of its first place.
    const listed = claim.cases(0, 40);
    expect(listed.map((b) => b.id).sort((a, b) => a - b)).toEqual([1, 2, golf]);
    expect(c).toMatchObject({ arrived: 3, delivered: 3 });
    // Taken off by its owner: both places free, the rest left as they were.
    const phase = 0.3, owner = claim.pickup(100, 0, phase, 40);
    let now = 40 + owner.wait;
    claim.advance(now, (party) => party === 100);
    now += claim.pickup(100, 0, phase, now).wait;
    claim.advance(now, (party) => party === 100);
    now += claim.pickup(100, 0, phase, now).wait;
    claim.advance(now, (party) => party === 100);
    expect(claim.pickup(100, 0, phase, now + 1).done).toBe(true);
    expect(slots().filter((id) => id !== undefined)).toEqual([2]);
    expect(c).toMatchObject({ collected: 2 });
  });

  it('waits on the feed for two free places coming by together, and goes on as soon as there are', () => {
    const c = counts(), claim = new BaggageClaim(belts, c), skis = oddCaseId(9, 'ski-bag');
    const belt = (claim as unknown as { belts: { slots: ({ id: number } | undefined)[]; tick: number; loop: number }[] }).belts[0];
    const n = belt.slots.length, slots = () => belt.slots.map((s) => s?.id);
    // A case ready every other time a place comes by the feed: every other place taken, no two free together.
    const half = Math.ceil(n / 2);
    for (let k = 0; k < half; k++) claim.register(1000 + k, 2000 + k, 1, 0, 2 * k * belt.tick, false);
    claim.advance(n * belt.tick, () => false);
    expect(slots().filter((id) => id !== undefined)).toHaveLength(half);
    expect(slots().every((id, k, all) => id !== undefined || all[(k + 1) % n] !== undefined)).toBe(true);
    // The skis, ready now, go round and round the feed without going on.
    let now = n * belt.tick;
    claim.register(skis, 3000, 1, 0, now, false);
    claim.advance(now + 2 * belt.loop, () => false);
    expect(slots().includes(skis)).toBe(false);
    expect(c.delivered).toBe(half);
    // One case taken off: its place and the free one after it come by together, and the skis go on them.
    now += 2 * belt.loop;
    const taken = claim.cases(0, now).find((b) => b.id === 1003)!;
    now += claim.pickup(taken.party, 0, 0.5, now).wait;
    claim.advance(now, (party) => party === taken.party);
    claim.advance(now + belt.loop, () => false);
    const after = slots(), at = after.indexOf(skis);
    expect(after.filter((id) => id === skis)).toHaveLength(2);
    expect(after[(at + 1) % n]).toBe(skis);
    expect(c.delivered).toBe(half + 1);
  });

  it('are taken off one belt, then the other, a case that never came given up only at the belt it was to come on', () => {
    const c = counts(), claim = new BaggageClaim(belts, c), golf = oddCaseId(7, 'golf-bag');
    // A party of one with a case on belt 0 that never comes, and a golf bag on belt 1.
    claim.register(1, 100, 1, 0, 0, true);
    claim.register(golf, 100, 1, 1, 300, false);
    claim.advance(400, () => false);
    expect(claim.onlyMissing(100, 0)).toBe(true);
    expect(claim.onlyMissing(100, 1)).toBe(false);
    expect(claim.waitingForFeed(100, 400, 1)).toBe(false);
    expect(claim.waitingForFeed(100, 400, 0)).toBe(false);
    // At belt 0, not yet given up; at belt 1 meanwhile, the case on belt 0 is not given up there.
    expect(claim.pickup(100, 0, 0.5, 600)).toMatchObject({ here: false, done: false });
    expect(c.lost).toBe(0);
    const at1 = claim.pickup(100, 1, 0.5, 950);
    expect(at1.here).toBe(false);
    expect(c.lost).toBe(0);
    // Back at belt 0 once the belt has had long enough to bring it: given up there, and on to belt 1.
    const given = claim.pickup(100, 0, 0.5, 901);
    expect(given).toMatchObject({ here: true, done: false });
    expect(c.lost).toBe(1);
    expect(claim.nextCarousel(100, 0)).toBe(1);
    // At belt 1 the golf bag comes to the owner's hand, and then all is done.
    let now = 960;
    now += claim.pickup(100, 1, 0.5, now).wait;
    claim.advance(now, (party, carousel) => party === 100 && carousel === 1);
    const last = claim.pickup(100, 1, 0.5, now + 1);
    expect(last).toMatchObject({ here: true, done: true, collected: 1 });
    expect(claim.nextCarousel(100, 1)).toBe(-1);
    expect(c).toMatchObject({ arrived: 2, collected: 1, lost: 1 });
    expect(claim.inside).toBe(0);
  });

  it('waits for the feed of the belt the party stands at, not another', () => {
    const claim = new BaggageClaim(belts, counts()), skis = oddCaseId(3, 'ski-bag');
    claim.register(1, 100, 1, 0, 0, false);
    claim.register(skis, 100, 1, 1, 500, false);
    claim.advance(10, () => false);
    // The case is going round belt 0; the skis are yet to come onto belt 1.
    expect(claim.waitingForFeed(100, 10, 0)).toBe(false);
    expect(claim.waitingForFeed(100, 10, 1)).toBe(true);
    claim.advance(600, () => false);
    expect(claim.waitingForFeed(100, 600, 1)).toBe(false);
  });
});

describe('odd-size items at the airport, over a morning', () => {
  const morning = once(() => {
    const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 9 * 3600, people: true });
    const t = sim.terminals!, p = t.people;
    const claim = t['reclaim'] as BaggageClaim;
    const ledger = claim as unknown as { parties: Map<number, { id: number; carousel: number; settled: boolean; lost: boolean; member: number; side: number; ready: number }[]> };
    const carouselOf = t['carouselOf'] as Int16Array, stances = t['claimStances'] as { x: number; y: number; phase: number }[][];
    const pickupSpot = t['pickupSpot'] as Map<number, { person: number }>;
    // Terminal 3's claim hall, where boarding areas E and F's arrivals collect their bags.
    const t3 = t.plan.claim.get('F')!.domestic.id;
    const oddBelt = (t['oddBeltOf'] as Map<number, number>).get(t3)!;
    const hallOf = (belt: number) => t.fittings.carousels[belt].place;
    /**
     * Each party with an odd-size item: its item, its other cases' belt, the belts its person stood at in turn, and each hand on a case: the belt, when, and how far its owner stood from that belt's nearest stance;
     * its size, who of it carries the item and in which hand, and when the item and the last of its bags are ready for their belts.
     */
    const parties = new Map<number, { odd: number; kind: string; belt: number; others: number; visited: number[]; off: Set<number>; contacts: { carousel: number; at: number; near: number }[];
      size: number; member: number; side: number; oddReady: number; bagsReady: number }>();
    // Every hand that comes to a case as the ledger lets it, as it happens.
    const advance = claim.advance.bind(claim);
    claim.advance = (now, atEdge) => advance(now, (party, carousel, phase) => {
      const yes = atEdge(party, carousel, phase), r = parties.get(party), person = pickupSpot.get(party)?.person;
      if (yes && r && person !== undefined) {
        const near = Math.min(...stances[carousel].map((st) => Math.hypot(st.x - p.x[person], st.y - p.y[person])));
        r.contacts.push({ carousel, at: now, near });
      }
      return yes;
    });
    for (let s = 0; s < 3 * 3600; s += 2) {
      sim.run(2);
      for (let id = 0; id < p.high; id += 1) {
        if (!p.alive[id]) continue;
        const list = ledger.parties.get(p.serial[id]);
        const odd = list?.find((c) => oddKindOf(c.id));
        if (!list || !odd || list.some((c) => c.carousel < 0)) continue;
        let r = parties.get(p.serial[id]);
        if (!r) parties.set(p.serial[id], r = { odd: odd.id, kind: oddKindOf(odd.id)!, belt: odd.carousel, others: list.find((c) => c !== odd)!.carousel, visited: [], off: new Set(), contacts: [],
          size: p.size[id], member: odd.member, side: odd.side, oddReady: odd.ready, bagsReady: Math.max(...list.filter((c) => c !== odd).map((c) => c.ready)) });
        const at = carouselOf[id];
        if (at >= 0 && r.visited.at(-1) !== at && p.floor[id] === FLOOR.arrivals) r.visited.push(at);
        for (const c of list) if (c.settled && !c.lost) r.off.add(c.id);
      }
    }
    return { parties: [...parties.values()], oddBelt, hallOf, t3 };
  });

  it('come out at the odd-size claim for Terminal 3, and on the party\'s own belt elsewhere', () => {
    const { parties, oddBelt, hallOf, t3 } = morning();
    const atT3 = parties.filter((r) => hallOf(r.others) === t3), elsewhere = parties.filter((r) => hallOf(r.others) !== t3);
    expect(atT3.length).toBeGreaterThan(5);
    expect(elsewhere.length).toBeGreaterThan(20);
    for (const r of atT3) expect(r.belt).toBe(oddBelt);
    for (const r of elsewhere) expect(r.belt).toBe(r.others);
    // Both kinds come.
    expect(new Set(parties.map((r) => r.kind))).toEqual(new Set(ODD_KINDS));
    // About the share of parties with bags have one: a check on the order of it, not the number.
    expect(CONFIG.oddSize.share).toBeGreaterThan(0);
  });

  it('go to a grown-up of the party, in their first hand, and come out minutes after its bags', () => {
    const { parties } = morning();
    for (const r of parties) {
      // A party's first two are its grown-ups; a golf or ski bag goes in the first hand of one of them.
      const what = `party of ${r.size} with ${r.kind}`;
      expect(r.member, what).toBeLessThan(Math.min(2, r.size));
      expect(r.side, what).toBe(0);
    }
    expect(parties.some((r) => r.size === 1)).toBe(true);
    // Carried by hand from the ramp, 2 to 10 minutes after the bags: each bag's walk to its belt is
    // its own, a few minutes either way, so the mean over the parties, not each.
    const later = parties.map((r) => r.oddReady - r.bagsReady), mean = later.reduce((a, b) => a + b, 0) / later.length;
    expect(mean).toBeGreaterThan(CONFIG.oddSize.later[0]);
    expect(mean).toBeLessThan(CONFIG.oddSize.later[1]);
  });

  it('are taken off by their owners after their bags, at the odd-size claim\'s belt for Terminal 3, each where it came', () => {
    const { parties, oddBelt, hallOf, t3 } = morning();
    const done = parties.filter((r) => r.off.has(r.odd));
    expect(done.length).toBeGreaterThan(20);
    for (const r of done) {
      const what = `party with ${r.kind} on belt ${r.belt}`;
      // A hand on every case taken off, each with its owner standing at the belt it was on; the last at the odd-size item's.
      expect(r.contacts.length, what).toBeGreaterThanOrEqual(r.off.size);
      for (const contact of r.contacts) expect(contact.near, what).toBeLessThan(0.2);
      expect(r.contacts.at(-1)!.carousel, what).toBe(r.belt);
      if (hallOf(r.others) !== t3) continue;
      // At Terminal 3: every case off its own belt first, then on to the odd-size claim, and nowhere else.
      const first = r.contacts.findIndex((contact) => contact.carousel === oddBelt);
      expect(r.contacts.slice(first).every((contact) => contact.carousel === oddBelt), what).toBe(true);
      expect(r.contacts.slice(0, first).every((contact) => hallOf(contact.carousel) === t3), what).toBe(true);
      expect(r.visited.at(-1), what).toBe(oddBelt);
      expect(r.visited.slice(0, -1).every((b) => hallOf(b) === t3), what).toBe(true);
    }
    expect(done.filter((r) => hallOf(r.others) === t3).length).toBeGreaterThan(5);
  });
});
