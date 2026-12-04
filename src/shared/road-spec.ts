// How wide a road is drawn and where its lanes lie, shared by the renderer (which paints the
// lanes) and the traffic simulation (which drives in them).

import type { RoadClass, RoadEdge } from './layout.ts';

/** A road higher than this, metres, is on a deck there; lower, it is laid on the ground. */
export const ELEVATED_FROM = 0.6;
/** How far above a deck's own height its running surface is laid, metres. */
export const DECK_LIFT = 0.12;

/**
 * How high a road's running surface is drawn where its line is `z` metres up: lifted onto its deck
 * where it is up, and where it is down not, so that the surface comes down to the ground where the
 * deck does. Between two points of the line it is drawn straight from the one to the other.
 */
export const surfaceHeight = (z: number): number => (z > ELEVATED_FROM ? z + DECK_LIFT : z);

export const LANE_WIDTH: Record<RoadClass, number> = {
  motorway: 3.7,
  motorway_link: 3.9,
  trunk: 3.6,
  primary: 3.5,
  secondary: 3.4,
  tertiary: 3.3,
  local: 3.2,
  service: 3,
  airside: 3,
};

export const SHOULDER: Record<RoadClass, number> = {
  motorway: 2.6,
  motorway_link: 1.6,
  trunk: 1.2,
  primary: 0.8,
  secondary: 0.6,
  tertiary: 0.5,
  local: 0.4,
  service: 0.3,
  airside: 0.3,
};

/**
 * How far from a node, metres, a lane's line is brought across to where the lane carries on, and
 * so how long the taper is of a road that is wider there than the one it meets.
 */
export const JOIN_REACH = 30;

/** Paved width of an edge: all lanes both ways plus both shoulders. */
export function roadWidth(e: Pick<RoadEdge, 'cls' | 'lanes' | 'back'>): number {
  return (e.lanes + e.back) * LANE_WIDTH[e.cls] + 2 * SHOULDER[e.cls];
}

/**
 * How far to the left and to the right of an edge's line its paved strip reaches at each of its
 * points: half its width, and less where it tapers towards an end (`RoadEdge.taper`), down to
 * nothing left of it at all. Null for an edge that is one width all the way.
 */
export function pavedSides(e: Pick<RoadEdge, 'pts' | 'cls' | 'lanes' | 'back' | 'taper'>): { lefts: number[]; rights: number[] } | null {
  const taper = e.taper;
  if (!taper) return null;
  const half = roadWidth(e) / 2;
  const n = e.pts.length / 3;
  const along = [0];
  for (let k = 1; k < n; k += 1) along.push(along[k - 1] + Math.hypot(e.pts[k * 3] - e.pts[k * 3 - 3], e.pts[k * 3 + 1] - e.pts[k * 3 - 2]));
  const length = along[n - 1];
  const reach = Math.min(JOIN_REACH, length) || 1;
  const lefts: number[] = [];
  const rights: number[] = [];
  for (let k = 0; k < n; k += 1) {
    const start = Math.max(0, 1 - along[k] / reach);
    const end = Math.max(0, 1 - (length - along[k]) / reach);
    const left = half - taper[0] * start - taper[2] * end;
    const right = half - taper[1] * start - taper[3] * end;
    // Drawn in from both sides by more than its width, there is nothing of it: its edges meet.
    const over = Math.max(0, -(left + right) / 2);
    lefts.push(left + over);
    rights.push(right + over);
  }
  return { lefts, rights };
}

/**
 * Sideways offset of a lane's centre from the edge's centreline, positive to the right of the
 * direction of travel. `lane` counts from the left of that direction; `own` and `opposing` are
 * the lane counts in the direction of travel and against it.
 */
export function laneOffset(cls: RoadClass, own: number, opposing: number, lane: number): number {
  return ((opposing - own) / 2 + lane + 0.5) * LANE_WIDTH[cls];
}
