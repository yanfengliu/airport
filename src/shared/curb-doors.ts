// Terminal curb entrance doors and walk-through vestibules, derived from mapped OSM entrance POIs,
// curbside sidewalks (curb-decks.ts) and terminal building outlines. Pure geometry (no three.js or
// DOM), shared by the exterior shells, cutaway interiors, navigation plan, simulation and tests.

import { withinConvex } from './convex.ts';
import { flatRingDistance } from './geo.ts';
import type { Building, ClosedRoom, IndoorFloor, IndoorWall, Layout, TerminalBuilding } from './layout.ts';
import { pavingOf, type Paving } from './paving.ts';
import type { CurbDecks, CurbStrip } from './curb-decks.ts';
import { buildingStoreys } from './storeys.ts';

type Wall = [number, number, number, number];
type Interval = [number, number];

/** Half-width of a terminal curb entrance doorway, metres (3.2 m automatic double sliding doors). */
export const CURB_DOOR_HALF = 1.6;
/** Clear height of a terminal curb entrance doorway above the interior floor, metres. */
export const CURB_DOOR_HEIGHT = 2.8;
/** Minimum spacing between two entrance doors on the same floor of a building, metres. */
const DOOR_DEDUP = 7;
/** Spacing for evenly distributed doors along a curb frontage that has no mapped door POIs, metres. */
const FALLBACK_SPACING = 34;
/** Inset from each end of a curb frontage before placing a fallback door, metres. */
const FALLBACK_INSET = 12;
/** Maximum area of a closed indoor room that may be reclassified as a walk-through entrance vestibule, m². */
const MAX_VESTIBULE_AREA = 60;
/** Maximum distance from a curb doorway to a small multi-door room for it to be its entrance vestibule, metres. */
const MAX_VESTIBULE_DIST = 6.5;

export interface CurbDoor {
  building: number;
  floor: IndoorFloor;
  /** Elevation of the interior floor threshold, metres. */
  height: number;
  /** Door centre on the building's `poly.outer` (used by cutaway glazing and navigation). */
  x: number;
  y: number;
  /** Door centre on the exterior shell wall (equals `(x, y)` except where a multi-part shell sits offset, e.g. International Terminal drum vestibules). */
  shellX: number;
  shellY: number;
  /** Outward unit normal pointing from the building interior toward the sidewalk/curb. */
  nx: number;
  ny: number;
  /** Point on the sidewalk outside the doorway (1.4 m outward from the exterior shell). */
  outsideX: number;
  outsideY: number;
  /** Point inside the terminal past the doorway (2.2 m inward from `poly.outer`). */
  insideX: number;
  insideY: number;
}

function pointInRing(x: number, y: number, ring: readonly number[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function ringArea(ring: readonly number[]): number {
  let twice = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    twice += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  }
  return Math.abs(twice / 2);
}

/** Nearest point on a polygon outer ring, plus unit outward normal (pointing outside the polygon). */
function nearestOnBuilding(
  x: number,
  y: number,
  ring: readonly number[],
): { x: number; y: number; nx: number; ny: number; dist: number } {
  let bestD = Infinity;
  let bx = x;
  let by = y;
  let bnx = 0;
  let bny = 1;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const [ax, ay, dx, dy] = [ring[i], ring[i + 1], ring[j] - ring[i], ring[j + 1] - ring[i + 1]];
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (len * len)));
    const px = ax + dx * t;
    const py = ay + dy * t;
    const d = Math.hypot(x - px, y - py);
    if (d < bestD) {
      bestD = d;
      bx = px;
      by = py;
      // Pick whichever perpendicular points outside the ring.
      let nx = dy / len;
      let ny = -dx / len;
      if (pointInRing(px + nx * 0.4, py + ny * 0.4, ring)) {
        nx = -nx;
        ny = -ny;
      }
      bnx = nx;
      bny = ny;
    }
  }
  return { x: bx, y: by, nx: bnx, ny: bny, dist: bestD };
}

/** Expected 0-indexed OSM level for a terminal floor height (0 ground, 1 first upper, 2 second upper). */
function osmLevelForHeight(h: number): number {
  if (h < 3) return 0;
  if (h < 10) return 1;
  return 2;
}

/**
 * Multi-part exterior shell buildings belonging to a terminal (such as the International Terminal
 * Main Hall's six stacked shell parts including its Level 3 glass drum vestibules), keyed by
 * terminal building index. Pure geometry shared by the exterior renderer and navigation plan.
 */
export function terminalShellParts(
  layout: Pick<Layout, 'terminals' | 'buildings'>,
): Map<number, Building[]> {
  const result = new Map<number, Building[]>();
  const hallIdx = layout.terminals.buildings.findIndex((b) => b.name === 'International Terminal Main Hall');
  if (hallIdx < 0) return result;
  const hallRing = layout.terminals.buildings[hallIdx].poly.outer;
  const parts: Building[] = [];
  for (const b of layout.buildings.buildings) {
    const outer = b.poly.outer;
    const count = outer.length / 2;
    if (count < 3) continue;
    let within = 0;
    for (let i = 0; i < outer.length; i += 2) {
      const x = outer[i];
      const y = outer[i + 1];
      if (pointInRing(x, y, hallRing) || flatRingDistance(x, y, hallRing) <= 1) within += 1;
    }
    if (within >= 0.8 * count) parts.push(b);
  }
  if (parts.length) result.set(hallIdx, parts);
  return result;
}

/** Nearest point on any sidewalk's building-edge B for `(building, floor)`, returning its distance and kerb direction. */
function nearestSidewalkEdge(
  x: number,
  y: number,
  strips: readonly CurbStrip[],
): { dist: number; towardCurbX: number; towardCurbY: number } {
  let bestD = Infinity;
  let cx = 0;
  let cy = 0;
  for (const sw of strips) {
    for (let i = 1; i < sw.sections.length; i += 1) {
      const a = sw.sections[i - 1];
      const b = sw.sections[i];
      const dx = b.bx - a.bx;
      const dy = b.by - a.by;
      const t = Math.max(0, Math.min(1, ((x - a.bx) * dx + (y - a.by) * dy) / (dx * dx + dy * dy || 1)));
      const px = a.bx + dx * t;
      const py = a.by + dy * t;
      const d = Math.hypot(x - px, y - py);
      if (d < bestD) {
        bestD = d;
        const ax = a.ax + (b.ax - a.ax) * t;
        const ay = a.ay + (b.ay - a.ay) * t;
        const dl = Math.hypot(ax - px, ay - py) || 1;
        cx = (ax - px) / dl;
        cy = (ay - py) / dl;
      }
    }
  }
  return { dist: bestD, towardCurbX: cx, towardCurbY: cy };
}

/** Distance from `(x, y)` to the nearest inner curb roadway polyline of `(building, floor)`. */
function nearestInnerRoad(
  x: number,
  y: number,
  edges: readonly Layout['roads']['edges'][number][],
  roles: ReadonlyMap<number, 'inner' | 'outer'>,
  building: number,
  floor: IndoorFloor,
): { dist: number; towardRoadX: number; towardRoadY: number } {
  let bestD = Infinity;
  let tx = 0;
  let ty = 0;
  for (const [edgeId, role] of roles) {
    if (role !== 'inner') continue;
    const e = edges[edgeId];
    if (e.curb?.building !== building || e.curb.floor !== floor) continue;
    const pts = e.pts;
    for (let i = 3; i < pts.length; i += 3) {
      const [ax, ay, bx, by] = [pts[i - 3], pts[i - 2], pts[i], pts[i + 1]];
      const dx = bx - ax;
      const dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const rx = ax + dx * t;
      const ry = ay + dy * t;
      const d = Math.hypot(x - rx, y - ry);
      if (d < bestD) {
        bestD = d;
        const dl = d || 1;
        tx = (rx - x) / dl;
        ty = (ry - y) / dl;
      }
    }
  }
  return { dist: bestD, towardRoadX: tx, towardRoadY: ty };
}

/**
 * Derive all terminal curbside entrance doors across every building and floor from mapped OSM door
 * POIs and curbside sidewalk geometry. When `shellParts` (such as International Main Hall's
 * multi-level parts) are passed, `shellX/shellY` snap to the exterior shell face at that storey.
 */
export function buildCurbDoors(
  layout: Pick<Layout, 'roads' | 'terminals'>,
  decks: CurbDecks,
  shellParts: ReadonlyMap<number, readonly Pick<Building, 'poly' | 'minHeight' | 'height'>[]> = new Map(),
  paving: Paving = pavingOf(layout.roads.edges),
): CurbDoor[] {
  const buildings = layout.terminals.buildings;
  const storeys = buildingStoreys(buildings);
  const doorPois = (layout.terminals.pois ?? []).filter((p) => p.kind === 'door');
  const doors: CurbDoor[] = [];

  const curbGroups = new Set<string>();
  for (const [edgeId, role] of decks.roles) {
    if (role !== 'inner') continue;
    const c = layout.roads.edges[edgeId].curb;
    if (c) curbGroups.add(`${c.building}:${c.floor}`);
  }

  for (const key of [...curbGroups].sort()) {
    const [bStr, floorStr] = key.split(':');
    const bi = Number(bStr);
    const floor = floorStr as IndoorFloor;
    const b: TerminalBuilding = buildings[bi];
    const height = storeys[bi][floor === 'departures' ? 1 : 0];
    const wantLevel = osmLevelForHeight(height);
    const swList = decks.sidewalks.filter((s) => s.building === bi && s.floor === floor);
    const parts = (shellParts.get(bi) ?? []).filter((p) => {
      const lo = (p.minHeight ?? 0) === 13 ? 12.18 : (p.minHeight ?? 0);
      const hi = (p.minHeight ?? 0) === 7 && p.height === 13 ? 11.75 : p.height;
      return height >= lo - 0.3 && height <= hi - 1;
    });

    const groupDoors: CurbDoor[] = [];
    const addDoor = (rawX: number, rawY: number, snapShellToRaw: boolean): void => {
      const onRing = nearestOnBuilding(rawX, rawY, b.poly.outer);
      if (groupDoors.some((d) => Math.hypot(d.x - onRing.x, d.y - onRing.y) < DOOR_DEDUP)) return;
      let shellX = snapShellToRaw ? rawX : onRing.x;
      let shellY = snapShellToRaw ? rawY : onRing.y;
      if (parts.length) {
        let bestPartD = Infinity;
        for (const p of parts) {
          const hit = nearestOnBuilding(shellX, shellY, p.poly.outer);
          if (hit.dist < bestPartD) {
            bestPartD = hit.dist;
            shellX = hit.x;
            shellY = hit.y;
          }
        }
      }
      // Outward point stands clear of BOTH the cutaway wall and exterior shell on the sidewalk side.
      const outDot = (shellX - onRing.x) * onRing.nx + (shellY - onRing.y) * onRing.ny;
      const outBaseX = outDot > 0 ? shellX : onRing.x;
      const outBaseY = outDot > 0 ? shellY : onRing.y;
      // Never cut a doorway where an overhanging roof puts the facade directly over live asphalt:
      // require clear pedestrian space right outside the threshold (at least 0.55 m off any road).
      if (
        !paving.clear(onRing.x, onRing.y, height, 0.15) ||
        !paving.clear(outBaseX + onRing.nx * 0.55, outBaseY + onRing.ny * 0.55, height, 0.1)
      ) {
        return;
      }
      // Choose outward sidewalk point up to 1.6 m from the threshold while staying clear of asphalt.
      let outStep = 0.55;
      for (const tryStep of [1.6, 1.1, 0.8]) {
        if (paving.clear(outBaseX + onRing.nx * tryStep, outBaseY + onRing.ny * tryStep, height, 0.1)) {
          outStep = tryStep;
          break;
        }
      }
      // Inward point stands inside BOTH the cutaway wall and any offset drum shell.
      const inBaseX = outDot < 0 ? shellX : onRing.x;
      const inBaseY = outDot < 0 ? shellY : onRing.y;
      groupDoors.push({
        building: bi,
        floor,
        height,
        x: onRing.x,
        y: onRing.y,
        shellX,
        shellY,
        nx: onRing.nx,
        ny: onRing.ny,
        outsideX: outBaseX + onRing.nx * outStep,
        outsideY: outBaseY + onRing.ny * outStep,
        insideX: inBaseX - onRing.nx * 2.4,
        insideY: inBaseY - onRing.ny * 2.4,
      });
    };

    // 1. Collect real mapped OSM entrance door POIs along this building's curb frontage.
    const candidates = doorPois
      .filter((p) => {
        if (p.level !== wantLevel) return false;
        const dRing = flatRingDistance(p.x, p.y, b.poly.outer);
        if (dRing > 4.0) return false;
        const sw = nearestSidewalkEdge(p.x, p.y, swList);
        const rd = nearestInnerRoad(p.x, p.y, layout.roads.edges, decks.roles, bi, floor);
        if (sw.dist > 5.0 && rd.dist > 11.0) return false;
        // Door's outward normal on the building must face toward the curb (not an opposite/side facade).
        const onRing = nearestOnBuilding(p.x, p.y, b.poly.outer);
        const dirX = sw.dist < Infinity ? sw.towardCurbX : rd.towardRoadX;
        const dirY = sw.dist < Infinity ? sw.towardCurbY : rd.towardRoadY;
        return onRing.nx * dirX + onRing.ny * dirY > 0.35;
      })
      .sort((a, c) => a.x - c.x || a.y - c.y);

    for (const p of candidates) {
      // If a multi-part shell sits right on this POI (e.g. International Terminal's 5 glass drums),
      // preserve the POI as the shell door centre while projecting onto b.poly.outer for cutaway.
      const onShellPart = parts.some((part) => flatRingDistance(p.x, p.y, part.poly.outer) < 0.8);
      addDoor(p.x, p.y, onShellPart);
    }

    // 2. Fill any long curb sidewalk stretch that lacks mapped OSM door POIs (such as International
    //    Arrivals, ground-level domestic stretches with sparse OSM doors, or synthetic layouts).
    for (const sw of swList) {
      const secs = sw.sections;
      if (secs.length < 2) continue;
      // Cumulative distance along the building edge B of this sidewalk strip.
      const cum = new Array<number>(secs.length).fill(0);
      for (let i = 1; i < secs.length; i += 1) {
        cum[i] = cum[i - 1] + Math.hypot(secs[i].bx - secs[i - 1].bx, secs[i].by - secs[i - 1].by);
      }
      const total = cum[secs.length - 1];
      if (total < 14) continue;
      const usable = total - 2 * Math.min(FALLBACK_INSET, total * 0.25);
      const count = usable > 0 ? Math.max(1, Math.round(usable / FALLBACK_SPACING) + 1) : 1;
      for (let k = 0; k < count; k += 1) {
        const target = count === 1 ? total / 2 : Math.min(FALLBACK_INSET, total * 0.25) + (usable * k) / (count - 1);
        let seg = secs.length - 2;
        for (let i = 0; i < secs.length - 1; i += 1) {
          if (cum[i + 1] >= target) {
            seg = i;
            break;
          }
        }
        const span = cum[seg + 1] - cum[seg];
        const t = span > 1e-6 ? Math.max(0, Math.min(1, (target - cum[seg]) / span)) : 0;
        const bx = secs[seg].bx + (secs[seg + 1].bx - secs[seg].bx) * t;
        const by = secs[seg].by + (secs[seg + 1].by - secs[seg].by) * t;
        // Skip fallback placement if a real mapped door already serves this stretch.
        if (groupDoors.some((d) => Math.hypot(d.x - bx, d.y - by) < FALLBACK_SPACING * 0.72)) continue;
        addDoor(bx, by, false);
      }
    }

    doors.push(...groupDoors);
  }

  return doors;
}

/**
 * Whether a mapped `closed` room is actually a terminal curb entrance vestibule (airlock) rather
 * than a sealed back-of-house room: small, on the same floor, has at least one door, and touches
 * or sits right behind a curb entrance doorway.
 */
export function isEntranceVestibule(room: ClosedRoom, doors: readonly CurbDoor[]): boolean {
  if (room.doors.length < 2) return false;
  if (ringArea(room.poly.outer) > MAX_VESTIBULE_AREA) return false;
  for (const d of doors) {
    if (d.floor !== room.floor) continue;
    if (
      pointInRing(d.x, d.y, room.poly.outer) ||
      pointInRing(d.shellX, d.shellY, room.poly.outer) ||
      flatRingDistance(d.x, d.y, room.poly.outer) <= MAX_VESTIBULE_DIST ||
      flatRingDistance(d.shellX, d.shellY, room.poly.outer) <= MAX_VESTIBULE_DIST
    ) {
      return true;
    }
  }
  return false;
}

/** A clear passage as wide as the door along each leg from the sidewalk to the hall.
 * The arrivals glazing can follow a projecting claim hall far past the mapped doorway. */
export function curbPassage(points: readonly { x: number; y: number }[], half = CURB_DOOR_HALF): number[][] {
  const cuts: number[][] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.01) continue;
    const x = -dy * half / length, y = dx * half / length;
    cuts.push([a.x - x, a.y - y, b.x - x, b.y - y, b.x + x, b.y + y, a.x + x, a.y + y]);
  }
  return cuts;
}

/** Fractions `[from, to]` of wall edge `[ax, ay, bx, by]` opened by a list of doorway centres. */
export function curbDoorOpenings(
  [ax, ay, bx, by]: Wall,
  doors: readonly { x: number; y: number }[],
  half = CURB_DOOR_HALF,
  passages: readonly number[][] = [],
): Interval[] {
  const dx = bx - ax;
  const dy = by - ay;
  const length = Math.hypot(dx, dy);
  if (length < 0.01) return [];
  const ux = dx / length;
  const uy = dy / length;
  const intervals: Interval[] = [];
  for (const door of doors) {
    const x = door.x - ax;
    const y = door.y - ay;
    const across = Math.abs(x * uy - y * ux);
    if (across >= half) continue;
    const along = x * ux + y * uy;
    const reach = Math.sqrt(half * half - across * across);
    const from = Math.max(0, (along - reach) / length);
    const to = Math.min(1, (along + reach) / length);
    if (from < to) intervals.push([from, to]);
  }
  for (const passage of passages) {
    const cut = withinConvex(ax, ay, bx, by, passage);
    if (cut) intervals.push(cut);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const interval of intervals) {
    const prev = merged.at(-1);
    if (prev && prev[1] >= interval[0]) prev[1] = Math.max(prev[1], interval[1]);
    else merged.push(interval);
  }
  return merged;
}

/** Split wall segments into full-height panels and door headers at each curb doorway. */
export function splitCurbWalls(
  walls: readonly Wall[],
  doors: readonly { x: number; y: number }[],
  half = CURB_DOOR_HALF,
  passages: readonly number[][] = [],
): { panels: Wall[]; headers: Wall[] } {
  const panels: Wall[] = [];
  const headers: Wall[] = [];
  for (const wall of walls) {
    const [ax, ay, bx, by] = wall;
    const segment = (from: number, to: number): Wall => [
      ax + (bx - ax) * from,
      ay + (by - ay) * from,
      ax + (bx - ax) * to,
      ay + (by - ay) * to,
    ];
    let at = 0;
    for (const [from, to] of curbDoorOpenings(wall, doors, half, passages)) {
      if (from > at) panels.push(segment(at, from));
      headers.push(segment(from, to));
      at = to;
    }
    if (at < 1) panels.push(segment(at, 1));
  }
  return { panels, headers };
}

/** Leave matching doorways in any mapped indoor wall that traces along a terminal's curb facade. */
export function indoorCurbWalls(walls: readonly IndoorWall[], doors: readonly CurbDoor[]): IndoorWall[] {
  const byFloor: Record<IndoorFloor, { x: number; y: number }[]> = {
    departures: [],
    arrivals: [],
  };
  for (const d of doors) {
    byFloor[d.floor].push({ x: d.x, y: d.y });
    // A second partition can run diagonally across the outside landing, as it
    // does beside Claim D. Leave room on both sides of the group walking out.
    if (d.floor === 'arrivals') byFloor.arrivals.push({ x: d.outsideX, y: d.outsideY });
    if (Math.hypot(d.shellX - d.x, d.shellY - d.y) > 0.25) {
      byFloor[d.floor].push({ x: d.shellX, y: d.shellY });
    }
  }
  const result: IndoorWall[] = [];
  for (const wall of walls) {
    const list = byFloor[wall.floor];
    if (!list.length) {
      result.push(wall);
      continue;
    }
    const pts = wall.pts;
    for (let i = 2; i < pts.length; i += 2) {
      const edge: Wall = [pts[i - 2], pts[i - 1], pts[i], pts[i + 1]];
      const { panels } = splitCurbWalls([edge], list);
      for (const seg of panels) result.push({ floor: wall.floor, pts: seg });
    }
  }
  return result;
}
