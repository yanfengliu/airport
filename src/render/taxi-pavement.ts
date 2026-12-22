import type { Airfield, TaxiEdge } from '../shared/layout.ts';
import { gears, wheelbase } from '../shared/aircraft-gear.ts';
import { mitredNormal } from '../shared/strip.ts';

export const TAXIWAY_WIDTH = 23;
const half = TAXIWAY_WIDTH / 2;

interface Fillet {
  lefts: number[];
  rights: number[];
}

/** At a mapped curved junction the inner main wheels cut inside the nose
 * track. Approximate that extra swept width, not exceeding 2.5 m of the
 * existing 8.5 m shoulder. This leaves the mapped alignment, outer edge,
 * straight sections and overall paved footprint alone. It is a fitted
 * pavement detail, not a survey of the constructed fillets.
 * FAA AC 150/5300-13B, 4.3.2 and 4.8. */
export function taxiFillets(field: Airfield): Map<TaxiEdge, Fillet> {
  const branches = new Uint16Array(field.nodes.length);
  for (const e of field.edges) if (e.kind === 'twy') {
    branches[e.a]++;
    branches[e.b]++;
  }
  const result = new Map<TaxiEdge, Fillet>();
  // Consider the longest tricycle wheelbase and the widest main trucks,
  // each with its own actual track and longitudinal station.
  const designs = [gears.B77W, gears.A388].map(g => {
    const base = wheelbase(g);
    const clearance = half - (g.track + g.dual + g.width) / 2;
    return { base, clearance };
  });
  for (const e of field.edges) {
    if (e.kind !== 'twy' || branches[e.a] < 3 || branches[e.b] < 3 || e.pts.length < 6) continue;
    const p = e.pts;
    const n = p.length / 2;
    const offset = new Array<number>(n).fill(0);
    for (let i = 2; i < p.length - 2; i += 2) {
      const x = p[i] - p[i-2], y = p[i+1] - p[i-1];
      const u = p[i+2] - p[i], v = p[i+3] - p[i+1];
      const cross = x * v - y * u;
      if (Math.abs(cross) < 1e-6) continue;
      // Radius of the circle through three neighbouring map points.
      const r = Math.hypot(x,y) * Math.hypot(u,v) * Math.hypot(x+u,y+v) / (2 * Math.abs(cross));
      let extra = 0;
      for (const { base, clearance } of designs) {
        const cut = r - Math.sqrt(Math.max(0, r*r - base*base));
        extra = Math.max(extra, cut - clearance);
      }
      offset[i/2] = Math.sign(cross) * Math.min(2.5, extra);
    }
    if (!offset.some(Boolean)) continue;
    const lefts = new Array<number>(n).fill(half), rights = lefts.slice();
    for (let i = 1; i < n - 1; i++) {
      const eased = (offset[i-1] + 2*offset[i] + offset[i+1]) / 4;
      if (eased * offset[i] <= 0) continue;
      if (eased > 0) lefts[i] += eased;
      else rights[i] -= eased;
    }
    result.set(e, { lefts, rights });
  }
  return result;
}

/** The lamp strip follows exactly the same mitres as the rendered slab. */
export function taxiEdge(pts: readonly number[], widths: readonly number[], side: 1 | -1): number[] {
  const edge: number[] = [];
  for (let i = 0; i < widths.length; i++) {
    const [x,y] = mitredNormal(pts, 2, i);
    edge.push(pts[2*i] + side * widths[i] * x, pts[2*i+1] + side * widths[i] * y);
  }
  return edge;
}

/** Each mapped edge has a square end perpendicular to its last segment.
 * When all outgoing headings fit inside one half-plane there is an open
 * sector between those ends. Fill only that wedge, never a dead end. */
export function taxiJoins(field: Airfield, join: (x: number, y: number, start: number, end: number, stand: boolean, taxi: boolean) => void): void {
  const rays = field.nodes.map(() => ({ angles: [] as number[], stand: false, taxi: false }));
  for (const e of field.edges) {
    if (e.kind === 'rwy') continue;
    const p = e.pts;
    const n = p.length;
    const a = rays[e.a], b = rays[e.b];
    a.angles.push(Math.atan2(p[3] - p[1], p[2] - p[0]));
    b.angles.push(Math.atan2(p[n-3] - p[n-1], p[n-4] - p[n-2]));
    if (e.kind === 'stand') a.stand = b.stand = true;
    else a.taxi = b.taxi = true;
  }
  rays.forEach(({ angles, stand, taxi }, i) => {
    if (angles.length < 2) return;
    angles.sort((a,b) => a-b);
    for (let j = 0; j < angles.length; j++) {
      const start = angles[j] + Math.PI / 2;
      const end = (angles[j+1] ?? angles[0] + 2*Math.PI) - Math.PI / 2;
      if (end > start + 1e-6) join(field.nodes[i].x, field.nodes[i].y, start, end, stand, taxi);
    }
  });
}

interface Leg {
  from: number;
  to: number;
  ux: number;
  uy: number;
  length: number;
}

interface Corner {
  x: number;
  y: number;
  cx: number;
  cy: number;
  radius: number;
  start: number;
  turn: number;
  tangent: number;
}

/** Round the sharp inside corners formed by two intersecting straight
 * slabs. Use the actual intersection of their edges, never the centre of
 * a node. Some crossings are split over two nearby nodes. Both tangency
 * points must still fit on the existing sides. Keep at least 6 m of
 * shoulder even at the widest point, on the angle bisector. */
export function taxiCorners(field: Airfield): Corner[] {
  const ends = field.nodes.map(() => [] as Leg[]);
  for (const e of field.edges) {
    if (e.kind !== 'twy' || e.pts.length !== 4) continue;
    const dx = e.pts[2] - e.pts[0], dy = e.pts[3] - e.pts[1];
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    const ux = dx / length, uy = dy / length;
    ends[e.a].push({ from: e.a, to: e.b, ux, uy, length });
    ends[e.b].push({ from: e.b, to: e.a, ux: -ux, uy: -uy, length });
  }
  const result: Corner[] = [];
  function join(a: Leg, b: Leg) {
    // Travel along a towards the junction, then out along b, slab
    // to the right. The opposite order closes no gap.
    const ux = -a.ux, uy = -a.uy;
    const cross = ux * b.uy - uy * b.ux;
    const dot = ux * b.ux + uy * b.uy;
    if (cross <= 0 || dot < -.5 || dot > Math.SQRT1_2) return;
    const p = field.nodes[a.from], q = field.nodes[b.from];
    const px = p.x - half * uy, py = p.y + half * ux;
    const dx = q.x - half * b.uy - px, dy = q.y + half * b.ux - py;
    const s = (dx * b.uy - dy * b.ux) / cross;
    const t = (dx * uy - dy * ux) / cross;
    if (s > 0 || t < 0 || -s > 2 * half || t > 2 * half) return;
    const k = cross / (1 + dot);
    const radius = Math.min(8.5, 2.5 / (1 - Math.sqrt((1 + dot) / 2)), (a.length + s) / k, (b.length - t) / k);
    if (radius < 2) return;
    const x = px + s * ux, y = py + s * uy;
    const tangent = k * radius;
    const cx = x - tangent * ux - radius * uy, cy = y - tangent * uy + radius * ux;
    result.push({ x, y, cx, cy, radius, start: Math.atan2(-ux, uy), turn: Math.atan2(cross, dot), tangent });
  }
  for (const legs of ends) {
    for (const a of legs) {
      for (const b of legs) {
        if (a === b) continue;
        join(a, b);
        if (b.length < half) for (const c of ends[b.to]) if (c.to !== b.from) join(a, c);
      }
    }
  }
  return result;
}

/** Omit blue edge lights where another taxiway crosses the edge. The
 * luminous line must not appear across an open intersection. */
export function taxiEdgeMask(field: Airfield, fillets: ReturnType<typeof taxiFillets>) {
  interface Segment {
    x: number; y: number; ux: number; uy: number; length: number;
    l0: number; l1: number; r0: number; r1: number;
  }
  const cells = new Map<number, Segment[]>();
  const key = (x: number, y: number) => x + 2048*y;
  const cell = (x: number) => Math.floor(x / 40);
  for (const e of field.edges) {
    if (e.kind !== 'twy') continue;
    const f = fillets.get(e), p = e.pts;
    for (let i = 0; i < p.length - 2; i += 2) {
      const x = p[i], y = p[i+1], u = p[i+2], v = p[i+3];
      const length = Math.hypot(u - x, v - y);
      if (!length) continue;
      const segment = {
        x, y, ux: (u-x) / length, uy: (v-y) / length, length,
        l0: f?.lefts[i/2] ?? half, l1: f?.lefts[i/2+1] ?? half,
        r0: f?.rights[i/2] ?? half, r1: f?.rights[i/2+1] ?? half,
      };
      for (let a = cell(Math.min(x,u)-14); a <= cell(Math.max(x,u)+14); a++) {
        for (let b = cell(Math.min(y,v)-14); b <= cell(Math.max(y,v)+14); b++) {
          const k = key(a,b);
          const list = cells.get(k);
          if (list) list.push(segment);
          else cells.set(k,[segment]);
        }
      }
    }
  }
  return (x: number, y: number) => {
    const list = cells.get(key(cell(x),cell(y)));
    if (!list) return false;
    for (const s of list) {
      const dx = x - s.x, dy = y - s.y;
      const t = (dx*s.ux + dy*s.uy) / s.length;
      if (t < 0 || t > 1) continue;
      const across = dy*s.ux - dx*s.uy;
      const w = across > 0 ? s.l0 + (s.l1-s.l0)*t : s.r0 + (s.r1-s.r0)*t;
      if (Math.abs(across) < w - .05) return true;
    }
    return false;
  };
}
