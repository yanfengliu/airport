// Which lanes a security checkpoint opens, as many as its line needs (`Terminals.manageLanes`): spread
// along its row however many are open, not from one end of it (`spreadOrder` in
// src/sim/behaviour/lines/staffing.ts, given each checkpoint's line as it is laid out). The order
// itself, on made-up rows, is in test/behaviour-lines.test.ts.
//
// On 9 December the owner asked, of a checkpoint with its first four lanes open, "What about the
// stations on the left? Are they never used?" Each checkpoint opened its lanes from its first, as
// many as its line needed, and over a day the far end of four of them never opened: the last six
// of B's fifteen lanes, five of G's thirteen, four of A's ten and three of D's ten.

import { describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import type { ServiceQueue } from '../src/sim/terminal/queue.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { leastReach, reach } from './helpers/spread.ts';

const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 4 * 3600, people: true });
const t = sim.terminals!;

/** Each checkpoint's line; where its lanes stand along their row, from its first toward its last; and the least reach so many of them open can have. */
const checkpoints = t.plan.places
  .filter((p) => p.kind === 'checkpoint' && t.queues.has(p.id))
  .map((place) => {
    const queue = t.queues.get(place.id)!;
    const [a, b] = [queue.servers[0], queue.servers[queue.servers.length - 1]];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const along = queue.servers.map((s) => ((s.x - a.x) * (b.x - a.x) + (s.y - a.y) * (b.y - a.y)) / length);
    return { name: place.name, queue, along, least: leastReach(along) };
  });

const openLanes = (queue: ServiceQueue): number[] => queue.servers.flatMap((s, i) => (s.open ? [i] : []));
/** A row of lanes as a line of text, open ones #, from its first. */
const shown = (lanes: number, open: readonly number[]): string => Array.from({ length: lanes }, (_, i) => (open.includes(i) ? '#' : '.')).join('');

describe('the lanes a security checkpoint opens', () => {
  it('are spread along its row however many are open, from the night through the morning rush: nowhere along it more than half as far again from an open lane as it need be', () => {
    expect(checkpoints.map((c) => c.name)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((letter) => `Checkpoint ${letter}`));
    const counts = new Map(checkpoints.map((c) => [c.name, new Set<number>()]));
    for (let minute = 0; minute <= 4 * 60; minute += 1) {
      if (minute) sim.run(60);
      for (const c of checkpoints) {
        const open = openLanes(c.queue);
        expect(open.length, `${c.name} at 4:00 and ${minute} minutes`).toBeGreaterThan(0);
        counts.get(c.name)!.add(open.length);
        expect(reach(c.along, open), `${c.name} at 4:00 and ${minute} minutes: ${shown(c.along.length, open)}`).toBeLessThanOrEqual(1.5 * c.least[open.length] + 1e-9);
      }
    }
    // Not for want of lanes opening and closing: every checkpoint from the night's one lane open to
    // two or more, and some to six or more (`openNext` opens all wanted lanes at once, so a sharp
    // morning ramp can step straight from 1 to 3 between minute samples).
    for (const [name, seen] of counts) {
      const sorted = [...seen].sort((a, b) => a - b);
      expect(sorted[0], `${name} had ${sorted.join(', ')} open`).toBe(1);
      expect(sorted.at(-1), `${name} had ${sorted.join(', ')} open`).toBeGreaterThanOrEqual(2);
    }
    expect(Math.max(...[...counts.values()].flatMap((seen) => [...seen]))).toBeGreaterThanOrEqual(6);
  });

  it('would spread any number of them along its row, up to every lane it has', () => {
    for (const c of checkpoints) {
      for (let n = 1; n <= c.queue.servers.length; n += 1) {
        c.queue.setOpen(n);
        const open = openLanes(c.queue);
        expect(open.length).toBe(n);
        expect(reach(c.along, open), `${c.name}, ${n} open: ${shown(c.along.length, open)}`).toBeLessThanOrEqual(1.5 * c.least[n] + 1e-9);
      }
    }
  });
});
