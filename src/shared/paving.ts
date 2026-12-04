// Where the roads' paving lies and how high, for what stands over or under it. A floor people walk
// on is never where a vehicle would hit it, or where it would stand in the way of one: where a road
// passes under a floor there is room over the paving for the tallest vehicle and the slab, and
// where a road passes over a floor there is headroom under the deck. The terminals' walking floors
// are kept off the paving where that is not so (src/sim/terminal/plan.ts), and so are the floors
// drawn of them (src/render/static/interiors.ts).
//
// The paving is where it is drawn and driven: along each road's line as the layout has it, after
// its lanes are put where they lie (src/shared/road-fit.ts), all its width, its corners mitred as
// the roads are drawn (src/shared/strip.ts), each stretch of it the two triangles it is drawn as,
// and its running surface as high as it is drawn, lifted onto its deck where it is up
// (`surfaceHeight`). Round each end of a road it is as far as half its width: a road meeting
// others there, or a vehicle turning, is as near as its end.

import { pavedSides, roadWidth, surfaceHeight } from './road-spec.ts';
import type { RoadEdge } from './layout.ts';
import { mitredNormal } from './strip.ts';

/** How deep a road's deck is drawn under its line, metres. */
export const DECK_THICKNESS = 1.3;
/** How tall the tallest vehicle on the roads is, metres. */
export const VEHICLE = 4.1;
/** How far under a floor a road's running surface must be, metres: room for the tallest vehicle and 0.4 m of slab. */
export const UNDER_FLOOR = VEHICLE + 0.4;
/** How far under a road's deck a floor must be, metres. */
export const HEADROOM = 2.4;
/** How far over a floor a road's line must be, metres: the headroom under its deck. */
export const OVER_FLOOR = HEADROOM + DECK_THICKNESS;
/** The furthest from the paving a floor may be asked to keep, metres. */
export const MOST_MARGIN = 2;
/** How far short of the paving a floor stops where a road runs through it, metres: the slab's edge. */
export const FLOOR_EDGE = 0.1;
/** How far from the paving the glass along that edge stands, metres: in from the slab's edge by the depth of its frame. */
export const EDGE_GLASS = FLOOR_EDGE + 0.2;

/** Side of the squares the paving is filed under, metres. */
const BUCKET = 16;
/** Sides of the outline round each end of a road. */
const END_SIDES = 16;
/** Smaller than this, square metres, a piece of paving is none. */
const SLIVER = 1e-9;

export interface Paving {
  /**
   * Whether a floor `h` metres up at (x, y) is clear of every road's paving within `margin` metres
   * of the point (at most `MOST_MARGIN`): the paving there is far enough under it or over it.
   */
  clear(x: number, y: number, h: number, margin?: number): boolean;
  /**
   * The height of the underside of the lowest road's deck over a floor `h` metres up, its line
   * higher than the floor, within `margin` metres of (x, y) (looked for across the square round
   * the point): Infinity if none is. Under a road too near the floor it is lower than the floor.
   */
  underside(x: number, y: number, h: number, margin?: number): number;
  /**
   * Where a floor between heights `lo` and `hi` would be too near the paving in a box, `margin`
   * metres round it (at most `MOST_MARGIN`): one convex outline, counter-clockwise, for each piece
   * of paving whose height is too near over some of it, round the part of it that is. A point
   * outside every one is `clear`; one inside is not, but for up to a fiftieth of the margin more
   * than the margin, the outlines being grown by sixteen straight sides round its circle.
   */
  cuts(x0: number, y0: number, x1: number, y1: number, lo: number, hi: number, margin?: number): number[][];
  /**
   * How high the paving within `margin` metres of (x, y) is (looked for across the square round
   * the point): its running surface at the highest and its line at the lowest. Null if none is.
   */
  heights(x: number, y: number, margin?: number): { surface: number; line: number } | null;
}

/**
 * Each piece of the paving: a convex outline, counter-clockwise, as x, y, the height of its running
 * surface and the height of the road's line, by fours, each of them even across the piece.
 */
type Piece = number[];

/** The pieces of each road's paving: the triangles its surface is drawn as, and an outline round each of its ends. */
export function pavingPieces(edges: readonly Pick<RoadEdge, 'pts' | 'cls' | 'lanes' | 'back' | 'taper'>[]): Piece[] {
  const pieces: Piece[] = [];
  const add = (piece: Piece): void => {
    let area = 0;
    for (let i = 0, j = piece.length - 4; i < piece.length; j = i, i += 4) area += piece[j] * piece[i + 1] - piece[i] * piece[j + 1];
    if (Math.abs(area) < 2 * SLIVER) return;
    if (area < 0) {
      // Turned the other way, as where a road's sides cross: the same ground, counter-clockwise.
      const turned: Piece = [];
      for (let i = piece.length - 4; i >= 0; i -= 4) turned.push(piece[i], piece[i + 1], piece[i + 2], piece[i + 3]);
      pieces.push(turned);
    } else pieces.push(piece);
  };
  for (const e of edges) {
    const p = e.pts;
    const n = p.length / 3;
    if (n < 2) continue;
    const half = roadWidth(e) / 2;
    const sides = pavedSides(e);
    // Each point's two corners, left and right, as the strip is drawn.
    const corners: number[] = [];
    for (let i = 0; i < n; i += 1) {
      const [lx, ly] = mitredNormal(p, 3, i);
      const [left, right] = sides ? [sides.lefts[i], sides.rights[i]] : [half, half];
      corners.push(p[i * 3] + lx * left, p[i * 3 + 1] + ly * left, p[i * 3] - lx * right, p[i * 3 + 1] - ly * right);
    }
    const corner = (i: number, side: 0 | 2): number[] => [corners[i * 4 + side], corners[i * 4 + side + 1], surfaceHeight(p[i * 3 + 2]), p[i * 3 + 2]];
    for (let i = 0; i + 1 < n; i += 1) {
      // The two triangles the stretch is drawn as (src/render/builder.ts, `ribbon`).
      add([...corner(i, 2), ...corner(i + 1, 2), ...corner(i + 1, 0)]);
      add([...corner(i, 2), ...corner(i + 1, 0), ...corner(i, 0)]);
    }
    // Round each end, as far as half the road's whole width, tapered or not.
    for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
      const heading = Math.atan2(p[i * 3 + 1] - p[j * 3 + 1], p[i * 3] - p[j * 3]);
      const far = half / Math.cos(Math.PI / END_SIDES);
      const ring: Piece = [];
      for (let k = 0; k < END_SIDES; k += 1) {
        const a = heading + ((k + 0.5) * 2 * Math.PI) / END_SIDES;
        ring.push(p[i * 3] + far * Math.cos(a), p[i * 3 + 1] + far * Math.sin(a), surfaceHeight(p[i * 3 + 2]), p[i * 3 + 2]);
      }
      add(ring);
    }
  }
  return pieces;
}

/** The paving made of each list of roads: one for the map's roads, however many ask for it. */
const MADE = new WeakMap<readonly object[], Paving>();

/** The paving of the given roads. */
export function pavingOf(edges: readonly Pick<RoadEdge, 'pts' | 'cls' | 'lanes' | 'back' | 'taper'>[]): Paving {
  const made = MADE.get(edges);
  if (made) return made;
  const paving = paved(edges);
  MADE.set(edges, paving);
  return paving;
}

function paved(edges: readonly Pick<RoadEdge, 'pts' | 'cls' | 'lanes' | 'back' | 'taper'>[]): Paving {
  const pieces = pavingPieces(edges);
  // The box round each piece, and the squares each is filed under.
  const boxes = pieces.map((piece) => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < piece.length; i += 4) [x0, y0, x1, y1] = [Math.min(x0, piece[i]), Math.min(y0, piece[i + 1]), Math.max(x1, piece[i]), Math.max(y1, piece[i + 1])];
    return [x0, y0, x1, y1];
  });
  const buckets = new Map<number, number[]>();
  const key = (bx: number, by: number): number => (bx + 32768) * 65536 + (by + 32768);
  boxes.forEach(([x0, y0, x1, y1], s) => {
    for (let bx = Math.floor((x0 - MOST_MARGIN) / BUCKET); bx <= Math.floor((x1 + MOST_MARGIN) / BUCKET); bx += 1) {
      for (let by = Math.floor((y0 - MOST_MARGIN) / BUCKET); by <= Math.floor((y1 + MOST_MARGIN) / BUCKET); by += 1) {
        const k = key(bx, by);
        const list = buckets.get(k);
        if (list) list.push(s);
        else buckets.set(k, [s]);
      }
    }
  });
  /** Each piece whose box, `margin` metres round, holds the point, until `see` says to stop. */
  const around = (x: number, y: number, margin: number, see: (piece: Piece) => boolean): void => {
    for (const s of buckets.get(key(Math.floor(x / BUCKET), Math.floor(y / BUCKET))) ?? []) {
      const [x0, y0, x1, y1] = boxes[s];
      if (x < x0 - margin || x > x1 + margin || y < y0 - margin || y > y1 + margin) continue;
      if (see(pieces[s])) return;
    }
  };
  return {
    clear(x, y, h, margin = 0) {
      let clear = true;
      around(x, y, margin, (piece) => {
        const near = tooNear(piece, h, h);
        if (near && distance(near, x, y) <= margin) clear = false;
        return !clear;
      });
      return clear;
    },
    underside(x, y, h, margin = 0) {
      let least = Infinity;
      around(x, y, margin, (piece) => {
        // The part of it within the square round the point whose line is over the floor.
        const part = squareOf(piece, x, y, margin, (k, p) => p[k + 3] - h);
        if (part) for (let k = 0; k < part.length; k += 4) least = Math.min(least, part[k + 3] - DECK_THICKNESS);
        return false;
      });
      return least;
    },
    heights(x, y, margin = 0) {
      let [surface, line] = [-Infinity, Infinity];
      around(x, y, margin, (piece) => {
        const part = squareOf(piece, x, y, margin);
        if (part) for (let k = 0; k < part.length; k += 4) [surface, line] = [Math.max(surface, part[k + 2]), Math.min(line, part[k + 3])];
        return false;
      });
      return surface === -Infinity ? null : { surface, line };
    },
    cuts(x0, y0, x1, y1, lo, hi, margin = 0) {
      const out: number[][] = [];
      const seen = new Set<number>();
      for (let bx = Math.floor(x0 / BUCKET); bx <= Math.floor(x1 / BUCKET); bx += 1) {
        for (let by = Math.floor(y0 / BUCKET); by <= Math.floor(y1 / BUCKET); by += 1) {
          for (const s of buckets.get(key(bx, by)) ?? []) {
            if (seen.has(s)) continue;
            seen.add(s);
            const box = boxes[s];
            if (box[2] + margin < x0 || box[0] - margin > x1 || box[3] + margin < y0 || box[1] - margin > y1) continue;
            const near = tooNear(pieces[s], lo, hi);
            if (near) out.push(grown(near, margin));
          }
        }
      }
      return out;
    },
  };
}

/**
 * The part of a piece of paving within the square `margin` metres round (x, y), and where `also` of
 * a corner is more than nothing if it is given: null if none of it is.
 */
function squareOf(piece: Piece, x: number, y: number, margin: number, also?: (k: number, part: Piece) => number): Piece | null {
  const m = Math.max(margin, 1e-9);
  let part: Piece | null = piece;
  const sides: ((k: number) => number)[] = [(k) => part![k] - (x - m), (k) => x + m - part![k], (k) => part![k + 1] - (y - m), (k) => y + m - part![k + 1]];
  if (also) sides.push((k) => also(k, part!));
  for (const f of sides) {
    part = keep(part, f, -Infinity);
    if (!part) return null;
  }
  return part;
}

/**
 * The part of a piece of paving too near a floor between heights `lo` and `hi`: where its running
 * surface is less than `UNDER_FLOOR` under the lower, and its deck's underside less than
 * `HEADROOM` over the higher. Null if none of it is.
 */
function tooNear(piece: Piece, lo: number, hi: number): Piece | null {
  const under = keep(piece, (k) => piece[k + 2] - (lo - UNDER_FLOOR));
  return under && keep(under, (k) => hi + OVER_FLOOR - under[k + 3]);
}

/**
 * The part of a convex outline (x, y, and two heights by fours) where `f` of a corner, given where
 * its x is, is more than nothing, with `f` even across it: null if none is, or if it is no bigger
 * than `least`, square metres, a sliver unless asked otherwise.
 */
function keep(piece: Piece, f: (k: number) => number, least = SLIVER): Piece | null {
  const out: Piece = [];
  const n = piece.length / 4;
  let all = true;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const [fi, fj] = [f(i * 4), f(j * 4)];
    if (fi > 0) out.push(piece[i * 4], piece[i * 4 + 1], piece[i * 4 + 2], piece[i * 4 + 3]);
    else all = false;
    if (fi > 0 !== fj > 0) {
      const t = fi / (fi - fj);
      for (let c = 0; c < 4; c += 1) out.push(piece[i * 4 + c] + (piece[j * 4 + c] - piece[i * 4 + c]) * t);
    }
  }
  if (all) return piece;
  if (!out.length) return null;
  let area = 0;
  for (let i = 0, j = out.length - 4; i < out.length; j = i, i += 4) area += out[j] * out[i + 1] - out[i] * out[j + 1];
  return area > 2 * least ? out : null;
}

/** How far a point is from a convex outline (x, y, and two heights by fours): nothing inside it. */
function distance(piece: Piece, x: number, y: number): number {
  let inside = true;
  let least = Infinity;
  for (let i = 0, j = piece.length - 4; i < piece.length; j = i, i += 4) {
    const [ax, ay, bx, by] = [piece[j], piece[j + 1], piece[i], piece[i + 1]];
    const [dx, dy] = [bx - ax, by - ay];
    if (dx * (y - ay) - dy * (x - ax) < 0) inside = false;
    const long = dx * dx + dy * dy;
    const t = long > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / long)) : 0;
    least = Math.min(least, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return inside ? 0 : least;
}

/** Sides of the outline the paving is grown by: a circle's, near enough, the same for every piece, so that where two pieces meet they grow alike. */
const ROUND_SIDES = 16;

/**
 * A convex outline (x, y, and two heights by fours) grown by `margin` all round, as x, y pairs
 * counter-clockwise: grown by an outline of `ROUND_SIDES` sides round the circle of the margin,
 * which has a side square to each axis, so that the outline stands off it by the margin and by up
 * to a fiftieth of the margin more, and the corners of two pieces that meet grow to the same
 * points.
 */
function grown(piece: Piece, margin: number): number[] {
  const xy: number[] = [];
  for (let i = 0; i < piece.length; i += 4) xy.push(piece[i], piece[i + 1]);
  if (margin <= 0) return hull(xy);
  const far = margin / Math.cos(Math.PI / ROUND_SIDES);
  const all: number[] = [];
  for (let k = 0; k < ROUND_SIDES; k += 1) {
    const a = ((k + 0.5) * 2 * Math.PI) / ROUND_SIDES;
    const [ox, oy] = [far * Math.cos(a), far * Math.sin(a)];
    for (let i = 0; i < xy.length; i += 2) all.push(xy[i] + ox, xy[i + 1] + oy);
  }
  return hull(all);
}

/** The convex hull of some points, x, y pairs, counter-clockwise, with no corner on a side or on another. */
function hull(xy: readonly number[]): number[] {
  const pts: [number, number][] = [];
  for (let i = 0; i < xy.length; i += 2) pts.push([xy[i], xy[i + 1]]);
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const turn = (o: [number, number], a: [number, number], b: [number, number]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (list: [number, number][]): [number, number][] => {
    const out: [number, number][] = [];
    for (const p of list) {
      while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], p) <= 1e-12) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  const ring = [...chain(pts), ...chain([...pts].reverse())];
  return ring.flat();
}
