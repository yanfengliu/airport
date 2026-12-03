// The rules of work in the library of behaviour (src/sim/behaviour/work/), each on a made-up scene
// of its own with made-up numbers, nothing of the airport: the shift an hour falls in and posts
// kept staffed through a day; a crew brought to the size the hour wants; who of a pool of workers
// takes a job; and wandering a beat. What the airport makes of them is held by its own tests
// (test/people.test.ts, test/restrooms.test.ts, test/sim.test.ts and others).
// Bound: the rules' bookkeeping, not where workers walk.

import { describe, expect, it } from 'vitest';
import { hourOfDay } from '../src/sim/behaviour/time/day.ts';
import { crewAt, resizeCrew } from '../src/sim/behaviour/work/crews.ts';
import { assignEarliest, nearestFree, type CrewJob } from '../src/sim/behaviour/work/dispatch.ts';
import { shiftOf, staffPosts, type Held } from '../src/sim/behaviour/work/shifts.ts';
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

  /** A small world of posts: who is present, who was sent off, and who was taken on, in turn. */
  function staffing(nobodyFor: string[] = []) {
    const posts = new Map<string, { desk: string } & Held>();
    const present = new Set<number>();
    const sent: number[] = [];
    let next = 0;
    const run = (wanted: string[], handover = false): void =>
      staffPosts(
        posts,
        new Map(wanted.map((desk) => [desk, { desk }])),
        handover,
        (person) => present.has(person),
        (post) => {
          sent.push(post.person);
          present.delete(post.person);
        },
        (want) => {
          if (nobodyFor.includes(want.desk)) return -1;
          present.add(next);
          return next++;
        },
      );
    const held = (): string => [...posts.values()].map((p) => `${p.desk}:${p.person}`).join(' ');
    return { posts, present, sent, run, held };
  }

  it('fills each post wanted, keeps its holder while it is wanted, and sends them off when it is not', () => {
    const s = staffing();
    s.run(['a', 'b']);
    expect(s.held()).toBe('a:0 b:1');
    s.run(['a', 'b']);
    expect(s.held()).toBe('a:0 b:1');
    // Post b closes: its holder goes; post c opens.
    s.run(['a', 'c']);
    expect(s.held()).toBe('a:0 c:2');
    expect(s.sent).toEqual([1]);
  });

  it('changes every hand at a handover, and fills a post whose holder has gone without sending anyone', () => {
    const s = staffing();
    s.run(['a', 'b']);
    s.run(['a', 'b'], true);
    expect(s.held()).toBe('a:2 b:3');
    expect(s.sent).toEqual([0, 1]);
    // The holder of a has gone of themself: nobody is sent, someone new takes it.
    s.present.delete(2);
    s.run(['a', 'b']);
    expect(s.held()).toBe('b:3 a:4');
    expect(s.sent).toEqual([0, 1]);
    // The holder of b has gone of themself before the next handover: only the holder still there is sent.
    s.present.delete(3);
    s.run(['a', 'b'], true);
    expect(s.held()).toBe('a:5 b:6');
    expect(s.sent).toEqual([0, 1, 4]);
  });

  it('leaves a post empty for want of anyone to take it, and tries again next time', () => {
    const nobody = ['b'];
    const s = staffing(nobody);
    s.run(['a', 'b']);
    expect(s.held()).toBe('a:0');
    nobody.length = 0;
    s.run(['a', 'b']);
    expect(s.held()).toBe('a:0 b:1');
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
