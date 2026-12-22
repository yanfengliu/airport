// Rebuild the two elbow rows from the fitted but unposed cabin mesh.
// Run node test/helpers/elbow-fit.ts from the repo root to print the rows.
import { Box3, Ray, Triangle, Vector3 } from 'three';
import { CHILD, TRAVELLERS } from '../../src/render/dynamic/people-layer.ts';
import { cabinPassenger } from '../../src/render/models/cabin-pose.ts';
import { withClaimMotions } from '../../src/render/models/claim-motion.ts';
import type { Model } from '../../src/render/models/library.ts';
import { travellerFace } from '../../src/render/models/traveller-face.ts';
import { loadModelsFromDisk } from './models.ts';
import { LapMesh, type Face } from './lap-mesh.ts';

const ray = new Ray(), hit = new Vector3();
function through(a: Vector3, b: Vector3, t: Triangle) {
  ray.origin.copy(a);
  ray.direction.subVectors(b, a);
  return !!ray.intersectTriangle(t.a, t.b, t.c, false, hit) && hit.distanceToSquared(a) < ray.direction.lengthSq();
}
function crosses(a: Triangle, b: Triangle) {
  return through(a.a, a.b, b) || through(a.b, a.c, b) || through(a.c, a.a, b);
}

export function elbowSizes(model: Model, child: boolean): number[] {
  if (child) return [1];
  return model.geometry.hasAttribute('portrait') ? [0.94, 0.955, 0.97, 0.985, 1, 1.015, 1.03, 1.045, 1.059] : [0.94, 0.97, 1, 1.03, 1.059];
}

export function elbowFit(model: Model, child: boolean, hand: 9 | 13): number[] {
  const { attributes: { position, bone }, index } = model.geometry;
  const pivot = new Vector3(0, child ? 0.684 : 0.73, child ? 0.123 : 0.18);
  const point = (i: number) => new Vector3().fromBufferAttribute(position, index!.getX(i));
  const arms: Triangle[] = [], lap: Face[] = [];
  for (let k = 0; k < index!.count; k += 3) {
    // The mesh bends at the knee. Either joint can lead a face and
    // the hand also reaches the uppermost part of the shin.
    const joints = [0, 1, 2].map(i => bone.getX(index!.getX(k + i)));
    const leg = joints.some(b => b >= 14 && b <= 21);
    if (!leg && !joints.some(b => b === hand || b === hand - 1)) continue;
    const t = new Triangle(point(k), point(k + 1), point(k + 2));
    if (leg) lap.push({ tri: t, box: new Box3().setFromPoints([t.a, t.b, t.c]) });
    else arms.push(t);
  }
  const t = new Triangle(), box = new Box3(), surface = new LapMesh(lap);
  const hit = ({ tri }: Face) => crosses(t, tri) || crosses(tri, t);
  return elbowSizes(model, child).map(size => {
    function contact(angle: number) {
      const c = size * Math.cos(angle), s = size * Math.sin(angle);
      const move = (to: Vector3, p: Vector3) => {
        const { y, z } = to.subVectors(p, pivot);
        to.set(size * p.x, 0.45 + (pivot.y - 0.45) * size + c * y - s * z, size * pivot.z + s * y + c * z);
      };
      for (const arm of arms) {
        move(t.a, arm.a);
        move(t.b, arm.b);
        move(t.c, arm.c);
        box.makeEmpty().expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c);
        if (surface.some(box, hit)) return true;
      }
      return false;
    }
    // Find the first touch in milliradians and back off just enough
    // to interpolate across all the in-between heights.
    let low = 0, high = 400;
    if (contact(low / 1000) || !contact(high / 1000)) throw Error('No contact bracket for ' + model.info.id + ' hand ' + hand + ' size ' + size);
    while (high - low > 1) {
      const test = Math.floor((high + low) / 2);
      if (contact(test / 1000)) high = test;
      else low = test;
    }
    return low - 6;
  });
}

if (import.meta.main) {
  const dressed = process.argv.includes('--dressed');
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD], models = loadModelsFromDisk(ids);
  for (const id of ids) {
    const child = id === CHILD;
    const moving = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const model = cabinPassenger(dressed ? travellerFace(moving) : moving, child);
    const left = elbowFit(model, child, 9), right = elbowFit(model, child, 13);
    console.log("  '" + id + "': [[" + left.join(', ') + "], [" + right.join(', ') + "]],");
  }
}
