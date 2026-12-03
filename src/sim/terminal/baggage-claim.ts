// Individual cases keep their identity from unloading to the owner's hand. A feed can put a
// case on the moving loop only when an empty physical slot passes the fixed inlet; each case lies
// in its slot as it fell (`caseLie`), and its owner takes it when its handle comes by.
import type { Carousel } from './fittings.ts';
import { caseLie, claimBeltLength, handleAhead } from '../../shared/claim-belt.ts';

export interface BeltCase { id: number; party: number; fedAt: number; phase: number }
export interface PassengerCase {
  id: number; member: number; carousel: number; contactPhase: number;
  reachAt: number; contactAt: number; liftedAt: number;
}
interface CheckedCase {
  id: number; party: number; member: number; carousel: number;
  ready: number; lost: boolean; settled: boolean; slot: number; fedAt: number;
  hand?: PassengerCase;
}
interface Belt {
  length: number; loop: number; tick: number; next: number; slots: (CheckedCase | undefined)[];
  waiting: CheckedCase[];
  retired: CheckedCase[];
}
interface Counts { arrived: number; delivered: number; collected: number; lost: number }
const EMPTY_HANDS: PassengerCase[] = [];
const SPEED = 0.5;
export const REACH_SECONDS = 0.55;
const LIFT_SECONDS = 0.70;

export class BaggageClaim {
  private readonly belts: Belt[];
  private readonly flights = new WeakMap<{id:number},number>();
  private readonly parties = new Map<number, CheckedCase[]>();
  private readonly reaching = new Set<CheckedCase>();
  private readonly counts: Counts;
  inside = 0;
  constructor(carousels: Carousel[], counts: Counts) {
    this.counts = counts;
    this.belts = carousels.map(c => {
      const length = claimBeltLength(c), loop = length / SPEED;
      const slots = Array<CheckedCase | undefined>(Math.max(1, Math.floor(length / 1.25)));
      return {length, loop, tick:loop / slots.length, next:-Infinity, slots, waiting:[], retired:[]};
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
    const ordinal = cases.length, adults = Math.min(2, size);
    const member = ordinal < adults * 2 ? ordinal % adults : Math.min(size - 1, 2);
    const item: CheckedCase = {id, party, member, carousel, ready, lost:lost || !this.belts[carousel],
      settled:false, slot:-1, fedAt:Infinity};
    cases.push(item);
    this.inside++;
    this.counts.arrived++;
    if (item.lost) return;
    const waiting = this.belts[carousel].waiting;
    let j = waiting.length;
    while (j && waiting[j-1].ready > ready) j--;
    waiting.splice(j, 0, item);
  }

  advance(now: number, atEdge: (party: number, carousel: number, phase: number) => boolean): void {
    for (const item of this.reaching) {
      const hand = item.hand!;
      if (now < hand.contactAt) continue;
      this.reaching.delete(item);
      if (!atEdge(item.party, item.carousel, hand.contactPhase)) { item.hand = undefined; continue; }
      item.settled = true;
      const belt = this.belts[item.carousel];
      belt.slots[item.slot] = undefined;
      belt.retired.push(item);
      this.counts.collected++;
      this.inside--;
    }
    for (const belt of this.belts) {
      while (belt.retired.length && belt.retired[0].hand!.contactAt < now - 2) belt.retired.shift();
      while (belt.waiting.length && belt.waiting[0].ready <= now) {
        belt.next = Math.max(belt.next, Math.ceil(belt.waiting[0].ready / belt.tick));
        if (belt.next * belt.tick > now) break;
        const feed = belt.next++, slot = ((feed % belt.slots.length) + belt.slots.length) % belt.slots.length;
        if (belt.slots[slot]) continue;
        const item = belt.waiting.shift()!;
        item.slot = slot;
        item.fedAt = feed * belt.tick;
        belt.slots[slot] = item;
        this.counts.delivered++;
      }
    }
  }

  cases(carousel: number, now: number): BeltCase[] {
    const belt = this.belts[carousel];
    if (!belt) return [];
    const out: BeltCase[] = [];
    for (const c of [...belt.slots, ...belt.retired]) {
      if (!c || now < c.fedAt || (c.hand && now >= c.hand.contactAt)) continue;
      const age = (now - c.fedAt) / belt.loop;
      out.push({id:c.id, party:c.party, fedAt:c.fedAt, phase:age - Math.floor(age)});
    }
    return out;
  }

  passengerCases(party: number, now: number): PassengerCase[] {
    const list = this.parties.get(party);
    if (!list) return EMPTY_HANDS;
    let out: PassengerCase[] | undefined;
    for (const c of list) if (c.hand && now >= c.hand.reachAt) (out ??= []).push(c.hand);
    return out ?? EMPTY_HANDS;
  }

  waitingForFeed(party: number, now: number): boolean {
    const cases = this.parties.get(party);
    if (cases?.some(c=>c.hand && now < c.hand.liftedAt)) return false;
    return Boolean(cases?.some(c => !c.settled && !c.lost) && !cases.some(c => !c.settled && Number.isFinite(c.fedAt)));
  }

  onlyMissing(party:number): boolean {
    return this.parties.get(party)?.every(c=>c.lost || c.settled) ?? false;
  }

  /** Only called with the party standing at the designated edge. One case per reach. */
  pickup(party: number, carousel: number, phase: number, now: number): {done: boolean; wait: number; collected: number} {
    const list = this.parties.get(party) ?? [];
    let next = now + 2;
    for (const c of list) {
      if (!c.lost || c.settled) continue;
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
        selected.hand = {id:selected.id, member:selected.member, carousel, contactPhase:phase,
          reachAt:contact - REACH_SECONDS, contactAt:contact, liftedAt:contact + LIFT_SECONDS};
        this.reaching.add(selected);
        next = contact;
      }
    }
    const done = list.every(c => c.settled && (!c.hand || now >= c.hand.liftedAt));
    return {done, wait:Math.max(0, next - now), collected:list.filter(c=>c.settled && !c.lost).length};
  }

  forget(party: number): void {
    if (this.parties.get(party)?.every(c=>c.settled)) this.parties.delete(party);
  }
}
