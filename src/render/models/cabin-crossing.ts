// Fit equipment between the seating zones. The locker above a row can
// reach further into the cross-aisle than the seat itself does.
import type { Cabin, CabinDeck } from '../../shared/cabin.ts';
import { CEILING, overheads } from './cabin-bin.ts';
import type { CabinParts } from './cabin-seats.ts';
import { cartBank } from './cabin-service.ts';

const PORCELAIN = 0xe2e7e4, TOE = 0x354657, EDGE = 0x8ea1aa;

export function crossingFittings(b: CabinParts, c: Cabin, deck: CabinDeck): void {
  if (!c.exits.length) return;
  const { lockers } = overheads(c, c.decks.indexOf(deck));
  for (const { x, width } of c.exits) {
    const fore = x + width / 2;
    const stop = Math.min(...lockers.filter(l => l.x > x).map(l => l.x - l.length / 2),
      ...deck.seats.filter(s => s.x > x).map(s => s.x - 0.44));
    // Leave half a metre from the aisle centre for a person and bag.
    // 470 mm of inserts and latches, a 40 mm back and clear of both edges.
    if (stop - fore >= 0.56 && deck.aisles[0] >= 1.21) {
      const back = fore + 0.490;
      b.block(back + 0.02, 0, CEILING / 2, 0.04, 1.42, CEILING, PORCELAIN, 0.012);
      b.block(back + 0.04, 0, 0.077, 0.008, 1.394, 0.154, TOE);
      b.block(back + 0.04, 0, 1.604, 0.008, 1.394, 0.014, EDGE);
      cartBank(b, back, 0, 1.42, CEILING, -1);
    }
  }
}
