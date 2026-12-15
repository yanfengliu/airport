// The space traffic uses below a viaduct. On a split or a taper a lane can run beyond the
// painted edge, so take the full fitted lanes, not the shoulders or the outline of the pavement.
import { boxFile, boxesOverlap } from './convex.ts';
import type { Roads } from './layout.ts';
import { VEHICLE } from './paving.ts';
import type { PierColumn } from './piers.ts';
import { LANE_WIDTH, surfaceHeight } from './road-spec.ts';
import { mitredNormal } from './strip.ts';

/** Allow for the trailer's roof on a grade and keep the columns back from a lane edge, metres. */
const ABOVE = VEHICLE + 0.15;
const BESIDE = 0.25;
/** A 13.5 m tractor and trailer can still be on the previous tangent as its centre passes the
 * join. Its widest half (and that of the widest van) fits within 1.31 m of the lane centre. */
const HALF_LENGTH = 6.8;
const HALF_WIDTH = 1.31;

interface Corner {
  x: number;
  y: number;
  h: number;
}

/** Keep the part of a triangle inside one face of the column or beam. */
function clip(ring: Corner[], axis: keyof Corner, sign: number, bound: number): Corner[] {
  const out: Corner[] = [];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[j], b = ring[i];
    const u = a[axis] * sign - bound, v = b[axis] * sign - bound;
    if ((u < 0) !== (v < 0)) {
      const t = u / (u - v);
      out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), h: a.h + t * (b.h - a.h) });
    }
    if (v < 0) out.push(b);
  }
  return out;
}

/** Whether a column from ground level, or a beam starting at `base`, occupies part of a lane. */
export type LaneConflict = (box: PierColumn, base?: number) => boolean;

const MADE = new WeakMap<Roads, LaneConflict>();
const SWEPT = new WeakMap<Roads, LaneConflict>();

/** The same lookup for the walker obstacles and the drawn viaducts. Only nearby triangles count. */
export function pierLanes(roads: Roads, includeOverhang = false): LaneConflict {
  const cache = includeOverhang ? SWEPT : MADE;
  const made = cache.get(roads);
  if (made) return made;
  const triangles: Corner[][] = [], boxes: number[][] = [], heights: number[] = [];
  let headroom = ABOVE;
  function add(a: Corner, b: Corner, c: Corner): void {
    triangles.push([a, b, c]);
    heights.push(headroom);
    boxes.push([Math.min(a.x, b.x, c.x), Math.min(a.y, b.y, c.y), Math.max(a.x, b.x, c.x), Math.max(a.y, b.y, c.y)]);
  }
  for (const { pts, lanes, back, cls } of roads.edges) {
    const half = LANE_WIDTH[cls] * (lanes + back) / 2;
    let left: Corner | undefined, right: Corner | undefined;
    for (let i = 0; i < pts.length; i += 3) {
      const [nx, ny] = mitredNormal(pts, 3, i / 3);
      const h = surfaceHeight(pts[i + 2]);
      const a = { x: pts[i] + nx * half, y: pts[i + 1] + ny * half, h };
      const b = { x: pts[i] - nx * half, y: pts[i + 1] - ny * half, h };
      if (left && right) {
        const x = pts[i] - pts[i - 3], y = pts[i + 1] - pts[i - 2];
        const k = includeOverhang ? HALF_LENGTH / (Math.hypot(x, y) || 1) : 0;
        // On a ramp the vehicle's centre can still be uphill when one end reaches a beam.
        headroom = ABOVE + Math.min(1, k) * Math.abs(h - left.h);
        add(right, b, a);
        add(right, a, left);
        if (includeOverhang) {
          // Where a road narrows, the next strip alone does not cover a vehicle over the join.
          const end = (l: Corner, r: Corner, sign: number): void => {
            const inset = (LANE_WIDTH[cls] / 2 - HALF_WIDTH) / (2 * half);
            const point = (t: number) => ({ x: l.x + t * (r.x - l.x), y: l.y + t * (r.y - l.y), h: l.h });
            const tip = (p: Corner) => ({ x: p.x + sign * x * k, y: p.y + sign * y * k, h: p.h });
            const p = point(inset), q = point(1 - inset), u = tip(p), v = tip(q);
            add(p, q, v);
            add(p, v, u);
          };
          end(left, right, -1);
          end(a, b, 1);
        }
      }
      left = a;
      right = b;
    }
  }
  const nearby = boxFile(boxes);
  const conflict: LaneConflict = (box, base = 0) => {
    const { x, y, top } = box;
    const u = Math.cos(box.heading), v = Math.sin(box.heading);
    const a = box.halfAlong + BESIDE, b = box.halfAcross + BESIDE;
    const dx = Math.abs(u) * a + Math.abs(v) * b, dy = Math.abs(v) * a + Math.abs(u) * b;
    const bounds = [x - dx, y - dy, x + dx, y + dy];
    for (const i of nearby(bounds)) {
      if (!boxesOverlap(bounds, boxes[i])) continue;
      const triangle = triangles[i];
      const above = heights[i];
      if (triangle.every((p) => p.h >= top) || triangle.every((p) => p.h + above <= base)) continue;
      // Work in the box's own frame. Checking its corners alone misses a lane across the middle.
      let part = triangle.map((p) => ({ x: (p.x - x) * u + (p.y - y) * v, y: (p.y - y) * u - (p.x - x) * v, h: p.h }));
      part = clip(clip(part, 'x', -1, a), 'x', 1, a);
      part = clip(clip(part, 'y', -1, b), 'y', 1, b);
      if (part.length && clip(clip(part, 'h', 1, top), 'h', -1, above - base).length) return true;
    }
    return false;
  };
  cache.set(roads, conflict);
  return conflict;
}
