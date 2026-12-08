// Everyone on foot: passengers and staff, held as flat arrays so tens of thousands are cheap.
// Each person runs a short script of steps (walk to a place, join a queue, wait, change floor,
// leave); the systems that own flights, security and shops write those scripts.

import type { ClaimAisles } from './claim-aisles.ts';
import type { WalkwayPoint } from '../../shared/jet-bridge.ts';
import { UNREACHABLE, type NavGrid } from '../behaviour/walking/grid.ts';
import type { Obstacles } from '../behaviour/walking/obstacles.ts';
import { byTheMiddle, cellToTake, nextCell, paceIn, preference } from '../behaviour/walking/steering.ts';
import { CONFIG } from '../config.ts';
import { SPACING, type LineSpot, type ServiceQueue } from './queue.ts';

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
} as const;

const STEPS = 14;
/** In `aim`: walking to the seat held, to sit down on arrival. */
const SEAT = -2;
/** Distance-field value below which a walk has arrived (tenths of a cell); how far, metres, from where someone comes onto a floor the cell they take there may be. */
const { arrived: ARRIVED, enterReach: ENTER_REACH } = CONFIG.walking;
const CROWD = CONFIG.walking.crowd;

export const BRIDGE_FLOW = { boarding: 1, arriving: 2 } as const;
export const CURB_FLOW = { entering: 1, leaving: 2 } as const;
export const BRIDGE_ROW_DEPTH = 0.75;
export const BRIDGE_FILE_SPACING = 0.68;
export const TRAILING_BAG = 0.5;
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

type BoardingDoor = WalkwayPoint & { ux: number; uy: number; index: number };
type Crossing = { points: readonly WalkwayPoint[]; next: number; transfer?: { x: number; y: number }; door?: BoardingDoor };
type CurbCrossing = { points: readonly CurbWaypoint[]; next: number; waited: number; dwellLeft: number; dwelling: boolean };

export interface PeopleEvents {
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
  /** A person ran their `leave` step. */
  left(person: number): void;
  /** How long a person takes at a queue's server, seconds. */
  serviceTime(person: number, queue: number): number;
}

/** Initial backing store size for `People`; doubles on demand up to `capacity`. */
const INITIAL_STORE = 4096;
/** Idle goal-based distance fields kept resident alongside recently used fields (~2 MB idle buffer). */
const IDLE_FIELD_CACHE = 64;
/** Steps between idle field cache sweeps (120 steps = 60 s of simulation time). */
const FIELD_SWEEP_STEPS = 120;
/** Steps without a walker before a cached goal field counts as idle (240 steps = 120 s). */
const FIELD_IDLE_STEPS = 240;

export class People {
  readonly capacity: number;
  private allocated: number;
  /** 0 on a terminal floor, 1 walking to an aircraft, 2 walking from it. */
  bridge: Uint8Array;
  private readonly crossings = new Map<number, Crossing>();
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
  /** Metres of line ahead of the place someone in a line is making for: how far along the line it is. */
  queueAhead: Float32Array;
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
  private serials = 0;
  /** The point a person is walking to, by index, to face the way it says on arrival; SEAT for their seat; -1 for neither. */
  private aim: Int32Array;
  /** The cell a walker is stepping to, downhill on the field it follows; -1 for none chosen yet. */
  private toward: Int32Array;
  /** The cell a walker last looked from at the way on to the cell it is stepping to; -1 for none. */
  private lookedFrom: Int32Array;
  /** Where in the cell it is stepping to a walker makes for, settled as it chose the cell. */
  private placeX: Float32Array;
  private placeY: Float32Array;
  /** A point someone called to a server goes by on the way there, the mouth of a lane, or on the way out from it, beside a booth; NaN for none. */
  private viaX: Float32Array;
  private viaY: Float32Array;
  private script: Int32Array;
  private pc: Uint8Array;
  private length: Uint8Array;
  private readonly free: number[] = [];
  count = 0;

  private readonly grids: NavGrid[];
  private readonly floorHeight: ((floor: number, cell: number) => number);
  private readonly fields: (Uint16Array | null)[] = [];
  private readonly fieldGoals: (readonly number[] | null)[] = [];
  private readonly fieldKey: (string | null)[] = [];
  private readonly fieldFloor: number[] = [];
  private readonly fieldGoal: number[] = [];
  /** Cache of lazily computed goal fields, keyed by `floor:goals`, swept of idle entries periodically. */
  private readonly goalCache = new Map<string, { data: Uint16Array; seen: number }>();
  private sweepTick = 0;
  private readonly points: number[] = [];
  /** The way to face at each point, or NaN to keep facing the way one came. */
  private readonly pointFacing: number[] = [];
  /** Seats: x, y and the way the sitter faces, three numbers each. */
  private seats: ArrayLike<number> = [];
  private readonly queues: ServiceQueue[] = [];
  private readonly signals: Uint8Array;
  private readonly spot: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
  /** The next point of someone's way along a line or out of it. */
  private readonly way: LineSpot = { x: 0, y: 0, dx: 0, dy: 0 };
  events: PeopleEvents | null = null;
  claimAisles?: ClaimAisles;
  /** What walkers keep their way between cells clear of, by floor: on check-in and the gates, the same where they are one slab, and each its own where check-in is a storey over the gates. */
  obstacles?: Obstacles[];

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
    this.aim = new Int32Array(n).fill(-1);
    this.toward = new Int32Array(n).fill(-1);
    this.lookedFrom = new Int32Array(n).fill(-1);
    this.placeX = new Float32Array(n);
    this.placeY = new Float32Array(n);
    this.viaX = new Float32Array(n).fill(NaN);
    this.viaY = new Float32Array(n).fill(NaN);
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
    this.aim = i32(this.aim, -1);
    this.toward = i32(this.toward, -1);
    this.lookedFrom = i32(this.lookedFrom, -1);
    this.placeX = f32(this.placeX);
    this.placeY = f32(this.placeY);
    this.viaX = f32(this.viaX, NaN);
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
    return this.fields.length - 1;
  }

  /** Resolve a registered field's distance array, computing and caching lazy goal fields on demand. */
  private fieldOf(id: number): Uint16Array {
    const direct = this.fields[id];
    if (direct) return direct;
    const key = this.fieldKey[id]!;
    const hit = this.goalCache.get(key);
    if (hit) {
      hit.seen = this.sweepTick;
      return hit.data;
    }
    const data = this.grids[this.fieldFloor[id]].field(this.fieldGoals[id]!);
    this.goalCache.set(key, { data, seen: this.sweepTick });
    return data;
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
    for (let i = 0; i < drop; i += 1) this.goalCache.delete(idle[i][0]);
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
    for (let i = 0; i < drop; i += 1) this.goalCache.delete(idle[i][0]);
  }

  /** A point people can be sent to, and the way they face once there (NaN: the way they came). */
  addPoint(x: number, y: number, facing = NaN): number {
    this.points.push(x, y);
    this.pointFacing.push(facing);
    return this.points.length / 2 - 1;
  }

  /** Where point `id` of the point table is. */
  pointAt(id: number): [number, number] {
    return [this.points[id * 2], this.points[id * 2 + 1]];
  }

  /** The seat table: x, y and the way the sitter faces, three numbers per seat. */
  setSeats(seats: ArrayLike<number>): void {
    this.seats = seats;
  }

  /**
   * The cell someone walking a distance field is stepping to, or -1 for anyone doing anything else.
   * Each cell stepped to is nearer the goal than the last, so making for one long is being stuck.
   */
  makingFor(id: number): number {
    return this.alive[id] === 1 && this.act[id] === ACT.walk ? this.toward[id] : -1;
  }

  /** The signal a person is standing or sitting waiting for, or -1 when that is not what they are doing. */
  waitingFor(id: number): number {
    if (this.act[id] !== ACT.wait) return -1;
    // While it waits, an `until` step leaves the count on the step before it (see `begin`).
    const pc = this.pc[id];
    const base = id * STEPS * 2;
    if (pc < this.length[id] && this.script[base + pc * 2] === STEP.wait) return -1;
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
  }

  queueAt(id: number): ServiceQueue {
    return this.queues[id];
  }

  setSignal(id: number, raised: boolean): void {
    this.signals[id] = raised ? 1 : 0;
  }

  // ---- people ---------------------------------------------------------------------------

  /** Add a person at a place on a floor. Returns -1 when the store is full. */
  add(role: number, floor: number, x: number, y: number, speed: number, colour: number, jitter: number, size = 1): number {
    const id = this.free.length ? this.free.pop()! : this.high < this.capacity ? this.high++ : -1;
    if (id < 0) return -1;
    if (id >= this.allocated) this.grow(id + 1);
    this.alive[id] = 1;
    this.bridge[id] = 0;
    this.curb[id] = 0;
    this.serial[id] = ++this.serials;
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
    this.bridge[id] = 0;
    this.curbCrossings.delete(id);
    this.curb[id] = 0;
    this.departureCases.delete(id);
    this.alive[id] = 0;
    this.queue[id] = -1;
    this.seat[id] = -1;
    this.pose[id] = POSE.standing;
    this.free.push(id);
    this.count -= 1;
  }

  syncFloorCell(id: number): void {
    this.leaveCell(id);
    this.enterCell(id);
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
    // Called back from behind a door: back on the floor where they went through it.
    if (this.act[id] === ACT.away) this.enterCell(id);
    this.act[id] = this.bridge[id] ? ACT.bridge : this.curb[id] ? ACT.curb : ACT.idle;
    if (this.queue[id] >= 0) {
      this.queues[this.queue[id]].leave(id);
      this.queue[id] = -1;
    }
  }

  /** Enter the shared centreline at its end. Local passengers resume on the threshold's indoor
   * cell. Customs bus transfers begin after the arriving party has left the bridge. */
  followBridge(id: number, points: readonly WalkwayPoint[], direction: 1 | 2, transfer?: { x: number; y: number }): void {
    const arriving = direction === BRIDGE_FLOW.arriving;
    const at = arriving ? points.length - 1 : 0;
    const first = points[at];
    this.leaveCell(id);
    this.x[id] = this.px[id] = first.x;
    this.y[id] = this.py[id] = first.y;
    this.h[id] = this.ph[id] = first.height;
    this.bridge[id] = direction;
    this.act[id] = ACT.bridge;
    this.pose[id] = POSE.standing;
    this.seat[id] = -1;
    const crossing: Crossing = { points, next: at + (arriving ? -1 : 1), transfer };
    if (!arriving) {
      const lastPerson = (this.size[id] - 1) * BRIDGE_FILE_SPACING;
      const lastBag = (Math.max(this.luggage[id],this.cabinLuggage[id]) - 1) * BRIDGE_FILE_SPACING + TRAILING_BAG;
      const clearance = Math.max(lastPerson, lastBag);
      const sill = points.at(-1)!, plate = points.at(-2)!;
      const dx = sill.x - plate.x, dy = sill.y - plate.y, span = Math.hypot(dx, dy);
      if (span > 0) {
        const ux = dx / span, uy = dy / span;
        crossing.door = { ...sill, ux, uy, index: points.length - 1 };
        // The leader keeps walking into the vestibule while the single file passes through the door.
        if (clearance > 0) crossing.points = [...points, { x: sill.x + ux * clearance, y: sill.y + uy * clearance, height: sill.height }];
      }
    }
    this.crossings.set(id, crossing);
  }

  bridgePoints(id: number): readonly WalkwayPoint[] | undefined { return this.crossings.get(id)?.points; }

  boardingDoor(id: number): BoardingDoor | undefined { return this.crossings.get(id)?.door; }

  /** Signed distance the leader has walked into the cabin, once the route has reached this door. */
  pastSill(id: number, x: number, y: number): number {
    const crossing = this.crossings.get(id), door = crossing?.door;
    if (!door || crossing!.next <= door.index) return -Infinity;
    return (x - door.x) * door.ux + (y - door.y) * door.uy;
  }

  private crossBridge(id: number, distance: number): void {
    const crossing = this.crossings.get(id)!;
    const direction = this.bridge[id];
    const arriving = direction === BRIDGE_FLOW.arriving;
    while (crossing.next >= 0 && crossing.next < crossing.points.length) {
      if (distance <= 0) return;
      const goal = crossing.points[crossing.next];
      const dx = goal.x - this.x[id], dy = goal.y - this.y[id], dh = goal.height - this.h[id];
      const length = Math.hypot(dx, dy, dh);
      if (Math.hypot(dx, dy) > 0.001) this.facing[id] = Math.atan2(dy, dx);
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
      if (Math.hypot(dx, dy) > 0.001) this.facing[id] = Math.atan2(dy, dx);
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
        Math.hypot(this.x[id] - prev.x, this.y[id] - prev.y) < 0.15 &&
        this.events?.crosswalkClear &&
        !this.events.crosswalkClear(prev.crosswalk.innerEdge, prev.crosswalk.innerS)
      ) {
        if (Math.hypot(goal.x - this.x[id], goal.y - this.y[id]) > 0.001) {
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
      if (Math.hypot(dx, dy) > 0.001) this.facing[id] = Math.atan2(dy, dx);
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
    if (cell >= 0) grid.occupancy[cell] += 1;
  }

  private leaveCell(id: number): void {
    const grid = this.grids[this.floor[id]];
    const cell = this.cell[id];
    if (grid && cell >= 0 && grid.occupancy[cell] > 0) grid.occupancy[cell] -= 1;
    this.cell[id] = -1;
  }

  private next(id: number): void {
    this.pc[id] += 1;
    this.act[id] = ACT.idle;
  }

  /** Advance the people whose turn it is: those with `id % phases === phase`, by `dt` seconds. */
  step(now: number, dt: number, phase: number, phases: number): void {
    if (phase === 0) {
      this.sweepTick += 1;
      if (this.sweepTick % FIELD_SWEEP_STEPS === 0) this.sweepGoalCache();
    }
    for (let id = phase; id < this.high; id += phases) {
      if (!this.alive[id]) continue;
      this.px[id] = this.x[id];
      this.py[id] = this.y[id];
      this.ph[id] = this.h[id];
      // Start steps until one takes time; a script may chain several instant ones.
      for (let guard = 0; guard < 6 && this.act[id] === ACT.idle; guard += 1) {
        if (this.pc[id] >= this.length[id]) break;
        if (!this.begin(id, now)) break;
      }
      if (!this.alive[id]) continue;
      switch (this.act[id]) {
        case ACT.bridge:
          this.crossBridge(id, this.speed[id] * dt);
          break;
        case ACT.curb:
          this.crossCurb(id, this.speed[id] * dt, dt);
          break;
        case ACT.walk:
          this.walk(id, dt);
          break;
        case ACT.toPoint:
          if (this.moveTowards(id, this.tx[id], this.ty[id], this.speed[id] * dt)) {
            this.arrive(id);
            this.next(id);
          }
          break;
        case ACT.exit:
          // Out through the lane, past the reader, or aside in front of the booth and on past it;
          // then on with the script.
          if (!Number.isNaN(this.viaX[id])) {
            if (this.moveTowards(id, this.viaX[id], this.viaY[id], this.speed[id] * dt)) this.viaX[id] = NaN;
          } else if (this.moveTowards(id, this.tx[id], this.ty[id], this.speed[id] * dt)) this.act[id] = ACT.idle;
          break;
        case ACT.queued: {
          // Where to stand is set for the whole line at once, in stepQueues; the way there goes
          // round the outside of the line's ropes to the way in, then keeps between them, round the
          // turns of its lanes.
          const line = this.queues[this.queue[id]];
          if (line && (line.approach(this.x[id], this.y[id], this.queueAhead[id], this.tx[id], this.ty[id], this.way) || line.waypoint(this.x[id], this.y[id], this.queueAhead[id], this.way))) this.moveTowards(id, this.way.x, this.way.y, this.speed[id] * 1.2 * dt);
          else this.moveTowards(id, this.tx[id], this.ty[id], this.speed[id] * 1.2 * dt);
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
    // Anything that moves them gets them up out of their seat first, and gives it up.
    if (kind !== STEP.wait && kind !== STEP.until && kind !== STEP.notify) {
      if (this.pose[id] === POSE.sitting) {
        this.pose[id] = POSE.standing;
        this.seat[id] = -1;
      }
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
        else if (grid && last >= 0) near = Math.hypot(this.x[id] - grid.cx[last], this.y[id] - grid.cy[last]) < grid.cell * 1.5;
        if (!near) this.syncFloorCell(id);
        this.tx[id] = arg;
        this.toward[id] = -1;
        this.lookedFrom[id] = -1;
        this.act[id] = ACT.walk;
        return false;
      case STEP.point:
        this.tx[id] = this.points[arg * 2];
        this.ty[id] = this.points[arg * 2 + 1];
        this.aim[id] = arg;
        this.act[id] = ACT.toPoint;
        return false;
      case STEP.sit:
        this.tx[id] = this.seats[arg * 3];
        this.ty[id] = this.seats[arg * 3 + 1];
        this.seat[id] = arg;
        this.aim[id] = SEAT;
        this.act[id] = ACT.toPoint;
        return false;
      case STEP.queue: {
        const queue = this.queues[arg];
        // The tail: as much line ahead as everyone already in it takes up.
        let ahead = 0;
        for (const other of queue.line) ahead += this.room(other);
        this.queue[id] = arg;
        queue.join(id, now);
        this.act[id] = ACT.queued;
        this.standAt(id, queue, ahead);
        this.tx[id] = this.spot.x;
        this.ty[id] = this.spot.y;
        this.queueAhead[id] = ahead;
        return false;
      }
      case STEP.wait:
        this.until[id] = now + arg;
        this.act[id] = ACT.wait;
        return false;
      case STEP.until:
        if (this.signals[arg]) {
          this.next(id);
          return true;
        }
        this.until[id] = now + 2;
        this.act[id] = ACT.wait;
        // Come back to this same step when the short wait ends.
        this.pc[id] -= 1;
        return false;
      case STEP.away:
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
        this.landings.count += 1;
        if (nearest < 0) {
          this.cell[id] = -1;
          if (grid) this.landings.none += 1;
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
            const moved = Math.hypot(this.x[id] - x0, this.y[id] - y0);
            this.landings.moved += 1;
            if (moved > grid.cell) this.landings.far += 1;
            this.landings.longest = Math.max(this.landings.longest, moved);
          }
          this.cell[id] = nearest;
          grid.occupancy[nearest] += 1;
          this.h[id] = this.floorHeight(arg, nearest);
        }
        this.next(id);
        return true;
      }
      case STEP.notify:
        this.next(id);
        this.events?.notify(id, arg);
        return this.alive[id] === 1;
      case STEP.leave:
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
    let cell = this.cell[id];
    if (grid && cell < 0) this.noCell += 1;
    if (!grid || cell < 0 || field[cell] <= ARRIVED) {
      this.next(id);
      return;
    }
    if (field[cell] === UNREACHABLE) {
      // Cut off from the goal on this floor: walk straight for it.
      this.cutOff += 1;
      const f = this.tx[id] | 0;
      this.tx[id] = this.fieldGoal[f * 2];
      this.ty[id] = this.fieldGoal[f * 2 + 1];
      this.act[id] = ACT.toPoint;
      return;
    }
    // Head for the next cell downhill, and keep on for it until there or somewhere as near the goal:
    // choosing afresh from each cell one crosses on the way could turn someone back and forth
    // between two cells for ever. Crowding ahead slows the pace.
    //
    // A walker looks on coming into a cell and on getting to its place in the one it was making
    // for: which cell it then makes for, one it can see past the walls, ropes and furniture walkers
    // keep clear of (obstacles), is the library's `nextCell` (src/sim/behaviour/walking/steering.ts).
    // Where in that cell it makes for is settled as it chooses the cell, and kept until it chooses
    // another, so that it gets there. Settled afresh at every step from where it then stood, it
    // could flip between the middle and its own place for ever: on 3 December an arriving pair at
    // the head of Customs G's line did so for 15 hours, the way from the middle to their place
    // running through the very end of a rope, which rounding put across that way from a step along
    // it but not from the middle. A cell it cannot see from where it stands it makes for by the
    // middle of its own (`byTheMiddle`), which it then makes for, and from where it chooses again.
    const level = this.obstacles?.[this.floor[id]];
    let target = this.toward[id];
    const there = target >= 0 && Math.abs(this.x[id] - this.placeX[id]) < 0.01 && Math.abs(this.y[id] - this.placeY[id]) < 0.01;
    if (target < 0 || this.lookedFrom[id] !== cell || there) {
      const next = nextCell(grid, field, this.x[id], this.y[id], cell, target, there, level, preference(id));
      this.lookedFrom[id] = cell;
      if (next !== target) {
        if (byTheMiddle(grid, this.x[id], this.y[id], cell, next, level)) {
          target = cell;
          this.placeX[id] = grid.cx[cell];
          this.placeY[id] = grid.cy[cell];
        } else {
          target = next;
          const [px, py] = this.placeIn(id, grid, target, level);
          this.placeX[id] = px;
          this.placeY[id] = py;
        }
        this.toward[id] = target;
      }
    }
    const pace = paceIn(CROWD, grid.occupancy[target]);
    this.moveTowards(id, this.placeX[id], this.placeY[id], this.speed[id] * pace * dt);
    const now = grid.cellAt(this.x[id], this.y[id]);
    if (now >= 0 && now !== cell) {
      if (grid.occupancy[cell] > 0) grid.occupancy[cell] -= 1;
      grid.occupancy[now] += 1;
      this.cell[id] = now;
      cell = now;
    }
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
      if (line && !line.inside(this.x[id], this.y[id], -0.3)) {
        line.headExit(this.spot);
        if (line.approach(this.x[id], this.y[id], Infinity, this.spot.x, this.spot.y, this.way)) {
          this.moveTowards(id, this.way.x, this.way.y, distance);
          return;
        }
      }
      this.leavingLine[id] = 1;
    }
    if (this.leavingLine[id]) {
      if (line?.inside(this.x[id], this.y[id], -0.3)) {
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
      // There: the service, timed from the call, ends no sooner than its share at the desk from now.
      if (this.moveTowards(id, this.tx[id], this.ty[id], distance) && line) line.arrive(id, now);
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
   * Where a walker makes for in a cell, as it chooses the cell: a little off its middle, each their
   * own way, unless something walkers keep clear of stands between the middle and there, or between
   * the walker and there; then the middle.
   */
  private placeIn(id: number, grid: NavGrid, target: number, level: Obstacles | undefined): [number, number] {
    const [mx, my] = [grid.cx[target], grid.cy[target]];
    const [gx, gy] = [mx + this.ox[id], my + this.oy[id]];
    if (this.floor[id] === 0 && this.claimAisles && !this.claimAisles.clear(gx, gy, gx, gy)) return [mx, my];
    // Already there, the way to it is no way at all: a place that lies on a rope or an edge, with
    // where they stand kept a little less finely than where they aim, would otherwise send them to
    // the middle and back for ever.
    const near = Math.hypot(gx - this.x[id], gy - this.y[id]) < 0.05;
    if (level && (level.crosses(mx, my, gx, gy) || (!near && level.crosses(this.x[id], this.y[id], gx, gy)))) return [mx, my];
    return [gx, gy];
  }

  /** Step towards a point; true once there. */
  private moveTowards(id: number, x: number, y: number, distance: number): boolean {
    let final = true;
    if (this.floor[id] === 0 && this.claimAisles && !this.claimAisles.clear(this.x[id], this.y[id], x, y)) {
      const corner = this.claimAisles.detour(this.x[id], this.y[id], x, y);
      if (!corner) return false;
      [x,y] = corner;
      final = false;
    }
    const dx = x - this.x[id];
    const dy = y - this.y[id];
    const d = Math.hypot(dx, dy);
    if (d <= distance || d < 0.05) {
      this.x[id] = x;
      this.y[id] = y;
      this.standOn(id);
      return final;
    }
    this.x[id] += (dx / d) * distance;
    this.y[id] += (dy / d) * distance;
    this.standOn(id);
    return false;
  }

  /**
   * At the height of the floor where they now stand, over a cell of it; off every cell, as where
   * they last stood on one. However they move, by the field, straight to a point, along a line or
   * up to a desk: moved straight across the step between two buildings' storeys, as from Terminal 1
   * into Boarding Area A, someone kept the height they left (review 0 of work unit 9, F12).
   */
  private standOn(id: number): void {
    const grid = this.grids[this.floor[id]];
    const here = grid ? grid.cellAt(this.x[id], this.y[id]) : -1;
    if (here >= 0) this.h[id] = this.floorHeight(this.floor[id], here);
  }

  /**
   * Metres of line a party takes up: about SPACING a head, some standing closer to the one in
   * front and some further back, each in their own way.
   */
  private room(id: number): number {
    return (this.size[id] || 1) * SPACING * (1.05 + 0.28 * (this.oy[id] / 0.9));
  }

  /**
   * Where a person with `ahead` metres of line in front of them stands, into `this.spot`: on the
   * line, a little to one side as people stand, facing roughly the way it goes.
   */
  private standAt(id: number, queue: ServiceQueue, ahead: number): void {
    queue.spotAt(ahead, this.spot, id);
    const side = this.ox[id] * 0.3;
    this.spot.x += -this.spot.dy * side;
    this.spot.y += this.spot.dx * side;
    this.facing[id] = Math.atan2(this.spot.dy, this.spot.dx) + this.ox[id] * this.oy[id] * 0.5;
  }

  /** Run every queue: call people forward and finish those whose service is over. */
  stepQueues(now: number): void {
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
        this.standAt(id, queue, ahead);
        const gap = Math.hypot(this.spot.x - this.tx[id], this.spot.y - this.ty[id]);
        if (place === 0 || gap > 0.5 + 0.55 * Math.abs(this.ox[id] / 0.9)) {
          this.tx[id] = this.spot.x;
          this.ty[id] = this.spot.y;
          this.queueAhead[id] = ahead;
        }
        ahead += this.room(id);
      }
      queue.step(
        now,
        (person) => this.events?.serviceTime(person, q) ?? 30,
        (person, server, waited) => {
          this.act[person] = ACT.served;
          // Out of the line the way it goes, from between its ropes; from outside them, round them
          // to the step beyond the head, but to a server with its own approach (a security lane),
          // whose way from the side goes behind the lanes' mouths and in (below).
          this.leavingLine[person] = queue.inside(this.x[person], this.y[person], -0.3) ? 1 : Number.isNaN(queue.servers[server].approachX) ? 2 : 0;
          this.tx[person] = queue.servers[server].x;
          this.ty[person] = queue.servers[server].y;
          this.viaX[person] = queue.servers[server].approachX;
          this.viaY[person] = queue.servers[server].approachY;
          // Called while already standing at the server: there from the call.
          if (Math.hypot(this.x[person] - this.tx[person], this.y[person] - this.ty[person]) < 0.05) queue.arrive(person, now);
          this.events?.called(person, q, server, waited);
        },
        (person, server) => {
          // Someone whose script was rewritten while being served has already moved on.
          if (!this.alive[person] || this.queue[person] !== q) return;
          this.queue[person] = -1;
          this.next(person);
          const s = queue.servers[server];
          if (!Number.isNaN(s.exitX)) {
            this.act[person] = ACT.exit;
            this.tx[person] = s.exitX;
            this.ty[person] = s.exitY;
            this.viaX[person] = s.exitViaX;
            this.viaY[person] = s.exitViaY;
          }
          this.events?.served(person, q, server);
        },
      );
    }
  }

  /** Read-only snapshot of a walker's active curb or garage-deck crossing, or null when indoors. */
  curbStage(id: number): { flow: number; dwelling: boolean; action?: CurbAction; waitingCrosswalk: boolean } | null {
    const flow = this.curb[id];
    if (!flow) return null;
    const c = this.curbCrossings.get(id);
    if (!c) return { flow, dwelling: false, waitingCrosswalk: false };
    const goal = c.points[c.next];
    const waitingCrosswalk = Boolean(!c.dwelling && goal?.crosswalk && Math.hypot(goal.x - this.x[id], goal.y - this.y[id]) < 0.35);
    return { flow, dwelling: c.dwelling, action: goal?.action, waitingCrosswalk };
  }

  /**
   * Pure read-only trace of a person's remaining planned 3D walking path (active curb/garage/bridge
   * waypoints, live NavGrid downhill distance-field route, direct target point, and upcoming script
   * waypoints). Never mutates caches or simulation state.
   */
  plannedPath(id: number): { x: number; y: number; h: number }[] {
    if (id < 0 || id >= this.allocated || !this.alive[id]) return [];
    const out: { x: number; y: number; h: number }[] = [];
    const pushPt = (x: number, y: number, h: number): void => {
      const prev = out[out.length - 1];
      if (!prev || Math.hypot(x - prev.x, y - prev.y, h - prev.h) > 0.25) out.push({ x, y, h });
    };
    pushPt(this.x[id], this.y[id], this.h[id]);

    // 1. Active outdoor curb / garage deck walk
    if (this.curb[id]) {
      const c = this.curbCrossings.get(id);
      if (c) {
        for (let i = Math.max(0, c.next); i < c.points.length; i += 1) {
          const pt = c.points[i];
          pushPt(pt.x, pt.y, pt.height);
        }
      }
      return out;
    }

    // 2. Active jet-bridge walk (boarding or arriving)
    if (this.bridge[id]) {
      const c = this.crossings.get(id);
      if (c) {
        const arriving = this.bridge[id] === BRIDGE_FLOW.arriving;
        if (arriving) {
          for (let i = Math.min(c.points.length - 1, c.next); i >= 0; i -= 1) {
            const pt = c.points[i];
            pushPt(pt.x, pt.y, pt.height);
          }
          if (c.transfer) pushPt(c.transfer.x, c.transfer.y, c.points[0]?.height ?? this.h[id]);
        } else {
          for (let i = Math.max(0, c.next); i < c.points.length; i += 1) {
            const pt = c.points[i];
            pushPt(pt.x, pt.y, pt.height);
          }
        }
      }
      return out;
    }

    const traceField = (fieldId: number, startX: number, startY: number, startFloor: number): { x: number; y: number; h: number } => {
      const f = this.fieldFloor[fieldId] ?? startFloor;
      const gx = this.fieldGoal[fieldId * 2];
      const gy = this.fieldGoal[fieldId * 2 + 1];
      const grid = this.grids[f];
      const key = this.fieldKey[fieldId];
      const data = this.fields[fieldId] ?? (key ? this.goalCache.get(key)?.data : undefined);
      if (grid && data) {
        let cell = grid.cellAt(startX, startY);
        if (cell >= 0 && data[cell] < UNREACHABLE) {
          let steps = 0;
          while (steps < 240 && data[cell] > ARRIVED) {
            const cur = data[cell];
            let bestCell = -1;
            let bestVal = cur;
            const base = cell * 8;
            for (let k = 0; k < 8; k += 1) {
              const nb = grid.neighbours[base + k];
              if (nb >= 0 && data[nb] < bestVal) {
                bestVal = data[nb];
                bestCell = nb;
              }
            }
            if (bestCell < 0) break;
            cell = bestCell;
            pushPt(grid.cx[cell], grid.cy[cell], this.floorHeight(f, cell));
            steps += 1;
          }
        }
      }
      const goalCell = grid ? grid.cellAt(gx, gy) : -1;
      const gh = goalCell >= 0 ? this.floorHeight(f, goalCell) : (out[out.length - 1]?.h ?? this.h[id]);
      pushPt(gx, gy, gh);
      return { x: gx, y: gy, h: gh };
    };

    const act = this.act[id];
    const base = id * STEPS * 2;
    const len = this.length[id];
    const pc = this.pc[id];
    let curFloor = this.floor[id];
    let curX = this.x[id];
    let curY = this.y[id];
    let curH = this.h[id];

    // 3. Current active action
    if (act === ACT.walk) {
      const fieldId = this.tx[id] | 0;
      if (fieldId >= 0 && fieldId < this.fields.length) {
        const end = traceField(fieldId, curX, curY, curFloor);
        curX = end.x; curY = end.y; curH = end.h;
      }
    } else if (act === ACT.toPoint || act === ACT.served || act === ACT.exit) {
      if (!Number.isNaN(this.viaX[id]) && !Number.isNaN(this.viaY[id])) {
        pushPt(this.viaX[id], this.viaY[id], curH);
      }
      const grid = this.grids[curFloor];
      const tc = grid ? grid.cellAt(this.tx[id], this.ty[id]) : -1;
      curH = tc >= 0 ? this.floorHeight(curFloor, tc) : curH;
      curX = this.tx[id]; curY = this.ty[id];
      pushPt(curX, curY, curH);
    } else if (act === ACT.queued) {
      const qIdx = this.queue[id];
      const q = qIdx >= 0 ? this.queues[qIdx] : undefined;
      if (q && q.servers.length > 0) {
        const srv = q.servers[0];
        pushPt(srv.x, srv.y, curH);
        curX = srv.x; curY = srv.y;
      }
    }

    // 4. Look ahead along remaining script steps so queued / multi-leg walkers see upcoming waypoints.
    for (let stepIdx = pc + 1; stepIdx < len; stepIdx += 1) {
      const kind = this.script[base + stepIdx * 2];
      const arg = this.script[base + stepIdx * 2 + 1];
      if (kind === STEP.floor) {
        curFloor = arg;
      } else if (kind === STEP.walk) {
        const end = traceField(arg, curX, curY, curFloor);
        curX = end.x; curY = end.y; curH = end.h;
      } else if (kind === STEP.point) {
        const px = this.points[arg * 2];
        const py = this.points[arg * 2 + 1];
        if (px !== undefined && py !== undefined) {
          const grid = this.grids[curFloor];
          const c = grid ? grid.cellAt(px, py) : -1;
          curH = c >= 0 ? this.floorHeight(curFloor, c) : curH;
          curX = px; curY = py;
          pushPt(curX, curY, curH);
        }
      } else if (kind === STEP.sit) {
        const sx = this.seats[arg * 3];
        const sy = this.seats[arg * 3 + 1];
        if (sx !== undefined && sy !== undefined) {
          const grid = this.grids[curFloor];
          const c = grid ? grid.cellAt(sx, sy) : -1;
          curH = c >= 0 ? this.floorHeight(curFloor, c) : curH;
          curX = sx; curY = sy;
          pushPt(curX, curY, curH);
        }
      } else if (kind === STEP.queue) {
        const q = this.queues[arg];
        if (q && q.servers.length > 0) {
          const srv = q.servers[0];
          const grid = this.grids[curFloor];
          const c = grid ? grid.cellAt(srv.x, srv.y) : -1;
          curH = c >= 0 ? this.floorHeight(curFloor, c) : curH;
          curX = srv.x; curY = srv.y;
          pushPt(curX, curY, curH);
        }
      }
    }
    return out;
  }
}
