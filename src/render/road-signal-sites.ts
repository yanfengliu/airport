// Work in the fitted road coordinates. The signal controls a particular incoming link, even when
// its mast stands across a large intersection made of several links.
import { finishBuild } from '../shared/build-steps.ts';
import type { RoadEdge, Roads } from '../shared/layout.ts';
import { pavingOf, pavingPieces, type Paving } from '../shared/paving.ts';
import { inColumn, pierColumns, pierSpots, roadOnDeck, type PierColumn } from '../shared/piers.ts';
import { ELEVATED_FROM, LANE_WIDTH, pavedSides, roadWidth, surfaceHeight } from '../shared/road-spec.ts';
import type { Link, RoadNet } from '../sim/roads/net.ts';
import { roadJunctions } from './road-junctions.ts';

interface Point {
  x: number;
  y: number;
  h: number;
}

interface Section {
  left: Point;
  right: Point;
  segment: number;
}

export interface Mast {
  foot: Point;
  /** Unit vector across the approach to the driver's right. */
  rx: number;
  ry: number;
  /** Offsets leftward from the pole to the overhead heads. */
  heads: number[];
  roadside: boolean;
  /** Height of the lowest edge of the signal housings. */
  bottom: number;
  edge: number;
  segment: number;
}

export interface SignalSite {
  link: Link;
  segment: number;
  line: (Section & { points: Point[] })[];
  mast: Mast | null;
}

/** Top of the steel post, just above its horizontal arm, in map metres. */
export function mastTop(mast: Mast): number {
  return mast.bottom + 0.87 + 0.32;
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const along = (a: Point, b: Point, t: number): Point => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), h: mix(a.h, b.h, t) });

/** Paving edges or the incoming lanes alone, on the same mitres and lifted heights as the road. */
function section(roads: Roads, net: RoadNet, link: Link, at: number, lanes: boolean): Section {
  const edge = roads.edges[link.edge];
  const reverse = link.from === edge.b;
  const half = roadWidth(edge) / 2, sides = pavedSides(edge);
  let k = 0;
  while (k < link.cum.length - 2 && link.cum[k + 1] < at) k += 1;
  const t = (at - link.cum[k]) / (link.cum[k + 1] - link.cum[k] || 1);
  const h = mix(surfaceHeight(link.pts[k * 3 + 2]), surfaceHeight(link.pts[k * 3 + 5]), t);
  const a = reverse ? link.cum.length - 1 - k : k;
  const b = reverse ? a - 1 : a + 1;
  const reach = (s?: number[]): number => s ? mix(s[a], s[b], t) : half;
  let left = -reach(reverse ? sides?.rights : sides?.lefts);
  let right = reach(reverse ? sides?.lefts : sides?.rights);
  if (lanes) {
    const width = LANE_WIDTH[link.cls];
    left = Math.max(left, net.offset(link, 0) - width / 2) + 0.12;
    right = Math.min(right, net.offset(link, link.lanes - 1) + width / 2) - 0.12;
  }
  function point(offset: number): Point {
    const p = { x: 0, y: 0, z: 0 };
    net.linePoint(link, offset, at, p);
    return { x: p.x, y: p.y, h };
  }
  return { left: point(left), right: point(right), segment: Math.min(a, b) };
}

/** The paint lies on the visible pavement, even where two ramps overlap by a few centimetres.
 * Interpolate inside real pavement triangles. Discard levels belonging to a different deck. */
function paintedPoint(p: Point, nearby: number[][]): Point {
  let high = -Infinity;
  for (const a of nearby) {
    const dx = p.x - a[0], dy = p.y - a[1], ux = a[4] - a[0], uy = a[5] - a[1], vx = a[8] - a[0], vy = a[9] - a[1];
    const det = ux * vy - uy * vx;
    const s = (dx * vy - dy * vx) / det, t = (ux * dy - uy * dx) / det;
    if (s < 0 || t < 0 || s + t > 1) continue;
    const h = a[2] + s * (a[6] - a[2]) + t * (a[10] - a[2]);
    if (Math.abs(p.h - h) < 0.2) high = Math.max(high, h);
  }
  if (Number.isFinite(high)) p.h = high;
  return p;
}

/** Keep posts out of neighbouring carriageways, including side roads cutting across a shoulder. */
function inTraffic(roads: Roads, foot: Point): boolean {
  for (const e of roads.edges) {
    const reach = (e.lanes + e.back) * LANE_WIDTH[e.cls] / 2 + 0.19;
    const p = e.pts;
    for (let k = 3; k < p.length; k += 3) {
      const x = p[k - 3], y = p[k - 2];
      if (foot.x < Math.min(x, p[k]) - reach || foot.x > Math.max(x, p[k]) + reach || foot.y < Math.min(y, p[k + 1]) - reach || foot.y > Math.max(y, p[k + 1]) + reach) continue;
      const dx = p[k] - x, dy = p[k + 1] - y;
      const t = Math.min(1, Math.max(0, ((foot.x - x) * dx + (foot.y - y) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.abs(foot.h - mix(p[k - 1], p[k + 2], t)) < 4.5 && Math.hypot(foot.x - x - dx * t, foot.y - y - dy * t) < reach) return true;
    }
  }
  return false;
}

/** California MUTCD 4D.09 suggests 17 ft under an overhead face. The beam must also fit beneath
 * any road above. A raised road carries its own post on the shoulder, a surface street beside it. */
function mount(roads: Roads, paving: Paving, l: Link, across: Section, occupied: Point[], roadside = false): Mast | null {
  const { left, right, segment } = across;
  const width = distance(left, right);
  if (width < 2) return null;
  const rx = (right.x - left.x) / width, ry = (right.y - left.y) / width;
  const ground = right.h >= 0 && right.h <= ELEVATED_FROM;
  const offset = ground ? Math.max(0.65, (l.lanes + l.opposing) * LANE_WIDTH[l.cls] / 2 - width / 2 + 0.65) : -0.19;
  const foot = along(left, right, 1 + offset / width);
  if (ground) foot.h = 0;
  if (occupied.some((q) => distance(foot, q) < 2) || inTraffic(roads, foot)) return null;
  const bottom = Math.max(left.h, right.h) + (roadside ? 2.6 : 5.25);
  const span = width * l.lanes / (l.lanes + l.opposing);
  const lanes = Math.min(4, l.lanes);
  const heads = roadside ? [0] : Array.from({ length: lanes }, (_, i) => (i + 0.5) * span / lanes + offset);
  for (let t = 0; t <= heads[heads.length - 1] + 1; t += 1) {
    if (paving.underside(foot.x - rx * t, foot.y - ry * t, right.h + 1.25, 0.5) < bottom + 1.5) return null;
  }
  return { foot, rx, ry, heads, bottom, roadside, edge: l.edge, segment };
}

/** Check the line from a driver's seat to the middle of the mast for low bridges and their piers. */
function visibleFrom(paving: Paving, columns: readonly PierColumn[], mast: Mast, from: Point): boolean {
  const d = (mast.heads[0] + mast.heads[mast.heads.length - 1]) / 2;
  const height = mast.roadside ? 2.6 : 5.25;
  const end = { x: mast.foot.x - d * mast.rx, y: mast.foot.y - d * mast.ry, h: mast.bottom - height };
  const length = distance(from, end);
  const dx = end.x - from.x, dy = end.y - from.y;
  for (const q of columns) {
    if (q.top > mast.foot.h && inColumn(q, mast.foot.x, mast.foot.y, 0.25)) return false;
    const t = ((q.x - from.x) * dx + (q.y - from.y) * dy) / (length * length);
    if (t <= 0 || t >= 1 || q.top < mix(from.h + 1.45, mast.bottom, t)) continue;
    if (Math.hypot(from.x + t * dx - q.x, from.y + t * dy - q.y) < Math.hypot(q.halfAlong, q.halfAcross)) return false;
  }
  for (let s = 0; s < length; s += 2) {
    const p = along(from, end, s / length);
    if (paving.underside(p.x, p.y, p.h + 1.25, 0.5) < p.h + mix(1.45, height + 1.25, s / length)) return false;
  }
  return true;
}

/** A mast on the receiving street, facing the approaching traffic. Follow the straight path through
 * the junction rather than extending the incoming line across a bend or an unrelated bridge. */
export function signalSites(roads: Roads, net: RoadNet, supports?: readonly PierColumn[]): SignalSite[] {
  return finishBuild(prepareSignals(roads, net, supports));
}

export function* prepareSignals(roads: Roads, net: RoadNet, supports?: readonly PierColumn[]): Generator<void, SignalSite[]> {
  const paving = pavingOf(roads.edges);
  const columns = supports ?? roads.edges.filter(roadOnDeck).flatMap((e) => {
    const width = roadWidth(e);
    return pierSpots(e.pts, width).flatMap((spot) => pierColumns(spot, width));
  });
  const covered = new Set<RoadEdge>();
  const outlets = new Map<RoadEdge, Section>();
  for (const patch of roadJunctions(roads)) {
    for (const e of patch.edges) covered.add(e);
    for (const arm of patch.arms) {
      if (arm.sections[0][0] !== arm.left) continue;
      const [left, right] = arm.sections[1];
      outlets.set(arm.edge, { left: along(arm.left, left, 0.4), right: along(arm.right, right, 0.4), segment: 0 });
    }
  }
  const occupied: Point[] = [], sites: SignalSite[] = [];
  const panels = pavingPieces(roads.edges.filter((e) => !covered.has(e) && !e.tunnel && e.cls !== 'airside')).filter((p) => p.length === 12);
  let batch = 0;
  for (const link of net.links) {
    if (!link.signal || roads.edges[link.edge].tunnel) continue;
    if (++batch % 32 === 0) yield;
    // Keep the downstream edge 1 cm inside its strip to allow for mesh-coordinate rounding.
    const stop = link.len - link.hold - 0.01;
    // An 18-inch stop bar immediately before the driver's line, split at any grade break.
    const start = stop - 0.46;
    const rows = [start, ...link.cum.filter((s) => s > start && s < stop), stop].map((s) => section(roads, net, link, s, true));
    const centre = along(rows[0].left, rows[0].right, 0.5);
    const r = distance(rows[0].left, rows[0].right) / 2 + 1;
    const nearby = panels.filter((p) => Math.min(p[0], p[4], p[8]) <= centre.x + r && Math.max(p[0], p[4], p[8]) >= centre.x - r &&
      Math.min(p[1], p[5], p[9]) <= centre.y + r && Math.max(p[1], p[5], p[9]) >= centre.y - r);
    const n = Math.ceil(r * 2);
    const line = rows.map((row) => ({ ...row, points: Array.from({ length: n + 1 }, (_, i) => paintedPoint(along(row.left, row.right, i / n), nearby)) }));
    const c = Math.cos(link.headOut), s = Math.sin(link.headOut);
    let mast: Mast | null = null;
    let road = link;
    for (let i = 0; i < 6 && !mast; i += 1) {
      const exit = road.next.reduce((best, n) => Math.abs(n.turn) < Math.abs(best.turn) ? n : best, road.next[0]);
      if (!exit || Math.abs(exit.turn) > Math.PI / 4) break;
      road = net.links[exit.link];
      const edge = roads.edges[road.edge];
      if (edge.tunnel) break;
      const outlet = outlets.get(edge);
      if (covered.has(edge) && !outlet) continue;
      for (const at of [2, 5, 9, 14, 19]) {
        if (!outlet && at > road.len - 0.5) continue;
        const cross = outlet ?? section(roads, net, road, at, false);
        const mid = along(cross.left, cross.right, 0.5);
        const dx = mid.x - centre.x, dy = mid.y - centre.y;
        const ahead = c * dx + s * dy;
        if (ahead >= 12.2 && ahead <= 58 && Math.abs(c * dy - s * dx) <= 5 + 0.2 * ahead &&
            (s * (cross.right.x - cross.left.x) - c * (cross.right.y - cross.left.y)) > 0.85 * distance(cross.left, cross.right)) {
          mast = mount(roads, paving, road, cross, occupied);
          if (mast && !visibleFrom(paving, columns, mast, centre)) mast = null;
        }
        if (mast || outlet) break;
      }
      if (road.junction !== link.junction) break;
    }
    // At a fork or T, try the closest receiving street or the opposite curb of the cross street.
    // Under a low bridge a single roadside head fits where an overhead beam cannot.
    if (!mast) {
      const exits = new Set(link.next.map(({ link: id }) => net.links[id]));
      for (const e of exits) if (e.junction === link.junction) for (const next of e.next) exits.add(net.links[next.link]);
      choices: for (const roadside of [false, true]) for (const road of exits) {
        if (roads.edges[road.edge].tunnel || covered.has(roads.edges[road.edge])) continue;
        for (const at of [12, 9, 6, 4, 2, 0.5]) {
          if (at > road.len - 0.25) continue;
          const { left, right, segment } = section(roads, net, road, at, false);
          const cross = c * (left.x - right.x) + s * (left.y - right.y) > 0
            ? { left: right, right: left, segment } : { left, right, segment };
          const target = roadside ? cross.right : along(left, right, 0.5);
          const dx = target.x - centre.x, dy = target.y - centre.y;
          const ahead = c * dx + s * dy;
          if (ahead < 2.5 || Math.abs(s * dx - c * dy) + (roadside ? r : 0) > ahead + 1) continue;
          if (!roadside && (s * (right.x - left.x) - c * (right.y - left.y)) < 0.8 * distance(left, right)) continue;
          mast = mount(roads, paving, road, roadside ? cross : { left, right, segment }, occupied, roadside);
          if (!mast) continue;
          if (roadside) { mast.rx = s; mast.ry = -c; }
          if (visibleFrom(paving, columns, mast, centre)) break choices;
          mast = null;
        }
      }
    }
    if (mast) occupied.push(mast.foot);
    sites.push({ link, segment: line[0].segment, line, mast });
  }
  return sites;
}
