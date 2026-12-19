// Live animated residents, cafe diners, bistro servers, retail shoppers, office workers, hotel
// guests, and cargo/hangar technicians living and working across the buildings surrounding SFO.
//
// Reuses the shared GPU-skinned Crowd character library and FootShadows, driven purely by
// simulation time `(poseTime, secondsOfDay)` so pausing freezes every figure to the exact pixel
// and airport simulation state stays completely untouched.

import * as THREE from 'three';
import {
  evaluateCityPerson,
  sampleCityPeople,
  type CityLifePlan,
  type CityPerson,
  type SampledCityPerson,
} from '../../shared/city-life.ts';
import { MeshBuilder, box, type RGB } from '../builder.ts';
import { Crowd, OUTFITS, outfitTable, placement, uploadInstances, type Models } from '../models/library.ts';
import { FootShadows } from './foot-shadows.ts';
import { CLOTHING } from './people-layer.ts';

const EVERYDAY_MODELS = [
  'cafe-customer-ca7e8e',
  'family-traveller-9af47e',
  'city-commuter-52a53f',
  'commuter-381e7f',
  'student-in-a-hoodie-7c8223',
  'student-with-backpack-65d2b4',
  'spectator-d086fe',
  'backpacker-f56207',
] as const;

const CHILD_MODELS = ['neighborhood-child-8cc5ac'] as const;
const SERVER_MODELS = ['barista-505240', 'shopkeeper-be5547'] as const;
const SHOPKEEPER_MODELS = ['shopkeeper-be5547', 'barista-505240'] as const;
const OFFICE_MODELS = [
  'salaryman-commuter-4170c1',
  'visitor-with-badge-1005a3',
  'city-commuter-52a53f',
  'commuter-381e7f',
] as const;
const HOTEL_MODELS = ['traveller-92f20c', 'passenger-ac425a', 'family-traveller-9af47e'] as const;
const CARGO_MODELS = ['baggage-handler-0823f5', 'fuel-technician-df4ce0', 'ground-marshaller-8e8631'] as const;
const HANGAR_MODELS = ['aircraft-maintenance-engineer-8bd28d', 'fuel-technician-df4ce0', 'baggage-handler-0823f5'] as const;

const SKIN = [0xf1c9a5, 0xe0ac84, 0xc68658, 0x8d5a3b, 0x5c3a25, 0xf6d7bd];
const WHITE: RGB = [1, 1, 1];
const MAX_DRAWN = 680;
const PER_MODEL = 220;
const NEAR_CAMERA_MAX = 500;
const FAR_CAMERA_MAX = 840;
const STRIDE_FALLBACK = 1.25;
const IDLE_SECONDS = 2.6;

/** Simple upright human silhouette (body + head) for mid-distance city people beyond character LOD. */
function farFigureGeometry(): { body: THREE.BufferGeometry; head: THREE.BufferGeometry } {
  const b = new MeshBuilder();
  box(b, 0, 0, 0, 1.38, 0.2, 0.26, 0, WHITE, WHITE);
  const h = new MeshBuilder();
  box(h, 0, 0, 1.4, 1.72, 0.14, 0.14, 0, WHITE, WHITE);
  return { body: b.build(), head: h.build() };
}

export interface DrawnCityPeople {
  count: number;
  id: Int32Array;
  /** Packed `[x, y, h, height]` per drawn city person for accurate screen-space picking. */
  pos: Float32Array;
}

export class CityLifeLayer {
  readonly group = new THREE.Group();
  readonly plan: CityLifePlan;
  private readonly models: Models;
  private crowdsBuilt = false;
  private readonly byId = new Map<number, CityPerson>();
  private pools: Record<CityPerson['castGroup'], Crowd[]> = {
    everyday: [],
    child: [],
    server: [],
    shopkeeper: [],
    office: [],
    hotel: [],
    cargo: [],
    hangar: [],
  };
  private readonly allCrowds: Crowd[] = [];
  private readonly shadows: FootShadows;
  private readonly farBody: THREE.InstancedMesh;
  private readonly farHead: THREE.InstancedMesh;
  private readonly sampled: SampledCityPerson[] = [];
  private readonly drawn: DrawnCityPeople = {
    count: 0,
    id: new Int32Array(MAX_DRAWN * 2),
    pos: new Float32Array(MAX_DRAWN * 2 * 4),
  };
  private readonly evalScratch: SampledCityPerson;
  private readonly matrix = new THREE.Matrix4();
  private readonly colour = new THREE.Color();
  private lastKey = '';
  private lastPoseTime = 0;
  private lastSecondsOfDay = 0;

  constructor(plan: CityLifePlan, models: Models) {
    this.group.name = 'city-life';
    this.plan = plan;
    this.models = models;
    for (const p of plan.people) this.byId.set(p.id, p);

    const dummyPerson: CityPerson = plan.people[0] ?? {
      id: 0,
      name: '',
      role: 'resident',
      roleLabel: '',
      venueName: '',
      castGroup: 'everyday',
      castSeed: 0,
      outfitSeed: 0,
      scale: 1,
      stridePhase: 0,
      homeX: 0,
      homeY: 0,
      segments: [],
    };
    this.evalScratch = {
      id: 0,
      person: dummyPerson,
      visible: false,
      pose: 'inside',
      x: 0,
      y: 0,
      h: 0,
      heading: 0,
      strideDist: 0,
      activity: '',
      nextUp: '',
    };

    this.shadows = new FootShadows(MAX_DRAWN);
    this.shadows.mesh.name = 'city-life-shadows';
    this.group.add(this.shadows.mesh);

    const far = farFigureGeometry();
    const farMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.farBody = new THREE.InstancedMesh(far.body, farMat, MAX_DRAWN);
    this.farBody.name = 'city-life-far-body';
    this.farBody.count = 0;
    this.farBody.frustumCulled = false;
    this.farBody.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.farHead = new THREE.InstancedMesh(far.head, farMat, MAX_DRAWN);
    this.farHead.name = 'city-life-far-head';
    this.farHead.count = 0;
    this.farHead.frustumCulled = false;
    this.farHead.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.farBody, this.farHead);
  }

  /** Allocate detailed GPU-skinned Crowd meshes lazily on first close-up draw so cold startup stays light. */
  private ensureCrowds(): void {
    if (this.crowdsBuilt) return;
    this.crowdsBuilt = true;
    const created = new Map<string, Crowd>();
    const ensureCrowd = (id: string, uniform: boolean, seed: number): Crowd | null => {
      const key = `${id}|${uniform ? 'u' : 'v'}`;
      const existing = created.get(key);
      if (existing) return existing;
      const model = this.models.get(id);
      if (!model?.poses) return null;
      const crowd = new Crowd(model, PER_MODEL, outfitTable(model, uniform, seed));
      crowd.mesh.name = `city-life-${id}`;
      created.set(key, crowd);
      this.allCrowds.push(crowd);
      this.group.add(crowd.mesh);
      return crowd;
    };

    const buildPool = (ids: readonly string[], uniform: boolean, seedBase: number): Crowd[] => {
      const list: Crowd[] = [];
      ids.forEach((id, i) => {
        const c = ensureCrowd(id, uniform, seedBase + i * 41);
        if (c) list.push(c);
      });
      return list;
    };

    const everyday = buildPool(EVERYDAY_MODELS, false, 6100);
    const child = buildPool(CHILD_MODELS, false, 6500);
    const server = buildPool(SERVER_MODELS, true, 6700);
    const shopkeeper = buildPool(SHOPKEEPER_MODELS, true, 6900);
    const office = buildPool(OFFICE_MODELS, false, 7100);
    const hotel = buildPool(HOTEL_MODELS, false, 7300);
    const cargo = buildPool(CARGO_MODELS, true, 7500);
    const hangar = buildPool(HANGAR_MODELS, true, 7700);

    this.pools = {
      everyday,
      child: child.length ? child : everyday,
      server: server.length ? server : everyday,
      shopkeeper: shopkeeper.length ? shopkeeper : everyday,
      office: office.length ? office : everyday,
      hotel: hotel.length ? hotel : everyday,
      cargo: cargo.length ? cargo : everyday,
      hangar: hangar.length ? hangar : cargo.length ? cargo : everyday,
    };
  }

  /** Drawn outdoor city people from the latest frame, for screen-space picking. */
  drawnPeople(): DrawnCityPeople {
    return this.drawn;
  }

  /** Look up a city person by ID. */
  getPerson(id: number): CityPerson | undefined {
    return this.byId.get(id);
  }

  /** Evaluate live state & activity of city person `id` at the latest rendered clock instant. */
  inspectPerson(id: number, poseTime = this.lastPoseTime, secondsOfDay = this.lastSecondsOfDay): SampledCityPerson | null {
    const person = this.byId.get(id);
    if (!person) return null;
    evaluateCityPerson(person, poseTime, secondsOfDay, this.evalScratch);
    return { ...this.evalScratch };
  }

  /** Live world position of city person `id` for camera Follow and Inspector screen projection. */
  positionOfPerson(id: number): { x: number; y: number; h: number } | null {
    const person = this.byId.get(id);
    if (!person) return null;
    evaluateCityPerson(person, this.lastPoseTime, this.lastSecondsOfDay, this.evalScratch);
    return { x: this.evalScratch.x, y: this.evalScratch.y, h: this.evalScratch.h };
  }

  /**
   * Update visible residents, diners, servers, shoppers, office/hotel people, and cargo/hangar
   * workers around `(focusX, focusY)` using exact simulated `poseTime` and `secondsOfDay`.
   */
  update(
    poseTime: number,
    secondsOfDay: number,
    cameraDistance: number,
    focusX: number,
    focusY: number,
    visible: boolean,
  ): void {
    this.lastPoseTime = poseTime;
    this.lastSecondsOfDay = secondsOfDay;

    if (!visible || cameraDistance > FAR_CAMERA_MAX || !this.plan.people.length) {
      if (this.lastKey !== 'off') {
        for (const c of this.allCrowds) {
          c.begin();
          c.end();
        }
        this.shadows.mesh.count = 0;
        this.farBody.count = 0;
        this.farHead.count = 0;
        this.drawn.count = 0;
        this.lastKey = 'off';
      }
      return;
    }

    if (cameraDistance < NEAR_CAMERA_MAX) this.ensureCrowds();
    const drawChars = cameraDistance < NEAR_CAMERA_MAX && this.allCrowds.length > 0;
    const nearReach = drawChars ? Math.min(280, Math.max(95, cameraDistance * 1.6)) : 0;
    const farReach = Math.min(480, Math.max(nearReach + 45, cameraDistance * 1.7));

    // Skip rebuilding GPU buffers while paused and camera has settled.
    const key = `${poseTime.toFixed(4)}|${secondsOfDay.toFixed(2)}|${Math.round(focusX)}|${Math.round(focusY)}|${Math.round(nearReach)}|${Math.round(farReach)}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    const n = sampleCityPeople(this.plan, poseTime, secondsOfDay, focusX, focusY, farReach, this.sampled);
    const nearR2 = nearReach * nearReach;

    for (const c of this.allCrowds) c.begin();
    let farCount = 0;
    let nearCount = 0;
    let drawnCount = 0;

    for (let i = 0; i < n; i += 1) {
      const s = this.sampled[i];
      const p = s.person;
      const dx = s.x - focusX;
      const dy = s.y - focusY;
      const d2 = dx * dx + dy * dy;
      const isChild = p.castGroup === 'child';
      const pickHeight = s.pose === 'sit' ? (isChild ? 1.15 : 1.38) : (isChild ? 1.32 : 1.72 * p.scale);

      let placed = false;
      if (drawChars && d2 <= nearR2 && nearCount < MAX_DRAWN) {
        const pool = this.pools[p.castGroup];
        if (pool.length > 0) {
          const crowd = pool[p.castSeed % pool.length];
          const outfit = p.outfitSeed % OUTFITS;
          let frame: number;
          if (s.pose === 'sit') {
            frame = crowd.pose('sit')[0];
          } else if (s.pose === 'walk') {
            const [start, count] = crowd.pose('walk');
            const stride = (crowd.model.info.stride ?? STRIDE_FALLBACK) * p.scale;
            const phase = (((s.strideDist / stride) + p.stridePhase) % 1 + 1) % 1;
            frame = start + (Math.floor(phase * count) % count);
          } else {
            const [start, count] = crowd.pose('idle');
            const phase = (((poseTime / IDLE_SECONDS) + p.stridePhase) % 1 + 1) % 1;
            frame = start + (Math.floor(phase * count) % count);
          }
          if (crowd.add(s.x, s.y, s.h, s.heading, frame, outfit, p.scale)) {
            nearCount += 1;
            placed = true;
          }
        }
      }

      if (!placed && farCount < MAX_DRAWN) {
        const vScale = s.pose === 'sit' ? p.scale * 0.78 : p.scale;
        placement(this.matrix, s.x, s.y, s.h, s.heading, p.scale, vScale, p.scale);
        this.farBody.setMatrixAt(farCount, this.matrix);
        this.farHead.setMatrixAt(farCount, this.matrix);
        const clothingHex =
          p.castGroup === 'cargo' || p.castGroup === 'hangar'
            ? 0xd9a826
            : CLOTHING[9 + (p.outfitSeed % (CLOTHING.length - 9))];
        this.farBody.setColorAt(farCount, this.colour.setHex(clothingHex));
        this.farHead.setColorAt(farCount, this.colour.setHex(SKIN[p.castSeed % SKIN.length]));
        farCount += 1;
        placed = true;
      }

      if (placed && drawnCount < this.drawn.id.length) {
        this.drawn.id[drawnCount] = s.id;
        const o = drawnCount * 4;
        this.drawn.pos[o] = s.x;
        this.drawn.pos[o + 1] = s.y;
        this.drawn.pos[o + 2] = s.h;
        this.drawn.pos[o + 3] = pickHeight;
        drawnCount += 1;
      }
    }

    this.drawn.count = drawnCount;
    for (const c of this.allCrowds) c.end();
    this.shadows.update(this.allCrowds);
    this.farBody.count = farCount;
    this.farHead.count = farCount;
    uploadInstances(this.farBody.instanceMatrix, farCount);
    uploadInstances(this.farHead.instanceMatrix, farCount);
    if (this.farBody.instanceColor) uploadInstances(this.farBody.instanceColor, farCount);
    if (this.farHead.instanceColor) uploadInstances(this.farHead.instanceColor, farCount);
  }
}
