import { hasTerminal3ClaimLayout, terminal3ClaimBelts } from '../../shared/terminal3-claim.ts';
// A static visibility graph around reclaim islands. Both the hall walk and
// the last few metres to a waiting spot use the same belt clearances.
import { claimTrack, offsetClaimRing, terminal2ClaimNumber } from '../../shared/claim-track.ts';
import { pointInRing, type Vec2 } from '../../shared/geo.ts';
import type { Terminals } from '../../shared/layout.ts';
import type { NavGrid } from '../behaviour/walking/grid.ts';
import type { Carousel } from './fittings.ts';

/** Tangents to the semicircular ends, so a straight step between two corners
 * stays outside the real curve. Six per end adds at most 9 cm to a 2.5 m radius. */
function roundEnded(c: Carousel): number[] {
  const tx = Math.cos(c.heading), ty = Math.sin(c.heading), half = (c.length - c.width) / 2;
  const n = 6, radius = (c.width / 2) / Math.cos(Math.PI / (2 * n)), ring: number[] = [];
  for (const side of [1, -1]) for (let i = 0; i < n; i++) {
    const angle = (i + 0.5) * Math.PI / n - Math.PI / 2;
    const u = side * (half + radius * Math.cos(angle)), v = side * radius * Math.sin(angle);
    ring.push(c.x + tx * u - ty * v, c.y + ty * u + tx * v);
  }
  return ring;
}

function points(ring: number[]): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < ring.length; i += 2) out.push([ring[i], ring[i+1]]);
  return out;
}

function bounds(points: Vec2[]) {
  return {west: Math.min(...points.map(p => p[0])), east: Math.max(...points.map(p => p[0])),
    south: Math.min(...points.map(p => p[1])), north: Math.max(...points.map(p => p[1]))};
}

type Island = { ring: Vec2[]; flat: Float64Array } & ReturnType<typeof bounds>;
const groups = new WeakMap<Island[], Island[][]>();
const CELL = 32;
const SIDE = 32;

// Wrap at 32 rows and columns. Distant islands that share a bucket
// still have to pass the exact bounds test in clear().
function bucket(x: number, y: number): number {
  return (x & (SIDE - 1)) + (y & (SIDE - 1)) * SIDE;
}

/** Index the fitted islands by the southwest corner of a short walk's
 * bounding box. Each bucket includes the next row and column as well.
 * Replacing the islands gives the new layout its own index. */
function group(islands: Island[]): Island[][] {
  const cells: Island[][] = [];
  for (const b of islands) {
    const x = Math.floor(b.west / CELL) - 1, y = Math.floor(b.south / CELL) - 1;
    const cols = Math.min(SIDE, Math.floor(b.east / CELL) - x + 1);
    const rows = Math.min(SIDE, Math.floor(b.north / CELL) - y + 1);
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        (cells[bucket(x + i, y + j)] ??= []).push(b);
      }
    }
  }
  groups.set(islands, cells);
  return cells;
}

export class ClaimAisles {
  private islands: Island[] = [];
  private allWest = Infinity;
  private allEast = -Infinity;
  private allSouth = Infinity;
  private allNorth = -Infinity;
  private nodes: Vec2[] = [];
  private edges: {node: number; distance: number}[][] = [];

  constructor(data: Terminals) {
    const rings = data.areas.filter(a => a.kind === 'claim' && terminal2ClaimNumber(a.poly.outer))
      .map(a => claimTrack(a.poly.outer).outline);
    if (hasTerminal3ClaimLayout(data)) rings.push(...terminal3ClaimBelts.map(b => claimTrack(b.outline).outline));
    this.setIslands(rings);
  }

  /** The surveyed units shape the initial floor. Once the other units have
   * been fitted to that floor the final walk must account for all of them. */
  includeCarousels(carousels: readonly Carousel[], grid: NavGrid, wallCost: number): void {
    this.setIslands(carousels.map(c => c.track?.outline ?? roundEnded(c)));
    // The floor grid predates the fitted belts. Give their edges the same cost
    // as other fixtures so a cheap diagonal never leads into a blocked cell.
    for (const [index, c] of carousels.entries()) {
      if (c.track) continue;
      const ring = this.islands[index].ring;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) grid.addWall(...ring[j], ...ring[i], wallCost);
    }
  }

  private setIslands(rings: number[][]): void {
    let w = Infinity;
    let e = -Infinity;
    let s = Infinity;
    let n = -Infinity;
    this.islands = rings.map(r => {
      const off = offsetClaimRing(r, -0.3);
      const ring = points(off);
      const b = bounds(ring);
      if (b.west < w) w = b.west;
      if (b.east > e) e = b.east;
      if (b.south < s) s = b.south;
      if (b.north > n) n = b.north;
      return { ring, flat: Float64Array.from(off), ...b };
    });
    this.allWest = w;
    this.allEast = e;
    this.allSouth = s;
    this.allNorth = n;
    this.nodes = rings.flatMap(r => points(offsetClaimRing(r, -0.48)));
    this.edges = [];
  }

  /** Link corners on the first actual detour, after the islands are final. */
  private connect(): void {
    this.edges = this.nodes.map(() => []);
    this.nodes.forEach(([x,y], i) => {
      for (let j = 0; j < i; j++) {
        const [u,v] = this.nodes[j];
        if (!this.clear(x,y,u,v)) continue;
        const distance = Math.hypot(x-u,y-v);
        this.edges[i].push({node:j, distance});
        this.edges[j].push({node:i, distance});
      }
    });
  }

  /** A waiting spot can be outside a belt while the middle of its 2.5 m
   * walking cell is inside. Approach from the nearest visible neighbour then. */
  approachCell(grid: NavGrid, x: number, y: number): number {
    const cell = grid.cellAt(x, y);
    if (cell < 0 || this.clear(grid.cx[cell], grid.cy[cell], x, y)) return cell;
    let nearest = -1, best = Infinity;
    for (let k = 0; k < 8; k++) {
      const n = grid.neighbours[cell * 8 + k];
      if (n < 0) continue;
      const u = grid.cx[n], v = grid.cy[n], distance = (u - x) ** 2 + (v - y) ** 2;
      if (distance < best && this.clear(u, v, x, y)) {
        nearest = n;
        best = distance;
      }
    }
    return nearest;
  }

  clear(ax: number, ay: number, bx: number, by: number): boolean {
    const minX = ax < bx ? ax : bx;
    const maxX = ax < bx ? bx : ax;
    const minY = ay < by ? ay : by;
    const maxY = ay < by ? by : ay;
    if (maxX < this.allWest || minX > this.allEast || maxY < this.allSouth || minY > this.allNorth) return true;
    let islands = this.islands;
    const i = Math.floor(minX / CELL), j = Math.floor(minY / CELL);
    if (Math.floor(maxX / CELL) <= i + 1 && Math.floor(maxY / CELL) <= j + 1) {
      const cells = groups.get(islands) ?? group(islands);
      islands = cells[bucket(i, j)];
      if (!islands) return true;
    }
    const dx = bx - ax;
    const dy = by - ay;
    const pointQuery = dx === 0 && dy === 0;
    for (let k = 0; k < islands.length; k += 1) {
      const b = islands[k];
      if (maxX < b.west || minX > b.east || maxY < b.south || minY > b.north) continue;
      if (pointInRing(ax, ay, b.ring)) return false;
      if (pointQuery) continue;
      if (pointInRing(bx, by, b.ring)) return false;
      const flat = b.flat;
      const len = flat.length;
      for (let i = 0, j = len - 2; i < len; j = i, i += 2) {
        const cx = flat[j];
        const cy = flat[j + 1];
        const ux = flat[i] - cx;
        const uy = flat[i + 1] - cy;
        const det = dx * uy - dy * ux;
        if (det > -1e-9 && det < 1e-9) continue;
        const rx = cx - ax;
        const ry = cy - ay;
        const t = (rx * uy - ry * ux) / det;
        if (t < 0 || t > 1) continue;
        const u = (rx * dy - ry * dx) / det;
        if (u >= 0 && u <= 1) return false;
      }
    }
    return true;
  }

  /** First reachable corner of a shortest clear detour, for one obstructed step. */
  detour(ax: number, ay: number, bx: number, by: number): Vec2 | undefined {
    if (!this.clear(ax, ay, ax, ay) || !this.clear(bx, by, bx, by)) return;
    if (!this.edges.length) this.connect();
    // A route shorter than this budget can only use corners inside the
    // corresponding ellipse. Usually a belt in another hall can be skipped
    // altogether. If the local search fails, try the whole graph.
    const near = Math.hypot(ax - bx, ay - by) + 32;
    return this.shortest(ax, ay, bx, by, near) ?? this.shortest(ax, ay, bx, by, Infinity);
  }

  private shortest(ax: number, ay: number, bx: number, by: number, limit: number): Vec2 | undefined {
    const costs = new Float64Array(this.nodes.length).fill(Infinity);
    const first = new Int32Array(this.nodes.length);
    const open = new Uint8Array(this.nodes.length);
    const candidates: number[] = [];
    for (let i = 0; i < this.nodes.length; i++) {
      const [x,y] = this.nodes[i], distance = Math.hypot(ax-x,ay-y);
      if (distance + Math.hypot(bx-x,by-y) >= limit) continue;
      open[i] = 1;
      candidates.push(i);
      first[i] = i;
      if (distance > 0.02 && this.clear(ax,ay,x,y)) costs[i] = distance;
    }
    let best = limit, via = -1;
    for (;;) {
      let at = -1, cost = best;
      for (const i of candidates) {
        if (open[i] && costs[i] < cost) { at = i; cost = costs[i]; }
      }
      if (at < 0) break;
      open[at] = 0;
      const [x,y] = this.nodes[at];
      const total = cost + Math.hypot(bx-x,by-y);
      if (total < best && this.clear(x,y,bx,by)) { best = total; via = first[at]; }
      for (const e of this.edges[at]) {
        if (!open[e.node] || cost + e.distance >= costs[e.node]) continue;
        costs[e.node] = cost + e.distance;
        first[e.node] = first[at];
      }
    }
    return this.nodes[via];
  }
}
