// The map draws many inside walls without their doors. Read as drawn, a passenger's only way
// into a gate room or a shop walled round on the map, or across a long partition, is through the
// wall. So the doors are worked out from the floor: wherever the way round a wall from one side of
// it to the other is longer than the way through, a doorway is cut in the middle of that stretch
// of wall, and again until no way through a wall is shorter than the way round. Pockets walled off
// from everything with nothing in them (a strip between a wall drawn along the facade and the
// building's edge, a closet) are not floor at all.

import type { IndoorFloor, IndoorWall } from '../../shared/layout.ts';
import { DIAGONAL, STRAIGHT, UNREACHABLE, type NavGrid } from '../behaviour/walking/grid.ts';

/** Width of a doorway worked out from the floor, metres. */
export const DOORWAY = 1.8;
/** A pocket is no bigger than this, in cells. */
const POCKET = 60;
/** Steps across a wall this close together, metres, are one stretch of it. */
const STRETCH = 3;
/** Rounds of doorways at most: each round's halve what is left of a stretch. */
const ROUNDS = 10;


/** The pieces of a grid's floor with its walls solid: a label for each cell, and each piece's size in cells. */
export function wallPieces(grid: NavGrid): { label: Int32Array; sizes: number[] } {
  const label = new Int32Array(grid.count).fill(-1);
  const sizes: number[] = [];
  for (let c = 0; c < grid.count; c += 1) {
    if (label[c] >= 0) continue;
    const stack = [c];
    label[c] = sizes.length;
    let size = 0;
    while (stack.length) {
      const at = stack.pop()!;
      size += 1;
      for (let k = 0; k < 8; k += 1) {
        const n = grid.neighbours[at * 8 + k];
        if (n >= 0 && label[n] < 0 && grid.through[at * 8 + k] === 0) {
          label[n] = sizes.length;
          stack.push(n);
        }
      }
    }
    sizes.push(size);
  }
  return { label, sizes };
}

/**
 * The pockets of each floor, as grid positions (row * cols + col): pieces of floor with the walls
 * solid that hold none of `held` (cells of each floor), are small, and touch at most one other
 * piece through their walls, so leaving them out cuts nothing off.
 */
export function pockets(grids: readonly NavGrid[], held: readonly (readonly number[])[]): Set<number>[] {
  return grids.map((grid, floor) => {
    const { label, sizes } = wallPieces(grid);
    const holds = new Set(held[floor].map((c) => label[c]));
    const touches = sizes.map(() => new Set<number>());
    for (let c = 0; c < grid.count; c += 1) {
      for (let k = 0; k < 8; k += 1) {
        const n = grid.neighbours[c * 8 + k];
        if (n >= 0 && label[n] !== label[c]) touches[label[c]].add(label[n]);
      }
    }
    const out = new Set<number>();
    for (let c = 0; c < grid.count; c += 1) {
      const piece = label[c];
      if (holds.has(piece) || sizes[piece] >= POCKET || touches[piece].size > 1) continue;
      out.add(Math.floor((grid.cy[c] - grid.y0) / grid.cell) * grid.cols + Math.floor((grid.cx[c] - grid.x0) / grid.cell));
    }
    return out;
  });
}

interface Segment {
  floor: IndoorFloor;
  /** The grids it stands in (`floorsOf` at its middle). */
  floors: readonly number[];
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Doorways cut in it, as pairs of fractions along it. */
  cuts: number[];
}

/** Minimum wall piece length kept after cutting doorways or service areas, metres (drops floating-point slivers). */
const MIN_PIECE = 0.02;

/** What is left of a segment between its doorways, as fractions along it. */
function pieces(s: Segment): [number, number][] {
  const len = Math.hypot(s.bx - s.ax, s.by - s.ay);
  if (len < MIN_PIECE) return [];
  const cuts: [number, number][] = [];
  for (let i = 0; i < s.cuts.length; i += 2) cuts.push([s.cuts[i], s.cuts[i + 1]]);
  cuts.sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  let at = 0;
  for (const [from, to] of cuts) {
    if ((from - at) * len >= MIN_PIECE) out.push([at, from]);
    at = Math.max(at, to);
  }
  if ((1 - at) * len >= MIN_PIECE) out.push([at, 1]);
  return out;
}

/** Where the step from p to q crosses the segment a-b, as a fraction along a-b, or -1. */
function crossing(px: number, py: number, qx: number, qy: number, s: Segment): number {
  const [dx, dy, ex, ey] = [qx - px, qy - py, s.bx - s.ax, s.by - s.ay];
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-12) return -1;
  const t = ((s.ax - px) * ey - (s.ay - py) * ex) / den;
  const u = ((s.ax - px) * dy - (s.ay - py) * dx) / den;
  return t > 0 && t < 1 && u >= 0 && u <= 1 ? u : -1;
}

/**
 * The walls with doorways cut wherever the way round them is longer than the way through, which
 * costs `through` more than a step. The grids, which have the walls in them at that cost and
 * nothing else that costs a step through, are left with the doorways open. `floorsOf` gives the
 * grids a wall of a level stands in where a segment of it has its middle: the walls are given cut
 * where those change along them (`StoreyFloors.piecesOn`).
 */
export function cutDoorways(grids: readonly NavGrid[], walls: readonly IndoorWall[], floorsOf: (floor: IndoorFloor, x: number, y: number) => readonly number[], through: number,
  clear?: (floor: number, ax: number, ay: number, bx: number, by: number) => boolean): { walls: IndoorWall[]; doors: number[] } {
  const segments: Segment[] = [];
  for (const w of walls) {
    for (let i = 2; i < w.pts.length; i += 2) {
      const [ax, ay, bx, by] = [w.pts[i - 2], w.pts[i - 1], w.pts[i], w.pts[i + 1]];
      segments.push({ floor: w.floor, floors: floorsOf(w.floor, (ax + bx) / 2, (ay + by) / 2), ax, ay, bx, by, cuts: [] });
    }
  }
  // The segments by where they are, to find those a step crosses.
  const BUCKET = 4;
  const buckets = new Map<number, number[]>();
  const key = (i: number, j: number): number => (i + 32768) * 65536 + (j + 32768);
  segments.forEach((s, index) => {
    for (let i = Math.floor(Math.min(s.ax, s.bx) / BUCKET); i <= Math.floor(Math.max(s.ax, s.bx) / BUCKET); i += 1) {
      for (let j = Math.floor(Math.min(s.ay, s.by) / BUCKET); j <= Math.floor(Math.max(s.ay, s.by) / BUCKET); j += 1) {
        const list = buckets.get(key(i, j));
        if (list) list.push(index);
        else buckets.set(key(i, j), [index]);
      }
    }
  });
  const crossed = (floor: number, px: number, py: number, qx: number, qy: number): { s: Segment; u: number }[] => {
    const out: { s: Segment; u: number }[] = [];
    const seen = new Set<number>();
    for (let i = Math.floor(Math.min(px, qx) / BUCKET); i <= Math.floor(Math.max(px, qx) / BUCKET); i += 1) {
      for (let j = Math.floor(Math.min(py, qy) / BUCKET); j <= Math.floor(Math.max(py, qy) / BUCKET); j += 1) {
        for (const index of buckets.get(key(i, j)) ?? []) {
          if (seen.has(index)) continue;
          seen.add(index);
          const s = segments[index];
          if (!s.floors.includes(floor)) continue;
          const u = crossing(px, py, qx, qy, s);
          if (u >= 0 && pieces(s).some(([from, to]) => u >= from && u <= to)) out.push({ s, u });
        }
      }
    }
    return out;
  };
  const rebuild = (): void => {
    for (const grid of grids) grid.through.fill(0);
    for (const s of segments) {
      for (const [from, to] of pieces(s)) {
        const [x0, y0, x1, y1] = [s.ax + (s.bx - s.ax) * from, s.ay + (s.by - s.ay) * from, s.ax + (s.bx - s.ax) * to, s.ay + (s.by - s.ay) * to];
        for (const floor of s.floors) grids[floor].addWall(x0, y0, x1, y1, through);
      }
    }
  };

  // How far round the walls from a cell to its neighbour, as the walking field counts it, up to
  // the cost of the step through the wall; above that, the way through is shorter.
  // Each floor's distances, and the cells each search set, put back before the next on that floor
  // (one list for all floors once put back another floor's cells and left the last search's on
  // its own, which then barred later searches there and cut doorways nobody needed).
  const scratch = grids.map((grid) => new Uint16Array(grid.count).fill(UNREACHABLE));
  const touchedOn = grids.map((): number[] => []);
  const cellCols = grids.map((grid) => {
    const out = new Int16Array(grid.count);
    for (let r = 0; r < grid.rows; r += 1) {
      const base = r * grid.cols;
      for (let c = 0; c < grid.cols; c += 1) {
        const id = grid.index[base + c];
        if (id >= 0) out[id] = c;
      }
    }
    return out;
  });
  const cellRows = grids.map((grid) => {
    const out = new Int16Array(grid.count);
    for (let r = 0; r < grid.rows; r += 1) {
      const base = r * grid.cols;
      for (let c = 0; c < grid.cols; c += 1) {
        const id = grid.index[base + c];
        if (id >= 0) out[id] = r;
      }
    }
    return out;
  });
  const maxCount = Math.max(0, ...grids.map((g) => g.count));
  const bHead = new Int32Array(UNREACHABLE).fill(-1);
  const bPrev = new Int32Array(maxCount);
  const bNext = new Int32Array(maxCount);
  const shorterThrough = (floor: number, a: number, k: number): boolean => {
    const grid = grids[floor];
    const dist = scratch[floor];
    const touched = touchedOn[floor];
    const b = grid.neighbours[a * 8 + k];
    const limit = grid.stepCost(a, k) + through;
    for (let i = 0; i < touched.length; i += 1) dist[touched[i]] = UNREACHABLE;
    touched.length = 0;
    const colOf = cellCols[floor];
    const rowOf = cellRows[floor];
    const bCol = colOf[b];
    const bRow = rowOf[b];
    const neighbours = grid.neighbours;
    const throughArr = grid.through;
    const edgeArr = grid.edge;
    const extraArr = grid.extra;
    const edgeCost = grid.way.edge;
    dist[a] = 0;
    touched.push(a);
    bHead[0] = a;
    bPrev[a] = -1;
    bNext[a] = -1;
    let remaining = 1;
    let maxCost = 0;
    for (let cost = 0; cost <= maxCost && remaining > 0; cost += 1) {
      let id = bHead[cost];
      if (id < 0) continue;
      bHead[cost] = -1;
      while (id >= 0) {
        const nextId = bNext[id];
        remaining -= 1;
        if (id === b) {
          for (let c = cost + 1; c <= maxCost; c += 1) bHead[c] = -1;
          return false;
        }
        const base = id * 8;
        for (let j = 0; j < 8; j += 1) {
          const n = neighbours[base + j];
          if (n < 0 || throughArr[base + j] > 0) continue;
          const step = cost + (j < 4 ? STRAIGHT : DIAGONAL) + (edgeArr[n] ? edgeCost : 0) + extraArr[n];
          if (step >= dist[n] || step > limit) continue;
          // Admissible octile lower bound: every remaining step costs at least STRAIGHT / DIAGONAL.
          const dx = Math.abs(colOf[n] - bCol);
          const dy = Math.abs(rowOf[n] - bRow);
          const lb = dx < dy ? dx * DIAGONAL + (dy - dx) * STRAIGHT : dy * DIAGONAL + (dx - dy) * STRAIGHT;
          if (step + lb > limit) continue;
          const old = dist[n];
          if (old === UNREACHABLE) {
            touched.push(n);
            remaining += 1;
          } else {
            const p = bPrev[n];
            const q = bNext[n];
            if (p >= 0) bNext[p] = q;
            else bHead[old] = q;
            if (q >= 0) bPrev[q] = p;
          }
          dist[n] = step;
          const h = bHead[step];
          bPrev[n] = -1;
          bNext[n] = h;
          if (h >= 0) bPrev[h] = n;
          bHead[step] = n;
          if (step > maxCost) maxCost = step;
        }
        id = nextId;
      }
    }
    return true;
  };

  interface Step { floor: number; a: number; k: number; x: number; y: number }
  let steps: Step[] = [];
  grids.forEach((grid, floor) => {
    for (let a = 0; a < grid.count; a += 1) {
      for (let k = 0; k < 8; k += 1) {
        const b = grid.neighbours[a * 8 + k];
        if (b > a && grid.through[a * 8 + k] > 0) steps.push({ floor, a, k, x: (grid.cx[a] + grid.cx[b]) / 2, y: (grid.cy[a] + grid.cy[b]) / 2 });
      }
    }
  });
  const doors: number[] = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    // Compute wall-separated components first: a step between two distinct components cannot have
    // any detour around the walls, so `shorterThrough` is immediately true in O(1).
    const labels = grids.map((grid) => wallPieces(grid).label);
    steps = steps.filter((s) => {
      const grid = grids[s.floor];
      if (grid.through[s.a * 8 + s.k] === 0) return false;
      const b = grid.neighbours[s.a * 8 + s.k];
      return labels[s.floor][s.a] !== labels[s.floor][b] || shorterThrough(s.floor, s.a, s.k);
    });
    if (!steps.length) break;
    // The steps by stretch of wall: near each other, between the same two pieces of floor.
    const pair = (s: Step): string => {
      const label = labels[s.floor];
      const [p, q] = [label[s.a], label[grids[s.floor].neighbours[s.a * 8 + s.k]]];
      return `${s.floor}:${Math.min(p, q)}:${Math.max(p, q)}`;
    };
    const parent = steps.map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    const near = new Map<string, number[]>();
    steps.forEach((s, i) => {
      const [gi, gj] = [Math.floor(s.x / STRETCH), Math.floor(s.y / STRETCH)];
      const mine = pair(s);
      for (let di = -1; di <= 1; di += 1) {
        for (let dj = -1; dj <= 1; dj += 1) {
          for (const j of near.get(`${s.floor}:${gi + di}:${gj + dj}`) ?? []) {
            if (Math.hypot(steps[j].x - s.x, steps[j].y - s.y) <= STRETCH && pair(steps[j]) === mine) parent[find(i)] = find(j);
          }
        }
      }
      const at = `${s.floor}:${gi}:${gj}`;
      (near.get(at) ?? near.set(at, []).get(at)!).push(i);
    });
    const stretches = new Map<number, number[]>();
    steps.forEach((_, i) => {
      const root = find(i);
      (stretches.get(root) ?? stretches.set(root, []).get(root)!).push(i);
    });
    // A doorway in the middle of each stretch, through every wall its middle step crosses.
    for (const members of stretches.values()) {
      const [mx, my] = [members.reduce((m, i) => m + steps[i].x, 0) / members.length, members.reduce((m, i) => m + steps[i].y, 0) / members.length];
      // A room can put its own partition behind an opening in the map.
      // Prefer the nearest step on public floor at both ends. If the wall
      // surrounds a room, keep its usual entrance in the middle.
      const distance = (i: number): number => Math.hypot(steps[i].x - mx, steps[i].y - my);
      let middle = members[0];
      for (const i of members) if (distance(i) < distance(middle)) middle = i;
      if (clear && members.length > 1) {
        const open = (i: number): boolean => {
          const { floor, a, k } = steps[i], g = grids[floor], b = g.neighbours[a * 8 + k];
          return clear(floor, g.cx[a], g.cy[a], g.cx[b], g.cy[b]);
        };
        if (!open(middle)) {
          let best = Infinity;
          for (const i of members) if (distance(i) < best && open(i)) {
            best = distance(i);
            middle = i;
          }
        }
      }
      const s = steps[middle];
      const grid = grids[s.floor];
      const b = grid.neighbours[s.a * 8 + s.k];
      for (const { s: wall, u } of crossed(s.floor, grid.cx[s.a], grid.cy[s.a], grid.cx[b], grid.cy[b])) {
        const half = DOORWAY / 2 / Math.hypot(wall.bx - wall.ax, wall.by - wall.ay);
        wall.cuts.push(Math.max(0, u - half), Math.min(1, u + half));
        doors.push(wall.ax + (wall.bx - wall.ax) * u, wall.ay + (wall.by - wall.ay) * u, s.floor);
      }
    }
    rebuild();
  }
  const out: IndoorWall[] = [];
  for (const s of segments) {
    for (const [from, to] of pieces(s)) out.push({ floor: s.floor, pts: [s.ax + (s.bx - s.ax) * from, s.ay + (s.by - s.ay) * from, s.ax + (s.bx - s.ax) * to, s.ay + (s.by - s.ay) * to] });
  }
  return { walls: out, doors };
}

/** A rectangle on a floor: `halfL` either way along `heading` from (x, y), `halfW` either way across. */
export interface FloorArea {
  floor: IndoorFloor;
  x: number;
  y: number;
  heading: number;
  halfL: number;
  halfW: number;
  /** A storefront replaces a wall running along it, leaving cross walls meeting it intact. */
  alongOnly?: boolean;
}

/** The part of a segment inside an area, as fractions along it; null when none is. */
function insideArea(s: Segment, area: FloorArea): [number, number] | null {
  const [ux, uy] = [Math.cos(area.heading), Math.sin(area.heading)];
  const local = (px: number, py: number): [number, number] => [(px - area.x) * ux + (py - area.y) * uy, -(px - area.x) * uy + (py - area.y) * ux];
  const [ax, ay] = local(s.ax, s.ay);
  const [bx, by] = local(s.bx, s.by);
  // Allow the two mapped lines to drift apart by up to 10 cm per metre.
  if (area.alongOnly && Math.abs(by - ay) > Math.abs(bx - ax) * 0.1) return null;
  let [t0, t1] = [0, 1];
  // Clip to each side of the rectangle in turn (Liang and Barsky).
  for (const [p, q] of [[-(bx - ax), ax + area.halfL], [bx - ax, area.halfL - ax], [-(by - ay), ay + area.halfW], [by - ay, area.halfW - ay]]) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 >= t1) return null;
  }
  // Rotating a shared endpoint into the storefront's frame can leave a sliver
  // of wall a few trillionths of a metre long.
  if (area.alongOnly) return [t0 < 1e-10 ? 0 : t0, t1 > 1 - 1e-10 ? 1 : t1];
  return [t0, t1];
}

/**
 * The walls with a doorway cut wherever one of `steps` crosses one on its floor, centred where it
 * crosses, and with whatever of them stands in one of `areas` taken away: a way through for
 * someone who has to go that way, as from the head of a line to the desk across a counter's front
 * the map draws as a wall, and room for the desk itself and whoever works at it.
 */
export function openWhereCrossed(walls: readonly IndoorWall[], steps: readonly { floor: IndoorFloor; from: readonly [number, number]; to: readonly [number, number] }[], areas: readonly FloorArea[] = []): { walls: IndoorWall[]; doors: number[] } {
  // Opened on the level a step is on, whichever of its floors the wall is in the way on.
  interface BoxedSegment extends Segment {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }
  const segments: BoxedSegment[] = [];
  for (const w of walls) {
    for (let i = 2; i < w.pts.length; i += 2) {
      const ax = w.pts[i - 2], ay = w.pts[i - 1], bx = w.pts[i], by = w.pts[i + 1];
      segments.push({ floor: w.floor, floors: [], ax, ay, bx, by, x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by), cuts: [] });
    }
  }
  const BUCKET = 8;
  const byFloor = { arrivals: new Map<number, number[]>(), departures: new Map<number, number[]>() };
  const key = (i: number, j: number): number => (i + 32768) * 65536 + (j + 32768);
  for (let idx = 0; idx < segments.length; idx += 1) {
    const s = segments[idx];
    const map = byFloor[s.floor];
    const i0 = Math.floor(s.x0 / BUCKET), i1 = Math.floor(s.x1 / BUCKET);
    const j0 = Math.floor(s.y0 / BUCKET), j1 = Math.floor(s.y1 / BUCKET);
    for (let i = i0; i <= i1; i += 1) {
      for (let j = j0; j <= j1; j += 1) {
        const k = key(i, j);
        let list = map.get(k);
        if (!list) map.set(k, (list = []));
        list.push(idx);
      }
    }
  }
  const seen = new Int32Array(segments.length);
  let mark = 0;
  const doors: number[] = [];
  const visit = (floor: IndoorFloor, x0: number, y0: number, x1: number, y1: number, fn: (s: BoxedSegment) => void): void => {
    mark += 1;
    const map = byFloor[floor];
    const i0 = Math.floor(x0 / BUCKET), i1 = Math.floor(x1 / BUCKET);
    const j0 = Math.floor(y0 / BUCKET), j1 = Math.floor(y1 / BUCKET);
    const hits: number[] = [];
    for (let i = i0; i <= i1; i += 1) {
      for (let j = j0; j <= j1; j += 1) {
        const list = map.get(key(i, j));
        if (!list) continue;
        for (let m = 0; m < list.length; m += 1) {
          const idx = list[m];
          if (seen[idx] === mark) continue;
          seen[idx] = mark;
          const s = segments[idx];
          if (s.x1 < x0 || s.x0 > x1 || s.y1 < y0 || s.y0 > y1) continue;
          hits.push(idx);
        }
      }
    }
    if (hits.length > 1) hits.sort((a, b) => a - b);
    for (let m = 0; m < hits.length; m += 1) fn(segments[hits[m]]);
  };
  for (const { floor, from, to } of steps) {
    const sx0 = Math.min(from[0], to[0]), sy0 = Math.min(from[1], to[1]);
    const sx1 = Math.max(from[0], to[0]), sy1 = Math.max(from[1], to[1]);
    visit(floor, sx0, sy0, sx1, sy1, (s) => {
      const u = crossing(from[0], from[1], to[0], to[1], s);
      if (u < 0) return;
      const half = DOORWAY / 2 / Math.hypot(s.bx - s.ax, s.by - s.ay);
      s.cuts.push(Math.max(0, u - half), Math.min(1, u + half));
      doors.push(s.ax + (s.bx - s.ax) * u, s.ay + (s.by - s.ay) * u);
    });
  }
  for (const area of areas) {
    const reach = Math.hypot(area.halfL, area.halfW);
    visit(area.floor, area.x - reach, area.y - reach, area.x + reach, area.y + reach, (s) => {
      const cut = insideArea(s, area);
      if (!cut) return;
      s.cuts.push(cut[0], cut[1]);
      const u = (cut[0] + cut[1]) / 2;
      doors.push(s.ax + (s.bx - s.ax) * u, s.ay + (s.by - s.ay) * u);
    });
  }
  if (!doors.length) return { walls: [...walls], doors };
  const out: IndoorWall[] = [];
  for (const s of segments) {
    for (const [from, to] of pieces(s)) out.push({ floor: s.floor, pts: [s.ax + (s.bx - s.ax) * from, s.ay + (s.by - s.ay) * from, s.ax + (s.bx - s.ax) * to, s.ay + (s.by - s.ay) * to] });
  }
  return { walls: out, doors };
}
