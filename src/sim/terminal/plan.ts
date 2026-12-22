// The terminals as people use them: three walkable floors cut from the building footprints, and
// the places on them that passengers make for.
//
// The map gives the buildings and some of the rooms inside (check-in halls, a few checkpoints,
// claim halls, customs, shops), not a floor plan. So the plan is made from what SFO is like: each
// terminal is a hall along the roadway loop, with check-in on the departures level and baggage
// claim below it, and concourses running out from the hall to the gates. The landside hall is the
// part of a building within reach of the departures road; the rest of the departures level is
// airside. Where check-in is a storey over the gates, as in the International Terminal, the line
// is the building's own walls: a hall without gates is landside, a boarding area airside. A
// concourse's checkpoint is where its walking route from the hall crosses into it.
// Rooms the map does have are used where they are; the rest are placed by those rules.

import { buildCurbDecks, curbDecksOf, type CurbDecks } from '../../shared/curb-decks.ts';
import { buildCurbDoors, indoorCurbWalls, isEntranceVestibule, terminalShellParts, type CurbDoor } from '../../shared/curb-doors.ts';
import { indoorGateWalls } from '../../shared/gate-openings.ts';
import { bridgeLines, DEPARTURES_FLOOR_HEIGHT } from '../../shared/jet-bridge.ts';
import { passengerFloorEvidence } from '../../shared/passenger-floor-evidence.ts';
import { pavingOf, type Paving } from '../../shared/paving.ts';
import { buildingFinder, buildingStoreys, floorsIn, reachesArrivals, storeyFloors, type FloorBits, type StoreyPiece, type Storeys } from '../../shared/storeys.ts';
import { hasTerminal3ClaimLayout, terminal3ClaimEntrance } from '../../shared/terminal3-claim.ts';
import { wayDown } from '../behaviour/walking/ways-down.ts';
import { ClaimAisles } from './claim-aisles.ts';
import { mappedFloors } from './mapped-floors.ts';
import { roadsideGlass, type RoadsideWall } from './roadside.ts';
import { courtyard3 } from '../../shared/courtyard3.ts';
import type { ClosedRoom, IndoorFloor, IndoorWall, Layout, PolygonData } from '../../shared/layout.ts';
import { cutDoorways, pockets } from './doorways.ts';
import { CONFIG } from '../config.ts';
import { DESK_FROM_PASSENGER, insidePolygon, orient, SIZE, withinAny } from './fittings.ts';
import { NavGrid, UNREACHABLE } from '../behaviour/walking/grid.ts';

/** The walkable floors, by index into `grids`. */
export const FLOOR = { arrivals: 0, landside: 1, airside: 2 } as const;
/**
 * Height of each floor above the ground in the domestic terminals, metres: the arrivals level, then
 * the departures level. Each building's own are the plan's `storeys`, and where a floor is, it is
 * the plan's `heightAt` that says how high: nothing else turns a floor into a height.
 */
export const FLOOR_HEIGHT = [0.6, DEPARTURES_FLOOR_HEIGHT, DEPARTURES_FLOOR_HEIGHT] as const;

/** Size of a grid cell, metres. */
const CELL = 2.5;
/**
 * How far a walkable cell's middle keeps from where a road runs through its floor, metres
 * (paving.ts): half a cell. A walker makes for a point up to a metre or so off the middle of the
 * cell it is going to (`People.placeIn`), not past the glass along the floor's edge there
 * (roadside.ts), and the floor drawn under the cells next to the road reaches to that edge.
 */
export const WALK_EDGE = CELL / 2;
/** How far from a walkable cell a point still takes that cell's floor height, metres: a desk, a wall or a doorway's width. */
const HEIGHT_REACH = 8;
/**
 * What a step through a mapped wall adds to the way, in tenths of a cell: going round a wall up
 * to 30 m is shorter. Kept small enough that a long way through many walls drawn without their
 * doors still fits the field's sixteen bits.
 */
export const WALL_THROUGH = 120;

/** The closed rooms that stay closed, by map. */
const STAY_CLOSED = new WeakMap<Layout, ClosedRoom[]>();

/** Each cell's part of the floor: cells that can be walked between share a number. */
function components(grid: NavGrid): Int32Array {
  const label = new Int32Array(grid.count).fill(-1);
  let next = 0;
  for (let c = 0; c < grid.count; c += 1) {
    if (label[c] >= 0) continue;
    const stack = [c];
    label[c] = next;
    while (stack.length) {
      const id = stack.pop()!;
      for (let k = 0; k < 8; k += 1) {
        const n = grid.neighbours[id * 8 + k];
        if (n >= 0 && label[n] < 0) {
          label[n] = next;
          stack.push(n);
        }
      }
    }
    next += 1;
  }
  return label;
}

/** Whether a point is within `reach` of a ring's edges. */
function nearRing(ring: readonly number[], x: number, y: number, reach: number): boolean {
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, dx, dy] = [ring[j], ring[j + 1], ring[i] - ring[j], ring[i + 1] - ring[j + 1]];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(x - ax - dx * t, y - ay - dy * t) <= reach) return true;
  }
  return false;
}
/** How far from where a curb's people come and go its place on its building's floor may be, metres. */
const CURB_REACH = 120;
/** How far into a building from the departures road the landside hall reaches, metres, where check-in and the gates are one slab. */
const HALL_DEPTH = 95;
/** A mapped room this close to where a rule would put something is used instead. */
const SNAP = 70;

export type PlaceKind = 'checkin' | 'checkpoint' | 'exit' | 'down' | 'holdroom' | 'claim' | 'customs' | 'secondary' | 'curb' | 'pickup' | 'airtrain' | 'bart' | 'garage' | 'shop' | 'food' | 'lounge' | 'restroom';

export interface Place {
  id: number;
  kind: PlaceKind;
  name: string;
  floor: number;
  /** A point on the floor: the centre of its cell. */
  x: number;
  y: number;
  cell: number;
  /** Boarding area letter the place serves, or ''. */
  area: string;
  /** Size of the mapped room, square metres; 0 when the place was put there by rule. */
  size: number;
  /** The mapped room, by index into the layout's indoor areas; -1 when the place was put there by rule. */
  room: number;
  /** Direction people face when queuing here, radians from east. */
  heading: number;
  /** A checkpoint's way into its concourse, as the walking grid steps it: an eighth of a turn at a time. */
  wayIn?: number;
}

export interface TerminalPlan {
  /** The walls drawn inside, with the doorways the map leaves out cut in them. */
  walls: IndoorWall[];
  /** Where those doorways were cut: x, y and the floor, in threes. */
  doorways: number[];
  mappedFloors: ReturnType<typeof mappedFloors>;
  grids: NavGrid[];
  claimAisles: ClaimAisles;
  /** Heights of each terminal building's floors above the ground (`Storeys`), by its place in the map's list of buildings. */
  storeys: readonly Storeys[];
  /** The terminal building a point is in, or else the one whose outline is nearest: its place in the map's list. */
  buildingAt(x: number, y: number): number;
  /**
   * By building, whether its arrivals floor is one slab all over it: a storey up, over the roads,
   * in a building with no gates, as the International Terminal's hall's is. Elsewhere that floor is
   * where people walk (src/render/static/arrivals-floor.ts).
   */
  arrivalsSlab: readonly boolean[];
  /** Height above the ground of each walkable cell, metres, by floor and then cell: the storey of the building it is in, or else of the nearest. */
  heights: Float64Array[];
  /** Height of a floor where a point is: of its walkable cell there, or the nearest within a few metres, or else the storey of the building the point is in. */
  heightAt(floor: number, x: number, y: number): number;
  /**
   * Height of a level of the map where a point is: of its floor, the departures level's at
   * check-in's height on the landside and at the gates' beyond (`landside`); the
   * arrivals level's of the nearest walkable cell within a few metres, or else of the building the
   * point is in.
   */
  levelHeightAt(level: IndoorFloor, x: number, y: number): number;
  /**
   * Whether a point of the departures level is on the landside or on the gates' side: within reach
   * of a departures road or beyond it; where check-in is a storey over the gates, as in the
   * International Terminal, all over a hall without gates, and in a boarding area only on a
   * walkway across it (`walkways`).
   */
  landside(x: number, y: number): boolean;
  /**
   * The walkways before security across a boarding area, from a hall with no gates to a terminal
   * beside it, as outlines of x, y pairs: straight strips on the boarding area's gates' floor, so
   * that the level changes at the hall's wall.
   */
  walkways: readonly (readonly number[])[];
  /** The height of each building's departures level, by building: one all over it, check-in's in a hall and the gates' in a boarding area where the two are a storey apart (`landside`). */
  departuresHeights: readonly number[];
  /**
   * The floors a thing standing at (x, y) is in the way on, as bits (1 << floor): on the arrivals
   * floor its own; on check-in or the gates, both where they are one slab and its own alone where
   * check-in is a storey over the gates; a wall of a level, mapped with no floor of its own, on the
   * slab where it is; made for a height, as the glass along a cut is, at that height there
   * (`storeyFloors`, src/shared/storeys.ts). Everything the walkers keep clear of, and everything
   * that holds a line or a fitting up, is filed by it.
   */
  floorsAt(on: number | IndoorFloor, x: number, y: number, height?: number): FloorBits;
  /** A line of x, y pairs standing as `floorsAt` says, cut where the floors it is in the way on change along it. */
  piecesOn(on: number | IndoorFloor, pts: readonly number[], height?: number): StoreyPiece[];
  /** The roads' paving, where it is drawn and driven: no floor is where a road runs through it (src/shared/paving.ts), walked or drawn. */
  paving: Paving;
  /** Terminal sidewalks, center islands and crosswalks derived from the fitted layout. */
  curbDecks: CurbDecks;
  /** Curbside entrance doorways cut in the terminal facades and opened through entrance vestibules. */
  curbDoors: CurbDoor[];
  /** The glass along the floors' edges where a road runs through them (roadside.ts): walkers keep to their side of it. */
  roadside: RoadsideWall[];
  /** The rooms closed to travellers that stay closed: none of them cuts off floor that could be walked to without it. */
  closed: ClosedRoom[];
  places: Place[];
  /** Checkpoint, exit lane and customs of each boarding area; holdroom of each contact stand. */
  checkpoint: Map<string, Place>;
  exit: Map<string, Place>;
  /**
   * Where those leaving the airside by each area's exit come down to the arrivals floor: the exit
   * itself, where the floor they would come down onto there reaches the area's claim halls; else a
   * place of the landside hall beyond the checkpoint, the nearest on foot where it does.
   */
  down: Map<string, Place>;
  /**
   * How someone on the landside floor at a point comes down to the arrivals floor on their way to
   * `goal` there, as those who leave from there by a pick-up do, or go down to a baggage service
   * office: 'here', where they stand, if the floor below there is joined to the goal on foot; else
   * by the way down (`down`) nearest on foot from which it is; else 'none', when there is no way
   * down to it at all. Asked of the floors as furnished, as `field` is.
   */
  downFrom(x: number, y: number, goal: Place): Place | 'here' | 'none';
  customs: Map<string, Place>;
  /** Customs' secondary room beside each hall that takes arrivals from abroad, by the boarding area whose customs it is. */
  secondary: Map<string, Place>;
  holdroom: Map<string, Place>;
  /** Baggage claim by boarding area, for domestic and for international arrivals. */
  claim: Map<string, { domestic: Place; international: Place }>;
  /** Check-in halls by airline code. */
  checkin: Map<string, Place[]>;
  /** Through-tagged bags go back to the airline here, on arrivals outside customs. */
  recheck: Place[];
  /** Ways in and out of the terminals by kind, with the terminal area each is nearest. */
  ways: Place[];
  /**
   * Walking distance field to a place, on its own floor; worked out the first time it is asked for,
   * on the floor as it stands then, and kept. So none is to be asked for while the floors are still
   * being furnished: one asked for before the ropes, furniture and walls are on its floor walks
   * through them (`fields` holds every one kept, by place id, for that to be checked).
   */
  field(place: Place): Uint16Array;
  readonly fields: ReadonlyMap<number, Uint16Array>;
}

type Vec = [number, number];

function centroid(p: PolygonData): Vec {
  let x = 0;
  let y = 0;
  const n = p.outer.length / 2;
  for (let i = 0; i < p.outer.length; i += 2) {
    x += p.outer[i];
    y += p.outer[i + 1];
  }
  return [x / n, y / n];
}

function area(p: PolygonData): number {
  let twice = 0;
  const r = p.outer;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) twice += r[j] * r[i + 1] - r[i] * r[j + 1];
  return Math.abs(twice / 2);
}

/** Distance from a point to the nearest of many segments, with the segments bucketed by place. */
class SegmentIndex {
  private readonly buckets = new Map<number, number[]>();
  private readonly size: number;

  constructor(segments: readonly number[], size: number) {
    this.size = size;
    for (let i = 0; i < segments.length; i += 4) {
      const [x0, y0, x1, y1] = [segments[i], segments[i + 1], segments[i + 2], segments[i + 3]];
      for (let bx = Math.floor(Math.min(x0, x1) / size) - 1; bx <= Math.floor(Math.max(x0, x1) / size) + 1; bx += 1) {
        const base = (bx + 32768) * 65536;
        for (let by = Math.floor(Math.min(y0, y1) / size) - 1; by <= Math.floor(Math.max(y0, y1) / size) + 1; by += 1) {
          const key = base + (by + 32768);
          let list = this.buckets.get(key);
          if (!list) this.buckets.set(key, (list = []));
          list.push(x0, y0, x1, y1);
        }
      }
    }
  }

  /** Distance to the nearest segment, or Infinity beyond one bucket. */
  distance(x: number, y: number): number {
    const list = this.buckets.get((Math.floor(x / this.size) + 32768) * 65536 + (Math.floor(y / this.size) + 32768));
    if (!list) return Infinity;
    let best = Infinity;
    for (let i = 0; i < list.length; i += 4) {
      const dx = list[i + 2] - list[i];
      const dy = list[i + 3] - list[i + 1];
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - list[i]) * dx + (y - list[i + 1]) * dy) / len2));
      const d = Math.hypot(x - (list[i] + dx * t), y - (list[i + 1] + dy * t));
      if (d < best) best = d;
    }
    return best;
  }
}

/** Airline codes for the names of check-in halls on the map. */
const CHECKIN_NAMES: [RegExp, string][] = [
  [/united/i, 'UA'],
  [/american/i, 'AA'],
  [/jetblue/i, 'B6'],
  [/southwest/i, 'WN'],
  [/alaska/i, 'AS'],
  [/delta/i, 'DL'],
];

/**
 * Longest walkway from a station, and from the middle of a garage, to the hall it serves, metres:
 * SFO's BART station is about 100 m from the International Terminal's hall, and the garages'
 * middles up to about 230 m from theirs.
 */
const STATION_WALK = 160;
const GARAGE_WALK = 260;

/** Boarding areas in the order they stand round the ring of terminals, each joined to the next after security. */
const RING = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
/** Longest connector, metres: farther apart than this, two concourses are not joined. */
const CONNECTOR_LONGEST = 900;
/** Longest walkway before security, metres: farther apart than this, a hall and a terminal beyond a boarding area are not joined. */
const WALKWAY_LONGEST = 120;
/** How wide a walkway before security is, metres. */
const WALKWAY_WIDTH = 5;

/**
 * The cells of the shortest walk through `grid` from the nearest of `from` to `to`, in order: none
 * where there is no walk, or it is longer than `longest` metres.
 */
function shortestWalk(grid: NavGrid, from: readonly number[], to: readonly number[], longest: number): number[] {
  const field = grid.field(to);
  let at = -1;
  for (const c of from) if (at < 0 || field[c] < field[at]) at = c;
  if (at < 0 || field[at] === UNREACHABLE || (field[at] / 10) * CELL > longest) return [];
  const walk = [at];
  // Downhill to `to`: every cell short of it has a neighbour nearer.
  for (let guard = 0; field[at] > 0 && guard < 4000; guard += 1) {
    let next = -1;
    for (let k = 0; k < 8; k += 1) {
      const n = grid.neighbours[at * 8 + k];
      if (n >= 0 && (next < 0 || field[n] < field[next])) next = n;
    }
    if (next < 0 || field[next] >= field[at]) break;
    walk.push((at = next));
  }
  return walk;
}

/**
 * The walkways before security, each a straight strip `WALKWAY_WIDTH` wide as an outline of x, y
 * pairs: one from each terminal beside a hall with no gates whose landside is kept from the hall's
 * by a boarding area alone, across the boarding area by the shortest walk through the buildings
 * (`whole`), as SFO's International Terminal's hall and Terminal 1 are joined by a corridor before
 * security beside the one after it, both by Boarding Area A. A terminal the hall touches needs
 * none, and one beyond another terminal is joined through that one.
 */
function landsideWalkways(whole: NavGrid, inHall: (x: number, y: number) => boolean, buildingAt: (x: number, y: number) => number, halls: readonly boolean[], areas: readonly boolean[]): number[][] {
  const building = Int32Array.from({ length: whole.count }, (_, c) => buildingAt(whole.cx[c], whole.cy[c]));
  const hallCells: number[] = [];
  const landsideOf = new Map<number, number[]>();
  for (let c = 0; c < whole.count; c += 1) {
    const b = building[c];
    if (halls[b]) hallCells.push(c);
    else if (!areas[b] && inHall(whole.cx[c], whole.cy[c])) (landsideOf.get(b) ?? landsideOf.set(b, []).get(b)!).push(c);
  }
  const out: number[][] = [];
  if (!hallCells.length) return out;
  for (const [, cells] of [...landsideOf].sort((p, q) => p[0] - q[0])) {
    const walk = shortestWalk(whole, cells, hallCells, WALKWAY_LONGEST);
    const across = walk.slice(1, -1);
    if (!across.length || !across.every((c) => areas[building[c]])) continue;
    // From the walk's first cell, in the terminal, to its last, in the hall.
    const [ax, ay, bx, by] = [whole.cx[walk[0]], whole.cy[walk[0]], whole.cx[walk[walk.length - 1]], whole.cy[walk[walk.length - 1]]];
    const length = Math.hypot(bx - ax, by - ay);
    const [nx, ny] = [((ay - by) / length) * (WALKWAY_WIDTH / 2), ((bx - ax) / length) * (WALKWAY_WIDTH / 2)];
    out.push([ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny]);
  }
  return out;
}

/**
 * Cells of `whole` (the terminals with no landside or airside) on the ways after security from
 * each concourse to the next round the ring, as SFO's terminals are joined: the shortest walk
 * through the buildings from one concourse's ground to the next one's, three cells wide. The
 * concourses alone, cut off from the halls along the road, are islands; these join them up.
 */
function postSecurityConnectors(whole: NavGrid, airside: NavGrid, doorsByArea: ReadonlyMap<string, Vec[]>): Set<number> {
  const cells = new Set<number>();
  /** Join two pieces of ground, as cells of the whole buildings, by the shortest walk between them, if it is short enough, with the cells either side. */
  const join = (from: readonly number[], to: readonly number[]): void => {
    const walk = shortestWalk(whole, from, to, CONNECTOR_LONGEST);
    for (const at of walk.slice(0, -1)) {
      cells.add(at);
      for (let k = 0; k < 8; k += 1) if (whole.neighbours[at * 8 + k] >= 0) cells.add(whole.neighbours[at * 8 + k]);
    }
  };
  // Each concourse's ground after security comes in one piece or more, each with some of its gates.
  const seen = new Int32Array(airside.count).fill(-1);
  const ground = new Map<string, number[]>();
  for (const letter of RING) {
    const pieces: { gates: number; cells: number[] }[] = [];
    for (const [x, y] of doorsByArea.get(letter) ?? []) {
      const seed = airside.nearestCell(x, y, 40);
      if (seed < 0) continue;
      if (seen[seed] >= 0) {
        const piece = pieces.find((p) => p.cells[0] === seen[seed]);
        if (piece) piece.gates += 1;
        continue;
      }
      const queue = [seed];
      seen[seed] = seed;
      for (let i = 0; i < queue.length; i += 1) {
        for (let k = 0; k < 8; k += 1) {
          const n = airside.neighbours[queue[i] * 8 + k];
          if (n >= 0 && seen[n] < 0) {
            seen[n] = seed;
            queue.push(n);
          }
        }
      }
      pieces.push({ gates: 1, cells: queue });
    }
    if (!pieces.length) continue;
    const inWhole = (piece: { cells: number[] }): number[] => piece.cells.map((id) => whole.cellAt(airside.cx[id], airside.cy[id])).filter((c) => c >= 0);
    // The pieces of one concourse are joined to the one with most gates.
    pieces.sort((p, q) => q.gates - p.gates);
    const main = inWhole(pieces[0]);
    for (const piece of pieces.slice(1)) join(inWhole(piece), main);
    ground.set(letter, pieces.flatMap(inWhole));
  }
  for (let i = 0; i + 1 < RING.length; i += 1) {
    const from = ground.get(RING[i]);
    const to = ground.get(RING[i + 1]);
    if (from && to) join(from, to);
  }
  return cells;
}

/**
 * Of the four ways the walls within `reach` of a point mostly run (their lengths weighing in, each
 * way and the three square to it one way), the one nearest `heading`; `heading` itself where no
 * wall is near.
 */
export function squaredTo(heading: number, x: number, y: number, polylines: readonly (readonly number[])[], reach = 40): number {
  let c = 0;
  let s = 0;
  for (const pts of polylines) {
    for (let i = 2; i + 1 < pts.length; i += 2) {
      const [x0, y0, x1, y1] = [pts[i - 2], pts[i - 1], pts[i], pts[i + 1]];
      if (Math.hypot((x0 + x1) / 2 - x, (y0 + y1) / 2 - y) > reach) continue;
      const a = Math.atan2(y1 - y0, x1 - x0);
      const len = Math.hypot(x1 - x0, y1 - y0);
      c += len * Math.cos(4 * a);
      s += len * Math.sin(4 * a);
    }
  }
  if (Math.hypot(c, s) < 1e-6) return heading;
  const base = Math.atan2(s, c) / 4;
  let best = base;
  for (let k = 1; k < 4; k += 1) if (Math.cos(base + (k * Math.PI) / 2 - heading) > Math.cos(best - heading)) best = base + (k * Math.PI) / 2;
  return best;
}

/**
 * The way out through a gate's door, square to the wall the map draws it in: the nearest edge of a
 * building's outline within `reach` metres, turned to the side no building is on, or where that is
 * not plain, to the side nearer `toward`; `toward` itself where no edge is near. Not the way the
 * parked aircraft points: the stands fan out at the ends of the piers and stand at angles along
 * them, and gates laid out by them had their lines at up to 90° to the wall, a quarter of them more
 * than 30°, and at the ends of the piers running into the next gate's (3 December).
 */
export function doorFacing(polys: readonly PolygonData[], x: number, y: number, toward: number, reach = 6): number {
  let [least, nx, ny] = [reach, NaN, NaN];
  for (const poly of polys) {
    for (const ring of [poly.outer, ...(poly.holes ?? [])]) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const [ax, ay, dx, dy] = [ring[j], ring[j + 1], ring[i] - ring[j], ring[i + 1] - ring[j + 1]];
        const l2 = dx * dx + dy * dy;
        if (l2 < 1e-9) continue;
        const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
        const d = Math.hypot(x - ax - u * dx, y - ay - u * dy);
        if (d < least) [least, nx, ny] = [d, -dy / Math.sqrt(l2), dx / Math.sqrt(l2)];
      }
    }
  }
  if (Number.isNaN(nx)) return toward;
  const inside = (px: number, py: number): boolean => polys.some((p) => insidePolygon(p, px, py));
  const [ahead, behind] = [inside(x + nx * 1.5, y + ny * 1.5), inside(x - nx * 1.5, y - ny * 1.5)];
  const out = ahead !== behind ? (ahead ? -1 : 1) : nx * Math.cos(toward) + ny * Math.sin(toward) < 0 ? -1 : 1;
  return Math.atan2(ny * out, nx * out);
}

/** The pockets each floor leaves out and the inside walls with their doorways cut, worked out once for each map. */
interface FloorShape {
  /** Grid positions (row * cols + col) of each floor left out. */
  pockets: Set<number>[];
  /** The walls as the plan has them; null for the walls as the map draws them. */
  walls: IndoorWall[] | null;
  /** Where each doorway was cut: x, y and the floor's grid, in threes. */
  doors: number[];
}
const SHAPES = new WeakMap<Layout, FloorShape>();
/** The glass along the floors' edges where a road runs through them, by map. */
const GLASS = new WeakMap<Layout, RoadsideWall[]>();
/** The walkways before security across the boarding areas, by map. */
const WALKWAYS = new WeakMap<Layout, number[][]>();

export function buildTerminalPlan(layout: Layout, airlines: readonly { code: string; areas: readonly string[]; internationalAreas: readonly string[] }[] = []): TerminalPlan {
  // Build the layout's shared floor geometry once per call, avoiding three redundant builds on cold start.
  const base = prepareFloors(layout);
  let shape = SHAPES.get(layout);
  if (!shape) {
    // The floors as drawn, and the places on them: the pockets are the walled-off pieces with
    // none of them in. Then the floors without the pockets, and the doorways their walls need.
    const drawn = planOf(layout, [], null, shapeFloors(base, null));
    const pocketsLeft = pockets(drawn.grids, drawn.grids.map((_, floor) => drawn.places.filter((p) => p.floor === floor).map((p) => p.cell)));
    const bare = shapeFloors(base, { pockets: pocketsLeft, walls: null, doors: [] });
    // Each wall cut where the floors it stands in change along it, as across the hall's landside line.
    const pieces = bare.walls.flatMap((w) => bare.storeyed.piecesOn(w.floor, w.pts).map((piece) => ({ floor: w.floor, pts: piece.pts })));
    // Inside a post-security connector the two floor masks overlap. A
    // concession can have a second wall behind an opening, as at E2 by
    // Sankaku. Prefer an opening between two public cells there.
    const counters = withinAny(drawn.places.filter(p => p.floor === FLOOR.airside && p.room >= 0 &&
      (p.kind === 'food' || p.kind === 'shop')).map(p => layout.terminals.areas[p.room].poly));
    const cut = cutDoorways(bare.grids, pieces, (floor, x, y) => floorsIn(bare.storeyed.floorsAt(floor, x, y)), WALL_THROUGH,
      (floor, ax, ay, bx, by) => floor !== FLOOR.airside || !bare.landside(ax, ay) || !bare.landside(bx, by) ||
        (!counters(ax, ay) && !counters(bx, by)));
    shape = { pockets: pocketsLeft, walls: cut.walls, doors: cut.doors };
    SHAPES.set(layout, shape);
    // Reuse `bare.grids` directly (same cells, pockets already removed) with `cut.walls` applied cleanly.
    for (const grid of bare.grids) grid.through.fill(0);
    for (const w of cut.walls) {
      for (const piece of bare.storeyed.piecesOn(w.floor, w.pts)) {
        for (const floor of floorsIn(piece.floors)) for (let i = 2; i < piece.pts.length; i += 2) bare.grids[floor].addWall(piece.pts[i - 2], piece.pts[i - 1], piece.pts[i], piece.pts[i + 1], WALL_THROUGH);
      }
    }
    return planOf(layout, airlines, shape, { ...bare, walls: cut.walls });
  }
  return planOf(layout, airlines, shape, shapeFloors(base, shape));
}

/** The mapped restrooms whose floor the map shows, by room, with where they are. */
function mappedRestrooms(layout: Layout, places: Place[], evidence: ReturnType<typeof passengerFloorEvidence>) {
  return [...mappedFloors(layout.terminals, places, evidence).restrooms].sort((a, b) => a[0] - b[0]);
}

/** Layout-dependent floor geometry before pockets and wall costs are applied. */
function floorLocations(layout: Layout) {
  const buildings = layout.terminals.buildings.map((b) => b.poly);
  // The departures road along the front of every hall.
  const segments: number[] = [];
  for (const e of layout.roads.edges) {
    if (e.name !== 'Departures') continue;
    // Where the map draws it, not where its lanes have been put: the hall does not move with them.
    const pts = (e.mapped ?? e).pts;
    for (let i = 3; i < pts.length; i += 3) segments.push(pts[i - 3], pts[i - 2], pts[i], pts[i + 1]);
  }
  const road = new SegmentIndex(segments, HALL_DEPTH);
  // Each floor's height by building, as mapped.
  const storeysOf = buildingStoreys(layout.terminals.buildings);
  // The building a point is in, kept for the last point asked about: the storey, the side of the
  // checkpoints and whether a road runs through the floor are each asked of every cell in turn.
  const findBuilding = buildingFinder(buildings);
  let [lastX, lastY, lastAt] = [NaN, NaN, -1];
  const buildingAt = (x: number, y: number): number => {
    if (x !== lastX || y !== lastY) [lastX, lastY, lastAt] = [x, y, findBuilding(x, y)];
    return lastAt;
  };
  const doors = layout.airfield.stands.filter((s) => s.contact && s.door).map((s) => s.door!);
  const gated = new Set(doors.map(([x, y]) => buildingAt(x, y)));
  // The departures level is check-in's within reach of a departures road, and the gates' beyond.
  // Where the two are at different heights, as in the International Terminal, the level changes at
  // the building's own walls, where its checkpoints are: a hall without gates is check-in's all
  // over, and a boarding area the gates'. Cut at the road's reach instead, until 6 December, the
  // step ran across the hall's ends on the slant, in half-metre squares, under rooms and walls.
  const split = storeysOf.map((s) => s[FLOOR.landside] !== s[FLOOR.airside]);
  const inHall = (x: number, y: number): boolean => {
    const i = buildingAt(x, y);
    return split[i] === true ? !gated.has(i) : road.distance(x, y) < HALL_DEPTH;
  };
  const departuresHeights = storeysOf.map((s, i) => s[split[i] && !gated.has(i) ? FLOOR.landside : FLOOR.airside]);
  const withWalkways = (walkways: readonly (readonly number[])[]) => {
    const onWalkway = withinAny(walkways.map((outer) => ({ outer: [...outer] })));
    const landside = (x: number, y: number): boolean => inHall(x, y) || onWalkway(x, y);
    // Each floor where it is: as high as that floor of the building a point is in, or of the nearest;
    // on a walkway across a boarding area, which has no check-in of its own, the landside is on the
    // gates' floor, as the arrivals floor there is: the hall's arrivals and Terminal 1's departures,
    // SFO's Level 2 both, are joined along it.
    const walkwayStoreys = storeysOf.map((s): Storeys => [s[FLOOR.arrivals], s[FLOOR.airside], s[FLOOR.airside]]);
    const storeyAt = (x: number, y: number): Storeys => {
      const i = buildingAt(x, y);
      return (split[i] && gated.has(i) && onWalkway(x, y) ? walkwayStoreys[i] : storeysOf[i]) ?? FLOOR_HEIGHT;
    };
    return { landside, storeyAt };
  };
  return { buildings, doors, gated, split, storeysOf, departuresHeights, inHall, buildingAt, withWalkways };
}

function prepareFloors(layout: Layout) {
  const { buildings, doors, gated, split, storeysOf, departuresHeights, inHall, buildingAt, withWalkways } = floorLocations(layout);
  // Courtyard 3 is a departures-level gallery, mapped separately from the two terminal shells.
  // Only passengers already on the gate side may use its floor outside those shells.
  const gallery = courtyard3(layout.terminals);
  const departures = gallery ? [...buildings, gallery] : buildings;
  const whole = new NavGrid(departures, CELL, CONFIG.walking.way);
  // The same for every plan of a map: found for its first.
  const walkways = WALKWAYS.get(layout) ?? landsideWalkways(whole, inHall, buildingAt, split.map((s, i) => s && !gated.has(i)), split.map((s, i) => s && gated.has(i)));
  WALKWAYS.set(layout, walkways);
  const { landside, storeyAt } = withWalkways(walkways);
  const claimAisles = new ClaimAisles(layout.terminals);
  const floorEvidence = passengerFloorEvidence(layout.terminals);
  const sterile = floorEvidence.publicArrivalAreas.filter(
    (a) => a.kind === 'corridor' && (a.name === 'Sterile corridor A' || a.name === 'Sterile corridor G'),
  );
  // International customs / FIS halls (Primary queueing, Primary screening, CBP Coordination Center,
  // Secondary) sit on Level 2 (arrivals), directly below Boarding Areas A & G's departures concourses.
  const fis = layout.terminals.areas.filter((a) => a.kind === 'customs');
  const halls = [
    ...floorEvidence.publicArrivalAreas.filter((a) => a.kind === 'hall' || a.kind === 'claim'),
    ...sterile,
    ...fis,
  ].map((a) => a.poly);
  const withinHall = withinAny(halls);
  // The arrivals floor is in the buildings that reach down to it, and the halls.
  const floorPolygons = [[...buildings.filter((_, i) => reachesArrivals(layout.terminals.buildings[i], storeysOf[i])), ...halls], buildings, departures];
  // And none of it where a road runs through it: where the paving under it leaves no room for a
  // vehicle, or the deck over it no headroom (paving.ts). The tops of the two ramps that climb
  // under the International Terminal's hall, the airside roads across the domestic ground floors
  // and the outer edge of the domestic departures roads under their check-in floors.
  const paving = pavingOf(layout.roads.edges);
  const curbDecks = curbDecksOf(layout, paving);
  const shellParts = terminalShellParts(layout);
  const curbDoors = buildCurbDoors(layout, curbDecks, shellParts, paving);
  // Building-side entrance vestibules and indoor wall cuts follow the map's road lines rather than
  // where `fitRoads` shifts lane paint, so the building's indoor plan does not move with the lanes.
  const mappedRoads = layout.roads.edges.map((e) => (e.mapped ? { ...e, pts: e.mapped.pts, mapped: undefined } : e));
  const mappedPaving = pavingOf(mappedRoads);
  const mappedLayout = { roads: { ...layout.roads, edges: mappedRoads }, terminals: layout.terminals };
  const mappedCurbDecks = buildCurbDecks(mappedRoads, layout.terminals.buildings, mappedPaving);
  const buildingDoors = buildCurbDoors(mappedLayout, mappedCurbDecks, shellParts, mappedPaving);
  const clear = (floor: number) => (x: number, y: number): boolean => paving.clear(x, y, storeyAt(x, y)[floor], WALK_EDGE);
  const clearOf = [clear(FLOOR.arrivals), clear(FLOOR.landside), clear(FLOOR.airside)];
  const doorsByArea = new Map<string, Vec[]>();
  for (const s of layout.airfield.stands) {
    if (!s.contact || !s.door || !/^[A-G]$/.test(s.area)) continue;
    const list = doorsByArea.get(s.area) ?? [];
    list.push(s.door);
    doorsByArea.set(s.area, list);
  }
  const connectors = postSecurityConnectors(whole, new NavGrid(departures, CELL, CONFIG.walking.way, (x, y) => !landside(x, y)), doorsByArea);
  // The floors people walk: the halls as mapped, without the rooms closed to travellers in them.
  // A closed room at a gate's door is open after all, and so is one whose closing would split
  // floor that could be walked across without it, as a corridor mapped as a room would.
  const arrivalsFloor = (x: number, y: number): boolean => (landside(x, y) || withinHall(x, y)) && claimAisles.clear(x, y, x, y);
  const keep = [
    (x: number, y: number): boolean => arrivalsFloor(x, y) && clearOf[FLOOR.arrivals](x, y),
    (x: number, y: number): boolean => landside(x, y) && clearOf[FLOOR.landside](x, y),
    (x: number, y: number): boolean => (!landside(x, y) || connectors.has(whole.cellAt(x, y))) && clearOf[FLOOR.airside](x, y),
  ];
  const floorOf = (floor: number): IndoorFloor => (floor === FLOOR.arrivals ? 'arrivals' : 'departures');
  // A building whose arrivals floor is a storey up, over the roads, and that has no gates is a
  // slab all over at that floor, as the International Terminal's hall is; in a boarding area that
  // floor is the gates', and its arrivals are only where they walk.
  const arrivalsSlab = storeysOf.map((s, i) => s[FLOOR.arrivals] > FLOOR_HEIGHT[FLOOR.arrivals] && !gated.has(i));
  const known = STAY_CLOSED.get(layout);
  const ringBox = (ring: readonly number[]): [number, number, number, number] => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      const rx = ring[i], ry = ring[i + 1];
      if (rx < x0) x0 = rx;
      if (rx > x1) x1 = rx;
      if (ry < y0) y0 = ry;
      if (ry > y1) y1 = ry;
    }
    return [x0, y0, x1, y1];
  };
  const roomBox = new Map<ClosedRoom, [number, number, number, number]>();
  const boxOf = (r: ClosedRoom): [number, number, number, number] => {
    let b = roomBox.get(r);
    if (!b) roomBox.set(r, (b = ringBox(r.poly.outer)));
    return b;
  };
  let closed = known ?? (layout.terminals.closed ?? []).filter((r) => {
    if (isEntranceVestibule(r, buildingDoors)) return false;
    const [x0, y0, x1, y1] = boxOf(r);
    return !doors.some(([x, y]) => x >= x0 - 6 && x <= x1 + 6 && y >= y0 - 6 && y <= y1 + 6 && (insidePolygon(r.poly, x, y) || nearRing(r.poly.outer, x, y, 6)));
  });
  // Which stay closed is the same for every simulation of a map: worked out for its first.
  // Build each floor's open grid once and filter only floors whose closed rooms changed since the last round.
  const openGrids = !known ? [FLOOR.arrivals, FLOOR.landside, FLOOR.airside].map((floor) => new NavGrid(floorPolygons[floor], CELL, CONFIG.walking.way, keep[floor])) : null;
  const openComps = openGrids ? openGrids.map((g) => components(g)) : null;
  const roundGrids: NavGrid[] = [];
  const dirty = [true, true, true];
  let cleanGrids: NavGrid[] | null = null;
  for (let round = 0; round < 6 && !known; round += 1) {
    const reopen = new Set<ClosedRoom>();
    for (const floor of [FLOOR.arrivals, FLOOR.landside, FLOOR.airside]) {
      if (!dirty[floor]) continue;
      dirty[floor] = false;
      const rooms = closed.filter((r) => r.floor === floorOf(floor));
      const inRoom = withinAny(rooms.map((r) => r.poly));
      const open = openGrids![floor];
      const grid = open.subset((x, y) => !inRoom(x, y));
      roundGrids[floor] = grid;
      const was = openComps![floor];
      const is = components(grid);
      // Within each stretch of floor that was one, the parts it now falls into, by size.
      const parts = new Map<number, Map<number, number>>();
      for (let c = 0; c < grid.count; c += 1) {
        const before = was[open.cellAt(grid.cx[c], grid.cy[c])];
        const m = parts.get(before) ?? parts.set(before, new Map()).get(before)!;
        m.set(is[c], (m.get(is[c]) ?? 0) + 1);
      }
      const biggestOf = new Map<number, number>();
      for (const [before, m] of parts) {
        if (m.size < 2) continue;
        let top = -1, topCount = -1;
        for (const [comp, n] of m) if (n > topCount) [top, topCount] = [comp, n];
        biggestOf.set(before, top);
      }
      if (!biggestOf.size) continue;
      const reach = CELL * 1.5;
      const boxes = rooms.map(boxOf);
      for (let c = 0; c < grid.count; c += 1) {
        const biggest = biggestOf.get(was[open.cellAt(grid.cx[c], grid.cy[c])]);
        if (biggest === undefined || is[c] === biggest) continue;
        const cx = grid.cx[c], cy = grid.cy[c];
        // Cut off from the rest of what it was part of: open the closed rooms beside it.
        for (let i = 0; i < rooms.length; i += 1) {
          const b = boxes[i];
          if (cx < b[0] - reach || cx > b[2] + reach || cy < b[1] - reach || cy > b[3] + reach) continue;
          if (nearRing(rooms[i].poly.outer, cx, cy, reach)) reopen.add(rooms[i]);
        }
      }
    }
    if (!reopen.size) {
      cleanGrids = roundGrids;
      break;
    }
    for (const r of reopen) {
      if (r.floor === 'arrivals') dirty[FLOOR.arrivals] = true;
      else {
        dirty[FLOOR.landside] = true;
        dirty[FLOOR.airside] = true;
      }
    }
    closed = closed.filter((r) => !reopen.has(r));
  }
  STAY_CLOSED.set(layout, closed);
  const inClosed = [FLOOR.arrivals, FLOOR.landside, FLOOR.airside].map((floor) => withinAny(closed.filter((r) => r.floor === floorOf(floor)).map((r) => r.poly)));
  if (!cleanGrids && openGrids) cleanGrids = [FLOOR.arrivals, FLOOR.landside, FLOOR.airside].map((floor) => openGrids[floor].subset((x, y) => !inClosed[floor](x, y)));
  // The walls drawn inside, with their doorways: a step across one costs a long way round, on the
  // floors of the slab it stands on.
  const storeyed = storeyFloors(storeyAt, landside);
  const drawn = indoorCurbWalls(
    indoorGateWalls(layout.terminals.walls ?? [], bridgeLines(layout).map((line) => line.threshold)),
    buildingDoors,
  );
  // The glass along the floors' edges where a road runs through them: the arrivals floor in the
  // halls and on the landside, and all over a building where it is a slab; the departures level
  // all over each building.
  const distinct = (floors: number[]): number[] => [...new Set(storeysOf.flatMap((s) => floors.map((f) => s[f])))];
  const arrivalsDrawn = (x: number, y: number): boolean => arrivalsSlab[buildingAt(x, y)] === true || arrivalsFloor(x, y);
  // The same for every plan of a map, whatever its floors' shape: made for its first.
  const roadside = GLASS.get(layout) ?? roadsideGlass(paving, [
    { floor: 'arrivals', outlines: floorPolygons[FLOOR.arrivals], heights: distinct([FLOOR.arrivals]), heightAt: (x, y) => storeyAt(x, y)[FLOOR.arrivals], floorAt: arrivalsDrawn },
    { floor: 'departures', outlines: departures, heights: distinct([FLOOR.landside, FLOOR.airside]), heightAt: (x, y) => storeyAt(x, y)[landside(x, y) ? FLOOR.landside : FLOOR.airside], floorAt: () => true },
  ]);
  GLASS.set(layout, roadside);
  return { buildings, landside, inHall, walkways, departuresHeights, claimAisles, floorEvidence, whole, doorsByArea, closed, floorPolygons, keep, inClosed, cleanGrids, drawn, storeysOf, buildingAt, storeyAt, storeyed, paving, curbDecks, curbDoors, roadside, arrivalsSlab };
}

/** The walkable floors of the terminals, shaped by `shape`, with the walls in them. */
function shapeFloors(base: ReturnType<typeof prepareFloors>, shape: FloorShape | null) {
  const { floorPolygons, keep, inClosed, cleanGrids, storeyed, drawn } = base;
  const grids: NavGrid[] = [];
  for (const floor of [FLOOR.arrivals, FLOOR.landside, FLOOR.airside]) {
    grids[floor] = cleanGrids
      ? cleanGrids[floor].subset(undefined, shape?.pockets[floor])
      : new NavGrid(floorPolygons[floor], CELL, CONFIG.walking.way, (x, y) => keep[floor](x, y) && !inClosed[floor](x, y), shape?.pockets[floor]);
  }
  const walls = shape?.walls ?? drawn;
  for (const w of walls) {
    for (const piece of storeyed.piecesOn(w.floor, w.pts)) {
      for (const floor of floorsIn(piece.floors)) for (let i = 2; i < piece.pts.length; i += 2) grids[floor].addWall(piece.pts[i - 2], piece.pts[i - 1], piece.pts[i], piece.pts[i + 1], WALL_THROUGH);
    }
  }
  return { ...base, grids, walls };
}

/** Of a grid's cells whose middles are in an outline, the one nearest a point; -1 where none is. */
function cellInside(grid: NavGrid, poly: PolygonData, x: number, y: number): number {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < poly.outer.length; i += 2) {
    [x0, x1] = [Math.min(x0, poly.outer[i]), Math.max(x1, poly.outer[i])];
    [y0, y1] = [Math.min(y0, poly.outer[i + 1]), Math.max(y1, poly.outer[i + 1])];
  }
  let [best, nearest] = [-1, Infinity];
  for (let r = Math.max(0, Math.floor((y0 - grid.y0) / grid.cell)); r <= Math.min(grid.rows - 1, Math.floor((y1 - grid.y0) / grid.cell)); r += 1) {
    for (let c = Math.max(0, Math.floor((x0 - grid.x0) / grid.cell)); c <= Math.min(grid.cols - 1, Math.floor((x1 - grid.x0) / grid.cell)); c += 1) {
      const id = grid.index[r * grid.cols + c];
      if (id < 0 || !insidePolygon(poly, grid.cx[id], grid.cy[id])) continue;
      const far = Math.hypot(grid.cx[id] - x, grid.cy[id] - y);
      if (far < nearest) [best, nearest] = [id, far];
    }
  }
  return best;
}

/** The plan of the terminals: the floors, shaped as `shape` says, and the places on them. */
function planOf(layout: Layout, airlines: readonly { code: string; areas: readonly string[]; internationalAreas: readonly string[] }[], shape: FloorShape | null, floors: ReturnType<typeof shapeFloors>): TerminalPlan {
  const { buildings, landside, inHall, walkways, departuresHeights, claimAisles, floorEvidence, whole, doorsByArea, closed, grids, walls, drawn, storeysOf, buildingAt, storeyAt, storeyed, paving, curbDecks, curbDoors, roadside, arrivalsSlab } = floors;
  // A walkable cell is as high as that floor of the building it is in, or of the nearest.
  const cellBuilding = grids.map((grid) => Int32Array.from({ length: grid.count }, (_, c) => buildingAt(grid.cx[c], grid.cy[c])));
  const heights = grids.map((grid, floor) => Float64Array.from({ length: grid.count }, (_, c) => storeyAt(grid.cx[c], grid.cy[c])[floor]));
  const places: Place[] = [];
  const add = (kind: PlaceKind, name: string, floor: number, x: number, y: number, extra: Partial<Place> = {}): Place | null => {
    const grid = grids[floor];
    const cell = grid.nearestCell(x, y, 60);
    if (cell < 0) return null;
    const place: Place = { id: places.length, kind, name, floor, x: grid.cx[cell], y: grid.cy[cell], cell, area: '', size: 0, room: -1, heading: 0, ...extra };
    places.push(place);
    return place;
  };

  // ---- concourses: where each boarding area's route from its hall crosses into it --------------
  const securityRooms = layout.terminals.areas.flatMap((a, room) => (a.kind === 'security' ? [{ at: centroid(a.poly), size: area(a.poly), room }] : []));
  const checkpoint = new Map<string, Place>();
  const exit = new Map<string, Place>();
  for (const [letter, doors] of [...doorsByArea.entries()].sort()) {
    const goals = doors.map(([x, y]) => whole.nearestCell(x, y, 40)).filter((c) => c >= 0);
    const toGates = whole.field(goals);
    // The landside cell next to an airside cell that is nearest these gates on foot: in a hall, as
    // a walkway is a corridor, with no room for a checkpoint.
    let best = -1;
    let bestCost = UNREACHABLE;
    let into: Vec = [0, 0];
    for (let id = 0; id < whole.count; id += 1) {
      const x = whole.cx[id];
      const y = whole.cy[id];
      if (toGates[id] >= bestCost || !inHall(x, y)) continue;
      for (let k = 0; k < 8; k += 1) {
        const n = whole.neighbours[id * 8 + k];
        if (n < 0 || landside(whole.cx[n], whole.cy[n])) continue;
        best = id;
        bestCost = toGates[id];
        into = [whole.cx[n] - x, whole.cy[n] - y];
        break;
      }
    }
    if (best < 0) continue;
    let [x, y] = [whole.cx[best], whole.cy[best]];
    let size = 0;
    let room = -1;
    // A mapped checkpoint nearby is the real one.
    const mapped = securityRooms.filter((r) => Math.hypot(r.at[0] - x, r.at[1] - y) < SNAP).sort((a, b) => Math.hypot(a.at[0] - x, a.at[1] - y) - Math.hypot(b.at[0] - x, b.at[1] - y))[0];
    if (mapped) {
      [x, y] = mapped.at;
      size = mapped.size;
      room = mapped.room;
    }
    // Two concourses entered from one spot share a checkpoint.
    const shared = [...checkpoint.values()].find((c) => Math.hypot(c.x - x, c.y - y) < 30);
    // The way in is a step on the walking grid, an eighth of a turn at a time, which need not be
    // the way the building runs: the lanes are squared up to the walls around them.
    const wayIn = Math.atan2(into[1], into[0]);
    const heading = squaredTo(wayIn, x, y, [...drawn.filter((w) => w.floor === 'departures').map((w) => w.pts), ...buildings.map((b) => [...b.outer, b.outer[0], b.outer[1]])]);
    const cp = shared ?? add('checkpoint', `Checkpoint ${letter}`, FLOOR.landside, x, y, { area: letter, size, room, heading, wayIn });
    if (!cp) continue;
    if (shared) cp.name += `/${letter}`;
    checkpoint.set(letter, cp);
    const out = add('exit', `Exit ${letter}`, FLOOR.airside, x + into[0] * 4, y + into[1] * 4, { area: letter, heading: heading + Math.PI });
    if (out) exit.set(letter, out);
  }

  // ---- holdrooms: inside the concourse at each gate's door ------------------------------------
  const holdroom = new Map<string, Place>();
  for (const s of layout.airfield.stands) {
    if (!s.contact || !s.door) continue;
    // People boarding face the jet bridge: out of the door, square to the wall it is in, toward the
    // aircraft, whose nose points back at the terminal.
    const place = add('holdroom', `Gate ${s.id}`, FLOOR.airside, s.door[0], s.door[1], { area: s.area, heading: doorFacing(buildings, s.door[0], s.door[1], s.heading + Math.PI) });
    if (place) holdroom.set(s.id, place);
  }

  // ---- customs, for arrivals at the international gates ----------------------------------------
  const customs = new Map<string, Place>();
  layout.terminals.areas.forEach((a, room) => {
    const m = a.kind === 'customs' && a.name ? /Primary screening ([A-G])/i.exec(a.name) : null;
    if (!m) return;
    const [x, y] = centroid(a.poly);
    const place = add('customs', `Customs ${m[1]}`, FLOOR.arrivals, x, y, { area: m[1], size: area(a.poly), room });
    if (place) customs.set(m[1], place);
  });

  // ---- baggage claim -------------------------------------------------------------------------
  const claimRooms = layout.terminals.areas
    .flatMap((a, room) => {
      if (a.kind !== 'claim') return [];
      const [x, y] = centroid(a.poly);
      return [add('claim', a.name ?? 'Baggage claim', FLOOR.arrivals, x, y, { size: area(a.poly), room })];
    })
    .filter((p): p is Place => p !== null);
  // ---- check-in: named halls for the airlines that have them, the nearest hall for the rest ----
  const checkinRooms = layout.terminals.areas
    .flatMap((a, room) => {
      if (a.kind !== 'checkin' || /re-check/i.test(a.name ?? '')) return [];
      const [x, y] = centroid(a.poly);
      const place = add('checkin', a.name ?? 'Check-in', FLOOR.landside, x, y, { size: area(a.poly), room });
      return [place && { place, code: CHECKIN_NAMES.find(([re]) => re.test(a.name ?? ''))?.[1] ?? '' }];
    })
    .filter((p): p is { place: Place; code: string } => p !== null);
  const checkin = new Map<string, Place[]>();
  for (const airline of airlines) {
    // Every hall named for the airline: a big carrier has several.
    const own = checkinRooms.filter((r) => r.code === airline.code).map((r) => r.place);
    if (own.length) {
      checkin.set(airline.code, own);
      continue;
    }
    // Otherwise the two unnamed halls nearest the checkpoint of the airline's first boarding area.
    const cp = checkpoint.get(airline.internationalAreas[0] ?? '') ?? checkpoint.get(airline.areas[0] ?? '');
    if (!cp) continue;
    const near = checkinRooms
      .filter((r) => !r.code && Math.hypot(r.place.x - cp.x, r.place.y - cp.y) < 400)
      .sort((a, b) => Math.hypot(a.place.x - cp.x, a.place.y - cp.y) - Math.hypot(b.place.x - cp.x, b.place.y - cp.y))
      .slice(0, 2)
      .map((r) => r.place);
    if (near.length) checkin.set(airline.code, near);
    else {
      const made = add('checkin', `${airline.code} check-in`, FLOOR.landside, cp.x - Math.cos(cp.heading) * 40, cp.y - Math.sin(cp.heading) * 40, { area: cp.area });
      if (made) checkin.set(airline.code, [made]);
    }
  }

  // ---- ways in and out ---------------------------------------------------------------------
  const ways: Place[] = [];
  const pushWay = (place: Place | null): void => {
    if (place) ways.push(place);
  };
  // The curbs, as the layout has them (curbs.ts): each one's people come and go on the floor it
  // serves of the building it serves, where it is nearest them.
  for (const e of layout.roads.edges) {
    const curb = e.curb;
    if (!curb) continue;
    const floor = curb.floor === 'departures' ? FLOOR.landside : FLOOR.arrivals;
    const grid = grids[floor];
    const [x, y] = curb.at;
    let cell = grid.nearestCell(x, y, 60);
    if (cell < 0 || cellBuilding[floor][cell] !== curb.building) {
      cell = -1;
      let least = CURB_REACH;
      for (let c = 0; c < grid.count; c += 1) {
        const d = Math.hypot(grid.cx[c] - x, grid.cy[c] - y);
        if (cellBuilding[floor][c] === curb.building && d < least) [cell, least] = [c, d];
      }
    }
    if (cell >= 0) pushWay(add(curb.floor === 'departures' ? 'curb' : 'pickup', curb.floor === 'departures' ? 'Departures curb' : 'Arrivals curb', floor, grid.cx[cell], grid.cy[cell]));
  }
  // Stations and garages stand apart from the halls, joined to them by walkways and skybridges:
  // people from them come in where the walkway meets the nearest hall.
  const viaWalkway = (kind: PlaceKind, name: string, x: number, y: number, reach: number): void => {
    const grid = grids[FLOOR.landside];
    const cell = grid.nearestCell(x, y, reach);
    if (cell >= 0) pushWay(add(kind, name, FLOOR.landside, grid.cx[cell], grid.cy[cell]));
  };
  for (const s of layout.rail.stations) {
    if (s.kind === 'caltrain' || (s.kind === 'airtrain' && s.name === CONFIG.transit.closedAirTrainStation)) continue;
    viaWalkway(s.kind === 'bart' ? 'bart' : 'airtrain', s.name, s.x, s.y, STATION_WALK);
  }
  for (const b of layout.buildings.buildings) {
    if (b.kind !== 'garage' || !b.name) continue;
    const [x, y] = centroid(b.poly);
    viaWalkway('garage', b.name, x, y, GARAGE_WALK);
  }

  // ---- shops, places to eat, lounges ---------------------------------------------------------
  layout.terminals.areas.forEach((a, room) => {
    if (a.kind !== 'shop' && a.kind !== 'food' && a.kind !== 'lounge') return;
    const [x, y] = centroid(a.poly);
    // Mostly beyond security; a few in the halls.
    const air = grids[FLOOR.airside].nearestCell(x, y, 25);
    const lower = a.kind !== 'lounge' && floorEvidence.rooms[room] === 'arrivals';
    const floor = lower ? FLOOR.arrivals : air >= 0 ? FLOOR.airside : FLOOR.landside;
    // Where its customers walk to: of the cells whose middles are in it, the one nearest its middle,
    // where it has any. Until 9 December the cell nearest its middle, wherever that was: outside a
    // room whose middle lies in a notch of it, as Lego's does, or a step outside the glass of a
    // small one, as Bun Mee's was, and its customers walked there and on in through the glass.
    const inside = cellInside(grids[floor], a.poly, x, y);
    const [px, py] = inside >= 0 ? [grids[floor].cx[inside], grids[floor].cy[inside]] : [x, y];
    add(a.kind, a.name ?? (a.kind === 'food' ? 'Café' : a.kind === 'shop' ? 'Shop' : 'Lounge'), floor, px, py, { size: area(a.poly), room });
  });

  // SFO assigns B/C to Terminal 1, D to Terminal 2 and E/F to Terminal 3.
  // The public T3 hall is located from the passenger map and has no separate OSM room.
  // https://www.flysfo.com/passengers/ground-transportation/meeting-points
  const terminal3 = (exit.has('E') || exit.has('F')) && hasTerminal3ClaimLayout(layout.terminals)
    ? add('claim', 'Terminal 3 Baggage Claim', FLOOR.arrivals, terminal3ClaimEntrance.x, terminal3ClaimEntrance.y) : null;
  const named = (re: RegExp) => claimRooms.find(room => re.test(room.name));
  const terminal1 = named(/^Baggage claim B$/i);
  const claim = new Map<string, { domestic: Place; international: Place }>();
  for (const [letter, out] of exit) {
    const shared = letter === 'C' ? terminal1 : letter === 'E' || letter === 'F' ? terminal3 : undefined;
    const hall = named(new RegExp(`^Baggage claim ${letter}$`, 'i'));
    const domestic = shared ?? named(new RegExp(`^Domestic baggage claim ${letter}$`, 'i')) ?? hall
      ?? [...claimRooms].sort((a, b) => Math.hypot(a.x - out.x, a.y - out.y) - Math.hypot(b.x - out.x, b.y - out.y))[0]
      ?? add('claim', `Baggage claim ${letter}`, FLOOR.arrivals, out.x, out.y);
    if (domestic) claim.set(letter, { domestic, international: hall ?? domestic });
  }

  // ---- restrooms: each mapped one whose floor the map shows -------------------------------------
  // Last, so that the places before them keep their numbers.
  for (const [room, at] of mappedRestrooms(layout, places, floorEvidence)) {
    const air = grids[FLOOR.airside].nearestCell(at.x, at.y, 25);
    const floor = at.floor === 'arrivals' ? FLOOR.arrivals : air >= 0 ? FLOOR.airside : FLOOR.landside;
    add('restroom', layout.terminals.areas[room].name ?? 'Restroom', floor, at.x, at.y, { size: area(layout.terminals.areas[room].poly), room });
  }

  // ---- customs' secondary rooms, mapped beside the halls arrivals from abroad leave by ------------
  // After the rest, so that the places before them keep their numbers.
  const secondary = new Map<string, Place>();
  layout.terminals.areas.forEach((a, room) => {
    const m = a.kind === 'customs' && a.name ? /Secondary processing area ([A-G])/i.exec(a.name) : null;
    if (!m || !customs.has(m[1])) return;
    const [x, y] = centroid(a.poly);
    const place = add('secondary', `Secondary ${m[1]}`, FLOOR.arrivals, x, y, { area: m[1], size: area(a.poly), room });
    if (place) secondary.set(m[1], place);
  });

  // ---- the ways down: where those leaving the airside by each exit come down to the arrivals floor --
  // At the exit itself where the floor they come down onto there reaches the area's claim halls.
  // Where a road at the ground runs through a terminal's ground floor between them (the airside
  // roads under the apron sides of Terminals 1 and 3 do), the floor below the exit is cut off from
  // the halls, and they go on through the landside hall beyond the checkpoint to the nearest point
  // on foot above floor that reaches them. Last, so that the places before them keep their numbers.
  const down = new Map<string, Place>();
  const [below, above] = [grids[FLOOR.arrivals], grids[FLOOR.landside]];
  const { arrived, enterReach } = CONFIG.walking;
  // A walk ends in a cell within `arrived` tenths of a cell of its goal's, anywhere in it; someone
  // coming down there lands on the cell below nearest where they stand.
  const near = (arrived / 10 + 0.5) * CELL;
  for (const [letter, out] of exit) {
    const halls = claim.get(letter);
    if (!halls) continue;
    const toHalls = [...new Set([halls.domestic, halls.international])].filter((h) => h.floor === FLOOR.arrivals).map((h) => below.field([h.cell]));
    const lands = (x: number, y: number): boolean => {
      for (let dx = -near; dx <= near; dx += 0.5) {
        for (let dy = -near; dy <= near; dy += 0.5) {
          const cell = below.nearestCell(x + dx, y + dy, enterReach);
          if (cell < 0 || toHalls.some((f) => f[cell] === UNREACHABLE)) return false;
        }
      }
      return true;
    };
    if (lands(out.x, out.y)) {
      down.set(letter, out);
      continue;
    }
    const from = above.nearestCell(out.x, out.y, enterReach);
    if (from < 0) continue;
    const onFoot = above.field([from]);
    const order = Array.from({ length: above.count }, (_, c) => c).filter((c) => onFoot[c] < UNREACHABLE).sort((a, b) => onFoot[a] - onFoot[b]);
    const at = order.find((c) => lands(above.cx[c], above.cy[c]));
    const place = at === undefined ? null : add('down', `Way down ${letter}`, FLOOR.landside, above.cx[at], above.cy[at], { area: letter });
    if (place) down.set(letter, place);
  }

  // In the preliminary pass retain rooms on either side of the
  // ramps. On the final floor test public access with inspection
  // rooms removed. Keep their doors on the real grid for referrals.
  const restricted = withinAny([...secondary.values()].map(p => layout.terminals.areas[p.room].poly));
  const publicFloor = shape && secondary.size ? below.subset((x, y) => !restricted(x, y)) : null;
  const reachable = publicFloor && components(publicFloor);
  // The two narrow rows by the International Hall ramps take bags off connecting
  // passengers. Their desks are on arrivals and never assigned to local departures.
  const recheck: Place[] = [];
  layout.terminals.areas.forEach((a, room) => {
    if (a.kind !== 'checkin' || !/re-check/i.test(a.name ?? '')) return;
    const [x, y] = centroid(a.poly);
    const distance = (p: Place) => Math.hypot(p.x - x, p.y - y);
    const hall = [...customs.values()].sort((a, b) => distance(a) - distance(b))[0];
    // The room extends over a rising road. Centre the row on the nearest
    // part of its strip with clear floor for every desk and its back wall.
    const grid = grids[FLOOR.arrivals], f = orient(a.poly);
    const half = CONFIG.travellers.recheck.servers * SIZE.desk[0] / 2 + 1;
    const back = DESK_FROM_PASSENGER + SIZE.desk[1] / 2 + 0.35;
    const group = (k: number) => publicFloor && reachable ? reachable[publicFloor.cellAt(grid.cx[k], grid.cy[k])] : 0;
    const publicSide = hall && group(hall.cell);
    const open = (k: number) => k >= 0 && publicSide !== undefined && publicSide === group(k);
    const fits = (k: number) => {
      const [cx, cy] = [grid.cx[k], grid.cy[k]];
      if (!open(k)) return false;
      for (let along = -half; along <= half; along++) for (const across of [-back, 0, back]) {
        if (!paving.clear(cx + f.ux * along - f.uy * across, cy + f.uy * along + f.ux * across, heights[FLOOR.arrivals][k], 0.8)) return false;
      }
      return true;
    };
    // A pair of ramps cuts off the mapped strip at A. If none of it
    // connects, use the nearest public frontage with a clear aisle.
    let cell = grid.nearestCell(x, y, f.halfL, (k) => insidePolygon(a.poly, grid.cx[k], grid.cy[k]) && fits(k));
    if (cell < 0) cell = grid.nearestCell(x, y, f.halfL * 3, (k) => {
      if (!fits(k)) return false;
      for (let along = -half; along <= half; along++) for (let across = -back; across <= back; across++) {
        const px = grid.cx[k] + f.ux * along - f.uy * across, py = grid.cy[k] + f.uy * along + f.ux * across;
        if (!open(grid.cellAt(px, py))) return false;
      }
      return true;
    });
    if (cell < 0) return;
    const place = add('checkin', a.name!, FLOOR.arrivals, grid.cx[cell], grid.cy[cell], { area: hall?.area ?? '', size: area(a.poly), room });
    if (place) recheck.push(place);
  });
  const fields = new Map<number, Uint16Array>();
  return {
    walls,
    doorways: shape?.doors ?? [],
    claimAisles,
    mappedFloors: mappedFloors(layout.terminals, places, floorEvidence),
    grids,
    storeys: storeysOf,
    departuresHeights,
    walkways,
    buildingAt,
    arrivalsSlab,
    heights,
    ...planQueries(grids, heights, landside, storeyAt, down, fields),
    landside,
    floorsAt: storeyed.floorsAt,
    piecesOn: storeyed.piecesOn,
    paving,
    curbDecks,
    curbDoors,
    roadside,
    closed,
    places,
    checkpoint,
    exit,
    down,
    customs,
    secondary,
    holdroom,
    claim,
    checkin,
    recheck,
    ways,
    fields,
  };
}

function planQueries(grids: NavGrid[], heights: Float64Array[], landside: TerminalPlan['landside'],
  storeyAt: (x: number, y: number) => Storeys, down: ReadonlyMap<string, Place>, fields: Map<number, Uint16Array>) {
  const [below, above] = [grids[FLOOR.arrivals], grids[FLOOR.landside]];
  const { enterReach } = CONFIG.walking;
  const field = (place: Place): Uint16Array => {
    let f = fields.get(place.id);
    if (!f) {
      f = grids[place.floor].field([place.cell]);
      fields.set(place.id, f);
    }
    return f;
  };
  // Someone on the landside floor who comes down where they stand needs the floor below joined to
  // where they are going; where it is not, they go to the nearest of the ways down beyond the exits
  // from which it is.
  const waysDown = [...down.values()].filter((p) => p.kind === 'down');
  return {
    field,
    heightAt(floor: number, x: number, y: number): number {
      const cell = grids[floor].nearestCell(x, y, HEIGHT_REACH);
      return cell >= 0 ? heights[floor][cell] : storeyAt(x, y)[floor];
    },
    levelHeightAt(level: IndoorFloor, x: number, y: number): number {
      if (level === 'departures') return storeyAt(x, y)[landside(x, y) ? FLOOR.landside : FLOOR.airside];
      const cell = grids[FLOOR.arrivals].nearestCell(x, y, HEIGHT_REACH);
      return cell >= 0 ? heights[FLOOR.arrivals][cell] : storeyAt(x, y)[FLOOR.arrivals];
    },
    downFrom(x: number, y: number, goal: Place): Place | 'here' | 'none' {
      if (goal.floor !== FLOOR.arrivals) throw new Error(`coming down to the arrivals floor for ${goal.name ?? goal.kind}, on floor ${goal.floor}`);
      return wayDown(above, below, enterReach, field(goal), waysDown.map((way) => [way, field(way)] as const), x, y);
    },
  };
}

/** Restore the lookups over an already laid out terminal. Keep the original
 * walkable cells and the fields the passengers are currently using. */
export function reconnectPlan(layout: Layout, plan: TerminalPlan): void {
  const { buildingAt, withWalkways } = floorLocations(layout);
  const { landside, storeyAt } = withWalkways(plan.walkways);
  const storeyed = storeyFloors(storeyAt, landside);
  const fields = new Map(plan.fields);
  Object.assign(plan, {
    buildingAt, landside, fields, floorsAt: storeyed.floorsAt, piecesOn: storeyed.piecesOn,
    paving: pavingOf(layout.roads.edges, plan.paving.index),
    mappedFloors: mappedFloors(layout.terminals, plan.places, passengerFloorEvidence(layout.terminals)),
    ...planQueries(plan.grids, plan.heights, landside, storeyAt, plan.down, fields),
  });
}
