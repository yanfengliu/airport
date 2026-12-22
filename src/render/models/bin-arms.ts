import { Matrix4, Quaternion, Vector3 } from 'three';
import type { CabinRig } from './cabin-rig.ts';
import { handTip, lipContact } from './bin-clearance.ts';

const curlAtLatch = 0.51;
function doorGrip(sign: number, pitch: number): Matrix4 {
  const s = Math.sin(pitch), c = Math.cos(pitch);
  return new Matrix4().set(0,0,-sign,0, sign*s,c,0,0, sign*c,-s,0,0, 0,0,0,1);
}

/** The hand turns almost halfway round from the aisle to the latch.
 * Blending matrix columns collapses the fingers halfway through. Turn
 * between two fixed directions in cabin space, preserving the fitted
 * wrist path and gradually easing out the original hand compression. */
export function approachLid(rig: CabinRig, trail: number, turn: Matrix4, from: Matrix4, amount: number): void {
  const hand = trail > 0 ? 13 : 9, joint = rig.joint(hand);
  from.premultiply(new Matrix4().makeRotationY(-trail * Math.PI / 2));
  const start = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(from)).normalize();
  const grip = new Quaternion().setFromRotationMatrix(doorGrip(-trail, curlAtLatch));
  const q = start.clone().slerp(grip, amount);
  from.premultiply(new Matrix4().makeRotationFromQuaternion(q.clone().multiply(start.invert())));
  const m = rig.pose[hand].makeRotationFromQuaternion(q);
  for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) m.elements[i] += (from.elements[i] - m.elements[i]) * (1 - amount);
  m.premultiply(turn);
  m.setPosition(joint.sub(rig.bind[hand].clone().applyMatrix4(m)));
}

/** Drive the wrist from the contact point. Aiming the palm centre at
 * the outer face would put the finger tips inside the shell. */
export function reachLocker(rig: CabinRig, right: boolean, turn: Matrix4, trail: number,
  flip: number, followCase: number, rest: Vector3, point: Vector3, door: number | undefined, push: number, cup: number, offset: number,
  handoff?: { latch: Vector3; amount: number }): void {
  const { bind, pose } = rig;
  const arm = right ? 11 : 7, sign = right ? -1 : 1;
  const near = sign === trail;
  const pole = new Vector3(sign * 0.17, -0.91, -0.43);
  const steer = new Vector3(sign * (near ? -0.67 : 0.61), -1 + 0.95 * push, -0.1 - 1.08 * push);
  // Keep the pole across the plane through shoulder and hand as
  // the back of the hand rises. A pole aimed into this plane flips
  // the elbow back through the wearer's cheek in a narrow arc.
  if (push) steer.addScaledVector(new Vector3(sign*.78,.69,1.8),push);
  if (!near && door === undefined) steer.set(sign * 0.24, -0.94, 0.31);
  // Carry the crook of the arm outside the cheek as the case turns.
  if (near && bind[arm].y > 1.25 && cup) {
    steer.addScaledVector(new Vector3().setFromMatrixColumn(turn,0),sign*.36*cup*(1-push));
  }
  const shoulder = rig.joint(arm);
  const pad = rig.palms[Number(right)], wrist = bind[arm + 2];
  const wristPose = pose[arm + 2];
  const reachHand = (end: Vector3, target: Vector3, aim: Vector3) => {
    const delta = target.clone().sub(shoulder);
    const span = bind[arm].distanceTo(bind[arm+1]) + bind[arm+1].distanceTo(end);
    const excess = delta.length() - span;
    if (excess > -0.04) {
      // Ease into the shrug before the elbow fully straightens. The
      // bend is proportional to the square root of the spare reach.
      const lift = excess < 0.04 ? (excess + 0.04) ** 2 / 0.16 : excess;
      const extra = delta.clone().setLength(Math.min(0.105, lift));
      pose[arm].premultiply(new Matrix4().makeTranslation(extra.x, extra.y, extra.z));
      if (excess > 0.105) target.copy(shoulder).add(extra).add(delta.setLength(span));
    }
    rig.reach(arm, end, target, aim);
  };
  // When the arm is resting there is no constraint at the fingertips.
  // Keep the elbow connected by blending the wrist target.
  let idle: Matrix4 | undefined;
  if (followCase < 1) {
    const base = pose[arm].clone();
    reachHand(pad, rest, pole.clone());
    wristPose.copy(pose[arm + 1]);
    if (followCase === 0) return;
    idle = wristPose.clone();
    // The pad extends beyond the wrist. Reproject the actual bent arm
    // when changing targets so that either solve gives the same elbow.
    pole.copy(rig.joint(arm + 1)).sub(shoulder).normalize();
    pose[arm].copy(base);
  }
  // Approach the contact at an angle. Keep the heel of the hand
  // and the wider cuff away from the case as the fingers turn up.
  let face: Matrix4;
  let tipAt: Vector3;
  if (door !== undefined) {
    // Lead with the fingertips, rather than putting the centre of the
    // palm on the lid. Turn their contact normal with the moving lip.
    const curl = curlAtLatch * Math.max(0, 1 - door / 0.88) ** 2;
    tipAt = lipContact(rig, arm, sign, door, curl);
    face = doorGrip(sign, door + curl);
  } else {
    const s = Math.sin(flip), c = Math.cos(flip);
    face = new Matrix4().set(0,-trail,0,0, sign*s,0,-sign*trail*c,0, sign*c,0,sign*trail*s,0, 0,0,0,1);
    const rotation = near ? -0.327 : bind[arm].y < 1.25 ? 0.105 : 0.89;
    const grip = 0.805 - 0.395 * Math.max(0, s) * (1 - push) + 0.07 * push + rotation * cup;
    face.multiply(new Matrix4().makeRotationZ(-sign * grip));
    if (cup) face.multiply(new Matrix4().makeRotationX(sign * (near ? -0.48 : Math.PI) * cup));
    // Transfer the pressure across neighbouring pads while cupping
    // the side, then return to the leading digit at the hard corner.
    tipAt = handTip(rig, arm, face, trail, near ? Math.min(0.005, 0.09 * cup) : 0.005);
    if (push) face.premultiply(new Matrix4().makeRotationY(-trail * push * Math.PI / 2));
  }
  const mat = turn.clone().multiply(face);
  mat.setPosition(point.sub(tipAt.applyMatrix4(mat)));
  const target = wrist.clone().applyMatrix4(mat);
  if (handoff) {
    // Keep the support hand above the shoulder. Trace an arc around
    // the crown directly from the case to the underside of the lid.
    const { latch, amount } = handoff;
    const open = turn.clone().multiply(doorGrip(sign,Math.PI/2));
    const tip = lipContact(rig,arm,sign,Math.PI/2,0);
    open.setPosition(latch.sub(tip.applyMatrix4(open)));
    const arc = Math.sin(Math.PI*amount);
    target.lerp(wrist.clone().applyMatrix4(open),amount);
    target.addScaledVector(new Vector3().setFromMatrixColumn(turn,2),.094*arc);
    target.y += .106*arc;
    if (bind[arm].y > 1.25) {
      const outward = new Vector3().setFromMatrixColumn(turn,0).multiplyScalar(sign);
      target.addScaledVector(outward,.165*arc);
      steer.addScaledVector(outward,.68*arc);
    }
    steer.lerp(new Vector3(sign*.61,-1,-.1),amount);
    const q = new Quaternion().setFromRotationMatrix(mat);
    mat.makeRotationFromQuaternion(q.slerp(new Quaternion().setFromRotationMatrix(open),amount));
  }
  if (idle) {
    const start = wrist.clone().applyMatrix4(idle);
    target.lerp(start, 1 - followCase);
    // Bring the hand forward in an arc over the coat on the way
    // down. Interpolating straight across would cross the chest.
    // A straight drop from the open door or the back of the case
    // passes through the shoulder, reversing the elbow in a frame.
    const arc = Math.sin(followCase * Math.PI);
    const forward = door === undefined ? (near ? (rig.actor.neck ? .067 : .183) : .112) : door ? .073 : -0.065;
    target.z += (push ? -0.074 : forward) * arc;
    if (door || push) target.x += sign * (push ? 0.135 : 0.16) * arc;
    if (push) target.y += 0.08 * arc;
    const rotation = new Quaternion().setFromRotationMatrix(idle)
      .slerp(new Quaternion().setFromRotationMatrix(mat), followCase);
    mat.makeRotationFromQuaternion(rotation);
    steer.lerp(pole, 1 - followCase);
    // Swing the elbow outward before lowering the pushing arm.
    if (push) {
      const out = new Vector3().setFromMatrixColumn(turn,0).multiplyScalar(sign);
      const back = new Vector3().setFromMatrixColumn(turn,2);
      out.y = -.25;
      const away = sign * (target.x-shoulder.x);
      out.addScaledVector(back,-Math.max(0,Math.min(1,away/.18)));
      steer.lerp(out,1-(1-arc)**2);
    }
    if (door) steer.z -= 0.54 * arc;
    if (door) {
      // Pull the knuckles back before passing the seat at shoulder
      // height. Keep the return arc on the open side of the elbow.
      const across = new Vector3().setFromMatrixColumn(turn,2);
      const outward = new Vector3().setFromMatrixColumn(turn,0).multiplyScalar(sign);
      steer.addScaledVector(outward,-.88*arc);
      steer.addScaledVector(across,-2.15*arc);
      steer.addScaledVector(new Vector3(sign*1.8,3,.53),arc);
      target.addScaledVector(outward,.135*arc);
      target.addScaledVector(new Vector3(-sign*.089,-.1,0),arc);
      const palm = pad.clone().sub(wrist).applyQuaternion(rotation).add(target);
      const dz = palm.dot(across) - (.165 - offset);
      const tuck = dz <= -.08 ? 0 : dz >= .08 ? dz : (dz+.08)**2/.32;
      target.addScaledVector(across,-tuck * (1 - (1-arc)**2));
    }
  }
  reachHand(wrist, target, steer);
  wristPose.copy(mat).setPosition(0, 0, 0);
  const joint = wrist.clone().applyMatrix4(pose[arm+1]);
  wristPose.setPosition(joint.sub(wrist.clone().applyMatrix4(wristPose)));
}
