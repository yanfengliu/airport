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
  // The following passenger's toes enter the path of the roller
  // before their hips reach the aisle. On a wide seat they stand
  // a little farther forward. The case trails on the right.
  const afterRoller = previous?.bagTime && previous.route.seat.row === seat.row;
  const rear = cfg.caseClearance;
  const step = afterRoller
    ? (rear.aft + (seat.width > .655 ? rear.extra : 0)) / cfg.aisleSpeed +
      (seat.y < seat.aisle ? rear.right : rear.left) / cfg.shuffle
    : cfg.rowSpacing / cfg.shuffle;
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
    const carries = door.aisle ? cfg.narrowCarries + (1 - 2 * pace) * cfg.carrySpread : cfg.carries;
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
  /** Release as much of the lap belt as was already fastened. */
  start: number;
  belt: number;
  riseAt: number;
  /** Cross the row first, then take one or more steps along the aisle. */
  edgeAt: number;
  outAt: number;
  returnAt: number;
  backAt: number;
  end: number;
  /** Longitudinal offset from the aisle entrance. Negative is aft. */
  stepX: number;
}

export interface BoardingPassenger extends Occupant {
  /** Distance into the cabin now and one simulation step ago. */
  previous: number;
  distance: number;
  /** Metres per second in the preceding interval, after leaving the bridge. */
  priorSpeed?: number;
  atRow: number;
  /** Seconds until this passenger clears an empty aisle. */
  entryTime: number;
  /** Time for a two-foot pivot over one place in the aisle. */
  stepTime: number;
  /** Extra aisle pause after stowing while seated row-mate(s) stand up and step into the aisle. */
  yieldDelay?: number;
  /** People already admitted between the traveller and the aisle. */
  blockers?: BoardingPassenger[];
  /** Hold the queue until the last returning passenger is inside the row. */
  clearAt?: number;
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
const transfer = cfg.exchange;

function depthOf(route: CabinRoute): number {
  return Math.abs(route.seat.y - route.seat.aisle);
}

function sameBank(a: CabinSeat, b: CabinSeat): boolean {
  return a.deck === b.deck && a.row === b.row && a.aisle === b.aisle &&
    Math.sign(a.y - a.aisle) === Math.sign(b.y - b.aisle);
}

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

/** Choose neighbours from the actual load. Prefer an unbroken seat bank
 * in the chosen cabin, then the same row across an aisle. A late party
 * with no such block takes the nearest seats still available. */
function companions(pool: CabinRoute[], anchor: CabinSeat, size: number): CabinRoute[] {
  const ordered = [...pool].sort((a, b) => a.seat.index - b.seat.index);
  let best = -1, span = Infinity, gap = Infinity;
  for (let i = 0; i <= ordered.length - size; i++) {
    const first = ordered[i].seat, last = ordered[i + size - 1].seat;
    if (first.deck !== last.deck || first.row !== last.row) continue;
    // Rank by empty seats between companions and the number of aisles
    // crossed. Break ties near the randomly drawn seat, never at row one.
    let separation = last.index - first.index + 1 - size;
    for (let j = i + 1; j < i + size; j++) if (ordered[j].seat.left) separation++;
    const near = Math.max(0, first.index - anchor.index, anchor.index - last.index);
    const same = first.cabinClass === anchor.cabinClass && first.economyPlus === anchor.economyPlus;
    if (best >= 0) {
      const other = ordered[best].seat;
      const preferred = other.cabinClass === anchor.cabinClass && other.economyPlus === anchor.economyPlus;
      if (preferred && !same) continue;
      if (same === preferred && (separation > span || (separation === span && near >= gap))) continue;
    }
    best = i;
    span = separation;
    gap = near;
  }
  const seats = best >= 0 ? ordered.slice(best, best + size) :
    ordered.sort((a, b) => Math.abs(a.seat.index - anchor.index) - Math.abs(b.seat.index - anchor.index)).slice(0, size);
  // Members of one party can coordinate. The order of unrelated parties
  // follows the reader queues and is independent of this local choice.
  return seats.sort((a, b) => depthOf(b) - depthOf(a));
}

interface BoardingPass {
  group: number;
  routes: CabinRoute[];
}

export class BoardingCabin {
  readonly passengers: BoardingPassenger[] = [];
  private readonly remaining: CabinRoute[];
  private readonly passes = new Map<number, BoardingPass>();
  private readonly walking: BoardingPassenger[] = [];
  private readonly waiting = new Map<number, BoardingPassenger[]>();
  private readonly stream: Rng;
  private readonly belts: Rng;
  /** Space beyond the sill available to the next party coming through. */
  room = Infinity;
  settled = 0;
  /** Actual order through the aircraft door, excluding initial occupants. */
  readonly entered: BoardingPassenger[] = [];
  /** Latest time any seated passenger finishes a stand-up-and-let-past shuffle. */
  private yieldUntil = -Infinity;

  constructor(visit: Visit, side: number, rng: Rng, customOrder?: CabinSeat[]) {
    const type = AIRCRAFT[visit.rotation.type];
    this.stream = rng;
    this.belts = rng.fork('fasten');
    this.remaining = (customOrder ?? seatOrder(type, visit.rotation.paxOut, true, rng)).map(s => seatRoute(type, side, s));
  }

  /** Report the last party through the aircraft door. A latecomer can
   * belong to an earlier group than the one now called at the gate. */
  get activeGroupLabel(): string {
    const rider = this.entered.at(-1);
    if (!rider) return 'Waiting for passengers';
    const { boardingGroup: group, route: { seat } } = rider;
    const cabin = seat.cabinClass === 'economy' ? (seat.economyPlus ? 'Economy Plus' :
      group === BOARDING_GROUP_COUNT ? 'Basic Economy' : '') : CABIN_CLASS_LABEL[seat.cabinClass];
    return 'Group ' + group + (cabin ? ' · ' + cabin : '');
  }

  passFor(serial: number): BoardingPass | undefined {
    return this.passes.get(serial);
  }

  /** Assign a whole party before the gate call. Its seats are then
   * unavailable to either scanner, even if another party gets there first.
   * Direct admissions without a gate use the pre-shuffled cabin order. */
  reserve(serial: number, size: number, rng?: Rng): BoardingPass {
    const issued = this.passes.get(serial);
    if (issued) return issued;
    const pool = this.remaining;
    if (size > pool.length || size < 1) throw new Error('Party does not fit the remaining cabin');
    const index = rng ? rng.int(pool.length) : 0;
    const anchor = pool[index];
    const routes = size === 1 ? pool.splice(index, 1) : companions(pool, anchor.seat, size);
    if (size > 1) for (const route of routes) pool.splice(pool.indexOf(route), 1);
    const group = (routes.includes(anchor) ? anchor : routes[0]).seat.boardingGroup;
    const pass = { group, routes };
    this.passes.set(serial, pass);
    return pass;
  }

  cancel(serial: number): void {
    const pass = this.passes.get(serial);
    if (!pass || this.waiting.has(serial)) return;
    this.remaining.push(...pass.routes);
    this.passes.delete(serial);
  }

  /** Include parties already on board at a mid-day start. */
  seated(count: number, reserve: () => number): void {
    while (this.passengers.length < count && this.remaining.length > 0) {
      const party = { person: -1, size: 1, bags: 0, serial: reserve() };
      const route = this.remaining.shift()!;
      const g = route.seat.boardingGroup;
      this.passengers.push({
        ...occupant(party, 0, route, 0, 0),
        entryTime: cfg.enterRow,
        stepTime: cfg.rowSpacing / cfg.aisleSpeed,
        atRow: -Infinity,
        previous: route.length,
        distance: route.length,
        rowChecked: true,
        boardingGroup: g,
      });
      this.settled++;
    }
  }

  /** Preserve the ticket while the two reader queues merge on the bridge. */
  admit(people: People, id: number): void {
    const party = { serial: people.serial[id], look: people.wardrobe(id), person: id, size: people.size[id], bags: people.cabinLuggage[id] };
    const { routes, group: called } = this.reserve(party.serial, party.size);
    const group: BoardingPassenger[] = [];
    for (let member = 0; member < routes.length; member++) {
      const path = routes[member];
      const bag = member < party.bags ? stowSeconds(this.stream) : 0;
      const seat = occupant(party, member, path, bag, this.belts.range(...cfg.belt.fastenAfter));
      // The pace of each booking is independent of luggage and the
      // number of encounters elsewhere in the cabin.
      const pace = this.stream.fork('row ' + party.serial + '/' + member);
      const extra = pace.range(-transfer.entrySpread, transfer.entrySpread);
      const rider: BoardingPassenger = {
        ...seat,
        rowTime: seat.rowTime + extra,
        entryTime: cfg.enterRow + extra,
        stepTime: pace.range(...transfer.pivot),
        previous: 0,
        distance: 0,
        atRow: Infinity,
        boardingGroup: called,
      };
      // The file cannot overtake in an aisle. At admission we already
      // know how many people will have to get up, even during a long lift.
      for (const other of this.passengers) {
        if (sameBank(path.seat, other.route.seat) && depthOf(other.route) < depthOf(path))
          (rider.blockers ??= []).push(other);
      }
      group.push(rider);
      this.passengers.push(rider);
    }
    this.waiting.set(party.serial, group);
    // This party's crossing continues past the sill into its assigned cabin.
    const door = people.boardingDoor(id);
    if (door) door.admitted = true;
  }

  /** The first person out walks furthest aft. Returning in reverse order
   * keeps the two paths disjoint, even when both middle and aisle seats
   * were sold before the window. Times derive from actual seat spacing. */
  private resolveRowYield(p: BoardingPassenger, stowDone: number): void {
    p.rowChecked = true;
    const blockers = p.blockers;
    if (!blockers) return;
    blockers.sort((a, b) => depthOf(a.route) - depthOf(b.route));
    const turn = p.stepTime, several = blockers.length > 1;
    const reactions = this.stream.fork('response ' + p.party.serial + '/' + p.member);
    const moves: RowYield[] = [];
    let open = stowDone, request = stowDone, edgeFree = stowDone;
    for (const [i, b] of blockers.entries()) {
      const seated = b.yields?.at(-1)?.end ?? b.atRow + b.bagTime + (b.yieldDelay ?? 0) + b.rowTime + cfg.sit;
      const start = Math.max(request, seated);
      const belt = Math.max(0, Math.min(1, (start - seated - b.beltWait) / cfg.belt.motion));
      const cross = depthOf(b.route) / cfg.shuffle;
      const riseAt = Math.max(start + cfg.belt.motion * belt, edgeFree - cross - cfg.sit);
      const edgeAt = riseAt + cfg.sit + cross;
      const stepX = -(blockers.length - i) * cfg.rowSpacing;
      const outAt = edgeAt + turn * (blockers.length - i);
      // Leave room to pivot into the aisle before the next person moves
      // sideways from the middle seat.
      edgeFree = edgeAt + turn + cross;
      request = edgeAt - reactions.range(...transfer.anticipate);
      open = Math.max(open, outAt);
      const move = { start, belt, riseAt, edgeAt, outAt, stepX, returnAt: 0, backAt: 0, end: 0 };
      (b.yields ??= []).push(move);
      moves.push(move);
    }
    // The new arrival took a pace towards the nose, away from the row.
    // Walk back to the entrance before turning in.
    p.yieldDelay = open + turn + (several ? reactions.range(...transfer.invite) : 0) - stowDone;
    // With two neighbours in the file the middle passenger waits for
    // the window passenger to start sitting before stepping back in.
    // A single neighbour can follow once there is space to turn.
    let next = stowDone + p.yieldDelay + (several ? p.rowTime + cfg.sit * transfer.sitting : p.entryTime);
    for (let i = moves.length - 1; i >= 0; i--) {
      const move = moves[i];
      move.returnAt = next;
      move.backAt = next + turn * (moves.length - i);
      move.end = move.backAt + depthOf(blockers[i].route) / cfg.shuffle + cfg.sit;
      next = move.end - cfg.sit + reactions.range(...transfer.pass);
      p.clearAt = Math.max(p.clearAt ?? -Infinity, move.end - cfg.sit);
      this.yieldUntil = Math.max(this.yieldUntil, move.end);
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
    this.passes.delete(serial);
    this.entered.push(...group);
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
      if (p.blockers && p.distance < route.length) {
        // Do not invite people to step out underneath a carrier working
        // at the next bin. The extra space is needed only at this row.
        const need = p.blockers.length * cfg.rowSpacing;
        if (stop[lane] < route.length + need) limit = Math.min(limit, route.length - cfg.rowSpacing);
      }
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
      const occupied = p.clearAt !== undefined && now < p.clearAt;
      if (!occupied && elapsed >= p.rowTime + cfg.sit) {
        this.settled++;
        continue;
      }
      this.walking[keep++] = p;
      if (!occupied && elapsed >= p.entryTime) continue;
      ahead[lane] = p;
      // On the straight the queue can close up by the amount just
      // reserved, keeping at least the ordinary bridge spacing.
      const straight = p.distance > route.legs.at(-1)!.start + rollerSpacing;
      const front = p.blockers ? Math.min(p.distance, route.length - cfg.rowSpacing) : p.distance;
      const behind = front - Math.max(cfg.laneGap - (straight ? extra : 0), p.gap);
      stop[lane] = Math.min(stop[lane], behind);
      // A trailing roller can still project into the crossing at the end of the bend.
      const clearTurn = p.bagTime ? route.legs[1].length + p.gap - cfg.corner : 2 * cfg.corner;
      const lobby = p.distance < route.turn + clearTurn;
      if (lobby) shared = Math.min(shared, seat.deck ? p.distance - stairPitch : behind);
      if (lobby || seat.deck && p.distance < route.hold + cfg.corner) stairs = Math.min(stairs, p.distance - stairPitch);
      this.room = Math.min(this.room, front - Math.max(CONFIG.turnaround.bridge.gap, p.gap));
    }
    this.walking.length = keep;
    return keep > 0 || now < this.yieldUntil;
  }
}
