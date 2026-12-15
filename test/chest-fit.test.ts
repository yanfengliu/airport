import { Matrix4, Ray, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { foundryPassengers, foundryStaff } from '../src/render/models/foundry-wardrobe.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const passengers = new Set<string>(foundryPassengers);
const models = loadModelsFromDisk([...passengers, ...Object.values(foundryStaff)]);
const performers = loadModelsFromDisk([...new Set([...models.values()].map(m => m.info.humanBase!))]);

// A small patch of the main housing, excluding straps, in the performer's
// chest coordinates. The resort camera rests on either lapel as the coat
// flexes. Sample both bearing edges in each pose.
const patches: [string, -1 | 1, number, number[]][] = [
  ['commuter-student', -1, 1.397, [-0.052]],
  ['backpacker-traveller', -1, 1.231, [0.002]],
  ['photographer-traveller', -1, 1.339, [0.072]],
  ['photographer-traveller', 1, 1.367, [0.061]],
  ['vacation-tourist', 1, 1.346, [-0.067, -0.055, 0.055, 0.067]],
  ['gate-check-in-agent', 1, 1.355, [0.012]],
  ['business-flyer', 1, 1.355, [0.012]],
  ['tsa-security-officer', 1, 1.315, [0.086]],
  ['flight-attendant', 1, 1.300, [0.016]],
];

it('measures every rigid chest attachment in the wardrobe', () => {
  // Neck pillows and the clerk's textile sash wrap the torso.
  const soft = new Set(['senior-traveller', 'family-parent-traveller', 'duty-free-clerk']);
  const attached = new Set<string>();
  for (const [id, model] of models) {
    if (soft.has(id)) continue;
    const { bone, slot } = model.geometry.attributes;
    const first = performers.get(model.info.humanBase!)!.info.parts!.length;
    for (let i = 0; i < slot.count; i++) {
      if (bone.getX(i) === 3 && slot.getX(i) >= first) attached.add(id);
    }
  }
  expect(attached.size).toBeGreaterThan(0);
  expect(new Set(patches.map(([id]) => id))).toEqual(attached);
});

it.each(patches)('fits %s on the chest (direction %i) through every pose', (id, sign, y, xs) => {
  const raw = models.get(id)!, performer = performers.get(raw.info.humanBase!)!;
  const m = withClaimMotions(raw, passengers.has(id) ? 'adult' : undefined);
  const { position, bone, slot } = m.geometry.attributes, index = m.geometry.index!.array;
  const faces: [number, number, number, boolean][] = [], used = new Set<number>();
  for (let k = 0; k < index.length; k += 3) {
    const a = index[k], b = index[k + 1], c = index[k + 2];
    // The catalog adds its slots after the original performer's palette.
    const item = slot.getX(a) >= performer.info.parts!.length;
    if (item) {
      if (bone.getX(a) !== 3 || sign * position.getZ(a) < 0.02) continue;
    } else {
      if (Math.max(bone.getX(a), bone.getX(b), bone.getX(c)) > 5) continue;
      if (!['coat', 'top', 'Catalog cloth', 'body', 'neck', 'hair'].includes(m.info.parts![slot.getX(a)])) continue;
    }
    used.add(a);
    used.add(b);
    used.add(c);
    faces.push([a, b, c, item]);
  }
  const points = Array.from({ length: position.count }, () => new Vector3());
  const joints = Array.from({ length: 6 }, () => new Matrix4());
  const inverse = new Matrix4(), ray = new Ray(), hit = new Vector3();
  const atlas = m.poses!, stride = m.info.bones! * 12, frames = atlas.length / stride;
  expect(frames).toBeGreaterThan(0);
  let low = Infinity, high = -Infinity;
  for (let f = 0; f < frames; f++) {
    for (let j = 0; j < joints.length; j++) {
      const k = f * stride + 12 * j;
      joints[j].set(
        atlas[k], atlas[k+1], atlas[k+2], atlas[k+3], atlas[k+4], atlas[k+5], atlas[k+6], atlas[k+7],
        atlas[k+8], atlas[k+9], atlas[k+10], atlas[k+11], 0, 0, 0, 1,
      );
    }
    inverse.copy(joints[3]).invert();
    for (const joint of joints) joint.premultiply(inverse);
    for (const i of used) points[i].fromBufferAttribute(position, i).applyMatrix4(joints[bone.getX(i)]);
    let nearest = Infinity;
    for (const x of xs) {
      ray.origin.set(x, y, 0);
      ray.direction.set(0, 0, sign);
      let shirt = -Infinity, gear = Infinity;
      for (const [a, b, c, item] of faces) {
        if (!ray.intersectTriangle(points[a], points[b], points[c], false, hit)) continue;
        if (item) gear = Math.min(gear, sign * hit.z);
        else shirt = Math.max(shirt, sign * hit.z);
      }
      nearest = Math.min(nearest, gear - shirt);
    }
    low = Math.min(low, nearest);
    high = Math.max(high, nearest);
  }
  // Allow the cloth to give by 12 mm. A missing surface makes high infinite.
  expect(low).toBeGreaterThan(-0.012);
  expect(high).toBeLessThan(0.002);
});
