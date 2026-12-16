// In a low hold the handler squats on the sill, feet flat and knees apart, with
// the grip and the shell of the case out in front of both legs.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { claimRig, withClaimMotions } from '../models/claim-motion.ts';
import source from '../models/claim-motion-v1.json' with { type: 'json' };
import type { Model } from '../models/library.ts';

/** Intersect the reach of the two limbs, bending towards pole. */
function bend(a: Vector3, b: Vector3, upper: number, lower: number, pole: Vector3): Vector3 {
  const axis = b.clone().sub(a), span = axis.length();
  axis.divideScalar(span);
  const along = (upper * upper - lower * lower + span * span) / (2 * span);
  pole.addScaledVector(axis, -axis.dot(pole)).normalize();
  return a.clone().addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along)));
}

const workers = new WeakMap<Model, Model>();
export function holdWorker(model: Model): Model {
  const cached = workers.get(model);
  if (cached) return cached;
  const actor = withClaimMotions(model), motion = actor.poses!, info = actor.info;
  const offsets = claimRig(model);
  if (!offsets || !info.poses?.pickup || info.bones !== source.parents.length) return actor;
  const bones = info.bones, row = bones * 12, frames = 24;
  const first = motion.length / row, table = new Float32Array(motion.length + frames * row);
  table.set(motion);
  const rest: Vector3[] = [];
  for (const [i, parent] of source.parents.entries()) {
    const p = new Vector3().fromArray(offsets, i * 3);
    rest.push(parent < 0 ? p : p.add(rest[parent]));
  }
  const unit = new Vector3(1, 1, 1), rad = Math.PI / 180;
  const pivot = (bind: Vector3, at: Vector3, q: Quaternion) =>
    new Matrix4().compose(at, q, unit).multiply(new Matrix4().makeTranslation(-bind.x, -bind.y, -bind.z));
  const point = (bone: number, tip: Vector3, from: Vector3, to: Vector3) => pivot(rest[bone], from,
    new Quaternion().setFromUnitVectors(tip.clone().sub(rest[bone]).normalize(), to.clone().sub(from).normalize()));
  // Grip at the centre of the glove, as claimPalm does when it places the bag.
  const p = model.geometry.getAttribute('position'), joints = model.geometry.getAttribute('bone');
  const palm = new Vector3(), v = new Vector3();
  let n = 0;
  for (let i = 0; i < p.count; i++) if (joints.getX(i) === 9) { palm.add(v.fromBufferAttribute(p, i)); n++; }
  palm.divideScalar(n || 1);
  for (let f = 0; f < frames; f++) {
    const t = f / (frames - 1);
    // Turn the reaching shoulder towards the handle and follow the shell with the eyes.
    const trunk = new Quaternion().setFromEuler(new Euler((52 + 8*t) * rad, -23 * rad, 0, 'YXZ'));
    const torso = pivot(rest[0], new Vector3(0, .365, 0), trunk);
    const head = pivot(rest[5], rest[5].clone().applyMatrix4(torso),
      new Quaternion().setFromEuler(new Euler((60 - 9*t) * rad, (25 - 10*t) * rad, 0, 'YXZ')));
    const pose = rest.map((_, i) => i === 5 || i >= 22 ? head : torso);
    for (const side of [1,-1]) {
      const thigh = side > 0 ? 14 : 18, shin = thigh + 1, foot = thigh + 2;
      const hip = rest[thigh].clone().applyMatrix4(torso);
      // These two rigs stand flat in bind space. Preserve each ankle height and
      // solve from the moving hip to the planted foot, with the toes turned out.
      const ankle = new Vector3(.215 * side, rest[foot].y, .08);
      const knee = bend(hip, ankle, rest[thigh].distanceTo(rest[shin]), rest[shin].distanceTo(rest[foot]), new Vector3(.58 * side, 0, 1));
      pose[thigh] = point(thigh, rest[shin], hip, knee);
      pose[shin] = point(shin, rest[foot], knee, ankle);
      pose[foot + 1] = pose[foot] = pivot(rest[foot], ankle, new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), side * .18));

      const upper = side > 0 ? 7 : 11, fore = upper + 1, hand = upper + 2;
      const shoulder = rest[upper].clone().applyMatrix4(torso);
      // The case extends towards the nose from the left glove. Leave room for a
      // 0.995 m ski bag. The right hand steadies the worker over the knee.
      const target = new Vector3(-.164, .287 - .050*t, .68 + .031*t);
      const wrist = side > 0 ? target.clone().addScaledVector(new Vector3(-.62,.64,-.45).normalize(), rest[hand].distanceTo(palm))
        : new Vector3(-.315, .50, .425);
      const elbow = bend(shoulder, wrist, rest[upper].distanceTo(rest[fore]), rest[fore].distanceTo(rest[hand]),
        side > 0 ? new Vector3(-1,.12,1.5) : new Vector3(-.1,.7,.5));
      pose[upper] = point(upper, rest[fore], shoulder, elbow);
      pose[fore] = point(fore, rest[hand], elbow, wrist);
      pose[hand] = side > 0 ? point(hand, palm, wrist, target) : pose[fore];
    }
    for (const [b, transform] of pose.entries()) {
      const dst = (first + f) * row + b * 12;
      for (let i = 0; i < 12; i++) table[dst+i] = transform.elements[(i % 4) * 4 + Math.floor(i / 4)];
    }
  }
  const result = { ...actor, poses:table, info:{...info, poses:{...info.poses, holdReach:[first,frames] as [number,number]}} };
  workers.set(model,result);
  return result;
}
