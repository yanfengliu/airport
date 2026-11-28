import * as THREE from 'three';

/** The cab's sliding floor lip, 0.82 m wide, with its top on the passenger walking surface.
 * Local x runs from 0 at the rigid cab face to 1 at the tip; per-instance scale sets the reach. */
export function sillPlates(capacity: number): THREE.InstancedMesh {
  const thickness = 0.035;
  const geometry = new THREE.BoxGeometry(1, thickness, 0.82);
  geometry.translate(0.5, -thickness / 2, 0);
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ color: 0x9da6a8, roughness: 0.65, metalness: 0.35 }), capacity);
  mesh.name = 'jet-bridge-sill-plates';
  mesh.count = 0;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}
