import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { PRESETS } from '../src/app/presets.ts';
import { MapCamera } from '../src/render/camera.ts';
import { bayRelief, localLand, terrainAt } from '../src/render/static/relief.ts';
import { approachHeight } from '../src/sim/airside/flight.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('puts the ridges outside the mapped airport, with an open bay beyond the piers', () => {
  const layout = loadLayoutFromDisk();
  const patches = layout.land.land.map(localLand);
  let moved = 0;
  for (const [i, p] of patches.entries()) {
    const before = layout.land.land[i].outer;
    for (let j = 0; j < p.outer.length; j += 2) if (p.outer[j] !== before[j] || p.outer[j + 1] !== before[j + 1]) moved++;
  }
  expect(moved).toBe(4);
  const g = bayRelief(patches, -1.4).geometry;
  const pos = g.getAttribute('position'), ix = g.index!;
  let high = 0, flat = 0, mismatch = 0;
  for (let t = 0; t < ix.count; t += 3) {
    let x = 0, y = 0, h = 0;
    for (let i = t; i < t + 3; i++) {
      const k = ix.getX(i);
      x += pos.getX(k) / 3;
      y -= pos.getZ(k) / 3;
      h += pos.getY(k) / 3;
    }
    const [w, s, e, n] = layout.land.bounds;
    if (x >= w && x <= e && y >= s && y <= n) flat++;
    if (h > 1) {
      high++;
      mismatch = Math.max(mismatch, Math.abs(h - terrainAt(x, y)));
    }
  }
  expect(high).toBeGreaterThan(35000);
  expect(flat).toBe(0);
  expect(mismatch).toBeLessThan(0.001);
  let highest = -Infinity;
  for (let x = 3600; x < 17500; x += 100) for (let y = -1200; y <= 1000; y += 100) highest = Math.max(highest, terrainAt(x, y));
  expect(highest).toBeLessThan(-1.4);
});

it('keeps the profile from 1.6 m at the origin within a sixth of a degree of the 50 m USGS DEM', () => {
  // Hundredths of a degree, north clockwise in 5° steps. Same flat airport and distant fade.
  const hundredths = [
    24, 11, 35, 52, 66, 96, 83, 82, 88, 75, 86, 92, 64, 56, 77, 51, 72, 82,
    91, 54, 28, 12, 4, 2, 0, 17, 4, 7, 12, 71, 119, 120, 110, 162, 187, 165,
    165, 186, 191, 234, 231, 300, 296, 307, 305, 278, 307, 306, 307, 321, 276, 288, 287, 292,
    229, 198, 172, 144, 128, 120, 98, 69, 41, 43, 136, 238, 233, 253, 216, 128, 48, 18,
  ];
  for (let a = 0; a < 360; a += 5) {
    const ux = Math.sin(a * Math.PI / 180), uy = Math.cos(a * Math.PI / 180);
    let steepest = -Infinity;
    for (let d = 500; d <= 43000; d += 25) steepest = Math.max(steepest, (terrainAt(d * ux, d * uy) - 1.6) / d);
    expect(Math.abs(Math.atan(steepest) * 180 / Math.PI - hundredths[a / 5] / 100), String(a)).toBeLessThan(1 / 6);
  }
});

it('keeps the camera above the near ridge and the lens in agreement with the reported angle', () => {
  vi.stubGlobal('window', new EventTarget());
  const lens = new THREE.PerspectiveCamera(42, 16 / 9, 2, 60000);
  const camera = new MapCamera(lens, new EventTarget() as HTMLElement);
  try {
    for (const { view } of PRESETS) {
      camera.setView({ h: 0, ...view }, true);
      expect(camera.view().tilt).toBeCloseTo(view.tilt, 6);
    }
    let raised = 0, margin = Infinity;
    for (const [x, y] of [[0, 0], [-2935, -1946], [-2935, 2725]]) for (let bearing = 0; bearing < 360; bearing += 5) {
      camera.setView({ x, y, h: 0, bearing, distance: 9200, tilt: 88.5 }, true);
      const v = camera.view(), p = lens.position;
      expect(camera.isSettled()).toBe(true);
      expect(Math.acos(p.y / v.distance) * 180 / Math.PI).toBeCloseTo(v.tilt, 6);
      if (v.tilt < 88.49) raised++;
      for (let s = 1; s <= 460; s++) {
        const t = s / 460;
        const z = terrainAt(x + t * (p.x - x), y + t * (-p.z - y));
        if (z > 0) margin = Math.min(margin, t * p.y - z);
      }
    }
    expect(raised).toBeGreaterThan(20);
    expect(margin).toBeGreaterThan(0);
  } finally {
    camera.dispose();
    vi.unstubAllGlobals();
  }
});

it('keeps all SFO approach and departure corridors clear of the Bay Area terrain', () => {
  const layout = loadLayoutFromDisk();
  for (const r of layout.airfield.runways) {
    for (const end of r.ends) {
      const far = r.ends.find(e => e !== end)!;
      const len = Math.hypot(far.x - end.x, far.y - end.y);
      const ux = (far.x - end.x) / len, uy = (far.y - end.y) / len;
      // Arrival corridors from 2.5 to 22 km out on the published landing runways.
      if (['28L', '28R', '19L', '19R'].includes(end.name)) {
        for (let d = 2500; d <= 22000; d += 250) {
          const z = terrainAt(end.x - ux * d, end.y - uy * d);
          expect(approachHeight(d) - z, `approach ${end.name} at ${d} m`).toBeGreaterThan(100);
        }
      }
      // Departure climb envelopes (6% stress gradient from the far threshold, 1 to 9 km beyond).
      if (['01L', '01R', '28L', '28R', '10L', '10R'].includes(end.name)) {
        for (let d = 1000; d <= 9000; d += 250) {
          const z = terrainAt(far.x + ux * d, far.y + uy * d);
          expect(d * 0.06 - z, `departure ${end.name} at ${d} m`).toBeGreaterThan(0);
        }
      }
    }
  }
});
