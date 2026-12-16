import { expect, it } from 'vitest';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const now = 8 * 3600;
const airport = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: now, roads: false, people: true });
const net = airport.terminals!.baggageLogistics.network;
const visit = [...airport.airside.book.visits.values()].find(v => !v.outboundCancelled)!;

function store() {
  const log = new BaggageLogistics(net, new Rng(7), () => visit, () => 'A', now);
  function add(id: number, ready = -1, opens = 1000) {
    log.onSortScheduled(id, visit.id, now - 100, now + ready, now + opens, now + 1600,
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
  const rack = Array.from({ length: 40 }, (_, i) => add(i + 1, -1, i === 5 ? 25 : 110));
  const left = add(41, -1, 10), first = add(42), second = add(43);
  log.step(now);
  const locations = new Set(rack.map(b => [b.x, b.y, b.h].join()));
  expect(locations.size).toBe(40);
  expect(rack.every(b => b.zone === 'baggage' && b.hallId === 'INTL_A')).toBe(true);
  for (const b of [left, first, second]) {
    expect(b.zone).toBe('hidden');
    expect(log.describeBag(b.id)?.now).toContain('overflow');
  }
  const position = { x: rack[5].x, y: rack[5].y, h: rack[5].h };
  log.step(now + 25);
  expect(left.ebsSlot).toBe(-1);
  expect(rack[5].ebsSlot).toBe(-1);
  expect(first).toMatchObject({ ...position, zone: 'baggage', stage: 'earlyStore' });
  expect(second.zone).toBe('hidden');
  log.onMakeUpCart(first.id, visit.id, now + 30, 0);
  log.step(now + 30);
  expect(first).toMatchObject({ stage: 'makeUpBelt', ebsSlot: -1 });
  expect(second).toMatchObject({ ...position, zone: 'baggage', stage: 'earlyStore' });
  log.step(now + 1000);
  expect([...log.bags()].every(b => b.ebsSlot < 0)).toBe(true);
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
