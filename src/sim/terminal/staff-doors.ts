// Where the staff of a place stand at their posts, and the doors they come on duty by and go off
// by: points near the place, on its floor, from which each post is walked to along the staff's
// side of the row, not through the line of passengers. Staff are not drawn beyond a door.
//
// A check-in agent stands inside the desk module, behind its counter; a security officer past the
// end of the x-ray belt, where the bags come off; a passport officer inside the booth's window; a
// gate agent beside the boarding lane at the podium. The holders of a row of desks, lanes or booths
// walk along an aisle on the staff's side of it: through the modules behind the counters, a little
// past the officers at the belts, behind the booths. A row's door is beyond one end of that aisle,
// wherever there is floor inside the walls; at a gate, beside the podium or in the doorway to the
// bridge. Every leg of every walk is clear of the walls: where a wall crosses a row's aisle, the
// posts beyond it come by a door at the row's other end, so that a place may have two.

import { BOOTH_FROM_PASSENGER, DESK_FROM_PASSENGER, LANE, SIZE } from './fittings.ts';
import type { Place } from './plan.ts';

export type Point = [number, number];

/** For each of a place's posts, the points walked from its door to it: the door first and the post last, or one point where the door is the post. */
export interface StaffWay {
  ways: Point[][];
  /** Whether some post had no door with a clear walk to it, so that its staff come and go from its own place in the aisle. */
  makeshift: boolean;
}

/** What the floor allows: a point to stand on, and a straight walk with no inner wall across it. */
export interface Floor {
  open(x: number, y: number): boolean;
  clear(ax: number, ay: number, bx: number, by: number): boolean;
}

/** A point `along` the place's heading and `aside` to its left from a server's spot. */
function from(place: Place, s: { x: number; y: number }, along: number, aside: number): Point {
  const ux = Math.cos(place.heading);
  const uy = Math.sin(place.heading);
  return [s.x + ux * along - uy * aside, s.y + uy * along + ux * aside];
}

/** Which side of a gate's middle a boarding lane is on: +1 to the left of its heading, -1 to the right. */
const sideOf = (place: Place, s: { x: number; y: number }): number => Math.sign((s.x - place.x) * -Math.sin(place.heading) + (s.y - place.y) * Math.cos(place.heading)) || 1;

/**
 * Where the holder of the post at a server stands: behind the desk, at the booth's window, where
 * the bags come off the belt, beside the boarding lane's reader. At a gate, the first spot beside
 * the reader, from the door back, that is on the floor inside the walls, as the reader is: on the
 * far side of the lane from the gate's middle, or, where that is outside, the near side.
 */
export function postAt(place: Place, s: { x: number; y: number }, floor: Floor): Point {
  if (place.kind === 'checkpoint') return from(place, s, 6.6, LANE.belt - 0.9);
  if (place.kind === 'customs') return from(place, s, BOOTH_FROM_PASSENGER + 0.3, 0);
  if (place.kind === 'holdroom') {
    const side = sideOf(place, s);
    // Its own side of the lane first, then, where that is outside, the other.
    for (const way of [side, -side]) {
      for (const along of [0.4, 0, -0.4, -0.8, -1.2]) {
        for (const aside of [1.55, 1.25]) {
          const spot = from(place, s, along, way * aside);
          if (floor.open(spot[0], spot[1])) return spot;
        }
      }
    }
    return from(place, s, 0.4, side * 1.55);
  }
  return from(place, s, DESK_FROM_PASSENGER + 0.3, 0);
}

/** Where along the staff's aisle the holder of a post turns to it. */
function aisleAt(place: Place, s: { x: number; y: number }, floor: Floor): Point {
  if (place.kind === 'checkpoint') return from(place, s, 7.4, LANE.belt - 0.9);
  if (place.kind === 'customs') return from(place, s, BOOTH_FROM_PASSENGER + SIZE.booth[1] / 2 + 0.5, 0);
  return postAt(place, s, floor);
}

/** Metres short of a post that the last leg of the walk to it is tested for walls to: a post may stand against one. */
const SHORT = 0.4;

/** Metres beyond the end of a row its door may be, nearest first. */
const BEYOND = [1.5, 3, 5, 8];

/** Metres from a post that a door round it may be, when no other will do, nearest first. */
const ROUND = [1.5, 3, 5];

/** The points of a walk, each a little way from the last: the first kept, any as good as where the walk already is dropped. */
function tidy(points: Point[]): Point[] {
  const out: Point[] = [points[0]];
  for (const point of points.slice(1)) if (Math.hypot(point[0] - out[out.length - 1][0], point[1] - out[out.length - 1][1]) > 0.05) out.push(point);
  return out;
}

/**
 * A place's staff doors and the ways from them to its posts, one for each of `servers`. The doors
 * tried, in turn: for a row, beyond each end of its aisle, the nearer end first at each distance;
 * for a gate, beside the podium or in the doorway; and last, for any post, a few metres round it.
 * Each post comes by the first door on the floor from which every leg of its walk is clear: to the
 * aisle's end, along the aisle, and in to the post; with none, it comes and goes from its own place
 * in the aisle, and the way says so.
 */
export function staffWay(place: Place, servers: readonly { x: number; y: number }[], floor: Floor): StaffWay {
  const aisle = servers.map((s) => aisleAt(place, s, floor));
  const posts = servers.map((s) => postAt(place, s, floor));
  // Doors, each with the end of the aisle it opens onto, by its index; -1 where the walk is straight to the post.
  const doors: { door: Point; end: number }[] = [];
  if (place.kind === 'holdroom') {
    const s = servers[0];
    const side = sideOf(place, s);
    // In the doorway to the bridge, then beside the podium, then behind it, then further off on either side.
    const spots: [number, number][] = [[1.6, 0], [0.4, side * 4], [-1.2, side * 3.5], [-3, side * 1.55], [-3, 0], [-1.2, -side * 3.5], [-5, side * 2], [-5, -side * 2], [-7, 0]];
    for (const [along, aside] of spots) doors.push({ door: from(place, s, along, aside), end: -1 });
  } else {
    const first = aisle[0];
    const last = aisle[aisle.length - 1];
    let [dx, dy] = [last[0] - first[0], last[1] - first[1]];
    let length = Math.hypot(dx, dy);
    // A row of one runs across the place's heading.
    if (length < 1e-6) [dx, dy, length] = [-Math.sin(place.heading), Math.cos(place.heading), 1];
    const [ux, uy] = [dx / length, dy / length];
    for (const beyond of BEYOND) {
      doors.push({ door: [first[0] - ux * beyond, first[1] - uy * beyond], end: 0 });
      doors.push({ door: [last[0] + ux * beyond, last[1] + uy * beyond], end: aisle.length - 1 });
    }
  }
  /** The walk to post `i` from a door, if the door is on the floor and every leg of the walk is clear. */
  const walkFrom = (door: Point, end: number, i: number): Point[] | null => {
    if (!floor.open(door[0], door[1])) return null;
    const way = tidy(end < 0 ? [door, posts[i]] : [door, aisle[end], aisle[i], posts[i]]);
    for (let k = 1; k < way.length; k += 1) {
      const [a, b] = [way[k - 1], way[k]];
      // The last leg is tested to a little short of the post.
      const reach = k === way.length - 1 ? Math.max(0, 1 - SHORT / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1)) : 1;
      if (!floor.clear(a[0], a[1], a[0] + (b[0] - a[0]) * reach, a[1] + (b[1] - a[1]) * reach)) return null;
    }
    return way;
  };
  let makeshift = false;
  const ways = posts.map((post, i) => {
    for (const { door, end } of doors) {
      const way = walkFrom(door, end, i);
      if (way) return way;
    }
    for (const r of ROUND) {
      for (let k = 0; k < 8; k += 1) {
        const way = walkFrom([post[0] + r * Math.cos((k * Math.PI) / 4), post[1] + r * Math.sin((k * Math.PI) / 4)], -1, i);
        if (way) return way;
      }
    }
    makeshift = true;
    return tidy([aisle[i], post]);
  });
  return { ways, makeshift };
}
