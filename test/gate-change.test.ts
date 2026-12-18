import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { ACT, POSE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

// A quiet concourse with the actual walls, readers and seating at the affected gates.
// Step only these travellers and the gate desk, independently of the day's stand allocation.
function concourse(stand = 'A14') {
  const start = 6.5 * 3600;
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: start, visitsPerDay: 4, people: true });
  const t = sim.terminals!, p = t.people;
  const v = [...sim.airside.book.visits.values()].find(x => !x.boardingOpen && !x.doorsClosed && !x.outboundCancelled && !t['partiesOf'].has(x.id))!;
  v.stand = stand;
  v.etd = v.std = start + 3600;
  t['partiesOf'].set(v.id, new Set());
  const old = t.plan.holdroom.get(stand)!, next = t.plan.holdroom.get('A7')!;
  const signal = t['signalOf'](v), ids: number[] = [];
  const seat = (size: number, placed = true) => {
    const id = t['addParty'](1, FLOOR.airside, old.x, old.y, size, v);
    p.cabinLuggage[id] = 1;
    t['checked'](v, id, [10000 + id]);
    t['atGate'](id, v, placed);
    ids.push(id);
    return id;
  };
  const advance = (seconds: number, observe?: (id: number, now: number) => void) => {
    const end = t['now'] + seconds;
    while (t['now'] < end) {
      const now = t['now'] += 0.5;
      for (const id of ids) {
        p.step(now, 0.5, id, p.capacity);
        observe?.(id, now);
      }
      if ((now - start) % 5 === 0) t['manageBoarding'](now);
    }
  };
  const post = (stand: string) => {
    v.stand = stand;
    t['manageBoarding'](t['now']);
  };
  return { t, p, v, old, next, signal, ids, seat, post, advance };
}

it('moves waiting parties around real obstacles to their new seats before the gate opens and calls them in groups', () => {
  const { t, p, v, next, signal, seat, post, advance } = concourse();
  const wall = p.obstacles![FLOOR.airside];
  const parties = Array.from({ length: 12 }, (_, i) => {
    const size = 1 + i % 3, id = seat(size);
    return { id, size, serial: p.serial[id], first: p.seat[id] };
  });
  advance(10);
  expect(parties.every(({ id }) => p.waitingFor(id) === signal && p.pose[id] === POSE.sitting)).toBe(true);
  expect(parties.some(({ id }) => wall.crosses(p.x[id], p.y[id], next.x, next.y))).toBe(true);
  const start = t['now'], random = t['rng']['state'], forced = p.forced;
  post('A7');
  expect(parties.every(({ serial }) => t.inspectPerson(serial)?.now.includes('flight moved to Gate A7'))).toBe(true);
  expect(parties.some(({ serial }) => t.inspectPerson(serial)?.now.includes('Seated at Gate A14'))).toBe(true);
  const moving = new Map<number, number>();
  let excess = 0, through = 0;
  advance(500, (id, now) => {
    const metres = Math.hypot(p.x[id] - p.px[id], p.y[id] - p.py[id]);
    excess = Math.max(excess, metres - p.speed[id] * 0.5);
    if (p.act[id] === ACT.walk && wall.crosses(p.px[id], p.py[id], p.x[id], p.y[id])) through += 1;
    if (metres && !moving.has(id)) moving.set(id, now - start);
  });
  expect(moving.size).toBe(parties.length);
  expect(Math.min(...moving.values())).toBeGreaterThanOrEqual(CONFIG.turnaround.gateNotice[0]);
  expect(Math.max(...moving.values()) - Math.min(...moving.values())).toBeGreaterThan(60);
  expect(excess).toBeLessThan(0.001);
  expect(through).toBe(0);
  expect(p.forced).toBe(forced);
  const occupied = new Set<number>();
  for (const { id, size, serial, first } of parties) {
    expect([p.serial[id], p.size[id], p.visit[id], p.cabinLuggage[id]]).toEqual([serial, size, v.id, 1]);
    expect(t['checkedOf'].get(v.id)?.get(id)).toEqual({ serial, ids: [10000 + id] });
    expect(p.waitingFor(id)).toBe(signal);
    expect(p.pose[id]).toBe(POSE.sitting);
    expect(Math.hypot(p.x[id] - next.x, p.y[id] - next.y)).toBeLessThanOrEqual(CONFIG.turnaround.gateCallRadius);
    for (let k = 0; k < size; k += 1) {
      expect(t['seatFree'](first + k)).toBe(true);
      expect(t['seatFree'](p.seat[id] + k)).toBe(false);
      occupied.add(p.seat[id] + k);
    }
  }
  expect(occupied.size).toBe(24);
  expect(t.queues.get(next.id)!.line).toHaveLength(0);
  expect(t['rng']['state']).toBe(random);
  v.boardingOpen = true;
  post('A7');
  const calls = parties.map(({ id }) => p.scriptOf(id));
  expect(calls.every(s => s[0] === STEP.wait && s[4] === STEP.queue && s[5] === t['queueAt'](next))).toBe(true);
  expect(new Set(calls.map(s => s[1])).size).toBeGreaterThan(1);
  expect(t['rng']['state']).toBe(random);
});

it('supersedes an old notice, turns walkers back and never repurposes a recycled slot', () => {
  const { t, p, v, old, next, signal, seat, post, advance } = concourse();
  const id = seat(2), gone = seat(1);
  advance(10);
  const first = p.seat[id];
  post('A7');
  p.remove(gone);
  const other = t['addParty'](1, FLOOR.airside, old.x, old.y, 1, v);
  expect(other).toBe(gone);
  p.setScript(other, [STEP.wait, 1600]);
  post('A14');
  advance(200);
  expect(p.seat[id]).toBe(first);
  post('A7');
  for (let k = 0; k < 200 && p.waitingFor(id) === signal; k += 1) advance(1);
  expect(t.inspectPerson(p.serial[id])?.now).toContain('Getting up');
  advance(3);
  expect(p.act[id]).toBe(ACT.walk);
  advance(20);
  post('A14');
  advance(500);
  expect(p.waitingFor(id)).toBe(signal);
  expect(p.pose[id]).toBe(POSE.sitting);
  expect(Math.hypot(p.x[id] - old.x, p.y[id] - old.y)).toBeLessThanOrEqual(CONFIG.turnaround.gateCallRadius);
  expect(p.scriptOf(other)).toEqual([STEP.wait, 1600]);
  // With no rows available they stand near the new reader. Check the
  // description even on the idle tick between looks at the signal.
  t['nearSeats'].set(next.id, []);
  const random = t['rng']['state'];
  post('A7');
  advance(450);
  expect(p.waitingFor(id)).toBe(signal);
  expect(p.pose[id]).toBe(POSE.standing);
  expect(p.seat[id]).toBe(-1);
  expect(Math.hypot(p.x[id] - next.x, p.y[id] - next.y)).toBeLessThanOrEqual(CONFIG.turnaround.gateCallRadius);
  expect(t['rng']['state']).toBe(random);
  post('A14');
  for (let k = 0; k < 5; k += 1) {
    advance(0.5);
    expect(t.inspectPerson(p.serial[id])?.now).toContain('Waiting near Gate A7');
  }
  // A notice pending at closure cannot send them out to a closed gate.
  const position = [p.x[id], p.y[id]];
  v.doorsClosed = true;
  advance(200);
  expect([p.x[id], p.y[id]]).toEqual(position);
  v.doorsClosed = false;
  v.outboundCancelled = true;
  advance(200);
  expect([p.x[id], p.y[id]]).toEqual(position);
});

it('keeps the occupied row and the new reader distinct during a group delay at a nearby gate', () => {
  const { t, p, v, ids, seat, post, advance } = concourse('B24');
  for (let k = 0; k < 12; k++) seat(1 + k % 2);
  advance(15);
  post('B25');
  v.boardingOpen = true;
  post('B25');
  advance(1);
  const reader = t.plan.holdroom.get('B25')!;
  const held = ids.filter(id => p.pose[id] === POSE.sitting && p.act[id] === ACT.wait);
  expect(held.length).toBeGreaterThan(0);
  const elsewhere = held.filter(id => {
    const at = t.fittings.groups.find(g => g.first <= p.seat[id] && g.first + g.count > p.seat[id])!;
    const room = t.plan.places[at.place];
    const card = t.inspectPerson(p.serial[id])!;
    expect(card.headingTo).toContain('Gate B25');
    expect(card.now).toContain(`Seated at ${room.name}`);
    if (room === reader) return false;
    expect(card.now).toContain('boarding at Gate B25');
    expect(p.scriptOf(id).slice(4, 6)).toEqual([STEP.queue, t['queueAt'](reader)]);
    return true;
  });
  expect(elsewhere.length).toBeGreaterThan(0);
});

it('releases reserved seats and sends late parties to the current reader, even before they have sat down', () => {
  const { t, p, v, next, old, seat, post, advance } = concourse();
  const ready = seat(2);
  advance(10);
  const coming = seat(3, false);
  const reserved = p.seat[coming];
  advance(0.5);
  expect(reserved).toBeGreaterThanOrEqual(0);
  expect(p.pose[coming]).toBe(POSE.standing);
  expect(t['seatFree'](reserved)).toBe(false);
  post('A7');
  v.etd = t['now'] + CONFIG.turnaround.doorsClose * 60 + 60;
  v.boardingOpen = true;
  post('A7');
  advance(1);
  for (let k = 0; k < 3; k += 1) expect(t['seatFree'](reserved + k)).toBe(true);
  advance(250);
  expect(t.queues.get(next.id)!.line).toEqual(expect.arrayContaining([ready, coming]));
  expect(t.queues.get(old.id)!.line).toHaveLength(0);
});
