import * as THREE from 'three';
import { type Crowd, type Model, uploadInstances } from '../models/library.ts';
import { FINISH_HEIGHT } from '../static/terminal-finishes.ts';

// These are the foot and toe bones left planted by the Crowd shader during a reach.
// Measure the two shoes in each pose once. The same frame can be worn by a whole crowd.
const soles = new WeakMap<Model, Float32Array>();
function soleTable(model: Model): Float32Array {
  const prior = soles.get(model);
  if (prior) return prior;
  const { position, bone } = model.geometry.attributes;
  const poses = model.poses!, stride = model.info.bones! * 12;
  const frames = poses.length / stride;
  const table = new Float32Array(frames * 6);
  for (const [side, foot] of [16, 20].entries()) {
    const shoe: number[] = [];
    for (let i = 0; i < position.count; i++) {
      if (bone.getX(i) === foot || bone.getX(i) === foot + 1) shoe.push(i);
    }
    for (let f = 0; f < frames; f++) {
      let left = Infinity, right = -Infinity, front = -Infinity, back = Infinity, low = Infinity;
      for (const i of shoe) {
        const k = f * stride + 12 * bone.getX(i);
        const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
        const u = poses[k] * x + poses[k + 1] * y + poses[k + 2] * z + poses[k + 3];
        const h = poses[k + 4] * x + poses[k + 5] * y + poses[k + 6] * z + poses[k + 7];
        const v = poses[k + 8] * x + poses[k + 9] * y + poses[k + 10] * z + poses[k + 11];
        left = Math.min(left, u);
        right = Math.max(right, u);
        front = Math.max(front, v);
        back = Math.min(back, v);
        low = Math.min(low, h);
      }
      const o = f * 6 + side * 3;
      table[o] = (left + right) / 2;
      table[o + 1] = (front + back) / 2;
      table[o + 2] = low;
    }
  }
  soles.set(model, table);
  return table;
}

/** Diffuse contact shade on the floor, with a tighter patch for each planted foot.
 * One transparent batch for the detailed characters, including children and staff.
 * Their transforms already contain floor height, orientation and individual scale. */
export class FootShadows {
  readonly mesh: THREE.InstancedMesh;
  private readonly left: THREE.InstancedBufferAttribute;
  private readonly right: THREE.InstancedBufferAttribute;

  constructor(capacity: number) {
    const geometry = new THREE.PlaneGeometry(1.7, 2.5).rotateX(-Math.PI / 2);
    this.left = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.right = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('leftSole', this.left);
    geometry.setAttribute('rightSole', this.right);
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `
        attribute vec3 leftSole, rightSole;
        varying vec3 a, b;
        varying vec2 point;
        void main() {
          a = leftSole;
          b = rightSole;
          point = position.xz;
          vec4 p = instanceMatrix * vec4(position, 1.);
          p.y += ${FINISH_HEIGHT.contact}; // Just above the carpet.
          gl_Position = projectionMatrix * modelViewMatrix * p;
        }`,
      fragmentShader: `
        varying vec3 a, b;
        varying vec2 point;
        float contact(vec3 sole) {
          vec2 d = (point - sole.xy) / vec2(.13, .22);
          return (1. - smoothstep(.0, .17, sole.z)) * exp(-dot(d,d));
        }
        void main() {
          vec2 d = (point - .25 * (a.xy + b.xy)) / vec2(.39, .48);
          float shade = .26 * exp(-dot(d,d)) + .38 * max(contact(a), contact(b));
          gl_FragColor = vec4(0., 0., 0., shade);
        }`,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.name = 'foot-shadows';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  update(crowds: Iterable<Crowd>): void {
    const matrices = this.mesh.instanceMatrix;
    let count = 0;
    for (const crowd of crowds) {
      if (!crowd.count) continue;
      const table = soleTable(crowd.model);
      const n = Math.min(crowd.count, matrices.count - count);
      matrices.array.set(crowd.mesh.instanceMatrix.array.subarray(0, 16 * n), count * 16);
      for (let i = 0; i < n; i++) {
        const f = crowd.look.getX(i) * 6;
        this.left.setXYZ(count, table[f], table[f + 1], table[f + 2]);
        this.right.setXYZ(count, table[f + 3], table[f + 4], table[f + 5]);
        count++;
      }
    }
    this.mesh.count = count;
    uploadInstances(matrices, count);
    uploadInstances(this.left, count);
    uploadInstances(this.right, count);
  }
}
