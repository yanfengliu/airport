import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { arrivalsFootprint } from '../src/render/static/arrivals-floor.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { pointOnClaimRing } from '../src/shared/claim-track.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon, withinAny } from '../src/sim/terminal/fittings.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('draws the real lower public halls, including claim extensions, while leaving the projecting upper storeys clear', () => {
  const layout = loadLayoutFromDisk(), data = layout.terminals;
  const t = new Sim(layout, { seed: 7, startTime: 0, people: true }).terminals!;
  const lower = arrivalsFootprint(data, t.plan);
  standInCanvases();
  try {
    const belt = 'baggage-reclaim-carousel-7ceef0';
    const cart = 'passenger-luggage-trolley-2e11d7';
    const scene = buildInteriors(layout, t, loadModelsFromDisk([belt, cart]));
    scene.arrivals.visible = true;
    const floor = scene.arrivals.getObjectByName('interior-down-floor')!;
    const upper = scene.departures.getObjectByName('interior-up-floor')!;
    const cast = (mesh: THREE.Object3D, x: number, y: number) =>
      new THREE.Raycaster(new THREE.Vector3(x, 10, -y), new THREE.Vector3(0, -1, 0), 0, 11).intersectObject(mesh, false).length > 0;

    // Each mapped public hall projects beyond the generalized roof. Its mapped passenger
    // floor continues past that outline, without filling the rest of the apron.
    const shells = withinAny(data.buildings.map(b => b.poly));
    for (const [name, x, y] of [
      ['Baggage claim B', -953.75, -481.25],
      ['Baggage claim B', -963.7, -485.5],
      ['Baggage claim B', -965.3, -487.2],
      ['Baggage Claim D', -778.75, -236.25],
      ['International arrival waiting area', -1316.25, -396.25],
    ] as const) {
      expect(insidePolygon(data.areas.find(a => a.name === name)!.poly, x, y)).toBe(true);
      expect(shells(x, y)).toBe(false);
      expect(lower.contains(x, y), name).toBe(true);
      expect(cast(floor, x, y), name).toBe(true);
    }

    for (const [name, x, y] of [
      ['Elevated covered walkway', -1231.25, -178.75],
      ['Elevated covered walkway', -741.25, -316.25],
      ['Executive terminal', -843.75, 1021.25],
    ] as const) {
      expect(cast(upper, x, y), name).toBe(true);
      expect(cast(floor, x, y), name).toBe(false);
    }
    let wingShown = 0, totalWing = 0;
    for (const b of data.buildings.filter(b => b.name.startsWith('International Boarding Area'))) {
      const samples = new NavGrid([b.poly], 10, CONFIG.walking.way);
      for (let i = 0; i < samples.count; i++) {
        // Off the corners of the walking floor's cells, which these samples fall on: at a corner the
        // floor drawn for any of four cells is struck, and `contains` asks of one.
        const x = samples.cx[i] + 0.7, y = samples.cy[i] + 0.4;
        const supported = lower.contains(x, y);
        if (i % 11 === 0) expect(cast(floor, x, y), b.name + ' rendered footprint').toBe(supported);
        wingShown += Number(supported);
        totalWing++;
      }
    }
    expect(wingShown / totalWing).toBeLessThan(0.5);
    const groundBuildings = withinAny(data.buildings.filter(b => b.minHeight === 0).map(b => b.poly));
    const grid = t.plan.grids[FLOOR.arrivals];
    for (let i = 0; i < grid.count; i += 89) {
      if (groundBuildings(grid.cx[i], grid.cy[i])) expect(cast(floor, grid.cx[i], grid.cy[i]), 'walkable arrivals hall').toBe(true);
    }

    // Four T3 curb doors sit exactly on vertices (two adjacent facade runs). Both runs
    // must stop short of the opening, and the real neighbouring panels remain present.
    const glass = scene.arrivals.getObjectByName('interior-down-glass')!;
    for (const [x, y] of [[-980.2, -108.4], [-961.4, -111.7], [-939.1, -118], [-908.7, -133.9]]) {
      expect(data.pois.some(p => p.kind === 'door' && p.x === x && p.y === y)).toBe(true);
      const ring = data.buildings.find(b => b.name === 'Terminal 3')!.poly.outer;
      const i = ring.findIndex((v, k) => k % 2 === 0 && v === x && ring[k + 1] === y);
      expect(i).toBeGreaterThanOrEqual(0);
      const next = (i + 2) % ring.length;
      const along = new THREE.Vector3(ring[next] - x, 0, y - ring[next + 1]).normalize();
      const across = new THREE.Vector3(-along.z, 0, along.x);
      const hits = (offset: number) => {
        const start = new THREE.Vector3(x, 1.85, -y).addScaledVector(along, offset).addScaledVector(across, -0.2);
        return new THREE.Raycaster(start, across, 0, 0.4).intersectObject(glass, false).length;
      };
      expect(hits(0.4), 'glazing leaves the entrance open').toBe(0);
      expect(hits(1.7), 'curbside facade beside the entrance').toBeGreaterThan(0);
    }

    // The extract rounds this threshold four centimetres beyond the facade.
    const door = data.pois.find(p => p.kind === 'door' && p.x === -952 && p.y === -114.4)!;
    expect(lower.evidence.doorFloor(door.x, door.y, door.level)).toBe('arrivals');
    const ray = new THREE.Raycaster(new THREE.Vector3(door.x, 1.85, -door.y + 0.5), new THREE.Vector3(0,0,-1), 0, 1);
    expect(ray.intersectObject(glass, false)).toHaveLength(0);

    const mapped = t.fittings.carousels.filter(c => c.track);
    const mappedNumbers = (terminal: number) => mapped.filter(c => c.publicTerminal === terminal)
      .map(c => c.publicNumber).sort((a, b) => a! - b!);
    expect(mappedNumbers(2)).toEqual([1, 2, 3, 4]);
    expect(mappedNumbers(3)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(mapped).toHaveLength(11);
    for (const { track, publicTerminal, publicNumber } of mapped) {
      for (let d = 0; d < track!.perimeter; d += 2) {
        const [x, y] = pointOnClaimRing(track!.path, track!.perimeter, d);
        expect(cast(floor, x, y), `real floor under T${publicTerminal} claim ${publicNumber}`).toBe(true);
      }
    }

    // Complete belt shapes survive the Terminals preset, while trolley LOD still works.
    const visibleInstances = (id: string) => scene.arrivals.children
      .filter(m => m.visible && m.name.includes(id))
      .reduce((n, m) => n + (m as THREE.InstancedMesh).count, 0);
    scene.update(t, 0, 60);
    const nearbyBelts = visibleInstances(belt);
    expect(nearbyBelts).toBeGreaterThan(0);
    expect(visibleInstances(cart)).toBeGreaterThan(0);
    scene.update(t, 0, 1750);
    expect(visibleInstances(belt)).toBe(nearbyBelts);
    expect(visibleInstances(cart)).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
