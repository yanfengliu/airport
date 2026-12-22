import * as THREE from 'three';
import { type Crowd, type Model, uploadInstances } from '../models/library.ts';
import { rollerPatch } from './travel-bag.ts';
import { FINISH_HEIGHT } from '../static/terminal-finishes.ts';

// These are the foot and toe bones left planted by the Crowd shader during a reach.
// Measure the two shoes in each pose once. The same frame can be worn by a whole crowd.
const soles = new WeakMap<Model, { shoes: { vertices: number[]; bounds: THREE.Box3 }[]; table: Float32Array }>();
function planted(pose: Float32Array, k: number): boolean {
  if (pose[k+1] || pose[k+2] || pose[k+4] || pose[k+6] || pose[k+8] || pose[k+9] || pose[k+5] < 0) return false;
  for (let i = 0; i < 12; i++) if (pose[k+i] !== pose[k+12+i]) return false;
  return true;
}
function soleTable(model: Model, live?: Crowd, instanceRows = false): Float32Array {
  let entry = soles.get(model);
  if (entry && !live) return entry.table;
  const { position, bone, rowPosition } = model.geometry.attributes;
  const poses = model.poses!, stride = model.info.bones! * 12;
  const frames = live?.count || poses.length / stride;
  if (!entry) {
    const shoes = [16, 20].map(foot => {
      const vertices: number[] = [], bounds = new THREE.Box3(), point = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        if (bone.getX(i) !== foot && bone.getX(i) !== foot + 1) continue;
        vertices.push(i);
        bounds.expandByPoint(point.fromBufferAttribute(position, i));
      }
      return { vertices, bounds };
    });
    entry = { shoes, table: new Float32Array(6 * poses.length / stride) };
    soles.set(model, entry);
  }
  // The aisle has a new pose for each walker each frame.
  if (entry.table.length < frames * 6) entry.table = new Float32Array(6 * poses.length / stride);
  const { table, shoes } = entry;
  for (const [side, { vertices, bounds }] of shoes.entries()) {
    for (let f = 0; f < frames; f++) {
      let left = Infinity, right = -Infinity, front = -Infinity, back = Infinity, low = Infinity;
      const frame = instanceRows ? f : live ? live.look.getX(f) : f;
      const amount = live && rowPosition ? -live.look.getW(f) : 0;
      const o = f * 6 + side * 3, k = frame * stride + 12 * (16 + side * 4);
      // A seated hand or head can move while its two shoe joints share
      // one diagonal scale and translation. Their extrema stay on the
      // same vertices. Keep scanning vertices during a turn or gait.
      if (live && !amount && planted(poses, k)) {
        const { min, max } = bounds;
        table[o] = poses[k] * (min.x + max.x) / 2 + poses[k + 3];
        table[o + 1] = poses[k + 10] * (min.z + max.z) / 2 + poses[k + 11];
        table[o + 2] = poses[k + 5] * min.y + poses[k + 7];
        continue;
      }
      for (const i of vertices) {
        const k = frame * stride + 12 * bone.getX(i);
        const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
        let u = poses[k] * x + poses[k + 1] * y + poses[k + 2] * z + poses[k + 3];
        let h = poses[k + 4] * x + poses[k + 5] * y + poses[k + 6] * z + poses[k + 7];
        let v = poses[k + 8] * x + poses[k + 9] * y + poses[k + 10] * z + poses[k + 11];
        if (amount > 0) {
          const a = rowPosition.getX(i), b = rowPosition.getY(i), c = rowPosition.getZ(i);
          const g = k + stride;
          u += amount * (poses[g] * a + poses[g + 1] * b + poses[g + 2] * c + poses[g + 3] - u);
          h += amount * (poses[g + 4] * a + poses[g + 5] * b + poses[g + 6] * c + poses[g + 7] - h);
          v += amount * (poses[g + 8] * a + poses[g + 9] * b + poses[g + 10] * c + poses[g + 11] - v);
        }
        left = Math.min(left, u);
        right = Math.max(right, u);
        front = Math.max(front, v);
        back = Math.min(back, v);
        low = Math.min(low, h);
      }
      table[o] = (left + right) / 2;
      table[o + 1] = (front + back) / 2;
      table[o + 2] = low;
    }
  }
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

  private append(crowds: Iterable<Crowd & { readonly liveRows?: Model }>, count: number, live: boolean): number {
    const matrices = this.mesh.instanceMatrix;
    for (const crowd of crowds) {
      if (!crowd.count) continue;
      const rows = crowd.liveRows;
      const table = soleTable(rows ?? crowd.model, live || rows ? crowd : undefined, !!rows);
      const n = Math.min(crowd.count, matrices.count - count);
      matrices.array.set(crowd.mesh.instanceMatrix.array.subarray(0, 16 * n), count * 16);
      for (let i = 0; i < n; i++) {
        // +Z follows the walking direction. Shear the shadow alone to match
        // the ramp and clear the 21 mm lip between telescoping sections.
        const grade = crowd.shadowGrade?.[i];
        if (grade) {
          const k = 16 * count;
          matrices.array[k + 9] = grade * matrices.array[k + 5];
          matrices.array[k + 13] += .023;
        }
        const f = (live || rows ? i : crowd.look.getX(i)) * 6;
        this.left.setXYZ(count, table[f], table[f + 1], table[f + 2]);
        this.right.setXYZ(count, table[f + 3], table[f + 4], table[f + 5]);
        count++;
      }
    }
    return count;
  }

  update(crowds: Iterable<Crowd>, live?: Iterable<Crowd>): void {
    const fixed = this.append(crowds, 0, false);
    const count = live ? this.append(live, fixed, true) : fixed;
    this.mesh.count = count;
    uploadInstances(this.mesh.instanceMatrix, count);
    uploadInstances(this.left, count);
    uploadInstances(this.right, count);
  }
}

/** Only the nearby rolling cases. Use the wheel contact and a soft
 * patch under the case, both in one draw independent of the people. */
export class RollerShadows {
  readonly mesh: THREE.InstancedMesh;
  private readonly matrix = new THREE.Matrix4();

  constructor(capacity: number) {
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `
        varying vec2 point;
        void main() {
          point = position.xz;
          vec4 p = instanceMatrix * vec4(position, 1.);
          p.y += ${FINISH_HEIGHT.contact};
          gl_Position = projectionMatrix * modelViewMatrix * p;
        }`,
      fragmentShader: `
        varying vec2 point;
        void main() {
          vec2 wheel = (vec2(abs(point.x), point.y) - vec2(.24, 0.)) / vec2(.094, .058);
          vec2 body = (point + vec2(0., .065)) / vec2(.29, .19);
          float shade = .21 * exp(-dot(body, body)) + .33 * exp(-dot(wheel, wheel));
          gl_FragColor = vec4(0., 0., 0., shade);
        }`,
    });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry().rotateX(-Math.PI / 2), material, capacity);
    this.mesh.name = 'roller-shadows';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  begin() { this.mesh.count = 0; }
  add(model: Model | undefined, bag: THREE.Matrix4, floor: number) {
    if (!model?.info.pull || this.mesh.count === this.mesh.instanceMatrix.count) return;
    this.mesh.setMatrixAt(this.mesh.count++, rollerPatch(this.matrix, model, bag, floor));
  }
  end() { uploadInstances(this.mesh.instanceMatrix, this.mesh.count); }
}
