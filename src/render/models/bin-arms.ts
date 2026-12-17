import { Matrix4, Quaternion, Vector3 } from 'three';
import type { CabinRig } from './cabin-rig.ts';
import { handTip } from './bin-clearance.ts';

/** Drive the wrist from the contact point. Aiming the palm centre at
 * the outer face would put the finger tips inside the shell. */
export function reachLocker(rig: CabinRig, right: boolean, turn: Matrix4, trail: number,
  flip: number, followCase: number, rest: Vector3, point: Vector3): void {
  const { bind, pose } = rig;
  const arm = right ? 11 : 7, sign = right ? -1 : 1;
  const near = sign === trail;
  const pole = new Vector3(sign * 0.17, -0.91, -0.43);
  const steer = new Vector3(sign * 0.61, -1, -0.1);
  const shoulder = rig.joint(arm);
  const pad = rig.palms[Number(right)], wrist = bind[arm + 2];
  const wristPose = pose[arm + 2];
  const reachHand = (end: Vector3, target: Vector3, aim: Vector3) => {
    const delta = target.clone().sub(shoulder);
    const span = bind[arm].distanceTo(bind[arm+1]) + bind[arm+1].distanceTo(end);
    if (delta.length() > span) {
      // Allow a small shrug, then limit the hand to the arm span.
      const extra = delta.clone().setLength(Math.min(0.10, delta.length() - span));
      pose[arm].premultiply(new Matrix4().makeTranslation(extra.x, extra.y, extra.z));
      target.copy(shoulder).add(extra).add(delta.setLength(span));
    }
    rig.reach(arm, end, target, aim);
  };
  // When the arm is resting or operating the bin catch there is
  // no constraint at the fingertips. During the change of grip, keep
  // the upper arm and forearm connected by blending the wrist target.
  let idle: Matrix4 | undefined;
  if (followCase < 1) {
    const base = pose[arm].clone();
    reachHand(pad, rest, pole.clone());
    wristPose.copy(pose[arm + 1]);
    if (followCase === 0) return;
    idle = wristPose.clone();
    pose[arm].copy(base);
  }
  // Approach the contact at an angle. Keep the heel of the hand
  // and the wider cuff away from the case as the fingers turn up.
  const s = Math.sin(flip), c = Math.cos(flip);
  const face = new Matrix4().set(0,-trail,0,0, sign*s,0,-sign*trail*c,0, sign*c,0,sign*trail*s,0, 0,0,0,1);
  face.multiply(new Matrix4().makeRotationZ(-sign * 0.805));
  const tipAt = handTip(rig, arm, face, trail);
  const mat = turn.clone().multiply(face);
  mat.setPosition(point.sub(tipAt.applyMatrix4(mat)));
  const target = wrist.clone().applyMatrix4(mat);
  if (idle) {
    const start = wrist.clone().applyMatrix4(idle);
    target.lerp(start, 1 - followCase);
    // Bring the hand forward in an arc over the coat on the way
    // down. Interpolating straight across would cross the chest.
    target.z += 0.183 * Math.sin(followCase * Math.PI);
    const turn = new Quaternion().setFromRotationMatrix(idle)
      .slerp(new Quaternion().setFromRotationMatrix(mat), followCase);
    mat.makeRotationFromQuaternion(turn);
    if (!near) target.y -= 0.13 * Math.sin(followCase * Math.PI);
    steer.lerp(pole, 1 - followCase);
  }
  reachHand(wrist, target, steer);
  wristPose.copy(mat).setPosition(0, 0, 0);
  const joint = wrist.clone().applyMatrix4(pose[arm+1]);
  wristPose.setPosition(joint.sub(wrist.clone().applyMatrix4(wristPose)));
}
