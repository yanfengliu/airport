// A lamp on a graded viaduct, another roadway directly below. Trace actual
// triangles rather than relying on a screenshot or a flat centreline.
import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { CutAway } from '../src/render/static/cut-away.ts';
import type { RoadLamp } from '../src/render/static/road-lamps.ts';
import { roadPavement } from '../src/render/static/road-pavement.ts';
import { roadPools } from '../src/render/static/road-pools.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import { DECK_LIFT } from '../src/shared/road-spec.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { roadsOf } from './helpers/small-roads.ts';

afterEach(() => vi.unstubAllGlobals());

function bridge(hideLamp: boolean) {
  standInCanvases();
  const roads = roadsOf([
    { pts: [[-80, 0, 5], [0, 0, 9], [80, 0, 6]], bridge: true },
    { pts: [[6, -30], [6, 30]] },
  ], 18);
  const cut = new CutAway({
    ground: [], segments: new Map([[0, Uint8Array.of(1, 0)]]),
    strips: new Map(), crosswalks: new Set(), buildings: new Set(), over: () => false, standsOn: () => false,
  });
  const streets = buildRoads(roads, () => false, [], undefined, cut);
  const foot = { x: 0, y: -4, h: 9 + DECK_LIFT };
  const lamp: RoadLamp = { foot, x: 0, y: -1.56, h: foot.h + 9, edge: 0, segment: 1, t: 0, cut: hideLamp };
  const b = new MeshBuilder();
  const heights = roadPools(b, streets, [lamp], cut);
  const light = new THREE.Mesh(b.build(), new THREE.MeshBasicMaterial());
  cut.twin(light, b);
  return { light, cut, heights };
}

it('lights the crest and both approaches on their own planes without leaking to the street below', () => {
  const { light, heights } = bridge(false);
  const points = light.geometry.getAttribute('position');
  const uv = light.geometry.getAttribute('uv');
  expect(points.count).toBeGreaterThanOrEqual(12);
  expect(heights).toHaveLength(points.count);
  for (let i = 0; i < points.count; i++) {
    expect(points.getY(i) - heights[i]).toBeCloseTo(9 + DECK_LIFT + 0.004, 5);
    expect(uv.getX(i)).toBeCloseTo(0.5 + (-points.getZ(i) - 1.24) / 36, 5);
    expect(Math.abs(uv.getY(i) - 0.5)).toBeLessThanOrEqual(0.500001);
  }
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, -1, 0);
  for (let x = -32.875; x <= 33; x += 0.25) for (const y of [-3, 0, 2.5]) {
    ray.ray.origin.set(x, 25, -y);
    const hits = ray.intersectObject(light, false);
    expect(hits, `${x}, ${y}`).toHaveLength(1);
    expect(hits[0].point.y).toBeCloseTo(9 + DECK_LIFT + 0.004 + x * (x < 0 ? 4 : -3) / 80, 5);
  }
});

it('takes away the parts over an omitted deck and every part of an omitted lamp', () => {
  for (const hide of [false, true]) {
    const { cut, light } = bridge(hide);
    const shown = cut.twins.find(t => t.whole === light)!.cut;
    const p = shown.geometry.getAttribute('position');
    const kept = shown.geometry.index!.array;
    if (hide) expect(kept.length).toBe(0);
    else {
      expect(kept.length).toBeGreaterThan(0);
      expect(Array.from(kept).every(i => p.getX(i) >= 0)).toBe(true);
    }
  }
});

function singlePool(streets: THREE.Group, h: number, cut?: CutAway) {
  const lamp: RoadLamp = {
    foot: { x: 0, y: -5.24, h }, x: 0, y: -2.8, h: h + 9,
    edge: 0, segment: 0, t: 0, cut: false,
  };
  const b = new MeshBuilder();
  roadPools(b, streets, [lamp], cut);
  const light = new THREE.Mesh(b.build());
  cut?.twin(light, b);
  return light;
}

const hits = (mesh: THREE.Object3D, x: number, y: number) =>
  new THREE.Raycaster(new THREE.Vector3(x, 25, -y), new THREE.Vector3(0, -1, 0)).intersectObject(mesh);

it('adds one pool where a flat junction disc and both strips cover the same pavement', () => {
  standInCanvases();
  const roads = roadsOf([
    { pts: [[-60, 0], [0, 0]] }, { pts: [[0, 0], [60, 0]] },
    { pts: [[0, -40], [0, 0]] }, { pts: [[0, 0], [0, 40]] },
  ], 18);
  const streets = buildRoads(roads);
  const raw = hits(streets, -0.41, 0.27).filter(({ object }) => object instanceof THREE.Mesh &&
    (object.name === 'road-junctions' || object.geometry.hasAttribute('roadOffset')));
  expect(raw).toHaveLength(3);
  expect(raw.some(({ object }) => object.name === 'road-junctions')).toBe(true);
  for (const { point } of raw) expect(point.y).toBeCloseTo(0, 8);
  const light = singlePool(streets, 0);
  for (let d = -7.13; d < 7; d += 0.25) {
    expect(hits(light, d, 0.27)).toHaveLength(1);
    expect(hits(light, -0.41, d)).toHaveLength(1);
  }
});

it.each([[true, false], [false, true], [true, true]])(
  'preserves the uncut pool and lights any remaining deck (hide larger %s, smaller %s)', (larger, smaller) => {
  standInCanvases();
  const roads = roadsOf([
    { pts: [[-70, 0, 6], [70, 0, 6]], bridge: true },
    { pts: [[0, -25, 6], [0, 25, 6]], bridge: true },
  ], 18);
  const cut = new CutAway({
    ground: [], segments: new Map([[0, Uint8Array.of(+larger)], [1, Uint8Array.of(+smaller)]]),
    strips: new Map(), crosswalks: new Set(), buildings: new Set(), over: () => false, standsOn: () => false,
  });
  const streets = buildRoads(roads, () => false, [], undefined, cut);
  const bare = roadPavement(streets);
  const projected = roadPavement(streets, cut);
  expect(projected).not.toBe(bare);
  const light = singlePool(streets, 6 + DECK_LIFT, cut);
  const full = singlePool(buildRoads(roads), 6 + DECK_LIFT);
  for (const name of Object.keys(full.geometry.attributes)) {
    expect(light.geometry.getAttribute(name).array).toEqual(full.geometry.getAttribute(name).array);
  }
  expect(light.geometry.index!.array).toEqual(full.geometry.index!.array);
  const arrivals = cut.twins.find(t => t.whole === light)!.cut;
  for (const hide of [false, true, false]) {
    cut.show(hide);
    expect(roadPavement(streets, cut)).toBe(projected);
    const visible = light.visible ? light : arrivals;
    expect(hits(visible, 0.3, 0.48)).toHaveLength(hide && larger && smaller ? 0 : 1);
    expect(hits(visible, 4.31, 0.48)).toHaveLength(hide && larger ? 0 : 1);
    expect(hits(visible, 0.3, 6.71)).toHaveLength(hide && smaller ? 0 : 1);
  }
});
