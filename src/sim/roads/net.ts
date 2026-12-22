// The road network vehicles drive on: one link per direction of each mapped road, with its lanes
// and the rules for which lane leads where at each junction.

import { angleDiff } from '../../shared/geo.ts';
import type { RoadClass, Roads } from '../../shared/layout.ts';
import { JOIN_REACH, LANE_WIDTH, laneOffset } from '../../shared/road-spec.ts';
import { crosses, shareTurns } from '../behaviour/driving/signals.ts';
import { CONFIG } from '../config.ts';

export { JOIN_REACH };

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
  /**
   * How many lanes of the link after open at the node to the left of the lane that lane `lo` runs
   * into, and to the right of the one that lane `hi` runs into, for that lane alone to be taken
   * into: lanes that no lane of any road runs into, beside one that no other lane runs into. A
   * turning lane begins so, and a road that gains a lane. Nothing where there are none.
   */
  opensLeft: number;
  opensRight: number;
  /** Crossing approaches by receiving lane, where a wide right turn sweeps both lanes. */
  crossing?: Approach[][];
}

/**
 * A lane that leads to where lanes run together into one: on link `link`, whose end is `offset`
 * metres short of that place, with the links driven from it to the lane they share. The lanes
 * that lead to a place are listed each before those that lead into it, which are the entries
 * after it up to `end`: whoever is on one of those is behind whoever is on it, in its own lane.
 */
export interface Approach {
  link: number;
  lane: number;
  offset: number;
  via: number[];
  end: number;
}

/**
 * Which of the lanes that lead to a place is `lane` of the link someone is on, bound through the
 * links `way[1]` to `way[pieces - 1]` on from their own, `way[0]`, to the link the place is on:
 * its place in the list, or -1. One lane may lead to a place by more than one way, of any number
 * of links each.
 */
export function approachOf(approaches: readonly Approach[], lane: number, way: readonly number[], pieces: number): number {
  for (let i = 0; i < approaches.length; i += 1) {
    const a = approaches[i];
    if (a.link !== way[0] || a.lane !== lane || a.via.length !== pieces) continue;
    let same = true;
    for (let k = 1; k < pieces; k += 1) if (a.via[k - 1] !== way[k]) same = false;
    if (same) return i;
  }
  return -1;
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
  /**
   * Every one of its lanes runs straight on into a lane of a link after it, as along a road or at
   * a fork whose branches lie side by side: its lanes lead where they point, and nothing is
   * shared out among its exits.
   */
  pointed: boolean;
  /**
   * For each of its lanes, the lanes that spring from the same lane of a link before it: those of
   * other links out of the same node, where both run on from that link, and those of its own that
   * open at the node beside the lane that one runs into (`Connection.opensLeft`). For their first
   * stretch, up to `until` metres along, the two lie one over the other, and whoever is in either
   * is in both.
   */
  twins: { link: number; lane: number; until: number }[][];
  /**
   * For each of its lanes, how many lanes of the links before it run into it where it begins:
   * more than one where lanes become one.
   */
  runIn: number[];
  /** For each of its lanes, once asked for, the lanes that lead to it: see `RoadNet.approaches`. */
  approaches: (Approach[] | undefined)[];
  /** Links that feed this one. */
  prev: number[];
  /** The link runs up to a signalled junction from outside it: its end is a stop line. */
  signal: boolean;
  /**
   * How far short of the link's end, metres, the line is that a vehicle waits behind when it has
   * to wait at the node there: clear of the lanes of every road that crosses its own at the node,
   * and `HOLD_SHORT` more. Nothing where no road crosses: where its road only carries on, parts or
   * is joined from beside.
   */
  hold: number;
  /** Which junction's signals those are: the node the junction is numbered by, or less than nothing. */
  junction: number;
  /**
   * The lights its stop line is one of, by their number in `RoadNet.lights`, and which of their
   * turns at the green it has; less than nothing where the link has no light.
   */
  lights: number;
  turn: number;
  /** Nothing leads on from the link: it ends where the map does, at a car park's gate (car-parks.ts), or where the map stops drawing the road. */
  exits: boolean;
  /** Nothing leads into the link: it starts where the map does, at a car park's gate, or where the map starts drawing the road. */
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
/** How far from a node, metres, a road is looked at to tell which side of another it comes in on or goes out on. */
const APPROACH = 15;
/** Two links that meet at less than this, radians, run on into each other: neither turns off the other. */
export const RUNS_ON = 0.6;
/** A lane within this much of a lane's width of another's line, across a node, carries on as it. */
const LINED_UP = 0.25;
/** The classes of road on which where lanes run together is counted back along the road: see `RoadNet.carriesOn`. */
const FREEWAY: Partial<Record<RoadClass, boolean>> = { motorway: true, motorway_link: true };
/** A link shorter than this, metres, is the inside of a junction. */
export const JUNCTION_LENGTH = 60;
/** How far back from the edge of the lanes that cross it, metres, the line is that a vehicle waits behind. */
const HOLD_SHORT = 1;
/** The furthest from a node, metres, two lanes that meet there are looked at for lying one over the other. */
const TOGETHER = 150;
/** Two lanes whose lines are nearer than their widths by more than this, metres, lie one over the other. */
const OVERLAP = 0.5;
/** Lanes this far apart in height, metres, are on different levels. */
export const LEVELS_APART = 2;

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
  /**
   * The lights of each junction that has them: its stop lines, by the links that end at them,
   * shared out into the turns they have at the green (`Link.lights`, `Link.turn`).
   */
  readonly lights: number[][][];
  /**
   * For each link, how far along it vehicles may stand at its kerb to load, a curb: where its curb
   * begins (`markCurb`), Infinity where it has none. Whoever chooses a lane knows the curbs as a
   * driver does from the signs, before anyone stands there (lane-choice.ts).
   */
  readonly kerbFrom: number[] = [];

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
          pointed: false,
          twins: [],
          runIn: [],
          approaches: [],
          prev: [],
          // A link that starts inside the junction it ends in is part of the junction, not a way in.
          signal: junction[to] !== -1 && junction[from] !== junction[to],
          hold: 0,
          junction: junction[to],
          lights: -1,
          turn: -1,
          exits: degree[to] === 1,
          enters: degree[from] === 1,
        };
        this.links.push(link);
        this.kerbFrom.push(Infinity);
        this.outOf[from].push(link.id);
      };
      add(false);
      if (e.back > 0) add(true);
    });
    this.connect();
    this.holds(roads);
    this.lights = this.turns();
    // A carriageway can end at a node that other roads also touch, so the ends of the network
    // are told by where a link leads, not by how many roads meet at its last node.
    for (const link of this.links) {
      link.exits = link.next.length === 0;
      link.enters = link.prev.length === 0;
    }
  }

  /**
   * Where the line is at the end of each link that a vehicle waits behind (`Link.hold`). A road
   * that meets the link's at the node crosses it if it neither carries on from it nor lies beside
   * it there, within `RUNS_ON` of either: its lanes, both ways, lie half their width each side of
   * its line, and the link's own line comes to their edge that far back from the node, and further
   * for a road that crosses at a slant.
   */
  private holds(roads: Roads): void {
    const arms: { heading: number; half: number }[][] = Array.from({ length: this.nodeCount }, () => []);
    for (const e of roads.edges) {
      if (e.cls === 'airside') continue;
      const half = ((e.lanes + e.back) * LANE_WIDTH[e.cls]) / 2;
      const n = e.pts.length;
      arms[e.a].push({ heading: Math.atan2(e.pts[4] - e.pts[1], e.pts[3] - e.pts[0]), half });
      arms[e.b].push({ heading: Math.atan2(e.pts[n - 5] - e.pts[n - 2], e.pts[n - 6] - e.pts[n - 3]), half });
    }
    for (const link of this.links) {
      // The way back along the link from the node, to set against the way each road leaves it: the link's own lies beside it.
      const back = link.headOut + Math.PI;
      let hold = 0;
      for (const arm of arms[link.to]) {
        if (!crosses(arm.heading, back, RUNS_ON)) continue;
        hold = Math.max(hold, arm.half / Math.sin(Math.abs(angleDiff(arm.heading, back))) + HOLD_SHORT);
      }
      // Not further back than the link is long: a piece of road a few metres long inside a junction.
      link.hold = Math.min(hold, Math.max(0, link.len - 1));
    }
  }

  /**
   * Share the stop lines of each junction with lights out into turns at the green. No two roads
   * that cross have one turn; those that do not cross, the two ways along one road or two roads
   * that come in side by side, share one. The widest road's turn is the first, which is where the
   * green rests with nobody about (`Signals`).
   */
  private turns(): number[][][] {
    const lines = new Map<number, Link[]>();
    for (const link of this.links) {
      if (!link.signal) continue;
      const at = lines.get(link.junction);
      if (at) at.push(link);
      else lines.set(link.junction, [link]);
    }
    const lights: number[][][] = [];
    for (const links of lines.values()) {
      links.sort((a, b) => b.lanes - a.lanes || a.id - b.id);
      const turns = shareTurns(links.map((link) => link.headOut), RUNS_ON);
      turns.forEach((members, k) => {
        for (const i of members) {
          links[i].lights = lights.length;
          links[i].turn = k;
        }
      });
      lights.push(turns.map((members) => members.map((i) => links[i].id)));
    }
    return lights;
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
        // Sorted so the feeder arriving furthest from the left comes first: by where each comes
        // from, not by which way it points as it arrives, since a slip road runs alongside the
        // road it joins and points the same way.
        const side = new Map(feeders.map((l) => [l.id, this.sideOf(out, 0, out.headIn, l, Math.max(0, l.len - APPROACH))]));
        feeders.sort((p, q) => side.get(p.id)! - side.get(q.id)!);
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
      const side = new Map(outs.map((o) => [o.id, this.sideOf(link, link.len, link.headOut, o, Math.min(o.len, APPROACH))]));
      outs.sort((p, q) => side.get(p.id)! - side.get(q.id)!);
      // How much of the road each exit deserves: its lanes, more for a bigger road, more again
      // for the one that carries straight on. A side street does not get a third of a freeway.
      const weights = outs.map((out) => {
        const turn = Math.abs(angleDiff(out.headIn, link.headOut));
        return out.lanes * CLASS_WEIGHT[out.cls] * (turn < 0.35 ? 2 : 1);
      });
      const total = weights.reduce((sum, w) => sum + w, 0);
      // Where every lane runs straight on into a lane of one of the exits, as at a fork whose
      // branches lie beside each other, each lane leads where it points and nothing is shared out.
      const pointed = this.pointed(link, outs);
      link.pointed = pointed !== null;
      let before = 0;
      outs.forEach((out, index) => {
        // Lanes from the exit's share of the width, left to right. Shares meet inside a lane more
        // often than between two, and then both exits are taken from that lane.
        let lo = Math.min(link.lanes - 1, Math.floor((before / total) * link.lanes + 1e-9));
        before += weights[index];
        let hi = Math.max(lo, Math.min(link.lanes - 1, Math.ceil((before / total) * link.lanes - 1e-9) - 1));
        if (pointed) [lo, hi] = pointed[index];
        const turn = angleDiff(out.headIn, link.headOut);
        // Turn right into the near lane. The whole width of the approach
        // used to count towards this turn, including its straight lanes.
        const near = turn < 0 && crosses(turn, 0, RUNS_ON) && hi === link.lanes - 1 &&
          out.opposing > 0 && into[link.to].some(id => id !== link.id && this.links[id].edge !== out.edge);
        const base = near ? Math.max(0, out.lanes - (hi - lo + 1)) :
          this.pointedAt(link, lo, hi, out) ?? landing.get(key(link.id, out.id)) ?? 0;
        link.next.push({ link: out.id, lo, hi, base, turn, opensLeft: 0, opensRight: 0 });
        out.prev.push(link.id);
      });
    }

    // Inside a divided junction keep the outer lane on the outside
    // round a right turn. Keep the aligned through lanes fed as well.
    for (const out of this.links) {
      if (out.lanes !== 2 || out.opposing || out.prev.length !== 2 || FREEWAY[out.cls]) continue;
      const [a, b] = out.prev.map((id) => this.links[id]);
      if (a.junction < 0 || a.junction !== b.junction) continue;
      if ([a, b].some((l) => l.signal || l.opposing || l.pointed || l.len >= JUNCTION_LENGTH || FREEWAY[l.cls])) continue;
      const first = this.connection(a.id, out.id)!;
      const second = this.connection(b.id, out.id)!;
      const [right, through, turn, straight]: [Link, Link, Connection, Connection] = first.turn < second.turn ? [a, b, first, second] : [b, a, second, first];
      if (right.lanes <= out.lanes || turn.lo !== right.lanes - 1 || turn.base !== 0) continue;
      if (turn.turn >= 0 || !crosses(turn.turn, 0, RUNS_ON) || Math.abs(straight.turn) >= RUNS_ON) continue;
      if (straight.base > 0) {
        // Lane 0 can still turn left. Its aligned continuation also runs straight.
        if (straight.base !== 1 || !straight.lo || this.pointedAt(through, straight.lo - 1, straight.hi, out) !== 0) continue;
        straight.lo -= 1;
        straight.base = 0;
      }
      // Where both receiving lanes run continuously across the
      // junction, share the turning movement with the adjoining lane.
      // At a lane gain or drop, keep it to the outer lane.
      if (through.lanes === out.lanes && straight.lo === 0 && straight.hi === out.lanes - 1) {
        turn.lo -= 1;
        turn.base = 0;
      } else turn.base = out.lanes - 1;

      // A long vehicle sweeps across both lanes before settling into its own. All lanes on a short
      // approach can make this turn (`leadsTo`). Through lanes travelling side by side remain
      // independent of each other.
      const feeds = [[right, turn], [through, straight]] as const;
      for (const [from, c] of feeds) {
        c.crossing = Array.from({ length: out.lanes }, (_, lane) => {
          const list: Approach[] = [];
          for (const [other, move] of feeds) {
            for (let k = 0; k < other.lanes; k += 1) {
              if (from === other && this.landingLane(move, k) !== lane) continue;
              list.push({ link: other.id, lane: k, offset: 0, via: [out.id], end: list.length + 1 });
            }
          }
          return list;
        });
      }
    }

    // The lanes that spring from one lane: see `Link.twins`.
    for (const link of this.links) link.twins = Array.from({ length: link.lanes }, () => []);
    const twin = (a: Link, lane: number, b: Link, other: number): void => {
      if (!a.twins[lane].some((t) => t.link === b.id && t.lane === other)) a.twins[lane].push({ link: b.id, lane: other, until: this.together(a, lane, b, other, true) });
    };
    for (const link of this.links) {
      for (let i = 0; i < link.next.length; i += 1) {
        const p = link.next[i];
        if (Math.abs(p.turn) >= RUNS_ON) continue;
        for (let j = i + 1; j < link.next.length; j += 1) {
          const q = link.next[j];
          if (Math.abs(q.turn) >= RUNS_ON) continue;
          for (let lane = Math.max(p.lo, q.lo); lane <= Math.min(p.hi, q.hi); lane += 1) {
            const a = this.landingLane(p, lane);
            const b = this.landingLane(q, lane);
            twin(this.links[p.link], a, this.links[q.link], b);
            twin(this.links[q.link], b, this.links[p.link], a);
          }
        }
      }
    }

    // The lanes that run into each lane: see `Link.runIn`.
    for (const link of this.links) {
      link.runIn = new Array<number>(link.lanes).fill(0);
      link.approaches = new Array<Approach[] | undefined>(link.lanes).fill(undefined);
    }
    for (const link of this.links) {
      for (const c of link.next) for (let lane = c.lo; lane <= c.hi; lane += 1) this.links[c.link].runIn[this.landingLane(c, lane)] += 1;
    }

    // The lanes that open at a node, to the left or the right of every lane that is run into, and
    // the one lane each may be entered from: see `Connection.opensLeft`. They and the lane beside
    // them spring from that lane, and lie over each other until the new lane is its full width.
    for (const link of this.links) {
      let first = 0;
      while (first < link.lanes && link.runIn[first] === 0) first += 1;
      if (first === link.lanes) continue;
      let last = link.lanes - 1;
      while (link.runIn[last] === 0) last -= 1;
      for (const fromId of link.prev) {
        const from = this.links[fromId];
        const c = this.connection(fromId, link.id)!;
        if (first > 0 && link.runIn[first] === 1 && this.landingLane(c, c.lo) === first) {
          c.opensLeft = first;
          this.sprung(from, c.lo, link, 0, first);
        }
        if (last < link.lanes - 1 && link.runIn[last] === 1 && this.landingLane(c, c.hi) === last) {
          c.opensRight = link.lanes - 1 - last;
          this.sprung(from, c.hi, link, last, link.lanes - 1);
        }
      }
    }
  }

  /** Note lanes `lo` to `hi` of link `b` as springing, each pair of them, from lane `lane` of link `a` (`Link.twins`). */
  private sprung(a: Link, lane: number, b: Link, lo: number, hi: number): void {
    for (let i = lo; i <= hi; i += 1) {
      for (let j = i + 1; j <= hi; j += 1) {
        const until = this.opensOver(a, lane, b, i, j);
        if (until <= 0) continue;
        b.twins[i].push({ link: b.id, lane: j, until });
        b.twins[j].push({ link: b.id, lane: i, until });
      }
    }
  }

  /**
   * A lane's line along link `b` as it is for whoever comes onto it from lane `lane` of link `a`,
   * from the lane's corner with that one on: brought across from there as `LanePath` brings it,
   * taking the link's own end for the line's.
   */
  private entering(a: Link, lane: number, b: Link, into: number): LaneRun {
    const offset = this.offset(b, into);
    const corner = this.corner(a, this.offset(a, lane), b, offset, { x: 0, y: 0 });
    const begin = this.lineParam(b, offset, false, corner.x, corner.y);
    const at = { x: 0, y: 0, z: 0 };
    this.linePoint(b, offset, begin, at);
    const reachIn = Math.max(1, Math.min(Math.max(1, JOIN_REACH - Math.max(0, begin)), b.len - begin));
    return { link: b, offset, begin, end: Infinity, inX: corner.x - at.x, inY: corner.y - at.y, outX: 0, outY: 0, reachIn, reachOut: 1 };
  }

  /**
   * How far along link `b`, metres, two of its lanes lie one over the other for whoever comes onto
   * them from lane `lane` of link `a`: until their lines, each brought across from that lane's end
   * as it is driven, are side by side. No further than the link, or `TOGETHER`.
   */
  private opensOver(a: Link, lane: number, b: Link, one: number, other: number): number {
    const most = Math.min(b.len, TOGETHER);
    const apart = LANE_WIDTH[b.cls] - OVERLAP;
    const p = this.entering(a, lane, b, one);
    const q = this.entering(a, lane, b, other);
    const at = { x: 0, y: 0, z: 0 };
    const to = { x: 0, y: 0, z: 0 };
    for (let d = 0; d < most; d += 1) {
      this.lanePoint(p, d, at);
      this.lanePoint(q, d, to);
      if (Math.hypot(at.x - to.x, at.y - to.y) >= apart) return d;
    }
    return most;
  }

  /**
   * The lanes that lead to lane `lane` of `link` where it begins, for when more than one does:
   * those that run into it there, and those that lead to them along the road, as far back as
   * the merge's `zone` from that place. A road is cut into links wherever anything joins or
   * leaves it, and is one road for all that: back through a node wherever the road carries on
   * through it (`carriesOn`).
   */
  approaches(link: Link, lane: number): readonly Approach[] {
    const known = link.approaches[lane];
    if (known) return known;
    const reach = CONFIG.driving.merge.zone;
    const found: Approach[] = [];
    const back = (to: Link, toLane: number, offset: number, via: number[]): void => {
      for (const fromId of to.prev) {
        const c = this.connection(fromId, to.id);
        const from = this.links[fromId];
        if (!c || (via.length > 1 && !this.carriesOn(from, c))) continue;
        for (let k = c.lo; k <= c.hi; k += 1) {
          if (this.landingLane(c, k) !== toLane) continue;
          const entry: Approach = { link: fromId, lane: k, offset, via, end: 0 };
          found.push(entry);
          if (offset + from.len < reach) back(from, k, offset + from.len, [fromId, ...via]);
          entry.end = found.length;
        }
      }
    };
    back(link, lane, 0, [link.id]);
    link.approaches[lane] = found;
    return found;
  }

  /**
   * How far from a node, metres, a lane of one link and a lane of another lie one over the other:
   * from where both leave it (`after`), or back from where both come to it. Until their lines are
   * side by side, or one is a level above the other; nothing if they are apart at the node, and
   * no further than the shorter of the two links, or `TOGETHER`.
   */
  private together(a: Link, laneA: number, b: Link, laneB: number, after: boolean): number {
    const most = Math.min(a.len, b.len, TOGETHER);
    const apart = (LANE_WIDTH[a.cls] + LANE_WIDTH[b.cls]) / 2 - OVERLAP;
    const p: LanePoint = { x: 0, y: 0, z: 0, heading: 0 };
    const q: LanePoint = { x: 0, y: 0, z: 0, heading: 0 };
    for (let d = 0; d < most; d += 5) {
      this.point(a, after ? d : a.len - d, laneA, p);
      this.point(b, after ? d : b.len - d, laneB, q);
      if (Math.hypot(p.x - q.x, p.y - q.y) >= apart || Math.abs(p.z - q.z) >= LEVELS_APART) return d;
    }
    return most;
  }

  /**
   * The stretch of a link, from how far along it to how far, where one of its lanes has the road
   * to itself: clear of the lanes of other roads that spring from the lane it springs from
   * (`Link.twins`), and of those that run into the lane it runs into.
   */
  ownStretch(link: Link, lane: number): [number, number] {
    let from = 0;
    for (const twin of link.twins[lane]) from = Math.max(from, twin.until);
    let back = 0;
    for (const c of link.next) {
      if (lane < c.lo || lane > c.hi) continue;
      const landed = this.landingLane(c, lane);
      for (const otherId of this.links[c.link].prev) {
        if (otherId === link.id) continue;
        const other = this.links[otherId];
        const oc = this.connection(otherId, c.link);
        if (!oc) continue;
        for (let k = oc.lo; k <= oc.hi; k += 1) if (this.landingLane(oc, k) === landed) back = Math.max(back, this.together(link, lane, other, k, false));
      }
    }
    return [from, link.len - back];
  }

  /**
   * Where the end of a lane of link `a` is across the start of link `b`, counted in `b`'s lanes:
   * 0 on the line of its first lane, 1 on its second, less than nothing to the left of them all.
   */
  private laneAcross(a: Link, lane: number, b: Link): number {
    const n = a.pts.length;
    const i = a.mitre.length - 2;
    const oa = this.offset(a, lane);
    const x = a.pts[n - 3] + a.mitre[i] * oa - b.pts[0];
    const y = a.pts[n - 2] + a.mitre[i + 1] * oa - b.pts[1];
    return (x * b.mitre[0] + y * b.mitre[1] - this.offset(b, 0)) / LANE_WIDTH[b.cls];
  }

  /** Where the start of a lane of link `b` is across the end of link `a`, counted in `a`'s lanes. */
  private laneBack(a: Link, b: Link, lane: number): number {
    const n = a.pts.length;
    const i = a.mitre.length - 2;
    const ob = this.offset(b, lane);
    const x = b.pts[0] + b.mitre[0] * ob - a.pts[n - 3];
    const y = b.pts[1] + b.mitre[1] * ob - a.pts[n - 2];
    return (x * a.mitre[i] + y * a.mitre[i + 1] - this.offset(a, 0)) / LANE_WIDTH[a.cls];
  }

  /**
   * For a link all of whose exits run on from it: the lanes that lead to each, where the lanes
   * tell: every lane of every exit either carries a lane of the link straight on or starts clear
   * of them all, and no lane of the link is left leading nowhere. A branch whose lanes all start
   * to one side springs from the lane on that side. Null where the lanes do not tell, as where a
   * road's branches are each mapped from its middle.
   */
  private pointed(link: Link, outs: readonly Link[]): [number, number][] | null {
    if (!outs.length) return null;
    const led = new Uint8Array(link.lanes);
    const lanes: [number, number][] = [];
    for (const out of outs) {
      if (Math.abs(angleDiff(out.headIn, link.headOut)) >= RUNS_ON) return null;
      let lo = Infinity;
      let hi = -Infinity;
      let side = 0;
      for (let lane = 0; lane < out.lanes; lane += 1) {
        const at = this.laneBack(link, out, lane);
        // Rounded from just below nothing it would be minus nothing: a lane's number is plain 0.
        const nearest = Math.round(at) + 0;
        if (at <= -1 + LINED_UP || at >= link.lanes - LINED_UP) side += at < 0 ? -1 : 1;
        else if (Math.abs(at - nearest) <= LINED_UP && nearest >= 0 && nearest < link.lanes) {
          lo = Math.min(lo, nearest);
          hi = Math.max(hi, nearest);
        } else return null;
      }
      if (lo > hi) lo = hi = side < 0 ? 0 : link.lanes - 1;
      for (let lane = lo; lane <= hi; lane += 1) led[lane] = 1;
      lanes.push([lo, hi]);
    }
    return led.every((l) => l === 1) ? lanes : null;
  }

  /**
   * The lane of link `b` that lane `lo` of link `a` runs into, where `b` runs on from `a` and its
   * lanes `lo` to `hi` each run into a lane of `b` or end clear to one side of them all: then a
   * lane leads to the lane it points at, and the ones that end to the nearest. May be less than
   * nothing or more than `b` has lanes, for lanes that end to the left or the right. Undefined
   * where the lanes do not tell.
   */
  private pointedAt(a: Link, lo: number, hi: number, b: Link): number | undefined {
    if (Math.abs(angleDiff(b.headIn, a.headOut)) >= RUNS_ON) return undefined;
    for (let lane = lo; lane <= hi; lane += 1) {
      const at = this.laneAcross(a, lane, b);
      const clear = at <= -1 + LINED_UP || at >= b.lanes - LINED_UP;
      if (!clear && Math.abs(at - Math.round(at)) > LINED_UP) return undefined;
    }
    return Math.round(this.laneAcross(a, lo, b)) + 0;
  }

  /**
   * Whether the point (`x`, `y`) at a node, on the line of a lane, is on the lanes of one of the
   * roads that run on from `link` there (`after`), or run on into it.
   */
  private carriedOn(link: Link, after: boolean, x: number, y: number): boolean {
    const others = after ? link.next : link.prev;
    for (const other of others) {
      const o = this.links[typeof other === 'number' ? other : other.link];
      if (Math.abs(angleDiff(after ? o.headIn : link.headIn, after ? link.headOut : o.headOut)) >= RUNS_ON) continue;
      const i = after ? 0 : o.pts.length - 3;
      const j = after ? 0 : o.mitre.length - 2;
      const across = (x - o.pts[i]) * o.mitre[j] + (y - o.pts[i + 1]) * o.mitre[j + 1];
      const width = LANE_WIDTH[o.cls];
      if (across >= this.offset(o, 0) - width / 2 - 0.1 && across <= this.offset(o, o.lanes - 1) + width / 2 + 0.1) return true;
    }
    return false;
  }

  /**
   * How far to the right of link `of`, where it is `at` metres along and heading `heading`, the
   * point `along` metres along link `other` lies: less than nothing to its left.
   */
  private sideOf(of: Link, at: number, heading: number, other: Link, along: number): number {
    const here = { x: 0, y: 0, z: 0 };
    const there = { x: 0, y: 0, z: 0 };
    this.linePoint(of, 0, at, here);
    this.linePoint(other, 0, along, there);
    return (there.x - here.x) * Math.sin(heading) - (there.y - here.y) * Math.cos(heading);
  }

  /**
   * Whether to follow the road through this link to the merge ahead.
   * On freeways the lanes that end are signed well before. A short fork
   * at the end of a one-way road may start nearer a merge than a driver
   * can stop in. Look along the same road to its fork when no junction,
   * light or turn intervenes. Both drivers must see the same approaches.
   */
  carriesOn(from: Link, c: Connection): boolean {
    const into = this.links[c.link];
    if (Math.abs(c.turn) >= RUNS_ON) return false;
    if (FREEWAY[from.cls] && FREEWAY[into.cls]) return true;
    return !from.opposing && !into.opposing && from.junction < 0 && into.junction < 0 &&
      !from.signal && !into.signal && !from.hold && !into.hold && from.name === into.name && from.cls === into.cls &&
      from.next.length === 1 && into.prev.length === 1 && into.next.length > 1 && into.len < JUNCTION_LENGTH;
  }

  /** Vehicles may stand at the kerb of link `link` from `from` metres along it on: a curb (`kerbFrom`). */
  markCurb(link: number, from: number): void {
    this.kerbFrom[link] = Math.min(this.kerbFrom[link], Math.max(0, from));
  }

  connection(from: number, to: number): Connection | undefined {
    return this.links[from].next.find((c) => c.link === to);
  }

  /** The connection a lane of a link actually leads into, whatever the route says. */
  leadsTo(link: Link, lane: number, wanted: number | undefined): Connection | undefined {
    let fallback: Connection | undefined;
    let near: Connection | undefined;
    // A link a few metres long is the inside of a junction: from there every lane reaches every
    // exit. Not so a short piece of a road whose lanes each lead somewhere of their own.
    if (wanted !== undefined && link.len < JUNCTION_LENGTH && !link.pointed) {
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

  /**
   * The first and the last of the lanes of the link after that a vehicle in `lane` may be taken
   * into by a connection: the one its lane runs into, and with it those that open beside that one
   * for it alone (`Connection.opensLeft`). A lane to one side of the connection's own counts as
   * the nearest of them, as in `landingLane`.
   */
  entryFirst(connection: Connection, lane: number): number {
    return this.landingLane(connection, lane) - (lane <= connection.lo ? connection.opensLeft : 0);
  }

  entryLast(connection: Connection, lane: number): number {
    return this.landingLane(connection, lane) + (lane >= connection.hi ? connection.opensRight : 0);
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
    } else {
      // A lane that ends at the node, with no lane of any road carrying on where it was, comes
      // across before the node, on its own road; one that begins there, after it. Otherwise as
      // the roads go: across before the node where roads join, and after it where they do not.
      const ends = !this.carriedOn(a, true, ax, ay);
      const begins = !this.carriedOn(b, false, bx, by);
      if (ends !== begins ? ends : b.prev.length > 1) {
        out.x = bx;
        out.y = by;
      } else {
        out.x = ax;
        out.y = ay;
      }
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
   * as the links after `from`. Null when there is none. With `round`, `from` itself may be the
   * goal: the quickest way from its end round to it again, ending with it.
   */
  route(from: number, goal: (link: Link) => boolean, avoid?: (link: Link) => number, round = false): number[] | null {
    const n = this.links.length;
    const need = n + 1;
    if (routeSeen.length < need) {
      routeSeen = new Uint32Array(need);
      routeDone = new Uint32Array(need);
      routeCost = new Float64Array(need);
      routePrev = new Int32Array(need);
      routeStamp = 0;
    }
    routeStamp += 1;
    if (routeStamp === 0xffffffff) {
      routeSeen.fill(0);
      routeDone.fill(0);
      routeStamp = 1;
    }
    const stamp = routeStamp;
    const seen = routeSeen;
    const done = routeDone;
    const cost = routeCost;
    const prev = routePrev;
    routeHeapSize = 0;
    // From the end of `from`: from `from` itself, or, to go round to it again, from a stand-in for
    // its end, with `from` not yet reached.
    const start = round ? n : from;
    seen[start] = stamp;
    cost[start] = 0;
    prev[start] = -1;
    routePush(0, start);
    const links = this.links;
    while (routeHeapSize) {
      const id = routePop();
      if (done[id] === stamp) continue;
      done[id] = stamp;
      const link = links[id === n ? from : id];
      if (id !== start && goal(link)) {
        const path: number[] = [];
        for (let at = id; at !== start && at !== -1; at = prev[at]) path.push(at);
        return path.reverse();
      }
      const baseCost = cost[id];
      const nextList = link.next;
      for (let j = 0; j < nextList.length; j += 1) {
        const c = nextList[j];
        const nextId = c.link;
        if (done[nextId] === stamp) continue;
        const next = links[nextId];
        // Sharp turns cost time; U-turn-like ones are for dead ends only.
        const turn = c.turn < 0 ? -c.turn : c.turn;
        const step = next.len / next.speed + (turn > 2.4 ? 40 : turn > 0.9 ? 6 : 0) + (next.signal ? 8 : 0) + (avoid ? avoid(next) : 0);
        const total = baseCost + step;
        if (seen[nextId] !== stamp || total < cost[nextId]) {
          seen[nextId] = stamp;
          cost[nextId] = total;
          prev[nextId] = id;
          routePush(total, nextId);
        }
      }
    }
    return null;
  }
}

let routeStamp = 0;
let routeSeen = new Uint32Array(0);
let routeDone = new Uint32Array(0);
let routeCost = new Float64Array(0);
let routePrev = new Int32Array(0);
let routeHeapCost = new Float64Array(512);
let routeHeapLink = new Int32Array(512);
let routeHeapSize = 0;

function routePush(c: number, l: number): void {
  if (routeHeapSize === routeHeapCost.length) {
    const nc = new Float64Array(routeHeapSize * 2);
    const nl = new Int32Array(routeHeapSize * 2);
    nc.set(routeHeapCost);
    nl.set(routeHeapLink);
    routeHeapCost = nc;
    routeHeapLink = nl;
  }
  let i = routeHeapSize++;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (routeHeapCost[p] <= c) break;
    routeHeapCost[i] = routeHeapCost[p];
    routeHeapLink[i] = routeHeapLink[p];
    i = p;
  }
  routeHeapCost[i] = c;
  routeHeapLink[i] = l;
}

function routePop(): number {
  const top = routeHeapLink[0];
  routeHeapSize -= 1;
  if (routeHeapSize > 0) {
    const c = routeHeapCost[routeHeapSize];
    const l = routeHeapLink[routeHeapSize];
    let i = 0;
    for (;;) {
      let child = i * 2 + 1;
      if (child >= routeHeapSize) break;
      if (child + 1 < routeHeapSize && routeHeapCost[child + 1] < routeHeapCost[child]) child += 1;
      if (routeHeapCost[child] >= c) break;
      routeHeapCost[i] = routeHeapCost[child];
      routeHeapLink[i] = routeHeapLink[child];
      i = child;
    }
    routeHeapCost[i] = c;
    routeHeapLink[i] = l;
  }
  return top;
}
