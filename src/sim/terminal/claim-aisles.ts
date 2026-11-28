import { hasTerminal3ClaimLayout, terminal3ClaimBelts } from '../../shared/terminal3-claim.ts';
// A static visibility graph around surveyed reclaim islands. Both the hall walk and
// the last few metres to a waiting spot use the same belt clearances.
import { claimTrack, offsetClaimRing, terminal2ClaimNumber } from '../../shared/claim-track.ts';
import { pointInRing, type Vec2 } from '../../shared/geo.ts';
import type { Terminals } from '../../shared/layout.ts';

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
  private readonly islands;
  private readonly nodes: Vec2[];
  private readonly edges: {node: number; distance: number}[][];

  constructor(data: Terminals) {
    const rings = data.areas.filter(a => a.kind === 'claim' && terminal2ClaimNumber(a.poly.outer))
      .map(a => claimTrack(a.poly.outer).outline);
    if (hasTerminal3ClaimLayout(data)) rings.push(...terminal3ClaimBelts.map(b => claimTrack(b.outline).outline));
    this.islands = rings.map(r => {
      const ring = points(offsetClaimRing(r, -0.3));
      return {ring, ...bounds(ring)};
    });
    this.nodes = rings.flatMap(r => points(offsetClaimRing(r, -0.48)));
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
    const costs = this.nodes.map(([x,y]) => {
      const distance = Math.hypot(ax-x,ay-y);
      return distance > 0.02 && this.clear(ax,ay,x,y) ? distance : Infinity;
    });
    const first = this.nodes.map((_,i) => i), done = new Set<number>();
    let best = Infinity, via = -1;
    while (done.size < costs.length) {
      let at = -1, cost = best;
      for (let i = 0; i < costs.length; i++) {
        if (!done.has(i) && costs[i] < cost) { at = i; cost = costs[i]; }
      }
      if (at < 0) break;
      done.add(at);
      const [x,y] = this.nodes[at];
      const total = cost + Math.hypot(bx-x,by-y);
      if (total < best && this.clear(x,y,bx,by)) { best = total; via = first[at]; }
      for (const e of this.edges[at]) {
        if (cost + e.distance >= costs[e.node]) continue;
        costs[e.node] = cost + e.distance;
        first[e.node] = first[at];
      }
    }
    return this.nodes[via];
  }
}
