import { expect, it, vi } from 'vitest';
import { QueueFormation } from '../src/render/dynamic/queue-formation.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { ServiceQueue } from '../src/sim/terminal/queue.ts';
import { judgeQueue, recordQueue } from '../tools/visual/queue-critic.ts';

it('checks the actual roller, both walkers, post bases and belts around an 88 degree approach', () => {
  const run = recordQueue();
  const problems = () => judgeQueue('approach', run).filter(f => f.severity !== 'pass').map(f => f.check);
  expect(problems()).toEqual([]);
  expect(run.frames).toBe(316);
  run.contacts.post.push(154, 155);
  run.contacts.owner.push(154);
  run.grip = .025;
  run.spacing = .52;
  expect(problems()).toEqual(['Approach and stop', 'Roller grip and ground (mm)', 'Crossing the post', 'Crossing the owner']);
});

it('rediscovers the hardware and shin crossings with the queue guide disabled', () => {
  // Isolate the physical posts first. Restore the walking grid's virtual
  // closure in the next test to exercise the distinct entrance defect.
  const opening = vi.spyOn(ServiceQueue.prototype, 'firstLaneBack').mockReturnValue([]);
  const bypass = vi.spyOn(QueueFormation.prototype, 'follow').mockReturnValue(undefined);
  try {
    const run = recordQueue();
    expect(run.contacts.post.length).toBeGreaterThan(20);
    expect(run.contacts.owner.length).toBeGreaterThan(0);
    expect(run.contacts.companion).toEqual([]);
  } finally {
    bypass.mockRestore();
    opening.mockRestore();
  }
});

it('detects a companion snapping through the leader when the virtual closure blocks the entry', () => {
  const closed = vi.spyOn(QueueFormation.prototype, 'entering').mockImplementation(level => level);
  try {
    const run = recordQueue();
    expect(run.speed).toBeGreaterThan(5);
    expect(run.contacts.companion.length).toBeGreaterThan(0);
    expect(run.contacts.post.length).toBeGreaterThan(0);
  } finally {
    closed.mockRestore();
  }
});

it('keeps a wheeled duffel clear of both pairs of legs and a hard equipment case above the floor', () => {
  const rolling = recordQueue(false, false, 1);
  const carried = recordQueue(false, false, 3);
  expect(rolling.carried).toBe(false);
  expect(carried.carried).toBe(true);
  const problems = () => [...judgeQueue('duffel', rolling), ...judgeQueue('equipment', carried)]
    .filter(f => f.severity !== 'pass').map(f => f.check);
  expect(problems()).toEqual([]);
  rolling.contacts.companion.push(164);
  carried.clearance = -.004;
  expect(problems()).toEqual(['Crossing the companion', 'Case grip and ground clearance (mm)']);
});

it('admits a party through its own short entrance while preserving the real walls and other queues', () => {
  const formation = new QueueFormation();
  const q = new ServiceQueue({ x: 0, y: 0, length: 18, width: 10, heading: 0 }, []);
  const level = new Obstacles();
  const [x, y, u, v] = q.firstLaneBack();
  const mid = (y + v) / 2;
  level.add(x, y, u, v);
  level.add(x, v, u, v + 4);
  const entry = formation.entering(level, q, x, mid);
  const crosses = (walls: Obstacles, h: number) => walls.crosses(x - 1, h, x + 1, h);
  expect(crosses(entry, mid)).toBe(false);
  expect(crosses(level, mid)).toBe(true);
  expect(crosses(entry, v + .4)).toBe(true);
  expect(formation.entering(level, q, x + 8, mid)).toBe(level);
  level.add(x + .5, y, x + .5, v);
  expect(crosses(formation.entering(level, q, x, mid), mid)).toBe(true);
});

function setup(size: number, jitter = 36878) {
  const formation = new QueueFormation();
  const q = new ServiceQueue({ x: 0, y: 0, length: 18, width: 10, heading: 0 }, []);
  const p = new People(4, [], () => 0);
  const id = p.add(ROLE.passenger, FLOOR.landside, -9.6, -2.9, 1.12, 0, jitter, size);
  p.queue[id] = p.addQueue(q);
  p.queueAhead[id] = 15.95;
  const place = (time: number, alpha: number, x: number, y: number, endX: number, endY: number, face: number) => {
    p.px[id] = x; p.py[id] = y;
    p.x[id] = endX; p.y[id] = endY;
    formation.begin();
    const lane = formation.follow(p, id, alpha, time, false, face)!;
    const depth = Math.min(.96, p.room(id) / size);
    const result = Array.from({ length: size }, (_, m) => ({ ...lane.place(m, depth, size) }));
    formation.end();
    return result;
  };
  return { p, id, place, formation };
}

it('trails the approach instead of rotating the companion about the leader on the corner', () => {
  const { p, id, place, formation } = setup(2);
  place(4.25, .5, -9.6, -3.3, -9.6, -3.9, -Math.PI / 2);
  const turn = () => place(4.75, .5, -9.6, -3.9, -8.93, -3.9, 0);
  const a = turn();
  expect(a[0].x).toBeGreaterThan(-9.3);
  expect(a[1].x).toBeCloseTo(-9.6, 4);
  expect(a[1].y).toBeGreaterThan(-3.2);
  expect(a[1].face).toBeCloseTo(-Math.PI / 2);
  expect(turn()).toEqual(a);
  // A seek, a new party in the same slot, and a missed near pass must
  // all discard the old turn, even at an identical world coordinate.
  const fresh = place(2, .5, -9.6, -3.9, -8.93, -3.9, 0);
  expect(fresh[1].x).toBeLessThan(-10);
  expect(fresh[1].y).toBeCloseTo(fresh[0].y, 4);
  place(4.25, .5, -9.6, -3.3, -9.6, -3.9, -Math.PI / 2);
  p.serial[id]++;
  expect(turn()).toEqual(fresh);
  place(4.25, .5, -9.6, -3.3, -9.6, -3.9, -Math.PI / 2);
  formation.begin(); formation.end();
  expect(turn()).toEqual(fresh);
});

it('preserves the next party’s reservation in short files with children and baggage', () => {
  for (const jitter of [0, 5262, 0x6464, 0xc7c7]) {
    const { p, id, place } = setup(4, jitter);
    const slots = place(0, 0, 0, -3.96, 0, -3.96, .23);
    expect(slots[0].x - slots[3].x).toBeCloseTo(3 * Math.min(.96, p.room(id) / 4));
    expect(slots[3].x + p.room(id)).toBeGreaterThan(.65);
    for (const [i, s] of slots.entries()) {
      if (i) expect(slots[i - 1].x - s.x).toBeGreaterThan(.54);
      expect(s.y).toBeGreaterThan(-3.87);
      expect(s.y).toBeLessThan(-3.61);
    }
  }
});

it('reads the same trail through a moving turn and a wait at 30, 60 and 120 Hz', () => {
  const track = [[-9.6, -3.3], [-9.6, -3.9], [-8.93, -3.9], [-8.35, -3.9], [-7.68, -3.95], [-7.68, -3.95]];
  const read = (rate: number) => {
    const { place } = setup(2), samples = [];
    for (let n = 0; n < 2.5 * rate; n++) {
      const time = n / rate, step = Math.floor(time * 2), a = track[step], b = track[step + 1];
      const slots = place(time, time * 2 - step, a[0], a[1], b[0], b[1], step ? 0 : -Math.PI / 2);
      if (n % (rate / 30) === 0) samples.push(slots);
    }
    return samples;
  };
  const reference = read(30);
  expect(read(60)).toEqual(reference);
  expect(read(120)).toEqual(reference);
});

it('does not pull someone walking outside the enclosure through a side belt', () => {
  const { place } = setup(2);
  const [leader] = place(0, .5, 0, -4.9, .6, -4.9, 0);
  expect(leader.x).toBeCloseTo(.3);
  expect(leader.y).toBeCloseTo(-4.9);
  expect(leader.weight).toBe(0);
});
