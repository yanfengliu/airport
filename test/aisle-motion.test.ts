import { Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { TRAVELLERS, CHILD } from '../src/render/dynamic/people-layer.ts';
import { placeTravelBag } from '../src/render/dynamic/travel-bag.ts';
import { CabinRig } from '../src/render/models/cabin-rig.ts';
import { aisleMotion, aisleStride } from '../src/render/models/aisle-motion.ts';
import { claimPalm, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { personalStyle, pulledGrip, travelModel } from '../src/render/models/luggage.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const ids = [...TRAVELLERS.map(([id]) => id), CHILD];
const bags = [...new Set(Array.from({ length: 64 }, (_, i) => personalStyle(-i - 1)))];
const models = loadModelsFromDisk([...ids, ...bags]);

it('keeps both shoulders between the armrests and a grounded roller clear of two successive strides', () => {
  const gap = CONFIG.turnaround.bridge;
  const half = Math.min(...Object.values(AIRCRAFT).flatMap(t => cabinOf(t).seats.map(s =>
    Math.abs(s.y - s.aisle) - s.width / 2)));
  const matrix = new Matrix4(), point = new Vector3();
  let width = 0, floor = 0, leading = 0, heel = 0, caseTail = 0, caseNose = Infinity, head = 0;
  for (const id of ids) {
    const actor = withClaimMotions(models.get(id)!, id === CHILD ? 'child' : 'adult');
    const rig = new CabinRig(actor);
    const { position, bone } = actor.geometry.attributes;
    const indices = [...new Set(actor.geometry.index!.array)];
    const foot = rig.bind[16].clone();
    const origin = new Vector3();
    for (const size of id === CHILD ? [1] : [0.94, 1.059]) {
      for (const style of id === CHILD ? [''] : ['', ...bags]) {
        const roller = style ? travelModel(models, style, -1)! : undefined;
        const [first, frames] = actor.info.poses![roller ? 'pullRight' : 'walk'];
        for (let i = 0; i <= 24; i++) {
          const frame = i === 24 ? actor.info.poses![roller ? 'pullRightIdle' : 'stand'][0] : first + i % frames;
          const phase = i / 24;
          const { pose } = aisleMotion(rig, frame, size, roller, matrix.identity(), 1, phase);
          let lowest = Infinity;
          for (const j of indices) {
            const k = 12 * bone.getX(j);
            const x = position.getX(j), y = position.getY(j), z = position.getZ(j);
            const u = size * (pose[k] * x + pose[k+1] * y + pose[k+2] * z + pose[k+3]);
            const h = size * (pose[k+4] * x + pose[k+5] * y + pose[k+6] * z + pose[k+7]);
            const v = size * (pose[k+8] * x + pose[k+9] * y + pose[k+10] * z + pose[k+11]);
            width = Math.max(width, Math.abs(u));
            lowest = Math.min(lowest, h);
            head = Math.max(head, h);
            if (h < 0.56) {
              leading = Math.max(leading, v);
              heel = Math.max(heel, -v);
            }
          }
          floor = Math.max(floor, Math.abs(lowest));
          if (i <= 12) {
            point.copy(foot).applyMatrix4(rig.pose[16]).multiplyScalar(size);
            point.z += phase * aisleStride(size) * (id === CHILD ? 0.76 : 1);
            if (!i) origin.copy(point);
            expect(point.distanceTo(origin), id).toBeLessThan(1e-5);
          }
          if (roller && !i) {
            roller.geometry.computeBoundingBox();
            const box = roller.geometry.boundingBox!.clone().applyMatrix4(matrix);
            width = Math.max(width, -box.min.x, box.max.x);
            floor = Math.max(floor, Math.abs(box.min.y));
            caseTail = Math.max(caseTail, -box.min.z);
            caseNose = Math.min(caseNose, -box.max.z);
          }
        }
      }
    }
  }
  expect(width).toBeLessThan(half - 0.008);
  expect(head).toBeLessThan(1.98);
  expect(floor).toBeLessThan(0.001);
  expect(caseNose - heel).toBeGreaterThan(0.025);
  expect(gap.rollerSpacing - caseTail - leading).toBeGreaterThan(0.025);
  expect(gap.fileSpacing - heel - leading).toBeGreaterThan(0.025);
});

it('keeps the right hand on every telescoping handle through the turn from the bridge', () => {
  const matrix = new Matrix4(), grip = new Vector3(), hand = new Vector3();
  let error = 0;
  expect(bags.length).toBeGreaterThanOrEqual(3);
  for (const [id] of TRAVELLERS) {
    const actor = withClaimMotions(models.get(id)!, 'adult'), rig = new CabinRig(actor);
    for (const style of bags) for (const size of [0.94, 1.059]) for (const walk of [true, false]) {
      const bag = travelModel(models, style, -1)!;
      const [first, frames] = actor.info.poses![walk ? 'pullRight' : 'pullRightIdle'];
      const live = { ...actor, poses: rig.result };
      for (let i = 0; i <= 12; i++) {
        const frame = first + i % frames;
        placeTravelBag(matrix, models, style, actor, frame, size, 0, 0, 0, -Math.PI / 2, 0, 0, 0, walk, false, -1);
        const { retract } = aisleMotion(rig, frame, size, bag, matrix, i / 12);
        pulledGrip(bag, grip).lerp(new Vector3(...bag.info.grip!), retract).applyMatrix4(matrix);
        claimPalm(live, 0, 1, hand).multiplyScalar(size);
        error = Math.max(error, hand.distanceTo(grip));
      }
    }
  }
  expect(error).toBeLessThan(0.0001);
});
