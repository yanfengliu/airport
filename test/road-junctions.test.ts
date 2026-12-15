// A small scene cut out of the fitted map. The four carriageways at Millbrae Avenue and El Camino
// Real used to cross one another at different heights, with parapets running through traffic.
import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { TRAILER, VEHICLE_MODELS, VehicleLayer } from '../src/render/dynamic/vehicle-layer.ts';
import { roadJunctions } from '../src/render/road-junctions.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import type { Roads } from '../src/shared/layout.ts';
import { pavingPieces } from '../src/shared/paving.ts';
import type { Pose } from '../src/sim/roads/pose.ts';
import { VEHICLE_LENGTH, type Vehicle } from '../src/sim/roads/traffic.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const map = loadLayoutFromDisk().roads;
const nodes = (street: string) => new Set(map.edges.filter((e) => e.name?.endsWith(street)).flatMap((e) => [e.a, e.b]));
const millbrae = nodes('Millbrae Avenue');
const corners = new Set([...nodes('El Camino Real')].filter((id) => millbrae.has(id)));
const roads: Roads = { nodes: map.nodes, edges: map.edges.filter((e) => corners.has(e.a) || corners.has(e.b)) };
const models = loadModelsFromDisk([...VEHICLE_MODELS.car, ...VEHICLE_MODELS.truck, TRAILER].map((m) => m.id));
const plain = 'road-raised-junctions';
afterEach(() => vi.unstubAllGlobals());

function build() {
  standInCanvases();
  const group = buildRoads(roads);
  const surfaces = group.children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh && (m.name === plain || !!m.geometry.getAttribute('roadOffset')));
  const ray = new THREE.Raycaster();
  const below = (x: number, y: number) => {
    ray.ray.origin.set(x, 8, -y);
    ray.ray.direction.set(0, -1, 0);
    return ray.intersectObjects(surfaces, false);
  };
  return { group, below };
}

it('joins only the connected divided streets and leaves separate levels alone', () => {
  expect(corners.size).toBe(4);
  expect(roads.edges.length).toBe(12);
  const patches = roadJunctions(map);
  expect(patches).toHaveLength(1);
  expect(patches[0].edges).toEqual(new Set(roads.edges));
  expect(patches[0].arms).toHaveLength(8);
  for (const arm of patches[0].arms) {
    const original = pavingPieces([arm.edge]).filter((p) => p.length === 12);
    const end = corners.has(arm.edge.a) ? arm.sections[arm.sections.length - 1] : arm.sections[0];
    for (const corner of end) {
      expect(original.some((p) => [0, 4, 8].some((k) => p[k] === corner.x && p[k + 1] === corner.y && p[k + 2] === corner.h))).toBe(true);
    }
  }
  for (const flag of ['bridge', 'tunnel'] as const) {
    const edges = roads.edges.map((e, i) => i ? e : { ...e, [flag]: 1 as const });
    expect(roadJunctions({ ...roads, edges })).toEqual([]);
  }
});

it('has one level across the junction and no concrete wall inside the crossing', () => {
  const { below, group } = build();
  const walls = group.getObjectByName('road-structures')!;
  const ray = new THREE.Raycaster();
  const x = -1096.375, y = -2283.05;
  let paved = 0, gap = 0, missing = 0;
  for (let i = -50; i <= 50; i += 1) for (let k = -50; k <= 50; k += 1) {
    if (i * i + k * k > 2500) continue;
    const hits = below(x + i / 2, y + k / 2);
    if (hits.length) {
      paved += 1;
      gap = Math.max(gap, hits[0].point.y - hits[hits.length - 1].point.y);
    } else if (i * i + k * k < 28 ** 2) missing += 1;
  }
  expect(paved).toBeGreaterThan(6400);
  expect(gap).toBeLessThan(0.001);
  expect(missing).toBe(0);
  // Outside wheel of a turning SUV beside the widest approach, at the edge of the junction.
  expect(below(-1091.38, -2261.37)).toHaveLength(1);
  for (let i = -9; i <= 9; i += 1) {
    ray.ray.origin.set(x - 12, 1.9, -y - i);
    ray.ray.direction.set(1, 0, 0);
    ray.far = 24;
    expect(ray.intersectObject(walls, false)).toHaveLength(0);
  }
});

it('supports the actual wheels on both sides of every mouth and through the crossing', () => {
  const { below } = build();
  const layer = new VehicleLayer(models, roads);
  const wheel = new THREE.Vector3(), matrix = new THREE.Matrix4();
  const measure = (pose: Pose, id: number, kind: 'car' | 'truck', seam: boolean) => {
    const v = { id, kind, length: VEHICLE_LENGTH[kind], colour: 0xffffff } as Vehicle;
    for (const distance of [200, 2500]) {
      layer.update([v], (_, __, out) => Object.assign(out, pose), 1, distance, null, pose.x, pose.y);
      const surfaces = new Set<string>();
      let error = -Infinity;
      for (const m of layer.group.children) {
        if (!(m instanceof THREE.InstancedMesh) || !m.count) continue;
        m.getMatrixAt(0, matrix);
        const p = m.geometry.getAttribute('position');
        for (let i = 0; i < p.count; i += 1) {
          if (p.getY(i) > 0.005) continue;
          wheel.fromBufferAttribute(p, i).applyMatrix4(matrix);
          const hit = below(wheel.x, -wheel.z)[0];
          surfaces.add(hit.object.name);
          error = Math.max(error, Math.abs(wheel.y - hit.point.y));
        }
      }
      expect(surfaces.has(plain)).toBe(true);
      if (seam) expect(surfaces.size).toBe(2);
      expect(error, `${kind} ${id} at ${distance} m`).toBeLessThan(0.02);
    }
  };
  for (const arm of roadJunctions(roads)[0].arms) {
    const { left, right } = arm;
    const sign = arm.sections[0].includes(left) ? 1 : -1;
    const heading = Math.atan2(sign * (right.x - left.x), sign * (left.y - right.y));
    measure({ x: (left.x + right.x) / 2, y: (left.y + right.y) / 2, z: (left.h + right.h) / 2 - 0.12, heading }, 1, 'car', true);
  }
  // Roads-only seed 1 from 07:30, sampled at 07:39:20 and 07:33:40. The worst affected
  // wheel was 59 cm inside East Millbrae Avenue and 48 cm above El Camino Real respectively.
  measure({ x: -1077.20560, y: -2281.78383, z: 1.90636, heading: 1.90305 }, 3015, 'car', false);
  measure({ x: -1081.37560, y: -2282.00635, z: 2.01180, heading: 1.37019 }, 1027, 'truck', false);
});
