// A floor at more than one height within one building's outline, and none where a road runs
// through it. The International Terminal's departures level has check-in on the landside of the
// hall a storey above the gates' side beyond it, and the line between them is the plan's
// (`TerminalPlan.landside`), not a wall of the map's. The outline is kept exactly; inside it the
// heights are followed half a metre at a time, and a step between two heights is closed by a face
// from the lower floor up to the upper one, facing the lower: without it, a look across the step
// from the lower side would see the ground through the void under the upper floor. Where a road
// runs through where a floor would be (src/shared/paving.ts), the floor is cut round it exactly,
// along the road's edges, and so is any step there.

import { outsideConvex } from '../../shared/convex.ts';
import type { PolygonData } from '../../shared/layout.ts';
import { FLOOR_EDGE, type Paving } from '../../shared/paving.ts';
import type { FloorRect } from '../../sim/terminal/arrival-cells.ts';
import { fillPolygon, type MeshBuilder, type RGB } from '../builder.ts';
import { insidePolygon } from '../../sim/terminal/fittings.ts';
import { fillWithin } from './arrivals-floor.ts';

/** How finely a floor's heights are followed, metres. */
export const FLOOR_STEP = 0.5;

/** The rectangles, rows of equal runs merged, of a mask's cells that are `want`. */
function rectangles(mask: Int32Array, cols: number, rows: number, x0: number, y0: number, step: number, want: number): FloorRect[] {
  const out: FloorRect[] = [];
  let prev = new Map<number, FloorRect>();
  for (let r = 0; r < rows; r += 1) {
    const next = new Map<number, FloorRect>();
    for (let c = 0; c < cols;) {
      if (mask[r * cols + c] !== want) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < cols && mask[r * cols + c] === want) c += 1;
      const key = start * (cols + 1) + c;
      let rect = prev.get(key);
      if (!rect) {
        rect = [x0 + start * step, y0 + r * step, x0 + c * step, 0];
        out.push(rect);
      }
      rect[3] = y0 + (r + 1) * step;
      next.set(key, rect);
    }
    prev = next;
  }
  return out;
}

/**
 * The faces of the steps between heights, each from the lower height up to the higher, `lift`
 * metres over them, facing the lower floor, along the mask's edges between two cells of different
 * heights that lie within the outline, but for what lies in `cuts` between the two heights; runs
 * along one line with the same two heights are one face.
 */
function risers(b: MeshBuilder, poly: PolygonData, mask: Int32Array, heights: readonly number[], cols: number, rows: number, x0: number, y0: number, step: number, lift: number, colour: RGB, cuts: (lo: number, hi: number) => readonly number[][]): void {
  // The face between cell p and cell q beside it, from the lower floor up, or 0 if none: a number
  // that is the same along a run with the same two heights and the same side up.
  const between = (p: number, q: number): number => {
    const [a, c] = [mask[p], mask[q]];
    if (heights[a] === heights[c]) return 0;
    return heights[a] > heights[c] ? 1 + a * heights.length + c : -(1 + c * heights.length + a);
  };
  const face = (ax: number, ay: number, bx: number, by: number, nx: number, ny: number, low: number, high: number): void => {
    for (const [t0, t1] of outsideConvex(ax, ay, bx, by, cuts(low, high))) {
      const [px, py, qx, qy] = [ax + (bx - ax) * t0, ay + (by - ay) * t0, ax + (bx - ax) * t1, ay + (by - ay) * t1];
      // Counter-clockwise seen from the lower floor's side, the way the normal points.
      const base = b.vertexCount;
      b.vertex(px, py, low + lift, nx, ny, 0, colour);
      b.vertex(qx, qy, low + lift, nx, ny, 0, colour);
      b.vertex(qx, qy, high + lift, nx, ny, 0, colour);
      b.vertex(px, py, high + lift, nx, ny, 0, colour);
      b.quad(base, base + 1, base + 2, base + 3);
    }
  };
  const ends = (kind: number): [number, number] => {
    const k = Math.abs(kind) - 1;
    const [hi, lo] = [heights[Math.floor(k / heights.length)], heights[k % heights.length]];
    return [lo, hi];
  };
  // Between cells side by side: a face on the line x = x0 + (c + 1) step, along y.
  for (let c = 0; c + 1 < cols; c += 1) {
    const x = x0 + (c + 1) * step;
    let start = -1;
    let kind = 0;
    for (let r = 0; r <= rows; r += 1) {
      const kindHere = r < rows ? between(r * cols + c, r * cols + c + 1) : 0;
      const here = kindHere !== 0 && insidePolygon(poly, x, y0 + (r + 0.5) * step) ? kindHere : 0;
      if (here === kind) continue;
      if (kind !== 0) {
        // The higher floor to the west: the lower floor is east, and the face looks east; else west.
        const [ya, yb] = [y0 + start * step, y0 + r * step];
        const [low, high] = ends(kind);
        if (kind > 0) face(x, ya, x, yb, 1, 0, low, high);
        else face(x, yb, x, ya, -1, 0, low, high);
      }
      [start, kind] = [r, here];
    }
  }
  // Between cells one above the other: a face on the line y = y0 + (r + 1) step, along x.
  for (let r = 0; r + 1 < rows; r += 1) {
    const y = y0 + (r + 1) * step;
    let start = -1;
    let kind = 0;
    for (let c = 0; c <= cols; c += 1) {
      const kindHere = c < cols ? between(r * cols + c, (r + 1) * cols + c) : 0;
      const here = kindHere !== 0 && insidePolygon(poly, x0 + (c + 0.5) * step, y) ? kindHere : 0;
      if (here === kind) continue;
      if (kind !== 0) {
        // The higher floor to the south: the lower floor is north, and the face looks north; else south.
        const [xa, xb] = [x0 + start * step, x0 + c * step];
        const [low, high] = ends(kind);
        if (kind > 0) face(xb, y, xa, y, 0, 1, low, high);
        else face(xa, y, xb, y, 0, -1, low, high);
      }
      [start, kind] = [c, here];
    }
  }
}

/**
 * A floor over a polygon at the height `heightAt` gives the middle of each square of `step`
 * metres, out to the polygon's edges, drawn `lift` metres over it; the steps between two heights
 * are closed; and, given the paving, none of it where a road runs through it. The squares are laid
 * on whole multiples of `step`, so those of one floor meet those of another.
 */
export function fillHeights(b: MeshBuilder, poly: PolygonData, heightAt: (x: number, y: number) => number, lift: number, colour: RGB, uv: number, paving?: Paving, step = FLOOR_STEP): void {
  const box = boxOf(poly);
  const [x0, y0] = [Math.floor(box[0] / step) * step, Math.floor(box[1] / step) * step];
  const cols = Math.ceil((box[2] - x0) / step) + 1;
  const rows = Math.ceil((box[3] - y0) / step) + 1;
  const heights: number[] = [];
  const mask = new Int32Array(cols * rows);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const h = heightAt(x0 + (c + 0.5) * step, y0 + (r + 0.5) * step);
      let k = heights.indexOf(h);
      if (k < 0) k = heights.push(h) - 1;
      mask[r * cols + c] = k;
    }
  }
  const cuts = (lo: number, hi: number): number[][] => (paving ? paving.cuts(...box, lo, hi, FLOOR_EDGE) : []);
  heights.forEach((h, k) => fillWithin(b, poly, rectangles(mask, cols, rows, x0, y0, step, k), h + lift, colour, uv, cuts(h, h)));
  risers(b, poly, mask, heights, cols, rows, x0, y0, step, lift, colour, cuts);
}

/** A building's floor `high` metres up where `upper` holds and `low` elsewhere, out to its outline, with the step between them closed. */
export function fillSplit(b: MeshBuilder, poly: PolygonData, upper: (x: number, y: number) => boolean, high: number, low: number, colour: RGB, uv: number): void {
  fillHeights(b, poly, (x, y) => (upper(x, y) ? high : low), 0, colour, uv);
}

/** The box round a polygon's outer ring: west, south, east and north. */
export function boxOf(poly: PolygonData): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < poly.outer.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, poly.outer[i]), Math.min(y0, poly.outer[i + 1]), Math.max(x1, poly.outer[i]), Math.max(y1, poly.outer[i + 1])];
  return [x0, y0, x1, y1];
}

/**
 * A floor `h` metres up over a polygon, drawn `lift` metres above that, but none where a road runs
 * through it (paving.ts): there it stops `FLOOR_EDGE` short of the paving, along the road.
 */
export function fillClear(b: MeshBuilder, poly: PolygonData, paving: Paving, h: number, lift: number, colour: RGB, uv: number): void {
  const box = boxOf(poly);
  const cuts = paving.cuts(...box, h, h, FLOOR_EDGE);
  if (!cuts.length) fillPolygon(b, poly, h + lift, colour, uv);
  else fillWithin(b, poly, [box], h + lift, colour, uv, cuts);
}
