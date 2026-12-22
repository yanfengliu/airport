import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { overviewView, PRESETS } from '../src/app/presets.ts';
import { MapCamera } from '../src/render/camera.ts';
import { coastalDepth, riprap } from '../src/render/static/bay.ts';
import { peninsulaPixels } from '../src/render/static/peninsula.ts';
import { localLand } from '../src/render/static/relief.ts';
import { MeshBuilder } from '../src/render/builder.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('frames all eight runway ends above the controls and clear of the minimap', () => {
  const layout = loadLayoutFromDisk();
  vi.stubGlobal('window', new EventTarget());
  const lens = new THREE.PerspectiveCamera(42, 1, 2, 60_000);
  const camera = new MapCamera(lens, new EventTarget() as HTMLElement);
  try {
    for (const aspect of [4 / 3, 16 / 10, 16 / 9, 21 / 9]) {
      lens.aspect = aspect;
      lens.updateProjectionMatrix();
      camera.setView(overviewView(PRESETS.find(p => p.id === 'overview')!.view, aspect), true);
      lens.updateMatrixWorld(true);
      const ends = layout.airfield.runways.flatMap(r => r.ends.map(e => new THREE.Vector3(e.x, 0, -e.y).project(lens)));
      expect(ends).toHaveLength(8);
      expect(ends.every(p => Math.abs(p.x) < 0.8 && Math.abs(p.y) < 0.81 && p.z > 0 && p.z < 1)).toBe(true);
      if (aspect === 16 / 9) expect(Math.max(...ends.map(p => p.y)) - Math.min(...ends.map(p => p.y))).toBeGreaterThan(1.15);
    }
  } finally {
    camera.dispose();
    vi.unstubAllGlobals();
  }
});

it('follows the surveyed waterline, leaving the ocean and the artificial map boundary deep', () => {
  const coast = loadLayoutFromDisk().land.land.map(localLand);
  const samples = coastalDepth(coast);
  const width = Math.sqrt(samples.length);
  const sample = (x: number, y: number) => samples[Math.floor(y / 6 + width / 2) * width + Math.floor(x / 6 + width / 2)];
  const line = coast[0].outer;
  let checked = 0;
  for (let i = 2; i < line.length - 6; i += 2) {
    expect(sample(line[i], line[i + 1])).toBeLessThan(32);
    checked++;
  }
  expect(checked).toBeGreaterThan(500);
  for (const [x, y] of [[3000, -500], [-4000, 4200], [-4450, -3800], [0, 0]]) expect(sample(x, y)).toBe(255);

  const bank = new MeshBuilder();
  riprap(bank, coast[0], -1.4);
  const geometry = bank.build();
  const positions = geometry.getAttribute('position');
  expect(positions.count).toBeGreaterThan(5000);
  for (let i = 0; i < positions.count; i += 4) {
    if (positions.getY(i) <= 0 || positions.getY(i + 3) >= -1.4) throw new Error('Bank misses the waterline at ' + i);
  }
});

it('carries the distant street plan across the terrain join without painting over the runways', () => {
  const data = peninsulaPixels();
  const size = Math.sqrt(data.length / 2);
  const at = (x: number, y: number) => 2 * (Math.floor((y + 9600) / 6.25) * size + Math.floor((x + 12000) / 6.25));
  let streets = 0, lamps = 0;
  for (let y = -2200; y < 2000; y += 6.25) for (let x = -5150; x < -3900; x += 6.25) {
    const i = at(x, y);
    if (data[i] === 82) streets++;
    if (data[i + 1] === 245) lamps++;
  }
  expect(streets).toBeGreaterThan(3000);
  expect(lamps).toBeGreaterThan(100);
  for (const r of loadLayoutFromDisk().airfield.runways) {
    const [a, b] = r.ends;
    for (let i = 0; i <= 100; i++) expect(data[at(a.x + (b.x - a.x) * i / 100, a.y + (b.y - a.y) * i / 100)]).toBe(0);
  }
});
