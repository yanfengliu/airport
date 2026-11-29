// Synthetic cart and hold service. Quantities are actual checked or arriving cases.
import type { Visit } from '../airside/flights.ts';

export interface RampBatch {
  direction: 'load' | 'unload';
  startsAt: number;
  endsAt: number;
  bags: number;
  caseIds: number[];
}
export interface OutboundBagCounts {
  checked: number;
  transferAccepted: number;
  pendingOutbound: number;
  loaded: number;
  returned: number;
  leftBehind: number;
  misrouted: number;
}
interface Lot { ready: number; ids: number[] }
interface Hold {
  visit: Visit;
  waiting: Lot[];
  jobs: RampBatch[];
  previous?: RampBatch;
  pending: number;
  loaded: number;
}
const CART = 16;

export class BaggageRamp {
  private readonly holds = new Map<number, Hold>();
  private readonly counts: OutboundBagCounts;
  private nextId = 0;
  constructor(counts: OutboundBagCounts) { this.counts = counts; }

  caseId(): number { return ++this.nextId; }

  private hold(visit: Visit): Hold {
    let hold = this.holds.get(visit.id);
    if (!hold) {
      hold = {visit, waiting: [], jobs: [], pending: 0, loaded: 0};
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
      batch = { direction: 'unload', startsAt, endsAt: startsAt + 64, bags: 0, caseIds:[] };
      hold.jobs.push(batch);
    }
    batch.bags++;
    batch.caseIds.push(id);
    visit.baggageUnloadUntil = batch.endsAt;
    return batch.endsAt;
  }

  manifest(visit: number): number {
    const hold = this.holds.get(visit);
    return hold ? hold.pending + hold.loaded : 0;
  }

  cancel(visit: Visit): void {
    const hold = this.holds.get(visit.id);
    if (!hold) return;
    this.counts.returned += hold.pending + hold.loaded;
    this.counts.loaded -= hold.loaded;
    this.counts.pendingOutbound -= hold.pending;
    hold.pending = hold.loaded = 0;
    hold.waiting.length = 0;
    hold.jobs = hold.jobs.filter(job => job.direction === 'unload');
    visit.baggagePending = 0;
  }

  current(visit: number, now: number): RampBatch | undefined {
    const hold = this.holds.get(visit), previous = hold?.previous;
    if (previous && previous.startsAt <= now && now < previous.endsAt) return previous;
    return hold?.jobs.find(job => job.startsAt <= now && now < job.endsAt);
  }

  advance(now: number, warm = false): void {
    for (const [id, hold] of this.holds) {
      const v = hold.visit;
      if (v.outboundCancelled && (hold.loaded || hold.pending)) this.cancel(v);
      if (!Number.isFinite(v.onBlockAt)) {
        if (!hold.pending && !hold.jobs.length) this.holds.delete(id);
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
            if (!job || job.direction !== 'load' || job.bags >= CART || job.startsAt < lot.ready || (!warm && job.startsAt <= now)) {
              const startsAt = Math.max(lot.ready + 18, warm ? -Infinity : now + 18, v.onBlockAt + 100, job?.endsAt ?? -Infinity);
              job = {direction:'load', startsAt, endsAt:startsAt + 12, bags:0, caseIds:[]};
              hold.jobs.push(job);
            }
            const count = Math.min(remaining, CART - job.bags);
            job.caseIds.push(...lot.ids.slice(lot.ids.length - remaining, lot.ids.length - remaining + count));
            job.bags += count;
            job.endsAt += count * 4;
            remaining -= count;
          }
        }
        if (next) hold.waiting.splice(0, next);
      }
      while (hold.jobs.length && hold.jobs[0].endsAt <= now) {
        const job = hold.jobs.shift()!;
        hold.previous = job;
        if (job.direction !== 'load') continue;
        hold.loaded += job.bags;
        hold.pending -= job.bags;
        this.counts.pendingOutbound -= job.bags;
        this.counts.loaded += job.bags;
        v.baggagePending = hold.pending;
      }
      if (!hold.pending && !hold.jobs.length && (hold.previous?.endsAt ?? -Infinity) < now - 2 && (!hold.loaded || Number.isFinite(v.offBlockAt))) this.holds.delete(id);
    }
  }
}
