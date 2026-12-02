// Where the lanes of the one-way roads lie, given the lines the map draws them as.
//
// The map draws each road as one line and says how many lanes it has. Laid evenly either side of
// that line, the lanes come out wrong in three ways, each put right here before anything is drawn
// or driven:
//
// - Where a slip road joins a one-way road or leaves it, the map brings the slip road's line in to
//   the middle of the road, so its lanes would lie across that road's for a couple of hundred
//   metres. It is kept alongside instead: no nearer than their lanes lie side by side.
// - Where a one-way road gains or loses lanes, its line is drawn through all the same, so every
//   lane would step sideways by half the difference. The lanes that carry on run straight instead:
//   the road is the wider or the narrower on the side the slip road is on, or on its right where
//   there is none, and its line steps sideways at the node by half the difference. Which of the
//   two pieces the map has in the wrong place there it does not say, so each is moved by half the
//   step at the node and by less and less further from it.
// - Where the two roads that join have more lanes between them than the road they join, a lane of
//   each runs together: the slip road's line comes in over the main road's outer lane through the
//   last `SPREAD` metres, so that at the node its outer edge is the outer edge of the road after.
//   Never over more than that one lane, which a lane would have to cross to reach the next: where
//   two lanes or more are too many, the rest of them end on the slip road. Likewise where a road
//   parts into two with more lanes between them than it has: a lane of each springs from one lane,
//   and the two lines part over as far.
// - The two sides of a divided road are often mapped nearer each other than their lanes are wide.
//   They are moved apart, each by half of what is wanting, with a median left between them.
// - A slip road's height is the map build's own guess: down from a bridge at an even slope to the
//   node where it joins, so that beside the road it joins it would still be a metre or two above
//   it. Lanes that lie side by side with nothing between them are one surface: the slip road is
//   brought to the other road's height wherever the two lie so, and the difference is eased away
//   back along it, as far back from the node as that can be done without making it steeper than
//   the build makes a ramp. Where it cannot, the two are side by side at two heights, and are not
//   painted as one.
//
// Only one-way roads are moved, sideways, and up or down only as above; a road with nothing too
// near it and the same lanes all the way is left exactly as mapped. The nodes stay where they are:
// a road that has been moved ends beside its node, as a slip road ends beside the road it joins.

import type { RoadClass, RoadEdge, Roads } from './layout.ts';
import { LANE_WIDTH, SHOULDER } from './road-spec.ts';

/** Roads that meet at less than this, radians, run on together: one joins the other, or leaves it. */
const SHALLOW = 0.6;
/** Left between the lanes of two roads that run opposite ways, metres. */
export const MEDIAN = 3;
/** Roads within this much of each other's height, metres, are side by side; from `CLEAR` apart, one passes over the other. */
const LEVEL = 4.5;
const CLEAR = 6;
/** The cosine of the most two roads' directions may differ by and still run alongside. */
const ALONGSIDE = 0.9;
/** A line being moved has a point at least this often, metres, so that it can follow the road it is moved away from. */
const SPACING = 15;
/** How far apart, metres, two lines are looked at for running too near. */
const REACH = 40;
/** Two roads that share an end may be this far past each other's end, metres, and still be side by side there. */
const END_REACH = 3;
/** How far along a road, metres either side of a node where its lanes step sideways, the step is made up. */
const SPREAD = 150;
/** How far from the node two roads share, metres, the side one is on of the other is looked for. */
const SIDE_REACH = 60;
/** Two roads this near to as far apart as their lanes lie side by side, metres, lie against each other. */
const AGAINST = 0.5;
/** A road wider than the one it meets by less than this, metres, is not tapered to it. */
const LEAST_TAPER = 0.2;
/** Times the roads are moved apart: a road pushed off one neighbour may land on another. */
const PASSES = 6;
/** Two roads whose lanes lie side by side are one surface if they are within this of each other's height, metres. */
export const ONE_SURFACE = 0.15;
/** The steepest a road is made in bringing it to another's height, unless the map has it steeper there: the steepest ramp the map build makes. */
export const STEEPEST = 0.055;
/** Times the heights are settled: a road brought to another's height may have a third brought to its own. */
const HEIGHT_PASSES = 6;
/** Classes left alone: car-park aisles and the ramps of the garages wind round each other. */
const LEFT_ALONE = new Set<RoadClass>(['service', 'airside']);
/** Which of two roads of equal width is the main one. */
const CLASS_RANK: Record<RoadClass, number> = { motorway: 8, trunk: 7, primary: 6, secondary: 5, tertiary: 4, local: 3, motorway_link: 2, service: 1, airside: 0 };

interface Line {
  edge: RoadEdge;
  /** x, y, z triples: the edge's own to begin with, then a copy once anything is moved. */
  pts: number[];
  /** Moved, or to be moved: one-way and of a class that is fitted. */
  fitted: boolean;
  /** Half the width of its lanes. */
  half: number;
  rank: number;
  changed: boolean;
  /** Its heights are not the map's any more. */
  lifted: boolean;
}

/** The width of a road's lanes, all of them. */
function lanesWidth(e: RoadEdge): number {
  return (e.lanes + e.back) * LANE_WIDTH[e.cls];
}

/** The unit direction of a line of triples at its start (`end` false) or its end, skipping points on top of each other. */
function directionAt(pts: readonly number[], end: boolean): [number, number] {
  const n = pts.length / 3;
  for (let k = 1; k < n; k += 1) {
    const i = end ? (n - 1 - k) * 3 : k * 3;
    const j = end ? (n - 1) * 3 : 0;
    const dx = end ? pts[j] - pts[i] : pts[i] - pts[j];
    const dy = end ? pts[j + 1] - pts[i + 1] : pts[i + 1] - pts[j + 1];
    const l = Math.hypot(dx, dy);
    if (l > 1e-6) return [dx / l, dy / l];
  }
  return [1, 0];
}

/** The point of a line `d` metres along it from its start (`fromEnd` false) or back from its end. */
function pointAlong(pts: readonly number[], d: number, fromEnd: boolean): [number, number] {
  const n = pts.length / 3;
  let left = d;
  for (let k = 0; k + 1 < n; k += 1) {
    const i = (fromEnd ? n - 1 - k : k) * 3;
    const j = (fromEnd ? n - 2 - k : k + 1) * 3;
    const l = Math.hypot(pts[j] - pts[i], pts[j + 1] - pts[i + 1]);
    if (left <= l || k + 2 === n) {
      const t = l > 1e-9 ? Math.min(1, left / l) : 0;
      return [pts[i] + (pts[j] - pts[i]) * t, pts[i + 1] + (pts[j + 1] - pts[i + 1]) * t];
    }
    left -= l;
  }
  return [pts[0], pts[1]];
}

/** Which fitted lines run into each node and out of it, and which nodes some other road touches as well. */
function meetings(lines: readonly Line[], nodeCount: number): { into: number[][]; outOf: number[][]; others: Uint8Array } {
  const into: number[][] = Array.from({ length: nodeCount }, () => []);
  const outOf: number[][] = Array.from({ length: nodeCount }, () => []);
  const others = new Uint8Array(nodeCount);
  lines.forEach((line, index) => {
    if (line.fitted) {
      into[line.edge.b].push(index);
      outOf[line.edge.a].push(index);
    } else {
      others[line.edge.a] = 1;
      others[line.edge.b] = 1;
    }
  });
  return { into, outOf, others };
}

/** Two one-way roads that join at a node or part at one, with nothing else there. */
interface Meet {
  main: number;
  slip: number;
  /** They join, at their ends; otherwise they part, at their starts. */
  atEnd: boolean;
  /** 1 if the slip road is on the main road's right, -1 if on its left. */
  right: number;
  /**
   * How much of their width, metres, the two have between them over what the road they join has,
   * or the road they part from: the lanes that run together there, or spring from one lane.
   */
  shared: number;
}

/** How the one-way roads carry on into each other at the nodes nothing else comes to. */
interface Chains {
  /** The road each carries on as, and the one it carries on from: -1 for none. */
  next: Int32Array;
  prev: Int32Array;
  /** How much further to the right the lanes of the road each carries on as are centred. */
  step: Float64Array;
  meets: Meet[];
}

function chains(lines: readonly Line[], nodeCount: number): Chains {
  const { into, outOf, others } = meetings(lines, nodeCount);
  const next = new Int32Array(lines.length).fill(-1);
  const prev = new Int32Array(lines.length).fill(-1);
  const step = new Float64Array(lines.length);
  const meets: Meet[] = [];
  const carryOn = (from: number, to: number, by: number): void => {
    next[from] = to;
    prev[to] = from;
    step[from] = by;
  };
  const main = (a: number, b: number): number => (lines[a].rank >= lines[b].rank ? a : b);
  /** 1 if the point is to the right of a line through `at` running `along`, -1 if to its left. */
  const side = (at: readonly number[], along: readonly number[], point: readonly number[]): number => (along[0] * (point[1] - at[1]) - along[1] * (point[0] - at[0]) < 0 ? 1 : -1);
  /**
   * What a slip road shares of its width with the road it meets, where the two come to a third:
   * nothing unless they have more lanes between them than it has. With one lane too many, what
   * puts the slip road's outer edge on the outer edge of that third road. With more, one lane of
   * the slip road still, the one nearest the main road: a lane that ran in over more of the main
   * road than its outer lane would cross that lane to get there, so the slip road's other lanes
   * end on the slip road itself, or begin on it.
   */
  const shared = (main: Line, slip: Line, far: Line): number => {
    const extra = main.edge.lanes + slip.edge.lanes - far.edge.lanes;
    if (extra <= 0) return 0;
    const most = extra > 1 ? (2 * slip.half) / slip.edge.lanes : 2 * slip.half;
    return Math.max(0, Math.min(2 * main.half, most, 2 * (main.half + slip.half - far.half)));
  };
  for (let node = 0; node < nodeCount; node += 1) {
    if (others[node]) continue;
    const ins = into[node];
    const outs = outOf[node];
    if (ins.length === 1 && outs.length === 1) {
      // Nothing joins and nothing leaves: the lane gained or lost is the right-hand one.
      if (dot(directionAt(lines[ins[0]].pts, true), directionAt(lines[outs[0]].pts, false)) > Math.cos(SHALLOW)) carryOn(ins[0], outs[0], lines[outs[0]].half - lines[ins[0]].half);
    } else if (ins.length === 2 && outs.length === 1) {
      const on = lines[outs[0]];
      const heading = directionAt(on.pts, false);
      if (!ins.every((i) => dot(directionAt(lines[i].pts, true), heading) > Math.cos(SHALLOW))) continue;
      const from = main(ins[0], ins[1]);
      const slip = from === ins[0] ? ins[1] : ins[0];
      const at = [lines[from].pts[lines[from].pts.length - 3], lines[from].pts[lines[from].pts.length - 2]];
      const right = side(at, directionAt(lines[from].pts, true), pointAlong(lines[slip].pts, 30, true));
      carryOn(from, outs[0], right * (on.half - lines[from].half));
      meets.push({ main: from, slip, atEnd: true, right, shared: shared(lines[from], lines[slip], on) });
    } else if (ins.length === 1 && outs.length === 2) {
      const from = lines[ins[0]];
      const heading = directionAt(from.pts, true);
      if (!outs.every((o) => dot(directionAt(lines[o].pts, false), heading) > Math.cos(SHALLOW))) continue;
      const to = main(outs[0], outs[1]);
      const slip = to === outs[0] ? outs[1] : outs[0];
      const at = [lines[to].pts[0], lines[to].pts[1]];
      const right = side(at, directionAt(lines[to].pts, false), pointAlong(lines[slip].pts, 30, false));
      carryOn(ins[0], to, right * (lines[to].half - from.half));
      meets.push({ main: to, slip, atEnd: false, right, shared: shared(lines[to], lines[slip], from) });
    }
  }
  return { next, prev, step, meets };
}

/** Part of a step in a road's lanes, as it bears on one line: `amount` at the node, less with distance from it. */
interface Drift {
  amount: number;
  /** How far from the node the nearer end of the line is, along the road. */
  from: number;
  /** The node is beyond the line's end, not before its start. */
  ahead: boolean;
}

/**
 * How far to the right of the line the map draws each one-way road, its lanes are centred where
 * the road gains or loses lanes: for each line, what bears on it. See the top of this file.
 */
function steps(lines: readonly Line[], { next, prev, step }: Chains): Map<number, Drift[]> {
  const drifts = new Map<number, Drift[]>();
  const bear = (line: number, drift: Drift): void => {
    const list = drifts.get(line);
    if (list) list.push(drift);
    else drifts.set(line, [drift]);
  };
  for (let from = 0; from < lines.length; from += 1) {
    if (next[from] < 0 || Math.abs(step[from]) < 1e-6) continue;
    // Half the step on the road before the node, back along it, and half on the road after.
    for (let at = from, gone = 0, pieces = 0; at >= 0 && gone < SPREAD && pieces < 64; at = prev[at], pieces += 1) {
      bear(at, { amount: -step[from] / 2, from: gone, ahead: true });
      gone += lines[at].edge.len;
    }
    for (let at = next[from], gone = 0, pieces = 0; at >= 0 && gone < SPREAD && pieces < 64; at = next[at], pieces += 1) {
      bear(at, { amount: step[from] / 2, from: gone, ahead: false });
      gone += lines[at].edge.len;
    }
  }
  return drifts;
}

/** How one road lies beside another that it joins at a node or parts from at one: see `Meet`. */
interface Join {
  /** 1 if the line is on the other's right, -1 if on its left. */
  right: number;
  /** The line is the slip road: it gives way to the other wholly. */
  yields: boolean;
  shared: number;
  /** How far from the node the nearer end of the line is, along the road, and whether the node is beyond its end. */
  from: number;
  ahead: boolean;
}

/**
 * For each pair of lines that join at a node or part at one, and for the pieces each is carried on
 * from or as within `SPREAD` of it: how the first lies beside the second, keyed by the first's
 * index times the number of lines plus the second's.
 */
function joins(lines: readonly Line[], { next, prev, meets }: Chains): Map<number, Join[]> {
  const found = new Map<number, Join[]>();
  const add = (line: number, other: number, join: Join): void => {
    const key = line * lines.length + other;
    const list = found.get(key);
    if (list) list.push(join);
    else found.set(key, [join]);
  };
  /** The pieces of a road back from a node it ends at, or on from one it starts at, and how far each is from it. */
  const pieces = (first: number, atEnd: boolean): [number, number][] => {
    const list: [number, number][] = [];
    for (let at = first, gone = 0; at >= 0 && gone < SPREAD && list.length < 64; at = atEnd ? prev[at] : next[at]) {
      list.push([at, gone]);
      gone += lines[at].edge.len;
    }
    return list;
  };
  for (const meet of meets) {
    const mains = pieces(meet.main, meet.atEnd);
    for (const [slip, slipFrom] of pieces(meet.slip, meet.atEnd)) {
      for (const [main, mainFrom] of mains) {
        if (main === slip) continue;
        add(slip, main, { right: meet.right, yields: true, shared: meet.shared, from: slipFrom, ahead: meet.atEnd });
        add(main, slip, { right: -meet.right, yields: false, shared: meet.shared, from: mainFrom, ahead: meet.atEnd });
      }
    }
  }
  return found;
}

/** How much of a step sideways is left `t` of the way along the stretch it is made up over: all of it at 0, none from 1 on. */
function fade(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return 1 - u * u * (3 - 2 * u);
}

function dot(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1];
}

/**
 * A line of triples moved to its right by what bears on it, more near a node where its lanes step
 * sideways and less further off, its corners mitred so that it stays as far from the line it was.
 */
function drifted(pts: readonly number[], drifts: readonly Drift[]): number[] {
  const n = pts.length / 3;
  const nx: number[] = [];
  const ny: number[] = [];
  const cum: number[] = [0];
  for (let k = 0; k + 1 < n; k += 1) {
    const dx = pts[k * 3 + 3] - pts[k * 3];
    const dy = pts[k * 3 + 4] - pts[k * 3 + 1];
    const l = Math.hypot(dx, dy);
    cum.push(cum[k] + l);
    if (l > 1e-6) {
      nx.push(dy / l);
      ny.push(-dx / l);
    } else {
      nx.push(k ? nx[k - 1] : 0);
      ny.push(k ? ny[k - 1] : -1);
    }
  }
  const length = cum[n - 1];
  const out = pts.slice();
  for (let k = 0; k < n; k += 1) {
    let by = 0;
    for (const d of drifts) {
      by += d.amount * fade((d.from + (d.ahead ? length - cum[k] : cum[k])) / SPREAD);
    }
    const a = Math.max(0, k - 1);
    const b = Math.min(n - 2, k);
    const scale = by / Math.max(0.5, 1 + nx[a] * nx[b] + ny[a] * ny[b]);
    out[k * 3] += (nx[a] + nx[b]) * scale;
    out[k * 3 + 1] += (ny[a] + ny[b]) * scale;
  }
  return out;
}

/** A line with points put in wherever two are more than `SPACING` apart: the same line, with more points on it. */
function finer(pts: readonly number[]): number[] {
  const out: number[] = [pts[0], pts[1], pts[2]];
  for (let i = 3; i < pts.length; i += 3) {
    const l = Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
    const pieces = Math.max(1, Math.ceil(l / SPACING));
    for (let k = 1; k <= pieces; k += 1) {
      const t = k / pieces;
      out.push(pts[i - 3] + (pts[i] - pts[i - 3]) * t, pts[i - 2] + (pts[i + 1] - pts[i - 2]) * t, pts[i - 1] + (pts[i + 2] - pts[i - 1]) * t);
    }
  }
  return out;
}

/** A stretch between two points of a line, for finding what runs near what. */
interface Stretch {
  line: number;
  /** Index of its first point. */
  k: number;
}

const CELL = 50;

function index(lines: readonly Line[]): Map<number, Stretch[]> {
  const grid = new Map<number, Stretch[]>();
  lines.forEach((line, id) => {
    if (!line.fitted) return;
    const pts = line.pts;
    for (let k = 0; k + 1 < pts.length / 3; k += 1) {
      const i = k * 3;
      const x0 = Math.floor(Math.min(pts[i], pts[i + 3]) / CELL);
      const x1 = Math.floor(Math.max(pts[i], pts[i + 3]) / CELL);
      const y0 = Math.floor(Math.min(pts[i + 1], pts[i + 4]) / CELL);
      const y1 = Math.floor(Math.max(pts[i + 1], pts[i + 4]) / CELL);
      for (let x = x0; x <= x1; x += 1) {
        for (let y = y0; y <= y1; y += 1) {
          const key = x * 65537 + y;
          let list = grid.get(key);
          if (!list) grid.set(key, (list = []));
          list.push({ line: id, k });
        }
      }
    }
  });
  return grid;
}

/** The nearest another line comes to a point, where the two run alongside. */
interface Near {
  /** From the nearest point of the other line to the point. */
  x: number;
  y: number;
  distance: number;
  /** The way the other line runs there. */
  ux: number;
  uy: number;
  /** The other line runs the same way there. */
  same: boolean;
  /** The other line's height there, and how far from the point's. */
  z: number;
  dz: number;
}

/**
 * Where line `other` comes nearest the point (`x`, `y`, `z`) of a line running `along` there, if it
 * runs alongside it there: the nearest point must lie beside the other line, not off its end,
 * except within `past` metres of an end.
 */
function nearest(other: Line, stretches: readonly number[], x: number, y: number, z: number, along: readonly number[], past: number): Near | null {
  const pts = other.pts;
  const last = pts.length / 3 - 2;
  let best: Near | null = null;
  for (const k of stretches) {
    const i = k * 3;
    const dx = pts[i + 3] - pts[i];
    const dy = pts[i + 4] - pts[i + 1];
    const l = Math.hypot(dx, dy);
    if (l < 1e-6) continue;
    const ux = dx / l;
    const uy = dy / l;
    const cos = ux * along[0] + uy * along[1];
    if (Math.abs(cos) < ALONGSIDE) continue;
    let t = (x - pts[i]) * ux + (y - pts[i + 1]) * uy;
    // Off the end of the whole line: not beside it.
    if ((k === 0 && t < -past) || (k === last && t > l + past)) continue;
    t = Math.max(0, Math.min(l, t));
    const px = pts[i] + ux * t;
    const py = pts[i + 1] + uy * t;
    const distance = Math.hypot(x - px, y - py);
    if (best && distance >= best.distance) continue;
    const pz = pts[i + 2] + ((pts[i + 5] - pts[i + 2]) * t) / l;
    best = { x: x - px, y: y - py, distance, ux, uy, same: cos > 0, z: pz, dz: Math.abs(z - pz) };
  }
  return best;
}

/**
 * Move the one-way roads apart wherever two run alongside nearer than their lanes need: the lesser
 * of two that run the same way gives way to the greater, and two that run opposite ways move by
 * half each. Returns the furthest any point was moved.
 */
function apart(lines: Line[], sides: Map<number, number>, beside: Map<number, Join[]>): number {
  const grid = index(lines);
  const pushes: { line: number; k: number; x: number; y: number }[] = [];
  const found = new Map<number, number[]>();
  let furthest = 0;
  lines.forEach((line, id) => {
    if (!line.fitted) return;
    const pts = line.pts;
    const n = pts.length / 3;
    const cum = [0];
    for (let k = 1; k < n; k += 1) cum.push(cum[k - 1] + Math.hypot(pts[k * 3] - pts[k * 3 - 3], pts[k * 3 + 1] - pts[k * 3 - 2]));
    for (let k = 0; k < n; k += 1) {
      const i = k * 3;
      const x = pts[i];
      const y = pts[i + 1];
      const z = pts[i + 2];
      // The way the line runs at this point: along the stretches either side of it.
      const a = Math.max(0, k - 1) * 3;
      const b = Math.min(n - 1, k + 1) * 3;
      const al = Math.hypot(pts[b] - pts[a], pts[b + 1] - pts[a + 1]) || 1;
      const along = [(pts[b] - pts[a]) / al, (pts[b + 1] - pts[a + 1]) / al];
      // The stretches of other lines near enough to matter, by line.
      nearby(grid, id, x, y, found);
      let px = 0;
      let py = 0;
      const wanted: { x: number; y: number; by: number }[] = [];
      for (const [otherId, stretches] of found) {
        const other = lines[otherId];
        const e = line.edge;
        const o = other.edge;
        // One carries on as the other: they meet end to end, and are not side by side.
        const inLine = e.b === o.a || e.a === o.b;
        // They join at one node or part at one: side by side right up to it.
        const together = e.b === o.b || e.a === o.a;
        const near = nearest(other, stretches, x, y, z, along, together ? END_REACH : 0);
        if (!near || near.distance > REACH) continue;
        if (inLine && near.same) continue;
        let need = line.half + other.half + (near.same ? 0 : MEDIAN);
        let ax = near.x;
        let ay = near.y;
        // How far it is from the other line, on the side of it that it belongs.
        let off = near.distance;
        const key = id * lines.length + otherId;
        const joined = near.same ? beside.get(key) : undefined;
        if ((together || joined) && near.same) {
          // Two roads that join at a node or part at one keep to one side of each other all the
          // way to it, wherever the lines the map draws for them cross.
          let right = joined ? joined[0].right : sides.get(key);
          if (right === undefined) sides.set(key, (right = sideAt(line, other, e.a !== o.a)));
          if (right === 0) continue;
          ax = near.uy * right;
          ay = -near.ux * right;
          off = near.x * ax + near.y * ay;
          // And where they share lanes at the node, their lines run together towards it.
          let less = 0;
          for (const j of joined ?? []) less = Math.max(less, j.shared * fade((j.from + (j.ahead ? cum[n - 1] - cum[k] : cum[k])) / SPREAD));
          need -= less;
        } else if (near.distance < 1) {
          // On top of the other line: away to the side its own line comes from.
          const away = sideOf(line, k, other, stretches);
          if (!away) continue;
          [ax, ay] = away;
        } else {
          ax /= near.distance;
          ay /= near.distance;
        }
        if (off >= need - 1e-6) continue;
        let weight = Math.max(0, Math.min(1, (CLEAR - near.dz) / (CLEAR - LEVEL)));
        if (inLine) {
          // A road that doubles back beside itself: apart, but together where the two meet.
          const node = e.b === o.a ? [pts[(n - 1) * 3], pts[(n - 1) * 3 + 1]] : [pts[0], pts[1]];
          weight *= Math.max(0, Math.min(1, (Math.hypot(x - node[0], y - node[1]) - 10) / 30));
        }
        const share = joined ? (joined[0].yields ? 1 : 0) : !near.same || line.rank === other.rank ? 0.5 : line.rank < other.rank ? 1 : 0;
        const by = (need - off) * share * weight;
        if (by <= 1e-6) continue;
        wanted.push({ x: ax, y: ay, by });
      }
      // Each push in turn, the longest first, as far as the ones before it have not already gone.
      wanted.sort((p, q) => q.by - p.by);
      for (const w of wanted) {
        const more = w.by - (px * w.x + py * w.y);
        if (more > 0) {
          px += w.x * more;
          py += w.y * more;
        }
      }
      if (px !== 0 || py !== 0) pushes.push({ line: id, k, x: px, y: py });
    }
  });
  for (const p of pushes) {
    const line = lines[p.line];
    line.pts[p.k * 3] += p.x;
    line.pts[p.k * 3 + 1] += p.y;
    line.changed = true;
    furthest = Math.max(furthest, Math.hypot(p.x, p.y));
  }
  return furthest;
}

/** The lines in the order each carries on as the next: every fitted line is in one row, alone if nothing carries on from it or as it. */
function rows(lines: readonly Line[], { next, prev }: Chains): number[][] {
  const seen = new Uint8Array(lines.length);
  const out: number[][] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (seen[i] || !lines[i].fitted) continue;
    // Back to where the road begins, or once round a ring.
    let head = i;
    for (let steps = 0; prev[head] >= 0 && prev[head] !== i && steps < lines.length; steps += 1) head = prev[head];
    const row: number[] = [];
    for (let at = head; at >= 0 && !seen[at]; at = next[at]) {
      seen[at] = 1;
      row.push(at);
    }
    out.push(row);
  }
  return out;
}

/**
 * The heights of a road along its stations, `s` metres along it each, given the map's (`base`),
 * those it must have (`held`, NaN where it is free) and those it is to have where it lies on
 * another road (`pin`, NaN where it lies on none). Between one station whose height is given and
 * the next, what is to be made up is eased from the one to the other; and while that makes the
 * road steeper anywhere than `STEEPEST` and than the map has it there, the station lying on
 * another road that makes it so is let go: `pin` is changed to say which were.
 */
function settled(s: readonly number[], base: readonly number[], pin: number[], held: readonly number[]): number[] {
  const n = s.length;
  const delta = new Array<number>(n).fill(0);
  const kept = (j: number): boolean => !Number.isNaN(held[j]) || j === 0 || j === n - 1;
  const on = (j: number): boolean => !kept(j) && !Number.isNaN(pin[j]);
  for (;;) {
    const given: number[] = [];
    for (let j = 0; j < n; j += 1) if (kept(j) || on(j)) given.push(j);
    delta.fill(0);
    for (const j of given) delta[j] = (kept(j) ? (Number.isNaN(held[j]) ? base[j] : held[j]) : pin[j]) - base[j];
    for (let g = 0; g + 1 < given.length; g += 1) {
      const a = given[g];
      const b = given[g + 1];
      const gap = s[b] - s[a];
      for (let j = a + 1; j < b; j += 1) {
        // Each one's difference gone within `SPREAD`, or eased into the other's where they are nearer than that.
        if (gap > 2 * SPREAD) delta[j] = delta[a] * fade((s[j] - s[a]) / SPREAD) + delta[b] * fade((s[b] - s[j]) / SPREAD);
        else delta[j] = delta[b] + (delta[a] - delta[b]) * fade((s[j] - s[a]) / gap);
      }
    }
    let drop = -1;
    for (let g = 0; g + 1 < given.length && drop < 0; g += 1) {
      const a = given[g];
      const b = given[g + 1];
      if (!on(a) && !on(b)) continue;
      // Both on the other road, one point after the next: as steep as it is.
      if (on(a) && on(b) && b === a + 1) continue;
      for (let j = a; j < b; j += 1) {
        const run = s[j + 1] - s[j];
        if (run < 0.01) continue;
        const was = Math.abs(base[j + 1] - base[j]) / run;
        if (Math.abs(base[j + 1] + delta[j + 1] - base[j] - delta[j]) / run <= Math.max(STEEPEST, was) + 1e-9) continue;
        // What makes it too steep. Where the two are eased into each other, the one brought further from the
        // map's height, or the other if that one is kept. Where each is eased away on its own, the one whose
        // easing this stretch is in; and if that one is kept, nothing that can be let go.
        const together = s[b] - s[a] <= 2 * SPREAD;
        const cause = together ? (Math.abs(delta[a]) >= Math.abs(delta[b]) ? a : b) : s[j] - s[a] < SPREAD ? a : b;
        if (on(cause)) drop = cause;
        else if (together) drop = on(a) ? a : b;
        else continue;
        break;
      }
    }
    if (drop < 0) break;
    pin[drop] = NaN;
  }
  return base.map((z, j) => z + delta[j]);
}

/**
 * Bring each road to the height of the road it joins or leaves wherever their lanes lie side by
 * side: see the top of this file. A road is brought to another's height only if it gives way to it
 * at a node, or to a road that carries on as it or from it. A bridge is left as the map has it,
 * since what it clears is under it, and so is every end of a road at a node that anything else
 * comes to: only a node where one-way roads carry on into each other, with a slip road or without,
 * may come to another height, and all that meet there with it. Returns those nodes' heights.
 */
function levelled(lines: Line[], nodeCount: number, chain: Chains, beside: Map<number, Join[]>): Map<number, number> {
  const grid = index(lines);
  const found = new Map<number, number[]>();
  const all = rows(lines, chain);
  const rowOf = new Int32Array(lines.length).fill(-1);
  all.forEach((row, r) => row.forEach((id) => (rowOf[id] = r)));
  // The roads each line gives way to at a node, by row.
  const mains = new Map<number, Set<number>>();
  for (const [key, list] of beside) {
    if (!list[0].yields) continue;
    const line = Math.floor(key / lines.length);
    let set = mains.get(line);
    if (!set) mains.set(line, (set = new Set()));
    set.add(rowOf[key % lines.length]);
  }
  // The nodes that may come to another height, and the road each slip road ends beside there or starts beside.
  const free = new Uint8Array(nodeCount);
  lines.forEach((line, id) => {
    if (chain.next[id] >= 0) free[line.edge.b] = 1;
  });
  for (const line of lines) {
    if (line.fitted && line.edge.bridge !== 1) continue;
    free[line.edge.a] = 0;
    free[line.edge.b] = 0;
  }
  const startsBeside = new Int32Array(lines.length).fill(-1);
  const endsBeside = new Int32Array(lines.length).fill(-1);
  for (const meet of chain.meets) (meet.atEnd ? endsBeside : startsBeside)[meet.slip] = meet.main;
  const base = lines.map((line) => (line.fitted ? line.pts.filter((_, i) => i % 3 === 2) : []));
  /** The height of the road a point lies on, if it lies on one it gives way to: NaN if not. */
  const lain = (id: number, k: number): number => {
    const line = lines[id];
    const to = mains.get(id);
    if (!to) return NaN;
    const pts = line.pts;
    const n = pts.length / 3;
    const i = k * 3;
    const a = Math.max(0, k - 1) * 3;
    const b = Math.min(n - 1, k + 1) * 3;
    const al = Math.hypot(pts[b] - pts[a], pts[b + 1] - pts[a + 1]) || 1;
    const along = [(pts[b] - pts[a]) / al, (pts[b + 1] - pts[a + 1]) / al];
    nearby(grid, id, pts[i], pts[i + 1], found);
    let z = NaN;
    let nearestYet = Infinity;
    for (const [otherId, stretches] of found) {
      if (!to.has(rowOf[otherId])) continue;
      const other = lines[otherId];
      const e = line.edge;
      const o = other.edge;
      const near = nearest(other, stretches, pts[i], pts[i + 1], pts[i + 2], along, e.b === o.b || e.a === o.a ? END_REACH : 0);
      if (!near || !near.same || near.dz > LEVEL || near.distance >= nearestYet) continue;
      if (line.half + other.half - near.distance <= -AGAINST) continue;
      nearestYet = near.distance;
      z = near.z;
    }
    return z;
  };
  for (let pass = 0; pass < HEIGHT_PASSES; pass += 1) {
    let most = 0;
    for (const row of all) {
      const s: number[] = [];
      const was: number[] = [];
      const pin: number[] = [];
      const held: number[] = [];
      const at: [number, number][][] = [];
      let gone = 0;
      row.forEach((id, piece) => {
        const { edge, pts } = lines[id];
        const bridge = edge.bridge === 1;
        const last = pts.length / 3 - 1;
        for (let k = 0; k <= last; k += 1) {
          if (k) gone += Math.hypot(pts[k * 3] - pts[k * 3 - 3], pts[k * 3 + 1] - pts[k * 3 - 2]);
          if (!k && piece) {
            // Where it carries on from the line before, the two ends are one station.
            at[at.length - 1].push([id, 0]);
            continue;
          }
          const z = base[id][k];
          // Kept as the map has it: on a bridge, or at a node that may not move. A slip road's end at the node
          // where it joins is as high as the road it joins is there, and its start where it leaves likewise.
          let keep = bridge ? z : NaN;
          if (k === 0 || k === last) {
            const node = k ? edge.b : edge.a;
            const main = (k ? endsBeside : startsBeside)[id];
            const end = k === last && piece === row.length - 1;
            if (!free[node]) keep = z;
            else if ((k === 0 && !piece) || end) keep = main >= 0 ? lines[main].pts[k ? lines[main].pts.length - 1 : 2] : z;
          }
          s.push(gone);
          was.push(z);
          held.push(keep);
          pin.push(Number.isNaN(keep) ? lain(id, k) : NaN);
          at.push([[id, k]]);
        }
      });
      const any = pin.some((z) => !Number.isNaN(z)) || held.some((z, j) => !Number.isNaN(z) && z !== was[j]);
      const heights = any ? settled(s, was, pin, held) : was;
      at.forEach((list, j) => {
        for (const [id, k] of list) {
          const line = lines[id];
          most = Math.max(most, Math.abs(line.pts[k * 3 + 2] - heights[j]));
          line.pts[k * 3 + 2] = heights[j];
          if (Math.abs(heights[j] - base[id][k]) > 1e-6) line.lifted = true;
        }
      });
    }
    if (most < 0.005) break;
  }
  const heights = new Map<number, number>();
  lines.forEach((line, id) => {
    const node = line.edge.b;
    if (chain.next[id] < 0 || !free[node]) return;
    const z = line.pts[line.pts.length - 1];
    if (Math.abs(z - base[id][base[id].length - 1]) > 1e-6) heights.set(node, z);
  });
  return heights;
}

/** The stretches of the other lines near a point of line `id`, by line, into `found`. */
function nearby(grid: Map<number, Stretch[]>, id: number, x: number, y: number, found: Map<number, number[]>): void {
  found.clear();
  const cx = Math.floor(x / CELL);
  const cy = Math.floor(y / CELL);
  for (let gx = -1; gx <= 1; gx += 1) {
    for (let gy = -1; gy <= 1; gy += 1) {
      for (const s of grid.get((cx + gx) * 65537 + cy + gy) ?? []) {
        if (s.line === id) continue;
        let list = found.get(s.line);
        if (!list) found.set(s.line, (list = []));
        if (!list.includes(s.k)) list.push(s.k);
      }
    }
  }
}

/**
 * For each line with another going the same way beside it: what lies along its left side and its
 * right at each point, as `RoadEdge.joined` has it. The other lies against it where it is at the
 * same height and as far off as their lanes lie side by side, and runs together with it where
 * the two are nearer than that on their way to a node they share lanes at, or from one. The
 * lesser of the two is the slip road where they meet at a node, else the road of fewer lanes or
 * the lower class, else the later in the list.
 */
function against(lines: readonly Line[], beside: Map<number, Join[]>): Map<number, { left?: number[]; right?: number[] }> {
  const grid = index(lines);
  const found = new Map<number, number[]>();
  const flags = new Map<number, { left?: number[]; right?: number[] }>();
  lines.forEach((line, id) => {
    if (!line.fitted) return;
    const pts = line.pts;
    const n = pts.length / 3;
    const left = new Array<number>(n).fill(0);
    const right = new Array<number>(n).fill(0);
    let anyLeft = false;
    let anyRight = false;
    for (let k = 0; k < n; k += 1) {
      const i = k * 3;
      const a = Math.max(0, k - 1) * 3;
      const b = Math.min(n - 1, k + 1) * 3;
      const al = Math.hypot(pts[b] - pts[a], pts[b + 1] - pts[a + 1]) || 1;
      const along = [(pts[b] - pts[a]) / al, (pts[b + 1] - pts[a + 1]) / al];
      nearby(grid, id, pts[i], pts[i + 1], found);
      for (const [otherId, stretches] of found) {
        const other = lines[otherId];
        const e = line.edge;
        const o = other.edge;
        if (e.b === o.a || e.a === o.b) continue;
        const near = nearest(other, stretches, pts[i], pts[i + 1], pts[i + 2], along, e.b === o.b || e.a === o.a ? END_REACH : 0);
        // At two heights they are two roads side by side, each with its own edge.
        if (!near || !near.same || near.dz > ONE_SURFACE) continue;
        // The other is on this line's left where this point is on the other's right.
        const joined = beside.get(id * lines.length + otherId);
        const onLeft = joined ? joined[0].right > 0 : near.ux * near.y - near.uy * near.x < 0;
        const side = onLeft ? left : right;
        if (side[k]) continue;
        const short = line.half + other.half - near.distance;
        if (short > AGAINST ? !joined : short < -AGAINST) continue;
        const lesser = joined ? joined[0].yields : line.rank !== other.rank ? line.rank < other.rank : id > otherId;
        side[k] = lesser ? 3 : short > AGAINST ? 2 : 1;
        if (onLeft) anyLeft = true;
        else anyRight = true;
      }
    }
    if (anyLeft || anyRight) flags.set(id, { ...(anyLeft ? { left } : {}), ...(anyRight ? { right } : {}) });
  });
  return flags;
}

/**
 * For each line that is wider at an end than the road it carries on from there, or carries on as:
 * how far its paved edges are drawn in there, as `RoadEdge.taper` has it. The road it meets is all
 * the one-way roads that run on from it at the node, or into it, taken together: where a slip road
 * lies beside the road it joins, the two make one width.
 */
function tapers(lines: readonly Line[], nodeCount: number): Map<number, [number, number, number, number]> {
  const { into, outOf, others } = meetings(lines, nodeCount);
  const found = new Map<number, [number, number, number, number]>();
  const paved = (line: Line): number => line.half + SHOULDER[line.edge.cls];
  /** How far line `id` sticks out, left and right, at its end or its start, beyond the lines it meets there. */
  const beyond = (id: number, atEnd: boolean, met: readonly number[]): void => {
    const line = lines[id];
    const pts = line.pts;
    const at = atEnd ? pts.length - 3 : 0;
    const dir = directionAt(pts, atEnd);
    let lo = Infinity;
    let hi = -Infinity;
    for (const m of met) {
      const other = lines[m];
      if (dot(dir, directionAt(other.pts, !atEnd)) <= Math.cos(SHALLOW)) continue;
      const end = atEnd ? 0 : other.pts.length - 3;
      // How far to the right of this line the other's end is.
      const across = (other.pts[end] - pts[at]) * dir[1] - (other.pts[end + 1] - pts[at + 1]) * dir[0];
      lo = Math.min(lo, across - paved(other));
      hi = Math.max(hi, across + paved(other));
    }
    if (lo > hi) return;
    const width = 2 * paved(line);
    const left = Math.min(width, Math.max(0, lo + paved(line)));
    const right = Math.min(width, Math.max(0, paved(line) - hi));
    if (left < LEAST_TAPER && right < LEAST_TAPER) return;
    const taper = found.get(id) ?? [0, 0, 0, 0];
    taper[atEnd ? 2 : 0] = left < LEAST_TAPER ? 0 : Math.round(left * 100) / 100;
    taper[atEnd ? 3 : 1] = right < LEAST_TAPER ? 0 : Math.round(right * 100) / 100;
    found.set(id, taper);
  };
  for (let node = 0; node < nodeCount; node += 1) {
    if (others[node]) continue;
    for (const id of into[node]) beyond(id, true, outOf[node]);
    for (const id of outOf[node]) beyond(id, false, into[node]);
  }
  return found;
}

/**
 * Which side of line `other` a line is on that shares the node at its end (`atEnd`) or at its start
 * with it: 1 for the right, -1 for the left, and 0 if it cannot be told. Taken where the line is
 * furthest from the other within `SIDE_REACH` of the node, since at the node the map's two lines
 * are one.
 */
function sideAt(line: Line, other: Line, atEnd: boolean): number {
  const pts = line.pts;
  const n = pts.length / 3;
  const all = Array.from({ length: other.pts.length / 3 - 1 }, (_, k) => k);
  let gone = 0;
  let furthest = 0;
  for (let j = 1; j < n && gone < SIDE_REACH; j += 1) {
    const k = atEnd ? n - 1 - j : j;
    const before = atEnd ? k + 1 : k - 1;
    gone += Math.hypot(pts[k * 3] - pts[before * 3], pts[k * 3 + 1] - pts[before * 3 + 1]);
    const at = nearestStretch(other, all, pts[k * 3], pts[k * 3 + 1]);
    if (!at) return 0;
    const left = at.ux * (pts[k * 3 + 1] - at.y) - at.uy * (pts[k * 3] - at.x);
    if (Math.abs(left) > Math.abs(furthest)) furthest = left;
  }
  return Math.abs(furthest) < 0.5 ? 0 : furthest > 0 ? -1 : 1;
}

/**
 * For a point of a line that lies on top of another: the unit direction square to the other line
 * and towards the side this line comes in from, found from this line's points further from it.
 */
function sideOf(line: Line, k: number, other: Line, stretches: readonly number[]): [number, number] | null {
  const pts = line.pts;
  const n = pts.length / 3;
  // The other line's direction where it is nearest.
  const at = nearestStretch(other, stretches, pts[k * 3], pts[k * 3 + 1]);
  if (!at) return null;
  for (const dir of k * 2 >= n ? [-1, 1] : [1, -1]) {
    let gone = 0;
    for (let j = k + dir; j >= 0 && j < n && gone < 120; j += dir) {
      gone += Math.hypot(pts[j * 3] - pts[(j - dir) * 3], pts[j * 3 + 1] - pts[(j - dir) * 3 + 1]);
      const off = at.ux * (pts[j * 3 + 1] - at.y) - at.uy * (pts[j * 3] - at.x);
      if (Math.abs(off) > 0.5) return off > 0 ? [-at.uy, at.ux] : [at.uy, -at.ux];
    }
  }
  return null;
}

function nearestStretch(other: Line, stretches: readonly number[], x: number, y: number): { x: number; y: number; ux: number; uy: number } | null {
  const pts = other.pts;
  let best: { x: number; y: number; ux: number; uy: number } | null = null;
  let bestDistance = Infinity;
  for (const k of stretches) {
    const i = k * 3;
    const dx = pts[i + 3] - pts[i];
    const dy = pts[i + 4] - pts[i + 1];
    const l = Math.hypot(dx, dy);
    if (l < 1e-6) continue;
    const t = Math.max(0, Math.min(l, ((x - pts[i]) * dx + (y - pts[i + 1]) * dy) / l));
    const px = pts[i] + (dx / l) * t;
    const py = pts[i + 1] + (dy / l) * t;
    const d = Math.hypot(x - px, y - py);
    if (d < bestDistance) {
      bestDistance = d;
      best = { x: px, y: py, ux: dx / l, uy: dy / l };
    }
  }
  return best;
}

/** Roads this has made: fitted once, they are not to be fitted again. */
const FITTED = new WeakSet<Roads>();

/**
 * The roads with the lanes of the one-way ones put where they lie; see the top of this file. With
 * `level` false every road is left as high as the map has it, moved sideways only: what the roads
 * are brought up or down to is told from what they were by fitting them both ways.
 */
export function fitRoads(roads: Roads, level = true): Roads {
  if (FITTED.has(roads)) return roads;
  const lines: Line[] = roads.edges.map((edge) => ({
    edge,
    pts: edge.pts,
    fitted: edge.back === 0 && !LEFT_ALONE.has(edge.cls) && !edge.tunnel && edge.pts.length >= 6,
    half: lanesWidth(edge) / 2,
    rank: (edge.lanes + edge.back) * 10 + CLASS_RANK[edge.cls],
    changed: false,
    lifted: false,
  }));
  const chain = chains(lines, roads.nodes.length);
  const beside = joins(lines, chain);
  for (const [i, drifts] of steps(lines, chain)) {
    lines[i].pts = drifted(finer(lines[i].pts), drifts);
    lines[i].changed = true;
  }
  // A line that is moved needs points often enough to follow what it is moved away from.
  const trial = lines.map((line) => ({ ...line, pts: line.fitted ? finer(line.pts) : line.pts, changed: false }));
  const sides = new Map<number, number>();
  for (let pass = 0; pass < PASSES; pass += 1) if (apart(trial, sides, beside) < 0.02) break;
  const heights = level ? levelled(trial, roads.nodes.length, chain, beside) : new Map<number, number>();
  // As they now lie: which lie against each other, and which are wider than the road they meet.
  for (let i = 0; i < trial.length; i += 1) trial[i].changed ||= lines[i].changed;
  const joined = against(trial, beside);
  const tapered = tapers(trial, roads.nodes.length);
  const edges = roads.edges.map((edge, i) => {
    const line = trial[i];
    const taper = tapered.get(i);
    const flags = joined.get(i);
    if (!line.changed && !line.lifted && !taper && !flags) return edge;
    const pts = line.pts;
    let len = 0;
    for (let k = 3; k < pts.length; k += 3) len += Math.hypot(pts[k] - pts[k - 3], pts[k + 1] - pts[k - 2]);
    const made: RoadEdge = { ...edge, pts, len: line.changed ? len : edge.len, mapped: { pts: edge.pts, len: edge.len } };
    if (taper) made.taper = taper;
    if (flags) made.joined = flags;
    return made;
  });
  // The nodes where they were, and as high, but for those the roads that meet at them were brought up or down at.
  const nodes = heights.size ? roads.nodes.map((node, i) => (heights.has(i) ? { ...node, z: heights.get(i)! } : node)) : roads.nodes;
  const fitted = { nodes, edges };
  FITTED.add(fitted);
  return fitted;
}
