// Bin coordinates are local to a seated bank. X runs towards the nose,
// +depth points from that aisle into the shelf, on either side.
import type { Cabin, CabinSeat } from './cabin.ts';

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

/** Middle of the reserved slot, for tracking a bag behind a closed door.
 * A visible or moving bag supplies its exact mesh centre to the renderer. */
export function storagePoint(cabin: Cabin, seat: CabinSeat) {
  const { locker, x } = overheads(cabin, seat.deck).bySeat.get(seat)!;
  return {
    x,
    y: locker.aisle + locker.side * (SHELF.inside + SHELF.back) / 2,
    h: cabin.decks[seat.deck].floor + (SHELF.floor + SHELF.hinge) / 2,
  };
}
