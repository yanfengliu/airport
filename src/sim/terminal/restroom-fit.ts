// How a restroom is laid out in the room the map draws for it. A restroom is shut but for a doorway
// in one wall; inside the doorway stands a screen wall, which hides the room from the concourse
// and is walked round at either end; basins stand side by side along the wall nearest the way in,
// stalls side by side along the others, each with its back to its wall and clear floor in front,
// and in a room deep enough in rows back to back down the middle; a hand dryer hangs either side
// of the doorway and a bin stands by the basins. Whoever waits for a stall waits behind the screen.
// The design, and what was tried and dropped, is in docs/design/rooms.md.
//
// The owner, on 9 December 2026, of a restroom as it was (one whole side open, glass round the
// rest, ten partitions against the far wall of a room 15 m across and nothing else): "This is how
// the restroom looks? It looks like shit."
//
// Geometry only: what may stand where on the floor is asked of the caller (fittings.ts), which
// puts what is planned here. A room is whatever outline the map gives it, so everything is placed
// along the walls as they run, and all of it is walked to from the doorway.

/** The numbers a restroom is laid out by, metres. */
export const RESTROOM = {
  /**
   * The doorway's width, the least wall left either side of it on its edge, and the narrowest a
   * doorway is made where something stands in part of it: a wall the map draws along the room's
   * front, with a gap of its own for the door.
   */
  doorway: 2.2,
  jamb: 0.3,
  narrowest: 0.9,
  /**
   * How far outside the doorway the walk to it ends, how far inside it the first step in ends, and
   * how far past the place outside the floor before the doorway is kept clear: a wall the map
   * draws a step in front of a room's wall leaves no way to its doorway.
   */
  outside: 0.8,
  entry: 0.8,
  before: 0.4,
  /**
   * The screen wall inside the doorway: how far in its middle stands, how far it reaches past the
   * doorway to either side, how thick and how tall it is, the room left to pass either end of it,
   * and the room behind it for those waiting.
   */
  screen: { in: 1.9, over: 0.45, thick: 0.14, height: 2.3, pass: 1.3, behind: 1.25 },
  /** Without a screen, the floor kept clear inside the doorway: how far in, and how far to either side of it. */
  open: { in: 1.7, over: 0.45 },
  /** Floor kept clear in front of a stall's door and of a basin. */
  stallFront: 0.9,
  basinFront: 0.8,
  /** How far in front of a stall's door, and of a basin, whoever uses it stands. */
  atDoor: 0.55,
  atBasin: 0.4,
  /** A hand dryer on the wall: how wide and how far out from it, and how far from the doorway's side. */
  dryer: { length: 0.3, depth: 0.2, aside: 0.6 },
  /**
   * Rows of stalls down the middle of a room deep enough for them, back to back either side of a
   * wall like the screen's: the floor left clear between the doors of stalls that face each other
   * across an aisle and round the ends of a row, and the fewest and the most stalls to a side of
   * one. No more, so that the way round a row from a stall beside it to a basin beyond it is never
   * far: a walker looks for a way round what stands between only so far to either side
   * (`CONFIG.walking.round.reach`).
   */
  aisle: 1.5,
  rowLeast: 3,
  rowMost: 10,
  /** At most so many stalls, basins, and places to wait; and basins to a stall, with so many at least. */
  stallsMost: 40,
  basinsMost: 12,
  waitsMost: 5,
  basinsAStall: 0.6,
  basinsLeast: 2,
  /**
   * What a way of laying a room out is worth, to choose between the places its doorway could be
   * and the walls its basins could be along: a screen, each stall up to so many, each basin up to
   * so many, and less the further the basins are from the doorway (a metre) and the doorway from
   * the middle of its wall (a metre). A basin counts for more than a stall: eleven stalls and one
   * basin is a poorer restroom than eight and four.
   */
  worth: { screen: 4, stall: 1, stalls: 12, basin: 1.5, basins: 6, far: 0.1, offMiddle: 0.4 },
  /** How far apart those waiting stand. */
  waitApart: 0.75,
  /** Half a body's width: what whoever walks in keeps from walls and from what stands on the floor. */
  body: 0.25,
  /** How far a fixture's back stands off its wall. */
  gap: 0.03,
} as const;

/** A room's outline, as the layout gives polygons. */
export interface RoomOutline {
  outer: readonly number[];
  holes?: readonly (readonly number[])[];
}

/** Something standing: where its middle is, and the way its front faces (out from the wall behind it), radians. */
export interface Placed {
  x: number;
  y: number;
  facing: number;
}

/** A restroom as planned. */
export interface RestroomPlan {
  /** The doorway: the edge of the outline it is in, and from where to where along it, metres from the edge's first corner. */
  doorway: { edge: number; from: number; to: number };
  /** The doorway's middle, and the way in through it, as a unit vector. */
  door: { x: number; y: number; ux: number; uy: number };
  /** The screen wall inside the doorway, if the room has room for one, and how long it is. */
  screen: (Placed & { length: number }) | null;
  /** The walls down the middle of a deep room that rows of stalls stand back to back against, and how long each is. */
  partitions: (Placed & { length: number })[];
  stalls: Placed[];
  basins: Placed[];
  dryers: Placed[];
  bin: Placed | null;
  /** Where whoever uses each stall stands in front of its door, and whoever uses each basin stands at it: x, y and the way they face. */
  doors: Placed[];
  washing: Placed[];
  /** Where those waiting for a stall stand, first first. */
  waits: Placed[];
  /** Just inside the doorway and just outside it, each facing in. */
  entry: Placed;
  outside: Placed;
}

/** The footprints of what is put, length (along its wall) by depth (out from it), metres. */
export interface RestroomSizes {
  stall: readonly [number, number];
  basin: readonly [number, number];
  bin: readonly [number, number];
}

/** What the caller knows of the floor. */
export interface RoomChecks {
  /** Whether a rectangle (its middle, the way its length runs, its half length and half depth) may stand there: on the floor, and nothing there already. */
  fits(x: number, y: number, heading: number, halfLength: number, halfDepth: number): boolean;
  /** Whether a point is floor someone can stand on, on the floor whoever comes is on. */
  stands(x: number, y: number): boolean;
}

/** A rectangle: its middle, the unit vector its length runs along, its half length and half depth. */
interface Rect {
  x: number;
  y: number;
  ax: number;
  ay: number;
  hl: number;
  hw: number;
}

/** A wall of the room: where it starts, the way it runs, the way out from it into the room, and how long it is. */
interface Line {
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  length: number;
}

/** A slot along a wall: what would stand there, the floor kept clear in front of it, where its user stands, and where along its edge it is. */
interface Slot {
  rect: Rect;
  zone: Rect;
  facing: number;
  stand: [number, number];
  edge: number;
  index: number;
}

function insideRing(r: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [r[i], r[i + 1], r[j], r[j + 1]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether a point is in a room. */
export function insideRoom(room: RoomOutline, x: number, y: number): boolean {
  return insideRing(room.outer, x, y) && !(room.holes ?? []).some((h) => insideRing(h, x, y));
}

function cornersOf(r: Rect): [number, number][] {
  const [lx, ly, wx, wy] = [r.ax * r.hl, r.ay * r.hl, -r.ay * r.hw, r.ax * r.hw];
  return [[r.x - lx - wx, r.y - ly - wy], [r.x + lx - wx, r.y + ly - wy], [r.x + lx + wx, r.y + ly + wy], [r.x - lx + wx, r.y - ly + wy]];
}

/** Whether two rectangles share floor: more than touch along a side. */
export function rectsMeet(a: Rect, b: Rect): boolean {
  const [ca, cb] = [cornersOf(a), cornersOf(b)];
  for (const [ux, uy] of [[a.ax, a.ay], [-a.ay, a.ax], [b.ax, b.ay], [-b.ay, b.ax]]) {
    let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of ca) [a0, a1] = [Math.min(a0, x * ux + y * uy), Math.max(a1, x * ux + y * uy)];
    for (const [x, y] of cb) [b0, b1] = [Math.min(b0, x * ux + y * uy), Math.max(b1, x * ux + y * uy)];
    if (a1 - b0 < 0.01 || b1 - a0 < 0.01) return false;
  }
  return true;
}

/** Whether a point is in a rectangle grown by `by` to every side. */
function inRect(r: Rect, x: number, y: number, by = 0): boolean {
  const [dx, dy] = [x - r.x, y - r.y];
  return Math.abs(dx * r.ax + dy * r.ay) <= r.hl + by && Math.abs(-dx * r.ay + dy * r.ax) <= r.hw + by;
}

function nearSegment(x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const l2 = dx * dx + dy * dy;
  const s = l2 ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / l2)) : 0;
  return Math.hypot(x0 + dx * s - x, y0 + dy * s - y);
}

/** Whether two stretches cross, each given by its ends. */
function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return d1 > 0 !== d2 > 0 && d3 > 0 !== d4 > 0;
}

/**
 * Lay a restroom out in its room, the doorway in edge `door` of its outline: null where no stall, no
 * basin or nowhere to wait can be had. `walls` says of each edge whether it stands as a wall, which
 * fixtures may be put against; an edge left open, where something already stands across its line,
 * does not. The doorway is in the middle of its edge where that leaves room for a screen inside
 * it; where it does not, of the places along the edge it could be, the one that gives the most: a
 * screen, then the most stalls and basins, then the nearest the middle.
 */
/**
 * Whether a doorway `gap` wide about a point of a room's wall, the room in from it along (ux, uy),
 * is clear to walk through: from `before` past the place outside to the place inside nothing
 * stands and no wall crosses, the room's own among them (a room that turns back on itself has a
 * wall of its own a step in front of another), and outside it is floor to stand on at both sides.
 */
export function thresholdClear(room: RoomOutline, x: number, y: number, ux: number, uy: number, gap: number, checks: RoomChecks): boolean {
  const out = RESTROOM.outside + RESTROOM.before;
  const mid = (RESTROOM.entry - out) / 2;
  if (!checks.fits(x + ux * mid, y + uy * mid, Math.atan2(ux, -uy), gap / 2, (RESTROOM.entry + out) / 2)) return false;
  for (let deep = 0.1; deep <= out + 1e-9; deep += 0.1) {
    for (let across = -gap / 2; across <= gap / 2 + 1e-9; across += 0.1) if (insideRoom(room, x - ux * deep - uy * across, y - uy * deep + ux * across)) return false;
  }
  // Floor to stand on all over it: none of it another room's.
  const columns = Math.max(2, Math.ceil((gap - 0.2) / 0.25) + 1);
  for (const deep of [0.2, 0.5, RESTROOM.outside, out]) {
    for (let k = 0; k < columns; k += 1) {
      const across = -gap / 2 + 0.1 + ((gap - 0.2) * k) / (columns - 1);
      if (!checks.stands(x - ux * deep - uy * across, y - uy * deep + ux * across)) return false;
    }
  }
  return true;
}

export function planRestroom(room: RoomOutline, door: number, walls: readonly boolean[], sizes: RestroomSizes, checks: RoomChecks): RestroomPlan | null {
  const ring = room.outer;
  const n = ring.length / 2;
  const rings = [ring, ...(room.holes ?? [])];
  let twice = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) twice += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  const turn = twice > 0 ? 1 : -1;
  /** An edge: where it starts, the way it runs, the way into the room from it, and how long it is. */
  const edges: Line[] = Array.from({ length: n }, (_, i) => {
    const [x, y, bx, by] = [ring[i * 2], ring[i * 2 + 1], ring[((i + 1) % n) * 2], ring[((i + 1) % n) * 2 + 1]];
    const length = Math.hypot(bx - x, by - y) || 1e-9;
    const [tx, ty] = [(bx - x) / length, (by - y) / length];
    return { x, y, tx, ty, nx: -ty * turn, ny: tx * turn, length };
  });
  const d = edges[door];
  const width = Math.min(RESTROOM.doorway, d.length - 2 * RESTROOM.jamb);
  if (width < 1.2) return null;

  /** A rectangle wholly in the room: its corners in it, a hair in from its sides, and no wall of the room across a side of it. */
  const rectInside = (r: Rect): boolean => {
    const c = cornersOf({ ...r, hl: r.hl - 0.005, hw: r.hw - 0.005 });
    for (const [x, y] of c) if (!insideRoom(room, x, y)) return false;
    for (const other of rings) {
      for (let i = 0, j = other.length - 2; i < other.length; j = i, i += 2) {
        for (let k = 0; k < 4; k += 1) if (cross(c[k][0], c[k][1], c[(k + 1) % 4][0], c[(k + 1) % 4][1], other[j], other[j + 1], other[i], other[i + 1])) return false;
      }
    }
    return true;
  };
  /** Whether two rectangles share floor, those far apart told so at once. */
  const meet = (a: Rect, b: Rect): boolean => Math.hypot(a.x - b.x, a.y - b.y) < Math.hypot(a.hl, a.hw) + Math.hypot(b.hl, b.hw) && rectsMeet(a, b);

  /**
   * The slots along a wall of the room, edge `i`, for fixtures `length` by `depth`, side by side
   * from the middle of its run, with `front` of floor kept clear before each and its user `at`
   * from its front: those that are in the room, on the floor, with nothing there already.
   */
  const slotsAlong = (e: Line, i: number, [length, depth]: readonly [number, number], front: number, at: number): Slot[] => {
    const count = Math.floor((e.length - 0.1) / length);
    const start = (e.length - count * length) / 2;
    const facing = Math.atan2(e.ny, e.nx);
    const slots: Slot[] = [];
    for (let k = 0; k < count; k += 1) {
      const s = start + (k + 0.5) * length;
      const [wx, wy] = [e.x + e.tx * s, e.y + e.ty * s];
      const out = (m: number): [number, number] => [wx + e.nx * m, wy + e.ny * m];
      const [x, y] = out(RESTROOM.gap + depth / 2);
      const [zx, zy] = out(RESTROOM.gap + depth + front / 2);
      const rect: Rect = { x, y, ax: e.tx, ay: e.ty, hl: length / 2, hw: depth / 2 };
      const zone: Rect = { x: zx, y: zy, ax: e.tx, ay: e.ty, hl: length / 2 - 0.02, hw: front / 2 };
      const stand = out(RESTROOM.gap + depth + at);
      // Nothing of the map's in it or in the floor before it: a wall drawn through the room a step in front of a stall would stand between the stall and its door.
      const along = Math.atan2(e.ty, e.tx);
      if (rectInside(rect) && rectInside(zone) && checks.fits(x, y, along, rect.hl, rect.hw) && checks.fits(zx, zy, along, zone.hl, zone.hw) && checks.stands(stand[0], stand[1])) slots.push({ rect, zone, facing, stand, edge: i, index: k });
    }
    return slots;
  };
  /** The slots along each wall of the room but the door's. */
  const slotsFor = (size: readonly [number, number], front: number, at: number): Slot[][] => edges.map((e, i) => (i === door || !walls[i] ? [] : slotsAlong(e, i, size, front, at)));
  const basinSlots = slotsFor(sizes.basin, RESTROOM.basinFront, RESTROOM.atBasin);
  const stallSlots = slotsFor(sizes.stall, RESTROOM.stallFront, RESTROOM.atDoor);
  const byLength = Array.from({ length: n }, (_, i) => i).sort((a, b) => edges[b].length - edges[a].length || a - b);
  /** The main wall of stalls: the longest that takes two. Rows down the middle of the room run along it. */
  const main = byLength.find((i) => stallSlots[i].length >= 2) ?? -1;

  const [stallLong, stallDeep] = sizes.stall;
  /** How far out a row of stalls against a wall reaches, and how far one down the middle reaches from the middle of the wall it backs on. */
  const rowReach = RESTROOM.gap + stallDeep;
  const rowHalf = RESTROOM.screen.thick / 2 + rowReach;
  /**
   * Where rows of stalls may stand down the middle of the room, back to back either side of a wall
   * like the screen's: lines along the main wall of stalls, as many as leave an aisle between every
   * two rows of doors, evenly between the main wall and the far side of the room, each with the
   * stretches of it that are in the room, and along each stretch the places a stall may stand
   * either side of the wall, back to back: in the room, on the floor, with nothing of the map's
   * there or across the floor before either door. Without them a room 15 m by 14 m had sixteen
   * stalls along one wall, eight basins along another and 150 square metres of nothing.
   */
  interface RowSpan {
    /** Where its first place starts, metres along the line. */
    first: number;
    /** At each place the piece of wall and the stall either side of it, or null where they may not stand. */
    pairs: ({ spine: Rect; slots: Slot[] } | null)[];
  }
  const rowLines: { x: number; y: number; spans: RowSpan[] }[] = [];
  if (main >= 0) {
    const m = edges[main];
    let depth = 0;
    for (let i = 0; i < ring.length; i += 2) depth = Math.max(depth, (ring[i] - m.x) * m.nx + (ring[i + 1] - m.y) * m.ny);
    const count = Math.floor((depth - 2 * rowReach - RESTROOM.aisle) / (2 * rowHalf + RESTROOM.aisle));
    // The aisles all one width.
    const aisle = (depth - 2 * rowReach - 2 * rowHalf * count) / (count + 1);
    for (let k = 1; k <= count; k += 1) {
      const off = rowReach + aisle * k + rowHalf * (2 * k - 1);
      const [x, y] = [m.x + m.nx * off, m.y + m.ny * off];
      // Where the line is in the room: between its crossings of the room's outline, two by two.
      const crossings: number[] = [];
      for (const other of rings) {
        for (let i = 0, j = other.length - 2; i < other.length; j = i, i += 2) {
          const [a, b] = [(other[j] - x) * m.nx + (other[j + 1] - y) * m.ny, (other[i] - x) * m.nx + (other[i + 1] - y) * m.ny];
          if (a > 0 === b > 0) continue;
          const t = a / (a - b);
          crossings.push((other[j] + (other[i] - other[j]) * t - x) * m.tx + (other[j + 1] + (other[i + 1] - other[j + 1]) * t - y) * m.ty);
        }
      }
      crossings.sort((a, b) => a - b);
      const heading = Math.atan2(m.ty, m.tx);
      const spans: RowSpan[] = [];
      for (let c = 0; c + 1 < crossings.length; c += 2) {
        const cells = Math.floor((crossings[c + 1] - crossings[c] + 1e-9) / stallLong);
        const first = (crossings[c] + crossings[c + 1]) / 2 - (cells * stallLong) / 2;
        const pairs = Array.from({ length: cells }, (_, at): { spine: Rect; slots: Slot[] } | null => {
          const s = first + (at + 0.5) * stallLong;
          const [sx, sy] = [x + m.tx * s, y + m.ty * s];
          const spine: Rect = { x: sx, y: sy, ax: m.tx, ay: m.ty, hl: stallLong / 2, hw: RESTROOM.screen.thick / 2 };
          if (!rectInside(spine) || !checks.fits(sx, sy, heading, spine.hl, spine.hw)) return null;
          const slots: Slot[] = [];
          for (const side of [1, -1]) {
            const [nx, ny] = [side * m.nx, side * m.ny];
            const out = (q: number): [number, number] => [sx + nx * q, sy + ny * q];
            const [rx, ry] = out(rowHalf - stallDeep / 2);
            const [zx, zy] = out(rowHalf + RESTROOM.stallFront / 2);
            const stand = out(rowHalf + RESTROOM.atDoor);
            const rect: Rect = { x: rx, y: ry, ax: m.tx, ay: m.ty, hl: stallLong / 2, hw: stallDeep / 2 };
            const zone: Rect = { x: zx, y: zy, ax: m.tx, ay: m.ty, hl: stallLong / 2 - 0.02, hw: RESTROOM.stallFront / 2 };
            if (!rectInside(rect) || !rectInside(zone) || !checks.fits(rx, ry, heading, rect.hl, rect.hw) || !checks.fits(zx, zy, heading, zone.hl, zone.hw) || !checks.stands(stand[0], stand[1])) return null;
            // Its wall is numbered when the row is put: `edge` then says which row and which side of it.
            slots.push({ rect, zone, facing: Math.atan2(ny, nx), stand, edge: side > 0 ? 0 : 1, index: at });
          }
          return { spine, slots };
        });
        spans.push({ first, pairs });
      }
      rowLines.push({ x, y, spans });
    }
  }

  /** Whether a place is on floor that a draft's doorway was walked from, or under something of the draft's that was walked to. */
  type Within = (at: readonly [number, number]) => boolean;

  interface Draft {
    along: number;
    /** How wide its doorway is. */
    gap: number;
    at: (deep: number, across: number) => [number, number];
    screened: boolean;
    screen: RestroomPlan['screen'];
    partitions: RestroomPlan['partitions'];
    /** The ways round the ends of the rows down the middle: floor nothing stands on and nobody waits on. */
    aisles: Rect[];
    /** The screen, where it has one. */
    fixed: Rect[];
    solid: Rect[];
    zones: Rect[];
    stalls: Slot[];
    basins: Slot[];
    bin: Placed | null;
    dryers: Placed[];
    score: number;
  }

  /** The best there is with the doorway at a place along its wall: all of the room looked to, or only what is `within`. */
  const attempt = (along: number, screened: boolean, within: Within | null = null): Draft | null => {
    const [mx, my] = [d.x + d.tx * along, d.y + d.ty * along];
    const [ux, uy] = [d.nx, d.ny];
    const [vx, vy] = [-uy, ux];
    const at = (deep: number, across: number): [number, number] => [mx + ux * deep + vx * across, my + uy * deep + vy * across];
    const into = Math.atan2(uy, ux);
    const outside = at(-RESTROOM.outside, 0);
    const entry = at(RESTROOM.entry, 0);
    if (!checks.stands(outside[0], outside[1]) || !insideRoom(room, entry[0], entry[1]) || !checks.stands(entry[0], entry[1])) return null;
    const here = (slot: Slot): boolean => !within || within(slot.stand);
    // The threshold, from the floor before the doorway to the place inside: nothing stands in it,
    // no wall crosses it, and all its width opens on floor to stand on. Where something is in the
    // way, the doorway is as much narrower as leaves it clear.
    let gap = width;
    while (gap >= RESTROOM.narrowest - 1e-9 && !thresholdClear(room, mx, my, ux, uy, gap, checks)) gap -= 0.1;
    if (gap < RESTROOM.narrowest - 1e-9) return null;
    // The floor kept clear inside the doorway: with a screen, round it and behind it; without, a step in.
    const s = RESTROOM.screen;
    const half = width / 2 + (screened ? s.over + s.pass : RESTROOM.open.over);
    const deep = screened ? s.in + s.thick / 2 + s.behind : RESTROOM.open.in;
    const [kx, ky] = at((deep + 0.05) / 2, 0);
    const keep: Rect = { x: kx, y: ky, ax: vx, ay: vy, hl: half, hw: (deep - 0.05) / 2 };
    if (!rectInside(keep)) return null;
    const fixed: Rect[] = [];
    let screen: RestroomPlan['screen'] = null;
    /** Where those waiting stand behind the screen: no way round a row down the middle runs over it. */
    let waiting: Rect | null = null;
    if (screened) {
      const [wx, wy] = at(s.in + s.thick / 2 + 0.5, 0);
      waiting = { x: wx, y: wy, ax: vx, ay: vy, hl: width / 2 + s.over, hw: 0.5 };
      const [x, y] = at(s.in, 0);
      const rect: Rect = { x, y, ax: vx, ay: vy, hl: width / 2 + s.over, hw: s.thick / 2 };
      if (!checks.fits(x, y, Math.atan2(vy, vx), rect.hl, rect.hw)) return null;
      fixed.push(rect);
      // It faces the doorway.
      screen = { x, y, facing: into + Math.PI, length: rect.hl * 2 };
    }
    const near = (slot: Slot): number => Math.hypot(slot.rect.x - mx, slot.rect.y - my);
    // A hand dryer on the door's wall, either side of the doorway.
    const dryers: Placed[] = [];
    for (const side of [-1, 1]) {
      const aside = along + side * (width / 2 + RESTROOM.dryer.aside);
      if (aside < 0.3 || aside > d.length - 0.3) continue;
      const out = RESTROOM.gap + RESTROOM.dryer.depth / 2;
      const [x, y] = [d.x + d.tx * aside + ux * out, d.y + d.ty * aside + uy * out];
      const rect: Rect = { x, y, ax: d.tx, ay: d.ty, hl: RESTROOM.dryer.length / 2, hw: RESTROOM.dryer.depth / 2 };
      if (rectInside(rect)) dryers.push({ x, y, facing: into });
    }

    interface Filled {
      solid: Rect[];
      zones: Rect[];
      stalls: Slot[];
      bin: Placed | null;
      partitions: RestroomPlan['partitions'];
      /** The ways round the ends of the rows down the middle. */
      ways: Rect[];
    }
    /**
     * The room with these basins: stalls along the walls in runs and down the middle in rows, and
     * a bin at an end of the basins. The walls first and the rows where they leave floor, or the
     * rows first and the walls round them: whichever gives the more stalls, which depends on how
     * the room lies.
     */
    const fill = (basins: readonly Slot[]): Filled => {
      const wallsFirst = laid(basins, false);
      // With no row to stand, the two are one.
      if (main < 0 || !rowLines.length) return wallsFirst;
      const rowsFirst = laid(basins, true);
      return rowsFirst.stalls.length > wallsFirst.stalls.length ? rowsFirst : wallsFirst;
    };
    const laid = (basins: readonly Slot[], rowsFirst: boolean): Filled => {
      const solid = [...fixed, ...basins.map((slot) => slot.rect)];
      const zones = [keep, ...basins.map((slot) => slot.zone)];
      const stalls: Slot[] = [];
      const partitions: RestroomPlan['partitions'] = [];
      const ways: Rect[] = [];
      const free = (slot: Slot): boolean => here(slot) && !solid.some((r) => meet(r, slot.rect) || meet(r, slot.zone)) && !zones.some((z) => meet(z, slot.rect)) && !ways.some((z) => meet(z, slot.rect));
      /** Stalls side by side along the walls, the longest wall first: runs of two and more, and a stall alone only where nothing takes two. */
      const alongWalls = (): void => {
        const before = stalls.length;
        for (const least of [2, 1]) {
          if (stalls.length > before || (least === 1 && before)) break;
          for (const i of byLength) {
            const open = stallSlots[i].filter(free);
            for (let from = 0; from < open.length; ) {
              let to = from + 1;
              while (to < open.length && open[to].index === open[to - 1].index + 1) to += 1;
              if (to - from >= least && RESTROOM.stallsMost - stalls.length >= least) {
                for (const slot of open.slice(from, to)) {
                  if (stalls.length >= RESTROOM.stallsMost) break;
                  solid.push(slot.rect);
                  zones.push(slot.zone);
                  stalls.push(slot);
                }
              }
              from = to;
            }
          }
        }
      };
      /**
       * Rows down the middle, where what stands already leaves floor for them: on each line the
       * longest run of places where a stall may stand either side of the wall, with a way round
       * each end of the row, an aisle of floor nothing stands on.
       */
      const downTheMiddle = (): void => {
        for (const line of main < 0 ? [] : rowLines) {
          const m = edges[main];
          const heading = Math.atan2(m.ty, m.tx);
          // Two by two: a row has as many stalls one side as the other.
          const most = Math.min(RESTROOM.rowMost, Math.floor((RESTROOM.stallsMost - stalls.length) / 2));
          if (most < RESTROOM.rowLeast) break;
          let row: { pairs: Slot[][]; mid: number; ends: Rect[] } | null = null;
          for (const { first, pairs } of line.spans) {
            const cells = pairs.length;
            /** The two stalls at a place along the line, back to back, where both may stand with the wall between them for what stands already. */
            const pair = (c: number): Slot[] | null => {
              const made = pairs[c];
              if (!made || meet(made.spine, keep) || solid.some((r) => meet(r, made.spine)) || !made.slots.every(free)) return null;
              return made.slots;
            };
            /** The floor past an end of a row whose end stalls are at place `c`: an aisle of it, as wide as the row and a body's clearance over. */
            const past = (c: number, side: number): Rect => {
              const s = first + (c + 0.5) * stallLong + side * (stallLong / 2 + RESTROOM.aisle / 2);
              return { x: line.x + m.tx * s, y: line.y + m.ty * s, ax: m.tx, ay: m.ty, hl: RESTROOM.aisle / 2, hw: rowHalf + RESTROOM.body };
            };
            /** Whether that floor is a way round the row: in the room, with nothing standing on it, and none of it where people wait behind the screen. */
            const way = (r: Rect): boolean => rectInside(r) && !(waiting && meet(r, waiting)) && !solid.some((q) => meet(q, r)) && checks.fits(r.x, r.y, heading, r.hl, r.hw);
            for (let start = 0; start < cells; ) {
              const run: Slot[][] = [];
              for (let found = pair(start); found && start + run.length < cells; found = start + run.length < cells ? pair(start + run.length) : null) run.push(found);
              let [from, to] = [0, run.length];
              while (to - from >= RESTROOM.rowLeast && !way(past(start + from, -1))) from += 1;
              while (to - from >= RESTROOM.rowLeast && !way(past(start + to - 1, 1))) to -= 1;
              // No longer than a row is: what is over is taken off both ends alike.
              const over = Math.max(0, to - from - most);
              [from, to] = [from + Math.floor(over / 2), to - Math.ceil(over / 2)];
              if (to - from >= RESTROOM.rowLeast && to - from > (row?.pairs.length ?? 0)) {
                const ends = [past(start + from, -1), past(start + to - 1, 1)];
                if (ends.every(way)) row = { pairs: run.slice(from, to), mid: first + ((start + from + start + to) / 2) * stallLong, ends };
              }
              start += run.length + 1;
            }
          }
          if (!row) continue;
          // The wall they back on: a hand longer than its stalls, so that the last of them is not short of wall.
          const length = row.pairs.length * stallLong + 0.12;
          const [x, y] = [line.x + m.tx * row.mid, line.y + m.ty * row.mid];
          if (!checks.fits(x, y, heading, length / 2, RESTROOM.screen.thick / 2)) continue;
          solid.push({ x, y, ax: m.tx, ay: m.ty, hl: length / 2, hw: RESTROOM.screen.thick / 2 });
          for (const made of row.pairs.flat()) {
            const slot = { ...made, edge: n + 2 * partitions.length + made.edge };
            solid.push(slot.rect);
            zones.push(slot.zone);
            stalls.push(slot);
          }
          partitions.push({ x, y, facing: Math.atan2(m.ny, m.nx), length });
          ways.push(...row.ends);
        }
      };
      if (rowsFirst) downTheMiddle();
      alongWalls();
      if (!rowsFirst) downTheMiddle();
      // A bin at an end of the basins, the end nearer the doorway first.
      let bin: Placed | null = null;
      const e = edges[basins[0].edge];
      const [length, depth] = sizes.bin;
      const out = (depth - sizes.basin[1]) / 2;
      const ends = [basins[0], basins[basins.length - 1]].map((slot, k): Rect => {
        const off = (k ? 1 : -1) * (sizes.basin[0] / 2 + length / 2 + 0.06);
        return { x: slot.rect.x + e.tx * off + e.nx * out, y: slot.rect.y + e.ty * off + e.ny * out, ax: e.tx, ay: e.ty, hl: length / 2, hw: depth / 2 };
      }).sort((a, b) => Math.hypot(a.x - mx, a.y - my) - Math.hypot(b.x - mx, b.y - my));
      for (const rect of ends) {
        if (!rectInside(rect) || solid.some((r) => meet(r, rect)) || zones.some((z, k) => k > basins.length && meet(z, rect)) || ways.some((z) => meet(z, rect)) || meet(keep, rect) || !checks.fits(rect.x, rect.y, Math.atan2(rect.ay, rect.ax), rect.hl, rect.hw)) continue;
        solid.push(rect);
        bin = { x: rect.x, y: rect.y, facing: basins[0].facing };
        break;
      }
      return { solid, zones, stalls, bin, partitions, ways };
    };

    // Basins side by side along one wall, from the place on it nearest the doorway: the wall that
    // leaves the most stalls, and of those as good, the nearest. No more basins than the stalls want.
    let best: Draft | null = null;
    for (const slots of basinSlots) {
      const open = slots.filter((slot) => here(slot) && !fixed.some((r) => meet(r, slot.rect) || meet(r, slot.zone)) && !meet(keep, slot.rect));
      if (!open.length) continue;
      const first = open.reduce((a, b) => (near(b) < near(a) ? b : a));
      const run = [first];
      for (const step of [-1, 1]) {
        for (let k = first.index + step; ; k += step) {
          const next = open.find((slot) => slot.index === k);
          if (!next) break;
          run.push(next);
        }
      }
      run.sort((a, b) => near(a) - near(b));
      const w = RESTROOM.worth;
      /** What this wall's basins are worth with so many of them and so many stalls. */
      const worth = (count: number, stalls: number): number => (screen ? w.screen : 0) + w.stall * Math.min(stalls, w.stalls) + w.basin * Math.min(count, w.basins) - w.far * near(first) - w.offMiddle * Math.abs(along - d.length / 2);
      // Not worth laying out where every basin it has room for and every stall that counts would not better the best so far.
      if (best && worth(run.length, w.stalls) <= best.score + 1e-9) continue;
      const inOrder = (count: number): Slot[] => run.slice(0, count).sort((a, b) => a.index - b.index);
      let basins = inOrder(RESTROOM.basinsMost);
      let filled = fill(basins);
      if (!filled.stalls.length) continue;
      const wanted = Math.min(RESTROOM.basinsMost, Math.max(RESTROOM.basinsLeast, Math.ceil(filled.stalls.length * RESTROOM.basinsAStall)));
      if (basins.length > wanted) {
        basins = inOrder(wanted);
        filled = fill(basins);
      }
      // A wall full of basins from end to end has no room for the bin: one basin fewer, and the bin in its place.
      if (!filled.bin && basins.length > RESTROOM.basinsLeast) {
        const fewer = inOrder(basins.length - 1);
        const again = fill(fewer);
        if (again.bin && again.stalls.length >= filled.stalls.length) [basins, filled] = [fewer, again];
      }
      const score = worth(basins.length, filled.stalls.length);
      if (!best || score > best.score + 1e-9) best = { along, gap, at, screened, screen, partitions: filled.partitions, aisles: filled.ways, fixed, solid: filled.solid, zones: filled.zones, stalls: filled.stalls, basins, bin: filled.bin, dryers: dryers.filter((q) => !filled.solid.some((r) => inRect(r, q.x, q.y, 0.2))), score };
    }
    return best;
  };

  /** Whether a body may be at a point for all that is there apart from the restroom's own: a wall the map draws through the room, or something of another's. */
  const body = (x: number, y: number): boolean => checks.fits(x, y, 0, RESTROOM.body, RESTROOM.body);

  /**
   * A draft made good: where people wait, and its stalls in the order they are come to. It is good
   * only with every stall and basin of it walked to from the doorway; with one that is not, what
   * was walked to is given back, for the room to be laid out again within that.
   */
  const finish = (draft: Draft): RestroomPlan | { within: Within } | null => {
    const { along, gap, at, solid, zones } = draft;
    const s = RESTROOM.screen;
    const into = Math.atan2(d.ny, d.nx);
    // The walls as they stand, the doorway left out of its edge: what a body keeps off.
    const standing: number[] = [];
    edges.forEach((e, i) => {
      const piece = (from: number, to: number): void => {
        if (to - from > 0.01) standing.push(e.x + e.tx * from, e.y + e.ty * from, e.x + e.tx * to, e.y + e.ty * to);
      };
      if (i !== door) piece(0, e.length);
      else {
        piece(0, along - gap / 2);
        piece(along + gap / 2, e.length);
      }
    });
    for (const hole of room.holes ?? []) for (let i = 0, j = hole.length - 2; i < hole.length; j = i, i += 2) standing.push(hole[j], hole[j + 1], hole[i], hole[i + 1]);
    const clear = (x: number, y: number): boolean => {
      if (!insideRoom(room, x, y)) return false;
      for (let k = 0; k < standing.length; k += 4) if (nearSegment(x, y, standing[k], standing[k + 1], standing[k + 2], standing[k + 3]) < RESTROOM.body) return false;
      return !solid.some((r) => inRect(r, x, y, RESTROOM.body)) && body(x, y);
    };
    // Where those waiting stand: behind the screen, in pairs out from its middle; with no screen,
    // along the door's wall to either side of the doorway, and failing that in a file on into the room.
    const candidates: [number, number][] = [];
    if (draft.screened) {
      const reach = width / 2 + s.over - 0.3;
      for (let k = 0; k < 12; k += 1) {
        const across = (k % 2 ? 1 : -1) * (RESTROOM.waitApart / 2 + RESTROOM.waitApart * Math.floor(k / 2));
        if (Math.abs(across) <= reach) candidates.push(at(s.in + s.thick / 2 + 0.5, across));
      }
    } else {
      for (let k = 0; k < 8; k += 1) candidates.push(at(0.55, (k % 2 ? 1 : -1) * (width / 2 + RESTROOM.open.over + 0.3 + RESTROOM.waitApart * Math.floor(k / 2))));
      for (let k = 0; k < 6; k += 1) candidates.push(at(RESTROOM.open.in + 0.4 + RESTROOM.waitApart * k, 0));
    }
    // The floor a body is clear on, a quarter of a metre at a time: what stands and the walls
    // stamped out of it, with the doorway shut, so that what is walked to is walked to inside.
    const cell = 0.25;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < ring.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, ring[i]), Math.min(y0, ring[i + 1]), Math.max(x1, ring[i]), Math.max(y1, ring[i + 1])];
    [x0, y0] = [x0 - 2 * cell, y0 - 2 * cell];
    const cols = Math.ceil((x1 - x0) / cell) + 3;
    const rows = Math.ceil((y1 - y0) / cell) + 3;
    /** 0 unlooked at, 1 walked to, 2 shut. */
    const state = new Uint8Array(cols * rows);
    const cellAt = (x: number, y: number): number => {
      const [col, row] = [Math.round((x - x0) / cell), Math.round((y - y0) / cell)];
      return col < 0 || row < 0 || col >= cols || row >= rows ? -1 : row * cols + col;
    };
    const shut = (x: number, y: number, by: number, test: (cx: number, cy: number) => boolean): void => {
      const reach = Math.ceil(by / cell) + 1;
      const [col, row] = [Math.round((x - x0) / cell), Math.round((y - y0) / cell)];
      for (let r = Math.max(0, row - reach); r <= Math.min(rows - 1, row + reach); r += 1) {
        for (let c = Math.max(0, col - reach); c <= Math.min(cols - 1, col + reach); c += 1) if (!state[r * cols + c] && test(x0 + c * cell, y0 + r * cell)) state[r * cols + c] = 2;
      }
    };
    const doorway = [d.x + d.tx * (along - gap / 2), d.y + d.ty * (along - gap / 2), d.x + d.tx * (along + gap / 2), d.y + d.ty * (along + gap / 2)];
    for (const walls of [standing, doorway]) {
      for (let k = 0; k < walls.length; k += 4) {
        const [ax, ay, bx, by] = [walls[k], walls[k + 1], walls[k + 2], walls[k + 3]];
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (cell / 2)));
        for (let q = 0; q <= steps; q += 1) shut(ax + ((bx - ax) * q) / steps, ay + ((by - ay) * q) / steps, RESTROOM.body, (cx, cy) => nearSegment(cx, cy, ax, ay, bx, by) < RESTROOM.body);
      }
    }
    for (const r of solid) shut(r.x, r.y, Math.hypot(r.hl, r.hw) + RESTROOM.body, (cx, cy) => inRect(r, cx, cy, RESTROOM.body));
    const [ex, ey] = at(RESTROOM.entry, 0);
    const first = cellAt(ex, ey);
    if (first < 0 || state[first] === 2) return null;
    // Outward from the doorway a square at a time, so that each is come to by the shortest way: how many squares that is.
    const steps = new Int32Array(cols * rows).fill(-1);
    const queue = [first];
    state[first] = 1;
    steps[first] = 0;
    for (let head = 0; head < queue.length; head += 1) {
      const c = queue[head];
      const [col, row] = [c % cols, Math.floor(c / cols)];
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [nc, nr] = [col + dc, row + dr];
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || state[nr * cols + nc]) continue;
        // Not where a wall of the map's stands in the room, or anything else that is not the restroom's.
        if (!body(x0 + nc * cell, y0 + nr * cell)) {
          state[nr * cols + nc] = 2;
          continue;
        }
        state[nr * cols + nc] = 1;
        steps[nr * cols + nc] = steps[c] + 1;
        queue.push(nr * cols + nc);
      }
    }
    /** How far the walk from the doorway to a point is, in squares: to the point's own square of floor, or one beside it. Infinity where there is no way. */
    const walk = ([x, y]: readonly [number, number]): number => {
      let least = Infinity;
      for (const [dx, dy] of [[0, 0], [cell, 0], [-cell, 0], [0, cell], [0, -cell]]) {
        const c = cellAt(x + dx, y + dy);
        if (c >= 0 && state[c] === 1) least = Math.min(least, steps[c]);
      }
      return least;
    };
    const reached = (at: readonly [number, number]): boolean => walk(at) < Infinity;
    // Something of it not walked to, a wall the map draws through the room being in the way or
    // what stands having shut a gap: the floor that was walked to, and what stands on it.
    const all = [...draft.stalls, ...draft.basins];
    if (!all.every((slot) => reached(slot.stand))) {
      const kept = [...draft.fixed, ...all.filter((slot) => reached(slot.stand)).map((slot) => slot.rect)];
      return { within: ([x, y]) => reached([x, y]) || kept.some((r) => inRect(r, x, y, 0)) };
    }
    // The stalls in the order they are come to from the doorway: whoever comes in takes the first
    // free one, as people do, and the far end of a big room is used when the near end is full.
    const stalls = [...draft.stalls].sort((a, b) => walk(a.stand) - walk(b.stand));
    const basins = draft.basins;
    const waits = candidates.filter(([x, y]) => clear(x, y) && checks.stands(x, y) && !zones.slice(1).some((z) => inRect(z, x, y, 0.1)) && !draft.aisles.some((z) => inRect(z, x, y, 0.1)) && reached([x, y])).slice(0, RESTROOM.waitsMost);
    if (!stalls.length || !basins.length || !waits.length) return null;
    const placed = (slot: Slot): Placed => ({ x: slot.rect.x, y: slot.rect.y, facing: slot.facing });
    const user = (slot: Slot): Placed => ({ x: slot.stand[0], y: slot.stand[1], facing: slot.facing + Math.PI });
    const [ox, oy] = at(-RESTROOM.outside, 0);
    return {
      doorway: { edge: door, from: along - gap / 2, to: along + gap / 2 },
      door: { x: d.x + d.tx * along, y: d.y + d.ty * along, ux: d.nx, uy: d.ny },
      screen: draft.screen,
      partitions: draft.partitions,
      stalls: stalls.map(placed),
      basins: basins.map(placed),
      dryers: draft.dryers,
      bin: draft.bin,
      doors: stalls.map(user),
      washing: basins.map(user),
      waits: waits.map(([x, y]) => ({ x, y, facing: into })),
      entry: { x: ex, y: ey, facing: into },
      outside: { x: ox, y: oy, facing: into },
    };
  };

  // The doorway in the middle of its edge, if that leaves room for a screen; else wherever along it
  // gives the most, a quarter of a metre at a time to either side: a gap in a wall the map draws
  // along the room's front is little wider than a doorway.
  /**
   * A draft made good. Where some of it is not walked to from the doorway, the room is laid out
   * once more within what was, and is a restroom if all of that is walked to. Without it a room
   * with a wall drawn across it had its basins put beyond the wall, where the most of them fitted,
   * and was then no restroom at all.
   */
  const settle = (draft: Draft | null): RestroomPlan | null => {
    if (!draft) return null;
    const made = finish(draft);
    if (!made || 'doorway' in made) return made;
    const again = attempt(draft.along, draft.screened, made.within);
    const good = again && finish(again);
    return good && 'doorway' in good ? good : null;
  };
  const made = settle(attempt(d.length / 2, true));
  if (made) return made;
  const [lo, hi] = [RESTROOM.jamb + width / 2, d.length - RESTROOM.jamb - width / 2];
  const drafts: Draft[] = [];
  for (let off = 0; d.length / 2 - off >= lo - 1e-6 || d.length / 2 + off <= hi + 1e-6; off += 0.25) {
    for (const along of off ? [d.length / 2 - off, d.length / 2 + off] : [d.length / 2]) {
      if (along < lo - 1e-6 || along > hi + 1e-6) continue;
      const draft = (off ? attempt(along, true) : null) ?? attempt(along, false);
      if (draft) drafts.push(draft);
    }
  }
  drafts.sort((a, b) => b.score - a.score);
  for (const draft of drafts) {
    const plan = settle(draft);
    if (plan) return plan;
  }
  return null;
}
