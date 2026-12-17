import { expect, it } from 'vitest';
import { EARLY_STORE, EXCEPTION_LANE, samplePath3D } from '../src/shared/baggage-network.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const now = 8 * 3600;
const airport = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: now, roads: false, people: true });
const net = airport.terminals!.baggageLogistics.network;
const [first, later] = [...airport.airside.book.visits.values()].filter(v => !v.outboundCancelled && !Number.isFinite(v.offBlockAt));
const flags = { onScreen: false, searched: false, keyed: false };

function room(start = now) {
  const flight = { ...first };
  const log = new BaggageLogistics(net, new Rng(7), id => id === flight.id ? flight : later, v => v === flight ? 'A' : 'G', start);
  function add(id: number, ready = start, closes = start) {
    log.onSortScheduled(id, flight.id, start - 200, ready, start - 150, closes, flags, 'desk');
    return log.bag(id)!;
  }
  return { flight, log, add };
}

it('holds bags at and after cutoff separately from unassigned bags and cases already admitted', () => {
  const { flight, log, add } = room();
  const admitted = add(1, now - 1), exact = add(2), late = add(3, now + 1);
  const chute = net.checkins.find(c => c.hallId === exact.hallId)!;
  log.onCheckinDrop(4, flight.id, chute.placeId, 0, now - 60);
  log.step(now + 1);
  expect(admitted.stage).toBe('makeUpBelt');
  for (const bag of [exact, late, log.bag(4)!]) {
    expect(bag).toMatchObject({ stage: 'lateStore', zone: 'baggage', makeUpRun: null, workerId: null, onBelt: false });
    expect(log.stagedAt(bag.id)).toBeUndefined();
    const info = log.describeBag(bag.id)!;
    expect(info.location).toContain('Holding belt');
    expect(info.now.includes('cutoff')).toBe(bag.id !== 4);
    expect(log.plannedPathForBag(bag.id)).toEqual({
      points: [{ x: bag.x, y: bag.y, h: bag.h }], destLabel: 'Awaiting a new assignment', floorHint: 'baggage',
    });
  }
  expect(log.stats()).toMatchObject({ atMakeUp: 1, inEarlyBagStore: 0, inBhsScreening: 3 });
  // A delayed departure can reopen make-up. The ramp's actual admission wins.
  log.onMakeUpCart(late.id, flight.id, now + 2, 0);
  log.step(now + 2);
  expect(late).toMatchObject({ stage: 'makeUpBelt', holdSlot: -1 });
  expect(log.stagedAt(late.id)).toBeGreaterThan(now + 2);
});

it('fills distinct stopped positions, then reuses a released place when a case is retagged across halls', () => {
  const { flight, log, add } = room();
  const hall = net.hallById.get('INTL_A')!;
  expect(hall.holdBelts).toHaveLength(4);
  for (const { sorterD, belt } of hall.holdBelts) {
    const tap = samplePath3D(hall.sorterLoop, sorterD);
    expect(Math.hypot(tap.x - belt.pts[0].x, tap.y - belt.pts[0].y)).toBeLessThan(0.001);
  }
  const chute = net.checkins.find(c => c.hallId === hall.id)!;
  const old = add(1);
  log.onCheckinDrop(old.id, flight.id, chute.placeId, 0, now - 200);
  const capacity = EXCEPTION_LANE.places * hall.holdBelts.length;
  const held = [old, ...Array.from({ length: capacity - 1 }, (_, i) => add(i + 2))];
  const extra = add(capacity + 1);
  log.step(now);
  const places = held.map(({ x, y, h }) => ({ x, y, h }));
  for (const [i, bag] of held.entries()) {
    expect(bag).toMatchObject({ zone: 'baggage', stage: 'lateStore', h: hall.h + EARLY_STORE.roller });
    for (const p of places.slice(0, i)) expect(Math.hypot(p.x - bag.x, p.y - bag.y)).toBeGreaterThanOrEqual(EXCEPTION_LANE.pitch - 1e-6);
  }
  expect(extra.zone).toBe('hidden');
  expect(log.describeBag(extra.id)?.location).toContain('Overflow');
  log.step(now + 10);
  held.forEach((b, i) => expect(b).toMatchObject(places[i]));
  log.onSortScheduled(old.id, later.id, now + 10, now + 70, now + 40, now + 500, flags, 'transfer');
  expect(old).toMatchObject({
    stage: 'transferBelt', visitId: later.id, direction: 'transfer', hallId: 'INTL_G', holdSlot: -1,
    checkinPlace: -1, checkinConvRef: null, sortStartAt: now + 10,
  });
  log.step(now + 15);
  expect(extra).toMatchObject({ ...places[0], zone: 'baggage', stage: 'lateStore' });
  flight.offBlockAt = now + 16;
  log.step(now + 70);
  expect(log.bag(extra.id)).toBeFalsy();
  expect(log.stats().totalTrackedBags).toBe(1);
  expect(old).toMatchObject({ stage: 'makeUpBelt', hallId: 'INTL_G', holdSlot: -1 });
});

it('releases cancelled cases on their next wake even between periodic retirement checks', () => {
  const { flight, log, add } = room();
  const bag = add(1);
  log.step(now);
  flight.outboundCancelled = true;
  log.step(now + 5);
  expect(log.bag(bag.id)).toBeFalsy();
  expect(bag.holdSlot).toBe(-1);
});

it('recognises scheduled sort and cart times before or at midnight, including the old -1 sentinel', () => {
  const { flight, log, add } = room(-30);
  const before = add(1, -1, 10), midnight = add(2, 0, 10), missed = add(3, -1, -1);
  expect(before.stage).not.toBe('lateStore');
  log.step(-1);
  expect(before.stage).toBe('makeUpBelt');
  expect(missed.stage).toBe('lateStore');
  expect(log.describeBag(missed.id)?.now).toContain('cutoff');
  log.onMakeUpCart(before.id, flight.id, -1, 0);
  log.step(0);
  expect(midnight.stage).toBe('makeUpBelt');
  log.step(log.stagedAt(before.id)! + 1);
  expect(before.stage).toBe('makeUpCart');
});
