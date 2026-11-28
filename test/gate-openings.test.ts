import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { bridgeLines } from '../src/shared/jet-bridge.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import { Sim } from '../src/sim/sim.ts';
import { PassengerBridges } from '../src/sim/terminal/passenger-bridges.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { buildTerminalShells } from '../src/render/static/terminals.ts';
import type { FacadeTextures } from '../src/render/textures.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('leaves a full-height doorway in the exterior and cutaway at every boarding bridge, with the lower storey sealed', () => {
  // Only the floor texture needs a canvas. The raycasts below use the actual three.js wall meshes.
  const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8Array(w * h * 4) }), putImageData() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, fill() {} };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  try {
    const layout = loadLayoutFromDisk();
    const lines = bridgeLines(layout);
    const sim = new Sim(layout, { seed: 7, startTime: 0, people: true });
    const floors = buildInteriors(layout, sim.terminals!, new Map());
    const facade = new THREE.CanvasTexture();
    const textures: FacadeTextures = { glass: facade, glassLit: facade, windows: facade, windowsLit: facade, decks: facade, decksLit: facade };
    const { shell } = buildTerminalShells(layout.terminals, textures, [], lines);
    const mesh = (group: THREE.Group, name: string) => {
      const result = group.getObjectByName(name) as THREE.Mesh;
      (result.material as THREE.Material).side = THREE.DoubleSide;
      result.updateMatrixWorld(true);
      return result;
    };
    const outside = mesh(shell, 'terminal-glass');
    const inside = [mesh(floors.departures, 'interior-up-glass'), mesh(floors.departures, 'interior-up-walls')];
    const blocked: string[] = [];
    const seedPlane = sim.airside.aircraft[0];
    const t = sim.terminals!;
    const parked = new Map<number, Aircraft>();
    const bridges = new PassengerBridges(layout, t.plan, t.people, t.fittings, (v) => parked.get(v.aircraft));
    for (const line of lines) {
      const { x, y, height, edge, building } = line.threshold;
      const ring = layout.terminals.buildings.find((b) => b.id === building)!.poly.outer;
      const next = (edge + 2) % ring.length;
      const tangent = new THREE.Vector3(ring[next] - ring[edge], 0, ring[edge + 1] - ring[next + 1]).normalize();
      const normal = new THREE.Vector3(-tangent.z, 0, tangent.x);
      const cast = (side: number, h: number) => {
        const origin = new THREE.Vector3(x, height + h, -y).addScaledVector(tangent, side).addScaledVector(normal, -0.45);
        return new THREE.Raycaster(origin, normal, 0, 0.9);
      };
      for (const [side, h] of [[-0.55, 0.25], [0, 1.2], [0.55, 2.02]]) {
        const hits = cast(side, h).intersectObjects([outside, ...inside], false);
        if (hits.length) blocked.push(line.stand + ' ' + hits[0].object.name);
      }
      const visit = { ...seedPlane.visit, stand: line.stand, onBlockAt: 0, doorsClosed: false, aircraft: -1234 };
      const plane = new Aircraft(visit.aircraft, visit, seedPlane.type, seedPlane.airline);
      plane.phase = 'parked';
      const stand = layout.airfield.stands.find((s) => s.id === line.stand)!;
      plane.x = stand.x; plane.y = stand.y; plane.heading = stand.heading;
      // Use a real passage and its selected indoor cell for every gate, even unoccupied ones.
      parked.set(plane.id, plane);
      const passage = bridges.passage(visit, 300);
      expect(passage, line.stand + ' connects to a reachable indoor cell').toBeDefined();
      // The furnished approach may turn inside the frame before crossing the wall.
      const points = passage!.points;
      const doorIndex = points.findIndex((point) => point.x === x && point.y === y);
      expect(doorIndex).toBeGreaterThan(0);
      for (let i = 1; i <= doorIndex; i++) {
        const a = points[i - 1], b = points[i];
        const dir = new THREE.Vector3(b.x - a.x, 0, a.y - b.y);
        const length = dir.length();
        dir.normalize();
        for (const h of [0.35, 1.1, 1.7]) {
          const origin = new THREE.Vector3(a.x, height + h, -a.y);
          const hits = new THREE.Raycaster(origin, dir, 0, length).intersectObjects([outside, ...inside], false);
          if (hits.length) blocked.push(line.stand + ' indoor approach at ' + h + ' m: ' + hits[0].object.name);
        }
      }
      // A facade removed wholesale would pass the empty-space test. Check its spandrel and transom.
      expect(cast(0, -0.6).intersectObject(outside).length, line.stand + ' below').toBeGreaterThan(0);
      expect(cast(0, 2.85).intersectObject(outside).length, line.stand + ' above').toBeGreaterThan(0);
    }
    expect(lines.map((line) => line.stand).sort()).toEqual(layout.airfield.stands.filter((stand) => stand.contact).map((stand) => stand.id).sort());
    expect(blocked).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});
