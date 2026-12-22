// Compare the submitted ground overlay with independent aircraft and
// equipment geometry. Only the narrow core underneath a tyre counts.
import { type BufferGeometry, type Group, InstancedMesh, Matrix4 } from 'three';
import type { AircraftType } from '../../src/sim/fleet.ts';

const at = new Matrix4(), patch = new Matrix4();

function loaded(mesh: InstancedMesh) {
  const weights = mesh.geometry.getAttribute('density');
  const indices: number[] = [];
  if (weights && mesh.visible) {
    for (let i = 0; i < mesh.count; i++) if (weights.getY(i) > .15) indices.push(i);
  }
  return indices;
}

function gap(mesh: InstancedMesh, indices: number[], x: number, z: number, u: number, v: number) {
  let least = Infinity;
  for (const i of indices) {
    mesh.getMatrixAt(i, patch);
    const e = patch.elements;
    // Heading disagreement in metres one metre along the wheel.
    const turn = (e[0] * v - e[2] * u) / Math.hypot(e[0], e[2]) / Math.hypot(u, v);
    least = Math.min(least, Math.hypot(e[12] - x, e[13], e[14] - z, turn));
  }
  return least;
}

export function tyreShadeGap(group: Group) {
  const tyres = group.getObjectByName('flight-tyre'), shade = group.getObjectByName('aircraft-contact');
  if (!(tyres instanceof InstancedMesh) || !(shade instanceof InstancedMesh) || !tyres.count) return Infinity;
  const indices = loaded(shade);
  if (indices.length !== tyres.count) return Infinity;
  let worst = 0;
  for (let i = 0; i < tyres.count; i++) {
    tyres.getMatrixAt(i, at);
    const e = at.elements;
    worst = Math.max(worst, gap(shade, indices, e[12], e[14], e[0], e[2]));
  }
  return worst;
}

/** Probe the lowest tread strip in each quadrant of the two real tugs.
 * Measure the ground height from their triangles, not the model origin. */
export function tractorSupport(group: Group, wide: boolean) {
  const tractor = group.getObjectByName(wide ? 'gse-towbarless' : 'gse-pushback');
  const shade = group.getObjectByName('tow-contact');
  if (!(tractor instanceof InstancedMesh) || !(shade instanceof InstancedMesh) || tractor.count !== 1) return Infinity;
  const indices = loaded(shade);
  if (indices.length !== 4) return Infinity;
  tractor.getMatrixAt(0, at);
  const e = at.elements;
  const p = tractor.geometry.getAttribute('position');
  let worst = 0;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    // Vertices within 1 mm of the lowest point define a flat contact strip.
    let low = Infinity, left = Infinity, right = -Infinity, back = Infinity, front = -Infinity;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (sx * x <= 0 || sz * z <= 0) continue;
      const height = e[13] + x * e[1] + y * e[5] + z * e[9];
      if (height < low - .001) {
        low = height;
        left = back = Infinity;
        right = front = -Infinity;
      }
      if (height > low + .001) continue;
      left = Math.min(x, left);
      right = Math.max(x, right);
      back = Math.min(z, back);
      front = Math.max(z, front);
    }
    const x = (left + right) / 2, z = (back + front) / 2;
    worst = Math.max(worst, Math.abs(low),
      gap(shade, indices, e[12] + x * e[0] + z * e[8], e[14] + x * e[2] + z * e[10], e[8], e[10]));
  }
  return worst;
}

/** Imported panels left under the wheels stay fixed when the truck folds.
 * This zone is below the chin of the fitted fleet. Ignore paint slots. */
export function fixedPanels(geometry: BufferGeometry, type: AircraftType) {
  const p = geometry.getAttribute('position'), t = geometry.index!;
  const inNose = (k: number) => p.getX(k) > .29 * type.length && Math.abs(p.getZ(k)) < .035 * type.span;
  let count = 0;
  for (let i = 0; i < t.count; i += 3) {
    const a = t.getX(i), b = t.getX(i + 1), c = t.getX(i + 2);
    if (inNose(a) && inNose(b) && inNose(c) && Math.min(p.getY(a), p.getY(b), p.getY(c)) < .108 * type.height) count++;
  }
  return count;
}

/** Length visible side-on on one side. Strip out body pitch first. */
export function wellOpening(group: Group, body: Matrix4) {
  const doors = group.getObjectByName('flight-door');
  if (!(doors instanceof InstancedMesh) || !doors.count || !doors.visible) return { length: NaN, sides: NaN };
  const inverse = body.clone().invert();
  let length = 0, sides = 0;
  for (let i = 0; i < doors.count; i++) {
    doors.getMatrixAt(i, at);
    const m = at.premultiply(inverse).elements;
    if (Math.abs(m[5]) > .8 * Math.hypot(m[4], m[5], m[6])) {
      length += Math.abs(m[0]) * .5;
      sides++;
    }
  }
  return { length, sides };
}
