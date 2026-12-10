// The rules a service line keeps (check-in desks, security lanes, passport booths, a gate's
// podium), checked against a line in every state a small one can reach: the library's own
// (src/sim/behaviour/lines/line.ts, test/behaviour-lines.test.ts) or the airport's, roped
// (src/sim/terminal/queue.ts, test/service-line-states.test.ts). People join, give up, are called
// away from a desk and come back; desks open and close, in the order they stand in or in another
// they are given; service takes one tick or two; someone finishing may join the same line again
// from inside the line's own callback, as `People.next` can when a script's next step is that
// line. Every one of those, in every order, until no state is left unseen.
//
// The rules keep their own account of who should be where, written from what a line is for rather
// than from how ServiceQueue does it, and the queue must agree with it after everything that
// happens. A broken rule fails with the shortest story that breaks it.
//
// Bound: the line's order, its desks and their callbacks. Not where people stand, how they walk
// to a desk, or whether they reach it before their service is counted: People does that, and
// service starts when someone is called, wherever they are
// (docs/work/1_physical-counter-queues/plan.md). The queue's contract, that nobody joins a line
// they are already in or being served at, is assumed here; test/line-membership.test.ts checks
// that People keeps it through a busy hour of the real airport.

import type { ServiceLine } from '../../src/sim/behaviour/lines/line.ts';
import { explore, type Explored, type System } from './explore.ts';

export interface LineSize {
  people: number;
  desks: number;
  /** The order the desks open in, the first to open first (`ServiceLine.openInOrder`); unless given, the order they stand in. */
  order?: readonly number[];
}

/** What an exploration must reach, so that a rule cannot pass for want of the case that breaks it. */
export const SITUATIONS = [
  'a closed desk finished its last customer',
  'a desk closed while serving',
  'called away from a desk',
  'called with others behind',
  'came late to the desk',
  'every desk busy with people waiting',
  'everyone waiting at once',
  'finished and joined again at once',
  'left a line they were not in',
  'someone behind gave up',
  'the longest waiting gave up',
];

/** Ticks a service may take, timed from the call. */
const TIMES = [1, 2] as const;

type Action =
  | { kind: 'join'; person: number }
  | { kind: 'leave'; person: number }
  | { kind: 'open'; desks: number }
  /** Someone called reaches their desk. */
  | { kind: 'arrive'; person: number }
  /** The clock moves on a tick and the line with it: the service time of each person called, in turn, and whether each person finishing joins again at once. */
  | { kind: 'tick'; times: readonly number[]; again: readonly boolean[] };

interface World {
  queue: ServiceLine;
  now: number;
  /** Who should be waiting, longest first, and since when. */
  waiting: number[];
  since: Map<number, number>;
  /** Who each desk should be serving, how long their service takes, whether they have reached the desk, and when they may finish; or null for nobody. */
  desks: ({ person: number; takes: number; arrived: boolean; due: number } | null)[];
  open: boolean[];
  called: number;
  finished: number;
  /** Emptying the line to check it can be, rather than exploring: what happens then is not counted as reached. */
  draining: boolean;
  story: string[] | null;
}

const name = (person: number | undefined): string => (person === undefined || person < 0 ? 'nobody' : String.fromCharCode(65 + person));
const names = (people: readonly number[]): string => (people.length ? people.map(name).join(', ') : 'nobody');

function rule(holds: boolean, broken: () => string): void {
  if (!holds) throw new Error(broken());
}

/** Explore every state a line of `people` people at `desks` desks, made by `make`, can reach; throws a Counterexample on a broken rule. */
export function exploreServiceLine(size: LineSize, make: (desks: number) => ServiceLine): { explored: Explored; reached: string[] } {
  const reached = new Set<string>();
  const everyone = Array.from({ length: size.people }, (_, i) => i);
  // Where each desk comes in the order the desks open in: the first so many of it are open.
  const rank = Array.from({ length: size.desks }, (_, i) => i);
  size.order?.forEach((desk, k) => {
    rank[desk] = k;
  });

  const tell = (w: World, line: string): void => {
    w.story?.push(line);
  };

  // A situation the exploration reached, so a test can tell it went where it should.
  const note = (w: World, situation: string): void => {
    if (!w.draining) reached.add(situation);
  };

  const ordered = (queue: ServiceLine): ServiceLine => {
    if (size.order) queue.openInOrder(size.order);
    return queue;
  };

  const inLine = (w: World, person: number): boolean => w.waiting.includes(person) || w.desks.some((d) => d?.person === person);

  const join = (w: World, person: number): void => {
    w.queue.join(person, w.now);
    w.waiting.push(person);
    w.since.set(person, w.now);
  };

  // The queue agrees with the rules' account, all of it, after everything that happens.
  const agree = (w: World): void => {
    const q = w.queue;
    rule(q.line.length === w.waiting.length && q.line.every((p, i) => p === w.waiting[i]), () => `the line is ${names(q.line)}, longest waiting first, but should be ${names(w.waiting)}`);
    q.servers.forEach((s, i) => {
      const d = w.desks[i];
      rule(s.open === w.open[i], () => `desk ${i + 1} is ${s.open ? 'open' : 'closed'} but should be ${w.open[i] ? 'open' : 'closed'}`);
      rule(s.serving === (d ? d.person : -1), () => `desk ${i + 1} is serving ${name(s.serving)} but should be serving ${name(d?.person)}`);
      if (d) rule(s.until === d.due && s.arrived === d.arrived, () => `desk ${i + 1} will finish ${name(d.person)} at tick ${s.until}, ${s.arrived ? 'there' : 'not yet there'}, not at tick ${d.due}, ${d.arrived ? 'there' : 'not yet there'}`);
    });
    const placed = [...q.line, ...q.servers.filter((s) => s.serving >= 0).map((s) => s.serving)];
    rule(new Set(placed).size === placed.length, () => `someone is in two places at once: ${names(placed)}`);
    const busy = w.desks.filter(Boolean).length;
    rule(q.size === w.waiting.length + busy, () => `the queue counts ${q.size} people, not the ${w.waiting.length + busy} waiting or being served`);
    const listed = q.waiting(w.now);
    rule(listed.length === w.waiting.length && listed.every((l, i) => l.person === w.waiting[i] && l.waited === w.now - w.since.get(l.person)!), () => `waiting() lists ${listed.map((l) => `${name(l.person)} for ${l.waited}`).join(', ') || 'nobody'}`);
    rule(q.totalServed === w.called, () => `the queue counts ${q.totalServed} people called, not ${w.called}`);
    const served = q.servers.reduce((n, s) => n + s.served, 0);
    rule(served === w.finished, () => `the desks count ${served} people served, not ${w.finished}`);
    if (busy === w.desks.length && w.waiting.length) note(w, 'every desk busy with people waiting');
  };

  const apply = (w: World, a: Action): void => {
    switch (a.kind) {
      case 'join': {
        tell(w, `${name(a.person)} joins the line`);
        join(w, a.person);
        if (w.waiting.length === size.people) note(w, 'everyone waiting at once');
        break;
      }
      case 'leave': {
        tell(w, `${name(a.person)} leaves`);
        const at = w.waiting.indexOf(a.person);
        const desk = w.desks.findIndex((d) => d?.person === a.person);
        w.queue.leave(a.person);
        if (at >= 0) {
          w.waiting.splice(at, 1);
          w.since.delete(a.person);
          note(w, at === 0 ? 'the longest waiting gave up' : 'someone behind gave up');
        }
        if (desk >= 0) {
          w.desks[desk] = null;
          note(w, 'called away from a desk');
        }
        if (at < 0 && desk < 0) note(w, 'left a line they were not in');
        break;
      }
      case 'arrive': {
        tell(w, `${name(a.person)} reaches their desk`);
        const d = w.desks.find((k) => k?.person === a.person);
        w.queue.arrive(a.person, w.now);
        if (d && !d.arrived) {
          d.arrived = true;
          if (w.now + d.takes * w.queue.terms.atDesk > d.due) note(w, 'came late to the desk');
          d.due = Math.max(d.due, w.now + d.takes * w.queue.terms.atDesk);
        }
        break;
      }
      case 'open': {
        tell(w, a.desks === 0 ? 'every desk is closed' : a.desks === size.desks ? 'every desk is open' : `the first ${a.desks === 1 ? 'desk is' : `${a.desks} desks are`} open${size.order ? ` in the order they open in, ${size.order.slice(0, a.desks).map((d) => d + 1).join(' and ')}` : ''}, the rest closed`);
        w.queue.setOpen(a.desks);
        w.open = w.open.map((_, i) => rank[i] < a.desks);
        if (w.desks.some((d, i) => d && !w.open[i])) note(w, 'a desk closed while serving');
        break;
      }
      case 'tick': {
        w.now += 1;
        const now = w.now;
        tell(w, `tick ${now}`);
        let calls = 0;
        let finishes = 0;
        let asked: { person: number; time: number } | null = null;
        const cameBack = new Set<number>();
        w.queue.step(
          now,
          (person) => {
            rule(calls < a.times.length, () => `more people called in one tick than desks could take`);
            asked = { person, time: a.times[calls] };
            calls += 1;
            return asked.time;
          },
          (person, desk, waited) => {
            tell(w, `  desk ${desk + 1} calls ${name(person)}, who will take ${asked?.time} tick${asked?.time === 1 ? '' : 's'}`);
            rule(asked?.person === person, () => `desk ${desk + 1} called ${name(person)} without asking how long they would take`);
            rule(w.waiting.length > 0, () => `desk ${desk + 1} called ${name(person)}, but nobody was waiting`);
            rule(w.waiting[0] === person, () => `desk ${desk + 1} called ${name(person)}, but ${name(w.waiting[0])} had waited longest`);
            rule(w.open[desk], () => `desk ${desk + 1} is closed but called ${name(person)}`);
            rule(w.desks[desk] === null, () => `desk ${desk + 1} called ${name(person)} while still serving ${name(w.desks[desk]?.person)}`);
            rule(waited === now - w.since.get(person)!, () => `${name(person)} is said to have waited ${waited} ticks, not ${now - w.since.get(person)!}`);
            rule(w.queue.servers[desk].serving === person && !w.queue.line.includes(person), () => `${name(person)} is called to desk ${desk + 1} but the queue does not have them there`);
            if (w.waiting.length > 1) note(w, 'called with others behind');
            w.waiting.shift();
            w.since.delete(person);
            w.desks[desk] = { person, takes: asked!.time, arrived: false, due: now + asked!.time };
            w.called += 1;
            asked = null;
          },
          (person, desk) => {
            const d = w.desks[desk];
            const again = a.again[finishes] ?? false;
            finishes += 1;
            tell(w, `  desk ${desk + 1} finishes ${name(person)}${again ? ', who joins the line again at once' : ''}`);
            rule(d !== null && d.person === person, () => `desk ${desk + 1} finished ${name(person)}, who was not being served there`);
            rule(d!.arrived, () => `desk ${desk + 1} finished ${name(person)}, who had not reached it`);
            rule(now >= d!.due, () => `desk ${desk + 1} finished ${name(person)} at tick ${now}, before tick ${d!.due}`);
            if (!w.open[desk]) note(w, 'a closed desk finished its last customer');
            w.desks[desk] = null;
            w.finished += 1;
            if (again) {
              join(w, person);
              cameBack.add(person);
              note(w, 'finished and joined again at once');
            }
          },
        );
        w.desks.forEach((d, i) => rule(!d || !d.arrived || d.due > now, () => `desk ${i + 1} has not finished ${name(d!.person)}, there and due at tick ${d!.due}`));
        // Somebody who joins from inside the step's own callback may wait for the next tick; nobody else waits beside a free open desk.
        const free = w.desks.findIndex((d, i) => w.open[i] && !d);
        const left = w.waiting.find((p) => !cameBack.has(p));
        rule(free < 0 || left === undefined, () => `desk ${free + 1} is open and free while ${name(left)} waits`);
        break;
      }
    }
    agree(w);
  };

  const system: System<World, Action> = {
    start: (telling) => ({
      queue: ordered(make(size.desks)),
      now: 0,
      waiting: [],
      since: new Map(),
      desks: Array.from({ length: size.desks }, () => null),
      open: Array.from({ length: size.desks }, () => false),
      called: 0,
      finished: 0,
      draining: false,
      story: telling ? [] : null,
    }),
    actions: (w) => {
      const out: Action[] = [];
      for (const person of everyone) if (!inLine(w, person)) out.push({ kind: 'join', person });
      for (const person of everyone) out.push({ kind: 'leave', person });
      const open = w.open.filter(Boolean).length;
      for (let desks = 0; desks <= size.desks; desks += 1) if (desks !== open) out.push({ kind: 'open', desks });
      for (const d of w.desks) if (d && !d.arrived) out.push({ kind: 'arrive', person: d.person });
      // As many choices as the tick can use: a call for each open desk, while there are people to
      // call, those finishing included; a choice for each busy desk, which may finish.
      const busy = w.desks.filter(Boolean).length;
      const callable = Math.min(open, w.waiting.length + busy);
      for (const times of choices(TIMES, callable)) for (const again of choices([false, true], busy)) out.push({ kind: 'tick', times, again });
      return out;
    },
    apply,
    key: (w) => JSON.stringify([w.queue.line, w.queue.servers.map((s) => (s.serving < 0 ? [s.open] : [s.open, s.serving, s.arrived, s.takes, Math.max(0, s.until - w.now)]))]),
    // From any state, with a desk open and nobody else coming, everyone is served and the line empties.
    check: (w) => {
      const present = everyone.filter((p) => inLine(w, p));
      if (!present.length) return;
      w.draining = true;
      tell(w, 'nobody else comes, and a desk stays open:');
      if (!w.open.some(Boolean)) apply(w, { kind: 'open', desks: 1 });
      const limit = 2 * present.length + 2;
      const quick = { kind: 'tick', times: Array.from({ length: size.desks }, () => 1), again: [] } as const;
      // Each person called comes straight to their desk.
      for (let t = 0; t < limit && present.some((p) => inLine(w, p)); t += 1) {
        for (const d of w.desks) if (d && !d.arrived) apply(w, { kind: 'arrive', person: d.person });
        apply(w, quick);
      }
      const stuck = present.filter((p) => inLine(w, p));
      rule(!stuck.length, () => `with a desk open and nobody else coming, ${names(stuck)} still had not been served after ${limit} ticks`);
    },
    story: (w) => w.story ?? [],
  };
  const explored = explore(system);
  return { explored, reached: [...reached].sort() };
}

/** Every list of `length` picks from `options`. */
function choices<T>(options: readonly T[], length: number): T[][] {
  let out: T[][] = [[]];
  for (let i = 0; i < length; i += 1) out = out.flatMap((head) => options.map((o) => [...head, o]));
  return out;
}
