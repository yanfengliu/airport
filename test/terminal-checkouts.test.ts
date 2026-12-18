import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import type { Order } from '../src/sim/terminal/checkouts.ts';
import { DOING } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('walks up, waits in order, pays one clerk, supports two-stop receipts without stale counts, and restricts duty-free', () => {
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 12 * 3600, people: true });
  const t = sim.terminals!;
  const people = t.people;
  const shops = t.plan.places.filter((p) => p.kind === 'food' || p.kind === 'shop');
  // Airport Travel Agency is pre-security and must never be stocked as an airside concession.
  for (const s of shops) {
    if (/\bairport travel agency\b/i.test(s.name)) expect(t['concessions'].hasOutlet(s.id)).toBe(false);
  }
  let waiting = 0;
  let ringing = 0;
  let paying = 0;
  let receipts = 0;
  let twoStopParties = 0;
  let sold = 0;
  let gross = 0;
  let tables = 0;
  const observed = new Set<Readonly<Order>>();
  /** Completed receipts keyed by serial -> set of kinds ('food' | 'shop'). */
  const paidKinds = new Map<number, Set<string>>();
  /** Receipt counts known per serial BEFORE an order finishes, so a stale first receipt never counts as a second payment. */
  const receiptCountAtOrder = new WeakMap<Readonly<Order>, number>();
  const methods = new Set<string>();

  for (let k = 0; k < 2100 / CONFIG.dt; k += 1) {
    sim.step();
    for (const shop of shops) {
      const line = t.ordersAt(shop.id);
      if (!line.length) continue;
      if (line.length > line[0].places) throw Error(`Overflow at ${shop.name}`);
      for (let j = 0; j < line.length; j += 1) {
        const order = line[j];
        const { person, serial, started, handling } = order;
        if (people.serial[person] !== serial || !people.alive[person]) throw Error(`Stale order at ${shop.name}`);
        if (j > 0 && (started !== null || order.joined < line[j - 1].joined)) throw Error(`Jumped line at ${shop.name}`);
        // Duty-free orders must only ever come from international outbound itineraries.
        if (t['concessions'].categoryOf(shop.id) === 'dutyFree') {
          const visit = t['book'].visits.get(people.visit[person]);
          expect(visit?.rotation.internationalOut, `domestic duty-free order at ${shop.name}`).toBe(true);
        }
        if (!observed.has(order)) {
          observed.add(order);
          const ledger = t['receipts'].get(person);
          receiptCountAtOrder.set(order, ledger?.serial === serial ? ledger.items.length : 0);
          if (j && !waiting++) expect(t.inspectPerson(serial)?.now).toMatch(/in line at .*ahead/i);
        }
        if (started === null) {
          if (t.activeCheckout(person, serial)) throw Error('The party is still in line');
          continue;
        }
        if (sim.time === started) {
          expect(t.counterParty(person, serial)).toBe(t.counterAt(shop)?.parties[0]);
          expect(t.counterParty(person, serial + 1)).toBeUndefined();
          const clerk = t.workerAt(`shop:${shop.id}`);
          expect(clerk).toBeGreaterThanOrEqual(0);
          expect(people.doing[clerk]).toBe(DOING.ring);
          const site = t.counterAt(shop);
          const tender = started + handling;
          const served = site?.register ? { site, method: order.method, tender, due: tender + order.payment } : undefined;
          expect(t.activeCheckout(person, serial)).toEqual(served);
          expect(t.activeCheckout(clerk, people.serial[clerk])).toEqual(served);
          expect(t.activeCheckout(clerk, people.serial[clerk] + 1)).toBeUndefined();
          expect(t.activeCheckout(person, serial + 1)).toBeUndefined();
          const distance = Math.hypot(people.x[person] - people.x[clerk], people.y[person] - people.y[clerk]);
          expect(distance).toBeGreaterThan(0.95);
          expect(distance).toBeLessThan(3);
          if (!ringing++) {
            expect(t.inspectPerson(people.serial[clerk])?.now).toMatch(/ringing up/i);
            expect(t.inspectPerson(serial)?.now).toMatch(/ordering|checking out/i);
          }
        }
        if (sim.time === started + handling) {
          expect(people.doing[person]).toBe(DOING.pay);
          const state = t.inspectPerson(serial)!;
          expect(state.now).toMatch(/paying/i);
          // First purchase has no receipt yet; a second stop preserves the first receipt until paid.
          const prior = receiptCountAtOrder.get(order) ?? 0;
          if (prior === 0) expect(state.purchase).toBeUndefined();
          else expect(state.purchase).toBeTruthy();
          paying += 1;
        }
      }
    }
    for (const o of observed) {
      if (t.ordersAt(o.shop).includes(o)) continue;
      observed.delete(o);
      const prior = receiptCountAtOrder.get(o) ?? 0;
      const ledger = t['receipts'].get(o.person);
      // Only a NEW receipt (count > prior) proves this specific order was paid; a cancelled second
      // attempt retains its first receipt without counting as a completed second payment.
      if (!ledger || ledger.serial !== o.serial || ledger.items.length <= prior) continue;
      const receipt = ledger.items[ledger.items.length - 1];
      expect(t.counterParty(o.person, o.serial)).toBeUndefined();
      expect(t.activeCheckout(o.person, o.serial)).toBeUndefined();
      expect(o.started).not.toBeNull();
      expect(sim.time).toBe(o.started! + o.handling + o.payment);
      expect(sim.time).toBeLessThanOrEqual(o.latest);
      let kinds = paidKinds.get(o.serial);
      if (!kinds) paidKinds.set(o.serial, kinds = new Set());
      // Never pay twice in the same category (food or shop) on one itinerary.
      expect(kinds.has(o.kind), `duplicate ${o.kind} receipt for #${o.serial}`).toBe(false);
      kinds.add(o.kind);
      if (kinds.size === 2) twoStopParties += 1;
      expect(receipt.shop).toBe(o.shop);
      expect(receipt.method).toBe(o.method);
      expect(t.inspectPerson(o.serial)?.purchase).toContain(`$${(receipt.cents / 100).toFixed(2)}`);
      if (people.seat[o.person] >= 0) tables += 1;
      methods.add(o.method);
      receipts += 1;
      sold += o.size;
      gross += receipt.cents;
    }
  }
  const shopsAtEnd = t.concessionSummary();
  expect(Math.min(waiting, ringing, paying, receipts, tables, twoStopParties)).toBeGreaterThan(0);
  expect(methods.size).toBe(CONFIG.concessions.checkout.payment.length);
  expect(shopsAtEnd.transactions).toBe(receipts);
  expect(shopsAtEnd.unitsSold).toBe(sold);
  expect(shopsAtEnd.revenue).toBe(gross / 100);
  expect(shopsAtEnd.waiting + shopsAtEnd.serving).toBe(observed.size);
  expect(shopsAtEnd.openingStock + shopsAtEnd.unitsDelivered).toBe(shopsAtEnd.stock + shopsAtEnd.unitsSold);
});
