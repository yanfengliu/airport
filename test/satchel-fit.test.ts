import { Box3, Matrix4, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { aisleMotion } from '../src/render/models/aisle-motion.ts';
import { binMotion } from '../src/render/models/bin-motion.ts';
import { overheads } from '../src/render/models/cabin-bin.ts';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { CabinRig, readBone } from '../src/render/models/cabin-rig.ts';
import { checkSeat } from '../src/render/models/check-seat.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { personalStyle, travelModel, walkingGeometry } from '../src/render/models/luggage.ts';
import { PASS } from '../src/render/models/register-motion.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const ids = TRAVELLERS.map(([id]) => id);
const styles = [...new Set(Array.from({ length: 64 }, (_, i) => personalStyle(-1-i)))];
const models = loadModelsFromDisk([...ids, ...styles]);
const owners = ids.filter(id => (models.get(id)!.info.humanBase ?? id) === 'cafe-customer-ca7e8e');
const plan = cabinOf(AIRCRAFT.A320), lockers = overheads(plan, 0).bySeat;

it('keeps the moving jacket, wrists and hands outside the sling at the locker and on foot', () => {
  expect(owners).toContain('cafe-customer-ca7e8e');
  expect(owners).toContain('luxury-first-class-guest');
  expect(styles.length).toBeGreaterThanOrEqual(3);
  const phone = new Box3().setFromCenterAndSize(new Vector3(), new Vector3(PASS.width, PASS.depth, PASS.length));
  for (const id of owners) {
    const actor = withClaimMotions(models.get(id)!, 'adult'), rig = new CabinRig(actor);
    const { position, bone, slot } = actor.geometry.attributes, index = actor.geometry.index!.array;
    const parts = actor.info.parts!, strap = parts.lastIndexOf('back');
    const gear = (i: number) => parts[slot.getX(i)] === 'back' ||
      (id === 'luxury-first-class-guest' && bone.getX(i) === 0 && slot.getX(i) > strap);
    const active = [...new Set(index)], points = Array.from({ length: position.count }, () => new Vector3());
    const bag = active.filter(i => gear(i) && slot.getX(i) !== strap);
    const shell = bag.filter(i => parts[slot.getX(i)] === 'back');
    expect(shell).toHaveLength(32);
    expect(bag).toHaveLength(id === 'luxury-first-class-guest' ? 72 : 32);
    const hip = bone.getX(shell[0]);
    const box = new Box3().setFromPoints(bag.filter(i => bone.getX(i) === hip).map(i => new Vector3().fromBufferAttribute(position, i)));
    const body = active.filter(i => !gear(i)), faces: Triangle[] = [];
    for (let k = 0; k < index.length; k += 3) {
      const a = index[k], b = index[k+1], c = index[k+2];
      if (!gear(a)) faces.push(new Triangle(points[a], points[b], points[c]));
    }
    const inverse = new Matrix4(), joints = rig.pose.map(() => new Matrix4());
    const check = (pose: Float32Array, label: string) => {
      readBone(pose, hip, inverse).invert();
      for (let b = 0; b < joints.length; b++) readBone(pose, b, joints[b]).premultiply(inverse);
      for (const i of body) points[i].fromBufferAttribute(position, i).applyMatrix4(joints[bone.getX(i)]);
      if (faces.some(face => box.intersectsTriangle(face))) throw Error(id + ' intersects the bag during ' + label);
    };

    const at = new Matrix4(), idle = actor.info.poses!.pullRightIdle[0];
    // At C11 a coat triangle showed 29 mm beyond the flap while waiting to lift a roller.
    const carry = travelModel(models, 'softside-rolling-suitcase', -1)!;
    check(aisleMotion(rig, idle, 1.004, carry, at.identity(), 1).pose, 'the wait at C11');
    for (const size of [0.94, 1.059]) for (const style of styles) {
      const roller = travelModel(models, style, -1)!;
      const open = walkingGeometry(roller).attributes.position, shut = roller.geometry.attributes.position;
      const corners = Array.from({ length: open.count }, () => new Vector3());
      const surface: Triangle[] = [], indices = roller.geometry.index!.array;
      for (let k = 0; k < indices.length; k += 3) {
        surface.push(new Triangle(corners[indices[k]], corners[indices[k+1]], corners[indices[k+2]]));
      }
      const unscale = new Vector3().setScalar(1 / size);
      for (const seat of plan.seats.slice(24, 30)) {
        const bay = lockers.get(seat)!;
        aisleMotion(rig, idle, size, roller, at.identity(), 1);
        const pass = checkSeat(rig, size, bay.locker.side, 1.1, 7, 0.39)!;
        check(rig.finish(), 'the boarding pass');
        expect(box.intersectsBox(phone.clone().applyMatrix4(inverse.clone().scale(unscale).multiply(pass)))).toBe(false);
        for (const inbound of [true, false]) for (const t of [0.03, 0.19, 0.288, 0.42, 0.60, 0.83]) {
          const { retract } = aisleMotion(rig, idle, size, roller, at.identity(), 1);
          const stop = seat.x + CONFIG.turnaround.cabin.rowOffset;
          const motion = binMotion(rig, size, roller, at, bay, stop, inbound, t, retract);
          check(motion.pose, 'the lift ' + t);
          // Bring the telescoping handle and case faces into the same hip frame.
          const root = new Matrix4().makeRotationY(motion.yaw).setPosition(motion.x, 0, motion.z);
          const local = inverse.clone().scale(unscale).multiply(root.invert()).multiply(at);
          for (const [i, corner] of corners.entries()) {
            corner.fromBufferAttribute(open, i);
            corner.y += (shut.getY(i) - corner.y) * motion.retract;
            corner.applyMatrix4(local);
          }
          if (surface.some(face => box.intersectsTriangle(face))) throw Error(id + ' clips the roller during lift ' + t);
        }
      }
    }
    for (const size of [0.94, 1.059]) {
      const [first, n] = actor.info.poses!.walk;
      for (let k = 0; k < n; k++) check(aisleMotion(rig, first+k, size, undefined, at, 1, k/n).pose, 'a free stride');
    }
    const stride = rig.result.length;
    for (let k = 0; k < actor.poses!.length; k += stride) check(actor.poses!.subarray(k, k+stride), 'pose ' + k/stride);
    expect(new Set(bag.map(i => bone.getX(i)))).toEqual(new Set([0]));
    expect(box.max.x - box.min.x).toBeGreaterThan(0.16);
    expect(box.max.y - box.min.y).toBeGreaterThan(0.14);
    expect(box.max.z).toBeLessThan(-0.15);
    // The shoulder strip uses the donor's indexed rings. Both ends are
    // anchored on the hip joint and its triangles must still be local.
    const strip = active.filter(i => slot.getX(i) === strap);
    expect(strip).toHaveLength(100);
    const pins = strip.filter(i => bone.getX(i) === hip && box.containsPoint(points[i].fromBufferAttribute(position, i)));
    for (const side of [-1, 1]) expect(pins.some(i => side * points[i].x > 0.02)).toBe(true);
    let edge = 0, top = 0;
    for (let k = 0; k < index.length; k += 3) if (slot.getX(index[k]) === strap) {
      for (let j = 0; j < 3; j++) {
        const i = index[k+j], n = index[k+(j+1)%3];
        edge = Math.max(edge, points[i].fromBufferAttribute(position, i).distanceTo(points[n].fromBufferAttribute(position, n)));
        top = Math.max(top, points[i].y);
      }
    }
    expect(edge).toBeLessThan(0.17);
    expect(top).toBeGreaterThan(1.4);
    const seated = cabinPassenger(actor, false);
    expect([...new Set(seated.geometry.index!.array)].some(gear)).toBe(false);
  }
});
