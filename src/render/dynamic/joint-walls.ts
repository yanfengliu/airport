// A swivel's housing stays in place while the adjoining tunnel turns. Batches share
// the source model's wall panels with a passage trimmed toward that tunnel.
import * as THREE from 'three';

import { slice, type Vertex } from '../bridge-geometry.ts';
type Plane = (v: Vertex) => number;

const wallBand = (floor: number): Plane[] => [v => v.y - floor - 0.035, v => floor + 2.22 - v.y];
export function jointRoofAndFloor(geometry: THREE.BufferGeometry, floor: number): THREE.BufferGeometry {
  return slice(geometry, wallBand(floor), true);
}

const BINS = 16;
const byGeometry = new WeakMap<THREE.BufferGeometry, Map<number, THREE.BufferGeometry>>();
export class JointWalls {
  readonly group = new THREE.Group();
  private meshes = new Map<number, THREE.InstancedMesh>();
  private variants: Map<number, THREE.BufferGeometry>;
  private band: THREE.BufferGeometry;
  private center: number;
  private capacity: number;
  private material: THREE.Material;

  constructor(source: THREE.BufferGeometry, floor: number, center: number, material: THREE.Material, capacity: number, fixedLink = false) {
    this.center = center; this.capacity = capacity; this.material = material;
    this.band = slice(source, wallBand(floor));
    // The back of the rotunda meets the 2.6 m fixed gallery. Leave its full opening
    // clear, including where the last fixed link turns beside the pedestal.
    if (fixedLink) this.band = slice(this.band, [v => center - v.x, v => 1.45 - v.z, v => 1.45 + v.z], true);
    this.variants = byGeometry.get(source) ?? new Map();
    byGeometry.set(source, this.variants);
    this.group.name = 'jet-bridge-joint-walls';
  }

  begin(): void { for (const mesh of this.meshes.values()) mesh.count = 0; }

  /** The opening is wide enough for the whole interval of angles represented by this batch. */
  add(angle: number, matrix: THREE.Matrix4): void {
    const bin = (Math.round(angle / (2 * Math.PI) * BINS) + BINS) % BINS;
    let mesh = this.meshes.get(bin);
    if (!mesh) {
      let geometry = this.variants.get(bin);
      if (!geometry) {
        const a = bin * 2 * Math.PI / BINS, c = Math.cos(a), s = Math.sin(a);
        const forward = (v: Vertex) => (v.x - this.center) * c + v.z * s;
        const across = (v: Vertex) => -(v.x - this.center) * s + v.z * c;
        const width = (v: Vertex) => 1.04 + forward(v) * Math.tan(Math.PI / BINS);
        geometry = slice(this.band, [v => forward(v) + 0.55, v => width(v) - across(v), v => width(v) + across(v)], true);
        this.variants.set(bin, geometry);
      }
      mesh = new THREE.InstancedMesh(geometry, this.material, this.capacity);
      mesh.name = 'jet-bridge-swivel-panels';
      mesh.count = 0; mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.meshes.set(bin, mesh); this.group.add(mesh);
    }
    mesh.setMatrixAt(mesh.count++, matrix);
  }

  end(): void {
    for (const mesh of this.meshes.values()) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingSphere = null;
    }
  }
}
