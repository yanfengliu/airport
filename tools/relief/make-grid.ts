// One numeric USGS 3DEP bare-earth sample, in metres, reprojected to the map at 50 m.
// Public domain. https://pubs.usgs.gov/tm/11b9/tm11B9.pdf#page=23
// Run locally to rebuild. Pass --fetch to replace the cached bare-earth tile.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { unproject } from '../../src/shared/geo.ts';

const origin = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer';
const size = 1793, half = 25 * size; // half a sample outside the last sample centre
const sw = unproject(-half, -half), ne = unproject(half, half);
const params = new URLSearchParams({
  bbox: [sw.lon, sw.lat, ne.lon, ne.lat].map(x => x.toFixed(9)).join(','),
  bboxSR: '4326', size: [size, size].join(','), imageSR: '4326', adjustAspectRatio: 'false',
  format: 'tiff', compression: 'None', pixelType: 'F32', interpolation: 'RSP_BilinearInterpolation',
  renderingRule: JSON.stringify({ rasterFunction: 'None' }), f: 'image',
});
const folder = new URL('../../artifacts/sfo-relief/', import.meta.url);
const path = new URL('usgs.tif', folder);
async function download(): Promise<Buffer> {
  const response = await fetch(origin + '/exportImage?' + params, { signal: AbortSignal.timeout(90_000) });
  assert.ok(response.ok && response.headers.get('Content-Type')?.startsWith('image/tiff'));
  return Buffer.from(await response.arrayBuffer());
}
const refresh = process.argv.includes('--fetch');
const raw = refresh ? await download() : readFileSync(path);
const digest = createHash('sha256').update(raw).digest('hex');

// Read only this service's tiled, uncompressed, little endian 32-bit float GeoTIFF layout.
// Require the requested extent and pixel spacing so a moved georeference cannot silently pass.
assert.equal(raw.readUInt32LE(0), 0x002a4949);
const ifd = raw.readUInt32LE(4), tags = new Map<number, number[]>();
for (let i = 0; i < raw.readUInt16LE(ifd); i++) {
  const at = ifd + 2 + 12 * i, key = raw.readUInt16LE(at), type = raw.readUInt16LE(at + 2);
  if (type !== 3 && type !== 4 && type !== 12) continue;
  const count = raw.readUInt32LE(at + 4), stride = type === 3 ? 2 : type === 4 ? 4 : 8;
  const start = count * stride <= 4 ? at + 8 : raw.readUInt32LE(at + 8);
  assert.ok(start + count * stride <= raw.length);
  tags.set(key, Array.from({ length: count }, (_, j) => {
    const p = start + j * stride;
    return type === 3 ? raw.readUInt16LE(p) : type === 4 ? raw.readUInt32LE(p) : raw.readDoubleLE(p);
  }));
}
for (const [tag, value] of [[256, size], [257, size], [258, 32], [259, 1], [277, 1], [339, 3], [322, 128], [323, 128]]) {
  assert.equal(tags.get(tag)?.[0], value, 'GeoTIFF tag ' + tag);
}
const [sx, sy] = tags.get(33550)!, [, , , west, north] = tags.get(33922)!;
assert.ok(Math.abs(west - sw.lon) < 1e-8 && Math.abs(north - ne.lat) < 1e-8);
assert.ok(Math.abs(west + sx * size - ne.lon) < 1e-8 && Math.abs(north - sy * size - sw.lat) < 1e-8);
const offset = tags.get(324)!, tiles = Math.ceil(size / 128);
assert.equal(offset.length, tiles * tiles);
function height(x: number, y: number): number {
  const i = (size - 1) / 2 + x / 50, j = (size - 1) / 2 - y / 50;
  const start = offset[(j >> 7) * tiles + (i >> 7)];
  if (!start) return 0; // empty ocean tiles
  const metres = raw.readFloatLE(start + 4 * ((j & 127) * 128 + (i & 127)));
  return metres > 1.2 && metres < 1200 ? metres : 0;
}
assert.ok(Math.abs(height(0, 0) - 3) < 1 && height(10000, 0) === 0 && height(-5450, 7800) > 330);
if (refresh) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path, raw);
}

// Fine on the peninsula, coarse in the distance. Sample slightly toward each cell's high
// point so a spur that falls between samples still contributes to the ridge in silhouette.
function halfAxis(near: number, mid: number): number[] {
  const values: number[] = [];
  let p = 0;
  for (const [stop, step] of [[near, 150], [mid, 450], [43200, 750]]) while (p < stop) values.push(p += step);
  return values;
}
const full = halfAxis(9600, 17700), negative = full.slice().reverse().map(p => -p);
// Keep native sample spacing at the edge of the water visible beyond the OSM extract.
// The 150 m cells are conspicuous stair steps behind the runways in the arrivals view.
function coast(axis: number[], ranges: [number, number][]): number[] {
  const values = new Set(axis);
  for (const [lo, hi] of ranges) for (let p = lo; p <= hi; p += 50) values.add(p);
  return [...values].sort((a, b) => a - b);
}
const east = coast([...negative, 0, ...halfAxis(4200, 12300)], [[-2250, 5100]]);
const northing = coast([...negative, 0, ...full], [[-6300, -3900], [4200, 7500]]);
function span(axis: number[], i: number): number {
  return Math.min(axis[i] - axis[i - 1] || Infinity, axis[i + 1] - axis[i] || Infinity);
}
const codes = Buffer.alloc(east.length * northing.length);
for (const [j, y] of northing.entries()) for (const [i, x] of east.entries()) {
  const z = height(x, y);
  if (!z) continue;
  const radius = Math.min(span(east, i), span(northing, j)) / 2;
  let peak = z;
  for (let a = 50 * Math.floor(radius / 50); a > -radius; a -= 50) {
    for (let b = 50 * Math.floor(radius / 50); b > -radius; b -= 50) peak = Math.max(peak, height(x + a, y + b));
  }
  const t = Math.max(0, Math.min(1, (z - 10) / 40));
  // Limit that shift to 3 milliradians as seen from the airport, especially on steep slopes.
  const adjusted = z + Math.min(0.7 * t * t * (3 - 2 * t) * (peak - z), 0.003 * Math.hypot(x, y));
  codes[j * east.length + i] = Math.round(7.25 * Math.sqrt(adjusted));
}
const lines = [
  '// Generated by tools/relief/make-grid.ts from public-domain USGS 3DEP bare-earth elevations.',
  `// ${origin}`,
  `// Source GeoTIFF SHA-256 ${digest}`,
  `export const east = [${east.join(', ')}];`,
  `export const north = [${northing.join(', ')}];`,
  '// One byte per sample, row-major from the southwest. Zero marks water, land is square-root encoded.',
  'export const grid = `',
  ...codes.toString('base64').match(/.{1,120}/g)!,
  '`;',
];
writeFileSync(new URL('../../src/render/static/relief-grid.ts', import.meta.url), lines.join('\n') + '\n');
console.log('USGS 3DEP', digest, east.length, northing.length, codes.length, createHash('sha256').update(codes).digest('hex'));
