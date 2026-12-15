// Measure the floor patch against real tyre vertices, including the tandem axles and the
// shortened trailer. Shader falloff and colour are checked in the rendered street view.
import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { TRAILER, VEHICLE_MODELS, VehicleLayer } from '../src/render/dynamic/vehicle-layer.ts';
import { VehicleShade } from '../src/render/dynamic/vehicle-shade.ts';
import { roadJunctions } from '../src/render/road-junctions.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import type { Pose } from '../src/sim/roads/pose.ts';
import { VEHICLE_LENGTH, type Vehicle, type VehicleKind } from '../src/sim/roads/traffic.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { roadsOf } from './helpers/small-roads.ts';

const ids = [...Object.values(VEHICLE_MODELS).flat(), TRAILER].map(({ id }) => id);
const models = loadModelsFromDisk(ids);
const vehicle = (kind: VehicleKind, id = 0) => ({ kind, id, length: VEHICLE_LENGTH[kind], colour: 0xffffff }) as Vehicle;
afterEach(() => vi.unstubAllGlobals());

function contacts(geometry: THREE.BufferGeometry): THREE.Vector3[] {
  const p = geometry.getAttribute('position');
  const bottom: THREE.Vector3[] = [];
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.01) bottom.push(new THREE.Vector3().fromBufferAttribute(p, i));
  return bottom;
}

it('fits both edges of each grounded tyre or support, including the coupled and parked trailers', () => {
  const layer = new VehicleLayer(models);
  const moving = layer.group.getObjectByName('vehicles-' + TRAILER.id) as THREE.InstancedMesh;
  const scale = TRAILER.length / models.get(TRAILER.id)!.info.box[5];
  // The tractor has three axles. Only the parked trailer rests on its support pads.
  const parts = ids.map(id => ({
    id, geometry: models.get(id)!.geometry, lengthScale: 1,
    pairs: id === TRAILER.id || id === VEHICLE_MODELS.truck[0].id ? 3 : 2,
  }));
  parts.push({ id: moving.name, geometry: moving.geometry, lengthScale: scale, pairs: 2 });
  const shade = new VehicleShade();
  for (const { geometry } of parts) shade.register(new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 1));
  shade.update();
  const g = shade.mesh.geometry;
  expect(g.instanceCount).toBe(parts.length);
  expect(g.index?.count).toBe(6);
  expect(shade.mesh.material).toMatchObject({ transparent: true, depthWrite: false, depthTest: true, side: THREE.FrontSide });
  const shapes = g.getAttribute('footprint');
  for (const [i, { id, geometry, lengthScale, pairs }] of parts.entries()) {
    const shape = shapes.array.subarray(16 * i, 16 * (i + 1));
    const bottom = contacts(geometry);
    const seen = new Set<THREE.Vector3>();
    for (let a = 1; a <= pairs; a++) {
      const [x, z, width, length] = shape.subarray(a * 4);
      for (const sign of [-1, 1]) {
        const tread = bottom.filter(p => p.x * sign > 0 && Math.abs(p.z - z) * lengthScale < 0.2);
        expect(tread.length, id).toBeGreaterThan(0);
        const xs = tread.map(p => p.x * sign), zs = tread.map(p => p.z);
        expect(Math.min(...xs)).toBeCloseTo(x - width, 4);
        expect(Math.max(...xs)).toBeCloseTo(x + width, 4);
        expect(Math.min(...zs)).toBeCloseTo(z - length, 4);
        expect(Math.max(...zs)).toBeCloseTo(z + length, 4);
        for (const p of tread) seen.add(p);
      }
    }
    expect(seen.size).toBe(bottom.length);
    if (pairs === 2) expect(shape[12]).toBe(0);
    for (const p of bottom) {
      expect(Math.abs(p.x - shape[0])).toBeLessThanOrEqual(shape[2]);
      expect(Math.abs(p.z - shape[1])).toBeLessThan(shape[3]);
    }
  }
});

/** Compare the packed drawing against the actual instances in the scene, including repeated models. */
function measure(layer: VehicleLayer) {
  const shade = layer.group.getObjectByName('vehicle-shade') as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const meshes = ids.map(id => layer.group.getObjectByName('vehicles-' + id) as THREE.InstancedMesh);
  return (expected: number) => {
    const g = shade.geometry;
    expect(g.instanceCount).toBe(expected);
    expect(shade.visible).toBe(expected > 0);
    const poses = g.getAttribute('vehiclePose');
    const drawn: { pose: THREE.Matrix4; id: string; bottom: THREE.Vector3[] }[] = [];
    for (const [i, mesh] of meshes.entries()) {
      for (let k = 0; k < mesh.count; k++) {
        const pose = new THREE.Matrix4().fromArray(poses.array, drawn.length * 16);
        const actual = new THREE.Matrix4();
        mesh.getMatrixAt(k, actual);
        expect(pose.elements).toEqual(actual.elements);
        drawn.push({ pose, id: ids[i], bottom: contacts(mesh.geometry) });
      }
    }
    expect(drawn.length).toBe(expected);
    return drawn;
  };
}

it('stays on the selected deck through cuts, detail changes and instance reuse', () => {
  const roads = roadsOf([
    { pts: [[-100, 0, 2], [100, 0, 14]], back: 0, bridge: true },
    { pts: [[0, -100], [0, 100]], back: 0 },
  ], 10);
  const layer = new VehicleLayer(models, roads);
  const check = measure(layer);
  const fleet = [vehicle('truck'), vehicle('taxi'), vehicle('taxi', 1)];
  const draw = (distance: number) => layer.update(fleet, (v, _, out) => Object.assign(out, v.kind === 'truck'
    ? { x: 0, y: 0, z: 8, heading: 0 } : { x: 0, y: v.id * 10, z: 0, heading: Math.PI / 2 }), 1, distance);
  draw(100);
  for (const { pose, id, bottom } of check(4)) {
    for (const p of bottom) {
      p.y = 0;
      p.applyMatrix4(pose);
      expect(p.y).toBeCloseTo(id === VEHICLE_MODELS.taxi[0].id ? 0 : 8.12 + 0.06 * p.x, 5);
    }
  }
  layer.hidden = (_, __, z) => z > 1;
  draw(100);
  for (const { pose } of check(2)) expect(pose.elements[13]).toBe(0);
  layer.hidden = (_, __, z) => z < 1;
  draw(100);
  expect(check(2).map(p => p.id)).toEqual([VEHICLE_MODELS.truck[0].id, TRAILER.id]);
  layer.hidden = null;
  draw(2500);
  check(0);
  draw(100);
  check(4);
  layer.update([], () => {}, 1, 100);
  check(0);
});

it('follows pitch and roll on the raised Millbrae crossing, including the trailer', () => {
  const map = loadLayoutFromDisk().roads;
  const patch = roadJunctions(map).find(j => j.arms.some(a => a.edge.name?.endsWith('Millbrae Avenue')))!;
  const roads = { nodes: map.nodes, edges: [...patch.edges] };
  standInCanvases();
  const pavement = buildRoads(roads).getObjectByName('road-raised-junctions')!;
  const layer = new VehicleLayer(models, roads);
  const check = measure(layer);
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, -1, 0);
  const sample = (v: Vehicle, at: Pose) => {
    layer.update([v], (_, __, out) => Object.assign(out, at), 1, 100, null, at.x, at.y);
    for (const { pose, id, bottom } of check(v.kind === 'truck' ? 2 : 1)) {
      expect(Math.abs(pose.elements[1])).toBeGreaterThan(0.01);
      for (const p of bottom) {
        p.y = 0;
        p.applyMatrix4(pose);
        ray.ray.origin.copy(p).y += 1;
        const hit = ray.intersectObject(pavement, false)[0];
        expect(Math.abs(hit.point.y - p.y), id).toBeLessThan(0.02);
      }
    }
  };
  // Same two road poses measured by road-junctions.test.ts.
  sample(vehicle('car', 3015), { x: -1077.20560, y: -2281.78383, z: 1.90636, heading: 1.90305 });
  sample(vehicle('truck', 1027), { x: -1081.37560, y: -2282.00635, z: 2.01180, heading: 1.37019 });
});
