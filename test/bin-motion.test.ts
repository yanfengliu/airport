import { Box3, Matrix4, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { aisleMotion } from '../src/render/models/aisle-motion.ts';
import { binMotion } from '../src/render/models/bin-motion.ts';
import { overheads, SHELF } from '../src/render/models/cabin-bin.ts';
import { CabinRig } from '../src/render/models/cabin-rig.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import type { Model } from '../src/render/models/library.ts';
import { personalStyle, travelModel, walkingGeometry } from '../src/render/models/luggage.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

// Use the actual surface, including the moving bar. The space between
// the rods and the fixed loops is empty even when it is inside the box.
function distanceToCase(bag: Model) {
  const { attributes: { position }, index } = bag.geometry;
  const extended = walkingGeometry(bag).attributes.position;
  const points = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
  const moving = points.map((point, i) => ({ point, high: extended.getY(i), low: point.y }))
    .filter(({ high, low }) => high !== low);
  const faces: Triangle[] = [];
  for (let i = 0; i < index!.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map(j => index!.getX(i + j));
    faces.push(new Triangle(points[a], points[b], points[c]));
  }
  const hit = new Vector3();
  return (hands: Vector3[], slide: number) => {
    for (const { point, high, low } of moving) point.y = high + (low - high) * slide;
    let gap = Infinity;
    for (const face of faces) for (const hand of hands) {
      const d = face.closestPointToPoint(hand, hit).distanceTo(hand);
      gap = Math.min(gap, d);
      if (gap < 0.002) return gap;
    }
    return gap;
  };
}

it('keeps a hand on the case until it is supported, both elbows connected and both shoes on the carpet', () => {
  const cabin = cabinOf(AIRCRAFT.A320);
  const bays = overheads(cabin, 0).bySeat;
  const styles = [...new Set(Array.from({ length: 64 }, (_, i) => personalStyle(-1 - i)))];
  const models = loadModelsFromDisk([...styles, ...TRAVELLERS.map(([id]) => id)]);
  const cases = styles.map(style => {
    const bag = travelModel(models, style, -1)!;
    return { bag, distance: distanceToCase(bag) };
  });
  expect(cases.length).toBeGreaterThanOrEqual(3);
  const at = new Matrix4(), root = new Matrix4(), inv = new Matrix4(), lid = new Matrix4();
  const v = new Vector3(), p = new Vector3(), caseBox = new Box3();
  const tips = [new Vector3(), new Vector3()];
  let neck = 0, shoulder = 0, reach = Infinity, lifts = 0;
  let heel = 0, gap = 0, joint = 0, aisle = 0, sleeve = 0, transfer = 0, samples = 0, door = Infinity;
  for (const [n, [id]] of TRAVELLERS.entries()) {
    const actor = withClaimMotions(models.get(id)!, 'adult'), rig = new CabinRig(actor);
    const { position, bone } = actor.geometry.attributes;
    const vertices = [...new Set(actor.geometry.index!.array)].map(i =>
      ({ b: bone.getX(i), point: new Vector3().fromBufferAttribute(position, i) }));
    for (const size of [0.94, 1.059]) for (const inbound of [false, true]) for (const { bag, distance } of cases) {
      const seat = cabin.seats[24 + (n % 3) + (size < 1 ? 0 : 3)], bay = bays.get(seat)!;
      const stop = seat.x + CONFIG.turnaround.cabin.rowOffset;
      const hand = (inbound ? 1 : -1) * bay.locker.side;
      const frame = actor.info.poses!.pullRightIdle[0];
      caseBox.copy(bag.geometry.boundingBox!);
      caseBox.expandByScalar(-0.006);
      for (const t of [0, 0.02, 0.12, 0.245, 0.29, 0.355, 0.405, 0.485, 0.548, 0.57, 0.64, 0.70, 0.73, 0.88, 1]) {
        const base = aisleMotion(rig, frame, size, bag, at.identity(), 1);
        const before = t ? undefined : base.pose.slice();
        const m = binMotion(rig, size, bag, at, bay, stop, inbound, t, base.retract);
        if (before) for (const [i, e] of before.entries()) transfer = Math.max(transfer, Math.abs(m.pose[i] - e));
        root.makeRotationY(m.yaw).setPosition(m.x, 0, m.z).scale(v.setScalar(size));
        inv.copy(at).invert();
        lid.makeRotationX(-m.open * Math.PI / 2);
        const low = [Infinity, Infinity];
        tips.forEach(tip => tip.set(-hand * Infinity, 0, 0));
        for (const { b, point } of vertices) {
          v.copy(point).applyMatrix4(rig.pose[b]).applyMatrix4(root);
          if (v.y < 1.31) aisle = Math.max(aisle, Math.abs(v.z));
          if (b === 16 || b === 17) low[0] = Math.min(low[0], v.y);
          if (b === 20 || b === 21) low[1] = Math.min(low[1], v.y);
          if (b === 9 || b === 13) {
            const tip = tips[+(b === 13)];
            if (hand * v.x > hand * tip.x) tip.copy(v);
          } else if (b >= 6 && b <= 12 && t >= 0.245 && t < 0.75) {
            if (caseBox.containsPoint(p.copy(v).applyMatrix4(inv))) sleeve++;
          }
          if (v.y > 1.67 && Math.abs(v.x + bay.locker.side * (bay.locker.x - stop)) < bay.locker.length / 2) {
            p.set(v.x, v.y - SHELF.hinge, v.z - SHELF.front).applyMatrix4(lid);
            if (p.y < 0 && p.y > -0.381) door = Math.min(door, Math.abs(p.z));
          }
        }
        if (t >= 0.245 && t <= 0.73) {
          gap = Math.max(gap, distance(tips.map(tip => tip.applyMatrix4(inv)), m.retract));
          samples++;
        }
        heel = Math.max(heel, ...low.map(Math.abs));
        // Lowering just the face can put both eyes inside the coat.
        // The neck, skull and jaw should still meet at their pivots.
        for (const [parent, child] of [[3, 4], [4, 5], [5, 22]]) {
          const anchor = p.copy(rig.bind[child]).applyMatrix4(rig.pose[parent]);
          neck = Math.max(neck, anchor.distanceTo(rig.joint(child)));
        }
        if (m.open > 0 && m.open < 1) {
          // While raising or lowering the lid, the free hand passes
          // alongside the head. Check both shoulders against the coat.
          const free = +(hand > 0);
          const centre = p.copy(rig.palms[free]).applyMatrix4(rig.pose[free ? 13 : 9]).applyMatrix4(root);
          reach = Math.min(reach, hand * (rig.joint(5).applyMatrix4(root).x - centre.x));
          for (const i of [7, 11]) {
            const anchor = p.copy(rig.bind[i]).applyMatrix4(rig.pose[i-1]);
            shoulder = Math.max(shoulder, anchor.distanceTo(rig.joint(i)));
          }
          lifts++;
        }
        for (const i of [8, 9, 12, 13]) {
          const prev = p.copy(rig.bind[i]).applyMatrix4(rig.pose[i-1]);
          joint = Math.max(joint, prev.distanceTo(rig.joint(i)));
        }
      }
    }
  }
  expect(samples).toBeGreaterThan(2400);
  expect(lifts).toBeGreaterThan(480);
  expect(neck).toBeLessThan(0.005);
  expect(shoulder).toBeLessThan(0.11);
  expect(reach).toBeGreaterThan(0.18);
  expect(transfer).toBeLessThan(1e-6);
  expect(joint).toBeLessThan(1e-5);
  expect(heel).toBeLessThan(0.001);
  expect(aisle).toBeLessThan(0.27);
  expect(door).toBeGreaterThan(0.016);
  expect(gap).toBeLessThan(0.012);
  expect(sleeve).toBe(0);
});
