// The bag room (work unit 8, M5): every bag checked here goes through the sorter to its flight's
// make-up, waiting in the early bag store when it comes before the make-up opens, and out to the
// aircraft on a cart; one that reaches the make-up after it has closed is held until its flight has
// gone, then sent on the next of its airline's flights to the same place, or left behind and
// counted; and bags changing planes are sorted at the transfer input, or go straight across when the
// connection is tight. Bound: the rules themselves on made-up numbers are
// test/behaviour-baggage.test.ts's ('the bag room'); here the ledger keeps them on made-up flights,
// and over random days; test/people.test.ts holds the airport to them on a morning, and
// tools/sim/people.ts over a day.

import { describe, expect, it } from 'vitest';
import { departureClosed, FlightBook, NOT_YET, type Visit } from '../src/sim/airside/flights.ts';
import { makeUpOpen } from '../src/sim/behaviour/baggage/sorting.ts';
import type { Random } from '../src/sim/behaviour/random.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import type { Rotation } from '../src/sim/schedule.ts';
import { BaggageRamp, nextFlight } from '../src/sim/terminal/baggage-ramp.ts';
import { balanced, counts, plain, site } from './helpers/bag-room.ts';

const flight = (id: number, to: string, dep: number, stand: string): Rotation => ({ id, airline: 'UA', type: 'B738', tail: `N${id}`,
  arrFlight: `UA ${2 * id + 1}`, depFlight: `UA ${2 * id + 2}`, from: 'DEN', to, arr: 0, dep, paxIn: 45, paxOut: 45, stand, customs: false, internationalOut: false });

/**
 * Flights of one airline, each at its stand from midnight with its passengers off: by default one
 * to Chicago leaving at 20000, its make-up open from 9200 until 18200; the next there, at 30000;
 * and an aircraft come in from Denver, leaving much later, some of whose passengers change to them.
 */
function scene(rotations = [flight(0, 'ORD', 20000, 'C2'), flight(1, 'ORD', 30000, 'C4'), flight(2, 'DEN', 80000, 'C6')]) {
  const book = new FlightBook(rotations);
  book.extendTo(0);
  const visits = rotations.map((r) => [...book.visits.values()].find((v) => v.rotation === r && v.sta === 0)!);
  for (const v of visits) {
    v.onBlockAt = 0;
    v.deplaned = v.rotation.paxIn;
  }
  return { book, visits };
}

describe('the bag room, on made-up flights', () => {
  it('waits for the last physical lift on full and closing carts, including bags already waiting at the cutoff', () => {
    const c = counts(), { visits: [out] } = scene();
    const placed = new Map<number, number>();
    const ramp = new BaggageRamp(c, plain, { ...site(), stagedAt: id => placed.get(id) });
    const ids = ramp.accept(out, 18, 17959, false); // all eighteen reach make-up one second before it closes
    const late = ramp.accept(out, 1, 17960, false)[0];
    const assigned: number[] = [], towed: number[][] = [], joined: number[] = [];
    ramp.observer = {
      onMakeUpCart(id, _visit, at) {
        assigned.push(id);
        joined.push(at);
        placed.set(id, 18200 + assigned.length * 5);
      },
      onCartDispatched(_visit, bags) { towed.push([...bags]); },
    };
    for (let t = 18199; t < 18280; t++) ramp.advance(t);
    expect(c.carts).toBe(0);
    expect(ramp.routeOf(out.id, ids[0])).toBeUndefined();
    expect(ramp.inspectCase(ids[0], 18279)?.stage).toBe('makeUp');
    expect(assigned).toEqual(ids.slice(0, 16));
    ramp.advance(18280);
    expect(towed).toEqual([ids.slice(0, 16)]);
    expect(ramp.routeOf(out.id, ids[15])).toEqual({ via: 'cart', left: 18280, at: 18340 });
    expect(ramp.flightSummary(out.id, 18281)).toMatchObject({ inTransit: 16, makeUp: 2, late: 1, total: 19 });
    expect(ramp.manifest(out.id)).toBe(19);
    expect(out.baggagePending).toBe(18);
    expect(ramp.inspectCase(late, 18281)?.stage).toBe('late');
    ramp.advance(18289);
    expect(c.carts).toBe(1);
    ramp.advance(18290);
    expect(assigned).toEqual(ids);
    expect(joined.slice(16)).toEqual([18280, 18280]);
    expect(towed).toEqual([ids.slice(0, 16), ids.slice(16)]);
    expect(ramp.routeOf(out.id, ids[16])?.left).toBe(18290);
    expect(balanced(c)).toBe(true);
  });

  it('keeps a bag through before its make-up opens in the early bag store, and stacks it on the cart once it opens', () => {
    const c = counts(), { visits: [out] } = scene(), ramp = new BaggageRamp(c, plain, site());
    expect(makeUpOpen(out.etd, CONFIG.sorting)).toEqual({ opens: 9200, closes: 18200 });
    // Checked at 0 and through the bag room at 240: in the store until 9200. Checked at 9000 and
    // through at 9240, the make-up open: straight on the cart.
    const [early] = ramp.accept(out, 1, 0, false), [later] = ramp.accept(out, 1, 9000, false);
    ramp.advance(9199);
    expect(ramp.inBagRoom(out.id)).toEqual({ sorting: 2, cart: 0, late: 0 });
    expect(c.stored).toBe(0);
    // The flight waits for them all along.
    expect(out.baggagePending).toBe(2);
    ramp.advance(9200);
    expect(ramp.inBagRoom(out.id)).toEqual({ sorting: 1, cart: 1, late: 0 });
    expect(c.stored).toBe(1);
    ramp.advance(9240);
    expect(ramp.inBagRoom(out.id)).toEqual({ sorting: 0, cart: 2, late: 0 });
    expect(c.stored).toBe(1);
    for (const t of [18200, 18260, 18400]) ramp.advance(t);
    expect(ramp.inHold(out.id)).toEqual([early, later]);
    expect(out.baggagePending).toBe(0);
    expect(balanced(c)).toBe(true);
  });

  it('stacks bags on the cart in the order they come through, not the order they went in', () => {
    const c = counts(), { visits: [out] } = scene();
    // The first in is looked at on a screen and searched by hand, through at 9000 + 240 + 30 + 480;
    // the second, in a little later, is through at 9100 + 240.
    const draws = [true, true, false, false, false];
    const ramp = new BaggageRamp(c, { ...plain, chance: () => draws.shift()! }, site());
    const [searched] = ramp.accept(out, 1, 9000, false), [quick] = ramp.accept(out, 1, 9100, false);
    ramp.advance(9400);
    expect(ramp.inBagRoom(out.id)).toEqual({ sorting: 1, cart: 1, late: 0 });
    ramp.advance(9750);
    expect(ramp.inBagRoom(out.id)).toEqual({ sorting: 0, cart: 2, late: 0 });
    for (const t of [18200, 18260, 18400]) ramp.advance(t);
    expect(ramp.inHold(out.id)).toEqual([quick, searched]);
    expect(c).toMatchObject({ onScreen: 1, searched: 1, keyed: 0 });
  });

  it('sends a cart out to the aircraft once it has sixteen bags on, and the last when the make-up closes with what it has, each a load of its own', () => {
    const c = counts(), { visits: [out] } = scene(), ramp = new BaggageRamp(c, plain, site());
    const first = ramp.accept(out, 10, 9000, false), second = ramp.accept(out, 10, 9100, false);
    ramp.advance(9240);
    expect(ramp.inBagRoom(out.id).cart).toBe(10);
    // The sixteenth on at 9340: the cart out then, at the stand a minute later, and in from 9418.
    ramp.advance(9340);
    expect(c).toMatchObject({ carts: 1, carted: 16 });
    expect(ramp.inBagRoom(out.id).cart).toBe(4);
    ramp.advance(9400);
    expect(ramp.current(out.id, 9420)).toMatchObject({ direction: 'load', startsAt: 9418, endsAt: 9418 + 12 + 16 * 4, caseIds: [...first, ...second.slice(0, 6)] });
    const third = ramp.accept(out, 20, 10000, false);
    ramp.advance(10240);
    ramp.advance(10300);
    expect(ramp.current(out.id, 10320)).toMatchObject({ direction: 'load', startsAt: 10318, caseIds: [...second.slice(6), ...third.slice(0, 12)] });
    // The other eight go out when the make-up closes.
    ramp.advance(18199);
    expect(ramp.inBagRoom(out.id).cart).toBe(8);
    ramp.advance(18200);
    ramp.advance(18260);
    expect(ramp.current(out.id, 18280)).toMatchObject({ direction: 'load', startsAt: 18278, caseIds: third.slice(12) });
    ramp.advance(18400);
    expect(c).toMatchObject({ carts: 3, carted: 40, loaded: 40, pendingOutbound: 0 });
    expect(ramp.inHold(out.id)).toEqual([...first, ...second, ...third]);
    expect([first[0], second[9], third[19]].map((id) => ramp.routeOf(out.id, id))).toEqual([
      { via: 'cart', left: 9340, at: 9400 }, { via: 'cart', left: 10240, at: 10300 }, { via: 'cart', left: 18200, at: 18260 }]);
  });

  it('holds a bag through after its make-up has closed until its flight has gone, the flight not waiting for it, then sends it on the next of its airline\'s flights there, or leaves it behind', () => {
    const { book, visits: [out, next] } = scene();
    const c = counts(), ramp = new BaggageRamp(c, plain, site(60, 30, (v, at) => nextFlight(book.visits.values(), v, at)));
    // Checked at 18000, it would be through at 18240; the make-up closes at 18200.
    const [bag] = ramp.accept(out, 1, 18000, false);
    ramp.advance(18199);
    expect(out.baggagePending).toBe(1);
    ramp.advance(18200);
    expect(ramp.inBagRoom(out.id)).toEqual({ sorting: 0, cart: 0, late: 1 });
    expect(ramp.manifest(out.id)).toBe(1);
    expect(out.baggagePending).toBe(0);
    expect(c).toMatchObject({ pendingOutbound: 1, carts: 0 });
    ramp.advance(19990);
    expect(ramp.inBagRoom(out.id).late).toBe(1);
    // Gone at 20000: the bag is tagged for the next flight to Chicago and goes in at the transfer
    // input, through at 20120, onto that flight's cart, and out when its make-up closes at 28200.
    out.offBlockAt = 20000;
    ramp.advance(20000);
    expect(c).toMatchObject({ sentOn: 1, pendingOutbound: 1 });
    expect(ramp.inBagRoom(next.id)).toEqual({ sorting: 1, cart: 0, late: 0 });
    expect(ramp.manifest(out.id)).toBe(0);
    expect(ramp.manifest(next.id)).toBe(1);
    expect(next.baggagePending).toBe(1);
    ramp.advance(20120);
    expect(ramp.inBagRoom(next.id).cart).toBe(1);
    for (const t of [28200, 28260, 28400]) ramp.advance(t);
    expect(ramp.inHold(next.id)).toEqual([bag]);
    expect(ramp.routeOf(next.id, bag)).toEqual({ via: 'cart', left: 28200, at: 28260 });
    expect(c).toMatchObject({ loaded: 1, pendingOutbound: 0, leftBehind: 0 });
    // No flight there after that one: one that misses it is left behind, and counted.
    ramp.accept(next, 1, 28100, false);
    next.offBlockAt = 30000;
    ramp.advance(30000);
    expect(c).toMatchObject({ sentOn: 1, leftBehind: 1, pendingOutbound: 0 });
    expect(balanced(c)).toBe(true);
  });

  it('keeps a bag that missed its flight while the aircraft is still to come to its stand, and sends it on once the flight has gone', () => {
    const { book, visits: [out, next] } = scene();
    out.onBlockAt = NOT_YET;
    const c = counts(), ramp = new BaggageRamp(c, plain, site(60, 30, (v, at) => nextFlight(book.visits.values(), v, at)));
    ramp.accept(out, 1, 18000, false);
    for (const t of [18200, 18300]) ramp.advance(t);
    expect(ramp.inBagRoom(out.id).late).toBe(1);
    out.onBlockAt = 18500;
    ramp.advance(18500);
    expect(ramp.inBagRoom(out.id).late).toBe(1);
    out.offBlockAt = 20000;
    ramp.advance(20000);
    expect(c).toMatchObject({ sentOn: 1, pendingOutbound: 1 });
    expect(ramp.inBagRoom(next.id).sorting).toBe(1);
  });

  it('drives bags changing planes straight across when the onward flight leaves within the hour, holds them for a later flight when even that is too late, and otherwise sorts them at the transfer input, not screened again', () => {
    const { visits: [out, , inbound] } = scene();
    // A bag room that looks again at everything: from a desk, 240 s on the belts, 30 s on a screen,
    // 480 s searched and 60 s keyed in; from the transfer input, 120 s and 60 s keyed in.
    const wary: Random = { ...plain, chance: () => true };
    // A tug 60 s from the onward flight's bag room to its stand, and 75 s from the inbound aircraft's stand to it.
    const tugs = { ...site(60, 30), drive: (v: Visit, from = v) => (v === out ? 60 : 999) + (from === inbound ? 15 : 0) };
    const c = counts(), ramp = new BaggageRamp(c, wary, tugs);
    // Off the inbound aircraft at 10076, the onward flight leaving at 20000: by tug to the onward
    // flight's bag room, in at 10151, at the make-up at 10331.
    const sorted = ramp.transfer(inbound, out, 10000, 2, false);
    const [desk] = ramp.accept(out, 1, 10000, false);
    expect(c).toMatchObject({ sortedTransfers: 2, tailToTail: 0, onScreen: 1, searched: 1, keyed: 3 });
    ramp.advance(10330);
    expect(ramp.inBagRoom(out.id)).toEqual({ sorting: 3, cart: 0, late: 0 });
    ramp.advance(10331);
    expect(ramp.inBagRoom(out.id)).toEqual({ sorting: 1, cart: 2, late: 0 });
    ramp.advance(10810);
    expect(ramp.inBagRoom(out.id)).toEqual({ sorting: 0, cart: 3, late: 0 });
    // Off at 17076, the flight leaving within the hour: straight across, at its stand at 17106 and in
    // ahead of the make-up's cart.
    const across = ramp.transfer(inbound, out, 17000, 3, false);
    expect(c).toMatchObject({ sortedTransfers: 2, tailToTail: 3 });
    ramp.advance(17106);
    expect(ramp.current(out.id, 17130)).toMatchObject({ direction: 'load', startsAt: 17124, caseIds: across });
    for (const t of [18200, 18260, 18400]) ramp.advance(t);
    expect(ramp.inHold(out.id)).toEqual([...across, ...sorted, desk]);
    expect(ramp.routeOf(out.id, across[0])).toEqual({ via: 'across', left: 17076, at: 17106 });
    expect(ramp.routeOf(out.id, sorted[0])).toEqual({ via: 'cart', left: 18200, at: 18260 });
    // Off at 19376, the run would have it at the stand at 19406, after the hold is shut at 19400:
    // held in the bag room for a later flight, not waited for.
    const [tooLate] = ramp.transfer(inbound, out, 19300, 1, false);
    expect(c).toMatchObject({ sortedTransfers: 2, tailToTail: 3, transferAccepted: 6, checked: 1, loaded: 6, pendingOutbound: 1 });
    expect(ramp.inBagRoom(out.id).late).toBe(1);
    expect(out.baggagePending).toBe(0);
    expect(ramp.routeOf(out.id, tooLate)).toBeUndefined();
    expect(balanced(c)).toBe(true);
  });

  it('takes a bag asked off from those held for a later flight at once, and gives the rest back when the flight is called off', () => {
    const { visits: [out] } = scene();
    const c = counts(), ramp = new BaggageRamp(c, plain, site());
    const [asked] = ramp.accept(out, 2, 18000, false);
    ramp.advance(18200);
    expect(ramp.inBagRoom(out.id).late).toBe(2);
    expect(ramp.offload(out, [asked], 19000, 300)).toMatchObject({ found: [asked], offAt: 19000 });
    expect(out.baggageOffloadUntil).toBe(-Infinity);
    expect(c).toMatchObject({ offloaded: 1, pendingOutbound: 1 });
    expect(out.baggagePending).toBe(0);
    out.outboundCancelled = true;
    ramp.advance(19100);
    expect(c).toMatchObject({ returned: 1, pendingOutbound: 0 });
    expect(ramp.inBagRoom(out.id).late).toBe(0);
    expect(balanced(c)).toBe(true);
  });
});

describe('the bag room, over random days', () => {
  it('keeps every bag counted once at every step, gives each an outcome, and puts none in a hold but on its flight\'s cart while its make-up is open, or straight across', () => {
    const rng = new Rng(5);
    const seen = counts();
    for (let day = 0; day < 40; day += 1) {
      // Eight flights to two places, leaving between 4 and 10 hours in, each at its stand from one
      // to three hours before; and two aircraft come in at midnight, some of whose passengers change.
      const rotations = Array.from({ length: 8 }, (_, i) => flight(i, i % 2 ? 'JFK' : 'ORD', Math.round(rng.range(4, 10) * 3600), `C${i}`));
      rotations.push(flight(8, 'DEN', 80000, 'C8'), flight(9, 'DEN', 80000, 'C9'));
      const { book, visits } = scene(rotations);
      const outs = visits.slice(0, 8), ins = visits.slice(8);
      // Some aircraft come to their stand only after their flight's make-up has closed.
      const blockAt = new Map(outs.map((v) => [v.id, v.etd - rng.range(900, 3 * 3600)]));
      for (const v of outs) v.onBlockAt = NOT_YET;
      const opens = new Map(outs.map((v) => [v.id, makeUpOpen(v.etd, CONFIG.sorting).opens]));
      const drive = Math.round(rng.range(60, 400)), cross = Math.round(rng.range(60, 300));
      // A bag that missed its flight is sent on the first of the airline's flights to the same place
      // whose make-up is still open, never one called off.
      const onward = (missed: Visit, at: number): Visit | undefined => {
        const next = nextFlight(book.visits.values(), missed, at);
        const open = outs.filter((v) => v !== missed && !v.outboundCancelled && v.rotation.to === missed.rotation.to && makeUpOpen(v.etd, CONFIG.sorting).closes > at);
        expect(next?.etd).toBe(open.length ? Math.min(...open.map((v) => v.etd)) : undefined);
        if (next) expect([next.outboundCancelled, next.rotation.airline, next.rotation.to]).toEqual([false, missed.rotation.airline, missed.rotation.to]);
        return next;
      };
      const c = counts(), ramp = new BaggageRamp(c, rng.fork(`day ${day}`), site(drive, cross, onward));
      const bagsOf = new Map<number, number[]>(), flightOf = new Map<number, Visit>(), transfers = new Set<number>(), flown = new Set<number>();
      const pickOut = (): Visit => outs[rng.int(outs.length)];
      for (let now = 0; now <= 60000; now += 30) {
        for (const v of outs) {
          if (v.onBlockAt === NOT_YET && !v.outboundCancelled && now >= blockAt.get(v.id)!) v.onBlockAt = now;
          // A few are called off before their aircraft comes, and a few are delayed.
          if (v.onBlockAt === NOT_YET && !v.outboundCancelled && rng.chance(0.00005)) v.outboundCancelled = true;
          if (now < v.etd - 3600 && rng.chance(0.0002)) v.etd += 900;
        }
        if (rng.chance(0.3)) {
          const v = pickOut(), ids = ramp.accept(v, 1 + rng.int(4), now, rng.chance(0.01));
          bagsOf.set(v.id, [...(bagsOf.get(v.id) ?? []), ...ids]);
          for (const id of ids) flightOf.set(id, v);
        }
        if (rng.chance(0.05)) {
          const v = pickOut();
          for (const id of ramp.transfer(ins[rng.int(ins.length)], v, now, 1 + rng.int(3), rng.chance(0.01))) {
            transfers.add(id);
            flightOf.set(id, v);
            bagsOf.get(v.id)?.push(id) ?? bagsOf.set(v.id, [id]);
          }
        }
        if (rng.chance(0.003)) {
          // Owners not aboard: their bags asked off, wherever they are.
          const v = pickOut(), ids = bagsOf.get(v.id) ?? [];
          if (ids.length && Number.isFinite(v.onBlockAt) && !Number.isFinite(v.offBlockAt)) ramp.offload(v, [ids[rng.int(ids.length)]], now, rng.range(120, 600));
        }
        ramp.advance(now);
        expect(balanced(c), `day ${day} at ${now}`).toBe(true);
        for (const v of outs) {
          if (departureClosed(v) || !Number.isFinite(v.onBlockAt) || now < v.etd || v.baggagePending || now < (v.baggageOffloadUntil ?? -Infinity)) continue;
          // Going: every bag in the hold came on its own flight's cart, out while its make-up was
          // open, or straight across, changing planes; it was checked for this flight, or sent on
          // from an earlier one to the same place; and none has flown before.
          const closes = makeUpOpen(v.etd, CONFIG.sorting).closes;
          for (const id of ramp.inHold(v.id)) {
            const checkedFor = flightOf.get(id)!;
            if (checkedFor !== v) expect([checkedFor.rotation.to, checkedFor.etd < v.etd]).toEqual([v.rotation.to, true]);
            const route = ramp.routeOf(v.id, id);
            expect(route, `bag ${id} into ${v.id}`).toBeDefined();
            if (route!.via === 'cart') {
              expect(route!.left).toBeGreaterThanOrEqual(opens.get(v.id)!);
              expect(route!.left).toBeLessThanOrEqual(closes);
              expect(route!.at).toBe(route!.left + drive);
            } else {
              expect(transfers.has(id)).toBe(true);
              expect(route!.at).toBe(route!.left + cross);
              expect(route!.at).toBeLessThanOrEqual(v.etd - CONFIG.sorting.shut);
            }
            expect(flown.has(id)).toBe(false);
            flown.add(id);
          }
          v.offBlockAt = now;
          v.doorsClosed = true;
        }
      }
      // Every flight gone or called off by then: every bag has an outcome.
      expect(outs.every((v) => v.outboundCancelled || Number.isFinite(v.offBlockAt))).toBe(true);
      expect(c.pendingOutbound).toBe(0);
      expect(c.loaded).toBe(flown.size);
      for (const key of Object.keys(seen) as (keyof typeof seen)[]) seen[key] += c[key];
    }
    // Every way through the bag room was taken.
    for (const way of ['stored', 'onScreen', 'searched', 'keyed', 'carts', 'tailToTail', 'sortedTransfers', 'sentOn', 'leftBehind', 'misrouted', 'offloaded', 'returned'] as const) expect(seen[way], way).toBeGreaterThan(0);
    expect(seen.carted).toBeLessThanOrEqual(seen.carts * CONFIG.sorting.cart);
  });
});
