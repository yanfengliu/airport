// The models drawn from public/models: Polyfork's low-poly furniture, equipment, luggage and
// people (CC BY 4.0, credited in public/models/CREDITS.md, converted by tools/models/polyfork.ts).
// Each is a mesh of flat faces coloured by slot. Props are drawn many at a time as instances.
// People are posed on the GPU from the bone matrices of their poses, a walk cycle, standing and
// sitting, and dressed from a table of colours in which each row is an outfit, so that one model
// gives a crowd of people dressed differently: the customizable part of the library.

import { bridgeLevels, lightTravellers } from '../bridge-light.ts';
import { foldShader } from './cloth-skin.ts';
import { complexion, cornea, expression, tissue } from './portrait-skin.ts';
import { comb, daylightGlint, fibreHeader, fibreLobes, hang } from './fibre-light.ts';
import * as THREE from 'three';
import { fitSatchel } from './satchel-fit.ts';
import { fitChest } from './chest-fit.ts';
import { fitHeadset } from './head-fit.ts';

export interface ModelInfo {
  id: string;
  name: string;
  role: 'prop' | 'character';
  /** Whose it is: Polyfork's, converted, or our own (tools/models/original/). */
  source?: 'polyfork' | 'original' | 'form-foundry';
  /** Centre of the carry grip in the authored model frame. */
  grip?: [number, number, number];
  claimRest?: number[];
  /** Human donor for a fitted Form Foundry outfit. */
  humanBase?: string;
  /** Authored telescoping travel, and welded vertex ranges belonging to the handle. */
  pull?: {axis:'x'|'y'; travel:number; ranges:number[]};
  /** What kind of thing it is, as Polyfork sorts its models: vehicle, building, prop, character... */
  category?: string;
  credit: string;
  page: string;
  changed: string;
  /** Real size, metres: across its front, height, depth. */
  size: [number, number, number];
  file: string;
  vertices: number;
  triangles: number;
  box: number[];
  palette: number[];
  /** Optional opacity per palette slot for authored display glazing. */
  opacity?:number[];
  /**
   * What each colour slot is: for characters the part it is on (body, hair, top, coat...); for our
   * own models its name (fuselage, livery, stripe...).
   */
  parts?: string[];
  /** For a model with parts that move (characters, and our own models' doors and gear): how many. */
  bones?: number;
  poses?: Record<string, [number, number]>;
  /** For characters: metres one cycle of the walk, and of the run, carries them. */
  stride?: number;
  runStride?: number;
}

export interface Model {
  info: ModelInfo;
  /** Positions in metres in the model's own frame (y up, front +z), a slot per vertex, for a model with moving parts a bone. */
  geometry: THREE.BufferGeometry;
  /** For a model with moving parts: 12 numbers per bone per pose, the rows of each bone's 3x4 matrix. */
  poses: Float32Array | null;
  /** Vertices on each colour slot. */
  slotCounts: number[];
  /** Optional garment lining, for drawing only. */
  lining?: THREE.Uint8BufferAttribute;
  /** Rings of neck vertices from the head down, for the seated pose. */
  neck?: { first: number; count: number };
  /** Personal articles that leave the wearer when stowed, including straps. */
  carry?: {
    first: number;
    count: number;
    /** Accessories that stay on both the upright and folded rig. */
    worn?: readonly { kind: string; first: number; count: number }[];
  };
  /** Bind-to-seat transforms of thighs through toes, starting at joint 14. */
  foldedLegs?: readonly THREE.Matrix4[];
}

export type Models = ReadonlyMap<string, Model>;

/** The credits for every model, one line each, as CC BY asks. */
export function credits(models: Models): string[] {
  return [...models.values()].map((m) => m.info.credit);
}

// At the sides of these coats the shirt follows a different bone from
// the jacket. The loose hem can be 54 mm outside it on a pulling step.
// Apply the same tuck to the performer under any Foundry accessories.
const layered = new Set(['city-commuter-52a53f', 'commuter-381e7f', 'cafe-customer-ca7e8e', 'visitor-with-badge-1005a3']);

function tuckShirt(info: ModelInfo, position: Float32Array, bone: Uint8Array, slots: Uint8Array): void {
  const wearer = info.humanBase ?? info.id;
  if (!info.parts || !layered.has(wearer)) return;
  const open = wearer === 'city-commuter-52a53f' || wearer === 'commuter-381e7f';
  for (let i = 0; i < bone.length; i++) {
    const b = bone[i];
    if (info.parts[slots[i]] !== 'top' || (b > 3 && b !== 14 && b !== 18)) continue;
    // Leave the upper placket, collar and sleeves as sewn.
    // The lowest ring follows the thighs and needs space for a full stride.
    const k = 3 * i, x = Math.abs(position[k]);
    // Keep the full shirt front between the lapels of the long coats.
    if (open && x < 1.25 * position[k + 2]) continue;
    const tuck = Math.max(0, Math.min(1, (1.365 - position[k + 1]) / 0.18));
    position[k] *= 1 - (b > 3 ? 0.30 : 0.20) * tuck;
    const tail = Math.max(0, (1.075 - position[k + 1]) / 0.15);
    position[k + 2] *= 1 - 0.22 * tuck * Math.min(1, Math.max(tail, x / 0.11));
  }
}

// These jackets end just above the swinging thigh. Extend the fixed
// waistband down to meet it, or a long triangle from thigh to hip
// can poke out by 46 mm as a knee comes forward. Keep each ring level
// so the same triangles still fold together on the seat.
const waistbandDrop = new Map([
  ['visitor-with-badge-1005a3', 0.049],
  ['salaryman-commuter-4170c1', 0.044],
  ['student-with-backpack-65d2b4', 0.020],
]);

function fitWaistband(info: ModelInfo, position: Float32Array, bone: Uint8Array, slots: Uint8Array): void {
  const drop = waistbandDrop.get(info.humanBase ?? info.id);
  if (!drop || !info.parts) return;
  for (let i = 0; i < bone.length; i++) {
    const y = 3 * i + 1;
    // Only the lower seam, shared with the thigh, on each trouser leg.
    if (bone[i] === 0 && info.parts[slots[i]] === 'bottom' && Math.abs(position[y] - 0.9) < 0.001) position[y] -= drop;
  }
}

/** A model from its entry in index.json and the contents of its file. */
export function decode(info: ModelInfo, data: ArrayBuffer, raw = false): Model {
  return modelFrom(prepareModel(info, data, raw));
}

/** Fit clothes and expand the palette once when packing the model bank. */
export function prepareModel(info: ModelInfo, data: ArrayBuffer, raw = false) {
  const n = info.vertices;
  const q = new Int16Array(data, 0, n * 3);
  const position = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    for (let k = 0; k < 3; k += 1) position[i * 3 + k] = info.box[k] + ((q[i * 3 + k] + 32768) / 65535) * info.box[3 + k];
  }
  let at = n * 6;
  const slots = new Uint8Array(data, at, n);
  at += n;
  let bones: Uint8Array | null = null;
  if (info.bones) {
    bones = new Uint8Array(data, at, n);
    at += n;
  }
  at = Math.ceil(at / 4) * 4;
  const wide = n > 65535;
  const count = info.triangles * 3;
  const index = wide ? new Uint32Array(data.slice(at, at + count * 4)) : new Uint16Array(data.slice(at, at + count * 2));
  at += count * (wide ? 4 : 2);
  at = Math.ceil(at / 4) * 4;
  const poses = info.bones ? new Float32Array(data.slice(at)) : null;
  if (!raw && bones) {
    tuckShirt(info, position, bones, slots);
    fitWaistband(info, position, bones, slots);
    bones = fitSatchel(info, position, bones, slots);
  }
  if (!raw && info.source === 'form-foundry' && info.humanBase && info.parts && bones) {
    fitChest(info.id, info.parts, position, bones, slots);
    fitHeadset(info.id, info.parts, position, bones, slots);
  }
  const slotCounts = new Array<number>(info.palette.length / 3).fill(0);
  for (const s of slots) slotCounts[s] += 1;
  const colour = info.role === 'prop' ? new Float32Array(n * 3) : null;
  if (colour) {
    for (let i = 0; i < n; i += 1) for (let k = 0; k < 3; k += 1) colour[i * 3 + k] = info.palette[slots[i] * 3 + k];
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.computeBoundingSphere();
  const sphere = geometry.boundingSphere!;
  return { info, position, slots: slots.slice(), bones: bones?.slice(), index, colour, poses, slotCounts, sphere: [...sphere.center.toArray(), sphere.radius] };
}

export function modelFrom({ info, position, slots, bones, index, colour, poses, slotCounts, sphere }: ReturnType<typeof prepareModel>): Model {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('slot', new THREE.BufferAttribute(slots, 1));
  if (bones) geometry.setAttribute('bone', new THREE.BufferAttribute(bones, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  if (colour) geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(sphere), sphere[3]);
  return { info, geometry, poses, slotCounts };
}

/** The look every model is drawn with: flat faces, lit, coloured per vertex, as they were made. */
export function flatMaterial(): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
}

function slotMaskWords(slots: readonly number[]): [number, number, number, number] {
  let m0 = 0;
  let m1 = 0;
  let m2 = 0;
  let m3 = 0;
  for (let i = 0; i < slots.length; i += 1) {
    const s = slots[i];
    if (s >= 0 && s < 30) m0 |= 1 << s;
    else if (s >= 30 && s < 60) m1 |= 1 << (s - 30);
    else if (s >= 60 && s < 90) m2 |= 1 << (s - 60);
    else if (s >= 90 && s < 120) m3 |= 1 << (s - 90);
  }
  return [m0, m1, m2, m3];
}

const SLOT_MASK_GLSL = `attribute float slot;
uniform int uSlotMask0;
uniform int uSlotMask1;
uniform int uSlotMask2;
uniform int uSlotMask3;
bool slotInMask(float s) {
  int si = int(s + 0.5);
  if (si < 0 || si >= 120) return false;
  int word = si < 30 ? uSlotMask0 : (si < 60 ? uSlotMask1 : (si < 90 ? uSlotMask2 : uSlotMask3));
  int bit = si - (si < 30 ? 0 : (si < 60 ? 30 : (si < 90 ? 60 : 90)));
  return ((word >> bit) & 1) != 0;
}`;

/**
 * The flat look with some colour slots painted per instance: the vertices of `slots` take the
 * instance's colour (InstancedMesh.setColorAt), the rest keep the colour they were made with. An
 * airline's colour on an airliner's tail, a vehicle's paint. Uses a uniform bitmask so every
 * painted model shares one compiled WebGL program.
 */
export function paintedMaterial(slots: readonly number[]): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const [m0, m1, m2, m3] = slotMaskWords(slots);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSlotMask0 = { value: m0 };
    shader.uniforms.uSlotMask1 = { value: m1 };
    shader.uniforms.uSlotMask2 = { value: m2 };
    shader.uniforms.uSlotMask3 = { value: m3 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SLOT_MASK_GLSL}`)
      .replace(
        '#include <color_vertex>',
        `vColor = vec4(color.rgb, 1.0);
#ifdef USE_INSTANCING_COLOR
        if (slotInMask(slot)) vColor.rgb = instanceColor.rgb;
#endif`,
      );
  };
  material.customProgramCacheKey = () => 'painted';
  return material;
}

/**
 * The flat look with some colour slots multiplied by the instance colour (`InstancedMesh.setColorAt`),
 * keeping authored shading variation across masked slots while leaving unmasked slots (bark, blossoms,
 * roof shingles) untouched. Shares one compiled WebGL program across all tinted models.
 */
export function tintedMaterial(slots: readonly number[]): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const [m0, m1, m2, m3] = slotMaskWords(slots);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSlotMask0 = { value: m0 };
    shader.uniforms.uSlotMask1 = { value: m1 };
    shader.uniforms.uSlotMask2 = { value: m2 };
    shader.uniforms.uSlotMask3 = { value: m3 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SLOT_MASK_GLSL}`)
      .replace(
        '#include <color_vertex>',
        `vColor = vec4(color.rgb, 1.0);
#ifdef USE_INSTANCING_COLOR
        if (slotInMask(slot)) vColor.rgb *= instanceColor.rgb;
#endif`,
      );
  };
  material.customProgramCacheKey = () => 'tinted';
  return material;
}

/**
 * Residential Form Foundry house material: subtly tints wall slots per instance via `instanceColor`
 * while lighting window-glass slots warmly at night via `emissive` and `emissiveIntensity`.
 */
export function houseGlowMaterial(
  wallSlots: readonly number[],
  glassSlots: readonly number[],
  emissive: number,
): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive, emissiveIntensity: 0 });
  const [m0, m1, m2, m3] = slotMaskWords(wallSlots);
  const [g0] = slotMaskWords(glassSlots);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSlotMask0 = { value: m0 };
    shader.uniforms.uSlotMask1 = { value: m1 };
    shader.uniforms.uSlotMask2 = { value: m2 };
    shader.uniforms.uSlotMask3 = { value: m3 };
    shader.uniforms.uGlowMask0 = { value: g0 };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${SLOT_MASK_GLSL}\nuniform int uGlowMask0;\nvarying float vGlow;`,
      )
      .replace(
        '#include <color_vertex>',
        `vColor = vec4(color.rgb, 1.0);
#ifdef USE_INSTANCING_COLOR
        if (slotInMask(slot)) vColor.rgb *= instanceColor.rgb;
#endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        int gi = int(slot + 0.5);
        vGlow = (gi >= 0 && gi < 30 && ((uGlowMask0 >> gi) & 1) != 0) ? 1.0 : 0.0;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vGlow;');
  };
  material.customProgramCacheKey = () => 'house-glow';
  return material;
}

/**
 * The flat look with some colour slots glowing: the vertices of `slots` give off `emissive`, as
 * strongly as the material's emissiveIntensity, which starts at nothing. A control tower's cab
 * lit at night.
 */
export function glowingMaterial(slots: readonly number[], emissive: number): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive, emissiveIntensity: 0 });
  const [m0, m1, m2, m3] = slotMaskWords(slots);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSlotMask0 = { value: m0 };
    shader.uniforms.uSlotMask1 = { value: m1 };
    shader.uniforms.uSlotMask2 = { value: m2 };
    shader.uniforms.uSlotMask3 = { value: m3 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SLOT_MASK_GLSL}\nvarying float vGlow;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = slotInMask(slot) ? 1.0 : 0.0;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vGlow;');
  };
  material.customProgramCacheKey = () => 'glowing';
  return material;
}

const matrix = new THREE.Matrix4();
const rotation = new THREE.Quaternion();
const turn = new THREE.Quaternion();
const position = new THREE.Vector3();
const scale = new THREE.Vector3();
const yAxis = new THREE.Vector3(0, 1, 0);
const xAxis = new THREE.Vector3(1, 0, 0);

/**
 * A model's instance matrix: standing at map point (x, y) at height h, its front (+z) facing map
 * direction `facing`, scaled by sx, sy, sz, and tipped `tilt` radians forward about its own x axis.
 */
export function placement(out: THREE.Matrix4, x: number, y: number, h: number, facing: number, sx = 1, sy = 1, sz = 1, tilt = 0): THREE.Matrix4 {
  rotation.setFromAxisAngle(yAxis, facing + Math.PI / 2);
  if (tilt) rotation.multiply(turn.setFromAxisAngle(xAxis, tilt));
  position.set(x, h, -y);
  scale.set(sx, sy, sz);
  return out.compose(position, rotation, scale);
}

/** Many copies of one prop, placed once: one draw call. */
export function propInstances(model: Model, material: THREE.Material, places: readonly { x: number; y: number; h: number; facing: number; sx?: number; sy?: number; sz?: number; tilt?: number }[], name: string): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(model.geometry, material, Math.max(1, places.length));
  mesh.name = name;
  places.forEach((p, i) => mesh.setMatrixAt(i, placement(matrix, p.x, p.y, p.h, p.facing, p.sx, p.sy, p.sz, p.tilt)));
  mesh.count = places.length;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

// ---- people ------------------------------------------------------------------------------

/** Outfits drawn for each character model: row 0 as it was made, the rest dressed afresh. */
export const OUTFITS = 32;

const SKIN = [0xf1c9a5, 0xe8b98e, 0xd49e74, 0xb07a52, 0x8d5a3b, 0x6b4430, 0xf6d7bd, 0xc58f6a];
const HAIR = [0x2b2018, 0x4a3022, 0x6b4a2e, 0x8a6a45, 0xb9935c, 0xd8c08a, 0x1d1d1f, 0x7d7f84, 0xa04a2a, 0xc9c4bc];
const CLOTHES = [0x3a4d6b, 0x586f84, 0x282f3f, 0x696568, 0x948f8f, 0xb94c34, 0xae6051, 0xcbc852, 0x8baa52, 0x658049, 0x497aa2, 0x3e6495, 0x836047, 0x9b855d, 0x4c3a43, 0xc19a95, 0xdddbdc, 0x47592d, 0x728d9e, 0x575451];
const TROUSERS = [0x2f3d58, 0x3b4a6b, 0x282f3f, 0x575451, 0x7b787c, 0x9b855d, 0x47592d, 0x1f2328];
const SHOES = [0x282f3f, 0x1f2328, 0x575451, 0x836047, 0xdddbdc, 0x4c3a43];
const GARMENT_PARTS = new Set(['top', 'coat', 'bottom', 'feet', 'back', 'hat', 'neck', 'belt', 'hands']);

/** A small fixed sequence of numbers in [0, 1) from a seed, for dressing people the same every time. */
function sequence(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

const luminance = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * The outfit table of a character model: OUTFITS rows of linear RGBA, one texel a colour slot.
 * Row 0 is the model as made. In the others, skin and hair take a new tone and, unless the model
 * wears a uniform, each garment a new colour; every colour on a part keeps its brightness against
 * the part's main colour, so stitching, trim and soles still show.
 */
export function outfitTable(model: Model, uniform: boolean, seed: number): Float32Array {
  const info = model.info;
  const slots = info.palette.length / 3;
  const parts = info.parts ?? [];
  const table = new Float32Array(OUTFITS * slots * 4);
  // The main colour of each part: the one on most vertices.
  const main = new Map<string, number>();
  for (let s = 0; s < slots; s += 1) {
    const p = parts[s] ?? 'body';
    const m = main.get(p);
    if (m === undefined || model.slotCounts[s] > model.slotCounts[m]) main.set(p, s);
  }
  const colour = new THREE.Color();
  for (let row = 0; row < OUTFITS; row += 1) {
    const next = sequence(seed * 7919 + row * 104729 + 17);
    const pick = (list: number[]): [number, number, number] => {
      colour.setHex(list[Math.floor(next() * list.length)]);
      return [colour.r, colour.g, colour.b];
    };
    const targets = new Map<string, [number, number, number]>();
    if (row > 0) {
      targets.set('body', pick(SKIN));
      targets.set('hair', pick(HAIR));
      if (!uniform) {
        for (const p of new Set(parts)) {
          if (!GARMENT_PARTS.has(p)) continue;
          targets.set(p, pick(p === 'bottom' ? TROUSERS : p === 'feet' ? SHOES : CLOTHES));
        }
      }
    }
    for (let s = 0; s < slots; s += 1) {
      const o = (row * slots + s) * 4;
      const r = info.palette[s * 3];
      const g = info.palette[s * 3 + 1];
      const b = info.palette[s * 3 + 2];
      const p = parts[s] ?? 'body';
      const target = targets.get(p);
      if (!target) {
        table[o] = r;
        table[o + 1] = g;
        table[o + 2] = b;
      } else {
        const m = main.get(p)!;
        const ratio = luminance(r, g, b) / Math.max(1e-4, luminance(info.palette[m * 3], info.palette[m * 3 + 1], info.palette[m * 3 + 2]));
        table[o] = Math.min(1, target[0] * ratio);
        table[o + 1] = Math.min(1, target[1] * ratio);
        table[o + 2] = Math.min(1, target[2] * ratio);
      }
      table[o + 3] = 1;
    }
  }
  return table;
}

/** Upload the drawn prefix of an instance attribute; its storage also reserves space for later arrivals. */
export function uploadInstances(attribute: THREE.InstancedBufferAttribute | null, count: number): void {
  if (!attribute || count === 0) return;
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

/** Build a lightweight geometry sharing all base vertex/index buffers of `source`, ready for separate instance attributes. */
export function shareBaseGeometry({ geometry: source, lining }: Pick<Model, 'geometry' | 'lining'>): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(source.attributes)) geometry.setAttribute(name, attr);
  if (lining) geometry.setAttribute('slot', lining);
  if (source.index) geometry.setIndex(source.index);
  if (source.boundingBox) geometry.boundingBox = source.boundingBox.clone();
  if (source.boundingSphere) geometry.boundingSphere = source.boundingSphere.clone();
  return geometry;
}

/** Initial instance storage per Crowd; doubles on demand up to `capacity`. */
const CROWD_INITIAL = 64;
const poseTextures = new WeakMap<Model, THREE.DataTexture>();
const outfitTextures = new WeakMap<Float32Array, THREE.DataTexture>();

/**
 * A character model drawn for many people at once: each instance carries a pose frame and an
 * outfit row; the vertex shader moves every vertex by its bone's matrix in that frame and colours
 * it from that row.
 */
export class Crowd {
  readonly mesh: THREE.InstancedMesh;
  readonly model: Model;
  protected readonly poseTexture: THREE.DataTexture;
  readonly capacity: number;
  private allocated: number;
  /** Per instance: the pose frame, and the outfit row. */
  look: THREE.InstancedBufferAttribute;
  ankle: THREE.InstancedBufferAttribute;
  private bridge?: THREE.InstancedBufferAttribute;
  shadowGrade?: Float32Array;
  /** Seconds of the drawn pose, shared with the blink animation. */
  readonly clock = { value: 0 };
  count = 0;

  constructor(model: Model, capacity: number, outfits: Float32Array, onBridge = false) {
    this.model = model;
    this.capacity = capacity;
    const initial = Math.max(1, Math.min(capacity, CROWD_INITIAL));
    this.allocated = initial;
    const info = model.info;
    const bones = info.bones ?? 1;
    const frames = model.poses!.length / (bones * 12);
    let poses = poseTextures.get(model);
    if (!poses) {
      poses = new THREE.DataTexture(model.poses!, bones * 3, frames, THREE.RGBAFormat, THREE.FloatType);
      poses.needsUpdate = true;
      poseTextures.set(model, poses);
    }
    this.poseTexture = poses;
    let table = outfitTextures.get(outfits);
    if (!table) {
      table = new THREE.DataTexture(outfits, info.palette.length / 3, OUTFITS, THREE.RGBAFormat, THREE.FloatType);
      table.needsUpdate = true;
      outfitTextures.set(outfits, table);
    }
    const geometry = shareBaseGeometry(model);
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(initial * 4), 4);
    this.look.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('look', this.look);
    this.ankle = new THREE.InstancedBufferAttribute(new Float32Array(initial), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('ankle', this.ankle);
    const portrait = geometry.hasAttribute('portrait');
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: !portrait });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uPoses = { value: poses };
      shader.uniforms.uOutfits = { value: table };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute float slot;\nattribute float bone;\nattribute vec4 look;\nattribute float ankle;\nuniform highp sampler2D uPoses;\nuniform highp sampler2D uOutfits;',
        )
        .replace(
          '#include <begin_vertex>',
          `vec3 transformed;
          {
            int b = int(bone + 0.5);
            int f = int(look.x + 0.5);
            vec4 p = vec4(position, 1.0);
            transformed = vec3(dot(texelFetch(uPoses, ivec2(b * 3, f), 0), p), dot(texelFetch(uPoses, ivec2(b * 3 + 1, f), 0), p), dot(texelFetch(uPoses, ivec2(b * 3 + 2, f), 0), p));
            if (look.z != 0.0 && ((b >= 1 && b <= 13) || b >= 22)) {
              vec2 yz = transformed.yz - vec2(look.w, 0.0);
              float c = cos(look.z), s = sin(look.z);
              transformed.yz = vec2(c*yz.x-s*yz.y+look.w, s*yz.x+c*yz.y);
            }
            if (ankle != 0.0 && b != 16 && b != 17 && b != 20 && b != 21) {
              float c = cos(ankle), s = sin(ankle);
              transformed.yz = vec2(c*transformed.y-s*transformed.z, s*transformed.y+c*transformed.z);
            }
          }`,
        )
        .replace('#include <color_vertex>', 'vColor = vec4(texelFetch(uOutfits, ivec2(int(slot + 0.5), int(look.y + 0.5)), 0).rgb, 1.0);');
      if (portrait) {
        shader.uniforms.uFaceTime = this.clock;
        let key = 37;
        for (const c of info.id) key=(Math.imul(key,131)+c.charCodeAt(0))>>>0;
        shader.uniforms.uCharacter = { value: (key%65521)/65521 };
        shader.vertexShader = shader.vertexShader
          .replace('uniform highp sampler2D uOutfits;', `uniform highp sampler2D uOutfits;
          attribute vec4 tint;
          attribute vec4 portrait;
          ${fibreHeader}
          uniform float uFaceTime;
          uniform float uCharacter;
          vec3 expression(vec3 p) {
            ${hang}
            ${expression}
            return p;
          }
          vec3 posedNormal(vec3 n, int b, int f) {
            // Inverse transpose up to a scalar, including compression at a bent elbow.
            vec3 x = texelFetch(uPoses, ivec2(b * 3, f), 0).xyz;
            vec3 y = texelFetch(uPoses, ivec2(b * 3+1, f), 0).xyz;
            vec3 z = texelFetch(uPoses, ivec2(b * 3+2, f), 0).xyz;
            return vec3(dot(n,cross(y,z)), dot(n,cross(z,x)), dot(n,cross(x,y)));
          }
          ${cornea}
          ${foldShader}`)
          .replace('if (look.z != 0.0', 'transformed = drape(transformed,p,f,b);\n            if (look.z != 0.0')
          .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          ${comb}
          ${tissue}
          vColor.rgb = mix(vColor.rgb, vec3(1.), tint.a) * tint.rgb;
          objectNormal = drapeNormal(objectNormal, int(bone + .5), int(look.x + .5));
          if (look.z != 0.0 && ((bone >= 1. && bone <= 13.) || bone >= 22.)) {
            float c = cos(look.z), s = sin(look.z);
            objectNormal.yz = mat2(c,s,-s,c) * objectNormal.yz;
          }
          if (ankle != 0. && (bone < 16. || (bone > 17. && bone < 20.) || bone > 21.)) {
            float c = cos(ankle), s = sin(ankle);
            objectNormal.yz = mat2(c,s,-s,c) * objectNormal.yz;
          }`)
          .replace('vec4 p = vec4(position, 1.0);', 'vec4 p = vec4(expression(position), 1.0);');
        if (shader.fragmentShader) shader.fragmentShader = fibreLobes + complexion + shader.fragmentShader.replace(
          '#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + daylightGlint);
      }
    };
    material.customProgramCacheKey = () => portrait ? 'crowd-portrait' : 'crowd';
    if (onBridge) {
      this.bridge = bridgeLevels(initial);
      geometry.setAttribute('bridgeLevel', this.bridge);
      lightTravellers(material);
    }
    this.mesh = new THREE.InstancedMesh(geometry, material, initial);
    this.mesh.name = `crowd-${info.id}`;
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  private grow(need: number): void {
    let next = this.allocated;
    while (next < need) next = Math.min(this.capacity, next * 2);
    this.allocated = next;
    const oldMatrix = this.mesh.instanceMatrix;
    const oldLook = this.look;
    const oldAnkle = this.ankle;
    const oldGeometry = this.mesh.geometry;
    // Release old instanceMatrix GPU buffer before attaching the grown one.
    this.mesh.dispose();
    const newMatrix = new THREE.InstancedBufferAttribute(new Float32Array(next * 16), 16).setUsage(THREE.DynamicDrawUsage);
    newMatrix.array.set(oldMatrix.array);
    this.mesh.instanceMatrix = newMatrix;
    const newLook = new THREE.InstancedBufferAttribute(new Float32Array(next * 4), 4).setUsage(THREE.DynamicDrawUsage);
    newLook.array.set(oldLook.array);
    const newAnkle = new THREE.InstancedBufferAttribute(new Float32Array(next), 1).setUsage(THREE.DynamicDrawUsage);
    newAnkle.array.set(oldAnkle.array);
    const newGeometry = shareBaseGeometry(this.model);
    newGeometry.setAttribute('look', newLook);
    newGeometry.setAttribute('ankle', newAnkle);
    if (this.bridge) {
      this.bridge = bridgeLevels(next, this.bridge);
      newGeometry.setAttribute('bridgeLevel', this.bridge);
    }
    if (this.shadowGrade) {
      const grade = new Float32Array(next);
      grade.set(this.shadowGrade);
      this.shadowGrade = grade;
    }
    this.look = newLook;
    this.ankle = newAnkle;
    this.mesh.geometry = newGeometry;
    // Strip shared base attributes before disposing oldGeometry so only oldLook/oldAnkle/VAO are freed.
    for (const name of Object.keys(this.model.geometry.attributes)) oldGeometry.deleteAttribute(name);
    oldGeometry.setIndex(null);
    oldGeometry.dispose();
  }

  /** First frame and number of frames of a pose: 'walk', 'stand' or 'sit'. */
  pose(name: string): [number, number] {
    return this.model.info.poses?.[name] ?? [0, 1];
  }

  begin(): void {
    this.count = 0;
  }

  /** Add one person; false when this model's crowd is full. */
  add(x: number, y: number, h: number, facing: number, frame: number, outfit: number, size = 1, hipPitch = 0, hipHeight = 0, anklePitch = 0, bridge = 0, grade = 0, hall = 0): boolean {
    if (this.count >= this.capacity) return false;
    if (this.count >= this.allocated) this.grow(this.count + 1);
    this.mesh.setMatrixAt(this.count, placement(matrix, x, y, h, facing, size, size, size));
    this.look.setXYZW(this.count, frame, outfit, hipPitch, hipHeight);
    this.ankle.setX(this.count, anklePitch);
    this.bridge?.setXY(this.count, bridge, hall);
    if (grade) this.shadowGrade ??= new Float32Array(this.allocated);
    if (this.shadowGrade) this.shadowGrade[this.count] = grade;
    this.count += 1;
    return true;
  }

  end(): void {
    this.mesh.count = this.count;
    uploadInstances(this.mesh.instanceMatrix, this.count);
    uploadInstances(this.look, this.count);
    uploadInstances(this.ankle, this.count);
    if (this.bridge) uploadInstances(this.bridge, this.count);
  }
}
