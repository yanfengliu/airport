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

it('renders the arrivals-lobby café only downstairs and leaves the way from the lobby to every counter open', () => {
  standInCanvases();
  const ids = ['cafe-counter-d8b226', 'back-bar-shelf-unit-11ab89'];
  try {
    const terminal = new Sim(layout, {seed: 7, startTime: 8 * 3600, people: true}).terminals!;
    const shop = terminal.plan.places.find(p => p.room === data.areas.indexOf(cafe))!;
    expect(shop.floor).toBe(FLOOR.arrivals);
    const spots = terminal.fittings.aisles.get(shop.id)!;
    expect(spots).toHaveLength(4 * 3);
    const scene = buildInteriors(layout, terminal, loadModelsFromDisk(ids));
    // The map draws a partition along the whole 15 m opening and 3 m past it. Test the
    // approach from the hall, through what walkers see and through both cutaway meshes.
    const barriers = ['interior-down-walls', 'interior-down-glass'].map(name => scene.arrivals.getObjectByName(name)!);
    const floor = terminal.plan.grids[FLOOR.arrivals];
    const lobby = orient(data.areas.find(a => a.name === 'International arrival waiting area')!.poly);
    let gridEntries = 0;
    for (let i = 0; i < spots.length; i += 3) {
      const [x, y, heading] = spots.slice(i, i + 3);
      const [dx, dy] = [Math.cos(heading), Math.sin(heading)];
      const [ax, ay] = [x - 3 * dx, y - 3 * dy];
      expect((lobby.x - x) * dx + (lobby.y - y) * dy).toBeLessThan(0);
      expect(insidePolygon(cafe.poly, ax, ay)).toBe(false);
      expect(insidePolygon(cafe.poly, x, y)).toBe(true);
      const [from, to] = [floor.cellAt(ax, ay), floor.cellAt(x, y)];
      expect(Math.min(from, to)).toBeGreaterThanOrEqual(0);
      if (!insidePolygon(cafe.poly, floor.cx[from], floor.cy[from]) && insidePolygon(cafe.poly, floor.cx[to], floor.cy[to]) && floor.wallBetween(from, to) === 0) gridEntries += 1;
      const start = new THREE.Vector3(ax, terminal.plan.heightAt(shop.floor, x, y) + 1.2, -ay);
      const ray = new THREE.Raycaster(start, new THREE.Vector3(dx, 0, -dy), 0, 3);
      expect(ray.intersectObjects(barriers, false).map(h => h.object.name)).toEqual([]);
      expect(terminal.people.obstacles![shop.floor].within(ax, ay, x, y, 0.25)).toBe(false);
    }
    expect(gridEntries).toBeGreaterThan(0);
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
