// Nearest *rendered* hand vertex to a triangle on the moving surface.
// The roller handle is fully retracted over the airborne interval.
import { Box3, Matrix4, Triangle, Vector3, type BufferGeometry } from 'three';
import { SHELF, type Locker } from '../../src/render/models/cabin-bin.ts';
import type { LidStroke } from '../../src/render/models/bin-lift.ts';
import type { Model } from '../../src/render/models/library.ts';
import { lockerDoor } from '../../src/render/models/locker-shell.ts';

// Bound groups of faces once per prop. A direct face × hand vertex
// scan takes billions of triangle tests for even a single lift.
function distanceTo(geometry: BufferGeometry) {
  const { attributes: { position }, index } = geometry;
  const vertices = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
  const faces = Array.from({ length: index!.count / 3 }, (_, i) =>
    new Triangle(...[0, 1, 2].map(j => vertices[index!.getX(3*i + j)])));
  if (!faces.length) throw Error('Empty contact mesh');
  const p = new Vector3(), nearest = new Vector3();
  let gap = Infinity;
  function branch(faces: Triangle[]): () => void {
    const box = new Box3();
    for (const f of faces) box.expandByPoint(f.a).expandByPoint(f.b).expandByPoint(f.c);
    if (faces.length <= 8) return () => {
      if (box.distanceToPoint(p) >= gap) return;
      for (const f of faces) gap = Math.min(gap, f.closestPointToPoint(p, nearest).distanceTo(p));
    };
    const { x, y, z } = box.getSize(new Vector3());
    const axis = x > y && x > z ? 'x' : y > z ? 'y' : 'z';
    const sum = (f: Triangle) => f.a[axis] + f.b[axis] + f.c[axis];
    faces.sort((a, b) => sum(a) - sum(b));
    const left = branch(faces.slice(0, faces.length / 2)), right = branch(faces.slice(faces.length / 2));
    return () => { if (box.distanceToPoint(p) < gap) { left(); right(); } };
  }
  const visit = branch(faces);
  return (hand: Vector3[], local: Matrix4) => {
    gap = Infinity;
    for (const v of hand) {
      p.copy(v).applyMatrix4(local);
      visit();
    }
    return gap;
  };
}

export function bodyContact(actor: Model, roller: Model, locker: Locker, stop: number, inbound = false, stroke: LidStroke = 'both') {
  const { attributes: { position, bone }, index } = actor.geometry;
  const hands = [9, 13].map(b => {
    const points = new Map<string, Vector3>();
    for (const i of new Set(index!.array)) if (bone.getX(i) === b) {
      const p = new Vector3().fromBufferAttribute(position, i);
      points.set(p.toArray().join(','), p);
    }
    if (!points.size) throw Error('Empty hand mesh');
    return [...points.values()];
  });
  const shell = lockerDoor(-1).build().scale(locker.length, 1, 1);
  const lid = distanceTo(shell), bag = distanceTo(roller.geometry);
  shell.dispose();
  const local = new Matrix4();
  return (t: number, open: number, at: Matrix4, left: Matrix4, right: Matrix4): Record<string, number> => {
    if (t >= 0.302 && t < 0.792) {
      local.copy(at).invert();
      const a = bag(hands[0], local.clone().multiply(left)), b = bag(hands[1], local.multiply(right));
      // At .73 the roller has tipped fully and its centre has passed
      // the lip. Keep measuring the decelerating slide to the back.
      const gaps: Record<string, number> = { [t <= 0.73 ? 'support' : 'slide']: Math.min(a, b) };
      if (t >= 0.48 && t <= 0.69) gaps.both = Math.max(a, b);
      return gaps;
    }
    if ((stroke === 'both' && t >= 0.072 && t <= 0.192) || (stroke !== 'none' && t >= 0.83 && t <= 0.94)) {
      local.makeRotationX(open * Math.PI / 2)
        .setPosition(-locker.side * (locker.x - stop), SHELF.hinge, SHELF.front).invert();
      const free = (locker.side < 0) !== inbound ? 1 : 0;
      return { door: lid(hands[free], local.multiply(free ? right : left)) };
    }
    return {};
  };
}
