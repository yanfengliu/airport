import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { arrivalsFootprint } from '../src/render/static/arrivals-floor.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { pointOnClaimRing } from '../src/shared/claim-track.ts';
import { flatRingDistance } from '../src/shared/geo.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon, withinAny } from '../src/sim/terminal/fittings.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { ROLE, STEP } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

// The low curb glass of Terminal 1 shares a corner with A. Its frame extends up to 15 cm past
// the edge of the slab. Measure to the actual triangles, including at non-square corners.
function atDomesticSlab(floor: THREE.Object3D, x: number, y: number): boolean {
  const geometry = (floor as THREE.Mesh).geometry;
  const index = geometry.index!, vertices = geometry.getAttribute('position');
  const point = new THREE.Vector3(x, 0.6 - 0.004, -y), near = new THREE.Vector3(), triangle = new THREE.Triangle();
  for (let k = 0; k < index.count; k += 3) {
    triangle.setFromAttributeAndIndices(vertices, index.getX(k), index.getX(k + 1), index.getX(k + 2));
    if (triangle.closestPointToPoint(point, near).distanceTo(point) <= 0.16) return true;
  }
  return false;
}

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
    const wings = data.buildings.filter(b => b.name.startsWith('International Boarding Area'));
    expect(wings.map(b => b.name).sort()).toEqual(['International Boarding Area A', 'International Boarding Area G']);
    const walls = scene.arrivals.getObjectByName('interior-down-walls')!;
    const glass = scene.arrivals.getObjectByName('interior-down-glass')!;
    const apron = scene.arrivals.getObjectByName('arrivals-apron')!;
    // Inspect actual vertices. A walking cell sticking out through a diagonal wall, a detached
    // service room and a partition without a floor all lie outside the surveyed passenger areas.
    const areas = [...lower.rooms, ...t.plan.walkways.map(outer => ({ outer: [...outer] })),
      ...lower.raised.map(i => data.buildings[i].poly)];
    const surveyed = withinAny(areas);
    let wingShown = 0, totalWing = 0;
    for (const b of wings) {
      const inWing = withinAny([b.poly]);
      const wingBase = t.plan.storeys[data.buildings.indexOf(b)][FLOOR.arrivals] - 0.004;
      const unsupported = new Set<string>();
      for (const mesh of [floor, walls, glass]) {
        const pos = (mesh as THREE.Mesh).geometry.getAttribute('position');
        const tolerance = mesh === floor ? 0.03 : 0.32; // Wall width plus survey rounding.
        let count = 0;
        for (let k = 0; k < pos.count; k++) {
          const x = pos.getX(k), y = -pos.getZ(k);
          if (!inWing(x, y)) continue;
          count++;
          if (surveyed(x, y) || areas.some(p => flatRingDistance(x, y, p.outer) <= tolerance)) continue;
          if (mesh !== floor && pos.getY(k) < wingBase && atDomesticSlab(floor, x, y)) continue;
          unsupported.add(`${mesh.name} at ${x.toFixed(2)}, ${y.toFixed(2)}`);
        }
        if (mesh !== glass) expect(count, b.name + ' ' + mesh.name).toBeGreaterThan(0);
      }
      expect([...unsupported].slice(0, 10), b.name).toEqual([]);
      const samples = new NavGrid([b.poly], 10, CONFIG.walking.way);
      for (let i = 0; i < samples.count; i++) {
        // Off the corners of the walking floor's cells, which these samples fall on: at a corner the
        // floor drawn for any of four cells is struck, and `contains` asks of one.
        const x = samples.cx[i] + 0.7, y = samples.cy[i] + 0.4;
        const supported = lower.contains(x, y);
        if (i % 11 === 0) {
          expect(cast(floor, x, y), b.name + ' rendered footprint').toBe(supported);
          expect(cast(apron, x, y), b.name + ' apron beneath the gates').toBe(true);
        }
        wingShown += Number(supported);
        totalWing++;
      }
    }
    expect(wingShown / totalWing).toBeLessThan(0.5);
    // The stray partition next to G1 was assigned to an adjoining elevated walkway, outside
    // the wing. Check it at both buildings' floor heights.
    for (const h of [0.6, 7.2]) {
      const ray = new THREE.Raycaster(new THREE.Vector3(-1255.1, h + 1, 179.9), new THREE.Vector3(0, 0, -1), 0, 2);
      expect(ray.intersectObject(walls, false)).toHaveLength(0);
    }
    const groundBuildings = withinAny(data.buildings.filter(b => b.minHeight === 0).map(b => b.poly));
    const grid = t.plan.grids[FLOOR.arrivals];
    for (let i = 0; i < grid.count; i += 89) {
      if (groundBuildings(grid.cx[i], grid.cy[i])) expect(cast(floor, grid.cx[i], grid.cy[i]), 'walkable arrivals hall').toBe(true);
    }

    // Four T3 curb doors sit exactly on vertices (two adjacent facade runs). Both runs
    // must stop short of the opening, and the real neighbouring panels remain present.
    // Inside the terminal these claim boundaries are crossed en route from the gates.
    // No second exterior pane may stand across the indoor route.
    for (const [name, x, y] of [
      ['Baggage claim A', -1198.94, -510.64], ['Baggage claim G', -1281.81, -236.79],
    ] as const) {
      expect(shells(x, y)).toBe(true);
      const claim = data.areas.find((a) => a.name === name)!.poly;
      expect(insidePolygon(claim, x, y - 0.5)).not.toBe(insidePolygon(claim, x, y + 0.5));
      const start = new THREE.Vector3(x, t.plan.levelHeightAt('arrivals', x, y) + 1.2, -y + 0.5);
      expect(new THREE.Raycaster(start, new THREE.Vector3(0, 0, -1), 0, 1).intersectObject(glass, false)).toHaveLength(0);
    }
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

it('routes indoor walks around the glass at claim corners and on both sides of the raised road ramps', () => {
  const t = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 8 * 3600, people: true }).terminals!;
  const p = t.people, floor = FLOOR.arrivals, grid = t.plan.grids[floor];
  const glass = new Obstacles();
  for (const pane of t.curbWalks.arrivalFront.panels) glass.add(...pane);
  for (const w of t.plan.roadside) if (w.floor === 'arrivals') glass.add(w.pts[0], w.pts[1], w.pts[2], w.pts[3]);
  function walk(id: number, script: number[], x: number, y: number) {
    p.setScript(id, [...script, STEP.leave, 0]);
    const path = p.plannedPath(id);
    const end = path.at(-1)!;
    expect(Math.hypot(end.x - x, end.y - y)).toBeLessThan(0.05);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      expect(glass.crosses(a.x, a.y, b.x, b.y), `from ${a.x},${a.y} to ${b.x},${b.y}`).toBe(false);
    }
    p.remove(id);
    return path;
  }
  // From a carousel in Claim B, the long shortcut to the exit clipped the outside corner.
  const x = -891.25, y = -468.75;
  const goal = p.addGoalField(floor, [grid.cellAt(x, y)], x, y);
  expect(glass.crosses(-946.26, -485.85, -942.83, -485.7)).toBe(true);
  for (const offset of [-0.6, 0, 0.6]) {
    const id = p.add(ROLE.passenger, floor, -957.92, -486.36, 1.3, 0, 0);
    p.oy[id] = offset;
    walk(id, [STEP.walk, goal, STEP.point, p.addPoint(x, y)], x, y);
  }

  // The staff paths to the desks in A used to go straight across the ramp in both directions.
  let obstructed = 0;
  for (const [area, { place, exit }] of t['customsOf']) {
    exit.desks.forEach((_, server) => {
      const { door, post, to, back, legs } = t['pointsOf'](`cbp:${area}:${server}`, { place, server, role: ROLE.officer });
      if (glass.crosses(...exit.doorOut, ...post)) obstructed++;
      const steps = (points: number[]) => points.flatMap((point) => [STEP.point, point]);
      // Breaks and shifts use this distance. Count every turn, including those out in the hall.
      const route = t.staffWayOf(place).ways[server];
      const out = walk(p.add(ROLE.officer, floor, ...door, 1.3, 0, 0), steps(to), ...post);
      const home = walk(p.add(ROLE.officer, floor, ...post, 1.3, 0, 0), steps(back), ...door);
      for (const path of [out, home.reverse()]) {
        expect(path).toHaveLength(route.length);
        path.forEach(({ x, y }, i) => expect(Math.hypot(x - route[i][0], y - route[i][1])).toBeLessThan(0.01));
        const walked = path.slice(1).reduce((sum, { x, y }, i) => sum + Math.hypot(x - path[i].x, y - path[i].y), 0);
        expect(Math.abs(walked - legs)).toBeLessThan(0.01);
      }
    });
  }
  expect(obstructed).toBeGreaterThan(0);
});
