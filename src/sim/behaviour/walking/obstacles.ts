// What a walker does not walk through on the way from one cell of a walking grid (grid.ts) to the
// next, as segments: walls, the walls and glass of rooms but for their doors, the sides of
// furniture, the ropes of a line. The grid makes stepping across one costly; this lets a walker
// keep its line between cells clear of them too.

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

  add(x1: number, y1: number, x2: number, y2: number): void {
    this.segs.push(x1, y1, x2, y2);
    this.buckets = null;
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
}
