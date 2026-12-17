import * as THREE from 'three';
import { ENTRY_HALF } from '../../shared/jet-bridge.ts';
import { MeshBuilder, rgb, wallPolygon } from '../builder.ts';

/** Local X runs from 0 at the cab to 1 at the bumper. The centre tongue
 * slides into the doorway, while wheels can roll onto the panels either
 * side as the owner draws the case in. Both layers travel with the cab. */
export function sillPlates(capacity: number, material: THREE.Material, part: 'tongue' | 'shoulders'): THREE.InstancedMesh {
  const b = new MeshBuilder();
  const edge = rgb(0x283039), alloy = rgb(0xb4c0c6), grip = rgb(0x78878d), stripe = rgb(0xffcd4d);
  const tongue = part === 'tongue';
  // The lip rests on the cabin slab. A 3 mm step keeps the metal and
  // slab from flickering through one another. AC 150/5220-21C §2.2d,e
  // allows 6.4 mm and calls for contrast across the whole threshold.
  const top = tongue ? 0.003 : 0.001;
  // Overlap the two independently rounded floor edges by less than 1 mm.
  const start = -0.0015, tip = tongue ? 1.0015 : 1;
  const band = (from: number, to: number, lo: number, hi: number, paint: typeof edge) => {
    const p = (x: number, y: number) => b.vertex(x, y, top, 0, 0, 1, paint);
    b.quad(p(from, lo), p(to, lo), p(to, hi), p(from, hi));
  };
  const shell = (lo: number, hi: number) => {
    wallPolygon(b, { outer: [start, lo, tip, lo, tip, hi, start, hi] }, -0.035, top, edge);
    const p = (x: number, y: number) => b.vertex(x, y, -0.035, 0, 0, -1, edge);
    b.quad(p(start, lo), p(start, hi), p(tip, hi), p(tip, lo));
  };
  if (tongue) {
    const w = ENTRY_HALF;
    shell(-w, w);
    band(start, 0.02, -w, w, edge);
    band(0.02, 0.09, -w, w, stripe);
    band(0.09, 0.11, -w, w, edge);
    band(0.89, 0.91, -w, w, edge);
    band(0.91, 0.98, -w, w, stripe);
    band(0.98, tip, -w, w, edge);
    for (const sign of [-1, 1]) {
      const y = sign * (w - 0.021);
      band(0.11, 0.89, y - 0.021, y + 0.021, grip);
    }
    for (let i = 0; i < 7; i++) {
      const a = 0.11 + i * 0.78 / 7, end = a + 0.78 / 7;
      band(a, end - 0.017, -w + 0.042, w - 0.042, alloy);
      band(end - 0.017, end, -w + 0.042, w - 0.042, grip);
    }
  } else {
    for (const sign of [-1, 1]) {
      const lo = sign < 0 ? -1.62 : ENTRY_HALF, hi = sign < 0 ? -ENTRY_HALF : 1.62;
      shell(lo, hi);
      band(start, 0.04, lo, hi, edge);
      band(0.04, 0.88, lo, hi, grip);
      band(0.88, tip, lo, hi, edge);
    }
  }
  const mesh = new THREE.InstancedMesh(b.build(), material, capacity);
  mesh.name = tongue ? 'jet-bridge-sill-plates' : 'jet-bridge-sill-shoulders';
  mesh.count = 0;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}
