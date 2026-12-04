// The rules of baggage handling in the library of behaviour (src/sim/behaviour/baggage/), each on a
// made-up scene of its own with made-up numbers, nothing of the airport: when a bag nobody takes is
// swept off a belt, and which an agent goes for in one trip; which flights may carry a bag whose
// owner is not aboard, and what comes off a hold to reach one; which parties have an odd-size item,
// how much later it comes out, and how much of a belt it takes; who customs sends to secondary,
// and how long their bags are looked at there; and how long a bag takes through the bag room, when
// a flight's make-up is open, when its carts go out, which bags changing planes go straight
// across, and which flight a bag that missed its own is sent on. What the airport makes of them is
// held by its own tests (test/baggage-service.test.ts, test/bag-match.test.ts, test/odd-size.test.ts,
// test/customs-exit.test.ts, test/bag-room.test.ts).
// Bound: the rules' bookkeeping, not where agents walk.

import { describe, expect, it } from 'vitest';
import { dueOff, sweep, type SweepTerms } from '../src/sim/behaviour/baggage/unclaimed.ts';
import { bagFliesAlone, dig } from '../src/sim/behaviour/baggage/match.ts';
import { oddItem, oddLater, placesFor, type OddSizeTerms } from '../src/sim/behaviour/baggage/odd-size.ts';
import { carriers } from '../src/sim/behaviour/baggage/carrying.ts';
import { exitTime, liftedOff, liftTimes, referral, searchTime, type CustomsTerms } from '../src/sim/behaviour/baggage/customs.ts';
import { atMakeUp, cartGoes, makeUpOpen, sendOn, sortTime, transferWay, type SortTerms } from '../src/sim/behaviour/baggage/sorting.ts';
import { Rng } from '../src/sim/rng.ts';

describe('bags nobody takes', () => {
  const terms: SweepTerms = { after: 1200, carry: 2 };

  it('are due off a belt once they have gone round for the time the sweep allows, and not before', () => {
    expect(dueOff(1000, 2199, terms)).toBe(false);
    expect(dueOff(1000, 2200, terms)).toBe(true);
    expect(dueOff(1000, 9000, terms)).toBe(true);
    // Not yet on the belt: not due.
    expect(dueOff(3000, 2200, terms)).toBe(false);
  });

  it('are taken the longest gone round first, as many as an agent carries', () => {
    const left = [{ id: 1, fedAt: 500 }, { id: 2, fedAt: 100 }, { id: 3, fedAt: 1900 }, { id: 4, fedAt: 300 }];
    expect(sweep(left, 2000, terms).map((b) => b.id)).toEqual([2, 4]);
    // One due: that one alone; none due: none.
    expect(sweep(left, 1350, terms).map((b) => b.id)).toEqual([2]);
    expect(sweep(left, 1000, terms)).toEqual([]);
    expect(sweep([], 9000, terms)).toEqual([]);
    // An agent with hands for three takes three.
    expect(sweep(left, 9000, { after: 1200, carry: 3 }).map((b) => b.id)).toEqual([2, 4, 1]);
  });

  it('refuses a sweep with no time to wait or no bag to carry', () => {
    expect(() => dueOff(0, 10, { after: 0, carry: 2 })).toThrow();
    expect(() => sweep([{ fedAt: 0 }], 10, { after: 600, carry: 0 })).toThrow();
  });
});

describe('bags whose owner is not aboard', () => {
  it('fly on a flight within the country, and not on one abroad', () => {
    expect(bagFliesAlone('domestic')).toBe(true);
    expect(bagFliesAlone('abroad')).toBe(false);
  });

  // A made-up hold, loaded a cart at a time: 1 and 2 first, then 3 to 5, then 6, then 7 and 8.
  const hold = [[1, 2], [3, 4, 5], [6], [7, 8]];

  it('come off a hold with everything loaded after them, the last loaded first, and the rest goes back, the deepest first', () => {
    // A bag in the second load: the last two loads come off first, then its own; the others go back.
    expect(dig(hold, new Set([4]))).toEqual({ off: [[7, 8], [6], [3, 4, 5]], back: [[3, 5], [6], [7, 8]], found: [4] });
    // In the last load, nothing else comes off.
    expect(dig(hold, new Set([8]))).toEqual({ off: [[7, 8]], back: [[7]], found: [8] });
    // Two bags of one owner, in two loads: down to the deeper; an emptied load does not go back.
    expect(dig(hold, new Set([6, 2]))).toEqual({ off: [[7, 8], [6], [3, 4, 5], [1, 2]], back: [[1], [3, 4, 5], [7, 8]], found: [6, 2] });
  });

  it('leave a hold alone that holds none of them, and refuse a hold with a bag loaded twice', () => {
    expect(dig(hold, new Set([99]))).toEqual({ off: [], back: [], found: [] });
    expect(dig([], new Set([1]))).toEqual({ off: [], back: [], found: [] });
    expect(() => dig([[1, 2], [2]], new Set([1]))).toThrow();
  });
});

/** A made-up source whose draws are given in turn, to see which draws a rule makes. */
const drawing = (values: number[]) => {
  const drawn: string[] = [];
  return {
    drawn,
    next() { drawn.push('next'); return values.shift()!; },
    range(min: number, max: number) { drawn.push('range'); return min + (max - min) * values.shift()!; },
    chance(p: number) { drawn.push('chance'); return values.shift()! < p; },
    pick<T>(items: readonly T[]) { return items[0]; },
    bounded(mean: number) { return mean; },
  };
};

describe('odd-size items', () => {
  const terms: OddSizeTerms<'golf' | 'ski' | 'bike'> = { share: 0.1, kinds: { golf: 3, ski: 2, bike: 0 }, later: [100, 400] };

  it('come with a share of parties, of each kind as often as its weight says, never a kind weighed at nothing', () => {
    // Not one of the share: one draw, and nothing.
    const none = drawing([0.5]);
    expect(oddItem(none, terms)).toBeUndefined();
    expect(none.drawn).toEqual(['chance']);
    // One of the share: a second draw picks the kind, golf for the first three fifths, skis for the rest.
    const golf = drawing([0.05, 0.59]);
    expect(oddItem(golf, terms)).toBe('golf');
    expect(golf.drawn).toEqual(['chance', 'next']);
    expect(oddItem(drawing([0.05, 0.6]), terms)).toBe('ski');
    expect(oddItem(drawing([0.05, 0.999999]), terms)).toBe('ski');
    // At the very end of the draws, where rounding may take it past the last weight: the last kind with a weight, not one weighed at nothing.
    expect(oddItem(drawing([0.05, 1]), terms)).toBe('ski');
    // Of many parties, about the share have one, three golf bags to every two of skis, and no bicycle.
    const rng = new Rng(5), seen = { golf: 0, ski: 0, bike: 0, none: 0 };
    for (let i = 0; i < 20000; i += 1) seen[oddItem(rng, terms) ?? 'none'] += 1;
    expect(seen.none / 20000).toBeGreaterThan(0.89);
    expect(seen.none / 20000).toBeLessThan(0.91);
    expect(seen.golf / seen.ski).toBeGreaterThan(1.35);
    expect(seen.golf / seen.ski).toBeLessThan(1.65);
    expect(seen.bike).toBe(0);
  });

  it('come out between the least and most later than the party\'s bags, one draw', () => {
    const r = drawing([0.25]);
    expect(oddLater(r, terms)).toBe(175);
    expect(r.drawn).toEqual(['range']);
    expect(oddLater(drawing([0]), terms)).toBe(100);
  });

  it('take as many places on a belt as their length lying along it, with room clear at both ends', () => {
    // A case 0.7 m long takes one place 1.25 m apart; a golf bag of 1.26 m, or skis of 1.62 m, two; a 2.6 m kayak three.
    expect(placesFor(0.7, 1.25, 0.15)).toBe(1);
    expect(placesFor(1.26, 1.25, 0.15)).toBe(2);
    expect(placesFor(1.62, 1.25, 0.15)).toBe(2);
    expect(placesFor(2.6, 1.25, 0.15)).toBe(3);
    // Exactly filling its places with the room clear: no more.
    expect(placesFor(2.2, 1.25, 0.15)).toBe(2);
    expect(placesFor(2.21, 1.25, 0.15)).toBe(3);
  });

  it('refuse terms or things that are not', () => {
    expect(() => oddItem(new Rng(1), { ...terms, share: 1.5 })).toThrow();
    expect(() => oddItem(new Rng(1), { ...terms, kinds: { golf: 0, ski: 0, bike: 0 } })).toThrow();
    expect(() => oddItem(new Rng(1), { ...terms, kinds: { golf: -1, ski: 2, bike: 0 } })).toThrow();
    expect(() => oddLater(new Rng(1), { ...terms, later: [400, 100] })).toThrow();
    expect(() => placesFor(0, 1.25, 0.15)).toThrow();
    expect(() => placesFor(1, 0, 0.15)).toThrow();
    expect(() => placesFor(1, 1.25, -0.1)).toThrow();
  });
});

describe('who carries a party\'s things', () => {
  const who = (size: number, awkward: boolean[]) => carriers(size, Math.min(2, size), awkward).map(c => `${c.member}/${c.hand}`);

  it('share them out between the grown-ups, two each, then give the children what is left', () => {
    // Four people, five cases: the two grown-ups one each in turn, then each a second, then a child one.
    expect(who(4, [false, false, false, false, false])).toEqual(['0/0', '1/0', '0/1', '1/1', '2/0']);
    // A couple with one case: the first of them; alone with one: theirs.
    expect(who(2, [false])).toEqual(['0/0']);
    expect(who(1, [false])).toEqual(['0/0']);
  });

  it('give a golf or ski bag to a grown-up, in their first hand, whenever it comes, and share the rest round it', () => {
    // Alone with a case and a golf bag: the golf bag in hand 0, the case in hand 1, though the case came first.
    expect(who(1, [false, true])).toEqual(['0/1', '0/0']);
    // A couple with two cases and skis: one of them pulls the skis and carries a case, the other the other case.
    expect(who(2, [false, false, true])).toEqual(['1/0', '0/1', '0/0']);
    // Three with four cases and a golf bag: a child takes the case left once the grown-ups' hands are full, never the golf bag.
    expect(who(3, [false, false, false, false, true])).toEqual(['1/0', '0/1', '1/1', '2/0', '0/0']);
    // Two awkward things go to the two grown-ups; a third to one of them again, not to a child with free hands.
    expect(who(4, [true, false, true])).toEqual(['0/0', '0/1', '1/0']);
    expect(who(4, [true, true, true, false])).toEqual(['0/0', '1/0', '0/1', '1/1']);
  });

  it('keep everyone to two things while anyone has a hand free, and past that give the next to whoever has least', () => {
    for (let size = 1; size <= 4; size += 1) {
      for (let things = 0; things <= 2 * size + 2; things += 1) {
        for (const odd of [-1, 0, things - 1]) {
          const awkward = Array.from({ length: things }, (_, k) => k === odd);
          const adults = Math.min(2, size), given = carriers(size, adults, awkward), what = `${things} things, ${odd < 0 ? 'none' : `thing ${odd}`} awkward, in a party of ${size}`;
          const hands = Array.from({ length: size }, (_, m) => given.flatMap((c, k) => c.member === m ? [{ hand: c.hand, odd: awkward[k] }] : []));
          for (const mine of hands) {
            // Each in a hand of their own, from the first on; an awkward thing before the rest.
            expect(mine.map(h => h.hand).sort((a, b) => a - b), what).toEqual(mine.map((_, k) => k));
            for (const h of mine) if (h.odd) expect(mine.filter(o => !o.odd).every(o => o.hand > h.hand), what).toBe(true);
          }
          given.forEach(({ member }, k) => { if (awkward[k]) expect(member, what).toBeLessThan(adults); });
          // Two each at most while anyone has a hand free; a child something only once each grown-up has two.
          if (things <= 2 * size) expect(Math.max(...hands.map(h => h.length)), what).toBeLessThanOrEqual(2);
          if (hands.slice(adults).some(h => h.length)) expect(hands.slice(0, adults).every(h => h.length >= 2), what).toBe(true);
        }
      }
    }
  });

  it('refuse a party that is not one, or one with nobody grown up to take an awkward thing', () => {
    expect(() => carriers(0, 1, [false])).toThrow();
    expect(() => carriers(2, 0, [true])).toThrow();
    expect(() => carriers(2, 3, [false])).toThrow();
    expect(() => carriers(2, 2, [false], 0)).toThrow();
  });
});

describe('customs at the way out', () => {
  const terms: CustomsTerms = { exit: [4, 10], refer: 0.05, open: 0.4, lift: [5, 9], talk: [60, 180], search: [100, 300] };

  it('looks at each party\'s declaration at the exit for between the least and the most, one draw', () => {
    const r = drawing([0.5]);
    expect(exitTime(r, terms)).toBe(7);
    expect(r.drawn).toEqual(['range']);
    expect(exitTime(drawing([0]), terms)).toBe(4);
  });

  it('sends a share of parties to secondary, a share of those to have their bags opened and the rest X-rayed', () => {
    // Waved on: one draw, and nothing more.
    const on = drawing([0.05]);
    expect(referral(on, 2, terms)).toBeNull();
    expect(on.drawn).toEqual(['chance']);
    // Sent: a second draw for how their bags are looked at.
    const open = drawing([0.049, 0.39]);
    expect(referral(open, 2, terms)).toBe('open');
    expect(open.drawn).toEqual(['chance', 'chance']);
    expect(referral(drawing([0.049, 0.4]), 1, terms)).toBe('xray');
    // Of many parties, about the share are sent, and about the share of those opened.
    const rng = new Rng(3), seen = { open: 0, xray: 0, on: 0 };
    for (let i = 0; i < 40000; i += 1) seen[referral(rng, 1 + (i % 4), terms) ?? 'on'] += 1;
    expect((seen.open + seen.xray) / 40000).toBeGreaterThan(0.045);
    expect((seen.open + seen.xray) / 40000).toBeLessThan(0.055);
    expect(seen.open / (seen.open + seen.xray)).toBeGreaterThan(0.36);
    expect(seen.open / (seen.open + seen.xray)).toBeLessThan(0.44);
    // Nobody sent, or all of those sent opened.
    expect(referral(drawing([0]), 1, { ...terms, refer: 0 })).toBeNull();
    expect(referral(drawing([0.5, 0.99]), 1, { ...terms, refer: 1, open: 1 })).toBe('open');
  });

  it('waves on a party with no bag, with no draw: there is nothing for secondary to look in', () => {
    const none = drawing([]);
    expect(referral(none, 0, { ...terms, refer: 1 })).toBeNull();
    expect(none.drawn).toEqual([]);
  });

  it('keeps a party at the bench for the questions and then each of their bags, a draw for each', () => {
    const r = drawing([0.5, 0, 1, 0.25]);
    // 120 s of questions, then bags of 100, 300 and 150 s.
    expect(searchTime(r, 3, terms)).toBe(670);
    expect(r.drawn).toEqual(['range', 'range', 'range', 'range']);
    // More bags, longer: never less than the questions and the least for each bag.
    const rng = new Rng(9);
    for (let bags = 1; bags <= 6; bags += 1) {
      const t = searchTime(rng, bags, terms);
      expect(t).toBeGreaterThanOrEqual(60 + 100 * bags);
      expect(t).toBeLessThanOrEqual(180 + 300 * bags);
    }
  });

  it('takes a lift for each bag onto the X-ray\'s belt, a draw for each', () => {
    const r = drawing([0, 0.5, 1]);
    expect(liftTimes(r, 3, terms)).toEqual([5, 7, 9]);
    expect(r.drawn).toEqual(['range', 'range', 'range']);
  });

  it('lifts each bag off the far end of the X-ray once it has come through and its owner is there, one at a time, in the order they went on', () => {
    // Bags on at 10 and 20 s, 30 s through: at the end at 40 and 50. An owner there at 35 waits for
    // the first, lifts it off by 45, waits for the second, lifts it off by 56.
    expect(liftedOff([10, 20], 30, 35, [5, 6])).toEqual([45, 56]);
    // An owner there late lifts them off one after the other.
    expect(liftedOff([10, 20], 30, 100, [5, 6])).toEqual([105, 111]);
    // However they come: never off before it is through and its owner there, nor while the bag before is being lifted.
    const rng = new Rng(4);
    for (let n = 0; n < 200; n += 1) {
      const bags = 1 + (n % 5), on: number[] = [], lift = liftTimes(rng, bags, terms);
      let t = rng.range(0, 50);
      for (let b = 0; b < bags; b += 1) on.push((t += rng.range(0, 20)));
      const through = rng.range(10, 40), there = rng.range(0, 120), off = liftedOff(on, through, there, lift);
      off.forEach((at, b) => {
        expect(at - lift[b]).toBeGreaterThanOrEqual(Math.max(on[b] + through, there) - 1e-9);
        if (b) expect(at - lift[b]).toBeGreaterThanOrEqual(off[b - 1] - 1e-9);
      });
    }
  });

  it('refuses terms, parties or belts that are not', () => {
    expect(() => referral(new Rng(1), 1, { ...terms, refer: 1.2 })).toThrow();
    expect(() => referral(new Rng(1), 1, { ...terms, open: -0.1 })).toThrow();
    expect(() => referral(new Rng(1), -1, terms)).toThrow();
    expect(() => referral(new Rng(1), 1.5, terms)).toThrow();
    expect(() => exitTime(new Rng(1), { ...terms, exit: [10, 4] })).toThrow();
    expect(() => exitTime(new Rng(1), { ...terms, exit: [0, 4] })).toThrow();
    expect(() => searchTime(new Rng(1), 0, terms)).toThrow();
    expect(() => searchTime(new Rng(1), 1.5, terms)).toThrow();
    expect(() => searchTime(new Rng(1), 1, { ...terms, search: [300, 100] })).toThrow();
    expect(() => liftTimes(new Rng(1), 0, terms)).toThrow();
    expect(() => liftTimes(new Rng(1), 2, { ...terms, lift: [0, 3] })).toThrow();
    expect(() => liftedOff([1, 2], 10, 0, [3])).toThrow();
    expect(() => liftedOff([1], -1, 0, [3])).toThrow();
  });
});

describe('the bag room', () => {
  const terms: SortTerms = {
    open: 10800, close: 1800, belts: [200, 400], transferBelts: [100, 200],
    onScreen: 0.2, screenFor: [30, 120], searched: 0.1, searchFor: [600, 1200],
    unread: 0.03, keyFor: [60, 240], cart: 16, hot: 3000, shut: 600,
  };

  it('takes a bag from a desk along the belts through the screening machine, a look on a screen, a search and a tag keyed in each adding its time where drawn', () => {
    // On the belts for 300 s, looked at on a screen for 75, searched for 900, its tag keyed in for 150: seven draws.
    const all = drawing([0.5, 0.1, 0.5, 0.05, 0.5, 0.01, 0.5]);
    expect(sortTime(all, 'desk', terms)).toEqual({ seconds: 300 + 75 + 900 + 150, onScreen: true, searched: true, keyed: true });
    expect(all.drawn).toEqual(['range', 'chance', 'range', 'chance', 'range', 'chance', 'range']);
    // Cleared by the machine and read: the belts alone, three draws.
    const clear = drawing([0, 0.9, 0.9]);
    expect(sortTime(clear, 'desk', terms)).toEqual({ seconds: 200, onScreen: false, searched: false, keyed: false });
    expect(clear.drawn).toEqual(['range', 'chance', 'chance']);
    // Looked at on a screen and cleared there.
    const screened = drawing([1, 0.1, 1, 0.5, 0.9]);
    expect(sortTime(screened, 'desk', terms)).toEqual({ seconds: 400 + 120, onScreen: true, searched: false, keyed: false });
  });

  it('takes a bag from the transfer input along its own belts with no screening, its tag keyed in where it is not read', () => {
    const read = drawing([0.5, 0.9]);
    expect(sortTime(read, 'transfer', terms)).toEqual({ seconds: 150, onScreen: false, searched: false, keyed: false });
    expect(read.drawn).toEqual(['range', 'chance']);
    const unread = drawing([0, 0.01, 1]);
    expect(sortTime(unread, 'transfer', terms)).toEqual({ seconds: 100 + 240, onScreen: false, searched: false, keyed: true });
  });

  it('screens about the share it is to look at on a screen and search, over many bags', () => {
    const random = new Rng(3);
    let screen = 0, searched = 0, keyed = 0;
    for (let i = 0; i < 20000; i += 1) {
      const s = sortTime(random, 'desk', terms);
      screen += Number(s.onScreen);
      searched += Number(s.searched);
      keyed += Number(s.keyed);
      expect(s.seconds).toBeGreaterThanOrEqual(200);
      expect(s.seconds).toBeLessThanOrEqual(400 + 120 + 1200 + 240);
      if (!s.onScreen) expect(s.searched).toBe(false);
    }
    expect(screen / 20000).toBeCloseTo(0.2, 1);
    expect(searched / 20000).toBeCloseTo(0.02, 2);
    expect(keyed / 20000).toBeCloseTo(0.03, 2);
  });

  it('has a flight\'s make-up open from three hours before it leaves until half an hour before: a bag before then waits in the store, one after has missed its flight', () => {
    const { opens, closes } = makeUpOpen(20000, terms);
    expect([opens, closes]).toEqual([20000 - 10800, 20000 - 1800]);
    expect(atMakeUp(opens - 1, opens, closes)).toBe('store');
    expect(atMakeUp(opens, opens, closes)).toBe('cart');
    expect(atMakeUp(closes - 1, opens, closes)).toBe('cart');
    expect(atMakeUp(closes, opens, closes)).toBe('late');
  });

  it('sends a cart out to the aircraft once it is full, and the last once the make-up has closed, with whatever it has', () => {
    expect(cartGoes(15, 100, 5000, terms)).toBe(false);
    expect(cartGoes(16, 100, 5000, terms)).toBe(true);
    expect(cartGoes(3, 4999, 5000, terms)).toBe(false);
    expect(cartGoes(3, 5000, 5000, terms)).toBe(true);
    // An empty cart goes nowhere.
    expect(cartGoes(0, 9000, 5000, terms)).toBe(false);
  });

  it('sends bags changing planes straight across when their onward flight leaves soon, unless even that run is too late for its hold, and otherwise by the bag room', () => {
    // Off at 1000, the onward flight leaving within 3000 s: across, a run of 300 s.
    expect(transferWay(1000, 1000 + 2999, 300, terms)).toBe('across');
    expect(transferWay(1000, 1000 + 3000, 300, terms)).toBe('sorter');
    // Its hold shut 600 s before it leaves: a run there by then, and no later.
    expect(transferWay(1000, 1900, 300, terms)).toBe('across');
    expect(transferWay(1000, 1899, 300, terms)).toBe('late');
  });

  it('sends a bag that missed its flight on the first of its airline\'s later flights to the same place whose make-up is still open, or on none', () => {
    const missed = { airline: 'UA', to: 'SEA', departs: 10000 };
    const later = [
      { airline: 'UA', to: 'SEA', departs: 30000 },
      { airline: 'AS', to: 'SEA', departs: 12000 },
      { airline: 'UA', to: 'LAX', departs: 13000 },
      { airline: 'UA', to: 'SEA', departs: 20000 },
      { airline: 'UA', to: 'SEA', departs: 12500 },
      missed,
    ];
    // At 10000 the one at 12500 closes at 10700: open still, and the first.
    expect(sendOn(later, missed, 10000, terms)).toBe(later[4]);
    // At 10700 it has closed: the next, at 20000.
    expect(sendOn(later, missed, 10700, terms)).toBe(later[3]);
    expect(sendOn(later, missed, 28199, terms)).toBe(later[0]);
    expect(sendOn(later, missed, 28200, terms)).toBeUndefined();
  });

  it('refuses terms that are no bag room\'s, and carts that are not', () => {
    expect(() => makeUpOpen(0, { ...terms, open: 1000, close: 2000 })).toThrow();
    expect(() => makeUpOpen(0, { ...terms, close: -1 })).toThrow();
    expect(() => sortTime(new Rng(1), 'desk', { ...terms, belts: [400, 200] })).toThrow();
    expect(() => sortTime(new Rng(1), 'desk', { ...terms, onScreen: 1.5 })).toThrow();
    expect(() => sortTime(new Rng(1), 'desk', { ...terms, searchFor: [-1, 10] })).toThrow();
    expect(() => cartGoes(1, 0, 10, { ...terms, cart: 0 })).toThrow();
    expect(() => cartGoes(17, 0, 10, terms)).toThrow();
    expect(() => cartGoes(1.5, 0, 10, terms)).toThrow();
    expect(() => transferWay(0, 10, 5, { ...terms, hot: -1 })).toThrow();
    expect(() => transferWay(0, 10, -5, terms)).toThrow();
    expect(() => makeUpOpen(0, { ...terms, shut: 2000 })).toThrow();
    expect(() => atMakeUp(0, 10, 10)).toThrow();
  });
});
