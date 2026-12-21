// The cars standing in the car parks, on the ground and on the roofs of the multi-storey ones, and
// the lines they stand between (src/shared/parking.ts, garage-decks.ts).
// There are tens of thousands of cars, so far off each is a light shape tinted with its paint, one
// shape stretched to each car's size and drawn in blocks of ground that are left out when off
// screen. Within MODEL_REACH of the camera, where a car is some 25 pixels long or more, each is its
// own model: the ones the traffic is drawn with, brought to the size a real car of its sort is.
// They never move, so nothing is worked out again until the camera does.

import * as THREE from 'three';
import { LINE_WIDTH, PARKED_MODELS, stallLines, type ParkedCar, type ParkingLot } from '../../shared/parking.ts';
import { MeshBuilder, box, ribbon, shade, type RGB } from '../builder.ts';
import { VEHICLE_MODELS } from '../dynamic/vehicle-layer.ts';
import { paintedMaterial, placement, type Models } from '../models/library.ts';
import { ORDER, PALETTE, decalMaterial, decalMesh, ofTheGround } from './common.ts';

/** Metres across a block of ground whose cars are drawn together. */
const BLOCK = 320;
/** A car is drawn as its model within this distance of the camera, metres. */
export const MODEL_REACH = 240;
/** The most cars drawn as models at once: with more than these in reach, the nearest are. */
export const MODELS_MOST = 1800;
/** A car this far off screen can still throw its shadow onto it, metres. */
const SHADOW_REACH = 8;
/** Metres over which a car is both a light shape and a model, so that none at the edge between them is left out. */
const OVERLAP = 0.3;
/** Height of the light shapes over the lot's ground, metres: clear of the ground cover they are drawn on. */
const LIFT = 0.03;
/** The lines fade out between these distances from the camera, metres: further off a line is too thin to draw steadily. */
const LINES_FADE: readonly [number, number] = [300, 520];

const PAINT: RGB = [1, 1, 1];
const GLASS: RGB = [0.1, 0.12, 0.15];
const UNDER: RGB = [0.05, 0.05, 0.06];

/** The colour slots of each model that take a car's paint, as the traffic paints them. */
const PAINT_SLOTS = new Map(Object.values(VEHICLE_MODELS).flatMap((list) => list.map((m) => [m.id, m.paint] as const)));

/**
 * A car far off, one metre long, wide and high, to be stretched to each car's size: the dark under
 * it (its tyres and its own shade), its body, and a cabin of glass with the roof in its paint.
 */
function farShape(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  box(b, 0, 0, 0, 0.16, 0.47, 0.44, 0, UNDER, UNDER);
  box(b, 0, 0, 0.16, 0.6, 0.5, 0.5, 0, PAINT, PAINT);
  box(b, -0.06, 0, 0.6, 1, 0.27, 0.43, 0, GLASS, PAINT);
  return b.build();
}

/**
 * The stall lines of every lot that does not come with its own, as paint on its ground that fades
 * out with distance: those on the ground, and those on a roof. The ones on the ground are the
 * ground's, not drawn where it is opened over a road in a cutting; the ones on a roof are not,
 * since what is marked as opened is the ground, whatever stands in front of it.
 */
function parkingLines(lots: readonly ParkingLot[]) {
  const ground = new MeshBuilder();
  const raised = new MeshBuilder();
  const paint = shade(PALETTE.paintWhite, 0.92);
  for (const lot of lots) {
    if (lot.painted) continue;
    const segments = stallLines(lot);
    for (let i = 0; i < segments.length; i += 4) ribbon(lot.h ? raised : ground, segments.slice(i, i + 4), 2, LINE_WIDTH, paint, { lift: lot.h ?? 0 });
  }
  return { ground, raised };
}

function carBlocks(cars: readonly ParkedCar[], shape: THREE.BufferGeometry) {
  if (!shape.boundingSphere) shape.computeBoundingSphere();
  const matrix = new THREE.Matrix4();
  const colour = new THREE.Color();
  const one = new THREE.Sphere();
  const byBlock = new Map<string, number[]>();
  cars.forEach((car, index) => {
    const key = `${Math.floor(car.x / BLOCK)},${Math.floor(car.y / BLOCK)}`;
    const list = byBlock.get(key);
    if (list) list.push(index);
    else byBlock.set(key, [index]);
  });
  return Array.from(byBlock, ([key, list]) => {
    const matrices = new Float32Array(list.length * 16);
    const colors = new Float32Array(list.length * 3);
    const sphere = new THREE.Sphere();
    list.forEach((index, at) => {
      const car = cars[index];
      const { length, width, height } = PARKED_MODELS[car.model];
      const c = Math.cos(car.heading);
      const s = Math.sin(car.heading);
      // Turned to its heading (forward +X turns towards -Z), stretched to its size, set on the ground.
      matrix.set(c * length, 0, s * width, car.x, 0, height, 0, car.h + LIFT, -s * length, 0, c * width, -car.y, 0, 0, 0, 1).toArray(matrices, at * 16);
      colour.set(car.colour).toArray(colors, at * 3);
      // Use the rounded GPU transform, just as InstancedMesh.computeBoundingSphere does.
      sphere.union(one.copy(shape.boundingSphere!).applyMatrix4(matrix.fromArray(matrices, at * 16)));
    });
    return { key, list, matrices, colors, center: sphere.center.toArray(), radius: sphere.radius };
  });
}

/** Keep the full positions for near models, and the exact far transforms for each block. */
export function parkingPlan(lots: readonly ParkingLot[], cars: readonly ParkedCar[], shape = farShape()) {
  return { ...parkingLines(lots), blocks: carBlocks(cars, shape) };
}

function paintLines({ ground, raised }: ReturnType<typeof parkingLines>): THREE.Mesh[] {
  const fading = (material: THREE.Material): THREE.Material => {
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vAway;').replace('#include <project_vertex>', '#include <project_vertex>\nvAway = -mvPosition.z;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vAway;')
        .replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.a *= 1.0 - smoothstep(${LINES_FADE[0].toFixed(1)}, ${LINES_FADE[1].toFixed(1)}, vAway);`);
    };
    material.customProgramCacheKey = () => 'parking-lines-fade';
    return material;
  };
  const meshes = [decalMesh(ground, ORDER.paint, fading(ofTheGround(decalMaterial({ transparent: true }))), 'parking-lines')];
  if (raised.vertexCount) meshes.push(decalMesh(raised, ORDER.paint, fading(decalMaterial({ transparent: true })), 'parking-lines-raised'));
  return meshes;
}

interface Block {
  /** Which cars, as places in the list. */
  cars: number[];
  /** A ball round all of them. */
  sphere: THREE.Sphere;
}

/**
 * One of the models as drawn: its instances, the scale that brings it to its size, and where the
 * middle of its underside is from its origin then (to its left, up, ahead), which is not quite at
 * the origin in every model.
 */
interface Pool {
  mesh: THREE.InstancedMesh;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  name: string;
  scale: [number, number, number];
  middle: [number, number, number];
}

export class ParkedCars {
  readonly group = new THREE.Group();
  readonly count: number;
  /** After the last update: how many cars are drawn as models, and within what distance of the camera. */
  modelled = 0;
  reach = 0;
  private readonly cars: readonly ParkedCar[];
  private readonly most: number;
  private readonly blocks: Block[] = [];
  private readonly pools: Pool[] = [];
  /** The light shape of a car nearer the camera than this is not drawn: its model is. */
  private readonly hidden = { value: 0 };
  private readonly near: Int32Array;
  private readonly away: Float32Array;
  private readonly seen = new THREE.Matrix4();
  private readonly view = new THREE.Matrix4();
  private readonly frustum = new THREE.Frustum();
  private readonly eye = new THREE.Vector3();
  private readonly ball = new THREE.Sphere(new THREE.Vector3(), SHADOW_REACH);
  private readonly matrix = new THREE.Matrix4();
  private readonly colour = new THREE.Color();

  /** `most` is the most cars drawn as models at once. */
  constructor(lots: readonly ParkingLot[] | ReturnType<typeof parkingPlan>, cars: readonly ParkedCar[], models: Models = new Map(), most = MODELS_MOST) {
    this.group.name = 'parked-cars';
    this.cars = cars;
    this.most = most;
    this.count = cars.length;
    this.near = new Int32Array(cars.length);
    this.away = new Float32Array(cars.length);
    const shape = farShape();
    const parking = 'blocks' in lots ? lots : parkingPlan(lots, cars, shape);
    this.group.add(...paintLines(parking));

    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.25, envMapIntensity: 0.8 });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.modelReach = this.hidden;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float modelReach;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n#ifdef USE_INSTANCING\nif (distance(instanceMatrix[3].xyz, cameraPosition) < modelReach) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);\n#endif');
    };
    material.customProgramCacheKey = () => 'parked-far';
    for (const { key, list, matrices, colors, center, radius } of parking.blocks) {
      const mesh = new THREE.InstancedMesh(shape, material, 0);
      mesh.count = list.length;
      mesh.instanceMatrix = new THREE.InstancedBufferAttribute(matrices, 16);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(center), radius);
      mesh.name = `parked-far-${key}`;
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.group.add(mesh);
      this.blocks.push({ cars: list, sphere: mesh.boundingSphere });
    }

    // A model of every sort, or none: a car park drawn half in models would show which were missing.
    if (!PARKED_MODELS.every((m) => models.has(m.id))) return;
    const initialPool = Math.max(1, Math.min(most, 64));
    for (const sort of PARKED_MODELS) {
      const model = models.get(sort.id)!;
      const [right, under, back, wide, high, long] = model.info.box;
      const scale: [number, number, number] = [sort.width / wide, sort.height / high, sort.length / long];
      const material = paintedMaterial(PAINT_SLOTS.get(sort.id) ?? []);
      const name = `parked-${sort.id}`;
      const mesh = this.makePoolMesh(model.geometry, material, initialPool, name);
      this.group.add(mesh);
      this.pools.push({ mesh, geometry: model.geometry, material, name, scale, middle: [(right + wide / 2) * scale[0], under * scale[1], (back + long / 2) * scale[2]] });
    }
  }

  private makePoolMesh(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, name: string): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.count = 0;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, this.colour.set(0xffffff));
    mesh.name = name;
    return mesh;
  }

  private growPool(pool: Pool, need: number): void {
    const old = pool.mesh;
    let next = old.instanceMatrix.count;
    while (next < need) next = Math.min(Math.max(1, this.most), next * 2);
    const mesh = this.makePoolMesh(pool.geometry, pool.material, next, pool.name);
    mesh.count = old.count;
    mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    if (old.instanceColor && mesh.instanceColor) mesh.instanceColor.array.set(old.instanceColor.array);
    this.group.remove(old);
    old.dispose();
    this.group.add(mesh);
    pool.mesh = mesh;
  }

  /** The distance from the camera within which a car's light shape is left out, for its model. */
  get hiddenWithin(): number {
    return this.hidden.value;
  }

  /** Draw the cars near `camera` as models and the rest as light shapes. Does nothing while the camera stays as it was. */
  update(camera: THREE.PerspectiveCamera): void {
    if (!this.pools.length) return;
    camera.updateMatrixWorld();
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.view.equals(this.seen)) return;
    this.seen.copy(this.view);
    this.frustum.setFromProjectionMatrix(this.view);
    const eye = this.eye.setFromMatrixPosition(camera.matrixWorld);
    const { near, away } = this;
    let found = 0;
    for (const block of this.blocks) {
      if (eye.distanceTo(block.sphere.center) > MODEL_REACH + block.sphere.radius || !this.frustum.intersectsSphere(block.sphere)) continue;
      for (const index of block.cars) {
        const car = this.cars[index];
        // From the camera to where its light shape is drawn from: what the shader measures too.
        const d2 = (car.x - eye.x) ** 2 + (car.y + eye.z) ** 2 + (car.h + LIFT - eye.y) ** 2;
        if (d2 >= MODEL_REACH * MODEL_REACH) continue;
        this.ball.center.set(car.x, car.h + 1, -car.y);
        if (!this.frustum.intersectsSphere(this.ball)) continue;
        near[found] = index;
        away[found] = d2;
        found += 1;
      }
    }
    // With more in reach than are drawn as models, the nearest are, and the reach comes in to them.
    let limit = MODEL_REACH * MODEL_REACH;
    if (found > this.most) limit = away.slice(0, found).sort()[this.most];
    for (const pool of this.pools) pool.mesh.count = 0;
    let modelled = 0;
    for (let i = 0; i < found; i += 1) {
      if (away[i] >= limit) continue;
      const car = this.cars[near[i]];
      const pool = this.pools[car.model];
      const at = pool.mesh.count;
      if (at >= pool.mesh.instanceMatrix.count) this.growPool(pool, at + 1);
      // The model's middle on the car's, its underside on the car's ground: ahead is along the heading, left is to the left of it.
      const c = Math.cos(car.heading);
      const s = Math.sin(car.heading);
      const [left, up, ahead] = pool.middle;
      pool.mesh.setMatrixAt(at, placement(this.matrix, car.x - c * ahead + s * left, car.y - s * ahead - c * left, car.h - up, car.heading, pool.scale[0], pool.scale[1], pool.scale[2]));
      pool.mesh.setColorAt(at, this.colour.set(car.colour));
      pool.mesh.count = at + 1;
      modelled += 1;
    }
    for (const pool of this.pools) {
      pool.mesh.instanceMatrix.needsUpdate = true;
      if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
    }
    this.modelled = modelled;
    this.reach = Math.sqrt(limit);
    this.hidden.value = Math.max(0, this.reach - OVERLAP);
  }
}
