import { expect, it } from 'vitest';
import { EARLY_STORE, type SampledPose } from '../src/shared/baggage-network.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { MakeUpSchedule, makeUpPose } from '../src/sim/terminal/make-up.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const now = 36000, terms = CONFIG.baggageLogistics;
const airport = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: now, roads: false, people: true });
const net = airport.terminals!.baggageLogistics.network;
const pose = (): SampledPose => ({ x: 0, y: 0, h: 0, heading: 0, pitch: 0 });

it('keeps a real release in order from the rack to the cart, one case in the handler’s hands at a time', () => {
  const visit = [...airport.airside.book.visits.values()].find(v => !v.outboundCancelled && !Number.isFinite(v.offBlockAt))!;
  const log = new BaggageLogistics(net, new Rng(7), () => visit, () => 'A', now);
  // Issue tags out of order. The ledger wakes every five seconds.
  const ids = [10, 2, 7, 5, 1, 6, 8, 4, 3, 9, 12, 11];
  for (const [i, id] of ids.entries()) {
    log.onSortScheduled(id, visit.id, now - 200, now - 100 + i, now + 1, now + 900,
      { keyed: false, onScreen: false, searched: false }, 'desk');
  }
  log.step(now);
  const cases = ids.map(id => log.bag(id)!);
  const last = cases.map(({ x, y, h }) => ({ x, y, h }));
  const lifted = new Set<number>();
  let maxStep = 0, hidden = 0, hands = 0, closest = Infinity;
  for (let tick = 1; tick <= 2000; tick++) {
    if (tick === 100) ids.forEach((id, slot) => log.onMakeUpCart(id, visit.id, now + 1, slot));
    log.step(now + tick / 20);
    let active = 0;
    for (const [i, b] of cases.entries()) {
      if (b.stage === 'handlerLift') {
        active++;
        lifted.add(b.id);
      }
      if (b.zone === 'hidden') hidden++;
      const p = last[i];
      maxStep = Math.max(maxStep, Math.hypot(b.x - p.x, b.y - p.y, b.h - p.h));
      if (b.stage === 'makeUpBelt') {
        for (const other of cases) {
          if (other.stage === 'earlyStore' && Math.abs(other.h - b.h) < 0.25) {
            closest = Math.min(closest, Math.hypot(other.x - b.x, other.y - b.y));
          }
        }
      }
      Object.assign(p, { x: b.x, y: b.y, h: b.h });
    }
    hands = Math.max(hands, active);
  }
  expect(closest).toBeGreaterThan(0.65);
  expect(maxStep).toBeLessThan(0.08);
  expect(hands).toBe(1);
  expect([...lifted]).toEqual(ids);
  expect(hidden).toBe(0);
  expect(cases.every(b => b.stage === 'makeUpCart')).toBe(true);
  expect(log.stagedAt(ids.at(-1)!)).toBeLessThan(now + 100);
});

it('runs every rack shelf and the direct feed to every pickup without leaving the belt or tipping a case off a lift', () => {
  let routes = 0, maxStep = 0, miss = 0, maxPitch = 0;
  for (const hall of net.halls) {
    const plan = new MakeUpSchedule(hall);
    for (const pier of hall.piers) {
      for (let i = -1; i < 40; i++) {
        const run = plan.book(pier.index, now, i % 4, Math.floor(i / 4));
        const p = pose(), n = Math.ceil((run.liftAt - run.leaveAt) * 20);
        const start = run.approach.pts[0];
        let x = start.x, y = start.y, h = start.h;
        for (let j = 0; j <= n; j++) {
          makeUpPose(hall, pier.index, run, run.leaveAt + j * (run.liftAt - run.leaveAt) / n, p);
          maxStep = Math.max(maxStep, Math.hypot(p.x - x, p.y - y, p.h - h));
          maxPitch = Math.max(maxPitch, Math.abs(p.pitch));
          x = p.x; y = p.y; h = p.h;
        }
        miss = Math.max(miss, Math.hypot(p.x - pier.beltPickPoint.x, p.y - pier.beltPickPoint.y, p.h - hall.h - EARLY_STORE.roller));
        routes++;
      }
    }
  }
  expect(routes).toBe(615);
  expect(maxStep).toBeLessThanOrEqual(terms.conveyorSpeed / 20 + 1e-5);
  expect(maxPitch).toBe(0);
  expect(miss).toBeLessThan(0.001);
});

it('shares the return across simultaneous releases while keeping each handler independent', () => {
  const hall = net.halls[0], plan = new MakeUpSchedule(hall);
  const jobs = Array.from({ length: 64 }, (_, i) => {
    const index = i < 16 ? 0 : i % 3;
    const run = plan.book(index, now, i < 40 ? i % 4 : -1, i < 40 ? Math.floor(i / 4) : -1);
    return { run, index, p: pose() };
  });
  const busy = jobs[15].run.liftAt;
  for (const pier of hall.piers) {
    const runs = jobs.filter(j => j.index === pier.index).map(j => j.run);
    expect(runs.length).toBeGreaterThan(10);
    expect(runs[0].liftAt).toBeLessThan(busy);
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i].liftAt - runs[i - 1].liftAt).toBeGreaterThanOrEqual(terms.handlerLiftSeconds + terms.handlerReturnSeconds - 1e-5);
    }
  }
  const last = Math.max(...jobs.map(j => j.run.liftAt));
  let min = Infinity;
  for (let time = now; time <= last; time += 0.05) {
    const active = jobs.filter(j => j.run.leaveAt <= time && time < j.run.liftAt);
    for (let i = 0; i < active.length; i++) {
      const { run, index, p } = active[i];
      makeUpPose(hall, index, run, time, p);
      for (let j = 0; j < i; j++) {
        const other = active[j].p;
        if (Math.abs(p.h - other.h) < 0.35) min = Math.min(min, Math.hypot(p.x - other.x, p.y - other.y));
      }
    }
  }
  expect(min).toBeGreaterThan(0.78);
});
