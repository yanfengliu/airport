// A swivel's housing stays in place while the adjoining tunnel turns. Batches share
// the source model's wall panels with a passage trimmed toward that tunnel.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { slice, type Vertex } from '../bridge-geometry.ts';
import { MeshBuilder, box, rgb } from '../builder.ts';
type Plane = (v: Vertex) => number;

const wallBand = (floor: number): Plane[] => [v => v.y - floor - 0.035, v => floor + 2.22 - v.y];
export function jointRoofAndFloor(geometry: THREE.BufferGeometry, floor: number): THREE.BufferGeometry {
  return slice(geometry, wallBand(floor), true);
}

/** A flexible curtain closes the original straight-through mouth left
 * behind as the tunnel swings. Follow the inside of the steel shell,
 * leaving the fixed gallery or aircraft side of the cab open. */
function curtain(center: number, floor: number, fixed: boolean): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const sweep = (fixed ? 145 : 122) * Math.PI / 180, count = fixed ? 30 : 26;
  const step = sweep * 2 / count;
  const pleat = [rgb(0xb7c1c8), rgb(0xc4cdd1)], foot = rgb(0x4f5c66), rail = rgb(0x768b98);
  for (let i = 0; i < count; i++) {
    const a = (fixed ? 0 : Math.PI) - sweep + (i + 0.5) * step;
    const panel = (inner: number, outer: number, low: number, high: number, paint: typeof foot) => {
      const r = (inner + outer) / 2, c = Math.cos(a), s = Math.sin(a);
      const width = outer * Math.tan(step / 2) + 0.001;
      box(b, center + r * c, r * s, floor + low, floor + high, (outer - inner) / 2, width, a, paint, paint);
      // The curtain foot projects 30 mm past the swivel plate. Close its
      // underside so the cabin cannot show through that overhang.
      if (low < 0) {
        const base = (d: number, t: number) => b.vertex(center + d*c - t*s, d*s + t*c, floor + low, 0, 0, -1, paint);
        b.quad(base(outer, width), base(outer, -width), base(inner, -width), base(inner, width));
      }
    };
    panel(1.585, 1.79, -0.01, 0.14, foot);
    panel(1.61 + 0.012 * (i % 2), 1.79, 0.14, 2.45, pleat[i % 2]);
    panel(1.568, 1.628, 0.917, 0.976, rail);
  }
  return slice(b.build(), []);
}

const BINS = 32;
const byGeometry = new WeakMap<THREE.BufferGeometry, Map<number, THREE.BufferGeometry>>();
export class JointWalls {
  readonly group = new THREE.Group();
  private meshes = new Map<number, THREE.InstancedMesh>();
  private variants: Map<number, THREE.BufferGeometry>;
  private band: THREE.BufferGeometry;
  private center: number;
  private capacity: number;
  private material: THREE.Material;
  private half: number;

  constructor(source: THREE.BufferGeometry, floor: number, center: number, material: THREE.Material, capacity: number, fixedLink = false) {
    this.center = center; this.capacity = capacity; this.material = material;
    // The rotating tunnel starts at a 1.07 m half-width and ends at
    // 1.31 m. Allow for the angular sweep within one batch on both sides.
    this.half = fixedLink ? 0.70 : 0.94;
    this.band = slice(source, wallBand(floor));
    // The back of the rotunda meets the 2.6 m fixed gallery. Leave its full opening
    // clear, including where the last fixed link turns beside the pedestal.
    if (fixedLink) this.band = slice(this.band, [v => center - v.x, v => 1.45 - v.z, v => 1.45 + v.z], true);
    if (floor > 0) this.band = mergeGeometries([this.band, curtain(center, floor, fixedLink)]);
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
        const width = (v: Vertex) => this.half + forward(v) * Math.tan(Math.PI / BINS);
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
