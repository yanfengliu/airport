// The people in an aircraft belong to the same flight as those crossing its
// bridge. Allocate a serial once per party. Keep seats after the terminal
// releases its walking slots and use the bridge's real stride at the sill.
import { BOARDING_GROUP_COUNT, CABIN_CLASS_LABEL, type CabinSeat } from '../../shared/cabin.ts';
import type { Visit } from '../airside/flights.ts';
import { CONFIG } from '../config.ts';
import { AIRCRAFT } from '../fleet.ts';
import type { Rng } from '../rng.ts';
import { bridgeOffset, BRIDGE_FILE_SPACING, type People } from './people.ts';
import { nextParty, type CabinExit } from './cabin-exit.ts';
import { seatOrder, seatRoute, stairPitch, stowSeconds, type CabinRoute } from './cabin-route.ts';

const cfg = CONFIG.turnaround.cabin;

export interface CabinParty {
  serial: number;
  look?: number;
  size: number;
  bags: number;
  /** Kept after the terminal reuses the party's walker. */
  purchase?: string;
  connecting?: boolean;
  /** Slot on the bridge if it is still walking. Always check the serial too. */
  person: number;
}

export interface Occupant {
  party: CabinParty;
  member: number;
  route: CabinRoute;
  /** Offset from the party leader and the space reserved behind this passenger. */
  trail: number;
  gap: number;
  /** Time at the bin and time spent actually moving into the row. */
  bagTime: number;
  rowTime: number;
  /** Pause between sitting and reaching for the buckle, reversed on arrival. */
  beltWait: number;
}

function occupant(party: CabinParty, member: number, route: CabinRoute, bagTime: number, beltWait: number): Occupant {
  const distance = Math.abs(route.seat.y - route.seat.aisle);
  const rowTime = cfg.enterRow + Math.max(0, distance - 0.5) / cfg.shuffle;
  const trail = bridgeOffset(member, party.bags);
  const gap = member < party.bags ? CONFIG.turnaround.bridge.rollerSpacing : BRIDGE_FILE_SPACING;
  return { party, member, route, trail, gap, bagTime, rowTime, beltWait };
}

export interface LandingPassenger extends Occupant {
  party: LandingParty;
  /** Time at the door if the way from this row were clear. The passenger
   * waits at the head of their aisle until the party can cross. */
  freeAt: number;
  /** Enter the staircase this many metres ahead of the ordinary file. */
  advance: number;
}

export interface LandingParty extends CabinParty {
  /** Scheduled time the leader reaches the threshold. */
  due: number;
  travellers: LandingPassenger[];
  /** Distance over which the leader slows to regroup at the bottom. */
  regroup?: number;
}

/** Reserve the row exit in the same order as the seats. The earlier
 * traveller whose queue would stretch back to this row has to clear
 * first, even if they have already walked away from their seat. */
function stepOut(party: LandingParty, member: number, route: CabinRoute, lane: LandingPassenger[],
  bag: number, preferred: number, beltWait: number): LandingPassenger {
  const { seat } = route;
  const person = occupant(party, member, route, bag, beltWait);
  person.rowTime = Math.abs(seat.y - seat.aisle) / cfg.shuffle;
  const previous = lane.at(-1);
  let tail = -Infinity;
  // Accumulate actual walking space rather than counting places. The bag
  // just ahead can move the end of the queue back by a quarter metre.
  // A carrier steps towards the front to reach the handle and lower
  // the roller. Include this sweep even when the queue head is waiting
  // at the aisle mouth, well ahead of the row where the lift occurs.
  const reach = bag ? cfg.binReach : 0;
  for (let i = lane.length - 1, metres = 0; i >= 0; i--) {
    const ahead = lane[i];
    metres += ahead.gap;
    if (metres >= route.length - route.hold - reach) {
      tail = ahead.party.due + (ahead.trail + metres - previous!.gap) / cfg.aisleSpeed;
      break;
    }
  }
  // Adjacent rows share working space as well. Distant passengers
  // remain free to start together, including those in a second aisle.
  const constrained = previous && (previous.route.seat.row === seat.row ||
    (bag > 0 && route.length - previous.route.length < CONFIG.turnaround.bridge.rollerSpacing + reach));
  const clear = Math.max(previous?.freeAt ?? -Infinity, tail);
  const step = cfg.rowSpacing / cfg.shuffle;
  const spacing = constrained ? step + bag : (previous?.gap ?? 0) / cfg.aisleSpeed;
  const freeAt = Math.max(party.due + person.trail / cfg.aisleSpeed - cfg.readyEarly, clear + spacing);
  // Extend a lift into spare time only after the queue clears.
  if (bag) person.bagTime = constrained ? Math.max(bag, Math.min(preferred, freeAt - clear - step)) : preferred;
  const rider = { ...person, party, freeAt, advance: 0 };
  lane.push(rider);
  return rider;
}

/** Draw a flight's groups in seat order. The same seeded stream can show
 * the rows before landing without issuing a passenger serial or door time. */
export function* arrivingGroups(visit: Pick<Visit, 'rotation' | 'deplaned'>, rng: Rng, group: () => number) {
  const seats = seatOrder(AIRCRAFT[visit.rotation.type], visit.rotation.paxIn, false, rng);
  for (let i = visit.deplaned; i < seats.length;) {
    const size = Math.min(seats.length - i, group());
    yield { seats: seats.slice(i, i + size), bagRoll: rng.next() };
    i += size;
  }
}

/** Produce the disembarkation sequence once. A delay at the bridge pushes
 * back the file behind it. Rendering or hiding the cabin never changes it. */
export class LandingCabin {
  readonly parties: LandingParty[] = [];
  at = 0;
  private delay = 0;

  constructor(visit: Pick<Visit, 'rotation' | 'deplaned'>, side: number, door: CabinExit, rng: Rng, group: () => number, reserve: () => number) {
    const type = AIRCRAFT[visit.rotation.type];
    const retrieve = rng.fork('retrieve'), preference = rng.fork('preference');
    const belts = rng.fork('unbuckle');
    // A single flight-level pace describes both the door and how many
    // rollers have to come down in the aisle. Preserve the fleet mean.
    // Both this association and the spread are modelling assumptions.
    const [slow, fast] = CONFIG.turnaround.deplaning.narrow.initial;
    const pace = door.aisle ? (door.aisle.rate - slow) / (fast - slow) : 0;
    const carries = cfg.carries + (door.aisle ? (1 - 2 * pace) * cfg.carrySpread : 0);
    const [quick, long] = cfg.retrieve;
    const extra = (long - quick) * (1 - pace);
    const timing = { ...door };
    const lanes: LandingPassenger[][] = [[], [], [], []];
    let due = door.due, stairFree = -Infinity, bridgeFree = -Infinity;
    for (const { seats, bagRoll } of arrivingGroups(visit, rng, group)) {
      const size = seats.length;
      const party: LandingParty = { serial: reserve(), size, bags: Number(bagRoll < carries), person: -1,
        due: Math.ceil(due / CONFIG.dt) * CONFIG.dt, travellers: [] };
      this.parties.push(party);
      for (let j = 0; j < size; j++) {
        const path = seatRoute(type, side, seats[j]);
        const bag = j < party.bags;
        party.travellers.push(stepOut(party, j, path, lanes[path.lane],
          bag ? quick + extra * retrieve.next() ** 2 : 0, bag ? preference.range(...cfg.unhurried) : 0,
          belts.range(...cfg.belt.releaseBefore)));
      }
      const riders = party.travellers;
      const upper = riders.find(q => q.route.seat.deck);
      if (upper) {
        // Reserve four treads per person through the shared stair and its
        // bends. The back of the party keeps its ordinary door time.
        party.regroup = upper.route.legs[3].start - riders.at(-1)!.trail;
        for (let j = size - 2; j >= 0; j--) {
          const cur = riders[j], next = riders[j + 1];
          const split = cur.route.seat.deck || next.route.seat.deck;
          cur.advance = next.advance + (split ? stairPitch - cur.gap : 0);
        }
        const clear = bridgeFree + riders[0].advance / cfg.aisleSpeed;
        party.due = Math.max(party.due, Math.ceil(clear / CONFIG.dt) * CONFIG.dt);
      }
      // The door serves a complete party. Wait for its slowest member,
      // allowing for the distance they trail the leader on the bridge.
      for (const rider of party.travellers) {
        const open = rider.route.seat.deck ? Math.max(stairFree, rider.freeAt) : rider.freeAt;
        const earliest = open + (rider.advance - rider.trail) / cfg.aisleSpeed;
        party.due = Math.max(party.due, Math.ceil(earliest / CONFIG.dt) * CONFIG.dt);
      }
      nextParty(timing, size, timing.due);
      if (upper) for (const rider of riders) {
        if (rider.route.seat.deck) stairFree = party.due + (rider.trail - rider.advance + stairPitch) / cfg.aisleSpeed;
      }
      bridgeFree = party.due + bridgeOffset(size, party.bags) / cfg.aisleSpeed;
      due = Math.max(timing.due, bridgeFree);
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

/** One stand-up-and-let-past yield performed by an already-seated passenger when a
 * window/middle passenger arrives later for the same row and side. */
export interface RowYield {
  /** When the seated passenger starts rising to let the arriving passenger past. */
  start: number;
  /** When the seated passenger has cleared into the aisle. */
  outAt: number;
  /** When the arriving passenger has passed this seat so this passenger steps back in. */
  returnAt: number;
  /** When this passenger finishes sitting back down in their seat. */
  end: number;
  /** Longitudinal offset in the aisle (metres, aft of seat.x) clear of the arriving passenger. */
  stepX: number;
}

export interface BoardingPassenger extends Occupant {
  /** Distance into the cabin now and one simulation step ago. */
  previous: number;
  distance: number;
  /** Metres per second in the preceding interval, after leaving the bridge. */
  priorSpeed?: number;
  atRow: number;
  /** Extra aisle pause after stowing while seated row-mate(s) stand up and step into the aisle. */
  yieldDelay?: number;
  /** True once row-entry seat interference has been resolved for this passenger. */
  rowChecked?: boolean;
  /** Stand-up-and-let-past events performed by this passenger while already seated. */
  yields?: RowYield[];
  /** Airline boarding group (1 through 9) this passenger boarded under. */
  boardingGroup: number;
}

const { rollerSpacing } = CONFIG.turnaround.bridge;
const spare = cfg.laneGap - BRIDGE_FILE_SPACING;
const { stowing } = cfg;

/** A lift may overlap a neighbour's preparation, but the door and
 * roller need the space in front before either starts to swing out. */
function liftBlocked(p: BoardingPassenger, prior: BoardingPassenger, now: number): boolean {
  const distance = prior.distance - p.route.length;
  const reach = prior.gap + cfg.binReach + (rollerSpacing - BRIDGE_FILE_SPACING);
  const atDoor = distance < p.route.seat.pitch / 2 + stowing.doorFront;
  const lead = (atDoor ? stowing.doorLead : stowing.reachLead) * p.bagTime;
  return distance < reach && now + lead < prior.atRow + prior.bagTime;
}

/** Make room for a turning follower and for long hinged doors. Bring
 * the gap in over the last stride so nobody steps backwards. */
function behindLift(p: BoardingPassenger, prior: BoardingPassenger, dt: number): number {
  const pitch = prior.route.length - p.route.length;
  const turning = !p.bagTime && pitch < prior.gap && pitch > prior.gap - stowing.turn;
  const door = prior.route.seat.pitch / 2 + stowing.doorRear;
  const margin = Math.max(0, door - prior.gap, turning ? spare : 0);
  return margin * Math.max(0, 1 - (prior.route.length - prior.distance) / (cfg.aisleSpeed * dt));
}

export class BoardingCabin {
  readonly passengers: BoardingPassenger[] = [];
  private readonly paths: CabinRoute[];
  /** Remaining unassigned routes (spliced as solo passengers & multi-person parties are admitted). */
  private readonly remaining: CabinRoute[];
  private readonly walking: BoardingPassenger[] = [];
  private readonly waiting = new Map<number, BoardingPassenger[]>();
  private readonly stream: Rng;
  private readonly belts: Rng;
  /** Space beyond the sill available to the next party coming through. */
  room = Infinity;
  settled = 0;
  /** Current highest boarding group (1 through 9) actively boarding (requires >=2 passengers or early boarding so a lone straggler never jumps the display). */
  activeGroup = 1;
  private readonly groupAdmitted = new Int32Array(BOARDING_GROUP_COUNT + 1);
  /** Latest time any seated passenger finishes a stand-up-and-let-past shuffle. */
  private yieldUntil = -Infinity;

  constructor(visit: Visit, side: number, rng: Rng, customOrder?: CabinSeat[]) {
    const type = AIRCRAFT[visit.rotation.type];
    this.stream = rng;
    this.belts = rng.fork('fasten');
    this.paths = (customOrder ?? seatOrder(type, visit.rotation.paxOut, true, rng)).map(s => seatRoute(type, side, s));
    this.remaining = [...this.paths];
  }

  /** Human-readable active boarding phase (e.g. "Group 1 · First Class" or "Group 6"). */
  get activeGroupLabel(): string {
    const last = this.passengers.at(-1);
    const g = this.activeGroup;
    if (!last) return `Group ${g}`;
    if (g === 1) return `Group 1 · ${CABIN_CLASS_LABEL[last.route.seat.cabinClass]}`;
    if (g === 2 && (last.route.seat.cabinClass === 'business' || last.route.seat.cabinClass === 'first')) {
      return `Group 2 · ${CABIN_CLASS_LABEL[last.route.seat.cabinClass]}`;
    }
    if (g === 3 && last.route.seat.cabinClass === 'premium') return 'Group 3 · Premium Economy';
    if (g === 9) return 'Group 9 · Basic Economy';
    return `Group ${g}`;
  }

  /**
   * Pick `size` routes from `this.remaining` for an arriving party (optionally targeting a
   * specific boarding group `preferredGroup`). Solo travellers take the next route in realistic
   * shuffled group order; multi-person parties (`size > 1`) take adjacent seats in the same row
   * within the same boarding group so families and couples sit together while unrelated solo
   * passengers enter in realistic scrambled order.
   */
  private claimRoutes(size: number, preferredGroup?: number): CabinRoute[] {
    const pool = this.remaining;
    if (pool.length <= size) return pool.splice(0, pool.length);

    // Choose anchor route: first matching preferredGroup if provided and still available, else pool[0].
    let anchorIdx = 0;
    if (preferredGroup !== undefined) {
      const idx = pool.findIndex(r => r.seat.boardingGroup === preferredGroup);
      if (idx >= 0) anchorIdx = idx;
    }

    if (size === 1) return pool.splice(anchorIdx, 1);

    const anchor = pool[anchorIdx];
    const targetGroup = anchor.seat.boardingGroup;
    const sameRowBank = (a: CabinRoute, b: CabinRoute) =>
      a.seat.deck === b.seat.deck &&
      a.seat.row === b.seat.row &&
      a.seat.aisle === b.seat.aisle &&
      Math.sign(a.seat.y - a.seat.aisle) === Math.sign(b.seat.y - b.seat.aisle);

    // Search within the same boarding group for `size` companions in the same row/bank, then same row.
    const findPartyBlock = (strictGroup: boolean): number[] | null => {
      for (let i = 0; i < pool.length; i++) {
        const seed = pool[i];
        if (strictGroup && seed.seat.boardingGroup !== targetGroup) continue;
        const bankMatches: number[] = [];
        for (let j = 0; j < pool.length; j++) {
          if (sameRowBank(seed, pool[j])) bankMatches.push(j);
        }
        if (bankMatches.length >= size) {
          // Sort party members deep-seat first so a family naturally files into its own row without
          // stepping over its own members.
          bankMatches.sort((a, b) => Math.abs(pool[b].seat.y - pool[b].seat.aisle) - Math.abs(pool[a].seat.y - pool[a].seat.aisle));
          return bankMatches.slice(0, size);
        }
      }
      for (let i = 0; i < pool.length; i++) {
        const seed = pool[i];
        if (strictGroup && seed.seat.boardingGroup !== targetGroup) continue;
        const rowMatches: number[] = [];
        for (let j = 0; j < pool.length; j++) {
          if (pool[j].seat.deck === seed.seat.deck && pool[j].seat.row === seed.seat.row) rowMatches.push(j);
        }
        if (rowMatches.length >= size) return rowMatches.slice(0, size);
      }
      return null;
    };

    const pickedIndices = findPartyBlock(true) ?? findPartyBlock(false);
    if (pickedIndices) {
      const picked = pickedIndices.map(idx => pool[idx]);
      for (const idx of [...pickedIndices].sort((a, b) => b - a)) pool.splice(idx, 1);
      return picked;
    }

    // Fallback: take `size` seats starting at anchorIdx.
    const chosen: CabinRoute[] = [];
    for (let k = 0; k < size && pool.length; k++) {
      const idx = Math.min(anchorIdx, pool.length - 1);
      chosen.push(pool.splice(idx, 1)[0]);
    }
    return chosen;
  }

  private recordGroup(group: number): void {
    const g = Math.max(1, Math.min(BOARDING_GROUP_COUNT, group));
    this.groupAdmitted[g]++;
    if (g > this.activeGroup && (this.groupAdmitted[g] >= 2 || this.passengers.length <= 2)) {
      this.activeGroup = g;
    }
  }

  /** Include parties already on board at a mid-day start. */
  seated(count: number, reserve: () => number): void {
    while (this.passengers.length < count && this.remaining.length > 0) {
      const party = { person: -1, size: 1, bags: 0, serial: reserve() };
      const route = this.remaining.shift()!;
      const g = route.seat.boardingGroup;
      this.passengers.push({
        ...occupant(party, 0, route, 0, 0),
        atRow: -Infinity,
        previous: route.length,
        distance: route.length,
        rowChecked: true,
        boardingGroup: g,
      });
      this.recordGroup(g);
      this.settled++;
    }
  }

  /** Reserve seats in bridge admission order, which can differ from the order
   * of acceptance at the two readers and from the order of pool slots. */
  admit(people: People, id: number, preferredGroup?: number): void {
    const party = { serial: people.serial[id], look: people.wardrobe(id), person: id, size: people.size[id], bags: people.cabinLuggage[id] };
    const routes = this.claimRoutes(party.size, preferredGroup);
    const group: BoardingPassenger[] = [];
    for (let member = 0; member < routes.length; member++) {
      const path = routes[member];
      const bag = member < party.bags ? stowSeconds(this.stream) : 0;
      const seat = occupant(party, member, path, bag, this.belts.range(...cfg.belt.fastenAfter));
      const rider: BoardingPassenger = {
        ...seat,
        previous: 0,
        distance: 0,
        atRow: Infinity,
        boardingGroup: path.seat.boardingGroup,
      };
      group.push(rider);
      this.passengers.push(rider);
      this.recordGroup(path.seat.boardingGroup);
    }
    this.waiting.set(party.serial, group);
    // This party's crossing continues past the sill into its assigned cabin.
    const door = people.boardingDoor(id);
    if (door) door.admitted = true;
  }

  /** Resolve realistic seat interference when `p` finishes stowing at their row and one or two
   * passengers sitting closer to the aisle in the same row/bank are already seated. Those
   * blockers unbuckle, rise, step aft into the clear aisle, let `p` slide past, and sit back down. */
  private resolveRowYield(p: BoardingPassenger, stowDone: number): void {
    p.rowChecked = true;
    const seat = p.route.seat;
    const side = Math.sign(seat.y - seat.aisle);
    const myDepth = Math.abs(seat.y - seat.aisle);
    const blockers: BoardingPassenger[] = [];
    for (const other of this.passengers) {
      if (other === p || other.party === p.party) continue;
      const os = other.route.seat;
      if (os.deck !== seat.deck || os.row !== seat.row || os.aisle !== seat.aisle) continue;
      if (Math.sign(os.y - os.aisle) !== side) continue;
      const otherDepth = Math.abs(os.y - os.aisle);
      if (otherDepth >= myDepth - 0.05) continue;
      const otherEnter = other.atRow + other.bagTime + (other.yieldDelay ?? 0);
      if (otherEnter < stowDone) blockers.push(other);
    }
    if (!blockers.length) return;
    // Closest to the aisle stands up and steps out first.
    blockers.sort((a, b) => Math.abs(a.route.seat.y - a.route.seat.aisle) - Math.abs(b.route.seat.y - b.route.seat.aisle));
    let maxOutAt = stowDone;
    const outTimes: number[] = [];
    for (let i = 0; i < blockers.length; i++) {
      const b = blockers[i];
      const depth = Math.abs(b.route.seat.y - b.route.seat.aisle);
      const start = stowDone + i * 0.65;
      const outDur = cfg.sit + Math.max(0.5, depth / cfg.shuffle);
      const outAt = start + outDur;
      outTimes.push(outAt);
      if (outAt > maxOutAt) maxOutAt = outAt;
    }
    p.yieldDelay = maxOutAt - stowDone;
    // Once `p` has slid past the blocking seat(s), blockers step back in reverse order (inner first).
    for (let i = 0; i < blockers.length; i++) {
      const b = blockers[i];
      const depth = Math.abs(b.route.seat.y - b.route.seat.aisle);
      const start = stowDone + i * 0.65;
      const outAt = outTimes[i];
      const reverseIdx = blockers.length - 1 - i;
      const returnAt = maxOutAt + p.rowTime * 0.72 + reverseIdx * 0.75;
      const returnDur = Math.max(0.5, depth / cfg.shuffle) + cfg.sit;
      const end = returnAt + returnDur;
      // Step slightly aft of seat.x (passengers arrive from +x, so -x is open aisle clear of p at +0.40!).
      const stepX = -0.26 - i * 0.46;
      (b.yields ??= []).push({ start, outAt, returnAt, end, stepX });
      if (end > this.yieldUntil) this.yieldUntil = end;
    }
  }

  /** The previous pose is the last rendered point of this party's bridge walk.
   * The last person may be half a metre in already, clearing a trailing bag. */
  receive(people: People, id: number): CabinParty | undefined {
    const serial = people.serial[id], group = this.waiting.get(serial);
    if (!group) return;
    const tail = people.fileLength(id);
    for (const p of group) {
      p.party.person = -1;
      p.previous = p.distance = Math.min(p.route.length, tail - p.trail);
      this.walking.push(p);
    }
    this.waiting.delete(serial);
    return group[0]?.party;
  }

  /** Only passengers still moving have work per tick. Each aisle queues
   * independently once clear of the shared lobby and upper stair. */
  advance(now: number, dt: number): boolean {
    this.room = Infinity;
    let shared = Infinity, stairs = Infinity;
    const stop = [Infinity, Infinity, Infinity, Infinity];
    const ahead: (BoardingPassenger | undefined)[] = [];
    let keep = 0;
    for (const p of this.walking) {
      const { route } = p, { seat } = route;
      const lane = route.lane;
      p.priorSpeed = p.priorSpeed === undefined ? cfg.aisleSpeed : (p.distance - p.previous) / dt;
      p.previous = p.distance;
      let limit = Math.min(route.length, stop[lane], shared, seat.deck ? stairs : Infinity);
      const prior = ahead[lane];
      let extra = 0;
      if (prior) {
        if (p.bagTime && limit >= route.length && !Number.isFinite(p.atRow) && liftBlocked(p, prior, now))
          limit = route.length - spare;
        if (prior.bagTime && now < prior.atRow + prior.bagTime) {
          extra = behindLift(p, prior, dt);
          limit = Math.min(limit, prior.distance - prior.gap - extra);
        }
      }
      p.distance = Math.max(p.distance, Math.min(p.distance + cfg.aisleSpeed * dt, limit));
      if (p.distance >= route.length && !Number.isFinite(p.atRow)) p.atRow = now;
      const stowDone = p.atRow + p.bagTime;
      if (!p.rowChecked && now >= stowDone) this.resolveRowYield(p, stowDone);
      const elapsed = now - stowDone - (p.yieldDelay ?? 0);
      if (elapsed >= p.rowTime + cfg.sit) {
        this.settled++;
        continue;
      }
      this.walking[keep++] = p;
      if (elapsed >= cfg.enterRow) continue;
      ahead[lane] = p;
      // On the straight the queue can close up by the amount just
      // reserved, keeping at least the ordinary bridge spacing.
      const straight = p.distance > route.legs.at(-1)!.start + rollerSpacing;
      const behind = p.distance - Math.max(cfg.laneGap - (straight ? extra : 0), p.gap);
      stop[lane] = Math.min(stop[lane], behind);
      // A trailing roller can still project into the crossing at the end of the bend.
      const clearTurn = p.bagTime ? route.legs[1].length + p.gap - cfg.corner : 2 * cfg.corner;
      const lobby = p.distance < route.turn + clearTurn;
      if (lobby) shared = Math.min(shared, seat.deck ? p.distance - stairPitch : behind);
      if (lobby || seat.deck && p.distance < route.hold + cfg.corner) stairs = Math.min(stairs, p.distance - stairPitch);
      this.room = Math.min(this.room, p.distance - Math.max(CONFIG.turnaround.bridge.gap, p.gap));
    }
    this.walking.length = keep;
    return keep > 0 || now < this.yieldUntil;
  }
}
