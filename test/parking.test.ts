// The car parks have cars in them, and every one stands where a car could: in a stall of its lot,
// with an aisle to it, clear of roads, buildings, aprons, grass islands and every other car. The
// lots were bare grey ground, 98 ha of it, and nothing said a car park should hold cars. First the
// layout of stalls on plain lots made for the purpose, where the answer can be counted by hand;
// then every mapped lot of the airport held to the same rules.

import { describe, expect, it } from 'vitest';
import type { PolygonData } from '../src/shared/layout.ts';
import type { Layout } from '../src/shared/layout.ts';
import { LINE_WIDTH, PARKED_MODELS, STALL, inPolygon, layOutStalls, parkedCars, parkingLots, rowDirection, stallLines, type Ground, type ParkedCar, type ParkingLot, type Stall } from '../src/shared/parking.ts';
import { roadWidth } from '../src/shared/road-spec.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';
import { overlapping, rectangleAt, type Corners } from './helpers/rectangles.ts';

const { width, depth, aisle } = STALL;

/** The corners of a stall, or of a car `length` by `across` standing at a stall's place. */
const corners = (s: { x: number; y: number; heading: number }, length: number = depth, across: number = width): Corners => rectangleAt(s, length, across);

const rectangle = (length: number, across: number, turn = 0, at: [number, number] = [0, 0]): PolygonData => {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return { outer: [[0, 0], [length, 0], [length, across], [0, across]].flatMap(([x, y]) => [at[0] + x * c - y * s, at[1] + x * s + y * c]) };
};

describe('stalls on a plain lot', () => {
  it('fill a rectangle with double rows along its long side, an aisle to every stall', () => {
    // 60 m by 36 m: room for four rows of 21 across two aisles (4 x 5.2 + 2 x 6.8 = 34.4 m).
    const lot = rectangle(60, 36);
    const stalls = layOutStalls(lot);
    expect(stalls.length).toBe(4 * 21);
    // Rows run along the long side, so every car faces across it, half one way and half the other.
    expect(rowDirection(lot.outer)).toBeCloseTo(0, 9);
    expect(stalls.filter((s) => Math.abs(Math.sin(s.heading) - 1) < 1e-9).length).toBe(42);
    expect(stalls.filter((s) => Math.abs(Math.sin(s.heading) + 1) < 1e-9).length).toBe(42);
    for (const s of stalls) {
      for (const [x, y] of corners(s)) expect(inPolygon(lot, x, y)).toBe(true);
      // Behind every stall, opposite the way the car faces, is the aisle it backs out into, on the lot.
      const behind = depth / 2 + aisle / 2;
      expect(inPolygon(lot, s.x - Math.cos(s.heading) * behind, s.y - Math.sin(s.heading) * behind)).toBe(true);
    }
    expect(overlapping(stalls.map((s) => corners(s)), 0.01)).toBe(0);
    // Two rows share each aisle: across it from a stall, 6.8 m of aisle and half of each stall away, is another.
    const across = stalls.filter((s) => stalls.some((t) => Math.hypot(t.x - (s.x - Math.cos(s.heading) * (depth + aisle)), t.y - (s.y - Math.sin(s.heading) * (depth + aisle))) < 0.01));
    expect(across.length).toBe(stalls.length);
  });

  it('lay out the same however the lot lies', () => {
    const straight = layOutStalls(rectangle(60, 36)).length;
    for (const turn of [0.3, 1.1, 2.0, 2.9]) {
      const lot = rectangle(60, 36, turn, [140, -75]);
      const stalls = layOutStalls(lot);
      expect(stalls.length, `turned ${turn}`).toBe(straight);
      for (const s of stalls) for (const [x, y] of corners(s)) expect(inPolygon(lot, x, y)).toBe(true);
    }
    // And along the long side whichever side that is.
    expect(Math.abs(Math.cos(rowDirection(rectangle(36, 60).outer)))).toBeLessThan(1e-9);
  });

  it('leave a cross aisle in a long row, and nothing too small to park in', () => {
    // 150 m of row: runs of 24 stalls with an aisle's width between them.
    const stalls = layOutStalls(rectangle(150, 18));
    const up = stalls.filter((s) => Math.sin(s.heading) > 0);
    const row = (up.length ? up : stalls).map((s) => s.x).sort((a, b) => a - b);
    const gaps = row.slice(1).map((x, i) => x - row[i]);
    expect(gaps.filter((g) => Math.abs(g - width) < 1e-6).length).toBeGreaterThan(40);
    expect(gaps.filter((g) => Math.abs(g - (width + aisle)) < 1e-6).length).toBeGreaterThanOrEqual(1);
    expect(gaps.every((g) => Math.abs(g - width) < 1e-6 || Math.abs(g - (width + aisle)) < 1e-6)).toBe(true);
    // A strip too narrow for a stall and an aisle has none; nor has a pocket handkerchief.
    expect(layOutStalls(rectangle(80, 9))).toEqual([]);
    expect(layOutStalls(rectangle(6, 5))).toEqual([]);
  });

  it('keep off a road through the lot, a building on it and a hole in it', () => {
    // A road 7 m wide along the lot's middle, as the map draws one through a few lots.
    const half = 3.5 + STALL.edge;
    const road: Ground = { solid: () => false, road: (_x, y) => Math.abs(y - 30) < half };
    const lot = rectangle(80, 60);
    const withRoad = layOutStalls(lot, road);
    expect(withRoad.length).toBeGreaterThan(60);
    for (const s of withRoad) for (const [, y] of corners(s)) expect(Math.abs(y - 30)).toBeGreaterThanOrEqual(half - 1e-9);
    // A building in one corner: no stall in it, and none whose aisle would run through it.
    const building: Ground = { solid: (x, y) => x > 50 && y > 30, road: () => false };
    const round = layOutStalls(lot, building);
    expect(round.length).toBeGreaterThan(60);
    expect(round.length).toBeLessThan(layOutStalls(lot).length);
    for (const s of round) {
      for (const [x, y] of corners(s)) expect(x > 50 && y > 30).toBe(false);
      const behind = depth / 2 + aisle / 2;
      expect(building.solid(s.x - Math.cos(s.heading) * behind, s.y - Math.sin(s.heading) * behind)).toBe(false);
    }
    // A hole in the outline is not lot.
    const holed: PolygonData = { outer: lot.outer, holes: [[20, 15, 60, 15, 60, 45, 20, 45]] };
    for (const s of layOutStalls(holed)) for (const [x, y] of corners(s)) expect(x > 20 && x < 60 && y > 15 && y < 45).toBe(false);
  });
});

/** A lot of nothing but its outline and stalls, with where people walk to from it. */
const plainLot = (poly: PolygonData, doors: number[], surface = 1): ParkingLot => ({ surface, poly, stalls: layOutStalls(poly), doors });

/** The least distance from a point to any of a lot's doors. */
const walk = (lot: ParkingLot, x: number, y: number): number => {
  let least = Infinity;
  for (let i = 0; i < lot.doors.length; i += 2) least = Math.min(least, Math.hypot(lot.doors[i] - x, lot.doors[i + 1] - y));
  return least;
};

/** A car's corners. */
const body = (car: ParkedCar): [number, number][] => corners(car, PARKED_MODELS[car.model].length, PARKED_MODELS[car.model].width);

describe('the lines of a plain lot', () => {
  it('run down both sides of every stall, the one between two stalls painted once', () => {
    // Four rows of 21: 22 lines to a row.
    const lot = plainLot(rectangle(60, 36), [0, 0]);
    const lines = stallLines(lot);
    expect(lines.length / 4).toBe(4 * 22);
    for (let i = 0; i < lines.length; i += 4) expect(Math.hypot(lines[i + 2] - lines[i], lines[i + 3] - lines[i + 1])).toBeCloseTo(depth, 9);
    // Each stall has a line half its width to either side of its middle, as long as it is.
    for (const s of lot.stalls) {
      for (const side of [-1, 1]) {
        const [mx, my] = [s.x - (Math.sin(s.heading) * side * width) / 2, s.y + (Math.cos(s.heading) * side * width) / 2];
        let found = 0;
        for (let i = 0; i < lines.length; i += 4) if (Math.hypot((lines[i] + lines[i + 2]) / 2 - mx, (lines[i + 1] + lines[i + 3]) / 2 - my) < 1e-6) found += 1;
        expect(found).toBe(1);
      }
    }
    // The same however the lot lies, where two stalls' shared side is the same line only to within rounding.
    for (const turn of [0.3, 1.1, 2.0, 2.9]) expect(stallLines(plainLot(rectangle(60, 36, turn, [140, -75]), [0, 0])).length / 4, `turned ${turn}`).toBe(4 * 22);
  });
});

describe('the cars on a plain lot', () => {
  // 200 m by 120 m, some 1,700 stalls, with the way out at one corner.
  const big = rectangle(200, 120);

  it('fill it from where people walk to, thinning out over a ragged edge to a few far off', () => {
    let fullest = 0;
    let emptiest = 1;
    const nearEnd = { stalls: 0, empty: 0 };
    const farEnd = { stalls: 0, taken: 0 };
    for (let surface = 1; surface <= 12; surface += 1) {
      const lot = plainLot(big, [0, 0], surface);
      const cars = parkedCars([lot]);
      const taken = new Set(cars.map((c) => c.stall));
      const byWalk = lot.stalls.map((s, index) => ({ index, walk: walk(lot, s.x, s.y) })).sort((a, b) => a.walk - b.walk);
      const share = (from: number, to: number): number => {
        const part = byWalk.slice(Math.floor(from * byWalk.length), Math.floor(to * byWalk.length));
        return part.filter((s) => taken.has(s.index)).length / part.length;
      };
      const full = cars.length / lot.stalls.length;
      fullest = Math.max(fullest, full);
      emptiest = Math.min(emptiest, full);
      // The nearest fifth all but full, those who have just left apart; the farthest twentieth all but empty.
      expect(share(0, 0.2), `lot ${surface}, ${Math.round(full * 100)}% full: the near end`).toBeGreaterThan(0.86);
      expect(share(0.95, 1), `lot ${surface}, ${Math.round(full * 100)}% full: the far end`).toBeLessThan(0.3);
      // And between them it thins out: each fifth no fuller than the one before, give or take.
      const fifths = [0, 1, 2, 3, 4].map((k) => share(k / 5, (k + 1) / 5));
      for (let k = 1; k < 5; k += 1) expect(fifths[k], `lot ${surface}: fifth ${k}`).toBeLessThan(fifths[k - 1] + 0.08);
      const tenth = Math.floor(byWalk.length / 10);
      nearEnd.stalls += tenth;
      nearEnd.empty += tenth * (1 - share(0, 0.1));
      // Where the cars stop well short of the far end, what stands there is the few who park far off.
      if (full < 0.65) {
        farEnd.stalls += tenth;
        farEnd.taken += tenth * share(0.9, 1);
      }
    }
    // Among the nearest there are the gaps of those who have just left; at the far end a few cars, and no more.
    expect(nearEnd.empty / nearEnd.stalls).toBeGreaterThan(0.02);
    expect(nearEnd.empty / nearEnd.stalls).toBeLessThan(0.1);
    expect(farEnd.stalls).toBeGreaterThan(300);
    expect(farEnd.taken / farEnd.stalls).toBeGreaterThan(0.015);
    expect(farEnd.taken / farEnd.stalls).toBeLessThan(0.1);
    // Lots differ in how full they are.
    expect(fullest - emptiest).toBeGreaterThan(0.25);
    expect(fullest).toBeLessThan(0.95);
    expect(emptiest).toBeGreaterThan(0.35);
  });

  it('stand each in its own stall, within its lines, an end no more than a step out in the aisle', () => {
    const lot = plainLot(big, [0, 0]);
    const cars = parkedCars([lot]);
    expect(new Set(cars.map((c) => c.stall)).size).toBe(cars.length);
    const wrong: string[] = [];
    let backed = 0;
    for (const car of cars) {
      const stall = lot.stalls[car.stall];
      const [c, s] = [Math.cos(stall.heading), Math.sin(stall.heading)];
      // Nose in or backed in, and near enough straight.
      const turned = Math.cos(car.heading - stall.heading);
      if (Math.abs(turned) < 0.999) wrong.push(`stall ${car.stall}: askew by ${Math.acos(Math.abs(turned)).toFixed(3)}`);
      if (turned < 0) backed += 1;
      for (const [x, y] of body(car)) {
        const ahead = (x - stall.x) * c + (y - stall.y) * s;
        const across = -(x - stall.x) * s + (y - stall.y) * c;
        if (Math.abs(across) > width / 2 - LINE_WIDTH / 2) wrong.push(`stall ${car.stall}: over its line by ${(Math.abs(across) - width / 2).toFixed(2)}`);
        if (ahead > depth / 2 - 0.1) wrong.push(`stall ${car.stall}: over the far line`);
        if (ahead < -depth / 2 - 0.35) wrong.push(`stall ${car.stall}: ${(-ahead - depth / 2).toFixed(2)} m out in the aisle`);
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(backed / cars.length).toBeGreaterThan(0.1);
    expect(backed / cars.length).toBeLessThan(0.25);
  });
});

describe('a lot beside a building', () => {
  it('fills from the building\'s side, and a lot with none near from the side nearest the terminals', () => {
    // A lot 120 m by 60 m with a hangar along its north side, and a terminal far to the east.
    const hangar = { kind: 'hangar', poly: rectangle(100, 40, 0, [10, 70]) };
    const shed = { kind: 'yes', poly: rectangle(8, 6, 0, [-12, 10]) };
    const terminal = { minHeight: 0, poly: rectangle(100, 100, 0, [2000, 0]) };
    const make = (buildings: object[]): ParkingLot[] => parkingLots({
      land: { surfaces: [{ kind: 'parking', poly: rectangle(120, 60) }] },
      roads: { edges: [] },
      buildings: { buildings, boxes: [] },
      terminals: { buildings: [terminal] },
      airfield: { edges: [], aprons: [] },
    } as unknown as Layout);
    const meanY = (cars: ParkedCar[]): number => cars.reduce((sum, c) => sum + c.y, 0) / cars.length;
    const meanX = (cars: ParkedCar[]): number => cars.reduce((sum, c) => sum + c.x, 0) / cars.length;
    // With the hangar: its wall is where people walk to (a shed too small to be going to is not), and the cars are up at that side.
    const [beside] = make([shed, hangar]);
    expect(beside.stalls.length).toBeGreaterThan(150);
    expect(beside.doors.length / 2).toBeGreaterThan(40);
    for (let i = 0; i < beside.doors.length; i += 2) expect(beside.doors[i + 1]).toBeGreaterThanOrEqual(70);
    const stallsY = beside.stalls.reduce((sum, s) => sum + s.y, 0) / beside.stalls.length;
    expect(meanY(parkedCars([beside]))).toBeGreaterThan(stallsY + 2);
    // Without: one place, the stall nearest the terminals, and the cars are over at that end.
    const [alone] = make([shed]);
    expect(alone.doors.length).toBe(2);
    expect(alone.doors[0]).toBeGreaterThan(110);
    const stallsX = alone.stalls.reduce((sum, s) => sum + s.x, 0) / alone.stalls.length;
    expect(meanX(parkedCars([alone]))).toBeGreaterThan(stallsX + 4);
  });
});

describe('the airport\'s car parks', () => {
  const layout = loadLayoutFromDisk();
  const lots = once((): ParkingLot[] => parkingLots(layout));
  const area = (ring: readonly number[]): number => {
    let a = 0;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) a += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
    return Math.abs(a / 2);
  };

  it('have stalls in every lot big enough for a row, about one to each 25 to 45 m² of the lots', () => {
    const all = lots();
    expect(all.length).toBe(layout.land.surfaces.filter((s) => s.kind === 'parking').length);
    const stalls = all.reduce((sum, lot) => sum + lot.stalls.length, 0);
    const ground = all.reduce((sum, lot) => sum + area(lot.poly.outer), 0);
    expect(ground / stalls).toBeGreaterThan(25);
    expect(ground / stalls).toBeLessThan(45);
    // Half a hectare is room for a hundred cars: none that size is left bare, unless something else covers it.
    for (const lot of all) {
      if (area(lot.poly.outer) < 5000) continue;
      expect(lot.stalls.length, `lot ${lot.surface} ${lot.name ?? ''}`).toBeGreaterThan(area(lot.poly.outer) / 150);
    }
  });

  it('keep every stall on its lot and off every road, building, apron and patch drawn over the lot', () => {
    const surfaces = layout.land.surfaces;
    const solid: PolygonData[] = [...layout.buildings.buildings.filter((b) => b.kind !== 'roof' && !(b.minHeight && b.minHeight > 2.5)).map((b) => b.poly), ...layout.airfield.aprons.map((a) => a.poly)];
    const roads = layout.roads.edges.filter((e) => !e.bridge && !e.tunnel);
    const wrong: string[] = [];
    let checked = 0;
    for (const lot of lots()) {
      const p = lot.poly.outer;
      const box = [Math.min(...p.filter((_, i) => i % 2 === 0)), Math.min(...p.filter((_, i) => i % 2 === 1)), Math.max(...p.filter((_, i) => i % 2 === 0)), Math.max(...p.filter((_, i) => i % 2 === 1))];
      const touches = (ring: readonly number[]): boolean => {
        let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < ring.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, ring[i]), Math.min(y0, ring[i + 1]), Math.max(x1, ring[i]), Math.max(y1, ring[i + 1])];
        return x0 < box[2] + 10 && x1 > box[0] - 10 && y0 < box[3] + 10 && y1 > box[1] - 10;
      };
      const inTheWay = [...solid.filter((poly) => touches(poly.outer)), ...surfaces.slice(lot.surface + 1).filter((s) => touches(s.poly.outer)).map((s) => s.poly)];
      // Road pieces near the lot: two ends and half the paved width.
      const near: [number, number, number, number, number][] = [];
      for (const e of roads) {
        for (let k = 0; k + 5 < e.pts.length; k += 3) {
          const piece: [number, number, number, number, number] = [e.pts[k], e.pts[k + 1], e.pts[k + 3], e.pts[k + 4], roadWidth(e) / 2];
          if (touches(piece.slice(0, 4))) near.push(piece);
        }
      }
      for (const s of lot.stalls) {
        const shape: [number, number][] = [...corners(s), [s.x, s.y]];
        for (const [x, y] of shape) {
          const where = `lot ${lot.surface} at ${x.toFixed(1)}, ${y.toFixed(1)}`;
          if (!inPolygon(lot.poly, x, y)) wrong.push(`${where}: off its lot`);
          if (inTheWay.some((poly) => inPolygon(poly, x, y))) wrong.push(`${where}: in something that stands on the lot`);
          for (const [ax, ay, bx, by, half] of near) {
            const [dx, dy] = [bx - ax, by - ay];
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
            if (Math.hypot(x - ax - t * dx, y - ay - t * dy) < half) wrong.push(`${where}: on a road`);
          }
        }
        checked += 1;
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(20_000);
  });

  it('have no two stalls on the same ground, in one lot or in two that overlap', () => {
    const shapes = lots().flatMap((lot) => lot.stalls.map((s: Stall) => corners(s)));
    expect(overlapping(shapes, 0.05)).toBe(0);
  });

  it('are half to most of the way full of cars of ordinary sorts and colours, no two touching, the same every time', () => {
    const cars = parkedCars(lots());
    const stalls = lots().reduce((sum, lot) => sum + lot.stalls.length, 0);
    expect(cars.length / stalls).toBeGreaterThan(0.5);
    expect(cars.length / stalls).toBeLessThan(0.85);
    const share = (kind: string): number => cars.filter((c) => PARKED_MODELS[c.model].kind === kind).length / cars.length;
    expect(share('car')).toBeGreaterThan(0.45);
    expect(share('suv')).toBeGreaterThan(0.25);
    expect(share('van')).toBeGreaterThan(0.05);
    expect(share('van')).toBeLessThan(0.2);
    // Every sort of car there is a model of, each about its share.
    PARKED_MODELS.forEach((sort, model) => expect(cars.filter((c) => c.model === model).length / cars.length, sort.id).toBeCloseTo(sort.share, 1));
    expect(PARKED_MODELS.reduce((sum, sort) => sum + sort.share, 0)).toBeCloseTo(1, 9);
    // Most are white, grey, silver or black, as on the road.
    expect(new Set(cars.map((c) => c.colour)).size).toBeGreaterThanOrEqual(12);
    // A car is narrower and shorter than its stall, so none overlaps its neighbour even off-centre and askew.
    expect(overlapping(cars.map(body), 0)).toBe(0);
    // Not every lot equally full.
    const fullness = lots().filter((lot) => lot.stalls.length > 200).map((lot) => parkedCars([lot]).length / lot.stalls.length);
    expect(Math.max(...fullness) - Math.min(...fullness)).toBeGreaterThan(0.2);
    expect(parkedCars(lots())).toEqual(cars);
  });

  it('fill each from where people walk to: a building\'s wall for most, the side nearest the terminals for the rest', () => {
    const cars = parkedCars(lots());
    const byLot = new Map<number, ParkedCar[]>();
    for (const car of cars) byLot.set(car.lot, [...(byLot.get(car.lot) ?? []), car]);
    let walls = 0;
    const wrong: string[] = [];
    for (const lot of lots()) {
      if (!lot.stalls.length) continue;
      expect(lot.doors.length, `lot ${lot.surface}`).toBeGreaterThanOrEqual(2);
      if (lot.doors.length > 2) walls += 1;
      if (lot.stalls.length < 150) continue;
      // The cars are nearer the doors than the lot's stalls are, taken all together. Were the nearest stalls
      // taken and no others, they would be nearer by half the empty share of the lot's depth: here by half that or more.
      const parked = byLot.get(lot.surface) ?? [];
      const walks = lot.stalls.map((s) => walk(lot, s.x, s.y));
      const ofCars = parked.reduce((sum, c) => sum + walks[c.stall], 0) / parked.length;
      const ofStalls = walks.reduce((sum, w) => sum + w, 0) / walks.length;
      const deep = Math.max(...walks) - Math.min(...walks);
      const full = parked.length / lot.stalls.length;
      if (ofStalls - ofCars < 0.25 * (1 - full) * deep) wrong.push(`lot ${lot.surface}, ${Math.round(full * 100)}% full, ${deep.toFixed(0)} m deep: cars ${ofCars.toFixed(1)} m from the doors, stalls ${ofStalls.toFixed(1)} m`);
    }
    expect(wrong).toEqual([]);
    // Most lots here belong to a building: a hangar, a hotel, a cargo shed.
    expect(walls).toBeGreaterThan(60);
  });

  it('paint a line between every two stalls and none through a car', () => {
    let lines = 0;
    let stalls = 0;
    const wrong: string[] = [];
    const cars = parkedCars(lots());
    const byLot = new Map<number, ParkedCar[]>();
    for (const car of cars) byLot.set(car.lot, [...(byLot.get(car.lot) ?? []), car]);
    for (const lot of lots()) {
      const painted = stallLines(lot);
      lines += painted.length / 4;
      stalls += lot.stalls.length;
      // More lines than stalls (a row of n has n + 1), fewer than two to a stall.
      if (lot.stalls.length && (painted.length / 4 <= lot.stalls.length || painted.length / 4 >= 2 * lot.stalls.length)) wrong.push(`lot ${lot.surface}: ${painted.length / 4} lines for ${lot.stalls.length} stalls`);
      for (const car of byLot.get(lot.surface) ?? []) {
        const stall = lot.stalls[car.stall];
        for (const [x, y] of body(car)) {
          const across = -(x - stall.x) * Math.sin(stall.heading) + (y - stall.y) * Math.cos(stall.heading);
          if (Math.abs(across) > width / 2 - LINE_WIDTH / 2) wrong.push(`lot ${lot.surface} stall ${car.stall}: a car on its line`);
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(lines / stalls).toBeGreaterThan(1.02);
    expect(lines / stalls).toBeLessThan(1.35);
  });
});
