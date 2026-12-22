// A runtime assembly of the registered aircraft mesh with its boarding-side forward door open.
// Work once per type and side. Preserve every untouched triangle, including the airline livery.
import * as THREE from 'three';
import { airframe, type AirframeType } from '../../shared/airframe.ts';
import { CABIN_FLOOR_DEPTH, cabinOf } from '../../shared/cabin.ts';
import { ENTRY_HALF, frontSillRadius } from '../../shared/jet-bridge.ts';

/** side is +1 on the pilot's left, which is -Z in the aircraft renderer. */
export function openAircraftDoor(source: THREE.BufferGeometry, type: AirframeType, side: 1 | -1): THREE.BufferGeometry {
  const { x, sill } = airframe(type).doors.front;
  const outer = frontSillRadius(type);
  return openHatch(source, side, { x, sill, half: ENTRY_HALF, header: sill + 1.98, outer, inner: Math.max(0.30, outer - 1.04) });
}

interface Hatch {
  x: number; sill: number; half: number; header: number; outer: number; inner: number;
}

/** Replace the entire room in the closed model, including the wheel boxes and
 * the original window panels. The new inner and outer walls meet the belly at
 * the underside of the floor. The tail stays attached to the aft cap.
 * The dorsal fillet can extend several rows into the removed roof. Cut
 * it at the same station so it cannot hang over the passengers. */
export function cutCabin(source: THREE.BufferGeometry, type: AirframeType): THREE.BufferGeometry {
  const f = airframe(type), cabin = cabinOf(type);
  const limit = f.ry + 0.14;
  return clip(source, [[0, 1, cabin.aft], [0, -1, -cabin.fore], [1, 1, f.doors.front.sill - CABIN_FLOOR_DEPTH],
    [2, 1, -limit], [2, -1, -limit]]);
}

/** Cut a visual opening in the existing aircraft skin; separate livery surfaces only need
 * the aperture, since the actual body already supplies the recessed jambs and floor. */
export function openHatch(source: THREE.BufferGeometry, side: 1 | -1, hatch: Hatch, line = true): THREE.BufferGeometry {
  const { x, sill, half, header, inner } = hatch;
  return clip(source, [[0, 1, x - half], [0, -1, -(x + half)], [1, 1, sill], [1, -1, -header], [2, -side, inner]],
    line ? { ...hatch, side } : undefined);
}

function clip(source: THREE.BufferGeometry, planes: number[][], lining?: Hatch & { side: number }): THREE.BufferGeometry {
  const attributes = Object.entries(source.attributes).map(([name, attribute]) => {
    const values = new Array<number>(attribute.array.length);
    for (let i = 0; i < values.length; i++) values[i] = attribute.array[i];
    return { name, size: attribute.itemSize, values };
  });
  const pos = attributes.find(a => a.name === 'position')!.values;
  const indices: number[] = [];
  const reveals: { a: number; b: number; axis: number; sign: number }[] = [];

  function edge(a: number, b: number, t: number): number {
    const result = pos.length / 3;
    for (const { values, size } of attributes) {
      for (let j = 0; j < size; j++) values.push(THREE.MathUtils.lerp(values[a * size + j], values[b * size + j], t));
    }
    return result;
  }
  function keep(face: number[]): void {
    for (let i = 2; i < face.length; i++) indices.push(face[0], face[i - 1], face[i]);
  }
  // Classify each original vertex once against the five faces of the cut.
  // A bit common to all three corners leaves the entire triangle outside.
  const outsideMask = new Uint8Array(pos.length / 3);
  for (const [bit, [axis, sign, limit]] of planes.entries()) {
    for (let i = 0; i < outsideMask.length; i++) {
      if (sign * pos[3 * i + axis] <= limit) outsideMask[i] |= 1 << bit;
    }
  }
  const index = source.index?.array;
  const count = index?.length ?? outsideMask.length;
  for (let at = 0; at < count; at += 3) {
    const a = index?.[at] ?? at, b = index?.[at + 1] ?? at + 1, c = index?.[at + 2] ?? at + 2;
    if (outsideMask[a] & outsideMask[b] & outsideMask[c]) {
      indices.push(a, b, c);
      continue;
    }
    let rest = [a, b, c];
    for (const [axis, sign, limit] of planes) {
      if (!rest.length) break;
      const outside: number[] = [], inside: number[] = [];
      for (let k = 0; k < rest.length; k++) {
        const a = rest[k], b = rest[(k + 1) % rest.length];
        const da = sign * pos[a * 3 + axis] - limit, db = sign * pos[b * 3 + axis] - limit;
        if (da <= 0) outside.push(a);
        if (da >= 0) inside.push(a);
        if (da * db < 0) {
          const v = edge(a, b, da / (da - db));
          inside.push(v);
          outside.push(v);
        }
      }
      keep(outside);
      rest = inside;
    }
    // Follow the true curved skin at both jambs and the header when lining the vestibule.
    if (!lining) continue;
    for (let k = 0; k < rest.length; k++) {
      const a = rest[k], b = rest[(k + 1) % rest.length];
      for (const [axis, sign, limit] of [planes[0], planes[1], planes[3]]) {
        if (Math.abs(sign * pos[a * 3 + axis] - limit) < 1e-6 && Math.abs(sign * pos[b * 3 + axis] - limit) < 1e-6) {
          reveals.push({ a, b, axis, sign });
        }
      }
    }
  }

  // A level threshold leads to the cabin. The recessed inner lining is visible through the cut.
  // Each quad faces the opening. A negative colour slot preserves its own finish under any livery.
  function panel(corners: number[][], normal: number[], colour: number[]): void {
    const first = pos.length / 3;
    for (const corner of corners) {
      for (const { name, size, values } of attributes) {
        const vector = name === 'position' ? corner : name === 'normal' ? normal : name === 'color' ? colour : [];
        for (let j = 0; j < size; j++) values.push(vector[j] ?? (name === 'slot' ? -1 : 0));
      }
    }
    const [a, b, c] = corners.map(p => new THREE.Vector3(...p as [number, number, number]));
    if (b.sub(a).cross(c.sub(a)).dot(new THREE.Vector3(...normal as [number, number, number])) > 0) keep([first, first + 1, first + 2, first + 3]);
    else keep([first, first + 3, first + 2, first + 1]);
  }
  if (lining) {
    const { x, half, side, outer, inner, sill, header } = lining;
    const fore = x + half, aft = x - half, lip = -side * outer, rear = -side * inner;
    for (const { a, b, axis, sign } of reveals) {
      const p = pos.slice(a * 3, a * 3 + 3), q = pos.slice(b * 3, b * 3 + 3);
      const normal = [0, 0, 0];
      normal[axis] = sign;
      panel([p, q, [q[0], q[1], rear], [p[0], p[1], rear]], normal, [0.17, 0.19, 0.20]);
    }
    panel([[aft,sill,lip], [fore,sill,lip], [fore,sill,rear], [aft,sill,rear]], [0,1,0], [0.24,0.26,0.27]);
    panel([[aft,sill,rear], [fore,sill,rear], [fore,header,rear], [aft,header,rear]], [0,0,-side], [0.057,0.065,0.075]);
  }

  const result = new THREE.BufferGeometry();
  for (const { name, values, size } of attributes) result.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
  result.setIndex(indices);
  result.computeBoundingSphere();
  return result;
}
