// Instance-local adjustments to a sampled pose. The skeleton, the joints
// and the mesh stay in the actor's original X-left, Y-up, Z-forward frame.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { claimRig } from './claim-motion.ts';
import source from './claim-motion-v1.json' with { type: 'json' };
import type { Model } from './library.ts';

export function ease(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
}

/** Bones occupy three consecutive vec4s in the crowd shader. */
export function readBone(row: Float32Array, b: number, matrix = new Matrix4()): Matrix4 {
  const i = b * 12;
  return matrix.set(row[i], row[i+1], row[i+2], row[i+3], row[i+4], row[i+5], row[i+6], row[i+7],
    row[i+8], row[i+9], row[i+10], row[i+11], 0, 0, 0, 1);
}

export function writeBone(row: Float32Array, b: number, matrix: Matrix4): void {
  const m = matrix.elements;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) row[12*b + 4*i + j] = m[4*j + i];
}

/** Move a segment from p to start and turn it to reach its new end.
 * Takes ownership of the two direction vectors. */
export function orientLimb(matrix: Matrix4, p: Vector3, start: Vector3, bone: Vector3, aim: Vector3): Matrix4 {
  const k = aim.length() / bone.length();
  const turn = new Quaternion().setFromUnitVectors(bone.normalize(), aim.normalize());
  matrix.makeRotationFromQuaternion(turn).setPosition(start);
  if (Math.abs(1 - k) > 1e-5) {
    // If the two anchors are just out of reach, adjust only along the bone.
    const { x, y, z } = bone, s = k - 1;
    matrix.multiply(new Matrix4().set(1+s*x*x, s*x*y, s*x*z, 0, s*y*x, 1+s*y*y, s*y*z, 0,
      s*z*x, s*z*y, 1+s*z*z, 0, 0, 0, 0, 1));
  }
  return matrix.multiply(new Matrix4().makeTranslation(-p.x, -p.y, -p.z));
}

export class CabinRig {
  readonly actor: Model;
  readonly bind: Vector3[] = [];
  readonly pose: Matrix4[] = [];
  readonly palms = [new Vector3(), new Vector3()];
  readonly result: Float32Array;

  constructor(model: Model) {
    this.actor = model;
    const rest = claimRig(model)!;
    const { position, bone } = model.geometry.attributes;
    for (let b = 0; b < model.info.bones!; b++) {
      const v = new Vector3().fromArray(rest, 3 * b);
      if (b) v.add(this.bind[source.parents[b]]);
      this.bind.push(v);
      this.pose.push(new Matrix4());
    }
    // Match the centroids used by claimPalm and the travel-bag clip.
    for (const [i, joint] of [9, 13].entries()) {
      let n = 0;
      const v = new Vector3();
      for (let k = 0; k < bone.count; k++) if (bone.getX(k) === joint) {
        this.palms[i].add(v.fromBufferAttribute(position, k));
        n++;
      }
      this.palms[i].divideScalar(n || 1);
    }
    this.result = new Float32Array(this.bind.length * 12);
  }

  sample(frame: number): void {
    const m = this.actor.poses!;
    const offset = frame * this.pose.length;
    for (let b = 0; b < this.pose.length; b++) readBone(m, offset + b, this.pose[b]);
  }

  joint(b: number): Vector3 {
    return this.bind[b].clone().applyMatrix4(this.pose[b]);
  }

  /** Turn two linked segments so the end reaches the target. The bend
   * direction determines which way the knee or elbow points. */
  reach(b: number, end: Vector3, target: Vector3, bend: Vector3): void {
    const from = this.joint(b);
    const arm = this.bind[b + 1].clone().sub(this.bind[b]);
    const lower = end.clone().sub(this.bind[b + 1]);
    const axis = target.clone().sub(from);
    const d = Math.max(1e-5, axis.length()), u = arm.length(), v = lower.length();
    axis.divideScalar(d);
    const along = Math.min(u, Math.max(-u, (d * d + u * u - v * v) / (2 * d)));
    const joint = from.clone().addScaledVector(axis, along);
    const pole = bend.addScaledVector(axis, -bend.dot(axis)).normalize();
    joint.addScaledVector(pole, Math.sqrt(Math.max(0, u * u - along * along)));
    orientLimb(this.pose[b], this.bind[b], from, arm, joint.clone().sub(from));
    orientLimb(this.pose[b+1], this.bind[b+1], joint, lower, target.clone().sub(joint));
  }

  palm(right: boolean, target: Vector3, pole: Vector3): void {
    const arm = right ? 11 : 7;
    this.reach(arm, this.palms[Number(right)], target, pole);
    this.pose[arm + 2].copy(this.pose[arm + 1]);
  }

  /** Return one shader pose row. The caller copies it before the next sample. */
  finish(): Float32Array {
    for (let b = 0; b < this.pose.length; b++) writeBone(this.result, b, this.pose[b]);
    return this.result;
  }
}
