// The passenger pool owns people on the bridge. While a party is wholly
// inside a parked aircraft its manifest is authoritative, even if the
// walker slot used at the door already belongs to another party.
import { CABIN_CLASS_LABEL, cabinOf } from '../../shared/cabin.ts';
import { storagePoint } from '../../shared/cabin-overheads.ts';
import type { Aircraft } from '../airside/aircraft.ts';
import type { Visit } from '../airside/flights.ts';
import { CONFIG } from '../config.ts';
import { cabinWalk, inLocker, type CabinWalker } from './cabin-walk.ts';
import type { BoardingCabin, BoardingPassenger, LandingCabin } from './cabin-traffic.ts';
import { formatFlightBrief, type BagInspection, type InspectedBagLink, type PersonInspection } from './inspect.ts';
import type { ParkedAircraft } from './passenger-bridges.ts';
import type { People } from './people.ts';

interface Manifests {
  people: People;
  inboundCabins: WeakMap<Visit, LandingCabin>;
  outboundCabins: WeakMap<Visit, BoardingCabin>;
}

export function inWorld(plane: Aircraft, p: { x: number; y: number; h: number }) {
  const c = Math.cos(plane.heading), s = Math.sin(plane.heading);
  return { x: plane.x + p.x * c - p.y * s, y: plane.y + p.x * s + p.y * c, h: plane.alt + p.h };
}

export interface CabinMember {
  plane: Aircraft;
  walker: CabinWalker;
  seats: string[];
}

/** Read the very same row, queue and boarding clock as the cabin view.
 * No separate list of owners to expire on cancellation or a stand change. */
export function cabinMember(manifests: Manifests, visits: Iterable<Visit>, parked: ParkedAircraft,
  now: number, serial: number, member: number): CabinMember | undefined {
  for (const visit of visits) {
    if (visit.doorsClosed) continue;
    const outbound = manifests.outboundCabins.get(visit);
    const inbound = outbound ? undefined : manifests.inboundCabins.get(visit);
    if (outbound) {
      if (!outbound.passengers.some(r => r.party.serial === serial && r.party.person < 0 && r.member === member)) continue;
    } else {
      if (!inbound || !inbound.parties.some((p, i) => i >= inbound.at && p.serial === serial && member < p.size)) continue;
    }
    const plane = parked(visit);
    if (plane?.phase !== 'parked' || plane.visit !== visit) return;
    let walker: CabinWalker | undefined;
    const seats: string[] = [];
    for (const [level] of cabinOf(plane.type).decks.entries()) {
      cabinWalk({ plane, level, inbound, outbound }, manifests.people, now, 1, p => {
        if (p.rider.party.serial !== serial) return;
        seats[p.rider.member] = p.rider.route.seat.label;
        if (p.rider.member === member) walker = p;
      });
    }
    if (walker) return { plane, walker, seats };
    return;
  }
}

function labels({ plane, walker }: CabinMember) {
  const { party, route } = walker.rider;
  const { visit } = plane;
  const brief = formatFlightBrief(visit, walker.inbound ? 'arriving' : 'departing')!;
  const trip = walker.inbound ? 'Arriving' : party.connecting ? 'Connecting' : 'Departing';
  const deck = cabinOf(plane.type).decks.length === 1 ? 'Cabin' : route.seat.deck ? 'Upper deck' : 'Main deck';
  return {
    visitId: visit.id, flightSummary: brief.flight, routeSummary: brief.route, gate: brief.gate,
    roleLabel: trip + (party.size === 1 ? ' passenger' : ' party (' + party.size + ')'),
    location: plane.type.id + ' · ' + deck,
  };
}

function checkingRow({ inbound, atBin, rider }: CabinWalker): boolean {
  return !inbound && atBin !== undefined && atBin < rider.bagTime - CONFIG.turnaround.cabin.binAction;
}

function passengerActivity({ walker, plane }: CabinMember): string {
  const { inbound, walking, rise, atBin, h, waitingForRow, yieldingRow } = walker;
  if (yieldingRow) return walker.belt !== undefined && walker.belt > 0
    ? 'Unfastening to let a row-mate in' : 'Standing to let a row-mate in';
  if (waitingForRow) return 'Waiting for row to clear';
  if (rise === 0) return 'Seated';
  if (rise !== undefined) {
    if (rise < 1) return inbound ? 'Standing up' : 'Sitting down';
    return inbound ? 'Stepping into the aisle' : 'Moving along the row';
  }
  if (checkingRow(walker)) return 'Checking the row';
  if (atBin !== undefined) return inbound ? 'Retrieving a carry-on' : 'Stowing a carry-on';
  if (!walking) return 'Waiting in the aisle';
  const [lower, upper] = cabinOf(plane.type).decks;
  if (upper && h > lower.floor && h < upper.floor) return inbound ? 'Walking downstairs' : 'Walking upstairs';
  return inbound ? 'Walking to the exit' : 'Walking to the row';
}

export function cabinPerson(member: CabinMember, bags: InspectedBagLink[]): PersonInspection {
  const { walker, seats, plane } = member;
  const { inbound, rise, rider: { party, route } } = walker;
  const seat = 'Seat ' + route.seat.label;
  const boarder = !inbound ? (walker.rider as BoardingPassenger) : undefined;
  const boardingGroup = boarder?.boardingGroup ?? route.seat.boardingGroup;
  return {
    ...inWorld(plane, walker), ...labels(member), personId: -1, category: 'passenger',
    serial: party.serial, partySize: party.size, seats, now: passengerActivity(member),
    cabinClass: CABIN_CLASS_LABEL[route.seat.cabinClass],
    boardingGroup: inbound ? undefined : boardingGroup,
    belt: walker.belt === undefined ? undefined : walker.belt === 0 ? 'Unfastened'
      : walker.belt === 1 ? 'Fastened' : inbound || walker.yieldingRow ? 'Unfastening' : 'Fastening',
    headingTo: inbound ? 'Jet bridge at ' + plane.visit.stand : rise === 0 ? 'Departure' : seat,
    bags, carryOnCount: party.bags, purchase: party.purchase, post: null, shift: null, handlingBags: [],
  };
}

export function cabinBag(member: CabinMember, id: number): BagInspection | null {
  const { plane, walker } = member;
  const { rider: { party, route, bagTime }, inbound, atBin } = walker;
  if (!bagTime) return null;
  const { roleLabel, ...flight } = labels(member);
  const slot = 'Overhead bin at ' + route.seat.label;
  const stored = inLocker(walker);
  const p = stored ? storagePoint(cabinOf(plane.type), route.seat) : { ...walker, h: walker.h + 0.5 };
  return {
    ...inWorld(plane, p), ...flight, id, kind: 'carry-on', kindLabel: 'Personal carry-on bag',
    tagLabel: 'Carry-on · ' + route.seat.label, ownerSerial: party.serial, ownerLabel: roleLabel + ' #' + party.serial,
    now: stored ? 'Stowed above row ' + route.seat.row
      : checkingRow(walker) ? 'Beside owner at row ' + route.seat.row
      : atBin !== undefined ? inbound ? 'Being taken down' : 'Being stowed' : 'With owner in aisle',
    headingTo: inbound ? 'Jet bridge at ' + plane.visit.stand : slot,
    handler: stored ? null : 'Owner', handlerSerial: stored ? null : party.serial,
  };
}
