// Check the visible face of the scaled instance. A lamp on the bounding box can be half a
// metre ahead of the lens, or at the height of a trailer axle instead of the door sill.
import * as THREE from 'three';
import { afterAll, expect, it } from 'vitest';
import { TRAILER, VEHICLE_MODELS, VehicleLayer } from '../src/render/dynamic/vehicle-layer.ts';
import { Lights } from '../src/render/lights.ts';
import { vehicleLights } from '../src/render/models/vehicle-lights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { VEHICLE_LENGTH, type Vehicle, type VehicleKind } from '../src/sim/roads/traffic.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const kinds = Object.keys(VEHICLE_MODELS) as VehicleKind[];
const models = loadModelsFromDisk([...Object.values(VEHICLE_MODELS).flatMap(list => list.map(m => m.id)), TRAILER.id]);
const layer = new VehicleLayer(models);
const material = new THREE.MeshBasicMaterial();
afterAll(() => material.dispose());

// Independent readings from the front and rear elevations of each model at its in-game
// scale. The slot distinguishes a lamp from trim, and its centre distinguishes the low
// beam from a fog lamp or a marker made with the same colour.
type Reading = [slot: number, height: number, ...offsets: number[]];
const measured: Record<string, { front?: Reading; rear?: Reading }> = {
  'compact-hatchback-386417': { front: [3, 0.845, 0.673], rear: [5, 0.914, 0.808] },
  'town-car-56eeb6': { front: [5, 0.722, 0.538], rear: [8, 0.708, 0.483] },
  'hatchback-80s-e95554': { front: [5, 0.808, 0.655], rear: [10, 0.764, 0.606, 0.748] },
  'station-wagon-70s-11d67b': { front: [11, 0.688, 0.674], rear: [14, 0.643, 0.647] },
  'family-crossover-suv-42027f': { front: [5, 1.011, 0.795], rear: [7, 1.048, 0.813] },
  'pickup-truck-a34bf2': { front: [40, 0.832, 0.786], rear: [41, 0.543, 0.776] },
  'family-minivan-924de0': { front: [5, 0.804, 0.752], rear: [7, 0.925, 0.963] },
  'boxy-delivery-van-a3ceae': { front: [2, 0.504, 0.54], rear: [3, 0.522, 0.54] },
  'yellow-cab-8df4a0': { front: [6, 0.717, 0.669], rear: [7, 0.743, 0.478] },
  'campus-shuttle-bus-27dcaa': { front: [3, 0.731, 0.786], rear: [3, 0.675, 0.934] },
  'city-bus-49fd97': { front: [4, 1.287, 0.88], rear: [5, 1.571, 0.898] },
  'semi-tractor-e9455c': { front: [19, 1.34, 1.04] },
  'box-trailer-2743e6': { rear: [29, 1.55, 0.785, 0.935] },
};

/** The actual geometry and transform the model gets, including the shortened trailer. */
function body(id: string): THREE.Mesh {
  const instances = layer.group.getObjectByName('vehicles-' + id) as THREE.InstancedMesh;
  expect(instances.count, id).toBe(1);
  const mesh = new THREE.Mesh(instances.geometry, material);
  mesh.matrixAutoUpdate = false;
  instances.getMatrixAt(0, mesh.matrix);
  mesh.updateMatrixWorld(true);
  return mesh;
}

/** First surface seen from outside the body on the line through a proposed light. */
function surface(mesh: THREE.Mesh, point: THREE.Vector3, sign: number) {
  const ray = new THREE.Raycaster(new THREE.Vector3(20 * sign, point.y, point.z), new THREE.Vector3(-sign, 0, 0));
  const hit = ray.intersectObject(mesh, false)[0];
  expect(hit?.face).toBeDefined();
  return { gap: sign * (point.x - hit.point.x), vertex: hit.face!.a };
}

function show(kind: VehicleKind, id: number, distance: number): void {
  const v = { id, kind, length: VEHICLE_LENGTH[kind], colour: 0xffffff } as Vehicle;
  layer.update([v], (_, __, p) => Object.assign(p, { x: 0, y: 0, z: 0, heading: 0 }), 1, distance);
}

it('shows the two rear stop lamps in daylight, holds them in a queue and releases them for a parked pickup', () => {
  const { airfield, roads, land } = loadLayoutFromDisk();
  const lights = new Lights(airfield, roads, land, 8);
  const g = (lights.group.getObjectByName('moving-lights') as THREE.Points).geometry;
  const heading = -1.5;
  const draw = (speed: number, accel: number, day = true, curb = false) => {
    const v = { id: 0, kind: 'taxi', length: VEHICLE_LENGTH.taxi, colour: 0xffffff,
      pv: speed - CONFIG.dt * accel, v: speed, stoppedUntil: curb ? 120 : -1 } as Vehicle;
    lights.begin(day ? 0 : 1);
    layer.update([v], (_, __, p) => Object.assign(p, { x: 0, y: 0, z: 0, heading }), 1, 75, lights);
    lights.end(30, day ? 0 : 1, 1080, 42, 0);
    expect(lights.group.getObjectByName('fixed-lights')!.visible).toBe(!day);
    expect(lights.group.visible).toBe(g.drawRange.count > 0);
    return g.drawRange.count;
  };
  const aim = g.getAttribute('flash');
  const cab = (layer.group.getObjectByName('vehicles-yellow-cab-8df4a0') as THREE.InstancedMesh).geometry;
  const lenses = cab.getAttribute('lamps');
  expect(draw(10, -0.1)).toBe(0);
  expect(lenses.getY(0)).toBe(0);
  expect(draw(10, -1.5)).toBe(2);
  expect(lenses.getX(0)).toBe(0);
  expect(lenses.getY(0)).toBeGreaterThan(1);
  expect(aim.getY(0)).toBeCloseTo(heading + Math.PI, 5);
  expect(aim.getX(0)).toBe(-3);
  expect(draw(0, 0)).toBe(2);
  expect(draw(0, 0, true, true)).toBe(0);
  expect(draw(1.5, 1)).toBe(0);
  expect(draw(10, -0.1, false)).toBe(4);
  expect(lenses.getX(0)).toBe(1);
  expect(lenses.getY(0)).toBeGreaterThan(0);
  expect(lenses.getY(0)).toBeLessThan(0.5);
  expect(aim.getX(0)).toBe(-2);
  expect(aim.getY(0)).toBeCloseTo(heading, 5);
  const tail = g.getAttribute('colour').getX(2);
  const size = g.getAttribute('size').getX(2);
  expect(draw(8, -3, false)).toBe(4);
  expect(g.getAttribute('colour').getX(2)).toBeGreaterThan(2 * tail);
  expect(g.getAttribute('size').getX(2)).toBeGreaterThan(size);
});

it('lights the actual lens faces of every car, cab, van, bus, tractor and coupled trailer', () => {
  for (const kind of kinds) for (const [index, model] of VEHICLE_MODELS[kind].entries()) {
    show(kind, index, 100);
    for (const { id } of kind === 'truck' ? [model, TRAILER] : [model]) {
      const mesh = body(id);
      const lights = vehicleLights(id, mesh.geometry);
      expect(models.get(id)!.geometry.hasAttribute('lens')).toBe(false);
      const glass = mesh.geometry.getAttribute('lens');
      // No gradients into the fender, shared-colour exhaust, roof or wheels.
      const p = mesh.geometry.attributes.position, triangles = mesh.geometry.index!.array;
      let mixed = 0, outside = 0;
      for (let i = 0; i < triangles.length; i += 3) {
        const a = glass.getX(triangles[i]);
        if (a !== glass.getX(triangles[i + 1]) || a !== glass.getX(triangles[i + 2])) mixed++;
      }
      for (let i = 0; i < p.count; i++) if (glass.getX(i)) {
        const v = new THREE.Vector3().fromBufferAttribute(p, i);
        if (!(glass.getX(i) > 0 ? lights.front : lights.rear).some(l => l.distanceTo(v) < 0.35)) outside++;
      }
      expect({ mixed, outside }, id).toEqual({ mixed: 0, outside: 0 });
      expect(measured[id], id).toBeDefined();
      for (const end of ['front', 'rear'] as const) {
        const reading = measured[id][end];
        const points = lights[end];
        const label = id + ' ' + end;
        if (!reading) {
          expect(points, label).toHaveLength(0);
          continue;
        }
        const [slot, height, ...offsets] = reading;
        expect(points, label).toHaveLength(offsets.length * 2);
        for (const [i, p] of points.entries()) {
          const point = p.clone().applyMatrix4(mesh.matrix);
          const { gap, vertex } = surface(mesh, point, end === 'front' ? 1 : -1);
          expect(mesh.geometry.getAttribute('slot').getX(vertex), label).toBe(slot);
          expect(glass.getX(vertex), label).toBe(end === 'front' ? 1 : -1);
          expect(point.y, label).toBeCloseTo(height, 2);
          expect(point.z, label).toBeCloseTo((i % 2 ? 1 : -1) * offsets[Math.floor(i / 2)], 2);
          // The trailer is shortened along Z, and the tractor's lenses are slightly concave.
          expect(gap, label).toBeGreaterThan(0.006);
          expect(gap, label).toBeLessThan(0.025);
        }
      }
    }
  }
});

it('fits every distant pair to the vertical end panel below the glass', () => {
  for (const kind of kinds) {
    show(kind, 0, 2500);
    const mesh = body(kind);
    const lights = vehicleLights(kind, mesh.geometry);
    for (const end of ['front', 'rear'] as const) {
      const sign = end === 'front' ? 1 : -1;
      const points = lights[end];
      expect(points, kind).toHaveLength(2);
      for (const [i, point] of points.entries()) {
        const { gap, vertex } = surface(mesh, point, sign);
        expect(mesh.geometry.getAttribute('color').getX(vertex), kind).toBeGreaterThanOrEqual(0.5);
        expect(gap, kind).toBeCloseTo(0.012, 4);
        expect(point.x * sign, kind).toBeCloseTo(VEHICLE_LENGTH[kind] / 2 + 0.012, 4);
        expect(point.z * (i ? 1 : -1), kind).toBeGreaterThan(0.4);
        expect(point.z, kind).toBeCloseTo(-points[1 - i].z, 4);
        expect(point.y, kind).toBeCloseTo(points[1 - i].y, 4);
      }
    }
  }
});

it('emits the measured pairs from the moving instances after changing direction and level of detail', () => {
  const { airfield, roads, land } = loadLayoutFromDisk();
  const lights = new Lights(airfield, roads, land, 10);
  const g = (lights.group.getObjectByName('moving-lights') as THREE.Points).geometry;
  const p = g.getAttribute('position');
  for (const kind of kinds) for (const [index, model] of VEHICLE_MODELS[kind].entries()) {
    for (const distance of [100, 2500]) {
      const v = { id: index, kind, length: VEHICLE_LENGTH[kind], colour: 0xffffff } as Vehicle;
      lights.begin();
      layer.update([v], (_, __, pos) => Object.assign(pos, { x: 2, y: 5, z: 4, heading: -1.25 }), 1, distance, lights);
      lights.end(70, 1, 1080, 42, 0);
      let count = 0;
      for (const id of distance > 2000 ? [kind] : kind === 'truck' ? [model.id, TRAILER.id] : [model.id]) {
        const mesh = body(id), pairs = vehicleLights(id, mesh.geometry);
        for (const lamp of [...pairs.front, ...pairs.rear]) {
          const drawn = new THREE.Vector3().fromBufferAttribute(p, count++);
          expect(drawn.distanceTo(lamp.applyMatrix4(mesh.matrix)), id).toBeLessThan(0.00001);
        }
      }
      expect(g.drawRange.count).toBe(count);
    }
  }
});
