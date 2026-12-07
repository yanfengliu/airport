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

      const prep = (group: THREE.Group, name: string): THREE.Mesh => {
        const m = group.getObjectByName(name) as THREE.Mesh;
        (m.material as THREE.Material).side = THREE.DoubleSide;
        m.updateMatrixWorld(true);
        return m;
      };
      const shellGlass = prep(shell, 'terminal-glass');
      const shellTrim = prep(shell, 'terminal-trim');
      const upGlass = prep(floors.departures, 'interior-up-glass');
      const downGlass = prep(floors.arrivals, 'interior-down-glass');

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
          const hits = new THREE.Raycaster(new THREE.Vector3(ox, d.height + h, -oy), dir, 0, 1.0).intersectObject(shellGlass, false);
          if (hits.length) blockedShell.push(`${label} @(${side},${h})`);
        }
        // Door transom header (and upper glazing wherever no overhead road portal runs through the wall) stays intact.
        const headerH = paving.clear(d.shellX, d.shellY, d.height + CURB_DOOR_HEIGHT + 0.8, 0.7)
          ? d.height + CURB_DOOR_HEIGHT + 0.8
          : d.height + CURB_DOOR_HEIGHT + 0.1;
        const headerHits = new THREE.Raycaster(
          new THREE.Vector3(d.shellX + d.nx * 0.5, headerH, -(d.shellY + d.ny * 0.5)),
          dir,
          0,
          1.2,
        ).intersectObjects([shellGlass, shellTrim], false);
        if (!headerHits.length) missingHeader.push(label);

        // 2. Cutaway exterior glazing is open across the doorway.
        const cutGlass = d.floor === 'departures' ? upGlass : downGlass;
        for (const [side, h] of [[-0.6, 0.4], [0, 1.4], [0.6, 2.3]]) {
          const ox = d.x + d.nx * 0.5 + tx * side;
          const oy = d.y + d.ny * 0.5 + ty * side;
          const hits = new THREE.Raycaster(new THREE.Vector3(ox, d.height + h, -oy), dir, 0, 1.0).intersectObject(cutGlass, false);
          if (hits.length) blockedCutaway.push(`${label} @(${side},${h})`);
        }

        // 3. Walkable indoor NavGrid cell exists right inside the doorway.
        const grid = plan.grids[d.floor === 'departures' ? FLOOR.landside : FLOOR.arrivals];
        if (grid.nearestCell(d.insideX, d.insideY, 6) < 0) unreachable.push(label);
      }

      expect(blockedShell).toEqual([]);
      expect(blockedCutaway).toEqual([]);
      expect(missingHeader).toEqual([]);
      expect(unreachable).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
