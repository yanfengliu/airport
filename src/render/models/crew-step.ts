import type { CabinSeat } from '../../shared/cabin.ts';
import type { CabinParts } from './cabin-seats.ts';

// Approximate dimensions in metres. The dark cassette bolts to the
// under-seat beam. Two nested runners slide with the ribbed tread.
export const TREAD = { x: .205, width: .18, depth: .108, rise: .237, rail: .188, runner: .074 } as const;
export type StepPosition = { home: number; back: number; x: number; edge: number };

// Merge static parts into the floor, preserving the seat instances.
export function stepMounts(b: CabinParts, seats: readonly CabinSeat[]) {
  const { width: w, depth: d, rise: h } = TREAD;
  for (const seat of seats) {
    if (Math.abs(seat.y-seat.aisle) - seat.width/2 > .3) continue;
    const side = Math.sign(seat.aisle-seat.y);
    const x = seat.x+TREAD.x, y = seat.y + side*(seat.width-d)/2;
    b.block(x-.065,y-side*.011,h+.049,w+.146,d-.018,.062,0x263545);
    b.block(x,y,h-.054,w+.02,d,.016,0x85929c);
    b.block(x,y-side*(d/2-.005),h-.014,w,.01,.046,0x101820);
    for (const end of [-1,1]) b.block(x+end*(w/2+.005),y,h-.014,.009,d,.07,0xb3bec7);
  }
}

// Move the inner sliders back under the seat before returning the
// carriage sideways. Retain at least 50 mm of bearing at either end.
export function guideDepth({ back, edge }: StepPosition) {
  return back + Math.max(0,edge)*.48;
}
