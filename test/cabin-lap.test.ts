import { Box3, Matrix4, Ray, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { cabinPassenger, cabinSit } from '../src/render/models/cabin-pose.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

it('rests both hands within 3 mm of the thighs without piercing either knee or jacket', () => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD], models = loadModelsFromDisk(ids);
  const ray = new Ray(), hit = new Vector3(), near = new Vector3();
  function crosses(edge: Triangle, face: Triangle) {
    for (const [a, b] of [[edge.a, edge.b], [edge.b, edge.c], [edge.c, edge.a]]) {
      ray.origin.copy(a);
      ray.direction.subVectors(b, a).normalize();
      if (ray.intersectTriangle(face.a, face.b, face.c, false, hit) &&
          hit.distanceTo(a) > 1e-6 && hit.distanceTo(a) < a.distanceTo(b) - 1e-6) return true;
    }
    return false;
  }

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
        const { bone, at } = vertices[faces[k]];
        const arm = bone === 8 || bone === 9 || bone === 12 || bone === 13;
        if (!arm && bone > 3 && bone !== 14 && bone !== 18) continue;
        const tri = new Triangle(at, vertices[faces[k+1]].at, vertices[faces[k+2]].at);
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
        if (b.bone !== 14 && b.bone !== 18) continue;
        if (close(a.tri, b.tri) || close(b.tri, a.tri)) touching.add(a.bone);
      }
      expect(touching.size, id).toBe(2);
      checked++;
    }
  }
  expect(checked).toBe(3 * TRAVELLERS.length + 1);
  expect(cuts).toBe(0);
});
