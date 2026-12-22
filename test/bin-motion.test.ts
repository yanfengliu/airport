import { Box3, Matrix4, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { aisleMotion } from '../src/render/models/aisle-motion.ts';
import { binMotion } from '../src/render/models/bin-motion.ts';
import { overheads, SHELF } from '../src/render/models/cabin-bin.ts';
import { CabinRig } from '../src/render/models/cabin-rig.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import type { Model } from '../src/render/models/library.ts';
import { lockerDoor } from '../src/render/models/locker-shell.ts';
import { personalStyle, travelModel, walkingGeometry } from '../src/render/models/luggage.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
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
          // The working fingertips follow the rolled surface of the door.
          // The rest of the body keeps its original clearance from the panel.
          const operating = b === (hand > 0 ? 13 : 9) && m.open > 0 && m.open < 1;
          if (!operating && v.y > 1.67 && Math.abs(v.x + bay.locker.side * (bay.locker.x - stop)) < bay.locker.length / 2) {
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

// Measure the continuous moulded skin. Hinge bosses and the central
// catch have their own short faces, outside the run of the grip.
function rolledLip(length: number) {
  const shell = lockerDoor(-1).build();
  const { attributes: { position }, index } = shell;
  const faces: Triangle[] = [];
  for (let i = 0; i < index!.count; i += 3) {
    const vertices = [0, 1, 2].map(j => new Vector3().fromBufferAttribute(position, index!.getX(i+j)));
    if (Math.min(...vertices.map(p => p.y)) > -0.335) continue;
    if (Math.max(...vertices.map(p => p.x)) - Math.min(...vertices.map(p => p.x)) < 0.9) continue;
    for (const p of vertices) p.x *= length;
    faces.push(new Triangle(vertices[0], vertices[1], vertices[2]));
  }
  shell.dispose();
  return faces;
}

it('rolls the working fingers around the real door skin and stops at the limits of each arm', () => {
  const cabin = cabinOf(AIRCRAFT.A320), bays = overheads(cabin, 0).bySeat;
  const models = loadModelsFromDisk([personalStyle(-1), ...TRAVELLERS.map(([id]) => id)]);
  const bag = travelModel(models, personalStyle(-1), -1)!;
  const lip = rolledLip(bays.get(cabin.seats[24])!.locker.length);
  const at = new Matrix4(), root = new Matrix4(), local = new Matrix4(), scale = new Vector3();
  const p = new Vector3(), hit = new Vector3(), normal = new Vector3();
  let pressed = 0, space = Infinity, shoulder = 0, over = 0, wall = Infinity;
  const gap = [0, 0];
  for (const [id] of TRAVELLERS) {
    const raw = withClaimMotions(models.get(id)!, 'adult');
    for (const [dressed, actor] of [raw, travellerFace(raw)].entries()) {
      const rig = new CabinRig(actor), { bone, position } = actor.geometry.attributes;
      const hands = [9, 13].map(b => [...new Set(actor.geometry.index!.array)].filter(i => bone.getX(i) === b)
        .map(i => new Vector3().fromBufferAttribute(position, i)));
      for (const size of [0.94, 1.059]) for (const inbound of [false, true]) {
        const seat = cabin.seats[size < 1 ? 24 : 27], bay = bays.get(seat)!;
        const stop = seat.x + CONFIG.turnaround.cabin.rowOffset;
        const hand = (inbound ? 1 : -1) * bay.locker.side > 0 ? 13 : 9;
        for (const t of [0.072, 0.099, 0.12, 0.144, 0.17, 0.192, 0.83, 0.866, 0.88, 0.899, 0.92, 0.94]) {
          const idle = aisleMotion(rig, actor.info.poses!.pullRightIdle[0], size, bag, at.identity(), 1);
          const m = binMotion(rig, size, bag, at, bay, stop, inbound, t, idle.retract);
          root.makeRotationY(m.yaw).setPosition(m.x, 0, m.z).scale(scale.setScalar(size)).multiply(rig.pose[hand]);
          const angle = m.open * Math.PI / 2;
          local.makeRotationX(-angle);
          // The pressure direction turns from forward to upward as the
          // door swings. In the lid frame these two rotations add.
          normal.set(0, Math.sin(2 * angle), Math.cos(2 * angle));
          const front = Math.min(...lip.flatMap(f => [f.a, f.b, f.c].map(v => v.dot(normal))));
          let nearest = Infinity;
          for (const v of hands[+(hand === 13)]) {
            p.copy(v).applyMatrix4(root);
            if (p.y <= SHELF.floor && p.y >= SHELF.floor - 0.025) wall = Math.min(wall, SHELF.front - 0.013 - p.z);
            p.set(p.x + bay.locker.side * (bay.locker.x - stop), p.y - SHELF.hinge, p.z - SHELF.front).applyMatrix4(local);
            space = Math.min(space, front - p.dot(normal));
            if (p.dot(normal) < front - 0.02) continue;
            for (const tri of lip) nearest = Math.min(nearest, tri.closestPointToPoint(p, hit).distanceTo(p));
          }
          // On the short rig the spring carries the last part of the arc.
          // Still require positive opening and closing contact at the rail.
          if (rig.bind[hand-2].y > 1.25 || m.open < 0.45) {
            gap[dressed] = Math.max(gap[dressed], nearest);
            pressed++;
          }
          const anchor = rig.bind[hand-2].clone().applyMatrix4(rig.pose[hand-3]);
          shoulder = Math.max(shoulder, anchor.distanceTo(rig.joint(hand-2)));
          for (const i of [hand-1, hand]) {
            over = Math.max(over, rig.joint(i).distanceTo(rig.joint(i-1)) - rig.bind[i].distanceTo(rig.bind[i-1]));
          }
        }
      }
    }
  }
  expect(pressed).toBeGreaterThan(1900);
  expect(shoulder).toBeLessThan(0.11);
  expect(over).toBeLessThan(0.0001);
  expect(wall).toBeGreaterThan(0);
  expect(space).toBeGreaterThan(0);
  expect(gap[0]).toBeLessThan(0.016);
  expect(gap[1]).toBeLessThan(0.012);
});

it('keeps the fitted skeleton continuous when the arriving stride gives way to the reach', () => {
  const cabin = cabinOf(AIRCRAFT.A21N), bays = overheads(cabin, 0).bySeat;
  const actors = ['passenger-ac425a', 'spectator-d086fe'];
  const style = personalStyle(-1321);
  const models = loadModelsFromDisk([...actors, style]);
  const bag = travelModel(models, style, -1321)!;
  const at = new Matrix4();
  let jump = 0;
  for (const id of actors) {
    const actor = travellerFace(withClaimMotions(models.get(id)!, 'adult'));
    const rig = new CabinRig(actor);
    for (const inbound of [false, true]) for (const label of ['26F', '26A']) {
      const seat = cabin.seats.find(s => s.label === label)!;
      const bay = bays.get(seat)!, size = id === actors[0] ? .972 : .94;
      const sample = (t: number) => {
        const idle = aisleMotion(rig, actor.info.poses!.pullRightIdle[0], size, bag, at.identity(), 1);
        const m = binMotion(rig, size, bag, at, bay, seat.x + CONFIG.turnaround.cabin.rowOffset,
          inbound, t, idle.retract, !inbound);
        const root = new Matrix4().makeRotationY(m.yaw).setPosition(m.x, 0, m.z).scale(new Vector3().setScalar(size));
        return [0, 3, 5, 8, 9, 12, 13, 15, 16, 19, 20].map(b => rig.joint(b).applyMatrix4(root));
      };
      for (const t of [.048, .056, .072, .135, .917, .94, .947]) {
        const a = sample(t - .000001), b = sample(t + .000001);
        a.forEach((p,i) => { jump = Math.max(jump, p.distanceTo(b[i])); });
      }
    }
  }
  expect(jump).toBeLessThan(.00025);
});

it('supports the lift with both dressed hands, clears the shelf and can finish facing it on planted feet', () => {
  const cabin = cabinOf(AIRCRAFT.A320), bays = overheads(cabin, 0).bySeat;
  const styles = [...new Set(Array.from({ length: 64 }, (_, i) => personalStyle(-1-i)))];
  const models = loadModelsFromDisk([...styles, ...TRAVELLERS.map(([id]) => id)]);
  const cases = styles.map(style => {
    const bag = travelModel(models, style, -1)!;
    return { bag, distance: distanceToCase(bag) };
  });
  const at = new Matrix4(), root = new Matrix4(), inverse = new Matrix4(), part = new Matrix4();
  const v = new Vector3(), tips = [new Vector3(), new Vector3()];
  let together = 0, gap = 0, two = 0, clear = Infinity, heel = 0, drift = 0;
  for (const [n, [id]] of TRAVELLERS.entries()) {
    const actor = travellerFace(withClaimMotions(models.get(id)!, 'adult')), rig = new CabinRig(actor);
    const { bone, position } = actor.geometry.attributes;
    const points = Array.from({ length: rig.bind.length }, () => [] as Vector3[]);
    for (const i of new Set(actor.geometry.index!.array)) points[bone.getX(i)].push(new Vector3().fromBufferAttribute(position, i));
    for (const size of [0.94, 1.059]) for (const inbound of [false, true]) for (const { bag, distance } of cases) {
      const seat = cabin.seats[24 + n % 3 + (size < 1 ? 0 : 3)], bay = bays.get(seat)!;
      const stop = seat.x + CONFIG.turnaround.cabin.rowOffset, trail = (inbound ? 1 : -1) * bay.locker.side;
      for (const t of [0.22, 0.33, 0.415, 0.48, 0.55, 0.617, 0.651, 0.674, 0.73, 0.756, 0.776, 0.792, 0.805, 1]) {
        const idle = aisleMotion(rig, actor.info.poses!.pullRightIdle[0], size, bag, at.identity(), 1);
        const m = binMotion(rig, size, bag, at, bay, stop, inbound, t, idle.retract, !inbound);
        root.makeRotationY(m.yaw).setPosition(m.x, 0, m.z).scale(v.setScalar(size));
        if (t === 1) {
          if (inbound) continue;
          drift = Math.max(drift, Math.abs(m.yaw), Math.abs(m.x), Math.abs(m.z), m.row);
          for (const foot of [16, 20]) {
            let low = Infinity;
            for (const b of [foot, foot+1]) for (const p of points[b]) {
              low = Math.min(low, v.copy(p).applyMatrix4(rig.pose[b]).applyMatrix4(root).y);
            }
            heel = Math.max(heel, Math.abs(low));
          }
          continue;
        }
        for (const tip of tips) tip.set(-trail * Infinity, 0, 0);
        for (const b of [7, 8, 9, 11, 12, 13]) {
          part.multiplyMatrices(root, rig.pose[b]);
          const tip = tips[+(b === 13)];
          for (const p of points[b]) {
            v.copy(p).applyMatrix4(part);
            if (v.y < SHELF.floor && v.y > SHELF.floor - 0.06) clear = Math.min(clear, SHELF.front - 0.013 - v.z);
            if ((b === 9 || b === 13) && trail * v.x > trail * tip.x) tip.copy(v);
          }
        }
        if (t > 0.73) continue;
        inverse.copy(at).invert();
        const a = distance([tips[0].applyMatrix4(inverse)], m.retract);
        const b = distance([tips[1].applyMatrix4(inverse)], m.retract);
        gap = Math.max(gap, Math.min(a, b));
        if (t >= 0.48 && t < 0.69 && rig.bind[11].y > 1.25) {
          two = Math.max(two, a, b);
          together++;
        }
      }
    }
  }
  expect(together).toBeGreaterThan(1200);
  expect(two).toBeLessThan(0.012);
  expect(gap).toBeLessThan(0.012);
  expect(clear).toBeGreaterThan(0);
  expect(heel).toBeLessThan(0.001);
  expect(drift).toBeLessThan(1e-6);
});
