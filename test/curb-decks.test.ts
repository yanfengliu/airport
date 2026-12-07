import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { buildCurbDecks, KERB_RISE } from '../src/shared/curb-decks.ts';
import type { RoadEdge, TerminalBuilding } from '../src/shared/layout.ts';
import { pavingOf, VEHICLE } from '../src/shared/paving.ts';
import { surfaceHeight } from '../src/shared/road-spec.ts';
import { buildCurbDeckMeshes } from '../src/render/static/curb-decks.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

function rectBuilding(name: string, x0: number, y0: number, x1: number, y1: number, height = 18): TerminalBuilding {
  return {
    id: name,
    name,
    height,
    minHeight: 0,
    poly: { outer: [x0, y0, x1, y0, x1, y1, x0, y1] },
  };
}

function straightCurb(
  a: number,
  b: number,
  x: number,
  y0: number,
  y1: number,
  z: number,
  floor: 'departures' | 'arrivals',
  lanes = 2,
): RoadEdge {
  const len = Math.abs(y1 - y0);
  return {
    a,
    b,
    cls: 'secondary',
    lanes,
    back: 0,
    speed: 10,
    len,
    pts: [x, y0, z, x, (y0 + y1) / 2, z, x, y1, z],
    curb: { floor, building: 0, from: 0, to: len, at: [x, (y0 + y1) / 2] },
  };
}

describe('curbside decks, center islands, crosswalks and parapet suppression (synthetic class)', () => {
  it('builds a sidewalk and suppresses only the terminal-side parapet for a single elevated curb', () => {
    const buildings = [rectBuilding('Test Terminal', 10, 0, 50, 120)];
    // Driving north (+Y) along x = 0: right side (+X) faces the building at x = 10 (road half = 4 m -> 6 m sidewalk).
    const edges = [straightCurb(0, 1, 0, 10, 110, 6.5, 'departures')];
    const decks = buildCurbDecks(edges, buildings);

    expect(decks.roles.get(0)).toBe('inner');
    expect(decks.sidewalks).toHaveLength(1);
    expect(decks.islands).toHaveLength(0);
    expect(decks.crosswalks).toHaveLength(0);

    const sw = decks.sidewalks[0];
    expect(sw.elevated).toBe(true);
    expect(sw.to - sw.from).toBeGreaterThan(95);
    for (const sec of sw.sections) {
      expect(sec.bx - sec.ax).toBeCloseTo(6, 1);
      expect(sec.za).toBeCloseTo(surfaceHeight(6.5) + KERB_RISE, 2);
      expect(sec.zb).toBeCloseTo(7.2, 2);
    }

    const sup = decks.suppressParapet.get(0)!;
    expect(sup.right.length).toBe(1);
    expect(sup.left.length).toBe(0);
  });

  it('pairs elevated inner + outer curbs with a raised center island, crosswalks and inner parapet suppression while preserving outer drop-off barrier', () => {
    const buildings = [rectBuilding('Paired Terminal', 10, 0, 60, 140)];
    // Inner road at x = 0 (width 8 m: x in [-4, +4]), outer road at x = -16 (width 8 m: x in [-20, -12]) -> 8 m center island.
    const inner = straightCurb(0, 1, 0, 10, 130, 6.5, 'departures');
    const outer = straightCurb(2, 3, -16, 10, 130, 6.5, 'departures');
    const edges = [inner, outer];
    const decks = buildCurbDecks(edges, buildings);

    expect(decks.roles.get(0)).toBe('inner');
    expect(decks.roles.get(1)).toBe('outer');
    expect(decks.sidewalks).toHaveLength(1);
    expect(decks.islands).toHaveLength(1);
    expect(decks.crosswalks.length).toBeGreaterThanOrEqual(3);

    const island = decks.islands[0];
    expect(island.elevated).toBe(true);
    for (const sec of island.sections) {
      expect(sec.bx - sec.ax).toBeCloseTo(8, 1);
    }

    // Inner road has BOTH sides suppressed; outer road suppresses right (island) and keeps left (drop-off).
    expect(decks.suppressParapet.get(0)!.left.length).toBeGreaterThan(0);
    expect(decks.suppressParapet.get(0)!.right.length).toBeGreaterThan(0);
    expect(decks.suppressParapet.get(1)!.right.length).toBeGreaterThan(0);
    expect(decks.suppressParapet.get(1)!.left.length).toBe(0);

    // Rendered road-structures mesh must have NO parapet vertices > z + 0.3 on suppressed sides,
    // while retaining full 1.05 m parapet (~7.55 m) on outer road's left drop-off side.
    standInCanvases();
    let group: THREE.Group;
    try {
      group = buildRoads(
        {
          nodes: [
            { x: 0, y: 10, z: 6.5 },
            { x: 0, y: 130, z: 6.5 },
            { x: -16, y: 10, z: 6.5 },
            { x: -16, y: 130, z: 6.5 },
          ],
          edges,
        },
        () => false,
        [],
        decks.suppressParapet,
      );
    } finally {
      vi.unstubAllGlobals();
    }
    const struct = group.getObjectByName('road-structures') as THREE.Mesh;
    const pos = struct.geometry.attributes.position;
    let innerCount = 0;
    let outerRightCount = 0;
    let outerLeftCount = 0;
    let maxInnerWallZ = -Infinity;
    let maxOuterRightWallZ = -Infinity;
    let maxOuterLeftWallZ = -Infinity;
    for (let i = 0; i < pos.count; i += 1) {
      // Three.js scene axes: world (x, y, z) is stored as (x, z, -y).
      const vx = pos.getX(i);
      const vy = -pos.getZ(i);
      const vz = pos.getY(i);
      if (vy < 20 || vy > 120) continue;
      if (vx > -5 && vx < 5) {
        innerCount += 1;
        maxInnerWallZ = Math.max(maxInnerWallZ, vz);
      }
      if (vx > -13 && vx < -10) {
        outerRightCount += 1;
        maxOuterRightWallZ = Math.max(maxOuterRightWallZ, vz);
      }
      if (vx < -19) {
        outerLeftCount += 1;
        maxOuterLeftWallZ = Math.max(maxOuterLeftWallZ, vz);
      }
    }
    expect(innerCount).toBeGreaterThan(0);
    expect(outerRightCount).toBeGreaterThan(0);
    expect(outerLeftCount).toBeGreaterThan(0);
    expect(maxInnerWallZ).toBeLessThan(6.7);
    expect(maxOuterRightWallZ).toBeLessThan(6.7);
    expect(maxOuterLeftWallZ).toBeGreaterThan(7.4);
  });

  it('never places crosswalks beyond where a sidewalk exists on the inner curb', () => {
    // Terminal only runs y = 40..100, while outer + inner roads run y = 0..140.
    const buildings = [rectBuilding('Short Frontage', 10, 40, 50, 100)];
    const inner = straightCurb(0, 1, 0, 0, 140, 6.5, 'departures');
    const outer = straightCurb(2, 3, -16, 0, 140, 6.5, 'departures');
    const decks = buildCurbDecks([inner, outer], buildings);

    expect(decks.crosswalks.length).toBeGreaterThanOrEqual(2);
    for (const cw of decks.crosswalks) {
      expect(cw.y).toBeGreaterThanOrEqual(40);
      expect(cw.y).toBeLessThanOrEqual(100);
    }
  });

  it('refuses to lay a raised center island across an active road running between outer and inner curbs', () => {
    const buildings = [rectBuilding('Split Ramp Terminal', 10, 0, 50, 120)];
    const inner = straightCurb(0, 1, 0, 10, 110, 6.5, 'departures');
    const outer = straightCurb(2, 3, -20, 10, 110, 6.5, 'departures');
    // Another live roadway running straight down the middle between inner and outer at the same height.
    const middleRamp: RoadEdge = {
      a: 4,
      b: 5,
      cls: 'tertiary',
      lanes: 1,
      back: 0,
      speed: 10,
      len: 100,
      pts: [-10, 10, 6.5, -10, 110, 6.5],
    };
    const decks = buildCurbDecks([inner, outer, middleRamp], buildings);
    expect(decks.islands).toHaveLength(0);
    expect(decks.crosswalks).toHaveLength(0);
  });

  it('builds ground-level sidewalks and islands with no elevated parapet suppression', () => {
    const buildings = [rectBuilding('Ground Terminal', 12, 0, 50, 120)];
    const inner = straightCurb(0, 1, 0, 10, 110, 0, 'arrivals');
    const outer = straightCurb(2, 3, -16, 10, 110, 0, 'arrivals');
    const decks = buildCurbDecks([inner, outer], buildings);

    expect(decks.sidewalks).toHaveLength(1);
    expect(decks.sidewalks[0].elevated).toBe(false);
    expect(decks.islands).toHaveLength(1);
    expect(decks.islands[0].elevated).toBe(false);
    expect(decks.suppressParapet.size).toBe(0);
    expect(decks.crosswalks.length).toBeGreaterThanOrEqual(2);
  });
});

describe('SFO terminals curbside decks', () => {
  const layout = loadLayoutFromDisk();
  const paving = pavingOf(layout.roads.edges);
  const decks = buildCurbDecks(layout.roads.edges, layout.terminals.buildings, paving);

  it('gives all four SFO terminals departures and arrivals sidewalks, center islands and crosswalks', () => {
    const names = (buildingId: number) => layout.terminals.buildings[buildingId].name ?? '';
    for (const terminal of ['International Terminal Main Hall', 'Harvey Milk Terminal 1', 'Terminal 2', 'Terminal 3']) {
      expect(
        decks.sidewalks.some((s) => names(s.building) === terminal && s.floor === 'departures'),
        `${terminal} departures sidewalk`,
      ).toBe(true);
      expect(
        decks.sidewalks.some((s) => names(s.building) === terminal && s.floor === 'arrivals'),
        `${terminal} arrivals sidewalk`,
      ).toBe(true);
      expect(
        decks.islands.some((s) => names(s.building) === terminal && s.floor === 'departures'),
        `${terminal} departures center island`,
      ).toBe(true);
      expect(
        decks.crosswalks.some((c) => names(c.building) === terminal && c.floor === 'departures'),
        `${terminal} departures crosswalks`,
      ).toBe(true);
    }
  });

  it('suppresses inner highway parapets along elevated SFO curbs while preserving outer drop-off barriers', () => {
    // Every elevated sidewalk suppresses its road's right parapet.
    for (const sw of decks.sidewalks) {
      if (!sw.elevated) continue;
      const sup = decks.suppressParapet.get(sw.edge);
      expect(sup && sup.right.length > 0, `edge ${sw.edge} right parapet suppressed`).toBe(true);
    }
    // Every elevated center island suppresses its outer road's right parapet and keeps its outer left drop-off intact.
    for (const isl of decks.islands) {
      if (!isl.elevated) continue;
      const sup = decks.suppressParapet.get(isl.edge);
      expect(sup && sup.right.length > 0, `island outer edge ${isl.edge} right parapet suppressed`).toBe(true);
      expect(sup!.left.length, `island outer edge ${isl.edge} outer drop-off parapet preserved`).toBe(0);
    }
  });

  it('keeps elevated pedestrian soffits clear of roads passing underneath (including International Arrivals plaza)', () => {
    for (const strip of [...decks.sidewalks, ...decks.islands]) {
      if (!strip.elevated) continue;
      for (const sec of strip.sections) {
        expect(Number.isFinite(sec.bottomZ)).toBe(true);
        for (const t of [0.2, 0.5, 0.8]) {
          const x = sec.ax + (sec.bx - sec.ax) * t;
          const y = sec.ay + (sec.by - sec.ay) * t;
          const under = paving.heights(x, y, 0.5);
          if (under && under.surface < Math.min(sec.za, sec.zb) - 3.5) {
            expect(sec.bottomZ - under.surface).toBeGreaterThanOrEqual(VEHICLE);
          }
        }
      }
    }
  });

  it('builds non-empty 3D sidewalk, structure and crosswalk meshes with finite vertices', () => {
    standInCanvases();
    let group: THREE.Group;
    try {
      group = buildCurbDeckMeshes(decks);
    } finally {
      vi.unstubAllGlobals();
    }
    for (const name of ['curb-sidewalks', 'curb-structures', 'curb-crosswalks-ground', 'curb-crosswalks-raised']) {
      const mesh = group.getObjectByName(name) as THREE.Mesh | undefined;
      expect(mesh, `mesh ${name}`).toBeDefined();
      const pos = mesh!.geometry.attributes.position;
      expect(pos.count).toBeGreaterThan(0);
      for (let i = 0; i < pos.count; i += 1) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
      }
    }
  });
});
