// How a restroom is laid out in a room (src/sim/terminal/restroom-fit.ts), on rooms made up for it:
// a doorway in one wall with a screen inside it, stalls side by side along walls with clear floor
// before their doors, and in a room deep enough back to back in rows down its middle, basins along
// another wall, somewhere to wait, and every place someone stands at walked to from the doorway
// clear of the walls and of what stands there.
//
// The owner, on 9 December 2026, of a restroom as it was (one whole side open, glass round the
// rest, ten partitions against the far wall and nothing else): "This is how the restroom looks? It
// looks like shit." Small first: these rooms, before the airport's (test/restrooms.test.ts).

import { describe, expect, it } from 'vitest';
import { insideRoom, planRestroom, RESTROOM, thresholdClear, type Placed, type RestroomPlan, type RoomChecks, type RoomOutline } from '../src/sim/terminal/restroom-fit.ts';

const SIZES = { stall: [1.0, 1.6], basin: [1.0, 0.5], bin: [0.59, 0.58] } as const;
const ANYWHERE: RoomChecks = { fits: () => true, stands: () => true };
const turned = (ring: readonly number[], by: number): number[] => ring.map((v, i) => (i % 2 ? ring[i - 1] * Math.sin(by) + v * Math.cos(by) : v * Math.cos(by) - ring[i + 1] * Math.sin(by)));
const ROOMS: [string, RoomOutline][] = [
  ['8 m by 6 m', { outer: [0, 0, 8, 0, 8, 6, 0, 6] }],
  ['12 m by 9 m', { outer: [0, 0, 12, 0, 12, 9, 0, 9] }],
  ['15 m by 12 m', { outer: [0, 0, 15, 0, 15, 12, 0, 12] }],
  ['an L', { outer: [0, 0, 10, 0, 10, 5, 5, 5, 5, 9, 0, 9] }],
  ['9 m by 7 m aslant', { outer: turned([0, 0, 9, 0, 9, 7, 0, 7], 0.5) }],
  ['8 m by 6 m drawn clockwise, the doorway in its short wall', { outer: [0, 0, 0, 6, 8, 6, 8, 0] }],
  ['5 m by 4 m', { outer: [0, 0, 5, 0, 5, 4, 0, 4] }],
  ['an L 18 m by 14 m', { outer: [0, 0, 18, 0, 18, 14, 8, 14, 8, 9, 0, 9] }],
  ['16 m by 13 m aslant', { outer: turned([0, 0, 16, 0, 16, 13, 0, 13], 0.4) }],
  ['a pentagon', { outer: [0, 0, 14, 0, 16, 7, 8, 14, 0, 12] }],
  ['a trapezoid 10 m to 16 m by 12 m', { outer: [3, 0, 13, 0, 16, 12, 0, 12] }],
  ['26 m by 12 m', { outer: [0, 0, 26, 0, 26, 12, 0, 12] }],
];
const wallsOf = (room: RoomOutline): boolean[] => Array.from({ length: room.outer.length / 2 }, () => true);
const plan = (room: RoomOutline, door = 0, checks = ANYWHERE, walls = wallsOf(room)): RestroomPlan | null => planRestroom(room, door, walls, SIZES, checks);

/** Whether a rectangle (its middle, the way its length runs, half its length and half its width) meets the stretch from a to b. */
function meets(x: number, y: number, heading: number, halfL: number, halfW: number, ax: number, ay: number, bx: number, by: number): boolean {
  const [c, s] = [Math.cos(heading), Math.sin(heading)];
  const [px, py] = [(ax - x) * c + (ay - y) * s, -(ax - x) * s + (ay - y) * c];
  const [dx, dy] = [(bx - ax) * c + (by - ay) * s, -(bx - ax) * s + (by - ay) * c];
  let [t0, t1] = [0, 1];
  for (const [d, room] of [[-dx, px + halfL], [dx, halfL - px], [-dy, py + halfW], [dy, halfW - py]]) {
    if (d === 0) {
      if (room < 0) return false;
      continue;
    }
    if (d < 0) t0 = Math.max(t0, room / d);
    else t1 = Math.min(t1, room / d);
  }
  return t0 <= t1;
}

/** What may stand where with walls the map draws about: nothing across one of them (x0, y0, x1, y1 each), on any floor. */
const withWalls = (...walls: number[][]): RoomChecks => ({ fits: (x, y, heading, halfL, halfW) => !walls.some((w) => meets(x, y, heading, halfL, halfW, w[0], w[1], w[2], w[3])), stands: () => true });

/** A rectangle standing: its corners, from its middle, the way its front faces, its length along the wall and its depth out from it. */
function corners(at: Placed, length: number, depth: number, grow = 0): [number, number][] {
  const [nx, ny] = [Math.cos(at.facing), Math.sin(at.facing)];
  const [ax, ay] = [-ny, nx];
  const [hl, hd] = [length / 2 + grow, depth / 2 + grow];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => [at.x + ax * p * hl + nx * q * hd, at.y + ay * p * hl + ny * q * hd]);
}

/** Whether a point is in a rectangle standing, grown by `grow` to every side. */
function inside(at: Placed, length: number, depth: number, x: number, y: number, grow = 0): boolean {
  const [nx, ny] = [Math.cos(at.facing), Math.sin(at.facing)];
  const [dx, dy] = [x - at.x, y - at.y];
  return Math.abs(-dx * ny + dy * nx) <= length / 2 + grow && Math.abs(dx * nx + dy * ny) <= depth / 2 + grow;
}

/** Everything a plan stands on the floor: its name, where, and its footprint. */
function standing(p: RestroomPlan): { name: string; at: Placed; length: number; depth: number }[] {
  return [
    ...(p.screen ? [{ name: 'the screen', at: p.screen, length: p.screen.length, depth: RESTROOM.screen.thick }] : []),
    ...p.partitions.map((at, k) => ({ name: `the wall down row ${k}`, at, length: at.length, depth: RESTROOM.screen.thick })),
    ...p.stalls.map((at, k) => ({ name: `stall ${k}`, at, length: SIZES.stall[0], depth: SIZES.stall[1] })),
    ...p.basins.map((at, k) => ({ name: `basin ${k}`, at, length: SIZES.basin[0], depth: SIZES.basin[1] })),
    ...(p.bin ? [{ name: 'the bin', at: p.bin, length: SIZES.bin[0], depth: SIZES.bin[1] }] : []),
  ];
}

/** The walls of a room as they stand with a plan's doorway in them: x0, y0, x1, y1 each. */
function wallsWith(room: RoomOutline, p: RestroomPlan): number[] {
  const ring = room.outer;
  const n = ring.length / 2;
  const walls: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const [ax, ay, bx, by] = [ring[i * 2], ring[i * 2 + 1], ring[((i + 1) % n) * 2], ring[((i + 1) % n) * 2 + 1]];
    const length = Math.hypot(bx - ax, by - ay);
    const at = (s: number): [number, number] => [ax + ((bx - ax) * s) / length, ay + ((by - ay) * s) / length];
    if (i !== p.doorway.edge) walls.push(ax, ay, bx, by);
    else walls.push(ax, ay, ...at(p.doorway.from), ...at(p.doorway.to), bx, by);
  }
  return walls;
}

function toSegment(x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const s = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x0 + dx * s - x, y0 + dy * s - y);
}

/**
 * How far a body walks from a plan's way in to a place, metres, over points a tenth of a metre
 * apart, along and across: in the room, a quarter of a metre from every wall as it stands, the
 * walls the map draws through the room with them, and from everything standing. Infinity where it
 * cannot be walked to. Looked for here apart from the layout's own search, and finer.
 */
function walkFrom(room: RoomOutline, p: RestroomPlan, mapped: readonly number[][] = []): (x: number, y: number) => number {
  const walls = [...wallsWith(room, p), ...mapped.flat()];
  const things = standing(p);
  const clear = (x: number, y: number): boolean => {
    if (!insideRoom(room, x, y)) return false;
    for (let k = 0; k < walls.length; k += 4) if (toSegment(x, y, walls[k], walls[k + 1], walls[k + 2], walls[k + 3]) < RESTROOM.body - 0.02) return false;
    return !things.some((t) => inside(t.at, t.length, t.depth, x, y, RESTROOM.body - 0.02));
  };
  const cell = 0.1;
  const key = (c: number, r: number): number => (r + 5000) * 10_000 + (c + 5000);
  /** How many points from the way in each point come to is. */
  const seen = new Map<number, number>();
  const first: [number, number] = [Math.round(p.entry.x / cell), Math.round(p.entry.y / cell)];
  const queue = [first];
  seen.set(key(...first), 0);
  for (let head = 0; head < queue.length; head += 1) {
    const [c, r] = queue[head];
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const [nc, nr] = [c + dc, r + dr];
      if (seen.has(key(nc, nr)) || !clear(nc * cell, nr * cell)) continue;
      seen.set(key(nc, nr), seen.get(key(c, r))! + 1);
      queue.push([nc, nr]);
    }
  }
  return (x, y) => {
    const [c, r] = [Math.round(x / cell), Math.round(y / cell)];
    let least = Infinity;
    for (let dr = -1; dr <= 1; dr += 1) for (let dc = -1; dc <= 1; dc += 1) least = Math.min(least, seen.get(key(c + dc, r + dr)) ?? Infinity);
    return least * cell;
  };
}

/** The places a body can be walked to from a plan's way in. */
function walkedTo(room: RoomOutline, p: RestroomPlan, mapped: readonly number[][] = []): (x: number, y: number) => boolean {
  const walk = walkFrom(room, p, mapped);
  return (x, y) => walk(x, y) < Infinity;
}

describe('a restroom laid out in a room', () => {
  it('has a doorway in its door’s wall with wall to either side, a screen inside it, stalls, basins, somewhere to wait, dryers and a bin', () => {
    const room = ROOMS[2][1];
    const p = plan(room)!;
    expect(p).not.toBeNull();
    // The doorway: in the wall asked for, in its middle, as wide as a doorway is.
    expect(p.doorway.edge).toBe(0);
    expect(p.doorway.to - p.doorway.from).toBeCloseTo(RESTROOM.doorway, 6);
    expect((p.doorway.from + p.doorway.to) / 2).toBeCloseTo(7.5, 6);
    expect([p.door.x, p.door.y, p.door.ux, p.door.uy].map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([7.5, 0, 0, 1]);
    // The screen: straight in from the doorway, across it and past it to either side, facing it.
    expect(p.screen).not.toBeNull();
    expect([p.screen!.x, p.screen!.y]).toEqual([7.5, RESTROOM.screen.in]);
    expect(p.screen!.length).toBeCloseTo(RESTROOM.doorway + 2 * RESTROOM.screen.over, 6);
    expect(Math.cos(p.screen!.facing - -Math.PI / 2)).toBeCloseTo(1, 6);
    expect(p.stalls.length).toBeGreaterThanOrEqual(8);
    expect(p.basins.length).toBeGreaterThanOrEqual(4);
    expect(p.waits.length).toBeGreaterThanOrEqual(2);
    expect(p.dryers.length).toBe(2);
    expect(p.bin).not.toBeNull();
    // Just outside the doorway and just inside it, facing in.
    expect([p.outside.x, p.outside.y, p.entry.x, p.entry.y]).toEqual([7.5, -RESTROOM.outside, 7.5, RESTROOM.entry]);
    // Those waiting stand behind the screen, hidden by it from the doorway.
    for (const w of p.waits) {
      expect(w.y).toBeGreaterThan(RESTROOM.screen.in + RESTROOM.screen.thick / 2 + RESTROOM.body);
      expect(Math.abs(w.x - 7.5)).toBeLessThan(p.screen!.length / 2);
    }
  });

  it('stands everything inside the room, each thing on floor of its own, with clear floor before every stall’s door and every basin', () => {
    const problems: string[] = [];
    for (const [name, room] of ROOMS) {
      const p = plan(room);
      if (!p) {
        problems.push(`${name}: no restroom`);
        continue;
      }
      const things = standing(p);
      for (const t of things) {
        for (const [x, y] of corners(t.at, t.length, t.depth, -0.01)) if (!insideRoom(room, x, y)) problems.push(`${name}: ${t.name} reaches out of the room`);
      }
      for (const d of p.dryers) if (!insideRoom(room, d.x, d.y)) problems.push(`${name}: a dryer is out of the room`);
      // No two on the same floor: no point of the one, a twentieth of a metre apart over it, in the other.
      for (let a = 0; a < things.length; a += 1) {
        for (let b = 0; b < things.length; b += 1) {
          if (a === b || Math.hypot(things[a].at.x - things[b].at.x, things[a].at.y - things[b].at.y) > 4) continue;
          const [nx, ny] = [Math.cos(things[a].at.facing), Math.sin(things[a].at.facing)];
          let shared = false;
          for (let s = -things[a].length / 2 + 0.02; s <= things[a].length / 2 - 0.02 && !shared; s += 0.05) {
            for (let d = -things[a].depth / 2 + 0.02; d <= things[a].depth / 2 - 0.02 && !shared; d += 0.05) {
              shared = inside(things[b].at, things[b].length, things[b].depth, things[a].at.x - ny * s + nx * d, things[a].at.y + nx * s + ny * d, -0.02);
            }
          }
          if (shared) problems.push(`${name}: ${things[a].name} stands in ${things[b].name}`);
        }
      }
      // Before each stall's door and each basin, floor nothing stands on: as wide as it is, less a hand, and as deep as is kept clear.
      const fronts = [...p.stalls.map((at, k) => ({ name: `stall ${k}`, at, depth: SIZES.stall[1], clear: RESTROOM.stallFront })), ...p.basins.map((at, k) => ({ name: `basin ${k}`, at, depth: SIZES.basin[1], clear: RESTROOM.basinFront }))];
      for (const f of fronts) {
        const [nx, ny] = [Math.cos(f.at.facing), Math.sin(f.at.facing)];
        for (let s = -0.4; s <= 0.4; s += 0.1) {
          for (let d = f.depth / 2 + 0.05; d <= f.depth / 2 + f.clear - 0.05; d += 0.1) {
            const [x, y] = [f.at.x - ny * s + nx * d, f.at.y + nx * s + ny * d];
            if (!insideRoom(room, x, y)) problems.push(`${name}: the floor before ${f.name} is out of the room`);
            const on = things.find((t) => inside(t.at, t.length, t.depth, x, y, -0.02));
            if (on) problems.push(`${name}: ${on.name} stands before ${f.name}`);
          }
        }
      }
    }
    expect([...new Set(problems)].slice(0, 6)).toEqual([]);
  });

  it('stands whoever uses it clear of its walls and of what stands in it, at places walked to from the doorway', () => {
    const problems: string[] = [];
    for (const [name, room] of ROOMS) {
      const p = plan(room);
      if (!p) continue;
      const walls = wallsWith(room, p);
      const things = standing(p);
      const reached = walkedTo(room, p);
      const places = [
        ...p.doors.map((at, k) => ({ name: `before stall ${k}`, at })),
        ...p.washing.map((at, k) => ({ name: `at basin ${k}`, at })),
        ...p.waits.map((at, k) => ({ name: `waiting place ${k}`, at })),
        { name: 'just inside the doorway', at: p.entry },
      ];
      expect(p.doors.length).toBe(p.stalls.length);
      expect(p.washing.length).toBe(p.basins.length);
      for (const place of places) {
        if (!insideRoom(room, place.at.x, place.at.y)) problems.push(`${name}: ${place.name} is out of the room`);
        for (let k = 0; k < walls.length; k += 4) if (toSegment(place.at.x, place.at.y, walls[k], walls[k + 1], walls[k + 2], walls[k + 3]) < RESTROOM.body - 0.001) problems.push(`${name}: ${place.name} is against a wall`);
        const on = things.find((t) => inside(t.at, t.length, t.depth, place.at.x, place.at.y, RESTROOM.body - 0.001));
        if (on) problems.push(`${name}: ${place.name} is against ${on.name}`);
        if (!reached(place.at.x, place.at.y)) problems.push(`${name}: ${place.name} cannot be walked to from the doorway`);
      }
      // Before its own stall's door, facing it; at its own basin, facing it.
      p.doors.forEach((at, k) => {
        const s = p.stalls[k];
        const before = (at.x - s.x) * Math.cos(s.facing) + (at.y - s.y) * Math.sin(s.facing);
        if (Math.abs(before - (SIZES.stall[1] / 2 + RESTROOM.atDoor)) > 0.001 || Math.cos(at.facing - s.facing) > -0.999) problems.push(`${name}: the place before stall ${k} is not before its door, facing it`);
      });
      p.washing.forEach((at, k) => {
        const b = p.basins[k];
        const before = (at.x - b.x) * Math.cos(b.facing) + (at.y - b.y) * Math.sin(b.facing);
        if (Math.abs(before - (SIZES.basin[1] / 2 + RESTROOM.atBasin)) > 0.001 || Math.cos(at.facing - b.facing) > -0.999) problems.push(`${name}: the place at basin ${k} is not at it, facing it`);
      });
      // Outside is outside, straight out from the doorway's middle.
      if (insideRoom(room, p.outside.x, p.outside.y)) problems.push(`${name}: the place outside the doorway is in the room`);
    }
    expect([...new Set(problems)].slice(0, 6)).toEqual([]);
  });

  it('keeps its stalls in runs side by side, no more basins than its stalls want, and neither more than a restroom has', () => {
    for (const [name, room] of ROOMS) {
      const p = plan(room)!;
      expect(p.stalls.length, name).toBeGreaterThanOrEqual(2);
      expect(p.stalls.length, name).toBeLessThanOrEqual(RESTROOM.stallsMost);
      expect(p.basins.length, name).toBeGreaterThanOrEqual(1);
      expect(p.basins.length, name).toBeLessThanOrEqual(Math.min(RESTROOM.basinsMost, Math.max(RESTROOM.basinsLeast, Math.ceil(p.stalls.length * RESTROOM.basinsAStall))));
      expect(p.waits.length, name).toBeLessThanOrEqual(RESTROOM.waitsMost);
      // Every stall has another beside it on its wall: a stall's width along from it, facing the same way.
      const alone = p.stalls.filter((s) => !p.stalls.some((o) => o !== s && Math.abs(Math.hypot(o.x - s.x, o.y - s.y) - SIZES.stall[0]) < 0.001 && Math.cos(o.facing - s.facing) > 0.999));
      expect(alone.length, name).toBe(0);
      // The basins side by side along one wall.
      const [b0] = p.basins;
      for (const b of p.basins) expect(Math.cos(b.facing - b0.facing), name).toBeGreaterThan(0.999);
      const along = p.basins.map((b) => -(b.x - b0.x) * Math.sin(b0.facing) + (b.y - b0.y) * Math.cos(b0.facing)).sort((a, b) => a - b);
      for (let k = 1; k < along.length; k += 1) expect(along[k] - along[k - 1], name).toBeCloseTo(SIZES.basin[0], 6);
    }
  });

  it('stands rows of stalls back to back down the middle of a room deep enough for them, with a way round each end, and none in a room too shallow', () => {
    // A restroom 15 m by 12 m had sixteen stalls along one wall, eight basins along another and
    // most of its floor bare: so had the airport's eighteen of over a hundred square metres.
    const big = plan(ROOMS[2][1])!;
    expect(big.partitions.length).toBe(1);
    // More stalls than its walls alone take, and a stall to no more than seven square metres of floor.
    expect(big.stalls.length).toBeGreaterThan(24);
    expect((15 * 12) / big.stalls.length).toBeLessThan(7);
    const problems: string[] = [];
    let rows = 0;
    // And an L whose doorway is in its inner wall, where no screen fits and those waiting stand along the door's wall, some of them where a row's end is.
    const inner: [string, RoomOutline, number] = ['an L 12 m by 10 m, its doorway in its inner wall', { outer: [0, 0, 12, 0, 12, 10, 4, 10, 4, 5, 0, 5] }, 4];
    const within = plan(inner[1], inner[2])!;
    expect(within.screen).toBeNull();
    expect(within.partitions.length).toBe(1);
    expect(within.waits.length).toBeGreaterThanOrEqual(2);
    for (const [name, room, door] of [...ROOMS.map(([name, room]): [string, RoomOutline, number] => [name, room, 0]), inner]) {
      const p = plan(room, door)!;
      const things = standing(p);
      for (const wall of p.partitions) {
        rows += 1;
        const [nx, ny] = [Math.cos(wall.facing), Math.sin(wall.facing)];
        // The stalls against each face of it: their backs a hair off it, facing away from it, within its length.
        const against = (side: number): Placed[] => p.stalls.filter((s) => {
          const out = (s.x - wall.x) * nx + (s.y - wall.y) * ny;
          const along = -(s.x - wall.x) * ny + (s.y - wall.y) * nx;
          return Math.abs(out - side * (RESTROOM.screen.thick / 2 + RESTROOM.gap + SIZES.stall[1] / 2)) < 1e-6 && Math.abs(along) < wall.length / 2 - SIZES.stall[0] / 2 + 1e-6 && Math.cos(s.facing - Math.atan2(side * ny, side * nx)) > 1 - 1e-9;
        });
        const [one, other] = [against(1), against(-1)];
        expect(one.length, name).toBeGreaterThanOrEqual(RESTROOM.rowLeast);
        expect(one.length, name).toBeLessThanOrEqual(RESTROOM.rowMost);
        expect(other.length, name).toBe(one.length);
        // The wall is as long as its stalls and a hand over, and no longer.
        expect(wall.length, name).toBeCloseTo(one.length * SIZES.stall[0] + 0.12, 6);
        // Round each end of the row, an aisle of floor as wide as the row and a body's clearance
        // over: in the room, with nothing standing on it and nobody waiting on it.
        const half = RESTROOM.screen.thick / 2 + RESTROOM.gap + SIZES.stall[1] + RESTROOM.body;
        for (const end of [-1, 1]) {
          for (let s = 0.05; s <= RESTROOM.aisle - 0.05 + 1e-9; s += 0.1) {
            for (let d = -half + 0.05; d <= half - 0.05 + 1e-9; d += 0.1) {
              const a = end * ((one.length * SIZES.stall[0]) / 2 + s);
              const [x, y] = [wall.x - ny * a + nx * d, wall.y + nx * a + ny * d];
              if (!insideRoom(room, x, y)) problems.push(`${name}: the way round the end of a row is out of the room`);
              const on = things.find((t) => t.at !== wall && inside(t.at, t.length, t.depth, x, y, -0.02));
              if (on) problems.push(`${name}: ${on.name} stands in the way round the end of a row`);
              if (p.waits.some((w) => Math.hypot(w.x - x, w.y - y) < 0.05)) problems.push(`${name}: someone waits in the way round the end of a row`);
            }
          }
        }
      }
    }
    expect([...new Set(problems)].slice(0, 6)).toEqual([]);
    // The room 15 m by 12 m, the L, the one aslant, the pentagon's two, the trapezoid, the long room and the L with its doorway in its inner wall.
    expect(rows).toBeGreaterThanOrEqual(8);
    // Too shallow for a row with an aisle either side of it between the stalls along the walls: none.
    expect(plan({ outer: [0, 0, 15, 0, 15, 9, 0, 9] })!.partitions).toEqual([]);
    for (const k of [0, 1, 3, 4, 5, 6]) expect(plan(ROOMS[k][1])!.partitions, ROOMS[k][0]).toEqual([]);
    // Nor a row of one stall or two a side, which is all this L has floor for.
    expect(plan({ outer: [0, 0, 12, 0, 12, 12, 4, 12, 4, 7, 0, 7] })!.partitions).toEqual([]);
    // And no way round a row takes the floor behind the screen, where those waiting stand: in a
    // room 10 m by 12 m the row ends a step short of it, and four wait there as in any other.
    const narrow = plan({ outer: [0, 0, 10, 0, 10, 12, 0, 12] })!;
    expect(narrow.screen).not.toBeNull();
    expect(narrow.partitions.length).toBe(1);
    expect(narrow.waits.length).toBeGreaterThanOrEqual(4);
    // A row is no longer than a walker finds the way round: in a room 26 m long, ten stalls a side.
    const long = plan(ROOMS[11][1])!;
    expect(long.partitions.length).toBe(1);
    expect(long.partitions[0].length).toBeCloseTo(RESTROOM.rowMost * SIZES.stall[0] + 0.12, 6);
  });

  it('lays a room out the way that gives the more stalls: along its walls first and rows where they leave floor, or rows first and the walls round them', () => {
    // The pentagon: rows first, two of them, and 31 stalls; along its walls first, one row and 28.
    const pentagon = plan(ROOMS[9][1])!;
    expect(pentagon.partitions.length).toBe(2);
    expect(pentagon.stalls.length).toBeGreaterThanOrEqual(31);
    // The trapezoid: along its walls first, 33 stalls; rows first, 30.
    const trapezoid = plan(ROOMS[10][1])!;
    expect(trapezoid.partitions.length).toBe(1);
    expect(trapezoid.stalls.length).toBeGreaterThanOrEqual(33);
  });

  it('numbers its stalls in the order they are come to from the doorway', () => {
    // Whoever comes in is given the first free stall: the nearest, as people take, so that the far
    // end of a big room is used only when the near end is full, and only what was used is cleaned.
    for (const [name, room] of ROOMS) {
      const p = plan(room)!;
      const walk = walkFrom(room, p);
      const far = p.doors.map((at) => walk(at.x, at.y));
      for (const d of far) expect(d, name).toBeLessThan(Infinity);
      // No stall nearer than one before it, by more than the two searches differ by: a step of the layout's, 0.25 m, at each end and a turn.
      let most = 0;
      for (let k = 1; k < far.length; k += 1) most = Math.max(most, Math.max(...far.slice(0, k)) - far[k]);
      expect(most, name).toBeLessThan(1);
    }
    // In the big room the last is a long way further than the first.
    const big = plan(ROOMS[2][1])!;
    const walk = walkFrom(ROOMS[2][1], big);
    expect(walk(big.doors[big.doors.length - 1].x, big.doors[big.doors.length - 1].y) - walk(big.doors[0].x, big.doors[0].y)).toBeGreaterThan(8);
  });

  it('stands no stall or basin with a wall the map draws across the floor before it', () => {
    // A wall drawn through a room a step in front of a stall stood between the stall and the place
    // before its door, which was walked to from the other side of it: two stalls in the airport.
    const room = ROOMS[1][1];
    const whole = plan(room)!;
    // Along the far wall, 0.4 m before where its stalls' doors are, from 4 m to 7 m along.
    const wall = [4, 9 - RESTROOM.gap - SIZES.stall[1] - 0.4, 7, 9 - RESTROOM.gap - SIZES.stall[1] - 0.4];
    const farWall = (q: RestroomPlan): Placed[] => q.stalls.filter((s) => Math.sin(s.facing) < -0.999);
    expect(farWall(whole).filter((s) => s.x > 4 && s.x < 7).length).toBeGreaterThanOrEqual(2);
    const p = plan(room, 0, withWalls(wall))!;
    expect(p).not.toBeNull();
    const before = (at: Placed, depth: number, clear: number): boolean => meets(at.x + Math.cos(at.facing) * (depth / 2 + clear / 2), at.y + Math.sin(at.facing) * (depth / 2 + clear / 2), at.facing + Math.PI / 2, SIZES.stall[0] / 2 - 0.02, clear / 2, wall[0], wall[1], wall[2], wall[3]);
    expect(p.stalls.filter((s) => before(s, SIZES.stall[1], RESTROOM.stallFront))).toEqual([]);
    expect(p.basins.filter((b) => before(b, SIZES.basin[1], RESTROOM.basinFront))).toEqual([]);
    // Still a restroom, its stalls where there is floor before them.
    expect(p.stalls.length).toBeGreaterThanOrEqual(4);
    expect(p.basins.length).toBeGreaterThanOrEqual(2);
    expect(farWall(p).filter((s) => s.x > 4 - 0.5 && s.x < 7 + 0.5)).toEqual([]);
    // And of a row down the middle: in the room 15 m by 12 m, a wall drawn before the doors of the near side of the row.
    const big = ROOMS[2][1];
    const row = plan(big)!.partitions[0];
    const across = [6, row.y - RESTROOM.screen.thick / 2 - RESTROOM.gap - SIZES.stall[1] - 0.4, 9, row.y - RESTROOM.screen.thick / 2 - RESTROOM.gap - SIZES.stall[1] - 0.4];
    const q = plan(big, 0, withWalls(across))!;
    expect(q).not.toBeNull();
    const behind = (at: Placed): boolean => meets(at.x + Math.cos(at.facing) * (SIZES.stall[1] / 2 + RESTROOM.stallFront / 2), at.y + Math.sin(at.facing) * (SIZES.stall[1] / 2 + RESTROOM.stallFront / 2), at.facing + Math.PI / 2, SIZES.stall[0] / 2 - 0.02, RESTROOM.stallFront / 2, across[0], across[1], across[2], across[3]);
    expect(q.stalls.filter(behind)).toEqual([]);
    expect(q.stalls.length).toBeGreaterThanOrEqual(20);
  });

  it('gives the same restroom for the same room, and none for a room with no room for one', () => {
    for (const [, room] of ROOMS) expect(plan(room)).toEqual(plan(room));
    // Too small for a stall, a basin and somewhere to wait clear of both.
    expect(plan({ outer: [0, 0, 4, 0, 4, 3, 0, 3] })).toBeNull();
    // A wall too short to take a doorway.
    expect(plan({ outer: [0, 0, 1.4, 0, 1.4, 8, 0, 8] })).toBeNull();
  });

  it('stands nothing where the floor is taken or is not there, nothing against a wall that does not stand, and its doorway where there is floor outside', () => {
    const room = ROOMS[1][1];
    // The east third of the room is taken: nothing stands there.
    const taken: RoomChecks = { fits: (x, _y, _heading, halfL) => x + halfL < 8, stands: () => true };
    const kept = plan(room, 0, taken)!;
    expect(kept).not.toBeNull();
    for (const t of standing(kept)) for (const [x] of corners(t.at, t.length, t.depth)) expect(x, t.name).toBeLessThanOrEqual(8 + 1e-6);
    // The north wall does not stand: nothing is put against it.
    const open = plan(room, 0, ANYWHERE, [true, true, false, true])!;
    for (const t of [...open.stalls, ...open.basins]) expect(Math.sin(t.facing)).toBeGreaterThan(-0.5);
    // No floor outside the middle of the door's wall: the doorway is where there is some.
    const aside = plan(room, 0, { fits: () => true, stands: (x, y) => y > 0 || x > 8.5 })!;
    expect(aside).not.toBeNull();
    expect((aside.doorway.from + aside.doorway.to) / 2).toBeGreaterThan(8.5);
    // All its width, to a hand: no part of a doorway opens on what is no floor to come to it by.
    expect(aside.doorway.from).toBeGreaterThanOrEqual(8.5 - 0.1 - 1e-6);
    // Nowhere outside at all: no restroom.
    expect(plan(room, 0, { fits: () => true, stands: (_x, y) => y > 0 })).toBeNull();
    // With no screen fitting, the doorway opens straight on the room, and those waiting stand aside of it.
    const small = plan(ROOMS[6][1])!;
    expect(small.screen).toBeNull();
    expect(small.stalls.length).toBeGreaterThanOrEqual(2);
    expect(small.waits.length).toBeGreaterThanOrEqual(1);
  });

  it('makes its doorway as narrow as the gap a wall the map draws along its front leaves, in the gap, and none where the gap is too narrow to walk through', () => {
    // The map draws a wall of its own a hand in front of four restrooms' fronts, with a gap of
    // 1.3 m for the door: a doorway 2.2 m wide in the room's wall behind it opened on that wall.
    const room = ROOMS[1][1];
    const p = plan(room, 0, withWalls([-1, -0.3, 5.13, -0.3], [6.57, -0.3, 13, -0.3]))!;
    expect(p).not.toBeNull();
    expect(p.doorway.from).toBeGreaterThan(5.13);
    expect(p.doorway.to).toBeLessThan(6.57);
    expect(p.doorway.to - p.doorway.from).toBeGreaterThanOrEqual(RESTROOM.narrowest - 1e-6);
    expect(p.stalls.length).toBeGreaterThanOrEqual(2);
    // The way through it is straight out from its middle, in the gap.
    expect(p.outside.x).toBeGreaterThan(5.13 + RESTROOM.body);
    expect(p.outside.x).toBeLessThan(6.57 - RESTROOM.body);
    expect([p.outside.y, p.entry.y].map((v) => Math.round(v * 1000) / 1000)).toEqual([-RESTROOM.outside, RESTROOM.entry]);
    const reached = walkedTo(room, p);
    for (const at of [...p.doors, ...p.washing, ...p.waits]) expect(reached(at.x, at.y)).toBe(true);
    // A gap of 0.7 m is no doorway, and there is no other.
    expect(RESTROOM.narrowest).toBeGreaterThan(0.7);
    expect(plan(room, 0, withWalls([-1, -0.3, 5.5, -0.3], [6.2, -0.3, 13, -0.3]))).toBeNull();
    // A wall further out than the floor kept clear before a doorway is in nobody's way.
    const far = plan(room, 0, withWalls([-1, -(RESTROOM.outside + RESTROOM.before + 0.2), 13, -(RESTROOM.outside + RESTROOM.before + 0.2)]))!;
    expect(far.doorway.to - far.doorway.from).toBeCloseTo(RESTROOM.doorway, 6);
  });

  it('is all of it walked to from its doorway: laid out on the doorway’s side of a wall the map draws through the room, and of a gap in one that what stands has shut', () => {
    // Two restrooms have such a wall: stalls stood beyond it, come to by nobody.
    const room = ROOMS[1][1];
    const whole = plan(room)!;
    const p = plan(room, 0, withWalls([7.5, -2, 7.5, 9]))!;
    expect(p).not.toBeNull();
    // The doorway is on one side of the wall, and everything else with it.
    const west = p.entry.x < 7.5;
    const side = (x: number): boolean => (west ? x < 7.5 : x > 7.5);
    expect(p.doorway.to <= 7.5 || p.doorway.from >= 7.5).toBe(true);
    for (const t of standing(p)) for (const [x] of corners(t.at, t.length, t.depth, -0.01)) expect(side(x), t.name).toBe(true);
    for (const at of [...p.doors, ...p.washing, ...p.waits, p.entry, p.outside]) expect(side(at.x)).toBe(true);
    expect(p.stalls.length).toBeGreaterThanOrEqual(2);
    expect(p.stalls.length).toBeLessThan(whole.stalls.length);
    expect(p.basins.length).toBeGreaterThanOrEqual(1);
    expect(p.basins.length).toBeLessThanOrEqual(Math.min(RESTROOM.basinsMost, Math.max(RESTROOM.basinsLeast, Math.ceil(p.stalls.length * RESTROOM.basinsAStall))));
    // Across the room 15 m by 12 m, a wall from side to side between the doorway and where the row
    // down the middle would stand. The basins fit best beyond it, and the room laid out that way is
    // no restroom at all: it is laid out again on the doorway's side, with no row, no wall of one,
    // and the two basins a restroom has at the least, on floor the first lay-out stood stalls on.
    const big = ROOMS[2][1];
    expect(plan(big)!.partitions.length).toBe(1);
    const below = (q: RestroomPlan, wall: number): void => {
      for (const t of standing(q)) for (const [, y] of corners(t.at, t.length, t.depth, -0.01)) expect(y, t.name).toBeLessThan(wall);
      for (const at of [...q.doors, ...q.washing, ...q.waits]) expect(at.y).toBeLessThan(wall);
    };
    for (const wall of [3.5, 3.9, 4.5]) {
      const cut = plan(big, 0, withWalls([-1, wall, 16, wall]))!;
      expect(cut, `a wall at ${wall}`).not.toBeNull();
      expect(cut.partitions).toEqual([]);
      expect(cut.stalls.length).toBeGreaterThanOrEqual(2);
      expect(cut.basins.length).toBeGreaterThanOrEqual(RESTROOM.basinsLeast);
      below(cut, wall);
    }
    // The same wall a step short of the room's side: a stall either side of it against that side
    // shuts the gap, and nothing is kept beyond it.
    const shut = plan(big, 0, withWalls([1, 3.5, 16, 3.5]))!;
    expect(shut).not.toBeNull();
    expect(shut.stalls.length).toBeGreaterThanOrEqual(2);
    below(shut, 3.5);
    // And short of it by more than a stall is deep: the gap is walked through, and the room beyond
    // it is the restroom's too, every place in it walked to round the wall's end.
    const through = [2.6, 3.5, 16, 3.5];
    const open = plan(big, 0, withWalls(through))!;
    expect(open.stalls.filter((at) => at.y > 3.5).length).toBeGreaterThanOrEqual(10);
    const reached = walkedTo(big, open, [through]);
    for (const at of [...open.doors, ...open.washing, ...open.waits]) expect(reached(at.x, at.y), `${at.x.toFixed(2)}, ${at.y.toFixed(2)}`).toBe(true);
  });

  it('opens no doorway onto its own wall, where the room turns back on itself a step in front of it', () => {
    // A room round three sides of a slot a metre wide: the slot's sides are walls of the room with
    // floor outside them, and the room's other arm a step across it.
    const room: RoomOutline = { outer: [0, 0, 12, 0, 12, 9, 0, 9, 0, 5, 8, 5, 8, 4, 0, 4] };
    expect(plan(room, 0)).not.toBeNull();
    expect(plan(room, 4)).toBeNull();
    expect(plan(room, 6)).toBeNull();
    // Asked of the threshold itself: clear on the south wall, not on the slot's.
    expect(thresholdClear(room, 6, 0, 0, 1, RESTROOM.doorway, ANYWHERE)).toBe(true);
    expect(thresholdClear(room, 4, 5, 0, 1, RESTROOM.doorway, ANYWHERE)).toBe(false);
    expect(thresholdClear(room, 4, 5, 0, 1, RESTROOM.narrowest, ANYWHERE)).toBe(false);
    // And not clear where any of its width is no floor to stand on outside, or something stands in it.
    expect(thresholdClear(room, 6, 0, 0, 1, RESTROOM.doorway, { fits: () => true, stands: (x, y) => y > 0 || x < 6.5 })).toBe(false);
    expect(thresholdClear(room, 6, 0, 0, 1, RESTROOM.doorway, { fits: () => true, stands: (x, y) => y > 0 || x < 7.2 })).toBe(true);
    expect(thresholdClear(room, 6, 0, 0, 1, RESTROOM.doorway, withWalls([6.8, -1, 6.8, -0.5]))).toBe(false);
    expect(thresholdClear(room, 6, 0, 0, 1, RESTROOM.narrowest, withWalls([6.8, -1, 6.8, -0.5]))).toBe(true);
  });
});
