// The shuttle has two skins, including an opaque lining behind its dark window band. Split the
// existing triangles at the seams of the two platform-side leaves. This keeps the actual mesh,
// lighting and pick surface together as the doors move, without changing the shared model.
import * as THREE from 'three';
import { underRailLights } from '../airtrain-platform.ts';
import { flatMaterial, type Model } from '../models/library.ts';

export function shuttleMeshes(model: Model, capacity: number): THREE.InstancedMesh[] {
  const geometry = model.geometry;
  const p = geometry.getAttribute('position');
  const slot = geometry.getAttribute('slot');
  const index = geometry.index!;
  const solid = flatMaterial();
  underRailLights(solid, 0.045);
  const tint = flatMaterial();
  tint.emissive.setRGB(0.012, 0.015, 0.018);
  tint.transparent = true;
  tint.opacity = 0.45;
  tint.depthWrite = false;
  // Body, then the two leaves sliding apart along the length of the car.
  const parts = [0, 1, 2].map(() => ({ shell: [] as number[], glass: [] as number[] }));
  for (let i = 0; i < index.count; i += 3) {
    const face = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    // The sill is at 0.580 m, the door starts at 0.585. Negative local x is the right side.
    const leaf = face.every((v) => p.getX(v) < -1 && Math.abs(p.getZ(v)) < 0.981 && p.getY(v) > 0.582 && p.getY(v) < 2.738);
    const part = parts[leaf ? (p.getZ(face[0]) < 0 ? 1 : 2) : 0];
    const window = face.every((v) => p.getY(v) > 1.369 && p.getY(v) < 2.741) &&
      face.some((v) => p.getY(v) < 2.73) && face.some((v) => p.getY(v) > 1.38) &&
      (slot.getX(face[0]) === 3 || slot.getX(face[0]) === 5 || face.every((v) => Math.abs(p.getZ(v)) < 0.981));
    (window ? part.glass : part.shell).push(...face);
  }
  return parts.map(({ shell, glass }) => {
    const g = new THREE.BufferGeometry();
    for (const attr of ['position', 'color']) g.setAttribute(attr, geometry.getAttribute(attr));
    g.setIndex(shell.concat(glass));
    g.addGroup(0, shell.length, 0);
    g.addGroup(shell.length, glass.length, 1);
    return new THREE.InstancedMesh(g, [solid, tint], capacity);
  });
}
