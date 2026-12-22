import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildTower } from '../src/render/static/landmarks.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const models = loadModelsFromDisk(['sfo-control-tower']);
const { geometry, info } = models.get('sfo-control-tower')!;
const positions = geometry.getAttribute('position');
const slots = geometry.getAttribute('slot');
const vertices = Array.from({ length: positions.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(positions, i));
const on = (name: string): THREE.Vector3[] => vertices.filter((_, i) => slots.getX(i) === info.parts!.indexOf(name));
const extent = (name: string): THREE.Box3 => new THREE.Box3().setFromPoints(on(name));

describe('SFO control tower', () => {
  it('keeps the architectural crown separate from the aerials and the waterfall the full 147 ft', () => {
    expect(extent('rail').max.y).toBeGreaterThan(221 * 0.3048);
    const crown = on('rail').filter(v => Math.hypot(v.x, v.z) > 7 && v.y > 65);
    expect(Math.max(...crown.map(v => v.y))).toBeCloseTo(221 * 0.3048, 2);
    const fall = extent('waterfall');
    expect(fall.max.y - fall.min.y).toBeCloseTo(147 * 0.3048, 2);
    const waist = on('silver').filter(v => Math.abs(v.y - 26.3) < 0.2);
    const top = on('silver').filter(v => v.y > 59);
    expect(new THREE.Box3().setFromPoints(waist).getSize(new THREE.Vector3()).x).toBeCloseTo(9.84, 1);
    expect(new THREE.Box3().setFromPoints(top).getSize(new THREE.Vector3()).x).toBeGreaterThan(22);
    expect(extent('glass').getCenter(new THREE.Vector3()).z).toBeCloseTo(0, 2);
    expect(fall.min.z).toBeGreaterThan(extent('glass').max.z);
  });

  it('faces the garage and keeps a working light material with or without the loaded mesh', () => {
    for (const source of [models, undefined]) {
      const { group, glass } = buildTower(0, 0, source);
      const direction = new THREE.Vector3(0, 0, 1).applyQuaternion(group.quaternion);
      expect(direction.dot(new THREE.Vector3(-27.7, 0, -14.1).normalize())).toBeCloseTo(1);
      expect(group.children.some(child => child instanceof THREE.Mesh && child.material === glass)).toBe(true);
      expect(glass.emissiveIntensity).toBe(0);
      expect(new THREE.Box3().setFromObject(group).max.y).toBeGreaterThan(67);
    }
  });

  it('has a closed, consistently wound quantized surface and 24 outward-canted panes', () => {
    // The palette splits shared positions at material boundaries, so weld by decoded position.
    const ids = new Map<string, number>();
    const welded = vertices.map(v => {
      const key = v.toArray().join(',');
      if (!ids.has(key)) ids.set(key, ids.size);
      return ids.get(key)!;
    });
    const edges = new Map<number, number>();
    const index = geometry.getIndex()!;
    let minArea = Infinity;
    const rakes: number[] = [];
    for (let i = 0; i < index.count; i += 3) {
      const face = [0, 1, 2].map(j => index.getX(i + j));
      const [a, b, c] = face.map(j => vertices[j]);
      const cross = b.clone().sub(a).cross(c.clone().sub(a));
      minArea = Math.min(minArea, cross.length() / 2);
      if (slots.getX(face[0]) === info.parts!.indexOf('glass')) {
        expect(cross.x * a.x + cross.z * a.z).toBeGreaterThan(0);
        rakes.push(THREE.MathUtils.radToDeg(Math.asin(-cross.normalize().y)));
      }
      for (let j = 0; j < 3; j++) {
        const u = welded[face[j]], v = welded[face[(j + 1) % 3]];
        const key = Math.min(u, v) * ids.size + Math.max(u, v);
        edges.set(key, (edges.get(key) ?? 0) + (u < v ? 1 : -1));
      }
    }
    expect(minArea).toBeGreaterThan(0.000001);
    expect([...edges.values()].filter(balance => balance !== 0)).toEqual([]);
    expect(rakes).toHaveLength(24 * 2);
    for (const angle of rakes) expect(angle).toBeCloseTo(25, 1);
  });
});
