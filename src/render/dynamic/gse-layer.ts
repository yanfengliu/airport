// Draws the ground equipment round each parked aircraft, where gse-places.ts puts it as the
// turnaround goes: each piece one of Polyfork's vehicles, flat-shaded and coloured as it was made,
// with the registered crew, cases and containers placed from each flight's current work. The
// transfer receipts and their ownership come from the simulation.
// Without the models (they did not load) no equipment is drawn.

import * as THREE from 'three';
import type { Aircraft } from '../../sim/airside/aircraft.ts';
import type { RampJobLookup } from '../../shared/ramp-baggage.ts';
import { claimPalm, withClaimMotions } from '../models/claim-motion.ts';
import { rampWorker } from '../models/foundry-wardrobe.ts';
import { holdWorker } from './hold-reach.ts';
import { CASE_GRIP } from './claim-case.ts';
import { emptyBaggageCart, transferPlate, workingLoader } from './rig-geometry.ts';
import { stackSeparation } from './cart-stack.ts';
import { checkedBack, checkedGeometry, LuggageBatches } from '../models/luggage.ts';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { gears } from '../../shared/aircraft-gear.ts';
import { angleDiff } from '../../shared/geo.ts';
import { AircraftGroundShade } from './aircraft-ground-shade.ts';
import { noseSteering, taxiSample } from './aircraft-motion.ts';
import { uploadInstances, Crowd, OUTFITS, flatMaterial, outfitTable, placement, type Models } from '../models/library.ts';
import { GSE_MODELS, LOW_STAIRS, gseAround, type GseKind, type GsePlace } from './gse-places.ts';

const KINDS = Object.keys(GSE_MODELS) as GseKind[];
/** Pieces of each kind drawn at most: the trains have several cars, and two containers to a dolly. */
const CAPACITY: Partial<Record<GseKind, number>> = { cart: 500, dolly: 500, uld: 1000, bagtug: 300 };
const CAPACITY_REST = 220;
/** Seconds of one cycle of the characters' built-in Idle clip. */
const IDLE_SECONDS = 2.5;

/** A small hash of two numbers, for each person's own outfit and moment in the idle. */
function mix(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  return (h >>> 0) % 100000;
}

/** A copy of the stairs truck with its platform at a narrow-body's door (LOW_STAIRS). */
function lowStairs(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const low = geometry.clone();
  const position = low.getAttribute('position') as THREE.BufferAttribute;
  const k = (LOW_STAIRS.to - LOW_STAIRS.from) / (LOW_STAIRS.platform - LOW_STAIRS.from);
  for (let i = 0; i < position.count; i += 1) {
    const y = position.getY(i);
    if (y > LOW_STAIRS.from) position.setY(i, LOW_STAIRS.from + (y - LOW_STAIRS.from) * k);
  }
  position.needsUpdate = true;
  low.computeVertexNormals();
  low.computeBoundingSphere();
  return low;
}

/** Use one indexed batch per mechanism, whatever the aircraft type. */
function assembly(parts: [THREE.BufferGeometry, number][]): THREE.BufferGeometry {
  for (const [g, hex] of parts) {
    const colour = new THREE.Color(hex);
    const values = new Float32Array(3 * g.getAttribute('position').count);
    for (let i = 0; i < values.length; i += 3) colour.toArray(values, i);
    g.setAttribute('color', new THREE.BufferAttribute(values, 3));
  }
  return mergeGeometries(parts.map(([g]) => g));
}

const yellow = 0xf7ae17, steel = 0x505964, tyre = 0x292d33;

/** Local z ±0.5 mark the axle and hitch pin. The raised handling wheels
 * hang beside the shaft while the tug is attached. */
function towbar(): THREE.BufferGeometry {
  const parts: [THREE.BufferGeometry, number][] = [];
  const tube = (z: number, r: number, length: number, hex: number) => {
    parts.push([new THREE.CylinderGeometry(r, r, length, 12).rotateX(Math.PI / 2).translate(0, 0, z), hex]);
  };
  tube(0, .084, 4.44, yellow);
  tube(-2.29, .082, .24, steel);
  tube(2.29, .048, .22, steel);
  for (const s of [-1, 1]) {
    tube(s * 2.13, .102, .12, steel);
    tube(s * 1.92, .086, .10, 0xf6f4db);
    tube(s * .16, .10, .065, steel);
    parts.push([new THREE.BoxGeometry(.025, .135, .25).translate(s * .075, 0, -2.425), steel]);
    parts.push([new THREE.BoxGeometry(.06, .19, .07).translate(s * .115, -.064, 0), yellow]);
    parts.push([new THREE.CylinderGeometry(.14, .14, .079, 14).rotateZ(Math.PI / 2).translate(s * .264, -.12, 0), tyre]);
    parts.push([new THREE.CylinderGeometry(.071, .071, .09, 10).rotateZ(Math.PI / 2).translate(s * .264, -.12, 0), yellow]);
  }
  parts.push([new THREE.CylinderGeometry(.029, .029, .65, 8).rotateZ(Math.PI / 2).translate(0, -.12, 0), steel]);
  parts.push([new THREE.BoxGeometry(.073, .033, .08).translate(0, 0, 2.415), steel]);
  parts.push([new THREE.TorusGeometry(.056, .014, 6, 16).rotateX(Math.PI / 2).translate(0, 0, 2.5), steel]);
  return assembly(parts).scale(1, 1, .2);
}

const rollerHeight = .32, rollerRadius = .125;

/** A transverse shaft in the open bay of the towbarless tractor. */
function grip(): THREE.BufferGeometry {
  const cylinder = (r: number, width: number, x: number) =>
    new THREE.CylinderGeometry(r, r, width, 14).rotateZ(Math.PI / 2).translate(x, 0, 0);
  return assembly([
    [cylinder(.065, 2.08, 0), steel],
    [cylinder(rollerRadius, .57, -.42), tyre], [cylinder(rollerRadius, .57, .42), tyre],
    [cylinder(.109, .08, -.75), yellow], [cylinder(.109, .08, .75), yellow],
  ]);
}

export interface DrawnRampCrew {
  key: string;
  kind: GseKind;
  aircraftId: number;
  visitId: number;
  x: number;
  y: number;
  h: number;
}

export class GseLayer {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<GseKind, THREE.InstancedMesh>();
  /** The ramp staff, posed: one crowd for each kind of person. */
  private readonly crowds = new Map<GseKind, Crowd>();
  private now = 0;
  private readonly counts = new Map<GseKind, number>();
  private readonly matrix = new THREE.Matrix4();
  private readonly grips?: THREE.InstancedMesh;
  private readonly shade = new AircraftGroundShade('tow-contact', 12 * CAPACITY_REST);
  private readonly remote: ReadonlySet<string>;
  private readonly places: GsePlace[] = [];
  private readonly morph = new THREE.Mesh();
  private readonly palm = new THREE.Vector3();
  private readonly hatchPalm = new THREE.Vector3();
  private readonly grip = new THREE.Vector3();
  private readonly cases: LuggageBatches;
  private readonly models: Models;
  private pickBagCap = 2200;
  private pickBagCount = 0;
  private pickBagId = new Float64Array(2200);
  private pickBagPos = new Float32Array(2200 * 3);
  private pickCrew: DrawnRampCrew[] = [];
  /** Equipment is skipped when the camera is too far for it to cover a pixel. */
  maxDistance = 2600;

  /** `remote` lists the stands with no jet bridge, where passengers use stairs. */
  constructor(remote: ReadonlySet<string>, models: Models) {
    this.remote = remote;
    this.models = models;
    this.cases = new LuggageBatches(models, 'gse-case', 2200);
    this.group.add(this.cases.group, this.shade);
    this.morph.morphTargetInfluences = [0];
    this.group.name = 'ground-equipment';
    const material = flatMaterial();
    let seed = 11;
    for (const kind of KINDS) {
      if (kind === 'case') continue;
      const id = GSE_MODELS[kind].id;
      const model = kind==='handler' || kind==='holdHandler' ? rampWorker(models) : id ? models.get(id) : null;
      if (id && !model) continue;
      if (GSE_MODELS[kind].person) {
        if (!model?.poses) continue;
        const crowd = new Crowd(kind === 'handler' ? withClaimMotions(model) : kind === 'holdHandler' ? holdWorker(model) : model, CAPACITY[kind] ?? CAPACITY_REST, outfitTable(model, true, (seed += 1)));
        crowd.mesh.castShadow = true;
        crowd.mesh.name = `gse-${kind}`;
        this.crowds.set(kind, crowd);
        this.group.add(crowd.mesh);
        continue;
      }
      let geometry: THREE.BufferGeometry;
      if (kind === 'towbar') geometry = towbar();
      else if (kind === 'lip' || kind === 'rollers') geometry = transferPlate();
      else if (kind === 'stairsLow') geometry = lowStairs(model!.geometry);
      else if (kind === 'loader' || kind === 'kloader') geometry = workingLoader(model!.geometry, kind === 'kloader');
      else if (kind === 'cart') geometry = emptyBaggageCart(model!.geometry);
      else geometry = model!.geometry;
      const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY[kind] ?? CAPACITY_REST);
      // Three sizes the instance morph texture from the current draw count on its first write.
      if (geometry.morphAttributes.position) mesh.setMorphAt(0, this.morph);
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.name = `gse-${kind}`;
      if (kind === 'towbarless') {
        const grips = this.grips = new THREE.InstancedMesh(grip(), material, 2 * CAPACITY_REST);
        grips.name = 'gse-grip';
        grips.count = 0;
        grips.castShadow = grips.receiveShadow = true;
        grips.frustumCulled = false;
        grips.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(grips);
      }
      this.meshes.set(kind, mesh);
      this.counts.set(kind, 0);
      this.group.add(mesh);
    }
  }

  /** Drawn ramp suitcases with real caseIds on belt loaders and stand carts. */
  drawnBags(): { count: number; id: Float64Array; pos: Float32Array } {
    return { count: this.pickBagCount, id: this.pickBagId, pos: this.pickBagPos };
  }

  /** Last drawn world position of ramp suitcase `id`, or null. */
  positionOfBag(id: number): { x: number; y: number; h: number } | null {
    for (let i = 0; i < this.pickBagCount; i += 1) {
      if (this.pickBagId[i] === id) {
        const o = i * 3;
        return { x: this.pickBagPos[o], y: this.pickBagPos[o + 1], h: this.pickBagPos[o + 2] };
      }
    }
    return null;
  }

  /** Drawn outdoor ramp workers around parked aircraft on the last frame. */
  drawnCrew(): readonly DrawnRampCrew[] {
    return this.pickCrew;
  }

  /** Last drawn world position of ramp worker `key`, or null. */
  positionOfCrew(key: string): DrawnRampCrew | null {
    return this.pickCrew.find((c) => c.key === key) ?? null;
  }

  /** Place the equipment for every aircraft at `now`; `alpha` eases between simulation steps. */
  update(aircraft: readonly Aircraft[], now: number, alpha: number, cameraDistance: number, rampJob?: RampJobLookup): void {
    for (const kind of this.meshes.keys()) this.counts.set(kind, 0);
    if (this.grips) this.grips.count = 0;
    this.shade.begin();
    for (const crowd of this.crowds.values()) crowd.begin();
    this.cases.begin();
    this.pickBagCount = 0;
    this.pickCrew.length = 0;
    this.now = now;
    if (cameraDistance <= this.maxDistance && (this.meshes.size || this.cases.available)) {
      for (const a of aircraft) {
        this.places.length = 0;
        gseAround(a, now, this.remote.has(a.visit.stand), this.places, a.phase === 'parked' ? rampJob?.(a.visit.id, now) : undefined);
        if (!this.places.length) continue;
        const tow = a.phase === 'pushback' || a.phase === 'starting';
        const pose = tow ? taxiSample(a, alpha) : undefined;
        let x = pose?.x ?? a.px + (a.x - a.px) * alpha;
        let y = pose?.y ?? a.py + (a.y - a.py) * alpha;
        let h = tow ? pose?.heading ?? a.pheading + angleDiff(a.heading, a.pheading) * alpha : a.heading;
        let c = Math.cos(h), s = Math.sin(h);
        if (tow) {
          // Pivot the entire tow assembly about the moving steering axle.
          const gear = gears[a.type.id];
          const nose = a.type.length / 2 - gear.nose;
          const nx = x + c * nose, ny = y + s * nose;
          h += noseSteering(a, alpha, nose, pose);
          c = Math.cos(h);
          s = Math.sin(h);
          x = nx - c * nose;
          y = ny - s * nose;
          if (this.places[0].kind === 'towbarless') this.captureTyres(nx, ny, h, gear.noseDiameter / 2);
        }
        // `along` from the middle of the aircraft towards the nose, `side` to its left; `turn` is
        // the equipment's heading from the aircraft's.
        for (const [k, p] of this.places.entries()) {
          const px = x + c * p.along - s * p.side;
          const py = y + s * p.along + c * p.side;
          const crowd = this.crowds.get(p.kind);
          if (crowd) {
            this.person(crowd, mix(a.id, p.kind === 'handler' ? 71 : k), px, py, h + p.turn, p);
            this.pickCrew.push({ key: `${a.visit.id}:${p.kind}:${k}`, kind: p.kind, aircraftId: a.id, visitId: a.visit.id, x: px, y: py, h: p.h });
          } else this.put(p, px, py, h + p.turn, a.visit.id);
        }
      }
    }
    for (const [kind, mesh] of this.meshes) {
      mesh.count = this.counts.get(kind)!;
      uploadInstances(mesh.instanceMatrix, mesh.count);
      if (mesh.morphTexture && mesh.count) mesh.morphTexture.needsUpdate = true;
    }
    this.shade.end();
    if (this.grips) uploadInstances(this.grips.instanceMatrix, this.grips.count);
    this.cases.end();
    for (const crowd of this.crowds.values()) crowd.end();
  }

  /** Rollers of a towbarless tug touch both sides of the loaded nose
   * tyres. Keep the ground pose unchanged while positioning the rollers. */
  private captureTyres(x: number, y: number, h: number, r: number) {
    const g = this.grips;
    if (!g || g.count + 2 > g.instanceMatrix.count) return;
    const offset = Math.sqrt((r + rollerRadius) ** 2 - (r - rollerHeight) ** 2);
    const dx = offset * Math.cos(h), dy = offset * Math.sin(h);
    g.setMatrixAt(g.count++, placement(this.matrix, x - dx, y - dy, rollerHeight, h));
    g.setMatrixAt(g.count++, placement(this.matrix, x + dx, y + dy, rollerHeight, h));
  }

  /** One of the ramp staff, in the built-in Idle, at their own moment in it. */
  private person(crowd: Crowd, hash: number, x: number, y: number, heading: number, p: GsePlace): void {
    const [first, count] = crowd.pose(p.action ?? 'idle');
    const phase = p.workPhase ?? (((this.now / IDLE_SECONDS + hash / 100000) % 1) + 1) % 1;
    const frame = first + Math.min(count - 1, Math.floor(phase * count));
    crowd.add(x, y, p.h, heading, frame, hash % OUTFITS);
    if (p.kind === 'handler' || p.kind === 'holdHandler') {
      const palm = p.kind === 'holdHandler' ? this.hatchPalm : this.palm;
      claimPalm(crowd.model, frame, 0, palm);
      palm.applyMatrix4(placement(this.matrix, x, y, p.h, heading));
    }
  }

  private put(p: GsePlace, x: number, y: number, heading: number, visit: number): void {
    const scale = p.scale ?? 1;
    placement(this.matrix, x, y, p.h, heading, p.width ?? scale, scale, p.length ?? scale, p.tilt);
    if (p.kind === 'case') {
      const id = p.caseId ?? visit * 17 + (p.slot ?? 0);
      const back = checkedBack(this.models, id);
      this.matrix.elements[13] += (-0.158 - back) * scale;
      if (p.stackWeight) {
        const beneath = p.supportingCase ?? visit * 17 + (p.slot! - 9);
        const lower = checkedGeometry(this.models, beneath), upper = checkedGeometry(this.models, id);
        if (lower && upper) {
          const thickness = stackSeparation(lower, upper) + back - checkedBack(this.models, beneath);
          this.matrix.elements[13] += (scale * thickness - 0.23) * p.stackWeight;
        }
      }
      if (p.handLock && this.crowds.has(p.holdGrip ? 'holdHandler' : 'handler')) {
        const palm = p.holdGrip ? this.hatchPalm : this.palm;
        this.grip.copy(CASE_GRIP).applyMatrix4(this.matrix);
        this.matrix.elements[12] += (palm.x - this.grip.x) * p.handLock;
        this.matrix.elements[13] += (palm.y - this.grip.y) * p.handLock;
        this.matrix.elements[14] += (palm.z - this.grip.z) * p.handLock;
      }
      this.cases.add(id, this.matrix);
      if (p.caseId !== undefined && this.pickBagCount < this.pickBagCap) {
        const i = this.pickBagCount++;
        const e = this.matrix.elements;
        this.pickBagId[i] = p.caseId;
        this.pickBagPos[i * 3] = e[12];
        this.pickBagPos[i * 3 + 1] = -e[14];
        this.pickBagPos[i * 3 + 2] = e[13] + 0.18;
      }
      return;
    }
    const mesh = this.meshes.get(p.kind);
    if (!mesh) return;
    const index = this.counts.get(p.kind)!;
    if (index >= mesh.instanceMatrix.count) return;
    this.counts.set(p.kind, index + 1);
    if (p.lift !== undefined) {
      this.morph.morphTargetInfluences![0] = p.lift;
      mesh.setMorphAt(index, this.morph);
    }
    mesh.setMatrixAt(index, this.matrix);
    if (p.kind === 'pushback' || p.kind === 'towbarless' || p.kind === 'towbar') this.shade.tow(this.matrix, p.kind);
  }
}
