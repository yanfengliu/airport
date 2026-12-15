import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import type { People } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('walks from each scanner lane to the bridge entrance clear of the drawn partitions, glazing, and boarding readers', () => {
  standInCanvases();
  try {
    const layout = loadLayoutFromDisk();
    const sim = new Sim(layout, { seed: 7, startTime: 0, people: true });
    const t = sim.terminals!, p = t.people, seed = sim.airside.aircraft[0];
    const scene = buildInteriors(layout, t, new Map()).departures;
    scene.updateMatrixWorld(true);
    const geometry = ['interior-up-walls', 'interior-up-glass', 'interior-up-own'].map((name) => {
      const mesh = scene.getObjectByName(name) as THREE.Mesh;
      (mesh.material as THREE.Material).side = THREE.DoubleSide;
      return mesh;
    });
    const figures = new PeopleLayer(p.capacity, loadModelsFromDisk(['traveller-92f20c', 'neighborhood-child-8cc5ac']));
    const faults: string[] = [];
    let next = -1;
    for (const stand of ['E3', 'B21', 'B23', 'G3', 'E4']) {
      const gate = t.plan.holdroom.get(stand)!, queue = t.queues.get(gate.id)!;
      if (stand === 'E3') {
        const readers = t.fittings.items.filter((f) => f.kind === 'reader' && Math.hypot(f.x - gate.x, f.y - gate.y) < 3);
        expect(readers).toHaveLength(2);
        for (const f of readers) {
          const c = Math.cos(f.heading), s = Math.sin(f.heading);
          for (const u of [-0.17, 0.17]) for (const v of [-0.17, 0.17]) {
            expect(layout.terminals.buildings.some((b) => insidePolygon(b.poly, f.x + u * c - v * s, f.y + u * s + v * c))).toBe(true);
          }
        }
      }
      const visit = { ...seed.visit, stand, id: next--, aircraft: next--, onBlockAt: 0, doorsClosed: false, outboundCancelled: false, boardingOpen: true, etd: 1500 };
      const plane = new Aircraft(visit.aircraft, visit, seed.type, seed.airline);
      const parking = layout.airfield.stands.find((s) => s.id === stand)!;
      plane.phase = 'parked';
      plane.x = parking.x; plane.y = parking.y; plane.heading = parking.heading;
      sim.airside['byId'].set(plane.id, plane);
      sim.airside.book.visits.set(visit.id, visit);
      const start = t.bridges.passage(visit, 300)!.boarding[0];
      for (const [lane, server] of queue.servers.entries()) {
        // The people and the lines are stepped by hand here, so nobody is brought to the readers: they are taken as staffed.
        for (const s of queue.servers) [s.open, s.attended] = [s === server, true];
        const person = t['addParty'](1, FLOOR.airside, server.x, server.y, 1, visit);
        t['atGate'](person, visit);
        let crossed = false;
        for (let k = 0; k < 800 && !crossed; k++) {
          const now = 300 + k * 0.5;
          t['now'] = now;
          const a = new THREE.Vector3(p.x[person], p.h[person], -p.y[person]);
          p.step(now, 0.5, person, p.capacity);
          p.stepQueues(now);
          if (t.bridges.flightOf(person) !== visit) continue;
          crossed = Boolean(p.bridge[person]);
          if (crossed) expect(Math.hypot(a.x - start.x, a.z + start.y), stand + ' reaches the bridge entrance').toBeLessThan(0.02);
          const dir = new THREE.Vector3(p.x[person] - a.x, p.h[person] - a.y, -p.y[person] - a.z);
          const distance = dir.length();
          if (distance < 0.001) continue;
          dir.normalize();
          for (const h of [0.35, 1.1, 1.7]) {
            const origin = a.clone(); origin.y += h;
            const hit = new THREE.Raycaster(origin, dir, 0, distance).intersectObjects(geometry, false)[0];
            if (hit) faults.push(stand + ' lane ' + lane + ' at ' + h + ' m: ' + hit.object.name);
          }
        }
        expect(crossed, stand + ' lane ' + lane + ' reaches the bridge').toBe(true);
        t.bridges.finish(person);
        p.remove(person);
        if (stand === 'E3' || stand === 'B21') {
          // Check the two adults' actual rendered placements from the scan until both clear the reader by the doorway.
          const family = t['addParty'](1, FLOOR.airside, server.x, server.y, 4, visit);
          const onlyFamily: People = Object.create(p);
          onlyFamily.alive = new Uint8Array(p.capacity);
          onlyFamily.alive[family] = 1;
          t['atGate'](family, visit);
          const previous: THREE.Vector3[] = [];
          let frames = 0;
          let min = Infinity;
          for (let k = 0; k < 400; k++) {
            const now = 300 + k * 0.5;
            t['now'] = now;
            p.step(now, 0.5, family, p.capacity);
            p.stepQueues(now);
            if (t.bridges.flightOf(family) !== visit) continue;
            if (p.bridge[family] && Math.hypot(p.x[family] - start.x, p.y[family] - start.y) > 4) break;
            for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
              figures.update(onlyFamily, alpha, 50, gate.x, gate.y);
              if (p.readerWalk(family)) {
                // At B21 the reader is less than one file length from the entrance.
                // Three family members used to occupy the same spot for over a second.
                const { count, pos } = figures.drawnPeople();
                expect(count).toBe(4);
                for (let i = 0; i < count; i++) for (let j = 0; j < i; j++) {
                  min = Math.min(min, Math.hypot(pos[i * 4] - pos[j * 4], pos[i * 4 + 1] - pos[j * 4 + 1]));
                }
              }
              const adults = figures.group.getObjectByName('crowd-traveller-92f20c') as THREE.InstancedMesh;
              expect(adults.count).toBe(2);
              for (let i = 0; i < adults.count; i++) {
                const pose = new THREE.Matrix4();
                adults.getMatrixAt(i, pose);
                const at = new THREE.Vector3().setFromMatrixPosition(pose);
                at.y += 0.6;
                const a = previous[i];
                if (a && a.distanceTo(at) > 0.0001) {
                  const dir = at.clone().sub(a).normalize();
                  for (const offset of [-0.12, 0, 0.12]) {
                    const origin = a.clone();
                    origin.x -= dir.z * offset;
                    origin.z += dir.x * offset;
                    const hit = new THREE.Raycaster(origin, dir, 0, a.distanceTo(at)).intersectObject(geometry[2])[0];
                    if (hit) faults.push(stand + ' lane ' + lane + ' front-row adult ' + i + ' meets reader at ' + hit.point.x.toFixed(3) + ', ' + (-hit.point.z).toFixed(3));
                  }
                }
                previous[i] = at;
              }
              frames++;
            }
          }
          expect(frames).toBeGreaterThan(35);
          expect(Number.isFinite(min)).toBe(true);
          expect(min, stand + ' lane ' + lane).toBeGreaterThan(0.1);
          expect(Boolean(p.bridge[family])).toBe(true);
          t.bridges.finish(family);
          p.remove(family);
        }
      }
    }
    expect(faults).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});
