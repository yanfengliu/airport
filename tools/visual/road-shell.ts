// Use VehicleLayer's instance matrices, including grade, bank, model
// variant, tractor and trailer. No canvas or renderer is involved.
import { Box3, InstancedMesh, Matrix4, Ray, Vector3, type BufferGeometry } from 'three';
import { TRAILER, VEHICLE_MODELS, VehicleLayer } from '../../src/render/dynamic/vehicle-layer.ts';
import type { Roads } from '../../src/shared/layout.ts';
import type { Pose } from '../../src/sim/roads/pose.ts';
import type { Vehicle } from '../../src/sim/roads/traffic.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';

export type RoadBody = Pose & { vehicle: Vehicle };
interface Part {
  geometry: BufferGeometry;
  matrix: Matrix4;
  bounds: Box3;
}

interface Face {
  a: Vector3;
  b: Vector3;
  c: Vector3;
  bounds: Box3;
}

// Only construct faces within the intersection of the two world boxes.
function faces(part: Part, other: Box3): Face[] {
  const out: Face[] = [], pos = part.geometry.getAttribute('position');
  const points = Array.from({ length: pos.count }, (_, i) => new Vector3().fromBufferAttribute(pos, i).applyMatrix4(part.matrix));
  const index = part.geometry.index;
  const vertex = (i: number) => points[index ? index.getX(i) : i];
  const bounds = new Box3();
  for (let i = 0; i < (index?.count ?? pos.count); i += 3) {
    const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2);
    bounds.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
    if (bounds.intersectsBox(other)) out.push({ a, b, c, bounds: bounds.clone() });
  }
  return out;
}

const ray = new Ray(), hit = new Vector3();

// A non-coplanar edge through a triangle, excluding endpoint touches.
function cuts(a: Vector3, b: Vector3, face: Face): boolean {
  ray.origin.copy(a);
  ray.direction.subVectors(b, a);
  return !!ray.intersectTriangle(face.a, face.b, face.c, false, hit) &&
    hit.distanceToSquared(a) > 1e-10 && hit.distanceToSquared(a) < ray.direction.lengthSq() && hit.distanceToSquared(b) > 1e-10;
}

function pierces(a: Face, b: Face) {
  return cuts(a.a, a.b, b) || cuts(a.b, a.c, b) || cuts(a.c, a.a, b);
}

function compare(a: Part[], b: Part[]): 'cross' | 'separate' | 'different heights' {
  let level = false;
  for (const x of a) for (const y of b) {
    if (x.bounds.min.y > y.bounds.max.y || y.bounds.min.y > x.bounds.max.y) continue;
    level = true;
    if (!x.bounds.intersectsBox(y.bounds)) continue;
    const left = faces(x, y.bounds), right = faces(y, x.bounds);
    for (const p of left) for (const q of right) {
      if (p.bounds.intersectsBox(q.bounds) && (pierces(p, q) || pierces(q, p))) return 'cross';
    }
  }
  return level ? 'separate' : 'different heights';
}

export class RoadShells {
  private readonly layer: VehicleLayer;

  constructor(roads?: Roads) {
    const ids = [...Object.values(VEHICLE_MODELS).flat().map(m => m.id), TRAILER.id];
    const models = loadModelsFromDisk(ids);
    for (const id of ids) if (!models.has(id)) throw Error('Missing road model ' + id);
    this.layer = new VehicleLayer(models, roads);
  }

  private parts(p: RoadBody, near: boolean): Part[] {
    const { vehicle, x, y, z, heading } = p;
    this.layer.update([vehicle], (_v, _alpha, out) => Object.assign(out, { x, y, z, heading }), 1, near ? 10 : 3000, null, x, y);
    const parts: Part[] = [];
    for (const mesh of this.layer.group.children) {
      if (!(mesh instanceof InstancedMesh) || mesh.count !== 1 || !mesh.name.startsWith('vehicles-')) continue;
      const matrix = new Matrix4(), geometry = mesh.geometry;
      mesh.getMatrixAt(0, matrix);
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      parts.push({ matrix, geometry, bounds: geometry.boundingBox!.clone().applyMatrix4(matrix) });
    }
    if (parts.length !== (near && vehicle.kind === 'truck' ? 2 : 1)) throw Error('Missing vehicle geometry for ' + vehicle.kind);
    return parts;
  }

  check(a: RoadBody, b: RoadBody) {
    const near = compare(this.parts(a, true), this.parts(b, true));
    const far = compare(this.parts(a, false), this.parts(b, false));
    return { near, far };
  }
}
