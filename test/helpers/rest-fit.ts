// Run node test/helpers/rest-fit.ts to measure the seated hand contacts.
import { Box3, Ray, Triangle, Vector3 } from 'three';
import { CHILD, TRAVELLERS } from '../../src/render/dynamic/people-layer.ts';
import { SeatGestures } from '../../src/render/models/cabin-clasp.ts';
import { cabinPassenger, cabinSit } from '../../src/render/models/cabin-pose.ts';
import type { Hold } from '../../src/render/models/cabin-rest.ts';
import { withClaimMotions } from '../../src/render/models/claim-motion.ts';
import type { Model } from '../../src/render/models/library.ts';
import { travellerFace } from '../../src/render/models/traveller-face.ts';
import { LapMesh, type Face } from './lap-mesh.ts';
import { loadModelsFromDisk } from './models.ts';

const ray = new Ray(), hit = new Vector3();
function through(a: Vector3, b: Vector3, t: Triangle) {
  ray.origin.copy(a);
  ray.direction.subVectors(b, a);
  return !!ray.intersectTriangle(t.a, t.b, t.c, false, hit) && hit.distanceToSquared(a) <= ray.direction.lengthSq();
}
function cuts(a: Triangle, b: Triangle) {
  return through(a.a, a.b, b) || through(a.b, a.c, b) || through(a.c, a.a, b);
}

/** Measure both ends of every edge, including faces that span a finger
 * joint. Use the fitted thighs as the stationary surface at every size. */
function fitHand(row: Model, actor: SeatGestures, hand: number) {
  const { attributes: { bone, position }, index } = row.geometry;
  const points = new Map<number, Vector3>();
  const vertex = (i: number) => {
    if (!points.has(i)) points.set(i, new Vector3().fromBufferAttribute(position, i));
    return points.get(i)!;
  };
  const lap: Face[] = [], arm: Face[] = [];
  for (let i = 0; i < index!.count; i += 3) {
    const a = index!.getX(i), b = index!.getX(i + 1), c = index!.getX(i + 2);
    const joints = [bone.getX(a), bone.getX(b), bone.getX(c)];
    const leg = joints.some(j => j >= 14 && j <= 21);
    if (!leg && !joints.includes(hand) && !joints.includes(hand - 1)) continue;
    const tri = new Triangle(vertex(a), vertex(b), vertex(c));
    const box = new Box3().setFromPoints([tri.a, tri.b, tri.c]);
    (leg ? lap : arm).push({ tri, box });
  }
  const surface = new LapMesh(lap), top = surface.refit().max.y;
  const bind = [...points].filter(([i]) => bone.getX(i) < 14).map(([i, p]) => ({
    p, x: p.x, y: p.y, z: p.z, k: 12 * actor.model.geometry.attributes.bone.getX(i),
  }));
  const palm = actor.rest[Number(hand === 13)];
  return (hold: Hold, size: number) => {
    const pose = actor.sample(cabinSit(row, size), size);
    let face: Face;
    const test = (leg: Face) => cuts(face.tri, leg.tri) || cuts(leg.tri, face.tri);
    const touches = (angle: number) => {
      palm.move(pose, hold, 1, angle / 1000);
      for (const { p, x, y, z, k } of bind) {
        p.set(pose[k]*x + pose[k+1]*y + pose[k+2]*z + pose[k+3],
          pose[k+4]*x + pose[k+5]*y + pose[k+6]*z + pose[k+7],
          pose[k+8]*x + pose[k+9]*y + pose[k+10]*z + pose[k+11]).multiplyScalar(size);
      }
      for (face of arm) {
        const { tri: { a, b, c }, box } = face;
        if (a.y > top && b.y > top && c.y > top) continue;
        if (surface.some(box.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c), test)) return true;
      }
      return false;
    };
    let low = 0, high = 600;
    if (touches(low) || !touches(high)) throw Error('Missing lap contact on ' + row.info.id);
    while (high - low > 1) {
      const mid = Math.floor((high + low) / 2);
      if (touches(mid)) high = mid;
      else low = mid;
    }
    return low - 5;
  };
}

export function restSizes(row: Model): number[] {
  return row.info.poses!.sit[1] === 1 ? [1] : Array.from({length: 13}, (_, i) => Math.min(1059, 940 + i * 10) / 1000);
}

export function restFit(row: Model) {
  const actor = new SeatGestures(row), sizes = restSizes(row);
  const arms = [9, 13].map(hand => fitHand(row, actor, hand));
  return ([1, 2] as const).flatMap(hold => arms.map(fit => sizes.map(size => fit(hold, size))));
}

if (import.meta.main) {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD], models = loadModelsFromDisk(ids);
  for (const id of ids) {
    const child = id === CHILD;
    const walk = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const fit = restFit(cabinPassenger(travellerFace(walk), child));
    console.log("  '" + id + "': [" + fit.map(values => '[' + values.join(', ') + ']').join(', ') + '],');
  }
}
