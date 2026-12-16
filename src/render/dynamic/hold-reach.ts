// The worker inside the low loose-baggage hold sits on the sill to receive or send a case.
// Combine the registered seated lower body with the same registered pickup used at the cart.
import { Vector3 } from 'three';
import { withClaimMotions } from '../models/claim-motion.ts';
import type { Model } from '../models/library.ts';

const workers = new WeakMap<Model, Model>();
export function holdWorker(model: Model): Model {
  const cached = workers.get(model);
  if (cached) return cached;
  const actor = withClaimMotions(model), motion = actor.poses!, info = actor.info;
  if (!info.poses?.pickup || !info.poses.sit) return actor;
  const bones = info.bones!, row = bones * 12, [pickup, frames] = info.poses.pickup, [sit] = info.poses.sit;
  const first = motion.length / row, table = new Float32Array(motion.length + frames * row);
  table.set(motion);
  const p = model.geometry.getAttribute('position'), joints = model.geometry.getAttribute('bone');
  const hips = new Vector3(), v = new Vector3();
  let n = 0;
  for (let i=0; i<p.count; i++) if (joints.getX(i) === 0) { hips.add(v.fromBufferAttribute(p,i)); n++; }
  hips.divideScalar(n || 1);
  const root = (frame: number, axis: number) => {
    const k = frame * row + axis * 4;
    return motion[k]*hips.x + motion[k+1]*hips.y + motion[k+2]*hips.z + motion[k+3];
  };
  // Fold the trunk forward about the seated hips. Rotate the complete upper body
  // including the reaching hands so the case still follows the same palm.
  const py = root(sit, 1), pz = root(sit, 2);
  const lean = 52 * Math.PI / 180, c = Math.cos(lean), s = Math.sin(lean);
  for (let f = 0; f < frames; f++) {
    const source = pickup + f, delta = [0,1,2].map(axis => root(sit,axis) - root(source,axis));
    for (let bone = 0; bone < bones; bone++) {
      // The compatible library rig has both complete leg chains in joints 14–21.
      const seated = bone >= 14 && bone <= 21, at = (seated ? sit : source) * row + bone*12;
      const dst = (first+f)*row + bone*12;
      table.set(motion.subarray(at,at+12),dst);
      if (seated) continue;
      for (let axis = 0; axis < 3; axis++) table[dst + axis*4+3] += delta[axis];
      for (let col = 0; col < 4; col++) {
        const y = dst + col + 4, z = y + 4;
        const a = table[y], b = table[z];
        table[y] = c*a - s*b;
        table[z] = s*a + c*b;
      }
      table[dst+7] += py - c*py + s*pz;
      table[dst+11] += pz - s*py - c*pz;
    }
  }
  const result = { ...actor, poses:table, info:{...info, poses:{...info.poses, holdReach:[first,frames] as [number,number]}} };
  workers.set(model,result);
  return result;
}
