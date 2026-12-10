// The inside view builds a level the first time it is shown, and only that level; and no level is
// so heavy that showing it holds up the page. The first click into departures once held the page
// still for five or six seconds: it built all three levels, and the baggage halls it did not show
// were 5.6 million triangles and 790 MB of the conveyor model bent along every belt (the owner, 9 December). The app
// wires the first part (src/app/main.ts, `setInside`); tools/visual/controls.mjs checks that in the
// running page, and this file checks the interiors themselves, with every model loaded.

import type * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildInteriors, INSIDE_LEVELS } from '../src/render/static/interiors.ts';
import { Sim } from '../src/sim/sim.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();
const models = loadModelsFromDisk();
const terminals = once(() => new Sim(layout, { seed: 7, startTime: 8 * 3600, roads: false, people: true }).terminals!);
/** One set of interiors, built level by level as the tests show them. */
const shown = once(() => buildInteriors(layout, terminals(), models, []));

/** What any one level may build: about twice what the heaviest builds now (the baggage halls, 0.34 million triangles and 30 MB). */
const BUDGET = { triangles: 600_000, vertices: 1_000_000, bytes: 64e6 };

/** What a level builds: each geometry once, however many meshes draw it, and the instances' matrices. */
function cost(level: THREE.Object3D): { triangles: number; vertices: number; bytes: number } {
  const seen = new Set<THREE.BufferGeometry>();
  const total = { triangles: 0, vertices: 0, bytes: 0 };
  level.traverse((o) => {
    const mesh = o as THREE.Mesh & Partial<THREE.InstancedMesh>;
    if (!mesh.isMesh) return;
    if (mesh.isInstancedMesh) total.bytes += mesh.instanceMatrix!.array.byteLength;
    const g = mesh.geometry;
    if (seen.has(g)) return;
    seen.add(g);
    const position = g.getAttribute('position');
    total.vertices += position.count;
    total.triangles += (g.index ? g.index.count : position.count) / 3;
    for (const a of Object.values(g.attributes)) total.bytes += (a as THREE.BufferAttribute).array.byteLength;
    if (g.index) total.bytes += g.index.array.byteLength;
  });
  return total;
}

/** Each mesh of a level in order: its name, size, and where it is. */
function shape(level: THREE.Object3D): string[] {
  const rows: string[] = [];
  level.traverse((o) => {
    const mesh = o as THREE.Mesh & Partial<THREE.InstancedMesh>;
    if (!mesh.isMesh) return;
    const g = mesh.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const { center, radius } = g.boundingSphere!;
    rows.push(`${mesh.name} ${g.getAttribute('position').count} ${g.index?.count ?? 0} ${mesh.count ?? 1} ${[center.x, center.y, center.z, radius].map((v) => v.toFixed(3)).join(' ')}`);
  });
  return rows;
}

describe('the inside levels', () => {
  beforeAll(() => standInCanvases());
  afterAll(() => vi.unstubAllGlobals());

  it('builds nothing until a level is shown, then that level and no other, each within its budget', () => {
    const scene = shown();
    const built = (): boolean[] => INSIDE_LEVELS.map((level) => scene.built(level));
    const filled = (): boolean[] => INSIDE_LEVELS.map((level) => scene[level].children.length > 0);
    expect(built()).toEqual([false, false, false]);
    expect(filled()).toEqual([false, false, false]);
    // A level shown by hand before it is built has no bags to move, and moving them asks nothing of it.
    scene.arrivals.visible = true;
    scene.update(terminals(), 9 * 3600, 50);
    expect(scene.drawnBags().count).toBe(0);
    scene.arrivals.visible = false;
    for (const [k, level] of INSIDE_LEVELS.entries()) {
      scene.show(level);
      const sofar = INSIDE_LEVELS.map((_, j) => j <= k);
      expect(built(), level).toEqual(sofar);
      expect(filled(), level).toEqual(sofar);
      expect(INSIDE_LEVELS.map((l) => scene[l].visible), level).toEqual(INSIDE_LEVELS.map((l) => l === level));
      const { triangles, vertices, bytes } = cost(scene[level]);
      expect(triangles, `${level}: triangles`).toBeLessThan(BUDGET.triangles);
      expect(vertices, `${level}: vertices`).toBeLessThan(BUDGET.vertices);
      expect(bytes, `${level}: bytes`).toBeLessThan(BUDGET.bytes);
    }
    scene.show('off');
    expect(INSIDE_LEVELS.map((level) => scene[level].visible)).toEqual([false, false, false]);
    expect(built()).toEqual([true, true, true]);
  }, 300_000);

  it('builds each level the same whichever is built first', () => {
    // Departures before arrivals here, as the test above shows them; arrivals first in the other.
    const first = shown();
    first.build('departures');
    first.build('arrivals');
    const other = buildInteriors(layout, terminals(), models, ['arrivals', 'departures']);
    expect(shape(other.departures)).toEqual(shape(first.departures));
    expect(shape(other.arrivals)).toEqual(shape(first.arrivals));
    expect(shape(first.departures).length).toBeGreaterThan(50);
  }, 300_000);
});
