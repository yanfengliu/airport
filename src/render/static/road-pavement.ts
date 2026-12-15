// Both fixed lamps and vehicle beams must see each patch of asphalt only once.
// A build has static pavement and a fixed set of Arrivals owners. Only their visibility changes.
import * as THREE from 'three';
import { boxFile, boxOf, boxesOverlap, half, minusConvex, twiceArea } from '../../shared/convex.ts';
import { DECK_THICKNESS } from '../../shared/paving.ts';
import { convexOverlap, CUT_ABOVE } from '../../shared/over-arrivals-curbs.ts';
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

function overlap(p: Panel, q: Panel): boolean {
  // Test the smaller panel on the larger one's plane, whichever is being visited.
  for (let k = 0; k < p.ring.length; k += 2) {
    const x = p.ring[k], y = p.ring[k + 1];
    if (Math.abs(pavementHeight(q, x, y) - pavementHeight(p, x, y)) > 0.008) return false;
  }
  return convexOverlap(p.ring, q.ring);
}

function fragment(p: Panel, ring: number[], whole: THREE.Mesh | undefined): Panel {
  return { ...p, ring, whole, height: pavementHeight(p, ring[0], ring[1]) };
}

/** Split the leading deck at every later owner even without a cutaway. The shared
 * interior disappears only if both owners are removed. */
function share(parts: Panel[], other: Panel): Panel[] {
  const result: Panel[] = [], cut = other.ring;
  for (const p of parts) {
    if (!convexOverlap(p.ring, cut)) {
      result.push(p);
      continue;
    }
    let inside = p.ring;
    for (let i = 0; i < cut.length && inside.length >= 6; i += 2) {
      const j = (i + 2) % cut.length;
      if (cut[i] === cut[j] && cut[i + 1] === cut[j + 1]) continue;
      const out = half(inside, cut[i], cut[i + 1], cut[j], cut[j + 1], false);
      if (twiceArea(out) > 2e-6) result.push(fragment(p, out, p.whole));
      inside = half(inside, cut[i], cut[i + 1], cut[j], cut[j + 1], true);
    }
    if (twiceArea(inside) > 2e-6) result.push(fragment(p, inside, other.whole && p.whole));
  }
  return result;
}

const prepared = new WeakMap<THREE.Group, { cut?: CutAway; panels: Panel[] }>();

/** At a junction the disc and two strips may cover the same pavement. Remove coplanar
 * overlaps before adding any light. Larger panels go first to minimise fragmentation. */
export function roadPavement(streets: THREE.Group, cut?: CutAway): readonly Panel[] {
  const cached = prepared.get(streets);
  if (cached && cached.cut === cut) return cached.panels;
  const panels: Panel[] = [];
  let lastMesh: THREE.Mesh | undefined, lastA = -1, lastC = -1;
  forEachRoadTriangle(streets, cut, (mesh, p, a, b, c, hidden) => {
    const ax = p.getX(a), ay = -p.getZ(a), ah = p.getY(a);
    const bx = p.getX(b), by = -p.getZ(b), bh = p.getY(b);
    const cx = p.getX(c), cy = -p.getZ(c), ch = p.getY(c);
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area < 1e-6) return;
    const whole = hidden ? mesh : undefined;
    // The two halves of a flat ribbon quad share vertex indices and one visibility
    // mark. Coincident corners of different strips may have different owners.
    const prev = panels[panels.length - 1], r = prev?.ring;
    if (r?.length === 6 && lastMesh === mesh && lastA === a && lastC === b &&
        prev.height === ah && bh === ah && ch === ah && !prev.east && !prev.north &&
        (bx - r[2]) * (cy - by) > (by - r[3]) * (cx - bx) && (ax - cx) * (r[3] - ay) > (ay - cy) * (r[2] - ax)) {
      r.push(cx, cy);
      prev.area += area;
      return;
    }
    lastMesh = mesh;
    lastA = a;
    lastC = c;
    panels.push({
      ring: [ax, ay, bx, by, cx, cy], height: ah, whole, area,
      east: ((bh - ah) * (cy - ay) - (ch - ah) * (by - ay)) / area,
      north: ((ch - ah) * (bx - ax) - (bh - ah) * (cx - ax)) / area,
    });
  });
  // Visibility never affects the full mesh, even when a larger deck will be hidden.
  panels.sort((a, b) => b.area - a.area);
  const pieces: Panel[] = [];
  const boxes = panels.map((p) => boxOf(p.ring));
  const nearby = boxFile(boxes);
  panels.forEach((p, i) => {
    const cuts: number[][] = [], owners: Panel[] = [];
    // overArrivalsCurbs removes a stretch only when its whole underside clears
    // the curb. Anything lower is permanent and can own an overlap unchanged.
    const canHide = p.height > CUT_ABOVE + DECK_THICKNESS;
    for (const j of nearby(boxes[i])) {
      if (i === j || (j > i && !canHide) || !boxesOverlap(boxes[i], boxes[j])) continue;
      const q = panels[j];
      if (j < i) {
        if (overlap(p, q)) cuts.push(q.ring);
      } else if (overlap(q, p)) owners.push(q);
    }
    if (!cuts.length && !owners.length) {
      pieces.push(p);
      return;
    }
    let parts = cuts.length ? minusConvex(p.ring, cuts).map(r => fragment(p, r, p.whole)) : [p];
    for (const owner of owners) parts = share(parts, owner);
    pieces.push(...parts);
  });
  prepared.set(streets, { cut, panels: pieces });
  return pieces;
}
