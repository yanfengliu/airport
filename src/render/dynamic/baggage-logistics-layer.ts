// Dynamic GPU-instanced layer for SFO's live baggage logistics system:
// - Always visible on the airside apron (even with Roofs ON): live baggage tugs, seated drivers,
//   hitched baggage carts / ULD dollies & containers, and real tracked suitcases riding on carts.
// - Departures cutaway: suitcases continuing past CheckinBelt (age ≥ 6 s) onto row collector belts
//   and descending into the glass drop chutes (zero disappearance after check-in!).
// - Arrivals cutaway: arriving suitcases gliding along inbound intake belts into claimFeed hoods.
// - Baggage cutaway: all suitcases across all 26 check-in chutes/trunks, all 5 SFO BHS halls
//   (ATR, inline CTX EDS, TSA screening/ETD, manual encoding, Early Bag Store, tilt-tray sorter,
//   flight make-up piers, handler hands, staged make-up carts) and all 27 inbound intake belts,
//   plus all animated BHS & inbound intake personnel (TSA officers, encoders, make-up & intake handlers).
//
// Strictly simulation-clock driven (`alpha` + `poseTime`): 0 pixels move while paused.

import { lightTerminal } from '../terminal-light.ts';
import * as THREE from 'three';
import { EARLY_STORE } from '../../shared/baggage-network.ts';
import { rackCarriage } from '../static/rack-lift.ts';
import type { BaggageLogistics, BaggageWorker } from '../../sim/terminal/baggage-logistics.ts';
import type { Inside } from '../../ui/hud.ts';
import { withClaimMotions } from '../models/claim-motion.ts';
import { foundryStaff, rampWorker } from '../models/foundry-wardrobe.ts';
import { Crowd, OUTFITS, flatMaterial, outfitTable, placement, uploadInstances, type Models } from '../models/library.ts';
import { LuggageBatches, checkedBack, checkedGeometry } from '../models/luggage.ts';
import { BELT_PART } from '../static/roller-belt.ts';
import { BELT_CASE_SCALE, CHECKIN_DESK, CheckinBelt } from './checkin-case.ts';
import { GSE_MODELS } from './gse-places.ts';
import { emptyBaggageCart } from './rig-geometry.ts';

const MAX_TUGS = 256;
const MAX_CARTS = 320;
const MAX_DOLLIES = 160;
const MAX_BAGS_APRON = 2400;
const MAX_BAGS_INTERIOR = 3200;
const IDLE_SECONDS = 2.5;
const BAG_SCALE = BELT_CASE_SCALE;
const DOLLY_BED = 0.52;

/** A stored case lies flat with its centre over a bay. The shared
 * luggage meshes are registered at the grip for a porter to carry. */
export function storeCase(matrix: THREE.Matrix4, models: Models | null, id: number, x: number, y: number, h: number, heading: number): number {
  const geometry = checkedGeometry(models, id);
  if (geometry && !geometry.boundingBox) geometry.computeBoundingBox();
  const bounds = geometry?.boundingBox;
  const along = bounds ? (bounds.min.y + bounds.max.y) * BAG_SCALE / 2 : 0;
  const across = bounds ? (bounds.min.x + bounds.max.x) * BAG_SCALE / 2 : 0;
  const c = Math.cos(heading), s = Math.sin(heading);
  placement(matrix, x + c * along + s * across, y + s * along - c * across,
    h - (bounds?.min.z ?? -0.158) * BAG_SCALE, heading, BAG_SCALE, BAG_SCALE, BAG_SCALE, -Math.PI / 2);
  return bounds ? (bounds.max.z - bounds.min.z) * BAG_SCALE / 2 : 0.1;
}

type ArrivalsFloor = (x: number, y: number) => number | null;

/** A low claim hall can cut through a tug. A gallery well over its roof leaves it visible from below. */
function cutsFloor(floor: ArrivalsFloor, x: number, y: number, h: number, height: number): boolean {
  const slab = floor(x, y);
  return slab !== null && h < slab && h + height > slab;
}

function mix(seed: number, salt: number): number {
  let h = (Math.imul(seed >>> 0, 2654435761) ^ Math.imul(salt + 1, 40503)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}

function hashId(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function lerpAngle(a: number, b: number, t: number): number {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * t;
}

export interface DrawnBaggageWorker {
  id: string;
  x: number;
  y: number;
  h: number;
}

export class BaggageLogisticsLayer {
  readonly group = new THREE.Group();
  private readonly models: Models;
  private readonly tugMesh: THREE.InstancedMesh | null;
  private readonly cartMesh: THREE.InstancedMesh | null;
  private readonly dollyMesh: THREE.InstancedMesh | null;
  private readonly uldMesh: THREE.InstancedMesh | null;
  private readonly rackLifts: THREE.InstancedMesh;
  private readonly apronBags: LuggageBatches;
  private readonly interiorBags: LuggageBatches;
  private readonly handlerCrowd: Crowd | null;
  private readonly tsaCrowd: Crowd | null;
  private readonly clerkCrowd: Crowd | null;
  private readonly matrix = new THREE.Matrix4();
  private checkin?: CheckinBelt;
  private readonly checkinCentre = new THREE.Vector3();
  private inside: Inside = 'off';
  private arrivalsFloor?: ArrivalsFloor;
  private readonly underFloor = new Set<number>();
  maxDistance = 2600;

  // Zero-allocation pick caches populated on each rendered frame.
  private pickBagCap = 3200;
  private pickBagCount = 0;
  private pickBagId = new Float64Array(3200);
  private pickBagPos = new Float32Array(3200 * 3);
  private pickWorkers: DrawnBaggageWorker[] = [];

  constructor(models: Models) {
    this.models = models;
    this.group.name = 'baggage-logistics';
    const flat = flatMaterial();

    const makeInst = (geo: THREE.BufferGeometry | null | undefined, cap: number, name: string): THREE.InstancedMesh | null => {
      if (!geo) return null;
      const mesh = new THREE.InstancedMesh(geo, flat, cap);
      mesh.name = name;
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(mesh);
      return mesh;
    };

    const tugModel = models.get('baggage-tug-fb69f7');
    const cartModel = models.get('baggage-cart-b1bb82');
    const dollyModel = models.get('container-dolly-0e4b32');
    const uldModel = models.get('uld-container-a055c6');

    this.tugMesh = makeInst(tugModel?.geometry, MAX_TUGS, 'logistics-tugs');
    this.cartMesh = makeInst(cartModel ? emptyBaggageCart(cartModel.geometry) : null, MAX_CARTS, 'logistics-carts');
    this.dollyMesh = makeInst(dollyModel?.geometry, MAX_DOLLIES, 'logistics-dollies');
    this.uldMesh = makeInst(uldModel?.geometry, MAX_DOLLIES, 'logistics-ulds');

    // One pair per lane and five bag rooms. This batch has its own
    // draw call so the fixed steel stays in the stationary hall mesh.
    this.rackLifts = makeInst(rackCarriage(), 5 * EARLY_STORE.lanes * 2, 'logistics-rack-lifts')!;

    this.apronBags = new LuggageBatches(models, 'logistics-apron-bags', MAX_BAGS_APRON);
    this.interiorBags = new LuggageBatches(models, 'logistics-interior-bags', MAX_BAGS_INTERIOR);
    lightTerminal(this.interiorBags.group);
    this.group.add(this.apronBags.group, this.interiorBags.group);

    const makeCrowd = (model: ReturnType<Models['get']>, seed: number, name: string, claimMotions: boolean): Crowd | null => {
      if (!model?.poses) return null;
      const crowd = new Crowd(claimMotions ? withClaimMotions(model) : model, 400, outfitTable(model, true, seed));
      crowd.mesh.castShadow = true;
      crowd.mesh.name = name;
      this.group.add(crowd.mesh);
      return crowd;
    };

    this.handlerCrowd = makeCrowd(rampWorker(models) ?? models.get('baggage-handler-0823f5'), 41, 'logistics-handlers', true);
    this.tsaCrowd = makeCrowd(models.get(foundryStaff.security) ?? models.get('airport-security-officer-8fd38a'), 42, 'logistics-tsa', false);
    this.clerkCrowd = makeCrowd(models.get(foundryStaff.agent) ?? models.get('check-in-agent-229fce'), 43, 'logistics-clerks', false);
  }

  setInside(next: Inside, arrivalsFloor?: ArrivalsFloor): void {
    this.inside = next;
    this.arrivalsFloor = next === 'arrivals' ? arrivalsFloor : undefined;
  }

  drawnBags(): { count: number; id: Float64Array; pos: Float32Array } {
    return { count: this.pickBagCount, id: this.pickBagId, pos: this.pickBagPos };
  }

  positionOfBag(id: number): { x: number; y: number; h: number } | null {
    for (let i = 0; i < this.pickBagCount; i += 1) {
      if (this.pickBagId[i] === id) {
        const o = i * 3;
        return { x: this.pickBagPos[o], y: this.pickBagPos[o + 1], h: this.pickBagPos[o + 2] };
      }
    }
    return null;
  }

  drawnWorkers(): readonly DrawnBaggageWorker[] {
    return this.pickWorkers;
  }

  positionOfWorker(id: string): DrawnBaggageWorker | null {
    return this.pickWorkers.find((w) => w.id === id) ?? null;
  }

  private recordBag(id: number, x: number, y: number, h: number): void {
    const i = this.pickBagCount;
    if (i >= this.pickBagCap) {
      const next = this.pickBagCap * 2;
      const ni = new Float64Array(next);
      ni.set(this.pickBagId);
      const np = new Float32Array(next * 3);
      np.set(this.pickBagPos);
      this.pickBagId = ni;
      this.pickBagPos = np;
      this.pickBagCap = next;
    }
    this.pickBagId[i] = id;
    const o = i * 3;
    this.pickBagPos[o] = x;
    this.pickBagPos[o + 1] = y;
    this.pickBagPos[o + 2] = h;
    this.pickBagCount = i + 1;
  }

  update(logistics: BaggageLogistics, alpha: number, cameraDistance: number, poseTime: number): void {
    this.pickBagCount = 0;
    this.pickWorkers.length = 0;
    this.underFloor.clear();

    let tugCount = 0;
    let cartCount = 0;
    let dollyCount = 0;
    let uldCount = 0;

    this.apronBags.begin();
    this.interiorBags.begin();
    this.handlerCrowd?.begin();
    this.tsaCrowd?.begin();
    this.clerkCrowd?.begin();

    const showApron = cameraDistance <= this.maxDistance;
    const showBhs = this.inside === 'baggage' && cameraDistance <= this.maxDistance;
    const showDepartures = this.inside === 'departures' && cameraDistance <= this.maxDistance;
    const showArrivals = this.inside === 'arrivals' && cameraDistance <= this.maxDistance;

    // 1. Live Apron Baggage Tug + Cart/ULD Trains (ALWAYS visible on apron; avoid duplicating active stand work or portal-queued tugs!)
    if (showApron) {
      for (const tug of logistics.tugs()) {
        if (!tug.visible || tug.phase === 'atStandWork' || tug.phase === 'done') continue;
        // Hide carts parked deep inside a BHS/intake dock when roofs are on so they don't poke through walls
        if (tug.phase === 'unloadingAtDock' && this.inside === 'off') continue;
        const tx = tug.px + (tug.x - tug.px) * alpha;
        const ty = tug.py + (tug.y - tug.py) * alpha;
        const th = tug.ph + (tug.h - tug.ph) * alpha;
        const thdg = lerpAngle(tug.pheading, tug.heading, alpha);

        const cx = tug.pcartX + (tug.cartX - tug.pcartX) * alpha;
        const cy = tug.pcartY + (tug.cartY - tug.pcartY) * alpha;
        const ch = tug.pcartH + (tug.cartH - tug.pcartH) * alpha;
        const chdg = lerpAngle(tug.pcartHeading, tug.cartHeading, alpha);

        // An intake dock can share a footprint with a public hall. Keep the hitched train,
        // its driver and its load together in the Baggage view when the floor cuts either half.
        const floor = this.arrivalsFloor;
        const container = tug.wide && tug.phase !== 'returning' && tug.phase !== 'approach';
        const trailerHeight = container ? DOLLY_BED + GSE_MODELS.uld.top : tug.wide ? GSE_MODELS.dolly.top : GSE_MODELS.cart.top;
        if (floor && (cutsFloor(floor, tx, ty, th, GSE_MODELS.bagtug.top) ||
            cutsFloor(floor, cx, cy, ch, trailerHeight))) {
          this.underFloor.add(tug.id);
          continue;
        }

        if (this.tugMesh && tugCount < MAX_TUGS) {
          this.tugMesh.setMatrixAt(tugCount++, placement(this.matrix, tx, ty, th, thdg));
        }
        if (tug.wide) {
          if (this.dollyMesh && dollyCount < MAX_DOLLIES) {
            this.dollyMesh.setMatrixAt(dollyCount++, placement(this.matrix, cx, cy, ch, chdg));
          }
          if (this.uldMesh && uldCount < MAX_DOLLIES && container) {
            this.uldMesh.setMatrixAt(uldCount++, placement(this.matrix, cx, cy, ch + DOLLY_BED, chdg));
          }
        } else if (this.cartMesh && cartCount < MAX_CARTS) {
          this.cartMesh.setMatrixAt(cartCount++, placement(this.matrix, cx, cy, ch, chdg));
        }
      }
    }

    // 2. Staged Make-Up Carts in every BHS hall's 3 make-up bays (visible in Baggage cutaway!)
    if (showBhs && this.cartMesh) {
      for (const hall of logistics.network.halls) {
        for (const pier of hall.piers) {
          if (cartCount < MAX_CARTS) {
            this.cartMesh.setMatrixAt(cartCount++, placement(this.matrix, pier.cartSpot.x, pier.cartSpot.y, pier.cartSpot.h, pier.cartSpot.heading));
          }
        }
      }
    }

    // Upload the loaded and empty strokes on the same clock as the
    // case. A camera cut or a pause can span several simulation ticks.
    let liftCount = 0;
    if (showBhs) {
      for (const hall of logistics.network.halls) {
        this.matrix.makeRotationY(hall.heading);
        for (let lane = 0; lane < hall.ebsLanes.length; ++lane) {
          const path = hall.ebsLanes[lane];
          for (let i = 1; i <= 2; ++i) {
            const p = path.pts[i];
            const rise = logistics.rackLift(hall, lane, i === 1 ? 'entry' : 'exit', poseTime);
            this.matrix.setPosition(p.x, hall.h + EARLY_STORE.roller + rise, -p.y);
            this.rackLifts.setMatrixAt(liftCount++, this.matrix);
          }
        }
      }
    }
    this.rackLifts.count = liftCount;
    uploadInstances(this.rackLifts.instanceMatrix, liftCount);

    // 3. All tracked suitcases across collectors, chutes, BHS halls, make-up carts, apron tug carts & claim intake conveyors!
    if (showApron) {
      for (const bag of logistics.bags()) {
        if (bag.zone === 'hidden') continue;
        // Skip bags riding a tug that is still queued inside a portal/stand (`!tug.visible`).
        if (bag.zone === 'apron' && bag.tugId >= 0) {
          const tug = logistics.tug(bag.tugId);
          if (tug && (!tug.visible || this.underFloor.has(tug.id))) continue;
        }
        // Wide-body bags riding inside a closed ULD container on the apron are carried inside the ULD
        if (bag.zone === 'apron' && bag.wide && (bag.stage === 'apronTug' || bag.stage === 'inboundTug')) continue;
        const visibleInApron = bag.zone === 'apron';
        const visibleInCutaway =
          (showBhs && (bag.zone === 'baggage' || bag.zone === 'departures' || bag.zone === 'arrivals')) ||
          (showDepartures && bag.zone === 'departures') ||
          (showArrivals && bag.zone === 'arrivals');
        if (!visibleInApron && !visibleInCutaway) continue;

        if (bag.checkinConvRef && (bag.stage === 'checkinCollector' || bag.stage === 'dropChute' || bag.stage === 'trunkBelt')) {
          // The simulation has advanced to its next tick before we draw the
          // interpolated frame. The fitted desk still owns earlier poses.
          if (poseTime < bag.sortStartAt) continue;
          const shape = checkedGeometry(this.models, bag.id);
          if (shape) {
            const belt = this.checkin ??= new CheckinBelt(this.models.get(CHECKIN_DESK)?.geometry);
            const centre = this.checkinCentre;
            belt.collectorMatrix(this.matrix, shape, bag, poseTime, alpha, centre);
            this.interiorBags.add(bag.id, this.matrix);
            this.recordBag(bag.id, centre.x, -centre.z, centre.y);
            continue;
          }
        }
        const bx = bag.px + (bag.x - bag.px) * alpha;
        const by = bag.py + (bag.y - bag.py) * alpha;
        // A lift accelerates and brakes inside the simulation step.
        // Seat its load on the same profile as the carriage.
        const bh = logistics.rackCaseHeight(bag, poseTime, bag.ph + (bag.h - bag.ph) * alpha);
        if (showArrivals && bag.stage === 'intakeBelt' && bag.zone === 'arrivals') {
          // The last tick can straddle the turn into the hood. An interpolated or queued case
          // still behind its back wall or outside the nominal rail opening belongs downstairs.
          const pts = logistics.network.claimIntakes[bag.carousel].feeder.pts;
          const rear = pts[pts.length - 2], end = pts[pts.length - 1];
          const dx = end.x - rear.x, dy = end.y - rear.y, x = bx - rear.x, y = by - rear.y;
          if (x * dx + y * dy < 0 || Math.abs(x * dy - y * dx) > BELT_PART.rail.inner * Math.hypot(dx, dy)) continue;
        }
        const hdg = lerpAngle(bag.pheading, bag.heading, alpha);
        const screening = bag.stage === 'atrPortal' || bag.stage === 'manualEncode' || bag.stage === 'transferBelt' ||
          bag.stage === 'edsScanner' || bag.stage === 'tsaScreen' || bag.stage === 'tsaSearch' || bag.stage === 'sorterLoop';
        if (screening || bag.stage === 'earlyStore' || bag.stage === 'makeUpBelt' || bag.stage === 'lateStore') {
          // Screening paths mark the nominal belt line. A rack position
          // already marks the actual roller crown. Keep the grip leading.
          const bed = screening ? bh + BELT_PART.roller.top - BELT_PART.surface : bh;
          const centre = storeCase(this.matrix, this.models, bag.id, bx, by, bed, hdg-Math.PI);
          this.interiorBags.add(bag.id, this.matrix);
          this.recordBag(bag.id, bx, by, bed + centre);
          continue;
        }
        const pitch = bag.ppitch + (bag.pitch - bag.ppitch) * alpha;
        const back = checkedBack(this.models, bag.id);
        placement(this.matrix, bx, by, bh + (-0.158 - back) * BAG_SCALE, hdg, BAG_SCALE, BAG_SCALE, BAG_SCALE, -Math.PI / 2 + pitch);

        if (visibleInApron) {
          this.apronBags.add(bag.id, this.matrix);
        } else {
          this.interiorBags.add(bag.id, this.matrix);
        }
        this.recordBag(bag.id, bx, by, bh + 0.16);
      }
    }

    // 4. All Baggage Logistics Personnel (seated apron tug drivers ALWAYS visible on apron; BHS/intake staff visible in Baggage cutaway!)
    if (showApron) {
      for (const w of logistics.workers()) {
        if (w.zone === 'baggage' && !showBhs) continue;
        if (w.zone === 'apron') {
          const tug = w.activeTugId !== null ? logistics.tug(w.activeTugId) : undefined;
          if (!tug || !tug.visible || this.underFloor.has(tug.id) || tug.phase === 'atStandWork' || tug.phase === 'done' || (tug.phase === 'unloadingAtDock' && this.inside === 'off')) continue;
        }
        this.drawWorker(w, alpha, poseTime);
      }
    }

    if (this.tugMesh) {
      this.tugMesh.count = tugCount;
      uploadInstances(this.tugMesh.instanceMatrix, tugCount);
    }
    if (this.cartMesh) {
      this.cartMesh.count = cartCount;
      uploadInstances(this.cartMesh.instanceMatrix, cartCount);
    }
    if (this.dollyMesh) {
      this.dollyMesh.count = dollyCount;
      uploadInstances(this.dollyMesh.instanceMatrix, dollyCount);
    }
    if (this.uldMesh) {
      this.uldMesh.count = uldCount;
      uploadInstances(this.uldMesh.instanceMatrix, uldCount);
    }
    this.apronBags.end();
    this.interiorBags.end();
    this.handlerCrowd?.end();
    this.tsaCrowd?.end();
    this.clerkCrowd?.end();
  }

  private drawWorker(w: BaggageWorker, alpha: number, poseTime: number): void {
    const crowd =
      w.role === 'tsa_screener' || w.role === 'tsa_search'
        ? this.tsaCrowd
        : w.role === 'encoder'
          ? this.clerkCrowd
          : this.handlerCrowd;
    if (!crowd) return;

    const wx = w.px + (w.x - w.px) * alpha;
    const wy = w.py + (w.y - w.py) * alpha;
    const wh = w.ph + (w.h - w.ph) * alpha;
    const hdg = lerpAngle(w.pheading, w.heading, alpha);
    const seed = hashId(w.id);
    const outfit = mix(seed, 19) % OUTFITS;

    let clipName = 'idle';
    if (w.action === 'sit' && crowd.model.info.poses?.sit) clipName = 'sit';
    else if (w.action === 'pickup' && crowd.model.info.poses?.pickup) clipName = 'pickup';
    else if (w.action === 'lift' && crowd.model.info.poses?.lift) clipName = 'lift';
    else if (w.action === 'carry' && crowd.model.info.poses?.carry) clipName = 'carry';
    else if (w.action === 'walk' && crowd.model.info.poses?.walk) clipName = 'walk';

    const [first, count] = crowd.pose(clipName);
    let frame = first;
    if (count > 1) {
      if (w.action === 'pickup' || w.action === 'lift' || w.action === 'carry') {
        frame = first + Math.min(count - 1, Math.floor(w.actionPhase * count));
      } else {
        const phase = (((poseTime / IDLE_SECONDS + (mix(seed, 53) % 1000) / 1000) % 1) + 1) % 1;
        frame = first + Math.min(count - 1, Math.floor(phase * count));
      }
    }

    crowd.add(wx, wy, wh, hdg, frame, outfit, 1.0);
    this.pickWorkers.push({ id: w.id, x: wx, y: wy, h: wh });
  }
}
