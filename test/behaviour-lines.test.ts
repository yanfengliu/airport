// The rules of lines and service in the library of behaviour (src/sim/behaviour/lines/), each on a
// made-up scene of its own with made-up numbers, nothing of the airport: a line served at a row of
// counters, in every state a few people at a few counters can reach (test/helpers/service-line.ts);
// how many counters are open for the load; how long a service takes; and the waits kept for
// reporting. The places used one at a time, stalls and machines, are explored in
// test/behaviour-facility.test.ts. What the airport makes of them is held by its own tests
// (test/service-line-states.test.ts, test/people.test.ts, test/restrooms.test.ts and others).
// Bound: the line's bookkeeping, not where its people stand or how they walk up.

import { describe, expect, it } from 'vitest';
import { ServiceLine, counter } from '../src/sim/behaviour/lines/line.ts';
import { meanService, serviceTime } from '../src/sim/behaviour/lines/service.ts';
import { SPREAD_EXACT, countersFor, openHeld, openNext, spreadOrder, type HeldOpen } from '../src/sim/behaviour/lines/staffing.ts';
import { newWaits, percentile, recordWait } from '../src/sim/behaviour/lines/waits.ts';
import { Rng } from '../src/sim/rng.ts';
import { SITUATIONS, exploreServiceLine } from './helpers/service-line.ts';
import { leastReach, reach } from './helpers/spread.ts';

/** A line at `desks` counters and nothing else: no ropes, no floor. */
const bare = (desks: number): ServiceLine => new ServiceLine(Array.from({ length: desks }, counter), { recent: 3, atDesk: 0.5 });

describe('a line served at a row of counters', () => {
  it('keeps every rule for four people at two counters, whatever they and the counters do in between', () => {
    const { explored, reached } = exploreServiceLine({ people: 4, desks: 2 }, bare);
    expect(reached).toEqual(SITUATIONS);
    // Two counters, each closed or open, idle or serving one of four people who has or has not yet
    // reached it, with their service's length and what is left of it, and the rest in line in
    // every order: 18,231 states can be reached.
    expect(explored.states).toBe(18_231);
  });

  it('keeps every rule for three people at three counters', () => {
    const { explored, reached } = exploreServiceLine({ people: 3, desks: 3 }, bare);
    // Three people cannot keep three counters busy and wait besides.
    expect(reached).toEqual(SITUATIONS.filter((s) => s !== 'every desk busy with people waiting'));
    expect(explored.states).toBe(30_844);
  });

  it('keeps every rule for counters that open in another order than they stand in: four people at two, the second first, and three at three', () => {
    // A checkpoint's lanes open spread along their row (`spreadOrder`). Whoever is called goes to the
    // first free counter that is open, wherever it comes in the order they open in.
    const two = exploreServiceLine({ people: 4, desks: 2, order: [1, 0] }, bare);
    expect(two.reached).toEqual(SITUATIONS);
    expect(two.explored.states).toBe(18_231);
    const three = exploreServiceLine({ people: 3, desks: 3, order: [2, 0, 1] }, bare);
    expect(three.reached).toEqual(SITUATIONS.filter((s) => s !== 'every desk busy with people waiting'));
    expect(three.explored.states).toBe(30_844);
  });

  it('counts the states of the smallest line by hand: two people at one counter reach 82', () => {
    // The counter open or closed and idle, with nobody, A, B, A then B or B then A in line: 10. Or
    // serving A or B, the other in line or not, the counter open or closed (8 ways), in one of 9
    // states of the service: not yet at the counter with a 1-tick service 1 or 0 ticks from its
    // time or a 2-tick service 2, 1 or 0 from it (5); at the counter with 1 or half a tick left of
    // a 1-tick service, or 2 or 1 of a 2-tick one (4). 10 + 8 × 9 = 82.
    expect(exploreServiceLine({ people: 2, desks: 1 }, bare).explored.states).toBe(82);
  });

  it('shows the mean wait of the last few called, and keeps the books of everyone called', () => {
    // Four join at once at one counter whose services take 10 s, each walking straight up: called at 0, 10, 20 and 30 s.
    const line = bare(1);
    line.setOpen(1);
    for (let person = 0; person < 4; person += 1) line.join(person, 0);
    for (let now = 0; now <= 30; now += 10) {
      line.step(now, () => 10, (person) => line.arrive(person, now), () => {});
    }
    // The last three waited 10, 20 and 30 s.
    expect(line.recentWait).toBe(20);
    expect([line.totalServed, line.totalWait, line.longestWait]).toEqual([4, 60, 30]);
    // One who joins later and is called at once leaves the longest as it was.
    line.join(4, 35);
    line.step(40, () => 10, () => {}, () => {});
    line.step(45, () => 10, () => {}, () => {});
    expect([line.totalServed, line.longestWait]).toEqual([5, 30]);
  });

  it('ends a service no sooner than its share at the counter, however late the walk up, and only once', () => {
    const line = bare(1);
    line.setOpen(1);
    line.join(0, 0);
    line.step(0, () => 40, () => {}, () => {});
    // Up at the counter after 30 s of a 40 s service: a half of it, 20 s, is still to be spent there.
    line.arrive(0, 30);
    expect(line.servers[0].until).toBe(50);
    line.arrive(0, 45);
    expect(line.servers[0].until).toBe(50);
    expect(line.servers[0].arrivedAt).toBe(30);
    // Up early, the call's own time stands.
    line.leave(0);
    line.join(1, 50);
    line.step(50, () => 40, () => {}, () => {});
    expect(line.servers[0].arrivedAt).toBe(Infinity);
    line.arrive(1, 55);
    expect(line.servers[0].arrivedAt).toBe(55);
    expect(line.servers[0].until).toBe(90);
    // A line whose terms keep a quarter of a service at the counter.
    const quarter = new ServiceLine([counter()], { recent: 3, atDesk: 0.25 });
    quarter.setOpen(1);
    quarter.join(0, 0);
    quarter.step(0, () => 40, () => {}, () => {});
    quarter.arrive(0, 35);
    expect(quarter.servers[0].until).toBe(45);
  });

  it('lets nobody join a line they are in or being served at: they leave it first', () => {
    const line = bare(1);
    line.setOpen(1);
    line.join(0, 0);
    line.join(1, 0);
    expect(() => line.join(1, 5)).toThrow();
    line.step(5, () => 40, () => {}, () => {});
    // 0 is at the counter now.
    expect(() => line.join(0, 6)).toThrow();
    line.leave(0);
    line.join(0, 7);
    expect(line.line).toEqual([1, 0]);
  });

  it('calls nobody to an open counter with nobody at it, and finishes a service under way there as it would', () => {
    const line = bare(2);
    line.setOpen(2);
    line.servers[0].attended = false;
    for (const person of [0, 1, 2]) line.join(person, 0);
    const called: string[] = [];
    const finished: number[] = [];
    const step = (now: number): void => line.step(now, () => 10, (person, server) => called.push(`${person}@${server}`), (person) => finished.push(person));
    // Only the attended counter calls.
    step(0);
    expect(called).toEqual(['0@1']);
    line.arrive(0, 0);
    // Someone comes to the first: it calls the next at once.
    line.servers[0].attended = true;
    step(1);
    expect(called).toEqual(['0@1', '1@0']);
    line.arrive(1, 1);
    // Whoever was at the first goes mid-service: the service ends when it would, and nobody more is called there.
    line.servers[0].attended = false;
    step(11);
    expect(finished).toEqual([1, 0]);
    expect(called).toEqual(['0@1', '1@0', '2@1']);
    expect(line.servers[0].serving).toBe(-1);
  });

  it('counts its open counters', () => {
    const line = bare(3);
    expect(line.openServers).toBe(0);
    line.setOpen(2);
    expect(line.openServers).toBe(2);
    expect(line.servers.map((s) => s.open)).toEqual([true, true, false]);
  });

  it('opens its counters in the order it is given, one more each time and none closed, and is given no other than an order of them all', () => {
    const line = bare(4);
    expect(line.openingOrder).toEqual([0, 1, 2, 3]);
    line.openInOrder([2, 0, 3, 1]);
    expect(line.openingOrder).toEqual([2, 0, 3, 1]);
    const seen: string[] = [];
    for (let open = 0; open <= 4; open += 1) {
      line.setOpen(open);
      seen.push(line.servers.map((s) => (s.open ? '#' : '.')).join(''));
    }
    expect(seen).toEqual(['....', '..#.', '#.#.', '#.##', '####']);
    for (const wrong of [[2, 0, 3], [2, 0, 3, 3], [2, 0, 3, 4], [2, 0, 3, -1], [2, 0, 3, 1.5], [2, 0, 3, 1, 4]]) expect(() => line.openInOrder(wrong)).toThrow(/is not an order of its 4 counters/);
  });

  it('tells whatever keeps places in the line of everyone who leaves it, called or giving up', () => {
    class Kept extends ServiceLine {
      readonly forgotten: number[] = [];
      protected override forget(person: number): void {
        this.forgotten.push(person);
      }
    }
    const line = new Kept([counter()], { recent: 3, atDesk: 0.5 });
    line.setOpen(1);
    for (const person of [0, 1, 2]) line.join(person, 0);
    line.leave(1);
    line.step(1, () => 5, () => {}, () => {});
    expect(line.forgotten).toEqual([1, 0]);
  });
});

describe('counters open for the load', () => {
  it('opens enough that the last of those waiting is called within the target, within the least and the most', () => {
    // A target of 600 s, 30 s of a counter each: 20 people take one counter, 21 two; within 300 s, 20 take two.
    expect(countersFor({ target: 600, least: 1, most: 4 }, 20, 30)).toBe(1);
    expect(countersFor({ target: 600, least: 1, most: 4 }, 21, 30)).toBe(2);
    expect(countersFor({ target: 300, least: 1, most: 4 }, 20, 30)).toBe(2);
    expect(countersFor({ target: 600, least: 1, most: 4 }, 0, 30)).toBe(1);
    expect(countersFor({ target: 600, least: 0, most: 4 }, 0, 30)).toBe(0);
    expect(countersFor({ target: 600, least: 1, most: 4 }, 500, 30)).toBe(4);
    // No more than there are, even when the least is more.
    expect(countersFor({ target: 600, least: 3, most: 2 }, 0, 30)).toBe(2);
  });

  it('opens them at once but closes them one at a time', () => {
    expect(openNext(1, 3)).toBe(3);
    expect(openNext(3, 3)).toBe(3);
    expect(openNext(3, 0)).toBe(2);
    // A rush that ends at once: open goes straight up and steps down.
    let open = 1;
    const seen: number[] = [];
    for (const load of [80, 80, 0, 0, 0, 0]) {
      open = openNext(open, countersFor({ target: 600, least: 1, most: 4 }, load, 30));
      seen.push(open);
    }
    expect(seen).toEqual([4, 4, 3, 2, 1, 1]);
  });

  it('holds them open through a lull shorter than the hold, then closes them one a hold apart', () => {
    // More wanted: open at once, the hold from now.
    expect(openHeld({ open: 1, since: 0 }, 3, 50, 300)).toEqual({ open: 3, since: 50 });
    // As many wanted as are open: still needed, the hold from now.
    expect(openHeld({ open: 3, since: 50 }, 3, 80, 300)).toEqual({ open: 3, since: 80 });
    // Fewer wanted within the hold: as they were.
    expect(openHeld({ open: 3, since: 80 }, 1, 379, 300)).toEqual({ open: 3, since: 80 });
    // A hold on: one closed, and the next a hold after that.
    expect(openHeld({ open: 3, since: 80 }, 1, 380, 300)).toEqual({ open: 2, since: 380 });
    // A wave, a lull of four minutes, a wave and then quiet, a check every 5 s: open with the first
    // wave, kept through the lull, and closed one at a time five minutes apart once quiet.
    let held: HeldOpen = { open: 1, since: 0 };
    const changes: [number, number][] = [];
    for (let now = 0; now <= 3600; now += 5) {
      const load = now < 600 ? 4 : now < 840 ? 1 : now < 1200 ? 4 : 1;
      const next = openHeld(held, load, now, 300);
      if (next.open !== held.open) changes.push([now, next.open]);
      held = next;
    }
    // Last needed at 1195 s: closed at 1495, 1795 and 2095.
    expect(changes).toEqual([[0, 4], [1495, 3], [1795, 2], [2095, 1]]);
  });

  it('never has fewer open than wanted, nor closes more than one a hold', () => {
    const rng = new Rng(5);
    let held: HeldOpen = { open: 0, since: 0 };
    let lastClose = -Infinity;
    for (let now = 0; now < 20_000; now += 5) {
      const wanted = rng.int(4);
      const next = openHeld(held, wanted, now, 120);
      expect(next.open).toBeGreaterThanOrEqual(wanted);
      if (next.open < held.open) {
        expect(held.open - next.open).toBe(1);
        expect(now - lastClose).toBeGreaterThanOrEqual(120);
        lastClose = now;
      }
      held = next;
    }
  });
});

describe('the order a row of counters opens in', () => {
  /** A row of `n` counters 3 m apart. */
  const even = (n: number): number[] => Array.from({ length: n }, (_, i) => 3 * i);

  it('is an order of every counter, wherever they stand and in whatever order they are given', () => {
    const rng = new Rng(3);
    for (let n = 0; n <= 24; n += 1) {
      const along = Array.from({ length: n }, () => rng.range(0, 60));
      expect([...spreadOrder(along)].sort((a, b) => a - b)).toEqual([...along.keys()]);
    }
    // One, or all in one place: no counter is any farther along the row than another.
    expect(spreadOrder([7])).toEqual([0]);
    expect(spreadOrder([4, 4, 4])).toEqual([0, 1, 2]);
    expect(spreadOrder([])).toEqual([]);
  });

  it('keeps however many are open spread along the row: the farthest point from one no more than half as far again as the most spread so many could leave it', () => {
    // Every row it weighs every order of, evenly spaced; one with a gap in it, as at Checkpoint E;
    // and one at uneven spacings, given out of order.
    const rows = [...Array.from({ length: SPREAD_EXACT - 1 }, (_, k) => even(k + 2)), [0, 3, 6, 9, 12, 15, 24, 27, 30], [33, 0, 2.5, 6, 9.5, 21, 12, 15, 18.5, 30, 35.5]];
    for (const along of rows) {
      const order = spreadOrder(along);
      const least = leastReach(along);
      for (let n = 1; n <= along.length; n += 1) expect(reach(along, order.slice(0, n)), `${n} of [${along.join(', ')}] open in the order [${order.join(', ')}]`).toBeLessThanOrEqual(1.5 * least[n] + 1e-9);
    }
    // A checkpoint of 15 lanes with two open, the least by day, at its third and tenth: not at one
    // end of it, nor at its middle and a quarter of the way along with the rest of the far half idle.
    expect(spreadOrder(even(15)).slice(0, 2)).toEqual([9, 2]);
  });

  it('opens counters a hair from where their spacing puts them, as on the map, in the order it would open them in there', () => {
    const rng = new Rng(11);
    for (const n of [9, 10, 13, 15, 16]) {
      const along = even(n);
      expect(spreadOrder(along.map((x) => x + rng.range(-1e-12, 1e-12))), `${n} counters`).toEqual(spreadOrder(along));
    }
  });

  it('opens a row longer than it weighs every order of a counter at a time where it spreads them most: no count further than twice the most spread', () => {
    // The least reach n of N counters evenly spaced can have, in spacings: the least r, by half
    // spacings, for which ends of up to r - 1/2 closed counters and stretches of up to 2r - 1
    // between open ones hold all N - n closed. Which is so, of every set of a row of 2 to 12 (one has no spacing to reach by).
    const best = (N: number, n: number): number => {
      for (let r = 0.5; ; r += 0.5) if (2 * Math.floor(r - 0.5) + (n - 1) * Math.floor(2 * r - 1) >= N - n) return r;
    };
    for (let N = 2; N <= 12; N += 1) {
      const least = leastReach(even(N));
      for (let n = 1; n <= N; n += 1) expect(least[n] / 3, `${n} of ${N}`).toBeCloseTo(best(N, n), 9);
    }
    for (let N = SPREAD_EXACT + 1; N <= 40; N += 1) {
      const order = spreadOrder(even(N));
      for (let n = 1; n <= N; n += 1) expect(reach(even(N), order.slice(0, n)) / 3, `${n} of ${N} open in the order [${order.join(', ')}]`).toBeLessThanOrEqual(2 * best(N, n) + 1e-9);
    }
  });
});

describe('how long a service takes', () => {
  it('is a fixed part and a part for each, scattered evenly between the bounds, with one draw', () => {
    const t = { base: 10, each: 5, low: 0.5, high: 1.5 };
    expect([meanService(t, 0), meanService(t, 3)]).toEqual([10, 25]);
    const [rng, twin] = [new Rng(11), new Rng(11)];
    let [least, most, sum] = [Infinity, 0, 0];
    for (let i = 0; i < 2000; i += 1) {
      const took = serviceTime(t, 2, rng);
      expect(took).toBe(20 * twin.range(0.5, 1.5));
      [least, most, sum] = [Math.min(least, took), Math.max(most, took), sum + took];
    }
    expect(least).toBeGreaterThanOrEqual(10);
    expect(most).toBeLessThan(30);
    expect(sum / 2000).toBeCloseTo(20, 0);
    // The two sources are still in step: one draw for each service.
    expect(rng.next()).toBe(twin.next());
  });
});

describe('the waits kept for reporting', () => {
  // Bins as wide as the airport's, and wider: the width is the record's own.
  const WIDTHS = [20, 30];

  it('counts a party as its people, in bins of their wait as wide as it was given, the longest beyond the last', () => {
    for (const width of WIDTHS) {
      const stats = newWaits(4, width);
      recordWait(stats, 0, 2);
      recordWait(stats, width - 0.1, 1);
      recordWait(stats, 10_000, 3);
      recordWait(stats, width, 1);
      expect([...stats.histogram]).toEqual([3, 1, 0, 3]);
      expect([stats.served, stats.longest, stats.width]).toEqual([7, 10_000, width]);
    }
  });

  it('gives the wait that a share of everyone waited no longer than, to the end of its bin', () => {
    for (const width of WIDTHS) {
      const stats = newWaits(4, width);
      expect(percentile(stats, 0.5)).toBe(0);
      recordWait(stats, 5, 3);
      recordWait(stats, width + 5, 1);
      recordWait(stats, 2 * width + 5, 4);
      // Of eight, three within the first bin, four within the second, all within the third.
      expect(percentile(stats, 0.375)).toBe(width);
      expect(percentile(stats, 0.5)).toBe(2 * width);
      expect(percentile(stats, 0.51)).toBe(3 * width);
      expect(percentile(stats, 1)).toBe(3 * width);
      // The last bin holds anything longer: a share that falls in it waited no longer than the longest.
      recordWait(stats, 500, 2);
      expect(percentile(stats, 0.8)).toBe(3 * width);
      expect(percentile(stats, 0.81)).toBe(500);
    }
  });
});
