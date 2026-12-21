import * as THREE from 'three';

/**
 * The normal material precompile omits the shadow pass. Its first six shader
 * links would otherwise each stall the GPU queue between mesh uploads.
 * Compile only the vertex layouts used by the airport's shadow casters.
 * No pixels are drawn. Keep the references until the real casters use them.
 */
export function prepareShadows(renderer: THREE.WebGLRenderer, camera: THREE.Camera, scene: THREE.Scene): () => void {
  const sample = new THREE.Group();
  const plain = new THREE.BufferGeometry();
  plain.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
  const smooth = plain.clone();
  smooth.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
  smooth.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
  const map = new THREE.Texture();
  const back = new THREE.MeshDepthMaterial({ side: THREE.BackSide });
  const both = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  const mapped = new THREE.MeshDepthMaterial({ side: THREE.BackSide, map });
  const instances = new THREE.InstancedMesh(plain, back, 1);
  const painted = new THREE.InstancedMesh(plain, back, 1);
  painted.setColorAt(0, new THREE.Color());
  const shaded = new THREE.InstancedMesh(smooth, back, 1);
  sample.add(instances, painted, shaded, new THREE.Mesh(smooth, back), new THREE.Mesh(smooth, both), new THREE.Mesh(smooth, mapped));

  const release = () => {
    for (const resource of [instances, painted, shaded, back, both, mapped, plain, smooth, map]) resource.dispose();
  };
  // Shadow maps use linear output and no fog, even on a hazy day.
  const target = new THREE.WebGLRenderTarget(1, 1);
  const previous = renderer.getRenderTarget();
  const fog = scene.fog;
  try {
    renderer.setRenderTarget(target);
    scene.fog = null;
    renderer.compile(sample, camera, scene);
    return release;
  } catch (error) {
    release();
    throw error;
  } finally {
    scene.fog = fog;
    renderer.setRenderTarget(previous);
    target.dispose();
  }
}
