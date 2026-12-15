// Measure the assembled truck using the actual instance matrices. The trailer's parked
// source geometry is also used by other scenes, so the two poses must remain independent.
import * as THREE from 'three';
import { expect, it } from 'vitest';
import { TRAILER, VEHICLE_MODELS, VehicleLayer } from '../src/render/dynamic/vehicle-layer.ts';
import { VEHICLE_LENGTH, type Vehicle } from '../src/sim/roads/traffic.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const tractorId = VEHICLE_MODELS.truck[0].id;
const models = loadModelsFromDisk([tractorId, TRAILER.id]);
const parked = models.get(TRAILER.id)!.geometry;
const original = parked.getAttribute('position').array.slice();
const layer = new VehicleLayer(models);
const truck = { id: 0, kind: 'truck', length: VEHICLE_LENGTH.truck, colour: 0xffffff } as Vehicle;
layer.update([truck], (_, __, out) => Object.assign(out, { x: 0, y: 0, z: 0, heading: -Math.PI / 2 }), 1, 100);

function fitted(id: string) {
  const inst = layer.group.getObjectByName('vehicles-' + id) as THREE.InstancedMesh;
  const mesh = new THREE.Mesh(inst.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.matrixAutoUpdate = false;
  inst.getMatrixAt(0, mesh.matrix);
  mesh.updateMatrixWorld(true);
  const { position, slot } = inst.geometry.attributes;
  const points = Array.from({ length: position.count }, (_, i) => Object.assign(
    new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrix),
    { slot: slot.getX(i) },
  ));
  const bounds = (keep: (p: typeof points[number]) => boolean) => {
    const box = new THREE.Box3().setFromPoints(points.filter(keep));
    expect(box.isEmpty()).toBe(false);
    return box;
  };
  return { mesh, points, bounds };
}

const trailer = fitted(TRAILER.id);
const tractor = fitted(tractorId);

it('raises both feet into their sleeves only on the coupled trailer', () => {
  const g = trailer.mesh.geometry;
  expect(g.index).toBe(parked.index);
  for (const key of ['slot', 'color']) expect(g.getAttribute(key)).toBe(parked.getAttribute(key));
  expect(parked.getAttribute('position').array).toEqual(original);
  const feet = Array.from(parked.getAttribute('slot').array, (s, i) => s === 32 ? original[3 * i + 1] : Infinity);
  expect(Math.min(...feet)).toBe(0);
  for (const sign of [-1, 1]) {
    const pad = trailer.bounds(p => p.slot === 32 && p.x * sign > 0);
    const leg = trailer.bounds(p => p.slot === 15 && Math.abs(p.x * sign - 0.855) < 0.001);
    const sleeve = trailer.bounds(p => p.slot === 15 && Math.abs(p.x * sign - 0.83) < 0.001);
    expect(pad.min.y).toBeCloseTo(0.44, 3);
    expect(pad.max.z - pad.min.z).toBeCloseTo(pad.max.x - pad.min.x, 3);
    expect(sleeve.min.y - pad.max.y).toBeCloseTo(0.04, 3);
    expect(leg.min.y).toBeCloseTo(pad.max.y - 0.01, 3);
    expect(leg.max.y).toBeCloseTo(1.19, 3);
  }
});

it('keeps the tandem wheels round and on the road, clear of the mud flaps and rear guard', () => {
  const all = trailer.bounds(() => true);
  expect(all.max.z - all.min.z).toBeCloseTo(TRAILER.length, 4);
  const ground = trailer.points.filter(p => p.y < 0.01);
  expect(ground).toHaveLength(32);
  expect(Math.min(...ground.map(p => p.z))).toBeCloseTo(-0.42 * truck.length, 3);
  // Every point on each faceted tread lies on the original 550 mm circle.
  for (const z of [-5.5, -4.25]) {
    const tracks = new Set(ground.filter(p => Math.abs(p.z - z) < 0.2).map(p => p.x));
    expect(tracks.size).toBe(8);
    for (const x of tracks) {
      const ring = trailer.points.filter(p => p.slot === 34 && p.x === x && Math.abs(p.z - z) < 0.6);
      expect(ring).toHaveLength(10);
      for (const p of ring) expect(Math.hypot(p.y - 0.523, p.z - z)).toBeCloseTo(0.55, 3);
    }
  }
  const flaps = trailer.bounds(p => p.slot === 34 && Math.abs(Math.abs(p.x) - 0.67) < 0.001);
  const braces = trailer.bounds(p => p.slot === 15 && Math.abs(Math.abs(p.x) - 0.77) < 0.001);
  expect(flaps.min.z - braces.max.z).toBeGreaterThan(0.05);
  expect(-5.5 - 0.55 - flaps.max.z).toBeGreaterThan(0.1);
});

it('centres the kingpin in the tractor jaws and bears on the fifth wheel without crossing it', () => {
  const jaws = tractor.bounds(p => p.slot === 26 && Math.abs(Math.abs(p.x) - 0.055) < 0.001);
  const pin = trailer.bounds(p => p.slot === 25 && Math.abs(p.x) < 0.05 && p.z > 0);
  expect(pin.getCenter(new THREE.Vector3()).z).toBeCloseTo(jaws.getCenter(new THREE.Vector3()).z, 3);
  expect(pin.max.z - pin.min.z).toBeCloseTo(pin.max.x - pin.min.x, 3);
  expect(pin.min.x).toBeGreaterThan(jaws.min.x);
  expect(pin.max.x).toBeLessThan(jaws.max.x);
  expect(pin.min.y).toBeLessThan(jaws.min.y);
  expect(pin.max.y).toBeGreaterThan(jaws.max.y);
  // Opposed rays hit the top of the saddle and underside of the trailer at the same XZ.
  for (const x of [-0.12, 0.12]) for (const z of [1.3, 1.5, 1.68]) {
    const above = new THREE.Raycaster(new THREE.Vector3(x, 3, z), new THREE.Vector3(0, -1, 0));
    const below = new THREE.Raycaster(new THREE.Vector3(x, 0, z), new THREE.Vector3(0, 1, 0));
    const top = above.intersectObject(tractor.mesh, false)[0].point.y;
    const underside = below.intersectObject(trailer.mesh, false)[0].point.y;
    expect(top).toBeCloseTo(1.2, 3);
    expect(underside - top).toBeCloseTo(z < 1.6 ? 0 : 0.002, 3);
  }
});
