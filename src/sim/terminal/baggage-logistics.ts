// Pure deterministic simulation of SFO's physical Baggage Handling System (BHS), live airside
// apron baggage tug-and-cart/ULD logistics, inbound claim-intake docks, and baggage personnel.
// Imports neither three.js nor DOM globals; uses its own forked RNG so existing passenger, road
// and flight-book streams remain bit-identical.

import {
  buildPath3D,
  EARLY_STORE,
  EXCEPTION_LANE,
  samplePath3D,
  samplePath3DInto,
  smoothPath3D,
  storeBayOffset,
  storeLane,
  type BaggageNetwork,
  type BhsHall,
  type BhsHallId,
  type Path3D,
  type SampledPose,
} from '../../shared/baggage-network.ts';
import { formatClock } from '../../shared/sun.ts';
import type { Visit } from '../airside/flights.ts';
import { secondsOfDay } from '../behaviour/time/day.ts';
import { CONFIG } from '../config.ts';
import { AIRCRAFT, AIRLINE_BY_CODE, DESTINATIONS } from '../fleet.ts';
import type { Rng } from '../rng.ts';
import type { CartAccess } from './baggage-ramp.ts';
import {
  advanceScreening, approachCrossing, earliestPickup, leaveStorage, nextDistributor, passedTurnout,
  placeScreening, planCrossing, planScreening, planStorage, type ScreeningProgress,
} from './screening-flow.ts';
import { markTables, moveTables, rackElevation, rackTransfer, requestTable, resetTables, type RackTransfer } from './rack-transfer.ts';
import { MakeUpSchedule, makeUpDistance, makeUpPose, type MakeUpRun } from './make-up.ts';

// Four lanes, five cases per level and two levels per lane. Overflow is
// outside the visible rack and has no lane until a place opens up.
const { lanes: STORE_LANES, depth: STORE_DEPTH } = EARLY_STORE;
const OVERFLOW = STORE_DEPTH * 2;

function releaseOrder(a: TrackedLogisticsBag, b: TrackedLogisticsBag): number {
  return a.makeUpOpensAt - b.makeUpOpensAt || a.sortReadyAt - b.sortReadyAt || a.id - b.id;
}

export type LogisticsBagStage =
  | 'checkinDesk'
  | 'checkinCollector'
  | 'dropChute'
  | 'trunkBelt'
  | 'atrPortal'
  | 'edsScanner'
  | 'manualEncode'
  | 'tsaScreen'
  | 'tsaSearch'
  | 'earlyStore'
  | 'lateStore'
  | 'sorterLoop'
  | 'makeUpBelt'
  | 'handlerLift'
  | 'makeUpCart'
  | 'apronTug'
  | 'tailTransferTug'
  | 'transferInboundTug'
  | 'transferBelt'
  | 'standLoad'
  | 'stowed'
  | 'standUnload'
  | 'inboundTug'
  | 'intakeUnload'
  | 'intakeBelt'
  | 'claimHandedOff';

export type BaggageWorkerRole =
  | 'tsa_screener'
  | 'tsa_search'
  | 'encoder'
  | 'makeup_handler'
  | 'tug_driver'
  | 'intake_handler';

export type WorkerAction = 'idle' | 'walk' | 'pickup' | 'lift' | 'carry' | 'sit' | 'inspect';

type BagZone = 'departures' | 'baggage' | 'apron' | 'arrivals';

export interface TrackedLogisticsBag {
  readonly id: number;
  visitId: number;
  fromVisitId?: number;
  direction: 'outbound' | 'transfer' | 'inbound';
  hallId: BhsHallId;
  stage: LogisticsBagStage;
  /** Visible in which layer: departures (collector/chute), baggage (BHS/trunk/intake), apron (tug cart), arrivals (intake near hood). */
  zone: BagZone | 'hidden';
  /** Physical location while another layer draws the bag or its belt is full. */
  hiddenZone: BagZone;
  x: number;
  y: number;
  h: number;
  px: number;
  py: number;
  ph: number;
  heading: number;
  pheading: number;
  pitch: number;
  ppitch: number;
  /** Assigned pier index (0..2) for outbound make-up, or -1. */
  pierIndex: number;
  /** Cart slot index (0..15) when stacked on a make-up or apron cart, or -1. */
  cartSlot: number;
  /** Active tug trip id when riding an apron tug train, or -1. */
  tugId: number;
  /** Active worker id currently handling this bag, or null. */
  workerId: string | null;
  /** Assigned claim carousel index for inbound bags, or -1. */
  carousel: number;
  /** Internal timeline & path fields (not mutated outside BaggageLogistics). */
  checkinPlace: number;
  checkinServer: number;
  deskAt: number;
  sortStartAt: number;
  sortReadyAt: number;
  makeUpEtd: number;
  makeUpOpensAt: number;
  makeUpClosesAt: number;
  cartJoinedAt: number;
  onScreen: boolean;
  searched: boolean;
  keyed: boolean;
  edsLane: number;
  screening?: ScreeningProgress;
  /** Lift starts once both the case and the handler reach the pickup.
   * A delayed island case retains its original arrival at the platform. */
  pickupAt?: number;
  delayedFrom?: number;
  /** Infinity while heading into the deep-store portal. The entry
   * time keeps its concealed onward passage on the same belt clock. */
  deepAt?: number;
  ebsLane: number;
  ebsSlot: number;
  holdSlot: number;
  makeUpRun: MakeUpRun | null;
  loadStartAt: number;
  loadEndAt: number;
  unloadStartAt: number;
  unloadEndAt: number;
  claimReadyAt: number;
  claimFedAt: number;
  dockArriveAt: number;
  wide: boolean;
  /** Earliest simulation time when this dormant bag needs position recomputation (`-Infinity` when actively moving). */
  nextWakeAt: number;
  /** Whether this bag currently resides in the active-stepping array. */
  inActive: boolean;
  /** True when currently visible on a moving conveyor belt (avoids per-tick string comparisons in overlap pass). */
  onBelt: boolean;
  /** Cached cosine & sine of belt heading (zero trig in overlap nudging). */
  cosH: number;
  sinH: number;
  /** Cached HallMeta & CheckinConveyor references (zero Map lookups in hot loop). */
  hallMetaRef: HallMeta | null;
  checkinConvRef: import('../../shared/baggage-network.ts').CheckinConveyor | null;
}

function physicalZone(bag: TrackedLogisticsBag): BagZone {
  return bag.zone === 'hidden' ? bag.hiddenZone : bag.zone;
}

/** A crowded conveyor can hide a case on either side of a floor boundary.
 * Record the current side each time, including when this case is still queued. */
function hideBag(bag: TrackedLogisticsBag, zone = physicalZone(bag)): void {
  bag.hiddenZone = zone;
  bag.zone = 'hidden';
}

/** The cutaway for following a bag or showing its route. */
export function logisticsBagFloor(bag: TrackedLogisticsBag) {
  const zone = physicalZone(bag);
  return zone === 'apron' ? 'off' : zone;
}

export type ApronTugKind = 'outbound' | 'tailToTail' | 'sortedTransfer' | 'inbound';

export type ApronTugPhase = 'approach' | 'driving' | 'waitingAtStand' | 'atStandWork' | 'unloadingAtDock' | 'returning' | 'done';

export interface ApronTugTrip {
  readonly id: number;
  readonly kind: ApronTugKind;
  readonly hallId: BhsHallId;
  readonly visitId: number;
  readonly fromVisitId?: number;
  readonly standId: string;
  readonly fromStandId?: string;
  readonly wide: boolean;
  readonly carousel: number;
  readonly driverId: string;
  caseIds: number[];
  phase: ApronTugPhase;
  /** Route polylines for empty approach leg (inbound), loaded leg, and empty return leg — ALL driven strictly forward. */
  approachPath: Path3D;
  drivePath: Path3D;
  returnPath: Path3D;
  /** Which forward polyline this tug is currently advancing along. */
  activeLeg: 'approach' | 'drive' | 'return';
  /** True once the tug has cleared its spawn portal/stand without overlapping any other visible tug. */
  visible: boolean;
  /** Consecutive ticks held waiting for another tug ahead to clear. */
  blockedTicks: number;
  startAt: number;
  arriveAt: number;
  workStartAt: number;
  workEndAt: number;
  returnStartAt: number;
  returnEndAt: number;
  /** Current & previous world pose of the tug cab (for alpha interpolation & pause invariance). */
  x: number;
  y: number;
  h: number;
  px: number;
  py: number;
  ph: number;
  heading: number;
  pheading: number;
  /** Current & previous world pose of the hitched baggage cart / ULD dolly (3.5 m behind tug cab). */
  cartX: number;
  cartY: number;
  cartH: number;
  pcartX: number;
  pcartY: number;
  pcartH: number;
  cartHeading: number;
  pcartHeading: number;
  /** Progress distance along active polyline (metres) for spacing control. */
  dist: number;
}

export interface BaggageWorker {
  readonly id: string;
  readonly role: BaggageWorkerRole;
  readonly roleLabel: string;
  readonly hallId: BhsHallId;
  readonly facilityName: string;
  readonly postLabel: string;
  readonly zone: 'baggage' | 'apron';
  readonly homeX: number;
  readonly homeY: number;
  readonly homeH: number;
  readonly homeHeading: number;
  x: number;
  y: number;
  h: number;
  px: number;
  py: number;
  ph: number;
  heading: number;
  pheading: number;
  action: WorkerAction;
  actionPhase: number;
  now: string;
  headingTo: string;
  activeVisitId: number | null;
  activeBagIds: number[];
  activeTugId: number | null;
  /** Dynamic tug drivers live only while their trip is active. */
  dynamic: boolean;
}

export interface BaggageLogisticsStats {
  inCollectorOrChute: number;
  inBhsScreening: number;
  inEarlyBagStore: number;
  atMakeUp: number;
  onApronTugs: number;
  inInboundIntake: number;
  activeTugs: number;
  workersOnDuty: number;
  totalTrackedBags: number;
}

export interface BaggageWorkerInspection {
  id: string;
  role: BaggageWorkerRole;
  roleLabel: string;
  facilityName: string;
  post: string;
  shift: string;
  now: string;
  headingTo: string;
  location: string;
  visitId: number | null;
  flightSummary: string | null;
  bagIds: number[];
  x: number;
  y: number;
  h: number;
}

export interface LogisticsBagDetail {
  stage: LogisticsBagStage;
  zone: TrackedLogisticsBag['zone'];
  hallName: string;
  now: string;
  short: string;
  headingTo: string;
  location: string;
  handler: string;
  workerId: string | null;
  x: number;
  y: number;
  h: number;
}

const WORKER_ROLE_LABELS: Record<BaggageWorkerRole, string> = {
  tsa_screener: 'TSA Checked-Baggage Screener',
  tsa_search: 'TSA Manual ETD Officer',
  encoder: 'Baggage Tag Encoding Clerk',
  makeup_handler: 'BHS Make-Up Baggage Handler',
  tug_driver: 'Apron Baggage Tug Driver',
  intake_handler: 'Inbound Claim-Intake Handler',
};

/** Exact hitch distance between tug cab center and hitched trailer center (matching GSE_MODELS). */
const HITCH_CART = 3.70;
const HITCH_DOLLY = 3.45;
/** Right-hand driving lane offset on two-way SFO airside service roads (2.9 m opposing center separation). */
const APRON_LANE_OFFSET = 1.45;
/** Physical OBB half-dimensions (real GLB half-size + generous daylight buffer) for zero-overlap apron tug spacing. */
const TUG_CAB_HL = 1.86;
const TUG_CAB_HW = 0.96;
const TUG_CART_HL = 1.88;
const TUG_CART_HW = 1.02;
const TUG_GRID_CELL = 12;
const TUG_INV_CELL = 1 / TUG_GRID_CELL;
const TUG_HASH_SIZE = 1024;
const TUG_HASH_MASK = TUG_HASH_SIZE - 1;
const BAG_HASH_SIZE = 2048;
const BAG_HASH_MASK = BAG_HASH_SIZE - 1;

interface TugObb {
  tugId: number;
  x: number;
  y: number;
  c: number;
  s: number;
  hl: number;
  hw: number;
}

/** A queued train often tries the same move again. Keep the box that
 * collided and the slot where we found an obstacle on the previous try. */
interface HeldMove {
  tug: ApronTugTrip;
  path: Path3D;
  dist: number;
  offset: number;
  hitch: number;
  slot: number;
  box: TugObb;
}

// One hint per live trip. The first query after restoring an opening simply
// checks the grid in full, as for a newly dispatched trip.
const heldMoves = new WeakMap<ApronTugTrip, HeldMove>();
type SkippedSamples = { cab?: HeldMove; cart?: HeldMove };

/** Zero-allocation 2D Separating Axis Theorem check between two oriented boxes. */
function obbOverlap(a: TugObb, b: TugObb): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const maxR = a.hl + a.hw + b.hl + b.hw;
  if (dx * dx + dy * dy > maxR * maxR) return false;
  // The same four projections in both directions. Keep the actual squared
  // axis lengths and the original grouping at a just-touching boundary.
  const along = Math.abs(a.c * b.c + a.s * b.s);
  const across = Math.abs(a.c * b.s - a.s * b.c);
  const aa = a.c * a.c + a.s * a.s;
  const bb = b.c * b.c + b.s * b.s;
  return (
    Math.abs(dx * a.c + dy * a.s) < a.hl * aa + (b.hl * along + b.hw * across) &&
    Math.abs(dy * a.c - dx * a.s) < a.hw * aa + (b.hl * across + b.hw * along) &&
    Math.abs(dx * b.c + dy * b.s) < a.hl * along + a.hw * across + b.hl * bb &&
    Math.abs(dy * b.c - dx * b.s) < a.hl * across + a.hw * along + b.hw * bb
  );
}

function shiftWindow(now: number): string {
  const { shiftsFrom, shiftHours } = CONFIG.baggageLogistics;
  const h = (secondsOfDay(now) / 3600) % 24;
  const idx = Math.floor((((h - shiftsFrom) % 24) + 24) % 24 / shiftHours);
  const s = (shiftsFrom + idx * shiftHours) % 24;
  const e = (s + shiftHours) % 24;
  return `${formatClock(s * 3600)}–${formatClock(e * 3600)} · On duty`;
}

/** Local slot offset on a 16-bag covered baggage cart (9 bags per layer, 2 layers). */
export function cartBagOffset(slot: number): { along: number; across: number; up: number } {
  const s = Math.max(0, slot) % 18;
  const tile = s % 9;
  return {
    along: ((tile % 3) - 1) * 0.56,
    across: (Math.floor(tile / 3) - 1) * 0.36,
    up: 0.58 + Math.floor(s / 9) * 0.24,
  };
}

function worldOnCartInto(cx: number, cy: number, ch: number, heading: number, slot: number, out: { x: number; y: number; h: number }): void {
  const s = Math.max(0, slot) % 18;
  const tile = s % 9;
  const along = ((tile % 3) - 1) * 0.56;
  const across = (Math.floor(tile / 3) - 1) * 0.36;
  const up = 0.58 + Math.floor(s / 9) * 0.24;
  const c = Math.cos(heading), sn = Math.sin(heading);
  out.x = cx + c * along - sn * across;
  out.y = cy + sn * along + c * across;
  out.h = ch + up;
}

interface HallMeta {
  readonly hall: BhsHall;
  liftFree?: number[];
  rack?: RackTransfer;
  encWorker: BaggageWorker | null;
  scrWorker: BaggageWorker | null;
  etdWorker: BaggageWorker | null;
  makeupWorkers: (BaggageWorker | null)[];
  schedule: MakeUpSchedule;
  held: Set<number>;
  /** True once a full closed-loop backup scan on this tick found no clear slot left on `hall.sorterLoop`. */
  loopFull: boolean;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function lerpAngle(a: number, b: number, t: number): number {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * Math.max(0, Math.min(1, t));
}

export class BaggageLogistics {
  readonly network: BaggageNetwork;
  private readonly rng: Rng;
  private cartAccess?: (id: number) => CartAccess;
  private visitLookup: (visitId: number) => Visit | undefined;
  private areaOfVisit: (visit: Visit) => string;
  private readonly bagsMap = new Map<number, TrackedLogisticsBag>();
  private readonly activeBags: TrackedLogisticsBag[] = [];
  private readonly wakeHeap: { bag: TrackedLogisticsBag; at: number }[] = [];
  private readonly tugsList: ApronTugTrip[] = [];
  private readonly tugsById = new Map<number, ApronTugTrip>();
  private readonly inboundTugIndex = new Map<string, ApronTugTrip>();
  private readonly workersMap = new Map<string, BaggageWorker>();
  private readonly staticWorkers: BaggageWorker[] = [];
  private readonly hallMeta = new Map<BhsHallId, HallMeta>();
  private readonly intakeWorkers: (BaggageWorker | null)[] = [];
  private readonly flightPier = new Map<number, { hallId: BhsHallId; pierIndex: number }>();
  private readonly ebsOccupied = new Map<BhsHallId, Map<number, TrackedLogisticsBag>>();
  private readonly clearing: { hall: BhsHallId; index: number; at: number }[] = [];
  private readonly ebsWaiting = new Map<BhsHallId, Set<TrackedLogisticsBag>>();
  private readonly staticCartObbs: TugObb[] = [];
  private readonly tugObbs = new Map<number, { cab: TugObb; cart: TugObb; cabSlot: number; cartSlot: number; driver: BaggageWorker }>();
  private readonly tugHashHead = new Int32Array(TUG_HASH_SIZE).fill(-1);
  private readonly tugHashTouched: number[] = [];
  private readonly tugNodes: TugObb[] = [];
  private tugNodeNext = new Int32Array(512);
  private tugNodeBucket = new Int32Array(512);
  private tugNodeActive = new Uint8Array(512);
  private readonly activeTugsScratch: ApronTugTrip[] = [];
  private readonly activeEntriesScratch: { cab: TugObb; cart: TugObb; cabSlot: number; cartSlot: number; driver: BaggageWorker }[] = [];
  private readonly legChangedScratch = new Set<number>();
  private readonly bagHashHead = new Int32Array(BAG_HASH_SIZE).fill(-1);
  private readonly bagHashTouched: number[] = [];
  private bagNodeCount = 0;
  private bagNodeX = new Float64Array(512);
  private bagNodeY = new Float64Array(512);
  private bagNodeH = new Float64Array(512);
  private bagNodeNext = new Int32Array(512);
  private readonly cartBagsSet = new Set<TrackedLogisticsBag>();
  private deferredMerge?: Set<TrackedLogisticsBag>;
  private screeningQueue?: TrackedLogisticsBag[];
  private readonly cartScratch: TrackedLogisticsBag[] = [];
  private cartDirty = false;
  private readonly poseA: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0, cosH: 1, sinH: 0 };
  private readonly poseB: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0, cosH: 1, sinH: 0 };
  private readonly cartPt = { x: 0, y: 0, h: 0 };
  private readonly candPose = { x: 0, y: 0, h: 0, heading: 0, cabC: 1, cabS: 0, cartX: 0, cartY: 0, cartH: 0, cartHeading: 0, cartC: 1, cartS: 0 };
  private readonly candCabObb: TugObb = { tugId: 0, x: 0, y: 0, c: 1, s: 0, hl: TUG_CAB_HL, hw: TUG_CAB_HW };
  private readonly candCartObb: TugObb = { tugId: 0, x: 0, y: 0, c: 1, s: 0, hl: TUG_CART_HL, hw: TUG_CART_HW };
  private nextTugId = 1;
  private stepTick = 0;
  private now = 0;
  /** Last submitted tick, absent during a discontinuous initialization. */
  private liveFrom?: number;

  connect(lookup: (visitId: number) => Visit | undefined, area: (visit: Visit) => string, access: (id: number) => CartAccess): void {
    this.visitLookup = lookup;
    this.areaOfVisit = area;
    this.cartAccess = access;
  }

  constructor(
    network: BaggageNetwork,
    rng: Rng,
    visitLookup: (visitId: number) => Visit | undefined,
    areaOfVisit: (visit: Visit) => string,
    startTime: number,
    cartAccess?: (id: number) => CartAccess,
  ) {
    this.network = network;
    this.rng = rng;
    this.visitLookup = visitLookup;
    this.areaOfVisit = areaOfVisit;
    this.now = startTime;
    this.cartAccess = cartAccess;
    this.seedStaticPersonnel();
    for (const hall of this.network.halls) {
      for (const pier of hall.piers) {
        this.staticCartObbs.push({
          tugId: -1,
          x: pier.cartSpot.x,
          y: pier.cartSpot.y,
          c: Math.cos(pier.cartSpot.heading),
          s: Math.sin(pier.cartSpot.heading),
          hl: TUG_CART_HL,
          hw: TUG_CART_HW,
        });
      }
    }
  }

  private seedStaticPersonnel(): void {
    // Staff every BHS hall's TSA screening consoles, ETD search table, encoding desk, and 3 make-up piers.
    for (const hall of this.network.halls) {
      const meta: HallMeta = {
        hall,
        encWorker: null,
        scrWorker: null,
        etdWorker: null,
        makeupWorkers: hall.piers.map(() => null),
        schedule: new MakeUpSchedule(hall),
        held: new Set(),
        loopFull: false,
      };
      this.hallMeta.set(hall.id, meta);

      hall.stations.forEach((st, idx) => {
        const id = `bhs:${hall.id}:${st.role}:${idx}`;
        const w: BaggageWorker = {
          id,
          role: st.role,
          roleLabel: WORKER_ROLE_LABELS[st.role],
          hallId: hall.id,
          facilityName: hall.name,
          postLabel: st.label,
          zone: 'baggage',
          homeX: st.x,
          homeY: st.y,
          homeH: st.h,
          homeHeading: st.heading,
          x: st.x,
          y: st.y,
          h: st.h,
          px: st.x,
          py: st.y,
          ph: st.h,
          heading: st.heading,
          pheading: st.heading,
          action: 'idle',
          actionPhase: 0,
          now: `Monitoring ${st.label}`,
          headingTo: hall.name,
          activeVisitId: null,
          activeBagIds: [],
          activeTugId: null,
          dynamic: false,
        };
        this.staticWorkers.push(w);
        this.workersMap.set(id, w);
        if (st.role === 'encoder' && !meta.encWorker) meta.encWorker = w;
        else if (st.role === 'tsa_screener' && !meta.scrWorker) meta.scrWorker = w;
        else if (st.role === 'tsa_search' && !meta.etdWorker) meta.etdWorker = w;
      });

      for (const pier of hall.piers) {
        const id = `bhs:${hall.id}:makeup:${pier.index}`;
        const w: BaggageWorker = {
          id,
          role: 'makeup_handler',
          roleLabel: WORKER_ROLE_LABELS.makeup_handler,
          hallId: hall.id,
          facilityName: hall.name,
          postLabel: `${hall.name} · ${pier.label}`,
          zone: 'baggage',
          homeX: pier.handlerSpot.x,
          homeY: pier.handlerSpot.y,
          homeH: pier.handlerSpot.h,
          homeHeading: pier.handlerSpot.heading,
          x: pier.handlerSpot.x,
          y: pier.handlerSpot.y,
          h: pier.handlerSpot.h,
          px: pier.handlerSpot.x,
          py: pier.handlerSpot.y,
          ph: pier.handlerSpot.h,
          heading: pier.handlerSpot.heading,
          pheading: pier.handlerSpot.heading,
          action: 'idle',
          actionPhase: 0,
          now: `Standing by at ${pier.label} for sorted bags`,
          headingTo: `${hall.name} · ${pier.label}`,
          activeVisitId: null,
          activeBagIds: [],
          activeTugId: null,
          dynamic: false,
        };
        this.staticWorkers.push(w);
        this.workersMap.set(id, w);
        meta.makeupWorkers[pier.index] = w;
      }
    }

    // Staff inbound claim-intake handlers (one dedicated intake dock worker per claim hall complex).
    const seenIntakePlace = new Map<number, BaggageWorker>();
    for (const intake of this.network.claimIntakes) {
      let existing = seenIntakePlace.get(intake.placeId);
      if (!existing) {
        const id = `intake:${intake.placeId}`;
        existing = {
          id,
          role: 'intake_handler',
          roleLabel: WORKER_ROLE_LABELS.intake_handler,
          hallId: intake.bhsHallId,
          facilityName: `${intake.hallName} Inbound Dock`,
          postLabel: `${intake.hallName} Inbound Intake`,
          zone: 'baggage',
          homeX: intake.handlerSpot.x,
          homeY: intake.handlerSpot.y,
          homeH: intake.handlerSpot.h,
          homeHeading: intake.handlerSpot.heading,
          x: intake.handlerSpot.x,
          y: intake.handlerSpot.y,
          h: intake.handlerSpot.h,
          px: intake.handlerSpot.x,
          py: intake.handlerSpot.y,
          ph: intake.handlerSpot.h,
          heading: intake.handlerSpot.heading,
          pheading: intake.handlerSpot.heading,
          action: 'idle',
          actionPhase: 0,
          now: `Standing by at ${intake.hallName} inbound belt`,
          headingTo: `${intake.hallName} Inbound Dock`,
          activeVisitId: null,
          activeBagIds: [],
          activeTugId: null,
          dynamic: false,
        };
        seenIntakePlace.set(intake.placeId, existing);
        this.staticWorkers.push(existing);
        this.workersMap.set(id, existing);
      }
      this.intakeWorkers[intake.carousel] = existing;
    }
  }

  /** Assign a stable make-up pier (0..2) in a BHS hall for a departing flight. */
  private pierForFlight(visitId: number, preferredHall: BhsHallId): { hallId: BhsHallId; pierIndex: number } {
    const existing = this.flightPier.get(visitId);
    if (existing) return existing;
    const visit = this.visitLookup(visitId);
    const hallId = visit ? this.network.hallForArea(this.areaOfVisit(visit)) : preferredHall;
    const assigned = { hallId, pierIndex: Math.abs(visitId) % 3 };
    this.flightPier.set(visitId, assigned);
    return assigned;
  }

  private isWide(visitId: number): boolean {
    const v = this.visitLookup(visitId);
    if (!v) return false;
    const body = AIRCRAFT[v.rotation.type]?.body;
    return body === 'wide' || body === 'super';
  }

  // ---- Lifecycle hooks invoked by Terminals / BaggageRamp / BaggageClaim --------------------

  /** A bag was placed on a check-in desk belt at `deskAt`. */
  onCheckinDrop(id: number, visitId: number, placeId: number, server: number, deskAt: number, fromVisitId?: number): void {
    const conv = this.network.checkinByPlace.get(placeId);
    const hallId = conv?.hallId ?? this.pierForFlight(visitId, 'T1').hallId;
    const bag = this.ensureBag(id, visitId, 'outbound', hallId);
    if (fromVisitId !== undefined) {
      // A through-tagged bag leaves its owner here, on the arrivals floor.
      // A desk induction is screened even though this is a connecting case.
      bag.direction = 'outbound';
      bag.visitId = visitId;
      bag.fromVisitId = fromVisitId;
      bag.carousel = -1;
      bag.tugId = -1;
    }
    // `BaggageRamp.accept` schedules sorting before `onCheckinDrop` runs; bind the bag to its real check-in terminal's BHS hall!
    if (bag.hallId !== hallId) {
      bag.hallId = hallId;
      bag.hallMetaRef = this.hallMeta.get(hallId) ?? this.hallMeta.get(this.network.halls[0].id)!;
    }
    bag.makeUpRun = null;
    bag.checkinPlace = placeId;
    bag.checkinConvRef = conv ?? null;
    bag.checkinServer = server;
    bag.deskAt = deskAt;
    bag.sortStartAt = deskAt + CONFIG.baggageLogistics.deskBeltSeconds;
    if (Number.isFinite(bag.sortReadyAt)) bag.sortReadyAt = Math.max(bag.sortStartAt + 15, bag.sortReadyAt);
    bag.stage = 'checkinDesk';
    bag.zone = fromVisitId === undefined ? 'departures' : 'arrivals';
    this.wakeBag(bag);
    const startP = conv?.serverExits[Math.max(0, Math.min((conv.serverExits.length || 1) - 1, server))];
    if (startP) {
      bag.x = bag.px = startP.x;
      bag.y = bag.py = startP.y;
      bag.h = bag.ph = startP.h;
    }
    this.positionBagAt(bag, this.now, true);
  }

  /** `BaggageRamp.sort` scheduled bag `id` through the BHS from `enteredAt` to `readyAt`. */
  onSortScheduled(
    id: number,
    visitId: number,
    enteredAt: number,
    readyAt: number,
    opensAt: number,
    closesAt: number,
    flags: { onScreen: boolean; searched: boolean; keyed: boolean },
    input: 'desk' | 'transfer',
    fromVisitId?: number,
  ): void {
    const existing = this.bagsMap.get(id);
    const pier = this.pierForFlight(visitId, existing?.hallId ?? 'T1');
    const retag = existing && (existing.stage === 'lateStore' || (input === 'transfer' && existing.visitId !== visitId));
    const hallId = existing && !retag && existing.checkinPlace >= 0 ? existing.hallId : pier.hallId;
    const bag = this.ensureBag(id, visitId, input === 'transfer' ? 'transfer' : 'outbound', hallId);
    if (retag) {
      // A replacement tag starts here in the bag room. The previous
      // desk, departure and timestamp belong to the missed flight.
      bag.checkinPlace = -1;
      bag.checkinConvRef = null;
      bag.direction = 'transfer';
      bag.hallId = hallId;
      bag.hallMetaRef = this.hallMeta.get(hallId)!;
    }
    bag.visitId = visitId;
    if (fromVisitId !== undefined) bag.fromVisitId = fromVisitId;
    bag.screening = undefined;
    bag.deepAt = undefined;
    bag.pickupAt = undefined;
    bag.delayedFrom = undefined;
    bag.onScreen = flags.onScreen;
    bag.searched = flags.searched;
    bag.keyed = flags.keyed;
    bag.makeUpEtd = this.visitLookup(visitId)?.etd ?? -Infinity;
    bag.makeUpOpensAt = opensAt;
    bag.makeUpClosesAt = closesAt;
    bag.pierIndex = pier.pierIndex;
    bag.wide = this.isWide(visitId);
    if (bag.checkinPlace < 0) bag.deskAt = enteredAt;
    bag.sortStartAt = bag.checkinPlace >= 0 ? bag.deskAt + CONFIG.baggageLogistics.deskBeltSeconds : enteredAt;
    bag.sortReadyAt = Math.max(bag.sortStartAt + 15, readyAt);
    bag.cartJoinedAt = -Infinity;
    bag.makeUpRun = null;
    this.wakeBag(bag);
    this.positionBagAt(bag, this.now, true);
  }

  /** Each of the eight straight queues in a hall can discharge only
   * from its front. Keep flights separate so a delay in one can never
   * trap another. Fill the tail of a compatible queue before starting
   * a new one. Equal-time tags leave in the ramp's screening order. */
  private tryShelf(bag: TrackedLogisticsBag): boolean {
    let used = this.ebsOccupied.get(bag.hallId);
    if (!used) { used = new Map(); this.ebsOccupied.set(bag.hallId, used); }
    let index = -1;
    for (let lane = 0; lane < 2 * STORE_LANES; lane++) {
      const front = lane * STORE_DEPTH;
      let next = front + STORE_DEPTH;
      while (next > front && !used.has(next - 1)) next--;
      if (next === front) {
        if (index < 0) index = front;
      } else if (next < front + STORE_DEPTH) {
        const ahead = used.get(next - 1)!;
        if (ahead.visitId !== bag.visitId) continue;
        if (bag.makeUpRun) {
          if (!ahead.makeUpRun || ahead.makeUpRun.liftAt >= bag.makeUpRun.liftAt) continue;
        } else if (!ahead.makeUpRun && releaseOrder(ahead, bag) >= 0) continue;
        index = next;
        break;
      }
    }
    if (index < 0) return false;
    const lane = Math.floor(index / STORE_DEPTH) % STORE_LANES;
    const slot = index % STORE_DEPTH + Math.floor(index / (STORE_LANES * STORE_DEPTH)) * STORE_DEPTH;
    if (bag.makeUpRun && !bag.hallMetaRef!.schedule.fromShelf(
      bag.makeUpRun, bag.pierIndex, lane, slot, this.now,
    )) return false;
    used.set(index, bag);
    bag.ebsLane = lane;
    bag.ebsSlot = slot;
    return true;
  }

  private allocateEbsSlot(bag: TrackedLogisticsBag): void {
    if (this.tryShelf(bag)) return;
    let waiting = this.ebsWaiting.get(bag.hallId);
    if (!waiting) { waiting = new Set(); this.ebsWaiting.set(bag.hallId, waiting); }
    waiting.add(bag);
    bag.ebsLane = -1;
    bag.ebsSlot = OVERFLOW;
  }

  private freeShelf(hall: BhsHallId, index: number): void {
    this.ebsOccupied.get(hall)!.delete(index);
    const waiting = this.ebsWaiting.get(hall);
    if (waiting?.size) for (const next of [...waiting].sort(releaseOrder)) {
      // Live overflow circulates. Grant a shelf only at the actual
      // distributor, so a later arrival cannot enter a row ahead of
      // an earlier grant still on the far side of the sorter.
      if (next.screening?.active || !this.tryShelf(next)) continue;
      waiting.delete(next);
      this.wakeBag(next);
    }
  }

  private releaseEbsSlot(bag: TrackedLogisticsBag, leaveAt?: number): void {
    if (bag.ebsSlot < 0) return;
    if (bag.ebsSlot === OVERFLOW) {
      this.ebsWaiting.get(bag.hallId)?.delete(bag);
    } else {
      const lane = bag.ebsLane + Math.floor(bag.ebsSlot / STORE_DEPTH) * STORE_LANES;
      const offset = bag.ebsSlot % STORE_DEPTH;
      const index = lane * STORE_DEPTH + offset;
      // The former occupant still travels through every bay ahead of it.
      // Hold its place until it is one pitch beyond the front of the rack.
      const at = (leaveAt ?? -Infinity) + (offset + 1) * EARLY_STORE.pitch / CONFIG.baggageLogistics.conveyorSpeed;
      if (at > this.now) this.clearing.push({ hall: bag.hallId, index, at });
      else this.freeShelf(bag.hallId, index);
    }
    bag.ebsSlot = -1;
    bag.ebsLane = -1;
    bag.deepAt = undefined;
  }

  /** A tag can sleep in early storage through an inbound delay. Shift
   * the window by the change since induction before booking a crossing. */
  private refreshMakeUp(bag: TrackedLogisticsBag): void {
    if (bag.makeUpRun || Number.isFinite(bag.cartJoinedAt)) return;
    const etd = this.visitLookup(bag.visitId)?.etd;
    if (etd === undefined || etd === bag.makeUpEtd) return;
    // A predicted miss can still be saved by a delay. Only a decision
    // already made by the ramp leaves the case on the exception spur.
    if (this.cartAccess?.(bag.id) === 'rejected') return;
    if (Number.isFinite(bag.makeUpEtd)) {
      bag.makeUpOpensAt += etd - bag.makeUpEtd;
      bag.makeUpClosesAt += etd - bag.makeUpEtd;
    }
    bag.makeUpEtd = etd;
  }

  private reserveMakeUp(bag: TrackedLogisticsBag, at: number): MakeUpRun {
    const meta = bag.hallMetaRef!;
    return bag.makeUpRun ??= meta.schedule.book(bag.pierIndex, at, bag.ebsLane, bag.ebsSlot);
  }

  private releaseHold(bag: TrackedLogisticsBag): void {
    if (bag.holdSlot < 0) return;
    const held = bag.hallMetaRef!.held;
    held.delete(bag.holdSlot);
    bag.holdSlot = -1;
  }

  /** A place on the cart has been assigned. The case still has to
   * reach the handler, who may already be lifting another case. */
  onMakeUpCart(id: number, visitId: number, at: number, slot: number): void {
    const bag = this.bagsMap.get(id);
    if (!bag) return;
    this.releaseHold(bag);
    const pier = this.pierForFlight(visitId, bag.hallId);
    // Keep a checked bag in the BHS hall where its check-in chute delivered it; only assign gate hall if unbound.
    if (bag.checkinPlace < 0 && bag.hallId !== pier.hallId) {
      this.releaseEbsSlot(bag);
      bag.makeUpRun = null;
      bag.hallId = pier.hallId;
      bag.hallMetaRef = this.hallMeta.get(pier.hallId) ?? this.hallMeta.get(this.network.halls[0].id)!;
    }
    bag.pierIndex = pier.pierIndex;
    bag.cartSlot = slot;
    bag.cartJoinedAt = at;
    // A cart may have been full for several minutes at another hall.
    // Start this case from its current position, never in the past.
    this.reserveMakeUp(bag, this.stepTick > 0 ? Math.max(at, this.now) : at);
    this.wakeBag(bag);
  }

  stagedAt(id: number): number | undefined {
    const run = this.bagsMap.get(id)?.makeUpRun;
    return run ? run.liftAt + CONFIG.baggageLogistics.handlerLiftSeconds : undefined;
  }

  /** A full/final cart (or hot tail-to-tail transfer batch) leaves make-up or an inbound stand at `leftAt`, reaching the target stand at `arriveAt`. */
  onCartDispatched(
    visitId: number,
    ids: readonly number[],
    leftAt: number,
    arriveAt: number,
    via: 'cart' | 'across',
    fromVisitId?: number,
  ): void {
    if (!ids.length) return;
    const visit = this.visitLookup(visitId);
    const standId = visit?.stand || '';
    const toNode = this.network.apron.standNode.get(standId) ?? 0;
    const pier = this.pierForFlight(visitId, 'T1');

    // Group outbound cart bags by the actual BHS hall where each bag was sorted & staged so no bag ever teleports across terminals.
    const groups = new Map<BhsHallId, number[]>();
    if (via === 'across') {
      groups.set(pier.hallId, [...ids]);
    } else {
      for (const cid of ids) {
        const hId = this.bagsMap.get(cid)?.hallId ?? pier.hallId;
        const list = groups.get(hId);
        if (list) list.push(cid);
        else groups.set(hId, [cid]);
      }
    }

    const fromVisit = fromVisitId !== undefined ? this.visitLookup(fromVisitId) : undefined;
    const fromStandId = fromVisit?.stand;
    const dock = this.network.apron.standDock.get(standId);

    for (const [hallId, groupIds] of groups) {
      const hall = this.network.hallById.get(hallId) ?? this.network.halls[0];
      const fromNode = via === 'across' && fromStandId ? (this.network.apron.standNode.get(fromStandId) ?? hall.apronNode) : hall.apronNode;
      const roadPath = this.network.apron.route(fromNode, toNode);
      // Outbound tugs pull out cleanly from the BHS apron portal (never overlapping the static staged make-up carts inside the hall).
      const drivePts = via === 'cart'
        ? [hall.portal, ...roadPath.pts]
        : [...roadPath.pts];
      if (dock) drivePts.push({ x: dock.x, y: dock.y, h: 0 });
      const drivePath = smoothPath3D(buildPath3D(drivePts), 4.0, 5);

      const retRoad = this.network.apron.route(toNode, hall.apronNode);
      const returnPath = smoothPath3D(buildPath3D([...retRoad.pts, hall.portal]), 4.0, 5);

      const tugId = this.nextTugId++;
      const driverId = `tug:${tugId}`;
      const startAt = Math.max(leftAt, this.now);
      const minDrive = Math.ceil(drivePath.length / CONFIG.baggageLogistics.tugSpeed);
      const trip: ApronTugTrip = {
        id: tugId,
        kind: via === 'across' ? 'tailToTail' : 'outbound',
        hallId: hall.id,
        visitId,
        fromVisitId,
        standId,
        fromStandId,
        wide: this.isWide(visitId),
        carousel: -1,
        driverId,
        caseIds: [...groupIds],
        phase: 'driving',
        approachPath: drivePath,
        drivePath,
        returnPath,
        activeLeg: 'drive',
        visible: false,
        blockedTicks: 0,
        startAt,
        arriveAt: Math.max(startAt + Math.max(12, minDrive), arriveAt),
        workStartAt: Infinity,
        workEndAt: Infinity,
        returnStartAt: Infinity,
        returnEndAt: Infinity,
        x: drivePath.pts[0].x,
        y: drivePath.pts[0].y,
        h: drivePath.pts[0].h,
        px: drivePath.pts[0].x,
        py: drivePath.pts[0].y,
        ph: drivePath.pts[0].h,
        heading: 0,
        pheading: 0,
        cartX: drivePath.pts[0].x,
        cartY: drivePath.pts[0].y,
        cartH: drivePath.pts[0].h,
        pcartX: drivePath.pts[0].x,
        pcartY: drivePath.pts[0].y,
        pcartH: drivePath.pts[0].h,
        cartHeading: 0,
        pcartHeading: 0,
        dist: 0,
      };
      this.registerTug(trip);

      groupIds.forEach((cid, idx) => {
        const bag = this.ensureBag(cid, visitId, via === 'across' ? 'transfer' : 'outbound', hall.id);
        bag.tugId = tugId;
        bag.cartSlot = idx;
        bag.stage = via === 'across' ? 'tailTransferTug' : 'apronTug';
        bag.zone = 'apron';
        bag.workerId = driverId;
        this.wakeBag(bag);
      });
    }
  }

  /** A sorted transfer cart leaves arriving aircraft `fromVisitId` at `leftAt` to reach the BHS transfer dock at `arriveAt`. */
  onSortedTransferDrive(visitId: number, fromVisitId: number, ids: readonly number[], leftAt: number, arriveAt: number): void {
    if (!ids.length) return;
    const fromVisit = this.visitLookup(fromVisitId);
    const fromStandId = fromVisit?.stand || '';
    const fromNode = this.network.apron.standNode.get(fromStandId) ?? 0;
    const pier = this.pierForFlight(visitId, 'T1');
    const hall = this.network.hallById.get(pier.hallId) ?? this.network.halls[0];
    const roadPath = this.network.apron.route(fromNode, hall.apronNode);
    const drivePath = smoothPath3D(buildPath3D([...roadPath.pts, hall.portal]), 4.0, 5);
    const returnPath = smoothPath3D(buildPath3D([hall.portal, { x: hall.stagingSpot.x, y: hall.stagingSpot.y, h: hall.h }]), 3.0, 4);

    const tugId = this.nextTugId++;
    const driverId = `tug:${tugId}`;
    const startAt = Math.max(leftAt, this.now);
    const minDrive = Math.ceil(drivePath.length / CONFIG.baggageLogistics.tugSpeed);
    const arrival = Math.max(startAt + Math.max(12, minDrive), arriveAt);
    const trip: ApronTugTrip = {
      id: tugId,
      kind: 'sortedTransfer',
      hallId: hall.id,
      visitId,
      fromVisitId,
      standId: fromStandId,
      fromStandId,
      wide: this.isWide(fromVisitId),
      carousel: -1,
      driverId,
      caseIds: [...ids],
      phase: 'driving',
      approachPath: drivePath,
      drivePath,
      returnPath,
      activeLeg: 'drive',
      visible: false,
      blockedTicks: 0,
      startAt,
      arriveAt: arrival,
      workStartAt: arrival,
      workEndAt: arrival + 12,
      returnStartAt: arrival + 12,
      returnEndAt: arrival + 28,
      x: drivePath.pts[0].x,
      y: drivePath.pts[0].y,
      h: drivePath.pts[0].h,
      px: drivePath.pts[0].x,
      py: drivePath.pts[0].y,
      ph: drivePath.pts[0].h,
      heading: 0,
      pheading: 0,
      cartX: drivePath.pts[0].x,
      cartY: drivePath.pts[0].y,
      cartH: drivePath.pts[0].h,
      pcartX: drivePath.pts[0].x,
      pcartY: drivePath.pts[0].y,
      pcartH: drivePath.pts[0].h,
      cartHeading: 0,
      pcartHeading: 0,
      dist: 0,
    };
    this.registerTug(trip);
    ids.forEach((cid, idx) => {
      const bag = this.ensureBag(cid, visitId, 'transfer', hall.id);
      bag.fromVisitId = fromVisitId;
      bag.tugId = tugId;
      bag.cartSlot = idx;
      bag.stage = 'transferInboundTug';
      bag.zone = 'apron';
      bag.workerId = driverId;
      this.wakeBag(bag);
    });
  }

  /** A stand load batch (`RampBatch`) starts at `startsAt` and finishes at `endsAt`. */
  onLoadBatch(visitId: number, ids: readonly number[], startsAt: number, endsAt: number): void {
    const retDur = CONFIG.baggageLogistics.emptyReturnSeconds;
    const matchedTugs = new Set<number>();
    for (const cid of ids) {
      const bag = this.bagsMap.get(cid);
      if (!bag) continue;
      bag.loadStartAt = startsAt;
      bag.loadEndAt = endsAt;
      this.wakeBag(bag);
      if (bag.tugId >= 0) matchedTugs.add(bag.tugId);
    }
    for (const tid of matchedTugs) {
      const tug = this.tugsById.get(tid);
      if (!tug) continue;
      tug.workStartAt = startsAt;
      tug.workEndAt = endsAt;
      tug.returnStartAt = endsAt;
      tug.returnEndAt = endsAt + retDur;
    }
  }

  /** An arriving bag `id` was registered for claim carousel `carousel` after unloading from `visitId` at `unloadedAt` and ready for belt feed at `readyAt`. */
  onInboundClaimBag(id: number, visitId: number, carousel: number, unloadedAt: number, readyAt: number): void {
    const intake = this.network.claimIntakes[carousel];
    const hallId = intake?.bhsHallId ?? 'T1';
    const bag = this.ensureBag(id, visitId, 'inbound', hallId);
    bag.carousel = carousel;
    bag.unloadEndAt = unloadedAt;
    bag.unloadStartAt = unloadedAt - 64;
    bag.claimReadyAt = readyAt;
    const beltTime = CONFIG.baggageLogistics.intakeBeltSeconds;
    const dockArrive = Math.max(unloadedAt + 25, readyAt - beltTime - 16);
    bag.dockArriveAt = dockArrive;
    bag.wide = this.isWide(visitId);

    // Group arriving bags from the same flight/carousel/unload batch onto one live inbound tug+cart train in O(1)!
    const visit = this.visitLookup(visitId);
    const standId = visit?.stand || '';
    const idxKey = `${visitId}:${carousel}`;
    let tug = this.inboundTugIndex.get(idxKey);
    if (tug && (Math.abs(tug.startAt - unloadedAt) >= 4 || tug.caseIds.length >= 24 || tug.phase === 'done')) {
      tug = undefined;
    }
    if (!tug && intake) {
      const fromNode = this.network.apron.standNode.get(standId) ?? 0;
      const toNode = intake.apronNode;
      const hall = this.network.hallById.get(hallId) ?? this.network.halls[0];
      const dock = this.network.apron.standDock.get(standId);
      // Forward approach path: BHS portal -> arriving aircraft stand (NEVER driving backwards along returnPath!).
      const approachRoad = this.network.apron.route(hall.apronNode, fromNode);
      const approachPts = dock ? [hall.portal, ...approachRoad.pts, { x: dock.x, y: dock.y, h: 0 }] : [hall.portal, ...approachRoad.pts];
      const approachPath = smoothPath3D(buildPath3D(approachPts), 4.0, 5);
      // Forward loaded drive path: aircraft stand -> inbound claim intake dock.
      const roadPath = this.network.apron.route(fromNode, toNode);
      const drivePts = dock
        ? [{ x: dock.x, y: dock.y, h: 0 }, ...roadPath.pts, { x: intake.dockSpot.x, y: intake.dockSpot.y, h: intake.dockSpot.h }]
        : [...roadPath.pts, { x: intake.dockSpot.x, y: intake.dockSpot.y, h: intake.dockSpot.h }];
      const drivePath = smoothPath3D(buildPath3D(drivePts), 4.0, 5);
      // Forward empty return path: inbound claim intake dock -> BHS portal.
      const retRoad = this.network.apron.route(toNode, hall.apronNode);
      const returnPath = smoothPath3D(buildPath3D([
        { x: intake.dockSpot.x, y: intake.dockSpot.y, h: intake.dockSpot.h },
        ...retRoad.pts,
        hall.portal,
      ]), 4.0, 5);
      const tugId = this.nextTugId++;
      const driverId = `tug:${tugId}`;
      tug = {
        id: tugId,
        kind: 'inbound',
        hallId,
        visitId,
        standId,
        wide: this.isWide(visitId),
        carousel,
        driverId,
        caseIds: [],
        phase: 'atStandWork',
        approachPath,
        drivePath,
        returnPath,
        activeLeg: 'approach',
        visible: false,
        blockedTicks: 0,
        startAt: unloadedAt,
        arriveAt: dockArrive,
        workStartAt: unloadedAt - 64,
        workEndAt: unloadedAt,
        returnStartAt: readyAt + 12,
        returnEndAt: readyAt + 12 + CONFIG.baggageLogistics.emptyReturnSeconds,
        x: drivePath.pts[0].x,
        y: drivePath.pts[0].y,
        h: drivePath.pts[0].h,
        px: drivePath.pts[0].x,
        py: drivePath.pts[0].y,
        ph: drivePath.pts[0].h,
        heading: 0,
        pheading: 0,
        cartX: drivePath.pts[0].x,
        cartY: drivePath.pts[0].y,
        cartH: drivePath.pts[0].h,
        pcartX: drivePath.pts[0].x,
        pcartY: drivePath.pts[0].y,
        pcartH: drivePath.pts[0].h,
        cartHeading: 0,
        pcartHeading: 0,
        dist: 0,
      };
      this.registerTug(tug);
      this.inboundTugIndex.set(idxKey, tug);
    }
    if (tug) {
      bag.tugId = tug.id;
      bag.cartSlot = tug.caseIds.length;
      tug.caseIds.push(id);
      tug.arriveAt = Math.min(tug.arriveAt, dockArrive);
      tug.returnStartAt = Math.max(tug.returnStartAt, readyAt + 8);
      tug.returnEndAt = tug.returnStartAt + CONFIG.baggageLogistics.emptyReturnSeconds;
    }
    this.positionBagAt(bag, this.now, true);
  }

  /** Record the exact `fedAt` timestamp once `BaggageClaim` feeds arriving bag `id` onto its public carousel. */
  onClaimFed(id: number, fedAt: number): void {
    const bag = this.bagsMap.get(id);
    if (bag) {
      bag.claimFedAt = fedAt;
      this.wakeBag(bag);
    }
  }

  private wakeBag(bag: TrackedLogisticsBag): void {
    bag.nextWakeAt = -Infinity;
    if (!bag.inActive) {
      bag.inActive = true;
      this.activeBags.push(bag);
    }
  }

  private pushWake(bag: TrackedLogisticsBag, at: number): void {
    const heap = this.wakeHeap;
    const item = { bag, at };
    let i = heap.length;
    heap.push(item);
    while (i > 0) {
      const p = (i - 1) >> 1;
      const pe = heap[p];
      if (pe.at < at || (pe.at === at && pe.bag.id <= bag.id)) break;
      heap[i] = pe;
      i = p;
    }
    heap[i] = item;
  }

  private drainWakes(now: number): void {
    const heap = this.wakeHeap;
    let releases: TrackedLogisticsBag[] | undefined;
    while (heap.length > 0 && heap[0].at <= now) {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length > 0) {
        let i = 0;
        const len = heap.length;
        while (true) {
          const l = i * 2 + 1;
          const r = l + 1;
          let sm = i;
          if (l < len && (heap[l].at < last.at || (heap[l].at === last.at && heap[l].bag.id < last.bag.id))) sm = l;
          const ref = sm === i ? last : heap[l];
          if (r < len && (heap[r].at < ref.at || (heap[r].at === ref.at && heap[r].bag.id < ref.bag.id))) sm = r;
          if (sm === i) break;
          heap[i] = heap[sm];
          i = sm;
        }
        heap[i] = last;
      }
      const b = top.bag;
      if (!b.inActive && b.nextWakeAt <= now && this.bagsMap.get(b.id) === b) {
        // A waiting case has priority over a fresh one completing
        // screening on the same tick, regardless of active-array order.
        if (b.stage === 'earlyStore') this.refreshMakeUp(b);
        if (b.stage === 'earlyStore' && now >= b.makeUpOpensAt && b.sortReadyAt < b.makeUpClosesAt
          && !b.makeUpRun && this.cartAccess?.(b.id) !== 'full') {
          (releases ??= []).push(b);
        }
        b.inActive = true;
        this.activeBags.push(b);
      }
    }
    // Keep the order in which the ramp fills successive carts. Bag
    // numbers are issued at check-in, before sorting times are known.
    if (releases) {
      releases.sort(releaseOrder);
      for (const b of releases) this.reserveMakeUp(b, b.makeUpOpensAt);
    }
  }

  private ensureBag(id: number, visitId: number, direction: TrackedLogisticsBag['direction'], hallId: BhsHallId): TrackedLogisticsBag {
    let bag = this.bagsMap.get(id);
    if (bag) {
      // A fresh desk, sorting or dispatch event supersedes storage. Free
      // the old hall's place before a new chute can change the hall.
      this.releaseEbsSlot(bag);
      this.releaseHold(bag);
      return bag;
    }
    const hall = this.network.hallById.get(hallId) ?? this.network.halls[0];
    bag = {
      id,
      visitId,
      direction,
      hallId,
      stage: direction === 'inbound' ? 'standUnload' : 'trunkBelt',
      zone: 'baggage',
      hiddenZone: 'baggage',
      x: hall.x,
      y: hall.y,
      h: hall.h + 0.85,
      px: hall.x,
      py: hall.y,
      ph: hall.h + 0.85,
      heading: hall.heading,
      pheading: hall.heading,
      pitch: 0,
      ppitch: 0,
      pierIndex: Math.abs(visitId) % 3,
      cartSlot: -1,
      tugId: -1,
      workerId: null,
      carousel: -1,
      checkinPlace: -1,
      checkinServer: 0,
      deskAt: -1,
      sortStartAt: -1,
      // Warm-up can cross midnight. Even -1 is a valid sort or cart time.
      sortReadyAt: -Infinity,
      makeUpEtd: -Infinity,
      makeUpOpensAt: -Infinity,
      makeUpClosesAt: Infinity,
      cartJoinedAt: -Infinity,
      onScreen: false,
      searched: false,
      keyed: false,
      edsLane: this.rng.int(3),
      ebsLane: -1,
      ebsSlot: -1,
      holdSlot: -1,
      makeUpRun: null,
      loadStartAt: Infinity,
      loadEndAt: Infinity,
      unloadStartAt: Infinity,
      unloadEndAt: Infinity,
      claimReadyAt: Infinity,
      claimFedAt: Infinity,
      dockArriveAt: Infinity,
      wide: false,
      nextWakeAt: -Infinity,
      inActive: true,
      onBelt: false,
      cosH: 1,
      sinH: 0,
      hallMetaRef: this.hallMeta.get(hallId) ?? this.hallMeta.get(this.network.halls[0].id)!,
      checkinConvRef: null,
    };
    this.bagsMap.set(id, bag);
    this.activeBags.push(bag);
    return bag;
  }

  private registerTug(trip: ApronTugTrip): void {
    this.tugsList.push(trip);
    this.tugsById.set(trip.id, trip);
    const hall = this.network.hallById.get(trip.hallId) ?? this.network.halls[0];
    const driver: BaggageWorker = {
      id: trip.driverId,
      role: 'tug_driver',
      roleLabel: WORKER_ROLE_LABELS.tug_driver,
      hallId: trip.hallId,
      facilityName: hall.name,
      postLabel: `Baggage Tug #${trip.id}`,
      zone: 'apron',
      homeX: trip.x,
      homeY: trip.y,
      homeH: trip.h,
      homeHeading: trip.heading,
      x: trip.x,
      y: trip.y,
      h: trip.h,
      px: trip.x,
      py: trip.y,
      ph: trip.h,
      heading: trip.heading,
      pheading: trip.heading,
      action: 'sit',
      actionPhase: 0,
      now: `Driving Baggage Tug #${trip.id}`,
      headingTo: trip.standId ? `Gate ${trip.standId}` : hall.name,
      activeVisitId: trip.visitId,
      activeBagIds: trip.caseIds,
      activeTugId: trip.id,
      dynamic: true,
    };
    this.workersMap.set(driver.id, driver);
    this.tugObbs.set(trip.id, {
      cab: { tugId: trip.id, x: trip.x, y: trip.y, c: 1, s: 0, hl: TUG_CAB_HL, hw: TUG_CAB_HW },
      cart: { tugId: trip.id, x: trip.cartX, y: trip.cartY, c: 1, s: 0, hl: TUG_CART_HL, hw: TUG_CART_HW },
      cabSlot: -1,
      cartSlot: -1,
      driver,
    });
  }

  // ---- Step simulation forward cleanly -------------------------------------------------------

  step(now: number): void {
    const dt = this.now > 0 && now > this.now ? Math.min(2.0, now - this.now) : CONFIG.dt;
    this.liveFrom = now > this.now && now - this.now <= CONFIG.dt + 1e-6 ? this.now : undefined;
    this.now = now;
    this.stepTick += 1;
    const checkRetire = (this.stepTick & 63) === 0;

    // 1. Advance all active apron baggage tug trains strictly forward with two-way lane offset and exact OBB separation.
    this.stepTugs(now, dt);

    // 2. Reset static worker frame indicators before matching active bags.
    for (const w of this.staticWorkers) {
      w.px = w.x;
      w.py = w.y;
      w.ph = w.h;
      w.pheading = w.heading;
      w.activeBagIds.length = 0;
      w.activeVisitId = null;
      w.action = 'idle';
      w.x = w.homeX;
      w.y = w.homeY;
      w.h = w.homeH;
      w.heading = w.homeHeading;
    }

    // 3. Wake dormant bags due at `now` and advance only active moving bags in a dense array.
    for (let i = this.clearing.length - 1; i >= 0; i--) {
      const slot = this.clearing[i];
      if (slot.at > now) continue;
      const f = this.ebsOccupied.get(slot.hall)?.get(slot.index)?.screening;
      if (f?.storage?.outbound && f.distance < f.storage.start + (slot.index % STORE_DEPTH + 1) * EARLY_STORE.pitch) continue;
      this.clearing.splice(i, 1);
      this.freeShelf(slot.hall, slot.index);
    }
    this.drainWakes(now);
    const active = this.activeBags;
    let write = 0;
    for (let i = 0; i < active.length; i += 1) {
      const bag = active[i];
      bag.px = bag.x;
      bag.py = bag.y;
      bag.ph = bag.h;
      bag.pheading = bag.heading;
      bag.ppitch = bag.pitch;

      const prevStage = bag.stage;
      const prevZone = bag.zone;
      const alive = this.positionBagAt(bag, now, false, checkRetire);
      if (!alive) {
        this.releaseEbsSlot(bag);
        this.releaseHold(bag);
        if (this.cartBagsSet.delete(bag)) this.cartDirty = true;
        bag.inActive = false;
        this.bagsMap.delete(bag.id);
      } else {
        const isCartStage = bag.stage === 'makeUpCart' || bag.stage === 'intakeUnload';
        if (isCartStage) {
          if (!this.cartBagsSet.has(bag)) {
            this.cartBagsSet.add(bag);
            this.cartDirty = true;
          } else if (bag.zone !== prevZone || (bag.stage === 'intakeUnload' && bag.nextWakeAt <= now)) {
            // Re-exposed cart bag on wakeup, or mid-lift bag moving off inbound cart.
            this.cartDirty = true;
          }
        } else if (prevStage === 'makeUpCart' || prevStage === 'intakeUnload') {
          if (this.cartBagsSet.delete(bag)) this.cartDirty = true;
        }
        if (bag.nextWakeAt > now) {
          bag.px = bag.x;
          bag.py = bag.y;
          bag.ph = bag.h;
          bag.pheading = bag.heading;
          bag.ppitch = bag.pitch;
          bag.inActive = false;
          this.pushWake(bag, bag.nextWakeAt);
        } else {
          active[write++] = bag;
        }
      }
    }
    active.length = write;

    // 3b. Enforce physical suitcase-to-suitcase spacing on active BHS conveyor belts so no two bags overlap!
    this.resolveBeltBagOverlaps();

    // 4. Animate static BHS & intake workers based on the real bags they are handling right now.
    this.updateStaticWorkers(now);
  }

  private clearTugGrid(): void {
    const head = this.tugHashHead;
    const touched = this.tugHashTouched;
    for (let i = 0; i < touched.length; i += 1) head[touched[i]] = -1;
    touched.length = 0;
    this.tugNodes.length = 0;
  }

  private insertObb(obb: TugObb): number {
    const cx = Math.floor(obb.x * TUG_INV_CELL);
    const cy = Math.floor(obb.y * TUG_INV_CELL);
    const bucket = (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663)) & TUG_HASH_MASK;
    const idx = this.tugNodes.length;
    if (idx >= this.tugNodeNext.length) {
      const next = new Int32Array(this.tugNodeNext.length * 2);
      next.set(this.tugNodeNext);
      this.tugNodeNext = next;
      const b = new Int32Array(this.tugNodeBucket.length * 2);
      b.set(this.tugNodeBucket);
      this.tugNodeBucket = b;
      const a = new Uint8Array(this.tugNodeActive.length * 2);
      a.set(this.tugNodeActive);
      this.tugNodeActive = a;
    }
    this.tugNodes.push(obb);
    this.tugNodeBucket[idx] = bucket;
    this.tugNodeActive[idx] = 1;
    const prev = this.tugHashHead[bucket];
    if (prev < 0) this.tugHashTouched.push(bucket);
    this.tugNodeNext[idx] = prev;
    this.tugHashHead[bucket] = idx;
    return idx;
  }

  /** First overlapping box in the current grid, or -1 if the way is clear. */
  private tugObstruction(obb: TugObb): number {
    // Even the largest boxes can overlap only within 2 × (1.88 + 1.02) m.
    // That is less than half a cell, so four buckets cover every candidate.
    const gx = obb.x * TUG_INV_CELL;
    const gy = obb.y * TUG_INV_CELL;
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    const fx = gx - cx;
    const fy = gy - cy;
    const dx0 = fx < 0.5 ? -1 : 0;
    const dx1 = fx < 0.5 ? 0 : 1;
    const dy0 = fy < 0.5 ? -1 : 0;
    const dy1 = fy < 0.5 ? 0 : 1;
    const head = this.tugHashHead;
    const next = this.tugNodeNext;
    const active = this.tugNodeActive;
    const nodes = this.tugNodes;
    const myId = obb.tugId;
    for (let dx = dx0; dx <= dx1; dx += 1) {
      const hx = Math.imul(cx + dx, 73856093);
      for (let dy = dy0; dy <= dy1; dy += 1) {
        let idx = head[(hx ^ Math.imul(cy + dy, 19349663)) & TUG_HASH_MASK];
        while (idx >= 0) {
          if (active[idx]) {
            const other = nodes[idx];
            if (other.tugId !== myId && obbOverlap(obb, other)) return idx;
          }
          idx = next[idx];
        }
      }
    }
    return -1;
  }

  private canPlaceTug(
    tug: ApronTugTrip, path: Path3D, dist: number, offset: number,
    skipped: SkippedSamples,
  ): boolean {
    const hitch = tug.wide ? HITCH_DOLLY : HITCH_CART;
    const queued = tug.blockedTicks >= 2;
    const held = queued ? heldMoves.get(tug) : undefined;
    // The same distance and offset on a fixed path give the same box. Its
    // previous obstacle may have moved or left the grid. A different vehicle
    // can now occupy that slot. Always retest the live box before waiting.
    if (held && held.path === path && held.dist === dist && held.offset === offset && held.hitch === hitch) {
      const other = this.tugNodes[held.slot];
      if (other && this.tugNodeActive[held.slot] && other.tugId !== tug.id && obbOverlap(held.box, other)) {
        skipped.cab = held;
        if (dist >= hitch) skipped.cart = held;
        return false;
      }
    }
    skipped.cab = undefined;
    if (dist >= hitch) skipped.cart = undefined;
    this.evaluateTugAt(tug, path, dist, offset);
    if (tug.visible) {
      // Reject a backwards step on the inside of a tight corner.
      const mdx = this.candPose.x - tug.x;
      const mdy = this.candPose.y - tug.y;
      const mlenSq = mdx * mdx + mdy * mdy;
      if (mlenSq > 0.0025) {
        const dot = mdx * this.candPose.cabC + mdy * this.candPose.cabS;
        if (dot < 0 || dot * dot < 0.01 * mlenSq) return false;
      }
    }
    let box = this.candCabObb;
    let slot = this.tugObstruction(box);
    if (slot < 0) {
      box = this.candCartObb;
      slot = this.tugObstruction(box);
      if (slot < 0) return true;
    }
    if (queued) heldMoves.set(tug, { tug, path, dist, offset, hitch, slot, box: { ...box } });
    return false;
  }

  /**
   * Evaluate a tug train's forward pose at `dist` along `path` with right-hand two-way lane offset
   * and exact trailer hitch placement strictly behind the cab (`dot(cart - cab, forward) < -2.4 m`).
   */
  private evaluateTugAt(tug: ApronTugTrip, path: Path3D, dist: number, laneOffset: number): void {
    const cab = this.poseA;
    const cart = this.poseB;
    const clamped = dist <= 0 ? 0 : dist >= path.length ? path.length : dist;
    const hitch = tug.wide ? HITCH_DOLLY : HITCH_CART;
    samplePath3DInto(path, clamped, cab);
    const ch = cab.heading;
    const fc = cab.cosH ?? Math.cos(ch);
    const fs = cab.sinH ?? Math.sin(ch);
    // Driver's right normal = (+sin, -cos)
    const cx = cab.x + fs * laneOffset;
    const cy = cab.y - fc * laneOffset;
    const cp = this.candPose;
    cp.x = cx;
    cp.y = cy;
    cp.h = cab.h;
    cp.heading = ch;
    cp.cabC = fc;
    cp.cabS = fs;

    let placedCart = false;
    if (clamped >= hitch) {
      samplePath3DInto(path, clamped - hitch, cart);
      const trc = cart.cosH ?? Math.cos(cart.heading);
      const trs = cart.sinH ?? Math.sin(cart.heading);
      const tx = cart.x + trs * laneOffset;
      const ty = cart.y - trc * laneOffset;
      const ddx = tx - cx, ddy = ty - cy;
      const fwd = ddx * fc + ddy * fs;
      const sepSq = ddx * ddx + ddy * ddy;
      const minSep = hitch - 0.35;
      const maxSep = hitch + 0.65;
      if (fwd <= -2.4 && sepSq >= minSep * minSep && sepSq <= maxSep * maxSep) {
        const invSep = 1 / Math.sqrt(sepSq);
        cp.cartX = tx;
        cp.cartY = ty;
        cp.cartH = cart.h;
        cp.cartC = (cx - tx) * invSep;
        cp.cartS = (cy - ty) * invSep;
        cp.cartHeading = NaN; // Computed via atan2 only on commit!
        placedCart = true;
      }
    }
    if (!placedCart) {
      cp.cartX = cx - fc * hitch;
      cp.cartY = cy - fs * hitch;
      cp.cartH = cab.h;
      cp.cartC = fc;
      cp.cartS = fs;
      cp.cartHeading = ch;
    }

    this.candCabObb.tugId = tug.id;
    this.candCabObb.x = cp.x;
    this.candCabObb.y = cp.y;
    this.candCabObb.c = fc;
    this.candCabObb.s = fs;

    this.candCartObb.tugId = tug.id;
    this.candCartObb.x = cp.cartX;
    this.candCartObb.y = cp.cartY;
    this.candCartObb.c = cp.cartC;
    this.candCartObb.s = cp.cartS;
  }

  private commitTugPose(
    tug: ApronTugTrip,
    entry: { cab: TugObb; cart: TugObb; cabSlot: number; cartSlot: number; driver: BaggageWorker },
    dist: number,
    snapPrev: boolean,
  ): void {
    const cp = this.candPose;
    const cartHeading = Number.isNaN(cp.cartHeading) ? Math.atan2(cp.cartS, cp.cartC) : cp.cartHeading;
    tug.dist = dist;
    tug.x = cp.x;
    tug.y = cp.y;
    tug.h = cp.h;
    tug.heading = cp.heading;
    tug.cartX = cp.cartX;
    tug.cartY = cp.cartY;
    tug.cartH = cp.cartH;
    tug.cartHeading = cartHeading;
    if (snapPrev) {
      tug.px = cp.x;
      tug.py = cp.y;
      tug.ph = cp.h;
      tug.pheading = cp.heading;
      tug.pcartX = cp.cartX;
      tug.pcartY = cp.cartY;
      tug.pcartH = cp.cartH;
      tug.pcartHeading = cartHeading;
    }
    if (entry.cabSlot >= 0) this.tugNodeActive[entry.cabSlot] = 0;
    if (entry.cartSlot >= 0) this.tugNodeActive[entry.cartSlot] = 0;
    const cabC = cp.cabC, cabS = cp.cabS;
    const cartC = cp.cartC, cartS = cp.cartS;
    entry.cab.x = tug.x;
    entry.cab.y = tug.y;
    entry.cab.c = cabC;
    entry.cab.s = cabS;
    entry.cart.x = tug.cartX;
    entry.cart.y = tug.cartY;
    entry.cart.c = cartC;
    entry.cart.s = cartS;
    entry.cabSlot = this.insertObb(entry.cab);
    entry.cartSlot = this.insertObb(entry.cart);
    // Sync seated driver & riding bags directly using precomputed trig (only when tug moved!).
    const driver = entry.driver;
    driver.px = snapPrev ? tug.x - cabC * 0.38 : driver.x;
    driver.py = snapPrev ? tug.y - cabS * 0.38 : driver.y;
    driver.ph = snapPrev ? tug.h + 0.36 : driver.h;
    driver.pheading = snapPrev ? tug.heading : driver.heading;
    driver.x = tug.x - cabC * 0.38;
    driver.y = tug.y - cabS * 0.38;
    driver.h = tug.h + 0.36;
    driver.heading = tug.heading;
    driver.action = 'sit';
    driver.activeBagIds = tug.phase === 'returning' ? [] : tug.caseIds;
    if (tug.phase !== 'returning' && tug.phase !== 'approach') {
      const ids = tug.caseIds;
      for (let k = 0; k < ids.length; k += 1) {
        const bag = this.bagsMap.get(ids[k]);
        if (!bag || bag.zone !== 'apron') continue;
        const s = (bag.cartSlot >= 0 ? bag.cartSlot : k) % 18;
        const tile = s % 9;
        const along = ((tile % 3) - 1) * 0.56;
        const across = (Math.floor(tile / 3) - 1) * 0.36;
        const up = 0.58 + Math.floor(s / 9) * 0.24;
        const bx = tug.cartX + cartC * along - cartS * across;
        const by = tug.cartY + cartS * along + cartC * across;
        const bh = tug.cartH + up;
        if (snapPrev) {
          bag.px = bx; bag.py = by; bag.ph = bh; bag.pheading = cartHeading; bag.ppitch = 0;
        } else {
          bag.px = bag.x; bag.py = bag.y; bag.ph = bag.h; bag.pheading = bag.heading; bag.ppitch = bag.pitch;
        }
        bag.x = bx; bag.y = by; bag.h = bh; bag.heading = cartHeading; bag.pitch = 0;
      }
    }
  }

  /** Advance all apron tugs in two deterministic passes with exact SAT OBB collision avoidance. */
  private stepTugs(now: number, dt: number): void {
    this.clearTugGrid();
    const maxSpeed = CONFIG.baggageLogistics.tugSpeed;

    // Determine target lifecycle phase & leg for every tug first; retire completed tugs cleanly.
    const legChanged = this.legChangedScratch;
    legChanged.clear();
    for (let i = this.tugsList.length - 1; i >= 0; i -= 1) {
      const tug = this.tugsList[i];
      tug.px = tug.x;
      tug.py = tug.y;
      tug.ph = tug.h;
      tug.pheading = tug.heading;
      tug.pcartX = tug.cartX;
      tug.pcartY = tug.cartY;
      tug.pcartH = tug.cartH;
      tug.pcartHeading = tug.cartHeading;

      const prevLeg = tug.activeLeg;
      let done = false;
      if (tug.kind === 'inbound') {
        const driveEnd = Math.max(0, tug.drivePath.length - 4);
        const approachLead = Math.min(85, Math.ceil(tug.approachPath.length / maxSpeed) + 18);
        if (now < tug.workStartAt - approachLead) {
          // Wait inside BHS dispatch yard until it is actually time to drive out and meet the arriving flight!
          tug.phase = 'atStandWork';
          tug.activeLeg = 'approach';
          tug.visible = false;
        } else if (now < tug.workStartAt) {
          tug.phase = 'approach';
          tug.activeLeg = 'approach';
        } else if (now < tug.workEndAt) {
          tug.phase = 'atStandWork';
          tug.visible = false;
        } else if (tug.activeLeg !== 'return' && (now < tug.returnStartAt || (tug.visible && tug.dist < driveEnd - 12 && now < tug.arriveAt + 45))) {
          if (tug.activeLeg !== 'drive') {
            tug.activeLeg = 'drive';
            tug.dist = 0;
            tug.visible = false;
          }
          tug.phase = tug.visible && tug.dist >= driveEnd - 0.5 ? 'unloadingAtDock' : 'driving';
        } else if (now < tug.returnEndAt + 15) {
          if (tug.activeLeg !== 'return') {
            // If tug never reached the dock before trip expiration, retire cleanly instead of teleporting across the apron.
            if (tug.activeLeg === 'drive' && (!tug.visible || tug.dist < driveEnd - 45)) {
              done = true;
            } else {
              tug.activeLeg = 'return';
              tug.dist = 0;
              tug.visible = false;
            }
          }
          if (!done) {
            tug.phase = 'returning';
            if (tug.visible && tug.dist >= tug.returnPath.length - 0.5) done = true;
            else if (tug.blockedTicks >= 30 || now >= tug.returnEndAt + 12) done = true;
          }
        } else {
          done = true;
        }
      } else if (tug.kind === 'sortedTransfer') {
        const driveEnd = Math.max(0, tug.drivePath.length - 2);
        if (tug.activeLeg !== 'return' && (now < tug.returnStartAt || (tug.visible && tug.dist < driveEnd - 12 && now < tug.arriveAt + 35))) {
          tug.activeLeg = 'drive';
          tug.phase = tug.visible && tug.dist >= driveEnd - 0.5 ? 'unloadingAtDock' : 'driving';
        } else if (now < tug.returnEndAt + 15) {
          if (tug.activeLeg !== 'return') {
            if (tug.activeLeg === 'drive' && (!tug.visible || tug.dist < driveEnd - 45)) {
              done = true;
            } else {
              tug.activeLeg = 'return';
              tug.dist = 0;
              tug.visible = false;
            }
          }
          if (!done) {
            tug.phase = 'returning';
            if (tug.visible && tug.dist >= tug.returnPath.length - 0.5) done = true;
            else if (tug.blockedTicks >= 30 || now >= tug.returnEndAt + 12) done = true;
          }
        } else {
          done = true;
        }
      } else {
        // Outbound or hot tail-to-tail transfer tug.
        if (now < tug.workStartAt) {
          tug.activeLeg = 'drive';
          // Stop 11 m short of the active stand cargo dock so waiting tugs stay clear of GseLayer's belt loader rig!
          const legEnd = Math.max(0, tug.drivePath.length - 11);
          tug.phase = tug.visible && tug.dist >= legEnd - 0.5 ? 'waitingAtStand' : 'driving';
          const v = this.visitLookup(tug.visitId);
          if (!v || v.outboundCancelled || Number.isFinite(v.offBlockAt)) {
            tug.workStartAt = now;
            tug.workEndAt = now;
            tug.returnStartAt = now;
            tug.returnEndAt = now + CONFIG.baggageLogistics.emptyReturnSeconds;
          }
        } else if (now < tug.workEndAt) {
          tug.phase = 'atStandWork';
          tug.visible = false;
        } else if (now < tug.returnEndAt + 15) {
          if (tug.activeLeg !== 'return') {
            tug.activeLeg = 'return';
            tug.dist = 0;
            tug.visible = false;
          }
          tug.phase = 'returning';
          if (tug.visible && tug.dist >= tug.returnPath.length - 0.5) done = true;
          else if (tug.blockedTicks >= 30 || now >= tug.returnEndAt + 12) done = true;
        } else {
          done = true;
        }
      }

      if (prevLeg !== tug.activeLeg) {
        tug.dist = 0;
        tug.visible = false;
        tug.blockedTicks = 0;
        legChanged.add(tug.id);
      }

      if (done) {
        tug.phase = 'done';
        tug.visible = false;
        this.tugsList.splice(i, 1);
        this.tugsById.delete(tug.id);
        this.tugObbs.delete(tug.id);
        this.workersMap.delete(tug.driverId);
        if (tug.kind === 'inbound') {
          const k = `${tug.visitId}:${tug.carousel}`;
          if (this.inboundTugIndex.get(k) === tug) this.inboundTugIndex.delete(k);
        }
      }
    }

    // Put every static cart and visible train in the grid before any tug moves.
    const activeTugs = this.activeTugsScratch;
    const activeEntries = this.activeEntriesScratch;
    // The trip list is already in dispatch order. A surviving trip at the same
    // index still owns its two boxes and driver. Refresh only the changed slots.
    const trips = this.tugsList;
    activeEntries.length = activeTugs.length = trips.length;
    for (let i = 0; i < this.staticCartObbs.length; i += 1) {
      this.insertObb(this.staticCartObbs[i]);
    }
    for (let i = 0; i < activeTugs.length; i += 1) {
      const tug = trips[i];
      if (activeTugs[i] !== tug) {
        activeTugs[i] = tug;
        activeEntries[i] = this.tugObbs.get(tug.id)!;
      }
      const entry = activeEntries[i];
      if (!tug.visible || tug.phase === 'atStandWork') {
        entry.cabSlot = -1;
        entry.cartSlot = -1;
        continue;
      }
      // Stationary tugs already have up-to-date `entry.cab`/`entry.cart` from their last `commitTugPose`!
      entry.cabSlot = this.insertObb(entry.cab);
      entry.cartSlot = this.insertObb(entry.cart);
    }

    const skipped: SkippedSamples = {};
    // Pass 2: Advance moving tugs strictly forward if their candidate (cab, cart) OBBs clear every other tug in the spatial grid.
    for (let i = 0; i < activeTugs.length; i += 1) {
      const tug = activeTugs[i];
      if (tug.phase === 'atStandWork' || tug.phase === 'waitingAtStand' || tug.phase === 'unloadingAtDock') continue;
      const entry = activeEntries[i];

      const path = tug.activeLeg === 'approach' ? tug.approachPath : tug.activeLeg === 'return' ? tug.returnPath : tug.drivePath;
      const stopMargin =
        tug.activeLeg === 'drive' && (tug.kind === 'outbound' || tug.kind === 'tailToTail')
          ? 11
          : tug.activeLeg === 'approach'
            ? 11
            : tug.activeLeg === 'drive' && tug.kind === 'inbound'
              ? 4
              : 0;
      const legEnd = Math.max(0, path.length - stopMargin);

      // Compute desired forward pace along the active leg so the tug arrives smoothly on schedule.
      const targetTime =
        tug.activeLeg === 'approach' ? tug.workStartAt : tug.activeLeg === 'return' ? tug.returnEndAt : tug.arriveAt;
      const remDist = Math.max(0, legEnd - tug.dist);
      const remTime = Math.max(1, targetTime - now);
      const desiredSpeed = Math.min(maxSpeed * 1.35, Math.max(2.5, remDist / remTime));
      const maxStep = desiredSpeed * dt;

      if (!tug.visible) {
        // Pause one clean turnaround tick inside the dock/stand bay on leg switches so tugs never jump across visible frames!
        if (legChanged.has(tug.id)) continue;
        // Only emerge onto the apron road when the spawn point has ZERO OBB overlap with all visible tugs and static carts!
        const spawnDist = Math.min(legEnd, tug.activeLeg === 'drive' && tug.kind === 'outbound' ? 4.0 : 0);
        if (this.canPlaceTug(tug, path, spawnDist, APRON_LANE_OFFSET, skipped)) {
          tug.visible = true;
          tug.blockedTicks = 0;
          this.commitTugPose(tug, entry, spawnDist, true);
        } else {
          tug.blockedTicks += 1;
        }
        continue;
      }

      // Already visible on the apron: try full step (and shorter steps only on initial contact, avoiding 3× wasted retries while queued).
      let moved = false;
      const laneOff = tug.blockedTicks > 18 ? APRON_LANE_OFFSET + 1.0 : APRON_LANE_OFFSET;
      const tries = tug.blockedTicks >= 2 ? 1 : 3;
      for (let ti = 0; ti < tries; ti += 1) {
        const frac = ti === 0 ? 1.0 : ti === 1 ? 0.5 : 0.2;
        const candDist = Math.min(legEnd, tug.dist + maxStep * frac);
        if (candDist <= tug.dist + 0.01 && legEnd > tug.dist + 0.01) continue;
        if (this.canPlaceTug(tug, path, candDist, laneOff, skipped)) {
          this.commitTugPose(tug, entry, candDist, false);
          tug.blockedTicks = 0;
          moved = true;
          break;
        }
      }
      if (!moved) {
        tug.blockedTicks += 1;
        const d = entry.driver;
        d.px = d.x; d.py = d.y; d.ph = d.h; d.pheading = d.heading;
        if (tug.activeLeg === 'drive' && legEnd - tug.dist < 42 && tug.blockedTicks >= 4) {
          tug.phase = tug.kind === 'inbound' || tug.kind === 'sortedTransfer' ? 'unloadingAtDock' : 'waitingAtStand';
        }
      }
    }
    // Opening images include scratch poses. Reproduce the last samples if
    // skipped. Before the hitch fits on the path, only the cab is sampled,
    // so the final cart sample may belong to an earlier train.
    const { cab, cart } = skipped;
    if (cart && cart !== cab) samplePath3DInto(cart.path, cart.dist - cart.hitch, this.poseB);
    if (cab) this.evaluateTugAt(cab.tug, cab.path, cab.dist, cab.offset);
  }

  private clearBagGrid(): void {
    const head = this.bagHashHead;
    const touched = this.bagHashTouched;
    for (let i = 0; i < touched.length; i += 1) head[touched[i]] = -1;
    touched.length = 0;
    this.bagNodeCount = 0;
  }

  private bagClearInGrid(x: number, y: number, h: number, sepSq: number, dhMax: number): boolean {
    // Cell size is 2.0 m and sep <= 0.78 m (< 0.40 * cell): only inspect adjacent cell if within 0.40 of edge (avg 2.2 buckets vs 9, 100% exact!).
    const gx = x * 0.5;
    const gy = y * 0.5;
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    const fx = gx - cx;
    const fy = gy - cy;
    const dx0 = fx < 0.40 ? -1 : 0;
    const dx1 = fx > 0.60 ? 1 : 0;
    const dy0 = fy < 0.40 ? -1 : 0;
    const dy1 = fy > 0.60 ? 1 : 0;
    const head = this.bagHashHead;
    const next = this.bagNodeNext;
    const nx = this.bagNodeX;
    const ny = this.bagNodeY;
    const nh = this.bagNodeH;
    for (let dx = dx0; dx <= dx1; dx += 1) {
      const hx = Math.imul(cx + dx, 73856093);
      for (let dy = dy0; dy <= dy1; dy += 1) {
        let idx = head[(hx ^ Math.imul(cy + dy, 19349663)) & BAG_HASH_MASK];
        while (idx >= 0) {
          const dh = h - nh[idx];
          if (dh <= dhMax && dh >= -dhMax) {
            const ddx = x - nx[idx], ddy = y - ny[idx];
            if (ddx * ddx + ddy * ddy < sepSq) return false;
          }
          idx = next[idx];
        }
      }
    }
    return true;
  }

  private insertBagInGrid(x: number, y: number, h: number): void {
    const cx = Math.floor(x * 0.5);
    const cy = Math.floor(y * 0.5);
    const bucket = (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663)) & BAG_HASH_MASK;
    const idx = this.bagNodeCount++;
    if (idx >= this.bagNodeNext.length) {
      const n2 = this.bagNodeNext.length * 2;
      const next = new Int32Array(n2); next.set(this.bagNodeNext); this.bagNodeNext = next;
      const bx = new Float64Array(n2); bx.set(this.bagNodeX); this.bagNodeX = bx;
      const by = new Float64Array(n2); by.set(this.bagNodeY); this.bagNodeY = by;
      const bh = new Float64Array(n2); bh.set(this.bagNodeH); this.bagNodeH = bh;
    }
    this.bagNodeX[idx] = x;
    this.bagNodeY[idx] = y;
    this.bagNodeH[idx] = h;
    const prev = this.bagHashHead[bucket];
    if (prev < 0) this.bagHashTouched.push(bucket);
    this.bagNodeNext[idx] = prev;
    this.bagHashHead[bucket] = idx;
  }

  /** Keep screening cases on their tracks. Resolve the booked crossings
   * and the unrelated intake and collector belts against the same grid. */
  private resolveBeltBagOverlaps(): void {
    this.clearBagGrid();
    const separationSq = CONFIG.baggageLogistics.beltSpacing ** 2;
    for (const meta of this.hallMeta.values()) {
      meta.loopFull = false;
      if (meta.rack) resetTables(meta.rack, this.liveFrom ?? this.now - CONFIG.dt, this.now);
    }

    const active = this.activeBags;
    // A booked crossing has priority over the next motion, but cannot
    // retroactively occupy a slot in use at the start of the tick.
    const queue = this.screeningQueue ??= [];
    for (const b of active) if (b.onBelt && b.screening) {
      queue.push(b);
      if (b.screening.active) this.insertBagInGrid(b.px, b.py, b.ph);
      if (b.screening.storage) markTables(b.screening.storage, b.id, b.screening.distance);
    }
    for (const b of queue) {
      const f = b.screening!;
      if (f.storage) requestTable(f.storage, b.id, f.distance);
    }
    for (const meta of this.hallMeta.values()) if (meta.rack) moveTables(meta.rack);
    const deferred = this.deferredMerge ??= new Set();
    for (const b of active) {
      if (!b.onBelt || b.screening || b.stage !== 'makeUpBelt' || !b.makeUpRun || this.now < b.makeUpRun.leaveAt) continue;
      if (this.bagClearInGrid(b.x, b.y, b.h, separationSq, .35)) this.insertBagInGrid(b.x, b.y, b.h);
      else deferred.add(b);
    }
    this.clearBagGrid();
    for (const b of active) {
      if (!b.onBelt || b.screening || b.stage !== 'makeUpBelt' || !b.makeUpRun || this.now < b.makeUpRun.leaveAt || deferred.has(b)) continue;
      this.insertBagInGrid(b.x, b.y, b.h);
    }
    if (queue.length) {
      advanceScreening(queue, (x, y, h) => this.bagClearInGrid(x, y, h, separationSq, .35));
      for (const b of queue) {
        if (b.screening!.active) {
          this.insertBagInGrid(b.x, b.y, b.h);
          const meta = b.hallMetaRef!;
          const worker = b.stage === 'manualEncode' ? meta.encWorker : b.stage === 'tsaScreen' ? meta.scrWorker
            : b.stage === 'tsaSearch' ? meta.etdWorker : null;
          if (worker) {
            b.workerId = worker.id;
            this.noteWorkerObj(worker, b.id, b.visitId);
          }
        } else {
          hideBag(b, 'baggage');
          b.onBelt = false;
        }
      }
      queue.length = 0;
    }
    for (const b of deferred) this.spaceBeltBag(b, separationSq);
    deferred.clear();
    for (const b of active) {
      if (!b.onBelt || b.screening || b.stage === 'makeUpBelt' && b.makeUpRun && this.now >= b.makeUpRun.leaveAt) continue;
      this.spaceBeltBag(b, separationSq);
    }

    this.spaceCartBags();
  }

  private spaceBeltBag(a: TrackedLogisticsBag, sep: number): void {
    if (this.bagClearInGrid(a.x, a.y, a.h, sep, 0.35)) {
      this.insertBagInGrid(a.x, a.y, a.h);
      return;
    }
    const run = a.makeUpRun;
    if (a.stage === 'makeUpBelt' && run && this.now < run.leaveAt) {
      // The sorter is a closed conveyor. Back up along its actual
      // bends to the nearest empty position, never through a rail.
      const meta = a.hallMetaRef!;
      if (!meta.loopFull) {
        const hall = meta.hall;
        const loop = hall.sorterLoop, pose = this.poseA;
        const remaining = (run.leaveAt - this.now) * CONFIG.baggageLogistics.conveyorSpeed;
        for (let back = 0.85; back < loop.length; back += 0.85) {
          samplePath3DInto(loop, loop.length - (remaining + back) % loop.length, pose);
          if (!this.bagClearInGrid(pose.x, pose.y, a.h, sep, 0.35)) continue;
          this.snapBag(a, pose.x, pose.y, a.h, pose.heading, 0, false);
          a.cosH = pose.cosH!;
          a.sinH = pose.sinH!;
          this.insertBagInGrid(a.x, a.y, a.h);
          return;
        }
        // Exhausted the entire closed loop with no clear slot; skip redundant full-loop scans for remaining overflow bags this tick.
        meta.loopFull = true;
      }
    } else if (a.stage === 'makeUpBelt' && run) {
      // A booked release delayed by a case already crossing the junction
      // stays on the connected approach. Following the current tangent
      // backwards here would send it through the rails at a corner.
      const hall = a.hallMetaRef!.hall;
      const pier = a.pierIndex % hall.piers.length;
      const pose = this.poseA;
      const { conveyorSpeed, makeUpSpeed, beltSpacing } = CONFIG.baggageLogistics;
      const speed = this.now < run.loopAt ? conveyorSpeed : makeUpSpeed;
      const first = run.approach.pts[0], entry = hall.sorterLoop.pts[0];
      const fromShelf = first.x !== entry.x || first.y !== entry.y;
      if (Math.hypot(a.x-a.px, a.y-a.py, a.h-a.ph) <= conveyorSpeed * CONFIG.dt + 1e-6
        && this.bagClearInGrid(a.px, a.py, a.ph, sep, 0.35)) {
        this.snapBag(a, a.px, a.py, a.ph, a.pheading, a.ppitch, false);
        a.cosH = Math.cos(a.heading);
        a.sinH = Math.sin(a.heading);
        this.insertBagInGrid(a.x, a.y, a.h);
        return;
      }
      for (let k = 1; k <= 3; k++) {
        const time = this.now - k * beltSpacing / speed;
        if (time < run.leaveAt && fromShelf) break;
        makeUpPose(hall, pier, run, time, pose);
        if (!this.bagClearInGrid(pose.x, pose.y, pose.h, sep, 0.35)) continue;
        this.snapBag(a, pose.x, pose.y, pose.h, pose.heading, pose.pitch, false);
        a.cosH = pose.cosH!;
        a.sinH = pose.sinH!;
        this.insertBagInGrid(a.x, a.y, a.h);
        return;
      }
    } else {
      for (let k = 1; k <= 3; k++) {
        const back = k * 0.85;
        const x = a.x - a.cosH * back, y = a.y - a.sinH * back;
        if (!this.bagClearInGrid(x, y, a.h, sep, 0.35)) continue;
        a.x = x;
        a.y = y;
        this.insertBagInGrid(x, y, a.h);
        return;
      }
    }
    // All nearby positions are occupied. Wait inside the accumulator.
    hideBag(a);
    a.onBelt = false;
  }

  private spaceCartBags(): void {
    // Only recheck staged carts when membership or positions changed.
    if (!this.cartDirty) return;
    this.cartDirty = false;
    this.clearBagGrid();
    const CART_SEP_SQ = 0.32 * 0.32;
    const cartBags = this.cartScratch;
    cartBags.length = 0;
    for (const b of this.cartBagsSet) {
      if (b.stage !== 'makeUpCart' && b.stage !== 'intakeUnload') {
        this.cartBagsSet.delete(b);
        continue;
      }
      if (b.zone !== 'hidden') cartBags.push(b);
    }
    for (let i = 0; i < cartBags.length; i += 1) {
      const b = cartBags[i];
      if (this.bagClearInGrid(b.x, b.y, b.h, CART_SEP_SQ, 0.22)) this.insertBagInGrid(b.x, b.y, b.h);
      else hideBag(b);
    }
  }

  private tugHeadingTo(tug: ApronTugTrip): string {
    const hall = this.network.hallById.get(tug.hallId) ?? this.network.halls[0];
    const visit = this.visitLookup(tug.visitId);
    const flight = visit ? (tug.kind === 'inbound' ? visit.rotation.arrFlight : visit.rotation.depFlight) : '';
    const stand = tug.standId ? `Gate ${tug.standId}` : 'aircraft stand';
    const intake = tug.carousel >= 0 ? this.network.claimIntakes[tug.carousel] : undefined;
    if (tug.phase === 'approach' || tug.phase === 'waitingAtStand' || tug.phase === 'atStandWork') return stand;
    if (tug.phase === 'driving') {
      if (tug.kind === 'inbound') return `${intake?.hallName ?? 'Baggage Claim'} Inbound Dock`;
      if (tug.kind === 'sortedTransfer') return `${hall.name} transfer dock`;
      return flight ? `${stand} (${flight})` : stand;
    }
    if (tug.phase === 'unloadingAtDock') return `${intake?.hallName ?? hall.name} Inbound Dock`;
    return `${hall.name} staging bay`;
  }

  private describeTugDriver(driver: BaggageWorker, tug: ApronTugTrip): void {
    const hall = this.network.hallById.get(tug.hallId) ?? this.network.halls[0];
    const visit = this.visitLookup(tug.visitId);
    const flight = visit ? (tug.kind === 'inbound' ? visit.rotation.arrFlight : visit.rotation.depFlight) : '';
    const stand = tug.standId ? `Gate ${tug.standId}` : 'aircraft stand';
    const intake = tug.carousel >= 0 ? this.network.claimIntakes[tug.carousel] : undefined;
    driver.headingTo = this.tugHeadingTo(tug);
    if (tug.phase === 'approach') {
      driver.now = `Driving empty cart train to ${stand} for arriving ${flight}`;
    } else if (tug.phase === 'driving') {
      if (tug.kind === 'inbound') {
        driver.now = `Hauling ${tug.caseIds.length} arriving bags from ${stand} to ${intake?.hallName ?? 'Baggage Claim'} dock`;
      } else if (tug.kind === 'tailToTail') {
        driver.now = `Driving hot transfer (${tug.caseIds.length} bags) across apron to ${stand}`;
      } else if (tug.kind === 'sortedTransfer') {
        driver.now = `Hauling ${tug.caseIds.length} transfer bags from ${stand} to ${hall.name}`;
      } else {
        driver.now = `Hauling ${tug.caseIds.length} outbound bags (${tug.wide ? 'ULD dolly' : 'baggage cart'}) to ${stand}`;
      }
    } else if (tug.phase === 'waitingAtStand') {
      driver.now = `Staged at ${stand} awaiting cargo hold loading for ${flight}`;
    } else if (tug.phase === 'atStandWork') {
      driver.now = tug.kind === 'inbound'
        ? `At ${stand} receiving unloaded bags from ${flight}`
        : `At ${stand} while ramp crew loads ${flight}`;
    } else if (tug.phase === 'unloadingAtDock') {
      driver.now = `Parked at ${intake?.hallName ?? hall.name} dock while handlers unload cart`;
    } else {
      driver.now = `Driving empty baggage cart train back to ${hall.name}`;
    }
  }

  private snapBag(bag: TrackedLogisticsBag, x: number, y: number, h: number, heading: number, pitch: number, init: boolean): void {
    bag.x = x;
    bag.y = y;
    bag.h = h;
    bag.heading = heading;
    bag.pitch = pitch;
    if (init) {
      bag.px = x;
      bag.py = y;
      bag.ph = h;
      bag.pheading = heading;
      bag.ppitch = pitch;
    }
  }

  private positionBagAt(bag: TrackedLogisticsBag, now: number, init: boolean, checkRetire = true): boolean {
    const pose = this.poseA;
    const cartPt = this.cartPt;
    bag.nextWakeAt = -Infinity;
    bag.onBelt = false;
    if (bag.screening && (now < bag.sortStartAt || bag.direction === 'inbound' || bag.tugId >= 0)) bag.screening = undefined;

    // ---- Inbound arrival lifecycle (aircraft unload -> apron tug -> intake handler -> intake belt -> claim carousel) ----
    if (bag.direction === 'inbound') {
      if (now >= bag.claimFedAt) {
        bag.stage = 'claimHandedOff';
        hideBag(bag, 'arrivals');
        bag.nextWakeAt = bag.claimFedAt + 2;
        return now < bag.claimFedAt + 2;
      }
      const intake = this.network.claimIntakes[bag.carousel];
      const intakeWorker = this.intakeWorkers[bag.carousel] ?? null;
      const intakeWorkerId = intakeWorker?.id ?? null;
      if (now < bag.unloadEndAt) {
        bag.stage = 'standUnload';
        hideBag(bag, 'apron'); // Drawn directly by GseLayer on the aircraft's belt loader / k-loader!
        bag.workerId = null;
        const tug = this.tugsById.get(bag.tugId);
        if (tug) this.snapBag(bag, tug.cartX, tug.cartY, tug.cartH + 0.6, tug.cartHeading, 0, init);
        bag.nextWakeAt = bag.unloadEndAt;
        return true;
      }
      if (now < bag.dockArriveAt) {
        bag.stage = 'inboundTug';
        bag.zone = 'apron';
        const tug = this.tugsById.get(bag.tugId);
        if (tug) {
          bag.workerId = tug.driverId;
          worldOnCartInto(tug.cartX, tug.cartY, tug.cartH, tug.cartHeading, Math.max(0, bag.cartSlot), cartPt);
          this.snapBag(bag, cartPt.x, cartPt.y, cartPt.h, tug.cartHeading, 0, init);
        }
        // `commitTugPose` updates this bag's pose whenever its tug moves — sleep until dock arrival!
        bag.nextWakeAt = bag.dockArriveAt;
        return true;
      }
      // At inbound claim-intake dock: handler lifts bag off cart onto feeder belt, then bag rides feeder straight into `claimFeed` hood!
      const beltDur = CONFIG.baggageLogistics.intakeBeltSeconds;
      const liftDur = CONFIG.baggageLogistics.handlerLiftSeconds;
      const targetFeed = Number.isFinite(bag.claimFedAt) ? bag.claimFedAt : Math.max(bag.claimReadyAt, bag.dockArriveAt + beltDur + liftDur);
      const beltStart = Math.max(bag.dockArriveAt + liftDur, targetFeed - beltDur);
      const liftStart = beltStart - liftDur;
      if (intake) {
        if (now < liftStart) {
          bag.stage = 'intakeUnload';
          bag.zone = 'baggage';
          bag.workerId = intakeWorkerId;
          worldOnCartInto(intake.dockSpot.x, intake.dockSpot.y, intake.dockSpot.h, intake.dockSpot.heading, Math.max(0, bag.cartSlot), cartPt);
          this.snapBag(bag, cartPt.x, cartPt.y, cartPt.h, intake.dockSpot.heading, 0, init);
          this.noteWorkerObj(intakeWorker, bag.id, bag.visitId);
          bag.nextWakeAt = liftStart;
          return true;
        }
        if (now < beltStart) {
          bag.stage = 'intakeUnload';
          bag.zone = 'baggage';
          bag.workerId = intakeWorkerId;
          const frac = (now - liftStart) / Math.max(0.1, liftDur);
          worldOnCartInto(intake.dockSpot.x, intake.dockSpot.y, intake.dockSpot.h, intake.dockSpot.heading, Math.max(0, bag.cartSlot), cartPt);
          const to = intake.feeder.pts[0];
          const arc = Math.sin(frac * Math.PI) * 0.35;
          this.snapBag(bag, lerp(cartPt.x, to.x, frac), lerp(cartPt.y, to.y, frac), lerp(cartPt.h, to.h, frac) + arc, intake.handlerSpot.heading, 0, init);
          this.noteWorkerObj(intakeWorker, bag.id, bag.visitId);
          return true;
        }
        bag.stage = 'intakeBelt';
        // Only the final segment under the hood is drawn on the public floor (buildClaimFeeders).
        // Keep the camera in Baggage for the private run, whose length varies by dock.
        const frac = Math.max(0, Math.min(1, (now - beltStart) / Math.max(1, targetFeed - beltStart)));
        const distance = frac * intake.feeder.length;
        const hood = intake.feeder.cum[intake.feeder.pts.length - 2];
        bag.zone = distance >= hood ? 'arrivals' : 'baggage';
        bag.workerId = intakeWorkerId;
        samplePath3DInto(intake.feeder, distance, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        if (frac < 0.99) {
          bag.onBelt = true;
          bag.cosH = pose.cosH ?? 1;
          bag.sinH = pose.sinH ?? 0;
        } else {
          hideBag(bag);
          bag.nextWakeAt = Math.min(targetFeed + 600, now + 15);
        }
        return now < targetFeed + 600;
      }
      return now < bag.claimReadyAt + 900;
    }

    // ---- Outbound & transfer lifecycle ----
    if (now >= bag.loadEndAt) {
      const visit = this.visitLookup(bag.visitId);
      if (visit?.outboundCancelled || (visit && Number.isFinite(visit.offBlockAt))) return false;
      bag.stage = 'stowed';
      hideBag(bag, 'apron');
      bag.workerId = null;
      bag.nextWakeAt = Math.max(now + 120, (visit?.etd ?? now) + 30);
      return true;
    }
    if (now >= bag.loadStartAt) {
      bag.stage = 'standLoad';
      hideBag(bag, 'apron'); // Drawn directly by GseLayer moving up the belt loader / k-loader into the aircraft hold!
      bag.workerId = null;
      bag.nextWakeAt = bag.loadEndAt;
      return true;
    }
    if (checkRetire) {
      const visit = this.visitLookup(bag.visitId);
      if (visit?.outboundCancelled) return false;
    }

    // Check active apron tug train (outbound, hot tail-to-tail, or sorted transfer inbound to BHS).
    if (bag.tugId >= 0) {
      const tug = this.tugsById.get(bag.tugId);
      if (tug) {
        if (tug.kind === 'sortedTransfer') {
          if (now < tug.arriveAt) {
            bag.stage = 'transferInboundTug';
            bag.zone = 'apron';
            bag.workerId = tug.driverId;
            worldOnCartInto(tug.cartX, tug.cartY, tug.cartH, tug.cartHeading, Math.max(0, bag.cartSlot), cartPt);
            this.snapBag(bag, cartPt.x, cartPt.y, cartPt.h, tug.cartHeading, 0, init);
            bag.nextWakeAt = tug.arriveAt;
            return true;
          }
          // Arrived at BHS transfer dock — continue into BHS sorting below.
          bag.tugId = -1;
        } else {
          const nextStage = tug.kind === 'tailToTail' ? 'tailTransferTug' : 'apronTug';
          bag.stage = nextStage;
          bag.zone = 'apron';
          bag.workerId = tug.driverId;
          worldOnCartInto(tug.cartX, tug.cartY, tug.cartH, tug.cartHeading, Math.max(0, bag.cartSlot), cartPt);
          this.snapBag(bag, cartPt.x, cartPt.y, cartPt.h, tug.cartHeading, 0, init);
          // `commitTugPose` updates this bag's pose whenever its tug moves — sleep until stand loading!
          bag.nextWakeAt = Number.isFinite(bag.loadStartAt) ? bag.loadStartAt : Math.min(tug.workStartAt, now + 30);
          return true;
        }
      }
    }

    // Only re-checked cases have both an inbound tag and a desk.
    const deskZone = bag.fromVisitId !== undefined ? 'arrivals' : 'departures';
    // Stage 1: First 6 s on check-in desk scale & rear transverse belt (drawn by CheckinBelt in interiors.ts!).
    if (bag.checkinPlace >= 0 && now < bag.sortStartAt) {
      bag.stage = 'checkinDesk';
      hideBag(bag, deskZone); // Drawn by CheckinBelt in interiors.ts with zero duplicate!
      bag.workerId = null;
      bag.nextWakeAt = bag.sortStartAt;
      return true;
    }

    const meta = bag.hallMetaRef ?? this.hallMeta.get(bag.hallId) ?? this.hallMeta.get(this.network.halls[0].id)!;
    const hall = meta.hall;

    // Stage 2: Check-in collector belt -> glass decline chute -> trunk -> BHS induction -> ATR -> CTX EDS -> TSA screen/search/encode.
    if (now < bag.sortReadyAt) {
      const totalDur = Math.max(1, bag.sortReadyAt - bag.sortStartAt);
      const elapsed = Math.max(0, now - bag.sortStartAt);
      const conv = bag.checkinConvRef;
      const collectorLen = conv ? Math.max(0, conv.collector.length - (conv.serverOffsets[bag.checkinServer] ?? 0)) : 0;
      const chuteLen = conv ? conv.chute.length : 0;
      const trunkLen = conv ? conv.trunk.length : 0;
      const invSpeed = 1 / CONFIG.baggageLogistics.conveyorSpeed;

      // Exact real-speed travel along collector + chute first so the bag moves smoothly past desks and down the chute!
      const collectorDur = collectorLen * invSpeed;
      const chuteDur = chuteLen * invSpeed;
      const trunkDur = trunkLen * invSpeed;
      const preBhsDur = Math.min(totalDur * 0.45, collectorDur + chuteDur + trunkDur);
      const scalePre = preBhsDur / Math.max(1e-4, collectorDur + chuteDur + trunkDur);

      if (conv && elapsed < collectorDur * scalePre) {
        bag.stage = 'checkinCollector';
        bag.zone = deskZone;
        bag.workerId = null;
        const startOff = conv.serverOffsets[bag.checkinServer] ?? 0;
        const dist = startOff + (elapsed / Math.max(1e-4, collectorDur * scalePre)) * collectorLen;
        samplePath3DInto(conv.collector, dist, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        bag.onBelt = true;
        bag.cosH = pose.cosH ?? 1;
        bag.sinH = pose.sinH ?? 0;
        return true;
      }
      if (conv && elapsed < (collectorDur + chuteDur) * scalePre) {
        bag.stage = 'dropChute';
        const frac = (elapsed - collectorDur * scalePre) / Math.max(1e-4, chuteDur * scalePre);
        // Visible on the counter's floor near the top and in Baggage all the way down.
        bag.zone = frac < 0.45 ? deskZone : 'baggage';
        bag.workerId = null;
        samplePath3DInto(conv.chute, frac * conv.chute.length, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        bag.onBelt = true;
        bag.cosH = pose.cosH ?? 1;
        bag.sinH = pose.sinH ?? 0;
        return true;
      }
      if (conv && elapsed < preBhsDur) {
        bag.stage = 'trunkBelt';
        bag.zone = 'baggage';
        bag.workerId = null;
        const frac = (elapsed - (collectorDur + chuteDur) * scalePre) / Math.max(1e-4, trunkDur * scalePre);
        samplePath3DInto(conv.trunk, frac * conv.trunk.length, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        bag.onBelt = true;
        bag.cosH = pose.cosH ?? 1;
        bag.sinH = pose.sinH ?? 0;
        return true;
      }

      // Inside the BHS hall: induction -> ATR -> (manual encode) -> EDS CTX scanner -> (TSA screen) -> (TSA manual ETD search).
      const bhsElapsed = Math.max(0, elapsed - preBhsDur);
      const bhsDur = Math.max(1, totalDur - preBhsDur);
      const u = Math.max(0, Math.min(1, bhsElapsed / bhsDur));
      if (!init && approachCrossing(bag, hall, now)) return true;
      planScreening(bag, hall, u, bhsElapsed, now, init);
      if (init) placeScreening(bag, bag.screening!.wanted, true);
      return true;
    }

    // Stage 3. Only cases actually waiting for make-up take storage space.
    // A bag still being sorted or going straight to a cart needs none.
    this.refreshMakeUp(bag);
    const assigned = Number.isFinite(bag.cartJoinedAt);
    const opens = assigned ? bag.cartJoinedAt : bag.makeUpOpensAt;
    const ready = Math.max(bag.sortReadyAt, opens);
    const eligible = assigned || (Number.isFinite(bag.sortReadyAt) && bag.sortReadyAt < bag.makeUpClosesAt);
    // The ledger runs every five seconds. Reserve the crossing on the
    // first physical tick, even if the next ledger pass has yet to run.
    // During warm-up the ramp reconstructs earlier departures in one
    // pass. Booking those cases on the live clock would recreate hours
    // of already completed work at startup.
    const blocked = this.stepTick > 0 && !assigned && !bag.makeUpRun && eligible && now >= ready && this.cartAccess?.(bag.id) === 'full';
    const run = !blocked && eligible && now >= ready ? this.reserveMakeUp(bag, ready) : null;
    // Assignment wakes it immediately. Also recheck cancellations while waiting.
    const release = blocked ? now + CONFIG.baggageLogistics.cartRecheck : run && bag.ebsSlot >= 0 ? run.leaveAt : opens;
    // The booked lift can become unreachable after a physical hold.
    // Keep admission, cart slot and release unchanged. The ramp consults
    // stagedAt before every departure, so only the affected cart waits.
    // Never reapply this to a case already lifted or staged.
    if (run && !init && assigned && (bag.screening || bag.stage === 'makeUpBelt')
      && bag.pickupAt === undefined && now >= run.liftAt) {
      const pier = bag.pierIndex % hall.piers.length;
      const free = meta.liftFree ??= [];
      const f = bag.screening;
      const arrival = !f ? run.liftAt : f.crossing ? earliestPickup(f)
        : f.time + Math.max(0, (f.storage?.end ?? f.track.sorter) - f.distance) / CONFIG.baggageLogistics.conveyorSpeed
          + run.loopAt - run.leaveAt + hall.piers[pier].belt.length / (2 * CONFIG.baggageLogistics.makeUpSpeed);
      const lift = Math.max(run.liftAt, arrival, free[pier] ?? -Infinity);
      if (lift > run.liftAt + 1e-6) {
        bag.delayedFrom ??= run.liftAt;
        run.liftAt = lift;
      }
      if (now >= run.liftAt) {
        bag.pickupAt = run.liftAt;
        free[pier] = run.liftAt + CONFIG.baggageLogistics.handlerLiftSeconds + CONFIG.baggageLogistics.handlerReturnSeconds;
      }
    }
    const f = bag.screening;
    // A live tick can advance at most one speed-limited segment. A
    // reconstructed start or a discontinuous seek uses the known bay
    // or booked trajectory below, without replaying hours of work.
    if (!init && this.liveFrom !== undefined && eligible) {
      if (f && !f.active && !f.storage) {
        // An occupied induction can outlast the nominal work estimate.
        // Finish screening instead of jumping from the inlet to a shelf.
        planScreening(bag, hall, 1, now - bag.sortStartAt, now, false);
        return true;
      }
      if (f && !f.storage?.outbound) {
        if (f.storage && f.distance >= f.storage.end) {
          if (f.storage.deep) bag.deepAt = now;
          bag.screening = undefined;
        } else if ((!run && now < release) || (bag.ebsSlot >= 0 && bag.ebsSlot !== OVERFLOW) || f.storage) {
          if (f.crossing && passedTurnout(f)) return planCrossing(bag, hall, f.crossing.run, now);
          if (!f.storage && bag.ebsLane < 0 && nextDistributor(f, hall) - f.distance
            <= (now - f.time) * CONFIG.baggageLogistics.conveyorSpeed + 1e-6) {
            this.releaseEbsSlot(bag);
            this.allocateEbsSlot(bag);
            // Keep at most one live waiter per visible row on the
            // sorter. The rest continue into the covered deep store.
            const waiting = this.ebsWaiting.get(bag.hallId);
            if (bag.ebsSlot === OVERFLOW && waiting && (waiting.size > STORE_LANES * 2 || f.congested)) {
              waiting.delete(bag);
              bag.deepAt = Infinity;
            }
          }
          planStorage(bag, hall, meta.rack ??= rackTransfer(now), now);
          return true;
        }
      }
      if (bag.deepAt !== undefined && now >= bag.deepAt) {
        const travel = (now - bag.deepAt) * CONFIG.baggageLogistics.conveyorSpeed;
        const { entry, exit, deep, roller } = EARLY_STORE;
        if (travel < exit - entry || now < release) {
          const c = Math.cos(hall.heading), s = Math.sin(hall.heading);
          const u = Math.min(exit, entry + travel);
          this.snapBag(bag, hall.x + c * u - s * deep, hall.y + s * u + c * deep,
            hall.h + roller, hall.heading, 0, false);
          bag.stage = 'earlyStore';
          hideBag(bag, 'baggage');
          if (u === exit) bag.nextWakeAt = release;
          return true;
        }
      }
      if (run && bag.ebsSlot === OVERFLOW && bag.screening) this.releaseEbsSlot(bag);
      if (run && bag.ebsSlot >= 0 && now >= run.leaveAt) {
        leaveStorage(bag, hall, meta.rack ??= rackTransfer(now), run, this.liveFrom);
        this.releaseEbsSlot(bag, now);
      }
    }
    if (run && (!assigned || now < run.liftAt) && planCrossing(bag, hall, run, now)) return true;
    bag.screening = undefined;
    if (now < release) {
      bag.stage = 'earlyStore';
      bag.workerId = null;
      if (bag.ebsSlot < 0) this.allocateEbsSlot(bag);
      if (bag.ebsSlot === OVERFLOW) {
        // Deep underground EBS overflow stays out of view until a physical rack slot opens.
        hideBag(bag, 'baggage');
        bag.nextWakeAt = release;
        return true;
      }
      bag.zone = 'baggage';
      const tier = Math.floor(bag.ebsSlot / STORE_DEPTH);
      const posInLane = bag.ebsSlot % STORE_DEPTH;
      const u = EARLY_STORE.u + storeBayOffset(posInLane);
      const v = storeLane(bag.ebsLane);
      const hc = Math.cos(hall.heading), hs = Math.sin(hall.heading);
      const ex = hall.x + hc * u - hs * v;
      const ey = hall.y + hs * u + hc * v;
      const eh = hall.h + (tier ? EARLY_STORE.deck : EARLY_STORE.roller);
      this.snapBag(bag, ex, ey, eh, hall.heading, 0, init);
      bag.nextWakeAt = release;
      return true;
    }
    this.releaseEbsSlot(bag, run?.leaveAt);

    // Through the shared sorter to this flight's loading island.
    const pierIdx = bag.pierIndex % hall.piers.length;
    const pier = hall.piers[pierIdx];
    const handler = meta.makeupWorkers[pierIdx] ?? null;
    bag.zone = 'baggage';
    bag.workerId = null;

    if (run && assigned && now >= run.liftAt) {
      const liftDur = CONFIG.baggageLogistics.handlerLiftSeconds;
      const age = now - run.liftAt;
      worldOnCartInto(pier.cartSpot.x, pier.cartSpot.y, pier.cartSpot.h, pier.cartSpot.heading, Math.max(0, bag.cartSlot), cartPt);
      if (age < liftDur) {
        bag.stage = 'handlerLift';
        bag.workerId = handler?.id ?? null;
        const f = age / liftDur;
        const arc = Math.sin(f * Math.PI) * 0.42;
        this.snapBag(
          bag,
          lerp(pier.beltPickPoint.x, cartPt.x, f),
          lerp(pier.beltPickPoint.y, cartPt.y, f),
          lerp(hall.h + EARLY_STORE.roller, cartPt.h, f) + arc,
          lerpAngle(hall.heading + Math.PI / 2, pier.cartSpot.heading, f),
          0,
          init,
        );
        this.noteWorkerObj(handler, bag.id, bag.visitId);
        return true;
      }
      bag.stage = 'makeUpCart';
      this.snapBag(bag, cartPt.x, cartPt.y, cartPt.h, pier.cartSpot.heading, 0, init);
      const visit = this.visitLookup(bag.visitId);
      if (visit && (visit.outboundCancelled || Number.isFinite(visit.offBlockAt))) return false;
      bag.nextWakeAt = now + 30;
      return true;
    }

    if (!run) {
      // An unassigned tag or a missed cutoff must never put baggage
      // onto an active flight's belt. Park it on a stopped spur.
      bag.stage = 'lateStore';
      const { places, setback, pitch } = EXCEPTION_LANE;
      if (bag.holdSlot < 0) {
        let slot = 0;
        while (meta.held.has(slot)) slot++;
        if (slot < hall.holdBelts.length * places) {
          bag.holdSlot = slot;
          meta.held.add(slot);
        }
      }
      if (bag.holdSlot < 0) hideBag(bag, 'baggage');
      else {
        const { belt } = hall.holdBelts[bag.holdSlot % hall.holdBelts.length];
        const bay = Math.floor(bag.holdSlot / hall.holdBelts.length);
        samplePath3DInto(belt, belt.length - setback - bay * pitch, pose);
        this.snapBag(bag, pose.x, pose.y, hall.h + EARLY_STORE.roller, hall.heading, 0, init);
      }
      bag.nextWakeAt = now + 5;
      const visit = this.visitLookup(bag.visitId);
      return !visit || (!visit.outboundCancelled && !Number.isFinite(visit.offBlockAt));
    }
    bag.stage = 'makeUpBelt';
    makeUpPose(hall, pierIdx, run, Math.min(now, bag.delayedFrom ?? now), pose);
    this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
    bag.onBelt = true;
    bag.cosH = pose.cosH ?? 1;
    bag.sinH = pose.sinH ?? 0;
    if (!checkRetire) return true;
    const visit = this.visitLookup(bag.visitId);
    return !visit || !Number.isFinite(visit.offBlockAt);
  }

  private noteWorkerObj(w: BaggageWorker | null, bagId: number, visitId: number): void {
    if (!w) return;
    if (w.activeBagIds.length < 8 && !w.activeBagIds.includes(bagId)) w.activeBagIds.push(bagId);
    if (w.activeVisitId === null) w.activeVisitId = visitId;
  }

  private updateStaticWorkers(now: number): void {
    for (const w of this.staticWorkers) {
      if (w.role === 'tsa_screener') {
        w.action = 'idle';
      } else if (w.role === 'tsa_search') {
        if (w.activeBagIds.length) {
          w.action = 'pickup';
          w.actionPhase = ((now * 0.45) % 1 + 1) % 1;
        } else {
          w.action = 'idle';
        }
      } else if (w.role === 'encoder') {
        if (w.activeBagIds.length) {
          w.action = 'pickup';
          w.actionPhase = ((now * 0.55) % 1 + 1) % 1;
        } else {
          w.action = 'idle';
        }
      } else if (w.role === 'makeup_handler') {
        if (w.activeBagIds.length) {
          const hall = this.hallMeta.get(w.hallId)?.hall;
          const pierIdx = w.id.charCodeAt(w.id.length - 1) - 48;
          const pier = hall?.piers[pierIdx];
          if (pier) {
            const phase = ((now * 0.35 + pierIdx * 0.27) % 1 + 1) % 1;
            const towardBelt = pier.handlerSpot.heading;
            const towardCart = pier.handlerSpot.heading + Math.PI;
            const turn = phase < 0.45 ? 0 : phase < 0.65 ? (phase - 0.45) / 0.20 : phase < 0.85 ? 1 : 1 - (phase - 0.85) / 0.15;
            w.heading = lerpAngle(towardBelt, towardCart, turn);
            w.x = lerp(pier.handlerSpot.x - Math.cos(pier.heading) * 0.35, pier.handlerSpot.x + Math.cos(pier.heading) * 0.45, turn);
            w.y = lerp(pier.handlerSpot.y - Math.sin(pier.heading) * 0.35, pier.handlerSpot.y + Math.sin(pier.heading) * 0.45, turn);
            w.action = phase < 0.35 ? 'pickup' : phase < 0.65 ? 'carry' : phase < 0.85 ? 'lift' : 'walk';
            w.actionPhase = phase;
          }
        } else {
          w.action = 'idle';
        }
      } else if (w.role === 'intake_handler') {
        if (w.activeBagIds.length) {
          const phase = ((now * 0.4) % 1 + 1) % 1;
          w.heading = lerpAngle(w.homeHeading, w.homeHeading + Math.PI, phase < 0.5 ? phase * 2 : (1 - phase) * 2);
          w.action = phase < 0.4 ? 'pickup' : phase < 0.75 ? 'carry' : 'lift';
          w.actionPhase = phase;
        } else {
          w.action = 'idle';
        }
      }
    }
  }

  /** Format live `now` and `headingTo` descriptions lazily on inspection instead of allocating strings every simulation tick. */
  private refreshWorkerDescription(w: BaggageWorker): void {
    if (w.role === 'tug_driver' && w.activeTugId !== null) {
      const tug = this.tugsById.get(w.activeTugId);
      if (tug) this.describeTugDriver(w, tug);
      return;
    }
    const hall = this.network.hallById.get(w.hallId) ?? this.network.halls[0];
    if (w.role === 'tsa_screener') {
      w.now = w.activeBagIds.length
        ? `Reviewing X-ray scans for ${w.activeBagIds.length} flagged ${w.activeBagIds.length === 1 ? 'bag' : 'bags'} at ${hall.name}`
        : `Monitoring inline CTX X-ray screening lines at ${hall.name}`;
      w.headingTo = w.postLabel;
    } else if (w.role === 'tsa_search') {
      w.now = w.activeBagIds.length
        ? `Performing manual ETD swab inspection on Bag #${w.activeBagIds[0]}`
        : `Standing by at ${hall.name} TSA ETD search table`;
      w.headingTo = w.postLabel;
    } else if (w.role === 'encoder') {
      w.now = w.activeBagIds.length
        ? `Re-tagging unreadable barcode on Bag #${w.activeBagIds[0]}`
        : `Monitoring Manual Encoding Station at ${hall.name}`;
      w.headingTo = w.postLabel;
    } else if (w.role === 'makeup_handler') {
      const pierIdx = w.id.charCodeAt(w.id.length - 1) - 48;
      const pier = hall.piers[pierIdx];
      if (w.activeBagIds.length && pier) {
        const bag = this.bagsMap.get(w.activeBagIds[0]);
        const visit = bag ? this.visitLookup(bag.visitId) : undefined;
        w.now = visit
          ? `Stacking Bag #${w.activeBagIds[0]} onto cart for ${visit.rotation.depFlight} (Gate ${visit.stand})`
          : `Loading sorted Bag #${w.activeBagIds[0]} onto make-up cart`;
        w.headingTo = `${hall.name} · ${pier.label}`;
      } else {
        w.now = `Standing by at ${w.postLabel} for next flight make-up`;
        w.headingTo = w.postLabel;
      }
    } else if (w.role === 'intake_handler') {
      w.now = w.activeBagIds.length
        ? `Unloading arriving Bag #${w.activeBagIds[0]} onto ${w.postLabel} feeder belt`
        : `Standing by at ${w.postLabel} for inbound carts`;
      w.headingTo = w.postLabel;
    }
  }

  // ---- Read-only queries for renderer, inspector, operations panel & tests -------------------

  bags(): IterableIterator<TrackedLogisticsBag> {
    return this.bagsMap.values();
  }

  bag(id: number): TrackedLogisticsBag | undefined {
    return this.bagsMap.get(id);
  }

  /** Table surface above the lower conveyor in metres, sampled at the
   * same interpolated time as the case on top. Empty tables rest low. */
  rackLift(hall: BhsHall, lane: number, end: 'entry' | 'exit', time: number): number {
    const rack = this.hallMeta.get(hall.id)?.rack;
    if (!rack) return 0;
    const table = rack[end][lane];
    const progress = rack.end <= rack.start ? table.travel
      : lerp(table.previous, table.travel, (time - rack.start) / (rack.end - rack.start));
    return rackElevation(progress);
  }

  /** During a vertical stroke, rider and platform follow one trajectory
   * including the ramp away from, and back to, a stationary surface. */
  rackCaseHeight(bag: TrackedLogisticsBag, time: number, linearHeight: number): number {
    const f = bag.screening, r = f?.storage;
    if (!f || !r?.upper || f.distance < r.table || f.distance > r.level || bag.ph === bag.h) return linearHeight;
    return r.hall.h + EARLY_STORE.roller + this.rackLift(r.hall, r.lane, r.outbound ? 'exit' : 'entry', time);
  }

  tugs(): readonly ApronTugTrip[] {
    return this.tugsList;
  }

  tug(id: number): ApronTugTrip | undefined {
    return this.tugsById.get(id);
  }

  workers(): IterableIterator<BaggageWorker> {
    return this.workersMap.values();
  }

  worker(id: string): BaggageWorker | undefined {
    return this.workersMap.get(id);
  }

  /** Whether a live tug is currently in active stand loading/unloading at `visitId` (so GseLayer avoids duplicates). */
  hasActiveTugAtStand(visitId: number): boolean {
    return this.tugsList.some((t) => t.visitId === visitId && t.phase === 'atStandWork');
  }

  /** Pure read-only 3D planned route for a tracked logistics bag (remaining conveyors, BHS hall, apron tug route & destination). */
  plannedPathForBag(id: number): { points: { x: number; y: number; h: number }[]; destLabel: string; floorHint: 'off' | 'departures' | 'arrivals' | 'baggage' } | null {
    const b = this.bagsMap.get(id);
    if (!b || b.stage === 'claimHandedOff' || b.stage === 'stowed') return null;
    const pts: { x: number; y: number; h: number }[] = [{ x: b.x, y: b.y, h: b.h }];
    const pushPt = (x: number, y: number, h: number): void => {
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(x - prev.x, y - prev.y, h - prev.h) > 0.35) pts.push({ x, y, h });
    };
    const appendPath = (path: Path3D, fromDist = 0, toDist = path.length, laneOff = 0): void => {
      if (path.length < 0.1 || toDist <= fromDist) return;
      const pose: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
      const span = toDist - fromDist;
      const steps = Math.max(2, Math.min(80, Math.ceil(span / 4.0)));
      for (let i = 1; i <= steps; i += 1) {
        samplePath3DInto(path, fromDist + (span * i) / steps, pose);
        const fc = pose.cosH ?? Math.cos(pose.heading);
        const fs = pose.sinH ?? Math.sin(pose.heading);
        pushPt(pose.x + fs * laneOff, pose.y - fc * laneOff, pose.h);
      }
    };

    const nearestDist = (path: Path3D, x: number, y: number, step = 1.0): number => {
      let bestD = 0;
      let bestDist = Infinity;
      const pose: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
      const s = Math.max(0.5, step);
      for (let d = 0; d <= path.length; d += s) {
        samplePath3DInto(path, d, pose);
        const dd = Math.hypot(pose.x - x, pose.y - y);
        if (dd < bestDist) { bestDist = dd; bestD = d; }
      }
      return bestD;
    };

    const floorHint = logisticsBagFloor(b);
    if (b.stage === 'lateStore') return { points: pts, destLabel: 'Awaiting a new assignment', floorHint };

    if (b.direction === 'inbound') {
      const intake = this.network.claimIntakes[b.carousel];
      const destLabel = intake ? `${intake.hallName} Claim Carousel` : 'Baggage Claim';
      if (b.stage === 'inboundTug' || b.stage === 'standUnload') {
        const tug = this.tugsById.get(b.tugId);
        if (tug) appendPath(tug.drivePath, tug.dist, Math.max(0, tug.drivePath.length - 4), APRON_LANE_OFFSET);
      }
      if (intake) {
        if (b.stage === 'intakeBelt') {
          appendPath(intake.feeder, nearestDist(intake.feeder, b.x, b.y, 1.0), intake.feeder.length);
        } else {
          appendPath(intake.feeder, 0, intake.feeder.length);
        }
      }
      return { points: pts, destLabel, floorHint };
    }

    // Outbound / transfer bag
    const hall = this.network.hallById.get(b.hallId) ?? this.network.halls[0];
    const visit = this.visitLookup(b.visitId);
    const standId = visit?.stand || '';
    const destLabel = standId ? `Gate ${standId}${visit ? ` (${visit.rotation.depFlight})` : ''}` : `${hall.name}`;

    if (b.tugId >= 0) {
      const tug = this.tugsById.get(b.tugId);
      if (tug && (b.stage === 'apronTug' || b.stage === 'tailTransferTug' || b.stage === 'transferInboundTug')) {
        const stopMargin = tug.kind === 'sortedTransfer' ? 2 : 11;
        appendPath(tug.drivePath, tug.dist, Math.max(0, tug.drivePath.length - stopMargin), APRON_LANE_OFFSET);
        if (tug.kind !== 'sortedTransfer') {
          const dock = this.network.apron.standDock.get(standId);
          if (dock) pushPt(dock.x, dock.y, 0.5);
        }
        return { points: pts, destLabel: tug.kind === 'sortedTransfer' ? `${hall.name}` : destLabel, floorHint };
      }
    }

    // Pre-BHS check-in collector -> chute -> trunk
    const conv = b.checkinPlace >= 0 ? this.network.checkinByPlace.get(b.checkinPlace) : undefined;
    if (conv) {
      if (b.stage === 'checkinDesk' || b.stage === 'checkinCollector') {
        const off = conv.serverOffsets[b.checkinServer] ?? 0;
        appendPath(conv.collector, off, conv.collector.length);
        appendPath(conv.chute);
        appendPath(conv.trunk);
      } else if (b.stage === 'dropChute') {
        appendPath(conv.chute, nearestDist(conv.chute, b.x, b.y, 1.5), conv.chute.length);
        appendPath(conv.trunk);
      } else if (b.stage === 'trunkBelt') {
        appendPath(conv.trunk, nearestDist(conv.trunk, b.x, b.y, 2.5), conv.trunk.length);
      }
    }

    // Remaining BHS hall route following actual curved Polyfork conveyor belts -> make-up pier -> apron road -> aircraft stand
    const pier = hall.piers[b.pierIndex % hall.piers.length];
    const edsLane = hall.edsLanes[b.edsLane % hall.edsLanes.length];
    // Short conveyor bends need their actual vertices. Sampling them at
    // apron-road intervals cuts across the rack and the make-up island.
    const appendBelt = (path: Path3D, from = 0, to = path.length): void => {
      for (let i = 1; i < path.pts.length && path.cum[i] < to - 1e-5; i++) {
        if (path.cum[i] > from) pts.push({ ...path.pts[i] });
      }
      if (to > from) {
        const end = samplePath3D(path, to);
        pts.push({ x: end.x, y: end.y, h: end.h });
      }
    };
    const pierPickD = pier.belt.length / 2;
    const appendSorterToCart = (sorterFrom = 0): void => {
      if (sorterFrom > pier.sorterD) {
        appendBelt(hall.sorterLoop, sorterFrom);
        sorterFrom = 0;
      }
      appendBelt(hall.sorterLoop, sorterFrom, pier.sorterD);
      appendBelt(pier.feed);
      appendBelt(pier.belt, 0, pierPickD);
      pushPt(pier.cartSpot.x, pier.cartSpot.y, pier.cartSpot.h + 0.7);
    };

    if (b.stage === 'checkinDesk' || b.stage === 'checkinCollector' || b.stage === 'dropChute' || b.stage === 'trunkBelt' || b.stage === 'atrPortal' || b.stage === 'manualEncode' || b.stage === 'transferBelt') {
      appendPath(edsLane);
      appendPath(hall.mainConnect);
      appendSorterToCart(0);
    } else if (b.stage === 'edsScanner') {
      appendPath(edsLane, nearestDist(edsLane, b.x, b.y, 0.8), edsLane.length);
      appendPath(hall.mainConnect);
      appendSorterToCart(0);
    } else if (b.stage === 'earlyStore' && b.ebsLane >= 0) {
      const lane = hall.ebsLanes[b.ebsLane];
      const end = lane.pts[2];
      pushPt(end.x, end.y, b.h);
      pushPt(end.x, end.y, end.h);
      appendBelt(lane, lane.cum[2]);
      appendSorterToCart(EARLY_STORE.exit - EARLY_STORE.entry);
    } else if (b.stage === 'tsaScreen' || b.stage === 'tsaSearch' || b.stage === 'earlyStore') {
      appendPath(hall.mainConnect, nearestDist(hall.mainConnect, b.x, b.y, 1.0), hall.mainConnect.length);
      appendSorterToCart(0);
    } else if (b.stage === 'sorterLoop') {
      appendSorterToCart(nearestDist(hall.sorterLoop, b.x, b.y, 1.0));
    } else if (b.stage === 'makeUpBelt') {
      const run = b.makeUpRun;
      const feeding = run && this.now < run.loopAt;
      if (feeding) {
        if (this.now < run.leaveAt) {
          const remaining = (run.leaveAt - this.now) * CONFIG.baggageLogistics.conveyorSpeed;
          appendBelt(hall.sorterLoop, hall.sorterLoop.length - remaining % hall.sorterLoop.length);
        }
        appendBelt(run.approach, makeUpDistance(run, this.now));
      }
      const curD = !run ? nearestDist(pier.belt, b.x, b.y, 0.8)
        : feeding ? 0 : makeUpDistance(run, this.now) % pier.belt.length;
      if (curD > pierPickD) appendBelt(pier.belt, curD);
      appendBelt(pier.belt, curD > pierPickD ? 0 : curD, pierPickD);
      pushPt(pier.cartSpot.x, pier.cartSpot.y, pier.cartSpot.h + 0.7);
    } else if (b.stage === 'handlerLift') {
      pushPt(pier.cartSpot.x, pier.cartSpot.y, pier.cartSpot.h + 0.7);
    }

    const sNode = standId ? this.network.apron.standNode.get(standId) : undefined;
    if (sNode !== undefined) {
      pushPt(hall.portal.x, hall.portal.y, 0.4);
      const apronRoute = this.network.apron.route(hall.apronNode, sNode);
      appendPath(apronRoute, 0, apronRoute.length, APRON_LANE_OFFSET);
      const dock = this.network.apron.standDock.get(standId);
      if (dock) pushPt(dock.x, dock.y, 0.5);
    }
    return { points: pts, destLabel, floorHint };
  }

  /** Pure read-only 3D planned route for a baggage worker (live apron tug route or static BHS workstation). */
  plannedPathForWorker(workerId: string): { points: { x: number; y: number; h: number }[]; destLabel: string; floorHint: 'off' | 'baggage' } | null {
    const w = this.workersMap.get(workerId);
    if (!w) return null;
    if (w.role === 'tug_driver' && w.activeTugId !== null) {
      const tug = this.tugsById.get(w.activeTugId);
      if (!tug) return null;
      const path = tug.activeLeg === 'approach' ? tug.approachPath : tug.activeLeg === 'return' ? tug.returnPath : tug.drivePath;
      const stopMargin =
        tug.activeLeg === 'drive' && (tug.kind === 'outbound' || tug.kind === 'tailToTail')
          ? 11
          : tug.activeLeg === 'approach'
            ? 11
            : tug.activeLeg === 'drive' && tug.kind === 'inbound'
              ? 4
              : 0;
      const legEnd = Math.max(0, path.length - stopMargin);
      const pts: { x: number; y: number; h: number }[] = [{ x: tug.x, y: tug.y, h: tug.h + 0.4 }];
      const span = Math.max(0, legEnd - tug.dist);
      const steps = Math.max(2, Math.min(80, Math.ceil(span / 4.0)));
      const pose: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
      for (let i = 1; i <= steps; i += 1) {
        samplePath3DInto(path, tug.dist + (span * i) / steps, pose);
        const fc = pose.cosH ?? Math.cos(pose.heading);
        const fs = pose.sinH ?? Math.sin(pose.heading);
        pts.push({ x: pose.x + fs * APRON_LANE_OFFSET, y: pose.y - fc * APRON_LANE_OFFSET, h: pose.h + 0.4 });
      }
      return { points: pts, destLabel: this.tugHeadingTo(tug), floorHint: 'off' };
    }
    return {
      points: [{ x: w.x, y: w.y, h: w.h + 0.4 }],
      destLabel: w.postLabel,
      floorHint: 'baggage',
    };
  }

  /** Grounded real-time logistics pipeline statistics for the Operations panel and tests. */
  stats(): BaggageLogisticsStats {
    let inCollectorOrChute = 0;
    let inBhsScreening = 0;
    let inEarlyBagStore = 0;
    let atMakeUp = 0;
    let onApronTugs = 0;
    let inInboundIntake = 0;
    for (const b of this.bagsMap.values()) {
      switch (b.stage) {
        case 'checkinDesk':
        case 'checkinCollector':
        case 'dropChute':
        case 'trunkBelt':
          inCollectorOrChute += 1;
          break;
        case 'atrPortal':
        case 'edsScanner':
        case 'manualEncode':
        case 'tsaScreen':
        case 'tsaSearch':
        case 'transferBelt':
        case 'sorterLoop':
        case 'lateStore':
          inBhsScreening += 1;
          break;
        case 'earlyStore':
          inEarlyBagStore += 1;
          break;
        case 'makeUpBelt':
        case 'handlerLift':
        case 'makeUpCart':
          atMakeUp += 1;
          break;
        case 'apronTug':
        case 'tailTransferTug':
        case 'transferInboundTug':
        case 'inboundTug':
          onApronTugs += 1;
          break;
        case 'intakeUnload':
        case 'intakeBelt':
          inInboundIntake += 1;
          break;
      }
    }
    return {
      inCollectorOrChute,
      inBhsScreening,
      inEarlyBagStore,
      atMakeUp,
      onApronTugs,
      inInboundIntake,
      activeTugs: this.tugsList.length,
      workersOnDuty: this.workersMap.size,
      totalTrackedBags: this.bagsMap.size,
    };
  }

  /** Grounded live description of a tracked bag's physical logistics stage, location & handler. */
  describeBag(id: number): LogisticsBagDetail | null {
    const b = this.bagsMap.get(id);
    if (!b || b.stage === 'claimHandedOff' || b.stage === 'stowed') return null;
    const hall = this.network.hallById.get(b.hallId) ?? this.network.halls[0];
    const visit = this.visitLookup(b.visitId);
    const stand = visit?.stand ? `Gate ${visit.stand}` : 'assigned gate';
    const intake = b.carousel >= 0 ? this.network.claimIntakes[b.carousel] : undefined;
    const conv = b.checkinPlace >= 0 ? this.network.checkinByPlace.get(b.checkinPlace) : undefined;
    const pier = hall.piers[b.pierIndex % hall.piers.length];
    const worker = b.workerId ? this.workersMap.get(b.workerId) : undefined;

    let now = 'Moving through SFO Baggage Handling System';
    let short = 'In BHS';
    let headingTo = `${hall.name} → ${stand}`;
    let location = hall.name;
    let handler = worker?.roleLabel ?? 'Baggage Handling System';

    switch (b.stage) {
      case 'checkinDesk':
        now = `Riding check-in desk belt at ${conv?.placeName ?? 'Check-in'}`;
        short = 'On check-in belt';
        headingTo = `Rear collector belt → ${hall.name}`;
        location = `${hall.buildingName} · ${conv?.placeName ?? 'Check-in'}`;
        break;
      case 'checkinCollector':
        now = `Riding rear collector conveyor behind ${conv?.placeName ?? 'Check-in'} desks`;
        short = 'On collector belt';
        headingTo = `Decline chute → ${hall.name}`;
        location = `${hall.buildingName} · ${conv?.placeName ?? 'Check-in'} rear belt`;
        break;
      case 'dropChute':
        now = `Descending enclosed drop chute from ${conv?.placeName ?? 'Departures'} to ${hall.name}`;
        short = 'Descending bag chute';
        headingTo = `${hall.name} induction belt`;
        location = `${hall.buildingName} · Baggage Drop Chute`;
        break;
      case 'trunkBelt':
        now = `Riding trunk conveyor into ${hall.name}`;
        short = 'On BHS trunk belt';
        headingTo = `${hall.name} ATR & inline X-ray`;
        location = `${hall.name} · Trunk Conveyor`;
        break;
      case 'atrPortal':
        now = `Passing through Automatic Tag Reader (ATR) barcode gantry at ${hall.name}`;
        short = 'ATR barcode scan';
        headingTo = `${hall.name} inline CTX X-ray`;
        location = `${hall.name} · Induction`;
        break;
      case 'edsScanner':
        now = `Undergoing inline CTX CT X-ray explosive detection screening at ${hall.name}`;
        short = 'Inline CTX X-ray';
        headingTo = b.onScreen ? 'TSA Level-2 screen review' : `${hall.name} tilt-tray sorter`;
        location = `${hall.name} · Inline EDS Matrix`;
        handler = 'TSA Inline EDS Screening';
        break;
      case 'manualEncode':
        now = `At Manual Tag Encoding Station (unreadable barcode) in ${hall.name}`;
        short = 'Manual tag encoding';
        headingTo = `${hall.name} inline CTX X-ray`;
        location = `${hall.name} · Manual Encoding Station`;
        handler = worker?.roleLabel ?? 'Baggage Tag Encoding Clerk';
        break;
      case 'tsaScreen':
        now = `On TSA Level-2 remote screen review spur in ${hall.name}`;
        short = 'TSA screen review';
        headingTo = b.searched ? 'TSA Manual ETD Search Table' : `${hall.name} tilt-tray sorter`;
        location = `${hall.name} · TSA Screening Console`;
        handler = worker?.roleLabel ?? 'TSA Checked-Baggage Screener';
        break;
      case 'tsaSearch':
        now = `Undergoing TSA manual ETD swab inspection in ${hall.name}`;
        short = 'TSA manual ETD search';
        headingTo = `${hall.name} tilt-tray sorter`;
        location = `${hall.name} · TSA ETD Search Table`;
        handler = worker?.roleLabel ?? 'TSA Manual ETD Officer';
        break;
      case 'earlyStore':
        now = b.ebsSlot === OVERFLOW
          ? `Waiting in ${hall.name} early bag overflow until a lane opens`
          : `Buffered in ${hall.name} Early Bag Store (Lane ${b.ebsLane + 1}) awaiting make-up`;
        short = 'Early Bag Store';
        headingTo = b.makeUpRun
          ? `${hall.name} · ${pier.label} (release ${formatClock(secondsOfDay(b.makeUpRun.leaveAt))})`
          : this.now >= b.makeUpOpensAt ? `${hall.name} · ${pier.label} (waiting for the next cart)`
          : `${hall.name} · ${pier.label} (opens ${formatClock(secondsOfDay(b.makeUpOpensAt))})`;
        location = `${hall.name} · Early Bag Store`;
        break;
      case 'lateStore':
        now = b.sortReadyAt >= b.makeUpClosesAt ? 'Missed the loading cutoff. Waiting to be retagged.' : 'Held for a new bag assignment.';
        short = 'Held in the bag room';
        headingTo = 'Awaiting a new assignment';
        location = b.holdSlot < 0 ? `${hall.name} · Overflow`
          : `${hall.name} · Holding belt ${1 + b.holdSlot % hall.holdBelts.length}`;
        break;
      case 'sorterLoop':
        now = `Riding high-speed tilt-tray sorter loop in ${hall.name}`;
        short = 'BHS sorter loop';
        headingTo = `${hall.name} · ${pier.label}`;
        location = `${hall.name} · Tilt-Tray Sorter`;
        break;
      case 'makeUpBelt': {
        const run = b.makeUpRun;
        const waiting = run && this.now < run.leaveAt;
        const feeding = run && this.now < run.loopAt;
        const action = waiting ? 'Waiting on the sorter for' : feeding ? 'Transferring to' : 'Circling';
        now = `${action} ${hall.name} ${pier.label} for ${visit?.rotation.depFlight ?? 'flight'} (${stand})`;
        short = waiting ? 'Waiting on the sorter' : feeding ? `To ${pier.label}` : `At ${pier.label}`;
        headingTo = run ? `Pickup ${formatClock(secondsOfDay(run.liftAt))} · ${stand}` : `Staged baggage cart → ${stand}`;
        location = `${hall.name} · ${pier.label}`;
        break;
      }
      case 'handlerLift':
        now = `Being lifted by make-up handler onto baggage cart at ${hall.name} ${pier.label}`;
        short = 'Loaded onto cart';
        headingTo = `${stand}`;
        location = `${hall.name} · ${pier.label}`;
        handler = worker?.roleLabel ?? 'BHS Make-Up Baggage Handler';
        break;
      case 'makeUpCart':
        now = `Stacked on staged ${b.wide ? 'ULD dolly' : 'baggage cart'} at ${hall.name} ${pier.label}, awaiting tug dispatch`;
        short = 'On staged make-up cart';
        headingTo = `${stand}`;
        location = `${hall.name} · Cart Bay ${pier.index + 1}`;
        handler = worker?.roleLabel ?? 'BHS Make-Up Baggage Handler';
        break;
      case 'apronTug':
        now = `Riding Baggage Tug #${b.tugId} along SFO airside apron service road to ${stand}`;
        short = `On Tug #${b.tugId} to ${stand}`;
        headingTo = `${stand} (${visit?.rotation.depFlight ?? 'departure'})`;
        location = 'SFO Airside Apron Service Road';
        handler = worker?.roleLabel ?? 'Apron Baggage Tug Driver';
        break;
      case 'tailTransferTug':
        now = `Hot tail-to-tail transfer on Baggage Tug #${b.tugId} across SFO apron to ${stand}`;
        short = `Hot transfer to ${stand}`;
        headingTo = `${stand} (${visit?.rotation.depFlight ?? 'onward flight'})`;
        location = 'SFO Airside Apron Service Road';
        handler = worker?.roleLabel ?? 'Apron Baggage Tug Driver';
        break;
      case 'transferInboundTug':
        now = `Transfer bag riding Baggage Tug #${b.tugId} from arriving stand to ${hall.name}`;
        short = `Transfer to ${hall.name}`;
        headingTo = `${hall.name} transfer induction belt`;
        location = 'SFO Airside Apron Service Road';
        handler = worker?.roleLabel ?? 'Apron Baggage Tug Driver';
        break;
      case 'transferBelt':
        now = `Riding transfer induction conveyor into ${hall.name}`;
        short = 'Transfer induction';
        headingTo = `${hall.name} inline CTX X-ray`;
        location = `${hall.name} · Transfer Induction`;
        break;
      case 'standLoad':
        now = `Being loaded up belt loader into aircraft cargo hold at ${stand}`;
        short = `Loading at ${stand}`;
        headingTo = `${visit?.rotation.depFlight ?? 'Aircraft'} cargo hold`;
        location = `SFO Airside Apron · ${stand}`;
        handler = 'Ramp Loading Crew';
        break;
      case 'standUnload':
        now = `Being unloaded down belt loader from arriving aircraft at ${stand}`;
        short = `Unloading at ${stand}`;
        headingTo = `${intake?.hallName ?? 'Baggage Claim'} Inbound Dock`;
        location = `SFO Airside Apron · ${stand}`;
        handler = 'Ramp Unloading Crew';
        break;
      case 'inboundTug':
        now = `Riding inbound Baggage Tug #${b.tugId} from ${stand} to ${intake?.hallName ?? 'Baggage Claim'} dock`;
        short = `Inbound Tug #${b.tugId}`;
        headingTo = `${intake?.hallName ?? 'Baggage Claim'} Inbound Dock`;
        location = 'SFO Airside Apron Service Road';
        handler = worker?.roleLabel ?? 'Apron Baggage Tug Driver';
        break;
      case 'intakeUnload':
        now = `Being unloaded by intake handler from cart onto ${intake?.hallName ?? 'Baggage Claim'} feeder conveyor`;
        short = 'Unloading to claim belt';
        headingTo = `${intake?.hallName ?? 'Baggage Claim'} carousel`;
        location = `${intake?.hallName ?? 'Baggage Claim'} · Inbound Intake Dock`;
        handler = worker?.roleLabel ?? 'Inbound Claim-Intake Handler';
        break;
      case 'intakeBelt':
        now = `Riding inbound feeder conveyor into ${intake?.hallName ?? 'Baggage Claim'} carousel hood`;
        short = 'Feeding claim carousel';
        headingTo = `${intake?.hallName ?? 'Baggage Claim'} carousel`;
        location = `${intake?.hallName ?? 'Baggage Claim'} · Inbound Feeder Belt`;
        handler = worker?.roleLabel ?? 'Inbound Claim-Intake Handler';
        break;
    }

    return {
      stage: b.stage,
      zone: b.zone,
      hallName: hall.name,
      now,
      short,
      headingTo,
      location,
      handler,
      workerId: b.workerId,
      x: b.x,
      y: b.y,
      h: b.h,
    };
  }

  /** Grounded live inspection card data for any BHS, apron tug or inbound intake worker. */
  inspectWorker(id: string, now = this.now): BaggageWorkerInspection | null {
    const w = this.workersMap.get(id);
    if (!w) return null;
    this.refreshWorkerDescription(w);
    const visit = w.activeVisitId !== null ? this.visitLookup(w.activeVisitId) : undefined;
    let flightSummary: string | null = null;
    if (visit) {
      const r = visit.rotation;
      const airline = AIRLINE_BY_CODE[r.airline]?.name ?? r.airline;
      const to = DESTINATIONS[r.to];
      flightSummary = `${airline} ${r.depFlight} · Gate ${visit.stand || '—'}${to ? ` (${to.city})` : ''}`;
    }
    return {
      id: w.id,
      role: w.role,
      roleLabel: w.roleLabel,
      facilityName: w.facilityName,
      post: w.postLabel,
      shift: shiftWindow(now),
      now: w.now,
      headingTo: w.headingTo,
      location: w.zone === 'apron' ? 'SFO Airside Apron Service Road' : `${w.facilityName} · Apron Level`,
      visitId: w.activeVisitId,
      flightSummary,
      bagIds: [...w.activeBagIds],
      x: w.x,
      y: w.y,
      h: w.h,
    };
  }

  /** Deterministic checksum contribution for simulation repeatability checks. */
  mixChecksum(h: number): number {
    for (const tug of this.tugsList) {
      h ^= (tug.id * 17 + Math.round(tug.x * 2) * 13 + Math.round(tug.y * 2)) | 0;
      h = Math.imul(h, 16777619);
    }
    return (h ^ (this.bagsMap.size * 31)) >>> 0;
  }
}
