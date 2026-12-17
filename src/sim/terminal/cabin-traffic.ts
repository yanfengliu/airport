// The people in an aircraft belong to the same flight as those crossing its
// bridge. Allocate a serial once per party. Keep seats after the terminal
// releases its walking slots and use the bridge's real stride at the sill.
import type { Visit } from '../airside/flights.ts';
import { CONFIG } from '../config.ts';
import { AIRCRAFT } from '../fleet.ts';
import type { Rng } from '../rng.ts';
import { BRIDGE_FILE_SPACING, type People } from './people.ts';
import { nextParty, type CabinExit } from './cabin-exit.ts';
import { seatOrder, seatRoute, stowSeconds, type CabinRoute } from './cabin-route.ts';

const cfg = CONFIG.turnaround.cabin;

export interface CabinParty {
  serial: number;
  size: number;
  bags: number;
  /** Slot on the bridge if it is still walking. Always check the serial too. */
  person: number;
}

export interface Occupant {
  party: CabinParty;
  member: number;
  route: CabinRoute;
  /** Time at the bin and time spent actually moving into the row. */
  bagTime: number;
  rowTime: number;
}

function occupant(party: CabinParty, member: number, route: CabinRoute, bagTime: number): Occupant {
  const distance = Math.abs(route.seat.y - route.seat.aisle);
  const rowTime = cfg.enterRow + Math.max(0, distance - 0.5) / cfg.shuffle;
  return { party, member, route, bagTime, rowTime };
}

export interface LandingPassenger extends Occupant {
  party: LandingParty;
  /** Time at the door if the way from this row were clear. The passenger
   * waits at the head of their aisle until the party can cross. */
  freeAt: number;
}

export interface LandingParty extends CabinParty {
  /** Scheduled time the leader reaches the threshold. */
  due: number;
  travellers: LandingPassenger[];
}

const headway = BRIDGE_FILE_SPACING / cfg.aisleSpeed;

/** Reserve the row exit in the same order as the seats. The earlier
 * traveller whose queue would stretch back to this row has to clear
 * first, even if they have already walked away from their seat. */
function stepOut(party: LandingParty, member: number, route: CabinRoute, lane: LandingPassenger[]): LandingPassenger {
  const { seat } = route;
  const bag = member < party.bags ? cfg.retrieve : 0;
  const person = occupant(party, member, route, bag);
  person.rowTime = Math.abs(seat.y - seat.aisle) / cfg.shuffle;
  const previous = lane.at(-1);
  const places = Math.ceil((route.length - route.hold) / BRIDGE_FILE_SPACING);
  const ahead = lane[lane.length - places];
  const tail = ahead ? ahead.party.due + (ahead.member + places - 1) * headway : -Infinity;
  const spacing = previous?.route.seat.row === seat.row ? cfg.rowSpacing / cfg.shuffle + bag : headway;
  const freeAt = Math.max(party.due + member * headway - cfg.readyEarly, Math.max(previous?.freeAt ?? -Infinity, tail) + spacing);
  const rider = { ...person, party, freeAt };
  lane.push(rider);
  return rider;
}

/** Produce the disembarkation sequence once. A delay at the bridge pushes
 * back the file behind it. Rendering or hiding the cabin never changes it. */
export class LandingCabin {
  readonly parties: LandingParty[] = [];
  at = 0;
  private delay = 0;

  constructor(visit: Pick<Visit, 'rotation' | 'deplaned'>, side: number, door: CabinExit, rng: Rng, group: () => number, reserve: () => number) {
    const type = AIRCRAFT[visit.rotation.type];
    const seats = seatOrder(type, visit.rotation.paxIn, false, rng);
    const timing = { ...door };
    const lanes: LandingPassenger[][] = [[], [], [], []];
    let due = door.due;
    for (let i = visit.deplaned; i < seats.length;) {
      const size = Math.min(seats.length - i, group());
      const party: LandingParty = { serial: reserve(), size, bags: Number(rng.chance(cfg.carries)), person: -1,
        due: Math.ceil(due / CONFIG.dt) * CONFIG.dt, travellers: [] };
      this.parties.push(party);
      for (let j = 0; j < size; j++) {
        const path = seatRoute(type, side, seats[i++]);
        party.travellers.push(stepOut(party, j, path, lanes[path.lane]));
      }
      // The door serves a complete party. Wait for its slowest member,
      // allowing for the distance they trail the leader on the bridge.
      for (const rider of party.travellers) {
        const earliest = rider.freeAt - rider.member * headway;
        party.due = Math.max(party.due, Math.ceil(earliest / CONFIG.dt) * CONFIG.dt);
      }
      nextParty(timing, size, timing.due);
      due = Math.max(timing.due, party.due + size * headway);
    }
    door.due = this.due;
  }

  get due(): number {
    return (this.parties[this.at]?.due ?? Infinity) + this.delay;
  }

  /** Stops just short of the sill when the preceding family is still in the way. */
  clock(now: number): number {
    return Math.min(now + CONFIG.dt, this.due) - this.delay;
  }

  release(door: CabinExit, now: number): LandingParty {
    const party = this.parties[this.at];
    this.delay += Math.max(0, now - this.due);
    this.at++;
    door.due = this.due;
    return party;
  }
}

export interface BoardingPassenger extends Occupant {
  /** Distance into the cabin now and one simulation step ago. */
  previous: number;
  distance: number;
  atRow: number;
}

export class BoardingCabin {
  readonly passengers: BoardingPassenger[] = [];
  private readonly paths: CabinRoute[];
  private readonly walking: BoardingPassenger[] = [];
  private readonly waiting = new Map<number, BoardingPassenger[]>();
  private readonly stream: Rng;
  /** Space beyond the sill available to the next party coming through. */
  room = Infinity;
  settled = 0;

  constructor(visit: Visit, side: number, rng: Rng) {
    const type = AIRCRAFT[visit.rotation.type];
    this.stream = rng;
    this.paths = seatOrder(type, visit.rotation.paxOut, true, rng).map(s => seatRoute(type, side, s));
  }

  /** Include parties already on board at a mid-day start. */
  seated(count: number, reserve: () => number): void {
    while (this.passengers.length < count) {
      const party = { person: -1, size: 1, bags: 0, serial: reserve() };
      const route = this.paths[this.passengers.length];
      this.passengers.push({ ...occupant(party, 0, route, 0), atRow: -Infinity, previous: route.length, distance: route.length });
      this.settled++;
    }
  }

  /** Reserve seats in bridge admission order, which can differ from the order
   * of acceptance at the two readers and from the order of pool slots. */
  admit(people: People, id: number): void {
    const party = { serial: people.serial[id], person: id, size: people.size[id], bags: people.cabinLuggage[id] };
    const group: BoardingPassenger[] = [];
    for (let member = 0; member < party.size; member++) {
      const path = this.paths[this.passengers.length];
      const bag = member < party.bags ? stowSeconds(this.stream) : 0;
      const seat = occupant(party, member, path, bag);
      const rider = { ...seat, previous: 0, distance: 0, atRow: Infinity };
      group.push(rider);
      this.passengers.push(rider);
    }
    this.waiting.set(party.serial, group);
  }

  /** The previous pose is the last rendered point of this party's bridge walk.
   * The last person may be half a metre in already, clearing a trailing bag. */
  receive(people: People, id: number): void {
    const serial = people.serial[id], group = this.waiting.get(serial);
    if (!group) return;
    const tail = people.fileLength(id);
    for (const p of group) {
      p.party.person = -1;
      p.previous = p.distance = Math.min(p.route.length, tail - p.member * BRIDGE_FILE_SPACING);
      this.walking.push(p);
    }
    this.waiting.delete(serial);
  }

  /** Only passengers still moving have work per tick. Each aisle queues
   * independently once clear of the shared lobby and upper stair. */
  advance(now: number, dt: number): boolean {
    this.room = Infinity;
    let shared = Infinity, stairs = Infinity;
    const stop = [Infinity, Infinity, Infinity, Infinity];
    let keep = 0;
    for (const p of this.walking) {
      const { route } = p, { seat } = route;
      const lane = route.lane;
      p.previous = p.distance;
      const limit = Math.min(route.length, stop[lane], shared, seat.deck ? stairs : Infinity);
      p.distance = Math.max(p.distance, Math.min(p.distance + cfg.aisleSpeed * dt, limit));
      if (p.distance >= route.length && !Number.isFinite(p.atRow)) p.atRow = now;
      const elapsed = now - p.atRow - p.bagTime;
      if (elapsed >= p.rowTime + cfg.sit) {
        this.settled++;
        continue;
      }
      this.walking[keep++] = p;
      if (elapsed >= cfg.enterRow) continue;
      const behind = p.distance - cfg.laneGap;
      stop[lane] = Math.min(stop[lane], behind);
      if (p.distance < route.turn + 2 * cfg.corner) shared = Math.min(shared, behind);
      if (seat.deck && p.distance < route.legs[5].start + 2 * cfg.corner) stairs = Math.min(stairs, behind);
      this.room = Math.min(this.room, p.distance - CONFIG.turnaround.bridge.gap);
    }
    this.walking.length = keep;
    return keep > 0;
  }
}
