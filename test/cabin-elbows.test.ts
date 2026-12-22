import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { cabinPassenger, cabinSit } from '../src/render/models/cabin-pose.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { elbowFit, elbowSizes } from './helpers/elbow-fit.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it.each(['base', 'dressed'])('rests each hand against the actual thigh mesh, rotating its forearm and wrist together (%s)', version => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD], models = loadModelsFromDisk(ids);
  let hands = 0;
  for (const id of ids) {
    const child = id === CHILD;
    const actor = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const seated = cabinPassenger(version === 'dressed' ? travellerFace(actor) : actor, child);
    const poses = seated.poses!, stride = seated.info.bones! * 12;
    const sizes = elbowSizes(seated, child);
    expect(sizes.length).toBe(child ? 1 : version === 'dressed' ? 9 : 5);
    for (const hand of [9, 13] as const) {
      const measured = elbowFit(seated, child, hand);
      for (const [i, size] of sizes.entries()) {
        const k = cabinSit(seated, size) * stride + hand * 12;
        expect(Math.atan2(poses[k + 9], poses[k + 5]) * 1000, id).toBeCloseTo(measured[i], 3);
      }
      let last = 0, step = 0, split = 0;
      for (let f = 0; f < seated.info.poses!.sit[1]; f++) {
        const k = f * stride + hand * 12;
        for (let j = k; j < k + 12; j++) split = Math.max(split, Math.abs(poses[j] - poses[j - 12]));
        const angle = Math.atan2(poses[k + 9], poses[k + 5]);
        if (f) step = Math.max(step, Math.abs(angle - last));
        last = angle;
        hands++;
      }
      expect(split, id).toBe(0);
      expect(step, id).toBeLessThan(0.003);
    }
  }
  expect(hands).toBe(2 * (TRAVELLERS.length * 120 + 1));
}, 30000);
