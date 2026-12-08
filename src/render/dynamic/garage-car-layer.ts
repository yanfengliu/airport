// Draws dynamic cars driving up/down the ramps, parking in open painted stalls, and backing out on
// SFO's terminal parking garage decks (`Domestic Garage`, `Garage A`, `Garage G`). Uses the exact
// same Polyfork car models, real-world scales, and paint slots as `ParkedCars` so parked dynamic
// cars match neighbouring static parked cars seamlessly, with smooth `alpha` interpolation and zero
// movement while paused.

import * as THREE from 'three';
import { PARKED_MODELS } from '../../shared/parking.ts';
import type { GarageCar } from '../../sim/terminal/garage-walk.ts';
import { LIGHT_COLOURS, type Lights } from '../lights.ts';
import { paintedMaterial, placement, type Models } from '../models/library.ts';
import { VEHICLE_MODELS } from './vehicle-layer.ts';

const PAINT_SLOTS = new Map(Object.values(VEHICLE_MODELS).flatMap((list) => list.map((m) => [m.id, m.paint] as const)));
const HEADLIGHT: readonly [number, number, number] = [1, 0.93, 0.78];
const INITIAL_CAPACITY = 64;

interface Pool {
  mesh: THREE.InstancedMesh;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  name: string;
  scale: [number, number, number];
  middle: [number, number, number];
}

function lerpAngle(from: number, to: number, alpha: number): number {
  let d = (to - from) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return from + d * alpha;
}

export class GarageCarLayer {
  readonly group = new THREE.Group();
  private readonly pools: Pool[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly colour = new THREE.Color();
  /** Skipped when camera is too far for garage cars to resolve cleanly. */
  maxDistance = 4500;

  constructor(models: Models = new Map()) {
    this.group.name = 'garage-cars';
    if (!PARKED_MODELS.every((m) => models.has(m.id))) return;
    for (const sort of PARKED_MODELS) {
      const model = models.get(sort.id)!;
      const [right, under, back, wide, high, long] = model.info.box;
      const scale: [number, number, number] = [sort.width / wide, sort.height / high, sort.length / long];
      const material = paintedMaterial(PAINT_SLOTS.get(sort.id) ?? []);
      const name = `garage-car-${sort.id}`;
      const mesh = this.makeMesh(model.geometry, material, INITIAL_CAPACITY, name);
      this.group.add(mesh);
      this.pools.push({
        mesh,
        geometry: model.geometry,
        material,
        name,
        scale,
        middle: [(right + wide / 2) * scale[0], under * scale[1], (back + long / 2) * scale[2]],
      });
    }
  }

  private makeMesh(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, name: string): THREE.InstancedMesh {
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

  private grow(pool: Pool, need: number): void {
    const old = pool.mesh;
    let next = old.instanceMatrix.count;
    while (next < need) next *= 2;
    const mesh = this.makeMesh(pool.geometry, pool.material, next, pool.name);
    mesh.count = old.count;
    mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    if (old.instanceColor && mesh.instanceColor) mesh.instanceColor.array.set(old.instanceColor.array);
    this.group.remove(old);
    old.dispose();
    this.group.add(mesh);
    pool.mesh = mesh;
  }

  update(cars: readonly GarageCar[], alpha: number, cameraDistance: number, lights: Lights | null = null): void {
    if (!this.pools.length) return;
    for (const pool of this.pools) pool.mesh.count = 0;
    if (cameraDistance <= this.maxDistance) {
      const a = Math.max(0, Math.min(1, alpha));
      for (const car of cars) {
        const pool = this.pools[car.model];
        if (!pool) continue;
        const at = pool.mesh.count;
        if (at >= pool.mesh.instanceMatrix.count) this.grow(pool, at + 1);
        const x = car.px + (car.x - car.px) * a;
        const y = car.py + (car.y - car.py) * a;
        const h = car.ph + (car.h - car.ph) * a;
        const heading = lerpAngle(car.pheading, car.heading, a);
        const pitch = car.ppitch + (car.pitch - car.ppitch) * a;
        const c = Math.cos(heading);
        const s = Math.sin(heading);
        const [left, up, ahead] = pool.middle;
        pool.mesh.setMatrixAt(
          at,
          placement(this.matrix, x - c * ahead + s * left, y - s * ahead - c * left, h - up, heading, pool.scale[0], pool.scale[1], pool.scale[2], -pitch),
        );
        pool.mesh.setColorAt(at, this.colour.set(car.colour));
        pool.mesh.count = at + 1;

        if (lights && car.state !== 'parked') {
          const sort = PARKED_MODELS[car.model];
          const front = sort.length / 2 + 0.35;
          const back = sort.length / 2 + 0.28;
          const side = 0.68;
          const nx = -s * side;
          const ny = c * side;
          lights.add(x + c * front + nx, y + s * front + ny, h + 0.65, HEADLIGHT, 1.5);
          lights.add(x + c * front - nx, y + s * front - ny, h + 0.65, HEADLIGHT, 1.5);
          lights.add(x - c * back + nx, y - s * back + ny, h + 0.72, LIGHT_COLOURS.RED, 1.0);
          lights.add(x - c * back - nx, y - s * back - ny, h + 0.72, LIGHT_COLOURS.RED, 1.0);
        }
      }
    }
    for (const pool of this.pools) {
      pool.mesh.instanceMatrix.needsUpdate = true;
      if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
    }
  }
}
