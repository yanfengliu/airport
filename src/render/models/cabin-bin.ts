// Bin coordinates are local to a seated bank. X runs towards the nose,
// +depth points from that aisle into the shelf, on either side.
import { Matrix4 } from 'three';
import type { Cabin, CabinSeat } from '../../shared/cabin.ts';
import type { Model } from './library.ts';

export const CEILING = 2.089;
export const SHELF = {
  front: 0.339, inside: 0.375, back: 0.948, floor: 1.705, hinge: 2.076, pitch: 0.239,
} as const;

export interface Locker {
  x: number;
  length: number;
  row: number;
  aisle: number;
  side: number;
  centre: boolean;
  seats: CabinSeat[];
}

export interface Bay {
  locker: Locker;
  x: number;
}

export interface Overheads {
  lockers: Locker[];
  bySeat: Map<CabinSeat, Bay>;
}

const cache = new WeakMap<Cabin, Overheads[]>();

/** A passenger reserves the same space all the way from boarding
 * until they take their case down. Airspace-style vertical stowage
 * fits one 23 cm thick roller per seat, even at the shortest pitch. */
export function overheads(c: Cabin, level: number): Overheads {
  let decks = cache.get(c);
  if (!decks) cache.set(c, decks = []);
  if (decks[level]) return decks[level];
  const lockers: Locker[] = [], bySeat = new Map<CabinSeat, Bay>();
  const { seats, aisles } = c.decks[level];
  for (const aisle of aisles) for (const side of [-1, 1]) {
    const centre = aisles.length > 1 && aisle * side < 0;
    const rows: Locker[] = [];
    for (const seat of seats) {
      if (seat.aisle !== aisle || (seat.y - aisle) * side <= 0) continue;
      let locker = rows.at(-1);
      if (!locker || locker.row !== seat.row) {
        locker = { x: seat.x + 0.325, length: seat.pitch, row: seat.row, aisle, side, centre, seats: [] };
        rows.push(locker);
        lockers.push(locker);
      }
      locker.seats.push(seat);
    }
    for (const [i, box] of rows.entries()) {
      const fore = i ? rows[i-1].x - box.x : 2 * (c.door - 0.54 - box.x);
      const aft = rows[i+1] ? box.x - rows[i+1].x : 2 * (box.x - c.aft - 0.6);
      box.length = Math.min(box.length, fore, aft) - 0.008;
      for (const [j, seat] of box.seats.entries()) {
        const x = box.x + (j - (box.seats.length - 1) / 2) * SHELF.pitch;
        bySeat.set(seat, { x, locker: box });
      }
    }
  }
  return decks[level] = { lockers, bySeat };
}

/** In the local frame of someone facing the shelf, X to their left,
 * Y up and Z into the bin. The suitcase rolls up on edge, wheels first.
 * Centre even an asymmetric shell, and keep its grip nearest the aisle. */
export function parkedCase(out: Matrix4, bag: Model, trail = -1): Matrix4 {
  const [x, y, z, width, length, depth] = bag.info.box;
  // Turn onto whichever edge was already towards the bin in the aisle.
  return out.set(0, 0, trail, -trail * (z + depth / 2),
    -trail, 0, 0, SHELF.floor + width / 2 + trail * (x + width / 2),
    0, -1, 0, SHELF.inside + y + length, 0, 0, 0, 1);
}
