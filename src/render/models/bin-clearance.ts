// Work with the same rigidly skinned vertices the crowd shader consumes.
// On a turn the seat backs constrain the width of a coat, and the top
// corner of a roller constrains the knee. Fit these in the bin frame.
import { Matrix4, Vector3 } from 'three';
import type { Model } from './library.ts';
import type { CabinRig } from './cabin-rig.ts';
import { SHELF } from './cabin-bin.ts';
import { progress } from './bin-lift.ts';

const groups = [
  [0, 1, 2, 3, 4, 6, 10, 22], [5, 23, 24, 25, 26, 27, 28, 29, 30],
  [14, 15, 18, 19], [16, 17, 20, 21], [7, 8, 9], [11, 12, 13],
];
const measured = new WeakMap<Model, Vector3[][]>();
function points(model: Model): Vector3[][] {
  let byBone = measured.get(model);
  if (!byBone) {
    const { bone, position } = model.geometry.attributes;
    byBone = Array.from({ length: model.info.bones! }, () => []);
    for (const i of new Set(model.geometry.index!.array)) {
      byBone[bone.getX(i)].push(new Vector3().fromBufferAttribute(position, i));
    }
    measured.set(model, byBone);
  }
  return byBone;
}

const p = new Vector3();
export function plant(rig: CabinRig, foot: number): void {
  const verts = points(rig.actor);
  const m = rig.pose[foot], e = m.elements;
  let low = Infinity;
  for (const b of [foot, foot+1]) for (const v of verts[b]) low = Math.min(low, e[1]*v.x + e[5]*v.y + e[9]*v.z);
  e[13] = -low;
  rig.pose[foot+1].copy(m);
}

export function clearAisle(rig: CabinRig, root: Matrix4, centre: Vector3, half: number, trail: number, t: number, angle: number): void {
  const byBone = points(rig.actor), inverse = root.clone().invert();
  const dodge = progress(t, 0.047, 0.097) - progress(t, 0.162, 0.20)
    + progress(t, 0.82, 0.853) - progress(t, 0.914, 0.96);
  for (const [g, bones] of groups.entries()) {
    let edge = -Infinity, sleeve = -Infinity, low = Infinity, high = -Infinity, min = Infinity, max = -Infinity, ahead = -Infinity;
    for (const b of bones) {
      const m = rig.pose[b];
      if (!m) continue;
      m.premultiply(root);
      for (const v of byBone[b]) {
        p.copy(v).applyMatrix4(m);
        low = Math.min(low, p.y);
        high = Math.max(high, p.y);
        min = Math.min(min, p.z);
        max = Math.max(max, p.z);
        ahead = Math.max(ahead, p.x * trail);
        if (g >= 4) edge = Math.max(edge, p.y + p.z);
        if (g >= 4 && b !== bones[2]) sleeve = Math.max(sleeve, p.x * trail);
      }
    }
    if (!Number.isFinite(low)) continue;
    const head = g === 1;
    const room = low < 1.32 ? 0.263 : 0.314;
    // Apply a single fit around the hand. Independent clamps can
    // separate the elbow from the sleeve or the palm from the case.
    const hand = g >= 4 ? p.copy(rig.palms[g-4]).applyMatrix4(rig.pose[bones[2]]).z : 0;
    const pivot = Math.max(-room + 0.034, Math.min(room - 0.034, hand));
    const depth = g < 4 ? Math.min(1, 2*room / (max - min)) :
      Math.min(1, (room - pivot) / Math.max(0.001, max - hand), (room + pivot) / Math.max(0.001, hand - min));
    const shift = g >= 4 ? pivot - hand * depth :
      Math.max(-room - min*depth, Math.min(room - max*depth, head ? -0.031 * dodge : 0));
    const limit = centre.x * trail - half - 0.009;
    const move = g < 4 ? Math.max(0, ahead - limit) * (1 - progress(t, 0.733, 0.82)) : 0;
    const wrist = g >= 4 ? p.copy(rig.bind[bones[2]]).applyMatrix4(rig.pose[bones[2]]).x : 0;
    const span = sleeve - wrist * trail;
    // Take in the loose sleeve around the wrist without changing
    // finger contact or pulling the forearm off the elbow.
    const press = span > 0 && t > 0.16 && t < 0.83
      ? Math.max(0.22, Math.min(1, (limit - wrist * trail) / span)) : 1;
    const ceiling = head ? SHELF.hinge - 0.036 - 0.309*dodge : SHELF.hinge - 0.043;
    // At either end of the lift keep the cuff below and in front
    // of the rotating door. Its leading corner sweeps furthest at 45°.
    const sweep = 0.381 * (Math.cos(angle) + Math.sin(angle)) + 0.018;
    const lid = SHELF.front + SHELF.hinge - sweep;
    const over = g < 4 ? 0 : edge + Math.max(0, shift) + (1 - depth) * Math.max(0, -min) - lid;
    const duck = Math.min(0, ceiling - high, -over * dodge);
    for (const b of bones) {
      const m = rig.pose[b];
      if (!m) continue;
      const e = m.elements;
      if (press < 1 && b !== bones[2]) {
        for (const i of [0, 4, 8, 12]) e[i] *= press;
        e[12] += wrist * (1 - press);
      }
      e[12] -= trail * move;
      e[13] += duck;
      for (const i of [2, 6, 10, 14]) e[i] *= depth;
      e[14] += shift;
      m.premultiply(inverse);
    }
  }
}

/** Support point of the posed hand in the direction of the roller. */
export function handTip(rig: CabinRig, arm: number, mat: Matrix4, trail: number): Vector3 {
  const e = mat.elements, out = new Vector3();
  let high = -Infinity, n = 0;
  for (const v of points(rig.actor)[arm+2]) {
    const k = trail * (e[0] * v.x + e[4] * v.y);
    if (k > high + 1e-6) {
      out.copy(v);
      n = 1;
      high = k;
    } else if (Math.abs(k - high) < 1e-6) {
      out.add(v);
      n++;
    }
  }
  return out.divideScalar(n);
}
