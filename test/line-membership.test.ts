// The line People says each person is in is the line that has them, and they are in no other.
// test/service-line-states.test.ts checks every state a ServiceQueue can reach, but assumes the
// queue's contract: nobody joins a line they are already in or being served at, and nobody leaves
// a line without its knowing. People keeps that contract through its scripts (joining, being
// called, being served, scripts rewritten midway, people leaving the airport). This checks it
// after every step of a busy morning hour of the real airport: everyone waiting in a line or at
// one of its desks is still in the airport, is there once and in no other line, is the one People
// has there, and is waiting or being served rather than off doing something else; and everyone
// People has in a line is in it. Bound: one seed and one hour; the contract, not how lines move.

import { describe, expect, it } from 'vitest';
import { NOT_YET } from '../src/sim/airside/flights.ts';
import { Sim } from '../src/sim/sim.ts';
import { ACT } from '../src/sim/terminal/people.ts';
import type { ServiceQueue } from '../src/sim/terminal/queue.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();

const clock = (t: number): string => {
  const s = ((t % 86_400) + 86_400) % 86_400;
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};

describe('who People has in each line', () => {
  it('is who each line has, once each and in one line only, at every step of a busy morning hour', () => {
    const sim = new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true });
    const t = sim.terminals!;
    const people = t.people;
    // People numbers its lines as the terminals make them; each is a place's line.
    const lines: ServiceQueue[] = [];
    for (let q = 0; q < t.queues.size; q += 1) lines.push(people.queueAt(q));
    const placeOf = new Map<ServiceQueue, number>();
    for (const [placeId, queue] of t.queues) placeOf.set(queue, placeId);
    const places = new Map(t.plan.places.map((p) => [p.id, p]));
    const kindOf = (q: number): string => places.get(placeOf.get(lines[q]) ?? -1)?.kind ?? 'unknown';
    const lineName = (q: number): string => {
      const place = places.get(placeOf.get(lines[q]) ?? -1);
      return place ? `line ${q} (${place.kind} ${place.name || place.id})` : `line ${q}`;
    };
    const who = (p: number): string => `person ${p} (serial ${people.serial[p]})`;
    const activity = (act: number): string => Object.entries(ACT).find(([, value]) => value === act)?.[0] ?? `activity ${act}`;

    const problems: string[] = [];
    // What happened, so that the check is seen to have had something to check.
    const seen = { waiting: 0, atDesk: 0, called: 0, served: 0, leftUnserved: 0 };
    const kinds = new Set<string>();
    const used = new Set<number>();
    // Where each person was at the last step and is now: a line's number or -1, and whether at one of its desks.
    let was = new Int32Array(people.capacity).fill(-1);
    let wasAtDesk = new Uint8Array(people.capacity);
    let where = new Int32Array(people.capacity).fill(-1);
    let atDesk = new Uint8Array(people.capacity);
    const steps = Math.round(3600 / 0.5);
    let cancelled = 0;
    for (let step = 0; step < steps && problems.length < 5; step += 1) {
      // Nobody leaves a line unserved in an ordinary hour; people do when their flight never comes.
      // Halfway through, three flights with passengers waiting in lines are made four hours late
      // with no aircraft, and the terminals send their passengers home from wherever they are, as
      // test/boarding-admission.test.ts has them do.
      if (step === steps / 2) {
        const partiesOf = t['partiesOf'];
        for (const visit of sim.airside.book.visits.values()) {
          if (cancelled === 3) break;
          if (visit.onBlockAt !== NOT_YET || visit.doorsClosed || t['boarding'].has(visit.id)) continue;
          const queued = [...(partiesOf.get(visit.id) ?? [])].filter((p) => people.queue[p] >= 0).length;
          if (queued < 2) continue;
          visit.std = sim.time - 4 * 3600 - 1;
          cancelled += 1;
        }
      }
      sim.step();
      const now = clock(sim.time);
      const high = people.high;
      where.fill(-1, 0, high);
      atDesk.fill(0, 0, high);
      const place = (p: number, q: number, desk: boolean): void => {
        const at = `${desk ? 'at a desk of' : 'waiting in'} ${lineName(q)}`;
        if (!people.alive[p]) problems.push(`${now}: ${who(p)} is ${at} but is no longer in the airport`);
        else if (where[p] >= 0) problems.push(`${now}: ${who(p)} is ${at} and also ${atDesk[p] ? 'at a desk of' : 'waiting in'} ${lineName(where[p])}`);
        else if (people.queue[p] !== q) problems.push(`${now}: ${who(p)} is ${at}, but People has them in ${people.queue[p] < 0 ? 'no line' : lineName(people.queue[p])}`);
        else if (people.act[p] !== (desk ? ACT.served : ACT.queued)) problems.push(`${now}: ${who(p)} is ${at} but is doing something else (${activity(people.act[p])})`);
        where[p] = q;
        atDesk[p] = desk ? 1 : 0;
      };
      lines.forEach((line, q) => {
        for (const p of line.line) {
          place(p, q, false);
          seen.waiting += 1;
          used.add(q);
          kinds.add(kindOf(q));
        }
        for (const s of line.servers) {
          if (s.serving < 0) continue;
          place(s.serving, q, true);
          seen.atDesk += 1;
        }
      });
      for (let p = 0; p < high; p += 1) {
        const q = people.queue[p];
        if (people.alive[p] && q >= 0 && where[p] !== q) problems.push(`${now}: People has ${who(p)} in ${lineName(q)}, but ${where[p] < 0 ? 'no line has them' : `${lineName(where[p])} has them`}`);
        if (was[p] >= 0 && where[p] < 0) {
          if (wasAtDesk[p]) seen.served += 1;
          else seen.leftUnserved += 1;
        }
        if (atDesk[p] && !wasAtDesk[p] && was[p] === where[p]) seen.called += 1;
      }
      [was, where] = [where, was];
      [wasAtDesk, atDesk] = [atDesk, wasAtDesk];
    }
    expect(problems.length ? `${problems.length} broken by the time the run stopped; the first:\n${problems.slice(0, 5).join('\n')}` : '').toBe('');
    expect(cancelled).toBe(3);
    // Every kind of line had people waiting, called, served and leaving unserved: scripts rewritten or people gone.
    expect([...kinds].sort()).toEqual(['checkin', 'checkpoint', 'customs', 'holdroom']);
    expect(used.size).toBeGreaterThan(30);
    expect(seen.called).toBeGreaterThan(1000);
    expect(seen.served).toBeGreaterThan(1000);
    expect(seen.leftUnserved).toBeGreaterThan(10);
  });
});
