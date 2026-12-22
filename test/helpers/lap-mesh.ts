import { Box3, Ray, Triangle, Vector3 } from 'three';
import type { Model } from '../../src/render/models/library.ts';

export interface Face {
  tri: Triangle;
  box: Box3;
}

interface LimbFace extends Face {
  /** Which palm or leg, or zero for a sleeve or the jacket. */
  joint: number;
}

/** Exact vertex/face and edge/edge distance. If an edge's nearest point on
 * the unbounded ray is past its end, the end vertex is tested against the
 * opposite face separately. Neither endpoint may hide a piercing edge. */
const ray = new Ray(), near = new Vector3();
function side(a: Vector3, b: Vector3, face: Triangle, measure: boolean, best: number): number {
  ray.origin.copy(a);
  ray.direction.subVectors(b, a);
  const length = ray.direction.lengthSq();
  if (length && ray.intersectTriangle(face.a, face.b, face.c, false, near) && near.distanceToSquared(a) <= length) return -1;
  if (!measure) return best;
  best = Math.min(best, face.closestPointToPoint(a, near).distanceToSquared(a));
  if (!length) return best;
  ray.direction.normalize();
  let d = ray.distanceSqToSegment(face.a, face.b, near);
  if (d < best && near.distanceToSquared(a) <= length) best = d;
  d = ray.distanceSqToSegment(face.b, face.c, near);
  if (d < best && near.distanceToSquared(a) <= length) best = d;
  d = ray.distanceSqToSegment(face.c, face.a, near);
  if (d < best && near.distanceToSquared(a) <= length) best = d;
  return best;
}

function distance(a: Triangle, b: Triangle, measure: boolean, best: number): number {
  best = side(a.a, a.b, b, measure, best);
  best = side(a.b, a.c, b, measure, best);
  best = side(a.c, a.a, b, measure, best);
  best = side(b.a, b.b, a, measure, best);
  best = side(b.b, b.c, a, measure, best);
  return side(b.c, b.a, a, measure, best);
}

/** Reuse storage across the whole size range. Work from the actual float32
 * shader rows and rendered indices, independently of the fitter and its pivots.
 * A mixed knee triangle can start on either the shin or the thigh. */
export function lapContacts(model: Model, sourceJoint = model.geometry.attributes.bone) {
  const { attributes: { position, bone }, index } = model.geometry;
  const poses = model.poses!, stride = model.info.bones! * 12;
  const legs: LimbFace[] = [], jacket: LimbFace[] = [], arms: LimbFace[] = [];
  const points = new Map<number, Vector3>();
  const vertex = (i: number) => {
    if (!points.has(i)) points.set(i, new Vector3().fromBufferAttribute(position, i));
    return points.get(i)!;
  };
  for (let j = 0; j < index!.count; j += 3) {
    const ids = [index!.getX(j), index!.getX(j+1), index!.getX(j+2)];
    // A live gesture can split a hand into moving fingers and wrist rings.
    // Classify by the original limb, transform by each actual shader joint.
    const joints = ids.map(i => sourceJoint.getX(i));
    const hand = joints.find(n => n === 9 || n === 13);
    const arm = hand !== undefined || joints.some(n => n === 8 || n === 12);
    const leg = joints.find(n => n >= 14 && n <= 21);
    if (!arm && leg === undefined && !joints.some(n => n <= 3)) continue;
    const tri = new Triangle(vertex(ids[0]), vertex(ids[1]), vertex(ids[2]));
    const box = new Box3().setFromPoints([tri.a, tri.b, tri.c]);
    (arm ? arms : leg ? legs : jacket).push({ tri, box, joint: hand ?? leg ?? 0 });
  }
  // The hands typically lie in the void above the knees and in front of the
  // shirt. A single box containing both surfaces would always overlap them.
  const lap = new LapMesh(legs), waist = new LapMesh(jacket);
  const bind = [...points].map(([i, p]) => ({ p, x: p.x, y: p.y, z: p.z, offset: 12 * bone.getX(i) }));
  return (frame: number, size: number, radius = 0.003) => {
    const start = frame * stride;
    for (const { p, x, y, z, offset } of bind) {
      const k = start + offset;
      p.set(poses[k]*x + poses[k+1]*y + poses[k+2]*z + poses[k+3],
        poses[k+4]*x + poses[k+5]*y + poses[k+6]*z + poses[k+7],
        poses[k+8]*x + poses[k+9]*y + poses[k+10]*z + poses[k+11]).multiplyScalar(size);
    }
    const kneeTop = lap.refit().max.y;
    const front = waist.refit().max.z;
    let left = Infinity, right = Infinity, thighCuts = 0, jacketCuts = 0;
    let limb: LimbFace;
    const hit = (other: LimbFace) => {
      const leg = other.joint;
      const hand = limb.joint;
      const paired = hand === 9 ? leg === 14 || leg === 15 : hand === 13 && (leg === 18 || leg === 19);
      const d = distance(limb.tri, other.tri, paired, hand === 9 ? left : right);
      if (d < 0) {
        if (leg) thighCuts++;
        else jacketCuts++;
      } else if (paired) {
        if (hand === 9) left = d;
        else right = d;
      }
      return false;
    };
    for (limb of arms) {
      const { tri, box, joint } = limb;
      if (tri.a.y > kneeTop + radius && tri.b.y > kneeTop + radius && tri.c.y > kneeTop + radius &&
        tri.a.z > front && tri.b.z > front && tri.c.z > front) continue;
      box.makeEmpty().expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c);
      waist.some(box, hit);
      if (joint) box.expandByScalar(Math.min(radius, Math.sqrt(joint === 9 ? left : right)));
      lap.some(box, hit);
    }
    return { left: Math.sqrt(left), right: Math.sqrt(right), thighCuts, jacketCuts };
  };
}

/** Split along the longest axis at the median. Build once per mesh. When
 * sampling a pose only the visited vertices and enclosing boxes need updating. */
export class LapMesh<T extends Face> {
  private readonly box = new Box3();
  private readonly left?: LapMesh<T>;
  private readonly right?: LapMesh<T>;
  private readonly faces?: T[];

  constructor(faces: T[]) {
    for (const face of faces) this.box.union(face.box);
    if (faces.length <= 10) {
      this.faces = faces;
      return;
    }
    const { min, max } = this.box;
    const x = max.x - min.x, y = max.y - min.y, z = max.z - min.z;
    const d = x > y && x > z ? 'x' : y > z ? 'y' : 'z';
    faces.sort((a, b) => (a.box.min[d] + a.box.max[d]) - (b.box.min[d] + b.box.max[d]));
    const mid = Math.floor(faces.length / 2);
    this.left = new LapMesh(faces.slice(0, mid));
    this.right = new LapMesh(faces.slice(mid));
  }

  refit(): Box3 {
    this.box.makeEmpty();
    if (!this.faces) return this.box.union(this.left!.refit()).union(this.right!.refit());
    for (const { tri, box } of this.faces) {
      this.box.union(box.makeEmpty().expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c));
    }
    return this.box;
  }

  /** Visit potentially overlapping faces. Only a positive narrow test can end the search. */
  some(query: Box3, hit: (face: T) => boolean): boolean {
    if (!this.box.intersectsBox(query)) return false;
    if (!this.faces) return this.left!.some(query, hit) || this.right!.some(query, hit);
    for (const face of this.faces) if (face.box.intersectsBox(query) && hit(face)) return true;
    return false;
  }
}
