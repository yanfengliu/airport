// A380 forward stair. Use one section of the aircraft for the steps, the
// floor cut and the motion. The top tread is flush with the upper landing.
import { CABIN_STAIRS as stair, type Cabin } from '../../shared/cabin.ts';
import { CabinParts } from './cabin-seats.ts';

const LINER = 0xcdd7dc, TRIM = 0x718490, RAIL = 0xafbcc0, EDGE = 0xead3a2;
const half = stair.half + 0.06;
const start = stair.start - 0.18;
const end = stair.start + stair.run;
const dx = stair.run / stair.steps, dh = stair.rise / stair.steps;
const strip = 0.955, thickness = 0.016;
/** Height at a fixed station. The strip thickness is normal to the slope. */
export const railTop = strip + thickness / 2 * Math.hypot(dx, dh) / dx;

/** The ceiling below and the floor above share the same opening. */
export function deckSlab(b: CabinParts, c: Cabin, outer: number, h: number, depth: number, colour: number,
  opening: boolean): void {
  const slab = (aft: number, fore: number, y: number, width: number) =>
    b.block((aft + fore) / 2, y, h, fore - aft, width, depth, colour);
  if (!opening) {
    slab(c.aft, c.fore, 0, outer * 2);
    return;
  }
  const lower = c.door - start, upper = c.door - end;
  slab(lower, c.fore, 0, outer * 2);
  slab(c.aft, upper, 0, outer * 2);
  for (const sign of [-1, 1]) slab(upper, lower, sign * (outer + half) / 2, outer - half);
}

export function forwardStair(c: Cabin, level: number): CabinParts {
  const b = new CabinParts();
  const foot = c.door - stair.start, top = foot - stair.run;
  const mid = (foot + top) / 2, h = -level * stair.rise;
  const span = Math.hypot(stair.run, stair.rise), lean = -Math.atan2(stair.rise, stair.run);
  // The spaces beneath the walkway and behind the last riser are closed.
  for (let i = 1; i <= stair.steps; i++) {
    const z = i * dh, len = i === stair.steps ? dx / 2 : dx;
    const edge = foot - (i - 0.5) * dx, x = edge - len / 2;
    b.block(x, 0, h + (z - 0.026) / 2, len, 2 * half, z - 0.026, LINER);
    b.block(x, 0, h + z - 0.013, len, 2 * half, 0.026, 0x344c61, 0.006);
    b.block(edge - 0.019, 0, h + z + 0.0005, 0.032, 2 * stair.half, 0.001, EDGE);
    for (const sign of [-1, 1]) {
      b.block(edge + 0.002, sign * 0.401, h + z - 0.08, 0.008, 0.116, 0.038, TRIM);
      b.block(edge + 0.006, sign * 0.401, h + z - 0.08, 0.006, 0.103, 0.026, 0xfff5cc);
    }
  }
  if (!level) {
    b.block(top - 0.67, 0, h + stair.rise / 2, 1.34, half * 2, stair.rise, LINER, 0.04);
    b.block(top - 0.67, 0, h + stair.rise + 0.001, 1.34, half * 2, 0.003, 0x344c61);
  } else {
    // Through the aperture the first tread meets the carpet on the main deck.
    b.block(foot + 0.69, 0, h - 0.04, 2.08, 2 * c.decks[0].wall, 0.08, 0x344c61);
    b.block(c.door + 0.76, 0, h + 1.05, 0.22, 2 * c.decks[0].wall, 2.10, LINER);
    for (const sign of [-1, 1]) {
      b.block(foot + 0.69, sign * c.decks[0].wall, h + 1.05, 2.08, 0.08, 2.10, LINER);
    }
  }
  for (const sign of [-1, 1]) {
    const y = sign * (half - 0.047);
    // Continuous skirt, mounting posts and the inner handrail.
    b.block(mid, y, h + stair.rise / 2 + 0.04, span, 0.057, 0.28, TRIM, 0.01, lean);
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      b.block(foot - t * stair.run, y, h + t * stair.rise + 0.535, 0.044, 0.044, 0.73, RAIL, 0.016);
    }
    b.block(mid, y, h + stair.rise / 2 + 0.508, span, 0.023, 0.046, RAIL, 0.011, lean);
    b.block(mid, y, h + stair.rise / 2 + 0.917, span + 0.024, 0.074, 0.065, 0x314458, 0.03, lean);
    b.block(mid, y, h + stair.rise / 2 + strip, span, 0.056, thickness, EDGE, thickness / 2, lean);
  }
  if (level) stairGuard(b, c, 0);
  return b;
}

function stairGuard(b: CabinParts, c: Cabin, h: number): void {
  const len = end - start, x = c.door - (end + start) / 2;
  for (const sign of [-1, 1]) {
    const y = sign * (half + 0.041);
    b.block(x, y, h + 0.478, len, 0.078, 0.956, LINER, 0.026);
    b.block(x, y, h + 0.984, len, 0.087, 0.061, 0x314458, 0.027);
    b.block(x, y, h + 1.015, len, 0.061, 0.012, EDGE, 0.006);
  }
  b.block(c.door - start + 0.033, 0, h + 0.48, 0.076, 2 * half + 0.16, 0.96, LINER, 0.03);
  b.block(c.door - start + 0.033, 0, h + 0.984, 0.09, 2 * half + 0.17, 0.061, 0x314458, 0.025);
}

/** From the lower vestibule the sightline ends at the upstairs bulkhead.
 * This continuation comes away with the lower ceiling in a cutaway. */
export function upperVestibule(b: CabinParts, c: Cabin): void {
  const { rise } = stair;
  stairGuard(b, c, rise);
  const back = c.door - end - stair.vestibule;
  const len = c.fore - back, mid = back + len / 2;
  const { wall, aisles } = c.decks[1];
  b.block(mid, 0, rise + 2.05, len, 2 * wall, 0.09, LINER);
  b.block(back, 0, rise + 0.93, 0.13, 2 * wall, 2.13, 0x374d66);
  b.block(back + 0.068, 0, rise + 1.61, 0.014, 2 * wall, 0.035, EDGE);
  b.block(back + 0.092, 0, rise + 0.52, 0.047, 1.25, 1.1, 0x526579, 0.018);
  b.block(c.fore, 0, rise + 0.93, 0.16, 2 * wall, 2.15, LINER);
  for (const sign of [-1, 1]) {
    b.block(mid, sign * wall, rise + 0.93, len, 0.16, 2.15, LINER);
    b.block(c.door - (end + start) / 2, sign * (half + 0.03), rise - 0.084, end - start, 0.06, 0.18, LINER);
  }
  for (const aisle of aisles) b.block(mid, aisle, rise + 1.995, len, 0.125, 0.024, 0xfff8df, 0.012);
}
