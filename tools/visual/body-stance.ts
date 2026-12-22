// Independent geometry tests in the frame of an observer at the bin.
// Measure the skinned samples, without consulting the animation phase
// or its own plant, reach, climb or clearance functions.
import { Box3, BufferGeometry, Matrix4, MeshBasicMaterial, Vector3 } from 'three';
import type { Locker } from '../../src/render/models/cabin-bin.ts';
import { cabinSeats } from '../../src/render/models/cabin-seats.ts';
import { guideDepth, TREAD, type StepPosition } from '../../src/render/models/crew-step.ts';
import { guideGeometry, stepGeometry } from '../../src/render/dynamic/crew-steps.ts';
import type { Model } from '../../src/render/models/library.ts';
import anatomy from '../../src/render/models/traveller-anatomy.json' with { type: 'json' };
import { insideShape } from '../../test/helpers/inside.ts';

type Point = { x: number; z: number };
const cross = (o: Point, a: Point, b: Point) => (a.x-o.x)*(b.z-o.z) - (a.z-o.z)*(b.x-o.x);

// Shifting load between feet is possible anywhere in the convex hull
// of their contact patches. The gap is the distance to its nearest edge.
export function unsupported(centre: Point, points: Point[]) {
  if (!points.length) return NaN;
  const hull: Point[] = [];
  function chain(start: number) {
    for (const p of points) {
      while (hull.length > start + 1 && cross(hull.at(-2)!, hull.at(-1)!, p) <= 0) hull.pop();
      hull.push(p);
    }
    hull.pop();
  }
  if (points.length === 1) return Math.hypot(centre.x-points[0].x, centre.z-points[0].z);
  points.sort((a,b) => a.x-b.x || a.z-b.z);
  chain(0);
  points.reverse();
  chain(hull.length);
  let outside = hull.length <= 2, gap = Infinity;
  for (let i=0; i<hull.length; i++) {
    const a = hull[i], b = hull[(i+1)%hull.length];
    const dx = b.x-a.x, dz = b.z-a.z;
    const k = Math.max(0, Math.min(1, ((centre.x-a.x)*dx+(centre.z-a.z)*dz)/(dx*dx+dz*dz || 1)));
    gap = Math.min(gap, Math.hypot(centre.x-a.x-k*dx, centre.z-a.z-k*dz));
    outside ||= cross(a,b,centre) < 0;
  }
  return outside ? gap : 0;
}

export interface Stance {
  face: number;
  seat: number;
  surface: number;
  runner: number;
  support: number;
  balance: number;
  lean: number;
  slide: number;
}

export function stanceProbe(model: Model, locker: Locker, stop: number) {
  const { attributes: { position, bone }, index } = model.geometry;
  const parts: Vector3[][] = Array.from({length: 22}, () => []);
  for (const i of new Set(index!.array)) {
    const j = bone.getX(i);
    if (j>=7 && j<22) parts[j].push(new Vector3().fromBufferAttribute(position, i));
  }
  if (!model.neck || [7,8,9,11,12,13,14,15,16,18,19,20].some(j => !parts[j].length)) {
    throw Error('Missing head, arm, leg or shoe geometry');
  }
  // Take the actual shaped head, excluding hair, spectacles and the
  // neck seam. Use a bounding box only to reject distant vertices.
  const first = model.neck.first-anatomy.head.light.length;
  const head = new BufferGeometry().setAttribute('position', position).setIndex(anatomy.head.faces.map(i=>first+i));
  const box = new Box3(), p = new Vector3(), q = new Vector3();
  for (let i=first; i<model.neck.first; i++) {
    if (bone.getX(i)!==5) throw Error('Invalid face topology');
    box.expandByPoint(p.fromBufferAttribute(position,i));
  }
  const { seats, side, aisle } = locker;
  const seat = seats.reduce((a,b)=>Math.abs(a.y-aisle)<Math.abs(b.y-aisle) ? a : b);
  const chair = cabinSeats({ seats: [seat] }, new MeshBasicMaterial())[0].geometry;
  const edge = Math.abs(seat.y-aisle)-seat.width/2;
  const inverse = new Matrix4();
  const last = new Map<Vector3, Vector3>();

  const guides = guideGeometry(), treadMesh = stepGeometry();
  return (matrix: (j: number) => Matrix4, hips: Vector3, ribs: Vector3, tread?: StepPosition): Stance => {
    inverse.copy(matrix(5)).invert();
    const result = { face: 0, seat: 0, slide: 0, surface: 0, runner: 0, support: Infinity, balance: 0,
      lean: Math.hypot(hips.x-ribs.x,hips.z-ribs.z) };
    // Count vertices more than 3 mm inside the skin. Two of three
    // orthogonal rays must vote inside so one open seam cannot decide.
    for (const j of [7,8,9,11,12,13]) {
      const local = matrix(j).clone().premultiply(inverse);
      for (const v of parts[j]) {
        p.copy(v).applyMatrix4(local);
        if (box.containsPoint(p) && insideShape(head,p,.003)) result.face++;
      }
    }
    const patch: Point[] = [];
    for (let j=14; j<22; j++) {
      const sole = j===16 || j===17 || j===20 || j===21;
      const m = matrix(j);
      for (const v of parts[j]) {
        p.copy(v).applyMatrix4(m);
        if (p.z > edge+.002) {
          q.set(stop-side*p.x-seat.x,p.y,seat.y-aisle-side*p.z);
          if (insideShape(chair,q,.002)) result.seat++;
        }
        let d = Math.abs(p.y);
        result.surface = Math.max(result.surface,-p.y);
        if (tread) {
          const y = p.y-TREAD.rise;
          if (y < -.022 && y > -.054) {
            const dx = p.x-tread.x;
            if (Math.abs(dx) < TREAD.width/2 && (insideShape(treadMesh,q.set(dx,y,p.z-tread.edge),.002) ||
              insideShape(guides,q.set(dx,y,p.z-guideDepth(tread)),.002))) result.runner++;
            const middle = (tread.home+tread.x)/2;
            if (Math.abs(p.x-middle) < (TREAD.width+Math.abs(tread.home-tread.x))/2-.002 &&
              Math.abs(y+.044)<.0065 && Math.abs(p.z-tread.back-.017)<.014) result.runner++;
          }
          const across = Math.min(TREAD.width/2-Math.abs(p.x-tread.x),p.z-tread.edge,tread.edge+TREAD.depth-p.z);
          if (across>=0) {
            const depth = TREAD.rise-p.y;
            result.surface = Math.max(result.surface,Math.min(depth,.022-depth,across));
            d = Math.min(d, Math.abs(depth));
          }
        }
        if (sole) {
          // A new contact can move fast. Only measure vertices within
          // a millimetre of a support on consecutive 60 Hz frames.
          const prev = last.get(v);
          if (d <= .001) {
            if (prev) {
              result.slide = Math.max(result.slide,Math.hypot(p.x-prev.x,p.z-prev.z));
              prev.copy(p);
            } else last.set(v,p.clone());
          } else if (prev) last.delete(v);
          result.support = Math.min(result.support,d);
          // Include a compressed sole and the heel-to-toe contact band.
          if (d <= .008) patch.push({ x:p.x, z:p.z });
        }
      }
    }
    // The projection is a cue, not a force estimate. A jump is
    // already caught by the separate positive support check.
    if (patch.length) result.balance = unsupported(p.copy(hips).lerp(ribs,.4),patch);
    return result;
  };
}
