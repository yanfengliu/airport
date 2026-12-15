// Project each luminaire onto the paving actually drawn, including the non-planar
// intersection patches. A flat ribbon crosses the surface every time the grade changes.
import type * as THREE from 'three';
import { boxFile, boxOf } from '../../shared/convex.ts';
import type { MeshBuilder, RGB } from '../builder.ts';
import type { CutAway } from './cut-away.ts';
import { pavementHeight, roadPavement } from './road-pavement.ts';
import type { RoadLamp } from './road-lamps.ts';

export { forEachRoadTriangle } from './road-pavement.ts';

const WARM: RGB = [0.091, 0.063, 0.035];
const HEIGHT_LIMIT = 4;
const ALONG = 34;
const ACROSS = 18;

function footprint(site: RoadLamp) {
  const dx = site.x - site.foot.x, dy = site.y - site.foot.y;
  const d = Math.hypot(dx, dy);
  const ax = dx / d, ay = dy / d;
  // A road optic spreads its light lengthwise. A high mast at an intersection
  // throws a wider, round pool towards the crossing lanes.
  const signal = site.mastTop !== undefined;
  const aim = signal ? 5 : 2.8, across = signal ? 32 : ACROSS, along = signal ? 32 : ALONG;
  const x = site.x + aim * ax, y = site.y + aim * ay;
  const ex = Math.hypot(across * ax, along * ay), ey = Math.hypot(across * ay, along * ax);
  return { ax, ay, x, y, across, along, box: [x - ex, y - ey, x + ex, y + ey], site };
}

interface Corner {
  x: number;
  y: number;
  h: number;
  u: number;
  v: number;
}

/** Keep even a very long survey strip local to its lamp. Interpolate on the original plane. */
function clip(points: Corner[], key: 'u' | 'v' | 'h', bound: number, sign: number): Corner[] {
  if (!points.length) return points;
  let a = points[points.length - 1];
  let inside = (a[key] - bound) * sign <= 0;
  const out: Corner[] = [];
  for (const b of points) {
    const keep = (b[key] - bound) * sign <= 0;
    if (keep !== inside) {
      const t = (bound - a[key]) / (b[key] - a[key]);
      out.push({
        x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, h: a.h + (b.h - a.h) * t,
        u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t,
      });
    }
    if (keep) out.push(b);
    a = b;
    inside = keep;
  }
  return out;
}

/** Return the lamp base level per new vertex so the light fades before reaching another deck. */
export function roadPools(builder: MeshBuilder, streets: THREE.Group, lamps: readonly RoadLamp[], cut?: CutAway): number[] {
  const pools = lamps.map(footprint);
  const nearby = boxFile(pools.map(p => p.box));
  const heights: number[] = [];
  for (const panel of roadPavement(streets, cut)) {
    const { ring, whole } = panel;
    const bounds = boxOf(ring);
    const candidates = nearby(bounds);
    if (!candidates.length) continue;
    const [x0, y0, x1, y1] = bounds;
    let low = Infinity, high = -Infinity;
    const points = [];
    for (let i = 0; i < ring.length; i += 2) {
      const x = ring[i], y = ring[i + 1], h = pavementHeight(panel, x, y);
      low = Math.min(low, h);
      high = Math.max(high, h);
      points.push({ x, y, h });
    }
    for (const k of candidates) {
      const { ax, ay, x, y, across, along, site, box } = pools[k];
      if (x1 < box[0] || x0 > box[2] || y1 < box[1] || y0 > box[3]) continue;
      const level = site.foot.h;
      if (high <= level - HEIGHT_LIMIT || low >= level + HEIGHT_LIMIT) continue;
      let face = points.map(q => {
        const dx = q.x - x, dy = q.y - y;
        return { x: q.x, y: q.y, h: q.h, u: (dx * ax + dy * ay) / across, v: (dy * ax - dx * ay) / along };
      });
      for (const key of ['u', 'v'] as const) for (const sign of [-1, 1]) {
        if (face.some(q => q[key] * sign > 1)) face = clip(face, key, sign, sign);
      }
      if (low < level - HEIGHT_LIMIT) face = clip(face, 'h', level - HEIGHT_LIMIT, -1);
      if (high > level + HEIGHT_LIMIT) face = clip(face, 'h', level + HEIGHT_LIMIT, 1);
      if (face.length < 3) continue;
      builder.mark = whole || site.cut ? 1 : 0;
      const at = builder.vertexCount;
      for (const q of face) {
        builder.vertex(q.x, q.y, q.h + 0.004, 0, 0, 1, WARM, (q.u + 1) / 2, (q.v + 1) / 2);
        heights.push(q.h - level);
      }
      for (let r = 2; r < face.length; r++) builder.tri(at, at + r - 1, at + r);
    }
  }
  builder.mark = 0;
  return heights;
}
