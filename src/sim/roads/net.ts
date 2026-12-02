// The road network vehicles drive on: one link per direction of each mapped road, with its lanes
// and the rules for which lane leads where at each junction.

import { angleDiff } from '../../shared/geo.ts';
import type { RoadClass, Roads } from '../../shared/layout.ts';
import { laneOffset } from '../../shared/road-spec.ts';

/** How lanes of one link feed one of the links after it. */
export interface Connection {
  link: number;
  /** Lanes of the upstream link that may be used to take this connection, inclusive. */
  lo: number;
  hi: number;
  /** Lane on the downstream link reached from upstream lane `lo`; later lanes follow in order. */
  base: number;
  /** Change of heading, radians, positive to the left. */
  turn: number;
}

export interface Link {
  id: number;
  edge: number;
  from: number;
  to: number;
  len: number;
  lanes: number;
  opposing: number;
  cls: RoadClass;
  /** Free-flow speed, m/s. */
  speed: number;
  name: string;
  /** x, y, z triples in the direction of travel. */
  pts: number[];
  cum: number[];
  /**
   * Per vertex, x and y of the point a metre to the right of it on a line that keeps a metre to
   * the right of the road's own, less the vertex: where the two stretches of that line either
   * side of the vertex meet. At the ends, square to the road.
   */
  mitre: number[];
  headIn: number;
  headOut: number;
  next: Connection[];
  /** Links that feed this one. */
  prev: number[];
  /** The link runs up to a signalled junction from outside it: its end is a stop line. */
  signal: boolean;
  /** Which junction's signals those are; every stop line of one junction shares a cycle. */
  junction: number;
  /** The link ends at the edge of the mapped area. */
  exits: boolean;
  /** The link starts at the edge of the mapped area. */
  enters: boolean;
}

export interface LanePoint {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/** A sum of points along a lane, each weighted by the length it stands for: `w` is the length. */
export interface LaneSum {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * A lane's own line along one link, between its corners with the links before and after
 * (`RoadNet.corner`).
 *
 * The line keeps `offset` metres to the right of the road's all the way: round a bend it turns
 * where its two stretches meet, not where the road's does, so it neither jumps nor doubles back
 * there as a line drawn square to each stretch would. It is measured as the road is, in metres
 * along the road's own line, and runs straight on before 0 and beyond the link's length: at a
 * turn the lane's lines along the two links cross short of the node on the inside and past it on
 * the outside, so the lane's line along a link does not begin at 0 and end at the link's length
 * but at `begin` and `end`. Where a corner is not on the line at all, because the lane shifts
 * sideways there, it is `in` or `out` away from the line's end, and the line is brought across to
 * it over the `reachIn` or `reachOut` metres next to it, within `JOIN_REACH` of the node: a lane
 * that shifts across at a node does so there, not all the way along a straight.
 */
export interface LaneRun {
  link: Link;
  offset: number;
  /** Minus infinity where nothing comes before, and infinity where nothing comes after. */
  begin: number;
  end: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
  reachIn: number;
  reachOut: number;
}

/**
 * A lane's line is not let run further out from a bend than this many times its distance from the
 * road's own line: at a bend of more than 120 degrees the meeting of its two stretches is far off.
 */
const MITRE_LIMIT = 2;
/** Two links that meet at more than this, the sine of the angle, make a turn: a lane's lines along them cross near the node. */
const TURN_FROM = 0.5;
/** How far from a node, metres, a lane's line is brought across to its corner there. */
export const JOIN_REACH = 30;
/** A link shorter than this, metres, is the inside of a junction. */
export const JUNCTION_LENGTH = 60;

/** Per vertex of a line of x, y, z triples, the mitre of a line a metre to its right; see `Link.mitre`. */
function mitres(pts: readonly number[]): number[] {
  const n = pts.length / 3;
  // The right-hand normal of each stretch; a stretch of no length takes the one before it.
  const nx: number[] = [];
  const ny: number[] = [];
  for (let k = 0; k + 1 < n; k += 1) {
    const dx = pts[k * 3 + 3] - pts[k * 3];
    const dy = pts[k * 3 + 4] - pts[k * 3 + 1];
    const l = Math.hypot(dx, dy);
    if (l > 1e-6) {
      nx.push(dy / l);
      ny.push(-dx / l);
    } else {
      nx.push(k ? nx[k - 1] : 0);
      ny.push(k ? ny[k - 1] : -1);
    }
  }
  const out: number[] = [nx[0], ny[0]];
  for (let k = 1; k + 1 < n; k += 1) {
    const scale = 1 / Math.max(1 / MITRE_LIMIT, 1 + nx[k - 1] * nx[k] + ny[k - 1] * ny[k]);
    out.push((nx[k - 1] + nx[k]) * scale, (ny[k - 1] + ny[k]) * scale);
  }
  out.push(nx[n - 2], ny[n - 2]);
  return out;
}

/** How much of an approach's width an exit of each class of road claims, lane for lane. */
const CLASS_WEIGHT: Record<RoadClass, number> = { motorway: 4, motorway_link: 3, trunk: 3, primary: 2.5, secondary: 2, tertiary: 1.2, local: 0.5, service: 0.3, airside: 0.3 };

/** Signal heads this close together belong to one junction. */
const JUNCTION_SPAN = 45;
/** A node this close to a signal head is inside that junction. */
const JUNCTION_REACH = 22;

/**
 * Which signalled junction each node belongs to, or -1. A big junction is mapped as several
 * signal nodes, one where each carriageway crosses; they are one junction with one cycle, and
 * the short links between them are inside it.
 */
function signalJunctions(roads: Roads): Int32Array {
  const heads: number[] = [];
  roads.nodes.forEach((n, i) => {
    if (n.signal) heads.push(i);
  });
  const parent = new Map<number, number>(heads.map((h) => [h, h]));
  const find = (i: number): number => {
    let at = i;
    while (parent.get(at) !== at) at = parent.get(at)!;
    return at;
  };
  for (let i = 0; i < heads.length; i += 1) {
    for (let j = i + 1; j < heads.length; j += 1) {
      const a = roads.nodes[heads[i]];
      const b = roads.nodes[heads[j]];
      if (Math.hypot(a.x - b.x, a.y - b.y) <= JUNCTION_SPAN && Math.abs(a.z - b.z) < 3) parent.set(find(heads[i]), find(heads[j]));
    }
  }
  const junction = new Int32Array(roads.nodes.length).fill(-1);
  for (const h of heads) junction[h] = find(h);
  roads.nodes.forEach((n, i) => {
    if (junction[i] !== -1) return;
    for (const h of heads) {
      const s = roads.nodes[h];
      if (Math.hypot(n.x - s.x, n.y - s.y) <= JUNCTION_REACH && Math.abs(n.z - s.z) < 3) {
        junction[i] = junction[h];
        return;
      }
    }
  });
  return junction;
}

export class RoadNet {
  readonly links: Link[] = [];
  readonly nodeCount: number;
  /** Links leaving each node. */
  readonly outOf: number[][];

  constructor(roads: Roads) {
    this.nodeCount = roads.nodes.length;
    this.outOf = Array.from({ length: roads.nodes.length }, () => []);
    const degree = new Int32Array(roads.nodes.length);
    roads.edges.forEach((e) => {
      if (e.cls === 'airside') return;
      degree[e.a] += 1;
      degree[e.b] += 1;
    });
    const junction = signalJunctions(roads);
    roads.edges.forEach((e, edge) => {
      if (e.cls === 'airside') return;
      const add = (reverse: boolean): void => {
        const pts: number[] = [];
        if (reverse) for (let i = e.pts.length - 3; i >= 0; i -= 3) pts.push(e.pts[i], e.pts[i + 1], e.pts[i + 2]);
        else pts.push(...e.pts);
        const cum = [0];
        for (let i = 3; i < pts.length; i += 3) cum.push(cum[cum.length - 1] + Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]));
        const n = pts.length;
        const from = reverse ? e.b : e.a;
        const to = reverse ? e.a : e.b;
        const link: Link = {
          id: this.links.length,
          edge,
          from,
          to,
          len: cum[cum.length - 1],
          lanes: reverse ? e.back : e.lanes,
          opposing: reverse ? e.lanes : e.back,
          cls: e.cls,
          speed: e.speed,
          name: e.name ?? '',
          pts,
          cum,
          mitre: mitres(pts),
          headIn: Math.atan2(pts[4] - pts[1], pts[3] - pts[0]),
          headOut: Math.atan2(pts[n - 2] - pts[n - 5], pts[n - 3] - pts[n - 6]),
          next: [],
          prev: [],
          // A link that starts inside the junction it ends in is part of the junction, not a way in.
          signal: junction[to] !== -1 && junction[from] !== junction[to],
          junction: junction[to],
          exits: degree[to] === 1,
          enters: degree[from] === 1,
        };
        this.links.push(link);
        this.outOf[from].push(link.id);
      };
      add(false);
      if (e.back > 0) add(true);
    });
    this.connect();
    // A carriageway can end at a node that other roads also touch, so the ends of the network
    // are told by where a link leads, not by how many roads meet at its last node.
    for (const link of this.links) {
      link.exits = link.next.length === 0;
      link.enters = link.prev.length === 0;
    }
  }

  /** Work out, at every junction, which lanes lead into which lanes. */
  private connect(): void {
    const into: number[][] = Array.from({ length: this.nodeCount }, () => []);
    for (const link of this.links) into[link.to].push(link.id);

    // Where each incoming link lands on each outgoing link: left-hand arrivals take the left lanes.
    const landing = new Map<number, number>();
    const key = (from: number, to: number): number => from * 65536 + to;
    for (let node = 0; node < this.nodeCount; node += 1) {
      for (const outId of this.outOf[node]) {
        const out = this.links[outId];
        const feeders = into[node].map((id) => this.links[id]).filter((l) => !(l.edge === out.edge && l.id !== out.id));
        // Sorted so the feeder arriving furthest from the left comes first.
        feeders.sort((p, q) => angleDiff(out.headIn, q.headOut) - angleDiff(out.headIn, p.headOut));
        feeders.forEach((feeder, index) => {
          const width = Math.min(out.lanes, feeder.lanes);
          let base = 0;
          if (feeders.length > 1) {
            const position = index / (feeders.length - 1);
            base = Math.round(position * (out.lanes - width));
          }
          landing.set(key(feeder.id, out.id), base);
        });
      }
    }

    for (const link of this.links) {
      const outs = this.outOf[link.to].map((id) => this.links[id]).filter((o) => o.edge !== link.edge);
      // Leftmost exit first. The link's lanes are shared out among its exits in proportion to
      // their own lanes, with no lane left leading nowhere: where there are more lanes than the
      // exit has, the outer ones run together as they cross the junction.
      outs.sort((p, q) => angleDiff(q.headIn, link.headOut) - angleDiff(p.headIn, link.headOut));
      // How much of the road each exit deserves: its lanes, more for a bigger road, more again
      // for the one that carries straight on. A side street does not get a third of a freeway.
      const weights = outs.map((out) => {
        const turn = Math.abs(angleDiff(out.headIn, link.headOut));
        return out.lanes * CLASS_WEIGHT[out.cls] * (turn < 0.35 ? 2 : 1);
      });
      const total = weights.reduce((sum, w) => sum + w, 0);
      let before = 0;
      outs.forEach((out, index) => {
        // Lanes from the exit's share of the width, left to right. Shares meet inside a lane more
        // often than between two, and then both exits are taken from that lane.
        const lo = Math.min(link.lanes - 1, Math.floor((before / total) * link.lanes + 1e-9));
        before += weights[index];
        const hi = Math.max(lo, Math.min(link.lanes - 1, Math.ceil((before / total) * link.lanes - 1e-9) - 1));
        link.next.push({ link: out.id, lo, hi, base: landing.get(key(link.id, out.id)) ?? 0, turn: angleDiff(out.headIn, link.headOut) });
        out.prev.push(link.id);
      });
    }
  }

  connection(from: number, to: number): Connection | undefined {
    return this.links[from].next.find((c) => c.link === to);
  }

  /** The connection a lane of a link actually leads into, whatever the route says. */
  leadsTo(link: Link, lane: number, wanted: number | undefined): Connection | undefined {
    let fallback: Connection | undefined;
    let near: Connection | undefined;
    // A link a few metres long is the inside of a junction: from there every lane reaches every exit.
    if (wanted !== undefined && link.len < JUNCTION_LENGTH) {
      const direct = this.connection(link.id, wanted);
      if (direct) return direct;
    }
    for (const c of link.next) {
      // One lane out is near enough: the driver cuts across as the junction opens.
      if (c.link === wanted && lane >= c.lo - 1 && lane <= c.hi + 1) near = c;
      if (lane < c.lo || lane > c.hi) continue;
      if (c.link === wanted) return c;
      fallback ??= c;
    }
    return near ?? fallback;
  }

  /** The lane reached on the next link from `lane` of this one. */
  landingLane(connection: Connection, lane: number): number {
    const next = this.links[connection.link];
    const clamped = Math.max(connection.lo, Math.min(connection.hi, lane));
    return Math.max(0, Math.min(next.lanes - 1, connection.base + clamped - connection.lo));
  }

  /** Position of a point `s` metres along a link, in a lane (which may be fractional mid-change). */
  point(link: Link, s: number, lane: number, out: LanePoint): LanePoint {
    const d = Math.max(0, Math.min(link.len, s));
    const cum = link.cum;
    let lo = 0;
    let hi = cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid - 1;
    }
    const span = cum[lo + 1] - cum[lo] || 1;
    const t = (d - cum[lo]) / span;
    const i = lo * 3;
    const x0 = link.pts[i];
    const y0 = link.pts[i + 1];
    const x1 = link.pts[i + 3];
    const y1 = link.pts[i + 4];
    const heading = Math.atan2(y1 - y0, x1 - x0);
    const offset = laneOffset(link.cls, link.lanes, link.opposing, lane);
    // To the right of the direction of travel.
    out.x = x0 + (x1 - x0) * t + Math.sin(heading) * offset;
    out.y = y0 + (y1 - y0) * t - Math.cos(heading) * offset;
    out.z = link.pts[i + 2] + (link.pts[i + 5] - link.pts[i + 2]) * t;
    out.heading = heading;
    return out;
  }

  /** How far to the right of a link's own line one of its lanes runs; the lane may be fractional. */
  offset(link: Link, lane: number): number {
    return laneOffset(link.cls, link.lanes, link.opposing, lane);
  }

  /**
   * Where a lane's line along link `a`, `oa` metres to the right of the road's, meets the line it
   * carries on along link `b`, `ob` to the right of that: the corner of the lane at the node
   * between them.
   *
   * At a turn the two lines cross, short of the node on the inside of the turn and past it on the
   * outside, and the corner is where they cross. Where the road runs on nearly straight they run
   * side by side, apart by however much the two links' own lines disagree about where the lane
   * is: every road is mapped as a line down its middle, so where one forks, each branch's line
   * starts from the middle of the whole road, not from the lanes that lead into it. There the
   * lane is where it was, and the link after is brought across to it; unless roads join there,
   * when it is where it will be, and each road joining is brought across to its lanes of the road
   * they make. A road that doubles back meets its other side half way.
   */
  corner(a: Link, oa: number, b: Link, ob: number, out: { x: number; y: number }): { x: number; y: number } {
    const n = a.pts.length;
    const ia = a.mitre.length - 2;
    // Where each line would end, square to its own road, at the node.
    const ax = a.pts[n - 3] + a.mitre[ia] * oa;
    const ay = a.pts[n - 2] + a.mitre[ia + 1] * oa;
    const bx = b.pts[0] + b.mitre[0] * ob;
    const by = b.pts[1] + b.mitre[1] * ob;
    // The directions of travel: the right-hand normals turned back a quarter turn.
    const dax = -a.mitre[ia + 1];
    const day = a.mitre[ia];
    const dbx = -b.mitre[1];
    const dby = b.mitre[0];
    const cross = dax * dby - day * dbx;
    const dot = dax * dbx + day * dby;
    if (Math.abs(cross) >= TURN_FROM && dot > -0.87) {
      // Along a's line from its end to where it crosses b's, held to a few lane widths.
      const reach = MITRE_LIMIT * Math.max(3, Math.abs(oa), Math.abs(ob));
      const along = Math.max(-reach, Math.min(reach, ((bx - ax) * dby - (by - ay) * dbx) / cross));
      out.x = ax + dax * along;
      out.y = ay + day * along;
    } else if (dot <= 0) {
      out.x = (ax + bx) / 2;
      out.y = (ay + by) / 2;
    } else if (b.prev.length > 1) {
      out.x = bx;
      out.y = by;
    } else {
      out.x = ax;
      out.y = ay;
    }
    return out;
  }

  /**
   * A lane's line where it is one straight piece and nothing pulls on it: from `from` to `to`
   * metres along a link, if that stretch lies on one straight of the road and clear of both
   * ends' `JOIN_REACH`. Gives the point `ahead` metres on the ground beyond the line's point `at`
   * metres along the link, and the way the line runs there, and true; or false, when the stretch
   * is not so simple and `laneSum` has to be asked. On the ground, since a metre of a road's own
   * line is not a metre of a lane's beside a bend, where the lane's line is the shorter or the
   * longer of the two.
   */
  straight(link: Link, from: number, to: number, at: number, ahead: number, offset: number, out: LanePoint): boolean {
    const reach = Math.min(JOIN_REACH, link.len);
    if (from < reach || to > link.len - reach) return false;
    const cum = link.cum;
    let k = 0;
    let hi = cum.length - 2;
    while (k < hi) {
      const mid = (k + hi + 1) >> 1;
      if (cum[mid] <= from) k = mid;
      else hi = mid - 1;
    }
    if (to > cum[k + 1]) return false;
    const pts = link.pts;
    const mitre = link.mitre;
    const i = k * 3;
    const j = k * 2;
    const run = cum[k + 1] - cum[k] || 1;
    const t = (at - cum[k]) / run;
    const x0 = pts[i] + mitre[j] * offset;
    const y0 = pts[i + 1] + mitre[j + 1] * offset;
    const dx = pts[i + 3] + mitre[j + 2] * offset - x0;
    const dy = pts[i + 4] + mitre[j + 3] * offset - y0;
    const on = ahead / (Math.hypot(dx, dy) || 1);
    out.x = x0 + dx * (t + on);
    out.y = y0 + dy * (t + on);
    out.z = pts[i + 2] + (pts[i + 5] - pts[i + 2]) * (t + ahead / run);
    out.heading = Math.atan2(dy, dx);
    return true;
  }

  /**
   * The point of a lane's line, `offset` metres right of a link's own, `at` metres along the
   * link: the line alone, as it is before any corner draws it across. Before 0 and beyond the
   * link's length it runs straight on.
   */
  linePoint(link: Link, offset: number, at: number, out: { x: number; y: number; z: number }): void {
    const cum = link.cum;
    const pts = link.pts;
    const mitre = link.mitre;
    let k = 0;
    let hi = cum.length - 2;
    while (k < hi) {
      const mid = (k + hi + 1) >> 1;
      if (cum[mid] <= at) k = mid;
      else hi = mid - 1;
    }
    const t = (at - cum[k]) / (cum[k + 1] - cum[k] || 1);
    const i = k * 3;
    const j = k * 2;
    const x0 = pts[i] + mitre[j] * offset;
    const y0 = pts[i + 1] + mitre[j + 1] * offset;
    out.x = x0 + (pts[i + 3] + mitre[j + 2] * offset - x0) * t;
    out.y = y0 + (pts[i + 4] + mitre[j + 3] * offset - y0) * t;
    out.z = pts[i + 2] + (pts[i + 5] - pts[i + 2]) * Math.max(0, Math.min(1, t));
  }

  /**
   * How far along a link, in metres along its own line, a point lies beside a lane's line: on the
   * line's first straight carried on backwards (`atEnd` false) or its last carried on forwards.
   * That is where the lane's line begins or ends, when the point is its corner with the next link.
   */
  lineParam(link: Link, offset: number, atEnd: boolean, x: number, y: number): number {
    const cum = link.cum;
    const pts = link.pts;
    const mitre = link.mitre;
    const k = atEnd ? cum.length - 2 : 0;
    const i = k * 3;
    const j = k * 2;
    const x0 = pts[i] + mitre[j] * offset;
    const y0 = pts[i + 1] + mitre[j + 1] * offset;
    const dx = pts[i + 3] + mitre[j + 2] * offset - x0;
    const dy = pts[i + 4] + mitre[j + 3] * offset - y0;
    const l2 = dx * dx + dy * dy;
    // A lane on the inside of a bend so sharp that its line has no length there: at the node itself.
    if (l2 < 1e-6) return atEnd ? link.len : 0;
    return cum[k] + (((x - x0) * dx + (y - y0) * dy) / l2) * (cum[k + 1] - cum[k]);
  }

  /** The point of a lane's line `at` metres along its link: what `laneSum` adds up, at one place. */
  lanePoint(run: LaneRun, at: number, out: { x: number; y: number; z: number }): void {
    this.linePoint(run.link, run.offset, at, out);
    const pullIn = Math.max(0, Math.min(1, 1 - (at - run.begin) / run.reachIn));
    const pullOut = Math.max(0, Math.min(1, 1 - (run.end - at) / run.reachOut));
    out.x += run.inX * pullIn + run.outX * pullOut;
    out.y += run.inY * pullIn + run.outY * pullOut;
  }

  /**
   * Add to `sum` the points of a lane's line from `from` to `to` metres along its link, each
   * weighted by the length it stands for: divided by `sum.w` afterwards, the middle of that
   * stretch of the lane.
   */
  laneSum(run: LaneRun, from: number, to: number, sum: LaneSum): void {
    const link = run.link;
    const offset = run.offset;
    const cum = link.cum;
    const pts = link.pts;
    const mitre = link.mitre;
    const last = cum.length - 2;
    // Where each end's pull on the line stops.
    const inEnds = run.begin + run.reachIn;
    const outBegins = run.end - run.reachOut;
    let k = 0;
    let hi = last;
    while (k < hi) {
      const mid = (k + hi + 1) >> 1;
      if (cum[mid] <= from) k = mid;
      else hi = mid - 1;
    }
    let a = from;
    while (a < to) {
      // One piece at a time, each straight: up to the next vertex, or to where an end's pull stops.
      const vertex = k === last ? Infinity : cum[k + 1];
      let b = Math.min(to, vertex);
      if (a < inEnds && inEnds < b) b = inEnds;
      if (a < outBegins && outBegins < b) b = outBegins;
      if (b > a) {
        const at = (a + b) / 2;
        const t = (at - cum[k]) / (cum[k + 1] - cum[k] || 1);
        const i = k * 3;
        const j = k * 2;
        const x0 = pts[i] + mitre[j] * offset;
        const y0 = pts[i + 1] + mitre[j + 1] * offset;
        const pullIn = Math.max(0, Math.min(1, 1 - (at - run.begin) / run.reachIn));
        const pullOut = Math.max(0, Math.min(1, 1 - (run.end - at) / run.reachOut));
        const w = b - a;
        sum.x += (x0 + (pts[i + 3] + mitre[j + 2] * offset - x0) * t + run.inX * pullIn + run.outX * pullOut) * w;
        sum.y += (y0 + (pts[i + 4] + mitre[j + 3] * offset - y0) * t + run.inY * pullIn + run.outY * pullOut) * w;
        sum.z += (pts[i + 2] + (pts[i + 5] - pts[i + 2]) * Math.max(0, Math.min(1, t))) * w;
        sum.w += w;
      }
      a = b;
      if (b >= vertex) k += 1;
    }
  }

  /**
   * Quickest route by free-flow time from the end of `from` to a link accepted by `goal`,
   * as the links after `from`. Null when there is none.
   */
  route(from: number, goal: (link: Link) => boolean, avoid?: (link: Link) => number): number[] | null {
    const n = this.links.length;
    const cost = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const done = new Uint8Array(n);
    const heapCost: number[] = [];
    const heapLink: number[] = [];
    const push = (c: number, l: number): void => {
      let i = heapCost.length;
      heapCost.push(c);
      heapLink.push(l);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapCost[p] <= c) break;
        heapCost[i] = heapCost[p];
        heapLink[i] = heapLink[p];
        i = p;
      }
      heapCost[i] = c;
      heapLink[i] = l;
    };
    const pop = (): number => {
      const top = heapLink[0];
      const c = heapCost.pop()!;
      const l = heapLink.pop()!;
      const size = heapCost.length;
      if (size) {
        let i = 0;
        for (;;) {
          let child = i * 2 + 1;
          if (child >= size) break;
          if (child + 1 < size && heapCost[child + 1] < heapCost[child]) child += 1;
          if (heapCost[child] >= c) break;
          heapCost[i] = heapCost[child];
          heapLink[i] = heapLink[child];
          i = child;
        }
        heapCost[i] = c;
        heapLink[i] = l;
      }
      return top;
    };
    cost[from] = 0;
    push(0, from);
    while (heapLink.length) {
      const id = pop();
      if (done[id]) continue;
      done[id] = 1;
      const link = this.links[id];
      if (id !== from && goal(link)) {
        const path: number[] = [];
        for (let at = id; at !== from && at !== -1; at = prev[at]) path.push(at);
        return path.reverse();
      }
      for (const c of link.next) {
        const next = this.links[c.link];
        // Sharp turns cost time; U-turn-like ones are for dead ends only.
        const turn = Math.abs(c.turn);
        const step = next.len / next.speed + (turn > 2.4 ? 40 : turn > 0.9 ? 6 : 0) + (next.signal ? 8 : 0) + (avoid ? avoid(next) : 0);
        const total = cost[id] + step;
        if (total < cost[c.link]) {
          cost[c.link] = total;
          prev[c.link] = id;
          push(total, c.link);
        }
      }
    }
    return null;
  }
}
