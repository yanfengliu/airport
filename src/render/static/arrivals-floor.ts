// The roofs give the projected building outlines. Downstairs, public terrazzo follows the
// walked halls and mapped passenger rooms. A surveyed hall may project beyond a roof outline.
import { ShapeUtils, Vector2 } from 'three';
import type { PolygonData, Terminals as TerminalData } from '../../shared/layout.ts';
import { arrivalEnvelope } from '../../sim/terminal/arrival-envelope.ts';
import type { FloorRect } from '../../sim/terminal/arrival-cells.ts';
import { withinAny } from '../../sim/terminal/fittings.ts';
import { FLOOR, type TerminalPlan } from '../../sim/terminal/plan.ts';
import { minusConvex } from '../../shared/convex.ts';
import { FLOOR_EDGE, pavedOutline } from '../../shared/paving.ts';
import { fillPolygon, MeshBuilder, rgb, shade, wallPolygon, type RGB } from '../builder.ts';
import { decalMaterial, decalMesh, ofTheGround, ORDER, PALETTE, slabTexture } from './common.ts';
import { boxOf, fillClear } from './split-floor.ts';
import { roadPortals } from './terminals.ts';
import { FINISH_HEIGHT, finishFor } from './terminal-finishes.ts';

type Point = [number, number];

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

/** The middle of a polygon's outer ring, as the mean of its corners. */
function middle(poly: PolygonData): Point {
  let x = 0, y = 0;
  const n = poly.outer.length / 2;
  for (let i = 0; i < poly.outer.length; i += 2) { x += poly.outer[i]; y += poly.outer[i + 1]; }
  return [x / n, y / n];
}

export function arrivalsFootprint(data: TerminalData, plan: TerminalPlan) {
  const outline = arrivalEnvelope(data, plan);
  const { lowerAt, raised, cells, rooms } = outline;
  // Where the gates and arrivals share an elevation, the surveyed halls, galleries and
  // connecting walks define the entire arrivals floor. Filling the walking grid as well
  // left a row of square corners sticking through each diagonal corridor wall.
  const wings = lowerAt.filter(i => !raised.includes(i) && plan.storeys[i][FLOOR.arrivals] === plan.storeys[i][FLOOR.airside]);
  const halls = [...rooms, ...plan.walkways.map(outer => ({ outer: [...outer] }))];
  const surveyed = withinAny([...halls, ...raised.map(i => data.buildings[i].poly)]);
  const other = withinAny(lowerAt.filter(i => !wings.includes(i) && !raised.includes(i)).map(i => data.buildings[i].poly));
  return {
    ...outline,
    wings,
    contains(x: number, y: number) {
      return (surveyed(x, y) || (cells.contains(x, y) && other(x, y))) &&
        plan.paving.clear(x, y, plan.levelHeightAt('arrivals', x, y), FLOOR_EDGE);
    },
    /** The apron at grade, visible through the cutaway where the gate buildings stood. */
    apron() {
      const b = new MeshBuilder();
      // Meet the stand pavement across the small gaps by the ends of the buildings.
      for (const i of wings) fillPolygon(b, { outer: pavedOutline(data.buildings[i].poly.outer, 5) }, 0, PALETTE.apron, 1 / 30);
      return decalMesh(b, ORDER.apron, ofTheGround(decalMaterial({ map: slabTexture() })), 'arrivals-apron');
    },
    /** The floor, `lift` metres off the arrivals floor of each building and hall where it is, and none where a road runs through it. */
    fill(b: MeshBuilder, lift: number, uv: number) {
      // Expose the sides of the elevated halls and galleries, leaving the same openings
      // for service roads as the exterior shell. The floor continues over each opening.
      const sides = (poly: PolygonData, h: number) =>
        wallPolygon(b, poly, 0, h + lift, rgb(0x747e85), 1 / 6, edge => roadPortals(plan.paving, edge));
      for (const i of lowerAt) {
        if (wings.includes(i)) continue;
        const building = data.buildings[i];
        const h = plan.storeys[i][FLOOR.arrivals];
        const colour = shade(finishFor(building.name).slab, 0.9);
        const box = boxOf(building.poly);
        fillWithin(b, building.poly, raised.includes(i) ? [box] : cells.rectangles, h + lift, colour, uv, plan.paving.cuts(...box, h, h, FLOOR_EDGE));
        if (raised.includes(i)) sides(building.poly, h);
      }
      // Several mapped claim halls extend beyond the generalized building footprint. The
      // measured room boundary is stronger evidence there. Raise this base just above the slab.
      // Each is on the arrivals floor of the building it is in, as that building's slab is.
      const hallColour = shade(finishFor('').slab, 0.9);
      for (const room of halls) {
        const i = plan.buildingAt(...middle(room));
        const h = plan.storeys[i][FLOOR.arrivals];
        fillClear(b, room, plan.paving, h, lift + (FINISH_HEIGHT.overlap - FINISH_HEIGHT.slab), hallColour, uv);
        if (wings.includes(i)) sides(room, h);
      }
    },
  };
}
