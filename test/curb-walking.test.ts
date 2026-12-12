import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { isOnCurbCrosswalk } from '../src/shared/curb-decks.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { ACT, BRIDGE_FLOW, CURB_FLOW, People, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { watchEveryone } from '../tools/studies/everyone.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

function nearDrawnCount(layer: PeopleLayer): number {
  let total = 0;
  for (const child of layer.group.children) {
    if (child.name.startsWith('crowd-') && child instanceof THREE.InstancedMesh) total += child.count;
  }
  return total;
}

describe('curbside walking, vehicle handoff and roofs-on visibility', () => {
  it('draws outdoor curbside walkers with roofs on while keeping indoor and closed-bridge walkers hidden', () => {
    const models = loadModelsFromDisk(['traveller-92f20c', 'neighborhood-child-8cc5ac']);
    const grid = new NavGrid([{ outer: [0, 0, 40, 0, 40, 40, 0, 40] }], 2, { edge: 6, within: 4, share: 0.35 });
    const people = new People(16, [grid], () => 12.2);

    const indoor = people.add(ROLE.passenger, 1, 10, 10, 1.3, 0, 11, 1);
    const onBridge = people.add(ROLE.passenger, 2, 12, 10, 1.3, 0, 22, 1);
    people.followBridge(onBridge, [{ x: 12, y: 10, height: 12.2 }, { x: 20, y: 10, height: 12.2 }], BRIDGE_FLOW.boarding);
    const onCurb = people.add(ROLE.passenger, 1, 14, 10, 1.3, 0, 33, 2);
    people.followCurb(onCurb, [{ x: 14, y: 10, height: 12.0 }, { x: 14, y: 20, height: 12.2 }], CURB_FLOW.entering);
    expect(indoor).toBeGreaterThanOrEqual(0);

    const layer = new PeopleLayer(32, models);
    layer.showCurb = true;
    layer.floors = [false, false, false]; // roofs ON

    // Near camera: only the 2-person outdoor curb party is drawn as 3D characters; indoor and closed bridge stay hidden.
    layer.update(people, 0, 40, 14, 12, 1);
    expect(nearDrawnCount(layer)).toBe(2);
    expect((layer.group.children[0] as THREE.InstancedMesh).count).toBe(0);

    // Far camera: only the 2-person outdoor curb party is drawn as far figures.
    layer.update(people, 0, 600, 14, 12, 1);
    expect(nearDrawnCount(layer)).toBe(0);
    expect((layer.group.children[0] as THREE.InstancedMesh).count).toBe(2);

    // Departures cutaway: indoor (1) + open bridge (1) + outdoor curb (2) = 4 drawn near.
    layer.floors = [false, true, true];
    layer.update(people, 0, 40, 14, 12, 2);
    expect(nearDrawnCount(layer)).toBe(4);
  });

  it('walks departing and arriving travellers between stopped curb vehicles, sidewalks, crosswalks and open doors across all four SFO terminals', () => {
    // Three times the cars, vans and shuttles a passenger brings to the curbs on any day, so that
    // the morning has a hundred and more travellers walk out to one stopped for them whatever the
    // flights of the day: about one in eight of those walking out to the curb finds one there.
    // (Until 10 December the cases came about on seed 7 alone, a hundred of the hundred asked for;
    // on seeds 3 and 5 under sixty walked out to one.)
    const traffic = CONFIG.curbTraffic as { tripsPerPassenger: number };
    const trips = traffic.tripsPerPassenger;
    traffic.tripsPerPassenger = trips * 3;
    try {
      const layout = loadLayoutFromDisk();
      const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, roads: true, people: true });
      sim.warmUp(1800, 600);
      const t = sim.terminals!;
      const p = t.people;

      // 1. Every SFO terminal with curbs has obstacle-free entrance door anchors on BOTH Departures and Arrivals,
      // and check-in halls expose obstacle-free self-check-in kiosk spots.
      const curbBuildings = new Set<number>();
      for (const e of layout.roads.edges) if (e.curb) curbBuildings.add(e.curb.building);
      expect(curbBuildings.size).toBe(4);
      for (const bi of curbBuildings) {
        const dep = t.curbWalks.doors.filter((d) => d.door.building === bi && d.door.floor === 'departures');
        const arr = t.curbWalks.doors.filter((d) => d.door.building === bi && d.door.floor === 'arrivals');
        expect(dep.length, `building ${bi} departures anchors`).toBeGreaterThanOrEqual(3);
        expect(arr.length, `building ${bi} arrivals anchors`).toBeGreaterThanOrEqual(3);
      }
      expect(t.fittings.checkinKiosks.size).toBeGreaterThanOrEqual(15);
      const totalKioskSpots = [...t.fittings.checkinKiosks.values()].reduce((n, k) => n + k.spots.length / 3, 0);
      expect(totalKioskSpots).toBeGreaterThanOrEqual(100);

      // 2. Step 15 minutes at morning peak, auditing every curb walker for road safety, smooth motion,
      // elevation, obstacles, and coupled car-passenger drop-off/pick-up lifecycles.
      const { study, look } = watchEveryone(sim, 20);
      const prevSerial = new Float64Array(p.capacity).fill(-1);
      const prevX = new Float32Array(p.capacity);
      const prevY = new Float32Array(p.capacity);
      const prevCurb = new Uint8Array(p.capacity);
      const prevFloor = new Int8Array(p.capacity).fill(-1);
      const arrivalsGlass = new Obstacles();
      for (const panel of t.curbWalks.arrivalFront.panels) arrivalsGlass.add(...panel);
      for (const w of t.plan.roadside) if (w.floor === 'arrivals') arrivalsGlass.add(w.pts[0], w.pts[1], w.pts[2], w.pts[3]);
      const throughGlass: string[] = [];
      const offRoadCurb: string[] = [];
      const curbJumps: string[] = [];
      const badHeight: string[] = [];
      const activeBuildings = new Set<number>();
      let observedCurbSteps = 0;

      interface TrackedPair {
        vehicleId: number;
        dir: number;
        initBags: number;
        sawEmpty: boolean;
        sawBags: boolean;
        carStoppedWhileCoupled: boolean;
        releasedAt: number;
        carDroveOff: boolean;
      }
      const tracked = new Map<number, TrackedPair>();
      const leftOnLastSteps: string[] = [];
      const roads = sim.roads!;
      const beforeCurb = { ...t.curbWalks.stats };
      const beforeKiosks = t.kioskStats.used;

      const steps = 1800; // 15 minutes at 0.5 s/step
      for (let step = 0; step < steps; step += 1) {
        sim.step();
        look(step);
        const vehById = new Map(roads.traffic.vehicles.map((v) => [v.id, v]));
        for (let i = 0; i < p.high; i += 1) {
          if (!p.alive[i]) {
            prevSerial[i] = -1;
            prevCurb[i] = 0;
            continue;
          }
          const ser = p.serial[i];
          // Include indoor approaches to the curb, bends along the sidewalk and staff
          // crossing the hall. A check only at the mapped door missed all three.
          if (p.floor[i] === FLOOR.arrivals && prevFloor[i] === FLOOR.arrivals && prevSerial[i] === ser &&
            arrivalsGlass.crosses(prevX[i], prevY[i], p.x[i], p.y[i])) {
            throughGlass.push(`#${ser} at ${p.x[i].toFixed(1)}, ${p.y[i].toFixed(1)} on step ${step}`);
          }
          prevFloor[i] = p.floor[i];
          const vid = t.curbWalks.vehicleFor(i);
          const bagsNow = p.luggage[i] + p.cabinLuggage[i];
          if (vid >= 0 && !tracked.has(ser)) {
            tracked.set(ser, {
              vehicleId: vid,
              dir: p.curb[i],
              initBags: bagsNow,
              sawEmpty: bagsNow === 0,
              sawBags: bagsNow > 0,
              carStoppedWhileCoupled: true,
              releasedAt: -1,
              carDroveOff: false,
            });
          }
          const rec = tracked.get(ser);
          if (rec) {
            if (bagsNow === 0) rec.sawEmpty = true;
            if (bagsNow > 0) rec.sawBags = true;
            if (vid === rec.vehicleId) {
              const v = vehById.get(rec.vehicleId);
              if (v && v.v > 0.2) {
                // Never from under someone on the last steps of their walk to it (8 December: a van
                // at an arrivals island pulled out at the cap on its wait, two parties 4 m and 9 m
                // from its door).
                const end = p.curbTarget(i);
                const left = end ? Math.hypot(end.x - p.x[i], end.y - p.y[i]) : Infinity;
                if (rec.carStoppedWhileCoupled && left <= CONFIG.curbDropOff.lastSteps.within) leftOnLastSteps.push(`step ${step}: vehicle ${rec.vehicleId} pulled out with #${ser} ${left.toFixed(1)} m from the end of their walk to it`);
                rec.carStoppedWhileCoupled = false;
              }
            } else if (rec.releasedAt < 0) {
              rec.releasedAt = sim.time;
            }
          }
          const onCurb = (p.curb[i] !== 0 || p.act[i] === ACT.curb) && !t.garageWalks.isWalking(i);
          if (onCurb) {
            observedCurbSteps += 1;
            const x = p.x[i];
            const y = p.y[i];
            const h = p.h[i];
            activeBuildings.add(t.plan.buildingAt(x, y));

            // Curb walkers may step on road paving ONLY inside a marked zebra crosswalk strip.
            if (!t.plan.paving.clear(x, y, h) && !isOnCurbCrosswalk(t.plan.curbDecks.crosswalks, x, y, h)) {
              if (offRoadCurb.length < 10) {
                offRoadCurb.push(`step ${step} #${p.serial[i]} at (${x.toFixed(1)}, ${y.toFixed(1)}, ${h.toFixed(2)})`);
              }
            }

            // Feet must stay on the terminal's physical floor/sidewalk level (never drop to 0 m on elevated departures decks).
            const b = t.plan.buildingAt(x, y);
            const expected = t.plan.storeys[b]?.[p.floor[i]] ?? 0;
            if (Math.abs(h - expected) > 1.8) {
              if (badHeight.length < 10) {
                badHeight.push(`step ${step} #${p.serial[i]} h=${h.toFixed(2)} expected~${expected.toFixed(2)} floor=${p.floor[i]}`);
              }
            }

            if (prevSerial[i] === p.serial[i] && prevCurb[i] !== 0) {
              const moved = Math.hypot(x - prevX[i], y - prevY[i]);
              if (moved > p.speed[i] * 1.2 * CONFIG.dt + 0.05 && curbJumps.length < 10) {
                curbJumps.push(`step ${step} #${p.serial[i]} moved ${moved.toFixed(2)} m`);
              }
            }
          }
          prevSerial[i] = p.serial[i];
          prevX[i] = p.x[i];
          prevY[i] = p.y[i];
          prevCurb[i] = p.curb[i];
        }
        for (const rec of tracked.values()) {
          if (rec.releasedAt >= 0 && !rec.carDroveOff) {
            const v = vehById.get(rec.vehicleId);
            if (!v || v.gone || v.v > 0.5) rec.carDroveOff = true;
          }
        }
      }

      // 3. Real vehicle-to-door and door-to-vehicle activity happened across all four terminals and center-island crosswalks.
      expect(observedCurbSteps).toBeGreaterThan(2000);
      expect(t.curbWalks.stats.fromVehicle).toBeGreaterThanOrEqual(100);
      expect(t.curbWalks.stats.toVehicle).toBeGreaterThanOrEqual(100);
      expect(t.curbWalks.stats.viaCrosswalk).toBeGreaterThanOrEqual(80);
      expect(t.curbWalks.stats.crosswalkYields).toBeGreaterThan(0);
      for (const bi of curbBuildings) {
        expect(activeBuildings.has(bi), `expected curbside walkers at terminal building ${bi}`).toBe(true);
      }

      // 4. Real coupled drop-off (alight empty -> unload trunk -> goodbye -> car drives off),
      // pick-up (walk out -> load trunk -> board -> car drives off), and self-check-in kiosk usage.
      const depPairs = [...tracked.values()].filter((r) => r.dir === CURB_FLOW.entering);
      const arrPairs = [...tracked.values()].filter((r) => r.dir === CURB_FLOW.leaving);
      expect(depPairs.length).toBeGreaterThanOrEqual(50);
      expect(depPairs.filter((r) => r.initBags === 0 && r.sawBags).length).toBeGreaterThanOrEqual(45);
      expect(depPairs.every((r) => r.carStoppedWhileCoupled), 'every drop-off car stayed stopped while coupled').toBe(true);
      const depCompleted = depPairs.filter((r) => r.releasedAt >= 0 && sim.time - r.releasedAt >= 15);
      expect(depCompleted.length).toBeGreaterThanOrEqual(45);
      expect(depCompleted.filter((r) => r.carDroveOff).length / depCompleted.length).toBeGreaterThanOrEqual(0.95);

      expect(arrPairs.length).toBeGreaterThanOrEqual(50);
      expect(arrPairs.filter((r) => r.initBags > 0 && r.sawEmpty).length).toBeGreaterThanOrEqual(40);
      expect(arrPairs.filter((r) => r.carStoppedWhileCoupled).length / arrPairs.length).toBeGreaterThanOrEqual(0.98);
      expect(leftOnLastSteps).toEqual([]);
      const arrCompleted = arrPairs.filter((r) => r.releasedAt >= 0 && sim.time - r.releasedAt >= 15);
      expect(arrCompleted.length).toBeGreaterThanOrEqual(40);
      expect(arrCompleted.filter((r) => r.carDroveOff).length / arrCompleted.length).toBeGreaterThanOrEqual(0.95);

      expect(t.curbWalks.stats.bagsUnloaded - beforeCurb.bagsUnloaded).toBeGreaterThanOrEqual(45);
      expect(t.curbWalks.stats.goodbyes - beforeCurb.goodbyes).toBeGreaterThanOrEqual(50);
      expect(t.curbWalks.stats.dropOffsReleased - beforeCurb.dropOffsReleased).toBeGreaterThanOrEqual(40);
      expect(t.curbWalks.stats.bagsLoaded - beforeCurb.bagsLoaded).toBeGreaterThanOrEqual(40);
      expect(t.curbWalks.stats.pickUpsReleased - beforeCurb.pickUpsReleased).toBeGreaterThanOrEqual(40);
      expect(t.kioskStats.used - beforeKiosks).toBeGreaterThanOrEqual(40);

      // 5. Zero unsafe curb steps, zero curb/kiosk obstacle crossings, and exact passenger accounting balance.
      expect(offRoadCurb).toEqual([]);
      expect(throughGlass).toEqual([]);
      expect(curbJumps).toEqual([]);
      expect(badHeight).toEqual([]);
      const curbAuditFindings = study.findings.filter((f) => f.key.includes('curb'));
      expect(curbAuditFindings).toEqual([]);
      const kioskInsideFindings = study.findings.filter((f) => f.rule === 'inside' && f.note?.includes('kiosk'));
      expect(kioskInsideFindings).toEqual([]);

      const a = t.audit();
      const s = t.stats;
      expect(s.departing.created - s.departing.boarded - s.departing.missed - s.departing.cancelled - a.departingHere - a.departingRiding).toBe(0);
      expect(s.arriving.created - s.arriving.left - a.arrivingHere).toBe(0);
      expect(p.cutOff).toBe(0);
      expect(p.noCell).toBe(0);
      expect(t.noWayDown).toBe(0);
    } finally {
      traffic.tripsPerPassenger = trips;
    }
  }, 120_000);
});
