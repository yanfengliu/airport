// Both fixed lamps and vehicle beams must see each patch of asphalt only once.
// A build has static pavement and a fixed set of Arrivals owners. Only their visibility changes.
import * as THREE from 'three';
import { boxFile, boxOf, boxesOverlap, minusConvex } from '../../shared/convex.ts';
import { convexOverlap } from '../../shared/over-arrivals-curbs.ts';
import { CUT_AWAY, type CutAway } from './cut-away.ts';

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

interface Panel {
  ring: number[];
  /** Height at the first corner, and slopes east and north. */
  height: number;
  east: number;
  north: number;
  whole?: THREE.Mesh;
  /** Twice the plan area, used only for sorting. */
  area: number;
}

export function pavementHeight(p: Panel, x: number, y: number): number {
  return p.height + p.east * (x - p.ring[0]) + p.north * (y - p.ring[1]);
}

const prepared = new WeakMap<THREE.Group, { cut?: CutAway; panels: Panel[] }>();

/** At a junction the disc and two strips may cover the same pavement. Remove coplanar
 * overlaps before adding any light. Larger panels go first to minimise fragmentation. */
export function roadPavement(streets: THREE.Group, cut?: CutAway): readonly Panel[] {
  const cached = prepared.get(streets);
  if (cached && cached.cut === cut) return cached.panels;
  const panels: Panel[] = [];
  forEachRoadTriangle(streets, cut, (mesh, p, a, b, c, hidden) => {
    const ax = p.getX(a), ay = -p.getZ(a), ah = p.getY(a);
    const bx = p.getX(b), by = -p.getZ(b), bh = p.getY(b);
    const cx = p.getX(c), cy = -p.getZ(c), ch = p.getY(c);
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area < 1e-6) return;
    const whole = hidden ? mesh : undefined;
    // Keep the two triangles of a flat ribbon panel together while cutting it. Both
    // turns at the shared diagonal must face outwards for the quad to stay convex.
    const prev = panels[panels.length - 1], r = prev?.ring;
    if (r?.length === 6 && prev.whole === whole && prev.height === ah && bh === ah && ch === ah &&
        !prev.east && !prev.north && r[0] === ax && r[1] === ay && r[4] === bx && r[5] === by &&
        (bx - r[2]) * (cy - by) > (by - r[3]) * (cx - bx) && (ax - cx) * (r[3] - ay) > (ay - cy) * (r[2] - ax)) {
      r.push(cx, cy);
      prev.area += area;
      return;
    }
    panels.push({
      ring: [ax, ay, bx, by, cx, cy], height: ah, whole, area,
      east: ((bh - ah) * (cy - ay) - (ch - ah) * (by - ay)) / area,
      north: ((ch - ah) * (bx - ax) - (bh - ah) * (cx - ax)) / area,
    });
  });
  // Always keep the pavement that remains in Arrivals when a cut strip overlaps it.
  panels.sort((a, b) => Number(!!a.whole) - Number(!!b.whole) || b.area - a.area);
  const pieces: Panel[] = [];
  const boxes = panels.map((p) => boxOf(p.ring));
  const nearby = boxFile(boxes);
  panels.forEach((p, i) => {
    const cuts: number[][] = [];
    for (const j of nearby(boxes[i])) {
      if (j >= i || !boxesOverlap(boxes[i], boxes[j])) continue;
      const q = panels[j];
      let coplanar = true;
      for (let k = 0; k < p.ring.length; k += 2) {
        const x = p.ring[k], y = p.ring[k + 1];
        if (Math.abs(pavementHeight(q, x, y) - pavementHeight(p, x, y)) > 0.008) { coplanar = false; break; }
      }
      if (coplanar && convexOverlap(p.ring, q.ring)) cuts.push(q.ring);
    }
    if (!cuts.length) pieces.push(p);
    else for (const ring of minusConvex(p.ring, cuts)) {
      pieces.push({ ...p, ring, height: pavementHeight(p, ring[0], ring[1]) });
    }
  });
  prepared.set(streets, { cut, panels: pieces });
  return pieces;
}
