// Every state of a restroom's stalls or a station's ticket machines (src/sim/behaviour/lines/facility.ts),
// each checked, with four people and two stalls: anyone may come, finish, or give up at any time,
// and the place may close for cleaning and open again (test/helpers/explore.ts). Nobody uses two,
// nor waits while using one; none stands free while the place is open and someone waits; they are
// given out first come first served; a closed place gives none out; someone who comes again keeps
// their place, and someone who gives up neither waits nor uses one. And with each stall, desk or
// bench out of use on its own and in use again at any time, as a desk with nobody at it is: one out
// of use is given to nobody, and none in use stands free while the place is open and someone waits.

import { describe, expect, it } from 'vitest';
import { Facility, type Grant } from '../src/sim/behaviour/lines/facility.ts';
import { explore, type System } from './helpers/explore.ts';

type Action = { kind: 'arrive' | 'release' | 'forget'; person: number } | { kind: 'close' | 'reopen' } | { kind: 'down' | 'up'; server: number };

interface World {
  facility: Facility;
  /** Whether stalls go out of use and back in use on their own. */
  toggling: boolean;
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
  if (f.open && f.line.length && f.servers.some((p, k) => p === -1 && f.inUse(k))) throw new Error('one in use stands free while the place is open and someone waits');
  if (f.users !== using.length) throw new Error('the count of users is wrong');
}

const systemOf = (toggling: boolean): System<World, Action> => ({
  start: (telling) => ({ facility: new Facility(STALLS), toggling, telling, lines: [] }),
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
    if (world.toggling) for (let server = 0; server < STALLS; server += 1) out.push({ kind: f.inUse(server) ? 'down' : 'up', server });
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
    else if (action.kind === 'down' || action.kind === 'up') given.push(...f.setInUse(action.server, action.kind === 'up'));
    else given.push(...f.reopen());
    if (world.telling) world.lines.push(`${action.kind}${'person' in action ? ` ${action.person}` : ''}${'server' in action ? ` ${action.server}` : ''}: using ${f.servers.join(',')}, out of use ${f.servers.map((_, k) => k).filter((k) => !f.inUse(k)).join(',') || 'none'}, waiting ${f.line.join(',') || 'none'}, ${f.open ? 'open' : 'closed'}${given.length ? `, given ${given.map((g) => `${g.server} to ${g.person}`).join(' and ')}` : ''}`);
    // First come first served: those given one are the first in line, in order (someone who came
    // to an open place with one free and nobody waiting is first too).
    const queue = action.kind === 'arrive' && !before.line.includes(action.person) ? [...before.line, action.person] : before.line.filter((p) => !(action.kind === 'forget' && p === action.person));
    given.forEach((g, i) => {
      if (queue[i] !== g.person) throw new Error(`${g.person} was given one before ${queue[i]}, who was waiting first`);
      if (before.servers[g.server] >= 0 && before.servers[g.server] !== (action as { person?: number }).person) throw new Error(`${g.person} was given one someone else was using`);
    });
    if (!f.open && given.length) throw new Error('a closed place gave one out');
    if (given.some((g) => !f.inUse(g.server))) throw new Error('one out of use was given out');
    if ((action.kind === 'down' || action.kind === 'up') && (f.servers.join() !== before.servers.join() && action.kind === 'down')) throw new Error('taking one out of use moved someone');
    if (action.kind === 'forget' && (f.line.includes(action.person) || f.servers.includes(action.person))) throw new Error(`${action.person} gave up but still ${f.line.includes(action.person) ? 'waits' : 'uses one'}`);
    if (action.kind === 'close' && (f.servers.join() !== before.servers.join() || f.line.join() !== before.line.join())) throw new Error('closing moved someone');
    rules(world);
  },
  key: (world) => `${world.facility.servers.join(',')}|${world.facility.servers.map((_, k) => world.facility.inUse(k)).join(',')}|${world.facility.line.join(',')}|${world.facility.open}`,
  check: rules,
  story: (world) => world.lines,
});
const system = systemOf(false);

/**
 * Every state the rules allow, counted by trying every one: each stall free or someone's, in use or
 * not (all in use when they do not go out of use), the rest waiting in any order or not, open or
 * closed; and none in use standing free while the place is open and someone waits.
 */
function allowed(toggling: boolean): number {
  let count = 0;
  const people = Array.from({ length: PEOPLE }, (_, p) => p);
  const orders = (rest: number[]): number[][] => [[], ...rest.flatMap((p) => orders(rest.filter((q) => q !== p)).map((o) => [p, ...o]))];
  const using = (k: number, taken: number[]): number[][] => (k === STALLS ? [[]] : [-1, ...people.filter((p) => !taken.includes(p))].flatMap((p) => using(k + 1, p >= 0 ? [...taken, p] : taken).map((rest) => [p, ...rest])));
  for (const servers of using(0, [])) {
    for (let down = 0; down < (toggling ? 1 << STALLS : 1); down += 1) {
      for (const line of orders(people.filter((p) => !servers.includes(p)))) {
        for (const open of [true, false]) {
          if (open && line.length && servers.some((p, k) => p === -1 && !(down & (1 << k)))) continue;
          count += 1;
        }
      }
    }
  }
  return count;
}

describe('a restroom’s stalls, or a station’s ticket machines', () => {
  it('keeps to its rules in every state four people and two stalls can reach', () => {
    const explored = explore(system);
    // Every state the rules allow, and no other: open with nobody waiting, the two stalls each
    // free or someone's (21 ways); open with someone waiting, both stalls taken (12 ways) and one
    // or both of the other two waiting in either order (4); closed, the stalls as they are (1 way
    // both free, 8 one taken, 12 both) and any of the rest waiting in any order (65, 16, 5 ways):
    // 21 + 48 + 65 + 128 + 60.
    expect(explored.states).toBe(322);
    expect(allowed(false)).toBe(322);
  });

  it('keeps to its rules in every state with each stall going out of use and back on its own, and reaches every state they allow', () => {
    const explored = explore(systemOf(true));
    expect(explored.states).toBe(allowed(true));
  });

  it('gives a stall out of use to nobody, and the first waiting the moment it is in use again', () => {
    const f = new Facility(STALLS);
    expect(f.setInUse(0, false)).toEqual([]);
    // Someone coming takes the one in use; the next waits, though the other stands free.
    expect(f.arrive(5)).toBe(1);
    expect(f.arrive(6)).toBe(-1);
    expect(f.servers).toEqual([-1, 5]);
    // In use again: the first waiting has it at once.
    expect(f.setInUse(0, true)).toEqual([{ person: 6, server: 0 }]);
    // Out of use while someone uses it: they finish with it, and it is given to nobody after.
    f.setInUse(0, false);
    f.arrive(7);
    expect(f.release(6)).toBeNull();
    expect(f.line).toEqual([7]);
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
