// Live animated street pedestrians strolling and jogging on city sidewalks and painted crosswalks
// around SFO (San Bruno, Millbrae, South San Francisco, Burlingame). Reuses the shared GPU-skinned
// Crowd character library and FootShadows, driven purely by simulation time (`poseTime`) so pausing
// freezes every figure to the exact pixel and airport simulation state stays completely untouched.

import * as THREE from 'three';
import {
  sampleStreetPedestrians,
  type SampledPedestrian,
  type StreetPedestrianPlan,
} from '../../shared/street-pedestrians.ts';
import { MeshBuilder, box, type RGB } from '../builder.ts';
import { Crowd, OUTFITS, outfitTable, placement, uploadInstances, type Models } from '../models/library.ts';
import { FootShadows } from './foot-shadows.ts';
import { CLOTHING } from './people-layer.ts';

export const WALKER_MODELS = [
  'city-commuter-52a53f',
  'commuter-381e7f',
  'student-in-a-hoodie-7c8223',
  'student-with-backpack-65d2b4',
  'cafe-customer-ca7e8e',
  'family-traveller-9af47e',
  'backpacker-f56207',
  'spectator-d086fe',
  'traveller-92f20c',
  'salaryman-commuter-4170c1',
] as const;

export const JOGGER_MODELS = [
  'student-in-a-hoodie-7c8223',
  'backpacker-f56207',
  'city-commuter-52a53f',
  'spectator-d086fe',
] as const;

const SKIN = [0xf1c9a5, 0xe0ac84, 0xc68658, 0x8d5a3b, 0x5c3a25, 0xf6d7bd];
const WHITE: RGB = [1, 1, 1];
const MAX_DRAWN = 480;
const PER_MODEL = 160;
const NEAR_CAMERA_MAX = 460;
const FAR_CAMERA_MAX = 780;
const STRIDE_FALLBACK = 1.095;
const RUN_STRIDE_FALLBACK = 4.255;
const IDLE_SECONDS = 2.6;

/** Simple upright human silhouette (body + head) for mid-distance street pedestrians beyond character LOD. */
function farFigureGeometry(): { body: THREE.BufferGeometry; head: THREE.BufferGeometry } {
  const b = new MeshBuilder();
  box(b, 0, 0, 0, 1.38, 0.2, 0.26, 0, WHITE, WHITE);
  const h = new MeshBuilder();
  box(h, 0, 0, 1.4, 1.72, 0.14, 0.14, 0, WHITE, WHITE);
  return { body: b.build(), head: h.build() };
}

export class StreetPedestrianLayer {
  readonly group = new THREE.Group();
  private readonly plan: StreetPedestrianPlan;
  private readonly models: Models;
  private crowdsBuilt = false;
  private readonly walkers: Crowd[] = [];
  private readonly joggers: Crowd[] = [];
  private readonly allCrowds: Crowd[] = [];
  private readonly shadows: FootShadows;
  private readonly farBody: THREE.InstancedMesh;
  private readonly farHead: THREE.InstancedMesh;
  private readonly sampled: SampledPedestrian[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly colour = new THREE.Color();
  private lastKey = '';

  constructor(plan: StreetPedestrianPlan, models: Models) {
    this.group.name = 'street-pedestrians';
    this.plan = plan;
    this.models = models;

    this.shadows = new FootShadows(MAX_DRAWN);
    this.shadows.mesh.name = 'street-ped-shadows';
    this.group.add(this.shadows.mesh);

    const far = farFigureGeometry();
    const farMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.farBody = new THREE.InstancedMesh(far.body, farMat, MAX_DRAWN);
    this.farBody.name = 'street-ped-far-body';
    this.farBody.count = 0;
    this.farBody.frustumCulled = false;
    this.farBody.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.farHead = new THREE.InstancedMesh(far.head, farMat, MAX_DRAWN);
    this.farHead.name = 'street-ped-far-head';
    this.farHead.count = 0;
    this.farHead.frustumCulled = false;
    this.farHead.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.farBody, this.farHead);
  }

  /** Allocate detailed GPU-skinned Crowd meshes lazily on first close-up draw so cold startup stays light. */
  private ensureCrowds(): void {
    if (this.crowdsBuilt) return;
    this.crowdsBuilt = true;
    const byId = new Map<string, Crowd>();
    const ensureCrowd = (id: string, seed: number): Crowd | null => {
      const existing = byId.get(id);
      if (existing) return existing;
      const model = this.models.get(id);
      if (!model?.poses) return null;
      const crowd = new Crowd(model, PER_MODEL, outfitTable(model, false, seed));
      crowd.mesh.name = `street-ped-${id}`;
      byId.set(id, crowd);
      this.allCrowds.push(crowd);
      this.group.add(crowd.mesh);
      return crowd;
    };
    WALKER_MODELS.forEach((id, i) => {
      const c = ensureCrowd(id, 4100 + i * 37);
      if (c) this.walkers.push(c);
    });
    JOGGER_MODELS.forEach((id, i) => {
      const c = ensureCrowd(id, 5200 + i * 53);
      if (c) this.joggers.push(c);
    });
  }

  /**
   * Update visible street pedestrians around camera focus `(focusX, focusY)` using exact simulated
   * `poseTime` and `secondsOfDay`. Hides immediately when indoors or zoomed high overhead.
   */
  update(
    poseTime: number,
    secondsOfDay: number,
    cameraDistance: number,
    focusX: number,
    focusY: number,
    visible: boolean,
  ): void {
    if (!visible || cameraDistance > FAR_CAMERA_MAX || !this.plan.pedestrians.length) {
      if (this.lastKey !== 'off') {
        for (const c of this.allCrowds) {
          c.begin();
          c.end();
        }
        this.shadows.mesh.count = 0;
        this.farBody.count = 0;
        this.farHead.count = 0;
        this.lastKey = 'off';
      }
      return;
    }

    if (cameraDistance < NEAR_CAMERA_MAX) this.ensureCrowds();
    const drawChars = cameraDistance < NEAR_CAMERA_MAX && this.walkers.length > 0;
    const nearReach = drawChars ? Math.min(260, Math.max(85, cameraDistance * 1.55)) : 0;
    const farReach = Math.min(460, Math.max(nearReach + 40, cameraDistance * 1.65));

    // Skip rebuilding buffers if camera and poseTime are identical (e.g. while paused and settled).
    const key = `${poseTime.toFixed(4)}|${Math.round(focusX)}|${Math.round(focusY)}|${Math.round(nearReach)}|${Math.round(farReach)}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    const n = sampleStreetPedestrians(this.plan, poseTime, secondsOfDay, focusX, focusY, farReach, this.sampled);
    const nearR2 = nearReach * nearReach;

    for (const c of this.allCrowds) c.begin();
    let farCount = 0;
    let nearCount = 0;

    for (let i = 0; i < n; i += 1) {
      const p = this.sampled[i];
      const dx = p.x - focusX;
      const dy = p.y - focusY;
      const d2 = dx * dx + dy * dy;

      if (drawChars && d2 <= nearR2 && nearCount < MAX_DRAWN) {
        const pool = p.jogger && this.joggers.length ? this.joggers : this.walkers;
        const crowd = pool[p.castSeed % pool.length];
        const outfit = p.outfitSeed % OUTFITS;
        let frame: number;
        if (p.idle) {
          const [start, count] = crowd.pose('idle');
          const phase = ((poseTime / IDLE_SECONDS + p.stridePhase) % 1 + 1) % 1;
          frame = start + Math.floor(phase * count) % count;
        } else if (p.jogger) {
          const [start, count] = crowd.pose('run');
          const stride = (crowd.model.info.runStride ?? RUN_STRIDE_FALLBACK) * p.scale;
          const phase = (((p.strideDist / stride) + p.stridePhase) % 1 + 1) % 1;
          frame = start + Math.floor(phase * count) % count;
        } else {
          const [start, count] = crowd.pose('walk');
          const stride = (crowd.model.info.stride ?? STRIDE_FALLBACK) * p.scale;
          const phase = (((p.strideDist / stride) + p.stridePhase) % 1 + 1) % 1;
          frame = start + Math.floor(phase * count) % count;
        }
        if (crowd.add(p.x, p.y, 0, p.heading, frame, outfit, p.scale)) {
          nearCount += 1;
          continue;
        }
      }

      if (farCount < MAX_DRAWN) {
        placement(this.matrix, p.x, p.y, 0, p.heading, p.scale, p.scale, p.scale);
        this.farBody.setMatrixAt(farCount, this.matrix);
        this.farHead.setMatrixAt(farCount, this.matrix);
        this.farBody.setColorAt(farCount, this.colour.setHex(CLOTHING[9 + (p.outfitSeed % (CLOTHING.length - 9))]));
        this.farHead.setColorAt(farCount, this.colour.setHex(SKIN[p.castSeed % SKIN.length]));
        farCount += 1;
      }
    }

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
