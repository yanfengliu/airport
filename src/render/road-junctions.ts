// Two divided surface streets can meet at four closely spaced nodes. The map gives the height
// along each carriageway, but drawing a separate level cross-section on each arm makes steps
// across the junction. Use one paved footprint for the renderer and for tyre contact.
import type { RoadEdge, RoadNode, Roads } from '../shared/layout.ts';
import { DECK_LIFT, ELEVATED_FROM, LANE_WIDTH, pavedSides, roadWidth } from '../shared/road-spec.ts';
import { mitredNormal } from '../shared/strip.ts';

export interface Corner {
  x: number;
  y: number;
  h: number;
  u: number;
  s: number;
}

/** Sections follow the direction of the lane paint. The mouth faces the junction. */
interface Arm {
  edge: RoadEdge;
  sections: [Corner, Corner][];
  right: Corner;
  left: Corner;
}

export interface RoadJunction {
  arms: Arm[];
  edges: Set<RoadEdge>;
  /** The first triangles cover the plain asphalt. The rest carry the approach markings. */
  plain: number;
  /** Counter-clockwise surface triangles, as in pavingPieces. */
  triangles: number[][];
}

/** Match both sides of the existing tapered ribbon, including its texture coordinates. */
function approach(edge: RoadEdge, outward: boolean, radius: number, plane: (x: number, y: number) => number): Arm {
  const p = edge.pts, width = roadWidth(edge), sides = pavedSides(edge);
  const sections: [Corner, Corner][] = [];
  let s = 0;
  for (let i = 0; i < p.length / 3; i += 1) {
    const x = p[3 * i], y = p[3 * i + 1], h = p[3 * i + 2] + DECK_LIFT;
    if (i) s += Math.hypot(x - p[3 * i - 3], y - p[3 * i - 2]);
    const [nx, ny] = mitredNormal(p, 3, i);
    const corner = (d: number): Corner => ({ x: x + nx * d, y: y + ny * d, h, u: 0.5 - d / width, s });
    sections.push([corner(sides?.lefts[i] ?? width / 2), corner(-(sides?.rights[i] ?? width / 2))]);
  }
  // Keep at least a third of each approach to ease back to the surveyed outside cross-section.
  const cut = Math.min(radius, s * 2 / 3);
  const at = outward ? cut : s - cut;
  const i = sections.findIndex(([a]) => a.s >= at);
  const point = (side: 0 | 1): Corner => {
    const a = sections[i - 1][side], b = sections[i][side];
    const t = (at - a.s) / (b.s - a.s);
    const x = a.x + t * (b.x - a.x), y = a.y + t * (b.y - a.y);
    return { x, y, h: plane(x, y), u: a.u + t * (b.u - a.u), s: at };
  };
  const mouth: [Corner, Corner] = [point(0), point(1)];
  const kept = sections.filter(([a]) => outward ? a.s > at + 0.01 : a.s < at - 0.01);
  if (outward) kept.unshift(mouth);
  else kept.push(mouth);
  return { edge, sections: kept, right: mouth[outward ? 1 : 0], left: mouth[outward ? 0 : 1] };
}

/** Two strips cut square to slightly different tangents leave a wedge on one side and overlap on
 * the other. At an unbranched continuation, use the neighbour's actual cut and paint phase. */
function meetContinuation(arm: Arm, outward: boolean, incident: RoadEdge[]): void {
  if (incident.length !== 2) return;
  const e = arm.edge;
  const next = incident[0] === e ? incident[1] : incident[0];
  if (next === e || next.back || next.tunnel || next.bridge || next.joined || next.curb || next.cls !== e.cls || next.lanes !== e.lanes) return;
  if (outward ? e.b !== next.a : e.a !== next.b) return;
  const p = next.pts, k = outward ? 0 : p.length / 3 - 1;
  const end = outward ? arm.sections[arm.sections.length - 1] : arm.sections[0];
  if (p[3 * k + 2] + DECK_LIFT !== end[0].h) return;
  const width = roadWidth(next), sides = pavedSides(next);
  const [nx, ny] = mitredNormal(p, 3, k);
  const offsets = [sides?.lefts[k] ?? width / 2, -(sides?.rights[k] ?? width / 2)];
  const cut = offsets.map((d) => ({ x: p[3 * k] + nx * d, y: p[3 * k + 1] + ny * d }));
  // Keep a real change of width or a sharp turn as mapped.
  if (end.some((v, i) => Math.abs(v.u - (0.5 - offsets[i] / width)) > 1e-6 || Math.hypot(v.x - cut[i].x, v.y - cut[i].y) > LANE_WIDTH[e.cls] / 2)) return;
  for (const [i, v] of end.entries()) {
    v.x = cut[i].x;
    v.y = cut[i].y;
  }
  let phase = -end[0].s;
  for (let i = 1; i <= k; i += 1) phase += Math.hypot(p[3 * i] - p[3 * i - 3], p[3 * i + 1] - p[3 * i - 2]);
  for (const pair of arm.sections) for (const v of pair) v.s += phase;
}

/** Ease the outer half of the junction towards the level across the far end of each arm. */
function gradedRings(arms: Arm[], centre: Corner, plane: (x: number, y: number) => number): Corner[][] {
  const dist = (a: Corner, b: Corner): number => Math.hypot(a.x - b.x, a.y - b.y);
  const rim: Corner[] = [], rise: number[] = [];
  for (const arm of arms) {
    const outward = arm.sections[0][0] === arm.left;
    const end = outward ? arm.sections[arm.sections.length - 1] : arm.sections[0];
    for (const p of [arm.right, arm.left]) {
      const q = end[(p === arm.left) === outward ? 0 : 1];
      const reach = dist(centre, p) / 2;
      // Leave room for the grade to change both in the junction and along the remaining arm.
      rise.push((q.h - plane(q.x, q.y)) * reach / (reach + 3 * dist(p, q)));
      rim.push(p);
    }
  }
  // Where two mouths nearly touch, limit their additional crossfall to 6%. Use perpendicular
  // separation, since even a long diagonal can bound a very narrow triangle.
  for (let i = 1; i < rim.length; i += 2) {
    const k = (i + 1) % rim.length;
    const a = rim[i], b = rim[k];
    const area = (a.x - centre.x) * (b.y - centre.y) - (a.y - centre.y) * (b.x - centre.x);
    const limit = 0.06 * area / Math.max(dist(a, centre), dist(b, centre));
    const difference = rise[k] - rise[i];
    const excess = Math.sign(difference) * Math.max(0, Math.abs(difference) - limit) / 2;
    rise[i] += excess;
    rise[k] -= excess;
  }
  const rings = [0, 1 / 3, 2 / 3].map((t) => rim.map((p, i) => {
    const x = centre.x + (p.x - centre.x) * (1 + t) / 2;
    const y = centre.y + (p.y - centre.y) * (1 + t) / 2;
    return { x, y, h: plane(x, y) + t * t * rise[i], u: 0, s: 0 };
  }));
  // The final ring uses the exact same vertices as the painted approaches.
  rim.forEach((p, i) => { p.h += rise[i]; });
  return [...rings, rim];
}

/** Adjust only the elevations of the shared corners. Fit the mapped lines, keeping the
 * outside cuts fixed and penalising changes to the existing grade and its smoothness. */
function fitGrade(faces: [Corner, Corner, Corner][], arms: Arm[], edges: Set<RoadEdge>): void {
  const fixed = new Set(arms.flatMap((a) => a.sections[a.sections[0][0] === a.left ? a.sections.length - 1 : 0]));
  const points = [...new Set(faces.flat())].filter((p) => !fixed.has(p));
  const n = points.length;
  const index = new Map(points.map((p, i) => [p, i]));
  // Normal equations for increments to the starting surface, with only the upper half used.
  const h = points.map(() => new Float64Array(n + 1));
  const row = new Float64Array(n);
  function term(p: Corner, coefficient: number): void {
    const i = index.get(p);
    if (i !== undefined) row[i] += coefficient;
  }
  function equation(weight: number, target = 0): void {
    for (let i = 0; i < n; i += 1) if (row[i]) {
      for (let j = i; j < n; j += 1) h[i][j] += weight * row[i] * row[j];
      h[i][n] += weight * row[i] * target;
    }
    row.fill(0);
  }
  // Barycentric derivatives convert three height changes into east and north slopes.
  const cells = faces.map((f) => {
    const [a, b, c] = f;
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - a.x, vy = c.y - a.y;
    const area = ux * vy - vx * uy;
    const gradient = [[uy - vy, vy, -uy], [vx - ux, -vx, ux]].map((v) => v.map((x) => x / area));
    return { f, gradient, area };
  });
  // Stiffen larger triangles and resist abrupt changes of slope across shared edges.
  // Scale the doubled area against a 5 m square. The weights were compared at the
  // eight Millbrae approaches and checked on a separate set of whole vehicles.
  const seen = new Map<Corner, Map<Corner, typeof cells[number]>>();
  for (const cell of cells) {
    const { f, gradient, area } = cell;
    for (const g of gradient) {
      for (let i = 0; i < 3; i += 1) term(f[i], g[i]);
      equation(0.5 * (area / 25) ** 2);
    }
    for (let k = 0; k < 3; k += 1) {
      const u = f[k], v = f[(k + 1) % 3];
      const other = seen.get(v)?.get(u);
      if (!seen.has(u)) seen.set(u, new Map());
      seen.get(u)!.set(v, cell);
      if (!other) continue;
      for (let d = 0; d < 2; d += 1) {
        for (let i = 0; i < 3; i += 1) {
          term(f[i], gradient[d][i]);
          term(other.f[i], -other.gradient[d][i]);
        }
        equation(1.5);
      }
    }
  }
  // Equal weight per mapped segment. Where the initial pavement already sits above the
  // lifted line it has less clearance to spare, so double the residual before squaring.
  // Sample within eight equal intervals. Their boundaries, including the segment
  // midpoint used to verify the final mesh, are never used as targets.
  const count = 8;
  for (const { pts: p } of edges) for (let i = 0; i + 5 < p.length; i += 3) {
    for (let j = 0; j < count; j += 1) {
      const t = (j + 0.5) / count;
      const x = p[i] + t * (p[i + 3] - p[i]), y = p[i + 1] + t * (p[i + 4] - p[i + 1]);
      const z = p[i + 2] + t * (p[i + 5] - p[i + 2]) + DECK_LIFT;
      for (const { f: [a, b, c], gradient: [gx, gy] } of cells) {
        const u = gx[1] * (x - a.x) + gy[1] * (y - a.y), v = gx[2] * (x - a.x) + gy[2] * (y - a.y);
        if (u < -1e-7 || v < -1e-7 || u + v > 1 + 1e-7) continue;
        const delta = z - ((1 - u - v) * a.h + u * b.h + v * c.h);
        term(a, 1 - u - v);
        term(b, u);
        term(c, v);
        equation((delta < 0 ? 4 : 1) / count, delta);
        break;
      }
    }
  }
  // The gradient penalties and fixed cuts make the system positive definite.
  // Solve once at construction. Shared face and marking vertices move together.
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) if (h[i][j]) {
      const ratio = h[i][j] / h[i][i];
      for (let k = j; k <= n; k += 1) h[j][k] -= ratio * h[i][k];
    }
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    let z = h[i][n];
    for (let k = i + 1; k < n; k += 1) z -= h[i][k] * row[k];
    row[i] = z / h[i][i];
    if (!Number.isFinite(row[i])) return;
  }
  for (let i = 0; i < n; i += 1) points[i].h += row[i];
}

function junction(nodes: RoadNode[], edges: Set<RoadEdge>, inside: Set<number>, incident: Map<number, RoadEdge[]>): RoadJunction | null {
  const average = (k: 'x' | 'y' | 'z'): number => nodes.reduce((sum, n) => sum + n[k], 0) / nodes.length;
  const centre: Corner = { x: average('x'), y: average('y'), h: average('z') + DECK_LIFT, u: 0, s: 0 };
  // Least-squares plane through the mapped levels at the four corners.
  let xx = 0, yy = 0, xy = 0, xz = 0, yz = 0;
  for (const n of nodes) {
    const x = n.x - centre.x, y = n.y - centre.y, z = n.z + DECK_LIFT - centre.h;
    xx += x * x;
    yy += y * y;
    xy += x * y;
    xz += x * z;
    yz += y * z;
  }
  const det = xx * yy - xy * xy;
  if (det < 1e-6) return null;
  const dx = (yy * xz - xy * yz) / det, dy = (xx * yz - xy * xz) / det;
  const plane = (x: number, y: number): number => centre.h + dx * (x - centre.x) + dy * (y - centre.y);
  const radius = Math.max(...[...edges].map(roadWidth)) / 2;
  const arms: Arm[] = [];
  for (const edge of edges) {
    if (inside.has(edge.a) && inside.has(edge.b)) {
      // Opposing carriageways must be close enough to share an intersection.
      if (edge.len > 2 * radius) return null;
    } else {
      const outward = inside.has(edge.a);
      const arm = approach(edge, outward, radius, plane);
      meetContinuation(arm, outward, incident.get(outward ? edge.b : edge.a)!);
      arms.push(arm);
    }
  }
  const angle = (a: Arm): number => Math.atan2(a.right.y + a.left.y - 2 * centre.y, a.right.x + a.left.x - 2 * centre.x);
  arms.sort((a, b) => angle(a) - angle(b));
  const faces: [Corner, Corner, Corner][] = [];
  function face(a: Corner, b: Corner, c: Corner): boolean {
    // Folded or overlapping mouths are ambiguous. Leave such roads as mapped.
    if ((b.x - a.x) * (c.y - a.y) <= (b.y - a.y) * (c.x - a.x)) return false;
    faces.push([a, b, c]);
    return true;
  }
  let previous: Corner[] | undefined;
  for (const ring of gradedRings(arms, centre, plane)) {
    for (let i = 0; i < ring.length; i += 1) {
      const k = (i + 1) % ring.length;
      if (!face(previous?.[i] ?? centre, ring[i], ring[k])) return null;
      if (previous && !face(previous[i], ring[k], previous[k])) return null;
    }
    previous = ring;
  }
  const plain = faces.length;
  for (const arm of arms) {
    for (let k = 1; k < arm.sections.length; k += 1) {
      const [l, r] = arm.sections[k - 1], [left, right] = arm.sections[k];
      if (!face(r, right, left) || !face(r, left, l)) return null;
    }
  }
  fitGrade(faces, arms, edges);
  const triangles = faces.map((f) => f.flatMap((p) => [p.x, p.y, p.h, p.h - DECK_LIFT]));
  return { arms, edges, triangles, plain };
}

/** Only unambiguous, connected four-way intersections of raised, divided surface streets. */
export function roadJunctions(roads: Roads): RoadJunction[] {
  const incident = new Map<number, RoadEdge[]>();
  for (const edge of roads.edges) {
    for (const id of [edge.a, edge.b]) (incident.get(id) ?? incident.set(id, []).get(id)!).push(edge);
  }
  const corners = new Set<number>();
  for (const [id, edges] of incident) {
    if (edges.length !== 4 || roads.nodes[id].z <= ELEVATED_FROM) continue;
    if (edges.every((e) => !e.back && !e.bridge && !e.tunnel && !e.curb && !e.joined && (e.cls === 'primary' || e.cls === 'secondary' || e.cls === 'tertiary') &&
      e.len > 0 && e.pts.every((z, i) => i % 3 !== 2 || z > ELEVATED_FROM))) corners.add(id);
  }
  const result: RoadJunction[] = [];
  for (const start of corners) {
    const inside = new Set<number>();
    let at = start;
    for (let i = 0; i < 4; i += 1) {
      inside.add(at);
      const next = incident.get(at)!.filter((e) => e.a === at && corners.has(e.b));
      if (next.length !== 1 || next[0].b < start) break;
      at = next[0].b;
    }
    if (inside.size !== 4 || at !== start) continue;
    const edges = new Set([...inside].flatMap((id) => incident.get(id)!));
    if (edges.size !== 12) continue;
    const patch = junction([...inside].map((id) => roads.nodes[id]), edges, inside, incident);
    if (patch) result.push(patch);
  }
  return result;
}
