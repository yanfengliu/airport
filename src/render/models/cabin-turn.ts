// Feet turn in two steps. Moving the whole crouched pose from its
// seat to an upright walk made both shoes slide across the carpet.
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { CabinSeat } from '../../shared/cabin.ts';
import { CONFIG } from '../../sim/config.ts';
import type { CabinRig } from './cabin-rig.ts';
import { ease, orientLimb, readBone, writeBone } from './cabin-rig.ts';
import { soleHeight } from './bin-clearance.ts';
import type { Model } from './library.ts';

export interface RowPivot {
  /** Fraction of the reserved manoeuvre, sampled in reverse on return. */
  progress: number;
  /** Signed distance moved along the aisle. */
  stepX: number;
  fromShelf: boolean;
  rig: CabinRig;
}

const { rowSpacing, rowOffset } = CONFIG.turnaround.cabin;
const mix = (a: number, b: number, f: number) => a + f * (b - a);
const point = (v: Vector3, m: Matrix4) => v.clone().applyMatrix4(m);

/** The first foot steps towards the free space. The other follows once
 * it has landed. A second pair of steps makes room for a middle seat.
 * The transforms are in metres, relative to the current aisle centre. */
function plant(start: Matrix4, end: Matrix4, raised: boolean, leg: number, rig: CabinRig, face: number, stepX: number, u: number) {
  const leading = (leg === 14) === (stepX * face < 0);
  const count = Math.max(1, Math.round(Math.abs(stepX) / rowSpacing));
  const step = (stepX / count);
  const clock = u * count, n = Math.min(count - 1, Math.floor(clock));
  const t = clock - n;
  // If the trailing foot is finishing the last sideways shuffle, load
  // that foot first. A brief two-foot support separates the landings.
  const lift = leading ? (t - .12) / .37 : (t - .54) / .43;
  const weight = ease(lift);
  const flight = lift > 0 && lift < 1 ? Math.sin(Math.PI * lift) : 0;
  const ankle = rig.bind[leg + 2];
  const to = point(ankle, end);
  const from = n === 0 ? point(ankle, start) : to.clone();
  const base = n === 0 ? start : end;
  from.z += n * step;
  to.z += (n + 1) * step;
  const at = from.lerp(to, weight);
  at.z -= stepX * ease(u);
  const startRotation = new Matrix4().extractRotation(base);
  const turn = new Quaternion().setFromRotationMatrix(startRotation);
  const settle = raised && !n && !leading ? ease(t/.075) : 0;
  if (settle) {
    const yaw = Math.atan2(startRotation.elements[8], startRotation.elements[10]);
    turn.slerp(new Quaternion().setFromAxisAngle(new Vector3(0,1,0), yaw), settle);
  }
  turn.slerp(new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(end)), weight);
  // Toe-off and heel strike are slight on carpet. A knee rises more
  // on the longer outside step. Flatten the lower shoe before loading it.
  const pitch = .13 * flight * flight * Math.sin(2 * Math.PI * lift);
  const pose = new Matrix4().makeRotationFromQuaternion(turn).multiply(new Matrix4().makeRotationX(pitch));
  const scale = new Vector3().setFromMatrixScale(base).lerp(new Vector3().setFromMatrixScale(end), weight);
  pose.scale(scale).setPosition(at).multiply(new Matrix4().makeTranslation(-ankle.x, -ankle.y, -ankle.z));
  pose.elements[13] = mix(base.elements[13], end.elements[13], Math.max(weight, settle)) +
    (leading ? .070 : .054)*flight*flight;
  return { pose, at: point(ankle,pose) };
}

/** Move an existing bent leg by its joints. At the row end the knee
 * still has exactly the bend needed to clear the tray. At the other
 * end it points over the planted shoe, with a slight standing flex. */
function legPose(matrices: Matrix4[], rest: readonly Matrix4[] | undefined, rig: CabinRig, b: number,
  goal: { pose: Matrix4; at: Vector3 }, heading: number, weight: number) {
  const bind = (i: number) => rest ? point(rig.bind[i], rest[i-14]) : rig.bind[i];
  const hip = point(bind(b), matrices[b]);
  const knee = point(bind(b+1), matrices[b+1]);
  const foot = point(bind(b+2), matrices[b+2]);
  const axis = goal.at.clone().sub(hip);
  const d = Math.max(.0001, axis.length()), a = hip.distanceTo(knee), c = knee.distanceTo(foot);
  const along = Math.min(a, Math.max(0, (d*d+a*a-c*c)/(2*d)));
  axis.divideScalar(d);
  const front = new Vector3(Math.sin(heading), 0, Math.cos(heading));
  front.addScaledVector(axis, -axis.dot(front)).normalize();
  const bend = Math.sqrt(Math.max(.0016, a*a-along*along));
  const target = hip.clone().addScaledVector(axis, along).addScaledVector(front, bend);
  const joint = knee.clone().addScaledVector(goal.at.clone().sub(foot), .42).lerp(target, weight);
  const change = new Matrix4();
  orientLimb(change, hip, hip, knee.clone().sub(hip), joint.clone().sub(hip));
  matrices[b].premultiply(change);
  orientLimb(change, knee, joint, foot.sub(knee), goal.at.clone().sub(joint));
  matrices[b+1].premultiply(change);
  for (const i of [b+2,b+3]) {
    matrices[i].copy(goal.pose);
    if (rest) matrices[i].multiply(change.copy(rest[i-14]).invert());
  }
}

/** Reconcile two different skins at real joint positions before blending
 * in the GPU. A seated heel and its corresponding standing heel take
 * exactly the same path, regardless of the size of the traveller. */
export function pivotRow(data: Float32Array, frame: number, fitted: Model, seat: CabinSeat,
  size: number, fittedSize: number, { progress: u, stepX, rig, fromShelf }: RowPivot): void {
  const legs = fitted.foldedLegs!;
  const face = Math.sign(seat.y - seat.aisle) * Math.PI/2;
  const count = Math.max(1, Math.round(Math.abs(stepX) / rowSpacing));
  const phase = u * count;
  const exit = fromShelf ? 1 : Math.min(1, phase);
  const unfold = ease((exit-.12)/.84);
  const initial = (seat.width > .655 ? .055 : 0) - rowOffset;
  const hip = .248;
  const shift = mix(initial + hip, 0, unfold);
  const lift = Math.sin(2 * Math.PI * phase);
  const along = Math.sin(Math.PI * u);
  const heading = face * ease((exit - .06) / .86);
  const shoulder = face * ease(exit / .82);
  const look = face * ease(exit / .57);
  const metres = (s: number) => new Matrix4().makeScale(s,s,s);
  const standing: Matrix4[] = [], crouch: Matrix4[] = [];
  const n = rig.bind.length, base = frame * n;
  for (const [i, dest] of [standing,crouch].entries()) {
    const near = i > 0;
    for (let b=0; b<n; b++) {
      const head = b===5 || b>=22;
      const torso = b>0 && b<14;
      const angle = head ? look : b===4 ? (look+shoulder)/2 : torso ? shoulder : heading;
      const sag = -.058*along*along - .026*lift*lift;
      const lean = .027 * Math.sign(stepX) * lift;
      const at = new Matrix4().makeRotationY(angle)
        .setPosition(.024 * Math.sign(stepX * face) * lift, sag, shift + lean);
      if (near) at.multiply(new Matrix4().makeTranslation(0,0,-hip));
      at.multiply(metres(near ? fittedSize : size));
      dest.push(at.multiply(readBone(data, base + i*n + b)));
    }
  }
  // Sample the pivot on each shoe. Its matrix translation alone also
  // includes the offset from rolling the toe around this point.
  const ankleHeight = (joint: number) => {
    const k = 12 * (base + n + joint) + 4;
    return .075*data[k+1] + .405*data[k+2] + data[k+3];
  };
  const leftUp = ankleHeight(16) > ankleHeight(20);
  for (const b of [14,18]) {
    const start = metres(fittedSize).multiply(readBone(data, base+n+b+2)).multiply(legs[b+2-14]);
    start.elements[14] += initial;
    const end = new Matrix4().makeRotationY(face).multiply(metres(size)).multiply(readBone(data, base+b+2));
    const goal = plant(fromShelf ? end : start, end, !fromShelf && leftUp === (b===14), b, rig, face, stepX, u);
    // The knee is almost straight in a stopped aisle pose. Blend in
    // the flex for a step before the sole rises, then relax into the
    // idle angle again after landing. The ankle remains on its mark.
    const bend = ease((1-u)/.11) * (fromShelf ? ease(u/.11) : 1);
    legPose(standing, undefined, rig, b, goal, heading, bend);
    legPose(crouch, legs, rig, b, goal, heading, unfold);
  }
  const inverse = metres(1/size);
  for (let b=0; b<n; b++) {
    writeBone(data, base+b, standing[b].premultiply(inverse));
    writeBone(data, base+n+b, crouch[b].premultiply(inverse));
  }
}

export interface LockerTurn {
  rig: CabinRig;
  /** Heading in the cabin frame and lateral displacement from the aisle. */
  face: number;
  left: number;
  phase: number;
  /** Signed slot position and direction of the trailing bag along the shelf. */
  slot: number;
  trail: number;
}

function attitude(m: Matrix4): Quaternion {
  return new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(m)).normalize();
}

/** Carry one rigid pair of shoes through the two skins. Translate the
 * fitted crouch into the turning person's frame first. Move one ankle
 * at a time and solve the knees in each skin before blending on the GPU. */
export function lockerRow(data: Float32Array, frame: number, fitted: Model, seat: CabinSeat,
  size: number, fitSize: number, ahead: number, turn: LockerTurn) {
  const { rig, phase:t, left, face, trail, slot } = turn;
  const n = rig.bind.length, base = frame*n, final = base+n;
  const legs = fitted.foldedLegs!;
  const forward = (seat.width > .655 ? .055 : 0) - ahead;
  const relative = new Matrix4().makeRotationY(-face)
    .multiply(new Matrix4().makeTranslation(-left/size,0,forward/size))
    .scale(new Vector3().setScalar(fitSize/size));
  const standing:Matrix4[] = [], target:Matrix4[] = [];
  for (let b=0;b<n;b++) {
    standing.push(readBone(data,base+b));
    target.push(readBone(data,final+b).premultiply(relative));
  }
  const climb = rig.bind[11].y < 1.25 && !!rig.actor.neck;
  const lead = slot*trail >= .1 ? trail : -trail;
  for (const b of [14,18]) {
    const foot = b+2, ankle = rig.bind[foot];
    // On the step, bring the free boot off the side first. On the
    // carpet the nearer foot goes first after the latch has caught.
    const first = (b===14) === (climb ? lead<0 : trail>0);
    const u = climb ? (first ? ease((t-.870)/.061) : ease((t-.948)/.047)) :
      first ? ease((t-.914)/.042) : ease((t-.957)/.039);
    const from = standing[foot], to = target[foot].clone().multiply(legs[foot-14]);
    const at = point(ankle,from).lerp(point(ankle,to),u);
    if (first && climb) {
      // The drawer has two projecting rails below the tread.
      const pass = ease((t-.875)/.042);
      at.x -= .045*lead*4*pass*(1-pass);
    }
    const scale = new Vector3().setFromMatrixScale(from).lerp(new Vector3().setFromMatrixScale(to),u);
    const pose = new Matrix4().makeRotationFromQuaternion(attitude(from).slerp(attitude(to),u)).scale(scale);
    pose.setPosition(at.clone().sub(point(ankle,pose)));
    // The first shoe carries the weight until its partner has landed.
    // Take the final few millimetres of toe-off from the next shuffle.
    const y = soleHeight(rig.actor,foot,from)*(1-u) + .195*u*(1-u) +
      soleHeight(rig.actor,foot,to)*(first ? ease((t-.992)/.008) : u);
    const rise = y - soleHeight(rig.actor,foot,pose);
    pose.elements[13] += rise;
    at.y += rise;
    const bend = ease((t-(climb ? .877 : .917))/.024)*ease((1-t)/.022);
    legPose(standing,undefined,rig,b,{pose,at},0,bend);
    legPose(target,legs,rig,b,{pose,at},-face,bend);
  }
  for (let b=0;b<n;b++) {
    writeBone(data,base+b,standing[b]);
    writeBone(data,final+b,target[b]);
  }
}
