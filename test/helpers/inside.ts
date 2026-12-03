// Whether a point is inside a closed shape: rays from it along each of the shape's three axes, each
// counting the faces it goes through, an odd count inside; two of the three agreeing, so a ray that
// grazes an edge, counted twice, or a seam left open in the mesh does not decide it. The faces are
// sorted once into columns along each axis, so a ray meets only those in its own column.

import { Box3, BufferGeometry, Ray, Vector3 } from 'three';

interface Columns { box: Box3; cells: number; faces: Map<number, number[]> }
const CELLS = 48;
const cache = new WeakMap<BufferGeometry, {corners: Vector3[]; along: Columns[]}>();

function sorted(shape: BufferGeometry) {
  const known = cache.get(shape);
  if (known) return known;
  const xyz = shape.getAttribute('position'), index = shape.getIndex()!, corners: Vector3[] = [];
  for (let i = 0; i < index.count; i++) corners.push(new Vector3().fromBufferAttribute(xyz, index.getX(i)));
  const box = new Box3().setFromPoints(corners);
  const along = [0, 1, 2].map(axis => {
    const [u, v] = [0, 1, 2].filter(a => a !== axis), faces = new Map<number, number[]>();
    const cell = (value: number, a: number) => Math.min(CELLS - 1, Math.max(0, Math.floor((value - box.min.getComponent(a)) / ((box.max.getComponent(a) - box.min.getComponent(a)) || 1) * CELLS)));
    for (let f = 0; f < corners.length; f += 3) {
      const tri = corners.slice(f, f + 3);
      const [u0, u1] = [Math.min(...tri.map(p => cell(p.getComponent(u), u))), Math.max(...tri.map(p => cell(p.getComponent(u), u)))];
      const [v0, v1] = [Math.min(...tri.map(p => cell(p.getComponent(v), v))), Math.max(...tri.map(p => cell(p.getComponent(v), v)))];
      for (let a = u0; a <= u1; a++) for (let b = v0; b <= v1; b++) {
        const list = faces.get(a * CELLS + b);
        if (list) list.push(f); else faces.set(a * CELLS + b, [f]);
      }
    }
    return {box, cells: CELLS, faces};
  });
  const out = {corners, along};
  cache.set(shape, out);
  return out;
}

const ray = new Ray(), hit = new Vector3(), directions = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)], middle = new Vector3(), size = new Vector3(), deeper = new Vector3();

/**
 * Whether `point`, in the shape's own space, is inside the shape, more than `depth` in from it: the
 * point is moved out from the middle of the shape's box by `depth` on each axis, as far as a face of
 * the box would come in, before it is tried.
 */
export function insideShape(shape: BufferGeometry, point: Vector3, depth = 0): boolean {
  const {corners, along} = sorted(shape);
  if (depth > 0) {
    along[0].box.getCenter(middle); along[0].box.getSize(size);
    point = deeper.set(0, 1, 2).set(...([0, 1, 2].map(a => {
      const half = size.getComponent(a) / 2, from = point.getComponent(a) - middle.getComponent(a);
      return middle.getComponent(a) + from * (half / Math.max(1e-6, half - depth));
    }) as [number, number, number]));
  }
  if (!along[0].box.containsPoint(point)) return false;
  let votes = 0;
  for (let axis = 0; axis < 3; axis++) {
    const {box, faces} = along[axis], [u, v] = [0, 1, 2].filter(a => a !== axis);
    const cell = (a: number) => Math.min(CELLS - 1, Math.max(0, Math.floor((point.getComponent(a) - box.min.getComponent(a)) / ((box.max.getComponent(a) - box.min.getComponent(a)) || 1) * CELLS)));
    ray.set(point, directions[axis]);
    let crossings = 0;
    for (const f of faces.get(cell(u) * CELLS + cell(v)) ?? []) if (ray.intersectTriangle(corners[f], corners[f + 1], corners[f + 2], false, hit)) crossings++;
    votes += crossings % 2;
  }
  return votes >= 2;
}
