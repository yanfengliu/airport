// Check the tyres as drawn against the triangles of the road as drawn. In particular a road whose
// ends straddle the deck threshold has a *partial* lift in the middle, even below the threshold.
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoadContact } from '../src/render/dynamic/road-contact.ts';
import { TRAILER, VEHICLE_MODELS, VehicleLayer } from '../src/render/dynamic/vehicle-layer.ts';
import { Lights } from '../src/render/lights.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import type { Roads } from '../src/shared/layout.ts';
import type { VehicleKind } from '../src/sim/roads/traffic.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { enter, roadsOf, scene } from './helpers/small-roads.ts';

const models = loadModelsFromDisk([...Object.values(VEHICLE_MODELS).flatMap((list) => list.map((m) => m.id)), TRAILER.id]);
afterEach(() => vi.unstubAllGlobals());

function pavement(roads: Roads): THREE.Mesh[] {
  standInCanvases();
  const meshes = buildRoads(roads).children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh && !!m.geometry.getAttribute('roadOffset'));
  expect(meshes.length).toBeGreaterThan(0);
  return meshes;
}

/** The largest vertical error among the bottom vertices at all wheels, after instancing. */
function error(mesh: THREE.InstancedMesh, roads: THREE.Mesh[]): number {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(0, matrix);
  const p = mesh.geometry.getAttribute('position');
  const wheel = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, -1, 0);
  let worst = -Infinity;
  for (let i = 0; i < p.count; i += 1) {
    if (p.getY(i) > 0.005) continue;
    wheel.fromBufferAttribute(p, i).applyMatrix4(matrix);
    ray.ray.origin.copy(wheel).y += 1;
    const hit = ray.intersectObjects(roads, false)[0];
    if (!hit) throw new Error(`No paving below ${mesh.name} at ${wheel.toArray()}`);
    worst = Math.max(worst, Math.abs(wheel.y - hit.point.y));
  }
  expect(worst, `${mesh.name} has tyre vertices`).toBeGreaterThanOrEqual(0);
  return worst;
}

describe('the road fleet on the running surface', () => {
  it.each([[0, 0], [8, 8], [2, 14], [14, 2], [0, 1.2]])('keeps every near and far model on a 200 m road from %i to %f m', (a, b) => {
    const ways = [{ pts: [[-60, -80, a], [60, 80, b]], back: 0 }];
    const roads = roadsOf(ways, 10);
    const surfaces = pavement(roads);
    const layer = new VehicleLayer(models, roads);
    for (const kind of Object.keys(VEHICLE_MODELS) as VehicleKind[]) {
      const on = scene(ways, 10);
      const v = enter(on, kind, [0]);
      v.s = v.ps = 100 + v.length / 2;
      VEHICLE_MODELS[kind].forEach(({ id }, i) => {
        v.id = i;
        // With the camera looking directly at the vehicle, cross the model distance limit.
        for (const distance of [2200, 2201]) {
          layer.update([v], on.poser.pose.bind(on.poser), 1, distance);
          const drawn = layer.group.children.filter((m): m is THREE.InstancedMesh => m instanceof THREE.InstancedMesh && m.count > 0);
          const expected = distance > 2200 ? [kind] : kind === 'truck' ? [id, TRAILER.id] : [id];
          expect(drawn.map((m) => m.name)).toEqual(expected.map((name) => `vehicles-${name}`));
          for (const mesh of drawn) expect(error(mesh, surfaces), mesh.name).toBeLessThan(0.006);
        }
      });
    }
  });

  it('puts traffic on each level of a crossing and keeps its lamps on the same incline', () => {
    const on = scene([
      { pts: [[-100, 0, 2], [100, 0, 14]], back: 0, bridge: true },
      { pts: [[0, -100], [0, 100]], back: 0 },
    ], 10);
    const surfaces = pavement(on.roads);
    const layer = new VehicleLayer(models, on.roads);
    const { airfield, land } = loadLayoutFromDisk();
    const lamps = new Lights(airfield, on.roads, land);
    const lights = lamps.group.getObjectByName('moving-lights') as THREE.Points;
    for (const way of [0, 1]) {
      const v = enter(on, 'bus', [way]);
      v.s = v.ps = 100 + v.length / 2;
      for (const distance of [200, 2500]) {
        lamps.begin();
        layer.update([v], on.poser.pose.bind(on.poser), 1, distance, lamps);
        lamps.end(0, 1, 1080, 40, 0);
        const mesh = layer.group.getObjectByName(`vehicles-${distance === 200 ? VEHICLE_MODELS.bus[0].id : 'bus'}`) as THREE.InstancedMesh;
        expect(mesh.count).toBe(1);
        expect(error(mesh, surfaces)).toBeLessThan(0.006);
        const p = lights.geometry.getAttribute('position');
        expect(lights.geometry.drawRange.count).toBe(4);
        for (let i = 0; i < 4; i += 1) {
          const normalHeight = way === 0 ? (p.getY(i) - 8.12 - p.getX(i) * 0.06) / Math.hypot(1, 0.06) : p.getY(i);
          // Heights measured at the face of the scaled bus. The distant
          // bus has a lower window band so its tail lamps sit just below it.
          const heights = distance === 200 ? [1.28727115, 1.57089581] : [1.29, 1.30];
          expect(normalHeight).toBeCloseTo(heights[i < 2 ? 0 : 1], 5);
        }
      }
    }
  });

  it('eases over a change of slope and crosses the lift threshold without a vertical step', () => {
    const on = roadsOf([{ pts: [[-20, 0], [0, 0], [20, 0, 1.2]], back: 0 }], 10);
    const contact = new RoadContact(on);
    let lastHeight = 0, lastPitch = 0;
    for (let i = -200; i <= 1200; i += 1) {
      const x = i / 100;
      contact.fit(x, 0, Math.max(0, x * 0.06), 1, 0, 1.5);
      expect(Math.abs(contact.height - lastHeight)).toBeLessThan(0.001);
      expect(Math.abs(contact.pitch - lastPitch)).toBeLessThan(0.001);
      lastHeight = contact.height;
      lastPitch = contact.pitch;
    }
    expect(lastHeight).toBeCloseTo(12 * 0.066, 6);
    expect(lastPitch).toBeCloseTo(Math.atan(0.066), 6);
  });

  it('continues the current grade past a strip end without pitching onto the crossing road', () => {
    const on = roadsOf([
      { pts: [[-100, 0, 2], [0, 0, 8]], back: 0 },
      { pts: [[3, -100, 8.6], [3, 100, 8.6]], back: 0 },
    ], 10);
    const contact = new RoadContact(on);
    // One axle extends past the first strip and over a conflicting surface at the junction.
    contact.fit(-0.25, 0, 7.985, 1, 0, 1.5);
    expect(contact.height).toBeCloseTo(8.105, 6);
    expect(contact.pitch).toBeCloseTo(Math.atan(0.06), 6);
    // The same object serves the next car, on level ground away from any slope.
    contact.fit(3, 90, 8.6, 0, 1, 1.5);
    expect(contact.height).toBeCloseTo(8.72, 6);
    expect([contact.pitch, contact.cos, contact.sin]).toEqual([0, 1, 0]);
  });
});
