// Where vehicles come onto the roads: at a way onto the map, the tail of a queue on the road beyond
// it, or at a car park's way out, inside it. Whatever brings them, through traffic or the airport's
// errands, they wait there together, one queue a start and the first come first, as drivers on the
// road beyond the map queue together whether they are bound through or for the airport.

import { CONFIG } from '../config.ts';
import type { RoadTraffic, Vehicle } from './traffic.ts';

/** The most that wait at one start: one more is not let wait. */
const QUEUE_BEYOND = CONFIG.roadDemand.queueBeyond;

/** One waiting to come on where it starts: since when, and whom to tell, with how long it waited, once it is on. */
export interface Waiting {
  readonly vehicle: Vehicle;
  readonly since: number;
  readonly on: (vehicle: Vehicle, waited: number) => void;
}

export class Starts {
  /** Those waiting, by the link they start on, the first come first. */
  private readonly queues = new Map<number, Waiting[]>();

  /**
   * Have `vehicle`, made to start at the start of its link (`RoadTraffic.make`), wait there from
   * `now` behind any waiting already, `on` to be told once it is on: false, and not let wait, where
   * as many wait there already as the road ahead could ever be short of (`QUEUE_BEYOND`). Each
   * of two sources keeping as many as that, one start held twice as many, and through traffic,
   * let on before the errands each step, took every opening ahead of errands waiting longer
   * (review 4's F44).
   */
  join(vehicle: Vehicle, now: number, on: (vehicle: Vehicle, waited: number) => void): boolean {
    let queue = this.queues.get(vehicle.link);
    if (queue && queue.length >= QUEUE_BEYOND) return false;
    if (!queue) this.queues.set(vehicle.link, (queue = []));
    queue.push({ vehicle, since: now, on });
    return true;
  }

  /** Let on those waiting, the first come first at each start, while there is room for them (`RoadTraffic.enter`). */
  letOn(traffic: RoadTraffic, now: number): void {
    for (const [link, queue] of this.queues) {
      while (queue.length && traffic.enter(queue[0].vehicle)) {
        const { vehicle, since, on } = queue.shift()!;
        on(vehicle, now - since);
      }
      if (!queue.length) this.queues.delete(link);
    }
  }

  /** Each one waiting, start by start, the first come first at each. */
  *waiting(): IterableIterator<Waiting> {
    for (const queue of this.queues.values()) yield* queue;
  }

  /** How many wait at the start of `link`. */
  at(link: number): number {
    return this.queues.get(link)?.length ?? 0;
  }
}
