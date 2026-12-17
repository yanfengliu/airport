// Each vertex follows one rigid bone. In a deep bend the seam from the upper
// sleeve to the forearm cuts across the elbow, while the closer-spaced rings
// of skin underneath protrude. Round off the upper sleeve inside that fold.
import { BufferGeometry, Float32BufferAttribute, Uint8BufferAttribute, type Vector3 } from 'three';
import type { Model } from './library.ts';

const fabric = new Set(['coat', 'top', 'Catalog cloth']);
const fitted = new WeakMap<BufferGeometry, BufferGeometry>();

/** Work once per clothed mesh, including the original performers under the
 * Foundry uniforms. Keep bare elbows, exposed wrists, cuffs and trim intact. */
export function sleeves(model: Model, rest: readonly Vector3[], source = model.geometry): BufferGeometry {
  const cached = fitted.get(source);
  if (cached) return cached;
  const parts = model.info.parts, indices = source.index?.array;
  if (!indices || !parts) return source;
  const { position, bone, slot } = source.attributes;
  const skin = (i: number) => parts[slot.getX(i)] === 'body';
  const hidden = new Set<number>();
  const added: number[] = [], points: number[] = [], bones: number[] = [], colours: number[] = [];

  for (const upper of [7, 11]) {
    const elbow = rest[upper + 1], sign = upper === 7 ? 1 : -1;
    const seam: number[][] = [], under = new Set<number>();
    const ring = (i: number) => bone.getX(i) === upper + 1 && Math.abs(position.getX(i) - elbow.x) < 0.001;
    // Only faces spanning the joint. Trim bands can straddle the same bones
    // but do not end at the elbow ring itself.
    for (let k = 0; k < indices.length; k += 3) {
      const a = bone.getX(indices[k]), b = bone.getX(indices[k + 1]), c = bone.getX(indices[k + 2]);
      if (Math.min(a, b, c) !== upper || Math.max(a, b, c) !== upper + 1) continue;
      const face = [indices[k], indices[k + 1], indices[k + 2]];
      if (face.every(skin)) for (const i of face) under.add(i);
      else if (face.every(i => fabric.has(parts[slot.getX(i)]) && (bone.getX(i) === upper || ring(i)))) seam.push(face);
    }
    if (!under.size || !seam.length) continue;

    // Check for a complete turn of cloth around this elbow. The striped
    // sleeves split vertices by colour, so follow directed edges in space.
    const rim: [number, number][] = [];
    const y = (i: number) => position.getY(i) - elbow.y;
    const z = (i: number) => position.getZ(i) - elbow.z;
    let turn = 0, radius = Infinity;
    for (const face of seam) for (let k = 0; k < 3; k++) {
      const i = face[k], j = face[(k + 1) % 3];
      if (!ring(i) || !ring(j)) continue;
      rim.push([i, j]);
      turn += Math.atan2(y(i) * z(j) - z(i) * y(j), y(i) * y(j) + z(i) * z(j));
      radius = Math.min(radius, Math.hypot(y(i), z(i)));
    }
    if (Math.abs(Math.abs(turn) - 2 * Math.PI) > 0.001) continue;

    // Continue the last ring of the upper sleeve to the elbow, just inside
    // the existing fold. Two more facets along its length form a rounded end.
    const vertex = (i: number, along: number, across: number) => {
      points.push(elbow.x + sign * radius * along, elbow.y + across * y(i), elbow.z + across * z(i));
      colours.push(slot.getX(i));
      return position.count + bones.push(upper) - 1;
    };
    const edge = new Map<number, number>(), bend = new Map<number, number>(), tip = new Map<number, number>();
    const inset = 0.975, diagonal = inset * Math.SQRT1_2;
    for (const face of seam) {
      for (const i of face) {
        if (ring(i) && !edge.has(i)) {
          edge.set(i, vertex(i, 0, inset));
          bend.set(i, vertex(i, diagonal, diagonal));
          if (!tip.has(slot.getX(i))) tip.set(slot.getX(i), vertex(i, inset, 0));
        }
        added.push(edge.get(i) ?? i);
      }
    }
    for (const [i, j] of rim) {
      const a = edge.get(i)!, b = edge.get(j)!, c = bend.get(i)!, d = bend.get(j)!;
      added.push(b, a, c, b, c, d, d, c, tip.get(slot.getX(i))!);
    }
    for (const i of under) hidden.add(i);
  }

  if (!added.length) return source;
  // Exchange only the buried skin touching the hinge rings for the lining.
  // Preserve all original vertex numbers for the hand and attachment fits.
  const keep: number[] = [];
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k], b = indices[k + 1], c = indices[k + 2];
    if ((hidden.has(a) || hidden.has(b) || hidden.has(c)) && skin(a) && skin(b) && skin(c)) continue;
    keep.push(a, b, c);
  }
  const result = new BufferGeometry();
  result.setAttribute('position', new Float32BufferAttribute([...position.array, ...points], 3));
  result.setAttribute('bone', new Uint8BufferAttribute([...bone.array, ...bones], 1));
  result.setAttribute('slot', new Uint8BufferAttribute([...slot.array, ...colours], 1));
  result.setIndex(keep.concat(added));
  result.computeBoundingSphere();
  fitted.set(source, result);
  return result;
}

/** Rigid cloth and skin have different ring counts. At the shoulder or
 * wrist one can pierce the other on a bend. Give buried skin the colour
 * of the sleeve. Keep the original slots for attachment and seat fits. */
export function sleeveLining(model: Model, rest: readonly Vector3[], g: BufferGeometry) {
  const parts = model.info.parts, index = g.index?.array;
  if (!parts || !index) return;
  const { position, slot, bone } = g.attributes;
  let lining: Uint8BufferAttribute | undefined;
  for (const arm of [7, 11]) {
    const turns = new Map<number, number[]>();
    const inner = new Set<number>();
    for (let k = 0; k < index.length; k += 3) {
      const a: number = index[k], b: number = index[k+1], c: number = index[k+2], colour = slot.getX(a);
      if (slot.getX(b) !== colour || slot.getX(c) !== colour) continue;
      const lo = Math.min(bone.getX(a), bone.getX(b), bone.getX(c));
      const hi = Math.max(bone.getX(a), bone.getX(b), bone.getX(c));
      // The two skin bands meeting at the clavicle join the torso on
      // one side, and the first ring of the upper arm on the other.
      if (parts[colour] === 'body' && ((hi === arm - 1 && lo === 3) || (hi === arm && lo === arm - 1))) {
        inner.add(a); inner.add(b); inner.add(c);
      }
      // Only count the edges on a complete ring spanning the joint.
      if (hi < arm || hi > arm + 2 || lo !== hi-1 || !fabric.has(parts[colour])) continue;
      const joint = rest[hi];
      const ring = (i: number) => bone.getX(i) === hi && Math.abs(position.getX(i) - joint.x) < 0.001;
      for (let j = 0; j < 3; j++) {
        const u = index[k+j], v = index[k+(j+1)%3];
        if (!ring(u) || !ring(v)) continue;
        const y = position.getY(u)-joint.y, z = position.getZ(u)-joint.z;
        const r = position.getY(v)-joint.y, s = position.getZ(v)-joint.z;
        let sums = turns.get(colour);
        if (!sums) turns.set(colour, sums = [0, 0, 0]);
        sums[hi-arm] += Math.atan2(y*s-z*r, y*r+z*s);
      }
    }
    for (const [colour, sums] of turns) {
      const full = (i: number) => Math.abs(Math.abs(sums[i]) - 2*Math.PI) < 0.001;
      if (!full(0)) continue;
      const end = !full(1) ? arm-1 : full(2) ? arm+1 : arm;
      for (const i of index) {
        const b = bone.getX(i);
        if (parts[slot.getX(i)] !== 'body' || !(inner.has(i) || b >= arm && b <= end)) continue;
        lining ??= new Uint8BufferAttribute(slot.array, 1);
        lining.setX(i, colour);
      }
      break;
    }
  }
  return lining;
}
