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

function crosses(ax: number, ay: number, bx: number, by: number, c: Vec2, d: Vec2): boolean {
  const dx = bx-ax, dy = by-ay, ux = d[0]-c[0], uy = d[1]-c[1];
  const det = dx*uy - dy*ux;
  if (Math.abs(det) < 1e-9) return false;
  const cx = c[0]-ax, cy = c[1]-ay;
  const t = (cx*uy-cy*ux)/det, u = (cx*dy-cy*dx)/det;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

export class ClaimAisles {
  private islands: ({ring: Vec2[]} & ReturnType<typeof bounds>)[] = [];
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
    this.islands = rings.map(r => {
      const ring = points(offsetClaimRing(r, -0.3));
      return {ring, ...bounds(ring)};
    });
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
    for (const b of this.islands) {
      if (Math.max(ax,bx) < b.west || Math.min(ax,bx) > b.east ||
          Math.max(ay,by) < b.south || Math.min(ay,by) > b.north) continue;
      if (pointInRing(ax,ay,b.ring) || pointInRing(bx,by,b.ring)) return false;
      for (let i = 0, j = b.ring.length-1; i < b.ring.length; j=i++) {
        if (crosses(ax,ay,bx,by,b.ring[j],b.ring[i])) return false;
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
