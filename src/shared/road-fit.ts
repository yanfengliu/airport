// Where the lanes of the one-way roads lie, given the lines the map draws them as.
//
// The map draws each road as one line and says how many lanes it has. Laid evenly either side of
// that line, the lanes come out wrong in these ways, each put right here before anything is drawn
// or driven:
//
// - Where a slip road joins a one-way road or leaves it, the map brings the slip road's line in to
//   the middle of the road, so its lanes would lie across that road's for a couple of hundred
//   metres. It is kept alongside instead: no nearer than their lanes lie side by side, and on one
//   side of the road all the way to the node, at whatever angle the map draws the two from it.
//   Where the road lets go of it sooner than a gentle slope would bring it across from its place
//   at the node, it is not held beside the road and then swerved out to the map's line, but led
//   from the node to the first corner of that line by the curve of least bending (`ledAway`).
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
//   They are moved apart, each by half of what is wanting, with a median left between them. Where
//   one side ends at a node and the other begins there, the road being one road past it, their
//   lanes are side by side at the node, as they are on the one road, and the median opens over
//   `OPENING` metres from it. Where one-way roads turn back on each other at a node that others
//   come to as well, they are the legs of a junction, and are not side by side there at all.
// - A slip road's height is the map build's own guess: down from a bridge at an even slope to the
//   node where it joins, so that beside the road it joins it would still be a metre or two above
//   it. Lanes that lie side by side with nothing between them are one surface: the slip road is
//   brought to the other road's height wherever the two lie so, and the difference is eased away
//   back along it, as far back from the node as that can be done without making it steeper than
//   the build makes a ramp. Where it cannot, the two are side by side at two heights, and are not
//   painted as one.
//
// Which of two roads that join or part is the road and which the slip road, the map does not say
// either (`chains`). The wider is the road, then the one of the greater class. Of two alike, the
// one that has the name of the road they join or part from, which is that road carrying on as
// itself; and the first in the data where the names do not tell. Two that part at one node and
// come together at the next are the two sides of an island: road and slip road at both nodes,
// however steeply the map draws the one away from the other or back to it.
//
// Two roads are moved apart only where one is beside the other, and a line the map draws near
// another is often not beside it. Not where one passes over the other: there the two lines cross
// with no node, and whatever heights the map build guessed for them, a road is not moved off what
// it is over (`passings`). Not where they are more than `LEVEL` apart in height. Not off the line
// a road kept to before it turned away: a point is beside a stretch of another line only if it
// is level with the stretch, or round the outside of a corner in the line (`nearest`). And not
// past where the map ends a road, though there the road is taken to carry on as it was going.
//
// Nor does a road step sideways where something begins to be beside it. It is led up to the place
// over `SPREAD` metres first (`apart`, with `easing`): where another road comes down beside it or
// climbs away from it, where the other side of a divided road begins at the map's edge, and where
// the road beside it gains a lane on its side or loses one.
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
/** Roads within this much of each other's height, metres, are side by side; further apart than that, one passes over the other. */
const LEVEL = 4.5;
/** The cosine of the most two roads' directions may differ by and still run alongside. */
const ALONGSIDE = 0.9;
/** And of the most they may near the node where one joins the other or leaves it: each runs on within `SHALLOW` of the road they come to, or come from. */
const MEETING = Math.cos(2 * SHALLOW);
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
/** How far from a node where one-way roads turn back on each other, metres, they are as far apart as any: see `turnings`. */
const OPENING = 30;
/** Two roads this near to as far apart as their lanes lie side by side, metres, lie against each other. */
const AGAINST = 0.5;
/** A slip road within this of as near the road it meets as their lanes lie side by side, metres, is held there by it: see `ledAway`. */
const HELD = 0.05;
/**
 * The most a slip road's line is turned where it comes back to the line the map draws, as a slope:
 * about five degrees, which is as much as a lane bends where it leaves a road. So a slip road that
 * is put a distance from the map's line at its node is led across to that line over no less than
 * that distance divided by this.
 */
const AWAY = 0.09;
/** The map's own line turns at one of its points if it bends there by more than this, radians: less is a line the map draws straight. */
const CORNER = 0.0175;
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
/** A road passing over another is drawing away from it while it is this much further off, metres, at each of its points than at the last. */
const STILL_AWAY = 0.1;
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
  /** Nothing else comes to the node it starts at, or to the one it ends at: the map ends there, and the road goes on. */
  openStart: boolean;
  openEnd: boolean;
  /**
   * How much further out, metres, the lanes of the road it carries on as reach on its right and
   * on its left, and those of the road it carries on from: what the road gains on that side at a
   * node nothing else comes to, or has just lost there. Nothing where a slip road joins or leaves,
   * which is where the lanes come from or go.
   */
  wider: [number, number, number, number];
  /** Which of its points are corners of the line the map draws, set once it has points put in: see `ledAway`. */
  corner?: Uint8Array;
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
  /** The road the two join into, or part from. */
  third: number;
}

/** How the one-way roads carry on into each other at the nodes nothing else comes to. */
interface Chains {
  /** The road each carries on as, and the one it carries on from: -1 for none. */
  next: Int32Array;
  prev: Int32Array;
  /** How much further to the right the lanes of the road each carries on as are centred. */
  step: Float64Array;
  meets: Meet[];
  /** The nodes one road carries on through as another, with no slip road there and nothing else. */
  plain: Uint8Array;
}

function chains(lines: readonly Line[], nodeCount: number): Chains {
  const { into, outOf, others } = meetings(lines, nodeCount);
  const next = new Int32Array(lines.length).fill(-1);
  const prev = new Int32Array(lines.length).fill(-1);
  const step = new Float64Array(lines.length);
  const meets: Meet[] = [];
  const plain = new Uint8Array(nodeCount);
  const carryOn = (from: number, to: number, by: number): void => {
    next[from] = to;
    prev[to] = from;
    step[from] = by;
  };
  /**
   * Which of two roads that join into a third, or part from one, is the road, and which the slip
   * road: the wider, then the one of the greater class. Of two alike, the one that has the name of
   * the third where the other has not, which is the road carrying on as itself; and the first in
   * the data if the names do not tell them apart.
   */
  const main = (a: number, b: number, third: Line): number => {
    if (lines[a].rank !== lines[b].rank) return lines[a].rank > lines[b].rank ? a : b;
    const named = (i: number): boolean => !!third.edge.name && lines[i].edge.name === third.edge.name;
    return named(b) && !named(a) ? b : a;
  };
  /**
   * Whether a road and another run on with a third as a road and its slip road, where the two
   * come to a node or leave one: each within `SHALLOW` of the way the third runs there. Or the two
   * are the two sides of an island, leaving one node and coming to the next both: then the road
   * itself within `SHALLOW`, and the other however the map draws it away from the road and back.
   */
  const runOn = (road: number, slip: number, third: Line, joining: boolean): boolean => {
    const heading = directionAt(third.pts, !joining);
    const within = (i: number): boolean => dot(directionAt(lines[i].pts, joining), heading) > Math.cos(SHALLOW);
    const island = lines[road].edge.a === lines[slip].edge.a && lines[road].edge.b === lines[slip].edge.b;
    return within(road) && (island || within(slip));
  };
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
      if (dot(directionAt(lines[ins[0]].pts, true), directionAt(lines[outs[0]].pts, false)) > Math.cos(SHALLOW)) {
        carryOn(ins[0], outs[0], lines[outs[0]].half - lines[ins[0]].half);
        plain[node] = 1;
      }
    } else if (ins.length === 2 && outs.length === 1) {
      const on = lines[outs[0]];
      const from = main(ins[0], ins[1], on);
      const slip = from === ins[0] ? ins[1] : ins[0];
      if (!runOn(from, slip, on, true)) continue;
      const at = [lines[from].pts[lines[from].pts.length - 3], lines[from].pts[lines[from].pts.length - 2]];
      const right = side(at, directionAt(lines[from].pts, true), pointAlong(lines[slip].pts, 30, true));
      carryOn(from, outs[0], right * (on.half - lines[from].half));
      meets.push({ main: from, slip, atEnd: true, right, shared: shared(lines[from], lines[slip], on), third: outs[0] });
    } else if (ins.length === 1 && outs.length === 2) {
      const from = lines[ins[0]];
      const to = main(outs[0], outs[1], from);
      const slip = to === outs[0] ? outs[1] : outs[0];
      if (!runOn(to, slip, from, false)) continue;
      const at = [lines[to].pts[0], lines[to].pts[1]];
      const right = side(at, directionAt(lines[to].pts, false), pointAlong(lines[slip].pts, 30, false));
      carryOn(ins[0], to, right * (lines[to].half - from.half));
      meets.push({ main: to, slip, atEnd: false, right, shared: shared(lines[to], lines[slip], from), third: ins[0] });
    }
  }
  return { next, prev, step, meets, plain };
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
  /** The road the two join into at the node, or part from. */
  third: number;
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
        add(slip, main, { right: meet.right, yields: true, shared: meet.shared, from: slipFrom, ahead: meet.atEnd, third: meet.third });
        add(main, slip, { right: -meet.right, yields: false, shared: meet.shared, from: mainFrom, ahead: meet.atEnd, third: meet.third });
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

/** Spatial grid of fitted stretches (flat `[line, k]` pairs per cell) plus per-stretch `[l, ux, uy]`. */
interface StretchGrid {
  cells: Map<number, number[]>;
  segs: (Float64Array | null)[];
}

const CELL = 50;

/** The stretches of the fitted lines by where they are; with `onward`, a line that ends where the map does is found that far past its end as well. */
function index(lines: readonly Line[], onward = 0): StretchGrid {
  const cells = new Map<number, number[]>();
  const segs: (Float64Array | null)[] = new Array(lines.length).fill(null);
  lines.forEach((line, id) => {
    if (!line.fitted) return;
    const pts = line.pts;
    const last = pts.length / 3 - 2;
    const geom = new Float64Array((last + 1) * 3);
    segs[id] = geom;
    for (let k = 0; k <= last; k += 1) {
      const i = k * 3;
      let ax = pts[i], ay = pts[i + 1], bx = pts[i + 3], by = pts[i + 4];
      const dx = bx - ax;
      const dy = by - ay;
      const l = Math.hypot(dx, dy);
      geom[i] = l;
      if (l >= 1e-6) {
        geom[i + 1] = dx / l;
        geom[i + 2] = dy / l;
      }
      const before = onward > 0 && k === 0 && line.openStart;
      const after = onward > 0 && k === last && line.openEnd;
      if (before || after) {
        const len = l || 1;
        const ex = (dx / len) * onward;
        const ey = (dy / len) * onward;
        if (before) { ax -= ex; ay -= ey; }
        if (after) { bx += ex; by += ey; }
      }
      const x0 = Math.floor(Math.min(ax, bx) / CELL);
      const x1 = Math.floor(Math.max(ax, bx) / CELL);
      const y0 = Math.floor(Math.min(ay, by) / CELL);
      const y1 = Math.floor(Math.max(ay, by) / CELL);
      for (let x = x0; x <= x1; x += 1) {
        const xBase = x * 65537;
        for (let y = y0; y <= y1; y += 1) {
          const key = xBase + y;
          let list = cells.get(key);
          if (!list) cells.set(key, (list = []));
          list.push(id, k);
        }
      }
    }
  });
  return { cells, segs };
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
  /** How far past the other line's end that is, where the map ends there and the road is taken to carry on: 0 beside the line itself. */
  beyond: number;
  /** The stretch of the other line that is on, and how far along the stretch. */
  k: number;
  t: number;
}

/**
 * Where line `other` comes nearest the point (`x`, `y`, `z`) of a line running `along` there, if it
 * runs alongside it there. The point must lie beside the stretch that is nearest: level with it,
 * or past its end by no more than it is off to its side, as it is round the outside of a corner.
 * Further past than that it is beside nothing: the line a stretch kept to is not where the road
 * went after it turned away. Nor is it beside a line off the end of it, except within `past`
 * metres of the end; and except within `onward` metres of an end where the map ends, the road
 * taken to carry on as it was going. With `meeting` the two are near the node where one joins the
 * other or leaves it, and run alongside there however the map draws each away from it.
 */
function nearest(other: Line, segs: Float64Array, stretches: readonly number[], x: number, y: number, z: number, along: readonly number[], past: number, onward = 0, meeting = false): Near | null {
  const pts = other.pts;
  const last = pts.length / 3 - 2;
  const ax0 = along[0], ay0 = along[1];
  let best: Near | null = null;
  let bestD = Infinity;
  for (let m = 0; m < stretches.length; m += 1) {
    const k = stretches[m];
    const i = k * 3;
    const l = segs[i];
    if (l < 1e-6) continue;
    const ux = segs[i + 1];
    const uy = segs[i + 2];
    const cos = ux * ax0 + uy * ay0;
    if (meeting ? cos < MEETING : Math.abs(cos) < ALONGSIDE) continue;
    const rx = x - pts[i];
    const ry = y - pts[i + 1];
    let t = rx * ux + ry * uy;
    const over = t < 0 ? -t : t - l;
    let beyond = 0;
    if (over > 0) {
      if (t < 0 ? k === 0 : k === last) {
        // Off the end of the whole line.
        const open = onward > 0 && (t < 0 ? other.openStart : other.openEnd);
        if (over > (open ? onward : past)) continue;
        if (open) beyond = over;
      } else if (over > Math.abs(rx * uy - ry * ux)) continue;
    }
    if (!beyond) t = t < 0 ? 0 : t > l ? l : t;
    const px = pts[i] + ux * t;
    const py = pts[i + 1] + uy * t;
    const nx = x - px;
    const ny = y - py;
    const distance = Math.hypot(nx, ny);
    if (distance >= bestD) continue;
    bestD = distance;
    const ct = t < 0 ? 0 : t > l ? l : t;
    const pz = pts[i + 2] + ((pts[i + 5] - pts[i + 2]) * ct) / l;
    best = { x: nx, y: ny, distance, ux, uy, same: cos > 0, z: pz, dz: Math.abs(z - pz), beyond, k, t };
  }
  return best;
}

/** The roads that pass over one another, or under, and those that turn back on one another at a node: see `passings` and `turnings`. */
interface Passing {
  /** The row each line is in, and how many rows there are. */
  rowOf: Int32Array;
  rows: number;
  /** By a line's index times the number of rows plus a row's: the points of the line, 1 where it passes over that row or under it. */
  over: Map<number, Uint8Array>;
  /** For each line, the nodes near it where roads turn back on one another, and for each node whether it is where the two sides of one road meet: see `turnings`. */
  turns: Turn[][];
  sides: Uint8Array;
}

/** A node where roads turn back on one another, as it bears on one line: see `turnings`. */
interface Turn {
  node: number;
  /** How far from the node the nearer end of the line is, along the road, and whether the node is beyond its end. */
  from: number;
  ahead: boolean;
}

/**
 * The nodes where one-way roads turn back on one another: one ends there and another begins that
 * heads back the way the first came, or two leave it opposite ways, or two come to it so. Where
 * that is one road in and one road out, the two are the two sides of a divided road, which is one
 * road past the node (`sides`). Anywhere else the roads there are the legs of a junction. For each
 * line (`turns`), the nodes of that kind it leads to or from within `OPENING` metres, through
 * whatever one-way roads run on into each other on the way, whatever else comes to the nodes
 * between them.
 */
function turnings(lines: readonly Line[], nodeCount: number): { turns: Turn[][]; sides: Uint8Array } {
  const { into, outOf } = meetings(lines, nodeCount);
  const turns: Turn[][] = lines.map(() => []);
  const sides = new Uint8Array(nodeCount);
  const walk = (first: number, forward: boolean, node: number): void => {
    const todo: [number, number][] = [[first, 0]];
    while (todo.length) {
      const [id, gone] = todo.pop()!;
      if (turns[id].some((turn) => turn.node === node)) continue;
      turns[id].push({ node, from: gone, ahead: !forward });
      const far = gone + lines[id].edge.len;
      if (far >= OPENING) continue;
      const heading = directionAt(lines[id].pts, forward);
      for (const on of (forward ? outOf : into)[forward ? lines[id].edge.b : lines[id].edge.a]) {
        if (dot(heading, directionAt(lines[on].pts, !forward)) > Math.cos(SHALLOW)) todo.push([on, far]);
      }
    }
  };
  for (let node = 0; node < nodeCount; node += 1) {
    // The way each road there runs as it comes to the node, or as it leaves.
    const ins = into[node].map((id) => directionAt(lines[id].pts, true));
    const outs = outOf[node].map((id) => directionAt(lines[id].pts, false));
    const back = (list: [number, number][], others: [number, number][], same: boolean): boolean => list.some((d, i) => others.some((o, j) => (!same || j > i) && dot(d, o) < 0));
    if (!back(ins, outs, false) && !back(ins, ins, true) && !back(outs, outs, true)) continue;
    if (ins.length === 1 && outs.length === 1) sides[node] = 1;
    for (const id of outOf[node]) walk(id, true, node);
    for (const id of into[node]) walk(id, false, node);
  }
  return { turns, sides };
}

/** How far a point is from the nearest of some lines. */
function offLines(lines: readonly Line[], which: readonly number[], x: number, y: number): number {
  let best = Infinity;
  for (const id of which) {
    const pts = lines[id].pts;
    for (let i = 0; i + 3 < pts.length; i += 3) {
      const dx = pts[i + 3] - pts[i];
      const dy = pts[i + 4] - pts[i + 1];
      const l2 = dx * dx + dy * dy;
      const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((x - pts[i]) * dx + (y - pts[i + 1]) * dy) / l2)) : 0;
      best = Math.min(best, Math.hypot(x - pts[i] - dx * t, y - pts[i + 1] - dy * t));
    }
  }
  return best;
}

/**
 * Where one road passes over another, or under it: where the map draws the two lines across each
 * other and has no node there, since roads that cross on one level meet at a node. A road is not
 * beside what it is over, whatever the map build guessed their heights to be, so it is not moved
 * off it there: from where it comes nearer than their lanes would lie side by side, across, and
 * for as long as it goes on drawing away on the other side. Two roads that meet at a node cross
 * near it only because the map draws both to the middle of the road there, which is for `joins`.
 */
function passings(lines: readonly Line[], all: readonly number[][], beside: Map<number, Join[]>, nodeCount: number): Passing {
  const rowOf = new Int32Array(lines.length).fill(-1);
  all.forEach((row, r) => row.forEach((id) => (rowOf[id] = r)));
  const over = new Map<number, Uint8Array>();
  const grid = index(lines);
  const seen = new Set<number>();
  /** Line `id` crosses line `other` on the stretch after its point `k`. */
  const pass = (id: number, k: number, other: number): void => {
    const pts = lines[id].pts;
    const row = all[rowOf[other]];
    const need = lines[id].half + lines[other].half + MEDIAN;
    const key = id * all.length + rowOf[other];
    let flags = over.get(key);
    if (!flags) over.set(key, (flags = new Uint8Array(pts.length / 3)));
    for (const dir of [1, -1]) {
      let was = -1;
      for (let j = dir > 0 ? k + 1 : k; j >= 0 && j < flags.length; j += dir) {
        const off = offLines(lines, row, pts[j * 3], pts[j * 3 + 1]);
        if (off >= need || off < was + STILL_AWAY) break;
        flags[j] = 1;
        was = off;
      }
    }
  };
  for (const list of grid.cells.values()) {
    for (let p = 0; p < list.length; p += 2) {
      const sLine = list[p], sK = list[p + 1];
      for (let q = p + 2; q < list.length; q += 2) {
        const tLine = list[q], tK = list[q + 1];
        if (sLine === tLine) continue;
        const pair = (sLine * 4096 + sK) * 16777216 + tLine * 4096 + tK;
        if (seen.has(pair)) continue;
        seen.add(pair);
        if (beside.has(sLine * lines.length + tLine) || beside.has(tLine * lines.length + sLine)) continue;
        const a = lines[sLine].pts;
        const b = lines[tLine].pts;
        const [i, j] = [sK * 3, tK * 3];
        const [ax, ay, bx, by] = [a[i + 3] - a[i], a[i + 4] - a[i + 1], b[j + 3] - b[j], b[j + 4] - b[j + 1]];
        const cross = ax * by - ay * bx;
        if (Math.abs(cross) < 1e-9) continue;
        const u = ((b[j] - a[i]) * by - (b[j + 1] - a[i + 1]) * bx) / cross;
        const v = ((b[j] - a[i]) * ay - (b[j + 1] - a[i + 1]) * ax) / cross;
        if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
        // Near a node the two share, the map's lines cross for being drawn to it.
        const [x, y] = [a[i] + ax * u, a[i + 1] + ay * u];
        const [e, o] = [lines[sLine].edge, lines[tLine].edge];
        const shared = [e.a === o.a || e.a === o.b ? 0 : -1, e.b === o.a || e.b === o.b ? a.length - 3 : -1];
        if (shared.some((end) => end >= 0 && Math.hypot(x - a[end], y - a[end + 1]) < SPREAD)) continue;
        pass(sLine, sK, tLine);
        pass(tLine, tK, sLine);
      }
    }
  }
  return { rowOf, rows: all.length, over, ...turnings(lines, nodeCount) };
}

/** One road too near another at one of its points. */
interface Want {
  /** The way it is to move. */
  x: number;
  y: number;
  /** How far, if the two are side by side there. */
  by: number;
  /** How far with the lane counted that the other road gains on this side a little further on, or has just lost: 0 if it gains none. */
  lead: number;
  /** The row the other road is in. */
  row: number;
  /**
   * They are side by side there: within `LEVEL` of each other's height, and the other road itself
   * beside the point, not only the way it would carry on past where the map ends.
   */
  level: boolean;
}

/**
 * Move the one-way roads apart wherever two run alongside nearer than their lanes need: the lesser
 * of two that run the same way gives way to the greater, and two that run opposite ways move by
 * half each. Returns the furthest any point was moved.
 *
 * Two roads are side by side only where they are within `LEVEL` of each other's height, and a road
 * that ends where the map does has nothing beside it past its end. Left at that, a road would step
 * sideways where another comes down beside it, and where the other side of a divided road begins.
 * So with `easing`, done once before any of the above, each road is moved by what leads up to such
 * a step instead: by what it will be moved where the two are first side by side, less and less
 * over `SPREAD` back along it from there, and never by more than would put the two side by side.
 * Likewise beside a road that gains a lane on this side at a node, or loses one: the lane is
 * counted from `SPREAD` before the node, or from the start of that piece of road if that is
 * nearer, a little of it at first and all of it at the node; and for as far after a node where one
 * is lost.
 */
function apart(lines: Line[], sides: Map<number, number>, beside: Map<number, Join[]>, passing: Passing, easing: boolean): number {
  const grid = index(lines, easing ? SPREAD : 0);
  const pushes: { line: number; k: number; x: number; y: number }[] = [];
  const found = newNearby(lines.length);
  let furthest = 0;
  // How far along each line each of its points is.
  const along = lines.map((line) => {
    const cum = [0];
    if (line.fitted) for (let k = 3; k < line.pts.length; k += 3) cum.push(cum[cum.length - 1] + Math.hypot(line.pts[k] - line.pts[k - 3], line.pts[k + 1] - line.pts[k - 2]));
    return cum;
  });
  lines.forEach((line, id) => {
    if (!line.fitted) return;
    const pts = line.pts;
    const n = pts.length / 3;
    const cum = along[id];
    const wants: Want[][] = [];
    // Where the road it is a slip road of holds it, and at its start and at its end which side of that road it is on and what the two part from or join into: see `ledAway`.
    const held = new Uint8Array(n);
    const slip = [0, 0];
    const third = [-1, -1];
    for (let k = 0; k < n; k += 1) {
      const i = k * 3;
      const x = pts[i];
      const y = pts[i + 1];
      const z = pts[i + 2];
      // The way the line runs at this point: along the stretches either side of it.
      const a = Math.max(0, k - 1) * 3;
      const b = Math.min(n - 1, k + 1) * 3;
      const al = Math.hypot(pts[b] - pts[a], pts[b + 1] - pts[a + 1]) || 1;
      const heading = [(pts[b] - pts[a]) / al, (pts[b + 1] - pts[a + 1]) / al];
      // The stretches of other lines near enough to matter, by line.
      nearby(grid, id, x, y, found);
      const wanted: Want[] = [];
      wants.push(wanted);
      for (let f = 0; f < found.used.length; f += 1) {
        const otherId = found.used[f];
        const stretches = found.lists[otherId];
        const other = lines[otherId];
        const e = line.edge;
        const o = other.edge;
        // One carries on as the other: they meet end to end, and are not side by side.
        const inLine = e.b === o.a || e.a === o.b;
        // They join at one node or part at one: side by side right up to it.
        const together = e.b === o.b || e.a === o.a;
        const key = id * lines.length + otherId;
        const meet = beside.get(key);
        // Where one joins the other at a node or leaves it there, the map draws both from the node itself, at whatever angle.
        const meeting = meet !== undefined && ((e.a === o.a && cum[k] < SIDE_REACH) || (e.b === o.b && cum[n - 1] - cum[k] < SIDE_REACH));
        const near = nearest(other, grid.segs[otherId]!, stretches, x, y, z, heading, together || inLine ? END_REACH : 0, easing ? SPREAD : 0, meeting);
        if (!near || near.distance > REACH) continue;
        if (inLine && near.same) continue;
        const row = passing.rowOf[otherId];
        if (passing.over.get(id * passing.rows + row)?.[k]) continue;
        let need = line.half + other.half + (near.same ? 0 : MEDIAN);
        let ax = near.x;
        let ay = near.y;
        // How far it is from the other line, on the side of it that it belongs.
        let off = near.distance;
        const joined = near.same ? meet : undefined;
        // Whether the other road is on the same ground here: only then is this one moved off it in the pass that moves lines.
        const level = near.dz <= LEVEL && near.beyond === 0;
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
          if (joined?.[0].yields) {
            for (const j of joined) {
              if (j.from !== 0) continue;
              slip[j.ahead ? 1 : 0] = j.right;
              third[j.ahead ? 1 : 0] = j.third;
            }
            if (off < need + HELD) held[k] = 1;
          }
        } else if (near.distance < 1) {
          // On top of the other line: away to the side its own line comes from. One that lies along
          // a road going the other way for all its length is that road's other side: on its left.
          const away = sideOf(line, k, other, stretches) ?? (near.same ? null : [-near.uy, near.ux]);
          if (!away) continue;
          [ax, ay] = away;
        } else {
          ax /= near.distance;
          ay /= near.distance;
        }
        if (!near.same) {
          // Near a node where the two turn back on each other. The two sides of a road that is one
          // road past the node: their lanes side by side there, as they are on the one road, and
          // the median between them opening from it. The legs of a junction: not side by side at
          // the node at all, and no nearer side by side for being near it.
          let shut = 0;
          let sides = false;
          for (const turn of passing.turns[id]) {
            if (!passing.turns[otherId].some((t) => t.node === turn.node)) continue;
            const by = fade((turn.from + (turn.ahead ? cum[n - 1] - cum[k] : cum[k])) / OPENING);
            if (by <= shut) continue;
            shut = by;
            sides = passing.sides[turn.node] === 1;
          }
          need = sides ? need - MEDIAN * shut : need * (1 - shut);
        }
        // The lane the other road gains on this side a little further on, or has just lost.
        let lane = 0;
        if (easing && !near.beyond) {
          const [after, before] = ax * near.uy - ay * near.ux > 0 ? [other.wider[0], other.wider[2]] : [other.wider[1], other.wider[3]];
          const length = along[otherId][along[otherId].length - 1];
          const from = along[otherId][near.k] + near.t;
          const span = Math.min(SPREAD, length);
          lane = Math.max(after * fade((length - from) / span), before * fade(from / span));
        }
        if (off >= need + lane - 1e-6) continue;
        const share = joined ? (joined[0].yields ? 1 : 0) : !near.same || line.rank === other.rank ? 0.5 : line.rank < other.rank ? 1 : 0;
        wanted.push({ x: ax, y: ay, by: Math.max(0, need - off) * share, lead: lane > 0 ? (need + lane - off) * share : 0, row, level });
      }
    }
    if (easing) {
      // Where each row of roads is side by side with this one, and how far it is moved off it there.
      const levels = new Map<number, [number, number][]>();
      wants.forEach((wanted, k) => {
        for (const w of wanted) {
          if (!w.level) continue;
          const list = levels.get(w.row);
          if (list) list.push([cum[k], w.by]);
          else levels.set(w.row, [[cum[k], w.by]]);
        }
      });
      wants.forEach((wanted, k) => {
        for (const w of wanted) {
          let led = 0;
          if (!w.level) for (const [at, by] of levels.get(w.row) ?? []) led = Math.max(led, by * fade(Math.abs(at - cum[k]) / SPREAD));
          w.by = w.level ? w.lead : Math.min(w.by, led);
        }
      });
    }
    const moved = new Float64Array(2 * n);
    wants.forEach((wanted, k) => {
      // Each push in turn, the longest first, as far as the ones before it have not already gone.
      let px = 0;
      let py = 0;
      const counted = wanted.filter((w) => (easing || w.level) && w.by > 1e-6).sort((p, q) => q.by - p.by);
      for (const w of counted) {
        const more = w.by - (px * w.x + py * w.y);
        if (more > 0) {
          px += w.x * more;
          py += w.y * more;
        }
      }
      moved[k * 2] = px;
      moved[k * 2 + 1] = py;
    });
    if (!easing) {
      if (slip[0]) ledAway(line, lines[third[0]], moved, cum, held, false, slip[0]);
      if (slip[1]) ledAway(line, lines[third[1]], moved, cum, held, true, slip[1]);
    }
    for (let k = 0; k < n; k += 1) if (moved[k * 2] !== 0 || moved[k * 2 + 1] !== 0) pushes.push({ line: id, k, x: moved[k * 2], y: moved[k * 2 + 1] });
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

/**
 * Lead a slip road from its place beside the road it leaves to the line the map draws it on, or in
 * from that line to its place beside the road it joins (`atEnd`), as a lane is led: with no swerve.
 *
 * The map draws a slip road from the middle of the road it leaves, and often steeply: in fifty
 * metres to where the slip road has drawn clear. Kept no nearer that road than their lanes lie
 * side by side and otherwise left on the map's line, it would run along the road until the map's
 * line came out past it, turn out along that line, and turn back where the map's line does: ten or
 * fifteen degrees each way within forty metres, where the road itself leads off at three or four.
 * The map is not saying that. Its first corner after the node is where the slip road has got to,
 * and its line from the node to there is drawn to the middle of the road only because that is
 * where the node is.
 *
 * So from its place at the node to the first corner of the map's line at or past where the road
 * stops holding it, the line is the one that bends least: it leaves the node the way the road
 * `third` runs there, which is the road the lanes come from, and comes to that corner the way the
 * line goes on from it. That is a straight lead where the map's line turns back at the corner to
 * run beside the road, and a curve where it goes on bearing away. Nowhere is it nearer the road
 * than it was. A slip road the road holds for as far as would bring it back to the map's line at
 * no more than `AWAY` leaves it gently already, and is left as it is.
 *
 * `moved` is how far each of its points is to be moved this time, `held` which of them the road
 * holds, and `right` the side of the road it is on.
 */
function ledAway(line: Line, third: Line, moved: Float64Array, cum: readonly number[], held: Uint8Array, atEnd: boolean, right: number): void {
  const pts = line.pts;
  const corner = line.corner;
  const n = held.length;
  if (!corner || n < 3) return;
  /** The point `j` places out from the node, how far along the road it is from it, and where it will be. */
  const at = (j: number): number => (atEnd ? n - 1 - j : j);
  const out = (j: number): number => (atEnd ? cum[n - 1] - cum[at(j)] : cum[at(j)]);
  const x = (j: number): number => pts[at(j) * 3] + moved[at(j) * 2];
  const y = (j: number): number => pts[at(j) * 3 + 1] + moved[at(j) * 2 + 1];
  let free = 1;
  while (free < n && held[at(free)]) free += 1;
  if (free === n) return;
  const mapped = line.edge.pts;
  const node = atEnd ? mapped.length - 3 : 0;
  if (out(free) * AWAY >= Math.hypot(x(0) - mapped[node], y(0) - mapped[node + 1])) return;
  let last = free;
  while (last < n - 1 && !corner[at(last)] && out(last) < SPREAD) last += 1;
  if (last < 2) return;
  // Along the straight line from the one to the other, and across it away from the road.
  const side = atEnd ? -right : right;
  const length = Math.hypot(x(last) - x(0), y(last) - y(0));
  if (length < 1) return;
  const [ux, uy] = [(x(last) - x(0)) / length, (y(last) - y(0)) / length];
  const [ox, oy] = [uy * side, -ux * side];
  /** How fast a line running (`dx`, `dy`) on the way out from the node goes away from the road, for each metre along. */
  const slope = (dx: number, dy: number): number => (dx * ox + dy * oy) / Math.max(1e-6, dx * ux + dy * uy);
  // The way out from the node is the way the roads run where the slip road leaves, and against it where it joins.
  const way = atEnd ? -1 : 1;
  const from = directionAt(third.pts, !atEnd);
  const on = last < n - 1 ? [x(last + 1) - x(last), y(last + 1) - y(last)] : directionAt(mapped, !atEnd).map((d) => d * way);
  const [first, onward] = [slope(from[0] * way, from[1] * way), slope(on[0], on[1])];
  const [x0, y0] = [x(0), y(0)];
  for (let j = 1; j < last; j += 1) {
    const along = (x(j) - x0) * ux + (y(j) - y0) * uy;
    const t = Math.max(0, Math.min(1, along / length));
    // The curve of least bending between two places, given the way it runs at each.
    const across = Math.max((x(j) - x0) * ox + (y(j) - y0) * oy, length * (first * t * (1 - t) * (1 - t) - onward * t * t * (1 - t)));
    const k = at(j);
    moved[k * 2] = x0 + ux * along + ox * across - pts[k * 3];
    moved[k * 2 + 1] = y0 + uy * along + oy * across - pts[k * 3 + 1];
  }
}

/** Which points of a line are corners of it: where it turns by more than `CORNER`. */
function cornersOf(pts: readonly number[]): Uint8Array {
  const n = pts.length / 3;
  const corner = new Uint8Array(n);
  for (let k = 1; k + 1 < n; k += 1) {
    const [ax, ay] = [pts[k * 3] - pts[k * 3 - 3], pts[k * 3 + 1] - pts[k * 3 - 2]];
    const [bx, by] = [pts[k * 3 + 3] - pts[k * 3], pts[k * 3 + 4] - pts[k * 3 + 1]];
    if (Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) > CORNER) corner[k] = 1;
  }
  return corner;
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
  const found = newNearby(lines.length);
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
    for (let f = 0; f < found.used.length; f += 1) {
      const otherId = found.used[f];
      if (!to.has(rowOf[otherId])) continue;
      const stretches = found.lists[otherId];
      const other = lines[otherId];
      const e = line.edge;
      const o = other.edge;
      const near = nearest(other, grid.segs[otherId]!, stretches, pts[i], pts[i + 1], pts[i + 2], along, e.b === o.b || e.a === o.a ? END_REACH : 0);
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

interface NearbyScratch {
  seen: Int32Array;
  lists: number[][];
  used: number[];
  mark: number;
}

function newNearby(lineCount: number): NearbyScratch {
  return { seen: new Int32Array(lineCount), lists: Array.from({ length: lineCount }, () => []), used: [], mark: 0 };
}

/** The stretches of the other lines near a point of line `id`, by line, into `found`. */
function nearby(grid: StretchGrid, id: number, x: number, y: number, found: NearbyScratch): void {
  const mark = (found.mark += 1);
  const { seen, lists, used } = found;
  used.length = 0;
  const cx = Math.floor(x / CELL);
  const cy = Math.floor(y / CELL);
  const cells = grid.cells;
  for (let gx = -1; gx <= 1; gx += 1) {
    const xBase = (cx + gx) * 65537;
    for (let gy = -1; gy <= 1; gy += 1) {
      const cell = cells.get(xBase + cy + gy);
      if (!cell) continue;
      for (let m = 0; m < cell.length; m += 2) {
        const line = cell[m];
        if (line === id) continue;
        const k = cell[m + 1];
        const list = lists[line];
        if (seen[line] !== mark) {
          seen[line] = mark;
          list.length = 0;
          list.push(k);
          used.push(line);
        } else if (!list.includes(k)) {
          list.push(k);
        }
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
  const found = newNearby(lines.length);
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
      for (let f = 0; f < found.used.length; f += 1) {
        const otherId = found.used[f];
        const stretches = found.lists[otherId];
        const other = lines[otherId];
        const e = line.edge;
        const o = other.edge;
        if (e.b === o.a || e.a === o.b) continue;
        const near = nearest(other, grid.segs[otherId]!, stretches, pts[i], pts[i + 1], pts[i + 2], along, e.b === o.b || e.a === o.a ? END_REACH : 0);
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
  // How many roads come to each node: one only where the map ends.
  const coming = new Uint16Array(roads.nodes.length);
  for (const edge of roads.edges) {
    coming[edge.a] += 1;
    coming[edge.b] += 1;
  }
  const lines: Line[] = roads.edges.map((edge) => ({
    edge,
    pts: edge.pts,
    fitted: edge.back === 0 && !LEFT_ALONE.has(edge.cls) && !edge.tunnel && edge.pts.length >= 6,
    half: lanesWidth(edge) / 2,
    rank: (edge.lanes + edge.back) * 10 + CLASS_RANK[edge.cls],
    changed: false,
    lifted: false,
    openStart: coming[edge.a] === 1,
    openEnd: coming[edge.b] === 1,
    wider: [0, 0, 0, 0],
  }));
  const chain = chains(lines, roads.nodes.length);
  lines.forEach((line, id) => {
    const [on, from] = [chain.next[id], chain.prev[id]];
    if (on >= 0 && chain.plain[line.edge.b]) {
      const more = lines[on].half - line.half;
      line.wider[0] = Math.max(0, more + chain.step[id]);
      line.wider[1] = Math.max(0, more - chain.step[id]);
    }
    if (from >= 0 && chain.plain[line.edge.a]) {
      const more = lines[from].half - line.half;
      line.wider[2] = Math.max(0, more - chain.step[from]);
      line.wider[3] = Math.max(0, more + chain.step[from]);
    }
  });
  const beside = joins(lines, chain);
  for (const [i, drifts] of steps(lines, chain)) {
    lines[i].pts = drifted(finer(lines[i].pts), drifts);
    lines[i].changed = true;
  }
  // A line that is moved needs points often enough to follow what it is moved away from.
  const trial: Line[] = lines.map((line) => ({ ...line, pts: line.fitted ? finer(line.pts) : line.pts, changed: false }));
  for (const line of trial) if (line.fitted) line.corner = cornersOf(line.pts);
  const sides = new Map<number, number>();
  const passing = passings(trial, rows(trial, chain), beside, roads.nodes.length);
  apart(trial, sides, beside, passing, true);
  for (let pass = 0; pass < PASSES; pass += 1) if (apart(trial, sides, beside, passing, false) < 0.02) break;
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
