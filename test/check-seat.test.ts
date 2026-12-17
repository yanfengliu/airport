import { Box3, Matrix4, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { aisleMotion } from '../src/render/models/aisle-motion.ts';
import { CabinRig } from '../src/render/models/cabin-rig.ts';
import { checkSeat } from '../src/render/models/check-seat.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { personalStyle, travelModel } from '../src/render/models/luggage.ts';
import { PASS } from '../src/render/models/register-motion.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const style = personalStyle(-1), names = TRAVELLERS.map(([id]) => id);
const models = loadModelsFromDisk([...names, style]);
const roller = travelModel(models, style, -1)!;
const at = new Matrix4();

function check(id: string) {
  const rig = new CabinRig(withClaimMotions(models.get(id)!, 'adult'));
  function idle(size: number) {
    aisleMotion(rig, rig.actor.info.poses!.pullRightIdle[0], size, roller, at, 1);
  }
  return { rig, idle };
}

it('keeps hold of the roller and looks towards the correct side without using a phone on a brief pause', () => {
  const { rig, idle } = check(names[0]);
  for (const side of [-1, 1]) {
    idle(1);
    const head = new Vector3(0, 0, 1).transformDirection(rig.pose[5]);
    const hand = rig.pose[13].clone();
    expect(checkSeat(rig, 1, side, 0.51, 1.5, 0.1)).toBeUndefined();
    const glance = new Vector3(0, 0, 1).transformDirection(rig.pose[5]);
    expect(side * (glance.x - head.x)).toBeLessThan(-0.2);
    expect(glance.y).toBeGreaterThan(head.y);
    expect(rig.pose[13]).toEqual(hand);
    for (const t of [0, 7]) {
      idle(1);
      const pose = rig.finish().slice();
      expect(checkSeat(rig, 1, side, t, 7, 0.1)).toBeUndefined();
      expect(rig.finish()).toEqual(pose);
    }
  }
});

it('keeps the handset on one supporting hand and clear of every moving cuff', () => {
  const half = new Vector3(PASS.width, PASS.depth, PASS.length).multiplyScalar(0.5);
  const box = new Box3(half.clone().negate(), half), triangle = new Triangle();
  const inverse = new Matrix4();
  let tested = 0, worst = 0, contacts = 0, speed = 0;
  for (const id of names) {
    const { rig, idle } = check(id);
    const { attributes: { position, bone }, index } = rig.actor.geometry;
    const faces = index!.array, vertices = new Map<number, Vector3>();
    const arm: number[] = [];
    for (let k = 0; k < faces.length; k += 3) {
      if (![0, 1, 2].some(i => [7, 8, 9].includes(bone.getX(faces[k + i])))) continue;
      for (let i = k; i < k + 3; i++) vertices.set(faces[i], new Vector3());
      arm.push(k);
    }
    for (const size of [0.94, 1.059]) {
      let previous: Vector3 | undefined;
      const dt = 1 / 120;
      for (let i = 0; i <= 80; i++) {
        idle(size);
        const handset = checkSeat(rig, size, 1, 0.40 + i * dt, 7, 0.31)!;
        const centre = new Vector3().setFromMatrixPosition(handset);
        if (previous) speed = Math.max(speed, centre.distanceTo(previous) / dt);
        previous = centre;
        inverse.copy(handset).invert();
        let gap = Infinity;
        for (const [j, v] of vertices) {
          const b = bone.getX(j);
          v.fromBufferAttribute(position, j).applyMatrix4(rig.pose[b]).multiplyScalar(size).applyMatrix4(inverse);
          if (b === 9) gap = Math.min(gap, box.distanceToPoint(v));
        }
        for (const k of arm) {
          triangle.set(vertices.get(faces[k])!, vertices.get(faces[k + 1])!, vertices.get(faces[k + 2])!);
          if (box.intersectsTriangle(triangle)) contacts++;
        }
        worst = Math.max(worst, gap);
        tested++;
      }
    }
  }
  expect(tested).toBeGreaterThan(3000);
  expect(worst).toBeLessThan(0.0002);
  expect(contacts).toBe(0);
  expect(speed).toBeGreaterThan(0.4);
  expect(speed).toBeLessThan(0.8);
});
