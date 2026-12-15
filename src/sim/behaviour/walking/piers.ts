// Walkers go round the columns of the viaducts (src/shared/piers.ts) that stand in their way. The
// curbs under the departures roads and the AirTrain, and the garages' decks, are walked by ways of
// waypoints, straight from one to the next (curb-walk.ts, garage-walk.ts, `People.followCurb`);
// until 10 December those ways went through any column between two of their points, and people
// waiting for a car stood in them. This moves a point out of a column and bends a leg round the
// columns across it, by the way round them that is shortest, kept off the roads and out of the
// walls where there is such a way. The airport's numbers come in as parameters (`PierSpec`).

/** A column to go round: its middle, the heading of its length, half its length and half its width, metres, and the height of its top. */
export interface Column {
  x: number;
  y: number;
  heading: number;
  halfAlong: number;
  halfAcross: number;
  top: number;
}

/**
 * How ways go round columns (the airport's in `CONFIG.walking.piers`): `clear` metres between a
 * walker's middle and a column's face; their turns `turnOut` metres further out than that, so
 * that their legs pass clear of a column and not along its edge; and a turn off the walk, or a leg
 * across a wall, costing `offTheWalk` metres more, so that it is taken only where no other way
 * round is clear. In a tight turn the paving margin may fall to half of `walkMargin`.
 */
export interface PierSpec {
  clear: number;
  turnOut: number;
  offTheWalk: number;
  walkMargin: number;
}

/** A point of a way, at a height. */
export interface WayPoint {
  x: number;
  y: number;
  height: number;
}

/** What a way round may not do: stand off the walk at a point (on a road's paving), or cross a wall from one point to another. */
export interface Walk {
  clear?: (x: number, y: number, h: number, margin?: number) => boolean;
  blocked?: (ax: number, ay: number, bx: number, by: number) => boolean;
}

/** A column grown by the clearance, in its own frame: `u` along its length, `v` across. */
interface Grown {
  column: Column;
  ux: number;
  uy: number;
  a: number;
  b: number;
}

/** The columns walkers go round, kept in buckets `bucket` metres square, and the ways round them (`round`). */
export class PierClearance {
  private readonly spec: PierSpec;
  private readonly bucket: number;
  private readonly grown: Grown[];
  private readonly buckets = new Map<number, number[]>();

  constructor(columns: readonly Column[], spec: PierSpec, bucket = 8) {
    this.spec = spec;
    this.bucket = bucket;
    this.grown = columns.map((column) => ({ column, ux: Math.cos(column.heading), uy: Math.sin(column.heading), a: column.halfAlong + spec.clear, b: column.halfAcross + spec.clear }));
    this.grown.forEach((g, k) => {
      const reach = Math.hypot(g.a, g.b) + spec.turnOut;
      for (let i = Math.floor((g.column.x - reach) / bucket); i <= Math.floor((g.column.x + reach) / bucket); i += 1) {
        for (let j = Math.floor((g.column.y - reach) / bucket); j <= Math.floor((g.column.y + reach) / bucket); j += 1) {
          const key = bucketKey(i, j);
          const list = this.buckets.get(key);
          if (list) list.push(k);
          else this.buckets.set(key, [k]);
        }
      }
    });
  }

  /** The columns whose grown boxes may touch the box round two points. */
  private near(ax: number, ay: number, bx: number, by: number): Grown[] {
    const found = new Set<number>();
    for (let i = Math.floor(Math.min(ax, bx) / this.bucket); i <= Math.floor(Math.max(ax, bx) / this.bucket); i += 1) {
      for (let j = Math.floor(Math.min(ay, by) / this.bucket); j <= Math.floor(Math.max(ay, by) / this.bucket); j += 1) {
        for (const k of this.buckets.get(bucketKey(i, j)) ?? []) found.add(k);
      }
    }
    return [...found].sort((p, q) => p - q).map((k) => this.grown[k]);
  }

  /**
   * `points` with every point a walker would stand in a column at moved out of it, to the nearest
   * side of it that is clear, and every leg that would cross one bent round it: what each point
   * carries is kept, and the turns added carry nothing. The same points when no column is near.
   */
  round<T extends WayPoint>(points: readonly T[], walk: Walk = {}): T[] {
    if (!points.length) return [...points];
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of points) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x), Math.max(y1, p.y)];
    if (!this.near(x0, y0, x1, y1).length) return [...points];
    const moved = points.map((p) => this.outOf(p, walk));
    const out: T[] = [moved[0]];
    for (let i = 1; i < moved.length; i += 1) {
      const [a, b] = [moved[i - 1], moved[i]];
      for (const turn of this.wayRound(a, b, walk)) out.push({ x: turn.x, y: turn.y, height: turn.height } as T);
      out.push(b);
    }
    return out;
  }

  /** A point moved out of the column it is in, to the nearest side of it clear of other columns and, where one is, on the walk. */
  private outOf<T extends WayPoint>(p: T, walk: Walk): T {
    const g = this.grownHolding(p.x, p.y, p.height);
    if (!g) return p;
    const [du, dv] = local(g, p.x, p.y);
    const [a, b] = [g.a + this.spec.turnOut, g.b + this.spec.turnOut];
    const sides: [number, number][] = [[a, dv], [-a, dv], [du, b], [du, -b]];
    const candidates = sides
      .map(([u, v]) => world(g, u, v))
      .sort((m, n) => Math.hypot(m[0] - p.x, m[1] - p.y) - Math.hypot(n[0] - p.x, n[1] - p.y))
      .filter(([x, y]) => !this.grownHolding(x, y, p.height));
    const onWalk = candidates.find(([x, y]) => (walk.clear?.(x, y, p.height) ?? true) && !walk.blocked?.(p.x, p.y, x, y));
    const [x, y] = onWalk ?? candidates[0] ?? [p.x, p.y];
    return { ...p, x, y };
  }

  private grownHolding(x: number, y: number, h: number): Grown | null {
    for (const g of this.near(x, y, x, y)) {
      if (h >= g.column.top) continue;
      const [du, dv] = local(g, x, y);
      if (Math.abs(du) < g.a && Math.abs(dv) < g.b) return g;
    }
    return null;
  }

  /**
   * The turns of the shortest way from `a` to `b` round the columns across the straight way between
   * them, among their corners grown by the clearance: none when nothing is across it. A turn off the
   * walk costs `offTheWalk` more, so that it is taken only where there is no other way round.
   */
  private wayRound(a: WayPoint, b: WayPoint, walk: Walk): WayPoint[] {
    const low = Math.min(a.height, b.height);
    const across = (g: Grown): boolean => low < g.column.top && crosses(g, a.x, a.y, b.x, b.y);
    const nearby = this.near(a.x, a.y, b.x, b.y);
    if (!nearby.some(across)) return [];
    // The columns within a few metres of the way, whose corners it may turn at, and which its legs go round.
    const reach = 6;
    const around = this.near(Math.min(a.x, b.x) - reach, Math.min(a.y, b.y) - reach, Math.max(a.x, b.x) + reach, Math.max(a.y, b.y) + reach).filter((g) => low < g.column.top);
    const along = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const heightAt = (x: number, y: number): number => {
      const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / (along * along)));
      return a.height + (b.height - a.height) * t;
    };
    const nodes: { x: number; y: number; cost: number; pier?: Grown }[] = [{ x: a.x, y: a.y, cost: 0 }, { x: b.x, y: b.y, cost: 0 }];
    for (const g of around) {
      for (const [su, sv] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
        const [x, y] = world(g, su * (g.a + this.spec.turnOut), sv * (g.b + this.spec.turnOut));
        if (around.some((o) => o !== g && insideGrown(o, x, y))) continue;
        nodes.push({ x, y, pier: g, cost: walk.clear && !walk.clear(x, y, heightAt(x, y)) ? this.spec.offTheWalk : 0 });
      }
    }
    const open = (i: number, j: number): boolean => !around.some((g) => crosses(g, nodes[i].x, nodes[i].y, nodes[j].x, nodes[j].y));
    // Shortest way from node 0 to node 1, by Dijkstra over the few nodes there are.
    const dist = nodes.map(() => Infinity);
    const prev = nodes.map(() => -1);
    const done = nodes.map(() => false);
    dist[0] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < nodes.length; i += 1) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0 || u === 1) break;
      done[u] = true;
      for (let v = 1; v < nodes.length; v += 1) {
        if (done[v] || !open(u, v)) continue;
        const wall = walk.blocked?.(nodes[u].x, nodes[u].y, nodes[v].x, nodes[v].y) ? this.spec.offTheWalk : 0;
        const d = dist[u] + Math.hypot(nodes[v].x - nodes[u].x, nodes[v].y - nodes[u].y) + nodes[v].cost + wall;
        if (d < dist[v]) [dist[v], prev[v]] = [d, u];
      }
    }
    if (prev[1] < 0) return [];
    const turns: WayPoint[] = [];
    for (let v = prev[1]; v > 0; v = prev[v]) {
      const { x, y, cost, pier } = nodes[v];
      const turn = { x, y, height: heightAt(x, y) };
      // Keep ordinary turns unchanged. A narrow gap can admit a walker but not the square
      // corner of their clearance box. Try a tangent path before going off the sidewalk.
      if (cost && pier && walk.clear) {
        const before = nodes[prev[v]];
        const arc = this.tightTurn(pier, turn, { ...before, height: heightAt(before.x, before.y) },
          turns[0] ?? b, around, walk, heightAt);
        if (arc) {
          turns.unshift(...arc);
          continue;
        }
      }
      turns.unshift(turn);
    }
    return turns;
  }

  private tightTurn(
    pier: Grown, turn: WayPoint, before: WayPoint, after: WayPoint, around: Grown[],
    walk: Walk, heightAt: (x: number, y: number) => number,
  ): WayPoint[] | null {
    const { clear, walkMargin } = this.spec;
    if (!walk.clear || walkMargin <= 0) return null;
    const [u, v] = local(pier, turn.x, turn.y).map(Math.sign);
    const [ua, va] = local(pier, before.x, before.y);
    const [ub, vb] = local(pier, after.x, after.y);
    // Enter and leave along opposite tangents of this quarter turn. This keeps both
    // adjoining legs entirely outside their respective column faces plus clearance.
    const fromU = u * ua >= pier.a && v * vb >= pier.b;
    if (!fromU && !(v * va >= pier.b && u * ub >= pier.a)) return null;
    // The vertices halfway between successive 30° tangents lie slightly farther out.
    // Even at the middle of every chord the full body clearance is preserved.
    const arc: WayPoint[] = [];
    const radius = clear / Math.cos(Math.PI / 12);
    for (let i = 0; i < 3; i++) {
      const angle = (0.5 + i) * Math.PI / 6;
      const [x, y] = world(pier, u * (pier.column.halfAlong + radius * Math.cos(angle)),
        v * (pier.column.halfAcross + radius * Math.sin(angle)));
      arc.push({ x, y, height: heightAt(x, y) });
    }
    if (!fromU) arc.reverse();
    // Validate the whole approach and exit, including the last leg to a vehicle door.
    // Keep half the usual paving margin even halfway between successive samples.
    const step = walkMargin / 4;
    let start = before;
    for (const end of [...arc, after]) {
      if (walk.blocked?.(start.x, start.y, end.x, end.y) ||
          around.some(g => g !== pier && crosses(g, start.x, start.y, end.x, end.y))) return null;
      const n = Math.max(1, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / step));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        if (!walk.clear(start.x + t * (end.x - start.x), start.y + t * (end.y - start.y),
          start.height + t * (end.height - start.height), (walkMargin + step) / 2)) return null;
      }
      start = end;
    }
    return arc;
  }
}

function bucketKey(i: number, j: number): number {
  return (i + 32768) * 65536 + (j + 32768);
}

/** A point in a column's own frame: along its deck, and across. */
function local(g: Grown, x: number, y: number): [number, number] {
  const [dx, dy] = [x - g.column.x, y - g.column.y];
  return [dx * g.ux + dy * g.uy, -dx * g.uy + dy * g.ux];
}

/** A point in a column's own frame, back in the world's. */
function world(g: Grown, u: number, v: number): [number, number] {
  return [g.column.x + g.ux * u - g.uy * v, g.column.y + g.uy * u + g.ux * v];
}

function insideGrown(g: Grown, x: number, y: number): boolean {
  const [du, dv] = local(g, x, y);
  return Math.abs(du) < g.a && Math.abs(dv) < g.b;
}

/** Whether the straight way from one point to another passes through a grown column, not only along its edge (Liang and Barsky's clipping). */
function crosses(g: Grown, ax: number, ay: number, bx: number, by: number): boolean {
  const [pu, pv] = local(g, ax, ay);
  const [qu, qv] = local(g, bx, by);
  const [du, dv] = [qu - pu, qv - pv];
  let [t0, t1] = [0, 1];
  const inner = 1e-6;
  for (const [p, q] of [[-du, pu + g.a - inner], [du, g.a - inner - pu], [-dv, pv + g.b - inner], [dv, g.b - inner - pv]]) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return t1 - t0 > 1e-9;
}
