// A lamp on a graded viaduct, another roadway directly below. Trace actual
// triangles rather than relying on a screenshot or a flat centreline.
import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { CutAway } from '../src/render/static/cut-away.ts';
import type { RoadLamp } from '../src/render/static/road-lamps.ts';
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
