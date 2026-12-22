import { Matrix4, Quaternion, Vector3 } from 'three';
import { satchelPocket } from './satchel-fit.ts';
import { lowerArm } from './cabin-elbows.ts';
import { claimRig } from './claim-motion.ts';
import type { Model } from './library.ts';
import rig from './claim-motion-v1.json' with { type: 'json' };

/** The crowd still applies the passenger's personal scale. The seat pan and floor stay fixed. */
export function cabinSit(model: Model, scale: number): number {
  const [first, count] = model.info.poses!.sit;
  return first + Math.min(count - 1, Math.max(0, Math.round(scale * 1000) - 940));
}

const up = new Vector3(0, 1, 0);
/** Seat-specific geometry for a private Crowd. Input is the character with the registered
 * passenger sit pose. Model coordinates are X left, Y up, Z forward. */
export function cabinPassenger(model: Model, child: boolean): Model {
  const rest = claimRig(model), bones = model.info.bones, row = model.info.poses?.sit;
  if (!rest || !bones || !model.poses || !row || !model.geometry.index) return model;
  const original = model.poses, stride = bones * 12, start = row[0] * stride;
  const bind: Vector3[] = [], pose: Matrix4[] = [];
  for (let b = 0; b < bones; b++) {
    const p = new Vector3().fromArray(rest, b*3);
    if (b) p.add(bind[rig.parents[b]]);
    bind.push(p);
    const k = start + b * 12;
    pose.push(new Matrix4().set(original[k], original[k+1], original[k+2], original[k+3],
      original[k+4], original[k+5], original[k+6], original[k+7],
      original[k+8], original[k+9], original[k+10], original[k+11], 0, 0, 0, 1));
  }
  const joint = (b: number) => bind[b].clone().applyMatrix4(pose[b]);
  const across = joint(7).sub(joint(11));
  const yaw = Math.atan2(across.z, across.x);
  const torso = new Matrix4().makeRotationY(yaw).setPosition(0, 0, 0.036);
  for (let b=0; b<bones; b++) if (b < 14 || b >= 22) pose[b].premultiply(torso);
  const put = (b: number, centre: Vector3, turn: Quaternion) => {
    const v = bind[b];
    pose[b].makeRotationFromQuaternion(turn).setPosition(centre).multiply(new Matrix4().makeTranslation(-v.x,-v.y,-v.z));
  };
  for (const side of [1, -1]) {
    // Elbows tucked in at the waist, palms on the lap.
    const arm = side > 0 ? 7 : 11, at = joint(arm);
    for (const b of [arm, arm+1]) {
      const v = bind[b+1].clone().sub(bind[b]);
      const aim = (b === arm ? new Vector3(side * 0.10, -0.98, 0.44) : new Vector3(-side * 0.265, -0.214, 0.87)).normalize();
      const turn = new Quaternion().setFromUnitVectors(v.clone().normalize(), aim);
      put(b, at, turn);
      at.addScaledVector(aim, v.length());
      if (b > arm) put(b+1, at, turn);
    }
    // Knees straight ahead. Children's legs retain the registered bend and dangling shoes.
    const thigh = side > 0 ? 14 : 18;
    if (child) {
      for (let b=thigh; b<thigh+4; b++) pose[b].elements[14] += 0.065;
    } else {
      const ankle = new Vector3(side * 0.088, joint(thigh+2).y, 0.343);
      const knee = new Vector3(side * 0.10, 0.481, 0.412);
      const hip = new Vector3(side * 0.10, joint(thigh).y, 0.034);
      for (const b of [thigh, thigh+1]) {
        const from = b === thigh ? hip : knee, to = b === thigh ? knee : ankle;
        const along = bind[b+1].clone().sub(bind[b]), toward = to.clone().sub(from);
        const ratio = toward.length() / along.length();
        const depth = b===thigh ? new Vector3().setFromMatrixScale(pose[b]).z : 1;
        put(b, from, new Quaternion().setFromUnitVectors(along.normalize(),toward.normalize()));
        const p=bind[b];
        pose[b].multiply(new Matrix4().makeTranslation(p.x,p.y,p.z)).scale(new Vector3(1,ratio,depth))
          .multiply(new Matrix4().makeTranslation(-p.x,-p.y,-p.z));
      }
      put(thigh+2, ankle, new Quaternion().setFromAxisAngle(up, side * 0.045));
      pose[thigh+3].copy(pose[thigh+2]);
    }
  }

  // The low-poly clothes include rigid overcoats. Ease their folds onto the pan and
  // between the arms instead of letting a long hem swing through the next row.
  const geometry = model.geometry.clone(), { position, bone, slot } = geometry.attributes;
  const parts = model.info.parts, p = new Vector3(), other = new Vector3();
  const portrait = geometry.getAttribute('portrait');
  const stowed = new Set<number>();
  let knee = 0, palm = Infinity, longCoat = false;
  const ease = (x: number, limit: number, band: number) => x <= limit - band ? x :
    limit - band * Math.exp((limit - band - x) / band);
  for (let i=0; i<position.count; i++) {
    const b = bone.getX(i), part = parts?.[slot.getX(i)];
    p.fromBufferAttribute(position,i).applyMatrix4(pose[b]);
    const code = portrait?.getW(i) ?? 0;
    if (model.neck && i>=model.neck.first && i<model.neck.first+9*model.neck.count) {
      // The sitting clip was recorded with one joint at the middle
      // of the neck. Fit each ring to the two ends of the same arc.
      const t = .1*(1+Math.floor((i-model.neck.first)/model.neck.count));
      p.fromBufferAttribute(position,i).applyMatrix4(pose[5])
        .lerp(other.fromBufferAttribute(position,i).applyMatrix4(pose[3]), t*t*(3-2*t));
    } else if (code>0 && code<8388608)
      p.lerp(other.fromBufferAttribute(position,i).applyMatrix4(pose[code>>8]),(code&255)/255);
    const carry = model.carry;
    if (carry ? i>=carry.first && i<carry.first+carry.count : part==='back' || satchelPocket(model.info, b, part) || (b===3 && model.info.source==='form-foundry' && part!=='Catalog cloth' &&
      part!=='top' && part!=='body' && p.z < 0)) stowed.add(i);
    if ((b === 15 || b === 19) && (part === 'coat' || part === 'Catalog cloth')) longCoat = true;
    const leg = b >= 14 && b <= 21;
    if (!leg || b===14 || b===18) {
      const pad = 0.175 + 0.041 * Math.min(1,Math.max(0,(p.y-0.70)/0.16));
      p.x = Math.sign(p.x) * ease(Math.abs(p.x), pad, 0.041);
      const pastCushion = model.neck && !child && (b===14 || b===18) ? Math.max(0,Math.min(1,(p.z-.315)/.086)) : 0;
      // The knee bends clear of the pan. Only the part above the cushion
      // should be flattened. Preserve the round back of the knee in front.
      p.y = -ease(-p.y,-.448 + .055*pastCushion, .018);
      p.z = -ease(-p.z,0.074,0.040);
      // Round the front corners of a jacket under the sleeve. Gather
      // folds above the thigh and rest the hands behind the tray latch.
      if (b === 0 || b === 1) {
        const side = Math.max(0, (Math.abs(p.x) - 0.075) / 0.12);
        p.z = ease(p.z, 0.168 - side * side * 0.138, 0.047);
      }
      if (b === 14 || b === 18) p.y = ease(p.y, 0.610, 0.028);
      if (model.neck && !child && (b===14 || b===18)) {
        // Gather the covered top of the trousers into the waistband. At
        // the hip the thigh rotates upward inside the jacket. Preserve the
        // full thigh for the belt, hand and knee contacts farther forward.
        const amount = Math.max(0,Math.min(1,(.181-p.z)/.096));
        p.x *= 1-.24*amount;
        p.y -= amount*Math.max(0,p.y-.508)*.15;
      }
      if (b === 8 || b === 9 || b === 12 || b === 13) p.z = 0.18 + 0.76 * (p.z - 0.18);
    } else {
      // Keep the fitted shoe rigid. Its heel goes back under the lip
      // of the pan, just like the same shoe in a standing pose.
      const shoe = model.neck && (b===16 || b===17 || b===20 || b===21);
      if (!shoe) {
        p.x = Math.sign(p.x) * ease(Math.abs(p.x), 0.211, 0.027);
        if (p.y < 0.46) p.z = -ease(-p.z,-0.319,0.025);
      }
    }
    // A little slack at the collar lets the wearer look down at
    // the buckle without catching the jaw. Keep the badge clip fixed.
    if (b === 3 && model.info.id === 'business-flyer' && part === 'Graphite chassis') {
      p.y -= 0.004 * Math.min(1, Math.max(0, (p.y - 1.012) / 0.024));
    }
    if (leg && p.y > .31) p.z = ease(p.z,0.495,0.040);
    if ((b === 14 || b === 18) && p.z > 0.3) knee = Math.max(knee, p.y);
    if (b === 9 || b === 13) palm = Math.min(palm, p.y);
    // The inside of the sleeve and the jacket meet along a sloping
    // seam. Taper both sides along the body, free at the shoulders
    // and wrists. Never pull a fold farther than 30 mm.
    const sleeve = b === 7 || b === 8 || b === 11 || b === 12;
    if (sleeve || b <= 3) {
      const seam = (child ? 0.140 : 0.154) - 0.4 * (p.z - 0.10);
      const side = Math.abs(p.x);
      const fit = sleeve ? -ease(-side, -seam - 0.002, 0.010) : ease(side, seam - 0.002, 0.012);
      const blend = Math.max(0, Math.min(1, (p.y - (child ? 0.48 : 0.51)) / 0.14,
        ((child ? 0.87 : 0.98) - p.y) / 0.12, (p.z + 0.09) / 0.12, sleeve ? (0.29 - p.z) / 0.10 : 1));
      p.x += Math.sign(p.x) * Math.max(-0.03, Math.min(0.03, (fit - side) * blend));
    }
    position.setXYZ(i,p.x,p.y,p.z);
  }
  // The smallest pose wears the same hand mesh just above its knees.
  const tilt = Math.max(0, (palm - 0.45) * (child ? 1 : 0.94) + 0.45 - knee - 0.003) / (child ? 0.110 : 0.210);
  for (let i = 0; i < position.count; i++) {
    const b = bone.getX(i);
    if (longCoat) {
      const part = parts?.[slot.getX(i)];
      // Keep covered knees, thighs and shirt fronts tucked inside a seated overcoat hem.
      if (part === 'bottom' && (b === 0 || b === 14 || b === 15 || b === 18 || b === 19)) {
        const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
        const weight = Math.max(0, Math.min(1, (y - 0.29) / 0.12));
        position.setX(i, x + weight * (Math.sign(x) * ease(Math.abs(x), 0.151, 0.023) - x));
        if (b === 15 || b === 19) position.setZ(i, ease(z, 0.446 + 0.36 * (0.48 - y), 0.018));
      }
      if (part === 'top' && b <= 3) {
        const z = position.getZ(i);
        position.setZ(i, z - 0.018 * Math.max(0, Math.min(1, (z - 0.07) / 0.05)));
      }
    }
    if (b === 8 || b === 9 || b === 12 || b === 13) {
      position.setY(i, position.getY(i) - tilt * Math.max(0, position.getZ(i) - 0.19));
    }
  }
  const index = model.geometry.index.array, keep: number[] = [];
  for (let k=0; k<index.length; k+=3) {
    if (![index[k],index[k+1],index[k+2]].some(i=>stowed.has(i))) keep.push(index[k],index[k+1],index[k+2]);
  }
  // Backpacks welded to the upright model tuck into the torso as their
  // owners duck. These vertices do not appear in the seated index.
  for (const i of stowed) {
    const b = bone.getX(i);
    position.setXYZ(i, 0, 0.57 + Math.min(3, b) * 0.123, b ? 0.072 : 0.145);
  }
  // The new face has no separate box-shaped eyelids, brows or lips. Reuse
  // those nine tracks only on this private seated rig. The neck can then
  // twist gradually from the jaw to the collar without stretching one seam.
  if (model.neck && bones>=31) {
    const { first, count } = model.neck;
    for (let i=0;i<9*count;i++) bone.setX(first+i,22+Math.floor(i/count));
  }
  geometry.setIndex(keep);
  if (geometry.hasAttribute('portrait')) geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const count = child ? 1 : 120;
  const poses = new Float32Array(count * stride);
  const elbow = new Matrix4();
  for (let f=0; f<count; f++) {
    const size = child ? 1 : (940+f)/1000;
    for (let b=0; b<bones; b++) {
      const k=f*stride+b*12, lower = b>=14 && b<=21;
      poses[k]=poses[k+10]=poses[k+5]=lower ? 1/size : 1;
      if (!lower) poses[k+7]=0.45*(1/size-1);
      if (b === 8 || b === 9 || b === 12 || b === 13) {
        lowerArm(elbow.identity(), model.info.id, b, f, 1, geometry.hasAttribute('portrait'));
        const a = elbow.elements;
        poses[k+5] = poses[k+10] = a[5];
        poses[k+6] = a[9]; poses[k+9] = a[6];
        poses[k+7] += a[13]; poses[k+11] = a[14];
      }
    }
  }
  return { ...model, geometry, poses, foldedLegs: pose.slice(14,22), info: { ...model.info, poses: { sit: [0,count] } } };
}
