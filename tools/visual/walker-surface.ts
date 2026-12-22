// Reconstruct level-ground vertices as submitted, including torso lean and
// two-joint coat seams, then test actual triangle pairs behind each box.
import { Box3, Matrix4, Ray, Triangle, Vector3, type BufferGeometry } from 'three';
import type { Model } from '../../src/render/models/library.ts';

const second = new Vector3(), sample = new Vector3();
function skin(a: Float32Array, k: number, x: number, y: number, z: number, v: Vector3) {
  v.set(a[k]*x + a[k+1]*y + a[k+2]*z + a[k+3],
    a[k+4]*x + a[k+5]*y + a[k+6]*z + a[k+7], a[k+8]*x + a[k+9]*y + a[k+10]*z + a[k+11]);
}

export class Surface {
  readonly geometry: BufferGeometry;
  readonly bounds = new Box3();
  private readonly points: Vector3[];

  constructor(geometry: BufferGeometry) {
    this.geometry = geometry;
    this.points = Array.from({ length: geometry.attributes.position.count }, () => new Vector3());
  }

  place(at: Matrix4, retract=0) {
    this.bounds.makeEmpty();
    const {position:p,handleSlide} = this.geometry.attributes;
    for (let i = 0; i < p.count; i++) {
      const point=this.points[i].fromBufferAttribute(p,i);
      if (retract && handleSlide)point.addScaledVector(second.fromBufferAttribute(handleSlide,i),retract);
      this.bounds.expandByPoint(point.applyMatrix4(at));
    }
    return this;
  }

  pose(model: Model, row: number, at: Matrix4, lean: number, hip: number) {
    const { position, bone, portrait } = this.geometry.attributes;
    const c = Math.cos(lean), s = Math.sin(lean), a = model.poses!, first = model.info.bones! * row;
    this.bounds.makeEmpty();
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i), b = bone.getX(i);
      const v = this.points[i], code = portrait?.getW(i) ?? 0;
      skin(a, 12 * (first + b), x, y, z, v);
      // Two-joint seams on the detailed coat. Match cloth-skin.ts.
      if (code > 0 && code < 8388608 && b < 22) {
        skin(a, 12 * (first + Math.floor(code / 256)), x, y, z, second);
        v.lerp(second, (code % 256) / 255);
      }
      if (lean && ((b >= 1 && b <= 13) || b >= 22)) {
        const dy = v.y - hip;
        v.y = hip + c * dy - s * v.z;
        v.z = s * dy + c * v.z;
      }
      this.bounds.expandByPoint(v.applyMatrix4(at));
    }
  }

  within(bounds: Box3, excludeGrip: boolean | 'palms') {
    const { index, attributes } = this.geometry, p = this.points;
    const faces: { face: Triangle; box: Box3 }[] = [];
    let box = new Box3();
    for (let i = 0, n = index?.count ?? p.length; i < n; i += 3) {
      const j = index ? index.getX(i) : i;
      if (excludeGrip && (attributes.bone.getX(j) === 13 || excludeGrip==='palms' && attributes.bone.getX(j)===9)) continue;
      const a = p[j], b = p[index ? index.getX(i+1) : i+1], c = p[index ? index.getX(i+2) : i+2];
      const {min,max}=bounds;
      if ((a.x<min.x && b.x<min.x && c.x<min.x) || (a.x>max.x && b.x>max.x && c.x>max.x)
        || (a.z<min.z && b.z<min.z && c.z<min.z) || (a.z>max.z && b.z>max.z && c.z>max.z)
        || (a.y<min.y && b.y<min.y && c.y<min.y) || (a.y>max.y && b.y>max.y && c.y>max.y))continue;
      box.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
      faces.push({ face: new Triangle(a, b, c), box });
      box = new Box3();
    }
    return faces;
  }
}

const ray = new Ray();
function cuts(a: Vector3, b: Vector3, t: Triangle) {
  ray.origin.copy(a);
  ray.direction.subVectors(b, a);
  return !!ray.intersectTriangle(t.a, t.b, t.c, false, sample) && sample.distanceToSquared(a) < ray.direction.lengthSq();
}
function enters(s: Triangle, t: Triangle) {
  return cuts(s.a, s.b, t) || cuts(s.b, s.c, t) || cuts(s.c, s.a, t);
}
export function crosses(a: Surface, b: Surface, excludeGrip: boolean | 'palms' = false) {
  if (!a.bounds.intersectsBox(b.bounds)) return false;
  const left = a.within(b.bounds, excludeGrip);
  if (!left.length) return false;
  const right = b.within(a.bounds, false);
  for (const x of left) for (const y of right) {
    if (x.box.intersectsBox(y.box) && (enters(x.face, y.face) || enters(y.face, x.face))) return true;
  }
  return false;
}
