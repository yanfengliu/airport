// Where the ground is opened over a road. The map's heights put some roads below the ground that
// are not in a tunnel: the ramps down to a tunnel's mouth, and roads held down to pass under
// another. Such a road runs in a cutting, the ground cut away over it, its floor at the road's own
// height and a wall up each side to the ground. Left under the ground it would not be seen, and
// what drives on it would be drawn driving on the grass.
//
// The cutting of a road is as wide as its paving and a margin each side, from where the road goes
// below the ground to where it comes up again. Where two cuttings lie on each other at one height,
// two roads that part or join below the ground, they are one cutting: no wall stands where there
// is floor at the foot of it, another road's or the road's own where it turns tighter than its
// cutting is wide. Where one floor is higher than the other, a road that crosses over a deeper one
// or climbs away beside it, the lower one's wall goes up to the higher floor and no further.
// Where the roads at a node meet at an angle, the floor is filled out
// between their ends. And a tunnel has a short open piece at each end that a cutting comes to: its
// mouth is the wall across the far end of that, a few metres in, or further in where the tunnel
// leaves an open road at an angle and its mouth would stand half in that road's cutting.

import type { Roads } from './layout.ts';
import { roadWidth } from './road-spec.ts';

/** Open a cutting below this depth in metres. Curb roads are exposed right to grade. */
export const CUT_BELOW = 0.02;
/** From the edge of a road's paving to the wall of its cutting, metres. */
export const CUT_MARGIN = 0.6;
/** No two cross-sections of a cutting are further apart along the road than this, metres. */
export const CUT_EVERY = 2;
/** How far into a tunnel its mouth stands from where the map begins the tunnel, metres, where nothing is in its way. */
export const MOUTH_SETBACK = 3;
/** And the furthest in it is moved to stand clear of an open road's cutting, metres. */
export const MOUTH_REACH = 24;
/** Two floors no further apart in height than this, metres, are one floor: no wall between them. */
export const ONE_FLOOR = 0.4;
/** How far outside a piece's outline a floor is looked for at the foot of its wall: on the line itself its own is there. */
const OUTSIDE = 0.05;
/** Walls are settled a stretch of this length at a time, metres. */
const WALL_PIECE = 1;

export interface Cuttings {
  /** The floor, as triangles: x, y and z of each corner, counter-clockwise seen from above. Everything the ground is opened over. */
  floor: number[];
  /**
   * The walls, seven numbers a stretch: its two ends at the floor, x, y and z of each, and the
   * height of its top, which is the ground's or a higher floor's. Going from the first end to the
   * second, the cutting is on the left.
   */
  walls: number[];
  /**
   * The tunnel mouths, seven numbers each: the middle of its sill, x, y and z; the way into the
   * tunnel, a unit vector; half the width of the tunnel's road; and the height of the top of the
   * wall it is in.
   */
  mouths: number[];
  /**
   * The paving of roads on the ground that lies over a cutting, as triangles of x and y, six
   * numbers each: a road that crosses over one. The ground is not opened under it, and the road
   * below is under a bridge there.
   */
  over: number[];
  /**
   * The open ends of the tunnels: which edge each is of, and the line of it, x, y and z of each of
   * its points, the way the edge goes. The road is in the open there, to be laid as any other is.
   */
  ends: { edge: number; pts: number[] }[];
}

/** One part of the floor: a road's stretch below the ground, a tunnel's open end, or what fills out a node. */
interface Piece {
  /** Level where a rising road meets the ground. Other pieces use -CUT_BELOW. */
  threshold?: number;
  /** Nine numbers a triangle. */
  tris: number[];
  /** Its outline, six numbers a stretch, the floor on the left. */
  rim: number[];
  /** Which stretch of the outline is a tunnel's mouth, and the half width of the road into it. */
  mouth?: { at: number; half: number };
}

/** A cross-section: the road's line there, and the edge of the floor to its left and to its right. */
interface Section {
  x: number;
  y: number;
  z: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
}

/**
 * Cross-sections along a road's line, each `half` to either side: one at each of its points, with
 * the corner mitred as the paving's is, and as many between as keep them `CUT_EVERY` apart; and
 * one wherever the road's height crosses `level`.
 */
function sections(pts: readonly number[], half: number, level: number): Section[] {
  const n = pts.length / 3;
  const corners: Section[] = [];
  for (let i = 0; i < n; i += 1) {
    const [x, y, z] = [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]];
    const p = Math.max(0, i - 1);
    const q = Math.min(n - 1, i + 1);
    let [ax, ay] = [x - pts[p * 3], y - pts[p * 3 + 1]];
    let [bx, by] = [pts[q * 3] - x, pts[q * 3 + 1] - y];
    const al = Math.hypot(ax, ay);
    const bl = Math.hypot(bx, by);
    if (al > 1e-6) [ax, ay] = [ax / al, ay / al];
    else [ax, ay] = [bx / (bl || 1), by / (bl || 1)];
    if (bl > 1e-6) [bx, by] = [bx / bl, by / bl];
    else [bx, by] = [ax, ay];
    let [tx, ty] = [ax + bx, ay + by];
    const tl = Math.hypot(tx, ty);
    if (tl < 1e-6) [tx, ty] = [ax, ay];
    else [tx, ty] = [tx / tl, ty / tl];
    const reach = half / Math.max(0.5, tx * ax + ty * ay);
    corners.push({ x, y, z, lx: x - ty * reach, ly: y + tx * reach, rx: x + ty * reach, ry: y - tx * reach });
  }
  const between = (a: Section, b: Section, t: number): Section => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    lx: a.lx + (b.lx - a.lx) * t,
    ly: a.ly + (b.ly - a.ly) * t,
    rx: a.rx + (b.rx - a.rx) * t,
    ry: a.ry + (b.ry - a.ry) * t,
  });
  const out: Section[] = [corners[0]];
  for (let i = 1; i < n; i += 1) {
    const [a, b] = [corners[i - 1], corners[i]];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1e-6) continue;
    const at = new Set<number>();
    const steps = Math.ceil(length / CUT_EVERY);
    for (let k = 1; k < steps; k += 1) at.add(k / steps);
    if (a.z < level !== b.z < level) at.add((level - a.z) / (b.z - a.z));
    for (const t of [...at].sort((p, q) => p - q)) if (t > 1e-9 && t < 1 - 1e-9) out.push(between(a, b, t));
    out.push(b);
  }
  return out;
}

/** A stretch of road as a piece of floor: its sections joined up, and its outline all the way round. */
function stretch(run: readonly Section[]): Piece {
  const tris: number[] = [];
  const rim: number[] = [];
  const last = run.length - 1;
  // Round it with the floor on the left: across the start, up the right side, across the end, back down the left.
  rim.push(run[0].lx, run[0].ly, run[0].z, run[0].rx, run[0].ry, run[0].z);
  for (let i = 0; i < last; i += 1) {
    const [a, b] = [run[i], run[i + 1]];
    tris.push(a.rx, a.ry, a.z, b.rx, b.ry, b.z, b.lx, b.ly, b.z, a.rx, a.ry, a.z, b.lx, b.ly, b.z, a.lx, a.ly, a.z);
    rim.push(a.rx, a.ry, a.z, b.rx, b.ry, b.z);
  }
  rim.push(run[last].rx, run[last].ry, run[last].z, run[last].lx, run[last].ly, run[last].z);
  for (let i = last; i > 0; i -= 1) rim.push(run[i].lx, run[i].ly, run[i].z, run[i - 1].lx, run[i - 1].ly, run[i - 1].z);
  return { tris, rim };
}

/** The outline of the least shape with no dents that holds all the points, counter-clockwise. */
function hull(points: readonly (readonly [number, number])[]): [number, number][] {
  const sorted = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const turn = (o: readonly number[], a: readonly number[], b: readonly number[]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: readonly (readonly [number, number])[]): [number, number][] => {
    const out: [number, number][] = [];
    for (const p of list) {
      while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], p) <= 1e-9) out.pop();
      out.push([p[0], p[1]]);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

const CELL = 12;

/** Triangles looked up by where they are: nine numbers each, x, y and z of each corner. */
class Patchwork {
  private readonly cells = new Map<number, number[]>();
  private readonly tris: number[] = [];

  private static key(cx: number, cy: number): number {
    return (cx + 4096) * 8192 + cy + 4096;
  }

  add(tris: readonly number[]): void {
    for (let at = 0; at < tris.length; at += 9) {
      const id = this.tris.length / 9;
      for (let k = 0; k < 9; k += 1) this.tris.push(tris[at + k]);
      const xs = [tris[at], tris[at + 3], tris[at + 6]];
      const ys = [tris[at + 1], tris[at + 4], tris[at + 7]];
      for (let cx = Math.floor(Math.min(...xs) / CELL); cx <= Math.floor(Math.max(...xs) / CELL); cx += 1) {
        for (let cy = Math.floor(Math.min(...ys) / CELL); cy <= Math.floor(Math.max(...ys) / CELL); cy += 1) {
          const key = Patchwork.key(cx, cy);
          let list = this.cells.get(key);
          if (!list) this.cells.set(key, (list = []));
          list.push(id);
        }
      }
    }
  }

  /** The height of each triangle the point is on, there. */
  heights(x: number, y: number): number[] {
    const out: number[] = [];
    const t = this.tris;
    for (const id of this.cells.get(Patchwork.key(Math.floor(x / CELL), Math.floor(y / CELL))) ?? []) {
      const o = id * 9;
      // How far the point is towards each corner: all three of one sign, it is on the triangle.
      const [x0, y0, x1, y1, x2, y2] = [t[o], t[o + 1], t[o + 3], t[o + 4], t[o + 6], t[o + 7]];
      const whole = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      if (Math.abs(whole) < 1e-12) continue;
      const u = ((x1 - x) * (y2 - y) - (y1 - y) * (x2 - x)) / whole;
      const v = ((x2 - x) * (y0 - y) - (y2 - y) * (x0 - x)) / whole;
      const w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      out.push(u * t[o + 2] + v * t[o + 5] + w * t[o + 8]);
    }
    return out;
  }

  /** Whether a triangle of x and y, six numbers at `at`, lies on a triangle here: more than touches it. */
  under(tri: readonly number[], at: number): boolean {
    const one = tri.slice(at, at + 6);
    const xs = [one[0], one[2], one[4]];
    const ys = [one[1], one[3], one[5]];
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const t = this.tris;
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx += 1) {
      for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy += 1) {
        for (const id of this.cells.get(Patchwork.key(cx, cy)) ?? []) {
          const o = id * 9;
          if (overlap(one, [t[o], t[o + 1], t[o + 3], t[o + 4], t[o + 6], t[o + 7]])) return true;
        }
      }
    }
    return false;
  }
}

/**
 * Whether two triangles, each x and y of its corners, lie on each other, and do not just touch
 * along a side or at a corner: neither has a side that the whole of the other is beyond.
 */
function overlap(p: readonly number[], q: readonly number[]): boolean {
  for (const [a, b] of [[p, q], [q, p]]) {
    for (let k = 0; k < 6; k += 2) {
      const [x0, y0, x1, y1, x2, y2] = [a[k], a[k + 1], a[(k + 2) % 6], a[(k + 3) % 6], a[(k + 4) % 6], a[(k + 5) % 6]];
      const length = Math.hypot(x1 - x0, y1 - y0);
      // Which side of this side the triangle's own third corner is on; a triangle with no area lies on nothing.
      const own = ((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)) / (length || 1);
      if (Math.abs(own) < 1e-6) return false;
      let beyond = true;
      for (let j = 0; j < 6 && beyond; j += 2) if ((((x1 - x0) * (b[j + 1] - y0) - (y1 - y0) * (b[j] - x0)) / length) * Math.sign(own) > 1e-3) beyond = false;
      if (beyond) return false;
    }
  }
  return true;
}

/** The first `length` metres of a line, carried straight on past its end if it is shorter. */
function firstOf(pts: readonly number[], length: number): number[] {
  const out = [pts[0], pts[1], pts[2]];
  let left = length;
  for (let i = 3; i < pts.length; i += 3) {
    const l = Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
    const last = i + 3 >= pts.length;
    if (l >= left || (last && l > 1e-6)) {
      const t = left / l;
      out.push(pts[i - 3] + (pts[i] - pts[i - 3]) * t, pts[i - 2] + (pts[i + 1] - pts[i - 2]) * t, pts[i - 1] + (pts[i + 2] - pts[i - 1]) * Math.min(1, t));
      return out;
    }
    if (l > 1e-6) out.push(pts[i], pts[i + 1], pts[i + 2]);
    left -= l;
  }
  return out;
}

/** A line's points the other way round. */
function reversed(pts: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = pts.length - 3; i >= 0; i -= 3) out.push(pts[i], pts[i + 1], pts[i + 2]);
  return out;
}

const CUTTINGS_CACHE = new WeakMap<Roads, Map<number, Cuttings>>();

/**
 * The cuttings of the map's roads. `deckFrom` is the height above which a road is on a deck and
 * not on the ground: the ground is opened under a deck as it is under the sky.
 */
export function cuttings(roads: Roads, deckFrom: number): Cuttings {
  let byDeck = CUTTINGS_CACHE.get(roads);
  const cached = byDeck?.get(deckFrom);
  if (cached) return cached;
  const result = computeCuttings(roads, deckFrom);
  if (!byDeck) CUTTINGS_CACHE.set(roads, (byDeck = new Map()));
  byDeck.set(deckFrom, result);
  return result;
}

function computeCuttings(roads: Roads, deckFrom: number): Cuttings {
  const pieces: Piece[] = [];
  /** The corners of the floor's ends at each node a cutting comes to, for filling out between them. */
  const ends = new Map<number, [number, number][]>();
  const endAt = (node: number, s: Section): void => {
    const list = ends.get(node) ?? ends.set(node, []).get(node)!;
    list.push([s.lx, s.ly], [s.rx, s.ry]);
  };
  /** The paving of what is on the ground, six numbers a triangle. */
  const level: number[] = [];

  for (const e of roads.edges) {
    if (e.tunnel) continue;
    // At the T1 Arrivals crosswalk the last 2 cm of rise take 4.58 m.
    // Keep the asphalt and its markings exposed until the curb reaches grade.
    const threshold = e.curb ? 0 : -CUT_BELOW;
    const sunk = (a: Section, b: Section): boolean => (a.z + b.z) / 2 < threshold;
    const all = sections(e.pts, roadWidth(e) / 2 + CUT_MARGIN, threshold);
    const paved = sections(e.pts, roadWidth(e) / 2, threshold);
    let run: Section[] = [];
    for (let i = 0; i < all.length; i += 1) {
      // There is a section wherever the road crosses the ground, so each piece between two is below it or is not.
      const before = i > 0 && sunk(all[i - 1], all[i]);
      const after = i + 1 < all.length && sunk(all[i], all[i + 1]);
      if (before || after) run.push(all[i]);
      if (!after) {
        if (run.length >= 2) pieces.push({ ...stretch(run), threshold });
        run = [];
      }
      if (i + 1 < all.length && !after && (all[i].z + all[i + 1].z) / 2 <= deckFrom) {
        const [a, b] = [paved[i], paved[i + 1]];
        level.push(a.rx, a.ry, b.rx, b.ry, b.lx, b.ly, a.rx, a.ry, b.lx, b.ly, a.lx, a.ly);
      }
    }
    if (all.length >= 2 && sunk(all[0], all[1])) endAt(e.a, all[0]);
    if (all.length >= 2 && sunk(all[all.length - 2], all[all.length - 1])) endAt(e.b, all[all.length - 1]);
  }

  // A tunnel's end that a cutting comes to is open for a few metres, to its mouth. Where each
  // begins is settled first, since the floor is filled out between the ends at a node, and how
  // far in each goes after, since its mouth is to stand clear of that.
  const reached = new Set(ends.keys());
  const stubs: { edge: number; back: boolean; line: number[]; half: number; least: number; most: number }[] = [];
  roads.edges.forEach((e, edge) => {
    if (!e.tunnel) return;
    // Open at both ends, it keeps a roof over its middle.
    const most = reached.has(e.a) && reached.has(e.b) ? Math.min(MOUTH_REACH, e.len / 2 - 1) : MOUTH_REACH;
    if (most < 0.5) return;
    for (const back of [false, true]) {
      if (!reached.has(back ? e.b : e.a)) continue;
      const line = back ? reversed(e.pts) : e.pts;
      const half = roadWidth(e) / 2;
      stubs.push({ edge, back, line, half, least: Math.min(MOUTH_SETBACK, most), most });
      endAt(back ? e.b : e.a, sections(firstOf(line, 1), half + CUT_MARGIN, -Infinity)[0]);
    }
  });

  // Between the ends of the pieces that meet at a node: the least shape that holds them all.
  for (const [node, corners] of ends) {
    if (corners.length < 4) continue;
    const outline = hull(corners);
    if (outline.length < 3) continue;
    let twice = 0;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) twice += outline[j][0] * outline[i][1] - outline[i][0] * outline[j][1];
    if (twice < 0.02) continue;
    const z = roads.nodes[node].z;
    const piece: Piece = { tris: [], rim: [] };
    for (let i = 0; i < outline.length; i += 1) {
      const [a, b] = [outline[i], outline[(i + 1) % outline.length]];
      if (i >= 1 && i + 1 < outline.length) piece.tris.push(outline[0][0], outline[0][1], z, a[0], a[1], z, b[0], b[1], z);
      piece.rim.push(a[0], a[1], z, b[0], b[1], z);
    }
    pieces.push(piece);
  }

  const floor = new Patchwork();
  for (const p of pieces) floor.add(p.tris);
  /**
   * The floors just outside a stretch of a piece's outline, to the right of the way round. The
   * piece's own is one of them where it lies on itself: a road that turns tighter than its
   * cutting is wide, or winds round over itself.
   */
  const beyond = (ax: number, ay: number, bx: number, by: number): number[] => {
    const length = Math.hypot(bx - ax, by - ay) || 1;
    return floor.heights((ax + bx) / 2 + ((by - ay) / length) * OUTSIDE, (ay + by) / 2 - ((bx - ax) / length) * OUTSIDE);
  };
  /** A stretch of outline cut into pieces no longer than `WALL_PIECE`: a long one may have another floor against one part of it only. */
  const cut = (rim: readonly number[], at: number): number[][] => {
    const [ax, ay, az, bx, by, bz] = rim.slice(at, at + 6);
    const parts = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / WALL_PIECE));
    return Array.from({ length: parts }, (_, k) => {
      const [t0, t1] = [k / parts, (k + 1) / parts];
      return [ax + (bx - ax) * t0, ay + (by - ay) * t0, az + (bz - az) * t0, ax + (bx - ax) * t1, ay + (by - ay) * t1, az + (bz - az) * t1];
    });
  };
  const open: Cuttings['ends'] = [];
  for (const stub of stubs) {
    // As far in as it takes for nothing else's floor to lie at the foot of the mouth, a metre at a time.
    let piece: Piece | null = null;
    let line: number[] = [];
    for (let along = stub.least; ; along = Math.min(stub.most, along + 1)) {
      line = firstOf(stub.line, along);
      const run = sections(line, stub.half + CUT_MARGIN, -Infinity);
      piece = stretch(run);
      // Its outline goes across the start, along the right side, and then across the far end.
      piece.mouth = { at: run.length, half: stub.half };
      const clear = cut(piece.rim, run.length * 6).every(([ax, ay, az, bx, by, bz]) => beyond(ax, ay, bx, by).every((z) => z > (az + bz) / 2 + ONE_FLOOR));
      if (clear || along >= stub.most) break;
    }
    floor.add(piece.tris);
    pieces.push(piece);
    open.push({ edge: stub.edge, pts: stub.back ? reversed(line) : line });
  }

  /**
   * How high the wall along a stretch of a piece's outline goes, or null where there is none: none
   * where there is floor at its foot at this floor's height or lower; to the lowest floor above
   * it there, if there is one; and to the ground.
   */
  const wallTop = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): number | null => {
    const foot = (az + bz) / 2;
    let top = 0;
    for (const z of beyond(ax, ay, bx, by)) {
      if (z <= foot + ONE_FLOOR) return null;
      top = Math.min(top, z);
    }
    return top > foot + 1e-6 ? top : null;
  };
  const out: Cuttings = { floor: [], walls: [], mouths: [], over: [], ends: open };
  for (const p of pieces) {
    out.floor.push(...p.tris);
    const threshold = p.threshold ?? -CUT_BELOW;
    for (let at = 0; at < p.rim.length; at += 6) {
      const [ax, ay, az, bx, by, bz] = p.rim.slice(at, at + 6);
      const length = Math.hypot(bx - ax, by - ay);
      // No wall where the floor is at the ground: a road coming up out of its cutting.
      if (length < 1e-6 || (az >= threshold - 1e-9 && bz >= threshold - 1e-9)) continue;
      // A mouth is in a wall that stands all the way across its opening, which is as wide as the tunnel's road.
      const mouth = p.mouth && at === p.mouth.at * 6 ? p.mouth : null;
      let lowest = 0;
      let across = true;
      for (const part of cut(p.rim, at)) {
        const top = wallTop(part[0], part[1], part[2], part[3], part[4], part[5]);
        if (top !== null) {
          out.walls.push(...part, top);
          lowest = Math.min(lowest, top);
        } else if (mouth && Math.hypot((part[0] + part[3]) / 2 - (ax + bx) / 2, (part[1] + part[4]) / 2 - (ay + by) / 2) <= mouth.half) across = false;
      }
      if (mouth && across) out.mouths.push((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, (by - ay) / length, -(bx - ax) / length, mouth.half, lowest);
    }
  }
  for (let at = 0; at < level.length; at += 6) if (floor.under(level, at)) out.over.push(...level.slice(at, at + 6));
  return out;
}

/**
 * The height of each floor of the cuttings at a place, lowest first: none where the ground is not
 * opened, and more than one where one road's cutting lies over another's.
 */
export function cuttingFloors(cut: Cuttings): (x: number, y: number) => number[] {
  const floor = new Patchwork();
  floor.add(cut.floor);
  // A place on the line between two triangles of one floor is on both of them.
  return (x, y) => floor.heights(x, y).sort((p, q) => p - q).filter((z, k, all) => k === 0 || z - all[k - 1] > 1e-6);
}
