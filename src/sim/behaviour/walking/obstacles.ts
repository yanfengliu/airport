// What a walker does not walk through on the way from one cell of a walking grid (grid.ts) to the
// next, as segments: walls, the walls and glass of rooms but for their doors, the sides of
// furniture and of seats, the ropes of a line. The grid makes stepping across one costly; this lets
// a walker keep its line clear of them too (`crosses`), and by the width of its body (`within`).

/** The buckets of an Obstacles as one list: bucket (i, j) holds `items[start[k] .. start[k + 1])`, k = (i - i0) * rows + (j - j0). */
interface Buckets {
  i0: number;
  j0: number;
  cols: number;
  rows: number;
  start: Int32Array;
  /** Segment endpoints packed inline per bucket entry: cx, cy, dx, dy (4 floats each). */
  coords: Float64Array;
}

/** Segments in buckets of a few metres, on one level, to find quickly whether a short step crosses one. */
export class Obstacles {
  private readonly segs: number[] = [];
  /** The buckets' size, metres: how quickly it answers, not what. A step longer than a bucket is still answered in full. */
  private readonly size: number;
  /** Made when first asked after a segment is added: every walker asks at every step, and a table by key was a fifth of a day's run. */
  private buckets: Buckets | null = null;

  /** Kept in buckets of `size` metres. */
  constructor(size = 4) {
    this.size = size;
  }

  /** How many times a segment has been added: what is worked out from the segments holds while this does. */
  version = 0;

  add(x1: number, y1: number, x2: number, y2: number): void {
    this.segs.push(x1, y1, x2, y2);
    this.buckets = null;
    this.version += 1;
  }

  /** Each segment into every bucket its box touches, in the order they were added. */
  private index(): Buckets {
    const { segs, size } = this;
    const span = (s: number): [number, number, number, number] => [
      Math.floor(Math.min(segs[s], segs[s + 2]) / size),
      Math.floor(Math.max(segs[s], segs[s + 2]) / size),
      Math.floor(Math.min(segs[s + 1], segs[s + 3]) / size),
      Math.floor(Math.max(segs[s + 1], segs[s + 3]) / size),
    ];
    let [i0, i1, j0, j1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let s = 0; s < segs.length; s += 4) {
      const [a, b, c, d] = span(s);
      [i0, i1, j0, j1] = [Math.min(i0, a), Math.max(i1, b), Math.min(j0, c), Math.max(j1, d)];
    }
    if (!segs.length) [i0, i1, j0, j1] = [0, -1, 0, -1];
    const [cols, rows] = [i1 - i0 + 1, j1 - j0 + 1];
    const start = new Int32Array(cols * rows + 1);
    for (let s = 0; s < segs.length; s += 4) {
      const [a, b, c, d] = span(s);
      for (let i = a; i <= b; i += 1) for (let j = c; j <= d; j += 1) start[(i - i0) * rows + (j - j0) + 1] += 1;
    }
    for (let k = 1; k < start.length; k += 1) start[k] += start[k - 1];
    const coords = new Float64Array(start[start.length - 1] * 4);
    const next = start.slice(0, -1);
    for (let s = 0; s < segs.length; s += 4) {
      const [a, b, c, d] = span(s);
      const cx = segs[s], cy = segs[s + 1], dx = segs[s + 2], dy = segs[s + 3];
      for (let i = a; i <= b; i += 1) {
        for (let j = c; j <= d; j += 1) {
          const o = next[(i - i0) * rows + (j - j0)]++ * 4;
          coords[o] = cx;
          coords[o + 1] = cy;
          coords[o + 2] = dx;
          coords[o + 3] = dy;
        }
      }
    }
    return { i0, j0, cols, rows, start, coords };
  }

  /**
   * Whether the way straight from a to b crosses one. Ending on one, or starting from it, is not
   * crossing it; going through one's end is, as where two meet at a corner the way goes through both.
   */
  crosses(ax: number, ay: number, bx: number, by: number): boolean {
    // Asked for every step of every walker: nothing is made here, not a list nor a function.
    const size = this.size;
    const { i0, j0, cols, rows, start, coords } = (this.buckets ??= this.index());
    const minX = ax < bx ? ax : bx;
    const maxX = ax < bx ? bx : ax;
    const minY = ay < by ? ay : by;
    const maxY = ay < by ? by : ay;
    const iLast = Math.min(Math.floor(maxX / size) - i0, cols - 1);
    const jFirst = Math.max(Math.floor(minY / size) - j0, 0);
    const jLast = Math.min(Math.floor(maxY / size) - j0, rows - 1);
    const abx = bx - ax;
    const aby = by - ay;
    const xLo = minX - 1e-6;
    const xHi = maxX + 1e-6;
    const yLo = minY - 1e-6;
    const yHi = maxY + 1e-6;
    for (let i = Math.max(Math.floor(minX / size) - i0, 0); i <= iLast; i += 1) {
      const colBase = i * rows;
      for (let j = jFirst; j <= jLast; j += 1) {
        const k = colBase + j;
        for (let o = start[k] * 4, end = start[k + 1] * 4; o < end; o += 4) {
          const cx = coords[o];
          const cy = coords[o + 1];
          const dx = coords[o + 2];
          const dy = coords[o + 3];
          if ((cx < xLo && dx < xLo) || (cx > xHi && dx > xHi) || (cy < yLo && dy < yLo) || (cy > yHi && dy > yHi)) continue;
          // Which side of the segment each end of the way is on, and which side of the way each end of the segment.
          const cdx = dx - cx;
          const cdy = dy - cy;
          const d1 = cdx * (ay - cy) - cdy * (ax - cx);
          const d2 = cdx * (by - cy) - cdy * (bx - cx);
          if (!((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9))) continue;
          const d3 = abx * (cy - ay) - aby * (cx - ax);
          const d4 = abx * (dy - ay) - aby * (dx - ax);
          if (!((d3 > 1e-9 && d4 > 1e-9) || (d3 < -1e-9 && d4 < -1e-9))) return true;
        }
      }
    }
    return false;
  }

  /**
   * Whether any comes within `r` metres of the way straight from a to b: a walker's body, as wide,
   * touches it. A way that crosses one comes within any distance of it. Unlike `crosses`, starting
   * from one or ending on one is coming within it.
   */
  within(ax: number, ay: number, bx: number, by: number, r: number): boolean {
    const size = this.size;
    const { i0, j0, cols, rows, start, coords } = (this.buckets ??= this.index());
    // A long way is asked in stretches of a bucket's size, so that one aslant is not asked of every
    // bucket of the square it spans.
    const span = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    const pieces = span > size ? Math.ceil(span / size) : 1;
    const r2 = r * r;
    for (let piece = 0; piece < pieces; piece += 1) {
      const px = ax + ((bx - ax) * piece) / pieces;
      const py = ay + ((by - ay) * piece) / pieces;
      const qx = piece + 1 === pieces ? bx : ax + ((bx - ax) * (piece + 1)) / pieces;
      const qy = piece + 1 === pieces ? by : ay + ((by - ay) * (piece + 1)) / pieces;
      const xLo = (px < qx ? px : qx) - r;
      const xHi = (px < qx ? qx : px) + r;
      const yLo = (py < qy ? py : qy) - r;
      const yHi = (py < qy ? qy : py) + r;
      const iLast = Math.min(Math.floor(xHi / size) - i0, cols - 1);
      const jFirst = Math.max(Math.floor(yLo / size) - j0, 0);
      const jLast = Math.min(Math.floor(yHi / size) - j0, rows - 1);
      const pqx = qx - px;
      const pqy = qy - py;
      const pq2 = pqx * pqx + pqy * pqy;
      for (let i = Math.max(Math.floor(xLo / size) - i0, 0); i <= iLast; i += 1) {
        const colBase = i * rows;
        for (let j = jFirst; j <= jLast; j += 1) {
          const k = colBase + j;
          for (let o = start[k] * 4, end = start[k + 1] * 4; o < end; o += 4) {
            const cx = coords[o];
            const cy = coords[o + 1];
            const dx = coords[o + 2];
            const dy = coords[o + 3];
            if ((cx < xLo && dx < xLo) || (cx > xHi && dx > xHi) || (cy < yLo && dy < yLo) || (cy > yHi && dy > yHi)) continue;
            const cdx = dx - cx;
            const cdy = dy - cy;
            // Crossing it: each end of either on a different side of the other.
            const d1 = cdx * (py - cy) - cdy * (px - cx);
            const d2 = cdx * (qy - cy) - cdy * (qx - cx);
            const d3 = pqx * (cy - py) - pqy * (cx - px);
            const d4 = pqx * (dy - py) - pqy * (dx - px);
            if (d1 * d2 < 0 && d3 * d4 < 0) return true;
            // Else the nearest they come is at an end of one of them.
            const cd2 = cdx * cdx + cdy * cdy;
            let t = cd2 > 0 ? ((px - cx) * cdx + (py - cy) * cdy) / cd2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            let ex = cx + cdx * t - px;
            let ey = cy + cdy * t - py;
            if (ex * ex + ey * ey < r2) return true;
            t = cd2 > 0 ? ((qx - cx) * cdx + (qy - cy) * cdy) / cd2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            ex = cx + cdx * t - qx;
            ey = cy + cdy * t - qy;
            if (ex * ex + ey * ey < r2) return true;
            t = pq2 > 0 ? ((cx - px) * pqx + (cy - py) * pqy) / pq2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            ex = px + pqx * t - cx;
            ey = py + pqy * t - cy;
            if (ex * ex + ey * ey < r2) return true;
            t = pq2 > 0 ? ((dx - px) * pqx + (dy - py) * pqy) / pq2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            ex = px + pqx * t - dx;
            ey = py + pqy * t - dy;
            if (ex * ex + ey * ey < r2) return true;
          }
        }
      }
    }
    return false;
  }

  /** How near the nearest comes to (x, y), metres, looked for as far as `most`: `most` with none nearer. */
  clearance(x: number, y: number, most: number): number {
    const size = this.size;
    const { i0, j0, cols, rows, start, coords } = (this.buckets ??= this.index());
    let best2 = most * most;
    const iLast = Math.min(Math.floor((x + most) / size) - i0, cols - 1);
    const jFirst = Math.max(Math.floor((y - most) / size) - j0, 0);
    const jLast = Math.min(Math.floor((y + most) / size) - j0, rows - 1);
    for (let i = Math.max(Math.floor((x - most) / size) - i0, 0); i <= iLast; i += 1) {
      const colBase = i * rows;
      for (let j = jFirst; j <= jLast; j += 1) {
        const k = colBase + j;
        for (let o = start[k] * 4, end = start[k + 1] * 4; o < end; o += 4) {
          const cx = coords[o];
          const cy = coords[o + 1];
          const cdx = coords[o + 2] - cx;
          const cdy = coords[o + 3] - cy;
          const cd2 = cdx * cdx + cdy * cdy;
          let t = cd2 > 0 ? ((x - cx) * cdx + (y - cy) * cdy) / cd2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = cx + cdx * t - x;
          const ey = cy + cdy * t - y;
          const d2 = ex * ex + ey * ey;
          if (d2 < best2) best2 = d2;
        }
      }
    }
    return Math.sqrt(best2);
  }

  /**
   * Every segment whose box touches the box from (x0, y0) to (x1, y1), each as often as it has
   * buckets there: for whoever marks what lies near them, to whom twice is the same as once.
   */
  each(x0: number, y0: number, x1: number, y1: number, visit: (ax: number, ay: number, bx: number, by: number) => void): void {
    const size = this.size;
    const { i0, j0, cols, rows, start, coords } = (this.buckets ??= this.index());
    const iLast = Math.min(Math.floor(x1 / size) - i0, cols - 1);
    const jFirst = Math.max(Math.floor(y0 / size) - j0, 0);
    const jLast = Math.min(Math.floor(y1 / size) - j0, rows - 1);
    for (let i = Math.max(Math.floor(x0 / size) - i0, 0); i <= iLast; i += 1) {
      for (let j = jFirst; j <= jLast; j += 1) {
        const k = i * rows + j;
        for (let o = start[k] * 4, end = start[k + 1] * 4; o < end; o += 4) {
          const cx = coords[o];
          const cy = coords[o + 1];
          const dx = coords[o + 2];
          const dy = coords[o + 3];
          if ((cx < x0 && dx < x0) || (cx > x1 && dx > x1) || (cy < y0 && dy < y0) || (cy > y1 && dy > y1)) continue;
          visit(cx, cy, dx, dy);
        }
      }
    }
  }
}

/**
 * Solid pieces as the rectangles they are, on one level, to say whether a point is inside one:
 * what `Obstacles`, which holds only their sides, cannot. For where nobody may be put to stand,
 * as the crowd past the end of a line.
 */
export class Solids {
  /** x, y, the unit vector its length runs along, half its length and half its width: six numbers a piece. */
  private readonly rects: number[] = [];
  private readonly cells = new Map<number, number[]>();
  private readonly size: number;

  constructor(size = 4) {
    this.size = size;
  }

  private key(i: number, j: number): number {
    return (i + 32768) * 65536 + (j + 32768);
  }

  add(x: number, y: number, heading: number, length: number, width: number): void {
    const at = this.rects.length;
    this.rects.push(x, y, Math.cos(heading), Math.sin(heading), length / 2, width / 2);
    // Into every bucket its box touches, grown by a bucket's worth of margin either way.
    const reach = Math.hypot(length, width) / 2 + 1;
    const size = this.size;
    for (let i = Math.floor((x - reach) / size); i <= Math.floor((x + reach) / size); i += 1) {
      for (let j = Math.floor((y - reach) / size); j <= Math.floor((y + reach) / size); j += 1) {
        const k = this.key(i, j);
        const list = this.cells.get(k);
        if (list) list.push(at);
        else this.cells.set(k, [at]);
      }
    }
  }

  /** Whether (x, y) is inside a piece, or within `margin` metres of one (up to a metre). */
  holds(x: number, y: number, margin = 0): boolean {
    const list = this.cells.get(this.key(Math.floor(x / this.size), Math.floor(y / this.size)));
    if (!list) return false;
    const r = this.rects;
    for (const at of list) {
      const [dx, dy] = [x - r[at], y - r[at + 1]];
      if (Math.abs(dx * r[at + 2] + dy * r[at + 3]) < r[at + 4] + margin && Math.abs(-dx * r[at + 3] + dy * r[at + 2]) < r[at + 5] + margin) return true;
    }
    return false;
  }
}
