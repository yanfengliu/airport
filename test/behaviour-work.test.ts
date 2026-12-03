// The rules of work in the library of behaviour (src/sim/behaviour/work/), each on a made-up scene
// of its own with made-up numbers, nothing of the airport: the shift an hour falls in and posts
// handed over in person through a day; a crew brought to the size the hour wants; who of a pool of workers
// takes a job; and wandering a beat. What the airport makes of them is held by its own tests
// (test/people.test.ts, test/restrooms.test.ts, test/sim.test.ts and others).
// Bound: the rules' bookkeeping, not where workers walk.

import { describe, expect, it } from 'vitest';
import { hourOfDay } from '../src/sim/behaviour/time/day.ts';
import { crewAt, resizeCrew } from '../src/sim/behaviour/work/crews.ts';
import { assignEarliest, nearestFree, type CrewJob } from '../src/sim/behaviour/work/dispatch.ts';
import { keepPosts, shiftCount, shiftDue, shiftOf, shiftStart, type Duty, type Held } from '../src/sim/behaviour/work/shifts.ts';
import { wanderTo } from '../src/sim/behaviour/work/wander.ts';
import { Rng } from '../src/sim/rng.ts';

describe('shifts and posts', () => {
  it('cuts the day into shifts from the hour they start', () => {
    // Three of eight hours from 6 o'clock: 6 to 14, 14 to 22, 22 to 6.
    expect([6, 13.99, 14, 21.99, 22, 23.5, 0, 5.99].map((h) => shiftOf(h, 6, 8))).toEqual([0, 0, 1, 1, 2, 2, 2, 2]);
    // Two of twelve from 7.
    expect([7, 18.99, 19, 6.99].map((h) => shiftOf(h, 7, 12))).toEqual([0, 0, 1, 1]);
    // An hour outside the day is taken round the clock, as is one from a time before the clock's first midnight.
    expect([-2, -20, -30, 30, 46, hourOfDay(-72000)].map((h) => shiftOf(h, 6, 8))).toEqual([2, 2, 1, 0, 2, 2]);
  });

  it('counts the shifts begun since the clock started, telling the same shift of one day from the next', () => {
    const h = 3600;
    expect([6 * h, 14 * h - 0.5, 14 * h, 22 * h, 30 * h, 0, -3 * h].map((t) => shiftCount(t, 6, 8))).toEqual([0, 0, 1, 2, 3, -1, -2]);
    // The same shift of the day as shiftOf, round the clock.
    for (let t = -86_400; t < 3 * 86_400; t += 1800) expect((((shiftCount(t, 6, 8) % 3) + 3) % 3)).toBe(shiftOf(hourOfDay(t), 6, 8));
  });

  it('tells when a shift begins, and which shift a post is due for when its relief is a lead away', () => {
    const h = 3600;
    expect([0, 1, 2, -1].map((n) => shiftStart(n, 6, 8) / h)).toEqual([6, 14, 22, -2]);
    for (const n of [-2, 0, 1, 5]) {
      expect(shiftCount(shiftStart(n, 6, 8), 6, 8)).toBe(n);
      expect(shiftCount(shiftStart(n, 6, 8) - 0.5, 6, 8)).toBe(n - 1);
    }
    // At 13:40, a relief 25 minutes away is due for the 14:00 shift; one 15 minutes away not yet,
    // and one exactly 20 minutes away is due, getting there as it begins.
    const t = 13 * h + 40 * 60;
    expect([25, 15, 20].map((m) => shiftDue(t, m * 60, 6, 8))).toEqual([1, 0, 1]);
    // No lead is the shift under way; and so is a lead below nothing, never one gone: at 14:10, the
    // 14:00 shift, not the 06:00 one.
    expect(shiftDue(t, 0, 6, 8)).toBe(0);
    expect(shiftDue(14 * h + 10 * 60, -3 * h, 6, 8)).toBe(1);
  });

  /**
   * A small world of posts: who is about, the post each has come to, the posts whose work is not
   * done, the shift each is due for where it is not the one under way, and, in turn, who was
   * brought to which post and who released from which, and why.
   */
  function staffing() {
    const posts = new Map<string, Held<number>>();
    const about = new Set<number>();
    const at = new Map<number, string>();
    const busy = new Set<string>();
    const nobodyFor = new Set<string>();
    const dueFor = new Map<string, number>();
    const log: string[] = [];
    let next = 0;
    let shift = 0;
    const duty: Duty<string, { desk: string }, number> = {
      present: (person) => about.has(person),
      atPost: (person, post) => at.get(person) === post,
      done: (post) => !busy.has(post),
      shift: (post, want) => {
        expect(want.desk).toBe(post);
        return dueFor.get(post) ?? shift;
      },
      bring: (post, want, why) => {
        expect(want.desk).toBe(post);
        if (nobodyFor.has(post)) return null;
        about.add(next);
        log.push(`bring ${next} to ${post} to ${why}`);
        return next++;
      },
      release: (person, post, why) => {
        about.delete(person);
        at.delete(person);
        log.push(`release ${person} from ${post}, ${why}`);
      },
    };
    /** Keep the posts wanted, in shift `now`. */
    const run = (wanted: string[], now: number): void => {
      shift = now;
      keepPosts(posts, new Map(wanted.map((desk) => [desk, { desk }])), duty);
    };
    const held = (): string => [...posts].map(([post, h]) => `${post}:${h.holder}${h.relief === null ? '' : `<${h.relief}`}@${h.shift}`).join(' ');
    /** What was logged since the last look. */
    let seen = 0;
    const news = (): string[] => log.slice(seen, (seen = log.length));
    return { posts, about, at, busy, nobodyFor, dueFor, run, held, news };
  }

  it('brings someone for each post wanted, in the order wanted, and holds it for them on their way and once there', () => {
    const s = staffing();
    s.run(['a', 'b'], 0);
    expect(s.news()).toEqual(['bring 0 to a to fill', 'bring 1 to b to fill']);
    expect(s.held()).toBe('a:0@0 b:1@0');
    s.run(['a', 'b'], 0);
    s.at.set(0, 'a');
    s.run(['a', 'b'], 0);
    expect(s.news()).toEqual([]);
    expect(s.held()).toBe('a:0@0 b:1@0');
  });

  it('hands a post over in person at a change of shift: the holder goes only once the relief is at the post', () => {
    const s = staffing();
    s.run(['a', 'b'], 0);
    s.at.set(0, 'a').set(1, 'b');
    s.news();
    s.run(['a', 'b'], 1);
    expect(s.news()).toEqual(['bring 2 to a to relieve', 'bring 3 to b to relieve']);
    expect(s.held()).toBe('a:0<2@0 b:1<3@0');
    // On their way, nothing changes hands, and nobody more is brought.
    s.run(['a', 'b'], 1);
    expect(s.news()).toEqual([]);
    s.at.set(2, 'a');
    s.run(['a', 'b'], 1);
    expect(s.news()).toEqual(['release 0 from a, relieved']);
    expect(s.held()).toBe('a:2@1 b:1<3@0');
    // A relief who goes before getting there is forgotten, and another brought.
    s.about.delete(3);
    s.run(['a', 'b'], 1);
    expect(s.news()).toEqual(['bring 4 to b to relieve']);
    expect(s.held()).toBe('a:2@1 b:1<4@0');
  });

  it('brings each post\'s relief as early as its own lead asks, and never relieves a holder come for a later shift', () => {
    const s = staffing();
    s.run(['a', 'b'], 0);
    s.at.set(0, 'a').set(1, 'b');
    s.news();
    // b's relief has further to come, so b is due for the next shift while a is not yet.
    s.dueFor.set('b', 1);
    s.run(['a', 'b'], 0);
    expect(s.news()).toEqual(['bring 2 to b to relieve']);
    s.at.set(2, 'b');
    s.run(['a', 'b'], 0);
    expect(s.news()).toEqual(['release 1 from b, relieved']);
    expect(s.held()).toBe('a:0@0 b:2@1');
    // The next shift begins: a's relief is brought now, and b, held for it already, keeps its holder.
    s.dueFor.clear();
    s.run(['a', 'b'], 1);
    expect(s.news()).toEqual(['bring 3 to a to relieve']);
    expect(s.held()).toBe('a:0<3@0 b:2@1');
    // A post filled while due for a later shift is held for that one, and its holder not relieved
    // when the shift under way is still the one before it.
    s.dueFor.set('c', 2);
    s.run(['a', 'b', 'c'], 1);
    expect(s.news()).toEqual(['bring 4 to c to fill']);
    s.dueFor.clear();
    s.run(['a', 'b', 'c'], 1);
    expect(s.news()).toEqual([]);
    expect(s.held()).toBe('a:0<3@0 b:2@1 c:4@2');
  });

  it('leaves a post no longer wanted once its work is done, sending back a relief on the way', () => {
    const s = staffing();
    s.run(['a', 'b'], 0);
    s.run(['a', 'b'], 1);
    s.news();
    s.busy.add('b');
    s.run(['a'], 1);
    expect(s.news()).toEqual(['release 3 from b, unwanted']);
    expect(s.held()).toBe('a:0<2@0 b:1@0');
    s.run(['a'], 1);
    expect(s.news()).toEqual([]);
    s.busy.delete('b');
    s.run(['a'], 1);
    expect(s.news()).toEqual(['release 1 from b, unwanted']);
    expect(s.held()).toBe('a:0<2@0');
  });

  it('gives a post whose holder has gone to the relief on the way, or, with none, to someone brought afresh', () => {
    const s = staffing();
    s.run(['a', 'b'], 0);
    s.run(['a', 'b'], 1);
    s.news();
    // The holder of a goes with its relief on the way: the relief holds it, for this shift.
    s.about.delete(0);
    // The holder of b goes, and so does its relief: b is filled afresh, for this shift.
    s.about.delete(1);
    s.about.delete(3);
    s.run(['a', 'b'], 1);
    expect(s.news()).toEqual(['bring 4 to b to fill']);
    expect(s.held()).toBe('a:2@1 b:4@1');
  });

  it('leaves a post empty for want of anyone to bring, and asks again at the next call', () => {
    const s = staffing();
    s.nobodyFor.add('b');
    s.run(['a', 'b'], 0);
    expect(s.held()).toBe('a:0@0');
    s.run(['a', 'b'], 1);
    expect(s.held()).toBe('a:0<1@0');
    s.nobodyFor.clear();
    s.run(['a', 'b'], 1);
    expect(s.held()).toBe('a:0<1@0 b:2@1');
  });
});

describe('a crew sized by the hour', () => {
  it('works a day crew between the hours and a night crew outside them', () => {
    expect([4, 5, 5.01, 12, 22.99, 23, 23.5].map((h) => crewAt({ from: 5, to: 23, day: 30, night: 10 }, h))).toEqual([10, 10, 30, 30, 30, 10, 10]);
    // Hours that run round midnight.
    expect([21, 22, 22.5, 3, 5.99, 6, 12].map((h) => crewAt({ from: 22, to: 6, day: 8, night: 3 }, h))).toEqual([3, 3, 8, 8, 8, 3, 3]);
  });

  it('sends home the last taken on who is not busy, never one who is, and takes on until it has enough', () => {
    const crew = [10, 11, 12, 13, 14];
    const busy = new Set([14, 12]);
    const sent: number[] = [];
    resizeCrew(crew, 2, (p) => busy.has(p), (p) => sent.push(p), () => -1);
    expect(sent).toEqual([13, 11, 10]);
    expect(crew).toEqual([12, 14]);
    // All busy: nobody more goes, though there are too many.
    resizeCrew(crew, 1, (p) => busy.has(p), (p) => sent.push(p), () => -1);
    expect(crew).toEqual([12, 14]);
    let next = 20;
    resizeCrew(crew, 4, () => false, () => {}, () => next++);
    expect(crew).toEqual([12, 14, 20, 21]);
    // Nobody to take on: as many as there are.
    resizeCrew(crew, 6, () => false, () => {}, () => (next < 23 ? next++ : -1));
    expect(crew).toEqual([12, 14, 20, 21, 22]);
  });
});

describe('who takes a job', () => {
  it('sends the nearest free worker, the first of any as near, and nobody when none is free', () => {
    const at = new Map([[1, 30], [2, 10], [3, 5], [4, 10]]);
    expect(nearestFree([1, 2, 3, 4], () => true, (w) => at.get(w)!)).toBe(3);
    expect(nearestFree([1, 2, 3, 4], (w) => w !== 3, (w) => at.get(w)!)).toBe(2);
    expect(nearestFree([1, 2, 3, 4], () => false, (w) => at.get(w)!)).toBe(-1);
  });

  it('gives each job of a pool to the crew free soonest, starting when both are ready, the crew free again after the way on', () => {
    const freeAt = [-Infinity, -Infinity];
    const job = (requestedAt: number, duration: number): CrewJob => ({ requestedAt, duration, crew: null, startsAt: Infinity, endsAt: Infinity });
    const jobs = [job(0, 100), job(10, 100), job(20, 50), job(500, 10)];
    for (const j of jobs) assignEarliest(freeAt, j, 30);
    // The first two to a crew each at once; the third waits for the first crew, free at 130 with its way on.
    expect(jobs.map((j) => [j.crew, j.startsAt, j.endsAt])).toEqual([[0, 0, 100], [1, 10, 110], [0, 130, 180], [1, 500, 510]]);
    expect(freeAt).toEqual([210, 540]);
    // A pool of no crews is a mistake, not a job that waits for ever.
    expect(() => assignEarliest([], job(0, 10), 30)).toThrow();
  });
});

describe('wandering a beat', () => {
  it('goes to one of the places at random and stays a whole number of seconds between the bounds, two draws', () => {
    const [rng, twin] = [new Rng(5), new Rng(5)];
    const places = ['north', 'south', 'east', 'west'];
    const seen = new Set<string>();
    for (let i = 0; i < 400; i += 1) {
      const { to, stay } = wanderTo(places, [40, 200], rng);
      expect(to).toBe(twin.pick(places));
      expect(stay).toBe(Math.round(twin.range(40, 200)));
      expect(stay >= 40 && stay <= 200 && Number.isInteger(stay)).toBe(true);
      seen.add(to);
    }
    expect(seen.size).toBe(4);
    expect(rng.next()).toBe(twin.next());
    // Nowhere to go is a mistake, not a draw.
    expect(() => wanderTo([], [40, 200], rng)).toThrow();
    expect(rng.next()).toBe(twin.next());
  });
});
