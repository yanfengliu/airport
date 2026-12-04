// The glass along the edge of a floor where a road runs through it. The floor stops short of the
// road's paving (src/shared/paving.ts), and at its edge stands glass, as at the front of a
// building, on the line `EDGE_GLASS` clear of the paving: round the tops of the ramps that climb
// through the International Terminal's arrivals floor, along the airside roads across the
// domestic ground floors, and along the outer edge of the domestic departures roads where they run
// under the edge of their check-in floors. Walkers keep to their side of it (terminals.ts adds it
// to what they do not walk through), and it is drawn (src/render/static/interiors.ts).

import { boxesOverlap, boxFile, boxOf, insidePolygonRuns, unionSide } from '../../shared/convex.ts';
import type { IndoorFloor, IndoorWall } from '../../shared/layout.ts';
import { EDGE_GLASS, type Paving } from '../../shared/paving.ts';
import type { Outline } from '../behaviour/walking/grid.ts';

/** How finely the glass is looked along to see that its floor is there, metres. */
const SAMPLE = 0.5;

/** A level of the terminals, as the glass along its edges asks. */
export interface RoadsideLevel {
  floor: IndoorFloor;
  /** The outlines the level's floor is within. */
  outlines: readonly Outline[];
  /** The heights its floor is at, anywhere. */
  heights: readonly number[];
  /** The height of its floor at a point. */
  heightAt(x: number, y: number): number;
  /** Whether it has floor at a point, roads aside. */
  floorAt(x: number, y: number): boolean;
}

/** A piece of the glass along a floor's edge, and how high the floor it stands on is: it is drawn there. */
export interface RoadsideWall extends IndoorWall {
  h: number;
}

/** Where two of a level's outlines meet along a cut, a gap between them narrower than this is glazed over, metres: the slivers the map leaves between two buildings. */
const BRIDGE = 0.5;

/**
 * The glass along every edge each level's floor has where a road runs through it: each side of
 * each outline (`Paving.cuts`) of where its floor would be too near the paving, at each height the
 * floor is at, where it lies within the level's outlines, across any sliver between two of them,
 * and outside the other outlines, and where the level has floor at that height, one piece for each
 * stretch of it.
 */
export function roadsideGlass(paving: Paving, levels: readonly RoadsideLevel[]): RoadsideWall[] {
  const out: RoadsideWall[] = [];
  for (const level of levels) {
    const outlines = level.outlines.map((o) => ({ rings: [o.outer, ...(o.holes ?? [])], box: boxOf(o.outer) }));
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { box } of outlines) [x0, y0, x1, y1] = [Math.min(x0, box[0]), Math.min(y0, box[1]), Math.max(x1, box[2]), Math.max(y1, box[3])];
    for (const h of level.heights) {
      const cuts = paving.cuts(x0, y0, x1, y1, h, h, EDGE_GLASS);
      const boxes = cuts.map(boxOf);
      const near = boxFile(boxes);
      cuts.forEach((cut, c) => {
        // Only a cut that reaches into the level's outlines, and the other cuts it may meet.
        const within = outlines.filter((o) => boxesOverlap(o.box, boxes[c]));
        if (!within.length) return;
        const others = near(boxes[c]);
        const n = cut.length / 2;
        for (let i = 0; i < n; i += 1) {
          const j = (i + 1) % n;
          const [ax, ay, bx, by] = [cut[i * 2], cut[i * 2 + 1], cut[j * 2], cut[j * 2 + 1]];
          const len = Math.hypot(bx - ax, by - ay);
          if (len < 1e-6) continue;
          // Where the side is within the level's outlines, and the edge of all the cuts together.
          const side = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
          const inside = joined(within.filter((o) => boxesOverlap(o.box, side)).flatMap((o) => insidePolygonRuns(ax, ay, bx, by, o.rings)), BRIDGE / len);
          if (!inside.length) continue;
          const edge = unionSide(cuts, c, i, boxes, others);
          for (const [s0, s1] of inside) {
            for (const [e0, e1] of edge) {
              const [t0, t1] = [Math.max(s0, e0), Math.min(s1, e1)];
              if (t1 <= t0) continue;
              const [ux, uy, vx, vy] = [ax + (bx - ax) * t0, ay + (by - ay) * t0, ax + (bx - ax) * t1, ay + (by - ay) * t1];
              for (const piece of runs(ux, uy, vx, vy, (x, y) => level.heightAt(x, y) === h && level.floorAt(x, y))) out.push({ floor: level.floor, h, pts: piece });
            }
          }
        }
      });
    }
  }
  return out;
}

/** Stretches of a line, as shares of it from its start, sorted and made one where they overlap or less than `gap` lies between them. */
function joined(spans: readonly (readonly [number, number])[], gap: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [s0, s1] of [...spans].sort((p, q) => p[0] - q[0])) {
    const last = out[out.length - 1];
    if (last && s0 - last[1] < gap) last[1] = Math.max(last[1], s1);
    else out.push([s0, s1]);
  }
  return out;
}

/** The stretches of the line from (ax, ay) to (bx, by) along which every point looked at holds, each from the first point to the last. */
function runs(ax: number, ay: number, bx: number, by: number, holds: (x: number, y: number) => boolean): number[][] {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / SAMPLE));
  const ok = Array.from({ length: n + 1 }, (_, k) => holds(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n));
  const out: number[][] = [];
  for (let k = 0; k <= n;) {
    if (!ok[k]) {
      k += 1;
      continue;
    }
    const start = k;
    while (k + 1 <= n && ok[k + 1]) k += 1;
    if (k > start) out.push([ax + ((bx - ax) * start) / n, ay + ((by - ay) * start) / n, ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
    k += 1;
  }
  return out;
}
