// Curbside walking between stopped curb vehicles (drop-off and pick-up), terminal sidewalks,
// raised center islands, zebra crosswalks and open terminal entrance doors. Pure simulation
// (no three.js or DOM): couples stopped curb vehicles to departing and arriving parties so
// cars hold while passengers alight, unload/load luggage at the trunk, and say goodbye, then
// pull out and drive off. When `RoadSim` runs standalone (`people: false`), road physics stay
// completely untouched.

import { KERB_RISE, type CurbCrosswalk, type CurbStrip } from '../../shared/curb-decks.ts';
import { CURB_DOOR_HALF, curbPassage, splitCurbWalls, type CurbDoor } from '../../shared/curb-doors.ts';
import type { IndoorFloor, Layout } from '../../shared/layout.ts';
import type { Paving } from '../../shared/paving.ts';
import { UNREACHABLE } from '../behaviour/walking/grid.ts';
import type { Obstacles } from '../behaviour/walking/obstacles.ts';
import { cellToTake } from '../behaviour/walking/steering.ts';
import { CONFIG } from '../config.ts';
import type { Rng } from '../rng.ts';
import { PURPOSE } from '../roads/airport.ts';
import type { RoadSim } from '../roads/roads.ts';
import type { Vehicle, VehicleKind } from '../roads/traffic.ts';
import type { CurbAction, CurbWaypoint, People } from './people.ts';
import { FLOOR, type Place, type TerminalPlan } from './plan.ts';

/** Lateral offset from a kerb rim when alighting from or boarding a stopped vehicle, metres. */
const KERB_ALIGHT = 0.8;
/** Lateral offset along a sidewalk promenade from its kerb rim (clamped to half width), metres. */
const PROMENADE_OFFSET = 2.2;
/** Lateral offset from an island or sidewalk rim at a crosswalk curb-cut, metres. */
const CROSSWALK_CUT_OFFSET = 0.7;
/** Oncoming vehicle lookahead along the inner kerb roadway before a pedestrian steps onto a zebra crosswalk, metres. */
const CROSSWALK_LOOKAHEAD = 18;
/** Distance past a crosswalk centerline while a moving vehicle still clears the stripes, metres. */
const CROSSWALK_BEHIND = 4;
/** Probability of using a center island (via zebra crosswalk) when no stopped curb vehicle is matched. */
const KERB_ISLAND_SHARE = 0.25;

export interface DoorAnchor {
  index: number;
  door: CurbDoor;
  floorIdx: number;
  stripIndex: number;
  stripS: number;
  cell: number;
  cx: number;
  cy: number;
  /** Lazily registered People distance field id for Arrivals walking out to this door. */
  fieldId: number;
  /** Lazily registered People point id right inside this door, facing outward. */
  pointId: number;
  /** Inward threshold waypoints from sidewalk `outside` through the open doorway to `(cx, cy)`. */
  entry: readonly CurbWaypoint[];
  /** Where the walk out of the doorway joins the walk along the curb. */
  promenade: CurbWaypoint;
}

interface CrosswalkLink {
  cw: CurbCrosswalk;
  islandIndex: number;
  islandS: number;
  sidewalkIndex: number;
  sidewalkS: number;
  islandCut: CurbWaypoint;
  mid: CurbWaypoint;
  sidewalkCut: CurbWaypoint;
}

interface EdgeLinkRef {
  linkId: number;
  reversed: boolean;
  len: number;
}

interface VehicleCurbHold {
  vehicle: Vehicle;
  building: number;
  floor: IndoorFloor;
  purpose: number;
  kind: 'sidewalk' | 'island';
  stripIndex: number;
  sDoor: number;
  sTrunk: number;
  stoppedAt: number;
  closesAt: number;
  /** Capacity and claims count people on bus and shuttle pick-ups, parties elsewhere. */
  bySeat: boolean;
  capacity: number;
  claimed: number;
  active: Set<number>;
  released: boolean;
}

export interface CurbRoute {
  anchor: DoorAnchor;
  points: CurbWaypoint[];
  fromVehicle: boolean;
  viaCrosswalk: boolean;
  /** Coupled stopped road vehicle id, or -1 for kerb fallback. */
  vehicleId: number;
  /** True when the route includes a rear-trunk luggage unload step (bags start at 0 until `unloadBags` fires). */
  unloadsBags: boolean;
}

export interface CurbOutRoute {
  points: CurbWaypoint[];
  toVehicle: boolean;
  viaCrosswalk: boolean;
  /** Coupled waiting pick-up road vehicle id, or -1 for kerb fallback. */
  vehicleId: number;
}

export interface CurbWalkStats {
  fromVehicle: number;
  fromKerb: number;
  toVehicle: number;
  toKerb: number;
  viaCrosswalk: number;
  crosswalkYields: number;
  bagsUnloaded: number;
  goodbyes: number;
  dropOffsReleased: number;
  bagsLoaded: number;
  pickUpsReleased: number;
}

function partyCapacity(kind: VehicleKind): number {
  if (kind === 'bus') return 5;
  if (kind === 'shuttle') return 3;
  if (kind === 'van') return 2;
  return 1;
}

function pointInQuad(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const cross = (px: number, py: number, qx: number, qy: number): number =>
    (qx - px) * (y - py) - (qy - py) * (x - px);
  const c1 = cross(ax, ay, bx, by);
  const c2 = cross(bx, by, cx, cy);
  const c3 = cross(cx, cy, dx, dy);
  const c4 = cross(dx, dy, ax, ay);
  return (c1 >= -1e-4 && c2 >= -1e-4 && c3 >= -1e-4 && c4 >= -1e-4) ||
    (c1 <= 1e-4 && c2 <= 1e-4 && c3 <= 1e-4 && c4 <= 1e-4);
}

function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number): { dist: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
  return { dist: Math.hypot(x - (ax + dx * t), y - (ay + dy * t)), t };
}

/** Project `(x, y)` onto a sidewalk or center island strip, returning distance (`0` if inside), longitudinal `s`, and surface `z`. */
function projectOnStrip(strip: CurbStrip, x: number, y: number): { dist: number; s: number; z: number } {
  const secs = strip.sections;
  let bestDist = Infinity;
  let bestS = secs[0]?.s ?? 0;
  let bestZ = secs[0]?.za ?? 0;
  for (let i = 1; i < secs.length; i += 1) {
    const p = secs[i - 1];
    const q = secs[i];
    const m0x = (p.ax + p.bx) * 0.5;
    const m0y = (p.ay + p.by) * 0.5;
    const m1x = (q.ax + q.bx) * 0.5;
    const m1y = (q.ay + q.by) * 0.5;
    const midProj = segDist(x, y, m0x, m0y, m1x, m1y);
    const tMid = midProj.t;
    const ax = p.ax + (q.ax - p.ax) * tMid;
    const ay = p.ay + (q.ay - p.ay) * tMid;
    const bx = p.bx + (q.bx - p.bx) * tMid;
    const by = p.by + (q.by - p.by) * tMid;
    const za = p.za + (q.za - p.za) * tMid;
    const zb = p.zb + (q.zb - p.zb) * tMid;
    const cross = segDist(x, y, ax, ay, bx, by);
    const zHere = za + (zb - za) * cross.t;
    if (pointInQuad(x, y, p.ax, p.ay, q.ax, q.ay, q.bx, q.by, p.bx, p.by)) {
      return { dist: 0, s: p.s + (q.s - p.s) * tMid, z: zHere };
    }
    const dA = segDist(x, y, p.ax, p.ay, q.ax, q.ay);
    const dB = segDist(x, y, p.bx, p.by, q.bx, q.by);
    const edgeBest = dA.dist <= dB.dist
      ? { dist: dA.dist, s: p.s + (q.s - p.s) * dA.t, z: p.za + (q.za - p.za) * dA.t }
      : { dist: dB.dist, s: p.s + (q.s - p.s) * dB.t, z: p.zb + (q.zb - p.zb) * dB.t };
    if (edgeBest.dist < bestDist) {
      bestDist = edgeBest.dist;
      bestS = edgeBest.s;
      bestZ = edgeBest.z;
    }
  }
  return { dist: bestDist, s: bestS, z: bestZ };
}

/** Sample a point along a sidewalk or island strip at longitudinal distance `s`, at normalized fraction `u ∈ [0, 1]` from edge A to edge B. */
function stripPointAt(strip: CurbStrip, s: number, u: number): CurbWaypoint {
  const secs = strip.sections;
  const last = secs.length - 1;
  const clamped = Math.max(secs[0].s, Math.min(secs[last].s, s));
  let seg = last - 1;
  for (let i = 0; i < last; i += 1) {
    if (secs[i + 1].s >= clamped) {
      seg = i;
      break;
    }
  }
  const p = secs[seg];
  const q = secs[seg + 1];
  const span = q.s - p.s;
  const t = span > 1e-6 ? Math.max(0, Math.min(1, (clamped - p.s) / span)) : 0;
  const ax = p.ax + (q.ax - p.ax) * t;
  const ay = p.ay + (q.ay - p.ay) * t;
  const za = p.za + (q.za - p.za) * t;
  const bx = p.bx + (q.bx - p.bx) * t;
  const by = p.by + (q.by - p.by) * t;
  const zb = p.zb + (q.zb - p.zb) * t;
  return {
    x: ax + (bx - ax) * u,
    y: ay + (by - ay) * u,
    height: za + (zb - za) * u,
  };
}

/** Facing angle from a sidewalk or center island at `s` directly toward the vehicle stopped at its kerb rim (`edge A`). */
function faceKerb(strip: CurbStrip, s: number): number {
  const rim = stripPointAt(strip, s, 0);
  const inward = stripPointAt(strip, s, 0.25);
  return Math.atan2(rim.y - inward.y, rim.x - inward.x);
}

/** Sample a point along a sidewalk or island strip at longitudinal distance `s`, offset `fromEdge` inward from edge `side`, staying clear of road paving. */
function sampleStrip(
  strip: CurbStrip,
  s: number,
  fromEdge: number,
  side: 'A' | 'B',
  paving: Paving,
): CurbWaypoint {
  const secs = strip.sections;
  const last = secs.length - 1;
  const clamped = Math.max(secs[0].s, Math.min(secs[last].s, s));
  let seg = last - 1;
  for (let i = 0; i < last; i += 1) {
    if (secs[i + 1].s >= clamped) {
      seg = i;
      break;
    }
  }
  const p = secs[seg];
  const q = secs[seg + 1];
  const span = q.s - p.s;
  const t = span > 1e-6 ? Math.max(0, Math.min(1, (clamped - p.s) / span)) : 0;
  const width = Math.hypot(
    p.bx + (q.bx - p.bx) * t - (p.ax + (q.ax - p.ax) * t),
    p.by + (q.by - p.by) * t - (p.ay + (q.ay - p.ay) * t),
  );
  const baseU = width > 1e-4
    ? side === 'A'
      ? Math.min(fromEdge, width * 0.5) / width
      : 1 - Math.min(fromEdge, width * 0.5) / width
    : 0.5;
  const first = stripPointAt(strip, clamped, baseU);
  if (paving.clear(first.x, first.y, first.height, 0.35)) return first;
  const candidates = strip.kind === 'sidewalk'
    ? [0.2, 0.3, 0.4, Math.max(baseU, 0.5), 0.65, 0.8, 0.92]
    : [0.5, side === 'A' ? 0.4 : 0.6, side === 'A' ? 0.6 : 0.4];
  for (const u of candidates) {
    const pt = stripPointAt(strip, clamped, u);
    if (paving.clear(pt.x, pt.y, pt.height, 0.35)) return pt;
  }
  if (paving.clear(first.x, first.y, first.height)) return first;
  for (const u of candidates) {
    const pt = stripPointAt(strip, clamped, u);
    if (paving.clear(pt.x, pt.y, pt.height)) return pt;
  }
  // Where a strip's tip meets a merging ramp and no lateral offset is clear of paving at `s`,
  // slide along the strip to the nearest longitudinal position clear of live asphalt.
  for (const ds of [1, -1, 2, -2, 3, -3, 4, -4, 6, -6, 8, -8]) {
    const sAlt = Math.max(secs[0].s, Math.min(secs[last].s, clamped + ds));
    for (const u of [baseU, ...candidates]) {
      const pt = stripPointAt(strip, sAlt, u);
      if (paving.clear(pt.x, pt.y, pt.height, 0.25)) return pt;
    }
  }
  return first;
}

/** Pick a point on `strip` at `s` offset `fromEdge` from `side`, clear of road paving and of any room/obstacle encroaching on the kerb side of the strip. */
function clearStripPoint(
  strip: CurbStrip,
  s: number,
  fromEdge: number,
  side: 'A' | 'B',
  paving: Paving,
  obs?: Obstacles,
): CurbWaypoint {
  const pt = sampleStrip(strip, s, fromEdge, side, paving);
  if (!obs || strip.kind !== 'sidewalk') return pt;
  const a = stripPointAt(strip, s, 0);
  const b = stripPointAt(strip, s, 1);
  const width = Math.hypot(b.x - a.x, b.y - a.y);
  if (width < 2 || width > 10) return pt;
  const probe = stripPointAt(strip, s, Math.min(0.9, 4.5 / width));
  if (!obs.crosses(pt.x, pt.y, probe.x, probe.y)) return pt;
  for (const u of [0.78, 0.88, 0.94]) {
    const alt = stripPointAt(strip, s, u);
    if (paving.clear(alt.x, alt.y, alt.height, 0.25) && !obs.crosses(alt.x, alt.y, probe.x, probe.y)) return alt;
  }
  return pt;
}

/** Trace waypoints strictly along a sidewalk or island strip from `sFrom` to `sTo`, following every curve section and stepping laterally around any obstacle encroaching on the strip. */
function traceStrip(
  strip: CurbStrip,
  sFrom: number,
  sTo: number,
  fromKerb: number,
  paving: Paving,
  obs?: Obstacles,
): CurbWaypoint[] {
  const sValues: number[] = [sFrom];
  const secs = strip.sections;
  if (sTo >= sFrom) {
    for (let i = 0; i < secs.length; i += 1) {
      if (secs[i].s > sFrom + 0.5 && secs[i].s < sTo - 0.5) sValues.push(secs[i].s);
    }
  } else {
    for (let i = secs.length - 1; i >= 0; i -= 1) {
      if (secs[i].s < sFrom - 0.5 && secs[i].s > sTo + 0.5) sValues.push(secs[i].s);
    }
  }
  sValues.push(sTo);

  const out: CurbWaypoint[] = [];
  const altOffsets = strip.kind === 'sidewalk' ? [0.78, 0.88, 0.94, 0.62, 0.18] : [0.5, 0.72, 0.28];
  const clearSeg = (a: CurbWaypoint, b: CurbWaypoint): boolean => {
    if (obs?.crosses(a.x, a.y, b.x, b.y)) return false;
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    const mh = (a.height + b.height) * 0.5;
    return paving.clear(b.x, b.y, b.height, 0.2) && paving.clear(mx, my, mh, 0.15);
  };

  for (let i = 0; i < sValues.length; i += 1) {
    const sHere = sValues[i];
    const base = clearStripPoint(strip, sHere, fromKerb, 'A', paving, obs);
    const prev = out.at(-1);
    if (!prev || clearSeg(prev, base)) {
      out.push(base);
      continue;
    }
    const sPrev = sValues[i - 1];
    let routed = false;
    for (const u of altOffsets) {
      const nextAlt = stripPointAt(strip, sHere, u);
      if (!paving.clear(nextAlt.x, nextAlt.y, nextAlt.height, 0.25)) continue;
      if (clearSeg(prev, nextAlt)) {
        out.push(nextAlt);
        routed = true;
        break;
      }
      const sidestep = stripPointAt(strip, sPrev, u);
      if (paving.clear(sidestep.x, sidestep.y, sidestep.height, 0.25) && clearSeg(prev, sidestep) && clearSeg(sidestep, nextAlt)) {
        out.push(sidestep, nextAlt);
        routed = true;
        break;
      }
    }
    if (!routed) out.push(base);
  }
  return out;
}

/** Remove consecutive near-identical plain waypoints while preserving dwell, action and crosswalk markers. */
function cleanRoute(points: readonly CurbWaypoint[]): CurbWaypoint[] {
  const out: CurbWaypoint[] = [];
  for (const pt of points) {
    const prev = out.at(-1);
    const keepDistinct = Boolean(pt.dwell || pt.action || prev?.dwell || prev?.action);
    if (!keepDistinct && prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.25 && Math.abs(pt.height - prev.height) < 0.1) {
      if (pt.crosswalk && !prev.crosswalk) prev.crosswalk = pt.crosswalk;
      continue;
    }
    out.push({ ...pt });
  }
  return out;
}

export class CurbWalks {
  readonly doors: DoorAnchor[] = [];
  readonly arrivalFront: ReturnType<typeof splitCurbWalls>;
  readonly arrivalPromenades: CurbWaypoint[][];
  readonly stats: CurbWalkStats = {
    fromVehicle: 0,
    fromKerb: 0,
    toVehicle: 0,
    toKerb: 0,
    viaCrosswalk: 0,
    crosswalkYields: 0,
    bagsUnloaded: 0,
    goodbyes: 0,
    dropOffsReleased: 0,
    bagsLoaded: 0,
    pickUpsReleased: 0,
  };
  private readonly layout: Layout;
  private readonly plan: TerminalPlan;
  private readonly people: People;
  private readonly obstacles: readonly Obstacles[];
  private readonly doorsByBF = new Map<string, DoorAnchor[]>();
  private readonly doorsByStrip = new Map<number, DoorAnchor[]>();
  private readonly crosswalksByIsland = new Map<number, CrosswalkLink[]>();
  private readonly crosswalksBySidewalk = new Map<number, CrosswalkLink[]>();
  private readonly sidewalksByEdge = new Map<number, number[]>();
  private readonly islandsByEdge = new Map<number, number[]>();
  private roads: RoadSim | null = null;
  private readonly edgeLinks = new Map<number, EdgeLinkRef[]>();
  private readonly holds = new Map<number, VehicleCurbHold>();
  private readonly personHold = new Map<number, { vehicleId: number; direction: 'dropOff' | 'pickUp' }>();
  private now = 0;

  constructor(layout: Layout, plan: TerminalPlan, people: People, obstacles: readonly Obstacles[], glass: readonly [number, number, number, number][]) {
    this.layout = layout;
    this.plan = plan;
    this.people = people;
    this.obstacles = obstacles;
    const decks = plan.curbDecks;
    const paving = plan.paving;

    decks.sidewalks.forEach((sw, i) => {
      const list = this.sidewalksByEdge.get(sw.edge) ?? [];
      list.push(i);
      this.sidewalksByEdge.set(sw.edge, list);
    });
    decks.islands.forEach((isl, i) => {
      const list = this.islandsByEdge.get(isl.edge) ?? [];
      list.push(i);
      this.islandsByEdge.set(isl.edge, list);
    });

    // 1. Link each painted zebra crosswalk to its center island and terminal sidewalk strips.
    for (const cw of decks.crosswalks) {
      const [ix, iy] = cw.islandPoint;
      const [sx, sy] = cw.sidewalkPoint;
      let islandIndex = -1;
      let islandDist = Infinity;
      let islandS = 0;
      decks.islands.forEach((isl, idx) => {
        if (isl.building !== cw.building || isl.floor !== cw.floor || isl.edge !== cw.outerEdge) return;
        const proj = projectOnStrip(isl, ix, iy);
        if (proj.dist < islandDist) {
          islandDist = proj.dist;
          islandIndex = idx;
          islandS = proj.s;
        }
      });
      let sidewalkIndex = -1;
      let sidewalkDist = Infinity;
      let sidewalkS = 0;
      decks.sidewalks.forEach((sw, idx) => {
        if (sw.building !== cw.building || sw.floor !== cw.floor) return;
        const proj = projectOnStrip(sw, sx, sy);
        if (proj.dist < sidewalkDist) {
          sidewalkDist = proj.dist;
          sidewalkIndex = idx;
          sidewalkS = proj.s;
        }
      });
      if (islandIndex < 0 || sidewalkIndex < 0 || islandDist > 3.5 || sidewalkDist > 3.5) continue;
      const islandCut = sampleStrip(decks.islands[islandIndex], islandS, CROSSWALK_CUT_OFFSET, 'B', paving);
      const sidewalkCut = sampleStrip(decks.sidewalks[sidewalkIndex], sidewalkS, CROSSWALK_CUT_OFFSET, 'A', paving);
      const link: CrosswalkLink = {
        cw,
        islandIndex,
        islandS,
        sidewalkIndex,
        sidewalkS,
        islandCut,
        mid: { x: cw.x, y: cw.y, height: cw.z },
        sidewalkCut,
      };
      const byIsl = this.crosswalksByIsland.get(islandIndex) ?? [];
      byIsl.push(link);
      this.crosswalksByIsland.set(islandIndex, byIsl);
      const bySw = this.crosswalksBySidewalk.get(sidewalkIndex) ?? [];
      bySw.push(link);
      this.crosswalksBySidewalk.set(sidewalkIndex, bySw);
    }

    // 2. Build obstacle-free indoor-to-sidewalk DoorAnchors for every usable CurbDoor.
    for (const door of plan.curbDoors) {
      const floorIdx = door.floor === 'arrivals' ? FLOOR.arrivals : FLOOR.landside;
      const grid = plan.grids[floorIdx];
      const obs = obstacles[floorIdx];
      if (!grid) continue;

      let stripIndex = -1;
      let bestDist = Infinity;
      let stripS = 0;
      let outZ = door.height;
      decks.sidewalks.forEach((sw, idx) => {
        if (sw.building !== door.building || sw.floor !== door.floor) return;
        const proj = projectOnStrip(sw, door.outsideX, door.outsideY);
        if (proj.dist < bestDist) {
          bestDist = proj.dist;
          stripIndex = idx;
          stripS = proj.s;
          outZ = proj.z;
        }
      });
      if (stripIndex < 0 || bestDist > 6) continue;

      const cell = cellToTake(grid, door.insideX, door.insideY, 6, obs);
      if (cell < 0) continue;
      const cx = grid.cx[cell];
      const cy = grid.cy[cell];
      const cellH = plan.heights[floorIdx][cell];

      const outDot = (door.shellX - door.x) * door.nx + (door.shellY - door.y) * door.ny;
      const raw: CurbWaypoint[] = [{ x: door.outsideX, y: door.outsideY, height: outZ }];
      if (outDot < -0.25) {
        raw.push({ x: door.x, y: door.y, height: door.height });
        raw.push({ x: door.shellX, y: door.shellY, height: door.height });
      } else if (outDot > 0.25) {
        raw.push({ x: door.shellX, y: door.shellY, height: door.height });
        raw.push({ x: door.x, y: door.y, height: door.height });
      } else {
        raw.push({ x: door.x, y: door.y, height: door.height });
      }
      raw.push({ x: door.insideX, y: door.insideY, height: cellH });
      raw.push({ x: cx, y: cy, height: cellH });
      const entry = cleanRoute(raw);

      const promenadeAtDoor = sampleStrip(decks.sidewalks[stripIndex], stripS, PROMENADE_OFFSET, 'A', paving);
      let blocked = obs?.crosses(promenadeAtDoor.x, promenadeAtDoor.y, entry[0].x, entry[0].y) ?? false;
      for (let i = 0; !blocked && i < entry.length; i += 1) {
        if (!paving.clear(entry[i].x, entry[i].y, entry[i].height)) {
          blocked = true;
          break;
        }
        if (i > 0 && obs?.crosses(entry[i - 1].x, entry[i - 1].y, entry[i].x, entry[i].y)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const anchor: DoorAnchor = {
        index: this.doors.length,
        door,
        floorIdx,
        stripIndex,
        stripS,
        cell,
        cx,
        cy,
        fieldId: -1,
        pointId: -1,
        entry,
        promenade: clearStripPoint(decks.sidewalks[stripIndex], stripS, PROMENADE_OFFSET, 'A', paving, obs),
      };
      this.doors.push(anchor);
      const key = `${door.building}:${door.floor}`;
      const byBF = this.doorsByBF.get(key) ?? [];
      byBF.push(anchor);
      this.doorsByBF.set(key, byBF);
      const byStrip = this.doorsByStrip.get(stripIndex) ?? [];
      byStrip.push(anchor);
      this.doorsByStrip.set(stripIndex, byStrip);
    }

    // A projecting hall can cross the threshold, and even the promenade between
    // doors at a bend in the sidewalk. Leave the walk open through both.
    this.arrivalPromenades = decks.sidewalks
      .filter((sw, i) => sw.floor === 'arrivals' && this.doorsByStrip.has(i))
      .map((sw) => traceStrip(sw, sw.from, sw.to, PROMENADE_OFFSET, paving, obstacles[FLOOR.arrivals]));
    const passages = this.doors.filter((a) => a.door.floor === 'arrivals')
      .flatMap((a) => curbPassage([a.promenade, ...a.entry]));
    for (const path of this.arrivalPromenades) passages.push(...curbPassage(path, 1));
    this.arrivalFront = splitCurbWalls(glass, plan.curbDoors.filter((d) => d.floor === 'arrivals'), CURB_DOOR_HALF, passages);
  }

  /** Attach live road traffic so curbside walkers alight from stopped drop-off vehicles, unload/load trunks, say goodbye, release vehicles to drive off, and yield at crosswalks. */
  connectRoads(roads: RoadSim): void {
    this.roads = roads;
    this.edgeLinks.clear();
    this.holds.clear();
    this.personHold.clear();
    const edges = this.layout.roads.edges;
    for (const link of roads.net.links) {
      const e = edges[link.edge];
      if (!e) continue;
      const reversed = Math.hypot(link.pts[0] - e.pts[0], link.pts[1] - e.pts[1]) > 1;
      const list = this.edgeLinks.get(link.edge) ?? [];
      list.push({ linkId: link.id, reversed, len: link.len });
      this.edgeLinks.set(link.edge, list);
    }
    this.listenForArrivals(roads);
  }

  /** Restore arrivals without resetting cars already waiting at the curb. */
  listenForArrivals(roads: RoadSim): void {
    const prevArrive = roads.traffic.onArrive;
    roads.traffic.onArrive = (vehicle) => {
      prevArrive?.(vehicle);
      this.registerVehicle(vehicle, this.now);
    };
  }

  hasRoads(): boolean {
    return this.roads !== null;
  }

  /** Whether live road traffic is attached and actively running on the map. */
  hasActiveRoads(): boolean {
    return this.roads !== null && this.roads.traffic.vehicles.length > 0;
  }

  /** The road vehicle id currently coupled to `person`, or `-1`. */
  vehicleFor(person: number): number {
    return this.personHold.get(person)?.vehicleId ?? -1;
  }

  /** Read-only summary of a curb walker's coupled drop-off or pick-up vehicle, or null. */
  boundInfo(person: number): { vehicleId: number; direction: 'dropOff' | 'pickUp'; building: number; kind: 'sidewalk' | 'island' } | null {
    const link = this.personHold.get(person);
    if (!link) return null;
    const hold = this.holds.get(link.vehicleId);
    return { vehicleId: link.vehicleId, direction: link.direction, building: hold?.building ?? -1, kind: hold?.kind ?? 'sidewalk' };
  }

  /** Keep stopped curb vehicle holds synchronized with live traffic and capped against kerb deadlocks. */
  step(now: number): void {
    this.now = now;
    const roads = this.roads;
    if (!roads) return;
    for (const v of roads.traffic.vehicles) {
      if (v.gone || v.stoppedUntil < 0 || v.v > 0.1) continue;
      if (v.purpose !== PURPOSE.dropOff && v.purpose !== PURPOSE.pickUp) continue;
      if (!this.holds.has(v.id)) this.registerVehicle(v, now);
    }
    for (const [id, hold] of this.holds) {
      const v = hold.vehicle;
      if (v.gone || v.stoppedUntil < 0) {
        this.holds.delete(id);
        continue;
      }
      // A partly filled bus may have boarded its last party some time ago.
      if (hold.bySeat && !hold.released && hold.claimed > 0 && !hold.active.size && now >= hold.closesAt) {
        this.releaseVehicle(hold, now);
      }
      if (hold.active.size > 0 && !hold.released && v.stoppedUntil < now + 3) {
        const cap = hold.stoppedAt + (hold.purpose === PURPOSE.dropOff ? CONFIG.curbDropOff.maxDropHold : CONFIG.curbDropOff.maxPickUpHold);
        // Held to its cap, a few seconds at a time; and past it, no longer than `lastSteps.wait`
        // more, while someone it waits for is on the last steps of their walk to it. On 8 December
        // a van at an arrivals island pulled out at its cap from under two parties 4 m and 9 m
        // from its door, held up at the crossing on their way.
        const until = now >= cap - 3 && this.onLastSteps(hold) ? cap + CONFIG.curbDropOff.lastSteps.wait : cap;
        if (now < until) v.stoppedUntil = Math.min(until, now + 6);
      }
    }
  }

  /** Whether anyone a vehicle is held for is within `lastSteps.within` metres of the end of their walk to it. */
  private onLastSteps(hold: VehicleCurbHold): boolean {
    for (const person of hold.active) {
      const end = this.people.alive[person] ? this.people.curbTarget(person) : null;
      if (end && Math.hypot(end.x - this.people.x[person], end.y - this.people.y[person]) <= CONFIG.curbDropOff.lastSteps.within) return true;
    }
    return false;
  }

  private registerVehicle(v: Vehicle, now: number): void {
    const roads = this.roads;
    if (!roads || v.gone || v.stoppedUntil < 0 || v.v > 0.1) return;
    if (v.purpose !== PURPOSE.dropOff && v.purpose !== PURPOSE.pickUp) return;
    const link = roads.net.links[v.link];
    const e = this.layout.roads.edges[link.edge];
    if (!e?.curb) return;
    const reversed = Math.hypot(link.pts[0] - e.pts[0], link.pts[1] - e.pts[1]) > 1;
    const sDoorLink = Math.max(0, v.s - v.length * 0.45);
    const sTrunkLink = Math.max(0, v.s - v.length - 0.35);
    const sDoor = reversed ? link.len - sDoorLink : sDoorLink;
    const sTrunk = reversed ? link.len - sTrunkLink : sTrunkLink;
    const decks = this.plan.curbDecks;

    let kind: 'sidewalk' | 'island' | null = null;
    let stripIndex = -1;
    const swIds = this.sidewalksByEdge.get(link.edge);
    if (swIds) {
      for (const swIdx of swIds) {
        const sw = decks.sidewalks[swIdx];
        if (sDoor >= sw.from + 0.5 && sDoor <= sw.to - 0.5) {
          kind = 'sidewalk';
          stripIndex = swIdx;
          break;
        }
      }
    }
    if (kind === null) {
      const islIds = this.islandsByEdge.get(link.edge);
      if (islIds) {
        for (const islIdx of islIds) {
          const isl = decks.islands[islIdx];
          if (sDoor >= isl.from + 0.5 && sDoor <= isl.to - 0.5) {
            kind = 'island';
            stripIndex = islIdx;
            break;
          }
        }
      }
    }
    if (kind === null || stripIndex < 0) return;

    const cfg = CONFIG.curbDropOff;
    const seats = v.purpose === PURPOSE.pickUp && (v.kind === 'bus' || v.kind === 'shuttle') ? cfg.pickUpSeats[v.kind] : undefined;
    this.holds.set(v.id, {
      vehicle: v,
      building: e.curb.building,
      floor: e.curb.floor,
      purpose: v.purpose,
      kind,
      stripIndex,
      sDoor,
      sTrunk,
      stoppedAt: now,
      closesAt: now + (v.purpose === PURPOSE.dropOff ? cfg.maxDropHold - 22 : cfg.maxPickUpHold - cfg.pickUpMargin),
      bySeat: seats !== undefined,
      capacity: seats ?? partyCapacity(v.kind),
      claimed: 0,
      active: new Set(),
      released: false,
    });
  }

  /** Whether an unclaimed stopped drop-off vehicle is currently waiting at `building`'s Departures curb. */
  hasOpenDropOff(building: number, targetField: Uint16Array): boolean {
    const candidates = (this.doorsByBF.get(`${building}:departures`) ?? []).filter((a) => targetField[a.cell] !== UNREACHABLE);
    if (!candidates.length) return false;
    const allowedSw = new Set(candidates.map((a) => a.stripIndex));
    return this.openHolds(building, 'departures', PURPOSE.dropOff, allowedSw).length > 0;
  }

  /** Bind `person` to its coupled curb vehicle and hold the vehicle while they unload/load or walk out. */
  bindPerson(person: number, vehicleId: number, direction: 'dropOff' | 'pickUp', now: number): void {
    const hold = this.holds.get(vehicleId);
    if (!hold || hold.released || hold.vehicle.gone || hold.vehicle.stoppedUntil < 0) return;
    const spaces = hold.bySeat ? this.people.size[person] : 1;
    if (hold.claimed + spaces > hold.capacity) return;
    hold.claimed += spaces;
    hold.active.add(person);
    this.personHold.set(person, { vehicleId, direction });
    const cap = hold.stoppedAt + (direction === 'dropOff' ? CONFIG.curbDropOff.maxDropHold : CONFIG.curbDropOff.maxPickUpHold);
    const need = now + (direction === 'dropOff' ? 24 : CONFIG.curbDropOff.pickUpMargin);
    if (hold.vehicle.stoppedUntil < need) hold.vehicle.stoppedUntil = Math.min(cap, need);
  }

  /** Called by `Terminals` when a curb action fires (`unloadBags`, `loadBags`, `farewellDone`). */
  onAction(person: number, action: CurbAction, now: number): void {
    if (action === 'unloadBags') {
      this.stats.bagsUnloaded += 1;
      return;
    }
    if (action === 'loadBags') {
      this.stats.bagsLoaded += 1;
      return;
    }
    const link = this.personHold.get(person);
    if (!link) return;
    if (link.direction === 'dropOff') this.stats.goodbyes += 1;
    this.releasePerson(person, now);
  }

  /** Clean up any coupled vehicle hold if a person leaves or is removed mid-walk. */
  forgetPerson(person: number, now: number): void {
    this.releasePerson(person, now);
  }

  private releasePerson(person: number, now: number): void {
    const link = this.personHold.get(person);
    if (!link) return;
    this.personHold.delete(person);
    const hold = this.holds.get(link.vehicleId);
    if (!hold) return;
    hold.active.delete(person);
    if (hold.active.size > 0 || hold.released || hold.vehicle.gone || hold.vehicle.stoppedUntil < 0) return;
    if (hold.bySeat && hold.claimed < hold.capacity && now < hold.closesAt) {
      // Keep taking groups through gaps between walks, even if the first one has already boarded.
      hold.vehicle.stoppedUntil = hold.closesAt + CONFIG.curbDropOff.driveOffDelay;
      return;
    }
    if (hold.claimed >= hold.capacity || now - hold.stoppedAt >= 12) this.releaseVehicle(hold, now);
  }

  private releaseVehicle(hold: VehicleCurbHold, now: number): void {
    hold.released = true;
    hold.vehicle.stoppedUntil = now + CONFIG.curbDropOff.driveOffDelay;
    if (hold.purpose === PURPOSE.dropOff) this.stats.dropOffsReleased += 1;
    else this.stats.pickUpsReleased += 1;
  }

  doorAt(index: number): DoorAnchor | undefined {
    return this.doors[index];
  }

  /** Whether traffic on `innerEdge` leaves a safe gap across the zebra crosswalk at `innerS`. */
  crosswalkClear(innerEdge: number, innerS: number): boolean {
    const roads = this.roads;
    if (!roads) return true;
    const refs = this.edgeLinks.get(innerEdge);
    if (!refs?.length) return true;
    for (const v of roads.traffic.vehicles) {
      if (v.gone || v.v <= 0.3) continue;
      for (const ref of refs) {
        if (v.link !== ref.linkId) continue;
        const edgeS = ref.reversed ? ref.len - v.s : v.s;
        const dir = ref.reversed ? -1 : 1;
        const ahead = (innerS - edgeS) * dir;
        if (ahead >= -CROSSWALK_BEHIND && ahead <= CROSSWALK_LOOKAHEAD) {
          this.stats.crosswalkYields += 1;
          return false;
        }
      }
    }
    return true;
  }

  /** Find unclaimed (or remaining-capacity) stopped curb vehicles serving usable sidewalks or crosswalk-linked islands. */
  private openHolds(
    building: number,
    floor: IndoorFloor,
    purpose: number,
    allowedSidewalks: ReadonlySet<number>,
    partySize = 1,
  ): VehicleCurbHold[] {
    if (!this.roads) return [];
    const out: VehicleCurbHold[] = [];
    for (const hold of this.holds.values()) {
      const v = hold.vehicle;
      if (hold.released || hold.claimed + (hold.bySeat ? partySize : 1) > hold.capacity) continue;
      if (v.gone || v.stoppedUntil < 0 || v.v > 0.1) continue;
      if (hold.building !== building || hold.floor !== floor || hold.purpose !== purpose) continue;
      if (this.now > hold.closesAt) continue;
      if (hold.kind === 'sidewalk') {
        if (allowedSidewalks.has(hold.stripIndex)) out.push(hold);
      } else {
        const cws = this.crosswalksByIsland.get(hold.stripIndex);
        if (cws?.some((cw) => allowedSidewalks.has(cw.sidewalkIndex))) out.push(hold);
      }
    }
    return out;
  }

  /** Clamp door and trunk `s` cleanly inside `strip` so the trunk step is always visible and on-strip. */
  private carStations(strip: CurbStrip, sDoorRaw: number, sTrunkRaw: number): { sDoor: number; sTrunk: number } {
    const lo = strip.from + 0.8;
    const hi = strip.to - 0.8;
    const sDoor = Math.max(lo, Math.min(hi, sDoorRaw));
    let sTrunk = Math.max(lo, Math.min(hi, sTrunkRaw));
    if (Math.abs(sTrunk - sDoor) < 0.8 && hi - lo >= 2) {
      const dir = sTrunkRaw >= sDoorRaw ? 1 : -1;
      const alt = sDoor + dir * 1.5;
      sTrunk = alt >= lo && alt <= hi ? alt : Math.max(lo, Math.min(hi, sDoor - dir * 1.5));
    }
    return { sDoor, sTrunk };
  }

  /**
   * Plan a departing party's outdoor curb lifecycle: step out beside a stopped drop-off vehicle,
   * unload suitcases from its rear trunk, pause beside the car to say goodbye (releasing THAT car
   * to drive off), then walk along the sidewalk (and across a zebra crosswalk from a center island)
   * through an open Departures door.
   */
  inwardRoute(building: number, targetField: Uint16Array, rng: Rng, hasBags = false): CurbRoute | null {
    const candidates = (this.doorsByBF.get(`${building}:departures`) ?? []).filter((a) => targetField[a.cell] !== UNREACHABLE);
    if (!candidates.length) return null;

    const decks = this.plan.curbDecks;
    const paving = this.plan.paving;
    const doorsBySw = new Map<number, DoorAnchor[]>();
    for (const a of candidates) {
      const list = doorsBySw.get(a.stripIndex) ?? [];
      list.push(a);
      doorsBySw.set(a.stripIndex, list);
    }
    const allowedSw = new Set(doorsBySw.keys());

    const pickDoorOnStrip = (swIdx: number, sAt: number): DoorAnchor => {
      const list = doorsBySw.get(swIdx)!;
      if (list.length === 1) return list[0];
      const sorted = [...list].sort((p, q) => Math.abs(p.stripS - sAt) - Math.abs(q.stripS - sAt));
      return sorted.length > 1 && Math.abs(sorted[1].stripS - sAt) < 25 && rng.chance(0.3) ? sorted[1] : sorted[0];
    };

    const open = this.openHolds(building, 'departures', PURPOSE.dropOff, allowedSw);
    const fresh = open.filter((h) => h.claimed === 0);
    const pool = fresh.length ? fresh : open;

    let kind: 'sidewalk' | 'island';
    let stripIndex: number;
    let sStart: number;
    let sTrunk = 0;
    let fromVehicle = false;
    let vehicleId = -1;

    if (pool.length) {
      const chosen = rng.pick(pool);
      kind = chosen.kind;
      stripIndex = chosen.stripIndex;
      const strip = kind === 'sidewalk' ? decks.sidewalks[stripIndex] : decks.islands[stripIndex];
      const stations = this.carStations(strip, chosen.sDoor, chosen.sTrunk);
      sStart = stations.sDoor;
      sTrunk = stations.sTrunk;
      fromVehicle = true;
      vehicleId = chosen.vehicle.id;
    } else {
      const usableIslands: number[] = [];
      decks.islands.forEach((isl, idx) => {
        if (isl.building !== building || isl.floor !== 'departures') return;
        if (this.crosswalksByIsland.get(idx)?.some((cw) => allowedSw.has(cw.sidewalkIndex))) usableIslands.push(idx);
      });
      if (usableIslands.length && rng.chance(KERB_ISLAND_SHARE)) {
        kind = 'island';
        stripIndex = rng.pick(usableIslands);
        const isl = decks.islands[stripIndex];
        sStart = rng.range(isl.from + Math.min(2, (isl.to - isl.from) * 0.2), isl.to - Math.min(2, (isl.to - isl.from) * 0.2));
      } else {
        kind = 'sidewalk';
        const anchor = rng.pick(candidates);
        stripIndex = anchor.stripIndex;
        const sw = decks.sidewalks[stripIndex];
        const lo = Math.max(sw.from + 1.5, anchor.stripS - 22);
        const hi = Math.min(sw.to - 1.5, anchor.stripS + 22);
        sStart = hi > lo ? rng.range(lo, hi) : anchor.stripS;
      }
    }

    const waypoints: CurbWaypoint[] = [];
    let anchor: DoorAnchor;
    let viaCrosswalk = false;
    const unloadsBags = fromVehicle && hasBags;
    const obs = this.obstacles[FLOOR.landside];
    const startStrip = kind === 'sidewalk' ? decks.sidewalks[stripIndex] : decks.islands[stripIndex];
    const doorPt = kind === 'sidewalk'
      ? clearStripPoint(startStrip, sStart, KERB_ALIGHT, 'A', paving, obs)
      : sampleStrip(startStrip, sStart, KERB_ALIGHT, 'A', paving);

    if (fromVehicle) {
      const faceDoor = faceKerb(startStrip, sStart);
      const cfg = CONFIG.curbDropOff;
      if (hasBags) {
        const trunkPt = kind === 'sidewalk'
          ? clearStripPoint(startStrip, sTrunk, KERB_ALIGHT, 'A', paving, obs)
          : sampleStrip(startStrip, sTrunk, KERB_ALIGHT, 'A', paving);
        const faceTrunk = faceKerb(startStrip, sTrunk);
        waypoints.push({ ...doorPt, dwell: rng.range(...cfg.alight), face: faceDoor });
        waypoints.push({ ...trunkPt, dwell: rng.range(...cfg.trunk), face: faceTrunk, action: 'unloadBags' });
        waypoints.push({ ...doorPt, dwell: rng.range(...cfg.goodbye), face: faceDoor, action: 'farewellDone' });
      } else {
        waypoints.push({
          ...doorPt,
          dwell: rng.range(...cfg.alight) + rng.range(...cfg.goodbye),
          face: faceDoor,
          action: 'farewellDone',
        });
      }
    } else {
      waypoints.push(doorPt);
    }

    if (kind === 'island') {
      const isl = decks.islands[stripIndex];
      const cws = (this.crosswalksByIsland.get(stripIndex) ?? []).filter((cw) => allowedSw.has(cw.sidewalkIndex));
      const cw = cws.reduce((best, cur) => (Math.abs(cur.islandS - sStart) < Math.abs(best.islandS - sStart) ? cur : best));
      const sw = decks.sidewalks[cw.sidewalkIndex];
      anchor = pickDoorOnStrip(cw.sidewalkIndex, cw.sidewalkS);
      viaCrosswalk = true;

      waypoints.push(...traceStrip(isl, sStart, cw.islandS, PROMENADE_OFFSET, paving, obs));
      waypoints.push({ ...cw.islandCut, crosswalk: { innerEdge: cw.cw.innerEdge, innerS: cw.cw.innerS } });
      waypoints.push(cw.mid);
      waypoints.push(cw.sidewalkCut);
      waypoints.push(...traceStrip(sw, cw.sidewalkS, anchor.stripS, PROMENADE_OFFSET, paving, obs));
      waypoints.push(...anchor.entry);
    } else {
      const sw = decks.sidewalks[stripIndex];
      anchor = pickDoorOnStrip(stripIndex, sStart);
      waypoints.push(...traceStrip(sw, sStart, anchor.stripS, PROMENADE_OFFSET, paving, obs));
      waypoints.push(...anchor.entry);
    }

    if (fromVehicle) this.stats.fromVehicle += 1;
    else this.stats.fromKerb += 1;
    if (viaCrosswalk) this.stats.viaCrosswalk += 1;
    return { anchor, points: cleanRoute(waypoints), fromVehicle, viaCrosswalk, vehicleId, unloadsBags };
  }

  /**
   * Pick an Arrivals entrance door reachable in `way`'s connected component, lazily registering its
   * indoor distance field and threshold point on `People`.
   */
  pickArrivalsDoor(way: Place, wayField: Uint16Array, rng: Rng, partySize: number): DoorAnchor | null {
    const building = this.plan.buildingAt(way.x, way.y);
    let pool = (this.doorsByBF.get(`${building}:arrivals`) ?? []).filter((a) => wayField[a.cell] !== UNREACHABLE);
    if (!pool.length) {
      pool = this.doors.filter((a) => a.floorIdx === FLOOR.arrivals && wayField[a.cell] !== UNREACHABLE && Math.hypot(a.cx - way.x, a.cy - way.y) < 140);
    }
    if (!pool.length) return null;

    const allowedSw = new Set(pool.map((a) => a.stripIndex));
    const open = this.openHolds(building, 'arrivals', PURPOSE.pickUp, allowedSw, partySize);
    let chosen: DoorAnchor;
    if (open.length) {
      const car = rng.pick(open);
      const targetSw = car.kind === 'sidewalk'
        ? car.stripIndex
        : (this.crosswalksByIsland.get(car.stripIndex) ?? []).find((cw) => allowedSw.has(cw.sidewalkIndex))?.sidewalkIndex ?? -1;
      const targetS = car.kind === 'sidewalk'
        ? car.sDoor
        : (this.crosswalksByIsland.get(car.stripIndex) ?? []).find((cw) => cw.sidewalkIndex === targetSw)?.sidewalkS ?? 0;
      const onSw = pool.filter((a) => a.stripIndex === targetSw);
      if (onSw.length) {
        onSw.sort((p, q) => Math.abs(p.stripS - targetS) - Math.abs(q.stripS - targetS));
        chosen = onSw[0];
      } else {
        chosen = rng.pick(pool);
      }
    } else {
      const sorted = [...pool].sort((p, q) => Math.hypot(p.cx - way.x, p.cy - way.y) - Math.hypot(q.cx - way.x, q.cy - way.y));
      chosen = rng.pick(sorted.slice(0, Math.min(3, sorted.length)));
    }

    if (chosen.fieldId < 0) {
      chosen.fieldId = this.people.addGoalField(FLOOR.arrivals, [chosen.cell], chosen.cx, chosen.cy);
      chosen.pointId = this.people.addPoint(chosen.cx, chosen.cy, Math.atan2(chosen.door.ny, chosen.door.nx));
    }
    return chosen;
  }

  /**
   * Plan an arriving party's outdoor walk from just inside an Arrivals door out onto the Arrivals
   * sidewalk (and across an Arrivals zebra crosswalk when picked up on the outer center island) to
   * a waiting pick-up vehicle, pausing at the rear trunk to load luggage and stepping in to release
   * the vehicle to drive off.
   */
  outwardRoute(anchor: DoorAnchor, rng: Rng, hasBags: boolean, partySize: number): CurbOutRoute {
    const decks = this.plan.curbDecks;
    const paving = this.plan.paving;
    const sw = decks.sidewalks[anchor.stripIndex];
    const allowedSw = new Set([anchor.stripIndex]);
    const open = this.openHolds(anchor.door.building, 'arrivals', PURPOSE.pickUp, allowedSw, partySize);

    const waypoints: CurbWaypoint[] = [...anchor.entry].reverse().map((pt) => ({ x: pt.x, y: pt.y, height: pt.height }));
    let toVehicle = false;
    let viaCrosswalk = false;
    let vehicleId = -1;

    let kind: 'sidewalk' | 'island' = 'sidewalk';
    let targetIsland = -1;
    let targetS = anchor.stripS;
    let sTrunk = anchor.stripS;

    if (open.length) {
      let best: VehicleCurbHold | null = null;
      let bestDistance = Infinity;
      let bestPreferred = false;
      const maxHold = CONFIG.curbDropOff.maxPickUpHold;
      for (const c of open) {
        let walkDist = Infinity;
        let usesCrosswalk = false;
        if (c.kind === 'sidewalk') {
          walkDist = Math.abs(c.sDoor - anchor.stripS);
        } else {
          const cws = (this.crosswalksByIsland.get(c.stripIndex) ?? []).filter((cw) => cw.sidewalkIndex === anchor.stripIndex);
          for (const cw of cws) {
            const d = Math.abs(cw.sidewalkS - anchor.stripS) + Math.abs(c.sDoor - cw.islandS) + 12;
            if (d < walkDist) {
              walkDist = d;
              usesCrosswalk = true;
            }
          }
        }
        // Only couple to a pick-up vehicle the passenger can reach, load and board before `maxPickUpHold`.
        const estSeconds = walkDist / 1.1 + (usesCrosswalk ? 11 : 0) + (hasBags ? 10 : 4);
        if (walkDist > 85 || this.now - c.stoppedAt + estSeconds + 11 > maxHold) continue;
        // Only rank reachable rides. A bus with spare seats competes with unclaimed
        // cars, and a partly filled van is still available if none of those is in reach.
        const preferred = c.bySeat || c.claimed === 0;
        if (preferred !== bestPreferred ? preferred : walkDist < bestDistance) {
          bestDistance = walkDist;
          bestPreferred = preferred;
          best = c;
        }
      }
      if (best) {
        kind = best.kind;
        targetIsland = best.kind === 'island' ? best.stripIndex : -1;
        const targetStrip = kind === 'sidewalk' ? sw : decks.islands[targetIsland];
        const stations = this.carStations(targetStrip, best.sDoor, best.sTrunk);
        targetS = stations.sDoor;
        sTrunk = stations.sTrunk;
        toVehicle = true;
        vehicleId = best.vehicle.id;
      }
    }
    if (!toVehicle) {
      const cws = this.crosswalksBySidewalk.get(anchor.stripIndex) ?? [];
      if (cws.length && rng.chance(KERB_ISLAND_SHARE)) {
        const cw = cws.reduce((best, cur) => (Math.abs(cur.sidewalkS - anchor.stripS) < Math.abs(best.sidewalkS - anchor.stripS) ? cur : best));
        kind = 'island';
        targetIsland = cw.islandIndex;
        const isl = decks.islands[targetIsland];
        const lo = Math.max(isl.from + 1.5, cw.islandS - 16);
        const hi = Math.min(isl.to - 1.5, cw.islandS + 16);
        targetS = hi > lo ? rng.range(lo, hi) : cw.islandS;
      } else {
        const lo = Math.max(sw.from + 1.5, anchor.stripS - 18);
        const hi = Math.min(sw.to - 1.5, anchor.stripS + 18);
        targetS = hi > lo ? rng.range(lo, hi) : anchor.stripS;
      }
    }

    const obs = this.obstacles[FLOOR.arrivals];
    let endStrip: CurbStrip = sw;
    const approachS = toVehicle && hasBags ? sTrunk : targetS;
    if (kind === 'island' && targetIsland >= 0) {
      const cws = (this.crosswalksByIsland.get(targetIsland) ?? []).filter((cw) => cw.sidewalkIndex === anchor.stripIndex);
      if (cws.length) {
        const cw = cws.reduce((best, cur) => (
          Math.abs(cur.sidewalkS - anchor.stripS) + Math.abs(cur.islandS - approachS) <
          Math.abs(best.sidewalkS - anchor.stripS) + Math.abs(best.islandS - approachS) ? cur : best
        ));
        const isl = decks.islands[targetIsland];
        endStrip = isl;
        viaCrosswalk = true;
        waypoints.push(...traceStrip(sw, anchor.stripS, cw.sidewalkS, PROMENADE_OFFSET, paving, obs));
        waypoints.push({ ...cw.sidewalkCut, crosswalk: { innerEdge: cw.cw.innerEdge, innerS: cw.cw.innerS } });
        waypoints.push(cw.mid);
        waypoints.push(cw.islandCut);
        waypoints.push(...traceStrip(isl, cw.islandS, approachS, PROMENADE_OFFSET, paving, obs));
      } else {
        toVehicle = false;
        vehicleId = -1;
      }
    } else {
      waypoints.push(...traceStrip(sw, anchor.stripS, approachS, PROMENADE_OFFSET, paving, obs));
    }

    const doorPt = endStrip.kind === 'sidewalk'
      ? clearStripPoint(endStrip, targetS, KERB_ALIGHT, 'A', paving, obs)
      : sampleStrip(endStrip, targetS, KERB_ALIGHT, 'A', paving);

    if (toVehicle) {
      const cfg = CONFIG.curbDropOff;
      const faceDoor = faceKerb(endStrip, targetS);
      if (hasBags) {
        const trunkPt = endStrip.kind === 'sidewalk'
          ? clearStripPoint(endStrip, sTrunk, KERB_ALIGHT, 'A', paving, obs)
          : sampleStrip(endStrip, sTrunk, KERB_ALIGHT, 'A', paving);
        const faceTrunk = faceKerb(endStrip, sTrunk);
        waypoints.push({ ...trunkPt, dwell: rng.range(...cfg.trunk), face: faceTrunk, action: 'loadBags' });
      }
      waypoints.push({ ...doorPt, dwell: rng.range(...cfg.board), face: faceDoor, action: 'farewellDone' });
    } else {
      waypoints.push(doorPt);
    }

    if (toVehicle) this.stats.toVehicle += 1;
    else this.stats.toKerb += 1;
    if (viaCrosswalk) this.stats.viaCrosswalk += 1;
    return { points: cleanRoute(waypoints), toVehicle, viaCrosswalk, vehicleId };
  }
}

export { KERB_RISE };
