// Synthetic cart and hold service. Quantities are actual checked or arriving cases. A hold keeps its
// loads in the order they went in, so a bag whose owner is not aboard a flight abroad can be found
// and taken off before it leaves (src/sim/behaviour/baggage/match.ts).
import type { Visit } from '../airside/flights.ts';
import { dig } from '../behaviour/baggage/match.ts';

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
  pendingOutbound: number;
  loaded: number;
  returned: number;
  leftBehind: number;
  misrouted: number;
  /** Taken off a flight abroad, or pulled from its cart before going on, their owner not aboard. */
  offloaded: number;
}
/** Bags asked off a flight, their owner not aboard: those bound for its hold or in it when asked; those taken off, and when they were off the aircraft, once they are (NaN until then). */
export interface Offload {
  readonly ids: readonly number[];
  found: number[];
  offAt: number;
}
interface Asked extends Offload {
  /** When the call came, and seconds from it until a crew is at the hold to dig. */
  at: number;
  respond: number;
}
interface Lot { ready: number; ids: number[] }
interface Hold {
  visit: Visit;
  waiting: Lot[];
  jobs: RampBatch[];
  previous?: RampBatch;
  pending: number;
  loaded: number;
  /** The loads in the hold, the first loaded first, each the ids that went in together. */
  stowed: number[][];
  /** Bags asked off, the first asked first; and when the last dig planned is done. */
  asked: Asked[];
  dugUntil: number;
}
const CART = 16;
/** Seconds to take a cart's bags, or a container, off a hold; and to put one in, and each bag more. */
const UNLOAD = 64;
const LOAD = 12;
const PER_BAG = 4;

export class BaggageRamp {
  private readonly holds = new Map<number, Hold>();
  private readonly counts: OutboundBagCounts;
  private nextId = 0;
  constructor(counts: OutboundBagCounts) { this.counts = counts; }

  caseId(): number { return ++this.nextId; }

  private hold(visit: Visit): Hold {
    let hold = this.holds.get(visit.id);
    if (!hold) {
      hold = {visit, waiting: [], jobs: [], pending: 0, loaded: 0, stowed: [], asked: [], dugUntil: -Infinity};
      this.holds.set(visit.id, hold);
    }
    return hold;
  }

  accept(visit: Visit | undefined, bags: number | number[], ready: number, misrouted: boolean): number[] {
    const ids = typeof bags==='number' ? Array.from({length:bags}, () => this.caseId()) : bags;
    this.counts.checked += ids.length;
    this.dispatch(visit, ids, ready, misrouted);
    return ids;
  }

  /** Already tagged on their inbound flight. They bypass the public bag drop and claim belt. */
  transfer(arrival: Visit, onward: Visit, now: number, bags: number, cartSeconds: number, misrouted: boolean): number[] {
    const ids = Array.from({length:bags}, () => this.caseId());
    let ready = now;
    for (const id of ids) ready = Math.max(ready, this.unload(arrival, now, id) + cartSeconds);
    this.counts.transferAccepted += bags;
    this.dispatch(onward, ids, ready, misrouted);
    return ids;
  }

  private dispatch(visit: Visit | undefined, ids: number[], ready: number, misrouted: boolean): void {
    const bags = ids.length;
    if (!bags) return;
    if (visit?.outboundCancelled) this.counts.returned += bags;
    else if (!visit || Number.isFinite(visit.offBlockAt) || ready > visit.etd - 900) this.counts.leftBehind += bags;
    else if (misrouted) this.counts.misrouted += bags;
    else {
      const hold = this.hold(visit);
      hold.waiting.push({ready, ids});
      hold.pending += bags;
      visit.baggagePending = hold.pending;
      this.counts.pendingOutbound += bags;
    }
  }

  /** A partly filled inbound cart can receive more cases until work on it starts. */
  unload(visit: Visit, now: number, id: number): number {
    const hold = this.hold(visit);
    let batch = hold.jobs.at(-1);
    if (!batch || batch.direction !== 'unload' || batch.bags === CART || batch.startsAt <= now) {
      const startsAt = Math.max(now + 12, visit.onBlockAt + 90, batch?.endsAt ?? -Infinity);
      batch = { direction: 'unload', startsAt, endsAt: startsAt + UNLOAD, bags: 0, caseIds:[] };
      hold.jobs.push(batch);
    }
    batch.bags++;
    batch.caseIds.push(id);
    visit.baggageUnloadUntil = batch.endsAt;
    return batch.endsAt;
  }

  /** The bags in a flight's hold, by id, the first loaded first; none once it has gone. */
  inHold(visit: number): number[] {
    return this.holds.get(visit)?.stowed.flat() ?? [];
  }

  manifest(visit: number): number {
    const hold = this.holds.get(visit);
    return hold ? hold.pending + hold.loaded : 0;
  }

  /**
   * The bags `ids` asked off flight `visit` at `now`, their owner not aboard: of them, those bound
   * for its hold or in it are pulled from their carts, or dug out of the hold by a crew there
   * `respond` seconds after the call, with the bags of any other call come by then
   * (src/sim/behaviour/baggage/match.ts); and the aircraft is held (`baggageOffloadUntil`) until the
   * hold is closed again. Nothing when none of them is bound for the hold or in it, left behind or
   * sent astray as they may be.
   */
  offload(visit: Visit, ids: readonly number[], now: number, respond: number): Offload | undefined {
    const hold = this.holds.get(visit.id);
    if (!hold || visit.outboundCancelled) return undefined;
    const asked = new Set(ids);
    const bound = [...hold.waiting.map((lot) => lot.ids), ...hold.jobs.filter((job) => job.direction === 'load' && !job.digging).map((job) => job.caseIds), ...hold.stowed]
      .flatMap((load) => load.filter((id) => asked.has(id)));
    if (!bound.length) return undefined;
    const offload: Asked = {ids: bound, found: [], offAt: NaN, at: now, respond};
    hold.asked.push(offload);
    this.serveAsked(hold, now);
    return offload;
  }

  /**
   * Bags asked off: each not yet in the hold pulled at once from its cart, or from a load not yet
   * begun; and those in it, or going in, dug out once a crew is at the hold, `respond` after the
   * first call still open, and all that is to go in has gone in: one dig for every bag asked off by
   * then, after any dig before it. Those of a call none of whose bags is left in the hold, or going
   * in, are off. The aircraft waits until every dig is done.
   */
  private serveAsked(hold: Hold, now: number): void {
    const v = hold.visit;
    const going = (job: RampBatch) => job.direction === 'load' && !job.digging;
    const wanted = new Set(hold.asked.flatMap((asked) => asked.ids));
    const pulled = new Set<number>();
    for (const lot of hold.waiting) {
      for (const id of lot.ids) if (wanted.has(id)) pulled.add(id);
      lot.ids = lot.ids.filter((id) => !wanted.has(id));
    }
    hold.waiting = hold.waiting.filter((lot) => lot.ids.length);
    for (const job of hold.jobs) {
      if (!going(job) || job.startsAt <= now) continue;
      const out = job.caseIds.filter((id) => wanted.has(id));
      if (!out.length) continue;
      for (const id of out) pulled.add(id);
      job.caseIds = job.caseIds.filter((id) => !wanted.has(id));
      job.bags -= out.length;
      job.endsAt -= out.length * PER_BAG;
    }
    hold.jobs = hold.jobs.filter((job) => !going(job) || job.bags > 0);
    if (pulled.size) {
      hold.pending -= pulled.size;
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
        hold.jobs.push({direction: 'unload', digging: true, startsAt: t, endsAt: t + UNLOAD, bags: load.length, caseIds: load});
        t += UNLOAD;
      }
      const offAt = t;
      for (const load of plan.back) {
        const endsAt = t + LOAD + load.length * PER_BAG;
        hold.jobs.push({direction: 'load', digging: true, startsAt: t, endsAt, bags: load.length, caseIds: [...load]});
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
    this.counts.returned += hold.pending + hold.loaded;
    this.counts.loaded -= hold.loaded;
    this.counts.pendingOutbound -= hold.pending;
    hold.pending = hold.loaded = 0;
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

  advance(now: number, warm = false): void {
    for (const [id, hold] of this.holds) {
      const v = hold.visit;
      if (v.outboundCancelled && (hold.loaded || hold.pending || hold.asked.length)) this.cancel(v, now);
      if (!Number.isFinite(v.onBlockAt)) {
        if (hold.asked.length) this.serveAsked(hold, now);
        if (!hold.pending && !hold.jobs.length && !hold.asked.length) this.holds.delete(id);
        continue;
      }
      // Only bags that completed the sort and cart journey are ready at the hold.
      // Inbound carts get first access, and all batches use the same chronological job list.
      if (hold.waiting.length && (v.deplaned >= v.rotation.paxIn || now - v.onBlockAt > 600)) {
        hold.waiting.sort((a,b) => a.ready - b.ready);
        let next = 0;
        while (next < hold.waiting.length && hold.waiting[next].ready <= now) {
          const lot = hold.waiting[next++];
          let remaining = lot.ids.length;
          while (remaining > 0) {
            let job = hold.jobs.at(-1);
            if (!job || job.direction !== 'load' || job.digging || job.bags >= CART || job.startsAt < lot.ready || (!warm && job.startsAt <= now)) {
              const startsAt = Math.max(lot.ready + 18, warm ? -Infinity : now + 18, v.onBlockAt + 100, job?.endsAt ?? -Infinity);
              job = {direction:'load', startsAt, endsAt:startsAt + LOAD, bags:0, caseIds:[]};
              hold.jobs.push(job);
            }
            const count = Math.min(remaining, CART - job.bags);
            job.caseIds.push(...lot.ids.slice(lot.ids.length - remaining, lot.ids.length - remaining + count));
            job.bags += count;
            job.endsAt += count * PER_BAG;
            remaining -= count;
          }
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
      if (!hold.pending && !hold.jobs.length && !hold.asked.length && (hold.previous?.endsAt ?? -Infinity) < now - 2 && (!hold.loaded || Number.isFinite(v.offBlockAt))) this.holds.delete(id);
    }
  }
}
