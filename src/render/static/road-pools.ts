// Project each luminaire onto the paving actually drawn, including the non-planar
// intersection patches. A flat ribbon crosses the surface every time the grade changes.
import * as THREE from 'three';
import { boxFile } from '../../shared/convex.ts';
import type { MeshBuilder, RGB } from '../builder.ts';
import { CUT_AWAY, type CutAway } from './cut-away.ts';
import type { RoadLamp } from './road-lamps.ts';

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

/** The actual asphalt triangles and the ones omitted in Arrivals. Painted and plain strips
 * carry roadOffset. Grade-separated junctions and surface intersection discs have their own mesh. */
export function forEachRoadTriangle(
  streets: THREE.Group,
  cut: CutAway | undefined,
  visit: (mesh: THREE.Mesh, p: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
    a: number, b: number, c: number, hidden: boolean) => void,
): void {
  for (const mesh of streets.children) {
    if (!(mesh instanceof THREE.Mesh) || mesh.name.endsWith(CUT_AWAY)) continue;
    const geometry: THREE.BufferGeometry = mesh.geometry;
    if (!geometry.hasAttribute('roadOffset') && mesh.name !== 'road-raised-junctions' && mesh.name !== 'road-junctions') continue;
    const p = geometry.getAttribute('position');
    const index = geometry.index!.array;
    const kept = cut?.twins.find(t => t.whole === mesh)?.cut.geometry.index!.array;
    // The cut-away twin draws a subsequence of the whole triangles in their original order.
    let j = 0;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i], b = index[i + 1], c = index[i + 2];
      const hidden = !!kept && (kept[j] !== a || kept[j + 1] !== b || kept[j + 2] !== c);
      if (kept && !hidden) j += 3;
      visit(mesh, p, a, b, c, hidden);
    }
  }
}

/** Return the lamp base level per new vertex so the light fades before reaching another deck. */
export function roadPools(builder: MeshBuilder, streets: THREE.Group, lamps: readonly RoadLamp[], cut?: CutAway): number[] {
  const pools = lamps.map(footprint);
  const nearby = boxFile(pools.map(p => p.box));
  const heights: number[] = [];
  forEachRoadTriangle(streets, cut, (_, p, a, b, c, hidden) => {
    const x0 = Math.min(p.getX(a), p.getX(b), p.getX(c)), x1 = Math.max(p.getX(a), p.getX(b), p.getX(c));
    const y0 = -Math.max(p.getZ(a), p.getZ(b), p.getZ(c)), y1 = -Math.min(p.getZ(a), p.getZ(b), p.getZ(c));
    const low = Math.min(p.getY(a), p.getY(b), p.getY(c)), high = Math.max(p.getY(a), p.getY(b), p.getY(c));
    for (const k of nearby([x0, y0, x1, y1])) {
      const { ax, ay, x, y, across, along, site, box } = pools[k];
      if (x1 < box[0] || x0 > box[2] || y1 < box[1] || y0 > box[3]) continue;
      const level = site.foot.h;
      if (high <= level - HEIGHT_LIMIT || low >= level + HEIGHT_LIMIT) continue;
      let face = [a, b, c].map(q => {
        const dx = p.getX(q) - x, dy = -p.getZ(q) - y;
        return { x: p.getX(q), y: -p.getZ(q), h: p.getY(q), u: (dx * ax + dy * ay) / across, v: (dy * ax - dx * ay) / along };
      });
      for (const key of ['u', 'v'] as const) for (const sign of [-1, 1]) {
        if (face.some(q => q[key] * sign > 1)) face = clip(face, key, sign, sign);
      }
      if (low < level - HEIGHT_LIMIT) face = clip(face, 'h', level - HEIGHT_LIMIT, -1);
      if (high > level + HEIGHT_LIMIT) face = clip(face, 'h', level + HEIGHT_LIMIT, 1);
      if (face.length < 3) continue;
      builder.mark = hidden || site.cut ? 1 : 0;
      const at = builder.vertexCount;
      for (const q of face) {
        builder.vertex(q.x, q.y, q.h + 0.004, 0, 0, 1, WARM, (q.u + 1) / 2, (q.v + 1) / 2);
        heights.push(q.h - level);
      }
      for (let r = 2; r < face.length; r++) builder.tri(at, at + r - 1, at + r);
    }
  });
  builder.mark = 0;
  return heights;
}
