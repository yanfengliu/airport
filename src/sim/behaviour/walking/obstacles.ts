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
  items: Int32Array;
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
    const items = new Int32Array(start[start.length - 1]);
    const next = start.slice(0, -1);
    for (let s = 0; s < segs.length; s += 4) {
      const [a, b, c, d] = span(s);
      for (let i = a; i <= b; i += 1) for (let j = c; j <= d; j += 1) items[next[(i - i0) * rows + (j - j0)]++] = s;
    }
    return { i0, j0, cols, rows, start, items };
  }

  /**
   * Whether the way straight from a to b crosses one. Ending on one, or starting from it, is not
   * crossing it; going through one's end is, as where two meet at a corner the way goes through both.
   */
  crosses(ax: number, ay: number, bx: number, by: number): boolean {
    // Asked for every step of every walker: nothing is made here, not a list nor a function.
    const { segs, size } = this;
    const { i0, j0, cols, rows, start, items } = (this.buckets ??= this.index());
    const iLast = Math.min(Math.floor(Math.max(ax, bx) / size) - i0, cols - 1);
    const jFirst = Math.max(Math.floor(Math.min(ay, by) / size) - j0, 0);
    const jLast = Math.min(Math.floor(Math.max(ay, by) / size) - j0, rows - 1);
    for (let i = Math.max(Math.floor(Math.min(ax, bx) / size) - i0, 0); i <= iLast; i += 1) {
      for (let j = jFirst; j <= jLast; j += 1) {
        const k = i * rows + j;
        for (let n = start[k]; n < start[k + 1]; n += 1) {
          const s = items[n];
          const cx = segs[s];
          const cy = segs[s + 1];
          const dx = segs[s + 2];
          const dy = segs[s + 3];
          // Which side of the segment each end of the way is on, and which side of the way each end of the segment.
          const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
          const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
          const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
          const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
          if (((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && !((d3 > 1e-9 && d4 > 1e-9) || (d3 < -1e-9 && d4 < -1e-9))) return true;
        }
      }
    }
    return false;
  }
}
