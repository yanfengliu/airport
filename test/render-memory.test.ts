import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { Crowd, outfitTable } from '../src/render/models/library.ts';
import { ParkedCars } from '../src/render/static/parked-cars.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import { tileNoise } from '../src/render/textures.ts';
import type { PolygonData } from '../src/shared/layout.ts';
import { PARKED_MODELS, layOutStalls, parkedCars, type ParkingLot } from '../src/shared/parking.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

function stubCanvasDocument(): { created: number } {
  const state = { created: 0 };
  vi.stubGlobal('document', {
    createElement: () => {
      state.created += 1;
      const ctx = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData(): void {},
        fillRect(): void {},
        beginPath(): void {},
        moveTo(): void {},
        lineTo(): void {},
        stroke(): void {},
        fill(): void {},
      };
      return { width: 0, height: 0, getContext: () => ctx };
    },
  });
  return state;
}

describe('renderer memory and fast-path invariants', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('decodes model slot and bone attributes as compact Uint8Arrays', () => {
    const models = loadModelsFromDisk(['traveller-92f20c', 'airport-security-officer-8fd38a']);
    for (const model of models.values()) {
      const slot = model.geometry.getAttribute('slot');
      const bone = model.geometry.getAttribute('bone');
      expect(slot.array).toBeInstanceOf(Uint8Array);
      expect(bone.array).toBeInstanceOf(Uint8Array);
      expect(slot.normalized).toBe(false);
      expect(bone.normalized).toBe(false);
    }
  });

  it('shares one shader program and base vertex buffers across Crowds, and grows instance storage cleanly', () => {
    const models = loadModelsFromDisk(['traveller-92f20c', 'airport-security-officer-8fd38a']);
    const a = models.get('traveller-92f20c')!;
    const b = models.get('airport-security-officer-8fd38a')!;
    const crowdA = new Crowd(a, 250, outfitTable(a, false, 2));
    const crowdB = new Crowd(b, 250, outfitTable(b, true, 3));

    // One shared shader cache key for every Crowd regardless of model id.
    const matA = crowdA.mesh.material as THREE.MeshLambertMaterial;
    const matB = crowdB.mesh.material as THREE.MeshLambertMaterial;
    expect(matA.customProgramCacheKey()).toBe('crowd');
    expect(matB.customProgramCacheKey()).toBe('crowd');

    // Base geometry buffers are shared by reference, not cloned.
    expect(crowdA.mesh.geometry.getAttribute('position')).toBe(a.geometry.getAttribute('position'));
    expect(crowdA.mesh.geometry.getAttribute('slot')).toBe(a.geometry.getAttribute('slot'));
    expect(crowdA.mesh.geometry.getAttribute('bone')).toBe(a.geometry.getAttribute('bone'));
    expect(crowdA.mesh.geometry.index).toBe(a.geometry.index);

    // Initial allocation starts small and doubles past CROWD_INITIAL (64) without losing earlier instances.
    expect(crowdA.mesh.instanceMatrix.count).toBeLessThanOrEqual(64);
    crowdA.begin();
    for (let i = 0; i < 200; i += 1) {
      expect(crowdA.add(i * 1.5, i * 0.5, 7.2, i * 0.1, i % 10, i % 16, 1, 0.05 * (i % 3), 0.9, 0.02 * (i % 4))).toBe(true);
    }
    crowdA.end();
    expect(crowdA.mesh.count).toBe(200);
    expect(crowdA.mesh.instanceMatrix.count).toBeGreaterThanOrEqual(200);
    expect(crowdA.mesh.instanceMatrix.count).toBeLessThanOrEqual(250);

    // Every slot kept its exact transform, look and ankle across growth.
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    for (const i of [0, 63, 64, 127, 128, 199]) {
      crowdA.mesh.getMatrixAt(i, m);
      pos.setFromMatrixPosition(m);
      expect(pos.x).toBeCloseTo(i * 1.5, 4);
      expect(pos.y).toBeCloseTo(7.2, 4);
      expect(pos.z).toBeCloseTo(-i * 0.5, 4);
      expect(crowdA.look.getX(i)).toBe(i % 10);
      expect(crowdA.look.getY(i)).toBe(i % 16);
      expect(crowdA.look.getZ(i)).toBeCloseTo(0.05 * (i % 3), 5);
      expect(crowdA.look.getW(i)).toBeCloseTo(0.9, 5);
      expect(crowdA.ankle.getX(i)).toBeCloseTo(0.02 * (i % 4), 5);
    }
    // Shared base attributes on model.geometry survive oldGeometry.dispose() intact.
    expect(crowdA.mesh.geometry.getAttribute('position')).toBe(a.geometry.getAttribute('position'));
    expect(a.geometry.getAttribute('position').count).toBeGreaterThan(0);

    // Capacity cap is still enforced cleanly.
    for (let i = 200; i < 250; i += 1) expect(crowdA.add(i, 0, 0, 0, 0, 0)).toBe(true);
    expect(crowdA.add(250, 0, 0, 0, 0, 0)).toBe(false);
  });

  it('builds PeopleLayer crowds lazily in registration order and grows far/store buffers past initial sizes', () => {
    const models = loadModelsFromDisk([
      'traveller-92f20c',
      'neighborhood-child-8cc5ac',
      'airport-security-officer-8fd38a',
      'police-officer-1cc379',
    ]);
    const grid = new NavGrid([{ outer: [0, 0, 120, 0, 120, 120, 0, 120] }], 2, { edge: 6, within: 4, share: 0.35 });
    const layer = new PeopleLayer(60_000, models);

    // Zero crowds allocated upfront; far meshes start compact at children[0..1].
    expect(layer.group.children.filter((c) => c.name.startsWith('crowd-'))).toHaveLength(0);
    const initialBodies = layer.group.children[0] as THREE.InstancedMesh;
    expect(initialBodies.instanceMatrix.count).toBeLessThanOrEqual(4096);

    // Draw only a police officer first, then a security officer and a traveller: crowds build lazily in exact registration order.
    const people = new People(5000, [grid], () => 7.2);
    people.add(ROLE.officer, 0, 10, 10, 1.3, 0, 11);
    layer.update(people, 0, 30, 10, 10, 0);
    const afterOfficer = layer.group.children.filter((c) => c.name.startsWith('crowd-')).map((c) => c.name);
    expect(afterOfficer).toEqual(['crowd-police-officer-1cc379']);

    people.add(ROLE.passenger, 0, 12, 10, 1.3, 0, 22);
    people.add(ROLE.security, 0, 14, 10, 1.3, 0, 33);
    layer.update(people, 0, 30, 12, 10, 1);
    const afterAll = layer.group.children.filter((c) => c.name.startsWith('crowd-')).map((c) => c.name);
    expect(afterAll).toEqual([
      'crowd-traveller-92f20c',
      'crowd-airport-security-officer-8fd38a',
      'crowd-police-officer-1cc379',
    ]);

    // Lazy creation preserves exact outfit palettes regardless of which model is drawn first.
    const outfitDataOf = (l: PeopleLayer, name: string): Float32Array => {
      const mesh = l.group.getObjectByName(name) as THREE.InstancedMesh;
      const shader = { uniforms: {} as Record<string, { value: THREE.DataTexture }>, vertexShader: '#include <common>\n#include <begin_vertex>\n#include <color_vertex>' };
      (mesh.material as THREE.MeshLambertMaterial).onBeforeCompile(shader as never, null as never);
      return shader.uniforms.uOutfits.value.image.data as Float32Array;
    };
    const otherLayer = new PeopleLayer(60_000, models);
    const otherPeople = new People(16, [grid], () => 7.2);
    otherPeople.add(ROLE.passenger, 0, 12, 10, 1.3, 0, 22);
    otherPeople.add(ROLE.officer, 0, 10, 10, 1.3, 0, 11);
    otherLayer.update(otherPeople, 0, 30, 11, 10, 0);
    expect([...outfitDataOf(layer, 'crowd-police-officer-1cc379')]).toEqual([...outfitDataOf(otherLayer, 'crowd-police-officer-1cc379')]);

    // Grow both per-person store (> 4096) and far meshes (> 2048) and verify bodies/heads stay at children[0..1].
    for (let i = 0; i < 4200; i += 1) {
      people.add(ROLE.passenger, 0, 2 + (i % 50) * 2, 2 + ((i / 50) | 0) % 50 * 2, 1.3, i & 7, 100 + i);
    }
    layer.update(people, 0, 500, 60, 60, 2);
    const grownBodies = layer.group.children[0] as THREE.InstancedMesh;
    const grownHeads = layer.group.children[1] as THREE.InstancedMesh;
    expect(grownBodies).not.toBe(initialBodies);
    expect(grownBodies.count).toBe(4203);
    expect(grownHeads.count).toBe(4203);
    expect(grownBodies.instanceMatrix).toBe(grownHeads.instanceMatrix);
    expect(grownBodies.instanceMatrix.count).toBeGreaterThanOrEqual(4203);
  });

  it('grows ParkedCars model pools on demand from a compact initial allocation', () => {
    const models = loadModelsFromDisk(PARKED_MODELS.map((m) => m.id));
    const poly: PolygonData = { outer: [0, 0, 300, 0, 300, 220, 0, 220] };
    const lot: ParkingLot = { surface: 1, poly, stalls: layOutStalls(poly), doors: [0, 0], h: 0, full: [0.95, 0.95] };
    const cars = parkedCars([lot]);
    const parked = new ParkedCars([lot], cars, models);

    const pools = () => parked.group.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh && c.name.startsWith('parked-') && !c.name.startsWith('parked-far-'));
    expect(pools().length).toBeGreaterThan(0);
    for (const mesh of pools()) expect(mesh.instanceMatrix.count).toBeLessThanOrEqual(64);

    // Move camera over the lot so hundreds of cars enter MODEL_REACH and force at least one pool to grow past 64.
    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 2, 60_000);
    camera.position.set(150, 120, -240);
    camera.lookAt(150, 0, -100);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    parked.update(camera);
    expect(parked.modelled).toBeGreaterThan(600);
    const maxCount = Math.max(...pools().map((m) => m.count));
    expect(maxCount).toBeGreaterThan(64);
    for (const mesh of pools()) expect(mesh.instanceMatrix.count).toBeGreaterThanOrEqual(mesh.count);
  });

  it('computes tileNoise bit-identically and deduplicates lane textures across road layers', () => {
    // Reference unoptimized value-noise implementation.
    const size = 64;
    const seed = 77;
    const octaves = 3;
    const baseCells = 16;
    const ref = new Float32Array(size * size);
    let amp = 1;
    let total = 0;
    for (let o = 0; o < octaves; o += 1) {
      const cells = baseCells << o;
      let s = (seed + o * 7919) >>> 0;
      const lattice = new Float32Array(cells * cells);
      for (let i = 0; i < lattice.length; i += 1) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        lattice[i] = s / 4294967296;
      }
      for (let y = 0; y < size; y += 1) {
        const fy = (y / size) * cells;
        const y0 = Math.floor(fy);
        const ty = fy - y0;
        const sy = ty * ty * (3 - 2 * ty);
        for (let x = 0; x < size; x += 1) {
          const fx = (x / size) * cells;
          const x0 = Math.floor(fx);
          const tx = fx - x0;
          const sx = tx * tx * (3 - 2 * tx);
          const a = lattice[(y0 % cells) * cells + (x0 % cells)];
          const b = lattice[(y0 % cells) * cells + ((x0 + 1) % cells)];
          const c = lattice[((y0 + 1) % cells) * cells + (x0 % cells)];
          const d = lattice[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
          ref[y * size + x] += (a + (b - a) * sx + (c - a + (a - b - c + d) * sx) * sy) * amp;
        }
      }
      total += amp;
      amp *= 0.5;
    }
    for (let i = 0; i < ref.length; i += 1) ref[i] /= total;

    const got = tileNoise(size, seed, octaves, baseCells);
    expect([...got]).toEqual([...ref]);

    // On SFO's road network, painted strips sharing a LaneSpec across different layers share one CanvasTexture.
    stubCanvasDocument();
    const layout = loadLayoutFromDisk();
    const group = buildRoads(layout.roads);
    const paintedMeshes = group.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh && c.name.includes('|'));
    expect(paintedMeshes.length).toBeGreaterThan(20);
    const bySpec = new Map<string, Set<THREE.Texture>>();
    const layerEntries = new Set<string>();
    for (const mesh of paintedMeshes) {
      const key = mesh.name.replace(/^road-(?:deck-)?/, '');
      layerEntries.add(key);
      const specKey = key.slice(0, key.lastIndexOf('|'));
      const map = (mesh.material as THREE.MeshLambertMaterial).map;
      expect(map).not.toBeNull();
      const set = bySpec.get(specKey) ?? new Set<THREE.Texture>();
      set.add(map!);
      bySpec.set(specKey, set);
    }
    for (const [specKey, maps] of bySpec) expect(maps.size, specKey).toBe(1);
    expect(bySpec.size).toBeLessThan(layerEntries.size);
  });
});
