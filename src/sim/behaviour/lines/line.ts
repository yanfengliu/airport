// A line of people served at a row of counters: check-in desks, security lanes, passport booths, a
// gate's reader, a shop's tills. Whoever has waited longest is called to the first free counter
// that is open and attended. Their service is timed from the call, walking up included, and ends no sooner than
// a share of it after they reach the counter, however long they took to come. A counter that closes
// finishes whoever it serves and calls nobody new. Someone may give up, or be called away, from
// the line or from a counter.
//
// Who is in the line and at which counter is kept here; where each of them stands, and how they
// walk up, are the simulation's own: the airport's lines snake between ropes, and a simulation
// that keeps a place in the line for each person forgets it in `forget`
// (src/sim/terminal/queue.ts).

/** One counter of a line: whether it is open and someone is at it, and whom it serves until when. */
export interface Counter {
  open: boolean;
  /** Whether someone is at the counter to serve: one with nobody at it calls nobody. A simulation that keeps no staff leaves it so. */
  attended: boolean;
  /** Person being served, or -1, and when their turn ends. */
  serving: number;
  until: number;
  /** Whether the person being served has reached the counter, and how long their service was to take, seconds. */
  arrived: boolean;
  /** The first instant actually at the counter on this turn, for timed gestures. */
  arrivedAt: number;
  takes: number;
  /** People served since the counter was made, for throughput figures. */
  served: number;
}

/** A counter, closed and idle. */
export const counter = (): Counter => ({ open: false, attended: true, serving: -1, until: 0, arrived: false, arrivedAt: Infinity, takes: 0, served: 0 });

/** How a line keeps its account. */
export interface LineTerms {
  /** How many of the last people called the recent wait is the mean of. */
  readonly recent: number;
  /**
   * The share of a service, timed from the call, that the person called is at the counter at the
   * least: the service ends no sooner than this share of it after they reach it.
   */
  readonly atDesk: number;
}

export class ServiceLine<C extends Counter = Counter> {
  readonly servers: C[];
  readonly terms: LineTerms;
  /** People in line, head first. */
  readonly line: number[] = [];
  /** Seconds waited by the last people called to a counter, for the measured wait. */
  private readonly recentWaits: number[] = [];
  private readonly joinedAt = new Map<number, number>();
  totalServed = 0;
  /** Seconds of waiting summed over everyone served. */
  totalWait = 0;
  longestWait = 0;
  /** The order the counters open in, the first to open first (`openInOrder`): the first so many of it are open (`setOpen`). */
  private order: readonly number[];
  /** Where each counter comes in that order. */
  private readonly rank: number[];

  constructor(servers: C[], terms: LineTerms) {
    this.servers = servers;
    this.terms = terms;
    this.order = servers.map((_, i) => i);
    this.rank = servers.map((_, i) => i);
  }

  /** The order the counters open in, the first to open first; so the last open of it is the first to close as fewer are open. */
  get openingOrder(): readonly number[] {
    return this.order;
  }

  get openServers(): number {
    return this.servers.reduce((n, s) => n + (s.open ? 1 : 0), 0);
  }

  /**
   * Have the counters open in `order`, the first of it first, not in the order they stand in: each
   * of them once. A checkpoint's lanes open spread along their row (`spreadOrder`).
   */
  openInOrder(order: readonly number[]): void {
    const n = this.servers.length;
    if (order.length !== n || new Set(order).size !== n || order.some((i) => !Number.isInteger(i) || i < 0 || i >= n)) throw new Error(`ServiceLine.openInOrder: [${order.join(', ')}] is not an order of its ${n} counters`);
    this.order = [...order];
    order.forEach((server, k) => {
      this.rank[server] = k;
    });
  }

  /** Open the first `count` counters in the order they open in, and close the rest; a closing counter finishes its customer. */
  setOpen(count: number): void {
    this.servers.forEach((s, i) => {
      s.open = this.rank[i] < count;
    });
  }

  /** People in line plus those being served. */
  get size(): number {
    return this.line.length + this.servers.reduce((n, s) => n + (s.serving >= 0 ? 1 : 0), 0);
  }

  /** Someone joins at the back. Nobody joins a line they are in or being served at: they leave it first. */
  join(person: number, now: number): void {
    if (this.joinedAt.has(person) || this.servers.some((s) => s.serving === person)) throw new Error(`ServiceLine.join: ${person} is in this line already`);
    this.line.push(person);
    this.joinedAt.set(person, now);
  }

  /** Everyone still in line, with how long each has waited so far. */
  waiting(now: number): { person: number; waited: number }[] {
    return this.line.map((person) => ({ person, waited: now - (this.joinedAt.get(person) ?? now) }));
  }

  /**
   * Take someone out of the line, or away from the counter serving them, who has given up or been
   * called away: a counter still holding them would finish with whoever is given their place next.
   */
  leave(person: number): void {
    const at = this.line.indexOf(person);
    if (at >= 0) this.line.splice(at, 1);
    this.joinedAt.delete(person);
    this.forget(person);
    for (const server of this.servers) if (server.serving === person) server.serving = -1;
  }

  /**
   * Move the line on: finish anyone whose time is up and who has reached their counter, and call
   * the next person to each free counter that is open and attended. `serviceTime` gives how long a person will take,
   * timed from the call; `done` is told who has finished and `called` who has gone to which counter.
   */
  step(now: number, serviceTime: (person: number) => number, called: (person: number, server: number, waited: number) => void, done: (person: number, server: number) => void): void {
    for (let i = 0; i < this.servers.length; i += 1) {
      const s = this.servers[i];
      if (s.serving >= 0 && s.arrived && now >= s.until) {
        const person = s.serving;
        s.serving = -1;
        s.served += 1;
        done(person, i);
      }
      if (s.serving < 0 && s.open && s.attended && this.line.length) {
        const person = this.line.shift()!;
        this.forget(person);
        const waited = now - (this.joinedAt.get(person) ?? now);
        this.joinedAt.delete(person);
        this.totalServed += 1;
        this.totalWait += waited;
        if (waited > this.longestWait) this.longestWait = waited;
        this.recentWaits.push(waited);
        if (this.recentWaits.length > this.terms.recent) this.recentWaits.shift();
        s.serving = person;
        s.takes = serviceTime(person);
        s.until = now + s.takes;
        s.arrived = false;
        s.arrivedAt = Infinity;
        called(person, i, waited);
      }
    }
  }

  /**
   * The person a counter called has reached it: their service ends no sooner than the terms' share
   * of it from now, however long they took to come. Said again, it changes nothing.
   */
  arrive(person: number, now: number): void {
    for (const s of this.servers) {
      if (s.serving !== person || s.arrived) continue;
      s.arrived = true;
      s.arrivedAt = now;
      s.until = Math.max(s.until, now + s.takes * this.terms.atDesk);
    }
  }

  /** Mean wait of the last few dozen people called, seconds. */
  get recentWait(): number {
    if (!this.recentWaits.length) return 0;
    return this.recentWaits.reduce((a, b) => a + b, 0) / this.recentWaits.length;
  }

  /** The line has done with someone's place in it: they were called, gave up or were called away. Whatever a simulation keeps of where they stood goes. */
  protected forget(_person: number): void {}
}
