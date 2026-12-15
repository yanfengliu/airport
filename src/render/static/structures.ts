// Elevated structures shared by roads and rail: the deck that carries them and its piers.

import type { ParapetSuppression } from '../../shared/curb-decks.ts';
import { DECK_THICKNESS } from '../../shared/paving.ts';
import { BENT_BEAM_DEPTH, PIER_FROM, ROAD_PIER_SPACING, pierBeam, pierColumns, pierSpots, type Carried } from '../../shared/piers.ts';
import { MeshBuilder, box, shade, type RGB } from '../builder.ts';

export { DECK_THICKNESS, PIER_FROM };
/** A deck's parapet starts at this height and reaches its full height this much higher, metres. */
const PARAPET_FROM = 0.6;
const PARAPET_OVER = 1.5;
/** Length over which an elevated parapet tapers smoothly down to zero where a sidewalk or island meets it, metres. */
const PARAPET_RAMP = 2;

function parapetScale(s: number, intervals: readonly [number, number][]): number {
  let scale = 1;
  for (const [from, to] of intervals) {
    if (s >= from && s <= to) return 0;
    if (s > from - PARAPET_RAMP && s < from) scale = Math.min(scale, (from - s) / PARAPET_RAMP);
    else if (s > to && s < to + PARAPET_RAMP) scale = Math.min(scale, (s - to) / PARAPET_RAMP);
  }
  return scale;
}

/** Subdivide a 3D polyline so every parapet ramp boundary lands on an exact vertex. */
function withBreakpoints(pts: readonly number[], suppress: ParapetSuppression): { pts: number[]; cum: number[] } {
  const n = pts.length / 3;
  const origCum = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i += 1) {
    origCum[i] = origCum[i - 1] + Math.hypot(pts[i * 3] - pts[(i - 1) * 3], pts[i * 3 + 1] - pts[(i - 1) * 3 + 1]);
  }
  const total = origCum[n - 1];
  const stops: number[] = [...origCum];
  for (const intervals of [suppress.left, suppress.right]) {
    for (const [from, to] of intervals) {
      for (const s of [from - PARAPET_RAMP, from, to, to + PARAPET_RAMP]) {
        if (s > 0.05 && s < total - 0.05) stops.push(s);
      }
    }
  }
  stops.sort((a, b) => a - b);
  const cum: number[] = [stops[0]];
  for (let i = 1; i < stops.length; i += 1) {
    if (stops[i] - cum[cum.length - 1] > 0.05) cum.push(stops[i]);
  }
  const out = new Array<number>(cum.length * 3);
  let seg = 0;
  for (let k = 0; k < cum.length; k += 1) {
    const s = cum[k];
    while (seg < n - 2 && origCum[seg + 1] < s) seg += 1;
    const span = origCum[seg + 1] - origCum[seg];
    const t = span > 1e-9 ? Math.max(0, Math.min(1, (s - origCum[seg]) / span)) : 0;
    const i0 = seg * 3;
    const i1 = (seg + 1) * 3;
    out[k * 3] = pts[i0] + (pts[i1] - pts[i0]) * t;
    out[k * 3 + 1] = pts[i0 + 1] + (pts[i1 + 1] - pts[i0 + 1]) * t;
    out[k * 3 + 2] = pts[i0 + 2] + (pts[i1 + 2] - pts[i0 + 2]) * t;
  }
  return { pts: out, cum };
}

/**
 * Sides, underside and parapets of a deck following a polyline of (x, y, z) triples. The running
 * surface itself is drawn by the caller, at z plus a small lift. `marks` gives the mark of each
 * stretch from one of the points to the next (`MeshBuilder.mark`).
 */
export function deck(
  b: MeshBuilder,
  pts: readonly number[],
  width: number,
  c: RGB,
  parapet = 1.05,
  suppress?: ParapetSuppression,
  marks?: ArrayLike<number>,
): void {
  const hasSuppress = Boolean(suppress && (suppress.left.length || suppress.right.length));
  const sub = hasSuppress ? withBreakpoints(pts, suppress!) : null;
  const line = sub ? sub.pts : pts;
  const cum = sub ? sub.cum : null;
  const n = line.length / 3;
  const half = width / 2 + 0.25;
  const mark = b.mark;
  // The stretch of `pts` each stretch of the line drawn is part of, where the parapets' breaks have added points to it.
  const along: number[] = [0];
  if (marks && cum) for (let i = 1; i < pts.length / 3; i += 1) along.push(along[i - 1] + Math.hypot(pts[i * 3] - pts[i * 3 - 3], pts[i * 3 + 1] - pts[i * 3 - 2]));
  const stretchOf = (i: number): number => {
    if (!cum) return i - 1;
    const middle = (cum[i - 1] + cum[i]) / 2;
    let k = 0;
    while (k < along.length - 2 && along[k + 1] < middle) k += 1;
    return k;
  };
  let prev: number[] | null = null;
  for (let i = 0; i < n; i += 1) {
    const x = line[i * 3];
    const y = line[i * 3 + 1];
    const z = line[i * 3 + 2];
    const p = Math.max(0, i - 1);
    const q = Math.min(n - 1, i + 1);
    let tx = line[q * 3] - line[p * 3];
    let ty = line[q * 3 + 1] - line[p * 3 + 1];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    const lx = -ty;
    const ly = tx;
    // The parapet rises with the deck: none on a road at the ground's height, all of it from a couple of metres up.
    const rise = parapet * Math.max(0, Math.min(1, (z - PARAPET_FROM) / PARAPET_OVER));
    const s = cum ? cum[i] : 0;
    const leftScale = suppress ? parapetScale(s, suppress.left) : 1;
    const rightScale = suppress ? parapetScale(s, suppress.right) : 1;
    const topL = leftScale > 1e-4 ? z + rise * leftScale : z + 0.05;
    const topR = rightScale > 1e-4 ? z + rise * rightScale : z + 0.05;
    const inBotL = Math.min(topL, z + 0.1);
    const inBotR = Math.min(topR, z + 0.1);
    const bottom = z > PIER_FROM ? z - DECK_THICKNESS : Math.min(0, z - DECK_THICKNESS);
    const dark = shade(c, 0.7);
    const ring = [
      b.vertex(x + lx * half, y + ly * half, topL, lx, ly, 0, c),
      b.vertex(x + lx * half, y + ly * half, bottom, lx, ly, 0, c),
      b.vertex(x - lx * half, y - ly * half, topR, -lx, -ly, 0, c),
      b.vertex(x - lx * half, y - ly * half, bottom, -lx, -ly, 0, c),
      b.vertex(x + lx * half, y + ly * half, bottom, 0, 0, -1, dark),
      b.vertex(x - lx * half, y - ly * half, bottom, 0, 0, -1, dark),
      // Inside faces of the parapets, so the barrier reads from the roadway.
      b.vertex(x + lx * (half - 0.25), y + ly * (half - 0.25), topL, -lx, -ly, 0, c),
      b.vertex(x + lx * (half - 0.25), y + ly * (half - 0.25), inBotL, -lx, -ly, 0, c),
      b.vertex(x - lx * (half - 0.25), y - ly * (half - 0.25), topR, lx, ly, 0, c),
      b.vertex(x - lx * (half - 0.25), y - ly * (half - 0.25), inBotR, lx, ly, 0, c),
    ];
    if (prev) {
      if (marks) b.mark = marks[stretchOf(i)];
      // Each quad is wound counter-clockwise as seen from the side its normal points to.
      b.quad(ring[1], prev[1], prev[0], ring[0]);
      b.quad(prev[3], ring[3], ring[2], prev[2]);
      b.quad(prev[4], ring[4], ring[5], prev[5]);
      b.quad(prev[7], ring[7], ring[6], prev[6]);
      b.quad(ring[9], prev[9], prev[8], ring[8]);
    }
    prev = ring;
  }
  b.mark = mark;
}

/**
 * Columns under a deck, one bent every `spacing` metres wherever it is high enough to need them,
 * and not where `carried` says a building carries the deck instead: where the walkers go round
 * them too (src/shared/piers.ts). A bent takes the mark of the stretch of `marks` it stands under,
 * going with the deck it holds.
 */
export function piers(
  b: MeshBuilder,
  pts: readonly number[],
  width: number,
  c: RGB,
  spacing = ROAD_PIER_SPACING,
  carried: Carried = () => false,
  marks?: ArrayLike<number>,
  beams: MeshBuilder = b,
): void {
  const mark = b.mark;
  const beamMark = beams.mark;
  for (const spot of pierSpots(pts, width, spacing, carried)) {
    if (marks) b.mark = marks[spot.segment];
    for (const column of pierColumns(spot, width)) box(b, column.x, column.y, 0, column.top, column.halfAlong, column.halfAcross, column.heading, c, c);
    // A bent's beam across its deck, between and beyond its columns.
    const beam = pierBeam(spot, width);
    if (beam) {
      beams.mark = b.mark;
      const bottom = beam.top - BENT_BEAM_DEPTH;
      box(beams, beam.x, beam.y, bottom, beam.top, beam.halfAlong, beam.halfAcross, beam.heading, c, c);
      // A box normally stands on the ground. Here the driver sees its underside.
      const u = Math.cos(beam.heading), v = Math.sin(beam.heading), dark = shade(c, 0.7);
      const corner = (a: number, d: number) => beams.vertex(beam.x + u * a - v * d, beam.y + v * a + u * d, bottom, 0, 0, -1, dark);
      const a = beam.halfAlong, d = beam.halfAcross;
      beams.quad(corner(-a, -d), corner(-a, d), corner(a, d), corner(a, -d));
      beams.mark = beamMark;
    }
    b.mark = mark;
  }
}
