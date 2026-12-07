import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { isOnCurbCrosswalk } from '../src/shared/curb-decks.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { ACT, BRIDGE_FLOW, CURB_FLOW, People, ROLE } from '../src/sim/terminal/people.ts';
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
    const layout = loadLayoutFromDisk();
    const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, roads: true, people: true });
    sim.warmUp(1800, 600);
    const t = sim.terminals!;
    const p = t.people;

    // 1. Every SFO terminal with curbs has obstacle-free entrance door anchors on BOTH Departures and Arrivals.
    const curbBuildings = new Set<number>();
    for (const e of layout.roads.edges) if (e.curb) curbBuildings.add(e.curb.building);
    expect(curbBuildings.size).toBe(4);
    for (const bi of curbBuildings) {
      const dep = t.curbWalks.doors.filter((d) => d.door.building === bi && d.door.floor === 'departures');
      const arr = t.curbWalks.doors.filter((d) => d.door.building === bi && d.door.floor === 'arrivals');
      expect(dep.length, `building ${bi} departures anchors`).toBeGreaterThanOrEqual(3);
      expect(arr.length, `building ${bi} arrivals anchors`).toBeGreaterThanOrEqual(3);
    }

    // 2. Step 15 minutes at morning peak, auditing every curb walker for road safety, smooth motion, elevation and obstacles.
    const { study, look } = watchEveryone(sim, 20);
    const prevSerial = new Float64Array(p.capacity).fill(-1);
    const prevX = new Float32Array(p.capacity);
    const prevY = new Float32Array(p.capacity);
    const prevCurb = new Uint8Array(p.capacity);
    const offRoadCurb: string[] = [];
    const curbJumps: string[] = [];
    const badHeight: string[] = [];
    const activeBuildings = new Set<number>();
    let observedCurbSteps = 0;

    const steps = 1800; // 15 minutes at 0.5 s/step
    for (let step = 0; step < steps; step += 1) {
      sim.step();
      look(step);
      for (let i = 0; i < p.high; i += 1) {
        if (!p.alive[i]) {
          prevSerial[i] = -1;
          prevCurb[i] = 0;
          continue;
        }
        const onCurb = p.curb[i] !== 0 || p.act[i] === ACT.curb;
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

    // 4. Zero unsafe curb steps, zero curb obstacle crossings, and exact passenger accounting balance.
    expect(offRoadCurb).toEqual([]);
    expect(curbJumps).toEqual([]);
    expect(badHeight).toEqual([]);
    const curbAuditFindings = study.findings.filter((f) => f.key.includes('curb'));
    expect(curbAuditFindings).toEqual([]);

    const a = t.audit();
    const s = t.stats;
    expect(s.departing.created - s.departing.boarded - s.departing.missed - s.departing.cancelled - a.departingHere - a.departingRiding).toBe(0);
    expect(s.arriving.created - s.arriving.left - a.arrivingHere).toBe(0);
    expect(p.cutOff).toBe(0);
    expect(p.noCell).toBe(0);
    expect(t.noWayDown).toBe(0);
  }, 60_000);
});
