import { expect, it } from 'vitest';
import { EARLY_STORE } from '../src/shared/baggage-network.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageRamp } from '../src/sim/terminal/baggage-ramp.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { balanced, counts, plain, site } from './helpers/bag-room.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const now = 8 * 3600;
const airport = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: now, roads: false, people: true });
const net = airport.terminals!.baggageLogistics.network;
const visit = [...airport.airside.book.visits.values()].find(v => !v.outboundCancelled)!;

function store() {
  const log = new BaggageLogistics(net, new Rng(7), id => ({ ...visit, id }), () => 'A', now);
  function add(id: number, ready = -1, opens = 1000, flight = visit.id) {
    log.onSortScheduled(id, flight, now - 100, now + ready, now + opens, now + 1600,
      { onScreen: false, searched: false, keyed: false }, 'desk');
    return log.bag(id)!;
  }
  return { log, add };
}

it('only bags that reach the store before make-up occupy lanes, even when a hall has several busy flights', () => {
  const { log, add } = store();
  const through = Array.from({ length: 120 }, (_, i) => add(i + 1, 50, 10));
  const later = add(121, 10, 50);
  const first = add(122);
  log.step(now);
  expect(through.every(b => b.ebsSlot < 0)).toBe(true);
  expect(later.ebsSlot).toBeLessThan(0);
  expect(first).toMatchObject({ ebsLane: 0, ebsSlot: 0, zone: 'baggage', stage: 'earlyStore' });
  log.step(now + 10);
  expect(later).toMatchObject({ ebsLane: 1, ebsSlot: 0, zone: 'baggage', stage: 'earlyStore' });
  log.step(now + 50);
  expect([...through, later].every(b => b.ebsSlot < 0 && b.stage === 'makeUpBelt')).toBe(true);
  expect(first.ebsSlot).toBe(0);
});

it('reuses an open position in the same hall, skips overflow that left and keeps every sleeping case distinct', () => {
  const { log, add } = store();
  const rack = Array.from({ length: 40 }, (_, i) => add(i + 1, -1, i < 5 ? 25 : 110));
  const left = add(41, -1, 10), first = add(42, -1, 1000, visit.id + 1), second = add(43, -1, 1000, visit.id + 2);
  log.step(now);
  const locations = new Set(rack.map(b => [b.x, b.y, b.h].join()));
  expect(locations.size).toBe(40);
  expect(rack.every(b => b.zone === 'baggage' && b.hallId === 'INTL_A')).toBe(true);
  for (const b of [left, first, second]) {
    expect(b.zone).toBe('hidden');
    expect(log.describeBag(b.id)?.now).toContain('overflow');
  }
  const position = { x: rack[0].x, y: rack[0].y, h: rack[0].h };
  log.step(now + 25);
  expect(left.ebsSlot).toBe(-1);
  expect(rack[0].ebsSlot).toBe(-1);
  // The departing case still occupies the front. No replacement can
  // enter this queue until the last case behind it has passed.
  expect(first.zone).toBe('hidden');
  const crossing = rack[4].makeUpRun!.leaveAt + 4 * EARLY_STORE.pitch / CONFIG.baggageLogistics.conveyorSpeed;
  log.step(crossing);
  expect(Math.hypot(rack[4].x - position.x, rack[4].y - position.y)).toBeLessThan(0.001);
  expect(first.zone).toBe('hidden');
  log.step(crossing + 1);
  expect(first).toMatchObject({ ...position, zone: 'baggage', stage: 'earlyStore' });
  expect(second.zone).toBe('hidden');
  log.onMakeUpCart(first.id, first.visitId, now + 50, 0);
  log.step(now + 50);
  expect(first).toMatchObject({ stage: 'makeUpBelt', ebsSlot: -1 });
  expect(second.zone).toBe('hidden');
  log.step(now + 51);
  expect(second).toMatchObject({ ...position, zone: 'baggage', stage: 'earlyStore' });
  log.step(now + 1000);
  expect([...log.bags()].every(b => b.ebsSlot < 0)).toBe(true);
  log.step(now + 1001);
  expect(log['ebsOccupied'].get('INTL_A')?.size).toBe(0);
  expect(log['ebsWaiting'].get('INTL_A')?.size).toBe(0);
});

it('releases the old hall before a check-in chute corrects the bag assignment', () => {
  const { log, add } = store();
  const bag = add(1);
  const chute = net.checkins.find(c => c.hallId !== bag.hallId)!;
  log.onCheckinDrop(bag.id, visit.id, chute.placeId, 0, now);
  log.step(now);
  expect(bag).toMatchObject({ stage: 'checkinDesk', hallId: chute.hallId, ebsSlot: -1 });
  expect(log['ebsOccupied'].get('INTL_A')?.size).toBe(0);
  const next = add(2);
  log.step(now + 60);
  expect(next).toMatchObject({ hallId: 'INTL_A', ebsSlot: 0, ebsLane: 0 });
  expect(bag).toMatchObject({ hallId: chute.hallId, ebsSlot: 0, ebsLane: 0 });
});

function releaseRoom(services: number[]) {
  const flights = services.map((opens, id) => ({
    ...visit, id: id + 3, etd: now + CONFIG.sorting.open + opens, onBlockAt: now - 500,
    deplaned: visit.rotation.paxIn, offBlockAt: Infinity,
  }));
  const totals = counts();
  let log: BaggageLogistics;
  const ramp = new BaggageRamp(totals, plain, { ...site(), stagedAt: id => log.stagedAt(id) });
  log = new BaggageLogistics(net, new Rng(7), id => flights.find(f => f.id === id), () => 'A', now,
    id => ramp.cartAccess(id));
  ramp.observer = {
    onSort: (...args) => log.onSortScheduled(...args),
    onMakeUpCart: (...args) => log.onMakeUpCart(...args),
    onCartDispatched: (...args) => log.onCartDispatched(...args),
    onLoadBatch: (...args) => log.onLoadBatch(...args),
  };
  return { log, ramp, totals, flights };
}

it('lets a later arrival cross to its own pier without passing through a waiting case', () => {
  const { log, ramp, totals, flights: [later, first] } = releaseRoom([400, 10]);
  const stored = ramp.accept(later, EARLY_STORE.lanes, now - 255, false).map(id => log.bag(id)!);
  const bag = log.bag(ramp.accept(first, 1, now - 250, false)[0])!;
  let min = Infinity, lifted = 0, maxStep = 0;
  for (let i = 0; i <= 60 * 20; i++) {
    const t = now + i / 20;
    if (i % 100 === 0) ramp.advance(t);
    log.step(t);
    expect(bag.zone).toBe('baggage');
    expect(stored.every(b => b.zone === 'baggage' && b.stage === 'earlyStore')).toBe(true);
    for (const b of stored) min = Math.min(min, Math.hypot(bag.x - b.x, bag.y - b.y, bag.h - b.h));
    if (bag.stage === 'makeUpBelt') maxStep = Math.max(maxStep, Math.hypot(bag.x - bag.px, bag.y - bag.py, bag.h - bag.ph));
    if (bag.stage === 'handlerLift') lifted++;
  }
  expect(min).toBeGreaterThanOrEqual(EARLY_STORE.pitch - 1e-6);
  expect(maxStep).toBeLessThan(0.08);
  expect(lifted).toBe(CONFIG.baggageLogistics.handlerLiftSeconds * 20);
  expect(bag.stage).toBe('makeUpCart');
  expect(balanced(totals)).toBe(true);
});

it('keeps a sleeping tag on its shelf through an inbound delay, then shows the entire lift', () => {
  const { log, ramp, totals, flights: [flight] } = releaseRoom([5]);
  const bag = log.bag(ramp.accept(flight, 1, now - 248, false)[0])!;
  flight.etd += 90;
  let lifted = 0;
  for (let i = 0; i <= 300; i++) {
    const t = now + i / 2;
    if (i % 10 === 0) ramp.advance(t);
    log.step(t);
    if (t < now + 95) {
      expect(bag.stage).toBe('earlyStore');
      expect(log.stagedAt(bag.id)).toBeUndefined();
    }
    if (bag.stage === 'handlerLift') lifted++;
  }
  expect(lifted).toBe(2 * CONFIG.baggageLogistics.handlerLiftSeconds);
  expect(bag.stage).toBe('makeUpCart');
  expect(balanced(totals)).toBe(true);
});

it.each([0.5, 1.5, 4.5, 5.5])('keeps a physical release and the ledger together when departure moves at +%ss', delay => {
  const { log, ramp, totals, flights: [flight] } = releaseRoom([1]);
  const bag = log.bag(ramp.accept(flight, 1, now - 248, false)[0])!;
  const expected = now + (delay < 1 ? 91 : 1);
  let lifted = 0;
  for (let i = 0; i <= 300; i++) {
    const t = now + i / 2;
    if (i / 2 === delay) flight.etd += 90;
    if (i % 10 === 0) ramp.advance(t);
    log.step(t);
    if (bag.stage === 'handlerLift') lifted++;
  }
  expect(bag.makeUpRun!.leaveAt).toBeCloseTo(expected, 5);
  expect(bag.cartJoinedAt).toBeLessThanOrEqual(expected + 5);
  expect(lifted).toBe(2 * CONFIG.baggageLogistics.handlerLiftSeconds);
  expect(bag.stage).toBe('makeUpCart');
  expect(balanced(totals)).toBe(true);
});

it('does not resurrect a case assigned to the late spur before a delay was announced', () => {
  const { log, ramp, totals, flights: [flight] } = releaseRoom([0]);
  flight.etd = now + CONFIG.sorting.close + 5;
  const bag = log.bag(ramp.accept(flight, 1, now - 230, false)[0])!;
  ramp.advance(now + 5);
  flight.etd += 90;
  log.step(now + 10);
  expect(ramp.inspectCase(bag.id, now + 10)?.stage).toBe('late');
  expect(bag.stage).toBe('lateStore');
  expect(log.stagedAt(bag.id)).toBeUndefined();
  expect(balanced(totals)).toBe(true);
});

it.each([0.5, 6])('respects a cutoff change at +%ss across halls even while the first cart is busy', delay => {
  const { log, ramp, totals, flights: [flight] } = releaseRoom([0]);
  flight.etd = now + CONFIG.sorting.close + 5;
  const first = ramp.accept(flight, CONFIG.sorting.cart, now - 236, false);
  const chute = net.checkins.find(c => c.hallId !== log.bag(first[0])!.hallId)!;
  const bag = log.bag(ramp.accept(flight, 1, now - 230, false)[0])!;
  log.onCheckinDrop(bag.id, flight.id, chute.placeId, 0, now - 230);
  let lifted = 0, held = false, started = Infinity;
  for (let i = 0; i <= 700; i++) {
    const t = now + i / 2;
    if (i / 2 === delay) flight.etd += 90;
    if (i % 10 === 0) ramp.advance(t);
    log.step(t);
    if (bag.stage === 'handlerLift') lifted++;
    if (bag.stage === 'lateStore') held = true;
    if (bag.makeUpRun) started = Math.min(started, bag.makeUpRun.leaveAt);
  }
  const left = ramp.routeOf(flight.id, first[0])!.left;
  const second = ramp.routeOf(flight.id, bag.id);
  expect(held).toBe(delay >= 5);
  if (delay < 5) {
    expect(lifted).toBe(2 * CONFIG.baggageLogistics.handlerLiftSeconds);
    expect(started).toBeGreaterThanOrEqual(left);
    expect(bag.cartJoinedAt).toBeGreaterThanOrEqual(left);
    expect(second!.left).toBeGreaterThanOrEqual(log.stagedAt(bag.id)!);
    expect(totals.loaded).toBe(first.length + 1);
  } else {
    expect(lifted).toBe(0);
    expect(second).toBeUndefined();
    expect(bag.stage).toBe('lateStore');
  }
  expect(balanced(totals)).toBe(true);
});

it('holds a second hall until its cart is available and counts every lift before towing', () => {
  // Make-up opens between two ledger ticks. Fill one cart from the gate
  // hall and the next at an out-of-area desk with its own faster handler.
  const { log, ramp, totals, flights: [flight] } = releaseRoom([1]);
  const cap = CONFIG.sorting.cart;
  const first = ramp.accept(flight, cap, now - 250, false);
  const second = ramp.accept(flight, cap, now - 249, false);
  const chute = net.checkins.find(c => c.hallId !== log.bag(first[0])!.hallId)!;
  for (const id of second) log.onCheckinDrop(id, flight.id, chute.placeId, 0, now - 249);
  const ids = [...first, ...second];
  const lifts = new Map<number, number>();
  const starts = new Map<number, number>();
  for (let i = 0; i <= 960; i++) {
    const t = now + i / 2;
    if (i % 10 === 0) ramp.advance(t);
    log.step(t);
    for (const id of ids) {
      const bag = log.bag(id)!;
      if (bag.stage === 'handlerLift') lifts.set(id, (lifts.get(id) ?? 0) + 1);
      if (!starts.has(id) && bag.makeUpRun) starts.set(id, bag.makeUpRun.leaveAt);
    }
    expect(balanced(totals)).toBe(true);
  }
  const left = ramp.routeOf(flight.id, first[0])!.left;
  expect(Math.min(...second.map(id => starts.get(id)!))).toBeGreaterThanOrEqual(left);
  expect(lifts.size).toBe(ids.length);
  for (const id of ids) {
    expect(lifts.get(id)).toBe(2 * CONFIG.baggageLogistics.handlerLiftSeconds);
    expect(ramp.routeOf(flight.id, id)!.left).toBeGreaterThanOrEqual(log.stagedAt(id)!);
  }
  expect(totals).toMatchObject({ carts: 2, carted: ids.length, loaded: ids.length, pendingOutbound: 0 });
});
