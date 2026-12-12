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
 * The pieces of a wall standing on a floor whose height `heightAt` gives: broken where the floor
 * under it changes height, omitting runs with no floor (NaN), each
 * piece on the floor under it, clear of the roads (`wallsClear`), and no taller than `tall` nor
 * than the room under a road's deck over it (`roomUnder`).
 */
export function standing(wall: Wall, heightAt: (x: number, y: number) => number, tall: number, paving: Paving): Standing[] {
  const out: Standing[] = [];
  for (const { wall: piece, h } of byHeight(wall, heightAt)) {
    if (Number.isNaN(h)) continue;
    for (const w of wallsClear(piece, h, paving)) out.push({ wall: w, h, tall: Math.min(tall, roomUnder(w, h, tall, paving)) });
  }
  return out;
}

/** Along a wall, how far apart the height of the floor under it is looked at, metres; then found to `CUT_TOLERANCE` between two that differ. */
const CUT_SAMPLE = 0.5;
const CUT_TOLERANCE = 0.01;

/**
 * A wall broken where the height `heightAt` gives the floor under it changes, found to a
 * centimetre: each piece, and the height under it. Until 6 December the floor of the International
 * Terminal's departures level was drawn in half-metre squares where it changed height, and a wall
 * was broken where it crossed from one square to another.
 */
export function byHeight(wall: Wall, heightAt: (x: number, y: number) => number): { wall: Wall; h: number }[] {
  const [x0, y0, x1, y1] = wall;
  const length = Math.hypot(x1 - x0, y1 - y0);
  const x = (t: number): number => (t === 1 ? x1 : x0 + (x1 - x0) * t);
  const y = (t: number): number => (t === 1 ? y1 : y0 + (y1 - y0) * t);
  const at = (t: number): number => heightAt(x(t), y(t));
  const same = (a: number, b: number): boolean => a === b || (Number.isNaN(a) && Number.isNaN(b));
  const out: { wall: Wall; h: number }[] = [];
  const put = (from: number, to: number, h: number): void => {
    if ((to - from) * length > 1e-9) out.push({ wall: [x(from), y(from), x(to), y(to)], h });
  };
  const n = Math.max(1, Math.ceil(length / CUT_SAMPLE));
  let [from, h, before] = [0, at(0), 0];
  for (let k = 1; k <= n; k += 1) {
    const t = k / n;
    // Each change between the last look and this one, in turn: the first after `before` found by halving.
    while (!same(at(t), h)) {
      let [lo, hi] = [before, t];
      while ((hi - lo) * length > CUT_TOLERANCE) {
        const mid = (lo + hi) / 2;
        if (same(at(mid), h)) lo = mid;
        else hi = mid;
      }
      put(from, hi, h);
      [from, h, before] = [hi, at(hi), hi];
    }
    before = t;
  }
  put(from, 1, h);
  return out;
}
