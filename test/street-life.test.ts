// Deterministic invariants for urban street pavement, textured sidewalks, painted crosswalks,
// boulevard/avenue street trees, and live animated street pedestrians around SFO.

import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  JOGGER_MODELS,
  StreetPedestrianLayer,
  WALKER_MODELS,
} from '../src/render/dynamic/street-pedestrians-layer.ts';
import { OPENED, ORDER } from '../src/render/static/common.ts';
import { buildResidentialYards } from '../src/render/static/residential-yards.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import { buildStreetTrees } from '../src/render/static/street-trees.ts';
import { planResidentialYards } from '../src/render/static/yard-layout.ts';
import { streetIntersections } from '../src/shared/street-network.ts';
import {
  evaluatePedestrian,
  planStreetPedestrians,
  sampleStreetPedestrians,
  type SampledPedestrian,
} from '../src/shared/street-pedestrians.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const layout = loadLayoutFromDisk();

describe('urban street pavement, trees, and pedestrians', () => {
  beforeAll(() => {
    standInCanvases();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('builds textured concrete sidewalks, curb-and-gutter local streets, and painted crosswalks at urban intersections', () => {
    const urban = streetIntersections(layout.roads);
    expect(urban.crosswalks.length).toBeGreaterThan(1200);
    expect(urban.crosswalks.filter((c) => c.zebra).length).toBeGreaterThan(350);
    expect(urban.crosswalks.filter((c) => !c.zebra).length).toBeGreaterThan(800);
    expect(urban.localJunctions.length).toBeGreaterThan(350);
    expect(urban.sidewalkCorners.length).toBeGreaterThan(450);

    const roads = buildRoads(layout.roads);
    const casing = roads.getObjectByName('road-casing') as THREE.Mesh | undefined;
    const local = roads.getObjectByName('road-local') as THREE.Mesh | undefined;
    const crosswalks = roads.getObjectByName('road-crosswalks') as THREE.Mesh | undefined;
    expect(casing).toBeDefined();
    expect(local).toBeDefined();
    expect(crosswalks).toBeDefined();

    // Concrete sidewalks and local curb-and-gutter asphalt both carry procedural textures.
    expect((casing!.material as THREE.MeshLambertMaterial).map).not.toBeNull();
    expect((local!.material as THREE.MeshLambertMaterial).map).not.toBeNull();
    expect(local!.geometry.hasAttribute('roadOffset')).toBe(true);
    expect(crosswalks!.renderOrder).toBe(ORDER.paint);
    expect(crosswalks!.geometry.getAttribute('position').count).toBeGreaterThan(10_000);
  });

  it('plants boulevard and avenue street trees strictly clear of driveways, sidewalks, buildings, and the airport', () => {
    const plan = planResidentialYards(layout);
    const yards = buildResidentialYards(plan);
    const trees = buildStreetTrees(layout, plan, yards.treePositions, yards.driveways);

    expect(trees.count).toBeGreaterThan(4000);
    const wells = trees.group.getObjectByName('street-tree-wells') as THREE.Mesh | undefined;
    expect(wells).toBeDefined();
    expect(wells!.renderOrder).toBeGreaterThan(ORDER.surface);
    expect(wells!.renderOrder).toBeLessThan(ORDER.roadCasing);
    expect((wells!.material as THREE.MeshLambertMaterial).stencilRef).toBe(OPENED);

    // Every street tree stays strictly outside SFO's airport boundary, buildings, roads, exclusions,
    // and every residential driveway & front walkway rectangle.
    for (const [tx, ty] of trees.positions) {
      for (const poly of layout.land.airport) {
        expect(insidePolygon(poly, tx, ty)).toBe(false);
      }
      expect(plan.pointClear(tx, ty, 0.45, -1)).toBe(true);
      expect(plan.clearOfBuildings(tx, ty, 1.2, -1)).toBe(true);
    }

    // Build spatial lookup over driveway/walkway OBBs to assert 0 trees land on any paved yard strip.
    const cell = 24;
    const grid = new Map<string, typeof yards.driveways>();
    for (const d of yards.driveways) {
      const r = Math.hypot(d.halfFront, d.halfSide) + 1;
      for (let gx = Math.floor((d.cx - r) / cell); gx <= Math.floor((d.cx + r) / cell); gx += 1) {
        for (let gy = Math.floor((d.cy - r) / cell); gy <= Math.floor((d.cy + r) / cell); gy += 1) {
          const k = `${gx},${gy}`;
          const list = grid.get(k) ?? (grid.set(k, []), grid.get(k)!);
          list.push(d);
        }
      }
    }
    let drivewayHits = 0;
    for (const [tx, ty] of trees.positions) {
      const list = grid.get(`${Math.floor(tx / cell)},${Math.floor(ty / cell)}`);
      if (!list) continue;
      for (const d of list) {
        const dx = tx - d.cx;
        const dy = ty - d.cy;
        if (Math.abs(dx * d.fx + dy * d.fy) <= d.halfFront && Math.abs(dx * d.sx + dy * d.sy) <= d.halfSide) {
          drivewayHits += 1;
        }
      }
    }
    expect(drivewayHits).toBe(0);
  });

  it('walks and jogs deterministic street pedestrians outside the airport with zero pause drift and realistic day/night activity', () => {
    const pedPlan = planStreetPedestrians(layout);
    expect(pedPlan.pedestrians.length).toBeGreaterThan(1800);
    expect(pedPlan.sidewalkSegments).toBeGreaterThan(1800);
    expect(pedPlan.crosswalkLinks).toBeGreaterThan(1000);

    const a: SampledPedestrian = {
      id: 0, x: 0, y: 0, heading: 0, strideDist: 0, jogger: false, idle: false, onCrosswalk: false,
      castSeed: 0, outfitSeed: 0, scale: 1, stridePhase: 0,
    };
    const b: SampledPedestrian = { ...a };
    const c: SampledPedestrian = { ...a };

    let walkers = 0;
    let joggers = 0;
    let stationary = 0;
    let movedCount = 0;
    for (const ped of pedPlan.pedestrians) {
      evaluatePedestrian(ped, 1234.5, a);
      evaluatePedestrian(ped, 1234.5, b);
      // Bit-identical evaluation at the same simulation time (zero pause drift).
      expect(a).toEqual(b);

      // Strictly outside SFO's airport boundary.
      for (const poly of layout.land.airport) {
        expect(insidePolygon(poly, a.x, a.y)).toBe(false);
      }

      evaluatePedestrian(ped, 1235.5, c);
      const step = Math.hypot(c.x - a.x, c.y - a.y);
      if (ped.stationary) {
        stationary += 1;
        expect(step).toBe(0);
        expect(a.onCrosswalk).toBe(false);
      } else {
        if (ped.jogger) joggers += 1;
        else walkers += 1;
        expect(c.strideDist - a.strideDist).toBeCloseTo(ped.speed, 4);
        if (step > 0.2) movedCount += 1;
        expect(step).toBeLessThanOrEqual(ped.speed + 0.35);
      }
    }
    expect(walkers).toBeGreaterThan(1400);
    expect(joggers).toBeGreaterThan(100);
    expect(stationary).toBeGreaterThan(100);
    expect(movedCount).toBeGreaterThan((walkers + joggers) * 0.97);

    // Verify no non-crosswalk pedestrian walks down the narrow centre median between two opposing
    // one-way divided carriageways (such as El Camino Real at (-1405, -1915)).
    const dividedEdges = layout.roads.edges.filter((e) => !e.tunnel && e.back === 0 && e.cls !== 'local' && e.cls !== 'airside');
    const medianPool: SampledPedestrian[] = [];
    const elCaminoCount = sampleStreetPedestrians(pedPlan, 45_000, 12.5 * 3600, -1405, -1915, 160, medianPool);
    expect(elCaminoCount).toBeGreaterThan(3);
    for (let i = 0; i < elCaminoCount; i += 1) {
      const p = medianPool[i];
      if (p.onCrosswalk) continue;
      const nearbyDirs: [number, number][] = [];
      for (const e of dividedEdges) {
        const half = (e.lanes * 3.5 + 1.6) / 2;
        for (let k = 3; k < e.pts.length; k += 3) {
          const x0 = e.pts[k - 3];
          const y0 = e.pts[k - 2];
          const dx = e.pts[k] - x0;
          const dy = e.pts[k + 1] - y0;
          const l2 = dx * dx + dy * dy;
          if (l2 < 1e-4) continue;
          const t = Math.max(0, Math.min(1, ((p.x - x0) * dx + (p.y - y0) * dy) / l2));
          if (Math.hypot(p.x - (x0 + dx * t), p.y - (y0 + dy * t)) < half + 2.0) {
            const len = Math.sqrt(l2);
            nearbyDirs.push([dx / len, dy / len]);
            break;
          }
        }
      }
      let betweenOpposing = false;
      for (let aIdx = 0; aIdx < nearbyDirs.length; aIdx += 1) {
        for (let bIdx = aIdx + 1; bIdx < nearbyDirs.length; bIdx += 1) {
          if (nearbyDirs[aIdx][0] * nearbyDirs[bIdx][0] + nearbyDirs[aIdx][1] * nearbyDirs[bIdx][1] < -0.5) {
            betweenOpposing = true;
          }
        }
      }
      expect(betweenOpposing, `pedestrian ${p.id} at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}) on divided median`).toBe(false);
    }

    // Midday San Bruno / Millbrae streets have substantially more pedestrians than 03:00 AM.
    const pool: SampledPedestrian[] = [];
    const midday = sampleStreetPedestrians(pedPlan, 45_000, 12.5 * 3600, -2550, -350, 450, pool);
    const lateNight = sampleStreetPedestrians(pedPlan, 10_800, 3 * 3600, -2550, -350, 450, pool);
    expect(midday).toBeGreaterThan(30);
    expect(midday).toBeGreaterThan(lateNight * 3);

    // Every walker/jogger model ID must exist in public/models/index.json, and jogger ground speed
    // must match the Polyfork `run` clip stride * scale within a natural running cadence [0.85, 1.45] Hz.
    const allModels = loadModelsFromDisk([...new Set([...WALKER_MODELS, ...JOGGER_MODELS])]);
    for (const id of [...WALKER_MODELS, ...JOGGER_MODELS]) {
      const m = allModels.get(id);
      expect(m, `missing character model ${id}`).toBeDefined();
      expect(m!.info.poses?.walk).toBeDefined();
      expect(m!.info.poses?.run).toBeDefined();
    }
    const joggerList = pedPlan.pedestrians.filter((p) => p.jogger);
    expect(joggerList.length).toBeGreaterThan(100);
    for (const p of joggerList) {
      const id = JOGGER_MODELS[p.castSeed % JOGGER_MODELS.length];
      const runStride = (allModels.get(id)!.info.runStride ?? 4.255) * p.scale;
      const cadenceHz = p.speed / runStride;
      expect(cadenceHz).toBeGreaterThanOrEqual(0.85);
      expect(cadenceHz).toBeLessThanOrEqual(1.45);
    }

    // StreetPedestrianLayer updates animated GPU crowds cleanly and hides completely when indoors.
    const models = loadModelsFromDisk(['city-commuter-52a53f', 'cafe-customer-ca7e8e']);
    const layer = new StreetPedestrianLayer(pedPlan, models);
    layer.update(45_000, 12.5 * 3600, 60, -2550, -350, true);
    let drawnNear = 0;
    layer.group.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh && obj.name.startsWith('street-ped-') && !obj.name.includes('far') && !obj.name.includes('shadow')) {
        drawnNear += obj.count;
      }
    });
    expect(drawnNear).toBeGreaterThan(0);
    layer.update(45_000, 12.5 * 3600, 60, -2550, -350, false);
    let hiddenCount = 0;
    layer.group.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) hiddenCount += obj.count;
    });
    expect(hiddenCount).toBe(0);
  });
});
