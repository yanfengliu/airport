// A walkable floor as a grid: which cells are inside the outlines of the floor, and for any set of
// goal cells, how far every other cell is from the nearest goal by foot. People walk downhill on
// one of these distance fields (steering.ts), so thousands can share a route without anyone
// searching for it.

/** An outline of floor, as flat x, y pairs, with any holes in it. */
export interface Outline {
  outer: readonly number[];
  holes?: readonly (readonly number[])[];
}

/**
 * What a step costs, in tenths of a cell: to a side neighbour, and to a diagonal one, so that a
 * field measures the octile distance, as near the straight-line one as eight ways allow.
 */
export const STRAIGHT = 10;
export const DIAGONAL = 14;
/** What a field holds for a cell that reaches no goal; no way that costs as much is found. */
export const UNREACHABLE = 65535;

/** How walkers find their way on a grid: what keeps them off the walls, and what spreads a crowd. */
export interface Wayfinding {
  /** What walking in a cell that touches the edge of the floor adds, tenths of a cell, so routes keep to the middle of a hall. */
  readonly edge: number;
  /**
   * Of two next cells within `within` tenths of a cell of each other on the way to a goal, the
   * second is taken by a walker whose own preference is below `share`: a crowd spreads across a
   * hall instead of filing down one line of cells.
   */
  readonly within: number;
  readonly share: number;
}

/** Offsets of the eight neighbours: the four sides first, then the corners. */
const DX = [1, 0, -1, 0, 1, -1, -1, 1];
const DY = [0, 1, 0, -1, 1, 1, -1, -1];

/** Reusable doubly-linked Dial bucket storage for `NavGrid.field` (synchronous, non-reentrant). */
const DIAL_HEAD = new Int32Array(UNREACHABLE).fill(-1);
let dialPrev = new Int32Array(0);
let dialNext = new Int32Array(0);

export class NavGrid {
  readonly cell: number;
  readonly x0: number;
  readonly y0: number;
  readonly cols: number;
  readonly rows: number;
  /** Walkable cell id at each grid position, or -1. */
  readonly index: Int32Array;
  readonly count: number;
  /** Centre of each walkable cell. */
  readonly cx: Float32Array;
  readonly cy: Float32Array;
  /** The eight neighbours of each walkable cell (ids, or -1), in DX/DY order. */
  readonly neighbours: Int32Array;
  /** 1 where a cell touches the edge of the floor. */
  readonly edge: Uint8Array;
  /** How walkers find their way here, as given when the grid was made. */
  readonly way: Wayfinding;
  /** People standing in each cell right now. */
  readonly occupancy: Uint16Array;
  /**
   * Extra cost of stepping into each cell, tenths of a cell, 0 to 255: furniture stands there
   * (seats, counters, shelves), so walkers go round it where they can. It only makes a way dearer.
   */
  readonly extra: Uint8Array;
  /**
   * Extra cost of each step from a cell to each of its neighbours (cell * 8 + k) that crosses a
   * wall, tenths of a cell: walkers go round a mapped wall where there is a way round, and through
   * it only where the map left out its door. It only makes a way dearer, short of UNREACHABLE.
   */
  readonly through: Uint16Array;
  /** Lazily computed connected components and whether each component's diameter is strictly below UNREACHABLE. */
  private reachInfo: { comp: Int32Array; safe: Uint8Array } | null = null;
  /**
   * What `field` counts for each step (cell * 8 + k), the walls included, as `stepCost` and
   * `through` say: worked out when first asked after `addWall`, or after `extra` has changed since,
   * which is written from outside as fittings are put on the floor, so the copy of it they were worked
   * out from is kept to be checked. Adding them up again at every step it looked at was a third of
   * a field's time, and fields were a twentieth of a day of people (9 December).
   */
  /**
   * Compacted outgoing edges for `field`: `adjStart[id]..adjStart[id + 1]` in `adjEdges` as
   * interleaved `(neighbourId, stepCost)` pairs, excluding `-1` neighbours. Packing only live edges
   * into one contiguous buffer halves cache misses inside Dial's inner loop while yielding the exact
   * same distances.
   */
  private adjStart: Int32Array | null = null;
  private adjEdges: Int32Array | null = null;
  private stepsExtra: Uint8Array | null = null;
  private stepsEdge = NaN;

  /**
   * A grid of `cell` metres over the floor of `polygons`, its walkers finding their way by `way`.
   * `keep`, when given, leaves out cells whose centre it rejects, to cut one floor into parts;
   * `leaveOut` leaves out cells by grid position (row * cols + col).
   */
  constructor(polygons: readonly Outline[], cell: number, way: Wayfinding, keep?: (x: number, y: number) => boolean, leaveOut?: ReadonlySet<number>) {
    this.cell = cell;
    this.way = { edge: way.edge, within: way.within, share: way.share };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of polygons) {
      for (let i = 0; i < p.outer.length; i += 2) {
        minX = Math.min(minX, p.outer[i]);
        maxX = Math.max(maxX, p.outer[i]);
        minY = Math.min(minY, p.outer[i + 1]);
        maxY = Math.max(maxY, p.outer[i + 1]);
      }
    }
    this.x0 = Math.floor(minX / cell) * cell - cell;
    this.y0 = Math.floor(minY / cell) * cell - cell;
    this.cols = Math.ceil((maxX - this.x0) / cell) + 2;
    this.rows = Math.ceil((maxY - this.y0) / cell) + 2;
    const inside = new Uint8Array(this.cols * this.rows);

    // Scanline fill of every polygon: a cell is floor when its centre is inside any of them.
    for (const p of polygons) {
      let pMinY = Infinity;
      let pMaxY = -Infinity;
      for (let i = 1; i < p.outer.length; i += 2) {
        const py = p.outer[i];
        if (py < pMinY) pMinY = py;
        if (py > pMaxY) pMaxY = py;
      }
      const r0 = Math.max(0, Math.floor((pMinY - this.y0) / cell) - 1);
      const r1 = Math.min(this.rows - 1, Math.ceil((pMaxY - this.y0) / cell));
      const rings = p.holes?.length ? [p.outer, ...p.holes] : [p.outer];
      const crossings: number[] = [];
      for (let row = r0; row <= r1; row += 1) {
        const y = this.y0 + (row + 0.5) * cell;
        crossings.length = 0;
        for (const ring of rings) {
          for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
            const yi = ring[i + 1];
            const yj = ring[j + 1];
            if (yi > y !== yj > y) crossings.push(ring[i] + ((y - yi) / (yj - yi)) * (ring[j] - ring[i]));
          }
        }
        crossings.sort((a, b) => a - b);
        for (let k = 0; k + 1 < crossings.length; k += 2) {
          const from = Math.max(0, Math.ceil((crossings[k] - this.x0) / cell - 0.5));
          const to = Math.min(this.cols - 1, Math.floor((crossings[k + 1] - this.x0) / cell - 0.5));
          for (let col = from; col <= to; col += 1) {
            if ((keep && !keep(this.x0 + (col + 0.5) * cell, y)) || leaveOut?.has(row * this.cols + col)) continue;
            inside[row * this.cols + col] = 1;
          }
        }
      }
    }

    this.index = new Int32Array(this.cols * this.rows).fill(-1);
    let count = 0;
    for (let i = 0; i < inside.length; i += 1) if (inside[i]) this.index[i] = count++;
    this.count = count;
    this.cx = new Float32Array(count);
    this.cy = new Float32Array(count);
    this.neighbours = new Int32Array(count * 8).fill(-1);
    this.edge = new Uint8Array(count);
    this.occupancy = new Uint16Array(count);
    this.extra = new Uint8Array(count);
    this.through = new Uint16Array(count * 8);
    for (let row = 0; row < this.rows; row += 1) {
      for (let col = 0; col < this.cols; col += 1) {
        const id = this.index[row * this.cols + col];
        if (id < 0) continue;
        this.cx[id] = this.x0 + (col + 0.5) * cell;
        this.cy[id] = this.y0 + (row + 0.5) * cell;
        const at = (dc: number, dr: number): number => {
          const c = col + dc;
          const r = row + dr;
          return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? -1 : this.index[r * this.cols + c];
        };
        for (let k = 0; k < 8; k += 1) {
          let n = at(DX[k], DY[k]);
          // No cutting a corner: a diagonal step needs both cells beside it.
          if (k >= 4 && (at(DX[k], 0) < 0 || at(0, DY[k]) < 0)) n = -1;
          this.neighbours[id * 8 + k] = n;
          if (k < 4 && n < 0) this.edge[id] = 1;
        }
      }
    }
  }

  /**
   * A grid over the same bounds and cell size keeping only the walkable cells of this grid that
   * pass `keep` (tested at the exact 64-bit cell centre, as in the constructor) and are not in
   * `leaveOut`, with fresh `occupancy`, `extra` and `through`.
   */
  subset(keep?: (x: number, y: number) => boolean, leaveOut?: ReadonlySet<number>): NavGrid {
    const out = Object.create(NavGrid.prototype) as {
      cell: number; x0: number; y0: number; cols: number; rows: number;
      index: Int32Array; count: number; cx: Float32Array; cy: Float32Array;
      neighbours: Int32Array; edge: Uint8Array; way: Wayfinding;
      occupancy: Uint16Array; extra: Uint8Array; through: Uint16Array;
    };
    const { cell, x0, y0, cols, rows, index: srcIndex } = this;
    out.cell = cell;
    out.x0 = x0;
    out.y0 = y0;
    out.cols = cols;
    out.rows = rows;
    out.way = { edge: this.way.edge, within: this.way.within, share: this.way.share };
    const idx = new Int32Array(cols * rows).fill(-1);
    let count = 0;
    for (let row = 0; row < rows; row += 1) {
      const y = y0 + (row + 0.5) * cell;
      const base = row * cols;
      for (let col = 0; col < cols; col += 1) {
        const pos = base + col;
        if (srcIndex[pos] < 0) continue;
        if (leaveOut?.has(pos)) continue;
        if (keep && !keep(x0 + (col + 0.5) * cell, y)) continue;
        idx[pos] = count++;
      }
    }
    out.index = idx;
    out.count = count;
    out.cx = new Float32Array(count);
    out.cy = new Float32Array(count);
    out.neighbours = new Int32Array(count * 8).fill(-1);
    out.edge = new Uint8Array(count);
    out.occupancy = new Uint16Array(count);
    out.extra = new Uint8Array(count);
    out.through = new Uint16Array(count * 8);
    for (let row = 0; row < rows; row += 1) {
      const y = y0 + (row + 0.5) * cell;
      const base = row * cols;
      for (let col = 0; col < cols; col += 1) {
        const id = idx[base + col];
        if (id < 0) continue;
        out.cx[id] = x0 + (col + 0.5) * cell;
        out.cy[id] = y;
        for (let k = 0; k < 8; k += 1) {
          const c = col + DX[k];
          const r = row + DY[k];
          let n = c < 0 || r < 0 || c >= cols || r >= rows ? -1 : idx[r * cols + c];
          if (k >= 4 && n >= 0) {
            const c1 = col + DX[k];
            const r1 = row + DY[k];
            if (idx[row * cols + c1] < 0 || idx[r1 * cols + col] < 0) n = -1;
          }
          out.neighbours[id * 8 + k] = n;
          if (k < 4 && n < 0) out.edge[id] = 1;
        }
      }
    }
    return out as unknown as NavGrid;
  }

  /** Make every step between neighbouring cells that crosses the wall from (ax, ay) to (bx, by) cost `cost` more, both ways, up to UNREACHABLE. */
  addWall(ax: number, ay: number, bx: number, by: number, cost: number): void {
    this.reachInfo = null;
    this.adjStart = null;
    this.adjEdges = null;
    const [c0, c1] = [Math.floor((Math.min(ax, bx) - this.x0) / this.cell) - 1, Math.floor((Math.max(ax, bx) - this.x0) / this.cell) + 1];
    const [r0, r1] = [Math.floor((Math.min(ay, by) - this.y0) / this.cell) - 1, Math.floor((Math.max(ay, by) - this.y0) / this.cell) + 1];
    const crosses = (px: number, py: number, qx: number, qy: number): boolean => {
      const d1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      const d2 = (bx - ax) * (qy - ay) - (by - ay) * (qx - ax);
      const d3 = (qx - px) * (ay - py) - (qy - py) * (ax - px);
      const d4 = (qx - px) * (by - py) - (qy - py) * (bx - px);
      // Through the wall's end counts: where two pieces of wall meet at a corner, a step through
      // the corner itself goes through both.
      return d1 * d2 < 0 && d3 * d4 <= 0;
    };
    for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r += 1) {
      for (let c = Math.max(0, c0); c <= Math.min(this.cols - 1, c1); c += 1) {
        const id = this.index[r * this.cols + c];
        if (id < 0) continue;
        for (let k = 0; k < 8; k += 1) {
          const n = this.neighbours[id * 8 + k];
          if (n < 0 || !crosses(this.cx[id], this.cy[id], this.cx[n], this.cy[n])) continue;
          this.through[id * 8 + k] = Math.min(UNREACHABLE, Math.max(this.through[id * 8 + k], cost));
        }
      }
    }
  }

  /**
   * Whether `fromCell` can reach `toCell` with finite field cost (< UNREACHABLE), or `null` when
   * both lie in a component whose triangle-inequality diameter bound is not strictly below
   * UNREACHABLE (caller should then compute `field([toCell])[fromCell] !== UNREACHABLE`).
   */
  canReach(fromCell: number, toCell: number): boolean | null {
    if (fromCell < 0 || toCell < 0 || fromCell >= this.count || toCell >= this.count) return false;
    if (fromCell === toCell) return true;
    let info = this.reachInfo;
    if (!info) {
      const comp = new Int32Array(this.count).fill(-1);
      const roots: number[] = [];
      const stack: number[] = [];
      for (let c = 0; c < this.count; c += 1) {
        if (comp[c] >= 0) continue;
        const id = roots.length;
        roots.push(c);
        comp[c] = id;
        stack.push(c);
        while (stack.length) {
          const at = stack.pop()!;
          const base = at * 8;
          for (let k = 0; k < 8; k += 1) {
            const n = this.neighbours[base + k];
            if (n >= 0 && comp[n] < 0) {
              comp[n] = id;
              stack.push(n);
            }
          }
        }
      }
      // Run one multi-source field from all component roots: each cell's distance is strictly to
      // its own component's root. By symmetry (|d(u,v)-d(v,u)| <= edge+255) and triangle inequality,
      // every pair in a component with 2 * maxDist + edge + 255 < UNREACHABLE is mutually reachable.
      const dist = this.field(roots);
      const maxD = new Int32Array(roots.length);
      for (let c = 0; c < this.count; c += 1) {
        const d = dist[c];
        const cid = comp[c];
        if (d > maxD[cid]) maxD[cid] = d;
      }
      const safe = new Uint8Array(roots.length);
      const slack = this.way.edge + 255;
      for (let id = 0; id < roots.length; id += 1) {
        if (maxD[id] < UNREACHABLE && 2 * maxD[id] + slack < UNREACHABLE) safe[id] = 1;
      }
      info = { comp, safe };
      this.reachInfo = info;
    }
    const c0 = info.comp[fromCell];
    if (c0 !== info.comp[toCell]) return false;
    return info.safe[c0] ? true : null;
  }

  /** The cells reachable from `start` by walking, as a mask. */
  reachable(start: number): Uint8Array {
    const seen = new Uint8Array(this.count);
    if (start < 0) return seen;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const id = stack.pop()!;
      for (let k = 0; k < 8; k += 1) {
        const n = this.neighbours[id * 8 + k];
        if (n >= 0 && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    return seen;
  }

  /** Walkable cell containing a point, or -1. */
  cellAt(x: number, y: number): number {
    const col = Math.floor((x - this.x0) / this.cell);
    const row = Math.floor((y - this.y0) / this.cell);
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return -1;
    return this.index[row * this.cols + col];
  }

  /**
   * Whether the stretch from (ax, ay) to (bx, by) lies on walkable cells all along: every square of
   * the grid it passes through, going from square to square by the edges it crosses (Amanatides and
   * Woo), and through a corner the two squares beside it too. Asked at points along it instead, a
   * stretch past the corner of a square with no floor can cut across it between them, as a way about
   * customs' secondary room at A did on 4 December.
   */
  alongFloor(ax: number, ay: number, bx: number, by: number, walkable?: (col: number, row: number) => boolean): boolean {
    const g = this.cell;
    const x0 = this.x0;
    const y0 = this.y0;
    let col = Math.floor((ax - x0) / g);
    let row = Math.floor((ay - y0) / g);
    const lastCol = Math.floor((bx - x0) / g);
    const lastRow = Math.floor((by - y0) / g);
    if (walkable === undefined) {
      const cols = this.cols;
      const rows = this.rows;
      const index = this.index;
      if (col < 0 || row < 0 || col >= cols || row >= rows || index[row * cols + col] < 0) return false;
      if (lastCol < 0 || lastRow < 0 || lastCol >= cols || lastRow >= rows || index[lastRow * cols + lastCol] < 0) return false;
      if (col === lastCol && row === lastRow) return true;
      const dx = bx - ax;
      const dy = by - ay;
      const stepC = dx > 0 ? 1 : dx < 0 ? -1 : 0;
      const stepR = dy > 0 ? 1 : dy < 0 ? -1 : 0;
      const adx = dx < 0 ? -dx : dx;
      const ady = dy < 0 ? -dy : dy;
      const eachC = stepC ? g / adx : Infinity;
      const eachR = stepR ? g / ady : Infinity;
      let nextC = stepC ? (stepC > 0 ? x0 + (col + 1) * g - ax : ax - (x0 + col * g)) / adx : Infinity;
      let nextR = stepR ? (stepR > 0 ? y0 + (row + 1) * g - ay : ay - (y0 + row * g)) / ady : Infinity;
      while ((col !== lastCol || row !== lastRow) && (nextC < nextR ? nextC : nextR) <= 1) {
        const diff = nextC - nextR;
        if (diff > -1e-12 && diff < 1e-12) {
          const c1 = col + stepC;
          const r1 = row + stepR;
          if (c1 < 0 || c1 >= cols || index[row * cols + c1] < 0) return false;
          if (r1 < 0 || r1 >= rows || index[r1 * cols + col] < 0) return false;
          col = c1;
          row = r1;
          nextC += eachC;
          nextR += eachR;
        } else if (nextC < nextR) {
          col += stepC;
          nextC += eachC;
        } else {
          row += stepR;
          nextR += eachR;
        }
        if (col < 0 || row < 0 || col >= cols || row >= rows || index[row * cols + col] < 0) return false;
      }
      return true;
    }
    // Or on whatever floor `walkable` says is there, by this grid's columns and rows.
    if (!walkable(col, row) || !walkable(lastCol, lastRow)) return false;
    if (col === lastCol && row === lastRow) return true;
    const dx = bx - ax;
    const dy = by - ay;
    const stepC = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepR = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const adx = dx < 0 ? -dx : dx;
    const ady = dy < 0 ? -dy : dy;
    const eachC = stepC ? g / adx : Infinity;
    const eachR = stepR ? g / ady : Infinity;
    let nextC = stepC ? (stepC > 0 ? x0 + (col + 1) * g - ax : ax - (x0 + col * g)) / adx : Infinity;
    let nextR = stepR ? (stepR > 0 ? y0 + (row + 1) * g - ay : ay - (y0 + row * g)) / ady : Infinity;
    while ((col !== lastCol || row !== lastRow) && (nextC < nextR ? nextC : nextR) <= 1) {
      const diff = nextC - nextR;
      if (diff > -1e-12 && diff < 1e-12) {
        if (!walkable(col + stepC, row) || !walkable(col, row + stepR)) return false;
        col += stepC;
        row += stepR;
        nextC += eachC;
        nextR += eachR;
      } else if (nextC < nextR) {
        col += stepC;
        nextC += eachC;
      } else {
        row += stepR;
        nextR += eachR;
      }
      if (!walkable(col, row)) return false;
    }
    return true;
  }

  /** The walkable cell nearest a point, searching outwards up to `reach` metres, or -1; only of the cells `keep` takes, where it is given. */
  nearestCell(x: number, y: number, reach: number, keep?: (cell: number) => boolean): number {
    const direct = this.cellAt(x, y);
    if (direct >= 0 && (!keep || keep(direct))) return direct;
    const col = Math.floor((x - this.x0) / this.cell);
    const row = Math.floor((y - this.y0) / this.cell);
    const rings = Math.ceil(reach / this.cell);
    let best = -1;
    let bestD = Infinity;
    for (let ring = 1; ring <= rings && best < 0; ring += 1) {
      for (let dr = -ring; dr <= ring; dr += 1) {
        for (let dc = -ring; dc <= ring; dc += 1) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
          const c = col + dc;
          const r = row + dr;
          if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
          const id = this.index[r * this.cols + c];
          if (id < 0 || (keep && !keep(id))) continue;
          const d = Math.hypot(this.cx[id] - x, this.cy[id] - y);
          if (d < bestD) {
            bestD = d;
            best = id;
          }
        }
      }
    }
    return best;
  }

  /**
   * What a field counts for the step from `cell` to its neighbour `k` (in DX/DY order), the walls
   * between them aside, tenths of a cell: the step, the edge and the furniture of the cell stepped into.
   */
  stepCost(cell: number, k: number): number {
    const n = this.neighbours[cell * 8 + k];
    return (k < 4 ? STRAIGHT : DIAGONAL) + (this.edge[n] ? this.way.edge : 0) + this.extra[n];
  }

  /**
   * Walking distance from every cell to the nearest of `goals`, in tenths of a cell: each step as
   * `stepCost` counts it, and the walls it crosses. Cells that cannot reach any goal hold UNREACHABLE.
   */
  field(goals: readonly number[]): Uint16Array {
    const count = this.count;
    const distance = new Uint16Array(count).fill(UNREACHABLE);
    if (dialPrev.length < count) {
      dialPrev = new Int32Array(count);
      dialNext = new Int32Array(count);
    }
    const head = DIAL_HEAD;
    const prev = dialPrev;
    const next = dialNext;
    this.ensureAdjacency();
    const adjStart = this.adjStart!;
    const adjEdges = this.adjEdges!;
    let remaining = 0;
    let maxCost = 0;
    // Dial's algorithm with doubly-linked buckets: improving a cell unlinks it from its old bucket
    // in O(1), so each cell sits in at most one bucket and nothing is allocated per call.
    for (let i = 0; i < goals.length; i += 1) {
      const g = goals[i];
      if (g < 0 || g >= count || distance[g] === 0) continue;
      distance[g] = 0;
      const h = head[0];
      prev[g] = -1;
      next[g] = h;
      if (h >= 0) prev[h] = g;
      head[0] = g;
      remaining += 1;
    }
    for (let cost = 0; cost <= maxCost && remaining > 0; cost += 1) {
      let id = head[cost];
      if (id < 0) continue;
      head[cost] = -1;
      const minNext = cost + STRAIGHT;
      while (id >= 0) {
        const nextId = next[id];
        remaining -= 1;
        const end = adjStart[id + 1];
        for (let p = adjStart[id]; p < end; p += 2) {
          const n = adjEdges[p];
          const old = distance[n];
          if (old <= minNext) continue;
          const step = cost + adjEdges[p + 1];
          if (step < old && step < UNREACHABLE) {
            if (old < UNREACHABLE) {
              const pr = prev[n];
              const q = next[n];
              if (pr >= 0) next[pr] = q;
              else head[old] = q;
              if (q >= 0) prev[q] = pr;
            } else {
              remaining += 1;
            }
            distance[n] = step;
            const h = head[step];
            prev[n] = -1;
            next[n] = h;
            if (h >= 0) prev[h] = n;
            head[step] = n;
            if (step > maxCost) maxCost = step;
          }
        }
        id = nextId;
      }
    }
    return distance;
  }

  /**
   * Build or validate the compact `(neighbour, stepCost)` adjacency list for `field`, refreshed
   * whenever `addWall`, `extra`, or `way.edge` has changed since the last call.
   */
  private ensureAdjacency(): void {
    const { extra, edge, through, neighbours, count } = this;
    const edgeCost = this.way.edge;
    if (!Number.isInteger(edgeCost)) throw new Error(`way.edge is ${edgeCost}: a walking field counts whole tenths of a cell`);
    const was = this.stepsExtra;
    if (this.adjStart && this.adjEdges && was && this.stepsEdge === edgeCost) {
      // Compare 4 bytes per iteration via Uint32Array views when aligned, plus tail bytes.
      const n4 = count >> 2;
      const a32 = new Uint32Array(extra.buffer, extra.byteOffset, n4);
      const b32 = new Uint32Array(was.buffer, was.byteOffset, n4);
      let same = true;
      for (let i = 0; i < n4; i += 1) {
        if (a32[i] !== b32[i]) { same = false; break; }
      }
      if (same) {
        for (let i = n4 << 2; i < count; i += 1) {
          if (extra[i] !== was[i]) { same = false; break; }
        }
        if (same) return;
      }
    }
    let liveEdges = 0;
    const totalSlots = count * 8;
    for (let i = 0; i < totalSlots; i += 1) if (neighbours[i] >= 0) liveEdges += 1;
    const adjStart = new Int32Array(count + 1);
    const adjEdges = new Int32Array(liveEdges * 2);
    let write = 0;
    for (let id = 0; id < count; id += 1) {
      adjStart[id] = write;
      const base = id * 8;
      for (let k = 0; k < 8; k += 1) {
        const n = neighbours[base + k];
        if (n < 0) continue;
        adjEdges[write] = n;
        adjEdges[write + 1] = (k < 4 ? STRAIGHT : DIAGONAL) + (edge[n] ? edgeCost : 0) + extra[n] + through[base + k];
        write += 2;
      }
    }
    adjStart[count] = write;
    this.adjStart = adjStart;
    this.adjEdges = adjEdges;
    this.stepsExtra = extra.slice();
    this.stepsEdge = edgeCost;
  }

  /** What the walls add to the step from cell `a` to cell `b`: 0 for the same cell, UNREACHABLE when they are not neighbours. */
  wallBetween(a: number, b: number): number {
    if (a === b) return 0;
    for (let k = 0; k < 8; k += 1) if (this.neighbours[a * 8 + k] === b) return this.through[a * 8 + k];
    return UNREACHABLE;
  }

  /**
   * The neighbour to step to from `cell` to get nearer the goal of `field`. `choice` in [0, 1)
   * picks among neighbours that are nearly as good (`way`), so a crowd spreads across a hall. A step
   * through a wall counts what the wall adds to it: the far side is nearer the goal than the
   * near, but the way there is round the wall unless the field went through it.
   */
  downhill(field: Uint16Array, cell: number, choice: number): number {
    const here = field[cell];
    if (here === 0 || here === UNREACHABLE) return cell;
    let best = cell;
    let bestCost = here;
    let second = -1;
    let secondCost = UNREACHABLE;
    for (let k = 0; k < 8; k += 1) {
      const n = this.neighbours[cell * 8 + k];
      if (n < 0) continue;
      const cost = field[n] + this.through[cell * 8 + k];
      if (cost < bestCost) {
        second = best === cell ? -1 : best;
        secondCost = bestCost;
        best = n;
        bestCost = cost;
      } else if (cost < secondCost && cost < here) {
        second = n;
        secondCost = cost;
      }
    }
    if (second >= 0 && secondCost - bestCost <= this.way.within && choice < this.way.share) return second;
    return best;
  }
}
