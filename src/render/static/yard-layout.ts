// Spatial residential lot and street-orientation solver for surrounding Peninsula neighbourhoods.
// Pure geometry (no Three.js or DOM) so both the renderer and deterministic tests share one source
// of truth for house street fronts, non-overlapping lot bounds, and road/building clearance checks.

import { finishBuild } from '../../shared/build-steps.ts';
import type { Building, Layout, PolygonData, RoadClass } from '../../shared/layout.ts';
import { ELEVATED_FROM, roadWidth } from '../../shared/road-spec.ts';
import { insidePolygon } from '../../sim/terminal/fittings.ts';
import { fitOrientedBox } from './building-details.ts';

/** Which face of a house's ridge frame (u along hl >= hw, v along hw) faces the street. */
export type FrontFace = '+u' | '-u' | '+v' | '-v' | 'none';

export interface StreetSegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cls: RoadClass;
  name?: string;
  roadHalf: number;
  curbHalf: number;
  /** True when houses can front directly onto this street (not motorways or airside roads). */
  frontage: boolean;
}

interface ObstacleBox {
  id: number;
  isHouse: boolean;
  cx: number;
  cy: number;
  ux: number;
  uy: number;
  hl: number;
  hw: number;
  rad: number;
  /** World-space corners (4 pairs) for exact projection into any neighbour's frame. */
  corners: [number, number][];
}

interface LineObstacle {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  halfWidth: number;
}

interface ExclusionPoly {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  poly: PolygonData;
}

export interface HouseLot {
  /** Stable index in YardPlan.lots and ObstacleBox.id. */
  id: number;
  /** Index into layout.buildings.boxes (divided by 6), or -1 for a mapped polygon house. */
  boxIndex: number;
  /** Mapped Building reference for a polygon house, or null for a box house. */
  building: Building | null;
  x: number;
  y: number;
  /** Ridge-axis half-length (hl >= hw), half-width, ridge heading (rad), and total height. */
  hl: number;
  hw: number;
  rot: number;
  height: number;
  hash: number;
  frontFace: FrontFace;
  /** Outward unit vector pointing from house centre toward its front yard / street. */
  fx: number;
  fy: number;
  /** Right-handed street-parallel unit vector (side = (fy, -fx), so side x front = +1). */
  sx: number;
  sy: number;
  /** House half-depth along front axis and half-width along side axis. */
  frontHalf: number;
  sideHalf: number;
  /** True when the house is a dwelling with an unobstructed frontage on a mapped street. */
  hasStreet: boolean;
  /** Distance from front wall to the nearest street's sidewalk outer edge (0 if !hasStreet). */
  streetGap: number;
  streetCls?: RoadClass;
  streetName?: string;
  /** Non-overlapping yard extents measured outward from the house walls (metres). */
  frontReach: number;
  backReach: number;
  leftReach: number;
  rightReach: number;
  backHitsRoad: boolean;
  leftHitsRoad: boolean;
  rightHitsRoad: boolean;
}

export interface YardPlan {
  lots: HouseLot[];
  byBoxIndex: Map<number, HouseLot>;
  byBuilding: Map<Building, HouseLot>;
  /**
   * True when a disc at (x, y) with `radius` clears every building (except optionally `ignoreId`),
   * every ground road + sidewalk, rail corridor, waterway, and non-residential exclusion surface.
   */
  pointClear(x: number, y: number, radius: number, ignoreId?: number): boolean;
  /**
   * True when a disc at (x, y) with `radius` clears every road + sidewalk (useful for verifying
   * lawn edges, driveways, and parked cars never spill onto a street).
   */
  clearOfRoads(x: number, y: number, radius: number): boolean;
  /** True when a disc at (x, y) with `radius` clears every building except optionally `ignoreId`. */
  clearOfBuildings(x: number, y: number, radius: number, ignoreId?: number): boolean;
  /** True when (x, y) lies inside an excluded surface (parking, water, airfield, wetland). */
  inExclusion(x: number, y: number): boolean;
}

const CELL = 40;
const FRONTAGE_CLASSES = new Set<RoadClass>(['local', 'tertiary', 'secondary', 'primary', 'service']);
const SIDEWALK_CLASSES = new Set<RoadClass>(['local', 'tertiary', 'secondary', 'primary']);
const EXCLUDED_SURFACES = new Set(['parking', 'water', 'airfield', 'wetland']);

function hash2(x: number, y: number): number {
  const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

function frac(v: number): number {
  return v - Math.floor(v);
}

function cellKey(cx: number, cy: number): number {
  return (cx + 32768) * 65536 + (cy + 32768);
}

function insertGrid(grid: Map<number, number[]>, id: number, minX: number, maxX: number, minY: number, maxY: number): void {
  const c0x = Math.floor(minX / CELL);
  const c1x = Math.floor(maxX / CELL);
  const c0y = Math.floor(minY / CELL);
  const c1y = Math.floor(maxY / CELL);
  for (let cx = c0x; cx <= c1x; cx += 1) {
    const base = (cx + 32768) * 65536;
    for (let cy = c0y; cy <= c1y; cy += 1) {
      const k = base + (cy + 32768);
      let list = grid.get(k);
      if (!list) {
        list = [];
        grid.set(k, list);
      }
      list.push(id);
    }
  }
}

function pointSegDistSq(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l2 = dx * dx + dy * dy;
  let cx = x0;
  let cy = y0;
  if (l2 > 1e-8) {
    const dot = (px - x0) * dx + (py - y0) * dy;
    if (dot >= l2) {
      cx = x1;
      cy = y1;
    } else if (dot > 0) {
      const t = dot / l2;
      cx = x0 + dx * t;
      cy = y0 + dy * t;
    }
  }
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

const segClosest = { dist: 0, cx: 0, cy: 0 };

function pointSegDistInto(px: number, py: number, x0: number, y0: number, x1: number, y1: number): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l2 = dx * dx + dy * dy;
  let cx = x0;
  let cy = y0;
  if (l2 > 1e-8) {
    const dot = (px - x0) * dx + (py - y0) * dy;
    if (dot >= l2) {
      cx = x1;
      cy = y1;
    } else if (dot > 0) {
      const t = dot / l2;
      cx = x0 + dx * t;
      cy = y0 + dy * t;
    }
  }
  segClosest.cx = cx;
  segClosest.cy = cy;
  segClosest.dist = Math.hypot(px - cx, py - cy);
}

function obbCorners(cx: number, cy: number, ux: number, uy: number, hl: number, hw: number): [number, number][] {
  const vx = -uy;
  const vy = ux;
  return [
    [cx - ux * hl - vx * hw, cy - uy * hl - vy * hw],
    [cx + ux * hl - vx * hw, cy + uy * hl - vy * hw],
    [cx + ux * hl + vx * hw, cy + uy * hl + vy * hw],
    [cx - ux * hl + vx * hw, cy - uy * hl + vy * hw],
  ];
}

/** Exact 2D segment-vs-OBB slab intersection test (inflated by `pad` metres on both axes). */
function segmentHitsObb(x0: number, y0: number, x1: number, y1: number, b: ObstacleBox, pad: number): boolean {
  const dx0 = x0 - b.cx;
  const dy0 = y0 - b.cy;
  const dx1 = x1 - b.cx;
  const dy1 = y1 - b.cy;
  const u0 = dx0 * b.ux + dy0 * b.uy;
  const v0 = -dx0 * b.uy + dy0 * b.ux;
  const u1 = dx1 * b.ux + dy1 * b.uy;
  const v1 = -dx1 * b.uy + dy1 * b.ux;
  const du = u1 - u0;
  const dv = v1 - v0;
  const hu = b.hl + pad;
  const hv = b.hw + pad;
  let tMin = 0;
  let tMax = 1;
  if (Math.abs(du) < 1e-8) {
    if (u0 < -hu || u0 > hu) return false;
  } else {
    let a = (-hu - u0) / du;
    let c = (hu - u0) / du;
    if (a > c) [a, c] = [c, a];
    tMin = Math.max(tMin, a);
    tMax = Math.min(tMax, c);
    if (tMin > tMax) return false;
  }
  if (Math.abs(dv) < 1e-8) {
    if (v0 < -hv || v0 > hv) return false;
  } else {
    let a = (-hv - v0) / dv;
    let c = (hv - v0) / dv;
    if (a > c) [a, c] = [c, a];
    tMin = Math.max(tMin, a);
    tMax = Math.min(tMax, c);
    if (tMin > tMax) return false;
  }
  return tMax >= tMin;
}

/** Match the rectangular polygon house predicate in buildings.ts so both modules stay aligned. */
export function isDetailedPolygonHouse(b: Building, ob: ReturnType<typeof fitOrientedBox>): boolean {
  return b.kind === 'house' && !b.minHeight && !(b.poly.holes?.length) && ob.area < 650 && ob.rectangularity >= 0.88 && ob.hl >= 2.2 && ob.hw >= 1.8;
}

/**
 * Derive the yard (side, front) frame from a house's ridge frame (hl >= hw, rot) and its FrontFace.
 * Always right-handed: side = (fy, -fx), so side x front = +1.
 */
export function yardFrameForFace(
  hl: number,
  hw: number,
  rot: number,
  face: FrontFace,
): { fx: number; fy: number; sx: number; sy: number; frontHalf: number; sideHalf: number } {
  const ux = Math.cos(rot);
  const uy = Math.sin(rot);
  const vx = -uy;
  const vy = ux;
  if (face === '+u') return { fx: ux, fy: uy, sx: uy, sy: -ux, frontHalf: hl, sideHalf: hw };
  if (face === '-u') return { fx: -ux, fy: -uy, sx: -uy, sy: ux, frontHalf: hl, sideHalf: hw };
  if (face === '-v') return { fx: -vx, fy: -vy, sx: -ux, sy: -uy, frontHalf: hw, sideHalf: hl };
  return { fx: vx, fy: vy, sx: ux, sy: uy, frontHalf: hw, sideHalf: hl };
}

/**
 * Solve street-aligned front orientations, non-overlapping residential lot bounds, and fast spatial
 * obstacle checks across every surrounding house in `layout`.
 */
export function planResidentialYards(
  layout: Pick<Layout, 'buildings' | 'roads' | 'land' | 'rail' | 'terminals'>,
  skip: (b: Building) => boolean = () => false,
): YardPlan {
  return finishBuild(prepareYardPlan(layout, skip));
}

export function* prepareYardPlan(
  layout: Pick<Layout, 'buildings' | 'roads' | 'land' | 'rail' | 'terminals'>,
  skip: (b: Building) => boolean = () => false,
): Generator<void, YardPlan> {
  // 1. Index all ground-level road segments.
  const segs: StreetSegment[] = [];
  const segGrid = new Map<number, number[]>();
  for (const e of layout.roads.edges) {
    if (e.tunnel) continue;
    const roadHalf = roadWidth(e) / 2;
    const curbHalf = roadHalf + (SIDEWALK_CLASSES.has(e.cls) ? 1.2 : 0.3);
    const frontage = FRONTAGE_CLASSES.has(e.cls);
    for (let i = 0; i < e.pts.length - 3; i += 3) {
      if (e.pts[i + 2] > ELEVATED_FROM || e.pts[i + 5] > ELEVATED_FROM) continue;
      const x0 = e.pts[i];
      const y0 = e.pts[i + 1];
      const x1 = e.pts[i + 3];
      const y1 = e.pts[i + 4];
      if (Math.hypot(x1 - x0, y1 - y0) < 0.1) continue;
      const id = segs.length;
      segs.push({ x0, y0, x1, y1, cls: e.cls, name: e.name, roadHalf, curbHalf, frontage });
      const pad = curbHalf + 2;
      insertGrid(segGrid, id, Math.min(x0, x1) - pad, Math.max(x0, x1) + pad, Math.min(y0, y1) - pad, Math.max(y0, y1) + pad);
    }
  }

  // 2. Index ground-level rail corridors and waterways as line obstacles.
  const lines: LineObstacle[] = [];
  const lineGrid = new Map<number, number[]>();
  for (const rl of layout.rail.lines) {
    for (let i = 0; i < rl.pts.length - 3; i += 3) {
      if (rl.pts[i + 2] > 1.5 && rl.pts[i + 5] > 1.5) continue;
      const x0 = rl.pts[i];
      const y0 = rl.pts[i + 1];
      const x1 = rl.pts[i + 3];
      const y1 = rl.pts[i + 4];
      const id = lines.length;
      const halfWidth = 4.8;
      lines.push({ x0, y0, x1, y1, halfWidth });
      insertGrid(lineGrid, id, Math.min(x0, x1) - halfWidth, Math.max(x0, x1) + halfWidth, Math.min(y0, y1) - halfWidth, Math.max(y0, y1) + halfWidth);
    }
  }
  for (const w of layout.land.waterways) {
    const halfWidth = w.width / 2 + 1.4;
    for (let i = 0; i < w.pts.length - 2; i += 2) {
      const x0 = w.pts[i];
      const y0 = w.pts[i + 1];
      const x1 = w.pts[i + 2];
      const y1 = w.pts[i + 3];
      const id = lines.length;
      lines.push({ x0, y0, x1, y1, halfWidth });
      insertGrid(lineGrid, id, Math.min(x0, x1) - halfWidth, Math.max(x0, x1) + halfWidth, Math.min(y0, y1) - halfWidth, Math.max(y0, y1) + halfWidth);
    }
  }

  // 3. Index non-residential exclusion surfaces (parking lots, water, airfield, wetlands).
  const exclusions: ExclusionPoly[] = [];
  const exGrid = new Map<number, number[]>();
  for (const s of layout.land.surfaces) {
    if (!EXCLUDED_SURFACES.has(s.kind)) continue;
    const outer = s.poly.outer;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < outer.length; i += 2) {
      const px = outer[i];
      const py = outer[i + 1];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const id = exclusions.length;
    exclusions.push({ minX, maxX, minY, maxY, poly: s.poly });
    insertGrid(exGrid, id, minX, maxX, minY, maxY);
  }

  // 4. Collect all buildings (house boxes + mapped buildings + terminals) into obstacle grid.
  const obstacles: ObstacleBox[] = [];
  const obsGrid = new Map<number, number[]>();
  const rawHouses: {
    id: number;
    boxIndex: number;
    building: Building | null;
    x: number;
    y: number;
    hl: number;
    hw: number;
    rot: number;
    height: number;
    hash: number;
  }[] = [];

  const addObstacle = (isHouse: boolean, cx: number, cy: number, hl: number, hw: number, rot: number): number => {
    const id = obstacles.length;
    const ux = Math.cos(rot);
    const uy = Math.sin(rot);
    const rad = Math.hypot(hl, hw);
    const corners = obbCorners(cx, cy, ux, uy, hl, hw);
    obstacles.push({ id, isHouse, cx, cy, ux, uy, hl, hw, rad, corners });
    insertGrid(obsGrid, id, cx - rad, cx + rad, cy - rad, cy + rad);
    return id;
  };

  // Box houses first.
  const boxes = layout.buildings.boxes;
  for (let i = 0; i < boxes.length; i += 6) {
    const x = boxes[i];
    const y = boxes[i + 1];
    const rawHl = boxes[i + 2];
    const rawHw = boxes[i + 3];
    const rawRot = boxes[i + 4];
    const height = boxes[i + 5];
    const hl = rawHl >= rawHw ? rawHl : rawHw;
    const hw = rawHl >= rawHw ? rawHw : rawHl;
    const rot = rawHl >= rawHw ? rawRot : rawRot + Math.PI / 2;
    const id = addObstacle(true, x, y, hl, hw, rot);
    rawHouses.push({ id, boxIndex: i / 6, building: null, x, y, hl, hw, rot, height, hash: hash2(x, y) });
  }

  // Mapped polygon buildings.
  for (const b of layout.buildings.buildings) {
    if (skip(b) || b.kind === 'roof') continue;
    const ob = fitOrientedBox(b.poly.outer);
    if (isDetailedPolygonHouse(b, ob)) {
      const fill = Math.sqrt(ob.rectangularity);
      const hl = ob.hl * fill;
      const hw = ob.hw * fill;
      const id = addObstacle(true, ob.cx, ob.cy, hl, hw, ob.rot);
      rawHouses.push({
        id,
        boxIndex: -1,
        building: b,
        x: ob.cx,
        y: ob.cy,
        hl,
        hw,
        rot: ob.rot,
        height: b.height,
        hash: hash2(b.poly.outer[0], b.poly.outer[1]),
      });
    } else if (!b.minHeight) {
      addObstacle(b.kind === 'house', ob.cx, ob.cy, ob.hl, ob.hw, ob.rot);
    }
  }

  // Terminals as solid obstacles.
  for (const t of layout.terminals.buildings) {
    const ob = fitOrientedBox(t.poly.outer);
    addObstacle(false, ob.cx, ob.cy, ob.hl, ob.hw, ob.rot);
  }

  const inExclusion = (px: number, py: number): boolean => {
    const list = exGrid.get(cellKey(Math.floor(px / CELL), Math.floor(py / CELL)));
    if (!list) return false;
    for (const id of list) {
      const ex = exclusions[id];
      if (px < ex.minX || px > ex.maxX || py < ex.minY || py > ex.maxY) continue;
      if (insidePolygon(ex.poly, px, py)) return true;
    }
    return false;
  };

  const clearOfRoads = (px: number, py: number, radius: number): boolean => {
    const extra = radius > 2 ? radius - 2 : 0;
    const gx0 = Math.floor((px - extra) / CELL);
    const gx1 = Math.floor((px + extra) / CELL);
    const gy0 = Math.floor((py - extra) / CELL);
    const gy1 = Math.floor((py + extra) / CELL);
    for (let gx = gx0; gx <= gx1; gx += 1) {
      const base = (gx + 32768) * 65536;
      for (let gy = gy0; gy <= gy1; gy += 1) {
        const list = segGrid.get(base + (gy + 32768));
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const s = segs[list[i]];
          const minDist = s.curbHalf + radius;
          const x0 = s.x0, x1 = s.x1;
          if (px < (x0 < x1 ? x0 : x1) - minDist || px > (x0 < x1 ? x1 : x0) + minDist) continue;
          const y0 = s.y0, y1 = s.y1;
          if (py < (y0 < y1 ? y0 : y1) - minDist || py > (y0 < y1 ? y1 : y0) + minDist) continue;
          if (pointSegDistSq(px, py, x0, y0, x1, y1) < minDist * minDist) return false;
        }
      }
    }
    return true;
  };

  const clearOfLines = (px: number, py: number, radius: number): boolean => {
    const gx0 = Math.floor((px - radius) / CELL);
    const gx1 = Math.floor((px + radius) / CELL);
    const gy0 = Math.floor((py - radius) / CELL);
    const gy1 = Math.floor((py + radius) / CELL);
    for (let gx = gx0; gx <= gx1; gx += 1) {
      const base = (gx + 32768) * 65536;
      for (let gy = gy0; gy <= gy1; gy += 1) {
        const list = lineGrid.get(base + (gy + 32768));
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const l = lines[list[i]];
          const md = l.halfWidth + radius;
          const x0 = l.x0, x1 = l.x1;
          if (px < (x0 < x1 ? x0 : x1) - md || px > (x0 < x1 ? x1 : x0) + md) continue;
          const y0 = l.y0, y1 = l.y1;
          if (py < (y0 < y1 ? y0 : y1) - md || py > (y0 < y1 ? y1 : y0) + md) continue;
          if (pointSegDistSq(px, py, x0, y0, x1, y1) < md * md) return false;
        }
      }
    }
    return true;
  };

  const clearOfBuildings = (px: number, py: number, radius: number, ignoreId = -1): boolean => {
    const gx0 = Math.floor((px - radius) / CELL);
    const gx1 = Math.floor((px + radius) / CELL);
    const gy0 = Math.floor((py - radius) / CELL);
    const gy1 = Math.floor((py + radius) / CELL);
    const r2 = radius * radius;
    for (let gx = gx0; gx <= gx1; gx += 1) {
      const base = (gx + 32768) * 65536;
      for (let gy = gy0; gy <= gy1; gy += 1) {
        const list = obsGrid.get(base + (gy + 32768));
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const id = list[i];
          if (id === ignoreId) continue;
          const b = obstacles[id];
          const dx = px - b.cx;
          const dy = py - b.cy;
          const maxR = b.rad + radius;
          if (dx * dx + dy * dy > maxR * maxR) continue;
          const u = dx * b.ux + dy * b.uy;
          const v = -dx * b.uy + dy * b.ux;
          const ex = Math.max(0, Math.abs(u) - b.hl);
          const ey = Math.max(0, Math.abs(v) - b.hw);
          if (ex * ex + ey * ey < r2) return false;
        }
      }
    }
    return true;
  };

  const pointClear = (px: number, py: number, radius: number, ignoreId = -1): boolean =>
    clearOfBuildings(px, py, radius, ignoreId) &&
    clearOfRoads(px, py, radius) &&
    clearOfLines(px, py, radius) &&
    !inExclusion(px, py);

  const obsSeen = new Uint32Array(obstacles.length);
  const segSeen = new Uint32Array(segs.length);
  let nearStamp = 0;
  const obsScratch: number[] = [];
  const segScratch: number[] = [];

  // Helper: collect unique nearby IDs from a 3x3 cell neighbourhood into reusable scratch arrays.
  const nearbyObs = (px: number, py: number, stamp: number): number[] => {
    obsScratch.length = 0;
    const cx = Math.floor(px / CELL);
    const cy = Math.floor(py / CELL);
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      const base = (gx + 32768) * 65536;
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        const list = obsGrid.get(base + (gy + 32768));
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const id = list[i];
          if (obsSeen[id] !== stamp) {
            obsSeen[id] = stamp;
            obsScratch.push(id);
          }
        }
      }
    }
    return obsScratch;
  };

  const nearbySegs = (px: number, py: number, stamp: number): number[] => {
    segScratch.length = 0;
    const cx = Math.floor(px / CELL);
    const cy = Math.floor(py / CELL);
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      const base = (gx + 32768) * 65536;
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        const list = segGrid.get(base + (gy + 32768));
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const id = list[i];
          if (segSeen[id] !== stamp) {
            segSeen[id] = stamp;
            segScratch.push(id);
          }
        }
      }
    }
    return segScratch;
  };

  // 5. Solve each house's street-facing front and exact non-overlapping yard extents.
  const lots: HouseLot[] = [];
  const byBoxIndex = new Map<number, HouseLot>();
  const byBuilding = new Map<Building, HouseLot>();

  let batch = 0;
  for (const h of rawHouses) {
    if (++batch % 840 === 0) yield;
    const isShed = h.hl < 2.6 || h.hw < 2.2 || h.height < 4.2;
    nearStamp += 1;
    const obsIds = nearbyObs(h.x, h.y, nearStamp);
    const segIds = nearbySegs(h.x, h.y, nearStamp);

    // Find best unobstructed frontage street within 28 m.
    let bestScore = Infinity;
    let bestPx = 0;
    let bestPy = 0;
    let bestCurb = 0;
    let bestCls: RoadClass | undefined;
    let bestStreetName: string | undefined;

    if (!isShed) {
      for (let si = 0; si < segIds.length; si += 1) {
        const s = segs[segIds[si]];
        if (!s.frontage) continue;
        pointSegDistInto(h.x, h.y, s.x0, s.y0, s.x1, s.y1);
        const dist = segClosest.dist;
        const px = segClosest.cx;
        const py = segClosest.cy;
        const gapFromCenter = dist - s.curbHalf;
        if (gapFromCenter - Math.max(h.hl, h.hw) > 20) continue;
        const pref = s.cls === 'local' ? 0 : s.cls === 'tertiary' ? 2.5 : s.cls === 'secondary' ? 4.5 : s.cls === 'service' ? 5.5 : 6.0;
        const score = gapFromCenter + pref;
        if (score >= bestScore) continue;

        // Exact 2D segment-vs-OBB check across 3 frontage rays (centre + left/right thirds):
        // a true inner-block house is blocked across all 3, while a corner shed beside a street house is not.
        const vx = px - h.x;
        const vy = py - h.y;
        const vLen = Math.hypot(vx, vy);
        if (vLen < 1e-3) continue;
        const tEnd = Math.max(0, (vLen - s.curbHalf) / vLen);
        const ex = h.x + vx * tEnd;
        const ey = h.y + vy * tEnd;
        const perpX = -vy / vLen;
        const perpY = vx / vLen;
        const spread = Math.min(h.hw, h.hl) * 0.55;
        let anyClear = false;
        for (const off of [0, -spread, spread]) {
          const sx0 = h.x + perpX * off;
          const sy0 = h.y + perpY * off;
          const ex0 = ex + perpX * off;
          const ey0 = ey + perpY * off;
          let rayBlocked = false;
          for (const oid of obsIds) {
            if (oid === h.id) continue;
            const ob = obstacles[oid];
            if (ob.hl * ob.hw * 4 < 24) continue; // ignore tiny corner sheds
            if (segmentHitsObb(sx0, sy0, ex0, ey0, ob, 0.35)) {
              rayBlocked = true;
              break;
            }
          }
          if (!rayBlocked) {
            anyClear = true;
            break;
          }
        }
        if (!anyClear) continue;

        bestScore = score;
        bestPx = px;
        bestPy = py;
        bestCurb = s.curbHalf;
        bestCls = s.cls;
        bestStreetName = s.name;
      }
    }

    const hasStreet = !isShed && bestScore < Infinity;
    let frontFace: FrontFace = 'none';
    if (hasStreet) {
      const ux = Math.cos(h.rot);
      const uy = Math.sin(h.rot);
      const vx = -uy;
      const vy = ux;
      const rx = bestPx - h.x;
      const ry = bestPy - h.y;
      const du = rx * ux + ry * uy;
      const dv = rx * vx + ry * vy;
      const exU = Math.abs(du) - h.hl;
      const exV = Math.abs(dv) - h.hw;
      if (exU > exV) frontFace = du >= 0 ? '+u' : '-u';
      else frontFace = dv >= 0 ? '+v' : '-v';
    } else if (!isShed) {
      frontFace = frac(h.hash * 19.3) < 0.5 ? '+v' : '-v';
    }

    const frame = yardFrameForFace(h.hl, h.hw, h.rot, frontFace === 'none' ? '+v' : frontFace);
    const { fx, fy, sx, sy, frontHalf, sideHalf } = frame;

    // Exact front-wall-to-sidewalk distance along the house's chosen front axis.
    let streetGap = 0;
    if (hasStreet) {
      const projFront = (bestPx - h.x) * fx + (bestPy - h.y) * fy;
      streetGap = Math.max(0, Math.min(18, projFront - frontHalf - bestCurb));
    }

    // Target initial yard reaches outward from the house walls.
    let hasStreetFinal = hasStreet && streetGap <= 19;
    let frontReach = isShed ? 0 : hasStreetFinal ? Math.max(0, Math.min(19, streetGap)) : 3.2;
    let backReach = isShed ? 0 : hasStreetFinal ? 10.5 + frac(h.hash * 17.3) * 4.5 : 4.2;
    let leftReach = isShed ? 0 : hasStreetFinal ? 5.2 + frac(h.hash * 23.7) * 2.8 : 3.4;
    let rightReach = isShed ? 0 : hasStreetFinal ? 5.2 + frac(h.hash * 29.1) * 2.8 : 3.4;
    let backHitsRoad = false;
    let leftHitsRoad = false;
    let rightHitsRoad = false;
    let frontBlockedByBuilding = false;

    if (!isShed && !inExclusion(h.x, h.y)) {
      // Clamp front & back first against neighbouring buildings so side spans know actual front/back depth.
      for (const oid of obsIds) {
        if (oid === h.id) continue;
        const o = obstacles[oid];
        const dx = o.cx - h.x;
        const dy = o.cy - h.y;
        const maxDist = Math.hypot(frontHalf + 18, sideHalf + 8) + o.rad;
        if (dx * dx + dy * dy > maxDist * maxDist) continue;
        let oS0 = Infinity;
        let oS1 = -Infinity;
        let oF0 = Infinity;
        let oF1 = -Infinity;
        for (const [cx, cy] of o.corners) {
          const rx = cx - h.x;
          const ry = cy - h.y;
          const ps = rx * sx + ry * sy;
          const pf = rx * fx + ry * fy;
          if (ps < oS0) oS0 = ps;
          if (ps > oS1) oS1 = ps;
          if (pf < oF0) oF0 = pf;
          if (pf > oF1) oF1 = pf;
        }
        const isSmallShed = o.hl * o.hw * 4 < 24;
        const shareFactor = o.isHouse ? 0.5 : 0.92;
        if (!isSmallShed && oS1 > -sideHalf * 0.75 && oS0 < sideHalf * 0.75) {
          if (oF0 >= frontHalf - 0.5) {
            const gap = Math.max(0, oF0 - frontHalf);
            if (oS1 > -sideHalf * 0.45 && oS0 < sideHalf * 0.45 && gap * shareFactor < frontReach - 0.5) {
              frontBlockedByBuilding = true;
            }
            frontReach = Math.min(frontReach, gap * shareFactor);
          } else if (oF1 <= -frontHalf + 0.5) {
            const gap = Math.max(0, -frontHalf - oF1);
            backReach = Math.min(backReach, gap * shareFactor);
          }
        }
      }
      if (frontBlockedByBuilding) {
        hasStreetFinal = false;
        streetGap = 0;
      }

      // Clamp left & right side yards against neighbouring buildings overlapping the lot depth.
      for (const oid of obsIds) {
        if (oid === h.id) continue;
        const o = obstacles[oid];
        const dx = o.cx - h.x;
        const dy = o.cy - h.y;
        const maxDist = Math.hypot(frontHalf + 18, sideHalf + 10) + o.rad;
        if (dx * dx + dy * dy > maxDist * maxDist) continue;
        let oS0 = Infinity;
        let oS1 = -Infinity;
        let oF0 = Infinity;
        let oF1 = -Infinity;
        for (const [cx, cy] of o.corners) {
          const rx = cx - h.x;
          const ry = cy - h.y;
          const ps = rx * sx + ry * sy;
          const pf = rx * fx + ry * fy;
          if (ps < oS0) oS0 = ps;
          if (ps > oS1) oS1 = ps;
          if (pf < oF0) oF0 = pf;
          if (pf > oF1) oF1 = pf;
        }
        const shareFactor = o.isHouse ? 0.5 : 0.92;
        if (oF1 > -frontHalf - backReach * 0.55 && oF0 < frontHalf + frontReach * 0.55) {
          if (oS0 >= sideHalf - 0.5) {
            const gap = Math.max(0, oS0 - sideHalf);
            rightReach = Math.min(rightReach, gap * shareFactor);
          } else if (oS1 <= -sideHalf + 0.5) {
            const gap = Math.max(0, -sideHalf - oS1);
            leftReach = Math.min(leftReach, gap * shareFactor);
          }
        }
      }

      // Ray-march clamp all 4 edges cleanly against every ground road sidewalk, rail track, waterway, and exclusion zone.
      const clampEdge = (
        dirX: number,
        dirY: number,
        tanX: number,
        tanY: number,
        baseDist: number,
        tanHalf: number,
        maxReach: number,
      ): { reach: number; hitRoad: boolean } => {
        if (maxReach <= 0.1) return { reach: 0, hitRoad: false };
        const probe = (d: number): { blocked: boolean; road: boolean } => {
          const bx = h.x + dirX * (baseDist + d);
          const by = h.y + dirY * (baseDist + d);
          for (const f of [-0.72, 0, 0.72]) {
            const px = bx + tanX * (tanHalf * f);
            const py = by + tanY * (tanHalf * f);
            if (!clearOfRoads(px, py, 0.05)) return { blocked: true, road: true };
            if (!clearOfLines(px, py, 0.05) || inExclusion(px, py)) return { blocked: true, road: false };
          }
          return { blocked: false, road: false };
        };
        const steps = Math.max(4, Math.ceil(maxReach / 0.8));
        let lo = 0;
        let hi = maxReach;
        let hit = false;
        let hitRoad = false;
        for (let st = 1; st <= steps; st += 1) {
          const d = (maxReach * st) / steps;
          const res = probe(d);
          if (res.blocked) {
            hi = d;
            lo = (maxReach * (st - 1)) / steps;
            hit = true;
            hitRoad = res.road;
            break;
          }
        }
        if (!hit) return { reach: maxReach, hitRoad: false };
        // Refine to ~0.05 m precision so lawns, fences, and driveways meet sidewalks cleanly.
        for (let iter = 0; iter < 4; iter += 1) {
          const mid = (lo + hi) * 0.5;
          const res = probe(mid);
          if (res.blocked) {
            hi = mid;
            if (res.road) hitRoad = true;
          } else {
            lo = mid;
          }
        }
        return { reach: lo, hitRoad };
      };

      const fr = clampEdge(fx, fy, sx, sy, frontHalf, sideHalf, frontReach);
      frontReach = fr.reach;
      const bk = clampEdge(-fx, -fy, sx, sy, frontHalf, sideHalf, backReach);
      backReach = bk.reach;
      backHitsRoad = bk.hitRoad;
      const lt = clampEdge(-sx, -sy, fx, fy, sideHalf, frontHalf + backReach * 0.35, leftReach);
      leftReach = lt.reach;
      leftHitsRoad = lt.hitRoad;
      const rt = clampEdge(sx, sy, fx, fy, sideHalf, frontHalf + backReach * 0.35, rightReach);
      rightReach = rt.reach;
      rightHitsRoad = rt.hitRoad;
    } else if (!isShed) {
      frontReach = 0;
      backReach = 0;
      leftReach = 0;
      rightReach = 0;
    }

    const lot: HouseLot = {
      id: h.id,
      boxIndex: h.boxIndex,
      building: h.building,
      x: h.x,
      y: h.y,
      hl: h.hl,
      hw: h.hw,
      rot: h.rot,
      height: h.height,
      hash: h.hash,
      frontFace,
      fx,
      fy,
      sx,
      sy,
      frontHalf,
      sideHalf,
      hasStreet: hasStreetFinal,
      streetGap,
      streetCls: bestCls,
      streetName: bestStreetName,
      frontReach,
      backReach,
      leftReach,
      rightReach,
      backHitsRoad,
      leftHitsRoad,
      rightHitsRoad,
    };
    lots.push(lot);
    if (h.boxIndex >= 0) byBoxIndex.set(h.boxIndex, lot);
    if (h.building) byBuilding.set(h.building, lot);
  }

  return {
    lots,
    byBoxIndex,
    byBuilding,
    pointClear,
    clearOfRoads,
    clearOfBuildings,
    inExclusion,
  };
}
