// Fit equipment between the seating zones. The locker above a row can
// reach further into the cross-aisle than the seat itself does.
import type { Cabin, CabinDeck } from '../../shared/cabin.ts';
import { CEILING, overheads } from './cabin-bin.ts';
import type { CabinParts } from './cabin-seats.ts';
import { cartBank } from './cabin-service.ts';
import { rgb } from '../builder.ts';
import { placard } from './cabin-signs.ts';
import { attendantStation } from './cabin-attendant.ts';

const PORCELAIN = 0xe2e7e4, TOE = 0x354657, EDGE = 0x8ea1aa;

// 56 by 41 inches, from the joint airline and manufacturer presentation
// on lavatory accessibility, p. 5. Turn the door towards the crossing.
const WC = { width: 1.4224, depth: 1.0414 };

function lavatory(b: CabinParts, front: number, wall: number, side: number): void {
  const { width, depth } = WC;
  const y = side * (wall - width / 2), x = front - depth / 2;
  const edge = side * (wall - width);
  const dark = 0x344957, alloy = 0xbbc9cf, white = rgb(0xf6f4f2);
  const door = y - side * 0.135;
  const face = (v: number, h: number, thickness: number, w: number, height: number, colour: number, bevel = 0) =>
    b.block(front + thickness / 2 - 0.041, door + side * v, h, thickness, w, height, colour, bevel);
  // Stop the shell inside its toe and cap, leaving just one top face in plan.
  b.block(x - 0.019, y, (CEILING + 0.03) / 2, depth - 0.043, width, CEILING - 0.15, PORCELAIN, 0.037);
  b.block(x - 0.019, y, 0.076, depth - 0.034, width + 0.006, 0.152, TOE, 0.016);
  b.block(x, y, CEILING - 0.044, depth - 0.012, width + 0.004, 0.088, EDGE, 0.012);
  // Lit locator on the aisle return. The inset two-leaf door has a
  // seam, finger guards, vacant flag, kick plates and return-air grille.
  b.block(x, edge, 1.65, 0.183, 0.018, 0.117, dark, 0.008);
  placard(b, x, edge - side * 0.01, 1.65, 0, -side).words('WC', 0, 0.057, white);
  b.block(x, edge, 0.985, depth - 0.084, 0.008, 0.019, EDGE);
  face(0, 0.986, 0.010, 0.758, 1.938, dark, 0.005);
  for (const k of [-1, 1]) {
    face(k * 0.184, 0.985, 0.018, 0.357, 1.904, 0xc5d1d5, 0.008);
    face(k * 0.184, 0.112, 0.020, 0.341, 0.131, EDGE);
    face(k * 0.184, 0.348, 0.020, 0.258, 0.168, dark);
    for (let j = 0; j < 8; j++) face(k * 0.184, 0.278 + j * 0.02, 0.025, 0.25, 0.012, alloy);
    face(k * 0.069, 0.958, 0.023, 0.083, 0.272, dark, 0.012);
    face(k * 0.069, 0.979, 0.027, 0.064, 0.170, EDGE, 0.009);
    face(k * 0.069, 0.926, 0.037, 0.062, 0.033, PORCELAIN, 0.008);
  }
  face(-0.189, 1.545, 0.025, 0.187, 0.125, dark, 0.011);
  placard(b, front - 0.015, door - side * 0.189, 1.545, 1, 0).words('WC', 0, 0.053, white);
  face(0.262, 1.054, 0.025, 0.138, 0.105, dark, 0.012);
  face(0.262, 1.077, 0.028, 0.1, 0.021, 0x39b08c);
  face(0.283, 1.036, 0.039, 0.061, 0.028, alloy, 0.009);
}

export interface Crossing {
  x: number;
  width: number;
  /** Limits of the unglazed side lining, including the door. */
  fore: number;
  aft: number;
}

export function crossingFittings(b: CabinParts, c: Cabin, deck: CabinDeck): Crossing[] {
  if (!c.exits.length) return [];
  const { lockers } = overheads(c, c.decks.indexOf(deck));
  return c.exits.map(({ x, width }) => {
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
    const aft = x - width / 2;
    const start = Math.max(...lockers.filter(l => l.x < x).map(l => l.x + l.length / 2),
      ...deck.seats.filter(s => s.x < x).map(s => s.x + 0.44));
    const crossing = { x, width, fore, aft };
    if (aft - start >= WC.depth + 0.10 && deck.wall - deck.aisles[0] >= WC.width + 0.46) {
      for (const side of [-1, 1]) lavatory(b, aft - 0.023, deck.wall, side);
      crossing.aft -= WC.depth + 0.036;
      crossing.fore += attendantStation(b, fore, deck.wall, -1, stop - fore);
    } else {
      crossing.aft -= attendantStation(b, aft, deck.wall, 1, aft - start);
    }
    return crossing;
  });
}
