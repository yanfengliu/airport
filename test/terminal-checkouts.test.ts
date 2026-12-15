import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { DOING } from '../src/sim/terminal/people.ts';
import type { Order } from '../src/sim/terminal/checkouts.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('walks up, waits in order, pays one clerk and carries a matching receipt to the table or gate', () => {
  const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 12 * 3600, people: true });
  const t = sim.terminals!, people = t.people;
  const shops = t.plan.places.filter(p => p.kind === 'food' || p.kind === 'shop');
  let waiting = 0, ringing = 0, paying = 0, receipts = 0, sold = 0, gross = 0, tables = 0;
  const observed = new Set<Readonly<Order>>();
  const paid = new Set<number>();
  const methods = new Set<string>();
  for (let k = 0; k < 1500 / CONFIG.dt; k++) {
    sim.step();
    for (const shop of shops) {
      const line = t.ordersAt(shop.id);
      if (!line.length) continue;
      if (line.length > line[0].places) throw Error('Overflow at ' + shop.name);
      for (let j = 0; j < line.length; j++) {
        const order = line[j];
        const { person, serial, started, handling } = order;
        if (people.serial[person] !== serial || !people.alive[person]) throw Error('Stale order at ' + shop.name);
        if (j > 0 && (started !== null || order.joined < line[j - 1].joined)) throw Error('Jumped line at ' + shop.name);
        if (!observed.has(order)) {
          observed.add(order);
          if (j && !waiting++) expect(t.inspectPerson(serial)?.now).toMatch(/in line at .*ahead/i);
        }
        if (started === null) {
          if (t.activeCheckout(person, serial)) throw Error('The party is still in line');
          continue;
        }
        if (sim.time === started) {
          expect(t.counterParty(person, serial)).toBe(t.counterAt(shop)?.parties[0]);
          expect(t.counterParty(person, serial + 1)).toBeUndefined();
          const clerk = t.workerAt('shop:' + shop.id);
          expect(clerk).toBeGreaterThanOrEqual(0);
          expect(people.doing[clerk]).toBe(DOING.ring);
          const site = t.counterAt(shop), tender = started + handling;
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
          expect(state.purchase).toBeUndefined();
          paying++;
        }
      }
    }
    for (const o of observed) {
      if (t.ordersAt(o.shop).includes(o)) continue;
      observed.delete(o);
      const receipt = t['receipts'].get(o.person);
      if (receipt?.serial !== o.serial) continue;
      expect(t.counterParty(o.person, o.serial)).toBeUndefined();
      expect(t.activeCheckout(o.person, o.serial)).toBeUndefined();
      expect(o.started).not.toBeNull();
      expect(sim.time).toBe(o.started! + o.handling + o.payment);
      expect(sim.time).toBeLessThanOrEqual(o.latest);
      expect(paid.has(o.serial)).toBe(false);
      paid.add(o.serial);
      expect(receipt.shop).toBe(o.shop);
      expect(receipt.method).toBe(o.method);
      expect(t.inspectPerson(o.serial)?.purchase).toContain('$' + (receipt.cents / 100).toFixed(2));
      if (people.seat[o.person] >= 0) tables++;
      methods.add(o.method);
      receipts++;
      sold += o.size;
      gross += receipt.cents;
    }
  }
  const shopsAtEnd = t.concessionSummary();
  expect(Math.min(waiting, ringing, paying, receipts, tables)).toBeGreaterThan(0);
  expect(methods.size).toBe(CONFIG.concessions.checkout.payment.length);
  expect(shopsAtEnd.transactions).toBe(receipts);
  expect(shopsAtEnd.unitsSold).toBe(sold);
  expect(shopsAtEnd.revenue).toBe(gross / 100);
  expect(shopsAtEnd.waiting + shopsAtEnd.serving).toBe(observed.size);
});
