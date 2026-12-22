import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { closestApproach, critiqueScreening } from '../tools/visual/screening-critic.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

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
});

it('detects a deliberate rendered reversal, liner strike and floating wheel despite correct simulation state', () => {
  let hit = false;
  const { findings } = critiqueScreening(frame => {
    if (hit || frame.id !== 2453 || frame.time < 30600.75) return;
    hit = true;
    // T3 moves toward negative x and y. Shift just one drawn instance.
    frame.x += .6;
    frame.y += .6;
    frame.right = .29;
    frame.floor += .08;
  });
  expect(hit).toBe(true);
  const failures = findings.filter(f => f.severity === 'fail').map(f => f.check);
  expect(failures).toContain('Screening stays in order');
  expect(failures).toContain('Screening follows the conveyor');
  expect(failures).toContain('Scanner throat');
});

it('takes the encode and inspection turns where they meet on every hall and feed', () => {
  const t = 30600;
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: t, roads: false, people: true });
  const network = sim.terminals!.baggageLogistics.network;
  const visit = [...sim.airside.book.visits.values()].find(v => !v.outboundCancelled && !Number.isFinite(v.offBlockAt))!;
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
  const t = 30600;
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: t, roads: false, people: true });
  const network = sim.terminals!.baggageLogistics.network;
  const visit = [...sim.airside.book.visits.values()].find(v => !v.outboundCancelled && !Number.isFinite(v.offBlockAt))!;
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
  const t = 30600;
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: t, roads: false, people: true });
  const network = sim.terminals!.baggageLogistics.network;
  const visit = [...sim.airside.book.visits.values()].find(v => !v.outboundCancelled && !Number.isFinite(v.offBlockAt))!;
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
