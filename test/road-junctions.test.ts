// A small scene cut out of the fitted map. The four carriageways at Millbrae Avenue and El Camino
// Real used to cross one another at different heights, with parapets running through traffic.
import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { TRAILER, VEHICLE_MODELS, VehicleLayer } from '../src/render/dynamic/vehicle-layer.ts';
import { roadJunctions } from '../src/render/road-junctions.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import type { Roads } from '../src/shared/layout.ts';
import { pavingPieces } from '../src/shared/paving.ts';
import { roadWidth, surfaceHeight } from '../src/shared/road-spec.ts';
import { mitredNormal } from '../src/shared/strip.ts';
import type { Pose } from '../src/sim/roads/pose.ts';
import { VEHICLE_LENGTH, type Vehicle } from '../src/sim/roads/traffic.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const map = loadLayoutFromDisk().roads;
const nodes = (street: string) => new Set(map.edges.filter((e) => e.name?.endsWith(street)).flatMap((e) => [e.a, e.b]));
const millbrae = nodes('Millbrae Avenue');
const corners = new Set([...nodes('El Camino Real')].filter((id) => millbrae.has(id)));
const roads: Roads = { nodes: map.nodes, edges: map.edges.filter((e) => corners.has(e.a) || corners.has(e.b)) };
const ends = new Set(roads.edges.flatMap((e) => [e.a, e.b]).filter((id) => !corners.has(id)));
const extended: Roads = { nodes: map.nodes, edges: map.edges.filter((e) => ends.has(e.a) || ends.has(e.b) || roads.edges.includes(e)) };
const models = loadModelsFromDisk([...VEHICLE_MODELS.car, ...VEHICLE_MODELS.truck, TRAILER].map((m) => m.id));
const plain = 'road-raised-junctions';
afterEach(() => vi.unstubAllGlobals());

function build(network = roads) {
  standInCanvases();
  const group = buildRoads(network);
  const surfaces = group.children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh && (m.name === plain || !!m.geometry.getAttribute('roadOffset')));
  const ray = new THREE.Raycaster();
  const below = (x: number, y: number) => {
    ray.ray.origin.set(x, 8, -y);
    ray.ray.direction.set(0, -1, 0);
    return ray.intersectObjects(surfaces, false);
  };
  return { group, below };
}

it('joins only the connected divided streets and leaves separate levels alone', () => {
  expect(corners.size).toBe(4);
  expect(roads.edges.length).toBe(12);
  const patches = roadJunctions(map);
  expect(patches).toHaveLength(1);
  expect(patches[0].edges).toEqual(new Set(roads.edges));
  expect(patches[0].arms).toHaveLength(8);
  // With no continuing road in the cropped scene, keep the original outer cuts.
  for (const arm of roadJunctions(roads)[0].arms) {
    const original = pavingPieces([arm.edge]).filter((p) => p.length === 12);
    const end = corners.has(arm.edge.a) ? arm.sections[arm.sections.length - 1] : arm.sections[0];
    for (const corner of end) {
      expect(original.some((p) => [0, 4, 8].some((k) => p[k] === corner.x && p[k + 1] === corner.y && p[k + 2] === corner.h))).toBe(true);
    }
  }
  for (const flag of ['bridge', 'tunnel'] as const) {
    const edges = roads.edges.map((e, i) => i ? e : { ...e, [flag]: 1 as const });
    expect(roadJunctions({ ...roads, edges })).toEqual([]);
  }
});

it('matches the paving and lane paint on both sides of every continuing approach', () => {
  expect(ends.size).toBe(8);
  expect(extended.edges).toHaveLength(20);
  const { group, below } = build(extended);
  const painted = group.children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh && m.name.startsWith('road-deck-'));
  let probes = 0, misses = 0, overlaps = 0, worst = 0;
  for (const next of extended.edges.filter((e) => !roads.edges.includes(e))) {
    const p = next.pts, i = ends.has(next.a) ? 0 : p.length / 3 - 1;
    const x = p[3 * i], y = p[3 * i + 1], h = surfaceHeight(p[3 * i + 2]);
    const [nx, ny] = mitredNormal(p, 3, i);
    const half = roadWidth(next) / 2;
    for (const d of [-half, half]) {
      // A shared edge has exactly two coincident corners. Both strips' markings must reach
      // them in the same phase, even on the side where a dash ends halfway across the join.
      const uv: number[][] = [];
      for (const m of painted) {
        const position = m.geometry.getAttribute('position'), tex = m.geometry.getAttribute('uv');
        for (let k = 0; k < position.count; k += 1) {
          if (Math.abs(position.getX(k) - x - nx * d) < 0.001 && Math.abs(position.getZ(k) + y + ny * d) < 0.001 && Math.abs(position.getY(k) - h) < 0.001) {
            uv.push([tex.getX(k), tex.getY(k)]);
          }
        }
      }
      expect(uv).toHaveLength(2);
      expect(uv[0]).toEqual(uv[1]);
    }
    // Across every lane and shoulder, 4 cm before and after the join.
    for (let k = 0; k < 101; k += 1) for (const along of [-0.04, 0.04]) {
      const d = (2 * (k + 0.5) / 101 - 1) * (half - 0.075);
      const hits = below(x + nx * d + ny * along, y + ny * d - nx * along);
      probes += 1;
      if (!hits.length) misses += 1;
      else {
        if (hits.length > 1) overlaps += 1;
        worst = Math.max(worst, Math.abs(h - hits[0].point.y));
      }
    }
  }
  expect(probes).toBe(1616);
  expect({ misses, overlaps }).toEqual({ misses: 0, overlaps: 0 });
  expect(worst).toBeLessThan(0.005);
});

it('stays aligned with the mapped grades both inside the junction and on the approaches', () => {
  const { below } = build(extended);
  const errors: number[] = [];
  for (const { pts } of roads.edges) for (let i = 0; i + 5 < pts.length; i += 3) {
    const x = (pts[i] + pts[i + 3]) / 2, y = (pts[i + 1] + pts[i + 4]) / 2;
    const hits = below(x, y);
    expect(hits.length).toBeGreaterThan(0);
    const expected = surfaceHeight((pts[i + 2] + pts[i + 5]) / 2);
    errors.push(hits[0].point.y - expected);
  }
  expect(errors).toHaveLength(18);
  expect(Math.max(...errors)).toBeLessThan(0.05);
  expect(Math.min(...errors)).toBeGreaterThan(-0.14);
  expect(Math.sqrt(errors.reduce((sum, d) => sum + d * d, 0) / errors.length)).toBeLessThan(0.055);
});

it('keeps the same fitted slopes after a change of datum and road order', () => {
  const lifted: Roads = {
    nodes: extended.nodes.map((p) => ({ ...p, z: p.z + 7 })),
    edges: [...extended.edges].reverse().map((e) => ({ ...e, pts: e.pts.map((x, i) => i % 3 === 2 ? x + 7 : x) })),
  };
  const original = roadJunctions(extended)[0].triangles;
  const changed = roadJunctions(lifted)[0].triangles;
  expect(changed).toHaveLength(original.length);
  for (const [i, face] of changed.entries()) {
    for (const [k, value] of face.entries()) expect(value - original[i][k]).toBeCloseTo(k % 4 < 2 ? 0 : 7, 8);
  }
});

it('has one level across the junction and no concrete wall inside the crossing', () => {
  const { below, group } = build();
  const walls = group.getObjectByName('road-structures')!;
  const ray = new THREE.Raycaster();
  const x = -1096.375, y = -2283.05;
  let paved = 0, gap = 0, missing = 0;
  for (let i = -50; i <= 50; i += 1) for (let k = -50; k <= 50; k += 1) {
    if (i * i + k * k > 2500) continue;
    const hits = below(x + i / 2, y + k / 2);
    if (hits.length) {
      paved += 1;
      gap = Math.max(gap, hits[0].point.y - hits[hits.length - 1].point.y);
    } else if (i * i + k * k < 28 ** 2) missing += 1;
  }
  expect(paved).toBeGreaterThan(6400);
  expect(gap).toBeLessThan(0.001);
  expect(missing).toBe(0);
  // Outside wheel of a turning SUV beside the widest approach, at the edge of the junction.
  expect(below(-1091.38, -2261.37)).toHaveLength(1);
  for (let i = -9; i <= 9; i += 1) {
    ray.ray.origin.set(x - 12, 1.9, -y - i);
    ray.ray.direction.set(1, 0, 0);
    ray.far = 24;
    expect(ray.intersectObject(walls, false)).toHaveLength(0);
  }
});

function contactCheck() {
  const { below } = build(extended);
  const layer = new VehicleLayer(models, extended);
  const wheel = new THREE.Vector3(), matrix = new THREE.Matrix4();
  return (pose: Pose, v: Vehicle, distance: number) => {
    layer.update([v], (_, __, out) => Object.assign(out, pose), 1, distance, null, pose.x, pose.y);
    const surfaces = new Set<string>();
    let error = -Infinity;
    for (const m of layer.group.children) {
      if (!(m instanceof THREE.InstancedMesh) || !m.count) continue;
      m.getMatrixAt(0, matrix);
      const p = m.geometry.getAttribute('position');
      for (let i = 0; i < p.count; i += 1) {
        if (p.getY(i) > 0.005) continue;
        wheel.fromBufferAttribute(p, i).applyMatrix4(matrix);
        const hit = below(wheel.x, -wheel.z)[0];
        surfaces.add(hit.object.name);
        error = Math.max(error, Math.abs(wheel.y - hit.point.y));
      }
    }
    expect(error).toBeGreaterThanOrEqual(0);
    return { surfaces, error };
  };
}

it('supports the actual wheels on both sides of every mouth and through the crossing', () => {
  const check = contactCheck();
  const measure = (pose: Pose, id: number, kind: 'car' | 'truck', part: 'inside' | 'mouth' | 'continuation') => {
    const v = { id, kind, length: VEHICLE_LENGTH[kind], colour: 0xffffff } as Vehicle;
    for (const distance of [200, 2500]) {
      const { surfaces, error } = check(pose, v, distance);
      expect(surfaces.has(plain)).toBe(part !== 'continuation');
      if (part === 'mouth') expect(surfaces.size).toBe(2);
      expect(error, `${kind} ${id} at ${distance} m`).toBeLessThan(0.02);
    }
  };
  for (const arm of roadJunctions(extended)[0].arms) {
    const { left, right } = arm;
    const sign = arm.sections[0].includes(left) ? 1 : -1;
    const heading = Math.atan2(sign * (right.x - left.x), sign * (left.y - right.y));
    measure({ x: (left.x + right.x) / 2, y: (left.y + right.y) / 2, z: (left.h + right.h) / 2 - 0.12, heading }, 1, 'car', 'mouth');
    const [a, b] = sign === 1 ? arm.sections[arm.sections.length - 1] : arm.sections[0];
    measure({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.h + b.h) / 2 - 0.12, heading: Math.atan2(b.x - a.x, a.y - b.y) }, 1, 'car', 'continuation');
  }
  // Roads-only seed 1 from 07:30, sampled at 07:39:20 and 07:33:40. The worst affected
  // wheel was 59 cm inside East Millbrae Avenue and 48 cm above El Camino Real respectively.
  measure({ x: -1077.20560, y: -2281.78383, z: 1.90636, heading: 1.90305 }, 3015, 'car', 'inside');
  measure({ x: -1081.37560, y: -2282.00635, z: 2.01180, heading: 1.37019 }, 1027, 'truck', 'inside');
});

it('carries the longest vehicles over the grade change at both levels of detail', () => {
  // Four demanding poses in a separate ten-minute replay, every 20 s from 07:30.
  const check = contactCheck();
  const cases = [
    [545, -1076.985045, -2279.657599, 2.373190, 0.315160],
    [772, -1073.038701, -2278.583666, 2.635155, 0.207206],
    [2069, -1102.011596, -2272.862629, 1.520659, -2.580795],
    [3330, -1079.871503, -2298.293193, 1.387977, 2.149671],
  ];
  for (const [id, x, y, z, heading] of cases) for (const distance of [200, 2500]) {
    const kind = id === 3330 ? 'car' : 'truck';
    const v = { id, kind, length: VEHICLE_LENGTH[kind], colour: 0xffffff } as Vehicle;
    const { error } = check({ x, y, z, heading }, v, distance);
    expect(error, `${kind} ${id} at ${distance} m`).toBeLessThan(0.05);
  }
});

it('keeps the tractor level with changing pavement when any wheel enters or leaves a shared section', () => {
  const layer = new VehicleLayer(models, extended);
  const tractor = layer.group.getObjectByName('vehicles-' + VEHICLE_MODELS.truck[0].id) as THREE.InstancedMesh;
  const truck = { id: 1027, kind: 'truck', length: VEHICLE_LENGTH.truck, colour: 0xffffff } as Vehicle;
  const matrix = new THREE.Matrix4();
  let count = 0, bump = 0, tilt = 0;
  for (const { edge } of roadJunctions(extended)[0].arms) {
    const p = edge.pts, k = corners.has(edge.a) ? p.length - 3 : 0;
    const i = k === 0 ? 3 : k - 3;
    const length = Math.hypot(p[i] - p[k], p[i + 1] - p[k + 1]);
    const c = (p[i] - p[k]) / length, s = (p[i + 1] - p[k + 1]) / length;
    let lastHeight = 0, lastTilt = 0;
    // Travel a centimetre at a time so a single missing wheel sample cannot
    // briefly unbank the whole tractor as it crosses the boundary.
    for (let step = -700; step <= 700; step += 1) {
      const d = step / 100;
      const x = p[k] + d * c, y = p[k + 1] + d * s, z = p[k + 2] + d * (p[i + 2] - p[k + 2]) / length;
      const pose = { x, y, z, heading: Math.atan2(s, c) };
      layer.update([truck], (_, __, out) => Object.assign(out, pose), 1, 200, null, x, y);
      tractor.getMatrixAt(0, matrix);
      if (step > -700) {
        bump = Math.max(bump, Math.abs(matrix.elements[13] - lastHeight));
        tilt = Math.max(tilt, Math.abs(matrix.elements[1] - lastTilt));
      }
      lastHeight = matrix.elements[13];
      lastTilt = matrix.elements[1];
      count += tractor.count;
    }
  }
  expect(count).toBe(8 * 1401);
  expect(bump).toBeLessThan(0.002);
  expect(tilt).toBeLessThan(0.0005);
});
