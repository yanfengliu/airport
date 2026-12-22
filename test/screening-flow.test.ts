import { expect, it } from 'vitest';
import { EARLY_STORE } from '../src/shared/baggage-network.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics, type TrackedLogisticsBag } from '../src/sim/terminal/baggage-logistics.ts';
import { closestApproach, critiqueScreening } from '../tools/visual/screening-critic.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const room = once(() => {
  const t = 30600;
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: t, roads: false, people: true });
  const network = sim.terminals!.baggageLogistics.network;
  const visit = [...sim.airside.book.visits.values()].find(v => !v.outboundCancelled && !Number.isFinite(v.offBlockAt))!;
  return { t, network, visit };
});

it('rejects a crossing between two clear endpoint submissions', () => {
  const a = { px: -1, py: 0, x: 1, y: 0 };
  const b = { px: 0, py: 1, x: 0, y: -1 };
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(CONFIG.baggageLogistics.beltSpacing);
  expect(Math.hypot(a.px - b.px, a.py - b.py)).toBeGreaterThan(CONFIG.baggageLogistics.beltSpacing);
  expect(closestApproach(a, b)).toBe(0);
  const waiting = { px: 0, py: .78, x: 0, y: .78 };
  expect(closestApproach(a, waiting)).toBeCloseTo(.78);
  expect(closestApproach(waiting, waiting)).toBe(0);
});

it('keeps case 2453 on the belt and recovers after a burst larger than the sorter', () => {
  const { findings } = critiqueScreening();
  expect(findings.filter(f => f.severity !== 'pass')).toEqual([]);
  expect(findings.find(f => f.check === 'Receipt 2453')?.severity).toBe('pass');
  const spacing = findings.filter(f => f.check === 'Screening case spacing');
  expect(spacing).toHaveLength(2);
  for (const f of spacing) {
    const [gap, pairs] = f.value as number[];
    expect(gap).toBeGreaterThanOrEqual(780);
    expect(pairs).toBeGreaterThan(100);
  }
  const recovery = findings.find(f => f.check === 'Screening queue recovery')!.value as number[];
  expect(recovery.slice(-2)).toEqual([65, 65]);
  const portal = findings.find(f => f.check === 'Deep store transfer')!.value as number[];
  expect(portal[0]).toBeGreaterThan(0);
  expect(portal.slice(1, 4)).toEqual([portal[0], 20, 0]);
});

it('detects a rendered reversal, liner strike, floating wheel and missing table despite correct simulation state', () => {
  let hit = false, missingTable = false, openFloor = false, uneven = false;
  const { findings } = critiqueScreening(frame => {
    if (hit || frame.id !== 2453 || frame.time < 30600.75) return;
    hit = true;
    // T3 moves toward negative x and y. Shift just one drawn instance.
    frame.x += .6;
    frame.y += .6;
    frame.right = .29;
    frame.floor += .08;
  }, sample => {
    if (!missingTable && sample.end === 'entry' && sample.surface > .85) {
      missingTable = true;
      sample.present = false;
    }
    if (!uneven && sample.end === 'exit' && sample.surface > .25 && sample.surface < .6) {
      uneven = true;
      sample.surface += .025;
    }
    if (!openFloor && sample.end === 'exit' && sample.surface < .001) {
      openFloor = true;
      sample.surface += .4;
    }
  });
  expect([hit, missingTable, openFloor, uneven]).toEqual([true, true, true, true]);
  const failures = findings.filter(f => f.severity === 'fail').map(f => f.check);
  expect(failures).toContain('Screening stays in order');
  expect(failures).toContain('Screening follows the conveyor');
  expect(failures).toContain('Scanner throat');
  expect(failures).toContain('Rack table support');
  expect(failures).toContain('Rack lift travel');
});

it('takes the encode and inspection turns where they meet on every hall and feed', () => {
  const { t, network, visit } = room();
  let examined = 0;
  for (const area of ['B', 'D', 'F', 'A', 'G']) {
    const hall = network.hallById.get(network.hallForArea(area))!;
    for (const source of ['desk', 'transfer'] as const) {
      for (let lane = 0; lane < hall.edsLanes.length; lane++) {
        const log = new BaggageLogistics(network, new Rng(17), () => visit, () => area, t);
        log.onSortScheduled(1, visit.id, t, t + 250, t + 350, t + 700,
          { keyed: true, onScreen: true, searched: true }, source);
        const b = log.bag(1)!;
        b.edsLane = lane;
        const stages = new Set<string>();
        let maxStep = 0, minForward = 0, last = 0;
        for (let i = 0; i * CONFIG.dt < 250; i++) {
          log.step(t + i * CONFIG.dt);
          const f = b.screening!;
          stages.add(b.stage);
          minForward = Math.min(minForward, f.distance - last);
          last = f.distance;
          maxStep = Math.max(maxStep, Math.hypot(b.x - b.px, b.y - b.py, b.h - b.ph));
        }
        expect(b.hallId).toBe(hall.id);
        expect(minForward).toBe(0);
        expect(maxStep).toBeLessThanOrEqual(CONFIG.dt * CONFIG.baggageLogistics.conveyorSpeed + 1e-6);
        expect([...stages].slice(0, 5)).toEqual([
          source === 'transfer' ? 'transferBelt' : 'atrPortal', 'manualEncode', 'edsScanner', 'tsaScreen', 'tsaSearch',
        ]);
        expect(b.sortReadyAt).toBe(t + 250);
        examined++;
      }
    }
  }
  expect(examined).toBe(30);
});

it('takes the assigned branch from the occupied sorter slot without losing the booked handler', () => {
  const { t, network, visit } = room();
  for (const pier of [0, 1, 2]) {
    const log = new BaggageLogistics(network, new Rng(13), () => visit, () => 'F', t);
    const id = 431 + pier, readyAt = t + 210;
    log.onSortScheduled(id, 12 + pier, t, readyAt, t, t + 900,
      { keyed: false, onScreen: false, searched: false }, 'desk');
    const b = log.bag(id)!;
    const pose: number[] = [];
    let max = 0, stagedAt = Infinity;
    for (let i = 0; i < 540; i++) {
      const now = t + i * CONFIG.dt;
      if (now === readyAt) log.onMakeUpCart(id, 12 + pier, readyAt, 0);
      log.step(now);
      const onHandler = b.stage === 'handlerLift';
      if (b.zone !== 'baggage') throw new Error('Missing at ' + now);
      if (pose.length) max = Math.max(max, Math.hypot(b.x - pose[0], b.y - pose[1]));
      pose[0] = b.x;
      pose[1] = b.y;
      if (now === readyAt) stagedAt = log.stagedAt(id)!;
      if (onHandler) break;
    }
    expect(Number.isFinite(stagedAt)).toBe(true);
    expect(log.stagedAt(id)).toBe(stagedAt);
    expect(b.stage).toBe('handlerLift');
    expect(max).toBeLessThanOrEqual(CONFIG.dt * CONFIG.baggageLogistics.conveyorSpeed + 1e-6);
  }
});

it('clears a returning search beside a second case finishing the short review', () => {
  // At the last bend these approach from different angles. Checking
  // only the EDS merge locked both cases, blocking rush-hour induction.
  const { t, network, visit } = room();
  for (const [delay, duration] of [[6, 15], [6, 30], [8, 120], [8.5, 120]]) {
    const log = new BaggageLogistics(network, new Rng(7), () => visit, () => 'F', t);
    const ids = [2479, 3516];
    for (const [i, id] of ids.entries()) {
      const start = t + i * delay;
      log.onSortScheduled(id, visit.id, start, start + duration, t, t + 1600,
        { keyed: false, onScreen: true, searched: !i }, 'desk');
      log.bag(id)!.edsLane = i ? 0 : 2;
    }
    for (let at = t; at <= t + duration + 90; at += CONFIG.dt) {
      for (const [i, id] of ids.entries()) {
        if (at === t + i * delay + duration) log.onMakeUpCart(id, visit.id, at, i);
      }
      log.step(at);
    }
    expect(ids.map(id => log.bag(id)!.stage)).toEqual(['makeUpCart', 'makeUpCart']);
  }
});

it.each(['preloaded', 'screened'])('drains queued cases as the two-tier store empties (%s)', source => {
  const preloaded = source === 'preloaded';
  const { t, network, visit } = room();
  const log = new BaggageLogistics(network, new Rng(109), id => ({ ...visit, id }), () => 'G', t);
  const capacity = EARLY_STORE.lanes * EARLY_STORE.depth * 2;
  const offers = Array.from({ length: capacity + 8 }, (_, i) => {
    const opens = t + 387 + (i < capacity ? 0 : 180);
    const id = i + 1;
    // Start either with a full rack and a ninth flight in the room,
    // or with ten flights competing for the same outfeed. In the
    // second case the 700 mm rows must open up to 780 mm at the turn.
    const flight = preloaded && i >= capacity ? 708 : 700 + Math.floor(i / EARLY_STORE.depth);
    const start = preloaded && i < capacity ? t - 200 : t;
    const ready = preloaded && i < capacity ? t - 100 + i : t + 120 + i * 4;
    log.onSortScheduled(id, flight, start, ready, opens, opens + 1500,
      { keyed: false, onScreen: false, searched: false }, 'desk');
    const bag = log.bag(id)!;
    bag.edsLane = i % 3;
    return { bag, opens };
  });
  const seated = new Set<number>(), queued = new Set<number>(), admitted = new Set<number>();
  const underground = new Set<number>(), emerged = new Set<number>();
  const atPortal = (b: TrackedLogisticsBag, u: number) => {
    const hall = network.hallById.get(b.hallId)!;
    const c = Math.cos(hall.heading), s = Math.sin(hall.heading);
    return Math.hypot(b.x - hall.x - c * u + s * EARLY_STORE.deep,
      b.y - hall.y - s * u - c * EARLY_STORE.deep, b.h - hall.h - EARLY_STORE.roller) < 1e-5;
  };
  let minimum = Infinity, joints = 0, hidden = 0, peak = 0;
  for (let time = t; time <= t + 720; time += CONFIG.dt) {
    for (const [i, { bag, opens }] of offers.entries()) {
      const position = preloaded && i >= capacity ? i - capacity : i % EARLY_STORE.depth;
      if (time === opens + 3) log.onMakeUpCart(bag.id, bag.visitId, opens, position);
    }
    log.step(time);
    const inside: TrackedLogisticsBag[] = [];
    let count = 0;
    for (const { bag } of offers) {
      if (bag.stage === 'handlerLift' || bag.stage === 'makeUpCart') continue;
      if (bag.zone === 'hidden') {
        if (admitted.has(bag.id)) {
          const stored = bag.ebsSlot === 2 * EARLY_STORE.depth || bag.screening?.storage?.deep;
          if (!stored || bag.stage !== 'earlyStore' || emerged.has(bag.id)) hidden++;
          if (!underground.has(bag.id)) {
            expect(atPortal(bag, EARLY_STORE.entry)).toBe(true);
            underground.add(bag.id);
          }
        }
        continue;
      }
      if (underground.has(bag.id) && !emerged.has(bag.id)) {
        expect(atPortal(bag, EARLY_STORE.exit)).toBe(true);
        emerged.add(bag.id);
      }
      admitted.add(bag.id);
      if (bag.ebsSlot >= 0 && bag.ebsLane < 0) queued.add(bag.id);
      if (bag.stage !== 'earlyStore' && bag.stage !== 'makeUpBelt') continue;
      if (bag.stage === 'earlyStore' && !bag.screening) {
        seated.add(bag.id);
        count++;
      }
      for (const other of inside) {
        if (Math.abs(bag.h - other.h) > .35 || Math.abs(bag.ph - other.ph) > .35) continue;
        joints++;
        minimum = Math.min(minimum, closestApproach(bag, other));
      }
      inside.push(bag);
    }
    peak = Math.max(peak, count);
  }
  if (preloaded) {
    expect(peak).toBe(capacity);
    expect(queued.size).toBe(8);
    expect(seated.size).toBe(offers.length);
  } else {
    expect(peak).toBeGreaterThan(EARLY_STORE.lanes);
    expect(queued.size).toBeGreaterThan(0);
    expect(admitted.size).toBe(offers.length);
    expect(underground.size).toBeGreaterThan(0);
  }
  expect(hidden).toBe(0);
  expect(emerged).toEqual(underground);
  expect(joints).toBeGreaterThan(100);
  expect(minimum).toBeGreaterThanOrEqual(EARLY_STORE.pitch - 1e-6);
  expect(offers.every(({ bag }) => bag.stage === 'makeUpCart')).toBe(true);
});

it('keeps a case circulating at its own island if a cart fills after the turnout', () => {
  const { t, network, visit } = room();
  const ready = t + 210, release = t + 265;
  for (const id of [1, 2, 3]) {
    let now = t;
    const log = new BaggageLogistics(network, new Rng(41), key => ({ ...visit, id: key }), () => 'G',
      t, () => now < release ? 'full' : 'available');
    log.onSortScheduled(id, id, t, ready, t, t + 800,
      { keyed: false, onScreen: false, searched: false }, 'desk');
    const b = log.bag(id)!;
    let missed = 0, maximum = 0;
    for (; now <= release + 90; now += CONFIG.dt) {
      if (now === release) log.onMakeUpCart(id, id, now, 0);
      const x = b.x, y = b.y;
      log.step(now);
      if (b.stage === 'handlerLift') break;
      if (now >= ready && (b.stage !== 'makeUpBelt' || b.zone !== 'baggage' || b.ebsSlot >= 0)) missed++;
      maximum = Math.max(maximum, Math.hypot(x - b.x, y - b.y));
    }
    expect(missed).toBe(0);
    expect(maximum).toBeLessThanOrEqual(CONFIG.baggageLogistics.conveyorSpeed * CONFIG.dt + 1e-6);
    expect(b.makeUpRun!.leaveAt).toBeCloseTo(release, 6);
    expect(b.stage).toBe('handlerLift');
  }
});
