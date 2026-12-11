// Cars on the roof of a multi-storey car park stand where its drawing has room for them. A car park
// drawn with the kit's model has that model's top deck, with its own painted stalls, stair core and
// lamps, so the stalls the cars are given are read here against the model itself and against each
// place the model is put: a car beside the lines instead of between them, through the stair core,
// or floating over a deck that is lower than the mapped height, is what this is for. A car park
// drawn from its mapped outline has a flat roof, and its stalls are held to that outline.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { placement } from '../src/render/models/library.ts';
import { KIT_DECK, KIT_GARAGE_BOX, KIT_OUT_MOST, ROOF_FULL, garageRoofs, kitRow } from '../src/render/static/garage-decks.ts';
import { KIT_BUILDINGS, kitBuildings, type KitPlacement } from '../src/render/static/kit-buildings.ts';
import { LINE_WIDTH, OUT_MOST, PARKED_MODELS, STALL, inPolygon, parkedCars, type ParkedCar, type ParkingLot } from '../src/shared/parking.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';
import { overlapping, rectangleAt } from './helpers/rectangles.ts';

const GARAGE = KIT_BUILDINGS.garage.id;
const models = loadModelsFromDisk(Object.values(KIT_BUILDINGS).map((k) => k.id));

/** A box on the deck in the model's own frame: x across its front, z from back to front. */
interface Box {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

const meet = (a: Box, b: Box, slack = 0): boolean => a.x0 < b.x1 - slack && a.x1 > b.x0 + slack && a.z0 < b.z1 - slack && a.z1 > b.z0 + slack;

/**
 * The kit car park's model, read as triangles: those lying in its top deck (the slab, and the paint
 * on it), and the box of each that stands on the deck up to the height of a van's roof.
 */
const deck = once(() => {
  const geometry = models.get(GARAGE)!.geometry;
  const p = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  const flat: { box: Box; at: [number, number][] }[] = [];
  const standing: Box[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const v = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const [xs, ys, zs] = [v.map((k) => p.getX(k)), v.map((k) => p.getY(k)), v.map((k) => p.getZ(k))];
    const box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
    if (ys.every((y) => Math.abs(y - KIT_DECK.height) < 0.03)) flat.push({ box, at: v.map((_, k) => [xs[k], zs[k]]) });
    else if (Math.max(...ys) > KIT_DECK.height + 0.15 && Math.min(...ys) < KIT_DECK.height + 2.5) standing.push(box);
  }
  // The lines painted across a row: long thin strips of the deck's plane, front row and back. And
  // the one along each row's open end, at the aisle: where it stops is where the row does.
  const lines = { front: new Set<number>(), back: new Set<number>() };
  const ends: number[] = [];
  const widths: number[] = [];
  const rowEnd = { front: -Infinity, back: -Infinity };
  for (const { box } of flat) {
    if (box.x1 - box.x0 <= 0.2 && box.z1 - box.z0 >= 3) {
      (box.z0 > 0 ? lines.front : lines.back).add(Math.round(((box.x0 + box.x1) / 2) * 100) / 100);
      widths.push(box.x1 - box.x0);
      ends.push(Math.min(Math.abs(box.z0), Math.abs(box.z1)), Math.max(Math.abs(box.z0), Math.abs(box.z1)));
    } else if (box.z1 - box.z0 <= 0.2 && box.x1 - box.x0 >= 10) {
      if (box.z0 > 0) rowEnd.front = Math.max(rowEnd.front, box.x1);
      else rowEnd.back = Math.max(rowEnd.back, box.x1);
    }
  }
  const sorted = (set: Set<number>): number[] => [...set].sort((a, b) => a - b);
  return { flat, standing, front: sorted(lines.front), back: sorted(lines.back), ends, widths, rowEnd };
});

/** Is a point of the deck's plane on the deck: in one of the triangles that lie in it? */
function onDeck(x: number, z: number): boolean {
  for (const { box, at } of deck().flat) {
    if (x < box.x0 || x > box.x1 || z < box.z0 || z > box.z1) continue;
    const side = (a: [number, number], b: [number, number]): number => (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
    const [d0, d1, d2] = [side(at[0], at[1]), side(at[1], at[2]), side(at[2], at[0])];
    if ((d0 >= 0 && d1 >= 0 && d2 >= 0) || (d0 <= 0 && d1 <= 0 && d2 <= 0)) return true;
  }
  return false;
}

/** A stretch of a row as a box on the deck, the front row (1) or the back (-1), from `into` metres out in the aisle to the parapet. */
const rowBox = (x0: number, x1: number, front: number, into = 0): Box => ({
  x0,
  x1,
  z0: front === 1 ? KIT_DECK.aisle - into : -KIT_DECK.parapet,
  z1: front === 1 ? KIT_DECK.parapet : -KIT_DECK.aisle + into,
});

describe('the kit car park\'s top deck', () => {
  const all = [...KIT_DECK.lines.map((x) => -x).reverse(), ...KIT_DECK.lines];

  it('is painted where the stalls are taken to be: the same lines across both rows, the front row stopping short of the stair core', () => {
    expect(models.get(GARAGE)!.info.box).toEqual([...KIT_GARAGE_BOX]);
    expect(deck().back).toEqual(all);
    expect(deck().front).toEqual(all.filter((x) => x < KIT_DECK.frontEnd));
    // Every line is as wide as a painted line is, and runs from the aisle to the parapet.
    expect(Math.min(...deck().widths)).toBeCloseTo(LINE_WIDTH, 3);
    expect(Math.max(...deck().widths)).toBeCloseTo(LINE_WIDTH, 3);
    expect(Math.min(...deck().ends)).toBeCloseTo(KIT_DECK.aisle, 2);
    expect(Math.max(...deck().ends)).toBeCloseTo(KIT_DECK.parapet, 2);
    expect(deck().ends.filter((z) => Math.abs(z - KIT_DECK.aisle) > 0.01 && Math.abs(z - KIT_DECK.parapet) > 0.01)).toEqual([]);
    // The line along the aisle runs the whole back row, and the front row as far as the stair core.
    expect(deck().rowEnd.front).toBeCloseTo(KIT_DECK.frontEnd, 2);
    expect(deck().rowEnd.back).toBeGreaterThan(all[all.length - 1]);
  });

  it('has sixteen stalls in the back row and fourteen in the front, each a car\'s width, side by side with no line through one', () => {
    for (const front of [true, false]) {
      const row = kitRow(front);
      expect(row.length).toBe(front ? 14 : 16);
      let edge = all[0];
      for (const stall of row) {
        expect(stall.x - stall.width / 2).toBeCloseTo(edge, 9);
        expect(stall.width).toBeGreaterThanOrEqual(2.3);
        expect(stall.width).toBeLessThanOrEqual(2.75);
        expect(deck().back.filter((x) => x > stall.x - stall.width / 2 + 0.01 && x < stall.x + stall.width / 2 - 0.01), `a line through the stall at ${stall.x}`).toEqual([]);
        edge = stall.x + stall.width / 2;
      }
      expect(edge).toBeCloseTo(front ? KIT_DECK.frontEnd : all[all.length - 1], 9);
    }
  });

  it('has deck under every stall and nothing standing in one, beside one or across the way into one, the stair core standing where the front row stops', () => {
    const wrong: string[] = [];
    for (const front of [1, -1]) {
      for (const stall of kitRow(front === 1)) {
        // The stall with a door's width either side and a metre of the aisle before it.
        const box = rowBox(stall.x - stall.width / 2 - 0.2, stall.x + stall.width / 2 + 0.2, front, 1);
        if (deck().standing.some((thing) => meet(thing, box, 0.05))) wrong.push(`something stands in the stall at ${stall.x}, row ${front}`);
        for (const u of [0.1, 0.5, 0.9]) {
          for (const w of [0.05, 0.5, 0.95]) {
            const [x, z] = [box.x0 + u * (box.x1 - box.x0), box.z0 + w * (box.z1 - box.z0)];
            if (!onDeck(x, z)) wrong.push(`no deck under the stall at ${stall.x}, row ${front}, at ${x.toFixed(2)}, ${z.toFixed(2)}`);
          }
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    // The rest of the front row is the stair core's: its wall stands across the way in, a step beyond the last stall.
    const beyond = rowBox(KIT_DECK.frontEnd, all[all.length - 1], 1, 1);
    const core = deck().standing.filter((thing) => meet(thing, beyond, 0.05));
    expect(core.length).toBeGreaterThan(0);
    expect(Math.min(...core.map((thing) => thing.x0)) - KIT_DECK.frontEnd).toBeGreaterThan(0.25);
    expect(Math.min(...core.map((thing) => thing.x0)) - KIT_DECK.frontEnd).toBeLessThan(0.6);
    // And the check can tell: there is no deck out past the parapet.
    expect(onDeck(0, KIT_DECK.parapet + 2)).toBe(false);
  });
});

const airport = once(() => {
  const layout = loadLayoutFromDisk();
  const kit = kitBuildings(layout, new Map([...models].map(([id, m]) => [id, m.info.box] as const)));
  const roofs = garageRoofs(layout, kit.placements, kit.replaced);
  const building = (lot: ParkingLot) => layout.buildings.buildings[-1 - lot.surface];
  const byLot = new Map<number, ParkedCar[]>();
  const cars = parkedCars(roofs);
  for (const car of cars) byLot.set(car.lot, [...(byLot.get(car.lot) ?? []), car]);
  return { layout, kit, roofs, building, cars, on: (lot: ParkingLot): ParkedCar[] => byLot.get(lot.surface) ?? [] };
});

const body = (car: ParkedCar): [number, number][] => rectangleAt(car, PARKED_MODELS[car.model].length, PARKED_MODELS[car.model].width);

describe('the roofs of the airport\'s car parks', () => {
  it('are car parks: the model\'s own stalls where one is drawn with the kit, stalls by rule over a mapped outline\'s flat roof', () => {
    const { layout, kit, roofs, building } = airport();
    const garages = layout.buildings.buildings.filter((b) => b.kind === 'garage');
    const area = (o: readonly number[]): number => {
      let a = 0;
      for (let i = 0, j = o.length - 2; i < o.length; j = i, i += 2) a += o[j] * o[i + 1] - o[i] * o[j + 1];
      return Math.abs(a / 2);
    };
    // Every one with room for a row has a roof with stalls.
    for (const b of garages) if (area(b.poly.outer) > 2000) expect(roofs.some((lot) => building(lot) === b), `${b.name ?? 'a car park'} of ${area(b.poly.outer).toFixed(0)} m²`).toBe(true);
    expect(new Set(roofs.map((lot) => lot.surface)).size).toBe(roofs.length);
    const wrong: string[] = [];
    let [modelled, ruled] = [0, 0];
    for (const lot of roofs) {
      const b = building(lot);
      const name = lot.name ?? `car park ${lot.surface}`;
      expect(b.kind, name).toBe('garage');
      expect(lot.surface, name).toBeLessThan(0);
      expect(lot.full, name).toEqual(ROOF_FULL);
      expect(lot.stalls.length, name).toBeGreaterThan(0);
      if (kit.replaced.has(b)) {
        modelled += 1;
        const modules = kit.placements.filter((p) => p.building === b);
        expect(lot.painted, name).toBe(true);
        // A back row of sixteen and a front row of fourteen to each module.
        expect(lot.stalls.length, name).toBe(30 * modules.length);
        // The deck is under the top of the stair core, which is what the mapped height is given to.
        expect(lot.h, name).toBeCloseTo((b.height * KIT_DECK.height) / models.get(GARAGE)!.info.box[4], 6);
        expect(lot.out, name).toBeGreaterThanOrEqual(OUT_MOST);
        expect(lot.out, name).toBeLessThanOrEqual(KIT_OUT_MOST);
        // A car stands out of a stall the model paints, into the aisle, as far as a stall of the
        // usual depth would hold it, from OUT_MOST to KIT_OUT_MOST: so no further out of a copy laid
        // deep than of one cut back across to lie within its outline, whichever copy is laid last.
        for (const p of modules) expect(lot.out!, `${name}: out past a copy of depth ${p.sz.toFixed(2)}`).toBeLessThanOrEqual(Math.max(OUT_MOST, Math.min(KIT_OUT_MOST, STALL.depth - (KIT_DECK.parapet - KIT_DECK.aisle) * p.sz)) + 1e-9);
      } else {
        ruled += 1;
        expect(lot.painted ?? false, name).toBe(false);
        expect(lot.out, name).toBeUndefined();
        expect(lot.h, name).toBe(b.height);
        expect(b.height, name).toBeGreaterThan(5);
        for (const stall of lot.stalls) {
          expect(stall.width ?? STALL.width).toBe(STALL.width);
          for (const [x, y] of rectangleAt(stall, STALL.depth, STALL.width)) if (!inPolygon(b.poly, x, y)) wrong.push(`${name}: a stall off the roof at ${x.toFixed(1)}, ${y.toFixed(1)}`);
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(modelled).toBeGreaterThanOrEqual(5);
    expect(ruled).toBeGreaterThanOrEqual(3);
  });

  it('hold cars that stand on the kit\'s deck where it is put, between the lines it paints, clear of all that stands on it', () => {
    const { kit, roofs, building, on } = airport();
    const [, , , wide, , long] = models.get(GARAGE)!.info.box;
    const wrong: string[] = [];
    let checked = 0;
    const at = new THREE.Vector3();
    for (const lot of roofs) {
      if (!lot.painted) continue;
      // Each module as it is drawn, and the way back from the ground into its own frame.
      const modules = kit.placements
        .filter((p: KitPlacement) => p.building === building(lot))
        .map((p) => {
          const drawn = placement(new THREE.Matrix4(), p.x, p.y, p.h, p.facing, p.sx, p.sy, p.sz);
          return { p, drawn, back: drawn.clone().invert() };
        });
      for (const car of on(lot)) {
        const where = `${lot.name ?? lot.surface} at ${car.x.toFixed(1)}, ${car.y.toFixed(1)}`;
        const module = modules.find(({ back }) => {
          at.set(car.x, car.h, -car.y).applyMatrix4(back);
          return Math.abs(at.x) <= wide / 2 && Math.abs(at.z) <= long / 2;
        });
        if (!module) {
          wrong.push(`${where}: on no module of its car park`);
          continue;
        }
        // Its wheels on the deck.
        const up = at.set(car.x, car.h, -car.y).applyMatrix4(module.back).y;
        if (Math.abs(up - KIT_DECK.height) > 1e-6) wrong.push(`${where}: ${(up - KIT_DECK.height).toFixed(2)} m off the deck`);
        // Its corners, in the model's frame.
        const corners = body(car).map(([x, y]) => {
          at.set(x, car.h, -y).applyMatrix4(module.back);
          return [at.x, at.z] as const;
        });
        const front = corners[0][1] > 0 ? 1 : -1;
        const lines = front === 1 ? deck().front : deck().back;
        const box = { x0: Math.min(...corners.map((c) => c[0])), x1: Math.max(...corners.map((c) => c[0])), z0: Math.min(...corners.map((c) => c[1])), z1: Math.max(...corners.map((c) => c[1])) };
        // Between two lines, on the paint of neither, and within the row.
        const half = LINE_WIDTH / 2 - 1e-9;
        if (lines.some((x) => box.x0 < x + half && box.x1 > x - half)) wrong.push(`${where}: on a painted line`);
        if (box.x0 < deck().back[0] || box.x1 > (front === 1 ? deck().rowEnd.front : deck().back[deck().back.length - 1])) wrong.push(`${where}: beyond the end of its row`);
        // In from the parapet, its other end no further out past the paint than the deck allows.
        const [inner, outer] = [Math.min(...corners.map((c) => c[1] * front)), Math.max(...corners.map((c) => c[1] * front))];
        if (outer > KIT_DECK.parapet - 0.1 / module.p.sz) wrong.push(`${where}: against the parapet`);
        if (inner < KIT_DECK.aisle - (lot.out! + 0.05) / module.p.sz) wrong.push(`${where}: ${((KIT_DECK.aisle - inner) * module.p.sz).toFixed(2)} m out in the aisle`);
        // Nothing that stands on the deck is in it, or within a door's width of its side.
        if (deck().standing.some((thing) => meet(thing, { ...box, x0: box.x0 - 0.2, x1: box.x1 + 0.2 }, 0.02))) wrong.push(`${where}: in or hard against something that stands on the deck`);
        checked += 1;
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(1000);
  });

  it('hold only cars that fit their stalls, each within its lines and no two touching, the same every time', () => {
    const { roofs, cars, on } = airport();
    const wrong: string[] = [];
    let [squeezed, short] = [0, 0];
    for (const lot of roofs) {
      const out = lot.out ?? OUT_MOST;
      const standing = on(lot);
      if (lot.stalls.length >= 100) {
        const full = standing.length / lot.stalls.length;
        if (full < ROOF_FULL[0] - 0.12 || full > ROOF_FULL[1] + 0.05) wrong.push(`${lot.name ?? lot.surface}: ${(100 * full).toFixed(0)}% full`);
      }
      for (const car of standing) {
        const stall = lot.stalls[car.stall];
        const [wide, deep] = [stall.width ?? STALL.width, stall.depth ?? STALL.depth];
        const sort = PARKED_MODELS[car.model];
        const where = `${lot.name ?? lot.surface} stall ${car.stall}`;
        if (sort.width > wide - 0.2 + 1e-9) wrong.push(`${where}: a ${sort.id} ${sort.width} m wide in a stall of ${wide.toFixed(2)} m`);
        if (wide < 2.2 && sort.width < 1.9) squeezed += 1;
        if (deep < 4.5 && sort.length < 4.5) short += 1;
        const [c, s] = [Math.cos(stall.heading), Math.sin(stall.heading)];
        for (const [x, y] of body(car)) {
          const ahead = (x - stall.x) * c + (y - stall.y) * s;
          const across = -(x - stall.x) * s + (y - stall.y) * c;
          if (Math.abs(across) > wide / 2 - LINE_WIDTH / 2 + 1e-9) wrong.push(`${where}: over its line by ${(Math.abs(across) - wide / 2).toFixed(3)}`);
          if (ahead > deep / 2 - 0.1) wrong.push(`${where}: over the far line`);
          if (ahead < -deep / 2 - out - 0.05) wrong.push(`${where}: ${(-ahead - deep / 2).toFixed(2)} m out in the aisle`);
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    // Decks fitted to a narrow or a shallow footprint are among them, and have their small cars.
    expect(squeezed).toBeGreaterThan(10);
    expect(short).toBeGreaterThan(30);
    expect(overlapping(cars.map(body), 0)).toBe(0);
    expect(parkedCars(roofs)).toEqual(cars);
  });
});
