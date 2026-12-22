// The outbound ledger: bags from where they go in to the aircraft's hold, by their actual ids. A bag
// checked at a desk, or changing planes by the bag room, goes through the bag room's sorter to its
// flight's make-up (src/sim/behaviour/baggage/sorting.ts): it waits in the early bag store until the
// make-up opens, is stacked on a cart there, and goes out to the aircraft when the cart is full or
// the make-up closes. One that reaches the make-up after it has closed has missed its flight: it is
// held in the bag room until the flight has gone, then sent on the next of its airline's flights to
// the same place, or left behind. A bag changing planes on a tight connection is driven straight
// across, tail to tail. At the stand a hold keeps its loads in the order they went in, so a bag
// whose owner is not aboard a flight abroad can be found and taken off before it leaves
// (src/sim/behaviour/baggage/match.ts).
import type { Visit } from '../airside/flights.ts';
import { dig } from '../behaviour/baggage/match.ts';
import { cartGoes, makeUpOpen, sendOn, sortTime, transferWay, type Input, type Onward, type SortTerms } from '../behaviour/baggage/sorting.ts';
import type { Random } from '../behaviour/random.ts';
import { CONFIG } from '../config.ts';

export interface RampBatch {
  direction: 'load' | 'unload';
  startsAt: number;
  endsAt: number;
  bags: number;
  caseIds: number[];
  /** Part of digging bags out of the hold: those off it to reach bags under them, or going back in, counted in it all along. */
  digging?: boolean;
}
export interface OutboundBagCounts {
  checked: number;
  transferAccepted: number;
  /** In the bag room, on a cart, at the stand or going into the hold: still to fly, or to be sent on. */
  pendingOutbound: number;
  loaded: number;
  returned: number;
  /** Missed their flight at its make-up, with no later flight to send them on. */
  leftBehind: number;
  misrouted: number;
  /** Taken off a flight abroad, or pulled before going on, their owner not aboard. */
  offloaded: number;
  /** Through the bag room: kept in the early bag store until their make-up opened; looked at on a screen; searched by hand; their tag keyed in. */
  stored: number;
  onScreen: number;
  searched: number;
  keyed: number;
  /** Carts out from the make-ups to the aircraft, and the bags on them. */
  carts: number;
  carted: number;
  /** Bags changing planes driven straight across, tail to tail; and those through the bag room. */
  tailToTail: number;
  sortedTransfers: number;
  /** Missed their flight at its make-up and sent on a later one, counted pending again until loaded. */
  sentOn: number;
}
/** Bags asked off a flight, their owner not aboard: those bound for its hold or in it when asked; those taken off, and when they were off the aircraft, once they are (NaN until then). */
export interface Offload {
  readonly ids: readonly number[];
  found: number[];
  offAt: number;
}
/** How a bag reached its flight's stand: on a cart from the flight's make-up, or straight across from its inbound aircraft. */
export interface Route {
  via: 'cart' | 'across';
  /** When it left the make-up or the inbound aircraft, and when it was at the stand. */
  left: number;
  at: number;
}
/** Read-only live status of an individual case tracked by the bag room and ramp ledger. */
export type RampBagStage =
  | 'sorting'
  | 'onScreen'
  | 'searched'
  | 'keyed'
  | 'earlyStore'
  | 'makeUp'
  | 'cartTransit'
  | 'tailToTail'
  | 'loading'
  | 'stowed'
  | 'offloading'
  | 'unloading'
  | 'late'
  | 'misrouted'
  | 'returned'
  | 'leftBehind';
export interface RampBagStatus {
  id: number;
  visitId: number;
  stage: RampBagStage;
  input?: Input;
  readyAt?: number;
  endsAt?: number;
  makeUpOpens?: number;
  makeUpCloses?: number;
  fromVisitId?: number;
}
export interface FlightRampSummary {
  total: number;
  sorting: number;
  earlyStore: number;
  makeUp: number;
  inTransit: number;
  loading: number;
  loaded: number;
  unloading: number;
  late: number;
}
interface CaseSortMeta {
  visitId: number;
  enteredAt: number;
  readyAt: number;
  onScreen: boolean;
  searched: boolean;
  keyed: boolean;
  input: Input;
  fromVisitId?: number;
  outcome?: 'misrouted' | 'returned' | 'leftBehind';
}
/** What the ledger asks of the airport: how long a tug takes, and which flight a bag that missed its own is sent on. */
export interface BagRoomSite {
  /** When the handler has actually put this assigned case down on the cart. */
  stagedAt?(id: number): number | undefined;
  /** Seconds for a tug and its carts between the bag room that makes up flight `visit` and its stand, or the stand of flight `from`, hitching and unhitching too. */
  drive(visit: Visit, from?: Visit): number;
  /** Seconds for a tug from flight `from`'s stand straight to flight `to`'s. */
  across(from: Visit, to: Visit): number;
  /** The flight, not called off, that a bag that missed `visit` is sent on from the bag room at `at`, if any. */
  sendOn(visit: Visit, at: number): Visit | undefined;
}
/**
 * Of `visits`, the flight a bag that missed `missed` is sent on from the bag room at `at`: the first
 * to leave of its airline's to the same place, not called off, whose make-up is still open (and so
 * not yet gone); none when there is none.
 */
export function nextFlight(visits: Iterable<Visit>, missed: Visit, at: number, terms: SortTerms = CONFIG.sorting): Visit | undefined {
  const { airline, to } = missed.rotation;
  const flights: (Onward & { visit: Visit })[] = [];
  for (const v of visits) {
    if (v.id === missed.id || v.rotation.airline !== airline || v.rotation.to !== to || v.outboundCancelled) continue;
    flights.push({ airline, to, departs: v.etd, visit: v });
  }
  return sendOn(flights, { airline, to, departs: missed.etd }, at, terms)?.visit;
}
interface Asked extends Offload {
  /** When the call came, and seconds from it until a crew is at the hold to dig. */
  at: number;
  respond: number;
}
interface Lot { ready: number; ids: number[] }
export type CartAccess = 'available' | 'full' | 'rejected';
interface Hold {
  visit: Visit;
  /** In the bag room's sorter, each due at the make-up at `ready`. */
  sorting: Lot[];
  /** On the cart being filled at the make-up. */
  cart: number[];
  /** The full cart cannot go before its last assignment. Once it
   * goes, its tow time is the lower bound on the next assignment. */
  cartReadyAt: number;
  /** Reached the make-up after it had closed: held in the bag room until the flight has gone. */
  late: number[];
  /** Carts on their way to the stand, or there, at `ready`. */
  waiting: Lot[];
  jobs: RampBatch[];
  previous?: RampBatch;
  /** Bags this flight is to wait for: in the sorter, on the cart, on the way to the stand or going in. */
  pending: number;
  loaded: number;
  /** The loads in the hold, the first loaded first, each the ids that went in together. */
  stowed: number[][];
  /** Bags asked off, the first asked first; and when the last dig planned is done. */
  asked: Asked[];
  dugUntil: number;
  /** How each bag delivered to the stand came to it. */
  routes: Map<number, Route>;
}
/** Bags an inbound cart takes off a hold. */
const CART = 16;
/** Seconds to take a cart's bags, or a container, off a hold; and to put one in, and each bag more. */
const UNLOAD = 64;
const LOAD = 12;
const PER_BAG = 4;

export interface BaggageRampObserver {
  onSort?(
    id: number,
    visitId: number,
    enteredAt: number,
    readyAt: number,
    opensAt: number,
    closesAt: number,
    flags: { onScreen: boolean; searched: boolean; keyed: boolean },
    input: Input,
    fromVisitId?: number,
  ): void;
  onMakeUpCart?(id: number, visitId: number, at: number, slot: number): void;
  onCartDispatched?(visitId: number, ids: readonly number[], leftAt: number, arriveAt: number, via: Route['via'], fromVisitId?: number): void;
  onSortedTransferDrive?(visitId: number, fromVisitId: number, ids: readonly number[], leftAt: number, arriveAt: number): void;
  onLoadBatch?(visitId: number, ids: readonly number[], startsAt: number, endsAt: number): void;
}
export class BaggageRamp {
  observer?: BaggageRampObserver;
  private readonly holds = new Map<number, Hold>();
  private readonly caseMeta = new Map<number, CaseSortMeta>();
  private readonly caseHold = new Map<number, number>();
  private readonly holdCases = new Map<number, number[]>();
  private readonly counts: OutboundBagCounts;
  private readonly random: Random;
  site: BagRoomSite;
  private readonly terms: SortTerms;
  private nextId = 0;
  constructor(counts: OutboundBagCounts, random: Random, site: BagRoomSite, terms: SortTerms = CONFIG.sorting) {
    this.counts = counts;
    this.random = random;
    this.site = site;
    this.terms = terms;
  }

  caseId(): number { return ++this.nextId; }

  private trackCase(id: number, visitId: number, meta?: CaseSortMeta): void {
    const prev = this.caseHold.get(id);
    if (prev !== visitId) {
      this.caseHold.set(id, visitId);
      let list = this.holdCases.get(visitId);
      if (!list) this.holdCases.set(visitId, (list = []));
      list.push(id);
    }
    if (meta) this.caseMeta.set(id, meta);
  }

  private hold(visit: Visit): Hold {
    let hold = this.holds.get(visit.id);
    if (!hold) {
      hold = { visit, sorting: [], cart: [], cartReadyAt: -Infinity, late: [], waiting: [], jobs: [], pending: 0, loaded: 0, stowed: [], asked: [], dugUntil: -Infinity, routes: new Map() };
      this.holds.set(visit.id, hold);
    }
    return hold;
  }

  /** Bags checked at a desk, including through-tagged cases re-checked after
   * customs. These are transfers for the ledger, but enter the same screening
   * line as local departures. They have already been unloaded and reclaimed. */
  accept(visit: Visit | undefined, bags: number | number[], at: number, misrouted: boolean, fromVisitId?: number): number[] {
    const ids = typeof bags === 'number' ? Array.from({ length: bags }, () => this.caseId()) : bags;
    if (fromVisitId === undefined) this.counts.checked += ids.length;
    else {
      this.counts.transferAccepted += ids.length;
      if (visit && !visit.outboundCancelled && !misrouted) this.counts.sortedTransfers += ids.length;
    }
    this.induct(visit, ids, at, 'desk', misrouted, fromVisitId);
    return ids;
  }

  /**
   * Bags changing planes, already tagged on their inbound flight: off the inbound aircraft on its
   * carts, then straight across to the onward flight's aircraft when it leaves soon, or to the bag
   * room's transfer input. They bypass the public bag drop and claim belt.
   */
  transfer(arrival: Visit, onward: Visit, now: number, bags: number, misrouted: boolean): number[] {
    const ids = Array.from({ length: bags }, () => this.caseId());
    let off = now;
    for (const id of ids) off = Math.max(off, this.unload(arrival, now, id));
    this.counts.transferAccepted += bags;
    if (!bags) return ids;
    const across = this.site.across(arrival, onward);
    const way = onward.outboundCancelled || misrouted ? 'sorter' : transferWay(off, onward.etd, across, this.terms);
    if (way === 'sorter') {
      if (!onward.outboundCancelled && !misrouted) this.counts.sortedTransfers += bags;
      const arriveAt = off + this.site.drive(onward, arrival);
      if (!onward.outboundCancelled && !misrouted) {
        this.observer?.onSortedTransferDrive?.(onward.id, arrival.id, ids, off, arriveAt);
      }
      this.induct(onward, ids, arriveAt, 'transfer', misrouted, arrival.id);
      return ids;
    }
    this.counts.pendingOutbound += bags;
    const hold = this.hold(onward);
    if (way === 'late') {
      // Too late even straight across: to the bag room, held there for a later flight.
      hold.late.push(...ids);
      for (const id of ids) {
        this.trackCase(id, onward.id, { visitId: onward.id, enteredAt: off, readyAt: off, onScreen: false, searched: false, keyed: false, input: 'transfer', fromVisitId: arrival.id });
      }
      return ids;
    }
    this.counts.tailToTail += bags;
    hold.pending += bags;
    onward.baggagePending = hold.pending;
    for (const id of ids) {
      this.trackCase(id, onward.id, { visitId: onward.id, enteredAt: off, readyAt: off + across, onScreen: false, searched: false, keyed: false, input: 'transfer', fromVisitId: arrival.id });
    }
    this.deliver(hold, ids, off, off + across, 'across', arrival.id);
    return ids;
  }

  /** Into the bag room at `at`, at `input`, for flight `visit`: counted pending, on the sorter to its make-up. */
  private induct(visit: Visit | undefined, ids: number[], at: number, input: Input, misrouted: boolean, fromVisitId?: number): void {
    const bags = ids.length;
    if (!bags) return;
    if (visit?.outboundCancelled) {
      this.counts.returned += bags;
      for (const id of ids) this.caseMeta.set(id, { visitId: visit.id, enteredAt: at, readyAt: at, onScreen: false, searched: false, keyed: false, input, outcome: 'returned' });
    } else if (!visit) {
      this.counts.leftBehind += bags;
      for (const id of ids) this.caseMeta.set(id, { visitId: -1, enteredAt: at, readyAt: at, onScreen: false, searched: false, keyed: false, input, outcome: 'leftBehind' });
    } else if (misrouted) {
      this.counts.misrouted += bags;
      for (const id of ids) this.caseMeta.set(id, { visitId: visit.id, enteredAt: at, readyAt: at, onScreen: false, searched: false, keyed: false, input, outcome: 'misrouted' });
    } else {
      this.counts.pendingOutbound += bags;
      this.sort(this.hold(visit), ids, at, input, fromVisitId);
    }
  }

  /** Bags counted pending put on the sorter at `at`, at `input`, each due at `hold`'s make-up when its time through the bag room is up. */
  private sort(hold: Hold, ids: readonly number[], at: number, input: Input, fromVisitId?: number): void {
    const { opens, closes } = makeUpOpen(hold.visit.etd, this.terms);
    for (const id of ids) {
      const s = sortTime(this.random, input, this.terms);
      this.counts.onScreen += Number(s.onScreen);
      this.counts.searched += Number(s.searched);
      this.counts.keyed += Number(s.keyed);
      const ready = at + s.seconds;
      hold.sorting.push({ ready, ids: [id] });
      this.trackCase(id, hold.visit.id, { visitId: hold.visit.id, enteredAt: at, readyAt: ready, onScreen: s.onScreen, searched: s.searched, keyed: s.keyed, input, fromVisitId });
      this.observer?.onSort?.(id, hold.visit.id, at, ready, opens, closes, { onScreen: s.onScreen, searched: s.searched, keyed: s.keyed }, input, fromVisitId);
    }
    hold.pending += ids.length;
    hold.visit.baggagePending = hold.pending;
  }

  /** A cart of bags `ids`, left from the make-up or another aircraft at `left`, at `hold`'s stand at `ready`. */
  private deliver(hold: Hold, ids: number[], left: number, ready: number, via: Route['via'], fromVisitId?: number): void {
    hold.waiting.push({ ready, ids });
    for (const id of ids) hold.routes.set(id, { via, left, at: ready });
    this.observer?.onCartDispatched?.(hold.visit.id, ids, left, ready, via, fromVisitId);
  }

  /** How bag `id` reached flight `visit`'s stand, while the flight's hold is kept; none if it has not. */
  routeOf(visit: number, id: number): Route | undefined {
    return this.holds.get(visit)?.routes.get(id);
  }

  /** A partly filled inbound cart can receive more cases until work on it starts. */
  unload(visit: Visit, now: number, id: number): number {
    const hold = this.hold(visit);
    let batch = hold.jobs.at(-1);
    if (!batch || batch.direction !== 'unload' || batch.bags === CART || batch.startsAt <= now) {
      const startsAt = Math.max(now + 12, visit.onBlockAt + 90, batch?.endsAt ?? -Infinity);
      batch = { direction: 'unload', startsAt, endsAt: startsAt + UNLOAD, bags: 0, caseIds: [] };
      hold.jobs.push(batch);
    }
    batch.bags++;
    batch.caseIds.push(id);
    this.trackCase(id, visit.id);
    visit.baggageUnloadUntil = batch.endsAt;
    return batch.endsAt;
  }

  /** A tag may finish screening between two five-second ledger ticks.
   * Is it waiting for a later cart? All halls share the same flight's
   * cart. Count predecessors by the same stable order as bagRoom. */
  cartAccess(id: number): CartAccess {
    const tag = this.caseMeta.get(id);
    const hold = tag && this.holds.get(tag.visitId);
    if (!tag || !hold) return 'available';
    if (hold.late.includes(id)) return 'rejected';
    let room = this.terms.cart - hold.cart.length;
    if (room >= hold.sorting.length) return 'available';
    let seen = false;
    for (const lot of hold.sorting) {
      if (lot.ids.includes(id)) seen = true;
      else if (lot.ready < tag.readyAt || !seen && lot.ready === tag.readyAt) {
        room -= lot.ids.length;
      }
    }
    return seen && room <= 0 ? 'full' : 'available';
  }

  /** Read-only status of bag `id` across the bag room, apron transit and aircraft hold. */
  inspectCase(id: number, now: number): RampBagStatus | null {
    const meta = this.caseMeta.get(id);
    if (meta?.outcome) return { id, visitId: meta.visitId, stage: meta.outcome, input: meta.input };
    const visitId = this.caseHold.get(id) ?? meta?.visitId;
    if (visitId === undefined) return null;
    const hold = this.holds.get(visitId);
    if (!hold) return null;
    const { opens, closes } = makeUpOpen(hold.visit.etd, this.terms);
    for (const job of hold.jobs) {
      if (!job.caseIds.includes(id)) continue;
      if (job.digging) return { id, visitId, stage: 'offloading', readyAt: job.startsAt, endsAt: job.endsAt, fromVisitId: meta?.fromVisitId };
      if (job.direction === 'unload') return { id, visitId, stage: 'unloading', readyAt: job.startsAt, endsAt: job.endsAt, fromVisitId: meta?.fromVisitId };
      if (now >= job.startsAt) return { id, visitId, stage: 'loading', readyAt: job.startsAt, endsAt: job.endsAt, fromVisitId: meta?.fromVisitId };
      const route = hold.routes.get(id);
      return { id, visitId, stage: route?.via === 'across' ? 'tailToTail' : 'cartTransit', readyAt: job.startsAt, endsAt: job.endsAt, fromVisitId: meta?.fromVisitId };
    }
    if (hold.previous && hold.previous.startsAt <= now && now < hold.previous.endsAt && hold.previous.caseIds.includes(id)) {
      const stage: RampBagStage = hold.previous.digging ? 'offloading' : hold.previous.direction === 'unload' ? 'unloading' : 'loading';
      return { id, visitId, stage, readyAt: hold.previous.startsAt, endsAt: hold.previous.endsAt, fromVisitId: meta?.fromVisitId };
    }
    for (const load of hold.stowed) {
      if (load.includes(id)) return { id, visitId, stage: 'stowed', fromVisitId: meta?.fromVisitId };
    }
    for (const lot of hold.waiting) {
      if (!lot.ids.includes(id)) continue;
      const route = hold.routes.get(id);
      return { id, visitId, stage: route?.via === 'across' ? 'tailToTail' : 'cartTransit', readyAt: lot.ready, fromVisitId: meta?.fromVisitId };
    }
    if (hold.cart.includes(id)) return { id, visitId, stage: 'makeUp', makeUpOpens: opens, makeUpCloses: closes, input: meta?.input, fromVisitId: meta?.fromVisitId };
    if (hold.late.includes(id)) return { id, visitId, stage: 'late', makeUpCloses: closes, input: meta?.input, fromVisitId: meta?.fromVisitId };
    for (const lot of hold.sorting) {
      if (!lot.ids.includes(id)) continue;
      if (lot.ready <= now && now < opens) {
        return { id, visitId, stage: 'earlyStore', readyAt: opens, makeUpOpens: opens, makeUpCloses: closes, input: meta?.input, fromVisitId: meta?.fromVisitId };
      }
      const stage: RampBagStage = meta?.searched ? 'searched' : meta?.onScreen ? 'onScreen' : meta?.keyed ? 'keyed' : 'sorting';
      return { id, visitId, stage, readyAt: lot.ready, makeUpOpens: opens, makeUpCloses: closes, input: meta?.input, fromVisitId: meta?.fromVisitId };
    }
    return null;
  }

  /** Read-only summary of a flight's bags across the bag room, apron transit and aircraft hold. */
  flightSummary(visitId: number, now: number): FlightRampSummary {
    const out: FlightRampSummary = { total: 0, sorting: 0, earlyStore: 0, makeUp: 0, inTransit: 0, loading: 0, loaded: 0, unloading: 0, late: 0 };
    const hold = this.holds.get(visitId);
    if (!hold) return out;
    const { opens } = makeUpOpen(hold.visit.etd, this.terms);
    for (const lot of hold.sorting) {
      if (lot.ready <= now && now < opens) out.earlyStore += lot.ids.length;
      else out.sorting += lot.ids.length;
    }
    out.makeUp = hold.cart.length;
    out.late = hold.late.length;
    for (const lot of hold.waiting) out.inTransit += lot.ids.length;
    for (const job of hold.jobs) {
      if (job.digging) continue;
      if (job.direction === 'unload') out.unloading += job.bags;
      else if (now >= job.startsAt) out.loading += job.bags;
      else out.inTransit += job.bags;
    }
    out.loaded = hold.loaded;
    // Late cases still belong to this flight until retagging. They
    // count on the inspector, but the aircraft no longer waits for them.
    out.total = hold.pending + hold.loaded + out.late;
    return out;
  }

  private forgetHold(id: number, _hold: Hold): void {
    this.holds.delete(id);
    const list = this.holdCases.get(id);
    if (list) {
      for (const caseId of list) {
        if (this.caseHold.get(caseId) === id) this.caseHold.delete(caseId);
        const meta = this.caseMeta.get(caseId);
        if (meta && meta.visitId === id && !meta.outcome) this.caseMeta.delete(caseId);
      }
      this.holdCases.delete(id);
    }
  }

  /** The bags in a flight's hold, by id, the first loaded first; none once it has gone. */
  inHold(visit: number): number[] {
    return this.holds.get(visit)?.stowed.flat() ?? [];
  }

  /** All cases still tagged for this visit, including late ones until
   * retagged. Only pending cases hold the aircraft at its stand. */
  manifest(visit: number): number {
    const hold = this.holds.get(visit);
    return hold ? hold.pending + hold.loaded + hold.late.length : 0;
  }

  /** Bags in the bag room for flight `visit`: in the sorter or the early bag store, on the make-up's cart, or held there having missed it. */
  inBagRoom(visit: number): { sorting: number; cart: number; late: number } {
    const hold = this.holds.get(visit);
    return { sorting: hold?.sorting.reduce((n, lot) => n + lot.ids.length, 0) ?? 0, cart: hold?.cart.length ?? 0, late: hold?.late.length ?? 0 };
  }

  /**
   * The bags `ids` asked off flight `visit` at `now`, their owner not aboard: of them, those bound
   * for its hold or in it are pulled at once from the bag room or their carts, or dug out of the
   * hold by a crew there `respond` seconds after the call, with the bags of any other call come by
   * then (src/sim/behaviour/baggage/match.ts); and the aircraft is held (`baggageOffloadUntil`)
   * until the hold is closed again. Nothing when none of them is bound for the hold or in it, sent
   * astray as they may be.
   */
  offload(visit: Visit, ids: readonly number[], now: number, respond: number): Offload | undefined {
    const hold = this.holds.get(visit.id);
    if (!hold || visit.outboundCancelled) return undefined;
    const asked = new Set(ids);
    const bound = [
      ...hold.sorting.map((lot) => lot.ids), hold.cart, hold.late, ...hold.waiting.map((lot) => lot.ids),
      ...hold.jobs.filter((job) => job.direction === 'load' && !job.digging).map((job) => job.caseIds), ...hold.stowed,
    ].flatMap((load) => load.filter((id) => asked.has(id)));
    if (!bound.length) return undefined;
    const offload: Asked = { ids: bound, found: [], offAt: NaN, at: now, respond };
    hold.asked.push(offload);
    this.serveAsked(hold, now);
    return offload;
  }

  /**
   * Bags asked off: each not yet in the hold pulled at once, from the bag room, its cart, or a load
   * not yet begun; and those in it, or going in, dug out once a crew is at the hold, `respond` after
   * the first call still open, and all that is to go in has gone in: one dig for every bag asked off
   * by then, after any dig before it. Those of a call none of whose bags is left in the hold, or
   * going in, are off. The aircraft waits until every dig is done.
   */
  private serveAsked(hold: Hold, now: number): void {
    const v = hold.visit;
    const going = (job: RampBatch) => job.direction === 'load' && !job.digging;
    const wanted = new Set(hold.asked.flatMap((asked) => asked.ids));
    const pulled = new Set<number>();
    const pull = (ids: number[]): number[] => ids.filter((id) => {
      if (!wanted.has(id)) return true;
      pulled.add(id);
      return false;
    });
    for (const lot of [...hold.sorting, ...hold.waiting]) lot.ids = pull(lot.ids);
    hold.sorting = hold.sorting.filter((lot) => lot.ids.length);
    hold.waiting = hold.waiting.filter((lot) => lot.ids.length);
    hold.cart = pull(hold.cart);
    for (const job of hold.jobs) {
      if (!going(job) || job.startsAt <= now) continue;
      const before = job.caseIds.length;
      job.caseIds = pull(job.caseIds);
      job.bags = job.caseIds.length;
      job.endsAt -= (before - job.bags) * PER_BAG;
    }
    hold.jobs = hold.jobs.filter((job) => !going(job) || job.bags > 0);
    // Those held in the bag room, having missed the make-up, are not waited for.
    const late = hold.late.length;
    hold.late = pull(hold.late);
    const unwaited = late - hold.late.length;
    if (pulled.size) {
      hold.pending -= pulled.size - unwaited;
      this.counts.pendingOutbound -= pulled.size;
      this.counts.offloaded += pulled.size;
      v.baggagePending = hold.pending;
    }
    const inHold = new Set([...hold.stowed.flat(), ...hold.jobs.filter(going).flatMap((job) => job.caseIds)]);
    hold.asked = hold.asked.filter((asked) => {
      asked.found.push(...asked.ids.filter((id) => pulled.has(id)));
      if (asked.ids.some((id) => inHold.has(id))) return true;
      asked.offAt = now;
      return false;
    });
    const first = hold.asked[0];
    if (first && now >= first.at + first.respond && !hold.waiting.length && !hold.jobs.some(going)) {
      const plan = dig(hold.stowed, wanted);
      let t = Math.max(now, hold.jobs.at(-1)?.endsAt ?? -Infinity);
      for (const load of plan.off) {
        hold.jobs.push({ direction: 'unload', digging: true, startsAt: t, endsAt: t + UNLOAD, bags: load.length, caseIds: load });
        t += UNLOAD;
      }
      const offAt = t;
      for (const load of plan.back) {
        const endsAt = t + LOAD + load.length * PER_BAG;
        hold.jobs.push({ direction: 'load', digging: true, startsAt: t, endsAt, bags: load.length, caseIds: [...load] });
        t = endsAt;
      }
      hold.stowed = [...hold.stowed.slice(0, hold.stowed.length - plan.off.length), ...plan.back];
      hold.loaded -= plan.found.length;
      this.counts.loaded -= plan.found.length;
      this.counts.offloaded += plan.found.length;
      hold.dugUntil = Math.max(hold.dugUntil, t);
      const found = new Set(plan.found);
      for (const asked of hold.asked.splice(0)) {
        asked.found.push(...asked.ids.filter((id) => found.has(id)));
        asked.offAt = offAt;
      }
    }
    v.baggageOffloadUntil = hold.asked.length ? Infinity : hold.dugUntil;
  }

  cancel(visit: Visit, now: number): void {
    const hold = this.holds.get(visit.id);
    if (!hold) return;
    const late = hold.late.length;
    this.counts.returned += hold.pending + hold.loaded + late;
    this.counts.loaded -= hold.loaded;
    this.counts.pendingOutbound -= hold.pending + late;
    hold.pending = hold.loaded = 0;
    hold.sorting.length = 0;
    hold.cart.length = 0;
    hold.late.length = 0;
    hold.waiting.length = 0;
    hold.stowed.length = 0;
    // Nothing is dug out of a flight that will not go: its bags go back to their owners with the rest.
    for (const asked of hold.asked.splice(0)) asked.offAt = now;
    hold.jobs = hold.jobs.filter(job => job.direction === 'unload' && !job.digging);
    visit.baggagePending = 0;
    visit.baggageOffloadUntil = undefined;
  }

  current(visit: number, now: number): RampBatch | undefined {
    const hold = this.holds.get(visit), previous = hold?.previous;
    if (previous && previous.startsAt <= now && now < previous.endsAt) return previous;
    return hold?.jobs.find(job => job.startsAt <= now && now < job.endsAt);
  }

  /**
   * The bag room up to `now`: each bag due at its flight's make-up by then, in the order they come,
   * kept in the store until the make-up opens and put on its cart, a cart going out when full; once
   * the make-up has closed, the last cart with what it has, and every bag still to come held as too
   * late; and once the flight has gone, those held sent on or left behind.
   */
  private bagRoom(hold: Hold, now: number): void {
    const v = hold.visit;
    const { opens, closes } = makeUpOpen(v.etd, this.terms);
    if (hold.sorting.length) {
      hold.sorting.sort((a, b) => a.ready - b.ready);
      // Closing stops new admissions even if the last cart is still
      // being packed. Keep cases already admitted in the loading queue.
      if (now >= closes) {
        // A physical release between ledger passes has already reserved a
        // handler and a place. Even a revised cutoff cannot undo that trip.
        const cut = hold.sorting.findIndex(lot => lot.ready >= closes && this.site.stagedAt?.(lot.ids[0]) === undefined);
        if (cut >= 0) {
          const late = hold.sorting.splice(cut).flatMap(lot => lot.ids);
          hold.late.push(...late);
          hold.pending -= late.length;
          v.baggagePending = hold.pending;
        }
      }
    }
    // Assigned places are not free until the tug has taken the full
    // cart. Cases already through screening keep their original cutoff.
    if (hold.cart.length === this.terms.cart && !this.cartOut(hold, hold.cartReadyAt, now)) return;
    if (hold.sorting.length) {
      let next = 0;
      for (; next < hold.sorting.length; next += 1) {
        const lot = hold.sorting[next];
        let at = Math.max(lot.ready, opens);
        if (lot.ready >= closes || at > now) {
          // The opening moved after the case left its shelf. Acknowledge
          // its reservation on this pass, before the handler lifts it.
          if (this.site.stagedAt?.(lot.ids[0]) === undefined) break;
          at = now;
        }
        if (lot.ready < opens) this.counts.stored += lot.ids.length;
        for (const id of lot.ids) {
          const slot = hold.cart.length;
          hold.cart.push(id);
          hold.cartReadyAt = Math.max(hold.cartReadyAt, at);
          this.observer?.onMakeUpCart?.(id, v.id, hold.cartReadyAt, slot);
          // Group cases by their original admission times. A busy cart
          // can make several on-time cases physically join after closure.
          if (cartGoes(hold.cart.length, at, closes, this.terms)) {
            if (!this.cartOut(hold, at, now)) {
              hold.sorting.splice(0, next + 1);
              return;
            }
          }
        }
      }
      hold.sorting.splice(0, next);
    }
    if (now >= closes && hold.cart.length) this.cartOut(hold, closes, now);
    if (hold.late.length && Number.isFinite(v.offBlockAt)) {
      const ids = hold.late.splice(0);
      const later = this.site.sendOn(v, now);
      if (later) {
        // Tagged again for the later flight, in at the transfer input.
        this.counts.sentOn += ids.length;
        this.sort(this.hold(later), ids, now, 'transfer');
      } else {
        this.counts.leftBehind += ids.length;
        this.counts.pendingOutbound -= ids.length;
      }
    }
  }

  /** Recheck the actual cases. A request to pull a bag can change which
   * case is last, while a partial cart still waits for closing time. */
  private cartOut(hold: Hold, at: number, now: number): boolean {
    at = Math.max(at, hold.cartReadyAt);
    for (const id of hold.cart) at = Math.max(at, this.site.stagedAt?.(id) ?? at);
    if (at > now) return false;
    hold.cartReadyAt = at;
    const ids = hold.cart.splice(0);
    this.counts.carts += 1;
    this.counts.carted += ids.length;
    this.deliver(hold, ids, at, at + this.site.drive(hold.visit), 'cart');
    return true;
  }

  advance(now: number, warm = false): void {
    // Bags sent on are put in a later flight's sorter, held perhaps among those already gone through: each hold once.
    for (const [id, hold] of [...this.holds]) {
      const v = hold.visit;
      if (v.outboundCancelled && (hold.loaded || hold.pending || hold.late.length || hold.asked.length)) this.cancel(v, now);
      this.bagRoom(hold, now);
      if (!Number.isFinite(v.onBlockAt)) {
        if (hold.asked.length) this.serveAsked(hold, now);
        if (!hold.pending && !hold.jobs.length && !hold.asked.length && !hold.late.length) this.forgetHold(id, hold);
        continue;
      }
      // Each cart at the stand is a load into the hold once the inbound passengers are off; inbound carts first, all in one chronological list.
      if (hold.waiting.length && (v.deplaned >= v.rotation.paxIn || now - v.onBlockAt > 600)) {
        hold.waiting.sort((a, b) => a.ready - b.ready);
        let next = 0;
        while (next < hold.waiting.length && hold.waiting[next].ready <= now) {
          const { ready, ids } = hold.waiting[next++];
          const startsAt = Math.max(ready + 18, warm ? -Infinity : now + 18, v.onBlockAt + 100, hold.jobs.at(-1)?.endsAt ?? -Infinity);
          const endsAt = startsAt + LOAD + ids.length * PER_BAG;
          hold.jobs.push({ direction: 'load', startsAt, endsAt, bags: ids.length, caseIds: ids });
          this.observer?.onLoadBatch?.(v.id, ids, startsAt, endsAt);
        }
        if (next) hold.waiting.splice(0, next);
      }
      while (hold.jobs.length && hold.jobs[0].endsAt <= now) {
        const job = hold.jobs.shift()!;
        hold.previous = job;
        if (job.direction !== 'load' || job.digging) continue;
        hold.stowed.push([...job.caseIds]);
        hold.loaded += job.bags;
        hold.pending -= job.bags;
        this.counts.pendingOutbound -= job.bags;
        this.counts.loaded += job.bags;
        v.baggagePending = hold.pending;
      }
      if (hold.asked.length) this.serveAsked(hold, now);
      if (!hold.pending && !hold.jobs.length && !hold.asked.length && !hold.late.length && (hold.previous?.endsAt ?? -Infinity) < now - 2 && (!hold.loaded || Number.isFinite(v.offBlockAt))) this.forgetHold(id, hold);
    }
  }
}
