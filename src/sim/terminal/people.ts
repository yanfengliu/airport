// Everyone on foot: passengers and staff, held as flat arrays so tens of thousands are cheap.
// Each person runs a short script of steps (walk to a place, join a queue, wait, change floor,
// leave); the systems that own flights, security and shops write those scripts.

import type { ClaimAisles } from './claim-aisles.ts';
import type { WalkwayPoint } from '../../shared/jet-bridge.ts';
import { hypot } from '../behaviour/geometry.ts';
import { UNREACHABLE, type NavGrid } from '../behaviour/walking/grid.ts';
import type { Obstacles } from '../behaviour/walking/obstacles.ts';
import { cellToTake, nextStretch, paceIn, preference, retainLookAhead, type LookAhead, type Stretch } from '../behaviour/walking/steering.ts';
import { WaysRound } from '../behaviour/walking/ways-round.ts';
import { CONFIG } from '../config.ts';
import { SPACING, stopFor, type LineSpot, type Server, type ServiceQueue, type Stop } from './queue.ts';

export const ROLE = { passenger: 0, security: 1, agent: 2, gate: 3, shop: 4, cleaner: 5, ramp: 6, crew: 7, officer: 8 } as const;
export type RoleName = keyof typeof ROLE;

/** What a person is doing this moment. */
export const ACT = { idle: 0, walk: 1, toPoint: 2, queued: 3, served: 4, wait: 5, exit: 6, bridge: 7, away: 8, curb: 9 } as const;

/** How a person holds themselves: standing, or sitting in a seat. */
export const POSE = { standing: 0, sitting: 1 } as const;

/** Script step kinds. Each step is a kind and one argument. */
export const STEP = {
  /** Walk along distance field `arg` until close to its goal. */
  walk: 1,
  /** Walk straight to point `arg` in the point table. */
  point: 2,
  /** Join queue `arg`; the step ends when service ends. */
  queue: 3,
  /** Stand for `arg` seconds. */
  wait: 4,
  /** Stand until signal `arg` is raised. */
  until: 5,
  /** Move to floor `arg`, staying at the same place in plan. */
  floor: 6,
  /** Tell the owner: event `arg`. The owner may rewrite the rest of the script. */
  notify: 7,
  /** Leave the simulation. */
  leave: 8,
  /** Walk to seat `arg` in the seat table and sit down; the party takes it and the seats after it. */
  sit: 9,
  /** Out of sight behind a door for `arg` seconds, as on a break: off the walking floor and not drawn; then back where they were. */
  away: 10,
  /** Begin the next step exactly `arg` seconds after this one. Used for timed
   * work whose completion is a notify, e.g. a register taking payment. */
  delay: 11,
} as const;

export const STEPS = 14;
/** In `aim`: stepping into the seat held from in front of it, to sit down on arrival. */
const SEAT = -2;
/** In `aim`: stepping out of a seat to the floor in front of it, before the step that got them up. */
const RISE = -3;
/** In `aim`: walking to the floor in front of the seat held, to step into it from there. */
const TO_SEAT = -4;
/** In `lineAt`: on the way to where the line's end was on joining it; and with a place in the crowd past its file, or in no line. */
const JOINING = -1;
const OFF_LINE = -2;
/** Distance-field value below which a walk has arrived (tenths of a cell); how far, metres, from where someone comes onto a floor the cell they take there may be. */
const { arrived: ARRIVED, enterReach: ENTER_REACH, lineNear: LINE_NEAR } = CONFIG.walking;
const CROWD = CONFIG.walking.crowd;
const LOOK: LookAhead = { cells: CONFIG.walking.look.cells, most: CONFIG.walking.look.most, past: CONFIG.walking.look.past, clear: CONFIG.walking.look.clear, arrived: ARRIVED, on: CONFIG.walking.look.on };
/**
 * The way someone is going to walk, worked out by walking them along it (`People.plannedPath`):
 * seconds a step of that is, long enough to reach the end of any stretch at once; the most steps
 * of it, as up a line of some hundreds of metres place by place; and how many in a row may leave
 * them where they were before it is given up.
 */
const PLAN_STRIDE = 1e6;
const PLAN_MOST = 2500;
const PLAN_STUCK = 4;

/**
 * What someone standing still is doing with their hands, for as long as `doingUntil` says: for
 * drawing them by, and read by nothing that moves anyone.
 */
export const DOING = {
  none: 0,
  /** Holding out a document to be looked at. */
  show: 1,
  /** Looking at a document held out to them. */
  check: 2,
  /** Putting their things on a belt. */
  load: 3,
  /** In a body scanner, hands over their head. */
  scan: 4,
  /** Waving someone on through a scanner. */
  wave: 5,
  /** Arms out from their sides, to be gone over with a hand wand. */
  arms: 6,
  /** Going over someone with a hand wand. */
  wand: 7,
  /** Taking their things off a belt. */
  collect: 8,
  /** Going through a bag opened in front of them. */
  search: 9,
  /** Hands behind their back, held. */
  held: 10,
  /** A hand on the arm of someone held. */
  escort: 11,
  /** Standing by while a bag of theirs is gone through. */
  watch: 12,
  /** The cashier entering an order, and the lead customer making one payment. */
  ring: 13,
  pay: 14,
} as const;

export const BRIDGE_FLOW = { boarding: 1, arriving: 2 } as const;
export const CURB_FLOW = { entering: 1, leaving: 2 } as const;
export const BRIDGE_ROW_DEPTH = 0.75;
export const BRIDGE_FILE_SPACING = CONFIG.turnaround.bridge.fileSpacing;
export const TRAILING_BAG = 0.5;

/** Metres behind the leader in single file. Adults with baggage lead. */
export function bridgeOffset(member: number, bags: number): number {
  const extra = CONFIG.turnaround.bridge.rollerSpacing - BRIDGE_FILE_SPACING;
  return member * BRIDGE_FILE_SPACING + Math.min(member, bags) * extra;
}

export function bridgeTail(size: number, bags: number): number {
  return bridgeOffset(size - 1, bags) + (bags >= size ? TRAILING_BAG : 0);
}
/** Maximum seconds a pedestrian waits at a zebra crosswalk before stepping out into a busy kerb lane. */
const MAX_CROSSWALK_WAIT = 8;

export type CurbAction = 'unloadBags' | 'loadBags' | 'farewellDone';

export interface CurbWaypoint {
  x: number;
  y: number;
  height: number;
  /** When present on a curb-cut waypoint, wait here until traffic on `innerEdge` at `innerS` clears. */
  crosswalk?: { innerEdge: number; innerS: number };
  /** Seconds to stand at this waypoint (alighting, unloading/loading trunk, saying goodbye, boarding). */
  dwell?: number;
  /** Angle to face while dwelling here, radians from east. */
  face?: number;
  /** Action callback fired once when dwelling at this waypoint completes. */
  action?: CurbAction;
}

/**
 * A point of the way someone is going to walk: where, how high, on which floor; what they are
 * doing as they come to it (an `ACT`: walking down a field, going to a place they are sent to, up
 * a line, to a counter); and in which step of what they have to do, counted from the one they are
 * in. Two points one after the other of one walk down a field are a turn of the walker's own
 * choosing between them; a point that ends a step is where they were sent.
 */
export interface PathVertex {
  x: number;
  y: number;
  h: number;
  floor: number;
  act: number;
  step: number;
}

type BoardingDoor = WalkwayPoint & { ux: number; uy: number; index: number; admitted?: boolean };
type PassageLine = readonly WalkwayPoint[];
interface Approach {
  /** A route is assigned once the reader has accepted the party. */
  route?: PassageLine;
  /** Where the leader has walked since the head of the queue. Only the rest of the file needs it. */
  trail?: WalkwayPoint[];
}

/** A boarding scan is timed from the actual arrival at the reader. */
export interface PassScan {
  lane: Server;
  arrivedAt: number;
  until: number;
}

function trackReader(trail: WalkwayPoint[], x: number, y: number, height: number): void {
  const prev = trail.at(-1);
  if (!prev || hypot(x - prev.x, y - prev.y) > 0.001) trail.push({ x, y, height });
}

interface Crossing {
  /** Common line of this visit, even for parties with different distances into the cabin. */
  route: PassageLine;
  points: PassageLine;
  /** Include the reader approach for members still on the terminal floor. */
  file?: PassageLine;
  next: number;
  transfer?: { x: number; y: number };
  door?: BoardingDoor;
  /** Metres along the 3D line, total length, trailing file length and budget for this tick. */
  progress: number;
  limit: number;
  tail: number;
  move: number;
}
type CurbCrossing = { points: readonly CurbWaypoint[]; next: number; waited: number; dwellLeft: number; dwelling: boolean };
/** A goal field worked out and kept (`People.goalCache`): its distances, the sweep it was last walked in, and whether it has since been dropped. */
type GoalField = { data: Uint16Array; seen: number; dropped: boolean };

export interface PeopleEvents {
  /** Last free position inside the cabin, measured from the sill. */
  cabinRoom?(person: number): number;
  bridgeEnded?(person: number, direction: number): void;
  curbEnded?(person: number, direction: number): void;
  curbAction?(person: number, action: CurbAction): void;
  /** Whether a pedestrian waiting at a curb-cut may cross `innerEdge` at longitudinal distance `innerS`. */
  crosswalkClear?(innerEdge: number, innerS: number): boolean;
  /** A `notify` step was reached. */
  notify(person: number, event: number): void;
  /** A person was called to a server after waiting `waited` seconds, and finished being served. */
  called(person: number, queue: number, server: number, waited: number): void;
  served(person: number, queue: number, server: number): void;
  /**
   * Someone has stopped at a point of their server's way, to stand there until `until`: at the stop
   * on the way in (`stop` -1), at the server itself once come to it (-2), or at point `stop` of
   * the way out.
   */
  stage?(person: number, queue: number, server: number, stop: number, until: number): void;
  /** A person ran their `leave` step. */
  left(person: number): void;
  /** How long a person takes at a queue's server, seconds. */
  serviceTime(person: number, queue: number): number;
}

/** Initial backing store size for `People`; doubles on demand up to `capacity`. */
const INITIAL_STORE = 4096;
/** Idle goal-based distance fields kept resident alongside recently used fields (~9 MB idle buffer): with 64, a busy three hours worked out 2,137 fields of 993 different ones, more than half of them again after dropping them (9 December). */
const IDLE_FIELD_CACHE = 512;
/** Steps between idle field cache sweeps (120 steps = 60 s of simulation time). */
const FIELD_SWEEP_STEPS = 120;
/** Steps without a walker before a cached goal field counts as idle (240 steps = 120 s). */
const FIELD_IDLE_STEPS = 240;
/** Numbers kept a person of where they stand in a line (`People.lineSpots`). */
const LINE_SPOT = 6;

export class People {
  readonly capacity: number;
  private allocated: number;
  /** 0 on a terminal floor, 1 walking to an aircraft, 2 walking from it. */
  bridge: Uint8Array;
  private readonly crossings = new Map<number, Crossing>();
  private readonly bridgeRoom = new Map<PassageLine, number>();
  private readonly approaches = new Map<number, Approach>();
  private readonly atMerge = new WeakMap<PassageLine, Set<number>>();
  /** 0 inside the terminal, 1 walking in from a departures curb, 2 walking out to an arrivals curb. */
  curb: Uint8Array;
  private readonly curbCrossings = new Map<number, CurbCrossing>();
  /** One past the highest index ever used. */
  high = 0;
  /** How many walks have found the walker on floor cut off from where it was going, and sent it straight there instead, through whatever is between. */
  cutOff = 0;
  /** How many walks were begun by someone on no cell of their floor, nowhere near its walkable floor: with nothing to walk by, left where they stood. */
  noCell = 0;
  /**
   * How many stretches have gone through what stood between, the walking field's own way with no
   * way round near or a point with none to it; and how many have gone round something by a way
   * found for them (`WaysRound`).
   */
  forced = 0;
  rounded = 0;
  /**
   * The changes of floor (`STEP.floor`): how many there were; of those, how many put the walker at
   * the middle of the cell it took on the new floor, another storey, how many of those more than a
   * cell from where it stood, and the furthest; and how many found no cell of the new floor within reach.
   */
  readonly landings = { count: 0, moved: 0, far: 0, longest: 0, none: 0 };
  alive: Uint8Array;
  role: Uint8Array;
  act: Uint8Array;
  floor: Uint8Array;
  x: Float32Array;
  y: Float32Array;
  h: Float32Array;
  px: Float32Array;
  py: Float32Array;
  ph: Float32Array;
  speed: Float32Array;
  cell: Int32Array;
  /** Target point while walking straight or shuffling in a queue. */
  tx: Float32Array;
  ty: Float32Array;
  until: Float64Array;
  queue: Int32Array;
  /** Metres of line ahead of the place someone in a line has in it: how far along the line it is. */
  queueAhead: Float32Array;
  /**
   * Where along their line someone in one is, metres from its head as `queueAhead` is, once they
   * are on it: they move up it along it, turn for turn. `JOINING` for someone on the way to where
   * its end was when they joined, which is where they walk to, as anyone joining a line does, though
   * it has moved up since (`tx`, `ty`, kept till they are there; how far along that was is
   * `joinAhead`); `OFF_LINE` for someone with a place in the crowd past its file, who walks to
   * their place wherever that now is.
   */
  private lineAt: Float32Array;
  private joinAhead: Float32Array;
  /** 1 for someone called to a server who has yet to leave the line through its head. */
  leavingLine: Uint8Array;
  /** A small per-person offset inside a cell, so a crowd is not a grid of dots. */
  ox: Float32Array;
  oy: Float32Array;
  colour: Uint8Array;
  /** How many people walk together as this one: a travel party, or one member of staff. */
  size: Uint8Array;
  /** Free for the owner: which flight, which party, flags. */
  visit: Int32Array;
  party: Int32Array;
  flags: Uint16Array;
  /** Standing or sitting (POSE). */
  pose: Uint8Array;
  /** The way a person faces while standing still or sitting, radians from east. */
  facing: Float32Array;
  /**
   * The first of the seats a party holds, from when the owner gives them to it, while it walks
   * there and sits, until it gets up; -1 for none.
   */
  seat: Int32Array;
  /** Suitcases the party pulls along: set by the owner. */
  luggage: Uint8Array;
  /** Personal cabin cases stay with their party beyond check-in. */
  cabinLuggage:Uint8Array;
  /** Cases allocated when the party enters, retained through physical check-in. */
  readonly departureCases=new Map<number,number[]>();
  /** Who each one is: a number given once and never again, unlike the index, which is reused. */
  serial: Float64Array;
  /** Arriving parties already have clothes before the terminal assigns a serial. */
  arrivalLook: Float64Array;
  private serials = 0;
  /** The point a person is walking to, by index, to face the way it says on arrival; SEAT for their seat; -1 for neither. */
  private aim: Int32Array;
  /** The cell the stretch a walker is on ends in, down the field it follows; -1 with none chosen yet. */
  private toward: Int32Array;
  /** Where in that cell the stretch ends, settled as it was chosen. */
  private placeX: Float32Array;
  private placeY: Float32Array;
  /**
   * The corners someone goes by on the way to where they are making for, round what stands between,
   * x, y in pairs, nearest first, by id; for those with any. Looked up at every step of every walk:
   * by id in a list, not in a table by key (9 December).
   */
  private readonly routes: (number[] | undefined)[] = [];
  /** The server of their line someone has been called to; -1 for none. */
  private server: Int32Array;
  /** A point someone called to a server goes by on the way there, the mouth of a lane, or on the way out from it, beside a booth; NaN for none. */
  private viaX: Float32Array;
  private viaY: Float32Array;
  /** How far someone called to a server with a stop on the way in has got: not yet at it (0), standing at it (1), past it (2). */
  private checked: Uint8Array;
  /** The way out from the server someone was served at, for those on one: its points, the next of them, and whether they stand at it. */
  private readonly exits = new Map<number, { way: readonly Readonly<Stop>[]; at: number; standing: boolean; queue: number; server: number }>();
  /** What someone is doing with their hands (a `DOING`), until `doingUntil` on the clock: see `setDoing`. */
  doing: Uint8Array;
  doingUntil: Float64Array;
  private script: Int32Array;
  private pc: Uint8Array;
  private length: Uint8Array;
  private readonly free: number[] = [];
  count = 0;

  private readonly grids: NavGrid[];
  private floorHeight: ((floor: number, cell: number) => number);
  private readonly fields: (Uint16Array | null)[] = [];
  private readonly fieldGoals: (readonly number[] | null)[] = [];
  private readonly fieldKey: (string | null)[] = [];
  private readonly fieldFloor: number[] = [];
  private readonly fieldGoal: number[] = [];
  /** Cache of lazily computed goal fields, keyed by `floor:goals`, swept of idle entries periodically. */
  private readonly goalCache = new Map<string, GoalField>();
  /**
   * The entry of `goalCache` each field was last found in, by field id: asked of at every step of
   * every walk, it is looked up by its key only once dropped from the cache, not at every asking (a
   * sixtieth of a day of people, 9 December, went on making and looking up the keys).
   */
  private readonly fieldEntry: (GoalField | undefined)[] = [];
  private sweepTick = 0;
  private readonly points: number[] = [];
  /** The way to face at each point, or NaN to keep facing the way one came. */
  private readonly pointFacing: number[] = [];
  /** Staff ways laid clear of what they work at. True for a straight leg, otherwise a fixed walk from a known point. */
  private readonly pointOwn: (boolean | { from: [number, number]; via: number[] })[] = [];
  /** Seats: x, y and the way the sitter faces, three numbers each. */
  private seats: ArrayLike<number> = [];
  /** The floor in front of each seat, from where its sitter steps into it and to where they step out of it: x, y, two numbers each. */
  private entries: ArrayLike<number> = [];
  /** The walking fields to single cells, by floor and cell, made as someone goes the long way to a point in one (`longWay`). */
  private readonly cellFields = new Map<number, number>();
  private readonly queues: ServiceQueue[] = [];
  private readonly lastScans = new Map<number, PassScan>();
  private readonly signals: Uint8Array;
  private readonly spot: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
  /**
   * Where each person in a line last stood by `stepQueues`, LINE_SPOT numbers each by id: their
   * serial (0, nothing kept), the line's number, the metres of line ahead of them, and the place and
   * facing `standAt` found. Of everyone in every line at every step, most have as much line ahead
   * as at the step before, and their place, which follows from that alone, is where it was: in the
   * hour from 10:00 they were twenty million askings of the line, and asking was a sixteenth of a
   * day of people (9 December). Not kept in the crowd past a line's file, where a place follows from
   * where its people stood before (`ServiceQueue.crowdPlaceAt`).
   */
  private lineSpots = new Float64Array(0);
  /** The next point of someone's way along a line or out of it. */
  private readonly way: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
  private lastStandCell = -1;
  private stepQ = 0;
  private stepQRef: ServiceQueue | null = null;
  private stepNow = 0;
  private queueHandlers() {
    const onQueueServiceTime = (person: number): number => this.events?.serviceTime(person, this.stepQ) ?? 30;
    const onQueueCalled = (person: number, server: number, waited: number): void => {
      const queue = this.stepQRef!;
      this.callTo(person, queue, server);
      if (hypot(this.x[person] - this.tx[person], this.y[person] - this.ty[person]) < 0.05) queue.arrive(person, this.stepNow);
      this.events?.called(person, this.stepQ, server, waited);
    };
    const onQueueServed = (person: number, server: number): void => {
      const q = this.stepQ;
      if (!this.alive[person] || this.queue[person] !== q) return;
      this.queue[person] = -1;
      this.next(person);
      const s = this.stepQRef!.servers[server];
      if (s.reader) this.lastScans.set(person, { lane: s, arrivedAt: s.arrivedAt, until: s.until });
      if (!Number.isNaN(s.exitX)) {
        this.act[person] = ACT.exit;
        this.tx[person] = s.exitX;
        this.ty[person] = s.exitY;
        this.viaX[person] = s.exitViaX;
        this.viaY[person] = s.exitViaY;
        if (s.exitWay.length) this.exits.set(person, { way: s.exitWay, at: 0, standing: false, queue: q, server });
      }
      this.events?.served(person, q, server);
    };
    return { onQueueServiceTime, onQueueCalled, onQueueServed };
  }
  private handlers = this.queueHandlers();
  events: PeopleEvents | null = null;
  claimAisles?: ClaimAisles;
  /** What walkers keep their way clear of, by floor: on check-in and the gates, the same where they are one slab, and each its own where check-in is a storey over the gates. */
  obstacles?: Obstacles[];
  /** The ways round what stands on each floor, made when first asked for, for the obstacles and claim aisles there then were. */
  private readonly rounds: (WaysRound | null)[] = [];
  private roundsOf: { levels: Obstacles[] | undefined; aisles: ClaimAisles | undefined } = { levels: undefined, aisles: undefined };
  private aisleClear = (ax: number, ay: number, bx: number, by: number): boolean => this.claimAisles!.clear(ax, ay, bx, by);
  private readonly stretch: Stretch = { cell: -1, x: 0, y: 0, via: null, forced: false };
  /**
   * Whether someone is being walked ahead along their way to show it (`plannedPath`), not moved:
   * nothing but their own state is then changed, which is put back after, and every point they
   * turn at is kept in `trail`. `dryOver` once they would have left.
   */
  private dry = false;
  private dryOver = false;
  /** Whether the point being made is the showing's own (`plannedPath`'s `point`); and those it has made, the last last. */
  private dryOwn = false;
  private readonly dryMade: number[] = [];
  /** Points of the table that are nobody's, given out again to the next made: a showing's own left below one its owner made meanwhile and keeps. */
  private readonly sparePoints: number[] = [];
  /** How many ways have been asked for: the number of the one being shown, for what a line works out for it alone. */
  private showing = 0;
  /** Steps of the scripts already done with in the walk ahead, before the one now being followed. */
  private dryStep = 0;
  private trail: PathVertex[] | null = null;

  reconnect(heights: Float64Array[]): void {
    retainLookAhead(this.stretch);
    this.handlers = this.queueHandlers();
    this.floorHeight = (floor, cell) => heights[floor][cell];
    this.aisleClear = (ax, ay, bx, by) => this.claimAisles!.clear(ax, ay, bx, by);
  }

  constructor(capacity: number, grids: NavGrid[], floorHeight: (floor: number, cell: number) => number, signals = 4096) {
    this.capacity = capacity;
    const n = Math.min(capacity, INITIAL_STORE);
    this.allocated = n;
    this.bridge = new Uint8Array(n);
    this.curb = new Uint8Array(n);
    this.grids = grids;
    this.floorHeight = floorHeight;
    this.alive = new Uint8Array(n);
    this.role = new Uint8Array(n);
    this.act = new Uint8Array(n);
    this.floor = new Uint8Array(n);
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.h = new Float32Array(n);
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.ph = new Float32Array(n);
    this.speed = new Float32Array(n);
    this.cell = new Int32Array(n).fill(-1);
    this.tx = new Float32Array(n);
    this.ty = new Float32Array(n);
    this.until = new Float64Array(n);
    this.queue = new Int32Array(n).fill(-1);
    this.queueAhead = new Float32Array(n);
    this.lineAt = new Float32Array(n).fill(OFF_LINE);
    this.joinAhead = new Float32Array(n);
    this.leavingLine = new Uint8Array(n);
    this.ox = new Float32Array(n);
    this.oy = new Float32Array(n);
    this.colour = new Uint8Array(n);
    this.size = new Uint8Array(n);
    this.visit = new Int32Array(n).fill(-1);
    this.party = new Int32Array(n).fill(-1);
    this.flags = new Uint16Array(n);
    this.pose = new Uint8Array(n);
    this.facing = new Float32Array(n);
    this.seat = new Int32Array(n).fill(-1);
    this.luggage = new Uint8Array(n);
    this.cabinLuggage = new Uint8Array(n);
    this.serial = new Float64Array(n);
    this.arrivalLook = new Float64Array(n);
    this.aim = new Int32Array(n).fill(-1);
    this.toward = new Int32Array(n).fill(-1);
    this.placeX = new Float32Array(n);
    this.placeY = new Float32Array(n);
    this.server = new Int32Array(n).fill(-1);
    this.viaX = new Float32Array(n).fill(NaN);
    this.viaY = new Float32Array(n).fill(NaN);
    this.checked = new Uint8Array(n);
    this.doing = new Uint8Array(n);
    this.doingUntil = new Float64Array(n);
    this.script = new Int32Array(n * STEPS * 2);
    this.pc = new Uint8Array(n);
    this.length = new Uint8Array(n);
    this.signals = new Uint8Array(signals);
  }

  private grow(need: number): void {
    let n = this.allocated || 1;
    while (n < need) n = Math.min(this.capacity, n * 2);
    const prev = this.allocated;
    this.allocated = n;
    const u8 = (a: Uint8Array): Uint8Array => { const b = new Uint8Array(n); b.set(a); return b; };
    const u16 = (a: Uint16Array): Uint16Array => { const b = new Uint16Array(n); b.set(a); return b; };
    const i32 = (a: Int32Array, fill = 0): Int32Array => { const b = new Int32Array(n); if (fill !== 0) b.fill(fill, prev); b.set(a); return b; };
    const f32 = (a: Float32Array, fill = 0): Float32Array => { const b = new Float32Array(n); if (fill !== 0 || Number.isNaN(fill)) b.fill(fill, prev); b.set(a); return b; };
    const f64 = (a: Float64Array): Float64Array => { const b = new Float64Array(n); b.set(a); return b; };
    this.bridge = u8(this.bridge);
    this.curb = u8(this.curb);
    this.alive = u8(this.alive);
    this.role = u8(this.role);
    this.act = u8(this.act);
    this.floor = u8(this.floor);
    this.x = f32(this.x);
    this.y = f32(this.y);
    this.h = f32(this.h);
    this.px = f32(this.px);
    this.py = f32(this.py);
    this.ph = f32(this.ph);
    this.speed = f32(this.speed);
    this.cell = i32(this.cell, -1);
    this.tx = f32(this.tx);
    this.ty = f32(this.ty);
    this.until = f64(this.until);
    this.queue = i32(this.queue, -1);
    this.queueAhead = f32(this.queueAhead);
    this.lineAt = f32(this.lineAt);
    this.joinAhead = f32(this.joinAhead);
    this.leavingLine = u8(this.leavingLine);
    this.ox = f32(this.ox);
    this.oy = f32(this.oy);
    this.colour = u8(this.colour);
    this.size = u8(this.size);
    this.visit = i32(this.visit, -1);
    this.party = i32(this.party, -1);
    this.flags = u16(this.flags);
    this.pose = u8(this.pose);
    this.facing = f32(this.facing);
    this.seat = i32(this.seat, -1);
    this.luggage = u8(this.luggage);
    this.cabinLuggage = u8(this.cabinLuggage);
    this.serial = f64(this.serial);
    this.arrivalLook = f64(this.arrivalLook);
    this.aim = i32(this.aim, -1);
    this.toward = i32(this.toward, -1);
    this.placeX = f32(this.placeX);
    this.placeY = f32(this.placeY);
    this.server = i32(this.server, -1);
    this.viaX = f32(this.viaX, NaN);
    this.checked = u8(this.checked);
    this.doing = u8(this.doing);
    this.doingUntil = f64(this.doingUntil);
    this.viaY = f32(this.viaY, NaN);
    const nextScript = new Int32Array(n * STEPS * 2);
    nextScript.set(this.script);
    this.script = nextScript;
    this.pc = u8(this.pc);
    this.length = u8(this.length);
  }

  // ---- tables the scripts refer to ------------------------------------------------------

  /**
   * Register a distance field on a floor, with the point it leads to; returns the id scripts use.
   * Someone standing where the field cannot reach walks straight for the point instead.
   */
  addField(floor: number, field: Uint16Array, goalX: number, goalY: number): number {
    this.fields.push(field);
    this.fieldGoals.push(null);
    this.fieldKey.push(null);
    this.fieldFloor.push(floor);
    this.fieldGoal.push(goalX, goalY);
    this.fieldEntry.push(undefined);
    return this.fields.length - 1;
  }

  /**
   * Register a goal-based distance field on `floor`, computed lazily when walked and evicted under
   * an LRU cap so hundreds of carousel spots, doors and rooms do not each keep a full grid alive.
   */
  addGoalField(floor: number, goals: readonly number[], goalX: number, goalY: number): number {
    const copy = goals.slice();
    const key = copy.length === 1 ? `${floor}:${copy[0]}` : `${floor}:${copy.join(',')}`;
    this.fields.push(null);
    this.fieldGoals.push(copy);
    this.fieldKey.push(key);
    this.fieldFloor.push(floor);
    this.fieldGoal.push(goalX, goalY);
    this.fieldEntry.push(undefined);
    return this.fields.length - 1;
  }

  /** Resolve a registered field's distance array, computing and caching lazy goal fields on demand. */
  private fieldOf(id: number): Uint16Array {
    const direct = this.fields[id];
    if (direct) return direct;
    let entry = this.fieldEntry[id];
    if (entry === undefined || entry.dropped) {
      const key = this.fieldKey[id]!;
      entry = this.goalCache.get(key);
      if (entry === undefined) this.goalCache.set(key, (entry = { data: this.grids[this.fieldFloor[id]].field(this.fieldGoals[id]!), seen: this.sweepTick, dropped: false }));
      this.fieldEntry[id] = entry;
    }
    entry.seen = this.sweepTick;
    return entry.data;
  }

  /** Drops a goal field from the cache, to be worked out again when next walked. */
  private dropField(key: string): void {
    const entry = this.goalCache.get(key);
    if (entry) entry.dropped = true;
    this.goalCache.delete(key);
  }

  /** Drop every cached goal field not currently walked by an alive walker, keeping at most `keepIdle` recently used idle ones. */
  trimFieldCache(keepIdle = 32): void {
    if (this.goalCache.size <= keepIdle) return;
    const active = new Set<string>();
    for (let id = 0; id < this.high; id += 1) {
      if (!this.alive[id] || this.act[id] !== ACT.walk) continue;
      const key = this.fieldKey[this.tx[id] | 0];
      if (key !== null) active.add(key);
    }
    const idle: [string, number][] = [];
    for (const [key, entry] of this.goalCache) {
      if (!active.has(key)) idle.push([key, entry.seen]);
    }
    if (idle.length <= keepIdle) return;
    idle.sort((a, b) => a[1] - b[1]);
    const drop = idle.length - keepIdle;
    for (let i = 0; i < drop; i += 1) this.dropField(idle[i][0]);
  }

  /** Drop idle goal fields beyond `IDLE_FIELD_CACHE` while keeping every field actively walked right now. */
  private sweepGoalCache(): void {
    if (this.goalCache.size <= IDLE_FIELD_CACHE) return;
    const cutoff = this.sweepTick - FIELD_IDLE_STEPS;
    const idle: [string, number][] = [];
    for (const [key, entry] of this.goalCache) {
      if (entry.seen <= cutoff) idle.push([key, entry.seen]);
    }
    if (idle.length <= IDLE_FIELD_CACHE) return;
    idle.sort((a, b) => a[1] - b[1]);
    const drop = idle.length - IDLE_FIELD_CACHE;
    for (let i = 0; i < drop; i += 1) this.dropField(idle[i][0]);
  }

  /**
   * A point people can be sent to, and the way they face once there (NaN: the way they came). One
   * made while a way is being shown, by anyone but the showing itself, is its maker's to keep; the
   * showing's own are cleared away after it (`plannedPath`).
   */
  addPoint(x: number, y: number, facing = NaN, own = false): number {
    const showing = this.dry && this.dryOwn;
    const spare = showing ? undefined : this.sparePoints.pop();
    if (spare !== undefined) {
      this.points[spare * 2] = x;
      this.points[spare * 2 + 1] = y;
      this.pointFacing[spare] = facing;
      this.pointOwn[spare] = own;
      return spare;
    }
    this.points.push(x, y);
    this.pointFacing.push(facing);
    this.pointOwn.push(own);
    if (showing) this.dryMade.push(this.points.length / 2 - 1);
    return this.points.length / 2 - 1;
  }

  /** A fixed walk as one script step, including all the corners of the way round an obstacle. */
  addWay(from: [number, number], via: [number, number][], to: [number, number], facing = NaN): number {
    const id = this.addPoint(...to, facing);
    this.pointOwn[id] = { from, via: via.flat() };
    return id;
  }

  /** How many points the table holds, those given out again counted once: for holding that asking after a way leaves none behind. */
  get pointCount(): number {
    return this.points.length / 2 - this.sparePoints.length;
  }

  /** Where point `id` of the point table is. */
  pointAt(id: number): [number, number] {
    return [this.points[id * 2], this.points[id * 2 + 1]];
  }

  /**
   * The seat table: x, y and the way the sitter faces, three numbers per seat; and, where given,
   * the floor in front of each, x, y, by which its sitter comes to it and leaves it. Seats are
   * solid to everyone else (the terminal puts their sides among `obstacles`); a sitter's last step
   * into their own, and first out of it, is across its front.
   */
  setSeats(seats: ArrayLike<number>, entries: ArrayLike<number> = []): void {
    this.seats = seats;
    this.entries = entries;
  }

  /**
   * The cell the stretch someone walking a distance field is on ends in, or -1 for anyone doing
   * anything else. Each is nearer the goal than the last, so making for one long is being stuck.
   */
  makingFor(id: number): number {
    return this.alive[id] === 1 && this.act[id] === ACT.walk ? this.toward[id] : -1;
  }

  /** The signal a person is standing or sitting waiting for, or -1 when that is not what they are doing. */
  waitingFor(id: number): number {
    const pc = this.pc[id];
    const base = id * STEPS * 2;
    // Between two looks at the signal they are idle for a step, the count on the `until` itself:
    // still waiting for it. (Until 8 December that step did not count, and those put in their
    // seats when a day starts look all in the same steps: where boarding opened in one of them, a
    // whole flight was taken for people not at the gate yet, and went to the line together.)
    if (this.act[id] === ACT.idle) return pc < this.length[id] && this.script[base + pc * 2] === STEP.until ? this.script[base + pc * 2 + 1] : -1;
    if (this.act[id] !== ACT.wait) return -1;
    // While it waits, an `until` step leaves the count on the step before it (see `begin`).
    if (pc < this.length[id]) {
      const step = this.script[base + pc * 2];
      if (step === STEP.wait || step === STEP.delay) return -1;
    }
    const next = (pc + 1) & 0xff;
    return next < this.length[id] && this.script[base + next * 2] === STEP.until ? this.script[base + next * 2 + 1] : -1;
  }

  addQueue(queue: ServiceQueue): number {
    this.queues.push(queue);
    return this.queues.length - 1;
  }

  /** Put a queue laid out again in place of the one numbered `id`, before anyone has joined it. */
  replaceQueue(id: number, queue: ServiceQueue): void {
    this.queues[id] = queue;
    this.lineSpots.fill(0);
  }

  queueAt(id: number): ServiceQueue {
    return this.queues[id];
  }

  /** Include the fraction of a scan left within the last step, even when the
   * lane has already called the next traveller. */
  boardingScan(id: number): PassScan | undefined {
    if (this.act[id] === ACT.exit) return this.lastScans.get(id);
    if (this.act[id] !== ACT.served) return;
    const lane = this.queues[this.queue[id]]?.servers[this.server[id]];
    if (lane?.reader && lane.arrived && lane.serving === id) return { lane, arrivedAt: lane.arrivedAt, until: lane.until };
  }

  setSignal(id: number, raised: boolean): void {
    this.signals[id] = raised ? 1 : 0;
  }

  // ---- people ---------------------------------------------------------------------------

  /** An arriving traveller has an identity while still seated on the plane.
   * Only the first step onto the bridge needs a slot in the walking pool. */
  reserveSerial(): number { return ++this.serials; }

  wardrobe(id: number): number {
    return this.arrivalLook[id] < 0 ? this.serial[id] : this.arrivalLook[id];
  }

  /** Add a person at a place on a floor. Returns -1 when the store is full. */
  add(role: number, floor: number, x: number, y: number, speed: number, colour: number, jitter: number, size = 1, reserved?: number): number {
    const id = this.free.length ? this.free.pop()! : this.high < this.capacity ? this.high++ : -1;
    if (id < 0) return -1;
    if (id >= this.allocated) this.grow(id + 1);
    this.alive[id] = 1;
    this.bridge[id] = 0;
    this.curb[id] = 0;
    this.serial[id] = reserved ?? this.reserveSerial();
    this.arrivalLook[id] = -1;
    this.role[id] = role;
    this.size[id] = size;
    this.act[id] = ACT.idle;
    this.floor[id] = floor;
    this.x[id] = this.px[id] = x;
    this.y[id] = this.py[id] = y;
    this.speed[id] = speed;
    this.colour[id] = colour;
    this.queue[id] = -1;
    this.visit[id] = -1;
    this.party[id] = -1;
    this.flags[id] = 0;
    this.pose[id] = POSE.standing;
    this.seat[id] = -1;
    this.luggage[id] = 0;
    this.cabinLuggage[id] = role===ROLE.crew?1:0;
    this.aim[id] = -1;
    this.toward[id] = -1;
    this.server[id] = -1;
    this.checked[id] = 0;
    this.doing[id] = DOING.none;
    this.doingUntil[id] = 0;
    this.exits.delete(id);
    this.lineAt[id] = OFF_LINE;
    this.routes[id] = undefined;
    this.viaX[id] = NaN;
    this.pc[id] = 0;
    this.length[id] = 0;
    // A fixed offset from the low bits of `jitter`, up to about a metre each way.
    this.ox[id] = (((jitter >>> 0) % 200) / 100 - 1) * 0.9;
    this.oy[id] = ((((jitter >>> 8) >>> 0) % 200) / 100 - 1) * 0.9;
    this.facing[id] = ((((jitter >>> 16) >>> 0) % 628) / 100) - Math.PI;
    this.enterCell(id);
    this.h[id] = this.ph[id] = this.cell[id] >= 0 ? this.floorHeight(floor, this.cell[id]) : 0;
    this.count += 1;
    return id;
  }

  remove(id: number): void {
    if (!this.alive[id]) return;
    this.leaveCell(id);
    if (this.queue[id] >= 0) this.queues[this.queue[id]].leave(id);
    this.crossings.delete(id);
    this.leaveApproach(id);
    this.bridge[id] = 0;
    this.curbCrossings.delete(id);
    this.curb[id] = 0;
    this.departureCases.delete(id);
    this.routes[id] = undefined;
    this.exits.delete(id);
    this.alive[id] = 0;
    this.queue[id] = -1;
    this.seat[id] = -1;
    this.pose[id] = POSE.standing;
    this.free.push(id);
    this.count -= 1;
  }

  /**
   * Out of sight until given a script or a walk again (`setScript`, `followCurb`), as someone
   * riding a lift is: at (`x`, `y`, `h`) on `floor`, where they will come out, off its cells and not
   * drawn (`ACT.away`), and the same person all the while, serial, party and bags. For the ride
   * between a garage's deck and its terminal, which until 9 December took them out of the store at
   * one end and made someone new at the other, so that whoever followed them lost them there.
   */
  stepAway(id: number, floor: number, x: number, y: number, h: number): void {
    this.leaveCell(id);
    if (this.queue[id] >= 0) this.queues[this.queue[id]].leave(id);
    this.queue[id] = -1;
    this.crossings.delete(id);
    this.leaveApproach(id);
    this.bridge[id] = 0;
    this.curbCrossings.delete(id);
    this.curb[id] = 0;
    this.routes[id] = undefined;
    this.exits.delete(id);
    this.seat[id] = -1;
    this.pose[id] = POSE.standing;
    this.floor[id] = floor;
    this.x[id] = this.px[id] = x;
    this.y[id] = this.py[id] = y;
    this.h[id] = this.ph[id] = h;
    this.pc[id] = 0;
    this.length[id] = 0;
    this.act[id] = ACT.away;
    // Back only when told what to do next: `setScript` takes them out from behind the door.
    this.until[id] = Infinity;
  }

  syncFloorCell(id: number): void {
    this.leaveCell(id);
    this.enterCell(id);
  }

  /** What is left of someone's script, kinds and arguments in pairs, from the step they are in. */
  restOf(id: number): number[] {
    const base = id * STEPS * 2;
    return Array.from(this.script.subarray(base + this.pc[id] * 2, base + this.length[id] * 2));
  }

  /**
   * Another way out for someone served and on their way out from their server, by other points to
   * the same exit: as for whoever is to be looked at again before they leave a security lane. For
   * the owner to give as it is told they were served.
   */
  setExitWay(id: number, way: readonly Readonly<Stop>[]): void {
    const exit = this.exits.get(id);
    if (exit && exit.at === 0 && !exit.standing) exit.way = way;
  }

  /** The line and the server someone served is on their way out from, by the points of its way out; null for anyone else. */
  leavingBy(id: number): { queue: number; server: number } | null {
    const exit = this.exits.get(id);
    return exit ? { queue: exit.queue, server: exit.server } : null;
  }

  /** Whether anyone served at a server is still on their way out from it, by the points of its way out. */
  anyLeaving(queue: number, server: number): boolean {
    for (const exit of this.exits.values()) if (exit.queue === queue && exit.server === server) return true;
    return false;
  }

  /** What someone does with their hands from now until `until` on the clock (a `DOING`): for drawing them by. */
  setDoing(id: number, doing: number, until: number): void {
    this.doing[id] = doing;
    this.doingUntil[id] = until;
  }

  /** All of someone's script as it stands, kinds and arguments in pairs, done or not: for telling whether they have been told something new. */
  scriptOf(id: number): number[] {
    const base = id * STEPS * 2;
    return Array.from(this.script.subarray(base, base + this.length[id] * 2));
  }

  /** The last step of someone's script and its argument, which says what all of it is to come to; [0, 0] with no script. */
  finalStep(id: number): [number, number] {
    const n = this.length[id];
    if (!n) return [0, 0];
    const at = id * STEPS * 2 + (n - 1) * 2;
    return [this.script[at], this.script[at + 1]];
  }

  /** Replace what follows an ongoing `ACT.away` hold without restarting `until` or stepping back onto the floor. */
  replaceAfterAway(id: number, tail: readonly number[]): void {
    if (tail.length % 2 !== 0) throw new Error(`A script is pairs of step and argument: ${tail.length} numbers given`);
    if (1 + tail.length / 2 > STEPS) throw new Error(`A script is at most ${STEPS} steps: ${1 + tail.length / 2} given`);
    const base = id * STEPS * 2;
    const cur = this.pc[id] * 2;
    this.script[base] = this.script[base + cur];
    this.script[base + 1] = this.script[base + cur + 1];
    for (let i = 0; i < tail.length; i += 1) this.script[base + 2 + i] = tail[i];
    this.pc[id] = 0;
    this.length[id] = 1 + tail.length / 2;
  }

  /** Replace what is left of a person's script. Steps are [kind, arg] pairs. */
  setScript(id: number, steps: readonly number[]): void {
    // A step without its argument would cut the script short of its last step, which then never
    // runs; so would steps beyond the most a script holds.
    if (steps.length % 2 !== 0) throw new Error(`A script is pairs of step and argument: ${steps.length} numbers given`);
    if (steps.length / 2 > STEPS) throw new Error(`A script is at most ${STEPS} steps: ${steps.length / 2} given`);
    const n = Math.min(STEPS, steps.length / 2);
    for (let i = 0; i < n * 2; i += 1) this.script[id * STEPS * 2 + i] = steps[i];
    this.length[id] = n;
    this.pc[id] = 0;
    // Whatever way they were going by is given up with the script it was for: round something, or
    // out from the server that served them.
    this.routes[id] = undefined;
    this.exits.delete(id);
    if (!this.dry) this.leaveApproach(id);
    // Called back from behind a door: back on the floor where they went through it.
    if (this.act[id] === ACT.away) this.enterCell(id);
    this.act[id] = this.bridge[id] ? ACT.bridge : this.curb[id] ? ACT.curb : ACT.idle;
    if (this.queue[id] >= 0) {
      this.queues[this.queue[id]].leave(id);
      this.queue[id] = -1;
    }
  }

  /** Scanned parties keep walking independently until the reader exits merge. A waiting
   * party stays on its own side of the entrance, with the accepted boarding script intact. */
  approachBridge(id: number, route: PassageLine, steps?: readonly number[]): void {
    const trail = this.approaches.get(id)?.trail;
    if (steps) this.setScript(id, steps);
    this.approaches.set(id, { route, trail });
  }

  private leaveApproach(id: number): void {
    const approach = this.approaches.get(id);
    if (!approach) return;
    if (approach.route) this.atMerge.get(approach.route)?.delete(id);
    this.approaches.delete(id);
  }

  private waitsAtMerge(id: number, stride: number): boolean {
    const route = this.approaches.get(id)?.route;
    if (!route) return false;
    const first = route[0];
    if (hypot(this.x[id] - first.x, this.y[id] - first.y) > CONFIG.turnaround.bridge.merge + stride) return false;
    let line = this.atMerge.get(route);
    if (!line) this.atMerge.set(route, line = new Set());
    line.add(id);
    return line.values().next().value !== id || !this.canEnterBridge(route, BRIDGE_FLOW.boarding);
  }

  /** Keep travellers inside the cabin or at the reader until the preceding file clears. */
  canEnterBridge(route: PassageLine, direction: 1 | 2 = BRIDGE_FLOW.arriving): boolean {
    for (const [id, c] of this.crossings) {
      // Opposite walks through this visit share the aircraft sill but begin at different indoor points.
      if (c.route.at(-1) === route.at(-1) && (this.bridge[id] !== direction || c.progress - c.tail < CONFIG.turnaround.bridge.gap)) return false;
    }
    return true;
  }

  /** Enter the shared centreline at its end. Local passengers resume on the threshold's indoor
   * cell. Customs bus transfers begin after the arriving party has left the bridge. */
  followBridge(id: number, points: readonly WalkwayPoint[], direction: 1 | 2, transfer?: { x: number; y: number }): void {
    const arriving = direction === BRIDGE_FLOW.arriving;
    const at = arriving ? points.length - 1 : 0;
    const first = points[at];
    const trail = this.approaches.get(id)?.trail;
    this.leaveApproach(id);
    this.leaveCell(id);
    this.x[id] = this.px[id] = first.x;
    this.y[id] = this.py[id] = first.y;
    this.h[id] = this.ph[id] = first.height;
    this.bridge[id] = direction;
    this.act[id] = ACT.bridge;
    this.pose[id] = POSE.standing;
    this.seat[id] = -1;
    const crossing: Crossing = {
      route: points, points, next: at + (arriving ? -1 : 1), transfer,
      progress: 0, limit: 0, tail: this.fileLength(id), move: -1,
    };
    if (!arriving) {
      const sill = points.at(-1)!, plate = points.at(-2)!;
      const dx = sill.x - plate.x, dy = sill.y - plate.y, span = hypot(dx, dy);
      if (span > 0) {
        crossing.door = { ...sill, ux: dx / span, uy: dy / span, index: points.length - 1 };
        crossing.points = this.boardingWalk(id, points);
      }
      if (trail?.length) {
        // The walk ends at points[0]. Keep one copy of the threshold at full precision.
        crossing.file = [...trail.slice(0, -1), ...crossing.points];
      }
    }
    for (let i = 1; i < crossing.points.length; i++) {
      const a = crossing.points[i - 1], b = crossing.points[i];
      crossing.limit += Math.hypot(b.x - a.x, b.y - a.y, b.height - a.height);
    }
    this.crossings.set(id, crossing);
  }

  fileLength(id: number): number {
    return bridgeTail(this.size[id], Math.max(this.luggage[id], this.cabinLuggage[id]));
  }

  /**
   * The points someone boarding by the bridge of `points` walks: those, and on into the vestibule
   * past the aircraft's door, as far as the last of their party and its bags takes to pass through
   * it in single file behind them. Where `followBridge` sends them, and what the way shown of
   * someone not yet on the bridge ends with.
   */
  boardingWalk(id: number, points: readonly WalkwayPoint[]): readonly WalkwayPoint[] {
    const clearance = this.fileLength(id);
    const sill = points.at(-1)!, plate = points.at(-2)!;
    const dx = sill.x - plate.x, dy = sill.y - plate.y, span = hypot(dx, dy);
    if (span <= 0 || clearance <= 0) return points;
    return [...points, { x: sill.x + (dx / span) * clearance, y: sill.y + (dy / span) * clearance, height: sill.height }];
  }

  bridgePoints(id: number): readonly WalkwayPoint[] | undefined { return this.crossings.get(id)?.points; }

  /** The leader's path back through the reader, for placing companions still coming through. */
  readerWalk(id: number): PassageLine | undefined {
    return this.bridge[id] ? this.crossings.get(id)?.file : this.approaches.get(id)?.trail;
  }

  /** Metres along the passage at the drawing time, including turns within one stride. */
  bridgeDistance(id: number, alpha: number): number {
    const c = this.crossings.get(id)!;
    return c.progress - (1 - alpha) * Math.max(0, c.move);
  }

  /** Gait distance along the walk, with zero when this person reaches
   * the sill. Starts negative on boarding and positive after landing. */
  strideFromDoor(id: number, member: number, alpha: number): number {
    const c = this.crossings.get(id)!;
    return this.bridgeDistance(id, alpha) - (c.door ? c.limit - c.tail : 0)
      - bridgeOffset(member, Math.max(this.luggage[id], this.cabinLuggage[id]));
  }

  boardingDoor(id: number): BoardingDoor | undefined { return this.crossings.get(id)?.door; }

  /** Signed distance the leader has walked into the cabin, once the route has reached this door. */
  pastSill(id: number, x: number, y: number): number {
    const crossing = this.crossings.get(id), door = crossing?.door;
    if (!door || crossing!.next <= door.index) return -Infinity;
    return (x - door.x) * door.ux + (y - door.y) * door.uy;
  }

  /** Plan one stride in admission order, independently of recycled person slots. The leader's
   * last stride stops at the end of the private cabin walk for the interpolation frame. */
  private bridgeStride(id: number, c: Crossing, stride: number): void {
    let room = this.bridgeRoom.get(c.route) ?? Infinity;
    if (c.door) {
      const sill = c.limit - c.tail;
      if (c.progress + stride >= sill - CONFIG.turnaround.bridge.gap) {
        room = Math.min(room, sill + (this.events?.cabinRoom?.(id) ?? Infinity));
      }
    }
    c.move = Math.max(0, Math.min(stride, room - c.progress));
    const end = Math.min(c.progress + c.move, c.limit);
    this.bridgeRoom.set(c.route, end - c.tail - CONFIG.turnaround.bridge.gap);
  }

  private crossBridge(id: number, dt: number): void {
    const crossing = this.crossings.get(id)!;
    // A party finishing the reader approach in this tick joined after the planning pass.
    if (crossing.move < 0) this.bridgeStride(id, crossing, this.speed[id] * dt);
    let distance = crossing.move;
    // Retain only the used stride for interpolation. The walk itself still snaps to its
    // final point despite a few millimetres of drift in the Float32 coordinates.
    crossing.move = Math.min(distance, crossing.limit - crossing.progress);
    crossing.progress = Math.min(crossing.limit, crossing.progress + distance);
    const direction = this.bridge[id];
    const arriving = direction === BRIDGE_FLOW.arriving;
    while (crossing.next >= 0 && crossing.next < crossing.points.length) {
      if (distance <= 0) return;
      const goal = crossing.points[crossing.next];
      const dx = goal.x - this.x[id], dy = goal.y - this.y[id], dh = goal.height - this.h[id];
      const length = Math.hypot(dx, dy, dh);
      if (hypot(dx, dy) > 0.001) this.facing[id] = Math.atan2(dy, dx);
      if (length > distance) {
        const fraction = distance / length;
        this.x[id] += dx * fraction;
        this.y[id] += dy * fraction;
        this.h[id] += dh * fraction;
        return;
      }
      this.x[id] = goal.x;
      this.y[id] = goal.y;
      this.h[id] = goal.height;
      distance -= length;
      crossing.next += arriving ? -1 : 1;
      // Keep the final previous/current pair for one interpolation interval before the owner's
      // completion callback releases the party's index. This also covers a solo traveller.
      if (!arriving && crossing.next === crossing.points.length) return;
    }
    this.crossings.delete(id);
    this.bridge[id] = 0;
    this.curbCrossings.delete(id);
    this.curb[id] = 0;
    this.act[id] = ACT.idle;
    if (crossing.door) {
      this.x[id] = crossing.door.x;
      this.y[id] = crossing.door.y;
    }
    if (arriving) {
      if (crossing.transfer) {
        this.x[id] = this.px[id] = crossing.transfer.x;
        this.y[id] = this.py[id] = crossing.transfer.y;
      }
      this.enterCell(id);
    }
    this.events?.bridgeEnded?.(id, direction);
  }

  /**
   * Walk along an outdoor terminal sidewalk, center island and crosswalk between a curb vehicle
   * and an open entrance door. Entering parties take an indoor cell when they clear the threshold;
   * leaving parties remain at the kerb for one interpolation interval before `curbEnded` removes them.
   */
  followCurb(id: number, points: readonly CurbWaypoint[], direction: 1 | 2): void {
    const first = points[0];
    this.leaveCell(id);
    if (direction === CURB_FLOW.entering) {
      this.x[id] = this.px[id] = first.x;
      this.y[id] = this.py[id] = first.y;
      this.h[id] = this.ph[id] = first.height;
    } else {
      this.x[id] = first.x;
      this.y[id] = first.y;
      this.h[id] = first.height;
    }
    const startDwell = first.dwell && first.dwell > 0 ? first.dwell : 0;
    if (startDwell > 0 && first.face !== undefined) {
      this.facing[id] = first.face;
    } else if (points.length >= 2) {
      const dx = points[1].x - first.x;
      const dy = points[1].y - first.y;
      if (hypot(dx, dy) > 0.001) this.facing[id] = Math.atan2(dy, dx);
    }
    this.curb[id] = direction;
    this.act[id] = ACT.curb;
    this.pose[id] = POSE.standing;
    this.seat[id] = -1;
    this.curbCrossings.set(id, { points, next: 1, waited: 0, dwellLeft: startDwell, dwelling: startDwell > 0 });
  }

  /** Final waypoint of an active curb walk (used when redirecting a departing party still outside). */
  curbTarget(id: number): { x: number; y: number } | null {
    const end = this.curbCrossings.get(id)?.points.at(-1);
    return end ? { x: end.x, y: end.y } : null;
  }

  private crossCurb(id: number, distance: number, dt: number): void {
    const crossing = this.curbCrossings.get(id);
    const direction = this.curb[id];
    if (!crossing) {
      this.curb[id] = 0;
      this.act[id] = ACT.idle;
      return;
    }
    const leaving = direction === CURB_FLOW.leaving;
    if (crossing.dwelling) {
      const cur = crossing.points[crossing.next - 1];
      if (cur?.face !== undefined) this.facing[id] = cur.face;
      crossing.dwellLeft -= dt;
      if (crossing.dwellLeft > 0) return;
      crossing.dwelling = false;
      if (cur?.action) this.events?.curbAction?.(id, cur.action);
      if (leaving && crossing.next >= crossing.points.length) {
        crossing.next = crossing.points.length + 1;
        return;
      }
    }
    while (crossing.next < crossing.points.length) {
      if (distance <= 0) return;
      const prev = crossing.points[crossing.next - 1];
      const goal = crossing.points[crossing.next];
      // Yield at a zebra crosswalk curb-cut while oncoming traffic is close on the inner kerb lane.
      if (
        prev?.crosswalk &&
        crossing.waited < MAX_CROSSWALK_WAIT &&
        hypot(this.x[id] - prev.x, this.y[id] - prev.y) < 0.15 &&
        this.events?.crosswalkClear &&
        !this.events.crosswalkClear(prev.crosswalk.innerEdge, prev.crosswalk.innerS)
      ) {
        if (hypot(goal.x - this.x[id], goal.y - this.y[id]) > 0.001) {
          this.facing[id] = Math.atan2(goal.y - this.y[id], goal.x - this.x[id]);
        }
        crossing.waited += dt;
        return;
      }
      crossing.waited = 0;
      const dx = goal.x - this.x[id];
      const dy = goal.y - this.y[id];
      const dh = goal.height - this.h[id];
      const length = Math.hypot(dx, dy, dh);
      if (hypot(dx, dy) > 0.001) this.facing[id] = Math.atan2(dy, dx);
      if (length > distance) {
        const fraction = distance / length;
        this.x[id] += dx * fraction;
        this.y[id] += dy * fraction;
        this.h[id] += dh * fraction;
        return;
      }
      this.x[id] = goal.x;
      this.y[id] = goal.y;
      this.h[id] = goal.height;
      distance -= length;
      crossing.next += 1;
      if (goal.dwell && goal.dwell > 0) {
        crossing.dwelling = true;
        crossing.dwellLeft = goal.dwell;
        if (goal.face !== undefined) this.facing[id] = goal.face;
        return;
      }
      if (goal.action) this.events?.curbAction?.(id, goal.action);
      if (leaving && crossing.next === crossing.points.length) return;
    }
    this.curbCrossings.delete(id);
    this.curb[id] = 0;
    this.act[id] = ACT.idle;
    if (!leaving) {
      this.enterCell(id);
      if (this.cell[id] >= 0) this.h[id] = this.floorHeight(this.floor[id], this.cell[id]);
    }
    this.events?.curbEnded?.(id, direction);
  }

  private enterCell(id: number): void {
    const grid = this.grids[this.floor[id]];
    if (!grid) {
      this.cell[id] = -1;
      return;
    }
    const cell = cellToTake(grid, this.x[id], this.y[id], ENTER_REACH, this.obstacles?.[this.floor[id]]);
    this.cell[id] = cell;
    if (cell >= 0 && !this.dry) grid.occupancy[cell] += 1;
  }

  private leaveCell(id: number): void {
    const grid = this.grids[this.floor[id]];
    const cell = this.cell[id];
    if (grid && cell >= 0 && grid.occupancy[cell] > 0 && !this.dry) grid.occupancy[cell] -= 1;
    this.cell[id] = -1;
  }

  private next(id: number): void {
    this.pc[id] += 1;
    this.act[id] = ACT.idle;
  }

  /** Advance the people whose turn it is: those with `id % phases === phase`, by `dt` seconds. */
  step(now: number, dt: number, phase: number, phases: number): void {
    this.bridgeRoom.clear();
    for (const [id, c] of this.crossings) {
      this.bridgeStride(id, c, phases === 1 || id % phases === phase ? this.speed[id] * dt : 0);
    }
    if (phase === 0) {
      this.sweepTick += 1;
      if (this.sweepTick % FIELD_SWEEP_STEPS === 0) this.sweepGoalCache();
    }
    // The arrays, held here: only `grow` puts new ones in their place, all of them at once, as
    // someone is added during a turn, which is looked for after each.
    let { alive, x, y, h, px, py, ph, act, until, pc, length } = this;
    for (let id = phase; id < this.high; id += phases) {
      if (!alive[id]) continue;
      px[id] = x[id];
      py[id] = y[id];
      ph[id] = h[id];
      // Standing or away until a time not yet come, or at the end of their script: `advance` does
      // nothing for them, and over half of everyone at every step is one of these (9 December).
      const doing = act[id];
      if ((doing === ACT.wait || doing === ACT.away) && now < until[id]) continue;
      if (doing === ACT.idle && pc[id] >= length[id]) continue;
      this.advance(id, now, dt);
      if (this.alive !== alive) ({ alive, x, y, h, px, py, ph, act, until, pc, length } = this);
    }
    // Includes detours on the walking grid. Previewing a planned walk never comes through here.
    for (const [id, { trail }] of this.approaches) {
      if (trail) trackReader(trail, x[id], y[id], h[id]);
    }
  }

  /** One person on by `dt` seconds: the steps of their script that take no time, and then what they are doing. */
  private advance(id: number, now: number, dt: number): void {
    // Start steps until one takes time; a script may chain several instant ones.
    for (let guard = 0; guard < 6 && this.act[id] === ACT.idle; guard += 1) {
      if (this.pc[id] >= this.length[id]) break;
      if (!this.begin(id, now)) break;
    }
    if (!this.alive[id] || this.dryOver) return;
    if (this.approaches.size && !this.dry && (this.act[id] === ACT.walk || this.act[id] === ACT.toPoint) &&
        this.waitsAtMerge(id, this.speed[id] * dt)) return;
    switch (this.act[id]) {
      case ACT.bridge:
        this.crossBridge(id, dt);
        break;
      case ACT.curb:
        this.crossCurb(id, this.speed[id] * dt, dt);
        break;
      case ACT.walk:
        this.walk(id, dt);
        break;
      case ACT.toPoint: {
        // By the corners of the way round what stands between, where there is something; then there.
        const way = this.routes[id];
        if (way) {
          if (this.moveTowards(id, way[0], way[1], this.speed[id] * dt)) {
            way.splice(0, 2);
            if (!way.length) this.routes[id] = undefined;
          }
        } else if (this.moveTowards(id, this.tx[id], this.ty[id], this.speed[id] * dt)) this.reached(id);
        break;
      }
      case ACT.exit: {
        // Out through the lane, past the reader, or aside in front of the booth and on past it;
        // then on with the script. Through a lane by the points of its way out, standing at each
        // as long as it says: in the scanner, at the end of the belt.
        const exit = this.exits.get(id);
        if (!Number.isNaN(this.viaX[id])) {
          if (this.moveTowards(id, this.viaX[id], this.viaY[id], this.speed[id] * dt)) this.viaX[id] = NaN;
        } else if (exit && exit.at < exit.way.length) {
          if (exit.standing) {
            if (now < this.until[id]) break;
            exit.standing = false;
            exit.at += 1;
          } else {
            const stop = exit.way[exit.at];
            if (this.moveTowards(id, stop.x, stop.y, this.speed[id] * dt)) {
              if (this.stopAt(id, stop, now, exit.queue, exit.server, exit.at)) exit.standing = true;
              else exit.at += 1;
            }
          }
        } else if (this.moveTowards(id, this.tx[id], this.ty[id], this.speed[id] * dt)) {
          this.exits.delete(id);
          this.act[id] = ACT.idle;
        }
        break;
      }
      case ACT.queued: {
        const line = this.queues[this.queue[id]];
        const pace = this.speed[id] * 1.2 * dt;
        if (!line) this.moveTowards(id, this.tx[id], this.ty[id], pace);
        else if (this.lineAt[id] >= 0) this.moveUp(id, line, pace);
        else {
          // To the line: to where its end was on joining it, round whatever stands on the floor
          // between, round the outside of its ropes to the way in, and between them round the turns
          // of its lanes. To a place in the crowd past its file, which is on no line, round the
          // outside of the ropes to wherever that now is, and never in between them: a place in the
          // crowd may be hard by a rope, and whoever stood there was taken for someone in a lane,
          // sent along it to the way in, and from there back round, without end.
          const joining = this.lineAt[id] === JOINING;
          const to = joining ? this.joinAhead[id] : this.queueAhead[id];
          const turn = line.approach(this.x[id], this.y[id], to, this.tx[id], this.ty[id], this.way) || ((joining || !line.inCrowd(to)) && line.waypoint(this.x[id], this.y[id], to, this.way));
          if (turn) this.goRound(id, this.way.x, this.way.y, pace, line);
          else if (this.goRound(id, this.tx[id], this.ty[id], pace, line)) {
            // There: on the line from here, but in the crowd past its file, which is on none. Shown
            // their way, someone in the crowd goes on from the file's end as they will when it is theirs.
            if (joining || !line.inCrowd(to)) this.lineAt[id] = to;
            else if (this.dry) {
              // To the file's end, round what stands between, and onto it there (sent to it as to
              // any place in the line, they were turned back and forth between two of its bends).
              const end = line.roped + line.tailRoom;
              this.standAt(id, line, end);
              const [ex, ey] = [this.spot.x, this.spot.y];
              const floor = this.floor[id];
              const obs = this.obstacles?.[floor];
              let way = obs?.crosses(this.x[id], this.y[id], ex, ey) ? this.roundOn(floor)?.route(this.x[id], this.y[id], ex, ey) : null;
              if (!way && obs?.crosses(this.x[id], this.y[id], ex, ey)) {
                // When the local corner graph finds no route from a tight crowd spot, step around
                // the queue's own rope corners (`line.approach`) until the file's end is clear.
                for (let hops = 0; hops < 4 && obs.crosses(this.x[id], this.y[id], ex, ey); hops += 1) {
                  if (!line.approach(this.x[id], this.y[id], end, ex, ey, this.way)) break;
                  const ax = this.way.x;
                  const ay = this.way.y;
                  if (hypot(ax - this.x[id], ay - this.y[id]) < 0.05) break;
                  this.x[id] = ax;
                  this.y[id] = ay;
                  this.standOn(id);
                  this.mark(id);
                  if (obs.crosses(ax, ay, ex, ey)) {
                    way = this.roundOn(floor)?.route(ax, ay, ex, ey) ?? null;
                    if (way) break;
                  }
                }
              }
              for (const [x, y] of way ? Array.from({ length: way.length / 2 }, (_, k) => [way[k * 2], way[k * 2 + 1]]) : [[ex, ey]]) {
                this.x[id] = x;
                this.y[id] = y;
                this.standOn(id);
                this.mark(id);
              }
              this.lineAt[id] = end;
            }
          }
        }
        break;
      }
      case ACT.served:
        this.approachServer(id, this.speed[id] * dt, now);
        break;
      case ACT.wait:
        if (now >= this.until[id]) this.next(id);
        break;
      case ACT.away:
        if (now >= this.until[id]) {
          this.enterCell(id);
          this.next(id);
        }
        break;
      default:
        break;
    }
  }

  /**
   * At the point being walked to: up out of a seat, on with the step that got them up; in front of
   * the seat held, into it; else there, to sit down or face the way the point says, and on.
   */
  private reached(id: number): void {
    const aim = this.aim[id];
    if (aim === RISE) {
      this.aim[id] = -1;
      this.act[id] = ACT.idle;
      return;
    }
    if (aim === TO_SEAT) {
      const seat = this.seat[id];
      this.aim[id] = SEAT;
      this.tx[id] = this.seats[seat * 3];
      this.ty[id] = this.seats[seat * 3 + 1];
      return;
    }
    this.arrive(id);
    this.next(id);
  }

  /** The ways round what stands on a floor, for those who must go round something there; none where nothing is kept clear of. */
  private roundOn(floor: number): WaysRound | undefined {
    const levels = this.obstacles;
    if (!levels) return undefined;
    if (this.roundsOf.levels !== levels || this.roundsOf.aisles !== this.claimAisles) {
      // The floor plan and its fields stay fixed while these levels are in use.
      retainLookAhead(this.stretch);
      this.rounds.length = 0;
      this.roundsOf = { levels, aisles: this.claimAisles };
    }
    let round = this.rounds[floor];
    if (round === undefined) {
      const [grid, level] = [this.grids[floor], levels[floor]];
      round = this.rounds[floor] = grid && level ? new WaysRound(grid, level, CONFIG.walking.round, floor === 0 && this.claimAisles ? this.aisleClear : null) : null;
    }
    return round ?? undefined;
  }

  /**
   * The way to a point for someone setting out to it: straight where nothing stands between, else
   * round what does, by corners it then keeps to (`routes`). False where there is no way round near.
   */
  private routeTo(id: number, x: number, y: number): boolean {
    this.routes[id] = undefined;
    const floor = this.floor[id];
    const level = this.obstacles?.[floor];
    if (!level || !level.crosses(this.x[id], this.y[id], x, y)) return true;
    const round = this.roundOn(floor);
    // A chair can be only a few metres away across a long row of
    // boarding ropes. Go around their end on the final approach.
    const way = round?.route(this.x[id], this.y[id], x, y)
      ?? (this.aim[id] === TO_SEAT && hypot(this.x[id] - x, this.y[id] - y) <= LINE_NEAR
        ? round?.route(this.x[id], this.y[id], x, y, true) : null);
    if (!way) return false;
    if (way.length > 2) this.routes[id] = way.slice(0, -2);
    if (!this.dry) this.rounded += 1;
    return true;
  }

  /**
   * Sets someone off to a point: straight, or round what stands between; with no way round near, as
   * to a seat or a shelf in the next room, the long way, down the walking grid to the cell the
   * point is in and on from there (`walked`); and straight through only where that is no way
   * either, the point in no cell or in the one they are in, as a post inside its own desk. Until
   * 8 December everyone with no way round near went straight, through the walls and seats between.
   */
  private toPoint(id: number, x: number, y: number): void {
    this.tx[id] = x;
    this.ty[id] = y;
    this.act[id] = ACT.toPoint;
    if (this.routeTo(id, x, y)) return;
    const floor = this.floor[id];
    const grid = this.grids[floor];
    const cell = grid ? grid.cellAt(x, y) : -1;
    this.syncFloorCell(id);
    if (cell < 0 || this.cell[id] < 0 || this.cell[id] === cell) {
      if (!this.dry) this.forced += 1;
      return;
    }
    const key = floor * 0x100000 + cell;
    let field = this.cellFields.get(key);
    if (field === undefined) this.cellFields.set(key, (field = this.addGoalField(floor, [cell], grid.cx[cell], grid.cy[cell])));
    this.tx[id] = field;
    this.toward[id] = -1;
    this.act[id] = ACT.walk;
  }

  /**
   * A step towards (gx, gy) for someone crossing the floor to a line: straight, where that crosses
   * nothing walkers keep clear of; else by the corners of a way round it, found once and then kept
   * to all the way, wherever the line would send them from each corner of it (asked again at each,
   * it sent them back and forth between two ways round); straight through only where there is no
   * way round near. Not round the line's own ropes, which the line itself takes them round and in
   * between (`ServiceQueue.approach`). True once at (gx, gy).
   */
  private goRound(id: number, gx: number, gy: number, distance: number, line: ServiceQueue): boolean {
    let way = this.routes[id];
    if (!way) {
      const floor = this.floor[id];
      const level = this.obstacles?.[floor];
      const [x, y] = [this.x[id], this.y[id]];
      if (!level || line.between(x, y) || line.between(gx, gy) || !level.crosses(x, y, gx, gy)) return this.moveTowards(id, gx, gy, distance);
      const found = this.roundOn(floor)?.route(x, y, gx, gy);
      if (!this.dry) {
        if (found) this.rounded += 1;
        else this.forced += 1;
      }
      way = found ?? [gx, gy];
      this.routes[id] = way;
    }
    if (!this.moveTowards(id, way[0], way[1], distance)) return false;
    if (way.length > 2) {
      way.splice(0, 2);
      return false;
    }
    this.routes[id] = undefined;
    return way[0] === gx && way[1] === gy;
  }

  /**
   * Up the line to their place in it, for someone on it: along it, between its ropes and round the
   * turns of its lanes, and along its file past them, never across from one stretch of it to
   * another. Shown their way (`plannedPath`), all the way up it turn by turn, and from its head to
   * the counter likeliest to call them: one open with nobody at it, as they will be called when
   * their turn comes.
   */
  private moveUp(id: number, line: ServiceQueue, distance: number): void {
    const to = this.dry ? 0 : this.queueAhead[id];
    const at = this.lineAt[id];
    if (at <= to) {
      if (this.dry) {
        const servers = line.servers;
        let server = servers.findIndex((s) => s.open && s.attended && s.serving < 0);
        if (server < 0) server = servers.findIndex((s) => s.open && s.attended);
        if (server < 0) server = servers.findIndex((s) => s.open);
        this.callTo(id, line, Math.max(0, server));
      }
      return;
    }
    let next = Math.max(to, this.dry ? line.turnBefore(at) : at - distance);
    let placed = false;
    if (!this.dry) {
      // No further in a step than they walk. Everyone stands a little to one side of the line's
      // middle, and where the line turns that side swings round with it: a step along the line
      // there is more than a step over the floor (up to 0.4 m more, at each turn of every lane,
      // until 8 December). So only as far up the line as is a step from where they stand; and
      // where the swing alone is more than a step, as for someone slow, straight across it.
      const x = this.x[id];
      const y = this.y[id];
      const lim = distance + 1e-6;
      this.standAt(id, line, at);
      if (hypot(this.spot.x - x, this.spot.y - y) > lim) {
        // Not at their place yet, having cut across a turn: on to it.
        this.stepTo(id, this.spot.x, this.spot.y, distance);
        return;
      }
      this.standAt(id, line, next);
      if (hypot(this.spot.x - x, this.spot.y - y) > lim) {
        let near = at;
        let far = next;
        for (let k = 0; k < 10; k += 1) {
          const mid = (near + far) / 2;
          this.standAt(id, line, mid);
          if (hypot(this.spot.x - x, this.spot.y - y) <= lim) near = mid;
          else far = mid;
        }
        if (at - near < 1e-3) {
          // The swing at the turn they stand before is more than a step: past the turn in the
          // line, and over the floor a step towards their place there.
          this.lineAt[id] = Math.max(to, line.turnBefore(at) - 1e-3);
          this.standAt(id, line, this.lineAt[id]);
          this.stepTo(id, this.spot.x, this.spot.y, distance);
          return;
        }
        next = near;
      } else {
        // The trial spot is already the one we need. Only the crowd past
        // the file can change a person's place while looking for it.
        placed = !line.inCrowd(next);
      }
    }
    this.lineAt[id] = next;
    if (!placed) this.standAt(id, line, next);
    this.x[id] = this.spot.x;
    this.y[id] = this.spot.y;
    this.standOn(id);
    this.mark(id);
  }

  /** A step of `distance` metres straight towards a place, or onto it when that near. */
  private stepTo(id: number, x: number, y: number, distance: number): void {
    const [dx, dy] = [x - this.x[id], y - this.y[id]];
    const d = hypot(dx, dy);
    const share = d > distance ? distance / d : 1;
    this.x[id] += dx * share;
    this.y[id] += dy * share;
    this.standOn(id);
    this.mark(id);
  }

  /** Start of the current timed stay, so a motion can fit entirely within
   * the stay even if it first comes into view partway through. */
  stayStarted(id: number): number | undefined {
    if (this.act[id] !== ACT.wait) return;
    const at = id * STEPS * 2 + this.pc[id] * 2;
    if (this.script[at] === STEP.wait) return this.until[id] - this.script[at + 1];
  }

  /** Reached the point or seat being walked to: sit down, or face the way the point says. */
  private arrive(id: number): void {
    const aim = this.aim[id];
    const seat = this.seat[id];
    if (aim === SEAT && seat >= 0) {
      this.pose[id] = POSE.sitting;
      this.facing[id] = this.seats[seat * 3 + 2];
    } else if (aim >= 0 && !Number.isNaN(this.pointFacing[aim])) this.facing[id] = this.pointFacing[aim];
  }

  /** Start the current step. Returns false when the person is gone or the step is waiting. */
  private begin(id: number, now: number): boolean {
    const at = id * STEPS * 2 + this.pc[id] * 2;
    const kind = this.script[at];
    const arg = this.script[at + 1];
    // Anything that moves them gets them up out of their seat first, and gives it up: out of it
    // the way they came into it, to the floor in front, from where the step that got them up
    // begins (walked on from the seat itself, they went through the seats beside and behind it).
    // So does someone told to go elsewhere while stepping into their seat.
    if (kind !== STEP.wait && kind !== STEP.delay && kind !== STEP.until && kind !== STEP.notify) {
      const seat = this.seat[id];
      if (this.pose[id] === POSE.sitting || (this.aim[id] === SEAT && seat >= 0)) {
        this.pose[id] = POSE.standing;
        this.seat[id] = -1;
        this.aim[id] = -1;
        const walks = kind === STEP.walk || kind === STEP.point || kind === STEP.sit || kind === STEP.queue;
        if (walks && seat >= 0 && this.entries.length > seat * 2 + 1 && hypot(this.entries[seat * 2] - this.x[id], this.entries[seat * 2 + 1] - this.y[id]) > 0.05) {
          this.tx[id] = this.entries[seat * 2];
          this.ty[id] = this.entries[seat * 2 + 1];
          this.routes[id] = undefined;
          this.aim[id] = RISE;
          this.act[id] = ACT.toPoint;
          return false;
        }
      }
      // Reassigned on the way to a row, before stepping into the seat.
      // Nobody needs to walk back to a seat they only held.
      if (seat >= 0 && kind !== STEP.sit) this.seat[id] = -1;
      this.aim[id] = -1;
    }
    switch (kind) {
      case STEP.walk:
        if (this.fieldFloor[arg] !== this.floor[id]) {
          this.next(id);
          return true;
        }
        // From the cell they are in now, if a line, a desk or a straight walk to a point since their
        // last walk has taken them beyond the cell it left them in and those beside it, as through a
        // checkpoint's lane (on 30 November the walk off it set off back toward the line). Nearer,
        // that cell is still the way they came, round what they stepped in among: a seat, a podium.
        // Off the grid, in no cell, they are near it if within a cell and a half of its middle.
        const grid = this.grids[this.floor[id]];
        const [last, here] = [this.cell[id], grid ? grid.cellAt(this.x[id], this.y[id]) : -1];
        let near = false;
        if (grid && last >= 0 && here >= 0) for (let k = -1; k < 8 && !near; k += 1) near = (k < 0 ? last : grid.neighbours[last * 8 + k]) === here;
        else if (grid && last >= 0) near = hypot(this.x[id] - grid.cx[last], this.y[id] - grid.cy[last]) < grid.cell * 1.5;
        if (!near) this.syncFloorCell(id);
        this.tx[id] = arg;
        this.toward[id] = -1;
        this.routes[id] = undefined;
        this.act[id] = ACT.walk;
        return false;
      case STEP.point: {
        this.aim[id] = arg;
        const own = this.pointOwn[arg];
        // Someone sent back halfway along a fixed walk needs a route from where they actually are.
        if (own && (own === true || hypot(this.x[id] - own.from[0], this.y[id] - own.from[1]) < 0.01)) {
          this.routes[id] = own === true || !own.via.length ? undefined : own.via.slice();
          this.tx[id] = this.points[arg * 2];
          this.ty[id] = this.points[arg * 2 + 1];
          this.act[id] = ACT.toPoint;
        } else this.toPoint(id, this.points[arg * 2], this.points[arg * 2 + 1]);
        return false;
      }
      case STEP.sit: {
        const [sx, sy] = [this.seats[arg * 3], this.seats[arg * 3 + 1]];
        this.seat[id] = arg;
        this.routes[id] = undefined;
        // In it already, as a party put in its seats at the start of a day.
        if (hypot(this.x[id] - sx, this.y[id] - sy) < 0.05) {
          this.aim[id] = SEAT;
          this.arrive(id);
          this.next(id);
          return true;
        }
        if (this.entries.length > arg * 2 + 1) {
          // To the floor in front of it, round the seats and whatever else is between; then into it.
          this.aim[id] = TO_SEAT;
          this.toPoint(id, this.entries[arg * 2], this.entries[arg * 2 + 1]);
        } else {
          this.tx[id] = sx;
          this.ty[id] = sy;
          this.aim[id] = SEAT;
          this.act[id] = ACT.toPoint;
        }
        return false;
      }
      case STEP.queue: {
        const queue = this.queues[arg];
        // The tail: as much line ahead as everyone already in it takes up.
        let ahead = 0;
        for (const other of queue.line) ahead += this.room(other);
        this.queue[id] = arg;
        this.routes[id] = undefined;
        if (this.dry) {
          // Shown, not joined: called at once where nobody waits and a counter is free, as they would be.
          const free = queue.servers.findIndex((s) => s.open && s.attended && s.serving < 0);
          if (!queue.line.length && free >= 0) {
            this.callTo(id, queue, free);
            return false;
          }
        } else queue.join(id, now);
        this.act[id] = ACT.queued;
        // Where the line ends now is where they walk to, and from there up it: its end may have
        // moved up by the time they are there, and until 8 December they made for wherever it then
        // was, across the floor and whatever stood on it, on a way nobody could have shown them.
        this.standAt(id, queue, ahead);
        this.tx[id] = this.spot.x;
        this.ty[id] = this.spot.y;
        this.queueAhead[id] = ahead;
        this.joinAhead[id] = ahead;
        this.lineAt[id] = queue.inCrowd(ahead) ? OFF_LINE : JOINING;
        return false;
      }
      case STEP.wait:
      case STEP.delay:
        // The tick ending ACT.wait advances the script. The following step
        // starts one tick later. Account for it here, since script arguments
        // are whole numbers but a tick can be a fraction of a second.
        this.until[id] = now + arg - (kind === STEP.delay ? CONFIG.dt : 0);
        this.act[id] = ACT.wait;
        return false;
      case STEP.until:
        // Shown their way, they go on as they will once what they wait for has come.
        if (this.signals[arg] || this.dry) {
          this.next(id);
          return true;
        }
        this.until[id] = now + 2;
        this.act[id] = ACT.wait;
        // Come back to this same step when the short wait ends.
        this.pc[id] -= 1;
        return false;
      case STEP.away:
        if (this.dry) {
          this.next(id);
          return true;
        }
        this.leaveCell(id);
        this.until[id] = now + arg;
        this.act[id] = ACT.away;
        return false;
      case STEP.floor: {
        const [x0, y0, h0] = [this.x[id], this.y[id], this.h[id]];
        this.leaveCell(id);
        this.floor[id] = arg;
        const grid = this.grids[arg];
        const nearest = grid ? grid.nearestCell(x0, y0, ENTER_REACH) : -1;
        const landings = this.dry ? { count: 0, moved: 0, far: 0, longest: 0, none: 0 } : this.landings;
        landings.count += 1;
        if (nearest < 0) {
          this.cell[id] = -1;
          if (grid) landings.none += 1;
        } else if (Math.abs(this.floorHeight(arg, nearest) - h0) < 0.01) {
          // On one slab with the floor they left, as past a checkpoint's lanes onto the gates' floor
          // or out of Boarding Area A onto the claim halls' beside it: where they stand, from where
          // they walk on to the cell they take, the nearest they can see (`enterCell`), or on by
          // points of their own, as an officer from a checkpoint's door at the screened end of its
          // lanes on the gates' floor goes to a lane on check-in's. With no cell in sight they keep
          // where they stand too: put at the nearest's middle, such an officer was 38 m from the door.
          this.enterCell(id);
          this.h[id] = this.floorHeight(arg, this.cell[id]);
        } else {
          // To another storey, by stairs, an escalator or a lift: where they stand if that is in a
          // cell of the new floor with nothing walkers keep clear of between there and its middle, as
          // the glass along a road the floor stops short of is, which a point at a corner of a cell
          // by the road may be beyond; else at the middle of the nearest cell (review 0 of work unit
          // 9, F10: until 4 December anyone in a cell of the new floor stayed where they stood, beyond
          // the glass or not, and anyone off its cells was put at the nearest's middle, on one slab
          // too, 4 to 9 m on at the checkpoints and exits, through what was between).
          if (grid.cellAt(x0, y0) !== nearest || this.obstacles?.[arg]?.crosses(grid.cx[nearest], grid.cy[nearest], x0, y0)) {
            [this.x[id], this.y[id]] = [grid.cx[nearest], grid.cy[nearest]];
            const moved = hypot(this.x[id] - x0, this.y[id] - y0);
            landings.moved += 1;
            if (moved > grid.cell) landings.far += 1;
            landings.longest = Math.max(landings.longest, moved);
          }
          this.cell[id] = nearest;
          if (!this.dry) grid.occupancy[nearest] += 1;
          this.h[id] = this.floorHeight(arg, nearest);
        }
        this.mark(id);
        this.next(id);
        return true;
      }
      case STEP.notify:
        this.next(id);
        // Shown their way, they go on with what is left of their script: what its owner will then
        // tell them is the owner's to say (`plannedPath`'s `onward`).
        if (this.dry) return true;
        this.events?.notify(id, arg);
        return this.alive[id] === 1;
      case STEP.leave:
        if (this.dry) {
          this.dryOver = true;
          return false;
        }
        this.events?.left(id);
        this.remove(id);
        return false;
      default:
        this.next(id);
        return true;
    }
  }

  private walk(id: number, dt: number): void {
    const grid = this.grids[this.floor[id]];
    const field = this.fieldOf(this.tx[id] | 0);
    const cell = this.cell[id];
    if (grid && cell < 0 && !this.dry) this.noCell += 1;
    if (!grid || cell < 0) {
      this.walked(id);
      return;
    }
    // A walk is stretches, each straight to somewhere nearer the goal: to where the walker stands in
    // a cell further down the field, the furthest ahead it can reach a body's width clear of the
    // walls, ropes, furniture and seats; by the corners of a way round them where none is in sight;
    // and through them only where the field itself goes through with no way round near, where the
    // map draws a wall and no door (`nextStretch`, src/sim/behaviour/walking/steering.ts). It
    // chooses on setting out and at the end of each stretch, never between: where it walks does not
    // turn on when it is asked or how fast a crowd lets it go, so its way can be shown before it is
    // walked (`plannedPath`). Until 8 December it chose again on coming into every cell, from
    // wherever in it the step put it, one cell ahead: down a hall aslant the grid it wove from side
    // to side, and through the seats, which nothing kept it clear of.
    if (this.toward[id] < 0) {
      if (field[cell] <= ARRIVED) {
        this.walked(id);
        return;
      }
      if (field[cell] === UNREACHABLE) {
        // Cut off from the goal on this floor: walk straight for it.
        if (!this.dry) this.cutOff += 1;
        if (this.aim[id] !== -1) {
          this.walked(id);
          return;
        }
        const f = this.tx[id] | 0;
        this.tx[id] = this.fieldGoal[f * 2];
        this.ty[id] = this.fieldGoal[f * 2 + 1];
        if (!this.routeTo(id, this.tx[id], this.ty[id]) && !this.dry) this.forced += 1;
        this.act[id] = ACT.toPoint;
        return;
      }
      if (!this.setOut(id, grid, field, cell)) return;
    }
    const way = this.routes[id];
    const gx = way ? way[0] : this.placeX[id];
    const gy = way ? way[1] : this.placeY[id];
    // Crowding in the cell just ahead slows the pace.
    const dx = gx - this.x[id];
    const dy = gy - this.y[id];
    const far = hypot(dx, dy);
    const ahead = far > grid.cell ? grid.cellAt(this.x[id] + (dx / far) * grid.cell, this.y[id] + (dy / far) * grid.cell) : grid.cellAt(gx, gy);
    const pace = ahead >= 0 ? paceIn(CROWD, grid.occupancy[ahead]) : 1;

    // We already measured the step to find the crowd ahead. At baggage
    // claim the belts can still send us round a different corner.
    const distance = this.speed[id] * pace * dt;
    const there = this.floor[id] === 0 && this.claimAisles
      ? this.moveTowards(id, gx, gy, distance)
      : this.straight(id, gx, gy, distance, dx, dy, far);
    const now = this.lastStandCell;
    if (now >= 0 && now !== cell) {
      if (!this.dry) {
        if (grid.occupancy[cell] > 0) grid.occupancy[cell] -= 1;
        grid.occupancy[now] += 1;
      }
      this.cell[id] = now;
    }
    if (!there) return;
    if (way) {
      // On to the next corner. A stretch ends at the first corner of its way round nearer the goal
      // than where it was to end (`nextStretch`), so none on the way is.
      way.splice(0, 2);
      if (!way.length) this.routes[id] = undefined;
      return;
    }
    // At the end of the stretch: there, or on by the next.
    if (field[this.cell[id]] <= ARRIVED) this.walked(id);
    else this.setOut(id, grid, field, this.cell[id]);
  }

  /**
   * A walk down a field is over: on with the script; or, where it was the long way to a point or
   * to the floor in front of the seat held (`toPoint`), on to that from the cell it is in.
   */
  private walked(id: number): void {
    this.toward[id] = -1;
    this.routes[id] = undefined;
    const aim = this.aim[id];
    const seat = this.seat[id];
    if (aim === TO_SEAT && seat >= 0) {
      this.tx[id] = this.entries[seat * 2];
      this.ty[id] = this.entries[seat * 2 + 1];
    } else if (aim >= 0) {
      this.tx[id] = this.points[aim * 2];
      this.ty[id] = this.points[aim * 2 + 1];
    } else {
      this.next(id);
      return;
    }
    if (!this.routeTo(id, this.tx[id], this.ty[id]) && !this.dry) this.forced += 1;
    this.act[id] = ACT.toPoint;
  }

  /** Whether any floor has walking floor at (x, y), at height `h`. */
  private overFloor(x: number, y: number, h: number): boolean {
    for (let f = 0; f < this.grids.length; f += 1) {
      const c = this.grids[f]?.cellAt(x, y) ?? -1;
      if (c >= 0 && Math.abs(this.floorHeight(f, c) - h) < 0.01) return true;
    }
    return false;
  }

  /** Whether a straight line is over walking floor at height `h` all along, of any floor, by `grid`'s columns and rows. */
  private overFloorAlong(grid: NavGrid, h: number): (ax: number, ay: number, bx: number, by: number) => boolean {
    const on = (c: number, r: number): boolean => this.overFloor(grid.x0 + (c + 0.5) * grid.cell, grid.y0 + (r + 0.5) * grid.cell, h);
    return (ax, ay, bx, by) => grid.alongFloor(ax, ay, bx, by, on);
  }

  /** Chooses the next stretch of someone's walk down a field, from where they stand; false, and the walk over, with nowhere to go. */
  private setOut(id: number, grid: NavGrid, field: Uint16Array, cell: number): boolean {
    const floor = this.floor[id];
    const s = this.stretch;
    const aisles = floor === 0 && this.claimAisles ? this.aisleClear : undefined;
    // Off this floor's grid a stretch counts only what stands between (`nextStretch`). Where they
    // stand over another floor at their height, as just come onto this one from it on one slab,
    // each stretch it picks keeps over floor all along, of the one or the other. Out of the gates by
    // Checkpoint F's way out, from the gates' floor at the edge of the hall's, a walk went straight
    // across a corner where neither floor is (seed 8 from 07:00, 10 December), and past Checkpoint
    // B onto the gates' floor the way to Gate B4 across a gap where neither is.
    const x = this.x[id];
    const y = this.y[id];
    const h = this.h[id];
    const slab = grid.cellAt(x, y) < 0 && this.overFloor(x, y, h) ? this.overFloorAlong(grid, h) : undefined;
    const also = aisles && slab ? (ax: number, ay: number, bx: number, by: number): boolean => aisles(ax, ay, bx, by) && slab(ax, ay, bx, by) : aisles ?? slab;
    if (!nextStretch(grid, field, x, y, cell, this.ox[id], this.oy[id], preference(id), this.obstacles?.[floor], this.roundOn(floor), LOOK, also, s)) {
      this.walked(id);
      return false;
    }
    if (slab && s.forced && cell >= 0 && !slab(x, y, s.x, s.y) && slab(x, y, grid.cx[cell], grid.cy[cell])) {
      s.cell = cell;
      s.x = grid.cx[cell];
      s.y = grid.cy[cell];
      s.via = null;
    }
    const after = id * STEPS * 2 + (this.pc[id] + 1) * 2;
    if (field[s.cell] <= ARRIVED && this.aim[id] === -1 && this.pc[id] + 1 < this.length[id] && this.script[after] === STEP.point && !this.pointOwn[this.script[after + 1]]) {
      const pt = this.script[after + 1] * 2;
      const px = this.points[pt];
      const py = this.points[pt + 1];
      const level = this.obstacles?.[floor];
      const width = level ? Math.min(LOOK.clear, level.clearance(x, y, LOOK.clear) * 0.98) : 0;
      if (grid.cellAt(x, y) >= 0 && grid.alongFloor(x, y, px, py) && !(level && (width > 0.001 ? level.within(x, y, px, py, width) : level.crosses(x, y, px, py))) && (!also || also(x, y, px, py))) {
        this.walked(id);
        return false;
      }
    }
    // The field may end inside the boarding lane when a seat is beside
    // it. Try the seat entrance itself before stepping through a rope.
    if (s.forced && this.aim[id] === TO_SEAT && this.seat[id] >= 0) {
      const i = this.seat[id] * 2;
      const px = this.entries[i], py = this.entries[i + 1];
      if (hypot(x - px, y - py) <= LINE_NEAR && this.routeTo(id, px, py)) {
        this.toward[id] = -1;
        this.tx[id] = px;
        this.ty[id] = py;
        this.act[id] = ACT.toPoint;
        return false;
      }
    }
    // A step through something, with a line to join next and where the walk ends near: onto the
    // line from here, which takes them round its own ropes (a gate's door is at the head of its
    // boarding line, inside them).
    if (s.forced && this.aim[id] === -1 && this.pc[id] + 1 < this.length[id] && this.script[id * STEPS * 2 + (this.pc[id] + 1) * 2] === STEP.queue) {
      const f = this.tx[id] | 0;
      if (hypot(this.fieldGoal[f * 2] - this.x[id], this.fieldGoal[f * 2 + 1] - this.y[id]) < LINE_NEAR) {
        this.walked(id);
        return false;
      }
    }
    this.toward[id] = s.cell;
    this.placeX[id] = s.x;
    this.placeY[id] = s.y;
    if (s.via) this.routes[id] = s.via;
    else this.routes[id] = undefined;
    if (!this.dry) {
      if (s.forced) this.forced += 1;
      if (s.via) this.rounded += 1;
    }
    return true;
  }

  /** Someone called from the side of a bank of lanes first gets behind their mouths, then
   * crosses the clear aisle to their own lane. A diagonal from the side cuts through its neighbours. */
  private approachServer(id: number, distance: number, now: number): void {
    // Out of the line first, the way it goes: along its lanes to the head, and out where the ropes
    // leave the first lane open; from however far back they are called (on 30 November those
    // called still walking up a long empty line, Customs G's 311 m after a flight came in, went
    // straight for their booth across its ropes and the walls beyond).
    const line = this.queue[id] >= 0 ? this.queues[this.queue[id]] : undefined;
    if (this.leavingLine[id] === 2) {
      // Called from outside the ropes, as on joining a line with nobody in it and a server free:
      // round them, clear of what stands by the line, to the step beyond its head, and on from there
      // as anyone called from in it (straight to the server, they went across the line and the
      // walls beyond it).
      if (line && !line.between(this.x[id], this.y[id])) {
        line.headExit(this.spot);
        if (line.approach(this.x[id], this.y[id], Infinity, this.spot.x, this.spot.y, this.way)) {
          this.moveTowards(id, this.way.x, this.way.y, distance);
          return;
        }
      }
      this.leavingLine[id] = 1;
    }
    if (this.leavingLine[id]) {
      if (line?.between(this.x[id], this.y[id])) {
        const turning = line.waypoint(this.x[id], this.y[id], 0, this.way);
        if (!turning) line.headExit(this.way);
        if (this.moveTowards(id, this.way.x, this.way.y, distance) && !turning) this.leavingLine[id] = 0;
        return;
      }
      // Out past the ropes' front: on to the step beyond the head before turning for the server,
      // the way the passages to the servers are cut (Terminals.openServicePassages); turned for it
      // at the ropes, the way to a desk at Southwest's clipped the end of a wall the cut just missed.
      if (line) {
        line.headExit(this.way);
        if (this.moveTowards(id, this.way.x, this.way.y, distance)) this.leavingLine[id] = 0;
        return;
      }
      this.leavingLine[id] = 0;
    }
    const mx = this.viaX[id], my = this.viaY[id];
    if (Number.isNaN(mx)) {
      const s = line?.servers[this.server[id]];
      if (line && s?.reader && this.size[id] > 1 && !this.dry && !this.approaches.has(id)) {
        // Start at the head of the line. Earlier, a group called as they
        // join an empty line can still be doubling back round the ropes.
        const x = this.x[id], y = this.y[id], height = this.h[id];
        line.spotAt(0, this.spot);
        const length = bridgeOffset(this.size[id] - 1, Math.max(this.luggage[id], this.cabinLuggage[id]));
        const trail = [{ x: x - length * this.spot.dx, y: y - length * this.spot.dy, height }, { x, y, height }];
        this.approaches.set(id, { trail });
      }
      // By the stop on the way in, if the server has one: stood at as long as it says, to be looked
      // at before being let on.
      if (s && !Number.isNaN(s.checkX) && this.checked[id] < 2) {
        if (this.checked[id] === 0) {
          if (!this.moveTowards(id, s.checkX, s.checkY, distance)) return;
          this.checked[id] = s.check && this.stopAt(id, s.check, now, this.queue[id], this.server[id], -1) ? 1 : 2;
          return;
        }
        if (now < this.until[id]) return;
        this.checked[id] = 2;
      }
      // There: the service, timed from the call, ends no sooner than its share at the desk from now.
      if (this.moveTowards(id, this.tx[id], this.ty[id], distance)) {
        if (this.dry) this.dryServed(id, line);
        else if (line && s && s.serving === id && !s.arrived) {
          line.arrive(id, now);
          // At it: doing what those served there do, the way they face for it, until they are done.
          if (!Number.isNaN(s.facing)) this.facing[id] = s.facing;
          if (s.doing) {
            this.setDoing(id, s.doing, s.until);
            this.events?.stage?.(id, this.queue[id], this.server[id], -2, s.until);
          }
        } else if (line) line.arrive(id, now);
      }
      return;
    }
    const dx = this.tx[id] - mx, dy = this.ty[id] - my;
    const length2 = dx * dx + dy * dy;
    const ahead = length2 ? ((this.x[id] - mx) * dx + (this.y[id] - my) * dy) / length2 : 0;
    if (ahead > 0.01) {
      this.moveTowards(id, this.x[id] - ahead * dx, this.y[id] - ahead * dy, distance);
      return;
    }
    if (this.moveTowards(id, mx, my, distance)) this.viaX[id] = NaN;
  }

  /**
   * Come to a stop of their server's way: stood at as long as it says for a party of their size,
   * facing as it says and doing what it says, and the owner told; whether they stand there at all.
   * Someone only shown their way stands nowhere.
   */
  private stopAt(id: number, stop: Readonly<Omit<Stop, 'x' | 'y'>>, now: number, queue: number, server: number, index: number): boolean {
    const seconds = stopFor(stop, this.size[id] || 1);
    if (this.dry || seconds <= 0) return false;
    if (!Number.isNaN(stop.facing)) this.facing[id] = stop.facing;
    this.until[id] = now + seconds;
    this.setDoing(id, stop.doing, now + seconds);
    this.events?.stage?.(id, queue, server, index, now + seconds);
    return true;
  }

  /** Step towards a point; true once there. */
  private moveTowards(id: number, x: number, y: number, distance: number): boolean {
    let final = true;
    const px = this.x[id];
    const py = this.y[id];
    if (this.floor[id] === 0 && this.claimAisles && !this.claimAisles.clear(px, py, x, y)) {
      const corner = this.claimAisles.detour(px, py, x, y);
      if (!corner) {
        this.lastStandCell = this.grids[0]?.cellAt(px, py) ?? -1;
        return false;
      }
      x = corner[0];
      y = corner[1];
      final = false;
    }
    const dx = x - px;
    const dy = y - py;
    return this.straight(id, x, y, distance, dx, dy, hypot(dx, dy)) && final;
  }

  private straight(id: number, x: number, y: number, distance: number, dx: number, dy: number, d: number): boolean {
    if (d <= distance || d < 0.05) {
      this.x[id] = x;
      this.y[id] = y;
      this.standOn(id);
      this.mark(id);
      return true;
    }
    this.x[id] += (dx / d) * distance;
    this.y[id] += (dy / d) * distance;
    this.standOn(id);
    return false;
  }

  /** Someone walked ahead along their way to show it has turned here: kept, if it is somewhere new. */
  private mark(id: number): void {
    const trail = this.trail;
    if (!trail) return;
    const x = this.x[id];
    const y = this.y[id];
    const h = this.h[id];
    const floor = this.floor[id];
    const last = trail[trail.length - 1];
    if (!last || last.floor !== floor || Math.hypot(x - last.x, y - last.y, h - last.h) > 0.02) trail.push({ x, y, h, floor, act: this.act[id], step: this.dryStep + this.pc[id] });
  }

  /**
   * At the height of the floor where they now stand, over a cell of it; off every cell, as where
   * they last stood on one. However they move, by the field, straight to a point, along a line or
   * up to a desk: moved straight across the step between two buildings' storeys, as from Terminal 1
   * into Boarding Area A, someone kept the height they left (review 0 of work unit 9, F12).
   */
  private standOn(id: number): void {
    const floor = this.floor[id];
    const grid = this.grids[floor];
    const here = grid ? grid.cellAt(this.x[id], this.y[id]) : -1;
    this.lastStandCell = here;
    if (here >= 0) this.h[id] = this.floorHeight(floor, here);
  }

  /**
   * Metres of line a party takes up: about SPACING a head, some standing closer to the one in
   * front and some further back, each in their own way.
   */
  room(id: number): number {
    return (this.size[id] || 1) * SPACING * (1.05 + 0.28 * (this.oy[id] / 0.9));
  }

  /**
   * Where a person with `ahead` metres of line in front of them stands, into `this.spot`: on the
   * line, a little to one side as people stand, facing roughly the way it goes.
   */
  private standAt(id: number, queue: ServiceQueue, ahead: number): void {
    // Shown their way, someone is asked of places that are not theirs yet, or not in the line at
    // all: the line finds them as it would theirs, and keeps none of it (`showing`).
    queue.spotAt(ahead, this.spot, id, this.dry ? this.showing : 0);
    const side = this.ox[id] * 0.3;
    this.spot.x += -this.spot.dy * side;
    this.spot.y += this.spot.dx * side;
    this.facing[id] = Math.atan2(this.spot.dy, this.spot.dx) + this.ox[id] * this.oy[id] * 0.5;
  }

  /**
   * `standAt` for someone in line `q` with `ahead` metres of it in front of them, as kept from the
   * last time while it is the same (`lineSpots`): only the place and the facing, which is all
   * `stepQueues` asks of it. Out of the crowd past the file a place is the line's alone, the same
   * for anyone with as much line ahead (`ServiceQueue.spotAt`), and the same person's own offset.
   */
  private placeInLine(id: number, q: number, queue: ServiceQueue, ahead: number): void {
    const kept = this.lineSpots;
    const o = id * LINE_SPOT;
    if (kept[o] === this.serial[id] && kept[o + 1] === q && kept[o + 2] === ahead && !this.dry) {
      this.spot.x = kept[o + 3];
      this.spot.y = kept[o + 4];
      this.facing[id] = kept[o + 5];
      return;
    }
    this.standAt(id, queue, ahead);
    if (this.dry || queue.inCrowd(ahead)) {
      kept[o] = 0;
      return;
    }
    kept[o] = this.serial[id];
    kept[o + 1] = q;
    kept[o + 2] = ahead;
    kept[o + 3] = this.spot.x;
    kept[o + 4] = this.spot.y;
    kept[o + 5] = this.facing[id];
  }

  /** Run every queue: call people forward and finish those whose service is over. */
  stepQueues(now: number): void {
    this.lastScans.clear();
    if (this.lineSpots.length < this.allocated * LINE_SPOT) {
      const more = new Float64Array(this.allocated * LINE_SPOT);
      more.set(this.lineSpots);
      this.lineSpots = more;
    }
    for (let q = 0; q < this.queues.length; q += 1) {
      const queue = this.queues[q];
      if (!queue.size) continue;
      // Everyone in line has a place, which follows from how much line is ahead of them; but
      // people shuffle up only once the gap in front has opened a little, so a line moves on in
      // waves from the front rather than all at once.
      const line = queue.line;
      let ahead = 0;
      for (let place = 0; place < line.length; place += 1) {
        const id = line[place];
        this.placeInLine(id, q, queue, ahead);
        if (this.lineAt[id] === JOINING) {
          // Still on the way to where they joined: that is where they walk to; this is their place once there.
          this.queueAhead[id] = ahead;
        } else {
          const gap = hypot(this.spot.x - this.tx[id], this.spot.y - this.ty[id]);
          if (place === 0 || gap > 0.5 + 0.55 * Math.abs(this.ox[id] / 0.9)) {
            this.tx[id] = this.spot.x;
            this.ty[id] = this.spot.y;
            this.queueAhead[id] = ahead;
          }
        }
        ahead += this.room(id);
      }
      this.stepQ = q;
      this.stepQRef = queue;
      this.stepNow = now;
      queue.step(now, this.handlers.onQueueServiceTime, this.handlers.onQueueCalled, this.handlers.onQueueServed);
    }
  }

  /**
   * Whether the way someone at (x, y) called to a server takes to its approach keeps clear of
   * their line's ropes (`ServiceQueue.clearOfRopes`): as `approachServer` walks it, back to the row
   * of the servers' mouths first where they stand in front of it, then along it.
   */
  private clearToApproach(queue: ServiceQueue, s: Readonly<{ x: number; y: number; approachX: number; approachY: number }>, x: number, y: number): boolean {
    const [mx, my] = [s.approachX, s.approachY];
    const [dx, dy] = [s.x - mx, s.y - my];
    const length2 = dx * dx + dy * dy;
    const ahead = length2 ? ((x - mx) * dx + (y - my) * dy) / length2 : 0;
    if (ahead <= 0.01) return queue.clearOfRopes(x, y, mx, my);
    const [bx, by] = [x - ahead * dx, y - ahead * dy];
    return queue.clearOfRopes(x, y, bx, by) && queue.clearOfRopes(bx, by, mx, my);
  }

  /** Someone is called to a server of their line: the way there is `approachServer`'s. */
  private callTo(person: number, queue: ServiceQueue, server: number): void {
    this.act[person] = ACT.served;
    this.server[person] = server;
    this.checked[person] = 0;
    this.lineAt[person] = OFF_LINE;
    this.routes[person] = undefined;
    // Out of the line the way it goes, from between its ropes; from outside them, round them
    // to the step beyond the head, but to a server with its own approach (a security lane) where
    // the way to it keeps clear of the ropes: from the side it goes behind the lanes' mouths and
    // in (`approachServer`). From the far side of the line, called on the way round it to the back
    // of its first lane, that way went across its lanes, through both its ropes (Checkpoint C,
    // seed 1 from 07:00, 10 December).
    const s = queue.servers[server];
    const [x, y] = [this.x[person], this.y[person]];
    this.leavingLine[person] = queue.between(x, y) ? 1 : Number.isNaN(s.approachX) || !this.clearToApproach(queue, s, x, y) ? 2 : 0;
    this.tx[person] = queue.servers[server].x;
    this.ty[person] = queue.servers[server].y;
    this.viaX[person] = queue.servers[server].approachX;
    this.viaY[person] = queue.servers[server].approachY;
  }

  /** Someone shown their way has come to their server: served, and out the way those it serves go. */
  private dryServed(id: number, line: ServiceQueue | undefined): void {
    const s = line?.servers[this.server[id]];
    const queue = this.queue[id];
    this.queue[id] = -1;
    this.next(id);
    if (s && !Number.isNaN(s.exitX)) {
      this.act[id] = ACT.exit;
      this.tx[id] = s.exitX;
      this.ty[id] = s.exitY;
      this.viaX[id] = s.exitViaX;
      this.viaY[id] = s.exitViaY;
      if (s.exitWay.length) this.exits.set(id, { way: s.exitWay, at: 0, standing: false, queue, server: this.server[id] });
    }
  }

  /** Read-only snapshot of a walker's active curb or garage-deck crossing, or null when indoors. */
  curbStage(id: number): { flow: number; dwelling: boolean; action?: CurbAction; waitingCrosswalk: boolean } | null {
    const flow = this.curb[id];
    if (!flow) return null;
    const c = this.curbCrossings.get(id);
    if (!c) return { flow, dwelling: false, waitingCrosswalk: false };
    const goal = c.points[c.next];
    const waitingCrosswalk = Boolean(!c.dwelling && goal?.crosswalk && hypot(goal.x - this.x[id], goal.y - this.y[id]) < 0.35);
    return { flow, dwelling: c.dwelling, action: goal?.action, waitingCrosswalk };
  }

  /**
   * The way someone is going to walk from where they are, as the points they turn at: what is left
   * of a walk in from a curb or along a jet bridge, all that is left of their script, and then what
   * `onward` says their owner expects to tell them where it runs out, asked once, of where they
   * then are; steps as a script's, which may go by points made for the asking (`point`), gone again
   * once the way is drawn (but left where their owner made a point by `addPoint` meanwhile, which
   * it may keep). It is worked out by walking them along it, by the same rules that move them
   * (`advance`) in steps long enough to end each stretch at once, and putting them back: so it is
   * the way they do walk, unless told otherwise before they have. Waits are passed over. In a line
   * they go up it place by place, along its lanes and round its turns, and from its head to the
   * counter likeliest to call them. A point of a walk in from a curb or along a bridge is on no
   * floor (`floor` -1), at the height the walk gives it. Nothing of the simulation is changed by
   * asking.
   */
  plannedPath(id: number, onward?: (x: number, y: number, floor: number, point: (x: number, y: number) => number) => readonly number[]): PathVertex[] {
    if (id < 0 || id >= this.allocated || !this.alive[id]) return [];
    const out: PathVertex[] = [];
    const floor = this.floor[id];
    const push = (x: number, y: number, h: number): void => {
      const prev = out[out.length - 1];
      if (!prev || Math.hypot(x - prev.x, y - prev.y, h - prev.h) > 0.25) out.push({ x, y, h, floor: -1, act: this.act[id], step: -1 });
    };
    out.push({ x: this.x[id], y: this.y[id], h: this.h[id], floor: this.curb[id] || this.bridge[id] ? -1 : floor, act: this.act[id], step: this.curb[id] || this.bridge[id] ? -1 : this.pc[id] });

    // A walk in from a curb or a garage deck, or out to one; or along a jet bridge, boarding or
    // arriving. Someone coming in goes on from where it ends by their script, as they will.
    let indoors: { x: number; y: number; h: number; fromCurb: boolean } | null = null;
    if (this.curb[id]) {
      const c = this.curbCrossings.get(id);
      if (c) for (let i = Math.max(0, c.next); i < c.points.length; i += 1) push(c.points[i].x, c.points[i].y, c.points[i].height);
      const end = c?.points.at(-1);
      if (!end || this.curb[id] !== CURB_FLOW.entering) return out;
      indoors = { x: end.x, y: end.y, h: end.height, fromCurb: true };
    } else if (this.bridge[id]) {
      const c = this.crossings.get(id);
      if (!c) return out;
      if (this.bridge[id] !== BRIDGE_FLOW.arriving) {
        for (let i = Math.max(0, c.next); i < c.points.length; i += 1) push(c.points[i].x, c.points[i].y, c.points[i].height);
        return out;
      }
      for (let i = Math.min(c.points.length - 1, c.next); i >= 0; i -= 1) push(c.points[i].x, c.points[i].y, c.points[i].height);
      const end = out[out.length - 1];
      if (c.transfer) push(c.transfer.x, c.transfer.y, end.h);
      indoors = { x: c.transfer?.x ?? end.x, y: c.transfer?.y ?? end.y, h: end.h, fromCurb: false };
    }

    const base = id * STEPS * 2;
    const kept = {
      curb: this.curb[id], bridge: this.bridge[id],
      act: this.act[id], floor, x: this.x[id], y: this.y[id], h: this.h[id], cell: this.cell[id], tx: this.tx[id], ty: this.ty[id],
      until: this.until[id], queue: this.queue[id], queueAhead: this.queueAhead[id], lineAt: this.lineAt[id], joinAhead: this.joinAhead[id], leavingLine: this.leavingLine[id], pose: this.pose[id],
      facing: this.facing[id], seat: this.seat[id], aim: this.aim[id], toward: this.toward[id], placeX: this.placeX[id], placeY: this.placeY[id],
      viaX: this.viaX[id], viaY: this.viaY[id], server: this.server[id], pc: this.pc[id], length: this.length[id],
      checked: this.checked[id], exit: this.exits.has(id) ? { ...this.exits.get(id)! } : undefined,
      script: this.script.slice(base, base + STEPS * 2), route: this.routes[id]?.slice(),
    };
    // A point for this showing alone, cleared away after it.
    const ownPoint = (x: number, y: number): number => {
      this.dryOwn = true;
      const point = this.addPoint(x, y);
      this.dryOwn = false;
      return point;
    };
    this.dry = true;
    this.showing += 1;
    this.dryMade.length = 0;
    this.dryOver = false;
    this.dryStep = 0;
    this.trail = out;
    try {
      if (indoors) {
        // Onto the floor where the walk in ends, as `crossCurb` and `crossBridge` put them there.
        [this.x[id], this.y[id], this.h[id]] = [indoors.x, indoors.y, indoors.h];
        this.curb[id] = 0;
        this.bridge[id] = 0;
        this.act[id] = ACT.idle;
        this.enterCell(id);
        if (indoors.fromCurb && this.cell[id] >= 0) this.h[id] = this.floorHeight(this.floor[id], this.cell[id]);
        const last = out[out.length - 1];
        if (hypot(last.x - this.x[id], last.y - this.y[id]) < 0.02) last.floor = this.floor[id];
        else this.mark(id);
      }
      let then = onward;
      let stuck = 0;
      for (let n = 0; n < PLAN_MOST && stuck < PLAN_STUCK && !this.dryOver; n += 1) {
        if (this.act[id] === ACT.idle && this.pc[id] >= this.length[id]) {
          // The script has run out: on by what their owner expects to tell them here, asked once.
          const steps = then ? then(this.x[id], this.y[id], this.floor[id], ownPoint) : [];
          then = undefined;
          if (!steps.length || steps.length % 2 !== 0 || steps.length / 2 > STEPS) break;
          for (let i = 0; i < steps.length; i += 1) this.script[base + i] = steps[i];
          this.dryStep += this.length[id];
          this.length[id] = steps.length / 2;
          this.pc[id] = 0;
        }
        const [x, y, f, act, pc, ahead, leaving] = [this.x[id], this.y[id], this.floor[id], this.act[id], this.pc[id], this.lineAt[id], this.leavingLine[id]];
        const corners = this.routes[id]?.length ?? 0;
        this.advance(id, Infinity, PLAN_STRIDE);
        const same = x === this.x[id] && y === this.y[id] && f === this.floor[id] && act === this.act[id] && pc === this.pc[id] && ahead === this.lineAt[id] && leaving === this.leavingLine[id] && corners === (this.routes[id]?.length ?? 0);
        stuck = same ? stuck + 1 : 0;
        // Back and forth between the same two places twice over is no way anyone walks: where two
        // rules each send them to the other's place, the way shown ends at the first of them.
        const m = out.length;
        const at = (a: PathVertex, b: PathVertex): boolean => a.floor === b.floor && hypot(a.x - b.x, a.y - b.y) < 0.01;
        if (m >= 4 && at(out[m - 1], out[m - 3]) && at(out[m - 2], out[m - 4])) {
          out.length = m - 2;
          break;
        }
      }
    } finally {
      this.dry = false;
      this.dryOver = false;
      this.trail = null;
      // The showing's own points, gone again: off the table's end, and any left below a point
      // their owner made meanwhile, as a way it makes the first time it is wanted and keeps
      // (`Terminals.entryWay`), given out again to the next made. The owner's own stays where it
      // is, for whoever keeps its number (until 9 December it was cleared away with the rest, and
      // the way kept went by whichever point was made next; and then, the day it was mended, the
      // showing's own were left in the table with it: review 1 of work unit 11, F2).
      let count = this.points.length / 2;
      const made = this.dryMade;
      while (made.length && made[made.length - 1] === count - 1) {
        made.pop();
        count -= 1;
      }
      this.points.length = count * 2;
      this.pointFacing.length = count;
      this.pointOwn.length = count;
      this.sparePoints.push(...made);
      made.length = 0;
      this.curb[id] = kept.curb;
      this.bridge[id] = kept.bridge;
      this.act[id] = kept.act;
      this.floor[id] = kept.floor;
      this.x[id] = kept.x;
      this.y[id] = kept.y;
      this.h[id] = kept.h;
      this.cell[id] = kept.cell;
      this.tx[id] = kept.tx;
      this.ty[id] = kept.ty;
      this.until[id] = kept.until;
      this.queue[id] = kept.queue;
      this.queueAhead[id] = kept.queueAhead;
      this.lineAt[id] = kept.lineAt;
      this.joinAhead[id] = kept.joinAhead;
      this.leavingLine[id] = kept.leavingLine;
      this.pose[id] = kept.pose;
      this.facing[id] = kept.facing;
      this.seat[id] = kept.seat;
      this.aim[id] = kept.aim;
      this.toward[id] = kept.toward;
      this.placeX[id] = kept.placeX;
      this.placeY[id] = kept.placeY;
      this.viaX[id] = kept.viaX;
      this.checked[id] = kept.checked;
      if (kept.exit) this.exits.set(id, kept.exit);
      else this.exits.delete(id);
      this.viaY[id] = kept.viaY;
      this.server[id] = kept.server;
      this.pc[id] = kept.pc;
      this.length[id] = kept.length;
      this.script.set(kept.script, base);
      if (kept.route) this.routes[id] = kept.route;
      else this.routes[id] = undefined;
    }
    return out;
  }
}
