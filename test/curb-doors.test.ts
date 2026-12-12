import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { buildCurbDecks, curbDecksOf } from '../src/shared/curb-decks.ts';
import { buildCurbDoors, CURB_DOOR_HEIGHT, isEntranceVestibule } from '../src/shared/curb-doors.ts';
import { bridgeLines } from '../src/shared/jet-bridge.ts';
import type { ClosedRoom, Layout, RoadEdge, TerminalBuilding } from '../src/shared/layout.ts';
import { pavingOf } from '../src/shared/paving.ts';
import { Sim } from '../src/sim/sim.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { buildTerminalShells, INTERNATIONAL_MAIN_HALL } from '../src/render/static/terminals.ts';
import type { FacadeTextures } from '../src/render/textures.ts';
import { mappedBuildings } from '../src/render/world.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

function rectBuilding(name: string, x0: number, y0: number, x1: number, y1: number, height = 18): TerminalBuilding {
  return { id: name, name, height, minHeight: 0, poly: { outer: [x0, y0, x1, y0, x1, y1, x0, y1] } };
}

function straightCurb(a: number, b: number, x: number, y0: number, y1: number, z: number, floor: 'departures' | 'arrivals'): RoadEdge {
  const len = Math.abs(y1 - y0);
  return {
    a,
    b,
    cls: 'secondary',
    lanes: 2,
    back: 0,
    speed: 10,
    len,
    pts: [x, y0, z, x, (y0 + y1) / 2, z, x, y1, z],
    curb: { floor, building: 0, from: 0, to: len, at: [x, (y0 + y1) / 2] },
  };
}

describe('curbside terminal entrance doors (synthetic class)', () => {
  it('cuts open doors on both storeys in exterior glass, keeps spandrels sealed and opens entrance vestibules', () => {
    const buildings = [rectBuilding('Synthetic Terminal', 10, 0, 50, 120, 18)];
    const edges = [
      straightCurb(0, 1, 0, 10, 110, 6.5, 'departures'),
      straightCurb(2, 3, -10, 10, 110, 0, 'arrivals'),
    ];
    const layout = {
      roads: { nodes: [], edges },
      terminals: {
        buildings,
        areas: [],
        pois: [
          { kind: 'door', x: 10, y: 60, level: 1 },
          { kind: 'door', x: 10, y: 60, level: 0 },
        ],
        walls: [],
        closed: [],
      },
    } as unknown as Layout;

    const paving = pavingOf(edges);
    const decks = buildCurbDecks(edges, buildings, paving);
    const doors = buildCurbDoors(layout, decks, new Map(), paving);
    const depDoors = doors.filter((d) => d.floor === 'departures');
    const arrDoors = doors.filter((d) => d.floor === 'arrivals');
    expect(depDoors.length).toBeGreaterThanOrEqual(1);
    expect(arrDoors.length).toBeGreaterThanOrEqual(1);

    // A small room right behind the curb entrance with doors is reclassified as a vestibule;
    // a far back-of-house room deep inside is not.
    const vestibule: ClosedRoom = { floor: 'departures', poly: { outer: [10, 58, 14, 58, 14, 62, 10, 62] }, doors: [10, 60, 14, 60] };
    const backOffice: ClosedRoom = { floor: 'departures', poly: { outer: [35, 55, 42, 55, 42, 65, 35, 65] }, doors: [35, 60] };
    expect(isEntranceVestibule(vestibule, doors)).toBe(true);
    expect(isEntranceVestibule(backOffice, doors)).toBe(false);

    // Raycast through exterior shell glass on both storeys.
    const facade = new THREE.CanvasTexture();
    const textures: FacadeTextures = { glass: facade, glassLit: facade, windows: facade, windowsLit: facade, decks: facade, decksLit: facade };
    const { shell } = buildTerminalShells(layout.terminals, textures, [], [], paving, doors);
    const glass = shell.getObjectByName('terminal-glass') as THREE.Mesh;
    (glass.material as THREE.Material).side = THREE.DoubleSide;
    glass.updateMatrixWorld(true);

    const cast = (x: number, y: number, h: number, nx: number, ny: number) => {
      const dir = new THREE.Vector3(-nx, 0, ny).normalize();
      const origin = new THREE.Vector3(x + nx * 0.5, h, -(y + ny * 0.5));
      return new THREE.Raycaster(origin, dir, 0, 1.0).intersectObject(glass, false);
    };
    const dep = depDoors.find((d) => Math.abs(d.y - 60) < 1)!;
    expect(cast(dep.shellX, dep.shellY, dep.height + 1.3, dep.nx, dep.ny)).toHaveLength(0);
    // Solid spandrel between Arrivals (0.6..3.4 m) and Departures (7.2..10.0 m) stays sealed.
    expect(cast(dep.shellX, dep.shellY, 5.0, dep.nx, dep.ny).length).toBeGreaterThan(0);
    // Glazing above Departures doorway stays sealed.
    expect(cast(dep.shellX, dep.shellY, dep.height + CURB_DOOR_HEIGHT + 1.0, dep.nx, dep.ny).length).toBeGreaterThan(0);

    const arr = arrDoors.find((d) => Math.abs(d.y - 60) < 1)!;
    expect(cast(arr.shellX, arr.shellY, arr.height + 1.3, arr.nx, arr.ny)).toHaveLength(0);
  });
});

// Hundreds of short rays against a whole terminal's walls. Bin the actual drawn
// triangles once so each ray only tests the tiles its horizontal bounds touch.
function probes(group: THREE.Group, name: string) {
  const mesh = group.getObjectByName(name) as THREE.Mesh;
  mesh.updateMatrixWorld(true);
  const g = mesh.geometry, indices = g.getIndex()!, positions = g.getAttribute('position');
  const bins = new Map<number, number[]>();
  const tile = (x: number) => Math.floor(x / 16);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), hit = new THREE.Vector3();
  const vertex = (p: THREE.Vector3, i: number) => p.fromBufferAttribute(positions, indices.getX(i)).applyMatrix4(mesh.matrixWorld);
  const triangle = (i: number) => { vertex(a, i); vertex(b, i + 1); vertex(c, i + 2); };
  const start = g.drawRange.start, end = Math.min(indices.count, start + g.drawRange.count);
  for (let i = start; i < end; i += 3) {
    triangle(i);
    for (let x = tile(Math.min(a.x, b.x, c.x)); x <= tile(Math.max(a.x, b.x, c.x)); x++) {
      for (let z = tile(Math.min(a.z, b.z, c.z)); z <= tile(Math.max(a.z, b.z, c.z)); z++) {
        const key = x * 10000 + z;
        const bin = bins.get(key) ?? bins.set(key, []).get(key)!;
        bin.push(i);
      }
    }
  }
  return ({ ray, far }: THREE.Raycaster) => {
    const from = ray.origin, to = ray.at(far, new THREE.Vector3());
    for (let x = tile(Math.min(from.x, to.x)); x <= tile(Math.max(from.x, to.x)); x++) {
      for (let z = tile(Math.min(from.z, to.z)); z <= tile(Math.max(from.z, to.z)); z++) {
        for (const i of bins.get(x * 10000 + z) ?? []) {
          triangle(i);
          if (ray.intersectTriangle(a, b, c, false, hit) && from.distanceTo(hit) <= far) return true;
        }
      }
    }
    return false;
  };
}

describe('SFO terminal curbside entrance doors', () => {
  it('opens every curb doorway in roofs-on glazing, cutaway glazing and navigation across all four SFO terminals', () => {
    standInCanvases();
    try {
      const layout = loadLayoutFromDisk();
      const paving = pavingOf(layout.roads.edges);
      const decks = curbDecksOf(layout, paving);
      const { mainHallParts } = mappedBuildings(layout);
      const hallIdx = layout.terminals.buildings.findIndex((b) => b.name === INTERNATIONAL_MAIN_HALL);
      const shellParts = new Map([[hallIdx, mainHallParts]]);
      const shellDoors = buildCurbDoors(layout, decks, shellParts, paving);

      const sim = new Sim(layout, { seed: 7, startTime: 0, people: true });
      const plan = sim.terminals!.plan;
      const floors = buildInteriors(layout, sim.terminals!, new Map());
      const facade = new THREE.CanvasTexture();
      const textures: FacadeTextures = { glass: facade, glassLit: facade, windows: facade, windowsLit: facade, decks: facade, decksLit: facade };
      const { shell } = buildTerminalShells(layout.terminals, textures, mainHallParts, bridgeLines(layout), paving, shellDoors);

      const shellGlass = probes(shell, 'terminal-glass');
      const shellTrim = probes(shell, 'terminal-trim');
      const upGlass = probes(floors.departures, 'interior-up-glass');
      const downGlass = probes(floors.arrivals, 'interior-down-glass');
      const downWalls = probes(floors.arrivals, 'interior-down-walls');

      // Every one of SFO's four terminals has departures and arrivals curb entrance doors,
      // and the International Terminal's five circular drum vestibules are all open.
      const names = (bi: number) => layout.terminals.buildings[bi].name ?? '';
      for (const terminal of ['International Terminal Main Hall', 'Harvey Milk Terminal 1', 'Terminal 2', 'Terminal 3']) {
        expect(shellDoors.some((d) => names(d.building) === terminal && d.floor === 'departures'), `${terminal} dep doors`).toBe(true);
        expect(shellDoors.some((d) => names(d.building) === terminal && d.floor === 'arrivals'), `${terminal} arr doors`).toBe(true);
      }
      expect(shellDoors.filter((d) => names(d.building) === INTERNATIONAL_MAIN_HALL && d.floor === 'departures')).toHaveLength(5);

      const blockedShell: string[] = [];
      const blockedCutaway: string[] = [];
      const unreachable: string[] = [];
      const missingHeader: string[] = [];

      for (const d of shellDoors) {
        const label = `${names(d.building)} ${d.floor} (${d.x.toFixed(1)},${d.y.toFixed(1)})`;
        const dir = new THREE.Vector3(-d.nx, 0, d.ny).normalize();
        const tx = -d.ny;
        const ty = d.nx;

        // 1. Roofs-on exterior shell glazing is open across the doorway width and height.
        for (const [side, h] of [[-0.6, 0.4], [0, 1.4], [0.6, 2.3]]) {
          const ox = d.shellX + d.nx * 0.5 + tx * side;
          const oy = d.shellY + d.ny * 0.5 + ty * side;
          const hits = shellGlass(new THREE.Raycaster(new THREE.Vector3(ox, d.height + h, -oy), dir, 0, 1.0));
          if (hits) blockedShell.push(`${label} @(${side},${h})`);
        }
        // Door transom header (and upper glazing wherever no overhead road portal runs through the wall) stays intact.
        const headerH = paving.clear(d.shellX, d.shellY, d.height + CURB_DOOR_HEIGHT + 0.8, 0.7)
          ? d.height + CURB_DOOR_HEIGHT + 0.8
          : d.height + CURB_DOOR_HEIGHT + 0.1;
        const headerRay = new THREE.Raycaster(
          new THREE.Vector3(d.shellX + d.nx * 0.5, headerH, -(d.shellY + d.ny * 0.5)),
          dir,
          0,
          1.2,
        );
        if (!shellGlass(headerRay) && !shellTrim(headerRay)) missingHeader.push(label);

        // 2. Cutaway exterior glazing is open across the doorway.
        const cutGlass = d.floor === 'departures' ? upGlass : downGlass;
        for (const [side, h] of [[-0.6, 0.4], [0, 1.4], [0.6, 2.3]]) {
          const ox = d.x + d.nx * 0.5 + tx * side;
          const oy = d.y + d.ny * 0.5 + ty * side;
          const hits = cutGlass(new THREE.Raycaster(new THREE.Vector3(ox, d.height + h, -oy), dir, 0, 1.0));
          if (hits) blockedCutaway.push(`${label} @(${side},${h})`);
        }

        // 3. Walkable indoor NavGrid cell exists right inside the doorway.
        const grid = plan.grids[d.floor === 'departures' ? FLOOR.landside : FLOOR.arrivals];
        if (grid.nearestCell(d.insideX, d.insideY, 6) < 0) unreachable.push(label);
      }

      expect(blockedShell).toEqual([]);
      expect(blockedCutaway).toEqual([]);
      expect(missingHeader).toEqual([]);
      expect(unreachable).toEqual([]);

      // Walk the whole way from the hall to the sidewalk. At International the arrivals
      // hall projects several metres past the building outline, where the short rays above
      // passed through empty air while a continuous wall of glass stood in the way outside.
      const exits = sim.terminals!.curbWalks.doors.filter((a) => a.door.floor === 'arrivals');
      const blockedWalks = new Set<string>();
      const projected = exits.filter(({ door: d }) => Math.hypot(d.x - d.shellX, d.y - d.shellY) > 1);
      expect(projected.length).toBeGreaterThanOrEqual(4);
      for (const { door: d, entry, promenade } of exits) {
        for (const side of [-0.6, 0, 0.6]) {
          const path = [promenade, ...entry].map((p) => new THREE.Vector3(p.x - side * d.ny, p.height + 1.2, -p.y - side * d.nx));
          for (let i = 1; i < path.length; i++) {
            const start = path[i];
            const delta = path[i - 1].clone().sub(start);
            const length = delta.length();
            const ray = new THREE.Raycaster(start, delta.normalize(), 0, length);
            if (downGlass(ray) || downWalls(ray)) {
              blockedWalks.add(`${names(d.building)} at ${d.x.toFixed(1)},${d.y.toFixed(1)} at offset ${side}`);
            }
          }
        }
      }
      expect([...blockedWalks]).toEqual([]);
      // A corner of Claim D also crossed the route between exits, putting a party
      // back inside the glazing for nine metres on the way to their ride.
      const promenades = sim.terminals!.curbWalks.arrivalPromenades;
      expect(promenades).toHaveLength(new Set(exits.map((a) => a.stripIndex)).size);
      for (const path of promenades) {
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1], b = path[i];
          const delta = new THREE.Vector3(b.x - a.x, b.height - a.height, a.y - b.y);
          const length = delta.length();
          const ray = new THREE.Raycaster(new THREE.Vector3(a.x, a.height + 1.2, -a.y), delta.normalize(), 0, length);
          expect(downGlass(ray), `sidewalk at ${a.x},${a.y}`).toBe(false);
        }
      }
      // The opening still has a lintel, with glazing on either side.
      for (const { door: d } of projected) {
        const dir = new THREE.Vector3(-d.nx, 0, d.ny);
        for (const [side, height] of [[-2, 1.2], [2, 1.2], [0, CURB_DOOR_HEIGHT + 0.05]]) {
          const start = new THREE.Vector3(d.shellX - side * d.ny, d.height + height, -d.shellY - side * d.nx);
          const ray = new THREE.Raycaster(start.addScaledVector(dir, -0.5), dir, 0, 1);
          expect(side ? downGlass(ray) : downWalls(ray)).toBe(true);
        }
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
