// Picking any aircraft, train, vehicle, person or baggage item under
// the pointer, and building simulation-grounded inspector cards with cross-entity links.

import * as THREE from 'three';
import { taxiSample } from '../render/dynamic/aircraft-motion.ts';
import type { AircraftLayer } from '../render/dynamic/aircraft-layer.ts';
import type { BaggageLogisticsLayer } from '../render/dynamic/baggage-logistics-layer.ts';
import type { CityLifeLayer } from '../render/dynamic/city-life-layer.ts';
import type { DrawnRampCrew, GseLayer } from '../render/dynamic/gse-layer.ts';
import type { PeopleLayer } from '../render/dynamic/people-layer.ts';
import type { TrainLayer } from '../render/dynamic/train-layer.ts';
import { formatClock } from '../shared/sun.ts';
import type { Aircraft } from '../sim/airside/aircraft.ts';
import { NOT_YET } from '../sim/airside/flights.ts';
import { secondsOfDay } from '../sim/behaviour/time/day.ts';
import { AIRCRAFT, AIRLINE_BY_CODE, DESTINATIONS } from '../sim/fleet.ts';
import { inWorld } from '../sim/terminal/cabin-inspect.ts';
import { carryOnKey, decodeCarryOnKey } from '../sim/terminal/inspect.ts';
import {
  floorHintForEntity,
  inspectGarageCar,
  inspectRoadVehicle,
  levelOfEntity,
  PATH_LIFT,
  plannedPathForEntity,
  trainCar,
  type EntityPlannedPath,
  type FloorLevelHint,
  type SimEntityRef,
} from '../sim/planned-path.ts';
import type { Pose } from '../sim/roads/pose.ts';
import type { Vehicle } from '../sim/roads/traffic.ts';
import type { Sim } from '../sim/sim.ts';
import { magneticBearing } from '../sim/weather.ts';
import type { InspectorInfo, InspectorLink, InspectorValue } from '../ui/inspector.ts';

export type SelectedEntity =
  | SimEntityRef
  | { kind: 'cityPerson'; id: number }
  | { kind: 'destination'; x: number; y: number; h: number; label: string; floorHint: FloorLevelHint; color: number; fromLabel: string };

export interface PickSources {
  aircraft: AircraftLayer;
  trains: TrainLayer;
  people: PeopleLayer;
  gse: GseLayer;
  baggageLogistics: BaggageLogisticsLayer;
  cityLife?: CityLifeLayer | null;
  interiors: {
    drawnBags(): { count: number; id: Float64Array; pos: Float32Array };
    positionOfBag(id: number): { x: number; y: number; h: number } | null;
  } | null;
  poseOf?: (v: Vehicle, share: number, out: Pose) => void;
  share?: number;
  /** Where a road vehicle is not drawn, and so not picked: as on a deck the Arrivals view leaves out. */
  vehicleHidden?: ((x: number, y: number, z: number) => boolean) | null;
}

function traveller(serial: number, member = 0): SelectedEntity {
  return member ? { kind: 'person', serial, member } : { kind: 'person', serial };
}

export function sameEntity(a: SelectedEntity | null, b: SelectedEntity | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'aircraft' && b.kind === 'aircraft') return a.id === b.id;
  if (a.kind === 'train' && b.kind === 'train') return a.id === b.id && a.car === b.car;
  if (a.kind === 'person' && b.kind === 'person') return a.serial === b.serial && (a.member ?? 0) === (b.member ?? 0);
  if (a.kind === 'bag' && b.kind === 'bag') return a.id === b.id;
  if (a.kind === 'rampCrew' && b.kind === 'rampCrew') return a.key === b.key;
  if (a.kind === 'baggageWorker' && b.kind === 'baggageWorker') return a.id === b.id;
  if (a.kind === 'vehicle' && b.kind === 'vehicle') return a.id === b.id;
  if (a.kind === 'garageCar' && b.kind === 'garageCar') return a.id === b.id;
  if (a.kind === 'cityPerson' && b.kind === 'cityPerson') return a.id === b.id;
  if (a.kind === 'destination' && b.kind === 'destination') return a.label === b.label && Math.hypot(a.x - b.x, a.y - b.y) < 1;
  return false;
}

const vehiclePoseScratch: Pose = { x: 0, y: 0, z: 0, heading: 0 };

/** How far from the pointer, in CSS pixels, a small aircraft's middle may be and still be picked. */
const PICK_RADIUS = 28;

const scratch = new THREE.Vector3();
const scratchTop = new THREE.Vector3();
const worldPt = new THREE.Vector3();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function projectWorld(camera: THREE.Camera, box: DOMRect, x: number, y: number, h: number, out: THREE.Vector3): { sx: number; sy: number; dist: number } | null {
  worldPt.set(x, h, -y);
  const dist = camera.position.distanceTo(worldPt);
  out.copy(worldPt).project(camera);
  if (out.z < -1 || out.z > 1) return null;
  return { sx: box.left + ((out.x + 1) / 2) * box.width, sy: box.top + ((1 - out.y) / 2) * box.height, dist };
}

/** Project any world coordinate `(x, y, h)` to CSS viewport coordinates. */
export function screenOfWorld(camera: THREE.Camera, canvas: HTMLCanvasElement, x: number, y: number, h: number): { x: number; y: number; onScreen: boolean } {
  const box = canvas.getBoundingClientRect();
  worldPt.set(x, h, -y).project(camera);
  return {
    x: box.left + ((worldPt.x + 1) / 2) * box.width,
    y: box.top + ((1 - worldPt.y) / 2) * box.height,
    onScreen: worldPt.z > -1 && worldPt.z < 1 && Math.abs(worldPt.x) < 1 && Math.abs(worldPt.y) < 1,
  };
}

/**
 * The aircraft under the pointer: whichever drawn aircraft the pointer is over, nose to tail and
 * wingtip to wingtip; failing that, one too small on screen to hit whose middle is within reach.
 * Null if none is.
 */
export function pickAircraft(sim: Sim, camera: THREE.Camera, canvas: HTMLCanvasElement, clientX: number, clientY: number, drawn: AircraftLayer): Aircraft | null {
  const box = canvas.getBoundingClientRect();
  pointer.set(((clientX - box.left) / box.width) * 2 - 1, -((clientY - box.top) / box.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = drawn.pick(raycaster);
  if (hit) {
    const a = sim.airside.byIdMap.get(hit.id);
    if (a && a.phase !== 'gone') return a;
  }
  let best: Aircraft | null = null;
  let bestDistance = PICK_RADIUS;
  for (const a of sim.airside.aircraft) {
    if (a.phase === 'gone') continue;
    if (!drawn.projectPoint(a, scratch.set(0, 2, 0), camera) || scratch.z < -1 || scratch.z > 1) continue;
    const x = box.left + ((scratch.x + 1) / 2) * box.width;
    const y = box.top + ((1 - scratch.y) / 2) * box.height;
    const d = Math.hypot(x - clientX, y - clientY);
    if (d < bestDistance) {
      bestDistance = d;
      best = a;
    }
  }
  return best;
}

/**
 * Pick the visible entity under `(clientX, clientY)`: baggage item, person (passenger, terminal
 * staff or outdoor ramp worker), vehicle, train or aircraft, resolved by camera depth and tight hitboxes.
 */
export function pickEntity(
  sim: Sim,
  camera: THREE.Camera,
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  sources: PickSources,
): SelectedEntity | null {
  const box = canvas.getBoundingClientRect();
  pointer.set(((clientX - box.left) / box.width) * 2 - 1, -((clientY - box.top) / box.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);

  // 1. Aircraft and rail car mesh hits (exact 3D distance).
  const meshHit = sources.aircraft.pick(raycaster);
  const rail = sources.trains.pick(raycaster);
  const railDepth = rail?.distance ?? Infinity;
  const hitAircraft = meshHit ? sim.airside.byIdMap.get(meshHit.id) : undefined;
  const aircraftMesh = hitAircraft && hitAircraft.phase !== 'gone' ? { aircraft: hitAircraft, dist: meshHit!.distance } : null;

  const fov = (camera as THREE.PerspectiveCamera).fov ?? 45;
  const pxPerRad = (box.height * 0.5) / Math.tan((fov * Math.PI) / 360);

  // 2. Visible baggage items (belt / pen / ramp bags + carried bags).
  let bestBag: { id: number; dist: number; px: number; carried: boolean } | null = null;
  const scanBags = (batch: { count: number; id: Float64Array; pos: Float32Array } | null | undefined, carried: boolean): void => {
    if (!batch) return;
    for (let i = 0; i < batch.count; i += 1) {
      const o = i * 3;
      const proj = projectWorld(camera, box, batch.pos[o], batch.pos[o + 1], batch.pos[o + 2], scratch);
      if (!proj) continue;
      const radius = Math.max(9, Math.min(22, (0.45 * pxPerRad) / Math.max(1, proj.dist) + 6));
      const d = Math.hypot(proj.sx - clientX, proj.sy - clientY);
      if (d > radius) continue;
      if (!bestBag || proj.dist < bestBag.dist - 0.8 || (Math.abs(proj.dist - bestBag.dist) <= 0.8 && d < bestBag.px)) {
        bestBag = { id: batch.id[i], dist: proj.dist, px: d, carried };
      }
    }
  };
  scanBags(sources.interiors?.drawnBags(), false);
  scanBags(sources.gse.drawnBags(), false);
  scanBags(sources.baggageLogistics.drawnBags(), false);
  scanBags(sources.people.drawnBags(), true);

  // 3. Visible people (terminal, bridge, curb, garage) and outdoor ramp crew.
  let bestPerson: { entity: SelectedEntity; dist: number; px: number } | null = null;
  const dp = sources.people.drawnPeople();
  for (let i = 0; i < dp.count; i += 1) {
    const o = i * 4;
    const x = dp.pos[o], y = dp.pos[o + 1], h = dp.pos[o + 2], height = dp.pos[o + 3];
    const feet = projectWorld(camera, box, x, y, h, scratch);
    const head = projectWorld(camera, box, x, y, h + height, scratchTop);
    if (!feet || !head) continue;
    const minY = Math.min(feet.sy, head.sy);
    const maxY = Math.max(feet.sy, head.sy);
    const span = maxY - minY;
    const padX = Math.max(10, Math.min(28, span * 0.36 + 4));
    const padY = Math.max(8, Math.min(16, span * 0.15 + 4));
    const midX = (feet.sx + head.sx) * 0.5;
    if (Math.abs(clientX - midX) > padX || clientY < minY - padY || clientY > maxY + padY) continue;
    const clampedY = Math.max(minY, Math.min(maxY, clientY));
    const px = Math.hypot(clientX - midX, clientY - clampedY);
    const dist = (feet.dist + head.dist) * 0.5;
    if (!bestPerson || dist < bestPerson.dist - 0.8 || (Math.abs(dist - bestPerson.dist) <= 0.8 && px < bestPerson.px)) {
      bestPerson = { entity: traveller(dp.serial[i], dp.member[i]), dist, px };
    }
  }
  for (const crew of sources.gse.drawnCrew()) {
    const feet = projectWorld(camera, box, crew.x, crew.y, crew.h, scratch);
    const head = projectWorld(camera, box, crew.x, crew.y, crew.h + 1.72, scratchTop);
    if (!feet || !head) continue;
    const minY = Math.min(feet.sy, head.sy);
    const maxY = Math.max(feet.sy, head.sy);
    const span = maxY - minY;
    const padX = Math.max(10, Math.min(26, span * 0.36 + 4));
    const padY = Math.max(8, Math.min(16, span * 0.15 + 4));
    const midX = (feet.sx + head.sx) * 0.5;
    if (Math.abs(clientX - midX) > padX || clientY < minY - padY || clientY > maxY + padY) continue;
    const clampedY = Math.max(minY, Math.min(maxY, clientY));
    const px = Math.hypot(clientX - midX, clientY - clampedY);
    const dist = (feet.dist + head.dist) * 0.5;
    if (!bestPerson || dist < bestPerson.dist - 0.8 || (Math.abs(dist - bestPerson.dist) <= 0.8 && px < bestPerson.px)) {
      bestPerson = { entity: { kind: 'rampCrew', key: crew.key }, dist, px };
    }
  }
  for (const w of sources.baggageLogistics.drawnWorkers()) {
    const feet = projectWorld(camera, box, w.x, w.y, w.h, scratch);
    const head = projectWorld(camera, box, w.x, w.y, w.h + 1.72, scratchTop);
    if (!feet || !head) continue;
    const minY = Math.min(feet.sy, head.sy);
    const maxY = Math.max(feet.sy, head.sy);
    const span = maxY - minY;
    const padX = Math.max(10, Math.min(26, span * 0.36 + 4));
    const padY = Math.max(8, Math.min(16, span * 0.15 + 4));
    const midX = (feet.sx + head.sx) * 0.5;
    if (Math.abs(clientX - midX) > padX || clientY < minY - padY || clientY > maxY + padY) continue;
    const clampedY = Math.max(minY, Math.min(maxY, clientY));
    const px = Math.hypot(clientX - midX, clientY - clampedY);
    const dist = (feet.dist + head.dist) * 0.5;
    if (!bestPerson || dist < bestPerson.dist - 0.8 || (Math.abs(dist - bestPerson.dist) <= 0.8 && px < bestPerson.px)) {
      bestPerson = { entity: { kind: 'baggageWorker', id: w.id }, dist, px };
    }
  }
  const cityDrawn = sources.cityLife?.drawnPeople();
  if (cityDrawn) {
    for (let i = 0; i < cityDrawn.count; i += 1) {
      const o = i * 4;
      const x = cityDrawn.pos[o], y = cityDrawn.pos[o + 1], h = cityDrawn.pos[o + 2], height = cityDrawn.pos[o + 3];
      const feet = projectWorld(camera, box, x, y, h, scratch);
      const head = projectWorld(camera, box, x, y, h + height, scratchTop);
      if (!feet || !head) continue;
      const minY = Math.min(feet.sy, head.sy);
      const maxY = Math.max(feet.sy, head.sy);
      const span = maxY - minY;
      const padX = Math.max(10, Math.min(26, span * 0.36 + 4));
      const padY = Math.max(8, Math.min(16, span * 0.15 + 4));
      const midX = (feet.sx + head.sx) * 0.5;
      if (Math.abs(clientX - midX) > padX || clientY < minY - padY || clientY > maxY + padY) continue;
      const clampedY = Math.max(minY, Math.min(maxY, clientY));
      const px = Math.hypot(clientX - midX, clientY - clampedY);
      const dist = (feet.dist + head.dist) * 0.5;
      if (!bestPerson || dist < bestPerson.dist - 0.8 || (Math.abs(dist - bestPerson.dist) <= 0.8 && px < bestPerson.px)) {
        bestPerson = { entity: { kind: 'cityPerson', id: cityDrawn.id[i] }, dist, px };
      }
    }
  }

  // 3b. Visible road vehicles and dynamic parking-garage cars.
  let bestVehicle: { entity: SelectedEntity; dist: number; px: number } | null = null;
  if (sim.roads && sources.poseOf) {
    const share = sources.share ?? 0;
    for (const v of sim.roads.traffic.vehicles) {
      if (v.gone) continue;
      sources.poseOf(v, share, vehiclePoseScratch);
      if (sources.vehicleHidden?.(vehiclePoseScratch.x, vehiclePoseScratch.y, vehiclePoseScratch.z)) continue;
      const proj = projectWorld(camera, box, vehiclePoseScratch.x, vehiclePoseScratch.y, vehiclePoseScratch.z + 1.0, scratch);
      if (!proj || proj.dist > 1400) continue;
      const radius = Math.max(10, Math.min(34, ((v.length * 0.42) * pxPerRad) / Math.max(1, proj.dist) + 5));
      const d = Math.hypot(proj.sx - clientX, proj.sy - clientY);
      if (d > radius) continue;
      if (!bestVehicle || proj.dist < bestVehicle.dist - 1.0 || (Math.abs(proj.dist - bestVehicle.dist) <= 1.0 && d < bestVehicle.px)) {
        bestVehicle = { entity: { kind: 'vehicle', id: v.id }, dist: proj.dist, px: d };
      }
    }
  }
  if (sim.terminals) {
    const share = sources.share ?? 0;
    for (const car of sim.terminals.garageWalks.cars) {
      const cx = car.px + (car.x - car.px) * share;
      const cy = car.py + (car.y - car.py) * share;
      const ch = car.ph + (car.h - car.ph) * share;
      const proj = projectWorld(camera, box, cx, cy, ch + 0.9, scratch);
      if (!proj || proj.dist > 1200) continue;
      const radius = Math.max(10, Math.min(30, (2.2 * pxPerRad) / Math.max(1, proj.dist) + 5));
      const d = Math.hypot(proj.sx - clientX, proj.sy - clientY);
      if (d > radius) continue;
      if (!bestVehicle || proj.dist < bestVehicle.dist - 1.0 || (Math.abs(proj.dist - bestVehicle.dist) <= 1.0 && d < bestVehicle.px)) {
        bestVehicle = { entity: { kind: 'garageCar', id: car.id }, dist: proj.dist, px: d };
      }
    }
  }

  // 4. Depth-aware resolution:
  // Standalone bags (on check-in belts, claim carousels, pens, ramp loaders) beat nearby people
  // when directly clicked; carried bags beat the carrier only when zoomed close enough to separate them.
  const bagHit = bestBag as { id: number; dist: number; px: number; carried: boolean } | null;
  const personHit = bestPerson as { entity: SelectedEntity; dist: number; px: number } | null;
  const vehHit = bestVehicle as { entity: SelectedEntity; dist: number; px: number } | null;
  if (bagHit && bagHit.dist < railDepth && (!aircraftMesh || bagHit.dist <= aircraftMesh.dist + 3) && (!vehHit || bagHit.dist <= vehHit.dist + 2)) {
    // A bag's padded target can sweep across the traveller in front of it. At the
    // centre of the body favour the nearer person unless the pointer is closer to the bag.
    const personWins = personHit !== null && (
      (personHit.px <= 2 && personHit.px <= bagHit.px && personHit.dist < bagHit.dist) ||
      (bagHit.carried && (bagHit.dist > 85 || personHit.px + 2 < bagHit.px))
    );
    if (!personWins) return { kind: 'bag', id: bagHit.id };
  }
  if (personHit && personHit.dist < railDepth && (!aircraftMesh || personHit.dist <= aircraftMesh.dist + 2.5) && (!vehHit || personHit.dist <= vehHit.dist + 2)) {
    return personHit.entity;
  }
  if (vehHit && vehHit.dist < railDepth && (!aircraftMesh || vehHit.dist <= aircraftMesh.dist + 2.5)) {
    return vehHit.entity;
  }
  if (rail && (!aircraftMesh || rail.distance < aircraftMesh.dist)) return { kind: 'train', id: rail.id, car: rail.car };
  if (aircraftMesh) return { kind: 'aircraft', id: aircraftMesh.aircraft.id };

  // 5. Fallback small-aircraft center reach when zoomed far out.
  const far = pickAircraft(sim, camera, canvas, clientX, clientY, sources.aircraft);
  return far ? { kind: 'aircraft', id: far.id } : null;
}

/** Live world position `(x, y, h)` of any selected entity for camera Follow and screen projection. */
export function entityWorldPosition(sim: Sim, entity: SelectedEntity, sources: PickSources): { x: number; y: number; h: number } | null {
  if (entity.kind === 'destination') {
    return { x: entity.x, y: entity.y, h: entity.h };
  }
  if (entity.kind === 'cityPerson') {
    return sources.cityLife?.positionOfPerson(entity.id) ?? null;
  }
  if (entity.kind === 'train') {
    // Camera Follow runs before the layer updates. Sample the frame about to be drawn.
    const car = trainCar(sim, entity, sources.share);
    return car ? { x: car.pose.x, y: car.pose.y, h: car.pose.z + 1.8 } : null;
  }
  if (entity.kind === 'aircraft') {
    const a = sim.airside.byIdMap.get(entity.id);
    if (!a || a.phase === 'gone') return null;
    // Match AircraftLayer's frame. On final the next step can be a whole fuselage ahead.
    const t = sources.share ?? 1;
    const sample = taxiSample(a, t);
    return { x: sample?.x ?? a.px + (a.x - a.px) * t, y: sample?.y ?? a.py + (a.y - a.py) * t, h: a.palt + (a.alt - a.palt) * t };
  }
  if (entity.kind === 'vehicle') {
    const v = sim.roads?.traffic.vehicles.find((x) => x.id === entity.id && !x.gone);
    if (!v) return null;
    if (sources.poseOf) {
      sources.poseOf(v, sources.share ?? 0, vehiclePoseScratch);
      return { x: vehiclePoseScratch.x, y: vehiclePoseScratch.y, h: vehiclePoseScratch.z + 1.0 };
    }
    const info = inspectRoadVehicle(sim, entity.id);
    return info ? { x: info.x, y: info.y, h: info.h } : null;
  }
  if (entity.kind === 'garageCar') {
    const car = sim.terminals?.garageWalks.cars.find((c) => c.id === entity.id);
    if (!car) return null;
    const share = sources.share ?? 0;
    return { x: car.px + (car.x - car.px) * share, y: car.py + (car.y - car.py) * share, h: car.ph + (car.h - car.ph) * share + 0.9 };
  }
  if (entity.kind === 'person') {
    const drawn = sources.people.positionOfPerson(entity.serial, entity.member ?? 0);
    if (drawn) return drawn;
    const t = sim.terminals;
    if (!t) return null;
    const idx = t.personBySerial(entity.serial);
    if (idx >= 0) return { x: t.people.x[idx], y: t.people.y[idx], h: t.people.h[idx] };
    const aboard = t.onBoard(entity.serial, entity.member, sim.time);
    return aboard ? inWorld(aboard.plane, aboard.walker) : null;
  }
  if (entity.kind === 'bag') {
    return (
      sources.interiors?.positionOfBag(entity.id) ??
      sources.baggageLogistics.positionOfBag(entity.id) ??
      sources.gse.positionOfBag(entity.id) ??
      sources.people.positionOfBag(entity.id) ??
      sim.terminals?.bagWorldHint(entity.id, sim.time) ??
      null
    );
  }
  if (entity.kind === 'baggageWorker') {
    const w = sources.baggageLogistics.positionOfWorker(entity.id) ?? sim.terminals?.inspectBaggageWorker(entity.id, sim.time);
    return w ? { x: w.x, y: w.y, h: w.h } : null;
  }
  const crew = sources.gse.positionOfCrew(entity.key);
  return crew ? { x: crew.x, y: crew.y, h: crew.h } : null;
}

/** Exact cutaway floor level that reveals `entity` cleanly when jumping or going Back. */
export function entityFloorHint(sim: Sim, entity: SelectedEntity): FloorLevelHint {
  if (entity.kind === 'destination') return entity.floorHint;
  if (entity.kind === 'cityPerson') return 'off';
  return floorHintForEntity(sim, entity);
}

/** The level `entity` is on now, for the view that follows it; null once it is gone (`levelOfEntity`). */
export function entityLevel(sim: Sim, entity: SelectedEntity): FloorLevelHint | null {
  if (entity.kind === 'destination') return entity.floorHint;
  if (entity.kind === 'cityPerson') return 'off';
  return levelOfEntity(sim, entity);
}

/** Live 3D planned route & destination marker for `entity`. */
export function entityPlannedPath(sim: Sim, entity: SelectedEntity, sources: PickSources): EntityPlannedPath | null {
  if (entity.kind === 'cityPerson') return null;
  if (entity.kind === 'destination') {
    return {
      points: [{ x: entity.x, y: entity.y, h: entity.h }],
      destination: { x: entity.x, y: entity.y, h: entity.h, label: entity.label, floorHint: entity.floorHint },
      color: entity.color,
      active: false,
      floorHint: entity.floorHint,
    };
  }
  const crew = entity.kind === 'rampCrew' ? sources.gse.positionOfCrew(entity.key) : undefined;
  const path = plannedPathForEntity(sim, entity, crew ? { x: crew.x, y: crew.y, h: crew.h, aircraftId: crew.aircraftId } : undefined);
  if (entity.kind === 'aircraft' && path?.active) {
    const start = entityWorldPosition(sim, entity, sources);
    if (start) path.points[0] = start;
  } else if (path?.active && path.walker !== undefined) {
    // The display interpolates the last half second. Start at the shoes we actually see.
    // A simulation-only inspector has no drawn people. Keep its exact clock position.
    const feet = sources.people?.positionOfPerson(path.walker, entity.kind === 'person' ? entity.member : undefined);
    if (feet) path.points[0] = { ...feet, h: feet.h + PATH_LIFT };
  }
  return path;
}

/** Short human label for an entity shown on the inspector's `← Back` button. */
export function shortEntityLabel(sim: Sim, entity: SelectedEntity): string {
  if (entity.kind === 'destination') return entity.label;
  if (entity.kind === 'cityPerson') return `City Resident #${entity.id}`;
  if (entity.kind === 'train') return `Train #${entity.id} · Car ${entity.car + 1}`;
  if (entity.kind === 'aircraft') {
    const a = sim.airside.byIdMap.get(entity.id);
    if (!a) return `Aircraft #${entity.id}`;
    const r = a.visit.rotation;
    return `${r.depFlight || r.arrFlight} (${r.tail})`;
  }
  if (entity.kind === 'person') {
    const p = sim.terminals?.inspectPerson(entity.serial, sim.time, entity.member);
    if (p?.seats) return 'Seat ' + p.seats[entity.member ?? 0];
    return p ? `${p.category === 'staff' ? 'Staff' : 'Party'} #${entity.serial}` : `Person #${entity.serial}`;
  }
  if (entity.kind === 'bag') {
    return entity.id < 0 ? 'Carry-on bag' : `Bag #${entity.id}`;
  }
  if (entity.kind === 'baggageWorker') {
    const w = sim.terminals?.inspectBaggageWorker(entity.id, sim.time);
    return w ? w.roleLabel : 'Baggage Staff';
  }
  if (entity.kind === 'rampCrew') return 'Ramp Crew';
  if (entity.kind === 'vehicle') {
    const v = inspectRoadVehicle(sim, entity.id);
    return v ? `${v.kindLabel} #${entity.id}` : `Vehicle #${entity.id}`;
  }
  const gc = inspectGarageCar(sim, entity.id);
  return gc ? `${gc.garageName} Car #${entity.id}` : `Garage Car #${entity.id}`;
}

export const PHASES: Record<string, string> = {
  approach: 'On approach',
  goAround: 'Going around',
  landing: 'Landing',
  taxiIn: 'Taxiing to the gate',
  parked: 'At the gate',
  pushback: 'Pushing back',
  starting: 'Starting engines',
  taxiOut: 'Taxiing out',
  lineUp: 'Lined up',
  takeoff: 'Taking off',
  climb: 'Climbing out',
};

const clock = (t: number): string => (Number.isFinite(t) ? formatClock(secondsOfDay(t)) : '—');

const bearing = (angle: number): string => String(Math.round(magneticBearing(angle)) % 360).padStart(3, '0') + '°';

/** Switch the displayed flight once the arriving passengers have left. */
export function isDeparture(a: Aircraft): boolean {
  return a.phase === 'pushback' || a.phase === 'starting' || a.phase === 'taxiOut' || a.phase === 'lineUp' ||
    a.phase === 'takeoff' || a.phase === 'climb' || (a.phase === 'parked' && a.visit.deplaned >= a.visit.rotation.paxIn);
}

export function describeAircraft(sim: Sim, a: Aircraft, following: boolean): InspectorInfo {
  const v = a.visit;
  const r = v.rotation;
  const airline = AIRLINE_BY_CODE[r.airline];
  const type = AIRCRAFT[r.type];
  const from = DESTINATIONS[r.from];
  const to = DESTINATIONS[r.to];
  const departing = isDeparture(a);
  let doing = PHASES[a.phase] ?? a.phase;
  if (a.phase === 'parked') doing = v.doorsClosed ? 'Doors closed, waiting to push back' : v.boardingOpen ? 'Boarding' : v.deplaned < r.paxIn ? 'Passengers getting off' : 'Turning round';
  if (a.waitingSince >= 0 && a.holdKind && a.phase !== 'parked') doing += `, holding (${a.holdKind})`;
  const rows: [string, InspectorValue][] = [
    ['Now', doing],
    ['Gate', v.stand || '—'],
    ['Runway', (departing ? v.departureRunway : v.arrivalRunway) || a.runwayEnd || '—'],
    ['Arrival', `${r.arrFlight} from ${from.city}: due ${clock(v.sta)}, ${v.onBlockAt !== NOT_YET ? `on stand ${clock(v.onBlockAt)}` : `expected ${clock(Math.max(v.eta, v.queuedEta))}`}`],
    ['Departure', `${r.depFlight} to ${to.city}: due ${clock(v.std)}, ${v.offBlockAt !== NOT_YET ? `off stand ${clock(v.offBlockAt)}` : `expected ${clock(v.etd)}`}`],
    ['Passengers', `${Math.round(v.deplaned)} of ${r.paxIn} off, ${Math.round(v.boarded)} of ${r.paxOut} on`],
    ['Ground speed', a.groundSpeed > 0.5 ? `${Math.round(a.groundSpeed * 1.944)} kt${a.alt > 3 ? `, ${Math.round(a.alt * 3.281).toLocaleString('en-US')} ft` : ''}` : 'Standing'],
  ];
  if (a.phase === 'approach' || a.phase === 'climb' || a.phase === 'goAround' || a.phase === 'landing' || a.phase === 'takeoff') {
    const wind = sim.airside.wind.at(sim.time);
    const cross = Math.round(wind.knots * Math.sin(a.track - wind.direction));
    rows.push(['Heading / track', `${bearing(a.heading)} / ${bearing(a.track)}`],
      ['Crosswind', cross ? `${Math.abs(cross)} kt from the ${cross > 0 ? 'left' : 'right'}` : '0 kt']);
  }
  if (sim.terminals) {
    const b = sim.terminals.flightBaggageSummary(v.id, sim.time);
    const parts: string[] = [];
    if (b.unloading > 0) parts.push(`unloading ${b.unloading}`);
    if (b.claimOnBelt > 0) parts.push(`${b.claimOnBelt} on claim belt`);
    if (b.total > 0) {
      const sub: string[] = [];
      if (b.sorting + b.earlyStore > 0) sub.push(`${b.sorting + b.earlyStore} in BHS`);
      if (b.makeUp > 0) sub.push(`${b.makeUp} at make-up`);
      if (b.inTransit > 0) sub.push(`${b.inTransit} on cart`);
      if (b.loading > 0) sub.push(`${b.loading} loading`);
      if (b.loaded > 0) sub.push(`${b.loaded} loaded`);
      if (b.late > 0) sub.push(`${b.late} missed cutoff`);
      parts.push(`${b.total} outbound${sub.length ? ` (${sub.join(', ')})` : ''}`);
    }
    if (parts.length) rows.push(['Baggage', parts.join(' · ')]);
  }
  if (a.phase === 'parked' && v.service) {
    const s = v.service;
    const status = (kind: 'fuel' | 'inspection' | 'cleaning'): string => {
      const w = s.jobs[kind];
      if (w.status === 'done') return 'Complete';
      if (w.status === 'working') return `In progress until ${clock(Math.ceil(w.endsAt / 60) * 60)}`;
      if (!Number.isFinite(w.requestedAt)) return 'After passengers leave';
      if (w.requestedAt > sim.time) return 'Scheduled';
      return 'Crew requested';
    };
    const tonnes = (kg: number): string => (kg / 1000).toFixed(1);
    rows.push(['Fuel uplift', `${tonnes(s.fuelDeliveredKg)} / ${tonnes(s.fuelKg)} t · ${status('fuel')}`],
      [s.followup ? 'Extended inspection' : 'Maintenance inspection', status('inspection')], ['Cabin cleaning', status('cleaning')]);
  }
  if (v.delayNote) rows.push(['Delay', v.delayNote]);
  if (v.goArounds) rows.push(['Go-arounds', String(v.goArounds)]);
  return { kind: 'aircraft', badge: 'Aircraft', title: `${airline?.name ?? r.airline} ${departing ? r.depFlight : r.arrFlight}`, subtitle: `${type.name} · ${r.tail}`, rows, following };
}

function aircraftForVisit(sim: Sim, visitId: number | null): Aircraft | undefined {
  if (visitId === null) return undefined;
  return sim.airside.aircraft.find((a) => a.visit.id === visitId && a.phase !== 'gone');
}

const RAMP_CREW_ROLES: Record<string, { title: string; doing: string }> = {
  handler: { title: 'Ramp Baggage Handler', doing: 'Transferring checked luggage between cart and belt loader' },
  holdHandler: { title: 'Aircraft Hold Loader', doing: 'Stacking checked luggage inside aircraft cargo hold' },
  marshal: { title: 'Wingwalker / Ramp Agent', doing: 'Monitoring aircraft stand and ramp turnaround' },
  fueler: { title: 'Aircraft Refuelling Operator', doing: 'Operating fuel truck / hydrant cart at stand' },
  cleaner: { title: 'Cabin Cleaning Crew', doing: 'Servicing aircraft cabin between flights' },
  mechanic: { title: 'Aircraft Maintenance Technician', doing: 'Performing turnaround line inspection' },
};

export function describeRampCrew(
  sim: Sim,
  crew: DrawnRampCrew,
  following: boolean,
  onSelect: (entity: SelectedEntity) => void,
): InspectorInfo | null {
  const a = sim.airside.byIdMap.get(crew.aircraftId);
  if (!a || a.phase === 'gone') return null;
  const v = a.visit;
  const r = v.rotation;
  const airline = AIRLINE_BY_CODE[r.airline]?.name ?? r.airline;
  const job = sim.terminals?.currentRampJob(v.id, sim.time);
  const meta = RAMP_CREW_ROLES[crew.kind] ?? { title: 'Ramp Ground Crew', doing: 'Servicing parked aircraft at stand' };
  let doing = meta.doing;
  if ((crew.kind === 'handler' || crew.kind === 'holdHandler') && job) {
    if (job.digging) doing = `Offloading no-show luggage (${job.bags} bags) at Gate ${v.stand}`;
    else if (job.direction === 'load') doing = `Loading ${job.bags} checked bags into ${r.depFlight} at Gate ${v.stand}`;
    else doing = `Unloading ${job.bags} arriving bags from ${r.arrFlight} at Gate ${v.stand}`;
  }
  const rows: [string, InspectorValue][] = [
    ['Now', doing],
    ['Assigned stand', v.stand ? `Gate ${v.stand}` : 'Apron stand'],
    ['Aircraft', {
      links: [{
        label: `${airline} ${r.depFlight} (${r.tail})`,
        title: 'Inspect this aircraft',
        onClick: () => onSelect({ kind: 'aircraft', id: a.id }),
      }],
    }],
    ['Location', `SFO Airside Apron · Gate ${v.stand || '—'}`],
  ];
  if ((crew.kind === 'handler' || crew.kind === 'holdHandler') && job?.caseIds.length) {
    rows.push(['Handling bags', {
      text: `${job.caseIds.length} bags in current batch`,
      links: job.caseIds.slice(0, 4).map((id) => ({
        label: `Bag #${id}`,
        title: `Inspect Bag #${id}`,
        onClick: () => onSelect({ kind: 'bag', id }),
      })),
    }]);
  }
  return {
    kind: 'person',
    badge: 'Ramp Staff',
    title: meta.title,
    subtitle: `Gate ${v.stand || '—'} · Airside Apron`,
    rows,
    following,
  };
}

function headingToValue(
  text: string,
  plan: EntityPlannedPath | null,
  fromLabel: string,
  onSelect: (next: SelectedEntity) => void,
): InspectorValue {
  const d = plan?.destination;
  if (!d) return text;
  return {
    text,
    links: [{
      label: `Go to ${d.label}`,
      title: `Jump camera to ${d.label}`,
      onClick: () => onSelect({ kind: 'destination', x: d.x, y: d.y, h: d.h, label: d.label, floorHint: d.floorHint, color: plan!.color, fromLabel }),
    }],
  };
}

export function describeEntity(
  sim: Sim,
  entity: SelectedEntity,
  following: boolean,
  sources: PickSources,
  onSelect: (next: SelectedEntity) => void,
  backLabel?: string,
): InspectorInfo | null {
  if (entity.kind === 'cityPerson') {
    const state = sources.cityLife?.inspectPerson(entity.id);
    if (!state) return null;
    const p = state.person;
    const badge =
      p.role === 'resident'
        ? 'Neighborhood'
        : p.role === 'diner' || p.role === 'server'
          ? 'Dining'
          : p.role === 'shopper'
            ? 'Shopping'
            : p.role === 'hotel'
              ? 'Hospitality'
              : 'Workplace';
    const place = p.streetName ? `${p.venueName} · ${p.streetName}` : p.venueName;
    const status = !state.visible
      ? 'Indoors'
      : state.pose === 'sit'
        ? 'Seated outdoors'
        : state.pose === 'walk'
          ? 'Walking'
          : 'Active outdoors';
    return {
      kind: 'person',
      badge,
      title: p.name,
      subtitle: `${p.roleLabel} · ${p.venueName}`,
      rows: [
        ['Now', state.activity],
        ['Place', place],
        ['Next up', state.nextUp],
        ['Status', status],
      ],
      following,
      canFollow: state.visible,
      backLabel,
    };
  }

  if (entity.kind === 'destination') {
    const floorText =
      entity.floorHint === 'departures'
        ? 'Departures level'
        : entity.floorHint === 'arrivals'
          ? 'Arrivals level'
          : entity.floorHint === 'baggage'
            ? 'Baggage Handling level'
            : 'Airside / Outdoor level';
    return {
      kind: 'destination',
      badge: 'Destination',
      title: entity.label,
      subtitle: `Planned destination of ${entity.fromLabel}`,
      rows: [
        ['Level', floorText],
        ['Coordinates', `${Math.round(entity.x)} m E, ${Math.round(entity.y)} m N · ${entity.h.toFixed(1)} m elev`],
      ],
      following: false,
      canFollow: false,
      backLabel,
    };
  }
  const plan = entityPlannedPath(sim, entity, sources);
  const fromLabel = shortEntityLabel(sim, entity);

  if (entity.kind === 'train') {
    const car = trainCar(sim, entity, sources.share);
    if (!car) return null;
    const { train, route } = car;
    const stopped = train.doorsUntil >= 0;
    const stop = route.stops[train.target];
    const rows: [string, InspectorValue][] = [
      ['Now', stopped ? `At station · ${Math.max(0, Math.ceil(train.doorsUntil - sim.time))} s to departure` : train.v > 0 ? 'In service' : 'Waiting for clearance'],
      [stopped ? 'Station' : 'Next stop', headingToValue(stop?.name ?? 'Beyond the map', plan, fromLabel, onSelect)],
    ];
    if (route.kind !== 'caltrain') rows.push(['On board', `${train.load} ${train.load === 1 ? 'passenger' : 'passengers'}`]);
    if (stopped && route.kind === 'airtrain') rows.push(['This stop', `${train.boarded} on · ${train.alighted} off`]);
    rows.push(['Speed', `${Math.round(train.v * 2.237)} mph`]);
    return {
      kind: 'train',
      badge: 'Train',
      title: route.kind === 'airtrain' ? route.id : route.kind === 'bart' ? 'BART' : 'Caltrain',
      subtitle: `${fromLabel} of ${route.cars}`,
      rows,
      following,
      backLabel,
    };
  }
  if (entity.kind === 'aircraft') {
    const a = sim.airside.byIdMap.get(entity.id);
    if (!a || a.phase === 'gone') return null;
    const info = describeAircraft(sim, a, following);
    if (plan?.destination) {
      info.rows.splice(1, 0, ['Destination', headingToValue(plan.destination.label, plan, fromLabel, onSelect)]);
    }
    info.backLabel = backLabel;
    return info;
  }
  if (entity.kind === 'vehicle') {
    const v = inspectRoadVehicle(sim, entity.id);
    if (!v) return null;
    return {
      kind: 'vehicle',
      badge: 'Road Vehicle',
      title: v.kindLabel,
      subtitle: `Vehicle #${v.id} · ${v.purpose}`,
      rows: [
        ['Now', v.now],
        ['Heading to', headingToValue(v.headingTo, plan, fromLabel, onSelect)],
        ['Road', v.road],
        ['Speed', `${v.speedMph} mph`],
      ],
      following,
      backLabel,
    };
  }
  if (entity.kind === 'garageCar') {
    const gc = inspectGarageCar(sim, entity.id);
    if (!gc) return null;
    const rows: [string, InspectorValue][] = [
      ['Now', gc.now],
      ['Heading to', headingToValue(gc.headingTo, plan, fromLabel, onSelect)],
      ['Status', gc.stateLabel],
      ['Garage', gc.garageName],
    ];
    if (gc.personSerial !== null) {
      rows.push([
        'Occupant',
        {
          links: [{
            label: `Party #${gc.personSerial}`,
            title: 'Inspect passenger party',
            onClick: () => onSelect({ kind: 'person', serial: gc.personSerial! }),
          }],
        },
      ]);
    }
    return {
      kind: 'vehicle',
      badge: 'Garage Vehicle',
      title: 'Parking Garage Car',
      subtitle: `${gc.garageName} · Car #${gc.id}`,
      rows,
      following,
      backLabel,
    };
  }
  if (entity.kind === 'rampCrew') {
    const crew = sources.gse.positionOfCrew(entity.key);
    const info = crew ? describeRampCrew(sim, crew, following, onSelect) : null;
    if (info) info.backLabel = backLabel;
    return info;
  }
  const t = sim.terminals;
  if (!t) return null;

  if (entity.kind === 'baggageWorker') {
    const w = t.inspectBaggageWorker(entity.id, sim.time);
    if (!w) return null;
    const rows: [string, InspectorValue][] = [
      ['Now', w.now],
      ['Heading to', headingToValue(w.headingTo, plan, fromLabel, onSelect)],
      ['Post', w.post],
      ['Shift', w.shift],
    ];
    if (w.flightSummary) {
      const plane = aircraftForVisit(sim, w.visitId);
      rows.push([
        'Flight',
        plane
          ? { links: [{ label: w.flightSummary, title: 'Inspect this aircraft', onClick: () => onSelect({ kind: 'aircraft', id: plane.id }) }] }
          : w.flightSummary,
      ]);
    }
    if (w.bagIds.length) {
      rows.push([
        'Handling bags',
        {
          text: `${w.bagIds.length} active ${w.bagIds.length === 1 ? 'bag' : 'bags'}`,
          links: w.bagIds.slice(0, 6).map((id) => ({
            label: `Bag #${id}`,
            title: `Inspect Bag #${id}`,
            onClick: () => onSelect({ kind: 'bag', id }),
          })),
        },
      ]);
    }
    rows.push(['Location', w.location]);
    return {
      kind: 'person',
      badge: 'Baggage Staff',
      title: w.roleLabel,
      subtitle: `${w.facilityName} · ${w.post}`,
      rows,
      following,
      backLabel,
    };
  }

  if (entity.kind === 'person') {
    const p = t.inspectPerson(entity.serial, sim.time, entity.member);
    if (!p) return null;
    const rows: [string, InspectorValue][] = [
      ['Now', p.now],
      ['Heading to', headingToValue(p.headingTo, plan, fromLabel, onSelect)],
    ];
    if (p.category === 'passenger') {
      if (p.seats) {
        const index = entity.member ?? 0;
        rows.push(['Seat', p.seats[index]]);
        const companions = p.seats.flatMap((label, i) => i === index ? [] : [{
          label, title: 'Inspect passenger in ' + label, onClick: () => onSelect(traveller(p.serial, i)),
        }]);
        if (companions.length) rows.push(['Travelling with', { links: companions }]);
      }
      if (p.cabinClass) rows.push(['Cabin', p.cabinClass]);
      if (p.boardingGroup) rows.push(['Boarding', `Group ${p.boardingGroup}`]);
      if (p.flightSummary) {
        const plane = aircraftForVisit(sim, p.visitId);
        const gate = p.arrivalVia ? `Stand ${p.gate} → ${p.arrivalVia}` : p.gate ? `Gate ${p.gate}` : null;
        const detail = [p.routeSummary, gate].filter(Boolean).join(' · ');
        rows.push([
          'Flight',
          plane
            ? { text: detail || undefined, links: [{ label: p.flightSummary, title: 'Inspect this aircraft', onClick: () => onSelect({ kind: 'aircraft', id: plane.id }) }] }
            : `${p.flightSummary}${detail ? ` · ${detail}` : ''}`,
        ]);
      }
      if (p.belt) rows.push(['Seat belt', p.belt]);
      if (p.purchase) rows.push(['Purchase', p.purchase]);
      if (p.bags.length || p.carryOnCount > 0) {
        const links: InspectorLink[] = p.bags.slice(0, 6).map((b) => ({
          label: `${b.tagLabel} (${b.stageSummary})`,
          title: `Inspect ${b.tagLabel}`,
          onClick: () => onSelect({ kind: 'bag', id: b.id }),
        }));
        if (p.seats) for (let i = 0; i < p.carryOnCount; i++) {
          const id = carryOnKey(p.serial, i);
          links.push({ label: 'Carry-on · ' + p.seats[i], title: 'Inspect carry-on',
            onClick: () => onSelect({ kind: 'bag', id }) });
        }
        const summaryParts: string[] = [];
        if (p.bags.length) summaryParts.push(`${p.bags.length} checked`);
        if (p.carryOnCount > 0) summaryParts.push(`${p.carryOnCount} carry-on${p.carryOnCount > 1 ? 's' : ''}`);
        rows.push(['Bags', links.length ? { text: summaryParts.join(' · '), links } : summaryParts.join(' · ')]);
      } else {
        rows.push(['Bags', 'None']);
      }
    } else {
      if (p.post) rows.push(['Post', p.post]);
      if (p.shift) rows.push(['Shift', p.shift]);
      if (p.handlingBags.length) {
        rows.push(['Handling', {
          links: p.handlingBags.slice(0, 6).map((id) => ({
            label: `Bag #${id}`,
            title: `Inspect Bag #${id}`,
            onClick: () => onSelect({ kind: 'bag', id }),
          })),
        }]);
      }
    }
    rows.push(['Location', p.location]);
    return {
      kind: 'person',
      badge: p.category === 'staff' ? 'Staff' : 'Passenger',
      title: p.roleLabel,
      subtitle: `${p.category === 'staff' ? 'Staff' : 'Party'} #${p.serial} · ${p.location}`,
      rows,
      following,
      backLabel,
    };
  }

  // Baggage
  const b = t.inspectBag(entity.id, sim.time);
  if (!b) return null;
  const rows: [string, InspectorValue][] = [
    ['Now', b.now],
    ['Heading to', headingToValue(b.headingTo, plan, fromLabel, onSelect)],
  ];
  const ownerAlive = b.ownerSerial !== null && (t.personBySerial(b.ownerSerial) >= 0 || !!t.onBoard(b.ownerSerial));
  rows.push([
    'Belongs to',
    ownerAlive && b.ownerSerial !== null
      ? { links: [{ label: b.ownerLabel, title: 'Inspect owner', onClick: () => onSelect(traveller(b.ownerSerial!, decodeCarryOnKey(b.id)?.member)) }] }
      : b.ownerLabel,
  ]);
  if (b.flightSummary) {
    const plane = aircraftForVisit(sim, b.visitId);
    const detail = [b.routeSummary, b.gate ? `Gate ${b.gate}` : null].filter(Boolean).join(' · ');
    rows.push([
      'Flight',
      plane
        ? { text: detail || undefined, links: [{ label: b.flightSummary, title: 'Inspect this aircraft', onClick: () => onSelect({ kind: 'aircraft', id: plane.id }) }] }
        : `${b.flightSummary}${detail ? ` · ${detail}` : ''}`,
    ]);
  }
  if (b.handler) {
    const handlerAlive = b.handlerSerial !== null && b.handlerSerial !== b.ownerSerial && t.personBySerial(b.handlerSerial) >= 0;
    const workerAlive = Boolean(b.handlerWorkerId && t.inspectBaggageWorker(b.handlerWorkerId, sim.time));
    rows.push([
      'Handled by',
      handlerAlive && b.handlerSerial !== null
        ? { links: [{ label: b.handler, title: 'Inspect handler', onClick: () => onSelect({ kind: 'person', serial: b.handlerSerial! }) }] }
        : workerAlive && b.handlerWorkerId
          ? { links: [{ label: b.handler, title: 'Inspect baggage staff', onClick: () => onSelect({ kind: 'baggageWorker', id: b.handlerWorkerId! }) }] }
          : b.handler,
    ]);
  }
  rows.push(['Location', b.location]);
  const pos = entityWorldPosition(sim, entity, sources);
  return {
    kind: 'bag',
    badge: 'Baggage',
    title: b.tagLabel,
    subtitle: `${b.kindLabel}${b.flightSummary ? ` · ${b.flightSummary}` : ''}`,
    rows,
    following,
    canFollow: pos !== null,
    backLabel,
  };
}
