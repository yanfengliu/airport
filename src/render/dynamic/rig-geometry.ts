// Runtime articulations of the registered equipment. The original catalog geometry is immutable.
import * as THREE from 'three';
import { MeshBuilder, box, rgb } from '../builder.ts';

export function transferPlate() {
  const b = new MeshBuilder();
  box(b, 0, 0, -0.075, 0, 0.5, 0.5, 0, rgb(0x686e72), rgb(0xa8acaa));
  return b.build();
}

/** The converted cart ends with the 368 triangles of the GLB's separately named load-mesh.
 * Remove that demonstration load, preserving the floor, roof, curtains, drawbar and wheels. */
export function emptyBaggageCart(source: THREE.BufferGeometry) {
  const empty = source.clone();
  empty.name = 'baggage-cart-b1bb82/empty-v1';
  empty.setDrawRange(0, source.index!.count - 1104);
  return empty;
}

/** One metre of vertical travel at the working end. The renderer applies the actual lift
 * individually per stand. Narrow belts stay hinged at the loading foot; container rear tables
 * rise on their scissor support independently of the operator cab, tyres and chassis. */
export function workingLoader(source: THREE.BufferGeometry, wide: boolean) {
  const result = source.clone(), pos = result.getAttribute('position'), delta = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    let lift = 0;
    if (wide && z < -1.38) lift = Math.min(1, Math.max(0, (y - 0.62) / (1.44 - 0.62)));
    if (!wide && x >= -0.86 && x <= 0.02) {
      const run = Math.max(0, Math.min(1, (z + 3.80) / 7.51));
      const surface = 0.97 + 0.83 * run;
      if (y >= surface - 0.23) lift = run;
    }
    delta[i * 3 + 1] = lift;
  }
  result.name = wide ? 'container-loader-254a74/lifting-v1' : 'belt-loader-3d84fd/hinged-v1';
  result.morphTargetsRelative = true;
  result.morphAttributes.position = [new THREE.Float32BufferAttribute(delta, 3)];
  return result;
}
