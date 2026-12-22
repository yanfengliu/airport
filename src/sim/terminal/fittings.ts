// The furniture and equipment inside the terminals, as data: desks, bag belts and the walls
// behind them at check-in; tables, x-ray machines, body scanners and rollers in the security
// lanes; passport booths; podiums and banks of seats at the gates; carousels in the claim halls;
// customs' desks at the way out of the halls arrivals from abroad leave by, and the X-ray and
// benches in its secondary rooms;
// and shelves, tills, tables, chairs and armchairs in the mapped shops, cafés and lounges.
//
// The simulation uses it: people sit in the seats, browse the aisles and wait round the
// carousels, and walkers going elsewhere keep out of the way. The renderer draws it. Only the
// rooms come from the map; what stands in them is laid out here by rule, the same every time.

import { arrivalsCafeFittings } from './arrivals-cafe.ts';
import { bridgeLines } from '../../shared/jet-bridge.ts';
import { passengerFloorEvidence } from '../../shared/passenger-floor-evidence.ts';
import { hasTerminal3ClaimLayout, terminal3ClaimBelts, terminal3ClaimHall } from '../../shared/terminal3-claim.ts';
import { officeAt, officeRects, type BaggageService, type OfficeRect } from './baggage-office.ts';
import { CUSTOMS, customsExitAt, customsOutline, roomPlacesOf, squaredOut, type Clear, type CustomsExit } from './customs-exit.ts';
import { CONFIG } from '../config.ts';
import { claimTrack, pointOnClaimRing, ringLength, terminal2ClaimNumber, type ClaimTrack } from '../../shared/claim-track.ts';
import type { AreaKind, ClosedRoom, IndoorFloor, IndoorWall, Layout, PolygonData } from '../../shared/layout.ts';
import { eachInTheWay, floorsIn, type FloorBits, type StoreyFloors, type StoreyPiece } from '../../shared/storeys.ts';
import { UNREACHABLE, type NavGrid } from '../behaviour/walking/grid.ts';
import { Obstacles } from '../behaviour/walking/obstacles.ts';
import { FLOOR, type Place, type TerminalPlan } from './plan.ts';
import { wayToServer, type ServiceQueue } from './queue.ts';
import { arrivalAmenities } from './arrival-amenities.ts';
import { planRestroom, RESTROOM, thresholdClear, type RestroomPlan, type RoomChecks } from './restroom-fit.ts';
import { besideRoom, boxedRoom, cellsOutside, concourseOf, doorOnConcourse, liesAcrossAWay, onTheConcourse, roundFrom, type BoxedRoom, type Concourse } from './concourse.ts';

export type FittingKind =
  | 'desk'
  | 'backwall'
  | 'kiosk'
  | 'board'
  | 'xray'
  | 'scanner'
  | 'arch'
  | 'bins'
  | 'booth'
  | 'podium'
  | 'reader'
  | 'shelf'
  | 'gondola'
  | 'till'
  | 'newsstand'
  | 'counter'
  | 'kitchen'
  | 'table'
  | 'lowtable'
  | 'plant'
  | 'bin'
  | 'trolleys'
  | 'atm'
  | 'bottlefiller'
  | 'stall'
  | 'sink'
  | 'screen'
  | 'dryer'
  | 'ticketmachine'
  | 'servicedesk'
  | 'exitdesk'
  | 'bench'
  | 'waitingSeats'
  | 'packingTable'
  | 'workstation'
  | 'idstand';

/**
 * A piece of furniture or equipment. Its length runs along `heading` and its front faces a
 * quarter turn clockwise from that, as the models it is drawn with face: a desk's front is where
 * the passenger stands.
 */
export interface Fitting {
  kind: FittingKind;
  floor: number;
  x: number;
  y: number;
  /** The way its length runs, radians from east; it faces `heading - PI / 2`. */
  heading: number;
  length: number;
  /** Its depth, front to back. */
  width: number;
  height: number;
  /** Picks a look: the kind of shop; at a check-in wall, the airline (index into BRANDS, -1 for none). */
  tint: number;
}

/**
 * Sizes of the furniture, metres: length (across its front), depth and height. These are the
 * sizes of the models it is drawn with (see public/models/index.json), so that people stand,
 * queue and sit where the drawn desks, lanes and seats are.
 */
export const SIZE: Record<FittingKind, readonly [number, number, number]> = {
  atm: [0.47, 0.56, 1.65],
  bottlefiller: [1, 1, 1.8],
  desk: [2.0, 2.51, 1.43],
  backwall: [2.0, 0.3, 1.6],
  kiosk: [0.6, 0.57, 1.6],
  board: [1.78, 0.45, 2.9],
  xray: [7.5, 1.24, 1.5],
  scanner: [1.6, 1.4, 2.3],
  arch: [1.7, 1.6, 2.32],
  bins: [0.6, 0.45, 0.85],
  booth: [2.74, 2.43, 3.34],
  podium: [2.07, 1.17, 2.44],
  reader: [0.3, 0.3, 1.1],
  shelf: [2.0, 0.66, 2.4],
  gondola: [2.0, 0.88, 2.0],
  till: [2.0, 0.62, 1.46],
  newsstand: [2.5, 1.65, 2.3],
  counter: [2.0, 1.0, 1.4],
  kitchen: [2.0, 0.66, 2.4],
  table: [1.65, 1.19, 0.85],
  lowtable: [0.6, 0.6, 0.55],
  plant: [0.82, 0.75, 1.5],
  bin: [0.59, 0.58, 0.9],
  trolleys: [0.57, 3.0, 1.1],
  // A toilet stall: its partitions and door, drawn here, not from a model, with the toilet's model
  // inside at its back (`TOILET`); and a vanity of one basin, the model's size.
  stall: [1.0, 1.6, 2.0],
  sink: [1.0, 0.5, 1.03],
  // The wall inside a restroom's doorway that hides the room from the concourse, as long as its
  // doorway makes it (this is the longest); and a hand dryer on the wall. Both drawn here.
  screen: [RESTROOM.doorway + 2 * RESTROOM.screen.over, RESTROOM.screen.thick, RESTROOM.screen.height],
  dryer: [RESTROOM.dryer.length, RESTROOM.dryer.depth, 0.35],
  // A station's ticket machine: drawn with the self-service kiosk's model, at its size.
  ticketmachine: [0.6, 0.57, 1.6],
  /** A baggage service office's counter: the gates' desk. */
  servicedesk: [2.07, 1.17, 2.44],
  /** A customs officer's desk at the way out of a claim hall: the gates' desk. */
  exitdesk: [CUSTOMS.deskLength, CUSTOMS.deskDepth, 2.44],
  /** A steel bench in customs' secondary room, where bags are opened: drawn here, not from a model. */
  bench: [CUSTOMS.benchLength, CUSTOMS.benchDepth, 0.9],
  waitingSeats: [2.47, 0.6, 0.85],
  packingTable: [1.8, 0.92, 2],
  workstation: [2, 1.5, 1.34],
  /** The stand at a security lane's mouth where an officer looks at documents: drawn here, not from a model. */
  idstand: [0.5, 0.4, 1.15],
};

/** Airlines with their own check-in halls, in the order the check-in walls' tints refer to. */
export const BRANDS = ['UA', 'AA', 'B6', 'WN', 'AS', 'DL'] as const;

export type SeatKind = 'gate' | 'food' | 'lounge';

/** A row of seats side by side, or the chairs round a table: where one party or more sit. */
export interface SeatGroup {
  kind: SeatKind;
  floor: number;
  /** The place it belongs to, by id. */
  place: number;
  /** Its seats: `count` of them from `first`, in `Fittings.seats`. */
  first: number;
  count: number;
}

/**
 * What of a seat is solid, to everyone but whoever sits in it: a row of seats at a gate as one
 * rectangle, an armchair in a lounge as its own. A café's chairs stand inside their table's own
 * rectangle, which walkers go round as they do any furniture.
 */
export interface SeatSolid {
  floor: number;
  /** A row at a gate, or an armchair in a lounge. */
  kind: 'gate' | 'lounge';
  /** The seats it is, `count` of them from `first`. */
  first: number;
  count: number;
  x: number;
  y: number;
  /** The way its length runs, radians, and its sizes, metres. */
  heading: number;
  length: number;
  width: number;
}

/** A gate seat, front to back, metres: the depth of the row of four it is drawn as. */
export const SEAT_DEPTH = 0.6;
/** A lounge's armchair, side to side and front to back, metres: as it is drawn. */
export const ARMCHAIR: readonly [number, number] = [0.75, 0.73];
/**
 * Metres from a seat's middle to the floor its sitter steps into it from, and out of it to
 * (`Fittings.entries`): at a gate, in front of it, in the legroom its bank keeps, a body's half
 * width and a little clear of its front; at a café, behind the chair, past the end of the table
 * set it is part of; in a lounge, beside the armchair, on the sitter's left, where the next chair
 * round the table leaves room.
 */
export const SEAT_WAY_IN = { gate: SEAT_DEPTH / 2 + 0.35, lounge: ARMCHAIR[0] / 2 + 0.3 } as const;

/** The solids of the seats (`SeatSolid`), for whoever keeps walkers out of them, draws them or checks that nobody is in one. */
export function seatSolids(f: Pick<Fittings, 'seats' | 'groups'>): SeatSolid[] {
  const out: SeatSolid[] = [];
  const seats = f.seats;
  for (const g of f.groups) {
    if (g.kind === 'gate') {
      const [a, z] = [g.first * 3, (g.first + g.count - 1) * 3];
      const along = g.count > 1 ? Math.atan2(seats[z + 1] - seats[a + 1], seats[z] - seats[a]) : seats[a + 2] + Math.PI / 2;
      out.push({ floor: g.floor, kind: 'gate', first: g.first, count: g.count, x: (seats[a] + seats[z]) / 2, y: (seats[a + 1] + seats[z + 1]) / 2, heading: along, length: g.count * SEAT_PITCH, width: SEAT_DEPTH });
    } else if (g.kind === 'lounge') {
      for (let k = 0; k < g.count; k += 1) {
        const s = (g.first + k) * 3;
        out.push({ floor: g.floor, kind: 'lounge', first: g.first + k, count: 1, x: seats[s], y: seats[s + 1], heading: seats[s + 2], length: ARMCHAIR[1], width: ARMCHAIR[0] });
      }
    }
  }
  return out;
}

/**
 * A baggage carousel: two straight runs of belt back to back, facing out, an island between
 * them and a half circle of belt at each end.
 */
export interface Carousel {
  /** Where an individual surveyed belt exists, its outer rim and plate loop. */
  track?: ClaimTrack;
  publicNumber?: number;
  publicTerminal?: 2 | 3;
  /** The claim hall it stands in, by place id. */
  place: number;
  floor: number;
  /** Height above the ground of the floor it stands on, metres. */
  level: number;
  x: number;
  y: number;
  heading: number;
  length: number;
  width: number;
}

/** Edges of a walled room: a solid wall, a glass front, the way in, or open where something already stands across its line. */
export const EDGE = { solid: 0, glass: 1, door: 2, open: 3 } as const;

/** A mapped room drawn with walls. */
export interface WalledRoom {
  floor: number;
  /** Index into the layout's indoor areas. */
  room: number;
  kind: AreaKind;
  /** Per edge of the outer ring, from corner i to corner i + 1: an EDGE. */
  edges: number[];
  /**
   * A doorway within the edge that is its way in, where the room is shut but for that (a restroom):
   * from where to where along that edge, metres from its first corner. Without one the whole of
   * the door's edge is the way in, as a shop's front is. What stands of a room is asked of
   * `roomWalls`, which knows both.
   */
  doorway?: { edge: number; from: number; to: number };
  /**
   * The edge of its first door, what stands in it is laid out from (`frontOf`); -1 for none. A
   * shop, café or lounge with concourse beside it far from that door, going round it, has doors on
   * other sides too (`moreDoors`).
   */
  door?: number;
  /** Of a restroom with nothing in it, why: one of `BARE`. */
  bare?: string;
}

/** The kinds of place that are a room's own, where people are sent to the room: what is not, is the airport's. */
const ROOM_KINDS: ReadonlySet<string> = new Set(['shop', 'food', 'lounge', 'restroom']);

/** Why a restroom the map draws has nothing in it. */
export const BARE = {
  /** It shares floor with another room kept on its level. */
  shared: 'shares floor with another room',
  /** Something stands across the line of one of its walls, which is left open there. */
  open: 'something stands across a wall',
  /** Less than half of it is on the walking floor of its level. */
  offFloor: 'mostly off the floor',
  /** None of its walls has concourse outside it with a clear way through a doorway: it is shut all round. */
  noDoor: 'no wall a doorway can be in',
  /** It lies across a way (concourse.ts): walled, it would be walked through. It is left open floor, with no walls. */
  across: 'a way runs through it',
  /**
   * A place of the plan that is not its own lies in it, where people are sent for something else:
   * gate C3's door is in the outer wall of one, and its hold room's place a step inside. Walled,
   * everyone for that gate walked through the wall. It is left open floor too.
   */
  place: 'another place is in it',
  /** No stall with a basin and somewhere to wait fits it, walked to from a doorway. */
  noRoom: 'nothing fits',
} as const;

/** Whether a room is left as open floor, with no walls and nothing in it: one a way runs through (`Layouter.acrossAWay`), or one people are sent into for something else. */
export const isOpenFloor = (room: WalledRoom): boolean => room.bare === BARE.across || room.bare === BARE.place;

/** A stretch of a room's outline that stands: the edge it is of, whether it is a solid wall or glass (an EDGE), and its ends. */
export interface RoomWall {
  edge: number;
  kind: number;
  pts: [number, number, number, number];
}

/**
 * What stands of a room's outline, as walls or glass: every edge but its way in and those left
 * open; and of the edge a doorway is in, what is to either side of the doorway. The one place that
 * says so: the walking grid, what walkers keep clear of, the drawing, the studies and the tests
 * all ask here, so that a wall drawn is a wall kept to and a doorway drawn is one walked through.
 */
export function roomWalls(room: WalledRoom, ring: readonly number[]): RoomWall[] {
  const n = ring.length / 2;
  const out: RoomWall[] = [];
  for (let i = 0; i < n; i += 1) {
    const [ax, ay, bx, by] = [ring[i * 2], ring[i * 2 + 1], ring[((i + 1) % n) * 2], ring[((i + 1) % n) * 2 + 1]];
    const edge = room.edges[i];
    if (edge === EDGE.solid || edge === EDGE.glass) out.push({ edge: i, kind: edge, pts: [ax, ay, bx, by] });
    else if (edge === EDGE.door && room.doorway?.edge === i) {
      // The wall to either side of the doorway: solid, as the rest of such a room is.
      const length = Math.hypot(bx - ax, by - ay) || 1;
      const at = (s: number): [number, number] => [ax + ((bx - ax) * s) / length, ay + ((by - ay) * s) / length];
      if (room.doorway.from > 0.01) out.push({ edge: i, kind: EDGE.solid, pts: [ax, ay, ...at(room.doorway.from)] });
      if (room.doorway.to < length - 0.01) out.push({ edge: i, kind: EDGE.solid, pts: [...at(room.doorway.to), bx, by] });
    }
  }
  return out;
}

/** The ways into a room across its outline: its door's edge, or the doorway in it, and every edge left open; each with the edge it is of and its ends. */
export function roomOpenings(room: WalledRoom, ring: readonly number[]): { edge: number; kind: number; pts: [number, number, number, number] }[] {
  const n = ring.length / 2;
  const out: { edge: number; kind: number; pts: [number, number, number, number] }[] = [];
  for (let i = 0; i < n; i += 1) {
    const edge = room.edges[i];
    if (edge !== EDGE.door && edge !== EDGE.open) continue;
    const [ax, ay, bx, by] = [ring[i * 2], ring[i * 2 + 1], ring[((i + 1) % n) * 2], ring[((i + 1) % n) * 2 + 1]];
    if (edge === EDGE.door && room.doorway?.edge === i) {
      const length = Math.hypot(bx - ax, by - ay) || 1;
      const at = (s: number): [number, number] => [ax + ((bx - ax) * s) / length, ay + ((by - ay) * s) / length];
      out.push({ edge: i, kind: edge, pts: [...at(room.doorway.from), ...at(room.doorway.to)] });
    } else out.push({ edge: i, kind: edge, pts: [ax, ay, bx, by] });
  }
  return out;
}

export interface Fittings {
  items: Fitting[];
  /** Seats and chairs: x, y and the way the sitter faces, three numbers each. */
  seats: Float32Array;
  /** The floor each seat's sitter steps into it from, and out of it to (`SEAT_WAY_IN`): x, y, two numbers each. */
  entries: Float32Array;
  groups: SeatGroup[];
  /** Seat groups by place id. */
  groupsOf: Map<number, number[]>;
  carousels: Carousel[];
  /** Carousels by claim place id. */
  carouselsOf: Map<number, number[]>;
  /** Where people wait for their bags round each carousel: x, y and the way they face, by carousel. */
  claimSpots: number[][];
  /** Where people stand at the shelves or the counter of each shop, café and lounge, by place id: x, y, facing. */
  aisles: Map<number, number[]>;
  /** The stanchion lines of the queues, as polylines of x, y pairs. */
  ropes: { floor: number; pts: number[] }[];
  rooms: WalledRoom[];
  /** The mapped rooms that are not rooms any more, by their place in the layout's areas: the desks or lanes of a line stand in them, or something else does. */
  roomsTaken: number[];
  /** In each restroom, by place id: x, y and facing, three numbers each. */
  restrooms: Map<number, RestroomFit>;
  /** At each station's ticket machines, by the place id of the way in from it: where people use each machine, and wait. */
  ticketMachines: Map<number, { spots: number[]; waits: number[] }>;
  /** Each check-in hall's self-check-in kiosks, by check-in place id: spots in front of each screen, aisle entry and wait spots. */
  checkinKiosks: Map<number, { spots: number[]; waits: number[]; entry: [number, number] }>;
  /** Each gate's podium, by the gate's place id: its screen shows the gate. */
  podiums: Map<number, Fitting>;
  /** A baggage service office in each claim hall with belts of its own, but the odd-size claim (`baggageService`). */
  baggageServices: BaggageService[];
  /** Customs at the way out of each hall arrivals from abroad leave by, with its secondary room (`customsExit`). */
  customsExits: CustomsExit[];
  /** The place ids of the claims for odd-size items, mapped as such ("Odd Size Baggage Claim"). */
  oddSizeClaims: number[];
}

/** Where people go in a restroom, each point x, y and the way they face there, three numbers each. */
export interface RestroomFit {
  /** In each stall, and in front of its door. */
  stalls: number[];
  doors: number[];
  /** At each basin. */
  sinks: number[];
  /** Where those waiting for a stall stand, first first. */
  waits: number[];
  /** Just inside its way in, facing in; and just outside it, facing in, where the walk to it ends. */
  entry: number[];
  outside: number[];
}

/** Width of one seat at the gates, metres, centre to centre: four to a 2.47 m module. */
export const SEAT_PITCH = 2.47 / 4;
/** Seats in a row at the gates: two modules of four. */
export const SEATS_IN_ROW = 8;
/** Extra cost for a walker to step into a cell with furniture in it, as the grid counts. */
const FURNISHED = 40;
/** A carousel, metres: four 4 m modules of belt on each side, and the half circles at the ends. */
export const CAROUSEL_STRAIGHT = 16;
export const CAROUSEL_WIDTH = 5;
const CAROUSEL_LENGTH = CAROUSEL_STRAIGHT + CAROUSEL_WIDTH;
/** Resolution of the record of what floor is taken, metres. */
const TAKEN_CELL = 0.5;
/** Metres to a side of the squares of floor that what is taken is looked up by, exactly (`Layouter.overlapsTaken`). */
const CLAIM_SQUARE = 4;

/** A rectangle's corners: its middle, the unit vector its length runs along, its half length and half width. */
function rectCorners(x: number, y: number, ux: number, uy: number, halfL: number, halfW: number): [number, number][] {
  const [lx, ly, wx, wy] = [ux * halfL, uy * halfL, -uy * halfW, ux * halfW];
  return [[x - lx - wx, y - ly - wy], [x + lx - wx, y + ly - wy], [x + lx + wx, y + ly + wy], [x - lx + wx, y - ly + wy]];
}

/** A rectangle's frame: its middle, the unit vector its length runs along, and its half sizes. */
interface Frame {
  x: number;
  y: number;
  ux: number;
  uy: number;
  halfL: number;
  halfW: number;
}

/** Seen from its way in: `u` points from the front into the room; the origin is the middle of the front. */
interface Front {
  x: number;
  y: number;
  ux: number;
  uy: number;
  depth: number;
  width: number;
}

function insideRing(r: readonly number[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const yi = r[i + 1];
    const yj = r[j + 1];
    if (yi > y !== yj > y && x < r[i] + ((y - yi) / (yj - yi)) * (r[j] - r[i])) c = !c;
  }
  return c;
}

export function insidePolygon(p: PolygonData, x: number, y: number): boolean {
  return insideRing(p.outer, x, y) && !(p.holes ?? []).some((h) => insideRing(h, x, y));
}

/**
 * A level's walls as one slab to a level, the departures level's in the way on both its floors:
 * for floors made up with one storey to a level, with no plan to say where its storeys differ.
 */
export const oneSlab = (on: number | IndoorFloor, pts: readonly number[]): StoreyPiece[] => (pts.length >= 4 ? [{ floors: on === 'arrivals' || on === FLOOR.arrivals ? 1 << FLOOR.arrivals : (1 << FLOOR.landside) | (1 << FLOOR.airside), pts: [...pts] }] : []);

/**
 * The walls inside the terminals, by the floors they are in the way on (`TerminalPlan.piecesOn`):
 * those the map draws, and round the rooms closed to travellers. Whether a rectangle, or a line,
 * would stand across one.
 */
export class InnerWalls {
  private readonly cells: [Map<number, number[]>, Map<number, number[]>, Map<number, number[]>] = [new Map(), new Map(), new Map()];

  constructor(walls: readonly IndoorWall[], closed: readonly ClosedRoom[], piecesOn: StoreyFloors['piecesOn'] = oneSlab) {
    const add = (floor: number, ax: number, ay: number, bx: number, by: number): void => {
      const map = this.cells[floor];
      if (!map) return;
      const c0 = Math.floor(Math.min(ax, bx) / WALL_CELL);
      const c1 = Math.floor(Math.max(ax, bx) / WALL_CELL);
      const r0 = Math.floor(Math.min(ay, by) / WALL_CELL);
      const r1 = Math.floor(Math.max(ay, by) / WALL_CELL);
      for (let c = c0; c <= c1; c += 1) {
        const cBase = (c + 32768) * 65536;
        for (let r = r0; r <= r1; r += 1) {
          const key = cBase + (r + 32768);
          let list = map.get(key);
          if (!list) map.set(key, (list = []));
          list.push(ax, ay, bx, by);
        }
      }
    };
    for (const w of walls) eachInTheWay(piecesOn, w.floor, w.pts, add);
    for (const room of closed) eachInTheWay(piecesOn, room.floor, [...room.poly.outer, room.poly.outer[0], room.poly.outer[1]], add);
  }

  /** Whether a wall in the way on a floor crosses the rectangle about (x, y), `halfL` along `heading` and `halfW` across, or stands in it. */
  across(floor: number, x: number, y: number, heading: number, halfL: number, halfW: number): boolean {
    const map = this.cells[floor];
    if (!map) return false;
    const ux = Math.cos(heading);
    const uy = Math.sin(heading);
    const reach = Math.hypot(halfL, halfW);
    const c0 = Math.floor((x - reach) / WALL_CELL);
    const c1 = Math.floor((x + reach) / WALL_CELL);
    const r0 = Math.floor((y - reach) / WALL_CELL);
    const r1 = Math.floor((y + reach) / WALL_CELL);
    for (let c = c0; c <= c1; c += 1) {
      const cBase = (c + 32768) * 65536;
      for (let r = r0; r <= r1; r += 1) {
        const list = map.get(cBase + (r + 32768));
        if (!list) continue;
        for (let k = 0; k < list.length; k += 4) {
          // The segment against the rectangle, in the rectangle's own frame: clipped to it, does any of it remain?
          const p0x = list[k] - x, p0y = list[k + 1] - y;
          const p1x = list[k + 2] - x, p1y = list[k + 3] - y;
          const ax = p0x * ux + p0y * uy;
          const ay = -p0x * uy + p0y * ux;
          const bx = p1x * ux + p1y * uy;
          const by = -p1x * uy + p1y * ux;
          let t0 = 0;
          let t1 = 1;
          const dx = bx - ax;
          const dy = by - ay;
          // Clip to [-halfL, halfL] on x and [-halfW, halfW] on y (Liang and Barsky).
          if (Math.abs(-dx) < 1e-12) {
            if (ax + halfL < 0) continue;
          } else {
            const t = (ax + halfL) / -dx;
            if (-dx < 0) { if (t > t0) t0 = t; } else { if (t < t1) t1 = t; }
            if (t0 > t1) continue;
          }
          if (Math.abs(dx) < 1e-12) {
            if (halfL - ax < 0) continue;
          } else {
            const t = (halfL - ax) / dx;
            if (dx < 0) { if (t > t0) t0 = t; } else { if (t < t1) t1 = t; }
            if (t0 > t1) continue;
          }
          if (Math.abs(-dy) < 1e-12) {
            if (ay + halfW < 0) continue;
          } else {
            const t = (ay + halfW) / -dy;
            if (-dy < 0) { if (t > t0) t0 = t; } else { if (t < t1) t1 = t; }
            if (t0 > t1) continue;
          }
          if (Math.abs(dy) < 1e-12) {
            if (halfW - ay < 0) continue;
          } else {
            const t = (halfW - ay) / dy;
            if (dy < 0) { if (t > t0) t0 = t; } else { if (t < t1) t1 = t; }
            if (t0 > t1) continue;
          }
          return true;
        }
      }
    }
    return false;
  }
}

/** Size of the cells the inner walls are indexed by, metres. */
const WALL_CELL = 10;

/** Horizontal band height for `indexedRing` edge binning, metres. */
const RING_SLAB = 4;

interface IndexedRing {
  y0: number;
  slabs: number;
  start: Int32Array;
  /** Edges in (xi, yi, xj, yj) order matching `insideRing`, packed per slab. */
  edges: Float64Array;
}

/** Bin a ring's edges into horizontal slabs so point-in-ring tests only edges straddling `y`. */
function indexRing(r: readonly number[]): IndexedRing | null {
  if (r.length < 32) return null;
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 1; i < r.length; i += 2) {
    if (r[i] < y0) y0 = r[i];
    if (r[i] > y1) y1 = r[i];
  }
  const slabs = Math.max(1, Math.floor((y1 - y0) / RING_SLAB) + 1);
  const start = new Int32Array(slabs + 1);
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const yi = r[i + 1], yj = r[j + 1];
    if (yi === yj) continue;
    const s0 = Math.max(0, Math.floor((Math.min(yi, yj) - y0) / RING_SLAB));
    const s1 = Math.min(slabs - 1, Math.floor((Math.max(yi, yj) - y0) / RING_SLAB));
    for (let s = s0; s <= s1; s += 1) start[s + 1] += 1;
  }
  for (let s = 1; s <= slabs; s += 1) start[s] += start[s - 1];
  const edges = new Float64Array(start[slabs] * 4);
  const next = start.slice(0, -1);
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if (yi === yj) continue;
    const s0 = Math.max(0, Math.floor((Math.min(yi, yj) - y0) / RING_SLAB));
    const s1 = Math.min(slabs - 1, Math.floor((Math.max(yi, yj) - y0) / RING_SLAB));
    for (let s = s0; s <= s1; s += 1) {
      const o = next[s]++ * 4;
      edges[o] = xi;
      edges[o + 1] = yi;
      edges[o + 2] = xj;
      edges[o + 3] = yj;
    }
  }
  return { y0, slabs, start, edges };
}

function insideIndexedRing(idx: IndexedRing, x: number, y: number): boolean {
  const s = Math.floor((y - idx.y0) / RING_SLAB);
  if (s < 0 || s >= idx.slabs) return false;
  const edges = idx.edges;
  let c = false;
  for (let o = idx.start[s] * 4, end = idx.start[s + 1] * 4; o < end; o += 4) {
    const yi = edges[o + 1];
    const yj = edges[o + 3];
    if (yi > y !== yj > y && x < edges[o] + ((y - yi) / (yj - yi)) * (edges[o + 2] - edges[o])) c = !c;
  }
  return c;
}

/** Whether a point stands within any of some outlines, each first judged by its box. */
export function withinAny(polys: readonly PolygonData[]): (x: number, y: number) => boolean {
  const boxed = polys.map((poly) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < poly.outer.length; i += 2) {
      const px = poly.outer[i], py = poly.outer[i + 1];
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
    }
    const outerIdx = indexRing(poly.outer);
    const holes = (poly.holes ?? []).map((h) => ({ ring: h, idx: indexRing(h) }));
    return { poly, x0, y0, x1, y1, outerIdx, holes };
  });
  return (x, y) => {
    for (let k = 0; k < boxed.length; k += 1) {
      const b = boxed[k];
      if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) continue;
      if (!(b.outerIdx ? insideIndexedRing(b.outerIdx, x, y) : insideRing(b.poly.outer, x, y))) continue;
      let inHole = false;
      for (let h = 0; h < b.holes.length; h += 1) {
        const hole = b.holes[h];
        if (hole.idx ? insideIndexedRing(hole.idx, x, y) : insideRing(hole.ring, x, y)) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }
    return false;
  };
}

function signedArea(r: readonly number[]): number {
  let twice = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) twice += r[j] * r[i + 1] - r[i] * r[j + 1];
  return twice / 2;
}

/** Convex hull of a flat list of points, as a flat list, counter-clockwise. */
function hull(flat: readonly number[]): number[] {
  const pts: [number, number][] = [];
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts.flat();
  const cross = (o: [number, number], a: [number, number], b: [number, number]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)].flat();
}

/** The smallest rectangle round a polygon, its length the longer side. */
export function orient(poly: PolygonData): Frame {
  const pts = hull(poly.outer);
  let best: Frame | null = null;
  let bestArea = Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    const j = (i + 2) % pts.length;
    const dx = pts[j] - pts[i];
    const dy = pts[j + 1] - pts[i + 1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const ux = dx / len;
    const uy = dy / len;
    let minA = Infinity;
    let maxA = -Infinity;
    let minB = Infinity;
    let maxB = -Infinity;
    for (let k = 0; k < pts.length; k += 2) {
      const a = pts[k] * ux + pts[k + 1] * uy;
      const b = -pts[k] * uy + pts[k + 1] * ux;
      minA = Math.min(minA, a);
      maxA = Math.max(maxA, a);
      minB = Math.min(minB, b);
      maxB = Math.max(maxB, b);
    }
    const area = (maxA - minA) * (maxB - minB);
    if (area >= bestArea) continue;
    bestArea = area;
    const ca = (minA + maxA) / 2;
    const cb = (minB + maxB) / 2;
    const frame: Frame = { x: ca * ux - cb * uy, y: ca * uy + cb * ux, ux, uy, halfL: (maxA - minA) / 2, halfW: (maxB - minB) / 2 };
    best = frame.halfW > frame.halfL ? { x: frame.x, y: frame.y, ux: -uy, uy: ux, halfL: frame.halfW, halfW: frame.halfL } : frame;
  }
  if (best) return best;
  return { x: poly.outer[0] ?? 0, y: poly.outer[1] ?? 0, ux: 1, uy: 0, halfL: 1, halfW: 1 };
}

const headingOf = (ux: number, uy: number): number => Math.atan2(uy, ux);

class Layouter {
  readonly items: Fitting[] = [];
  readonly seats: number[] = [];
  readonly entries: number[] = [];
  readonly groups: SeatGroup[] = [];
  readonly groupsOf = new Map<number, number[]>();
  readonly restrooms = new Map<number, RestroomFit>();
  readonly ticketMachines = new Map<number, { spots: number[]; waits: number[] }>();
  readonly checkinKiosks = new Map<number, { spots: number[]; waits: number[]; entry: [number, number] }>();
  readonly podiums = new Map<number, Fitting>();
  readonly baggageServices: BaggageService[] = [];
  readonly customsExits: CustomsExit[] = [];
  readonly oddSizeClaims: number[] = [];
  /** Mapped rooms (shops, cafés, lounges and restrooms) on each floor that concourse furniture and gate seats must keep clear of. */
  readonly mappedRooms: PolygonData[][] = [[], [], []];
  private readonly mappedRoomBoxes: Float64Array[] = [new Float64Array(0), new Float64Array(0), new Float64Array(0)];
  /** The mapped rooms of the arrivals level and of the departures level with their boxes, and each floor's cells on a concourse: worked out when first asked for, once every room is known. */
  private readonly roomsOfLevel: (BoxedRoom[] | null)[] = [null, null];
  private readonly concourses: (Concourse | null)[] = [null, null, null];
  /** Mapped rooms left open floor, their floor the concourse's (`notRooms`). */
  private open: ReadonlySet<PolygonData> = new Set();
  readonly carousels: Carousel[] = [];
  readonly carouselsOf = new Map<number, number[]>();
  readonly claimSpots: number[][] = [];
  readonly aisles = new Map<number, number[]>();
  readonly ropes: { floor: number; pts: number[] }[] = [];
  readonly rooms: WalledRoom[] = [];
  readonly roomsTaken: number[] = [];
  private readonly taken = new Set<number>();
  /**
   * Every rectangle taken, as it is: its storey (`storeyOf`), its middle, the unit vector its length
   * runs along and its half sizes, seven numbers each; and which lie where, by squares of floor
   * `CLAIM_SQUARE` to a side. The half-metre squares of `taken` say a thing stands where it only
   * stands near, which is right for keeping furniture apart and wrong for what is built against a
   * wall with a neighbour's shelf beyond it: a restroom's walls and what stands along them ask here.
   */
  private readonly claimed: number[] = [];
  private readonly claimedAt = new Map<number, number[]>();
  private readonly grids: NavGrid[];
  /** The terminals' outside walls, as drawn: nothing stands beyond them. */
  private readonly walls: ((x: number, y: number) => boolean) | null;
  private readonly inner: InnerWalls | null;
  /** Height of a floor where a point is (`TerminalPlan.heightAt`). */
  readonly heightAt: (floor: number, x: number, y: number) => number;
  /** The floors what stands on a floor at a point is in the way on, and stands on (`TerminalPlan.floorsAt`). */
  readonly floorsAt: (on: number | IndoorFloor, x: number, y: number) => FloorBits;

  constructor(grids: NavGrid[], heightAt: (floor: number, x: number, y: number) => number, floorsAt: (on: number | IndoorFloor, x: number, y: number) => FloorBits, walls: readonly PolygonData[] = [], inner: InnerWalls | null = null) {
    this.grids = grids;
    this.heightAt = heightAt;
    this.floorsAt = floorsAt;
    this.walls = walls.length ? withinAny(walls) : null;
    this.inner = inner;
  }

  /** Within the terminals' walls (true when they are not given). */
  withinWalls(x: number, y: number): boolean {
    return !this.walls || this.walls(x, y);
  }

  /**
   * The grids of the floors what stands on a floor at a point stands on: its own, and on the
   * departures level the other of check-in and the gates where they are one slab there, not where
   * check-in is a storey over the gates.
   */
  private gridsAt(floor: number, x: number, y: number): NavGrid[] {
    return floorsIn(this.floorsAt(floor, x, y)).map((f) => this.grids[f]);
  }

  /** Whether something already stands at a point. */
  isTaken(floor: number, x: number, y: number): boolean {
    return this.taken.has(this.key(floor, x, y));
  }

  /** The storey each square of the departures level is on, by floor and square, as `key` finds it: 1 check-in's, 2 the gates' where that is another. */
  private readonly storeyKeys = new Map<number, number>();

  /** A point's square of floor, on its storey: one for check-in and the gates where they are one slab. */
  private key(floor: number, x: number, y: number): number {
    const square = (Math.floor(y / TAKEN_CELL) + 50_000) * 1e6 + (Math.floor(x / TAKEN_CELL) + 50_000);
    if (floor === FLOOR.arrivals) return square;
    let storey = this.storeyKeys.get(floor * 1e12 + square);
    if (storey === undefined) {
      storey = this.floorsAt(floor, x, y) & (1 << FLOOR.landside) ? 1 : 2;
      this.storeyKeys.set(floor * 1e12 + square, storey);
    }
    return storey * 1e12 + square;
  }

  /** The storey a point of a floor is on, as `key` has it: 0 arrivals, 1 where check-in's floor is, 2 the gates' where that is another. */
  private storeyOf(floor: number, x: number, y: number): number {
    if (floor === FLOOR.arrivals) return 0;
    return this.floorsAt(floor, x, y) & (1 << FLOOR.landside) ? 1 : 2;
  }

  /** The rectangles taken on a point's storey within `reach` of it, by their places in `claimed`. */
  private claimedNear(storey: number, x: number, y: number, reach: number): number[] {
    const found: number[] = [];
    for (let r = Math.floor((y - reach) / CLAIM_SQUARE); r <= Math.floor((y + reach) / CLAIM_SQUARE); r += 1) {
      for (let c = Math.floor((x - reach) / CLAIM_SQUARE); c <= Math.floor((x + reach) / CLAIM_SQUARE); c += 1) {
        for (const at of this.claimedAt.get((r + 50_000) * 1e6 + (c + 50_000)) ?? []) if (this.claimed[at] === storey && !found.includes(at)) found.push(at);
      }
    }
    return found;
  }

  /** Whether a rectangle shares floor with anything taken, exactly: more than touches it along a side. */
  overlapsTaken(floor: number, x: number, y: number, heading: number, halfL: number, halfW: number): boolean {
    const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
    const q = this.claimed;
    const mine = rectCorners(x, y, ux, uy, halfL, halfW);
    for (const at of this.claimedNear(this.storeyOf(floor, x, y), x, y, Math.hypot(halfL, halfW))) {
      const theirs = rectCorners(q[at + 1], q[at + 2], q[at + 3], q[at + 4], q[at + 5], q[at + 6]);
      let apart = false;
      for (const [ax, ay] of [[ux, uy], [-uy, ux], [q[at + 3], q[at + 4]], [-q[at + 4], q[at + 3]]]) {
        let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
        for (const [px, py] of mine) [a0, a1] = [Math.min(a0, px * ax + py * ay), Math.max(a1, px * ax + py * ay)];
        for (const [px, py] of theirs) [b0, b1] = [Math.min(b0, px * ax + py * ay), Math.max(b1, px * ax + py * ay)];
        if (a1 - b0 < 0.01 || b1 - a0 < 0.01) {
          apart = true;
          break;
        }
      }
      if (!apart) return true;
    }
    return false;
  }

  /** Whether a stretch runs through anything taken, exactly: into it by more than `inset`, as a wall there would stand in it. */
  throughTaken(floor: number, ax: number, ay: number, bx: number, by: number, inset = 0.08): boolean {
    const length = Math.hypot(bx - ax, by - ay);
    const q = this.claimed;
    const near = this.claimedNear(this.storeyOf(floor, (ax + bx) / 2, (ay + by) / 2), (ax + bx) / 2, (ay + by) / 2, length / 2);
    if (!near.length) return false;
    const steps = Math.max(1, Math.ceil(length / 0.1));
    for (let k = 0; k <= steps; k += 1) {
      const [x, y] = [ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps];
      for (const at of near) {
        const [dx, dy] = [x - q[at + 1], y - q[at + 2]];
        if (Math.abs(dx * q[at + 3] + dy * q[at + 4]) < q[at + 5] - inset && Math.abs(-dx * q[at + 4] + dy * q[at + 3]) < q[at + 6] - inset) return true;
      }
    }
    return false;
  }

  /**
   * Whether a rectangle in a room may stand there, asked exactly: across no wall inside, within
   * the terminals' walls (on the arrivals level a room may reach past them, as `fits` allows),
   * and sharing floor with nothing taken. That it is in its room is for whoever asks to know.
   */
  fitsExactly(floor: number, x: number, y: number, heading: number, halfL: number, halfW: number): boolean {
    for (const f of floorsIn(this.floorsAt(floor, x, y) | (1 << floor))) {
      if (this.inner?.across(f, x, y, heading, halfL, halfW)) return false;
      if (f !== FLOOR.arrivals) for (const [px, py] of rectCorners(x, y, Math.cos(heading), Math.sin(heading), halfL, halfW)) if (!this.withinWalls(px, py)) return false;
      if (this.overlapsTaken(f, x, y, heading, halfL, halfW)) return false;
    }
    return true;
  }

  /** Points over a rectangle, about `step` apart, corners and edges included. */
  private samples(x: number, y: number, heading: number, halfL: number, halfW: number, step: number): number[] {
    const ux = Math.cos(heading);
    const uy = Math.sin(heading);
    const nl = Math.max(1, Math.ceil((2 * halfL) / step));
    const nw = Math.max(1, Math.ceil((2 * halfW) / step));
    const out: number[] = [];
    for (let i = 0; i <= nl; i += 1) {
      const a = -halfL + (2 * halfL * i) / nl;
      for (let j = 0; j <= nw; j += 1) {
        const b = -halfW + (2 * halfW * j) / nw;
        out.push(x + ux * a - uy * b, y + uy * a + ux * b);
      }
    }
    return out;
  }

  /** On the walking grid of this floor itself, not only of its level. */
  onFloor(floor: number, x: number, y: number): boolean {
    return this.grids[floor].cellAt(x, y) >= 0;
  }

  /** The share of a room's floor that is on the walking grid of this floor itself. */
  floorShare(floor: number, poly: PolygonData): number {
    const f = orient(poly);
    let [inside, on] = [0, 0];
    for (let s = -f.halfL; s <= f.halfL; s += 0.5) {
      for (let t = -f.halfW; t <= f.halfW; t += 0.5) {
        const [x, y] = at(f, s, t);
        if (!insidePolygon(poly, x, y)) continue;
        inside += 1;
        if (this.onFloor(floor, x, y)) on += 1;
      }
    }
    return inside ? on / inside : 0;
  }

  /** The mapped rooms of a floor's level that stand as rooms, each with the box it lies in. */
  private levelRooms(floor: number): BoxedRoom[] {
    const level = floor === FLOOR.arrivals ? 0 : 1;
    let rooms = this.roomsOfLevel[level];
    if (!rooms) {
      const polys = level === 0 ? this.mappedRooms[FLOOR.arrivals] : [...new Set([...this.mappedRooms[FLOOR.landside], ...this.mappedRooms[FLOOR.airside]])];
      rooms = this.roomsOfLevel[level] = polys.filter((poly) => !this.open.has(poly)).map(boxedRoom);
    }
    return rooms;
  }

  /**
   * The mapped rooms left open floor, restrooms with no walls and nothing in them: their floor is
   * the concourse's as much as the floor round them is. The concourses are made anew without them.
   */
  notRooms(polys: ReadonlySet<PolygonData>): void {
    this.open = polys;
    this.roomsOfLevel.fill(null);
    this.concourses.fill(null);
  }

  /** A floor's concourses (concourse.ts): made once, with the walls the map draws on the grid and no room's. */
  private concourseOf(floor: number): Concourse {
    return (this.concourses[floor] ??= concourseOf(this.grids[floor], this.levelRooms(floor)));
  }

  /**
   * Whether a room lies across a way (concourse.ts): walled, it would be walked through all the
   * same. The map draws a few so: a restroom over the neck between a hall and the passage on from it.
   */
  acrossAWay(floor: number, poly: PolygonData): boolean {
    return liesAcrossAWay(this.grids[floor], this.concourseOf(floor), poly, CONFIG.walking.roomWallThrough);
  }

  /**
   * Of the concourse's cells beside a room on a floor, those further than `most` round every room
   * (concourse.ts) from the concourse a step and two steps outside its edges `ways`.
   */
  farFromWaysIn(floor: number, poly: PolygonData, ways: readonly number[], most: number): number[] {
    const [grid, concourse] = [this.grids[floor], this.concourseOf(floor)];
    const from = ways.flatMap((edge) => cellsOutside(grid, concourse, poly.outer, edge));
    const near = roundFrom(grid, concourse, from, most);
    return besideRoom(grid, concourse, poly).filter((id) => !near.has(id));
  }

  /** A cell of a floor's walking grid at a point, or -1. */
  cellAt(floor: number, x: number, y: number): number {
    return this.grids[floor].cellAt(x, y);
  }

  /**
   * Whether a point is on a concourse of a floor (concourse.ts): what a room's doorway may open
   * on. Not the room next door, not a pocket left between rooms that nobody can come to, and not
   * floor with a wall the map draws between it and the concourse.
   */
  onConcourse(floor: number, x: number, y: number): boolean {
    return onTheConcourse(this.grids[floor], this.concourseOf(floor), this.levelRooms(floor), x, y, (ax, ay, bx, by) => !!this.inner?.across(floor, (ax + bx) / 2, (ay + by) / 2, Math.atan2(by - ay, bx - ax), Math.hypot(bx - ax, by - ay) / 2, 0.01));
  }

  /** Floor anyone can stand on, on this floor's storey; `inner` asks for a cell not against a wall. */
  walkable(floor: number, x: number, y: number, inner = false): boolean {
    for (const grid of this.gridsAt(floor, x, y)) {
      const cell = grid.cellAt(x, y);
      if (cell >= 0 && (!inner || !grid.edge[cell])) return true;
    }
    return false;
  }

  /**
   * Whether the whole of a rectangle is on a floor's own walking floor, not only on the storey it
   * shares with another: what whoever comes to it on that floor needs. Check-in and the gates are
   * one slab in places, with the wall of security between them, and until 8 December a gate's seats
   * were laid wherever either had floor: 630 of 11,064 stood on check-in's side of that wall, and
   * whoever was given one walked through the wall to it.
   */
  onOwnFloor(floor: number, x: number, y: number, heading: number, halfL: number, halfW: number): boolean {
    const grid = this.grids[floor];
    const pts = this.samples(x, y, heading, halfL, halfW, 0.6);
    for (let i = 0; i < pts.length; i += 2) if (grid.cellAt(pts[i], pts[i + 1]) < 0) return false;
    return true;
  }

  /** Whether a stretch is on floor anyone can stand on all along, on one of the floors this floor's storey has at its ends (`NavGrid.alongFloor`). */
  walkableAlong(floor: number, ax: number, ay: number, bx: number, by: number): boolean {
    const floors = floorsIn(this.floorsAt(floor, ax, ay) | this.floorsAt(floor, bx, by));
    return floors.some((f) => this.grids[f].alongFloor(ax, ay, bx, by));
  }

  /** The share of a room's floor already taken by what stands there. */
  takenShare(floor: number, poly: PolygonData): number {
    const f = orient(poly);
    let inside = 0;
    let taken = 0;
    for (let s = -f.halfL; s <= f.halfL; s += 1) {
      for (let t = -f.halfW; t <= f.halfW; t += 1) {
        const [x, y] = at(f, s, t);
        if (!insidePolygon(poly, x, y)) continue;
        inside += 1;
        if (this.taken.has(this.key(floor, x, y))) taken += 1;
      }
    }
    return inside ? taken / inside : 0;
  }

  /** True when the rectangle is all on open floor of the level and nothing else stands there. */
  fits(floor: number, x: number, y: number, heading: number, halfL: number, halfW: number, inner: boolean, room?: PolygonData, clearOfWalls = true): boolean {
    // Nothing stands across a wall inside, unless there is nowhere else for it.
    if (clearOfWalls && this.inner?.across(floor, x, y, heading, halfL, halfW)) return false;
    const pts = this.samples(x, y, heading, halfL, halfW, 0.6);
    for (let i = 0; i < pts.length; i += 2) {
      if (this.taken.has(this.key(floor, pts[i], pts[i + 1]))) return false;
      if (!this.withinWalls(pts[i], pts[i + 1]) && !(floor === FLOOR.arrivals && room && insidePolygon(room, pts[i], pts[i+1]))) return false;
      if (room ? !insidePolygon(room, pts[i], pts[i + 1]) : !this.walkable(floor, pts[i], pts[i + 1], inner)) return false;
    }
    return true;
  }

  /** Whether any of a rectangle stands in or crosses a mapped room (shop, café, lounge or restroom) on a floor. */
  inMappedRoom(floor: number, x: number, y: number, heading: number, halfL: number, halfW: number): boolean {
    const rooms = this.mappedRooms[floor];
    if (!rooms.length) return false;
    let boxes = this.mappedRoomBoxes[floor];
    if (boxes.length !== rooms.length * 4) {
      boxes = new Float64Array(rooms.length * 4);
      for (let k = 0; k < rooms.length; k += 1) {
        const outer = rooms[k].outer;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i < outer.length; i += 2) {
          const px = outer[i], py = outer[i + 1];
          if (px < x0) x0 = px;
          if (px > x1) x1 = px;
          if (py < y0) y0 = py;
          if (py > y1) y1 = py;
        }
        const o = k * 4;
        boxes[o] = x0;
        boxes[o + 1] = y0;
        boxes[o + 2] = x1;
        boxes[o + 3] = y1;
      }
      this.mappedRoomBoxes[floor] = boxes;
    }
    const reach = Math.hypot(halfL, halfW);
    const rx0 = x - reach, rx1 = x + reach, ry0 = y - reach, ry1 = y + reach;
    const near: PolygonData[] = [];
    for (let k = 0, o = 0; k < rooms.length; k += 1, o += 4) {
      if (boxes[o + 2] < rx0 || boxes[o] > rx1 || boxes[o + 3] < ry0 || boxes[o + 1] > ry1) continue;
      near.push(rooms[k]);
    }
    if (!near.length) return false;
    const ux = Math.cos(heading);
    const uy = Math.sin(heading);
    // Points a quarter metre apart over it, its corners among them, and any corner of a room in it.
    const pts = this.samples(x, y, heading, halfL, halfW, 0.25);
    pts.push(
      x + ux * halfL - uy * halfW, y + uy * halfL + ux * halfW,
      x + ux * halfL + uy * halfW, y + uy * halfL - ux * halfW,
      x - ux * halfL + uy * halfW, y - uy * halfL - ux * halfW,
      x - ux * halfL - uy * halfW, y - uy * halfL + ux * halfW,
    );
    for (let i = 0; i < pts.length; i += 2) {
      const px = pts[i], py = pts[i + 1];
      for (let k = 0; k < near.length; k += 1) if (insidePolygon(near[k], px, py)) return true;
    }
    for (let k = 0; k < near.length; k += 1) {
      const outer = near[k].outer;
      for (let i = 0; i < outer.length; i += 2) {
        const dx = outer[i] - x, dy = outer[i + 1] - y;
        if (Math.abs(dx * ux + dy * uy) <= halfL && Math.abs(-dx * uy + dy * ux) <= halfW) return true;
      }
    }
    return false;
  }

  /** Whether a rectangle is clear on its floor and on the other of check-in and the gates where they are one slab with it there, as in the domestic terminals. */
  fitsLevel(floor: number, x: number, y: number, heading: number, halfL: number, halfW: number, room: PolygonData): boolean {
    return floorsIn(this.floorsAt(floor, x, y) | (1 << floor)).every((f) => this.fits(f, x, y, heading, halfL, halfW, false, room));
  }

  /** Mark a rectangle as taken, and the cells under it as furnished for walkers. */
  claim(floor: number, x: number, y: number, heading: number, halfL: number, halfW: number, furnish: boolean, footprint?: PolygonData): void {
    const ux = Math.cos(heading);
    const uy = Math.sin(heading);
    const at = this.claimed.length;
    this.claimed.push(this.storeyOf(floor, x, y), x, y, ux, uy, halfL, halfW);
    const around = Math.hypot(halfL, halfW);
    const r0c = Math.floor((y - around) / CLAIM_SQUARE);
    const r1c = Math.floor((y + around) / CLAIM_SQUARE);
    const c0c = Math.floor((x - around) / CLAIM_SQUARE);
    const c1c = Math.floor((x + around) / CLAIM_SQUARE);
    for (let r = r0c; r <= r1c; r += 1) {
      const rowBase = (r + 50_000) * 1e6;
      for (let c = c0c; c <= c1c; c += 1) {
        const square = rowBase + (c + 50_000);
        const list = this.claimedAt.get(square);
        if (list) list.push(at);
        else this.claimedAt.set(square, [at]);
      }
    }
    const step = TAKEN_CELL * 0.8;
    const ns = Math.max(1, Math.ceil((2 * halfL) / step));
    const nt = Math.max(1, Math.ceil((2 * halfW) / step));
    const taken = this.taken;
    for (let i = 0; i <= ns; i += 1) {
      const s = -halfL + (2 * halfL * i) / ns;
      const sx = x + ux * s;
      const sy = y + uy * s;
      for (let j = 0; j <= nt; j += 1) {
        const t = -halfW + (2 * halfW * j) / nt;
        const px = sx - uy * t;
        const py = sy + ux * t;
        if (!footprint || insidePolygon(footprint, px, py)) taken.add(this.key(floor, px, py));
      }
    }
    if (!furnish) return;
    const reach = around + 0.5;
    for (const grid of this.gridsAt(floor, x, y)) {
      const c0 = Math.max(0, Math.floor((x - reach - grid.x0) / grid.cell));
      const c1 = Math.min(grid.cols - 1, Math.floor((x + reach - grid.x0) / grid.cell));
      const r0 = Math.max(0, Math.floor((y - reach - grid.y0) / grid.cell));
      const r1 = Math.min(grid.rows - 1, Math.floor((y + reach - grid.y0) / grid.cell));
      for (let r = r0; r <= r1; r += 1) {
        const rowBase = r * grid.cols;
        for (let c = c0; c <= c1; c += 1) {
          const id = grid.index[rowBase + c];
          if (id < 0) continue;
          const cx = grid.cx[id];
          const cy = grid.cy[id];
          const dx = cx - x;
          const dy = cy - y;
          if (Math.abs(dx * ux + dy * uy) <= halfL + 0.4 && Math.abs(-dx * uy + dy * ux) <= halfW + 0.4) {
            if (!footprint || insidePolygon(footprint, cx, cy)) grid.extra[id] = FURNISHED;
          }
        }
      }
    }
  }

  add(f: Fitting, furnish = true): void {
    this.items.push(f);
    this.claim(f.floor, f.x, f.y, f.heading, f.length / 2, f.width / 2, furnish);
  }

  /** A fitting of its own size, of a kind, at a point, facing a way. */
  put(kind: FittingKind, floor: number, x: number, y: number, facing: number, tint = 0, furnish = true): Fitting {
    const [length, width, height] = SIZE[kind];
    const f: Fitting = { kind, floor, x, y, heading: facing + Math.PI / 2, length, width, height, tint };
    this.add(f, furnish);
    return f;
  }

  /** The floor the sitter of a seat steps into it from (`SEAT_WAY_IN`). */
  wayIn(kind: SeatKind, x: number, y: number, facing: number): [number, number] {
    const [ux, uy] = [Math.cos(facing), Math.sin(facing)];
    if (kind === 'gate') return [x + ux * SEAT_WAY_IN.gate, y + uy * SEAT_WAY_IN.gate];
    if (kind === 'lounge') return [x - uy * SEAT_WAY_IN.lounge, y + ux * SEAT_WAY_IN.lounge];
    return [x - ux * CAFE_WAY_IN, y - uy * CAFE_WAY_IN];
  }

  /**
   * Whether every seat of a group has walking floor of its own floor to be stepped into from: a
   * room's outline may run past the floor anyone walks on, and a set laid there had chairs nobody
   * could come to but through its wall.
   */
  reached(kind: SeatKind, floor: number, seats: readonly number[]): boolean {
    for (let k = 0; k < seats.length; k += 3) {
      const [x, y] = this.wayIn(kind, seats[k], seats[k + 1], seats[k + 2]);
      if (this.grids[floor].cellAt(x, y) < 0) return false;
    }
    return true;
  }

  /** A group of seats, each with the floor its sitter steps into it from (`SEAT_WAY_IN`). */
  group(kind: SeatKind, floor: number, place: number, seats: readonly number[]): void {
    const first = this.seats.length / 3;
    this.seats.push(...seats);
    for (let k = 0; k < seats.length; k += 3) this.entries.push(...this.wayIn(kind, seats[k], seats[k + 1], seats[k + 2]));
    const index = this.groups.length;
    this.groups.push({ kind, floor, place, first, count: seats.length / 3 });
    const list = this.groupsOf.get(place) ?? [];
    list.push(index);
    this.groupsOf.set(place, list);
  }

  spots(place: number, spots: readonly number[]): void {
    if (!spots.length) return;
    this.aisles.set(place, [...(this.aisles.get(place) ?? []), ...spots]);
  }

  done(): Fittings {
    return {
      items: this.items,
      seats: Float32Array.from(this.seats),
      entries: Float32Array.from(this.entries),
      groups: this.groups,
      groupsOf: this.groupsOf,
      carousels: this.carousels,
      carouselsOf: this.carouselsOf,
      claimSpots: this.claimSpots,
      aisles: this.aisles,
      ropes: this.ropes,
      roomsTaken: this.roomsTaken,
      rooms: this.rooms,
      restrooms: this.restrooms,
      ticketMachines: this.ticketMachines,
      checkinKiosks: this.checkinKiosks,
      podiums: this.podiums,
      baggageServices: this.baggageServices,
      customsExits: this.customsExits,
      oddSizeClaims: this.oddSizeClaims,
    };
  }
}

/** A point `along` the frame's length and `across` it, from its middle. */
function at(f: { x: number; y: number; ux: number; uy: number }, along: number, across: number): [number, number] {
  return [f.x + f.ux * along - f.uy * across, f.y + f.uy * along + f.ux * across];
}

/** Half the width kept clear, metres, along the way from the head of a line to where someone is served. */
const SERVED_HALF = 0.3;

/** Everything inside the terminals, laid out from the plan, its queues and the mapped rooms. */
export function buildFittings(layout: Layout, plan: TerminalPlan, queues: ReadonlyMap<number, ServiceQueue>, brandOf: (place: Place) => number, island: (place: Place) => boolean = () => false): Fittings {
  const out = new Layouter(plan.grids, plan.heightAt, plan.floorsAt, layout.terminals.buildings.map((b) => b.poly), new InnerWalls(plan.walls, plan.closed, plan.piecesOn));
  const gatesByDoor = new Map(bridgeLines(layout).map(b => [plan.holdroom.get(b.stand), b.threshold]));
  const span = new Map(layout.airfield.stands.map((s) => [s.id, s.span] as const));
  const gateSpan = new Map<number, number>();
  for (const [stand, place] of plan.holdroom) gateSpan.set(place.id, Math.max(gateSpan.get(place.id) ?? 0, span.get(stand) ?? 36));

  // The lines themselves: nothing else stands between their ropes.
  const ids = [...queues.keys()].sort((a, b) => a - b);
  for (const id of ids) {
    const { x, y, heading, length, width } = queues.get(id)!.shape;
    out.claim(plan.places[id].floor, x, y, heading, length / 2, width / 2, false);
  }
  // Nor on the way from a line's head to where its people are served, to the spot itself: on 3
  // December a podium stood on a boarding lane's spot at gates D6 and F18, the next gate's, set out
  // where there was room before the lane's own reader, and those boarding there scanned from inside
  // it; kept off the spot, it stood between D6's line and its readers, and at 11 gates the podium
  // stood on such a way. (The ways on from a server lead off through a lane, past a booth's side, out
  // of the door: nothing set out where there is room is set out there.)
  for (const id of ids) {
    const place = plan.places[id];
    const queue = queues.get(id)!;
    for (const s of queue.servers) {
      for (const [ax, ay, bx, by] of wayToServer(queue, s)) {
        out.claim(place.floor, (ax + bx) / 2, (ay + by) / 2, Math.atan2(by - ay, bx - ax), Math.hypot(bx - ax, by - ay) / 2, SERVED_HALF, false);
      }
    }
  }
  // Mapped rooms (shops, cafés, lounges and restrooms) kept on each floor: concourse fixtures
  // (podiums, kiosks, departures boards, ticket machines and gate seats) keep clear of every one of them.
  const kept = keptRooms(layout, plan);
  for (const room of kept) {
    const a = layout.terminals.areas[room];
    const on = plan.mappedFloors.rooms[room];
    const n = a.poly.outer.length / 2;
    const [mx, my] = [a.poly.outer.reduce((m, v, k) => m + (k % 2 === 0 ? v / n : 0), 0), a.poly.outer.reduce((m, v, k) => m + (k % 2 === 1 ? v / n : 0), 0)];
    for (const floor of floorsIn(plan.floorsAt(on, mx, my))) out.mappedRooms[floor].push(a.poly);
  }
  // The counters, lanes, booths and gates: they are where the queues say.
  for (const id of ids) {
    const place = plan.places[id];
    const queue = queues.get(id)!;
    for (const pts of queue.ropes()) out.ropes.push({ floor: place.floor, pts });
    if (place.kind === 'checkin') checkin(out, place, queue, brandOf(place), island(place));
    else if (place.kind === 'checkpoint') checkpoint(out, place, queue);
    else if (place.kind === 'customs') customs(out, place, queue);
    else if (place.kind === 'holdroom') {
      // E3's short turn past the partition needs space for the outside member of a walking pair.
      podium(out, place, queue, place === plan.holdroom.get('E3'), gatesByDoor.get(place) ?? place);
    }
  }
  // Then what stands about them, where there is room left: kiosks, and boards where lines are joined.
  for (const id of ids) {
    const place = plan.places[id];
    const queue = queues.get(id)!;
    if (place.kind === 'checkin' && place.floor === FLOOR.landside) kiosks(out, place, queue);
    if (place.kind === 'checkin' || place.kind === 'checkpoint') boardAt(out, place, queue);
  }
  // Ticket machines where people come in from the BART station.
  for (const way of plan.ways) if (way.kind === 'bart') ticketMachines(out, way);
  // Seats at the gates, the biggest aircraft's gates first, each as many as its aircraft needs.
  const gates = ids.map((id) => plan.places[id]).filter((p) => p.kind === 'holdroom');
  gates.sort((a, b) => (gateSpan.get(b.id) ?? 0) - (gateSpan.get(a.id) ?? 0) || a.id - b.id);
  for (const gate of gates) {
    const s = gateSpan.get(gate.id) ?? 36;
    gateSeats(out, layout, gate, s >= 64 ? 170 : s >= 50 ? 130 : s >= 34 ? 96 : 60);
  }
  // Claim halls.
  const allClaimPlaces = plan.places.filter(p => p.kind === 'claim');
  const specialty = allClaimPlaces.filter(p => /odd size|oversize/i.test(p.name));
  out.oddSizeClaims.push(...specialty.map(p => p.id));
  const claims = [...new Set([...plan.claim.values()].flatMap(c => [c.domestic, c.international]).concat(specialty))]
    .sort((a,b) => a.id-b.id);
  const dHall = plan.claim.get('D')?.domestic;
  if (dHall?.name === 'Baggage Claim D') mappedClaimBelts(out, layout, dHall, allClaimPlaces);
  const t3 = hasTerminal3ClaimLayout(layout.terminals) ? allClaimPlaces.find(p => p.name === 'Terminal 3 Baggage Claim') : undefined;
  for (const claim of claims) if (claim !== t3) carousels(out, layout, claim);
  if (t3) {
    const ids = terminal3ClaimBelts.map(b => putPublicCarousel(out,t3,terminal3ClaimHall,{outer:b.outline},{
      x:b.x,y:b.y,length:b.length,width:b.width,heading:b.heading,publicNumber:b.number,publicTerminal:3,
    }));
    out.carouselsOf.set(t3.id,ids);
  }
  const evidence = passengerFloorEvidence(layout.terminals);
  // Reserve the surveyed public fixtures before placing approximate shop furniture.
  for (const { kind, point, facing } of arrivalAmenities(layout.terminals, plan)) {
    const [length, width] = SIZE[kind];
    const room = evidence.publicArrivalAreas.find(a => a.kind === 'hall' && insidePolygon(a.poly, point.x, point.y))?.poly;
    for (const offset of [0, 0.35, 0.65, 0.9]) {
      const x = point.x + offset * Math.cos(facing), y = point.y + offset * Math.sin(facing);
      if (!out.fits(FLOOR.arrivals, x, y, facing + Math.PI / 2, length / 2, width / 2, false, room)) continue;
      out.put(kind, FLOOR.arrivals, x, y, facing);
      break;
    }
  }
  // Customs at the way out of each hall arrivals from abroad leave by, before the hall's office
  // looks for room against a wall.
  for (const [letter, room] of plan.secondary) {
    const hall = plan.claim.get(letter)?.international;
    if (hall && hall.room >= 0) customsExit(out, layout, plan, hall, room);
  }
  // A baggage service office in each claim hall with belts of its own, where there is room for one
  // against a wall; the odd-size claim's bags are seen to at its own counter.
  for (const claim of claims) {
    if (specialty.includes(claim)) continue;
    const room = claim === t3 ? terminal3ClaimHall : claim.room >= 0 ? layout.terminals.areas[claim.room].poly : null;
    const belts = (out.carouselsOf.get(claim.id) ?? []).filter((i) => out.carousels[i].place === claim.id);
    if (room && belts.length) baggageService(out, plan, claim, room, belts.flatMap((i) => out.claimSpots[i] ?? []));
  }
  // Shops, cafés, lounges and toilets: the mapped rooms, each with walls and what is inside, where
  // rooms shown on the same passenger floor do not lie over one another.
  const lobbyCafe = arrivalsCafeFittings(layout.terminals, evidence);
  const byRoom = new Map<number, Place>();
  for (const p of plan.places) if (p.room >= 0 && (p.kind === 'shop' || p.kind === 'food' || p.kind === 'lounge' || p.kind === 'restroom')) byRoom.set(p.room, p);
  // Restrooms are walled and fitted out once every other room is: their stalls and basins stand
  // against their walls, and the half-metre squares they take reach across them, where a
  // neighbour's wall would then be taken for one with something standing across it, and left open
  // (the wall between restrooms back to back, on 30 November). Their own walls, and what stands
  // along them, are asked exactly instead (`restroom`).
  const restrooms: (() => void)[] = [];
  const areas = layout.terminals.areas;
  const floorOf = (room: number): number => byRoom.get(room)?.floor ?? (plan.mappedFloors.rooms[room] === 'arrivals' ? FLOOR.arrivals : FLOOR.airside);
  const lobby = (room: number): boolean => byRoom.get(room)?.kind === 'food' && areas[room].name === 'Starbucks' && floorOf(room) === FLOOR.arrivals && lobbyCafe.length > 0;
  // Which rooms stand as rooms is settled before anything asks where the concourse is: the floor of
  // a restroom left open is the concourse as much as the floor round it (`Layouter.notRooms`). A
  // room the desks or lanes already stand in is not a room any more: no walls, no fittings. Nor is
  // a shop, café or lounge that a place of the airport's own lies in, where people are sent for
  // something else: Checkpoint C's lies in the Delta Sky Club's lobby and gate E7's hold room in
  // Klein's Deli. (On 9 December, with the lobby's door moved to where the concourse is, the
  // checkpoint's officers walked to their posts through its glass.) The floor of either is no
  // concourse: it is the lanes', the desks' or the gate's.
  const ownPlaces = plan.places.filter((p) => !ROOM_KINDS.has(p.kind));
  const holdsOne = (room: number): boolean => {
    const arrivals = plan.mappedFloors.rooms[room] === 'arrivals';
    return areas[room].kind !== 'toilets' && ownPlaces.some((p) => (p.floor === FLOOR.arrivals) === arrivals && insidePolygon(areas[room].poly, p.x, p.y));
  };
  const taken = new Set(kept.filter((room) => !lobby(room) && (out.takenShare(floorOf(room), areas[room].poly) > 0.05 || holdsOne(room))));
  // Nor is a restroom that people are sent into for something else (gate C3's hold room is a step
  // inside one), nor, once those are floor, one that lies across a way; and so on until no more
  // are found. Until 9 December restrooms were asked whether they lie across a way with those
  // still rooms: whoever came from the hall to gate C3 walked in by the doorway of the restroom
  // beside the one its hold room is in, and out through its far wall, the only way.
  const toilets = kept.filter((room) => !taken.has(room) && areas[room].kind === 'toilets');
  // Not fitted out where it shares floor with another room kept on its level, a shop's or another
  // restroom's: what stands in the one would stand in the other.
  const shares = new Set(toilets.filter((room) => kept.some((other) => other !== room && plan.mappedFloors.rooms[other] === plan.mappedFloors.rooms[room] && polygonsMeet(areas[room].poly, areas[other].poly))));
  const open = new Map<number, string>();
  for (const room of toilets) {
    // Somewhere on its level that people are sent to for something else: a gate's hold room, a way down.
    const level = plan.mappedFloors.rooms[room];
    if (!shares.has(room) && plan.places.some((p) => p.kind !== 'restroom' && (p.floor === FLOOR.arrivals) === (level === 'arrivals') && insidePolygon(areas[room].poly, p.x, p.y))) open.set(room, BARE.place);
  }
  // Asked of every floor its walls stand on: check-in's and the gates' where they are one slab. The
  // restroom beside gate C3 is mostly on check-in's, round which there is a way, and its walls were
  // the gates' too, round which there is none.
  const wallFloors = new Map(toilets.map((room) => {
    const [ring, floors] = [areas[room].poly.outer, new Set<number>()];
    const on = restroomFloor(out, areas[room].poly, floorOf(room));
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) eachInTheWay(plan.piecesOn, on, [ring[j], ring[j + 1], ring[i], ring[i + 1]], (floor) => floors.add(floor));
    return [room, [...floors]] as const;
  }));
  for (;;) {
    out.notRooms(new Set([...open.keys()].map((room) => areas[room].poly)));
    const across = toilets.filter((room) => !open.has(room) && !shares.has(room) && wallFloors.get(room)!.some((floor) => out.acrossAWay(floor, areas[room].poly)));
    if (!across.length) break;
    for (const room of across) open.set(room, BARE.across);
  }
  for (const room of kept) {
    const area = areas[room];
    const place = byRoom.get(room);
    const floor = floorOf(room);
    if (taken.has(room)) {
      out.roomsTaken.push(room);
      continue;
    }
    // The lobby café's counters already face the public waiting hall. Its kitchen side
    // also has floor outside and is a few centimetres longer.
    const counter = lobby(room) ? lobbyCafe.find((i) => i.kind === 'counter') : undefined;
    const record: WalledRoom = { room, kind: area.kind, floor, edges: walls(out, area.poly, floor, counter) };
    record.door = record.edges.indexOf(EDGE.door);
    const front = frontOf(out, area.poly, floor, record.edges);
    out.rooms.push(record);
    if (area.kind !== 'toilets' && place && !lobby(room)) {
      const floors = new Set<number>();
      const ring = area.poly.outer;
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) eachInTheWay(plan.piecesOn, floor, [ring[j], ring[j + 1], ring[i], ring[i + 1]], (f) => floors.add(f));
      moreDoors(out, record, area.poly, [...floors]);
    }
    if (area.kind === 'toilets') {
      restrooms.push(() => restroom(out, record, place?.kind === 'restroom' ? place : undefined, area.poly, shares.has(room), open.get(room)));
      continue;
    }
    if (!place) continue;
    if (lobby(room)) {
      for (const item of lobbyCafe) {
        out.add(item);
        if (item.kind !== 'counter') continue;
        // Customers face into the counter from its front, opposite the staff aisle.
        const toward = item.heading + Math.PI / 2;
        out.spots(place.id, [item.x - 1.15 * Math.cos(toward), item.y - 1.15 * Math.sin(toward), toward]);
      }
    } else if (place.kind === 'shop') shop(out, place, area.poly, front);
    else if (place.kind === 'food') food(out, place, area.poly, front);
    else if (place.kind === 'restroom') continue;
    else lounge(out, place, area.poly, front);
  }
  for (const fit of restrooms) fit();
  return out.done();
}

/**
 * Whether the map draws a room with most of its floor outside the terminals' walls, as it draws
 * TripTel's shop on the sidewalk of a departures curb, wholly outside the building: no room that
 * gets walls (`keptRooms`), nor a shop that people go to (`Terminals`). Walled, it stood across the
 * sidewalk, and until 10 December those walking it between their car and the doors walked through
 * its walls (seed 6 from 08:00).
 */
const WITHIN_WALLS_CACHE = new WeakMap<Layout, (x: number, y: number) => boolean>();
const KEPT_ROOMS_CACHE = new WeakMap<TerminalPlan, number[]>();

export function outsideTheWalls(layout: Layout, room: number): boolean {
  let withinWalls = WITHIN_WALLS_CACHE.get(layout);
  if (!withinWalls) {
    withinWalls = withinAny(layout.terminals.buildings.map((b) => b.poly));
    WITHIN_WALLS_CACHE.set(layout, withinWalls);
  }
  const poly = layout.terminals.areas[room].poly;
  const f = orient(poly);
  let cells = 0;
  let within = 0;
  for (let s = -f.halfL; s <= f.halfL; s += 1) {
    const sx = f.x + f.ux * s;
    const sy = f.y + f.uy * s;
    for (let t = -f.halfW; t <= f.halfW; t += 1) {
      const x = sx - f.uy * t;
      const y = sy + f.ux * t;
      if (!insidePolygon(poly, x, y)) continue;
      cells += 1;
      if (withinWalls(x, y)) within += 1;
    }
  }
  return within < cells / 2;
}

/** The rooms that get walls and furniture: shops, cafés, lounges and toilets, upper mapped levels first within each passenger floor; none the map draws outside the terminals' walls (`outsideTheWalls`). */
export function keptRooms(layout: Layout, plan: TerminalPlan): number[] {
  const cached = KEPT_ROOMS_CACHE.get(plan);
  if (cached) return cached;
  const kinds = new Set<AreaKind>(['shop', 'food', 'lounge', 'toilets']);
  const order = layout.terminals.areas
    .map((a, i) => ({ a, i }))
    .filter(({ a }) => kinds.has(a.kind))
    .sort((p, q) => q.a.level - p.a.level || p.i - q.i);
  const coveredByFloor = { arrivals: new Set<number>(), departures: new Set<number>() };
  const kept: number[] = [];
  for (const { a, i } of order) {
    const covered = coveredByFloor[plan.mappedFloors.rooms[i]];
    const f = orient(a.poly);
    const cells: number[] = [];
    let overlap = 0;
    for (let s = -f.halfL; s <= f.halfL; s += 1) {
      const sx = f.x + f.ux * s;
      const sy = f.y + f.uy * s;
      for (let t = -f.halfW; t <= f.halfW; t += 1) {
        const x = sx - f.uy * t;
        const y = sy + f.ux * t;
        if (!insidePolygon(a.poly, x, y)) continue;
        const k = Math.floor(y / 2 + 10_000) * 100_000 + Math.floor(x / 2 + 10_000);
        cells.push(k);
        if (covered.has(k)) overlap += 1;
      }
    }
    if (!cells.length || overlap > cells.length * 0.25 || outsideTheWalls(layout, i)) continue;
    for (const k of cells) covered.add(k);
    kept.push(i);
  }
  kept.sort((p, q) => p - q);
  KEPT_ROOMS_CACHE.set(plan, kept);
  return kept;
}

/**
 * Which side of a room is its front, the one what is in it is laid out from: of the four sides of
 * the smallest rectangle round it, the one with most open floor just outside, of those turned
 * within 60 degrees of the way its door faces out (the one turned most nearly so, if none is);
 * with no door, of all four. Until 9 December the door was not asked after, and in half the rooms
 * it was in another side: a shop's till at its far end, a café's counter by its door with the
 * tables behind it. (The side turned most nearly the door's way, always, lost shelves where the
 * door is in a corner: of the two sides it is between, it took the one with less room in front.
 * Laid out square to the door instead, a room whose back wall does not run the way its door does
 * took half the shelves and kitchens it does now: they stand along the rectangle's sides.)
 */
function frontOf(out: Layouter, poly: PolygonData, floor: number, edges: readonly number[]): Front {
  const f = orient(poly);
  const sides = [
    { nx: f.ux, ny: f.uy, half: f.halfL, span: f.halfW },
    { nx: -f.ux, ny: -f.uy, half: f.halfL, span: f.halfW },
    { nx: -f.uy, ny: f.ux, half: f.halfW, span: f.halfL },
    { nx: f.uy, ny: -f.ux, half: f.halfW, span: f.halfL },
  ];
  const frame = (s: (typeof sides)[number]): Front => ({ x: f.x + s.nx * s.half, y: f.y + s.ny * s.half, ux: -s.nx, uy: -s.ny, depth: 2 * s.half, width: 2 * s.span });
  // Open floor just outside a side, asked at five points along it; a longer side wins a tie: shops face the concourse along their length.
  const score = (s: (typeof sides)[number]): number => {
    let open = 0;
    for (const t of [-0.6, -0.3, 0, 0.3, 0.6]) {
      const x = f.x + s.nx * (s.half + 2.2) + -s.ny * t * s.span;
      const y = f.y + s.ny * (s.half + 2.2) + s.nx * t * s.span;
      if (out.walkable(floor, x, y) && !insidePolygon(poly, x, y)) open += 1;
    }
    return open + s.span * 0.001;
  };
  let candidates = sides;
  const door = edges.indexOf(EDGE.door);  // the first door: `walls` gives one
  if (door >= 0) {
    const r = poly.outer;
    const n = r.length / 2;
    const [dx, dy] = [r[((door + 1) % n) * 2] - r[door * 2], r[((door + 1) % n) * 2 + 1] - r[door * 2 + 1]];
    const length = Math.hypot(dx, dy) || 1;
    const ccw = signedArea(r) > 0;
    const [ox, oy] = [(ccw ? dy : -dy) / length, (ccw ? -dx : dx) / length];
    const turned = (s: (typeof sides)[number]): number => s.nx * ox + s.ny * oy;
    const facing = sides.filter((s) => turned(s) >= 0.5);
    candidates = facing.length ? facing : [sides.reduce((a, b) => (turned(b) > turned(a) + 1e-9 ? b : a))];
  }
  return frame(candidates.reduce((a, b) => (score(b) > score(a) ? b : a)));
}

/**
 * Each edge of a room's outline: left open where something stands across its line, glass where
 * open floor lies outside it, solid elsewhere; and the way in, a door, in the edge at least 2.4 m
 * long with the most concourse outside it (`doorOnConcourse`). Until 9 December the door was in the
 * longest edge with any floor outside, the room next door's among it: 37 of the 134 shops, cafés
 * and lounges opened only into another, and whoever was in one walked out through its glass. With
 * no concourse outside any edge, as of a room the map draws standing in another, it is still in
 * the longest with open floor outside.
 */
function walls(out: Layouter, poly: PolygonData, floor: number, counter?: Fitting): number[] {
  const r = poly.outer;
  const ccw = signedArea(r) > 0;
  const edges: number[] = [];
  const usable: boolean[] = [];
  let door = -1;
  let doorLength = 0;
  const n = r.length / 2;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const dx = r[j * 2] - r[i * 2];
    const dy = r[j * 2 + 1] - r[i * 2 + 1];
    const len = Math.hypot(dx, dy) || 1;
    // Outward: to the right of the edge when the ring runs counter-clockwise.
    const ox = (ccw ? dy : -dy) / len;
    const oy = (ccw ? -dx : dx) / len;
    const mx = (r[i * 2] + r[j * 2]) / 2 + ox * 1.6;
    const my = (r[i * 2 + 1] + r[j * 2 + 1]) / 2 + oy * 1.6;
    const open = out.walkable(floor, mx, my) && !insidePolygon(poly, mx, my);
    // No wall through what stands there already: seats, a desk or a booth across the line.
    let across = false;
    for (let s = 0; s <= len && !across; s += 0.25) across = out.isTaken(floor, r[i * 2] + (dx / len) * s, r[i * 2 + 1] + (dy / len) * s);
    edges.push(across ? EDGE.open : open ? EDGE.glass : EDGE.solid);
    const faces = !counter || ox * Math.sin(counter.heading) - oy * Math.cos(counter.heading) >= 0.5;
    usable.push(!across && len >= 2.4 && faces);
    if (open && usable[i] && len > doorLength) {
      doorLength = len;
      door = i;
    }
  }
  const concourse = (x: number, y: number): boolean => !insidePolygon(poly, x, y) && out.onConcourse(floor, x, y);
  const onIt = doorOnConcourse(r, (i) => usable[i], concourse);
  if (onIt >= 0) door = onIt;
  if (door >= 0) edges[door] = EDGE.door;
  return edges;
}

/**
 * More doors for a shop, café or lounge with concourse beside it far from every way into it. On
 * each floor its walls stand on, every cell of concourse beside it is to be within half what a
 * step through a room's wall counts (`CONFIG.walking.roomWallThrough`) of the concourse outside a
 * door or an open edge of it, going round it; where some is not, the edge with most of that outside
 * is a door too, and so on. So whoever is beside it goes round to a way in, not through its wall,
 * and whoever passes from one side of it to another goes in by one door and out by another. The
 * map draws a few rooms across a way: 49 Mile Market over the only way from Checkpoint C to the C
 * gates, its door on the checkpoint's side, and until 9 December whoever shopped there and went on
 * to the gates left through its glass (15 steps through it in the ten minutes of
 * `test/walking-clear.test.ts`, and 11 through the iStore's, beyond). An aisle is kept clear from
 * its first door to each of the others, which nothing in it stands in.
 */
function moreDoors(out: Layouter, record: WalledRoom, poly: PolygonData, floors: readonly number[]): void {
  const ring = poly.outer;
  const n = ring.length / 2;
  if (record.door === undefined || record.door < 0) return;
  const length = (i: number): number => Math.hypot(ring[((i + 1) % n) * 2] - ring[i * 2], ring[((i + 1) % n) * 2 + 1] - ring[i * 2 + 1]);
  const most = CONFIG.walking.roomWallThrough / 2;
  const added: number[] = [];
  for (const floor of floors) {
    for (let more = 0; more < n; more += 1) {
      const ways = [...Array(n).keys()].filter((i) => record.edges[i] === EDGE.door || record.edges[i] === EDGE.open);
      const far = new Set(out.farFromWaysIn(floor, poly, ways, most));
      if (!far.size) break;
      const concourse = (x: number, y: number): boolean => !insidePolygon(poly, x, y) && far.has(out.cellAt(floor, x, y)) && out.onConcourse(floor, x, y);
      const door = doorOnConcourse(ring, (i) => record.edges[i] !== EDGE.door && record.edges[i] !== EDGE.open && length(i) >= 2.4, concourse);
      if (door < 0) break;
      record.edges[door] = EDGE.door;
      added.push(door);
    }
  }
  // The aisle: from the middle of the first door to the middle of each other, two metres wide.
  const middle = (i: number): [number, number] => [(ring[i * 2] + ring[((i + 1) % n) * 2]) / 2, (ring[i * 2 + 1] + ring[((i + 1) % n) * 2 + 1]) / 2];
  const [ax, ay] = middle(record.door);
  for (const door of added) {
    const [bx, by] = middle(door);
    const half = Math.hypot(bx - ax, by - ay) / 2;
    if (half > 0.01) out.claim(record.floor, (ax + bx) / 2, (ay + by) / 2, Math.atan2(by - ay, bx - ax), half, AISLE / 2, false, poly);
  }
}

/** How wide an aisle is kept from a room's first door to each of its others, metres. */
const AISLE = 2;

/** A frame at a point, its length along `heading`: `at(f, along, across)` gives points in it. */
const frameAt = (x: number, y: number, heading: number): { x: number; y: number; ux: number; uy: number } => ({ x, y, ux: Math.cos(heading), uy: Math.sin(heading) });

/**
 * Check-in: a desk module at each server, each with its scale and the belt that takes bags back;
 * the modules stand side by side as an island, the airline's wall behind them, and kiosks beside
 * the line. Where the desk stands relative to the passenger is the module's own: the counter on
 * the passenger's left half of it, the scale and belt on the right.
 */
function checkin(out: Layouter, place: Place, queue: ServiceQueue, brand: number, island: boolean): void {
  const h = place.heading;
  const floor = place.floor;
  for (const s of queue.servers) {
    const [x, y] = at(frameAt(s.x, s.y, h), DESK_FROM_PASSENGER, -0.5);
    out.put('desk', floor, x, y, h + Math.PI, brand);
  }
  const n = queue.servers.length;
  const row = n * SIZE.desk[0];
  // The middle of the row of servers: the row may stand back from the place, clear of another hall's.
  const cx = queue.servers.reduce((sum, s) => sum + s.x, 0) / n;
  const cy = queue.servers.reduce((sum, s) => sum + s.y, 0) / n;
  const [wx, wy] = at(frameAt(cx, cy, h), DESK_FROM_PASSENGER + SIZE.desk[1] / 2 + 0.35, -0.5);
  // The airline's wall behind the desks; at an island the two rows of desks meet back to back
  // and there is none.
  const shared = island || out.items.some((i) => {
    if (i.kind !== 'backwall') return false;
    const dx = i.x - wx;
    const dy = i.y - wy;
    const along = Math.abs(dx * Math.cos(h + Math.PI / 2) + dy * Math.sin(h + Math.PI / 2));
    const across = Math.abs(-dx * Math.sin(h + Math.PI / 2) + dy * Math.cos(h + Math.PI / 2));
    return across < 1.5 && along < (row + i.length) / 2;
  });
  if (!shared) {
    out.add({ kind: 'backwall', floor, x: wx, y: wy, heading: h + Math.PI / 2 + Math.PI, length: row + 1, width: SIZE.backwall[1], height: SIZE.backwall[2], tint: brand });
  }
}

/** Kiosks beside a check-in line, on whichever side has floor and room, and the departures board. */
function kiosks(out: Layouter, place: Place, queue: ServiceQueue): void {
  const h = place.heading;
  const floor = place.floor;
  const n = queue.servers.length;
  const shape = queue.shape;
  const q = frameAt(shape.x, shape.y, h);
  const count = Math.min(8, Math.ceil(n / 2));
  for (const side of [-1, 1]) {
    const spots: [number, number][] = [];
    for (let k = 0; k < count; k += 1) spots.push(at(q, shape.length / 2 - 1 - k * 1.1, side * (shape.width / 2 + 1.4)));
    const facing = h - side * (Math.PI / 2);
    const heading = facing + Math.PI / 2;
    const [kl, kw] = SIZE.kiosk;
    if (!spots.every(([x, y]) => out.walkable(floor, x, y) && out.fits(floor, x, y, heading, kl / 2, kw / 2, false) && !out.inMappedRoom(floor, x, y, heading, kl / 2, kw / 2))) continue;
    for (const [x, y] of spots) out.put('kiosk', floor, x, y, facing);
    const fx = Math.cos(facing), fy = Math.sin(facing);
    const useSpots: number[] = [];
    for (const [x, y] of spots) {
      // Stand 0.78 m in front of the kiosk screen (0.62 m clear of the check-in queue ropes).
      const sx = x + fx * (kw / 2 + 0.5);
      const sy = y + fy * (kw / 2 + 0.5);
      if (out.walkable(floor, sx, sy)) useSpots.push(sx, sy, facing + Math.PI);
    }
    if (useSpots.length) {
      // Mouth of the kiosk aisle at either open end of the kiosk row (preferring the back end near the hall entrance).
      const aisleAcross = side * (shape.width / 2 + 0.62);
      const backAlong = shape.length / 2 - 1 - count * 1.1 - 0.3;
      const frontAlong = shape.length / 2 + 0.4;
      const backEnd = at(q, backAlong, aisleAcross);
      const frontEnd = at(q, frontAlong, aisleAcross);
      const useBack = out.walkable(floor, backEnd[0], backEnd[1]) && out.fits(floor, backEnd[0], backEnd[1], h, 0.3, 0.3, false);
      const entry: [number, number] = useBack ? backEnd : frontEnd;
      const dir = useBack ? -1 : 1;
      const baseAlong = useBack ? backAlong : frontAlong;
      const waitSpots: number[] = [];
      for (let w = 0; w < 4; w += 1) {
        const [wx, wy] = at(q, baseAlong + dir * (0.6 + w * 0.9), aisleAcross);
        if (out.walkable(floor, wx, wy)) waitSpots.push(wx, wy, dir < 0 ? h : h + Math.PI);
      }
      out.checkinKiosks.set(place.id, {
        spots: useSpots,
        waits: waitSpots.length ? waitSpots : [entry[0], entry[1], facing + Math.PI],
        entry,
      });
    }
    break;
  }
}

/** Ticket machines in a row, and the metres from one to the next. */
const MACHINES = 6;
const MACHINE_PITCH = 0.8;

/**
 * A row of ticket machines near where people come in from a station, a few metres out, facing
 * back that way: the first place round it, nearest first, where the row, a place in front of each
 * machine to use it, and a place behind each of those to wait, all stand on open floor.
 */
function ticketMachines(out: Layouter, way: Place): void {
  const floor = way.floor;
  const [ml, md] = SIZE.ticketmachine;
  for (const r of [4, 5.5, 7, 9]) {
    for (let k = 0; k < 12; k += 1) {
      const a = (k * Math.PI) / 6;
      const [ux, uy] = [Math.cos(a), Math.sin(a)];
      // The row's middle, r out; the machines face back towards the way in, along -u.
      const f = { x: way.x + ux * r, y: way.y + uy * r, ux: -ux, uy: -uy };
      const facing = Math.atan2(-uy, -ux);
      const row = Array.from({ length: MACHINES }, (_, m) => (m - (MACHINES - 1) / 2) * MACHINE_PITCH);
      const machines = row.map((c) => at(f, 0, c));
      const spots = row.map((c) => at(f, md / 2 + 0.6, c));
      const waits = row.map((c) => at(f, md / 2 + 1.8, c));
      const open = (x: number, y: number): boolean => out.walkable(floor, x, y) && out.fits(floor, x, y, facing, 0.3, 0.3, false);
      if (!machines.every(([x, y]) => out.fits(floor, x, y, facing + Math.PI / 2, ml / 2, md / 2, false) && !out.inMappedRoom(floor, x, y, facing + Math.PI / 2, ml / 2, md / 2)) || !spots.every(([x, y]) => open(x, y)) || !waits.every(([x, y]) => open(x, y))) continue;
      for (const [x, y] of machines) out.put('ticketmachine', floor, x, y, facing);
      out.ticketMachines.set(way.id, { spots: spots.flatMap(([x, y]) => [x, y, facing + Math.PI]), waits: waits.flatMap(([x, y]) => [x, y, facing + Math.PI]) });
      return;
    }
  }
}

/** Metres from where a passenger stands at a check-in desk to the middle of the desk module. */
export const DESK_FROM_PASSENGER = 0.45 + SIZE.desk[1] / 2;

/** A departures board where the line is joined, facing those joining it. */
function boardAt(out: Layouter, place: Place, queue: ServiceQueue): void {
  const e = queue.entrance;
  const { x: qx, y: qy, heading, length, width } = queue.shape;
  const q = frameAt(qx, qy, heading);
  // Where the line is joined, along and across its ropes: the back of them, or the front.
  const along = (e.x - qx) * q.ux + (e.y - qy) * q.uy;
  const across = -(e.x - qx) * q.uy + (e.y - qy) * q.ux;
  // Behind where it is joined, or beside the ropes there, or behind them: outside them, anyway.
  const spots = [at(q, along - 2.2, across - 1.6), at(q, along, (Math.sign(across) || -1) * (width / 2 + 1.2)), at(q, -length / 2 - 2.2, across)];
  const [bl, bw] = SIZE.board;
  const boardHeading = place.heading + Math.PI / 2;
  for (const [x, y] of spots) {
    if (!out.walkable(place.floor, x, y) || !out.fits(place.floor, x, y, boardHeading, bl / 2, bw / 2, false) || out.inMappedRoom(place.floor, x, y, boardHeading, bl / 2, bw / 2)) continue;
    out.put('board', place.floor, x, y, place.heading, 0, false);
    return;
  }
}

/** Across a security lane from its server: the belt with its x-ray on one side, the scanner on the other. */
export const LANE = { belt: -0.75, scanner: 0.8, beltAlong: 2.9, scannerAlong: 3.2, standAlong: -1.35, stand: 0.72 } as const;

/** Security: each lane's x-ray belt and bins on one side, a body scanner or an arch on the other. */
function checkpoint(out: Layouter, place: Place, queue: ServiceQueue): void {
  const h = place.heading;
  const floor = place.floor;
  queue.servers.forEach((s, i) => {
    const g = frameAt(s.x, s.y, h);
    const [bx, by] = at(g, LANE.beltAlong, LANE.belt);
    out.put('xray', floor, bx, by, h - Math.PI / 2);
    const [nx, ny] = at(g, -1.75, LANE.belt);
    out.put('bins', floor, nx, ny, h + Math.PI);
    // Every third lane has a plain arch instead of a body scanner.
    const [sx, sy] = at(g, LANE.scannerAlong, LANE.scanner);
    out.put(i % 3 === 2 ? 'arch' : 'scanner', floor, sx, sy, h + Math.PI);
    // The stand where documents are looked at, beside the way in from the lane's mouth: its
    // officer behind it, whoever is called in front.
    const [dx, dy] = at(g, LANE.standAlong, LANE.stand);
    out.put('idstand', floor, dx, dy, h - Math.PI / 2);
  });
}

/** Passport control: a booth to each pair of servers, an officer at each of its windows. */
function customs(out: Layouter, place: Place, queue: ServiceQueue): void {
  const h = place.heading;
  const servers = queue.servers;
  // The way the row runs, server to server, and how far apart they stand.
  const [rx, ry] = servers.length > 1 ? [servers[1].x - servers[0].x, servers[1].y - servers[0].y] : [0, 0];
  const spacing = Math.hypot(rx, ry);
  for (let i = 0; i < servers.length; i += 2) {
    const a = servers[i];
    const m = spacing > 0 ? boothAcross(i, servers.length, spacing) / spacing : 0;
    const [x, y] = at(frameAt(a.x + rx * m, a.y + ry * m, h), BOOTH_FROM_PASSENGER, 0);
    out.put('booth', place.floor, x, y, h + Math.PI);
  }
}

/**
 * Where the booth of passport control's server `i` of `count` stands across from it, metres, the
 * way the next server stands: between each pair of servers; the last, alone, beside it as if a
 * second stood beyond, so that a gap is left to the booth before it (centred on its server, it met
 * that booth, and the one before had no way past); a booth for one server alone, on it.
 */
export function boothAcross(i: number, count: number, spacing: number): number {
  if (count === 1) return 0;
  return i % 2 === 0 ? spacing / 2 : -spacing / 2;
}

/** Metres from where a passenger stands at passport control to the middle of the booth. */
export const BOOTH_FROM_PASSENGER = 0.4 + SIZE.booth[1] / 2;

/**
 * Where else a gate's podium may stand, nearest its door first, metres along the way the gate faces
 * (back into the hall, from 0.6 m to 7 m) and across it (up to 6.8 m either side), every 0.4 m.
 */
const PODIUM_SPOTS = (() => {
  const spots: [number, number][] = [];
  for (let i = 0; i <= 16; i += 1) for (let j = -17; j <= 17; j += 1) spots.push([-0.6 - 0.4 * i, 0.4 * j]);
  return spots.sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1]));
})();

/**
 * Where the reader at one of a gate's servers stands, the gate's door at `door` and its readers
 * facing `heading`: beside the lane, on the side of the door's middle the server is on, at the door
 * or as near it as is inside the glass. At the angled E3 window (`wide`) it stands farther out and
 * farther back, its whole base inside.
 */
export function readerAt(door: { x: number; y: number }, heading: number, s: { x: number; y: number }, wide: boolean, withinWalls: (x: number, y: number) => boolean): [number, number] {
  const f = frameAt(door.x, door.y, heading);
  const side = Math.sign((s.x - door.x) * -f.uy + (s.y - door.y) * f.ux) || 1;
  const g = frameAt(s.x, s.y, heading);
  const across = side * (wide ? 0.78 : 0.42);
  const along = [0.35, 0, -0.35, -0.7, -1.05].find((a) => {
    if (!wide) return withinWalls(...at(g, a, across));
    // Its whole base plus 2 cm.
    const half = SIZE.reader[0] / 2 + 0.02;
    return [-half, half].every((u) => [-half, half].every((v) => withinWalls(...at(g, a + u, across + v))));
  }) ?? -1.05;
  return at(g, along, across);
}

/** The grid locates the gate's queue. The doorway in the glass may lie to
 * one side of that point. Leave room for both lanes to turn, and keep the whole pedestal
 * inside the glass. The lane reservations already include the walks to each server. */
function fittedReader(out: Layouter, place: Place, queue: ServiceQueue, s: { x: number; y: number }, door: { x: number; y: number }, wide: boolean): [number, number] {
  const h = place.heading, half = SIZE.reader[0] / 2 + 0.02;
  const direction = frameAt(s.x, s.y, h);
  const side = Math.sign((s.x - place.x) * -direction.uy + (s.y - place.y) * direction.ux) || 1;
  const clear = (x: number, y: number) => out.fitsExactly(place.floor, x, y, h, half, half)
    && !out.inMappedRoom(place.floor, x, y, h, half, half);
  const path = new Obstacles();
  for (const lane of queue.servers) {
    const { x, y, exitX, exitY } = lane;
    for (const [ax, ay, bx, by] of wayToServer(queue, lane)) path.add(ax, ay, bx, by);
    path.add(x, y, exitX, exitY);
    // A distant gate takes the indoor route around rooms and walls. A local one
    // may walk straight from either end of the lane's short forward step.
    if (Math.hypot(door.x - x, door.y - y) > CONFIG.walking.gateAisle.local) continue;
    path.add(x, y, door.x, door.y);
    path.add(exitX, exitY, door.x, door.y);
    const dx = door.x - x, dy = door.y - y;
    const lateral = -dx * direction.uy + dy * direction.ux;
    // Leave room to start a sideways turn when the door is farther along the wall than ahead.
    if (lane === s && Math.abs(lateral) > dx * direction.ux + dy * direction.uy) {
      path.add(x, y, x - direction.uy * lateral, y + direction.ux * lateral);
    }
  }
  const normal = readerAt(place, h, s, wide, (px, py) => out.withinWalls(px, py) && !out.inMappedRoom(place.floor, px, py, h, SIZE.reader[0] / 2, SIZE.reader[1] / 2));
  const usable = (x: number, y: number) => path.clearance(x, y, 1) >= SIZE.reader[0] / 2 + SERVED_HALF && clear(x, y);
  // Keep the original position with a full base's width to the lane and all four corners indoors.
  if (path.clearance(...normal, 1) >= 2 * half && rectCorners(...normal, direction.ux, direction.uy, half, half).every(([x, y]) => out.withinWalls(x, y))) return normal;
  // Prefer the outside of this lane, next to the hand or just ahead. On a short turn, pull back before the bend.
  for (const hand of [side, -side]) for (const along of [0.05, 0.2, -0.6]) {
    for (const across of [0.42, 0.48, 0.54, 0.6, 0.7, 0.78]) {
      if (Math.hypot(along, across) > 0.85) continue;
      const p = at(direction, along, hand * across);
      if (usable(...p)) return p;
    }
  }
  return normal;
}

/** The gate: a reader at each boarding lane, the podium beside them. */
function podium(out: Layouter, place: Place, queue: ServiceQueue, wideReaderSpacing: boolean, door: { x: number; y: number }): void {
  const h = place.heading;
  const f = frameAt(place.x, place.y, h);
  for (const s of queue.servers) {
    const [x, y] = fittedReader(out, place, queue, s, door, wideReaderSpacing);
    s.reader = { fixture: out.put('reader', place.floor, x, y, h + Math.PI, 0, false), acceptedAt: -Infinity };
  }
  // A metre into the hall from the door, on whichever side of the lanes there is floor for it.
  const [pl, pw] = SIZE.podium;
  const fits = (x: number, y: number, heading: number, clearOfWalls: boolean): boolean =>
    out.fits(place.floor, x, y, heading, pl / 2, pw / 2, false, undefined, clearOfWalls) && !out.inMappedRoom(place.floor, x, y, heading, pl / 2, pw / 2);
  const sides = [[-1.0, 3.4], [-1.0, -3.4], [-2.6, 3.4], [-2.6, -3.4], [-1.0, 5.2], [-1.0, -5.2], [-4.2, 3.4], [-4.2, -3.4], [-5.8, 3.4], [-5.8, -3.4], [-2.6, 6.5], [-2.6, -6.5]].map(([a, side]) => at(f, a, side));
  const side = sides.find(([x, y]) => fits(x, y, h + Math.PI / 2, true)) ?? sides.find(([x, y]) => fits(x, y, h + Math.PI / 2, false));
  if (side) {
    out.podiums.set(place.id, out.put('podium', place.floor, side[0], side[1], h + Math.PI));
    return;
  }
  // Otherwise on the floor nearest the door that there is room for it: at gate D10, in a recess of
  // the building, the walk from the head of the line to the readers crosses the whole of one side,
  // and the glass is close on the other; and at A7, two metres from A6's door, A6's desk stood where
  // its own would, and its own stands beside it.
  for (const [along, across] of PODIUM_SPOTS) {
    const [x, y] = at(f, along, across);
    if (!fits(x, y, h + Math.PI / 2, true)) continue;
    out.podiums.set(place.id, out.put('podium', place.floor, x, y, h + Math.PI));
    return;
  }
}

/**
 * Banks of seats at a gate: pairs of rows back to back, one facing the windows and one the hall,
 * in the half of the concourse on the gate's side, clear of the boarding line, nearest first.
 */
/**
 * The building's outside wall nearest a point, within `reach` metres: the way it runs, as a unit
 * vector, or null when there is none so near.
 */
function wallNear(layout: Layout, x: number, y: number, reach: number): [number, number] | null {
  let best = reach;
  let dir: [number, number] | null = null;
  for (const b of layout.terminals.buildings) {
    for (const ring of [b.poly.outer, ...(b.poly.holes ?? [])]) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const dx = ring[i] - ring[j];
        const dy = ring[i + 1] - ring[j + 1];
        const len2 = dx * dx + dy * dy;
        // A wall of some length: the short jags of an outline round a door or a corner do not say which way the hall runs.
        if (len2 < 144) continue;
        const t = Math.max(0, Math.min(1, ((x - ring[j]) * dx + (y - ring[j + 1]) * dy) / len2));
        const d = Math.hypot(x - ring[j] - dx * t, y - ring[j + 1] - dy * t);
        if (d < best) {
          best = d;
          const len = Math.sqrt(len2);
          dir = [dx / len, dy / len];
        }
      }
    }
  }
  return dir;
}

function gateSeats(out: Layouter, layout: Layout, place: Place, wanted: number): void {
  // How deep the hall is from the door, one way or another.
  const depthTowards = (angle: number): number => {
    let depth = 0;
    for (let d = 1; d <= 120; d += 1) {
      if (!out.walkable(place.floor, place.x + Math.cos(angle) * d, place.y + Math.sin(angle) * d)) break;
      depth = d;
    }
    return depth;
  };
  // Into the hall, square to the wall the gate's door is in where there is one, so the rows run
  // along the windows; else straight back from the door; else whichever way the hall is deepest.
  let inward = place.heading + Math.PI;
  const wall = wallNear(layout, place.x, place.y, 15);
  if (wall) {
    const across = Math.atan2(wall[0], -wall[1]);
    const sides = [across, across + Math.PI];
    // Of the two ways square to the wall, the one into the hall, nearer the way back from the door.
    sides.sort((a, b) => depthTowards(b) - depthTowards(a) || Math.cos(b - inward) - Math.cos(a - inward));
    inward = sides[0];
  }
  let depth = depthTowards(inward);
  if (depth < 8) {
    let best = depth * 2;
    for (let k = 1; k < 8; k += 1) {
      const angle = place.heading + Math.PI + (k * Math.PI) / 4;
      const d = depthTowards(angle);
      if (d * (1 + Math.cos((k * Math.PI) / 4)) > best) {
        best = d * (1 + Math.cos((k * Math.PI) / 4));
        inward = angle;
        depth = d;
      }
    }
  }
  const h = inward + Math.PI;
  const f = { x: place.x, y: place.y, ux: Math.cos(h), uy: Math.sin(h) };
  // Seats keep to the gate's half of a wide hall and leave the middle to walk along; a narrow one
  // keeps a walkway of a few metres.
  const reach = Math.min(22, Math.max(depth / 2 - 2.5, Math.min(depth - 4.5, 9)));
  const halfL = (SEATS_IN_ROW * SEAT_PITCH) / 2 + 0.15;
  // Two rows of seats and the legroom in front of each.
  const halfW = 0.32 + 0.3 + 0.6;
  const candidates: { a: number; b: number }[] = [];
  for (let a = 3.4 + halfW; a + halfW <= reach; a += 2 * halfW + 0.8) {
    for (let k = 0; k < 8; k += 1) {
      for (const side of [-1, 1]) candidates.push({ a, b: side * (2.8 + halfL + k * (2 * halfL + 1.7)) });
    }
  }
  candidates.sort((p, q) => p.a + Math.abs(p.b) * 0.6 - (q.a + Math.abs(q.b) * 0.6) || p.b - q.b);
  let seats = 0;
  let banks = 0;
  const across = h + Math.PI / 2;
  for (const c of candidates) {
    if (seats >= wanted) break;
    const [x, y] = at(f, -c.a, c.b);
    if (!out.fits(place.floor, x, y, across, halfL, halfW, true) || !out.onOwnFloor(place.floor, x, y, across, halfL, halfW) || out.inMappedRoom(place.floor, x, y, across, halfL, halfW)) continue;
    out.claim(place.floor, x, y, across, halfL, halfW - 0.55, true);
    out.claim(place.floor, x, y, across, halfL, halfW, false);
    // The end of the rows nearer the boarding line is where people come in.
    const near = -Math.sign(c.b);
    for (const row of [1, -1]) {
      const list: number[] = [];
      const facing = row > 0 ? h : h + Math.PI;
      for (let i = 0; i < SEATS_IN_ROW; i += 1) {
        const [sx, sy] = at(f, -c.a + row * 0.32, c.b + (i - (SEATS_IN_ROW - 1) / 2) * SEAT_PITCH);
        list.push(sx, sy, facing);
      }
      out.group('gate', place.floor, place.id, list);
      seats += SEATS_IN_ROW;
    }
    // A plant at the far end of every other bank, a bin at the near end of every third.
    banks += 1;
    const ends: [FittingKind, number][] = [];
    if (banks % 2 === 1) ends.push(['plant', -near]);
    if (banks % 3 === 2) ends.push(['bin', near]);
    for (const [kind, end] of ends) {
      const [ex, ey] = at(f, -c.a, c.b + end * (halfL + 0.55));
      if (out.fits(place.floor, ex, ey, across, 0.4, 0.4, true) && !out.inMappedRoom(place.floor, ex, ey, across, 0.4, 0.4)) out.put(kind, place.floor, ex, ey, h);
    }
  }
  if (seats >= 18) return;
  // A shallow hall, or one already full of its neighbours' seats: single rows facing the windows,
  // nearer the door, wherever there is floor.
  const single = 0.32 + 0.6;
  for (let a = 2.6 + single; a + single <= Math.max(reach, 2.6 + 2 * single); a += 2 * single + 0.8) {
    for (let k = 0; k < 10 && seats < wanted; k += 1) {
      for (const side of [-1, 1]) {
        const b = side * (2.8 + halfL + k * (2 * halfL + 1.2));
        const [x, y] = at(f, -a, b);
        if (seats >= wanted || !out.fits(place.floor, x, y, across, halfL, single, false) || !out.onOwnFloor(place.floor, x, y, across, halfL, single) || out.inMappedRoom(place.floor, x, y, across, halfL, single)) continue;
        out.claim(place.floor, x, y, across, halfL, 0.4, true);
        out.claim(place.floor, x, y, across, halfL, single, false);
        const list: number[] = [];
        for (let i = 0; i < SEATS_IN_ROW; i += 1) {
          const [sx, sy] = at(f, -a - 0.1, b + (i - (SEATS_IN_ROW - 1) / 2) * SEAT_PITCH);
          list.push(sx, sy, h);
        }
        out.group('gate', place.floor, place.id, list);
        seats += SEATS_IN_ROW;
      }
    }
  }
}

/** Metres the line for customs' desks keeps from a claim belt, from where anyone waits at one, and from the secondary room. */
const BELT_CLEAR = 1.6;
const STANCE_CLEAR = 1.0;
const ROOM_CLEAR = 1.0;
/** The fewest places the line for customs' desks is to have: a short line has nowhere for a busy hour's to wait. */
const LEAST_WAITS = 12;

/**
 * Where the line for customs' desks may stand (customs-exit.ts's `Clear`): inside the hall, `hall`;
 * `ROOM_CLEAR` off the secondary room, `room`, its door not to be stood in front of; `BELT_CLEAR` off
 * each of `belts`, at its ends as at its sides, the step's middle too, so as not to cut a corner;
 * `STANCE_CLEAR` off each place someone waits at one, x and y in pairs in `stances`; and where `fits`
 * finds the floor free.
 */
export function customsLineClear(
  hall: PolygonData, room: PolygonData, belts: readonly Pick<Carousel, 'x' | 'y' | 'heading' | 'length' | 'width'>[],
  stances: readonly number[], fits: Clear,
): Clear {
  const offStances = (x: number, y: number): boolean => {
    for (let k = 0; k < stances.length; k += 2) if (Math.hypot(stances[k] - x, stances[k + 1] - y) < STANCE_CLEAR) return false;
    return true;
  };
  const offBelts = (x: number, y: number): boolean => belts.every((b) => {
    const [cos, sin] = [Math.cos(b.heading), Math.sin(b.heading)];
    return Math.abs((x - b.x) * cos + (y - b.y) * sin) > b.length / 2 + BELT_CLEAR || Math.abs(-(x - b.x) * sin + (y - b.y) * cos) > b.width / 2 + BELT_CLEAR;
  });
  const offRoom = (x: number, y: number): boolean => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => !insidePolygon(room, x + dx * ROOM_CLEAR, y + dy * ROOM_CLEAR));
  return (ax, ay, bx, by) =>
    insidePolygon(hall, bx, by) && offRoom(bx, by) && offBelts(bx, by) && offBelts((ax + bx) / 2, (ay + by) / 2) && offStances(bx, by) && fits(ax, ay, bx, by);
}

/**
 * Customs at a hall's way out (src/sim/terminal/customs-exit.ts): its desks across the way, where
 * the walk from the hall's middle to the nearest curb leaves the hall, squared up to the stretch of
 * the hall's edge it crosses, and the line for them back into the hall, bending round the belts and
 * whatever stands there; and in the secondary room, as mapped, the X-ray and the benches, and the
 * line inside its door. Each on the walking floor with nothing there, the room's inside it; none
 * where they will not all go.
 */
function customsExit(out: Layouter, layout: Layout, plan: TerminalPlan, hall: Place, room: Place): void {
  const grid = plan.grids[hall.floor];
  const hallPoly = layout.terminals.areas[hall.room].poly;
  const mapped = layout.terminals.areas[room.room].poly;
  const frame = orient(mapped);
  const outer = customsOutline(mapped.outer, plan.paving, plan.heightAt(room.floor, frame.x, frame.y));
  if (!outer) return;
  const roomPoly = { ...mapped, outer };
  // The walks to the curbs as the floor is now, kept by nobody: the plan's own are made once the
  // lines' ropes and the furniture are walls to walkers too, and are not to be made before.
  let field: Uint16Array | null = null;
  for (const way of plan.ways) {
    if (way.floor !== hall.floor || way.kind !== 'pickup') continue;
    const to = grid.field([way.cell]);
    if (to[hall.cell] < (field?.[hall.cell] ?? UNREACHABLE)) field = to;
  }
  if (!field) return;
  let exit: ReturnType<typeof squaredOut> = null;
  for (let cell = hall.cell, n = 0; n < grid.count && !exit; n += 1) {
    const next = grid.downhill(field, cell, 0);
    if (next === cell) break;
    if (!insidePolygon(hallPoly, grid.cx[next], grid.cy[next])) exit = squaredOut(hallPoly.outer, grid.cx[cell], grid.cy[cell], grid.cx[next], grid.cy[next]);
    cell = next;
  }
  if (!exit) return;
  // The line stands in the hall, on its open floor with nothing there, off the room, and clear of
  // the belts and of those waiting at them.
  const stances: number[] = [];
  out.carouselsOf.get(hall.id)?.forEach((i) => {
    const spots = out.claimSpots[i] ?? [];
    for (let k = 0; k < spots.length; k += 3) stances.push(spots[k], spots[k + 1]);
  });
  const clear = customsLineClear(hallPoly, roomPoly, out.carousels.filter((b) => b.floor === hall.floor), stances, (ax, ay, bx, by) =>
    out.fits(hall.floor, (ax + bx) / 2, (ay + by) / 2, Math.atan2(by - ay, bx - ax), Math.hypot(bx - ax, by - ay) / 2 + 0.3, 0.4, false));
  // The line in the room, and the ways about it, on its walking floor all along, which a road under
  // it can take some of (paving.ts), and in it all along.
  const edges = new Obstacles();
  for (const ring of [roomPoly.outer, ...(roomPoly.holes ?? [])]) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) edges.add(ring[j], ring[j + 1], ring[i], ring[i + 1]);
  const roomClear: Clear = (ax, ay, bx, by) => insidePolygon(roomPoly, bx, by) && !edges.crosses(ax, ay, bx, by) && out.walkableAlong(hall.floor, ax, ay, bx, by);
  const c = customsExitAt(hall.id, room.room, hall.floor, exit, frame, roomPoly.outer, CONFIG.customs.desks, CONFIG.customs.benches, clear, roomClear);
  if (c.waits.length / 3 < LEAST_WAITS) return;
  const floor = c.floor;
  const inRoom = (x: number, y: number): boolean => insidePolygon(roomPoly, x, y);
  const fitting = (kind: 'exitdesk' | 'xray' | 'bench', [x, y, facing]: readonly number[], room: boolean): boolean => {
    const [length, depth] = SIZE[kind];
    const [fx, fy] = [Math.cos(facing), Math.sin(facing)];
    const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([s, t]) => [x - fy * s * length / 2 + fx * t * depth / 2, y + fx * s * length / 2 + fy * t * depth / 2]);
    return out.fits(floor, x, y, facing + Math.PI / 2, length / 2, depth / 2, false) && (!room || corners.every(([px, py]) => inRoom(px, py)));
  };
  const spots: (readonly number[])[] = [
    ...c.desks.flatMap((d) => [d.officer, d.party, d.past]), c.beyond, c.door, c.doorOut, c.staffDoor, c.aisle,
    c.xray.load, c.xray.collect, c.xray.officer, ...c.benches.flatMap((b) => [b.officer, b.party]),
  ];
  for (let i = 0; i < c.waits.length; i += 3) spots.push([c.waits[i], c.waits[i + 1]]);
  for (let i = 0; i < c.roomWaits.length; i += 3) spots.push([c.roomWaits[i], c.roomWaits[i + 1]]);
  const inside = [c.door, c.staffDoor, c.aisle, c.xray.load, c.xray.collect, c.xray.officer, ...c.benches.flatMap((b) => [b.officer, b.party])];
  for (let i = 0; i < c.roomWaits.length; i += 3) inside.push([c.roomWaits[i], c.roomWaits[i + 1]]);
  if (!c.desks.every((d) => fitting('exitdesk', d.at, false)) || !fitting('xray', c.xray.at, true) || !c.benches.every((b) => fitting('bench', b.at, true))) return;
  if (!spots.every(([x, y]) => out.walkable(floor, x, y)) || !inside.every(([x, y]) => inRoom(x, y))) return;
  // And a way about the room from each of its places to each other (`roomWays`).
  if (c.ways.via.some((way) => !way)) return;
  for (const d of c.desks) out.put('exitdesk', floor, d.at[0], d.at[1], d.at[2]);
  out.put('xray', floor, c.xray.at[0], c.xray.at[1], c.xray.at[2]);
  for (const b of c.benches) out.put('bench', floor, b.at[0], b.at[1], b.at[2]);
  // Where people stand, the lines and the ways about the room, kept clear of whatever is laid out after.
  for (const [x, y] of spots) out.claim(floor, x, y, 0, 0.3, 0.3, false);
  const stretch = (ax: number, ay: number, bx: number, by: number): void =>
    out.claim(floor, (ax + bx) / 2, (ay + by) / 2, Math.atan2(by - ay, bx - ax), Math.hypot(bx - ax, by - ay) / 2 + 0.3, 0.4, false);
  for (const line of [c.waits, c.roomWaits]) for (let i = 3; i < line.length; i += 3) stretch(line[i - 3], line[i - 2], line[i], line[i + 1]);
  const places = roomPlacesOf(c);
  c.ways.via.forEach((way, k) => {
    let [x, y] = places[Math.floor(k / c.ways.places)];
    for (let i = 0; way && i < way.length; i += 2) {
      stretch(x, y, way[i], way[i + 1]);
      [x, y] = [way[i], way[i + 1]];
    }
  });
  // Officers use direct walks from the staff door, separate from the passengers' ways.
  for (const b of c.benches) stretch(...c.staffDoor, b.officer[0], b.officer[1]);
  stretch(...c.staffDoor, ...c.aisle);
  stretch(...c.aisle, c.xray.officer[0], c.xray.officer[1]);
  stretch(...c.aisle, ...c.door);
  furnishCustoms(out, roomPoly, c);
  out.customsExits.push(c);
}

/**
 * From the first inspection bench, `across` towards the X-ray and `along` towards the
 * back. The two rooms are mirror images. Fit the bays only after reserving every walk,
 * and test them individually since the ramp cuts through the rear of one room.
 */
function furnishCustoms(out: Layouter, room: PolygonData, e: CustomsExit): void {
  const [x, y, front] = e.benches[0].at;
  const [c, s] = [Math.cos(front), Math.sin(front)];
  const inward = Math.atan2(y - e.door[1], x - e.door[0]);
  const back = front + (Math.sin(inward - front) > 0 ? Math.PI / 2 : -Math.PI / 2);
  const put = (kind: FittingKind, across: number, along: number, facing: number): void => {
    const px = x + across * c + along * Math.cos(back), py = y + across * s + along * Math.sin(back);
    const [length, width] = SIZE[kind];
    const box = [e.floor, px, py, facing + Math.PI / 2, length / 2 + 0.25, width / 2 + 0.25] as const;
    if (out.fits(...box, false, room) && out.onOwnFloor(...box)) out.put(kind, e.floor, px, py, facing);
  };
  // Waiting beyond the conveyor. Leave an aisle between the banks and a cross aisle behind.
  for (const along of [14, 17, 20]) {
    for (const across of [6.8, 11.1]) put('waitingSeats', across, along, back + Math.PI);
  }
  for (const along of [11.7, 21]) put('plant', 13.6, along, front);
  put('plant', 3.5, 20, front);
  put('bin', 11.1, 11.7, front);
  // Workstations behind the officers and on the back wall.
  for (const along of [6, 9, 12, 24.5, 28, 31.5]) put('workstation', -4.45, along, front);
  for (const across of [-3.6, 0, 3, 7.2, 10.2, 13.2]) put('workstation', across, 41, back + Math.PI);
  // Repacking stations in pairs, with trolley parking at the far end.
  for (const along of [24, 27.2, 31.4, 34.6]) {
    put('packingTable', 1.2, along, front);
    put('packingTable', 7.4, along, front);
    put('packingTable', 13, along, front + Math.PI);
  }
  for (const across of [7.6, 12.4]) put('trolleys', across, 37.8, front);
  put('trolleys', -4, 37.8, back);
}

/**
 * A claim hall's baggage service office (src/sim/terminal/baggage-office.ts): with its back to a
 * stretch of wall long enough for it, the office, the line in front of its counter and a walk in
 * front of both on the hall's floor with nothing standing there, clear of where people wait for
 * their bags and of the doorways. Against a wall drawn inside, or a back room's, at its face on the
 * hall's side, if one will do, the nearest the middle of the hall; failing that, at the hall's own
 * edge, where its own back wall stands (it has one wherever it is: the airline's panel, with the
 * office's door in it). None where nothing fits.
 */
function baggageService(out: Layouter, plan: TerminalPlan, hall: Place, room: PolygonData, waiting: readonly number[]): void {
  const counter = [SIZE.servicedesk[0], SIZE.servicedesk[1]] as const;
  const rects = officeRects(counter);
  const middle = orient(room);
  const level = hall.floor === FLOOR.arrivals ? 'arrivals' : 'departures';
  // Stretches of wall on the hall's level, each with how far off its line an office's back stands
  // and what standing there costs: the walls drawn, then the hall's edge.
  const walls: [number, number, number, number, number, number][] = [];
  for (const w of plan.walls) if (w.floor === level) for (let i = 2; i < w.pts.length; i += 2) walls.push([w.pts[i - 2], w.pts[i - 1], w.pts[i], w.pts[i + 1], WALL_FACE, 0]);
  for (const c of plan.closed) {
    if (c.floor !== level) continue;
    const r = c.poly.outer;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) walls.push([r[j], r[j + 1], r[i], r[i + 1], WALL_FACE, 0]);
  }
  const edge = room.outer;
  for (let i = 0, j = edge.length - 2; i < edge.length; j = i, i += 2) walls.push([edge[j], edge[j + 1], edge[i], edge[i + 1], 0, 1e4]);
  let best: { score: number; service: BaggageService } | null = null;
  for (const [ax, ay, bx, by, face, cost] of walls) {
    const length = Math.hypot(bx - ax, by - ay);
    if (length < rects.length + 0.4) continue;
    const [ex, ey] = [(bx - ax) / length, (by - ay) / length];
    const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
    for (const side of [1, -1]) {
      // The hall's side of the wall.
      const [nx, ny] = [-ey * side, ex * side];
      if (!insidePolygon(room, mx + nx * 1.5, my + ny * 1.5)) continue;
      // Laid out from either end of the wall, the pen towards the other.
      for (const from of [0, 1]) {
        const [ux, uy] = from ? [-ex, -ey] : [ex, ey];
        for (let s = 0.2; s + rects.length + 0.2 <= length; s += 0.5) {
          const [ox, oy] = from ? [bx - ex * s + nx * face, by - ey * s + ny * face] : [ax + ex * s + nx * face, ay + ey * s + ny * face];
          const service = officeAt(hall.id, hall.floor, ox, oy, ux, uy, nx, ny, counter);
          const [cx, cy] = officeCentre(service, rects.office);
          const score = cost + Math.hypot(cx - middle.x, cy - middle.y);
          if (best && score >= best.score) continue;
          if (!officeFits(out, plan, service, rects, room, waiting)) continue;
          best = { score, service };
        }
      }
    }
  }
  if (!best) return;
  const service = best.service;
  for (const [rect, furnish] of [[rects.office, true], [rects.line, true], [rects.front, false]] as const) {
    const [cx, cy] = officeCentre(service, rect);
    out.claim(service.floor, cx, cy, Math.atan2(service.uy, service.ux), (rect.a1 - rect.a0) / 2, (rect.b1 - rect.b0) / 2, furnish);
  }
  out.put('servicedesk', service.floor, service.counter[0], service.counter[1], service.counter[2]);
  out.ropes.push({ floor: service.floor, pts: service.rope });
  out.baggageServices.push(service);
}

/** Half the thickness the walls inside are drawn, and a little: an office's back stands this far off a wall's line. */
const WALL_FACE = 0.2;

/** The middle of a rectangle of an office's frame. */
function officeCentre(s: BaggageService, r: OfficeRect): [number, number] {
  const [a, b] = [(r.a0 + r.a1) / 2, (r.b0 + r.b1) / 2];
  return [s.x + s.ux * a + s.nx * b, s.y + s.uy * a + s.ny * b];
}

/** Whether an office fits where it is laid out: its rectangles on the hall's floor with nothing there, its points on the walking floor, and clear of the waiting round the belts and of the doorways. */
function officeFits(out: Layouter, plan: TerminalPlan, s: BaggageService, rects: ReturnType<typeof officeRects>, room: PolygonData, waiting: readonly number[]): boolean {
  const heading = Math.atan2(s.uy, s.ux);
  // On the walking floor with nothing there, and in the hall: the office from its middle out, the
  // drawn wall it stands against a little off the mapped hall's edge, as it may be.
  for (const rect of [rects.office, rects.line, rects.front]) {
    const [cx, cy] = officeCentre(s, rect);
    if (!out.fits(s.floor, cx, cy, heading, (rect.a1 - rect.a0) / 2, (rect.b1 - rect.b0) / 2, false)) return false;
    const far = rect === rects.office ? [(rect.b0 + rect.b1) / 2, rect.b1] : [rect.b0, rect.b1];
    for (const b of far) for (const a of [rect.a0, (rect.a0 + rect.a1) / 2, rect.a1]) {
      if (!insidePolygon(room, s.x + s.ux * a + s.nx * b, s.y + s.uy * a + s.ny * b)) return false;
    }
  }
  // Within a rectangle grown by `margin` all round.
  const near = (x: number, y: number, rect: OfficeRect, margin: number): boolean => {
    const [dx, dy] = [x - s.x, y - s.y];
    const [a, b] = [dx * s.ux + dy * s.uy, dx * s.nx + dy * s.ny];
    return a > rect.a0 - margin && a < rect.a1 + margin && b > rect.b0 - margin && b < rect.b1 + margin;
  };
  for (let i = 0; i < waiting.length; i += 3) {
    if (near(waiting[i], waiting[i + 1], rects.office, 1) || near(waiting[i], waiting[i + 1], rects.line, 1) || near(waiting[i], waiting[i + 1], rects.front, 0.3)) return false;
  }
  for (let i = 0; i < plan.doorways.length; i += 3) {
    if ((plan.doorways[i + 2] === FLOOR.arrivals) === (s.floor === FLOOR.arrivals) && near(plan.doorways[i], plan.doorways[i + 1], rects.office, 2)) return false;
  }
  // Nor before a back room's door.
  for (const c of plan.closed) {
    if ((c.floor === 'arrivals') !== (s.floor === FLOOR.arrivals)) continue;
    for (let i = 0; i < c.doors.length; i += 2) if (near(c.doors[i], c.doors[i + 1], rects.office, 2)) return false;
  }
  // Those who walk there walk on the floor.
  const points = [s.door, s.agent, s.customer, ...pairs(s.waits, 3), ...pairs(s.into, 2), ...pairs(s.drops, 3)];
  return points.every(([x, y]) => out.walkable(s.floor, x, y));
}

/** A flat list read as points of `stride` numbers, their x and y. */
function pairs(list: readonly number[], stride: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < list.length; i += stride) out.push([list[i], list[i + 1]]);
  return out;
}

/** Terminal 2's named claim hall contains four individually drawn OSM baggage
 * claim areas (ways 1337534402–405). A nearby boarding area can already refer
 * to one such child place; it must share that belt rather than build a duplicate. */
function mappedClaimBelts(out: Layouter, layout: Layout, hall: Place, claims: Place[]): void {
  const room = layout.terminals.areas[hall.room];
  if (!room) return;
  const ids: number[] = [];
  layout.terminals.areas.forEach((unit, roomIndex) => {
    if (unit.name || unit.kind !== 'claim' || unit.level !== room.level) return;
    const f = orient(unit.poly);
    if (!insidePolygon(room.poly, f.x, f.y)) return;
    const index = putPublicCarousel(out,hall,room.poly,unit.poly,{
      x:f.x,y:f.y,length:2*f.halfL,width:2*f.halfW,heading:Math.atan2(f.uy,f.ux),
      publicNumber:terminal2ClaimNumber(unit.poly.outer),publicTerminal:2,
    });
    ids.push(index);
    const alias = claims.find(c => c.room === roomIndex);
    if (alias) out.carouselsOf.set(alias.id, [index]);
  });
  if (ids.length) out.carouselsOf.set(hall.id, ids);
}

/** The film, floor obstacle and waiting positions all use the same public belt outline. */
function putPublicCarousel(out:Layouter, hall:Place, room:PolygonData, island:PolygonData,
  shape:Pick<Carousel,'x'|'y'|'length'|'width'|'heading'|'publicNumber'|'publicTerminal'>):number {
  const track=claimTrack(island.outer), index=out.carousels.length;
  out.carousels.push({...shape,track,floor:hall.floor,level:out.heightAt(hall.floor,shape.x,shape.y),place:hall.id});
  out.claim(hall.floor,shape.x,shape.y,shape.heading,shape.length/2,shape.width/2,true,island);
  const spots:number[]=[];
  const length=ringLength(track.outline), count=Math.floor(length/1.15);
  for (const back of [1.1,1.9]) {
    for (let k=0;k<count;k++) {
      const [bx,by,along]=pointOnClaimRing(track.outline,length,(k+(back>1.5?0.5:0.25))/count*length);
      const nx=Math.sin(along), ny=-Math.cos(along), x=bx+nx*back, y=by+ny*back;
      if (!insidePolygon(island,bx-nx*0.2,by-ny*0.2)) continue;
      if (out.walkable(hall.floor,x,y) && insidePolygon(room,x,y) && !out.isTaken(hall.floor,x,y))
        spots.push(x,y,along+Math.PI/2);
    }
  }
  out.claimSpots[index]=spots;
  return index;
}

/**
 * Carousels in a claim hall, as many as fit with room to stand round them, up to four; and the
 * places round each where people wait for their bags, facing the belt.
 */
function carousels(out: Layouter, layout: Layout, claim: Place): void {
  const room = claim.room >= 0 ? layout.terminals.areas[claim.room].poly : null;
  const floor = claim.floor;
  const list: number[] = [];
  const put = (x: number, y: number, heading: number, length: number, width: number): void => {
    const index = out.carousels.length;
    out.carousels.push({ place: claim.id, floor, level: out.heightAt(floor, x, y), x, y, heading, length, width });
    out.claim(floor, x, y, heading, length / 2, width / 2, true);
    list.push(index);
  };
  const mapped = out.carouselsOf.get(claim.id);
  if (mapped && out.carousels[mapped[0]].place !== claim.id) return;
  if (mapped) list.push(...mapped);
  if (room) {
    const f = orient(room);
    const along = Math.max(1, Math.floor((2 * f.halfL - 6) / (CAROUSEL_LENGTH + 9)));
    const rows = Math.max(1, Math.floor((2 * f.halfW - 6) / (CAROUSEL_WIDTH + 9)));
    for (let i = 0; !mapped && i < along && list.length < 4; i += 1) {
      for (let j = 0; j < rows && list.length < 4; j += 1) {
        const [x, y] = at(f, (i - (along - 1) / 2) * (CAROUSEL_LENGTH + 9), (j - (rows - 1) / 2) * (CAROUSEL_WIDTH + 9));
        const heading = headingOf(f.ux, f.uy);
        if (out.fits(floor, x, y, heading, CAROUSEL_LENGTH / 2 + 2.5, CAROUSEL_WIDTH / 2 + 2.5, false, room)) put(x, y, heading, CAROUSEL_LENGTH, CAROUSEL_WIDTH);
      }
    }
    if (!list.length) {
      const heading = headingOf(f.ux, f.uy);
      if (out.fits(floor, f.x, f.y, heading, CAROUSEL_LENGTH / 2, CAROUSEL_WIDTH / 2, false)) put(f.x, f.y, heading, CAROUSEL_LENGTH, CAROUSEL_WIDTH);
    }
    // Rows of luggage trolleys along the long walls.
    for (const side of [-1, 1]) {
      for (const along of [-0.6, 0.6]) {
        const [x, y] = at(f, along * f.halfL, side * (f.halfW - 1.2));
        const heading = headingOf(f.ux, f.uy) + (side > 0 ? Math.PI : 0);
        if (out.fits(floor, x, y, heading + Math.PI / 2, SIZE.trolleys[0] / 2 + 0.2, SIZE.trolleys[1] / 2 + 0.2, false, room)) out.put('trolleys', floor, x, y, heading);
      }
    }
  }
  if (!list.length) {
    // With no room drawn for it, or none it fits in, the hall's walls give it its way: as near the
    // claim as there is floor for it and those round it, within the walls.
    const wall = wallNear(layout, claim.x, claim.y, 80);
    const along = wall ? headingOf(wall[0], wall[1]) : 0;
    search: for (const margin of [2.5, 1]) {
      for (let r = 0; r <= 40; r += 2.5) {
        const n = r ? Math.ceil((2 * Math.PI * r) / 2.5) : 1;
        for (let k = 0; k < n; k += 1) {
          const [x, y] = [claim.x + r * Math.cos((k / n) * 2 * Math.PI), claim.y + r * Math.sin((k / n) * 2 * Math.PI)];
          for (const heading of [along, along + Math.PI / 2]) {
            if (!out.fits(floor, x, y, heading, CAROUSEL_LENGTH / 2 + margin, CAROUSEL_WIDTH / 2 + margin, false)) continue;
            put(x, y, heading, CAROUSEL_LENGTH, CAROUSEL_WIDTH);
            break search;
          }
        }
      }
    }
  }
  if (!list.length) put(claim.x, claim.y, 0, CAROUSEL_LENGTH, CAROUSEL_WIDTH);
  out.carouselsOf.set(claim.id, list);
  if (!mapped) for (const index of list) out.claimSpots[index] = standRound(out, out.carousels[index]);
}

/** Places to stand round a carousel's loop, a step back from its edge, facing it. */
function standRound(out: Layouter, c: Carousel): number[] {
  const spots: number[] = [];
  const straight = c.length - c.width;
  const ux = Math.cos(c.heading);
  const uy = Math.sin(c.heading);
  for (const back of [1.1, 1.9]) {
    const r = c.width / 2 + back;
    const perimeter = 2 * straight + 2 * Math.PI * r;
    const count = Math.floor(perimeter / 1.15);
    for (let k = 0; k < count; k += 1) {
      let s = ((k + (back > 1.5 ? 0.5 : 0)) / count) * perimeter;
      let u: number;
      let v: number;
      let nu: number;
      let nv: number;
      if (s < straight) {
        u = -straight / 2 + s;
        v = r;
        nu = 0;
        nv = 1;
      } else if ((s -= straight) < Math.PI * r) {
        const a = s / r;
        u = straight / 2 + Math.sin(a) * r;
        v = Math.cos(a) * r;
        nu = Math.sin(a);
        nv = Math.cos(a);
      } else if ((s -= Math.PI * r) < straight) {
        u = straight / 2 - s;
        v = -r;
        nu = 0;
        nv = -1;
      } else {
        const a = (s - straight) / r;
        u = -straight / 2 - Math.sin(a) * r;
        v = -Math.cos(a) * r;
        nu = -Math.sin(a);
        nv = -Math.cos(a);
      }
      const x = c.x + ux * u - uy * v;
      const y = c.y + uy * u + ux * v;
      if (!out.walkable(c.floor, x, y)) continue;
      // Facing in towards the belt.
      spots.push(x, y, Math.atan2(-(uy * nu + ux * nv), -(ux * nu - uy * nv)));
    }
  }
  return spots;
}

/** In the room's front frame, whether a rectangle lies inside the room. */
function within(poly: PolygonData, fr: Front, d: number, c: number, alongDepth: boolean, length: number, width: number): boolean {
  const hl = length / 2;
  const hw = width / 2;
  for (const [p, q] of [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw], [0, 0]] as const) {
    const [x, y] = alongDepth ? at(fr, d + p, c + q) : at(fr, d + q, c + p);
    if (!insidePolygon(poly, x, y)) return false;
  }
  return true;
}

/**
 * Modules of a kind side by side along a line in a room's front frame, as many whole ones as fit
 * between `from` and `to`, centred; each must lie inside the room. Returns how many were placed.
 */
function modules(out: Layouter, place: Place, poly: PolygonData, fr: Front, kind: FittingKind, d: number, from: number, to: number, alongDepth: boolean, facing: number, tint: number): number {
  const [length, width] = SIZE[kind];
  const count = Math.floor((to - from) / length);
  let placed = 0;
  for (let k = 0; k < count; k += 1) {
    const mid = (from + to) / 2 + (k - (count - 1) / 2) * length;
    const [dd, cc] = alongDepth ? [mid, d] : [d, mid];
    if (!within(poly, fr, dd, cc, alongDepth, length, width)) continue;
    const [x, y] = at(fr, dd, cc);
    if (!out.fits(place.floor, x, y, facing + Math.PI / 2, length / 2, width / 2, false, poly)) continue;
    out.put(kind, place.floor, x, y, facing, tint);
    placed += 1;
  }
  return placed;
}

/**
 * Shops: shelves along the walls, rows of shelves down the middle with the aisles between, a till
 * by the way in; a small one is a newsstand.
 */
function shop(out: Layouter, place: Place, poly: PolygonData, fr: Front): void {
  const D = fr.depth;
  const W = fr.width;
  const tint = (place.id * 7 + place.room * 3) % 5;
  const alongFront = Math.atan2(fr.ux, -fr.uy);
  const intoRoom = headingOf(fr.ux, fr.uy);
  const spots: number[] = [];
  // Where a customer stands: in the shop, on its floor's walking floor (the map draws a few shops
  // where that is not, and until 9 December their customers were sent there through the glass).
  const spot = (d: number, c: number, facing: number): void => {
    const [x, y] = at(fr, d, c);
    if (insidePolygon(poly, x, y) && out.withinWalls(x, y) && out.cellAt(place.floor, x, y) >= 0) spots.push(x, y, facing);
  };
  // With none of those, wherever in it there is to stand: a shop too small for its newsstand, or
  // with its shelves where the walking floor is not, is still a shop (`standingInside`).
  const standAnywhere = (): void => {
    if (!spots.length) {
      const [x, y] = standingInside(out, place.floor, poly, fr);
      if (!Number.isNaN(x)) spots.push(x, y, intoRoom);
    }
    out.spots(place.id, spots);
  };
  if (D < 4.5 || W < 5) {
    const d = Math.max(SIZE.newsstand[1] / 2 + 0.2, D / 2);
    const [nx, ny] = at(fr, d, 0);
    if (within(poly, fr, d, 0, false, SIZE.newsstand[0], SIZE.newsstand[1]) && out.fits(place.floor, nx, ny, intoRoom + Math.PI / 2, SIZE.newsstand[0] / 2, SIZE.newsstand[1] / 2, false, poly)) {
      out.put('newsstand', place.floor, nx, ny, intoRoom + Math.PI, tint);
      spot(d - SIZE.newsstand[1] / 2 - 0.8, 0.6, intoRoom);
      spot(d - SIZE.newsstand[1] / 2 - 0.8, -0.6, intoRoom);
    }
    standAnywhere();
    return;
  }
  // The till, to one side of the way in, facing into the shop; to the other where it does not fit the first.
  const tillAt = Math.min(1.6, D / 3);
  if (modules(out, place, poly, fr, 'till', tillAt, -W / 2 + 0.6, -W / 2 + 2.8, false, intoRoom, tint)) spot(tillAt + 1.0, -W / 2 + 1.7, intoRoom + Math.PI);
  else if (modules(out, place, poly, fr, 'till', tillAt, W / 2 - 2.8, W / 2 - 0.6, false, intoRoom, tint)) spot(tillAt + 1.0, W / 2 - 1.7, intoRoom + Math.PI);
  // Shelves along the back wall, or as near the back as they fit in the back half of the room
  // (where the back wall is no straight line, as in a shop whose door is along its length), and
  // down the sides.
  for (let back = D - SIZE.shelf[1] / 2 - 0.05; back >= D / 2; back -= 0.5) {
    if (!modules(out, place, poly, fr, 'shelf', back, -W / 2 + 0.5, W / 2 - 0.5, false, intoRoom + Math.PI, tint)) continue;
    for (let c = -W / 2 + 1.5; c <= W / 2 - 1.5; c += 1.8) spot(back - 1.2, c, intoRoom);
    break;
  }
  if (D > 6) {
    for (const side of [-1, 1]) {
      const c = side * (W / 2 - SIZE.shelf[1] / 2 - 0.05);
      if (modules(out, place, poly, fr, 'shelf', c, 3, D - 1.2, true, alongFront + (side > 0 ? Math.PI : 0), tint)) {
        for (let d = 3.4; d <= D - 1.8; d += 1.7) spot(d, side * (W / 2 - 1.5), side > 0 ? alongFront : alongFront + Math.PI);
      }
    }
  }
  // Rows of shelving down the middle, the aisles between them.
  if (D > 7 && W > 6.5) {
    const rows: number[] = [];
    for (let c = -W / 2 + 2.6; c <= W / 2 - 2.6 + 1e-6; c += 2.5) rows.push(c);
    for (const c of rows) modules(out, place, poly, fr, 'gondola', c, 3.2, D - 2.0, true, alongFront, tint);
    for (let i = 0; i + 1 < rows.length; i += 1) {
      for (let d = 3.6; d <= D - 2.4; d += 1.6) spot(d, (rows[i] + rows[i + 1]) / 2, i % 2 ? alongFront : alongFront + Math.PI);
    }
  }
  if (spots.length < 6) spot(D / 2, 0, intoRoom);
  standAnywhere();
}

/** Cafés: shelves and the counter at the back, tables with chairs in front, and room to queue at the counter. */
function food(out: Layouter, place: Place, poly: PolygonData, fr: Front): void {
  const D = fr.depth;
  const W = fr.width;
  const alongFront = Math.atan2(fr.ux, -fr.uy);
  const intoRoom = headingOf(fr.ux, fr.uy);
  const tint = (place.id * 5 + 1) % 4;
  const spots: number[] = [];
  // In a shallow room without a kitchen, allow 46 cm from the counter to
  // the clerk and 39 cm to the wall. Keep the public side clear of the door.
  let counterAt = Math.max(D / 2, D - SIZE.counter[1] / 2 - 0.85);
  if (D >= 7) {
    modules(out, place, poly, fr, 'kitchen', D - SIZE.kitchen[1] / 2 - 0.05, -W / 2 + 0.4, W / 2 - 0.4, false, intoRoom + Math.PI, tint);
    counterAt = D - SIZE.kitchen[1] - 1.1 - SIZE.counter[1] / 2;
  }
  const span = Math.min(W - 1.2, 6.2);
  // At the back, or as near it as the counter fits in the back half of the room.
  let counters = 0;
  for (let back = counterAt; back >= D / 2 && !counters; back -= 0.5) {
    counters = modules(out, place, poly, fr, 'counter', back, -span / 2, span / 2, false, intoRoom + Math.PI, tint);
    if (counters) counterAt = back;
  }
  if (counters) {
    for (let c = -Math.min(W / 2 - 1, 2.4); c <= Math.min(W / 2 - 1, 2.4); c += 0.9) {
      const [x, y] = at(fr, counterAt - SIZE.counter[1] / 2 - 0.8, c);
      if (insidePolygon(poly, x, y) && out.withinWalls(x, y) && out.cellAt(place.floor, x, y) >= 0) spots.push(x, y, intoRoom);
    }
  }
  // Tables in a grid: a set of a table and two chairs, or two sets pushed together for four.
  const last = counterAt - SIZE.counter[1] / 2 - 2.0;
  const [tl, tw] = SIZE.table;
  let k = 0;
  for (let d = 1.0 + tw; d <= last - tw / 2; d += 2 * tw + 0.9) {
    for (let c = -W / 2 + tl / 2 + 0.5; c <= W / 2 - tl / 2 - 0.5; c += tl + 0.9) {
      k += 1;
      const four = k % 3 !== 0;
      const offsets = four ? [-tw / 2, tw / 2] : [0];
      if (!offsets.every((o) => within(poly, fr, d + o, c, false, tl, tw))) continue;
      const [x, y] = at(fr, d, c);
      if (!out.fits(place.floor, x, y, alongFront, tl / 2 + 0.1, (offsets.length * tw) / 2 + 0.1, false, poly)) continue;
      const chairs: number[] = [];
      // The set's chairs stand at each end of its table, facing it.
      for (const o of offsets) {
        for (const end of [-1, 1]) {
          const [cx, cy] = at(fr, d + o, c + end * CHAIR_OUT);
          chairs.push(cx, cy, alongFront + (end > 0 ? Math.PI : 0));
        }
      }
      if (!out.reached('food', place.floor, chairs)) continue;
      for (const o of offsets) {
        const [tx, ty] = at(fr, d + o, c);
        out.put('table', place.floor, tx, ty, alongFront - Math.PI / 2, tint);
      }
      out.group('food', place.floor, place.id, chairs);
    }
  }
  if (!spots.length) {
    const [x, y] = standingInside(out, place.floor, poly, fr);
    if (!Number.isNaN(x) && out.withinWalls(x, y)) spots.push(x, y, intoRoom);
  }
  out.spots(place.id, spots);
}

/** How far from the middle of a café table set its chairs' seats are, metres. */
export const CHAIR_OUT = 0.58;
/** Metres behind a café chair's middle that its sitter steps into it from: past the end of its table set, a body's half width and a little clear of it. */
const CAFE_WAY_IN = SIZE.table[0] / 2 - CHAIR_OUT + 0.35;

/** Lounges: a bar along the back and armchairs round low tables. */
/**
 * Whether two rooms share floor: more than a sliver of the first lies inside the second, sampled
 * every half metre. Rooms side by side with a wall between them, as a pair of restrooms often are,
 * do not.
 */
function polygonsMeet(a: PolygonData, b: PolygonData): boolean {
  const [p, q] = [a.outer, b.outer];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, p[i]), Math.min(y0, p[i + 1]), Math.max(x1, p[i]), Math.max(y1, p[i + 1])];
  let [qx0, qy0, qx1, qy1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < q.length; i += 2) [qx0, qy0, qx1, qy1] = [Math.min(qx0, q[i]), Math.min(qy0, q[i + 1]), Math.max(qx1, q[i]), Math.max(qy1, q[i + 1])];
  if (qx0 > x1 || qx1 < x0 || qy0 > y1 || qy1 < y0) return false;
  let [inside, shared] = [0, 0];
  for (let x = x0 + 0.25; x < x1; x += 0.5) {
    for (let y = y0 + 0.25; y < y1; y += 0.5) {
      if (!insidePolygon(a, x, y)) continue;
      inside += 1;
      if (insidePolygon(b, x, y)) shared += 1;
    }
  }
  return shared > inside * 0.02;
}

/** The footprints a restroom is laid out with, length along the wall by depth out from it. */
const RESTROOM_SIZES = { stall: [SIZE.stall[0], SIZE.stall[1]], basin: [SIZE.sink[0], SIZE.sink[1]], bin: [SIZE.bin[0], SIZE.bin[1]] } as const;
/** The toilet in a stall, as its model is: how wide, how deep and how tall, and how far off the stall's back it stands. */
export const TOILET = { width: 0.4, depth: 0.7, height: 0.8, off: 0.06 } as const;
/** Where whoever uses a stall stands in it, metres towards its door from its middle: before the toilet. */
const IN_STALL = 0.3;
/** How far apart along a wall the floor outside it is asked about, for where a doorway may be, metres. */
const DOOR_SAMPLE = 0.5;

/**
 * A restroom (restroom-fit.ts): walls all round, asked exactly, with a doorway in the wall that
 * has the most concourse outside it (concourse.ts) and room inside; a screen inside the doorway,
 * basins along the wall nearest it, stalls along the others, hand dryers by the doorway and a bin
 * by the basins. Every restroom the map draws is fitted out so, whoever uses it; those with a
 * place on the gates' floor are the ones people are sent to (`Fittings.restrooms`). One that lies
 * across a way, or that another place of the plan lies in, is left open floor instead, and one
 * with no wall a doorway can be in is shut all round (`BARE`). Until 9 December a restroom was open along one whole side with glass round the
 * rest, and only those on the gates' floor that a row of stalls fitted the far wall of had
 * anything in them: 17 of 71.
 */
/** The floor a restroom is on: on the departures level, whichever of check-in's and the gates' most of it is on. The plan takes every room of that level for the gates'. */
function restroomFloor(out: Layouter, poly: PolygonData, floor: number): number {
  return floor === FLOOR.arrivals ? FLOOR.arrivals : out.floorShare(FLOOR.landside, poly) > out.floorShare(FLOOR.airside, poly) ? FLOOR.landside : FLOOR.airside;
}

/** A restroom: walled, its doorway on the concourse, and fitted out where it can be; or left open floor, `open` saying why (one of `BARE`). */
function restroom(out: Layouter, record: WalledRoom, place: Place | undefined, poly: PolygonData, shared: boolean, open: string | undefined): void {
  const ring = poly.outer;
  const n = ring.length / 2;
  const own = restroomFloor(out, poly, record.floor);
  record.floor = own;
  // A room across a way is left open floor: nothing in it, and no walls for those passing to go
  // through. So is one that people are sent into for something else.
  if (open) {
    record.edges.fill(EDGE.open);
    record.bare = open;
    return;
  }
  // Floor a doorway may open on: its own floor's, and no other room's. Until 9 December a doorway
  // went in the longest wall with any floor outside, and that of the room next door counted: one
  // restroom opened into a café, through its glass, and two side by side only into each other.
  // And not a pocket between rooms either (`Layouter.onConcourse`).
  const concourse = (x: number, y: number): boolean => !insidePolygon(poly, x, y) && out.onConcourse(own, x, y);
  // Its walls: solid all round, but where something stands across a wall's line; and the walls a
  // doorway could be in, by how much of each has the concourse outside, the most first.
  const ccw = signedArea(ring) > 0;
  const doors: { edge: number; length: number }[] = [];
  for (let i = 0; i < n; i += 1) {
    const [ax, ay, bx, by] = [ring[i * 2], ring[i * 2 + 1], ring[((i + 1) % n) * 2], ring[((i + 1) % n) * 2 + 1]];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const [ox, oy] = [((ccw ? 1 : -1) * (by - ay)) / length, ((ccw ? -1 : 1) * (bx - ax)) / length];
    const across = out.throughTaken(own, ax, ay, bx, by);
    record.edges[i] = across ? EDGE.open : EDGE.solid;
    let clear = 0;
    for (let s = DOOR_SAMPLE / 2; s < length; s += DOOR_SAMPLE) {
      const [px, py] = [ax + ((bx - ax) * s) / length, ay + ((by - ay) * s) / length];
      if (concourse(px + ox * RESTROOM.outside, py + oy * RESTROOM.outside) && concourse(px + ox * 2 * RESTROOM.outside, py + oy * 2 * RESTROOM.outside)) clear += DOOR_SAMPLE;
    }
    if (!across && clear >= 1.2 + 2 * RESTROOM.jamb) doors.push({ edge: i, length: clear });
  }
  doors.sort((a, b) => b.length - a.length || a.edge - b.edge);
  // Fitted out where it is a room of its own, shut but for its doorway, and most of it on its floor.
  let plan: RestroomPlan | null = null;
  const why = shared ? BARE.shared : record.edges.includes(EDGE.open) ? BARE.open : out.floorShare(own, poly) < 0.5 ? BARE.offFloor : !doors.length ? BARE.noDoor : null;
  const checks: RoomChecks = {
    fits: (x: number, y: number, heading: number, halfL: number, halfW: number): boolean => out.fitsExactly(own, x, y, heading, halfL, halfW),
    // In the room, on its floor; outside it, on the concourse.
    stands: (x: number, y: number): boolean => (insidePolygon(poly, x, y) ? out.onFloor(own, x, y) : concourse(x, y)),
  };
  if (!why) {
    const walls = record.edges.map((e) => e === EDGE.solid);
    // The longest wall that leaves room for a screen inside its doorway; failing that, the longest that anything fits by.
    for (const door of doors) {
      const made = planRestroom(poly, door.edge, walls, RESTROOM_SIZES, checks);
      if (made && (!plan || made.screen)) plan = made;
      if (plan?.screen) break;
    }
  }
  if (!plan) {
    // Nothing in it; a doorway all the same where it can have one: in the wall with the most
    // concourse outside, as near its middle as opens on that with nothing in the way, and as wide
    // as leaves the way clear. With none, it is a room shut all round.
    record.bare = why ?? BARE.noRoom;
    for (const door of doors) {
      const i = door.edge;
      const [ax, ay, bx, by] = [ring[i * 2], ring[i * 2 + 1], ring[((i + 1) % n) * 2], ring[((i + 1) % n) * 2 + 1]];
      const length = Math.hypot(bx - ax, by - ay);
      const [ox, oy] = [((ccw ? 1 : -1) * (by - ay)) / length, ((ccw ? -1 : 1) * (bx - ax)) / length];
      for (let off = 0; off <= length / 2; off += DOOR_SAMPLE / 2) {
        for (const s of off ? [length / 2 - off, length / 2 + off] : [length / 2]) {
          const [px, py] = [ax + ((bx - ax) * s) / length, ay + ((by - ay) * s) / length];
          if (!concourse(px + ox * RESTROOM.outside, py + oy * RESTROOM.outside)) continue;
          let width = Math.min(RESTROOM.doorway, 2 * (Math.min(s, length - s) - RESTROOM.jamb));
          while (width >= RESTROOM.narrowest - 1e-9 && !thresholdClear(poly, px, py, -ox, -oy, width, checks)) width -= 0.1;
          if (width < RESTROOM.narrowest - 1e-9) continue;
          record.edges[i] = EDGE.door;
          record.doorway = { edge: i, from: s - width / 2, to: s + width / 2 };
          return;
        }
      }
    }
    if (!why) record.bare = BARE.noDoor;
    return;
  }
  record.edges[plan.doorway.edge] = EDGE.door;
  record.doorway = plan.doorway;
  // The screen inside the doorway, and the walls down the middle of a deep room: walls of one kind.
  for (const wall of [...(plan.screen ? [plan.screen] : []), ...plan.partitions]) out.add({ kind: 'screen', floor: own, x: wall.x, y: wall.y, heading: wall.facing + Math.PI / 2, length: wall.length, width: SIZE.screen[1], height: SIZE.screen[2], tint: 0 });
  for (const stall of plan.stalls) out.put('stall', own, stall.x, stall.y, stall.facing);
  for (const basin of plan.basins) out.put('sink', own, basin.x, basin.y, basin.facing);
  // On the wall, off the floor: nothing for walkers to be led round.
  for (const dryer of plan.dryers) out.put('dryer', own, dryer.x, dryer.y, dryer.facing, 0, false);
  if (plan.bin) out.put('bin', own, plan.bin.x, plan.bin.y, plan.bin.facing);
  // People are sent to those with a place on the gates' floor: departing passengers through
  // security use them (`Terminals.afterSecurity`), and nobody yet those before it or downstairs.
  if (!place || place.floor !== own || own !== FLOOR.airside) return;
  const fit: RestroomFit = { stalls: [], doors: [], sinks: [], waits: [], entry: [plan.entry.x, plan.entry.y, plan.entry.facing], outside: [plan.outside.x, plan.outside.y, plan.outside.facing] };
  plan.stalls.forEach((stall, k) => {
    // In it before the toilet, facing that; and in front of its door, facing in.
    fit.stalls.push(stall.x + Math.cos(stall.facing) * IN_STALL, stall.y + Math.sin(stall.facing) * IN_STALL, stall.facing + Math.PI);
    fit.doors.push(plan.doors[k].x, plan.doors[k].y, plan.doors[k].facing);
  });
  for (const at of plan.washing) fit.sinks.push(at.x, at.y, at.facing);
  for (const at of plan.waits) fit.waits.push(at.x, at.y, at.facing);
  out.restrooms.set(place.id, fit);
}

function lounge(out: Layouter, place: Place, poly: PolygonData, fr: Front): void {
  const D = fr.depth;
  const W = fr.width;
  const floor = place.floor;
  const alongFront = Math.atan2(fr.ux, -fr.uy);
  const intoRoom = headingOf(fr.ux, fr.uy);
  // A bar along the back.
  modules(out, place, poly, fr, 'counter', D - SIZE.counter[1] / 2 - 0.1, -W / 2 + 0.6, W / 2 - 0.6, false, intoRoom + Math.PI, 4);
  for (let d = 2.2; d <= D - 2.6; d += 3.3) {
    for (let c = -W / 2 + 1.8; c <= W / 2 - 1.8; c += 3.3) {
      if (!within(poly, fr, d, c, false, 2.9, 2.9)) continue;
      const [x, y] = at(fr, d, c);
      if (!out.fits(floor, x, y, alongFront, 1.4, 1.4, false, poly)) continue;
      const chairs: number[] = [];
      for (const [dd, cc] of [[-0.95, 0], [0.95, 0], [0, -0.95], [0, 0.95]] as const) {
        const [cx, cy] = at(fr, d + dd, c + cc);
        chairs.push(cx, cy, Math.atan2(y - cy, x - cx));
      }
      if (!out.reached('lounge', floor, chairs)) continue;
      out.put('lowtable', floor, x, y, alongFront, 0, false);
      out.claim(floor, x, y, alongFront, 1.4, 1.4, true);
      out.group('lounge', floor, place.id, chairs);
    }
  }
  const [x, y] = standingInside(out, floor, poly, fr);
  if (!Number.isNaN(x)) out.spots(place.id, [x, y, intoRoom]);
}

/**
 * Where to stand in a room, on its floor's walking floor: the point of a metre's grid over it
 * nearest its middle; NaN, NaN where none of it is walking floor. A shop, café or lounge with no
 * such point has no spot, and nobody is sent to it (`Terminals`): the map draws a dozen where the
 * walking floor is not.
 */
function standingInside(out: Layouter, floor: number, poly: PolygonData, fr: Front): [number, number] {
  let best: [number, number] = [NaN, NaN];
  let nearest = Infinity;
  for (let d = 0.5; d < fr.depth; d += 1) {
    for (let c = -fr.width / 2 + 0.5; c < fr.width / 2; c += 1) {
      const [x, y] = at(fr, d, c);
      const far = Math.hypot(d - fr.depth / 2, c);
      if (far < nearest && insidePolygon(poly, x, y) && out.withinWalls(x, y) && out.cellAt(floor, x, y) >= 0) [best, nearest] = [[x, y], far];
    }
  }
  return best;
}
