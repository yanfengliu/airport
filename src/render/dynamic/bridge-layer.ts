// Draws the moving ends of the jet bridges: pulled back from the stand while no aircraft is there,
// out to the door once one has parked, and back again when its doors close, so that no aircraft
// taxis in or pushes back through its bridge. Each is the moving half of Polyfork's jet bridge
// (its fixed half is drawn with the static world, src/render/static/bridges.ts): the telescoping
// tunnel, turning on the rotunda and drawn out or in to reach the aircraft, sloping from the
// rotunda's floor to the sill of the aircraft's door; the cab, turning on its drum at the tunnel's
// end square to the door as it reaches it, so that a bridge coming from ahead of the aircraft does
// not run over its nose; and the lift under the tunnel's end, its wheels on the ground, its legs
// drawn out and its columns rising with the tunnel. Without the models, plain boxes.

import { lightWalkway } from '../bridge-light.ts';
import * as THREE from 'three';
import { airframe } from '../../shared/airframe.ts';
import { bridgeExtension, DOOR_GAP, doorFor, parkedDrum, sillPlateLength, tunnelSpan } from '../../shared/jet-bridge.ts';
export { doorFor } from '../../shared/jet-bridge.ts';
import { JointWalls, jointRoofAndFloor } from './joint-walls.ts';
import { sillPlates } from './sill-plate.ts';
import { bridgeLanding } from './bridge-landings.ts';
import type { Aircraft } from '../../sim/airside/aircraft.ts';
import { MeshBuilder, box } from '../builder.ts';
import { flatMaterial, type Model, type Models } from '../models/library.ts';
import { fallbackGallery, fallbackLanding, BRIDGE_PARTS, BRIDGE_STEEL, JET_BRIDGE, type BridgeEnd } from '../static/bridges.ts';

/** The legs of the lift are never drawn shorter than this share of their length as made. */
const LEGS_LEAST = 0.1;

/** The moving parts of Polyfork's bridge, each drawn once per bridge end. */
interface Parts {
  rotor: THREE.InstancedMesh;
  landing: THREE.InstancedMesh;
  tunnel: THREE.InstancedMesh;
  cab: THREE.InstancedMesh;
  wheels: THREE.InstancedMesh;
  legs: THREE.InstancedMesh;
  lift: THREE.InstancedMesh;
}

/** Without the models: a walkway, the cab, and a post under the walkway's end. */
interface Boxes {
  tunnel: THREE.InstancedMesh;
  cab: THREE.InstancedMesh;
  post: THREE.InstancedMesh;
}

export class BridgeLayer {
  readonly group = new THREE.Group();
  private readonly ends: readonly BridgeEnd[];
  private readonly stowed: readonly ReturnType<typeof parkedDrum>[];
  /** Polyfork's bridge's moving parts, when the models loaded; else the boxes. */
  private readonly parts: Parts | null;
  private readonly boxes: Boxes | null;
  /** How far out each end is, 0 pulled back to 1 at the door. */
  private readonly out: Float32Array;
  /** Where each end reaches to at the door: the last aircraft's door, or as mapped before any. */
  private readonly doorX: Float64Array;
  private readonly doorY: Float64Array;
  /** The way out from the fuselage's side at that door, and the height of its sill. */
  private readonly sideX: Float64Array;
  private readonly sideY: Float64Array;
  private readonly sill: Float32Array;
  private readonly rotundaWalls: JointWalls | null;
  private readonly cabWalls: JointWalls;
  private readonly plates: THREE.InstancedMesh;
  private readonly shoulders: THREE.InstancedMesh;
  private readonly matrix = new THREE.Matrix4();
  private readonly parked = new Map<string, Aircraft>();

  constructor(ends: readonly BridgeEnd[], models: Models = new Map()) {
    this.ends = ends;
    this.stowed = ends.map(parkedDrum);
    this.out = new Float32Array(ends.length);
    this.doorX = Float64Array.from(ends, (e) => e.x1);
    this.doorY = Float64Array.from(ends, (e) => e.y1);
    // Initial target before the first visitor. At zero extension only the stowed pose matters.
    this.sideX = Float64Array.from(ends, (e) => -(e.x1 - e.x0) / (Math.hypot(e.x1 - e.x0, e.y1 - e.y0) || 1));
    this.sideY = Float64Array.from(ends, (e) => -(e.y1 - e.y0) / (Math.hypot(e.x1 - e.x0, e.y1 - e.y0) || 1));
    this.sill = new Float32Array(ends.length).fill(JET_BRIDGE.cabFloor);
    this.group.name = 'jet-bridge-ends';
    const capacity = Math.max(1, ends.length);
    const got = Object.fromEntries(Object.entries(BRIDGE_PARTS).map(([part, id]) => [part, models.get(id)])) as Record<keyof typeof BRIDGE_PARTS, Model | undefined>;
    let meshes: THREE.InstancedMesh[];
    this.rotundaWalls = got.rotunda ? new JointWalls(got.rotunda.geometry, JET_BRIDGE.linkFloor, JET_BRIDGE.rotunda, lightWalkway(flatMaterial(), 'rotunda'), capacity, true) : null;
    if (this.rotundaWalls) this.group.add(this.rotundaWalls.group);
    if (got.tunnel && got.cab && got.wheels && got.legs && got.lift) {
      const material = flatMaterial();
      const plate = lightWalkway(flatMaterial(), 'plate');
      const cab = lightWalkway(flatMaterial(), 'cab');
      const mesh = (model: Model, name: string, paint = material): THREE.InstancedMesh => {
        const m = new THREE.InstancedMesh(model.geometry, paint, capacity);
        m.name = name;
        return m;
      };
      this.parts = {
        rotor: bridgeLanding(JET_BRIDGE.tunnel[0] - JET_BRIDGE.rotunda, capacity, plate),
        landing: bridgeLanding(JET_BRIDGE.drum - JET_BRIDGE.tunnel[1], capacity, plate),
        tunnel: mesh(got.tunnel, 'jet-bridge-tunnels', lightWalkway(flatMaterial(), 'tunnel')), cab: mesh(got.cab, 'jet-bridge-cabs', cab),
        wheels: mesh(got.wheels, 'jet-bridge-wheels'), legs: mesh(got.legs, 'jet-bridge-legs'), lift: mesh(got.lift, 'jet-bridge-lifts'),
      };
      this.cabWalls = new JointWalls(got.cab.geometry, JET_BRIDGE.cabFloor, JET_BRIDGE.drum, cab, capacity);
      this.parts.cab.geometry = jointRoofAndFloor(got.cab.geometry, JET_BRIDGE.cabFloor);
      this.boxes = null;
      meshes = Object.values(this.parts);
    } else {
      const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 });
      // A walkway one metre long, stretched to length per bridge; the post at the outer end.
      const walkway = new MeshBuilder();
      fallbackGallery(walkway, 0, 0, 0.5, 1.55, 0);
      const post = new MeshBuilder();
      box(post, 0, 0, 0, 1, 0.45, 0.45, 0, BRIDGE_STEEL, BRIDGE_STEEL);
      const cab = new MeshBuilder();
      const halfCab = (JET_BRIDGE.door - JET_BRIDGE.drum) / 2;
      fallbackGallery(cab, 0, 0, halfCab, 1.75, 0);
      fallbackLanding(cab, -halfCab, 0, JET_BRIDGE.drum - JET_BRIDGE.tunnel[1]);
      this.parts = null;
      const paint = lightWalkway(material.clone(), 'plate');
      this.boxes = { tunnel: new THREE.InstancedMesh(walkway.build(), paint, capacity), cab: new THREE.InstancedMesh(cab.build(), paint, capacity), post: new THREE.InstancedMesh(post.build(), material, capacity) };
      this.cabWalls = new JointWalls(this.boxes.cab.geometry, 0, -halfCab, paint, capacity);
      this.boxes.cab.geometry = jointRoofAndFloor(this.boxes.cab.geometry, 0);
      this.boxes.tunnel.name = 'jet-bridge-fallback-tunnels';
      this.boxes.cab.name = 'jet-bridge-fallback-cabs';
      this.boxes.post.name = 'jet-bridge-fallback-posts';
      meshes = Object.values(this.boxes);
    }
    this.group.add(this.cabWalls.group);
    const finish = lightWalkway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.35 }), 'plate');
    this.plates = sillPlates(capacity, finish, 'tongue');
    this.shoulders = sillPlates(capacity, finish, 'shoulders');
    this.group.add(this.plates, this.shoulders);
    for (const mesh of meshes) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = ends.length;
      this.group.add(mesh);
    }
  }

  /** Move each end towards where its stand's aircraft needs it, at simulated time `now`. */
  update(aircraft: readonly Aircraft[], now: number): void {
    this.parked.clear();
    for (const a of aircraft) if (a.phase === 'parked') this.parked.set(a.visit.stand, a);
    // From the middle of the cab's drum to its face at the door.
    const cabLength = JET_BRIDGE.door - JET_BRIDGE.drum;

    this.rotundaWalls?.begin();
    this.cabWalls.begin();
    let plates = 0;
    this.ends.forEach((end, i) => {
      const at = this.parked.get(end.stand);
      if (at) {
        const door = doorFor(at, end.x0, end.y0);
        this.doorX[i] = door.x;
        this.doorY[i] = door.y;
        this.sideX[i] = door.nx;
        this.sideY[i] = door.ny;
        this.sill[i] = airframe(at.type).doors.front.sill;
      }
      this.out[i] = at ? bridgeExtension(at.visit, now) : 0;
      const { x: restX, y: restY } = this.stowed[i];
      // Out, the tunnel's tip (with the models, the middle of the cab's drum) is a cab's length off
      // the side of the fuselage at the door.
      const reachX = this.doorX[i] + this.sideX[i] * cabLength;
      const reachY = this.doorY[i] + this.sideY[i] * cabLength;
      const tipX = restX + (reachX - restX) * this.out[i];
      const tipY = restY + (reachY - restY) * this.out[i];
      const length = Math.max(0.5, Math.hypot(tipX - end.x0, tipY - end.y0));
      const c = (tipX - end.x0) / length;
      const s = (tipY - end.y0) / length;
      // The cab: along the tunnel while pulled back, turning square to the door as it reaches it.
      let kx = c + (-this.sideX[i] - c) * this.out[i];
      let ky = s + (-this.sideY[i] - s) * this.out[i];
      const k = Math.hypot(kx, ky) || 1;
      kx /= k;
      ky /= k;
      // Slide out over the final part of docking. The tongue reaches the
      // recessed sill. Its shoulders stop at the outer sides of the hull.
      if (at && !at.visit.doorsClosed && this.out[i] > 0.9) {
        const deployed = Math.min(1, (this.out[i] - 0.9) / 0.1);
        const span = sillPlateLength(at.type) * deployed;
        const h = end.height + (this.sill[i] - end.height) * this.out[i];
        this.matrix.set(kx * span, 0, ky, tipX + kx * cabLength, 0, 1, 0, h, -ky * span, 0, kx, -(tipY + ky * cabLength), 0, 0, 0, 1);
        this.plates.setMatrixAt(plates, this.matrix);
        this.matrix.elements[0] = kx * DOOR_GAP * deployed;
        this.matrix.elements[2] = -ky * DOOR_GAP * deployed;
        this.shoulders.setMatrixAt(plates++, this.matrix);
      }
      if (this.parts) this.place(this.parts, i, end, tipX, tipY, length, c, s, kx, ky);
      else if (this.boxes) this.placeBoxes(this.boxes, i, end, tipX, tipY, length, c, s, kx, ky);
      // The model's +z points to the right of its heading, so the map angle changes sign
      // in the joint's local frame. Only the panels actually facing the mating tunnel open.
      const tunnelHeading = Math.atan2(s, c), cabHeading = Math.atan2(ky, kx);
      const fixedHeading = end.fixedHeading ?? Math.atan2(end.y1 - end.y0, end.x1 - end.x0);
      if (this.rotundaWalls) {
        const fx = Math.cos(fixedHeading), fy = Math.sin(fixedHeading), r = JET_BRIDGE.rotunda;
        this.matrix.set(fx, 0, fy, end.x0 - fx*r, 0, 1, 0, end.height - JET_BRIDGE.linkFloor,
          -fy, 0, fx, -(end.y0 - fy*r), 0, 0, 0, 1);
        this.rotundaWalls.add(fixedHeading - tunnelHeading, this.matrix);
      }
      (this.parts?.cab ?? this.boxes!.cab).getMatrixAt(i, this.matrix);
      this.cabWalls.add(cabHeading - tunnelHeading + Math.PI, this.matrix);
    });
    this.plates.count = this.shoulders.count = plates;
    this.plates.boundingSphere = this.shoulders.boundingSphere = null;
    this.rotundaWalls?.end();
    this.cabWalls.end();
    for (const mesh of this.group.children) if (mesh instanceof THREE.InstancedMesh) mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Polyfork's parts for end `i`, the tunnel from the rotunda at the pivot to its tip at the middle
   * of the cab's drum, `length` away along (c, s); the cab facing (kx, ky). The model's x runs along
   * the bridge, its y up and its z across to the right.
   */
  private place(parts: Parts, i: number, end: BridgeEnd, tipX: number, tipY: number, length: number, c: number, s: number, kx: number, ky: number): void {
    const J = JET_BRIDGE;
    const [back, front] = J.tunnel;
    const made = front - back;
    // The tunnel is drawn out or in between the rotunda and the drum: the model's x goes to
    // `b + x * sx` metres along from the pivot.
    const span = tunnelSpan(length);
    const sx = (span.front - span.back) / made;
    const b = span.back - back * sx;
    // Both ends have a level landing. Account for the downward grade already in the source tunnel.
    const cabHeight = end.height + (this.sill[i] - end.height) * this.out[i];
    const base = end.height - J.linkFloor;
    const rise = cabHeight - J.cabFloor;
    const slope = (rise - base) / made;
    const m = this.matrix;
    m.set(c * sx, 0, s, end.x0 + c * b, slope, 1, 0, base - slope * back, -s * sx, 0, c, -(end.y0 + s * b), 0, 0, 0, 1);
    parts.tunnel.setMatrixAt(i, m);
    // The two level landing plates face each other along the tunnel.
    m.set(c, 0, s, end.x0, 0, 1, 0, end.height, -s, 0, c, -end.y0, 0, 0, 0, 1);
    parts.rotor.setMatrixAt(i, m);
    m.set(-c, 0, -s, tipX, 0, 1, 0, cabHeight, s, 0, -c, -tipY, 0, 0, 0, 1);
    parts.landing.setMatrixAt(i, m);
    // The cab turns on the middle of its drum, at the tip, its floor raised with the tunnel's front.
    m.set(kx, 0, ky, tipX - kx * J.drum, 0, 1, 0, rise, -ky, 0, kx, -(tipY - ky * J.drum), 0, 0, 0, 1);
    parts.cab.setMatrixAt(i, m);
    // The lift where the model has it along the tunnel, not drawn out: its wheels on the ground,
    // its columns raised with the tunnel above them, and its legs reaching up to the columns.
    const a = b + (sx - 1) * J.lift;
    const [legsFrom, legsTo] = J.legs;
    const up = Math.max(-(1 - LEGS_LEAST) * (legsTo - legsFrom), base + slope * (J.lift - back));
    const ox = end.x0 + c * a;
    const oy = end.y0 + s * a;
    m.set(c, 0, s, ox, 0, 1, 0, 0, -s, 0, c, -oy, 0, 0, 0, 1);
    parts.wheels.setMatrixAt(i, m);
    m.set(c, 0, s, ox, 0, 1, 0, up, -s, 0, c, -oy, 0, 0, 0, 1);
    parts.lift.setMatrixAt(i, m);
    const tall = (legsTo - legsFrom + up) / (legsTo - legsFrom);
    m.set(c, 0, s, ox, 0, tall, 0, legsFrom * (1 - tall), -s, 0, c, -oy, 0, 0, 0, 1);
    parts.legs.setMatrixAt(i, m);
  }

  /** The plain boxes for end `i`: a walkway stretched from the pivot to the tip, a post there, the cab beyond. */
  private placeBoxes(boxes: Boxes, i: number, end: BridgeEnd, tipX: number, tipY: number, length: number, c: number, s: number, kx: number, ky: number): void {
    const m = this.matrix;
    const cab = JET_BRIDGE.door - JET_BRIDGE.drum;
    const h = end.height + (this.sill[i] - end.height) * this.out[i];
    const span = tunnelSpan(length);
    const run = span.front - span.back;
    const mid = (span.back + span.front) / 2;
    m.set(c * run, 0, s, end.x0 + c * mid, h - end.height, 1, 0, (end.height + h) / 2, -s * run, 0, c, -(end.y0 + s * mid), 0, 0, 0, 1);
    boxes.tunnel.setMatrixAt(i, m);
    m.set(c, 0, s, tipX, 0, h - 0.15, 0, 0, -s, 0, c, -tipY, 0, 0, 0, 1);
    boxes.post.setMatrixAt(i, m);
    // Include the landing behind the drum so it meets the tunnel when the cab is turned.
    const cx = tipX + kx * cab / 2, cy = tipY + ky * cab / 2;
    m.set(kx, 0, ky, cx, 0, 1, 0, h, -ky, 0, kx, -cy, 0, 0, 0, 1);
    boxes.cab.setMatrixAt(i, m);
  }
}
