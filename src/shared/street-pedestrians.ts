// Pure deterministic urban street-pedestrian sidewalk network and time-driven sampler (zero
// Three.js or DOM). Pedestrians stroll and jog along real concrete sidewalks outside the SFO
// airport boundary, turn smoothly around intersection corners, and cross streets strictly along
// the painted crosswalks computed in street-network.ts. Driven purely by simulation time so
// pausing freezes every walker to the exact pixel and airport simulation RNG stays untouched.

import type { Layout, PolygonData, RoadClass, RoadEdge } from './layout.ts';
import { ELEVATED_FROM, roadWidth } from './road-spec.ts';
import { SIDEWALK_WIDTH, URBAN_STREET_CLASSES, streetIntersections, type CrosswalkSpec } from './street-network.ts';
import { insidePolygon } from '../sim/terminal/fittings.ts';

/** Offset from road centreline to the pedestrian walking track on the 1.2 m sidewalk. */
export const SIDEWALK_TRACK_OFFSET = SIDEWALK_WIDTH * 0.52;
const DAY = 86_400;
const ROUTE_GRID_CELL = 200;

export interface PedestrianRoute {
  /** Flat world coordinates x0, y0, x1, y1, ... forming a closed walking circuit. */
  pts: Float32Array;
  /** Cumulative arc length at each point. */
  cum: Float32Array;
  /** 1 if segment [i -> i+1] is a street crosswalk, 0 if on a concrete sidewalk. */
  crosswalk: Uint8Array;
  totalLen: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface StreetPedestrianSpec {
  id: number;
  route: PedestrianRoute;
  /** Lateral offset across the sidewalk (metres) so pairs walk side by side cleanly. */
  lateral: number;
  /** Walking or jogging speed along the route, m/s. */
  speed: number;
  /** Initial arc-length phase at simTime = 0, metres. */
  phase0: number;
  /** True for joggers (uses running animation clip and brisker pace). */
  jogger: boolean;
  /** True for pedestrians pausing/chatting on a non-crosswalk sidewalk spot (plays idle clip). */
  stationary: boolean;
  /** Time-of-day active window [startSec, endSec) in [0, 86400]. */
  activeFrom: number;
  activeTo: number;
  /** Deterministic cast / outfit / height-scale indices for the renderer. */
  castSeed: number;
  outfitSeed: number;
  scale: number;
  stridePhase: number;
}

export interface SampledPedestrian {
  id: number;
  x: number;
  y: number;
  /** Travel heading, radians from east. */
  heading: number;
  /** Cumulative distance walked (drives 1:1 ground-matched stride phase). */
  strideDist: number;
  jogger: boolean;
  idle: boolean;
  onCrosswalk: boolean;
  castSeed: number;
  outfitSeed: number;
  scale: number;
  stridePhase: number;
}

export interface StreetPedestrianPlan {
  pedestrians: StreetPedestrianSpec[];
  sidewalkSegments: number;
  crosswalkLinks: number;
  /** Spatial index of pedestrian indices by 200 m cell covering each route's bounding box. */
  grid: Map<string, number[]>;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeAirportGuard(airportPolys: readonly PolygonData[], margin: number): (x: number, y: number) => boolean {
  const boxes = airportPolys.map((poly) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < poly.outer.length; i += 2) {
      const px = poly.outer[i];
      const py = poly.outer[i + 1];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    return { poly, minX: minX - margin, maxX: maxX + margin, minY: minY - margin, maxY: maxY + margin };
  });
  return (x: number, y: number): boolean => {
    for (const b of boxes) {
      if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) continue;
      if (insidePolygon(b.poly, x, y)) return true;
      for (const [dx, dy] of [[margin, 0], [-margin, 0], [0, margin], [0, -margin]]) {
        if (insidePolygon(b.poly, x + dx, y + dy)) return true;
      }
    }
    return false;
  };
}

interface WalkNode {
  x: number;
  y: number;
  links: WalkLink[];
}

interface WalkLink {
  to: number;
  /** Intermediate + end points [x, y, ...] (excluding start node, ending at `to`). */
  pts: number[];
  len: number;
  crosswalk: boolean;
  cls: RoadClass;
}

/** Build offset sidewalk polyline points trimmed by `trimStart` and `trimEnd` metres from the road ends. */
function buildSidewalkPolyline(
  e: RoadEdge,
  side: 1 | -1,
  trimStart: number,
  trimEnd: number,
): number[] | null {
  const raw = e.pts;
  const n = raw.length / 3;
  if (n < 2) return null;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i += 1) {
    if (raw[i * 3 + 2] > ELEVATED_FROM || raw[i * 3 + 2] < -0.15) return null;
    cum[i] = cum[i - 1] + Math.hypot(raw[i * 3] - raw[(i - 1) * 3], raw[i * 3 + 1] - raw[(i - 1) * 3 + 1]);
  }
  if (raw[2] > ELEVATED_FROM || raw[2] < -0.15) return null;
  const total = cum[n - 1];
  const s0 = trimStart;
  const s1 = total - trimEnd;
  if (s1 - s0 < 4.0) return null;

  const off = (roadWidth(e) / 2 + SIDEWALK_TRACK_OFFSET) * side;
  const sampleAt = (dist: number): [number, number] => {
    let seg = 0;
    while (seg < n - 2 && cum[seg + 1] < dist) seg += 1;
    const d0 = cum[seg];
    const d1 = cum[seg + 1];
    const segLen = Math.max(1e-5, d1 - d0);
    const t = Math.max(0, Math.min(1, (dist - d0) / segLen));
    const x0 = raw[seg * 3];
    const y0 = raw[seg * 3 + 1];
    const x1 = raw[(seg + 1) * 3];
    const y1 = raw[(seg + 1) * 3 + 1];
    const tx = (x1 - x0) / segLen;
    const ty = (y1 - y0) / segLen;
    return [x0 + (x1 - x0) * t - ty * off, y0 + (y1 - y0) * t + tx * off];
  };

  const out: number[] = [];
  const pStart = sampleAt(s0);
  out.push(pStart[0], pStart[1]);
  for (let i = 1; i < n - 1; i += 1) {
    if (cum[i] <= s0 + 0.5 || cum[i] >= s1 - 0.5) continue;
    // Average adjacent segment normals for smooth corner mitre along curved streets.
    const dx0 = raw[i * 3] - raw[(i - 1) * 3];
    const dy0 = raw[i * 3 + 1] - raw[(i - 1) * 3 + 1];
    const l0 = Math.hypot(dx0, dy0) || 1;
    const dx1 = raw[(i + 1) * 3] - raw[i * 3];
    const dy1 = raw[(i + 1) * 3 + 1] - raw[i * 3 + 1];
    const l1 = Math.hypot(dx1, dy1) || 1;
    let nx = -dy0 / l0 - dy1 / l1;
    let ny = dx0 / l0 + dx1 / l1;
    const nl = Math.hypot(nx, ny);
    if (nl > 0.25) {
      nx /= nl;
      ny /= nl;
      out.push(raw[i * 3] + nx * off, raw[i * 3 + 1] + ny * off);
    }
  }
  const pEnd = sampleAt(s1);
  out.push(pEnd[0], pEnd[1]);
  return out;
}

/**
 * Build the city-wide urban sidewalk and crosswalk graph outside SFO and generate deterministic
 * strolling and jogging routes across San Bruno, Millbrae, South San Francisco, and Burlingame.
 */
export function planStreetPedestrians(
  layout: Pick<Layout, 'roads' | 'land'>,
  targetCount = 2200,
): StreetPedestrianPlan {
  const inAirport = makeAirportGuard(layout.land.airport, 40);
  const { crosswalks } = streetIntersections(layout.roads);

  // Map (node, edge) -> crosswalk so sidewalk endpoints snap directly onto painted crosswalk ramps.
  const cwByArm = new Map<string, CrosswalkSpec>();
  for (const cw of crosswalks) {
    cwByArm.set(`${cw.node}:${cw.edge}`, cw);
  }

  // Degree & max incident width at each road node for clean fallback end-trims.
  const nodeDegree = new Int32Array(layout.roads.nodes.length);
  const nodeMaxHalf = new Float32Array(layout.roads.nodes.length);
  for (const e of layout.roads.edges) {
    if (e.tunnel) continue;
    const half = roadWidth(e) / 2;
    nodeDegree[e.a] += 1;
    nodeDegree[e.b] += 1;
    if (half > nodeMaxHalf[e.a]) nodeMaxHalf[e.a] = half;
    if (half > nodeMaxHalf[e.b]) nodeMaxHalf[e.b] = half;
  }

  const nodes: WalkNode[] = [];
  const addNode = (x: number, y: number): number => {
    const id = nodes.length;
    nodes.push({ x, y, links: [] });
    return id;
  };
  const addUndirected = (a: number, b: number, forwardPts: number[], crosswalk: boolean, cls: RoadClass): void => {
    // forwardPts: [x0, y0, ..., xk, yk] where (x0,y0)≈node a and (xk,yk)≈node b.
    let len = 0;
    for (let i = 2; i < forwardPts.length; i += 2) {
      len += Math.hypot(forwardPts[i] - forwardPts[i - 2], forwardPts[i + 1] - forwardPts[i - 1]);
    }
    if (len < 0.4) return;
    const fwd: number[] = [];
    for (let i = 2; i < forwardPts.length - 2; i += 2) fwd.push(forwardPts[i], forwardPts[i + 1]);
    fwd.push(nodes[b].x, nodes[b].y);
    const rev: number[] = [];
    for (let i = forwardPts.length - 4; i >= 2; i -= 2) rev.push(forwardPts[i], forwardPts[i + 1]);
    rev.push(nodes[a].x, nodes[a].y);
    nodes[a].links.push({ to: b, pts: fwd, len, crosswalk, cls });
    nodes[b].links.push({ to: a, pts: rev, len, crosswalk, cls });
  };

  // Track sidewalk endpoints grouped by road intersection node to link corners cleanly.
  interface CornerEnd {
    walkNode: number;
    edgeIdx: number;
    /** Unit vector from road node toward this sidewalk endpoint (for CCW sorting around intersection). */
    ang: number;
    /** Outward road arm angle (from intersection along road). */
    armAng: number;
    /** +1 if this endpoint is on the left side looking AWAY from the intersection, -1 if right. */
    outSide: 1 | -1;
    cls: RoadClass;
  }
  const byRoadNode = new Map<number, CornerEnd[]>();
  const recordCorner = (roadNode: number, info: CornerEnd): void => {
    let list = byRoadNode.get(roadNode);
    if (!list) {
      list = [];
      byRoadNode.set(roadNode, list);
    }
    list.push(info);
  };

  // Spatial index of ground road segments to detect narrow divided-boulevard centre medians.
  const MEDIAN_CELL = 40;
  interface RoadSeg { edgeIdx: number; x0: number; y0: number; x1: number; y1: number; half: number; }
  const roadSegs: RoadSeg[] = [];
  const roadGrid = new Map<string, number[]>();
  for (let ei = 0; ei < layout.roads.edges.length; ei += 1) {
    const e = layout.roads.edges[ei];
    if (e.tunnel) continue;
    const half = roadWidth(e) / 2;
    for (let i = 3; i < e.pts.length; i += 3) {
      if (e.pts[i - 1] > ELEVATED_FROM || e.pts[i + 2] > ELEVATED_FROM) continue;
      const x0 = e.pts[i - 3];
      const y0 = e.pts[i - 2];
      const x1 = e.pts[i];
      const y1 = e.pts[i + 1];
      const id = roadSegs.length;
      roadSegs.push({ edgeIdx: ei, x0, y0, x1, y1, half });
      const pad = half + 4;
      for (let gx = Math.floor((Math.min(x0, x1) - pad) / MEDIAN_CELL); gx <= Math.floor((Math.max(x0, x1) + pad) / MEDIAN_CELL); gx += 1) {
        for (let gy = Math.floor((Math.min(y0, y1) - pad) / MEDIAN_CELL); gy <= Math.floor((Math.max(y0, y1) + pad) / MEDIAN_CELL); gy += 1) {
          const k = `${gx},${gy}`;
          const list = roadGrid.get(k) ?? (roadGrid.set(k, []), roadGrid.get(k)!);
          list.push(id);
        }
      }
    }
  }
  const onOtherRoadOrMedian = (edgeIdx: number, px: number, py: number, margin: number): boolean => {
    const list = roadGrid.get(`${Math.floor(px / MEDIAN_CELL)},${Math.floor(py / MEDIAN_CELL)}`);
    if (!list) return false;
    for (const id of list) {
      const s = roadSegs[id];
      if (s.edgeIdx === edgeIdx) continue;
      const dx = s.x1 - s.x0;
      const dy = s.y1 - s.y0;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((px - s.x0) * dx + (py - s.y0) * dy) / l2)) : 0;
      const dist = Math.hypot(px - (s.x0 + dx * t), py - (s.y0 + dy * t));
      if (dist < s.half + margin) return true;
    }
    return false;
  };
  const isMedianSidewalk = (edgeIdx: number, pts: number[]): boolean => {
    const n = pts.length / 2;
    if (n < 2) return true;
    // Check 25%, 50%, 75% along the sidewalk polyline against other carriageways (+ 2.4 m median buffer).
    let hits = 0;
    for (const frac of [0.25, 0.5, 0.75]) {
      const idx = Math.min(n - 2, Math.floor(frac * (n - 1)));
      const local = frac * (n - 1) - idx;
      const px = pts[idx * 2] + (pts[(idx + 1) * 2] - pts[idx * 2]) * local;
      const py = pts[idx * 2 + 1] + (pts[(idx + 1) * 2 + 1] - pts[idx * 2 + 1]) * local;
      if (onOtherRoadOrMedian(edgeIdx, px, py, 2.4)) hits += 1;
    }
    return hits >= 2;
  };

  let sidewalkSegments = 0;
  let crosswalkLinks = 0;

  for (let ei = 0; ei < layout.roads.edges.length; ei += 1) {
    const e = layout.roads.edges[ei];
    if (e.tunnel || e.curb || !URBAN_STREET_CLASSES.has(e.cls)) continue;
    const na = layout.roads.nodes[e.a];
    const nb = layout.roads.nodes[e.b];
    if (!na || !nb) continue;
    if (inAirport((na.x + nb.x) * 0.5, (na.y + nb.y) * 0.5) || inAirport(na.x, na.y) || inAirport(nb.x, nb.y)) continue;

    const cwA = cwByArm.get(`${e.a}:${ei}`);
    const cwB = cwByArm.get(`${e.b}:${ei}`);
    const trimA = cwA ? cwA.setback : nodeDegree[e.a] >= 3 ? nodeMaxHalf[e.a] + 1.4 : 0.8;
    const trimB = cwB ? cwB.setback : nodeDegree[e.b] >= 3 ? nodeMaxHalf[e.b] + 1.4 : 0.8;

    const rawLeft = buildSidewalkPolyline(e, 1, trimA, trimB);
    const rawRight = buildSidewalkPolyline(e, -1, trimA, trimB);
    // Keep pedestrians off narrow centre medians of divided boulevards (e.g. left side of one-way El Camino Real).
    const leftPts = rawLeft && !(e.back === 0 && e.cls !== 'local') && !isMedianSidewalk(ei, rawLeft) ? rawLeft : null;
    const rightPts = rawRight && !isMedianSidewalk(ei, rawRight) ? rawRight : null;
    if (!leftPts && !rightPts) continue;

    // Arm tangent directions pointing away from e.a and e.b.
    const armAngA = Math.atan2(e.pts[4] - e.pts[1], e.pts[3] - e.pts[0]);
    const nPts = e.pts.length;
    const armAngB = Math.atan2(e.pts[nPts - 5] - e.pts[nPts - 2], e.pts[nPts - 6] - e.pts[nPts - 3]);

    let aL = -1;
    let bL = -1;
    let aR = -1;
    let bR = -1;
    if (leftPts) {
      aL = addNode(leftPts[0], leftPts[1]);
      bL = addNode(leftPts[leftPts.length - 2], leftPts[leftPts.length - 1]);
      addUndirected(aL, bL, leftPts, false, e.cls);
      sidewalkSegments += 1;
      recordCorner(e.a, { walkNode: aL, edgeIdx: ei, ang: Math.atan2(nodes[aL].y - na.y, nodes[aL].x - na.x), armAng: armAngA, outSide: 1, cls: e.cls });
      recordCorner(e.b, { walkNode: bL, edgeIdx: ei, ang: Math.atan2(nodes[bL].y - nb.y, nodes[bL].x - nb.x), armAng: armAngB, outSide: -1, cls: e.cls });
    }
    if (rightPts) {
      aR = addNode(rightPts[0], rightPts[1]);
      bR = addNode(rightPts[rightPts.length - 2], rightPts[rightPts.length - 1]);
      addUndirected(aR, bR, rightPts, false, e.cls);
      sidewalkSegments += 1;
      recordCorner(e.a, { walkNode: aR, edgeIdx: ei, ang: Math.atan2(nodes[aR].y - na.y, nodes[aR].x - na.x), armAng: armAngA, outSide: -1, cls: e.cls });
      recordCorner(e.b, { walkNode: bR, edgeIdx: ei, ang: Math.atan2(nodes[bR].y - nb.y, nodes[bR].x - nb.x), armAng: armAngB, outSide: 1, cls: e.cls });
    }

    // Crosswalk links directly across the painted crosswalk when both sides carry real sidewalks.
    if (cwA && aL >= 0 && aR >= 0) {
      addUndirected(aL, aR, [nodes[aL].x, nodes[aL].y, nodes[aR].x, nodes[aR].y], true, e.cls);
      crosswalkLinks += 1;
    }
    if (cwB && bL >= 0 && bR >= 0) {
      addUndirected(bL, bR, [nodes[bL].x, nodes[bL].y, nodes[bR].x, nodes[bR].y], true, e.cls);
      crosswalkLinks += 1;
    }
  }

  // Connect adjacent sidewalk corners cleanly around every street node (degree 2 continuation AND degree 3+ corners).
  for (const [roadNodeIdx, ends] of byRoadNode) {
    if (ends.length < 2) continue;
    const rn = layout.roads.nodes[roadNodeIdx];
    ends.sort((a, b) => a.ang - b.ang);
    for (let i = 0; i < ends.length; i += 1) {
      const curr = ends[i];
      const next = ends[(i + 1) % ends.length];
      if (curr.edgeIdx === next.edgeIdx) continue;
      // Moving CCW around the intersection, an arm's LEFT sidewalk (+1) meets the next CCW arm's RIGHT sidewalk (-1)!
      if (curr.outSide !== 1 || next.outSide !== -1) continue;
      const a = nodes[curr.walkNode];
      const b = nodes[next.walkNode];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d > 24 || d < 0.2) continue;
      // Bend the corner slightly outward along the sidewalk arc so walkers stay on the concrete apron, never cutting onto asphalt.
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      const vx = mx - rn.x;
      const vy = my - rn.y;
      const vl = Math.hypot(vx, vy);
      const minR = nodeMaxHalf[roadNodeIdx] + SIDEWALK_TRACK_OFFSET;
      if (d > 2.2 && vl > 0.5 && vl < minR) {
        const push = minR / vl;
        const cx = rn.x + vx * push;
        const cy = rn.y + vy * push;
        addUndirected(curr.walkNode, next.walkNode, [a.x, a.y, cx, cy, b.x, b.y], false, curr.cls);
      } else {
        addUndirected(curr.walkNode, next.walkNode, [a.x, a.y, b.x, b.y], false, curr.cls);
      }
    }
  }

  // Collect weighted candidate starting nodes (higher foot-traffic weight on commercial/arterial avenues).
  const starts: { node: number; weight: number }[] = [];
  let totalWeight = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    if (n.links.length === 0) continue;
    const hasSidewalk = n.links.some((l) => !l.crosswalk && l.len >= 6);
    if (!hasSidewalk) continue;
    const isArterial = n.links.some((l) => l.cls !== 'local');
    const w = isArterial ? 2.4 : 1.0;
    totalWeight += w;
    starts.push({ node: i, weight: totalWeight });
  }

  const rand = mulberry32(20261218);
  const pedestrians: StreetPedestrianSpec[] = [];
  const grid = new Map<string, number[]>();

  if (starts.length === 0) {
    return { pedestrians, sidewalkSegments, crosswalkLinks, grid };
  }

  const pickStart = (): number => {
    const r = rand() * totalWeight;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid].weight < r) lo = mid + 1;
      else hi = mid;
    }
    return starts[lo].node;
  };

  /** Build a smooth closed walking circuit starting at `startNode` (loop or clean out-and-back). */
  const buildRoute = (startNode: number): PedestrianRoute | null => {
    const targetSteps = 4 + Math.floor(rand() * 6);
    const seqPts: number[] = [nodes[startNode].x, nodes[startNode].y];
    const segCw: number[] = [];
    const visitedNodes: number[] = [startNode];
    let curr = startNode;
    let prev = -1;
    let closedLoop = false;
    let distSoFar = 0;

    for (let step = 0; step < targetSteps && distSoFar < 520; step += 1) {
      const links = nodes[curr].links;
      if (!links.length) break;
      // Prefer closing back to startNode once we have walked at least 3 segments and > 80 m.
      const backHome = step >= 3 && distSoFar > 80 ? links.find((l) => l.to === startNode && l.to !== prev) : undefined;
      let chosen: WalkLink | undefined = backHome;
      if (!chosen) {
        const candidates = links.filter((l) => l.to !== prev);
        const pool = candidates.length ? candidates : links;
        // Slightly prefer continuing on sidewalks over back-to-back crosswalks.
        const lastWasCw = segCw.length > 0 && segCw[segCw.length - 1] === 1;
        const preferred = lastWasCw ? pool.filter((l) => !l.crosswalk) : pool;
        const pickFrom = preferred.length ? preferred : pool;
        chosen = pickFrom[Math.floor(rand() * pickFrom.length)];
      }
      for (let k = 0; k < chosen.pts.length; k += 2) {
        seqPts.push(chosen.pts[k], chosen.pts[k + 1]);
        segCw.push(chosen.crosswalk ? 1 : 0);
      }
      distSoFar += chosen.len;
      prev = curr;
      curr = chosen.to;
      visitedNodes.push(curr);
      if (curr === startNode) {
        closedLoop = true;
        break;
      }
    }

    if (distSoFar < 30) return null;

    // If not a natural closed loop, fold smoothly back along the same sidewalk so the circuit is continuous.
    if (!closedLoop) {
      const nHalf = seqPts.length / 2;
      for (let i = nHalf - 2; i >= 0; i -= 1) {
        seqPts.push(seqPts[i * 2], seqPts[i * 2 + 1]);
        segCw.push(segCw[i]);
      }
    }

    const ptCount = seqPts.length / 2;
    const pts = new Float32Array(seqPts);
    const cum = new Float32Array(ptCount);
    const crosswalk = new Uint8Array(Math.max(1, ptCount - 1));
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < ptCount; i += 1) {
      const x = pts[i * 2];
      const y = pts[i * 2 + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (i > 0) {
        cum[i] = cum[i - 1] + Math.hypot(x - pts[(i - 1) * 2], y - pts[(i - 1) * 2 + 1]);
        crosswalk[i - 1] = segCw[i - 1] ?? 0;
      }
    }
    const totalLen = cum[ptCount - 1];
    if (totalLen < 40) return null;
    return { pts, cum, crosswalk, totalLen, minX, maxX, minY, maxY };
  };

  let attempts = 0;
  while (pedestrians.length < targetCount && attempts < targetCount * 3) {
    attempts += 1;
    const route = buildRoute(pickStart());
    if (!route) continue;

    const rType = rand();
    const jogger = rType < 0.1;
    const stationary = !jogger && rType < 0.2;
    const isPair = !jogger && !stationary && rType < 0.42 && pedestrians.length + 1 < targetCount;

    // Realistic Bay Area time-of-day activity distribution.
    const rTod = rand();
    let activeFrom: number;
    let activeTo: number;
    if (jogger) {
      activeFrom = (5.5 + rand() * 3.0) * 3600;
      activeTo = (19.0 + rand() * 2.5) * 3600;
    } else if (rTod < 0.74) {
      activeFrom = (6.5 + rand() * 2.5) * 3600;
      activeTo = (19.5 + rand() * 3.0) * 3600;
    } else if (rTod < 0.90) {
      activeFrom = (6.0 + rand() * 1.5) * 3600;
      activeTo = (22.5 + rand() * 1.5) * 3600;
    } else {
      activeFrom = 0;
      activeTo = DAY;
    }

    // Match jogger ground speed (~3.85-4.5 m/s) to the Polyfork `run` clip stride (~3.6-4.25 m/cycle)
    // so runners maintain a crisp ~1.0-1.25 Hz cadence with 1:1 planted-foot ground lock.
    const baseSpeed = stationary ? 0 : jogger ? 3.85 + rand() * 0.65 : 1.05 + rand() * 0.42;
    // Stationary residents stand strictly on a non-crosswalk sidewalk segment.
    let phase0 = rand() * route.totalLen;
    if (stationary) {
      for (let seg = 0; seg < route.crosswalk.length; seg += 1) {
        if (route.crosswalk[seg] === 0 && route.cum[seg + 1] - route.cum[seg] >= 4) {
          phase0 = route.cum[seg] + (route.cum[seg + 1] - route.cum[seg]) * (0.25 + rand() * 0.5);
          break;
        }
      }
    }

    const pushPed = (lateral: number, phaseOffset: number): void => {
      const idx = pedestrians.length;
      pedestrians.push({
        id: idx,
        route,
        lateral,
        speed: baseSpeed,
        phase0: (phase0 + phaseOffset + route.totalLen) % route.totalLen,
        jogger,
        stationary,
        activeFrom,
        activeTo,
        castSeed: Math.floor(rand() * 10_000),
        outfitSeed: Math.floor(rand() * 10_000),
        scale: 0.94 + rand() * 0.12,
        stridePhase: rand(),
      });
      const c0x = Math.floor(route.minX / ROUTE_GRID_CELL);
      const c1x = Math.floor(route.maxX / ROUTE_GRID_CELL);
      const c0y = Math.floor(route.minY / ROUTE_GRID_CELL);
      const c1y = Math.floor(route.maxY / ROUTE_GRID_CELL);
      for (let gx = c0x; gx <= c1x; gx += 1) {
        for (let gy = c0y; gy <= c1y; gy += 1) {
          const key = `${gx},${gy}`;
          let list = grid.get(key);
          if (!list) {
            list = [];
            grid.set(key, list);
          }
          list.push(idx);
        }
      }
    };

    if (isPair) {
      pushPed(-0.24, 0);
      pushPed(0.24, -0.25);
    } else {
      pushPed((rand() - 0.5) * 0.24, 0);
    }
  }

  return { pedestrians, sidewalkSegments, crosswalkLinks, grid };
}

/** Evaluate one pedestrian's exact world position, heading, stride distance, and idle state at `simTime`. */
export function evaluatePedestrian(
  ped: StreetPedestrianSpec,
  simTime: number,
  out: SampledPedestrian,
): void {
  const r = ped.route;
  const distMoved = ped.stationary ? 0 : simTime * ped.speed;
  const s = (((ped.phase0 + distMoved) % r.totalLen) + r.totalLen) % r.totalLen;
  // Binary search segment containing arc length `s`.
  const cum = r.cum;
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  const segLen = Math.max(1e-5, cum[lo + 1] - cum[lo]);
  const t = Math.max(0, Math.min(1, (s - cum[lo]) / segLen));
  const x0 = r.pts[lo * 2];
  const y0 = r.pts[lo * 2 + 1];
  const x1 = r.pts[(lo + 1) * 2];
  const y1 = r.pts[(lo + 1) * 2 + 1];
  const dx = x1 - x0;
  const dy = y1 - y0;
  const tx = dx / segLen;
  const ty = dy / segLen;
  const onCrosswalk = r.crosswalk[lo] === 1;

  // Taper lateral offset gently near segment ends so pairs round 90-degree corners smoothly without snapping.
  const endDist = Math.min(s - cum[lo], cum[lo + 1] - s);
  const latScale = Math.min(1, endDist / 1.0);
  const lat = ped.lateral * latScale;

  out.id = ped.id;
  out.x = x0 + dx * t - ty * lat;
  out.y = y0 + dy * t + tx * lat;
  out.heading = Math.atan2(dy, dx);
  out.strideDist = distMoved;
  out.jogger = ped.jogger;
  out.idle = ped.stationary && !onCrosswalk;
  out.onCrosswalk = onCrosswalk;
  out.castSeed = ped.castSeed;
  out.outfitSeed = ped.outfitSeed;
  out.scale = ped.scale;
  out.stridePhase = ped.stridePhase;
}

/**
 * Sample all active street pedestrians within `radius` metres of `(focusX, focusY)` at `(simTime, secondsOfDay)`.
 * Uses the 200 m route grid so views over SFO's airfield or terminals do virtually zero work.
 */
export function sampleStreetPedestrians(
  plan: StreetPedestrianPlan,
  simTime: number,
  secondsOfDay: number,
  focusX: number,
  focusY: number,
  radius: number,
  out: SampledPedestrian[],
): number {
  const c0x = Math.floor((focusX - radius) / ROUTE_GRID_CELL);
  const c1x = Math.floor((focusX + radius) / ROUTE_GRID_CELL);
  const c0y = Math.floor((focusY - radius) / ROUTE_GRID_CELL);
  const c1y = Math.floor((focusY + radius) / ROUTE_GRID_CELL);
  const r2 = radius * radius;
  const seen = new Set<number>();
  let count = 0;

  for (let gx = c0x; gx <= c1x; gx += 1) {
    for (let gy = c0y; gy <= c1y; gy += 1) {
      const list = plan.grid.get(`${gx},${gy}`);
      if (!list) continue;
      for (let i = 0; i < list.length; i += 1) {
        const id = list[i];
        if (seen.has(id)) continue;
        seen.add(id);
        const ped = plan.pedestrians[id];
        if (secondsOfDay < ped.activeFrom || secondsOfDay >= ped.activeTo) continue;
        let slot = out[count];
        if (!slot) {
          slot = {
            id: 0,
            x: 0,
            y: 0,
            heading: 0,
            strideDist: 0,
            jogger: false,
            idle: false,
            onCrosswalk: false,
            castSeed: 0,
            outfitSeed: 0,
            scale: 1,
            stridePhase: 0,
          };
          out.push(slot);
        }
        evaluatePedestrian(ped, simTime, slot);
        const dx = slot.x - focusX;
        const dy = slot.y - focusY;
        if (dx * dx + dy * dy <= r2) count += 1;
      }
    }
  }
  return count;
}
