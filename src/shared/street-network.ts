// Shared urban street intersection, sidewalk, and crosswalk geometry (pure TypeScript, no Three.js
// or DOM) so road rendering (roads.ts), street trees (street-trees.ts), and live street pedestrians
// (street-pedestrians.ts) all share the exact same crosswalks and sidewalk alignments.

import type { RoadClass, RoadEdge, Roads } from './layout.ts';
import { ELEVATED_FROM, roadWidth } from './road-spec.ts';

/** Ground street classes that carry concrete sidewalks, painted crosswalks, and pedestrians. */
export const URBAN_STREET_CLASSES: ReadonlySet<RoadClass> = new Set(['local', 'tertiary', 'secondary', 'primary']);
/** Sidewalk concrete strip width outside each edge of the paved carriageway (matches roads.ts casing). */
export const SIDEWALK_WIDTH = 1.2;

export interface CrosswalkSpec {
  node: number;
  edge: number;
  x: number;
  y: number;
  z: number;
  /** Unit tangent pointing away from the intersection along the arm. */
  tx: number;
  ty: number;
  /** Unit left normal (-ty, tx). */
  nx: number;
  ny: number;
  /** Half-width of carriageway spanned by the painted bars. */
  halfWidth: number;
  /** Depth of the crosswalk along the road. */
  depth: number;
  /** Continental zebra stripes on signalized/arterial streets; parallel lines on local streets. */
  zebra: boolean;
  /** Paint an incoming approach stop bar behind the crosswalk. */
  stopBar: boolean;
  /** Distance from intersection node along the arm to the crosswalk centre. */
  setback: number;
  /** Left and right sidewalk endpoints connected by this crosswalk. */
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
}

export interface JunctionPad {
  node: number;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface LocalArmPatch {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
}

export interface StreetIntersections {
  crosswalks: CrosswalkSpec[];
  /** Asphalt discs covering local-street ground intersections so curb-gutter edges break cleanly. */
  localJunctions: JunctionPad[];
  /** Short plain-asphalt arm patches covering crossing gutter lines at local intersections. */
  localArmPatches: LocalArmPatch[];
  /** Rounded concrete sidewalk corner discs tucked beneath urban intersections. */
  sidewalkCorners: JunctionPad[];
}

interface ArmInfo {
  edgeIdx: number;
  edge: RoadEdge;
  /** True when the intersection is at edge.a (travel outward goes a -> b); false when at edge.b. */
  fromStart: boolean;
  tx: number;
  ty: number;
  len: number;
  half: number;
}

/** Sample point and unit tangent at distance `dist` along an edge starting from its `a` or `b` end. */
export function pointAlongEdgeEnd(
  e: RoadEdge,
  fromStart: boolean,
  dist: number,
): { x: number; y: number; z: number; tx: number; ty: number } | null {
  const n = e.pts.length / 3;
  if (n < 2) return null;
  let rem = dist;
  if (fromStart) {
    for (let i = 0; i < n - 1; i += 1) {
      const x0 = e.pts[i * 3];
      const y0 = e.pts[i * 3 + 1];
      const z0 = e.pts[i * 3 + 2];
      const x1 = e.pts[(i + 1) * 3];
      const y1 = e.pts[(i + 1) * 3 + 1];
      const z1 = e.pts[(i + 1) * 3 + 2];
      const seg = Math.hypot(x1 - x0, y1 - y0);
      if (seg < 1e-4) continue;
      if (rem <= seg || i === n - 2) {
        const t = Math.max(0, Math.min(1, rem / seg));
        return {
          x: x0 + (x1 - x0) * t,
          y: y0 + (y1 - y0) * t,
          z: z0 + (z1 - z0) * t,
          tx: (x1 - x0) / seg,
          ty: (y1 - y0) / seg,
        };
      }
      rem -= seg;
    }
  } else {
    for (let i = n - 1; i > 0; i -= 1) {
      const x0 = e.pts[i * 3];
      const y0 = e.pts[i * 3 + 1];
      const z0 = e.pts[i * 3 + 2];
      const x1 = e.pts[(i - 1) * 3];
      const y1 = e.pts[(i - 1) * 3 + 1];
      const z1 = e.pts[(i - 1) * 3 + 2];
      const seg = Math.hypot(x1 - x0, y1 - y0);
      if (seg < 1e-4) continue;
      if (rem <= seg || i === 1) {
        const t = Math.max(0, Math.min(1, rem / seg));
        return {
          x: x0 + (x1 - x0) * t,
          y: y0 + (y1 - y0) * t,
          z: z0 + (z1 - z0) * t,
          tx: (x1 - x0) / seg,
          ty: (y1 - y0) / seg,
        };
      }
      rem -= seg;
    }
  }
  return null;
}

function edgeHorizontalLength(e: RoadEdge): number {
  let len = 0;
  for (let i = 3; i < e.pts.length; i += 3) {
    len += Math.hypot(e.pts[i] - e.pts[i - 3], e.pts[i + 1] - e.pts[i - 2]);
  }
  return len;
}

/**
 * Compute painted crosswalk placements, local-street asphalt intersection discs, and rounded
 * sidewalk corner discs across all ground-level urban street junctions in `roads`.
 */
export function streetIntersections(roads: Roads): StreetIntersections {
  const incident = new Map<number, ArmInfo[]>();
  for (let i = 0; i < roads.edges.length; i += 1) {
    const e = roads.edges[i];
    if (e.tunnel) continue;
    const len = edgeHorizontalLength(e);
    if (len < 0.5) continue;
    const half = roadWidth(e) / 2;
    const pA = pointAlongEdgeEnd(e, true, Math.min(2, len * 0.5));
    const pB = pointAlongEdgeEnd(e, false, Math.min(2, len * 0.5));
    if (pA) {
      const list = incident.get(e.a) ?? (incident.set(e.a, []), incident.get(e.a)!);
      list.push({ edgeIdx: i, edge: e, fromStart: true, tx: pA.tx, ty: pA.ty, len, half });
    }
    if (pB) {
      const list = incident.get(e.b) ?? (incident.set(e.b, []), incident.get(e.b)!);
      list.push({ edgeIdx: i, edge: e, fromStart: false, tx: pB.tx, ty: pB.ty, len, half });
    }
  }

  const crosswalks: CrosswalkSpec[] = [];
  const localJunctions: JunctionPad[] = [];
  const localArmPatches: LocalArmPatch[] = [];
  const sidewalkCorners: JunctionPad[] = [];

  for (const [nodeIdx, arms] of incident) {
    const node = roads.nodes[nodeIdx];
    if (!node || arms.length < 3) continue;
    if (node.z > ELEVATED_FROM || node.z < -0.2) continue;
    if (arms.some((a) => a.edge.cls.startsWith('motorway') || a.edge.cls === 'airside' || a.edge.curb)) continue;

    const urbanArms = arms.filter((a) => URBAN_STREET_CLASSES.has(a.edge.cls));
    if (urbanArms.length < 2) continue;

    const hasLocal = arms.some((a) => a.edge.cls === 'local');
    const allPlainOrUrban = arms.every((a) => URBAN_STREET_CLASSES.has(a.edge.cls) || a.edge.cls === 'service');
    if (!allPlainOrUrban) continue;

    const sortedHalves = arms.map((a) => a.half).sort((p, q) => q - p);
    const jRadius = Math.min(sortedHalves[0], sortedHalves[1] + 1.0);

    // Rounded sidewalk apron under every urban surface junction so crossing sidewalks have curved corners.
    sidewalkCorners.push({
      node: nodeIdx,
      x: node.x,
      y: node.y,
      z: 0,
      radius: jRadius + SIDEWALK_WIDTH,
    });

    // Local intersections aren't in junctionDiscs (which skips PLAIN); pave them cleanly so gutter lines stop at corners.
    if (hasLocal) {
      localJunctions.push({
        node: nodeIdx,
        x: node.x,
        y: node.y,
        z: 0,
        radius: jRadius + 0.15,
      });
      for (const arm of urbanArms) {
        let reach = jRadius;
        for (const other of arms) {
          if (other === arm) continue;
          const dot = arm.tx * other.tx + arm.ty * other.ty;
          const sin = Math.abs(arm.tx * other.ty - arm.ty * other.tx);
          if (dot < -0.75 && sin < 0.45) continue;
          if (dot > 0.75) continue;
          const proj = (other.half + arm.half * Math.abs(dot)) / Math.max(0.5, sin);
          reach = Math.max(reach, Math.min(other.half + 3.5, proj));
        }
        const patchLen = Math.min(arm.len * 0.45, reach + 0.35);
        const endPt = pointAlongEdgeEnd(arm.edge, arm.fromStart, patchLen);
        if (endPt && arm.half > 1.0) {
          localArmPatches.push({
            x0: node.x,
            y0: node.y,
            x1: endPt.x,
            y1: endPt.y,
            // Slightly narrower than full carriageway so outer concrete curb lips stay razor-sharp.
            width: Math.max(1.5, arm.half * 2 - 0.55),
          });
        }
      }
    }

    // Place a painted crosswalk on each eligible urban arm that is long enough and clears crossing streets.
    for (const arm of urbanArms) {
      // Skip arms that immediately elevate onto a bridge or drop into a cutting.
      if (arm.edge.pts[2] > ELEVATED_FROM || arm.edge.pts[arm.edge.pts.length - 1] > ELEVATED_FROM) {
        const probe = pointAlongEdgeEnd(arm.edge, arm.fromStart, Math.min(10, arm.len));
        if (!probe || probe.z > 0.2 || probe.z < -0.15) continue;
      }
      // Compute exact clearance past every crossing arm at this junction.
      let crossReach = 0;
      for (const other of arms) {
        if (other === arm) continue;
        const dot = arm.tx * other.tx + arm.ty * other.ty;
        const sin = Math.abs(arm.tx * other.ty - arm.ty * other.tx);
        // Ignore nearly collinear opposing continuation arm (dot < -0.75).
        if (dot < -0.75 && sin < 0.45) continue;
        // Skip acute merge/split arms pointing nearly the same way.
        if (dot > 0.75) continue;
        const proj = (other.half + arm.half * Math.abs(dot)) / Math.max(0.5, sin);
        crossReach = Math.max(crossReach, Math.min(other.half + 5.5, proj));
      }
      if (crossReach < 2.0) continue;

      const isArterial = Boolean(node.signal) || arm.edge.cls !== 'local';
      const depth = isArterial ? 2.6 : 2.2;
      const setback = crossReach + depth * 0.5 + 0.35;
      // Leave ample room so two crosswalks from opposite ends of a short block never touch.
      if (arm.len < setback * 2 + 3.5) continue;

      const pt = pointAlongEdgeEnd(arm.edge, arm.fromStart, setback);
      if (!pt || pt.z > 0.2 || pt.z < -0.15) continue;

      const nx = -pt.ty;
      const ny = pt.tx;
      const halfWidth = Math.max(1.5, arm.half - 0.32);
      const walkOff = arm.half + SIDEWALK_WIDTH * 0.5;
      // Only paint a stop bar if traffic actually approaches this junction along this arm.
      const hasApproach = arm.fromStart ? arm.edge.back > 0 : arm.edge.lanes > 0;
      crosswalks.push({
        node: nodeIdx,
        edge: arm.edgeIdx,
        x: pt.x,
        y: pt.y,
        z: 0,
        tx: pt.tx,
        ty: pt.ty,
        nx,
        ny,
        halfWidth,
        depth,
        zebra: isArterial,
        stopBar: hasApproach && (Boolean(node.signal) || arm.edge.cls === 'local' || arm.edge.cls === 'tertiary'),
        setback,
        leftX: pt.x + nx * walkOff,
        leftY: pt.y + ny * walkOff,
        rightX: pt.x - nx * walkOff,
        rightY: pt.y - ny * walkOff,
      });
    }
  }

  return { crosswalks, localJunctions, localArmPatches, sidewalkCorners };
}
