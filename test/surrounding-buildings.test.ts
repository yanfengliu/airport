// Deterministic geometric invariants for surrounding buildings (San Bruno, Millbrae, South SF,
// Burlingame houses, commercial blocks, hotels, offices, cargo sheds, hangars, and fuel tanks):
// all residential archetypes present, strict footprint/eave containment, exact integer-storey house
// window UVs (no half-sliced eave windows), upward-facing shingled roof normals, strict polygon
// containment for rooftop equipment, garage roof clearance, and night glow coverage.

import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { boxFitsInPolygon, fitOrientedBox, ringVecs } from '../src/render/static/building-details.ts';
import { buildBuildings } from '../src/render/static/buildings.ts';
import { CutAway } from '../src/render/static/cut-away.ts';
import { HOUSE_FOUNDRY_IDS } from '../src/render/static/foundry-blocks.ts';
import { buildDetailedHouse, chooseHouseStyle, houseFrontAnchors, type HouseStyle } from '../src/render/static/house-geometry.ts';
import { planResidentialYards } from '../src/render/static/yard-layout.ts';
import { facadeTextures } from '../src/render/textures.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { standInCanvases } from './helpers/canvas.ts';

const layout = loadLayoutFromDisk();

describe('surrounding buildings geometry and realism', () => {
  beforeAll(() => {
    standInCanvases();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('builds every residential house archetype strictly inside its footprint envelope with upward roofs and integer-storey window UVs', () => {
    const seen = new Set<HouseStyle>();
    const samples: [hl: number, hw: number, height: number, rot: number, h: number][] = [
      [2.1, 1.8, 3.4, 0.5, 0.3], // shed
      [4.2, 4.1, 5.4, 0.8, 0.62], // near-square pyramid
    ];
    for (let k = 0; k < 24; k += 1) {
      const h = (k + 0.5) / 24;
      const tall = k % 2 === 0;
      samples.push([tall ? 7.6 : 6.0, tall ? 4.6 : 4.1, tall ? 7.2 : 5.4, (k * 0.43) - 1.5, h]);
    }

    for (const [hl, hw, height, rot, h] of samples) {
      const houseWalls = new MeshBuilder();
      const trim = new MeshBuilder();
      const roofs = new MeshBuilder();
      const style = buildDetailedHouse({ houseWalls, trim, roofs }, 100, -50, hl, hw, rot, height, h);
      seen.add(style);

      const ux = Math.cos(rot), uy = Math.sin(rot);
      const nx = -uy, ny = ux;
      const maxOver = Math.min(0.34, Math.min(hl, hw) * 0.14) + 0.06;

      // Every vertex stays grounded (h >= 0) and within the house footprint + modest eave envelope.
      for (const builder of [houseWalls, trim, roofs]) {
        const g = builder.build();
        const pos = g.getAttribute('position');
        const nor = g.getAttribute('normal');
        const uv = g.getAttribute('uv');
        for (let i = 0; i < pos.count; i += 1) {
          const x = pos.getX(i), y = -pos.getZ(i), z = pos.getY(i);
          expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
          expect(z).toBeGreaterThanOrEqual(-1e-5);
          const dx = x - 100, dy = y - (-50);
          const u = dx * ux + dy * uy;
          const v = dx * nx + dy * ny;
          expect(Math.abs(u), `${style} u`).toBeLessThanOrEqual(hl + maxOver);
          expect(Math.abs(v), `${style} v`).toBeLessThanOrEqual(hw + maxOver);
          const nLen = Math.hypot(nor.getX(i), nor.getY(i), nor.getZ(i));
          expect(nLen).toBeCloseTo(1, 3);
          expect(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i))).toBe(true);
        }
        g.dispose();
      }

      // Every pitched roof triangle faces strictly upward (+Y in three.js).
      if (roofs.vertexCount > 0) {
        const rg = roofs.build();
        const rNor = rg.getAttribute('normal');
        for (let i = 0; i < rNor.count; i += 1) {
          expect(rNor.getY(i), `${style} roof normal Y`).toBeGreaterThan(0.1);
        }
        rg.dispose();
      }

      // Main house wall V-spans are exact whole multiples of 2.85 m so no window is sliced at an eave.
      const wg = houseWalls.build();
      const wUv = wg.getAttribute('uv');
      const wPos = wg.getAttribute('position');
      for (let i = 0; i < wUv.count; i += 4) {
        // Skip dormer front quads (which start at v ≈ 0.88 above the roof eave).
        if (wUv.getY(i) > 0.1) continue;
        const vSpan = wUv.getY(i + 2) - wUv.getY(i);
        const storeys = vSpan / 2.85;
        expect(Math.abs(storeys - Math.round(storeys)), `${style} storeys=${storeys} at y=${wPos.getY(i + 2)}`).toBeLessThan(1e-4);
        expect(Math.round(storeys)).toBeGreaterThanOrEqual(1);
      }
      wg.dispose();
    }

    expect(seen).toEqual(new Set<HouseStyle>(['crossGable', 'dormerGable', 'hipped', 'craftsman', 'midCentury', 'shed']));
  });

  it('produces all six residential styles across the real SFO surrounding houses and all eight static building meshes with night glows', () => {
    const styles = new Map<HouseStyle, number>();
    const boxes = layout.buildings.boxes;
    for (let i = 0; i < boxes.length; i += 6) {
      const x = boxes[i], y = boxes[i + 1], hl = Math.max(boxes[i + 2], boxes[i + 3]), hw = Math.min(boxes[i + 2], boxes[i + 3]), height = boxes[i + 5];
      const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const h = v - Math.floor(v);
      const s = chooseHouseStyle(hl, hw, height, h);
      styles.set(s, (styles.get(s) ?? 0) + 1);
    }
    for (const style of ['hipped', 'crossGable', 'dormerGable', 'craftsman', 'midCentury', 'shed'] as const) {
      expect(styles.get(style) ?? 0, style).toBeGreaterThan(100);
    }

    const facades = facadeTextures();
    const cut = new CutAway({
      ground: [],
      segments: new Map(),
      strips: new Map(),
      crosswalks: new Set(),
      buildings: new Set(layout.buildings.buildings.slice(0, 5)),
      over: () => false,
      standsOn: () => false,
    });
    const built = buildBuildings(layout.buildings, facades, undefined, true, cut);
    expect(cut.twins.length).toBeGreaterThanOrEqual(2);

    const expectedNames = [
      'building-walls',
      'building-windows',
      'building-decks',
      'building-roofs',
      'building-shingles',
      'building-house-walls',
      'building-house-trim',
      'building-commercial',
      'building-industrial',
    ];
    for (const name of expectedNames) {
      const mesh = built.group.getObjectByName(name) as THREE.Mesh | undefined;
      expect(mesh, name).toBeDefined();
      const pos = mesh!.geometry.getAttribute('position');
      expect(pos.count, `${name} vertices`).toBeGreaterThan(100);
      expect(mesh!.geometry.index!.count % 3, `${name} triangle index`).toBe(0);
    }

    // All shingled roof vertices across the real airport face upward.
    const shingles = built.group.getObjectByName('building-shingles') as THREE.Mesh;
    const sNor = shingles.geometry.getAttribute('normal');
    for (let i = 0; i < sNor.count; i += 1) {
      expect(sNor.getY(i)).toBeGreaterThan(0.1);
    }

    // Night glows cover windows, parking decks, residential house walls, commercial, and industrial clerestories.
    expect(built.glows).toHaveLength(5);
    for (const g of built.glows) expect(g.strength).toBeGreaterThan(0.5);
  });

  it('keeps rooftop equipment strictly inside concave polygons and courtyard holes, and leaves garage roof decks clear', () => {
    // L-shaped concave polygon with an interior courtyard hole.
    const lOuter = ringVecs([0, 0, 40, 0, 40, 15, 18, 15, 18, 35, 0, 35]);
    const courtyard = [ringVecs([4, 4, 12, 4, 12, 11, 4, 11])];
    // Inside the concave void (30, 25): must reject.
    expect(boxFitsInPolygon(30, 25, 2, 2, 0, lOuter, courtyard, 1.5)).toBe(false);
    // Inside the courtyard hole (8, 7.5): must reject.
    expect(boxFitsInPolygon(8, 7.5, 1.5, 1.5, 0, lOuter, courtyard, 1.5)).toBe(false);
    // Too close to outer edge (38.5, 7.5): must reject.
    expect(boxFitsInPolygon(38.5, 7.5, 1, 1, 0, lOuter, courtyard, 1.5)).toBe(false);
    // Cleanly inside solid wing (28, 7.5): must accept.
    expect(boxFitsInPolygon(28, 7.5, 2, 2, 0, lOuter, courtyard, 1.5)).toBe(true);

    // Garages must have no rooftop HVAC above their parapet height so garage-decks.ts parked cars sit cleanly.
    const garages = layout.buildings.buildings.filter((b) => b.kind === 'garage');
    expect(garages.length).toBeGreaterThan(0);
    const facades = facadeTextures();
    const onlyGarages = buildBuildings({ buildings: garages, boxes: [] }, facades, undefined, false);
    const walls = onlyGarages.group.getObjectByName('building-walls') as THREE.Mesh;
    const pos = walls.geometry.getAttribute('position');
    const maxGarageParapet = Math.max(...garages.map((g) => g.height + 0.8));
    for (let i = 0; i < pos.count; i += 1) {
      expect(pos.getY(i)).toBeLessThanOrEqual(maxGarageParapet + 1e-4);
    }

    // Oriented box fitter accurately measures rectangular footprints.
    const ob = fitOrientedBox([0, 0, 14, 0, 14, 8, 0, 8]);
    expect(ob.hl).toBeCloseTo(7, 3);
    expect(ob.hw).toBeCloseTo(4, 3);
    expect(ob.rectangularity).toBeCloseTo(1, 3);
  });

  it('replaces eligible Peninsula houses with GPU-instanced Form Foundry house archetypes aligned to streets with night window glows', () => {
    const facades = facadeTextures();
    const yards = planResidentialYards(layout);
    const models = loadModelsFromDisk([...HOUSE_FOUNDRY_IDS]);
    const built = buildBuildings(layout.buildings, facades, undefined, true, undefined, yards, models);

    const group = built.group.getObjectByName('building-foundry-houses');
    expect(group).toBeDefined();
    expect(built.glows).toHaveLength(5 + HOUSE_FOUNDRY_IDS.length);

    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    let totalFoundryHouses = 0;
    for (const id of HOUSE_FOUNDRY_IDS) {
      const sub = group!.getObjectByName(`building-foundry-${id}`);
      expect(sub, id).toBeDefined();
      let count = 0;
      sub!.traverse((obj) => {
        const im = obj as THREE.InstancedMesh;
        if (!im.isInstancedMesh) return;
        count += im.count;
        for (let i = 0; i < im.count; i += 1) {
          im.getMatrixAt(i, mat4);
          mat4.decompose(pos, quat, scl);
          expect(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z)).toBe(true);
          expect(Math.abs(pos.y)).toBeLessThan(1e-4);
          expect(scl.x).toBeGreaterThan(1.0);
          expect(scl.y).toBeGreaterThan(1.0);
          expect(scl.z).toBeGreaterThan(1.0);
        }
      });
      expect(count, `${id} count`).toBeGreaterThan(200);
      totalFoundryHouses += count;
    }
    expect(totalFoundryHouses).toBeGreaterThan(4500);

    // Every street-facing lot's Form Foundry door & garage anchors remain strictly separated.
    for (const lot of yards.lots) {
      if (!lot.hasStreet) continue;
      const a = houseFrontAnchors(lot.hl, lot.hw, lot.height, lot.hash, lot.frontFace, true);
      if (a.doorSide !== null && a.garageSide !== null) {
        expect(Math.abs(a.doorSide - a.garageSide)).toBeGreaterThan(a.garageHalf + 0.35);
      }
    }
  });
});
