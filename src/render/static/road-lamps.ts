// Keep road lighting in the fitted road coordinates. The emitter, the light on the road and
// the metalwork all use the same site, including the level and the Arrivals cutaway.
import * as THREE from 'three';
import { boxFile, boxOf, boxesOverlap } from '../../shared/convex.ts';
import { curbDecksOf } from '../../shared/curb-decks.ts';
import { polygonGap } from '../../shared/footprint.ts';
import type { Layout, RoadEdge } from '../../shared/layout.ts';
import type { Paving } from '../../shared/paving.ts';
import { pierLanes } from '../../shared/pier-lanes.ts';
import { inColumn, RAIL_WIDTH, viaductColumns } from '../../shared/piers.ts';
import { ELEVATED_FROM, pavedSides, roadWidth, SHOULDER, surfaceHeight } from '../../shared/road-spec.ts';
import { mitredNormal } from '../../shared/strip.ts';
import { MeshBuilder, rgb, type RGB } from '../builder.ts';
import { roadJunctions } from '../road-junctions.ts';
import { mastTop, type SignalSite } from '../road-signal-sites.ts';
import { solidMesh } from './common.ts';
import type { CutAway } from './cut-away.ts';

interface Point {
  x: number;
  y: number;
  h: number;
}

/** The emitting face in map metres and its post on road segment k to k+1 at fraction t. */
export interface RoadLamp extends Point {
  foot: Point;
  edge: number;
  segment: number;
  t: number;
  cut: boolean;
  /** Absolute height of the signal post on which this arm is mounted, when shared. */
  mastTop?: number;
}

export interface RoadLamps {
  mesh: THREE.Mesh;
  sites: RoadLamp[];
}

// Keep the existing mounting height. An 8 ft mast arm is a Caltrans option (Traffic Operations
// Manual, ch. 205 part 1, 205-4). The footprint includes the shell projecting past the emitter.
const HEIGHT = 9;
const ARM = 2.44;
/** The same table gives a standard 12 ft arm on a Type 15 or 21 pole. */
const SIGNAL_ARM = 3.66;
const BASE = 0.095;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

type Obstacle = (ring: number[], foot: Point, edge: RoadEdge) => boolean;
type Clearance = (foot: Point, ring: number[], heading: number, edge: RoadEdge, mount?: number) => boolean;

function clearance(layout: Layout, paving: Paving): Clearance {
  const traffic = pierLanes(layout.roads, true);
  const columns = viaductColumns(layout);
  const walls = [...layout.buildings.buildings, ...layout.terminals.buildings, ...layout.terminals.areas].map((b) => b.poly.outer);
  const boxes = walls.map(boxOf);
  const obstacles: Obstacle[] = walls.map((wall) => (ring) => polygonGap(wall, ring) < 0.1);
  for (const c of columns) {
    const d = Math.hypot(c.halfAlong, c.halfAcross);
    boxes.push([c.x - d, c.y - d, c.x + d, c.y + d]);
    obstacles.push((ring, { h }) => {
      const reach = Math.hypot(ring[2] - ring[0], ring[3] - ring[1]) / 2 + 0.23;
      return c.top > h && inColumn(c, (ring[0] + ring[4]) / 2, (ring[1] + ring[5]) / 2, reach);
    });
  }
  for (const { kind, pts } of layout.rail.lines) {
    const d = RAIL_WIDTH[kind] / 2 + 0.35;
    for (let k = 3; k < pts.length; k += 3) {
      const a = pts[k - 1], b = pts[k + 2];
      const line = [pts[k - 3], pts[k - 2], pts[k], pts[k + 1]];
      const [x0, y0, x1, y1] = boxOf(line);
      boxes.push([x0 - d, y0 - d, x1 + d, y1 + d]);
      obstacles.push((ring, { h }) => Math.max(a, b) + 5 > h && Math.min(a, b) - 2 < h + HEIGHT + 0.5 && polygonGap(line, ring) < d);
    }
  }
  // A signal already has a footing. Only an independent post needs the ground checks below.
  const overheadCount = obstacles.length;
  // Adjacent ramps can have overlapping shoulders. Stay outside the other road's entire
  // paved width and its parapet, including the short end of a merging strip.
  for (const road of layout.roads.edges) {
    if (road.tunnel) continue;
    const d = roadWidth(road) / 2 + 0.25 + BASE + 0.12, p = road.pts;
    for (let i = 3; i < p.length; i += 3) {
      const x = p[i - 3], y = p[i - 2], dx = p[i] - x, dy = p[i + 1] - y;
      boxes.push([Math.min(x, p[i]) - d, Math.min(y, p[i + 1]) - d, Math.max(x, p[i]) + d, Math.max(y, p[i + 1]) + d]);
      obstacles.push((_, f, own) => {
        if (own === road) return false;
        const t = Math.max(0, Math.min(1, ((f.x - x) * dx + (f.y - y) * dy) / (dx * dx + dy * dy || 1)));
        const z = mix(p[i - 1], p[i + 2], t);
        return z > f.h - 1.1 && z < f.h + HEIGHT + 1.6 && (f.x - x - dx * t) ** 2 + (f.y - y - dy * t) ** 2 < d * d;
      });
    }
  }
  for (const { islandPoint, sidewalkPoint, width, z } of curbDecksOf(layout, paving).crosswalks) {
    const [x0, y0, x1, y1] = boxOf([...islandPoint, ...sidewalkPoint]), d = width / 2 + 0.35;
    boxes.push([x0 - d, y0 - d, x1 + d, y1 + d]);
    obstacles.push((_, { h }) => Math.abs(h - z) < 1);
  }
  // Leave the corners clear for signal masts and drivers' sight lines.
  for (const { x, y, z, signal } of layout.roads.nodes) {
    if (!signal) continue;
    boxes.push([x - 13, y - 13, x + 13, y + 13]);
    obstacles.push((_, { h }) => Math.abs(h - z) < 5);
  }
  const nearby = boxFile(boxes);
  return (foot, ring, heading, edge, mount) => {
    const { x, y, h } = foot;
    const middleX = (ring[0] + ring[4]) / 2, middleY = (ring[1] + ring[5]) / 2;
    // Allow room under a deck's cross-beam.
    const top = h + HEIGHT + 0.25;
    if (mount === undefined) {
      if (paving.underside(middleX, middleY, h + 0.8, 1.9) < h + HEIGHT + 1.6) return false;
      if (traffic({ x, y, heading, halfAlong: BASE, halfAcross: BASE, top }, h)) return false;
    } else {
      // Follow the longer arm closely, so a parallel deck beside it is not taken for a roof.
      const u = Math.cos(heading), v = Math.sin(heading);
      for (let d = 0; d < SIGNAL_ARM + 0.6; d += 0.5) {
        if (paving.underside(x + u * d, y + v * d, h + 0.8, 0.65) < h + HEIGHT + 1.6) return false;
      }
      const arm = { x: middleX, y: middleY, heading, halfAlong: SIGNAL_ARM / 2 + 0.35, halfAcross: 0.28, top };
      if (traffic(arm, mount - 0.08)) return false;
    }
    const [x0, y0, x1, y1] = boxOf(ring);
    const bounds = [x0 - 0.2, y0 - 0.2, x1 + 0.2, y1 + 0.2];
    return !nearby(bounds).some((i) => (mount === undefined || i < overheadCount) && boxesOverlap(bounds, boxes[i]) && obstacles[i](ring, foot, edge));
  };
}

/** The sides of the paving are mitred. Offset along the appropriate end's mitre to stay in
 * the same triangle of the ribbon, hence at exactly the road's interpolated surface height. */
function shoulder(e: RoadEdge, k: number, t: number, side: number, sides: ReturnType<typeof pavedSides>): Point | null {
  const joined = side > 0 ? e.joined?.left : e.joined?.right;
  if (joined?.[k] || joined?.[k + 1]) return null;
  const p = e.pts, i = 3 * k;
  const half = roadWidth(e) / 2;
  const widths = side > 0 ? sides?.lefts : sides?.rights;
  const inset = Math.min(0.42, SHOULDER[e.cls] - 0.36);
  const a = (widths?.[k] ?? half) * (1 - t) - (side > 0 ? inset : 0);
  const b = (widths?.[k + 1] ?? half) * t - (side < 0 ? inset : 0);
  if (a < 0 || b < 0) return null;
  const [ax, ay] = mitredNormal(p, 3, k), [bx, by] = mitredNormal(p, 3, k + 1);
  const x = mix(p[i], p[i + 3], t) + side * (a * ax + b * bx);
  const y = mix(p[i + 1], p[i + 4], t) + side * (a * ay + b * by);
  const h = mix(surfaceHeight(p[i + 2]), surfaceHeight(p[i + 5]), t);
  if (h > ELEVATED_FROM) {
    // The concrete barrier follows the smoothed deck, which can cut inside a mitre on a bend.
    const barrier = (j: number) => {
      const from = Math.max(0, j - 3), to = Math.min(p.length - 3, j + 3);
      const dx = p[to] - p[from], dy = p[to + 1] - p[from + 1];
      const s = side * half / (Math.hypot(dx, dy) || 1);
      return [p[j] - s * dy, p[j + 1] + s * dx];
    };
    const [u, v] = barrier(i), [w, z] = barrier(i + 3);
    if (side * ((x - u) * (z - v) - (y - v) * (w - u)) < (BASE + 0.02) * Math.hypot(w - u, z - v)) return null;
  }
  return { x, y, h };
}

function footprint(foot: Point, u: number, v: number, arm: number): number[] {
  const ring: number[] = [];
  for (const [a, b] of [[-0.2, -0.28], [arm + 0.5, -0.28], [arm + 0.5, 0.28], [-0.2, 0.28]]) {
    ring.push(foot.x + u * a - v * b, foot.y + v * a + u * b);
  }
  return ring;
}

/** Share a full-height signal mast. Aim towards the mean of the junction's incoming nodes,
 * including the opposite carriageways of a divided road. Prefer the nearest clear arm, then
 * light the other corners only if the lenses would be far enough apart. */
function signalLamps(layout: Layout, cutAway: CutAway, signals: readonly SignalSite[], clear: Clearance, sites: RoadLamp[]): void {
  const { roads } = layout;
  const centres = new Map<number, { x: number; y: number; n: number }>();
  for (const { link } of signals) {
    const q = centres.get(link.junction) ?? { x: 0, y: 0, n: 0 };
    q.x += roads.nodes[link.to].x;
    q.y += roads.nodes[link.to].y;
    q.n++;
    centres.set(link.junction, q);
  }
  const candidates: { site: RoadLamp; distance: number }[] = [];
  for (const { link, mast } of signals) {
    if (!mast || mast.roadside) continue;
    const { foot, edge, segment } = mast;
    const q = centres.get(link.junction)!;
    const dx = q.x / q.n - foot.x, dy = q.y / q.n - foot.y, distance = Math.hypot(dx, dy);
    if (distance < 1) continue;
    const u = dx / distance, v = dy / distance;
    const x = foot.x + u * SIGNAL_ARM, y = foot.y + v * SIGNAL_ARM, h = foot.h + HEIGHT;
    const ring = footprint(foot, u, v, SIGNAL_ARM);
    const top = mastTop(mast);
    const road = roads.edges[edge];
    if (top > foot.h + 7.5 || !clear(foot, ring, Math.atan2(v, u), road, top)) continue;
    const k = 3 * segment, p = road.pts, a = p[k + 3] - p[k], b = p[k + 4] - p[k + 1];
    const t = Math.min(1, Math.max(0, ((foot.x - p[k]) * a + (foot.y - p[k + 1]) * b) / (a * a + b * b || 1)));
    const cut = !!cutAway.over.segments.get(edge)?.[segment] || cutAway.over.over(ring, h + 0.25);
    candidates.push({ site: { x, y, h, foot, edge, segment, t, cut, mastTop: top }, distance });
  }
  for (const { site } of candidates.sort((a, b) => a.distance - b.distance)) {
    // A short arm on another level does not illuminate this crossing. Keep clear of an
    // independent post through its full height and a neighbouring arm on the same level.
    if (sites.some((q) => {
      const dz = Math.abs(q.h - site.h), d2 = (q.x - site.x) ** 2 + (q.y - site.y) ** 2;
      return q.mastTop === undefined ? dz < HEIGHT && d2 < 8 ** 2 : dz < 4 && d2 < 14 ** 2;
    })) continue;
    sites.push(site);
  }
}

function lampSites(layout: Layout, cutAway: CutAway, paving: Paving, signals: readonly SignalSite[]): RoadLamp[] {
  const clear = clearance(layout, paving);
  const junctions = new Set(roadJunctions(layout.roads).flatMap((patch) => [...patch.edges]));
  const sites: RoadLamp[] = [];
  const { over } = cutAway;
  for (const [edge, e] of layout.roads.edges.entries()) {
    if (e.tunnel || e.cls === 'airside' || e.cls === 'service' || e.cls === 'local' || junctions.has(e)) continue;
    const spacing = e.cls.startsWith('motorway') ? 55 : 42;
    const p = e.pts, sides = pavedSides(e);
    let carried = spacing / 2;
    for (let i = 0; i + 3 < p.length; i += 3) {
      const segment = i / 3;
      const dx = p[i + 3] - p[i], dy = p[i + 4] - p[i + 1], length = Math.hypot(dx, dy);
      if (length < 0.01) continue;
      for (let s = spacing - carried; s <= length; s += spacing) {
        const t = s / length;
        // Prefer one side consistently. Use the other shoulder at merges, or omit a blocked site.
        for (const side of [1, -1]) {
          const foot = shoulder(e, segment, t, side, sides);
          if (!foot) continue;
          const u = side * dy / length, v = -side * dx / length;
          const ring = footprint(foot, u, v, ARM);
          if (!clear(foot, ring, Math.atan2(dy, dx), e)) continue;
          if (sites.some(({ foot: q }) => Math.abs(foot.h - q.h) < HEIGHT && (foot.x - q.x) ** 2 + (foot.y - q.y) ** 2 < 64)) continue;
          const h = foot.h + HEIGHT;
          const cut = !!over.segments.get(edge)?.[segment] || over.over(ring, h + 0.25);
          sites.push({ x: foot.x + u * ARM, y: foot.y + v * ARM, h, foot, edge, segment, t, cut });
          break;
        }
      }
      carried = (carried + length) % spacing;
    }
  }
  signalLamps(layout, cutAway, signals, clear, sites);
  return sites;
}

const STEEL = rgb(0xa4aeb4), COLLAR = rgb(0x505c62), GLASS = rgb(0xffefd5);
const SIDES = 6;
const circle = Array.from({ length: SIDES }, (_, i) => [Math.cos(2 * Math.PI * i / SIDES), Math.sin(2 * Math.PI * i / SIDES)]);

/** Follow the tube round its elbow with shared, smoothly shaded rings. The toothed edge of a
 * light sprite must never be the only thing visible from underneath or in daylight. */
function addLamp(b: MeshBuilder, site: RoadLamp): void {
  const arm = site.mastTop === undefined ? ARM : SIGNAL_ARM;
  const f = site.foot, u = (site.x - f.x) / arm, v = (site.y - f.y) / arm;
  function vertex(a: number, r: number, h: number, nx: number, ny: number, nz: number, c: RGB): number {
    return b.vertex(f.x + u * a - v * r, f.y + v * a + u * r, f.h + h, u * nx - v * ny, v * nx + u * ny, nz, c);
  }
  function join(from: number, to: number): void {
    for (let j = 0; j < SIDES; j++) {
      const next = (j + 1) % SIDES;
      b.quad(from + j, from + next, to + next, to + j);
    }
  }
  let last = -1;
  function tube(along: number, h: number, radius: number, angle: number, colour: RGB): void {
    const start = b.vertexCount;
    const c = Math.cos(angle), s = Math.sin(angle);
    for (const [x, y] of circle) vertex(along + radius * x * c, radius * y, h - radius * x * s, x * c, y, -x * s, colour);
    if (last >= 0) join(last, start);
    last = start;
  }
  if (site.mastTop === undefined) {
    tube(0, -0.025, BASE, 0, COLLAR);
    tube(0, 0.32, BASE, 0, COLLAR);
    tube(0, 0.38, 0.078, 0, STEEL);
  } else {
    // The steel already extends up to mastTop. Seat the narrower riser inside its tip.
    tube(0, site.mastTop - f.h - 0.08, 0.072, 0, STEEL);
  }
  tube(0, 7.75, 0.055, 0, STEEL);
  tube(0.16, 8.4, 0.052, 0.5, STEEL);
  tube(0.62, 8.92, 0.047, 1.05, STEEL);
  tube(1.25, 9.12, 0.043, Math.PI / 2, STEEL);
  tube(arm - 0.22, 9.12, 0.043, Math.PI / 2, STEEL);
  // A compact luminaire with a downward lens, recessed slightly behind the halo's centre.
  const rim = b.vertexCount;
  for (const [x, y] of circle) vertex(arm + 0.45 * x, 0.24 * y, HEIGHT + 0.055, x, y, 0, COLLAR);
  for (const [x, y] of circle) vertex(arm + 0.4 * x, 0.21 * y, HEIGHT + 0.17, x * 0.8, y * 0.8, 0.6, STEEL);
  join(rim, rim + SIDES);
  const lens = b.vertexCount;
  for (const [x, y] of circle) vertex(arm + 0.39 * x, 0.2 * y, HEIGHT + 0.018, 0, 0, -1, GLASS);
  join(lens, rim);
  const top = vertex(arm, 0, HEIGHT + 0.23, 0, 0, 1, STEEL);
  for (let i = 0; i < SIDES; i++) b.tri(rim + SIDES + i, rim + SIDES + (i + 1) % SIDES, top);
  for (let i = 1; i < SIDES - 1; i++) b.tri(lens, lens + i + 1, lens + i);
}

/** One opaque batch for the airport. CutAway shares its vertices, excluding complete lamps. */
export function buildRoadLamps(layout: Layout, cutAway: CutAway, paving: Paving, signals: readonly SignalSite[] = []): RoadLamps {
  return drawRoadLamps(lampMeshes(layout, cutAway, paving, signals), cutAway);
}

export function lampMeshes(layout: Layout, cutAway: CutAway, paving: Paving, signals: readonly SignalSite[]) {
  const sites = lampSites(layout, cutAway, paving, signals);
  const builder = new MeshBuilder();
  for (const site of sites) {
    builder.mark = site.cut ? 1 : 0;
    addLamp(builder, site);
  }
  return { builder, sites };
}

export function drawRoadLamps({ builder, sites }: ReturnType<typeof lampMeshes>, cutAway: CutAway): RoadLamps {
  const mesh = solidMesh(builder, new THREE.MeshLambertMaterial({ vertexColors: true }), 'road-lamps', false);
  cutAway.twin(mesh, builder);
  return { mesh, sites };
}
