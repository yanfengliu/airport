// The ways about a room between places in it, for walkers moved straight from point to point there
// rather than down a floor field (grid.ts): at the airport, those sent to customs' secondary room,
// between its door, the X-ray, the benches and the places of its line. Every stretch of a way is
// looked at all along before it is walked, so nobody walks through what stands in the room or off
// its floor; the room's own `clear` says what may be walked along.

/**
 * The ways between a room's places: by `from * places + to`, the points walked through from one to
 * the other, x, y in pairs, ending at the other (none from a place to itself), null where there is
 * no way.
 */
export interface RoomWays {
  places: number;
  via: (number[] | null)[];
}

/** Along a stretch of floor in the room, how far apart it is looked at, metres; how far apart the points of the lattice laid about the room are; and how far from a place the lattice is joined to it. */
const LOOK_EVERY = 0.25;
const LATTICE = 1;
const LATTICE_REACH = 1.5;

/**
 * The ways between places in a room (`RoomWays`), `clear` saying whether a stretch from one point
 * to another may be walked, and of a point, as a stretch from it to itself, whether one may stand
 * there. Two places are joined straight where it is clear all along between them, looked at every
 * `LOOK_EVERY`; and by way of a lattice of points `LATTICE` apart over `box`, those `inRoom` where
 * one may stand, each joined to its neighbours and to the places near it likewise. Of the joins, the
 * shortest way; then each point on it that can be gone straight past, left out. So every stretch
 * walked has been looked at all along, and none is walked that has not. With the places alone to go
 * by, a way round what stood between two went by others, there and back: round customs' X-ray, along
 * its line.
 */
export function roomWays(places: readonly (readonly [number, number])[], clear: (ax: number, ay: number, bx: number, by: number) => boolean, inRoom: (x: number, y: number) => boolean, box: readonly [number, number, number, number]): RoomWays {
  const count = places.length;
  const nodes: (readonly [number, number])[] = [...places];
  const seen = new Map<number, boolean>();
  // Whether the floor is clear all along between two nodes, remembered.
  const along = (i: number, j: number): boolean => {
    const key = Math.min(i, j) * 1e6 + Math.max(i, j);
    let ok = seen.get(key);
    if (ok === undefined) {
      const [a, b] = [nodes[i], nodes[j]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / LOOK_EVERY));
      ok = true;
      for (let k = 0; k < n && ok; k += 1) {
        const [s, t] = [k / n, (k + 1) / n];
        ok = clear(a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
      }
      seen.set(key, ok);
    }
    return ok;
  };
  const joins: [number, number][][] = nodes.map(() => []);
  const join = (i: number, j: number): void => {
    const d = Math.hypot(nodes[j][0] - nodes[i][0], nodes[j][1] - nodes[i][1]);
    joins[i].push([j, d]);
    joins[j].push([i, d]);
  };
  for (let i = 0; i < count; i += 1) for (let j = i + 1; j < count; j += 1) if (along(i, j)) join(i, j);
  const [x0, y0, x1, y1] = box;
  const cols = Math.floor((x1 - x0) / LATTICE) + 1;
  const rows = Math.floor((y1 - y0) / LATTICE) + 1;
  const at = new Int32Array(cols * rows).fill(-1);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const [x, y] = [x0 + c * LATTICE, y0 + r * LATTICE];
      if (!inRoom(x, y) || !clear(x, y, x, y)) continue;
      at[r * cols + c] = nodes.length;
      nodes.push([x, y]);
      joins.push([]);
    }
  }
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const k = at[r * cols + c];
      if (k < 0) continue;
      for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
        const [cc, rr] = [c + dc, r + dr];
        const m = cc >= 0 && cc < cols && rr < rows ? at[rr * cols + cc] : -1;
        if (m >= 0 && along(k, m)) join(k, m);
      }
      for (let i = 0; i < count; i += 1) {
        if (Math.hypot(nodes[k][0] - places[i][0], nodes[k][1] - places[i][1]) <= LATTICE_REACH && along(i, k)) join(i, k);
      }
    }
  }
  // The nearest way from a node to every other along the joins: few nodes, so looked through, not heaped.
  const nearest = (from: number): { dist: Float64Array; prev: Int32Array } => {
    const dist = new Float64Array(nodes.length).fill(Infinity);
    const prev = new Int32Array(nodes.length).fill(-1);
    const done = new Uint8Array(nodes.length);
    dist[from] = 0;
    for (;;) {
      let at = -1;
      for (let k = 0; k < nodes.length; k += 1) if (!done[k] && dist[k] < Infinity && (at < 0 || dist[k] < dist[at])) at = k;
      if (at < 0) break;
      done[at] = 1;
      for (const [to, d] of joins[at]) {
        if (dist[at] + d < dist[to]) {
          dist[to] = dist[at] + d;
          prev[to] = at;
        }
      }
    }
    return { dist, prev };
  };
  const ways = places.map((_, i) => nearest(i));
  const via: (number[] | null)[] = [];
  for (let i = 0; i < count; i += 1) {
    for (let j = 0; j < count; j += 1) {
      const { dist, prev } = ways[i];
      if (dist[j] === Infinity) {
        via.push(null);
        continue;
      }
      const path: number[] = [];
      for (let k = j; k !== i; k = prev[k]) path.push(k);
      path.reverse();
      // From each point, on to the furthest point along the way it is joined straight to.
      const pts: number[] = [];
      let from = i;
      for (let k = 0; k < path.length; ) {
        let far = k;
        for (let m = path.length - 1; m > k; m -= 1) {
          if (along(from, path[m])) {
            far = m;
            break;
          }
        }
        from = path[far];
        pts.push(nodes[from][0], nodes[from][1]);
        k = far + 1;
      }
      via.push(pts);
    }
  }
  return { places: count, via };
}
