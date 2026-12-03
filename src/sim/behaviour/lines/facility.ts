// Places where one person at a time uses something, and others wait for the next to come free:
// the stalls of a restroom, the ticket machines at a station. Who is where, and who is next; the
// walking to and from them is the simulation's.
//
// Whoever comes while all are taken, or while the place is closed (a restroom being cleaned),
// waits in line, first come first served. Whenever one comes free and the place is open, the first
// in line gets it at once, so none stands free while someone waits. A closed place gives nobody a
// new one; those using it finish, and it can be cleaned once nobody is.

/** Someone given one, and which. */
export interface Grant {
  person: number;
  server: number;
}

export class Facility {
  /** Who uses each one; -1 for nobody. */
  readonly servers: number[];
  /** Who waits, first first. */
  readonly line: number[] = [];
  private shut = false;

  constructor(count: number) {
    this.servers = new Array<number>(count).fill(-1);
  }

  get open(): boolean {
    return !this.shut;
  }

  /** How many are in use. */
  get users(): number {
    return this.servers.reduce((n, p) => n + (p >= 0 ? 1 : 0), 0);
  }

  /** Someone comes: the one they get now, or -1 when they wait in line. Someone already using one or waiting keeps their place. */
  arrive(person: number): number {
    const using = this.servers.indexOf(person);
    if (using >= 0) return using;
    if (!this.line.includes(person)) this.line.push(person);
    const grant = this.next();
    // Only the first in line can have been given one; whoever else came waits.
    return grant && grant.person === person ? grant.server : -1;
  }

  /** Someone is done with theirs: the next in line given it, if any. */
  release(person: number): Grant | null {
    const server = this.servers.indexOf(person);
    if (server < 0) return null;
    this.servers[server] = -1;
    return this.next();
  }

  /** Someone gives up or is gone: out of the line, and off theirs, which the next in line is given. */
  forget(person: number): Grant | null {
    const waiting = this.line.indexOf(person);
    if (waiting >= 0) this.line.splice(waiting, 1);
    return this.release(person);
  }

  /** Closed: nobody is given one until it opens again. */
  close(): void {
    this.shut = true;
  }

  /** Open again: those waiting are given what is free, first first. */
  reopen(): Grant[] {
    this.shut = false;
    const grants: Grant[] = [];
    for (let grant = this.next(); grant; grant = this.next()) grants.push(grant);
    return grants;
  }

  /** The first in line given a free one, while open. */
  private next(): Grant | null {
    if (this.shut || !this.line.length) return null;
    const server = this.servers.indexOf(-1);
    if (server < 0) return null;
    const person = this.line.shift()!;
    this.servers[server] = person;
    return { person, server };
  }
}
