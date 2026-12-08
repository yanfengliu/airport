// The roofs give the projected building outlines. Downstairs, public terrazzo follows the
// walked halls and mapped passenger rooms. A surveyed hall may project beyond a roof outline.
import { ShapeUtils, Vector2 } from 'three';
import type { PolygonData, Terminals as TerminalData } from '../../shared/layout.ts';
import { passengerFloorEvidence } from '../../shared/passenger-floor-evidence.ts';
import { reachesArrivals } from '../../shared/storeys.ts';
import { withinAny } from '../../sim/terminal/fittings.ts';
import { FLOOR, type TerminalPlan } from '../../sim/terminal/plan.ts';
import { arrivalCells, type FloorRect } from '../../sim/terminal/arrival-cells.ts';
import { minusConvex } from '../../shared/convex.ts';
import { FLOOR_EDGE, MOST_MARGIN } from '../../shared/paving.ts';
import { shade, type MeshBuilder, type RGB } from '../builder.ts';
import type { Wall } from './gallery-walls.ts';
import { boxOf, fillClear } from './split-floor.ts';
import { finishFor } from './terminal-finishes.ts';

type Point = [number, number];
type Contains = (x: number, y: number) => boolean;

/** One step of Sutherland–Hodgman clipping against an axis-aligned rectangle edge. */
function halfPlane(points: Point[], axis: 0 | 1, limit: number, sign: number): Point[] {
  const result: Point[] = [];
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j], b = points[i];
    const da = sign * (a[axis] - limit), db = sign * (b[axis] - limit);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      result.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
    if (db >= 0) result.push(b);
  }
  return result;
}

/**
 * A polygon filled at height `h` only within the given rectangles, less the convex outlines in
 * `cuts` (where a road runs through the floor, paving.ts): its triangles cut to each rectangle, and
 * the cuts taken from what is left.
 */
export function fillWithin(builder: MeshBuilder, poly: PolygonData, rectangles: FloorRect[], h: number, colour: RGB, uv: number, cuts: readonly number[][] = []) {
  const rings = [poly.outer, ...(poly.holes ?? [])].map(r => {
    const points: Vector2[] = [];
    for (let i = 0; i < r.length; i += 2) points.push(new Vector2(r[i], r[i + 1]));
    return points;
  });
  const faces = ShapeUtils.triangulateShape(rings[0], rings.slice(1));
  const vertices = rings.flat();
  for (const face of faces) {
    const tri: Point[] = face.map(i => [vertices[i].x, vertices[i].y]);
    const xx = tri.map(p => p[0]), yy = tri.map(p => p[1]);
    const x0 = Math.min(...xx), x1 = Math.max(...xx), y0 = Math.min(...yy), y1 = Math.max(...yy);
    for (const [left, bottom, right, top] of rectangles) {
      if (x0 >= right || x1 <= left || y0 >= top || y1 <= bottom) continue;
      let points = tri;
      if (left > x0) points = halfPlane(points, 0, left, 1);
      if (right < x1) points = halfPlane(points, 0, right, -1);
      if (bottom > y0) points = halfPlane(points, 1, bottom, 1);
      if (top < y1) points = halfPlane(points, 1, top, -1);
      if (points.length < 3) continue;
      for (const piece of cuts.length ? minusConvex(points.flat(), cuts) : [points.flat()]) {
        const base = builder.vertexCount;
        for (let i = 0; i < piece.length; i += 2) builder.vertex(piece[i], piece[i + 1], h, 0, 0, 1, colour, piece[i] * uv, piece[i + 1] * uv);
        // Earcut faces and their clipped convex pieces are counterclockwise in the map plane.
        for (let i = 2; i < piece.length / 2; i++) builder.tri(base, base + i - 1, base + i);
      }
    }
  }
}

/** Real facade portions adjoining supported downstairs floor. The edge of an inferred walking
 * area inside the building is not evidence of an interior wall. */
function facade(polys: PolygonData[], contains: Contains, doorPoints: Point[]): Wall[] {
  const spans: Wall[] = [];
  for (const poly of polys) for (const ring of [poly.outer, ...(poly.holes ?? [])]) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const ax = ring[j], ay = ring[j + 1], dx = ring[i] - ax, dy = ring[i + 1] - ay;
      const length = Math.hypot(dx, dy);
      if (length < 0.05) continue;
      const ux = dx / length, uy = dy / length;
      const ends = [0, length];
      const steps = Math.ceil(length / 1.25);
      for (let k = 1; k < steps; k++) ends.push(k * length / steps);
      const doors: [number, number][] = [];
      for (const [x, y] of doorPoints) {
        const along = (x - ax) * ux + (y - ay) * uy;
        if (along < -0.75 || along > length + 0.75 || Math.abs((x - ax) * uy - (y - ay) * ux) > 0.6) continue;
        const lo = Math.max(0, along - 0.75), hi = Math.min(length, along + 0.75);
        doors.push([lo, hi]);
        ends.push(lo, hi);
      }
      ends.sort((a, b) => a - b);
      let start: number | undefined;
      for (let k = 1; k < ends.length; k++) {
        if (ends[k] - ends[k - 1] < 1e-6) continue;
        const mid = (ends[k - 1] + ends[k]) / 2, x = ax + ux * mid, y = ay + uy * mid;
        const exposed = contains(x - 0.18 * uy, y + 0.18 * ux) !== contains(x + 0.18 * uy, y - 0.18 * ux);
        if (exposed && !doors.some(([lo, hi]) => lo < mid && mid < hi)) start ??= ends[k - 1];
        else if (start !== undefined) {
          spans.push([ax + ux * start, ay + uy * start, ax + ux * ends[k - 1], ay + uy * ends[k - 1]]);
          start = undefined;
        }
      }
      if (start !== undefined) spans.push([ax + ux * start, ay + uy * start, ax + dx, ay + dy]);
    }
  }
  return spans;
}

type FloorPlan = Pick<TerminalPlan, 'grids' | 'mappedFloors' | 'storeys' | 'buildingAt' | 'arrivalsSlab' | 'levelHeightAt' | 'paving'>;

/** The middle of a polygon's outer ring, as the mean of its corners. */
function middle(poly: PolygonData): Point {
  let x = 0, y = 0;
  const n = poly.outer.length / 2;
  for (let i = 0; i < poly.outer.length; i += 2) { x += poly.outer[i]; y += poly.outer[i + 1]; }
  return [x / n, y / n];
}

export function arrivalsFootprint(data: TerminalData, plan: FloorPlan) {
  // The buildings their arrivals floor is in, as the plan has it: not a bridge whose underside is higher than that.
  const lowerAt = data.buildings.flatMap((b, i) => (reachesArrivals(b, plan.storeys[i]) ? [i] : []));
  const buildings = lowerAt.map(i => data.buildings[i]);
  const evidence = passengerFloorEvidence(data);
  const publicKinds = new Set(['claim', 'hall', 'corridor', 'toilets', 'shop', 'food']);
  // The operating floor is authoritative at gates, lounges and staffed facilities. A
  // building's numeric OSM level alone does not relocate those places or their finishes.
  const roomFloors = data.areas.map((a, i) =>
    (publicKinds.has(a.kind) ? evidence.rooms[i] : undefined) ?? plan.mappedFloors.rooms[i]);
  const publicRooms = data.areas.filter((a, i) => publicKinds.has(a.kind) && roomFloors[i] === 'arrivals');
  const customsRooms = data.areas.filter((a, i) => a.kind === 'customs' && roomFloors[i] === 'arrivals');
  // The SFO map supplies public floors for halls that have no individual OSM room.
  const rooms = [...new Set([...publicRooms, ...customsRooms, ...evidence.publicArrivalAreas].map(a => a.poly))];
  const withinShell = withinAny(buildings.map(b => b.poly)), withinRoom = withinAny(rooms);
  // A building whose arrivals floor is a storey up, over the roads, with no gates, has it all over:
  // a slab is not left out where nobody walks, as a floor on the ground is (plan.ts, storeys.ts).
  const raised = lowerAt.filter(i => plan.arrivalsSlab[i]);
  const withinRaised = withinAny(raised.map(i => data.buildings[i].poly));
  // The cells walked, and beside them the cells not walked for a road running through the floor
  // nearby (paving.ts): the floor reaches to the road's edge, where it is cut.
  const byRoad = (x: number, y: number): boolean => !plan.paving.clear(x, y, plan.levelHeightAt('arrivals', x, y), MOST_MARGIN);
  const cells = arrivalCells(plan.grids[FLOOR.arrivals], withinShell, byRoad);
  // The floor walked, the raised slabs and the mapped public rooms, but not where a road runs through them.
  const contains = (x: number, y: number) => (withinRoom(x, y) || withinRaised(x, y) || (cells.contains(x, y) && withinShell(x, y))) && plan.paving.clear(x, y, plan.levelHeightAt('arrivals', x, y), FLOOR_EDGE);
  return {
    evidence,
    roomFloors,
    rooms,
    contains,
    /** The floor, `lift` metres off the arrivals floor of each building and hall where it is, and none where a road runs through it. */
    fill(b: MeshBuilder, lift: number, uv: number) {
      for (const i of lowerAt) {
        const building = data.buildings[i];
        const h = plan.storeys[i][FLOOR.arrivals];
        const colour = shade(finishFor(building.name).slab, 0.9);
        const box = boxOf(building.poly);
        fillWithin(b, building.poly, raised.includes(i) ? [box] : cells.rectangles, h + lift, colour, uv, plan.paving.cuts(...box, h, h, FLOOR_EDGE));
      }
      // Several mapped claim halls extend beyond the generalized building footprint. The
      // measured room boundary is stronger evidence there. Raising this base 5 mm avoids seams.
      // Each is on the arrivals floor of the building it is in, as that building's slab is.
      const hallColour = shade(finishFor('').slab, 0.9);
      for (const room of rooms) fillClear(b, room, plan.paving, plan.storeys[plan.buildingAt(...middle(room))][FLOOR.arrivals], lift + 0.005, hallColour, uv);
    },
    glazing() {
      const doors: Point[] = data.pois.filter(p => p.kind === 'door' &&
        evidence.doorFloor(p.x, p.y, p.level) === 'arrivals').map(p => [p.x, p.y]);
      const perimeter = [...buildings.map(b => b.poly), ...publicRooms.filter(a => a.kind === 'hall' || a.kind === 'claim').map(a => a.poly)];
      return facade(perimeter, contains, doors);
    },
  };
}
