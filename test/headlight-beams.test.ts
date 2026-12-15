import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { BEAM_DISTANCE, BEAM_REACH, HeadlightBeams } from '../src/render/dynamic/headlight-beams.ts';
import { RoadContact } from '../src/render/dynamic/road-contact.ts';
import { roadJunctions } from '../src/render/road-junctions.ts';
import { CutAway } from '../src/render/static/cut-away.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import { DECK_LIFT } from '../src/shared/road-spec.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { roadsOf } from './helpers/small-roads.ts';

afterEach(() => vi.unstubAllGlobals());

/** Cast through the actual draw range. Two hits on different levels would double the light. */
function heights(mesh: THREE.Mesh, x: number, y: number): number[] {
  const ray = new THREE.Raycaster(new THREE.Vector3(x, 40, -y), new THREE.Vector3(0, -1, 0));
  return ray.intersectObject(mesh, false).map((hit) => hit.point.y);
}

function crossing() {
  standInCanvases();
  const roads = roadsOf([
    { pts: [[-80, 0, 3.6], [0, 0, 6], [80, 0, 8.4]], bridge: true },
    { pts: [[6, -50], [6, 50]], cls: 'service' },
    { pts: [[-60, 20, 6], [60, 20, 6]], cls: 'service', bridge: true },
  ], 18);
  const cut = new CutAway({
    ground: [], segments: new Map([[0, Uint8Array.of(1, 0)]]),
    strips: new Map(), crosswalks: new Set(), buildings: new Set(), over: () => false, standsOn: () => false,
  });
  const beams = new HeadlightBeams(buildRoads(roads, () => false, [], undefined, cut), cut);
  return { cut, beams, mesh: beams.mesh };
}

it('tracks a rising road, the uncovered half of that road and plain service roads above and below it', () => {
  const { cut, beams, mesh } = crossing();
  const deck = (x: number) => 6 + 0.03 * x + DECK_LIFT;
  const frame = () => {
    beams.begin();
    beams.add(20, 0.27, deck(20) + 0.72, -1, 0, -Math.atan(0.03), 0.7);
    beams.end(1);
  };
  frame();
  for (let x = -29.13; x < 19; x += 0.5) {
    const hits = heights(mesh, x, 0.27);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toBeCloseTo(deck(x) + 0.004, 4);
  }
  cut.show(true);
  frame();
  expect(heights(mesh, -7.42, 0.27)).toEqual([]);
  expect(heights(mesh, 6.24, 0.27)).toHaveLength(1);
  cut.show(false);
  frame();
  expect(heights(mesh, -7.42, 0.27)).toHaveLength(1);

  // The same moving batch now crosses directly beneath two elevated roads.
  beams.begin();
  beams.add(6.21, -22, 0.71, 0, 1, 0, 0.64);
  beams.end(1);
  for (const y of [-18, -0.71, 0.3, 19.1, 20.54, 27]) {
    const hits = heights(mesh, 6.21, y);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toBeCloseTo(0.004, 4);
  }
  beams.begin();
  beams.add(-11, 20.17, 6 + DECK_LIFT + 0.71, 1, 0, 0, 0.64);
  beams.end(1);
  expect(heights(mesh, 6.21, 20.17)[0]).toBeCloseTo(6 + DECK_LIFT + 0.004, 4);
});

it('does not shine through a descending deck when a lower street lies inside the projected cone', () => {
  standInCanvases();
  const roads = roadsOf([
    { pts: [[-4, 0, 8.6], [7, 0, 6.95], [76, 0, 6.95]], bridge: true },
    { pts: [[48, -50], [48, 50]] },
  ], 20);
  const beams = new HeadlightBeams(buildRoads(roads));
  beams.begin();
  beams.add(0, 0.1, 8 + DECK_LIFT + 0.68, 1, 0, -Math.atan(0.15), 0.7);
  beams.end(1);
  expect(heights(beams.mesh, 3.2, 0.1)).toHaveLength(1);
  expect(heights(beams.mesh, 48.2, 0.1)).toEqual([]);
});

it('follows the real bank and grade of the shared pavement at Millbrae from all four approaches', () => {
  standInCanvases();
  const map = loadLayoutFromDisk().roads;
  const junction = roadJunctions(map).find((j) => [...j.edges].some((e) => e.name?.endsWith('Millbrae Avenue')))!;
  const roads = { nodes: map.nodes, edges: [...junction.edges] };
  const streets = buildRoads(roads);
  const patch = streets.getObjectByName('road-raised-junctions') as THREE.Mesh;
  const contact = new RoadContact(roads);
  const beams = new HeadlightBeams(streets);
  const [cx, cy] = junction.triangles[0];
  let samples = 0;
  for (const [dx, dy, c, s] of [[-13, 0.32, 1, 0], [10, 0.45, -1, 0], [0.3, -12, 0, 1], [-0.4, 8, 0, -1]]) {
    const x = cx + dx, y = cy + dy;
    contact.fit(x, y, heights(patch, x, y)[0] - DECK_LIFT, c, s, 1.5);
    expect(Math.abs(contact.roll)).toBeGreaterThan(0.005);
    beams.begin();
    beams.add(x, y, contact.height + 0.74, c, s, contact.pitch, 0.67, contact.roll);
    beams.end(0.5);
    for (let d = 2.23; d < 18; d += 0.43) {
      const px = x + c * d, py = y + s * d;
      const floor = heights(patch, px, py);
      const light = heights(beams.mesh, px, py);
      expect(floor).toHaveLength(1);
      expect(light).toHaveLength(1);
      expect(light[0] - floor[0]).toBeCloseTo(0.004, 4);
      samples++;
    }
  }
  expect(samples).toBeGreaterThan(140);
});

it('respects an obstruction, the camera fade and daylight without retaining the last frame', () => {
  const { beams, mesh } = crossing();
  const geometry = mesh.geometry;
  const position = geometry.attributes.position as THREE.InterleavedBufferAttribute;
  const { localBeam, optics } = geometry.attributes;
  const draw = (distance: number, limit: number, night = 0.5) => {
    beams.begin(new THREE.Vector3(6.21 + distance, 0.71, 22));
    beams.add(6.21, -22, 0.71, 0, 1, 0, 0.64, 0, limit);
    beams.end(night);
  };
  draw(20, 7.3);
  expect(heights(mesh, 6.21, -15)).toHaveLength(1);
  expect(heights(mesh, 6.21, -14)).toEqual([]);
  expect(heights(mesh, 6.21, -23)).toEqual([]);
  expect(optics.getZ(0)).toBeCloseTo(1);
  expect(mesh.material.depthWrite).toBe(false);
  expect(mesh.material.depthTest).toBe(true);
  expect(mesh.material.blending).toBe(THREE.AdditiveBlending);
  const used = position.data.updateRanges[0].count / position.data.stride;
  for (let i = 0; i < used; i++) {
    expect(localBeam.getX(i)).toBeGreaterThanOrEqual(-1e-5);
    expect(localBeam.getX(i)).toBeLessThanOrEqual(7.30001);
    expect(localBeam.getY(i)).toBeCloseTo(6.21 - position.getX(i), 4);
    expect(localBeam.getZ(i)).toBeCloseTo(0.71, 4);
    expect(optics.getX(i)).toBeCloseTo(0.64);
    expect(optics.getY(i)).toBeCloseTo(7.3);
  }
  draw(420, Infinity);
  expect(optics.getY(0)).toBe(BEAM_REACH);
  expect(optics.getZ(0)).toBeGreaterThan(0);
  expect(optics.getZ(0)).toBeLessThan(1);
  expect(heights(mesh, 6.21, 25)).toHaveLength(1);
  draw(BEAM_DISTANCE + 1, Infinity);
  expect(mesh.visible).toBe(false);
  expect(geometry.drawRange.count).toBe(0);
  draw(20, Infinity, 0);
  expect(geometry.drawRange.count).toBe(0);
  draw(20, Infinity);
  expect(mesh.visible).toBe(true);
  beams.begin();
  beams.end(1);
  expect(mesh.visible).toBe(false);
  expect(geometry.drawRange.count).toBe(0);
});

it('batches lights with bounded storage and uploads only the used geometry', () => {
  const { beams, mesh } = crossing();
  const g = mesh.geometry, p = g.attributes.position as THREE.InterleavedBufferAttribute;
  const index = g.index!;
  const vertices = p.data.array, indices = index.array;
  expect(vertices.byteLength + indices.byteLength).toBeLessThan(3e6);
  for (const n of [1, 250, 5]) {
    beams.begin();
    for (let i = 0; i < n; i++) beams.add(6.2, -22 + (i % 10), 0.71, 0, 1, 0, 0.7);
    beams.end(1);
    expect(g.groups).toHaveLength(0);
    expect(g.drawRange.count).toBeGreaterThanOrEqual(n * 3);
    expect(g.drawRange.count).toBeLessThanOrEqual(n * 36);
    expect(p.data.array).toBe(vertices);
    expect(index.array).toBe(indices);
    expect(p.data.updateRanges).toHaveLength(1);
    expect(p.data.updateRanges[0].count).toBeLessThanOrEqual(n * 16 * p.data.stride);
    expect(index.updateRanges).toEqual([{ start: 0, count: g.drawRange.count }]);
  }
});

it('lights flat junction asphalt once where a disc and two crossing roads coincide', () => {
  standInCanvases();
  const roads = roadsOf([
    { pts: [[-60, 0], [0, 0]] }, { pts: [[0, 0], [60, 0]] },
    { pts: [[0, -40], [0, 0]] }, { pts: [[0, 0], [0, 40]] },
  ], 18);
  const streets = buildRoads(roads);
  const beams = new HeadlightBeams(streets);
  beams.begin();
  beams.add(-16, 0.27, 0.72, 1, 0, 0, 0.7);
  beams.end(1);
  const patch = streets.getObjectByName('road-junctions') as THREE.Mesh;
  expect(heights(patch, -0.41, 0.27)).toHaveLength(1);
  for (let x = -5.13; x < 5; x += 0.25) expect(heights(beams.mesh, x, 0.27)).toHaveLength(1);
});

it('preserves a visible strip of pavement shared with a hidden deck', () => {
  standInCanvases();
  const roads = roadsOf([
    { pts: [[-70, 0, 6], [70, 0, 6]], bridge: true },
    { pts: [[0, -25, 6], [0, 25, 6]], bridge: true },
  ], 18);
  const cut = new CutAway({
    ground: [], segments: new Map([[0, Uint8Array.of(1)]]),
    strips: new Map(), crosswalks: new Set(), buildings: new Set(), over: () => false, standsOn: () => false,
  });
  const beams = new HeadlightBeams(buildRoads(roads, () => false, [], undefined, cut), cut);
  for (const hide of [false, true, false]) {
    cut.show(hide);
    beams.begin();
    beams.add(0.11, -19, 6 + DECK_LIFT + 0.72, 0, 1, 0, 0.66);
    beams.end(1);
    expect(heights(beams.mesh, 0.3, 0.48)).toHaveLength(1);
    expect(heights(beams.mesh, 4.31, 0.48)).toHaveLength(hide ? 0 : 1);
  }
});
