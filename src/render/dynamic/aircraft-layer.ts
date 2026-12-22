// Aircraft share the simulation's placement and size. The fitted twins get
// type-specific geometry, the A380 its own double deck. An open door or cut
// cabin uses the same finished mesh. The fallback uses airframe proportions.

import * as THREE from 'three';
import type { Aircraft } from '../../sim/airside/aircraft.ts';
import { AIRCRAFT } from '../../sim/fleet.ts';
import { LIGHT_COLOURS, type Lights } from '../lights.ts';
import { boardingSide, bridgeExtension, type BridgeEnd } from '../../shared/jet-bridge.ts';
import { isRampWork, type RampJobLookup } from '../../shared/ramp-baggage.ts';
import { rampRig } from './ramp-handling.ts';
import { cutCabin, openAircraftDoor, openHatch } from '../models/aircraft-door.ts';
import { CabinRoom } from '../models/cabin-room.ts';
import { cabinOf } from '../../shared/cabin.ts';
import { OWN_MODEL, modelFit } from '../../shared/airframe.ts';
import { buildAircraftGeometry, lightsOf, type AircraftGeometry } from '../models/aircraft.ts';
import { fittedJet } from '../models/aircraft-variants.ts';
import { deployedTreads, fitMechanisms, type AircraftRig } from '../models/aircraft-rig.ts';
import { aircraftFinish } from '../models/aircraft-skin.ts';
import type { Models } from '../models/library.ts';
import type { Stage } from '../stage.ts';
import { VisibleSpace } from '../visible-space.ts';
import { taxiSample } from './aircraft-motion.ts';
import { AircraftArticulation } from './aircraft-articulation.ts';
import { RunwayContact } from './runway-contact.ts';

/** Phases in which an aircraft has its engines running, and so its beacon flashing. */
const RUNNING = new Set(['pushback', 'starting', 'taxiOut', 'lineUp', 'takeoff', 'climb', 'approach', 'landing', 'taxiIn', 'goAround']);
/** Phases on or over a runway, when the strobes and landing lights are on. */
const ON_RUNWAY = new Set(['lineUp', 'takeoff', 'climb', 'approach', 'landing', 'goAround']);
const TAXIING = new Set(['taxiOut', 'taxiIn']);

const CAPACITY = 64;

/**
 * The colour slots of each of Polyfork's airliners that take the airline's colour: the narrow-body's
 * blue accent (tail, winglets, engine cowls and cheatline), the wide-body's tail and engine cowls.
 * test/outline.test.ts checks that they colour the fin and not the cabin.
 */
export const LIVERY_SLOTS: Record<string, number[]> = {
  'narrow-body-airliner-619183': [1],
  'widebody-airliner-ae0a5a': [4, 18],
};

/** Evaluate the shape, wingtip lights, wheel plane and rotation limits together.
 * Only these type-level values are immutable. Door cuts and cabin state belong to the live aircraft. */
export function prepareFleet(models: Models) {
  const entries = [];
  for (const type of Object.values(AIRCRAFT)) {
    // Our own model is made at the type's size, centred on its point.
    const fit = modelFit(type) ?? (OWN_MODEL[type.id] ? { id: OWN_MODEL[type.id], along: 1, across: 1, up: 1, mid: 0 } : null);
    const model = fit ? models.get(fit.id) : undefined;
    if (fit && model) {
      // The model's frame (+z its nose, +x its left) turned to this layer's (+x the nose, -z the
      // left), its middle on the aircraft's point, and scaled to the type's length, span and height.
      const lights = lightsOf(type);
      const geometry = fittedJet(model, type, fit, lights);
      const rig = fitMechanisms(geometry, type);
      const contact = new RunwayContact(deployedTreads(rig), type.length, geometry);
      const attributes = Object.entries(geometry.attributes).map(([name, a]) => ({ name, array: a.array, size: a.itemSize }));
      const bound = geometry.boundingSphere!;
      const sphere = [...bound.center.toArray(), bound.radius];
      entries.push([type.id, { id: fit.id, lights, contact, rig, attributes, index: geometry.index!.array, sphere }] as const);
    }
  }
  return new Map(entries);
}

interface TypeMeshes {
  /** The model, coloured as made but for its livery slots, which take the airline's colour. */
  body: THREE.InstancedMesh;
  /** For a type drawn from its proportions: the tail, in the airline's colour. */
  livery: THREE.InstancedMesh | null;
  /** Aircraft id shown by each instance, for picking. */
  ids: number[];
  lights: AircraftGeometry['lights'];
  contact: RunwayContact;
  rig?: AircraftRig;
  cutaway?: boolean;
}

export interface CabinCut {
  plane: Aircraft;
  level: number;
  eye: THREE.Vector3;
  focus?: THREE.Vector3;
}

export class AircraftLayer {
  readonly group = new THREE.Group();
  private readonly ends: ReadonlyMap<string, BridgeEnd>;
  private readonly displayed = new Map<number, TypeMeshes>();
  private readonly meshes = new Map<string, TypeMeshes>();
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly euler = new THREE.Euler(0, 0, 0, 'YZX');
  private readonly colour = new THREE.Color();
  private readonly lamp = new THREE.Vector3();
  private readonly roomFrame = new THREE.Group();
  private readonly hardware?: AircraftArticulation;
  private readonly visible = new VisibleSpace();
  private room?: { key: string; owner: number; interior: CabinRoom };

  get cabinLockers() {
    return this.roomFrame.visible ? this.room?.interior.lockers : undefined;
  }

  constructor(models: Models = new Map(), ends: readonly BridgeEnd[] = [], fleet = prepareFleet(models)) {
    this.ends = new Map(ends.map(end => [end.stand, end]));
    this.group.name = 'aircraft';
    this.roomFrame.name = 'aircraft-interior';
    this.roomFrame.matrixAutoUpdate = false;
    this.roomFrame.visible = false;
    this.group.add(this.roomFrame);
    if (fleet.size) {
      this.hardware = new AircraftArticulation(CAPACITY * fleet.size);
      this.group.add(this.hardware.group);
    }
    const bodyMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.12, envMapIntensity: 0.9 });
    const liveryMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.1, envMapIntensity: 0.9 });
    const painted = new Map<string, THREE.Material>();
    for (const type of Object.values(AIRCRAFT)) {
      const jet = fleet.get(type.id);
      if (jet) {
        const { id, lights, contact, attributes, index, sphere } = jet;
        const model = models.get(id)!;
        const geometry = new THREE.BufferGeometry();
        for (const { name, array, size } of attributes) geometry.setAttribute(name, new THREE.BufferAttribute(array, size));
        geometry.setIndex(new THREE.BufferAttribute(index, 1));
        geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(sphere), sphere[3]);
        // The livery slots: listed for Polyfork's, named 'livery' in our own.
        const livery = LIVERY_SLOTS[id] ?? (model.info.parts ?? []).flatMap((name, slot) => (name === 'livery' ? [slot] : []));
        if (!painted.has(id)) painted.set(id, aircraftFinish(livery));
        const body = new THREE.InstancedMesh(geometry, painted.get(id)!, CAPACITY);
        body.count = 0;
        body.castShadow = true;
        body.receiveShadow = true;
        body.frustumCulled = false;
        body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        body.name = `aircraft-${type.id}`;
        body.setColorAt(0, this.colour.set(0xffffff));
        this.group.add(body);
        this.meshes.set(type.id, { body, livery: null, ids: [], lights, contact, rig: jet.rig });
        continue;
      }
      const geometry = buildAircraftGeometry(type);
      const contact = new RunwayContact(geometry.body, type.length, geometry.livery);
      const body = new THREE.InstancedMesh(geometry.body, bodyMaterial, CAPACITY);
      const livery = new THREE.InstancedMesh(geometry.livery, liveryMaterial, CAPACITY);
      for (const mesh of [body, livery]) {
        mesh.count = 0;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.name = `aircraft-${type.id}`;
        this.group.add(mesh);
      }
      livery.setColorAt(0, this.colour.set(0xffffff));
      this.meshes.set(type.id, { body, livery, ids: [], lights: geometry.lights, contact });
    }
  }

  /** A cutaway can be opened in any phase. Only a docked bridge opens a door. */
  private bodyFor(a: Aircraft, now: number, rampJob?: RampJobLookup, cut?: CabinCut): TypeMeshes | undefined {
    const ordinary = this.meshes.get(a.type.id);
    const inside = cut?.plane === a && !!cabinOf(a.type).decks[cut.level];
    if (!ordinary || !inside && a.phase !== 'parked') return ordinary;
    const end = a.phase === 'parked' && this.ends.get(a.visit.stand);
    const side = end && !a.visit.doorsClosed && bridgeExtension(a.visit, now) >= 1 ? boardingSide(a, end.x0, end.y0) : undefined;
    const cargo = a.phase === 'parked' && now >= a.visit.onBlockAt && isRampWork(rampJob?.(a.visit.id, now), now);
    if (!inside && !side && !cargo) return ordinary;
    if (inside) {
      const key = a.type.id + '/' + side + '/' + cut.level;
      if (this.room?.key !== key) {
        this.room?.interior.dispose();
        this.roomFrame.clear();
        const interior = new CabinRoom(a.type, side ?? 0, cut.level);
        this.roomFrame.add(interior.group);
        this.room = { key, interior, owner: a.id };
      }
      this.room.owner = a.id;
    }
    const key = a.type.id + (inside ? '-cabin' : side === 1 ? '-open-left' : side === -1 ? '-open-right' : '') + (cargo ? '-hold' : '');
    let entry = this.meshes.get(key);
    if (!entry) {
      const body = ordinary.body.clone();
      body.geometry = inside ? cutCabin(ordinary.body.geometry, a.type)
        : side ? openAircraftDoor(ordinary.body.geometry, a.type, side) : ordinary.body.geometry;
      if (cargo) body.geometry = openHatch(body.geometry, -1, rampRig(a.type).port);
      body.name = 'aircraft-' + key;
      body.count = 0;
      this.group.add(body);
      const livery = ordinary.livery?.clone() ?? null;
      if (livery) {
        if (inside) livery.geometry = cutCabin(livery.geometry, a.type);
        if (cargo) livery.geometry = openHatch(livery.geometry, -1, rampRig(a.type).port, false);
        livery.name = body.name + '-livery';
        livery.count = 0;
        this.group.add(livery);
      }
      entry = { body, livery, ids: [], lights: ordinary.lights, contact: ordinary.contact, rig: ordinary.rig, cutaway: inside };
      this.meshes.set(key, entry);
    }
    return entry;
  }

  /** Body to world for both the airframe and the lens inside it. Wheel
   * contact limits pitch and raises the nose even before lift-off. */
  pose(a: Aircraft, alpha: number, target: THREE.Matrix4): THREE.Matrix4 {
    const contact = this.meshes.get(a.type.id)!.contact;
    const sample = taxiSample(a, alpha);
    const x = sample?.x ?? a.px + (a.x - a.px) * alpha;
    const y = sample?.y ?? a.py + (a.y - a.py) * alpha;
    const alt = a.palt + (a.alt - a.palt) * alpha;
    const turn = a.heading - a.pheading;
    const heading = sample?.heading ?? a.pheading + Math.atan2(Math.sin(turn), Math.cos(turn)) * alpha;
    const pitch = contact.pitch(a.ppitch + (a.pitch - a.ppitch) * alpha, alt);
    this.position.set(x, alt + contact.lift(pitch), -y);
    this.euler.set(a.bank, heading, pitch, 'YZX');
    this.quaternion.setFromEuler(this.euler);
    return target.compose(this.position, this.quaternion, this.scale);
  }

  /**
   * Place every aircraft; `alpha` is how far the frame is between the last two simulation steps.
   * With `lights`, each aircraft also shows its navigation lights, beacon, strobes and landing light.
   */
  update(aircraft: readonly Aircraft[], alpha: number, lights: Lights | null = null, now = 0, rampJob?: RampJobLookup, cut?: CabinCut,
    doors = true, stage?: Stage): void {
    this.displayed.clear();
    this.roomFrame.visible = false;
    this.hardware?.begin();
    if (stage) this.visible.begin(stage);
    const focal = stage ? stage.camera.projectionMatrix.elements[5]*stage.renderer.domElement.height/2 : Infinity;
    for (const entry of this.meshes.values()) entry.ids.length = 0;
    for (const a of aircraft) {
      if (a.phase === 'gone') continue;
      const entry = doors || cut ? this.bodyFor(a, now, rampJob, cut) : this.meshes.get(a.type.id);
      if (!entry || entry.ids.length >= CAPACITY) continue;
      const index = entry.ids.length;
      entry.ids.push(a.id);
      this.displayed.set(a.id, entry);
      this.pose(a, alpha, this.matrix);
      entry.body.setMatrixAt(index, this.matrix);
      if (entry.rig) {
        const p = this.position;
        const radius = Math.hypot(a.type.length/2,a.type.span/2,a.type.height)+3;
        if (!stage || this.visible.contains(p.x,-p.z,p.y,radius)) {
          const v = stage?.camera.matrixWorldInverse.elements;
          // Nearest possible depth. An oblique view of the wingtip can be
          // much closer than the aircraft's centre.
          const depth = v ? -(v[2]*p.x+v[6]*p.y+v[10]*p.z+v[14])-radius : 1;
          this.hardware!.place(a, entry.rig, this.matrix, alpha, now, focal/Math.max(1,depth));
        }
      }
      if (cut && this.room && entry.cutaway) {
        this.roomFrame.visible = true;
        this.roomFrame.matrix.copy(this.matrix);
        this.roomFrame.matrixWorldNeedsUpdate = true;
        this.room.interior.light.place(a, cut.level, a.phase === 'parked' ? undefined : this.matrix);
        const body = this.matrix.clone().invert();
        this.room.interior.reveal(cut.eye.clone().applyMatrix4(body), cut.focus?.clone().applyMatrix4(body).z);
      }
      this.colour.set(a.airline.colour);
      if (entry.livery) {
        entry.livery.setMatrixAt(index, this.matrix);
        entry.livery.setColorAt(index, this.colour);
      } else entry.body.setColorAt(index, this.colour);
      if (lights) this.addLights(lights, entry.lights, a);
    }
    this.hardware?.end();
    for (const entry of this.meshes.values()) {
      for (const mesh of entry.livery ? [entry.body, entry.livery] : [entry.body]) {
        mesh.count = entry.ids.length;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /** Lights of one aircraft, placed with the pose just set in `position` and `quaternion`. */
  private addLights(lights: Lights, at: AircraftGeometry['lights'], a: Aircraft): void {
    const { WHITE, RED, GREEN } = LIGHT_COLOURS;
    const put = (local: THREE.Vector3, colour: readonly [number, number, number], size: number, period = 0, duty = 0, offset = 0): void => {
      this.lamp.copy(local).applyQuaternion(this.quaternion).add(this.position);
      lights.add(this.lamp.x, -this.lamp.z, this.lamp.y, colour, size, period, duty, offset);
    };
    // Each aircraft flashes on its own beat, so a row of them does not blink together.
    const beat = (a.id * 0.37) % 1;
    put(at.left, RED, 1.3);
    put(at.right, GREEN, 1.3);
    put(at.tail, WHITE, 1.1);
    if (RUNNING.has(a.phase)) put(at.beacon, RED, 1.8, 1.3, 0.12, beat);
    if (ON_RUNWAY.has(a.phase)) {
      put(at.left, WHITE, 3.2, 1.1, 0.06, beat);
      put(at.right, WHITE, 3.2, 1.1, 0.06, beat + 0.05);
      put(at.nose, WHITE, 6);
    } else if (TAXIING.has(a.phase)) {
      put(at.nose, WHITE, 3.5);
    }
  }

  /** Project a body-local point (forward, up, right) in place, using the pose drawn this frame. */
  projectPoint(a: Aircraft, point: THREE.Vector3, camera: THREE.Camera): THREE.Vector3 | null {
    const entry = this.displayed.get(a.id);
    if (!entry) return null;
    const index = entry.ids.indexOf(a.id);
    if (index < 0) return null;
    entry.body.getMatrixAt(index, this.matrix);
    return point.applyMatrix4(this.matrix).applyMatrix4(entry.body.matrixWorld).project(camera);
  }

  /** The aircraft drawn under a ray, if any: its id and how far along the ray it was hit. */
  pick(raycaster: THREE.Raycaster): { id: number; distance: number } | null {
    let best = this.hardware?.pick(raycaster) ?? null;
    if (this.room && this.roomFrame.visible) {
      const hits = raycaster.intersectObject(this.roomFrame, true);
      const first = hits.find(h => h.object.visible);
      if (first && (!best || first.distance < best.distance)) best = { id: this.room.owner, distance: first.distance };
    }
    for (const entry of this.meshes.values()) {
      if (!entry.ids.length) continue;
      for (const mesh of entry.livery ? [entry.body, entry.livery] : [entry.body]) {
        // The bounds three.js tests the ray against first are kept from the last time they were
        // worked out; the aircraft have moved since.
        mesh.computeBoundingSphere();
        for (const hit of raycaster.intersectObject(mesh, false)) {
          if (hit.instanceId === undefined || hit.instanceId >= entry.ids.length) continue;
          if (!best || hit.distance < best.distance) best = { id: entry.ids[hit.instanceId], distance: hit.distance };
          break;
        }
      }
    }
    return best;
  }
}
