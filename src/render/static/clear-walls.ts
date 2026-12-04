// Walls standing on the floors: on the floor under them, and off the roads. A floor is drawn at
// more than one height where a building's departures level is (split-floor.ts), and a wall across
// the line between two stands on each at its own height. A floor stops short of a road that runs
// through it, and glass stands along its edge there (src/shared/paving.ts,
// src/sim/terminal/roadside.ts); what stood on the floor that went does not hang over the road: a
// wall, a building's glass or a room's stops at that glass, exactly, and a wall under a road's
// deck is no taller than the room under the deck.

import { outsideConvex } from '../../shared/convex.ts';
import { EDGE_GLASS, type Paving } from '../../shared/paving.ts';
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
  for (let k = 0; k <= n; k += 1) room = Math.min(room, paving.underside(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, h, WALL_REACH) - h);
  return room;
}

/** A piece of a wall standing on a floor: where it stands, how high the floor under it is, and how tall it may stand there. */
export interface Standing {
  wall: Wall;
  /** How high the floor under it is, metres. */
  h: number;
  /** How tall it stands: as tall as asked, but no taller than the room under a road's deck over it. */
  tall: number;
}

/**
 * The pieces of a wall standing on a floor whose height `heightAt` gives, as the floor is drawn in
 * squares of `step` metres on whole multiples of it, each as high as `heightAt` the middle of the
 * square (split-floor.ts): broken where it crosses from one square to another of a different
 * height, each piece on the floor of the square it is in, clear of the roads (`wallsClear`), and no
 * taller than `tall` nor than the room under a road's deck over it (`roomUnder`).
 */
export function standing(wall: Wall, heightAt: (x: number, y: number) => number, tall: number, paving: Paving, step: number): Standing[] {
  const out: Standing[] = [];
  for (const { wall: piece, h } of byHeight(wall, heightAt, step)) {
    for (const w of wallsClear(piece, h, paving)) out.push({ wall: w, h, tall: Math.min(tall, roomUnder(w, h, tall, paving)) });
  }
  return out;
}

/**
 * A wall broken where it crosses from one square of `step` metres, laid on whole multiples of it,
 * to another the floor is at a different height in: each piece, and the height `heightAt` gives
 * the middle of its square.
 */
export function byHeight(wall: Wall, heightAt: (x: number, y: number) => number, step: number): { wall: Wall; h: number }[] {
  const [x0, y0, x1, y1] = wall;
  // Where it crosses the lines between the squares, as fractions along it.
  const ts = [0, 1];
  for (const [a, b] of [[x0, x1], [y0, y1]]) {
    if (b === a) continue;
    for (let k = Math.ceil(Math.min(a, b) / step); k * step < Math.max(a, b); k += 1) ts.push((k * step - a) / (b - a));
  }
  ts.sort((p, q) => p - q);
  const out: { wall: Wall; h: number }[] = [];
  for (let k = 1; k < ts.length; k += 1) {
    const [t0, t1] = [ts[k - 1], ts[k]];
    if (t1 - t0 < 1e-9) continue;
    const [mx, my] = [x0 + (x1 - x0) * ((t0 + t1) / 2), y0 + (y1 - y0) * ((t0 + t1) / 2)];
    const h = heightAt((Math.floor(mx / step) + 0.5) * step, (Math.floor(my / step) + 0.5) * step);
    const [ex, ey] = [x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1];
    const last = out[out.length - 1];
    if (last && last.h === h) [last.wall[2], last.wall[3]] = [ex, ey];
    else out.push({ wall: [x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0, ex, ey], h });
  }
  return out;
}
