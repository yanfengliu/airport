import { Box3, Matrix4, Ray, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { beltLook, SeatedHead } from '../src/render/models/cabin-gaze.ts';
import { withCabinMotion } from '../src/render/models/cabin-motion.ts';
import { cabinPassenger, cabinSit } from '../src/render/models/cabin-pose.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { lapContacts } from './helpers/lap-mesh.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

const ray = new Ray(), hit = new Vector3();
function crosses(edge: Triangle, face: Triangle) {
  for (const [a, b] of [[edge.a, edge.b], [edge.b, edge.c], [edge.c, edge.a]]) {
    ray.origin.copy(a);
    ray.direction.subVectors(b, a).normalize();
    if (ray.intersectTriangle(face.a, face.b, face.c, false, hit) &&
        hit.distanceTo(a) > 1e-6 && hit.distanceTo(a) < a.distanceTo(b) - 1e-6) return true;
  }
  return false;
}

it('rests both hands within 3 mm of the thighs without piercing either knee or jacket', () => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD], models = loadModelsFromDisk(ids);
  const near = new Vector3();
  // The closest points can be midway along two edges.
  function close(edge: Triangle, face: Triangle) {
    for (const [a, b] of [[edge.a, edge.b], [edge.b, edge.c], [edge.c, edge.a]]) {
      if (face.closestPointToPoint(a, near).distanceTo(a) < 0.003) return true;
      ray.origin.copy(a);
      ray.direction.subVectors(b, a).normalize();
      for (const [p, q] of [[face.a, face.b], [face.b, face.c], [face.c, face.a]]) {
        if (ray.distanceSqToSegment(p, q, near) < 0.003 ** 2 && near.distanceTo(a) <= b.distanceTo(a)) return true;
      }
    }
    return false;
  }
  let checked = 0, cuts = 0;
  for (const id of ids) {
    const child = id === CHILD;
    const row = cabinPassenger(withClaimMotions(models.get(id)!, child ? 'child' : 'adult'), child);
    const faces = row.geometry.index!.array;
    for (const size of child ? [1] : [0.94, 1, 1.059]) {
      const vertices = posedVertices(row, cabinSit(row, size), new Matrix4().makeScale(size, size, size));
      const forearms: { tri: Triangle; box: Box3; bone: number }[] = [], lap: typeof forearms = [];
      for (let k = 0; k < faces.length; k += 3) {
        const a = vertices[faces[k]], b = vertices[faces[k+1]], c = vertices[faces[k+2]];
        const joints = [a.bone, b.bone, c.bone];
        const hand = joints.find(n => n === 9 || n === 13);
        const arm = hand !== undefined || joints.some(n => n === 8 || n === 12);
        // A hand can rest across the crease of the knee. The first
        // vertex can belong to either side of the joint.
        const leg = joints.find(n => n >= 14 && n <= 21);
        if (!arm && leg === undefined && !joints.some(n => n <= 3)) continue;
        const bone = hand ?? leg ?? a.bone;
        const tri = new Triangle(a.at, b.at, c.at);
        const box = new Box3().setFromPoints([tri.a, tri.b, tri.c]);
        if (box.max.y < 0.49 || box.min.y > 0.88) continue;
        if (arm) box.expandByScalar(0.003);
        (arm ? forearms : lap).push({ tri, box, bone });
      }
      expect(forearms.length, id).toBeGreaterThan(20);
      expect(lap.length, id).toBeGreaterThan(20);
      // Check the posed hands independently of the table fitter.
      const touching = new Set<number>();
      for (const a of forearms) for (const b of lap) {
        if (!a.box.intersectsBox(b.box)) continue;
        if (crosses(a.tri, b.tri) || crosses(b.tri, a.tri)) cuts++;
        if ((a.bone !== 9 && a.bone !== 13) || touching.has(a.bone)) continue;
        if (b.bone !== 14 && b.bone !== 15 && b.bone !== 18 && b.bone !== 19) continue;
        if (close(a.tri, b.tri) || close(b.tri, a.tri)) touching.add(a.bone);
      }
      expect(touching.size, id).toBe(2);
      checked++;
    }
  }
  expect(checked).toBe(3 * TRAVELLERS.length + 1);
  expect(cuts).toBe(0);
});

it('keeps each dressed palm less than 3 mm off its own knee at every seated size, clear of both legs and jacket', () => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD], models = loadModelsFromDisk(ids);
  let hands = 0;
  for (const id of ids) {
    const child = id === CHILD;
    const moving = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const row = cabinPassenger(travellerFace(moving), child);
    const measure = lapContacts(row);
    // A fingertip can cross a knee crease between two perfectly fitted knots.
    // Check the actual per-millimetre pose rows including both endpoints.
    for (let i = 0; i < (child ? 1 : 120); i++) {
      const size = child ? 1 : (940 + i) / 1000;
      const { left, right, thighCuts, jacketCuts } = measure(cabinSit(row, size), size);
      const at = id + ' at ' + size;
      expect(thighCuts, at).toBe(0);
      expect(jacketCuts, at).toBe(0);
      expect(left, at + ' left hand').toBeLessThan(0.003);
      expect(right, at + ' right hand').toBeLessThan(0.003);
      hands += 2;
    }
  }
  expect(hands).toBe(2 * (120 * TRAVELLERS.length + 1));
});

it('clears the lanyard throughout the nod to buckle and unbuckle', () => {
  const id = 'business-flyer', model = cabinPassenger(withClaimMotions(loadModelsFromDisk([id]).get(id)!, 'adult'), false);
  const head = new SeatedHead(model), stride = model.info.bones! * 12;
  const { bone, slot } = model.geometry.attributes, index = model.geometry.index!.array;
  const jaw: number[] = [], cord: number[] = [];
  for (let k = 0; k < index.length; k += 3) {
    const ids = [index[k], index[k+1], index[k+2]];
    if (ids.every(i => (bone.getX(i) === 5 || bone.getX(i) >= 22) && model.info.parts![slot.getX(i)] === 'body')) jaw.push(k);
    if (ids.every(i => bone.getX(i) === 3 && model.info.parts![slot.getX(i)] === 'Graphite chassis')) cord.push(k);
  }
  expect(jaw.length).toBeGreaterThan(100);
  expect(cord.length).toBeGreaterThan(100);
  let cuts = 0;
  for (const size of [0.94, 1, 1.059]) {
    const start = cabinSit(model, size) * stride, poses = model.poses!.slice(start, start + stride);
    const scale = new Matrix4().makeScale(size, size, size);
    for (let i = 0; i <= 40; i++) {
      head.turn(poses, size, 0.475, beltLook(2 + CONFIG.turnaround.cabin.belt.motion * i / 40, 2)!);
      const v = posedVertices({ ...model, poses }, 0, scale);
      const triangle = (k: number) => {
        const tri = new Triangle(v[index[k]].at, v[index[k+1]].at, v[index[k+2]].at);
        return { tri, box: new Box3().setFromPoints([tri.a, tri.b, tri.c]) };
      };
      const skin = jaw.map(triangle);
      for (const a of cord.map(triangle)) for (const b of skin) {
        if (a.box.intersectsBox(b.box) && (crosses(a.tri, b.tri) || crosses(b.tri, a.tri))) cuts++;
      }
    }
  }
  expect(cuts).toBe(0);
});

it('keeps both plaid sleeves outside the waist while passengers rise', () => {
  const ids = TRAVELLERS.map(([id]) => id).filter(id => id === 'commuter-student' || id.startsWith('student-with-backpack-'));
  expect(ids).toHaveLength(2);
  const models = loadModelsFromDisk(ids);
  let frames = 0;
  for (const id of ids) {
    const m = withCabinMotion(cabinPassenger(withClaimMotions(models.get(id)!, 'adult'), false));
    const [first, count] = m.info.poses!.rise, faces = m.geometry.index!.array;
    const { bone } = m.geometry.attributes;
    const sleeves: number[] = [], waist: number[] = [];
    for (let k = 0; k < faces.length; k += 3) {
      // Elbow faces include both upper and lower arm vertices. Either
      // can lead a triangle, depending on which sleeve it belongs to.
      const bones = [bone.getX(faces[k]), bone.getX(faces[k+1]), bone.getX(faces[k+2])];
      if (bones.some(b => b === 8 || b === 12)) sleeves.push(k);
      if (bones.every(b => b <= 3)) waist.push(k);
    }
    expect(sleeves.length, id).toBeGreaterThan(100);
    expect(waist.length, id).toBeGreaterThan(100);
    let cuts = 0;
    for (let frame = first; frame < first + count; frame++) {
      const points = posedVertices(m, frame, new Matrix4());
      const triangle = (k: number) => {
        const tri = new Triangle(points[faces[k]].at, points[faces[k+1]].at, points[faces[k+2]].at);
        return { tri, box: new Box3().setFromPoints([tri.a, tri.b, tri.c]) };
      };
      const arms = sleeves.map(triangle);
      const reach = arms.reduce((box, arm) => box.union(arm.box), new Box3());
      const torso = waist.map(triangle).filter(part => reach.intersectsBox(part.box));
      for (const a of arms) for (const b of torso) {
        if (a.box.intersectsBox(b.box) && (crosses(a.tri, b.tri) || crosses(b.tri, a.tri))) cuts++;
      }
      frames++;
    }
    expect(cuts, id).toBe(0);
  }
  expect(frames).toBe(ids.length * 5 * 32);
});
