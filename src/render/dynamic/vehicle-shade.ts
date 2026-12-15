import * as THREE from 'three';
import { uploadInstances } from '../models/library.ts';

/**
 * The chassis and up to three pairs of contacts, each a centre and two half extents in XZ.
 * Fold the paired tyres (or grounded support pads) together. The lowest ring of tread vertices
 * lies within 8 mm of the ground. In mesh space a tread spans up to 57 cm before the short
 * trailer's length scale is applied. The smallest gap between tandem treads exceeds 90 cm.
 */
function footprint(geometry: THREE.BufferGeometry): Float32Array {
  const p = geometry.getAttribute('position');
  const tread: number[] = [];
  let back = Infinity, front = -Infinity, side = 0;
  for (let i = 0; i < p.count; i++) {
    back = Math.min(back, p.getZ(i));
    front = Math.max(front, p.getZ(i));
    if (p.getY(i) < 0.012) {
      tread.push(i);
      side = Math.max(side, Math.abs(p.getX(i)));
    }
  }
  const shape = new Float32Array(16);
  shape.set([0, (back + front) / 2, side, (front - back) / 2]);
  tread.sort((i, j) => p.getZ(i) - p.getZ(j));
  for (let i = 0, k = 4; i < tread.length; k += 4) {
    const z = p.getZ(tread[i]);
    let inside = Infinity, outside = 0;
    while (i < tread.length && p.getZ(tread[i]) - z < 0.65) {
      const x = Math.abs(p.getX(tread[i++]));
      inside = Math.min(inside, x);
      outside = Math.max(outside, x);
    }
    const end = p.getZ(tread[i - 1]);
    shape.set([(inside + outside) / 2, (z + end) / 2, (outside - inside) / 2, (end - z) / 2], k);
  }
  return shape;
}

function batch(capacity: number) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 1, 1, 0, 1, 1, 0, -1, -1, 0, -1], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = 0;
  const poses = new THREE.InstancedBufferAttribute(new Float32Array(16 * capacity), 16).setUsage(THREE.DynamicDrawUsage);
  const shapes = new THREE.InstancedBufferAttribute(new Float32Array(16 * capacity), 16).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('vehiclePose', poses);
  geometry.setAttribute('footprint', shapes);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    // Match the depth bias of the top lane paint. The upward face alone receives shade.
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3,
    vertexShader: `
      attribute mat4 vehiclePose, footprint;
      varying mat4 shape;
      varying vec2 point;
      varying float fade;
      void main() {
        shape = footprint;
        point = shape[0].xy + position.xz * (shape[0].zw + vec2(.5, .6));
        vec4 p = vehiclePose * vec4(point.x, 0., point.y, 1.);
        p.y += .008;
        vec4 view = modelViewMatrix * p;
        fade = 1. - smoothstep(120., 220., length(view.xyz));
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      varying mat4 shape;
      varying vec2 point;
      varying float fade;
      float tyre(vec4 axle) {
        if (axle.x == 0.) return 0.;
        vec2 d = abs(vec2(abs(point.x), point.y) - axle.xy) - axle.zw;
        return 1. - smoothstep(0., 1., length(max(d, vec2(0.)) / vec2(.23, .30)));
      }
      void main() {
        vec2 d = abs(point - shape[0].xy) - shape[0].zw + vec2(.3, .5);
        float chassis = 1. - smoothstep(0., 1., length(max(d, vec2(0.)) / vec2(.8, 1.1)));
        float wheels = max(tyre(shape[1]), max(tyre(shape[2]), tyre(shape[3])));
        gl_FragColor = vec4(0., 0., 0., fade * (.34 * chassis + .42 * wheels));
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'vehicle-shade';
  mesh.frustumCulled = false;
  return { mesh, poses, shapes };
}

/** One quad per detailed vehicle part. Register all fleets before adding the batch to the scene. */
export class VehicleShade {
  private readonly fleets: { mesh: THREE.InstancedMesh; shape: Float32Array }[] = [];
  private draw?: ReturnType<typeof batch>;

  register(mesh: THREE.InstancedMesh): void {
    this.fleets.push({ mesh, shape: footprint(mesh.geometry) });
  }

  private get batch() {
    return this.draw ??= batch(this.fleets.reduce((n, f) => n + f.mesh.instanceMatrix.count, 0));
  }

  get mesh() {
    return this.batch.mesh;
  }

  /** Use only the instances drawn this frame, after deck cuts, detail changes and fitting to the road. */
  update(): void {
    const { mesh, poses, shapes } = this.batch;
    let count = 0;
    for (const fleet of this.fleets) {
      const n = fleet.mesh.count;
      if (!n || !fleet.mesh.visible) continue;
      poses.array.set(fleet.mesh.instanceMatrix.array.subarray(0, 16 * n), 16 * count);
      for (let i = 0; i < n; i++) shapes.array.set(fleet.shape, 16 * (count + i));
      count += n;
    }
    mesh.geometry.instanceCount = count;
    mesh.visible = count > 0;
    uploadInstances(poses, count);
    uploadInstances(shapes, count);
  }
}
