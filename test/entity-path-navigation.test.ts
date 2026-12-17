// Whole-class tests for Milestone 2 entity interaction features:
// 1. Clicking any entity shows its live planned 3D route and destination.
// 2. Jumping to associated entities, destinations, or going Back switches rendering to the right floor level.
// 3. The 3D path ribbon, marching chevrons and destination beacon are pure, finite and strictly pause-invariant.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { entityPlannedPath, type PickSources } from '../src/app/inspect.ts';
import { SelectionPathLayer } from '../src/render/dynamic/selection-path-layer.ts';
import {
  floorHintForEntity,
  inspectGarageCar,
  inspectRoadVehicle,
  plannedPathForEntity,
  type FloorLevelHint,
  type SimEntityRef,
} from '../src/sim/planned-path.ts';
import { Sim } from '../src/sim/sim.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { CURB_FLOW, ROLE } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();

const VALID_FLOORS = new Set<FloorLevelHint>(['off', 'departures', 'arrivals', 'baggage']);

function polylineLength(pts: readonly { x: number; y: number; h: number }[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].h - pts[i - 1].h);
  }
  return total;
}

describe('Entity planned paths, destinations, and floor-level switching', () => {
  const sim = new Sim(layout, { seed: 7, startTime: 9 * 3600, roads: true, people: true });
  for (let i = 0; i < 600; i += 1) sim.step();

  it('produces finite, read-only planned paths and destinations across every entity kind', () => {
    const t = sim.terminals!;
    const refs: { label: string; ref: SimEntityRef; expectMoving?: boolean; expectFloor?: FloorLevelHint }[] = [];

    // 1. Walking departures-floor passenger
    let depWalker = -1;
    let arrWalker = -1;
    let outdoorWalker = -1;
    let pickupWalker = -1;
    let staffPerson = -1;
    for (let i = 0; i < t.people.high; i += 1) {
      if (!t.people.alive[i]) continue;
      const serial = t.people.serial[i];
      const role = t.people.role[i];
      const moving = t.people.plannedPath(i).length >= 2;
      const onDepartures = t.people.floor[i] === FLOOR.landside || t.people.floor[i] === FLOOR.airside;
      // Out of doors with some of the walk left, by the walk itself and not by the path asked
      // about: at its end they stand, waiting for a ride or about to go in, and their way is where
      // they are (until 8 December whoever was first out of doors was taken, moving or not, and
      // the test turned on who that happened to be).
      const curbEnd = t.people.curb[i] !== 0 ? t.people.curbTarget(i) : null;
      const walkLeft = curbEnd ? Math.hypot(curbEnd.x - t.people.x[i], curbEnd.y - t.people.y[i]) : 0;
      if (role === ROLE.passenger && depWalker < 0 && moving && onDepartures && t.people.curb[i] === 0 && t.people.bridge[i] === 0) {
        depWalker = serial;
      } else if (role === ROLE.passenger && arrWalker < 0 && moving && t.people.floor[i] === FLOOR.arrivals && t.people.curb[i] === 0 && t.people.bridge[i] === 0) {
        arrWalker = serial;
      } else if (role === ROLE.passenger && t.people.curb[i] !== 0 && walkLeft > 3) {
        // A pickup walk goes under the upper roadway. Distinguish it
        // from an exposed drop-off or parking deck by the walk itself.
        if (t.people.floor[i] === FLOOR.arrivals) {
          if (pickupWalker < 0) pickupWalker = serial;
        } else if (outdoorWalker < 0) outdoorWalker = serial;
      } else if (role !== ROLE.passenger && staffPerson < 0) {
        staffPerson = serial;
      }
    }
    expect(depWalker, 'active walking departures passenger exists').toBeGreaterThan(0);
    expect(arrWalker, 'active walking arrivals passenger exists').toBeGreaterThan(0);
    expect(staffPerson, 'active terminal staff member exists').toBeGreaterThan(0);
    refs.push({ label: 'departures passenger', ref: { kind: 'person', serial: depWalker }, expectMoving: true, expectFloor: 'departures' });
    refs.push({ label: 'arrivals passenger', ref: { kind: 'person', serial: arrWalker }, expectMoving: true, expectFloor: 'arrivals' });
    refs.push({ label: 'terminal staff', ref: { kind: 'person', serial: staffPerson } });
    expect(outdoorWalker, 'a passenger part-way along a walk at a curb or on a garage deck exists').toBeGreaterThan(0);
    refs.push({ label: 'curb/garage walker', ref: { kind: 'person', serial: outdoorWalker }, expectMoving: true, expectFloor: 'off' });
    expect(pickupWalker, 'a passenger approaching an arrivals curb exists').toBeGreaterThan(0);
    refs.push({ label: 'arrivals curb walker', ref: { kind: 'person', serial: pickupWalker }, expectMoving: true, expectFloor: 'arrivals' });

    // 2. Moving aircraft (approach / landing / taxiIn / taxiOut / takeoff / climb)
    const movingAircraft = sim.airside.aircraft.find(
      (a) => a.phase !== 'gone' && a.phase !== 'parked' && a.plannedPath(sim.airside.net).length >= 2,
    );
    expect(movingAircraft, 'active moving aircraft exists').toBeTruthy();
    refs.push({ label: `aircraft (${movingAircraft!.phase})`, ref: { kind: 'aircraft', id: movingAircraft!.id }, expectMoving: true, expectFloor: 'off' });

    // 3. Checked bags in BHS room, on apron tug, and on claim belt (or logistics)
    let bhsBagId = -1;
    let apronBagId = -1;
    let depBagId = -1;
    for (const b of t.baggageLogistics.bags()) {
      if (b.zone === 'baggage' && bhsBagId < 0) bhsBagId = b.id;
      if (b.zone === 'apron' && apronBagId < 0) apronBagId = b.id;
      if (b.zone === 'departures' && depBagId < 0) depBagId = b.id;
    }
    expect(bhsBagId, 'bag inside BHS hall exists').toBeGreaterThanOrEqual(0);
    refs.push({ label: 'BHS bag', ref: { kind: 'bag', id: bhsBagId }, expectMoving: true, expectFloor: 'baggage' });
    if (apronBagId >= 0) {
      refs.push({ label: 'apron tug bag', ref: { kind: 'bag', id: apronBagId }, expectMoving: true, expectFloor: 'off' });
    }
    if (depBagId >= 0) {
      refs.push({ label: 'check-in belt bag', ref: { kind: 'bag', id: depBagId }, expectMoving: true, expectFloor: 'departures' });
    }

    // 4. Static BHS worker and actively driving apron tug driver
    let staticWorkerId = '';
    let tugDriverId = '';
    for (const w of t.baggageLogistics.workers()) {
      if (w.role !== 'tug_driver' && !staticWorkerId) staticWorkerId = w.id;
      if (w.role === 'tug_driver' && w.activeTugId !== null && !tugDriverId) {
        const tug = t.baggageLogistics.tug(w.activeTugId);
        if (tug && tug.visible && (tug.phase === 'driving' || tug.phase === 'approach' || tug.phase === 'returning')) {
          const activeLen = (tug.activeLeg === 'approach' ? tug.approachPath : tug.activeLeg === 'return' ? tug.returnPath : tug.drivePath).length;
          if (activeLen - tug.dist > 15) tugDriverId = w.id;
        }
      }
    }
    expect(staticWorkerId, 'static BHS worker exists').toBeTruthy();
    refs.push({ label: 'static BHS worker', ref: { kind: 'baggageWorker', id: staticWorkerId }, expectFloor: 'baggage' });
    if (tugDriverId) {
      refs.push({ label: 'apron tug driver', ref: { kind: 'baggageWorker', id: tugDriverId }, expectMoving: true, expectFloor: 'off' });
    }

    // 5. Live road vehicles
    const activeVehicles = sim.roads!.traffic.vehicles.filter((v) => !v.gone);
    expect(activeVehicles.length, 'active road vehicles exist').toBeGreaterThan(0);
    const roadVeh = activeVehicles[0];
    const roadInfo = inspectRoadVehicle(sim, roadVeh.id);
    expect(roadInfo).toBeTruthy();
    expect(roadInfo!.headingTo.length).toBeGreaterThan(0);
    refs.push({ label: 'road vehicle', ref: { kind: 'vehicle', id: roadVeh.id }, expectMoving: true, expectFloor: 'off' });

    // 6. Dynamic parking-garage car (if active at this instant)
    if (t.garageWalks.cars.length > 0) {
      const gc = t.garageWalks.cars[0];
      const gcInfo = inspectGarageCar(sim, gc.id);
      expect(gcInfo).toBeTruthy();
      refs.push({ label: 'garage car', ref: { kind: 'garageCar', id: gc.id }, expectFloor: 'off' });
    }

    // Purity check: computing planned paths and floor hints must NEVER mutate simulation state!
    const checksumBefore = sim.checksum();

    for (const item of refs) {
      const hint = floorHintForEntity(sim, item.ref);
      expect(VALID_FLOORS.has(hint), `${item.label} floor hint valid`).toBe(true);
      if (item.expectFloor) {
        expect(hint, `${item.label} floor hint matches`).toBe(item.expectFloor);
      }

      const plan = plannedPathForEntity(sim, item.ref);
      expect(plan, `${item.label} planned path non-null`).not.toBeNull();
      if (item.ref.kind === 'person') {
        expect(plan!.walker).toBe(item.ref.serial);
        const t = sim.terminals!;
        const idx = t.personBySerial(item.ref.serial);
        const h = t.people.h[idx];
        const end = t.plannedPath(idx).at(-1)!;
        if (t.people.curb[idx] === CURB_FLOW.leaving) {
          expect(plan!.destination!.floorHint, item.label + ' keeps the curb in view').toBe(hint);
        } else if (end.floor >= 0) {
          expect(plan!.destination!.floorHint, item.label + ' ends on the planned storey')
            .toBe(end.floor === FLOOR.arrivals ? 'arrivals' : 'departures');
        }
        expect(plan!.points[0].h - h).toBeGreaterThan(0);
        expect(plan!.points[0].h - h).toBeLessThan(0.02);
        if (plan!.active) {
          expect(entityPlannedPath(sim, item.ref, {} as PickSources)).toEqual(plan);
          const hidden = { people: { positionOfPerson: () => null } } as unknown as PickSources;
          expect(entityPlannedPath(sim, item.ref, hidden)).toEqual(plan);
          const feet = { x: plan!.points[0].x - 0.7, y: plan!.points[0].y + 0.1, h };
          const sources = { people: { positionOfPerson: () => feet } } as unknown as PickSources;
          const drawn = entityPlannedPath(sim, item.ref, sources)!;
          expect(drawn.points[0]).toEqual({ ...feet, h: h + 0.012 });
          expect(drawn.points.slice(1)).toEqual(plan!.points.slice(1));
        }
      }
      expect(VALID_FLOORS.has(plan!.floorHint), `${item.label} plan floorHint valid`).toBe(true);
      expect(plan!.points.length, `${item.label} has points`).toBeGreaterThanOrEqual(1);
      expect(plan!.destination, `${item.label} has destination`).not.toBeNull();
      expect(plan!.destination!.label.trim().length, `${item.label} destination label non-empty`).toBeGreaterThan(0);
      expect(VALID_FLOORS.has(plan!.destination!.floorHint), `${item.label} destination floorHint valid`).toBe(true);

      for (const p of plan!.points) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.h), `${item.label} finite point`).toBe(true);
      }
      const d = plan!.destination!;
      expect(Number.isFinite(d.x) && Number.isFinite(d.y) && Number.isFinite(d.h), `${item.label} finite destination`).toBe(true);

      if (item.expectMoving) {
        expect(plan!.points.length, `${item.label} multi-point route`).toBeGreaterThanOrEqual(2);
        expect(polylineLength(plan!.points), `${item.label} non-zero route length`).toBeGreaterThan(1.0);
      }
    }

    expect(sim.checksum(), 'plannedPathForEntity & floorHintForEntity are strictly pure').toBe(checksumBefore);
  });

  it('switches floor hints accurately across arrivals claim belts, departures, baggage halls, and outdoor entities', () => {
    const t = sim.terminals!;
    let claimBagId = -1;
    for (let step = 0; step < 300 && claimBagId < 0; step += 1) {
      for (let c = 0; c < t.fittings.carousels.length && claimBagId < 0; c += 1) {
        const cases = t.carouselCases(c, sim.time);
        if (cases.length > 0) claimBagId = cases[0].id;
      }
      if (claimBagId < 0) sim.step();
    }

    expect(claimBagId, 'active claim carousel bag exists').toBeGreaterThanOrEqual(0);
    expect(floorHintForEntity(sim, { kind: 'bag', id: claimBagId })).toBe('arrivals');
    const plan = plannedPathForEntity(sim, { kind: 'bag', id: claimBagId });
    expect(plan).not.toBeNull();
    expect(plan!.floorHint).toBe('arrivals');
    expect(plan!.points.length).toBeGreaterThanOrEqual(8);

    // Check every currently live aircraft maps to exterior 'off'
    for (const a of sim.airside.aircraft) {
      if (a.phase === 'gone') continue;
      expect(floorHintForEntity(sim, { kind: 'aircraft', id: a.id })).toBe('off');
    }

    // Check every live road vehicle maps to exterior 'off'
    for (const v of sim.roads!.traffic.vehicles.slice(0, 10)) {
      if (v.gone) continue;
      expect(floorHintForEntity(sim, { kind: 'vehicle', id: v.id })).toBe('off');
    }
  });

  it('lays a walking route and its moving arrows within a shoe sole of sloping pavement', () => {
    const layer = new SelectionPathLayer();
    const points = [{ x: 0, y: 0, h: 7.212 }, { x: 20, y: 15, h: 8.212 }];
    layer.update({ points, destination: null, color: 0, walker: 1, active: true, floorHint: 'departures' }, 6, 2);
    const floor = (p: THREE.Vector3) => 7.2 + (0.8 * p.x - 0.6 * p.z) / 25;
    const lengths: number[] = [];
    for (const child of layer.group.children) {
      if (!(child instanceof THREE.Mesh) || !child.visible) continue;
      const p = child.geometry.getAttribute('position');
      const arrows = child instanceof THREE.InstancedMesh;
      const m = new THREE.Matrix4();
      for (let i = 0; i < (arrows ? child.count : 1); i++) {
        if (arrows) child.getMatrixAt(i, m);
        for (let j = 0; j < (arrows ? p.count : points.length * 2); j++) {
          const q = new THREE.Vector3().fromBufferAttribute(p, j).applyMatrix4(m);
          lengths.push(q.y - floor(q));
        }
      }
    }
    expect(lengths.length).toBeGreaterThan(8);
    expect(Math.min(...lengths)).toBeGreaterThan(0);
    expect(Math.max(...lengths)).toBeLessThan(0.025);
  });

  it('renders 3D planned-path ribbons, marching chevrons, and destination beacon with zero pause drift', () => {
    const layer = new SelectionPathLayer();
    expect(layer.group.visible).toBe(false);

    const samplePath = {
      points: [
        { x: 0, y: 0, h: 6.2 },
        { x: 18, y: 0, h: 6.2 },
        { x: 36, y: 12, h: 6.2 },
        { x: 54, y: 24, h: 6.2 },
      ],
      destination: { x: 54, y: 24, h: 6.2, label: 'Gate B12', floorHint: 'departures' as const },
      color: 0xf59e0b,
      active: true,
      floorHint: 'departures' as const,
    };

    layer.update(samplePath, 80, 123.5);
    expect(layer.group.visible).toBe(true);

    const chevrons = layer.group.children.find((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
    expect(chevrons, 'instanced directional chevrons exist').toBeTruthy();
    expect(chevrons!.count).toBeGreaterThan(2);

    // Snapshot every matrix and child transform at t = 123.5
    const matA = new THREE.Matrix4();
    const snapA: number[] = [];
    for (let i = 0; i < chevrons!.count; i += 1) {
      chevrons!.getMatrixAt(i, matA);
      snapA.push(...matA.elements);
    }
    const beaconPosA = layer.group.children.map((c) => [c.position.x, c.position.y, c.position.z, c.scale.x, c.rotation.y]);

    // Pause invariance: updating again at the EXACT same simulation poseTime must produce 0.000 drift!
    layer.update(samplePath, 80, 123.5);
    const snapB: number[] = [];
    for (let i = 0; i < chevrons!.count; i += 1) {
      chevrons!.getMatrixAt(i, matA);
      snapB.push(...matA.elements);
    }
    const beaconPosB = layer.group.children.map((c) => [c.position.x, c.position.y, c.position.z, c.scale.x, c.rotation.y]);
    expect(snapB).toEqual(snapA);
    expect(beaconPosB).toEqual(beaconPosA);

    // Advancing simulation poseTime marches chevrons forward along the route
    layer.update(samplePath, 80, 125.0);
    const snapC: number[] = [];
    for (let i = 0; i < chevrons!.count; i += 1) {
      chevrons!.getMatrixAt(i, matA);
      snapC.push(...matA.elements);
    }
    expect(snapC).not.toEqual(snapA);

    // Clearing selection hides the entire overlay
    layer.update(null, 80, 125.0);
    expect(layer.group.visible).toBe(false);
  });
});
