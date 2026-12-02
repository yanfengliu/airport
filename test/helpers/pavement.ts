// The road surface as it is drawn, for asking whether something stands on it: the same strips and
// junction discs the renderer lays (src/render/static/roads.ts), kept as triangles on the ground.

import type { Roads } from '../../src/shared/layout.ts';
import { MeshBuilder, disc, ribbon } from '../../src/render/builder.ts';
import { junctionDiscs, roadWidth } from '../../src/render/static/roads.ts';
import { pavedSides } from '../../src/shared/road-spec.ts';

/** How far a point is from the nearest drawn road surface, metres: nothing where it is on one. */
export type Pavement = (x: number, y: number) => number;

export function pavementOf(roads: Roads): Pavement {
  const builder = new MeshBuilder();
  const white = [1, 1, 1] as const;
  for (const e of roads.edges) if (!e.tunnel) ribbon(builder, e.pts, 3, roadWidth(e), white, pavedSides(e) ?? {});
  for (const j of junctionDiscs(roads)) disc(builder, j.x, j.y, j.z, j.radius, white);
  const geometry = builder.build();
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  // The builder writes (x, h, -y).
  const triangles: number[] = [];
  for (let i = 0; i < index.count; i += 1) triangles.push(position.getX(index.getX(i)), -position.getZ(index.getX(i)));
  const toSegment = (x: number, y: number, ax: number, ay: number, bx: number, by: number): number => {
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - dx * t, y - ay - dy * t);
  };
  return (x, y) => {
    let best = Infinity;
    for (let i = 0; i < triangles.length; i += 6) {
      const [ax, ay, bx, by, cx, cy] = [triangles[i], triangles[i + 1], triangles[i + 2], triangles[i + 3], triangles[i + 4], triangles[i + 5]];
      const d1 = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
      const d2 = (cx - bx) * (y - by) - (cy - by) * (x - bx);
      const d3 = (ax - cx) * (y - cy) - (ay - cy) * (x - cx);
      if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) return 0;
      best = Math.min(best, toSegment(x, y, ax, ay, bx, by), toSegment(x, y, bx, by, cx, cy), toSegment(x, y, cx, cy, ax, ay));
    }
    return best;
  };
}
