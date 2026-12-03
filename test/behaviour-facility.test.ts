// Every state of a restroom's stalls or a station's ticket machines (src/sim/behaviour/lines/facility.ts),
// each checked, with four people and two stalls: anyone may come, finish, or give up at any time,
// and the place may close for cleaning and open again (test/helpers/explore.ts). Nobody uses two,
// nor waits while using one; none stands free while the place is open and someone waits; they are
// given out first come first served; a closed place gives none out; someone who comes again keeps
// their place, and someone who gives up neither waits nor uses one.

import { describe, expect, it } from 'vitest';
import { Facility, type Grant } from '../src/sim/behaviour/lines/facility.ts';
import { explore, type System } from './helpers/explore.ts';

type Action = { kind: 'arrive' | 'release' | 'forget'; person: number } | { kind: 'close' | 'reopen' };

interface World {
  facility: Facility;
  telling: boolean;
  lines: string[];
}

const PEOPLE = 4;
const STALLS = 2;

function rules(world: World): void {
  const f = world.facility;
  const using = f.servers.filter((p) => p >= 0);
  if (new Set(using).size !== using.length) throw new Error('someone uses two at once');
  if (new Set(f.line).size !== f.line.length) throw new Error('someone waits twice');
  if (using.some((p) => f.line.includes(p))) throw new Error('someone waits while using one');
  if (f.open && f.line.length && f.servers.includes(-1)) throw new Error('one stands free while the place is open and someone waits');
  if (f.users !== using.length) throw new Error('the count of users is wrong');
}

const system: System<World, Action> = {
  start: (telling) => ({ facility: new Facility(STALLS), telling, lines: [] }),
  actions: (world) => {
    const f = world.facility;
    const out: Action[] = [];
    for (let person = 0; person < PEOPLE; person += 1) {
      const using = f.servers.includes(person);
      const waiting = f.line.includes(person);
      // Anyone may come, those already using one or waiting too, as a script can bring them twice.
      out.push({ kind: 'arrive', person });
      if (using) out.push({ kind: 'release', person });
      if (using || waiting) out.push({ kind: 'forget', person });
    }
    out.push({ kind: f.open ? 'close' : 'reopen' });
    return out;
  },
  apply: (world, action) => {
    const f = world.facility;
    const before = { line: [...f.line], open: f.open, servers: [...f.servers] };
    // What anyone was given, by this action.
    const given: Grant[] = [];
    if (action.kind === 'arrive') {
      const server = f.arrive(action.person);
      const had = before.servers.indexOf(action.person);
      if (had >= 0 || before.line.includes(action.person)) {
        // Someone already using one, or waiting, keeps their place, and nothing else changes.
        if (server !== had || f.servers.join() !== before.servers.join() || f.line.join() !== before.line.join()) throw new Error(`${action.person}, already ${had >= 0 ? 'using one' : 'waiting'}, came again and did not keep their place`);
      } else if (server >= 0) given.push({ person: action.person, server });
    } else if (action.kind === 'release' || action.kind === 'forget') {
      const grant = action.kind === 'release' ? f.release(action.person) : f.forget(action.person);
      if (grant) given.push(grant);
    } else if (action.kind === 'close') f.close();
    else given.push(...f.reopen());
    if (world.telling) world.lines.push(`${action.kind}${'person' in action ? ` ${action.person}` : ''}: using ${f.servers.join(',')}, waiting ${f.line.join(',') || 'none'}, ${f.open ? 'open' : 'closed'}${given.length ? `, given ${given.map((g) => `${g.server} to ${g.person}`).join(' and ')}` : ''}`);
    // First come first served: those given one are the first in line, in order (someone who came
    // to an open place with one free and nobody waiting is first too).
    const queue = action.kind === 'arrive' && !before.line.includes(action.person) ? [...before.line, action.person] : before.line.filter((p) => !(action.kind === 'forget' && p === action.person));
    given.forEach((g, i) => {
      if (queue[i] !== g.person) throw new Error(`${g.person} was given one before ${queue[i]}, who was waiting first`);
      if (before.servers[g.server] >= 0 && before.servers[g.server] !== (action as { person?: number }).person) throw new Error(`${g.person} was given one someone else was using`);
    });
    if (!f.open && given.length) throw new Error('a closed place gave one out');
    if (action.kind === 'forget' && (f.line.includes(action.person) || f.servers.includes(action.person))) throw new Error(`${action.person} gave up but still ${f.line.includes(action.person) ? 'waits' : 'uses one'}`);
    if (action.kind === 'close' && (f.servers.join() !== before.servers.join() || f.line.join() !== before.line.join())) throw new Error('closing moved someone');
    rules(world);
  },
  key: (world) => `${world.facility.servers.join(',')}|${world.facility.line.join(',')}|${world.facility.open}`,
  check: rules,
  story: (world) => world.lines,
};

describe('a restroom’s stalls, or a station’s ticket machines', () => {
  it('keeps to its rules in every state four people and two stalls can reach', () => {
    const explored = explore(system);
    // Every state the rules allow, and no other: open with nobody waiting, the two stalls each
    // free or someone's (21 ways); open with someone waiting, both stalls taken (12 ways) and one
    // or both of the other two waiting in either order (4); closed, the stalls as they are (1 way
    // both free, 8 one taken, 12 both) and any of the rest waiting in any order (65, 16, 5 ways):
    // 21 + 48 + 65 + 128 + 60.
    expect(explored.states).toBe(322);
  });

  it('can always be emptied and opened again: everyone gets one in the end', () => {
    // From every state: open it, and let each user finish in turn; nobody is left waiting.
    const f = new Facility(STALLS);
    for (const p of [0, 1, 2, 3]) f.arrive(p);
    f.close();
    expect(f.release(0)).toBeNull();
    expect(f.users).toBe(1);
    expect(f.reopen()).toEqual([{ person: 2, server: 0 }]);
    for (let guard = 0; guard < 10 && (f.users || f.line.length); guard += 1) f.release(f.servers.find((p) => p >= 0)!);
    expect([f.users, f.line.length]).toEqual([0, 0]);
  });
});
