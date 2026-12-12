// Customs at the way out for arrivals from abroad (work unit 8 M4). On made-up floors: the line for
// the desks runs back from its head a step a place, bending round what stands in its way, never back
// towards the desks and never over itself, on random floors too; it stands only inside the hall, off
// the room, the belts and those waiting at them; a room's walls leave a gap at each door and nowhere
// else; the ways about a room between its places go round floor gone, the X-ray and the benches;
// and in a made-up room, a party's bags lie on the X-ray's belt from when they are lifted on
// until they are lifted off, stopping at its end and behind each other, and on a bench, three on
// its top and the rest on the floor past its end, while they are gone through.
// At the airport: both claim halls for arrivals from abroad, A and G, have desks across their way
// out, the line for them on the hall's open floor clear of the belts and of those waiting at them,
// and a walled secondary room with its X-ray and benches inside, walked into by its doors, with a
// way from each of its places to each other on its floor and through nothing standing there. Over a
// morning of seed 7: every party off a flight from abroad at those halls passes the desks before it
// leaves; a few in a hundred are sent to secondary, about a third of them to a bench and the rest to
// the X-ray, and none leaves before its bags have been looked at, each bag lifted off the X-ray's
// belt no sooner than it came through; the line never runs past its last place; nobody is at a desk,
// bench or X-ray without its officer there; nobody not sent to a secondary room sets foot in it, and
// those sent keep to its ways.
// As the people layer draws them, near and far: a party's bags at a bench lie on its top, three
// across, the rest on the floor past its end; a bag on the X-ray's belt lies on it, along it between
// its ends; and every case of the party is drawn once, before, during and after, with no bag of
// their own put in their hands beside.
// The rules themselves (how long, how many, the lifts) are test/behaviour-baggage.test.ts's.

import type { Group, InstancedMesh } from 'three';
import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { wallsClear } from '../src/render/static/clear-walls.ts';
import { twiceArea } from '../src/shared/convex.ts';
import { CASE_SCALE } from '../src/render/dynamic/claim-case.ts';
import { setDown, XRAY_BELT } from '../src/render/dynamic/customs-case.ts';
import { PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { CHECKED_STYLES, checkedBody, ODD_MODELS } from '../src/render/models/luggage.ts';
import type { Facility } from '../src/sim/behaviour/lines/facility.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { CUSTOMS, customsExitAt, lineBack, ROOM_COLLECT, ROOM_DOOR, ROOM_LOAD, roomBench, roomPlacesOf, roomWait, wallsWithDoors, type CustomsExit } from '../src/sim/terminal/customs-exit.ts';
import { customsLineClear, insidePolygon, SIZE } from '../src/sim/terminal/fittings.ts';
import { Rng } from '../src/sim/rng.ts';
import { ACT, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR, FLOOR_HEIGHT } from '../src/sim/terminal/plan.ts';
import type { Terminals } from '../src/sim/terminal/terminals.ts';
import type { Layout } from '../src/shared/layout.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';

const models = once(() => loadModelsFromDisk([...TRAVELLERS.map(([id]) => id), ...CHECKED_STYLES, ...Object.values(ODD_MODELS), 'spinner-suitcase-1a55f1']));

/** A case as drawn: the points of its mesh, x, y and height. */
type Drawn = [number, number, number][];

/**
 * What the people layer draws of party `id`'s bags at `now`, its camera `camera` m off and on the
 * party: each case of the claims', by id, once for each time it is drawn; and how many bags of their
 * own its members are drawn with.
 */
function drawnBags(t: Terminals, id: number, now: number, camera: number): { cases: Map<number, Drawn[]>; own: number } {
  const p = t.people;
  // Room for everyone: from far off it draws the whole airport.
  let everyone = 0;
  for (let k = 0; k < p.high; k += 1) if (p.alive[k]) everyone += Math.max(1, p.size[k]);
  const layer = new PeopleLayer(everyone, models());
  layer.fittings = t.fittings;
  layer.claims = t;
  layer.update(p, 1, camera, p.x[id], p.y[id], now);
  const meshes = (name: string): InstancedMesh[] => ((layer.group.getObjectByName(`${name}-batches`) as Group | undefined)?.children ?? []) as InstancedMesh[];
  const cases = new Map<number, Drawn[]>(), at = new Matrix4(), v = new Vector3();
  for (const mesh of meshes('passenger-checked-cases')) {
    const xyz = mesh.geometry.getAttribute('position');
    (mesh.userData.caseIds as number[]).forEach((key, k) => {
      mesh.getMatrixAt(k, at);
      const points: Drawn = [];
      for (let i = 0; i < xyz.count; i += 1) {
        v.fromBufferAttribute(xyz, i).applyMatrix4(at);
        points.push([v.x, -v.z, v.y]);
      }
      cases.set(key, [...(cases.get(key) ?? []), points]);
    });
  }
  const keys = new Set(Array.from({ length: Math.max(1, p.size[id]) }, (_, m) => -(p.serial[id] * 8 + m + 1)));
  let own = 0;
  for (const name of ['luggage', 'luggage-far']) for (const mesh of meshes(name)) for (const key of mesh.userData.caseIds as number[]) if (keys.has(key)) own += 1;
  return { cases, own };
}

/** A party drawn at a moment at customs: what customs said of it, its exit, its cases in the order they went to customs, its floor's height, and what was drawn near and far. */
type Capture = { now: number; i: ReturnType<Terminals['inspectionOf']>; exit: CustomsExit; cases: number[]; floor: number; near: ReturnType<typeof drawnBags>; far: ReturnType<typeof drawnBags> };

/** How long, wide and deep case `id` is as drawn, from its own model: from its wheels to its top, side to side, and back to front. */
function measures(id: number): [number, number, number] {
  const body = checkedBody(models(), id), S = body.scale ?? CASE_SCALE;
  return [(body.top - body.bottom) * S, (body.right - body.left) * S, (body.front - body.back) * S];
}

/** A case's points in a frame at `x`, `y` turned to `heading`: along it, across it to the left, and height; and their least and most of each. */
function spanIn(points: Drawn, x: number, y: number, heading: number): { lo: number[]; hi: number[] } {
  const [c, s] = [Math.cos(heading), Math.sin(heading)], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const [px, py, h] of points) {
    const q = [(px - x) * c + (py - y) * s, -(px - x) * s + (py - y) * c, h];
    for (let k = 0; k < 3; k += 1) [lo[k], hi[k]] = [Math.min(lo[k], q[k]), Math.max(hi[k], q[k])];
  }
  return { lo, hi };
}

/** Whether segment a–b comes within `r` of segment c–d. */
function near(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number, r: number): boolean {
  const toSeg = (px: number, py: number, qx: number, qy: number, sx: number, sy: number): number => {
    const [ux, uy] = [sx - qx, sy - qy];
    const t = Math.max(0, Math.min(1, ((px - qx) * ux + (py - qy) * uy) / (ux * ux + uy * uy || 1)));
    return Math.hypot(px - qx - ux * t, py - qy - uy * t);
  };
  const cross = (px: number, py: number, qx: number, qy: number, sx: number, sy: number): number => (qx - px) * (sy - py) - (qy - py) * (sx - px);
  const crosses = Math.sign(cross(ax, ay, bx, by, cx, cy)) !== Math.sign(cross(ax, ay, bx, by, dx, dy)) && Math.sign(cross(cx, cy, dx, dy, ax, ay)) !== Math.sign(cross(cx, cy, dx, dy, bx, by));
  return crosses || Math.min(toSeg(ax, ay, cx, cy, dx, dy), toSeg(bx, by, cx, cy, dx, dy), toSeg(cx, cy, ax, ay, bx, by), toSeg(dx, dy, ax, ay, bx, by)) < r;
}

/** The places of a line, as x, y and facing. */
const placesOf = (line: readonly number[]): [number, number, number][] => Array.from({ length: line.length / 3 }, (_, k) => [line[k * 3], line[k * 3 + 1], line[k * 3 + 2]]);

/** That a line's places are a step apart one to the next, face the one ahead, are never within a step of any other, and never step back towards the head. */
function expectSingleFile(line: readonly number[], back: readonly [number, number], step: number): void {
  const places = placesOf(line);
  for (const [k, [x, y, facing]] of places.entries()) {
    if (k === 0) continue;
    const [px, py] = places[k - 1];
    expect(Math.hypot(x - px, y - py)).toBeCloseTo(step, 6);
    expect(Math.cos(facing - Math.atan2(py - y, px - x))).toBeCloseTo(1, 6);
    expect((x - px) * back[0] + (y - py) * back[1]).toBeGreaterThanOrEqual(-1e-9);
    for (let j = 0; j < k - 1; j += 1) expect(Math.hypot(x - places[j][0], y - places[j][1])).toBeGreaterThanOrEqual(step * 0.99);
  }
}

describe('the line for customs\' desks, on a made-up floor', () => {
  it('runs straight back from its head on open floor, each place a step behind the last and facing it', () => {
    const line = lineBack([0, 0], [-1, 0], () => true, 5, 0.9);
    expect(placesOf(line).map(([x, y]) => [Number(x.toFixed(6)), Number(y.toFixed(6)) + 0])).toEqual([[0, 0], [-0.9, 0], [-1.8, 0], [-2.7, 0], [-3.6, 0]]);
    expectSingleFile(line, [-1, 0], 0.9);
  });

  it('bends round a block across its way, to the side there is room, and on back', () => {
    // A corridor from y -3 to 4, a block across it from x -4 to -2 up to y 1: the only way on is above it.
    const block = [[-4, -3], [-2, -3], [-2, 1], [-4, 1]];
    const clear = (ax: number, ay: number, bx: number, by: number): boolean =>
      by > -3 && by < 4 && !block.some(([cx, cy], i) => near(ax, ay, bx, by, cx, cy, block[(i + 1) % 4][0], block[(i + 1) % 4][1], 0.4));
    const line = lineBack([0, 0], [-1, 0], clear, 24, 0.9);
    expect(line.length / 3).toBe(24);
    expectSingleFile(line, [-1, 0], 0.9);
    const places = placesOf(line);
    for (const [k, [x, y]] of places.entries()) if (k > 0) expect(clear(places[k - 1][0], places[k - 1][1], x, y)).toBe(true);
    // Past the block, having gone above it.
    expect(places.some(([x]) => x < -4.5)).toBe(true);
    expect(places.filter(([x]) => x < -2 && x > -4).every(([, y]) => y > 1)).toBe(true);
  });

  it('stops where there is no way on, with fewer places than it might have had', () => {
    const line = lineBack([0, 0], [-1, 0], (_ax, _ay, bx, by) => bx > -2 && Math.abs(by) < 1, 40, 0.9);
    expect(line.length / 3).toBeGreaterThan(1);
    expect(line.length / 3).toBeLessThan(6);
    expectSingleFile(line, [-1, 0], 0.9);
  });

  it('never comes back within a step of a place before, on random floors however blocked', () => {
    // Turning no more than a right angle a place and never towards its head, it cannot fold back on
    // itself; it once looked for that at every step too, which changed no line (3 December).
    const random = new Rng(8);
    let lines = 0, closest = Infinity;
    for (let n = 0; n < 2000; n += 1) {
      const discs = Array.from({ length: 1 + Math.floor(random.next() * 12) }, () => [random.range(-15, 15), random.range(-15, 15), random.range(0.3, 3.3)]);
      const boxes = Array.from({ length: Math.floor(random.next() * 6) }, () => {
        const [x, y] = [random.range(-15, 15), random.range(-15, 15)];
        return [x, y, x + random.range(0, 8), y + random.range(0, 8)];
      });
      const open = (x: number, y: number): boolean => Math.abs(x) < 15 && Math.abs(y) < 15
        && discs.every(([cx, cy, r]) => Math.hypot(x - cx, y - cy) > r) && boxes.every(([a, b, c, d]) => !(x > a && x < c && y > b && y < d));
      if (!open(0, 0)) continue;
      const h = random.range(0, 2 * Math.PI), back: [number, number] = [Math.cos(h), Math.sin(h)];
      const places = placesOf(lineBack([0, 0], back, (ax, ay, bx, by) => open(bx, by) && open((ax + bx) / 2, (ay + by) / 2), 60, 0.9));
      for (let i = 0; i < places.length; i += 1) {
        for (let j = i + 2; j < places.length; j += 1) closest = Math.min(closest, Math.hypot(places[i][0] - places[j][0], places[i][1] - places[j][1]));
      }
      lines += 1;
    }
    expect(lines).toBeGreaterThan(1000);
    expect(closest).toBeGreaterThanOrEqual(0.9 - 1e-9);
    // And the floors are hard enough to bring some line round a block and back past where it was.
    expect(closest).toBeLessThan(1);
  });

  it('stands only inside the hall, a metre off the room, 1.6 m off a belt at its ends as at its sides, and a metre off anyone waiting at one', () => {
    const square = (x0: number, y0: number, x1: number, y1: number): { outer: number[] } => ({ outer: [x0, y0, x1, y0, x1, y1, x0, y1] });
    // A hall 40 by 30 m, the room beyond its east wall, a belt 10 by 2 m in its middle, someone waiting at (10, 10).
    const clear = customsLineClear(square(0, 0, 40, 30), square(40, 0, 50, 10), [{ x: 20, y: 15, heading: 0, length: 10, width: 2 }], [10, 10], () => true);
    const at = (x: number, y: number): boolean => clear(x, y, x, y);
    expect(at(-1, 5)).toBe(false);
    expect([at(39.2, 5), at(38.8, 5)]).toEqual([false, true]);
    expect([at(26.4, 15), at(26.8, 15)]).toEqual([false, true]);
    expect([at(20, 17.4), at(20, 17.8)]).toEqual([false, true]);
    expect([at(10.9, 10), at(11.1, 10)]).toEqual([false, true]);
    // A step whose ends are clear but which cuts the belt's corner.
    expect([at(26.7, 17), at(26, 17.7), clear(26.7, 17, 26, 17.7)]).toEqual([true, true, false]);
    // And nowhere the floor is not free.
    expect(customsLineClear(square(0, 0, 40, 30), square(40, 0, 50, 10), [], [], () => false)(30, 25, 30, 25)).toBe(false);
  });
});

describe('the line inside a made-up secondary room', () => {
  // A room 24 by 10 m, the desks beyond its east end and north side: its door in the east wall, the
  // line along the north wall from by the door on west, the X-ray beyond it towards the middle.
  const ring = [0, 0, 24, 0, 24, 10, 0, 10];
  const frame = { x: 12, y: 5, ux: 1, uy: 0, halfL: 12, halfW: 5 };
  const room = (roomClear?: (ax: number, ay: number, bx: number, by: number) => boolean): CustomsExit =>
    customsExitAt(0, 0, FLOOR.arrivals, { x: 30, y: 12, dx: 1, dy: 0 }, frame, ring, 3, 4, () => true, roomClear);
  // How far in from the north wall the line stands; and, across the room, how near the X-ray it may come.
  const wall = 10, lane = wall - CUSTOMS.lineOff;

  it('runs straight along the wall, a step a place, where nothing is in its way', () => {
    const e = room();
    expect(e.roomWaits.length / 3).toBe(CUSTOMS.roomWaits);
    expectSingleFile(e.roomWaits, [-1, 0], CUSTOMS.step);
    for (const [x, y, facing] of placesOf(e.roomWaits)) {
      expect(y).toBeCloseTo(lane, 9);
      expect(Math.cos(facing)).toBeCloseTo(1, 9);
      expect(x).toBeLessThan(24 - CUSTOMS.lineFrom + 1e-9);
    }
  });

  it('bends off the wall round floor it cannot stand on, never nearer the wall than its head nor nearer the X-ray than a step beyond where a party stands at it', () => {
    const byXray = (e: CustomsExit): number => {
      // Across the room from the X-ray's middle towards the wall, past where a party stands at it.
      const [, y] = e.xray.at;
      return y + CUSTOMS.xrayDepth / 2 + CUSTOMS.beside + CUSTOMS.step;
    };
    // A patch of floor gone on the line's way, and the room's north-west corner gone, as a road under
    // the floor takes them (paving.ts).
    for (const gone of [(x: number, y: number) => Math.hypot(x - 17, y - lane) < 1, (x: number, y: number) => x < 14 && y > 7.5]) {
      const clear = (ax: number, ay: number, bx: number, by: number): boolean => !gone(bx, by) && !gone((ax + bx) / 2, (ay + by) / 2);
      const e = room(clear);
      expect(e.roomWaits.length / 3).toBe(CUSTOMS.roomWaits);
      expectSingleFile(e.roomWaits, [-1, 0], CUSTOMS.step);
      const places = placesOf(e.roomWaits);
      for (const [k, [x, y]] of places.entries()) {
        if (k > 0) expect(clear(places[k - 1][0], places[k - 1][1], x, y)).toBe(true);
        expect(y).toBeLessThanOrEqual(lane + 1e-9);
        expect(y).toBeGreaterThanOrEqual(byXray(e) - 1e-9);
      }
      // Off the wall, where the floor along it is gone.
      expect(places.some(([, y]) => y < lane - 0.3)).toBe(true);
    }
  });

  it('walks those in it from place to place only along ways whose floor is clear all along, round floor gone between its door and its line, and round the X-ray and the benches', () => {
    // Floor gone within 0.3 m of (22.2, 7.65), midway between the door, (22.8, 6.5), and the head of
    // its line, (21.6, 8.8), and clear of the line itself (review 0 of work unit 9, F13: until 4
    // December those sent in walked straight from the door to their place in the line, and on to the
    // X-ray or a bench, though only the line itself had been looked at).
    const [gx, gy, r] = [22.2, 7.65, 0.3];
    const off = (ax: number, ay: number, bx: number, by: number): number => {
      const [ux, uy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((gx - ax) * ux + (gy - ay) * uy) / (ux * ux + uy * uy || 1)));
      return Math.hypot(gx - ax - ux * t, gy - ay - uy * t);
    };
    const e = room((ax, ay, bx, by) => off(ax, ay, bx, by) > r);
    expect(e.roomWaits).toEqual(room().roomWaits);
    expect(off(...e.door, e.roomWaits[0], e.roomWaits[1])).toBeLessThan(r);
    // Each of the room's places, as `RoomWays` has them; and what stands on the floor: the X-ray and
    // the benches, as boxes.
    const places: [number, number][] = [e.door, [e.xray.load[0], e.xray.load[1]], [e.xray.collect[0], e.xray.collect[1]], ...e.benches.map((b): [number, number] => [b.party[0], b.party[1]]), ...placesOf(e.roomWaits).map(([x, y]): [number, number] => [x, y])];
    expect(e.ways.places).toBe(places.length);
    expect(roomWait(e, 0)).toBe(places.length - CUSTOMS.roomWaits);
    expect([ROOM_DOOR, ROOM_LOAD, ROOM_COLLECT, roomBench(0)]).toEqual([0, 1, 2, 3]);
    const boxes: [number, number, number, number, number][] = [[...e.xray.at, CUSTOMS.xrayLength, CUSTOMS.xrayDepth], ...e.benches.map((b): [number, number, number, number, number] => [...b.at, CUSTOMS.benchLength, CUSTOMS.benchDepth])];
    const inBox = (x: number, y: number): boolean => boxes.some(([bx, by, facing, length, depth]) => {
      const [c, s] = [Math.cos(facing), Math.sin(facing)];
      return Math.abs((x - bx) * c + (y - by) * s) < depth / 2 && Math.abs(-(x - bx) * s + (y - by) * c) < length / 2;
    });
    // Every way from each place to each other, a centimetre at a time: in the room, off the floor gone, and through nothing.
    const wrong: string[] = [];
    for (let from = 0; from < places.length; from += 1) {
      for (let to = 0; to < places.length; to += 1) {
        const way = e.ways.via[from * places.length + to];
        if (from === to) {
          expect(way).toEqual([]);
          continue;
        }
        if (!way) {
          wrong.push(`no way from ${from} to ${to}`);
          continue;
        }
        expect(way.slice(-2)).toEqual(places[to]);
        let [ax, ay] = places[from];
        for (let i = 0; i < way.length; i += 2) {
          const [bx, by] = [way[i], way[i + 1]];
          if (off(ax, ay, bx, by) <= r) wrong.push(`from ${from} to ${to}: across the floor gone`);
          const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.01);
          for (let k = 0; k <= n; k += 1) {
            const [x, y] = [ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n];
            if (inBox(x, y)) wrong.push(`from ${from} to ${to}: through the X-ray or a bench at ${x.toFixed(2)}, ${y.toFixed(2)}`);
            if (!(x > 0 && x < 24 && y > 0 && y < 10)) wrong.push(`from ${from} to ${to}: out of the room at ${x.toFixed(2)}, ${y.toFixed(2)}`);
          }
          [ax, ay] = [bx, by];
        }
      }
    }
    expect([...new Set(wrong)].slice(0, 5)).toEqual([]);
    // From the door to the head of the line, round the floor gone; straight where nothing is in the way.
    expect(e.ways.via[ROOM_DOOR * places.length + roomWait(e, 0)]!.length).toBeGreaterThan(2);
    expect(room().ways.via[ROOM_DOOR * places.length + roomWait(e, 0)]).toEqual([...places[roomWait(e, 0)]]);
  });
});

describe('a room\'s walls, but for its doors', () => {
  it('leave a gap as wide as each door where it is, and run on everywhere else', () => {
    const ring = [0, 0, 10, 0, 10, 6, 0, 6];
    const walls = wallsWithDoors(ring, [[5, 0, 1.8], [10, 3, 1]]);
    let length = 0;
    for (let i = 0; i < walls.length; i += 4) length += Math.hypot(walls[i + 2] - walls[i], walls[i + 3] - walls[i + 1]);
    expect(length).toBeCloseTo(32 - 2.8, 9);
    // Nothing within half a door of either door's middle, and a wall a hair beyond each gap.
    const nearest = (x: number, y: number): number => {
      let best = Infinity;
      for (let i = 0; i < walls.length; i += 4) {
        const [ax, ay, bx, by] = walls.slice(i, i + 4);
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        best = Math.min(best, Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t));
      }
      return best;
    };
    expect(nearest(5, 0)).toBeCloseTo(0.9, 9);
    expect(nearest(10, 3)).toBeCloseTo(0.5, 9);
    expect(nearest(3, 0)).toBeCloseTo(0, 9);
    expect(nearest(10, 5)).toBeCloseTo(0, 9);
    expect(nearest(0, 3)).toBeCloseTo(0, 9);
  });
});

describe('where customs has a party\'s bags, in a made-up room', () => {
  // An X-ray whose belt runs 6.6 m east from the origin, and a bench at (10, 5) facing north, on the arrivals floor.
  const exit = { xray: { on: [0, 0], off: [6.6, 0] }, benches: [{ at: [10, 5, Math.PI / 2] }] } as unknown as CustomsExit;
  const floor = FLOOR_HEIGHT[FLOOR.arrivals], speed = CONFIG.customs.belt;
  const xray = (on: number[], off: number[]) => ({ room: 0, look: 'xray' as const, station: 0, since: 0, until: NaN, on, off });

  it('lies each bag on the X-ray\'s belt from when it is lifted on until it is lifted off, carried along at the belt\'s speed', () => {
    // Lifted on at 0 and 6 s, the first lifted off at 31 s and the second not yet known.
    const i = xray([0, 6], [31, NaN]);
    expect(setDown(2, i, exit, floor, -1)).toEqual([null, null]);
    const at10 = setDown(2, i, exit, floor, 10);
    expect(at10[0]).toEqual({ x: 10 * speed, y: 0, top: floor + XRAY_BELT, heading: 0 });
    expect(at10[1]!.x).toBeCloseTo(4 * speed, 9);
  });

  it('stops a bag at the belt\'s end, and the one behind it short of it until it is lifted off', () => {
    const i = xray([0, 6], [31, NaN]);
    const at30 = setDown(2, i, exit, floor, 30);
    expect(at30[0]!.x).toBeCloseTo(6.6, 9);
    // Short of the first by a bag's length lying down and a little room, not on it.
    expect(at30[1]!.x).toBeLessThan(6.6 - 0.8);
    expect(at30[1]!.x).toBeGreaterThan(6.6 - 1);
    // The first lifted off: in its owner's hands, and the second on along the belt.
    const at32 = setDown(2, i, exit, floor, 32);
    expect(at32[0]).toBeNull();
    expect(at32[1]!.x).toBeCloseTo(Math.min(6.6, 26 * speed), 9);
  });

  it('lies a party\'s bags across a bench while they are gone through, three on its top and the rest on the floor past its end', () => {
    const i = { room: 0, look: 'open' as const, station: 0, since: 100, until: 400, on: [], off: [] };
    expect(setDown(5, i, exit, floor, 99)).toEqual([null, null, null, null, null]);
    expect(setDown(5, i, exit, floor, 400)).toEqual([null, null, null, null, null]);
    const down = setDown(5, i, exit, floor, 200).map((d) => d!);
    // The bench's length runs east–west, as it faces north: the three on top side by side about its middle.
    const [length, , height] = SIZE.bench;
    expect(down.slice(0, 3).map((d) => d.top)).toEqual([floor + height, floor + height, floor + height]);
    expect(down.slice(0, 3).every((d) => Math.abs(d.y - 5) < 1e-9 && Math.abs(d.x - 10) < length / 2)).toBe(true);
    expect(down[0].x + down[2].x).toBeCloseTo(20, 9);
    expect(down.slice(3).map((d) => d.top)).toEqual([floor, floor]);
    expect(down.slice(3).every((d) => Math.abs(d.x - 10) > length / 2)).toBe(true);
    // None on another.
    for (const [a, b] of [[0, 1], [1, 2], [3, 4]]) expect(Math.hypot(down[a].x - down[b].x, down[a].y - down[b].y)).toBeGreaterThan(0.5);
  });

  it('has none set down for a party not yet at a station, or waved on', () => {
    expect(setDown(2, { ...xray([0, 6], [31, NaN]), station: -1 }, exit, floor, 10)).toEqual([null, null]);
    expect(setDown(2, { room: 0, look: null, station: 1, since: 0, until: 50, on: [], off: [] }, exit, floor, 10)).toEqual([null, null]);
    expect(setDown(2, null, exit, floor, 10)).toEqual([null, null]);
  });
});

describe('customs at the airport\'s ways out', () => {
  const sim = once(() => new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 7.5 * 3600, people: true }));
  const exits = (): CustomsExit[] => sim().terminals!.fittings.customsExits;

  it('stands at the way out of both claim halls for arrivals from abroad, A and G, with a secondary room each', () => {
    const t = sim().terminals!, layout = t['layout'] as Layout;
    const halls = ['A', 'G'].map((letter) => t.plan.claim.get(letter)!.international.id);
    expect(exits().map((e) => e.hall).sort()).toEqual(halls.sort());
    for (const e of exits()) expect(layout.terminals.areas[e.room].name).toMatch(/^Secondary processing area [AG]$/);
  });

  it('has its desks across the way out inside the hall, the officer behind each and the party in front', () => {
    const t = sim().terminals!;
    for (const e of exits()) {
      const hall = (t['layout'] as Layout).terminals.areas[t.plan.places[e.hall].room].poly;
      expect(e.desks).toHaveLength(CONFIG.customs.desks);
      for (const d of e.desks) {
        expect(insidePolygon(hall, d.at[0], d.at[1])).toBe(true);
        expect((d.officer[0] - d.at[0]) * e.dx + (d.officer[1] - d.at[1]) * e.dy).toBeGreaterThan(0);
        expect((d.party[0] - d.at[0]) * e.dx + (d.party[1] - d.at[1]) * e.dy).toBeLessThan(0);
      }
    }
  });

  it('lines those waiting for the desks in single file on the hall\'s open floor, clear of the belts and of those waiting at them', () => {
    const t = sim().terminals!, grid = t.plan.grids[FLOOR.arrivals];
    for (const e of exits()) {
      const hall = (t['layout'] as Layout).terminals.areas[t.plan.places[e.hall].room].poly;
      const places = placesOf(e.waits);
      expect(places.length).toBeGreaterThanOrEqual(12);
      expect(places.length).toBeLessThanOrEqual(CUSTOMS.waits);
      expectSingleFile(e.waits, [-e.dx, -e.dy], CUSTOMS.step);
      const belts = t.fittings.carouselsOf.get(e.hall) ?? [];
      const stances = belts.flatMap((i) => t.fittings.claimSpots[i] ?? []);
      for (const [x, y] of places) {
        expect(insidePolygon(hall, x, y)).toBe(true);
        expect(grid.cellAt(x, y)).toBeGreaterThanOrEqual(0);
        for (const i of belts) {
          const b = t.fittings.carousels[i], [c, s] = [Math.cos(b.heading), Math.sin(b.heading)];
          const off = Math.max(Math.abs((x - b.x) * c + (y - b.y) * s) - b.length / 2, Math.abs(-(x - b.x) * s + (y - b.y) * c) - b.width / 2);
          expect(off).toBeGreaterThan(1.5);
        }
        for (let k = 0; k < stances.length; k += 3) expect(Math.hypot(stances[k] - x, stances[k + 1] - y)).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('walls its secondary room but for its two doors, with the X-ray, benches and everyone\'s places inside', () => {
    const t = sim().terminals!;
    for (const e of exits()) {
      const room = (t['layout'] as Layout).terminals.areas[e.room].poly;
      const ring = e.outline;
      // Keep the mapped room, including both wings of A, while making space for the ramps.
      expect(Math.abs(twiceArea(ring))).toBeGreaterThan(0.8 * Math.abs(twiceArea(room.outer)));
      let perimeter = 0;
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) perimeter += Math.hypot(ring[i] - ring[j], ring[i + 1] - ring[j + 1]);
      let walls = 0;
      for (let i = 0; i < e.walls.length; i += 4) walls += Math.hypot(e.walls[i + 2] - e.walls[i], e.walls[i + 3] - e.walls[i + 1]);
      expect(perimeter - walls).toBeCloseTo(CUSTOMS.doorWide + CUSTOMS.staffWide, 6);
      // The walls are the plan's, walked round and drawn as its others are.
      for (let i = 0; i < e.walls.length; i += 4) expect(t.plan.walls.some((w) => w.pts.length === 4 && w.pts.every((v, k) => v === e.walls[i + k]))).toBe(true);
      // Into the room by its door: from just outside it to just inside it crosses no wall.
      const crossesWall = (ax: number, ay: number, bx: number, by: number): boolean => {
        for (let i = 0; i < e.walls.length; i += 4) if (near(ax, ay, bx, by, e.walls[i], e.walls[i + 1], e.walls[i + 2], e.walls[i + 3], 0)) return true;
        return false;
      };
      expect(crossesWall(...e.doorOut, ...e.door)).toBe(false);
      expect(insidePolygon(room, ...e.door)).toBe(true);
      expect(insidePolygon(room, ...e.doorOut)).toBe(false);
      const inside = [e.staffDoor, e.aisle, e.xray.load, e.xray.collect, e.xray.officer, e.xray.on, e.xray.off, ...e.benches.flatMap((b) => [b.at, b.officer, b.party]), ...placesOf(e.roomWaits)];
      for (const [x, y] of inside) {
        expect(insidePolygon(room, x, y)).toBe(true);
        expect(insidePolygon({ outer: ring }, x, y)).toBe(true);
      }
    }
  });

  it('keeps every wall clear of ramp glass for its full drawn length', () => {
    const { plan } = sim().terminals!;
    for (const e of exits()) {
      const h = plan.heightAt(e.floor, ...e.door);
      const glass = plan.roadside.filter((w) => w.floor === 'arrivals' && w.h === h);
      // Both rooms really are beside glass. Catch a missing ramp as well as a wall running through one.
      let beside = false;
      for (let i = 0; i < e.walls.length; i += 4) {
        const wall: [number, number, number, number] = [e.walls[i], e.walls[i + 1], e.walls[i + 2], e.walls[i + 3]];
        expect(Math.hypot(wall[2] - wall[0], wall[3] - wall[1])).toBeGreaterThan(0.2);
        expect(wallsClear(wall, h, plan.paving)).toEqual([wall]);
        for (const { pts: [ax, ay, bx, by] } of glass) {
          if (!near(...wall, ax, ay, bx, by, 2)) continue;
          beside = true;
          expect(near(...wall, ax, ay, bx, by, 1)).toBe(false);
        }
      }
      expect(beside).toBe(true);
    }
  });

  it('furnishes each waiting area and the far end beyond the inspection benches, off the officers’ paths', () => {
    const t = sim().terminals!;
    for (const e of exits()) {
      const room = { outer: e.outline };
      const items = t.fittings.items.filter((f) => f.floor === e.floor && insidePolygon(room, f.x, f.y));
      const [x, y] = e.benches[0].at, [u, v] = e.benches.at(-1)!.at;
      const rear = items.filter((f) => ((f.x - u) * (u - x) + (f.y - v) * (v - y)) / Math.hypot(u - x, v - y) > 5);
      expect(items.filter((f) => f.kind === 'waitingSeats').length).toBeGreaterThanOrEqual(5);
      expect(rear.filter((f) => f.kind === 'packingTable').length).toBeGreaterThanOrEqual(8);
      expect(rear.filter((f) => f.kind === 'workstation').length).toBeGreaterThanOrEqual(6);
      expect(rear.filter((f) => f.kind === 'trolleys').length).toBeGreaterThanOrEqual(2);
      const walks = [[e.staffDoor, e.aisle], [e.aisle, e.door], [e.aisle, e.xray.officer], ...e.benches.map((b) => [e.staffDoor, b.officer])];
      for (const f of items) {
        const [c, s] = [Math.cos(f.heading), Math.sin(f.heading)];
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) =>
          [f.x + (i * f.length * c - j * f.width * s) / 2, f.y + (i * f.length * s + j * f.width * c) / 2]);
        for (const [i, [a, b]] of corners.entries()) {
          expect(insidePolygon(room, a, b)).toBe(true);
          const [p, q] = corners[(i + 1) % 4];
          for (const [[ax, ay], [bx, by]] of walks) expect(near(ax, ay, bx, by, a, b, p, q, 0.25), f.kind).toBe(false);
        }
      }
    }
  });

  it('is walked into by its doors: the way from the claim hall to the X-ray goes in through one', () => {
    const t = sim().terminals!, grid = t.plan.grids[FLOOR.arrivals];
    for (const e of exits()) {
      const room = (t['layout'] as Layout).terminals.areas[e.room].poly;
      const field = grid.field([grid.cellAt(e.xray.load[0], e.xray.load[1])]);
      let cell = t.plan.places[e.hall].cell;
      for (let n = 0; n < 500 && !insidePolygon(room, grid.cx[cell], grid.cy[cell]); n += 1) cell = grid.downhill(field, cell, 0);
      expect(insidePolygon(room, grid.cx[cell], grid.cy[cell])).toBe(true);
      const byDoor = Math.min(Math.hypot(grid.cx[cell] - e.door[0], grid.cy[cell] - e.door[1]), Math.hypot(grid.cx[cell] - e.staffDoor[0], grid.cy[cell] - e.staffDoor[1]));
      expect(byDoor).toBeLessThan(grid.cell * 1.5);
    }
  });

  it('has a way about its secondary room from each of its places to each other, in it, on its walking floor all along, and through nothing standing there', () => {
    // Review 0 of work unit 9, F13: until 4 December those sent in walked straight from place to
    // place, though only the line's own steps had been looked at, and so from the line to a bench
    // through the X-ray between them; at A and G now round its end.
    const t = sim().terminals!;
    for (const e of exits()) {
      const room = (t['layout'] as Layout).terminals.areas[e.room].poly, grid = t.plan.grids[e.floor];
      const things = t.fittings.items.filter((f) => f.floor === e.floor && insidePolygon(room, f.x, f.y));
      expect(things.filter((f) => f.kind === 'bench')).toHaveLength(CONFIG.customs.benches);
      expect(things.filter((f) => f.kind === 'xray')).toHaveLength(1);
      expect(e.roomWaits).toHaveLength(3 * CUSTOMS.roomWaits);
      const fitted = { outer: e.outline };
      const inThing = (x: number, y: number): boolean => things.some((f) => {
        const [c, s] = [Math.cos(f.heading), Math.sin(f.heading)];
        return Math.abs((x - f.x) * c + (y - f.y) * s) < f.length / 2 && Math.abs(-(x - f.x) * s + (y - f.y) * c) < f.width / 2;
      });
      const places = roomPlacesOf(e), wrong: string[] = [];
      let bent = 0, most = 0;
      e.ways.via.forEach((way, k) => {
        const [from, to] = [Math.floor(k / e.ways.places), k % e.ways.places];
        if (!way || from === to) {
          if (!way || way.length) wrong.push(`from ${from} to ${to}: ${way ? 'a way to itself' : 'none'}`);
          return;
        }
        if (way[way.length - 2] !== places[to][0] || way[way.length - 1] !== places[to][1]) wrong.push(`from ${from} to ${to}: ends elsewhere`);
        if (way.length > 2) bent += 1;
        most = Math.max(most, way.length / 2);
        // Five centimetres at a time.
        let [ax, ay] = places[from];
        for (let i = 0; i < way.length; i += 2) {
          const [bx, by] = [way[i], way[i + 1]], n = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.05);
          for (let j = 0; j <= n; j += 1) {
            const [x, y] = [ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n], at = `from ${from} to ${to} at ${x.toFixed(2)}, ${y.toFixed(2)}`;
            if (!insidePolygon(room, x, y) || !insidePolygon(fitted, x, y)) wrong.push(`${at}: out of the room`);
            if (grid.cellAt(x, y) < 0) wrong.push(`${at}: off the walking floor`);
            if (inThing(x, y)) wrong.push(`${at}: through a fitting`);
          }
          [ax, ay] = [bx, by];
        }
      });
      expect(wrong.slice(0, 5)).toEqual([]);
      // Round the X-ray from where a party lifts its bags on to the benches beyond it, and more: 192 of
      // A's 529 and 248 of G's on 4 December; none turning more than three times, so a way and the
      // steps walked with it fit in a script of 14 (src/sim/terminal/people.ts).
      expect(bent).toBeGreaterThan(150);
      expect(most).toBeLessThanOrEqual(6);
    }
  });
});

describe('customs at the airport, over a morning', () => {
  const morning = once(() => {
    const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 7.5 * 3600, people: true });
    const t = sim.terminals!, p = t.people;
    const customs = t['customsOf'] as Map<string, { exit: CustomsExit; desks: { line: number[] }; place: { area: string } }>;
    const fromAbroad = t['fromAbroad'] as Map<number, { serial: number; area: string }>;
    const worked = (key: string): boolean => (t['worked'] as (key: string) => boolean).call(t, key);
    const posts = t['posts'] as Map<string, { holder: unknown; onBreak: 'no' | 'closing' | 'yes' }>;
    const atPost = (hand: unknown): boolean => (t['atPost'] as (hand: unknown) => boolean).call(t, hand);
    const rooms = [...customs.values()].map((c) => (t['layout'] as Layout).terminals.areas[c.exit.room].poly);
    // Each room's ways (`CustomsExit.ways`) as stretches, x0, y0, x1, y1 in fours, and the step in by its door.
    const stretches = [...customs.values()].map(({ exit: e }) => {
      const places = roomPlacesOf(e), list = [...e.doorOut, ...e.door];
      e.ways.via.forEach((way, k) => {
        let [x, y] = places[Math.floor(k / e.ways.places)];
        for (let i = 0; way && i < way.length; i += 2) {
          list.push(x, y, way[i], way[i + 1]);
          [x, y] = [way[i], way[i + 1]];
        }
      });
      return list;
    });
    const offWays = (list: readonly number[], x: number, y: number): number => {
      let best = Infinity;
      for (let i = 0; i < list.length && best > 0.01; i += 4) {
        const [ax, ay, ux, uy] = [list[i], list[i + 1], list[i + 2] - list[i], list[i + 3] - list[i + 1]];
        const k = Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / (ux * ux + uy * uy || 1)));
        best = Math.min(best, Math.hypot(x - ax - ux * k, y - ay - uy * k));
      }
      return best;
    };
    let roomed = 0;
    const through = new Map([...customs].map(([area, c]) => [area, Math.hypot(c.exit.xray.on[0] - c.exit.xray.off[0], c.exit.xray.on[1] - c.exit.xray.off[1]) / CONFIG.customs.belt]));
    type Seen = { area: string; look: string | null; bags: number; station: number; since: number; until: number; on: number[]; off: number[]; first: number; done: boolean };
    const due = new Set<number>(), seen = new Map<number, Seen>(), sent = new Set<number>(), left: number[] = [];
    const faults: string[] = [];
    // The party drawn at the first bench search with two bags or more, the first bag on an X-ray's belt, and the first party through with its bags given back.
    const draws: { bench?: Capture; xray?: Capture; after?: Capture } = {};
    const capture = (id: number, now: number, i: ReturnType<Terminals['inspectionOf']>, area: string): Capture => ({
      now, i, exit: customs.get(area)!.exit, floor: p.h[id],
      cases: [...t.passengerCases(id, now)].sort((a, b) => a.reachAt - b.reachAt || a.id - b.id).map((c) => c.id),
      near: drawnBags(t, id, now, 12), far: drawnBags(t, id, now, 650),
    });
    let longest = 0;
    const alive = new Map<number, number>();
    // When each post was first seen closing, while it is; and when each party was first seen given
    // a post, by party and post. A post closing takes nobody more: a party first seen at it after it
    // was seen closing was given it while it closed.
    const closingFrom = new Map<string, number>(), givenAt = new Map<string, number>();
    const inspected = new Set<string>();
    for (let s = 0; s < 2.5 * 3600; s += 2) {
      sim.run(2);
      const now = sim.time;
      for (const [key, held] of posts) {
        if (held.onBreak !== 'closing') closingFrom.delete(key);
        else if (!closingFrom.has(key)) closingFrom.set(key, now);
      }
      for (const c of customs.values()) longest = Math.max(longest, c.desks.line.length - c.exit.waits.length / 3);
      const here = new Set<number>();
      for (let id = 0; id < p.high; id += 1) {
        if (!p.alive[id]) continue;
        const serial = p.serial[id];
        here.add(serial);
        alive.set(serial, id);
        if (fromAbroad.get(id)?.serial === serial) due.add(serial);
        const i = t.inspectionOf(id);
        const r = seen.get(serial);
        if (i) {
          if (i.look) sent.add(serial);
          seen.set(serial, { area: i.area, look: i.look, bags: i.bags, station: i.station, since: i.since, until: i.until, on: [...i.on], off: [...i.off], first: r?.first ?? now, done: false });
          if (!draws.bench && i.look === 'open' && i.station >= 0 && i.since <= now && now < i.until && i.bags >= 2) draws.bench = capture(id, now, i, i.area);
          if (!draws.xray && i.look === 'xray' && i.station >= 0 && i.on.some((on, b) => on <= now && !(now >= i.off[b]))) draws.xray = capture(id, now, i, i.area);
          // Being looked at, at a desk, bench or X-ray, or done with and still there gathering up:
          // its officer is there. Working the post; or, with a break come and nobody free to cover
          // it, finishing with the party as the post shuts, taking nobody more ('closing',
          // src/sim/behaviour/work/shifts.ts), which may come in the middle of a look as well as
          // after it: in the morning as it runs on 3 December, at a bench at A from 08:20:36. Only
          // a party given the post before it began to close (review 0 of work unit 9, F26).
          if (i.station >= 0) {
            const c = customs.get(i.area)!, desks = c.exit.desks.length, benches = c.exit.benches.length;
            const post = i.look === null ? i.station : i.look === 'open' ? desks + i.station : desks + benches;
            const key = `cbp:${i.area}:${post}`, held = posts.get(key);
            // The first party with a checked bag stopped at each kind of post. The declaration
            // desk and secondary use the same station indices, but only the latter searches bags.
            const stage = i.look ?? `desk ${i.area}`;
            if (!inspected.has(stage) && p.act[id] === ACT.wait && held && atPost(held.holder)) {
              const bag = t.passengerCases(id, now)[0];
              if (bag) {
                const passenger = t.inspectPerson(serial, now)!;
                const officer = t.inspectPerson(t['posts'].get(key)!.holder.serial, now)!;
                const item = t.inspectBag(bag.id, now)!;
                expect(officer.roleLabel).toBe('Customs Officer');
                if (i.look) {
                  expect(passenger.now).toContain('secondary inspection');
                  expect(item.now).toContain('secondary baggage inspection');
                } else {
                  const label = `Customs desk ${i.area}${desks - i.station}`;
                  expect(passenger.now).toContain(`declaration at ${label}`);
                  expect(officer.post).toBe(label);
                  expect(item.handler).toBe('Owner');
                }
                inspected.add(stage);
              }
            }
            const given = givenAt.get(`${serial} ${key}`) ?? givenAt.set(`${serial} ${key}`, now).get(`${serial} ${key}`)!;
            if (i.since <= now) {
              const finishing = held?.onBreak === 'closing' && atPost(held.holder);
              if (!worked(key) && !finishing) faults.push(`${serial} at ${i.look ?? 'desk'} ${i.station} of ${i.area} at ${now} with no officer`);
              if (finishing && given > closingFrom.get(key)!) faults.push(`${serial} given ${i.look ?? 'desk'} ${i.station} of ${i.area} at ${given}, closing since ${closingFrom.get(key)}`);
            }
          }
        } else if (r && !r.done) {
          // Through customs: a party sent on is through only once its bags are looked at.
          r.done = true;
          if (r.look && !(r.station >= 0 && r.until <= now)) faults.push(`${serial} out of customs at ${now} with its bags not looked at`);
          if (!draws.after && r.look && t.passengerCases(id, now).length) draws.after = capture(id, now, null, r.area);
        }
        const inRoom = p.role[id] === ROLE.passenger && p.floor[id] === FLOOR.arrivals ? rooms.findIndex((room) => insidePolygon(room, p.x[id], p.y[id])) : -1;
        if (inRoom >= 0 && !sent.has(serial)) faults.push(`${serial} in a secondary room at ${now}, not sent there`);
        // In it, on its ways (review 0 of work unit 9, F13).
        if (inRoom >= 0) {
          roomed += 1;
          const off = offWays(stretches[inRoom], p.x[id], p.y[id]);
          if (off > 0.01) faults.push(`${serial} in a secondary room at ${now}, ${off.toFixed(2)} m off its ways at ${p.x[id].toFixed(1)}, ${p.y[id].toFixed(1)}`);
        }
      }
      for (const [serial] of alive) {
        if (here.has(serial)) continue;
        alive.delete(serial);
        left.push(serial);
      }
    }
    return { t, due, seen, sent, left, faults, longest, through, draws, roomed, inspected, stats: t.stats.customsExit };
  });

  it('identifies both halls’ declaration desks and distinguishes actual secondary inspections', () => {
    expect(morning().inspected).toEqual(new Set(['desk A', 'desk G', 'xray', 'open']));
  });

  it('takes nobody more at a desk closing for a break with nobody to cover it, and finishes with the party at it', () => {
    // The morning as it runs on 4 December has no post close (it had on 3 December, a bench at A
    // from 08:20:36), so one is closed here: the first desk seen serving a party with others in
    // its line, as `shifts.ts` closes one whose break is due with nobody come to cover it. A post
    // closing goes on its break once the break is due and the party at it is done, so the desk is
    // one whose officer's break is not due for two minutes and a half: two minutes of the closing
    // are watched. (Until 9 December it was the first desk seen, whose officer's break was that far
    // off by chance; with the shops' doors moved, the first desk seen was another's, due in 98 s.)
    const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 7.5 * 3600, people: true });
    const t = sim.terminals!;
    const customs = t['customsOf'] as Map<string, { desks: Facility }>;
    const posts = t['posts'] as Map<string, { onBreak: 'no' | 'closing' | 'yes'; breaks: { at: number }[] }>;
    let found: { area: string; desk: number; party: number } | null = null;
    for (let s = 0; s < 3600 && !found; s += 2) {
      sim.run(2);
      for (const [area, c] of customs) {
        const desk = c.desks.servers.findIndex((p, k) => {
          const held = posts.get(`cbp:${area}:${k}`);
          return p >= 0 && held?.onBreak === 'no' && (held.breaks[0]?.at ?? Infinity) > sim.time + 150;
        });
        if (desk >= 0 && c.desks.line.length >= 2) {
          found = { area, desk, party: c.desks.servers[desk] };
          break;
        }
      }
    }
    expect(found).not.toBeNull();
    const { area, desk, party } = found!;
    const key = `cbp:${area}:${desk}`;
    // Closed as the shifts close a post, in the housekeeping that then tends customs: so the desk
    // shuts before anyone else can be given it, even with the party at it finishing this moment.
    posts.get(key)!.onBreak = 'closing';
    t['tendCustoms']();
    const desks = customs.get(area)!.desks;
    const at = new Set<number>([party]);
    let others = 0;
    let closedFor = 0;
    for (let s = 0; s < 900; s += 2) {
      sim.run(2);
      if (posts.get(key)!.onBreak !== 'closing') break;
      closedFor += 2;
      if (desks.servers[desk] >= 0) at.add(desks.servers[desk]);
      others += desks.servers.filter((p, k) => k !== desk && p >= 0).length;
      if (closedFor >= 120 && desks.servers[desk] === -1 && others > 20) break;
    }
    // The party at it finished, and nobody else given it while it closed; the line went on to the
    // others.
    expect(closedFor).toBeGreaterThanOrEqual(120);
    expect([...at]).toEqual([party]);
    expect(desks.servers[desk]).toBe(-1);
    expect(t.inspectionOf(party)?.station ?? -1).not.toBe(desk);
    expect(others).toBeGreaterThan(0);
    // Open again, it takes the next.
    posts.get(key)!.onBreak = 'no';
    let next = -1;
    for (let s = 0; s < 600 && next < 0; s += 2) {
      sim.run(2);
      next = desks.servers[desk];
    }
    expect(next).toBeGreaterThanOrEqual(0);
    expect(next).not.toBe(party);
  });

  /** Each case of a capture drawn once, near and far, and no bag of the party's own drawn beside. */
  const eachOnce = (c: Capture): void => {
    for (const drawn of [c.near, c.far]) {
      expect(c.cases.map((id) => drawn.cases.get(id)?.length ?? 0)).toEqual(c.cases.map(() => 1));
      expect(drawn.own).toBe(0);
    }
  };

  it('draws the bags of a party at a bench lying on its top side by side, and none in their hands', () => {
    const c = morning().draws.bench!;
    expect(c).toBeDefined();
    eachOnce(c);
    const bench = c.exit.benches[c.i!.station], [x, y, facing] = bench.at, [length, depth, height] = SIZE.bench;
    for (const drawn of [c.near, c.far]) {
      const spans = c.cases.map((id) => spanIn(drawn.cases.get(id)![0], x, y, facing + Math.PI / 2));
      spans.forEach(({ lo, hi }, b) => {
        const along = (lo[0] + hi[0]) / 2, across = (lo[1] + hi[1]) / 2;
        if (b < 3) {
          // On the top, its middle over it.
          expect(Math.abs(lo[2] - (c.floor + height))).toBeLessThan(0.02);
          expect(Math.abs(along)).toBeLessThan(length / 2);
          expect(Math.abs(across)).toBeLessThan(depth / 2);
        } else {
          // On the floor past the bench's end.
          expect(Math.abs(lo[2] - c.floor)).toBeLessThan(0.02);
          expect(lo[0]).toBeGreaterThan(length / 2);
        }
        // On its back, its length across the bench, its width along it.
        const [long, wide, deep] = measures(c.cases[b]);
        expect(hi[0] - lo[0]).toBeCloseTo(wide, 2);
        expect(hi[1] - lo[1]).toBeCloseTo(long, 2);
        expect(hi[2] - lo[2]).toBeCloseTo(deep, 2);
        // Clear of the one before.
        if (b > 0 && b !== 3) expect(lo[0]).toBeGreaterThan(spans[b - 1].hi[0] - 0.005);
      });
    }
  });

  it('draws a bag on the X-ray\'s belt lying on it, along it between its ends', () => {
    const c = morning().draws.xray!;
    expect(c).toBeDefined();
    eachOnce(c);
    const { on, off } = c.exit.xray, heading = Math.atan2(off[1] - on[1], off[0] - on[0]), run = Math.hypot(off[0] - on[0], off[1] - on[1]);
    let onBelt = 0;
    c.cases.forEach((id, b) => {
      if (!(c.i!.on[b] <= c.now && !(c.now >= c.i!.off[b]))) return;
      onBelt += 1;
      for (const drawn of [c.near, c.far]) {
        const { lo, hi } = spanIn(drawn.cases.get(id)![0], on[0], on[1], heading);
        expect(Math.abs(lo[2] - (c.floor + XRAY_BELT))).toBeLessThan(0.02);
        expect(Math.abs((lo[1] + hi[1]) / 2)).toBeLessThan(0.05);
        expect((lo[0] + hi[0]) / 2).toBeGreaterThan(-0.01);
        expect((lo[0] + hi[0]) / 2).toBeLessThan(run + 0.01);
        // On its back, its length along the belt.
        const [long, wide, deep] = measures(id);
        expect(hi[0] - lo[0]).toBeCloseTo(long, 2);
        expect(hi[1] - lo[1]).toBeCloseTo(wide, 2);
        expect(hi[2] - lo[2]).toBeCloseTo(deep, 2);
      }
    });
    expect(onBelt).toBeGreaterThan(0);
  });

  it('draws the bags back in the hands of a party through secondary, each once, with no bag of their own beside', () => {
    const c = morning().draws.after!;
    expect(c).toBeDefined();
    eachOnce(c);
  });

  it('sees every party off a flight from abroad at the desks before it leaves', () => {
    const { due, seen, left } = morning();
    const gone = left.filter((serial) => due.has(serial));
    expect(gone.length).toBeGreaterThan(1000);
    expect(gone.filter((serial) => !seen.get(serial)?.done)).toEqual([]);
  });

  it('sends a few in a hundred of those with bags to secondary, about a third of them to a bench and the rest to the X-ray, and none with no bag', () => {
    const { stats, seen } = morning();
    expect(stats.cleared).toBeGreaterThan(1500);
    const through = [...seen.values()].filter((r) => r.done), withBags = through.filter((r) => r.bags > 0);
    expect(through.length - withBags.length).toBeGreaterThan(100);
    expect(through.filter((r) => r.bags === 0 && r.look)).toEqual([]);
    const sent = withBags.filter((r) => r.look).length;
    expect(sent / withBags.length).toBeGreaterThan(CONFIG.customs.refer * 0.6);
    expect(sent / withBags.length).toBeLessThan(CONFIG.customs.refer * 1.4);
    const looked = stats.xrayed + stats.opened;
    expect(looked).toBeGreaterThan(30);
    expect(stats.opened / looked).toBeGreaterThan(CONFIG.customs.open * 0.5);
    expect(stats.opened / looked).toBeLessThan(CONFIG.customs.open * 1.5);
    expect(stats.bags).toBeGreaterThanOrEqual(looked);
  });

  it('lets nobody sent on leave before its bags are looked at, each bag off the X-ray\'s belt no sooner than it came through, and keeps everyone in a secondary room on its ways', () => {
    const { seen, faults, through, stats, roomed } = morning();
    expect(faults).toEqual([]);
    // Seen in a secondary room, every two seconds: 5,718 times on 4 December.
    expect(roomed).toBeGreaterThan(4000);
    const xrayed = [...seen.values()].filter((r) => r.look === 'xray' && r.done);
    expect(xrayed.length).toBeGreaterThan(10);
    for (const r of xrayed) {
      expect(r.on).toHaveLength(r.bags);
      expect(r.off).toHaveLength(r.bags);
      for (const [b, at] of r.on.entries()) {
        expect(r.off[b]).toBeGreaterThanOrEqual(at + through.get(r.area)! - 1e-6);
        if (b > 0) expect(r.off[b]).toBeGreaterThan(r.off[b - 1]);
      }
    }
    // Everyone counted as looked at was sent on; those sent and not yet through are still being seen to.
    const sentOn = [...seen.values()].filter((r) => r.look);
    expect(sentOn.filter((r) => r.done)).toHaveLength(stats.xrayed + stats.opened);
  });

  it('keeps the line for the desks within its places', () => {
    expect(morning().longest).toBeLessThanOrEqual(0);
  });
});
