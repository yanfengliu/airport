// Walls kept off the roads. A floor stops short of a road that runs through it, and glass stands
// along its edge there (src/shared/paving.ts, src/sim/terminal/roadside.ts); what stood on the
// floor that went does not hang over the road: a wall, a building's glass or a room's stops at
// that glass, exactly, and a wall under a road's deck is no taller than the room under the deck.

import { outsideConvex } from '../../shared/convex.ts';
import { DECK_THICKNESS, EDGE_GLASS, type Paving } from '../../shared/paving.ts';
import type { Wall } from './gallery-walls.ts';

/** How far from its line a wall reaches, metres: half the thickest of the boxes along it, and a little. */
export const WALL_REACH = 0.2;
/** How far along a wall the room over it is looked at, metres. */
const SAMPLE = 0.5;
/** Shorter than this a piece of wall is not drawn, metres. */
const SHORTEST = 0.01;

/**
 * The stretches of a wall standing on a floor `h` metres up that are clear of the roads: outside
 * every outline (`Paving.cuts`) of where its floor would be too near the paving, grown to where the
 * glass along the floor's edge stands. The wall itself when no road is near it.
 */
export function wallsClear(wall: Wall, h: number, paving: Paving): Wall[] {
  const [x0, y0, x1, y1] = wall;
  const cuts = paving.cuts(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1), h, h, EDGE_GLASS);
  if (!cuts.length) return [wall];
  const len = Math.hypot(x1 - x0, y1 - y0);
  return outsideConvex(x0, y0, x1, y1, cuts)
    .filter(([t0, t1]) => (t1 - t0) * len >= SHORTEST)
    .map(([t0, t1]): Wall => [x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0, x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1]);
}

/**
 * How tall a wall standing on a floor `h` metres up may be, at most `tall`: no higher than the
 * underside of a road's deck over any point along it.
 */
export function roomUnder(wall: Wall, h: number, tall: number, paving: Paving): number {
  const [x0, y0, x1, y1] = wall;
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / SAMPLE));
  let room = tall;
  for (let k = 0; k <= n; k += 1) room = Math.min(room, paving.above(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, h, WALL_REACH) - DECK_THICKNESS - h);
  return room;
}
