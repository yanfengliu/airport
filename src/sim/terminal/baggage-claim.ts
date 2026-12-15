// Individual cases keep their identity from unloading to the owner's hand. A feed can put a
// case on the moving loop only when an empty physical slot passes the fixed inlet; each case lies
// in its slot as it fell (`caseLie`), and its owner takes it when its handle comes by. A case whose
// owner did not fly with it goes round with nobody coming for it, until it is handed over to whoever
// the hall's baggage service sends for it, who takes it off as an owner would: swept, not collected.
// An odd-size item lies along its belt over more than one place, going on only when all of them
// come by free; its owner may have bags on another belt, and takes theirs off one belt at a time.
import type { Carousel } from './fittings.ts';
import { CASE_PITCH, caseLie, claimBeltLength, handleAhead, placesOf } from '../../shared/claim-belt.ts';
import { oddKindOf } from '../../shared/odd-size.ts';
import { carriers } from '../behaviour/baggage/carrying.ts';

export interface BeltCase { id: number; party: number; fedAt: number; phase: number }
export interface PassengerCase {
  id: number; member: number; carousel: number; contactPhase: number;
  reachAt: number; contactAt: number; liftedAt: number;
  /** Which of its carrier's hands it is carried in, counting from 0: a golf or ski bag in hand 0 (`carriers`). */
  side: number;
}
interface CheckedCase {
  id: number; party: number; member: number; carousel: number;
  /** Which of its carrier's hands it goes in, counting from 0. */
  side: number;
  ready: number; lost: boolean; settled: boolean; slot: number; fedAt: number;
  /** How many of the belt's places it takes, from `slot` on: one, or more for an odd-size item. */
  places: number;
  hand?: PassengerCase;
  /** Handed over to someone sent to take it off the belt, its owner not coming for it. */
  swept?: boolean;
}
interface Belt {
  length: number; loop: number; tick: number; next: number; slots: (CheckedCase | undefined)[];
  waiting: CheckedCase[];
  retired: CheckedCase[];
  /** Cases on their way to the belt or on it whose owner is not coming for them, nobody yet sent for them. */
  unowned: CheckedCase[];
  /** How many cases have come onto it. */
  fed: number;
}
/** Bags come; put on a belt; taken off by their owners; never come, their owners told so; taken off by the baggage service. */
interface Counts { arrived: number; delivered: number; collected: number; lost: number; swept: number }
const EMPTY_HANDS: PassengerCase[] = [];
const SPEED = 0.5;
export const REACH_SECONDS = 0.55;
const LIFT_SECONDS = 0.70;

export interface ClaimBagStatus {
  id: number;
  party: number;
  carousel: number;
  ready: number;
  fedAt: number;
  lost: boolean;
  settled: boolean;
  swept: boolean;
  onBelt: boolean;
  lifting: boolean;
  carried: boolean;
}
export class BaggageClaim {
  onFed?: (id: number, fedAt: number) => void;
  private readonly belts: Belt[];
  private readonly flights = new WeakMap<{id:number},number>();
  private readonly parties = new Map<number, CheckedCase[]>();
  private readonly byId = new Map<number, CheckedCase>();
  private readonly reaching = new Set<CheckedCase>();
  private readonly counts: Counts;
  inside = 0;
  constructor(carousels: Carousel[], counts: Counts) {
    this.counts = counts;
    this.belts = carousels.map(c => {
      const length = claimBeltLength(c), loop = length / SPEED;
      const slots = Array<CheckedCase | undefined>(Math.max(1, Math.floor(length / CASE_PITCH)));
      return {length, loop, tick:loop / slots.length, next:-Infinity, slots, waiting:[], retired:[], unowned:[], fed:0};
    });
  }

  /** Keep one public belt per flight. Dispatch a new flight to the eligible belt
   * with the lowest case load relative to the physical space on its loop. */
  assignFlight(visit:{id:number}, eligible:readonly number[]):number {
    const existing=this.flights.get(visit);
    if (existing!==undefined) return existing;
    let selected=-1, least=Infinity;
    for (let offset=0;offset<eligible.length;offset++) {
      const index=eligible[(visit.id+offset)%eligible.length], belt=this.belts[index];
      const demand=belt.waiting.length + belt.slots.reduce((sum,item)=>sum+Number(Boolean(item)),0);
      const load=demand/belt.slots.length;
      if (load<least) { selected=index; least=load; }
    }
    if (selected>=0) this.flights.set(visit,selected);
    return selected;
  }

  register(id: number, party: number, size: number, carousel: number, ready: number, lost: boolean): void {
    let cases = this.parties.get(party);
    if (!cases) { cases = []; this.parties.set(party, cases); }
    if (cases.some(c => c.hand)) throw new Error(`case ${id} comes to party ${party} after one of theirs has been taken off`);
    const item: CheckedCase = {id, party, member:0, side:0, carousel, ready, lost:lost || !this.belts[carousel],
      settled:false, slot:-1, fedAt:Infinity, places:placesOf(id)};
    if (!item.lost && item.places > this.belts[carousel].slots.length) throw new Error(`case ${id} is longer than belt ${carousel}`);
    cases.push(item);
    this.byId.set(id, item);
    // Shared out again with each case the party brings, all before any comes round: a golf or ski bag
    // with a grown-up, in their hand 0, each one's hands kept to two things.
    carriers(size, Math.min(2, size), cases.map(c => oddKindOf(c.id) !== undefined)).forEach(({member, hand}, k) => { cases[k].member = member; cases[k].side = hand; });
    this.inside++;
    this.counts.arrived++;
    if (item.lost) return;
    this.queueForFeed(item);
  }

  /** A case whose owner did not fly with it, ready for belt `carousel` at `ready`: put on it like any other, nobody coming for it. */
  registerUnowned(id: number, carousel: number, ready: number): void {
    const belt = this.belts[carousel];
    if (!belt) throw new Error(`no belt ${carousel} for a case nobody is coming for`);
    const item: CheckedCase = {id, party:-1, member:0, side:0, carousel, ready, lost:false, settled:false, slot:-1, fedAt:Infinity, places:placesOf(id)};
    belt.unowned.push(item);
    this.byId.set(id, item);
    this.inside++;
    this.counts.arrived++;
    this.queueForFeed(item);
  }

  /** In line for its belt's feed, in the order cases are ready. */
  private queueForFeed(item: CheckedCase): void {
    const waiting = this.belts[item.carousel].waiting;
    let j = waiting.length;
    while (j && waiting[j-1].ready > item.ready) j--;
    waiting.splice(j, 0, item);
  }

  /** The cases going round a belt at `now` that nobody is coming for and nobody has been sent for, each with when it came onto the belt. */
  unowned(carousel: number, now: number): {id: number; fedAt: number}[] {
    return (this.belts[carousel]?.unowned ?? []).filter(c => c.fedAt <= now).map(c => ({id:c.id, fedAt:c.fedAt}));
  }

  /** Cases going round belt `carousel` that nobody is coming for, handed over to `party`, someone sent to take them off, theirs to take as an owner would. */
  handOver(carousel: number, ids: readonly number[], party: number): void {
    const belt = this.belts[carousel];
    if (this.parties.has(party)) throw new Error(`party ${party} has cases already`);
    const taken = ids.map(id => belt?.unowned.find(c => c.id === id));
    if (!belt || !taken.length || taken.some(c => !c || !Number.isFinite(c.fedAt))) throw new Error('only cases going round with nobody coming for them are handed over');
    const list: CheckedCase[] = [];
    for (const item of taken as CheckedCase[]) {
      belt.unowned.splice(belt.unowned.indexOf(item), 1);
      item.party = party;
      item.swept = true;
      list.push(item);
    }
    this.parties.set(party, list);
  }

  advance(now: number, atEdge: (party: number, carousel: number, phase: number) => boolean): void {
    for (const item of this.reaching) {
      const hand = item.hand!;
      if (now < hand.contactAt) continue;
      this.reaching.delete(item);
      if (!atEdge(item.party, item.carousel, hand.contactPhase)) { item.hand = undefined; continue; }
      item.settled = true;
      const belt = this.belts[item.carousel];
      for (let k = 0; k < item.places; k++) belt.slots[(item.slot + k) % belt.slots.length] = undefined;
      belt.retired.push(item);
      if (item.swept) this.counts.swept++;
      else this.counts.collected++;
      this.inside--;
    }
    for (const belt of this.belts) {
      while (belt.retired.length && belt.retired[0].hand!.contactAt < now - 2) belt.retired.shift();
      while (belt.waiting.length && belt.waiting[0].ready <= now) {
        belt.next = Math.max(belt.next, Math.ceil(belt.waiting[0].ready / belt.tick));
        if (belt.next * belt.tick > now) break;
        const n = belt.slots.length, feed = belt.next++, slot = ((feed % n) + n) % n, item = belt.waiting[0];
        // The places that come by the feed now and next, as many as it takes, all free; the feed passes
        // by any place something lies over, the rest of an odd-size item just put on among them.
        let free = true;
        for (let k = 0; k < item.places; k++) if (belt.slots[(slot + k) % n]) free = false;
        if (!free) continue;
        belt.waiting.shift();
        item.slot = slot;
        item.fedAt = feed * belt.tick;
        this.onFed?.(item.id, item.fedAt);
        for (let k = 0; k < item.places; k++) belt.slots[(slot + k) % n] = item;
        belt.fed++;
        this.counts.delivered++;
      }
    }
  }

  cases(carousel: number, now: number): BeltCase[] {
    const belt = this.belts[carousel];
    if (!belt) return [];
    const out: BeltCase[] = [];
    for (const c of new Set([...belt.slots, ...belt.retired])) {
      if (!c || now < c.fedAt || (c.hand && now >= c.hand.contactAt)) continue;
      const age = (now - c.fedAt) / belt.loop;
      out.push({id:c.id, party:c.party, fedAt:c.fedAt, phase:age - Math.floor(age)});
    }
    return out;
  }

  /** For the claim hall displays. An arriving flight is listed from the first case in
   * the feed queue until its last case leaves the loop. A lost case never enters either.
   * Several flights may share a belt, and an oversize bag can span several slots. */
  flightLoads(carousel: number, visitOf: (id: number) => number | undefined): Map<number, boolean> {
    const loads = new Map<number, boolean>();
    const belt = this.belts[carousel];
    if (!belt) return loads;
    for (const item of belt.waiting) {
      const visit = visitOf(item.id);
      if (visit !== undefined) loads.set(visit, false);
    }
    for (let i = 0; i < belt.slots.length; i++) {
      const item = belt.slots[i];
      if (!item || item.slot !== i) continue;
      const visit = visitOf(item.id);
      if (visit !== undefined) loads.set(visit, true);
    }
    return loads;
  }

  passengerCases(party: number, now: number): PassengerCase[] {
    const list = this.parties.get(party);
    if (!list) return EMPTY_HANDS;
    let out: PassengerCase[] | undefined;
    for (const c of list) if (c.hand && now >= c.hand.reachAt) (out ??= []).push(c.hand);
    return out ?? EMPTY_HANDS;
  }

  /** How many cases have come onto belt `carousel` so far. */
  fedOn(carousel: number): number {
    return this.belts[carousel]?.fed ?? 0;
  }

  /** Whether a party has cases still to come onto belt `carousel` and none of them on it yet, nor one in hand. */
  waitingForFeed(party: number, now: number, carousel: number): boolean {
    const cases = this.parties.get(party)?.filter(c => c.carousel === carousel);
    if (cases?.some(c=>c.hand && now < c.hand.liftedAt)) return false;
    return Boolean(cases?.some(c => !c.settled && !c.lost) && !cases.some(c => !c.settled && Number.isFinite(c.fedAt)));
  }

  /** How many of a party's cases never came. */
  lostOf(party: number): number {
    return this.parties.get(party)?.filter(c => c.lost).length ?? 0;
  }

  /** Whether all a party has left to come on belt `carousel` is cases that never came. */
  onlyMissing(party:number, carousel:number): boolean {
    return this.parties.get(party)?.every(c=>c.carousel !== carousel || c.lost || c.settled) ?? false;
  }

  /** The belt a party has a case still to take off, other than belt `from`; -1 for none. */
  nextCarousel(party: number, from: number): number {
    return this.parties.get(party)?.find(c => !c.settled && c.carousel !== from)?.carousel ?? -1;
  }

  /**
   * Only called with the party standing at the designated edge of belt `carousel`. One case per
   * reach. Whether all its cases on this belt are off it (`here`), and all of them anywhere (`done`);
   * one that never came is given up here once the belt has had long enough to bring it.
   */
  pickup(party: number, carousel: number, phase: number, now: number): {done: boolean; here: boolean; wait: number; collected: number} {
    const list = this.parties.get(party) ?? [];
    let next = now + 2;
    for (const c of list) {
      if (!c.lost || c.settled || c.carousel !== carousel) continue;
      if (now < c.ready + 900) continue;
      c.settled = true;
      this.inside--;
      this.counts.lost++;
    }
    const reaching = list.find(c => c.hand && (!c.settled || now < c.hand.liftedAt));
    if (reaching?.hand) {
      const hand = reaching.hand;
      next = reaching.settled ? hand.liftedAt : hand.contactAt;
    } else {
      // The earliest owned case whose handle passes this reachable edge is the next one lifted.
      const belt = this.belts[carousel];
      let selected: CheckedCase | undefined, contact = Infinity;
      for (const c of list) {
        if (c.settled || !Number.isFinite(c.fedAt) || c.carousel !== carousel) continue;
        const first = c.fedAt + (phase - handleAhead(caseLie(c.id)) / belt.length) * belt.loop;
        const at = first + Math.max(0, Math.ceil((now + REACH_SECONDS - first) / belt.loop)) * belt.loop;
        if (at < contact) { contact = at; selected = c; }
      }
      if (selected) {
        selected.hand = {id:selected.id, member:selected.member, side:selected.side, carousel, contactPhase:phase,
          reachAt:contact - REACH_SECONDS, contactAt:contact, liftedAt:contact + LIFT_SECONDS};
        this.reaching.add(selected);
        next = contact;
      }
    }
    const off = (c: CheckedCase) => c.settled && (!c.hand || now >= c.hand.liftedAt);
    return {done:list.every(off), here:list.every(c => c.carousel !== carousel || off(c)), wait:Math.max(0, next - now),
      collected:list.filter(c=>c.settled && !c.lost).length};
  }

  /** Read-only status of a single arriving/reclaim case by id, or null if not registered here. */
  inspectCase(id: number, now: number): ClaimBagStatus | null {
    const c = this.byId.get(id);
    if (!c) return null;
    const onBelt = !c.lost && now >= c.fedAt && (!c.hand || now < c.hand.contactAt);
    const lifting = Boolean(c.hand && now >= c.hand.reachAt && now < c.hand.liftedAt);
    const carried = Boolean(c.hand && now >= c.hand.liftedAt);
    return {
      id: c.id,
      party: c.party,
      carousel: c.carousel,
      ready: c.ready,
      fedAt: c.fedAt,
      lost: c.lost,
      settled: c.settled,
      swept: Boolean(c.swept),
      onBelt,
      lifting,
      carried,
    };
  }

  /** Read-only statuses of every arriving/reclaim case belonging to `party`. */
  partyCases(party: number, now: number): ClaimBagStatus[] {
    const list = this.parties.get(party);
    if (!list) return [];
    return list.map((c) => this.inspectCase(c.id, now)!);
  }

  forget(party: number): void {
    const list = this.parties.get(party);
    if (list?.every(c=>c.settled)) {
      for (const c of list) this.byId.delete(c.id);
      this.parties.delete(party);
    }
  }
}
