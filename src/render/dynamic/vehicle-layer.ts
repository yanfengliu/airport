// Draws road vehicles. Near what the camera looks at, each is one of Polyfork's vehicles of its kind
// (chosen by its id), scaled to its length in the simulation and in its own paint; a truck is a
// tractor pulling a short box trailer. Further off, where a model would cover a few pixels, each is a
// light shape of its kind, tinted: one instanced mesh per kind.

import * as THREE from 'three';
import type { Roads } from '../../shared/layout.ts';
import { CONFIG } from '../../sim/config.ts';
import { PATH_RANGE } from '../../sim/roads/lane-path.ts';
import type { Link, RoadNet } from '../../sim/roads/net.ts';
import type { Pose } from '../../sim/roads/pose.ts';
import { VEHICLE_LENGTH, type Vehicle, type VehicleKind } from '../../sim/roads/traffic.ts';
import { LIGHT_COLOURS, type Lights } from '../lights.ts';
import type { Stage } from '../stage.ts';
import { VisibleSpace } from '../visible-space.ts';
import { placement, uploadInstances, type Models } from '../models/library.ts';
import { buildVehicleGeometry } from '../models/vehicles.ts';
import { coupledTrailer } from '../models/trailer.ts';
import { luminousBody, vehicleLights, type VehicleLights } from '../models/vehicle-lights.ts';
import { RoadContact } from './road-contact.ts';
import { BeamObstacles } from './beam-obstacles.ts';
import type { HeadlightBeams } from './headlight-beams.ts';
import { VehicleShade } from './vehicle-shade.ts';

/**
 * Polyfork's vehicles for each kind, with the colour slots that take a vehicle's paint (its body).
 * A truck's second piece is its trailer, drawn `trailer` long behind the tractor.
 */
export const VEHICLE_MODELS: Record<VehicleKind, { id: string; paint: number[] }[]> = {
  car: [
    { id: 'compact-hatchback-386417', paint: [0] },
    { id: 'town-car-56eeb6', paint: [0] },
    { id: 'hatchback-80s-e95554', paint: [0] },
    { id: 'station-wagon-70s-11d67b', paint: [0] },
  ],
  suv: [
    { id: 'family-crossover-suv-42027f', paint: [1] },
    { id: 'pickup-truck-a34bf2', paint: [5] },
  ],
  van: [
    { id: 'family-minivan-924de0', paint: [0] },
    { id: 'boxy-delivery-van-a3ceae', paint: [4] },
  ],
  taxi: [{ id: 'yellow-cab-8df4a0', paint: [1] }],
  shuttle: [{ id: 'campus-shuttle-bus-27dcaa', paint: [0] }],
  bus: [{ id: 'city-bus-49fd97', paint: [2] }],
  truck: [{ id: 'semi-tractor-e9455c', paint: [1] }],
};
export const TRAILER = { id: 'box-trailer-2743e6', paint: [16, 14, 0], length: 8.5 };
/** Vehicles drawn as models: within this share of the camera's distance of what it looks at, at most this far, and only when the camera is nearer than NEAR. */
const NEAR_REACH = 0.9;
const NEAR_REACH_MOST = 900;
const NEAR = 2200;
// A broadside vehicle at 55 body lengths still spans ~26 px at 1080p,
// 42° FOV. A short orbit radius can put this traffic far outside the
// focus circle even though the viewer is in the same intersection.
const EYE_REACH = 55;
/** Of each model, drawn at most. */
const MODEL_CAPACITY = 900;

const HEADLIGHT: readonly [number, number, number] = [1, 0.93, 0.78];
const TAIL: readonly [number, number, number] = [0.40, 0.019, 0.01];

const CAPACITY: Record<VehicleKind, number> = { car: 3200, suv: 1800, van: 700, taxi: 500, shuttle: 260, bus: 160, truck: 500 };

// The axle path can follow an adjoining road through a bend. Allow a
// PATH_RANGE on either side of the join, plus the whole longest vehicle
// for its wheelbase and another for its overhang, lights and tyre shade.
const JOIN_MARGIN = 2 * (PATH_RANGE + Math.max(...Object.values(VEHICLE_LENGTH)));

/** Bound every lane of a mapped link. The lane offset changes linearly
 * across the lanes, so the two outer lanes enclose the ones between. */
function boundLink(net: RoadNet, link: Link) {
  const { pts, mitre } = link;
  const right = Math.max(Math.abs(net.offset(link, 0)), Math.abs(net.offset(link, link.lanes - 1)));
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity, lo = Infinity, hi = -Infinity;
  for (let i = 0, j = 0; i < pts.length; i += 3, j += 2) {
    const dx = Math.abs(mitre[j]) * right, dy = Math.abs(mitre[j + 1]) * right;
    west = Math.min(west, pts[i] - dx);
    east = Math.max(east, pts[i] + dx);
    south = Math.min(south, pts[i + 1] - dy);
    north = Math.max(north, pts[i + 1] + dy);
    lo = Math.min(lo, pts[i + 2]);
    hi = Math.max(hi, pts[i + 2]);
  }
  return { x: (west + east) / 2, y: (north + south) / 2, z: (lo + hi) / 2,
    radius: Math.hypot(east - west, north - south, hi - lo) / 2 + JOIN_MARGIN, frame: -1, visible: true };
}

// Infer active braking from speed loss. Hold the brake in a queue and
// release it at a parked passenger pickup. Ignore slight coasting losses.
function braking(v: Vehicle): boolean {
  return v.pv - v.v >= 0.7 * CONFIG.dt || (v.v < 0.15 && v.stoppedUntil < 0);
}

/** One of Polyfork's vehicles as drawn: its instances, scale and the offset that centres it. */
interface Fleet {
  mesh: THREE.InstancedMesh;
  lamps: VehicleLights;
  levels: THREE.InstancedBufferAttribute;
  count: number;
  /** Uniform scale to the kind's length (a trailer: its own along its length). */
  scale: [number, number, number];
  /** Metres from the model's origin forward to its middle, and half its length, after scaling. */
  middle: number;
  half: number;
}

export class VehicleLayer {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<VehicleKind, THREE.InstancedMesh>();
  private readonly farLamps = new Map<VehicleKind, VehicleLights>();
  private readonly lens = new THREE.Vector3();
  private readonly counts = new Map<VehicleKind, number>();
  private readonly fleets = new Map<VehicleKind, Fleet[]>();
  private trailer: Fleet | null = null;
  private readonly matrix = new THREE.Matrix4();
  private readonly bank = new THREE.Matrix4();
  private readonly colour = new THREE.Color();
  private readonly pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly contact: RoadContact;
  private readonly space = new VisibleSpace();
  private readonly bounds: ReturnType<typeof boundLink>[] = [];
  private network?: RoadNet;
  private frame = 0;
  /** Ground contacts of the truck in both kits. Forward, left, in metres. */
  private readonly truckTread: number[] = [];
  private beams?: HeadlightBeams;

  attachBeams(beams: HeadlightBeams): void {
    this.beams = beams;
    this.group.add(beams.mesh);
  }
  private readonly blockers = new BeamObstacles();
  private readonly shade = new VehicleShade();
  /** Vehicles are skipped when the camera is too far for them to cover a pixel. */
  maxDistance = 9000;
  /** Where not to draw a vehicle: at (x, y), `z` metres up, as on a deck the Arrivals view leaves out (static/cut-away.ts). */
  hidden: ((x: number, y: number, z: number) => boolean) | null = null;

  constructor(models: Models = new Map(), roads?: Roads | RoadContact, beams?: HeadlightBeams) {
    this.contact = roads instanceof RoadContact ? roads : new RoadContact(roads);
    if (beams) this.attachBeams(beams);
    this.group.name = 'vehicles';
    const fleet = (id: string, paint: number[], length: number, stretchOnly = false): Fleet | null => {
      const model = models.get(id);
      if (!model) return null;
      const box = model.info.box;
      const k = length / box[5];
      const scale: [number, number, number] = stretchOnly ? [1, 1, k] : [k, k, k];
      const geometry = id === TRAILER.id ? coupledTrailer(model.geometry, scale[2]) : model.geometry;
      const { body, lamps: levels, material, pairs } = luminousBody(id, geometry, paint, MODEL_CAPACITY);
      const mesh = new THREE.InstancedMesh(body, material, MODEL_CAPACITY);
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, this.colour.set(0xffffff));
      mesh.name = `vehicles-${id}`;
      this.group.add(mesh);
      this.shade.register(mesh);
      return { mesh, levels, lamps: pairs, count: 0, scale, middle: (box[2] + box[5] / 2) * scale[2], half: (box[5] / 2) * scale[2] };
    };
    for (const [kind, list] of Object.entries(VEHICLE_MODELS) as [VehicleKind, { id: string; paint: number[] }[]][]) {
      // A truck's tractor is drawn at its own size, its trailer cut to a pup's length behind it.
      const drawn = list.map((m) => fleet(m.id, m.paint, kind === 'truck' ? (models.get(m.id)?.info.box[5] ?? 1) : VEHICLE_LENGTH[kind])).filter((f): f is Fleet => f !== null);
      if (drawn.length === list.length) this.fleets.set(kind, drawn);
    }
    this.trailer = fleet(TRAILER.id, TRAILER.paint, TRAILER.length, true);
    if (!this.trailer) this.fleets.delete('truck');
    if (this.fleets.size) this.group.add(this.shade.mesh);
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.25, envMapIntensity: 0.8 });
    for (const kind of Object.keys(CAPACITY) as VehicleKind[]) {
      const mesh = new THREE.InstancedMesh(buildVehicleGeometry(kind, VEHICLE_LENGTH[kind]), material, CAPACITY[kind]);
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, this.colour.set(0xffffff));
      mesh.name = `vehicles-${kind}`;
      this.meshes.set(kind, mesh);
      this.farLamps.set(kind, vehicleLights(kind, mesh.geometry));
      this.group.add(mesh);
    }
    const half = VEHICLE_LENGTH.truck / 2;
    const tractor = this.fleets.get('truck')?.[0];
    if (tractor && this.trailer) {
      this.supports(tractor.mesh, half - tractor.half - tractor.middle, tractor.scale[2]);
      this.supports(this.trailer.mesh, -half + this.trailer.half - this.trailer.middle, this.trailer.scale[2]);
    }
    this.supports(this.meshes.get('truck')!, 0);
  }

  /** Collect each corner of the tyre patches once. Detailed models face +Z, distant ones +X. */
  private supports(mesh: THREE.InstancedMesh, offset: number, scale?: number): void {
    const p = mesh.geometry.getAttribute('position');
    const seen = new Set<string>();
    for (let i = 0; i < p.count; i += 1) {
      if (p.getY(i) > 0.005) continue;
      const along = scale === undefined ? p.getX(i) : offset + scale * p.getZ(i);
      const left = scale === undefined ? -p.getZ(i) : p.getX(i);
      const key = along + ',' + left;
      if (seen.has(key)) continue;
      this.truckTread.push(along, left);
      seen.add(key);
    }
  }

  /**
   * Draw the vehicles `alpha` of the way through the step last made, each where `poseOf` puts it
   * then (`VehiclePoser.pose`). With `lights`, each also shows head and tail lights. (`focusX`,
   * `focusY`) is what the camera looks at. Keep detail both there and
   * near the lens itself (`eye` in the renderer's world coordinates).
   * Supply the current stage and the poser's road network to cull traffic
   * outside the view and the shadow map.
   */
  update(vehicles: readonly Vehicle[], poseOf: (vehicle: Vehicle, share: number, out: Pose) => unknown, alpha: number, cameraDistance: number, lights: Lights | null = null, focusX = 0, focusY = 0, eye?: THREE.Vector3,
    stage?: Pick<Stage, 'camera' | 'sun'>, net?: RoadNet): void {
    // Skip work before solving a curved lane path. At a distant overview
    // almost the entire road network is in view. With dipped beams on,
    // keep all vehicles for the beam obstruction and lamp passes.
    const clip = stage && !lights?.running && cameraDistance <= NEAR && alpha >= 0 && alpha <= 1;
    if (clip) {
      this.space.begin(stage);
      if (this.network !== net) {
        this.network = net;
        this.bounds.length = 0;
      }
      this.frame++;
    }
    if (this.beams) {
      this.beams.begin(eye);
      this.blockers.begin(eye);
    }
    for (const kind of this.meshes.keys()) this.counts.set(kind, 0);
    for (const list of this.fleets.values()) for (const f of list) f.count = 0;
    if (this.trailer) this.trailer.count = 0;
    const reach = cameraDistance <= NEAR && this.fleets.size ? Math.min(NEAR_REACH_MOST, cameraDistance * NEAR_REACH) : -1;
    if (cameraDistance <= this.maxDistance) {
      const m = this.matrix.elements;
      const pose = this.pose;
      for (const v of vehicles) {
        // Preserve all brake lamps. A bumper still on the preceding link,
        // or carrying a lane change through the junction, needs a full pose.
        const canCull = clip && !(lights && braking(v));
        if (canCull && net && v.ps >= 0 && v.ps <= v.s && v.pcarry >= 1 && v.s <= net.links[v.link].len) {
          const box = this.bounds[v.link] ??= boundLink(net, net.links[v.link]);
          if (box.frame !== this.frame) {
            box.frame = this.frame;
            box.visible = this.space.contains(box.x, box.y, box.z, box.radius);
          }
          if (!box.visible) continue;
        }
        poseOf(v, alpha, pose);
        const { x, y, heading } = pose;
        // A long link can pass through the view with all its traffic
        // outside. Keep room for the trailer, deck lift and tyre shade.
        if (canCull && !this.space.contains(x, y, pose.z, v.length + 4)) continue;
        if (this.hidden?.(x, y, pose.z)) continue;
        const c = Math.cos(heading);
        const s = Math.sin(heading);
        // Outer wheel groups on both sets of models, including the truck's trailer.
        this.contact.fit(x, y, pose.z, c, s, v.length * (v.kind === 'truck' ? 0.42 : 0.3), v.kind === 'truck' ? this.truckTread : undefined);
        const { height: z, cos, sin } = this.contact;
        const list = this.fleets.get(v.kind);
        const inFocus = reach >= 0 && (x - focusX) ** 2 + (y - focusY) ** 2 <= reach * reach;
        const nearEye = eye && (x - eye.x) ** 2 + (y + eye.z) ** 2 + (z - eye.y) ** 2 <= (v.length * EYE_REACH) ** 2;
        if (list && (inFocus || nearEye) && this.model(v, list, x, y, z, heading, c, s, lights)) continue;
        const mesh = this.meshes.get(v.kind)!;
        const index = this.counts.get(v.kind)!;
        if (index >= CAPACITY[v.kind]) continue;
        this.counts.set(v.kind, index + 1);
        // The simple models face +X. Pitch forward up the grade, then turn towards -Z.
        m[0] = c * cos;
        m[1] = sin;
        m[2] = -s * cos;
        m[3] = 0;
        m[4] = -c * sin;
        m[5] = cos;
        m[6] = s * sin;
        m[7] = 0;
        m[8] = s;
        m[9] = 0;
        m[10] = c;
        m[11] = 0;
        m[12] = x;
        m[13] = z;
        m[14] = -y;
        m[15] = 1;
        if (this.contact.roll) this.matrix.multiply(this.bank.makeRotationX(this.contact.roll));
        mesh.setMatrixAt(index, this.matrix);
        mesh.setColorAt(index, this.colour.set(v.colour));
        if (lights) this.lamps(lights, this.farLamps.get(v.kind)!, v, heading);
      }
    }
    for (const [kind, mesh] of this.meshes) {
      mesh.count = this.counts.get(kind)!;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    for (const f of [...[...this.fleets.values()].flat(), ...(this.trailer ? [this.trailer] : [])]) {
      f.mesh.count = f.count;
      uploadInstances(f.levels, f.count);
      f.mesh.instanceMatrix.needsUpdate = true;
      if (f.mesh.instanceColor) f.mesh.instanceColor.needsUpdate = true;
    }
    if (this.fleets.size) this.shade.update();
    if (this.beams) {
      if (lights?.running) this.blockers.project(this.beams);
      this.beams.end(lights?.running ?? 0);
    }
  }

  /**
   * One vehicle as one of its kind's models, its middle on the vehicle's point; a truck's tractor at
   * the front of the truck's length and its trailer at the back. False if the model's instances are
   * used up.
   */
  private model(v: Vehicle, list: Fleet[], x: number, y: number, z: number, heading: number, c: number, s: number, lights: Lights | null): boolean {
    const f = list[v.id % list.length];
    if (f.count >= MODEL_CAPACITY) return false;
    this.colour.set(v.colour);
    // Where the model's middle goes, ahead of the vehicle's point; its origin is that less its middle.
    const middle = v.kind === 'truck' ? v.length / 2 - f.half : 0;
    const along = middle - f.middle;
    const { pitch, cos, sin, roll } = this.contact;
    placement(this.matrix, x + c * cos * along, y + s * cos * along, z + sin * along, heading, f.scale[0], f.scale[1], f.scale[2], -pitch);
    // These models face +Z. The tractor and trailer share the same roll about that axis.
    if (roll) this.matrix.multiply(this.bank.makeRotationZ(roll));
    f.mesh.setMatrixAt(f.count, this.matrix);
    f.mesh.setColorAt(f.count, this.colour);
    if (lights) this.lamps(lights, f.lamps, v, heading, f);
    else f.levels.setXY(f.count, 0, 0);
    f.count += 1;
    if (v.kind === 'truck' && this.trailer && this.trailer.count < MODEL_CAPACITY) {
      const t = this.trailer;
      const back = -v.length / 2 + t.half - t.middle;
      placement(this.matrix, x + c * cos * back, y + s * cos * back, z + sin * back, heading, t.scale[0], t.scale[1], t.scale[2], -pitch);
      if (roll) this.matrix.multiply(this.bank);
      t.mesh.setMatrixAt(t.count, this.matrix);
      t.mesh.setColorAt(t.count, this.colour);
      if (lights) this.lamps(lights, t.lamps, v, heading, t);
      else t.levels.setXY(t.count, 0, 0);
      t.count += 1;
    }
    return true;
  }

  /** Use each body's actual placement, including the bank, pitch, and trailer stretch. */
  private lamps(lights: Lights, lamps: VehicleLights, v: Vehicle, heading: number, fleet?: Fleet): void {
    const p = this.lens;
    if (lights.running && this.beams && lamps.front.length) {
      this.blockers.add(v, this.pose, this.contact, lamps.front, this.matrix);
    }
    if (lights.running) for (const lens of lamps.front) {
      p.copy(lens).applyMatrix4(this.matrix);
      lights.road(p, HEADLIGHT, 0.72, heading, this.contact.pitch);
    }
    const brake = braking(v);
    if (fleet) fleet.levels.setXY(fleet.count, lights.running, brake ? 1.12 : lights.running * 0.3);
    if (!lights.running && !brake) return;
    const size = (lamps.rear.length === 4 ? 0.32 : 0.45) * (brake ? 1.38 : 1);
    for (const lens of lamps.rear) {
      p.copy(lens).applyMatrix4(this.matrix);
      lights.road(p, brake ? LIGHT_COLOURS.RED : TAIL, size, heading + Math.PI, -this.contact.pitch, brake);
    }
  }
}
