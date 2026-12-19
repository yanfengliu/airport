// The terminals' floors where two buildings' floors meet at different heights, and where a road
// runs through a floor. Each building's floor is at one height all over it on each level, as the
// International Terminal's departures level is check-in's over its hall and the gates' over its
// boarding areas (`TerminalPlan.departuresHeights`); where two meet at different heights, the step
// between them is closed by a face along the higher's edge, from the lower floor up to it, facing
// the lower: without it, a look across the step from the lower side would see the ground through
// the void under the upper floor. A room across the line between two buildings is laid on each
// one's floor, cut exactly at its edge. Where a road runs through where a floor would be
// (src/shared/paving.ts), the floor is cut round it exactly, along the road's edges, and so is any
// step there.

import { ShapeUtils, Vector2 } from 'three';
import { boxesOverlap, boxOf as boxOfRing, half, minusConvex, outsideConvex, twiceArea } from '../../shared/convex.ts';
import type { PolygonData } from '../../shared/layout.ts';
import { FLOOR_EDGE, type Paving } from '../../shared/paving.ts';
import { fillPolygon, type MeshBuilder, type RGB } from '../builder.ts';
import { insidePolygon } from '../../sim/terminal/fittings.ts';
import { fillWithin } from './arrivals-floor.ts';

/** How finely a floor's heights are looked at along a building's edge, metres. */
export const FLOOR_STEP = 0.5;

/**
 * A face from `low` up to `high`, `lift` metres over them, along the line from (ax, ay) to (bx,
 * by), but for what lies in `cuts` between the two heights, facing (nx, ny), the lower floor's side.
 */
function riser(b: MeshBuilder, ax: number, ay: number, bx: number, by: number, nx: number, ny: number, low: number, high: number, lift: number, colour: RGB, cuts: readonly (readonly number[])[]): void {
  for (const [t0, t1] of outsideConvex(ax, ay, bx, by, cuts)) {
    const [px, py, qx, qy] = [ax + (bx - ax) * t0, ay + (by - ay) * t0, ax + (bx - ax) * t1, ay + (by - ay) * t1];
    // Counter-clockwise seen from the lower floor's side, the way the normal points.
    const base = b.vertexCount;
    b.vertex(px, py, low + lift, nx, ny, 0, colour);
    b.vertex(qx, qy, low + lift, nx, ny, 0, colour);
    b.vertex(qx, qy, high + lift, nx, ny, 0, colour);
    b.vertex(px, py, high + lift, nx, ny, 0, colour);
    b.quad(base, base + 1, base + 2, base + 3);
  }
}

/** How far into each building, metres, its floor's height is looked at beside its edge. */
const JOIN_IN = 0.3;
/** How far out of a building, metres, the other building it meets there is looked for: past the slivers and wedges the map leaves between two. */
const JOIN_OUT = 1;

/**
 * The faces of the steps where two buildings' floors meet at different heights, as the
 * International Terminal's hall meets Terminals 1 and 3: along the edge of the higher, from the
 * lower floor up to it, `lift` metres over them, facing the lower, in the colour of the higher's
 * floor, but for what lies in the cuts (`Paving.cuts`) between the two heights. `heightAt` gives
 * the height of building `i`'s floor at a point, as it is drawn, or NaN where it has none. Without
 * them, from the lower floor the ground shows through the void under the higher.
 */
export function joinSteps(b: MeshBuilder, buildings: readonly PolygonData[], heightAt: (i: number, x: number, y: number) => number, lift: number, colour: (i: number) => RGB, paving: Paving, step = FLOOR_STEP): void {
  const boxes = buildings.map(boxOf);
  // The building beyond the edge of building i at (x, y), (nx, ny) outwards, and a point of its
  // floor: the one `JOIN_OUT` straight out is in, or else the one whose outline comes nearest within
  // that beyond the edge, as where a corner of one meets the other's edge at a slant.
  const beyond = (i: number, x: number, y: number, nx: number, ny: number): [number, number, number] | null => {
    const [ox, oy] = [x + nx * JOIN_OUT, y + ny * JOIN_OUT];
    let best: [number, number, number] | null = null;
    let least = JOIN_OUT;
    for (let j = 0; j < buildings.length; j += 1) {
      const [x0, y0, x1, y1] = boxes[j];
      if (j === i || x < x0 - JOIN_OUT || x > x1 + JOIN_OUT || y < y0 - JOIN_OUT || y > y1 + JOIN_OUT) continue;
      if (insidePolygon(buildings[j], ox, oy)) return [j, ox, oy];
      const [qx, qy, d] = nearestOnRing(buildings[j].outer, x, y);
      if (d < least && (qx - x) * nx + (qy - y) * ny > 0) [best, least] = [[j, qx, qy], d];
    }
    return best;
  };
  buildings.forEach((poly, i) => {
    const ring = poly.outer;
    // Outward is to the right going counter-clockwise, the left going clockwise.
    let area = 0;
    for (let k = 0, l = ring.length - 2; k < ring.length; l = k, k += 2) area += ring[l] * ring[k + 1] - ring[k] * ring[l + 1];
    const turn = area > 0 ? 1 : -1;
    for (let k = 0, l = ring.length - 2; k < ring.length; l = k, k += 2) {
      const [ax, ay, bx, by] = [ring[l], ring[l + 1], ring[k], ring[k + 1]];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 0.05) continue;
      const [nx, ny] = [((by - ay) / len) * turn, (-(bx - ax) / len) * turn];
      // Along the edge a step at a time: the two heights either side of it, where another building is beyond it.
      const n = Math.max(1, Math.ceil(len / step));
      let run: { from: number; low: number; high: number } | null = null;
      const close = (to: number): void => {
        if (!run) return;
        // From the corner on the left to the one on the right, seen from the lower floor.
        const [t0, t1] = turn > 0 ? [run.from / n, to / n] : [to / n, run.from / n];
        riser(b, ax + (bx - ax) * t0, ay + (by - ay) * t0, ax + (bx - ax) * t1, ay + (by - ay) * t1, nx, ny, run.low, run.high, lift, colour(i), paving.cuts(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), run.low, run.high, FLOOR_EDGE));
        run = null;
      };
      for (let m = 0; m < n; m += 1) {
        const t = (m + 0.5) / n;
        const [x, y] = [ax + (bx - ax) * t, ay + (by - ay) * t];
        const there = beyond(i, x, y, nx, ny);
        const high = heightAt(i, x - nx * JOIN_IN, y - ny * JOIN_IN);
        const low = there ? heightAt(...there) : NaN;
        const here = high > low ? { low, high } : null;
        if (run && (!here || here.low !== run.low || here.high !== run.high)) close(m);
        if (here && !run) run = { from: m, ...here };
      }
      close(n);
    }
  });
}

/** The point of a ring (x, y by twos) nearest (x, y), and how far it is. */
function nearestOnRing(ring: readonly number[], x: number, y: number): [number, number, number] {
  let best: [number, number, number] = [x, y, Infinity];
  for (let k = 0, l = ring.length - 2; k < ring.length; l = k, k += 2) {
    const [ax, ay, dx, dy] = [ring[l], ring[l + 1], ring[k] - ring[l], ring[k + 1] - ring[l + 1]];
    const long = dx * dx + dy * dy;
    const t = long > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / long)) : 0;
    const [px, py] = [ax + dx * t, ay + dy * t];
    const d = Math.hypot(x - px, y - py);
    if (d < best[2]) best = [px, py, d];
  }
  return best;
}

/** The box round a polygon's outer ring: west, south, east and north. */
export function boxOf(poly: PolygonData): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < poly.outer.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, poly.outer[i]), Math.min(y0, poly.outer[i + 1]), Math.max(x1, poly.outer[i]), Math.max(y1, poly.outer[i + 1])];
  return [x0, y0, x1, y1];
}

/**
 * A floor `h` metres up over a polygon, drawn `lift` metres above that, but none where a road runs
 * through it (paving.ts): there it stops `FLOOR_EDGE` short of the paving, along the road. Nor
 * within `minus`, convex outlines counter-clockwise, as a roof leaves out where another lies at its height.
 */
export function fillClear(b: MeshBuilder, poly: PolygonData, paving: Paving, h: number, lift: number, colour: RGB, uv: number, minus: readonly number[][] = []): void {
  const box = boxOf(poly);
  const cuts = [...paving.cuts(...box, h, h, FLOOR_EDGE), ...minus];
  if (!cuts.length) fillPolygon(b, poly, h + lift, colour, uv);
  else fillWithin(b, poly, [box], h + lift, colour, uv, cuts);
}

/** A polygon's triangles, each its corners' x, y by twos, counter-clockwise in the map's plane. */
export function trianglesOf(poly: PolygonData): number[][] {
  const rings = [poly.outer, ...(poly.holes ?? [])].map((r) => Array.from({ length: r.length / 2 }, (_, k) => new Vector2(r[k * 2], r[k * 2 + 1])));
  const corners = rings.flat();
  return ShapeUtils.triangulateShape(rings[0], rings.slice(1)).map((face) => {
    const tri = face.flatMap((k) => [corners[k].x, corners[k].y]);
    return twiceArea(tri) < 0 ? [tri[0], tri[1], tri[4], tri[5], tri[2], tri[3]] : tri;
  });
}

/**
 * A floor `h` metres up over the part of a polygon within another, `over`, exactly, drawn `lift`
 * metres above that, but none where a road runs through it, as `fillClear`: a room's floor on the
 * slab of one building it lies over, cut at that building's edge.
 */
export function fillOver(b: MeshBuilder, poly: PolygonData, over: PolygonData, h: number, lift: number, colour: RGB, uv: number, paving: Paving): void {
  const box = boxOf(poly);
  if (!boxesOverlap(box, boxOf(over))) return;
  const cuts = paving.cuts(...box, h, h, FLOOR_EDGE);
  const clips = trianglesOf(over).filter((t) => boxesOverlap(box, boxOfRing(t)));
  for (const tri of trianglesOf(poly)) {
    for (const clip of clips) {
      let piece = tri;
      for (let k = 0; k < 6 && piece.length >= 6; k += 2) piece = half(piece, clip[k], clip[k + 1], clip[(k + 2) % 6], clip[(k + 3) % 6], true);
      if (piece.length < 6 || twiceArea(piece) < 1e-9) continue;
      for (const part of cuts.length ? minusConvex(piece, cuts) : [piece]) {
        const base = b.vertexCount;
        for (let k = 0; k < part.length; k += 2) b.vertex(part[k], part[k + 1], h + lift, 0, 0, 1, colour, part[k] * uv, part[k + 1] * uv);
        for (let k = 2; k < part.length / 2; k += 1) b.tri(base, base + k - 1, base + k);
      }
    }
  }
}
