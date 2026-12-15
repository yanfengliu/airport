// Positions in the same local frame as the instance. The tractor and trailer each have
// their own frame, and the trailer is shortened along just one axis.
import * as THREE from 'three';
import type { VehicleKind } from '../../sim/roads/traffic.ts';
import { paintedMaterial } from './library.ts';

export interface VehicleLights {
  /** Pairs in left, right order. Two pairs where there are tandem tail lamps. */
  front: readonly THREE.Vector3[];
  rear: readonly THREE.Vector3[];
}

/** Just clear of the face for depth testing. The instance scales this along with the lamp. */
const CLEARANCE = 0.012;

/** Colour slot of the lens and, when shared, which part to take. Distances are in the
 * authored mesh, across from the centre and up from the ground, before scaling. */
type Lens = number | [slot: number, within: (across: number, up: number) => boolean];
const LENSES: Record<string, { front?: Lens[]; rear?: Lens[] }> = {
  'compact-hatchback-386417': { front: [3], rear: [5] },
  'town-car-56eeb6': { front: [5], rear: [8] },
  'hatchback-80s-e95554': { front: [5], rear: [[10, x => x < 0.62], [10, x => x > 0.62]] },
  // The outer pair of a four-headlamp grille carries the low beams.
  'station-wagon-70s-11d67b': { front: [[11, x => x > 0.65]], rear: [14] },
  'family-crossover-suv-42027f': { front: [[5, (_, y) => y > 0.8]], rear: [7] }, // above the fog lamps
  'pickup-truck-a34bf2': { front: [40], rear: [41] },
  'family-minivan-924de0': { front: [5], rear: [7] },
  'boxy-delivery-van-a3ceae': { front: [2], rear: [3] },
  'yellow-cab-8df4a0': { front: [[6, x => x > 0.3]], rear: [7] }, // exclude the plate
  'campus-shuttle-bus-27dcaa': { front: [3], rear: [[3, (_, y) => y > 0.55]] }, // clear the tailpipe
  'city-bus-49fd97': { front: [[4, (_, y) => y < 2]], rear: [5] }, // below the roof markers
  'semi-tractor-e9455c': { front: [[19, x => x > 0.91]] },
  'box-trailer-2743e6': { rear: [[29, x => x < 0.86], [29, x => x > 0.86]] },
};

/** The glass itself emits light. A screen-facing point alone loses half
 * its bright centre to the depth test when looking across a sloping lens.
 * Keep the public model and the parked fleet unmodified. */
export function luminousBody(id: string, source: THREE.BufferGeometry, paint: readonly number[], capacity: number) {
  const body = new THREE.BufferGeometry();
  for (const [key, attr] of Object.entries(source.attributes)) body.setAttribute(key, attr);
  body.setIndex(source.index);
  const p = source.attributes.position, slot = source.attributes.slot, faces = LENSES[id];
  const pairs = vehicleLights(id, source);
  const glass = new Int8Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const front = p.getZ(i) > 0;
    const lenses = front ? faces.front : faces.rear;
    if (!lenses?.some(lens => typeof lens === 'number' ? slot.getX(i) === lens
      : slot.getX(i) === lens[0] && lens[1](Math.abs(p.getX(i)), p.getY(i)))) continue;
    // The shuttle frame and the trailer's roof markers share lens colours.
    // Only light the glass at this end, within its measured housing.
    const points = front ? pairs.front : pairs.rear;
    if (points.some(l => Math.abs(l.z - p.getZ(i)) < 0.10 &&
      Math.hypot(l.x - p.getX(i), l.y - p.getY(i)) < 0.34)) glass[i] = front ? 1 : -1;
  }
  body.setAttribute('lens', new THREE.BufferAttribute(glass, 1));
  const lamps = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage);
  body.setAttribute('lamps', lamps);
  const material = paintedMaterial(paint);
  const original = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => 'lit-' + key;
  material.onBeforeCompile = function (shader, renderer) {
    original.call(this, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float lens; attribute vec2 lamps; varying vec3 vLens;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLens = max(lens, 0.0) * lamps.x * vec3(2.0, 1.78, 1.31)
          + max(-lens, 0.0) * lamps.y * vec3(1.0, 0.009, 0.005);`);
    // The same red as the signal faces, after exposure. ACES otherwise
    // rolls the brightest red into amber as the night exposure rises.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLens;')
      .replace('#include <tonemapping_fragment>', '#include <tonemapping_fragment>\ngl_FragColor.rgb = max(gl_FragColor.rgb, vLens);');
  };
  return { body, lamps, material, pairs };
}

/** These models face +Z. Measure the outermost face of the slot on each side. A domed
 * lens ends in a single point, a flat lens in a ring or rectangle of coplanar vertices. */
function faces(geometry: THREE.BufferGeometry, sign: number, lenses: Lens[] = []): THREE.Vector3[] {
  const p = geometry.getAttribute('position'), slots = geometry.getAttribute('slot');
  const points: THREE.Vector3[] = [];
  for (const lens of lenses) {
    const slot = typeof lens === 'number' ? lens : lens[0];
    for (const side of [1, -1]) {
      let depth = 0, left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
      for (let i = 0; i < p.count; i++) {
        if (slots.getX(i) !== slot) continue;
        const x = p.getX(i), y = p.getY(i), d = p.getZ(i) * sign;
        if (x * side <= 0 || d < depth || (typeof lens !== 'number' && !lens[1](x * side, y))) continue;
        if (d > depth) {
          depth = d;
          left = right = x;
          low = high = y;
        } else {
          left = Math.min(left, x);
          right = Math.max(right, x);
          low = Math.min(low, y);
          high = Math.max(high, y);
        }
      }
      if (depth > 0) points.push(new THREE.Vector3((left + right) / 2, (low + high) / 2, sign * (depth + CLEARANCE)));
    }
  }
  return points;
}

/** The distant models have plain panels. Use representative spacings and heights from
 * the scaled fleet, keeping the bus's rear lights below its window band. */
type Pair = [across: number, up: number];
const DISTANT: Record<VehicleKind, [front: Pair, rear: Pair]> = {
  car: [[0.64, 0.77], [0.66, 0.76]],
  suv: [[0.79, 0.92], [0.79, 0.8]],
  van: [[0.65, 0.66], [0.75, 0.72]],
  taxi: [[0.67, 0.72], [0.48, 0.74]],
  shuttle: [[0.79, 0.73], [0.93, 0.68]],
  bus: [[0.88, 1.29], [0.9, 1.3]],
  truck: [[1.04, 1.34], [0.86, 1.55]],
};

/** Call once when building each mesh, with the asset id or the distant vehicle kind. */
export function vehicleLights(id: string, geometry: THREE.BufferGeometry): VehicleLights {
  const lenses = LENSES[id];
  if (lenses) return { front: faces(geometry, 1, lenses.front), rear: faces(geometry, -1, lenses.rear) };

  // The simple vehicles face +X. Take the vertical ends of the painted body and metal
  // cargo box. The roof over the windscreen can project two centimetres past the body.
  const p = geometry.getAttribute('position'), colour = geometry.getAttribute('color'), normal = geometry.getAttribute('normal');
  let front = -Infinity, rear = Infinity;
  for (let i = 0; i < p.count; i++) if (Math.abs(normal.getX(i)) > 0.99 && colour.getX(i) >= 0.5) {
    front = Math.max(front, p.getX(i));
    rear = Math.min(rear, p.getX(i));
  }
  const pair = (x: number, [side, h]: Pair) => [new THREE.Vector3(x, h, -side), new THREE.Vector3(x, h, side)];
  const [head, tail] = DISTANT[id as VehicleKind];
  return { front: pair(front + CLEARANCE, head), rear: pair(rear - CLEARANCE, tail) };
}
