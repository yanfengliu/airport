// A gate-level view can see the whole Peninsula through the glass. Keep
// every placement, tint and silhouette, but stop submitting thousands of
// triangles for each shrub when its entire crown is a couple of pixels.
import { BufferAttribute, InstancedMesh, type BufferGeometry, type Object3D, type Vector3 } from 'three';
import type { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { shareBaseGeometry } from '../models/library.ts';

let reducer: typeof MeshoptSimplifier | undefined;

/** Start with the city's other assets. Full meshes also work without WASM. */
export async function preparePropDetail(): Promise<void> {
  if (reducer) return;
  try {
    const { MeshoptSimplifier: library } = await import('three/addons/libs/meshopt_simplifier.module.js');
    if (!library.supported) return;
    await library.ready;
    reducer = library;
  } catch {
    console.warn('Scenery simplification unavailable. Drawing full geometry.');
  }
}

const blocks = new WeakMap<InstancedMesh, number>();
export function registerPropBlock(mesh: InstancedMesh, maxScale: number): void {
  blocks.set(mesh, maxScale);
}

type Tier = { geometry: BufferGeometry; error: number };
const cache = new WeakMap<BufferGeometry, Tier[]>();

// A single locked vertex can still vanish when the reducer removes the
// last triangle of a thin part (a mower handle, for example). Retain one
// face at each of the 26 axis and diagonal extremes of the original.
type Index = Uint16Array | Uint32Array;
function pinOutline(p: Float32Array, index: Index): Uint8Array {
  const lock = new Uint8Array(p.length / 3);
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    if (!(x || y || z)) continue;
    let far = -Infinity, k = 0;
    for (let j = 0; j < index.length; j++) {
      const v = 3 * index[j];
      const d = x * p[v] + y * p[v + 1] + z * p[v + 2];
      if (d > far) { far = d; k = j - j % 3; }
    }
    lock[index[k]] = lock[index[k + 1]] = lock[index[k + 2]] = 1;
  }
  return lock;
}

// Probe independent directions around the silhouette. The simplifier's
// own error measures distance to the tangent planes, missing some loss on
// e.g. the perimeter of a flat horizontal ring.
function supports(p: Float32Array, index: Index) {
  const used = [...new Set(index)];
  return Array.from({ length: 64 }, (_, i) => {
    const y = (i + .5) / 32 - 1, r = Math.sqrt(1 - y * y);
    const x = r * Math.cos(i * 2.399963), z = r * Math.sin(i * 2.399963);
    let d = -Infinity;
    for (const k of used) d = Math.max(d, x * p[k * 3] + y * p[k * 3 + 1] + z * p[k * 3 + 2]);
    return d;
  });
}

function detailLevels(source: BufferGeometry) {
  const saved = cache.get(source);
  if (saved) return saved;
  const levels: Tier[] = [{ geometry: source, error: 0 }];
  const index = source.index?.array, { position, slot } = source.attributes;
  if (!reducer || !(index instanceof Uint32Array || index instanceof Uint16Array) ||
    !(position.array instanceof Float32Array) || position.itemSize !== 3 || index.length < 240) return levels;
  const p = position.array, metres = reducer.getScale(p, 3);
  const locked = pinOutline(p, index), original = supports(p, index);
  for (const tolerance of [.014, .035, .079]) {
    const [triangles, error] = reducer.simplifyWithAttributes(index, p, 3, new Float32Array(), 0, [],
      locked, 96, tolerance, ['Permissive']);
    if (!triangles.length || triangles.length > levels.at(-1)!.geometry.index!.count * .85 ||
      !Number.isFinite(error) || error > tolerance + 1e-5) continue;
    // A simplification may join two paint regions. Do not blend a flower
    // into a branch or a lit window into the wall of a house.
    if (slot && triangles.some((v, i) => i % 3 !== 0 && slot.getX(v) !== slot.getX(triangles[i - i % 3]))) continue;
    const reduced = shareBaseGeometry({ geometry: source });
    reduced.setIndex(new BufferAttribute(triangles, 1));
    const measured = supports(p, triangles).reduce((max, radius, i) => Math.max(max, original[i] - radius), 0);
    levels.push({ geometry: reduced, error: Math.max(measured, tolerance * metres) });
  }
  cache.set(source, levels);
  return levels;
}

/** The closest possible instance of the block and its largest scale bound
 * the screen error. Selecting before the shadow pass keeps both in sync.
 * Resolution is the drawing buffer, not the CSS height. */
export function propDetail(root: Object3D) {
  const tiles: { mesh: InstancedMesh; levels: Tier[]; scale: number }[] = [];
  root.traverse(object => {
    if (!(object instanceof InstancedMesh)) return;
    const scale = blocks.get(object);
    if (!scale || !object.boundingSphere) return;
    const levels = detailLevels(object.geometry);
    if (levels.length > 1) tiles.push({ mesh: object, levels, scale });
  });
  return (eye: Vector3, height: number, fov: number) => {
    const perPixel = 2 * Math.tan(fov * Math.PI / 360) / height;
    for (const { mesh, levels, scale } of tiles) {
      const bound = mesh.boundingSphere!;
      const distance = bound.center.distanceTo(eye) - bound.radius;
      const allowed = distance < 120 ? 0 : .62 * perPixel * distance / scale;
      let i = levels.length - 1;
      while (i > 0 && levels[i].error > allowed) i--;
      mesh.geometry = levels[i].geometry;
    }
  };
}
