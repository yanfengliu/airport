import * as THREE from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { cabinSeats } from '../src/render/models/cabin-seats.ts';
import { CabinLight } from '../src/render/models/cabin-light.ts';
import { backAt, finish } from '../src/render/models/seat-upholstery.ts';

const deck = cabinOf(AIRCRAFT.A21N).decks[0];
const seats = cabinSeats(deck, new THREE.MeshBasicMaterial()).filter(m => m.name.includes('economy'));
const middle = deck.seats.find(s => s.label === '26B')!;
const row26 = seats.find(mesh => {
  const m = new THREE.Matrix4();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    if (m.elements[12] === Math.fround(middle.x) && m.elements[14] === Math.fround(-middle.y)) return true;
  }
  return false;
})!;

it('sews the row 26 upholstery and fittings without collapsed faces, inverted normals or extra draws', () => {
  const a21n = deck.seats.filter(s => s.cabinClass === 'economy');
  expect(seats.reduce((sum, m) => sum + m.count, 0)).toEqual(a21n.length);
  expect(seats.length).toBeLessThanOrEqual(6);
  let bytes = 0, triangles = 0;
  for (const mesh of seats) {
    expect(mesh.castShadow && mesh.receiveShadow).toBe(true);
    const g = mesh.geometry, index = g.getIndex()!;
    const { position, normal } = g.attributes;
    bytes += [...Object.values(g.attributes), index].reduce((sum, a) => sum + a.array.byteLength, 0);
    triangles += mesh.count * index.count / 3;
    const points = Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i));
    const normals = Array.from({ length: normal.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(normal, i));
    let area = Infinity, agreement = Infinity;
    for (let i = 0; i < index.count; i += 3) {
      const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      const [a, b, c] = ids.map(id => points[id]);
      const cross = b.clone().sub(a).cross(c.clone().sub(a));
      area = Math.min(area, cross.length() * 0.5);
      cross.normalize();
      for (const id of ids) agreement = Math.min(agreement, cross.dot(normals[id]));
    }
    expect(area).toBeGreaterThan(1e-9);
    expect(agreement).toBeGreaterThanOrEqual(-1e-6);
  }
  // A21N economy at e892399: 366,912 submitted triangles and 1,773,504 bytes of attributes + indices.
  expect(triangles).toBeLessThanOrEqual(366912);
  expect(bytes).toBeLessThan(900000);
});

it('projects the bolsters, head pad, catch and pocket beyond their support surfaces', () => {
  const seat = new THREE.Mesh(row26.geometry, row26.material);
  const reach = (side: number, h: number, z = 0): number => {
    const ray = new THREE.Raycaster(new THREE.Vector3(side, h, z), new THREE.Vector3(-side, 0, 0));
    return side * (ray.intersectObject(seat)[0].point.x - backAt(h));
  };
  expect(reach(1, 0.83, 0.178)).toBeGreaterThan(reach(1, 0.83) + 0.01);
  expect(reach(1, 1.2)).toBeGreaterThan(reach(1, 1.06) + 0.035);
  expect(reach(-1, 0.96)).toBeGreaterThan(reach(-1, 0.81) + 0.01);
  expect(reach(-1, 0.58)).toBeGreaterThan(reach(-1, 0.649) + 0.02);
  for (const mesh of seats) {
    const p = mesh.geometry.attributes.position;
    let aft = 0;
    for (let i = 0; i < p.count; i++) aft = Math.max(aft, backAt(p.getY(i)) - p.getX(i));
    expect(aft).toBeLessThan(0.135);
  }
});

it('keeps the pale shroud behind both fabric shoulders as seen from above the armrests', () => {
  const seat = new THREE.Mesh(row26.geometry, row26.material);
  const down = new THREE.Vector3(0, -1, 0);
  for (const sign of [-1, 1]) for (const lateral of [0.13, 0.155, 0.17]) {
    for (const depth of [0.032, 0.04, 0.048, 0.056]) {
      const origin = new THREE.Vector3(backAt(1.28) - depth, 1.5, lateral * sign);
      const hit = new THREE.Raycaster(origin, down).intersectObject(seat)[0];
      expect(hit.point.y).toBeGreaterThan(1.26);
      expect(Math.floor((hit.uv!.y + 0.5) / 4)).toBe(finish.back);
    }
  }
});

it('shares one seat finish per lit cabin and releases it with the room', () => {
  const room = new THREE.MeshStandardMaterial({ vertexColors: true });
  const light = new CabinLight();
  light.apply(room);
  const key = room.customProgramCacheKey();
  const meshes = cabinSeats(deck, room);
  const covers = new Set(meshes.filter(m => m.name.includes('economy')).map(m => m.material as THREE.Material));
  expect(covers.size).toBe(1);
  const [cover] = covers;
  expect(cover.customProgramCacheKey()).toContain(key);
  expect(cover.customProgramCacheKey()).not.toEqual(key);
  expect(meshes.find(m => m.name.includes('first'))!.material).toBe(room);
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<THREE.Material['onBeforeCompile']>[0];
  cover.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  expect(shader.uniforms.uPort.value).toBe(light.port);
  expect(shader.uniforms.uBins.value).toBe(light.bins);
  let calls = 0;
  cover.addEventListener('dispose', () => calls++);
  for (const mesh of meshes) {
    mesh.dispose();
    mesh.geometry.dispose();
  }
  room.dispose();
  room.dispose();
  expect(calls).toBe(1);
});
