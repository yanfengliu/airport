import * as THREE from 'three';
import { MeshBuilder, extrudePolygon, rgb } from '../builder.ts';

/** The original joint ends in a straight chord where the tunnel used to be.
 * Turn a second plate with the tunnel so both corners still have a floor.
 * A few millimetres of overlap close the seam. A full disc would stick out
 * above a descending tunnel and introduce a step at its far edge. */
export function bridgeLanding(gap: number, capacity: number, material: THREE.Material): THREE.InstancedMesh {
  const b = new MeshBuilder(), outer: number[] = [];
  const radius = 1.76;
  const start = Math.acos((gap + 0.019) / radius);
  for (let i = 0; i <= 32; i++) {
    const a = start + (Math.PI - start) * i / 16;
    outer.push(radius * Math.cos(a), radius * Math.sin(a));
  }
  extrudePolygon(b, { outer }, -0.105, -0.002, rgb(0x74808a), rgb(0x9aa4ab));
  const plate = new THREE.InstancedMesh(b.build(), material, capacity);
  plate.name = 'jet-bridge-landing-plates';
  return plate;
}
