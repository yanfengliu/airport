import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { passengerFloorEvidence } from '../src/shared/passenger-floor-evidence.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon, orient } from '../src/sim/terminal/fittings.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const layout = loadLayoutFromDisk(), data = layout.terminals;
const evidence = passengerFloorEvidence(data);
const cafe = data.areas.find(a => a.kind === 'food' && a.name === 'Starbucks' && a.level === 1)!;

it('matches the signed arrivals floor to its local OSM level at each passenger terminal', () => {
  const examples = ['Baggage claim B', 'Baggage Claim D', 'United Odd Size Baggage Claim', 'International arrival waiting area', 'Baggage claim A', 'Baggage claim G'];
  for (const name of examples) {
    const i = data.areas.findIndex(a => a.name === name);
    expect(evidence.rooms[i], name).toBe('arrivals');
  }
  expect(evidence.rooms[data.areas.indexOf(cafe)]).toBe('arrivals');
  const upper = data.areas.findIndex(a => a.name === 'Check in aisle 1');
  const cx = orient(cafe.poly);
  expect(evidence.rooms[upper]).toBe('departures');
  const gateWing = data.areas.filter(a => a.level === 1 && (a.kind === 'gate' || a.name === 'United Club'));
  expect(gateWing.length).toBeGreaterThan(5);
  for (const a of gateWing) expect(evidence.rooms[data.areas.indexOf(a)], a.name).not.toBe('arrivals');
  expect(evidence.publicArrivalAreas).toContain(cafe);
  expect(evidence.publicArrivalAreas).toContain(data.areas.find(a => a.name === 'Sterile corridor G'));
  expect(evidence.publicArrivalAreas.some(a => a.kind === 'customs' || a.name === 'United Club')).toBe(false);
  expect(evidence.locate(cx.x, cx.y, 2)?.floor).toBe('departures');
  expect(evidence.locate(cx.x, cx.y, 3)).toBeUndefined();
  expect(evidence.locate(0, 0, 1)).toBeUndefined();
});

it('renders the arrivals-lobby café counters and shelves inside the mapped footprint only downstairs', () => {
  standInCanvases();
  const ids = ['cafe-counter-d8b226', 'back-bar-shelf-unit-11ab89'];
  try {
    const terminal = new Sim(layout, {seed: 7, startTime: 8 * 3600, people: true}).terminals!;
    const shop = terminal.plan.places.find(p => p.room === data.areas.indexOf(cafe))!;
    expect(shop.floor).toBe(FLOOR.arrivals);
    expect(terminal.fittings.aisles.get(shop.id)?.length).toBeGreaterThan(0);
    const scene = buildInteriors(layout, terminal, loadModelsFromDisk(ids));
    for (const id of ids) {
      const expected = [0, 0];
      [scene.arrivals, scene.departures].forEach((group, level) => {
        for (const mesh of group.children) {
          if (!(mesh instanceof THREE.InstancedMesh) || !mesh.name.includes(id)) continue;
          const matrix = new THREE.Matrix4(), vertex = new THREE.Vector3();
          for (let i = 0; i < mesh.count; i++) {
            mesh.getMatrixAt(i, matrix);
            const origin = vertex.setFromMatrixPosition(matrix);
            if (!insidePolygon(cafe.poly, origin.x, -origin.z)) continue;
            expected[level]++;
            // On the arrivals floor where it stands: this café is in the International Terminal, whose arrivals are at the gates' height.
            expect(origin.y).toBeCloseTo(terminal.plan.heightAt(FLOOR.arrivals, origin.x, -origin.z));
            expect(origin.y).toBeLessThan(terminal.plan.heightAt(FLOOR.landside, origin.x, -origin.z));
            const points = mesh.geometry.getAttribute('position');
            for (let k = 0; k < points.count; k++) {
              vertex.fromBufferAttribute(points, k).applyMatrix4(matrix);
              expect(insidePolygon(cafe.poly, vertex.x, -vertex.z)).toBe(true);
            }
          }
        }
      });
      expect(expected, id).toEqual([4, 0]);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
