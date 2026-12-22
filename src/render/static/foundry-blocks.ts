// Shared frustum-culled GPU-instancing helpers for Form Foundry neighborhood trees, yard props,
// and California Peninsula house archetypes. Splits instances into spatial grid blocks so distant
// San Bruno / Millbrae lots cull cleanly while keeping draw calls minimal.

import * as THREE from 'three';
import { flatMaterial, placement, tintedMaterial, type Model, type Models } from '../models/library.ts';
import { registerPropBlock } from './prop-detail.ts';

export interface FoundryInstance {
  x: number;
  y: number;
  h?: number;
  facing: number;
  sx?: number;
  sy?: number;
  sz?: number;
  /** Optional multiplicative tint hex color (used when drawn with `tintedMaterial` or `houseGlowMaterial`). */
  tint?: number;
}

export const TREE_FOUNDRY_IDS = [
  'california-coast-live-oak',
  'peninsula-broadleaf-tree',
  'italian-cypress-tree',
  'ornamental-flowering-tree',
  'california-garden-shrub',
] as const;

export const YARD_PROP_FOUNDRY_IDS = [
  'backyard-trampoline',
  'wooden-swing-set',
  'inflatable-kiddie-pool',
  'pool-float-ring-set',
  'backyard-bbq-grill-station',
  'kids-wooden-sandbox',
  'backyard-doghouse',
  'backyard-soccer-goal',
  'kids-ride-on-toy-car',
  'cedar-adirondack-chair',
  'teak-poolside-chaise-lounger',
  'stone-garden-fire-pit',
  'picnic-table-umbrella-set',
  'curved-arc-hammock-stand',
  'cantilever-patio-parasol',
  'slatted-teak-garden-bench',
  'wrought-iron-bistro-table',
  'folding-teak-bistro-chair',
  'garden-pergola-archway',
  'garden-potting-shed',
  'cedar-raised-garden-bed',
  'terracotta-tiered-planter',
  'vintage-garden-wheelbarrow',
  'push-reel-lawn-mower',
  'street-basketball-hoop',
  'three-bin-recycling-bank',
] as const;

export const HOUSE_FOUNDRY_IDS = [
  'peninsula-california-ranch',
  'peninsula-craftsman-bungalow',
  'peninsula-spanish-mission',
  'peninsula-midcentury-eichler',
  'peninsula-two-story-bay',
] as const;

/** Identify green foliage palette slots on a botanical Form Foundry model (excluding bark and blossoms). */
export function foliageSlotsOf(model: Model): number[] {
  const pal = model.info.palette;
  const slots: number[] = [];
  for (let i = 0; i < pal.length; i += 3) {
    const r = pal[i];
    const g = pal[i + 1];
    const b = pal[i + 2];
    if (g > r + 0.012 && g > b + 0.012) slots.push(i / 3);
  }
  return slots;
}

/**
 * Identify stucco/clapboard wall slots and dark blue-slate window glass slots on a Peninsula
 * Form Foundry house model (slots are linear RGB).
 */
export function houseSlotsOf(model: Model): { wallSlots: number[]; glassSlots: number[] } {
  const pal = model.info.palette;
  const wallSlots: number[] = [];
  const glassSlots: number[] = [];
  for (let s = 0; s < pal.length / 3; s += 1) {
    const r = pal[s * 3];
    const g = pal[s * 3 + 1];
    const b = pal[s * 3 + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    // Authored Peninsula window glazing (#20374c..#294a63) is deep slate-blue with low luminance.
    if (r < 0.038 && g < 0.075 && b > 0.075 && b < 0.125 && b > r * 2.4) {
      glassSlots.push(s);
      continue;
    }
    // Primary exterior stucco/clapboard wall (excludes bright white trim >= 0.80, concrete plinths <= 0.35, and saturated brass/doors).
    if (lum > 0.35 && lum < 0.80 && chroma < 0.28) {
      wallSlots.push(s);
    }
  }
  return { wallSlots, glassSlots };
}

/**
 * Split a list of Form Foundry model placements into frustum-culled `blockSize x blockSize`
 * spatial `InstancedMesh` blocks using exact map-to-world `placement()` transforms.
 */
interface Block {
  key: string;
  matrices: Float32Array;
  colors: Float32Array | null;
  cx: number;
  cy: number;
  cz: number;
  halfDiag: number;
  maxScale: number;
}

export function planBlocks(instances: readonly FoundryInstance[], blockSize: number, useColor = true): Block[] {
  const blocks: Block[] = [];
  const buckets = new Map<string, FoundryInstance[]>();
  for (const inst of instances) {
    const k = `${Math.floor(inst.x / blockSize)},${Math.floor(inst.y / blockSize)}`;
    let list = buckets.get(k);
    if (!list) {
      list = [];
      buckets.set(k, list);
    }
    list.push(inst);
  }

  const mat4 = new THREE.Matrix4();
  const color = new THREE.Color();
  for (const [key, list] of buckets) {
    const matrices = new Float32Array(list.length * 16);
    const colors = useColor ? new Float32Array(list.length * 3) : null;
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    let maxScale = 1;
    for (let i = 0; i < list.length; i += 1) {
      const it = list[i];
      const h = it.h ?? 0;
      const sx = it.sx ?? 1;
      const sy = it.sy ?? 1;
      const sz = it.sz ?? 1;
      placement(mat4, it.x, it.y, h, it.facing, sx, sy, sz);
      mat4.toArray(matrices, i * 16);
      if (colors) color.setHex(it.tint ?? 0xffffff).toArray(colors, i * 3);
      const wz = -it.y;
      if (it.x < minX) minX = it.x;
      if (it.x > maxX) maxX = it.x;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
      if (wz < minZ) minZ = wz;
      if (wz > maxZ) maxZ = wz;
      const s = Math.max(sx, sy, sz);
      if (s > maxScale) maxScale = s;
    }
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const halfDiag = Math.hypot(maxX - cx, maxY - cy, maxZ - cz);
    blocks.push({ key, matrices, colors, cx, cy, cz, halfDiag, maxScale });
  }
  return blocks;
}

export function buildFoundryBlocks(name: string, model: Model, material: THREE.Material, blocks: Block[], castShadow = true): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  const sphere = model.geometry.boundingSphere;
  const geoPad = sphere ? sphere.center.length() + sphere.radius : 12;
  for (const { key, matrices, colors, cx, cy, cz, halfDiag, maxScale } of blocks) {
    const mesh = new THREE.InstancedMesh(model.geometry, material, 0);
    mesh.name = `${name}-${key}`;
    mesh.instanceMatrix = new THREE.InstancedBufferAttribute(matrices, 16);
    if (colors) mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    mesh.count = matrices.length / 16;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), halfDiag + geoPad * maxScale);
    registerPropBlock(mesh, maxScale);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** Collect Form Foundry prop placements across lots and flush each model into spatial instanced blocks. */
export class FoundryPropBatcher {
  private readonly queues = new Map<string, FoundryInstance[]>();
  private readonly models: Models | undefined;

  constructor(models?: Models) {
    this.models = models;
  }

  has(id: string): boolean {
    return this.models?.has(id) ?? false;
  }

  add(id: string, inst: FoundryInstance): boolean {
    if (!this.models?.has(id)) return false;
    let list = this.queues.get(id);
    if (!list) {
      list = [];
      this.queues.set(id, list);
    }
    list.push(inst);
    return true;
  }

  blocks(blockSize: number) {
    return Array.from(this.queues, ([id, instances]) => ({ id, blocks: planBlocks(instances, blockSize, false) }));
  }
}

export function drawProps(models: Models | undefined, props: ReturnType<FoundryPropBatcher['blocks']>, shadowIds: ReadonlySet<string>) {
  const group = new THREE.Group();
  group.name = 'yard-props';
  if (models && props.length) {
    const material = flatMaterial();
    for (const { id, blocks } of props) {
      const model = models.get(id);
      if (model && blocks.length) group.add(buildFoundryBlocks(`yard-prop-${id}`, model, material, blocks, shadowIds.has(id)));
    }
  }
  return group;
}

/** Shared multiplicative greenery tints for Peninsula trees & shrubs (keeps bark/blossoms natural). */
export const TREE_TINT_FACTORS = [
  0xffffff,
  0xf2fae6,
  0xe4f2dc,
  0xf7f5de,
  0xdbe9d4,
  0xebf5df,
  0xd6e6d0,
] as const;

export const CYPRESS_TINT_FACTORS = [
  0xffffff,
  0xeef5eb,
  0xe0ece0,
  0xf2f4e6,
] as const;

export const SHRUB_TINT_FACTORS = [
  0xffffff,
  0xeef7e4,
  0xe2eedc,
  0xf4f6e2,
  0xdbe8d6,
] as const;

/** Build a tinted-foliage material for a botanical Form Foundry model (or plain flatMaterial if no green slots). */
export function treeMaterialFor(model: Model): THREE.MeshLambertMaterial {
  const slots = foliageSlotsOf(model);
  return slots.length ? tintedMaterial(slots) : flatMaterial();
}
