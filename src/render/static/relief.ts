// Outside the OSM extract the airport plane meets the hills and shores of the Bay Area.
import * as THREE from 'three';
import { pointInFlatRing } from '../../shared/geo.ts';
import type { PolygonData } from '../../shared/layout.ts';
import { MeshBuilder, mix, rgb } from '../builder.ts';
import { PALETTE, solidMesh } from './common.ts';
import { east, north, grid } from './relief-grid.ts';

// A flat collar around every mapped road, railway, building and patch of ground cover.
// Only the four artificial vertices closing the distant coast in tools/osm/land.ts move.
const W = -4650, S = -3900, E = 3450, N = 4200;
const distance = (x: number, y: number): number => Math.max(W - x, S - y, x - E, y - N);
export function localLand(p: PolygonData): PolygonData {
  return { ...p, outer: p.outer.map((v, i) => i % 2 ? Math.max(S, Math.min(N, v)) : Math.max(W, Math.min(E, v))) };
}

const nx = east.length, ny = north.length;
const smooth = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
const SEA = -6;
const elevations = Float32Array.from(atob(grid), (value, k) => {
  const x = east[k % nx], y = north[Math.floor(k / nx)], d = distance(x, y);
  if (d <= 0) return 0;
  const q = value.charCodeAt(0);
  if (!q) return SEA;
  // The airport origin is about 3 m up in the source DEM. Ease into the hills over 900 m,
  // then taper the last 3.2 km under the water so no distant vertical face meets the sky.
  const z = Math.max(-0.75, (q / 7.25) ** 2 - 3) * smooth(d / 900);
  return z + (SEA - z) * smooth((Math.hypot(x, y) - 40000) / 3200);
});

export function bayRelief(land: PolygonData[], water: number): THREE.Mesh {
  return drawRelief(reliefMesh(land, water));
}

export function reliefMesh(land: PolygonData[], water: number) {
  const b = new MeshBuilder(), h = elevations.slice();
  const bay = rgb(0x908b7e), foothill = rgb(0x87825e), ridge = rgb(0x52664f);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = east[i], y = north[j], k = j * nx + i, d = distance(x, y);
    // At the join, follow the mapped shore right up to its edge.
    if (d === 0 && !land.some(p => pointInFlatRing(x * 0.999999, y * 0.999999, p.outer))) h[k] = SEA;
    const colour = mix(mix(bay, foothill, smooth(h[k] / 120)), ridge, smooth((h[k] - 110) / 210));
    b.vertex(x, y, h[k], 0, 0, 1, mix(PALETTE.land, colour, smooth(d / 1100)));
  }
  for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
    if (east[i] >= W && east[i] < E && north[j] >= S && north[j] < N) continue;
    const k = j * nx + i;
    if (Math.max(h[k], h[k + 1], h[k + nx], h[k + nx + 1]) > water) b.quad(k, k + 1, k + 1 + nx, k + nx);
  }
  return b;
}

export function drawRelief(b: MeshBuilder): THREE.Mesh {
  const mesh = solidMesh(b, new THREE.MeshLambertMaterial({ vertexColors: true }), 'bay-relief', false);
  mesh.geometry.computeVertexNormals();
  return mesh;
}

function cell(axis: number[], p: number): number {
  let a = 0, b = axis.length - 1;
  while (a + 1 < b) {
    const m = (a + b) >> 1;
    if (p < axis[m]) b = m;
    else a = m;
  }
  return a;
}

/** The same diagonal as the drawn triangles. The seam over water is conservatively flat. */
export function terrainAt(x: number, y: number): number {
  if (distance(x, y) <= 0 || Math.max(Math.abs(x), Math.abs(y)) >= 43200) return 0;
  const i = cell(east, x), j = cell(north, y), k = j * nx + i;
  const u = (x - east[i]) / (east[i + 1] - east[i]), v = (y - north[j]) / (north[j + 1] - north[j]);
  return elevations[k] * (1 - Math.max(u, v)) + elevations[k + nx + 1] * Math.min(u, v) +
    (u > v ? elevations[k + 1] : elevations[k + nx]) * Math.abs(u - v);
}

/** When orbiting outside the map, keep the ray to the focus out of the hills. */
export function clearTilt(x: number, y: number, h: number, range: number, bearing: number, tilt: number): number {
  const run = range * Math.sin(tilt);
  const dx = -Math.sin(bearing) * run, dy = -Math.cos(bearing) * run;
  if (distance(x, y) <= 0 && distance(x + dx, y + dy) <= 0) return tilt;
  let rise = 0;
  // Hold the samples fixed relative to the focus as the user zooms through each interval.
  for (let i = 1; i <= Math.ceil(run / 40); i++) {
    const t = Math.min(i * 40 / run, 1), z = terrainAt(x + dx * t, y + dy * t);
    if (z > 0) rise = Math.max(rise, (z + 10 * smooth(z / 10) - h) / t);
  }
  return Math.min(tilt, Math.atan2(run, rise));
}
