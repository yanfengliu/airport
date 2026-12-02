// What is drawn in the car parks is what was laid out: every parked car once, as its own model
// within reach of the camera and as a light shape beyond it, each at the size the layout gave it
// room for, on the ground it stands on, between the lines painted for it. A car drawn at its
// model's own chunkier size, or twice, or not at all, shows as cars touching, flickering or missing.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VEHICLE_MODELS } from '../src/render/dynamic/vehicle-layer.ts';
import { OPENED } from '../src/render/static/common.ts';
import { MODEL_REACH, ParkedCars } from '../src/render/static/parked-cars.ts';
import type { PolygonData } from '../src/shared/layout.ts';
import { PARKED_MODELS, layOutStalls, parkedCars, stallLines, type ParkedCar, type ParkingLot } from '../src/shared/parking.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const models = loadModelsFromDisk(PARKED_MODELS.map((m) => m.id));

/** A plain lot `long` m by 120 m, nearly full, on the ground or `h` up. */
function lot(h = 0, long = 200): ParkingLot {
  const poly: PolygonData = { outer: [0, 0, long, 0, long, 120, 0, 120] };
  return { surface: 1, poly, stalls: layOutStalls(poly), doors: [0, 0], h, full: [0.9, 0.9] };
}

/** A camera at a place, looking at a point on the ground (layout coordinates: x east, y north, h up). */
function cameraAt(x: number, y: number, h: number, lookX: number, lookY: number, lookH = 0): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 2, 60_000);
  camera.position.set(x, h, -y);
  camera.lookAt(lookX, lookH, -lookY);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

const pool = (parked: ParkedCars, id: string): THREE.InstancedMesh => parked.group.children.find((m) => m.name === `parked-${id}`) as THREE.InstancedMesh;

/** Things by where they are, found again within a centimetre (what is drawn is kept to seven figures, not sixteen). */
class Places<T> {
  size = 0;
  private readonly cells = new Map<string, { x: number; y: number; item: T }[]>();

  add(x: number, y: number, item: T): void {
    const cell = `${Math.floor(x)},${Math.floor(y)}`;
    const list = this.cells.get(cell);
    if (list) list.push({ x, y, item });
    else this.cells.set(cell, [{ x, y, item }]);
    this.size += 1;
  }

  /** Everything within a centimetre of a place. */
  at(x: number, y: number): T[] {
    const found: T[] = [];
    for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i += 1) {
      for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j += 1) {
        for (const one of this.cells.get(`${i},${j}`) ?? []) if (Math.hypot(one.x - x, one.y - y) < 0.01) found.push(one.item);
      }
    }
    return found;
  }
}

/** Every car drawn as a model, by where its instance puts the middle of its model's box. */
function modelled(parked: ParkedCars): Places<{ sort: number; matrix: THREE.Matrix4 }> {
  const out = new Places<{ sort: number; matrix: THREE.Matrix4 }>();
  PARKED_MODELS.forEach((sort, index) => {
    const mesh = pool(parked, sort.id);
    const box = models.get(sort.id)!.info.box;
    for (let i = 0; i < mesh.count; i += 1) {
      const matrix = new THREE.Matrix4();
      mesh.getMatrixAt(i, matrix);
      const middle = new THREE.Vector3(box[0] + box[3] / 2, 0, box[2] + box[5] / 2).applyMatrix4(matrix);
      out.add(middle.x, -middle.z, { sort: index, matrix });
    }
  });
  return out;
}

const key = (car: ParkedCar): string => `${car.x.toFixed(2)},${car.y.toFixed(2)}`;

describe('the models of parked cars', () => {
  it('are the traffic\'s, each brought to a real car\'s size without bending it out of shape', () => {
    const painted = new Map(Object.values(VEHICLE_MODELS).flatMap((list) => list.map((m) => [m.id, m.paint] as const)));
    for (const sort of PARKED_MODELS) {
      expect(models.has(sort.id), sort.id).toBe(true);
      expect(painted.get(sort.id)?.length, `${sort.id} takes paint`).toBeGreaterThan(0);
      const [, , , wide, high, long] = models.get(sort.id)!.info.box;
      const scale = [sort.width / wide, sort.height / high, sort.length / long];
      // Polyfork draws them chunky: brought down to size by up to a fifth, and no axis more than a fifth from another.
      for (const k of scale) {
        expect(k, sort.id).toBeGreaterThan(0.8);
        expect(k, sort.id).toBeLessThan(1.1);
      }
      expect(Math.max(...scale) / Math.min(...scale), `${sort.id} out of shape`).toBeLessThan(1.2);
      // And a size a car of its kind has: under 5.2 m long, about 1.8 to 2.05 m wide with its mirrors.
      expect(sort.length, sort.id).toBeGreaterThan(3.8);
      expect(sort.length, sort.id).toBeLessThan(5.2);
      expect(sort.width, sort.id).toBeGreaterThan(1.75);
      expect(sort.width, sort.id).toBeLessThanOrEqual(2.05);
    }
  });
});

describe('parked cars drawn', () => {
  const ground = lot();
  const cars = parkedCars([ground]);

  it('are each drawn once: its model within reach of the camera and on screen, a light shape otherwise', () => {
    // A lot longer than the models reach, seen from over its middle.
    const ground = lot(0, 460);
    const cars = parkedCars([ground]);
    const parked = new ParkedCars([ground], cars, models);
    expect(parked.count).toBe(cars.length);
    // The light shapes: one for every car, at its place, of its size, facing its way.
    const far = parked.group.children.filter((m) => m.name.startsWith('parked-far-')) as THREE.InstancedMesh[];
    expect(far.reduce((sum, m) => sum + m.count, 0)).toBe(cars.length);
    const shapes = new Places<THREE.Matrix4>();
    for (const mesh of far) {
      for (let i = 0; i < mesh.count; i += 1) {
        const matrix = new THREE.Matrix4();
        mesh.getMatrixAt(i, matrix);
        shapes.add(matrix.elements[12], -matrix.elements[14], matrix);
      }
    }
    const wrong: string[] = [];
    for (const car of cars) {
      const [matrix, ...more] = shapes.at(car.x, car.y);
      if (!matrix || more.length) {
        wrong.push(`${1 + more.length} light shapes at ${key(car)}`);
        continue;
      }
      const sort = PARKED_MODELS[car.model];
      const along = new THREE.Vector3(1, 0, 0).transformDirection(matrix);
      const size = new THREE.Vector3().setFromMatrixScale(matrix);
      if (Math.abs(along.x - Math.cos(car.heading)) > 1e-5 || Math.abs(-along.z - Math.sin(car.heading)) > 1e-5) wrong.push(`light shape at ${key(car)} faces the wrong way`);
      if (Math.abs(size.x - sort.length) > 1e-5 || Math.abs(size.y - sort.height) > 1e-5 || Math.abs(size.z - sort.width) > 1e-5) wrong.push(`light shape at ${key(car)} is ${size.x.toFixed(2)} by ${size.z.toFixed(2)}`);
      // Just clear of the ground, so that the ground cover does not show through it.
      if (Math.abs(matrix.elements[13] - 0.03) > 1e-5) wrong.push(`light shape at ${key(car)} is ${matrix.elements[13].toFixed(3)} m up`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);

    // From 70 m up, a third of the way along, looking on along it: cars in reach and on screen, others in reach behind, the far end beyond.
    const camera = cameraAt(150, 60, 70, 260, 60);
    parked.update(camera);
    expect(parked.reach).toBeCloseTo(MODEL_REACH, 6);
    // What a light shape is left out for is a model: the two overlap by a step and no more.
    expect(parked.hiddenWithin).toBeLessThan(parked.reach);
    expect(parked.hiddenWithin).toBeGreaterThan(parked.reach - 0.5);
    const drawn = modelled(parked);
    expect(drawn.size).toBe(parked.modelled);
    const eye = camera.position;
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let near = 0;
    let onScreen = 0;
    let asModels = 0;
    for (const car of cars) {
      const away = Math.hypot(car.x - eye.x, car.y + eye.z, eye.y);
      const seen = frustum.containsPoint(new THREE.Vector3(car.x, 0.5, -car.y));
      const [model, ...more] = drawn.at(car.x, car.y);
      if (more.length) wrong.push(`${key(car)} is drawn as ${1 + more.length} models`);
      if (model) asModels += 1;
      if (model && model.sort !== car.model) wrong.push(`${key(car)} is drawn as another sort of car`);
      if (away < MODEL_REACH - 1) near += 1;
      if (away < MODEL_REACH - 1 && seen) {
        onScreen += 1;
        if (!model) wrong.push(`${key(car)}, ${away.toFixed(0)} m off and on screen, is not a model`);
      }
      if (away > MODEL_REACH + 1 && model) wrong.push(`${key(car)}, ${away.toFixed(0)} m off, is a model`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    // And no model stands where no car is.
    expect(asModels).toBe(parked.modelled);
    expect(onScreen).toBeGreaterThan(200);
    // Those behind the camera are not worked on, and the far end is out of reach.
    expect(parked.modelled).toBeLessThan(near - 200);
    expect(cars.length - near).toBeGreaterThan(100);
  });

  it('draw each model at its car\'s size, its middle on the car\'s, its wheels on the ground the car stands on', () => {
    for (const h of [0, 14.8]) {
      const raised = lot(h);
      const standing = parkedCars([raised]);
      const parked = new ParkedCars([raised], standing, models);
      parked.update(cameraAt(100, 60, h + 150, 100, 61, h));
      const drawn = modelled(parked);
      const seen = new Set<number>();
      const at = new THREE.Vector3();
      for (const car of standing) {
        const [model] = drawn.at(car.x, car.y);
        if (!model || seen.has(car.model)) continue;
        seen.add(car.model);
        const sort = PARKED_MODELS[car.model];
        const p = models.get(sort.id)!.geometry.getAttribute('position');
        const [c, s] = [Math.cos(car.heading), Math.sin(car.heading)];
        const ends = { back: Infinity, front: -Infinity, left: -Infinity, right: Infinity, bottom: Infinity, top: -Infinity };
        for (let i = 0; i < p.count; i += 1) {
          at.set(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(model.matrix);
          const [dx, dy] = [at.x - car.x, -at.z - car.y];
          const [along, across] = [dx * c + dy * s, -dx * s + dy * c];
          ends.back = Math.min(ends.back, along);
          ends.front = Math.max(ends.front, along);
          ends.left = Math.max(ends.left, across);
          ends.right = Math.min(ends.right, across);
          ends.bottom = Math.min(ends.bottom, at.y);
          ends.top = Math.max(ends.top, at.y);
        }
        expect(ends.front, `${sort.id} front`).toBeCloseTo(sort.length / 2, 2);
        expect(ends.back, `${sort.id} back`).toBeCloseTo(-sort.length / 2, 2);
        expect(ends.left - ends.right, `${sort.id} width`).toBeCloseTo(sort.width, 2);
        expect(Math.abs(ends.left + ends.right), `${sort.id} off its middle`).toBeLessThan(0.01);
        expect(ends.bottom, `${sort.id} on its ground`).toBeCloseTo(h, 2);
        expect(ends.top, `${sort.id} height`).toBeCloseTo(h + sort.height, 2);
      }
      // Every sort was looked at.
      expect(seen.size, `at ${h} m`).toBe(PARKED_MODELS.length);
    }
  });

  it('draw the nearest as models when more are in reach than it draws, and bring the reach in to them', () => {
    const parked = new ParkedCars([ground], cars, models, 60);
    const camera = cameraAt(100, 60, 80, 100, 61);
    parked.update(camera);
    expect(parked.modelled).toBeLessThanOrEqual(60);
    expect(parked.modelled).toBeGreaterThan(50);
    expect(parked.reach).toBeLessThan(MODEL_REACH - 50);
    expect(parked.hiddenWithin).toBeLessThan(parked.reach);
    expect(parked.hiddenWithin).toBeGreaterThan(parked.reach - 0.5);
    const drawn = modelled(parked);
    const wrong: string[] = [];
    for (const car of cars) {
      const away = Math.hypot(car.x - camera.position.x, car.y + camera.position.z, camera.position.y);
      // Straight down from over the middle, the nearest are all on screen.
      const model = drawn.at(car.x, car.y).length > 0;
      if (away < parked.reach - 0.5 && !model) wrong.push(`${key(car)}, ${away.toFixed(1)} m off, is not a model`);
      if (away > parked.reach + 0.5 && model) wrong.push(`${key(car)}, ${away.toFixed(1)} m off, is a model`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    // Too high for any car to be in reach: none is a model, and no light shape is left out.
    parked.update(cameraAt(100, 60, MODEL_REACH + 40, 100, 61));
    expect(parked.modelled).toBe(0);
    expect(parked.hiddenWithin).toBeLessThan(MODEL_REACH + 40);
  });

  it('are light shapes alone where the models are not to be had, and none is left out', () => {
    const parked = new ParkedCars([ground], cars);
    parked.update(cameraAt(100, 60, 80, 100, 61));
    expect(parked.modelled).toBe(0);
    expect(parked.hiddenWithin).toBe(0);
  });

  /** The lines painted for some lots: those on the ground, and those on a roof where any lot is one. */
  const lines = (lots: ParkingLot[]): { onGround: THREE.Mesh; onRoof: THREE.Mesh | undefined } => {
    const made = new ParkedCars(lots, [], models).group.children;
    return { onGround: made.find((m) => m.name === 'parking-lines') as THREE.Mesh, onRoof: made.find((m) => m.name === 'parking-lines-raised') as THREE.Mesh | undefined };
  };

  it('paint a lot\'s lines on its ground, and none on a deck that comes with its own', () => {
    const painted = lines([ground]).onGround.geometry.getAttribute('position');
    expect(painted.count).toBe(stallLines(ground).length);
    const up = lines([lot(21.4)]).onRoof!.geometry.getAttribute('position');
    expect(up.count).toBe(stallLines(lot(21.4)).length);
    for (let i = 0; i < up.count; i += 1) expect(up.getY(i)).toBeCloseTo(21.4, 6);
    expect(lines([{ ...ground, painted: true }]).onGround.geometry.getAttribute('position')?.count ?? 0).toBe(0);
  });

  it('leave the lines on the ground undrawn where the ground is opened over a cutting, and never those on a roof', () => {
    // What is marked as opened is the ground, whatever stands in front of it: a roof's lines are not the ground's.
    const { onGround, onRoof } = lines([ground, lot(21.4)]);
    const [low, high] = [onGround.geometry.getAttribute('position'), onRoof!.geometry.getAttribute('position')];
    expect(low.count).toBe(stallLines(ground).length);
    expect(high.count).toBe(stallLines(lot(21.4)).length);
    for (let i = 0; i < low.count; i += 1) expect(low.getY(i)).toBe(0);
    for (let i = 0; i < high.count; i += 1) expect(high.getY(i)).toBeCloseTo(21.4, 6);
    const [ofGround, ofRoof] = [onGround.material as THREE.Material, onRoof!.material as THREE.Material];
    expect([ofGround.stencilWrite, ofGround.stencilFunc, ofGround.stencilRef, ofGround.stencilWriteMask]).toEqual([true, THREE.NotEqualStencilFunc, OPENED, 0]);
    expect(ofRoof.stencilWrite).toBe(false);
    // Both fade out with distance, and are drawn as paint on what they lie on.
    expect(ofRoof.transparent && ofGround.transparent).toBe(true);
    expect(onRoof!.renderOrder).toBe(onGround.renderOrder);
    expect(lines([ground]).onRoof).toBeUndefined();
  });
});
