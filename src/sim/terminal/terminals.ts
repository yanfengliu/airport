// Everyone in the terminals: passengers from the flight book, the queues they pass through, the
// bags they check and collect, the shops they spend in, and the staff who serve them.
//
// A travel party walks as one: a person in the people store with a size. Departing parties reach
// the airport some time before their flight, by car to the curb, from a garage, by AirTrain or by
// BART; check bags if they have any; queue at their concourse's checkpoint; spend time in the
// shops if there is time; wait at their gate and board when it is their turn. Arriving parties
// come off the aircraft, clear customs if they flew from abroad, collect their bags and leave.
// The terminals count people off and on each flight and close its doors; a party not at the gate
// by then has missed the flight and goes home.

import { BaggageRamp, nextFlight, type BagRoomSite, type Offload, type OutboundBagCounts } from './baggage-ramp.ts';
import { BaggageClaim } from './baggage-claim.ts';
import { BaggageLogistics, type BaggageWorkerInspection } from './baggage-logistics.ts';
import { buildBaggageNetwork, reconnectBaggage } from '../../shared/baggage-network.ts';
import { CABIN_CLASS_LABEL, cabinOf } from '../../shared/cabin.ts';
import {
  bagKindOf,
  clockAt,
  decodeCarryOnKey,
  describeClaimStage,
  describeRampStage,
  formatFlightBrief,
  STAFF_ROLE_LABELS,
  type BagInspection,
  type CaseOwnerRecord,
  type FlightBaggageSummary,
  type InspectedBagLink,
  type PersonInspection,
} from './inspect.ts';
import { PICKUP_RADIUS } from './claim-clearance.ts';
import { receivingCells } from './claim-vestibule.ts';
import { waitingStrip, ClaimLine, claimStances, type ClaimStance } from './baggage-stands.ts';
import type { AreaKind, IndoorFloor, IndoorWall, Layout, PolygonData, Stand } from '../../shared/layout.ts';
import { eachInTheWay, floorsIn } from '../../shared/storeys.ts';
import { closePassengerDoors, departureClosed, NOT_YET, type FlightBook, type Visit } from '../airside/flights.ts';
import { CONFIG } from '../config.ts';
import { loadAt, onTakeaway, sinceSetDown, type CheckinLoad, type DeskReceipt } from './checkin-load.ts';
import { AIRCRAFT, AIRLINES, AIRLINE_BY_CODE, DESTINATIONS } from '../fleet.ts';
import type { Rng } from '../rng.ts';
import { Concessions, tradingHours, type ConcessionSummary } from './concessions.ts';
import { Checkouts, type CheckoutSummary, type Order } from './checkouts.ts';
import { shopCounter, staffDoor, type ShopCounter } from './shop-counter.ts';
import { BOOTH_FROM_PASSENGER, boothAcross, BRANDS, DESK_FROM_PASSENGER, EDGE, LANE, SIZE, buildFittings, InnerWalls, insidePolygon, keptRooms, orient, outsideTheWalls, readerAt, roomOpenings, roomWalls, seatSolids, withinAny, type Fitting, type Fittings, type SeatKind } from './fittings.ts';
import { postAt, staffWay, type Floor, type Point, type StaffWay } from './staff-doors.ts';
import { AISLE, BELT, JOB, SPOT, atBelt, documentsStop, laneSpot, postOf as lanePost, screeningWays, wayIndex, wayOut, type Lane } from './screening.ts';
import { cellBeside, linkNear, type Link } from './staff-commutes.ts';
import { STRAIGHT, UNREACHABLE } from '../behaviour/walking/grid.ts';
import { arrivalStart, holdroomForStand } from './passenger-halls.ts';
import { PassengerBridges, type ParkedAircraft, type Passage } from './passenger-bridges.ts';
import { cabinExit, nextParty, type CabinExit } from './cabin-exit.ts';
import { arrivingGroups, BoardingCabin, LandingCabin, type LandingParty } from './cabin-traffic.ts';
import { seatOrder } from './cabin-route.ts';
import { cabinBag, cabinMember, cabinPerson } from './cabin-inspect.ts';
import { ACT, BRIDGE_FLOW, CURB_FLOW, DOING, People, POSE, ROLE, STEP, STEPS, type CurbAction, type CurbWaypoint, type PathVertex } from './people.ts';
import { arrivalEnvelope } from './arrival-envelope.ts';
import { CurbWalks } from './curb-walk.ts';
import { GarageWalks, type GarageDepartingRider, type GarageElevatorIn, type GarageElevatorOut } from './garage-walk.ts';
import type { RoadSim } from '../roads/roads.ts';
import { FLOOR, WALL_THROUGH, buildTerminalPlan, reconnectPlan, type Place, type PlaceKind, type TerminalPlan } from './plan.ts';
import { LANE_WIDTH, LINE_GAP, lanesFor, ROPE_FOOT, ROUND_OUT, ServiceQueue, TURN_IN, wayToServer, wayFromServer, type Server, type ServerAt } from './queue.ts';
import { Obstacles, Solids } from '../behaviour/walking/obstacles.ts';
import { PierClearance } from '../behaviour/walking/piers.ts';
import { WaysRound } from '../behaviour/walking/ways-round.ts';
import { Facility } from '../behaviour/lines/facility.ts';
import { sweep } from '../behaviour/baggage/unclaimed.ts';
import { bagFliesAlone } from '../behaviour/baggage/match.ts';
import { oddItem, oddLater } from '../behaviour/baggage/odd-size.ts';
import { exitTime, liftedOff, liftTimes, referral, searchTime, type Look } from '../behaviour/baggage/customs.ts';
import { CUSTOMS, ROOM_COLLECT, ROOM_DOOR, ROOM_LOAD, roomBench, roomWait, wallsWithDoors, type CustomsExit } from './customs-exit.ts';
import { oddCaseId } from '../../shared/odd-size.ts';
import { viaductColumns } from '../../shared/piers.ts';
import { stayFor } from '../behaviour/time/keeping.ts';
import type { BaggageService } from './baggage-office.ts';
import { meanService, serviceTime } from '../behaviour/lines/service.ts';
import { countersFor, openHeld, openNext, spreadOrder, type HeldOpen } from '../behaviour/lines/staffing.ts';
import { newWaits, recordWait, type WaitStats } from '../behaviour/lines/waits.ts';
import { crewTours } from '../behaviour/work/crews.ts';
import { nearestFree } from '../behaviour/work/dispatch.ts';
import { breaksOf, type Break } from '../behaviour/work/breaks.ts';
import { keepPosts, shiftCount, shiftDue, shiftStart, worked, type Duty, type Held, type Released } from '../behaviour/work/shifts.ts';
import { wanderTo } from '../behaviour/work/wander.ts';
import { showUp } from '../behaviour/arrivals/show-up.ts';
import { DAY, hourIndex, hourOfDay } from '../behaviour/time/day.ts';
import { galleryDoors, type GalleryDoor } from './gallery-doors.ts';
import { openWhereCrossed, type FloorArea } from './doorways.ts';
import type { Stop, Train, Transit, TransitRoute } from '../transit/trains.ts';
import { AirTrainPassengers, type Rider } from './airtrain.ts';

/**
 * Points round a security lane's furniture, metres along the way through and across it from its
 * server: the bins, the x-ray belt and the scanner or arch, each a few centimetres inside its edges
 * and no more than a metre apart (see src/sim/terminal/fittings.ts: checkpoint, LANE, SIZE).
 */
const LANE_POINTS: readonly (readonly [number, number])[] = (
  [
    [-1.75, LANE.belt, SIZE.bins[1] / 2, SIZE.bins[0] / 2],
    [LANE.beltAlong, LANE.belt, SIZE.xray[0] / 2, SIZE.xray[1] / 2],
    [LANE.scannerAlong, LANE.scanner, Math.max(SIZE.scanner[1], SIZE.arch[1]) / 2, Math.max(SIZE.scanner[0], SIZE.arch[0]) / 2],
    // The stand where documents are looked at, and where the officers at it and past the scanner stand, a body each.
    [LANE.standAlong, LANE.stand, SIZE.idstand[0] / 2, SIZE.idstand[1] / 2],
    [SPOT.documentsOfficer[0], SPOT.documentsOfficer[1], 0.3, 0.3],
    [SPOT.scanOfficer[0], SPOT.scanOfficer[1], 0.3, 0.3],
  ] as const
).flatMap(([a, c, ha, hc]) => {
  const [ea, ec] = [ha - 0.05, hc - 0.05];
  const [na, nc] = [Math.max(1, Math.ceil(2 * ea)), Math.max(1, Math.ceil(2 * ec))];
  const points: [number, number][] = [];
  for (let i = 0; i <= na; i += 1) for (let j = 0; j <= nc; j += 1) if (i === 0 || i === na || j === 0 || j === nc) points.push([a - ea + (2 * ea * i) / na, c - ec + (2 * ec * j) / nc]);
  return points;
});

/** The middle of a security lane's furniture from its server, along and across, and its half length and width. */
const LANE_MIDDLE = [(LANE_POINTS.reduce((m, p) => Math.min(m, p[0]), Infinity) + LANE_POINTS.reduce((m, p) => Math.max(m, p[0]), -Infinity)) / 2, (LANE_POINTS.reduce((m, p) => Math.min(m, p[1]), Infinity) + LANE_POINTS.reduce((m, p) => Math.max(m, p[1]), -Infinity)) / 2] as const;
const LANE_HALF = [(LANE_POINTS.reduce((m, p) => Math.max(m, p[0]), -Infinity) - LANE_POINTS.reduce((m, p) => Math.min(m, p[0]), Infinity)) / 2, (LANE_POINTS.reduce((m, p) => Math.max(m, p[1]), -Infinity) - LANE_POINTS.reduce((m, p) => Math.min(m, p[1]), Infinity)) / 2] as const;

/** Metres behind a security lane's server its mouth is: behind the bins, a body's width clear of them. */
const LANE_MOUTH = 1.75 + SIZE.bins[1] / 2 + 0.35;

/** Metres at most an exit its gates reach only through something is moved to one they reach through nothing (`clearExit`). */
const EXIT_MOVE = 30;

/** Most walkers at once: parties and staff. */
export const CAPACITY = 40_000;
/** How far ahead departing parties are planned, seconds. */
const LOOKAHEAD = 5 * 3600;
/** Seconds between the slower decisions: who arrives, which lanes are open, whose doors close. */
const HOUSEKEEPING = 5;
/** Places of customs' line for its desks between those walked to: a party joining it walks to the first at or behind its end, and along it a few places at a time. */
const LINE_STRIDE = 6;
/** At a mid-day start, travellers who came more than this many seconds before are through security. */
const WARM_THROUGH = 2400;

/** The same party keeps its cabin cases whether it starts at the curb or
 * has already reached the gate when a morning game opens. */
function cabinCases(serial: number, size: number, checked: number): number {
  return !checked && (serial & 3) !== 0 ? Math.min(size, 1 + (serial & 1)) : 0;
}

const { shiftsFrom: SHIFTS_FROM, shiftHours: SHIFT_HOURS, cleaners: CLEANERS, wander: WANDER, early: EARLY, pace: STAFF_PACE, longest: LONGEST_COMMUTE } = CONFIG.staff;
/** The ways into the building staff come to work by, with their weights. */
const COME_BY = CONFIG.staff.comeBy as [PlaceKind, number][];
const BREAKS = CONFIG.staff.breaks;
/** Metres from a door on the arrivals level within which staff go down to it from the departures level. */
const STAIRS_REACH = 200;
/** Metres from a staff door standing off its floor's walking grid within which a cell of the grid it is walked to from may be. */
const DOOR_REACH = 5;
const { staffing: STAFFING, service: SERVICE, night: NIGHT } = CONFIG.lines;
const SHOW_UP = CONFIG.travellers.showUp;
/** Metres from its gate within which a party can be boarding that gate's flight. */
const GATE_REACH = 60;
/** Metres between servers, by the kind of place: see queueAt. */
const SPACING: Partial<Record<PlaceKind, number>> = { checkin: 2.0, checkpoint: 3.0, customs: 1.8, holdroom: 1.6 };
/**
 * A gate's doorstep, metres: straight back from its door past its readers, which stand about a
 * metre in from the glass, and the aisle before them (2 m), where its people walk from the head of
 * its line to be scanned; and to either side of the door's middle as far as a lane's ropes. Another
 * line keeps `LINE_GAP` from it, as from a line's ropes. Kept deeper, for the shortest of lines, or
 * as wide as a line moved to one side of the readers, the doorsteps of the gates at the end of pier
 * A took in each other's doors, which are 3.4 and 5.6 m apart.
 */
const DOORSTEP = { depth: 3, halfW: LANE_WIDTH / 2 };
/** Metres between two gates' doors within which their lines are laid out together (`linesInOrder`). */
const GATE_CLUSTER = 10;
/** A gate's line: two readers at the door, and people one behind another in a single lane. */
const GATE_LINE = { servers: 2, length: 14, width: LANE_WIDTH };
/** The four ways a line may face from where it would: as it would, about, and to either side. */
const TURNS = [0, Math.PI, Math.PI / 2, -Math.PI / 2] as const;
/**
 * The room a server's desk, booth or reader takes up with whoever works it, from where the
 * passenger stands at it, metres: its middle along the line's heading and across it (to the left),
 * and half its length and width. A check-in desk stands from the passenger back to the airline's
 * wall behind its agent, half a metre to the passenger's right; a passport booth behind each pair
 * of windows, with the gaps either side of it to the next (across from the booth's middle, which
 * stands beside its server: `boothAcross`); a gate's reader beside the lane, by the door.
 */
const SERVER_ROOM: Partial<Record<PlaceKind, { along: number; across: number; halfL: number; halfW: number }>> = {
  checkin: { along: (DESK_FROM_PASSENGER + SIZE.desk[1] / 2 + 0.35 - 0.3) / 2, across: -0.5, halfL: (DESK_FROM_PASSENGER + SIZE.desk[1] / 2 + 0.35 + 0.3) / 2, halfW: SIZE.desk[0] / 2 },
  customs: { along: (BOOTH_FROM_PASSENGER + SIZE.booth[1] / 2 - 0.3) / 2, across: 0, halfL: (BOOTH_FROM_PASSENGER + SIZE.booth[1] / 2 + 0.3) / 2, halfW: SIZE.booth[0] / 2 + (SPACING.customs ?? 0) / 2 },
  holdroom: { along: -0.35, across: 0, halfL: 0.85, halfW: 0.95 },
};
/** How far from a checkpoint the screened may step across to the concourse's floor, metres: its widest bank of lanes and then some. */
const CHECKPOINT_REACH = 80;
/** Metres past the far end of a gate's ropes that a walk to the gate ends: where its boarding line is joined (`gateField`). */
const GATE_SHORT = 2.5;

const EVENT = { airside: 1, board: 2, atClaim: 3, leave: 4, shop: 5, roam: 6, aboard: 7, atGate: 8, atShop: 9, enterBridge: 10, pickup: 11, atRestroom: 12, stallDone: 13, washed: 14, restroomGiveUp: 15, janitorAt: 16, janitorCheck: 17, janitorMore: 18, atMachines: 19, ticketDone: 20, ticketGiveUp: 21, outOfRestroom: 22, atPost: 23, atDoor: 24, atService: 25, reported: 26, penDrop: 27, atDesks: 28, deskDone: 29, atRoom: 30, atLoad: 31, atBeltEnd: 32, inspected: 33, atRoomPlace: 34, exitCurb: 35, atKiosk: 36, kioskDone: 37, kioskGiveUp: 38, exitGarage: 39, policeThere: 40, released: 41, atTill: 42, tender: 43, paid: 44, leaveShop: 45 } as const;
/** Boarding is called in this many groups (Group 1 First Class through Group 9), over this share of the boarding window. */
const BOARDING_GROUPS = CONFIG.turnaround.boardingGroups;
const GROUPS_OVER = 0.5;

/** Leave time to walk to the gate and board even when the cabin was released late. */
export function boardingGroupDelay(visit: Visit, openedAt: number, rng: Rng, group?: number): number {
  const normalWindow = (CONFIG.turnaround.boardingStarts[AIRCRAFT[visit.rotation.type].body] - CONFIG.turnaround.doorsClose) * 60;
  const timeLeft = visit.etd - CONFIG.turnaround.doorsClose * 60 - openedAt;
  const interval = GROUPS_OVER * Math.max(0, Math.min(normalWindow, timeLeft)) / BOARDING_GROUPS;
  const slot = group !== undefined ? Math.max(0, Math.min(BOARDING_GROUPS - 1, group - 1)) : rng.int(BOARDING_GROUPS);
  return Math.floor(slot * interval + rng.range(0, Math.min(35, interval)));
}

/** Suitcases drawn with a party at most. */
const LUGGAGE_SHOWN = 4;
/** How long a check-in's bag drop is remembered, for the bags riding its belt, seconds. */
const DROPS_KEPT = 150;
/** A gate's travellers may sit at the seats of other gates this close, metres. */
const NEAR_SEATS = 30;

/** Furniture a walker goes round, as round a wall: everything that stands on the floor but the seats, and the body scanners and arches a lane takes people through. */
const WALKED_ROUND = new Set(['desk', 'kiosk', 'xray', 'bins', 'booth', 'podium', 'reader', 'shelf', 'gondola', 'till', 'newsstand', 'counter', 'kitchen', 'table', 'lowtable', 'plant', 'bin', 'trolleys', 'atm', 'bottlefiller', 'sink', 'stall', 'screen', 'servicedesk', 'exitdesk', 'bench', 'waitingSeats', 'packingTable', 'workstation', 'idstand']);
/** Furniture with an open front, its sides and back walls to walkers but not its front: a toilet stall, whose door its user goes in by. */
const OPEN_FRONT = new Set(['stall']);

/** Half a body's width, metres: how far a spot someone stands at keeps off the walls. */
const BODY = 0.25;
/** How far from furniture and seats a place in a line's file or the crowd past it keeps, metres: a body's half width and a little. */
const STAND_CLEAR = 0.3;

/** The corners of a piece of furniture, in turn round it; the side from the second to the third is its front. */
/** A script cut to what one holds (`STEPS`): past that, gone from behind the last door it goes behind before then, or from where it is cut. */
function withinScript(steps: number[]): number[] {
  if (steps.length / 2 <= STEPS) return steps;
  for (let i = (STEPS - 2) * 2; i >= 0; i -= 2) if (steps[i] === STEP.away) return [...steps.slice(0, i + 2), STEP.leave, 0];
  return [...steps.slice(0, (STEPS - 1) * 2), STEP.leave, 0];
}

function cornersOf(f: Pick<Fitting, 'x' | 'y' | 'heading' | 'length' | 'width'>): [number, number][] {
  const [ux, uy] = [Math.cos(f.heading), Math.sin(f.heading)];
  const [a, b] = [f.length / 2, f.width / 2];
  return [[a, b], [a, -b], [-a, -b], [-a, b]].map(([p, q]) => [f.x + ux * p - uy * q, f.y + uy * p + ux * q]);
}

/**
 * Where each of a row of counters stands along it, metres from the first, along the way from the
 * first to the one farthest from it: a checkpoint's lanes stand in a row, with a gap in it at E.
 */
function alongRow(row: readonly { x: number; y: number }[]): number[] {
  if (!row.length) return [];
  const [x0, y0] = [row[0].x, row[0].y];
  let [ux, uy, far] = [0, 0, 0];
  for (const c of row) {
    const d = Math.hypot(c.x - x0, c.y - y0);
    if (d > far) [ux, uy, far] = [(c.x - x0) / d, (c.y - y0) / d, d];
  }
  return row.map((c) => (c.x - x0) * ux + (c.y - y0) * uy);
}

/** Whether a point is under a piece of furniture. */
function under(f: Fitting, x: number, y: number): boolean {
  const [c, s] = [Math.cos(f.heading), Math.sin(f.heading)];
  return Math.abs((x - f.x) * c + (y - f.y) * s) < f.length / 2 && Math.abs(-(x - f.x) * s + (y - f.y) * c) < f.width / 2;
}

/** A rectangle on the floor: its middle, the way its length runs and its half sizes. */
interface FloorRect {
  x: number;
  y: number;
  heading: number;
  halfL: number;
  halfW: number;
}

/**
 * A rectangle of floor with the way it runs as a unit vector, worked out once: whether a place is
 * in one is asked of every desk row and every line's area, for every place the file past a line's
 * ropes is traced through, and working the vector out each time was a sixth of a day's run.
 */
type Turned<T extends FloorRect = FloorRect> = T & { ux: number; uy: number };
const turned = <T extends FloorRect>(r: T): Turned<T> => ({ ...r, ux: Math.cos(r.heading), uy: Math.sin(r.heading) });
const holds = (r: Turned, x: number, y: number): boolean => Math.abs((x - r.x) * r.ux + (y - r.y) * r.uy) <= r.halfL && Math.abs(-(x - r.x) * r.uy + (y - r.y) * r.ux) <= r.halfW;
/** Whether the straight way from (ax, ay) to (bx, by) runs into a rectangle, along its edges aside. */
const runsInto = (r: Turned, ax: number, ay: number, bx: number, by: number): boolean => {
  // In the rectangle's own frame, the part of the way between each pair of its sides.
  const [pa, qa] = [(ax - r.x) * r.ux + (ay - r.y) * r.uy, -(ax - r.x) * r.uy + (ay - r.y) * r.ux];
  const [pb, qb] = [(bx - r.x) * r.ux + (by - r.y) * r.uy, -(bx - r.x) * r.uy + (by - r.y) * r.ux];
  let [t0, t1] = [0, 1];
  for (const [start, run, half] of [[pa, pb - pa, r.halfL], [qa, qb - qa, r.halfW]]) {
    if (Math.abs(run) < 1e-12) {
      if (Math.abs(start) >= half - 1e-6) return false;
      continue;
    }
    const [e0, e1] = [(-half - start) / run, (half - start) / run];
    t0 = Math.max(t0, Math.min(e0, e1));
    t1 = Math.min(t1, Math.max(e0, e1));
    if (t1 - t0 <= 1e-9) return false;
  }
  return true;
};

/** The ways to a line's servers from its head, and from them once served, as legs x, y to x, y. */
const servingWays = (queue: ServiceQueue): number[][] => queue.servers.flatMap((s) => [...wayToServer(queue, s), ...wayFromServer(s)]);

/** A place's servers and the line waiting for them, as laid out (see Terminals.layOutLine). */
interface LaidLine {
  /** The way the line faces, toward its servers. */
  heading: number;
  /** Servers the place was to have; `front` has those that fit. */
  wanted: number;
  front: ServerAt[];
  /** How many of `front` the head of the line reaches without passing a wall. */
  reached: number;
  area: { x: number; y: number; length: number; width: number; heading: number };
  /** The place's own desk rows or lanes, for other lines to keep out of. */
  ownRows: FloorRect[];
  /** Where the line past the ropes may stand. */
  tail: (x: number, y: number) => boolean;
}

/**
 * The places with lines, in the order their lines are laid out: as the plan has them, but for gates
 * whose doors stand within `GATE_CLUSTER` metres of another gate's, laid out together where the first
 * of them comes, the most hemmed in first: the one whose neighbours' doors are nearest, each counting
 * by how much nearer than `GATE_CLUSTER` it is. At the end of a pier the gate in the middle has least
 * room: laid out after its neighbours, gate A13 had nowhere left (3 December).
 */
export function linesInOrder(places: readonly Place[]): Place[] {
  const lined = places.filter((p) => p.kind === 'checkpoint' || p.kind === 'checkin' || p.kind === 'customs' || p.kind === 'holdroom');
  const gates = lined.filter((p) => p.kind === 'holdroom');
  const apart = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.y - b.y);
  const near = new Map(gates.map((a) => [a.id, gates.filter((b) => b !== a && b.floor === a.floor && apart(a, b) < GATE_CLUSTER)]));
  const hemmed = new Map(gates.map((a) => [a.id, near.get(a.id)!.reduce((sum, b) => sum + GATE_CLUSTER - apart(a, b), 0)]));
  const at = new Map(lined.map((p, i) => [p.id, i]));
  const out: Place[] = [];
  const done = new Set<number>();
  for (const place of lined) {
    if (done.has(place.id)) continue;
    if (place.kind !== 'holdroom') {
      out.push(place);
      done.add(place.id);
      continue;
    }
    // The gates reached door to door from this one.
    const cluster = [place];
    for (let i = 0; i < cluster.length; i += 1) for (const b of near.get(cluster[i].id)!) if (!cluster.includes(b)) cluster.push(b);
    cluster.sort((a, b) => hemmed.get(b.id)! - hemmed.get(a.id)! || at.get(a.id)! - at.get(b.id)!);
    for (const gate of cluster) {
      out.push(gate);
      done.add(gate.id);
    }
  }
  return out;
}

/** Whether two rectangles share any floor, edges touching aside: no axis of either separates them. */
export function rectsOverlap(a: FloorRect, b: FloorRect): boolean {
  for (const h of [a.heading, a.heading + Math.PI / 2, b.heading, b.heading + Math.PI / 2]) {
    const [ux, uy] = [Math.cos(h), Math.sin(h)];
    const span = (r: FloorRect): [number, number] => {
      const c = r.x * ux + r.y * uy;
      const e = Math.abs(r.halfL * Math.cos(r.heading - h)) + Math.abs(r.halfW * Math.sin(r.heading - h));
      return [c - e, c + e];
    };
    const [a0, a1] = span(a);
    const [b0, b1] = span(b);
    if (a1 <= b0 + 1e-6 || b1 <= a0 + 1e-6) return false;
  }
  return true;
}
/** Signals from here on are stations': raised while a train stands there with its doors open. Below are flights'. */
const STATION_SIGNALS = 4096;
/** Longest a station waits for a train before its door works as a plain door again, seconds. */
const TRAIN_LONGEST = 30 * 60;
/** What a walker is, in the low bits of `people.flags`. */
const KIND = { departing: 1, arriving: 2, staff: 3 } as const;
const KIND_MASK = 3;
const INTERNATIONAL = 1 << 2;
const MISSED = 1 << 3;
/** An arriving party on its way out of the building. */
const LEAVING = 1 << 4;
/** A departing party that came in on another flight and changed here, never leaving the airside. */
const CONNECTING = 1 << 5;
/** Flag: a passenger who has started to hurry for a gate whose doors are about to close. */
const HURRIED = 1 << 6;
/** Flag: a departing party that has been to a restroom since security, and does not go again. */
const RESTROOM_DONE = 1 << 7;
/** Flag: a party that found its restroom closed or full and went on to another; it does not twice. */
const RESTROOM_ELSEWHERE = 1 << 8;
/** Flag: a member of staff who has come to their post. */
const AT_POST = 1 << 9;
/** Flag: a member of staff in by their staff door: come through it from the way in, or brought there or at the post. */
const AT_DOOR = 1 << 10;
/** Stalls and basins a janitor cleans in one round before going on to the next, so a round fits a script. */
const STALLS_A_ROUND = 6;

/** A station's ticket machines: where people use each and wait (point ids), and who uses and waits for them. */
interface MachinesState {
  way: Place;
  facility: Facility;
  spots: number[];
  waits: number[];
  waitingAt: Map<number, number>;
  /** The walk to them: to the cell nearest the middle of the places to use them. */
  field: number;
}

/** A check-in hall's self-check-in kiosks: spots facing each screen, wait spots behind, and approach field. */
interface KioskState {
  checkin: Place;
  facility: Facility;
  spots: number[];
  waits: number[];
  entry: number;
  near: number;
  waitingAt: Map<number, number>;
  field: number;
}

/** A departing curb party riding in its drop-off car until an arriving vehicle stops at that terminal's curb. */
interface PendingDropOff {
  visit: number;
  size: number;
  bags: number;
  checkin: number;
  way: number;
  building: number;
  since: number;
}

/**
 * A claim hall's baggage service office as the simulation keeps it (its layout is the fittings',
 * src/sim/terminal/baggage-office.ts): its agent's post; its counter, one served at a time, and
 * those waiting; the runner out for bags nobody took off the belts, and those they carry; and the
 * bags it holds, in the pen by spot and behind its door. Points are ids in the people's table.
 */
interface ServiceState {
  service: BaggageService;
  /** The hall, and the belts in it. */
  place: Place;
  belts: number[];
  /** Its agent's post, by key. */
  key: string;
  facility: Facility;
  customer: number;
  waits: number[];
  waitingAt: Map<number, number>;
  /** The walk to the end of its line, and to the front of the way behind its counter. */
  lineField: number;
  frontField: number;
  /** The runner's way in from the hall: in front of the end of the counter, the door, behind the counter, the pen's aisle. */
  into: number[];
  /** Where a runner stands in the pen's aisle to set down each pair of bags. */
  drops: number[];
  /** Where those wait in front of the pen for their bags to come, facing it. */
  standby: number[];
  /** The runner out, by id and serial, and the bags handed to them; -1 for none. */
  runner: number;
  runnerSerial: number;
  carrying: number[];
  /** The bags held, by spot in the pen, -1 for an empty one; and those behind its door, the pen full. */
  held: number[];
  behind: number[];
}

/**
 * Someone not aboard a flight abroad on which they checked bags, come to collect them at a baggage
 * service office: the office, the bags asked off and when they are there (NaN until known), whether
 * they are in its pen, and whether their owner stands waiting for them; their way out after; and
 * their serial, as person ids are used again.
 */
interface Collecting {
  office: ServiceState;
  offload: Offload;
  area: string;
  due: number;
  placed: boolean;
  waiting: boolean;
  serial: number;
}

/**
 * Customs at a hall's way out (src/sim/terminal/customs-exit.ts): its desks and their line, and
 * its secondary room's X-ray and benches and the line for them. Points are by their numbers in the
 * people's table; walks by their fields'.
 */
interface CustomsState {
  exit: CustomsExit;
  /** The secondary room, whose officers' posts these all are. */
  place: Place;
  desks: Facility;
  benches: Facility;
  xray: Facility;
  /** Where the party at each desk stands, and the way on past it; where those waiting for one stand, first first; and where those waved on walk to. */
  deskParty: number[];
  deskPast: number[];
  waits: number[];
  beyond: number;
  /**
   * The walks to places along the desks' line, every few places from its head and its last, by the
   * place each is to: a party walks to the first at or behind the end of the line as it sets off,
   * not to a far end of the line, nor to its head past those waiting. And the walk to the room's door.
   */
  lineFields: { at: number; field: number }[];
  roomField: number;
  door: number;
  doorOut: number;
  /** Where those waiting in the room stand, first first; the party at each bench; and where a party lifts its bags onto the X-ray and off it. */
  roomWaits: number[];
  benchParty: number[];
  load: number;
  collect: number;
  /** The ways about the room between its places (`CustomsExit.ways`), as points, by `from * roomPlaces + to`. */
  roomWays: (number[] | null)[];
  roomPlaces: number;
  /**
   * The place in the room each there is at or making for (`RoomWays`); those in its line walking to
   * their place, who are placed again once there (`EVENT.atRoomPlace`); and those of them called to
   * the X-ray or a bench meanwhile, by which, who go on to it from there.
   */
  roomPlace: Map<number, number>;
  roomMoving: Set<number>;
  calledTo: Map<number, number>;
  /** Seconds a bag takes on the X-ray's belt from where it goes on to where it stops. */
  through: number;
  /** Where each waits, by person: its place in the desks' line, or the room's. */
  waitingAt: Map<number, number>;
  roomAt: Map<number, number>;
  /** When each waiting in the room came in, by person, as a count: the room has one line for the X-ray and the benches. */
  came: Map<number, number>;
  comeCount: number;
  /** The desks in the order they are opened, nearest the head of the line first; and how many of them, and of the benches, are open, and since when as many have been needed. */
  deskOrder: number[];
  desksOpen: HeldOpen;
  benchesOpen: HeldOpen;
}

/** Looking from the queue, the first desk in the layout is on the right. */
function customsDeskId(s: CustomsState, desk: number): string {
  return s.place.area + (s.exit.desks.length - desk);
}

/**
 * A party from abroad passing customs on the way out: whether it was sent to secondary and how its
 * bags are looked at there, and how many; the desk, bench or X-ray it is at, -1 for none yet, and
 * from and until when; at the X-ray, when each bag went on its belt, and when it is lifted off the
 * far end (NaN until its owner is there), and the lift each takes.
 */
interface Clearing {
  customs: CustomsState;
  serial: number;
  /** The place in the desks' line it walked to. */
  from: number;
  look: Look | null;
  bags: number;
  station: number;
  since: number;
  until: number;
  on: number[];
  off: number[];
  lifts: number[];
}

/** A restroom with stalls: where people go in it (point ids), who uses and waits for its stalls, and its cleaning. */
interface RestroomState {
  place: Place;
  facility: Facility;
  /** In each stall, at each stall's door, at each basin, and where to wait, first first. */
  stalls: number[];
  doors: number[];
  sinks: number[];
  waits: number[];
  /** Uses of its stalls since it was last cleaned, and which of them were used. */
  uses: number;
  used: boolean[];
  /** The janitor on the way or cleaning; -1 for none. */
  janitor: number;
  cleaning: boolean;
  /** What this cleaning takes in, in order: the stalls used since the last, each by its number, then every basin, its number past the stalls'. And how far through them it has got. */
  round: number[];
  next: number;
  /** Who waits on which of its places to wait. */
  waitingAt: Map<number, number>;
  /** Who washes at each basin; -1 for nobody. */
  washing: number[];
  /** The walk to it: on the grid to a cell by its way in, then to that cell's middle (`near`); and the points just outside and just inside its way in. */
  field: number;
  near: number;
  outside: number;
  entry: number;
}

/** Travel party sizes and how often each comes. */
const PARTY: [number, number][] = [[1, 52], [2, 30], [3, 11], [4, 7]];
/** Stable across a go-around, a change of gate, and the walk into the terminal. */
const flightLook = (visit: Visit, seat: number) => (Math.imul(visit.id, 1024) + seat) >>> 0;
/** How departing parties reach the airport, and how arriving ones leave it. */
const ARRIVE_BY: [PlaceKind, number][] = [['curb', 55], ['garage', 15], ['airtrain', 18], ['bart', 12]];
const LEAVE_BY: [PlaceKind, number][] = [['pickup', 52], ['garage', 16], ['airtrain', 18], ['bart', 14]];

/** Clothes: the first palette entries are uniforms; passengers wear anything after them. */
const UNIFORM: Record<number, number> = { [ROLE.security]: 0, [ROLE.agent]: 1, [ROLE.gate]: 2, [ROLE.shop]: 3, [ROLE.cleaner]: 6, [ROLE.officer]: 8 };
const FIRST_PLAIN = 9;
const PLAIN = 18;

/** The waits kept at security, check-in and passport control: in bins of twenty seconds up to an hour, and one for longer. */
const WAIT_BINS = 181;
const WAIT_BIN = 20;

/** A party keeps this ticket through passport control, reclaim and customs.
 * Its onward flight does not control the party's movements until it is out. */
interface InternationalConnection {
  arrivalId: number;
  onward: Visit;
  desk: Place;
  lift: StaffLink;
  rebooked: boolean;
}

export interface TerminalStats {
  /** People, not parties. */
  departing: { created: number; boarded: number; missed: number; cancelled: number; placed: number; hurried: number };
  /** Unmatched travellers end their journey here when no onward flight fits. */
  arriving: { created: number; left: number; alreadyGone: number; unmatched: number };
  /**
   * Passengers starting the onward leg, counted among the departing as well.
   * Those from abroad join here only after clearing customs.
   */
  connecting: { created: number; boarded: number; missed: number };
  /** Through customs. People, except rechecked which counts physical cases. */
  internationalConnections: { booked: number; cleared: number; rechecked: number; screened: number; boarded: number; rebooked: number; missed: number; cancelled: number };
  /**
   * Departing bags: accepted cases remain pending until loaded, left behind or misrouted; a cancelled
   * flight's loaded bags are returned. Arriving bags: every one that arrives is in time collected
   * or lost; delivered counts those put on a belt.
   */
  bags: OutboundBagCounts & { arrived: number; delivered: number; collected: number; lost: number; swept: number; reported: number; handedBack: number };
  /**
   * Parties from abroad on the way out: through customs' exit, sent to secondary, of those through
   * the X-ray and opened on a bench, and the bags looked at there; parties, not people.
   */
  customsExit: { cleared: number; referred: number; xrayed: number; opened: number; bags: number };
  security: WaitStats;
  checkin: WaitStats;
  customs: WaitStats;
  /** Money spent in shops and places to eat, dollars, by boarding area or hall. */
  takings: Record<string, number>;
  /** People who came into the terminals off a train, and who left on one. */
  byTrain: { off: number; on: number };
}

interface Pending {
  at: number;
  visit: number;
  size: number;
  bags: number;
}

/** A station the trains call at with a way into the terminals. */
interface Station {
  way: Place;
  signal: number;
  /** Trains standing there with their doors open. */
  trains: Train[];
  /** Departing parties on their way here by train. */
  coming: Rider[];
  /** When a train last opened its doors here. */
  lastDoors: number;
}

/** A member of staff, by id and serial: an id given up and taken again is someone else. */
interface Hand {
  id: number;
  serial: number;
}

/** A post: the place it is at and its server there, or -1 for a shop's counter, and the role that holds it. */
interface PostOf {
  place: Place;
  server: number;
  role: number;
  /** Which of the place's staff ways the post's is, where it is not its server's: a security lane's further posts, and the police's. */
  way?: number;
  /** What its holder does there, at a checkpoint (a `JOB`): undefined for the post at the belt's end. */
  job?: number;
}

/** Someone held at a checkpoint for the police, from when their bag is opened until they are let go. */
interface HeldAside {
  serial: number;
  place: Place;
  server: number;
  /** When they were chosen, seconds on the clock. */
  since: number;
  /** What they were to do once out of the lane, and go on to when let go. */
  rest: number[];
  /** The officer called for them, and who that is; -1 before one is. */
  police: number;
  policeSerial: number;
  /** Chosen as they left the belt; standing by their opened bag for the police; led to the staff door; behind it. */
  state: 'chosen' | 'waiting' | 'led';
  /**
   * Their own pace, m/s, given back when they are let go (`forgetHeld`): they are led away at a
   * walk however fast they came (`leadAway`), and one whose flight's doors are about to close
   * while they are held runs for it only then (`hurry`).
   */
  pace: number;
  /**
   * Their flight gone while they were led away or behind the door, and whether it was called off:
   * they go home once let go (`missed`), not before.
   */
  missed?: boolean;
  /**
   * When they were led off, seconds on the clock, the pace they are led at, m/s, and their officer
   * leading them: standing until a second after they set off, walking at that pace, walking briskly
   * to be a step behind them again, or no longer kept a step behind them, there or gone on
   * (`keepEscorts`).
   */
  leading?: number;
  led?: number;
  escort?: 'standing' | 'walking' | 'brisk' | 'done';
}

/** Seconds someone held stands by their bag for an officer before they are let go: longer than any walk along a checkpoint's aisle. */
const HELD_WAIT = 240;

/** A party's things on a lane's belt: from when they were put on it, riding to its far end by `arrive`, there until `gone`. */
export interface Tray {
  person: number;
  serial: number;
  place: number;
  server: number;
  from: number;
  arrive: number;
  gone: number;
  count: number;
  /** Whether they ride on to the very end, for a bag to be opened. */
  search: boolean;
}

/** Seconds from leaving the belt that whoever is to have a bag opened takes to come to the belt's end, at the most. */
const TO_BELT_END = 18;
/** How long someone held is kept track of at the most, seconds: whatever has become of them by then, the checkpoint may hold another. */
const HELD_KEPT = CONFIG.screening.held.away[1] + 900;

/** A post's way from its staff door, as points of the people's point table, and back. */
interface PostPoints {
  door: Point;
  post: Point;
  /** The way its holder faces there, radians from east; NaN for the way they came. */
  facing: number;
  /** The points walked from the door to the post, and back to the door, by their numbers in the people's table. */
  to: number[];
  back: number[];
  /** The door's number in the people's table. */
  doorAt: number;
  /** Metres from the door along the way to the post. */
  legs: number;
}

/** A standing place on the public aisle beside something to tend. */
interface Sweep {
  x: number;
  y: number;
  cell: number;
  point?: number;
}

/** A shared staff entrance on the cleaner's beat. */
interface CleanerBase {
  route: StaffRoute;
  points: PostPoints;
  place: Place;
  stops?: Sweep[];
}

interface CleanerTour {
  start: number;
  end: number;
  setOff: number;
  base: CleanerBase;
  way: Place;
  breaks: Break[];
}

interface Cleaner extends CleanerTour {
  serial: number;
  phase: 'coming' | 'ready' | 'job' | 'rest' | 'meal' | 'leaving';
  sweep?: Sweep;
}

/** How the relief for a post's next shift comes to it: by which way into the building, null for none, and how many seconds before the shift they set off. */
interface Commute {
  shift: number;
  way: Place | null;
  lead: number;
}

/**
 * Where staff step from landside onto the walking grid of another floor on the way to a staff
 * door, and back on the way home: beside a checkpoint to airside, or down to the arrivals level.
 */
interface StaffLink {
  /** The floor stepped onto. */
  floor: number;
  /** The landside cell stepped from, the other floor's cell stepped onto, and the metres of the step. */
  cell: number;
  onCell: number;
  length: number;
  /** The walk to the step's landside cell, and the point stepped onto, by their numbers in the people's tables. */
  inField: number;
  onto: number;
  /** The walk back on the other floor to the cell stepped onto, and the point back on landside. */
  outField: number;
  back: number;
  /** Walking distances on the other floor to the cell stepped onto, tenths of a cell. */
  fromStep: Uint16Array;
}

/** A post's way in from the ways into the building: to its staff door, on the walking grid it is walked to by, stepping onto that from landside where it is another's. */
interface StaffRoute {
  floor: number;
  /** The cell the door is walked to and from, and, where the door stands off it, the cell's middle as a point's number in the people's table; -1 where the door stands in it. */
  cell: number;
  beside: number;
  link: StaffLink | null;
}

export class Terminals {
  readonly plan: TerminalPlan;
  readonly galleryDoors: ReadonlyMap<number, GalleryDoor>;
  readonly people: People;
  readonly stats: TerminalStats;
  readonly bridges: PassengerBridges;
  readonly inboundCabins = new WeakMap<Visit, LandingCabin>();
  readonly outboundCabins = new WeakMap<Visit, BoardingCabin>();
  /** Assigned boarding group (1..9) per departing party serial, matched to the cabin's group mix. */
  private readonly partyBoardingGroup = new Map<number, number>();
  /** Simulation time each visit first opened boarding, so late-arriving Group 4–9 passengers still wait for their group call. */
  private readonly boardingOpenedAt = new Map<number, number>();
  private parked?: ParkedAircraft;
  private readonly settling = new Set<BoardingCabin>();
  /** Checkpoints closed, by place id, and where each boarding area's travellers go instead. */
  readonly closedCheckpoints = new Set<number>();
  /** How many came down from the landside floor to the arrivals floor with no way down to where they were going (`TerminalPlan.downFrom`), and so came down where they stood, cut off from it. */
  noWayDown = 0;
  private readonly divertedTo = new Map<string, Place>();
  /** What the terminals did that the operations log shows. */
  readonly events: { time: number; kind: string; text: string }[] = [];
  private readonly ramp: BaggageRamp;
  private readonly reclaim: BaggageClaim;
  /** Physical SFO BHS conveyors, screening/make-up halls, live apron tug trains and baggage personnel. */
  readonly baggageLogistics: BaggageLogistics;
  private readonly claimStances: ClaimStance[][];
  private readonly claimLines: ClaimLine[];
  private readonly claimFields = new Map<number, number>();
  private readonly pickupSpot = new Map<number, {person:number; stance:ClaimStance}>();
  /** Per arriving flight being deplaned: the flights its connecting passengers may change to. */
  private readonly onwardChoices = new Map<number, Visit[]>();
  /** A seat stays assigned on its visit even after its traveller leaves the floor. */
  private readonly connectionSeats = new WeakMap<Visit, number>();
  /** A walker's serial survives the change of flight and cannot be reused. */
  private readonly internationalConnections = new Map<number, InternationalConnection>();
  /** Queues by place: check-in halls, checkpoints, customs, gates. */
  readonly queues = new Map<number, ServiceQueue>();
  private readonly queueId = new Map<number, number>();
  private readonly placeByQueue: Place[] = [];
  private readonly book: FlightBook;
  private readonly rng: Rng;
  private readonly screenRng: Rng;
  private readonly transferRng: Rng;
  private readonly connectionRng: Rng;
  private readonly layout: Layout;
  private readonly fieldId = new Map<number, number>();
  private readonly pointsAround = new Map<number, number[]>();
  private readonly holdroomOfStand = new Map<string, Place>();
  private readonly standAt = new Map<string, Stand>();
  /** Where someone can stand at each place clear of its furniture, by place id (see freeSpot). */
  private readonly freeSpots = new Map<number, [number, number]>();
  private readonly freePoints = new Map<number, number>();
  /** The walls inside, the map's and round the rooms closed to travellers: no line or lane stands across one. */
  private innerWalls: InnerWalls;
  /** Whether a point stands within the terminals' walls, as drawn. */
  private withinWalls: (x: number, y: number) => boolean;
  private readonly nearShops = new Map<number, { shop: Place; dist: number }[]>();
  private shops: Place[];
  private readonly concessions: Concessions;
  private readonly checkouts: Checkouts;
  private readonly pending: Pending[] = [];
  private pendingAt = 0;
  private readonly planned = new Set<number>();
  /** Departing parties of each visit that have not boarded. */
  private readonly partiesOf = new Map<number, Set<number>>();
  /** Each party knows its own gate until it sees a change. Only revisit
   * the list when the sign changes or the next party is due to move. */
  private readonly gatePlans = new WeakMap<Visit, {
    posted: Place; next: number;
    parties: Map<number, { serial: number; gate: Place; notice: number; moved: boolean }>;
  }>();
  private readonly deplaning = new Map<number, CabinExit>();
  private readonly boarding = new Set<number>();
  /** The posts held, by key: a place's id and server, or a shop's. */
  private readonly posts = new Map<string, Held<Hand>>();
  /** Every post ever wanted, by key, with its place, server and role. */
  private readonly postOf = new Map<string, PostOf>();
  /** Each place's staff door and ways, and each post's ways as points, made when first wanted. */
  private readonly staffWays = new Map<number, StaffWay>();
  /** What each checkpoint's staff ways were laid clear of, by place: for the walks its police make on the day. */
  private readonly staffFloors = new Map<number, Floor>();
  /** The walks to someone held at a lane and away with them, by place and lane, worked out once: null where no clear walk is. */
  private readonly heldWays = new Map<number, { police: number[]; away: number[] } | null>();
  /** Until when a bag is being opened at the end of each security lane's belt, by place and lane. */
  private readonly searchUntil = new Map<number, number>();
  /** Those held at a checkpoint for the police, by person; and who is, at each checkpoint, one at a time. */
  private readonly held = new Map<number, HeldAside>();
  private readonly holding = new Map<number, number>();
  /** What rides the security lanes' belts, and each party's, by person. */
  private trays: Tray[] = [];
  private readonly trayBy = new Map<number, Tray>();
  /** How many have been gone over with a wand, had a bag opened, and been held, since the start. */
  readonly screened = { wanded: 0, searched: 0, held: 0, released: 0 };
  /** The officers out from their posts for someone held, from when they are called until they are back: by person, who that is. */
  private readonly out = new Map<number, number>();
  /** The officers let go from their posts while out for someone held, who see it through and then go: by person, who that is, the post and the steps on from behind the door. */
  private readonly offAfterHold = new Map<number, { serial: number; key: string; home: number[] }>();
  private readonly postPoints = new Map<string, PostPoints>();
  /** The post each member of staff was brought for, by person, until let go from it. */
  private readonly staffPost = new Map<number, string>();
  /** A walk out lasts longer than the assignment. The shift belongs to the outgoing worker, even after a relief takes the post. */
  private readonly leavingPost = new Map<number, { serial: number; key: string; shift: number; why: Released }>();
  /** Per post, how its relief for the next shift comes, drawn when first needed. */
  private readonly commutes = new Map<string, Commute>();
  /** Per post, its way in from the ways into the building; null where there is none and staff come from the door. */
  private readonly routes = new Map<string, StaffRoute | null>();
  /** Where staff step onto another floor's grid: beside each checkpoint, by its place id, and down to each door on the arrivals level, by its cell. */
  private readonly links = new Map<string, StaffLink | null>();
  /** The walk to each staff door, by floor and cell, as a field's number in the people's table. */
  private readonly doorFields = new Map<string, number>();
  /** The way into the building each member of staff came by and goes home by, as a place id; -1 for one who started at their door or post. */
  private readonly homeWay = new Int32Array(CAPACITY).fill(-1);
  /** Choices of how staff come to work, apart from the rest so that the rest stay as they were. */
  private readonly commuteRng: Rng;
  /** When each holder's breaks come, apart from the rest so that the rest stay as they were. */
  private readonly breakRng: Rng;
  /** The furniture: desks, lanes, seats, shelves, tables, carousels. */
  readonly fittings: Fittings;
  /** Who holds each seat, by person; a seat is free once its holder has gone or got up. */
  private readonly seatHolder: Int32Array;
  /** The furniture and seats walkers go round, by floor, as the rectangles they are: where nobody is put to stand. */
  private readonly solids = [new Solids(), new Solids(), new Solids()];
  /** Each restroom with stalls, by place id: its stalls and who uses and waits for them, and its cleaning. */
  private readonly restrooms = new Map<number, RestroomState>();
  /** The restroom each janitor is on the way to or cleaning, by person. */
  private readonly janitorOf = new Map<number, number>();
  /** Choices about restrooms, apart from the rest so that the rest stay as they were. */
  private readonly restroomRng: Rng;
  /** The way last shown of someone (`plannedPath`), kept while nothing has happened since: who, and as of when. */
  private pathShown: { person: number; serial: number; now: number; path: readonly PathVertex[] } | null = null;
  /** Each station's ticket machines, by the place id of its way in. */
  private readonly machines = new Map<number, MachinesState>();
  /** The way in to the station each person buying a ticket is going on to; -1 for none. */
  private readonly ticketWay = new Int16Array(CAPACITY).fill(-1);
  private readonly ticketRng: Rng;
  /** Each check-in hall's self-check-in kiosks, by check-in place id. */
  private readonly kiosks = new Map<number, KioskState>();
  /** Check-in place id of the kiosk bank a departing party is visiting, and its bag-drop check-in id after; -1 for none. */
  private readonly kioskPlace = new Int16Array(CAPACITY).fill(-1);
  private readonly kioskNextCheckin = new Int16Array(CAPACITY).fill(-1);
  private readonly kioskRng: Rng;
  readonly kioskStats = { used: 0 };
  /** Each claim hall's baggage service office, and by the hall's place id. */
  private readonly services: ServiceState[] = [];
  private readonly serviceOfHall = new Map<number, ServiceState>();
  /** The belt of the odd-size claim that takes a claim hall's odd-size items, by the hall's place id; and the hall an odd-size claim takes them for, by its place id. */
  private readonly oddBeltOf = new Map<number, number>();
  private readonly hallOfOddClaim = new Map<number, number>();
  /** The office each runner is out for, and each traveller is reporting a bag at, by person. */
  private readonly runnerOf = new Map<number, ServiceState>();
  private readonly reportAt = new Map<number, ServiceState>();
  /** Choices about the baggage service, apart from the rest so that the rest stay as they were. */
  private readonly serviceRng: Rng;
  /** Customs at the way out of each hall arrivals from abroad leave by, by the boarding area whose customs it is. */
  private readonly customsOf = new Map<string, CustomsState>();
  /** Parties from abroad still to pass customs on the way out, by person: their serial, and the boarding area whose customs took them in. */
  private readonly fromAbroad = new Map<number, { serial: number; area: string }>();
  /** Those passing customs on the way out, by person. */
  private readonly clearing = new Map<number, Clearing>();
  /** Choices at customs, apart from the rest so that the rest stay as they were. */
  private readonly customsRng: Rng;
  /** Each departing party's checked bags, by flight and then party: their ids, and its serial, until the flight's doors close. */
  private readonly checkedOf = new Map<number, Map<number, { serial: number; ids: number[] }>>();
  /** Those come to an office for their bags taken off a flight abroad, by person, until they have them. */
  private readonly collecting = new Map<number, Collecting>();
  /** Bags handed back at an office, by the serial of the party they were handed to: when, and which. */
  private readonly handedBack = new Map<number, { at: number; ids: readonly number[] }>();
  /** Who loses track of the time, apart from the rest so that the rest stay as they were. */
  private readonly lingerRng: Rng;
  private readonly oddRng: Rng;
  private readonly shopRng: Rng;
  private readonly aislePoints = new Map<number, number[]>();
  private readonly counters = new Map<number, ShopCounter>();
  /** The first point in each line is where the party pays. */
  private readonly tillPoints = new Map<number, number[]>();
  private readonly receipts = new Map<number, { serial: number; items: { shop: number; kind: 'food' | 'shop'; cents: number; method: Order['method']; time: number }[] }>();
  private readonly shopPlans = new Map<number, {
    serial: number;
    wants: ('food' | 'shop' | 'browse' | 'lounge')[];
    currentIntent: 'food' | 'shop' | 'browse' | 'lounge' | null;
    budget: number;
    boughtFood: boolean;
    boughtShop: boolean;
  }>();
  /** Mapped shops, cafés, lounges and restrooms on each floor, which gate lines and concourse fixtures keep clear of. */
  private readonly mappedRooms: { kind: AreaKind; poly: PolygonData; box: [number, number, number, number] }[][] = [[], [], []];
  /** Rows of check-in desks placed so far, for the next hall's to keep clear of. */
  private readonly deskRows: Turned<FloorRect & { owner: number }>[] = [];
  private deskGrid: Map<number, Turned<FloorRect & { owner: number }>[]> | null = null;
  /**
   * Where each line already laid out waits, as a rectangle like a desk row's, `ropeHalfW` from its
   * middle to its outer ropes (its lanes may not fill it); on its place's floor.
   */
  private readonly lineAreas: Turned<FloorRect & { floor: number; ropeHalfW: number }>[] = [];
  private lineAreaGrid: Map<number, number[]> | null = null;
  /**
   * The floor right behind each gate's door, kept for that gate's own line (`DOORSTEP`): no other
   * line stands on it, nor beside it with no way between. At the end of a pier, where gates' doors
   * are a few metres apart, lines laid out one by one took it: gate A11's ran across A14's door, and
   * A14's then into A11's (3 December).
   */
  private readonly doorsteps: (FloorRect & { owner: number; floor: number })[] = [];
  /** The ways to and from the servers of each line laid out, as legs x, y to x, y (`wayToServer`, `wayFromServer`), on its place's floor. */
  private readonly lineWays: { floor: number; legs: number[][] }[] = [];
  /** Seat groups each place's people may use, worked out the first time they are needed. */
  private readonly nearSeats = new Map<number, number[]>();
  /** Walks to where each queue is joined, by place id. */
  /** Entry ways to each line's entrance, cached by place id. */
  private readonly entryWays = new Map<number, number[]>();
  /** Airside-to-sterile-corridor handoff steps for international gates, cached by holdroom id. */
  private readonly sterileWays = new Map<number, number[]>();
  private readonly airsideFieldId = new Map<number, number>();
  private readonly gateFieldId = new Map<number, number>();
  /** Bags dropped at check-in: the time, the place, the desk and how many, four numbers each. */
  private readonly dropped: number[] = [];
  private readonly checkinCases: DeskReceipt[] = [];
  /** Read-only ownership & provenance index for entity inspection: caseId -> owner/flight metadata. */
  private readonly caseOwners = new Map<number, CaseOwnerRecord>();
  /** Read-only reverse index for entity inspection: owner serial -> checked/arriving caseIds. */
  private readonly ownedBySerial = new Map<number, number[]>();
  /**
   * The cases of `caseOwners` in the order their records were given the time they hold, the case and
   * the time in pairs, from `ownerTimesAt` on: the records `pruneDrops` may forget are those it has
   * come to. Until 9 December it went through all of them, some 30,000 most of the day, every five
   * seconds: more than half of the terminals' housekeeping, and a twentieth of a day of people.
   */
  private readonly ownerTimes: number[] = [];
  private ownerTimesAt = 0;
  /** Cases recorded longer ago than `pruneDrops` forgets, kept since their bags were still about when it last looked, in pairs as `ownerTimes`. */
  private readonly oldOwners: number[] = [];
  /** Owner data per walker. */
  private readonly bags = new Uint8Array(CAPACITY);
  /** Shop visited by a shopper, or the public entrance used by an arriving claimant. */
  private readonly activityPlace = new Int16Array(CAPACITY).fill(-1);
  /** Per walker: the carousel its bags come round on, by index; -1 for none. */
  private readonly carouselOf = new Int16Array(CAPACITY).fill(-1);
  /** Per arriving walker: the way out of `LEAVE_BY` it chose coming off the airside, by index; -1 for none yet. */
  private readonly leaveBy = new Int8Array(CAPACITY).fill(-1);
  /** Per walker: the station where it waits for a train, by index; -1 for none. */
  private readonly boardAt = new Int16Array(CAPACITY).fill(-1);
  /** Per walker: the Arrivals curb doorway anchor it walks out through, by index; -1 for none. */
  private readonly curbExitDoor = new Int16Array(CAPACITY).fill(-1);
  /** Per walker: the terminal garage skybridge/tunnel exit place id it walks out through; -1 for none. */
  private readonly garageExitWay = new Int16Array(CAPACITY).fill(-1);
  /** Curbside walking between drop-off/pick-up vehicles, sidewalks, center islands, crosswalks and open doors. */
  readonly curbWalks: CurbWalks;
  /** Parking-garage car-to-terminal and terminal-to-car driving and walking on SFO's terminal garages. */
  readonly garageWalks: GarageWalks;
  /** The viaducts' columns, which every way walked on the curbs and the garages' decks goes round (`followCurb`). */
  readonly piers: PierClearance;
  /** Choices on the curb (vehicles, doors, kerb spots), apart from the rest so unrelated streams stay fixed. */
  private readonly curbRng: Rng;
  /** Choices for garage-deck walkers, kept separate from both main and curb streams. */
  private readonly garageRng: Rng;
  /** Departing curb parties awaiting an arriving drop-off car at their terminal (counted in `riding`). */
  private readonly pendingDropOffs: PendingDropOff[] = [];
  /** Target luggage counts held off a departing party until they finish unloading the drop-off car's trunk. */
  private readonly pendingCurbLuggage = new Map<number, { luggage: number; cabinLuggage: number }>();
  /** Stations with a way into the terminals, in order, and by `kind:name` as the trains know them. */
  private readonly stationList: Station[] = [];
  private readonly stations = new Map<string, Station>();
  private readonly stationOfWay = new Map<number, Station>();
  /** Trains run in this simulation: people come and go by them, not just by the station door. */
  private trainsRun = false;
  airTrain: AirTrainPassengers | null = null;
  private nextHousekeeping = 0;
  private now: number;
  /** When the simulation started: only those due before it are placed already on their way. */
  private readonly startedAt: number;

  constructor(layout: Layout, book: FlightBook, rng: Rng, now: number, parked?: ParkedAircraft) {
    this.layout = layout;
    this.withinWalls = withinAny(layout.terminals.buildings.map((b) => b.poly));
    this.book = book;
    this.rng = rng;
    this.transferRng = rng.fork('transfer-bags');
    this.connectionRng = rng.fork('connections through customs');
    this.restroomRng = rng.fork('restrooms');
    this.ticketRng = rng.fork('tickets');
    this.kioskRng = rng.fork('kiosks');
    this.commuteRng = rng.fork('commutes');
    this.breakRng = rng.fork('breaks');
    this.cleanerRng = rng.fork('cleaners');
    this.serviceRng = rng.fork('baggage-service');
    this.lingerRng = rng.fork('losing-track');
    this.oddRng = rng.fork('odd-size');
    this.shopRng = rng.fork('shopping');
    this.customsRng = rng.fork('customs');
    this.screenRng = rng.fork('screening');
    this.curbRng = rng.fork('curb');
    this.garageRng = rng.fork('garage-people');
    this.now = now;
    this.startedAt = now;
    this.plan = buildTerminalPlan(layout, AIRLINES);
    for (const room of keptRooms(layout, this.plan)) {
      const a = layout.terminals.areas[room];
      const on = this.plan.mappedFloors.rooms[room];
      const ring = a.poly.outer;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, mx = 0, my = 0;
      const n = ring.length / 2;
      for (let i = 0; i < ring.length; i += 2) {
        const px = ring[i], py = ring[i + 1];
        mx += px / n;
        my += py / n;
        if (px < x0) x0 = px;
        if (px > x1) x1 = px;
        if (py < y0) y0 = py;
        if (py > y1) y1 = py;
      }
      const entry = { kind: a.kind, poly: a.poly, box: [x0, y0, x1, y1] as [number, number, number, number] };
      for (const floor of floorsIn(this.plan.floorsAt(on, mx, my))) this.mappedRooms[floor].push(entry);
    }
    this.innerWalls = new InnerWalls(this.plan.walls, this.plan.closed, this.plan.piecesOn);
    for (const way of this.plan.ways) {
      if (way.kind !== 'airtrain' && way.kind !== 'bart') continue;
      const station: Station = { way, signal: STATION_SIGNALS + this.stationList.length, trains: [], coming: [], lastDoors: now };
      this.stationList.push(station);
      this.stations.set(`${way.kind}:${way.name}`, station);
      this.stationOfWay.set(way.id, station);
    }
    this.people = new People(CAPACITY, this.plan.grids, (floor, cell) => this.plan.heights[floor][cell], STATION_SIGNALS + this.stationList.length);
    this.stats = {
      departing: { created: 0, boarded: 0, missed: 0, cancelled: 0, placed: 0, hurried: 0 },
      arriving: { created: 0, left: 0, alreadyGone: 0, unmatched: 0 },
      connecting: { created: 0, boarded: 0, missed: 0 },
      internationalConnections: { booked: 0, cleared: 0, rechecked: 0, screened: 0, boarded: 0, rebooked: 0, missed: 0, cancelled: 0 },
      bags: { checked: 0, transferAccepted: 0, pendingOutbound: 0, loaded: 0, leftBehind: 0, misrouted: 0, returned: 0, offloaded: 0,
        stored: 0, onScreen: 0, searched: 0, keyed: 0, carts: 0, carted: 0, tailToTail: 0, sortedTransfers: 0, sentOn: 0, arrived: 0, delivered: 0, collected: 0, lost: 0, swept: 0, reported: 0, handedBack: 0 },
      customsExit: { cleared: 0, referred: 0, xrayed: 0, opened: 0, bags: 0 },
      security: newWaits(WAIT_BINS, WAIT_BIN),
      checkin: newWaits(WAIT_BINS, WAIT_BIN),
      customs: newWaits(WAIT_BINS, WAIT_BIN),
      takings: {},
      byTrain: { off: 0, on: 0 },
    };
    this.shops = this.plan.places.filter((p) => p.kind === 'shop' || p.kind === 'food' || p.kind === 'lounge');
    for (const s of layout.airfield.stands) {
      const holdroom = holdroomForStand(this.plan, s);
      if (holdroom) this.holdroomOfStand.set(s.id, holdroom);
      this.standAt.set(s.id, s);
    }
    this.people.claimAisles = this.plan.claimAisles;
    this.linkPeople();
    // Every desk, lane, booth and gate exists from the start, so the place can be drawn whole; each
    // gate's doorstep kept for it first.
    for (const place of this.plan.places) {
      if (place.kind !== 'holdroom') continue;
      // Behind the door, the way the gate's readers face.
      const [ux, uy] = [Math.cos(place.heading), Math.sin(place.heading)];
      const half = DOORSTEP.depth / 2;
      this.doorsteps.push({ x: place.x - ux * half, y: place.y - uy * half, heading: place.heading, halfL: half, halfW: DOORSTEP.halfW, owner: place.id, floor: place.floor });
    }
    for (const place of linesInOrder(this.plan.places)) this.queueAt(place);
    this.clearLinesOfDesks();
    this.openServicePassages();
    // The furniture goes where the queues and the rooms leave it room; walkers then keep clear of it.
    this.fittings = buildFittings(layout, this.plan, this.queues, (place) => this.brandOf(place), (place) => this.islandPartner(place) !== null);
    // A shop, café or lounge whose room stands with nowhere in it on the walking floor to stand, or
    // with no way in, is none that people go to or work in: the map draws a dozen where the walking
    // floor is not, two of them shut all round, and until 9 December their customers were sent in
    // all the same, through the glass.
    // Nor one whose room the map draws outside the terminals' walls (`outsideTheWalls`).
    const standing = new Map(this.fittings.rooms.map((r) => [r.room, r]));
    this.shops = this.shops.filter((p) => {
      const room = standing.get(p.room);
      if (!room && p.room >= 0 && outsideTheWalls(layout, p.room)) return false;
      return !room || (this.fittings.aisles.has(p.id) && room.edges.some((e) => e === EDGE.door || e === EDGE.open));
    });
    // The map can trace a second wall along a shop's open front. At the arrivals café it
    // continued 3 m beyond it. Keep that extension, opening only the length of the door
    // in the walls both walkers and the cutaway use. Allow the same 0.35 m as alongDrawn.
    const fronts: FloorArea[] = [];
    for (const shop of this.shops) {
      const room = standing.get(shop.room);
      if (!room) continue;
      const floor = room.floor === FLOOR.arrivals ? 'arrivals' : 'departures';
      for (const { kind, pts: [ax, ay, bx, by] } of roomOpenings(room, layout.terminals.areas[shop.room].poly.outer)) {
        if (kind !== EDGE.door) continue;
        fronts.push({ floor, x: (ax + bx) / 2, y: (ay + by) / 2, heading: Math.atan2(by - ay, bx - ax), halfL: Math.hypot(bx - ax, by - ay) / 2, halfW: 0.35, alongOnly: true });
      }
    }
    this.applyDoorways(openWhereCrossed(this.plan.walls, [], fronts));
    // The lines' ropes are walls to walkers: someone passing goes round a line, and someone joining
    // it comes round the outside to its entrance rather than across its lanes. So are the sides of
    // the furniture nobody walks through: a 2.5 m cell is counted furnished only when its middle is
    // under a piece, and a belt, booth or gondola often covers no cell's middle. Walkers keep their
    // way between cells clear of all of these, and of the walls, where they can: each on the floors
    // it is in the way on (`TerminalPlan.floorsAt`), both of check-in and the gates where they are
    // one slab, and its own alone where check-in is a storey over the gates.
    const obstacles = [new Obstacles(), new Obstacles(), new Obstacles()];
    // Locate the entrances with the fittings in place. Recutting the mapped walls resets
    // the grids, so apply these walking costs once the last openings are in.
    const fittedWalls: [number, number, number, number, number, number][] = [];
    const wall = (through: number) => (floor: number, ax: number, ay: number, bx: number, by: number): void => {
      fittedWalls.push([floor, ax, ay, bx, by, through]);
      obstacles[floor].add(ax, ay, bx, by);
    };
    for (const rope of this.fittings.ropes) this.eachPiece(rope.floor, rope.pts, wall(WALL_THROUGH));
    // And the back of each line's first lane, open to those joining, is shut to those passing.
    for (const [placeId, queue] of this.queues) {
      const back = queue.firstLaneBack();
      if (back.length) this.eachPiece(this.plan.places[placeId].floor, back, wall(WALL_THROUGH));
    }
    for (const f of this.fittings.items) {
      if (!WALKED_ROUND.has(f.kind)) continue;
      const c = cornersOf(f);
      // The side from the second corner to the third is its front, which faces heading - PI / 2.
      const sides = OPEN_FRONT.has(f.kind) ? [0, 2, 3] : [0, 1, 2, 3];
      for (const i of sides) this.eachPiece(f.floor, [c[i][0], c[i][1], c[(i + 1) % 4][0], c[(i + 1) % 4][1]], wall(WALL_THROUGH));
    }
    // So are the seats: a row at a gate and an armchair in a lounge are solid to everyone but the
    // party that sits there, which steps in from the floor in front, and out to it (`People.setSeats`).
    // Until 8 December nothing kept anyone out of them: in ten minutes of a morning 3,000 walked
    // through a row or a chair that was not theirs, on the way to their own seat, a gate or a shop.
    // A row is a wall to the walking grid too, which leads round its ends. An armchair is not: it
    // is smaller than a cell, and a walker steps round it where it stands (`nextStretch`). Counted
    // as a wall across every step of the grid it stood on, a lounge's chairs made the way through
    // it to its door dearer than the way out through its glass, which is the way its guests then left.
    const onlyStoodRound = (floor: number, ax: number, ay: number, bx: number, by: number): void => obstacles[floor].add(ax, ay, bx, by);
    for (const solid of seatSolids(this.fittings)) {
      const c = cornersOf({ x: solid.x, y: solid.y, heading: solid.heading, length: solid.length, width: solid.width });
      for (let i = 0; i < 4; i += 1) this.eachPiece(solid.floor, [c[i][0], c[i][1], c[(i + 1) % 4][0], c[(i + 1) % 4][1]], solid.kind === 'gate' ? wall(WALL_THROUGH) : onlyStoodRound);
    }
    // The same pieces as the rectangles they are, for where nobody is put to stand: a line's file
    // past its ropes and the crowd past that keep off them (`layOutLine`'s `tail`). The crowd, which
    // asked only whether a place was on the floor, stood people in the rows of seats beside a gate.
    for (const f of [...this.fittings.items.filter((q) => WALKED_ROUND.has(q.kind) && !OPEN_FRONT.has(q.kind)), ...seatSolids(this.fittings)]) {
      for (const floor of floorsIn(this.plan.floorsAt(f.floor, f.x, f.y))) this.solids[floor].add(f.x, f.y, f.heading, f.length, f.width);
    }
    // The walls, and the glass along the floors' edges where a road runs through them, each at the height it was made for.
    for (const w of this.plan.walls) if (w.floor === 'departures') this.eachPiece(w.floor, w.pts, onlyStoodRound);
    for (const w of this.plan.roadside) this.eachPiece(w.floor, w.pts, (floor, ax, ay, bx, by) => obstacles[floor].add(ax, ay, bx, by), w.h);
    // The walls and glass drawn round shops, cafés, lounges and restrooms are walls to walkers too,
    // who go in and out by their doors, doorways and open sides (`roomWalls`).
    for (const r of this.fittings.rooms) {
      for (const piece of roomWalls(r, layout.terminals.areas[r.room].poly.outer)) this.eachPiece(r.floor, piece.pts, wall(CONFIG.walking.roomWallThrough));
    }
    const glass = arrivalEnvelope(layout.terminals, this.plan).glazing();
    const frontage = new Obstacles();
    for (const panel of glass) frontage.add(...panel);
    this.galleryDoors = galleryDoors(layout.terminals, this.plan, obstacles, frontage);
    const { outside, inside, cover, halfWidth } = CONFIG.walking.gallery;
    // Cut through the whole approach, including the overlapping returns near the tip of A.
    const offset = (inside - outside - cover) / 2;
    const openings: FloorArea[] = [...new Set(this.galleryDoors.values())].map(({ x, y, heading }) => ({
      floor: 'arrivals', heading, halfL: inside - offset, halfW: halfWidth,
      x: x + offset * Math.cos(heading), y: y + offset * Math.sin(heading),
    }));
    this.applyDoorways(openWhereCrossed(this.plan.walls, [], openings));
    for (const w of this.plan.walls) if (w.floor === 'arrivals') this.eachPiece(w.floor, w.pts, onlyStoodRound);
    // Customs' secondary rooms are walled, but for their doors: those passing go round them, and
    // those sent there, and its officers, go in and out by the doors. Walls inside as the map's are,
    // to be drawn and walked round with them, kept from as a shop's are.
    const customsWalls = this.fittings.customsExits.flatMap((e) => {
      const walls: IndoorWall[] = [];
      for (let i = 0; i < e.walls.length; i += 4) walls.push({ floor: e.floor === FLOOR.arrivals ? 'arrivals' : 'departures', pts: e.walls.slice(i, i + 4) });
      return walls;
    });
    // The public grid can reach inspection only by the passenger
    // door. Opening the staff door to through traffic creates a
    // shortcut from baggage claim to the recheck counters. Officers
    // instead follow their posted route, including the staff door.
    for (const e of this.fittings.customsExits) {
      const x = (e.doorOut[0] + e.door[0]) / 2, y = (e.doorOut[1] + e.door[1]) / 2;
      const walls = wallsWithDoors(e.outline, [[x, y, CUSTOMS.doorWide]]);
      const grid = this.plan.grids[e.floor];
      for (let i = 0; i < walls.length; i += 4) grid.addWall(walls[i], walls[i + 1], walls[i + 2], walls[i + 3], UNREACHABLE);
    }
    if (customsWalls.length) {
      this.plan.walls = [...this.plan.walls, ...customsWalls];
      this.innerWalls = new InnerWalls(this.plan.walls, this.plan.closed, this.plan.piecesOn);
    }
    for (const w of customsWalls) this.eachPiece(w.floor, w.pts, onlyStoodRound);
    for (const [floor, ax, ay, bx, by, through] of fittedWalls) this.plan.grids[floor].addWall(ax, ay, bx, by, through);
    this.plan.claimAisles.includeCarousels(this.fittings.carousels, this.plan.grids[FLOOR.arrivals], WALL_THROUGH);
    this.people.obstacles = obstacles;
    // Every exit stands where those leaving the airside walk to it through nothing (`clearExit`).
    for (const [area, exit] of this.plan.exit) this.clearExit(area, exit, obstacles[FLOOR.landside]);
    // Those coming round a line's ropes to its way in, and the line past them, keep clear of the same.
    for (const [placeId, queue] of this.queues) {
      const kept = obstacles[this.plan.places[placeId].floor];
      queue.blocked = (x0, y0, x1, y1) => kept.crosses(x0, y0, x1, y1);
    }
    this.bridges = new PassengerBridges(layout, this.plan, this.people, this.fittings, parked);
    this.parked = parked;
    this.bridges.fitReaderExits(this.queues);
    this.curbWalks = new CurbWalks(layout, this.plan, this.people, obstacles, glass);
    // Keep the indoor shortcuts between cells inside, especially across the corner
    // where a projecting claim hall meets the building. The curb walks leave by the cuts.
    for (const panel of this.curbWalks.arrivalFront.panels) obstacles[FLOOR.arrivals].add(...panel);
    this.garageWalks = new GarageWalks(layout, rng.fork('garage'));
    this.piers = new PierClearance(viaductColumns(layout), CONFIG.walking.piers);
    this.people.setSeats(this.fittings.seats, this.fittings.entries);
    this.seatHolder = new Int32Array(this.fittings.seats.length / 3).fill(-1);
    for (const [wayId, fit] of this.fittings.ticketMachines) {
      const way = this.plan.places[wayId];
      const grid = this.plan.grids[way.floor];
      const n = fit.spots.length / 3;
      const [mx, my] = [fit.spots.reduce((m, v, k) => m + (k % 3 === 0 ? v / n : 0), 0), fit.spots.reduce((m, v, k) => m + (k % 3 === 1 ? v / n : 0), 0)];
      const cell = grid.nearestCell(mx, my, 10);
      if (cell < 0) continue;
      const points = (pts: readonly number[]): number[] => Array.from({ length: pts.length / 3 }, (_, k) => this.people.addPoint(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]));
      this.machines.set(wayId, { way, facility: new Facility(n), spots: points(fit.spots), waits: points(fit.waits), waitingAt: new Map(), field: this.people.addGoalField(way.floor, [cell], grid.cx[cell], grid.cy[cell]) });
    }
    for (const [placeId, fit] of this.fittings.checkinKiosks) {
      const checkin = this.plan.places[placeId];
      const grid = this.plan.grids[checkin.floor];
      const level = obstacles[checkin.floor];
      const n = fit.spots.length / 3;
      if (!grid || n === 0) continue;
      // Approach cell with an unobstructed line of sight to the mouth of the kiosk aisle (`fit.entry`).
      const [ex, ey] = fit.entry;
      const [col, row] = [Math.floor((ex - grid.x0) / grid.cell), Math.floor((ey - grid.y0) / grid.cell)];
      let cell = -1;
      let nearest = Infinity;
      for (let dr = -3; dr <= 3; dr += 1) {
        for (let dc = -3; dc <= 3; dc += 1) {
          const [r, c] = [row + dr, col + dc];
          if (r < 0 || c < 0 || r >= grid.rows || c >= grid.cols) continue;
          const id = grid.index[r * grid.cols + c];
          if (id < 0 || grid.extra[id] > 0) continue;
          if (level.crosses(grid.cx[id], grid.cy[id], ex, ey)) continue;
          const d = Math.hypot(grid.cx[id] - ex, grid.cy[id] - ey);
          if (d < nearest) [cell, nearest] = [id, d];
        }
      }
      if (cell < 0) continue;
      // Keep only kiosk spots with an unobstructed walk down the kiosk aisle from `fit.entry`.
      const clearSpots: number[] = [];
      for (let k = 0; k < n; k += 1) {
        const sx = fit.spots[k * 3], sy = fit.spots[k * 3 + 1], sf = fit.spots[k * 3 + 2];
        if (!level.crosses(ex, ey, sx, sy)) clearSpots.push(sx, sy, sf);
      }
      if (!clearSpots.length) continue;
      const clearWaits: number[] = [];
      for (let w = 0; w < fit.waits.length / 3; w += 1) {
        const wx = fit.waits[w * 3], wy = fit.waits[w * 3 + 1], wf = fit.waits[w * 3 + 2];
        if (!level.crosses(ex, ey, wx, wy)) clearWaits.push(wx, wy, wf);
      }
      const points = (pts: readonly number[]): number[] => Array.from({ length: pts.length / 3 }, (_, k) => this.people.addPoint(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]));
      const near = this.people.addPoint(grid.cx[cell], grid.cy[cell]);
      const entry = this.people.addPoint(ex, ey);
      const waitIds = clearWaits.length ? points(clearWaits) : [entry];
      this.kiosks.set(placeId, {
        checkin,
        facility: new Facility(clearSpots.length / 3),
        spots: points(clearSpots),
        waits: waitIds,
        entry,
        near,
        waitingAt: new Map(),
        field: this.people.addGoalField(checkin.floor, [cell], grid.cx[cell], grid.cy[cell]),
      });
    }
    for (const [placeId, fit] of this.fittings.restrooms) {
      const points = (pts: readonly number[]): number[] => Array.from({ length: pts.length / 3 }, (_, k) => this.people.addPoint(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]));
      const place = this.plan.places[placeId];
      const grid = this.plan.grids[place.floor];
      // The walk there ends at the nearest cell outside the room, clear of furniture and in sight of
      // the point just outside its way in: the cell that point is in often has its middle inside the
      // room, past its glass, which walkers then went through (some 70 times in ten minutes).
      const [ox, oy] = fit.outside;
      const room = layout.terminals.areas[place.room].poly;
      const level = obstacles[place.floor];
      const [col, row] = [Math.floor((ox - grid.x0) / grid.cell), Math.floor((oy - grid.y0) / grid.cell)];
      let cell = -1;
      let nearest = Infinity;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const [r, c] = [row + dr, col + dc];
          if (r < 0 || c < 0 || r >= grid.rows || c >= grid.cols) continue;
          const id = grid.index[r * grid.cols + c];
          if (id < 0 || grid.extra[id] > 0 || insidePolygon(room, grid.cx[id], grid.cy[id]) || level.crosses(grid.cx[id], grid.cy[id], ox, oy)) continue;
          const d = Math.hypot(grid.cx[id] - ox, grid.cy[id] - oy);
          if (d < nearest) [cell, nearest] = [id, d];
        }
      }
      if (cell < 0) cell = grid.nearestCell(ox, oy, 10);
      if (cell < 0) continue;
      const field = this.people.addGoalField(place.floor, [cell], grid.cx[cell], grid.cy[cell]);
      const near = this.people.addPoint(grid.cx[cell], grid.cy[cell]);
      this.restrooms.set(placeId, { place, facility: new Facility(fit.stalls.length / 3), stalls: points(fit.stalls), doors: points(fit.doors), sinks: points(fit.sinks), waits: points(fit.waits), uses: 0, used: new Array<boolean>(fit.stalls.length / 3).fill(false), janitor: -1, cleaning: false, round: [], next: 0, waitingAt: new Map(), washing: new Array<number>(fit.sinks.length / 3).fill(-1), field, near, outside: points(fit.outside)[0], entry: points(fit.entry)[0] });
    }
    const points = (spots: readonly number[]): number[] => {
      const ids: number[] = [];
      for (let i = 0; i < spots.length; i += 3) ids.push(this.people.addPoint(spots[i], spots[i + 1], spots[i + 2]));
      return ids;
    };
    this.ramp = new BaggageRamp(this.stats.bags, rng.fork('bag-room'), this.bagRoomSite());
    this.reclaim = new BaggageClaim(this.fittings.carousels, this.stats.bags);
    const bagNet = buildBaggageNetwork(layout, this.plan, this.queues, this.fittings.carousels);
    this.baggageLogistics = new BaggageLogistics(
      bagNet,
      rng.fork('baggage-logistics'),
      (visitId) => this.book.visits.get(visitId),
      (visit) => this.areaOf(visit),
      now,
      id => this.ramp.cartAccess(id),
    );
    this.linkBags();
    this.claimStances = claimStances(this.fittings, this.plan, this.people, this.innerWalls);
    const receiving = receivingCells(this.plan, this.fittings, this.claimStances, this.innerWalls, layout.terminals);
    this.claimLines = this.claimStances.map((fronts, belt) => {
      const waits = [], grid = this.plan.grids[FLOOR.arrivals], spots = this.fittings.claimSpots[belt];
      for (let i=0;i<spots.length;i+=3) {
        const x=spots[i], y=spots[i+1], cell=this.plan.claimAisles.approachCell(grid,x,y);
        if (cell>=0) waits.push({x,y,cell,point:this.people.addPoint(x,y,spots[i+2])});
      }
      const vestibule = receiving[belt].map(cell => {
        const x=grid.cx[cell], y=grid.cy[cell], c=this.fittings.carousels[belt];
        return {x,y,cell,point:this.people.addPoint(x,y,Math.atan2(c.y-y,c.x-x))};
      });
      return ClaimLine.inHall(fronts, waitingStrip(fronts, waits), vestibule);
    });
    this.fittings.baggageServices.forEach((service, index) => {
      const place = this.plan.places[service.place];
      const grid = this.plan.grids[service.floor];
      const fieldTo = (x: number, y: number): number => {
        let cell = grid.cellAt(x, y);
        if (cell < 0) cell = grid.nearestCell(x, y, 5);
        return this.people.addGoalField(service.floor, [Math.max(0, cell)], x, y);
      };
      const triples = (list: readonly number[]): number[] => {
        const ids: number[] = [];
        for (let i = 0; i < list.length; i += 3) ids.push(this.people.addPoint(list[i], list[i + 1], list[i + 2]));
        return ids;
      };
      const into: number[] = [];
      for (let i = 0; i < service.into.length; i += 2) into.push(this.people.addPoint(service.into[i], service.into[i + 1]));
      const last = service.waits.length - 3;
      const state: ServiceState = {
        service,
        place,
        belts: (this.fittings.carouselsOf.get(place.id) ?? []).filter((i) => this.fittings.carousels[i].place === place.id && this.claimStances[i]?.length),
        key: `bso:${index}`,
        facility: new Facility(1),
        customer: this.people.addPoint(...service.customer),
        waits: triples(service.waits),
        waitingAt: new Map(),
        lineField: fieldTo(service.waits[last], service.waits[last + 1]),
        frontField: fieldTo(service.into[0], service.into[1]),
        into,
        drops: triples(service.drops),
        standby: triples(service.standby),
        runner: -1,
        runnerSerial: -1,
        carrying: [],
        held: new Array<number>(service.pen.length / 3).fill(-1),
        behind: [],
      };
      // Closed until its agent comes to the counter.
      state.facility.close();
      this.services.push(state);
      this.serviceOfHall.set(place.id, state);
    });
    // Each claim hall's odd-size items come out at the odd-size claim nearest it, within a short walk.
    const halls = new Set([...this.plan.claim.values()].flatMap((c) => [c.domestic, c.international]));
    for (const hall of halls) {
      let best = -1, nearest: number = CONFIG.oddSize.within;
      for (const id of this.fittings.oddSizeClaims) {
        const odd = this.plan.places[id], belt = (this.fittings.carouselsOf.get(id) ?? []).find((i) => this.claimStances[i]?.length);
        const d = Math.hypot(odd.x - hall.x, odd.y - hall.y);
        if (belt === undefined || odd.floor !== hall.floor || d > nearest) continue;
        best = belt;
        nearest = d;
      }
      if (best < 0) continue;
      this.oddBeltOf.set(hall.id, best);
      this.hallOfOddClaim.set(this.fittings.carousels[best].place, hall.id);
    }
    // Customs at the way out of each hall arrivals from abroad leave by, its desks, X-ray and
    // benches each out of use until its officer is at it.
    for (const exit of this.fittings.customsExits) {
      const place = [...this.plan.secondary.values()].find((p) => p.room === exit.room);
      if (!place) continue;
      const grid = this.plan.grids[exit.floor];
      const fieldTo = ([x, y]: readonly number[]): number => {
        let cell = grid.cellAt(x, y);
        if (cell < 0) cell = grid.nearestCell(x, y, 5);
        return this.people.addGoalField(exit.floor, [Math.max(0, cell)], x, y);
      };
      const point = ([x, y, facing]: readonly number[]): number => this.people.addPoint(x, y, facing ?? NaN);
      const threes = (list: readonly number[]): number[] => {
        const ids: number[] = [];
        for (let i = 0; i < list.length; i += 3) ids.push(this.people.addPoint(list[i], list[i + 1], list[i + 2]));
        return ids;
      };
      const state: CustomsState = {
        exit,
        place,
        desks: new Facility(exit.desks.length),
        benches: new Facility(exit.benches.length),
        xray: new Facility(1),
        deskParty: exit.desks.map((d) => point(d.party)),
        deskPast: exit.desks.map((d) => point(d.past)),
        waits: threes(exit.waits),
        beyond: point(exit.beyond),
        lineFields: [...Array.from({ length: Math.ceil(exit.waits.length / 3 / LINE_STRIDE) }, (_, k) => k * LINE_STRIDE), exit.waits.length / 3 - 1]
          .filter((at, k, all) => all.indexOf(at) === k)
          .map((at) => ({ at, field: fieldTo(exit.waits.slice(at * 3, at * 3 + 2)) })),
        roomField: fieldTo(exit.doorOut),
        door: point(exit.door),
        doorOut: point(exit.doorOut),
        roomWaits: threes(exit.roomWaits),
        benchParty: exit.benches.map((b) => point(b.party)),
        load: point(exit.xray.load),
        collect: point(exit.xray.collect),
        roomWays: [],
        roomPlaces: exit.ways.places,
        roomPlace: new Map(),
        roomMoving: new Set(),
        calledTo: new Map(),
        through: Math.hypot(exit.xray.on[0] - exit.xray.off[0], exit.xray.on[1] - exit.xray.off[1]) / CONFIG.customs.belt,
        waitingAt: new Map(),
        roomAt: new Map(),
        came: new Map(),
        comeCount: 0,
        deskOrder: exit.desks.map((d, k) => [k, Math.hypot(d.party[0] - exit.waits[0], d.party[1] - exit.waits[1])]).sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([k]) => k),
        desksOpen: { open: 0, since: now },
        benchesOpen: { open: 0, since: now },
      };
      // Each way about the room as the points walked through, the place it ends at as itself, facing as it does.
      const placeIds = [state.door, state.load, state.collect, ...state.benchParty, ...state.roomWaits];
      state.roomWays = exit.ways.via.map((pts, k) => {
        if (!pts) return null;
        const ids: number[] = [];
        for (let i = 0; i + 3 < pts.length; i += 2) ids.push(this.people.addPoint(pts[i], pts[i + 1], NaN));
        if (pts.length) ids.push(placeIds[k % exit.ways.places]);
        return ids;
      });
      for (const f of [state.desks, state.benches, state.xray]) f.servers.forEach((_, k) => f.setInUse(k, false));
      this.customsOf.set(place.area, state);
    }
    for (const [place, spots] of this.fittings.aisles) this.aislePoints.set(place, points(spots));
    for (const shop of this.shops) {
      if (shop.kind === 'lounge') continue;
      this.staffWayOf(shop);
      const site = this.counters.get(shop.id);
      if (site) {
        const till = this.people.addPoint(...site.customer, site.facing + Math.PI);
        const waits = site.waits.map(([x, y]) => this.people.addPoint(x, y, Math.atan2(site.customer[1] - y, site.customer[0] - x)));
        this.tillPoints.set(shop.id, [till, ...waits]);
      }
    }
    // Stock only concessions with working counters (excluding Airport Travel Agency, a pre-security
    // service office mapped on the G airside floor, and any shop whose room has no register space).
    const stockable = this.shops.filter(
      (p) => (p.kind === 'food' || p.kind === 'shop')
        && (this.tillPoints.get(p.id)?.length ?? 0) > 0
        && !/\bairport travel agency\b/i.test(p.name),
    );
    this.concessions = new Concessions(
      stockable.map((p) => ({ ...p, area: p.area || this.nearestArea(p), floor: p.floor, x: p.x, y: p.y })),
      rng.fork('concessions'),
      now,
    );
    this.checkouts = new Checkouts(this.concessions, rng.fork('checkout'));
    this.housekeeping(true);
  }

  /** Reconnect the live systems after reading the prepared opening. Do not
   * restaff, place passengers or dispatch vehicles a second time. */
  reconnect(parked: ParkedAircraft, transit: Transit, roads: RoadSim): void {
    this.parked = parked;
    this.withinWalls = withinAny(this.layout.terminals.buildings.map((b) => b.poly));
    reconnectPlan(this.layout, this.plan);
    this.people.reconnect(this.plan.heights);
    this.linkPeople();
    this.linkTrains(transit);
    this.curbWalks.listenForArrivals(roads);
    this.garageWalks.connectRoads(roads);
    this.duty = this.dutyFor(false);
    this.openingDuty = this.dutyFor(true);
    for (const [placeId, queue] of this.queues) {
      const place = this.plan.places[placeId];
      const level = this.people.obstacles![place.floor];
      queue.blocked = (ax, ay, bx, by) => level.crosses(ax, ay, bx, by);
      // All the rows are now in deskRows, including this line's own.
      queue.standable = this.queueSpace(place, this.queueId.get(placeId)!, []).tail;
    }
    for (const id of this.staffFloors.keys()) this.staffFloors.set(id, this.staffFloor(this.plan.places[id]).floor);
    this.bridges.parked = parked;
    this.ramp.site = this.bagRoomSite();
    reconnectBaggage(this.baggageLogistics.network);
    this.baggageLogistics.connect(id => this.book.visits.get(id), v => this.areaOf(v), id => this.ramp.cartAccess(id));
    this.linkBags();
  }

  private linkPeople(): void {
    this.people.events = {
      cabinRoom: person => {
        const visit = this.bridges.flightOf(person);
        return visit ? this.outboundCabins.get(visit)?.room ?? Infinity : Infinity;
      },
      bridgeEnded: (person, direction) => {
        const visit = this.bridges.finish(person);
        if (visit && direction === BRIDGE_FLOW.boarding) this.finishBoarding(person, visit);
      },
      curbEnded: (person, direction) => {
        if (this.garageWalks.isWalking(person)) {
          if (direction === CURB_FLOW.entering) this.intoGarageElevator(person);
          else if (direction === CURB_FLOW.leaving) {
            this.garageWalks.finishBoardingCar(person, this.now);
            this.finishCurbLeave(person);
          }
          return;
        }
        if (direction === CURB_FLOW.entering) {
          const pending = this.pendingCurbLuggage.get(person);
          if (pending) {
            this.pendingCurbLuggage.delete(person);
            this.people.luggage[person] = pending.luggage;
            this.people.cabinLuggage[person] = pending.cabinLuggage;
          }
        } else if (direction === CURB_FLOW.leaving) {
          this.finishCurbLeave(person);
        }
      },
      curbAction: (person, action) => this.onCurbAction(person, action),
      crosswalkClear: (innerEdge, innerS) => this.curbWalks.crosswalkClear(innerEdge, innerS),
      notify: (person, event) => this.onNotify(person, event),
      called: (person, queue, _server, waited) => this.onCalled(person, queue, waited),
      served: (person, queue, server) => this.onServed(person, queue, server),
      stage: (person, queue, server, stop, until) => this.onStage(person, queue, server, stop, until),
      left: (person) => {
        this.reclaim.forget(this.people.serial[person]);
        // Out of any restroom or line for the ticket machines, so that whoever has the place next starts clear.
        this.leaveRestroom(person);
        this.forgetHeld(person);
        this.ticketWay[person] = -1;
        this.kioskPlace[person] = -1;
        this.kioskNextCheckin[person] = -1;
        this.homeWay[person] = -1;
        this.leavingPost.delete(person);
        this.shopPlans.delete(person);
        this.receipts.delete(person);
        if (this.people.role[person] === ROLE.cleaner) this.shiftsOfCleaners.delete(person);
        this.offAfterHold.delete(person);
        this.curbExitDoor[person] = -1;
        this.garageExitWay[person] = -1;
        this.pendingCurbLuggage.delete(person);
        this.curbWalks.forgetPerson(person, this.now);
        this.garageWalks.forgetPerson(person, this.now);
        // Out of an office's line or counter; a runner gone in by the door is done.
        const office = this.reportAt.get(person);
        if (office) {
          this.reportAt.delete(person);
          office.waitingAt.delete(person);
          const next = office.facility.forget(person);
          if (next) this.serveReport(office, next.person);
          this.placeLine(office);
        }
        const out = this.runnerOf.get(person);
        if (out) {
          this.runnerOf.delete(person);
          out.runner = -1;
          out.carrying = [];
        }
        // Out of customs' lines, desks, benches and X-ray.
        this.fromAbroad.delete(person);
        this.internationalConnections.delete(this.people.serial[person]);
        const c = this.clearing.get(person);
        if (c) this.dropClearing(person, c);
      },
      serviceTime: (person, queue) => this.serviceTimeAt(person, queue),
    };
  }

  private linkBags(): void {
    this.ramp.observer = {
      onSort: (id, visitId, enteredAt, readyAt, opensAt, closesAt, flags, input, fromVisitId) =>
        this.baggageLogistics.onSortScheduled(id, visitId, enteredAt, readyAt, opensAt, closesAt, flags, input, fromVisitId),
      onMakeUpCart: (id, visitId, at, slot) => this.baggageLogistics.onMakeUpCart(id, visitId, at, slot),
      onCartDispatched: (visitId, ids, leftAt, arriveAt, via, fromVisitId) =>
        this.baggageLogistics.onCartDispatched(visitId, ids, leftAt, arriveAt, via, fromVisitId),
      onSortedTransferDrive: (visitId, fromVisitId, ids, leftAt, arriveAt) =>
        this.baggageLogistics.onSortedTransferDrive(visitId, fromVisitId, ids, leftAt, arriveAt),
      onLoadBatch: (visitId, ids, startsAt, endsAt) => this.baggageLogistics.onLoadBatch(visitId, ids, startsAt, endsAt),
    };
    this.reclaim.onFed = (id, fedAt) => this.baggageLogistics.onClaimFed(id, fedAt);
  }

  private queueSpace(place: Place, own: number, ownRows: FloorRect[]) {
    const onFloor = (x: number, y: number): boolean => this.onStoreyOf(place.floor, x, y);
    const withinWalls = this.withinWalls;
    const standable = (x: number, y: number): boolean => onFloor(x, y) && withinWalls(x, y) && (place.kind !== 'holdroom' || !this.inMappedRoom(place.floor, x, y));
    // Nor in a row of another hall's check-in desks.
    const ownTurned = ownRows.map(turned);
    const inDesks = (x: number, y: number): boolean => {
      const list = this.desksAt(x, y);
      if (list) for (let i = 0; i < list.length; i += 1) if (holds(list[i], x, y)) return true;
      for (let i = 0; i < ownTurned.length; i += 1) if (holds(ownTurned[i], x, y)) return true;
      return false;
    };
    const inOtherLine = (x: number, y: number): boolean => {
      const list = this.lineAreasAt(x, y);
      if (!list) return false;
      const areas = this.lineAreas;
      for (let i = 0; i < list.length; i += 1) {
        const k = list[i];
        const o = areas[k];
        // Whether it is in the way there, asked of the buildings' storeys, only where it would be.
        if (k !== own && o && holds(o, x, y) && this.inTheWay(o.floor, place.floor, x, y)) return true;
      }
      return false;
    };
    const tail = (x: number, y: number) => standable(x, y) && !inDesks(x, y) && !inOtherLine(x, y) && !this.solids[place.floor].holds(x, y, STAND_CLEAR);
    return { standable, inDesks, tail };
  }

  // ---- tables -----------------------------------------------------------------------------

  /** The script id of the walk to a place, made the first time it is needed. */
  private field(place: Place): number {
    let id = this.fieldId.get(place.id);
    if (id === undefined) {
      const existing = this.plan.fields.get(place.id);
      id = existing
        ? this.people.addField(place.floor, existing, place.x, place.y)
        : this.people.addGoalField(place.floor, [place.cell], place.x, place.y);
      this.fieldId.set(place.id, id);
    }
    return id;
  }

  /**
   * The steps off the airside by an area's exit onto `floor`, and where they come out: the exit;
   * down onto the arrivals floor, by the area's way down (`TerminalPlan.down`), on through the
   * landside hall first where that is beyond the exit.
   */
  private outBy(area: string, floor: number): { steps: number[]; at: Place | undefined } {
    const out = this.plan.exit.get(area) ?? [...this.plan.exit.values()][0];
    if (!out) return { steps: [STEP.floor, floor], at: undefined };
    const down = floor === FLOOR.arrivals ? this.plan.down.get(out.area) ?? out : out;
    const via = down === out ? [] : [STEP.floor, down.floor, STEP.walk, this.field(down)];
    return { steps: [STEP.walk, this.field(out), ...via, STEP.floor, floor], at: down };
  }

  /**
   * The steps from where a walker stands, off the airside, onto `floor`, on its way to `goal` there,
   * and where it comes onto it: where it stands; but coming down from the landside floor onto floor
   * not joined to the goal, by the nearest way down on foot from which it is (`TerminalPlan.downFrom`).
   * With none, where it stands, counted (`noWayDown`): it is then cut off from the goal.
   */
  private ontoFloor(person: number, floor: number, goal: Place | null): { steps: number[]; at: { x: number; y: number } } {
    const people = this.people;
    const here = people.curbTarget(person) ?? { x: people.x[person], y: people.y[person] };
    if (people.floor[person] === floor) return { steps: [], at: here };
    const down = goal && floor === FLOOR.arrivals && people.floor[person] === FLOOR.landside ? this.plan.downFrom(here.x, here.y, goal) : 'here';
    if (down === 'none') this.noWayDown += 1;
    return typeof down === 'object' ? { steps: [STEP.walk, this.field(down), STEP.floor, floor], at: { x: down.x, y: down.y } } : { steps: [STEP.floor, floor], at: here };
  }

  /**
   * Standing places near a place: on its floor, within `radius`, so a crowd spreads out; facing
   * `facing` give or take, or any way when it is NaN.
   */
  /**
   * Where someone can stand at a place without standing in its furniture: the nearest point to it,
   * on its floor and in its room, at least a body's width from every fitting and seat. Worked out
   * once for each place.
   */
  private freeSpot(place: Place): [number, number] {
    let spot = this.freeSpots.get(place.id);
    if (spot) return spot;
    const near = this.fittings.items.filter((i) => this.inTheWay(i.floor, place.floor, i.x, i.y) && Math.hypot(i.x - place.x, i.y - place.y) < 14);
    const seats: number[] = [];
    for (let k = 0; k < this.fittings.seats.length; k += 3) {
      if (Math.hypot(this.fittings.seats[k] - place.x, this.fittings.seats[k + 1] - place.y) < 10) seats.push(this.fittings.seats[k], this.fittings.seats[k + 1]);
    }
    const room = place.room >= 0 ? this.layout.terminals.areas[place.room].poly : null;
    const grid = this.plan.grids[place.floor];
    const clear = (x: number, y: number): boolean => {
      if (grid.cellAt(x, y) < 0 || !this.withinWalls(x, y) || (room && !insidePolygon(room, x, y)) || this.innerWalls.across(place.floor, x, y, 0, BODY, BODY)) return false;
      for (const i of near) {
        const [c, sn] = [Math.cos(i.heading), Math.sin(i.heading)];
        const a = Math.abs((x - i.x) * c + (y - i.y) * sn) - i.length / 2;
        const b = Math.abs(-(x - i.x) * sn + (y - i.y) * c) - i.width / 2;
        if (Math.hypot(Math.max(a, 0), Math.max(b, 0)) < 0.4) return false;
      }
      for (let k = 0; k < seats.length; k += 2) if (Math.hypot(seats[k] - x, seats[k + 1] - y) < 0.6) return false;
      return true;
    };
    spot = [place.x, place.y];
    let best = Infinity;
    for (let u = -8; u <= 8; u += 0.5) {
      for (let v = -8; v <= 8; v += 0.5) {
        const d = Math.hypot(u, v);
        if (d < best && clear(place.x + u, place.y + v)) [best, spot] = [d, [place.x + u, place.y + v]];
      }
    }
    this.freeSpots.set(place.id, spot);
    return spot;
  }

  /** The free spot at a place as a point people can be sent to. */
  private freePoint(place: Place): number {
    let id = this.freePoints.get(place.id);
    if (id === undefined) {
      id = this.people.addPoint(...this.freeSpot(place));
      this.freePoints.set(place.id, id);
    }
    return id;
  }

  private around(place: Place, radius: number, count: number, facing = NaN, rng = this.rng): number[] {
    let list = this.pointsAround.get(place.id);
    if (!list) {
      list = [];
      const grid = this.plan.grids[place.floor];
      for (let k = 0; k < count * 3 && list.length < count; k += 1) {
        const angle = rng.range(0, Math.PI * 2);
        const r = Math.sqrt(rng.next()) * radius;
        const cell = grid.cellAt(place.x + Math.cos(angle) * r, place.y + Math.sin(angle) * r);
        // Not against a wall, nor in among the furniture: a party standing there would poke through it.
        if (cell < 0 || grid.edge[cell] || grid.extra[cell]) continue;
        const turn = Number.isNaN(facing) ? NaN : facing + rng.range(-0.6, 0.6);
        list.push(this.people.addPoint(grid.cx[cell] + rng.range(-0.6, 0.6), grid.cy[cell] + rng.range(-0.6, 0.6), turn));
      }
      if (!list.length) list.push(this.people.addPoint(place.x, place.y, facing));
      this.pointsAround.set(place.id, list);
    }
    return list;
  }

  /** The walk to where a place's queue is joined, at the far end of its ropes; made the first time it is needed. */
  /**
   * The field a walk to a gate goes down: to where its boarding line is joined, a step past the
   * far end of its ropes, and not to its door. The door stands at the head of that line, inside
   * the ropes, and at gates where they shut its cell in (D4, 8 December) everyone walking up to
   * the gate, to wait or to board, stepped through them to reach it.
   */
  private gateField(holdroom: Place): number {
    let id = this.gateFieldId.get(holdroom.id);
    if (id === undefined) {
      this.queueAt(holdroom);
      const line = this.queues.get(holdroom.id);
      if (line) {
        const spot = { x: 0, y: 0, dx: 0, dy: 0 };
        line.spotAt(line.roped + Math.min(line.tailRoom, GATE_SHORT), spot);
        const grid = this.plan.grids[holdroom.floor];
        const cell = grid.cellAt(spot.x, spot.y);
        if (cell >= 0 && cell !== holdroom.cell) id = this.people.addGoalField(holdroom.floor, [cell], grid.cx[cell], grid.cy[cell]);
      }
      if (id === undefined) id = this.field(holdroom);
      this.gateFieldId.set(holdroom.id, id);
    }
    return id;
  }

  /**
   * The way on from a checkpoint's lanes to the floor beyond security: on the hall's floor, to the
   * nearest of its cells near the checkpoint that the concourse's floor goes on from beside. The
   * screened step across there, not where they stand at the end of their lane, which may be a
   * long way from any of the concourse's floor, with walls between.
   */
  private airsideField(place: Place): number {
    let id = this.airsideFieldId.get(place.id);
    if (id === undefined) {
      const [land, air] = [this.plan.grids[FLOOR.landside], this.plan.grids[FLOOR.airside]];
      const goals: number[] = [];
      const r0 = Math.max(0, Math.floor((place.y - CHECKPOINT_REACH - land.y0) / land.cell));
      const r1 = Math.min(land.rows - 1, Math.floor((place.y + CHECKPOINT_REACH - land.y0) / land.cell));
      const c0 = Math.max(0, Math.floor((place.x - CHECKPOINT_REACH - land.x0) / land.cell));
      const c1 = Math.min(land.cols - 1, Math.floor((place.x + CHECKPOINT_REACH - land.x0) / land.cell));
      for (let row = r0; row <= r1; row += 1) {
        const base = row * land.cols;
        for (let col = c0; col <= c1; col += 1) {
          const c = land.index[base + col];
          if (c < 0) continue;
          const lx = land.cx[c], ly = land.cy[c];
          if (Math.hypot(lx - place.x, ly - place.y) > CHECKPOINT_REACH) continue;
          if (
            air.cellAt(lx + land.cell, ly) >= 0 ||
            air.cellAt(lx, ly + land.cell) >= 0 ||
            air.cellAt(lx - land.cell, ly) >= 0 ||
            air.cellAt(lx, ly - land.cell) >= 0
          ) goals.push(c);
        }
      }
      id = this.people.addGoalField(FLOOR.landside, goals.length ? goals : [place.cell], place.x, place.y);
      this.airsideFieldId.set(place.id, id);
    }
    return id;
  }

  /** Switch cutaways under the gate canopy, then walk through the opening before
   * taking the field to passport control. The two floors meet at the same height. */
  private sterileEntry(holdroom: Place): number[] {
    let steps = this.sterileWays.get(holdroom.id);
    if (steps) return steps;
    const { approach: a, inside: b } = this.galleryDoors.get(holdroom.id)!;
    steps = [
      STEP.walk, this.people.addGoalField(FLOOR.airside, [a.cell], a.x, a.y),
      STEP.point, this.people.addPoint(a.x, a.y),
      STEP.floor, FLOOR.arrivals,
      STEP.point, this.people.addPoint(b.x, b.y),
    ];
    this.sterileWays.set(holdroom.id, steps);
    return steps;
  }

  /**
   * The way to a place's line: on the walking grid, then straight to just outside its entrance, so
   * that the walk ends at the entrance, not between its ropes. A checkpoint's line may be joined at
   * its front, across the aisle from its lanes, where a cell's middle, or even the point a metre
   * and a half out, can be among the lanes' trays and belts; so the point is the nearest round
   * about that is clear of furniture, and the grid walk ends at the cell nearest it whose middle
   * is clear of furniture and in sight of it.
   */
  private entryWay(place: Place): number[] {
    let way = this.entryWays.get(place.id);
    if (way) return way;
    const queue = this.queues.get(place.id);
    const grid = this.plan.grids[place.floor];
    if (queue) {
      const { x, y, heading } = queue.shape;
      const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
      const out = Math.sign((queue.entrance.x - x) * ux + (queue.entrance.y - y) * uy) || -1;
      const level = this.people.obstacles?.[place.floor];
      // A metre and a half out from the entrance, or the nearest point round about clear of
      // furniture by a body's width, on floor that can be walked, with nothing between it and the
      // entrance.
      const furniture = this.fittings.items.filter((f) => this.inTheWay(f.floor, place.floor, f.x, f.y) && f.kind !== 'board' && Math.hypot(f.x - queue.entrance.x, f.y - queue.entrance.y) < 12);
      const clear = (px: number, py: number): boolean =>
        grid.cellAt(px, py) >= 0 &&
        !furniture.some((f) => {
          const [c, sn] = [Math.cos(f.heading), Math.sin(f.heading)];
          return Math.abs((px - f.x) * c + (py - f.y) * sn) < f.length / 2 + 0.35 && Math.abs(-(px - f.x) * sn + (py - f.y) * c) < f.width / 2 + 0.35;
        }) &&
        !(level && level.crosses(px, py, queue.entrance.x, queue.entrance.y));
      const candidates: [number, number][] = [];
      for (const along of [1.5, 1.0, 2.0, 2.5, 3.0]) for (const side of [0, -0.6, 0.6, -1.2, 1.2, -1.8, 1.8, -2.4, 2.4]) candidates.push([queue.entrance.x + out * ux * along - uy * side, queue.entrance.y + out * uy * along + ux * side]);
      const [nx, ny] = [queue.entrance.x + out * ux * 1.5, queue.entrance.y + out * uy * 1.5];
      candidates.sort((a, b) => Math.hypot(a[0] - nx, a[1] - ny) - Math.hypot(b[0] - nx, b[1] - ny));
      const clearAt = candidates.find(([px, py]) => clear(px, py));
      const [ex, ey] = clearAt ?? [nx, ny];
      // The cell the walk ends at: the nearest clear of furniture and in sight of the point, and
      // outside the line's ropes if one is, since a cell's middle near the entrance can be in the
      // line's own lanes and still be in sight of the point through it (whoever came to Checkpoint
      // F walked up its empty lanes and out again to join it). Where the floor beside the entrance
      // is narrower than a cell, between a line joined at its front and its lanes' belts, there is
      // none outside, and the walk ends in the lanes rather than among the belts.
      const { length, width } = queue.shape;
      const inLine = (c: number): boolean => Math.abs((grid.cx[c] - x) * ux + (grid.cy[c] - y) * uy) < length / 2 + 0.3 && Math.abs(-(grid.cx[c] - x) * uy + (grid.cy[c] - y) * ux) < width / 2 + 0.3;
      const [col, row] = [Math.floor((ex - grid.x0) / grid.cell), Math.floor((ey - grid.y0) / grid.cell)];
      let cell = -1;
      let nearest = Infinity;
      for (let dr = -3; dr <= 3; dr += 1) {
        for (let dc = -3; dc <= 3; dc += 1) {
          const [r, c] = [row + dr, col + dc];
          if (r < 0 || c < 0 || r >= grid.rows || c >= grid.cols) continue;
          const id = grid.index[r * grid.cols + c];
          if (id < 0 || grid.extra[id] > 0 || (level && level.crosses(grid.cx[id], grid.cy[id], ex, ey))) continue;
          // Any cell outside the line before any in it.
          const d = Math.hypot(grid.cx[id] - ex, grid.cy[id] - ey) + (inLine(id) ? 1000 : 0);
          if (d < nearest) [cell, nearest] = [id, d];
        }
      }
      // Failing any, the nearest further out with no furniture in it either, since where no point by
      // the entrance is clear the way ends at its middle. No line on the airport's layout takes its
      // cell from here on seeds 1 to 8 (10 December).
      if (cell < 0) cell = grid.nearestCell(ex, ey, 30, (c) => grid.extra[c] === 0);
      // Then on to the point, straight from wherever the walk leaves them in sight of it, and
      // round what stands between where it does not (`People.toPoint`). Until 8 December by the
      // middle of that cell first, since nobody went round anything on the way to a point: a turn
      // out of everyone's way at every line, and a step back for those the walk had taken past it.
      // Where no point by the entrance is on floor that can be walked, as where a line is laid past
      // the edge of the walking floor, on to the middle of the cell instead, and the line brings them
      // round its ropes and in from there (`ServiceQueue.approach`): to a point off that floor there
      // is no way round, and the walk to one went straight, through the end of the line's rope
      // (Checkpoint C from 07:00 on every seed, Checkpoint E on seeds 1 to 7, 10 December). Not from
      // wherever the walk leaves them, within a cell of that one, which at Checkpoint C can be in a
      // stand of bins; the cell has no furniture in it.
      const [px, py] = clearAt ?? [grid.cx[cell], grid.cy[cell]];
      if (cell >= 0) way = [STEP.walk, this.people.addGoalField(place.floor, [cell], grid.cx[cell], grid.cy[cell]), STEP.point, this.people.addPoint(px, py)];
    }
    way ??= [STEP.walk, this.field(place)];
    this.entryWays.set(place.id, way);
    return way;
  }

  /** The airline whose wall stands behind a check-in hall's desks, as an index into BRANDS; -1 for none. */
  private brandOf(place: Place): number {
    for (const [code, halls] of this.plan.checkin) {
      if (!halls.includes(place)) continue;
      const at = (BRANDS as readonly string[]).indexOf(code);
      if (at >= 0) return at;
    }
    return -1;
  }

  // ---- seats -------------------------------------------------------------------------------

  /** Whether a seat is free: nobody holds it, or whoever did has gone or got up from it. */
  private seatFree(seat: number): boolean {
    const holder = this.seatHolder[seat];
    if (holder < 0) return true;
    const people = this.people;
    const first = people.seat[holder];
    return !people.alive[holder] || first < 0 || seat < first || seat >= first + (people.size[holder] || 1);
  }

  /**
   * Seats side by side for a whole party at a place, of the kind asked, taken for them now; the
   * first of them, or -1 when no row or table has room. Of the rows with room one is picked at
   * random, so a hall fills up unevenly, as halls do.
   */
  private takeSeats(person: number, place: Place, kind: SeatKind, rng = this.rng, radius = Infinity): number {
    const groups = this.seatGroupsFor(place);
    if (!groups.length) return -1;
    const size = this.people.size[person] || 1;
    const runs: number[] = [];
    for (const g of groups) {
      const group = this.fittings.groups[g];
      if (group.kind !== kind || group.count < size) continue;
      // At a table, a party sits only where nobody sits yet; along a row, wherever there is room.
      const table = kind !== 'gate';
      let free = 0;
      for (let i = 0; i < group.count; i += 1) {
        const seat = group.first + i;
        const near = radius === Infinity || Math.hypot(this.fittings.seats[seat * 3] - place.x, this.fittings.seats[seat * 3 + 1] - place.y) <= radius;
        free = near && this.seatFree(seat) ? free + 1 : 0;
        if (!table && free >= size) runs.push(group.first + i - size + 1);
      }
      if (table && free === group.count) runs.push(group.first);
    }
    if (!runs.length) return -1;
    const first = rng.pick(runs);
    for (let i = 0; i < size; i += 1) this.seatHolder[first + i] = person;
    this.people.seat[person] = first;
    return first;
  }

  /** Whether a point lies inside a mapped room (or one of `kind`) on `floor`. */
  private inMappedRoom(floor: number, x: number, y: number, kind?: AreaKind): boolean {
    const rooms = this.mappedRooms[floor];
    for (let i = 0; i < rooms.length; i += 1) {
      const { kind: k, poly, box } = rooms[i];
      if (kind && k !== kind) continue;
      if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) continue;
      if (insidePolygon(poly, x, y)) return true;
    }
    return false;
  }

  /** Seat groups a place's people may use: its own, and at a gate those of gates within a short walk. */
  private seatGroupsFor(place: Place): number[] {
    let list = this.nearSeats.get(place.id);
    if (!list) {
      list = [...(this.fittings.groupsOf.get(place.id) ?? [])];
      if (place.kind === 'holdroom') {
        for (const other of this.plan.holdroom.values()) {
          if (other === place || Math.hypot(other.x - place.x, other.y - place.y) > NEAR_SEATS) continue;
          for (const g of this.fittings.groupsOf.get(other.id) ?? []) if (!list.includes(g)) list.push(g);
        }
      }
      this.nearSeats.set(place.id, list);
    }
    return list;
  }

  /** Rows are appended in seat order. A reassignment or overflow can leave someone
   * sitting in a different room from the one printed on the boarding pass. */
  private occupiedRoom(seat: number): Place | undefined {
    const groups = this.fittings.groups;
    let lo = 0, hi = groups.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1, row = groups[mid];
      if (seat < row.first) hi = mid;
      else if (seat >= row.first + row.count) lo = mid + 1;
      else return this.plan.places[row.place];
    }
  }

  /** People sitting down now, and how many seats there are. */
  seated(): { sitting: number; seats: number } {
    let sitting = 0;
    const people = this.people;
    for (let id = 0; id < people.high; id += 1) if (people.alive[id] && people.pose[id] === POSE.sitting) sitting += people.size[id];
    return { sitting, seats: this.fittings.seats.length / 3 };
  }

  /** The queue at a place, made the first time it is needed. */
  private queueAt(place: Place): number {
    let id = this.queueId.get(place.id);
    if (id !== undefined) return id;
    let laid = this.layOutLine(place, place.heading);
    // A checkpoint is squared up to the walls around it where the lanes its busiest hour needs fit
    // that way, each reached from its line without passing a wall. Where they do not, it is laid out
    // the way its concourse is entered too, and the way more lanes are reached wins; as many, the
    // way its line has more room.
    if (place.kind === 'checkpoint' && place.wayIn !== undefined && Math.cos(place.wayIn - place.heading) < 1 - 1e-9) {
      const need = Math.min(laid.wanted, Math.ceil((this.peakHour(place) / 150) * 1.25));
      if (laid.reached < need) {
        const other = this.layOutLine(place, place.wayIn);
        const room = (l: LaidLine): number => l.area.length * l.area.width;
        if (other.reached > laid.reached || (other.reached === laid.reached && room(other) > room(laid))) laid = other;
      }
    }
    place.heading = laid.heading;
    id = this.people.addQueue(this.lineOf(place, laid, this.lineAreas.length));
    this.queueId.set(place.id, id);
    this.placeByQueue[id] = place;
    return id;
  }

  /** The queue for a place's line as laid out, as the line numbered `id`: its desks and its waiting area kept for other lines to keep out of. */
  private lineOf(place: Place, laid: LaidLine, id: number): ServiceQueue {
    this.deskRows.push(...laid.ownRows.map((r) => turned({ ...r, owner: place.id })));
    this.deskGrid = null;
    const queue = new ServiceQueue(laid.area, laid.front, laid.tail);
    this.lineAreas[id] = turned({ x: laid.area.x, y: laid.area.y, heading: laid.area.heading, halfL: laid.area.length / 2, halfW: laid.area.width / 2, ropeHalfW: (lanesFor(laid.area.width) * LANE_WIDTH) / 2, floor: place.floor });
    this.lineAreaGrid = null;
    this.lineWays[id] = { floor: place.floor, legs: servingWays(queue) };
    // A checkpoint opens its lanes spread along their row, however few it has open, not from one end of
    // it, which left the far end of each checkpoint idle all day (the owner, 9 December: "What about
    // the stations on the left? Are they never used?").
    if (place.kind === 'checkpoint') queue.openInOrder(spreadOrder(alongRow(laid.front)));
    queue.setOpen(place.kind === 'holdroom' ? laid.front.length : Math.min(STAFFING.least, laid.front.length));
    this.queues.set(place.id, queue);
    return queue;
  }

  /**
   * Where the map draws a wall between the head of a line and one of its own desks, lanes, booths
   * or readers (a counter's front, a booth's glass, a gate's screen), or across the way on past a
   * passport booth (behind the row of booths at Customs G), whoever is called or served there walks
   * through it: there is a way through; and where it runs through the room a desk, booth or reader
   * and whoever works it take up, it is not there. Cut before anything else is put on the floor,
   * while the walking grid holds only the walls.
   */
  private openServicePassages(): void {
    const steps: { floor: IndoorFloor; from: [number, number]; to: [number, number] }[] = [];
    const areas: FloorArea[] = [];
    for (const [placeId, queue] of this.queues) {
      const place = this.plan.places[placeId];
      const floor: IndoorFloor = place.floor === FLOOR.arrivals ? 'arrivals' : 'departures';
      const room = SERVER_ROOM[place.kind];
      const [ux, uy] = [Math.cos(place.heading), Math.sin(place.heading)];
      for (const [k, s] of queue.servers.entries()) {
        // The way whoever is called takes from the line's head; and at passport control the way out
        // whoever is served there takes, past the booth (a lane or a gate lets out short of a wall
        // instead: layOutLine).
        for (const [ax, ay, bx, by] of [...wayToServer(queue, s), ...(place.kind === 'customs' ? wayFromServer(s) : [])]) steps.push({ floor, from: [ax, ay], to: [bx, by] });
        // A passport booth's room is round the booth, where it stands beside its server.
        const across = place.kind === 'customs' ? boothAcross(k, queue.servers.length, SPACING.customs ?? 0) : room?.across ?? 0;
        if (room) areas.push({ floor, x: s.x + ux * room.along - uy * across, y: s.y + uy * room.along + ux * across, heading: place.heading, halfL: room.halfL, halfW: room.halfW });
      }
    }
    this.applyDoorways(openWhereCrossed(this.plan.walls, steps, areas));
  }

  /** Only while the grid holds mapped walls alone, before adding ropes, furniture and room walls. */
  private applyDoorways(opened: ReturnType<typeof openWhereCrossed>): void {
    if (!opened.doors.length) return;
    this.plan.walls = opened.walls;
    for (const grid of this.plan.grids) grid.through.fill(0);
    for (const w of this.plan.walls) this.eachPiece(w.floor, w.pts, (floor, ax, ay, bx, by) => this.plan.grids[floor].addWall(ax, ay, bx, by, WALL_THROUGH));
    this.innerWalls = new InnerWalls(this.plan.walls, this.plan.closed, this.plan.piecesOn);
  }

  /**
   * Lay out again each line but a check-in hall's that a hall's desks laid out after it stand in (the
   * second aisle of a counter island follows the first, whatever is there), the desks now known.
   */
  private clearLinesOfDesks(): void {
    for (const [placeId, queue] of [...this.queues]) {
      const place = this.plan.places[placeId];
      if (place.kind === 'checkin') continue;
      const s = queue.shape;
      const area = { x: s.x, y: s.y, heading: s.heading, halfL: s.length / 2, halfW: s.width / 2 };
      if (!this.deskRows.some((r) => r.owner !== placeId && rectsOverlap(area, r))) continue;
      const id = this.queueId.get(placeId)!;
      for (let k = this.deskRows.length - 1; k >= 0; k -= 1) if (this.deskRows[k].owner === placeId) this.deskRows.splice(k, 1);
      this.deskGrid = null;
      this.people.replaceQueue(id, this.lineOf(place, this.layOutLine(place, place.heading, id), id));
    }
  }

  /**
   * How much of a line's servers and waiting area lie on the floor, as a share: a row of `servers`
   * `spacing` apart at the place, facing `h`, and `len` metres of line `width` wide behind them,
   * looked at every 3 metres.
   */
  private floorShare(place: Place, h: number, len: number, width: number, servers: number, spacing: number): number {
    const grid = this.plan.grids[place.floor];
    const [ux, uy] = [Math.cos(h), Math.sin(h)];
    const halfWide = Math.max(width, servers * spacing) / 2;
    let inside = 0;
    let total = 0;
    for (let a = 0; a <= len + 2; a += 3) {
      for (let b = -halfWide; b <= halfWide; b += 3) {
        total += 1;
        if (grid.cellAt(place.x - ux * a - uy * b, place.y - uy * a + ux * b) >= 0) inside += 1;
      }
    }
    return inside / Math.max(1, total);
  }

  /**
   * Of the four ways a line could face, `heading` or turned from it, the one whose servers and
   * waiting area lie most on the floor (`floorShare`), a turn counting a little against it; at
   * `length`, or where no way fits well, half of it.
   */
  private turnToFloor(place: Place, heading: number, length: number, width: number, servers: number, spacing: number): { heading: number; length: number } {
    let best = { heading, length, score: -Infinity };
    for (const len of [length, length / 2]) {
      for (const turn of TURNS) {
        const score = this.floorShare(place, heading + turn, len, width, servers, spacing) - (turn === 0 ? 0 : 0.02);
        if (score > best.score) best = { heading: heading + turn, length: len, score };
      }
      if (best.score > 0.85) break;
    }
    return { heading: best.heading, length: best.length };
  }

  /**
   * Where a place's servers stand and its line waits, starting from `start` as the way the line
   * faces; changing nothing, so that a place can be laid out more than one way and the best kept.
   * `own` is the number its line has or will have among the lines, whose own waiting area it may stand in.
   */
  private layOutLine(place: Place, start: number, own = this.lineAreas.length): LaidLine {
    let servers = 4;
    let length = 18;
    let width = 10;
    let heading = start;
    // Desk rows and lanes of this place's own, which its line keeps out of too.
    const ownRows: FloorRect[] = [];
    if (place.kind === 'checkpoint') {
      // Lanes for the checkpoint's own busiest hour, at about 150 people a lane an hour, with a
      // margin: a checkpoint is built for the traffic it gets.
      servers = Math.max(8, Math.min(28, Math.ceil((this.peakHour(place) / 150) * 1.25)));
      length = 24;
      width = 14;
    } else if (place.kind === 'checkin') {
      servers = place.size ? Math.max(6, Math.min(20, Math.round(place.size / 20))) : 8;
      // The re-check rows stand with their backs against the ramp walls on the
      // road side. Upstairs passengers come in off the road and face the other way.
      const recheck = place.floor === FLOOR.arrivals;
      if (recheck) ({ servers, length, width } = CONFIG.travellers.recheck);
      const curb = this.nearestWay(place, recheck ? 'pickup' : 'curb');
      if (curb) heading = recheck ? Math.atan2(curb.y - place.y, curb.x - place.x) : Math.atan2(place.y - curb.y, place.x - curb.x);
      if (place.room >= 0) {
        const f = orient(this.layout.terminals.areas[place.room].poly);
        const base = Math.atan2(f.uy, f.ux);
        let best = base;
        for (let k = 1; k < 4; k += 1) {
          const h = base + (k * Math.PI) / 2;
          if (Math.cos(h - heading) > Math.cos(best - heading)) best = h;
        }
        heading = best;
      }
    } else if (place.kind === 'customs') {
      // Booths, kiosks and the Global Entry lanes together.
      servers = place.size ? Math.max(24, Math.min(48, Math.round(place.size / 25))) : 30;
      length = 24;
      // Its ropes as wide as its row of booths, as a customs hall's are, the head of the line
      // sending each party on to whichever booth is free, squared up to the Primary screening hall
      // and facing from Primary queueing toward Baggage claim.
      width = Math.max(18, servers * (SPACING.customs ?? 0));
      const claim = this.plan.claim.get(place.area)?.international;
      if (claim) heading = Math.atan2(claim.y - place.y, claim.x - place.x);
      if (place.room >= 0) {
        const f = orient(this.layout.terminals.areas[place.room].poly);
        const base = Math.atan2(f.uy, f.ux);
        let best = base;
        for (let k = 1; k < 4; k += 1) {
          const h = base + (k * Math.PI) / 2;
          if (Math.cos(h - heading) > Math.cos(best - heading)) best = h;
        }
        heading = best;
      }
    } else if (place.kind === 'holdroom') {
      ({ servers, length, width } = GATE_LINE);
    }
    // Servers as far apart as the desks, lanes and booths drawn for them: a desk module, a lane's
    // belt and scanner, half a booth with a window each side; two boarding lanes at a gate.
    const spacing = SPACING[place.kind] ?? 2.4;
    const fit = (h: number, len: number): number => this.floorShare(place, h, len, width, servers, spacing);
    // Check-in desks stand ahead of the passengers in a row of modules: a row is not to stand in
    // another hall's, as where the aisles of a hall come in pairs, two sides of one island.
    const deskRow = (h: number, back: number): { x: number; y: number; heading: number; halfL: number; halfW: number } => ({
      x: place.x + Math.cos(h) * (DESK_FROM_PASSENGER + 0.35 - back),
      y: place.y + Math.sin(h) * (DESK_FROM_PASSENGER + 0.35 - back),
      heading: h + Math.PI / 2,
      halfL: (servers * spacing) / 2 + 0.6,
      halfW: SIZE.desk[1] / 2 + 0.4,
    });
    type Rect = { x: number; y: number; heading: number; halfL: number; halfW: number };
    const clash = (r: Rect, others: readonly Rect[]): number => {
      let hit = 0;
      for (const other of others) {
        for (let a = -r.halfL; a <= r.halfL; a += 1) {
          for (const b of [-r.halfW, 0, r.halfW]) {
            const x = r.x + Math.cos(r.heading) * a - Math.sin(r.heading) * b;
            const y = r.y + Math.sin(r.heading) * a + Math.cos(r.heading) * b;
            const dx = x - other.x;
            const dy = y - other.y;
            if (Math.abs(dx * Math.cos(other.heading) + dy * Math.sin(other.heading)) <= other.halfL && Math.abs(-dx * Math.sin(other.heading) + dy * Math.cos(other.heading)) <= other.halfW) hit += 1;
          }
        }
      }
      return hit;
    };
    // The line between its ropes, behind a row of servers `back` from the place.
    const lineArea = (h: number, len: number, back: number): Rect => ({
      x: place.x - Math.cos(h) * (back + len / 2 + 2),
      y: place.y - Math.sin(h) * (back + len / 2 + 2),
      heading: h,
      halfL: len / 2,
      halfW: width / 2,
    });
    // Turned to the floor (`turnToFloor`); a check-in hall's desk row stood back from the place too,
    // and kept from other halls' desks and lines. An aisle of a counter island, a long, narrow hall
    // with another beside it, side by side: the two face each other's way, their desks back to back
    // down the middle between them. A gate's readers face out of its door, square to the wall it is
    // in, whatever the floor behind them: its line is turned or shortened to fit, below.
    const partner = place.kind === 'checkin' ? this.islandPartner(place) : null;
    let best = place.kind === 'holdroom'
      ? { heading, length, back: 0, score: 0 }
      : place.kind !== 'checkin'
        ? { ...this.turnToFloor(place, heading, length, width, servers, spacing), back: 0, score: 0 }
        : partner ? { heading: partner.heading, length, back: partner.back, score: Infinity } : { heading, length, back: 0, score: -Infinity };
    for (const len of place.kind === 'checkin' && !partner ? [length, length / 2] : []) {
      // A ramp wall at the back of each re-check row fixes which side its line can stand on.
      for (const turn of place.floor === FLOOR.arrivals ? [0] : TURNS) {
        for (const back of [0, 1.5, 3, 4.5]) {
          let score = fit(heading + turn, len) - (turn === 0 ? 0 : 0.02) - back * 0.01;
          // Its desks in another's desks or another's line count against it; its line over another's
          // desks too, though less.
          score -= clash(deskRow(heading + turn, back), this.deskRows) + clash(deskRow(heading + turn, back), this.lineAreas) + clash(lineArea(heading + turn, len, back), this.deskRows) * 0.2;
          // Nor a wall inside between where its passengers stand at the desks and where its line's
          // head waits behind them: everyone called would walk through it.
          const h = heading + turn;
          const [hx, hy] = [Math.cos(h), Math.sin(h)];
          const [sx, sy] = [place.x - hx * (back + 1.25), place.y - hy * (back + 1.25)];
          if (this.innerWalls.across(place.floor, sx, sy, h, 1.55, (servers * spacing) / 2)) score -= 1;
          if (score > best.score) best = { heading: heading + turn, length: len, back, score };
        }
      }
      if (best.score > 0.85) break;
    }
    heading = best.heading;
    length = best.length;
    const wanted = servers;
    const ux = Math.cos(heading);
    const uy = Math.sin(heading);
    if (place.kind === 'checkin') ownRows.push(deskRow(heading, best.back));
    // A checkpoint's lanes go where the most of them stand on the floor: straight across the way
    // into the concourse if there is room, else further back in the hall or to one side. A row
    // of check-in desks stands back from another hall's.
    let [rowX, rowY] = [place.x - ux * best.back, place.y - uy * best.back];
    // A lane fits where people can walk its length and its furniture (bins, x-ray belt and scanner)
    // stands within the terminal's walls, the walls as drawn.
    const laneFits = (cx: number, cy: number, i: number): boolean => {
      const across = (i - (servers - 1) / 2) * spacing;
      const point = (a: number, b: number): [number, number] => [cx - uy * (across + b) + ux * a, cy + ux * (across + b) + uy * a];
      for (const a of [-2, 0, 3, 6, 8]) for (const b of [-1.3, 0, 1.3]) if (!onFloor(...point(a, b))) return false;
      for (const [a, b] of LANE_POINTS) if (!withinWalls(...point(a, b))) return false;
      // Nor across a wall inside: the lane from its bins to the far end of its belt, the belt's side to the scanner's.
      const [mx, my] = point(LANE_MIDDLE[0], LANE_MIDDLE[1]);
      if (this.innerWalls.across(place.floor, mx, my, heading, LANE_HALF[0], LANE_HALF[1])) return false;
      // Nor behind a wall from the middle of the row, where the line waits: along the row of lane
      // mouths from the middle one to this one.
      if (Math.abs(across) < 0.01) return true;
      return !this.innerWalls.across(place.floor, cx - ux * LANE_MOUTH - (uy * across) / 2, cy - uy * LANE_MOUTH + (ux * across) / 2, heading + Math.PI / 2, Math.abs(across) / 2, 0.3);
    };
    // On floor of the storey the line stands on: either of check-in and the gates where they are one slab.
    const onFloor = (x: number, y: number): boolean => this.onStoreyOf(place.floor, x, y);
    const withinWalls = this.withinWalls;
    if (place.kind === 'checkpoint') {
      const laneRoomHits = (cx: number, cy: number, i: number): number => {
        const across = (i - (servers - 1) / 2) * spacing;
        let hits = 0;
        const beltTip = LANE.beltAlong + SIZE.xray[0] / 2;
        const beltHalf = SIZE.xray[1] / 2;
        for (const [a, b] of [
          ...LANE_POINTS,
          [beltTip, LANE.belt - beltHalf],
          [beltTip, LANE.belt],
          [beltTip, LANE.belt + beltHalf],
          [beltTip - 0.3, LANE.belt - beltHalf],
          [beltTip - 0.3, LANE.belt + beltHalf],
        ]) {
          if (this.inMappedRoom(place.floor, cx - uy * (across + b) + ux * a, cy + ux * (across + b) + uy * a)) hits += 1;
        }
        return hits;
      };
      const scoreAt = (cx: number, cy: number): [number, number] => {
        let n = 0;
        let roomLanes = 0;
        for (let i = 0; i < servers; i += 1) {
          if (!laneFits(cx, cy, i)) continue;
          n += 1;
          if (laneRoomHits(cx, cy, i) > 0) roomLanes += 1;
        }
        // Prefer stepping a fraction of a metre clear of a room edge (up to 2 lanes) over
        // poking into an adjacent restaurant, while never sacrificing a checkpoint's capacity
        // for a room that sits directly over its lanes (which buildFittings omits).
        return [n - Math.min(2, roomLanes), roomLanes];
      };
      let [most, leastHits] = scoreAt(rowX, rowY);
      for (const back of [0, 0.4, 0.8, 1.5, 3, 6, 9, 12, 15, 18, 21, 24]) {
        if (most >= servers && leastHits === 0) break;
        for (const side of [0, -3, 3, -6, 6, -9, 9, -12, 12, -15, 15, -18, 18]) {
          const cx = place.x - ux * back - uy * side;
          const cy = place.y - uy * back + ux * side;
          const [score, hits] = scoreAt(cx, cy);
          if (score > most || (score === most && hits < leastHits)) [most, leastHits, rowX, rowY] = [score, hits, cx, cy];
        }
      }
    }
    if (place.kind === 'holdroom') {
      // A gate's lanes and the readers beside them stand inside the glass, the door to the jet
      // bridge ahead: where the door is on the wall's line, or in a corner, the row steps back
      // into the room or aside, as little as it can.
      const inside = (b: number, side: number): boolean => {
        for (let i = 0; i < servers; i += 1) {
          const across = (i - (servers - 1) / 2) * spacing + side;
          for (const a of [0, 0.5]) for (const c of [-0.6, 0, 0.6]) {
            const px = rowX - ux * (b - a) - uy * (across + c);
            const py = rowY - uy * (b - a) + ux * (across + c);
            if (!withinWalls(px, py) || this.inMappedRoom(place.floor, px, py)) return false;
          }
        }
        return true;
      };
      const steps: [number, number][] = [];
      for (let b = 0; b <= 3; b += 0.5) for (const side of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2]) steps.push([b, side]);
      steps.sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1]));
      let found = steps.find(([b, side]) => inside(b, side));
      // A door at the end of a narrow way has room for one lane.
      if (!found && servers > 1) {
        servers = 1;
        found = steps.find(([b, side]) => inside(b, side));
      }
      const [back, aside] = found ?? [0, 0];
      [rowX, rowY] = [rowX - ux * back - uy * aside, rowY - uy * back + ux * aside];
    }
    // A checkpoint's lanes, bins to belts' ends and side to side, are furniture other lines keep out of.
    if (place.kind === 'checkpoint') {
      ownRows.push({ x: rowX + ux * LANE_MIDDLE[0], y: rowY + uy * LANE_MIDDLE[0], heading, halfL: LANE_HALF[0], halfW: ((servers - 1) / 2) * spacing + LANE_HALF[1] });
    }
    const front: ServerAt[] = [];
    // A checkpoint keeps only the lanes that fit where its row stands (all of them, if none does).
    // A check-in hall skips any desk whose module would stand in an adjacent mapped room.
    const deskFits = (i: number): boolean => {
      const across = (i - (servers - 1) / 2) * spacing;
      const sx = rowX - uy * across;
      const sy = rowY + ux * across;
      // At the end of a ramp wall the arrivals floor can run out partway
      // along a mapped row. Nobody can stand at a desk over that opening.
      if (place.floor === FLOOR.arrivals && this.plan.grids[place.floor].cellAt(sx, sy) < 0) return false;
      const dx = sx + ux * DESK_FROM_PASSENGER + uy * 0.5;
      const dy = sy + uy * DESK_FROM_PASSENGER - ux * 0.5;
      const [hl, hw] = [SIZE.desk[0] / 2, SIZE.desk[1] / 2];
      for (const a of [-hw, 0, hw]) for (const c of [-hl, 0, hl]) {
        if (this.inMappedRoom(place.floor, dx + ux * a - uy * c, dy + uy * a + ux * c, 'toilets')) return false;
      }
      return true;
    };
    const keep = place.kind === 'checkpoint'
      ? (() => {
          const base = Array.from({ length: servers }, (_, i) => laneFits(rowX, rowY, i));
          const beltTip = LANE.beltAlong + SIZE.xray[0] / 2;
          const beltHalf = SIZE.xray[1] / 2;
          const graze = base.map((ok, i) => {
            if (!ok) return false;
            const across = (i - (servers - 1) / 2) * spacing;
            return [...LANE_POINTS, [beltTip, LANE.belt - beltHalf], [beltTip, LANE.belt], [beltTip, LANE.belt + beltHalf]]
              .some(([a, b]) => this.inMappedRoom(place.floor, rowX - uy * (across + b) + ux * a, rowY + ux * (across + b) + uy * a));
          });
          const fitted = base.filter(Boolean).length;
          const grazed = graze.filter(Boolean).length;
          // Drop up to 2 lanes that merely graze an adjacent room edge when >= 8 clean lanes remain.
          return grazed > 0 && grazed <= 2 && fitted - grazed >= 8 ? base.map((ok, i) => ok && !graze[i]) : base;
        })()
      : place.kind === 'checkin'
        ? Array.from({ length: servers }, (_, i) => deskFits(i))
        : [];
    const keepAll = !keep.some(Boolean);
    for (let i = 0; i < servers; i += 1) {
      if ((place.kind === 'checkpoint' || place.kind === 'checkin') && !keepAll && !keep[i]) continue;
      const across = (i - (servers - 1) / 2) * spacing;
      const x = rowX - uy * across;
      const y = rowY + ux * across;
      // On through the body scanner and past the belt's end; past the side of the booth, in the gap
      // to the next; out of the door to the jet bridge.
      let along = NaN;
      let aside = 0;
      let stepAside = false;
      // Whether the way straight from one point to another is clear of the walls inside, a body's
      // width across and a little past its ends, and ends within the building's walls.
      const clear = (ax: number, ay: number, bx: number, by: number): boolean => {
        const [dx, dy] = [bx - ax, by - ay];
        return withinWalls(bx, by) && !this.innerWalls.across(place.floor, (ax + bx) / 2, (ay + by) / 2, Math.atan2(dy, dx), Math.hypot(dx, dy) / 2 + 0.18, 0.25);
      };
      // A point `a` along the way the row faces and `c` across it from the server.
      const from = (a: number, c: number): [number, number] => [x + ux * a - uy * c, y + uy * a + ux * c];
      if (place.kind === 'checkpoint') {
        // Past the belt's end, a metre on or short of a wall there: on 3 December the way out of
        // Checkpoint C's last lane ended 0.2 m beyond one.
        aside = LANE.scanner;
        along = [7.6, 7.3, 7.0].find((a) => clear(x, y, ...from(a, aside))) ?? 7.6;
      } else if (place.kind === 'holdroom') {
        // A reader beside a partition needs a shorter exit before passengers turn toward the bridge.
        along = [3, 2.5, 2, 1.5, 1, 0.5].find((a) =>
          withinWalls(x + ux * (a + 0.5), y + uy * (a + 0.5))
          && !this.innerWalls.across(place.floor, x + ux * a / 2, y + uy * a / 2, heading, a / 2 + 0.18, 0.25),
        ) ?? 0;
      }
      else if (place.kind === 'customs') {
        // A booth stands between each pair of servers (`boothAcross`): each steps aside in front of
        // it, clear of its nearer side, and walks on past that side in the gap to the next. Straight
        // on from the window, every customs server's way out ran through the booth's front corner
        // (3 December). Where a wall the map draws stands across the gap, there is a way through it
        // (openServicePassages).
        const middle = boothAcross(i, servers, spacing);
        const beside = SIZE.booth[0] / 2 + 0.45;
        along = BOOTH_FROM_PASSENGER + SIZE.booth[1] / 2 + 0.5;
        aside = middle > 0 ? middle - beside : middle + beside;
        stepAside = true;
      }
      const served: ServerAt = Number.isNaN(along) ? { x, y } : { x, y, exitX: x + ux * along - uy * aside, exitY: y + uy * along + ux * aside };
      if (stepAside) [served.exitViaX, served.exitViaY] = [x - uy * aside, y + ux * aside];
      // Into a security lane from its mouth, behind its bins, not across the lanes beside it.
      if (place.kind === 'checkpoint') {
        [served.approachX, served.approachY] = [x - ux * LANE_MOUTH, y - uy * LANE_MOUTH];
        // By the stand where documents are looked at; at the belt, their things put on it; and out
        // through the scanner and by the belt's end, not straight across the scanner's side.
        // Every third lane of those that fit has an arch, as its furniture is laid (`checkpoint` in fittings.ts).
        const lane: Lane = { x, y, heading, arch: front.length % 3 === 2 };
        Object.assign(served, documentsStop(lane), atBelt(lane), { exitWay: wayOut(lane) });
      }
      front.push(served);
    }
    // The waiting area, and the line past its ropes, stand on the floor, within the walls and clear
    // of other halls' desks: where the area behind the row does not, the nearest that does, back
    // from the row or to one side of it, as large as may be.
    // Check-in and the gates are one floor as people see it where they are one slab.
    const { standable, inDesks, tail } = this.queueSpace(place, own, ownRows);
    // Nor in another line: two lines' ropes on one floor would cross, and their people stand in each
    // other's lanes. Nor beside one with no way between: their ropes `LINE_GAP` apart at the least.
    // Nor on another gate's doorstep, kept for that gate's own line, nor with no way between.
    const overlapsLine = (cx: number, cy: number, len: number, wide: number, h: number): boolean => {
      const ropes = { x: cx, y: cy, heading: h, halfL: len / 2 + LINE_GAP, halfW: (lanesFor(wide) * LANE_WIDTH) / 2 + LINE_GAP };
      return this.lineAreas.some((o, k) => k !== own && (rectsOverlap({ x: cx, y: cy, heading: h, halfL: len / 2, halfW: wide / 2 }, o) || rectsOverlap(ropes, { ...o, halfW: o.ropeHalfW })) && this.inTheWay(o.floor, place.floor, cx, cy))
        || this.doorsteps.some((d) => d.owner !== place.id && rectsOverlap({ x: cx, y: cy, heading: h, halfL: len / 2, halfW: wide / 2 }, d) && this.inTheWay(d.floor, place.floor, cx, cy));
    };
    // Nor across the ways another line's people are called by to its servers and leave them by, nor
    // with its own ways there through another line: on 3 December those boarding at gate B10 walked
    // through B11's line, laid out between B10's and its readers, and those at A11 and A14 through
    // A13's and A11's.
    const crossesWays = (cx: number, cy: number, len: number, wide: number, h = heading): boolean => {
      const r = turned({ x: cx, y: cy, heading: h, halfL: len / 2, halfW: wide / 2 });
      for (let k = 0; k < this.lineWays.length; k += 1) {
        const w = this.lineWays[k];
        if (k === own || !w) continue;
        if (w.legs.some(([ax, ay, bx, by]) => runsInto(r, ax, ay, bx, by)) && this.inTheWay(w.floor, place.floor, cx, cy)) return true;
      }
      const legs = servingWays(new ServiceQueue({ x: cx, y: cy, heading: h, length: len, width: wide }, front));
      for (let k = 0; k < this.lineAreas.length; k += 1) {
        const o = this.lineAreas[k];
        if (k === own || !o) continue;
        if (legs.some(([ax, ay, bx, by]) => runsInto(o, ax, ay, bx, by)) && this.inTheWay(o.floor, place.floor, cx, cy)) return true;
      }
      return false;
    };
    // Nor, whatever else gives way, with its own ways through its own readers: laid along the glass
    // where nothing else would do, gate F22's line had those called to its far lane walk through the
    // near lane's reader (3 December).
    const throughReaders = (cx: number, cy: number, len: number, wide: number, h: number): boolean => {
      if (!readers.length) return false;
      const legs = servingWays(new ServiceQueue({ x: cx, y: cy, heading: h, length: len, width: wide }, front));
      for (const r of readers) for (const [ax, ay, bx, by] of legs) if (runsInto(r, ax, ay, bx, by)) return true;
      return false;
    };
    // A gate's readers, where the fittings stand them (`readerAt`), with a hand's breadth round
    // them: turned to run along the glass, gate D5's line had its head a step from the nearer reader,
    // and those called from it walked through it (3 December).
    const readers = place.kind !== 'holdroom' ? [] : front.map((s) => {
      const [x, y] = readerAt(place, heading, s, this.plan.holdroom.get('E3') === place, withinWalls);
      return turned({ x, y, heading, halfL: SIZE.reader[0] / 2 + 0.05, halfW: SIZE.reader[1] / 2 + 0.05 });
    });
    let clearOfWalls = true;
    let clearOfLines = true;
    /**
     * How much of an area people could stand in, as a share, its points looked at a little in from
     * its edges; -1 where any of it is beyond the building's walls, with the feet of the stanchions
     * of the ropes round it, out from its edges.
     */
    const share = (cx: number, cy: number, len: number, wide: number, h = heading): number => {
      const [na, nb] = [Math.max(1, Math.ceil(len / 1.5)), Math.max(1, Math.ceil(wide / 1.5))];
      const [hx, hy] = [Math.cos(h), Math.sin(h)];
      const at = (a: number, b: number): [number, number] => [cx + hx * a - hy * b, cy + hy * a + hx * b];
      let good = 0;
      for (let i = 0; i <= na; i += 1) {
        for (let j = 0; j <= nb; j += 1) {
          const [u, v] = [i / na - 0.5, j / nb - 0.5];
          if (!withinWalls(...at(u * (len + 2 * ROPE_FOOT), v * (wide + 2 * ROPE_FOOT)))) return -1;
          const [x, y] = at(u * (len - 0.1), v * (wide - 0.1));
          if (standable(x, y) && !inDesks(x, y)) good += 1;
        }
      }
      return good / ((na + 1) * (nb + 1));
    };
    // How many of the servers the head of a line standing there reaches without passing a wall:
    // the head is the front of its first lane, where ServiceQueue starts the line.
    const reached = (cx: number, cy: number, len: number, wide: number, h = heading): number => {
      const across = (0 - (lanesFor(wide) - 1) / 2) * LANE_WIDTH;
      const [vx, vy] = [Math.cos(h), Math.sin(h)];
      const [hx, hy] = [cx + vx * (len / 2 - TURN_IN) - vy * across, cy + vy * (len / 2 - TURN_IN) + vx * across];
      return front.filter((s) => {
        const [tx, ty] = [s.approachX ?? s.x, s.approachY ?? s.y];
        const d = Math.hypot(tx - hx, ty - hy);
        return d < 0.01 || !this.innerWalls.across(place.floor, (hx + tx) / 2, (hy + ty) / 2, Math.atan2(ty - hy, tx - hx), d / 2, 0.05);
      }).length;
    };
    let reachingAll = true;
    // A single boarding lane is joined at the back. The first step outside
    // its ropes is fixed before the file can turn (ServiceQueue.traceTail).
    // A10 and F5 had that step on the far side of a wall. Leave a person
    // room to stand there, keeping the head by its readers.
    const entrance = (ROUND_OUT + STAND_CLEAR) / 2;
    // The walls and the servers reached asked first, as the quickest to answer.
    const covers = (cx: number, cy: number, len: number, wide: number, h = heading): boolean =>
      (!clearOfWalls || !this.innerWalls.across(place.floor, cx, cy, h, len / 2, wide / 2)) &&
      (!clearOfWalls || place.kind !== 'holdroom' || !this.innerWalls.across(place.floor, cx - Math.cos(h) * (len / 2 + entrance), cy - Math.sin(h) * (len / 2 + entrance), h, entrance, STAND_CLEAR)) &&
      (!reachingAll || reached(cx, cy, len, wide, h) === front.length) &&
      share(cx, cy, len, wide, h) === 1 &&
      (!clearOfLines || (!overlapsLine(cx, cy, len, wide, h) && !crossesWays(cx, cy, len, wide, h))) &&
      !throughReaders(cx, cy, len, wide, h);
    // Between the row and the ropes' front, an aisle: at a checkpoint, the lanes' mouths stand in it,
    // clear of the ropes, for those called to cross it to their lane.
    const aisle = place.kind === 'checkpoint' ? LANE_MOUTH + 0.4 : 2;
    let area = { x: rowX - ux * (length / 2 + aisle), y: rowY - uy * (length / 2 + aisle), length, width, heading };
    // Where the line may stand from its row: back from it and to either side. A gate's waits right
    // behind its two readers, shorter if it must, or turned to run along the glass from beside them:
    // moved aside to be longer, gate F18's line had its head beside the readers of F17, the next
    // gate, and its people walked through them (3 December).
    const gate = place.kind === 'holdroom';
    const backs = gate ? [0, 1.5] : [0, 1.5, 3, 4.5, 6];
    const sides = gate ? [0, 0.4, -0.4, 0.8, -0.8] : [0, 1.3, -1.3, 2.6, -2.6, 3.9, -3.9, 5.2, -5.2, 6.5, -6.5];
    // A customs line narrower than its row of booths may stand anywhere along the row, half its
    // 3 m steps in width at a time, so that 3 m wider to one side is always among the places tried.
    const sidesFor = (wide: number): readonly number[] => {
      if (place.kind !== 'customs') return sides;
      const along = [0];
      for (let s = 1.5; s <= Math.max(6, (width - wide) / 2 + 1.5) + 1e-9; s += 1.5) along.push(s, -s);
      return along;
    };
    // Clear of the walls inside, of other lines and of other gates' doorsteps, its head reaching
    // every server without passing a wall, if it can be; then not reaching them all; then clear of
    // other lines across a wall; then clear of the walls in another line; if none of those, within
    // the building anyway.
    const passes = [[true, true, true], [true, false, true], [false, false, true], [true, false, false], [false, false, false]] as const;
    for (const [walls, reach, lines] of passes) {
      clearOfWalls = walls;
      reachingAll = reach;
      clearOfLines = lines;
      if (covers(area.x, area.y, length, width)) break;
      const shrunk = [[1, 1], [1, 0.75], [0.75, 1], [0.75, 0.75], [0.5, 1], [1, 0.5], [0.5, 0.5]].map(([l, w]) => [length * l, Math.max(width * w, Math.min(width, 1.3))]);
      // A customs line's as wide as there is room for in front of its booths, 3 m narrower at a
      // time down to 18 m, before anything shorter: where the map's walls part the floor before
      // them, as at Customs G, the most of it on one side.
      const sizes = gate
        ? [1, 0.75, 0.5].map((l) => [length * l, width])
        : place.kind === 'customs'
          ? [...Array.from({ length: Math.floor((width - 18) / 3) + 1 }, (_, k) => [length, width - 3 * k]), ...shrunk]
          : shrunk;
      // Each size the way the row faces. A gate's down to half its length, then as long turned to
      // run along the glass to either side, then half way between, as at the end of a pier, where
      // the doors stand round the room and their lines fan out into it.
      const facing = (turns: readonly number[]): [number, number, number][] => sizes.flatMap(([len, wide]) => turns.map((turn): [number, number, number] => [len, wide, turn]));
      const tries = gate ? [...facing([0]), ...facing([Math.PI / 2, -Math.PI / 2]), ...facing([Math.PI / 4, -Math.PI / 4])] : facing([0]);
      let found = false;
      search: for (const [len, wide, turn] of tries) {
        const h = heading + turn;
        const [hx, hy] = [Math.cos(h), Math.sin(h)];
        for (const back of backs) {
          for (const side of sidesFor(wide)) {
            const cx = rowX - hx * (len / 2 + aisle + back) - hy * side;
            const cy = rowY - hy * (len / 2 + aisle + back) + hx * side;
            if (!covers(cx, cy, len, wide, h)) continue;
            area = { x: cx, y: cy, length: len, width: wide, heading: h };
            found = true;
            break search;
          }
        }
      }
      if (!found) {
        // Further back, further to one side or narrower, the head of the line as near its row as
        // can be and, as near, the larger.
        const narrower = [[1, 0.25], [0.75, 0.25], [0.5, 0.25], [0.375, 0.5], [0.375, 0.25]].map(([l, w]) => [length * l, Math.max(width * w, Math.min(width, 1.3))]);
        let bestCost = Infinity;
        const further = gate ? sides : Array.from({ length: 21 }, (_, k) => (k - 10) * 1.3);
        for (const [len, wide] of [...shrunk, ...narrower]) {
          for (let back = 0; back <= (gate ? 3 : 12); back += 1.5) {
            for (const side of further) {
              const cost = back + Math.abs(side) - (len * wide) / 100;
              if (cost >= bestCost) continue;
              const cx = rowX - ux * (len / 2 + aisle + back) - uy * side;
              const cy = rowY - uy * (len / 2 + aisle + back) + ux * side;
              if (!covers(cx, cy, len, wide)) continue;
              bestCost = cost;
              area = { x: cx, y: cy, length: len, width: wide, heading };
              found = true;
            }
          }
        }
      }
      if (found) break;
      // Nowhere wholly on the floor: the most of it that is, within the building at least, and
      // turned another way from the row if it must be.
      if (!walls && !lines) {
        // Standing in another line counts as much against a place as half of it off the floor.
        const worth = (cx: number, cy: number, len: number, wide: number, h: number): number => share(cx, cy, len, wide, h) - (overlapsLine(cx, cy, len, wide, h) ? 0.5 : 0);
        let best = worth(area.x, area.y, length, width, heading);
        for (const turn of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
          const h = heading + turn;
          const [hx, hy] = [Math.cos(h), Math.sin(h)];
          for (const [len, wide] of sizes) {
            for (const back of [0, 1.5, 3, 4.5, 6]) {
              for (const side of [0, 1.3, -1.3, 2.6, -2.6, 3.9, -3.9, 5.2, -5.2, 6.5, -6.5]) {
                const cx = rowX - hx * (len / 2 + aisle + back) - hy * side;
                const cy = rowY - hy * (len / 2 + aisle + back) + hx * side;
                // A little less for turning, so the way the row faces wins a tie.
                const got = worth(cx, cy, len, wide, h) - (turn ? 0.01 : 0);
                if (got > best + 1e-9) [best, area] = [got, { x: cx, y: cy, length: len, width: wide, heading: h }];
              }
            }
          }
        }
      }
    }
    return { heading, wanted, front, reached: reached(area.x, area.y, area.length, area.width), area, ownRows, tail };
  }

  /**
   * For a check-in hall that is one aisle of a counter island, the way its passengers face, towards
   * the other aisle, and how far its row of servers stands back so that the two rows of desks meet
   * in the middle; null for any other hall.
   */
  private islandPartner(place: Place): { heading: number; back: number } | null {
    if (place.room < 0) return null;
    const f = orient(this.layout.terminals.areas[place.room].poly);
    if (f.halfL < 3 * f.halfW) return null;
    const across = Math.atan2(f.ux, -f.uy);
    for (const other of this.plan.places) {
      if (other === place || other.kind !== 'checkin' || other.floor !== place.floor || other.room < 0) continue;
      const g = orient(this.layout.terminals.areas[other.room].poly);
      if (g.halfL < 3 * g.halfW || Math.abs(f.ux * g.ux + f.uy * g.uy) < 0.95) continue;
      const dx = other.x - place.x;
      const dy = other.y - place.y;
      const apart = dx * Math.cos(across) + dy * Math.sin(across);
      const along = Math.abs(dx * f.ux + dy * f.uy);
      if (Math.abs(apart) > 8 || along > f.halfL) continue;
      // Each row's desks end at the middle between the two aisles.
      return { heading: apart > 0 ? across : across + Math.PI, back: Math.max(0, DESK_FROM_PASSENGER + SIZE.desk[1] / 2 - Math.abs(apart) / 2) };
    }
    return null;
  }

  /**
   * The most people who reach a checkpoint in any hour of the day, judged from the schedule: each
   * flight's passengers come through about an hour and a half before it leaves.
   */
  private peakHour(checkpoint: Place): number {
    const byHour = new Float64Array(24);
    for (const visit of this.book.visits.values()) {
      // Build lanes for the nominal demand of the concourse. An operating
      // restriction or a gate change can move a flight but cannot move walls.
      const r = visit.rotation;
      const area = this.holdroomOfStand.get(r.designStand ?? r.stand)?.area ?? 'B';
      if (this.plan.checkpoint.get(area) !== checkpoint) continue;
      const at = visit.rotation.dep - 5400;
      byHour[hourIndex(at)] += visit.rotation.paxOut;
    }
    // The book holds whole days of the same timetable: count them by the day each visit belongs to,
    // not by the day its departure falls on, which for an overnight stay is the next.
    const days = Math.max(1, new Set([...this.book.visits.values()].map((v) => Math.floor(v.id / 100_000))).size);
    return Math.max(...byHour) / days;
  }

  private nearestWay(from: { x: number; y: number }, kind: PlaceKind): Place | null {
    let best: Place | null = null;
    let bestD = Infinity;
    for (const way of this.plan.ways) {
      if (way.kind !== kind) continue;
      const d = Math.hypot(way.x - from.x, way.y - from.y);
      if (d < bestD) {
        bestD = d;
        best = way;
      }
    }
    return best;
  }

  /**
   * Every airside concession and lounge within walking reach (`CONFIG.concessions.demand.reachMetres`)
   * of a holdroom, cached with walking distance in metres.
   */
  private shopsNear(holdroom: Place): { shop: Place; dist: number }[] {
    let list = this.nearShops.get(holdroom.id);
    if (!list) {
      const walkToGate = this.plan.field(holdroom);
      const metres = this.plan.grids[FLOOR.airside].cell / STRAIGHT;
      const reach = CONFIG.concessions.demand.reachMetres;
      list = this.shops
        .filter((s) => s.floor === FLOOR.airside && walkToGate[s.cell] !== UNREACHABLE)
        .map((s) => ({ shop: s, dist: Math.max(Math.hypot(s.x - holdroom.x, s.y - holdroom.y), walkToGate[s.cell] * metres) }))
        .filter((e) => e.dist < reach)
        .sort((a, b) => a.dist - b.dist || a.shop.id - b.shop.id);
      this.nearShops.set(holdroom.id, list);
    }
    return list;
  }

  private staffedShop(id: number): boolean {
    return this.worked(`shop:${id}`);
  }

  private canVisitShop(shop: Place, size: number, intlOut = false): boolean {
    if (shop.kind === 'lounge') return true;
    if (!this.concessions.hasOutlet(shop.id)) return false;
    if (this.concessions.categoryOf(shop.id) === 'dutyFree' && !intlOut) return false;
    return this.checkouts.canJoin(shop.id, size, this.tillPoints.get(shop.id)?.length ?? 0, this.now, this.staffedShop(shop.id));
  }

  private holdroomOf(visit: Visit): Place | null {
    return this.holdroomOfStand.get(visit.stand) ?? null;
  }

  /**
   * What the bag room asks of the airport (`BagRoomSite`): a flight's make-up is in the bag room
   * under its airline's check-in hall nearest its stand, or any hall's where its airline has none;
   * a tug takes the carts from there to the stand by the apron's service roads, or straight from one
   * stand to another (`CONFIG.sorting`); and a bag that missed its flight is sent on the next of the
   * airline's flights to the same place in the book, not called off, whose make-up has not closed.
   */
  private bagRoomSite(): BagRoomSite {
    const halls = [...this.plan.checkin.values()].flat();
    const rooms = new Map<string, { x: number; y: number }>();
    const room = (visit: Visit, stand: Stand): { x: number; y: number } | undefined => {
      const key = `${visit.rotation.airline} ${stand.id}`;
      let at = rooms.get(key);
      if (!at) {
        const own = this.plan.checkin.get(visit.rotation.airline);
        const near = (own?.length ? own : halls).reduce<Place | undefined>((best, h) => !best || Math.hypot(h.x - stand.x, h.y - stand.y) < Math.hypot(best.x - stand.x, best.y - stand.y) ? h : best, undefined);
        if (near) rooms.set(key, at = { x: near.x, y: near.y });
      }
      return at;
    };
    const { tug, road, hitch } = CONFIG.sorting;
    const run = (ax: number, ay: number, bx: number, by: number): number => Math.hypot(bx - ax, by - ay) * road / tug + hitch;
    return {
      stagedAt: id => this.baggageLogistics.stagedAt(id),
      drive: (visit, from = visit) => {
        const stand = this.standAt.get(visit.stand), at = stand && room(visit, stand), off = this.standAt.get(from.stand);
        return at && off ? run(at.x, at.y, off.x, off.y) : hitch;
      },
      across: (from, to) => {
        const a = this.standAt.get(from.stand), b = this.standAt.get(to.stand);
        return a && b ? run(a.x, a.y, b.x, b.y) : hitch;
      },
      sendOn: (missed, at) => nextFlight(this.book.visits.values(), missed, at),
    };
  }

  private areaOf(visit: Visit): string {
    return this.holdroomOf(visit)?.area ?? 'B';
  }

  private signalOf(visit: Visit): number {
    return visit.id % 4096;
  }

  private kind(person: number): number {
    return this.people.flags[person] & KIND_MASK;
  }

  private partySize(): number {
    return this.rng.weighted(PARTY, (p) => p[1])[0];
  }

  private colour(): number {
    return FIRST_PLAIN + this.rng.int(PLAIN);
  }

  private speed(size: number): number {
    return this.rng.range(1.1, 1.45) * (size >= 3 ? 0.88 : 1);
  }

  // ---- trains ------------------------------------------------------------------------------

  /**
   * Run with the trains: from now on those who come by AirTrain or BART step off a train, and
   * those who leave by one wait at the station for it.
   */
  connectTrains(transit: Transit): void {
    this.trainsRun = true;
    this.airTrain = new AirTrainPassengers(transit, (name) => this.stations.has(`airtrain:${name}`), this.rng.fork('airtrain'));
    this.linkTrains(transit);
  }

  private linkTrains(transit: Transit): void {
    transit.onDoorsOpen = (train, route, stop) => this.trainDoors(train, route, stop, true);
    transit.onDoorsClose = (train, route, stop) => this.trainDoors(train, route, stop, false);
  }

  /** Run with the public roads: curbside travellers step out beside stopped drop-off cars, walk out to waiting pick-up cars, and yield at zebra crosswalks. */
  connectRoads(roads: RoadSim): void {
    this.curbWalks.connectRoads(roads);
    this.garageWalks.connectRoads(roads);
  }

  private trainDoors(train: Train, route: TransitRoute, stop: Stop, open: boolean): void {
    const station = this.stations.get(`${route.kind}:${stop.name}`);
    if (route.kind === 'airtrain' && open) {
      const arrivals = this.airTrain!.open(train, stop);
      station?.coming.push(...arrivals);
    }
    if (!station) {
      if (open && route.kind !== 'airtrain') train.load = 0;
      return;
    }
    if (!open) {
      const at = station.trains.indexOf(train);
      if (at >= 0) station.trains.splice(at, 1);
      if (!station.trains.length) this.people.setSignal(station.signal, false);
      return;
    }
    station.trains.push(train);
    station.lastDoors = this.now;
    this.people.setSignal(station.signal, true);
    for (const rider of station.coming.splice(0, this.people.capacity - this.people.count)) {
      this.stats.byTrain.off += rider.size;
      this.stepOff(station, rider);
    }
  }

  /** A party off a train comes in by the station's walkway. */
  private stepOff(station: Station, rider: Rider): void {
    const visit = this.book.visits.get(rider.visit);
    if (!visit || departureClosed(visit)) {
      // Their flight is gone or no longer admits passengers.
      if (visit?.outboundCancelled) this.stats.departing.cancelled += rider.size;
      else this.stats.departing.missed += rider.size;
      return;
    }
    this.enterAt(visit, rider.size, rider.bags, station.way, rider.checkin >= 0 ? this.plan.places[rider.checkin] : undefined);
  }

  /** A station that has seen no train for a long while works as a plain door, both ways. */
  private watchStations(now: number): void {
    if (!this.trainsRun) return;
    for (const station of this.stationList) {
      if (station.trains.length || now - station.lastDoors < TRAIN_LONGEST) continue;
      this.people.setSignal(station.signal, true);
      for (const rider of station.coming.splice(0, this.people.capacity - this.people.count)) this.stepOff(station, rider);
    }
  }

  /** Departing people on their way to the airport by train, drop-off car or parking garage, not yet stepped into the hall. */
  get riding(): number {
    let n = this.airTrain?.coming ?? 0;
    for (const station of this.stationList) for (const rider of station.coming) n += rider.size;
    for (const rider of this.pendingDropOffs) n += rider.size;
    n += this.garageWalks.departingInTransit();
    return n;
  }

  /** Step out departing curb parties waiting for a drop-off car as soon as one stops at their terminal (or after `maxPendingWait`). */
  private dispatchPendingDropOffs(now: number): void {
    if (!this.pendingDropOffs.length) return;
    const activeRoads = this.curbWalks.hasActiveRoads();
    for (let i = 0; i < this.pendingDropOffs.length; ) {
      const rider = this.pendingDropOffs[i];
      const visit = this.book.visits.get(rider.visit);
      if (!visit || departureClosed(visit)) {
        this.pendingDropOffs.splice(i, 1);
        if (visit?.outboundCancelled) this.stats.departing.cancelled += rider.size;
        else this.stats.departing.missed += rider.size;
        continue;
      }
      const area = this.areaOf(visit);
      const checkpoint = this.divertedTo.get(area) ?? this.plan.checkpoint.get(area) ?? [...this.plan.checkpoint.values()][0];
      const checkin = rider.checkin >= 0 ? this.plan.places[rider.checkin] : undefined;
      const firstTarget = rider.bags && checkin ? checkin : checkpoint;
      const carReady = firstTarget ? this.curbWalks.hasOpenDropOff(rider.building, this.plan.field(firstTarget)) : false;
      const timedOut = now - rider.since >= CONFIG.curbDropOff.maxPendingWait || visit.etd - now < 1800 || !activeRoads;
      if (!carReady && !timedOut) {
        i += 1;
        continue;
      }
      this.pendingDropOffs.splice(i, 1);
      this.enterAt(visit, rider.size, rider.bags, this.plan.places[rider.way], checkin);
    }
  }

  // ---- the passage of time ------------------------------------------------------------------

  step(now: number, dt: number): void {
    this.now = now;
    this.curbWalks.step(now);
    this.garageWalks.step(now, dt, {
      onCarParked: (_car, rider, points, unloadsBags) => this.spawnOnGarageDeck(rider, points, unloadsBags),
      onDepartingAtTerminal: (rider) => this.enterFromGarageElevator(rider),
      onArrivingOnDeck: (_car, rider, points) => this.spawnReturningOnGarageDeck(rider, points),
    });
    this.dispatchPendingDropOffs(now);
    const housekeeping = now >= this.nextHousekeeping;
    if (housekeeping) this.housekeeping(false);
    this.spawnDue(now);
    this.deplaneDue(now);
    this.reclaim.advance(now, (party, carousel, phase) => this.atPickupEdge(party, carousel, phase));
    this.keepEscorts();
    this.people.step(now, dt, 0, 1);
    for (const cabin of this.settling) if (!cabin.advance(now, dt)) this.settling.delete(cabin);
    this.people.stepQueues(now);
    this.baggageLogistics.step(now);
    // Finish scanners due this tick before closing any flight at its cutoff.
    if (housekeeping) this.manageBoarding(now);
  }

  private housekeeping(first: boolean): void {
    const now = this.now;
    this.nextHousekeeping = now + HOUSEKEEPING;
    this.concessions.advance(now);
    this.planDepartures(now, first);
    this.startDeplaning(now, first);
    if (first) this.reclaim.advance(now, () => false);
    if (first) this.manageBoarding(now);
    this.manageLanes(now);
    this.manageCustoms(now);
    this.manageStaff(now, first);
    this.tendCounters();
    this.keepHeld(now);
    this.tendRestrooms();
    this.tendMachines();
    this.tendKiosks();
    this.tendServices(now);
    this.tendCustoms();
    this.ramp.advance(now, first);
    if (first) this.baggageLogistics.step(now);
    for (const line of this.claimLines) line.clearVacated(this.people);
    this.pruneDrops();
    this.watchStations(now);
  }

  /** Departing parties for every flight leaving within the lookahead, at the times they reach the airport. */
  private planDepartures(now: number, first: boolean): void {
    let added = false;
    for (const visit of this.book.visits.values()) {
      if (this.planned.has(visit.id) || visit.std > now + LOOKAHEAD || visit.std < now - 1800) continue;
      if (visit.state === 'done' || departureClosed(visit)) continue;
      this.planned.add(visit.id);
      this.partiesOf.set(visit.id, new Set());
      const international = visit.rotation.internationalOut;
      // The airline's connecting passengers fill the rest, airside or via customs.
      let left = Math.round(visit.rotation.paxOut * (1 - (AIRLINE_BY_CODE[visit.rotation.airline]?.connecting ?? 0)));
      // Include local travellers still at home, riding, or on their way through the hall.
      this.connectionSeats.set(visit, visit.rotation.paxOut - left);
      while (left > 0) {
        const size = Math.min(left, this.partySize());
        left -= size;
        // How early people come: earlier for flights abroad, never later than the bag cut-off if
        // they have bags to check; of those with none, a few cut it fine, and some of them run.
        const { errand: hasBags, lead } = showUp(international ? SHOW_UP.international : SHOW_UP.domestic, this.rng);
        const bags = hasBags ? Math.max(1, Math.round(size * this.rng.range(0.6, 1.2))) : 0;
        this.pending.push({ at: visit.std - lead, visit: visit.id, size, bags });
        added = true;
      }
    }
    if (added) {
      // Keep what is still to come in time order; the front is consumed by spawnDue.
      const rest = this.pending.splice(this.pendingAt).sort((a, b) => a.at - b.at || a.visit - b.visit);
      this.pending.length = 0;
      this.pending.push(...rest);
      this.pendingAt = 0;
    }
    if (first) this.spawnDue(now);
  }

  private spawnDue(now: number): void {
    while (this.pendingAt < this.pending.length && this.pending[this.pendingAt].at <= now) {
      const p = this.pending[this.pendingAt];
      const visit = this.book.visits.get(p.visit);
      // A full pool leaves a live arrival at the airport entrance until a walker slot opens.
      if (visit && !departureClosed(visit) && this.people.count >= this.people.capacity) break;
      this.pendingAt += 1;
      if (visit && departureClosed(visit)) {
        this.stats.departing.created += p.size;
        if (visit.outboundCancelled) this.stats.departing.cancelled += p.size;
        else this.stats.departing.missed += p.size;
        continue;
      }
      if (!visit) continue;
      // A party due before the simulation started is somewhere along its way already; one due
      // since has just arrived, a fraction of a step late at most, and starts at the door.
      this.spawnDeparting(visit, p.size, p.bags, p.at < this.startedAt ? now - p.at : 0);
    }
    if (this.pendingAt > 4096) {
      this.pending.splice(0, this.pendingAt);
      this.pendingAt = 0;
    }
  }

  /**
   * Close a security checkpoint to new travellers, or open it again. Each boarding area it serves
   * is sent to the nearest open checkpoint from which its gates can be walked to, landside and
   * airside; anyone already on the way is still served. Refused, with the reason, when some area
   * would be left with no way through security.
   */
  setCheckpointClosed(placeId: number, closed: boolean): string | null {
    const place = this.plan.places[placeId];
    if (!place || place.kind !== 'checkpoint' || this.closedCheckpoints.has(placeId) === closed) return null;
    this.pathShown = null;
    const next = new Set(this.closedCheckpoints);
    if (closed) next.add(placeId);
    else next.delete(placeId);
    const diverted = new Map<string, Place>();
    for (const [area, own] of this.plan.checkpoint) {
      if (!next.has(own.id)) continue;
      const out = this.plan.exit.get(area);
      if (!out) continue;
      const toGates = this.plan.field(out);
      let best: Place | null = null;
      let bestDistance = Infinity;
      for (const [other, cp] of this.plan.checkpoint) {
        const otherOut = this.plan.exit.get(other);
        if (next.has(cp.id) || !otherOut) continue;
        // Reachable before security from the closed one, and after it to this area's gates.
        if (this.plan.field(cp)[own.cell] === UNREACHABLE || toGates[otherOut.cell] === UNREACHABLE) continue;
        const d = Math.hypot(cp.x - own.x, cp.y - own.y);
        if (d < bestDistance) {
          bestDistance = d;
          best = cp;
        }
      }
      if (!best) return `No other way through security to the gates of ${area}`;
      diverted.set(area, best);
    }
    this.closedCheckpoints.clear();
    for (const id of next) this.closedCheckpoints.add(id);
    this.divertedTo.clear();
    for (const [area, cp] of diverted) this.divertedTo.set(area, cp);
    const to = [...new Set([...diverted.values()].map((cp) => cp.name))].join(', ');
    this.event('security', closed ? `${place.name} closed${to ? `: travellers sent to ${to}` : ''}` : `${place.name} open again`);
    return null;
  }

  private event(kind: string, text: string): void {
    this.events.push({ time: this.now, kind, text });
    if (this.events.length > 200) this.events.splice(0, 100);
  }

  /** A departing party arrives; `late` is how long ago it should have, at a mid-day start. */
  private spawnDeparting(visit: Visit, size: number, bags: number, late: number): void {
    const area = this.areaOf(visit);
    const checkpoint = this.divertedTo.get(area) ?? this.plan.checkpoint.get(area) ?? [...this.plan.checkpoint.values()][0];
    const holdroom = this.holdroomOf(visit);
    if (!checkpoint || !holdroom) return;
    const boardingAt = this.boardingStarts(visit);
    let checkedAt = this.now;
    this.stats.departing.created += size;
    // A party with nowhere to be put, or no room for another walker, is taken to board unseen,
    // bags and all, so that the books still balance.
    const unseen = (): void => {
      visit.boarded += size;
      this.stats.departing.boarded += size;
      this.ramp.accept(visit, bags, checkedAt, false);
    };
    // Reconstruct only stages that could already have finished before a mid-day start.
    // Use the nearest curb, typical party walking speed and service times at the desk and lane.
    let gateAt = Infinity;
    const speed = size >= 3 ? 1.1 : CONFIG.travellers.warmWalk;
    if (late > 0 && (late > WARM_THROUGH || this.now > boardingAt - 1800)) {
      const desks = bags ? this.plan.checkin.get(visit.rotation.airline) : undefined;
      const desk = desks?.reduce((best, d) => Math.hypot(d.x - checkpoint.x, d.y - checkpoint.y) < Math.hypot(best.x - checkpoint.x, best.y - checkpoint.y) ? d : best);
      const first = desk ?? checkpoint;
      const curb = this.nearestWay(first, 'curb');
      const landside = (curb ? Math.hypot(first.x - curb.x, first.y - curb.y) : 0) + Math.hypot(first.x - checkpoint.x, first.y - checkpoint.y);
      checkedAt = this.now - late + (curb ? Math.hypot(first.x - curb.x, first.y - curb.y) / speed : 0) + (desk ? meanService(SERVICE.checkin, bags) : 0);
      const toGate = landside + Math.hypot(holdroom.x - checkpoint.x, holdroom.y - checkpoint.y);
      gateAt = this.now - late + toGate / speed + (desk ? meanService(SERVICE.checkin, bags) : 0) + meanService(SERVICE.checkpoint, size);
    }
    if (gateAt <= this.now) {
      const cleaned = visit.service?.jobs.cleaning;
      if (cleaned?.status === 'done' && !departureClosed(visit)) {
        const passage = this.bridges.passage(visit, this.now);
        if (passage || !this.bridges.contact(visit)) {
          let walk = 0, x = holdroom.x, y = holdroom.y;
          for (const p of passage?.boarding ?? []) {
            walk += Math.hypot(p.x - x, p.y - y);
            x = p.x; y = p.y;
          }
          const lanes = this.queues.get(holdroom.id)!.servers.length;
          const firstScan = Math.max(boardingAt, cleaned.endsAt);
          const scanned = Math.max(gateAt, firstScan + 4 * visit.boarded / lanes) + 4 * size;
          if (scanned < visit.etd - 120 && scanned + (3 + walk) / speed <= this.now) {
            this.stats.departing.placed += size;
            unseen();
            return;
          }
        }
      }
      this.stats.departing.placed += size;
      const id = this.addParty(KIND.departing, FLOOR.airside, holdroom.x, holdroom.y, size, visit);
      if (id < 0) {
        unseen();
        return;
      }
      this.checked(visit, id, this.ramp.accept(visit, bags, checkedAt, false));
      this.people.cabinLuggage[id] = cabinCases(this.people.serial[id], size, bags);
      // Somewhere about the gate already: in a seat if there is one.
      this.atGate(id, visit, true);
      return;
    }
    const by = this.rng.weighted(ARRIVE_BY, (e) => e[1])[0];
    // Of an airline's halls, the bigger ones take more of its passengers.
    const halls = this.plan.checkin.get(visit.rotation.airline);
    const checkin = halls?.length ? this.rng.weighted(halls, (h) => Math.max(200, h.size)) : undefined;
    const way = this.nearestWay(bags && checkin ? checkin : checkpoint, by) ?? this.nearestWay(checkpoint, 'curb');
    if (!way) {
      unseen();
      return;
    }
    // By train: on board until one opens its doors at the station.
    const station = this.trainsRun ? this.stationOfWay.get(way.id) : undefined;
    if (station) {
      const rider = { visit: visit.id, size, bags, checkin: checkin ? checkin.id : -1 };
      if (way.kind !== 'airtrain' || !this.airTrain?.wait(way.name, rider)) station.coming.push(rider);
      return;
    }
    // By parking garage (fresh arrivals only; warm-start `late > 0` parties already parked before startTime):
    // drive up the garage ramp into an open painted stall, unload suitcases from the trunk, lock up, walk
    // to the elevator/stair core, and ride into the terminal hall keeping the same person identity and outfit.
    if (late === 0 && way.kind === 'garage' && this.garageWalks.hasGarage(way.name)) {
      const cabin = bags === 0 && this.garageRng.chance(0.75) ? Math.min(size, 1 + this.garageRng.int(2)) : 0;
      const speed = this.speed(size);
      const colour = this.colour();
      const seed = this.rng.int(0x10000) | (this.rng.int(0x10000) << 16);
      this.garageWalks.scheduleDeparture({
        visit: visit.id,
        size,
        bags,
        cabin,
        checkin: checkin ? checkin.id : -1,
        way: way.id,
        wayX: way.x,
        wayY: way.y,
        garageName: way.name,
        colour,
        speed,
        seed,
        since: this.now,
      }, this.now);
      return;
    }
    // By drop-off car when live roads are active: wait briefly until a drop-off vehicle stops at this terminal's curb.
    if (late === 0 && way.kind === 'curb' && way.floor === FLOOR.landside && this.curbWalks.hasActiveRoads()) {
      const building = this.plan.buildingAt(way.x, way.y);
      const firstTarget = bags && checkin ? checkin : checkpoint;
      if (firstTarget && !this.curbWalks.hasOpenDropOff(building, this.plan.field(firstTarget))) {
        this.pendingDropOffs.push({ visit: visit.id, size, bags, checkin: checkin ? checkin.id : -1, way: way.id, building, since: this.now });
        return;
      }
    }
    this.enterAt(visit, size, bags, way, checkin);
  }

  /**
   * A departing party comes in at a way into the building and sets off for kiosks, check-in and
   * security: made there, looking as `identity` says if it says, or, when it names a `person`,
   * someone already in `People` who comes in as they are, with the bags they have (out of a
   * garage's elevator, `enterFromGarageElevator`).
   */
  private enterAt(visit: Visit, size: number, bags: number, way: Place, checkin: Place | undefined, identity?: { speed: number; colour: number; seed: number } | { person: number }): void {
    const area = this.areaOf(visit);
    const checkpoint = this.divertedTo.get(area) ?? this.plan.checkpoint.get(area) ?? [...this.plan.checkpoint.values()][0];
    const wayBuilding = this.plan.buildingAt(way.x, way.y);
    const kioskState =
      checkin &&
      visit.etd - this.now >= CONFIG.kiosks.minSpare &&
      this.plan.buildingAt(checkin.x, checkin.y) === wayBuilding
        ? this.kiosks.get(checkin.id)
        : undefined;
    const wantsKiosk = Boolean(kioskState && this.kioskRng.chance(bags > 0 ? CONFIG.kiosks.useWithBags : CONFIG.kiosks.useCarryOn));
    const firstTarget = (bags || wantsKiosk) && checkin ? checkin : checkpoint;
    const kept = identity && 'person' in identity ? identity.person : -1;
    const looks = identity && !('person' in identity) ? identity : undefined;
    if (kept >= 0 && checkpoint) this.partiesOf.get(visit.id)?.add(kept);
    const id = !checkpoint ? -1 : kept >= 0 ? kept : this.addParty(KIND.departing, way.floor, way.x, way.y, size, visit, looks);
    if (id < 0) {
      // No room for another walker: taken to board unseen, bags and all, so the books still balance.
      visit.boarded += size;
      this.stats.departing.boarded += size;
      this.ramp.accept(visit, (kept >= 0 ? this.people.departureCases.get(kept) : undefined) ?? bags, this.now, false);
      if (kept >= 0) {
        this.people.events?.left(kept);
        this.people.remove(kept);
      }
      return;
    }
    this.bags[id] = bags;
    let targetLuggage = 0;
    let targetCabin = 0;
    // The bags to be checked are pulled along until then; for vehicle drop-offs they appear once
    // unloaded from the trunk. Someone in from a garage's deck has theirs already, taken out of the
    // trunk there (`spawnOnGarageDeck`), the cases they check in numbered as they will be.
    if (kept >= 0) {
      targetLuggage = this.people.luggage[id];
      targetCabin = this.people.cabinLuggage[id];
    } else if (bags && checkin) {
      const ids = Array.from({ length: bags }, () => this.ramp.caseId());
      this.people.departureCases.set(id, ids);
      const serial = this.people.serial[id];
      for (const caseId of ids) this.recordCaseOwner(caseId, { serial, visitId: visit.id, direction: 'departing', checkinPlace: checkin.id, recordedAt: this.now });
      targetLuggage = Math.min(LUGGAGE_SHOWN, bags);
    } else {
      targetCabin = cabinCases(this.people.serial[id], size, bags);
    }
    const hasBags = targetLuggage > 0 || targetCabin > 0;
    const curbRoute =
      checkpoint && way.kind === 'curb' && way.floor === FLOOR.landside && firstTarget
        ? this.curbWalks.inwardRoute(wayBuilding, this.plan.field(firstTarget), this.curbRng, hasBags)
        : null;
    if (curbRoute?.unloadsBags && hasBags) {
      this.people.luggage[id] = 0;
      this.people.cabinLuggage[id] = 0;
      this.pendingCurbLuggage.set(id, { luggage: targetLuggage, cabinLuggage: targetCabin });
    } else {
      this.people.luggage[id] = targetLuggage;
      this.people.cabinLuggage[id] = targetCabin;
    }
    const steps: number[] = [];
    if (way.floor !== FLOOR.landside) steps.push(STEP.floor, FLOOR.landside);
    if (wantsKiosk && kioskState && checkin) {
      this.kioskPlace[id] = checkin.id;
      this.kioskNextCheckin[id] = bags && checkin ? checkin.id : -1;
      steps.push(STEP.walk, kioskState.field, STEP.point, kioskState.near, STEP.notify, EVENT.atKiosk);
    } else {
      if (bags && checkin) steps.push(...this.entryWay(checkin), STEP.queue, this.queueAt(checkin));
      steps.push(...this.entryWay(checkpoint), STEP.queue, this.queueAt(checkpoint), STEP.walk, this.airsideField(checkpoint), STEP.floor, FLOOR.airside, STEP.notify, EVENT.airside);
    }
    this.people.setScript(id, steps);
    if (curbRoute) {
      if (curbRoute.vehicleId >= 0) this.curbWalks.bindPerson(id, curbRoute.vehicleId, 'dropOff', this.now);
      this.followCurb(id, curbRoute.points, CURB_FLOW.entering);
    }
  }

  private addParty(kind: number, floor: number, x: number, y: number, size: number, visit: Visit | null, identity?: { speed: number; colour: number; seed: number }, landing?: LandingParty): number {
    const speed = identity ? identity.speed : this.speed(size);
    const colour = identity ? identity.colour : this.colour();
    const seed = identity ? identity.seed : this.rng.int(0x10000) | (this.rng.int(0x10000) << 16);
    const id = this.people.add(ROLE.passenger, floor, x, y, speed, colour, seed, size, landing?.serial);
    if (id < 0) return -1;
    if (landing) {
      landing.person = id;
      this.people.arrivalLook[id] = landing.look ?? -1;
      this.people.cabinLuggage[id] = landing.bags;
    }
    this.people.flags[id] = kind | (visit && (kind === KIND.departing ? visit.rotation.internationalOut : visit.rotation.customs) ? INTERNATIONAL : 0);
    this.people.visit[id] = visit ? visit.id : -1;
    this.receipts.delete(id);
    this.shopPlans.delete(id);
    this.bags[id] = 0;
    this.activityPlace[id] = -1;
    this.carouselOf[id] = -1;
    this.leaveBy[id] = -1;
    this.boardAt[id] = -1;
    this.curbExitDoor[id] = -1;
    this.garageExitWay[id] = -1;
    this.kioskPlace[id] = -1;
    this.kioskNextCheckin[id] = -1;
    if (visit && kind === KIND.departing) this.partiesOf.get(visit.id)?.add(id);
    return id;
  }

  private shopPlanOf(person: number) {
    const plan = this.shopPlans.get(person);
    return plan && plan.serial === this.people.serial[person] ? plan : undefined;
  }

  /** What happens next for a departing party just through security (or out of a restroom). */
  private afterSecurity(person: number, visit: Visit): void {
    const holdroom = this.holdroomOf(visit);
    if (!holdroom) return;
    if (departureClosed(visit)) {
      this.missed(person, visit.outboundCancelled);
      return;
    }
    const spare = this.boardingStarts(visit) - this.now;
    // Some go to a restroom first, once.
    if (!(this.people.flags[person] & RESTROOM_DONE) && !visit.boardingOpen && spare > CONFIG.restrooms.spare && this.restroomRng.chance(CONFIG.restrooms.chance)) {
      const restroom = this.nearestRestroom(person);
      if (restroom) {
        this.people.flags[person] |= RESTROOM_DONE;
        this.activityPlace[person] = restroom.place.id;
        this.people.setScript(person, [...this.toRestroom(restroom), STEP.notify, EVENT.atRestroom]);
        return;
      }
    }
    const demand = CONFIG.concessions.demand;
    if (visit.boardingOpen || spare < demand.minSpareSeconds) {
      this.walkToGate(person, visit, holdroom);
      return;
    }
    let plan = this.shopPlanOf(person);
    if (!plan) {
      // Arrival-time-dependent multi-stop decision rule calibrated to the 2018 SFO Customer Survey.
      const x = Math.max(-1, Math.min(1, (spare / 60 - 80) / 60));
      const c = this.people.flags[person] & CONNECTING ? 1 : 0;
      const pBoth = demand.bothBase + demand.bothTimeSlope * x + demand.bothTransferBonus * c;
      const pFood = demand.foodBase + demand.foodTimeSlope * x + demand.foodTransferBonus * c;
      const pStore = demand.storeBase + demand.storeTimeSlope * x;
      const budget = this.shopRng.next();
      const u = this.shopRng.next();
      const wants: ('food' | 'shop' | 'browse' | 'lounge')[] = [];
      if (u < pBoth) {
        if (this.shopRng.chance(0.5)) wants.push('shop', 'food');
        else wants.push('food', 'shop');
      } else if (u < pBoth + pFood) {
        wants.push('food');
      } else if (u < pBoth + pFood + pStore) {
        wants.push('shop');
      }
      if (!wants.includes('shop') && this.shopRng.chance(demand.browseChance)) {
        wants.push('browse');
      }
      if (!wants.length && this.shopRng.chance(demand.loungeChance)) {
        wants.push('lounge');
      }
      plan = {
        serial: this.people.serial[person],
        wants,
        currentIntent: null,
        budget,
        boughtFood: false,
        boughtShop: false,
      };
      this.shopPlans.set(person, plan);
    }
    this.nextStop(person, visit, holdroom, plan);
  }

  /** Choose the next viable concession or lounge stop from a party's remaining itinerary, or head to its gate. */
  private nextStop(
    person: number,
    visit: Visit,
    holdroom: Place,
    plan: {
      serial: number;
      wants: ('food' | 'shop' | 'browse' | 'lounge')[];
      currentIntent: 'food' | 'shop' | 'browse' | 'lounge' | null;
      budget: number;
      boughtFood: boolean;
      boughtShop: boolean;
    },
  ): void {
    plan.currentIntent = null;
    if (visit.boardingOpen || departureClosed(visit)) {
      plan.wants.length = 0;
      if (departureClosed(visit)) this.missed(person, visit.outboundCancelled);
      else this.walkToGate(person, visit, holdroom);
      return;
    }
    const p = this.people;
    const size = p.size[person];
    const speed = Math.max(0.5, p.speed[person]);
    const boardingAt = this.boardingStarts(visit);
    const intlOut = Boolean(visit.rotation.internationalOut);
    const demand = CONFIG.concessions.demand;
    const tiers = CONFIG.concessions.tiers;
    const gateBuffer = CONFIG.concessions.checkout.gateBuffer;
    const nearby = this.shopsNear(holdroom);
    const grid = this.plan.grids[FLOOR.airside];
    const curX = p.x[person];
    const curY = p.y[person];
    const curCell = grid.cellAt(curX, curY);

    while (plan.wants.length) {
      const intent = plan.wants.shift()!;
      if (intent === 'lounge') {
        const spare = boardingAt - this.now;
        if (spare < CONFIG.travellers.keepTime.margin + 120) continue;
        const lounges = nearby.filter(({ shop }) => shop.kind === 'lounge');
        if (!lounges.length) continue;
        const pick = this.shopRng.pick(lounges);
        plan.currentIntent = 'lounge';
        this.activityPlace[person] = pick.shop.id;
        p.setScript(person, [STEP.walk, this.field(pick.shop), STEP.notify, EVENT.atShop]);
        return;
      }
      if (intent === 'food' && plan.boughtFood) continue;
      if (intent === 'shop' && plan.boughtShop) continue;
      if (!tradingHours(this.now)) continue;
      const kind = intent === 'food' ? 'food' : 'shop';
      const reserve = kind === 'food' ? demand.foodReserveSeconds : demand.shopReserveSeconds;
      const candidates: { shop: Place; dist: number; weight: number }[] = [];
      for (const entry of nearby) {
        const { shop, dist } = entry;
        if (shop.kind !== kind) continue;
        if (!this.canVisitShop(shop, size, intlOut)) continue;
        const tier = this.concessions.tierOf(shop.id);
        if (!tier) continue;
        if (kind === 'shop') {
          if (tier === 'specialty' && plan.budget >= demand.specialtyChance) continue;
          if (tier === 'luxury' && plan.budget >= demand.luxuryChance) continue;
        }
        const walkTo = this.onFoot(FLOOR.airside, curCell, curX, curY, shop) / speed;
        const walkBack = dist / speed;
        if (!Number.isFinite(walkTo) || this.now + walkTo + walkBack + gateBuffer + reserve > boardingAt) continue;
        const lineLen = this.checkouts.line(shop.id).length;
        const weight = tiers[tier].appeal / ((100 + dist) * (1 + lineLen) ** 2);
        candidates.push({ shop, dist, weight });
      }
      if (!candidates.length) continue;
      const chosen = this.shopRng.weighted(candidates, (c) => c.weight);
      plan.currentIntent = intent;
      this.activityPlace[person] = chosen.shop.id;
      p.setScript(person, [STEP.walk, this.field(chosen.shop), STEP.notify, EVENT.atShop]);
      return;
    }

    this.walkToGate(person, visit, holdroom);
  }

  /** Remember the destination from the start of the walk. A change
   * can catch someone on the way to a seat, or already sitting in it. */
  private gatePlan(person: number, visit: Visit, gate: Place) {
    let plan = this.gatePlans.get(visit);
    if (!plan) this.gatePlans.set(visit, plan = { posted: gate, next: Infinity, parties: new Map() });
    const serial = this.people.serial[person];
    let party = plan.parties.get(person);
    if (!party || party.serial !== serial) {
      party = { serial, gate, notice: Infinity, moved: false };
      plan.parties.set(person, party);
    }
    return party;
  }

  private walkToGate(person: number, visit: Visit, gate: Place): void {
    if (!visit.boardingOpen) {
      const party = this.gatePlan(person, visit, gate);
      if (party.gate !== gate) party.moved = true;
      party.gate = gate;
      party.notice = Infinity;
    }
    // The ordinary walking step gets a seated party up through the aisle
    // in front of its own row. Its seats become available as it stands.
    this.people.setScript(person, [STEP.walk, this.gateField(gate), STEP.notify, EVENT.atGate]);
  }

  private announceGate(visit: Visit, now: number): void {
    const plan = this.gatePlans.get(visit);
    if (!plan) return;
    const gate = this.holdroomOf(visit);
    if (!gate || (gate === plan.posted && now < plan.next)) return;
    const changed = plan.posted !== gate;
    plan.posted = gate;
    plan.next = Infinity;
    const p = this.people;
    for (const [id, party] of plan.parties) {
      if (party.gate === gate || !p.alive[id] || p.serial[id] !== party.serial ||
          p.visit[id] !== visit.id || !this.partiesOf.get(visit.id)?.has(id)) continue;
      // A subsequent change supersedes the earlier notice. A party still
      // at the reinstated gate can stay put. Seeing the sign on arrival
      // also overrides the timer (atGate).
      if (changed) {
        const rng = this.rng.fork('gate notice ' + visit.id + ' ' + gate.id + ' ' + party.serial);
        party.notice = now + rng.range(...CONFIG.turnaround.gateNotice);
      }
      if (now >= party.notice) this.walkToGate(id, visit, gate);
      else plan.next = Math.min(plan.next, party.notice);
    }
  }

  /** When boarding of a flight starts. */
  private boardingStarts(visit: Visit): number {
    return visit.etd - CONFIG.turnaround.boardingStarts[AIRCRAFT[visit.rotation.type].body] * 60;
  }

  /**
   * A departing party has reached its gate: it sits down if there is a seat, or stands about,
   * until its boarding group is called; or goes straight to the line if boarding has begun.
   * `placed` is a party put there at a mid-day start, already in its seat.
   */
  private atGate(person: number, visit: Visit, placed = false): void {
    const holdroom = this.holdroomOf(visit);
    if (!holdroom) return;
    if (departureClosed(visit)) {
      this.missed(person, visit.outboundCancelled);
      return;
    }
    const board = [STEP.walk, this.gateField(holdroom), STEP.queue, this.queueAt(holdroom), STEP.notify, EVENT.board];
    if (visit.boardingOpen) {
      const openedAt = this.boardingOpenedAt.get(visit.id);
      if (openedAt !== undefined) {
        const group = this.boardingGroupOf(person, visit, this.rng);
        const callAt = openedAt + boardingGroupDelay(visit, openedAt, this.rng, group);
        const wait = Math.floor(callAt - this.now);
        if (wait > 0 && this.now + wait < visit.etd - CONFIG.turnaround.doorsClose * 60 - 60) {
          this.people.setScript(person, [STEP.wait, wait, ...board]);
          return;
        }
      }
      this.people.setScript(person, board);
      return;
    }
    const party = this.gatePlan(person, visit, holdroom);
    if (party.gate !== holdroom) {
      this.walkToGate(person, visit, holdroom);
      return;
    }
    const rng = party.moved ? this.rng.fork('new seat ' + visit.id + ' ' + holdroom.id + ' ' + party.serial) : this.rng;
    // Someone still on the way to a seat at the instant the gate opens
    // misses the waiting-room announcement. Check their pass on arrival
    // instead of sending them straight to the first group's scanner.
    const until = [STEP.until, this.signalOf(visit), STEP.notify, EVENT.atGate];
    // Seats shared with the next gate can be more than 50 m from the reader.
    // After a move stay within earshot, standing here if no nearby row fits.
    const seat = this.takeSeats(person, holdroom, 'gate', rng, party.moved ? CONFIG.turnaround.gateCallRadius : Infinity);
    if (seat >= 0) {
      this.people.setScript(person, [STEP.sit, seat, ...until]);
      if (placed) {
        // Already in the seat.
        this.people.x[person] = this.people.px[person] = this.fittings.seats[seat * 3];
        this.people.y[person] = this.people.py[person] = this.fittings.seats[seat * 3 + 1];
      }
      return;
    }
    // No seat: a place to stand near the gate, one walked to straight without passing a wall, a
    // piece of furniture or a rope, if there is one.
    const spots = this.around(holdroom, 16, 30, holdroom.heading, rng);
    const level = this.people.obstacles?.[holdroom.floor];
    const clear = level ? spots.filter((p) => !level.crosses(this.people.x[person], this.people.y[person], ...this.people.pointAt(p))) : spots;
    this.people.setScript(person, [STEP.point, rng.pick(clear.length ? clear : spots), ...until]);
  }

  /** A departing party has reached the shop, café or lounge it made for: it browses, eats or sits, then goes to its next stop or gate. */
  private atShop(person: number, visit: Visit): void {
    const shop = this.plan.places[this.activityPlace[person]];
    const holdroom = this.holdroomOf(visit);
    if (!shop || !holdroom) {
      this.leaveShop(person, visit);
      return;
    }
    const intlOut = Boolean(visit.rotation.internationalOut);
    if (visit.boardingOpen || !this.canVisitShop(shop, this.people.size[person], intlOut)) {
      this.leaveShop(person, visit);
      return;
    }
    // Food bypasses browsing and does not require the 900 s sit-down meal margin for a quick takeaway.
    if (shop.kind === 'food') {
      this.joinTill(person, visit);
      return;
    }
    const spare = this.boardingStarts(visit) - this.now;
    const keep = CONFIG.travellers.keepTime;
    const aisles = this.aislePoints.get(shop.id);
    const options = aisles?.length ? aisles : this.around(shop, 7, 10);
    // A customer walks straight from one spot to the next: of the spots, one reached from where
    // they are without passing a shelf, a wall or a rope, if there is one; and, when they go on to
    // the till after, one from which the till is in reach too.
    const level = this.people.obstacles?.[shop.floor];
    const clear = (from: number | [number, number], to: number): boolean => {
      const [ax, ay] = typeof from === 'number' ? this.people.pointAt(from) : from;
      const [bx, by] = this.people.pointAt(to);
      return !level || !level.crosses(ax, ay, bx, by);
    };
    const stand = (from: number | [number, number], then = -1): number => {
      const good = options.filter((p) => clear(from, p) && (then < 0 || clear(p, then)));
      return this.rng.pick(good.length ? good : options);
    };
    const here: [number, number] = [this.people.x[person], this.people.y[person]];
    if (shop.kind === 'lounge') {
      const meant = this.rng.range(...keep.stay);
      const dwell = Math.round(Math.min(spare - keep.margin, meant));
      if (dwell < 120) {
        this.leaveShop(person, visit);
        return;
      }
      const seat = this.takeSeats(person, shop, 'lounge');
      const at = seat >= 0 ? [STEP.sit, seat] : [STEP.point, stand(here)];
      // Sat in comfort, with no calls for flights, a few lose track of the time.
      this.people.setScript(person, [...at, STEP.wait, Math.round(stayFor(meant, spare, keep, this.lingerRng).seconds), STEP.notify, EVENT.leaveShop]);
      return;
    }
    // Retail browsing: 45 + 375 U^2 seconds capped by remaining time after the gate walk, gate margin and checkout reserve.
    const demand = CONFIG.concessions.demand;
    const [cx, cy] = this.counters.get(shop.id)?.customer ?? [shop.x, shop.y];
    const walkBack = this.onFoot(shop.floor, this.plan.grids[shop.floor].cellAt(cx, cy), cx, cy, holdroom) / Math.max(0.5, this.people.speed[person]);
    const maxDwell = spare - walkBack - CONFIG.concessions.checkout.gateBuffer - demand.browseCheckoutReserve;
    const meant = demand.browseRange[0] + demand.browseRange[1] * this.shopRng.next() ** 2;
    const dwell = Math.round(Math.min(maxDwell, meant));
    if (dwell < demand.browseMinSeconds) {
      this.leaveShop(person, visit);
      return;
    }
    const half = Math.round(dwell / 2);
    const first = stand(here);
    const second = stand(first, this.tillPoints.get(shop.id)?.[0] ?? -1);
    this.people.setScript(person, [STEP.point, first, STEP.wait, half, STEP.point, second, STEP.wait, dwell - half, STEP.notify, EVENT.shop]);
  }

  /** The walk back depends on the actual route and this party's walking pace. */
  private joinTill(person: number, visit: Visit): void {
    const shop = this.plan.places[this.activityPlace[person]];
    const gate = this.holdroomOf(visit);
    const p = this.people;
    const plan = this.shopPlanOf(person);
    const intlOut = Boolean(visit.rotation.internationalOut);
    const buying = shop?.kind === 'food' || (plan ? plan.currentIntent === 'shop' : this.rng.chance(CONFIG.concessions.retailPurchaseChance));
    const dup = shop?.kind === 'food' ? plan?.boughtFood : plan?.boughtShop;
    if (shop && gate && (shop.kind === 'food' || shop.kind === 'shop') && buying && !dup
      && !visit.boardingOpen && !departureClosed(visit)
      && this.concessions.hasOutlet(shop.id)
      && (this.concessions.categoryOf(shop.id) !== 'dutyFree' || intlOut)) {
      const [x, y] = this.counters.get(shop.id)?.customer ?? [shop.x, shop.y];
      const walk = this.onFoot(shop.floor, this.plan.grids[shop.floor].cellAt(x, y), x, y, gate) / p.speed[person];
      const latest = this.boardingStarts(visit) - walk - CONFIG.concessions.checkout.gateBuffer;
      const order = this.checkouts.join({
        shop: shop.id, kind: shop.kind, places: this.tillPoints.get(shop.id)?.length ?? 0,
        person, serial: p.serial[person], size: p.size[person], latest,
      }, this.now, this.staffedShop(shop.id));
      if (order) {
        this.moveUp(shop.id, this.checkouts.line(shop.id).length - 1);
        return;
      }
    }
    this.leaveShop(person, visit);
  }

  /** Only the people behind the vacated position need a new walk. */
  private moveUp(shop: number, from: number): void {
    const line = this.checkouts.line(shop);
    const points = this.tillPoints.get(shop)!;
    for (let i = from; i < line.length; i++) {
      const { person, serial } = line[i];
      if (!this.people.alive[person] || this.people.serial[person] !== serial) continue;
      this.people.setScript(person, i === 0 ? [STEP.point, points[0], STEP.notify, EVENT.atTill] : [STEP.point, points[i]]);
    }
  }

  private cancelOrder(order: Order): void {
    const { person, shop, serial } = order;
    const i = this.checkouts.line(shop).indexOf(order);
    if (i < 0) return;
    if (order.started !== null) {
      const staff = this.cashier(order);
      if (staff >= 0 && this.people.doing[staff] === DOING.ring) this.people.setDoing(staff, DOING.none, 0);
      if (this.people.serial[person] === serial && this.people.doing[person] === DOING.pay) this.people.setDoing(person, DOING.none, 0);
    }
    this.checkouts.cancel(order);
    this.moveUp(shop, i);
  }

  /** A lone clerk closing for a break finishes the current party. The
   * counter stops taking new orders until somebody covers the post. */
  private cashier(order: Order): number {
    const key = `shop:${order.shop}`;
    const held = this.posts.get(key);
    if (order.started !== null && held?.onBreak === 'closing' && this.atPost(held.holder)) return held.holder.id;
    return this.workerAt(key);
  }

  private tendCounters(): void {
    const people = this.people;
    for (const order of this.checkouts.pending()) {
      const { person, serial, shop } = order;
      if (!people.alive[person] || people.serial[person] !== serial || this.activityPlace[person] !== shop) {
        this.cancelOrder(order);
        continue;
      }
      const visit = this.book.visits.get(people.visit[person]);
      if (!visit || visit.boardingOpen || departureClosed(visit) || (order.started === null && this.now > order.giveUp)
        || !this.concessions.canServe(shop, order.size, this.now, this.cashier(order) >= 0)) {
        this.cancelOrder(order);
        if (visit) this.leaveShop(person, visit);
        else this.missed(person);
      }
    }
  }

  /** Neither the approach nor the wait for the party ahead is service time. */
  private atTill(person: number, visit: Visit): void {
    const order = this.checkouts.order(person, this.people.serial[person]);
    const clerk = order ? this.workerAt(`shop:${order.shop}`) : -1;
    if (!order || visit.boardingOpen || departureClosed(visit) || !this.checkouts.start(order, this.now, clerk >= 0)) {
      if (order) this.cancelOrder(order);
      this.leaveShop(person, visit);
      return;
    }
    this.people.setDoing(clerk, DOING.ring, this.now + order.handling);
    this.people.setScript(person, [STEP.delay, order.handling, STEP.notify, EVENT.tender, STEP.delay, order.payment, STEP.notify, EVENT.paid]);
  }

  private checkout(person: number, visit: Visit): void {
    const order = this.checkouts.order(person, this.people.serial[person]);
    if (!order) {
      this.leaveShop(person, visit);
      return;
    }
    const sale = !visit.boardingOpen && !departureClosed(visit) && this.checkouts.pay(order, this.now, this.cashier(order) >= 0);
    if (!sale) {
      this.cancelOrder(order);
      this.leaveShop(person, visit);
      return;
    }
    this.moveUp(order.shop, 0);
    this.stats.takings[sale.area] = (this.stats.takings[sale.area] ?? 0) + sale.cents / 100;
    const prev = this.receipts.get(person);
    const entry = { shop: order.shop, kind: order.kind, method: order.method, cents: sale.cents, time: this.now };
    if (prev && prev.serial === order.serial) prev.items.push(entry);
    else this.receipts.set(person, { serial: order.serial, items: [entry] });
    const plan = this.shopPlanOf(person);
    if (plan) {
      if (order.kind === 'food') plan.boughtFood = true;
      else plan.boughtShop = true;
    }
    if (order.kind === 'food') {
      const keep = CONFIG.travellers.keepTime;
      const spare = this.boardingStarts(visit) - this.now;
      const meant = this.rng.range(...keep.stay);
      if (Math.round(Math.min(spare - keep.margin, meant)) >= 120) {
        // Over a meal or a drink, a few lose track of time. Everyone else
        // keeps the time they need for the gate. Without a table, take it along.
        const dwell = Math.round(stayFor(meant, spare, keep, this.lingerRng).seconds);
        const seat = this.takeSeats(person, this.plan.places[order.shop], 'food');
        if (seat >= 0) {
          this.people.setScript(person, [STEP.sit, seat, STEP.wait, dwell, STEP.notify, EVENT.leaveShop]);
          return;
        }
      }
    }
    this.leaveShop(person, visit);
  }

  private leaveShop(person: number, visit: Visit): void {
    this.activityPlace[person] = -1;
    const gate = this.holdroomOf(visit);
    if (!gate || departureClosed(visit)) {
      this.shopPlans.delete(person);
      this.missed(person, visit.outboundCancelled);
      return;
    }
    const plan = this.shopPlanOf(person);
    if (!visit.boardingOpen && plan && plan.wants.length > 0) {
      this.nextStop(person, visit, gate, plan);
      return;
    }
    this.walkToGate(person, visit, gate);
  }

  /** The flight left without this departing party, or never came: it goes home. */
  private missed(person: number, cancelled = false): void {
    const people = this.people;
    // Led away by an officer at a checkpoint, or behind its door with them: as long as the hold
    // lasts, whatever becomes of their flight, and home once let go (`EVENT.released`). Until 10
    // December the doors closing on their flight sent them home from behind the door at once,
    // 357.5 s into a hold of 480 s at the least (Checkpoint F, seed 4 from 09:35).
    const held = this.held.get(person);
    if (held && held.state === 'led' && held.serial === people.serial[person]) {
      held.missed = cancelled || held.missed === true;
      return;
    }
    const ticket = this.internationalConnections.get(people.serial[person]);
    if (ticket) {
      if (this.rebook(person, ticket)) return;
      this.stats.internationalConnections[cancelled ? 'cancelled' : 'missed'] += people.size[person];
      this.internationalConnections.delete(people.serial[person]);
    }
    const within = this.withinRestroom(person);
    this.leaveRestroom(person);
    const order = this.checkouts.order(person, people.serial[person]);
    if (order) this.cancelOrder(order);
    this.shopPlans.delete(person);
    this.activityPlace[person] = -1;
    this.forgetHeld(person);
    people.flags[person] |= MISSED;
    const visit = this.book.visits.get(people.visit[person]);
    this.partyBoardingGroup.delete(people.serial[person]);
    if (visit) this.outboundCabins.get(visit)?.cancel(people.serial[person]);
    if (cancelled) this.stats.departing.cancelled += people.size[person];
    else this.stats.departing.missed += people.size[person];
    if (!cancelled && people.flags[person] & CONNECTING) this.stats.connecting.missed += people.size[person];
    if (visit) this.partiesOf.get(visit.id)?.delete(person);
    const area = visit ? this.areaOf(visit) : 'B';
    if (!cancelled && visit && this.offloadBags(person, visit, area)) {
      this.outByTheDoorway(person, within);
      return;
    }
    this.leaveBuilding(person, area, 'pickup');
    this.outByTheDoorway(person, within);
  }

  /** A departing party's checked bags, by their ids, on flight `visit`: kept until its doors close. */
  private checked(visit: Visit, person: number, ids: number[]): void {
    if (!ids.length) return;
    let parties = this.checkedOf.get(visit.id);
    if (!parties) this.checkedOf.set(visit.id, parties = new Map());
    const serial = this.people.serial[person];
    const known = parties.get(person);
    if (known?.serial === serial) known.ids.push(...ids);
    else parties.set(person, { serial, ids: [...ids] });
    const direction = this.people.flags[person] & CONNECTING ? 'transfer' : 'departing';
    for (const id of ids) {
      const prev = this.caseOwners.get(id);
      this.recordCaseOwner(id, { ...prev, serial, visitId: visit.id, direction, recordedAt: prev?.recordedAt ?? this.now });
    }
  }

  private recordCaseOwner(id: number, record: CaseOwnerRecord): void {
    if (this.caseOwners.get(id)?.recordedAt !== record.recordedAt) this.ownerTimes.push(id, record.recordedAt);
    this.caseOwners.set(id, record);
    if (record.serial > 0) {
      let list = this.ownedBySerial.get(record.serial);
      if (!list) this.ownedBySerial.set(record.serial, (list = []));
      if (!list.includes(id)) list.push(id);
    }
  }

  /**
   * A party not aboard flight `visit`, on which it checked bags: on a flight abroad its bags are
   * asked off, those bound for the hold or in it (src/sim/behaviour/baggage/match.ts), and it goes
   * down to the baggage service office of its area's claim hall to collect them once they are
   * there. Whether it goes; on a flight within the US its bags fly without it.
   */
  private offloadBags(person: number, visit: Visit, area: string): boolean {
    const parties = this.checkedOf.get(visit.id);
    const checked = parties?.get(person);
    parties?.delete(person);
    if (!checked || checked.serial !== this.people.serial[person] || bagFliesAlone(visit.rotation.internationalOut ? 'abroad' : 'domestic')) return false;
    const offload = this.ramp.offload(visit, checked.ids, this.now, Math.round(this.serviceRng.range(...CONFIG.baggageService.offload.respond)));
    if (!offload) return false;
    const office = this.officeFor(area);
    this.collecting.set(person, { office, offload, area, due: NaN, placed: false, waiting: false, serial: this.people.serial[person] });
    this.reportAt.set(person, office);
    const people = this.people;
    const steps: number[] = [];
    steps.push(...(people.floor[person] === FLOOR.airside ? this.outBy(area, office.service.floor) : this.ontoFloor(person, office.service.floor, office.place)).steps);
    people.setScript(person, [...steps, STEP.walk, office.lineField, STEP.notify, EVENT.atService]);
    return true;
  }

  /** The baggage service office of an area's claim hall for flights within the US, the one those leaving by the area come down to; else the nearest to its way out. */
  private officeFor(area: string): ServiceState {
    const hall = this.plan.claim.get(area)?.domestic;
    const own = hall && this.serviceOfHall.get(hall.id);
    if (own) return own;
    const out = this.plan.exit.get(area) ?? [...this.plan.exit.values()][0];
    let best = this.services[0];
    for (const s of this.services) if (out && Math.hypot(s.service.x - out.x, s.service.y - out.y) < Math.hypot(best.service.x - out.x, best.service.y - out.y)) best = s;
    if (!best) throw new Error('no baggage service office to send bags taken off a flight to');
    return best;
  }

  /** Script the way out of the building from wherever the walker is. */
  private leaveBuilding(person: number, area: string, by: PlaceKind): void {
    const people = this.people;
    const floor = by === 'pickup' ? FLOOR.arrivals : FLOOR.landside;
    // Off the airside, the way out nearest where they come off it; else the nearest where they
    // stand, which they come down to the arrivals floor on their way to, if it is there.
    let out: { steps: number[]; at: { x: number; y: number } | undefined };
    let way: Place | null;
    if (people.floor[person] === FLOOR.airside) {
      out = this.outBy(area, floor);
      const here = out.at ?? { x: people.x[person], y: people.y[person] };
      way = this.nearestWay(here, by) ?? this.nearestWay(here, 'pickup');
    } else {
      const here = people.curbTarget(person) ?? { x: people.x[person], y: people.y[person] };
      way = this.nearestWay(here, by) ?? this.nearestWay(here, 'pickup');
      out = this.ontoFloor(person, floor, way);
    }
    const steps = [...out.steps];
    // A passenger with no BART ticket buys one at the machines on the way.
    const machines = way && people.role[person] === ROLE.passenger ? this.machines.get(way.id) : undefined;
    if (machines && this.ticketRng.chance(CONFIG.tickets.buy)) {
      this.ticketWay[person] = way!.id;
      people.setScript(person, [...steps, STEP.walk, machines.field, STEP.notify, EVENT.atMachines]);
      return;
    }
    people.setScript(person, [...steps, ...this.toWay(person, way)]);
  }

  /** On to a way out, and out: by train, waiting at the station until one stands there with its doors open, and getting on; at Arrivals curb, walking out through an open door to a pick-up car; by garage, heading to the garage skybridge/elevator to walk out to their parked car. */
  private toWay(person: number, way: Place | null): number[] {
    if (way?.kind === 'pickup' && way.floor === FLOOR.arrivals) {
      const anchor = this.curbWalks.pickArrivalsDoor(way, this.plan.field(way), this.curbRng, this.people.size[person]);
      if (anchor) {
        this.curbExitDoor[person] = anchor.index;
        return [STEP.walk, anchor.fieldId, STEP.point, anchor.pointId, STEP.notify, EVENT.exitCurb];
      }
    }
    if (
      way?.kind === 'garage' &&
      this.people.role[person] === ROLE.passenger &&
      this.kind(person) === KIND.arriving &&
      (this.people.flags[person] & LEAVING) !== 0 &&
      this.garageWalks.hasGarage(way.name)
    ) {
      this.garageExitWay[person] = way.id;
      return [STEP.walk, this.field(way), STEP.notify, EVENT.exitGarage];
    }
    const steps: number[] = [];
    if (way) steps.push(STEP.walk, this.field(way));
    const station = way && this.trainsRun ? this.stationOfWay.get(way.id) : undefined;
    if (station) {
      this.boardAt[person] = this.stationList.indexOf(station);
      steps.push(STEP.until, station.signal, STEP.notify, EVENT.aboard);
    }
    steps.push(STEP.notify, EVENT.leave, STEP.leave, 0);
    return steps;
  }

  /**
   * Walk someone along a way of waypoints on a curb or a garage's deck, bent round the viaducts'
   * columns in it, on the walk and out of the walls where there is such a way round (`PierClearance`).
   */
  private followCurb(id: number, points: readonly CurbWaypoint[], flow: typeof CURB_FLOW.entering | typeof CURB_FLOW.leaving): void {
    const walls = this.people.obstacles?.[this.people.floor[id]];
    const paving = this.plan.paving;
    const round = this.piers.round(points, {
      clear: (x, y, h, margin = CONFIG.walking.piers.walkMargin) => paving.clear(x, y, h, margin),
      blocked: walls ? (ax, ay, bx, by) => walls.crosses(ax, ay, bx, by) : undefined,
    });
    this.people.followCurb(id, round, flow);
  }

  /** Step out through the chosen Arrivals door onto the sidewalk and walk to a waiting pick-up vehicle. */
  private exitByCurb(person: number): void {
    const anchor = this.curbWalks.doorAt(this.curbExitDoor[person]);
    this.curbExitDoor[person] = -1;
    if (!anchor) {
      this.finishCurbLeave(person);
      return;
    }
    const hasBags = this.people.luggage[person] > 0 || this.people.cabinLuggage[person] > 0;
    const route = this.curbWalks.outwardRoute(anchor, this.curbRng, hasBags, this.people.size[person]);
    this.people.setScript(person, []);
    if (route.vehicleId >= 0) this.curbWalks.bindPerson(person, route.vehicleId, 'pickUp', this.now);
    this.followCurb(person, route.points, CURB_FLOW.leaving);
  }

  /** Handle trunk unloading/loading and farewell/boarding actions during an outdoor curb or garage deck walk. */
  private onCurbAction(person: number, action: CurbAction): void {
    if (!this.people.alive[person]) return;
    if (action === 'unloadBags') {
      const pending = this.pendingCurbLuggage.get(person);
      if (pending) {
        this.pendingCurbLuggage.delete(person);
        this.people.luggage[person] = pending.luggage;
        this.people.cabinLuggage[person] = pending.cabinLuggage;
      }
    } else if (action === 'loadBags') {
      this.people.luggage[person] = 0;
      this.people.cabinLuggage[person] = 0;
      this.people.departureCases.delete(person);
      this.reclaim.forget(this.people.serial[person]);
    }
    if (this.garageWalks.isWalking(person)) {
      this.garageWalks.onAction(person, action, this.now);
      return;
    }
    this.curbWalks.onAction(person, action, this.now);
  }

  /** Step a newly parked departing party out of their garage car empty-handed to unload the trunk and walk to the elevator core. */
  private spawnOnGarageDeck(rider: GarageDepartingRider, points: readonly import('./people.ts').CurbWaypoint[], unloadsBags: boolean): number {
    const visit = this.book.visits.get(rider.visit);
    if (!visit || departureClosed(visit)) {
      if (visit?.outboundCancelled) this.stats.departing.cancelled += rider.size;
      else this.stats.departing.missed += rider.size;
      return -1;
    }
    const id = this.people.add(ROLE.passenger, FLOOR.landside, points[0].x, points[0].y, rider.speed, rider.colour, rider.seed, rider.size);
    if (id < 0) {
      visit.boarded += rider.size;
      this.stats.departing.boarded += rider.size;
      this.ramp.accept(visit, rider.bags, this.now, false);
      return -1;
    }
    this.people.flags[id] = KIND.departing | (visit.rotation.internationalOut ? INTERNATIONAL : 0);
    this.people.visit[id] = visit.id;
    this.bags[id] = rider.bags;
    this.activityPlace[id] = -1;
    this.carouselOf[id] = -1;
    this.leaveBy[id] = -1;
    this.boardAt[id] = -1;
    this.curbExitDoor[id] = -1;
    this.garageExitWay[id] = -1;
    this.kioskPlace[id] = -1;
    this.kioskNextCheckin[id] = -1;
    const targetLuggage = Math.min(LUGGAGE_SHOWN, rider.bags);
    const targetCabin = rider.bags > 0 ? 0 : rider.cabin;
    if (rider.bags > 0 && rider.checkin >= 0) {
      // The cases they check in, by the numbers they go by from the trunk to the aircraft's hold:
      // carried in through the elevator to check-in (`enterAt`). Until 9 December they had numbers
      // of their own on the deck, and others again in the hall.
      const ids = Array.from({ length: rider.bags }, () => this.ramp.caseId());
      this.people.departureCases.set(id, ids);
      const serial = this.people.serial[id];
      for (const caseId of ids) this.recordCaseOwner(caseId, { serial, visitId: visit.id, direction: 'departing', checkinPlace: rider.checkin, recordedAt: this.now });
    }
    if (unloadsBags && (targetLuggage > 0 || targetCabin > 0)) {
      this.people.luggage[id] = 0;
      this.people.cabinLuggage[id] = 0;
      this.pendingCurbLuggage.set(id, { luggage: targetLuggage, cabinLuggage: targetCabin });
    } else {
      this.people.luggage[id] = targetLuggage;
      this.people.cabinLuggage[id] = targetCabin;
    }
    this.people.setScript(id, []);
    this.followCurb(id, points, CURB_FLOW.entering);
    return id;
  }

  /**
   * From a garage's deck into its elevator, on the way down into the hall: out of sight where they
   * will step out, at the terminal's end of the ride, until it ends (`enterFromGarageElevator`), and
   * the same traveller all the way, serial, party and bags. Until 9 December they were taken out of
   * `People` here and someone new made in the hall, so that the inspector and the camera following
   * them let go at the elevator.
   */
  private intoGarageElevator(person: number): void {
    const people = this.people;
    // Bags not yet out of the trunk come with them.
    const pending = this.pendingCurbLuggage.get(person);
    if (pending) {
      this.pendingCurbLuggage.delete(person);
      people.luggage[person] = pending.luggage;
      people.cabinLuggage[person] = pending.cabinLuggage;
    }
    const ride = this.garageWalks.enterElevator(person, people.serial[person], this.now);
    const way = ride ? this.plan.places[ride.way] : undefined;
    if (!way) {
      people.remove(person);
      return;
    }
    people.stepAway(person, way.floor, way.x, way.y, this.plan.heightAt(way.floor, way.x, way.y));
  }

  /** Step a departing garage party out of the garage skybridge/elevator inside the terminal hall toward kiosks, check-in and security. */
  private enterFromGarageElevator(rider: GarageElevatorIn): void {
    const people = this.people;
    // Who walked into the elevator on the deck, kept out of sight since (`intoGarageElevator`).
    const person = rider.person >= 0 && people.alive[rider.person] && people.serial[rider.person] === rider.serial ? rider.person : -1;
    const visit = this.book.visits.get(rider.visit);
    if (!visit || departureClosed(visit)) {
      if (visit?.outboundCancelled) this.stats.departing.cancelled += rider.size;
      else this.stats.departing.missed += rider.size;
      if (person >= 0) {
        people.events?.left(person);
        people.remove(person);
      }
      return;
    }
    const way = this.plan.places[rider.way];
    const checkin = rider.checkin >= 0 ? this.plan.places[rider.checkin] : undefined;
    this.enterAt(visit, rider.size, rider.bags, way, checkin, person >= 0 ? { person } : { speed: rider.speed, colour: rider.colour, seed: rider.seed });
  }

  /** Enter the enclosed garage skybridge/elevator from the terminal hall on the way to a parked car. */
  private exitByGarage(person: number): void {
    const people = this.people;
    if (!people.alive[person]) return;
    const wayId = this.garageExitWay[person];
    this.garageExitWay[person] = -1;
    const way = wayId >= 0 ? this.plan.places[wayId] : undefined;
    if (!way || !this.garageWalks.hasGarage(way.name)) {
      this.finishCurbLeave(person);
      return;
    }
    const serial = people.serial[person];
    // The cases they carry out to the car, by their numbers: as handed them at an office, or as
    // they took them off the belts.
    const carried = people.departureCases.get(person) ?? this.reclaim.partyCases(serial, this.now).filter((c) => c.carried && !c.lost).map((c) => c.id);
    this.reclaim.forget(serial);
    this.leaveRestroom(person);
    this.ticketWay[person] = -1;
    this.kioskPlace[person] = -1;
    this.kioskNextCheckin[person] = -1;
    this.homeWay[person] = -1;
    this.curbExitDoor[person] = -1;
    this.pendingCurbLuggage.delete(person);
    if (!this.garageWalks.enterReturnElevator({ person, serial, garageName: way.name, luggage: people.luggage[person], cabinLuggage: people.cabinLuggage[person] }, this.now)) {
      this.finishCurbLeave(person);
      return;
    }
    if (carried.length) people.departureCases.set(person, [...carried]);
    // Up to the deck, the same traveller all the way: out of sight where they went in until the
    // ride ends (`spawnReturningOnGarageDeck`).
    people.stepAway(person, people.floor[person], people.x[person], people.y[person], people.h[person]);
  }

  /** Step an arriving garage party out of the garage roof elevator core to walk to their parked car, load the trunk and drive off. */
  private spawnReturningOnGarageDeck(rider: GarageElevatorOut, points: readonly import('./people.ts').CurbWaypoint[]): number {
    const people = this.people;
    // Who rode up, kept out of sight since they went in (`exitByGarage`), with what they carry.
    const id = rider.person;
    if (id < 0 || !people.alive[id] || people.serial[id] !== rider.serial) return -1;
    people.stepAway(id, FLOOR.landside, points[0].x, points[0].y, points[0].height);
    this.activityPlace[id] = -1;
    this.carouselOf[id] = -1;
    this.leaveBy[id] = -1;
    this.boardAt[id] = -1;
    this.curbExitDoor[id] = -1;
    this.garageExitWay[id] = -1;
    this.kioskPlace[id] = -1;
    this.kioskNextCheckin[id] = -1;
    people.setScript(id, []);
    this.followCurb(id, points, CURB_FLOW.leaving);
    return id;
  }

  /** Arrived at the waiting pick-up vehicle on the Arrivals curb: record departure and remove cleanly. */
  private finishCurbLeave(person: number): void {
    const people = this.people;
    if (!people.alive[person]) return;
    if (this.kind(person) === KIND.arriving && (people.flags[person] & LEAVING)) {
      this.stats.arriving.left += people.size[person];
    }
    people.events?.left(person);
    people.remove(person);
  }

  // ---- ticket machines -----------------------------------------------------------------------

  /** At the machines: to a free one, or to wait behind them for the next. */
  private atMachines(person: number): void {
    const machines = this.machines.get(this.ticketWay[person]);
    if (!machines) return this.ticketDone(person);
    // Every machine in use and every place behind them taken: on to the station without one, to pay at its gate by card or phone.
    if (machines.facility.users === machines.spots.length && machines.facility.line.length >= machines.waits.length) return this.ticketDone(person);
    const machine = machines.facility.arrive(person);
    if (machine >= 0) {
      this.useMachine(machines, person, machine);
      return;
    }
    const taken = new Set(machines.waitingAt.values());
    let place = 0;
    while (taken.has(place) && place < machines.waits.length - 1) place += 1;
    machines.waitingAt.set(person, place);
    this.people.setScript(person, [STEP.point, machines.waits[place], STEP.wait, CONFIG.tickets.patience, STEP.notify, EVENT.ticketGiveUp]);
  }

  private useMachine(machines: MachinesState, person: number, machine: number): void {
    machines.waitingAt.delete(person);
    this.people.setScript(person, [STEP.point, machines.spots[machine], STEP.wait, Math.round(this.ticketRng.range(...CONFIG.tickets.time)), STEP.notify, EVENT.ticketDone]);
  }

  /** Done at the machines, or gone from them: the next waiting has the machine, and this one goes on to the station. */
  private ticketDone(person: number): void {
    const wayId = this.ticketWay[person];
    this.ticketWay[person] = -1;
    const machines = this.machines.get(wayId);
    if (machines) {
      machines.waitingAt.delete(person);
      const next = machines.facility.forget(person);
      if (next) this.useMachine(machines, next.person, next.server);
    }
    this.people.setScript(person, this.toWay(person, wayId >= 0 ? this.plan.places[wayId] : null));
  }

  /** Anyone at the machines or waiting for one who is gone or elsewhere is let go. */
  private tendMachines(): void {
    for (const machines of this.machines.values()) {
      for (const person of [...machines.facility.servers.filter((p) => p >= 0), ...machines.facility.line]) {
        if (this.people.alive[person] && this.ticketWay[person] === machines.way.id) continue;
        machines.waitingAt.delete(person);
        const next = machines.facility.forget(person);
        if (next) this.useMachine(machines, next.person, next.server);
      }
    }
  }

  // ---- self-check-in kiosks -----------------------------------------------------------------

  /** At a check-in hall's self-check-in kiosks: step up to a free screen or wait briefly behind. */
  private atKiosk(person: number): void {
    const placeId = this.kioskPlace[person];
    const kiosk = this.kiosks.get(placeId);
    const visit = this.book.visits.get(this.people.visit[person]);
    if (!visit || departureClosed(visit)) {
      this.releaseKiosk(person);
      this.missed(person, visit?.outboundCancelled);
      return;
    }
    if (!kiosk) return this.kioskDone(person, false);
    if (kiosk.facility.users === kiosk.spots.length && kiosk.facility.line.length >= kiosk.waits.length) {
      return this.kioskDone(person, false);
    }
    const slot = kiosk.facility.arrive(person);
    if (slot >= 0) {
      this.useKiosk(kiosk, person, slot);
      return;
    }
    const taken = new Set(kiosk.waitingAt.values());
    let place = 0;
    while (taken.has(place) && place < kiosk.waits.length - 1) place += 1;
    kiosk.waitingAt.set(person, place);
    this.people.setScript(person, [STEP.point, kiosk.waits[place], STEP.wait, CONFIG.kiosks.patience, STEP.notify, EVENT.kioskGiveUp]);
  }

  private useKiosk(kiosk: KioskState, person: number, slot: number): void {
    kiosk.waitingAt.delete(person);
    const dur = Math.round(this.kioskRng.range(...CONFIG.kiosks.time));
    this.people.setScript(person, [
      STEP.point, kiosk.entry,
      STEP.point, kiosk.spots[slot],
      STEP.wait, dur,
      STEP.point, kiosk.entry,
      STEP.point, kiosk.near,
      STEP.notify, EVENT.kioskDone,
    ]);
  }

  private releaseKiosk(person: number): void {
    const placeId = this.kioskPlace[person];
    this.kioskPlace[person] = -1;
    this.kioskNextCheckin[person] = -1;
    const kiosk = this.kiosks.get(placeId);
    if (!kiosk) return;
    kiosk.waitingAt.delete(person);
    const next = kiosk.facility.forget(person);
    if (next) this.useKiosk(kiosk, next.person, next.server);
  }

  /** Finished at a self-check-in kiosk: continue to bag drop (if checking bags) and security. */
  private kioskDone(person: number, completed: boolean): void {
    const nextCheckinId = this.kioskNextCheckin[person];
    this.releaseKiosk(person);
    if (completed) this.kioskStats.used += 1;
    const visit = this.book.visits.get(this.people.visit[person]);
    if (!visit || departureClosed(visit)) {
      this.missed(person, visit?.outboundCancelled);
      return;
    }
    const area = this.areaOf(visit);
    const checkpoint = this.divertedTo.get(area) ?? this.plan.checkpoint.get(area) ?? [...this.plan.checkpoint.values()][0];
    if (!checkpoint) {
      this.missed(person);
      return;
    }
    const checkin = nextCheckinId >= 0 ? this.plan.places[nextCheckinId] : undefined;
    const steps: number[] = [];
    if (this.bags[person] > 0 && checkin) steps.push(...this.entryWay(checkin), STEP.queue, this.queueAt(checkin));
    steps.push(...this.entryWay(checkpoint), STEP.queue, this.queueAt(checkpoint), STEP.walk, this.airsideField(checkpoint), STEP.floor, FLOOR.airside, STEP.notify, EVENT.airside);
    this.people.setScript(person, steps);
  }

  /** Release any kiosk spot held by a party that left, missed or cancelled. */
  private tendKiosks(): void {
    for (const [placeId, kiosk] of this.kiosks) {
      for (const person of [...kiosk.facility.servers.filter((p) => p >= 0), ...kiosk.facility.line]) {
        if (this.people.alive[person] && this.kioskPlace[person] === placeId && !(this.people.flags[person] & MISSED)) continue;
        kiosk.waitingAt.delete(person);
        const next = kiosk.facility.forget(person);
        if (next) this.useKiosk(kiosk, next.person, next.server);
      }
    }
  }

  // ---- customs at the way out ---------------------------------------------------------------

  /** Fixed locations and public numbers of the declaration desks, independent of staffing order. */
  customsDesks() {
    return [...this.customsOf.values()].flatMap((s) => s.exit.desks.map(({ at }, desk) => ({
      at, floor: s.exit.floor, area: s.place.area, desk, label: customsDeskId(s, desk),
    })));
  }

  /** A desk serves the party called to it even while closing for a break. */
  customsDeskStatus(area: string, desk: number): 'open' | 'serving' | 'closed' {
    const desks = this.customsOf.get(area)?.desks;
    if (!desks || desks.servers[desk] === undefined) return 'closed';
    if (desks.servers[desk] >= 0) return 'serving';
    return desks.open && desks.inUse(desk) ? 'open' : 'closed';
  }

  /** How many officers' posts customs at a hall's way out has: its desks, its benches, and its X-ray, numbered so. */
  private customsPosts(c: CustomsState): number {
    return c.exit.desks.length + c.exit.benches.length + 1;
  }

  /** The desk, bench or X-ray an officer's post `key` is at, if it is customs'. */
  private customsStation(key: string): { customs: CustomsState; facility: Facility; server: number } | undefined {
    const m = /^cbp:([A-Z]):(\d+)$/.exec(key);
    const c = m ? this.customsOf.get(m[1]) : undefined;
    if (!m || !c) return undefined;
    const k = Number(m[2]), desks = c.exit.desks.length, benches = c.exit.benches.length;
    return k < desks ? { customs: c, facility: c.desks, server: k } : k < desks + benches ? { customs: c, facility: c.benches, server: k - desks } : { customs: c, facility: c.xray, server: 0 };
  }

  /**
   * How many of customs' desks at each hall's way out are open: as many as its line needs, by the
   * lines' rule (`countersFor`), no fewer than the lines' least by day or at night; and of its room's
   * benches, about one for each party sent to them, one at the least. More are opened at once, and
   * held open through a lull (`openHeld`): an officer called out to one is not sent back as soon as
   * they are there.
   */
  private manageCustoms(now: number): void {
    const hour = hourOfDay(now);
    const least = hour < NIGHT[1] || hour > NIGHT[0] ? STAFFING.leastAtNight : STAFFING.least;
    const { desksFor, benchesFor } = CONFIG.customs;
    for (const s of this.customsOf.values()) {
      const desks = countersFor({ target: desksFor.target, least, most: s.exit.desks.length }, s.desks.line.length + s.desks.users, desksFor.mean);
      s.desksOpen = openHeld(s.desksOpen, desks, now, desksFor.hold);
      const benches = countersFor({ target: benchesFor.target, least: 1, most: s.exit.benches.length }, s.benches.line.length + s.benches.users, benchesFor.mean);
      s.benchesOpen = openHeld(s.benchesOpen, benches, now, benchesFor.hold);
    }
  }

  /** Whether customs' post `k` is wanted: a desk among those open, in the order they open; a bench among those open; the X-ray always. */
  private customsWanted(s: CustomsState, k: number): boolean {
    const desks = s.exit.desks.length;
    if (k < desks) return s.deskOrder.indexOf(k) < s.desksOpen.open;
    if (k < desks + s.exit.benches.length) return k - desks < s.benchesOpen.open;
    return true;
  }

  /** Where the officer at a post of customs stands, and the way they face. */
  private customsOfficer(post: PostOf): readonly number[] | undefined {
    const c = post.place.kind === 'secondary' ? this.customsOf.get(post.place.area) : undefined;
    if (!c) return undefined;
    const e = c.exit, desks = e.desks.length, benches = e.benches.length;
    return post.server < desks ? e.desks[post.server].officer : post.server < desks + benches ? e.benches[post.server - desks].officer : e.xray.officer;
  }

  /**
   * A party from abroad ready to leave: to the line for customs' desks at its hall's way out, if it
   * has still to pass them, as far along it as the end of the line is as it sets off; whether it goes.
   */
  private toCustoms(person: number): boolean {
    const due = this.fromAbroad.get(person);
    if (!due) return false;
    this.fromAbroad.delete(person);
    const s = this.customsOf.get(due.area);
    if (!s || due.serial !== this.people.serial[person]) return false;
    // The bags to look in if it is sent on: those it took off the belts, or failing them its own; with none it is not sent.
    const owned = this.reclaim.passengerCases(this.people.serial[person], this.now).length;
    const bags = owned || this.people.cabinLuggage[person];
    const to = s.lineFields.find((f) => f.at >= s.desks.line.length) ?? s.lineFields[s.lineFields.length - 1];
    this.clearing.set(person, { customs: s, serial: this.people.serial[person], from: to.at, look: null, bags, station: -1, since: NaN, until: NaN, on: [], off: [], lifts: [] });
    this.people.setScript(person, [STEP.walk, to.field, STEP.notify, EVENT.atDesks]);
    return true;
  }

  /** At the desks' line: to a desk if one is free and its officer at it, or along the line to its place in it. */
  private atDesks(person: number): void {
    const c = this.clearing.get(person);
    if (!c) return;
    const s = c.customs;
    const k = s.desks.arrive(person);
    if (k >= 0) {
      this.toDesk(s, person, k);
      return;
    }
    const at = Math.min(s.desks.line.indexOf(person), s.waits.length - 1);
    s.waitingAt.set(person, at);
    this.people.setScript(person, [...this.alongLine(s, c.from, at), STEP.point, s.waits[at], STEP.wait, 1e8]);
  }

  /** Called to a desk: there, along the line from where it stands in it, as long as the officer takes over the declaration. */
  private toDesk(s: CustomsState, person: number, desk: number): void {
    const c = this.clearing.get(person);
    if (!c) return;
    const from = s.waitingAt.get(person) ?? c.from;
    s.waitingAt.delete(person);
    c.station = desk;
    c.since = this.now;
    this.people.setScript(person, [...this.alongLine(s, from, 0), STEP.point, s.deskParty[desk], STEP.wait, Math.round(exitTime(this.customsRng, CONFIG.customs)), STEP.notify, EVENT.deskDone]);
    this.placeDeskLine(s);
  }

  /**
   * The steps from the desks' line's place `from` to its place `to`, along the line a few places at a
   * time, so as to keep to it where it bends: every place `LINE_STRIDE` on, short of `to`.
   */
  private alongLine(s: CustomsState, from: number, to: number): number[] {
    const steps: number[] = [];
    const way = Math.sign(to - from);
    for (let at = from + way * LINE_STRIDE; way !== 0 && (to - at) * way > 0; at += way * LINE_STRIDE) steps.push(STEP.point, s.waits[at]);
    return steps;
  }

  /** Each of those waiting for a desk where their place in its line is, the place ahead as the line moves up: the last place for all beyond it. */
  private placeDeskLine(s: CustomsState): void {
    s.desks.line.forEach((person, i) => {
      const at = Math.min(i, s.waits.length - 1);
      const was = s.waitingAt.get(person);
      // Not yet in the line: walking to it, and placed in it when there (atDesks).
      if (was === undefined || was === at) return;
      s.waitingAt.set(person, at);
      this.people.setScript(person, [...this.alongLine(s, was, at), STEP.point, s.waits[at], STEP.wait, 1e8]);
    });
  }

  /** Done at the desk: the next called; and on past it, out, or to secondary. */
  private deskDone(person: number): void {
    const c = this.clearing.get(person);
    if (!c || c.station < 0) return;
    const s = c.customs, desk = c.station;
    const next = s.desks.release(person);
    if (next) this.toDesk(s, next.person, next.server);
    this.placeDeskLine(s);
    this.stats.customsExit.cleared += 1;
    c.look = referral(this.customsRng, c.bags, CONFIG.customs);
    c.station = -1;
    if (!c.look) {
      this.clearing.delete(person);
      this.people.setScript(person, [STEP.point, s.deskPast[desk], STEP.point, s.beyond, STEP.notify, EVENT.leave]);
      return;
    }
    this.stats.customsExit.referred += 1;
    this.people.setScript(person, [STEP.point, s.deskPast[desk], STEP.walk, s.roomField, STEP.point, s.doorOut, STEP.point, s.door, STEP.notify, EVENT.atRoom]);
  }

  /** In the room: to the X-ray or a bench, as the party was sent, if one is free and worked, or into the line. */
  private atRoom(person: number): void {
    const c = this.clearing.get(person);
    if (!c?.look) return;
    const s = c.customs;
    s.roomPlace.set(person, ROOM_DOOR);
    const facility = c.look === 'xray' ? s.xray : s.benches;
    if (!s.came.has(person)) s.came.set(person, (s.comeCount += 1));
    const k = facility.arrive(person);
    if (k >= 0) this.toStation(s, person, k);
    else this.placeRoomLine(s);
  }

  /**
   * Each of those waiting in the room to their place in its line, in the order they came, the last
   * place for all beyond it: along the room's ways from the place they are at. Someone still walking
   * to a place goes on there first, and is placed again from there (`atRoomPlace`).
   */
  private placeRoomLine(s: CustomsState): void {
    const waiting = [...s.xray.line, ...s.benches.line].sort((a, b) => (s.came.get(a) ?? 0) - (s.came.get(b) ?? 0));
    waiting.forEach((person, i) => {
      const at = Math.min(i, s.roomWaits.length - 1);
      if (s.roomAt.get(person) === at || s.roomMoving.has(person)) return;
      const to = roomWait(s.exit, at);
      const way = this.roomWay(s, s.roomPlace.get(person) ?? ROOM_DOOR, to);
      s.roomAt.set(person, at);
      s.roomPlace.set(person, to);
      s.roomMoving.add(person);
      this.people.setScript(person, [...way, STEP.notify, EVENT.atRoomPlace, STEP.wait, 1e8]);
    });
  }

  /** At their place in the room's line: on to the X-ray or a bench, if called to one on the way; else placed again, the line having moved up meanwhile. */
  private atRoomPlace(person: number): void {
    const c = this.clearing.get(person);
    if (!c?.look) return;
    const s = c.customs;
    s.roomMoving.delete(person);
    const k = s.calledTo.get(person);
    if (k === undefined) return this.placeRoomLine(s);
    s.calledTo.delete(person);
    this.goToStation(s, person, c, k);
  }

  /** The steps along the way in a secondary room from one of its places to another (`CustomsExit.ways`): each stretch of it clear all along. */
  private roomWay(s: CustomsState, from: number, to: number): number[] {
    const way = s.roomWays[from * s.roomPlaces + to];
    if (!way) throw new Error(`no way in customs' secondary room at ${s.place.area} from its place ${from} to ${to}`);
    return way.flatMap((p) => [STEP.point, p]);
  }

  /** Called to the X-ray or a bench: to lift the bags on at the X-ray's near end, or to stand at the bench while they are gone through. */
  private toStation(s: CustomsState, person: number, k: number): void {
    const c = this.clearing.get(person);
    if (!c?.look) return;
    s.roomAt.delete(person);
    s.came.delete(person);
    c.station = k;
    // Still walking to a place in the line: on from there, once there, nothing looked at till then
    // (the desk's times are over).
    if (s.roomMoving.has(person)) {
      s.calledTo.set(person, k);
      [c.since, c.until] = [NaN, NaN];
    } else {
      this.goToStation(s, person, c, k);
    }
    this.placeRoomLine(s);
  }

  /** To the X-ray's near end, or to stand at the bench while the bags are gone through, along the room's ways from the place they are at. */
  private goToStation(s: CustomsState, person: number, c: Clearing, k: number): void {
    const from = s.roomPlace.get(person) ?? ROOM_DOOR;
    if (c.look === 'xray') {
      s.roomPlace.set(person, ROOM_LOAD);
      this.people.setScript(person, [...this.roomWay(s, from, ROOM_LOAD), STEP.notify, EVENT.atLoad]);
    } else {
      c.since = this.now;
      c.until = this.now + Math.round(searchTime(this.customsRng, c.bags, CONFIG.customs));
      s.roomPlace.set(person, roomBench(k));
      this.people.setScript(person, [...this.roomWay(s, from, roomBench(k)), STEP.wait, c.until - this.now, STEP.notify, EVENT.inspected]);
    }
  }

  /** At the X-ray's near end: each bag lifted onto the belt in turn, then along to its far end. */
  private atLoad(person: number): void {
    const c = this.clearing.get(person);
    if (!c) return;
    c.since = this.now;
    c.lifts = liftTimes(this.customsRng, c.bags, CONFIG.customs);
    let at = this.now;
    c.on = c.lifts.map((lift) => (at += lift));
    c.off = c.on.map(() => NaN);
    c.customs.roomPlace.set(person, ROOM_COLLECT);
    this.people.setScript(person, [STEP.wait, Math.ceil(at - this.now), ...this.roomWay(c.customs, ROOM_LOAD, ROOM_COLLECT), STEP.notify, EVENT.atBeltEnd]);
  }

  /** At the X-ray's far end: each bag lifted off once it has come through, in turn, and done. */
  private atBeltEnd(person: number): void {
    const c = this.clearing.get(person);
    if (!c) return;
    c.off = liftedOff(c.on, c.customs.through, this.now, liftTimes(this.customsRng, c.bags, CONFIG.customs));
    c.until = c.off[c.off.length - 1];
    this.people.setScript(person, [STEP.wait, Math.ceil(c.until - this.now), STEP.notify, EVENT.inspected]);
  }

  /** Bags looked at: the X-ray or bench given to the next, and out of the room by its door, and on out. */
  private inspected(person: number): void {
    const c = this.clearing.get(person);
    if (!c?.look) return;
    const s = c.customs;
    const facility = c.look === 'xray' ? s.xray : s.benches;
    const next = facility.release(person);
    if (next) this.toStation(s, next.person, next.server);
    this.stats.customsExit[c.look === 'xray' ? 'xrayed' : 'opened'] += 1;
    this.stats.customsExit.bags += c.bags;
    this.clearing.delete(person);
    const from = s.roomPlace.get(person) ?? ROOM_DOOR;
    s.roomPlace.delete(person);
    this.people.setScript(person, [...this.roomWay(s, from, ROOM_DOOR), STEP.point, s.doorOut, STEP.notify, EVENT.leave]);
  }

  /** Someone gone, or no longer passing customs: out of its lines, and off its desk, bench or X-ray, which the next is given. */
  private dropClearing(person: number, c: Clearing): void {
    if (this.clearing.get(person) === c) this.clearing.delete(person);
    const s = c.customs;
    s.waitingAt.delete(person);
    s.roomAt.delete(person);
    s.came.delete(person);
    s.roomPlace.delete(person);
    s.roomMoving.delete(person);
    s.calledTo.delete(person);
    const desk = s.desks.forget(person);
    if (desk) this.toDesk(s, desk.person, desk.server);
    for (const facility of [s.benches, s.xray]) {
      const next = facility.forget(person);
      if (next) this.toStation(s, next.person, next.server);
    }
    this.placeDeskLine(s);
    this.placeRoomLine(s);
  }

  /**
   * Each desk, bench and X-ray in use while it is open and its officer is at it, and whoever waited
   * given it; one closing takes nobody new, its officer done with whoever is there. Whoever is gone
   * let go.
   */
  private tendCustoms(): void {
    for (const [area, s] of this.customsOf) {
      for (let k = 0; k < this.customsPosts(s); k += 1) {
        const station = this.customsStation(`cbp:${area}:${k}`)!;
        const open = this.customsWanted(s, k) && this.worked(`cbp:${area}:${k}`);
        if (station.facility.inUse(station.server) === open) continue;
        for (const grant of station.facility.setInUse(station.server, open)) {
          if (station.facility === s.desks) this.toDesk(s, grant.person, grant.server);
          else this.toStation(s, grant.person, grant.server);
        }
      }
      for (const person of [...s.desks.servers, ...s.desks.line, ...s.benches.servers, ...s.benches.line, ...s.xray.servers, ...s.xray.line]) {
        if (person < 0) continue;
        const c = this.clearing.get(person);
        if (c && this.people.alive[person] && c.serial === this.people.serial[person]) continue;
        this.dropClearing(person, c ?? { customs: s, serial: -1, from: 0, look: null, bags: 1, station: -1, since: NaN, until: NaN, on: [], off: [], lifts: [] });
      }
    }
  }

  /**
   * A party passing customs on the way out: how its bags are looked at, if it was sent to
   * secondary; the boarding area whose customs it is, and its secondary room (by index into the
   * layout's indoor areas); where it is (a desk, bench or the X-ray, -1
   * for none yet), and from and until when; at the X-ray, when each bag went on its belt and is
   * lifted off its far end. Null for anyone else.
   */
  inspectionOf(person: number): { area: string; room: number; look: Look | null; bags: number; station: number; since: number; until: number; on: readonly number[]; off: readonly number[] } | null {
    const c = this.clearing.get(person);
    if (!c || c.serial !== this.people.serial[person]) return null;
    return { area: c.customs.place.area, room: c.customs.exit.room, look: c.look, bags: c.bags, station: c.station, since: c.since, until: c.until, on: c.on, off: c.off };
  }

  // ---- baggage service ---------------------------------------------------------------------

  /** The office whose agent's post `key` is, if it is one. */
  private serviceOfPost(key: string): ServiceState | undefined {
    return key.startsWith('bso:') ? this.services[Number(key.slice(4))] : undefined;
  }

  /**
   * Each office: its counter serves while its post is worked; whoever is gone is let go from its
   * line; a runner who has gone back in by the door is done; and with nobody out, a runner comes out
   * for the bags nobody took that have gone round longest on its hall's belts, once any are due off.
   */
  private tendServices(now: number): void {
    for (const s of this.services) {
      const open = this.worked(s.key);
      if (open && !s.facility.open) for (const grant of s.facility.reopen()) this.serveReport(s, grant.person);
      else if (!open && s.facility.open) s.facility.close();
      for (const person of [...s.facility.servers.filter((p) => p >= 0), ...s.facility.line]) {
        if (this.people.alive[person] && this.reportAt.get(person) === s) continue;
        s.waitingAt.delete(person);
        const next = s.facility.forget(person);
        if (next) this.serveReport(s, next.person);
        this.placeLine(s);
      }
      if (s.runner >= 0 && !(this.people.alive[s.runner] && this.people.serial[s.runner] === s.runnerSerial)) {
        this.runnerOf.delete(s.runner);
        s.runner = -1;
        s.carrying = [];
      }
      if (s.runner < 0) this.sendRunner(s, now);
    }
    this.tendCollecting(now);
  }

  /**
   * Bags taken off flights abroad for those not aboard: once off the aircraft, they come by the bag
   * room to the office, into its pen; and whoever stands waiting for them is called to its counter.
   * Someone whose bags did not come off at all goes on out without them.
   */
  private tendCollecting(now: number): void {
    for (const [person, c] of this.collecting) {
      const here = this.people.alive[person] && this.people.serial[person] === c.serial;
      const off = c.offload;
      if (!Number.isFinite(off.offAt)) continue;
      if (!off.found.length) {
        this.collecting.delete(person);
        if (!here) continue;
        this.reportAt.delete(person);
        if (c.waiting) this.leaveBuilding(person, c.area, 'pickup');
        continue;
      }
      if (Number.isNaN(c.due)) c.due = off.offAt + this.serviceRng.range(...CONFIG.baggageService.offload.toOffice);
      if (!c.placed && now >= c.due) {
        for (const id of off.found) {
          const spot = c.office.held.indexOf(-1);
          if (spot >= 0) c.office.held[spot] = id;
          else c.office.behind.push(id);
        }
        c.placed = true;
      }
      if (c.placed && c.waiting && here) {
        c.waiting = false;
        this.people.setScript(person, [STEP.notify, EVENT.atService]);
      }
    }
  }

  /** A runner out from the office's door for the bags on one of its belts most overdue off it, if any are; round the end of the counter and to the belt, to take them as an owner would. */
  private sendRunner(s: ServiceState, now: number): void {
    let belt = -1;
    let due: { id: number; fedAt: number }[] = [];
    for (const index of s.belts) {
      const left = sweep(this.reclaim.unowned(index, now), now, CONFIG.baggageService.sweep);
      if (left.length && (belt < 0 || left[0].fedAt < due[0].fedAt)) [belt, due] = [index, left];
    }
    if (belt < 0) return;
    const [x, y] = s.service.door;
    const id = this.people.add(ROLE.agent, s.service.floor, x, y, STAFF_PACE, UNIFORM[ROLE.agent], this.serviceRng.int(0x7fffffff), 1);
    if (id < 0) return;
    this.people.flags[id] = KIND.staff;
    s.runner = id;
    s.runnerSerial = this.people.serial[id];
    s.carrying = due.map((b) => b.id);
    this.reclaim.handOver(belt, s.carrying, s.runnerSerial);
    this.carouselOf[id] = belt;
    this.runnerOf.set(id, s);
    this.people.setScript(id, [STEP.point, s.into[0], STEP.notify, EVENT.atClaim]);
  }

  /** A runner with the bags off the belt: back to the office, round the end of the counter and behind it into the pen, to set them down at the first free spots; with the pen full, in by the door with them. */
  private toPen(person: number): void {
    const s = this.runnerOf.get(person)!;
    const spot = s.held.indexOf(-1);
    const there = [STEP.walk, s.frontField, STEP.point, s.into[0], STEP.point, s.into[1]];
    if (spot < 0) {
      this.people.setScript(person, [...there, STEP.notify, EVENT.penDrop]);
      return;
    }
    this.people.setScript(person, [...there, STEP.point, s.into[2], STEP.point, s.into[3], STEP.point, s.drops[Math.floor(spot / 2)], STEP.notify, EVENT.penDrop]);
  }

  /** The bags set down in the pen, each at the first free spot, or behind the door with the pen full; and back out of the pen and in by the door. */
  private penDrop(person: number): void {
    const s = this.runnerOf.get(person);
    if (!s) return;
    for (const id of s.carrying) {
      const spot = s.held.indexOf(-1);
      if (spot >= 0) s.held[spot] = id;
      else s.behind.push(id);
    }
    s.carrying = [];
    this.reclaim.forget(this.people.serial[person]);
    this.carouselOf[person] = -1;
    this.people.luggage[person] = 0;
    const [x, y] = this.people.pointAt(s.into[1]);
    const inPen = Math.hypot(this.people.x[person] - x, this.people.y[person] - y) > 0.5;
    this.people.setScript(person, [...(inPen ? [STEP.point, s.into[3], STEP.point, s.into[2]] : []), STEP.point, s.into[1], STEP.leave, 0]);
  }

  /**
   * A party with all its cases off one belt: on to the belt where it has one still to take off, an
   * odd-size item at the odd-size claim; or, with all off, out, a runner to the office's pen, and
   * someone a bag of whose never came to report it first.
   */
  private offBelt(person: number, done: boolean): void {
    const from = this.carouselOf[person], next = done ? -1 : this.reclaim.nextCarousel(this.people.serial[person], from);
    if (next >= 0) {
      this.carouselOf[person] = next;
      this.people.setScript(person, [STEP.notify, EVENT.atClaim]);
      return;
    }
    this.bags[person] = 0;
    if (this.runnerOf.has(person)) this.toPen(person);
    else if (!this.toReport(person, from)) this.people.setScript(person, [STEP.notify, EVENT.leave]);
  }

  /** Someone whose bag never came goes to report it at their hall's office, if it has one, or that of the hall an odd-size claim takes items for: whether they go. */
  private toReport(person: number, carousel: number): boolean {
    const place = carousel >= 0 ? this.fittings.carousels[carousel].place : -1;
    const s = this.serviceOfHall.get(place) ?? this.serviceOfHall.get(this.hallOfOddClaim.get(place) ?? -1);
    if (!s || this.kind(person) !== KIND.arriving || !this.reclaim.lostOf(this.people.serial[person])) return false;
    this.reportAt.set(person, s);
    this.people.setScript(person, [STEP.walk, s.lineField, STEP.notify, EVENT.atService]);
    return true;
  }

  /**
   * At the office: to the counter if it is free and open, or into its line; but someone come for
   * bags taken off their flight that are not there yet waits in front of the pen, watching for them,
   * or, if none came off, goes on out.
   */
  private atService(person: number): void {
    const s = this.reportAt.get(person);
    if (!s) return;
    const c = this.collecting.get(person);
    if (c && !c.placed) {
      if (Number.isFinite(c.offload.offAt) && !c.offload.found.length) {
        this.collecting.delete(person);
        this.reportAt.delete(person);
        this.leaveBuilding(person, c.area, 'pickup');
        return;
      }
      c.waiting = true;
      const others = [...this.collecting.values()].filter((o) => o !== c && o.office === s && o.waiting).length;
      this.people.setScript(person, [STEP.point, s.standby[others % s.standby.length], STEP.wait, 1e8]);
      return;
    }
    if (s.facility.arrive(person) >= 0) this.serveReport(s, person);
    else this.placeLine(s);
  }

  /** Each of those waiting at an office where their place in its line is: the last place for all beyond it. */
  private placeLine(s: ServiceState): void {
    s.facility.line.forEach((person, i) => {
      const at = Math.min(i, s.waits.length - 1);
      if (s.waitingAt.get(person) === at) return;
      s.waitingAt.set(person, at);
      this.people.setScript(person, [STEP.point, s.waits[at], STEP.wait, 1e8]);
    });
  }

  /** Called to the counter: there, as long as a report takes, or handing back bags, and done. */
  private serveReport(s: ServiceState, person: number): void {
    s.waitingAt.delete(person);
    const time = this.collecting.has(person) ? CONFIG.baggageService.offload.handBack : CONFIG.baggageService.report;
    this.people.setScript(person, [STEP.point, s.customer, STEP.wait, Math.round(this.serviceRng.range(...time)), STEP.notify, EVENT.reported]);
    this.placeLine(s);
  }

  /** Done at the counter: the next called; and on out of the building, with their bags if they came for them. */
  private reported(person: number): void {
    const s = this.reportAt.get(person);
    if (!s) return;
    this.reportAt.delete(person);
    const next = s.facility.release(person);
    if (next) this.serveReport(s, next.person);
    const c = this.collecting.get(person);
    if (c) {
      this.collecting.delete(person);
      this.handBack(s, person, c);
      return;
    }
    this.stats.bags.reported += 1;
    this.people.setScript(person, [STEP.notify, EVENT.leave]);
  }

  /** Their bags taken from the pen, or from behind the door, and handed over: pulled out of the building behind them. */
  private handBack(s: ServiceState, person: number, c: Collecting): void {
    const ids = c.offload.found;
    for (const id of ids) {
      const spot = s.held.indexOf(id);
      const behind = s.behind.indexOf(id);
      if (spot >= 0) s.held[spot] = -1;
      else if (behind >= 0) s.behind.splice(behind, 1);
      else throw new Error(`bag ${id} handed back from an office that does not hold it`);
    }
    this.stats.bags.handedBack += ids.length;
    this.handedBack.set(this.people.serial[person], { at: this.now, ids: [...ids] });
    this.people.luggage[person] = Math.min(LUGGAGE_SHOWN, ids.length);
    this.people.departureCases.set(person, [...ids]);
    this.leaveBuilding(person, c.area, 'pickup');
  }

  /**
   * When the party of serial `serial` was handed back bags taken off its flight, and which; null if
   * never. Out to a curb beside the office, as at Terminal 3, a party may be gone in the same step.
   */
  handedBackTo(serial: number): { at: number; ids: readonly number[] } | null {
    return this.handedBack.get(serial) ?? null;
  }

  /** How many bags the baggage service offices hold, in their pens and behind their doors. */
  bagsHeldAtServices(): number {
    return this.services.reduce((sum, s) => sum + s.held.filter((id) => id >= 0).length + s.behind.length, 0);
  }

  /** Bags taken off flights abroad not yet handed back to their owners: on their way to an office, or held there. */
  offloadedBagsOut(): number {
    let n = 0;
    for (const c of this.collecting.values()) n += c.offload.found.length;
    return n;
  }

  /** Of those, the ones in an office's pen or behind its door. */
  offloadedBagsHeld(): number {
    let n = 0;
    for (const c of this.collecting.values()) if (c.placed) n += c.offload.found.length;
    return n;
  }

  /** The bags each office holds in its pen, by spot, -1 for an empty one: as the simulation has them, for drawing. */
  baggageServiceBags(index: number): readonly number[] {
    return this.services[index]?.held ?? [];
  }

  /**
   * Each office as it stands: its runner (-1 for none) and what they carry, who is at its counter
   * (-1 for nobody) and waits, whether it is open, and the bags it holds in its pen and behind its
   * door; of those, how many are bags taken off flights for their owners; and those come for such
   * bags, there or on their way.
   */
  baggageServiceState(index: number): { runner: number; carrying: readonly number[]; serving: number; line: readonly number[]; open: boolean; held: readonly number[]; behind: number; forOwners: number; collectors: number[] } | null {
    const s = this.services[index];
    if (!s) return null;
    let forOwners = 0;
    const collectors: number[] = [];
    for (const [person, c] of this.collecting) {
      if (c.office !== s) continue;
      if (c.placed) forOwners += c.offload.found.length;
      collectors.push(person);
    }
    return { runner: s.runner, carrying: s.carrying, serving: s.facility.servers[0], line: s.facility.line, open: s.facility.open, held: s.held, behind: s.behind.length, forOwners, collectors };
  }

  /** The bags a departing party checked for its flight, by id, until the flight's doors close; none for a party that checked none. */
  checkedBags(person: number): readonly number[] {
    const known = this.checkedOf.get(this.people.visit[person])?.get(person);
    return known && known.serial === this.people.serial[person] ? known.ids : [];
  }

  /** Whether a departing party is changing planes here, come off another flight. */
  changingPlanes(person: number): boolean {
    return Boolean(this.people.flags[person] & CONNECTING);
  }

  /** Someone come for bags taken off a flight they were not aboard: the bags, whether they are at the office yet, and whether they stand waiting for them; null for anyone else. */
  collectingOf(person: number): { ids: readonly number[]; offAt: number; placed: boolean; waiting: boolean; office: number } | null {
    const c = this.collecting.get(person);
    return c && c.serial === this.people.serial[person] ? { ids: c.offload.found, offAt: c.offload.offAt, placed: c.placed, waiting: c.waiting, office: this.services.indexOf(c.office) } : null;
  }

  // ---- arrivals ------------------------------------------------------------------------------

  /** The same seat draw used by the manifests at the gate. Forking leaves the
   * live stream and passenger serials alone, even before touchdown. */
  flightSeats(visit: Visit, departing: boolean) {
    const r = visit.rotation;
    const stream = this.rng.fork((departing ? 'outbound cabin ' : 'inbound cabin ') + visit.id);
    if (departing) {
      return seatOrder(AIRCRAFT[r.type], r.paxOut, true, stream).map(seat => ({ seat, look: flightLook(visit, seat.index), member: 0 }));
    }
    const groups = arrivingGroups({ rotation: r, deplaned: 0 }, stream, () => stream.weighted(PARTY, p => p[1])[0]);
    return Array.from(groups).flatMap(({ seats }) => {
      const look = flightLook(visit, seats[0].index);
      return seats.map((seat, member) => ({ seat, look, member }));
    });
  }

  private startDeplaning(now: number, first: boolean): void {
    for (const visit of this.book.visits.values()) {
      if (visit.onBlockAt === NOT_YET || visit.deplaned >= visit.rotation.paxIn || this.deplaning.has(visit.id)) continue;
      // Already off and away before the simulation started.
      if (first && now - visit.onBlockAt > CONFIG.groundService.prestartPassengersGoneAfter) {
        this.stats.arriving.alreadyGone += visit.rotation.paxIn - visit.deplaned;
        visit.deplaned = visit.rotation.paxIn;
        continue;
      }
      const open = visit.onBlockAt + this.rng.range(...CONFIG.turnaround.bridgeOn);
      if (first && visit.rotation.customs && open < now) this.arrivalsBeforeStart(visit, open, now);
      if (visit.deplaned < visit.rotation.paxIn) {
        const door = cabinExit(visit, Math.max(now, open), this.rng);
        const side = this.bridges.side(visit);
        if (side) {
          const stream = this.rng.fork('inbound cabin ' + visit.id);
          const cabin = new LandingCabin(visit, side, door, stream,
            () => stream.weighted(PARTY, p => p[1])[0], () => this.people.reserveSerial());
          for (const party of cabin.parties) party.look = flightLook(visit, party.travellers[0].route.seat.index);
          this.inboundCabins.set(visit, cabin);
        }
        this.deplaning.set(visit.id, door);
      }
    }
  }

  /**
   * At a mid-day start some parties could already be past passport control. Estimate their walk
   * from the gate, half the target queue wait and a booth visit. Start them on the claim side of
   * the booths, with their bags, flight and onward journey still handled normally. Replay everyone
   * else from the aircraft at the usual pace, never as a backlog due on the first tick.
   */
  private arrivalsBeforeStart(visit: Visit, open: number, now: number): void {
    const gate = this.holdroomOf(visit);
    if (!gate) return;
    const hall = this.plan.customs.get(arrivalStart(this.plan, gate, true).area);
    if (!hall) return;
    const servers = this.queues.get(hall.id)!.servers;
    const walk = Math.hypot(gate.x - hall.x, gate.y - hall.y) / CONFIG.travellers.warmWalk;
    const atBooth = open + walk + STAFFING.target / 2;
    const pace = CONFIG.turnaround.deplaning.international;
    while (visit.deplaned < visit.rotation.paxIn && this.people.count < this.people.capacity) {
      const size = Math.min(visit.rotation.paxIn - visit.deplaned, this.partySize());
      const cleared = atBooth + (visit.deplaned + size) * pace + meanService(SERVICE.customs, size);
      if (cleared > now) break;
      const booth = servers[visit.deplaned % servers.length];
      visit.deplaned += size;
      this.spawnArriving(visit, size, undefined, [booth.exitX, booth.exitY]);
    }
  }

  /** Release each party when it reaches the cabin door, so the whole housekeeping batch does
   * not appear on one spot on the bridge at once. Only visits actively unloading are visited. */
  private deplaneDue(now: number): void {
    for (const [id, door] of this.deplaning) {
      const visit = this.book.visits.get(id);
      if (!visit || visit.deplaned >= visit.rotation.paxIn) {
        this.deplaning.delete(id);
        this.onwardChoices.delete(id);
        continue;
      }
      if (door.due > now) continue;
      const passage = this.bridges.passage(visit, now);
      if (this.bridges.contact(visit) && !passage) continue;
      if (this.people.count >= this.people.capacity) {
        door.due = now + 1;
        continue;
      }
      while (door.due <= now && visit.deplaned < visit.rotation.paxIn && this.people.count < this.people.capacity) {
        if (passage && !this.people.canEnterBridge(passage.points)) break;
        const landing = this.inboundCabins.get(visit)?.release(door, now);
        const size = landing?.size ?? Math.min(visit.rotation.paxIn - visit.deplaned, this.partySize());
        visit.deplaned += size;
        this.spawnArriving(visit, size, passage, undefined, landing);
        if (!landing) nextParty(door, size, now);
      }
    }
  }

  /** From the arrivals hall back up to check-in at one of the mapped lifts.
   * Pick a shared landing on the two grids, clear of ropes and furniture. */
  private transferLift(desk: Place): StaffLink | null {
    const key = `transfer:${desk.id}`;
    const known = this.links.get(key);
    if (known !== undefined) return known;
    const [below, land] = [this.plan.grids[FLOOR.arrivals], this.plan.grids[FLOOR.landside]];
    const building = this.plan.buildingAt(desk.x, desk.y);
    const fromDesk = this.plan.field(desk);
    const hall = this.customsOf.get(desk.area);
    if (!hall) return null;
    const [x, y] = this.people.pointAt(hall.beyond);
    const exit = below.nearestCell(x, y, below.cell * 2);
    if (exit < 0 || fromDesk[exit] === UNREACHABLE) return null;
    let best: Link | null = null;
    for (const poi of this.layout.terminals.pois) {
      if (poi.kind !== 'lift' || poi.to === undefined || this.plan.buildingAt(poi.x, poi.y) !== building) continue;
      const near: Point = [poi.x, poi.y];
      const link = linkNear(land, below, {
        near, around: near, reach: land.cell * 2, beside: false,
        ok: (c, b) => !land.extra[c] && !below.extra[b] && fromDesk[b] !== UNREACHABLE,
      });
      if (link && (!best || fromDesk[link.to] < fromDesk[best.to])) best = link;
    }
    const lift = best && this.makeLink(FLOOR.arrivals, best);
    this.links.set(key, lift);
    return lift;
  }

  /** Any open checkpoint will do if the party can reach it before security
   * and the gate after it. Minimise the walk on the two sides together. */
  private transferCheckpoint(lift: StaffLink, gate: Place): Place | undefined {
    const toGate = this.plan.field(gate);
    let best: Place | undefined;
    let shortest = Infinity;
    for (const [area, checkpoint] of this.plan.checkpoint) {
      const exit = this.plan.exit.get(area);
      if (!exit || this.closedCheckpoints.has(checkpoint.id)) continue;
      const before = this.plan.field(checkpoint)[lift.cell], after = toGate[exit.cell];
      if (before === UNREACHABLE || after === UNREACHABLE || before + after >= shortest) continue;
      best = checkpoint;
      shortest = before + after;
    }
    return best;
  }

  /** A flight of the same airline still taking passengers, its travellers
   * already planned, and its gate reachable airside or, after customs, via
   * a lift and a checkpoint. The whole party needs seats before it can check
   * bags through. Gates, times and seat counts can change between parties. */
  private onwardFlight(arrival: Visit, from: Place, size: number, lift?: StaffLink): Visit | null {
    let choices = this.onwardChoices.get(arrival.id);
    if (!choices) {
      choices = [];
      for (const v of this.book.visits.values()) {
        if (v.id === arrival.id || v.rotation.airline !== arrival.rotation.airline || departureClosed(v) || v.state === 'done' || !this.partiesOf.has(v.id)) continue;
        if (v.rotation.to === arrival.rotation.from || !this.connectionSeats.get(v)) continue;
        choices.push(v);
      }
      this.onwardChoices.set(arrival.id, choices);
    }
    const { least, most, preferred, width } = lift ? CONFIG.travellers.internationalConnection : CONFIG.travellers.connection;
    const open = choices.filter((v) => {
      const wait = v.etd - this.now;
      if (wait < least || wait > most || departureClosed(v) || v.state === 'done' || (this.connectionSeats.get(v) ?? 0) < size) return false;
      const gate = this.holdroomOf(v);
      return gate && (lift ? this.transferCheckpoint(lift, gate) : this.plan.field(gate)[from.cell] !== UNREACHABLE);
    });
    if (!open.length) return null;
    // A uniform choice with the seat limit shifted the median wait to 152
    // minutes. The broad preference gives 137 across six held-out days.
    const selected = (lift ? this.connectionRng : this.rng).weighted(open, v => 1 / (1 + ((v.etd - this.now - preferred) / width) ** 2));
    this.connectionSeats.set(selected, this.connectionSeats.get(selected)! - size);
    return selected;
  }

  /** Book before reclaim. The original flight and party still own the cases
   * on the inbound carts, claim belt, walk to customs and any secondary search. */
  private bookThroughCustoms(person: number, arrival: Visit, hall: Place): void {
    if (!this.connectionRng.chance(AIRLINE_BY_CODE[arrival.rotation.airline]?.connecting ?? 0)) return;
    const desk = this.plan.recheck.find((p) => p.area === hall.area);
    const lift = desk && this.transferLift(desk);
    const size = this.people.size[person];
    const onward = lift && this.onwardFlight(arrival, hall, size, lift);
    if (!desk || !lift || !onward) {
      this.stats.arriving.unmatched += size;
      return;
    }
    this.internationalConnections.set(this.people.serial[person], { arrivalId: arrival.id, onward, desk, lift, rebooked: false });
    this.stats.internationalConnections.booked += size;
  }

  /** The declaration desk or the secondary room has released this party.
   * Change the flight of the existing walker. Only cases actually collected
   * come along to the re-check counter, including separately reclaimed odd items. */
  private throughCustoms(person: number, ticket: InternationalConnection): void {
    const p = this.people, size = p.size[person], serial = p.serial[person];
    const carried = this.reclaim.partyCases(serial, this.now).filter((bag) => bag.carried && !bag.lost).map((bag) => bag.id);
    if (carried.length) p.departureCases.set(person, carried);
    this.reclaim.forget(serial);
    this.bags[person] = carried.length;
    p.luggage[person] = Math.min(LUGGAGE_SHOWN, carried.length);
    this.activityPlace[person] = -1;
    this.carouselOf[person] = -1;
    p.visit[person] = ticket.onward.id;
    p.flags[person] = KIND.departing | CONNECTING | (ticket.onward.rotation.internationalOut ? INTERNATIONAL : 0);
    this.stats.arriving.left += size;
    this.stats.departing.created += size;
    this.stats.connecting.created += size;
    this.stats.internationalConnections.cleared += size;
    if (!this.toOnwardFlight(person, ticket)) this.missed(person, ticket.onward.outboundCancelled);
  }

  /** At customs exit, and again if the airline can protect a missed party
   * on a later flight before taking its bags. Never put cases on a closed flight. */
  private toOnwardFlight(person: number, ticket: InternationalConnection): boolean {
    const { onward, desk, lift } = ticket, timing = CONFIG.travellers.internationalConnection;
    const bags = this.bags[person];
    const remaining = this.partiesOf.get(onward.id);
    if (!remaining || departureClosed(onward) || onward.state === 'done' || onward.etd - this.now < (bags ? timing.withBags : timing.cabinOnly)) return false;
    const gate = this.holdroomOf(onward);
    const checkpoint = gate && this.transferCheckpoint(lift, gate);
    if (!checkpoint) return false;
    remaining.add(person);
    const steps: number[] = [];
    if (bags) steps.push(...this.entryWay(desk), STEP.queue, this.queueAt(desk));
    steps.push(STEP.walk, lift.outField, STEP.point, lift.back, STEP.wait, Math.round(this.connectionRng.range(...timing.lift)), STEP.floor, FLOOR.landside,
      ...this.entryWay(checkpoint), STEP.queue, this.queueAt(checkpoint), STEP.walk, this.airsideField(checkpoint), STEP.floor, FLOOR.airside, STEP.notify, EVENT.airside);
    this.people.setScript(person, steps);
    return true;
  }

  /** Before a party hands over its bags the airline can still move it to
   * the next reachable flight for its destination with seats for everyone. */
  private rebook(person: number, ticket: InternationalConnection): boolean {
    if (ticket.rebooked || this.people.floor[person] !== FLOOR.arrivals || this.checkedBags(person).length) return false;
    const old = ticket.onward, size = this.people.size[person];
    const alternatives = [...this.book.visits.values()].filter((v) =>
      v !== old && v.id !== ticket.arrivalId && v.rotation.airline === old.rotation.airline && v.rotation.to === old.rotation.to &&
      v.etd > old.etd && v.etd <= this.now + CONFIG.travellers.internationalConnection.most && (this.connectionSeats.get(v) ?? 0) >= size);
    for (const onward of alternatives.sort((a, b) => a.etd - b.etd)) {
      const replacement = { ...ticket, onward, rebooked: true };
      if (!this.toOnwardFlight(person, replacement)) continue;
      this.partiesOf.get(old.id)?.delete(person);
      this.connectionSeats.set(old, (this.connectionSeats.get(old) ?? 0) + size);
      this.connectionSeats.set(onward, this.connectionSeats.get(onward)! - size);
      this.internationalConnections.set(this.people.serial[person], replacement);
      this.people.visit[person] = onward.id;
      this.stats.internationalConnections.rebooked += size;
      return true;
    }
    return false;
  }

  private spawnArriving(visit: Visit, size: number, passage?: Passage, pastBooth?: [number, number], landing?: LandingParty): void {
    const holdroom = this.holdroomOf(visit);
    if (!holdroom) return;
    const international = visit.rotation.customs;
    // Some of an airline's passengers change here for another of its flights, walking airside to
    // its gate: those who need not clear customs first, to a gate they can walk to.
    if (!international && this.rng.chance(AIRLINE_BY_CODE[visit.rotation.airline]?.connecting ?? 0)) {
      const onward = this.onwardFlight(visit, holdroom, size);
      if (onward) {
        let through: number[] = [];
        if (this.transferRng.chance(0.5)) {
          const bags = Math.max(1, Math.round(size * this.transferRng.range(0.6, 1.2)));
          through = this.ramp.transfer(visit, onward, this.now, bags, this.transferRng.chance(0.002));
        }
        const id = this.addParty(KIND.departing, FLOOR.airside, holdroom.x, holdroom.y, size, onward, undefined, landing);
        if (id >= 0 && through.length) this.checked(onward, id, through);
        this.stats.departing.created += size;
        this.stats.connecting.created += size;
        if (id < 0) {
          // No room for another walker: counted as having made the connection.
          onward.boarded += size;
          this.stats.departing.boarded += size;
          this.stats.connecting.boarded += size;
          return;
        }
        this.people.flags[id] |= CONNECTING;
        // From here on as anyone else through security: the shops if there is time, then the gate.
        this.people.setScript(id, [STEP.notify, EVENT.airside]);
        if (passage) {
          this.bridges.begin(id, visit, passage);
          this.people.followBridge(id, passage.points, BRIDGE_FLOW.arriving);
        }
        return;
      }
      this.stats.arriving.unmatched += size;
    }
    // From a gate with no customs hall of its own, international passengers are bussed to the
    // nearest one, including those changing planes.
    const start = arrivalStart(this.plan, holdroom, international);
    const area = start.area;
    const id = pastBooth
      ? this.addParty(KIND.arriving, FLOOR.arrivals, ...pastBooth, size, visit)
      : this.addParty(KIND.arriving, start.floor, start.x, start.y, size, visit, undefined, landing);
    this.stats.arriving.created += size;
    if (id < 0) {
      this.stats.arriving.left += size;
      return;
    }
    const hasBags = this.rng.chance(international ? 0.85 : 0.5);
    const bags = hasBags ? Math.max(1, Math.round(size * this.rng.range(0.6, 1.2))) : 0;
    this.bags[id] = bags;
    // From abroad, through customs on the way out where the hall has it.
    if (international && this.customsOf.has(area)) this.fromAbroad.set(id, { serial: this.people.serial[id], area });
    const steps: number[] = [];
    const customs = international ? this.plan.customs.get(area) ?? [...this.plan.customs.values()][0] : undefined;
    let entrancePlace: Place | undefined;
    if (customs) {
      if (this.customsOf.has(area)) this.bookThroughCustoms(id, visit, customs);
      if (!pastBooth) {
        if (start.floor !== customs.floor) steps.push(...this.sterileEntry(start));
        steps.push(...this.entryWay(customs), STEP.queue, this.queueAt(customs));
      }
      entrancePlace = customs;
    } else {
      // With no bags to collect and no customs to clear, they know their way out as they come off the
      // airside, and come out onto its floor: leaving by a train or the garage, off the landside floor,
      // they do not go down to the claim halls first. Until 5 December they did, and straight back up
      // in the same step, at Terminal 3 4.4 m on from where they went down, the floor below its way
      // down not being under it (`STEP.floor` lands on the nearest cell).
      const leaving = !bags ? this.rng.weighted(LEAVE_BY, (e) => e[1]) : undefined;
      if (leaving) this.leaveBy[id] = LEAVE_BY.indexOf(leaving);
      const out = this.outBy(area, leaving && leaving[0] !== 'pickup' ? FLOOR.landside : FLOOR.arrivals);
      steps.push(...out.steps);
      entrancePlace = out.at;
    }
    const claims = this.plan.claim.get(area);
    const claim = claims ? (international ? claims.international : claims.domestic) : undefined;
    if (bags) {
      const belts = claim ? (this.fittings.carouselsOf.get(claim.id) ?? []).filter(i => this.claimStances[i]?.length) : [];
      const carousel = this.reclaim.assignFlight(visit,belts);
      this.carouselOf[id] = carousel;
      // Walkers already beyond passport control at startup have a
      // history too. Start their unloading batches at the actual stand
      // arrival, with the usual setup, cart and feeder times.
      const available = pastBooth ? visit.onBlockAt : this.now;
      const wide = ['wide', 'super'].includes(AIRCRAFT[visit.rotation.type].body);
      for (let b = 0; b < bags; b++) {
        const caseId = this.ramp.caseId(), unloaded = this.ramp.unload(visit, available, caseId);
        const ready = unloaded + this.rng.range(wide ? 430 : 320, wide ? 620 : 475);
        this.reclaim.register(caseId, this.people.serial[id], size, carousel, ready, this.rng.chance(0.003));
        this.recordCaseOwner(caseId, { serial: this.people.serial[id], visitId: visit.id, direction: 'arriving', carousel, recordedAt: this.now });
        if (carousel >= 0) this.baggageLogistics.onInboundClaimBag(caseId, visit.id, carousel, unloaded, ready);
      }
      // Now and then a party has an odd-size item besides its bags. Carried by hand from the ramp, it
      // comes out later than they do, at the odd-size claim near the hall if there is one, else on
      // the party's own belt.
      const odd = carousel >= 0 && claim ? oddItem(this.oddRng, CONFIG.oddSize) : undefined;
      if (odd && claim) {
        const caseId = oddCaseId(this.ramp.caseId(), odd), unloaded = this.ramp.unload(visit, available, caseId);
        const ready = unloaded + this.oddRng.range(wide ? 430 : 320, wide ? 620 : 475) + oddLater(this.oddRng, CONFIG.oddSize);
        const oddBelt = this.oddBeltOf.get(claim.id) ?? carousel;
        this.reclaim.register(caseId, this.people.serial[id], size, oddBelt, ready, this.oddRng.chance(0.003));
        this.recordCaseOwner(caseId, { serial: this.people.serial[id], visitId: visit.id, direction: 'arriving', carousel: oddBelt, recordedAt: this.now });
        if (oddBelt >= 0) this.baggageLogistics.onInboundClaimBag(caseId, visit.id, oddBelt, unloaded, ready);
      }
      // Bags whose owners did not fly with them, as a bag may on a flight within the US, come
      // round with the rest, nobody coming for them, where the hall has an office to see to them.
      if (!international && carousel >= 0 && this.serviceOfHall.has(this.fittings.carousels[carousel].place)) {
        for (let b = 0; b < bags; b++) {
          if (!this.serviceRng.chance(CONFIG.baggageService.withoutOwner)) continue;
          const caseId = this.ramp.caseId(), unloaded = this.ramp.unload(visit, this.now, caseId);
          const ready = unloaded + this.serviceRng.range(wide ? 430 : 320, wide ? 620 : 475);
          this.reclaim.registerUnowned(caseId, carousel, ready);
          this.recordCaseOwner(caseId, { serial: -1, visitId: visit.id, direction: 'arriving', carousel, recordedAt: this.now });
          this.baggageLogistics.onInboundClaimBag(caseId, visit.id, carousel, unloaded, ready);
        }
      }
    }
    if (bags && claim) {
      // Where they came down to the arrivals floor, which a passenger at a shared hall's belt with no
      // place to wait goes back towards (EVENT.atClaim).
      this.activityPlace[id] = entrancePlace?.id ?? -1;
      // Choose a reserved position from the arrivals entrance, before entering a crowded belt aisle.
      steps.push(STEP.notify, EVENT.atClaim);
    } else {
      steps.push(STEP.notify, bags ? EVENT.pickup : EVENT.leave);
    }
    this.people.setScript(id, steps);
    if (passage) {
      this.bridges.begin(id, visit, passage);
      this.people.followBridge(id, passage.points, BRIDGE_FLOW.arriving, start === holdroom ? undefined : start);
    }
  }

  private startCabin(visit: Visit): BoardingCabin | undefined {
    const side = this.bridges.side(visit);
    if (!side) return;
    let cabin = this.outboundCabins.get(visit);
    if (!cabin) {
      cabin = new BoardingCabin(visit, side, this.rng.fork('outbound cabin ' + visit.id));
      this.outboundCabins.set(visit, cabin);
    }
    cabin.seated(visit.boarded, () => this.people.reserveSerial());
    return cabin;
  }

  private boardingGroupOf(person: number, visit: Visit, rng: Rng): number {
    const serial = this.people.serial[person];
    const cabin = this.outboundCabins.get(visit);
    if (cabin) return cabin.reserve(serial, this.people.size[person], rng).group;
    // A remote stand may have no aircraft interior connected to a bridge.
    let group = this.partyBoardingGroup.get(serial);
    if (group === undefined) {
      const seats = cabinOf(AIRCRAFT[visit.rotation.type]).seats;
      group = seats[rng.int(seats.length)].boardingGroup;
      this.partyBoardingGroup.set(serial, group);
    }
    return group;
  }

  private finishBoarding(person: number, visit: Visit): void {
    const people = this.people;
    this.partyBoardingGroup.delete(people.serial[person]);
    const cabin = this.outboundCabins.get(visit);
    if (cabin) {
      const party = cabin.receive(people, person);
      if (party) {
        party.connecting = !!(people.flags[person] & CONNECTING);
        party.purchase = this.lastPurchase(person, party.serial);
      }
      this.settling.add(cabin);
    }
    visit.boarded += people.size[person];
    this.stats.departing.boarded += people.size[person];
    if (people.flags[person] & CONNECTING) this.stats.connecting.boarded += people.size[person];
    if (this.internationalConnections.delete(people.serial[person])) this.stats.internationalConnections.boarded += people.size[person];
    this.partiesOf.get(visit.id)?.delete(person);
    this.shopPlans.delete(person);
    this.receipts.delete(person);
    people.remove(person);
  }

  // ---- events from the walkers ----------------------------------------------------------------

  private onNotify(person: number, event: number): void {
    const people = this.people;
    const visit = this.book.visits.get(people.visit[person]);
    switch (event) {
      case EVENT.airside:
        if (visit) this.afterSecurity(person, visit);
        else this.leaveBuilding(person, 'B', 'pickup');
        return;
      case EVENT.atPost:
        people.flags[person] |= AT_POST;
        // At their own pace again, whoever they were walking with (`leadAway`), and out no longer.
        people.speed[person] = STAFF_PACE;
        this.out.delete(person);
        return;
      case EVENT.policeThere:
        this.leadAway(person);
        return;
      case EVENT.released: {
        // Let go, out by the door they were led in by: on to where they were going, or home with
        // their flight gone meanwhile (`missed`).
        const held = this.held.get(person);
        if (held) this.screened.released += 1;
        this.forgetHeld(person);
        if (held?.missed !== undefined && held.serial === people.serial[person]) this.missed(person, held.missed);
        return;
      }
      case EVENT.atDoor:
        people.flags[person] |= AT_DOOR;
        // Let go on the way in, their post no longer wanted: in by the door, and off the floor.
        if (!this.staffPost.has(person)) people.setScript(person, [STEP.leave, 0]);
        return;
      case EVENT.atGate:
        if (visit) this.atGate(person, visit);
        else this.missed(person);
        return;
      case EVENT.atShop:
        if (visit) this.atShop(person, visit);
        else this.missed(person);
        return;
      case EVENT.shop:
        if (visit) this.joinTill(person, visit);
        else this.missed(person);
        return;
      case EVENT.atTill:
        if (visit) this.atTill(person, visit);
        else this.missed(person);
        return;
      case EVENT.tender:
        people.setDoing(person, DOING.pay, this.now + CONFIG.concessions.checkout.reachSeconds);
        return;
      case EVENT.paid:
        if (visit) this.checkout(person, visit);
        else this.missed(person);
        return;
      case EVENT.leaveShop:
        if (visit) this.leaveShop(person, visit);
        else this.missed(person);
        return;
      case EVENT.atRestroom:
        this.atRestroom(person);
        return;
      case EVENT.stallDone:
        this.stallDone(person);
        return;
      case EVENT.washed:
      case EVENT.restroomGiveUp: {
        // Out by the way in, whatever the walking grid would make of the walls; then on.
        const restroom = this.restrooms.get(this.activityPlace[person]);
        this.leaveRestroom(person);
        if (restroom) this.people.setScript(person, [STEP.point, restroom.entry, STEP.point, restroom.outside, STEP.notify, EVENT.outOfRestroom]);
        else if (visit) this.afterSecurity(person, visit);
        else this.missed(person);
        return;
      }
      case EVENT.outOfRestroom:
        if (visit) this.afterSecurity(person, visit);
        else this.missed(person);
        return;
      case EVENT.janitorAt:
      case EVENT.janitorCheck:
        this.janitorAt(person);
        return;
      case EVENT.janitorMore:
        this.cleanOn(person);
        return;
      case EVENT.atMachines:
        this.atMachines(person);
        return;
      case EVENT.ticketDone:
      case EVENT.ticketGiveUp:
        this.ticketDone(person);
        return;
      case EVENT.atKiosk:
        this.atKiosk(person);
        return;
      case EVENT.kioskDone:
        this.kioskDone(person, true);
        return;
      case EVENT.kioskGiveUp:
        this.kioskDone(person, false);
        return;
      case EVENT.board: {
        if (!visit || departureClosed(visit)) {
          this.missed(person);
          return;
        }
        // The gate changed while they made their way: on to the one the aircraft is at now.
        const gate = this.holdroomOf(visit);
        if (gate && Math.hypot(people.x[person] - gate.x, people.y[person] - gate.y) > GATE_REACH) {
          people.setScript(person, [STEP.walk, this.gateField(gate), STEP.queue, this.queueAt(gate), STEP.notify, EVENT.board]);
          return;
        }
        if (this.bridges.contact(visit)) {
          const passage = this.bridges.passage(visit, this.now);
          if (!passage || this.bridges.flightOf(person) !== visit) {
            if (gate && this.now < visit.etd - 120) people.setScript(person, [STEP.walk, this.gateField(gate), STEP.queue, this.queueAt(gate), STEP.notify, EVENT.board]);
            else this.missed(person);
            return;
          }
          people.syncFloorCell(person);
          const approach = this.bridges.fromScanner(visit, passage, people.x[person], people.y[person]);
          people.approachBridge(person, passage.boarding, [...approach, STEP.notify, EVENT.enterBridge]);
        } else {
          this.finishBoarding(person, visit);
        }
        return;
      }
      case EVENT.enterBridge:
        this.bridges.board(person);
        if (visit && people.bridge[person] === BRIDGE_FLOW.boarding) {
          this.startCabin(visit)?.admit(people, person);
        }
        return;
      case EVENT.exitCurb:
        this.exitByCurb(person);
        return;
      case EVENT.exitGarage:
        this.exitByGarage(person);
        return;
      case EVENT.atClaim: {
        const party=people.serial[person], carousel=this.carouselOf[person], line=this.claimLines[carousel];
        if (!line) {
          people.setScript(person, [STEP.notify, EVENT.pickup]);
          return;
        }
        const reserve = <T extends {x:number;y:number}>(options:T[], radius=Infinity) =>
          line.reserve(options,party,person,people.size[person],people.x[person],people.y[person],radius);
        const onlyMissing=this.reclaim.onlyMissing(party,carousel);
        const given = onlyMissing ? this.reclaim.pickup(party,carousel,0,this.now) : undefined;
        if (given?.here) {
          line.leave(party);
          this.pickupSpot.delete(party);
          people.syncFloorCell(person);
          this.offBelt(person, given.done);
          return;
        }
        const ready = !onlyMissing && !this.reclaim.waitingForFeed(party,this.now,carousel);
        // A remote family walks to the hall before taking frontage from someone at the belt.
        const stance = ready && reserve(line.fronts, PICKUP_RADIUS);
        if (stance) {
          this.pickupSpot.set(party,{person,stance});
          people.syncFloorCell(person);
          people.setScript(person,[STEP.walk,this.claimField(stance.waitCell),STEP.point,stance.waitPoint,
            STEP.point,stance.touchPoint,STEP.notify,EVENT.pickup]);
        } else {
          const wait=reserve(ready ? line.readyWaits : line.waits);
          people.syncFloorCell(person);
          const walk=wait ? [STEP.walk,this.claimField(wait.cell),STEP.point,wait.point] : [];
          const leavingFront = this.pickupSpot.delete(party);
          if (!wait && leavingFront) {
            // Shared claim halls have no single boarding area. Retreat to this passenger's entrance.
            const entrance = this.plan.places[this.activityPlace[person]];
            const cell=entrance ? this.plan.grids[FLOOR.arrivals].nearestCell(entrance.x,entrance.y,60) : -1;
            if (cell>=0) walk.push(STEP.walk,this.claimField(cell));
          }
          people.setScript(person,[...walk,STEP.wait,6,STEP.notify,EVENT.atClaim]);
        }
        return;
      }
      case EVENT.pickup: {
        const party = people.serial[person], carousel = this.carouselOf[person];
        const stance = this.pickupSpot.get(party)?.stance;
        if (stance && !this.atPickupEdge(party, carousel, stance.phase)) {
          people.setScript(person, [STEP.point, stance.touchPoint, STEP.notify, EVENT.pickup]);
          return;
        }
        const result = this.reclaim.pickup(party, carousel, stance?.phase ?? 0, this.now);
        people.luggage[person] = Math.min(LUGGAGE_SHOWN, result.collected);
        if (!result.here) {
          if (stance && (this.reclaim.waitingForFeed(party,this.now,carousel) || (result.wait>=1 && this.reclaim.onlyMissing(party,carousel)))) {
            this.claimLines[carousel].leave(party);
            people.setScript(person, [STEP.notify, EVENT.atClaim]);
            return;
          }
          people.setScript(person, [STEP.wait, Math.max(1, Math.ceil(result.wait)), STEP.notify, EVENT.pickup]);
          return;
        }
        this.claimLines[carousel]?.leave(party);
        this.pickupSpot.delete(party);
        people.syncFloorCell(person);
        this.offBelt(person, result.done);
        return;
      }
      case EVENT.penDrop:
        this.penDrop(person);
        return;
      case EVENT.atService:
        this.atService(person);
        return;
      case EVENT.reported:
        this.reported(person);
        return;
      case EVENT.atDesks:
        this.atDesks(person);
        return;
      case EVENT.deskDone:
        this.deskDone(person);
        return;
      case EVENT.atRoom:
        this.atRoom(person);
        return;
      case EVENT.atLoad:
        this.atLoad(person);
        return;
      case EVENT.atBeltEnd:
        this.atBeltEnd(person);
        return;
      case EVENT.inspected:
        this.inspected(person);
        return;
      case EVENT.atRoomPlace:
        this.atRoomPlace(person);
        return;
      case EVENT.leave: {
        // Arriving parties report twice: once ready to leave, to choose the way out, and once at it.
        if (this.kind(person) !== KIND.arriving) return;
        if (people.flags[person] & LEAVING) {
          this.stats.arriving.left += people.size[person];
          return;
        }
        // From abroad: through customs first.
        if (this.toCustoms(person)) return;
        const ticket = this.internationalConnections.get(people.serial[person]);
        if (ticket) {
          this.throughCustoms(person, ticket);
          return;
        }
        people.flags[person] |= LEAVING;
        this.activityPlace[person] = -1;
        this.carouselOf[person] = -1;
        const area = visit ? this.holdroomOf(visit)?.area ?? 'B' : 'B';
        const chosen = this.leaveBy[person];
        this.leaveBy[person] = -1;
        this.leaveBuilding(person, area, chosen >= 0 ? LEAVE_BY[chosen][0] : this.rng.weighted(LEAVE_BY, (e) => e[1])[0]);
        return;
      }
      case EVENT.roam:
        this.roam(person);
        return;
      case EVENT.aboard: {
        const station = this.stationList[this.boardAt[person]];
        this.boardAt[person] = -1;
        const train = station?.trains[station.trains.length - 1];
        if (train) {
          if (station.way.kind === 'airtrain') this.airTrain!.fromTerminal(train, people.size[person], this.now);
          else train.load += people.size[person];
          this.stats.byTrain.on += people.size[person];
        }
        return;
      }
      default:
        return;
    }
  }

  private nearestArea(place: { x: number; y: number }): string {
    let best = 'B';
    let bestD = Infinity;
    for (const [letter, cp] of this.plan.checkpoint) {
      const d = Math.hypot(cp.x - place.x, cp.y - place.y);
      if (d < bestD) {
        bestD = d;
        best = letter;
      }
    }
    return best;
  }

  private placeOfQueue(queue: number): Place | null {
    return this.placeByQueue[queue] ?? null;
  }

  /**
   * The waits at one kind of place: of those served, and of those still in line as if they were
   * served now, so that a line still growing when a run ends counts against it.
   */
  waitsWithLines(kind: 'checkpoint' | 'checkin' | 'customs'): WaitStats {
    const base = kind === 'checkpoint' ? this.stats.security : kind === 'checkin' ? this.stats.checkin : this.stats.customs;
    const out: WaitStats = { served: base.served, width: base.width, histogram: Uint32Array.from(base.histogram), longest: base.longest };
    for (const [placeId, queue] of this.queues) {
      if (this.plan.places[placeId]?.kind !== kind) continue;
      for (const { person, waited } of queue.waiting(this.now)) recordWait(out, waited, this.people.size[person]);
    }
    return out;
  }

  private onCalled(person: number, queue: number, waited: number): void {
    const place = this.placeOfQueue(queue);
    if (!place) return;
    const stats = place.kind === 'checkpoint' ? this.stats.security : place.kind === 'checkin' ? this.stats.checkin : place.kind === 'customs' ? this.stats.customs : null;
    if (!stats) return;
    recordWait(stats, waited, this.people.size[person]);
  }

  private onServed(person: number, queue: number, server: number): void {
    const place = this.placeOfQueue(queue);
    if (place?.kind === 'holdroom') {
      const visit = this.book.visits.get(this.people.visit[person]);
      if (visit?.boardingOpen && !departureClosed(visit) && this.holdroomOf(visit) === place && this.bridges.contact(visit)) {
        const lane = this.people.queueAt(queue).servers[server];
        const completedAt = lane.until;
        const passage = completedAt < visit.etd - 120 ? this.bridges.passage(visit, this.now) : undefined;
        if (passage) {
          this.bridges.begin(person, visit, passage);
          if (lane.reader) lane.reader.acceptedAt = completedAt;
        }
      }
      return;
    }
    if (place?.kind === 'checkpoint') {
      if (this.internationalConnections.has(this.people.serial[person])) this.stats.internationalConnections.screened += this.people.size[person];
      this.screen(person, place, server);
      return;
    }
    if (!place || place.kind !== 'checkin') return;
    // Bags go down to the bag room: screened, sorted to their flight's make-up and out to the aircraft in time, or not.
    const bags = this.bags[person];
    const visit = this.book.visits.get(this.people.visit[person]);
    const ticket = this.internationalConnections.get(this.people.serial[person]);
    const carried = this.people.departureCases.get(person);
    if (ticket && (visit !== ticket.onward || carried?.length !== bags || departureClosed(visit) || visit.etd - this.now < CONFIG.travellers.internationalConnection.withBags)) {
      this.missed(person, ticket.onward.outboundCancelled);
      return;
    }
    this.people.luggage[person] = 0;
    if (!bags) return;
    this.dropped.push(this.now, place.id, server, bags);
    const ids = this.ramp.accept(visit, carried ?? bags, this.now, (ticket ? this.connectionRng : this.rng).chance(0.002), ticket?.arrivalId);
    if (ticket) this.stats.internationalConnections.rechecked += ids.length;
    this.people.departureCases.delete(person);
    if (visit) this.checked(visit, person, ids);
    for (let i = 0; i < ids.length; i++) {
      const at = this.now + i * CONFIG.baggageLogistics.deskTagSeconds;
      this.checkinCases.push({id:ids[i], at, place:place.id, server, index:i, count:ids.length});
      const prev = this.caseOwners.get(ids[i]);
      if (prev) { prev.checkinPlace = place.id; prev.checkinServer = server; }
      if (visit) this.baggageLogistics.onCheckinDrop(ids[i], visit.id, place.id, server, at, ticket?.arrivalId);
    }
    this.bags[person] = 0;
  }

  /**
   * Someone has put their things on a security lane's belt and is on their way out through its
   * scanner: whether they are to be looked at again. Some are gone over with a hand wand past the
   * scanner; some have a bag opened at the belt's end, one at a time at a lane; and of those
   * travelling alone whose bag is opened, now and then one is held for the police, one at a time
   * at a checkpoint, where an officer stands by.
   */
  private screen(person: number, place: Place, server: number): void {
    const S = CONFIG.screening;
    // Drawn for everyone alike, whatever comes of it, so that one party's luck is not another's.
    const [which, wand, search, held] = [this.screenRng.next(), this.screenRng.range(...S.wand.seconds), this.screenRng.range(...S.search.seconds), this.screenRng.next()];
    const people = this.people;
    if (people.role[person] !== ROLE.passenger) return;
    const lane = this.laneAt(place, server);
    if (which < S.wand.share) {
      people.setExitWay(person, wayOut(lane, 'wand', wand));
      this.screened.wanded += 1;
      return;
    }
    if (which >= S.wand.share + S.search.share) return;
    const key = place.id * 1024 + server;
    if (this.now < (this.searchUntil.get(key) ?? 0)) return;
    this.searchUntil.set(key, this.now + TO_BELT_END + search);
    people.setExitWay(person, wayOut(lane, 'search', search));
    this.screened.searched += 1;
    // Their trays ride on to the belt's very end.
    const tray = this.trayOf(person);
    if (tray) tray.search = true;
    const holding = this.holding.get(place.id);
    if (holding !== undefined && this.now - (this.held.get(holding)?.since ?? -Infinity) > HELD_KEPT) this.forgetHeld(holding);
    if (held >= S.held.share || people.size[person] !== 1 || this.holding.has(place.id) || this.workerAt(`${place.id}:police`) < 0) return;
    this.holding.set(place.id, person);
    this.held.set(person, { serial: people.serial[person], place, server, since: this.now, rest: [], police: -1, policeSerial: -1, state: 'chosen', pace: people.speed[person] });
  }

  private trayOf(person: number): Tray | undefined {
    const tray = this.trayBy.get(person);
    return tray && tray.serial === this.people.serial[person] ? tray : undefined;
  }

  /** Whether a party's own bags are out of their hands now: on a security lane's belt, or left behind there by someone held. */
  thingsOnBelt(person: number, now: number): boolean {
    if (this.held.has(person)) return this.held.get(person)!.state !== 'chosen' || this.trayOf(person) !== undefined;
    const tray = this.trayOf(person);
    return tray !== undefined && now >= tray.from && now < tray.gone;
  }

  /**
   * Someone has stopped at a point of a security lane: those who work the lane turn to them, each
   * for as long as they stand there, and their things ride the belt from when they come to it
   * until they take them off at its far end.
   */
  private onStage(person: number, queue: number, server: number, stop: number, until: number): void {
    const place = this.placeOfQueue(queue);
    if (!place || place.kind !== 'checkpoint') return;
    const people = this.people;
    const [belt, scan, documents] = this.lanePosts(place, server);
    const officer = (key: string, doing: number): void => {
      const id = this.workerAt(key);
      if (id >= 0) people.setDoing(id, doing, until);
    };
    if (stop === -1) officer(documents, DOING.check);
    else if (stop === -2) {
      // Onto the belt as they come to it, and at its far end a little after they are done here.
      this.trays = this.trays.filter((t) => {
        if (this.now < t.gone) return true;
        if (this.trayBy.get(t.person) === t) this.trayBy.delete(t.person);
        return false;
      });
      const tray: Tray = { person, serial: people.serial[person], place: place.id, server, from: this.now + 2, arrive: Math.max(until + 4, this.now + 10), gone: this.now + CONFIG.screening.trayKept, count: Math.min(3, people.size[person]), search: false };
      this.trays.push(tray);
      this.trayBy.set(person, tray);
    } else if (people.doing[person] === DOING.scan) officer(scan, DOING.wave);
    else if (people.doing[person] === DOING.arms) officer(scan, DOING.wand);
    else if (people.doing[person] === DOING.collect) {
      // Taken off the belt as they stand there; left on it for whoever is called aside to have a bag opened.
      const tray = this.trayOf(person);
      if (tray && !tray.search) tray.gone = until;
    } else if (people.doing[person] === DOING.watch) {
      officer(belt, DOING.search);
      const tray = this.trayOf(person);
      if (tray) tray.gone = until;
      this.holdAside(person);
    }
  }

  /**
   * The points someone held and the officer who comes for them walk by: the officer from the
   * police's post to a step beyond them from the staff door, on the aisle behind the belts' ends,
   * turned to the bag; and both from there to the door the police came by, along the aisle. Null
   * where there is no such walk clear of the walls and the furniture, as with a wall between a
   * lane's end and the aisle: nobody is held at that lane.
   */
  private heldWay(h: HeldAside): { police: number[]; away: number[] } | null {
    const key = h.place.id * 1024 + h.server;
    const known = this.heldWays.get(key);
    if (known !== undefined) return known;
    const made = this.makeHeldWay(h.place, h.server);
    this.heldWays.set(key, made);
    return made;
  }

  private makeHeldWay(place: Place, server: number): { police: number[]; away: number[] } | null {
    const walks = this.heldWalks(place, server);
    if (!walks) return null;
    const people = this.people;
    const [beside, bag] = [walks.police[walks.police.length - 1], laneSpot(this.laneAt(place, server), SPOT.search)];
    const point = ([x, y]: Point, facing = NaN): number => people.addPoint(x, y, facing, true);
    return {
      police: walks.police.slice(1).map((p, k, all) => point(p, k === all.length - 1 ? Math.atan2(bag[1] - beside[1], bag[0] - beside[0]) : NaN)),
      away: walks.away.slice(1).map((p) => point(p)),
    };
  }

  /**
   * The walks made for someone held at a lane, as points on the floor: the police's from their post
   * to beside them, and from there by where they stand to the staff door; null where nobody is
   * held, there being no such walk clear of the walls and the furniture (`heldWay`).
   */
  heldWalks(place: Place, server: number): { police: Point[]; away: Point[] } | null {
    const lane = this.laneAt(place, server);
    const lanes = this.queues.get(place.id)!.servers.length;
    const way: Point[] | undefined = this.staffWayOf(place).ways[wayIndex(lanes, 0, JOB.police)];
    const floor = this.staffFloors.get(place.id);
    if (!floor || !way || way.length < 2) return null;
    const [door, post] = [way[0], way[way.length - 1]];
    const [ux, uy] = [Math.cos(lane.heading), Math.sin(lane.heading)];
    const across = ([x, y]: Point): number => -(x - lane.x) * uy + (y - lane.y) * ux;
    // The aisle's point opposite somewhere: it runs across the lanes, behind their belts' ends.
    const onAisle = (p: Point): Point => laneSpot(lane, [AISLE.along, across(p)]);
    const clear = (walk: Point[]): boolean => walk.every((p, k) => k === 0 || Math.hypot(p[0] - walk[k - 1][0], p[1] - walk[k - 1][1]) < 0.05 || floor.clear(walk[k - 1][0], walk[k - 1][1], p[0], p[1]));
    const at = laneSpot(lane, SPOT.held);
    // The officer a step beyond them from the door, so as to be behind them all the way to it.
    const beyond = across(at) >= across(door) ? 0.75 : -0.75;
    const beside = laneSpot(lane, [SPOT.held[0], SPOT.held[1] + beyond]);
    const coming = [[post, beside], [post, onAisle(post), beside]].find(clear);
    // Away by the aisle to opposite the door, or by the points the police came by from it.
    const going = [[beside, at, door], [beside, at, onAisle(door), door], [beside, at, ...way.slice(1, -1).reverse(), door]].find(clear);
    // And their own first step, from their bag out onto the aisle.
    const bag = laneSpot(lane, SPOT.search);
    return coming && going && clear([bag, at]) ? { police: coming, away: going } : null;
  }

  /** Someone chosen to be held has come to the belt's end, their bag opened: they stay by it, and the officer standing by is called for them. */
  private holdAside(person: number): void {
    const people = this.people;
    const h = this.held.get(person);
    if (!h || h.state !== 'chosen' || h.serial !== people.serial[person]) return;
    const police = this.workerAt(`${h.place.id}:police`);
    const rest = people.restOf(person);
    const ways = police < 0 ? null : this.heldWay(h);
    // Nobody to come for them, no clear walk to them and away, or more to go on to than a script holds: their bag is closed and they go on.
    if (!ways || rest.length / 2 + ways.away.length + 2 > STEPS) {
      this.forgetHeld(person);
      return;
    }
    [h.rest, h.police, h.policeSerial, h.state, h.since] = [rest, police, people.serial[police], 'waiting', this.now];
    this.searchUntil.set(h.place.id * 1024 + h.server, Infinity);
    people.setScript(person, [STEP.wait, 1e8]);
    // Out from their post on its work until they are back at it: not there to be called for another.
    people.flags[police] &= ~AT_POST;
    this.out.set(police, people.serial[police]);
    people.setScript(police, [...ways.police.flatMap((p) => [STEP.point, p]), STEP.notify, EVENT.policeThere, STEP.wait, 1e8]);
  }

  /** The officer called for someone held has come to them: they are led along the staff's aisle and out by its door, the officer a step behind, and kept behind it a while. */
  private leadAway(police: number): void {
    const people = this.people;
    const key = this.staffPost.get(police);
    const post = key ? this.postOf.get(key) : undefined;
    // Let go from the post on the way to them: on from behind the door once they are let go (`release`).
    const off = this.offAfterHoldOf(police);
    const toPost = key && post ? [...this.pointsOf(key, post).to.flatMap((p) => [STEP.point, p]), STEP.notify, EVENT.atPost, STEP.wait, 1e8] : off ? off.home : [STEP.leave, 0];
    const found = [...this.held].find(([, h]) => h.police === police && h.state === 'waiting');
    // Gone meanwhile, as with their flight called off: nobody to lead away, and back to the post.
    const waiting = found && people.alive[found[0]] === 1 && people.serial[found[0]] === found[1].serial && people.scriptOf(found[0]).join() === [STEP.wait, 1e8].join();
    if (!found || !waiting) {
      if (found) this.forgetHeld(found[0]);
      if (key) people.setScript(police, toPost);
      // Let go from the post on the way to them: back to the door by the post's way back, and on.
      const was = off ? this.postOf.get(off.key) : undefined;
      if (off && was) people.setScript(police, withinScript([...this.pointsOf(off.key, was).back.flatMap((p) => [STEP.point, p]), ...off.home]));
      return;
    }
    const [person, h] = found;
    const S = CONFIG.screening.held;
    const there = this.heldWay(h)!.away.flatMap((p) => [STEP.point, p]);
    h.state = 'led';
    this.searchUntil.set(h.place.id * 1024 + h.server, this.now + 4);
    people.setDoing(person, DOING.held, this.now + 180);
    people.setDoing(police, DOING.escort, this.now + 180);
    people.setScript(person, [...there, STEP.away, Math.round(this.screenRng.range(...S.away)), STEP.notify, EVENT.released, ...h.rest]);
    // A step behind them, at a walk: the officer's own pace, or theirs if slower, however fast they
    // came, as one running for their flight does (until 10 December they were led at a run, the
    // officer five metres behind); with them behind the door a while, and back to the post.
    const pace = Math.min(people.speed[person], STAFF_PACE);
    people.speed[person] = pace;
    // Standing until a second after they set off, and on after them by the same points (`keepEscorts`).
    people.speed[police] = 0;
    h.leading = this.now;
    h.led = pace;
    h.escort = 'standing';
    people.setScript(police, withinScript([...there, STEP.away, S.police, ...toPost]));
    this.screened.held += 1;
  }

  /**
   * Each officer leading someone held to the staff door a step behind them (`leadAway`): standing
   * until a second after they set off, then at the pace they are led at, and briskly while further
   * back. Until 11 December the officer's script waited a second and walked at that pace all the
   * way, and setting off after the wait cost them a step; where each stood from the first point,
   * and the part of a step each lost arriving at it, could leave them two seconds behind, 2.34 m at
   * 1.17 m/s (Checkpoint C, seed 5 from 07:00, in test/checkpoint-officers.test.ts). Only their own
   * pace is changed, and once the one held is behind the door, or the officer there or gone on, it
   * is the pace they were led at again.
   */
  private keepEscorts(): void {
    const people = this.people;
    const { setOffAfter, behind, brisk } = CONFIG.screening.held;
    for (const [person, h] of this.held) {
      const police = h.police;
      if (h.state !== 'led' || h.leading === undefined || h.led === undefined || h.escort === undefined || h.escort === 'done') continue;
      if (police < 0 || people.alive[police] !== 1 || people.serial[police] !== h.policeSerial) continue;
      const along = people.alive[person] === 1 && people.serial[person] === h.serial && people.act[person] !== ACT.away && people.act[police] !== ACT.away && people.floor[police] === people.floor[person];
      const apart = along ? Math.hypot(people.x[police] - people.x[person], people.y[police] - people.y[person]) : 0;
      const standing = h.escort === 'standing' && this.now < h.leading + setOffAfter;
      const escort = !along ? 'done' : standing ? 'standing' : apart > behind ? 'brisk' : 'walking';
      if (escort === h.escort) continue;
      h.escort = escort;
      people.speed[police] = escort === 'standing' ? 0 : escort === 'brisk' ? h.led * brisk : h.led;
    }
  }

  /** Someone held is so no longer: let go, gone, or never come for. Their checkpoint may hold another. */
  private forgetHeld(person: number): void {
    const h = this.held.get(person);
    if (!h) return;
    this.held.delete(person);
    // Their officer at the pace they were led at, if not so already (`keepEscorts`).
    if ((h.escort === 'standing' || h.escort === 'brisk') && h.led !== undefined && this.people.alive[h.police] === 1 && this.people.serial[h.police] === h.policeSerial) this.people.speed[h.police] = h.led;
    if (this.holding.get(h.place.id) === person) this.holding.delete(h.place.id);
    const key = h.place.id * 1024 + h.server;
    if (this.searchUntil.get(key) === Infinity) this.searchUntil.set(key, this.now);
    if (this.people.alive[person] && this.people.serial[person] === h.serial) {
      this.people.setDoing(person, DOING.none, 0);
      // Their own pace again, led away at a walk as they were (`leadAway`).
      this.people.speed[person] = h.pace;
    }
  }

  /** Arriving bags not yet collected or reported lost: on their way to a belt, or on one. */
  arrivingBagsInside(): number {
    return this.reclaim.inside;
  }

  /** The reclaim belts no case has come onto yet, by their hall's name and their number among the airport's belts. */
  idleBelts(): string[] {
    return this.fittings.carousels.flatMap((c, i) => this.reclaim.fedOn(i) ? [] : [`${this.plan.places[c.place].name} (belt ${i})`]);
  }

  bagsInSystem(): number { return this.stats.bags.pendingOutbound; }

  private desksAt(x: number, y: number): Turned<FloorRect & { owner: number }>[] | undefined {
    let grid = this.deskGrid;
    if (!grid) {
      grid = new Map();
      const CELL = 20;
      for (const r of this.deskRows) {
        const reach = Math.hypot(r.halfL, r.halfW);
        const cx0 = Math.floor((r.x - reach) / CELL), cx1 = Math.floor((r.x + reach) / CELL);
        const cy0 = Math.floor((r.y - reach) / CELL), cy1 = Math.floor((r.y + reach) / CELL);
        for (let cx = cx0; cx <= cx1; cx += 1) {
          const base = (cx + 32768) * 65536;
          for (let cy = cy0; cy <= cy1; cy += 1) {
            const k = base + (cy + 32768);
            let list = grid.get(k);
            if (!list) grid.set(k, (list = []));
            list.push(r);
          }
        }
      }
      this.deskGrid = grid;
    }
    return grid.get((Math.floor(x / 20) + 32768) * 65536 + (Math.floor(y / 20) + 32768));
  }

  private lineAreasAt(x: number, y: number): number[] | undefined {
    let grid = this.lineAreaGrid;
    if (!grid) {
      grid = new Map();
      const CELL = 20;
      for (let i = 0; i < this.lineAreas.length; i += 1) {
        const o = this.lineAreas[i];
        if (!o) continue;
        const reach = Math.hypot(o.halfL, o.halfW);
        const cx0 = Math.floor((o.x - reach) / CELL), cx1 = Math.floor((o.x + reach) / CELL);
        const cy0 = Math.floor((o.y - reach) / CELL), cy1 = Math.floor((o.y + reach) / CELL);
        for (let cx = cx0; cx <= cx1; cx += 1) {
          const base = (cx + 32768) * 65536;
          for (let cy = cy0; cy <= cy1; cy += 1) {
            const k = base + (cy + 32768);
            let list = grid.get(k);
            if (!list) grid.set(k, (list = []));
            list.push(i);
          }
        }
      }
      this.lineAreaGrid = grid;
    }
    return grid.get((Math.floor(x / 20) + 32768) * 65536 + (Math.floor(y / 20) + 32768));
  }

  private claimField(cell:number):number {
    let id=this.claimFields.get(cell);
    if (id===undefined) {
      const grid=this.plan.grids[FLOOR.arrivals];
      id=this.people.addGoalField(FLOOR.arrivals,[cell],grid.cx[cell],grid.cy[cell]);
      this.claimFields.set(cell,id);
    }
    return id;
  }

  private atPickupEdge(party: number, carousel: number, phase: number): boolean {
    const wait = this.pickupSpot.get(party);
    if (!wait) return false;
    const {person, stance} = wait, p = this.people;
    return Boolean(p.alive[person] && p.serial[person] === party && this.carouselOf[person] === carousel
      && this.claimLines[carousel]?.owns(party,stance.x,stance.y)
      && p.floor[person] === FLOOR.arrivals && stance.phase === phase && Math.hypot(p.x[person]-stance.x, p.y[person]-stance.y) < 0.15);
  }

  currentRampJob(visit: number, now: number) { return this.ramp.current(visit, now); }
  acceptedBagsFor(visit: number): number { return this.ramp.manifest(visit); }
  /** The bags in a flight's hold, by id; none once it has gone. */
  bagsInHold(visit: number): readonly number[] { return this.ramp.inHold(visit); }
  carouselCases(carousel: number, now: number) { return this.reclaim.cases(carousel, now); }

  /** One row per inbound visit actually using this belt, in a stable order as its cases circulate. */
  carouselFlights(carousel: number) {
    const loads = this.reclaim.flightLoads(carousel, (id) => this.caseOwners.get(id)?.visitId);
    const rows = [];
    for (const [id, onBelt] of loads) {
      const rotation = this.book.visits.get(id)?.rotation;
      if (!rotation) continue;
      rows.push({ id, flight: rotation.arrFlight, origin: DESTINATIONS[rotation.from]?.city ?? rotation.from, onBelt });
    }
    return rows.sort((a, b) => a.id - b.id);
  }

  passengerCases(person: number, now: number) { return this.reclaim.passengerCases(this.people.serial[person], now); }

  /** Forget bag drops whose bags have long gone down the belt. */
  private pruneDrops(): void {
    let from = 0;
    while (from < this.dropped.length && this.dropped[from] < this.now - DROPS_KEPT) from += 4;
    if (from) this.dropped.splice(0, from);
    let stale = 0;
    while (stale < this.checkinCases.length && this.checkinCases[stale].at < this.now - DROPS_KEPT) stale++;
    if (stale) this.checkinCases.splice(0,stale);
    if (this.caseOwners.size > 24_000) {
      // Every record older than the cutoff whose bag has gone from the bag room and the claim halls
      // is forgotten. Those older than it are the ones looked at before and kept, and those come to
      // since in the order the records were given their times, which is the order of the times; any
      // of either given a later time since, or forgotten, is passed over.
      const cutoff = this.now - 8 * 3600;
      const [times, old] = [this.ownerTimes, this.oldOwners];
      let at = this.ownerTimesAt;
      for (; at < times.length && times[at + 1] < cutoff; at += 2) old.push(times[at], times[at + 1]);
      if (at > 1 << 16) {
        times.splice(0, at);
        at = 0;
      }
      this.ownerTimesAt = at;
      let kept = 0;
      for (let i = 0; i < old.length; i += 2) {
        const [caseId, recordedAt] = [old[i], old[i + 1]];
        const rec = this.caseOwners.get(caseId);
        if (!rec || rec.recordedAt !== recordedAt) continue;
        if (this.ramp.inspectCase(caseId, this.now) || this.reclaim.inspectCase(caseId, this.now)) {
          old[kept++] = caseId;
          old[kept++] = recordedAt;
          continue;
        }
        this.caseOwners.delete(caseId);
        if (rec.serial > 0) this.ownedBySerial.delete(rec.serial);
      }
      old.length = kept;
    }
  }

  /** Seconds the person called at a line will take there: for each of their party, or each bag at check-in. */
  private serviceTimeAt(person: number, queue: number): number {
    const size = this.people.size[person] || 1;
    const place = this.placeOfQueue(queue);
    switch (place?.kind) {
      case 'checkpoint':
        return serviceTime(SERVICE.checkpoint, size, this.rng);
      case 'checkin':
        if (place.floor === FLOOR.arrivals) return serviceTime(SERVICE.recheck, this.bags[person], this.connectionRng);
        return serviceTime(SERVICE.checkin, this.bags[person], this.rng);
      case 'customs':
        return serviceTime(SERVICE.customs, size, this.rng);
      case 'holdroom':
        return serviceTime(SERVICE.holdroom, size, this.rng);
      default:
        // Only these four kinds of place have a line (`queueAt` is asked for no other).
        throw new Error(`serviceTimeAt: no service at a line of ${place?.kind ?? 'no place'}`);
    }
  }

  // ---- gates ---------------------------------------------------------------------------------

  /** Open boarding when the airside does, and close the doors when the time comes. */
  private manageBoarding(now: number): void {
    for (const visit of this.book.visits.values()) {
      if (visit.outboundCancelled) {
        // The outbound customers went home. A late inbound still unloads, then departs empty.
        if (!visit.doorsClosed && visit.deplaned >= visit.rotation.paxIn && visit.service?.jobs.cleaning.status === 'done' && !this.bridges.occupied(visit)) closePassengerDoors(visit, now);
        continue;
      }
      const signal = this.signalOf(visit);
      if (!visit.boardingOpen && !visit.doorsClosed) this.announceGate(visit, now);
      if (visit.boardingOpen && !this.boarding.has(visit.id)) {
        this.boarding.add(visit.id);
        this.boardingOpenedAt.set(visit.id, now);
        this.startCabin(visit);
        this.people.setSignal(signal, true);
        // Those waiting at the gate board when their group is called, staying in their seats till
        // then; anyone waiting at the gate the flight used to have goes to the one it has now.
        const holdroom = this.holdroomOf(visit);
        for (const person of this.partiesOf.get(visit.id) ?? []) {
          if (!holdroom || this.people.floor[person] !== FLOOR.airside) continue;
          const party = this.gatePlans.get(visit)?.parties.get(person);
          const tracked = party?.serial === this.people.serial[person] ? party : undefined;
          if (this.people.waitingFor(person) !== signal) {
            // A last-minute change can catch them still walking to the old room.
            if (tracked && tracked.gate !== holdroom) this.walkToGate(person, visit, holdroom);
            continue;
          }
          const away = Math.hypot(this.people.x[person] - holdroom.x, this.people.y[person] - holdroom.y) > CONFIG.turnaround.gateCallRadius;
          const rng = tracked?.moved ? this.rng.fork('new gate call ' + visit.id + ' ' + tracked.serial) : this.rng;
          const group = this.boardingGroupOf(person, visit, rng);
          const delay = boardingGroupDelay(visit, now, rng, group);
          if (away) {
            const afterWalk = Math.max(0, delay - 45);
            const hold = afterWalk > 0 ? [STEP.wait, afterWalk] : [];
            this.people.setScript(person, [STEP.walk, this.gateField(holdroom), ...hold, STEP.queue, this.queueAt(holdroom), STEP.notify, EVENT.board]);
          } else {
            this.people.setScript(person, [STEP.wait, delay, STEP.walk, this.gateField(holdroom), STEP.queue, this.queueAt(holdroom), STEP.notify, EVENT.board]);
          }
        }
        this.gatePlans.delete(visit);
      }
      if (!this.boarding.has(visit.id)) {
        // A flight that never came: after four hours its passengers go home.
        if (!visit.doorsClosed && visit.std < now - 4 * 3600 && visit.onBlockAt === NOT_YET && this.partiesOf.get(visit.id)?.size) {
          visit.outboundCancelled = true;
          for (const person of [...(this.partiesOf.get(visit.id) ?? [])]) this.missed(person, true);
          this.partiesOf.delete(visit.id);
          this.checkedOf.delete(visit.id);
          // Their bags never flew: they go back to their owners.
          this.ramp.cancel(visit, now);
        }
        continue;
      }
      const remaining = this.partiesOf.get(visit.id);
      const closeAt = visit.etd - CONFIG.turnaround.doorsClose * 60;
      // The doors about to close: anyone of the flight not yet at its gate hurries.
      if (remaining && now >= closeAt - CONFIG.turnaround.hurryFrom * 60) this.hurry(visit, remaining);
      const everyone = !remaining || remaining.size === 0;
      if (now >= closeAt && (everyone || now >= visit.etd - 120)) {
        // Stop admitting new parties at cutoff. Those already scanned must reach the aircraft
        // door, and those still deplaning must leave the bridge, before it can retract.
        const cabin = this.outboundCabins.get(visit);
        if (this.bridges.occupied(visit) || (cabin && this.settling.has(cabin))) {
          for (const person of [...(remaining ?? [])]) if (this.bridges.flightOf(person) !== visit) this.missed(person);
          continue;
        }
        closePassengerDoors(visit, now);
        this.boarding.delete(visit.id);
        this.boardingOpenedAt.delete(visit.id);
        this.people.setSignal(signal, false);
        for (const person of [...(remaining ?? [])]) this.missed(person);
        this.partiesOf.delete(visit.id);
        this.checkedOf.delete(visit.id);
      }
    }
  }

  /**
   * Those of a flight whose doors are about to close who are not yet at its gate run for it, or,
   * with children, walk briskly: once each, never slower than they were.
   */
  private hurry(visit: Visit, remaining: Set<number>): void {
    const people = this.people;
    const gate = this.holdroomOf(visit);
    for (const person of remaining) {
      if (!people.alive[person] || this.bridges.flightOf(person) || people.flags[person] & HURRIED) continue;
      if (gate && people.floor[person] === FLOOR.airside && Math.hypot(people.x[person] - gate.x, people.y[person] - gate.y) <= GATE_REACH) continue;
      people.flags[person] |= HURRIED;
      const [slow, fast] = people.size[person] >= 3 ? CONFIG.turnaround.brisk : CONFIG.turnaround.run;
      const run = this.rng.range(slow, fast);
      // Held for the police, they run once let go, not while they are led away (`forgetHeld`).
      const held = this.held.get(person);
      if (held && held.serial === people.serial[person]) held.pace = Math.max(held.pace, run);
      else people.speed[person] = Math.max(people.speed[person], run);
      this.stats.departing.hurried += people.size[person];
    }
  }

  // ---- lanes and staff -----------------------------------------------------------------------

  /** Open as many lanes, desks and booths as the line needs, within what the place has. */
  private manageLanes(now: number): void {
    const hour = hourOfDay(now);
    const night = hour < NIGHT[1] || hour > NIGHT[0];
    for (const [placeId, queue] of this.queues) {
      const place = this.plan.places[placeId];
      if (place.kind === 'holdroom') continue;
      let people = 0;
      for (const p of queue.line) people += this.people.size[p] || 1;
      const mean = place.kind === 'checkpoint' ? STAFFING.mean.checkpoint
        : place.kind === 'checkin' ? (place.floor === FLOOR.arrivals ? meanService(SERVICE.recheck, 1) : STAFFING.mean.checkin)
        : STAFFING.mean.customs;
      // A closed checkpoint takes nobody new, but works through whoever is in line, then shuts.
      const least = this.closedCheckpoints.has(placeId) ? (people > 0 ? 1 : 0) : night ? STAFFING.leastAtNight : STAFFING.least;
      queue.setOpen(openNext(queue.openServers, countersFor({ target: STAFFING.target, least, most: queue.servers.length }, people, mean)));
    }
  }

  private manageStaff(now: number, first: boolean): void {
    const wanted = new Map<string, PostOf>();
    for (const [placeId, queue] of this.queues) {
      const place = this.plan.places[placeId];
      if (place.kind === 'holdroom' && !this.boardingAt(place)) continue;
      const role = place.kind === 'checkpoint' ? ROLE.security : place.kind === 'checkin' ? ROLE.agent : place.kind === 'customs' ? ROLE.officer : ROLE.gate;
      const lanes = queue.servers.length;
      queue.servers.forEach((s, i) => {
        if (!s.open) return;
        wanted.set(`${placeId}:${i}`, { place, server: i, role });
        if (place.kind !== 'checkpoint') return;
        // A lane takes three to work: at the belt's end, past the scanner, and at the stand where documents are looked at.
        wanted.set(`${placeId}:${i}:scan`, { place, server: i, role, way: wayIndex(lanes, i, JOB.scan), job: JOB.scan });
        wanted.set(`${placeId}:${i}:id`, { place, server: i, role, way: wayIndex(lanes, i, JOB.documents), job: JOB.documents });
      });
      // And one of the airport's police stands by a checkpoint with a lane open, wherever it has a way for them (`screeningWays`).
      if (place.kind === 'checkpoint' && queue.openServers > 0 && this.staffWayOf(place).ways.length > wayIndex(lanes, 0, JOB.police)) {
        wanted.set(`${placeId}:police`, { place, server: -1, role: ROLE.officer, way: wayIndex(lanes, 0, JOB.police), job: JOB.police });
      }
    }
    if (tradingHours(now)) {
      for (const shop of this.shops) {
        if (shop.kind !== 'lounge' && this.concessions.hasOutlet(shop.id)) wanted.set(`shop:${shop.id}`, { place: shop, server: -1, role: ROLE.shop });
      }
    }
    // Each claim hall's baggage service office, round the clock: arrivals come at all hours.
    for (const s of this.services) wanted.set(s.key, { place: s.place, server: -1, role: ROLE.agent });
    // Customs' desks at each hall's way out, and its room's benches, as many as are open, and its X-ray.
    for (const [area, c] of this.customsOf) {
      for (let k = 0; k < this.customsPosts(c); k += 1) if (this.customsWanted(c, k)) wanted.set(`cbp:${area}:${k}`, { place: c.place, server: k, role: ROLE.officer });
    }
    for (const [key, post] of wanted) this.postOf.set(key, post);
    // At the start the staff on duty are at their posts already; after it, the next shift come by
    // the ways into the building, and others by their doors.
    keepPosts(this.posts, wanted, first ? this.openingDuty : this.duty, now);
    // A counter serves only while someone is at it to work it: its holder, or whoever covers a break.
    for (const [placeId, queue] of this.queues) {
      const checkpoint = this.plan.places[placeId].kind === 'checkpoint';
      queue.servers.forEach((s, i) => {
        // A security lane is worked by all three of its officers, or it calls nobody.
        s.attended = this.worked(`${placeId}:${i}`) && (!checkpoint || (this.worked(`${placeId}:${i}:scan`) && this.worked(`${placeId}:${i}:id`)));
      });
    }
    this.manageCleaners(now, first);
  }

  /**
   * What keeping the posts asks of the airport. The next shift come to work by the ways into the
   * building, each setting off to be at their post a few minutes before the shift, and walk in by
   * their post's staff door; those they relieve go back out by the door and home the way they came.
   * Those brought to fill a post during a shift come from behind its door, and go back behind it
   * when it is no longer wanted. Each holder's breaks are those of the time from when they took the
   * post up, or from the shift's start for those at their posts at the start, to the shift's end,
   * all a little earlier or later as a supervisor staggers them; a gate's agents have none here. A
   * break is spent behind the post's door; whoever covers it comes from behind the door, as many at
   * a time as the place can spare, and goes back behind it.
   */
  private duty = this.dutyFor(false);
  /** The same at the start of a run, when those on duty are at their posts already. */
  private openingDuty = this.dutyFor(true);

  private dutyFor(opening: boolean): Duty<string, PostOf, Hand> {
    return {
      present: (hand) => this.present(hand),
      atPost: (hand) => this.atPost(hand),
      done: (key) => {
        // An office's agent finishes with whoever is at the counter.
        const service = this.serviceOfPost(key);
        if (service) return service.facility.users === 0;
        // A customs officer with whoever is at their desk, bench or X-ray.
        const station = this.customsStation(key);
        if (station) return station.facility.servers[station.server] < 0;
        const post = this.postOf.get(key);
        if (post?.role === ROLE.shop) return this.checkouts.line(post.place.id)[0]?.started == null;
        const server = post && post.server >= 0 ? this.queues.get(post.place.id)?.servers[post.server] : undefined;
        if (!post || !server) return true;
        if (server.serving >= 0) return false;
        // A security lane's three see the last they called out of it: through the scanner, their
        // things off the belt, an opened bag shut. Until 9 December a lane's work was done as its
        // last passenger left the belt's near end, and the three of a lane no longer wanted walked
        // off with them still in the scanner; one whose bag was then opened stood watching nobody
        // open it, and whoever came back to the lane as it opened again stood by.
        return post.place.kind !== 'checkpoint' || !this.people.anyLeaving(this.queueId.get(post.place.id)!, post.server);
      },
      shift: (key, post) => {
        const current = shiftCount(this.now, SHIFTS_FROM, SHIFT_HOURS);
        // Nobody sets off for the next shift sooner than the longest commute before it.
        if (this.now < shiftStart(current + 1, SHIFTS_FROM, SHIFT_HOURS) - LONGEST_COMMUTE) return current;
        return shiftDue(this.now, this.commuteOf(key, post, current + 1).lead, SHIFTS_FROM, SHIFT_HOURS);
      },
      breaks: (key, shift) => {
        const post = this.postOf.get(key)!;
        if (post.place.kind === 'holdroom') return [];
        const [start, end] = [shiftStart(shift, SHIFTS_FROM, SHIFT_HOURS), shiftStart(shift + 1, SHIFTS_FROM, SHIFT_HOURS)];
        // At work since the shift began, for those at their posts at the start, whose breaks gone by were taken before it.
        const from = opening ? start : Math.max(this.now, start);
        const offset = this.breakRng.range(-BREAKS.stagger, BREAKS.stagger);
        return breaksOf((end - from) / 3600, BREAKS)
          .map((b) => ({ at: from + b.at + offset, length: b.length, alone: from + b.at + offset + BREAKS.wait }))
          .filter((b) => !opening || b.at > this.now);
      },
      bring: (key, post, why) => {
        if (why === 'cover' && this.coversOut(post.place) >= this.coversFor(post.place)) return null;
        const points = this.pointsOf(key, post);
        // The way into the building they came to work by, if their post has a way in: for the next
        // shift, the one drawn for their commute, walked in from; for those at their posts at the
        // start or behind their doors already, one drawn as theirs would have been. A cover is at
        // work behind the door already, and goes back behind it.
        const route = why === 'cover' ? null : this.routeOf(key, post);
        const walksIn = !opening && why === 'relieve';
        const way = !route ? null : walksIn ? (this.commutes.get(key)?.way ?? null) : this.wayFor(route, this.commuteRng.weighted(COME_BY, (e) => e[1])[0]);
        const [floor, [x, y]]: [number, Point] = walksIn && way ? [way.floor, [way.x, way.y]] : [post.place.floor, opening ? points.post : points.door];
        const id = this.people.add(post.role, floor, x, y, STAFF_PACE, UNIFORM[post.role] ?? 0, this.rng.int(0x7fffffff), 1);
        if (id < 0) return null;
        this.staffPost.set(id, key);
        this.homeWay[id] = way ? way.id : -1;
        const toPost = [...points.to.flatMap((point) => [STEP.point, point]), STEP.notify, EVENT.atPost, STEP.wait, 1e8];
        if (opening) {
          this.people.flags[id] = KIND.staff | AT_DOOR | AT_POST;
          // At their post already, turned as whoever walks to it comes to stand.
          if (!Number.isNaN(points.facing)) this.people.facing[id] = points.facing;
          this.people.setScript(id, [STEP.wait, 1e8]);
        } else if (walksIn && route && way) {
          // To the door's floor, through the door, and on along the way to the post, on its floor.
          this.people.flags[id] = KIND.staff;
          const onto = route.floor !== post.place.floor ? [STEP.floor, post.place.floor] : [];
          this.people.setScript(id, [...this.stepsIn(route), STEP.point, points.doorAt, STEP.notify, EVENT.atDoor, ...onto, ...toPost]);
        } else {
          this.people.flags[id] = KIND.staff | AT_DOOR;
          this.people.setScript(id, toPost);
        }
        return { id, serial: this.people.serial[id] };
      },
      release: (hand, key, why) => {
        const id = hand.id;
        const held = this.posts.get(key)!;
        const incoming = held.relief?.serial === hand.serial;
        this.leavingPost.set(id, { serial: hand.serial, key, shift: held.shift + (incoming ? 1 : 0), why });
        // Let go while out for someone held, on the way to them or leading them to the door and
        // behind it (relieved, done covering a break, or the post no longer wanted): they see it
        // through, and from behind the door go on as anyone let go from it does, home if relieved,
        // not back to the post (`leadAway`). Until 10 December the hold ended there: done covering
        // as the post's holder came back from a break, the officer leading someone away at
        // Checkpoint B turned back, and the one held went on to the door and behind it alone (seed
        // 8 from 07:00, with everyone on their own whose bag is opened held); and one still waiting
        // for an officer let go had their bag closed and went on (`keepHeld`). Out from behind the
        // door on the way back to the post, they are let go as anyone is.
        const rest = this.people.restOf(id);
        let door = -1;
        for (let i = 0; i < rest.length && door < 0; i += 2) if (rest[i] === STEP.away) door = i;
        const toThem = [...this.held.values()].some((h) => h.police === id && h.state === 'waiting');
        if (this.withHeld(id) && (door >= 0 || toThem)) {
          this.people.flags[id] &= ~AT_POST;
          this.staffPost.delete(id);
          const post = this.postOf.get(key);
          const route = why === 'relieved' && post ? this.routeOf(key, post) : null;
          const way = route ? this.cameBy(id) : null;
          const home = [...(post && route && way ? [...(route.floor !== post.place.floor ? [STEP.floor, route.floor] : []), ...this.stepsOut(route, way)] : []), STEP.leave, 0];
          this.offAfterHold.set(id, { serial: this.people.serial[id], key, home });
          if (door === 0 && this.people.act[id] === ACT.away) {
            this.people.replaceAfterAway(id, withinScript([STEP.away, 0, ...home]).slice(2));
          } else if (door >= 0) {
            this.people.setScript(id, withinScript([...rest.slice(0, door + 2), ...home]));
          }
          return;
        }
        this.handOver(id, key);
        this.people.flags[id] &= ~AT_POST;
        this.staffPost.delete(id);
        const post = this.postOf.get(key);
        // Not yet in by their door: they go on in by it, and no further (onNotify, atDoor).
        if (!post || !(this.people.flags[id] & AT_DOOR)) return;
        // Back along the way to the door, unless behind it on a break; relieved, on home the way they
        // came; otherwise behind the door.
        const behind = this.people.act[id] === ACT.away;
        const back = behind ? [] : this.wayBack(id, this.pointsOf(key, post)).flatMap((point) => [STEP.point, point]);
        this.out.delete(id);
        const route = why === 'relieved' ? this.routeOf(key, post) : null;
        const way = route ? this.cameBy(id) : null;
        const home = route && way ? [...(route.floor !== post.place.floor ? [STEP.floor, route.floor] : []), ...this.stepsOut(route, way)] : [];
        this.people.setScript(id, [...back, ...home, STEP.leave, 0]);
      },
      sendOnBreak: (hand, key, length) => {
        const id = hand.id;
        const points = this.pointsOf(key, this.postOf.get(key)!);
        this.handOver(id, key);
        this.people.flags[id] &= ~AT_POST;
        // Back along the way to the door, behind it for the break, and back along the way to the post.
        const there = (list: readonly number[]): number[] => list.flatMap((point) => [STEP.point, point]);
        this.people.setScript(id, [...there(points.back), STEP.away, length, ...there(points.to), STEP.notify, EVENT.atPost, STEP.wait, 1e8]);
      },
    };
  }

  /**
   * Someone leaving a post leaves what their hands were at there to whoever is at it in their
   * place: documents one officer began to look at as the other came to cover a break are looked at
   * to the end by the other. Leading someone away is nobody else's.
   */
  private handOver(id: number, key: string): void {
    const people = this.people;
    const [doing, until] = [people.doing[id], people.doingUntil[id]];
    if (doing === DOING.none) return;
    people.setDoing(id, DOING.none, 0);
    if (until <= this.now || doing === DOING.escort) return;
    const held = this.posts.get(key);
    for (const hand of held ? [held.holder, held.relief, held.cover] : []) {
      if (!hand || hand.id === id || !this.atPost(hand)) continue;
      people.setDoing(hand.id, doing, until);
      return;
    }
  }

  /**
   * The rest of a post's way back to its door for someone let go from it, from where they are on
   * it: on the way in, by the points they have passed; on the way back already, by those left; at
   * the post, or out from it on its work, by all of it. Until 9 December everyone went by all of
   * it from wherever they were: an officer let go half way to a post between two security lanes,
   * the lane shut again as soon as it was opened, walked straight to the last point before the
   * post, through the X-ray unit between.
   */
  private wayBack(id: number, points: PostPoints): number[] {
    const rest = this.people.restOf(id);
    for (let i = 0; i < rest.length; i += 2) {
      if (rest[i] !== STEP.point) continue;
      const left = points.back.indexOf(rest[i + 1]);
      if (left >= 0) return points.back.slice(left);
      const next = points.to.indexOf(rest[i + 1]);
      // Bound for the way's point `next`, the ones before it passed: back by those, the last passed first.
      if (next >= 0) return points.back.slice(Math.max(0, points.back.length - 1 - next));
      break;
    }
    return points.back;
  }

  /**
   * Nobody held is left standing: whoever waits by their bag for an officer who is no longer
   * coming (let go from the post, gone, or too long about it) has their bag closed and goes on,
   * and whoever is gone is forgotten.
   */
  private keepHeld(now: number): void {
    const people = this.people;
    for (const [person, h] of [...this.held]) {
      if (people.alive[person] !== 1 || people.serial[person] !== h.serial) {
        this.forgetHeld(person);
        continue;
      }
      if (h.state !== 'waiting') continue;
      // An officer let go from the post on the way to them still comes (`release`): until 10
      // December one waiting for an officer let go had their bag closed and went on.
      const coming = people.alive[h.police] === 1 && people.serial[h.police] === h.policeSerial && this.withHeld(h.police);
      if (coming && now - h.since < HELD_WAIT) continue;
      people.setScript(person, h.rest);
      this.forgetHeld(person);
    }
  }

  /** Whether someone is at a post to work it: its holder, or whoever covers the holder's break. */
  private worked(key: string): boolean {
    return worked(this.posts.get(key), key, (hand) => this.atPost(hand));
  }

  /** Covers out at a place now: at its posts, or on the way to them. */
  private coversOut(place: Place): number {
    let out = 0;
    for (const [key, held] of this.posts) if (held.cover !== null && this.postOf.get(key)!.place === place) out += 1;
    return out;
  }

  /** How many covers a place can have out at once: its share of its posts held, at least one; none at a place without breaks. */
  private coversFor(place: Place): number {
    const share = BREAKS.covers[place.kind] ?? 0;
    let held = 0;
    for (const key of this.posts.keys()) if (this.postOf.get(key)!.place === place) held += 1;
    return share > 0 ? Math.max(1, Math.round(share * held)) : 0;
  }

  /**
   * How the relief for a post's shift `shift` comes: by a way into the building drawn by the
   * weights staff come by, the one of its kind with the shortest walk to the post's door, and
   * setting off long enough before the shift to walk in and be at the post a few minutes early.
   * Drawn once a post and shift.
   */
  private commuteOf(key: string, post: PostOf, shift: number): Commute {
    let commute = this.commutes.get(key);
    if (commute?.shift === shift) return commute;
    const by = this.commuteRng.weighted(COME_BY, (e) => e[1])[0];
    const early = this.commuteRng.range(EARLY[0], EARLY[1]);
    const route = this.routeOf(key, post);
    const way = route ? this.wayFor(route, by) : null;
    const walk = route && way ? this.walkIn(way, route) + this.pointsOf(key, post).legs : 0;
    commute = { shift, way, lead: Math.min(LONGEST_COMMUTE, walk / STAFF_PACE + early) };
    this.commutes.set(key, commute);
    return commute;
  }

  /**
   * The way into the building of kind `by` with the shortest walk to a post's staff door; failing
   * that, the one of any kind staff come by. The walk, not the distance as the crow flies: a station
   * a stone's throw from a terminal may be a long walk round from it where the halls between do not
   * join, and nobody comes to work by it then.
   */
  private wayFor(route: StaffRoute, by: PlaceKind): Place | null {
    const target = route.link ? route.link.cell : route.cell;
    let [best, any]: (Place | null)[] = [null, null];
    let [bestD, anyD] = [Infinity, Infinity];
    for (const way of this.plan.ways) {
      if (!COME_BY.some(([kind]) => kind === way.kind) || this.plan.field(way)[target] === UNREACHABLE) continue;
      const d = this.walkIn(way, route);
      if (way.kind === by && d < bestD) [best, bestD] = [way, d];
      if (d < anyD) [any, anyD] = [way, d];
    }
    return best ?? any;
  }

  /** Metres from a way into the building to a post's staff door by its way in, as the walking fields count them. */
  private walkIn(way: Place, route: StaffRoute): number {
    const tenths = this.plan.grids[FLOOR.landside].cell / 10;
    const link = route.link;
    const toDoor = link ? this.plan.field(way)[link.cell] * tenths + link.length + link.fromStep[route.cell] * tenths : this.plan.field(way)[route.cell] * tenths;
    return toDoor;
  }

  /** The steps from a way into the building to a post's staff door: onto the door's grid where it is not landside's, to the door's cell, and to its middle where the door stands off it. */
  private stepsIn(route: StaffRoute): number[] {
    const toDoor = [STEP.walk, this.doorField(route.floor, route.cell), ...(route.beside >= 0 ? [STEP.point, route.beside] : [])];
    const link = route.link;
    return link ? [STEP.walk, link.inField, STEP.point, link.onto, STEP.floor, link.floor, ...toDoor] : toDoor;
  }

  /** The steps from a post's staff door to a way into the building, on the door's grid: back onto landside where it is another's, and to the way. */
  private stepsOut(route: StaffRoute, way: Place): number[] {
    const toWay = [STEP.walk, this.field(way)];
    const link = route.link;
    const fromDoor = route.beside >= 0 ? [STEP.point, route.beside] : [];
    return link ? [...fromDoor, STEP.walk, link.outField, STEP.point, link.back, STEP.floor, FLOOR.landside, ...toWay] : [...fromDoor, ...toWay];
  }

  /**
   * A post's way in from the ways into the building, made when first asked for: to its staff door
   * on the walking grid of its place's floor, from the cell it stands in or, where it stands in
   * none, a cell beside it with nothing between; stepping onto that grid from landside beside the
   * checkpoint of the place's concourse, or down to the arrivals level near the door. A
   * checkpoint's door, at the screened end of its lanes, may stand on airside's grid, and is walked
   * to on it. Null where no cell or step will do, and staff for the post come from behind its door.
   */
  private routeOf(key: string, post: PostOf): StaffRoute | null {
    let route = this.routes.get(key);
    if (route !== undefined) return route;
    route = null;
    const place = post.place;
    const door = this.pointsOf(key, post).door;
    const floor = this.doorFloor(place, door);
    const grid = this.plan.grids[floor];
    const cell = this.doorCell(floor, door);
    if (cell >= 0) {
      const link = floor === FLOOR.airside ? this.crossingAt(this.plan.checkpoint.get(place.area || this.nearestArea(place))) : floor === FLOOR.arrivals ? this.stairsTo(door, cell) : null;
      const beside = grid.cellAt(door[0], door[1]) === cell ? -1 : this.people.addPoint(grid.cx[cell], grid.cy[cell]);
      if (floor === FLOOR.landside || (link && link.fromStep[cell] !== UNREACHABLE)) route = { floor, cell, beside, link };
    }
    this.routes.set(key, route);
    return route;
  }

  /** The floor whose walking grid a staff door is reached on: its place's, or airside for a checkpoint's door that stands on airside's grid alone. */
  private doorFloor(place: Place, door: Point): number {
    const onAirside = place.kind === 'checkpoint' && this.plan.grids[place.floor].cellAt(door[0], door[1]) < 0 && this.plan.grids[FLOOR.airside].cellAt(door[0], door[1]) >= 0;
    return onAirside ? FLOOR.airside : place.floor;
  }

  /** The cell of a floor's walking grid a staff door is walked to: the one it stands in, or the nearest beside it with nothing between (`clearWay`); -1 for none. */
  private doorCell(floor: number, door: Point): number {
    return cellBeside(this.plan.grids[floor], door, DOOR_REACH, (x, y) => this.clearWay(floor, x, y, door[0], door[1]));
  }

  /**
   * An exit its area's gates reach only through something, a wall, a rope or the side of a piece of
   * furniture, moved to the nearest cell they reach through nothing from which the landside floor,
   * where those leaving step off the airside, has a cell in sight a step away. The plan puts an exit
   * before the checkpoint's lanes are laid: Exit D stood between the ends of two of Checkpoint D's
   * lanes, by one's bins, and Exit F among F's, and everyone leaving by them walked through a belt
   * to it, 55 people in ten minutes at D. Where an exit is its area's way down too, as at D, that
   * moves with it.
   */
  private clearExit(area: string, exit: Place, landside: Obstacles): void {
    const grid = this.plan.grids[exit.floor];
    const reached = new Uint8Array(grid.count);
    const stack = this.plan.places.filter((p) => p.kind === 'holdroom' && p.area === area && p.floor === exit.floor && p.cell >= 0).map((p) => p.cell);
    for (const c of stack) reached[c] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      for (let k = 0; k < 8; k += 1) {
        const n = grid.neighbours[c * 8 + k];
        if (n < 0 || reached[n] || grid.through[c * 8 + k] > 0) continue;
        reached[n] = 1;
        stack.push(n);
      }
    }
    if (exit.cell < 0 || reached[exit.cell]) return;
    const land = this.plan.grids[FLOOR.landside];
    const far = (c: number): number => Math.hypot(grid.cx[c] - exit.x, grid.cy[c] - exit.y);
    let best = -1;
    for (let c = 0; c < grid.count; c += 1) {
      if (!reached[c] || far(c) > EXIT_MOVE || (best >= 0 && far(c) >= far(best))) continue;
      const step = land.nearestCell(grid.cx[c], grid.cy[c], 1.5 * grid.cell);
      if (step >= 0 && !landside.crosses(grid.cx[c], grid.cy[c], land.cx[step], land.cy[step])) best = c;
    }
    if (best >= 0) [exit.x, exit.y, exit.cell] = [grid.cx[best], grid.cy[best], best];
  }

  /**
   * Where staff cross from landside to airside beside a checkpoint: a landside cell and an
   * airside cell at it or beside it, no wall between, the landside one joined to the checkpoint
   * and the airside one to its concourses' exits, nearest the checkpoint's own staff door, which
   * stands by the lanes where the screened come off them. Made when first asked for.
   */
  private crossingAt(checkpoint: Place | undefined): StaffLink | null {
    if (!checkpoint) return null;
    const key = `across:${checkpoint.id}`;
    let link = this.links.get(key);
    if (link !== undefined) return link;
    const [land, air] = [this.plan.grids[FLOOR.landside], this.plan.grids[FLOOR.airside]];
    const toCheckpoint = this.plan.field(checkpoint);
    const toExits = [...this.plan.checkpoint].flatMap(([area, c]) => {
      const exit = c === checkpoint ? this.plan.exit.get(area) : undefined;
      return exit ? [this.plan.field(exit)] : [];
    });
    const found = linkNear(land, air, {
      near: this.staffWayOf(checkpoint).ways[0][0],
      around: [checkpoint.x, checkpoint.y],
      reach: CHECKPOINT_REACH,
      beside: true,
      ok: (c, a) => toCheckpoint[c] !== UNREACHABLE && toExits.every((f) => f[a] !== UNREACHABLE) && this.clearWay(FLOOR.landside, land.cx[c], land.cy[c], air.cx[a], air.cy[a]),
    });
    link = found ? this.makeLink(FLOOR.airside, found) : null;
    this.links.set(key, link);
    return link;
  }

  /** Where staff go down from the departures level to a staff door on the arrivals level: the nearest point both have floor, joined to the curb above and the door below. */
  private stairsTo(door: Point, cell: number): StaffLink | null {
    const key = `down:${cell}`;
    let link = this.links.get(key);
    if (link !== undefined) return link;
    const [land, below] = [this.plan.grids[FLOOR.landside], this.plan.grids[FLOOR.arrivals]];
    const curb = this.nearestWay({ x: door[0], y: door[1] }, 'curb');
    const fromCurb = curb ? this.plan.field(curb) : null;
    const toDoor = below.field([cell]);
    const found = fromCurb && linkNear(land, below, { near: door, around: door, reach: STAIRS_REACH, beside: false, ok: (c, b) => fromCurb[c] !== UNREACHABLE && toDoor[b] !== UNREACHABLE });
    link = found ? this.makeLink(FLOOR.arrivals, found) : null;
    this.links.set(key, link);
    return link;
  }

  private makeLink(floor: number, found: Link): StaffLink {
    const [land, other] = [this.plan.grids[FLOOR.landside], this.plan.grids[floor]];
    const [fx, fy, tx, ty] = [land.cx[found.from], land.cy[found.from], other.cx[found.to], other.cy[found.to]];
    const fromStep = other.field([found.to]);
    return {
      floor,
      cell: found.from,
      onCell: found.to,
      length: Math.hypot(tx - fx, ty - fy),
      inField: this.people.addGoalField(FLOOR.landside, [found.from], fx, fy),
      onto: this.people.addPoint(tx, ty),
      outField: this.people.addField(floor, fromStep, tx, ty),
      back: this.people.addPoint(fx, fy),
      fromStep,
    };
  }

  /** The walk to a staff door's cell on a floor, made the first time it is needed. */
  private doorField(floor: number, cell: number): number {
    const key = `${floor}:${cell}`;
    let id = this.doorFields.get(key);
    if (id === undefined) {
      const grid = this.plan.grids[floor];
      id = this.people.addGoalField(floor, [cell], grid.cx[cell], grid.cy[cell]);
      this.doorFields.set(key, id);
    }
    return id;
  }

  /** Whether a step from (ax, ay) to (bx, by) on a floor's level crosses no wall drawn inside, keeping a body's half width off it. */
  private clearStep(floor: number, ax: number, ay: number, bx: number, by: number): boolean {
    const length = Math.hypot(bx - ax, by - ay);
    return length < 1e-6 || !this.innerWalls.across(floor, (ax + bx) / 2, (ay + by) / 2, Math.atan2(by - ay, bx - ax), length / 2, 0.2);
  }

  /**
   * Whether a step walked straight, off the walking grid, from (ax, ay) to (bx, by) on a floor's
   * level crosses nothing walkers keep clear of: no wall drawn inside, by a body's half width, and
   * no rope of a line, side of furniture or wall of a room. A walk on a grid goes round these; a step
   * between grids, or from a cell to a door off it, is checked against them here.
   */
  private clearWay(floor: number, ax: number, ay: number, bx: number, by: number): boolean {
    if (!this.clearStep(floor, ax, ay, bx, by) || this.people.obstacles?.[floor].crosses(ax, ay, bx, by)) return false;
    // Nor through any piece of furniture, those walked through on the grids too: a lane's scanner.
    if (!this.furnitureSides) {
      const sides = [new Obstacles(), new Obstacles(), new Obstacles()];
      for (const f of this.fittings.items) {
        const c = cornersOf(f);
        for (let i = 0; i < 4; i += 1) this.eachPiece(f.floor, [c[i][0], c[i][1], c[(i + 1) % 4][0], c[(i + 1) % 4][1]], (on, px, py, qx, qy) => sides[on].add(px, py, qx, qy));
      }
      this.furnitureSides = sides;
    }
    return !this.furnitureSides[floor].crosses(ax, ay, bx, by);
  }

  /** Every side of every piece of furniture, by the floors it is in the way on, for steps walked straight off the grids: made when first asked for. */
  private furnitureSides: Obstacles[] | null = null;

  /**
   * The lines' ropes and the backs of their first lanes, and the walls of the rooms but for their
   * doors and open sides, by the floors they are in the way on: what staff walking straight from a
   * door to a post go round besides the walls and the furniture. Made when first asked for.
   */
  private linesAndRooms(): Obstacles[] {
    if (this.lineAndRoomSides) return this.lineAndRoomSides;
    const sides = [new Obstacles(), new Obstacles(), new Obstacles()];
    const add = (floor: number, ax: number, ay: number, bx: number, by: number): void => sides[floor].add(ax, ay, bx, by);
    for (const rope of this.fittings.ropes) this.eachPiece(rope.floor, rope.pts, add);
    for (const [placeId, queue] of this.queues) {
      const back = queue.firstLaneBack();
      if (back.length) this.eachPiece(this.plan.places[placeId].floor, back, add);
    }
    for (const r of this.fittings.rooms) {
      for (const piece of roomWalls(r, this.layout.terminals.areas[r.room].poly.outer)) this.eachPiece(r.floor, piece.pts, add);
    }
    this.lineAndRoomSides = sides;
    return sides;
  }

  private lineAndRoomSides: Obstacles[] | null = null;

  /**
   * Each piece of a line of x, y pairs standing on floor `on` (or a wall of a level, or glass made
   * for `height`), on each floor it is in the way on (`TerminalPlan.piecesOn`), segment by segment.
   */
  private eachPiece(on: number | IndoorFloor, pts: readonly number[], each: (floor: number, ax: number, ay: number, bx: number, by: number) => void, height?: number): void {
    eachInTheWay(this.plan.piecesOn, on, pts, each, height);
  }

  /** Whether what stands on floor `a` at (x, y) is in the way on floor `b` there: the one floor, or check-in and the gates where they are one slab. */
  private inTheWay(a: number, b: number, x: number, y: number): boolean {
    return a === b || (this.plan.floorsAt(a, x, y) & (1 << b)) !== 0;
  }

  /**
   * Whether (x, y) is on a walkable cell of the storey `floor` is on there: of `floor` itself, or of
   * the other of check-in and the gates where the two are one slab. The storeys, which are asked of
   * the buildings' outlines, only where the other floor has a cell: this is asked of every spot a
   * crowd might stand on.
   */
  private onStoreyOf(floor: number, x: number, y: number): boolean {
    const grids = this.plan.grids;
    if (grids[floor].cellAt(x, y) >= 0) return true;
    const other = floor === FLOOR.landside ? FLOOR.airside : floor === FLOOR.airside ? FLOOR.landside : -1;
    return other >= 0 && grids[other].cellAt(x, y) >= 0 && this.inTheWay(floor, other, x, y);
  }

  /** Whether a member of staff is still about: alive, and not someone else given their id. */
  private present(hand: Hand): boolean {
    return this.people.alive[hand.id] === 1 && this.people.serial[hand.id] === hand.serial;
  }

  /** Whether a member of staff has come to their post. */
  private atPost(hand: Hand): boolean {
    return this.present(hand) && (this.people.flags[hand.id] & AT_POST) !== 0;
  }

  /** A post's way from its place's staff door and back, as points, made when first asked for. */
  private pointsOf(key: string, post: PostOf): PostPoints {
    let points = this.postPoints.get(key);
    if (points) return points;
    // From the post's door, the first point of its way, along the rest; and back, to the door.
    const [door, ...walk] = this.staffWayOf(post.place).ways[post.way ?? Math.max(0, post.server)];
    let legs = 0;
    walk.forEach(([x, y], i) => (legs += Math.hypot(x - (walk[i - 1] ?? door)[0], y - (walk[i - 1] ?? door)[1])));
    // At an office's counter, the agent faces the hall; at customs, each officer as their spot is turned.
    // At a security lane, each to their work: the belt, the scanner's way out, the stand; the police, the lanes.
    const atLane = post.place.kind !== 'checkpoint' ? undefined : post.job === JOB.police ? post.place.heading + Math.PI : lanePost(this.laneAt(post.place, post.server), post.job ?? JOB.belt).facing;
    // The last leg can run along either side of a row. At check-in and
    // recheck the agent turns back towards the passenger across the desk.
    const desk = post.place.kind === 'checkin' ? post.place.heading + Math.PI : undefined;
    const facing = this.serviceOfHall.get(post.place.id)?.service.agent[2] ?? this.customsOfficer(post)?.[2] ?? atLane ?? desk ?? this.counters.get(post.place.id)?.facing ?? NaN;
    // A break script holds the way out and back. Keep the walk across the public hall
    // as one step in either direction, counting all its turns in the time to the post.
    const end = walk.at(-1) ?? door;
    const exit = post.place.kind === 'secondary' ? this.customsOf.get(post.place.area)?.exit : undefined;
    const hall = exit ? walk.indexOf(exit.doorOut) : -1;
    const turns = hall >= 0 ? walk.splice(hall + 1, walk.length - hall - 2) : [];
    const back = [...walk.slice(0, -1).reverse(), door].map((at, i) => hall >= 0 && i === 0
      ? this.people.addWay(end, turns.toReversed(), at)
      : this.people.addPoint(...at, NaN, true));
    const to = walk.map((at, i) => hall >= 0 && i === walk.length - 1
      ? this.people.addWay(walk[hall], turns, at, facing)
      : this.people.addPoint(...at, i === walk.length - 1 ? facing : NaN, true));
    points = { door, post: end, facing, to, back, doorAt: back[back.length - 1], legs };
    this.postPoints.set(key, points);
    return points;
  }

  /** A place's staff door and the ways from it to its posts: a shop's to its counter. */
  staffWayOf(place: Place): StaffWay {
    let way = this.staffWays.get(place.id);
    if (way) return way;
    // A claim hall's staff are its baggage service office's, from the office's door.
    const office = this.serviceOfHall.get(place.id)?.service;
    if (office) {
      way = { ways: [[office.door, [office.agent[0], office.agent[1]]]], makeshift: false };
      this.staffWays.set(place.id, way);
      return way;
    }
    // Customs' officers come from the door in the far wall of its secondary room: to a bench
    // straight, to the X-ray and the desks by the aisle between the first two benches, and out to
    // the desks by the room's door.
    const customs = place.kind === 'secondary' ? this.customsOf.get(place.area) : undefined;
    if (customs) {
      const e = customs.exit;
      const two = (p: readonly number[]): Point => [p[0], p[1]];
      // Plan this once, in both directions along the same path. At A the road ramp
      // projects beyond the search area for a walk round a nearby obstacle.
      const round = new WaysRound(this.plan.grids[place.floor], this.people.obstacles![place.floor],
        { ...CONFIG.walking.round, reach: CONFIG.staff.hallReach }, (ax, ay, bx, by) => this.plan.claimAisles.clear(ax, ay, bx, by));
      way = {
        ways: [
          ...e.desks.map((d): Point[] => {
            const path = round.route(...e.doorOut, ...two(d.officer));
            if (!path) throw new Error(`No clear staff walk from customs in ${place.area} to the desk`);
            const way = [e.staffDoor, e.aisle, e.door, e.doorOut];
            for (let i = 0; i < path.length; i += 2) way.push([path[i], path[i + 1]]);
            return way;
          }),
          ...e.benches.map((b): Point[] => [e.staffDoor, two(b.officer)]),
          [e.staffDoor, e.aisle, two(e.xray.officer)],
        ],
        makeshift: false,
      };
      this.staffWays.set(place.id, way);
      return way;
    }
    const { floor, queue, near, posts } = this.staffFloor(place);
    if (!queue) {
      const fallback = posts[0];
      const mapped = place.room >= 0 ? this.layout.terminals.areas[place.room].poly : null;
      // A kiosk can open on a floor with ropes and seat banks as well as
      // shop walls. Use the same barriers a party actually walks around.
      const level = this.people.obstacles![place.floor];
      const shopFloor: Floor = { ...floor, clear: (ax, ay, bx, by) =>
        !level.crosses(ax, ay, bx, by) && floor.clear(ax, ay, bx, by) };
      const site = shopCounter(mapped, near.filter(i => i.floor === place.floor), fallback, shopFloor,
        (x, y) => level.clearance(x, y, BODY) >= BODY && this.plan.grids[place.floor].cellAt(x, y) >= 0);
      if (site) this.counters.set(place.id, site);
      const till = site?.clerk ?? fallback;
      const door = site?.door ?? staffDoor(till, floor, (x, y) => !mapped || !insidePolygon(mapped, ...till) || insidePolygon(mapped, x, y));
      way = { ways: [door ? [door, till] : [till]], makeshift: !door };
    } else {
      way = staffWay(place, queue.servers, floor);
      // A security lane's further posts, past the scanner and at the stand, and the police's.
      if (place.kind === 'checkpoint') {
        way = screeningWays(queue.servers.map((_, i) => this.laneAt(place, i)), way, floor);
        this.staffFloors.set(place.id, floor);
      }
    }
    this.staffWays.set(place.id, way);
    return way;
  }

  private staffFloor(place: Place) {
    // Check-in and the gates are one floor as staff walk it where they are one slab.
    const onStorey = (x: number, y: number): boolean => this.onStoreyOf(place.floor, x, y);
    // A door stands clear of the furniture about, by a body's width.
    const near = this.fittings.items.filter((i) => this.inTheWay(i.floor, place.floor, i.x, i.y) && Math.hypot(i.x - place.x, i.y - place.y) < 80);
    const clearOfFurniture = (x: number, y: number): boolean =>
      near.every((i) => {
        const [c, sn] = [Math.cos(i.heading), Math.sin(i.heading)];
        return Math.abs((x - i.x) * c + (y - i.y) * sn) > i.length / 2 + 0.3 || Math.abs(-(x - i.x) * sn + (y - i.y) * c) > i.width / 2 + 0.3;
      });
    // Nor in a wall drawn inside, by half a body's width: a walking grid's cell may run up to one, and
    // on 3 December Gate E10's agent stood on one's line.
    const offWalls = (x: number, y: number): boolean => !this.innerWalls.across(place.floor, x, y, 0, BODY, BODY);
    const open = (x: number, y: number): boolean => onStorey(x, y) && this.withinWalls(x, y) && offWalls(x, y) && clearOfFurniture(x, y);
    // A body fits: inside the building and off its inner walls by half a body's width, clear of the furniture.
    const stand = (x: number, y: number): boolean =>
      [[0, 0], [BODY, 0], [-BODY, 0], [0, BODY], [0, -BODY]].every(([dx, dy]) => this.withinWalls(x + dx, y + dy)) && offWalls(x, y) && clearOfFurniture(x, y);
    const queue = this.queues.get(place.id);
    // The staff walk straight from the door to their posts, round what walkers go round: the walls,
    // the lines' ropes, the rooms' walls and every piece of furniture, but for what the place's own
    // staff stand in, walked through along a row, as a desk's place behind its counter or a booth.
    const posts: Point[] = queue ? queue.servers.map((s) => postAt(place, s, { open, stand, clear: () => true, through: () => false }, queue.servers)) : [this.freeSpot(place)];
    const round = new Obstacles();
    for (const item of near) {
      if (posts.some(([x, y]) => under(item, x, y))) continue;
      const c = cornersOf(item);
      for (let i = 0; i < 4; i += 1) round.add(c[i][0], c[i][1], c[(i + 1) % 4][0], c[(i + 1) % 4][1]);
    }
    const lines = this.linesAndRooms()[place.floor];
    const floor: Floor = {
      open,
      stand,
      clear: (ax, ay, bx, by) => this.clearStep(place.floor, ax, ay, bx, by) && !lines.crosses(ax, ay, bx, by) && !round.crosses(ax, ay, bx, by),
      // A wall's line crossed, by a walk of no width.
      through: (ax, ay, bx, by) => {
        const length = Math.hypot(bx - ax, by - ay);
        return length > 1e-6 && this.innerWalls.across(place.floor, (ax + bx) / 2, (ay + by) / 2, Math.atan2(by - ay, bx - ax), length / 2, 0);
      },
    };
    return { floor, queue, near, posts };
  }

  private boardingAt(holdroom: Place): boolean {
    const queue = this.queues.get(holdroom.id);
    return Boolean(queue && queue.size > 0);
  }

  /** Only those on rounds are offered a call. Commuters and staff on breaks stay on the roster. */
  private readonly cleaners: number[] = [];
  private readonly cleanerRng: Rng;
  private beats?: CleanerBase[];
  private nextCrewDay?: number;
  private readonly reliefs: CleanerTour[] = [];
  private readonly shiftsOfCleaners = new Map<number, Cleaner>();

  /** Who works the posts now, by person id: each post's holder at it, or whoever covers the holder's break. */
  onPosts(): number[] {
    return [...this.posts].filter(([key]) => this.worked(key)).map(([, held]) => (held.onBreak === 'no' ? held.holder.id : held.cover!.id));
  }

  /**
   * Every post held, by key, with its holder, any relief on the way and any cover, as ids; whether
   * the holder is at it, and on a break or closing for one; when their next break is due, -1 for
   * none; and whether someone works it.
   */
  postHolders(): { key: string; holder: number; relief: number; cover: number; atPost: boolean; onBreak: 'no' | 'closing' | 'yes'; nextBreak: number; worked: boolean }[] {
    return [...this.posts].map(([key, held]) => ({
      key,
      holder: held.holder.id,
      relief: held.relief ? held.relief.id : -1,
      cover: held.cover ? held.cover.id : -1,
      atPost: this.atPost(held.holder),
      onBreak: held.onBreak,
      nextBreak: held.breaks[0]?.at ?? -1,
      worked: this.worked(key),
    }));
  }

  /** The place a post is at, by its key, and its server there: -1 for a shop's counter and a baggage service office's. Undefined for a post never wanted. */
  placeOfPost(key: string): { place: Place; server: number; way: number; job: number | undefined } | undefined {
    const post = this.postOf.get(key);
    return post && { place: post.place, server: post.server, way: post.way ?? Math.max(0, post.server), job: post.job };
  }

  /** A security lane as it stands: where its passenger is served at the belt, the way through it, and whether it has an arch. */
  laneAt(place: Place, server: number): Lane {
    const s = this.queues.get(place.id)!.servers[server];
    return { x: s.x, y: s.y, heading: place.heading, arch: server % 3 === 2 };
  }

  /** The keys of a security lane's three posts: at the belt's end, past the scanner, at the stand. */
  lanePosts(place: Place, server: number): [string, string, string] {
    return [`${place.id}:${server}`, `${place.id}:${server}:scan`, `${place.id}:${server}:id`];
  }

  /** Who works a post now, by person: its holder at it, or whoever covers the holder's break; -1 for nobody. */
  workerAt(key: string): number {
    const held = this.posts.get(key);
    if (!held || !this.worked(key)) return -1;
    return held.onBreak === 'no' ? held.holder.id : held.cover!.id;
  }

  /** Only the agent working this particular desk, including a break cover.
   * The outgoing agent finishes the last transaction before leaving. */
  checkinDesk(id: number, serial: number): Readonly<Server> | undefined {
    if (!this.people.alive[id] || this.people.serial[id] !== serial || !(this.people.flags[id] & AT_POST)) return;
    const key = this.staffPost.get(id);
    if (!key) return;
    const job = this.postOf.get(key);
    if (job?.place.kind !== 'checkin') return;
    const held = this.posts.get(key);
    if (this.workerAt(key) !== id && !(held?.onBreak === 'closing' && held.holder.id === id)) return;
    return this.queues.get(job.place.id)?.servers[job.server];
  }

  /** What rides the belt of each security lane now: for each tray, where it is, x and y, its floor and the way the belt runs, four numbers each. */
  beltTrays(now: number, out: number[] = []): number[] {
    out.length = 0;
    for (const t of this.trays) {
      if (now >= t.gone) continue;
      const place = this.plan.places[t.place];
      const lane = this.laneAt(place, t.server);
      // At the belt's pace to where things are taken off, by `arrive`; and on at that pace to its very end, for a bag to be opened.
      const pace = (BELT.collect - BELT.from) / Math.max(1, t.arrive - t.from);
      const along = Math.min(t.search ? BELT.search : BELT.collect, BELT.from + pace * Math.max(0, now - t.from));
      // A party's trays one behind another, the first furthest on.
      for (let k = 0; k < t.count; k += 1) {
        const a = along - k * 0.75;
        if (a < BELT.from - 0.4) continue;
        const [x, y] = laneSpot(lane, [a, BELT.across]);
        out.push(x, y, place.floor, lane.heading);
      }
    }
    return out;
  }

  /** Who is held at a checkpoint for the police now, by person, with the checkpoint and what has become of them. */
  heldNow(): { person: number; place: Place; state: HeldAside['state']; police: number }[] {
    return [...this.held].map(([person, h]) => ({ person, place: h.place, state: h.state, police: h.police >= 0 && this.withHeld(h.police) ? h.police : -1 }));
  }

  /** Whether a member of staff is out from their post for someone held: from when they are called for them until they are back at it. */
  withHeld(id: number): boolean {
    return this.people.alive[id] === 1 && this.out.get(id) === this.people.serial[id];
  }

  /** An officer let go from their post while out for someone held, who sees it through and then goes (`release`): the post and the steps on from behind the door; undefined for anyone else. */
  private offAfterHoldOf(id: number): { key: string; home: number[] } | undefined {
    const off = this.offAfterHold.get(id);
    if (!off) return undefined;
    if (this.people.alive[id] === 1 && this.people.serial[id] === off.serial) return off;
    this.offAfterHold.delete(id);
    return undefined;
  }

  /** The way into the building a member of staff at a post came to work by, and goes home by once relieved: null for anyone else, and for one whose post has no way in. */
  cameBy(id: number): Place | null {
    return this.people.alive[id] === 1 && this.homeWay[id] >= 0 ? this.plan.places[this.homeWay[id]] : null;
  }

  /** Where staff step from landside onto airside beside a checkpoint, from one cell's middle to the other's: null where there is no such step. Made, as for walking it, when first asked for. */
  staffCrossing(checkpoint: Place): { from: Point; to: Point } | null {
    const link = this.crossingAt(checkpoint);
    if (!link) return null;
    const [land, air] = [this.plan.grids[FLOOR.landside], this.plan.grids[FLOOR.airside]];
    return { from: [land.cx[link.cell], land.cy[link.cell]], to: [air.cx[link.onCell], air.cy[link.onCell]] };
  }

  /**
   * The step off the walking grid to the staff door of a place's post `index` (a shop's, 0), where
   * the door stands off the grid: from the middle of the cell its staff are walked to, to the door,
   * on that cell's floor. Null where the door stands in that cell, or no cell will do.
   */
  staffDoorStep(place: Place, index: number): { floor: number; from: Point; to: Point } | null {
    const door = this.staffWayOf(place).ways[index][0];
    const floor = this.doorFloor(place, door);
    const cell = this.doorCell(floor, door);
    const grid = this.plan.grids[floor];
    if (cell < 0 || grid.cellAt(door[0], door[1]) === cell) return null;
    return { floor, from: [grid.cx[cell], grid.cy[cell]], to: door };
  }

  /**
   * One entrance per public floor and each concourse before doubling up. Assign spare hands in
   * proportion to the number of rooms still to cover. The doors are service entrances shared with
   * the concessions.
   */
  private cleanerBases(): CleanerBase[] {
    const rng = this.cleanerRng.fork('beats');
    const zone = (place: Place) => (place.floor === FLOOR.airside ? place.area || this.nearestArea(place) : String(place.floor));
    const zones = new Map<string, { shops: Place[]; rooms: number; hands: number }>();
    for (const p of rng.shuffle(this.shops.filter((s) => s.kind !== 'lounge'))) {
      const k = zone(p);
      if (!zones.has(k)) zones.set(k, { shops: [], rooms: 0, hands: 0 });
      zones.get(k)!.shops.push(p);
    }
    for (const { place } of this.restrooms.values()) {
      const group = zones.get(zone(place));
      if (group) group.rooms += 1;
    }
    const bases: CleanerBase[] = [];
    const priority = (z: { rooms: number; hands: number }) => (z.hands ? Math.max(1, z.rooms) / z.hands : Infinity);
    while (zones.size && bases.length < Math.max(CLEANERS.day, CLEANERS.night)) {
      const [name, group] = [...zones].reduce((a, b) => (priority(a[1]) >= priority(b[1]) ? a : b));
      const place = group.shops.pop()!;
      if (!group.shops.length) zones.delete(name);
      const key = `shop:${place.id}`;
      const post = { place, server: -1, role: ROLE.shop };
      const route = this.routeOf(key, post);
      const points = this.pointsOf(key, post);
      if (!route || route.beside >= 0 || this.staffWayOf(place).makeshift || !this.wayFor(route, 'curb')) continue;
      const level = this.people.obstacles![route.floor];
      const grid = this.plan.grids[route.floor];
      const cell = route.cell;
      if (grid.extra[cell] || level.clearance(...points.door, 3 * BODY) < 3 * BODY ||
        level.within(...points.door, grid.cx[cell], grid.cy[cell], BODY)) continue;
      bases.push({ place, route, points });
      group.hands += 1;
    }
    return bases;
  }

  /**
   * Plan each worker's commute only once. At a late start, keep any tour still going from yesterday
   * and those who have already reported in.
   */
  private planCleaners(now: number): void {
    const bases = this.beats ??= this.cleanerBases();
    if (!bases.length) {
      this.nextCrewDay = Infinity;
      return;
    }
    this.nextCrewDay ??= (Math.floor(now / DAY) - 1) * DAY;
    while (this.nextCrewDay <= now + LONGEST_COMMUTE) {
      for (const t of crewTours(CLEANERS, SHIFTS_FROM, SHIFT_HOURS)) {
        const start = this.nextCrewDay + t.start;
        const end = this.nextCrewDay + t.end;
        if (end <= now) continue;
        for (let i = t.first; i < t.limit; i += 1) {
          const rng = this.cleanerRng.fork(`${start}:${i}`);
          const base = bases[i % bases.length];
          const way = this.wayFor(base.route, rng.weighted(COME_BY, (e) => e[1])[0])!;
          const lead = this.walkIn(way, base.route) / STAFF_PACE + rng.range(...EARLY);
          const setOff = start - Math.min(LONGEST_COMMUTE, lead);
          // Stagger the whole crew, including those on the same beat, allowing
          // for the walk back to the staff door before the break itself.
          const slot = (i - t.first + rng.next()) / (t.limit - t.first);
          const stagger = (2 * slot - 1) * BREAKS.stagger - WANDER.reach / STAFF_PACE;
          const breaks = breaksOf((end - start) / 3600, BREAKS).map((b) => ({ ...b, at: start + b.at + stagger }));
          this.reliefs.push({ start, end, setOff, base, way, breaks });
        }
      }
      this.nextCrewDay += DAY;
    }
    this.reliefs.sort((a, b) => a.setOff - b.setOff);
  }

  private manageCleaners(now: number, opening = false): void {
    if (this.nextCrewDay === undefined || this.nextCrewDay <= now + LONGEST_COMMUTE) this.planCleaners(now);
    const p = this.people;
    while (this.reliefs.length && this.reliefs[0].setOff <= now) {
      const planned = this.reliefs[0];
      const { base, way } = planned;
      if (planned.end <= now) {
        this.reliefs.shift();
        continue;
      }
      const [x, y] = opening ? base.points.door : [way.x, way.y];
      const id = p.add(ROLE.cleaner, opening ? base.route.floor : way.floor, x, y, STAFF_PACE, UNIFORM[ROLE.cleaner], this.cleanerRng.int(0x7fffffff), 1);
      if (id < 0) break;
      this.reliefs.shift();
      const duty: Cleaner = { ...planned, serial: p.serial[id], phase: 'coming' };
      this.shiftsOfCleaners.set(id, duty);
      p.flags[id] = KIND.staff;
      this.homeWay[id] = way.id;
      if (opening) {
        while (duty.breaks.length && duty.breaks[0].at + duty.breaks[0].length <= now) duty.breaks.shift();
        if (duty.breaks.length && duty.breaks[0].at < now) {
          const b = duty.breaks.shift()!;
          duty.phase = b.meal ? 'meal' : 'rest';
          p.setScript(id, [STEP.away, Math.ceil(b.at + b.length - now), STEP.notify, EVENT.roam]);
          continue;
        }
        this.roam(id);
      } else {
        p.setScript(id, [...this.stepsIn(base.route), STEP.point, base.points.doorAt, STEP.notify, EVENT.roam]);
      }
    }
    this.cleaners.length = 0;
    for (const [id, duty] of this.shiftsOfCleaners) {
      if (!p.alive[id] || p.serial[id] !== duty.serial) {
        this.shiftsOfCleaners.delete(id);
        this.janitorOf.delete(id);
        continue;
      }
      if (duty.phase === 'coming' && p.act[id] === ACT.away && now >= duty.start) this.roam(id);
      if (duty.phase !== 'ready' || this.offRounds(id, duty)) continue;
      const here = this.plan.grids[p.floor[id]].cellAt(p.x[id], p.y[id]);
      if (here >= 0 && here !== p.cell[id]) p.syncFloorCell(id);
      this.cleaners.push(id);
    }
  }

  /**
   * Called only between jobs. Even if a shift ends while cleaning, leave through the restroom
   * doorway before taking a break or setting off home.
   */
  private offRounds(id: number, duty: Cleaner): boolean {
    const { start, end, breaks, base: { route, points } } = duty;
    const now = this.now;
    if (now < start) {
      this.people.setScript(id, [STEP.away, Math.ceil(start - now), STEP.notify, EVENT.roam]);
      return true;
    }
    const home = now >= end;
    if (!home && (!breaks.length || now < breaks[0].at)) return false;
    const back = [STEP.walk, this.doorField(route.floor, route.cell), STEP.point, points.doorAt];
    if (home) {
      duty.phase = 'leaving';
      this.people.setScript(id, [...back, ...this.stepsOut(route, duty.way), STEP.leave, 0]);
    } else {
      const b = breaks.shift()!;
      duty.phase = b.meal ? 'meal' : 'rest';
      this.people.setScript(id, [...back, STEP.away, b.length, STEP.notify, EVENT.roam]);
    }
    return true;
  }

  // ---- restrooms -----------------------------------------------------------------------------

  /**
   * Metres on foot from a cell of a floor to a place on it, down the walking grid; Infinity where
   * it cannot be walked to. Never less than (x, y) is from it straight.
   */
  private onFoot(floor: number, cell: number, x: number, y: number, place: Place): number {
    const straight = Math.hypot(place.x - x, place.y - y);
    if (cell < 0) return straight;
    const steps = this.plan.field(place)[cell];
    return steps === UNREACHABLE ? Infinity : Math.max(straight, (steps * this.plan.grids[floor].cell) / STRAIGHT);
  }

  /**
   * The restroom with stalls nearest someone on their floor on foot, within a few hundred metres
   * of walking, that is open and has a place to wait free: not one being cleaned, nor one whose
   * line already fills its places to wait. Not `but`. Until 8 December the nearest as the crow
   * flies that could be walked to at all: from International A's pier that was one across the
   * apron, 1.7 km there round by the way the floor goes and as far back, and the way drawn for
   * whoever was sent said so.
   */
  private nearestRestroom(person: number, but?: RestroomState): RestroomState | null {
    const people = this.people;
    const floor = people.floor[person];
    const px = people.x[person], py = people.y[person];
    const cell = this.plan.grids[floor].cellAt(px, py);
    let best: RestroomState | null = null;
    let nearest: number = CONFIG.restrooms.reach;
    for (const r of this.restrooms.values()) {
      if (r.place.floor !== floor || r === but || !this.roomAt(r) || Math.hypot(r.place.x - px, r.place.y - py) >= nearest) continue;
      const d = this.onFoot(floor, cell, px, py, r.place);
      if (d < nearest) [best, nearest] = [r, d];
    }
    return best;
  }

  /** The restroom someone is at and within the walls of; null for anyone else. */
  private withinRestroom(person: number): RestroomState | null {
    const restroom = this.restrooms.get(this.activityPlace[person]);
    if (!restroom || restroom.place.room < 0) return null;
    return insidePolygon(this.layout.terminals.areas[restroom.place.room].poly, this.people.x[person], this.people.y[person]) ? restroom : null;
  }

  /**
   * Whoever is sent on from inside a restroom goes out by its doorway first, then on as told: the
   * walking grid knows a room's walls only as dear to cross, and its way out of a room shut but for
   * a doorway narrower than its cells is through them. As long as the script has room for the steps.
   */
  private outByTheDoorway(person: number, restroom: RestroomState | null): void {
    if (!restroom) return;
    const rest = this.people.restOf(person);
    if (rest.length / 2 + 2 <= STEPS) this.people.setScript(person, [STEP.point, restroom.entry, STEP.point, restroom.outside, ...rest]);
  }

  /** The way to a restroom's door: on the grid to a cell by it, to that cell's middle, and to the point just outside its way in. */
  private toRestroom(restroom: RestroomState): number[] {
    return [STEP.walk, restroom.field, STEP.point, restroom.near, STEP.point, restroom.outside];
  }

  /** Whether a restroom takes someone new: open, and a place to wait free if all its stalls are taken. */
  private roomAt(restroom: RestroomState): boolean {
    return restroom.facility.open && !restroom.cleaning && restroom.janitor < 0 && restroom.facility.line.length < restroom.waits.length;
  }

  /**
   * At the restroom's door: in to a free stall, or to wait for one by the way in. One found closed
   * for cleaning or with its places to wait full sends them on to the next, once, without going in;
   * or on their way.
   */
  private atRestroom(person: number): void {
    const restroom = this.restrooms.get(this.activityPlace[person]);
    const visit = this.book.visits.get(this.people.visit[person]);
    if (!restroom) {
      this.activityPlace[person] = -1;
      if (visit) this.afterSecurity(person, visit);
      return;
    }
    if (!this.roomAt(restroom) && !restroom.facility.servers.includes(person) && !restroom.facility.line.includes(person)) {
      const other = this.people.flags[person] & RESTROOM_ELSEWHERE ? null : this.nearestRestroom(person, restroom);
      this.activityPlace[person] = -1;
      if (other) {
        this.people.flags[person] |= RESTROOM_ELSEWHERE;
        this.activityPlace[person] = other.place.id;
        this.people.setScript(person, [...this.toRestroom(other), STEP.notify, EVENT.atRestroom]);
      } else if (visit) this.afterSecurity(person, visit);
      else this.missed(person);
      return;
    }
    const stall = restroom.facility.arrive(person);
    if (stall >= 0) {
      this.useStall(restroom, person, stall, true);
      return;
    }
    // The first place to wait nobody stands at.
    const taken = new Set(restroom.waitingAt.values());
    let place = 0;
    while (taken.has(place) && place < restroom.waits.length - 1) place += 1;
    restroom.waitingAt.set(person, place);
    this.people.setScript(person, [STEP.point, restroom.entry, STEP.point, restroom.waits[place], STEP.wait, CONFIG.restrooms.patience, STEP.notify, EVENT.restroomGiveUp]);
  }

  /** To the stall given, in through the way in if still at the door, a while there, and out to its door. */
  private useStall(restroom: RestroomState, person: number, stall: number, atDoor = false): void {
    restroom.waitingAt.delete(person);
    restroom.used[stall] = true;
    const use = Math.round(this.restroomRng.range(...CONFIG.restrooms.use));
    this.people.setScript(person, [...(atDoor ? [STEP.point, restroom.entry] : []), STEP.point, restroom.doors[stall], STEP.point, restroom.stalls[stall], STEP.wait, use, STEP.point, restroom.doors[stall], STEP.notify, EVENT.stallDone]);
  }

  /** Out of the stall: the next waiting has it, and this one washes at a basin. */
  private stallDone(person: number): void {
    const restroom = this.restrooms.get(this.activityPlace[person]);
    if (!restroom) return;
    const next = restroom.facility.release(person);
    if (next) this.useStall(restroom, next.person, next.server);
    restroom.uses += 1;
    // A basin nobody is at, or, all in use, any.
    const free = restroom.washing.flatMap((at, k) => (at < 0 ? [k] : []));
    const basin = free.length ? free[this.restroomRng.int(free.length)] : this.restroomRng.int(restroom.sinks.length);
    // Not over whoever is at it already: theirs it stays until they go.
    if (free.length) restroom.washing[basin] = person;
    this.people.setScript(person, [STEP.point, restroom.sinks[basin], STEP.wait, Math.round(this.restroomRng.range(...CONFIG.restrooms.wash)), STEP.notify, EVENT.washed]);
    if (restroom.uses >= CONFIG.restrooms.cleanAfter && restroom.janitor < 0) this.sendJanitor(restroom);
  }

  /** Done with a restroom, or taken away from it: off any stall and out of its line, which the next in line is given. */
  private leaveRestroom(person: number): void {
    const restroom = this.restrooms.get(this.activityPlace[person]);
    if (!restroom) return;
    this.activityPlace[person] = -1;
    restroom.waitingAt.delete(person);
    const basin = restroom.washing.indexOf(person);
    if (basin >= 0) restroom.washing[basin] = -1;
    const next = restroom.facility.forget(person);
    if (next) this.useStall(restroom, next.person, next.server);
  }

  /**
   * Dispatch by walking distance, including a long way around a pier. A call far outside a beat
   * can wait for a nearer relief already in the building if that worker can reach the room first.
   * Recheck every round.
   */
  private sendJanitor(restroom: RestroomState): void {
    const p = this.people;
    const { place } = restroom;
    const grid = this.plan.grids[place.floor];
    const distance = (id: number) => this.onFoot(place.floor, grid.cellAt(p.x[id], p.y[id]), p.x[id], p.y[id], place);
    const best = nearestFree(this.cleaners, (id) => {
      const hand = this.shiftsOfCleaners.get(id);
      return Boolean(p.alive[id]) && p.role[id] === ROLE.cleaner && p.floor[id] === place.floor && !this.janitorOf.has(id) &&
        hand?.phase === 'ready' && hand.serial === p.serial[id] && this.now < hand.end;
    }, distance);
    if (best < 0) return;
    const walk = distance(best);
    if (walk > WANDER.reach) {
      for (const [id, hand] of this.shiftsOfCleaners) {
        if (hand.phase !== 'coming' || p.act[id] !== ACT.away || p.floor[id] !== place.floor) continue;
        if (hand.start + distance(id) / STAFF_PACE < this.now + walk / STAFF_PACE) return;
      }
    }
    this.shiftsOfCleaners.get(best)!.phase = 'job';
    restroom.janitor = best;
    this.janitorOf.set(best, place.id);
    p.setScript(best, [...this.toRestroom(restroom), STEP.point, restroom.entry, STEP.notify, EVENT.janitorAt]);
  }

  /** The janitor at the restroom: it is closed to anyone new, and cleaned once nobody is in a stall. */
  private janitorAt(janitor: number): void {
    const restroom = this.restrooms.get(this.janitorOf.get(janitor) ?? -1);
    if (!restroom) {
      this.roam(janitor);
      return;
    }
    restroom.facility.close();
    if (restroom.facility.users > 0) {
      // Just inside the way in, where nobody waits for a stall, since nobody new comes in.
      this.people.setScript(janitor, [STEP.point, restroom.entry, STEP.wait, CONFIG.restrooms.recheck, STEP.notify, EVENT.janitorCheck]);
      return;
    }
    restroom.cleaning = true;
    // The stalls used since it was last cleaned, and every basin. A big restroom has forty stalls
    // and people take the first free one from the doorway: the far ones are seldom used, and a
    // janitor who did them all would keep it shut for half an hour.
    restroom.round = [...restroom.used.flatMap((used, k) => (used ? [k] : [])), ...restroom.sinks.map((_, k) => restroom.stalls.length + k)];
    restroom.next = 0;
    this.cleanOn(janitor);
  }

  /** The next round of cleaning: a few of the stalls that were used, then of the basins; then the restroom opens again. */
  private cleanOn(janitor: number): void {
    const restroom = this.restrooms.get(this.janitorOf.get(janitor) ?? -1);
    if (!restroom) {
      this.roam(janitor);
      return;
    }
    const steps: number[] = [];
    const stalls = restroom.stalls.length;
    if (restroom.next < restroom.round.length) {
      // Each stall from its door, reaching in; then each basin, every one of them (until 9 December the first six).
      const end = Math.min(restroom.round.length, restroom.next + STALLS_A_ROUND);
      for (let k = restroom.next; k < end; k += 1) {
        const which = restroom.round[k];
        steps.push(STEP.point, which < stalls ? restroom.doors[which] : restroom.sinks[which - stalls], STEP.wait, Math.round(this.restroomRng.range(...(which < stalls ? CONFIG.restrooms.cleanStall : CONFIG.restrooms.cleanSink))));
      }
      restroom.next = end;
      this.people.setScript(janitor, [...steps, STEP.notify, EVENT.janitorMore]);
      return;
    }
    this.cleaned(restroom);
    this.people.setScript(janitor, [STEP.point, restroom.entry, STEP.point, restroom.outside, STEP.notify, EVENT.roam]);
  }

  /** Clean: open again, those waiting given the free stalls first first, the janitor free. */
  private cleaned(restroom: RestroomState): void {
    this.janitorOf.delete(restroom.janitor);
    restroom.janitor = -1;
    restroom.cleaning = false;
    restroom.uses = 0;
    restroom.used.fill(false);
    restroom.round = [];
    for (const grant of restroom.facility.reopen()) this.useStall(restroom, grant.person, grant.server);
  }

  /**
   * Keep each restroom true to who is there: anyone using a stall or waiting who is gone or doing
   * something else is let go, and a janitor who is gone or elsewhere leaves it open again; one that
   * needs cleaning and has nobody coming gets someone.
   */
  private tendRestrooms(): void {
    const people = this.people;
    for (const restroom of this.restrooms.values()) {
      const id = restroom.place.id;
      for (const person of [...restroom.facility.servers.filter((p) => p >= 0), ...restroom.facility.line]) {
        if (people.alive[person] && this.activityPlace[person] === id) continue;
        restroom.waitingAt.delete(person);
        const next = restroom.facility.forget(person);
        if (next) this.useStall(restroom, next.person, next.server);
      }
      for (const person of restroom.waitingAt.keys()) if (!restroom.facility.line.includes(person)) restroom.waitingAt.delete(person);
      restroom.washing.forEach((at, k) => {
        if (at >= 0 && !(people.alive[at] && this.activityPlace[at] === id)) restroom.washing[k] = -1;
      });
      const janitor = restroom.janitor;
      if (janitor >= 0 && (!people.alive[janitor] || people.role[janitor] !== ROLE.cleaner || this.janitorOf.get(janitor) !== id)) this.cleaned(restroom);
      if (restroom.janitor < 0 && restroom.uses >= CONFIG.restrooms.cleanAfter) this.sendJanitor(restroom);
    }
  }

  private readonly rounds = new Map<number, Sweep[]>();

  /**
   * Nearby strips of public floor, on this side of the checkpoint. Keep sweeping the concourse
   * instead of crossing into one shop after another.
   */
  private sweepStops(base: CleanerBase): Sweep[] {
    const { floor } = base.route;
    const grid = this.plan.grids[floor];
    const level = this.people.obstacles![floor];
    let stops = this.rounds.get(floor);
    if (!stops) {
      stops = [];
      this.rounds.set(floor, stops);
      const stride = Math.max(1, Math.round(WANDER.pitch / grid.cell));
      for (let r = 0; r < grid.rows; r += stride) {
        for (let c = 0; c < grid.cols; c += stride) {
          const cell = grid.index[r * grid.cols + c];
          if (cell < 0 || grid.edge[cell] || grid.extra[cell]) continue;
          const x = grid.cx[cell];
          const y = grid.cy[cell];
          if (this.solids[floor].holds(x, y, BODY) || level.clearance(x, y, WANDER.clear) < WANDER.clear || this.inMappedRoom(floor, x, y)) continue;
          if (floor === FLOOR.arrivals && !this.plan.claimAisles.clear(x, y, x, y)) continue;
          stops.push({ x, y, cell });
        }
      }
    }
    const field = this.plan.field(base.place);
    return stops.filter((s) => (field[s.cell] * grid.cell) / STRAIGHT < WANDER.reach);
  }

  private roam(person: number): void {
    const duty = this.shiftsOfCleaners.get(person);
    if (!duty || duty.serial !== this.people.serial[person]) return;
    duty.sweep = undefined;
    if (this.offRounds(person, duty)) return;
    duty.phase = 'ready';
    const x = this.people.x[person];
    const y = this.people.y[person];
    const { base } = duty;
    const { floor } = base.route;
    const grid = this.plan.grids[floor];
    const level = this.people.obstacles![floor];
    const all = base.stops ??= this.sweepStops(base);
    const other = new Set([...this.shiftsOfCleaners.values()].filter((d) => d.phase === 'ready').map((d) => d.sweep));
    const free = all.filter((s) => !other.has(s) && Math.hypot(s.x - x, s.y - y) > grid.cell);
    if (!free.length) {
      this.people.setScript(person, [STEP.walk, this.field(base.place), STEP.point, this.freePoint(base.place), STEP.wait, WANDER.stay[0], STEP.notify, EVENT.roam]);
      return;
    }
    const d = (s: Sweep) => Math.hypot(s.x - x, s.y - y);
    // A direct step is only for a clear stretch of the same slab. After
    // a call inside an alcove, use the walking grid back to the public aisle.
    const near = free.filter((s) => d(s) <= WANDER.reach && grid.alongFloor(x, y, s.x, s.y) &&
      !level.within(x, y, s.x, s.y, BODY) && (floor !== FLOOR.arrivals || this.plan.claimAisles.clear(x, y, s.x, s.y)));
    const pool = near.length ? near : free.sort((a, b) => d(a) - d(b)).slice(0, 3);
    const { to, stay } = wanderTo(pool, WANDER.stay, this.cleanerRng);
    duty.sweep = to;
    const via = near.length ? [] : [STEP.walk, this.doorField(floor, to.cell)];
    to.point ??= this.people.addPoint(to.x, to.y);
    this.people.setScript(person, [...via, STEP.point, to.point, STEP.wait, stay, STEP.notify, EVENT.roam]);
  }

  // ---- what the panel and the tests read ---------------------------------------------------------

  concessionSummary(): ConcessionSummary & CheckoutSummary {
    return { ...this.concessions.summary(this.now, (id) => this.staffedShop(id)), ...this.checkouts.summary() };
  }

  /** In physical order, the first party stepping up or being served. */
  ordersAt(shop: number): readonly Readonly<Order>[] {
    return this.checkouts.line(shop);
  }

  /** A fitted device belongs to the paying party and the worker actually
   * handling that transaction, never their successors in the line or shift. */
  activeCheckout(person: number, serial: number): { site: ShopCounter; method: Order['method']; tender: number; due: number } | undefined {
    const p = this.people;
    if (!p.alive[person] || p.serial[person] !== serial) return;
    let order: Order | undefined;
    if (p.role[person] === ROLE.shop) {
      const key = this.staffPost.get(person);
      const post = key && this.postOf.get(key);
      if (!post) return;
      order = this.checkouts.line(post.place.id)[0];
      if (!order || this.cashier(order) !== person) return;
    } else order = this.checkouts.order(person, serial);
    if (order?.started == null) return;
    const site = this.counters.get(order.shop);
    if (!site?.register) return;
    const tender = order.started + order.handling;
    return { site, method: order.method, tender, due: tender + order.payment };
  }

  /** Occupy a position only once the party has reached it. Releasing the
   * till or moving the line up immediately frees the previous position. */
  counterParty(person: number, serial: number): readonly Point[] | undefined {
    const order = this.checkouts.order(person, serial);
    if (!order) return;
    const row = this.counters.get(order.shop)?.parties[this.checkouts.line(order.shop).indexOf(order)];
    if (row && Math.hypot(row[0][0] - this.people.x[person], row[0][1] - this.people.y[person]) < 0.025) return row;
  }

  /** Positions of the cashier, the customer and the waiting line at this outlet. */
  counterAt(place: Place): ShopCounter | undefined {
    return this.counters.get(place.id);
  }

  /** Everyone is somewhere: created = boarded + missed + still here, for departures and arrivals. */
  /**
   * Departing people still in the building an hour after their flight left, or whose flight the
   * book has forgotten: walkers that should have boarded or gone home by now.
   */
  lingering(): number {
    let n = 0;
    const people = this.people;
    for (let id = 0; id < people.high; id += 1) {
      if (!people.alive[id] || (people.flags[id] & KIND_MASK) !== KIND.departing) continue;
      const visit = this.book.visits.get(people.visit[id]);
      if (!visit || (visit.doorsClosed && this.now - visit.etd > 3600)) n += people.size[id];
    }
    return n;
  }

  /** People in the building by kind, and departing people still on the train to it. */
  audit(): { departingHere: number; departingRiding: number; arrivingHere: number; staffHere: number } {
    let departingHere = 0;
    let arrivingHere = 0;
    let staffHere = 0;
    const people = this.people;
    for (let id = 0; id < people.high; id += 1) {
      if (!people.alive[id]) continue;
      const kind = people.flags[id] & KIND_MASK;
      const missed = (people.flags[id] & MISSED) !== 0;
      if (kind === KIND.departing && !missed) departingHere += people.size[id];
      else if (kind === KIND.arriving) arrivingHere += people.size[id];
      else if (kind === KIND.staff) staffHere += 1;
    }
    return { departingHere, departingRiding: this.riding, arrivingHere, staffHere };
  }

  /** Bags on the belts of each claim hall now: delivered and not yet picked up. */
  bagsOnBelt(claim: Place): number {
    return (this.fittings.carouselsOf.get(claim.id) ?? []).reduce((sum, i) => sum + this.bagsOnCarousel(i), 0);
  }

  bagsOnCarousel(carousel: number): number {
    return this.reclaim.cases(carousel, this.now).length;
  }

  /** A customer's own cases, including a connecting party returning from customs. */
  checkinLoad(person:number):CheckinLoad | undefined {
    const ids = this.people.departureCases.get(person);
    if (!ids?.length) return;
    const place = this.placeOfQueue(this.people.queue[person]);
    if (place?.kind !== 'checkin') return;
    const desks = this.queues.get(place.id)?.servers;
    const i = desks?.findIndex(d => d.serving === person && d.arrived);
    if (!desks || i === undefined || i < 0) return;
    const d = desks[i];
    return loadAt(d.x,d.y,place.heading,place.id,i,ids,d.arrivedAt,d.until,this.people.size[person]);
  }

  /** Cases for which a receipt has been issued. Each tag reserves a
   * separate place on the rear belt, in the order they were weighed. */
  recentCheckinCases(): readonly DeskReceipt[] { return this.checkinCases; }

  recentDrops(): readonly number[] {
    return this.dropped;
  }

  /**
   * The way someone is going to walk from where they are, as the points they turn at
   * (`People.plannedPath`): all that their script has them walk, and on past its end by what they
   * are expected to be told there (`expectedNext`). It is the way they do walk unless something
   * nobody can expect comes between: a restroom or a shop on the way, a gate changed, a flight
   * cancelled, a counter other than the likeliest calling them. Asked at every frame drawn of
   * whoever is being shown, and the same until the simulation steps or is told something, so
   * worked out once for each.
   */
  plannedPath(person: number): readonly PathVertex[] {
    const shown = this.pathShown;
    const serial = this.people.serial[person];
    if (shown && shown.person === person && shown.serial === serial && shown.now === this.now) return shown.path;
    const path = this.people.plannedPath(person, (x, y, floor, point) => this.expectedNext(person, x, y, floor, point));
    // On along the jet bridge to the aircraft's door, for someone whose way ends where they step
    // onto it: at the gate's door, sent there from its reader, or still in its line and expected
    // to be. Until 8 December their way ended at the door, and the 40 m beyond it showed only once
    // they were on the bridge.
    const aboard = this.boardingBy(person);
    const end = path[path.length - 1];
    if (aboard && end && end.floor === FLOOR.airside && Math.hypot(end.x - aboard.boarding[0].x, end.y - aboard.boarding[0].y) < 0.5) {
      for (const at of this.people.boardingWalk(person, aboard.boarding)) {
        const last = path[path.length - 1];
        if (Math.hypot(at.x - last.x, at.y - last.y, at.height - last.h) > 0.25) path.push({ x: at.x, y: at.y, h: at.height, floor: -1, act: ACT.bridge, step: end.step + 1 });
      }
    }
    this.pathShown = { person, serial, now: this.now, path };
    return path;
  }

  /**
   * The way aboard of someone whose script ends at the gate's reader or at the door of its bridge,
   * and whose flight is boarding by a bridge that is there: the one they are, or will be, sent
   * along (`onServed`, `onNotify`'s `board` and `enterBridge`). None for anyone else. It changes
   * nothing.
   */
  private boardingBy(person: number): Passage | undefined {
    const people = this.people;
    if (people.bridge[person] || (people.flags[person] & KIND_MASK) !== KIND.departing) return undefined;
    const [kind, event] = people.finalStep(person);
    if (kind !== STEP.notify || (event !== EVENT.board && event !== EVENT.enterBridge)) return undefined;
    const visit = this.book.visits.get(people.visit[person]);
    if (!visit || !visit.boardingOpen || departureClosed(visit) || !this.bridges.contact(visit)) return undefined;
    if (event === EVENT.enterBridge && this.bridges.flightOf(person) !== visit) return undefined;
    return this.bridges.passageShown(visit, this.now);
  }

  /**
   * The steps someone whose script has run out at (x, y) on `floor` is expected to be given there,
   * for showing their way on: a departing passenger come through security, or done at a shop or a
   * restroom, goes on to their gate; one at a check-in kiosk, on by the desk for their bags if
   * they have any, security and the walk to the gate, as `kioskDone` sends them. None for anyone
   * else, or for what cannot be known before it happens: which seat they find at the gate.
   */
  private expectedNext(person: number, x: number, y: number, floor: number, point: (x: number, y: number) => number): number[] {
    const people = this.people;
    if ((people.flags[person] & KIND_MASK) !== KIND.departing) return [];
    const visit = this.book.visits.get(people.visit[person]);
    if (!visit || departureClosed(visit)) return [];
    const gate = this.holdroomOf(visit);
    if (!gate) return [];
    const [kind, event] = people.finalStep(person);
    // A waiting customer's current walk ends at their position in the line.
    // From there the next walk goes to the same register as the first party.
    const order = this.checkouts.order(person, people.serial[person]);
    if (kind === STEP.point && order) return [STEP.point, this.tillPoints.get(order.shop)![0], STEP.walk, this.gateField(gate)];
    if (kind !== STEP.notify) return [];
    switch (event) {
      case EVENT.board: {
        // From the gate's reader to the door of its bridge, as `onNotify` sends whoever has been
        // let through while the flight boards by it.
        const aboard = floor === FLOOR.airside ? this.boardingBy(person) : undefined;
        return aboard ? [...this.bridges.scannerWay(visit, aboard, x, y, point), STEP.notify, EVENT.enterBridge] : [];
      }
      case EVENT.airside:
      case EVENT.atShop:
      case EVENT.shop:
      case EVENT.atTill:
      case EVENT.paid:
      case EVENT.leaveShop:
      case EVENT.atRestroom:
      case EVENT.stallDone:
      case EVENT.washed:
      case EVENT.restroomGiveUp:
      case EVENT.outOfRestroom:
        return floor === gate.floor ? [STEP.walk, this.gateField(gate)] : [];
      case EVENT.atKiosk:
      case EVENT.kioskDone:
      case EVENT.kioskGiveUp: {
        if (floor !== FLOOR.landside) return [];
        const area = this.areaOf(visit);
        const checkpoint = this.divertedTo.get(area) ?? this.plan.checkpoint.get(area) ?? [...this.plan.checkpoint.values()][0];
        if (!checkpoint) return [];
        const next = this.kioskNextCheckin[person];
        const checkin = next >= 0 ? this.plan.places[next] : undefined;
        const steps: number[] = [];
        if (this.bags[person] > 0 && checkin) steps.push(...this.entryWay(checkin), STEP.queue, this.queueAt(checkin));
        steps.push(...this.entryWay(checkpoint), STEP.queue, this.queueAt(checkpoint), STEP.walk, this.airsideField(checkpoint), STEP.floor, FLOOR.airside, STEP.walk, this.gateField(gate));
        return steps;
      }
      default:
        return [];
    }
  }

  /** A number that changes if anything about the people does; for the determinism test. */
  checksum(): number {
    let h = 2166136261;
    const people = this.people;
    for (let id = 0; id < people.high; id += 1) {
      if (!people.alive[id]) continue;
      h ^= (id * 31 + Math.round(people.x[id] * 4) * 7 + Math.round(people.y[id] * 4)) | 0;
      h = Math.imul(h, 16777619);
    }
    h = this.garageWalks.mixChecksum(h);
    return (h ^ this.stats.departing.boarded ^ (this.stats.arriving.created << 8)) >>> 0;
  }

  /** Walkers on each floor. */
  get count(): number {
    return this.people.count;
  }

  /** The layout, for those drawing the terminals. */
  get map(): Layout {
    return this.layout;
  }

  // ---- entity inspection (read-only) ---------------------------------------------------------

  /** Live slot index of the walker with stable `serial`, or `-1` if they have no walking slot. */
  personBySerial(serial: number): number {
    const p = this.people;
    for (let id = 0; id < p.high; id += 1) {
      if (p.alive[id] && p.serial[id] === serial) return id;
    }
    return -1;
  }

  private buildingNameAt(x: number, y: number): string {
    const idx = this.plan.buildingAt(x, y);
    const name = idx >= 0 ? this.layout.terminals.buildings[idx]?.name : '';
    return name || 'SFO Terminal';
  }

  /**
   * The ride `person` is on between a garage's deck and its terminal, out of sight (`GarageWalks.rideOf`), or null.
   * Put down where they will step out as they go in (down), or as they come out (up): a lift the
   * model does not walk them through, so that checks of how far anyone moves in a step pass them by.
   */
  garageRideOf(person: number): { garageName: string; direction: 'entering' | 'leaving' } | null {
    const ride = this.garageWalks.rideOf(person);
    return ride && ride.serial === this.people.serial[person] ? ride : null;
  }

  private floorLabel(person: number): string {
    const p = this.people;
    if (p.bridge[person] !== 0) return 'Jet bridge';
    const ride = this.garageRideOf(person);
    if (ride) return `${ride.garageName} elevator`;
    const garage = this.garageWalks.walkerInfo(person);
    if (garage) return `${garage.garageName} roof deck`;
    if (p.curb[person] !== 0) {
      const b = this.buildingNameAt(p.x[person], p.y[person]);
      return p.curb[person] === CURB_FLOW.entering ? `${b} · Departures curb` : `${b} · Arrivals curb`;
    }
    const b = this.buildingNameAt(p.x[person], p.y[person]);
    const fl = p.floor[person] === FLOOR.arrivals ? 'Arrivals' : p.floor[person] === FLOOR.airside ? 'Airside concourse' : 'Departures';
    return `${b} · ${fl}`;
  }

  /** Use the airport's published numbers where mapped. Other halls number their own belts. */
  carouselLabel(carousel: number) {
    const c = this.fittings.carousels[carousel];
    const place = c && this.plan.places[c.place];
    const local = c ? this.fittings.carouselsOf.get(c.place)?.indexOf(carousel) ?? -1 : -1;
    const number = c?.publicNumber ?? (local >= 0 ? local + 1 : carousel + 1);
    const hallName = place?.name || 'Baggage Claim';
    return { hallName, number, beltLabel: `Carousel ${number}` };
  }

  private formatPlacePost(place: Place, server: number): string {
    const n = server >= 0 ? server + 1 : 0;
    if (place.kind === 'checkpoint') {
      const label = /^checkpoint\b/i.test(place.name) ? `Security ${place.name}` : `Security Checkpoint ${place.name}`;
      return `${label}${n ? ` · Lane ${n}` : ''}`;
    }
    if (place.kind === 'checkin') return `${place.name}${n ? ` · Desk ${n}` : ''}`;
    if (place.kind === 'customs') {
      const label = /^customs\b/i.test(place.name) ? place.name : `Customs ${place.name}`;
      return `${label}${n ? ` · Booth ${n}` : ''}`;
    }
    if (place.kind === 'secondary') {
      const s = this.customsOf.get(place.area);
      if (s?.exit.desks[server]) return `Customs desk ${customsDeskId(s, server)}`;
    }
    if (place.kind === 'holdroom') {
      const label = /^gate\b/i.test(place.name) ? place.name : `Gate ${place.name}`;
      return `${label}${n ? ` · Reader ${n}` : ''}`;
    }
    if (place.kind === 'claim') return `${place.name} Baggage Service Office`;
    return place.name || place.kind;
  }

  /** Grounded live summary of outbound & inbound baggage for flight `visitId`. */
  flightBaggageSummary(visitId: number, now = this.now): FlightBaggageSummary {
    const base = this.ramp.flightSummary(visitId, now);
    let claimOnBelt = 0;
    let claimWaiting = 0;
    let claimCollected = 0;
    for (const [id, rec] of this.caseOwners) {
      if (rec.visitId !== visitId || rec.direction !== 'arriving') continue;
      const cs = this.reclaim.inspectCase(id, now);
      if (!cs) continue;
      if (cs.onBelt) claimOnBelt += 1;
      else if (cs.settled && !cs.lost) claimCollected += 1;
      else if (!cs.lost) claimWaiting += 1;
    }
    return { ...base, claimOnBelt, claimWaiting, claimCollected };
  }

  onBoard(serial: number, member = 0, now = this.now) {
    return this.parked && cabinMember(this, this.book.visits.values(), this.parked, now, serial, member);
  }

  private lastPurchase(id: number, serial: number): string | undefined {
    const ledger = this.receipts.get(id);
    if (!ledger || ledger.serial !== serial || !ledger.items.length) return;
    return ledger.items
      .map((r) => `${this.plan.places[r.shop].name || 'Concession'} · $${(r.cents / 100).toFixed(2)} · ${r.method}`)
      .join('; ');
  }

  /** Read-only simulation-grounded description of any live person (passenger or staff) by serial. */
  inspectPerson(serial: number, now = this.now, index = 0): PersonInspection | null {
    const id = this.personBySerial(serial);
    if (id < 0) {
      const member = this.onBoard(serial, index, now);
      return member ? cabinPerson(member, this.partyBags(id, serial, now)) : null;
    }
    const p = this.people;
    const role = p.role[id];
    const size = Math.max(1, p.size[id]);
    const location = this.floorLabel(id);
    const x = p.x[id];
    const y = p.y[id];
    const h = p.h[id];

    // ---- Staff -----------------------------------------------------------------
    if (role !== ROLE.passenger) {
      let roleLabel = STAFF_ROLE_LABELS[role] ?? 'Airport Staff';
      let postLabel: string | null = null;
      let shiftLabel: string | null = null;
      let doing = 'On duty in terminal';
      let headingTo = location;
      const handlingBags: number[] = [];

      const runnerService = this.runnerOf.get(id);
      const cleaner = role === ROLE.cleaner && this.shiftsOfCleaners.get(id)?.serial === serial ? this.shiftsOfCleaners.get(id) : undefined;
      const janitorRoomId = this.janitorOf.get(id);
      const former = this.leavingPost.get(id);
      const leaving = former?.serial === serial ? former : undefined;
      const postKey = leaving?.key ?? this.staffPost.get(id);

      if (runnerService) {
        roleLabel = 'Baggage Service Runner';
        postLabel = `${runnerService.place.name} Baggage Service Office`;
        handlingBags.push(...runnerService.carrying);
        const belt = this.carouselOf[id];
        if (belt >= 0) {
          const { hallName, beltLabel } = this.carouselLabel(belt);
          const carrying = this.reclaim.passengerCases(serial, now);
          doing = carrying.length ? `Lifting unclaimed bag off ${beltLabel}` : `Walking to ${beltLabel} to sweep unclaimed bags`;
          headingTo = `${hallName} ${beltLabel}`;
        } else if (runnerService.carrying.length) {
          doing = `Carrying ${runnerService.carrying.length} unclaimed ${runnerService.carrying.length === 1 ? 'bag' : 'bags'} to Baggage Service Office`;
          headingTo = postLabel;
        } else {
          doing = 'Returning to Baggage Service Office';
          headingTo = postLabel;
        }
      } else if (janitorRoomId !== undefined) {
        const rr = this.restrooms.get(janitorRoomId);
        const name = rr?.place.floor === FLOOR.airside ? `Concourse ${this.nearestArea(rr.place)} restroom` : rr?.place.name || 'Restroom';
        postLabel = name;
        if (cleaner) shiftLabel = `${clockAt(cleaner.start)}–${clockAt(cleaner.end)} · ${now >= cleaner.end ? 'Finishing a call' : 'On duty'}`;
        doing = rr?.cleaning ? `Cleaning ${name}` : rr && !rr.facility.open ? `Waiting for ${name} to empty` : `Walking to clean ${name}`;
        headingTo = name;
      } else if (cleaner) {
        const { start, end, base, phase, way } = cleaner;
        const span = `${clockAt(start)}–${clockAt(end)}`;
        postLabel = base.place.floor === FLOOR.airside ? `Concourse ${this.nearestArea(base.place)}` : base.place.floor === FLOOR.landside ? 'Departures hall' : 'Arrivals hall';
        const behind = p.act[id] === ACT.away;
        if (phase === 'coming') {
          shiftLabel = `${span} · Reporting for duty`;
          doing = behind ? 'Waiting behind the staff door for shift start' : 'Walking to the staff door';
          headingTo = `${postLabel} staff door`;
        } else if (phase === 'leaving') {
          shiftLabel = `${span} · Going off shift`;
          doing = 'Walking to the exit after work';
          headingTo = `${way.name || way.kind} (exit)`;
        } else if (phase === 'rest' || phase === 'meal') {
          const kind = phase === 'meal' ? 'meal' : 'rest';
          shiftLabel = `${span} · ${behind ? 'On break' : 'Leaving for break'}`;
          doing = behind ? `On a ${kind} break` : `Walking to the staff room for a ${kind} break`;
          headingTo = `${postLabel} staff room`;
        } else {
          shiftLabel = span + (now >= end ? ' · Finishing a call' : ' · On duty');
          doing = phase === 'job' ? 'Leaving the cleaned restroom' : p.act[id] === ACT.wait ? 'Tending terminal floor' : 'Making housekeeping rounds';
          headingTo = postLabel;
        }
      } else if (postKey) {
        const post = this.postOf.get(postKey);
        const held = this.posts.get(postKey);
        if (post) {
          postLabel = this.formatPlacePost(post.place, post.server);
          if (post.place.kind === 'claim') roleLabel = 'Baggage Service Agent';
          if (post.place.kind === 'secondary') roleLabel = 'Customs Officer';
        }
        if (leaving) {
          const start = shiftStart(leaving.shift, SHIFTS_FROM, SHIFT_HOURS);
          const end = shiftStart(leaving.shift + 1, SHIFTS_FROM, SHIFT_HOURS);
          const home = leaving.why === 'relieved' ? this.cameBy(id) : null;
          const escort = this.withHeld(id) && [...this.held.values()].some((h) => h.police === id);
          const status = escort ? 'Finishing escort' : leaving.why === 'relieved' ? 'Going off shift'
            : leaving.why === 'covered' ? 'Finished break cover' : 'Post closed';
          shiftLabel = `${clockAt(start)}–${clockAt(end)} · ${status}`;
          doing = escort ? 'Completing an escort before leaving' : home ? 'Walking to the exit after work' : 'Returning to the staff door';
          headingTo = escort ? postLabel ?? location : home ? `${home.name || home.kind} (exit)` : 'Staff door';
        } else if (held) {
          const start = shiftStart(held.shift, SHIFTS_FROM, SHIFT_HOURS);
          const end = shiftStart(held.shift + 1, SHIFTS_FROM, SHIFT_HOURS);
          const window = `${clockAt(start)}–${clockAt(end)}`;
          const isHolder = held.holder.id === id && held.holder.serial === serial;
          const isRelief = held.relief?.id === id && held.relief?.serial === serial;
          const isCover = held.cover?.id === id && held.cover?.serial === serial;
          const atPost = (p.flags[id] & AT_POST) !== 0;
          if (isCover) {
            shiftLabel = `${window} · Covering break`;
            doing = atPost ? `Covering break at ${postLabel ?? 'post'}` : `Walking to cover break at ${postLabel ?? 'post'}`;
            headingTo = postLabel ?? location;
          } else if (isRelief) {
            const nextStart = shiftStart(held.shift + 1, SHIFTS_FROM, SHIFT_HOURS);
            const nextEnd = shiftStart(held.shift + 2, SHIFTS_FROM, SHIFT_HOURS);
            shiftLabel = `${clockAt(nextStart)}–${clockAt(nextEnd)} · Relief coming on shift`;
            doing = `Walking to relieve ${postLabel ?? 'post'}`;
            headingTo = postLabel ?? location;
          } else if (isHolder) {
            if (held.onBreak === 'yes') {
              shiftLabel = `${window} · On break`;
              doing = p.act[id] === ACT.away ? 'On scheduled break' : `Returning from break to ${postLabel ?? 'post'}`;
              headingTo = postLabel ?? location;
            } else if (held.onBreak === 'closing') {
              shiftLabel = `${window} · Closing for break`;
              doing = `Finishing customer before break at ${postLabel ?? 'post'}`;
              headingTo = 'Staff break room';
            } else if (atPost) {
              shiftLabel = `${window} · On duty`;
              if (post?.place.kind === 'checkpoint') {
                const busy = now < p.doingUntil[id] ? p.doing[id] : DOING.none;
                if (post.job === JOB.police) doing = `Standing by at ${postLabel}`;
                else if (post.job === JOB.documents) doing = busy === DOING.check ? `Checking a passenger's documents at ${postLabel}` : `Checking documents at ${postLabel}`;
                else if (post.job === JOB.scan) doing = busy === DOING.wand ? `Going over a passenger with a hand wand at ${postLabel}` : `Screening passengers through the scanner at ${postLabel}`;
                else doing = busy === DOING.search ? `Searching a bag at ${postLabel}` : `Screening bags at ${postLabel}`;
              }
              else if (post?.place.kind === 'checkin') doing = `Checking in passengers & bags at ${postLabel}`;
              else if (post?.place.kind === 'customs') doing = `Processing arriving passengers at ${postLabel}`;
              else if (post?.place.kind === 'secondary' && this.customsOf.get(post.place.area)?.exit.desks[post.server]) {
                doing = this.customsDeskStatus(post.place.area, post.server) === 'serving'
                  ? `Checking a declaration at ${postLabel}` : `Staffing ${postLabel}`;
              }
              else if (post?.place.kind === 'holdroom') doing = `Boarding flight at ${postLabel}`;
              else if (post?.place.kind === 'claim') doing = `Assisting passengers at ${postLabel}`;
              else doing = `Staffing ${postLabel ?? 'counter'}`;
              headingTo = postLabel ?? location;
            } else {
              shiftLabel = `${window} · Reporting to post`;
              doing = `Walking to ${postLabel ?? 'post'}`;
              headingTo = postLabel ?? location;
            }
          }
          if (post?.role === ROLE.shop && atPost) {
            const order = this.checkouts.line(post.place.id)[0];
            if (order?.started != null && this.cashier(order) === id) {
              doing = now < order.started + order.handling
                ? `Ringing up an order for ${order.size} at ${postLabel}` : `Taking payment at ${postLabel}`;
            }
          }
        }
      } else {
        if (role === ROLE.officer) {
          doing = p.act[id] === ACT.wait ? 'Standing watch in terminal' : 'Patrolling terminal concourse';
        } else if (role === ROLE.cleaner) {
          doing = p.act[id] === ACT.wait ? 'Tending terminal floor' : 'Roaming concourse on housekeeping rounds';
        } else if (role === ROLE.crew) {
          doing = 'Walking through terminal between flights';
        } else {
          doing = p.act[id] === ACT.wait ? 'Standing by in terminal' : 'Moving through terminal';
        }
        headingTo = location;
      }

      return {
        serial,
        personId: id,
        category: 'staff',
        roleLabel,
        partySize: 1,
        now: doing,
        headingTo,
        location,
        visitId: null,
        flightSummary: null,
        routeSummary: null,
        gate: null,
        post: postLabel,
        shift: shiftLabel,
        bags: [],
        carryOnCount: p.cabinLuggage[id],
        handlingBags,
        x,
        y,
        h,
      };
    }

    // ---- Passenger -------------------------------------------------------------
    const kind = this.kind(id);
    const flags = p.flags[id];
    const ticket = this.internationalConnections.get(serial);
    const connecting = (flags & CONNECTING) !== 0 || !!ticket;
    const missed = (flags & MISSED) !== 0;
    const leaving = (flags & LEAVING) !== 0;
    const visitId = p.visit[id] >= 0 ? p.visit[id] : null;
    const visit = visitId !== null ? this.book.visits.get(visitId) : undefined;
    const dir: 'departing' | 'arriving' = kind === KIND.arriving ? 'arriving' : 'departing';
    const brief = formatFlightBrief(visit, dir);
    const transfer = dir === 'arriving' && visit?.rotation.customs && !this.plan.holdroom.has(visit.stand)
      ? this.holdroomOfStand.get(visit.stand) : undefined;
    const roleLabel = connecting
      ? size > 1 ? `Connecting party (${size})` : 'Connecting passenger'
      : kind === KIND.arriving
        ? size > 1 ? `Arriving party (${size})` : 'Arriving passenger'
        : size > 1 ? `Departing party (${size})` : 'Departing passenger';

    let doing = 'Walking through terminal';
    let headingTo = brief ? `Gate ${brief.gate}` : location;

    const ride = this.garageRideOf(id);
    const garage = this.garageWalks.walkerInfo(id);
    const curbStage = p.curbStage(id);
    const curbBound = this.curbWalks.boundInfo(id);
    const activeQueue = p.queue[id] >= 0 ? this.placeOfQueue(p.queue[id]) : undefined;
    // A security lane they are in beyond its line: on the way out of it, or held at it.
    const heldAside = this.held.get(id)?.serial === serial ? this.held.get(id) : undefined;
    const lane = heldAside?.place ?? (p.leavingBy(id) ? this.placeOfQueue(p.leavingBy(id)!.queue) : undefined);
    const hands = now < p.doingUntil[id] ? p.doing[id] : DOING.none;
    const kioskId = this.kioskPlace[id];
    const clear = this.clearing.get(id);
    const collect = this.collecting.get(id);
    const report = this.reportAt.get(id);
    const carousel = this.carouselOf[id];
    const actPlace = this.activityPlace[id] >= 0 ? this.plan.places[this.activityPlace[id]] : undefined;
    const ledger = this.receipts.get(id);
    const receipts = ledger?.serial === serial ? ledger.items : undefined;
    const stationIdx = this.boardAt[id];
    // An inbound bag gets its carousel at the aircraft. The next queue tells us whether its
    // owner still has to walk to passport control, even if the bag has reached the belt first.
    let passport: Place | undefined;
    if (kind === KIND.arriving && (flags & INTERNATIONAL) && !activeQueue) {
      const steps = p.restOf(id);
      for (let k = 0; k < steps.length; k += 2) {
        if (steps[k] !== STEP.queue) continue;
        const next = this.placeOfQueue(steps[k + 1]);
        if (next?.kind === 'customs') passport = next;
        break;
      }
    }

    const exitDestination = (): string => {
      if (this.garageExitWay[id] >= 0) {
        const w = this.plan.places[this.garageExitWay[id]];
        return w?.name || 'Parking Garage';
      }
      if (this.curbExitDoor[id] >= 0) return `${this.buildingNameAt(x, y)} Arrivals curb`;
      if (stationIdx >= 0 && this.stationList[stationIdx]) return this.stationList[stationIdx].way.name || 'Transit station';
      const chosen = this.leaveBy[id];
      if (chosen >= 0 && LEAVE_BY[chosen]) {
        const k = LEAVE_BY[chosen][0];
        if (k === 'pickup') return 'Arrivals curb pick-up';
        if (k === 'garage') return 'Parking Garage';
        if (k === 'airtrain') return 'AirTrain station';
        if (k === 'bart') return 'BART station';
      }
      return 'Terminal exit';
    };

    if (ride) {
      // Out of sight in the elevator and skybridge between a garage's deck and the terminal.
      if (ride.direction === 'entering') {
        doing = `Riding the elevator from ${ride.garageName} into the terminal`;
        headingTo = brief ? `Terminal check-in → Gate ${brief.gate}` : 'Terminal departures';
      } else {
        doing = `Riding the elevator up to ${ride.garageName}`;
        headingTo = `Parked car in ${ride.garageName}`;
      }
    } else if (garage) {
      if (garage.direction === 'entering') {
        if (curbStage?.dwelling && curbStage.action === 'unloadBags') doing = `Unloading luggage from parked car at ${garage.garageName}`;
        else if (curbStage?.dwelling) doing = `Locking parked car at ${garage.garageName}`;
        else doing = `Walking across ${garage.garageName} to terminal elevator`;
        headingTo = brief ? `Terminal check-in → Gate ${brief.gate}` : 'Terminal departures';
      } else {
        if (curbStage?.dwelling && curbStage.action === 'loadBags') doing = `Loading luggage into parked car at ${garage.garageName}`;
        else if (curbStage?.dwelling) doing = `Boarding parked car at ${garage.garageName}`;
        else doing = `Walking to parked car in ${garage.garageName}`;
        headingTo = `Parked car in ${garage.garageName}`;
      }
    } else if (curbStage) {
      const bName = this.buildingNameAt(x, y);
      if (curbStage.flow === CURB_FLOW.entering) {
        if (curbStage.dwelling && curbStage.action === 'unloadBags') doing = `Unloading luggage from drop-off car at ${bName} curb`;
        else if (curbStage.dwelling && curbStage.action === 'farewellDone') doing = `Saying goodbye at ${bName} curb`;
        else if (curbStage.dwelling) doing = `Stepping out of drop-off car at ${bName} curb`;
        else if (curbStage.waitingCrosswalk) doing = `Waiting for traffic at ${bName} zebra crosswalk`;
        else doing = `Walking from ${curbBound ? 'drop-off car' : 'curb'} into ${bName}`;
        headingTo = this.bags[id] > 0 ? `${bName} check-in` : brief ? `Security → Gate ${brief.gate}` : `${bName} departures`;
      } else {
        if (curbStage.dwelling && curbStage.action === 'loadBags') doing = `Loading luggage into pick-up car at ${bName} curb`;
        else if (curbStage.dwelling) doing = `Boarding pick-up car at ${bName} curb`;
        else if (curbStage.waitingCrosswalk) doing = `Waiting for traffic at ${bName} zebra crosswalk`;
        else doing = `Walking to ${curbBound ? 'waiting pick-up car' : 'Arrivals curb'} at ${bName}`;
        headingTo = curbBound ? `Pick-up vehicle #${curbBound.vehicleId}` : `${bName} Arrivals curb`;
      }
    } else if (p.bridge[id] === BRIDGE_FLOW.boarding) {
      doing = `Boarding ${brief ? brief.flight : 'aircraft'} via jet bridge`;
      headingTo = brief ? `${brief.flight} (Gate ${brief.gate})` : 'Aircraft cabin';
    } else if (p.bridge[id] === BRIDGE_FLOW.arriving) {
      doing = `Deplaning ${brief ? brief.flight : 'aircraft'} via jet bridge`;
      headingTo = ticket ? 'Passport control' : connecting && brief ? `Connecting Gate ${brief.gate}` : (flags & INTERNATIONAL) ? 'Customs & Immigration' : 'Baggage Claim / Exit';
    } else if (heldAside && heldAside.state !== 'chosen') {
      const at = this.formatPlacePost(heldAside.place, -1);
      doing = heldAside.state === 'waiting' ? `Kept back at ${at}: a bag opened, the police called` : p.act[id] === ACT.away ? `Held by the police at ${at}` : `Led away by the police at ${at}`;
      headingTo = brief ? `Gate ${brief.gate}, once let go` : 'Airside concourse, once let go';
    } else if (lane?.kind === 'checkpoint') {
      const at = this.formatPlacePost(lane, -1);
      doing = hands === DOING.scan ? `Hands up in the body scanner at ${at}`
        : hands === DOING.arms ? `Gone over with a hand wand at ${at}`
          : hands === DOING.collect ? `Taking their things off the X-ray belt at ${at}`
            : hands === DOING.watch ? `Watching their bag searched at ${at}`
              : `Walking through the lane at ${at}`;
      headingTo = brief ? `Gate ${brief.gate}` : 'Airside concourse';
    } else if (activeQueue) {
      const served = p.act[id] === ACT.served;
      if (activeQueue.kind === 'checkin') {
        doing = served ? (ticket ? 'Re-checking bags for the connecting flight' : `Checking bags at ${activeQueue.name} desk`) : `Queuing at ${activeQueue.name}`;
        headingTo = brief ? `Security → Gate ${brief.gate}` : 'Security checkpoint';
      } else if (activeQueue.kind === 'checkpoint') {
        const at = this.formatPlacePost(activeQueue, -1);
        doing = hands === DOING.show ? `Showing documents at ${at}`
          : hands === DOING.load ? `Putting their things on the X-ray belt at ${at}`
            : served ? `Passing through ${at}` : `Queuing at ${at}`;
        headingTo = brief ? `Gate ${brief.gate}` : 'Airside concourse';
      } else if (activeQueue.kind === 'customs') {
        doing = served ? `Clearing passport control in Hall ${activeQueue.area}` : `Queuing for passport control in Hall ${activeQueue.area}`;
        headingTo = carousel >= 0 ? this.carouselLabel(carousel).hallName : 'Customs declarations';
      } else if (activeQueue.kind === 'holdroom') {
        const at = this.formatPlacePost(activeQueue, -1);
        doing = served ? `Scanning boarding pass at ${at}` : `Queuing to board at ${at}`;
        headingTo = brief ? `${brief.flight} (${brief.route})` : at;
      }
    } else if (passport) {
      doing = `Walking to passport control in Hall ${passport.area}`;
      headingTo = `Passport control ${passport.area}`;
    } else if (kioskId >= 0) {
      const place = this.plan.places[kioskId];
      const ks = this.kiosks.get(kioskId);
      const using = ks?.facility.servers.includes(id);
      doing = using ? `Using self-check-in kiosk at ${place?.name || 'Check-in'}` : `Walking to self-check-in kiosk at ${place?.name || 'Check-in'}`;
      headingTo = this.kioskNextCheckin[id] >= 0 ? `${place?.name || 'Check-in'} bag drop` : brief ? `Security → Gate ${brief.gate}` : 'Security checkpoint';
    } else if (clear) {
      const area = clear.customs.place.area || 'International';
      if (clear.look) {
        doing = clear.station >= 0 ? `Undergoing Customs secondary inspection (${area})` : `Awaiting Customs secondary inspection (${area})`;
      } else if (clear.station >= 0) {
        const desk = customsDeskId(clear.customs, clear.station);
        doing = p.act[id] === ACT.wait ? `Handing in a declaration at Customs desk ${desk}` : `Walking to Customs desk ${desk}`;
      } else {
        doing = `Joining the Customs declarations line (${area})`;
      }
      headingTo = ticket ? (this.reclaim.passengerCases(serial, now).length ? ticket.desk.name : 'Connecting flights → Security') : exitDestination();
    } else if (collect) {
      doing = collect.waiting ? `Waiting for offloaded bags at ${collect.office.place.name} Baggage Service Office` : `Heading to ${collect.office.place.name} Baggage Service Office for offloaded bags`;
      headingTo = `${collect.office.place.name} Baggage Service Office`;
    } else if (report) {
      doing = report.facility.servers[0] === id ? `Reporting missing bag at ${report.place.name} Baggage Service Office` : `Waiting at ${report.place.name} Baggage Service Office`;
      headingTo = `${report.place.name} Baggage Service Office`;
    } else if (carousel >= 0) {
      const { hallName, beltLabel } = this.carouselLabel(carousel);
      const cases = this.reclaim.passengerCases(serial, now);
      if (cases.some((c) => now >= c.reachAt && now < c.liftedAt)) doing = `Lifting suitcase off ${hallName} ${beltLabel}`;
      else if (this.reclaim.waitingForFeed(serial, now, carousel)) doing = `Waiting for bags to arrive on ${hallName} ${beltLabel}`;
      else doing = `Waiting at ${hallName} ${beltLabel} for luggage`;
      headingTo = `${hallName} ${beltLabel}`;
    } else if (actPlace && (actPlace.kind === 'shop' || actPlace.kind === 'food' || actPlace.kind === 'lounge')) {
      const name = actPlace.name || actPlace.kind;
      const order = this.checkouts.order(id, serial);
      if (order) {
        const position = this.checkouts.line(order.shop).indexOf(order);
        if (order.started === null) doing = position ? `In line at ${name} · ${position} ahead` : `Stepping up to the register at ${name}`;
        else if (now < order.started + order.handling) doing = order.kind === 'food' ? `Ordering at ${name}` : `Checking out at ${name}`;
        else doing = `Paying by ${order.method} at ${name}`;
      } else if (receipts?.some((r) => r.shop === actPlace.id) && actPlace.kind === 'food') {
        doing = p.pose[id] === POSE.sitting ? `Eating at ${name}` : `Taking an order to a table at ${name}`;
      } else if (actPlace.kind === 'shop' && p.act[id] === ACT.wait) doing = `Browsing at ${name}`;
      else doing = p.act[id] === ACT.wait || p.pose[id] === POSE.sitting ? `Visiting ${name}` : `Walking to ${name}`;
      headingTo = brief ? `${actPlace.name || 'Concession'} → Gate ${brief.gate}` : actPlace.name || 'Concourse';
    } else if (actPlace && actPlace.kind === 'restroom') {
      doing = p.act[id] === ACT.wait ? `Using ${actPlace.name || 'restroom'}` : `Walking to ${actPlace.name || 'restroom'}`;
      headingTo = actPlace.name || 'Restroom';
    } else if (stationIdx >= 0 && this.stationList[stationIdx]) {
      const st = this.stationList[stationIdx];
      doing = `Waiting for train at ${st.way.name || 'station'}`;
      headingTo = st.way.name || 'Transit station';
    } else if (missed) {
      doing = 'Missed flight — heading out of terminal';
      headingTo = exitDestination();
    } else if (leaving) {
      const dest = exitDestination();
      doing = `Heading out toward ${dest}`;
      headingTo = dest;
    } else if (kind === KIND.departing) {
      if (p.floor[id] === FLOOR.airside) {
        const known = visit && this.gatePlans.get(visit)?.parties.get(id);
        const party = known?.serial === serial ? known : undefined;
        const waiting = visit && p.waitingFor(id) === this.signalOf(visit);
        const room = p.pose[id] === POSE.sitting ? this.occupiedRoom(p.seat[id]) : undefined;
        if (visit && party && party.gate !== this.holdroomOf(visit)) {
          const action = p.pose[id] === POSE.sitting ? 'Seated at' : waiting ? 'Waiting near' : 'Walking to';
          doing = `${action} ${room?.name ?? party.gate.name} · flight moved to Gate ${visit.stand}`;
        } else if (party?.moved && p.pose[id] === POSE.sitting && !waiting) doing = `Getting up to go to ${party.gate.name}`;
        else if (room && brief && room.name !== `Gate ${brief.gate}`) doing = `Seated at ${room.name} · boarding at Gate ${brief.gate}`;
        else if (p.pose[id] === POSE.sitting) doing = brief ? `Seated at Gate ${brief.gate}, awaiting boarding` : 'Seated in gate holdroom';
        else if (waiting || p.act[id] === ACT.wait) doing = brief ? `Waiting near Gate ${brief.gate}` : 'Waiting at gate';
        else doing = (flags & HURRIED) ? `Hurrying to Gate ${brief?.gate ?? ''}` : brief ? `Walking to Gate ${brief.gate}` : 'Walking through concourse';
        headingTo = brief ? `Gate ${brief.gate} (${brief.route})` : 'Departure gate';
      } else if (ticket && p.floor[id] === FLOOR.arrivals) {
        doing = this.bags[id] > 0 ? 'Walking to baggage re-check' : p.act[id] === ACT.wait ? 'Waiting for the elevator to departures' : 'Walking to the elevator to departures';
        headingTo = this.bags[id] > 0 ? ticket.desk.name : brief ? `Security → Gate ${brief.gate}` : 'Security checkpoint';
      } else {
        doing = this.bags[id] > 0 ? 'Walking to airline check-in' : 'Walking to security checkpoint';
        headingTo = this.bags[id] > 0 ? 'Airline check-in' : brief ? `Security → Gate ${brief.gate}` : 'Security checkpoint';
      }
    } else if (kind === KIND.arriving) {
      doing = (flags & INTERNATIONAL) ? 'Walking toward Customs & Immigration' : 'Walking from gate to arrivals hall';
      headingTo = (flags & INTERNATIONAL) ? 'Customs & Immigration' : exitDestination();
    }
    if (ticket && kind === KIND.arriving) headingTo += ` → ${ticket.onward.rotation.depFlight} to ${ticket.onward.rotation.to}`;

    const pass = visit && this.outboundCabins.get(visit)?.passFor(serial);
    const assigned = pass?.routes[index]?.seat;
    return {
      serial,
      personId: id,
      boardingGroup: pass?.group ?? this.partyBoardingGroup.get(serial),
      seats: pass?.routes.map(route => route.seat.label),
      cabinClass: assigned && CABIN_CLASS_LABEL[assigned.cabinClass],
      category: 'passenger',
      roleLabel,
      partySize: size,
      now: doing,
      headingTo,
      location,
      visitId,
      flightSummary: brief?.flight ?? null,
      routeSummary: brief?.route ?? null,
      gate: brief?.gate ?? null,
      arrivalVia: transfer && this.galleryDoors.has(transfer.id) ? transfer.name : undefined,
      purchase: this.lastPurchase(id, serial),
      post: null,
      shift: null,
      bags: this.partyBags(id, serial, now),
      carryOnCount: p.cabinLuggage[id],
      handlingBags: [],
      x,
      y,
      h,
    };
  }

  /** Include the party's checked cases even after they have boarded. */
  private partyBags(id: number, serial: number, now: number): InspectedBagLink[] {
    const bagIds = new Set(id < 0 ? undefined : this.people.departureCases.get(id));
    for (const cid of this.ownedBySerial.get(serial) ?? []) bagIds.add(cid);
    for (const c of this.reclaim.partyCases(serial, now)) bagIds.add(c.id);
    const bags: InspectedBagLink[] = [];
    for (const cid of bagIds) {
      const { kind, tagLabel } = bagKindOf(cid, this.caseOwners.get(cid)?.direction);
      bags.push({ id: cid, kind, tagLabel, stageSummary: this.shortBagStage(cid, id, now) });
    }
    return bags;
  }

  private shortBagStage(id: number, ownerPerson: number, now: number): string {
    if (ownerPerson >= 0 && this.people.departureCases.get(ownerPerson)?.includes(id)) {
      const job = this.checkinLoad(ownerPerson);
      if (job && sinceSetDown(job,job.ids.indexOf(id),now)>=0) return 'On the scale at check-in';
      return this.pendingCurbLuggage.has(ownerPerson) ? 'In vehicle trunk' : 'Carried by owner';
    }
    const drop = this.checkinCases.find((c) => c.id === id && onTakeaway(c,now));
    if (drop) return 'On check-in belt';
    const claim = this.reclaim.inspectCase(id, now);
    for (const s of this.services) {
      // A runner sent for a case has it once it is off the belt: until then it goes round.
      if (s.carrying.includes(id) && (!claim || claim.carried)) return 'Swept by runner';
      if (s.held.includes(id) || s.behind.includes(id)) return 'At Baggage Office';
    }
    if (claim) {
      const { hallName, beltLabel } = this.carouselLabel(claim.carousel);
      return describeClaimStage(claim, hallName, beltLabel, now).short;
    }
    const logi = this.baggageLogistics.describeBag(id);
    if (logi && logi.stage !== 'checkinDesk') return logi.short;
    const ramp = this.ramp.inspectCase(id, now);
    if (ramp) {
      const v = this.book.visits.get(ramp.visitId);
      const fv = ramp.fromVisitId !== undefined ? this.book.visits.get(ramp.fromVisitId) : undefined;
      return describeRampStage(ramp, v?.stand ?? null, fv?.stand ?? null).short;
    }
    return 'Tracked';
  }

  /** Read-only simulation-grounded description of any bag (`caseId > 0` checked/odd-size/transfer or negative carry-on key). */
  inspectBag(id: number, now = this.now): BagInspection | null {
    // Carry-on bag keyed by -(serial * 8 + member + 1)
    if (id < 0) {
      const decoded = decodeCarryOnKey(id);
      if (!decoded) return null;
      const rider = this.onBoard(decoded.serial, decoded.member, now);
      if (rider) return cabinBag(rider, id);
      const person = this.inspectPerson(decoded.serial, now);
      if (!person || person.personId < 0) return null;
      return {
        id,
        tagLabel: 'Carry-on bag',
        kind: 'carry-on',
        kindLabel: 'Personal carry-on bag',
        ownerSerial: person.serial,
        ownerLabel: `${person.roleLabel} #${person.serial}`,
        visitId: person.visitId,
        flightSummary: person.flightSummary,
        routeSummary: person.routeSummary,
        gate: person.gate,
        now: `Carried with owner (${person.now.toLowerCase()})`,
        headingTo: person.headingTo,
        location: person.location,
        handler: 'Owner',
        handlerSerial: person.serial,
        x: person.x,
        y: person.y,
        h: person.h,
      };
    }

    const ownerRec = this.caseOwners.get(id);
    const claim = this.reclaim.inspectCase(id, now);
    const ramp = this.ramp.inspectCase(id, now);
    const drop = this.checkinCases.find((c) => c.id === id);

    // Find active baggage service office holding or sweeping this bag.
    let serviceHit: { service: ServiceState; mode: 'carrying' | 'pen' | 'behind'; spot: number } | null = null;
    for (const s of this.services) {
      // A case a runner has been sent for is the runner's once off the belt: until then it goes
      // round, and is told of as the belt's (until 8 December as carried from the moment the
      // runner set out, and found where the runner was, still on their way to it).
      if (s.carrying.includes(id)) {
        if (!claim || claim.carried) serviceHit = { service: s, mode: 'carrying', spot: -1 };
        break;
      }
      const spot = s.held.indexOf(id);
      if (spot >= 0) { serviceHit = { service: s, mode: 'pen', spot }; break; }
      if (s.behind.includes(id)) { serviceHit = { service: s, mode: 'behind', spot: -1 }; break; }
    }

    const ownerSerial = (ownerRec && ownerRec.serial > 0 ? ownerRec.serial : claim && claim.party > 0 && !claim.swept ? claim.party : null);
    const ownerIdx = ownerSerial !== null ? this.personBySerial(ownerSerial) : -1;
    const visitId = ramp?.visitId ?? ownerRec?.visitId ?? (ownerIdx >= 0 && this.people.visit[ownerIdx] >= 0 ? this.people.visit[ownerIdx] : null);
    const visit = visitId !== null ? this.book.visits.get(visitId) : undefined;
    const dir: 'departing' | 'arriving' = ownerRec?.direction === 'arriving' || Boolean(claim) ? 'arriving' : 'departing';
    const brief = formatFlightBrief(visit, dir);
    const { kind, kindLabel, tagLabel } = bagKindOf(id, ownerRec?.direction);

    let ownerLabel = 'Unclaimed (owner not aboard)';
    if (ownerSerial !== null) {
      if (ownerIdx >= 0) {
        const size = Math.max(1, this.people.size[ownerIdx]);
        ownerLabel = size > 1 ? `Party #${ownerSerial} (${size} travellers)` : `Traveller #${ownerSerial}`;
      } else {
        ownerLabel = `Traveller #${ownerSerial}${dir === 'departing' ? ' (boarded / departed)' : ' (left terminal)'}`;
      }
    } else if (ownerRec?.direction === 'transfer') {
      ownerLabel = 'Connecting transfer passenger';
    }

    let doing = 'In airport baggage system';
    let headingTo = brief ? (dir === 'departing' ? `Gate ${brief.gate} → ${brief.route}` : 'Baggage Claim') : 'SFO Baggage Handling';
    let location = 'SFO Terminal';
    let handler: string | null = null;
    let handlerSerial: number | null = null;
    let handlerWorkerId: string | null = null;
    const hint = this.bagWorldHint(id, now);
    const logi = this.baggageLogistics.describeBag(id);

    // 1. Currently in owner's departureCases (pre-check-in, garage deck, or handed back from baggage office).
    if (ownerIdx >= 0 && this.people.departureCases.get(ownerIdx)?.includes(id)) {
      const pInfo = this.inspectPerson(ownerSerial!, now);
      const load = this.checkinLoad(ownerIdx);
      doing = load && sinceSetDown(load,load.ids.indexOf(id),now)>=0
        ? 'On the check-in belt awaiting acceptance'
        : this.pendingCurbLuggage.has(ownerIdx)
        ? 'Inside vehicle trunk awaiting unloading'
        : pInfo ? `Carried by owner (${pInfo.now.toLowerCase()})` : 'Carried by owner';
      headingTo = pInfo?.headingTo ?? headingTo;
      location = pInfo?.location ?? this.floorLabel(ownerIdx);
      handler = 'Owner';
      handlerSerial = ownerSerial;
    } else if (drop && onTakeaway(drop,now)) {
      const place = this.plan.places[drop.place];
      const hallName = place?.name || 'Check-in';
      doing = `Riding check-in takeaway conveyor at ${hallName} Desk ${drop.server + 1}`;
      headingTo = brief ? `Baggage Handling System → Gate ${brief.gate}` : 'Baggage Handling System';
      location = `${this.buildingNameAt(place.x, place.y)} · ${hallName}`;
      handler = 'Check-in Belt & BHS';
    } else if (serviceHit) {
      const officeName = `${serviceHit.service.place.name} Baggage Service Office`;
      location = `${this.buildingNameAt(serviceHit.service.place.x, serviceHit.service.place.y)} · ${officeName}`;
      if (serviceHit.mode === 'carrying') {
        const runner = serviceHit.service.runner;
        doing = `Being carried by baggage service runner to ${officeName}`;
        headingTo = officeName;
        handler = 'Baggage Service Runner';
        handlerSerial = runner >= 0 && this.people.alive[runner] ? this.people.serial[runner] : null;
      } else {
        doing = `Held in secure storage at ${officeName}`;
        headingTo = ownerSerial !== null ? `Awaiting owner (${ownerLabel})` : 'Awaiting claim / forwarding';
        handler = 'Baggage Service Office';
      }
    } else if (claim && (claim.onBelt || claim.lifting || claim.carried || claim.lost)) {
      const { hallName, beltLabel } = this.carouselLabel(claim.carousel);
      const beltObj = this.fittings.carousels[claim.carousel];
      const stage = describeClaimStage(claim, hallName, beltLabel, now);
      doing = stage.now;
      handler = stage.handler;
      if (claim.swept && claim.party > 0) {
        handlerSerial = claim.party;
      } else if ((claim.carried || claim.lifting) && ownerSerial !== null) {
        handlerSerial = ownerSerial;
      }
      if (claim.carried && ownerIdx >= 0) {
        const clear = this.clearing.get(ownerIdx);
        if (clear?.look && clear.station >= 0) {
          const area = clear.customs.place.area || 'International';
          doing = `Undergoing Customs secondary baggage inspection (${area})`;
          handler = `Customs Officer (${area})`;
        }
        const pInfo = this.inspectPerson(ownerSerial!, now);
        location = pInfo?.location ?? this.floorLabel(ownerIdx);
        headingTo = pInfo?.headingTo ?? 'Terminal exit';
      } else {
        location = beltObj ? `${this.buildingNameAt(beltObj.x, beltObj.y)} · ${hallName} ${beltLabel}` : `${hallName} ${beltLabel}`;
        headingTo = claim.swept ? `${hallName} Baggage Service Office` : `${hallName} ${beltLabel} → ${ownerLabel}`;
      }
    } else if (logi) {
      doing = logi.now;
      headingTo = logi.headingTo;
      location = logi.location;
      handler = logi.handler;
      handlerWorkerId = logi.workerId;
    } else if (ramp) {
      const fromVisit = ramp.fromVisitId !== undefined ? this.book.visits.get(ramp.fromVisitId) : undefined;
      const stage = describeRampStage(ramp, brief?.gate ?? null, fromVisit?.stand ?? null);
      doing = stage.now;
      handler = stage.handler;
      if (ramp.stage === 'unloading') {
        location = brief ? `Aircraft cargo hold · Gate ${brief.gate}` : 'Aircraft stand';
        if (ownerRec?.carousel !== undefined) {
          const { hallName, beltLabel } = this.carouselLabel(ownerRec.carousel);
          headingTo = `${hallName} ${beltLabel}`;
        } else {
          headingTo = 'Baggage Claim';
        }
      } else if (ramp.stage === 'stowed' || ramp.stage === 'loading' || ramp.stage === 'offloading') {
        location = brief ? `Gate ${brief.gate} · Aircraft hold` : 'Aircraft stand';
        headingTo = brief ? brief.route : 'Destination flight';
      } else if (ramp.stage === 'cartTransit' || ramp.stage === 'tailToTail') {
        location = 'Airside apron service road';
        headingTo = brief ? `Gate ${brief.gate} (${brief.flight})` : 'Aircraft stand';
      } else {
        const ckPlace = ownerRec?.checkinPlace !== undefined ? this.plan.places[ownerRec.checkinPlace] : undefined;
        location = ckPlace ? `${this.buildingNameAt(ckPlace.x, ckPlace.y)} · Baggage Handling Room` : 'SFO Baggage Handling Room';
        headingTo = brief ? `Flight make-up → Gate ${brief.gate}` : 'Flight make-up';
      }
    } else if (!ownerRec) {
      return null;
    }

    return {
      id,
      tagLabel,
      kind,
      kindLabel,
      ownerSerial,
      ownerLabel,
      visitId,
      flightSummary: brief?.flight ?? null,
      routeSummary: brief?.route ?? null,
      gate: brief?.gate ?? null,
      now: doing,
      headingTo,
      location,
      handler,
      handlerSerial,
      handlerWorkerId,
      x: hint?.x ?? null,
      y: hint?.y ?? null,
      h: hint?.h ?? null,
    };
  }

  /** Read-only simulation-grounded description of any BHS, apron tug or claim-intake worker. */
  inspectBaggageWorker(workerId: string, now = this.now): BaggageWorkerInspection | null {
    return this.baggageLogistics.inspectWorker(workerId, now);
  }

  /** Read-only claim-carousel belt membership for a checked case. */
  claimCaseStatus(id: number, now = this.now): { carousel: number; onBelt: boolean } | null {
    const claim = this.reclaim.inspectCase(id, now);
    return claim ? { carousel: claim.carousel, onBelt: claim.onBelt } : null;
  }

  /** Fallback 3D world position for bag `id` when not currently drawn in a visible cutaway layer. */
  bagWorldHint(id: number, now = this.now): { x: number; y: number; h: number } | null {
    if (id < 0) {
      const decoded = decodeCarryOnKey(id);
      const idx = decoded ? this.personBySerial(decoded.serial) : -1;
      if (idx >= 0) return { x: this.people.x[idx], y: this.people.y[idx], h: this.people.h[idx] + 0.5 };
      const member = decoded && this.onBoard(decoded.serial, decoded.member, now);
      const bag = member && cabinBag(member, id);
      return bag && bag.x !== null && bag.y !== null && bag.h !== null ? { x: bag.x, y: bag.y, h: bag.h } : null;
    }
    const logi = this.baggageLogistics.describeBag(id);
    if (logi) return { x: logi.x, y: logi.y, h: logi.h };
    const ownerRec = this.caseOwners.get(id);
    if (ownerRec && ownerRec.serial > 0) {
      const idx = this.personBySerial(ownerRec.serial);
      if (idx >= 0 && this.people.departureCases.get(idx)?.includes(id)) {
        return { x: this.people.x[idx], y: this.people.y[idx], h: this.people.h[idx] + 0.5 };
      }
    }
    for (const s of this.services) {
      if (s.carrying.includes(id) && s.runner >= 0 && this.people.alive[s.runner] && (this.reclaim.inspectCase(id, now)?.carried ?? true)) {
        return { x: this.people.x[s.runner], y: this.people.y[s.runner], h: this.people.h[s.runner] + 0.5 };
      }
      const spot = s.held.indexOf(id);
      if (spot >= 0) {
        const [x, y] = s.service.pen.slice(spot * 3, spot * 3 + 2);
        return { x, y, h: this.plan.heightAt(FLOOR.arrivals, x, y) + 0.4 };
      }
      if (s.behind.includes(id)) {
        return { x: s.place.x, y: s.place.y, h: this.plan.heightAt(FLOOR.arrivals, s.place.x, s.place.y) + 0.4 };
      }
    }
    const claim = this.reclaim.inspectCase(id, now);
    if (claim) {
      if (claim.carried && claim.party > 0) {
        const idx = this.personBySerial(claim.party);
        if (idx >= 0) return { x: this.people.x[idx], y: this.people.y[idx], h: this.people.h[idx] + 0.5 };
      }
      const belt = this.fittings.carousels[claim.carousel];
      if (belt) return { x: belt.x, y: belt.y, h: belt.level + 0.8 };
    }
    const ramp = this.ramp.inspectCase(id, now);
    if (ramp) {
      const visit = this.book.visits.get(ramp.visitId);
      const stand = visit ? this.standAt.get(visit.stand) : undefined;
      if (stand && (ramp.stage === 'loading' || ramp.stage === 'stowed' || ramp.stage === 'offloading' || ramp.stage === 'unloading' || ramp.stage === 'cartTransit' || ramp.stage === 'tailToTail')) {
        return { x: stand.x, y: stand.y, h: 1.5 };
      }
      const ck = ownerRec?.checkinPlace !== undefined ? this.plan.places[ownerRec.checkinPlace] : undefined;
      if (ck) return { x: ck.x, y: ck.y, h: 1.0 };
      if (stand) return { x: stand.x, y: stand.y, h: 1.5 };
    }
    return null;
  }
}
