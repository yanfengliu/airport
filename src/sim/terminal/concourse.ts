// The concourse of a floor, and the rooms that lie across it. A concourse is the floor people walk
// between rooms: in no room the map draws, joined outside every room and through no wall the map
// draws, and enough of it to be somewhere. A room's doorway opens on it: not into the room next
// door, and not onto a pocket of floor left between rooms that nobody can come to. And a room that
// lies across a way, the concourse on one side of it further from that on another than a walker
// goes rather than through a room's wall, would be walked through if it were walled.
//
// Asked of the walking grid, since it is the walkers' own count of how far it is: a step is what
// they take, and a wall costs what they count it.

import type { NavGrid } from '../behaviour/walking/grid.ts';
import { insideRoom, type RoomOutline } from './restroom-fit.ts';

/** How much floor, joined outside every room, makes a concourse: square metres. Less is a pocket between rooms. */
export const CONCOURSE_LEAST = 60;

/** A room with the box it lies in: x0, y0, x1, y1. */
export interface BoxedRoom {
  poly: RoomOutline;
  box: [number, number, number, number];
}

export function boxedRoom(poly: RoomOutline): BoxedRoom {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < poly.outer.length; i += 2) {
    box[0] = Math.min(box[0], poly.outer[i]);
    box[1] = Math.min(box[1], poly.outer[i + 1]);
    box[2] = Math.max(box[2], poly.outer[i]);
    box[3] = Math.max(box[3], poly.outer[i + 1]);
  }
  return { poly, box };
}

/** Whether the stretches a to b and c to d meet, ends included. */
export function segmentsMeet(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const [d1, d2, d3, d4] = [side(cx, cy, dx, dy, ax, ay), side(cx, cy, dx, dy, bx, by), side(ax, ay, bx, by, cx, cy), side(ax, ay, bx, by, dx, dy)];
  return d1 * d2 <= 0 && d3 * d4 <= 0 && !(d1 === 0 && d2 === 0 && d3 === 0 && d4 === 0);
}

/** A floor's concourses, by the cells of its walking grid. */
export interface Concourse {
  /** Which concourse each cell is on, named by the first of its cells; -1 for a cell on none. */
  on: Int32Array;
  /** 1 for each cell in a room. */
  inRoom: Uint8Array;
}

/**
 * Which concourse each of a floor's cells is on: a concourse is floor in no room, joined outside
 * every room by steps through no wall on the grid and across no room's corner, and at least
 * `least` square metres of it.
 */
export function concourseOf(grid: NavGrid, rooms: readonly BoxedRoom[], least = CONCOURSE_LEAST): Concourse {
  const inRoom = new Uint8Array(grid.count);
  // The rooms a step from each cell could go through a wall of: those whose box, a cell larger all round, the cell is in.
  const beside = new Map<number, number[]>();
  rooms.forEach(({ poly, box }, at) => {
    const [c0, c1] = [Math.max(0, Math.floor((box[0] - grid.x0) / grid.cell) - 1), Math.min(grid.cols - 1, Math.floor((box[2] - grid.x0) / grid.cell) + 1)];
    const [r0, r1] = [Math.max(0, Math.floor((box[1] - grid.y0) / grid.cell) - 1), Math.min(grid.rows - 1, Math.floor((box[3] - grid.y0) / grid.cell) + 1)];
    for (let r = r0; r <= r1; r += 1) {
      for (let c = c0; c <= c1; c += 1) {
        const id = grid.index[r * grid.cols + c];
        if (id < 0) continue;
        if (insideRoom(poly, grid.cx[id], grid.cy[id])) inRoom[id] = 1;
        const list = beside.get(id);
        if (list) list.push(at);
        else beside.set(id, [at]);
      }
    }
  });
  /** Whether the step between two cells goes through a room's wall: across a corner of one, both cells outside it. */
  const throughRoom = (a: number, b: number): boolean => {
    for (const at of beside.get(a) ?? []) {
      const ring = rooms[at].poly.outer;
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) if (segmentsMeet(grid.cx[a], grid.cy[a], grid.cx[b], grid.cy[b], ring[j], ring[j + 1], ring[i], ring[i + 1])) return true;
    }
    return false;
  };
  const on = new Int32Array(grid.count).fill(-1);
  const seen = new Uint8Array(grid.count);
  const cells = Math.ceil(least / (grid.cell * grid.cell));
  for (let start = 0; start < grid.count; start += 1) {
    if (inRoom[start] || seen[start]) continue;
    const joined = [start];
    seen[start] = 1;
    for (let q = 0; q < joined.length; q += 1) {
      for (let k = 0; k < 8; k += 1) {
        const n = grid.neighbours[joined[q] * 8 + k];
        // Not by a step through a wall on the grid, or through the corner of a room.
        if (n < 0 || inRoom[n] || seen[n] || grid.through[joined[q] * 8 + k] > 0 || throughRoom(joined[q], n)) continue;
        seen[n] = 1;
        joined.push(n);
      }
    }
    if (joined.length >= cells) for (const id of joined) on[id] = start;
  }
  return { on, inRoom };
}

/** The concourse's cells beside a room: a step from a cell of its floor, through no wall on the grid. */
export function besideRoom(grid: NavGrid, concourse: Concourse, poly: RoomOutline): number[] {
  const { on } = concourse;
  const beside: number[] = [];
  const { box } = boxedRoom(poly);
  for (let r = Math.max(0, Math.floor((box[1] - grid.y0) / grid.cell)); r <= Math.min(grid.rows - 1, Math.floor((box[3] - grid.y0) / grid.cell)); r += 1) {
    for (let c = Math.max(0, Math.floor((box[0] - grid.x0) / grid.cell)); c <= Math.min(grid.cols - 1, Math.floor((box[2] - grid.x0) / grid.cell)); c += 1) {
      const id = grid.index[r * grid.cols + c];
      if (id < 0 || !insideRoom(poly, grid.cx[id], grid.cy[id])) continue;
      for (let k = 0; k < 8; k += 1) {
        const n = grid.neighbours[id * 8 + k];
        if (n >= 0 && on[n] >= 0 && grid.through[id * 8 + k] === 0 && !beside.includes(n)) beside.push(n);
      }
    }
  }
  return beside;
}

/**
 * How far cells are from the nearest of `from`, by the walking grid's own count and round every
 * room (through no room's floor), out to `most` tenths of a cell: those further are not in the
 * map. A wall on the grid in the way counts what the grid counts it.
 */
export function roundFrom(grid: NavGrid, concourse: Concourse, from: readonly number[], most: number): Map<number, number> {
  const far = new Map<number, number>();
  // Dial's buckets: the costs are whole tenths of a cell.
  const buckets: number[][] = [];
  for (const id of from) {
    if (id < 0 || far.has(id)) continue;
    far.set(id, 0);
    (buckets[0] ??= []).push(id);
  }
  for (let d = 0; d < buckets.length; d += 1) {
    for (const id of buckets[d] ?? []) {
      if (far.get(id) !== d) continue;
      for (let k = 0; k < 8; k += 1) {
        const n = grid.neighbours[id * 8 + k];
        if (n < 0 || concourse.inRoom[n]) continue;
        const to = d + grid.stepCost(id, k) + grid.through[id * 8 + k];
        if (to > most || to >= (far.get(n) ?? Infinity)) continue;
        far.set(n, to);
        (buckets[to] ??= []).push(n);
      }
    }
  }
  return far;
}

/**
 * Whether a room lies across a way: the concourse on one side of it is further from that on
 * another, round every room, than `most`, what a walker counts a step through a room's wall
 * (`CONFIG.walking.roomWallThrough`, tenths of a cell). Walled, it would be walked through all the
 * same. A wall on the grid in the way round counts what the grid counts it.
 *
 * To be asked before the room's own walls are put on the grid.
 */
export function liesAcrossAWay(grid: NavGrid, concourse: Concourse, poly: RoomOutline, most: number): boolean {
  const beside = besideRoom(grid, concourse, poly);
  if (beside.length < 2) return false;
  // How far the rest are from the first, through no room, no further than the cost of a room's wall.
  const far = roundFrom(grid, concourse, [beside[0]], most);
  return beside.some((id) => !far.has(id));
}

/** The least concourse outside a room's wall, metres, for its way in to be in that wall. */
export const DOOR_LEAST = 1;
/** How far apart along a wall the concourse outside it is asked after, and how far out the first of the two steps is, metres. */
const DOOR_STEP = 0.5;
const STEP_OUT = 0.8;

/**
 * Which edge of a room's outline is its way in: of the edges `usable` lets have one, the one with
 * the most concourse outside it, asked every half metre along it a step and two steps out
 * (`concourse`, which says no of the room's own floor); -1 where none has `least` metres of it.
 * The longer edge wins a tie, then the first.
 */
export function doorOnConcourse(ring: readonly number[], usable: (edge: number) => boolean, concourse: (x: number, y: number) => boolean, least = DOOR_LEAST): number {
  const n = ring.length / 2;
  const ccw = runsCounterClockwise(ring);
  let [best, most, longest] = [-1, 0, 0];
  for (let i = 0; i < n; i += 1) {
    if (!usable(i)) continue;
    const [ax, ay, bx, by] = [ring[i * 2], ring[i * 2 + 1], ring[((i + 1) % n) * 2], ring[((i + 1) % n) * 2 + 1]];
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 1e-9) continue;
    const [ox, oy] = [((ccw ? 1 : -1) * (by - ay)) / length, ((ccw ? -1 : 1) * (bx - ax)) / length];
    let clear = 0;
    for (let s = DOOR_STEP / 2; s < length; s += DOOR_STEP) {
      const [px, py] = [ax + ((bx - ax) * s) / length, ay + ((by - ay) * s) / length];
      if (concourse(px + ox * STEP_OUT, py + oy * STEP_OUT) && concourse(px + 2 * ox * STEP_OUT, py + 2 * oy * STEP_OUT)) clear += DOOR_STEP;
    }
    if (clear < least - 1e-9) continue;
    if (clear > most + 1e-9 || (clear > most - 1e-9 && length > longest + 1e-9)) [best, most, longest] = [i, clear, length];
  }
  return best;
}

/** Whether an outline runs counter-clockwise, so that outward is to the right of each edge. */
function runsCounterClockwise(ring: readonly number[]): boolean {
  let twice = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) twice += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return twice > 0;
}

/** The concourse's cells a step and two steps outside an edge of a room's outline, asked every half metre along it, as `doorOnConcourse` asks. */
export function cellsOutside(grid: NavGrid, concourse: Concourse, ring: readonly number[], edge: number): number[] {
  const n = ring.length / 2;
  const ccw = runsCounterClockwise(ring);
  const [ax, ay, bx, by] = [ring[edge * 2], ring[edge * 2 + 1], ring[((edge + 1) % n) * 2], ring[((edge + 1) % n) * 2 + 1]];
  const length = Math.hypot(bx - ax, by - ay);
  const cells: number[] = [];
  if (length < 1e-9) return cells;
  const [ox, oy] = [((ccw ? 1 : -1) * (by - ay)) / length, ((ccw ? -1 : 1) * (bx - ax)) / length];
  for (let s = DOOR_STEP / 2; s < length; s += DOOR_STEP) {
    const [px, py] = [ax + ((bx - ax) * s) / length, ay + ((by - ay) * s) / length];
    for (const out of [STEP_OUT, 2 * STEP_OUT]) {
      const id = grid.cellAt(px + ox * out, py + oy * out);
      if (id >= 0 && concourse.on[id] >= 0 && !cells.includes(id)) cells.push(id);
    }
  }
  return cells;
}

/**
 * Whether a point is on a concourse: on the grid, in no room, and with nothing between it and the
 * middle of a concourse cell it is in or next to: no room's wall, and no wall `wallBetween` knows
 * of (those the map draws, which the grid knows only as dear steps).
 */
export function onTheConcourse(grid: NavGrid, concourse: Concourse, rooms: readonly BoxedRoom[], x: number, y: number, wallBetween: (ax: number, ay: number, bx: number, by: number) => boolean = () => false): boolean {
  const cell = grid.cellAt(x, y);
  if (cell < 0) return false;
  const reach = grid.cell * 1.5;
  const near = rooms.filter(({ box }) => x >= box[0] - reach && x <= box[2] + reach && y >= box[1] - reach && y <= box[3] + reach);
  if (near.some(({ poly }) => insideRoom(poly, x, y))) return false;
  const straight = (id: number): boolean => {
    if (concourse.on[id] < 0) return false;
    const [cx, cy] = [grid.cx[id], grid.cy[id]];
    if (wallBetween(x, y, cx, cy)) return false;
    for (const { poly } of near) {
      const ring = poly.outer;
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) if (segmentsMeet(x, y, cx, cy, ring[j], ring[j + 1], ring[i], ring[i + 1])) return false;
    }
    return true;
  };
  if (straight(cell)) return true;
  for (let k = 0; k < 8; k += 1) {
    const n = grid.neighbours[cell * 8 + k];
    if (n >= 0 && straight(n)) return true;
  }
  return false;
}
