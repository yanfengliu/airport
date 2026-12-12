// An airport-bound party keeps its check-in details from the platform until it reaches the
// terminal walkway. In the other direction the terminal has already counted the party as gone.
import type { Rng } from '../rng.ts';
import { carIndex, type Stop, type Train, type Transit, type TransitRoute } from '../transit/trains.ts';

export interface Rider {
  visit: number;
  size: number;
  bags: number;
  /** The check-in hall it is making for, by place id; -1 for none. */
  checkin: number;
}

export interface RailParty {
  /** The first passenger's number. Companions have the next numbers. */
  first: number;
  size: number;
  destination: string;
  incoming: Rider | null;
  /** Positions counted across the physical cars, kept until the party gets off. */
  seats: number[];
  /** Position in the platform queue at the start of boarding. */
  queue: number;
  boardedAt: number;
}

interface Manifest {
  route: TransitRoute;
  aboard: RailParty[];
  leaving: RailParty[];
  destinations: string[];
}

export class AirTrainPassengers {
  /** A platform is a particular call. Two lines may serve it from opposite sides of the station. */
  readonly waiting = new Map<Stop, RailParty[]>();
  readonly manifests = new Map<Train, Manifest>();
  private readonly origins = new Map<string, Stop[]>();
  private readonly rng: Rng;
  private next = 1;
  /** Departing passengers on a platform or train, counted once in the terminal audit. */
  coming = 0;

  constructor(transit: Transit, terminal: (name: string) => boolean, rng: Rng) {
    this.rng = rng;
    for (const route of transit.routes) {
      if (route.kind !== 'airtrain') continue;
      // The Blue Line calls twice on the spur. Get off going out and board on the way back.
      const external = new Map<string, Stop>();
      for (const stop of route.stops) if (!terminal(stop.name)) external.set(stop.name, stop);
      for (const stop of external.values()) this.waiting.set(stop, []);
      for (const stop of route.stops) {
        if (!terminal(stop.name)) continue;
        const origins = this.origins.get(stop.name) ?? [];
        origins.push(...external.values());
        this.origins.set(stop.name, origins);
      }
      for (const train of transit.trains) {
        if (transit.routes[train.route] === route) this.manifests.set(train, { route, aboard: [], leaving: [], destinations: [...external.keys()] });
      }
    }
  }

  private party(size: number, destination: string, incoming: Rider | null): RailParty {
    const first = this.next;
    this.next += size;
    return { first, size, destination, incoming, seats: [], queue: -1, boardedAt: -1 };
  }

  /** Pick a platform with a direct service to the check-in hall. */
  wait(destination: string, rider: Rider): boolean {
    const options = this.origins.get(destination);
    if (!options?.length) return false;
    this.waiting.get(this.rng.pick(options))!.push(this.party(rider.size, destination, rider));
    this.coming += rider.size;
    return true;
  }

  /** Terminal parties have already walked to the station and waited for this train's signal. */
  fromTerminal(train: Train, size: number, now: number): void {
    const manifest = this.manifests.get(train)!;
    this.board(train, manifest, this.party(size, this.rng.pick(manifest.destinations), null), now);
  }

  private board(train: Train, manifest: Manifest, party: RailParty, now: number): void {
    const { route } = manifest;
    const taken = new Set(manifest.aboard.flatMap((p) => p.seats));
    party.queue = train.boarded;
    for (let i = 0; i < party.size; i += 1) {
      // Board from the door opposite the passenger's place in the queue.
      let seat = carIndex(train, route, (party.queue + i) % route.cars);
      while (taken.has(seat)) seat += route.cars;
      party.seats.push(seat);
      taken.add(seat);
    }
    party.boardedAt = now;
    manifest.aboard.push(party);
    train.load += party.size;
    train.boarded += party.size;
  }

  open(train: Train, stop: Stop): Rider[] {
    const m = this.manifests.get(train)!;
    m.leaving = m.aboard.filter((party) => party.destination === stop.name);
    m.aboard = m.aboard.filter((party) => party.destination !== stop.name);
    const arrivals: Rider[] = [];
    for (const party of m.leaving) {
      train.load -= party.size;
      train.alighted += party.size;
      if (party.incoming) {
        this.coming -= party.size;
        arrivals.push(party.incoming);
      }
    }
    const queue = this.waiting.get(stop);
    if (queue) {
      for (const party of queue) this.board(train, m, party, train.doorsUntil - stop.dwell);
      queue.length = 0;
    }
    return arrivals;
  }
}
