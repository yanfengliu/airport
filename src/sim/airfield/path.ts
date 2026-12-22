// A path: the line one aircraft follows across the airfield, with the speed it may hold along it
// and the ground its fuselage passes over on the way, tile by tile.

import type { TaxiNet } from './net.ts';
import { CONFIG } from '../config.ts';
import { dockAt, rollingPose, segmentAt, wheelTrack, type WheelTrack } from './wheel-track.ts';

/** Metres of centreline either side of a node that a body near it blocks for crossing traffic. */
export const NODE_CLEARANCE = 14;
const ACCEL = 0.9;
const DECEL = 1.1;
/** Metres between the places along a path at which the fuselage's ground is worked out. */
const SWEEP_STEP = 2.5;

export interface Piece {
  /** x, y pairs in the direction of travel. */
  pts: readonly number[];
  speed: number;
  /** Block this piece lies on, if it is on the network. */
  block?: number;
  /** Arc this piece follows, when it follows one in the direction of travel. */
  arc?: number;
  /** Node at the end of the piece, if it ends on one. */
  endNode?: number;
}

/** The aircraft a path is for: how long it is, and whether it follows the path tail first. */
export interface Shape {
  length: number;
  /** Distance of the nose behind the lead point going forwards, or of the tail behind it going tail first. */
  front: number;
  reversing: boolean;
  /** Mean main wheel station in metres forward of fuselage centre. */
  axle?: number;
  /** Distance from the effective main axle to the tug at the nose wheels. */
  base?: number;
}

interface Pace {
  cum: number[];
  limit: number[];
  clock: number[];
}

export interface Path {
  pts: number[];
  cum: number[];
  /** Speed limit on the segment that starts at each point. */
  limit: number[];
  total: number;
  /** Arcs followed, with the distance at which each starts. */
  arcs: number[];
  arcStart: number[];
  /** Straight and turn speed limits and nominal seconds at each speed change. */
  pace: Pace;
  track: WheelTrack;
  /** Maximum absolute steering curvature seen in the ground sweep (1/m). */
  curvature: number;
  shape: Shape;
  /** Where along the path the aircraft is put on it; the ground is known from here on. */
  origin: number;
  /**
   * The ground the fuselage passes over: each tile once, in the order the lead point comes to them,
   * with the lead point's distance when the fuselage first covers the tile and when it has left it.
   */
  tiles: Int32Array;
  from: Float64Array;
  to: Float64Array;
  /** Indices into `tiles` in the order the tail leaves them. */
  byTo: Int32Array;
  /** Index into `tiles` of each tile on the path. */
  index: Map<number, number>;
}

export interface PathPoint {
  x: number;
  y: number;
  heading: number;
}

export interface Fuselage {
  /** Nose and tail. */
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  /** The point half a length behind the nose, and the way the aircraft faces. */
  x: number;
  y: number;
  heading: number;
  /** False when the path is too short behind the aircraft to give it a direction. */
  ok: boolean;
  /** Signed main-wheel travel (m) and yaw (rad) per metre of lead-point travel. */
  travel: number;
  turn: number;
}

export function newFuselage(): Fuselage {
  return { nx: 0, ny: 0, tx: 0, ty: 0, x: 0, y: 0, heading: 0, ok: false, travel: 0, turn: 0 };
}

/**
 * Join pieces into one path for an aircraft put on it with its lead point at `origin`, and work
 * out the ground it will pass over from there to the end.
 */
export function buildPath(net: TaxiNet, pieces: readonly Piece[], shape: Shape, origin: number, dock?: Fuselage): Path {
  const pts: number[] = [];
  const cum: number[] = [];
  const limit: number[] = [];
  const arcs: number[] = [];
  const arcStart: number[] = [];
  let s = 0;
  for (const piece of pieces) {
    const from = s;
    for (let i = 0; i < piece.pts.length; i += 2) {
      const x = piece.pts[i];
      const y = piece.pts[i + 1];
      if (pts.length) {
        const d = Math.hypot(x - pts[pts.length - 2], y - pts[pts.length - 1]);
        if (d < 0.02) continue;
        s += d;
        // The segment that ends at this point belongs to this piece.
        limit[limit.length - 1] = piece.speed;
      }
      pts.push(x, y);
      cum.push(s);
      limit.push(piece.speed);
    }
    if (piece.arc !== undefined) {
      arcs.push(piece.arc);
      arcStart.push(from);
    }
  }
  const path: Path = {
    pts,
    cum,
    limit,
    total: s,
    arcs,
    arcStart,
    track: wheelTrack(pts, cum, shape),
    curvature: 0,
    pace: { cum, limit, clock: [] },
    shape,
    origin: Math.min(origin, s),
    tiles: new Int32Array(0),
    from: new Float64Array(0),
    to: new Float64Array(0),
    byTo: new Int32Array(0),
    index: new Map(),
  };
  const end = shape.reversing ? path.origin : path.total;
  if (end >= path.track.lag) dockAt(path, end, dock ?? stopPose(path, end, sweepBody));
  sweep(net, path);
  return path;
}

/** Seconds to each point for a run from standstill at the start to a stop at the end. */
function freeRun(cum: readonly number[], limit: readonly number[]): number[] {
  const n = cum.length;
  const v = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i += 1) v[i] = Math.min(limit[i], limit[i - 1], Math.sqrt(v[i - 1] * v[i - 1] + 2 * ACCEL * (cum[i] - cum[i - 1])));
  v[n - 1] = 0;
  for (let i = n - 2; i >= 0; i -= 1) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * DECEL * (cum[i + 1] - cum[i])));
  const clock = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i += 1) clock[i] = clock[i - 1] + (cum[i] - cum[i - 1]) / Math.max(1.5, (v[i - 1] + v[i]) / 2);
  return clock;
}

// Coalesce speed limits from the same samples used to reserve the ground.
// Distances for routing, slices and runway changes stay on the original line.
function paced(path: Path, caps: number[]): Pace {
  if (!caps.length) return { cum: path.cum, limit: path.limit, clock: freeRun(path.cum, path.limit) };
  const cum: number[] = [];
  const limit: number[] = [];
  let segment = -1;
  let j = 0;
  let cap = Infinity;
  while (segment + 1 < path.cum.length || j <= caps.length) {
    const a = path.cum[segment + 1] ?? Infinity;
    const b = j <= caps.length ? path.origin + j * SWEEP_STEP : Infinity;
    const s = Math.min(a, b);
    if (s > path.total) break;
    if (a === s) ++segment;
    if (b === s) cap = caps[j++] ?? Infinity;
    const v = Math.min(path.limit[segment], cap);
    if (a === s || v !== limit[limit.length - 1]) {
      cum.push(s);
      limit.push(v);
    }
  }
  return { cum, limit, clock: freeRun(cum, limit) };
}

/** Reusable stamp-based scratch buffers for `sweep` (synchronous, non-reentrant). */
let sweepStamp = 0;
let sweepMark = new Uint32Array(0);
let sweepFirst = new Float64Array(0);
let sweepLast = new Float64Array(0);
const sweepOrder: number[] = [];
const sweepBody = newFuselage();
const sweepFound: number[] = [];

/** Work out the tiles the fuselage covers from the path's origin to its end. */
function sweep(net: TaxiNet, path: Path): void {
  const grid = net.grid;
  const count = grid.count;
  if (sweepMark.length < count) {
    sweepMark = new Uint32Array(count);
    sweepFirst = new Float64Array(count);
    sweepLast = new Float64Array(count);
    sweepStamp = 0;
  }
  sweepStamp += 1;
  if (sweepStamp === 0xffffffff) {
    sweepMark.fill(0);
    sweepStamp = 1;
  }
  const stamp = sweepStamp;
  const mark = sweepMark;
  const first = sweepFirst;
  const last = sweepLast;
  const order = sweepOrder;
  order.length = 0;
  const body = sweepBody;
  const found = sweepFound;
  const total = path.total;
  const origin = path.origin;
  const caps: number[] = [];
  const tug = path.shape.reversing ? path.shape.base : 0;
  let segment = segmentAt(path.cum, origin);
  for (let s = origin, i = 0; ; s = Math.min(total, s + SWEEP_STEP), i++) {
    fuselageAt(path, s, body);
    while (segment + 1 < path.cum.length && path.cum[segment + 1] <= s) ++segment;
    const yaw = Math.abs(body.turn);
    if (yaw > 0) path.curvature = Math.max(path.curvature, yaw / Math.abs(body.travel));
    const v = path.limit[segment];
    // The axle covers |travel| metres for each metre of route. Its normal
    // acceleration is axle speed times yaw rate. Meet both limits before
    // reaching the turn, allowing for one simulation tick and sampling.
    // The tractor travels faster than the main axle while it swings the
    // nose around. The push speed is the tractor's limit, even in a turn.
    const drawbar = tug ? body.travel * body.travel + (tug*yaw) ** 2 : 0;
    if (drawbar > 1.0001 || yaw * v > CONFIG.taxi.turnRate || yaw * Math.abs(body.travel) * v * v > CONFIG.taxi.sideways) {
      let cap = drawbar > 1.0001 ? v / Math.sqrt(drawbar) : v;
      if (yaw) cap = Math.min(cap, CONFIG.taxi.turnRate / yaw, Math.sqrt(CONFIG.taxi.sideways / (yaw * Math.abs(body.travel))));
      const lead = Math.ceil(cap * CONFIG.dt / SWEEP_STEP + .5);
      for (let j = Math.max(0, i - lead); j <= i; ++j) caps[j] = Math.min(caps[j] ?? Infinity, cap);
    }
    found.length = 0;
    grid.cover(body.nx, body.ny, body.tx, body.ty, found);
    for (let j = 0; j < found.length; j += 1) {
      const tile = found[j];
      if (mark[tile] !== stamp) {
        mark[tile] = stamp;
        first[tile] = s;
        order.push(tile);
      }
      last[tile] = s;
    }
    if (s >= total) break;
  }
  path.pace = paced(path, caps);
  const n = order.length;
  const tiles = new Int32Array(n);
  const from = new Float64Array(n);
  const to = new Float64Array(n);
  const idx = path.index;
  const byToArr = new Array<number>(n);
  for (let i = 0; i < n; i += 1) {
    const tile = order[i];
    tiles[i] = tile;
    const f = first[tile];
    const l = last[tile];
    // What is covered where the aircraft is put on the path is covered from the start.
    from[i] = f <= origin ? -Infinity : f - SWEEP_STEP;
    // What is still covered at the end of the path is never left on this path.
    to[i] = l >= total ? Infinity : l + SWEEP_STEP;
    idx.set(tile, i);
    byToArr[i] = i;
  }
  path.tiles = tiles;
  path.from = from;
  path.to = to;
  byToArr.sort((p, q) => to[p] - to[q] || p - q);
  path.byTo = Int32Array.from(byToArr);
}

export function pointAt(path: Path, s: number, out: PathPoint): PathPoint {
  const clamped = Math.max(0, Math.min(path.total, s));
  const i = segmentAt(path.cum, clamped);
  const span = path.cum[i + 1] - path.cum[i] || 1;
  const t = (clamped - path.cum[i]) / span;
  const x0 = path.pts[i * 2];
  const y0 = path.pts[i * 2 + 1];
  const x1 = path.pts[i * 2 + 2];
  const y1 = path.pts[i * 2 + 3];
  out.x = x0 + (x1 - x0) * t;
  out.y = y0 + (y1 - y0) * t;
  out.heading = Math.atan2(y1 - y0, x1 - x0);
  return out;
}

const scratchA: PathPoint = { x: 0, y: 0, heading: 0 };
const scratchB: PathPoint = { x: 0, y: 0, heading: 0 };

/** The original stop placement keeps the parked door and bridge lined up.
 * It also handles the incomplete path prefix before an aircraft fits. */
function stopPose(path: Path, s: number, out: Fuselage): Fuselage {
  const { length, front, reversing } = path.shape;
  const nose = reversing ? s - front - length : s - front;
  const sign = reversing ? 1 : -1;
  const a = pointAt(path, nose + sign * 0.12 * length, scratchA);
  const b = pointAt(path, nose + sign * 0.55 * length, scratchB);
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  out.ok = dx * dx + dy * dy > 0.01;
  // With no room behind it on the path the aircraft faces the way the path runs there.
  out.heading = out.ok ? Math.atan2(dy, dx) : a.heading + (reversing ? Math.PI : 0);
  out.travel = reversing ? -1 : 1;
  out.turn = 0;
  out.x = a.x + (b.x - a.x) * 0.88;
  out.y = a.y + (b.y - a.y) * 0.88;
  const ux = Math.cos(out.heading);
  const uy = Math.sin(out.heading);
  out.nx = out.x + (ux * length) / 2;
  out.ny = out.y + (uy * length) / 2;
  out.tx = out.x - (ux * length) / 2;
  out.ty = out.y - (uy * length) / 2;
  return out;
}

/** The visible aircraft, ground ownership and runway clearance use this same pose. */
export function fuselageAt(path: Path, s: number, out: Fuselage): Fuselage {
  return s < path.track.lag ? stopPose(path, s, out) : rollingPose(path, s, out);
}

/** Nominal seconds for the lead point to run from distance a to distance b without stopping. */
export function runSeconds(path: Path, a: number, b: number): number {
  return clockAt(path, b) - clockAt(path, a);
}

function clockAt(path: Path, s: number): number {
  const clamped = Math.max(0, Math.min(path.total, s));
  const { cum, clock } = path.pace;
  const i = segmentAt(cum, clamped);
  const span = cum[i + 1] - cum[i] || 1;
  return clock[i] + (clock[i + 1] - clock[i]) * ((clamped - cum[i]) / span);
}

export function limitAt(path: Path, s: number): number {
  const { cum, limit } = path.pace;
  return limit[segmentAt(cum, s)];
}

/** Meet every lower limit ahead while retaining enough distance to stop. */
export function speedFor(path: Path, s: number, stop: number, decel: number): number {
  const { cum, limit } = path.pace;
  const j = segmentAt(cum, s);
  // Taxi advances by the new speed, then brakes again next tick. The
  // distance to stop from v is v(v + Δv)/(2a) for these discrete steps.
  // Using v² alone would double the deceleration on the final half-second.
  const dv = decel * CONFIG.dt;
  let allowed = Math.min(limit[j] * (limit[j] + dv), 2 * decel * Math.max(0, stop - s));
  for (let i = j + 1; i < cum.length - 1 && cum[i] < stop; i += 1) {
    const brake = 2 * decel * (cum[i] - s);
    if (brake >= allowed) break;
    allowed = Math.min(allowed, limit[i] * (limit[i] + dv) + brake);
  }
  return Math.sqrt(allowed + dv * dv / 4) - dv / 2;
}

/** The path's points from distance a to distance b as x, y pairs; reversed when b is less than a. */
export function slice(path: Path, a: number, b: number): number[] {
  const p: PathPoint = { x: 0, y: 0, heading: 0 };
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  pointAt(path, lo, p);
  const forward: number[] = [p.x, p.y];
  for (let i = 0; i < path.cum.length; i += 1) {
    if (path.cum[i] > lo + 0.05 && path.cum[i] < hi - 0.05) forward.push(path.pts[i * 2], path.pts[i * 2 + 1]);
  }
  pointAt(path, hi, p);
  forward.push(p.x, p.y);
  if (b >= a) return forward;
  const out: number[] = [];
  for (let i = forward.length - 2; i >= 0; i -= 2) out.push(forward[i], forward[i + 1]);
  return out;
}

/** One piece per arc, for a route on the network. */
export function arcPieces(net: TaxiNet, arcs: readonly number[]): Piece[] {
  return arcs.map((arc) => {
    const block = net.arcBlock(arc);
    return { pts: net.arcPoints(arc), speed: block.speed, block: block.id, arc, endNode: net.arcTo(arc) };
  });
}

/**
 * The pieces of `path` that lie between distances a and b, keeping which block each is on, so a
 * new path can start with the ground a body already covers. With b less than a they run backwards.
 */
export function coveredPieces(net: TaxiNet, path: Path, a: number, b: number, speed: number): Piece[] {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const pieces: Piece[] = [];
  let cursor = lo;
  for (let i = 0; i < path.arcs.length; i += 1) {
    const from = path.arcStart[i];
    const to = i + 1 < path.arcs.length ? path.arcStart[i + 1] : path.total;
    if (to <= lo || from >= hi) continue;
    if (from > cursor + 0.05) pieces.push({ pts: slice(path, cursor, from), speed });
    const startS = Math.max(lo, from);
    const endS = Math.min(hi, to);
    const piece: Piece = { pts: slice(path, startS, endS), speed, block: net.arcBlock(path.arcs[i]).id };
    if (endS >= to - 0.05) piece.endNode = net.arcTo(path.arcs[i]);
    pieces.push(piece);
    cursor = endS;
  }
  if (cursor < hi - 0.05) pieces.push({ pts: slice(path, cursor, hi), speed });
  if (b >= a) return pieces;
  // Backwards: reverse the order and each piece, and move each node to the piece that now ends on it.
  const reversed: Piece[] = [];
  for (let i = pieces.length - 1; i >= 0; i -= 1) {
    const source = pieces[i];
    const pts: number[] = [];
    for (let k = source.pts.length - 2; k >= 0; k -= 2) pts.push(source.pts[k], source.pts[k + 1]);
    const piece: Piece = { pts, speed };
    if (source.block !== undefined) piece.block = source.block;
    const before = i > 0 ? pieces[i - 1] : null;
    if (before?.endNode !== undefined) piece.endNode = before.endNode;
    reversed.push(piece);
  }
  return reversed;
}
