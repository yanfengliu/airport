// True-to-SFO Baggage Handling System (BHS) spatial layout and connected airside apron service
// road network. Shared by the deterministic simulation, 3D renderer and automated tests — imports
// neither three.js nor DOM globals.
//
// Builds from the real SFO layout, terminal plan and fittings:
// - Five apron-level (h = 0.6 m) BHS screening & flight make-up halls sited strictly inside each
//   SFO terminal building's unobstructed back-of-house footprint (Harvey Milk Terminal 1,
//   Terminal 2, Terminal 3, International Terminal A, International Terminal G), clear of public
//   Arrivals walkable halls and all road paving, fronting SFO's real OSM airside service roads.
// - Continuous rear collector belts behind all 26 check-in desk rows, glass-walled decline chutes
//   and trunk conveyors into each terminal's BHS hall (zero gap after CheckinBelt's 6 s run).
// - Back-of-house inbound claim-intake docks and feeder conveyors directly meeting every Baggage
//   Claim carousel's feed hood (rising from Level 1 to Level 2 for International claim halls).
// - A fully connected SFO airside apron service-road graph built directly from SFO's real OSM
//   `cls === 'airside'` road edges, bridged cleanly to every BHS portal, inbound dock and stand.

import { claimBeltPoint } from './claim-belt.ts';
import { hypot, pointInFlatRing } from './geo.ts';
import type { Layout, PolygonData } from './layout.ts';
import { pavingOf } from './paving.ts';
import type { Carousel } from '../sim/terminal/fittings.ts';
import { DESK_FROM_PASSENGER } from '../sim/terminal/fittings.ts';
import { FLOOR, type TerminalPlan } from '../sim/terminal/plan.ts';
import type { ServiceQueue } from '../sim/terminal/queue.ts';

/** 3D polyline point in airport metres: x east, y north, h height above ground. */
export interface Pt3 {
  x: number;
  y: number;
  h: number;
}

/** A 3D conveyor or road polyline with precomputed cumulative lengths and segment trig for O(log N) trig-free sampling. */
export interface Path3D {
  pts: Pt3[];
  cum: number[];
  length: number;
  segHeading?: Float64Array;
  segPitch?: Float64Array;
  segCos?: Float64Array;
  segSin?: Float64Array;
  segInvLen?: Float64Array;
  /**
   * For each stretch of `segStep` metres from the start, the first segment that ends at or beyond
   * where the stretch begins: where `samplePath3DInto` begins to look for the segment a distance
   * is on, which it found by halving the whole path every time until 9 December, when sampling
   * paths was a fiftieth of a day of people. test/sample-path.test.ts holds the two the same.
   */
  segAt?: Int32Array;
  segStep?: number;
}

export interface SampledPose {
  x: number;
  y: number;
  h: number;
  heading: number;
  pitch: number;
  cosH?: number;
  sinH?: number;
}

export type BhsHallId = 'T1' | 'T2' | 'T3' | 'INTL_A' | 'INTL_G';

/** The early store in hall coordinates. Five bays must fit between
 * the rack's diagonal braces at 1.82 m on either side of its centre.
 * Levels are the roller crowns and the deck resting on the upper beams. */
export const EARLY_STORE = {
  u: 7, v: -7, lanes: 4, frameOffset: 1.6, lanePitch: 1.2, depth: 5, pitch: 0.70,
  entry: 3, exit: 9.95, sorter: -2,
  // Case centre at the covered handoff to the remote early store.
  deep: -10.55,
  roller: 0.80, beam: 1.68, deck: 1.71,
} as const;

/** Accumulation spurs in the centre of the sorter. One place per
 * case that cannot go to make-up until it gets a new assignment. */
export const EXCEPTION_LANE = { places: 8, pitch: 0.80, setback: 0.40 } as const;

export function storeBayOffset(bay: number): number {
  // Fill from the outfeed. The first case of a batch comes out first.
  return ((EARLY_STORE.depth - 1) / 2 - bay) * EARLY_STORE.pitch;
}

export function storeLane(lane: number): number {
  // Two belts per frame. The outer rails must pass inside its uprights.
  const frame = lane < 2 ? -EARLY_STORE.frameOffset : EARLY_STORE.frameOffset;
  return EARLY_STORE.v + frame + (lane % 2 - 0.5) * EARLY_STORE.lanePitch;
}

/** A rectangular piece of equipment inside a BHS hall in world coordinates. */
export interface BhsBox {
  kind: 'eds' | 'atr' | 'tsaConsole' | 'etdBench' | 'encodeDesk' | 'ebsRack' | 'pierIsland' | 'cartBay' | 'intakeDock';
  x: number;
  y: number;
  h: number;
  heading: number;
  length: number;
  width: number;
  height: number;
  label: string;
}

/** One flight make-up pier inside a BHS hall with its carousel loop, cart bays and handler posts. */
export interface MakeUpPier {
  index: number;
  label: string;
  center: Pt3;
  heading: number;
  /** Distance around the sorter to the transfer table and its one-way spur. */
  sorterD: number;
  feed: Path3D;
  /** Closed circulation only. Start at the feed, pick up halfway around. */
  belt: Path3D;
  /** World pose where the staged baggage cart / ULD dolly parks beside this pier. */
  cartSpot: { x: number; y: number; h: number; heading: number };
  /** World pose where the hitched tug stands ahead of the staged cart. */
  tugSpot: { x: number; y: number; h: number; heading: number };
  /** Standing post for the make-up baggage handler beside the pier & cart. */
  handlerSpot: { x: number; y: number; h: number; heading: number };
  /** Point on the belt where the make-up handler lifts bags off. */
  beltPickPoint: Pt3;
  /** Point on the cart bed where the make-up handler stacks bags. */
  cartDropPoint: Pt3;
}

/** Fixed workstation inside a BHS hall for TSA officers or manual encoding clerks. */
export interface BhsWorkstation {
  role: 'tsa_screener' | 'tsa_search' | 'encoder';
  label: string;
  x: number;
  y: number;
  h: number;
  heading: number;
  /** World point where inspected/encoded bags dwell beside this officer/clerk. */
  bagSpot: Pt3;
}

/** One real SFO apron-level Baggage Handling System (BHS) screening & make-up hall. */
export interface BhsHall {
  id: BhsHallId;
  name: string;
  buildingName: string;
  /** World center, ground elevation (0.6 m) and long-axis heading of the 44 m × 22 m hall. */
  x: number;
  y: number;
  h: number;
  heading: number;
  halfL: number;
  halfW: number;
  /** Main internal conveyor paths inside the hall. */
  induction: Path3D;
  edsLanes: Path3D[];
  mainConnect: Path3D;
  tsaScreenSpur: Path3D;
  tsaSearchSpur: Path3D;
  encodeSpur: Path3D;
  ebsLanes: Path3D[];
  sorterLoop: Path3D;
  holdBelts: { sorterD: number; belt: Path3D }[];
  /** Three flight make-up piers inside this hall. */
  piers: MakeUpPier[];
  /** TSA screening, TSA ETD search, and manual encoding workstations. */
  stations: BhsWorkstation[];
  /** Equipment boxes for static rendering and non-overlap testing. */
  equipment: BhsBox[];
  /** Apron-side portal point where tugs exit/enter onto the airside road network. */
  portal: Pt3;
  /** Node index in `ApronRoadGraph` for this hall's tug dispatch portal. */
  apronNode: number;
  /** Inbound transfer induction belt (for sorted transfers brought from arriving aircraft). */
  transferDock: { x: number; y: number; h: number; heading: number };
  transferBelt: Path3D;
  /** Staging yard spot where idle tugs return after stand deliveries. */
  stagingSpot: { x: number; y: number; h: number; heading: number };
}

/** Continuous rear collector belt, decline chute and trunk conveyor for one check-in desk row. */
export interface CheckinConveyor {
  placeId: number;
  placeName: string;
  hallId: BhsHallId;
  floorH: number;
  heading: number;
  /** Exact desk exit coordinates (at CheckinBelt age = 6 s) for every server index in this row. */
  serverExits: Pt3[];
  /** Offset distance along `collector` where each server's bag enters the rear collector belt. */
  serverOffsets: number[];
  /** Continuous rear collector belt along the back of the check-in desk row (Departures level). */
  collector: Path3D;
  /** Glass-walled decline chute dropping from Departures down to trunk height. */
  chute: Path3D;
  /** Trunk conveyor carrying bags from the bottom of the chute to the BHS hall induction belt. */
  trunk: Path3D;
}

/** Back-of-house inbound intake dock and feeder conveyor feeding one public Baggage Claim carousel. */
export interface ClaimIntake {
  carousel: number;
  placeId: number;
  hallName: string;
  bhsHallId: BhsHallId;
  /** Apron-side dock point where inbound tug carts park to be unloaded. */
  dockSpot: { x: number; y: number; h: number; heading: number };
  /** Standing spot for the inbound baggage handler unloading carts onto the feeder conveyor. */
  handlerSpot: { x: number; y: number; h: number; heading: number };
  /** Apron graph node closest to this intake dock. */
  apronNode: number;
  /** Feeder conveyor polyline from the intake dock straight into the carousel's `claimFeed` hood. */
  feeder: Path3D;
}

export interface ApronNode {
  id: number;
  x: number;
  y: number;
  /** True if derived directly from an OSM airside road node; false for synthetic connector spurs. */
  osm: boolean;
}

export interface ApronEdge {
  a: number;
  b: number;
  pts: Pt3[];
  length: number;
  osm: boolean;
}

/** Connected SFO airside apron service-road routing graph built from OSM `airside` edges. */
export interface ApronRoadGraph {
  nodes: ApronNode[];
  edges: ApronEdge[];
  /** Node index per aircraft stand id (`stand.id` -> node). */
  standNode: Map<string, number>;
  /** Exact stand cargo-hold apron handoff pose (+4 m ahead of cart spot) per stand id. */
  standDock: Map<string, { x: number; y: number; h: number; heading: number }>;
  /** Shortest 3D driving polyline from `fromNode` to `toNode` (cached). */
  route(fromNode: number, toNode: number): Path3D;
}

export interface BaggageNetwork {
  halls: BhsHall[];
  hallById: Map<BhsHallId, BhsHall>;
  /** Check-in place id -> continuous collector, chute & trunk conveyor. */
  checkinByPlace: Map<number, CheckinConveyor>;
  checkins: CheckinConveyor[];
  /** Carousel index -> back-of-house inbound intake dock & feeder conveyor. */
  claimIntakes: ClaimIntake[];
  /** Boarding area letter (A..G) -> owning BHS hall id. */
  hallForArea(area: string): BhsHallId;
  /** Check-in place id -> owning BHS hall id. */
  hallForCheckin(placeId: number): BhsHallId;
  /** Connected SFO airside apron service-road network. */
  apron: ApronRoadGraph;
}

/** Build a Path3D with cumulative lengths and precomputed segment headings/pitches from an array of 3D points. */
export function buildPath3D(raw: readonly Pt3[]): Path3D {
  const pts: Pt3[] = [];
  for (const p of raw) {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y, p.h - prev.h) > 1e-4) pts.push({ x: p.x, y: p.y, h: p.h });
  }
  if (pts.length === 0) return { pts: [{ x: 0, y: 0, h: 0 }], cum: [0], length: 0 };
  const n = pts.length;
  const cum = [0];
  const segHeading = new Float64Array(Math.max(1, n - 1));
  const segPitch = new Float64Array(Math.max(1, n - 1));
  const segCos = new Float64Array(Math.max(1, n - 1));
  const segSin = new Float64Array(Math.max(1, n - 1));
  const segInvLen = new Float64Array(Math.max(1, n - 1));
  let total = 0;
  for (let i = 1; i < n; i += 1) {
    const a = pts[i - 1], b = pts[i];
    const dx = b.x - a.x, dy = b.y - a.y, dh = b.h - a.h;
    const segLen = Math.hypot(dx, dy, dh);
    const horiz = hypot(dx, dy);
    total += segLen;
    cum.push(total);
    segInvLen[i - 1] = segLen > 1e-6 ? 1 / segLen : 0;
    if (horiz > 1e-5) {
      segHeading[i - 1] = Math.atan2(dy, dx);
      segPitch[i - 1] = Math.atan2(dh, horiz);
      segCos[i - 1] = dx / horiz;
      segSin[i - 1] = dy / horiz;
    } else {
      segHeading[i - 1] = 0;
      segPitch[i - 1] = 0;
      segCos[i - 1] = 1;
      segSin[i - 1] = 0;
    }
  }
  // As many stretches as segments, each as long as the segments are on average.
  const segStep = total / (n - 1);
  const segAt = new Int32Array(n);
  for (let b = 0, i = 0; b < n; b += 1) {
    while (i < n - 2 && cum[i + 1] < b * segStep) i += 1;
    segAt[b] = i;
  }
  return { pts, cum, length: total, segHeading, segPitch, segCos, segSin, segInvLen, segAt, segStep };
}

/** Sample world position, heading (radians from east) and slope pitch along a Path3D at `dist` metres into `out` (zero allocations, zero trig). */
export function samplePath3DInto(path: Path3D, dist: number, out: SampledPose): void {
  const { pts, cum, length, segHeading, segPitch, segCos, segSin, segInvLen } = path;
  if (pts.length < 2 || length <= 1e-6) {
    out.x = pts[0].x;
    out.y = pts[0].y;
    out.h = pts[0].h;
    out.heading = 0;
    out.pitch = 0;
    out.cosH = 1;
    out.sinH = 0;
    return;
  }
  const d = dist <= 0 ? 0 : dist >= length ? length : dist;
  // The segment it is on: the first that ends at or beyond `d`, or the last. Found by halving,
  // between where the table says the stretch `d` is in begins and where the next one does; a
  // stretch where belts curve holds many short segments, which were walked one by one on 9 December.
  const last = pts.length - 2;
  let lo = 0;
  let hi = last;
  const { segAt, segStep } = path;
  if (segAt && segStep !== undefined && segStep > 0) {
    const b = (d / segStep) | 0;
    if (b < segAt.length) {
      lo = segAt[b];
      if (b + 1 < segAt.length) hi = segAt[b + 1];
    }
    // Where rounding has put `d` just outside the stretch, out to where it is inside.
    while (lo > 0 && cum[lo] >= d) lo -= 1;
    while (hi < last && cum[hi + 1] < d) hi += 1;
  }
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid + 1] < d) lo = mid + 1;
    else hi = mid;
  }
  const tRaw = segInvLen ? (d - cum[lo]) * segInvLen[lo] : (d - cum[lo]) / Math.max(1e-6, cum[lo + 1] - cum[lo]);
  const t = tRaw <= 0 ? 0 : tRaw >= 1 ? 1 : tRaw;
  const a = pts[lo], b = pts[lo + 1];
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.h = a.h + (b.h - a.h) * t;
  if (segHeading && segPitch && segCos && segSin) {
    out.heading = segHeading[lo];
    out.pitch = segPitch[lo];
    out.cosH = segCos[lo];
    out.sinH = segSin[lo];
  } else {
    const dx = b.x - a.x, dy = b.y - a.y, dh = b.h - a.h;
    const horiz = hypot(dx, dy);
    out.heading = horiz > 1e-5 ? Math.atan2(dy, dx) : 0;
    out.pitch = horiz > 1e-5 ? Math.atan2(dh, horiz) : 0;
    out.cosH = horiz > 1e-5 ? dx / horiz : 1;
    out.sinH = horiz > 1e-5 ? dy / horiz : 0;
  }
}

/** Sample world position, heading (radians from east) and slope pitch along a Path3D at `dist` metres. */
export function samplePath3D(path: Path3D, dist: number): SampledPose {
  const out: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
  samplePath3DInto(path, dist, out);
  return out;
}

/** Concatenate multiple 3D paths seamlessly (avoiding duplicate join points). */
export function joinPaths3D(...paths: readonly Path3D[]): Path3D {
  const pts: Pt3[] = [];
  for (const path of paths) {
    for (const p of path.pts) pts.push(p);
  }
  return buildPath3D(pts);
}

/**
 * Remove sharp 180° hairpin reversals and replace every corner of a 3D polyline with a smooth,
 * tangent-continuous quadratic fillet arc so conveyors and apron tug routes bend continuously
 * with zero V-gaps or sudden heading snaps.
 */
export function smoothPath3D(raw: Path3D, cornerRadius = 0.9, arcSteps = 6): Path3D {
  if (raw.pts.length <= 2) return raw;
  // Pass 1: remove tiny near-180° dead-end backtrack spikes (e.g. OSM stub spurs).
  const clean: Pt3[] = [raw.pts[0]];
  for (let i = 1; i < raw.pts.length - 1; i += 1) {
    const prev = clean[clean.length - 1];
    const cur = raw.pts[i];
    const next = raw.pts[i + 1];
    const d1x = cur.x - prev.x, d1y = cur.y - prev.y;
    const d2x = next.x - cur.x, d2y = next.y - cur.y;
    const l1 = hypot(d1x, d1y);
    const l2 = hypot(d2x, d2y);
    if (l1 < 0.08) continue;
    if (l2 > 0.08) {
      const dot = (d1x * d2x + d1y * d2y) / (l1 * l2);
      // Drop sharp hairpin backtrack tips (< 12 m spur reversing > 150°)
      if (dot < -0.86 && Math.min(l1, l2) < 12) continue;
    }
    clean.push(cur);
  }
  clean.push(raw.pts[raw.pts.length - 1]);
  if (clean.length <= 2 || cornerRadius <= 0.05) return buildPath3D(clean);

  // Pass 2: insert tangent-continuous quadratic fillet arcs at every bend > 8°.
  const out: Pt3[] = [clean[0]];
  for (let i = 1; i < clean.length - 1; i += 1) {
    const prev = clean[i - 1];
    const p = clean[i];
    const next = clean[i + 1];
    const d1x = p.x - prev.x, d1y = p.y - prev.y, d1h = p.h - prev.h;
    const d2x = next.x - p.x, d2y = next.y - p.y, d2h = next.h - p.h;
    const l1 = hypot(d1x, d1y);
    const l2 = hypot(d2x, d2y);
    if (l1 < 0.1 || l2 < 0.1) { out.push(p); continue; }
    const dot = (d1x * d2x + d1y * d2y) / (l1 * l2);
    if (dot > 0.99) { out.push(p); continue; }
    const cut = Math.min(cornerRadius, l1 * 0.42, l2 * 0.42);
    const a: Pt3 = { x: p.x - (d1x / l1) * cut, y: p.y - (d1y / l1) * cut, h: p.h - (d1h / l1) * cut };
    const b: Pt3 = { x: p.x + (d2x / l2) * cut, y: p.y + (d2y / l2) * cut, h: p.h + (d2h / l2) * cut };
    for (let s = 0; s <= arcSteps; s += 1) {
      const t = s / arcSteps;
      const mt = 1 - t;
      out.push({
        x: mt * mt * a.x + 2 * mt * t * p.x + t * t * b.x,
        y: mt * mt * a.y + 2 * mt * t * p.y + t * t * b.y,
        h: mt * mt * a.h + 2 * mt * t * p.h + t * t * b.h,
      });
    }
  }
  out.push(clean[clean.length - 1]);
  return buildPath3D(out);
}

/** Convert hall-local coordinates `(u along length, v across width, dh above hall floor)` to world Pt3. */
function hallPt(cx: number, cy: number, ch: number, heading: number, u: number, v: number, dh = 0): Pt3 {
  const c = Math.cos(heading), s = Math.sin(heading);
  return { x: cx + c * u - s * v, y: cy + s * u + c * v, h: ch + dh };
}

function insidePoly(poly: PolygonData, x: number, y: number): boolean {
  if (!pointInFlatRing(x, y, poly.outer)) return false;
  for (const hole of poly.holes ?? []) if (pointInFlatRing(x, y, hole)) return false;
  return true;
}

const HALL_SPECS: readonly { id: BhsHallId; name: string; buildingName: string; areas: readonly string[] }[] = [
  { id: 'T1', name: 'Harvey Milk Terminal 1 BHS', buildingName: 'Harvey Milk Terminal 1', areas: ['B', 'C'] },
  { id: 'T2', name: 'Terminal 2 BHS', buildingName: 'Terminal 2', areas: ['D'] },
  { id: 'T3', name: 'Terminal 3 BHS', buildingName: 'Terminal 3', areas: ['E', 'F'] },
  { id: 'INTL_A', name: 'International Terminal A BHS', buildingName: 'International Boarding Area A', areas: ['A'] },
  { id: 'INTL_G', name: 'International Terminal G BHS', buildingName: 'International Boarding Area G', areas: ['G'] },
];

const HALL_HALF_L = 22;
const HALL_HALF_W = 11;
const HALL_GROUND_H = 0.6;
const BELT_DH = 0.85;

/** Find the best unobstructed 44 m × 22 m apron-level footprint inside a real SFO terminal building. */
function siteBhsHall(
  spec: (typeof HALL_SPECS)[number],
  layout: Layout,
  plan: TerminalPlan,
  paving: ReturnType<typeof pavingOf>,
  airsidePts: readonly { x: number; y: number }[],
): { x: number; y: number; heading: number; airPt: { x: number; y: number } } {
  const building = layout.terminals.buildings.find((b) => b.name === spec.buildingName) ?? layout.terminals.buildings[0];
  const isIntl = spec.buildingName.startsWith('International');
  const arrGrid = plan.grids[FLOOR.arrivals];
  const checkins = plan.places.filter((p) => {
    if (p.kind !== 'checkin') return false;
    const bName = layout.terminals.buildings[plan.buildingAt(p.x, p.y)]?.name ?? '';
    return isIntl ? bName.startsWith('International') : bName === spec.buildingName;
  });

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < building.poly.outer.length; i += 2) {
    const px = building.poly.outer[i], py = building.poly.outer[i + 1];
    if (px < x0) x0 = px;
    if (px > x1) x1 = px;
    if (py < y0) y0 = py;
    if (py > y1) y1 = py;
  }

  const nearArrivals = (px: number, py: number): boolean => {
    if (isIntl) return false;
    for (let dx = -4; dx <= 4; dx += 2) {
      for (let dy = -4; dy <= 4; dy += 2) {
        if (arrGrid.cellAt(px + dx, py + dy) >= 0) return true;
      }
    }
    return false;
  };
  const airN = airsidePts.length;
  const airX = new Float64Array(airN);
  const airY = new Float64Array(airN);
  for (let i = 0; i < airN; i += 1) {
    airX[i] = airsidePts[i].x;
    airY[i] = airsidePts[i].y;
  }
  const nearestAir = (px: number, py: number): { d: number; x: number; y: number } => {
    let best2 = Infinity, bx = px, by = py;
    for (let i = 0; i < airN; i += 1) {
      const dx = airX[i] - px;
      const dy = airY[i] - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < best2) { best2 = d2; bx = airX[i]; by = airY[i]; }
    }
    return { d: Math.sqrt(best2), x: bx, y: by };
  };
  const nearestCheckin = (px: number, py: number): number => {
    let best2 = Infinity;
    for (let i = 0; i < checkins.length; i += 1) {
      const dx = checkins[i].x - px;
      const dy = checkins[i].y - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < best2) best2 = d2;
    }
    return Number.isFinite(best2) ? Math.sqrt(best2) : 0;
  };

  const evaluate = (x: number, y: number): { x: number; y: number; heading: number; airPt: { x: number; y: number }; score: number } | null => {
    if (!insidePoly(building.poly, x, y) || !paving.clear(x, y, HALL_GROUND_H, 2)) return null;
    const air = nearestAir(x, y);
    if (air.d > 65) return null;
    const ckDist = nearestCheckin(x, y);
    const score = ckDist * 0.6 + air.d * 1.4;
    for (let deg = 0; deg < 180; deg += 15) {
      const ang = (deg * Math.PI) / 180;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      let ok = true;
      for (let u = -HALL_HALF_L; u <= HALL_HALF_L && ok; u += 4) {
        for (let v = -HALL_HALF_W; v <= HALL_HALF_W && ok; v += 3) {
          const px = x + ca * u - sa * v;
          const py = y + sa * u + ca * v;
          if (!insidePoly(building.poly, px, py) || !paving.clear(px, py, HALL_GROUND_H, 1.5) || nearArrivals(px, py)) ok = false;
        }
      }
      if (ok) return { x, y, heading: ang, airPt: { x: air.x, y: air.y }, score };
    }
    return null;
  };

  let best: { x: number; y: number; heading: number; airPt: { x: number; y: number }; score: number } | null = null;
  // Coarse 8 m pass first (prunes impossible candidates >10× faster), then 4 m local refinement around the winner.
  for (let x = Math.floor(x0); x <= Math.ceil(x1); x += 8) {
    for (let y = Math.floor(y0); y <= Math.ceil(y1); y += 8) {
      const cand = evaluate(x, y);
      if (cand && (!best || cand.score < best.score)) best = cand;
    }
  }
  if (best) {
    const bx = best.x, by = best.y;
    for (let dx = -8; dx <= 8; dx += 4) {
      for (let dy = -8; dy <= 8; dy += 4) {
        if (dx === 0 && dy === 0) continue;
        const cand = evaluate(bx + dx, by + dy);
        if (cand && cand.score < best.score) best = cand;
      }
    }
  } else {
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x += 4) {
      for (let y = Math.floor(y0); y <= Math.ceil(y1); y += 4) {
        const cand = evaluate(x, y);
        if (cand && (!best || cand.score < best.score)) best = cand;
      }
    }
  }
  if (best) {
    // Orient hall so its +u (make-up portal) faces roughly toward the nearest airside road.
    const toAir = (best.airPt.x - best.x) * Math.cos(best.heading) + (best.airPt.y - best.y) * Math.sin(best.heading);
    const heading = toAir >= 0 ? best.heading : best.heading + Math.PI;
    return { x: best.x, y: best.y, heading, airPt: best.airPt };
  }
  // Fallback for synthetic minimal test layouts without large SFO terminals.
  const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5;
  const air = nearestAir(cx, cy);
  return { x: cx, y: cy, heading: 0, airPt: { x: air.x, y: air.y } };
}

/** Build one complete 44 m × 22 m SFO BHS hall with non-overlapping equipment, conveyors, piers and workstations. */
function buildHall(
  spec: (typeof HALL_SPECS)[number],
  site: { x: number; y: number; heading: number },
  apronNode: number,
): BhsHall {
  const { x: cx, y: cy, heading } = site;
  const ch = HALL_GROUND_H;
  const pt = (u: number, v: number, dh = BELT_DH): Pt3 => hallPt(cx, cy, ch, heading, u, v, dh);
  const equipment: BhsBox[] = [];
  const boxAt = (kind: BhsBox['kind'], u: number, v: number, len: number, wid: number, height: number, label: string, rot = 0): void => {
    const p = pt(u, v, 0);
    equipment.push({ kind, x: p.x, y: p.y, h: ch, heading: heading + rot, length: len, width: wid, height, label });
  };

  // Zone A: Induction conveyor & Automatic Tag Reader (ATR) portal (u = -21..-12, v = -2)
  const induction = buildPath3D([pt(-21, -2), pt(-15.5, -2), pt(-12, -2)]);
  boxAt('atr', -18.0, -2, 1.6, 1.7, 2.32, 'ATR Barcode Scanner Portal');

  // Zone A2: Manual Tag Encoding Spur (strictly left of EDS: u = -15.5..-13.0, v = -2..+6.5)
  const encodeSpur = smoothPath3D(buildPath3D([pt(-15.5, -2), pt(-15.5, 6.5), pt(-13.0, 6.5), pt(-13.0, -2)]), 0.85, 6);
  boxAt('encodeDesk', -14.25, 8.6, 1.4, 0.7, 1.15, 'Manual Tag Encoding Station');

  // Zone B: 3 parallel inline EDS / CTX CT X-ray scanners (u = -12..-2, v = -6, -2, +2)
  const edsV = [-6, -2, 2];
  const edsLanes = edsV.map((v, idx) => {
    boxAt('eds', -7.0, v, 4.65, 1.67, 2.02, `Inline CTX EDS Scanner ${idx + 1}`);
    return smoothPath3D(buildPath3D([pt(-12, -2), pt(-10.8, v), pt(-3.2, v), pt(-2.0, -2)]), 0.8, 6);
  });

  // Straight pass-through main belt from EDS merge into Sorter Loop (u = -2..+3, v = -2)
  const mainConnect = buildPath3D([pt(-2.0, -2), pt(3.0, -2)]);

  // Zone C: TSA Level-2 Remote Screen Review & Level-3 Manual ETD Search (strictly right of EDS: u = -1.8..+2.1, v = +4.5..+10.5)
  const tsaScreenSpur = smoothPath3D(buildPath3D([pt(-1.5, -2), pt(-1.5, 4.5), pt(1.8, 4.5), pt(1.8, -2), pt(3.0, -2)]), 0.85, 6);
  const tsaSearchSpur = smoothPath3D(buildPath3D([pt(-1.8, 4.5), pt(-1.8, 8.4), pt(2.1, 8.4), pt(2.1, 4.5), pt(1.8, -2), pt(3.0, -2)]), 0.85, 6);

  boxAt('tsaConsole', 0.15, 6.45, 2.0, 1.5, 1.34, 'TSA Level-2 Screening Console');
  boxAt('etdBench', 0.15, 10.1, 1.8, 0.92, 2.0, 'TSA Manual ETD Inspection Table');

  const stations: BhsWorkstation[] = [
    {
      role: 'tsa_screener',
      label: 'TSA Checked-Baggage Screener (Station 1)',
      ...pt(-0.4, 5.45, 0),
      heading: heading + Math.PI / 2,
      bagSpot: pt(-0.4, 4.5, BELT_DH),
    },
    {
      role: 'tsa_screener',
      label: 'TSA Checked-Baggage Screener (Station 2)',
      ...pt(0.7, 5.45, 0),
      heading: heading + Math.PI / 2,
      bagSpot: pt(0.7, 4.5, BELT_DH),
    },
    {
      role: 'tsa_search',
      label: 'TSA Manual ETD Inspection Officer',
      ...pt(0.15, 9.25, 0),
      heading: heading + Math.PI / 2,
      bagSpot: pt(0.15, 8.4, 1.05),
    },
    {
      role: 'encoder',
      label: 'Baggage Manual Encoding Clerk',
      ...pt(-14.25, 7.45, 0),
      heading: heading - Math.PI / 2,
      bagSpot: pt(-14.25, 6.5, BELT_DH),
    },
  ];

  // Zone D. One distributor and one return serve all four lanes.
  // The cross transfers translate a case sideways without turning it.
  const ebsLanes: Path3D[] = [];
  const { entry, exit, sorter } = EARLY_STORE;
  for (let lane = 0; lane < EARLY_STORE.lanes; lane += 1) {
    const v = storeLane(lane);
    ebsLanes.push(buildPath3D([pt(entry, sorter), pt(entry, v), pt(exit, v), pt(exit, sorter)]));
  }
  boxAt('ebsRack', EARLY_STORE.u, EARLY_STORE.v, 4.4, 5.8, 2.112, 'Early Bag Store (EBS) Buffer Racks');

  // Square corners at the transfer tables. Keep a continuous turn on
  // the return where no branch joins the sorter.
  const spine = 11.5, far = 5.5;
  const sorterLoop = joinPaths3D(
    buildPath3D([pt(entry, sorter), pt(spine, sorter), pt(spine, 0), pt(spine, far)]),
    smoothPath3D(buildPath3D([pt(spine, far), pt(entry, far), pt(entry, sorter)]), 1.1, 8),
  );
  const holdBelts = [3.2, 1.8, 0.4, -0.9].map(v => ({
    sorterD: sorterLoop.length - (v - sorter),
    belt: buildPath3D([pt(entry, v), pt(10.2, v)]),
  }));

  // The two outer feeds continue along the spine before transferring
  // sideways. A bag that misses its handler stays on its own island.
  const pierVs = [-7.0, 0.0, 7.0];
  const piers: MakeUpPier[] = pierVs.map((pv, idx) => {
    const tap = Math.max(sorter, Math.min(far, pv));
    const feed = buildPath3D([pt(spine, tap), pt(spine, pv), pt(13.0, pv)]);
    const belt = smoothPath3D(
      buildPath3D([
        pt(13.0, pv),
        pt(13.0, pv - 1.15),
        pt(17.0, pv - 1.15),
        pt(17.0, pv + 1.15),
        pt(13.0, pv + 1.15),
        pt(13.0, pv),
      ]),
      0.85,
      8,
    );
    boxAt('pierIsland', 15.0, pv, 3.0, 1.2, 0.85, `Make-Up Pier ${idx + 1}`);
    boxAt('cartBay', 19.6, pv, 3.4, 2.2, 0.05, `Cart Staging Bay ${idx + 1}`, Math.PI / 2);
    const cartP = pt(19.6, pv, 0);
    const tugP = pt(19.6, pv - 3.6, 0);
    const handlerP = pt(18.05, pv, 0);
    return {
      index: idx,
      label: `Make-Up Pier ${idx + 1}`,
      center: pt(15.0, pv, 0),
      heading,
      sorterD: spine - entry + tap - sorter,
      feed,
      belt,
      cartSpot: { x: cartP.x, y: cartP.y, h: ch, heading: heading - Math.PI / 2 },
      tugSpot: { x: tugP.x, y: tugP.y, h: ch, heading: heading - Math.PI / 2 },
      handlerSpot: { x: handlerP.x, y: handlerP.y, h: ch, heading: heading + Math.PI },
      beltPickPoint: pt(17.0, pv, BELT_DH),
      cartDropPoint: pt(19.4, pv, 0.72),
    };
  });

  // Transfer induction dock at u = -19.5, v = -8.5 feeding back to induction belt
  const transferDockP = pt(-19.5, -8.5, 0);
  const transferBelt = smoothPath3D(buildPath3D([pt(-19.5, -8.5, 0.75), pt(-19.5, -2.0, BELT_DH)]), 0.8, 5);
  boxAt('intakeDock', -19.5, -8.5, 3.2, 2.0, 0.75, 'Transfer Baggage Induction Belt');

  const portal = pt(26.0, 0.0, 0);
  const stagingP = pt(25.5, 3.5, 0);

  return {
    id: spec.id,
    name: spec.name,
    buildingName: spec.buildingName,
    x: cx,
    y: cy,
    h: ch,
    heading,
    halfL: HALL_HALF_L,
    halfW: HALL_HALF_W,
    induction,
    edsLanes,
    mainConnect,
    tsaScreenSpur,
    tsaSearchSpur,
    encodeSpur,
    ebsLanes,
    sorterLoop,
    holdBelts,
    piers,
    stations,
    equipment,
    portal,
    apronNode,
    transferDock: { x: transferDockP.x, y: transferDockP.y, h: ch, heading },
    transferBelt,
    stagingSpot: { x: stagingP.x, y: stagingP.y, h: ch, heading },
  };
}

/** Build SFO's connected airside apron service-road routing graph from OSM `cls === 'airside'` edges. */
function buildApronRoadGraph(
  layout: Layout,
  hallPortals: { id: BhsHallId; pt: Pt3 }[],
  intakeDocks: { carousel: number; pt: Pt3 }[],
): { graph: ApronRoadGraph; hallNodes: Map<BhsHallId, number>; intakeNodes: Map<number, number> } {
  const nodes: ApronNode[] = [];
  const edges: ApronEdge[] = [];
  const osmToLocal = new Map<number, number>();
  const adj: { to: number; edge: number; len: number }[][] = [];

  const addNode = (x: number, y: number, osm: boolean): number => {
    const id = nodes.length;
    nodes.push({ id, x, y, osm });
    adj.push([]);
    return id;
  };
  const addEdge = (a: number, b: number, pts: Pt3[], osm: boolean): void => {
    if (a === b) return;
    const path = buildPath3D(pts);
    if (path.length < 0.05) return;
    const idx = edges.length;
    edges.push({ a, b, pts: path.pts, length: path.length, osm });
    adj[a].push({ to: b, edge: idx, len: path.length });
    adj[b].push({ to: a, edge: idx, len: path.length });
  };

  // 1. Ingest all real OSM airside road edges.
  for (const e of layout.roads.edges) {
    if (e.cls !== 'airside') continue;
    let a = osmToLocal.get(e.a);
    if (a === undefined) {
      const n = layout.roads.nodes[e.a];
      a = addNode(n.x, n.y, true);
      osmToLocal.set(e.a, a);
    }
    let b = osmToLocal.get(e.b);
    if (b === undefined) {
      const n = layout.roads.nodes[e.b];
      b = addNode(n.x, n.y, true);
      osmToLocal.set(e.b, b);
    }
    const pts: Pt3[] = [];
    for (let i = 0; i < e.pts.length; i += 3) {
      pts.push({ x: e.pts[i], y: e.pts[i + 1], h: Math.max(0, e.pts[i + 2]) });
    }
    addEdge(a, b, pts, true);
  }

  // Fallback node for synthetic layouts without airside roads.
  if (nodes.length === 0) addNode(0, 0, false);

  // 2. Bridge disconnected OSM airside road components so every terminal pier & stand is reachable.
  const componentOf = (): Int32Array => {
    const comp = new Int32Array(nodes.length).fill(-1);
    let cid = 0;
    for (let i = 0; i < nodes.length; i += 1) {
      if (comp[i] >= 0) continue;
      const q = [i];
      comp[i] = cid;
      while (q.length) {
        const u = q.pop()!;
        for (const nb of adj[u]) {
          if (comp[nb.to] < 0) { comp[nb.to] = cid; q.push(nb.to); }
        }
      }
      cid += 1;
    }
    return comp;
  };
  for (let iter = 0; iter < 64; iter += 1) {
    const comp = componentOf();
    const counts = new Map<number, number>();
    for (let i = 0; i < comp.length; i += 1) counts.set(comp[i], (counts.get(comp[i]) ?? 0) + 1);
    if (counts.size <= 1) break;
    let mainComp = 0, mainCount = -1;
    for (const [c, n] of counts) if (n > mainCount) { mainComp = c; mainCount = n; }
    // Connect each non-main component to the nearest node in the main component.
    for (const c of counts.keys()) {
      if (c === mainComp) continue;
      let bestA = -1, bestB = -1, bestD = Infinity;
      for (let i = 0; i < nodes.length; i += 1) {
        if (comp[i] !== c) continue;
        for (let j = 0; j < nodes.length; j += 1) {
          if (comp[j] !== mainComp) continue;
          const d = hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
          if (d < bestD) { bestD = d; bestA = i; bestB = j; }
        }
      }
      if (bestA >= 0 && bestB >= 0) {
        addEdge(bestA, bestB, [{ x: nodes[bestA].x, y: nodes[bestA].y, h: 0 }, { x: nodes[bestB].x, y: nodes[bestB].y, h: 0 }], false);
      }
    }
  }

  const nearestOsmNode = (x: number, y: number): number => {
    let best = 0, bestD = Infinity;
    for (let i = 0; i < nodes.length; i += 1) {
      if (!nodes[i].osm && nodes.length > 1) continue;
      const d = hypot(nodes[i].x - x, nodes[i].y - y);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  };

  // 3. Connect BHS portals, inbound claim docks, and every aircraft stand cargo-hold apron dock.
  const hallNodes = new Map<BhsHallId, number>();
  for (const hp of hallPortals) {
    const n = addNode(hp.pt.x, hp.pt.y, false);
    const target = nearestOsmNode(hp.pt.x, hp.pt.y);
    addEdge(n, target, [{ x: hp.pt.x, y: hp.pt.y, h: 0 }, { x: nodes[target].x, y: nodes[target].y, h: 0 }], false);
    hallNodes.set(hp.id, n);
  }

  const intakeNodes = new Map<number, number>();
  for (const dk of intakeDocks) {
    const n = addNode(dk.pt.x, dk.pt.y, false);
    const target = nearestOsmNode(dk.pt.x, dk.pt.y);
    addEdge(n, target, [{ x: dk.pt.x, y: dk.pt.y, h: 0 }, { x: nodes[target].x, y: nodes[target].y, h: 0 }], false);
    intakeNodes.set(dk.carousel, n);
  }

  const standNode = new Map<string, number>();
  const standDock = new Map<string, { x: number; y: number; h: number; heading: number }>();
  for (const s of layout.airfield.stands) {
    // Stand cargo-hold apron staging spot sits cleanly on the aircraft's starboard aft cargo side
    // (~14 m behind nose, ~11 m starboard), clear of the nose wheel, jet bridge (port) and wingtip.
    const c = Math.cos(s.heading), sn = Math.sin(s.heading);
    const dx = s.x - c * 14 + sn * 11;
    const dy = s.y - sn * 14 - c * 11;
    standDock.set(s.id, { x: dx, y: dy, h: 0, heading: s.heading + Math.PI });
    const n = addNode(dx, dy, false);
    const target = nearestOsmNode(dx, dy);
    addEdge(n, target, [{ x: dx, y: dy, h: 0 }, { x: nodes[target].x, y: nodes[target].y, h: 0 }], false);
    standNode.set(s.id, n);
  }

  const route = apronRouter(nodes, edges, adj);
  return { graph: { nodes, edges, standNode, standDock, route }, hallNodes, intakeNodes };
}

const areaToHall = new Map<string, BhsHallId>();
for (const s of HALL_SPECS) for (const a of s.areas) areaToHall.set(a, s.id);
const hallForArea = (area: string): BhsHallId => areaToHall.get(area) ?? 'T1';
/** The road graph is data. Its route lookup and cache belong to this run. */
export function reconnectBaggage(network: BaggageNetwork): void {
  const { nodes, edges } = network.apron;
  const adj = nodes.map((): { to: number; edge: number; len: number }[] => []);
  edges.forEach(({ a, b, length }, edge) => {
    adj[a].push({ to: b, edge, len: length });
    adj[b].push({ to: a, edge, len: length });
  });
  network.apron.route = apronRouter(nodes, edges, adj);
  network.hallForArea = hallForArea;
  network.hallForCheckin = (id) => network.checkinByPlace.get(id)?.hallId ?? 'T1';
}

function apronRouter(nodes: readonly ApronNode[], edges: readonly ApronEdge[], adj: { to: number; edge: number; len: number }[][]) {
  // Cached Dijkstra shortest-path router across the connected SFO apron graph.
  const cache = new Map<number, Path3D>();
  const route = (fromNode: number, toNode: number): Path3D => {
    const key = fromNode * 65536 + toNode;
    const hit = cache.get(key);
    if (hit) return hit;
    if (fromNode === toNode || fromNode < 0 || toNode < 0 || fromNode >= nodes.length || toNode >= nodes.length) {
      const p = nodes[Math.max(0, Math.min(nodes.length - 1, fromNode))];
      const res = buildPath3D([{ x: p.x, y: p.y, h: 0 }]);
      cache.set(key, res);
      return res;
    }
    const n = nodes.length;
    const dist = new Float64Array(n).fill(Infinity);
    const prevNode = new Int32Array(n).fill(-1);
    const prevEdge = new Int32Array(n).fill(-1);
    const done = new Uint8Array(n);
    dist[fromNode] = 0;
    // Simple binary heap for fast O(E log V) routing (< 0.2 ms per route on ~650 nodes).
    const heapNode: number[] = [fromNode];
    const heapDist: number[] = [0];
    const push = (u: number, d: number): void => {
      let i = heapNode.length;
      heapNode.push(u);
      heapDist.push(d);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapDist[p] <= d) break;
        heapNode[i] = heapNode[p];
        heapDist[i] = heapDist[p];
        i = p;
      }
      heapNode[i] = u;
      heapDist[i] = d;
    };
    const pop = (): number => {
      const top = heapNode[0];
      const lastN = heapNode.pop()!;
      const lastD = heapDist.pop()!;
      if (heapNode.length) {
        let i = 0;
        const len = heapNode.length;
        while (true) {
          let l = i * 2 + 1, r = l + 1, sm = i;
          if (l < len && heapDist[l] < lastD) sm = l;
          if (r < len && heapDist[r] < (sm === i ? lastD : heapDist[l])) sm = r;
          if (sm === i) break;
          heapNode[i] = heapNode[sm];
          heapDist[i] = heapDist[sm];
          i = sm;
        }
        heapNode[i] = lastN;
        heapDist[i] = lastD;
      }
      return top;
    };

    while (heapNode.length) {
      const u = pop();
      if (done[u]) continue;
      done[u] = 1;
      if (u === toNode) break;
      const du = dist[u];
      for (const nb of adj[u]) {
        if (done[nb.to]) continue;
        const nd = du + nb.len;
        if (nd < dist[nb.to]) {
          dist[nb.to] = nd;
          prevNode[nb.to] = u;
          prevEdge[nb.to] = nb.edge;
          push(nb.to, nd);
        }
      }
    }

    const pts: Pt3[] = [];
    if (prevNode[toNode] >= 0) {
      const chain: { edge: ApronEdge; rev: boolean }[] = [];
      let cur = toNode;
      while (cur !== fromNode && cur >= 0) {
        const ei = prevEdge[cur];
        const e = edges[ei];
        chain.push({ edge: e, rev: e.b !== cur });
        cur = prevNode[cur];
      }
      chain.reverse();
      for (const { edge, rev } of chain) {
        const list = edge.pts;
        if (!rev) for (let i = 0; i < list.length; i += 1) pts.push(list[i]);
        else for (let i = list.length - 1; i >= 0; i -= 1) pts.push(list[i]);
      }
    } else {
      pts.push({ x: nodes[fromNode].x, y: nodes[fromNode].y, h: 0 }, { x: nodes[toNode].x, y: nodes[toNode].y, h: 0 });
    }
    const res = smoothPath3D(buildPath3D(pts), 4.0, 5);
    cache.set(key, res);
    return res;
  };
  return route;
}

const networkCache = new WeakMap<Layout, { key: string; network: BaggageNetwork }>();

/** Build the complete SFO Baggage Handling System & apron logistics network (cached per immutable Layout). */
export function buildBaggageNetwork(
  layout: Layout,
  plan: TerminalPlan,
  queues: ReadonlyMap<number, ServiceQueue>,
  carousels: readonly Carousel[],
): BaggageNetwork {
  const cacheKey = `${plan.places.length}:${queues.size}:${carousels.length}`;
  const cached = networkCache.get(layout);
  if (cached && cached.key === cacheKey) return cached.network;
  const paving = pavingOf(layout.roads.edges);
  const airsidePts: { x: number; y: number }[] = [];
  for (const e of layout.roads.edges) {
    if (e.cls !== 'airside') continue;
    for (let i = 0; i < e.pts.length; i += 3) airsidePts.push({ x: e.pts[i], y: e.pts[i + 1] });
  }

  // 1. Site all five real SFO BHS halls cleanly inside their real terminal buildings.
  const sited = HALL_SPECS.map((spec) => ({ spec, site: siteBhsHall(spec, layout, plan, paving, airsidePts) }));

  // 2. Map every boarding area, check-in hall, and claim carousel to its true SFO BHS hall.
  const hallIdForBuilding = (buildingName: string, x: number, y: number): BhsHallId => {
    if (buildingName === 'Harvey Milk Terminal 1' || buildingName === 'Boarding Area C') return 'T1';
    if (buildingName === 'Terminal 2') return 'T2';
    if (buildingName === 'Terminal 3') return 'T3';
    if (buildingName === 'International Boarding Area A') return 'INTL_A';
    if (buildingName === 'International Boarding Area G') return 'INTL_G';
    // International Main Hall check-in aisles split cleanly north (G: y > -380) vs south (A: y <= -380).
    if (buildingName.startsWith('International')) {
      const siteA = sited.find((s) => s.spec.id === 'INTL_A')!.site;
      const siteG = sited.find((s) => s.spec.id === 'INTL_G')!.site;
      return hypot(x - siteA.x, y - siteA.y) <= hypot(x - siteG.x, y - siteG.y) ? 'INTL_A' : 'INTL_G';
    }
    return 'T1';
  };

  // Precompute provisional portals and claim intake docks so the apron road graph wires all of them once.
  const provisionalHalls = sited.map(({ spec, site }) => buildHall(spec, site, 0));
  const hallById = new Map<BhsHallId, BhsHall>(provisionalHalls.map((h) => [h.id, h]));

  // Helper: transform world (x, y) into hall-local (u, v).
  const toHallUV = (hall: BhsHall, x: number, y: number): [number, number] => {
    const c = Math.cos(hall.heading), s = Math.sin(hall.heading);
    const dx = x - hall.x, dy = y - hall.y;
    return [dx * c + dy * s, -dx * s + dy * c];
  };

  // Helper: assign a realistic, road-clear vertical elevation profile along a 2D conveyor polyline so
  // conveyors cross OVER both ground and elevated access roads (and the hall's apron tug portal driveway!)
  // inside the terminal mezzanine (`<= 21°` slopes, ZERO vertical cliffs, ZERO road/tug collisions!).
  const applyRoadClearProfile = (raw2D: Path3D, startH: number, endH: number, portal?: Pt3): Path3D => {
    const total = raw2D.length;
    if (total < 1) return raw2D;
    // Choose a road-clear mezzanine height strictly above EVERY road and tug portal crossed along this 2D path.
    let mezzH = startH > 10.0 ? Math.max(11.4, startH) : Math.max(5.2, startH - 0.1);
    let firstRoadD = -1;
    let lastRoadD = -1;
    for (let d = 0; d <= total; d += 1.0) {
      const p = samplePath3D(raw2D, d);
      let hitsAnyRoad = portal ? hypot(p.x - portal.x, p.y - portal.y) < 18 : false;
      for (let th = endH; !hitsAnyRoad && th <= Math.max(startH, mezzH); th += 1.0) {
        if (!paving.clear(p.x, p.y, th, 1.1)) {
          hitsAnyRoad = true;
          break;
        }
      }
      if (hitsAnyRoad) {
        if (firstRoadD < 0) firstRoadD = d;
        lastRoadD = d;
        while (mezzH < 15.5 && !paving.clear(p.x, p.y, mezzH, 0.9)) mezzH += 0.5;
      }
    }
    const maxSlope = 0.32; // ~17.7° realistic industrial belt incline/decline
    let drop1Len = Math.abs(startH - mezzH) > 0.2 ? Math.min(total * 0.25, Math.abs(startH - mezzH) / maxSlope) : 0;
    if (mezzH > startH + 0.2 && firstRoadD > 2.0) {
      drop1Len = Math.min(drop1Len, Math.max(2.0, firstRoadD - 0.5));
    }
    const rampLen = Math.max(10, Math.abs(mezzH - endH) / maxSlope);
    const rampStart = lastRoadD >= 0
      ? Math.min(Math.max(drop1Len + 1, lastRoadD + 4.5), Math.max(drop1Len, total - Math.min(rampLen, total * 0.48)))
      : drop1Len;
    const rampEnd = Math.min(total, rampStart + rampLen);

    const pts: Pt3[] = [];
    const step = Math.max(1.5, total / Math.min(90, Math.max(18, Math.ceil(total / 2.0))));
    for (let d = 0; d < total; d += step) {
      const p = samplePath3D(raw2D, d);
      let h: number;
      if (drop1Len > 0.1 && d < drop1Len) {
        const t = d / drop1Len;
        h = startH + (mezzH - startH) * t;
      } else if (d < rampStart) {
        h = mezzH;
      } else if (d < rampEnd && rampEnd > rampStart + 0.1) {
        const t = (d - rampStart) / (rampEnd - rampStart);
        h = mezzH + (endH - mezzH) * t;
      } else {
        h = endH;
      }
      pts.push({ x: p.x, y: p.y, h });
    }
    const lastP = raw2D.pts[raw2D.pts.length - 1];
    pts.push({ x: lastP.x, y: lastP.y, h: endH });
    return buildPath3D(pts);
  };

  // Helper: route a conveyor from `start` around the exterior perimeter of `hall` into its `-u` induction header so ZERO trunks cut across the BHS floor.
  const routeTrunkOutsideHall = (start: Pt3, hall: BhsHall): Path3D => {
    const [fu, fv] = toHallUV(hall, start.x, start.y);
    const headerU = -hall.halfL - 3.5;
    const endH = hall.h + BELT_DH;
    const headerPt = hallPt(hall.x, hall.y, hall.h, hall.heading, headerU, -2.0, BELT_DH);
    const inductStart = hall.induction.pts[0];
    const pts: Pt3[] = [{ x: start.x, y: start.y, h: endH }];
    if (fu <= headerU + 1.0) {
      pts.push(hallPt(hall.x, hall.y, hall.h, hall.heading, headerU, fv, BELT_DH));
      pts.push(headerPt, inductStart);
    } else {
      const vCorridor = fv >= 0 ? hall.halfW + 3.0 : -hall.halfW - 3.0;
      const safeU = Math.min(hall.halfL - 1.5, Math.max(headerU, fu));
      if (Math.abs(fv) < hall.halfW + 2.2) {
        pts.push(hallPt(hall.x, hall.y, hall.h, hall.heading, safeU, vCorridor, BELT_DH));
      } else {
        pts.push(hallPt(hall.x, hall.y, hall.h, hall.heading, safeU, vCorridor, BELT_DH));
      }
      pts.push(hallPt(hall.x, hall.y, hall.h, hall.heading, headerU, vCorridor, BELT_DH));
      pts.push(headerPt, inductStart);
    }
    const smooth2D = smoothPath3D(buildPath3D(pts), 1.4, 5);
    return applyRoadClearProfile(smooth2D, start.h, endH, hall.portal);
  };

  // Helper: bend a 2-point conveyor segment around any BHS hall slab it would otherwise intersect.
  const routeClearOfHalls = (a: Pt3, b: Pt3, hallsList: readonly BhsHall[]): Pt3[] => {
    const pts: Pt3[] = [a];
    for (const hall of hallsList) {
      const [au, av] = toHallUV(hall, a.x, a.y);
      const [bu, bv] = toHallUV(hall, b.x, b.y);
      // Sample 10 points along the segment to check intrusion into the hall's slab + 1.5 m margin.
      let hits = false;
      for (let k = 1; k < 10; k += 1) {
        const t = k / 10;
        const u = au + (bu - au) * t;
        const v = av + (bv - av) * t;
        if (Math.abs(u) < hall.halfL + 1.5 && Math.abs(v) < hall.halfW + 1.5) { hits = true; break; }
      }
      if (!hits) continue;
      const sideV = (av + bv) * 0.5 >= 0 ? hall.halfW + 3.4 : -hall.halfW - 3.4;
      const midH = Math.min(a.h, b.h);
      pts.push(
        hallPt(hall.x, hall.y, midH - BELT_DH, hall.heading, Math.max(-hall.halfL - 3, Math.min(hall.halfL + 3, au)), sideV, BELT_DH),
        hallPt(hall.x, hall.y, midH - BELT_DH, hall.heading, Math.max(-hall.halfL - 3, Math.min(hall.halfL + 3, bu)), sideV, BELT_DH),
      );
    }
    pts.push(b);
    return pts;
  };

  // 3. Build inbound claim-intake docks & feeder conveyors for all 27 carousels.
  // Each carousel's inbound dock sits cleanly beside its own claim hall toward the nearest airside road (strictly outside all BHS halls).
  const nearestAirPt = (x: number, y: number): { x: number; y: number } => {
    let best = airsidePts[0] ?? { x: x + 20, y };
    let bestD = Infinity;
    for (const p of airsidePts) {
      const d = hypot(p.x - x, p.y - y);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  };
  const claimPlaceSlot = new Map<number, number>();
  const intakeDefs = carousels.map((c, idx) => {
    const place = plan.places[c.place];
    const bName = layout.terminals.buildings[plan.buildingAt(c.x, c.y)]?.name ?? '';
    const hallId = hallIdForBuilding(bName, c.x, c.y);
    const [fx, fy, along] = claimBeltPoint(c, 0);
    const tx = Math.cos(along), ty = Math.sin(along), nx = -ty, ny = tx;
    const hoodRear: Pt3 = { x: fx + 2.15 * nx + 0.10 * tx, y: fy + 2.15 * ny + 0.10 * ty, h: c.level + 0.85 };
    const hoodEntry: Pt3 = { x: fx + 1.10 * nx + 0.15 * tx, y: fy + 1.10 * ny + 0.15 * ty, h: c.level + 0.82 };

    // Position the inbound breakdown pier outside this claim carousel with enough horizontal run for a realistic <= 20° incline (never a vertical cliff!).
    const slot = claimPlaceSlot.get(c.place) ?? 0;
    claimPlaceSlot.set(c.place, slot + 1);
    const air = nearestAirPt(c.x, c.y);
    const adx = air.x - c.x, ady = air.y - c.y;
    const ad = Math.max(1, hypot(adx, ady));
    const ux = adx / ad, uy = ady / ad;
    const px = -uy, py = ux;
    const climbH = Math.max(0, hoodRear.h - (HALL_GROUND_H + 0.82));
    const minInclineRun = climbH > 0.5 ? climbH / 0.34 + 5.0 : 12.0;
    // Offset toward airside road and stagger 4.8 m sideways per carousel so docks & carts never collide or enter any BHS hall.
    const dockDist = Math.max(minInclineRun, Math.min(30, Math.max(15, ad * 0.48)));
    let dockX = c.x + ux * dockDist + px * ((slot - 1.5) * 4.8);
    let dockY = c.y + uy * dockDist + py * ((slot - 1.5) * 4.8);
    // Ensure the dock never lands inside any BHS hall footprint.
    for (const h of provisionalHalls) {
      const [du, dv] = toHallUV(h, dockX, dockY);
      if (Math.abs(du) < h.halfL + 4.0 && Math.abs(dv) < h.halfW + 4.0) {
        const pushV = dv >= 0 ? h.halfW + 5.0 : -h.halfW - 5.0;
        const pushed = hallPt(h.x, h.y, HALL_GROUND_H, h.heading, du, pushV, 0);
        dockX = pushed.x;
        dockY = pushed.y;
      }
    }
    const dockHeading = Math.atan2(py, px);
    const handlerX = dockX - ux * 1.5;
    const handlerY = dockY - uy * 1.5;
    const beltStart: Pt3 = { x: dockX - ux * 2.2, y: dockY - uy * 2.2, h: HALL_GROUND_H + 0.82 };
    // Smooth gentle incline spanning the full horizontal run from beltStart up to hoodRear -> hoodEntry.
    const flatClear = routeClearOfHalls(beltStart, { x: hoodRear.x, y: hoodRear.y, h: HALL_GROUND_H + 0.82 }, provisionalHalls);
    const flatSmooth = smoothPath3D(buildPath3D(flatClear), 1.2, 5);
    const inclinedPts: Pt3[] = flatSmooth.pts.map((pt, i) => {
      const t = flatSmooth.length > 0.1 ? flatSmooth.cum[i] / flatSmooth.length : 1;
      return { x: pt.x, y: pt.y, h: beltStart.h + (hoodRear.h - beltStart.h) * t };
    });
    inclinedPts.push(hoodEntry);
    const feeder = buildPath3D(inclinedPts);
    return {
      carousel: idx,
      placeId: c.place,
      hallName: place?.name || 'Baggage Claim',
      bhsHallId: hallId,
      dockSpot: { x: dockX, y: dockY, h: HALL_GROUND_H, heading: dockHeading },
      handlerSpot: { x: handlerX, y: handlerY, h: HALL_GROUND_H, heading: Math.atan2(uy, ux) },
      feeder,
    };
  });

  // 4. Build the connected SFO airside apron service-road graph linking all portals, docks & stands.
  const { graph: apron, hallNodes, intakeNodes } = buildApronRoadGraph(
    layout,
    provisionalHalls.map((h) => ({ id: h.id, pt: h.portal })),
    intakeDefs.map((d) => ({ carousel: d.carousel, pt: { x: d.dockSpot.x, y: d.dockSpot.y, h: 0 } })),
  );

  // Assign final apronNode ids onto halls & intakes.
  const halls = provisionalHalls.map((h) => ({ ...h, apronNode: hallNodes.get(h.id) ?? 0 }));
  hallById.clear();
  for (const h of halls) hallById.set(h.id, h);
  const claimIntakes: ClaimIntake[] = intakeDefs.map((d) => ({ ...d, apronNode: intakeNodes.get(d.carousel) ?? 0 }));

  // 5. Build continuous rear collector belts, glass decline chutes and trunk conveyors for ALL check-in desk rows.
  const checkins: CheckinConveyor[] = [];
  const checkinByPlace = new Map<number, CheckinConveyor>();
  for (const place of plan.places) {
    if (place.kind !== 'checkin') continue;
    const queue = queues.get(place.id);
    if (!queue || queue.servers.length === 0) continue;
    const bName = layout.terminals.buildings[plan.buildingAt(place.x, place.y)]?.name ?? '';
    const hallId = hallIdForBuilding(bName, place.x, place.y);
    const hall = hallById.get(hallId)!;
    const floorH = plan.heightAt(place.floor, place.x, place.y);
    const heading = place.heading;
    const c = Math.cos(heading), s = Math.sin(heading);
    // Direction CheckinBelt moves each bag on the rear belt: passenger's left = (-sin(heading), cos(heading)).
    const lx = -s, ly = c;
    // Exact CheckinBelt exit at age = 6 s: along = DESK_FROM_PASSENGER + 0.90 = +1.75 m behind server, across = +0.02 m.
    const serverExits: Pt3[] = queue.servers.map((srv) => ({
      x: srv.x + c * (DESK_FROM_PASSENGER + 0.90) + s * 0.02,
      y: srv.y + s * (DESK_FROM_PASSENGER + 0.90) - c * 0.02,
      h: floorH + 0.55,
    }));
    const first = serverExits[0];
    const last = serverExits[serverExits.length - 1];
    // Extend collector 1.6 m past the last desk before curving into the glass-walled decline chute.
    const collectorEnd: Pt3 = { x: last.x + lx * 1.6, y: last.y + ly * 1.6, h: floorH + 0.55 };
    const collector = buildPath3D([first, last, collectorEnd]);
    const serverOffsets = serverExits.map((ex) => hypot(ex.x - first.x, ex.y - first.y));

    // Gentle glass-walled decline chute (<= 16° slope) drops smoothly in arc-length from Departures to sub-deck mezzanine.
    const recheck = place.floor === FLOOR.arrivals;
    const chuteMid2D: Pt3 = recheck
      ? { x: collectorEnd.x + lx * 0.8, y: collectorEnd.y + ly * 0.8, h: collectorEnd.h }
      : { x: collectorEnd.x + c * 1.6 + lx * 1.4, y: collectorEnd.y + s * 1.6 + ly * 1.4, h: collectorEnd.h };
    const headerEntry = hallPt(hall.x, hall.y, hall.h, hall.heading, -hall.halfL - 3.5, -2.0, BELT_DH);
    const dropDx = headerEntry.x - chuteMid2D.x;
    const dropDy = headerEntry.y - chuteMid2D.y;
    const dropDist = Math.max(1, hypot(dropDx, dropDy));
    const isIntlMain = floorH >= 10.0;
    let chuteTargetH = isIntlMain ? 11.4 : Math.max(5.2, floorH - 1.55);
    const chuteRun = Math.max(8.0, Math.abs(collectorEnd.h - chuteTargetH) / 0.24 + 3.0);
    // The lower rows back directly onto the glass around the rising roads.
    // Run the decline away from the ramp before turning for the bag room.
    const rawFootX = chuteMid2D.x + (recheck ? -c : dropDx / dropDist) * chuteRun;
    const rawFootY = chuteMid2D.y + (recheck ? -s : dropDy / dropDist) * chuteRun;
    while (chuteTargetH < 15.5 && !paving.clear(rawFootX, rawFootY, chuteTargetH, 0.9)) chuteTargetH += 0.5;
    const chute2D = smoothPath3D(buildPath3D([collectorEnd, chuteMid2D, { x: rawFootX, y: rawFootY, h: collectorEnd.h }]), 0.9, 5);
    const chutePts: Pt3[] = chute2D.pts.map((pt, idx) => {
      const t = chute2D.length > 0.1 ? chute2D.cum[idx] / chute2D.length : 1;
      return { x: pt.x, y: pt.y, h: collectorEnd.h + (chuteTargetH - collectorEnd.h) * t };
    });
    const chute = buildPath3D(chutePts);
    const chuteFoot = chute.pts[chute.pts.length - 1];

    // Trunk conveyor stays above access roads on the mezzanine bridge, then descends gently outside the BHS hall perimeter into `-u` induction.
    const trunk = routeTrunkOutsideHall(chuteFoot, hall);

    const conv: CheckinConveyor = {
      placeId: place.id,
      placeName: place.name,
      hallId,
      floorH,
      heading,
      serverExits,
      serverOffsets,
      collector,
      chute,
      trunk,
    };
    checkins.push(conv);
    checkinByPlace.set(place.id, conv);
  }

  const network: BaggageNetwork = {
    halls,
    hallById,
    checkinByPlace,
    checkins,
    claimIntakes,
    hallForArea,
    hallForCheckin: (placeId: number) => checkinByPlace.get(placeId)?.hallId ?? 'T1',
    apron,
  };
  networkCache.set(layout, { key: cacheKey, network });
  return network;
}
