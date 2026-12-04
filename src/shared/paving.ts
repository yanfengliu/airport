// Where the roads' paving lies and how high, for what stands over or under it. A floor people walk
// on is never where a vehicle would hit it, or where it would stand in the way of one: where a road
// passes under a floor there is room over the paving for the tallest vehicle and the slab, and
// where a road passes over a floor there is headroom under the deck. The terminals' walking floors
// are kept off the paving where that is not so (src/sim/terminal/plan.ts), and so are the floors
// drawn of them (src/render/static/interiors.ts).
//
// The paving is where it is drawn and driven: along each road's line as the layout has it, after
// its lanes are put where they lie (src/shared/road-fit.ts), all its width.

import type { RoadEdge } from './layout.ts';
import { roadWidth } from './road-spec.ts';

/** How deep a road's deck is drawn under its running surface where it is up, metres. */
export const DECK_THICKNESS = 1.3;
/** How far under a floor a road's paving must be, metres: 4.1 m for the tallest vehicle and 0.4 m of slab. */
export const UNDER_FLOOR = 4.5;
/** How far over a floor a road's paving must be, metres: 2.4 m of headroom under its deck. */
export const OVER_FLOOR = 2.4 + DECK_THICKNESS;
/** The furthest from the paving a floor may be asked to keep, metres. */
export const MOST_MARGIN = 2;
/** How far short of the paving a floor stops where a road runs through it, metres: the slab's edge. */
export const FLOOR_EDGE = 0.1;
/** How far from the paving the glass along that edge stands, metres: in from the slab's edge by the depth of its frame. */
export const EDGE_GLASS = FLOOR_EDGE + 0.2;

/** Side of the squares the paving is filed under, metres. */
const BUCKET = 16;
/** Sides of the outline drawn round each end of a stretch of road, a half-circle's worth. */
const CAP_SIDES = 4;

export interface Paving {
  /**
   * Whether a floor `h` metres up at (x, y) is clear of every road's paving within `margin` metres
   * of the point (at most `MOST_MARGIN`): the paving there is far enough under it or over it.
   */
  clear(x: number, y: number, h: number, margin?: number): boolean;
  /**
   * Whether any paving could be too near a floor between heights `lo` and `hi` anywhere in a box,
   * within `margin` metres of it: false means the whole box is clear, true only that it may not be.
   */
  near(x0: number, y0: number, x1: number, y1: number, lo: number, hi: number, margin?: number): boolean;
  /** The height of the lowest paving over a floor `h` metres up at (x, y), within `margin` metres of the point; Infinity if there is none. */
  above(x: number, y: number, h: number, margin?: number): number;
  /**
   * Where a floor between heights `lo` and `hi` would be too near the paving in a box, `margin`
   * metres round it (at most `MOST_MARGIN`): one convex outline, counter-clockwise, for each
   * stretch of road whose height is too near along some of it, over all its width and round its
   * ends where they are too near too. A point outside every one is `clear`; one inside is not,
   * but for a few centimetres round the ends, which are drawn as a few straight sides outside the
   * half-circle.
   */
  cuts(x0: number, y0: number, x1: number, y1: number, lo: number, hi: number, margin?: number): number[][];
}

/** The paving of the given roads. */
export function pavingOf(edges: readonly Pick<RoadEdge, 'pts' | 'cls' | 'lanes' | 'back'>[]): Paving {
  // Each stretch between two points of a road: its ends, their heights and half the road's width.
  const segs: number[] = [];
  const buckets = new Map<number, number[]>();
  const key = (bx: number, by: number): number => (bx + 32768) * 65536 + (by + 32768);
  for (const e of edges) {
    const half = roadWidth(e) / 2;
    const p = e.pts;
    for (let i = 0; i + 5 < p.length; i += 3) {
      const s = segs.length;
      segs.push(p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5], half);
      const reach = half + MOST_MARGIN;
      const [bx0, bx1] = [Math.floor((Math.min(p[i], p[i + 3]) - reach) / BUCKET), Math.floor((Math.max(p[i], p[i + 3]) + reach) / BUCKET)];
      const [by0, by1] = [Math.floor((Math.min(p[i + 1], p[i + 4]) - reach) / BUCKET), Math.floor((Math.max(p[i + 1], p[i + 4]) + reach) / BUCKET)];
      for (let bx = bx0; bx <= bx1; bx += 1) {
        for (let by = by0; by <= by1; by += 1) {
          const k = key(bx, by);
          const list = buckets.get(k);
          if (list) list.push(s);
          else buckets.set(k, [s]);
        }
      }
    }
  }
  const tooNear = (z: number, lo: number, hi: number): boolean => z > lo - UNDER_FLOOR && z < hi + OVER_FLOOR;
  /** The heights of the paving within `margin` of a point, each passed to `see` until it says to stop. */
  const heights = (x: number, y: number, margin: number, see: (z: number) => boolean): void => {
    for (const s of buckets.get(key(Math.floor(x / BUCKET), Math.floor(y / BUCKET))) ?? []) {
      const [ax, ay, az, bx, by, bz, half] = [segs[s], segs[s + 1], segs[s + 2], segs[s + 3], segs[s + 4], segs[s + 5], segs[s + 6]];
      const [dx, dy] = [bx - ax, by - ay];
      const long = dx * dx + dy * dy;
      const t = long > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / long)) : 0;
      if (Math.hypot(x - ax - dx * t, y - ay - dy * t) > half + margin) continue;
      if (see(az + (bz - az) * t)) return;
    }
  };
  return {
    clear(x, y, h, margin = 0) {
      let clear = true;
      heights(x, y, margin, (z) => !(clear = !tooNear(z, h, h)));
      return clear;
    },
    above(x, y, h, margin = 0) {
      let least = Infinity;
      heights(x, y, margin, (z) => {
        if (z > h) least = Math.min(least, z);
        return false;
      });
      return least;
    },
    near(x0, y0, x1, y1, lo, hi, margin = 0) {
      let near = false;
      inBox(x0, y0, x1, y1, margin, (s) => {
        near = Math.max(segs[s + 2], segs[s + 5]) > lo - UNDER_FLOOR && Math.min(segs[s + 2], segs[s + 5]) < hi + OVER_FLOOR;
        return near;
      });
      return near;
    },
    cuts(x0, y0, x1, y1, lo, hi, margin = 0) {
      const out: number[][] = [];
      inBox(x0, y0, x1, y1, margin, (s) => {
        const cut = cutOf(segs[s], segs[s + 1], segs[s + 2], segs[s + 3], segs[s + 4], segs[s + 5], segs[s + 6] + margin, lo - UNDER_FLOOR, hi + OVER_FLOOR);
        if (cut) out.push(cut);
        return false;
      });
      return out;
    },
  };

  /** Each stretch of road whose paving, `margin` metres round, may reach into a box, once, until `see` says to stop. */
  function inBox(x0: number, y0: number, x1: number, y1: number, margin: number, see: (s: number) => boolean): void {
    const seen = new Set<number>();
    for (let bx = Math.floor(x0 / BUCKET); bx <= Math.floor(x1 / BUCKET); bx += 1) {
      for (let by = Math.floor(y0 / BUCKET); by <= Math.floor(y1 / BUCKET); by += 1) {
        for (const s of buckets.get(key(bx, by)) ?? []) {
          if (seen.has(s)) continue;
          seen.add(s);
          const reach = segs[s + 6] + margin;
          if (Math.max(segs[s], segs[s + 3]) + reach < x0 || Math.min(segs[s], segs[s + 3]) - reach > x1) continue;
          if (Math.max(segs[s + 1], segs[s + 4]) + reach < y0 || Math.min(segs[s + 1], segs[s + 4]) - reach > y1) continue;
          if (see(s)) return;
        }
      }
    }
  }
}

/**
 * The outline of where a floor is too near one stretch of road, from (ax, ay) at height az to
 * (bx, by) at bz, `reach` metres either side: along the stretch where its height is between `low`
 * and `high`, and round an end that is, or null if none of it is. As `clear` asks, a point beyond
 * an end is as near as the end is.
 */
function cutOf(ax: number, ay: number, az: number, bx: number, by: number, bz: number, reach: number, low: number, high: number): number[] | null {
  const near = (z: number): boolean => z > low && z < high;
  // Where along the stretch, as fractions of it, the height is between the two.
  let [t0, t1] = [-Infinity, Infinity];
  if (az === bz) {
    if (!near(az)) return null;
  } else {
    const [p, q] = [(low - az) / (bz - az), (high - az) / (bz - az)];
    [t0, t1] = [Math.min(p, q), Math.max(p, q)];
    if (t1 <= 0 || t0 >= 1) return null;
  }
  const long = Math.hypot(bx - ax, by - ay);
  const [ux, uy] = long > 1e-9 ? [(bx - ax) / long, (by - ay) / long] : [1, 0];
  // The point `u` metres along the stretch and `v` to its left.
  const out: number[] = [];
  const at = (u: number, v: number): void => {
    out.push(ax + u * ux - v * uy, ay + u * uy + v * ux);
  };
  // Round an end: straight sides each touching the half-circle, a corner between each two.
  const corner = reach / Math.cos(Math.PI / (2 * CAP_SIDES));
  const cap = (u: number, from: number): void => {
    for (let k = 0; k < CAP_SIDES; k += 1) {
      const a = from + ((k + 0.5) * Math.PI) / CAP_SIDES;
      at(u + corner * Math.cos(a), corner * Math.sin(a));
    }
  };
  const [u0, u1] = [Math.max(t0, 0) * long, Math.min(t1, 1) * long];
  at(u0, -reach);
  at(u1, -reach);
  if (t1 >= 1) cap(u1, -Math.PI / 2);
  at(u1, reach);
  at(u0, reach);
  if (t0 <= 0) cap(u0, Math.PI / 2);
  return out;
}
