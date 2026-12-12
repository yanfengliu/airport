// Customs at the way out of a claim hall for arrivals from abroad, as CBP keeps it: a row of desks
// across the hall's way out, an officer behind each, where each party hands over its declaration
// and is waved on out or sent to secondary; and the secondary room beside the hall, as mapped,
// where officers look in the bags of those sent. Inside its door those sent wait in a line along
// the wall on the hall's side; beyond it an X-ray runs along the room, its belt taking a bag lifted
// on at the end nearer the door through to the far end, its officer at the screen on the far side;
// and further across the room a row of benches, an officer behind each, the party in front.
//
// The room follows its mapped walls around the ramps, with passenger and staff doors. Those in it
// walk between its places only along ways whose floor has been looked at all along (`roomWays`).
//
// The desks are laid out from where the hall's way out crosses its edge, `d` the way it runs on out
// and `n` across it; the room in a frame of its own, from its middle, `u` along it towards the end
// nearer the desks and `w` across it towards the side nearer them.

import { boxOf, insidePolygonRuns, outsideConvex, twiceArea, unionSide } from '../../shared/convex.ts';
import { pointInFlatRing } from '../../shared/geo.ts';
import { EDGE_GLASS, type Paving } from '../../shared/paving.ts';
import { roomWays, type RoomWays } from '../behaviour/walking/room-ways.ts';

/** A point, and the way someone standing there faces, radians from east. */
export type Spot = [number, number, number];

/** A desk at the way out: its middle and the way its front faces, into the hall; the officer's place behind it and the party's in front; and the way on past its end. */
export interface CustomsDesk {
  at: Spot;
  officer: Spot;
  party: Spot;
  past: [number, number];
}

/** A bench in the room: its middle and the way its front faces; the officer's place behind it, the party's in front. */
export interface CustomsBench {
  at: Spot;
  officer: Spot;
  party: Spot;
}

/**
 * The room's X-ray: its middle and the way its front, the screen's side, faces; the ends of the run
 * of its belt a bag lies on, where it goes on and where it stops to be lifted off; where the party
 * stands to lift bags on and off, facing the belt; and the officer's place at the screen.
 */
export interface CustomsXray {
  at: Spot;
  on: [number, number];
  off: [number, number];
  load: Spot;
  collect: Spot;
  officer: Spot;
}

/** Customs at one hall's way out: the desks, those waiting for them, and the room. */
export interface CustomsExit {
  /** The hall it takes arrivals from abroad out of, by place id; the mapped room, by index into the layout's indoor areas; and the floor. */
  hall: number;
  room: number;
  floor: number;
  /** Where the hall's way out crosses its edge, and the way it runs on out, a unit vector. */
  x: number;
  y: number;
  dx: number;
  dy: number;
  desks: CustomsDesk[];
  /** Where those waiting for a desk stand, x, y and facing in threes, first first: in single file back into the hall, bending round what stands in the way. */
  waits: number[];
  /** Where those waved on walk to, past the desks, before going on their way. */
  beyond: [number, number];
  /** The room's door, outside it and inside it; the door its staff come out of and go back in by, in its far wall; and the aisle between the first two benches they walk through to the X-ray and the desks. */
  doorOut: [number, number];
  door: [number, number];
  staffDoor: [number, number];
  aisle: [number, number];
  /** Where those sent to the room wait for the X-ray or a bench, x, y and facing in threes, first first. */
  roomWaits: number[];
  xray: CustomsXray;
  benches: CustomsBench[];
  /** The mapped room after setting its walls back from the glass around the ramps. */
  outline: number[];
  /** The room's walls, but for its two doors: x0, y0, x1, y1 in fours. */
  walls: number[];
  /** The ways about the room between its places, each stretch of them clear all along. */
  ways: RoomWays;
}

/**
 * A secondary room's places, as its ways (`CustomsExit.ways`, `roomWays`) are kept by: the door's
 * inside, the X-ray's load and collect, each bench's party, then each place of its line, in that
 * order.
 */
export const ROOM_DOOR = 0;
export const ROOM_LOAD = 1;
export const ROOM_COLLECT = 2;
/** A bench's party's place among a room's places (`RoomWays`), and the place of the `i`th in its line. */
export const roomBench = (k: number): number => 3 + k;
export const roomWait = (exit: { benches: readonly unknown[] }, i: number): number => 3 + exit.benches.length + i;

/** The room's places, x and y, in the order its ways are kept by (`RoomWays`). */
export function roomPlacesOf(e: Pick<CustomsExit, 'door' | 'xray' | 'benches' | 'roomWaits'>): [number, number][] {
  const places: [number, number][] = [[e.door[0], e.door[1]], [e.xray.load[0], e.xray.load[1]], [e.xray.collect[0], e.xray.collect[1]], ...e.benches.map((b): [number, number] => [b.party[0], b.party[1]])];
  for (let i = 0; i < e.roomWaits.length; i += 3) places.push([e.roomWaits[i], e.roomWaits[i + 1]]);
  return places;
}

/** The measures of the desks and the room, metres. */
export const CUSTOMS = {
  /** A desk this far inside the hall from where its way out crosses the edge, the desks this far apart across the way. */
  deskIn: 2.2,
  deskPitch: 3.4,
  /** A desk's depth, front to back, and its length across its front (the gates' desk). */
  deskDepth: 1.17,
  deskLength: 2.07,
  /** The officer this far behind the back of a desk or bench; the party this far in front of its front. */
  officerBack: 0.45,
  partyFront: 0.55,
  /** The first waiting for a desk this far behind where the party at the middle desk stands, the rest `step` apart, `waits` of them at the most. */
  firstWait: 1.6,
  step: 0.9,
  waits: 40,
  /** Those waved on walk on this far beyond the desks. */
  beyond: 2.5,
  /** The room's door this far in from the end of the room nearer the desks, and from its side nearer them; its two sides this far either side of the end's line; and how wide it is, and the staff's door. */
  doorIn: 3.5,
  doorOut: 1.2,
  doorWide: 1.8,
  staffWide: 1.0,
  /** The line inside the room along its side nearer the desks, this far off the wall, from this far in from its end, `roomWaits` of them `step` apart. */
  lineOff: 1.2,
  lineFrom: 2.4,
  roomWaits: 14,
  /** The X-ray's middle this far in from the room's end and this far in from its side nearer the desks; its length and depth (the security lanes' X-ray); the run of its belt to either side of its middle; the party this far from its side. */
  xrayAlong: 10, // Leave the walk from the officers’ aisle to the door clear of the near end at G.
  xrayIn: 5.9,
  xrayLength: 7.5,
  xrayDepth: 1.24,
  belt: 3.3,
  /** Where the belt runs, across the machine from its middle towards its back: the screen is at its front. */
  beltBack: 0.15,
  beside: 0.5,
  /** Where the screen is, along the X-ray from its middle towards the end bags go on at. */
  screen: 0.4,
  /** The benches this far in from the room's end, `benchPitch` apart, along a line this far across the room from its middle, away from the desks' side. */
  benchFrom: 6,
  benchPitch: 3.2,
  benchAcross: 2.5,
  /** A bench's depth, front to back, and length (a steel inspection table). */
  benchDepth: 0.75,
  benchLength: 1.8,
  /** The staff door in the room's far side, this far in from the side, across from the aisle between the first two benches. */
  staffIn: 2,
} as const;

type V = [number, number];
const add = (p: V, q: V, k = 1): V => [p[0] + q[0] * k, p[1] + q[1] * k];
const angle = (v: V): number => Math.atan2(v[1], v[0]);

/** Whether the stretch of floor from one point to another is free to stand along. */
export type Clear = (ax: number, ay: number, bx: number, by: number) => boolean;

/**
 * A ramp can cut into the side of a room (G) or run up the middle of its far end (A).
 * Follow the edge of the same paving cuts as the glass, a further 1.2 m into the room.
 * Keep one closed outline so the doors, queue, furniture and walking floor all agree.
 */
export function customsOutline(ring: number[], paving: Paving, h: number): number[] | null {
  const [x0, y0, x1, y1] = boxOf(ring);
  const cuts = paving.cuts(x0, y0, x1, y1, h, h, EDGE_GLASS + 1.2);
  if (!cuts.length) return ring;
  const boxes = cuts.map(boxOf);
  const edges: number[][] = [];
  const reverse = twiceArea(ring) > 0;
  // Walk the mapped sides in order, and the exposed sides of the cuts the opposite way.
  for (const [k, poly] of [ring, ...cuts].entries()) {
    for (let i = 0; i < poly.length; i += 2) {
      const j = (i + 2) % poly.length;
      const [x, y, u, v] = [poly[i], poly[i + 1], poly[j], poly[j + 1]];
      const add = (a: number, b: number): void => {
        if (b - a < 1e-8) return;
        if (k && reverse) [a, b] = [b, a];
        edges.push([x + a * (u - x), y + a * (v - y), x + b * (u - x), y + b * (v - y)]);
      };
      if (!k) {
        for (const [a, b] of outsideConvex(x, y, u, v, cuts)) add(a, b);
      } else {
        for (const [a, b] of insidePolygonRuns(x, y, u, v, [ring])) {
          for (const [s, t] of unionSide(cuts, k - 1, i / 2, boxes)) add(Math.max(a, s), Math.min(b, t));
        }
      }
    }
  }
  if (!edges.length) return null;
  const outline: number[] = [];
  let [x, y] = edges[0];
  while (edges.length) {
    const next = edges.findIndex(([a, b]) => Math.hypot(x - a, y - b) < 1e-5);
    if (next < 0) return null;
    outline.push(x, y);
    [, , x, y] = edges.splice(next, 1)[0];
  }
  return Math.hypot(x - outline[0], y - outline[1]) < 1e-5 ? outline : null;
}

/**
 * Customs at a hall's way out: `desks` desks across it where it crosses the hall's edge at `x`, `y`
 * running on out `dx`, `dy`, and the line for them back into the hall, where `clear` lets it stand;
 * and the room, as mapped by its outer `ring`, laid out in the frame of its smallest bounding
 * rectangle, with `benches` benches, and the line inside its door where `roomClear` lets it stand.
 */
export function customsExitAt(
  hall: number, room: number, floor: number,
  exit: { x: number; y: number; dx: number; dy: number },
  frame: { x: number; y: number; ux: number; uy: number; halfL: number; halfW: number }, ring: readonly number[],
  desks: number, benches: number, clear: Clear = () => true, roomClear: Clear = () => true,
): CustomsExit {
  const C = CUSTOMS;
  const E: V = [exit.x, exit.y], d: V = [exit.dx, exit.dy], n: V = [-exit.dy, exit.dx];
  const out: V = [-d[0], -d[1]];
  // The desks across the way, their fronts to the hall; the way on past each at its end away from the middle, or the far end for the middle one.
  const row: CustomsDesk[] = [];
  for (let k = 0; k < desks; k += 1) {
    const off = (k - (desks - 1) / 2) * C.deskPitch;
    const middle = add(add(E, d, -C.deskIn), n, off);
    const side = off < 0 ? -1 : 1;
    row.push({
      at: [...middle, angle(out)],
      officer: [...add(middle, d, C.deskDepth / 2 + C.officerBack), angle(out)],
      party: [...add(middle, d, -(C.deskDepth / 2 + C.partyFront)), angle(d)],
      past: add(add(middle, n, side * (C.deskLength / 2 + (C.deskPitch - C.deskLength) / 2)), d, C.deskDepth / 2 + C.officerBack),
    });
  }
  // Those waiting, in single file back into the hall from the middle of the row.
  const head = add(add(E, d, -(C.deskIn + C.deskDepth / 2 + C.partyFront + C.firstWait)), n, 0);
  const waits = lineBack(head, out, clear, C.waits, C.step);
  const beyond = add(E, d, C.beyond);

  // The room's frame, along it towards the desks' end and across it towards their side; and how
  // far its walls are from its middle line, its end and sides as mapped.
  const middle: V = [frame.x, frame.y];
  let u: V = [frame.ux, frame.uy];
  if ((E[0] - middle[0]) * u[0] + (E[1] - middle[1]) * u[1] < 0) u = [-u[0], -u[1]];
  let w: V = [-u[1], u[0]];
  if ((E[0] - middle[0]) * w[0] + (E[1] - middle[1]) * w[1] < 0) w = [-w[0], -w[1]];
  const back: V = [-w[0], -w[1]];
  const pt = (a: number, b: number): V => add(add(middle, u, a), w, b);
  const side = (a: number): number => toWall(ring, pt(a, 0), w);
  const far = (a: number): number => toWall(ring, pt(a, 0), back);
  const end = (b: number): number => toWall(ring, pt(0, b), u);
  // The door in the end wall, in from the side.
  const doorB = side(frame.halfL - C.doorIn) - C.doorIn, doorA = end(doorB);
  const door = pt(doorA - C.doorOut, doorB), doorOut = pt(doorA + C.doorOut, doorB);
  // The X-ray, its front and screen to the far side; its belt, a little towards the desks' side, from the door's end on in.
  const xa = doorA - C.xrayAlong, xb = side(xa) - C.xrayIn;
  // The line along the wall on the desks' side, first first: its head by the door, facing it, the
  // rest on into the room, in single file along the wall where the floor is clear (`roomClear`),
  // bending off it round what is in the way: never nearer the wall than its head is, nor nearer
  // the X-ray than a step beyond where a party stands at it.
  const along = (x: number, y: number): number => (x - middle[0]) * u[0] + (y - middle[1]) * u[1];
  const across = (x: number, y: number): number => (x - middle[0]) * w[0] + (y - middle[1]) * w[1];
  const byXray = xb + C.xrayDepth / 2 + C.beside + C.step;
  const inLane = (x: number, y: number): boolean => across(x, y) <= side(along(x, y)) - C.lineOff + 1e-9 && across(x, y) >= byXray;
  const headA = doorA - C.lineFrom;
  const roomWaits = lineBack(pt(headA, side(headA) - C.lineOff), [-u[0], -u[1]], (ax, ay, bx, by) => inLane(bx, by) && roomClear(ax, ay, bx, by), C.roomWaits, C.step);
  const beltB = xb + C.beltBack;
  const xray: CustomsXray = {
    at: [...pt(xa, xb), angle(back)],
    on: pt(xa + C.belt, beltB),
    off: pt(xa - C.belt, beltB),
    load: [...pt(xa + C.belt - 0.4, xb + C.xrayDepth / 2 + C.beside), angle(back)],
    collect: [...pt(xa - C.belt + 0.4, xb + C.xrayDepth / 2 + C.beside), angle(back)],
    officer: [...pt(xa + C.screen, xb - C.xrayDepth / 2 - C.beside), angle(w)],
  };
  // The benches, their fronts to the desks' side, the officers behind them on the far side.
  const row2: CustomsBench[] = [];
  for (let k = 0; k < benches; k += 1) {
    const at = pt(doorA - C.benchFrom - k * C.benchPitch, -C.benchAcross);
    row2.push({
      at: [...at, angle(w)],
      officer: [...add(at, w, -(C.benchDepth / 2 + C.officerBack)), angle(w)],
      party: [...add(at, w, C.benchDepth / 2 + C.partyFront), angle(back)],
    });
  }
  // The staff door in the far wall, across from the aisle between the first two benches.
  const staffA = doorA - C.benchFrom - C.benchPitch / 2, staffDoor = pt(staffA, -(far(staffA) - C.staffIn)), aisle = pt(staffA, 0);
  const walls = wallsWithDoors(ring, [[...pt(doorA, doorB), C.doorWide], [...pt(staffA, -far(staffA)), C.staffWide]]);
  // The ways about the room: on floor `roomClear` lets one walk, and not through the X-ray or a bench.
  const things: [Spot, number, number][] = [[xray.at, C.xrayLength, C.xrayDepth], ...row2.map((b): [Spot, number, number] => [b.at, C.benchLength, C.benchDepth])];
  const walk: Clear = (ax, ay, bx, by) => roomClear(ax, ay, bx, by) && !things.some(([at, length, depth]) => throughBox(at, length, depth, ax, ay, bx, by));
  const places = roomPlacesOf({ door, xray, benches: row2, roomWaits });
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) {
    box[0] = Math.min(box[0], ring[i]);
    box[1] = Math.min(box[1], ring[i + 1]);
    box[2] = Math.max(box[2], ring[i]);
    box[3] = Math.max(box[3], ring[i + 1]);
  }
  const ways = roomWays(places, walk, (x, y) => pointInFlatRing(x, y, ring), box);
  return {
    hall, room, floor, x: exit.x, y: exit.y, dx: exit.dx, dy: exit.dy,
    desks: row, waits, beyond, doorOut, door, staffDoor, aisle, roomWaits, xray, benches: row2, outline: [...ring], walls, ways,
  };
}

/**
 * Whether the stretch from (ax, ay) to (bx, by) passes through the box about `at`, `depth` deep
 * along the way it faces and `length` long across it, as the X-ray and the benches stand.
 */
function throughBox([x, y, facing]: Spot, length: number, depth: number, ax: number, ay: number, bx: number, by: number): boolean {
  const [fx, fy] = [Math.cos(facing), Math.sin(facing)];
  const local = (px: number, py: number): V => [(px - x) * fx + (py - y) * fy, -(px - x) * fy + (py - y) * fx];
  const [p, q] = [local(ax, ay), local(bx, by)];
  const half = [depth / 2, length / 2];
  let [t0, t1] = [0, 1];
  for (let k = 0; k < 2; k += 1) {
    const d = q[k] - p[k];
    for (const s of [-1, 1]) {
      // Inside on this side while s * (p + t d) <= half.
      const [num, den] = [half[k] - s * p[k], s * d];
      if (Math.abs(den) < 1e-12) {
        if (num < 0) return false;
      } else if (den > 0) t1 = Math.min(t1, num / den);
      else t0 = Math.max(t0, num / den);
    }
  }
  return t0 <= t1;
}

/** The ways a line may turn at each place, radians either way, least first; and how many steps on it looks for room. */
const TURNS = [0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, Math.PI / 2];
const LOOK = 6;

/**
 * Where those waiting in single file stand, from the head at `head` back the way `back` runs: each
 * `step` behind the one ahead, for the stretch from the one ahead to be `clear`, never more than a
 * right angle from `back`, so never towards the head. Turning no more than a right angle a place, it
 * cannot come back within a step of a place before (test/customs-exit.test.ts holds that over random
 * floors). Of the ways on, the one with the most room straight on, `LOOK` steps at the most; of those
 * as good, back towards `back` by a turn where it can, then straight on, then turned as little as it
 * must be, either way. `most` places at the most, fewer where no way on is clear. x, y and facing,
 * towards the one ahead, in threes.
 */
export function lineBack(head: readonly [number, number], back: readonly [number, number], clear: Clear, most: number, step: number): number[] {
  const start = angle([back[0], back[1]]);
  const places = [head[0], head[1], start + Math.PI];
  // A step from (x, y) along h: where it ends, if it is clear and not towards the head.
  const stepFrom = (x: number, y: number, h: number): V | null => {
    if (Math.cos(h - start) < -1e-9) return null;
    const [nx, ny] = [x + Math.cos(h) * step, y + Math.sin(h) * step];
    return clear(x, y, nx, ny) ? [nx, ny] : null;
  };
  let heading = start;
  while (places.length / 3 < most) {
    const [px, py] = [places[places.length - 3], places[places.length - 2]];
    const towards = heading + Math.max(-TURNS[0], Math.min(TURNS[0], Math.atan2(Math.sin(start - heading), Math.cos(start - heading))));
    let best: { h: number; at: V; room: number } | null = null;
    for (const h of [towards, heading, ...TURNS.flatMap((t) => [heading + t, heading - t])]) {
      const at = stepFrom(px, py, h);
      if (!at) continue;
      let room = 0;
      for (let [x, y] = at; room < LOOK; room += 1) {
        const next = stepFrom(x, y, h);
        if (!next) break;
        [x, y] = next;
      }
      if (!best || room > best.room) best = { h, at, room };
      if (room >= LOOK) break;
    }
    if (!best) break;
    heading = best.h;
    places.push(best.at[0], best.at[1], best.h + Math.PI);
  }
  return places;
}

/**
 * The edges of a ring as walls, x0, y0, x1, y1 in fours, with a gap at each door: where its middle,
 * `x`, `y`, lies on an edge, `wide` metres across.
 */
export function wallsWithDoors(ring: readonly number[], doors: readonly (readonly [number, number, number])[]): number[] {
  const walls: number[] = [];
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [x0, y0, x1, y1] = [ring[j], ring[j + 1], ring[i], ring[i + 1]];
    const length = Math.hypot(x1 - x0, y1 - y0);
    if (length < 1e-6) continue;
    const [ux, uy] = [(x1 - x0) / length, (y1 - y0) / length];
    const gaps: [number, number][] = [];
    for (const [x, y, wide] of doors) {
      const along = (x - x0) * ux + (y - y0) * uy;
      if (Math.abs(-(x - x0) * uy + (y - y0) * ux) < 0.05 && along >= 0 && along <= length) gaps.push([along - wide / 2, along + wide / 2]);
    }
    gaps.sort((a, b) => a[0] - b[0]);
    let from = 0;
    for (const [a, b] of gaps) {
      if (a > from) walls.push(x0 + ux * from, y0 + uy * from, x0 + ux * a, y0 + uy * a);
      from = Math.max(from, b);
    }
    if (from < length) walls.push(x0 + ux * from, y0 + uy * from, x1, y1);
  }
  return walls;
}

/**
 * Where a walk from `a` inside a hall to `b` outside it crosses the hall's edge, and the way out
 * square to the stretch of edge it crosses there; null where the step crosses no edge.
 */
export function squaredOut(ring: readonly number[], ax: number, ay: number, bx: number, by: number): { x: number; y: number; dx: number; dy: number } | null {
  let best: { t: number; x: number; y: number; dx: number; dy: number } | null = null;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [px, py, qx, qy] = [ring[j], ring[j + 1], ring[i], ring[i + 1]];
    const [rx, ry, sx, sy] = [bx - ax, by - ay, qx - px, qy - py];
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((px - ax) * sy - (py - ay) * sx) / den, v = ((px - ax) * ry - (py - ay) * rx) / den;
    if (t < 0 || t > 1 || v < 0 || v > 1 || (best && t >= best.t)) continue;
    // The edge's normal, turned to the way the walk goes.
    const len = Math.hypot(sx, sy);
    let [dx, dy] = [sy / len, -sx / len];
    if (dx * rx + dy * ry < 0) [dx, dy] = [-dx, -dy];
    best = { t, x: ax + rx * t, y: ay + ry * t, dx, dy };
  }
  return best && { x: best.x, y: best.y, dx: best.dx, dy: best.dy };
}

/** How far along a way from a point inside a ring its edge is; Infinity where the way meets none. */
export function toWall(ring: readonly number[], [x, y]: readonly [number, number], [dx, dy]: readonly [number, number]): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [px, py, sx, sy] = [ring[j], ring[j + 1], ring[i] - ring[j], ring[i + 1] - ring[j + 1]];
    const den = dx * sy - dy * sx;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((px - x) * sy - (py - y) * sx) / den, v = ((px - x) * dy - (py - y) * dx) / den;
    if (t > 0 && v >= 0 && v <= 1) best = Math.min(best, t);
  }
  return best;
}
