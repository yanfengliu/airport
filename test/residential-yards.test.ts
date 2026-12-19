// Deterministic geometric invariants for residential front and back yards across San Bruno,
// Millbrae, South San Francisco, and Burlingame: street-aligned house fronts (both short-side
// and long-side Peninsula lots), non-overlapping door/garage anchors, zero road/building/exclusion
// encroachment by fences, trees, shrubs, and driveway cars, upward ground decals beneath roads
// and cuttings, and strict footprint containment across all four street orientations.

import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { OPENED, ORDER } from '../src/render/static/common.ts';
import { buildDetailedHouse, houseFrontAnchors } from '../src/render/static/house-geometry.ts';
import { buildResidentialYards } from '../src/render/static/residential-yards.ts';
import { TREE_FOUNDRY_IDS, YARD_PROP_FOUNDRY_IDS } from '../src/render/static/foundry-blocks.ts';
import { planResidentialYards, type FrontFace } from '../src/render/static/yard-layout.ts';
import { PARKED_MODELS } from '../src/shared/parking.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const layout = loadLayoutFromDisk();

describe('residential front and back yards', () => {
  beforeAll(() => {
    standInCanvases();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('keeps buildDetailedHouse strictly grounded and inside its footprint across all four street-facing orientations', () => {
    const faces: FrontFace[] = ['+v', '-v', '+u', '-u', 'none'];
    for (const face of faces) {
      for (let k = 0; k < 12; k += 1) {
        const h = (k + 0.37) / 12;
        const hl = 6.8;
        const hw = 4.4;
        const rot = k * 0.51 - 1.4;
        const height = k % 2 === 0 ? 7.2 : 5.4;
        const houseWalls = new MeshBuilder();
        const trim = new MeshBuilder();
        const detail = new MeshBuilder();
        const roofs = new MeshBuilder();
        buildDetailedHouse({ houseWalls, trim, detail, roofs }, 40, -25, hl, hw, rot, height, h, face);

        // Door and garage anchors never overlap on the front wall.
        const anchors = houseFrontAnchors(hl, hw, height, h, face);
        if (anchors.doorSide !== null && anchors.garageSide !== null) {
          expect(Math.abs(anchors.doorSide - anchors.garageSide)).toBeGreaterThan(anchors.garageHalf + 0.65);
        }

        const ux = Math.cos(rot);
        const uy = Math.sin(rot);
        const nx = -uy;
        const ny = ux;
        const maxOver = Math.min(0.34, Math.min(hl, hw) * 0.14) + 0.06;

        for (const builder of [houseWalls, trim, detail, roofs]) {
          const g = builder.build();
          const pos = g.getAttribute('position');
          for (let i = 0; i < pos.count; i += 1) {
            const x = pos.getX(i);
            const y = -pos.getZ(i);
            const z = pos.getY(i);
            expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
            expect(z).toBeGreaterThanOrEqual(-1e-5);
            const dx = x - 40;
            const dy = y - -25;
            expect(Math.abs(dx * ux + dy * uy)).toBeLessThanOrEqual(hl + maxOver);
            expect(Math.abs(dx * nx + dy * ny)).toBeLessThanOrEqual(hw + maxOver);
          }
          g.dispose();
        }
      }
    }
  });

  it('orients Peninsula houses to their real streets and builds yards, fences, trees, shrubs, and driveway cars clear of roads and buildings', () => {
    const plan = planResidentialYards(layout);
    expect(plan.lots.length).toBeGreaterThan(6000);

    let streetLots = 0;
    let shortSideFronts = 0;
    let longSideFronts = 0;
    for (const lot of plan.lots) {
      if (!lot.hasStreet) continue;
      streetLots += 1;
      if (lot.frontFace === '+u' || lot.frontFace === '-u') shortSideFronts += 1;
      if (lot.frontFace === '+v' || lot.frontFace === '-v') longSideFronts += 1;
      // Right-handed yard frame: side x front = +1.
      expect(lot.sx * lot.fy - lot.sy * lot.fx).toBeCloseTo(1, 5);
      // Every street-facing lot's front reach stays within the actual street gap.
      expect(lot.frontReach).toBeLessThanOrEqual(lot.streetGap + 1e-6);
    }
    expect(streetLots).toBeGreaterThan(4500);
    // Majority of narrow deep San Bruno / Millbrae lots face the street with their short gable side.
    expect(shortSideFronts).toBeGreaterThan(3000);
    expect(longSideFronts).toBeGreaterThan(1000);

    const built = buildResidentialYards(plan);
    expect(built.stats.yards).toBeGreaterThan(5000);
    expect(built.stats.driveways).toBeGreaterThan(3500);
    expect(built.stats.fences).toBeGreaterThan(3500);
    expect(built.stats.decks).toBeGreaterThan(1000);
    expect(built.stats.pools).toBeGreaterThan(250);
    expect(built.stats.kiddiePools).toBeGreaterThan(400);
    expect(built.stats.trampolines).toBeGreaterThan(400);
    expect(built.stats.swings).toBeGreaterThan(300);
    expect(built.stats.firePits).toBeGreaterThan(300);
    expect(built.stats.picnicTables).toBeGreaterThan(300);
    expect(built.stats.toys).toBeGreaterThan(1200);
    expect(built.stats.trees).toBeGreaterThan(5000);
    expect(built.stats.shrubs).toBeGreaterThan(11000);
    expect(built.stats.cars).toBeGreaterThan(1000);
    expect(built.drivewayCars).toHaveLength(built.stats.cars);
    expect(built.glows.length).toBe(1);

    // All three varied lawn textures (tidy mowed, sun-baked patchy, shaggy wildflower), soft-feathered
    // ground wear patches, paving, and pools sit between ground-cover (ORDER.surface) and sidewalks
    // (ORDER.roadCasing), respect the cutting stencil, and face strictly upward.
    for (const name of ['yard-lawns', 'yard-lawns-patchy', 'yard-lawns-wild', 'yard-ground-details', 'yard-paving', 'yard-pools']) {
      const mesh = built.group.getObjectByName(name) as THREE.Mesh | undefined;
      expect(mesh, name).toBeDefined();
      expect(mesh!.renderOrder).toBeGreaterThan(ORDER.surface);
      expect(mesh!.renderOrder).toBeLessThan(ORDER.roadCasing);
      const mat = mesh!.material as THREE.MeshLambertMaterial;
      expect(mat.depthWrite).toBe(false);
      expect(mat.stencilRef).toBe(OPENED);
      const nor = mesh!.geometry.getAttribute('normal');
      for (let i = 0; i < nor.count; i += 1) {
        expect(nor.getY(i)).toBeCloseTo(1, 4);
      }
    }

    // Solid meshes (fences, yard props, emissive fire pits/pergola lights, tree trunks) exist, stay
    // grounded (y >= 0), and have strictly outward-wound triangles matching vertex normals.
    const va = new THREE.Vector3();
    const vb = new THREE.Vector3();
    const vc = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const triN = new THREE.Vector3();
    const avgN = new THREE.Vector3();
    for (const name of ['yard-fences', 'yard-details', 'yard-glow', 'yard-tree-trunks']) {
      const mesh = built.group.getObjectByName(name) as THREE.Mesh | undefined;
      expect(mesh, name).toBeDefined();
      const pos = mesh!.geometry.getAttribute('position') as THREE.BufferAttribute;
      const nor = mesh!.geometry.getAttribute('normal') as THREE.BufferAttribute;
      const idx = mesh!.geometry.getIndex()!;
      expect(pos.count).toBeGreaterThan(500);
      for (let i = 0; i < pos.count; i += 1) {
        expect(pos.getY(i)).toBeGreaterThanOrEqual(-1e-4);
      }
      if (name === 'yard-details' || name === 'yard-glow') {
        let inverted = 0;
        for (let i = 0; i < idx.count; i += 3) {
          const i0 = idx.getX(i), i1 = idx.getX(i + 1), i2 = idx.getX(i + 2);
          va.fromBufferAttribute(pos, i0);
          vb.fromBufferAttribute(pos, i1);
          vc.fromBufferAttribute(pos, i2);
          e1.subVectors(vb, va);
          e2.subVectors(vc, va);
          triN.crossVectors(e1, e2);
          if (triN.lengthSq() < 1e-10) continue;
          avgN.set(
            nor.getX(i0) + nor.getX(i1) + nor.getX(i2),
            nor.getY(i0) + nor.getY(i1) + nor.getY(i2),
            nor.getZ(i0) + nor.getZ(i1) + nor.getZ(i2),
          );
          if (triN.dot(avgN) < 0) inverted += 1;
        }
        expect(inverted, `${name} outward winding`).toBe(0);
      }
    }

    // Every parked residential driveway car clears all four corners from every road, sidewalk, and building.
    for (const car of built.drivewayCars) {
      const spec = PARKED_MODELS[car.model];
      expect(spec).toBeDefined();
      expect(plan.pointClear(car.x, car.y, 0.5, -1)).toBe(true);
      const c = Math.cos(car.heading);
      const s = Math.sin(car.heading);
      const hl = spec.length / 2;
      const hw = spec.width / 2;
      for (const [dl, dw] of [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]]) {
        const cx = car.x + c * dl - s * dw;
        const cy = car.y + s * dl + c * dw;
        expect(plan.clearOfRoads(cx, cy, 0.1)).toBe(true);
        expect(plan.clearOfBuildings(cx, cy, 0.1, -1)).toBe(true);
      }
    }

    // Every instanced tree and shrub stays clear of roads, buildings, and non-residential exclusion surfaces.
    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    let checkedInstances = 0;
    for (const groupName of ['yard-trees-broadleaf', 'yard-trees-cypress', 'yard-trees-ornamental', 'yard-shrubs']) {
      const sub = built.group.getObjectByName(groupName);
      expect(sub, groupName).toBeDefined();
      const isShrub = groupName === 'yard-shrubs';
      sub!.traverse((obj) => {
        const im = obj as THREE.InstancedMesh;
        if (!im.isInstancedMesh) return;
        for (let i = 0; i < im.count; i += 1) {
          im.getMatrixAt(i, mat4);
          pos.setFromMatrixPosition(mat4);
          const wx = pos.x;
          const wy = -pos.z;
          expect(plan.clearOfRoads(wx, wy, isShrub ? 0.3 : 0.5)).toBe(true);
          expect(plan.clearOfBuildings(wx, wy, isShrub ? 0.28 : 0.8, -1)).toBe(true);
          expect(plan.inExclusion(wx, wy)).toBe(false);
          checkedInstances += 1;
        }
      });
    }
    expect(checkedInstances).toBe(built.stats.trees + built.stats.shrubs);
  });

  it('replaces procedural yard props, trees, and shrubs with grounded GPU-instanced Form Foundry models when loaded', () => {
    const plan = planResidentialYards(layout);
    const models = loadModelsFromDisk([...TREE_FOUNDRY_IDS, ...YARD_PROP_FOUNDRY_IDS]);
    const built = buildResidentialYards(plan, models);

    // Every botanical model and every Form Foundry yard prop model is instantiated in spatial blocks.
    expect(built.group.getObjectByName('yard-tree-trunks')).toBeUndefined();
    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    let treeAndShrubCount = 0;
    for (const groupName of ['yard-trees-broadleaf', 'yard-trees-cypress', 'yard-trees-ornamental', 'yard-shrubs']) {
      const sub = built.group.getObjectByName(groupName);
      expect(sub, groupName).toBeDefined();
      const isShrub = groupName === 'yard-shrubs';
      sub!.traverse((obj) => {
        const im = obj as THREE.InstancedMesh;
        if (!im.isInstancedMesh) return;
        for (let i = 0; i < im.count; i += 1) {
          im.getMatrixAt(i, mat4);
          pos.setFromMatrixPosition(mat4);
          expect(Math.abs(pos.y)).toBeLessThan(0.03);
          expect(plan.clearOfRoads(pos.x, -pos.z, isShrub ? 0.3 : 0.5)).toBe(true);
          expect(plan.clearOfBuildings(pos.x, -pos.z, isShrub ? 0.28 : 0.8, -1)).toBe(true);
          treeAndShrubCount += 1;
        }
      });
    }
    expect(treeAndShrubCount).toBe(built.stats.trees + built.stats.shrubs);

    // Cross-lot clearance invariant: ZERO trees or shrubs from any lot may land inside any
    // in-ground swimming pool basin or coping apron (even across adjacent/shared rear yards).
    expect(built.poolClearances.length).toBe(built.stats.pools);
    let poolHits = 0;
    for (const groupName of ['yard-trees-broadleaf', 'yard-trees-cypress', 'yard-trees-ornamental', 'yard-shrubs']) {
      const sub = built.group.getObjectByName(groupName)!;
      sub.traverse((obj) => {
        const im = obj as THREE.InstancedMesh;
        if (!im.isInstancedMesh) return;
        for (let i = 0; i < im.count; i += 1) {
          im.getMatrixAt(i, mat4);
          pos.setFromMatrixPosition(mat4);
          const wx = pos.x;
          const wy = -pos.z;
          for (const p of built.poolClearances) {
            const dx = wx - p.cx;
            const dy = wy - p.cy;
            if (Math.abs(dx * p.fx + dy * p.fy) < p.halfFront && Math.abs(dx * p.sx + dy * p.sy) < p.halfSide) {
              poolHits += 1;
            }
          }
        }
      });
    }
    expect(poolHits).toBe(0);

    // All 26 crafted Form Foundry yard props are actively placed across the Peninsula neighbourhoods.
    for (const id of YARD_PROP_FOUNDRY_IDS) {
      const sub = built.group.getObjectByName(`yard-prop-${id}`);
      expect(sub, `yard-prop-${id}`).toBeDefined();
      let count = 0;
      sub!.traverse((obj) => {
        const im = obj as THREE.InstancedMesh;
        if (!im.isInstancedMesh) return;
        count += im.count;
        for (let i = 0; i < im.count; i += 1) {
          im.getMatrixAt(i, mat4);
          pos.setFromMatrixPosition(mat4);
          expect(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z)).toBe(true);
          expect(pos.y).toBeGreaterThanOrEqual(-0.02);
        }
      });
      expect(count, `${id} count`).toBeGreaterThan(20);
    }
  });
});
