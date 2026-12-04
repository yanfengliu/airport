// A floor at more than one height within one building's outline, and none where a road runs
// through it. The International Terminal's departures level has check-in on the landside of the
// hall a storey above the gates' side beyond it, and the line between them is the plan's
// (`TerminalPlan.landside`), not a wall of the map's. The outline is kept exactly; inside it the
// heights are followed half a metre at a time, and a step between two heights is closed by a face
// from the lower floor up to the upper one, facing the lower: without it, a look across the step
// from the lower side would see the ground through the void under the upper floor. Where a road
// runs through where a floor would be (src/shared/paving.ts), the floor is cut round it exactly,
// along the road's edges, and so is any step there.

import { insidePolygonRuns, outsideConvex } from '../../shared/convex.ts';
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
 * A face from `low` up to `high`, `lift` metres over them, along the line from (ax, ay) to (bx,
 * by) where it lies within the outline given by `rings`, if they are given, but for what lies in
 * `cuts` between the two heights, facing (nx, ny), the lower floor's side.
 */
function riser(b: MeshBuilder, rings: readonly (readonly number[])[] | null, ax: number, ay: number, bx: number, by: number, nx: number, ny: number, low: number, high: number, lift: number, colour: RGB, cuts: readonly (readonly number[])[]): void {
  for (const [s0, s1] of rings ? insidePolygonRuns(ax, ay, bx, by, rings) : [[0, 1]]) {
    const [cx, cy, dx, dy] = [ax + (bx - ax) * s0, ay + (by - ay) * s0, ax + (bx - ax) * s1, ay + (by - ay) * s1];
    for (const [t0, t1] of outsideConvex(cx, cy, dx, dy, cuts)) {
      const [px, py, qx, qy] = [cx + (dx - cx) * t0, cy + (dy - cy) * t0, cx + (dx - cx) * t1, cy + (dy - cy) * t1];
      // Counter-clockwise seen from the lower floor's side, the way the normal points.
      const base = b.vertexCount;
      b.vertex(px, py, low + lift, nx, ny, 0, colour);
      b.vertex(qx, qy, low + lift, nx, ny, 0, colour);
      b.vertex(qx, qy, high + lift, nx, ny, 0, colour);
      b.vertex(px, py, high + lift, nx, ny, 0, colour);
      b.quad(base, base + 1, base + 2, base + 3);
    }
  }
}

/**
 * The faces of the steps between heights, each from the lower height up to the higher, `lift`
 * metres over them, facing the lower floor, along the mask's edges between two cells of different
 * heights, exactly as far as they lie within the outline, but for what lies in `cuts` between the
 * two heights; runs along one line with the same two heights are one face. A cell with no floor
 * (-1 in the mask) has no step to it.
 */
function risers(b: MeshBuilder, poly: PolygonData, mask: Int32Array, heights: readonly number[], cols: number, rows: number, x0: number, y0: number, step: number, lift: number, colour: RGB, cuts: (lo: number, hi: number) => readonly number[][]): void {
  const rings = [poly.outer, ...(poly.holes ?? [])];
  // The face between cell p and cell q beside it, from the lower floor up, or 0 if none: a number
  // that is the same along a run with the same two heights and the same side up.
  const between = (p: number, q: number): number => {
    const [a, c] = [mask[p], mask[q]];
    if (a < 0 || c < 0 || heights[a] === heights[c]) return 0;
    return heights[a] > heights[c] ? 1 + a * heights.length + c : -(1 + c * heights.length + a);
  };
  const face = (ax: number, ay: number, bx: number, by: number, nx: number, ny: number, low: number, high: number): void => riser(b, rings, ax, ay, bx, by, nx, ny, low, high, lift, colour, cuts(low, high));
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
      const here = r < rows ? between(r * cols + c, r * cols + c + 1) : 0;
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
      const here = c < cols ? between(r * cols + c, (r + 1) * cols + c) : 0;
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
 * metres, out to the polygon's edges, drawn `lift` metres over it, and none where it gives NaN;
 * the steps between two heights are closed, unless `steps` is false; and, given the paving, none
 * of it where a road runs through it. The squares are laid on whole multiples of `step`, so those
 * of one floor meet those of another; at one height all over, it is the polygon whole.
 */
export function fillHeights(b: MeshBuilder, poly: PolygonData, heightAt: (x: number, y: number) => number, lift: number, colour: RGB, uv: number, paving?: Paving, step = FLOOR_STEP, steps = true): void {
  const box = boxOf(poly);
  const [x0, y0] = [Math.floor(box[0] / step) * step, Math.floor(box[1] / step) * step];
  const cols = Math.ceil((box[2] - x0) / step) + 1;
  const rows = Math.ceil((box[3] - y0) / step) + 1;
  const heights: number[] = [];
  const mask = new Int32Array(cols * rows);
  let none = false;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const h = heightAt(x0 + (c + 0.5) * step, y0 + (r + 0.5) * step);
      if (Number.isNaN(h)) {
        mask[r * cols + c] = -1;
        none = true;
        continue;
      }
      let k = heights.indexOf(h);
      if (k < 0) k = heights.push(h) - 1;
      mask[r * cols + c] = k;
    }
  }
  const made = new Map<string, number[][]>();
  const cuts = (lo: number, hi: number): number[][] => {
    if (!paving) return [];
    const key = `${lo} ${hi}`;
    const known = made.get(key);
    if (known) return known;
    const found = paving.cuts(...box, lo, hi, FLOOR_EDGE);
    made.set(key, found);
    return found;
  };
  if (heights.length === 1 && !none) {
    const c = cuts(heights[0], heights[0]);
    if (c.length) fillWithin(b, poly, [box], heights[0] + lift, colour, uv, c);
    else fillPolygon(b, poly, heights[0] + lift, colour, uv);
    return;
  }
  heights.forEach((h, k) => fillWithin(b, poly, rectangles(mask, cols, rows, x0, y0, step, k), h + lift, colour, uv, cuts(h, h)));
  if (steps) risers(b, poly, mask, heights, cols, rows, x0, y0, step, lift, colour, cuts);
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
        riser(b, null, ax + (bx - ax) * t0, ay + (by - ay) * t0, ax + (bx - ax) * t1, ay + (by - ay) * t1, nx, ny, run.low, run.high, lift, colour(i), paving.cuts(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), run.low, run.high, FLOOR_EDGE));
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
 * through it (paving.ts): there it stops `FLOOR_EDGE` short of the paving, along the road.
 */
export function fillClear(b: MeshBuilder, poly: PolygonData, paving: Paving, h: number, lift: number, colour: RGB, uv: number): void {
  const box = boxOf(poly);
  const cuts = paving.cuts(...box, h, h, FLOOR_EDGE);
  if (!cuts.length) fillPolygon(b, poly, h + lift, colour, uv);
  else fillWithin(b, poly, [box], h + lift, colour, uv, cuts);
}
