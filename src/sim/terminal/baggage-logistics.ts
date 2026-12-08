// Pure deterministic simulation of SFO's physical Baggage Handling System (BHS), live airside
// apron baggage tug-and-cart/ULD logistics, inbound claim-intake docks, and baggage personnel.
// Imports neither three.js nor DOM globals; uses its own forked RNG so existing passenger, road
// and flight-book streams remain bit-identical.

import {
  buildPath3D,
  joinPaths3D,
  samplePath3DInto,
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

export interface TrackedLogisticsBag {
  readonly id: number;
  visitId: number;
  fromVisitId?: number;
  direction: 'outbound' | 'transfer' | 'inbound';
  hallId: BhsHallId;
  stage: LogisticsBagStage;
  /** Visible in which layer: departures (collector/chute), baggage (BHS/trunk/intake), apron (tug cart), arrivals (intake near hood). */
  zone: 'departures' | 'baggage' | 'apron' | 'arrivals' | 'hidden';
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
  makeUpOpensAt: number;
  makeUpClosesAt: number;
  cartJoinedAt: number;
  onScreen: boolean;
  searched: boolean;
  keyed: boolean;
  edsLane: number;
  ebsLane: number;
  ebsSlot: number;
  sorterPath: Path3D | null;
  sorterStartAt: number;
  sorterEndAt: number;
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
  /** Route polylines for outbound/loaded leg and empty return leg. */
  drivePath: Path3D;
  returnPath: Path3D;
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

const CART_HITCH_OFFSET = 3.55;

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
  readonly transferInduct: Path3D;
  readonly edsClear: Path3D[];
  encWorker: BaggageWorker | null;
  scrWorker: BaggageWorker | null;
  etdWorker: BaggageWorker | null;
  makeupWorkers: (BaggageWorker | null)[];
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
  private readonly visitLookup: (visitId: number) => Visit | undefined;
  private readonly areaOfVisit: (visit: Visit) => string;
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
  private readonly nextEbsSlot = new Map<BhsHallId, number>();
  private readonly poseA: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
  private readonly poseB: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
  private readonly cartPt = { x: 0, y: 0, h: 0 };
  private nextTugId = 1;
  private stepTick = 0;
  private now = 0;

  constructor(
    network: BaggageNetwork,
    rng: Rng,
    visitLookup: (visitId: number) => Visit | undefined,
    areaOfVisit: (visit: Visit) => string,
    startTime: number,
  ) {
    this.network = network;
    this.rng = rng;
    this.visitLookup = visitLookup;
    this.areaOfVisit = areaOfVisit;
    this.now = startTime;
    this.seedStaticPersonnel();
  }

  private seedStaticPersonnel(): void {
    // Staff every BHS hall's TSA screening consoles, ETD search table, encoding desk, and 3 make-up piers.
    for (const hall of this.network.halls) {
      const meta: HallMeta = {
        hall,
        transferInduct: joinPaths3D(hall.transferBelt, hall.induction),
        edsClear: hall.edsLanes.map((e) => joinPaths3D(e, hall.mainConnect)),
        encWorker: null,
        scrWorker: null,
        etdWorker: null,
        makeupWorkers: hall.piers.map(() => null),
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
  onCheckinDrop(id: number, visitId: number, placeId: number, server: number, deskAt: number): void {
    const conv = this.network.checkinByPlace.get(placeId);
    const hallId = conv?.hallId ?? this.pierForFlight(visitId, 'T1').hallId;
    const bag = this.ensureBag(id, visitId, 'outbound', hallId);
    // `BaggageRamp.accept` schedules sorting before `onCheckinDrop` runs; bind the bag to its real check-in terminal's BHS hall!
    bag.hallId = hallId;
    bag.checkinPlace = placeId;
    bag.checkinServer = server;
    bag.deskAt = deskAt;
    bag.sortStartAt = deskAt + CONFIG.baggageLogistics.deskBeltSeconds;
    if (bag.sortReadyAt > 0) bag.sortReadyAt = Math.max(bag.sortStartAt + 15, bag.sortReadyAt);
    bag.stage = 'checkinDesk';
    bag.zone = 'departures';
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
    const hallId = existing?.checkinPlace !== undefined && existing.checkinPlace >= 0 ? existing.hallId : pier.hallId;
    const bag = this.ensureBag(id, visitId, input === 'transfer' ? 'transfer' : 'outbound', hallId);
    bag.visitId = visitId;
    if (fromVisitId !== undefined) bag.fromVisitId = fromVisitId;
    bag.onScreen = flags.onScreen;
    bag.searched = flags.searched;
    bag.keyed = flags.keyed;
    bag.makeUpOpensAt = opensAt;
    bag.makeUpClosesAt = closesAt;
    bag.pierIndex = pier.pierIndex;
    bag.wide = this.isWide(visitId);
    if (bag.deskAt < 0) bag.deskAt = enteredAt;
    bag.sortStartAt = bag.checkinPlace >= 0 ? bag.deskAt + CONFIG.baggageLogistics.deskBeltSeconds : enteredAt;
    bag.sortReadyAt = Math.max(bag.sortStartAt + 15, readyAt);
    bag.sorterStartAt = bag.sortStartAt;
    bag.sorterEndAt = bag.sortReadyAt;
    this.wakeBag(bag);
    // Allocate a clean physical EBS slot in case this bag arrives before make-up opens.
    if (bag.ebsSlot < 0) {
      const next = this.nextEbsSlot.get(bag.hallId) ?? 0;
      bag.ebsLane = next % 4;
      bag.ebsSlot = Math.floor(next / 4) % 10;
      this.nextEbsSlot.set(bag.hallId, next + 1);
    }
    this.positionBagAt(bag, this.now, true);
  }

  /** Bag `id` entered its flight's make-up pier cart at `at` in cart slot `slot`. */
  onMakeUpCart(id: number, visitId: number, at: number, slot: number): void {
    const bag = this.bagsMap.get(id);
    if (!bag) return;
    const pier = this.pierForFlight(visitId, bag.hallId);
    // Keep a checked bag in the BHS hall where its check-in chute delivered it; only assign gate hall if unbound.
    if (bag.checkinPlace < 0) bag.hallId = pier.hallId;
    bag.pierIndex = pier.pierIndex;
    bag.cartSlot = slot;
    bag.cartJoinedAt = at;
    bag.stage = 'handlerLift';
    bag.zone = 'baggage';
    this.wakeBag(bag);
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
      const pierObj = hall.piers[pier.pierIndex] ?? hall.piers[0];
      const drivePts = via === 'cart'
        ? [{ x: pierObj.cartSpot.x, y: pierObj.cartSpot.y, h: hall.h }, hall.portal, ...roadPath.pts]
        : [...roadPath.pts];
      if (dock) drivePts.push({ x: dock.x, y: dock.y, h: 0 });
      const drivePath = buildPath3D(drivePts);

      const retRoad = this.network.apron.route(toNode, hall.apronNode);
      const returnPath = buildPath3D([...retRoad.pts, hall.portal, { x: hall.stagingSpot.x, y: hall.stagingSpot.y, h: hall.h }]);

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
        drivePath,
        returnPath,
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
    const drivePath = buildPath3D([...roadPath.pts, hall.portal, { x: hall.transferDock.x, y: hall.transferDock.y, h: hall.h }]);
    const returnPath = buildPath3D([{ x: hall.transferDock.x, y: hall.transferDock.y, h: hall.h }, { x: hall.stagingSpot.x, y: hall.stagingSpot.y, h: hall.h }]);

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
      drivePath,
      returnPath,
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
    if (tug && (Math.abs(tug.startAt - unloadedAt) >= 2 || tug.caseIds.length >= 18 || tug.phase === 'done')) {
      tug = undefined;
    }
    if (!tug && intake) {
      const fromNode = this.network.apron.standNode.get(standId) ?? 0;
      const toNode = intake.apronNode;
      const hall = this.network.hallById.get(hallId) ?? this.network.halls[0];
      const roadPath = this.network.apron.route(fromNode, toNode);
      const dock = this.network.apron.standDock.get(standId);
      const drivePts = dock
        ? [{ x: dock.x, y: dock.y, h: 0 }, ...roadPath.pts, { x: intake.dockSpot.x, y: intake.dockSpot.y, h: intake.dockSpot.h }]
        : [...roadPath.pts, { x: intake.dockSpot.x, y: intake.dockSpot.y, h: intake.dockSpot.h }];
      const drivePath = buildPath3D(drivePts);
      const retRoad = this.network.apron.route(toNode, hall.apronNode);
      const returnPath = buildPath3D([
        { x: intake.dockSpot.x, y: intake.dockSpot.y, h: intake.dockSpot.h },
        ...retRoad.pts,
        hall.portal,
        { x: hall.stagingSpot.x, y: hall.stagingSpot.y, h: hall.h },
      ]);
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
        drivePath,
        returnPath,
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
        b.inActive = true;
        this.activeBags.push(b);
      }
    }
  }

  private ensureBag(id: number, visitId: number, direction: TrackedLogisticsBag['direction'], hallId: BhsHallId): TrackedLogisticsBag {
    let bag = this.bagsMap.get(id);
    if (bag) return bag;
    const hall = this.network.hallById.get(hallId) ?? this.network.halls[0];
    bag = {
      id,
      visitId,
      direction,
      hallId,
      stage: direction === 'inbound' ? 'standUnload' : 'trunkBelt',
      zone: 'baggage',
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
      sortReadyAt: -1,
      makeUpOpensAt: -Infinity,
      makeUpClosesAt: Infinity,
      cartJoinedAt: -1,
      onScreen: false,
      searched: false,
      keyed: false,
      edsLane: this.rng.int(3),
      ebsLane: 0,
      ebsSlot: -1,
      sorterPath: null,
      sorterStartAt: -1,
      sorterEndAt: -1,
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
  }

  // ---- Step simulation forward cleanly -------------------------------------------------------

  step(now: number): void {
    this.now = now;
    this.stepTick += 1;
    const checkRetire = (this.stepTick & 63) === 0;

    // 1. Update all active apron baggage tug trains (preserving px/py/ph/pheading for alpha interpolation).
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

      this.updateTugPose(tug, now);

      const driver = this.workersMap.get(tug.driverId);
      if (driver) {
        driver.px = driver.x;
        driver.py = driver.y;
        driver.ph = driver.h;
        driver.pheading = driver.heading;
        // Seat driver cleanly inside the tug's glass cab behind the steering wheel (0.38 m aft of cab center).
        driver.x = tug.x - Math.cos(tug.heading) * 0.38;
        driver.y = tug.y - Math.sin(tug.heading) * 0.38;
        driver.h = tug.h + 0.36;
        driver.heading = tug.heading;
        driver.action = 'sit';
        driver.activeBagIds = tug.phase === 'returning' ? [] : tug.caseIds;
      }

      if (tug.phase === 'done') {
        this.tugsList.splice(i, 1);
        this.tugsById.delete(tug.id);
        this.workersMap.delete(tug.driverId);
        if (tug.kind === 'inbound') {
          const k = `${tug.visitId}:${tug.carousel}`;
          if (this.inboundTugIndex.get(k) === tug) this.inboundTugIndex.delete(k);
        }
      }
    }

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

      const alive = this.positionBagAt(bag, now, false, checkRetire);
      if (!alive) {
        bag.inActive = false;
        this.bagsMap.delete(bag.id);
      } else if (bag.nextWakeAt > now) {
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
    active.length = write;

    // 4. Animate static BHS & intake workers based on the real bags they are handling right now.
    this.updateStaticWorkers(now);
  }

  private setTugAlong(tug: ApronTugTrip, path: Path3D, dist: number): void {
    const cab = this.poseA;
    const cart = this.poseB;
    const clamped = Math.max(0, Math.min(path.length, dist));
    tug.dist = clamped;
    samplePath3DInto(path, clamped, cab);
    tug.x = cab.x;
    tug.y = cab.y;
    tug.h = cab.h;
    tug.heading = cab.heading;
    if (clamped >= CART_HITCH_OFFSET) {
      samplePath3DInto(path, clamped - CART_HITCH_OFFSET, cart);
      tug.cartX = cart.x;
      tug.cartY = cart.y;
      tug.cartH = cart.h;
      tug.cartHeading = cart.heading;
    } else {
      tug.cartX = cab.x - Math.cos(cab.heading) * CART_HITCH_OFFSET;
      tug.cartY = cab.y - Math.sin(cab.heading) * CART_HITCH_OFFSET;
      tug.cartH = cab.h;
      tug.cartHeading = cab.heading;
    }
  }

  private updateTugPose(tug: ApronTugTrip, now: number): void {
    if (tug.kind === 'inbound') {
      if (now < tug.workStartAt) {
        tug.phase = 'approach';
        const approachDur = CONFIG.baggageLogistics.inboundApproachSeconds;
        const frac = Math.max(0, Math.min(1, 1 - (tug.workStartAt - now) / approachDur));
        // Drive backward from returnPath end toward stand dock.
        this.setTugAlong(tug, tug.returnPath, (1 - frac) * tug.returnPath.length);
        tug.heading += Math.PI;
        tug.cartHeading += Math.PI;
      } else if (now < tug.workEndAt) {
        if (tug.phase !== 'atStandWork') {
          tug.phase = 'atStandWork';
          this.setTugAlong(tug, tug.drivePath, 0);
        }
      } else if (now < tug.arriveAt) {
        tug.phase = 'driving';
        const frac = (now - tug.startAt) / Math.max(1, tug.arriveAt - tug.startAt);
        this.setTugAlong(tug, tug.drivePath, frac * tug.drivePath.length);
      } else if (now < tug.returnStartAt) {
        if (tug.phase !== 'unloadingAtDock') {
          tug.phase = 'unloadingAtDock';
          this.setTugAlong(tug, tug.drivePath, tug.drivePath.length);
        }
      } else if (now < tug.returnEndAt) {
        tug.phase = 'returning';
        const frac = (now - tug.returnStartAt) / Math.max(1, tug.returnEndAt - tug.returnStartAt);
        this.setTugAlong(tug, tug.returnPath, frac * tug.returnPath.length);
      } else {
        tug.phase = 'done';
      }
      return;
    }

    if (tug.kind === 'sortedTransfer') {
      if (now < tug.arriveAt) {
        tug.phase = 'driving';
        const frac = (now - tug.startAt) / Math.max(1, tug.arriveAt - tug.startAt);
        this.setTugAlong(tug, tug.drivePath, frac * tug.drivePath.length);
      } else if (now < tug.returnStartAt) {
        if (tug.phase !== 'unloadingAtDock') {
          tug.phase = 'unloadingAtDock';
          this.setTugAlong(tug, tug.drivePath, tug.drivePath.length);
        }
      } else if (now < tug.returnEndAt) {
        tug.phase = 'returning';
        const frac = (now - tug.returnStartAt) / Math.max(1, tug.returnEndAt - tug.returnStartAt);
        this.setTugAlong(tug, tug.returnPath, frac * tug.returnPath.length);
      } else {
        tug.phase = 'done';
      }
      return;
    }

    // Outbound or hot tail-to-tail transfer tug.
    if (now < tug.arriveAt) {
      tug.phase = 'driving';
      const frac = (now - tug.startAt) / Math.max(1, tug.arriveAt - tug.startAt);
      this.setTugAlong(tug, tug.drivePath, frac * tug.drivePath.length);
    } else if (now < tug.workStartAt) {
      if (tug.phase !== 'waitingAtStand') {
        tug.phase = 'waitingAtStand';
        this.setTugAlong(tug, tug.drivePath, tug.drivePath.length);
      }
      // Clean up abandoned outbound tug if its flight already pushed back or was cancelled.
      const v = this.visitLookup(tug.visitId);
      if (!v || v.outboundCancelled || Number.isFinite(v.offBlockAt)) {
        tug.returnStartAt = now;
        tug.returnEndAt = now + CONFIG.baggageLogistics.emptyReturnSeconds;
        tug.workStartAt = now;
        tug.workEndAt = now;
      }
    } else if (now < tug.workEndAt) {
      if (tug.phase !== 'atStandWork') {
        tug.phase = 'atStandWork';
        this.setTugAlong(tug, tug.drivePath, tug.drivePath.length);
      }
    } else if (now < tug.returnEndAt) {
      tug.phase = 'returning';
      const frac = (now - tug.returnStartAt) / Math.max(1, tug.returnEndAt - tug.returnStartAt);
      this.setTugAlong(tug, tug.returnPath, frac * tug.returnPath.length);
    } else {
      tug.phase = 'done';
    }
  }

  private describeTugDriver(driver: BaggageWorker, tug: ApronTugTrip): void {
    const hall = this.network.hallById.get(tug.hallId) ?? this.network.halls[0];
    const visit = this.visitLookup(tug.visitId);
    const flight = visit ? (tug.kind === 'inbound' ? visit.rotation.arrFlight : visit.rotation.depFlight) : '';
    const stand = tug.standId ? `Gate ${tug.standId}` : 'aircraft stand';
    const intake = tug.carousel >= 0 ? this.network.claimIntakes[tug.carousel] : undefined;
    if (tug.phase === 'approach') {
      driver.now = `Driving empty cart train to ${stand} for arriving ${flight}`;
      driver.headingTo = stand;
    } else if (tug.phase === 'driving') {
      if (tug.kind === 'inbound') {
        driver.now = `Hauling ${tug.caseIds.length} arriving bags from ${stand} to ${intake?.hallName ?? 'Baggage Claim'} dock`;
        driver.headingTo = `${intake?.hallName ?? 'Baggage Claim'} Inbound Dock`;
      } else if (tug.kind === 'tailToTail') {
        driver.now = `Driving hot transfer (${tug.caseIds.length} bags) across apron to ${stand}`;
        driver.headingTo = `${stand} (${flight})`;
      } else if (tug.kind === 'sortedTransfer') {
        driver.now = `Hauling ${tug.caseIds.length} transfer bags from ${stand} to ${hall.name}`;
        driver.headingTo = `${hall.name} transfer dock`;
      } else {
        driver.now = `Hauling ${tug.caseIds.length} outbound bags (${tug.wide ? 'ULD dolly' : 'baggage cart'}) to ${stand}`;
        driver.headingTo = `${stand} (${flight})`;
      }
    } else if (tug.phase === 'waitingAtStand') {
      driver.now = `Staged at ${stand} awaiting cargo hold loading for ${flight}`;
      driver.headingTo = stand;
    } else if (tug.phase === 'atStandWork') {
      driver.now = tug.kind === 'inbound'
        ? `At ${stand} receiving unloaded bags from ${flight}`
        : `At ${stand} while ramp crew loads ${flight}`;
      driver.headingTo = stand;
    } else if (tug.phase === 'unloadingAtDock') {
      driver.now = `Parked at ${intake?.hallName ?? hall.name} dock while handlers unload cart`;
      driver.headingTo = `${intake?.hallName ?? hall.name} Inbound Dock`;
    } else {
      driver.now = `Driving empty baggage cart train back to ${hall.name}`;
      driver.headingTo = `${hall.name} staging bay`;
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

    // ---- Inbound arrival lifecycle (aircraft unload -> apron tug -> intake handler -> intake belt -> claim carousel) ----
    if (bag.direction === 'inbound') {
      if (now >= bag.claimFedAt) {
        bag.stage = 'claimHandedOff';
        bag.zone = 'hidden';
        bag.nextWakeAt = bag.claimFedAt + 2;
        return now < bag.claimFedAt + 2;
      }
      const intake = this.network.claimIntakes[bag.carousel];
      const intakeWorker = this.intakeWorkers[bag.carousel] ?? null;
      const intakeWorkerId = intakeWorker?.id ?? null;
      if (now < bag.unloadEndAt) {
        bag.stage = 'standUnload';
        bag.zone = 'hidden'; // Drawn directly by GseLayer on the aircraft's belt loader / k-loader!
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
          if (tug.phase !== 'driving') bag.nextWakeAt = Math.min(bag.dockArriveAt, now + 5);
        }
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
          if (!init && bag.stage === 'intakeUnload' && bag.workerId === intakeWorkerId) {
            this.noteWorkerObj(intakeWorker, bag.id, bag.visitId);
            return true;
          }
          bag.stage = 'intakeUnload';
          bag.zone = 'baggage';
          bag.workerId = intakeWorkerId;
          worldOnCartInto(intake.dockSpot.x, intake.dockSpot.y, intake.dockSpot.h, intake.dockSpot.heading, Math.max(0, bag.cartSlot), cartPt);
          this.snapBag(bag, cartPt.x, cartPt.y, cartPt.h, intake.dockSpot.heading, 0, init);
          this.noteWorkerObj(intakeWorker, bag.id, bag.visitId);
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
        // Near the feed hood (last 25% of feeder) make it visible in BOTH Arrivals and Baggage cutaways!
        const frac = Math.max(0, Math.min(1, (now - beltStart) / Math.max(1, targetFeed - beltStart)));
        bag.zone = frac >= 0.72 ? 'arrivals' : 'baggage';
        bag.workerId = intakeWorkerId;
        samplePath3DInto(intake.feeder, frac * intake.feeder.length, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        if (frac >= 1) bag.nextWakeAt = Math.min(targetFeed + 600, now + 15);
        return now < targetFeed + 600;
      }
      return now < bag.claimReadyAt + 900;
    }

    // ---- Outbound & transfer lifecycle ----
    if (now >= bag.loadEndAt) {
      const visit = this.visitLookup(bag.visitId);
      if (visit?.outboundCancelled || (visit && Number.isFinite(visit.offBlockAt))) return false;
      bag.stage = 'stowed';
      bag.zone = 'hidden';
      bag.workerId = null;
      bag.nextWakeAt = now + 60;
      return true;
    }
    if (now >= bag.loadStartAt) {
      bag.stage = 'standLoad';
      bag.zone = 'hidden'; // Drawn directly by GseLayer moving up the belt loader / k-loader into the aircraft hold!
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
          if (tug.phase === 'waitingAtStand') bag.nextWakeAt = Math.min(tug.workStartAt, now + 15);
          return true;
        }
      }
    }

    // Stage 1: First 6 s on check-in desk scale & rear transverse belt (drawn by CheckinBelt in interiors.ts!).
    if (bag.checkinPlace >= 0 && now < bag.sortStartAt) {
      bag.stage = 'checkinDesk';
      bag.zone = 'hidden'; // Drawn by CheckinBelt in interiors.ts with zero duplicate!
      bag.workerId = null;
      bag.nextWakeAt = bag.sortStartAt;
      return true;
    }

    const meta = this.hallMeta.get(bag.hallId) ?? this.hallMeta.get(this.network.halls[0].id)!;
    const hall = meta.hall;

    // Stage 2: Check-in collector belt -> glass decline chute -> trunk -> BHS induction -> ATR -> CTX EDS -> TSA screen/search/encode.
    if (bag.sortReadyAt > 0 && now < bag.sortReadyAt) {
      const totalDur = Math.max(1, bag.sortReadyAt - bag.sortStartAt);
      const elapsed = Math.max(0, now - bag.sortStartAt);
      const conv = bag.checkinPlace >= 0 ? this.network.checkinByPlace.get(bag.checkinPlace) : undefined;
      const collectorLen = conv ? Math.max(0, conv.collector.length - (conv.serverOffsets[bag.checkinServer] ?? 0)) : 0;
      const chuteLen = conv ? conv.chute.length : 0;
      const trunkLen = conv ? conv.trunk.length : 0;
      const speed = CONFIG.baggageLogistics.conveyorSpeed;

      // Exact real-speed travel along collector + chute first so the bag moves smoothly past desks and down the chute!
      const collectorDur = collectorLen / speed;
      const chuteDur = chuteLen / speed;
      const trunkDur = trunkLen / speed;
      const preBhsDur = Math.min(totalDur * 0.45, collectorDur + chuteDur + trunkDur);
      const scalePre = preBhsDur / Math.max(1e-4, collectorDur + chuteDur + trunkDur);

      if (conv && elapsed < collectorDur * scalePre) {
        bag.stage = 'checkinCollector';
        bag.zone = 'departures';
        bag.workerId = null;
        const startOff = conv.serverOffsets[bag.checkinServer] ?? 0;
        const dist = startOff + (elapsed / Math.max(1e-4, collectorDur * scalePre)) * collectorLen;
        samplePath3DInto(conv.collector, dist, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        return true;
      }
      if (conv && elapsed < (collectorDur + chuteDur) * scalePre) {
        bag.stage = 'dropChute';
        const frac = (elapsed - collectorDur * scalePre) / Math.max(1e-4, chuteDur * scalePre);
        // Visible in Departures near top of chute, and in Baggage all the way down!
        bag.zone = frac < 0.45 ? 'departures' : 'baggage';
        bag.workerId = null;
        samplePath3DInto(conv.chute, frac * conv.chute.length, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        return true;
      }
      if (conv && elapsed < preBhsDur) {
        bag.stage = 'trunkBelt';
        bag.zone = 'baggage';
        bag.workerId = null;
        const frac = (elapsed - (collectorDur + chuteDur) * scalePre) / Math.max(1e-4, trunkDur * scalePre);
        samplePath3DInto(conv.trunk, frac * conv.trunk.length, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        return true;
      }

      // Inside the BHS hall: induction -> ATR -> (manual encode) -> EDS CTX scanner -> (TSA screen) -> (TSA manual ETD search).
      const bhsElapsed = Math.max(0, elapsed - preBhsDur);
      const bhsDur = Math.max(1, totalDur - preBhsDur);
      const u = Math.max(0, Math.min(1, bhsElapsed / bhsDur));
      bag.zone = 'baggage';

      if (u < 0.14) {
        bag.stage = bag.direction === 'transfer' ? 'transferBelt' : 'atrPortal';
        bag.workerId = null;
        const path = bag.direction === 'transfer' ? meta.transferInduct : hall.induction;
        samplePath3DInto(path, (u / 0.14) * path.length, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
      } else if (bag.keyed && u < 0.34) {
        bag.stage = 'manualEncode';
        bag.workerId = meta.encWorker?.id ?? null;
        const f = (u - 0.14) / 0.20;
        samplePath3DInto(hall.encodeSpur, f * hall.encodeSpur.length, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        this.noteWorkerObj(meta.encWorker, bag.id, bag.visitId);
      } else if (u < (bag.onScreen || bag.searched ? 0.50 : 0.82)) {
        bag.stage = 'edsScanner';
        bag.workerId = null;
        const startU = bag.keyed ? 0.34 : 0.14;
        const endU = bag.onScreen || bag.searched ? 0.50 : 0.82;
        const f = (u - startU) / Math.max(0.01, endU - startU);
        const laneIdx = bag.edsLane % hall.edsLanes.length;
        const path = bag.onScreen || bag.searched ? hall.edsLanes[laneIdx] : meta.edsClear[laneIdx];
        samplePath3DInto(path, f * path.length, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
      } else if (bag.searched) {
        if (u < 0.66) {
          bag.stage = 'tsaScreen';
          bag.workerId = meta.scrWorker?.id ?? null;
          samplePath3DInto(hall.tsaScreenSpur, ((u - 0.50) / 0.16) * hall.tsaScreenSpur.length, pose);
          this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
          this.noteWorkerObj(meta.scrWorker, bag.id, bag.visitId);
        } else {
          bag.stage = 'tsaSearch';
          bag.workerId = meta.etdWorker?.id ?? null;
          const f = (u - 0.66) / 0.34;
          samplePath3DInto(hall.tsaSearchSpur, f * hall.tsaSearchSpur.length, pose);
          this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
          this.noteWorkerObj(meta.etdWorker, bag.id, bag.visitId);
        }
      } else if (bag.onScreen) {
        bag.stage = 'tsaScreen';
        bag.workerId = meta.scrWorker?.id ?? null;
        samplePath3DInto(hall.tsaScreenSpur, ((u - 0.50) / 0.50) * hall.tsaScreenSpur.length, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        this.noteWorkerObj(meta.scrWorker, bag.id, bag.visitId);
      } else {
        bag.stage = 'sorterLoop';
        bag.workerId = null;
        const f = (u - 0.82) / 0.18;
        samplePath3DInto(hall.sorterLoop, f * hall.sorterLoop.length, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
      }
      return true;
    }

    // Stage 3: Early Bag Store (EBS) — physically queued in ordered rack lanes until make-up opens!
    if (now < bag.makeUpOpensAt) {
      bag.stage = 'earlyStore';
      bag.zone = 'baggage';
      bag.workerId = null;
      const lane = hall.ebsLanes[bag.ebsLane % hall.ebsLanes.length];
      const slotDist = Math.min(lane.length - 1.5, 2.0 + (Math.max(0, bag.ebsSlot) % 9) * 0.72);
      samplePath3DInto(lane, slotDist, pose);
      this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
      bag.nextWakeAt = bag.makeUpOpensAt;
      return true;
    }

    // Stage 4: Flight Make-Up Pier -> Make-Up Handler lifts bag onto staged baggage cart / ULD dolly!
    const pierIdx = bag.pierIndex % hall.piers.length;
    const pier = hall.piers[pierIdx];
    const handler = meta.makeupWorkers[pierIdx] ?? null;
    const handlerId = handler?.id ?? null;
    bag.zone = 'baggage';
    bag.workerId = handlerId;

    if (bag.cartJoinedAt >= 0) {
      const liftDur = CONFIG.baggageLogistics.handlerLiftSeconds;
      const age = now - bag.cartJoinedAt;
      if (age < 4.5) {
        // Approaching the handler along the make-up pier belt.
        bag.stage = 'makeUpBelt';
        const f = Math.max(0, Math.min(1, age / 4.5));
        samplePath3DInto(pier.belt, f * pier.belt.length * 0.5, pose);
        this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
        this.noteWorkerObj(handler, bag.id, bag.visitId);
        return true;
      } else if (age < 4.5 + liftDur) {
        // Actively lifted by the make-up baggage handler from beltPickPoint onto cartDropPoint!
        bag.stage = 'handlerLift';
        const f = (age - 4.5) / liftDur;
        worldOnCartInto(pier.cartSpot.x, pier.cartSpot.y, pier.cartSpot.h, pier.cartSpot.heading, Math.max(0, bag.cartSlot), cartPt);
        const arc = Math.sin(f * Math.PI) * 0.42;
        this.snapBag(
          bag,
          lerp(pier.beltPickPoint.x, cartPt.x, f),
          lerp(pier.beltPickPoint.y, cartPt.y, f),
          lerp(pier.beltPickPoint.h, cartPt.h, f) + arc,
          pier.handlerSpot.heading,
          0,
          init,
        );
        this.noteWorkerObj(handler, bag.id, bag.visitId);
        return true;
      } else {
        // Stacked neatly on the staged cart in the make-up bay awaiting cart dispatch!
        bag.stage = 'makeUpCart';
        worldOnCartInto(pier.cartSpot.x, pier.cartSpot.y, pier.cartSpot.h, pier.cartSpot.heading, Math.max(0, bag.cartSlot), cartPt);
        this.snapBag(bag, cartPt.x, cartPt.y, cartPt.h, pier.cartSpot.heading, 0, init);
        const visit = this.visitLookup(bag.visitId);
        if (visit && (visit.outboundCancelled || Number.isFinite(visit.offBlockAt))) return false;
        bag.nextWakeAt = now + 30;
        return true;
      }
    }

    // Circling the make-up pier belt awaiting slot assignment.
    bag.stage = 'makeUpBelt';
    const loopPos = ((now * 0.9 + (bag.id % 19) * 1.1) % Math.max(1, pier.belt.length));
    samplePath3DInto(pier.belt, loopPos, pose);
    this.snapBag(bag, pose.x, pose.y, pose.h, pose.heading, pose.pitch, init);
    this.noteWorkerObj(handler, bag.id, bag.visitId);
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

  tugs(): readonly ApronTugTrip[] {
    return this.tugsList;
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
        now = `Buffered in ${hall.name} Early Bag Store (Lane ${b.ebsLane + 1}) awaiting make-up`;
        short = 'Early Bag Store';
        headingTo = `${hall.name} · ${pier.label} (opens ${formatClock(secondsOfDay(b.makeUpOpensAt))})`;
        location = `${hall.name} · Early Bag Store`;
        break;
      case 'sorterLoop':
        now = `Riding high-speed tilt-tray sorter loop in ${hall.name}`;
        short = 'BHS sorter loop';
        headingTo = `${hall.name} · ${pier.label}`;
        location = `${hall.name} · Tilt-Tray Sorter`;
        break;
      case 'makeUpBelt':
        now = `Circling ${hall.name} ${pier.label} for ${visit?.rotation.depFlight ?? 'flight'} (${stand})`;
        short = `At ${pier.label}`;
        headingTo = `Staged baggage cart → ${stand}`;
        location = `${hall.name} · ${pier.label}`;
        handler = worker?.roleLabel ?? 'BHS Make-Up Baggage Handler';
        break;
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
