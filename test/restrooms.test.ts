// Restrooms (src/sim/terminal/restroom-fit.ts, src/sim/terminal/fittings.ts restroom,
// src/sim/terminal/terminals.ts, src/sim/behaviour/lines/facility.ts): every restroom the map
// draws is a room with walls all round and a doorway on the concourse, a screen inside it, stalls
// along its walls, basins by the doorway and places to wait behind the screen. A departing party
// through security sometimes goes to the nearest one first: in by the doorway, into a free stall,
// or waits for the next to come free, first come first served; then a basin, then out by the
// doorway and on. After so many uses a janitor comes, closes it to anyone new, waits for whoever
// is in a stall to come out, cleans each stall used since the last time and every basin, and opens
// it again.
//
// The owner, on 9 December 2026, of one as it was, open along a whole side with glass round the
// rest and ten bare partitions at the back: "This is how the restroom looks? It looks like shit."
//
// Small first: how one is laid out in a made-up room is test/restroom-fit.test.ts; here, the
// airport's, and one restroom in the running airport with people sent to it directly.

import { describe, expect, it } from 'vitest';
import { eachInTheWay } from '../src/shared/storeys.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRLINES } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { boxedRoom, concourseOf, liesAcrossAWay, type Concourse } from '../src/sim/terminal/concourse.ts';
import { BARE, EDGE, insidePolygon, isOpenFloor, keptRooms, roomWalls, SIZE, type Fitting, type WalledRoom } from '../src/sim/terminal/fittings.ts';
import { RESTROOM } from '../src/sim/terminal/restroom-fit.ts';
import { ACT, ROLE, STEP } from '../src/sim/terminal/people.ts';
import type { Facility } from '../src/sim/behaviour/lines/facility.ts';
import { buildTerminalPlan, type Place } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();
const sim = once(() => new Sim(layout, { seed: 8, startTime: 7 * 3600, people: true }));

interface Restroom {
  place: Place;
  facility: Facility;
  stalls: number[];
  doors: number[];
  sinks: number[];
  waits: number[];
  washing: number[];
  waitingAt: Map<number, number>;
  next: number;
  round: number[];
  uses: number;
  used: boolean[];
  janitor: number;
  cleaning: boolean;
  field: number;
  near: number;
  outside: number;
  entry: number;
}

/** The map's restrooms as the layout has them: each room's record, its outline, and what of a restroom's stands in it. */
function drawnRestrooms(): { record: WalledRoom; ring: readonly number[]; stalls: Fitting[]; basins: Fitting[]; screens: Fitting[] }[] {
  const t = sim().terminals!;
  return t.fittings.rooms.filter((r) => r.kind === 'toilets').map((record) => {
    const poly = layout.terminals.areas[record.room].poly;
    const inside = (kind: string): Fitting[] => t.fittings.items.filter((f) => f.kind === kind && (f.floor === 0) === (record.floor === 0) && insidePolygon(poly, f.x, f.y));
    return { record, ring: poly.outer, stalls: inside('stall'), basins: inside('sink'), screens: inside('screen') };
  });
}

/** The corners of something standing, in turn round it; the side from the second to the third is its front, which faces heading - PI / 2. */
function corners(f: Pick<Fitting, 'x' | 'y' | 'heading' | 'length' | 'width'>): [number, number][] {
  const [ux, uy] = [Math.cos(f.heading), Math.sin(f.heading)];
  const [a, b] = [f.length / 2, f.width / 2];
  return [[a, b], [a, -b], [-a, -b], [-a, b]].map(([p, q]) => [f.x + ux * p - uy * q, f.y + uy * p + ux * q]);
}

/** Whether the stretches a to b and c to d cross, each through the other. */
function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  return side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0 && side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0;
}

/**
 * What nobody walks through in a restroom, x0, y0, x1, y1 each: its walls as they stand, the
 * doorway left out, and the sides of what stands in it. The front of a stall is its door.
 */
function solidOf(t: NonNullable<Sim['terminals']>, restroom: Restroom): number[] {
  const record = t.fittings.rooms.find((q) => q.room === restroom.place.room)!;
  const ring = layout.terminals.areas[restroom.place.room].poly.outer;
  const solid: number[] = [];
  for (const wall of roomWalls(record, ring)) solid.push(...wall.pts);
  for (const f of t.fittings.items) {
    if (!['stall', 'sink', 'screen', 'bin'].includes(f.kind) || f.floor !== record.floor || !insidePolygon({ outer: [...ring] }, f.x, f.y)) continue;
    const c = corners(f);
    for (const i of f.kind === 'stall' ? [0, 2, 3] : [0, 1, 2, 3]) solid.push(c[i][0], c[i][1], c[(i + 1) % 4][0], c[(i + 1) % 4][1]);
  }
  return solid;
}

describe('restrooms as laid out', () => {
  it('fits out every restroom the map draws with stalls, basins and a doorway with wall to either side, whoever uses it, or says why not', () => {
    // Until 9 December only restrooms on the gates' floor that a row of stalls fitted the far wall
    // of had anything in them, 17 of the 71 with a place: the rule of 30 November, to fit out only
    // those people are sent to, is given up on purpose. A restroom nobody is sent to is a restroom
    // still, to whoever looks at it.
    const t = sim().terminals!;
    const drawn = keptRooms(layout, t.plan).filter((room) => layout.terminals.areas[room].kind === 'toilets').sort((a, b) => a - b);
    const rooms = drawnRestrooms();
    // Every one, but those a line's lanes or something else stands in: they are not rooms any more.
    const taken = t.fittings.roomsTaken.filter((room) => layout.terminals.areas[room].kind === 'toilets');
    expect([...rooms.map((r) => r.record.room), ...taken].sort((a, b) => a - b)).toEqual(drawn);
    expect(taken.length).toBeLessThanOrEqual(4);
    expect(rooms.length).toBeGreaterThan(70);
    const reasons = new Set<string>(Object.values(BARE));
    const problems: string[] = [];
    const bare: number[] = [];
    for (const { record, ring, stalls, basins } of rooms) {
      const name = `restroom ${record.room}`;
      if (record.bare !== undefined) {
        bare.push(record.room);
        if (!reasons.has(record.bare)) problems.push(`${name}: bare, for a reason nothing gives (${record.bare})`);
        if (record.bare !== BARE.shared && stalls.length + basins.length) problems.push(`${name}: bare, with ${stalls.length} stalls and ${basins.length} basins in it`);
        // Open floor has no walls; any other has every wall, and a doorway where one can be.
        if (isOpenFloor(record) ? record.edges.some((e) => e !== EDGE.open) : record.edges.some((e) => e === EDGE.glass)) problems.push(`${name}: bare, its walls not as its reason says`);
        continue;
      }
      if (stalls.length < 1 || basins.length < 1) problems.push(`${name}: ${stalls.length} stalls and ${basins.length} basins`);
      if (stalls.length > RESTROOM.stallsMost) problems.push(`${name}: ${stalls.length} stalls`);
      if (basins.length > Math.min(RESTROOM.basinsMost, Math.max(RESTROOM.basinsLeast, Math.ceil(stalls.length * RESTROOM.basinsAStall)))) problems.push(`${name}: ${basins.length} basins to ${stalls.length} stalls`);
      // Walls all round, and one doorway in one of them with wall to either side of it.
      const door = record.doorway;
      if (!door || record.edges[door.edge] !== EDGE.door || record.edges.some((e, i) => i !== door.edge && e !== EDGE.solid)) {
        problems.push(`${name}: not walls all round with one doorway`);
        continue;
      }
      const n = ring.length / 2;
      const length = Math.hypot(ring[((door.edge + 1) % n) * 2] - ring[door.edge * 2], ring[((door.edge + 1) % n) * 2 + 1] - ring[door.edge * 2 + 1]);
      const width = door.to - door.from;
      if (door.from < RESTROOM.jamb - 1e-6 || door.to > length - RESTROOM.jamb + 1e-6) problems.push(`${name}: its doorway runs to the end of its wall`);
      if (width < RESTROOM.narrowest - 1e-6 || width > RESTROOM.doorway + 1e-6) problems.push(`${name}: its doorway is ${width.toFixed(2)} m wide`);
      if (roomWalls(record, ring).filter((w) => w.edge === door.edge).length !== 2) problems.push(`${name}: no wall to both sides of its doorway`);
    }
    expect(problems.slice(0, 6)).toEqual([]);
    // No restroom with walls has a place of the plan in it that is not its own, where people are
    // sent for something else: one that has is open floor. On 9 December gate C3's hold room was a
    // step inside the restroom whose outer wall its door is in, and everyone for that gate walked
    // in through the restroom's wall.
    const others = (room: number): Place[] => {
      const arrivals = t.plan.mappedFloors.rooms[room] === 'arrivals';
      return t.plan.places.filter((p) => p.kind !== 'restroom' && (p.floor === 0) === arrivals && insidePolygon(layout.terminals.areas[room].poly, p.x, p.y));
    };
    const sentInto = rooms.filter((r) => others(r.record.room).length > 0);
    expect(sentInto.filter((r) => !isOpenFloor(r.record)).map((r) => `restroom ${r.record.room} has walls, and ${others(r.record.room).map((p) => p.name).join(', ')} is in it`)).toEqual([]);
    expect(rooms.filter((r) => r.record.bare === BARE.place).map((r) => r.record.room)).toEqual(sentInto.map((r) => r.record.room));
    expect(sentInto.flatMap((r) => others(r.record.room).map((p) => p.kind))).toContain('holdroom');
    // All but the few the map leaves no room in, no doorway for, or draws across the only way past.
    expect(bare.length).toBeLessThanOrEqual(8);
    expect(rooms.reduce((sum, r) => sum + r.stalls.length, 0)).toBeGreaterThan(600);
    expect(rooms.reduce((sum, r) => sum + r.basins.length, 0)).toBeGreaterThan(300);
    // Nothing of a restroom's stands anywhere but in one.
    for (const kind of ['stall', 'sink', 'screen', 'dryer']) {
      const stray = t.fittings.items.filter((f) => f.kind === kind && !rooms.some((r) => insidePolygon({ outer: [...r.ring] }, f.x, f.y)));
      expect(stray.map((f) => `${kind} at ${f.x.toFixed(1)}, ${f.y.toFixed(1)}`)).toEqual([]);
    }
  });

  it('stands no walled restroom across a way, on any floor its walls stand on: round it is nearer than through it', () => {
    // On 9 December one beside gate C3, mostly on check-in's floor, was asked only of that floor,
    // where there is a way round it; its walls stand on the gates' floor too, where check-in's and
    // the gates' are one slab, and there the only way from the hall to the gate was through it. It
    // was asked with the restroom gate C3's hold room is in still a room, too. Asked here of the
    // walking floors as they were before any room's walls went onto them, with the rooms standing
    // as the airport has them, and those that lanes, desks or a gate have taken, whose floor is
    // theirs.
    const t = sim().terminals!;
    const grids = buildTerminalPlan(layout, AIRLINES).grids;
    const rooms = [
      ...t.fittings.rooms.filter((r) => !isOpenFloor(r)).map((r) => ({ room: r.room, arrivals: r.floor === 0 })),
      ...t.fittings.roomsTaken.map((room) => ({ room, arrivals: t.plan.mappedFloors.rooms[room] === 'arrivals' })),
    ];
    const concourses = new Map<number, Concourse>();
    const concourse = (floor: number): Concourse => {
      let c = concourses.get(floor);
      if (!c) concourses.set(floor, (c = concourseOf(grids[floor], rooms.filter((r) => r.arrivals === (floor === 0)).map((r) => boxedRoom(layout.terminals.areas[r.room].poly)))));
      return c;
    };
    const across: string[] = [];
    let walled = 0;
    for (const { record, ring } of drawnRestrooms()) {
      const pieces = roomWalls(record, ring);
      if (isOpenFloor(record) || pieces.length < 3) continue;
      walled += 1;
      // The floors its walls are put on for walkers, as the terminals put them (`eachPiece`).
      const floors = new Set<number>();
      for (const piece of pieces) eachInTheWay(t.plan.piecesOn, record.floor, piece.pts, (floor) => floors.add(floor));
      for (const floor of floors) {
        if (liesAcrossAWay(grids[floor], concourse(floor), layout.terminals.areas[record.room].poly, CONFIG.walking.roomWallThrough)) across.push(`restroom ${record.room}, on floor ${floor}`);
      }
    }
    expect(across).toEqual([]);
    expect(walled).toBeGreaterThan(60);
  });

  it('opens each doorway on the concourse, not into the room next door, with nothing standing in the way through it', () => {
    // On 9 December, with a doorway in the longest wall that had any floor outside: one restroom
    // opened into the café beside it, through the café's glass, two side by side opened only into
    // each other, and one onto a pocket of floor walled in between three rooms.
    const t = sim().terminals!;
    const others = keptRooms(layout, t.plan).map((room) => ({ room, poly: layout.terminals.areas[room].poly }));
    const obstacles = t.people['obstacles'] as { within(ax: number, ay: number, bx: number, by: number, r: number): boolean }[];
    const problems: string[] = [];
    let doorways = 0;
    for (const { record, ring } of drawnRestrooms()) {
      const door = record.doorway;
      if (!door) continue;
      doorways += 1;
      const n = ring.length / 2;
      const [ax, ay, bx, by] = [ring[door.edge * 2], ring[door.edge * 2 + 1], ring[((door.edge + 1) % n) * 2], ring[((door.edge + 1) % n) * 2 + 1]];
      const length = Math.hypot(bx - ax, by - ay);
      const [tx, ty] = [(bx - ax) / length, (by - ay) / length];
      const [mx, my] = [ax + (tx * (door.from + door.to)) / 2, ay + (ty * (door.from + door.to)) / 2];
      // Which way is in: the side of the wall the room is on.
      const into = insidePolygon({ outer: [...ring] }, mx - ty * 0.3, my + tx * 0.3) ? 1 : -1;
      const [ox, oy] = [mx + ty * into * RESTROOM.outside, my - tx * into * RESTROOM.outside];
      const [ex, ey] = [mx - ty * into * RESTROOM.entry, my + tx * into * RESTROOM.entry];
      const name = `restroom ${record.room}`;
      if (t.plan.grids[record.floor].cellAt(ox, oy) < 0) problems.push(`${name}: no floor of its own floor outside its doorway`);
      const next = others.find((o) => o.room !== record.room && (t.plan.mappedFloors.rooms[o.room] === 'arrivals') === (record.floor === 0) && insidePolygon(o.poly, ox, oy));
      if (next) problems.push(`${name}: its doorway opens into ${layout.terminals.areas[next.room].kind} ${next.room}`);
      // The way through it, a body wide: clear of every wall and of everything walkers keep clear of.
      if (obstacles[record.floor].within(ox, oy, ex, ey, 0.25)) problems.push(`${name}: something stands in the way through its doorway`);
    }
    expect(problems.slice(0, 6)).toEqual([]);
    expect(doorways).toBeGreaterThan(60);
  });

  it('stands every stall, basin and place to wait inside its restroom, the stalls apart', () => {
    const t = sim().terminals!;
    const fitted = [...t.fittings.restrooms];
    // Those with a place on the gates' floor: the ones departing passengers are sent to.
    expect(fitted.length).toBeGreaterThan(30);
    const problems: string[] = [];
    for (const [placeId, fit] of fitted) {
      const place = t.plan.places[placeId];
      const room = layout.terminals.areas[place.room].poly;
      for (const [name, pts] of [['stall', fit.stalls], ['door', fit.doors], ['basin', fit.sinks], ['wait', fit.waits]] as const) {
        for (let k = 0; k < pts.length; k += 3) if (!insidePolygon(room, pts[k], pts[k + 1])) problems.push(`${place.name} ${placeId}: ${name} ${k / 3} outside the room`);
      }
      // Stalls a stall's width apart, at least.
      for (let a = 0; a < fit.stalls.length; a += 3) {
        for (let b = a + 3; b < fit.stalls.length; b += 3) {
          if (Math.hypot(fit.stalls[a] - fit.stalls[b], fit.stalls[a + 1] - fit.stalls[b + 1]) < 0.95) problems.push(`${place.name} ${placeId}: stalls ${a / 3} and ${b / 3} overlap`);
        }
      }
    }
    expect(problems.slice(0, 5)).toEqual([]);
  });

  it('stands its stalls side by side in runs along the walls and its basins side by side along one, and sends people only to restrooms on the gates\' floor', () => {
    // On 30 November every other stall and basin was missing (121 stalls and 67 basins, where the
    // rows had room for twice as many): each was checked for room after its neighbour was put,
    // and the side they share was taken by then.
    const t = sim().terminals!;
    let [stalls, alone, basins, apart] = [0, 0, 0, 0];
    for (const room of drawnRestrooms()) {
      for (const stall of room.stalls) {
        stalls += 1;
        // Another a stall's width along from it, facing the same way.
        if (!room.stalls.some((o) => o !== stall && Math.abs(Math.hypot(o.x - stall.x, o.y - stall.y) - SIZE.stall[0]) < 0.01 && Math.cos(o.heading - stall.heading) > 0.999)) alone += 1;
      }
      for (const basin of room.basins) {
        basins += 1;
        if (room.basins.length > 1 && !room.basins.some((o) => o !== basin && Math.abs(Math.hypot(o.x - basin.x, o.y - basin.y) - SIZE.sink[0]) < 0.01 && Math.cos(o.heading - basin.heading) > 0.999)) apart += 1;
      }
    }
    // A stall stands alone only where no wall takes two, or the one beside it could not be walked to.
    expect(alone / stalls).toBeLessThan(0.02);
    expect(apart / basins).toBeLessThan(0.02);
    // Those people are sent to: every one fitted out with a place on the gates' floor, and no other.
    const used = t['restrooms'] as Map<number, Restroom>;
    expect(used.size).toBe(t.fittings.restrooms.size);
    expect([...used.values()].filter((r) => r.place.floor !== 2).map((r) => r.place.id)).toEqual([]);
    const fitted = new Set(drawnRestrooms().filter((r) => r.record.bare === undefined && r.record.floor === 2).map((r) => r.record.room));
    const places = t.plan.places.filter((p) => p.kind === 'restroom' && p.floor === 2 && fitted.has(p.room)).map((p) => p.id).sort((a, b) => a - b);
    expect([...used.keys()].sort((a, b) => a - b)).toEqual(places);
    expect(places.length).toBeGreaterThan(30);
    // Each has a stall's door and a place in the stall for every stall drawn in its room, and a place at every basin.
    for (const r of used.values()) {
      const room = drawnRestrooms().find((q) => q.record.room === r.place.room)!;
      expect([r.stalls.length, r.doors.length, r.sinks.length], `restroom ${r.place.id}`).toEqual([room.stalls.length, room.stalls.length, room.basins.length]);
      expect(r.waits.length, `restroom ${r.place.id}`).toBeGreaterThanOrEqual(1);
    }
  });

  it('has a way clear of its walls and of everything in it for every leg people walk there: in by the doorway, to each stall, to each basin, to each place to wait, and out', () => {
    // Asked of the walkers' own way finding (`People.toPoint`): a leg is walked straight where
    // nothing stands between its ends, and round what does where there is a way round near.
    // Without one it would be walked through.
    const t = sim().terminals!;
    const level = (t.people['obstacles'] as { crosses(ax: number, ay: number, bx: number, by: number): boolean }[])[2];
    const round = (t.people['roundOn'] as (floor: number) => { route(ax: number, ay: number, bx: number, by: number): number[] | null }).call(t.people, 2);
    const at = (p: number): [number, number] => t.people.pointAt(p) as [number, number];
    const problems: string[] = [];
    let [legs, straight] = [0, 0];
    for (const r of (t['restrooms'] as Map<number, Restroom>).values()) {
      const leg = (name: string, from: number, to: number): void => {
        const [a, b] = [at(from), at(to)];
        legs += 1;
        if (!level.crosses(a[0], a[1], b[0], b[1])) straight += 1;
        else if (!round.route(a[0], a[1], b[0], b[1])) problems.push(`restroom ${r.place.id}: no way ${name}`);
      };
      leg('in by the doorway', r.outside, r.entry);
      leg('out by the doorway', r.entry, r.outside);
      r.doors.forEach((door, k) => {
        leg(`from the doorway to stall ${k}'s door`, r.entry, door);
        // Into the stall and out of it by its open front: straight.
        const [a, b] = [at(door), at(r.stalls[k])];
        if (level.crosses(a[0], a[1], b[0], b[1])) problems.push(`restroom ${r.place.id}: something between stall ${k}'s door and the place in it`);
        r.sinks.forEach((sink, b) => leg(`from stall ${k} to basin ${b}`, door, sink));
        r.waits.forEach((wait, w) => leg(`from waiting place ${w} to stall ${k}`, wait, door));
      });
      r.sinks.forEach((sink, b) => leg(`from basin ${b} to the doorway`, sink, r.entry));
      r.waits.forEach((wait, w) => {
        leg(`from the doorway to waiting place ${w}`, r.entry, wait);
        leg(`from waiting place ${w} to the doorway`, wait, r.entry);
      });
    }
    expect(problems.slice(0, 6)).toEqual([]);
    expect(legs).toBeGreaterThan(4000);
    // Two legs in five and more are straight: the screen, the stalls beside a stall and, in the
    // big rooms, the rows down the middle are what the rest go round.
    expect(straight / legs).toBeGreaterThan(0.4);
  });

  it('stands each restroom in use on its own floor, its way in and room on the walking grid of the floor its users are on', () => {
    // Some mapped restrooms lie on the landside half of the departures level, which the plan takes
    // for airside; those sent there from the gates were walked through the wall to its way in.
    const t = sim().terminals!;
    const problems: string[] = [];
    for (const r of (t['restrooms'] as Map<number, Restroom>).values()) {
      const grid = t.plan.grids[r.place.floor];
      for (const [name, p] of [['outside', r.outside], ['way in', r.entry]] as const) {
        const [x, y] = t.people.pointAt(p);
        if (grid.cellAt(x, y) < 0) problems.push(`${r.place.id}: its ${name} is off floor ${r.place.floor}'s walking grid`);
      }
      for (const p of [...r.stalls, ...r.sinks, ...r.waits]) {
        const [x, y] = t.people.pointAt(p);
        if (t.plan.grids[r.place.floor === 2 ? 1 : 2].cellAt(x, y) >= 0 && grid.cellAt(x, y) < 0) problems.push(`${r.place.id}: a point inside it is on the other half of its level`);
      }
    }
    expect(problems.slice(0, 5)).toEqual([]);
  });
});

describe('a restroom in use', () => {
  it('gives each stall to one at a time, first come first served, sees everyone wash and go, and walks nobody through a wall of it or anything in it', () => {
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const activity = t['activityPlace'] as Int16Array;
    // An airside restroom with a few stalls.
    const restroom = [...restrooms.values()].find((r) => r.place.floor === 2 && r.stalls.length >= 3 && r.stalls.length <= 5)!;
    expect(restroom).toBeDefined();
    const way = t['toRestroom'](restroom) as number[];
    // As many as it has stalls and places to wait, coming a few seconds apart from round about on
    // the concourse: the squares of floor nearest its way in that are in no room.
    const grid = t.plan.grids[2];
    const [nx, ny] = people.pointAt(restroom.near);
    const inRoom = keptRooms(layout, t.plan).map((room) => layout.terminals.areas[room].poly);
    const from: [number, number][] = [];
    for (let c = 0; c < grid.count; c += 1) {
      const [x, y] = [grid.cx[c], grid.cy[c]];
      if (Math.hypot(x - nx, y - ny) < 14 && !inRoom.some((poly) => insidePolygon(poly, x, y))) from.push([x, y]);
    }
    from.sort((a, b) => Math.hypot(a[0] - nx, a[1] - ny) - Math.hypot(b[0] - nx, b[1] - ny) || a[0] - b[0] || a[1] - b[1]);
    expect(from.length).toBeGreaterThan(restroom.stalls.length + restroom.waits.length);
    const comers: number[] = [];
    for (let k = 0; k < restroom.stalls.length + restroom.waits.length; k += 1) {
      const id = people.add(ROLE.passenger, 2, from[k + 1][0], from[k + 1][1], 1.2, 0, k * 7919);
      activity[id] = restroom.place.id;
      people.setScript(id, [STEP.wait, k * 3, ...way, STEP.notify, 12]);
      comers.push(id);
    }
    const order: number[] = [];
    const entered: number[] = [];
    const washed = new Set<number>();
    const crowding: string[] = [];
    const stallAt = restroom.stalls.map((p) => people.pointAt(p));
    const sinkAt = restroom.sinks.map((p) => people.pointAt(p));
    const waitAt = restroom.waits.map((p) => people.pointAt(p));
    const stacked: string[] = [];
    const solid = solidOf(t, restroom);
    expect(solid.length / 4).toBeGreaterThan(3 * restroom.stalls.length + 4 * restroom.sinks.length);
    const was = new Map<number, [number, number]>();
    const through: string[] = [];
    let walked = 0;
    for (let step = 0; step < 3600 && comers.some((id) => people.alive[id] && people.serial[id]); step += 1) {
      s.step();
      for (const id of comers) {
        if (!people.alive[id]) {
          was.delete(id);
          continue;
        }
        const before = was.get(id);
        const now: [number, number] = [people.x[id], people.y[id]];
        was.set(id, now);
        if (!before || (before[0] === now[0] && before[1] === now[1])) continue;
        walked += 1;
        for (let k = 0; k < solid.length; k += 4) {
          if (cross(before[0], before[1], now[0], now[1], solid[k], solid[k + 1], solid[k + 2], solid[k + 3])) through.push(`${id} at step ${step}, by ${now[0].toFixed(1)}, ${now[1].toFixed(1)}`);
        }
      }
      // Others in the airport use it too; these are the ones sent.
      const sent = (id: number): boolean => comers.includes(id);
      // Within a step, whoever is in a stall came before whoever is still waiting.
      for (const id of restroom.facility.servers) if (sent(id) && !order.includes(id)) order.push(id);
      for (const id of restroom.facility.line) if (sent(id) && !order.includes(id)) order.push(id);
      for (const id of restroom.facility.servers) if (sent(id) && !entered.includes(id)) entered.push(id);
      // Nobody else inside a stall someone is in.
      stallAt.forEach(([x, y], k) => {
        const inside = comers.filter((id) => people.alive[id] && Math.hypot(people.x[id] - x, people.y[id] - y) < 0.45);
        if (inside.length > 1) crowding.push(`stall ${k}: ${inside.join(', ')} at step ${step}`);
      });
      for (const id of comers) if (people.alive[id] && sinkAt.some(([x, y]) => Math.hypot(people.x[id] - x, people.y[id] - y) < 0.05)) washed.add(id);
      // Nobody waits on someone else's place.
      waitAt.forEach(([x, y], k) => {
        const there = comers.filter((id) => people.alive[id] && people.act[id] === ACT.wait && Math.hypot(people.x[id] - x, people.y[id] - y) < 0.05);
        if (there.length > 1) stacked.push(`place ${k}: ${there.join(', ')} at step ${step}`);
      });
      if (comers.every((id) => !people.alive[id] || activity[id] !== restroom.place.id)) break;
    }
    expect(crowding.slice(0, 3)).toEqual([]);
    expect(stacked.slice(0, 3)).toEqual([]);
    expect(through.slice(0, 3)).toEqual([]);
    expect(walked).toBeGreaterThan(20 * comers.length);
    expect(entered.length).toBe(comers.length);
    // Stalls in the order they came: those who waited got them in their order in line.
    expect(entered).toEqual(order);
    expect(washed.size).toBe(comers.length);
    expect([...restroom.facility.servers, ...restroom.facility.line].filter((id) => comers.includes(id))).toEqual([]);
  });

  it('sends whoever is in a stall when their flight goes without them out by the doorway, through no wall and nothing standing', () => {
    // The walking grid knows a room's walls only as dear to cross, and a doorway narrower than its
    // cells is no step of it: sent straight on down a field, someone inside went out through the wall.
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const activity = t['activityPlace'] as Int16Array;
    const restroom = [...restrooms.values()].filter((r) => r.place.floor === 2 && r.stalls.length >= 6 && r.janitor < 0 && r.facility.open)[2];
    expect(restroom).toBeDefined();
    const poly = layout.terminals.areas[restroom.place.room].poly;
    const solid = solidOf(t, restroom);
    const [entry, outside] = [people.pointAt(restroom.entry), people.pointAt(restroom.outside)];
    // From the first stall, one in the middle and the last.
    const leavers = [0, Math.floor(restroom.stalls.length / 2), restroom.stalls.length - 1].map((k) => {
      const [x, y] = people.pointAt(restroom.stalls[k]);
      const id = people.add(ROLE.passenger, 2, x, y, 1.2, 0, 31 + k);
      activity[id] = restroom.place.id;
      people.setScript(id, [STEP.wait, 3000]);
      expect(insidePolygon(poly, people.x[id], people.y[id])).toBe(true);
      t['missed'](id, true);
      return { id, serial: people.serial[id], was: [x, y] as [number, number], byEntry: Infinity, byOutside: Infinity, out: false, walked: 0 };
    });
    const through: string[] = [];
    for (let step = 0; step < 400 && leavers.some((l) => !l.out); step += 1) {
      s.step();
      for (const l of leavers) {
        if (l.out || !people.alive[l.id] || people.serial[l.id] !== l.serial) continue;
        const now: [number, number] = [people.x[l.id], people.y[l.id]];
        if (now[0] !== l.was[0] || now[1] !== l.was[1]) {
          l.walked += 1;
          for (let k = 0; k < solid.length; k += 4) {
            if (cross(l.was[0], l.was[1], now[0], now[1], solid[k], solid[k + 1], solid[k + 2], solid[k + 3])) through.push(`${l.id} at step ${step}, by ${now[0].toFixed(1)}, ${now[1].toFixed(1)}`);
          }
        }
        l.was = now;
        l.byEntry = Math.min(l.byEntry, Math.hypot(now[0] - entry[0], now[1] - entry[1]));
        l.byOutside = Math.min(l.byOutside, Math.hypot(now[0] - outside[0], now[1] - outside[1]));
        // Out: outside the room and past the place before its doorway.
        if (!insidePolygon(poly, now[0], now[1]) && l.byOutside < 0.05 && Math.hypot(now[0] - outside[0], now[1] - outside[1]) > 1) l.out = true;
      }
    }
    expect(through.slice(0, 3)).toEqual([]);
    for (const l of leavers) {
      expect(l.out, `leaver ${l.id}`).toBe(true);
      expect(l.walked, `leaver ${l.id}`).toBeGreaterThan(5);
      // By the place just inside the doorway, then the place just outside it.
      expect(l.byEntry, `leaver ${l.id}`).toBeLessThan(0.05);
      expect(l.byOutside, `leaver ${l.id}`).toBeLessThan(0.05);
    }
  });

  it('is cleaned once it has been used enough: closed to anyone new, cleaned only with nobody in a stall, every stall used since the last time and every basin, then open again', () => {
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const activity = t['activityPlace'] as Int16Array;
    // One with stalls to spare: of its twelve and more, five are used.
    const restroom = [...restrooms.values()].filter((r) => r.place.floor === 2 && r.janitor < 0 && r.facility.open && !r.facility.users && r.stalls.length >= 12 && r.used.every((used) => !used))[1];
    const way = t['toRestroom'](restroom) as number[];
    restroom.uses = CONFIG.restrooms.cleanAfter - 1;
    // Five together: the first out makes the use that calls a janitor, and the others are still in
    // their stalls when the janitor comes. More come while it is being cleaned.
    const together = 5;
    const comers: number[] = [];
    for (let k = 0; k < together + 4; k += 1) {
      const late = k >= together;
      const id = people.add(ROLE.passenger, 2, restroom.place.x + 8 * Math.cos(k), restroom.place.y + 8 * Math.sin(k), 1.2, 0, k * 104729);
      activity[id] = restroom.place.id;
      people.setScript(id, [STEP.wait, late ? 120 + k * 30 : k, ...way, STEP.notify, 12]);
      comers.push(id);
    }
    let janitor = -1;
    let closedSeen = false;
    let cleanedAt = -1;
    const intoStallWhileClosed: string[] = [];
    const cleaningWhileUsed: string[] = [];
    const onSomeonesPlace: string[] = [];
    const cleanedAtPoint = new Set<string>();
    /** The stalls used before it closed, and those used once it was open again. */
    const usedBefore = new Set<number>();
    const usedAfter = new Set<number>();
    const stallAt = restroom.stalls.map((p) => people.pointAt(p));
    const doorAt = restroom.doors.map((p) => people.pointAt(p));
    const basinAt = restroom.sinks.map((p) => people.pointAt(p));
    const waitAt = restroom.waits.map((p) => people.pointAt(p));
    for (let step = 0; step < 4800; step += 1) {
      s.step();
      if (restroom.janitor >= 0) janitor = restroom.janitor;
      if (!closedSeen && restroom.facility.open) restroom.facility.servers.forEach((who, k) => who >= 0 && usedBefore.add(k));
      if (restroom.cleaning && restroom.facility.users > 0) cleaningWhileUsed.push(`${restroom.facility.users} in stalls at step ${step}`);
      if (restroom.cleaning && janitor >= 0) {
        const near = ([x, y]: number[]): boolean => Math.hypot(people.x[janitor] - x, people.y[janitor] - y) < 0.05;
        doorAt.forEach((p, k) => near(p) && cleanedAtPoint.add(`door ${k}`));
        basinAt.forEach((p, k) => near(p) && cleanedAtPoint.add(`basin ${k}`));
      }
      // The janitor waits for the stalls to empty where nobody waits for one.
      if (restroom.janitor >= 0 && janitor >= 0) {
        for (const [person, k] of restroom.waitingAt) {
          if (Math.hypot(people.x[janitor] - waitAt[k][0], people.y[janitor] - waitAt[k][1]) < 0.3 && Math.hypot(people.x[person] - waitAt[k][0], people.y[person] - waitAt[k][1]) < 0.3) onSomeonesPlace.push(`on ${person}'s place at step ${step}`);
        }
      }
      if (!restroom.facility.open) {
        closedSeen = true;
        // Nobody but those already in a stall is in one while it is closed.
        for (const id of comers) {
          if (!people.alive[id]) continue;
          stallAt.forEach(([x, y], k) => {
            if (Math.hypot(people.x[id] - x, people.y[id] - y) < 0.05 && restroom.facility.servers[k] !== id) intoStallWhileClosed.push(`${id} in stall ${k} at step ${step}`);
          });
        }
      }
      if (closedSeen && restroom.facility.open && cleanedAt < 0) cleanedAt = step;
      if (cleanedAt >= 0) restroom.facility.servers.forEach((who, k) => who >= 0 && usedAfter.add(k));
      if (cleanedAt >= 0 && comers.every((id) => !people.alive[id] || activity[id] !== restroom.place.id)) break;
    }
    expect(janitor).toBeGreaterThanOrEqual(0);
    expect(people.role[janitor]).toBe(ROLE.cleaner);
    expect(closedSeen).toBe(true);
    expect(cleanedAt).toBeGreaterThan(0);
    expect(cleaningWhileUsed.slice(0, 3)).toEqual([]);
    expect(onSomeonesPlace.slice(0, 3)).toEqual([]);
    expect(intoStallWhileClosed).toEqual([]);
    // Whoever comes in takes the first free stall from the doorway: the five together, the first five.
    expect([...usedBefore].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
    // Every stall that was used cleaned from its door, none of the others, and every basin.
    expect([...cleanedAtPoint].sort()).toEqual([...basinAt.map((_, k) => `basin ${k}`), ...[...usedBefore].map((k) => `door ${k}`)].sort());
    // Clean, it starts again: only those who came since count.
    expect(restroom.used.filter((used, k) => used && restroom.facility.servers[k] < 0 && !usedAfter.has(k))).toEqual([]);
    expect(restroom.uses).toBeLessThan(CONFIG.restrooms.cleanAfter);
    expect(restroom.janitor).toBe(-1);
  });

  it('gives those waiting when it opens again the free stalls, first come first served, and sees them in', () => {
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const activity = t['activityPlace'] as Int16Array;
    const restroom = [...restrooms.values()].filter((r) => r.place.floor === 2 && r.janitor < 0 && r.facility.open && !r.facility.users && !r.facility.line.length && r.stalls.length >= 2 && r.waits.length >= 2)[2];
    // Closed for cleaning, with two waiting by the way in who came before it closed.
    restroom.facility.close();
    const waiting = [0, 1].map((k) => {
      const [x, y] = people.pointAt(restroom.waits[k]);
      const id = people.add(ROLE.passenger, 2, x, y, 1.2, 0, 31 + k);
      activity[id] = restroom.place.id;
      expect(restroom.facility.arrive(id)).toBe(-1);
      restroom.waitingAt.set(id, k);
      people.setScript(id, [STEP.wait, CONFIG.restrooms.patience, STEP.notify, 15]);
      return id;
    });
    t['cleaned'](restroom);
    expect(restroom.facility.open).toBe(true);
    expect(restroom.facility.servers.slice(0, 2)).toEqual(waiting);
    expect(restroom.facility.line).toEqual([]);
    const stallAt = restroom.stalls.map((p) => people.pointAt(p));
    const inside = new Set<number>();
    for (let step = 0; step < 240 && inside.size < 2; step += 1) {
      s.step();
      waiting.forEach((id, k) => Math.hypot(people.x[id] - stallAt[k][0], people.y[id] - stallAt[k][1]) < 0.05 && inside.add(id));
    }
    expect([...inside].sort()).toEqual([...waiting].sort());
  });

  it('sends only a cleaner to clean it, though the list of cleaners has a passenger by a gone cleaner\'s id', () => {
    // The list of cleaners is brought up to date only every few seconds; one who has gone since may
    // have had their id given to a passenger, who must not be sent to clean.
    const t = sim().terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const restroom = [...restrooms.values()].filter((r) => r.place.floor === 2 && r.janitor < 0)[4];
    const passenger = people.add(ROLE.passenger, 2, restroom.place.x, restroom.place.y, 1.2, 0, 77);
    const cleaners = t['cleaners'] as number[];
    cleaners.unshift(passenger);
    t['sendJanitor'](restroom);
    cleaners.splice(cleaners.indexOf(passenger), 1);
    expect(restroom.janitor).not.toBe(passenger);
    expect(restroom.janitor).toBeGreaterThanOrEqual(0);
    expect(people.role[restroom.janitor]).toBe(ROLE.cleaner);
    t['cleaned'](restroom);
  });

  it('sends someone who finds it full on to the next restroom, once', () => {
    const s = sim();
    const t = s.terminals!;
    const people = t.people;
    const restrooms = t['restrooms'] as Map<number, Restroom>;
    const activity = t['activityPlace'] as Int16Array;
    const restroom = [...restrooms.values()].filter((r) => r.place.floor === 2 && r.janitor < 0 && r.facility.open)[3];
    // Every stall taken and every place to wait taken, by people who stay put.
    const holders: number[] = [];
    for (let k = 0; k < restroom.stalls.length + restroom.waits.length; k += 1) {
      const id = people.add(ROLE.passenger, 2, restroom.place.x, restroom.place.y, 1.2, 0, k);
      activity[id] = restroom.place.id;
      restroom.facility.arrive(id);
      people.setScript(id, [STEP.wait, 3000]);
      holders.push(id);
    }
    expect(restroom.facility.line.length).toBeGreaterThanOrEqual(restroom.waits.length);
    const id = people.add(ROLE.passenger, 2, restroom.place.x, restroom.place.y, 1.2, 0, 99);
    activity[id] = restroom.place.id;
    t['atRestroom'](id);
    expect(activity[id]).not.toBe(restroom.place.id);
    expect(activity[id]).toBeGreaterThanOrEqual(0);
    expect(restroom.facility.line).not.toContain(id);
    // Found full again where it was sent, it goes on its way rather than round the restrooms.
    const other = restrooms.get(activity[id])!;
    other.facility.close();
    t['atRestroom'](id);
    other.facility.reopen();
    expect(activity[id]).toBe(-1);
    for (const h of holders) restroom.facility.forget(h);
  });
});
