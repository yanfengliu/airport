// The kit windsock has a rigid mast and a swivelling hoop. Pose its eleven cloth sections
// together, preserving the taper and the distances along the fabric. The eight runway ends
// share the same wind, so they still draw in one call.

import type * as THREE from 'three';
import type { Wind } from '../../sim/weather.ts';

/** FAA AC 150/5345-27F §3.2.2. The curve at lower speeds is an estimate. */
const FULL_EXTENSION = 15;

export function animateWindsocks(mesh: THREE.InstancedMesh): (wind: Wind) => void {
  const { position: original, slot } = mesh.geometry.attributes;
  mesh.geometry = mesh.geometry.clone();
  const position = mesh.geometry.attributes.position;
  const hoop: number[] = [];
  // Red and white fabric on windsock-d5df79. Its first ring is 55 cm from the pole,
  // the rest spaced about 35 cm apart along +z, including both skins at each seam.
  const rings = Array.from({ length: 11 }, () => ({ vertices: [] as number[], y: 0, z: 0 }));
  for (let i = 0; i < original.count; i += 1) {
    const y = original.getY(i), z = original.getZ(i);
    if (slot.getX(i) === 1 && y > 4 && y < 5.9) hoop.push(i);
    if (slot.getX(i) < 4) continue;
    const ring = rings[Math.round((z - 0.55) / 0.345)];
    ring.vertices.push(i);
    ring.y += y;
    ring.z += z;
  }
  for (const ring of rings) {
    ring.y /= ring.vertices.length;
    ring.z /= ring.vertices.length;
  }

  let last: Wind | undefined;
  return (wind) => {
    if (wind.direction === last?.direction && wind.knots === last.knots) return;
    last = wind;
    // Instances face east. Turn just the head about the mast, leaving the concrete foot fixed.
    const c = Math.cos(wind.direction), s = Math.sin(wind.direction);
    const place = (i: number, y: number, z: number): void => {
      const x = original.getX(i);
      position.setXYZ(i, c * x + s * z, y, c * z - s * x);
    };
    for (const i of hoop) place(i, original.getY(i), original.getZ(i));
    // The hoop holds the mouth open. In a lull the fabric bends down over the first
    // few sections and the free end hangs vertically. A stronger wind lifts the tail.
    const droop = (Math.PI / 2) * (1 - Math.min(1, wind.knots / FULL_EXTENSION));
    let { y, z } = rings[0];
    for (const [k, ring] of rings.entries()) {
      if (k > 0) {
        const prev = rings[k - 1];
        const length = Math.hypot(ring.y - prev.y, ring.z - prev.z);
        const slope = droop * Math.min(1, (k - 0.5) / 4);
        y -= length * Math.sin(slope);
        z += length * Math.cos(slope);
      }
      const tilt = droop * Math.min(1, k / 4);
      for (const i of ring.vertices) {
        const dy = original.getY(i) - ring.y;
        const radius = Math.sign(dy) * Math.hypot(dy, original.getZ(i) - ring.z);
        place(i, y + radius * Math.cos(tilt), z + radius * Math.sin(tilt));
      }
    }
    position.needsUpdate = true;
    mesh.geometry.computeBoundingSphere();
    mesh.computeBoundingSphere();
  };
}
