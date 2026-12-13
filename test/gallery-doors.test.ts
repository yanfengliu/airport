import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('brings every international gate through a supported, open entrance before joining the walk to passport control', () => {
  const layout = loadLayoutFromDisk();
  const t = new Sim(layout, { seed: 7, startTime: 28800, people: true }).terminals!;
  const { people, plan } = t;
  const gates = [...plan.holdroom].filter(([, room]) => plan.customs.has(room.area));
  expect(gates.map(([gate]) => gate)).toEqual(expect.arrayContaining(['A3', 'A7', 'G1', 'G8', 'G10']));
  expect(gates.length).toBeGreaterThanOrEqual(24);
  const doors = [...new Set(t.galleryDoors.values())];
  expect(doors.flatMap(d => d.gates).sort()).toEqual(gates.map(([gate]) => gate).sort());
  expect(doors.some(d => d.gates.length > 1)).toBe(true);

  for (const [gate, room] of gates) {
    const hall = plan.customs.get(room.area)!;
    const d = t.galleryDoors.get(room.id)!;
    expect(d.gates, gate).toContain(gate);
    const id = people.add(ROLE.passenger, FLOOR.airside, room.x, room.y, 1.4, 2, 0, 3);
    people.setScript(id, [...t['sterileEntry'](room), ...t['entryWay'](hall)]);
    const path = people.plannedPath(id);
    const k = path.findIndex(point => point.floor === FLOOR.arrivals);
    expect(k, gate).toBeGreaterThan(0);
    const from = path[k - 1], a = path[k], b = path[k + 1];
    expect(Math.hypot(from.x - a.x, from.y - a.y, from.h - a.h), gate).toBeLessThan(0.01);
    expect(Math.hypot(a.x - d.approach.x, a.y - d.approach.y), gate).toBeLessThan(0.01);
    expect(Math.hypot(b.x - d.inside.x, b.y - d.inside.y, b.h - a.h), gate).toBeLessThan(0.01);
    const areas = layout.terminals.areas.filter(r => r.name === 'Sterile corridor ' + room.area || r.name === 'Primary queueing ' + room.area);
    expect(areas.some(r => insidePolygon(r.poly, a.x, a.y)), gate).toBe(false);
    expect(areas.some(r => insidePolygon(r.poly, b.x, b.y)), gate).toBe(true);
    expect(people.obstacles![FLOOR.arrivals].within(a.x, a.y, b.x, b.y, 1.35), gate).toBe(false);

    // Drive this party alone, checking the actual movement as well as the drawn route.
    let crossing = 0, passed = false;
    for (let tick = 0; tick < 600 && !passed; tick++) {
      const x = people.x[id], y = people.y[id], h = people.h[id];
      people.step(28800 + tick / 4, 0.25, id, people.high + 1);
      if (people.floor[id] !== FLOOR.arrivals) continue;
      const dx = people.x[id] - d.x, dy = people.y[id] - d.y;
      const along = dx * Math.cos(d.heading) + dy * Math.sin(d.heading);
      expect(Math.hypot(x - people.x[id], y - people.y[id], h - people.h[id]), gate).toBeLessThan(0.4);
      if (!crossing) expect(along, gate).toBeLessThan(-1.5);
      expect(Math.abs(dx * Math.sin(d.heading) - dy * Math.cos(d.heading)), gate).toBeLessThan(0.15);
      crossing++;
      passed = along > 1.5;
    }
    expect(passed, gate).toBe(true);
    expect(crossing, gate).toBeGreaterThan(8);
    people.remove(id);
  }

  standInCanvases();
  try {
    const scene = buildInteriors(layout, t, new Map(), ['arrivals']).arrivals;
    const frame = scene.getObjectByName('interior-gallery-entrances')!;
    const walls = [frame, scene.getObjectByName('interior-down-walls')!, scene.getObjectByName('interior-down-glass')!];
    const floor = [frame, scene.getObjectByName('interior-down-floor')!];
    const signs = scene.getObjectByName('gallery-gate-signs')!;
    const down = new THREE.Vector3(0, -1, 0);
    for (const { gates, heading, approach: a, inside: b } of doors) {
      const label = gates.join('/');
      const h = plan.heightAt(FLOOR.arrivals, b.x, b.y);
      const along = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const at = (side: number, up: number) => new THREE.Vector3(a.x + side * along.z, h + up, -a.y - side * along.x);
      for (const side of [-1.25, 0, 1.25]) {
        for (const up of [0.5, 1.8]) {
          const ray = new THREE.Raycaster(at(side, up), along, 0, length);
          expect(ray.intersectObjects(walls, false).map(hit => hit.object.name), label).toEqual([]);
        }
        for (const distance of [0, length / 2, length]) {
          const ray = new THREE.Raycaster(at(side, 0.2).addScaledVector(along, distance), down, 0, 0.3);
          expect(ray.intersectObjects(floor, false).length, label).toBeGreaterThan(0);
        }
      }
      expect(new THREE.Raycaster(at(0, 4), down, 0, 2).intersectObject(signs, false).length, label).toBeGreaterThan(0);
      const face = new THREE.Raycaster(at(0, 2.7).addScaledVector(along, length), along.clone().negate(), 0, length);
      expect(face.intersectObject(signs, false).length, label).toBeGreaterThan(0);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
