import { Box3, Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { storagePoint } from '../src/shared/cabin-overheads.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { overheads, parkedCase, SHELF } from '../src/render/models/cabin-bin.ts';
import { seatSymbols } from '../src/render/models/cabin-signs.ts';
import { CHECKED_STYLES, personalStyle, travelModel } from '../src/render/models/luggage.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('identifies each seat once, in boarding order across its aisle, with a window at each outside edge', () => {
  for (const type of Object.values(AIRCRAFT)) {
    const c = cabinOf(type);
    for (const [level, deck] of c.decks.entries()) {
      const { lockers } = overheads(c, level);
      for (const row of new Set(deck.seats.map(s => s.row))) {
        const blocks = lockers.filter(b => b.row === row).sort((a, b) => a.aisle - b.aisle || a.side - b.side);
        const actual = blocks.flatMap(b => seatSymbols(b));
        const seats = deck.seats.filter(s => s.row === row).sort((a, b) => a.y - b.y);
        expect(actual).toEqual(['window', ...seats.map(s => s.label.slice(-1)), 'window']);
        for (const seat of seats) {
          const bank = blocks.find(b => b.aisle === seat.aisle && (seat.y - b.aisle) * b.side > 0)!;
          expect(seatSymbols(bank).map(letter => row + letter)).toContain(seat.label);
        }
      }
    }
  }
});

it('fits one upright roller at every seat without using the far aisle, next row or the entrance', () => {
  const models = loadModelsFromDisk(CHECKED_STYLES);
  const styles = new Set(Array.from({ length: 64 }, (_, i) => personalStyle(i)));
  const envelope = new Box3();
  for (const style of styles) {
    const bag = travelModel(models, style, -1)!;
    bag.geometry.computeBoundingBox();
    const box = bag.geometry.boundingBox!.clone();
    box.applyMatrix4(parkedCase(new Matrix4(), bag));
    expect(box.min.y).toBeCloseTo(SHELF.floor, 5);
    expect(box.min.z).toBeCloseTo(SHELF.inside, 5);
    envelope.union(box);
  }
  expect(styles.size).toBe(3);
  expect(envelope.max.y).toBeLessThan(SHELF.hinge - 0.018);
  expect(envelope.max.z).toBeLessThan(SHELF.back - 0.01);
  let n = 0;
  for (const type of Object.values(AIRCRAFT)) {
    const cabin = cabinOf(type);
    for (const [level, deck] of cabin.decks.entries()) {
      const { lockers, bySeat } = overheads(cabin, level);
      expect(bySeat.size).toBe(deck.seats.length);
      const end = new Map<number, number>();
      for (const box of lockers) {
        const { side, aisle, x, length } = box;
        const key = aisle + side * SHELF.front;
        expect(x + length / 2).toBeLessThanOrEqual((end.get(key) ?? (cabin.door - 0.535)) - 0.002);
        end.set(key, x - length / 2);
        expect(x - length / 2).toBeGreaterThan(cabin.aft + 0.58);
        const room = box.centre ? Math.abs(aisle) : deck.wall - side * aisle;
        expect(room).toBeGreaterThan(SHELF.back + 0.01);
        let prev = x - length / 2 + 0.011;
        for (const seat of box.seats) {
          const bay = bySeat.get(seat)!;
          expect(bay.locker).toBe(box);
          const centre = storagePoint(cabin, seat);
          expect(envelope.containsPoint(new Vector3(centre.x - bay.x,
            centre.h - deck.floor, (centre.y - aisle) * side))).toBe(true);
          expect(bay.x + envelope.min.x).toBeGreaterThan(prev);
          prev = bay.x + envelope.max.x;
          expect(prev).toBeLessThan(x + length / 2 - 0.011);
          n++;
        }
      }
    }
  }
  expect(n).toBe(Object.values(AIRCRAFT).reduce((n, type) => n + type.seats, 0));
});
