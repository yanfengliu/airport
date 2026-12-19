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
    const adx = bx > ax ? bx - ax : ax - bx;
    const ady = by > ay ? by - ay : ay - by;
    const span = adx > ady ? adx : ady;
    const pieces = span > size ? Math.ceil(span / size) : 1;
    const r2 = r * r;
    const invSize = 1 / size;
    const totalDx = bx - ax;
    const totalDy = by - ay;
    for (let piece = 0; piece < pieces; piece += 1) {
      const px = pieces === 1 ? ax : ax + (totalDx * piece) / pieces;
      const py = pieces === 1 ? ay : ay + (totalDy * piece) / pieces;
      const qx = piece + 1 === pieces ? bx : ax + (totalDx * (piece + 1)) / pieces;
      const qy = piece + 1 === pieces ? by : ay + (totalDy * (piece + 1)) / pieces;
      const xLo = (px < qx ? px : qx) - r;
      const xHi = (px < qx ? qx : px) + r;
      const yLo = (py < qy ? py : qy) - r;
      const yHi = (py < qy ? qy : py) + r;
      let iFirst = Math.floor(xLo * invSize) - i0;
      if (iFirst < 0) iFirst = 0;
      let iLast = Math.floor(xHi * invSize) - i0;
      if (iLast >= cols) iLast = cols - 1;
      let jFirst = Math.floor(yLo * invSize) - j0;
      if (jFirst < 0) jFirst = 0;
      let jLast = Math.floor(yHi * invSize) - j0;
      if (jLast >= rows) jLast = rows - 1;
      const pqx = qx - px;
      const pqy = qy - py;
      const pq2 = pqx * pqx + pqy * pqy;
      for (let i = iFirst; i <= iLast; i += 1) {
        const colBase = i * rows;
        for (let j = jFirst; j <= jLast; j += 1) {
          const k = colBase + j;
          for (let o = start[k] * 4, end = start[k + 1] * 4; o < end; o += 4) {
            const cx = coords[o];
            const dx = coords[o + 2];
            if ((cx < xLo && dx < xLo) || (cx > xHi && dx > xHi)) continue;
            const cy = coords[o + 1];
            const dy = coords[o + 3];
            if ((cy < yLo && dy < yLo) || (cy > yHi && dy > yHi)) continue;
            const cdx = dx - cx;
            const cdy = dy - cy;
            // Crossing it: each end of either on a different side of the other.
            const d1 = cdx * (py - cy) - cdy * (px - cx);
            const d2 = cdx * (qy - cy) - cdy * (qx - cx);
            if (d1 * d2 < 0) {
              const d3 = pqx * (cy - py) - pqy * (cx - px);
              const d4 = pqx * (dy - py) - pqy * (dx - px);
              if (d3 * d4 < 0) return true;
            }
            // Else the nearest they come is at an end of one of them (branch on endpoint clamp to skip divisions).
            const cd2 = cdx * cdx + cdy * cdy;
            let ex: number;
            let ey: number;
            if (cd2 > 0) {
              const dot1 = (px - cx) * cdx + (py - cy) * cdy;
              if (dot1 <= 0) {
                ex = cx - px;
                ey = cy - py;
              } else if (dot1 >= cd2) {
                ex = cx + cdx - px;
                ey = cy + cdy - py;
              } else {
                const t = dot1 / cd2;
                ex = cx + cdx * t - px;
                ey = cy + cdy * t - py;
              }
              if (ex * ex + ey * ey < r2) return true;
              const dot2 = (qx - cx) * cdx + (qy - cy) * cdy;
              if (dot2 <= 0) {
                ex = cx - qx;
                ey = cy - qy;
              } else if (dot2 >= cd2) {
                ex = cx + cdx - qx;
                ey = cy + cdy - qy;
              } else {
                const t = dot2 / cd2;
                ex = cx + cdx * t - qx;
                ey = cy + cdy * t - qy;
              }
              if (ex * ex + ey * ey < r2) return true;
            } else {
              ex = cx - px;
              ey = cy - py;
              if (ex * ex + ey * ey < r2) return true;
              ex = cx - qx;
              ey = cy - qy;
              if (ex * ex + ey * ey < r2) return true;
            }
            if (pq2 > 0) {
              const dot3 = (cx - px) * pqx + (cy - py) * pqy;
              if (dot3 <= 0) {
                ex = px - cx;
                ey = py - cy;
              } else if (dot3 >= pq2) {
                ex = px + pqx - cx;
                ey = py + pqy - cy;
              } else {
                const t = dot3 / pq2;
                ex = px + pqx * t - cx;
                ey = py + pqy * t - cy;
              }
              if (ex * ex + ey * ey < r2) return true;
              const dot4 = (dx - px) * pqx + (dy - py) * pqy;
              if (dot4 <= 0) {
                ex = px - dx;
                ey = py - dy;
              } else if (dot4 >= pq2) {
                ex = px + pqx - dx;
                ey = py + pqy - dy;
              } else {
                const t = dot4 / pq2;
                ex = px + pqx * t - dx;
                ey = py + pqy * t - dy;
              }
              if (ex * ex + ey * ey < r2) return true;
            } else {
              ex = px - cx;
              ey = py - cy;
              if (ex * ex + ey * ey < r2) return true;
              ex = px - dx;
              ey = py - dy;
              if (ex * ex + ey * ey < r2) return true;
            }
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
    let xLo = x - most;
    let xHi = x + most;
    let yLo = y - most;
    let yHi = y + most;
    const invSize = 1 / size;
    let iFirst = Math.floor(xLo * invSize) - i0;
    if (iFirst < 0) iFirst = 0;
    let iLast = Math.floor(xHi * invSize) - i0;
    if (iLast >= cols) iLast = cols - 1;
    let jFirst = Math.floor(yLo * invSize) - j0;
    if (jFirst < 0) jFirst = 0;
    let jLast = Math.floor(yHi * invSize) - j0;
    if (jLast >= rows) jLast = rows - 1;
    for (let i = iFirst; i <= iLast; i += 1) {
      const colBase = i * rows;
      for (let j = jFirst; j <= jLast; j += 1) {
        const k = colBase + j;
        for (let o = start[k] * 4, end = start[k + 1] * 4; o < end; o += 4) {
          const cx = coords[o];
          const dx = coords[o + 2];
          if ((cx < xLo && dx < xLo) || (cx > xHi && dx > xHi)) continue;
          const cy = coords[o + 1];
          const dy = coords[o + 3];
          if ((cy < yLo && dy < yLo) || (cy > yHi && dy > yHi)) continue;
          const cdx = dx - cx;
          const cdy = dy - cy;
          const cd2 = cdx * cdx + cdy * cdy;
          let ex: number;
          let ey: number;
          if (cd2 > 0) {
            const dot = (x - cx) * cdx + (y - cy) * cdy;
            if (dot <= 0) {
              ex = cx - x;
              ey = cy - y;
            } else if (dot >= cd2) {
              ex = cx + cdx - x;
              ey = cy + cdy - y;
            } else {
              const t = dot / cd2;
              ex = cx + cdx * t - x;
              ey = cy + cdy * t - y;
            }
          } else {
            ex = cx - x;
            ey = cy - y;
          }
          const d2 = ex * ex + ey * ey;
          if (d2 < best2) {
            best2 = d2;
            const b = Math.sqrt(best2);
            xLo = x - b;
            xHi = x + b;
            yLo = y - b;
            yHi = y + b;
          }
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
